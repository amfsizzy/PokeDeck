// Testes de /medicao e /agregado: node --test servidor/teste/medicao.test.mjs   (SQLite em memória, sem internet)
import test from 'node:test';
import assert from 'node:assert/strict';
import { tratar, _zerarLimites, resumir, calcularAgregado, limparAntigos, LIMITES } from '../worker.js';
import { d1Falso } from './d1-falso.mjs';

const novoEnv = (extra = {}) => ({ DB: d1Falso(), STATS_KEY: 'chave-de-teste', PEPPER: 'pimenta', ...extra });
const post = (rota, corpo, headers = {}) => new Request('https://x.test' + rota, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof corpo === 'string' ? corpo : JSON.stringify(corpo) });
const get = (rota, headers = {}) => new Request('https://x.test' + rota, { headers });
const hoje = () => new Date().toISOString().slice(0, 10);
const diaAtras = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const trecho = (o = {}) => ({ slug: 'pikachu_kanto', nivelMin: 10, nivelMax: 15, tempoSeg: 600, abates: 120, xpMin: 1200, ouroMin: 300, abatesMin: 12, dropsMin: 1.5, ...o });
const lote = (o = {}) => ({ v: 1, idm: 'a'.repeat(32), versao: '0.3.3', dia: hoje(), trechos: [trecho()], ...o });
const idDe = (i) => i.toString(16).padStart(32, '0');
test.beforeEach(() => _zerarLimites());

async function semear(env, instalacoes, { dia = diaAtras(5), xp = (i) => 1000 + i, slug = 'pikachu_kanto' } = {}) {
  for (let i = 0; i < instalacoes; i++)
    await env.DB.prepare('INSERT INTO medicoes (idh, slug, dia, nivel_min, nivel_max, tempo_seg, abates, xp_min, ouro_min, abates_min, drops_min) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .bind('h' + i, slug, dia, 10, 15, 600, 100, xp(i), 300, 12, 1).run();
}
const agregadoDe = async (env) => (await (await tratar(get('/agregado'), env)).json());

test('lote válido grava; o id de medição nunca vai para o banco; repetir no mesmo dia não duplica', async () => {
  const env = novoEnv();
  const r = await tratar(post('/medicao', lote()), env);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).novos, 1);
  assert.equal((await tratar(post('/medicao', lote()), env)).status, 200);
  const linhas = env.DB.linhas('medicoes');
  assert.equal(linhas.length, 1, '1 contribuição por instalação, caçada e dia');
  assert.match(linhas[0].idh, /^[a-f0-9]{32}$/);
  assert.ok(!JSON.stringify(linhas).includes('a'.repeat(32)), 'o id cru não pode estar no banco');
  assert.deepEqual(Object.keys(linhas[0]).sort(), ['abates', 'abates_min', 'dia', 'drops_min', 'idh', 'nivel_max', 'nivel_min', 'ouro_min', 'slug', 'tempo_seg', 'xp_min']);
});

test('campo a mais (nick, conta, ficha) derruba o lote inteiro; nada fica gravado', async () => {
  const env = novoEnv();
  for (const extra of [{ nick: 'x' }, { conta: 1 }, { pokemon: 'pikachu' }, { ativoId: 5 }]) {
    _zerarLimites();
    assert.equal((await tratar(post('/medicao', lote({ trechos: [trecho(), { ...trecho({ slug: 'eevee_kanto' }), ...extra }] })), env)).status, 400);
  }
  assert.equal((await tratar(post('/medicao', lote({ nick: 'fulano' })), env)).status, 400);
  assert.equal(env.DB.linhas('medicoes').length, 0);
});

test('valor fora da faixa física rejeita o lote inteiro (inclusive os trechos bons)', async () => {
  const env = novoEnv();
  for (const ruim of [trecho({ xpMin: 1e12 }), trecho({ abatesMin: 5000 }), trecho({ tempoSeg: 5 }), trecho({ nivelMin: 20, nivelMax: 10 }), trecho({ slug: 'A B' }), trecho({ xpMin: -1 }), trecho({ xpMin: 'muito' }), trecho({ nivelMin: 1.5 })]) {
    _zerarLimites();
    assert.equal((await tratar(post('/medicao', lote({ trechos: [trecho({ slug: 'mew_kanto' }), ruim] })), env)).status, 400, JSON.stringify(ruim));
  }
  assert.equal(env.DB.linhas('medicoes').length, 0);
});

test('formato: id, dia, versão do formato, número de trechos, tamanho, tipo', async () => {
  const env = novoEnv();
  const ok = async (corpo) => { _zerarLimites(); return (await tratar(post('/medicao', corpo), env)).status; };
  assert.equal(await ok(lote({ idm: 'curto' })), 400);
  assert.equal(await ok(lote({ dia: '2020-01-01' })), 400);
  assert.equal(await ok(lote({ v: 2 })), 400);
  assert.equal(await ok(lote({ trechos: [] })), 400);
  assert.equal(await ok(lote({ trechos: Array.from({ length: LIMITES.trechosPorLote + 1 }, (_, i) => trecho({ slug: 'mew_kanto' })) })), 400);
  assert.equal(await ok(lote({ trechos: [trecho()], extra: 'x'.repeat(9000) })), 413);
  assert.equal(await ok('não é json'), 400);
  const semTipo = new Request('https://x.test/medicao', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(lote()) });
  assert.equal((await tratar(semTipo, env)).status, 415);
  assert.equal(env.DB.linhas('medicoes').length, 0);
});

