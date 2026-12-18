// O AutoHunt do deck: com ele ligado numa conta, a conta fica sempre na melhor caçada que a extensão "/hunt for PokeIdle" mostra.
//
// O que ele FAZ: manda `hunt.select` ao jogo quando a /hunt mostra outra caçada no topo da lista que a dona do projeto está vendo (o filtro
// de região e a ordem XP/h, ouro/h, Shiny ou fragmento que ela escolheu na /hunt valem aqui também).
// O que ele NÃO faz: não escuta o socket do jogo (quem lê é a /hunt; aqui só se assina o barramento `PIH.on` dela), não tem
// fórmula nem ranking próprio (a conta é a da própria /hunt: `PIH.engine.analisar`, com o contexto e as opções dela), não
// compra nada (Recompra/Auto Market são os donos da loja), não mexe em automação nem em pokémon. Sem a /hunt na página, ou com a
// estrutura dela diferente da esperada, PARA e diz por quê (nunca escolhe às cegas).
//
// Para enviar usa o socket que a página já guarda (`window.__activeGameWs`) ou, se não houver, o que capturou ao ser criado
// (só a referência, sem ouvinte de mensagem), como o pvp.js e o bonus.js do deck. O deck liga e desliga (`__deckAutoHunt.set`)
// e lê o resumo (`__deckAutoHunt.status`). Tudo roda em try/catch: erro vai para o registro, nunca para a página.
//
// As travas (centro, Safari, casa, arena de boss, porta de 12 s, saída liberada, freio de envios) vêm do comportamento
// observado do jogo; o que não tem fonte (margem de 5 %, pausa depois de erro) é o lado mais conservador. Veja
// docs/PLANO-AUTOHUNT.md.
(() => {
  if (window.top !== window || window.__deckAutoHunt) return;
  // Só no jogo (pokeidle.io e subdomínios; o C# troca a marca TESTE por deck.test só no autoteste): em qualquer outro site o script não faz nada.
  if (!(/^(.+\.)?pokeidle\.io$/.test(location.hostname)/*TESTE*/)) return;

  const TEST = location.host === 'deck.test'; // o jogo-teste do autoteste não espera
  const EVAL_MS = TEST ? 5000 : 90_000; // de quanto em quanto tempo a lista da /hunt é lida de novo (sem mudança de filtro)
  const TICK_MS = TEST ? 100 : 5000;
  const FILTER_WATCH_MS = TEST ? 100 : 1000; // de quanto em quanto tempo o vigia confere se o filtro da /hunt mudou
  const FILTER_DEBOUNCE_MS = TEST ? 250 : 2000; // filtro da /hunt mudou: espera assentar (ela pode estar clicando vários) e relê na hora
  const DOOR_MS = TEST ? 0 : 12_000; // depois de entrar numa caçada, o servidor recusa trocar
  const GAP_MS = TEST ? 0 : 3000; // entre dois envios
  const MAX_PER_HOUR = 60;
  const BACKOFF_MIN = TEST ? 50 : 5000; // troca enviada e a caçada não mudou: 5 s, 10 s, 20 s, 40 s, 60 s
  const BACKOFF_MAX = TEST ? 400 : 60_000;
  const ERROR_PAUSE_MS = TEST ? 500 : 60_000; // depois de um erro de leitura
  const MARGIN = 1.05; // só troca por uma caçada que renda 5 % mais que a atual (a confirmar com conta real)
  const SLACK_MS = 500; // folga sobre a trava de combate (atraso de rede)
  const PREFS_KEY = 'pokeidle-hunt:prefs:v1'; // onde a /hunt grava a região e a ordem escolhidas
  const ORDERS = { xp: 'XP/h', ouro: 'ouro/h', shiny: 'Shiny/h', fragmento: 'fragmento/h' };
  const METRIC = { ouro: 'ouroH', shiny: 'shinyH', fragmento: 'fragmentoH' };
  const REGIONS = { kanto: 'Kanto', johto: 'Johto', outland: 'Outland', orre: 'Orre', hoenn: 'Hoenn', sinnoh: 'Sinnoh', unova: 'Unova', kalos: 'Kalos', alola: 'Alola', galar: 'Galar', paldea: 'Paldea' };

  let socket = null;
  let on = false;
  let pih = null; // o barramento da /hunt, já assinado
  let welcome = null;
  let eu = null;
  let skew = 0; // o relógio do servidor menos o daqui
  let current = null; // a caçada em que a conta está (estado.huntSlug)
  let enteredAt = 0;
  let wanted = null; // a caçada para onde ir
  let target = null; // { slug, nome } da melhor da lista filtrada
  let reason = 'desligado'; // por que está parado (null: trabalhando)
  let currentName = null;
  let regionLabel = 'Todas';
  let orderLabel = ORDERS.xp;
  let evalAt = 0;
  let evaluating = false;
  let filterSig = null; // assinatura barata do filtro/seleção da /hunt na última passada
  let filterChangedAt = 0; // quando a assinatura mudou pela última vez (0: nada pendente)
  let prefsRaw = null; // as preferências da /hunt (região/ordem/só liberadas) como estavam na última conferência
  let userPick = false; // a PESSOA mexeu no filtro: a próxima troca vai direto ao topo da lista, sem a margem de 5 % (até chegar)
  let pauseUntil = 0;
  let tries = 0;
  let triesFor = null;
  let nextAt = new Map();
  let sentTimes = [];
  let seenField = false;
  let margin = null; // o topo da lista existe mas rende menos de 5 % mais que a atual: { nome, pct } (por isso fica)
  let holdKey = null; // o último motivo anotado no registro (só anota quando o motivo muda)
  const alive = new Map();
  let sent = 0;
  const log = [];

  const note = (text) => {
    log.push(`${new Date().toLocaleTimeString('pt-BR')} ${text}`);
    if (log.length > 30) log.shift();
  };

  // ---- o socket do jogo (só a referência, para enviar) -----------------------------------------------------------------
  const Native = window.WebSocket;
  if (typeof Native === 'function') {
    window.WebSocket = new Proxy(Native, {
      construct(base, args, newTarget) {
        const ws = Reflect.construct(base, args, newTarget);
        try {
          if (new URL(String(args[0]), location.href).host === location.host) socket = ws;
        } catch { }
        return ws;
      },
    });
  }

  // O AutoHunt ligado com a página já aberta (o caso comum: a dona do projeto liga no menu) chega depois que o jogo abriu o socket, então o
  // `new WebSocket` acima não o viu; e o jogo guarda o socket só dentro do módulo dele (nunca em `window.__activeGameWs`).
  // Solução: o primeiro `send` do jogo (ele manda sinal de vida o tempo todo) entrega o socket. Só se lê `this`; o envio segue
  // intacto, na mesma ordem e com os mesmos argumentos.
  const nativeSend = Native?.prototype?.send;
  if (typeof nativeSend === 'function') {
    Native.prototype.send = function (...args) {
      try {
        if (this !== socket && this.readyState === 1 && new URL(this.url, location.href).host === location.host) socket = this;
      } catch { }
      return nativeSend.apply(this, args);
    };
  }

  function gameSocket() {
    if (socket?.readyState === 1) return socket;
    const ws = window.__activeGameWs;
    try {
      if (ws && ws.readyState === 1 && new URL(ws.url, location.href).host === location.host) return ws;
    } catch { }
    return null;
  }

  const serverNow = () => Date.now() + skew;

  function send(message) {
    const now = Date.now();
    sentTimes = sentTimes.filter((t) => now - t < 3_600_000);
    if (sentTimes.length >= MAX_PER_HOUR) return false;
    if (sentTimes.length && now - sentTimes[sentTimes.length - 1] < GAP_MS) return false;
    const ws = gameSocket();
    if (!ws) return false;
    try {
      ws.send(JSON.stringify(message));
    } catch {
      return false;
    }
    sentTimes.push(now);
    sent++;
    return true;
  }

  // ---- a /hunt (somente leitura) ---------------------------------------------------------------------------------------
  // Devolve o barramento da /hunt se ela está na página com o que o AutoHunt usa; senão, o que falta.
  function huntApi() {
    const h = window.__pokeidleHunt;
    if (!h || typeof h !== 'object') return { missing: '/hunt desligado' };
    const need = [
      ['on', typeof h.on === 'function'],
      ['carregarJogo', typeof h.carregarJogo === 'function'],
      ['engine.analisar', typeof h.engine?.analisar === 'function'],
      ['calculo', typeof h.calculo?.pronto === 'function' && typeof h.calculo?.pkAtivo === 'function'
        && typeof h.calculo?.contexto === 'function' && typeof h.calculo?.opcoes === 'function'],
    ].find(([, ok]) => !ok);
    if (need) return { missing: `/hunt mudou (falta ${need[0]})` };
    return { h };
  }

  // Assina `welcome` e `estado` da /hunt (ela guarda o último de cada um e entrega na hora a quem assina depois).
  function subscribe(h) {
    if (pih === h) return;
    pih = h;
    h.on('welcome', (m) => { welcome = m; });
    h.on('estado', (e) => {
      eu = e;
      if (Number(e?.servidorAgora) > 0) skew = Number(e.servidorAgora) - Date.now();
      const slug = e?.huntSlug ?? null;
      if (slug !== current) {
        current = slug;
        enteredAt = Date.now();
        tries = 0;
        if (slug === wanted) wanted = null;
      }
    });
    // Os pacotes de campo só dizem se há selvagem vivo agora (a saída da caçada é livre entre as ondas).
    h.on('campo.init', (m) => { alive.clear(); seenField = false; field(m); });
    h.on('campo', field);
  }

  function field(m) {
    for (const x of m?.mobs ?? []) {
      if (x.bn || x.ti !== undefined || x.cura || x.tm || x.depot || x.tr) continue;
      seenField = true;
      if (x.x) alive.set(x.s, false);
      else if (x.x === false || !alive.has(x.s)) alive.set(x.s, true);
    }
    for (const slot of m?.fora ?? []) alive.delete(slot);
  }

  const noLive = () => seenField && ![...alive.values()].some(Boolean);

  function readPrefs() {
    let p = {};
    try {
      p = JSON.parse(localStorage.getItem(PREFS_KEY)) ?? {};
    } catch { }
    if (!p || typeof p !== 'object') p = {};
    return { ordem: ORDERS[p.ordem] ? p.ordem : 'xp', regiao: typeof p.regiao === 'string' ? p.regiao : '' };
  }

  // Assinatura barata do que a /hunt está mostrando (região/ordem gravadas por ela + opções e pokémon ativo): só leitura, sem
  // rodar a análise. Mudou entre dois ticks = a dona do projeto mexeu no filtro.
  function filterSignature(h) {
    let raw = '';
    try {
      raw = localStorage.getItem(PREFS_KEY) ?? '';
    } catch { }
    let opts = '';
    try {
      opts = JSON.stringify(h.calculo.opcoes());
    } catch { }
    let pk = '';
    try {
      const p = h.calculo.pkAtivo();
      pk = String(p?.id ?? p?.uid ?? p?.nome ?? '');
    } catch { }
    return `${raw}|${opts}|${pk}`;
  }

  // A lista que a /hunt mostra: a conta dela com o contexto dela, só da região escolhida (a região que sumiu volta para
  // "Todas", como no painel da /hunt) e a primeira caçada viável do topo.
  async function evaluate(h) {
    const prefs = readPrefs();
    const game = await h.carregarJogo();
    const pk = h.calculo.pkAtivo();
    const result = h.engine.analisar(pk, h.calculo.contexto(game, pk), { ...h.calculo.opcoes(), ordem: prefs.ordem, soLiberadas: true });
    const all = result?.linhas;
    if (!Array.isArray(all)) throw new Error('a /hunt não devolveu a lista de caçadas');
    const region = all.some((l) => l.regiao === prefs.regiao) ? prefs.regiao : '';
    const lines = region ? all.filter((l) => l.regiao === region) : all;
    return { prefs, region, lines, top: lines.find((l) => !l.inviavel) ?? null };
  }

  function decide({ prefs, region, lines, top }) {
    regionLabel = region ? REGIONS[region] ?? region : 'Todas';
    orderLabel = ORDERS[prefs.ordem];
    const metric = METRIC[prefs.ordem] ?? 'xpPokemonH';
    const now = lines.find((l) => l.slug === current) ?? null;
    currentName = now?.nome ?? (current ? (welcome?.hunts?.find((x) => x.slug === current)?.nome ?? current) : null);
    target = top ? { slug: top.slug, nome: top.nome } : null;
    margin = null;
    if (!top) {
      wanted = null;
      userPick = false;
      reason = region ? `nenhuma caçada de ${regionLabel} serve ao seu pokémon` : 'nenhuma caçada serve ao seu pokémon';
      return;
    }
    reason = null;
    // Fora da região escolhida (ou sem linha viável): vai para o topo. Dentro dela: só se o topo rende mais de 5 %.
    // Filtro mexido pela pessoa (região/ordem/só liberadas): vai ao topo mesmo com ganho menor que 5 % (até chegar nele).
    if (top.slug === current) userPick = false;
    const better = userPick || !now || now.inviavel || !(Number(now[metric]) > 0)
      || Number(top[metric]) > Number(now[metric]) * MARGIN;
    wanted = top.slug !== current && better ? top.slug : null;
    // Ficou na atual por causa da margem: guarda quanto o topo renderia a mais (a conta é a da /hunt; aqui só a razão entre as duas).
    if (top.slug !== current && !better && now) margin = { nome: top.nome, pct: Math.round((Number(top[metric]) / Number(now[metric]) - 1) * 100) };
  }

  // ---- as travas do jogo e o envio -------------------------------------------------------------------------------------
  function blockedBy() {
    if (!eu || !current) return 'esperando o jogo';
    if (eu.noCentro) return 'no centro Pokémon';
    if (eu.safari?.dentro) return 'no Safari';
    if (eu.casa?.dentro) return 'na casa';
    if (eu.boss?.arena) return 'na arena de boss';
    if (Date.now() - enteredAt < DOOR_MS) return 'acabou de entrar na caçada';
    // A saída é livre entre as ondas e logo depois do respawn; fora disso, só 3 s depois do último dano (hora do servidor).
    const free = noLive()
      || (Number(eu.combateOndaSeq) || 0) < (Number(eu.ondaSeq) || 0)
      || serverNow() >= (Number(eu.centroLivreEm) || 0) + SLACK_MS;
    return free ? null : 'no meio da luta';
  }

  function trySwitch() {
    if (!on || !wanted || wanted === current) return;
    if (blockedBy()) return;
    if (triesFor !== wanted) {
      triesFor = wanted;
      tries = 0;
    }
    const wait = Math.min(BACKOFF_MAX, BACKOFF_MIN * 2 ** tries);
    const key = `hunt:${wanted}`;
    if ((nextAt.get(key) ?? 0) > Date.now()) return;
    if (send({ t: 'hunt.select', slug: wanted })) {
      nextAt.set(key, Date.now() + wait);
      tries++;
      note(`pediu a troca para ${target?.nome ?? wanted} (${regionLabel}, ${orderLabel})`);
    }
  }

  // Vigia barato do filtro (1 s): o tick é de 5 s, então, sem isto, a releitura (debounce de 2 s) cairia só no tick seguinte (até ~10 s).
  // Mudou: marca a hora e agenda UM tick logo depois do debounce => a releitura sai em <= ~3 s, mesmo com luta em andamento.
  function watchFilter(h) {
    const sig = filterSignature(h);
    let raw = '';
    try {
      raw = localStorage.getItem(PREFS_KEY) ?? '';
    } catch { }
    if (prefsRaw === null) prefsRaw = raw;
    else if (raw !== prefsRaw) {
      prefsRaw = raw;
      userPick = true; // a /hunt gravou outra região/ordem: foi a pessoa
    }
    if (filterSig === null) filterSig = sig;
    else if (sig !== filterSig) {
      filterSig = sig;
      filterChangedAt = Date.now();
      setTimeout(() => { tick(); }, FILTER_DEBOUNCE_MS + 30);
    }
  }
  function watchTick() {
    if (!on || evaluating) return;
    try {
      const api = huntApi();
      if (api.missing || !gameSocket() || !welcome || !eu || Date.now() < pauseUntil || !api.h.calculo.pronto()) return;
      watchFilter(api.h);
    } catch { }
  }

  // ---- o ciclo ---------------------------------------------------------------------------------------------------------
  async function tick() {
    await tickCore();
    logHold();
  }

  async function tickCore() {
    if (!on) return;
    try {
      const api = huntApi();
      if (api.missing) {
        stopWith(api.missing);
        return;
      }
      subscribe(api.h);
      if (!gameSocket()) {
        stopWith('sem conexão com o jogo (recarregue a conta uma vez)');
        return;
      }
      if (!welcome || !eu) {
        stopWith('esperando o jogo');
        return;
      }
      if (Date.now() < pauseUntil) return;
      if (!api.h.calculo.pronto()) {
        stopWith('esperando a /hunt (sem pokémon em campo)');
        return;
      }
      // Filtro da /hunt mudou desde o último tick: relê assim que ela parar de mexer (debounce); sem mudança, vale o EVAL_MS.
      watchFilter(api.h);
      const filterDue = filterChangedAt > 0 && Date.now() - filterChangedAt >= FILTER_DEBOUNCE_MS;
      // Filtro mudou: relê SEMPRE (mesmo travado por luta, porta de 12 s etc.); só o ENVIO do hunt.select espera destravar (trySwitch).
      // Releitura periódica (sem mudança): com alvo já calculado e travado pelo jogo, espera destravar.
      if (!evaluating && (filterDue || (Date.now() - evalAt >= EVAL_MS && !(target && blockedBy())))) {
        evaluating = true;
        evalAt = Date.now();
        filterChangedAt = 0;
        try {
          decide(await evaluate(api.h));
        } catch (err) {
          const why = String(err && err.message || err);
          wanted = null;
          target = null;
          reason = `/hunt com erro (${why})`;
          pauseUntil = Date.now() + ERROR_PAUSE_MS;
          note(`erro lendo a /hunt: ${why}`);
          return;
        } finally {
          evaluating = false;
        }
      }
      if (reason === null) trySwitch();
    } catch (err) {
      reason = `erro (${String(err && err.message || err)})`;
      wanted = null;
      note(`erro: ${String(err && err.message || err)}`);
    }
  }

  // Parado por falta da /hunt ou do jogo: esquece o alvo (ao voltar, escolhe de novo).
  function stopWith(why) {
    if (reason !== why) note(`parado: ${why}`);
    reason = why;
    wanted = null;
    target = null;
    evalAt = 0;
  }

  let timer = 0;
  let watcher = 0;
  function set(value) {
    const next = !!value;
    if (next === on) return on;
    on = next;
    if (on) {
      reason = 'ligando';
      evalAt = 0; // ligar relê na hora
      filterSig = null;
      prefsRaw = null;
      userPick = false;
      filterChangedAt = 0;
      pauseUntil = 0;
      wanted = null;
      margin = null;
      holdKey = null;
      note('ligado');
      timer = setInterval(() => { tick(); }, TICK_MS);
      watcher = setInterval(() => { watchTick(); }, FILTER_WATCH_MS);
      tick();
    } else {
      clearInterval(timer);
      timer = 0;
      clearInterval(watcher);
      watcher = 0;
      reason = 'desligado';
      wanted = null;
      target = null;
      note('desligado');
    }
    return on;
  }

  // ---- o porquê de estar (ou não) trocando --------------------------------------------------------------------------------
  // { key, text, note }: `text` é o que o menu mostra (com a contagem de segundos); `note` é o mesmo sem os números que mudam a
  // cada instante (vai para o registro só quando o motivo muda); `key` identifica o motivo.
  const secsTo = (ms) => Math.max(1, Math.ceil(ms / 1000));
  function hold() {
    if (!on) return null;
    const name = currentName ?? '…';
    if (reason) {
      if (Date.now() < pauseUntil) {
        return { key: 'erro', text: `Pausado ${secsTo(pauseUntil - Date.now())} s após erro de leitura`, note: `Pausado ${ERROR_PAUSE_MS / 1000} s após erro de leitura` };
      }
      return { key: `parado:${reason}`, text: `Parado: ${reason}`, note: `Parado: ${reason}` };
    }
    if (wanted && wanted !== current && target) {
      const to = target.nome;
      const lock = blockedBy();
      if (lock === 'no meio da luta') {
        const t = `Esperando pausa na luta para trocar para ${to}`;
        return { key: `luta:${to}`, text: t, note: t };
      }
      if (lock === 'acabou de entrar na caçada') {
        return { key: 'porta', text: `Esperando ${secsTo(DOOR_MS - (Date.now() - enteredAt))} s após entrar na caçada`, note: `Esperando ${DOOR_MS / 1000} s após entrar na caçada` };
      }
      if (lock === 'esperando o jogo') return { key: 'jogo', text: 'Esperando o jogo', note: 'Esperando o jogo' };
      if (lock) {
        const place = lock.charAt(0).toUpperCase() + lock.slice(1);
        const t = `${place}: troca para ${to} ao sair`;
        return { key: `trava:${lock}:${to}`, text: t, note: t };
      }
      const now = Date.now();
      if (sentTimes.filter((x) => now - x < 3_600_000).length >= MAX_PER_HOUR) {
        return { key: 'limite', text: 'Limite de trocas por hora', note: 'Limite de trocas por hora' };
      }
      const again = nextAt.get(`hunt:${wanted}`) ?? 0;
      if (tries > 0 && again > now) {
        return { key: `de-novo:${to}`, text: `Tentando de novo em ${secsTo(again - now)} s`, note: `Tentando de novo (o jogo não trocou para ${to})` };
      }
      const t = `Trocando para ${to}`;
      return { key: `troca:${to}`, text: t, note: t };
    }
    if (margin) {
      const gain = margin.pct < 1 ? 'menos de 1%' : `só ${margin.pct}%`;
      const t = `Fica em ${name}: ${margin.nome} rende ${gain} a mais`;
      return { key: `margem:${name}:${margin.nome}:${margin.pct}`, text: t, note: t };
    }
    const t = `Caçada: ${name} (a melhor do filtro)`;
    return { key: `melhor:${name}`, text: t, note: t };
  }

  // Anota no registro o motivo atual, só quando ele muda (nunca a mesma linha em rajada).
  function logHold() {
    if (!on) return;
    try {
      const h = hold();
      if (!h || h.key === holdKey) return;
      holdKey = h.key;
      if (!h.key.startsWith('parado:')) note(h.note); // o "parado" já é anotado por quem para
    } catch { }
  }

  // O resumo para o deck: a linha curta do menu (o motivo atual, o filtro e a ordem que a /hunt está seguindo).
  function line() {
    if (!on) return 'desligado';
    const h = hold();
    if (!h) return 'desligado';
    if (h.key === 'erro' || h.key.startsWith('parado:')) return h.text;
    return `${h.text} · filtro: ${regionLabel} · ${orderLabel}`;
  }

  window.__deckAutoHunt = {
    set,
    status() {
      return {
        on,
        connected: !!gameSocket(),
        hunt: !!window.__pokeidleHunt,
        reason: on ? reason : null,
        current: currentName,
        target: target?.nome ?? null,
        region: regionLabel,
        order: orderLabel,
        sent,
        line: line(),
        hold: hold()?.note ?? null,
        log: log.slice(),
      };
    },
  };
})();
