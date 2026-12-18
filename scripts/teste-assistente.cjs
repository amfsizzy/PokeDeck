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
    nick: 'dona do projeto', level: 10, token: 'x', cookie: 'y', senha: 'z', password: 'p', email: 'a@b.com', sessionId: 's',
    nested: { authToken: 't', refresh_token: 'r', ok: 1, deeper: { 'set-cookie': 'c', gold: 5, sid: '9' } },
    lista: [{ csrf: 'c', valor: 3 }],
  });
  const text = JSON.stringify(out);
  for (const bad of ['"token"', '"cookie"', '"senha"', '"password"', '"email"', '"sessionId"', 'authToken', 'refresh_token', 'set-cookie', '"sid"', 'csrf'])
    assert(!text.includes(bad), 'sobrou ' + bad);
  assert.strictEqual(out.nick, 'dona do projeto');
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
    nick: 'dona do projeto', level: 7, gold: 1000, token: 'SEGREDO', cookie: 'SEGREDO', emailConta: 'x@y.com', desconhecida: { a: 1 },
    items: { 200: 5 }, pokemons: [{ id: 1, name: 'Rattata', sessionToken: 'SEGREDO', preco: 10 }, { id: 2, name: 'Pidgey' }],
    lojaPrecos: { 1: 100 }, jwt: JWT,
  } }));
  const snap = JSON.parse(A.snapshot());
  const text = JSON.stringify(snap);
  assert(!text.includes('SEGREDO'));
  assert(!text.includes('x@y.com'));
  assert(!text.includes(JWT));
  assert.strictEqual(snap.conta.estado.nick, 'dona do projeto');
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
  assert.strictEqual(snap.conta.estado.nick, 'dona do projeto');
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


// ---------------------------------------------------------------- 2a rodada, parte 2: medicao por trecho de cacada (so leitura)
const crypto = require('crypto');
const fsx = require('fs');
ok('o codigo de envio (ALLOW, enviar, VERBOS, HTTP_PERMITIDOS) esta byte a byte igual ao da versao 959f9ad (hash do trecho)', () => {
  const src = fsx.readFileSync(path.join(__dirname, '..', 'PokeIdleMulti', 'assistente.js'), 'utf8');
  const a = src.indexOf('  const ALLOW = ');
  const b = src.indexOf('const HTTP_PERMITIDOS');
  assert(a > 0 && b > a, 'marcas do trecho nao achadas');
  const e = src.indexOf('\n', b);
  const h = crypto.createHash('sha256').update(src.slice(a, e)).digest('hex');
  assert.strictEqual(h, '68001d61bf4cec02b7526d74d8cb90f7c0f98460f1a6604667b5bfa9c0711a65');
});

const msgB = (ev) => JSON.stringify({ t: 'batalha', ev });
const spawn12 = () => msgB(Array.from({ length: 12 }, (_, i) => ({ k: 'spawn', slot: i, speciesId: 339, nome: 'Barboach', level: 500, hp: 100, maxHp: 100, tipos: ['WATER'] })));
const morte = (xp = 60804, tr = 210686, ouro = 1855, drops = []) => msgB([{ k: 'morte', quem: 'selvagem', slot: 1, nome: 'Barboach', xp, xpTreinador: tr, xpPokemon: tr, ouro, ouroLoot: 350, drops }]);
const comRelogio = (t0) => { let t = t0; A.__clock.now = () => t; return { avancar: (ms) => { t += ms; }, agora: () => t }; };
const novaSessao = (estado) => { A.stop(); A.start(); A.setAmpla(true); A.onMessage(JSON.stringify({ t: 'welcome', estado: { cheio: true, ...estado } })); };
const medicao = () => A.leituraSnapshot().contadores.medicao;
const nowOrig = A.__clock.now;

