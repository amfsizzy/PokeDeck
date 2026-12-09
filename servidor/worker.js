// PokeDeck: servidor do contador anônimo de uso e do relato de bug/sugestão (Cloudflare Worker).
// NÃO foi implantado. Passos em LEIA-ME.md. Nenhum segredo está neste arquivo: GITHUB_TOKEN e STATS_KEY são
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
  relatosPorJanela: 3,       // por IP, por janela
  pingsPorJanela: 20,
  janelaMs: 10 * 60 * 1000,
  relatosPorDiaPadrao: 50,   // trava geral por dia (env.MAX_RELATOS_DIA muda)
  diasGuardados: 120,
  diasFila: 7,
  maxFila: 200,
};

const ID_RE = /^[a-f0-9]{32}$/;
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
  const chave = `u:${hoje}:${hash}`;
  const ttl = LIMITES.diasGuardados * 86400;
  // Repetir no mesmo dia só regrava o mesmo valor (conta uma vez).
  await env.USO.put(chave, '1', { expirationTtl: ttl, metadata: { v: versao } });
  return json({ ok: true });
}

// ---------- /stats ----------
async function listarDia(env, d) {
  const prefixo = `u:${d}:`;
  const itens = [];
  let cursor;
  do {
    const r = await env.USO.list({ prefix: prefixo, cursor });
    for (const k of r.keys) itens.push({ hash: k.name.slice(prefixo.length), versao: k.metadata?.v });
    cursor = r.list_complete ? undefined : r.cursor;
  } while (cursor);
  return itens;
}

async function stats(request, env) {
  const auth = request.headers.get('authorization') || '';
  const chave = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!env.STATS_KEY || !chave || !(await iguais(chave, env.STATS_KEY))) return json({ erro: 'nao_autorizado' }, 401);
  const agora = new Date();
  const porDia = {};
  let somaSemana = 0;
  let somaMes = 0;
  const versoesHoje = {};
  for (let i = 0; i < 30; i++) {
    const d = diasAtras(i, agora);
    const itens = await listarDia(env, d);
    porDia[d] = itens.length;
    somaMes += itens.length;
    if (i < 7) somaSemana += itens.length;
    if (i === 0) {
      for (const it of itens) {
        const v = it.versao || 'desconhecida';
        versoesHoje[v] = (versoesHoje[v] || 0) + 1;
      }
    }
  }
  const hoje = dia(agora);
  return json({
    hoje: porDia[hoje],
    ontem: porDia[diasAtras(1, agora)],
    // Sem "únicos": os hashes mudam a cada dia de propósito. Estas somas contam instalação-dias (a mesma pessoa em 3 dias = 3).
    soma_7_dias: somaSemana,
    soma_30_dias: somaMes,
    por_dia: porDia,
    versoes_hoje: versoesHoje,
  });
}

// ---------- /relato ----------
const REDACOES = [
  [/[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)+/g, '[e-mail]'],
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
  const titulo = `[${tipo === 'bug' ? 'Bug' : 'Sugestão'}] ${primeira.replace(/\s+/g, ' ').trim().slice(0, 70)}`;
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
  const chaveDia = `r:${dia()}`;
  const feitos = Number(await env.USO.get(chaveDia)) || 0;
  if (feitos >= max) return json({ erro: 'limite_do_dia' }, 429);

  const issue = montarIssue(tipo, texto, versao, diagnostico);
  const r = await criarIssue(env, issue, fetchImpl);
  if (!r.ok) {
    // O relato NÃO se perde: vai para uma fila curta (reenviada pelo agendador do Worker) e o app é avisado do erro.
    const naFila = await guardarNaFila(env, issue);
    if (naFila) await env.USO.put(chaveDia, String(feitos + 1), { expirationTtl: 2 * 86400 });
    return json({ erro: 'github_falhou', status: r.status, na_fila: naFila }, 502);
  }
  await env.USO.put(chaveDia, String(feitos + 1), { expirationTtl: 2 * 86400 });
  return json({ ok: true, url: r.url });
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
    const itens = (await env.USO.list({ prefix: 'f:' })).keys.length;
    if (itens >= LIMITES.maxFila) return false;
    const chave = `f:${dia()}:${crypto.randomUUID()}`;
    await env.USO.put(chave, JSON.stringify(issue), { expirationTtl: LIMITES.diasFila * 86400 });
    return true;
  } catch {
    return false;
  }
}

// Chamado pelo agendador (cron do wrangler.toml): tenta de novo os relatos da fila e apaga os que o GitHub aceitou.
export async function reenviarFila(env, fetchImpl = fetch) {
  if (!env.GITHUB_TOKEN || !env.GITHUB_REPO) return { enviados: 0, restam: 0 };
  const lista = (await env.USO.list({ prefix: 'f:' })).keys;
  let enviados = 0;
  for (const k of lista) {
    const bruto = await env.USO.get(k.name);
    if (bruto === null) continue;
    let issue;
    try { issue = JSON.parse(bruto); } catch { await env.USO.delete(k.name); continue; }
    const r = await criarIssue(env, issue, fetchImpl);
    if (!r.ok) break; // o GitHub ainda está fora: tenta na próxima rodada
    await env.USO.delete(k.name);
    enviados++;
  }
  return { enviados, restam: lista.length - enviados };
}

// ---------- entrada ----------
export async function tratar(request, env, fetchImpl = fetch) {
  const { pathname } = new URL(request.url);
  const rota = { '/ping': ['POST', ping], '/relato': ['POST', relato], '/stats': ['GET', stats] }[pathname];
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
