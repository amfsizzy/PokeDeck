// PokeDeck: servidor do contador anônimo de uso e do relato de bug/sugestão (Cloudflare Worker + banco D1).
// Guarda tudo no D1 (binding DB, ver schema.sql). Passos de implantação em LEIA-ME.md. Nenhum segredo está neste arquivo: GITHUB_TOKEN e STATS_KEY são
// "secrets" configurados no Cloudflare (wrangler secret put).
//
// O que ele guarda no ping: só um HASH do id aleatório da instalação MISTURADO COM O DIA (por isso nem o mesmo
// aparelho dá o mesmo hash em dois dias: não dá para ligar um dia ao outro) e a versão do app. Nada de IP, cookie,
// user-agent, nome, conta ou horário exato. O limite de frequência por IP fica só na memória do Worker (some sozinho).
// Barreiras de volume: limite por IP só na memória do Worker (por rota) e teto diário global (ping, medição, relato), como segunda barreira.
// Relato: vira uma issue no GitHub; se o GitHub falhar, o relato fica numa fila curta (7 dias) e é reenviado sozinho.

import { ESPECIES, EXATOS, REGIOES } from './slugs-permitidos.js'; // gerado do dados.js por gerar-slugs.mjs

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };

export const LIMITES = {
  corpoPing: 1024,
  corpoRelato: 24 * 1024,
  texto: 4000,
  textoMin: 5,
  diagnostico: 12000,
  statsPorJanela: 20,        // tentativas em /stats e /painel por IP, por janela
  relatosPorJanela: 3,       // por IP, por janela
  pingsPorJanela: 20,
  painelPorJanela: 20,       // /painel por IP, por janela
  // Teto GLOBAL por rota e janela (todos os IPs juntos, por isolate): barra quem gira IPs. Bem acima do uso legítimo de um isolate.
  tetoGlobalJanela: { ping: 3000, medicao: 600, relato: 60, stats: 200, painel: 200 },
  pingsPorDiaPadrao: 50000,  // teto diário global de instalações novas no /ping (env.MAX_PINGS_DIA muda)
  janelaMs: 10 * 60 * 1000,
  relatosPorDiaPadrao: 50,   // trava geral por dia (env.MAX_RELATOS_DIA muda)
  diasGuardados: 120,
  diasFila: 7,
  maxFila: 200,
  // Medições de caçada (opt-in) e agregado
  corpoMedicao: 8 * 1024,
  trechosPorLote: 20,
  medicoesPorJanela: 5,
  medicoesPorDiaPadrao: 20000, // trava geral por dia (env.MAX_MEDICOES_DIA muda)
  kMinimo: 5,                  // instalações distintas para uma célula JÁ publicada continuar no agregado
  kCelulaNova: 8,              // célula que ainda não foi publicada só entra com 8 instalações (D9)
  maxLinhasAgregado: 200000,   // LIMIT do SELECT que alimenta o agregado
  travaAgregadoMs: 2 * 60 * 1000, // quanto tempo um recálculo em andamento segura os outros
  quarentenaDias: 3,           // célula nova só entra depois de 3 dias
  janelaAgregadoDias: 30,
  saltoMaximo: 0.30,           // mediana nova a mais de 30% da publicada, com poucas instalações: não publica
  nGrande: 20,                 // com n >= 20 o app considera a amostra boa
  cacheAgregadoMs: 60 * 60 * 1000,
  cacheStatsMs: 5 * 60 * 1000,    // contagem de células do /stats (o /stats é autorizado e limitado; isto só poupa o banco)
};

const ID_RE = /^[a-f0-9]{32}$/;
const SLUG_RE = /^[a-z0-9][a-z0-9_\-]{0,39}$/;
const VERSAO_RE = /^\d{1,3}\.\d{1,3}\.\d{1,3}$/;

// Slug de caçada: o app manda minúsculas com "_" ou "-" (a rota do jogo). Só vale o que o catálogo (dados.js) conhece:
// caçada exata (Outland, Unova...) ou espécie, com a região e o "_cloak" (forma Wormadam) opcionais.
export function slugPermitido(slug) {
  if (typeof slug !== 'string' || !SLUG_RE.test(slug)) return false;
  const s = slug.replace(/-/g, '_');
  if (EXATOS.has(s)) return true;
  const partes = s.split('_');
  if (REGIOES.has(partes[partes.length - 1])) partes.pop();
  if (!partes.length) return false;
  if (ESPECIES.has(partes.join('_'))) return true;
  if (partes[partes.length - 1] === 'cloak') { // wormadam_trash_cloak_sinnoh: o manto vem antes da região
    partes.pop();
    return ESPECIES.has(partes.join('_')) || (partes.length > 1 && ESPECIES.has(partes.slice(0, -1).join('_')));
  }
  return false;
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: JSON_HEADERS });
}

function dia(date = new Date()) { return date.toISOString().slice(0, 10); }
function diasAtras(n, base = new Date()) { return dia(new Date(base.getTime() - n * 86400000)); }

async function sha256Hex(texto) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// Comparação em tempo constante (a chave do /stats).
async function iguais(a, b) {
  const [ha, hb] = await Promise.all([sha256Hex('k1:' + a), sha256Hex('k1:' + b)]);
  let diff = 0;
  for (let i = 0; i < ha.length; i++) diff |= ha.charCodeAt(i) ^ hb.charCodeAt(i);
  return diff === 0;
}

// ---------- limite de frequência: só na memória do Worker, a chave é um hash com sal que muda a cada isolate ----------
// Três camadas, todas sem plano pago (D5): (1) por IP NORMALIZADO (IPv6 vira o /64, IPv4-mapeado vira IPv4), (2) teto GLOBAL por rota
// e janela (quem gira IPs não passa dele), (3) teto diário no banco. O mapa tem tamanho máximo: ao encher, expulsa as chaves mais
// antigas (nunca zera tudo, então quem enche o mapa não consegue zerar o próprio contador). Só o Rate Limiting da Cloudflare
// resolve o resto (ver LEIA-ME.md, "O que só a Cloudflare resolve").
let SAL = null; // gerado sob demanda: o Cloudflare proíbe aleatório no escopo global
const janelas = new Map();       // chave: tipo:hash(ip) -> { inicio, n }
const globais = new Map();       // chave: tipo -> { inicio, n }
let ultimaVarredura = 0;
const MAX_CHAVES = 20000;

