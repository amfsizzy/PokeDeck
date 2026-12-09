// Testes do Worker: node --test servidor/teste/worker.test.mjs   (sem internet, sem Cloudflare)
import test from 'node:test';
import assert from 'node:assert/strict';
import { tratar, _zerarLimites, montarIssue, reenviarFila, LIMITES } from '../worker.js';
import { kvFalso } from './kv-falso.mjs';

const ID = 'a'.repeat(32);
const novoEnv = (extra = {}) => ({ USO: kvFalso(), GITHUB_TOKEN: 'ghp_FALSO_SO_PARA_TESTE_123456', GITHUB_REPO: 'dono/repo', STATS_KEY: 'chave-de-teste', ...extra });
const post = (rota, corpo, headers = {}) => new Request('https://x.test' + rota, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof corpo === 'string' ? corpo : JSON.stringify(corpo) });
const get = (rota, headers = {}) => new Request('https://x.test' + rota, { headers });
const githubOk = (guarda) => async (url, init) => { guarda.push({ url, init, issue: JSON.parse(init.body) }); return new Response(JSON.stringify({ html_url: 'https://github.com/dono/repo/issues/1' }), { status: 201 }); };

test.beforeEach(() => _zerarLimites());

test('ping conta uma vez por dia e guarda só o hash', async () => {
  const env = novoEnv();
  for (let i = 0; i < 3; i++) assert.equal((await tratar(post('/ping', { id: ID, versao: '0.1.0' }), env)).status, 200);
  assert.equal(env.USO.dados.size, 1);
  const [chave, v] = [...env.USO.dados.entries()][0];
  assert.match(chave, /^u:\d{4}-\d{2}-\d{2}:[a-f0-9]{32}$/);
  assert.ok(!chave.includes(ID), 'o id não pode estar na chave');
  assert.ok(!JSON.stringify(v).includes(ID), 'o id não pode estar no valor');
});

test('ping recusa id/forma inválidos e corpo grande', async () => {
  const env = novoEnv();
  assert.equal((await tratar(post('/ping', { id: 'curto', versao: '0.1.0' }), env)).status, 400);
  assert.equal((await tratar(post('/ping', 'não é json'), env)).status, 400);
  assert.equal((await tratar(post('/ping', { id: ID, x: 'a'.repeat(5000) }), env)).status, 413);
  assert.equal(env.USO.dados.size, 0);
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
  assert.equal((await livre(post('/relato', { tipo: 'bug', texto: 'a'.repeat(LIMITES.texto + 1) }), env, f)).status, 413);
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
  const tudo = JSON.stringify([...env.USO.dados.entries()]) + JSON.stringify(guarda);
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
  const hashes = [...env.USO.dados.keys()].map(k => k.split(':')[2]);
  assert.equal(hashes.length, 2);
  assert.notEqual(hashes[0], hashes[1]);
  const t = JSON.stringify([...env.USO.dados.entries()]);
  assert.ok(!/ip|user-agent|agent/i.test(t.replace(/"v":"[\d.]+"/g, '')), 'só hash e versão no disco');
});

test('exige content-type application/json (página de terceiros não consegue postar sem CORS)', async () => {
  const env = novoEnv();
  const semTipo = (rota, corpo) => new Request('https://x.test' + rota, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(corpo) });
  assert.equal((await tratar(semTipo('/ping', { id: ID, versao: '0.3.0' }), env)).status, 415);
  assert.equal((await tratar(semTipo('/relato', { tipo: 'bug', texto: 'abcdef' }), env, githubOk([]))).status, 415);
  assert.equal(env.USO.dados.size, 0);
  const r = await tratar(post('/ping', { id: ID, versao: '0.3.0' }), env);
  assert.equal(r.headers.get('access-control-allow-origin'), null, 'sem CORS liberado');
});

test('GitHub fora do ar: 502 para o app, relato vai para a fila e é reenviado depois', async () => {
  const env = novoEnv(); const guarda = [];
  const r = await tratar(post('/relato', { tipo: 'bug', texto: 'relato que não pode se perder' }), env, async () => new Response('x', { status: 503 }));
  assert.equal(r.status, 502);
  assert.equal((await r.json()).na_fila, true);
  const fila = [...env.USO.dados.keys()].filter(k => k.startsWith('f:'));
  assert.equal(fila.length, 1);
  assert.equal((await reenviarFila(env, async () => new Response('x', { status: 503 }))).enviados, 0, 'GitHub ainda fora: continua na fila');
  assert.equal([...env.USO.dados.keys()].filter(k => k.startsWith('f:')).length, 1);
  const res = await reenviarFila(env, githubOk(guarda));
  assert.equal(res.enviados, 1);
  assert.equal(guarda.length, 1);
  assert.ok(guarda[0].issue.body.includes('relato que não pode se perder'));
  assert.equal([...env.USO.dados.keys()].filter(k => k.startsWith('f:')).length, 0);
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
