// Testes do autohunt.js em node (vm): a /hunt e o socket do jogo são simulados. Roda: node scripts/teste-autohunt.cjs
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'PokeIdleMulti', 'autohunt.js'), 'utf8').replace('/*TESTE*/', " || location.hostname === 'deck.test'"); // o C# faz esta troca só no autoteste
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log('ok   ' + name);
  } catch (e) {
    console.log('FALHOU ' + name + '\n' + (e && e.stack || e));
    process.exitCode = 1;
  }
}

// Linha do ranking como a /hunt devolve (só os campos que contam).
const L = (slug, regiao, xp, extra = {}) => ({ slug, nome: slug.toUpperCase(), regiao, xpPokemonH: xp, ouroH: xp / 2, inviavel: false, ...extra });

function world({ prefs, lines, huntSlug, withHunt = true, hunt = {}, eu = {}, analisar, host = 'deck.test' } = {}) {
  const ws = { readyState: 1, url: `wss://${host}/jogo`, sent: [], listeners: 0, send(d) { this.sent.push(JSON.parse(d)); }, addEventListener() { this.listeners++; } };
  const store = new Map();
  if (prefs) store.set('pokeidle-hunt:prefs:v1', JSON.stringify(prefs));
  const bus = new Map();
  const last = new Map();
  const PIH = {
    on(t, fn) { if (!bus.has(t)) bus.set(t, new Set()); bus.get(t).add(fn); if (last.has(t)) fn(last.get(t)); },
    emit(t, d) { if (t === 'welcome' || t === 'estado') last.set(t, d); for (const fn of bus.get(t) ?? []) fn(d); },
    carregarJogo: async () => ({ mod: {}, especies: new Map() }),
    engine: { analisar: analisar ?? (() => ({ linhas: lines })) },
    calculo: { pronto: () => true, pkAtivo: () => ({ nome: 'pk' }), contexto: () => ({}), opcoes: () => ({ ordem: 'xp', soLiberadas: true }) },
    ...hunt,
  };
  const ctx = {
    location: { host, hostname: host, href: `https://${host}/` },
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
    WebSocket: function WebSocket() {},
    URL, console, setInterval, clearInterval, setTimeout, clearTimeout, Date,
  };
  ctx.window = ctx;
  ctx.top = ctx;
  if (withHunt) ctx.__pokeidleHunt = PIH;
  ctx.__activeGameWs = ws;
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  const estado = { huntSlug, servidorAgora: Date.now(), centroLivreEm: 0, ...eu };
  if (withHunt) {
    PIH.emit('welcome', { hunts: [] });
    PIH.emit('estado', estado);
  }
  return { ctx, ws, PIH, auto: ctx.__deckAutoHunt, estado };
}

