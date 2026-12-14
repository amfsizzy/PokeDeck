// PokeDeck: servidor do contador anônimo de uso e do relato de bug/sugestão (Cloudflare Worker + banco D1).
// Guarda tudo no D1 (binding DB, ver schema.sql). Passos de implantação em LEIA-ME.md. Nenhum segredo está neste arquivo: GITHUB_TOKEN e STATS_KEY são
// "secrets" configurados no Cloudflare (wrangler secret put).
//
// O que ele guarda no ping: só um HASH do id aleatório da instalação MISTURADO COM O DIA (por isso nem o mesmo
// aparelho dá o mesmo hash em dois dias: não dá para ligar um dia ao outro) e a versão do app. Nada de IP, cookie,
// user-agent, nome, conta ou horário exato. O limite de frequência por IP fica só na memória do Worker (some sozinho).
// Relato: vira uma issue no GitHub; se o GitHub falhar, o relato fica numa fila curta (7 dias) e é reenviado sozinho.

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
  kMinimo: 5,                  // instalações distintas para a célula sair no agregado
  quarentenaDias: 3,           // célula nova só entra depois de 3 dias
  janelaAgregadoDias: 30,
  saltoMaximo: 0.30,           // mediana nova a mais de 30% da publicada, com poucas instalações: não publica
  nGrande: 20,                 // com n >= 20 o app considera a amostra boa
  cacheAgregadoMs: 60 * 60 * 1000,
};

const ID_RE = /^[a-f0-9]{32}$/;
const SLUG_RE = /^[a-z0-9][a-z0-9_\-]{0,39}$/;
const VERSAO_RE = /^\d{1,3}\.\d{1,3}\.\d{1,3}$/;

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
let SAL = null; // gerado sob demanda: o Cloudflare proíbe aleatório no escopo global
const janelas = new Map();

async function passouDoLimite(request, tipo, max, agora = Date.now()) {
  const ip = request.headers.get('cf-connecting-ip') || 'sem-ip';
  const chave = tipo + ':' + (await sha256Hex((SAL ??= crypto.getRandomValues(new Uint8Array(16)).join('-')) + ip)).slice(0, 24); // o IP em si nunca é guardado
  for (const [k, v] of janelas) if (agora - v.inicio > LIMITES.janelaMs) janelas.delete(k);
  if (janelas.size > 20000) janelas.clear(); // trava de memória
  const atual = janelas.get(chave);
  if (!atual || agora - atual.inicio > LIMITES.janelaMs) {
    janelas.set(chave, { inicio: agora, n: 1 });
    return false;
  }
  atual.n++;
  return atual.n > max;
}
export function _zerarLimites() { janelas.clear(); }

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

