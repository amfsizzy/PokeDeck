// Testes do Worker: node --test servidor/teste/worker.test.mjs   (sem internet, sem Cloudflare)
import test from 'node:test';
import assert from 'node:assert/strict';
import { tratar, _zerarLimites, montarIssue, reenviarFila, limparAntigos, LIMITES } from '../worker.js';
import { d1Falso } from './d1-falso.mjs';

const ID = 'a'.repeat(32);
const novoEnv = (extra = {}) => ({ DB: d1Falso(), GITHUB_TOKEN: 'ghp_FALSO_SO_PARA_TESTE_123456', GITHUB_REPO: 'dono/repo', STATS_KEY: 'chave-de-teste', ...extra });
const post = (rota, corpo, headers = {}) => new Request('https://x.test' + rota, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof corpo === 'string' ? corpo : JSON.stringify(corpo) });
const get = (rota, headers = {}) => new Request('https://x.test' + rota, { headers });
const githubOk = (guarda) => async (url, init) => { guarda.push({ url, init, issue: JSON.parse(init.body) }); return new Response(JSON.stringify({ html_url: 'https://github.com/dono/repo/issues/1' }), { status: 201 }); };

test.beforeEach(() => _zerarLimites());

test('ping conta uma vez por dia e guarda só o hash', async () => {
  const env = novoEnv();
  for (let i = 0; i < 3; i++) assert.equal((await tratar(post('/ping', { id: ID, versao: '0.1.0' }), env)).status, 200);
  const linhas = env.DB.linhas('pings');
  assert.equal(linhas.length, 1);
  assert.match(linhas[0].dia, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(linhas[0].hash, /^[a-f0-9]{32}$/);
  assert.equal(linhas[0].versao, '0.1.0');
  assert.ok(!env.DB.tudo().includes(ID), 'o id não pode estar em lugar nenhum do banco');
});

test('ping recusa id/forma inválidos e corpo grande', async () => {
  const env = novoEnv();
  assert.equal((await tratar(post('/ping', { id: 'curto', versao: '0.1.0' }), env)).status, 400);
  assert.equal((await tratar(post('/ping', 'não é json'), env)).status, 400);
  assert.equal((await tratar(post('/ping', { id: ID, x: 'a'.repeat(5000) }), env)).status, 413);
  assert.equal(env.DB.linhas('pings').length, 0);
});

test('/stats exige a chave e conta únicos', async () => {
  const env = novoEnv();
  await tratar(post('/ping', { id: 'b'.repeat(32), versao: '0.1.0' }), env);
  await tratar(post('/ping', { id: 'c'.repeat(32), versao: '0.2.0' }), env);
  await tratar(post('/ping', { id: 'c'.repeat(32), versao: '0.2.0' }), env);
  assert.equal((await tratar(get('/stats'), env)).status, 401);
  assert.equal((await tratar(get('/stats', { authorization: 'Bearer errada' }), env)).status, 401);
  assert.equal((await tratar(get('/stats?chave=chave-de-teste'), env)).status, 401, 'a chave não vale na URL');
  const r = await tratar(get('/stats', { authorization: 'Bearer chave-de-teste' }), env);
  assert.equal(r.status, 200);
  const s = await r.json();
  assert.equal(s.hoje, 2); assert.equal(s.soma_7_dias, 2); assert.equal(s.soma_30_dias, 2);
  assert.ok(!('unicos_7_dias' in s), 'não existe contagem de únicos: os dias não se ligam');
  assert.deepEqual(s.versoes_hoje, { '0.1.0': 1, '0.2.0': 1 });
});

test('/stats sem STATS_KEY configurada nunca autoriza', async () => {
  const env = novoEnv({ STATS_KEY: undefined });
  assert.equal((await tratar(get('/stats', { authorization: 'Bearer ' }), env)).status, 401);
});

test('relato de bug cria issue com rótulo, diagnóstico e sem mencionar ninguém', async () => {
  const env = novoEnv(); const guarda = [];
  const r = await tratar(post('/relato', { tipo: 'bug', texto: 'Travou @fulano ao abrir ```x``` meu e-mail é a@b.com', versao: '0.1.0', diagnostico: 'linha 1\nlinha 2' }), env, githubOk(guarda));
  assert.equal(r.status, 200);
  assert.equal((await r.json()).url, 'https://github.com/dono/repo/issues/1');
  const { url, init, issue } = guarda[0];
  assert.equal(url, 'https://api.github.com/repos/dono/repo/issues');
  assert.equal(init.headers.authorization, 'Bearer ghp_FALSO_SO_PARA_TESTE_123456');
  assert.deepEqual(issue.labels, ['bug']);
  assert.ok(issue.title.startsWith('[Bug] '));
  assert.ok(!/@(?!\u200b)/.test(issue.body), 'menção ativa sobrou');
  assert.ok(!issue.body.includes('a@b.com'));
  assert.ok(issue.body.includes('linha 2'));
});

test('sugestão ignora diagnóstico e usa o rótulo sugestão', async () => {
  const env = novoEnv(); const guarda = [];
  const r = await tratar(post('/relato', { tipo: 'sugestao', texto: 'Que tal um tema claro?', versao: '0.1.0', diagnostico: 'não deve ir' }), env, githubOk(guarda));
  assert.equal(r.status, 200);
  assert.deepEqual(guarda[0].issue.labels, ['sugestão']);
  assert.ok(!guarda[0].issue.body.includes('não deve ir'));
});

test('relato valida tipo, tamanho e forma', async () => {
  const env = novoEnv(); const guarda = [];
  const f = githubOk(guarda);
  const livre = (...a) => { _zerarLimites(); return tratar(...a); }; // cada pedido como se viesse de uma pessoa diferente
  assert.equal((await livre(post('/relato', { tipo: 'outro', texto: 'abcdef' }), env, f)).status, 400);
  assert.equal((await livre(post('/relato', { tipo: 'bug', texto: 'ab' }), env, f)).status, 400);
  assert.equal((await livre(post('/relato', { tipo: 'bug', texto: 'z'.repeat(LIMITES.texto + 1) }), env, f)).status, 413);
  assert.equal((await livre(post('/relato', { tipo: 'bug', texto: 'abcdef', diagnostico: 'x'.repeat(LIMITES.diagnostico + 1) }), env, f)).status, 413);
  assert.equal((await livre(post('/relato', { tipo: 'bug', texto: 'abcdef', diagnostico: { a: 1 } }), env, f)).status, 400);
  assert.equal((await livre(post('/relato', { tipo: 'bug', texto: 'x'.repeat(LIMITES.corpoRelato + 10) }), env, f)).status, 413);
  assert.equal(guarda.length, 0);
});

test('limite por IP: o 4º relato seguido é recusado, e o IP não é guardado', async () => {
  const env = novoEnv(); const guarda = [];
  const ip = { 'cf-connecting-ip': '203.0.113.7' };
  const codigos = [];
  for (let i = 0; i < 5; i++) codigos.push((await tratar(post('/relato', { tipo: 'bug', texto: 'texto ' + i + ' ok' }, ip), env, githubOk(guarda))).status);
  assert.deepEqual(codigos, [200, 200, 200, 429, 429]);
  assert.equal(guarda.length, 3);
  const tudo = env.DB.tudo() + JSON.stringify(guarda);
  assert.ok(!tudo.includes('203.0.113.7'), 'o IP apareceu no que foi guardado');
  // outro IP não é afetado
  assert.equal((await tratar(post('/relato', { tipo: 'bug', texto: 'outro ip ok' }, { 'cf-connecting-ip': '203.0.113.8' }), env, githubOk(guarda))).status, 200);
});

test('trava geral do dia', async () => {
  const env = novoEnv({ MAX_RELATOS_DIA: '2' }); const guarda = [];
  const codigos = [];
  for (let i = 0; i < 4; i++) { _zerarLimites(); codigos.push((await tratar(post('/relato', { tipo: 'bug', texto: 'relato numero ' + i }), env, githubOk(guarda))).status); }
  assert.deepEqual(codigos, [200, 200, 429, 429]);
});

test('sem token ou repositório: 503, nada enviado; GitHub fora do ar: 502 sem vazar detalhes', async () => {
  const sem = novoEnv({ GITHUB_TOKEN: undefined });
  assert.equal((await tratar(post('/relato', { tipo: 'bug', texto: 'abcdef' }), sem, githubOk([]))).status, 503);
  const env = novoEnv();
  const r = await tratar(post('/relato', { tipo: 'bug', texto: 'abcdef' }), env, async () => new Response('x', { status: 500 }));
  assert.equal(r.status, 502);
  assert.ok(!(await r.text()).includes('ghp_'));
});

test('o mesmo id dá hashes DIFERENTES em dias diferentes (não dá para ligar os dias)', async () => {
  const env = novoEnv();
  const RealDate = Date;
  const dias = ['2030-01-01T10:00:00Z', '2030-01-02T10:00:00Z'];
  for (const d of dias) {
    globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [d])); } static now() { return new RealDate(d).getTime(); } };
    try { assert.equal((await tratar(post('/ping', { id: ID, versao: '0.3.0' }), env)).status, 200); } finally { globalThis.Date = RealDate; }
  }
  const hashes = env.DB.linhas('pings').map(l => l.hash);
  assert.equal(hashes.length, 2);
  assert.notEqual(hashes[0], hashes[1]);
  assert.deepEqual(Object.keys(env.DB.linhas('pings')[0]).sort(), ['dia', 'hash', 'versao'], 'só dia, hash e versão no disco');
});