// IPv4 como está; IPv6 reduzido ao prefixo /64 (um dono de IPv6 recebe milhões de endereços no mesmo /64); IPv4 dentro de IPv6 vira IPv4.
export function normalizarIp(bruto) {
  const ip = String(bruto || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  if (!ip) return 'sem-ip';
  const mapeado = ip.match(/^(?:0*:)*:?ffff:(\d{1,3}(?:\.\d{1,3}){3})$/) || ip.match(/^::(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mapeado) return mapeado[1];
  if (!ip.includes(':')) return ip;
  let [cab, cauda = null] = ip.split('::');
  const a = cab ? cab.split(':') : [];
  const b = cauda === null ? [] : (cauda ? cauda.split(':') : []);
  const falta = 8 - a.length - b.length;
  if (cauda === null ? a.length !== 8 : falta < 0) return 'v6-invalido';
  const grupos = cauda === null ? a : [...a, ...Array(falta).fill('0'), ...b];
  if (!grupos.every(g => /^[0-9a-f]{1,4}$/.test(g))) return 'v6-invalido';
  return grupos.slice(0, 4).map(g => g.padStart(4, '0')).join(':') + '::/64';
}

function varrer(agora) {
  for (const [k, v] of janelas) if (agora - v.inicio > LIMITES.janelaMs) janelas.delete(k);
  for (const [k, v] of globais) if (agora - v.inicio > LIMITES.janelaMs) globais.delete(k);
  ultimaVarredura = agora;
}

async function passouDoLimite(request, tipo, max, agora = Date.now()) {
  const ip = normalizarIp(request.headers.get('cf-connecting-ip'));
  const chave = tipo + ':' + (await sha256Hex((SAL ??= crypto.getRandomValues(new Uint8Array(16)).join('-')) + ip)).slice(0, 24); // o IP em si nunca é guardado
  // Limpeza: no máximo 1 vez a cada 30 s (não a cada pedido); se ainda estiver cheio, expulsa os mais antigos (Map guarda a ordem de entrada).
  if (agora - ultimaVarredura > 30000 || janelas.size >= MAX_CHAVES) varrer(agora);
  while (janelas.size >= MAX_CHAVES) janelas.delete(janelas.keys().next().value);
  // Teto global da rota: conta TODOS os IPs juntos. Passou do teto = 429 para todos até a janela virar (custo: um atacante pode
  // travar a rota por uma janela; o ganho é que girar IP não adianta). O teto fica bem acima do uso legítimo.
  const g = globais.get(tipo);
  if (!g || agora - g.inicio > LIMITES.janelaMs) globais.set(tipo, { inicio: agora, n: 1 });
  else { g.n++; if (g.n > (LIMITES.tetoGlobalJanela[tipo] || Infinity)) return true; }
  const atual = janelas.get(chave);
  if (!atual || agora - atual.inicio > LIMITES.janelaMs) {
    janelas.set(chave, { inicio: agora, n: 1 });
    return false;
  }
  atual.n++;
  return atual.n > max;
}
export function _zerarLimites() { janelas.clear(); globais.clear(); ultimaVarredura = 0; calculando = null; }
export function _tamanhoLimites() { return { chaves: janelas.size, max: MAX_CHAVES }; }

async function lerCorpo(request, maxBytes) {
  // Só application/json: uma página qualquer na internet não consegue mandar isto sem pedir permissão (CORS não é liberado).
  if (!/^application\/json(;|$)/i.test(request.headers.get('content-type') || '')) return { erro: json({ erro: 'tipo_de_conteudo' }, 415) };
  const declarado = Number(request.headers.get('content-length') || 0);
  if (declarado > maxBytes) return { erro: json({ erro: 'grande_demais' }, 413) };
  const buf = await request.arrayBuffer();
  if (buf.byteLength > maxBytes) return { erro: json({ erro: 'grande_demais' }, 413) };
  try {
    const obj = JSON.parse(new TextDecoder().decode(buf));
    if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('forma');
    return { obj };
  } catch {
    return { erro: json({ erro: 'json_invalido' }, 400) };
  }
}

// ---------- /ping ----------
async function ping(request, env) {
  if (await passouDoLimite(request, 'ping', LIMITES.pingsPorJanela)) return json({ erro: 'muitos_pedidos' }, 429);
  const { obj, erro } = await lerCorpo(request, LIMITES.corpoPing);
  if (erro) return erro;
  if (typeof obj.id !== 'string' || !ID_RE.test(obj.id)) return json({ erro: 'id_invalido' }, 400);
  const versao = typeof obj.versao === 'string' && VERSAO_RE.test(obj.versao) ? obj.versao : 'desconhecida';
  // Só o hash vai para o disco, e ele inclui o DIA: o mesmo id dá hashes diferentes em dias diferentes (sem ligar os dias).
  // O id em si nunca é guardado. "pepper" secreto opcional.
  const hoje = dia();
  const maxPings = Number(env.MAX_PINGS_DIA) || LIMITES.pingsPorDiaPadrao;
  const feitosPings = Number((await env.DB.prepare('SELECT COUNT(*) AS n FROM pings WHERE dia = ?').bind(hoje).first())?.n) || 0;
  if (feitosPings >= maxPings) return json({ erro: 'limite_do_dia' }, 429); // teto diário global: segunda barreira
  const hash = (await sha256Hex((env.PEPPER || '') + '|' + hoje + '|' + obj.id)).slice(0, 32);
  // Repetir no mesmo dia não grava de novo (a chave é dia+hash): conta uma vez só.
  await env.DB.prepare('INSERT OR IGNORE INTO pings (dia, hash, versao) VALUES (?, ?, ?)').bind(hoje, hash, versao).run();
  return json({ ok: true });
}

// ---------- /medicao (opt-in no app; desligado por padrão) ----------
// Limites físicos por campo: fora deles o lote INTEIRO é recusado (evita dado absurdo ou envenenamento grosseiro).
const FAIXAS = {
  nivelMin: [1, 10000], nivelMax: [1, 10000], tempoSeg: [60, 86400], abates: [0, 1000000],
  xpMin: [0, 5e7], ouroMin: [0, 5e7], abatesMin: [0, 600], dropsMin: [0, 600],
};
const CAMPOS_TRECHO = ['slug', ...Object.keys(FAIXAS)];

function validarTrecho(t) {
  if (t === null || typeof t !== 'object' || Array.isArray(t)) return null;
  const ks = Object.keys(t);
  if (ks.length !== CAMPOS_TRECHO.length || !ks.every(k => CAMPOS_TRECHO.includes(k))) return null; // nenhum campo a mais (nada de ficha escondida)
  if (typeof t.slug !== 'string' || !SLUG_RE.test(t.slug)) return null;
  const out = { slug: t.slug };
  for (const [k, [lo, hi]] of Object.entries(FAIXAS)) {
    const v = t[k];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) return null;
    out[k] = v;
  }
  if (!Number.isInteger(out.nivelMin) || !Number.isInteger(out.nivelMax) || out.nivelMin > out.nivelMax) return null;
  return out;
}

// Motivos de recusa que o painel conta (lista fixa: nunca texto do pedido, só o código que o próprio Worker devolve).
export const MOTIVOS_RECUSA = ['tipo_de_conteudo', 'grande_demais', 'json_invalido', 'campo_desconhecido', 'versao_do_formato', 'id_invalido', 'dia_invalido', 'trechos_invalidos', 'trecho_fora_da_faixa', 'limite_do_dia'];

async function medicao(request, env) {
  const r = await medicaoInterna(request, env);
  if (r.status >= 400) {
    let motivo = null;
    try { motivo = (await r.clone().json())?.erro; } catch { /* sem corpo legível: não conta */ }
    if (MOTIVOS_RECUSA.includes(motivo)) {
      await env.DB.prepare('INSERT INTO medicoes_recusadas (dia, motivo, n) VALUES (?, ?, 1) ON CONFLICT(dia, motivo) DO UPDATE SET n = n + 1').bind(dia(), motivo).run();
    }
  }
  return r;
}

async function medicaoInterna(request, env) {
  if (await passouDoLimite(request, 'medicao', LIMITES.medicoesPorJanela)) return json({ erro: 'muitos_pedidos' }, 429);
  const { obj, erro } = await lerCorpo(request, LIMITES.corpoMedicao);
  if (erro) return erro;
  const campos = Object.keys(obj);
  if (!campos.every(k => ['v', 'idm', 'versao', 'dia', 'trechos'].includes(k))) return json({ erro: 'campo_desconhecido' }, 400);
  if (obj.v !== 1) return json({ erro: 'versao_do_formato' }, 400);
  if (typeof obj.idm !== 'string' || !ID_RE.test(obj.idm)) return json({ erro: 'id_invalido' }, 400);
  if (typeof obj.dia !== 'string' || ![dia(), diasAtras(1)].includes(obj.dia)) return json({ erro: 'dia_invalido' }, 400);
  if (!Array.isArray(obj.trechos) || obj.trechos.length < 1 || obj.trechos.length > LIMITES.trechosPorLote) return json({ erro: 'trechos_invalidos' }, 400);
  const trechos = obj.trechos.map(validarTrecho);
  if (trechos.some(t => t === null)) return json({ erro: 'trecho_fora_da_faixa' }, 400); // um ruim derruba o lote inteiro
  const max = Number(env.MAX_MEDICOES_DIA) || LIMITES.medicoesPorDiaPadrao;
  const hoje = dia();
  // Slug fora do catálogo: o trecho é descartado e só a contagem do dia é guardada (nunca o texto do slug).
  const aceitos = trechos.filter(t => slugPermitido(t.slug));
  const descartados = trechos.length - aceitos.length;
  if (descartados > 0) await env.DB.prepare('INSERT INTO slugs_descartados (dia, n) VALUES (?, ?) ON CONFLICT(dia) DO UPDATE SET n = n + excluded.n').bind(hoje, descartados).run();
  if (!aceitos.length) return json({ ok: true, novos: 0, descartados });
  const feitos = Number((await env.DB.prepare('SELECT COUNT(*) AS n FROM medicoes WHERE dia = ? OR dia = ?').bind(hoje, diasAtras(1)).first())?.n) || 0;
  if (feitos >= max) return json({ erro: 'limite_do_dia' }, 429);
  const idh = (await sha256Hex((env.PEPPER || '') + '|medicao|' + obj.idm)).slice(0, 32);
  let novos = 0;
  for (const t of aceitos) {
    const r = await env.DB.prepare('INSERT OR IGNORE INTO medicoes (idh, slug, dia, nivel_min, nivel_max, tempo_seg, abates, xp_min, ouro_min, abates_min, drops_min) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(idh, t.slug, obj.dia, t.nivelMin, t.nivelMax, Math.round(t.tempoSeg), Math.round(t.abates), t.xpMin, t.ouroMin, t.abatesMin, t.dropsMin).run();
    novos += r.meta?.changes || 0;
  }
  return json({ ok: true, novos, descartados });
}

// ---------- /agregado (público, sem dado pessoal) ----------
function quantil(ordenado, q) {
  if (!ordenado.length) return null;
  const pos = (ordenado.length - 1) * q, i = Math.floor(pos), f = pos - i;
  return ordenado[i] + (i + 1 < ordenado.length ? (ordenado[i + 1] - ordenado[i]) * f : 0);
}

// Descarta o que está fora de 1,5 x IQR (Tukey) e devolve mediana, quartis e quantos sobraram.
export function resumir(valores) {
  const v = valores.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return null;
  const q1 = quantil(v, 0.25), q3 = quantil(v, 0.75), iqr = q3 - q1;
  const limpo = v.filter(x => x >= q1 - 1.5 * iqr && x <= q3 + 1.5 * iqr);
  const l = limpo.length ? limpo : v;
  return { mediana: quantil(l, 0.5), q1: quantil(l, 0.25), q3: quantil(l, 0.75) };
}

const arred = (x) => x === null || x === undefined ? null : Math.round(x * 100) / 100;

// diag (opcional) recebe só contagens para o painel do operador: células publicadas, em quarentena, abaixo do k, com salto retido.
export async function calcularAgregado(env, agora = new Date(), anterior = null, diag = null) {
  const desde = diasAtras(LIMITES.janelaAgregadoDias, agora);
  // LIMIT explícito: o banco nunca devolve mais que isto para a memória do Worker (a barreira de dia já segura o volume).
  const linhas = ((await env.DB.prepare('SELECT idh, slug, dia, nivel_min, nivel_max, xp_min, ouro_min, abates_min, drops_min FROM medicoes WHERE dia >= ? ORDER BY dia DESC LIMIT ?').bind(desde, LIMITES.maxLinhasAgregado).all()).results || []).filter(l => slugPermitido(l.slug));
  const celulas = new Map();
  for (const l of linhas) {
    const chave = `${l.slug}|${l.nivel_min}|${l.nivel_max}`;
    let c = celulas.get(chave);
    if (!c) { c = { slug: l.slug, nivelMin: l.nivel_min, nivelMax: l.nivel_max, porInstalacao: new Map(), primeiroDia: l.dia }; celulas.set(chave, c); }
    if (l.dia < c.primeiroDia) c.primeiroDia = l.dia;
    if (!c.porInstalacao.has(l.idh)) c.porInstalacao.set(l.idh, []);
    c.porInstalacao.get(l.idh).push(l);
  }
  const antigas = new Map((anterior?.celulas || []).map(c => [`${c.slug}|${c.nivelMin}|${c.nivelMax}`, c]));
  const saida = [];
  const emQuarentena = diasAtras(LIMITES.quarentenaDias, agora);
  for (const [chave, c] of celulas) {
    const n = c.porInstalacao.size;
    // k-anonimato: célula já publicada continua com 5 instalações; célula NOVA só entra com 8 (D9).
    if (n < (antigas.has(chave) ? LIMITES.kMinimo : LIMITES.kCelulaNova)) { if (diag) diag.abaixo_do_k++; continue; }
    if (c.primeiroDia > emQuarentena) { if (diag) diag.em_quarentena++; continue; }       // quarentena: a célula precisa ter 3 dias
    // 1 voto por instalação (a mediana dos dias dela), por mais lotes que ela mande.
    const voto = (campo) => [...c.porInstalacao.values()].map(ls => quantil(ls.map(x => x[campo]).sort((a, b) => a - b), 0.5));
    const xp = resumir(voto('xp_min')), ouro = resumir(voto('ouro_min')), ab = resumir(voto('abates_min')), dr = resumir(voto('drops_min'));
    if (!xp || !ouro || !ab || !dr) continue;
    const cel = { slug: c.slug, nivelMin: c.nivelMin, nivelMax: c.nivelMax, n,
      xpMin: { mediana: arred(xp.mediana), q1: arred(xp.q1), q3: arred(xp.q3) },
      ouroMin: { mediana: arred(ouro.mediana), q1: arred(ouro.q1), q3: arred(ouro.q3) },
      abatesMin: { mediana: arred(ab.mediana), q1: arred(ab.q1), q3: arred(ab.q3) },
      dropsMin: { mediana: arred(dr.mediana), q1: arred(dr.q1), q3: arred(dr.q3) } };
    // Salto brusco com poucas instalações: mantém o valor já publicado (e deixa a marca para a dona do projeto ver no painel).
    const velha = antigas.get(chave);
    if (velha && n < LIMITES.nGrande && velha.xpMin?.mediana > 0 && Math.abs(cel.xpMin.mediana - velha.xpMin.mediana) / velha.xpMin.mediana > LIMITES.saltoMaximo) {
      saida.push({ ...velha, salto_retido: true });
      if (diag) diag.salto_retido++;
      continue;
    }
    saida.push(cel);
  }
  saida.sort((a, b) => (a.slug + a.nivelMin).localeCompare(b.slug + b.nivelMin));
  if (diag) diag.publicadas = Math.min(saida.length, 2000);
  return { v: 1, gerado: dia(agora), celulas: saida.slice(0, 2000) };
}

// Trava de recálculo: só UM recálculo por vez. Na memória (mesmo isolate) e num "aluguel" no banco (isolates diferentes):
// quem não consegue a trava recebe o cache que já existe (mesmo velho) em vez de recalcular junto.
let calculando = null;
const respostaAgregado = (corpo) => new Response(corpo, { status: 200, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=3600' } });

// Devolve o valor do aluguel (a "posse"), ou null se outro isolate está calculando.
async function pegarTrava(env, agora) {
  const ate = agora + LIMITES.travaAgregadoMs;
  const r = await env.DB.prepare("INSERT INTO travas (nome, ate) VALUES ('agregado', ?) ON CONFLICT(nome) DO UPDATE SET ate = excluded.ate WHERE travas.ate < ?").bind(ate, agora).run();
  return (r.meta?.changes || 0) > 0 ? ate : null;
}

// Sem cache e outro isolate calculando: NÃO devolve lista vazia cacheável (a borda guardaria 1 h). 503 curto, sem cache, o app tenta de novo.
const emCalculo = () => new Response(JSON.stringify({ erro: 'calculando' }), { status: 503, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'retry-after': '30' } });

async function agregado(request, env) {
  const agora = new Date();
  const linha = await env.DB.prepare('SELECT em, json FROM agregado_cache WHERE id = 1').first();
  if (linha && agora.getTime() - Number(linha.em) <= LIMITES.cacheAgregadoMs) return respostaAgregado(linha.json); // cache fresco
  if (calculando) { // outro recálculo em andamento neste isolate: cache velho, ou a mesma conta
    if (linha) return respostaAgregado(linha.json);
    const feito = await calculando;
    return feito === null ? emCalculo() : respostaAgregado(feito);
  }
  let corpo;
  calculando = (async () => {
    const posse = await pegarTrava(env, agora.getTime());
    if (posse === null) return linha?.json ?? null; // outro isolate calcula: cache velho (se houver) ou nada
    try {
      let anterior = null;
      try { anterior = linha ? JSON.parse(linha.json) : null; } catch { /* recalcula do zero */ }
      const novo = JSON.stringify(await calcularAgregado(env, agora, anterior));
      await env.DB.prepare('INSERT INTO agregado_cache (id, em, json) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET em = excluded.em, json = excluded.json').bind(agora.getTime(), novo).run();
      return novo;
    } finally {
      // Só solta o aluguel que ELE pegou: se o recálculo passou de 2 min e outro isolate já alugou, não apaga o dele.
      await env.DB.prepare("DELETE FROM travas WHERE nome = 'agregado' AND ate = ?").bind(posse).run();
    }
  })();
  try { corpo = await calculando; } finally { calculando = null; }
  if (corpo === null) return emCalculo();
  // Público e sem dado pessoal: pode ficar 1 h em cache na borda. Sem CORS (o app não é página).
  return respostaAgregado(corpo);
}

// Contagens da calibração para o painel do operador: medições aceitas por dia (7 dias), recusadas por motivo (hoje e 7 dias) e células
// publicadas, em quarentena, abaixo do k ou com salto retido. Só números; nenhuma linha de medição e nenhum id sai daqui.
const memoDiag = new WeakMap();
async function statsMedicao(env, agora) {
  const desde7 = diasAtras(6, agora);
  const aceitas = (await env.DB.prepare('SELECT dia, COUNT(*) AS n, COUNT(DISTINCT idh) AS inst FROM medicoes WHERE dia >= ? GROUP BY dia').bind(desde7).all()).results || [];
  const aceitasPorDia = {}, instalacoesPorDia = {};
  for (let i = 0; i < 7; i++) { const d = diasAtras(i, agora); aceitasPorDia[d] = 0; instalacoesPorDia[d] = 0; }
  for (const l of aceitas) { if (l.dia in aceitasPorDia) { aceitasPorDia[l.dia] = Number(l.n); instalacoesPorDia[l.dia] = Number(l.inst); } }
  const rec = (await env.DB.prepare('SELECT dia, motivo, n FROM medicoes_recusadas WHERE dia >= ?').bind(desde7).all()).results || [];
  const hoje = dia(agora);
  const recusadasHoje = {}, recusadas7 = {};
  for (const l of rec) {
    if (!MOTIVOS_RECUSA.includes(l.motivo)) continue;
    recusadas7[l.motivo] = (recusadas7[l.motivo] || 0) + Number(l.n);
    if (l.dia === hoje) recusadasHoje[l.motivo] = Number(l.n);
  }
  // A conta das células é cara (lê até 200 mil linhas): fica guardada por 5 min por banco, para o /stats não recalcular a cada abertura do painel.
  let diag = memoDiag.get(env.DB);
  if (!diag || agora.getTime() - diag.em > LIMITES.cacheStatsMs || agora.getTime() < diag.em) {
    const novo = { publicadas: 0, em_quarentena: 0, abaixo_do_k: 0, salto_retido: 0 };
    const cache = await env.DB.prepare('SELECT json FROM agregado_cache WHERE id = 1').first();
    let anterior = null;
    try { anterior = cache ? JSON.parse(cache.json) : null; } catch { /* sem cache legível: conta do zero */ }
    await calcularAgregado(env, agora, anterior, novo);
    diag = { em: agora.getTime(), celulas: novo };
    memoDiag.set(env.DB, diag);
  }
  return { medicoes_aceitas_por_dia: aceitasPorDia, instalacoes_medindo_por_dia: instalacoesPorDia, medicoes_recusadas_hoje: recusadasHoje, medicoes_recusadas_7_dias: recusadas7, celulas: { ...diag.celulas } };
}

// ---------- /stats ----------
async function stats(request, env) {
  if (await passouDoLimite(request, 'stats', LIMITES.statsPorJanela)) return json({ erro: 'muitos_pedidos' }, 429);
  const auth = request.headers.get('authorization') || '';
  const chave = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!env.STATS_KEY || !chave || !(await iguais(chave, env.STATS_KEY))) return json({ erro: 'nao_autorizado' }, 401);
  const agora = new Date();
  const hoje = dia(agora);
  const desde = diasAtras(29, agora);
  const linhas = (await env.DB.prepare('SELECT dia, COUNT(*) AS n FROM pings WHERE dia >= ? GROUP BY dia').bind(desde).all()).results || [];
  const contagem = Object.fromEntries(linhas.map(l => [l.dia, Number(l.n)]));
  const porDia = {};
  let somaSemana = 0;
  let somaMes = 0;
  for (let i = 0; i < 30; i++) {
    const d = diasAtras(i, agora);
    const n = contagem[d] || 0;
    porDia[d] = n;
    somaMes += n;
    if (i < 7) somaSemana += n;
  }
  const vs = (await env.DB.prepare('SELECT versao, COUNT(*) AS n FROM pings WHERE dia = ? GROUP BY versao').bind(hoje).all()).results || [];
  const versoesHoje = Object.fromEntries(vs.map(v => [v.versao || 'desconhecida', Number(v.n)]));
  return json({
    hoje: porDia[hoje],
    ontem: porDia[diasAtras(1, agora)],
    // Sem "únicos": os hashes mudam a cada dia de propósito. Estas somas contam instalação-dias (a mesma pessoa em 3 dias = 3).
    soma_7_dias: somaSemana,
    soma_30_dias: somaMes,
    por_dia: porDia,
    versoes_hoje: versoesHoje,
    slugs_descartados_hoje: Number((await env.DB.prepare('SELECT n FROM slugs_descartados WHERE dia = ?').bind(hoje).first())?.n) || 0,
    medicoes_hoje: Number((await env.DB.prepare('SELECT COUNT(*) AS n FROM medicoes WHERE dia = ?').bind(hoje).first())?.n) || 0,
    instalacoes_medindo_hoje: Number((await env.DB.prepare('SELECT COUNT(DISTINCT idh) AS n FROM medicoes WHERE dia = ?').bind(hoje).first())?.n) || 0,
    ...(await statsMedicao(env, agora)),
  });
}

// ---------- /painel ----------
// Página estática, SEM dado nenhum dentro: ela pede a chave, busca /stats com o cabeçalho Authorization e desenha os números
// com textContent (nada de innerHTML). A chave fica só na memória da aba (não vai para a URL nem para o armazenamento).
const PAINEL_HTML = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>PokeDeck: contador</title>
<style>body{font:15px system-ui,sans-serif;margin:24px;max-width:640px;color:#1b1530;background:#f7f5fc}h1{font-size:20px}input,button{font:inherit;padding:8px 10px;border-radius:8px;border:1px solid #b9a8e6}button{background:#6b3fd0;color:#fff;border-color:#6b3fd0;cursor:pointer}table{border-collapse:collapse;margin:12px 0;width:100%}td,th{border-bottom:1px solid #ddd5f2;padding:6px 8px;text-align:left}.n{font-size:28px;font-weight:700}.erro{color:#a1243a}</style></head><body>
<h1>PokeDeck: contagem de uso</h1>
<p>Digite a chave do painel. Ela não sai desta aba e não vai para o endereço.</p>
<form id="f"><input id="k" type="password" autocomplete="off" aria-label="Chave" placeholder="chave"> <button>Ver</button></form>
<p id="msg" class="erro" role="alert"></p><div id="out"></div>
<script>
const $=id=>document.getElementById(id);
function el(t,x,c){const e=document.createElement(t);if(x!=null)e.textContent=x;if(c)e.className=c;return e}
$('f').addEventListener('submit',async ev=>{ev.preventDefault();$('msg').textContent='';const out=$('out');out.replaceChildren();
 try{const r=await fetch('/stats',{headers:{authorization:'Bearer '+$('k').value},cache:'no-store'});
  if(r.status===401){$('msg').textContent='Chave errada.';return}
  if(!r.ok){$('msg').textContent='O servidor respondeu '+r.status+'.';return}
  const s=await r.json();
  const caixa=(t,v)=>{const d=el('div');d.append(el('div',v,'n'),el('div',t));return d};
  out.append(caixa('abriram hoje',s.hoje),caixa('ontem',s.ontem),caixa('soma de 7 dias (instalação-dias)',s.soma_7_dias),caixa('soma de 30 dias (instalação-dias)',s.soma_30_dias));
  const tb=el('table');for(const [d,n] of Object.entries(s.por_dia)){const tr=el('tr');tr.append(el('td',d),el('td',n));tb.append(tr)}
  const v=el('table');for(const [d,n] of Object.entries(s.versoes_hoje)){const tr=el('tr');tr.append(el('td','versão '+d),el('td',n));v.append(tr)}
  out.append(el('h2','Versões de hoje'),v,el('h2','Por dia'),tb);
  const tab=(obj,rot)=>{const t=el('table');const ks=Object.keys(obj);if(!ks.length){const tr=el('tr');tr.append(el('td','nenhuma'));t.append(tr)}for(const k of ks){const tr=el('tr');tr.append(el('td',rot?rot(k):k),el('td',obj[k]));t.append(tr)}return t};
  out.append(el('h2','Calibração: medições aceitas por dia'),tab(s.medicoes_aceitas_por_dia||{}));
  out.append(el('h2','Calibração: instalações medindo por dia'),tab(s.instalacoes_medindo_por_dia||{}));
  out.append(el('h2','Medições recusadas hoje, por motivo'),tab(s.medicoes_recusadas_hoje||{}));
  out.append(el('h2','Medições recusadas em 7 dias, por motivo'),tab(s.medicoes_recusadas_7_dias||{}));
  const c=s.celulas||{};
  out.append(el('h2','Células do agregado'),tab({publicadas:c.publicadas||0,'em quarentena':c.em_quarentena||0,'abaixo do mínimo de instalações':c.abaixo_do_k||0,'salto retido':c.salto_retido||0}));
 }catch{$('msg').textContent='Sem conexão com o servidor.'}});
</script></body></html>`;

async function painel(request) {
  if (await passouDoLimite(request, 'painel', LIMITES.painelPorJanela)) return json({ erro: 'muitos_pedidos' }, 429);
  return new Response(PAINEL_HTML, { status: 200, headers: {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
  } });
}

// ---------- /relato ----------
// Mesmo conjunto de regras do app (RelatoLimpeza.cs): e-mail, caminhos do Windows, chaves e tokens, documentos e telefones,
// e "possíveis nicks" (o que vem depois de nick/apelido/jogador/conta/login... e @menções). Todas lineares (sem repetição aninhada).
// Só bloqueia quando o que vem depois de "nick", "senha"... tem cara de valor, não de palavra comum de frase ("o nick do jogo não aparece").
// COMUNS e SUFIXOS_VERBO são os mesmos do app (RelatoLimpeza.cs, Comuns e SufixosVerbo): mudou lá, muda aqui.
const COMUNS = new Set([
  'a', 'o', 'as', 'os', 'um', 'uma', 'uns', 'umas', 'e', 'é', 'eh', 'ou', 'do', 'da', 'dos', 'das', 'de', 'no', 'na', 'nos', 'nas', 'em', 'ao', 'aos', 'à',
  'pelo', 'pela', 'com', 'sem', 'para', 'pra', 'por', 'que', 'se', 'me', 'te', 'lhe', 'meu', 'minha', 'seu', 'sua', 'dele', 'dela', 'nosso',
  'não', 'nao', 'nem', 'já', 'ja', 'ainda', 'agora', 'sempre', 'nunca', 'só', 'so', 'mais', 'menos', 'muito', 'pouco', 'também', 'tambem', 'talvez', 'bem', 'mal',
  'aqui', 'ali', 'lá', 'la', 'onde', 'como', 'quando', 'porque', 'porém', 'mas', 'então', 'entao', 'depois', 'antes', 'ontem', 'hoje', 'amanhã', 'fora', 'dentro',
  'está', 'esta', 'estava', 'estão', 'foi', 'era', 'são', 'sao', 'ser', 'estar', 'ter', 'tem', 'tinha', 'fica', 'ficou', 'vai', 'vou', 'pode', 'podia', 'deve', 'precisa', 'quer', 'tá', 'ta',
  'isso', 'isto', 'esse', 'essa', 'esses', 'essas', 'este', 'estes', 'estas', 'aquele', 'aquela', 'tudo', 'nada', 'algo', 'outro', 'outra', 'outros', 'mesmo', 'mesma', 'cada', 'todo', 'toda', 'todos', 'todas',
  'lento', 'lenta', 'rápido', 'rapido', 'rápida', 'rapida', 'premium', 'gratuita', 'gratuito', 'grátis', 'gratis', 'forte', 'fraca', 'fraco', 'ótimo', 'otimo', 'chato', 'chata', 'tarde', 'admin',
  'sim', 'ok', 'certo', 'certa', 'errado', 'errada', 'correto', 'correta', 'igual', 'diferente', 'normal', 'estranho', 'estranha', 'vazio', 'vazia', 'duplicado', 'duplicada', 'repetido', 'repetida',
  'novo', 'nova', 'velho', 'velha', 'antigo', 'antiga', 'atual', 'grande', 'pequeno', 'pequena', 'longo', 'longa', 'curto', 'curta', 'bonito', 'feio', 'bugado', 'bugada', 'travado', 'travada', 'quebrado', 'quebrada',
  'aparece', 'aparecem', 'some', 'somem', 'mostra', 'mostram', 'muda', 'mudam', 'volta', 'voltam', 'trava', 'travam', 'fecha', 'abre', 'carrega', 'carregam', 'funciona', 'cai', 'reseta', 'perde', 'sai', 'vem', 'fica', 'sumindo', 'jogo', 'deck', 'app', 'conta', 'senha', 'nick', 'login', 'tela', 'painel', 'botão', 'botao', 'lista', 'nome', 'lado', 'tempo', 'hora', 'vez', 'dia', 'dias',
  'the', 'is', 'was', 'not', 'and', 'or', 'in', 'on', 'at', 'for', 'of', 'to', 'it', 'this', 'that', 'with', 'from', 'my', 'your', 'wrong', 'missing', 'empty', 'same', 'different', 'new', 'old', 'shows', 'show', 'changed', 'reset',
]);
const SUFIXOS_VERBO = ['ou', 'ei', 'eu', 'iu', 'ando', 'endo', 'indo', 'aram', 'eram', 'iram', 'ava', 'avam', 'am', 'mos', 'ar', 'er', 'ir', 'ado', 'ada', 'ido', 'ida', 'ados', 'adas'];
// Depois de "senha é" / "nick é" (verbo ser explícito) só particípio ("a senha é pedida") conta como frase: "hunter" e "gamer" terminam em "er" mas são valores.
const SUFIXOS_PARTICIPIO = ['ado', 'ada', 'ido', 'ida', 'ados', 'adas'];
// A palavra inteira (espaço ou quebra de linha) sem aspas e pontuação das pontas: quantos caracteres saíram do começo e o miolo. Colchetes ficam (são as marcas). Igual a RelatoLimpeza.Aparar.
export function aparar(palavra) {
  const ini = palavra.match(/^["'“‘(<{]*/u)[0].length;
  return { ini, miolo: palavra.slice(ini).replace(/[.,;:!?)"'”’>}]+$/u, '') };
}
// O trecho só tem marcas do passo 1 (e pontuação): já está limpo, nunca é suspeito. Igual a RelatoLimpeza.SoMarcas.
const MARCA_RE = /\[(?:e-mail|chave|caminho|documento|telefone|nome|nick|removido)\]/g;
export function soMarcas(v) { return new RegExp(MARCA_RE.source).test(v) && !/[\p{L}\p{Nd}]/u.test(v.replace(MARCA_RE, '')); }
// Dígito ou símbolo: valor. Só letras: valor, a menos que seja palavra comum ou (livre = frase corrida, sem rótulo ":" ou "=") verbo em minúsculas.
export function parecerValor(bruto, livre, depoisDeE = false) {
  const v = aparar(bruto).miolo;
  if (!v || soMarcas(v) || v.includes('\u0001')) return false; // vazio, uma marca que já foi trocada ou um trecho que outra regra já guardou
  if (/[^\p{L}]/u.test(v)) return true; // dígito, "_", "-", "." no meio...
  const baixo = v.toLowerCase();
  if (COMUNS.has(baixo)) return false;
  if (livre && v === baixo && (depoisDeE ? SUFIXOS_PARTICIPIO : SUFIXOS_VERBO).some((s) => v.length >= s.length + 2 && v.endsWith(s))) return false;
  return true;
}
// CPF (11 dígitos) ou CNPJ (14) com os dígitos verificadores certos: documento de verdade (mesma regra de RelatoLimpeza.DocumentoValido).
export function documentoValido(dig) {
  if (!/^\d+$/.test(dig) || (dig.length !== 11 && dig.length !== 14) || new Set(dig).size === 1) return false;
  const d = [...dig].map(Number);
  const calc = (n, pesos) => { let soma = 0; for (let i = 0; i < n; i++) soma += d[i] * pesos[i]; const r = soma % 11; return r < 2 ? 0 : 11 - r; };
  if (dig.length === 11) return calc(9, [10, 9, 8, 7, 6, 5, 4, 3, 2]) === d[9] && calc(10, [11, 10, 9, 8, 7, 6, 5, 4, 3, 2]) === d[10];
  return calc(12, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]) === d[12] && calc(13, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]) === d[13];
}
// Troca só o miolo do grupo "val" (a palavra inteira sem aspas e pontuação das pontas) pela marca; o rótulo e as pontas ficam. Só se tiver cara de valor (quando valida) e o tamanho mínimo.
function valor(marca, livre, valida, minimo) {
  return (m, g) => {
    const { ini, miolo } = aparar(g.val);
    if (miolo.length < minimo || (valida && !parecerValor(miolo, livre, g.e !== undefined))) return m;
    const i = m.lastIndexOf(g.val) + ini; // "val" é sempre o último trecho do casamento
    return m.slice(0, i) + marca + m.slice(i + miolo.length);
  };
}
function aplicar(regras, t, trocas) {
  for (const [re, sub, tipo] of regras) {
    t = t.replace(re, (...args) => {
      const m = args[0];
      const g = typeof args[args.length - 1] === 'object' ? args[args.length - 1] : {};
      const novo = typeof sub === 'function' ? sub(m, g) : sub;
      if (novo !== m && trocas) trocas[tipo] = (trocas[tipo] || 0) + 1;
      return novo;
    });
  }
  return t;
}
function opacoLimpo(t, trocas) {
  return t.replace(OPACO, (m) => {
    if (!(((/\d/.test(m) && /[A-Za-z]/.test(m)) || /^[0-9a-fA-F]+$/.test(m)))) return m;
    if (trocas) trocas.chave = (trocas.chave || 0) + 1;
    return '[chave]';
  });
}
// O token INTEIRO (a palavra depois de um rótulo de senha ou nick) já é, sozinho, dado certo que as regras trocam por marcas (e-mail, @menção, chave longa, CPF válido...): não é suspeito, só limpa.
// Se elas limpariam só um PEDAÇO ("Joao$@2024" -> "Joao$[nick]"), o token continua suspeito inteiro (igual a RelatoLimpeza.TemDadoCerto).
export function temDadoCerto(valorBruto) {
  const v = aparar(valorBruto).miolo;
  if (!v) return false;
  if (soMarcas(v)) return true;
  const s = aplicar(FRACAS, opacoLimpo(aplicar(COMPLETAS, v)));
  return s !== v && soMarcas(s);
}
const OPACO = /[A-Za-z0-9_\-+\/=]{32,}/g;
// Passo 2: rótulos de senha e nick (mesma lista de RelatoLimpeza.RegrasRotulo). O valor é a PALAVRA INTEIRA (espaço ou quebra de linha), sem aspas e pontuação das pontas. Rodam sobre o texto que o passo 1
// já limpou: o token inteiro sai da frente (marca [chave]/[nick] sem revisão; com revisão, fica guardado e volta igual no fim), então nenhuma regra limpa só um pedaço dele. Último item: tamanho mínimo.
// Até 3 palavras entre o rótulo e o "é" ("minha senha nova é X", "meu nick no jogo é X"): só quando depois delas vem mesmo um "é"/"era"/"is"/"was"/"=" (igual a RelatoLimpeza.Lacuna).
// A lacuna PARA no primeiro é/e/eh/era/is/was/mas/ou e nunca atravessa vírgula, ponto e vírgula, ":" ou "=" ("minha senha é Tigre77, é isso" não engole o verbo e o valor).
const LACUNA = '(?:(?:\\s+(?!(?:não|nao|nem|nunca|ainda|já|ja|é|e|eh|era|is|was|mas|ou)(?=\\s))[^\\s:=,;]+){1,3}?(?=\\s+(?:é|era|is|was|=)\\s))?';
// Artigo antes do valor ("meu nick é o Ash123"): só vale se a palavra seguinte é valor forte (igual a RelatoLimpeza.Artigo e ValorForte).
const ARTIGO = '(?<art>(?:o|a|os|as|um|uma|the|an)\\s+)?';
export function valorForte(v) { return v.length > 0 && (v[0] !== v[0].toLowerCase() || /[^\p{L}]/u.test(v)); }
const ROTULOS = [
  [/(?<!\b(?:battle|season)\s+)\b(?:password|passwd|pwd|pass|senha)(?:\s*(?:=>|->|[:=])|\s+[-–—](?=\s))\s*(?<val>\S+)/gi, '[chave]', false, 'chave', 3],
  [new RegExp('\\b(?:password|passwd|pwd|senha)' + LACUNA + '\\s+(?<e>é|e|eh|era|is|was)\\s+' + ARTIGO + '(?<val>\\S+)', 'gi'), '[chave]', true, 'chave', 3], // "minha senha é X", "minha senha nova é X", "password is X" (sem dois-pontos)
  [new RegExp('\\b(?:meu|minha|my)\\s+(?:nick|apelido|nome\\s+no\\s+jogo|nickname|usu[aá]rio|username|conta|login)' + LACUNA + '\\s+(?<e>é|e|eh|is|=)\\s+' + ARTIGO + '(?<val>\\S+)', 'gi'), '[nick]', true, 'nick', 2], // "meu nick é Zezinho", "meu nick no jogo é Zezinho"
  [/\b(?:nick|nickname|apelido|jogador|player|usuario|usuário|username|account|(?:nick|nome|apelido)\s+(?:no|do)\s+jogo)\s*[:=]\s*(?<val>\S+)/gi, '[nick]', false, 'nick', 2],
  [new RegExp('\\b(?:nick|nickname|apelido)\\s+(?:(?:no|do|da)\\s+jogo\\s+)?(?:(?<e>é|eh|is)\\s+)?' + ARTIGO + '(?<val>\\S+)', 'gi'), '[nick]', true, 'nick', 2],
  [new RegExp('\\b(?:usu[aá]rio|username|user|login)' + LACUNA + '\\s+(?<e>é|eh|is)\\s+' + ARTIGO + '(?<val>\\S+)', 'gi'), '[nick]', true, 'nick', 2],
];
// Passo 1: limpezas COMPLETAS (o padrão inteiro do dado, nunca um pedaço), sobre o texto todo.
const COMPLETAS = [
  [/[A-Za-zÀ-ÿ0-9._%+\-]{1,64}@[A-Za-z0-9\-]{1,63}(?:\.[A-Za-z0-9\-]{1,63}){1,8}/g, '[e-mail]', 'e-mail'],
  [/\beyJ[A-Za-z0-9_\-]{5,}(?:\.[A-Za-z0-9_\-]*){0,2}/g, '[chave]', 'chave'],
  [/\b(?:ghp|gho|ghs|github_pat|sk|pk|xox[a-z]?)[_-][A-Za-z0-9_\-]{10,}/g, '[chave]', 'chave'],
  [/\b(?:Bearer|Basic|OAuth)\s+[A-Za-z0-9._~+\/=\-]{8,}/gi, '[chave]', 'chave'],
  [/\b[A-Za-z]:\\(?:[^\\\r\n"'<>|]+\\)*[^\\\s"'<>|]*/g, '[caminho]', 'caminho'], // pasta com espaço (C:\Users\Ana Silva\...) também
  [/\b[A-Za-z]:\/[^\s"'<>|]*/g, '[caminho]', 'caminho'],
  [/[\\][\\][A-Za-z0-9._$\-]+[\\][^\s"'<>|]*/g, '[caminho]', 'caminho'],
  [/(?:\/Users|\/home)\/[^\s"'<>|]+/g, '[caminho]', 'caminho'],
  [/\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b/g, '[chave]', 'chave'], // chave Pix aleatória, ids
  [/(?<![\d.,/-])\d{3}\.\d{3}\.\d{3}-\d{2}(?!\d)/g, '[documento]', 'documento'],
  [/(?<![\d.,/-])\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}(?!\d)/g, '[documento]', 'documento'],
  // CPF/CNPJ só com dígitos: com os dígitos verificadores certos é documento e limpa sozinho. Sem isso (contexto de documento por perto, ou 11 dígitos soltos)
  // é um trecho SUSPEITO do passo 2 (NUMEROS): o app pergunta; o Worker só limpa quando o relato NÃO chegou revisado. Tudo antes da regra de telefone, que também casaria 11 dígitos.
  [/(?<!\d)\d{11}(?:\d{3})?(?!\d)/g, (m) => (documentoValido(m) ? '[documento]' : m), 'documento'],
  [/(?<!\d)[1-9][1-9]9\d{8}(?!\d)/g, '[telefone]', 'telefone'], // 11 dígitos com cara de telefone (DDD, 9, oito dígitos): dado certo, limpa sozinho
  [/(?<![\d.,/-])\d{3}[. ]\d{3}[. ]\d{3}[-. ]\d{2}(?![\d.,/-])/g, (m) => (documentoValido(m.replace(/\D/g, '')) ? '[documento]' : m), 'documento'], // CPF com espaço ou ponto no lugar do traço ("529 982 247 25"): só com os dígitos verificadores certos
  [/\b(?:rg|identidade)\b[^\n\d]{0,10}(?<val>\d{1,2}\.?\d{3}\.?\d{3}-?[\dXx])(?!\d)/gi, valor('[documento]', false, false, 3), 'documento'], // RG, só com "rg" ou "identidade" por perto
  [/(?<![\d.,/-])\d{9}-\d{2}(?!\d)/g, (m) => (documentoValido(m.replace('-', '')) ? '[documento]' : m), 'documento'], // CPF escrito 123456789-09: só com os dígitos verificadores certos
  [/(?<!\d)(?:\+?55\s?)?0?\(?\d{2}\)?[\s.-]?(?:9[\s.-]?)?\d{4}[-.\s]?\d{4}(?!\d)/g, (m) => (/^\d{11}$/.test(m) ? m : '[telefone]'), 'telefone'], // 11 dígitos soltos: passo 2 (NUMEROS)
  [/%[A-Za-z_][A-Za-z0-9_]{1,30}%[\\/][^\s"'<>|]*/g, '[caminho]', 'caminho'], // %USERPROFILE%\Desktop\x
  [/(?:\bAppData|\bLocalAppData|\bDesktop|\bDocuments|\bDownloads)[\\/][^\s"'<>|]+/gi, '[caminho]', 'caminho'], // AppData\Local\... sem unidade
  [/\bAKIA[0-9A-Z]{16}\b/g, '[chave]', 'chave'],
  [/\b(?:secret|token|api[_-]?key)(?:\s+d[oae]s?\s+[^\s:=]+)?\s*[:=]\s*(?<val>\S+)/gi, valor('[chave]', false, false, 3), 'chave'], // token e chave de API ("token:", "token do bot:"): dado certo
  [/\b(?:secret|token|api[_-]?key)(?:\s+d[oae]s?\s+[^\s:=]+)?\s+(?:é|eh|is)\s+(?<val>(?=\S*[\d_@#$%&*+=/\\-])\S+)/gi, valor('[chave]', false, false, 3), 'chave'], // "meu token é abc123def456" (sem dois-pontos; precisa de dígito ou símbolo)
  [/(?<![A-Za-z0-9_\-])[A-Za-z0-9_\-]{20,}\.[A-Za-z0-9_\-]{5,}\.[A-Za-z0-9_\-]{10,}(?![A-Za-z0-9_\-])/g, '[chave]', 'chave'], // token em 3 partes separadas por ponto (formato do Discord)
  [/\b[A-Za-z0-9._%+\-]{1,64}\s+(?:at|arroba)\s+[A-Za-z0-9\-]{1,63}\s+(?:dot|ponto)\s+[A-Za-z]{2,10}\b/gi, '[e-mail]', 'e-mail'], // "ana at gmail dot com"
  [/\b(?:conta|nome|login|user)\s*[:=]\s*(?<val>\S+)/gi, valor('[nome]', false, false, 2), 'nome'], // rótulos genéricos: só limpam (o app não pergunta)
];
// Passo 2 (números): 11 ou 14 dígitos que não são CPF/CNPJ válido nem têm cara de telefone: o app pergunta; sem revisão, o Worker limpa.
const NUMEROS = [
  [/(?<=\b(?:pix|cpf|cnpj|rg|doc|documento)\b[^\n\d]{0,20})(?<!\d)\d{11}(?:\d{3})?(?!\d)/gi, (m) => (/^[1-9][1-9]9\d{8}$/.test(m) ? m : '[documento]'), 'documento'],
  [/(?<!\d)\d{11}(?:\d{3})?(?!\d)(?=[^\n\d]{0,20}\b(?:cpf|cnpj|rg|doc|documento)\b)/gi, (m) => (/^[1-9][1-9]9\d{8}$/.test(m) ? m : '[documento]'), 'documento'],
  [/(?<!\d)\d{11}(?!\d)/g, '[telefone]', 'telefone'],
];
// Passo 3: regras FRACAS (casam um pedaço de uma palavra: "ana@x", "@ricardo"). Rodam por último, com os trechos suspeitos escondidos.
const FRACAS = [
  [/[A-Za-zÀ-ÿ0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}/g, '[e-mail]', 'e-mail'], // e-mail sem ponto (user@localhost, pix: ana@x)
  [/(?<![A-Za-zÀ-ÿ0-9._%+\-])@[A-Za-z0-9_]{2,30}/g, '[nick]', 'nick'],
];
const MARCAS = new Set(['e-mail', 'chave', 'caminho', 'documento', 'telefone', 'nome', 'nick', 'removido']);
// Devolve o texto limpo e quantas trocas fez por tipo (o app usa a contagem para avisar; nada some em silêncio).
// A ordem é a de RelatoLimpeza.Limpar: (1) limpezas completas sobre o texto inteiro, (2) palavra inteira depois de senha/nick/usuário e números suspeitos, (3) regras fracas.
// revisado = o app mostrou a prévia e a pessoa respondeu sobre cada trecho suspeito (o que ela disse que era senha ou nick o app já tirou, virou [removido]):
// as regras de trecho suspeito NÃO rodam de novo, para não apagar o que ela disse que não era. O resto (dado certo) roda sempre.
export function redigirContando(texto, { revisado = false } = {}) {
  let t = String(texto).replace(/[\u0001\u0002]/g, '');
  const trocas = {};
  const guardados = []; // o texto de cada valor suspeito escondido atrás de \u0001N\u0002
  const marcas = []; // a marca que ele vira sem revisão ([chave] ou [nick])
  const esconder = (v, marca) => { guardados.push(v); marcas.push(marca); return '\u0001' + (guardados.length - 1) + '\u0002'; };
  t = aplicar(COMPLETAS, t, trocas);
  t = opacoLimpo(t, trocas);
  for (const [re, marca, livre, tipo, minimo] of ROTULOS) {
    const novos = []; // [valor, marca] dos suspeitos desta regra
    t = t.replace(re, (...args) => {
      const m = args[0];
      const g = args[args.length - 1];
      let { ini, miolo } = aparar(g.val);
      let i = m.lastIndexOf(g.val) + ini; // "val" é sempre o último trecho do casamento
      if (g.art !== undefined && !valorForte(miolo)) {
        // "meu nick é An e esqueci a senha": depois do artigo vem palavra fraca, então o artigo é que pode ser o valor (igual a RelatoLimpeza.Suspeita)
        miolo = g.art.trimEnd();
        if (miolo.length < minimo || !parecerValor(miolo, livre, g.e !== undefined) || temDadoCerto(miolo)) return m;
        i = m.length - g.val.length - g.art.length;
      } else if (miolo.length < minimo || !parecerValor(miolo, livre, g.e !== undefined) || temDadoCerto(miolo)) return m;
      if (!revisado) trocas[tipo] = (trocas[tipo] || 0) + 1;
      novos.push([miolo, marca]);
      return m.slice(0, i) + esconder(miolo, marca) + m.slice(i + miolo.length);
    });
    if (novos.length) t = esconderIguais(t, novos, esconder);
  }
  if (!revisado) t = aplicar(NUMEROS, t, trocas);
  t = aplicar(FRACAS, t, trocas);
  // a pessoa já respondeu (revisado): o valor volta como o app mandou; sem revisão, vira a marca
  t = t.replace(/\u0001(\d+)\u0002/g, (m, n) => (revisado ? guardados[Number(n)] : marcas[Number(n)]) ?? '');
  return { texto: t, trocas };
}
// O valor sem o embrulho que a pessoa pôs em volta (` « » * ~ [ ]): "`Tigre#77`" e "[Lince#5]" dão "Tigre#77" e "Lince#5". Null quando não há embrulho. Igual a RelatoLimpeza.SemEmbrulho.
export function semEmbrulho(v) {
  if (soMarcas(v)) return null;
  let a = 0;
  let b = v.length;
  while (a < b && '`«*~['.includes(v[a])) a++;
  while (b > a && '`»*~]'.includes(v[b - 1])) b--;
  const r = v.slice(a, b);
  return r.length < 2 || r === v || soMarcas(r) ? null : r;
}
// Esconde, atrás da marca interna, as outras ocorrências (palavra inteira, sem maiúscula/minúscula) dos suspeitos novos e do valor sem embrulho (igual a RelatoLimpeza.EsconderIguais).
function esconderIguais(t, novos, esconder) {
  const variantes = new Map(); // minúsculas -> marca
  for (const [v, marca] of novos) {
    if (!variantes.has(v.toLowerCase())) variantes.set(v.toLowerCase(), marca);
    const sem = semEmbrulho(v);
    if (sem && !variantes.has(sem.toLowerCase())) variantes.set(sem.toLowerCase(), marca);
  }
  const lista = [...variantes.keys()].filter((v) => v.length > 0).sort((a, b) => b.length - a.length);
  if (!lista.length) return t;
  // minúsculas sem mudar o tamanho ("İ" viraria 2 caracteres em toLowerCase: fica como está), para as posições baterem com o texto
  const baixo = Array.from(t, (c) => { const l = c.toLowerCase(); return l.length === c.length ? l : c; }).join('');
  const ehLetraOuNumero = (c) => c !== undefined && /[\p{L}\p{N}@]/u.test(c);
  // varre sem montar regex (o valor pode ter qualquer tamanho): marcas internas \u0001N\u0002 já postas são puladas
  let saida = '';
  let pos = 0;
  while (pos < t.length) {
    const c = t[pos];
    if (c === '\u0001') {
      const fim = t.indexOf('\u0002', pos);
      if (fim < 0) break;
      saida += t.slice(pos, fim + 1);
      pos = fim + 1;
      continue;
    }
    let achou = null;
    if (!ehLetraOuNumero(t[pos - 1])) {
      for (const v of lista) {
        if (baixo.startsWith(v, pos) && !ehLetraOuNumero(t[pos + v.length]) && !dentroDeColchetes(t, pos, pos + v.length)) { achou = v; break; }
      }
    }
    if (achou) {
      const marca = variantes.get(achou);
      saida += esconder(t.slice(pos, pos + achou.length), marca);
      pos += achou.length;
    } else {
      saida += c;
      pos++;
    }
  }
  return saida + t.slice(pos);
}
// A ocorrência está dentro de uma marca [..] ("[e-mail]" não é a palavra "mail"). Igual a RelatoLimpeza.DentroDeColchetes.
function dentroDeColchetes(s, i, fim) {
  const ab = i > 0 ? s.lastIndexOf('[', i - 1) : -1;
  if (ab < 0 || (i > 0 && s.lastIndexOf(']', i - 1) > ab)) return false;
  const fe = s.indexOf(']', fim);
  const abDepois = s.indexOf('[', fim);
  return fe >= 0 && (abDepois < 0 || fe < abDepois);
}
// Segunda barreira (a limpeza com prévia e confirmação é feita no app): se algo escapou, some aqui também.
export function redigir(texto, opcoes) { return redigirContando(texto, opcoes).texto; }

function semMencao(t) { return t.replace(/@/g, '@​').replace(/\r/g, ''); }

function cerca(conteudo) {
  const maior = Math.max(0, ...(conteudo.match(/`+/g) || []).map(s => s.length));
  const c = '`'.repeat(Math.max(3, maior + 1));
  return `${c}\n${conteudo}\n${c}`;
}

export function montarIssue(tipo, texto, versao, diagnostico) {
  const rotulo = tipo === 'bug' ? 'bug' : 'sugestão';
  const primeira = semMencao(texto).split('\n').find(l => l.trim()) || (tipo === 'bug' ? 'Bug' : 'Sugestão');
  const titulo = `[${tipo === 'bug' ? 'Bug' : 'Sugestão'}] ${primeira.replace(/\s+/g, ' ').trim().slice(0, 70).replace(/#(?=\d)/g, '#​').replace(/https?:\/\//gi, '[link]')}`;
  let corpo = `**Tipo:** ${tipo === 'bug' ? 'Bug' : 'Sugestão'}\n**Versão do app:** ${versao}\n\n${cerca(semMencao(texto))}\n`;
  if (diagnostico) corpo += `\n<details><summary>Diagnóstico anexado (limpo pelo app)</summary>\n\n${cerca(semMencao(diagnostico))}\n\n</details>\n`;
  corpo += '\n_Enviado pelo botão "Reportar bug / sugestão" do PokeDeck._';
  return { title: titulo, body: corpo, labels: [rotulo] };
}

async function relato(request, env, fetchImpl) {
  if (await passouDoLimite(request, 'relato', LIMITES.relatosPorJanela)) return json({ erro: 'muitos_pedidos' }, 429);
  const { obj, erro } = await lerCorpo(request, LIMITES.corpoRelato);
  if (erro) return erro;
  const tipo = obj.tipo;
  if (tipo !== 'bug' && tipo !== 'sugestao') return json({ erro: 'tipo_invalido' }, 400);
  if (typeof obj.texto !== 'string') return json({ erro: 'texto_invalido' }, 400);
  if (obj.texto.length > LIMITES.texto * 2) return json({ erro: 'texto_grande' }, 413); // antes de redigir
  const limpo = redigirContando(obj.texto.trim(), { revisado: obj.revisado === true });
  const texto = limpo.texto;
  if (texto.length < LIMITES.textoMin) return json({ erro: 'texto_curto' }, 400);
  if (texto.length > LIMITES.texto) return json({ erro: 'texto_grande' }, 413);
  const versao = typeof obj.versao === 'string' && VERSAO_RE.test(obj.versao) ? obj.versao : 'desconhecida';
  let diagnostico = null;
  if (tipo === 'bug' && obj.diagnostico != null) {
    if (typeof obj.diagnostico !== 'string') return json({ erro: 'diagnostico_invalido' }, 400);
    if (obj.diagnostico.length > LIMITES.diagnostico) return json({ erro: 'diagnostico_grande' }, 413);
    const d = redigirContando(obj.diagnostico);
    diagnostico = d.texto;
    for (const [k, v] of Object.entries(d.trocas)) limpo.trocas[k] = (limpo.trocas[k] || 0) + v;
  }
  if (!env.GITHUB_TOKEN || !env.GITHUB_REPO) return json({ erro: 'servidor_sem_configuracao' }, 503);

  // Trava geral por dia (contador sem identificar ninguém).
  const max = Number(env.MAX_RELATOS_DIA) || LIMITES.relatosPorDiaPadrao;
  const hojeR = dia();
  const feitos = Number((await env.DB.prepare('SELECT n FROM relatos_dia WHERE dia = ?').bind(hojeR).first())?.n) || 0;
  if (feitos >= max) return json({ erro: 'limite_do_dia' }, 429);

  const issue = montarIssue(tipo, texto, versao, diagnostico);
  const r = await criarIssue(env, issue, fetchImpl);
  if (!r.ok) {
    // O relato NÃO se perde: vai para uma fila curta (reenviada pelo agendador do Worker) e o app é avisado do erro.
    const naFila = await guardarNaFila(env, issue);
    if (naFila) await contarRelato(env, hojeR);
    return json({ erro: 'github_falhou', status: r.status, na_fila: naFila }, 502);
  }
  await contarRelato(env, hojeR);
  return json({ ok: true, url: r.url, limpeza: limpo.trocas }); // o app mostra o que o servidor ainda limpou (normalmente nada)
}

async function contarRelato(env, d) {
  await env.DB.prepare('INSERT INTO relatos_dia (dia, n) VALUES (?, 1) ON CONFLICT(dia) DO UPDATE SET n = n + 1').bind(d).run();
}

async function criarIssue(env, issue, fetchImpl) {
  try {
    const resposta = await fetchImpl(`https://api.github.com/repos/${env.GITHUB_REPO}/issues`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${String(env.GITHUB_TOKEN).trim()}`,
        accept: 'application/vnd.github+json',
        'content-type': 'application/json',
        'user-agent': 'pokedeck-relatos',
        'x-github-api-version': '2022-11-28',
      },
      body: JSON.stringify(issue),
    });
    if (!resposta.ok) return { ok: false, status: resposta.status };
    let url;
    try { url = (await resposta.json()).html_url; } catch { /* sem link */ }
    return { ok: true, url };
  } catch {
    return { ok: false, status: 0 };
  }
}

// ---------- fila de relatos que o GitHub não aceitou ----------
async function guardarNaFila(env, issue) {
  try {
    const itens = Number((await env.DB.prepare('SELECT COUNT(*) AS n FROM fila').first())?.n) || 0;
    if (itens >= LIMITES.maxFila) return false;
    await env.DB.prepare('INSERT INTO fila (id, dia, corpo) VALUES (?, ?, ?)').bind(crypto.randomUUID(), dia(), JSON.stringify(issue)).run();
    return true;
  } catch {
    return false;
  }
}

// Chamado pelo agendador (cron do wrangler.toml): tenta de novo os relatos da fila, apaga os que o GitHub aceitou,
// descarta os com mais de 7 dias e apaga pings com mais de 120 dias.
export async function reenviarFila(env, fetchImpl = fetch) {
  await limparAntigos(env);
  if (!env.GITHUB_TOKEN || !env.GITHUB_REPO) return { enviados: 0, restam: 0 };
  const lista = (await env.DB.prepare('SELECT id, corpo FROM fila ORDER BY dia, id').all()).results || [];
  let enviados = 0;
  for (const k of lista) {
    let issue;
    try { issue = JSON.parse(k.corpo); } catch { await env.DB.prepare('DELETE FROM fila WHERE id = ?').bind(k.id).run(); continue; }
    const r = await criarIssue(env, issue, fetchImpl);
    if (!r.ok) break; // o GitHub ainda está fora: tenta na próxima rodada
    await env.DB.prepare('DELETE FROM fila WHERE id = ?').bind(k.id).run();
    enviados++;
  }
  return { enviados, restam: lista.length - enviados };
}

export async function limparAntigos(env, agora = new Date()) {
  await env.DB.prepare('DELETE FROM pings WHERE dia < ?').bind(diasAtras(LIMITES.diasGuardados, agora)).run();
  await env.DB.prepare('DELETE FROM fila WHERE dia < ?').bind(diasAtras(LIMITES.diasFila, agora)).run();
  await env.DB.prepare('DELETE FROM relatos_dia WHERE dia < ?').bind(diasAtras(3, agora)).run();
  await env.DB.prepare('DELETE FROM slugs_descartados WHERE dia < ?').bind(diasAtras(3, agora)).run();
  await env.DB.prepare('DELETE FROM medicoes_recusadas WHERE dia < ?').bind(diasAtras(30, agora)).run();
  await env.DB.prepare('DELETE FROM medicoes WHERE dia < ?').bind(diasAtras(LIMITES.janelaAgregadoDias + 7, agora)).run();
}

// ---------- entrada ----------
export async function tratar(request, env, fetchImpl = fetch) {
  const { pathname } = new URL(request.url);
  const rota = { '/ping': ['POST', ping], '/relato': ['POST', relato], '/medicao': ['POST', medicao], '/agregado': ['GET', agregado], '/stats': ['GET', stats], '/painel': ['GET', painel] }[pathname];
  if (!rota) return json({ erro: 'nao_encontrado' }, 404);
  if (request.method !== rota[0]) return json({ erro: 'metodo' }, 405);
  try {
    return await rota[1](request, env, fetchImpl);
  } catch {
    return json({ erro: 'erro_interno' }, 500); // sem detalhes, e nada é registrado
  }
}

export default {
  fetch: (request, env) => tratar(request, env),
  scheduled: (_evento, env, ctx) => { ctx.waitUntil(reenviarFila(env)); },
};