async function medicao(request, env) {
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
  const feitos = Number((await env.DB.prepare('SELECT COUNT(*) AS n FROM medicoes WHERE dia = ? OR dia = ?').bind(hoje, diasAtras(1)).first())?.n) || 0;
  if (feitos >= max) return json({ erro: 'limite_do_dia' }, 429);
  const idh = (await sha256Hex((env.PEPPER || '') + '|medicao|' + obj.idm)).slice(0, 32);
  let novos = 0;
  for (const t of trechos) {
    const r = await env.DB.prepare('INSERT OR IGNORE INTO medicoes (idh, slug, dia, nivel_min, nivel_max, tempo_seg, abates, xp_min, ouro_min, abates_min, drops_min) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(idh, t.slug, obj.dia, t.nivelMin, t.nivelMax, Math.round(t.tempoSeg), Math.round(t.abates), t.xpMin, t.ouroMin, t.abatesMin, t.dropsMin).run();
    novos += r.meta?.changes || 0;
  }
  return json({ ok: true, novos });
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

export async function calcularAgregado(env, agora = new Date(), anterior = null) {
  const desde = diasAtras(LIMITES.janelaAgregadoDias, agora);
  const linhas = (await env.DB.prepare('SELECT idh, slug, dia, nivel_min, nivel_max, xp_min, ouro_min, abates_min, drops_min FROM medicoes WHERE dia >= ?').bind(desde).all()).results || [];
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
    if (n < LIMITES.kMinimo) continue;                // k-anonimato: menos de 5 instalações não sai
    if (c.primeiroDia > emQuarentena) continue;       // quarentena: a célula precisa ter 3 dias
    // 1 voto por instalação (a mediana dos dias dela), por mais lotes que ela mande.
    const voto = (campo) => [...c.porInstalacao.values()].map(ls => quantil(ls.map(x => x[campo]).sort((a, b) => a - b), 0.5));
    const xp = resumir(voto('xp_min')), ouro = resumir(voto('ouro_min')), ab = resumir(voto('abates_min')), dr = resumir(voto('drops_min'));
    if (!xp || !ouro || !ab || !dr) continue;
    const cel = { slug: c.slug, nivelMin: c.nivelMin, nivelMax: c.nivelMax, n,
      xpMin: { mediana: arred(xp.mediana), q1: arred(xp.q1), q3: arred(xp.q3) },
      ouroMin: { mediana: arred(ouro.mediana), q1: arred(ouro.q1), q3: arred(ouro.q3) },
      abatesMin: { mediana: arred(ab.mediana), q1: arred(ab.q1), q3: arred(ab.q3) },
      dropsMin: { mediana: arred(dr.mediana), q1: arred(dr.q1), q3: arred(dr.q3) } };
    // Salto brusco com poucas instalações: mantém o valor já publicado (e deixa a marca para a pessoa ver no painel).
    const velha = antigas.get(chave);
    if (velha && n < LIMITES.nGrande && velha.xpMin?.mediana > 0 && Math.abs(cel.xpMin.mediana - velha.xpMin.mediana) / velha.xpMin.mediana > LIMITES.saltoMaximo) {
      saida.push({ ...velha, salto_retido: true });
      continue;
    }
    saida.push(cel);
  }
  saida.sort((a, b) => (a.slug + a.nivelMin).localeCompare(b.slug + b.nivelMin));
  return { v: 1, gerado: dia(agora), celulas: saida.slice(0, 2000) };
}

async function agregado(request, env) {
  const agora = new Date();
  const linha = await env.DB.prepare('SELECT em, json FROM agregado_cache WHERE id = 1').first();
  let corpo = linha?.json;
  if (!linha || agora.getTime() - Number(linha.em) > LIMITES.cacheAgregadoMs) {
    let anterior = null;
    try { anterior = linha ? JSON.parse(linha.json) : null; } catch { /* recalcula do zero */ }
    corpo = JSON.stringify(await calcularAgregado(env, agora, anterior));
    await env.DB.prepare('INSERT INTO agregado_cache (id, em, json) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET em = excluded.em, json = excluded.json').bind(agora.getTime(), corpo).run();
  }
  // Público e sem dado pessoal: pode ficar 1 h em cache na borda. Sem CORS (o app não é página).
  return new Response(corpo, { status: 200, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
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
    medicoes_hoje: Number((await env.DB.prepare('SELECT COUNT(*) AS n FROM medicoes WHERE dia = ?').bind(hoje).first())?.n) || 0,
    instalacoes_medindo_hoje: Number((await env.DB.prepare('SELECT COUNT(DISTINCT idh) AS n FROM medicoes WHERE dia = ?').bind(hoje).first())?.n) || 0,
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
 }catch{$('msg').textContent='Sem conexão com o servidor.'}});
</script></body></html>`;

function painel() {
  return new Response(PAINEL_HTML, { status: 200, headers: {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
  } });
}

// ---------- /relato ----------
const REDACOES = [
  [/[A-Za-z0-9._%+\-]{1,64}@[A-Za-z0-9\-]{1,63}(?:\.[A-Za-z0-9\-]{1,63}){1,8}/g, '[e-mail]'],
  [/\beyJ[A-Za-z0-9_\-]{5,}(?:\.[A-Za-z0-9_\-]*){0,2}/g, '[token]'],
  [/\b(?:ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{10,}/g, '[token]'],
  [/\b[A-Za-z]:\\Users\\[^\\\s]+/gi, '%USER%'],
];
// Segunda barreira (a limpeza de verdade é feita no app): se algo escapou, some aqui também.
export function redigir(texto) {
  let t = String(texto);
  for (const [re, sub] of REDACOES) t = t.replace(re, sub);
  return t;
}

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
  const texto = redigir(obj.texto.trim());
  if (texto.length < LIMITES.textoMin) return json({ erro: 'texto_curto' }, 400);
  if (texto.length > LIMITES.texto) return json({ erro: 'texto_grande' }, 413);
  const versao = typeof obj.versao === 'string' && VERSAO_RE.test(obj.versao) ? obj.versao : 'desconhecida';
  let diagnostico = null;
  if (tipo === 'bug' && obj.diagnostico != null) {
    if (typeof obj.diagnostico !== 'string') return json({ erro: 'diagnostico_invalido' }, 400);
    if (obj.diagnostico.length > LIMITES.diagnostico) return json({ erro: 'diagnostico_grande' }, 413);
    diagnostico = redigir(obj.diagnostico);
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
  return json({ ok: true, url: r.url });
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