test('exige content-type application/json (página de terceiros não consegue postar sem CORS)', async () => {
  const env = novoEnv();
  const semTipo = (rota, corpo) => new Request('https://x.test' + rota, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(corpo) });
  assert.equal((await tratar(semTipo('/ping', { id: ID, versao: '0.3.0' }), env)).status, 415);
  assert.equal((await tratar(semTipo('/relato', { tipo: 'bug', texto: 'abcdef' }), env, githubOk([]))).status, 415);
  assert.equal(env.DB.linhas('pings').length, 0);
  const r = await tratar(post('/ping', { id: ID, versao: '0.3.0' }), env);
  assert.equal(r.headers.get('access-control-allow-origin'), null, 'sem CORS liberado');
});

test('GitHub fora do ar: 502 para o app, relato vai para a fila e é reenviado depois', async () => {
  const env = novoEnv(); const guarda = [];
  const r = await tratar(post('/relato', { tipo: 'bug', texto: 'relato que não pode se perder' }), env, async () => new Response('x', { status: 503 }));
  assert.equal(r.status, 502);
  assert.equal((await r.json()).na_fila, true);
  assert.equal(env.DB.linhas('fila').length, 1);
  assert.equal((await reenviarFila(env, async () => new Response('x', { status: 503 }))).enviados, 0, 'GitHub ainda fora: continua na fila');
  assert.equal(env.DB.linhas('fila').length, 1);
  const res = await reenviarFila(env, githubOk(guarda));
  assert.equal(res.enviados, 1);
  assert.equal(guarda.length, 1);
  assert.ok(guarda[0].issue.body.includes('relato que não pode se perder'));
  assert.equal(env.DB.linhas('fila').length, 0);
});

