// Leitura total do assistente (SÓ NAVEGAR E LER): abre telas do jogo, troca de aba, rola, lê o que está desenhado e fecha.
// Só entra na página com a pílula "Leitura" ligada (desligada por padrão) e com o Modo assistente ligado. Nunca compra, vende,
// anuncia, move pokémon nem confirma nada: cada clique sai de uma TABELA FECHADA de seletores (a pessoa que pede só escolhe nomes
// da tabela, nunca um seletor) e passa antes por uma LISTA DE VETO que vence a tabela (botões de ação do jogo, texto de ação).
// Ritmo: no máximo 20 cliques por minuto. A pessoa vence: qualquer clique ou tecla dela (isTrusted) para tudo e fecha o que abrimos.
// Enquanto trabalha mostra uma faixa roxa com o botão Parar e, depois de 90 s sem passo novo, fecha sozinho.
(() => {
  const isPage = typeof window !== 'undefined' && typeof document !== 'undefined';
  if (isPage && window.top !== window) return;
  // Só no jogo (pokeidle.io e subdomínios; o C# troca a marca TESTE por deck.test só no autoteste): em qualquer outro site o script não faz nada.
  if (isPage && !(/^(.+\.)?pokeidle\.io$/.test(location.hostname)/*TESTE*/)) return;
  if (isPage && window.__deckLeitura) { window.__deckLeitura.start(); return; }

  const CLIQUES_MIN = 20;
  const OCIOSO_MS = 90000;
  const ESPERA_ABRIR_MS = 5000;
  const PAUSA_MS = 1800; // o jogo carrega cada tela por mensagem: 2 a 3,5 s depois do clique (levantamento com uma conta de teste)
  const MAX_LINHAS = 30;

  let active = false;
  let parando = false;
  let trabalhando = false; // um passo está rodando (entre o clique e a tela abrir a pilha ainda pode estar vazia)
  let doc = isPage ? document : null;
  let clock = { now: () => Date.now(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };
  const clicks = []; // horas dos últimos cliques
  const sujas = new Set(); // campos de busca preenchidos por nós (voltam a vazio ao fechar, trocar de tela ou parar)
  const abertos = []; // o que ESTE script abriu, na ordem: { alvo, fecha: 'seletor do fechar', toggle? }
  let ociosoTimer = null;
  let faixa = null;

  const ACOES = ['abrir', 'aba', 'rolar', 'pagina', 'ler', 'ofertas', 'ficha', 'comparar', 'fechar', 'buscar', 'capturar'];

  // ---------- A TABELA (permissão): só estes cliques existem ----------
  // abrir: botão que abre; vis: o que aparece quando abriu; fecha: botão de fechar; abas: nome -> seletor; rolagem: o que rola.
  const ALVOS = {
    mercado: {
      abrir: 'nav.menu-topo button[data-modal="community"]', dentro: 'nav.menu-topo', vis: '#modal', fecha: '#modal-fechar', modal: true,
      abas: {
        pokemon: 'button.cm-filtro[data-tipo="pokemon"]', item: 'button.cm-filtro[data-tipo="item"]', leilao: 'button.cm-filtro[data-tipo="leilao"]',
        todas: 'button.cm-moeda[data-moeda-filtro="todas"]', gold: 'button.cm-moeda[data-moeda-filtro="gold"]', orb: 'button.cm-moeda[data-moeda-filtro="orb"]',
        voltar: 'button.cm-esp-voltar',
      },
      rolagem: '#cm-lista', pag: '#cm-paginas',
    },
    market: {
      abrir: 'nav.menu-topo button[data-modal="market"]', dentro: 'nav.menu-topo', vis: '#modal', fecha: '#modal-fechar', modal: true,
      abas: { comprar: 'button.cmp-op[data-aba="compra"]', vender: 'button.cmp-op[data-aba="pokemons"]' },
      rolagem: '#modal-corpo',
    },
    bag: {
      abrir: '#btn-bolsa', dentro: 'body', vis: '#bolsa-corpo', fecha: '#modal-fechar', modal: true, // a Mochila abre dentro do #modal (conferido numa conta de teste)
      abas: {
        treinador: '#bolsa-corpo [data-aba="treinador"]', raros: '#bolsa-corpo [data-aba="raros"]', pedras: '#bolsa-corpo [data-aba="pedras"]',
        skins: '#bolsa-corpo [data-aba="skins"]', colecao: '#bolsa-corpo [data-aba="colecao"]', bestiario: '#bolsa-corpo [data-aba="bestiario"]',
      },
      rolagem: '#bolsa-corpo',
    },
    calculadora: {
      abrir: '#btn-calculadora', dentro: 'body', vis: '#calc', fecha: '#calc-fechar',
      abas: { comparar: 'button.calc-aba[data-calc-aba="comparar"]', nota: 'button.calc-aba[data-calc-aba="nota"]' },
      rolagem: '#calc',
    },
  };
  // Cliques que abrem a ficha e a comparação (a partir de uma lista ou de uma ficha aberta).
  const FICHA = {
    mercado: 'div.cm-card.poke:not(.cm-card-especie) button.cm-ficha',
    market: 'button.mk-ficha-btn',
  };
  const OFERTAS = 'div.cm-card-especie button.cm-btn.comprar'; // só vale se o texto for exatamente "Ver ofertas"
  const COMPARAR = { a: '#fi-comp-a', b: '#fi-comp-b' };
  // Ficha de um pokémon do TIME (painel Equipe da tela principal, 5 botões "i"): é só leitura, abre #ficha.
  const FICHA_EQUIPE = 'button.pl-ficha';
  // Campos de BUSCA que a Leitura pode preencher (digitar numa busca é navegação: filtra a lista, não compra nada). Tabela fechada: a
  // pessoa que pede só escolhe o alvo; o texto é limpo (letras, números, espaço, ponto, apóstrofo, hífen; até 30 caracteres).
  const BUSCAS = { mercado: '#cm-busca', market: '#mk-pk-busca' };
  const FECHA_FICHA = '#ficha-fechar';
  const FECHA_CALC = '#calc-fechar';
  const PAGINA = { prox: 'button.cm-pag[data-ir="1"]', ant: 'button.cm-pag[data-ir="-1"]' };

  // ---------- A LISTA DE VETO (vence a tabela) ----------
  const VETO_SEL = [
    '.mk-acao', '.mk-max', '.mk-atalho', '.mk-passo', '.mk-colecao', '.mk-autovenda-bt', '.mk-autocol-bt',
    '#cm-anunciar', '#cm-deposito', '#cm-withdraw', '.cm-fav', '[data-fav]', '[data-fav-especie]', '.cm-dm', '.cm-mute',
    '.loja-btn', '.ps-resgatar', '.boss-desafiar', '.ml-linha', '.csm-ver-anuncio', '.rk-cta', '.pf-vt-mais',
    '#fi-mega', '#fi-baixar-nv', '#btn-refino-pk', '#ficha-menu', '#ficha-compartilhar', '#btn-compartilhar-pk', '#fi-gpt',
    '#dex-gpt', '#dex-csv', '#wk-gpt', '#ir-centro', '#centro-depot', '#pvp-fila-bt', '#pvp-auto-fila', '#trr-entrar',
    '#amigos-add', '#amigos-remover', '#ps-hud-premium', '#ps-comprar-vip', '#loja-comprar-diamantes', '#guild-editar-time',
    '#gld-boost-bt', '#pf-excluir-conta', '#pf-sair-todos', '#pf-trocar-senha', '#pf-trocar-email', '#modal-extra', '[data-nova-pasta]',
    '.cm-botoes button:not(.cm-ficha)',
    'input', 'select', 'textarea', 'a[href]', '[type="submit"]', '[type="checkbox"]', '[contenteditable]',
  ];
  // Texto de ação (sem acento, minúsculo). Vale para qualquer botão que não esteja na tabela de navegação com `navega: true`.
  const VETO_TEXTO = /\b(comprar|compra rapida|vender|anunciar|anuncie|confirmar|confirme|aceitar|desafiar|inscrever|entrar|resgatar|liberar|usar|equipar|refinar|evoluir|mega|reduzir|mover|doar|enviar|saque|deposito|trocar|sair|excluir|remover|cacar|copiar|baixar|compartilhar|dm|mute|favoritar|pagar|cancelar|aposta|apostar)\b/;

  const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const txt = (el) => (el ? String(el.textContent || '').replace(/\s+/g, ' ').trim() : '');

  /** "Ver ofertas" tem a classe `comprar` mas só abre as ofertas da espécie: é o único `comprar` liberado. */
  function ehVerOfertas(el) {
    return !!el && el.matches && el.matches(OFERTAS) && semAcento(txt(el)) === 'ver ofertas';
  }

  /**
   * Veto por contexto: devolve o motivo (texto) ou null. `navega` = o seletor da tabela é um botão de navegação conhecido
   * (menu, aba, ficha, fechar): só ele fica livre do veto por TEXTO ("Vender" é nome de aba do Market). O veto por seletor nunca é perdoado.
   */
  function veto(el, navega) {
    if (!el || !el.matches) return 'elemento ausente';
    const verOf = ehVerOfertas(el);
    for (const s of VETO_SEL) {
      if (verOf && s === '.cm-botoes button:not(.cm-ficha)') continue;
      let casa = false;
      try { casa = el.matches(s); } catch { casa = false; }
      if (casa) return 'botão de ação do jogo (' + s + ')';
    }
    if (el.matches('.comprar, [class*="comprar"]') && !ehVerOfertas(el)) return 'botão de comprar (.comprar)';
    let anc = el.parentElement;
    for (let i = 0; anc && i < 12; i++, anc = anc.parentElement) {
      if (anc.matches && anc.matches('.mk-acao, .cm-botoes, #cm-anunciar, [role="alertdialog"], form, .confirmar, .modal-confirma')) {
        if (anc.matches('.cm-botoes') && (el.matches('button.cm-ficha') || verOf)) continue;
        return 'dentro de um bloco de ação/confirmação (' + (anc.className || anc.tagName) + ')';
      }
    }
    if (!navega) {
      const t = semAcento(txt(el) + ' ' + (el.getAttribute ? el.getAttribute('aria-label') || '' : ''));
      const m = VETO_TEXTO.exec(t);
      if (m) return 'texto de ação (' + m[1] + ')';
    }
    return null;
  }

  // ---------- utilidades de página ----------
  const q = (sel) => (doc ? doc.querySelector(sel) : null);
  const qa = (sel) => (doc ? Array.from(doc.querySelectorAll(sel)) : []);

  function visivel(el) {
    if (!el) return false;
    if (!isPage || doc !== document) return !el.__oculto;
    if (el.classList && el.classList.contains('hidden')) return false;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    return el.offsetHeight > 0 || el.getClientRects().length > 0;
  }

  async function esperar(cond, ms) {
    const fim = clock.now() + ms;
    while (clock.now() < fim) {
      if (parando) return false;
      if (cond()) return true;
      await clock.sleep(150);
    }
    return cond();
  }

  /** Como `esperar`, mas ignora o Parar (fechar é a volta ao estado anterior). */
  async function esperarFechar(cond, ms) {
    const fim = clock.now() + ms;
    while (clock.now() < fim) { if (cond()) return true; await clock.sleep(150); }
    return cond();
  }

  /** Telas do jogo abertas pela PESSOA (não por nós): se existir, não mexemos. */
  function telaDaPessoa() {
    const nossas = new Set(abertos.map((a) => a.vis));
    for (const sel of ['#modal', '#ficha', '#calc', '#guild', '#perfil', '#bolsa-corpo']) {
      if (nossas.has(sel)) continue;
      if (visivel(q(sel))) return sel;
    }
    return null;
  }

  function cliqueOk(agora) {
    while (clicks.length && agora - clicks[0] > 60000) clicks.shift();
    return clicks.length < CLIQUES_MIN;
  }

  /**
   * O ÚNICO jeito de clicar. `sel` vem da tabela (nunca do pedido); aqui: veto, ritmo, dentro do lugar esperado, não desabilitado.
   * Devolve { ok:true } ou { ok:false, recusado }.
   */
  function clicar(sel, opc = {}) {
    if (parando && !opc.fechamento) return { ok: false, recusado: 'parado pela pessoa (botão Parar)' };
    const lista = opc.indice != null ? qa(sel) : null;
    const el = lista ? lista[opc.indice] : q(sel);
    if (!el) return { ok: false, recusado: 'não achei o botão esperado na tela (' + sel + '): o jogo mudou ou a tela não é a esperada' };
    const v = veto(el, !!opc.navega);
    if (v) return { ok: false, recusado: 'vetado: ' + v };
    if (opc.dentro && !(el.closest && el.closest(opc.dentro))) return { ok: false, recusado: 'o botão não está dentro de ' + opc.dentro };
    if (el.disabled || (el.getAttribute && el.getAttribute('aria-disabled') === 'true')) return { ok: false, recusado: 'botão desabilitado' };
    const agora = clock.now();
    // Todo clique entra na conta do limite por minuto, inclusive os de fechar. Abrir/navegar é recusado no limite; FECHAR o que
    // abrimos nunca é recusado (senão a tela ficaria aberta para a pessoa), mas conta, e por isso segura os próximos pedidos.
    if (!opc.fechamento && !cliqueOk(agora)) return { ok: false, recusado: `limite de ${CLIQUES_MIN} cliques por minuto` };
    clicks.push(agora);
    el.click();
    return { ok: true, el };
  }

  /** Texto de busca limpo: só letras, números, espaço, ponto, apóstrofo e hífen, até 30 caracteres. */
  function limparBusca(t) {
    return String(t == null ? '' : t).replace(/[^\p{L}\p{N} .'\-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 30);
  }

  /**
   * O ÚNICO jeito de digitar: só nos campos de BUSCA da tabela (BUSCAS), com o texto limpo e o mesmo ritmo dos cliques. Não dá Enter, não
   * envia formulário (o veto de `input` vale para clique; aqui só a tabela fechada). Devolve { ok:true, texto } ou { ok:false, recusado }.
   */
  function digitar(sel, texto, opc = {}) {
    if (parando && !opc.fechamento) return { ok: false, recusado: 'parado pela pessoa (botão Parar)' };
    if (!Object.values(BUSCAS).includes(sel)) return { ok: false, recusado: 'campo não permitido para digitar' };
    const el = q(sel);
    if (!el) return { ok: false, recusado: 'não achei o campo de busca na tela (' + sel + '): o jogo mudou ou a tela não é a esperada' };
    if (el.disabled || (el.getAttribute && el.getAttribute('readonly') !== null && el.getAttribute('readonly') !== undefined)) return { ok: false, recusado: 'campo de busca desabilitado' };
    const agora = clock.now();
    if (!opc.fechamento && !cliqueOk(agora)) return { ok: false, recusado: `limite de ${CLIQUES_MIN} ações por minuto` };
    clicks.push(agora); // limpar a busca ao fechar também conta
    const limpo = limparBusca(texto);
    try {
      const proto = isPage && typeof HTMLInputElement !== 'undefined' ? HTMLInputElement.prototype : null;
      const setter = proto && Object.getOwnPropertyDescriptor(proto, 'value') && Object.getOwnPropertyDescriptor(proto, 'value').set;
      if (setter && el instanceof HTMLInputElement) setter.call(el, limpo); else el.value = limpo;
      if (typeof el.dispatchEvent === 'function' && typeof Event !== 'undefined') {
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
    } catch (e) { return { ok: false, erro: 'não consegui preencher a busca: ' + String((e && e.message) || e).slice(0, 80) }; }
    if (limpo) sujas.add(sel); else sujas.delete(sel);
    return { ok: true, texto: limpo };
  }

  /** Devolve a vazio TODA busca que a Leitura preencheu (a tela pode ter sumido por fora; o texto não pode ficar para a pessoa). */
  function limparSujas() {
    for (const sel of Array.from(sujas)) {
      const el = q(sel);
      if (!el) { sujas.delete(sel); continue; }
      if (String(el.value || '') === '') { sujas.delete(sel); continue; }
      digitar(sel, '', { fechamento: true });
      sujas.delete(sel);
    }
  }

  // ---------- faixa roxa + Parar ----------
  function mostrarFaixa() {
    if (!isPage || doc !== document || faixa) return;
    try {
      faixa = document.createElement('div');
      faixa.id = 'deck-leitura-faixa';
      faixa.setAttribute('role', 'status');
      faixa.style.cssText = 'position:fixed;top:0;left:50%;transform:translateX(-50%);z-index:2147483647;background:#6d28d9;color:#fff;font:13px/1.2 system-ui,sans-serif;padding:6px 10px;border-radius:0 0 8px 8px;display:flex;gap:10px;align-items:center;box-shadow:0 2px 8px rgba(0,0,0,.4)';
      const t = document.createElement('span');
      t.textContent = 'Assistente lendo, só olhando';
      const b = document.createElement('button');
      b.id = 'deck-leitura-parar';
      b.type = 'button';
      b.textContent = 'Parar';
      b.style.cssText = 'background:#fff;color:#4c1d95;border:0;border-radius:5px;padding:3px 10px;font:600 12px system-ui,sans-serif;cursor:pointer';
      b.addEventListener('click', () => { parar('botão Parar'); });
      faixa.append(t, b);
      document.documentElement.appendChild(faixa);
    } catch { faixa = null; }
  }
  function esconderFaixa() {
    try { if (faixa && faixa.remove) faixa.remove(); } catch { }
    faixa = null;
  }
  function renovarOcioso() {
    if (!isPage || doc !== document) return;
    if (ociosoTimer) clearTimeout(ociosoTimer);
    ociosoTimer = setTimeout(() => { fecharTudo().catch(() => { }); }, OCIOSO_MS);
  }

  /** A pessoa vence: clique ou tecla de verdade (isTrusted) enquanto algo está aberto por nós. O clique no Parar já é tratado à parte. */
  function pessoaMexeu(e) {
    if (!e.isTrusted || !(abertos.length || trabalhando)) return;
    if (e.target && e.target.id === 'deck-leitura-parar') return;
    parar('a pessoa mexeu na tela');
  }

  // ---------- fechar (restaura o que abrimos, na ordem inversa) ----------
  async function fecharUm(a) {
    // A busca que digitamos volta ao vazio sempre, mesmo se a tela já sumiu por fora (a lista do jogo não fica filtrada para a pessoa).
    limparSujas();
    if (!visivel(q(a.vis))) return true;
    const r = clicar(a.fecha, { navega: true, fechamento: true });
    if (!r.ok) return false;
    const fechou = await esperarFechar(() => !visivel(q(a.vis)), ESPERA_ABRIR_MS);
    return fechou;
  }

  // Uma rodada de fechamento por vez: um segundo pedido (Parar apertado de novo, ociosidade, fechar tudo) espera a que já roda.
  let fechandoP = null;
  function fecharTudo() {
    if (!fechandoP) fechandoP = fecharTudoImpl().finally(() => { fechandoP = null; });
    return fechandoP;
  }
  async function fecharTudoImpl() {
    const falhou = [];
    while (abertos.length) {
      const a = abertos[abertos.length - 1];
      let ok = await fecharUm(a);
      if (!ok) { await clock.sleep(800); ok = await fecharUm(a); }
      abertos.pop();
      if (!ok) falhou.push(a.alvo);
    }
    limparSujas();
    esconderFaixa();
    if (ociosoTimer) { clearTimeout(ociosoTimer); ociosoTimer = null; }
    return { restaurou: falhou.length === 0, falhou };
  }

  function parar(motivo) {
    parando = true;
    const f = fecharTudo().catch(() => { });
    return f;
  }

  // ---------- leitura (só texto estruturado do que está na tela) ----------
  function numero(s) {
    const m = /(\d[\d.,]*)\s*(mil|mi|bi|k|m|b)?(?![a-zÀ-ſ])/i.exec(String(s || ''));
    if (!m) return null;
    let t = m[1].replace(/[.,]$/, '');
    if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
    else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
    let n = parseFloat(t);
    if (!Number.isFinite(n)) return null;
    // O jogo abrevia números grandes ("2,6 mi", "24M", "3 mil"): vira o número inteiro.
    const suf = (m[2] || '').toLowerCase();
    if (suf === 'mil' || suf === 'k') n *= 1e3;
    else if (suf === 'mi' || suf === 'm') n *= 1e6;
    else if (suf === 'bi' || suf === 'b') n *= 1e9;
    return Math.round(n * 1000) / 1000;
  }
  const dividir = (a, b) => (a != null && b ? Math.round((a / b) * 100) / 100 : null);

  // Moedas (conferido na wiki do jogo): "orb" do jogo = Gema do Mercado da Comunidade (a gema vermelha, RMT: entra e sai em USDT);
  // "gold" = Coins/ouro. A gema AZUL é o Diamante (campo `diamonds`), comprado com Pix/cartão, que NÃO se vende no mercado. Sem conversão entre elas.
  const MOEDA_GEMA = 'gema vermelha (RMT)';
  const MOEDA_GOLD = 'gold';
  const LEGENDA_MOEDAS = 'gold = ouro; gema vermelha (RMT) = orb do jogo, vira USDT; gema azul = diamante da loja (comprado), não aparece no mercado; não há conversão entre as moedas';

  function lerListaMercado() {
    const cartoes = qa('div.cm-card.poke:not(.cm-card-especie)').slice(0, MAX_LINHAS);
    const linhas = cartoes.map((c, i) => {
      const preco = c.querySelector('.cm-preco');
      const bruto = preco ? (preco.getAttribute('title') || txt(preco)) : '';
      const moeda = preco && (preco.querySelector('.orb, [class*="orb"], img[alt*="gema" i], img[alt*="orb" i]') || /orb|gema/i.test(preco.className || '')) ? MOEDA_GEMA : MOEDA_GOLD;
      const nota = numero(txt(c.querySelector('.pk-selo-n')));
      const precoN = numero(bruto);
      return {
        n: i + 1, nome: txt(c.querySelector('.cm-nome')), nivel: numero((/Nv\s*(\d[\d.]*)/i.exec(txt(c.querySelector('.cm-sub'))) || [])[1]),
        potencia: numero(txt(c.querySelector('.cm-pot'))), iv: numero(txt(c.querySelector('.pk-selo-iv'))),
        qualidade: numero(txt(c.querySelector('.pk-selo-q'))), nota, preco: precoN, moeda, dias: txt(c.querySelector('.cm-duracao')) || null,
        retido: !!c.querySelector('.cm-retencao'),
        // Só divisão explícita, nunca fórmula do jogo: preço dividido pela Nota do jogo (mesma moeda na mesma linha).
        precoPorNota: dividir(precoN, nota),
      };
    });
    if (linhas.length) return { modo: 'ofertas', linhas, paginas: txt(q('#cm-paginas')) || null, moedas: LEGENDA_MOEDAS, derivado: 'precoPorNota = preço ÷ Nota, divisão simples, não é fórmula do jogo; só compare na mesma moeda' };
    const especies = qa('div.cm-card-especie').slice(0, MAX_LINHAS).map((c, i) => {
      const p = c.querySelectorAll('.cm-preco');
      const gold = Array.from(p).find((x) => !/orb/.test(x.className || ''));
      const gema = Array.from(p).find((x) => /orb/.test(x.className || ''));
      return { n: i + 1, nome: txt(c.querySelector('.cm-nome-txt')) || txt(c.querySelector('.cm-nome')), ofertas: numero(txt(c.querySelector('.cm-sub'))), p5: !!c.querySelector('.cm-pot.p5'),
        aPartirGold: gold ? numero(gold.getAttribute('title') || txt(gold)) : null, aPartirGemaVermelha: gema ? numero(gema.getAttribute('title') || txt(gema)) : null };
    });
    return { modo: 'especies', linhas: especies, paginas: txt(q('#cm-paginas')) || null, moedas: LEGENDA_MOEDAS };
  }

  function lerListaMarket() {
    const fichas = qa('button.mk-ficha-btn').slice(0, MAX_LINHAS);
    const linhas = fichas.map((b, i) => {
      let linha = b.parentElement;
      for (let k = 0; linha && k < 4 && txt(linha).length < 25; k++) linha = linha.parentElement;
      const t = txt(linha).slice(0, 200);
      const pega = (re) => { const m = re.exec(t); return m ? numero(m[1]) : null; };
      return { n: i + 1, linha: t, nivel: pega(/Nv\s*(\d[\d.]*)/i), potencia: pega(/\bP\s*(\d)\b/), iv: pega(/\bIV\s*(\d+)/i), qualidade: pega(/\bQ\s*([\d.,]+)/i), nota: pega(/\bN\s*([\d.,]+)/i) };
    });
    return { modo: 'depot-npc', linhas };
  }

  function lerFicha() {
    const f = q('#ficha');
    if (!visivel(f)) return { erro: 'não há ficha aberta' };
    const t = txt(f);
    const pega = (re) => { const m = re.exec(t); return m ? numero(m[1]) : null; };
    const stats = qa('#ficha .fi-stat-nome').slice(0, 8).map((n) => {
      const linha = n.parentElement;
      return { stat: txt(n), valor: numero(txt(linha && linha.querySelector('.fi-stat-num'))), iv: numero(txt(linha && linha.querySelector('.fi-iv'))) };
    });
    return {
      nome: txt(q('#ficha .fi-nome')), nivel: pega(/Nv\.?\s*(\d[\d.]*)/i), nota: numero(txt(q('#ficha .fi-nota-num'))),
      poderPvE: pega(/Poder no PvE\D*([\d.,]+\s*(?:mil|mi|bi|k|m|b)?)/i), poderPvP: pega(/Poder no PvP\D*([\d.,]+\s*(?:mil|mi|bi|k|m|b)?)/i), hpCombate: pega(/HP de combate\D*([\d.,]+)/i),
      poderPvERotulo: (/Poder no PvE\D*([\d.,]+\s*(?:mil|mi|bi|k|m|b)?)/i.exec(t) || [])[1] || null,
      // "Ranking: ⚔ N" da ficha = o ⚔ do ranking (nível x 10 x score; é o campo `poder` do depósito). PvE e PvP são outras medidas (wiki do jogo, capítulo Nota).
      poderRanking: pega(/Ranking\s*:?\s*\D{0,3}([\d.,]+\s*(?:mil|mi|bi|k|m|b)?)/i),
      poderLegenda: 'poderRanking = "Ranking: ⚔" da ficha (confirmado: é o campo poder do arquivo de depósito; a ficha e o depósito podem diferir um pouco se o nível mudou entre a leitura de um e do outro); poderPvE = força de luta na caça; poderPvP = força no PvP (nível comprimido acima de 150); o ⚔ do Comparar é do duelo e não se mistura com estes',
      ivTotal: pega(/(\d+)\s*\/\s*192/), potencia: pega(/\bP\s*([1-5])\b/), qualidade: pega(/Qualidade\D*([\d.,]+)/i), stats,
    };
  }

  /**
   * Quem venceu no Comparar do jogo e com quanto, LIDO DA TELA: a marca `venc`/`perde` do lado (placa ou detalhe) e os dois percentuais
   * (elementos de folha que são só "NN%" dentro dos blocos calc-comp), com o título "X vence ~NN% dos duelos" como confirmação.
   * vencedor: "A" | "B" | "empate" | null (null = comparação incompleta ou a tela não deixa claro). percentual = o do vencedor (ou 50 no empate).
   */
  function vencedorDaTela(titulo) {
    // Nomes reais da tela (conferidos numa conta de teste): barra `.calc-cabo` com `b.calc-cabo-pa` / `b.calc-cabo-pb` ("0%" e "100%") e classe
    // `vence-a`/`vence-b`; o lado vencedor também leva a classe `vence` (palco `.calc-comp-palco.lado-x` e detalhe `.calc-comp-det.lado-x`).
    const pct = (sel) => { const m = /^\s*(\d{1,3}(?:[.,]\d+)?)\s*%/.exec(txt(q(sel))); return m ? parseFloat(m[1].replace(',', '.')) : null; };
    const pA = pct('#calc .calc-cabo-pa');
    const pB = pct('#calc .calc-cabo-pb');
    const cabo = q('#calc .calc-cabo');
    const marca = (sel) => { const el = q(sel); return !!(el && el.matches && el.matches('.vence')); };
    const marcaA = marca('#calc .calc-comp-det.lado-a') || marca('#calc .calc-comp-palco.lado-a') || !!(cabo && cabo.matches('.vence-a'));
    const marcaB = marca('#calc .calc-comp-det.lado-b') || marca('#calc .calc-comp-palco.lado-b') || !!(cabo && cabo.matches('.vence-b'));
    const t = semAcento(titulo || '');
    const dTitulo = /vence\s*~?\s*(\d{1,3}(?:[.,]\d+)?)\s*%/.exec(t);
    const pTitulo = dTitulo ? parseFloat(dTitulo[1].replace(',', '.')) : null;
    const equilibrado = /equilibrado/.test(t);
    let vencedor = null;
    if (equilibrado) vencedor = 'empate';
    else if (marcaA && !marcaB) vencedor = 'A';
    else if (marcaB && !marcaA) vencedor = 'B';
    else if (pA != null && pB != null) vencedor = pA > pB ? 'A' : pB > pA ? 'B' : 'empate';
    let percentual = pTitulo;
    if (percentual == null && pA != null && pB != null) percentual = vencedor === 'A' ? pA : vencedor === 'B' ? pB : vencedor === 'empate' ? pA : null;
    return { vencedor, percentual, percentualA: pA, percentualB: pB };
  }

  function lerComparar() {
    const c = q('#calc');
    if (!visivel(c)) return { erro: 'a calculadora não está aberta' };
    const placa = (el) => (el ? {
      nome: txt(el.querySelector('.calc-comp-placa-nome')), linha: txt(el.querySelector('.calc-comp-placa-linha')), nota: numero(txt(el.querySelector('.calc-comp-placa-nota'))),
    } : null);
    const placas = qa('.calc-comp-placa');
    const det = (cls) => txt(q('.calc-comp-det.' + cls)).slice(0, 160);
    const resultado = txt(q('.calc-comp-resultado-titulo')).slice(0, 240) || null;
    const v = vencedorDaTela(resultado);
    return {
      A: placa(placas[0]), B: placa(placas[1]), resultado,
      vencedor: v.vencedor, percentual: v.percentual, percentualA: v.percentualA, percentualB: v.percentualB,
      arena: txt(q('.calc-comp-arena')).slice(0, 400) || null, detalheA: det('lado-a') || null, detalheB: det('lado-b') || null,
      fonte: 'Comparar do próprio jogo (simulação local do cliente, não é mensagem do servidor); vencedor e percentuais lidos da tela (marca de vencedor e números dos lados), não deduzidos das notas',
    };
  }

  function lerBag() {
    const b = q('#bolsa-corpo');
    if (!visivel(b)) return { erro: 'a bag não está aberta' };
    const ativa = b.querySelector('[data-aba][aria-selected="true"], [data-aba].on');
    const bolso = ativa ? ativa.getAttribute('data-aba') : null;
    // O bolso do treinador mostra o perfil (nick): só contagens de itens, nunca o texto cru.
    const aviso = 'a Mochila NÃO lista pokémons: a lista de pokémons (time e depósito) vem do arquivo conta-N-deposito.json (pedido de instantâneo: pedido.txt com texto livre, sem "="; ou "inventario" para saldos); '
      + 'para a FICHA de um pokémon use acao=ficha fonte=equipe n=1..5 (time) ou acao=ficha nome=<espécie> (depósito, pelo Market>Vender)';
    if (bolso === 'treinador' || !bolso) return { bolso, itens: (txt(b).match(/\d[\d.]*\s*itens/gi) || []).slice(0, 10), pokemons: aviso, aviso: 'texto cru não é gravado neste bolso' };
    return { bolso, texto: txt(b).slice(0, 1500), pokemons: aviso };
  }

  function topo() { return abertos.length ? abertos[abertos.length - 1].alvo : null; }
  function alvoAtual() {
    for (let i = abertos.length - 1; i >= 0; i--) if (ALVOS[abertos[i].alvo]) return abertos[i].alvo;
    return null;
  }

  function parseLinha(linha) {
    const campos = {};
    const re = /([a-zA-Z]+)=(?:"([^"]*)"|(\S*))/g;
    let m;
    const s = String(linha || '');
    while ((m = re.exec(s))) {
      const k = m[1].toLowerCase();
      if (Object.hasOwn(campos, k)) return { erro: 'chave repetida no pedido: ' + k + '= (use cada campo uma vez só)' };
      campos[k] = (m[2] !== undefined ? m[2] : m[3]).slice(0, 40);
    }
    if (!/^\s*tela(\s|$)/i.test(s)) return { erro: 'não é um pedido tela' };
    if (!campos.acao) return { erro: 'falta acao=' + ACOES.join('|') };
    const acao = campos.acao.toLowerCase();
    if (!ACOES.includes(acao)) return { erro: 'ação de tela não permitida: ' + acao.slice(0, 20) };
    return { acao, campos };
  }

  const stat = () => ({ alvo: alvoAtual(), abertos: abertos.map((a) => a.alvo) });

  /** No mercado: se estiver dentro das ofertas de uma espécie, volta à lista de espécies ("‹ Todas as espécies"). */
  async function voltarEspecies() {
    const sel = ALVOS.mercado.abas.voltar;
    const b = q(sel);
    if (!b || !visivel(b)) return { ok: true, ja: true };
    const r = clicar(sel, { navega: true });
    if (!r.ok) return r;
    await esperar(() => !visivel(q(sel)), ESPERA_ABRIR_MS);
    await clock.sleep(PAUSA_MS);
    return { ok: true, voltou: true };
  }

  async function abrir(c) {
    const nome = (c.alvo || '').toLowerCase();
    const t = Object.hasOwn(ALVOS, nome) ? ALVOS[nome] : null;
    if (!t) return { ok: false, recusado: 'alvo não permitido: ' + nome.slice(0, 20) + ' (use ' + Object.keys(ALVOS).join('|') + ')' };
    const velho = abertos.findIndex((a) => a.alvo === nome);
    if (velho >= 0) {
      if (visivel(q(t.vis))) {
        // "abrir mercado" com o mercado já aberto nas ofertas de uma espécie volta à lista de espécies.
        if (nome === 'mercado') { const v = await voltarEspecies(); if (!v.ok) return v; }
        return { ok: true, ja: true, tela: stat() };
      }
      abertos.splice(velho, 1); // o jogo ou a pessoa fechou: estado velho
      limparSujas(); // a marca de limpar não se perde: o texto digitado antes sai do campo
    }
    if (!abertos.length) {
      const pessoa = telaDaPessoa();
      if (pessoa) return { ok: false, recusado: 'há uma tela aberta no jogo desta conta (a pessoa está usando): ' + pessoa };
    }
    if (t.modal) {
      // Um menu só: troca o que abrimos antes (fecha a ficha e a calculadora que estiverem em cima).
      while (abertos.length && (abertos[abertos.length - 1].modal || abertos[abertos.length - 1].alvo === 'ficha' || abertos[abertos.length - 1].alvo === 'calc')) {
        const a = abertos[abertos.length - 1];
        const ok = await fecharUm(a);
        abertos.pop();
        if (!ok) return { ok: false, erro: 'não consegui fechar ' + a.alvo + ' antes de abrir outra tela' };
      }
    }
    const r = clicar(t.abrir, { navega: true, dentro: t.dentro });
    if (!r.ok) return r;
    mostrarFaixa();
    abertos.push({ alvo: nome, vis: t.vis, fecha: t.fecha, modal: !!t.modal }); // já na pilha: o Parar fecha mesmo no meio da espera
    const abriu = await esperar(() => visivel(q(t.vis)), ESPERA_ABRIR_MS);
    if (!abriu) { if (!parando) { const i = abertos.findIndex((a) => a.alvo === nome); if (i >= 0) abertos.splice(i, 1); } return { ok: false, erro: parando ? 'parado pela pessoa (botão Parar)' : 'a tela não abriu em ' + ESPERA_ABRIR_MS / 1000 + ' s' }; }
    await clock.sleep(PAUSA_MS);
    if (nome === 'mercado') { const v = await voltarEspecies(); if (!v.ok) return v; }
    return { ok: true, tela: stat() };
  }

  async function aba(c) {
    const nome = (c.alvo || alvoAtual() || '').toLowerCase();
    const t = Object.hasOwn(ALVOS, nome) ? ALVOS[nome] : null;
    if (!t || !abertos.some((a) => a.alvo === nome)) return { ok: false, recusado: 'abra a tela antes (acao=abrir alvo=' + (nome || '...') + ')' };
    const qual = (c.nome || '').toLowerCase();
    const sel = Object.hasOwn(t.abas, qual) ? t.abas[qual] : null;
    if (!sel) return { ok: false, recusado: 'aba não permitida: ' + qual.slice(0, 20) + ' (use ' + Object.keys(t.abas).join('|') + ')' };
    const r = clicar(sel, { navega: true });
    if (!r.ok) return r;
    await clock.sleep(PAUSA_MS);
    return { ok: true, tela: { ...stat(), aba: qual } };
  }

  async function rolar(c) {
    const nome = (c.alvo || alvoAtual() || '').toLowerCase();
    const t = Object.hasOwn(ALVOS, nome) ? ALVOS[nome] : null;
    if (!t || !abertos.some((a) => a.alvo === nome)) return { ok: false, recusado: 'abra a tela antes' };
    const quanto = (c.quanto || 'pagina').toLowerCase();
    if (!['pagina', 'fim', 'topo'].includes(quanto)) return { ok: false, recusado: 'quanto= pagina|fim|topo' };
    const el = q(t.rolagem);
    if (!el) return { ok: false, recusado: 'não achei a lista que rola' };
    el.scrollTop = quanto === 'topo' ? 0 : quanto === 'fim' ? el.scrollHeight : el.scrollTop + Math.max(80, (el.clientHeight || 400) * 0.9);
    await clock.sleep(600);
    return { ok: true, tela: { ...stat(), rolagem: quanto, scrollTop: Math.round(el.scrollTop), scrollHeight: el.scrollHeight } };
  }

  async function pagina(c) {
    const t = ALVOS.mercado;
    if (!abertos.some((a) => a.alvo === 'mercado')) return { ok: false, recusado: 'abra o mercado antes' };
    const atual = () => { const m = /(\d+)\s*de\s*(\d+)/i.exec(txt(q(t.pag))); return m ? { i: +m[1], de: +m[2] } : null; };
    let p = atual();
    if (!p) return { ok: false, recusado: 'não achei o paginador' };
    const alvoPag = c.n ? parseInt(c.n, 10) : p.i + ((c.dir || 'prox').toLowerCase() === 'ant' ? -1 : 1);
    if (!Number.isFinite(alvoPag) || alvoPag < 1 || alvoPag > p.de) return { ok: false, recusado: `página fora do limite (1 a ${p.de})` };
    let giros = 0;
    while (p.i !== alvoPag && giros++ < 6) {
      const r = clicar(p.i < alvoPag ? PAGINA.prox : PAGINA.ant, { navega: true, dentro: t.pag });
      if (!r.ok) return r;
      const ant = p.i;
      await esperar(() => { const n = atual(); return n && n.i !== ant; }, ESPERA_ABRIR_MS);
      await clock.sleep(PAUSA_MS);
      p = atual() || p;
    }
    return { ok: p.i === alvoPag, tela: { ...stat(), pagina: p.i, de: p.de } };
  }

  const nomeCartaoEspecie = (c) => txt(c.querySelector('.cm-nome-txt')) || txt(c.querySelector('.cm-nome'));

  /** Preenche a busca do alvo atual e espera a lista mudar (a lista do jogo atualiza por mensagem, 2 a 4 s). */
  async function buscarNome(alvo, nome, cond) {
    const sel = BUSCAS[alvo];
    if (!sel) return { ok: false, recusado: 'sem campo de busca para ' + alvo };
    const r = digitar(sel, nome);
    if (!r.ok) return r;
    await clock.sleep(PAUSA_MS);
    if (cond) await esperar(cond, ESPERA_ABRIR_MS + 3000);
    return { ok: true, texto: r.texto };
  }

  async function ofertas(c) {
    if (!abertos.some((a) => a.alvo === 'mercado')) return { ok: false, recusado: 'abra o mercado antes' };
    if (c.especie) {
      // Vai direto às ofertas da espécie pelo NOME (busca do jogo + "Ver ofertas" do cartão exato), sem rolar páginas.
      const alvoNome = semAcento(limparBusca(c.especie));
      if (!alvoNome) return { ok: false, recusado: 'especie= vazio' };
      const v = await voltarEspecies(); if (!v.ok) return v;
      const cartoes = () => qa('div.cm-card-especie');
      const casa = () => cartoes().findIndex((x) => semAcento(nomeCartaoEspecie(x)) === alvoNome);
      const b = await buscarNome('mercado', c.especie, () => casa() >= 0);
      if (!b.ok) return b;
      const i = casa();
      if (i < 0) {
        const vistos = cartoes().map(nomeCartaoEspecie).filter(Boolean).slice(0, 8);
        return { ok: false, recusado: 'não achei a espécie "' + limparBusca(c.especie) + '" no mercado' + (vistos.length ? ' (a busca mostra: ' + vistos.join(', ') + ')' : ' (a busca não achou nada)') };
      }
      const nomeEsp = nomeCartaoEspecie(cartoes()[i]);
      const r = clicar(OFERTAS, { indice: i, navega: false });
      if (!r.ok) return r;
      await clock.sleep(PAUSA_MS * 1.3);
      return { ok: true, tela: { ...stat(), ofertasDe: nomeEsp } };
    }
    const n = Math.max(1, parseInt(c.n || '1', 10) || 1);
    const r = clicar(OFERTAS, { indice: n - 1, navega: false });
    if (!r.ok) return r;
    await clock.sleep(PAUSA_MS * 1.3);
    return { ok: true, tela: { ...stat(), ofertasDa: n } };
  }

  async function ficha(c) {
    const fonte = (c.fonte || '').toLowerCase();
    if (fonte && fonte !== 'equipe') return { ok: false, recusado: 'fonte= só aceita equipe (o time, 5 pokémons); sem fonte= a ficha vem da lista aberta (mercado ou Market>Vender)' };
    let nome = alvoAtual();
    let sel;
    let n = Math.max(1, parseInt(c.n || '1', 10) || 1);
    if (fonte === 'equipe') {
      // Ficha de um pokémon do TIME (painel Equipe da tela principal): só leitura. Fecha o menu que abrimos antes (o time fica atrás dele).
      sel = FICHA_EQUIPE;
      while (abertos.length && abertos[abertos.length - 1].modal) {
        const a = abertos[abertos.length - 1];
        const ok = await fecharUm(a);
        abertos.pop();
        if (!ok) return { ok: false, erro: 'não consegui fechar ' + a.alvo + ' antes de abrir a ficha do time' };
      }
      if (!abertos.length) {
        const pessoa = telaDaPessoa();
        if (pessoa) return { ok: false, recusado: 'há uma tela aberta no jogo desta conta (a pessoa está usando): ' + pessoa };
      }
      if (qa(sel).length < n) return { ok: false, recusado: 'o time tem ' + qa(sel).length + ' pokémon(s) com ficha (pedido n=' + n + ')' };
    } else {
      sel = nome && FICHA[nome];
      if (!sel) return { ok: false, recusado: 'ficha só a partir do mercado, do Market (aba vender) ou do time (fonte=equipe n=1..5)' };
      if (c.nome) {
        // Por nome da espécie: digita na busca do jogo (só filtra a lista) e escolhe a n-ésima linha daquela espécie.
        const alvoNome = semAcento(limparBusca(c.nome));
        if (!alvoNome) return { ok: false, recusado: 'nome= vazio' };
        if (nome === 'market') {
          const linhasDe = () => qa(FICHA.market).map((b) => { let l = b.parentElement; for (let k = 0; l && k < 4 && txt(l).length < 25; k++) l = l.parentElement; return semAcento(txt(l)); });
          const casaLinhas = () => linhasDe().map((t, i) => (t.includes(alvoNome) ? i : -1)).filter((i) => i >= 0);
          const b = await buscarNome('market', c.nome, () => casaLinhas().length > 0);
          if (!b.ok) return b;
          const idx = casaLinhas();
          if (idx.length < n) return { ok: false, recusado: 'não achei ' + (idx.length ? 'a ' + n + 'ª ocorrência (só ' + idx.length + ') de ' : '') + '"' + limparBusca(c.nome) + '" no depósito do Market' };
          n = idx[n - 1] + 1;
        } else {
          const linhasDe = () => qa('div.cm-card.poke:not(.cm-card-especie)').map((x) => semAcento(txt(x.querySelector('.cm-nome'))));
          const idx = linhasDe().map((t, i) => (t === alvoNome ? i : -1)).filter((i) => i >= 0);
          if (idx.length < n) return { ok: false, recusado: 'não achei ' + (idx.length ? 'a ' + n + 'ª oferta (só ' + idx.length + ') de ' : '') + '"' + limparBusca(c.nome) + '" nesta lista (use acao=ofertas especie=...)' };
          n = idx[n - 1] + 1;
        }
      }
    }
    // Ficha já aberta por nós: fecha antes de abrir a próxima (nunca empilha).
    const ja = abertos.findIndex((a) => a.alvo === 'ficha');
    if (ja >= 0) { await fecharAte('ficha'); }
    const r = clicar(sel, { indice: n - 1, navega: true });
    if (!r.ok) return r;
    if (!abertos.length) mostrarFaixa();
    abertos.push({ alvo: 'ficha', vis: '#ficha', fecha: FECHA_FICHA });
    const abriu = await esperar(() => visivel(q('#ficha')), ESPERA_ABRIR_MS);
    if (!abriu) { if (!parando) { const i = abertos.findIndex((a) => a.alvo === 'ficha'); if (i >= 0) abertos.splice(i, 1); } return { ok: false, erro: 'a ficha não abriu' }; }
    await clock.sleep(PAUSA_MS);
    return { ok: true, tela: { ...stat(), ficha: n } };
  }

  /** Digita um nome na busca da tela aberta (mercado ou Market>Vender): só filtra a lista, não compra nem vende. */
  async function buscar(c) {
    const alvo = alvoAtual();
    if (!alvo || !BUSCAS[alvo]) return { ok: false, recusado: 'abra o mercado ou o Market antes (busca só existe nessas telas)' };
    if (c.nome === undefined) return { ok: false, recusado: 'falta nome=' };
    const b = await buscarNome(alvo, c.nome, null);
    if (!b.ok) return b;
    return { ok: true, tela: { ...stat(), busca: b.texto } };
  }

  async function comparar(c) {
    const lado = (c.lado || '').toLowerCase();
    if (!Object.hasOwn(COMPARAR, lado)) return { ok: false, recusado: 'lado=a|b' };
    if (!abertos.some((a) => a.alvo === 'ficha')) return { ok: false, recusado: 'abra uma ficha antes (acao=ficha n=1)' };
    const r = clicar(COMPARAR[lado], { navega: true });
    if (!r.ok) return r;
    if (!abertos.some((a) => a.alvo === 'calc')) abertos.push({ alvo: 'calc', vis: '#calc', fecha: FECHA_CALC });
    const abriu = await esperar(() => visivel(q('#calc')), ESPERA_ABRIR_MS);
    if (!abriu) { if (!parando) { const i = abertos.findIndex((a) => a.alvo === 'calc'); if (i >= 0) abertos.splice(i, 1); } return { ok: false, erro: 'a calculadora não abriu' }; }
    await clock.sleep(PAUSA_MS);
    return { ok: true, tela: { ...stat(), comparar: lado } };
  }

  /** Fecha o que abrimos do topo da pilha até o item `alvo` inclusive. */
  async function fecharAte(alvo) {
    if (fechandoP) { await fechandoP; return []; }
    const falhou = [];
    while (abertos.length) {
      const a = abertos[abertos.length - 1];
      let ok = await fecharUm(a);
      if (!ok) { await clock.sleep(800); ok = await fecharUm(a); }
      abertos.pop();
      if (!ok) falhou.push(a.alvo);
      if (a.alvo === alvo) break;
    }
    return falhou;
  }

  async function ler(c) {
    const o = (c.o || '').toLowerCase();
    const nome = alvoAtual();
    let dados;
    const tem = (x) => abertos.some((a) => a.alvo === x);
    if (o === 'comparar' || (!o && tem('calc') && visivel(q('#calc')))) dados = { o: 'comparar', ...lerComparar() };
    else if (o === 'ficha' || (!o && tem('ficha'))) dados = { o: 'ficha', ...lerFicha() };
    else if (o === 'bag' || (!o && nome === 'bag')) dados = { o: 'bag', ...lerBag() };
    else if (o === 'lista' || (!o && nome === 'mercado')) dados = nome === 'market' ? { o: 'lista', ...lerListaMarket() } : { o: 'lista', ...lerListaMercado() };
    else if (!o && nome === 'market') dados = { o: 'lista', ...lerListaMarket() };
    else return { ok: false, recusado: 'nada para ler: abra mercado, market, bag, uma ficha ou a comparação (o=lista|ficha|comparar|bag)' };
    if (dados.erro) return { ok: false, recusado: dados.erro };
    return { ok: true, tela: stat(), origem: 'dom', visivel: dados };
  }

  async function fechar(c) {
    const alvo = (c.alvo || 'tudo').toLowerCase();
    if (alvo === 'tudo') {
      const r = await fecharTudo();
      return { ok: r.restaurou, restaurou: r.restaurou, ...(r.falhou.length ? { aviso: 'não consegui fechar: ' + r.falhou.join(', ') } : {}), tela: stat() };
    }
    if (!abertos.some((a) => a.alvo === alvo)) return { ok: true, ja: true, tela: stat() };
    const falhou = await fecharAte(alvo);
    if (!abertos.length) esconderFaixa();
    return { ok: falhou.length === 0, ...(falhou.length ? { aviso: 'não consegui fechar: ' + falhou.join(', ') } : {}), tela: stat() };
  }

  /**
   * Atende UMA linha `tela conta=N acao=...`. Devolve texto JSON { ok, ... } ou { ok:false, recusado|erro }. Nunca lança.
   * `inicio` = primeira linha de um pedido novo (limpa o Parar anterior).
   */
  async function executar(linha, inicio) {
    const saida = (o) => JSON.stringify(o);
    try {
      if (!active) return saida({ ok: false, recusado: 'leitura total desligada' });
      if (inicio) parando = false;
      if (parando) return saida({ ok: false, recusado: 'parado pela pessoa (botão Parar)' });
      const p = parseLinha(linha);
      if (p.erro) return saida({ ok: false, recusado: p.erro });
      if (p.acao === 'capturar') return saida({ ok: false, recusado: 'captura de tela não habilitada nesta versão' });
      renovarOcioso();
      const mapa = { abrir, aba, rolar, pagina, ler, ofertas, ficha, comparar, fechar, buscar };
      trabalhando = true;
      let r;
      try { r = await mapa[p.acao](p.campos); } finally { trabalhando = false; }
      if (parando && r.ok) return saida({ ok: false, recusado: 'parado pela pessoa (botão Parar)' });
      return saida(r);
    } catch (e) {
      await fecharTudo().catch(() => { });
      return saida({ ok: false, erro: String((e && e.message) || e).slice(0, 200) });
    }
  }

  function start() { active = true; }
  async function stop() { active = false; parando = true; await fecharTudo().catch(() => { }); parando = false; }

  /** Só para provas: o veto de um seletor que existe na página (nenhum clique). */
  function testarVeto(sel, navega) { const el = q(sel); return el ? { achou: true, motivo: veto(el, !!navega) } : { achou: false }; }

  const api = {
    start, stop, parar, executar, parseLinha, veto, ehVerOfertas, numero, ALVOS, ACOES, VETO_SEL, VETO_TEXTO, CLIQUES_MIN, testarVeto, topo, ALLOWED_CLICKS_TABLE: () => ({ ALVOS, FICHA, FICHA_EQUIPE, OFERTAS, COMPARAR, PAGINA, BUSCAS }), limparBusca,
    __setDoc: (d) => { doc = d; }, __clock: clock, __abertos: abertos, __clicks: clicks, __estado: () => ({ parando, active }),
    __resetar: () => { clicks.length = 0; sujas.clear(); abertos.length = 0; parando = false; },
  };
  if (!isPage) {
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    return;
  }
  document.addEventListener('pointerdown', pessoaMexeu, true);
  document.addEventListener('keydown', pessoaMexeu, true);
  // Na página só o necessário (a tabela, o limite e os ganchos de teste ficam dentro do fechamento).
  window.__deckLeitura = Object.freeze({ start, stop, parar, executar, testarVeto });
  start();
})();