(async () => {
  await test('desligado (padrão): não envia nada nem assina a /hunt', async () => {
    const w = world({ lines: [L('a', 'kanto', 100), L('b', 'outland', 90)], huntSlug: 'b' });
    await sleep(500);
    assert.equal(w.ws.sent.length, 0);
    assert.equal(w.auto.status().on, false);
    assert.equal(w.auto.status().line, 'desligado');
    assert.equal(w.ws.listeners, 0);
  });

  await test('filtro Outland: troca para a melhor da lista filtrada (não a melhor de todas)', async () => {
    const w = world({ prefs: { regiao: 'outland', ordem: 'xp' }, huntSlug: 'k1',
      lines: [L('k1', 'kanto', 500), L('k2', 'kanto', 400), L('o1', 'outland', 300), L('o2', 'outland', 200)] });
    w.auto.set(true);
    await sleep(900);
    assert.deepEqual(w.ws.sent.map((m) => m.t + ':' + m.slug).slice(0, 1), ['hunt.select:o1']);
    const st = w.auto.status();
    assert.equal(st.region, 'Outland');
    assert.match(st.line, /filtro: Outland/);
    assert.equal(st.target, 'O1');
  });

  await test('sem filtro (Todas): vai para o topo da lista inteira', async () => {
    const w = world({ prefs: { regiao: '', ordem: 'xp' }, huntSlug: 'o1', lines: [L('k1', 'kanto', 500), L('o1', 'outland', 300)] });
    w.auto.set(true);
    await sleep(900);
    assert.equal(w.ws.sent[0]?.slug, 'k1');
    assert.match(w.auto.status().line, /filtro: Todas/);
  });

  await test('região que sumiu da lista volta para Todas (como a /hunt)', async () => {
    const w = world({ prefs: { regiao: 'orre' }, huntSlug: 'o1', lines: [L('k1', 'kanto', 500), L('o1', 'outland', 300)] });
    w.auto.set(true);
    await sleep(900);
    assert.equal(w.auto.status().region, 'Todas');
    assert.equal(w.ws.sent[0]?.slug, 'k1');
  });

  await test('margem: topo só 3% melhor que a atual não troca; 20% melhor troca', async () => {
    const a = world({ prefs: { regiao: 'outland' }, huntSlug: 'o2', lines: [L('o1', 'outland', 103), L('o2', 'outland', 100)] });
    a.auto.set(true);
    await sleep(900);
    assert.equal(a.ws.sent.length, 0, 'não troca por 3%');
    const b = world({ prefs: { regiao: 'outland' }, huntSlug: 'o2', lines: [L('o1', 'outland', 120), L('o2', 'outland', 100)] });
    b.auto.set(true);
    await sleep(900);
    assert.equal(b.ws.sent[0]?.slug, 'o1');
  });

  await test('respeita a ordem escolhida na /hunt (ouro/h)', async () => {
    const lines = [L('b', 'kanto', 50, { ouroH: 90 }), L('a', 'kanto', 100, { ouroH: 10 })];
    const w = world({ prefs: { ordem: 'ouro' }, huntSlug: 'a', lines });
    w.auto.set(true);
    await sleep(900);
    assert.equal(w.ws.sent[0]?.slug, 'b');
    assert.match(w.auto.status().line, /ouro\/h/);
  });

  await test('/hunt ausente: para e avisa, não envia nada', async () => {
    const w = world({ withHunt: false, huntSlug: 'a', lines: [] });
    w.auto.set(true);
    await sleep(600);
    const st = w.auto.status();
    assert.equal(w.ws.sent.length, 0);
    assert.equal(st.reason, '/hunt desligado');
    assert.equal(st.line, 'Parado: /hunt desligado');
  });

  await test('estrutura da /hunt mudou (sem calculo): para e avisa', async () => {
    const w = world({ huntSlug: 'a', lines: [L('b', 'kanto', 99), L('a', 'kanto', 1)], hunt: { calculo: undefined } });
    w.auto.set(true);
    await sleep(600);
    assert.equal(w.ws.sent.length, 0);
    assert.match(w.auto.status().reason, /^\/hunt mudou \(falta calculo\)$/);
  });

  await test('/hunt devolve lista inesperada: para, avisa, não derruba', async () => {
    const w = world({ huntSlug: 'a', analisar: () => ({ foo: 1 }) });
    w.auto.set(true);
    await sleep(600);
    assert.equal(w.ws.sent.length, 0);
    assert.match(w.auto.status().reason, /^\/hunt com erro/);
    assert.ok(w.auto.status().log.some((l) => /erro lendo a \/hunt/.test(l)));
  });

  await test('erro da análise (exceção) é isolado e fica só no registro', async () => {
    const w = world({ huntSlug: 'a', analisar: () => { throw new Error('boom'); } });
    w.auto.set(true);
    await sleep(600);
    assert.equal(w.ws.sent.length, 0);
    assert.match(w.auto.status().reason, /boom/);
  });

  await test('travas: centro, Safari, casa e arena de boss seguram a troca; ao sair, troca', async () => {
    for (const lock of [{ noCentro: true }, { safari: { dentro: true } }, { casa: { dentro: true } }, { boss: { arena: true } }]) {
      const w = world({ huntSlug: 'a', lines: [L('b', 'kanto', 99), L('a', 'kanto', 1)], eu: lock });
      w.auto.set(true);
      await sleep(700);
      assert.equal(w.ws.sent.length, 0, JSON.stringify(lock));
      w.PIH.emit('estado', { ...w.estado, noCentro: false, safari: { dentro: false }, casa: { dentro: false }, boss: { arena: false } });
      await sleep(700);
      assert.equal(w.ws.sent[0]?.slug, 'b', 'depois de sair: ' + JSON.stringify(lock));
    }
  });

  await test('trava de combate: no meio da luta espera; entre as ondas troca', async () => {
    const w = world({ huntSlug: 'a', lines: [L('b', 'kanto', 99), L('a', 'kanto', 1)], eu: { centroLivreEm: Date.now() + 60_000 } });
    w.PIH.emit('campo', { mobs: [{ s: 1, x: false }] });
    w.auto.set(true);
    await sleep(700);
    assert.equal(w.ws.sent.length, 0, 'luta em andamento');
    w.PIH.emit('campo', { mobs: [{ s: 1, x: true }] });
    await sleep(700);
    assert.equal(w.ws.sent[0]?.slug, 'b');
  });

  await test('servidor recusou (hunt não mudou): repete com espera crescente, e para ao mudar', async () => {
    const w = world({ huntSlug: 'a', lines: [L('b', 'kanto', 99), L('a', 'kanto', 1)] });
    w.auto.set(true);
    await sleep(1500);
    const n = w.ws.sent.filter((m) => m.slug === 'b').length;
    assert.ok(n >= 2 && n <= 6, 'tentativas ' + n);
    w.PIH.emit('estado', { ...w.estado, huntSlug: 'b' });
    const before = w.ws.sent.length;
    await sleep(700);
    assert.equal(w.ws.sent.length, before, 'na hunt certa não manda mais');
  });

  await test('nunca compra nem mexe em automação ou em pokémon: só hunt.select', async () => {
    assert.ok(!/shop\.buy|auto\.set|team\.active|pvp\.fila/.test(SRC.replace(/^\s*\/\/.*$/gm, '')), 'o texto do script não tem esses comandos');
    const w = world({ prefs: { regiao: 'outland' }, huntSlug: 'k', lines: [L('k', 'kanto', 9), L('o', 'outland', 1)] });
    w.auto.set(true);
    await sleep(900);
    assert.ok(w.ws.sent.length > 0);
    assert.ok(w.ws.sent.every((m) => m.t === 'hunt.select'));
    assert.equal(w.ws.listeners, 0, 'o AutoHunt não escuta o socket');
  });

  await test('liga e desliga ao vivo, sem recarregar', async () => {
    const w = world({ huntSlug: 'a', lines: [L('b', 'kanto', 99), L('a', 'kanto', 1)] });
    w.auto.set(true);
    await sleep(700);
    assert.ok(w.ws.sent.length > 0);
    w.auto.set(false);
    const n = w.ws.sent.length;
    await sleep(800);
    assert.equal(w.ws.sent.length, n, 'desligado não envia');
    assert.equal(w.auto.status().on, false);
    w.PIH.emit('estado', { ...w.estado, huntSlug: 'a' });
    w.auto.set(true);
    await sleep(900);
    assert.ok(w.ws.sent.length > n, 'ligou de novo');
  });

  await test('sem o socket do jogo: para e avisa', async () => {
    const w = world({ huntSlug: 'a', lines: [L('b', 'kanto', 99), L('a', 'kanto', 1)] });
    w.ws.readyState = 3;
    w.auto.set(true);
    await sleep(500);
    assert.equal(w.ws.sent.length, 0);
    assert.equal(w.auto.status().reason, 'sem conexão com o jogo (recarregue a conta uma vez)');
  });

  // No deck.test: tick 100 ms, EVAL_MS 5 s, debounce 250 ms (no app real: tick 5 s, EVAL_MS 90 s, debounce 2 s => filtro reage em <= 7 s).
  await test('filtro da /hunt muda: reavalia logo (tick + debounce), sem esperar o EVAL_MS', async () => {
    let calls = 0;
    const lines = [L('k1', 'kanto', 500), L('o1', 'outland', 300), L('o2', 'outland', 100)];
    const w = world({ prefs: { regiao: '', ordem: 'xp' }, huntSlug: 'o2', lines, analisar: () => { calls++; return { linhas: lines }; } });
    w.auto.set(true);
    await sleep(500);
    assert.equal(calls, 1, 'avaliou ao ligar');
    assert.equal(w.auto.status().region, 'Todas');
    w.ctx.localStorage.setItem('pokeidle-hunt:prefs:v1', JSON.stringify({ regiao: 'outland', ordem: 'xp' }));
    await sleep(700); // bem abaixo dos 5 s do EVAL_MS
    assert.equal(calls, 2, 'reavaliou depois da mudança');
    assert.equal(w.auto.status().region, 'Outland');
    assert.equal(w.auto.status().target, 'O1');
  });

  await test('filtro muda COM LUTA em andamento: relê o alvo logo, só o envio espera a luta acabar', async () => {
    let calls = 0;
    const lines = [L('k1', 'kanto', 500), L('o1', 'outland', 300), L('o2', 'outland', 100)];
    const w = world({ prefs: { regiao: 'outland', ordem: 'xp' }, huntSlug: 'o2', lines, eu: { centroLivreEm: Date.now() + 60_000 }, analisar: () => { calls++; return { linhas: lines }; } });
    w.PIH.emit('campo', { mobs: [{ s: 1, x: false }] }); // luta em andamento
    w.auto.set(true);
    await sleep(500);
    assert.equal(w.ws.sent.length, 0, 'luta: nada enviado');
    assert.equal(w.auto.status().target, 'O1', 'alvo calculado mesmo em luta');
    const antes = calls;
    w.ctx.localStorage.setItem('pokeidle-hunt:prefs:v1', JSON.stringify({ regiao: 'kanto', ordem: 'xp' }));
    await sleep(700); // bem abaixo do EVAL_MS de 5 s
    assert.equal(calls, antes + 1, 'releu em luta, sem esperar destravar');
    const st = w.auto.status();
    assert.equal(st.region, 'Kanto');
    assert.equal(st.target, 'K1', 'alvo novo calculado em luta');
    assert.equal(w.ws.sent.length, 0, 'o envio continua adiado enquanto luta');
    assert.match(st.line, /^Esperando pausa na luta para trocar para K1 · filtro: Kanto/);
    w.PIH.emit('campo', { mobs: [{ s: 1, x: true }] }); // luta acabou
    await sleep(700);
    assert.equal(w.ws.sent[0]?.slug, 'k1', 'destravou: manda o alvo NOVO');
  });

  await test('TEMPOS DO APP REAL (tick 5 s, debounce 2 s): luta em andamento, o alvo novo sai em <= 7 s', async () => {
    const lines = [L('k1', 'kanto', 500), L('o1', 'outland', 300), L('o2', 'outland', 100)];
    const w = world({ host: 'pokeidle.io', prefs: { regiao: 'outland', ordem: 'xp' }, huntSlug: 'o2', lines, eu: { centroLivreEm: Date.now() + 600_000 } });
    w.PIH.emit('campo', { mobs: [{ s: 1, x: false }] });
    w.auto.set(true);
    await sleep(1500);
    assert.equal(w.auto.status().target, 'O1');
    // muda logo depois de um tick (pior caso: o próximo tick só daqui a ~5 s)
    await sleep(3600);
    const t0 = Date.now();
    w.ctx.localStorage.setItem('pokeidle-hunt:prefs:v1', JSON.stringify({ regiao: 'kanto', ordem: 'xp' }));
    let ms = -1;
    while (Date.now() - t0 < 9000) { if (w.auto.status().target === 'K1') { ms = Date.now() - t0; break; } await sleep(100); }
    w.auto.set(false);
    assert.ok(ms >= 0 && ms <= 7000, 'alvo novo em ' + ms + ' ms');
    console.log('     (alvo novo em ' + ms + ' ms)');
    assert.equal(w.ws.sent.length, 0, 'luta: nada enviado');
  });

  await test('vários cliques seguidos no filtro: uma só releitura, depois que ela parar', async () => {
    let calls = 0;
    const lines = [L('k1', 'kanto', 500), L('o1', 'outland', 300)];
    const w = world({ prefs: { regiao: '', ordem: 'xp' }, huntSlug: 'o1', lines, analisar: () => { calls++; return { linhas: lines }; } });
    w.auto.set(true);
    await sleep(400);
    assert.equal(calls, 1);
    for (const r of ['kanto', 'outland', 'kanto']) {
      w.ctx.localStorage.setItem('pokeidle-hunt:prefs:v1', JSON.stringify({ regiao: r, ordem: 'xp' }));
      await sleep(150); // menos que o debounce de 250 ms
    }
    assert.equal(calls, 1, 'ainda esperando ela terminar de clicar');
    await sleep(700);
    assert.equal(calls, 2, 'uma única releitura');
    assert.equal(w.auto.status().region, 'Kanto');
  });

  await test('sem mudança de filtro: não reavalia antes do EVAL_MS', async () => {
    let calls = 0;
    const lines = [L('k1', 'kanto', 500), L('o1', 'outland', 300)];
    const w = world({ prefs: { regiao: '', ordem: 'xp' }, huntSlug: 'o1', lines, analisar: () => { calls++; return { linhas: lines }; } });
    w.auto.set(true);
    await sleep(2000);
    assert.equal(calls, 1, 'só a avaliação ao ligar');
  });

  await test('ligar reavalia na hora', async () => {
    let calls = 0;
    const lines = [L('k1', 'kanto', 500), L('o1', 'outland', 300)];
    const w = world({ huntSlug: 'o1', lines, analisar: () => { calls++; return { linhas: lines }; } });
    w.auto.set(true);
    await sleep(300);
    assert.equal(calls, 1);
    w.auto.set(false);
    w.auto.set(true);
    await sleep(300);
    assert.equal(calls, 2, 'desligar e ligar relê sem esperar o intervalo');
  });

  // ---- filtro mexido pela pessoa: vai direto ao topo, sem a margem de 5 % ----
  const PK = 'pokeidle-hunt:prefs:v1';
  const near = [L('b', 'outland', 102), L('k1', 'kanto', 100), L('k2', 'kanto', 50)]; // topo de Todas rende só 2 % mais que k1

  await test('filtro Kanto -> Todas: troca para a melhor mesmo com ganho < 5 %', async () => {
    const w = world({ prefs: { regiao: 'kanto', ordem: 'xp' }, huntSlug: 'k1', lines: near });
    w.auto.set(true);
    await sleep(500);
    assert.equal(w.ws.sent.length, 0, 'em Kanto já está no topo');
    w.ctx.localStorage.setItem(PK, JSON.stringify({ regiao: '', ordem: 'xp' }));
    await sleep(900); // abaixo do EVAL_MS de 5 s
    assert.equal(w.ws.sent[0]?.slug, 'b', 'foi para o topo de Todas');
    assert.match(w.auto.status().line, /filtro: Todas/);
  });

  await test('sem mudança de filtro e ganho < 5 %: não troca', async () => {
    const w = world({ prefs: { regiao: '', ordem: 'xp' }, huntSlug: 'k1', lines: near });
    w.auto.set(true);
    await sleep(1200);
    assert.equal(w.ws.sent.length, 0);
  });

  await test('depois de chegar no topo, o filtro mexido não força mais (volta a margem de 5 %)', async () => {
    const lines = [L('b', 'outland', 102), L('k1', 'kanto', 100)];
    const w = world({ prefs: { regiao: 'kanto', ordem: 'xp' }, huntSlug: 'k1', lines });
    w.auto.set(true);
    await sleep(400);
    w.ctx.localStorage.setItem(PK, JSON.stringify({ regiao: '', ordem: 'xp' }));
    await sleep(800);
    assert.equal(w.ws.sent[0]?.slug, 'b');
    w.PIH.emit('estado', { ...w.estado, huntSlug: 'b' }); // chegou
    w.ctx.localStorage.setItem(PK, JSON.stringify({ regiao: 'outland', ordem: 'xp' })); // mexe de novo, ainda no topo
    await sleep(800);
    w.PIH.emit('estado', { ...w.estado, huntSlug: 'b' });
    const n = w.ws.sent.length;
    await sleep(500);
    assert.equal(w.ws.sent.length, n, 'na hunt certa não manda mais');
  });

  await test('travas valem depois de mudar o filtro: luta, centro, Safari, casa e arena seguram; ao liberar, troca', async () => {
    const locks = [
      { eu: { centroLivreEm: Date.now() + 600_000 }, campo: true, free: (w) => w.PIH.emit('campo', { mobs: [{ s: 1, x: true }] }) },
      { eu: { noCentro: true }, free: (w) => w.PIH.emit('estado', { ...w.estado, noCentro: false }) },
      { eu: { safari: { dentro: true } }, free: (w) => w.PIH.emit('estado', { ...w.estado, safari: { dentro: false } }) },
      { eu: { casa: { dentro: true } }, free: (w) => w.PIH.emit('estado', { ...w.estado, casa: { dentro: false } }) },
      { eu: { boss: { arena: true } }, free: (w) => w.PIH.emit('estado', { ...w.estado, boss: { arena: false } }) },
    ];
    for (const lk of locks) {
      const w = world({ prefs: { regiao: 'kanto', ordem: 'xp' }, huntSlug: 'k1', lines: near, eu: lk.eu });
      if (lk.campo) w.PIH.emit('campo', { mobs: [{ s: 1, x: false }] });
      w.auto.set(true);
      await sleep(400);
      w.ctx.localStorage.setItem(PK, JSON.stringify({ regiao: '', ordem: 'xp' }));
      await sleep(900);
      assert.equal(w.ws.sent.length, 0, 'travado: ' + JSON.stringify(lk.eu));
      assert.equal(w.auto.status().target, 'B');
      lk.free(w);
      await sleep(700);
      assert.equal(w.ws.sent[0]?.slug, 'b', 'liberou: ' + JSON.stringify(lk.eu));
      w.auto.set(false);
    }
  });

  await test('freio de 60 por hora vale com o filtro mexido', async () => {
    const w = world({ prefs: { regiao: 'kanto', ordem: 'xp' }, huntSlug: 'k1', lines: near });
    w.auto.set(true);
    await sleep(300);
    w.ctx.localStorage.setItem(PK, JSON.stringify({ regiao: '', ordem: 'xp' }));
    await sleep(2500);
    assert.ok(w.ws.sent.length >= 1 && w.ws.sent.length <= 60);
    assert.ok(w.ws.sent.every((m) => m.t === 'hunt.select' && m.slug === 'b'));
  });

  // ---- o aviso do porquê (linha do menu e registro) ----
  const notes = (w) => w.auto.status().log.map((l) => l.replace(/^\S+\s/, ''));

  await test('aviso: ganho < 5 % mostra o nome da melhor e o % (e fica)', async () => {
    const w = world({ prefs: { regiao: 'outland' }, huntSlug: 'numel', lines: [L('camerupt', 'outland', 103, { nome: 'Camerupt' }), L('numel', 'outland', 100, { nome: 'Numel' })] });
    w.auto.set(true);
    await sleep(600);
    assert.equal(w.ws.sent.length, 0);
    assert.match(w.auto.status().line, /^Fica em Numel: Camerupt rende só 3% a mais · filtro: Outland/);
    console.log('     ' + w.auto.status().line);
    assert.ok(notes(w).includes('Fica em Numel: Camerupt rende só 3% a mais'));
  });

  await test('aviso: ganho de menos de 1 % não diz "0%"', async () => {
    const w = world({ prefs: { regiao: 'outland' }, huntSlug: 'numel', lines: [L('c', 'outland', 100.2, { nome: 'Camerupt' }), L('numel', 'outland', 100, { nome: 'Numel' })] });
    w.auto.set(true);
    await sleep(600);
    assert.match(w.auto.status().line, /^Fica em Numel: Camerupt rende menos de 1% a mais/);
  });

  await test('aviso: já na melhor mostra "(a melhor do filtro)"', async () => {
    const w = world({ prefs: { regiao: 'outland' }, huntSlug: 'numel', lines: [L('numel', 'outland', 100, { nome: 'Numel' }), L('o2', 'outland', 50)] });
    w.auto.set(true);
    await sleep(600);
    assert.match(w.auto.status().line, /^Caçada: Numel \(a melhor do filtro\) · filtro: Outland/);
    console.log('     ' + w.auto.status().line);
  });

  await test('aviso: luta, centro, Safari, casa e arena dizem o que esperam', async () => {
    const lines = [L('b', 'kanto', 99, { nome: 'Bb' }), L('a', 'kanto', 1, { nome: 'Aa' })];
    const luta = world({ huntSlug: 'a', lines, eu: { centroLivreEm: Date.now() + 60_000 } });
    luta.PIH.emit('campo', { mobs: [{ s: 1, x: false }] });
    luta.auto.set(true);
    await sleep(600);
    assert.match(luta.auto.status().line, /^Esperando pausa na luta para trocar para Bb/);
    console.log('     ' + luta.auto.status().line);
    const casos = [[{ noCentro: true }, 'No centro Pokémon'], [{ safari: { dentro: true } }, 'No Safari'], [{ casa: { dentro: true } }, 'Na casa'], [{ boss: { arena: true } }, 'Na arena de boss']];
    for (const [eu, txt] of casos) {
      const w = world({ huntSlug: 'a', lines, eu });
      w.auto.set(true);
      await sleep(600);
      assert.match(w.auto.status().line, new RegExp(`^${txt}: troca para Bb ao sair`));
    }
  });

  await test('aviso: depois de entrar na caçada espera a porta (segundos) e mostra o tempo', async () => {
    const w = world({ host: 'pokeidle.io', huntSlug: 'a', lines: [L('b', 'kanto', 99, { nome: 'Bb' }), L('a', 'kanto', 1)] });
    w.auto.set(true);
    await sleep(1500);
    assert.equal(w.ws.sent.length, 0);
    assert.match(w.auto.status().line, /^Esperando (?:\d|1[0-2]) s após entrar na caçada/);
    console.log('     ' + w.auto.status().line);
    assert.ok(notes(w).includes('Esperando 12 s após entrar na caçada'));
    w.auto.set(false);
  });

  await test('aviso: servidor não trocou => "Tentando de novo em N s"', async () => {
    const w = world({ huntSlug: 'a', lines: [L('b', 'kanto', 99, { nome: 'Bb' }), L('a', 'kanto', 1)] });
    w.auto.set(true);
    await sleep(800);
    assert.ok(w.ws.sent.length >= 1);
    // o espaço entre tentativas é curto no teste; olha várias vezes até pegar a espera
    let achou = '';
    for (let i = 0; i < 40 && !achou; i++) { const l = w.auto.status().line; if (/^Tentando de novo em \d+ s/.test(l)) achou = l; await sleep(20); }
    assert.ok(achou, 'viu "Tentando de novo"');
    console.log('     ' + achou);
    assert.ok(notes(w).some((n) => /^Tentando de novo \(o jogo não trocou para Bb\)$/.test(n)));
  });

  await test('aviso: erro de leitura => "Pausado N s após erro de leitura"', async () => {
    const w = world({ huntSlug: 'a', analisar: () => { throw new Error('boom'); } });
    w.auto.set(true);
    await sleep(200);
    assert.match(w.auto.status().line, /^Pausado \d+ s após erro de leitura/);
    console.log('     ' + w.auto.status().line);
    assert.equal(w.auto.status().hold, 'Pausado 60 s após erro de leitura'.replace('60', '0.5'));
  });

  await test('aviso: o registro não repete a mesma linha (só anota quando o motivo muda)', async () => {
    const w = world({ prefs: { regiao: 'outland' }, huntSlug: 'numel', lines: [L('c', 'outland', 103, { nome: 'Camerupt' }), L('numel', 'outland', 100, { nome: 'Numel' })] });
    w.auto.set(true);
    await sleep(1500); // vários ticks
    const n = notes(w).filter((x) => x.startsWith('Fica em')).length;
    assert.equal(n, 1, 'uma só linha para o mesmo motivo, em vários ticks');
  });

  await test('aviso: o texto não leva travessão', async () => {
    assert.ok(!/—/.test(SRC.slice(SRC.indexOf('function hold()'), SRC.indexOf('function line()') + 400).replace(/^\s*\/\/.*$/gm, '')));
  });

  console.log(`\n${passed} testes passaram` + (process.exitCode ? ' (HÁ FALHAS)' : ''));
  process.exit(process.exitCode || 0);
})();