test('erro de rede ao falar com o GitHub também vai para a fila (sem 500)', async () => {
  const env = novoEnv();
  const r = await tratar(post('/relato', { tipo: 'sugestao', texto: 'ideia boa aqui' }), env, async () => { throw new Error('rede'); });
  assert.equal(r.status, 502);
  assert.equal((await r.json()).na_fila, true);
});

test('rotas e métodos', async () => {
  const env = novoEnv();
  assert.equal((await tratar(get('/ping'), env)).status, 405);
  assert.equal((await tratar(post('/stats', {}), env)).status, 405);
  assert.equal((await tratar(get('/qualquer'), env)).status, 404);
});

test('resposta sem cookies e sem cache', async () => {
  const r = await tratar(post('/ping', { id: ID, versao: '0.1.0' }), novoEnv());
  assert.equal(r.headers.get('set-cookie'), null);
  assert.equal(r.headers.get('cache-control'), 'no-store');
});

test('issue: cerca de código maior que qualquer crase do texto e título curto', () => {
  const i = montarIssue('bug', '````` muitas crases\nsegunda linha', '0.1.0', null);
  assert.ok(i.body.includes('``````\n'));
  assert.ok(i.title.length <= 85);
});

test('/painel é página estática sem dado nenhum, com CSP fechada; os números só vêm do /stats com a chave', async () => {
  const env = novoEnv();
  await tratar(post('/ping', { id: ID, versao: '0.3.3' }), env);
  const r = await tratar(get('/painel'), env);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/html/);
  assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
  assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  const html = await r.text();
  assert.ok(!html.includes(ID) && !html.includes('chave-de-teste'), 'sem id nem chave dentro da página');
  assert.ok(!/innerHTML|document\.write|eval\(/.test(html), 'a página só escreve com textContent');
  assert.ok(!html.includes('localStorage') && !html.includes('?chave'), 'a chave não vai para URL nem armazenamento');
  assert.equal((await tratar(get('/stats'), env)).status, 401, 'sem chave nada sai');
  assert.equal((await tratar(post('/painel', {}), env)).status, 405);
});