test('limite por IP e trava geral do dia', async () => {
  const env = novoEnv({ MAX_MEDICOES_DIA: '3' });
  const ip = { 'cf-connecting-ip': '203.0.113.9' };
  const cod = [];
  for (let i = 0; i < 7; i++) cod.push((await tratar(post('/medicao', lote({ idm: idDe(i + 1) }), ip), env)).status);
  assert.deepEqual(cod.slice(0, 3), [200, 200, 200]);
  assert.ok(cod.slice(3).every(c => c === 429), cod.join());
  assert.ok(!env.DB.tudo().includes('203.0.113.9'));
});

test('k-anonimato: célula NOVA com 7 instalações NÃO sai; com 8 sai (k=8, D9)', async () => {
  const env = novoEnv();
  await semear(env, 7);
  assert.equal((await agregadoDe(env)).celulas.length, 0);
  const env2 = novoEnv();
  await semear(env2, 8);
  const ag = await agregadoDe(env2);
  assert.equal(ag.celulas.length, 1);
  assert.equal(ag.celulas[0].n, 8);
  assert.equal(ag.celulas[0].slug, 'pikachu_kanto');
});

test('quarentena: célula com menos de 3 dias não sai', async () => {
  const env = novoEnv();
  await semear(env, 8, { dia: diaAtras(1) });
  assert.equal((await agregadoDe(env)).celulas.length, 0);
  const env2 = novoEnv();
  await semear(env2, 8, { dia: diaAtras(4) });
  assert.equal((await agregadoDe(env2)).celulas.length, 1);
});

test('um valor absurdo não move a mediana (Tukey) e um id com 100 envios vale 1 voto', async () => {
  const env = novoEnv();
  await semear(env, 9, { xp: () => 1000 }); // 9 instalações honestas + 1 malvado = 10
  await env.DB.prepare('INSERT INTO medicoes (idh, slug, dia, nivel_min, nivel_max, tempo_seg, abates, xp_min, ouro_min, abates_min, drops_min) VALUES (?,?,?,?,?,?,?,?,?,?,?)').bind('malvado', 'pikachu_kanto', diaAtras(5), 10, 15, 600, 100, 4.9e7, 300, 12, 1).run();
  for (let d = 6; d < 36; d++) await env.DB.prepare('INSERT OR IGNORE INTO medicoes (idh, slug, dia, nivel_min, nivel_max, tempo_seg, abates, xp_min, ouro_min, abates_min, drops_min) VALUES (?,?,?,?,?,?,?,?,?,?,?)').bind('malvado', 'pikachu_kanto', diaAtras(d), 10, 15, 600, 100, 4.9e7, 300, 12, 1).run();
  const c = (await agregadoDe(env)).celulas[0];
  assert.equal(c.n, 10, 'o malvado conta 1 instalação, não 31');
  assert.equal(c.xpMin.mediana, 1000);
  const r = resumir([1000, 1000, 1000, 1000, 1000, 1000, 9e9]);
  assert.equal(r.mediana, 1000);
});

test('salto brusco com poucas instalações mantém o valor já publicado', async () => {
  const env = novoEnv();
  const antes = { celulas: [{ slug: 'pikachu_kanto', nivelMin: 10, nivelMax: 15, n: 6, xpMin: { mediana: 1000, q1: 900, q3: 1100 }, ouroMin: { mediana: 1, q1: 1, q3: 1 }, abatesMin: { mediana: 1, q1: 1, q3: 1 }, dropsMin: { mediana: 1, q1: 1, q3: 1 } }] };
  await semear(env, 6, { xp: () => 2000 }); // mais que 30% acima
  const ag = await calcularAgregado(env, new Date(), antes);
  assert.equal(ag.celulas[0].xpMin.mediana, 1000);
  assert.equal(ag.celulas[0].salto_retido, true);
  const livre = await calcularAgregado(env, new Date(), null);
  assert.equal(livre.celulas.length, 0, 'com 6 instalações a célula ainda é nova (k=8)');
});

test('/agregado é público, sem dado pessoal, sem CORS, com cache de 1 h e guarda o cálculo', async () => {
  const env = novoEnv();
  await semear(env, 8);
  const r = await tratar(get('/agregado'), env);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('access-control-allow-origin'), null);
  assert.match(r.headers.get('cache-control'), /max-age=3600/);
  const texto = await r.text();
  assert.ok(!/h\d|idh|pimenta|chave|nick|conta/i.test(texto.replace(/pikachu_kanto/g, '')), 'nenhum id, chave ou nome no agregado');
  assert.equal(env.DB.linhas('agregado_cache').length, 1);
  await semear(env, 3, { slug: 'eevee_kanto' }); // dentro da hora: a resposta vem do cache
  assert.equal((await agregadoDe(env)).celulas.length, 1);
  assert.equal((await tratar(post('/agregado', {}), env)).status, 405);
});

test('/stats mostra quantas medições e instalações medindo hoje; limpeza apaga medições antigas', async () => {
  const env = novoEnv();
  await tratar(post('/medicao', lote()), env);
  const s = await (await tratar(get('/stats', { authorization: 'Bearer chave-de-teste' }), env)).json();
  assert.equal(s.medicoes_hoje, 1); assert.equal(s.instalacoes_medindo_hoje, 1);
  await semear(env, 1, { dia: diaAtras(60) });
  await limparAntigos(env, new Date());
  assert.ok(env.DB.linhas('medicoes').every(l => l.dia >= diaAtras(37)));
});
