// Teste do filtro do Modo assistente (assistente.js): node scripts/teste-assistente.cjs
// Garante que cookies, tokens, senhas, e-mails e ids de sessão NUNCA saem no instantâneo, mesmo escondidos no meio do estado.
const assert = require('assert');
const path = require('path');
const A = require(path.join(__dirname, '..', 'PokeIdleMulti', 'assistente.js'));

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('ok  ' + name); };

const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop';
const ALL_SECRETS = [JWT, 'joao.silva@gmail.com', 'Bearer abc123', 'a'.repeat(48), 'deadbeef'.repeat(5),
  '123e4567-e89b-12d3-a456-426614174000', 'auth-token=xyz', 'sessionid=zzz'];

ok('sanitize remove chaves com cara de segredo em qualquer nível', () => {
  const out = A.sanitize({
    nick: 'NickTeste', level: 10, token: 'x', cookie: 'y', senha: 'z', password: 'p', email: 'a@b.com', sessionId: 's',
    nested: { authToken: 't', refresh_token: 'r', ok: 1, deeper: { 'set-cookie': 'c', gold: 5, sid: '9' } },
    lista: [{ csrf: 'c', valor: 3 }],
  });
  const text = JSON.stringify(out);
  for (const bad of ['"token"', '"cookie"', '"senha"', '"password"', '"email"', '"sessionId"', 'authToken', 'refresh_token', 'set-cookie', '"sid"', 'csrf'])
    assert(!text.includes(bad), 'sobrou ' + bad);
  assert.strictEqual(out.nick, 'NickTeste');
  assert.strictEqual(out.nested.deeper.gold, 5);
  assert.strictEqual(out.lista[0].valor, 3);
});

ok('sanitize troca valores com cara de segredo (mesmo com chave inocente)', () => {
  const out = A.sanitize(Object.fromEntries(ALL_SECRETS.map((s, i) => ['campo' + i, s])));
  for (const v of Object.values(out)) assert.strictEqual(v, '[removido]');
  assert(!JSON.stringify(out).includes('gmail'));
});

ok('sanitize mantém dado de jogo normal', () => {
  const out = A.sanitize({ name: 'Pikachu', shiny: true, price: 1500, tags: ['a', 'b'], hp: 33.5 });
  assert.deepStrictEqual(out, { name: 'Pikachu', shiny: true, price: 1500, tags: ['a', 'b'], hp: 33.5 });
});

ok('sanitize limita profundidade, tamanho de texto e descarta função/NaN', () => {
  const deep = { a: { b: { c: { d: { e: { f: 1 } } } } } };
  assert.strictEqual(A.sanitize(deep).a.b.c.d.e, null);
  assert.strictEqual(A.sanitize('texto livre '.repeat(60)).length, 160);
  assert.strictEqual(A.sanitize(NaN), null);
  assert.strictEqual(A.sanitize(() => 1), null);
});

ok('só chaves da lista de permitidos entram no estado', () => {
  A.onMessage(JSON.stringify({ t: 'welcome', estado: {
    nick: 'NickTeste', level: 7, gold: 1000, token: 'SEGREDO', cookie: 'SEGREDO', emailConta: 'x@y.com', desconhecida: { a: 1 },
    items: { 200: 5 }, pokemons: [{ id: 1, name: 'Rattata', sessionToken: 'SEGREDO', preco: 10 }, { id: 2, name: 'Pidgey' }],
    lojaPrecos: { 1: 100 }, jwt: JWT,
  } }));
  const snap = JSON.parse(A.snapshot());
  const text = JSON.stringify(snap);
  assert(!text.includes('SEGREDO'));
  assert(!text.includes('x@y.com'));
  assert(!text.includes(JWT));
  assert.strictEqual(snap.conta.estado.nick, 'NickTeste');
  assert.strictEqual(snap.conta.estado.gold, 1000);
  assert.deepStrictEqual(snap.conta.estado.lojaPrecos, { 1: 100 }); // casa com a chave de mercado
  assert(!('desconhecida' in snap.conta.estado));
  assert(snap.conta.chavesNaoGravadas.includes('desconhecida'));
  assert(!snap.conta.chavesNaoGravadas.includes('token')); // nem o nome de chave secreta aparece
  assert.strictEqual(snap.deposito.total, 2);
  assert(!('sessionToken' in snap.deposito.pokemons[0]));
  assert.strictEqual(snap.deposito.pokemons[0].preco, 10);
  assert.strictEqual(snap.deposito.completo, true);
});

ok('deltas: pkMud atualiza, pkFora remove, chave ausente = não mudou', () => {
  A.onMessage(JSON.stringify({ t: 'estado', estado: { gold: 2000, pkMud: [{ id: 1, preco: 99 }], pkFora: [2] } }));
  const snap = JSON.parse(A.snapshot());
  assert.strictEqual(snap.conta.estado.gold, 2000);
  assert.strictEqual(snap.conta.estado.nick, 'NickTeste');
  assert.strictEqual(snap.deposito.total, 1);
  assert.strictEqual(snap.deposito.pokemons[0].preco, 99);
  assert.strictEqual(snap.deposito.pokemons[0].name, 'Rattata');
});

