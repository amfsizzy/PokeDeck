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
  // Só no jogo (pokeidle.io e subdomínios; o C# troca a marca TESTE por deck.test só no autoteste): em qualquer outro site o script não faz nada.
  if (isPage && !(/^(.+\.)?pokeidle\.io$/.test(location.hostname)/*TESTE*/)) return;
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
      if (k.length > 40 || k === '__proto__' || SECRET_KEY.test(k)) continue;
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
  const tipos = Object.create(null); // tipo da mensagem → quantas vieram (só o nome e a conta: ajuda a achar o que o jogo manda)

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

  // =====================================================================================================================
  // LEITURA AMPLA (SÓ ESCUTA): tudo o que a página recebe do jogo, por assunto ("balde"), sem enviar nada. Cada tipo de mensagem é
  // classificado pelo cabeçalho `t` ANTES de qualquer JSON.parse. Cada balde guarda só as últimas N mensagens (anel), com teto de
  // bytes por balde e no total; a batalha vira CONTADORES em vez de pacotes guardados. Chat, amigos, bloqueios e autenticação nunca
  // chegam aqui (DISCARD_T), nem pelo nome nem pela contagem. Para somar um assunto novo: uma linha em TIPO_BALDE (ou uma regra em baldeDe).
  // =====================================================================================================================
  const ESQUEMA_LEITURA = 1;
  // O interruptor só desliga a leitura ampla (o assistente continua): o deck põe `window.__deckAmpla = false` antes deste script.
  let ampla = !(isPage && window.__deckAmpla === false);
  // LISTA PERMITIDA (inversa do que era): só os tipos PROVADOS (TIPO_BALDE e mercado) entram com conteúdo, cada um no seu balde.
  // Tipo desconhecido guarda SÓ contagem, tamanho e horários (balde `desconhecido`, sem anel). Tipo com cara de social ou de
  // autenticação nem nome nem contagem: a lista abaixo é ampla de propósito (errar para descartar demais é o lado seguro).
  const SOCIAL_T = /chat|amig|friend|bloq|block|\.dm\.|conversa|social|msg|mensag|message|whisper|sussurr|convite|comunidade|guild|clan|comercio\.(conversa|ler|enviar)|logout|vincul|twitch|kick|discord|canal|channel|global|correio|inbox|mural|notif|party|grupo|sala|fala|shout|denun|mute|report/i;
  const SOCIAL_T2 = /(^|[^a-zA-Z])(pm|dm)($|[^a-z])/; // pm/dm como palavra inteira (não casa "pvpMensal")
  // Descartado pelo cabeçalho: social, mais tudo o que a chave de segredo já barra (token, sessão, login, e-mail, auth...).
  const DISCARD_T = { test: (t) => SOCIAL_T.test(t) || SOCIAL_T2.test(t) || SECRET_KEY.test(t) };
  // Nomes de tipo que quebrariam um objeto comum (nunca viram chave).
  const TIPO_PERIGO = /^(__proto__|__defineGetter__|__defineSetter__|__lookupGetter__|__lookupSetter__|constructor|prototype|valueOf|toString|toLocaleString|hasOwnProperty|isPrototypeOf|propertyIsEnumerable)$/;
  // Chave social (texto livre de alguém): a chave inteira é descartada, em qualquer nível.
  const SOCIAL_KEY = /chat|amig|friend|bloq|block|conversa|social|\bdm\b|mensag|msg|convite|text|texto|message|whisper|sussurr|fala|shout|sala/i;
  // LISTA PERMITIDA DE TEXTO (a regra da dona: nome de outro jogador e texto de conversa NUNCA chegam ao disco). Em vez de barrar palavras,
  // só se guarda texto em chave PROVADA (docs/SIMULADOR-AMOSTRAS.md), dentro de objeto provado, no balde que a admite; qualquer outro texto
  // vira [jogador]. Número e booleano de chave não provada ficam. A chave é normalizada antes (minúsculas, sem acento, sem _ - . nem espaço).
  const nk = (k) => String(k).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[\s_.\-]/g, '');
  // Chave (normalizada) que guarda ou lista pessoas: tudo o que há abaixo dela é mascarado (texto vira [jogador], nome de chave vira kN).
  const PERSON_NORM = /nick|apelido|alcunha|jogador|player|particip|membro|member|inscrit|vencedor|perdedor|winner|loser|ocupante|morador|^alvo|^inimigo|enemy|^adv|rival|oponente|opponent|equipe|team|grupo|group|aliado|ally|personagem|character|parceiro|partner|ultimovisto|lastseen|usuario|user|owner|dono|autor|author|vendedor|seller|comprador|buyer|remetente|destinatario|lider|leader|treinador|trainer|^host|criador|creator|convidado|guest|guild|clan|friend|^de$|^para$|^from$|^to$|^tag$|^u$|^n$|^nm$|^lista$|^top$/;
  // Objetos provados (por balde) cujos filhos diretos podem ter nome de pokémon, espécie, item ou golpe. O balde decide.
  const CONT_BASE = ['pokemon', 'pokemons', 'selvagem', 'selvagens', 'spawn', 'especie', 'species', 'golpe', 'move', 'moves'];
  const CONT = Object.assign(Object.create(null), {
    estado: new Set([...CONT_BASE, 'ficha', 'fichas', 'item', 'itens', 'items', 'drops']),
    batalha: new Set([...CONT_BASE, 'ev', 'drops', 'item', 'itens', 'items']),
    drops: new Set([...CONT_BASE, 'drops', 'item', 'itens', 'items']),
    pvp: new Set(['pokemon', 'pokemons']),
    outros: new Set(['pokemon', 'pokemons']),
  });
  const NOME_KEYS = new Set(['nome', 'name', 'species', 'especie', 'item', 'itemname', 'itemnome', 'golpe', 'move']); // só dentro de objeto provado
  const SLUG_KEYS = new Set(['huntslug', 'slug', 'hunt', 'cacada', 'caca', 'area', 'regiao', 'rota', 'mapa', 'map', 'local']); // só estado, batalha e drops
  const ENUM_CURTO = new Set(['quality', 'potencia', 'raridade', 'rarity', 'tier']); // dentro de objeto provado, só estado
  const ENUM_VAL = Object.assign(Object.create(null), { k: new Set(['spawn', 'ataque', 'morte', 'outro']), por: new Set(['jogador', 'selvagem']), quem: new Set(['jogador', 'selvagem']) });
  const EVENTOS_OK = new Set(['spawn', 'ataque', 'morte']); // eventos de batalha provados; o resto só soma em "outros"
  const ELEMENTOS = new Set(['NORMAL', 'FIRE', 'WATER', 'ELECTRIC', 'GRASS', 'ICE', 'FIGHTING', 'POISON', 'GROUND', 'FLYING', 'PSYCHIC', 'BUG', 'ROCK', 'GHOST', 'DRAGON', 'DARK', 'STEEL', 'FAIRY']);
  const NOME_VAL = /^[\p{L}\p{N}][\p{L}\p{N} .'+\-]{0,39}$/u;
  const SLUG_VAL = /^[a-z0-9][a-z0-9_\-]{0,39}$/;
  const SEM_TEXTO = (b) => b === 'estado' || b === 'batalha' || b === 'drops';
  // Tabela única: tipo da mensagem → balde. Só o que foi PROVADO na coleta real (docs/SIMULADOR-AMOSTRAS.md); o resto cai nas regras de baldeDe.
  const TIPO_BALDE = Object.assign(Object.create(null), {
    welcome: 'estado', estado: 'estado', batalha: 'batalha', pvp: 'pvp', pong: 'outros', vivo: 'outros', 'shiny.captura': 'outros',
    ginasio: 'outros', campeonato: 'outros', showdown: 'outros', 'casas.lista': 'outros', raid: 'outros', raidFichas: 'outros', torre: 'outros',
    pvpTabela: 'pvp', pvpMensal: 'pvp', ranking: 'outros', perfil: 'outros',
  });
  // Só contagem e tamanho (sem guardar a mensagem): vazias, gigantes que o instantâneo já cobre, ou com listas de pessoas.
  const SO_CONTAR = new Set(['welcome', 'pong', 'vivo', 'ranking', 'perfil', 'pvpTabela', 'pvpMensal']);
  const BALDES = { // N mensagens no anel e teto de bytes (texto JSON) por balde
    estado: { ring: 2, cap: 96 * 1024 }, batalha: { ring: 4, cap: 24 * 1024 }, drops: { ring: 20, cap: 32 * 1024 },
    pvp: { ring: 3, cap: 48 * 1024 }, mercado: { ring: 0, cap: 0 }, outros: { ring: 5, cap: 32 * 1024 }, desconhecido: { ring: 0, cap: 0 },
  };
  const TOTAL_CAP = 220 * 1024; // soma de todos os baldes
  const ITEM_CAP = 24 * 1024; // uma mensagem maior que isto vira só "cortado" com o tamanho
  const PARSE_MAX = 600 * 1024; // acima disto nem lê (só conta)
  const MAX_TIPOS = 120; // teto de tipos no campo antigo tiposDeMensagem
  const BATALHA_PARSE_MAX = 32 * 1024; // batalha acima disto: só conta os bytes, não faz parse
  const novoDesc = () => ({ n: 0, bytes: 0, max: 0, primeira: null, ultima: null });
  const L = { baldes: {}, tipos: Object.create(null), desc: novoDesc(), batalha: null, amostraBatalha: 0, trecho: null, trechos: [] };
  const BATALHA_AMOSTRA_MS = 10000; // o balde batalha guarda uma amostra a cada tanto (os contadores contam todos os pacotes)
  const MAX_CHAVES = 60; // chaves por objeto na leitura ampla
  const PARSE_GRANDE = ITEM_CAP * 8; // acima disto, só estado/welcome são lidos
  const cont = () => ({ abates: 0, xpGanho: 0, xpTreinador: 0, xpPokemon: 0, ouroGanho: 0, danoJogador: 0, golpesJogador: 0, ataquesOutros: 0,
    spawns: 0, nivelMin: null, nivelMax: null, nivelSoma: 0, vidaMaxSoma: 0, vidaMaxMax: 0, dropsVistos: 0, ultimoAbate: 0, entreAbates: { n: 0, somaMs: 0, minMs: null, maxMs: null }, eventos: Object.create(null) });
  L.batalha = cont();
  for (const b of Object.keys(BALDES)) L.baldes[b] = { n: 0, bytes: 0, itens: [], bytesGuardados: 0 };

  // Só estes tipos (os PROVADOS) têm o NOME gravado e o conteúdo lido; qualquer outro nome de tipo nunca vai ao disco (só soma em "desconhecido").
  const TIPOS_CONHECIDOS = new Set(Object.keys(TIPO_BALDE));
  function baldeDe(t) {
    if (t in TIPO_BALDE) return TIPO_BALDE[t];
    if (MARKET_T.test(t)) return 'mercado';
    return 'desconhecido';
  }

  // VOCABULARIO DO JOGO (so nomes): texto em chave provada de pokemon/especie/item/golpe/cacada so e guardado se o valor existir aqui; fora disto vira
  // [jogador]. Fonte: lista embutida (scripts/gerar-vocabulario.cjs, a mesma que o Assistente.cs le) MAIS o catalogo que o proprio welcome do jogo manda
  // (hunts, itensNossos), montado em memoria na sessao. Nunca se grava valor que nao esteja no vocabulario.
  // VOCAB:BEGIN
const VOCAB_TXT = "n\t10.000 Carat Emerald\nn\tAbomasnow\nn\tAbra\nn\tAbsol\nn\tAbsolute Zero\nn\tAbsorb\nn\tAccelerock\nn\tAccelgor\nn\tAcid\nn\tAcid Armor\nn\tAcid Rain\nn\tAcid Spray\nn\tAcrobatics\nn\tAegislash\nn\tAegislash Blade\nn\tAerial Ace\nn\tAeroblast\nn\tAerodactyl\nn\tAggron\nn\tAgility\nn\tAipom\nn\tAir Cutter\nn\tAir Slash\nn\tAir Tank\nn\tAlakazam\nn\tAlcremie\nn\tAlloy Breaker\nn\tAlloy Spark\nn\tAlloy Surge\nn\tAlluring Voice\nn\tAlolan Diglett\nn\tAlolan Dugtrio\nn\tAlolan Exeggutor\nn\tAlolan Geodude\nn\tAlolan Golem\nn\tAlolan Graveler\nn\tAlolan Grimer\nn\tAlolan Marowak\nn\tAlolan Meowth\nn\tAlolan Muk\nn\tAlolan Ninetales\nn\tAlolan Persian\nn\tAlolan Raichu\nn\tAlolan Raticate\nn\tAlolan Rattata\nn\tAlolan Sandshrew\nn\tAlolan Sandslash\nn\tAlolan Vulpix\nn\tAlomomola\nn\tAltaria\nn\tAmaura\nn\tAmbipom\nn\tAmoonguss\nn\tAmpharos\nn\tAnchor Shot\nn\tAncient Absorb\nn\tAncient Dragonair\nn\tAncient Dragonite\nn\tAncient Fury\nn\tAncient Granbull\nn\tAncient Hypno\nn\tAncient Marowak\nn\tAncient Meganium\nn\tAncient Pinsir\nn\tAncient Power\nn\tAncient Pupitar\nn\tAncient Stone\nn\tAncient Xatu\nn\tAnnihilape\nn\tAnorith\nn\tAoE TM Disk\nn\tAoE TM Disk Piece\nn\tApple Acid\nn\tAppletun\nn\tApplin\nn\tAqua Crash\nn\tAqua Cutter\nn\tAqua Jet\nn\tAqua Ring\nn\tAqua Step\nn\tAqua Stone\nn\tAqua Tail\nn\tAraquanid\nn\tArbok\nn\tArboliva\nn\tArcanine\nn\tArceus\nn\tArchaludon\nn\tArchen\nn\tArcheops\nn\tArctibax\nn\tArctovish\nn\tArctozolt\nn\tAriados\nn\tArm Thrust\nn\tArmadillo Claw\nn\tArmaldo\nn\tArmarouge\nn\tArmor Cannon\nn\tArmor Fossil\nn\tAroma Stone\nn\tAromatisse\nn\tAron\nn\tArrokuda\nn\tArticuno\nn\tAssurance\nn\tAstonish\nn\tAstral Barrage\nn\tAstral Burst\nn\tAttack Order\nn\tAttract\nn\tAudino\nn\tAura Burst\nn\tAura Sphere\nn\tAura Wheel\nn\tAurora Beam\nn\tAurorus\nn\tAvalanche\nn\tAvalugg\nn\tAxe Kick\nn\tAxew\nn\tAzelf\nn\tAzumarill\nn\tAzure Shard\nn\tAzurill\nn\tBaddy Bad\nn\tBag of Pollen\nn\tBagon\nn\tBaltoy\nn\tBand Aid\nn\tBanette\nn\tBanshee Misdreavus\nn\tBanshee Mismagius\nn\tBarb Barrage\nn\tBarbaracle\nn\tBarboach\nn\tBarrage\nn\tBarraskewda\nn\tBasculegion\nn\tBasculegion Female\nn\tBasculin\nn\tBastiodon\nn\tBat Wing\nn\tBaxcalibur\nn\tBayleef\nn\tBeak Blast\nn\tBear Arm\nn\tBear Paw\nn\tBeartic\nn\tBeat Up\nn\tBeautifly\nn\tBeautiful Scales\nn\tBee Sting\nn\tBee Swarm\nn\tBeedrill\nn\tBeheeyem\nn\tBehemoth Bash\nn\tBelch\nn\tBeldum\nn\tBellibolt\nn\tBellossom\nn\tBellsprout\nn\tBelt of Champion\nn\tBergmite\nn\tBewear\nn\tBibarel\nn\tBicicleta Comum\nn\tBicicleta Incomum\nn\tBicicleta Lendaria\nn\tBicicleta Mitica\nn\tBicicleta Rara\nn\tBide\nn\tBidoof\nn\tBig Bug Gosme\nn\tBig Crystal\nn\tBig Enchanted Gem\nn\tBig Poison Bottle\nn\tBig Screw\nn\tBig Stone\nn\tBinacle\nn\tBind\nn\tBird Beak\nn\tBisharp\nn\tBite\nn\tBitten Apple\nn\tBitter Blade\nn\tBitter Malice\nn\tBlacephalon\nn\tBlack Hull\nn\tBlack Kyurem\nn\tBlackfyre Stone\nn\tBlast Burn\nn\tBlastoise\nn\tBlaze Kick\nn\tBlaze Topknot\nn\tBlaziken\nn\tBlazing Charge\nn\tBlazing Stone\nn\tBlazing Torque\nn\tBleakwind Storm\nn\tBlipbug\nn\tBlissey\nn\tBlitzle\nn\tBlizzard\nn\tBlood Moon\nn\tBloodmoon Ursaluna\nn\tBloody Wing\nn\tBloomburst\nn\tBlue Ball\nn\tBlue Fish Fin\nn\tBlue Vines\nn\tBody Press\nn\tBody Slam\nn\tBoldore\nn\tBolt Beak\nn\tBolt Strike\nn\tBoltund\nn\tBombirdier\nn\tBone\nn\tBone Club\nn\tBone Rush\nn\tBone Shield\nn\tBone club\nn\tBonemerang\nn\tBonsly\nn\tBoomburst\nn\tBottles of Poison\nn\tBouffalant\nn\tBoulder Rush\nn\tBounce\nn\tBouncy Bubble\nn\tBounsweet\nn\tBraixen\nn\tBramble Crush\nn\tBrambleghast\nn\tBramblin\nn\tBranch Poke\nn\tBranch of Stone\nn\tBrave Aerodactyl\nn\tBrave Alakazam\nn\tBrave Arcanine\nn\tBrave Bird\nn\tBrave Blastoise\nn\tBrave Charizard\nn\tBrave Clefable\nn\tBrave Mantine\nn\tBrave Nidoking\nn\tBrave Nidoqueen\nn\tBrave Noctowl\nn\tBrave Steelix\nn\tBrave Tyranitar\nn\tBrave Venusaur\nn\tBraviary\nn\tBreaking Swipe\nn\tBreloom\nn\tBrick Break\nn\tBrine\nn\tBrine Cut\nn\tBrionne\nn\tBronze Boss Token\nn\tBronzong\nn\tBronzor\nn\tBrush\nn\tBrutal Swing\nn\tBrute Bonnet\nn\tBrute Rhydon\nn\tBruxish\nn\tBubble\nn\tBubble Beam\nn\tBubbles\nn\tBucket of Honey\nn\tBudew\nn\tBug Antenna\nn\tBug Bite\nn\tBug Buzz\nn\tBug Gosme\nn\tBug Impact\nn\tBug Venom\nn\tBug-Type TM Disk\nn\tBuizel\nn\tBulb\nn\tBulbasaur\nn\tBulk Up\nn\tBull Tail\nn\tBulldoze\nn\tBullet Punch\nn\tBullet Seed\nn\tBuneary\nn\tBunnelby\nn\tBurmy\nn\tBurn Up\nn\tBurning Jealousy\nn\tButterfly Wing\nn\tButterfree\nn\tBuzzwole\nn\tBuzzy Buzz\nn\tCacnea\nn\tCacturne\nn\tCactus Head\nn\tCaixa Cofundador\nn\tCaixa Fundador\nn\tCalm Mind\nn\tCalyrex\nn\tCalyrex Ice Rider\nn\tCalyrex Shadow Rider\nn\tCamerupt\nn\tCapsakid\nn\tCaptivate\nn\tCarbink\nn\tCarkol\nn\tCarnivine\nn\tCarracosta\nn\tCarvanha\nn\tCasa Comum\nn\tCasa Incomum\nn\tCasa Lendaria\nn\tCasa Mitica\nn\tCasa Rara\nn\tCascoon\nn\tCassino\nn\tCastform\nn\tCastform Fire\nn\tCastform Rainy\nn\tCastform Snowy\nn\tCastform Sunny\nn\tCaterpie\nn\tCaustic Slam\nn\tCelebi\nn\tCelesteela\nn\tCentiskorch\nn\tCerise Shard\nn\tCerulean\nn\tCeruledge\nn\tCetitan\nn\tCetoddle\nn\tChampion Stone\nn\tChandelure\nn\tChansey\nn\tChansey Egg\nn\tCharcadet\nn\tCharge\nn\tCharge Beam\nn\tCharged Raichu\nn\tCharizard\nn\tCharjabug\nn\tCharm\nn\tCharm Strike\nn\tCharmander\nn\tCharmeleon\nn\tChatot\nn\tChatter\nn\tCherrim\nn\tCherubi\nn\tChesnaught\nn\tChespin\nn\tChewtle\nn\tChi-Yu\nn\tChicken Feet\nn\tChien-Pao\nn\tChikorita\nn\tChilling Water\nn\tChimchar\nn\tChimecho\nn\tChinchou\nn\tChingling\nn\tChip Away\nn\tChitin Crusher\nn\tChitin Ray\nn\tChloroblast\nn\tChrome Beam\nn\tCinccino\nn\tCinder Barrage\nn\tCinder Tap\nn\tCinderace\nn\tCircle Throw\nn\tClamp\nn\tClamperl\nn\tClauncher\nn\tClawitzer\nn\tClaydol\nn\tClear Smog\nn\tClefable\nn\tClefairy\nn\tCleffa\nn\tClobbopus\nn\tClodsire\nn\tClose Combat\nn\tCloyster\nn\tCoalossal\nn\tCobalion\nn\tCocoon Stone\nn\tCofagrigus\nn\tCollision Course\nn\tColored Feather\nn\tComb\nn\tCombat Torque\nn\tCombee\nn\tCombusken\nn\tComet Punch\nn\tComeuppance\nn\tComfey\nn\tCompressed Fire\nn\tCompressed Ghost Essence\nn\tCompressed Steel\nn\tCompressed Straw\nn\tConfide\nn\tConfuse Ray\nn\tConfusion\nn\tConkeldurr\nn\tCopperajah\nn\tCore Enforcer\nn\tCorphish\nn\tCorrupted Ice Orb\nn\tCorrupted Pot of Moss Bug\nn\tCorrupted Scizor Claw\nn\tCorsola\nn\tCorviknight\nn\tCorvisquire\nn\tCosmoem\nn\tCosmog\nn\tCottonee\nn\tCounter\nn\tCovet\nn\tCow Tail\nn\tCrab Claw\nn\tCrabhammer\nn\tCrabominable\nn\tCrabrawler\nn\tCradily\nn\tCramorant\nn\tCranidos\nn\tCrawdaunt\nn\tCreepy Lick\nn\tCresselia\nn\tCroagunk\nn\tCrobat\nn\tCrocalor\nn\tCroconaw\nn\tCross Chop\nn\tCross Poison\nn\tCrossing Fissure\nn\tCrumbling Rain\nn\tCrunch\nn\tCrush Claw\nn\tCrush Grip\nn\tCrusher Stomp\nn\tCrustle\nn\tCryogonal\nn\tCrystal Cube\nn\tCrystal Spray\nn\tCrystal Stone\nn\tCrystal Tail\nn\tCubchoo\nn\tCubone\nn\tCufant\nn\tCure Flower\nn\tCurse\nn\tCursola\nn\tCut\nn\tCutiefly\nn\tCyan Nightmare Gem\nn\tCyclizar\nn\tCyclone Burst\nn\tCyclonic Tide\nn\tCyndaquil\nn\tDachsbun\nn\tDark Accurate\nn\tDark Beak\nn\tDark Crobat\nn\tDark Ear\nn\tDark Gem\nn\tDark Impact\nn\tDark Pulse\nn\tDark-Type TM Disk\nn\tDarkest Lariat\nn\tDarkness Stone\nn\tDarkrai\nn\tDarmanitan\nn\tDarmanitan Zen\nn\tDartrix\nn\tDarumaka\nn\tDazzling Gleam\nn\tDecidueye\nn\tDedenne\nn\tDeep Stone\nn\tDeerling\nn\tDefense Curl\nn\tDeino\nn\tDelcatty\nn\tDelibird\nn\tDelphox\nn\tDeoxys\nn\tDeoxys Attack\nn\tDeoxys Defense\nn\tDeoxys Speed\nn\tDetect\nn\tDewgong\nn\tDewott\nn\tDewpider\nn\tDhelmise\nn\tDialga\nn\tDialga Origin\nn\tDiamond Storm\nn\tDiancie\nn\tDig\nn\tDiggersby\nn\tDiglett\nn\tDipplin\nn\tDire Claw\nn\tDisarming Voice\nn\tDischarge\nn\tDitto\nn\tDive\nn\tDiving Mask\nn\tDodo Cube\nn\tDodrio\nn\tDodrio Feather\nn\tDoduo\nn\tDog Ear\nn\tDolliv\nn\tDome Fossil\nn\tDondozo\nn\tDonphan\nn\tDoom Desire\nn\tDottler\nn\tDoublade\nn\tDouble Hit\nn\tDouble Iron Bash\nn\tDouble Kick\nn\tDouble Shock\nn\tDouble Slap\nn\tDouble-Edge\nn\tDoubleslap\nn\tDraco Deluge\nn\tDraco Meteor\nn\tDraco Slime\nn\tDraconic Soul\nn\tDracovish\nn\tDracozolt\nn\tDragalge\nn\tDragapult\nn\tDragon Ascent\nn\tDragon Breath\nn\tDragon Claw\nn\tDragon Darts\nn\tDragon Flight\nn\tDragon Hammer\nn\tDragon Mist\nn\tDragon Pulse\nn\tDragon Rush\nn\tDragon Scale\nn\tDragon Scale Collection\nn\tDragon Smash\nn\tDragon Strike\nn\tDragon Tail\nn\tDragon Tooth\nn\tDragon-Type TM Disk\nn\tDragonair\nn\tDragonite\nn\tDrain Punch\nn\tDraining Kiss\nn\tDrakloak\nn\tDrampa\nn\tDrapion\nn\tDratini\nn\tDream Eater\nn\tDrednaw\nn\tDreepy\nn\tDrifblim\nn\tDrifloon\nn\tDrilbur\nn\tDrill Peck\nn\tDrill Run\nn\tDrizzile\nn\tDrought\nn\tDrowzee\nn\tDruddigon\nn\tDrum Beating\nn\tDual Chop\nn\tDual Wingbeat\nn\tDubwool\nn\tDucklett\nn\tDudunsparce\nn\tDugtrio\nn\tDunsparce\nn\tDuosion\nn\tDuraludon\nn\tDurant\nn\tDusclops\nn\tDusk Needle\nn\tDusknoir\nn\tDuskull\nn\tDustox\nn\tDwebble\nn\tDynamic Punch\nn\tEarth Ball\nn\tEarth Power\nn\tEarth Stone\nn\tEarthquake\nn\tEarthshock\nn\tEchoed Voice\nn\tEelektrik\nn\tEelektross\nn\tEerie Spell\nn\tEevee\nn\tEevee Bag\nn\tEgg Bomb\nn\tEgg Rain\nn\tEggshell\nn\tEiscue\nn\tEkans\nn\tEldegoss\nn\tElectabuzz\nn\tElectirizer\nn\tElectivire\nn\tElectric Box\nn\tElectric Rat Tail\nn\tElectric Storm\nn\tElectric Tail\nn\tElectric-Type TM Disk\nn\tElectrify\nn\tElectrike\nn\tElectro Ball\nn\tElectro Drift\nn\tElectro Shot\nn\tElectrode\nn\tElectroweb\nn\tElekid\nn\tElemental Hands\nn\tElephant Foot\nn\tElgyem\nn\tEmber\nn\tEmboar\nn\tEmolga\nn\tEmpoleon\nn\tEnamorus\nn\tEnamorus Therian\nn\tEnchanted Gem\nn\tEndeavor\nn\tEndless Hollow\nn\tEnergy Ball\nn\tEnigma Stone\nn\tEnigmatic Girafarig\nn\tEnraged Typhlosion\nn\tEntei\nn\tEruption\nn\tEscape Rope\nn\tEscavalier\nn\tEspathra\nn\tEspeon\nn\tEspeon Bag\nn\tEsper Wing\nn\tEspurr\nn\tEssence of Fire\nn\tEternal Dragon\nn\tEternatus\nn\tEvil Cloyster\nn\tExcadrill\nn\tExeggcute\nn\tExeggutor\nn\tExpanding Force\nn\tExploud\nn\tExtrasensory\nn\tExtreme Speed\nn\tFacade\nn\tFae Hammer\nn\tFae Strike\nn\tFairy Wind\nn\tFairy-Type TM Disk\nn\tFake Out\nn\tFake Tears\nn\tFalinks\nn\tFalling Rocks\nn\tFalse Surrender\nn\tFalse Swipe\nn\tFan Rotom\nn\tFarfetch'D\nn\tFarfetch'd Stick\nn\tFarfetchd\nn\tFarfetchd Stick\nn\tFarigiraf\nn\tFearow\nn\tFeather\nn\tFeather Dance\nn\tFeather Stone\nn\tFeebas\nn\tFeint\nn\tFeint Attack\nn\tFell Stinger\nn\tFemale Ear\nn\tFennekin\nn\tFeraligatr\nn\tFerroseed\nn\tFerrothorn\nn\tFezandipiti\nn\tFicha PvP\nn\tFickle Beam\nn\tFidough\nn\tFiery Dance\nn\tFiery Wrath\nn\tFighting-Type TM Disk\nn\tFinal Gambit\nn\tFinizen\nn\tFinneon\nn\tFins\nn\tFire Ball\nn\tFire Blast\nn\tFire Ear\nn\tFire Fang\nn\tFire Horse Foot\nn\tFire Lash\nn\tFire Pledge\nn\tFire Punch\nn\tFire Spin\nn\tFire Stone\nn\tFire Tail\nn\tFire-Type TM Disk\nn\tFirst Impression\nn\tFish Fin\nn\tFishious Rend\nn\tFissure\nn\tFlaaffy\nn\tFlabebe\nn\tFlail\nn\tFlame Burst\nn\tFlame Charge\nn\tFlame Wheel\nn\tFlamethrower\nn\tFlamigo\nn\tFlapple\nn\tFlare Blitz\nn\tFlare Jab\nn\tFlareon\nn\tFlareon Bag\nn\tFlareon Cream\nn\tFlash\nn\tFlash Cannon\nn\tFletchinder\nn\tFletchling\nn\tFleur Cannon\nn\tFling\nn\tFlip Turn\nn\tFlittle\nn\tFloaty Fall\nn\tFloatzel\nn\tFloette\nn\tFlora Burst\nn\tFloragato\nn\tFlorges\nn\tFlower Stone\nn\tFlower Trick\nn\tFlutter Mane\nn\tFly\nn\tFlygon\nn\tFlying-Type TM Disk\nn\tFocus Blast\nn\tFocus Energy\nn\tFocus Punch\nn\tFomantis\nn\tFoongus\nn\tForce Palm\nn\tForretress\nn\tFoul Play\nn\tFox Tail\nn\tFragmento de Bicicleta\nn\tFragmento de Chave\nn\tFragmento de MEGA Shiny Stone\nn\tFragmento de MEGA Stone\nn\tFragmento de Ovo Shiny\nn\tFragmento de Shiny Stone\nn\tFraxure\nn\tFreeze Shock\nn\tFreeze-Dry\nn\tFreezing Aurorus\nn\tFreezing Dewgong\nn\tFreezing Glare\nn\tFreezy Frost\nn\tFrenzy Plant\nn\tFrigibax\nn\tFrillish\nn\tFroakie\nn\tFrogadier\nn\tFroslass\nn\tFrosmoth\nn\tFrost Breath\nn\tFrost Power\nn\tFrost Rotom\nn\tFrost Tornado\nn\tFuecoco\nn\tFur\nn\tFurfrou\nn\tFurious Ampharos\nn\tFurious Gyarados\nn\tFurious Legs\nn\tFurious Magmar\nn\tFurious Pidgeot\nn\tFurious Sandslash\nn\tFurious Scizor\nn\tFurious Scyther\nn\tFurious Skarmory\nn\tFurious Whimsicott\nn\tFurious Wigglytuff\nn\tFurret\nn\tFury Attack\nn\tFury Cutter\nn\tFury Swipes\nn\tFusion Bolt\nn\tFuture Orb\nn\tFuture Sight\nn\tGabite\nn\tGaia Tentacles\nn\tGalarian Articuno\nn\tGalarian Corsola\nn\tGalarian Darmanitan\nn\tGalarian Darmanitan Zen\nn\tGalarian Darumaka\nn\tGalarian Farfetch'd\nn\tGalarian Linoone\nn\tGalarian Meowth\nn\tGalarian Moltres\nn\tGalarian Mr. Mime\nn\tGalarian Ponyta\nn\tGalarian Rapidash\nn\tGalarian Slowbro\nn\tGalarian Slowking\nn\tGalarian Slowpoke\nn\tGalarian Stunfisk\nn\tGalarian Weezing\nn\tGalarian Yamask\nn\tGalarian Zapdos\nn\tGalarian Zigzagoon\nn\tGallade\nn\tGalvantula\nn\tGarbodor\nn\tGarchomp\nn\tGardestrike Backpack\nn\tGardevoir\nn\tGarganacl\nn\tGastly\nn\tGastrodon\nn\tGear Grind\nn\tGem Star\nn\tGem Storm\nn\tGenesect\nn\tGengar\nn\tGeo Pulse\nn\tGeode Blast\nn\tGeodude\nn\tGholdengo\nn\tGhost Essence\nn\tGhost-Type TM Disk\nn\tGiant Bat Wing\nn\tGiant Fin\nn\tGiant Piece of Fur\nn\tGiant Ruby\nn\tGible\nn\tGift Bag\nn\tGiga Drain\nn\tGiga Impact\nn\tGigalith\nn\tGigaton Hammer\nn\tGimmighoul\nn\tGirafarig\nn\tGiratina\nn\tGiratina Origin\nn\tGlaceon\nn\tGlaceon Bag\nn\tGlacial Lance\nn\tGlaciate\nn\tGlaive Rush\nn\tGlalie\nn\tGlameow\nn\tGlastrier\nn\tGligar\nn\tGligar Claw\nn\tGlimmer Crash\nn\tGlimmet\nn\tGlimmora\nn\tGliscor\nn\tGlitter Beam\nn\tGlitzy Glow\nn\tGloom\nn\tGloom Pulse\nn\tGoggles\nn\tGogoat\nn\tGolbat\nn\tGoldeen\nn\tGolduck\nn\tGolem\nn\tGolett\nn\tGolisopod\nn\tGolurk\nn\tGoodra\nn\tGoogles\nn\tGoomy\nn\tGorebyss\nn\tGosme\nn\tGossifleur\nn\tGothita\nn\tGothitelle\nn\tGothorita\nn\tGouging Fire\nn\tGourgeist\nn\tGrafaiai\nn\tGranbull\nn\tGrapploct\nn\tGrass Knot\nn\tGrass Pledge\nn\tGrass Whistle\nn\tGrass-Type TM Disk\nn\tGrassy Glide\nn\tGrav Apple\nn\tGrave Whisper\nn\tGraveler\nn\tGreat Ball\nn\tGreat Love\nn\tGreat Petal\nn\tGreat Potion\nn\tGreat Tusk\nn\tGreavard\nn\tGreedent\nn\tGreninja\nn\tGrim Rend\nn\tGrimer\nn\tGrimmsnarl\nn\tGrit Shot\nn\tGrookey\nn\tGrotle\nn\tGroudon\nn\tGround Collapse\nn\tGround-Type TM Disk\nn\tGrove Rampage\nn\tGrovyle\nn\tGrowl\nn\tGrowlithe\nn\tGrowth\nn\tGrubbin\nn\tGrumpig\nn\tGuard Split\nn\tGuillotine\nn\tGulpin\nn\tGumshoos\nn\tGunk Shot\nn\tGurdurr\nn\tGust\nn\tGuzzlord\nn\tGyarados\nn\tGyarados Tail\nn\tGyro Ball\nn\tHail\nn\tHakamo-o\nn\tHammer Arm\nn\tHappiny\nn\tHard Golem\nn\tHard Press\nn\tHarden\nn\tHariyama\nn\tHarlequin Shard\nn\tHatenna\nn\tHatterene\nn\tHattrem\nn\tHaunter\nn\tHawlucha\nn\tHaxorus\nn\tHead Charge\nn\tHead Smash\nn\tHeadbutt\nn\tHeadlong Rush\nn\tHeal Block\nn\tHeal Pulse\nn\tHealing Wish\nn\tHeart Pound\nn\tHeart Stamp\nn\tHeart Stone\nn\tHeat Crash\nn\tHeat Rotom\nn\tHeat Wave\nn\tHeatmor\nn\tHeatran\nn\tHeatzone\nn\tHeavy Metal\nn\tHeavy Piloswine\nn\tHeavy Slam\nn\tHelicopter Leaves\nn\tHeliolisk\nn\tHelioptile\nn\tHelix Fossil\nn\tHellfire Storm\nn\tHelping Hand\nn\tHeracross\nn\tHerdier\nn\tHex\nn\tHi Jump Kick\nn\tHidden Power\nn\tHigh Horsepower\nn\tHigh Jump Kick\nn\tHippopotas\nn\tHippowdon\nn\tHisuian Arcanine\nn\tHisuian Avalugg\nn\tHisuian Braviary\nn\tHisuian Decidueye\nn\tHisuian Electrode\nn\tHisuian Goodra\nn\tHisuian Growlithe\nn\tHisuian Lilligant\nn\tHisuian Qwilfish\nn\tHisuian Samurott\nn\tHisuian Sliggoo\nn\tHisuian Sneasel\nn\tHisuian Typhlosion\nn\tHisuian Voltorb\nn\tHisuian Zoroark\nn\tHisuian Zorua\nn\tHitmonchan\nn\tHitmonlee\nn\tHitmontop\nn\tHive Crush\nn\tHo-oh\nn\tHold Back\nn\tHollow Wind\nn\tHonchkrow\nn\tHone Claws\nn\tHonedge\nn\tHoopa\nn\tHoopa Unbound\nn\tHoothoot\nn\tHoppip\nn\tHorn\nn\tHorn Attack\nn\tHorn Burst\nn\tHorn Drill\nn\tHorn Leech\nn\tHorsea\nn\tHot Fur\nn\tHoundoom\nn\tHoundour\nn\tHoundstone\nn\tHowl\nn\tHuntail\nn\tHurricane\nn\tHydrapple\nn\tHydreigon\nn\tHydro Cannon\nn\tHydro Pump\nn\tHydro Steam\nn\tHyper Beam\nn\tHyper Drill\nn\tHyper Fang\nn\tHyper Potion\nn\tHyper Roar\nn\tHyper Voice\nn\tHyperspace Fury\nn\tHypno\nn\tHypnosis\nn\tIce Ball\nn\tIce Beam\nn\tIce Bra\nn\tIce Burn\nn\tIce Fang\nn\tIce Hammer\nn\tIce Orb\nn\tIce Punch\nn\tIce Shard\nn\tIce Shards\nn\tIce Spinner\nn\tIce Stone\nn\tIce Storm\nn\tIce Time\nn\tIce Wind\nn\tIce-Type TM Disk\nn\tIcicle Crash\nn\tIcicle Spear\nn\tIcy Wind\nn\tIgglybuff\nn\tIgnition Point\nn\tIllumise\nn\tImpidimp\nn\tIncinerate\nn\tIncineroar\nn\tIndeedee\nn\tInfernal Parade\nn\tInfernape\nn\tInferno\nn\tInfestation\nn\tInjection\nn\tInkay\nn\tInner Focus\nn\tInsect Claw\nn\tInsect Stone\nn\tInsect Tail\nn\tInstant Teleportation\nn\tInteleon\nn\tIon Cannon\nn\tIron Boulder\nn\tIron Bracelet\nn\tIron Bundle\nn\tIron Crown\nn\tIron Hands\nn\tIron Head\nn\tIron Jugulis\nn\tIron Leaves\nn\tIron Moth\nn\tIron Spiner\nn\tIron Tail\nn\tIron Thorns\nn\tIron Treads\nn\tIron Valiant\nn\tIronclad Crash\nn\tIronhard Backpack\nn\tIvy Cudgel\nn\tIvysaur\nn\tJangmo-o\nn\tJellicent\nn\tJet Punch\nn\tJigglypuff\nn\tJirachi\nn\tJolteon\nn\tJolteon Bag\nn\tJoltik\nn\tJudgment\nn\tJumpluff\nn\tJynx\nn\tKabuto\nn\tKabutops\nn\tKadabra\nn\tKakuna\nn\tKanga Ear\nn\tKangaskhan\nn\tKarate Chop\nn\tKarate Duck\nn\tKarrablast\nn\tKartana\nn\tKecleon\nn\tKeldeo\nn\tKeldeo Resolute\nn\tKermes Shard\nn\tKick Machine\nn\tKilowattrel\nn\tKinesis\nn\tKinetic Rush\nn\tKingambit\nn\tKingdra\nn\tKingler\nn\tKirlia\nn\tKlang\nn\tKlawf\nn\tKleavor\nn\tKlefki\nn\tKlink\nn\tKlinklang\nn\tKnock Off\nn\tKoffing\nn\tKomala\nn\tKommo-o\nn\tKoraidon\nn\tKowtow Cleave\nn\tKrabby\nn\tKricketot\nn\tKricketune\nn\tKrokorok\nn\tKrookodile\nn\tKubfu\nn\tKyogre\nn\tKyurem\nn\tLadybug Wing\nn\tLairon\nn\tLampent\nn\tLandorus\nn\tLandorus Therian\nn\tLanturn\nn\tLapras\nn\tLarvesta\nn\tLarvitar\nn\tLash Out\nn\tLast Resort\nn\tLast Respects\nn\tLatias\nn\tLatios\nn\tLava Plume\nn\tLeaf Blade\nn\tLeaf Guard\nn\tLeaf Stone\nn\tLeaf Storm\nn\tLeaf Tornado\nn\tLeafage\nn\tLeafeon\nn\tLeafeon Bag\nn\tLeap Strike\nn\tLeather\nn\tLeavanny\nn\tLeaves\nn\tLechonk\nn\tLedian\nn\tLedyba\nn\tLeech Life\nn\tLeech Seed\nn\tLick\nn\tLickilicky\nn\tLickitung\nn\tLiepard\nn\tLight of Ruin\nn\tLileep\nn\tLilligant\nn\tLillipup\nn\tLinearly Guided Hypnosis\nn\tLinoone\nn\tLiquidation\nn\tLitleo\nn\tLitten\nn\tLitwick\nn\tLizard Tail\nn\tLocksmith of Shell\nn\tLokix\nn\tLombre\nn\tLopunny\nn\tLotad\nn\tLoudred\nn\tLovely Kiss\nn\tLovely Topknot\nn\tLow Kick\nn\tLow Sweep\nn\tLucario\nn\tLuck Medallion\nn\tLudicolo\nn\tLugia\nn\tLumina Crash\nn\tLumineon\nn\tLunala\nn\tLunar Nova\nn\tLunatone\nn\tLunge\nn\tLurantis\nn\tLuvdisc\nn\tLuxio\nn\tLuxray\nn\tLycanroc\nn\tLycanroc Dusk\nn\tLycanroc Midnight\nn\tMabosstiff\nn\tMach Punch\nn\tMachamp\nn\tMachoke\nn\tMachop\nn\tMagby\nn\tMagcargo\nn\tMagearna\nn\tMagic Coat\nn\tMagical Leaf\nn\tMagical Torque\nn\tMagikarp\nn\tMagikarp Fin\nn\tMagma Foot\nn\tMagma Impact\nn\tMagma Magcargo\nn\tMagma Storm\nn\tMagmar\nn\tMagmarizer\nn\tMagmortar\nn\tMagnemite\nn\tMagnet\nn\tMagnet Bomb\nn\tMagnet Pull\nn\tMagnetic Cube\nn\tMagnetic Electabuzz\nn\tMagneton\nn\tMagnezone\nn\tMake It Rain\nn\tMakuhita\nn\tMalamar\nn\tMale Ear\nn\tMalefic Essence\nn\tMalicious Moonsault\nn\tMalignant Chain\nn\tMamaragan\nn\tMamoswine\nn\tManaphy\nn\tMandibuzz\nn\tManectric\nn\tMankey\nn\tMantine\nn\tMantyke\nn\tMaractus\nn\tMareanie\nn\tMareep\nn\tMarill\nn\tMarowak\nn\tMarshadow\nn\tMarshtomp\nn\tMartial Arts Scroll\nn\tMaschiff\nn\tMasquerain\nn\tMassive Hurricane\nn\tMassive Vines\nn\tMaster Ball\nn\tMatcha Gotcha\nn\tMaushold\nn\tMawile\nn\tMax Potion\nn\tMax Revive\nn\tMax Volt Paw\nn\tMean Look\nn\tMedicham\nn\tMedicine\nn\tMeditate\nn\tMeditite\nn\tMega Abomasnow\nn\tMega Absol\nn\tMega Absol Z\nn\tMega Abyss\nn\tMega Aerodactyl\nn\tMega Aggron\nn\tMega Alakazam\nn\tMega Altaria\nn\tMega Ampharos\nn\tMega Audino\nn\tMega Banette\nn\tMega Barbaracle\nn\tMega Baxcalibur\nn\tMega Beedrill\nn\tMega Blastoise\nn\tMega Blaziken\nn\tMega Bloom\nn\tMega Camerupt\nn\tMega Cataclysm\nn\tMega Chandelure\nn\tMega Charizard X\nn\tMega Charizard Y\nn\tMega Chesnaught\nn\tMega Chimecho\nn\tMega Clefable\nn\tMega Crabominable\nn\tMega Darkrai\nn\tMega Delphox\nn\tMega Diancie\nn\tMega Dragalge\nn\tMega Dragonite\nn\tMega Drain\nn\tMega Drampa\nn\tMega Eclipse\nn\tMega Eelektross\nn\tMega Emboar\nn\tMega Excadrill\nn\tMega Falinks\nn\tMega Feraligatr\nn\tMega Floette\nn\tMega Forge\nn\tMega Froslass\nn\tMega Gallade\nn\tMega Garchomp\nn\tMega Garchomp Z\nn\tMega Gardevoir\nn\tMega Gengar\nn\tMega Glalie\nn\tMega Glimmora\nn\tMega Golisopod\nn\tMega Golurk\nn\tMega Greninja\nn\tMega Gyarados\nn\tMega Hawlucha\nn\tMega Heatran\nn\tMega Heracross\nn\tMega Houndoom\nn\tMega Kangaskhan\nn\tMega Kick\nn\tMega Landslide\nn\tMega Latias\nn\tMega Latios\nn\tMega Lopunny\nn\tMega Lucario\nn\tMega Lucario Z\nn\tMega Maelstrom\nn\tMega Magearna\nn\tMega Malamar\nn\tMega Manectric\nn\tMega Mawile\nn\tMega Medicham\nn\tMega Meganium\nn\tMega Meowstic\nn\tMega Metagross\nn\tMega Mewtwo X\nn\tMega Mewtwo Y\nn\tMega Mindbreak\nn\tMega Onslaught\nn\tMega Permafrost\nn\tMega Pidgeot\nn\tMega Pinsir\nn\tMega Punch\nn\tMega Pyroar\nn\tMega Radiance\nn\tMega Raichu X\nn\tMega Raichu Y\nn\tMega Rayquaza\nn\tMega Sableye\nn\tMega Salamence\nn\tMega Sceptile\nn\tMega Scizor\nn\tMega Scolipede\nn\tMega Scovillain\nn\tMega Scrafty\nn\tMega Sharpedo\nn\tMega Skarmory\nn\tMega Slowbro\nn\tMega Staraptor\nn\tMega Starmie\nn\tMega Steelix\nn\tMega Swampert\nn\tMega Swarm\nn\tMega Tatsugiri\nn\tMega Thunderstorm\nn\tMega Tyranitar\nn\tMega Venusaur\nn\tMega Victreebel\nn\tMega Zeraora\nn\tMega Zygarde\nn\tMegahorn\nn\tMeganium\nn\tMelmetal\nn\tMeloetta\nn\tMeloetta Pirouette\nn\tMeltan\nn\tMental Singularity\nn\tMeowscarada\nn\tMeowstic\nn\tMeowth\nn\tMesprit\nn\tMetagross\nn\tMetal Burst\nn\tMetal Claw\nn\tMetal Coat\nn\tMetal Hull\nn\tMetal Jaw\nn\tMetal Scraps\nn\tMetal Sound\nn\tMetal Stone\nn\tMetang\nn\tMetapod\nn\tMeteor Assault\nn\tMeteor Beam\nn\tMeteor Fists\nn\tMeteor Mash\nn\tMetronome\nn\tMew\nn\tMewtwo\nn\tMicrophone\nn\tMidnight Ravage\nn\tMienfoo\nn\tMienshao\nn\tMighty Cleave\nn\tMightyena\nn\tMilcery\nn\tMilch-Miltank\nn\tMilotic\nn\tMiltank\nn\tMime Jr.\nn\tMimic Clothes\nn\tMimikyu\nn\tMinccino\nn\tMind Blown\nn\tMind Crusher\nn\tMind Pulse\nn\tMind Slam\nn\tMind Strike\nn\tMind Tap\nn\tMini Wings\nn\tMinior\nn\tMinior Core\nn\tMinun\nn\tMiracle Eye\nn\tMiraidon\nn\tMirror Coat\nn\tMirror Move\nn\tMirror Shot\nn\tMisdreavus\nn\tMismagius\nn\tMiss Trace\nn\tMist Ball\nn\tMisty Explosion\nn\tMoltres\nn\tMonferno\nn\tMonkey Paw\nn\tMoon Stone\nn\tMoonblast\nn\tMoongeist Beam\nn\tMorelull\nn\tMorgrem\nn\tMorpeko\nn\tMortal Gas\nn\tMortal Spin\nn\tMothim\nn\tMountain Gale\nn\tMow Rotom\nn\tMr. Mime\nn\tMr. Rime\nn\tMud Bomb\nn\tMud Shot\nn\tMud Sport\nn\tMud-Slap\nn\tMudbray\nn\tMuddy Water\nn\tMudkip\nn\tMudsdale\nn\tMuk\nn\tMulti-Slap\nn\tMunchlax\nn\tMunkidori\nn\tMunna\nn\tMurkrow\nn\tMusharna\nn\tMushroom\nn\tMystery Egg P2\nn\tMystery Egg P3\nn\tMystery Egg P4\nn\tMystic Flower\nn\tMystic Maelstrom\nn\tMystic Petal\nn\tMystic Ticket\nn\tMystical Fire\nn\tMystical Power\nn\tNacli\nn\tNaclstack\nn\tNaganadel\nn\tNail\nn\tName Tag\nn\tNasty Plot\nn\tNatu\nn\tNaturia Essence\nn\tNecrozma\nn\tNecrozma Dawn Wings\nn\tNecrozma Dusk Mane\nn\tNeedle Arm\nn\tNeodymium Magnet\nn\tNeutral Essence\nn\tNickit\nn\tNidoking\nn\tNidoqueen\nn\tNidoran Female\nn\tNidoran Male\nn\tNidoranfe\nn\tNidoranma\nn\tNidorina\nn\tNidorino\nn\tNight Daze\nn\tNight Shade\nn\tNight Slash\nn\tNightmare\nn\tNightmare Gem\nn\tNightmare Ore\nn\tNihilego\nn\tNincada\nn\tNinetales\nn\tNinjask\nn\tNoble Cloak\nn\tNoctowl\nn\tNoibat\nn\tNoivern\nn\tNormal-Type TM Disk\nn\tNosepass\nn\tNoxious Torque\nn\tNumel\nn\tNuzleaf\nn\tNuzzle\nn\tNymble\nn\tOblivion Wing\nn\tObstagoon\nn\tOceanic Stone\nn\tOctazooka\nn\tOctillery\nn\tOddish\nn\tOgerpon\nn\tOgerpon Cornerstone\nn\tOgerpon Hearthflame\nn\tOgerpon Wellspring\nn\tOinkologne\nn\tOkidogi\nn\tOld Amber\nn\tOmanyte\nn\tOmastar\nn\tOminous Wind\nn\tOnix\nn\tOnix Tail\nn\tOranguru\nn\tOrbeetle\nn\tOrder Up\nn\tOricorio\nn\tOricorio Pa'u\nn\tOricorio Pom-Pom\nn\tOricorio Sensu\nn\tOrigin Pulse\nn\tOrthworm\nn\tOshawott\nn\tOsso do Sacrificio\nn\tOutrage\nn\tOverdrive\nn\tOverheat\nn\tOverqwil\nn\tOwl Feather\nn\tPachirisu\nn\tPalafin\nn\tPalafin Hero\nn\tPaldean Tauros\nn\tPaldean Tauros Aqua\nn\tPaldean Tauros Blaze\nn\tPaldean Wooper\nn\tPalkia\nn\tPalkia Origin\nn\tPalossand\nn\tPalpitoad\nn\tPancham\nn\tPangoro\nn\tPanpour\nn\tPansage\nn\tPansear\nn\tParabolic Charge\nn\tParas\nn\tParasect\nn\tPassimian\nn\tPatrat\nn\tPawmi\nn\tPawmo\nn\tPawmot\nn\tPawniard\nn\tPay Day\nn\tPayback\nn\tPebble Burst\nn\tPecharunt\nn\tPeck\nn\tPelipper\nn\tPermafrost\nn\tPermafrost Smash\nn\tPerrserker\nn\tPersian\nn\tPetal Blizzard\nn\tPetal Bloom\nn\tPetal Dance\nn\tPetilil\nn\tPewter\nn\tPhanpy\nn\tPhantom Force\nn\tPhantom Pulse\nn\tPhantom Wail\nn\tPhantump\nn\tPheromosa\nn\tPhione\nn\tPhoton Geyser\nn\tPichu\nn\tPidgeot\nn\tPidgeotto\nn\tPidgey\nn\tPidove\nn\tPiece of Coral\nn\tPiece of Diglett\nn\tPiece of Shell\nn\tPiece of Steel\nn\tPignite\nn\tPikachu\nn\tPikipek\nn\tPile of Seed\nn\tPiloswine\nn\tPin Missile\nn\tPincurchin\nn\tPineco\nn\tPinsir\nn\tPinsir Horn\nn\tPiplup\nn\tPixie Dust\nn\tPixie Jab\nn\tPixie Stone\nn\tPlant Foot\nn\tPlant Tail\nn\tPlasma Fists\nn\tPlay Rough\nn\tPluck\nn\tPlusle\nn\tPoint of Light\nn\tPoipole\nn\tPoison Fang\nn\tPoison Gas\nn\tPoison Jab\nn\tPoison Powder\nn\tPoison Sting\nn\tPoison Tail\nn\tPoison Touch\nn\tPoison-Type TM Disk\nn\tPoisonous Tail\nn\tPoke Ball\nn\tPolitoed\nn\tPoliwag\nn\tPoliwhirl\nn\tPoliwrath\nn\tPollen Puff\nn\tPoltchageist\nn\tPolteageist\nn\tPoltergeist\nn\tPonyta\nn\tPoochyena\nn\tPopplio\nn\tPorygon\nn\tPorygon-Z\nn\tPorygon2\nn\tPot Of Lava\nn\tPot of Lava\nn\tPot of Moss Bug\nn\tPotion\nn\tPounce\nn\tPound\nn\tPowder Snow\nn\tPower Banana\nn\tPower Gem\nn\tPower Trip\nn\tPower Whip\nn\tPower-Up Punch\nn\tPrecipice Blades\nn\tPrimal Groudon\nn\tPrimal Kyogre\nn\tPrimarina\nn\tPrimeape\nn\tPrinplup\nn\tPrism Scale\nn\tPrismatic Laser\nn\tProbopass\nn\tProtect\nn\tProtection\nn\tProtector\nn\tPsionic Nova\nn\tPsionic Smash\nn\tPsy Ball\nn\tPsy Exeggutor\nn\tPsy Jynx\nn\tPsy Pulse\nn\tPsybeam\nn\tPsyblade\nn\tPsychic\nn\tPsychic Fangs\nn\tPsychic Mustache\nn\tPsychic Noise\nn\tPsychic Spoon\nn\tPsychic-Type TM Disk\nn\tPsycho Boost\nn\tPsycho Cut\nn\tPsychock\nn\tPsychokinesis\nn\tPsycraft Backpack\nn\tPsycraft Essence\nn\tPsyduck\nn\tPsyduck Mug\nn\tPsyshield Bash\nn\tPsyshock\nn\tPsystrike\nn\tPsywave\nn\tPumpkaboo\nn\tPunch Machine\nn\tPunch Stone\nn\tPupitar\nn\tPurrloin\nn\tPursuit\nn\tPurugly\nn\tPyro Ball\nn\tPyroar\nn\tPyukumuku\nn\tQuagsire\nn\tQuaquaval\nn\tQuartz Beam\nn\tQuaxly\nn\tQuaxwell\nn\tQuick Attack\nn\tQuick Guard\nn\tQuilava\nn\tQuilladin\nn\tQwilfish\nn\tRabbit Ear\nn\tRabbit Eyebrows\nn\tRabbit Fur\nn\tRaboot\nn\tRabsca\nn\tRage\nn\tRage Fist\nn\tRaging Bolt\nn\tRaging Bull\nn\tRaging Fury\nn\tRaichu\nn\tRaikou\nn\tRain Dance\nn\tRalts\nn\tRampardos\nn\tRapidash\nn\tRare Candy\nn\tRare Pokemon Picture\nn\tRat Tail\nn\tRaticate\nn\tRattata\nn\tRayquaza\nn\tRazor Leaf\nn\tRazor Shell\nn\tRazor Stone\nn\tRazor Wind\nn\tReaper Cloth\nn\tRecover\nn\tRed Scale\nn\tRed Wing\nn\tRegice\nn\tRegidrago\nn\tRegieleki\nn\tRegigigas\nn\tRegirock\nn\tRegisteel\nn\tReindeer Horn\nn\tRelic Song\nn\tRelicanth\nn\tRellor\nn\tRemoraid\nn\tReshiram\nn\tRest\nn\tReuniclus\nn\tRevavroom\nn\tRevelation Dance\nn\tRevenge\nn\tReversal\nn\tRevive\nn\tRhydon\nn\tRhyhorn\nn\tRhyperior\nn\tRibombee\nn\tRillaboom\nn\tRiolu\nn\tRiptide Slam\nn\tRising Voltage\nn\tRoar\nn\tRoar of Time\nn\tRoaring Moon\nn\tRock Blast\nn\tRock Slide\nn\tRock Smash\nn\tRock Stone\nn\tRock Throw\nn\tRock Tomb\nn\tRock Wrecker\nn\tRock-Type TM Disk\nn\tRockruff\nn\tRoggenrola\nn\tRoll Donphan\nn\tRollout\nn\tRolycoly\nn\tRookidee\nn\tRoost\nn\tRoselia\nn\tRoserade\nn\tRotom\nn\tRough Gemstone\nn\tRound\nn\tRowlet\nn\tRubber Ball\nn\tRuby\nn\tRufflet\nn\tRunerigus\nn\tSableye\nn\tSacred Fire\nn\tSacred Sword\nn\tSafari Ticket\nn\tSafeguard\nn\tSalamence\nn\tSalandit\nn\tSalazzle\nn\tSalt Cure\nn\tSamurott\nn\tSand Attack\nn\tSand Burst\nn\tSand Tail\nn\tSand Tomb\nn\tSandaconda\nn\tSandbag\nn\tSandile\nn\tSandsear Storm\nn\tSandshrew\nn\tSandslash\nn\tSandstorm\nn\tSandy Shocks\nn\tSandygast\nn\tSawk\nn\tSawsbuck\nn\tScald\nn\tScale Shot\nn\tScary Face\nn\tScary Smile\nn\tScatterbug\nn\tSceptile\nn\tScizor\nn\tScizor Claw\nn\tScolipede\nn\tScorbunny\nn\tScorching Sands\nn\tScovillain\nn\tScrafty\nn\tScraggy\nn\tScrap Shot\nn\tScratch\nn\tScream Tail\nn\tScreech\nn\tScrew\nn\tScythe\nn\tScyther\nn\tSeadra\nn\tSeahorse Tail\nn\tSeaking\nn\tSeal Tail\nn\tSealeo\nn\tSeavell Backpack\nn\tSeavell Essence\nn\tSecret Sword\nn\tSeed\nn\tSeed Bomb\nn\tSeed Flare\nn\tSeedot\nn\tSeel\nn\tSeismic Blast\nn\tSeismic Toss\nn\tSeismitoad\nn\tSentret\nn\tSerperior\nn\tServine\nn\tSeviper\nn\tSewaddle\nn\tShadow Ball\nn\tShadow Blast\nn\tShadow Bone\nn\tShadow Burst\nn\tShadow Claw\nn\tShadow Force\nn\tShadow Punch\nn\tShadow Sneak\nn\tShadow Sphere\nn\tShadow Storm\nn\tSharp Leaves\nn\tSharpedo\nn\tShaymin\nn\tShaymin Sky\nn\tShedinja\nn\tSheep Wool\nn\tSheer Cold\nn\tShelgon\nn\tShell Side Arm\nn\tShellder\nn\tShellos\nn\tShelmet\nn\tShieldon\nn\tShiftry\nn\tShiinotic\nn\tShinx\nn\tShiny Aerodactyl Card\nn\tShiny Alakazam Card\nn\tShiny Arcanine Card\nn\tShiny Beedrill Card\nn\tShiny Blastoise Card\nn\tShiny Butterfree Card\nn\tShiny Charizard Card\nn\tShiny Cubone Card\nn\tShiny Dragonair Card\nn\tShiny Dratini Card\nn\tShiny Egg\nn\tShiny Electabuzz Card\nn\tShiny Electrode Card\nn\tShiny Farfetch'd Card\nn\tShiny Fearow Card\nn\tShiny Gengar Card\nn\tShiny Golbat Card\nn\tShiny Golem Card\nn\tShiny Grimer Card\nn\tShiny Gyarados Card\nn\tShiny Hitmonchan Card\nn\tShiny Hitmonlee Card\nn\tShiny Hypno Card\nn\tShiny Jynx Card\nn\tShiny Kingler Card\nn\tShiny Krabby Card\nn\tShiny Machamp Card\nn\tShiny Magmar Card\nn\tShiny Magneton Card\nn\tShiny Marowak Card\nn\tShiny Mr. Mime Card\nn\tShiny Muk Card\nn\tShiny Nidoking Card\nn\tShiny Oddish Card\nn\tShiny Onix Card\nn\tShiny Paras Card\nn\tShiny Parasect Card\nn\tShiny Pidgeot Card\nn\tShiny Pinsir Card\nn\tShiny Raichu Card\nn\tShiny Rhydon Card\nn\tShiny Scyther Card\nn\tShiny Seadra Card\nn\tShiny Snorlax Card\nn\tShiny Tangela Card\nn\tShiny Tauros Card\nn\tShiny Tentacool Card\nn\tShiny Tentacruel Card\nn\tShiny Venomoth Card\nn\tShiny Venonat Card\nn\tShiny Venusaur Card\nn\tShiny Vileplume Card\nn\tShiny Voltorb Card\nn\tShock Wave\nn\tShredder Team\nn\tShroodle\nn\tShroomish\nn\tShuckle\nn\tShuppet\nn\tSigilyph\nn\tSignal Beam\nn\tSilcoon\nn\tSilicobra\nn\tSilvally\nn\tSilver Wind\nn\tSimipour\nn\tSimisage\nn\tSimisear\nn\tSing\nn\tSinistcha\nn\tSinistea\nn\tSinister Arrow Raid\nn\tSirfetch'd\nn\tSizzlipede\nn\tSkarmory\nn\tSkeledirge\nn\tSki Poles\nn\tSkiddo\nn\tSkiploom\nn\tSkitter Smack\nn\tSkitty\nn\tSkorupi\nn\tSkrelp\nn\tSkull Bash\nn\tSkull Stone\nn\tSkuntank\nn\tSkwovet\nn\tSky Attack\nn\tSky Dive\nn\tSky Drop\nn\tSky Uppercut\nn\tSkyfall Dive\nn\tSlack Off\nn\tSlaking\nn\tSlakoth\nn\tSlam\nn\tSlash\nn\tSlashing Blow\nn\tSleep Powder\nn\tSliggoo\nn\tSlither Wing\nn\tSlow Tail\nn\tSlowbro\nn\tSlowking\nn\tSlowpoke\nn\tSludge\nn\tSludge Bomb\nn\tSludge Wave\nn\tSlugma\nn\tSlurpuff\nn\tSmack Down\nn\tSmall Crown\nn\tSmall Potion\nn\tSmall Shell\nn\tSmall Stone\nn\tSmall Tail\nn\tSmall Wing\nn\tSmart Strike\nn\tSmeargle\nn\tSmelling Salts\nn\tSmog\nn\tSmokescreen\nn\tSmoliv\nn\tSmoochum\nn\tSnake Tail\nn\tSnap Trap\nn\tSnarl\nn\tSneasel\nn\tSneasler\nn\tSnipe Shot\nn\tSnivy\nn\tSnom\nn\tSnore\nn\tSnorlax\nn\tSnorunt\nn\tSnover\nn\tSnow Skis\nn\tSnowball\nn\tSnubbull\nn\tSobble\nn\tSoft-Boiled\nn\tSolar Beam\nn\tSolar Blade\nn\tSolar Flare\nn\tSolgaleo\nn\tSolid Dark Gem\nn\tSolid Earth Piece\nn\tSolid Ice Cube\nn\tSolid Rock Paw\nn\tSolid Rubber Ball\nn\tSolid Water Gem\nn\tSolosis\nn\tSolrock\nn\tSoul Reaper\nn\tSoul-Stealing 7-Star Strike\nn\tSpacial Rend\nn\tSpark\nn\tSparkly Swirl\nn\tSpearow\nn\tSpectral Thief\nn\tSpectrier\nn\tSpewpa\nn\tSpheal\nn\tSpider Leg\nn\tSpidops\nn\tSpiky Shield\nn\tSpin Machine\nn\tSpinarak\nn\tSpinda\nn\tSpirit Break\nn\tSpirit Shackle\nn\tSpiritomb\nn\tSplash\nn\tSpoink\nn\tSprigatito\nn\tSpringtide Storm\nn\tSprite Kick\nn\tSpritzee\nn\tSquawkabilly\nn\tSquirrel Tail\nn\tSquirtle\nn\tSquirtle Hull\nn\tStakataka\nn\tStantler\nn\tStaraptor\nn\tStaravia\nn\tStarlight Charm\nn\tStarly\nn\tStarmie\nn\tStaryu\nn\tStatic Overload\nn\tStealth Rock\nn\tSteamroller\nn\tSteel Beam\nn\tSteel Roller\nn\tSteel Wing\nn\tSteel-Type TM Disk\nn\tSteelix\nn\tSteelix Tail\nn\tSteenee\nn\tSticky Hand\nn\tStockpile\nn\tStomp\nn\tStomping Tantrum\nn\tStone Axe\nn\tStone Edge\nn\tStone Orb\nn\tStonjourner\nn\tStored Power\nn\tStorm Throw\nn\tStoutland\nn\tStrafe\nn\tStrange Antenna\nn\tStrange Bone\nn\tStrange Flower\nn\tStrange Pheromone\nn\tStrange Rock\nn\tStrange Spike\nn\tStrange Steam\nn\tStrange Tail\nn\tStrange Thing\nn\tStrange Wing\nn\tStraw\nn\tStreak Tail\nn\tStrength\nn\tString Shot\nn\tStruggle Bug\nn\tStufful\nn\tStun Spore\nn\tStunfisk\nn\tStunky\nn\tStunning Confusion\nn\tSubmission\nn\tSucker Punch\nn\tSudowoodo\nn\tSuicune\nn\tSun Stone\nn\tSunflora\nn\tSunkern\nn\tSunny Day\nn\tSunsteel Strike\nn\tSuper Fang\nn\tSuper Potion\nn\tSuper Sonic\nn\tSupercell Slam\nn\tSuperpower\nn\tSurf\nn\tSurging Strikes\nn\tSurskit\nn\tSwablu\nn\tSwadloon\nn\tSwallow\nn\tSwalot\nn\tSwampert\nn\tSwanna\nn\tSwarm Beam\nn\tSwarm Pulse\nn\tSwellow\nn\tSwift\nn\tSwinub\nn\tSwirlix\nn\tSwoobat\nn\tSwords Dance\nn\tSylveon\nn\tSylveon Bag\nn\tSynchronoise\nn\tSyrup Bomb\nn\tTM Disk Piece\nn\tTachyon Cutter\nn\tTackle\nn\tTadbulb\nn\tTaekwondo Hitmonchan\nn\tTaekwondo Hitmonlee\nn\tTaekwondo Hitmontop\nn\tTail Slap\nn\tTaillow\nn\tTailwind\nn\tTake Down\nn\tTalonflame\nn\tTandemaus\nn\tTangela\nn\tTangrowth\nn\tTapu Bulu\nn\tTapu Fini\nn\tTapu Koko\nn\tTapu Lele\nn\tTarountula\nn\tTatsugiri\nn\tTaunt\nn\tTauros\nn\tTeam Slice\nn\tTech Ball\nn\tTechno Blast\nn\tTectonic Slam\nn\tTeddiursa\nn\tTeeter Dance\nn\tTemper Flare\nn\tTempest Gale\nn\tTentacle\nn\tTentacool\nn\tTentacruel\nn\tTentacruel Tentacle\nn\tTepig\nn\tTera Blast\nn\tTera Starstorm\nn\tTerapagos\nn\tTerrain Pulse\nn\tTerrakion\nn\tThief\nn\tThievul\nn\tThousand Waves\nn\tThrash\nn\tThroat Chop\nn\tThroh\nn\tThunder\nn\tThunder Fang\nn\tThunder Punch\nn\tThunder Shock\nn\tThunder Stone\nn\tThunder Wave\nn\tThunder Wrath\nn\tThunderbolt\nn\tThundurus\nn\tThundurus Therian\nn\tThwackey\nn\tTidal Cascade\nn\tTidal Surge\nn\tTidal Vortex\nn\tTimber Crash\nn\tTimburr\nn\tTing-Lu\nn\tTinkatink\nn\tTinkaton\nn\tTinkatuff\nn\tTirtouga\nn\tToedscool\nn\tToedscruel\nn\tTogedemaru\nn\tTogekiss\nn\tTogepi\nn\tTogetic\nn\tTongue\nn\tTooth\nn\tTopknot\nn\tTorch Song\nn\tTorchic\nn\tTorkoal\nn\tTorment\nn\tTornado\nn\tTornadus\nn\tTornadus Therian\nn\tTorracat\nn\tTorrent Volley\nn\tTorterra\nn\tTortoise Stone\nn\tTotodile\nn\tToucannon\nn\tToxapex\nn\tToxel\nn\tToxic\nn\tToxic Deluge\nn\tToxic Ram\nn\tToxic Spikes\nn\tToxic Torrent\nn\tToxic Toxicroak\nn\tToxicroak\nn\tToxtricity\nn\tTraces of Ghost\nn\tTrailblaze\nn\tTranquill\nn\tTrapinch\nn\tTreecko\nn\tTremor Wave\nn\tTrevenant\nn\tTri Attack\nn\tTribal Feraligatr\nn\tTrickmaster Gengar\nn\tTriple Axel\nn\tTriple Dive\nn\tTriple Kick Lee\nn\tTriple Punch\nn\tTrop Kick\nn\tTropius\nn\tTrubbish\nn\tTrumbeak\nn\tTsareena\nn\tTurtonator\nn\tTurtwig\nn\tTusk\nn\tTwin Beam\nn\tTwineedle\nn\tTwister\nn\tTympole\nn\tTynamo\nn\tTyphlosion\nn\tTyranitar\nn\tTyrantrum\nn\tTyrogue\nn\tTyrunt\nn\tU-turn\nn\tUltimate Champion\nn\tUltimate Force\nn\tUltimate Potion\nn\tUltra Ball\nn\tUltra Potion\nn\tUmbral Blast\nn\tUmbral Wave\nn\tUmbreon\nn\tUmbreon Bag\nn\tUnfezant\nn\tUnown\nn\tUntold Nightmare\nn\tUpper Hand\nn\tUproar\nn\tUrsaluna\nn\tUrsaring\nn\tUrshifu\nn\tUxie\nn\tV-create\nn\tVacuum Wave\nn\tVanillish\nn\tVanillite\nn\tVanilluxe\nn\tVanish\nn\tVaporeon\nn\tVaporeon Bag\nn\tVaporeon Cream\nn\tVaroom\nn\tVeluza\nn\tVenipede\nn\tVenom Burst\nn\tVenom Crash\nn\tVenom Flute\nn\tVenom Stone\nn\tVenomoth\nn\tVenomous Gale\nn\tVenonat\nn\tVenoshock\nn\tVenusaur\nn\tVerdant Storm\nn\tVespiquen\nn\tVibrava\nn\tVictini\nn\tVictreebel\nn\tVigoroth\nn\tVikavolt\nn\tVileplume\nn\tVine Smash\nn\tVine Whip\nn\tViridian\nn\tVirizion\nn\tVirtual Tail\nn\tVital Spirit\nn\tVital Throw\nn\tVivillon\nn\tVoid Sphere\nn\tVolbeat\nn\tVolcanion\nn\tVolcano Shot\nn\tVolcarona\nn\tVolt Breaker\nn\tVolt Surge\nn\tVolt Switch\nn\tVolt Tackle\nn\tVoltage Blast\nn\tVoltage Stone\nn\tVoltorb\nn\tVullaby\nn\tVulpix\nn\tWailmer\nn\tWailord\nn\tWake-Up Slap\nn\tWalking Wake\nn\tWalrein\nn\tWar Dog\nn\tWar Heracross\nn\tWar Scrafty\nn\tWartortle\nn\tWash Rotom\nn\tWatchog\nn\tWater Ball\nn\tWater Gem\nn\tWater Gun\nn\tWater Pendant\nn\tWater Pulse\nn\tWater Shuriken\nn\tWater Spout\nn\tWater Stone\nn\tWater-Type TM Disk\nn\tWaterfall\nn\tWattrel\nn\tWave Crash\nn\tWeather Ball\nn\tWeavile\nn\tWeedle\nn\tWeepinbell\nn\tWeezing\nn\tWhimsicott\nn\tWhirlipede\nn\tWhirlpool\nn\tWhirlwind\nn\tWhiscash\nn\tWhismur\nn\tWhite Kyurem\nn\tWhite Smoke\nn\tWicked Blow\nn\tWigglytuff\nn\tWiglett\nn\tWild Charge\nn\tWildbolt Storm\nn\tWimpod\nn\tWing Attack\nn\tWingeon Backpack\nn\tWingull\nn\tWishiwashi\nn\tWishiwashi School\nn\tWisp Flicker\nn\tWithdraw\nn\tWo-Chien\nn\tWobbuffet\nn\tWoobat\nn\tWood Hammer\nn\tWool Ball\nn\tWooloo\nn\tWooper\nn\tWooper Horn\nn\tWormadam\nn\tWormadam Sandy\nn\tWormadam Trash\nn\tWrap\nn\tWugtrio\nn\tWurmple\nn\tWynaut\nn\tWyrdeer\nn\tWyrm Lash\nn\tX-Scissor\nn\tXatu\nn\tXerneas\nn\tXurkitree\nn\tYamask\nn\tYamper\nn\tYanma\nn\tYanmega\nn\tYawn\nn\tYellow Flower\nn\tYungoos\nn\tYveltal\nn\tZacian\nn\tZacian Crowned\nn\tZamazenta\nn\tZamazenta Crowned\nn\tZangoose\nn\tZap Cannon\nn\tZapdos\nn\tZarude\nn\tZebstrika\nn\tZekrom\nn\tZen Headbutt\nn\tZephyr Stone\nn\tZeraora\nn\tZigzagoon\nn\tZing Zap\nn\tZippy Zap\nn\tZoroark\nn\tZorua\nn\tZubat\nn\tZweilous\nn\tZygarde\nn\tZygarde Complete\nn\tband-aid\nn\tbig seed\nn\tblack fins\nn\tcat ear\nn\tcloud\nn\tcreepy eye\nn\tcrimson feather\nn\tcute ball\nn\tdark moon\nn\tdoll star\nn\teruption ears\nn\tfire feather\nn\tfur ball\nn\tghost skull\nn\tgreens\nn\thyena tail\nn\tice blocks\nn\tlobster claw\nn\tmediling\nn\tmini volcano\nn\tnu ball\nn\tpalm leaves\nn\tpawn\nn\tpelican wing\nn\tsamurai hair\nn\tseal mustache\nn\tshock topknot\nn\tsprings\nn\tstrange ball\nn\ttribe mark\nn\twater plant\ns\tabra\ns\tabsol\ns\taerodactyl\ns\taggron\ns\taipom\ns\talakazam\ns\taltaria\ns\tampharos\ns\tancient_dragonair\ns\tancient_granbull\ns\tancient_hypno\ns\tancient_marowak\ns\tancient_meganium\ns\tancient_pinsir\ns\tancient_pupitar\ns\tancient_xatu\ns\tarbok\ns\tarcanine\ns\tariados\ns\taron\ns\tazumarill\ns\tbagon\ns\tbaltoy\ns\tbanette\ns\tbanshee_misdreavus\ns\tbarboach_hoenn\ns\tbayleef\ns\tbeedrill\ns\tbeldum\ns\tbellossom\ns\tbellsprout\ns\tblastoise\ns\tblaziken\ns\tbrave_alakazam\ns\tbrave_arcanine\ns\tbrave_blastoise\ns\tbrave_charizard\ns\tbrave_clefable\ns\tbrave_mantine\ns\tbrave_nidoking\ns\tbrave_nidoqueen\ns\tbrave_noctowl\ns\tbrave_steelix\ns\tbrave_venusaur\ns\tbrute_rhydon\ns\tbulbasaur\ns\tbutterfree\ns\tcacturne\ns\tcamerupt\ns\tcassino\ns\tcaterpie\ns\tcerulean\ns\tchansey\ns\tcharged_raichu\ns\tcharizard\ns\tcharmander\ns\tcharmeleon\ns\tchikorita\ns\tchinchou\ns\tclaydol\ns\tclefable\ns\tclefairy\ns\tcleffa\ns\tcloyster\ns\tcombusken\ns\tcorphish\ns\tcorsola\ns\tcrawdaunt\ns\tcrobat\ns\tcroconaw\ns\tcubone\ns\tcyndaquil\ns\tdark_crobat\ns\tdelibird\ns\tdewgong\ns\tdiglett\ns\tdodrio\ns\tdoduo\ns\tdonphan\ns\tdragonair\ns\tdragonite\ns\tdratini\ns\tdrowzee\ns\tdugtrio\ns\tdunsparce\ns\tdusclops\ns\tduskull\ns\tekans\ns\telectabuzz\ns\telectrike\ns\telectrode\ns\telekid\ns\tenigmatic_girafarig\ns\tenraged_typhlosion\ns\tevil_cloyster\ns\texeggcute\ns\texeggutor\ns\texploud\ns\tfarfetch_d\ns\tfearow\ns\tferaligatr\ns\tflaaffy\ns\tflygon\ns\tforretress\ns\tfreezing_dewgong\ns\tfurious_ampharos\ns\tfurious_gyarados\ns\tfurious_magmar\ns\tfurious_pidgeot\ns\tfurious_sandslash\ns\tfurious_scyther\ns\tfurious_skarmory\ns\tfurious_wigglytuff\ns\tfurret\ns\tgardevoir\ns\tgastly\ns\tgengar\ns\tgeodude\ns\tgirafarig\ns\tglalie\ns\tgligar\ns\tgloom\ns\tgolbat\ns\tgoldeen\ns\tgolduck\ns\tgolem\ns\tgranbull\ns\tgraveler\ns\tgrimer\ns\tgrovyle\ns\tgrowlithe\ns\tgrumpig\ns\tgyarados\ns\thard_golem\ns\thaunter\ns\theavy_piloswine\ns\theracross\ns\thitmonchan\ns\thitmonlee\ns\thitmontop\ns\thoenn\ns\thoothoot\ns\thoppip\ns\thorsea\ns\thoundoom\ns\thoundour\ns\thypno\ns\tigglybuff\ns\tivysaur\ns\tjigglypuff\ns\tjumpluff\ns\tjynx\ns\tkabuto\ns\tkabutops\ns\tkadabra\ns\tkakuna\ns\tkangaskhan\ns\tkanto\ns\tkingdra\ns\tkingler\ns\tkirlia\ns\tkoffing\ns\tkrabby\ns\tlairon\ns\tlanturn\ns\tlapras\ns\tlarvitar\ns\tledian\ns\tledyba\ns\tlickitung\ns\tlombre\ns\tlotad\ns\tloudred\ns\tlucario\ns\tludicolo\ns\tmachamp\ns\tmachoke\ns\tmachop\ns\tmagby\ns\tmagcargo\ns\tmagmar\ns\tmagnemite\ns\tmagnetic_electabuzz\ns\tmagneton\ns\tmakuhita\ns\tmanectric\ns\tmankey\ns\tmantine\ns\tmareep\ns\tmarill\ns\tmarowak\ns\tmarshtomp\ns\tmawile\ns\tmedicham\ns\tmeditite\ns\tmeganium\ns\tmeowth\ns\tmetang\ns\tmetapod\ns\tmightyena\ns\tmilch_miltank\ns\tmiltank\ns\tmisdreavus\ns\tmr_mime\ns\tmudkip\ns\tmuk\ns\tnatu\ns\tnidoking\ns\tnidoqueen\ns\tnidoranfe\ns\tnidoranma\ns\tnidorina\ns\tnidorino\ns\tninetales\ns\tnoctowl\ns\tnumel\ns\tnuzleaf\ns\toctillery\ns\toddish\ns\tomanyte\ns\tomastar\ns\tonix\ns\torre\ns\toutland\ns\toutland-2001\ns\toutland-2002\ns\toutland-2003\ns\toutland-2004\ns\toutland-2005\ns\toutland-2006\ns\toutland-2007\ns\toutland-2008\ns\toutland-2009\ns\toutland-2010\ns\toutland-2011\ns\toutland-2012\ns\toutland-2013\ns\toutland-2014\ns\toutland-2015\ns\toutland-2016\ns\toutland-2017\ns\toutland-2018\ns\toutland-2019\ns\toutland-2020\ns\toutland-2021\ns\toutland-2022\ns\toutland-2023\ns\toutland-2024\ns\toutland-2025\ns\toutland-2026\ns\toutland-2027\ns\toutland-2028\ns\toutland-2029\ns\toutland-2030\ns\toutland-2031\ns\toutland-2032\ns\toutland-2033\ns\toutland-2034\ns\toutland-2035\ns\toutland-2036\ns\toutland-2037\ns\toutland-2038\ns\toutland-2039\ns\toutland-2040\ns\toutland-2041\ns\toutland-2042\ns\toutland-2043\ns\toutland-2044\ns\toutland-2045\ns\toutland-2046\ns\toutland-2047\ns\toutland-2048\ns\toutland-2049\ns\toutland-2050\ns\toutland-2051\ns\toutland-2052\ns\toutland-2053\ns\toutland-2054\ns\toutland-2055\ns\toutland-2056\ns\toutland-2057\ns\toutland-2058\ns\tparas\ns\tparasect\ns\tpelipper\ns\tpersian\ns\tpewter\ns\tphanpy\ns\tpichu\ns\tpidgeot\ns\tpidgeotto\ns\tpidgey\ns\tpikachu\ns\tpiloswine\ns\tpineco\ns\tpinsir\ns\tpolitoed\ns\tpoliwag\ns\tpoliwhirl\ns\tpoliwrath\ns\tponyta\ns\tpoochyena\ns\tprimeape\ns\tpsy_jynx\ns\tpsyduck\ns\tpupitar\ns\tquagsire\ns\tquilava\ns\tqwilfish\ns\traichu\ns\tralts\ns\trapidash\ns\traticate\ns\trattata\ns\tremoraid\ns\trhydon\ns\trhyhorn\ns\triolu\ns\troll_donphan\ns\tsableye\ns\tsandshrew\ns\tsandslash\ns\tsceptile\ns\tscizor\ns\tscyther\ns\tseadra\ns\tseaking\ns\tsealeo\ns\tseedot\ns\tseel\ns\tsentret\ns\tseviper\ns\tshelgon\ns\tshellder\ns\tshiftry\ns\tshuckle\ns\tskarmory\ns\tskiploom\ns\tslakoth\ns\tslowbro\ns\tslowpoke\ns\tslugma\ns\tsmoochum\ns\tsneasel\ns\tsnorlax\ns\tsnorunt\ns\tsnubbull\ns\tspearow\ns\tspheal\ns\tspinarak\ns\tspoink\ns\tsquirtle\ns\tstantler\ns\tstarmie\ns\tstaryu\ns\tsteelix\ns\tsunflora\ns\tsunkern\ns\tswablu\ns\tswampert\ns\tswellow\ns\tswinub\ns\ttaekwondo_hitmonchan\ns\ttaekwondo_hitmonlee\ns\ttaekwondo_hitmontop\ns\ttaillow\ns\ttangela\ns\ttauros\ns\tteddiursa\ns\ttentacool\ns\ttentacruel\ns\ttogepi\ns\ttogetic\ns\ttorchic\ns\ttorkoal\ns\ttotodile\ns\ttrapinch\ns\ttreecko\ns\ttribal_feraligatr\ns\ttrickmaster_gengar\ns\ttropius\ns\ttyphlosion\ns\ttyranitar\ns\ttyrogue\ns\tunova\ns\tunova-5000\ns\tunova-6000\ns\tunova-6500\ns\tunova-8000\ns\tursaring\ns\tvenomoth\ns\tvenonat\ns\tvenusaur\ns\tvibrava\ns\tvictreebel\ns\tvigoroth\ns\tvileplume\ns\tviridian\ns\tvoltorb\ns\tvulpix\ns\twalrein\ns\twar_heracross\ns\twartortle\ns\tweedle\ns\tweepinbell\ns\tweezing\ns\twhismur\ns\twigglytuff\ns\twingull\ns\twobbuffet\ns\twooper\ns\txatu\ns\tyanma\ns\tzangoose\ns\tzubat\nr\tcommon\nr\tepic\nr\tlegendary\nr\tmythic\nr\trare\nr\tuncommon\n";
  // VOCAB:END
  const V_NOMES = new Set(), V_SLUGS = new Set(), V_RAR = new Set();
  for (const ln of VOCAB_TXT.split('\n')) {
    const i = ln.indexOf('\t');
    if (i < 1) continue;
    const k = ln[0], v = ln.slice(i + 1).toLowerCase();
    (k === 'n' ? V_NOMES : k === 's' ? V_SLUGS : V_RAR).add(v);
  }
  const SESS = { nomes: new Set(), itens: new Set(), slugs: new Set() }; // catalogo da sessao (do welcome); apagado ao desligar a leitura
  const SESS_MAX = 4000;
  // item = o nome esta num contexto de item (itensNossos so vale para item; espécie/golpe só pelo que o catálogo de caçadas declara)
  const ITEM_CONT = new Set(['item', 'itens', 'items', 'drops']), ITEM_KEYS = new Set(['item', 'itemname', 'itemnome']);
  const nomeConhecido = (s, item) => { const l = s.toLowerCase(); return V_NOMES.has(l) || (item ? SESS.itens : SESS.nomes).has(l); };
  const slugConhecido = (s) => { const l = s.toLowerCase(); return V_SLUGS.has(l) || SESS.slugs.has(l) || V_NOMES.has(l) || SESS.nomes.has(l); };
  /** Aprende do welcome SO o catalogo do jogo (hunts, itensNossos), SO do primeiro nivel de cada entrada (slug, id, nome, name, especies),
   *  sem descer em objetos filhos (ex.: hunts[i].recordista.nome nunca) e nunca de chave de pessoa (PERSON_NORM). */
  function aprenderCatalogo(m) {
    let n = 0;
    const nome = (s) => { if (typeof s === 'string' && n < SESS_MAX && NOME_VAL.test(s) && !secretValue(s)) { SESS.nomes.add(s.toLowerCase()); n++; } };
    const nomeItem = (s) => { if (typeof s === 'string' && n < SESS_MAX && NOME_VAL.test(s) && !secretValue(s)) { SESS.itens.add(s.toLowerCase()); n++; } };
    const slug = (s) => { if (typeof s === 'string' && n < SESS_MAX && SLUG_VAL.test(s) && !secretValue(s)) { SESS.slugs.add(s.toLowerCase()); n++; } };
    const entrada = (x, itens) => {
      if (!x || typeof x !== 'object' || Array.isArray(x)) return;
      for (const k of Object.keys(x).slice(0, 60)) {
        if (k === '__proto__') continue;
        const c = nk(k), v = x[k];
        if (PERSON_NORM.test(c)) continue;
        if (typeof v === 'string') { if (c === 'slug' || c === 'id') slug(v); else if (c === 'nome' || c === 'name') (itens ? nomeItem : nome)(v); }
        else if (c === 'especies' && Array.isArray(v)) for (const e of v.slice(0, 200)) nome(e); // lista de strings, sem descer em objetos
      }
    };
    for (const k of ['hunts', 'itensNossos']) {
      const v = m && m[k];
      if (!v || typeof v !== 'object') continue;
      if (Array.isArray(v)) { for (const x of v.slice(0, SESS_MAX)) entrada(x, k === 'itensNossos'); continue; }
      for (const kk of Object.keys(v).slice(0, SESS_MAX)) { // catalogo indexado pelo slug: a chave e o slug, o valor e a entrada
        if (kk === '__proto__' || n >= SESS_MAX) continue;
        if (v[kk] && typeof v[kk] === 'object' && !Array.isArray(v[kk])) { slug(kk); entrada(v[kk], k === 'itensNossos'); }
      }
    }
  }
  // CHAVES PERMITIDAS por balde (formatos provados em docs/SIMULADOR-AMOSTRAS.md, normalizadas por nk). Qualquer outra chave de objeto vira k0, k1...
  // (nem o nome da chave vai ao disco: ex. {ranking:{'Maria Souza':5}} vira {k0:5}). Uma chave permitida nunca e nome de gente.
  const K_BATALHA = ['ev', 'k', 'por', 'quem', 'slot', 'speciesid', 'nome', 'looktype', 'level', 'hp', 'maxhp', 'tipos', 'golpe', 'tipo', 'pw', 'dano', 'ef', 'stab', 'hpalvo', 'aoe', 'xp', 'xptreinador', 'xppokemon', 'lootboost', 'ouro', 'ouroloot', 'drops'];
  const K_POKE = ['id', 'speciesid', 'nome', 'name', 'tipos', 'level', 'xp', 'xpnivel', 'xpproximo', 'quality', 'potencia', 'shiny', 'slot', 'hp', 'maxhp', 'poder', 'nota', 'stats', 'ivs', 'refino', 'tmelemental', 'tmaoe', 'helditemid', 'starter', 'caughtat', 'atk', 'def', 'spa', 'spd', 'spe', 'speed'];
  const K_ELEM = [...ELEMENTOS].map((e) => e.toLowerCase());
  const normSet = (a) => new Set(a.map(nk));
  const KEYS_OK = Object.assign(Object.create(null), {
    estado: normSet([...NOME_KEYS, ...SLUG_KEYS, ...ENUM_CURTO, ...ALLOWED_STATE, ...K_BATALHA, ...K_POKE, ...K_ELEM, ...CONT.estado, 'estado', 'selvagem', 'balls', 'servidoragora', 'ondaseq', 'bonusxp', 'tr', 'pk', 'partes', 'ate', 'rank', 'boosts', 'loot', 'pokexp', 'fim',
      'bicicleta', 'tenho', 'lista', 'equipada', 'equipadarar', 'trocaliberaem', 'intervalotrocams', 'casa', 'maxememuso', 'dentro', 'hunts', 'outlandtiers', 'mega', 'bicicletas', 'casas', 'multhpselvagem',
      'multdanoselvagem', 'ampliacaohunt', 'xpshareequipe', 'pct', 'potencias', 'tabelatipos', 'slug', 'especies', 'pontos', 'megapokeid', 'custo', 'chance', 'raridade', 'velocidade', 'xpshare', 'bonecos', 'tier', 'mult', 'huntslug', 'quantidade', 'qtd']),
    batalha: normSet([...NOME_KEYS, ...SLUG_KEYS, ...K_BATALHA, ...CONT.batalha, 'id', 'quantidade', 'qtd', 'chance']),
    drops: normSet([...NOME_KEYS, ...SLUG_KEYS, ...K_BATALHA, ...CONT.drops, 'id', 'quantidade', 'qtd', 'chance', 'huntslug']),
    pvp: normSet([...NOME_KEYS, 'fila', 'na', 'desde', 'tamanho', 'cooldownms', 'filaretomada', 'filaauto', 'pokemon', 'pokemons', 'id', 'speciesid', 'nome', 'level', 'tipos']),
    outros: normSet([...NOME_KEYS, 'pokemon', 'pokemons', 'id', 'speciesid', 'nome', 'level', 'tipos', 'nick']),
    mercado: new Set(), desconhecido: new Set(),
  });
  const chaveOk = (c, k, bucket) => /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(k) && !!KEYS_OK[bucket] && KEYS_OK[bucket].has(c);

  const clip = (s) => (s.length > 80 ? s.slice(0, 80) : s);
  /** O texto desta chave pode ser gravado? (lista permitida; ctx.cont = o objeto que contém a chave é um objeto provado.) */
  function textoOk(c, s, ctx) {
    if (ctx.mask || PERSON_NORM.test(c)) return false;
    if (ELEMENTOS.has(s)) return true;
    const b = ctx.bucket;
    const en = ENUM_VAL[c];
    if (en && (b === 'batalha' || b === 'drops')) return en.has(s);
    if (ctx.cont && NOME_KEYS.has(c) && NOME_VAL.test(s) && nomeConhecido(s, ITEM_CONT.has(ctx.cn) || ITEM_KEYS.has(c))) return true; // só nome que existe no vocabulário do jogo
    if (SEM_TEXTO(b)) {
      if (SLUG_KEYS.has(c) && SLUG_VAL.test(s) && slugConhecido(s)) return true; // só slug/nome que existe no vocabulário do jogo
      if (ctx.cont && b === 'estado' && ENUM_CURTO.has(c) && (V_RAR.has(s.toLowerCase()) || /^(SSS|SS|S|A|B|C|D|E|F)\+{0,2}$/.test(s))) return true; // raridade do jogo ou nota S/A/B...
    }
    return false;
  }

  /** Copia só o que é seguro, por LISTA PERMITIDA: número e booleano ficam; texto só em chave provada (textoOk); segredo vira [removido];
   *  texto em qualquer outra chave vira [jogador]; abaixo de chave de pessoa tudo é mascarado; array de strings fora de chave provada vira só contagem. */
  function lsanitize(v, depth = 0, ctx = { bucket: 'outros', cont: false, mask: false }) {
    if (v === null || v === undefined) return null;
    const ty = typeof v;
    if (ty === 'number') return Number.isFinite(v) ? v : null;
    if (ty === 'boolean') return v;
    if (ty === 'string') return secretValue(v) ? '[removido]' : '[jogador]'; // texto solto, sem chave provada
    if (ty !== 'object' || depth >= 6) return null;
    if (Array.isArray(v)) {
      const a = []; let textos = 0;
      for (const x of v.slice(0, 20)) {
        if (typeof x === 'string') {
          if (!ctx.mask && !secretValue(x) && (ELEMENTOS.has(x) || (ctx.cont && NOME_VAL.test(x) && nomeConhecido(x, ITEM_CONT.has(ctx.cn))))) a.push(x);
          else textos++;
        } else a.push(lsanitize(x, depth + 1, ctx));
      }
      if (textos) a.push('[' + textos + ' textos]');
      if (v.length > 20) a.push('[+' + (v.length - 20) + ' itens]');
      return a;
    }
    const out = Object.create(null);
    let n = 0, idx = 0;
    for (const k of Object.keys(v)) {
      const c = nk(k);
      if (k.length > 40 || k === '__proto__' || SECRET_KEY.test(k) || SECRET_KEY.test(c) || SOCIAL_KEY.test(k) || SOCIAL_KEY.test(c)) continue;
      if (++n > MAX_CHAVES) { out['[+chaves]'] = true; break; }
      const x = v[k];
      const key = !ctx.mask && chaveOk(c, k, ctx.bucket) ? k : 'k' + (idx++); // chave fora da lista permitida do balde (ou abaixo de chave de pessoa): nem o nome fica
      if (typeof x === 'string') { out[key] = secretValue(x) ? '[removido]' : textoOk(c, x, ctx) ? clip(x) : '[jogador]'; continue; }
      const pessoa = ctx.mask || PERSON_NORM.test(c);
      out[key] = lsanitize(x, depth + 1, { bucket: ctx.bucket, cont: !pessoa && !!CONT[ctx.bucket] && CONT[ctx.bucket].has(c), cn: c, mask: pessoa });
    }
    return out;
  }

  const numOk = (x) => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) < 1e15;

  // ---------------------------------------------------------------- medicao por trecho de caçada (SÓ LEITURA, só números)
  // Um trecho = uma caçada (huntSlug) com um pokémon ativo (activeId). Corta quando um dos dois muda. O 1º abate é descartado (onda parcial) e marca o
  // início do tempo; o tempo ativo desconta pausas de mais de 30 s sem abate, e o abate que encerra a pausa é descartado junto (não infla a taxa). Só números e o slug da caçada: nada de nome, nick ou texto livre.
  const TRECHO_PAUSA_MS = 30000, TRECHO_MIN_MS = 5 * 60000, TRECHO_MIN_ABATES = 30, TRECHOS_MAX = 30;
  const novoTrecho = (slug, ativoId, agora) => ({ slug, ativoId, abertoEm: agora, ultimoAbate: 0, tempoMs: 0, abates: 0, xpBase: 0, xpTreinador: 0, ouro: 0, drops: 0, ondas: 0, spawns: 0, nivelMin: null, nivelMax: null, primeiroVisto: false, parcial: false });
  function trechoResumo(t) {
    if (!t) return null;
    const min = t.tempoMs / 60000;
    const confiavel = !t.parcial && t.tempoMs >= TRECHO_MIN_MS && t.abates >= TRECHO_MIN_ABATES;
    const r = (x) => Math.round(x * 100) / 100;
    return {
      slug: t.slug, ativoId: t.ativoId, tempoAtivoSeg: r(t.tempoMs / 1000), abates: t.abates, xpBase: t.xpBase, xpTreinador: t.xpTreinador, ouro: t.ouro, drops: t.drops,
      ondas: t.ondas, selvagensPorOnda: t.ondas ? r(t.spawns / t.ondas) : null, nivelMin: t.nivelMin, nivelMax: t.nivelMax, confiavel,
      porMinuto: confiavel ? { abates: r(t.abates / min), xpTreinador: r(t.xpTreinador / min), ouro: r(t.ouro / min), drops: r(t.drops / min) } : null,
    };
  }
  function fecharTrecho() {
    const t = L.trecho; L.trecho = null;
    if (!t || t.abates < 1) return;
    L.trechos.push(trechoResumo(t));
    while (L.trechos.length > TRECHOS_MAX) L.trechos.shift();
  }
  /** O trecho aberto agora: abre o primeiro e corta quando a caçada ou o pokémon ativo mudaram. Sem caçada e sem ativo conhecidos, não há trecho. */
  function trechoAtual(agora) {
    const slug = me && typeof me.huntSlug === 'string' && SLUG_VAL.test(me.huntSlug) ? me.huntSlug : '';
    const id = me && numOk(me.activeId) ? me.activeId : null;
    let t = L.trecho;
    if (t && (t.slug !== slug || t.ativoId !== id)) { fecharTrecho(); t = null; }
    if (!t) { if (!slug && id === null) return null; t = L.trecho = novoTrecho(slug, id, agora); }
    return t;
  }

  /** Os contadores da batalha: nada de guardar cada pacote. Formato PROVADO: { ev: [ {k:'spawn'|'ataque'|'morte', ...} ] }. */
  function contarBatalha(m, agora) {
    const c = L.batalha;
    if (!m || !Array.isArray(m.ev)) return;
    const tr = trechoAtual(agora);
    let spawnsNaMsg = 0;
    for (const e of m.ev.slice(0, 2000)) {
      if (!e || typeof e !== 'object' || typeof e.k !== 'string' || !/^[a-z]{2,20}$/.test(e.k)) continue;
      if (TIPO_PERIGO.test(e.k)) continue;
      const ek = EVENTOS_OK.has(e.k) ? e.k : 'outros'; // só os eventos provados têm nome; o resto soma em "outros"
      c.eventos[ek] = (c.eventos[ek] || 0) + 1;
      if (e.k === 'spawn') {
        c.spawns++; spawnsNaMsg++;
        if (tr) { tr.spawns++; if (numOk(e.level)) { tr.nivelMin = tr.nivelMin === null ? e.level : Math.min(tr.nivelMin, e.level); tr.nivelMax = tr.nivelMax === null ? e.level : Math.max(tr.nivelMax, e.level); } }
        if (numOk(e.level)) { c.nivelSoma += e.level; c.nivelMin = c.nivelMin === null ? e.level : Math.min(c.nivelMin, e.level); c.nivelMax = c.nivelMax === null ? e.level : Math.max(c.nivelMax, e.level); }
        if (numOk(e.maxHp)) { c.vidaMaxSoma += e.maxHp; c.vidaMaxMax = Math.max(c.vidaMaxMax, e.maxHp); }
      } else if (e.k === 'ataque') {
        if (e.por === 'jogador') { c.golpesJogador++; if (numOk(e.dano)) c.danoJogador += e.dano; } else c.ataquesOutros++;
      } else if (e.k === 'morte' && e.quem === 'selvagem') {
        c.abates++;
        if (tr) {
          if (!tr.primeiroVisto) { tr.primeiroVisto = true; tr.ultimoAbate = agora; } // o 1º abate é descartado: só marca o início
          else {
            const gap = agora - tr.ultimoAbate; tr.ultimoAbate = agora;
            // depois de uma pausa longa o abate é descartado junto com o tempo (como o 1º abate): contar o abate sem o tempo inflaria a taxa
            if (gap <= TRECHO_PAUSA_MS) {
              tr.tempoMs += gap;
              tr.abates++;
              if (numOk(e.xp)) tr.xpBase += e.xp;
              if (numOk(e.xpTreinador)) tr.xpTreinador += e.xpTreinador;
              if (numOk(e.ouro)) tr.ouro += e.ouro;
              if (Array.isArray(e.drops)) tr.drops += e.drops.length;
            }
          }
        }
        if (numOk(e.xp)) c.xpGanho += e.xp;
        if (numOk(e.xpTreinador)) c.xpTreinador += e.xpTreinador;
        if (numOk(e.xpPokemon)) c.xpPokemon += e.xpPokemon;
        if (numOk(e.ouro)) c.ouroGanho += e.ouro;
        if (c.ultimoAbate) {
          const d = agora - c.ultimoAbate, x = c.entreAbates;
          x.n++; x.somaMs += d; x.minMs = x.minMs === null ? d : Math.min(x.minMs, d); x.maxMs = x.maxMs === null ? d : Math.max(x.maxMs, d);
        }
        c.ultimoAbate = agora;
        if (Array.isArray(e.drops) && e.drops.length) { // formato do item NÃO confirmado: guarda como veio (filtrado)
          c.dropsVistos += e.drops.length;
          guardar('drops', 'batalha.morte', { slot: e.slot, nome: e.nome, drops: e.drops }, agora);
        }
      }
    }
    if (tr && spawnsNaMsg > 0) tr.ondas++;
  }

  /** Põe uma mensagem no anel do balde e aplica os tetos (do balde e o total): sai primeiro a mais antiga. */
  function guardar(balde, t, dados, agora) {
    const cfg = BALDES[balde], b = L.baldes[balde];
    if (!cfg || cfg.ring === 0) return;
    let limpo = lsanitize(dados, 0, { bucket: balde, cont: balde === 'drops', mask: false }), n = JSON.stringify(limpo).length;
    if (n > ITEM_CAP) { limpo = { cortado: true }; n = 16; }
    b.itens.push({ em: new Date(agora).toISOString(), t, n, dados: limpo });
    b.bytesGuardados += n;
    const total = () => Object.values(L.baldes).reduce((s, x) => s + x.bytesGuardados, 0);
    while (b.itens.length > cfg.ring || b.bytesGuardados > cfg.cap) b.bytesGuardados -= b.itens.shift().n;
    while (total() > TOTAL_CAP) {
      const maior = Object.values(L.baldes).filter((x) => x.itens.length).sort((x, y) => y.bytesGuardados - x.bytesGuardados)[0];
      if (!maior) break;
      maior.bytesGuardados -= maior.itens.shift().n;
    }
  }

  /** A amostra da batalha só leva eventos provados; o resto vira {k:'outro'}. */
  function filtrarBatalha(m) {
    if (!m || !Array.isArray(m.ev)) return { ev: [] };
    return { ev: m.ev.slice(0, 40).map((e) => (e && typeof e === 'object' && EVENTOS_OK.has(e.k) ? e : { k: 'outro' })) };
  }

  /** Pacote de batalha grande demais para o parse: conta os abates pelo marcador de morte PROVADO ({"k":"morte","quem":"selvagem"), linear, sem parse e sem guardar nada. */
  function contarAbatesPorVarredura(data, agora) {
    const re = /"k":"morte","quem":"selvagem"/g;
    let n = 0;
    while (n < 5000 && re.exec(data)) n++;
    if (!n) return;
    const c = L.batalha;
    const tr = trechoAtual(agora);
    if (tr) tr.parcial = true; // pacote grande lido sem detalhe: o trecho perde abates, entao nao serve para taxa
    c.abates += n;
    c.eventos.morte = (c.eventos.morte || 0) + n;
    c.ultimoAbate = agora;
  }

  function lerAmpla(t, data, m) {
    if (!/^[\w.\-]{1,40}$/.test(t) || TIPO_PERIGO.test(t)) return;
    const agora = clock.now();
    const conhecido = TIPOS_CONHECIDOS.has(t);
    const balde = conhecido ? TIPO_BALDE[t] : baldeDe(t);
    const len = data.length;
    const iso = new Date(agora).toISOString();
    if (conhecido) {
      const rec = L.tipos[t] || (L.tipos[t] = { balde, n: 0, bytes: 0, max: 0, primeira: iso, ultima: null });
      rec.n++; rec.bytes += len; if (len > rec.max) rec.max = len; rec.ultima = iso;
    } else if (balde === 'desconhecido') { // o NOME nunca é gravado: só o total (contagem, tamanho, horários)
      const d = L.desc;
      d.n++; d.bytes += len; if (len > d.max) d.max = len; if (!d.primeira) d.primeira = iso; d.ultima = iso;
    }
    const b = L.baldes[balde];
    b.n++; b.bytes += len;
    if (!conhecido) return; // conteúdo só de tipo provado
    const guarda = balde !== 'batalha' && BALDES[balde].ring > 0 && !SO_CONTAR.has(t);
    if (balde === 'batalha' && len > BATALHA_PARSE_MAX) { contarAbatesPorVarredura(data, agora); return; } // batalha grande: sem parse e sem amostra, so varredura barata dos abates
    if ((!guarda && balde !== 'batalha') || len > PARSE_MAX) return;
    if (len > PARSE_GRANDE && balde !== 'estado') return; // mensagem grande fora do estado: só conta
    if (!m) { try { m = JSON.parse(data); } catch { return; } }
    if (!m || typeof m !== 'object') return;
    const { t: _t, ...resto } = m;
    if (balde === 'batalha') {
      contarBatalha(resto, agora);
      if (agora - L.amostraBatalha >= BATALHA_AMOSTRA_MS) { L.amostraBatalha = agora; guardar('batalha', t, filtrarBatalha(resto), agora); }
      return;
    }
    guardar(balde, t, resto, agora);
  }

  /** O bloco `leitura` do instantâneo: contadores, baldes (anéis) e o índice de tipos. */
  function leituraSnapshot() {
    const c = L.batalha, x = c.entreAbates;
    const batalha = {
      abates: c.abates, xpGanho: c.xpGanho, xpTreinador: c.xpTreinador, xpPokemon: c.xpPokemon, ouroGanho: c.ouroGanho,
      danoJogador: c.danoJogador, golpesJogador: c.golpesJogador, ataquesOutros: c.ataquesOutros, dropsVistos: c.dropsVistos, eventos: c.eventos,
      selvagens: { vistos: c.spawns, nivelMin: c.nivelMin, nivelMax: c.nivelMax, nivelMedio: c.spawns ? +(c.nivelSoma / c.spawns).toFixed(1) : null, vidaMaxMedia: c.spawns ? Math.round(c.vidaMaxSoma / c.spawns) : null, vidaMaxMaior: c.vidaMaxMax },
      tempoEntreAbatesMs: { amostras: x.n, medio: x.n ? Math.round(x.somaMs / x.n) : null, min: x.minMs, max: x.maxMs },
    };
    const baldes = {};
    for (const [nome, b] of Object.entries(L.baldes)) baldes[nome] = { n: b.n, bytes: b.bytes, guardadosBytes: b.bytesGuardados, itens: b.itens };
    return {
      esquema: ESQUEMA_LEITURA, ativa: ampla, geradoEm: new Date(clock.now()).toISOString(),
      aviso: 'Chat, amigos, bloqueios e autenticação não são lidos (nem contados). Nomes de outros jogadores vêm como [jogador].',
      contadores: { batalha, medicao: { atual: trechoResumo(L.trecho), anteriores: L.trechos.slice() } }, baldes, indice: { tipos: L.tipos, desconhecido: L.desc },
      vocabularioSessao: { nomes: [...SESS.nomes].filter((x) => !V_NOMES.has(x)).slice(0, SESS_MAX), slugs: [...SESS.slugs].filter((x) => !V_SLUGS.has(x)).slice(0, SESS_MAX) },
    };
  }

  function setAmpla(on) {
    ampla = !!on;
    if (!ampla) limparLeitura();
  }
  function limparLeitura() {
    for (const k of Object.keys(L.tipos)) delete L.tipos[k];
    L.desc = novoDesc(); L.batalha = cont(); L.amostraBatalha = 0; L.trecho = null; L.trechos = [];
    SESS.nomes.clear(); SESS.itens.clear(); SESS.slugs.clear();
    for (const b of Object.keys(BALDES)) L.baldes[b] = { n: 0, bytes: 0, itens: [], bytesGuardados: 0 };
  }

  function onMessage(data) {
    if (!active || typeof data !== 'string') return;
    const head = /^\{"t":"([^"]*)"/.exec(data);
    if (!head) return;
    const t = head[1];
    // Chat, amigos, bloqueios, conversa e tipos com cara de autenticação: nem contados (a resposta de uma consulta ainda chega a quem a espera).
    const descartar = DISCARD_T.test(t);
    if (!descartar) { // campo antigo tiposDeMensagem: só tipo provado tem nome; o resto soma em "outros" (teto de 120 tipos e 40 caracteres)
      const nome = TIPOS_CONHECIDOS.has(t) && t.length <= 40 ? t : 'outros';
      if (nome in tipos || Object.keys(tipos).length < MAX_TIPOS) tipos[nome] = (tipos[nome] || 0) + 1;
    }
    if (pending && (pending.t === null || pending.t === t)) offerPending(data);
    if (descartar) return;
    const isState = t === 'welcome' || t === 'estado';
    if (!isState && !MARKET_T.test(t)) { // o resto só passa pela leitura ampla (que classifica pelo cabeçalho antes de ler)
      if (ampla) lerAmpla(t, data, null);
      return;
    }
    let m;
    try {
      m = JSON.parse(data);
    } catch {
      return;
    }
    if (ampla) { if (t === 'welcome') aprenderCatalogo(m); lerAmpla(t, data, m); }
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
        ring.push({ em: new Date().toISOString(), dados: sanitize(ehVitrine(m) ? vitrineParaAnel(rest) : semPessoas(rest)) });
        if (ring.length > 6) ring.shift();
      }
      if (ehVitrine(m)) lerVitrine(m);
    }
  }

  // =====================================================================================================================
  // ANÚNCIOS QUE A PESSOA VIU (só leitura). Quando ela abre as ofertas de uma espécie no mercado, o jogo manda uma lista `market`/`vitrine`;
  // aqui só se guarda uma cópia REDUZIDA por lista permitida de campos (a ficha do pokémon e o preço). Vendedor, id do vendedor, quem
  // capturou, apelido, comprador e favoritos nunca entram, nem no anel de mensagens de mercado. Nada é enviado ao jogo por esta parte.
  // =====================================================================================================================
  const VITRINE_MAX = 50; // linhas guardadas (o jogo manda até 24 por página)
  const IV_ORDEM = ['hp', 'atk', 'def', 'spAtk', 'spDef', 'speed'];
  const REFINO_ORDEM = ['hp', 'atk', 'def', 'spAtk', 'spDef'];
  const NOME_ANUNCIO = /^[\p{L}\p{N}][\p{L}\p{N} .'+\-:♀♂]{0,39}$/u; // nome de espécie (inclui Nidoran com símbolo)
  let vitrine = null; // { em, pagina, total, linhas } da última lista vista (só na memória, some em stop)
  const ehVitrine = (m) => !!m && typeof m === 'object' && m.t === 'market' && m.aba === 'vitrine' && Array.isArray(m.linhas);
  /** Vitrine no anel de mensagens: só a cópia reduzida por lista PERMITIDA (a mesma da tela); nada que não esteja na lista passa, qualquer que seja o nome da chave. */
  function vitrineParaAnel(rest) {
    const linhas = [];
    for (const l of Array.isArray(rest.linhas) ? rest.linhas : []) {
      if (linhas.length >= VITRINE_MAX) break;
      const r = reduzirAnuncio(l);
      if (r) linhas.push(r);
    }
    return { aba: 'vitrine', pagina: numOuNulo(rest.pagina), total: numOuNulo(rest.total), linhas };
  }
  /** Outras telas do mercado (busca por vendedor, histórico...): cópia sem nenhuma chave de pessoa em qualquer nível (comparação sem maiúsculas/acentos/separadores). */
  const PESSOA_ANEL = /caughtby|caughtbyid|favorit|vendedor|seller|comprador|buyer|nick|apelido|dono|owner/;
  function semPessoas(v, d = 0) {
    if (v === null || typeof v !== 'object' || d > 8) return v;
    if (Array.isArray(v)) return v.map((x) => semPessoas(x, d + 1));
    const out = {};
    for (const k of Object.keys(v)) { const c = nk(k); if (PERSON_NORM.test(c) || PESSOA_ANEL.test(c)) continue; out[k] = semPessoas(v[k], d + 1); }
    return out;
  }
  const numOuNulo = (x) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 && x < 1e15 ? x : null);
  function conjunto(o, chaves) {
    if (!o || typeof o !== 'object') return null;
    const out = {};
    for (const k of chaves) { const v = numOuNulo(o[k]); if (v === null) return null; out[k] = v; } // incompleto: não inventa, descarta o grupo
    return out;
  }
  /** Uma linha da lista → só os campos permitidos; null se não for um pokémon com ficha legível. */
  function reduzirAnuncio(l) {
    if (!l || typeof l !== 'object' || l.tipo !== 'pokemon') return null;
    const f = l.ficha;
    if (!f || typeof f !== 'object' || typeof f.nome !== 'string' || !NOME_ANUNCIO.test(f.nome)) return null;
    if (typeof l.estado === 'string' && l.estado !== 'aberto') return null; // vendido, cancelado ou expirado: não é anúncio para comprar
    const ficha = { nome: f.nome };
    for (const k of ['id', 'speciesId', 'level', 'quality', 'potencia']) { const v = numOuNulo(f[k]); if (v !== null) ficha[k] = v; }
    for (const k of ['shiny', 'tmAoe']) if (typeof f[k] === 'boolean') ficha[k] = f[k];
    if (typeof f.tmElemental === 'string' && ELEMENTOS.has(f.tmElemental)) ficha.tmElemental = f.tmElemental;
    const ivs = conjunto(f.ivs, IV_ORDEM); if (ivs) ficha.ivs = ivs;
    const refino = conjunto(f.refino, REFINO_ORDEM); if (refino) ficha.refino = refino;
    return {
      id: numOuNulo(l.id), pokemonId: numOuNulo(l.pokemonId), preco: numOuNulo(l.preco),
      moeda: l.moeda === 'gold' || l.moeda === 'orb' ? l.moeda : null, estado: l.estado === 'aberto' ? 'aberto' : null, ficha,
    };
  }
  function lerVitrine(m) {
    const linhas = [];
    for (const l of m.linhas) {
      if (linhas.length >= VITRINE_MAX) break;
      const r = reduzirAnuncio(l);
      if (r) linhas.push(r);
    }
    vitrine = { em: new Date().toISOString(), pagina: numOuNulo(m.pagina), total: numOuNulo(m.total), linhas };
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
    // Passou do limite: tira o maior bloco (estado, mercado, tipos...) até caber; o depósito tem arquivo próprio. Bloco já cortado não conta
    // de novo (sem isso um bloco gigante já cortado travava o laço); sem bloco para cortar, para.
    const cortado = (x) => typeof x === 'string' && x.startsWith('[cortado');
    const holders = (o, f) => o && typeof o === 'object' ? Object.keys(o).map((k) => [f(o[k]), o, k]) : [];
    const len = (x) => JSON.stringify(x).length;
    for (let volta = 0; volta < 10000 && JSON.stringify(obj).length > BUDGET; volta++) {
      const blocks = [
        ...holders(obj.estado, len), ...holders(obj.mercado.mensagens, len), ...holders(obj.mercado.http, len), ...holders(obj.mercado.welcome, len),
        ...holders(obj.tiposDeMensagem, len), ...holders(obj, len).filter((x) => ['chavesNaoGravadas', 'streamersOficiais', 'tiposDeMensagem'].includes(x[2])),
      ].filter((x) => !cortado(x[1][x[2]]));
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
      chavesNaoGravadas: [...seenKeys].filter((k) => !allowedKey(k) && !['pokemons', 'pkMud', 'pkFora', 'cheio'].includes(k) && !SECRET_KEY.test(k) && !SOCIAL_KEY.test(k)).sort(),
      pokemonsNoDeposito: dep.total,
      tiposDeMensagem: tipos,
      streamersOficiais: { twitch: officialSite(official.twitch), kick: officialSite(official.kick) },
    });
    const base = ampla ? { conta, deposito: dep, leitura: leituraSnapshot() } : { conta, deposito: dep };
    if (vitrine && vitrine.linhas.length) base.anuncios = vitrine; // fora do corte de tamanho: pequeno e já reduzido
    return JSON.stringify(base);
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
    vitrine = null;
    limparLeitura();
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

  const api = { setAmpla, leituraSnapshot, lsanitize, fit, TIPOS_CONHECIDOS, nk, DISCARD_T, BALDES, TOTAL_CAP, stop, start, officialSite, snapshot, sanitize, onMessage, merge, ALLOWED_STATE, SECRET_KEY, allowedKey,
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