ok('medicao: trecho aberto na primeira batalha, com a cacada e o pokemon ativo; o 1o abate e descartado', () => {
  const r = comRelogio(1700000000000);
  novaSessao({ huntSlug: 'barboach_hoenn', activeId: 7 });
  A.onMessage(spawn12()); r.avancar(3600);
  A.onMessage(morte()); r.avancar(3600);       // 1o abate: so marca o inicio
  A.onMessage(morte()); r.avancar(3600);
  A.onMessage(morte());
  const m = medicao();
  assert.strictEqual(m.atual.slug, 'barboach_hoenn');
  assert.strictEqual(m.atual.ativoId, 7);
  assert.strictEqual(m.atual.abates, 2, 'o primeiro abate nao conta');
  assert.strictEqual(m.atual.xpTreinador, 2 * 210686);
  assert.strictEqual(m.atual.ouro, 2 * 1855);
  assert.strictEqual(m.atual.ondas, 1);
  assert.strictEqual(m.atual.selvagensPorOnda, 12);
  assert.strictEqual(m.atual.nivelMin, 500);
  assert.strictEqual(Math.round(m.atual.tempoAtivoSeg * 10) / 10, 7.2);
});
ok('medicao: taxas por minuto so valem com 5 min e 30 abates; antes disso diz "ainda medindo"', () => {
  const r = comRelogio(1700000000000);
  novaSessao({ huntSlug: 'barboach_hoenn', activeId: 7 });
  for (let i = 0; i < 20; i++) { A.onMessage(morte()); r.avancar(3600); }
  let m = medicao();
  assert.strictEqual(m.atual.confiavel, false);
  assert.strictEqual(m.atual.porMinuto, null, 'sem taxa antes do minimo');
  for (let i = 0; i < 100; i++) { A.onMessage(morte()); r.avancar(3600); }
  m = medicao();
  assert.strictEqual(m.atual.confiavel, true);
  assert(Math.abs(m.atual.porMinuto.abates - 16.67) < 0.05, 'abates/min ' + m.atual.porMinuto.abates);
  assert(Math.abs(m.atual.porMinuto.xpTreinador - 16.67 * 210686) < 0.05 * 210686, 'xp/min');
});
ok('medicao: pausa de mais de 30 s sem evento nao entra no tempo ativo', () => {
  const r = comRelogio(1700000000000);
  novaSessao({ huntSlug: 'barboach_hoenn', activeId: 7 });
  A.onMessage(morte()); r.avancar(3600);
  A.onMessage(morte()); r.avancar(120000); // 2 min parado: fora
  A.onMessage(morte()); r.avancar(3600);
  A.onMessage(morte());
  assert.strictEqual(Math.round(medicao().atual.tempoAtivoSeg * 10) / 10, 7.2);
  assert.strictEqual(medicao().atual.abates, 2, 'o abate que encerra a pausa longa sai junto com o tempo (nao infla a taxa)');
});
ok('medicao: cacada lenta (1 abate a cada 40 s) nao infla a taxa: nenhum abate entra sem o tempo dele', () => {
  const r = comRelogio(1700000000000);
  novaSessao({ huntSlug: 'barboach_hoenn', activeId: 7 });
  for (let i = 0; i < 6; i++) { A.onMessage(morte()); r.avancar(40000); }
  const m = medicao().atual;
  assert.strictEqual(m.abates, 0, 'abates ' + m.abates);
  assert.strictEqual(m.tempoAtivoSeg, 0);
});
ok('medicao: troca de cacada ou de pokemon corta o trecho (o anterior fica em anteriores e nao soma no novo)', () => {
  const r = comRelogio(1700000000000);
  novaSessao({ huntSlug: 'barboach_hoenn', activeId: 7 });
  for (let i = 0; i < 5; i++) { A.onMessage(morte()); r.avancar(3600); }
  A.onMessage(JSON.stringify({ t: 'estado', estado: { huntSlug: 'ancient_dragonite' } }));
  for (let i = 0; i < 3; i++) { A.onMessage(morte(13508, 23403, 844)); r.avancar(1000); }
  const m = medicao();
  assert.strictEqual(m.atual.slug, 'ancient_dragonite');
  assert.strictEqual(m.atual.abates, 2);
  assert.strictEqual(m.anteriores.length, 1);
  assert.strictEqual(m.anteriores[0].slug, 'barboach_hoenn');
  assert.strictEqual(m.anteriores[0].abates, 4);
  A.onMessage(JSON.stringify({ t: 'estado', estado: { activeId: 9 } }));
  A.onMessage(morte());
  assert.strictEqual(medicao().anteriores.length, 2, 'trocar de pokemon tambem corta');
  assert.strictEqual(medicao().atual.ativoId, 9);
});
ok('medicao: drops contados; selvagens por onda = spawns / ondas', () => {
  const r = comRelogio(1700000000000);
  novaSessao({ huntSlug: 'barboach_hoenn', activeId: 7 });
  A.onMessage(spawn12()); A.onMessage(morte()); r.avancar(1000);
  A.onMessage(morte(60804, 210686, 1855, [{ id: 1 }, { id: 2 }])); r.avancar(1000);
  A.onMessage(spawn12());
  const m = medicao();
  assert.strictEqual(m.atual.drops, 2);
  assert.strictEqual(m.atual.ondas, 2);
  assert.strictEqual(m.atual.selvagensPorOnda, 12);
});
ok('medicao: so numeros e o slug da cacada; nenhum nick, token ou texto livre no resumo', () => {
  const r = comRelogio(1700000000000);
  novaSessao({ huntSlug: 'barboach_hoenn', activeId: 7, nick: 'FULANO' });
  A.onMessage(msgB([{ k: 'morte', quem: 'selvagem', slot: 1, nome: 'FULANO secreto', xp: 5, xpTreinador: 5, ouro: 1, nick: 'FULANO', token: 'abc', drops: [] }])); r.avancar(1000);
  A.onMessage(morte());
  const txt = JSON.stringify(medicao());
  assert(!/FULANO|abc|secreto/.test(txt), txt);
  const campos = JSON.stringify(Object.keys(medicao().atual).sort());
  assert(!/nome|nick/.test(campos), campos);
});
ok('medicao: leitura ampla desligada nao mede; stop esquece tudo', () => {
  const r = comRelogio(1700000000000);
  A.stop(); A.start(); A.setAmpla(false);
  A.onMessage(JSON.stringify({ t: 'welcome', estado: { cheio: true, huntSlug: 'barboach_hoenn', activeId: 7 } }));
  A.onMessage(morte()); r.avancar(1000); A.onMessage(morte());
  assert.strictEqual(A.leituraSnapshot().contadores.medicao.atual, null);
  A.setAmpla(true);
  A.onMessage(morte()); r.avancar(1000); A.onMessage(morte());
  assert(medicao().atual);
  A.stop(); A.start(); A.setAmpla(true);
  assert.strictEqual(medicao().atual, null);
  assert.strictEqual(medicao().anteriores.length, 0);
});
A.__clock.now = nowOrig;

console.log(`\n${n} testes passaram`);
