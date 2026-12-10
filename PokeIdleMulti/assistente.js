// Modo assistente (SÓ LEITURA): guarda, dentro da página da conta, uma cópia FILTRADA do que o jogo já manda pelo socket
// (o `welcome`, os deltas de `estado` e as mensagens de mercado). Não envia NADA ao jogo, não abre porta, não clica.
// O deck só pede o resumo (`__deckAssist.snapshot()`) quando existe um pedido (assistente\pedido.txt).
//
// O filtro é por LISTA DE PERMITIDOS: só entram as chaves do estado da conta que estão em ALLOWED_STATE (ou casam com
// MARKET_KEY); cada valor passa por `sanitize` (só números, textos curtos, listas e objetos de até 5 níveis; chave com cara de
// segredo e texto com cara de token/e-mail/cookie são descartados). O que foi ignorado aparece só pelo NOME em `chavesNaoGravadas`.
(() => {
  const isPage = typeof window !== 'undefined' && typeof location !== 'undefined';
  if (isPage && window.top !== window) return;
  if (isPage && window.__deckAssist) { window.__deckAssist.start(); return; } // ligar de novo numa página que já tem o script

  // As chaves do estado da conta (welcome/estado.estado) que o modo assistente guarda. `pokemons` é o depósito (arquivo próprio).
  const ALLOWED_STATE = new Set([
    'nick', 'level', 'nivel', 'xp', 'exp', 'gold', 'ouro', 'gems', 'gemas', 'diamantes', 'balls', 'items', 'itens', 'activeId',
    'automation', 'loja', 'bonus', 'mapa', 'map', 'local', 'area', 'regiao', 'hunt', 'cacada', 'caca', 'rota', 'pvp', 'vip',
    'servidorAgora', 'shinies', 'dex', 'pokedex', 'equipe', 'time', 'party', 'time_ids', 'stats', 'estatisticas', 'dinheiro',
    'fragmentos', 'fragments', 'ticket', 'tickets', 'boost', 'xpBoost', 'pokemonsMax', 'caixaMax', 'depositoMax',
    // Nomes vistos no estado real do jogo, gravados como vieram: `diamonds` = Diamante (a gema AZUL, comprada com Pix/cartão, moeda da Loja),
    // `orbs` = Gema do mercado (a gema VERMELHA, RMT, vira USDT). Conferido na wiki do jogo; sem conversão entre elas.
    'passe', 'diamonds', 'orbs', 'caixas', 'pastas', 'vitrine', 'huntSlug', 'outlandTier', 'bonusXp', 'xpShare', 'xpNivel', 'xpProximo',
    'chocadeira', 'pkCoroa', 'pkMedalha', 'boss', 'safari', 'torre', 'evento', 'topCatch',
  ]);
  // Chaves de estado do mercado/loja/preços (nomes ainda não confirmados: pelo nome).
  const MARKET_KEY = /merc|market|loja|shop|pre[cç]o|price|leil|auction|oferta|offer|listing|venda|sell|compra|buy|trade|troca|valor/i;
  // Mensagens do socket (campo `t`) que contam como mercado; a última de cada tipo é guardada com a hora.
  const MARKET_T = /mkt|merc|market|loja|shop|pre[cç]o|price|leil|auction|oferta|offer|listing|venda|sell|compra|buy|trade|troca|cat[aá]logo|preco/i;
  // Respostas HTTP do próprio jogo (mesmo site) cujo caminho conta como mercado.
  const MARKET_URL = /merc|market|loja|shop|price|preco|leil|auction|listing|offer/i;

  // Chave com cara de segredo: nunca grava (vale em qualquer nível).
  const SECRET_KEY = /token|cookie|senha|pass(wd|word)?|secret|auth|bearer|sess|(?<!specie)sid$|^sid|jwt|credential|e-?mail|mail|api[_-]?key|csrf|xsrf|hash|signature|assinatura|^ip$|ipaddr|fingerprint|device|oauth|code$|^code|refresh|nonce|salt|login/i;
  // Texto com cara de segredo: nunca grava.
  const SECRET_VALUE = [
    /eyJ[\w-]{8,}\.[\w-]{8,}/, // JWT
    /[^\s@]+@[^\s@]+\.[^\s@]+/, // e-mail
    /bearer\s/i, /auth-?token/i, /set-cookie/i, /session[-_ ]?id/i, /password|senha:/i,
    /^[A-Za-z0-9_\-+/=]{40,}$/, // texto opaco longo
    /^[0-9a-f]{32,}$/i, // hexadecimal longo
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, // uuid (id de sessão/usuário)
  ];

  const MAX_STR = 160;
  const MAX_DEPTH = 5;
  const MAX_ITEMS = 5000;
  const BUDGET = 190 * 1024; // cada arquivo grava menos que isto

  const secretValue = (s) => SECRET_VALUE.some((re) => re.test(s));

  /** Copia só o que é seguro: números, booleanos, textos curtos sem cara de segredo, listas e objetos (até MAX_DEPTH). */
  function sanitize(v, depth = 0, maxDepth = MAX_DEPTH, maxStr = MAX_STR) {
    if (v === null || v === undefined) return null;
    const t = typeof v;
    if (t === 'number') return Number.isFinite(v) ? v : null;
    if (t === 'boolean') return v;
    if (t === 'string') {
      const s = v.length > maxStr ? v.slice(0, maxStr) : v;
      return secretValue(s) ? '[removido]' : s;
    }
    if (t !== 'object' || depth >= maxDepth) return null;
    if (Array.isArray(v)) return v.slice(0, MAX_ITEMS).map((x) => sanitize(x, depth + 1, maxDepth, maxStr));
    const out = {};
    for (const [k, x] of Object.entries(v)) {
      if (k.length > 40 || SECRET_KEY.test(k)) continue;
      out[k] = sanitize(x, depth + 1, maxDepth, maxStr);
    }
    return out;
  }

  const allowedKey = (k) => ALLOWED_STATE.has(k) || MARKET_KEY.test(k);

  // ---- o estado remontado (mesma regra do recompra.js: `cheio`/welcome recomeça; chave ausente = não mudou) ----
  let active = true; // desligado (stop): o script fica quieto e esquece tudo
  let socket = null;
  let me = null;
  let complete = false; // o welcome (ou um estado cheio) foi visto: o depósito está inteiro
  let seenKeys = new Set();
  let lastAt = 0;
  let skew = 0;
  const official = { twitch: null, kick: null }; // os blocos twitch/kick do estado (a lista oficial de streamers do jogo)
  const market = {}; // tipo da mensagem → { em, dados }
  const http = {}; // caminho → { em, dados }
  let welcomeExtra = {}; // chaves do welcome (fora de `estado`) que casam com mercado/catálogo
  const tipos = {}; // tipo da mensagem → quantas vieram (só o nome e a conta: ajuda a achar o que o jogo manda)

  function merge(state, full) {
    if (!state || typeof state !== 'object') return;
    if (full || state.cheio || !me) {
      me = {};
      if (full || state.cheio) complete = true;
    }
    if (state.twitch && typeof state.twitch === 'object') official.twitch = state.twitch;
    if (state.kick && typeof state.kick === 'object') official.kick = state.kick;
    for (const key of Object.keys(state)) {
      seenKeys.add(key);
      if (key === 'pokemons' || key === 'pkMud' || key === 'pkFora' || key === 'cheio') continue;
      if (allowedKey(key)) me[key] = state[key];
    }
    if (Array.isArray(state.pokemons)) me.__pk = new Map(state.pokemons.map((p, i) => [p?.id ?? `i${i}`, p]));
    if (!me.__pk) me.__pk = new Map();
    for (const p of state.pkMud ?? []) if (p) me.__pk.set(p.id, { ...(me.__pk.get(p.id) ?? {}), ...p });
    for (const id of state.pkFora ?? []) me.__pk.delete(id);
    if (Number(state.servidorAgora) > 0) skew = Date.now() - Number(state.servidorAgora);
    lastAt = Date.now();
  }

  function onMessage(data) {
    if (!active || typeof data !== 'string') return;
    const head = /^\{"t":"([^"]*)"/.exec(data);
    if (!head) return;
    const t = head[1];
    tipos[t] = (tipos[t] || 0) + 1;
    if (pending && (pending.t === null || pending.t === t)) offerPending(data);
    const isState = t === 'welcome' || t === 'estado';
    if (!isState && !MARKET_T.test(t)) return; // a batalha e o resto passam sem ser lidos
    let m;
    try {
      m = JSON.parse(data);
    } catch {
      return;
    }
    if (isState) {
      if (t === 'welcome') {
        welcomeExtra = {};
        for (const [k, v] of Object.entries(m)) {
          if (k === 't' || k === 'estado') continue;
          if (k === 'itensNossos') continue; // o catálogo de itens do jogo (grande, não é preço)
          // A vitrine da Loja do jogo (preços em diamante, a gema azul): só o que ajuda a comparar preços (a lista inteira passa de 80 KB).
          if (k === 'lojaProdutos' && Array.isArray(v)) {
            welcomeExtra[k] = v.map((x) => sanitize({ id: x?.id, cat: x?.cat, grupo: x?.grupo, nome: x?.nome, preco: x?.preco, desconto: x?.desconto, limiteDias: x?.limiteDias }));
          } else if (MARKET_KEY.test(k) || k === 'catalogoBolas') welcomeExtra[k] = sanitize(v);
        }
      }
      merge(m.estado, t === 'welcome');
    }
    if (MARKET_T.test(t)) {
      const { t: _t, ...rest } = m;
      // As últimas 6 de cada tipo (a aba aberta, a página, os filtros: cada tela do mercado manda a sua).
      if (Object.keys(market).length < 20 || t in market) {
        const ring = (market[t] ??= []);
        ring.push({ em: new Date().toISOString(), dados: sanitize(rest) });
        if (ring.length > 6) ring.shift();
      }
    }
  }

  function attach(ws) {
    if (!ws || ws === socket) return;
    socket = ws;
    ws.addEventListener('message', (e) => {
      if (ws === socket) onMessage(e.data);
    });
  }

  /** O depósito: todos os pokémons guardados (campos do jogo como vieram, filtrados), cortado para caber no limite. */
  function deposit() {
    const all = me?.__pk ? [...me.__pk.values()] : [];
    const list = [];
    let size = 0;
    for (const p of all) {
      const s = sanitize(p);
      const n = JSON.stringify(s).length + 1;
      if (size + n > BUDGET) break;
      size += n;
      list.push(s);
    }
    return { total: all.length, gravados: list.length, truncado: list.length < all.length, completo: complete, pokemons: list };
  }

  function fit(obj) {
    // Passou do limite: tira o maior bloco (estado ou mercado) até caber; o depósito tem arquivo próprio.
    while (JSON.stringify(obj).length > BUDGET) {
      const blocks = [];
      for (const [k, v] of Object.entries(obj.estado)) blocks.push([JSON.stringify(v).length, obj.estado, k]);
      for (const k of Object.keys(obj.mercado.mensagens)) blocks.push([JSON.stringify(obj.mercado.mensagens[k]).length, obj.mercado.mensagens, k]);
      for (const k of Object.keys(obj.mercado.http)) blocks.push([JSON.stringify(obj.mercado.http[k]).length, obj.mercado.http, k]);
      for (const k of Object.keys(obj.mercado.welcome)) blocks.push([JSON.stringify(obj.mercado.welcome[k]).length, obj.mercado.welcome, k]);
      if (!blocks.length) break;
      blocks.sort((x, y) => y[0] - x[0]);
      const [, holder, key] = blocks[0];
      holder[key] = '[cortado: passou de 190 KB]';
      obj.truncado = true;
    }
    return obj;
  }

  /**
   * A lista oficial de streamers do jogo num site (bloco `twitch` ou `kick` do estado), como o jogo manda: cada canal oficial com os
   * campos dele (bônus, custos, no ar…). O `login` do canal vira `canal`; o login/vínculo da PESSOA e os bônus dela ficam de fora.
   */
  function officialSite(block) {
    if (!block || typeof block !== 'object') return null;
    const out = {};
    for (const [k, v] of Object.entries(block)) {
      if (k === 'vinculado' || k === 'login' || k === 'bonus') continue;
      if (k === 'oficiais' && Array.isArray(v)) {
        out.oficiais = v.map((o) => {
          if (!o || typeof o !== 'object') return sanitize(o);
          const { login, ...rest } = o;
          const clean = sanitize(rest);
          if (typeof login === 'string' && /^[\w.-]{1,40}$/.test(login)) clean.canal = login;
          return clean;
        });
      } else out[k] = sanitize(v);
    }
    return out;
  }

  /** O resumo desta conta (JSON em texto): { conta, deposito }. */
  function snapshot() {
    late();
    const estado = {};
    if (me) for (const [k, v] of Object.entries(me)) if (k !== '__pk') estado[k] = sanitize(v);
    const dep = deposit();
    const conta = fit({
      conectado: socket?.readyState === 1,
      estadoCompleto: complete,
      ultimaAtualizacao: lastAt ? new Date(lastAt).toISOString() : null,
      estado,
      mercado: { mensagens: market, http, welcome: welcomeExtra },
      chavesNaoGravadas: [...seenKeys].filter((k) => !allowedKey(k) && !['pokemons', 'pkMud', 'pkFora', 'cheio'].includes(k) && !SECRET_KEY.test(k)).sort(),
      pokemonsNoDeposito: dep.total,
      tiposDeMensagem: tipos,
      streamersOficiais: { twitch: officialSite(official.twitch), kick: officialSite(official.kick) },
    });
    return JSON.stringify({ conta, deposito: dep });
  }

  function late() {
    if (!isPage || socket?.readyState === 1) return;
    const ws = window.__activeGameWs;
    try {
      if (ws && ws.readyState === 1 && new URL(ws.url, location.href).host === location.host) attach(ws);
    } catch { }
  }

  function stop() {
    active = false;
    me = null; complete = false; seenKeys = new Set(); lastAt = 0;
    official.twitch = official.kick = null;
    for (const o of [market, http, tipos]) for (const k of Object.keys(o)) delete o[k];
    welcomeExtra = {};
  }
  function start() { active = true; }

  // =====================================================================================================================
  // CONSULTAS (SÓ LEITURA). Pedido em texto (`mercado busca=Dratini`, `ranking aba=nivel`...) → UMA mensagem de consulta que o próprio
  // cliente do jogo já manda quando a pessoa abre a tela (mercado da comunidade, ranking, perfil, guilda). Só existe UM lugar que
  // chama `socket.send`: `enviar`, e ele só deixa passar mensagem que casa EXATAMENTE com a lista de permitidos abaixo (tipo igual,
  // só os campos listados, cada campo validado). Compra, venda, anúncio, cancelamento, troca, mover pokémon: não estão na lista,
  // logo não saem por aqui, nem por pedido forjado.
  // =====================================================================================================================
  const GAP_MS = 3000; // no máximo 1 consulta a cada 3 s por conta
  const HOUR_MAX = 120; // e 120 por hora por conta
  const TIMEOUT_MS = 8000; // espera pela resposta do jogo
  const MAX_RESP = 1500 * 1024; // a resposta gravada passa disto → cortam-se as linhas
  const clock = {
    now: () => Date.now(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  };
  const sentAt = []; // horários dos envios (limite por hora)
  let lastSend = 0;
  let pending = null; // { t, match, resolve } a resposta que se espera

  const bool = (v) => typeof v === 'boolean';
  const intIn = (min, max) => (v) => Number.isInteger(v) && v >= min && v <= max;
  const strMax = (max, re) => (v) => typeof v === 'string' && v.length <= max && !/[\u0000-\u001f"\\]/.test(v) && (!re || re.test(v));
  const oneOf = (...list) => (v) => list.includes(v);
  const NICK = strMax(32, /^[\p{L}\p{N}_ .\-[\]]{1,32}$/u);
  const range = (v) => v === '' || (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1e12);
  const TYPE_LIST = (v) => Array.isArray(v) && v.length <= 2 && v.every((x) => typeof x === 'string' && /^[A-Z]{3,10}$/.test(x));
  const EMPTY_LIST = (v) => Array.isArray(v) && v.length === 0;

  const RANGE_KEYS = ['nivel', 'potencia', 'qualidade', 'nota', 'bst', 'preco', 'ivHp', 'ivAtk', 'ivDef', 'ivSpAtk', 'ivSpDef', 'ivSpd']
    .flatMap((k) => [k + 'Min', k + 'Max']);
  const MARKET_FILTERS = {
    tipo: oneOf('pokemon'), moeda: oneOf('', 'gold', 'orb'), busca: strMax(40), ordem: oneOf('recentes', 'baratos', 'caros'),
    criterios: EMPTY_LIST, elementos: TYPE_LIST, tiposUnidos: bool, categoria: strMax(20, /^[\w-]*$/),
    soShiny: bool, soP5: bool, soMega: bool, soLendario: bool, soTmElemental: bool, soTmAoe: bool, semOutland: bool,
    pagina: intIn(0, 1000),
    ...Object.fromEntries(RANGE_KEYS.map((k) => [k, range])),
  };
  const RARIDADES = ['comum', 'incomum', 'rara', 'mitica', 'lendaria'];
  const RANKING_ABAS = ['nivel', 'poder', 'medalhas', 'capturas', 'torre', 'coins', 'gemas', 'elo', 'pvpMensal', 'bosses', 'guild', 'guildGlobal'];

  // A LISTA DE PERMITIDOS: tipo exato da mensagem → campos permitidos e o validador de cada um. Tudo o mais é recusado.
  const ALLOW = Object.assign(Object.create(null), {
    'market.especies': { ...MARKET_FILTERS },
    'market.listar': { ...MARKET_FILTERS, especieId: intIn(1, 99999) },
    'market.itens': { elementos: TYPE_LIST, categoria: strMax(20, /^[\w-]*$/) },
    'market.vendedor': { nick: NICK },
    'market.historicoGlobal': { pagina: intIn(0, 1000), seq: intIn(1, 1000000) },
    'ranking.pedir': { aba: oneOf(...RANKING_ABAS), bossKey: strMax(40, /^[\w-]+$/) },
    'ranking.perfil': { nick: NICK },
    'guild.detalhe': { guildId: intIn(1, 10000000) },
    // Telas do jogo (só "info"/"lista": o que o cliente manda ao ABRIR a tela). Entrar, inscrever, desafiar, comprar, fabricar: fora.
    'ginasio.info': {},
    'campeonato.info': { id: (v) => v === null || strMax(40, /^[\w-]{1,40}$/)(v) },
    'showdown.info': { resumo: oneOf(true) },
    'comunidade.info': { resumo: oneOf(true) },
    'casas.listar': { raridade: (v) => v === null || RARIDADES.includes(v), pagina: intIn(0, 100000) },
    'bicicletas.listar': { raridade: (v) => v === null || RARIDADES.includes(v), pagina: intIn(0, 100000) },
    'raid.info': {},
    'raid.fichas': {},
    'torre.info': {},
    'pvp.info': {},
    'guild.pvp.info': {},
    'pvp.tabela': { pagina: intIn(1, 1000) },
    'pvp.mensal': { pagina: intIn(0, 1000) },
  });

  /** Confere uma mensagem contra a lista de permitidos. Devolve null se pode sair, ou o motivo da recusa. */
  function validarMensagem(msg) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return 'mensagem inválida';
    if (typeof msg.t !== 'string' || !(msg.t in ALLOW)) return 'tipo de mensagem fora da lista de consultas: ' + String(msg.t).slice(0, 40);
    const campos = ALLOW[msg.t];
    for (const [k, v] of Object.entries(msg)) {
      if (k === 't') continue;
      const ok = Object.prototype.hasOwnProperty.call(campos, k) ? campos[k] : null;
      if (!ok) return 'campo não permitido em ' + msg.t + ': ' + k.slice(0, 30);
      if (!ok(v)) return 'valor inválido em ' + msg.t + ': ' + k;
    }
    return null;
  }

  /** O ÚNICO envio ao jogo. */
  function enviar(msg) {
    const motivo = validarMensagem(msg);
    if (motivo) throw new Error(motivo);
    if (!socket || socket.readyState !== 1) throw new Error('jogo não conectado');
    socket.send(JSON.stringify(msg));
  }

  // O tipo (campo t) da resposta de cada consulta de tela; null = o plano decide só pelo conteúdo (resposta de tipo ainda não visto).
  const RESP_T = Object.assign(Object.create(null), {
    'ginasio.info': 'ginasio', 'campeonato.info': 'campeonato', 'showdown.info': 'showdown', 'comunidade.info': 'comunidade', 'casas.listar': 'casas.lista',
    'bicicletas.listar': null, 'raid.info': 'raid', 'raid.fichas': 'raidFichas', 'torre.info': 'torre', 'pvp.info': 'pvp', 'guild.pvp.info': 'guild',
    'pvp.tabela': 'pvpTabela', 'pvp.mensal': 'pvpMensal',
  });

  // ---- o pedido em texto ----
  const VERBOS = ['mercado', 'precos', 'ranking', 'perfil', 'guilda',
    'ginasios', 'torneio', 'casas', 'bosses', 'torre', 'pvp', 'pokedex', 'loja', 'mapa', 'wiki', 'inventario', 'passe'];
  const CAMPOS_PEDIDO = {
    mercado: ['conta', 'busca', 'especie', 'pagina', 'ordem', 'moeda', 'tipo', 'vendedor', 'tipos', 'shiny', 'p5', 'mega', 'lendario', 'tm', 'aoe', 'semoutland',
      ...['nivel', 'potencia', 'qualidade', 'nota', 'bst', 'preco', 'ivhp', 'ivatk', 'ivdef', 'ivspatk', 'ivspdef', 'ivspd'].flatMap((k) => [k + 'min', k + 'max'])],
    precos: ['conta', 'pagina'],
    ranking: ['conta', 'aba', 'boss'],
    perfil: ['conta', 'nick'],
    guilda: ['conta', 'id', 'nome'],
    ginasios: ['conta'],
    torneio: ['conta', 'tipo', 'id'],
    casas: ['conta', 'tipo', 'raridade', 'pagina'],
    bosses: ['conta'],
    torre: ['conta'],
    pvp: ['conta', 'tipo', 'pagina'],
    pokedex: ['conta', 'fichas'],
    loja: ['conta'],
    mapa: ['conta'],
    wiki: ['conta', 'pagina'],
    inventario: ['conta'],
    passe: ['conta'],
  };

  /** `verbo chave=valor chave="valor com espaço"` → { verbo, campos } ou { erro }. */
  function parseLinha(linha) {
    const text = String(linha ?? '').trim();
    if (!text) return { erro: 'pedido vazio' };
    if (text.length > 400) return { erro: 'pedido grande demais' };
    const m = /^(\S+)\s*(.*)$/s.exec(text);
    const verbo = m[1].toLowerCase();
    if (!VERBOS.includes(verbo)) return { erro: 'consulta não permitida: ' + m[1].slice(0, 30) };
    const campos = {};
    const re = /\s*([A-Za-z0-9_]+)=(?:"([^"]*)"|(\S*))/y;
    let pos = 0;
    const resto = m[2];
    while (pos < resto.length) {
      re.lastIndex = pos;
      const x = re.exec(resto);
      if (!x || x.index !== pos) return { erro: 'não entendi o pedido perto de: ' + resto.slice(pos, pos + 25) };
      const chave = x[1].toLowerCase();
      if (!CAMPOS_PEDIDO[verbo].includes(chave)) return { erro: `campo não permitido em ${verbo}: ${x[1].slice(0, 30)}` };
      if (chave in campos) return { erro: 'campo repetido: ' + chave };
      if (x[3] !== undefined && /["\\]/.test(x[3])) return { erro: 'aspas ou barra no valor de ' + chave + ' (use "valor entre aspas" para espaços)' };
      campos[chave] = x[2] !== undefined ? x[2] : x[3];
      pos = re.lastIndex;
    }
    return { verbo, campos };
  }

  const toInt = (s) => (/^\d{1,9}$/.test(String(s)) ? Number(s) : null);
  const toNum = (s) => (/^\d{1,12}(\.\d{1,6})?$/.test(String(s)) ? Number(s) : null);
  const toBool = (s) => (/^(1|sim|s|true|on)$/i.test(s) ? true : /^(0|nao|não|n|false|off)$/i.test(s) ? false : null);

  /** Primeira mensagem de consulta de mercado (espécies) com os filtros do pedido; ou { erro }. */
  function filtrosMercado(c, base) {
    const msg = {
      t: base, tipo: 'pokemon', moeda: '', busca: '', ordem: 'recentes', criterios: [], elementos: [], tiposUnidos: true, categoria: '',
      soShiny: false, soP5: false, soMega: false, soLendario: false, soTmElemental: false, soTmAoe: false, semOutland: false,
      ...Object.fromEntries(RANGE_KEYS.map((k) => [k, ''])), pagina: 0,
    };
    if (c.busca !== undefined) msg.busca = c.busca;
    if (c.pagina !== undefined) { const n = toInt(c.pagina); if (n === null) return { erro: 'pagina inválida' }; msg.pagina = n; }
    if (c.ordem !== undefined) {
      const o = { recentes: 'recentes', baratos: 'baratos', caros: 'caros', 'menor-preco': 'baratos', 'maior-preco': 'caros' }[c.ordem.toLowerCase()];
      if (!o) return { erro: 'ordem inválida (recentes, baratos, caros)' };
      msg.ordem = o;
    }
    if (c.moeda !== undefined) {
      const o = { todas: '', coins: 'gold', gold: 'gold', ouro: 'gold', gemas: 'orb', orb: 'orb', orbs: 'orb' }[c.moeda.toLowerCase()];
      if (o === undefined) return { erro: 'moeda inválida (todas, coins, gemas)' };
      msg.moeda = o;
    }
    if (c.tipos !== undefined) msg.elementos = c.tipos.split(',').map((x) => x.trim().toUpperCase()).filter(Boolean);
    for (const [chave, campo] of [['shiny', 'soShiny'], ['p5', 'soP5'], ['mega', 'soMega'], ['lendario', 'soLendario'], ['tm', 'soTmElemental'], ['aoe', 'soTmAoe'], ['semoutland', 'semOutland']]) {
      if (c[chave] === undefined) continue;
      const b = toBool(c[chave]);
      if (b === null) return { erro: chave + ' deve ser 1 ou 0' };
      msg[campo] = b;
    }
    for (const k of RANGE_KEYS) {
      const chave = k.toLowerCase();
      if (c[chave] === undefined) continue;
      const n = toNum(c[chave]);
      if (n === null) return { erro: chave + ' inválido' };
      msg[k] = n;
    }
    return { msg };
  }

  /**
   * O plano de um pedido: passos que enviam UMA mensagem de consulta cada e esperam a resposta. `depois` (opcional) recebe a resposta
   * do passo e devolve o passo seguinte (a espécie ou a guilda pelo nome precisa do id, que vem de uma consulta anterior).
   */
  // ---- leituras SEM mensagem ao jogo: o estado que a página já guardou, um GET http de arquivo do próprio site e o módulo da wiki ----
  const HTTP_PERMITIDOS = ['/diamantes/precos', '/assets/world/map-markers.json']; // GET, só estes caminhos, mesmo site
  let httpImpl = null; // os testes trocam por um falso

  /** GET de um caminho da lista (mesmo site, sessão da página, nunca outro método nem outro endereço). */
  async function httpGet(caminho) {
    if (!HTTP_PERMITIDOS.includes(caminho)) throw new Error('caminho http fora da lista: ' + String(caminho).slice(0, 40));
    if (httpImpl) return httpImpl(caminho);
    const ctl = new AbortController();
    const fim = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try {
      const r = await fetch(caminho, { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal: ctl.signal });
      if (!r.ok) throw new Error('o site respondeu ' + r.status + ' em ' + caminho);
      return await r.json();
    } finally {
      clearTimeout(fim);
    }
  }

  /** HTML do capítulo da wiki → texto simples (parágrafos, itens com "- "); sem executar nada (DOMParser não roda script). */
  function htmlParaTexto(html) {
    if (typeof DOMParser === 'undefined') { // sem navegador (teste em Node): tira as marcas na mão
      return String(html)
        .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
        .replace(/<li[^>]*>/gi, '- ')
        .replace(/<\/(p|li|h[1-6]|tr|div|ol|ul|table)>|<br\s*\/?>/gi, '\n')
        .replace(/<\/t[dh]>/gi, ' | ')
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
        .replace(/\n{3,}/g, '\n\n').trim();
    }
    const doc = new DOMParser().parseFromString(String(html), 'text/html');
    for (const el of doc.querySelectorAll('script,style')) el.remove();
    for (const li of doc.querySelectorAll('li')) li.insertBefore(doc.createTextNode('- '), li.firstChild);
    for (const el of doc.querySelectorAll('p,li,h1,h2,h3,h4,h5,tr,div,br,ol,ul,table')) el.appendChild(doc.createTextNode('\n'));
    for (const td of doc.querySelectorAll('td,th')) td.appendChild(doc.createTextNode(' | '));
    return doc.body.textContent.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  let wikiImpl = null; // os testes trocam por um falso: { CAPITULOS, tituloDoCapitulo, tituloDoGrupo, corpoDoCapitulo }
  /** O módulo da wiki do próprio jogo (GET /pokepedia.mjs, o mesmo que a tela Wiki usa). */
  async function wikiModulo() {
    return wikiImpl ?? (await import('/pokepedia.mjs'));
  }

  const semAcento = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  async function lerWiki(c) {
    const w = await wikiModulo();
    const lista = w.CAPITULOS.map((x) => ({ id: x.id, titulo: w.tituloDoCapitulo(x.id, 'pt'), grupo: w.tituloDoGrupo(x.grupo, 'pt') }));
    if (c.pagina === undefined) return { capitulos: lista, dica: 'peça wiki conta=N pagina=<id ou título do capítulo>' };
    const q = semAcento(c.pagina);
    const cap = lista.find((x) => semAcento(x.id) === q) ?? lista.find((x) => semAcento(x.titulo) === q) ?? lista.find((x) => semAcento(x.titulo).includes(q));
    if (!cap) return { erro: 'capítulo da wiki não encontrado: ' + c.pagina.slice(0, 30) };
    const html = w.corpoDoCapitulo(cap.id, 'pt', { ...(me ?? {}) });
    return { id: cap.id, titulo: cap.titulo, grupo: cap.grupo, paragrafos: htmlParaTexto(html).split(/\r?\n/).filter(Boolean) };
  }

  const semEstado = () => (me ? null : 'o jogo desta conta ainda não mandou o estado (carregue a conta e peça de novo)');
  const so = (obj, chaves) => Object.fromEntries(chaves.filter((k) => obj && k in obj).map((k) => [k, obj[k]]));

  function planejar(verbo, c) {
    // ---- leituras locais (sem mensagem): { local: async () => resposta, fonte } ----
    if (verbo === 'wiki') return { local: () => lerWiki(c), fonte: 'GET /pokepedia.mjs (módulo da wiki do jogo)', precisaJogo: false };
    if (verbo === 'inventario') {
      return { fonte: 'estado da conta', local: async () => semEstado() ? { erro: semEstado() } : so(me, ['nick', 'level', 'gold', 'diamonds', 'orbs', 'items', 'balls', 'caixas', 'pastas', 'xpShare', 'bonusXp', 'vitrine']) };
    }
    if (verbo === 'passe') {
      return { fonte: 'estado da conta', local: async () => (semEstado() ? { erro: semEstado() } : me.passe !== undefined ? { progresso: me.passe } : { erro: 'o jogo não mandou o passe nesta conta' }) };
    }
    if (verbo === 'loja') {
      return {
        fonte: 'welcome do jogo + GET /diamantes/precos',
        local: async () => {
          if (semEstado()) return { erro: semEstado() };
          const precos = await httpGet('/diamantes/precos').catch((e) => ({ erro: String(e.message || e).slice(0, 120) }));
          return { estado: so(me, ['loja', 'diamonds', 'gold', 'orbs', 'items', 'balls']), welcome: welcomeExtra, diamantesPrecos: precos };
        },
      };
    }
    if (verbo === 'mapa') {
      return {
        fonte: 'GET /assets/world/map-markers.json + estado',
        local: async () => ({ estado: so(me, ['huntSlug', 'outlandTier', 'mapa', 'map', 'area', 'regiao', 'hunt', 'activeId']), marcadores: await httpGet('/assets/world/map-markers.json') }),
      };
    }
    if (verbo === 'pokedex' && c.fichas === undefined) {
      return { fonte: 'estado da conta', local: async () => (semEstado() ? { erro: semEstado() } : { pokedex: me.pokedex ?? null, topCatch: me.topCatch ?? null }) };
    }
    // ---- consultas ao jogo (uma mensagem de consulta por passo) ----
    if (verbo === 'pokedex') {
      if (!toBool(c.fichas)) return { erro: 'fichas deve ser 1' };
      return { passo: { msg: { t: 'raid.fichas' }, espera: (m) => m.t === 'raidFichas' } };
    }
    if (verbo === 'ginasios') return { passo: { msg: { t: 'ginasio.info' }, espera: (m) => m.t === 'ginasio' } };
    if (verbo === 'bosses') return { passo: { msg: { t: 'raid.info' }, espera: (m) => m.t === 'raid' } };
    if (verbo === 'torre') return { passo: { msg: { t: 'torre.info' }, espera: (m) => m.t === 'torre' } };
    if (verbo === 'torneio') {
      const tipo = String(c.tipo ?? 'todos').toLowerCase();
      if (!['todos', 'campeonato', 'showdown', 'comunidade'].includes(tipo)) return { erro: 'tipo inválido (todos, campeonato, showdown, comunidade)' };
      if (c.id !== undefined && tipo !== 'campeonato') return { erro: 'id= só vale com tipo=campeonato' };
      if (c.id !== undefined && !/^[\w-]{1,40}$/.test(c.id)) return { erro: 'id inválido' };
      const camp = { chave: 'campeonato', msg: { t: 'campeonato.info', id: c.id ?? null }, espera: (m) => m.t === 'campeonato' };
      const show = { chave: 'showdown', msg: { t: 'showdown.info', resumo: true }, espera: (m) => m.t === 'showdown' };
      const com = { chave: 'comunidade', msg: { t: 'comunidade.info', resumo: true }, espera: (m) => m.t === 'comunidade' };
      if (tipo === 'campeonato') return { passo: { ...camp, chave: undefined } };
      if (tipo === 'showdown') return { passo: { ...show, chave: undefined } };
      if (tipo === 'comunidade') return { passo: { ...com, chave: undefined } };
      return { passo: { ...camp, depois: () => ({ ...show, depois: () => com }) } };
    }
    if (verbo === 'casas') {
      const tipo = String(c.tipo ?? 'casas').toLowerCase();
      if (!['casas', 'bikes'].includes(tipo)) return { erro: 'tipo inválido (casas, bikes)' };
      const n = c.pagina === undefined ? 0 : toInt(c.pagina);
      if (n === null) return { erro: 'pagina inválida' };
      let raridade = null;
      if (c.raridade !== undefined) {
        raridade = semAcento(c.raridade);
        if (!RARIDADES.includes(raridade)) return { erro: 'raridade inválida (' + RARIDADES.join(', ') + ')' };
      }
      if (tipo === 'bikes') return { passo: { msg: { t: 'bicicletas.listar', raridade, pagina: n }, espera: (m) => /^bicicletas?\./.test(m.t) || m.t === 'bicicletas' } };
      return { passo: { msg: { t: 'casas.listar', raridade, pagina: n }, espera: (m) => m.t === 'casas.lista' && m.pagina === n } };
    }
    if (verbo === 'pvp') {
      const tipo = String(c.tipo ?? 'info').toLowerCase();
      if (!['info', 'guilda', 'tabela', 'mensal'].includes(tipo)) return { erro: 'tipo inválido (info, guilda, tabela, mensal)' };
      if (c.pagina !== undefined && !['tabela', 'mensal'].includes(tipo)) return { erro: 'pagina= só vale com tipo=tabela ou mensal' };
      if (tipo === 'info') return { passo: { msg: { t: 'pvp.info' }, espera: (m) => m.t === 'pvp' } };
      if (tipo === 'guilda') return { passo: { msg: { t: 'guild.pvp.info' }, espera: (m) => m.t === 'guild' && !!m.pvp } };
      const n = c.pagina === undefined ? (tipo === 'tabela' ? 1 : 0) : toInt(c.pagina);
      if (n === null || (tipo === 'tabela' && n < 1)) return { erro: 'pagina inválida' };
      return tipo === 'tabela'
        ? { passo: { msg: { t: 'pvp.tabela', pagina: n }, espera: (m) => m.t === 'pvpTabela' && m.pagina === n } }
        : { passo: { msg: { t: 'pvp.mensal', pagina: n }, espera: (m) => m.t === 'pvpMensal' } };
    }
    if (verbo === 'precos') {
      const n = c.pagina === undefined ? 0 : toInt(c.pagina);
      if (n === null) return { erro: 'pagina inválida' };
      return { passo: { msg: { t: 'market.historicoGlobal', pagina: n, seq: ++seqHist }, espera: (m) => m.aba === 'historicoGlobal' && m.pagina === n } };
    }
    if (verbo === 'ranking') {
      const alvo = RANKING_ABAS.find((a) => a.toLowerCase() === String(c.aba ?? 'nivel').toLowerCase());
      if (!alvo) return { erro: 'aba inválida (' + RANKING_ABAS.join(', ') + ')' };
      const msg = { t: 'ranking.pedir', aba: alvo };
      if (c.boss !== undefined) msg.bossKey = c.boss;
      else if (alvo === 'bosses') msg.bossKey = 'todos';
      return { passo: { msg, espera: (m) => m.aba === alvo } };
    }
    if (verbo === 'perfil') {
      if (!c.nick) return { erro: 'falta nick=' };
      return { passo: { msg: { t: 'ranking.perfil', nick: c.nick }, espera: (m) => String(m.perfil?.nick ?? '').toLowerCase() === c.nick.toLowerCase() } };
    }
    if (verbo === 'guilda') {
      const detalhe = (id) => ({ msg: { t: 'guild.detalhe', guildId: id }, espera: (m) => m.detalhe?.id === id });
      if (c.id !== undefined) {
        const id = toInt(c.id);
        return id ? { passo: detalhe(id) } : { erro: 'id inválido' };
      }
      if (!c.nome) return { erro: 'falta id= ou nome=' };
      return {
        passo: {
          msg: { t: 'ranking.pedir', aba: 'guildGlobal' }, espera: (m) => m.aba === 'guildGlobal',
          depois: (r) => {
            const g = (r.linhas ?? []).find((x) => String(x.nome ?? '').toLowerCase() === c.nome.toLowerCase());
            return g ? detalhe(g.id) : { erro: 'guilda não está no ranking global: ' + c.nome.slice(0, 30) };
          },
        },
      };
    }
    // mercado
    if (c.vendedor !== undefined) {
      if (Object.keys(c).some((k) => !['conta', 'vendedor'].includes(k))) return { erro: 'vendedor= não combina com outros filtros' };
      return { passo: { msg: { t: 'market.vendedor', nick: c.vendedor }, espera: (m) => m.aba === 'vendedorBusca' && String(m.termo ?? '').toLowerCase() === c.vendedor.toLowerCase() } };
    }
    if (String(c.tipo ?? 'pokemon').toLowerCase() === 'itens') {
      const msg = { t: 'market.itens', elementos: [], categoria: '' };
      return { passo: { msg, espera: (m) => m.aba === 'itens' } };
    }
    if (c.tipo !== undefined && c.tipo.toLowerCase() !== 'pokemon') return { erro: 'tipo inválido (pokemon, itens)' };
    const especie = c.especie;
    const f = filtrosMercado(c, especie !== undefined ? 'market.listar' : 'market.especies');
    if (f.erro) return f;
    const listar = (id) => {
      const msg = { ...f.msg, especieId: id };
      return { msg, espera: (m) => m.aba === 'vitrine' && m.pagina === msg.pagina };
    };
    if (especie === undefined) {
      const pg = f.msg.pagina;
      return { passo: { msg: f.msg, espera: (m) => m.aba === 'especies' && m.pagina === pg } };
    }
    const id = toInt(especie);
    if (id) return { passo: listar(id) };
    // O nome da espécie vira id pela própria lista de espécies do mercado (uma consulta a mais).
    const busca = { ...filtrosMercado({ busca: especie, moeda: c.moeda }, 'market.especies').msg };
    return {
      passo: {
        msg: busca, espera: (m) => m.aba === 'especies' && m.pagina === 0,
        depois: (r) => {
          const linha = (r.linhas ?? []).find((x) => String(x.nome ?? '').toLowerCase() === especie.toLowerCase());
          return linha ? listar(linha.speciesId) : { erro: 'espécie não encontrada no mercado: ' + especie.slice(0, 30) };
        },
      },
    };
  }
  let seqHist = 0;

  function offerPending(data) {
    const p = pending;
    if (!p) return;
    let m;
    try {
      m = JSON.parse(data);
    } catch {
      return;
    }
    let casa = false;
    try { casa = !!p.match(m); } catch { casa = false; }
    if (!casa) return;
    pending = null;
    p.resolve(m);
  }

  function esperarResposta(t, match) {
    return new Promise((resolve, reject) => {
      const fim = setTimeout(() => { if (pending && pending.resolve === done) pending = null; reject(new Error('o jogo não respondeu em ' + TIMEOUT_MS / 1000 + ' s')); }, TIMEOUT_MS);
      const done = (m) => { clearTimeout(fim); resolve(m); };
      pending = { t, match, resolve: done };
    });
  }

  /** A tela do jogo (modal) aberta: a pessoa está usando; uma resposta nossa redesenharia a tela dela. */
  function telaAberta() {
    if (!isPage) return false;
    const m = document.getElementById('modal');
    return !!m && getComputedStyle(m).display !== 'none' && m.offsetHeight > 0;
  }

  /** Respeita 1 consulta a cada 3 s e 120 por hora. Devolve null (pode) ou o motivo da recusa; espera o intervalo se preciso. */
  async function limite() {
    const agora = clock.now();
    while (sentAt.length && agora - sentAt[0] > 3600000) sentAt.shift();
    if (sentAt.length >= HOUR_MAX) return `limite de ${HOUR_MAX} consultas por hora atingido (a próxima vaga abre em ${Math.ceil((3600000 - (agora - sentAt[0])) / 60000)} min)`;
    const espera = lastSend + GAP_MS - agora;
    if (espera > 0) await clock.sleep(espera);
    return null;
  }

  function encolher(resp) {
    let texto = JSON.stringify(resp);
    while (texto.length > MAX_RESP) {
      const lista = Array.isArray(resp.linhas) ? resp.linhas : Array.isArray(resp.detalhe?.membros) ? resp.detalhe.membros : null;
      if (!lista || lista.length <= 1) { resp = { aviso: 'resposta grande demais, cortada' }; break; }
      lista.length = Math.ceil(lista.length / 2);
      resp.cortado = true;
      texto = JSON.stringify(resp);
    }
    return resp;
  }

  /**
   * Atende UMA linha de pedido. Devolve texto JSON: { ok, verbo, enviados[], resposta } ou { ok:false, recusado|erro }.
   * Nunca lança. Só funciona com o modo ligado, com o jogo conectado, sem tela aberta e dentro dos limites.
   */
  async function consultar(linha) {
    const saida = (o) => JSON.stringify(o);
    try {
      if (!active) return saida({ ok: false, recusado: 'modo assistente desligado' });
      const p = parseLinha(linha);
      if (p.erro) return saida({ ok: false, recusado: p.erro });
      const plano = planejar(p.verbo, p.campos);
      if (plano.erro) return saida({ ok: false, recusado: plano.erro });
      if (plano.local) {
        // Sem mensagem ao jogo: estado já guardado, GET de arquivo do site, módulo da wiki. Nada é enviado pelo socket.
        const r = await plano.local();
        if (r && r.erro && Object.keys(r).length === 1) return saida({ ok: false, recusado: r.erro });
        return saida({ ok: true, verbo: p.verbo, enviados: [], fonte: plano.fonte, resposta: encolher(sanitize(r, 0, 9, 4000)) });
      }
      if (!socket || socket.readyState !== 1) return saida({ ok: false, recusado: 'o jogo desta conta não está conectado' });
      if (telaAberta()) return saida({ ok: false, recusado: 'há uma tela aberta no jogo desta conta (a pessoa está usando); peça de novo depois' });
      const enviados = [];
      let passo = plano.passo;
      let resposta = null;
      const juntas = {}; // pedido com vários passos (torneio): uma resposta por chave
      while (passo) {
        const motivo = validarMensagem(passo.msg);
        if (motivo) return saida({ ok: false, recusado: motivo });
        const lim = await limite();
        if (lim) return saida({ ok: false, recusado: lim, enviados });
        const t = passo.msg.t;
        const espera = esperarResposta(RESP_T[t] !== undefined ? RESP_T[t] : t === 'ranking.pedir' ? 'ranking' : t === 'ranking.perfil' ? 'perfil' : t === 'guild.detalhe' ? 'guild' : 'market', passo.espera);
        espera.catch(() => { }); // se o envio falhar, a espera não vira erro solto
        enviar(passo.msg);
        lastSend = clock.now();
        sentAt.push(lastSend);
        enviados.push(passo.msg);
        const bruta = await espera;
        resposta = sanitize(bruta, 0, 9);
        if (passo.chave) juntas[passo.chave] = resposta;
        const proximo = passo.depois ? passo.depois(resposta) : null;
        if (proximo && proximo.erro) return saida({ ok: false, recusado: proximo.erro, enviados });
        passo = proximo ? proximo.msg ? proximo : null : null;
      }
      return saida({ ok: true, verbo: p.verbo, enviados, resposta: Object.keys(juntas).length ? juntas : encolher(resposta) });
    } catch (e) {
      pending = null;
      return saida({ ok: false, erro: String(e && e.message || e).slice(0, 200) });
    }
  }

  const api = { stop, start, officialSite, snapshot, sanitize, onMessage, merge, ALLOWED_STATE, SECRET_KEY, allowedKey,
    consultar, parseLinha, planejar, validarMensagem, ALLOW, VERBOS, HTTP_PERMITIDOS, attach, __setHttp: (f) => { httpImpl = f; }, __setWiki: (w) => { wikiImpl = w; }, htmlParaTexto, GAP_MS, HOUR_MAX, __clock: clock, __resetLimites: () => { sentAt.length = 0; lastSend = 0; pending = null; } };
  if (!isPage) {
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    return;
  }

  const Native = window.WebSocket;
  if (typeof Native === 'function') {
    window.WebSocket = new Proxy(Native, {
      construct(target, args, newTarget) {
        const ws = Reflect.construct(target, args, newTarget);
        try {
          if (new URL(String(args[0]), location.href).host === location.host) attach(ws);
        } catch { }
        return ws;
      },
    });
  }

  // Respostas JSON do próprio site com cara de mercado (só leitura da cópia da resposta; o pedido não é mexido).
  const nativeFetch = window.fetch;
  if (typeof nativeFetch === 'function') {
    window.fetch = function (...args) {
      const p = nativeFetch.apply(this, args);
      try {
        const url = new URL(String(args[0]?.url ?? args[0]), location.href);
        if (url.host === location.host && !url.pathname.startsWith('/assets/') && MARKET_URL.test(url.pathname)) {
          p.then((res) => {
            if (!res.ok || !/json/i.test(res.headers.get('content-type') ?? '')) return;
            res.clone().json().then((j) => {
              if (Object.keys(http).length < 20 || url.pathname in http) http[url.pathname] = { em: new Date().toISOString(), dados: sanitize(j) };
            }).catch(() => { });
          }).catch(() => { });
        }
      } catch { }
      return p;
    };
  }

  window.__deckAssist = api;
})();