ok('mensagens de mercado: guarda a última de cada tipo, com hora, filtrada', () => {
  A.onMessage(JSON.stringify({ t: 'mercado', itens: [{ id: 5, preco: 300, vendedor: 'Fulano', token: 'SEGREDO' }], authToken: 'SEGREDO' }));
  A.onMessage(JSON.stringify({ t: 'mercado', itens: [{ id: 6, preco: 310 }] }));
  A.onMessage(JSON.stringify({ t: 'batalha', ev: [{ k: 'dano', token: 'SEGREDO' }] })); // não é lida
  const snap = JSON.parse(A.snapshot());
  const ring = snap.conta.mercado.mensagens.mercado;
  assert.strictEqual(ring.length, 2); // guarda as últimas 6 de cada tipo
  const m = ring[ring.length - 1];
  assert.strictEqual(m.dados.itens[0].id, 6);
  assert(m.em);
  assert(!JSON.stringify(snap).includes('SEGREDO'));
  assert(!('batalha' in snap.conta.mercado.mensagens));
});

ok('instantâneo e depósito cabem em 200 KB mesmo com milhares de pokémons', () => {
  const pokemons = Array.from({ length: 6000 }, (_, i) => ({ id: 1000 + i, name: 'Pokemon ' + i, level: i % 100, iv: [1, 2, 3, 4, 5, 6], preco: i }));
  A.onMessage(JSON.stringify({ t: 'welcome', estado: { cheio: true, pokemons } }));
  const snap = JSON.parse(A.snapshot());
  assert(JSON.stringify(snap.deposito).length < 200 * 1024);
  assert(JSON.stringify(snap.conta).length < 200 * 1024);
  assert.strictEqual(snap.deposito.total, 6000);
  assert.strictEqual(snap.deposito.truncado, true);
});

ok('varredura final: nenhum padrão de token/cookie/e-mail no instantâneo montado com entradas hostis', () => {
  const hostile = { t: 'welcome', estado: { cheio: true, nick: 'a@b.com', level: JWT, gold: 'Bearer zzz', loja: { x: 'sessionid=1', y: JWT }, pokemons: [{ id: 1, note: 'deadbeef'.repeat(6) }] } };
  A.onMessage(JSON.stringify(hostile));
  const text = A.snapshot();
  for (const re of [/eyJ[\w-]{8,}\.[\w-]{8,}/, /[^\s@"]+@[^\s@"]+\.[a-z]+/i, /bearer\s/i, /sessionid/i, /set-cookie/i, /deadbeefdeadbeef/])
    assert(!re.test(text), 'padrão encontrado: ' + re);
});

ok('lista oficial de streamers (twitch/kick) entra pelo nome do canal; login e bônus da pessoa ficam de fora', () => {
  A.onMessage(JSON.stringify({ t: 'welcome', estado: { cheio: true,
    twitch: { vinculado: true, login: 'minha_conta_pessoal', bonus: { xp: 123 }, oficiais: [{ login: 'biscoitao', ativo: true, aoVivo: true, bonus: { xp: 500, capture: 800 }, custo: { xp: 500 } }, { login: 'brtt', ativo: true }] },
    kick: { vinculado: false, oficiais: [{ login: 'yetz', ativo: true, aoVivo: false }] } } }));
  const snap = JSON.parse(A.snapshot());
  const o = snap.conta.streamersOficiais;
  assert.deepStrictEqual(o.twitch.oficiais.map((x) => x.canal), ['biscoitao', 'brtt']);
  assert.strictEqual(o.twitch.oficiais[0].custo.xp, 500);
  assert.strictEqual(o.twitch.oficiais[0].aoVivo, true);
  assert.deepStrictEqual(o.kick.oficiais.map((x) => x.canal), ['yetz']);
  assert(!JSON.stringify(o).includes('minha_conta_pessoal'));
  assert(!('login' in o.twitch.oficiais[0]) && !('vinculado' in o.twitch) && !('bonus' in o.twitch));
});

ok('stop esquece tudo e para de ler; start volta a ler', () => {
  A.stop();
  A.onMessage(JSON.stringify({ t: 'estado', estado: { gold: 1 } }));
  let snap = JSON.parse(A.snapshot());
  assert.strictEqual(Object.keys(snap.conta.estado).length, 0);
  assert.strictEqual(snap.deposito.total, 0);
  A.start();
  A.onMessage(JSON.stringify({ t: 'welcome', estado: { cheio: true, gold: 7 } }));
  snap = JSON.parse(A.snapshot());
  assert.strictEqual(snap.conta.estado.gold, 7);
});

console.log(`\n${n} testes passaram`);