test('limpeza: pings com mais de 120 dias e fila com mais de 7 dias somem; os recentes ficam', async () => {
  const env = novoEnv();
  const hoje = new Date();
  const d = (n) => new Date(hoje.getTime() - n * 86400000).toISOString().slice(0, 10);
  for (const [dia, h] of [[d(1), 'a'], [d(119), 'b'], [d(121), 'c']]) await env.DB.prepare('INSERT INTO pings (dia, hash, versao) VALUES (?, ?, ?)').bind(dia, h, '0.1.0').run();
  for (const [dia, id] of [[d(1), 'f1'], [d(8), 'f2']]) await env.DB.prepare('INSERT INTO fila (id, dia, corpo) VALUES (?, ?, ?)').bind(id, dia, '{}').run();
  await limparAntigos(env, hoje);
  assert.deepEqual(env.DB.linhas('pings').map(l => l.hash).sort(), ['a', 'b']);
  assert.deepEqual(env.DB.linhas('fila').map(l => l.id), ['f1']);
});

test('/stats conta por dia e por versão com mais de 1 instalação em dias diferentes', async () => {
  const env = novoEnv();
  const hoje = new Date();
  const d = (n) => new Date(hoje.getTime() - n * 86400000).toISOString().slice(0, 10);
  for (const [dia, h, v] of [[d(0), 'a', '0.3.3'], [d(0), 'b', '0.3.3'], [d(0), 'c', '0.3.2'], [d(1), 'd', '0.3.2'], [d(10), 'e', '0.3.2'], [d(40), 'f', '0.3.2']])
    await env.DB.prepare('INSERT INTO pings (dia, hash, versao) VALUES (?, ?, ?)').bind(dia, h, v).run();
  const s = await (await tratar(get('/stats', { authorization: 'Bearer chave-de-teste' }), env)).json();
  assert.equal(s.hoje, 3); assert.equal(s.ontem, 1); assert.equal(s.soma_7_dias, 4); assert.equal(s.soma_30_dias, 5);
  assert.deepEqual(s.versoes_hoje, { '0.3.3': 2, '0.3.2': 1 });
});

test('ping com 1000 instalações no dia: 1 gravação cada, sem estourar nem repetir', async () => {
  const env = novoEnv();
  for (let i = 0; i < 1000; i++) { _zerarLimites(); await tratar(post('/ping', { id: i.toString(16).padStart(32, '0'), versao: '0.3.3' }), env); }
  for (let i = 0; i < 50; i++) { _zerarLimites(); await tratar(post('/ping', { id: i.toString(16).padStart(32, '0'), versao: '0.3.3' }), env); }
  assert.equal(env.DB.linhas('pings').length, 1000);
});

test('titulo da issue neutraliza referencias cruzadas e links', () => {
  const i = montarIssue('bug', 'veja dono/repo#123 e https://exemplo.test/x quebrou', '0.3.3', null);
  assert.ok(!/#\d/.test(i.title), i.title);
  assert.ok(!/https?:\/\//.test(i.title), i.title);
});

test('relato gigante e recusado antes de redigir (sem gastar CPU) e e-mail longo nao trava', async () => {
  const env = novoEnv();
  const r = await tratar(post('/relato', { tipo: 'bug', texto: 'a'.repeat(LIMITES.texto * 2 + 10), versao: '0.3.3' }), env);
  assert.ok([400, 413].includes(r.status), String(r.status));
  const t0 = Date.now();
  const { redigir } = await import('../worker.js');
  redigir('a'.repeat(20000));
  assert.ok(Date.now() - t0 < 200, 'regex de e-mail ficou lenta');
  assert.equal(redigir('fale com ana.silva@exemplo.com hoje'), 'fale com [e-mail] hoje');
});

test('/stats limita tentativas por IP', async () => {
  const env = novoEnv();
  let ultimo = 0;
  for (let i = 0; i < LIMITES.statsPorJanela + 3; i++) ultimo = (await tratar(get('/stats', { authorization: 'Bearer errada' }), env)).status;
  assert.equal(ultimo, 429);
});
