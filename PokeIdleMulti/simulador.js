/* simulador.js : a tela da janela do simulador de farm. So le o que o deck entrega (mensagens do deck para esta pagina) e mostra tres numeros,
 * uma frase e a lista do que e palpite. Nunca fala com o jogo: as unicas mensagens que saem daqui vao para o proprio deck
 * (pronto, ler, responder, refazer, ligar, fechar) e o deck so repassa leituras. 'ligar' (botao "Ligar o Modo assistente") muda o estado do
 * deck por clique da pessoa e nao toca o jogo. Sem rede, sem timer de fundo. */
(function () {
  'use strict';
  var SVG = 'http://www.w3.org/2000/svg';
  var trad = window.SimTradutor.criar(window.SimFarm, window.DADOS_SIMULADOR);
  var S = { contas: [], conta: 0, dados: null, escolhas: {}, palpites: false, detalhes: false, historico: false, lendo: false, resposta: null, oferta: { nome: '', nivel: '', q: '', pot: '', iv: '', refino: '', preco: '' }, ofertaAberta: false, ofertaRes: null, anuncioSel: null, ofertaMoeda: null };

  function $(s) { return document.querySelector(s); }
  function post(o) { try { window.chrome.webview.postMessage(o); } catch (e) { /* fora do deck (teste no navegador) */ } }
  function h(tag, attrs, filhos) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'texto') e.textContent = attrs[k];
      else if (k === 'classe') e.className = attrs[k];
      else e.setAttribute(k, attrs[k]);
    });
    (filhos || []).forEach(function (f) { if (f) e.appendChild(typeof f === 'string' ? document.createTextNode(f) : f); });
    return e;
  }
  function icone(d, extra) {
    var s = document.createElementNS(SVG, 'svg');
    s.setAttribute('viewBox', '0 0 16 16'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor');
    s.setAttribute('stroke-width', '2.2'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round'); s.setAttribute('aria-hidden', 'true');
    var p = document.createElementNS(SVG, 'path'); p.setAttribute('d', d); s.appendChild(p);
    if (extra) s.setAttribute('class', extra);
    return s;
  }
  var D_SETA = 'M3 6l5 5 5-5', D_OK = 'M3 8.5l3.2 3L13 4.5', D_AL = 'M8 2l6.5 11.5h-13zM8 6.5v3.2M8 11.6h.01', D_XX = 'M3.5 3.5l9 9M12.5 3.5l-9 9';
  function floco() {
    var s = document.createElementNS(SVG, 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '2'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('aria-hidden', 'true');
    var p = document.createElementNS(SVG, 'path'); p.setAttribute('d', 'M12 2v20M3.3 7l17.4 10M3.3 17L20.7 7M9 3.5l3 2.5 3-2.5M9 20.5l3-2.5 3 2.5'); s.appendChild(p);
    return s;
  }

  // ------------------------------------------------------------ telas
  // Os três estados de toda tela (padrão de design): vazio (diz o que fazer), carregando (esqueleto) e erro (diz o que houve e como seguir).
  function viewVazio(titulo, texto, botao, tipo) {
    var ic = tipo === 'erro' ? h('div', { classe: 'ic' }, [icone(D_AL)]) : tipo === 'carregando' ? h('span', { classe: 'giro', 'aria-hidden': 'true' }) : h('div', { classe: 'ic' }, [floco()]);
    var c = h('section', { classe: 'card vazio estado' + (tipo === 'erro' ? ' erro' : tipo === 'carregando' ? ' carregando' : ''), role: tipo === 'erro' ? 'alert' : tipo === 'carregando' ? 'status' : 'region', 'aria-label': titulo }, [
      ic, h('h1', { texto: titulo }), h('p', { texto: texto }),
    ]);
    if (tipo === 'carregando') c.appendChild(h('div', { classe: 'esqueleto', 'aria-hidden': 'true' }, [h('i'), h('i'), h('i')]));
    if (botao) c.appendChild(h('button', { type: 'button', classe: 'btn', 'data-act': 'ligar', texto: botao }));
    return [c];
  }

  function viewPergunta(p) {
    var opc = h('div', { classe: 'opc' });
    p.opcoes.forEach(function (o) {
      opc.appendChild(h('button', { type: 'button', 'data-act': 'responder', 'data-tipo': p.tipo, 'data-pokemon': String(p.pokemonId), 'data-valor': JSON.stringify(o.valor), texto: o.rotulo }));
    });
    return h('section', { classe: 'card pergunta', 'aria-label': 'Pergunta' }, [
      h('h2', { texto: p.texto }),
      h('p', { texto: 'A ficha do jogo não diz. Respondo uma vez e guardo só neste computador.' }),
      opc,
    ]);
  }

  function viewPronto(r) {
    var els = [];
    els.push(h('section', { classe: 'card pk', 'aria-label': 'Pokémon ativo' }, [
      h('div', { classe: 'pk-linha' }, [
        h('div', { classe: 'avatar', 'aria-hidden': 'true', texto: r.pokemon.nome.charAt(0) }),
        h('div', {}, [h('div', { classe: 'pk-nome', texto: r.pokemon.nome }), h('div', { classe: 'pk-sub', texto: 'Nível ' + r.pokemon.nivel })]),
      ]),
      h('div', { classe: 'cacada' }, [h('span', { texto: 'Caçando em' }), h('strong', { texto: r.cacada.nome + (r.cacada.regiao === 'Outland' ? '' : ', nível ' + r.cacada.nivel) })]),
    ]));
    (r.avisos || []).forEach(function (a) { els.push(h('div', { classe: 'aviso', role: 'note', texto: a })); });
    els.push(h('section', { classe: 'resposta', 'aria-live': 'polite', texto: r.frase }));
    var ag = r.numeros.aguenta;
    var rot = ag === 'aguenta' ? 'Aguenta' : ag === 'apertado' ? 'Apertado' : 'Morre';
    var cls = ag === 'aguenta' ? 'bom' : ag === 'apertado' ? 'aperta' : 'morre';
    var d = ag === 'aguenta' ? D_OK : ag === 'apertado' ? D_AL : D_XX;
    var medidoOk = r.numeros.origem === 'medido';
    els.push(h('section', { classe: 'numeros', 'aria-label': 'Três números' }, [
      h('div', { classe: 'num heroi' }, [h('span', { classe: 'v', texto: r.numeros.abates }), h('span', { classe: 'r', texto: medidoOk ? 'abates por hora, medido' : 'abates por hora' })]),
      h('div', { classe: 'num' }, [h('span', { classe: 'v', texto: r.numeros.xp }), h('span', { classe: 'r', texto: medidoOk ? 'XP por hora, medido' : 'XP por hora' })]),
      h('div', { classe: 'num' }, [h('span', { classe: 'v txt ' + cls }, [icone(d), rot]), h('span', { classe: 'r', texto: 'aguenta?' })]),
    ]));
    if (r.medido) {
      var linhas = [h('div', { classe: 'med-txt', texto: r.medido.texto })];
      if (medidoOk && r.numeros.modelo) linhas.push(h('div', { classe: 'med-mod', texto: 'O modelo previa ' + r.numeros.modelo.abates + ' abates e ' + r.numeros.modelo.xp + ' de XP por hora.' }));
      if (r.comparacao) linhas.push(h('div', { classe: 'med-mod', texto: r.comparacao.texto }));
      els.push(h('section', { classe: 'medido' + (medidoOk ? '' : ' medindo'), 'aria-label': 'Medido na sua caçada' }, linhas));
    }
    if (r.historico && r.historico.length) {
      els.push(h('button', { type: 'button', classe: 'det-btn', 'data-act': 'hist', 'aria-expanded': String(S.historico), 'aria-controls': 'histLista' }, ['Caçadas medidas', icone(D_SETA)]));
      if (S.historico) {
        var tb = h('div', { classe: 'hist', id: 'histLista', role: 'table', 'aria-label': 'Caçadas medidas, por caçada e pokémon' });
        r.historico.forEach(function (l) {
          var niv = l.nivelMin != null ? ', nível ' + (l.nivelMin === l.nivelMax ? l.nivelMin : l.nivelMin + ' a ' + l.nivelMax) : '';
          tb.appendChild(h('div', { classe: 'hist-linha', role: 'row' }, [
            h('div', { classe: 'hist-nome', role: 'cell', texto: l.cacada + ' · ' + l.pokemon + niv }),
            h('div', { classe: 'hist-num', role: 'cell', texto: window.SimTradutor.milhar(l.abatesPorHora) + ' abates, ' + window.SimTradutor.compacto(l.xpPorHora) + ' XP, ' + window.SimTradutor.compacto(l.ouroPorHora) + ' de ouro por hora' }),
            h('div', { classe: 'hist-sub', role: 'cell', texto: l.trechos + (l.trechos === 1 ? ' trecho' : ' trechos') + ', ' + String(l.minutos).replace('.', ',') + ' min medidos' }),
          ]));
        });
        els.push(tb);
      }
    }
    els.push(h('button', { type: 'button', classe: 'est', 'data-act': 'palpites', 'aria-expanded': String(S.palpites), 'aria-controls': 'palLista' }, ['estimativa, o que é palpite?', icone(D_SETA)]));
    if (S.palpites) {
      var ul = h('ul');
      r.palpites.forEach(function (p) { ul.appendChild(h('li', { texto: p })); });
      els.push(h('section', { classe: 'palpites', id: 'palLista', 'aria-label': 'O que é palpite' }, [h('h2', { texto: 'O que ainda é palpite' }), ul]));
    }
    els.push(h('button', { type: 'button', classe: 'det-btn', 'data-act': 'det', 'aria-expanded': String(S.detalhes), 'aria-controls': 'detLista' }, ['Ver detalhes', icone(D_SETA)]));
    if (S.detalhes) {
      var g = h('div', { classe: 'det', id: 'detLista', role: 'table', 'aria-label': 'Detalhes técnicos' });
      r.detalhes.forEach(function (l) { g.appendChild(h('div', { classe: 'k', role: 'cell', texto: l[0] })); g.appendChild(h('div', { classe: 'vv', role: 'cell', texto: l[1] })); });
      els.push(g);
    }
    els.push(viewOferta());
    // perguntas pendentes (Z-Move, Mega): uma de cada vez
    if (r.perguntas && r.perguntas.length) els.push(viewPergunta(r.perguntas[0]));
    else if (temRespostas(r.pokemon.id)) els.push(h('button', { type: 'button', classe: 'refazer', 'data-act': 'refazer', 'data-pokemon': String(r.pokemon.id), texto: 'Refazer as perguntas deste pokémon' }));
    return els;
  }

  // "Vale comprar?": a pessoa digita o pokemon oferecido e o preco (o assistente ainda nao le o mercado com formato confirmado). So conta, nada sai daqui.
  var CAMPOS_OFERTA = [['nome', 'Pokémon (nome)', 'text'], ['nivel', 'Nível', 'text'], ['q', 'Qualidade (ex. 1,6)', 'text'], ['pot', 'Potência (1 a 5)', 'text'], ['iv', 'IVs: 6 números (vida, ataque, defesa, atq esp, def esp, veloc)', 'text'], ['refino', 'Refino (0 a 10, ou 5 números)', 'text'], ['preco', 'Preço em ouro', 'text']];
  function viewOferta() {
    var aberto = S.ofertaAberta;
    var els = [h('button', { type: 'button', classe: 'det-btn', 'data-act': 'oferta', 'aria-expanded': String(aberto), 'aria-controls': 'ofertaForm' }, ['Vale comprar?', icone(D_SETA)])];
    if (!aberto) return h('div', { classe: 'oferta-bloco' }, els);
    var f = h('form', { classe: 'oferta', id: 'ofertaForm', 'aria-label': 'Vale comprar' });
    f.appendChild(h('p', { classe: 'dica', texto: 'Digite o pokémon que está à venda e o preço, ou escolha um anúncio que você abriu no mercado. Comparo com o que você usa agora, na mesma caçada. Não compro nem envio nada.' }));
    f.appendChild(viewAnuncios());
    if (S.ofertaMoeda === 'orb') f.appendChild(h('div', { classe: 'aviso', role: 'note', texto: 'Este anúncio é em gema vermelha. Não converto gema vermelha em ouro, então o preço não entra na conta e não digo em quantas horas se paga.' }));
    CAMPOS_OFERTA.forEach(function (c) {
      var inp = h('input', { type: 'text', name: c[0], inputmode: c[0] === 'nome' || c[0] === 'iv' ? 'text' : 'decimal', autocomplete: 'off', 'data-oferta': c[0] });
      if (c[0] === 'nome') inp.setAttribute('list', 'listaEsp');
      inp.value = S.oferta[c[0]];
      f.appendChild(h('label', {}, [h('span', { texto: c[1] }), inp]));
    });
    var dl = h('datalist', { id: 'listaEsp' });
    (window.DADOS_SIMULADOR.especies || []).forEach(function (e) { dl.appendChild(h('option', { value: e.nome })); });
    f.appendChild(dl);
    f.appendChild(h('button', { type: 'button', classe: 'btn', 'data-act': 'comparar', texto: 'Comparar' }));
    els.push(f);
    var r = S.ofertaRes;
    if (r) els.push(h('section', { classe: 'oferta-res ' + (r.veredito === 'vale' ? 'bom' : r.veredito === 'nao-vale' ? 'morre' : 'aperta'), role: 'status', texto: r.texto }));
    if (r && Array.isArray(r.explicacao) && r.explicacao.length) els.push(h('section', { classe: 'oferta-expl', 'aria-label': 'Explicação do cálculo' }, r.explicacao.map(function (t) { return h('p', { classe: 'dica', texto: t }); })));
    return h('div', { classe: 'oferta-bloco' }, els);
  }
  // "Anuncios que vi": as ofertas que o jogo mandou quando a pessoa abriu o mercado (o assistente so le; nome de vendedor nunca chega aqui).
  function anunciosDaConta() {
    var d = S.dados, a = d && d.snapshot && d.snapshot.anuncios;
    return a && Array.isArray(a.linhas) ? a : null;
  }
  function precoDoAnuncio(l) {
    if (typeof l.preco !== 'number') return 'preço não lido';
    if (l.moeda === 'gold') return milhar(l.preco) + ' de ouro';
    if (l.moeda === 'orb') return milhar(l.preco) + ' gemas vermelhas';
    return milhar(l.preco) + ' (moeda não lida)';
  }
  function milhar(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }
  function idade(em) {
    var t = Date.parse(em); if (!isFinite(t)) return '';
    var min = Math.max(0, Math.round((Date.now() - t) / 60000));
    return min < 1 ? 'visto agora' : min < 60 ? 'visto há ' + min + ' min' : 'visto há ' + Math.round(min / 60) + ' h';
  }
  function viewAnuncios() {
    var a = anunciosDaConta();
    var caixa = h('div', { classe: 'anuncios', role: 'group', 'aria-label': 'Anúncios que vi' });
    caixa.appendChild(h('h3', { texto: 'Anúncios que vi' }));
    if (!a || !a.linhas.length) { caixa.appendChild(h('p', { classe: 'dica', texto: 'Abra as ofertas de uma espécie no mercado do jogo e elas aparecem aqui.' })); return caixa; }
    var quando = a.em ? idade(a.em) : '';
    if (quando) caixa.appendChild(h('p', { classe: 'dica', texto: 'Lista ' + quando + '. O anúncio pode já ter sido vendido.' }));
    a.linhas.forEach(function (l, i) {
      var f = l.ficha || {};
      var sel = S.anuncioSel === i;
      var b = h('button', { type: 'button', classe: 'anuncio' + (sel ? ' sel' : ''), 'data-act': 'anuncio', 'data-i': String(i), 'aria-pressed': String(sel) }, [
        h('span', { classe: 'an-nome', texto: (f.nome || '?') + (typeof f.level === 'number' ? ', nível ' + f.level : '') }),
        h('span', { classe: 'an-preco', texto: precoDoAnuncio(l) + (sel ? ' · lido do anúncio' : '') }),
      ]);
      caixa.appendChild(b);
    });
    return caixa;
  }
  function textoNum(v) { return typeof v === 'number' ? String(v).replace('.', ',') : ''; }
  function escolherAnuncio(i) {
    var a = anunciosDaConta(), l = a && a.linhas[i]; if (!l) return;
    var f = l.ficha || {};
    var iv = f.ivs ? ['hp', 'atk', 'def', 'spAtk', 'spDef', 'speed'].map(function (k) { return textoNum(f.ivs[k]); }).join(' ') : '';
    var rf = '';
    if (f.refino) {
      var v = ['hp', 'atk', 'def', 'spAtk', 'spDef'].map(function (k) { return f.refino[k]; });
      rf = v.every(function (x) { return x === v[0]; }) ? textoNum(v[0]) : v.map(textoNum).join(' ');
    }
    S.anuncioSel = i; S.ofertaRes = null; S.ofertaMoeda = l.moeda === 'orb' ? 'orb' : null;
    S.oferta = { nome: f.nome || '', nivel: textoNum(f.level), q: textoNum(f.quality), pot: textoNum(f.potencia), iv: iv, refino: rf, preco: l.moeda === 'gold' ? textoNum(l.preco) : '' };
    S.ofertaPrecoOrb = l.moeda === 'orb' && typeof l.preco === 'number' ? l.preco : null;
  }
  // numero digitado: so aceita digitos, ponto e virgula (nada de "12abc"). Ponto com 1 ou 2 digitos depois e um so ponto = decimal ("2.5"); senao ponto = milhar ("1.500.000").
  function numBr(t) {
    var x = String(t || '').trim();
    if (!x) return null;
    if (!/^-?[0-9.,]+$/.test(x)) return NaN;
    if (/^-?[0-9]+\.[0-9]{1,2}$/.test(x)) x = x.replace('.', ',');
    var v = Number(x.replace(/\./g, '').replace(',', '.'));
    return isFinite(v) ? v : NaN;
  }
  function numSimples(t) {
    var x = String(t || '').trim();
    if (!x) return null;
    if (!/^-?[0-9]+([.,][0-9]+)?$/.test(x)) return NaN;
    var v = Number(x.replace(',', '.'));
    return isFinite(v) ? v : NaN;
  }
  function fichaDaOferta() {
    var o = S.oferta, ficha = { id: 'oferta', nome: (o.nome || '').trim(), level: numBr(o.nivel), quality: numSimples(o.q), potencia: numSimples(o.pot) };
    var partes = String(o.iv || '').split(/[\s,;]+/).filter(Boolean).map(numSimples);
    if (partes.length === 6 && partes.every(function (x) { return x !== null; })) ficha.ivs = { hp: partes[0], atk: partes[1], def: partes[2], spAtk: partes[3], spDef: partes[4], speed: partes[5] };
    var rfp = String(o.refino || '').split(/[\s,;]+/).filter(Boolean).map(numSimples);
    if (rfp.length === 1 && rfp[0] !== null) ficha.refino = { hp: rfp[0], atk: rfp[0], def: rfp[0], spAtk: rfp[0], spDef: rfp[0] };
    else if (rfp.length === 5 && rfp.every(function (x) { return x !== null; })) ficha.refino = { hp: rfp[0], atk: rfp[1], def: rfp[2], spAtk: rfp[3], spDef: rfp[4] };
    return ficha;
  }
  function comparar() {
    var d = S.dados;
    if (!d || !d.snapshot) { S.ofertaRes = { veredito: 'nao-da', texto: 'Não dá para dizer: primeiro preciso ler a sua conta.' }; return; }
    var ficha = fichaDaOferta();
    if (!ficha.nome || ficha.level === null || ficha.level !== ficha.level) { S.ofertaRes = { veredito: 'nao-da', texto: 'Não dá para dizer: preencha pelo menos o nome do pokémon e o nível.' }; return; }
    var esc = {}; esc.oferta = { z: false, mega: 'nao' };
    Object.keys(S.escolhas || {}).forEach(function (k) { esc[k] = S.escolhas[k]; });
    var preco = numBr(S.oferta.preco);
    var orb = S.ofertaMoeda === 'orb';
    var r = trad.valeComprar(d.snapshot, ficha, { escolhas: esc, preco: orb || preco !== preco ? null : preco });
    if (orb) { // gema vermelha: so um aviso, sem conversao para ouro e sem horas para pagar
      var diff = typeof r.pctXp === 'number' ? ' Só a diferença de XP: ' + (r.pctXp >= 0 ? '+' : '') + String(r.pctXp).replace('.', ',') + '% de XP por hora.' : '';
      r = { veredito: 'nao-da', motivo: 'preço em gema vermelha', pctXp: r.pctXp, horasParaPagar: null, textoHoras: '', texto: 'Não dá para dizer se compensa: o preço é em gema vermelha' + (S.ofertaPrecoOrb !== null && S.ofertaPrecoOrb !== undefined ? ' (' + milhar(S.ofertaPrecoOrb) + ')' : '') + ' e não converto gema vermelha em ouro.' + diff };
    }
    r.texto += ' Contei o pokémon oferecido sem Z-Move e sem Mega.';
    S.ofertaRes = r;
  }

  function temRespostas(id) { var e = S.escolhas[String(id)]; return !!e && Object.keys(e).length > 0; }

  // ------------------------------------------------------------ desenho
  function render() {
    var corpo = $('#corpo');
    var els;
    var d = S.dados;
    if (!S.contas.length) els = viewVazio('Carregando…', 'Já volto com a leitura da sua conta.', '', 'carregando');
    else if (S.lendo && !d) els = viewVazio('Lendo a conta…', 'Só olho o que o assistente já guardou. Não mexo no jogo.', '', 'carregando');
    else if (!d || !d.snapshot) els = vazioDe(d ? d.motivo : '');
    else {
      S.resposta = trad.responder(d.snapshot, S.escolhas);
      var r = S.resposta;
      if (r.estado === 'pronto') els = viewPronto(r);
      else els = viewVazio(r.titulo, r.texto, r.botao && r.estado === 'vazio' ? r.botao : '');
    }
    corpo.textContent = '';
    els.forEach(function (e) { corpo.appendChild(e); });
    // seletor de conta: so aparece com mais de uma conta pronta
    var prontas = S.contas.filter(function (c) { return c.pronta; });
    var sel = $('#selConta');
    $('#contaSel').hidden = prontas.length < 2;
    sel.textContent = '';
    S.contas.forEach(function (c) { var o = h('option', { value: String(c.n), texto: c.nome }); if (c.n === S.conta) o.selected = true; sel.appendChild(o); });
    $('#btnAtualizar').classList.toggle('gira', S.lendo);
  }

  function vazioDe(motivo) {
    if (motivo === 'desligada') return viewVazio('Esta conta está desligada.', 'Ligue a conta no deck para eu ler o Pokémon e a caçada.', '');
    if (motivo === 'sem-leitura') return viewVazio('A conta ainda não respondeu.', 'O jogo pode estar carregando. Clique em Atualizar daqui a pouco.', '', 'erro');
    return viewVazio('Ainda não tenho sua conta', 'Ligue o Modo assistente ou abra a conta no jogo para eu ler seu Pokémon e a caçada.', 'Ligar o Modo assistente');
  }

  function ler() {
    if (!S.conta) return;
    S.lendo = true; render();
    post({ t: 'ler', conta: S.conta });
  }

  // ------------------------------------------------------------ eventos
  document.addEventListener('click', function (e) {
    var el = e.target.closest('button'); if (!el) return;
    if (el.id === 'btnFechar') { post({ t: 'fechar' }); return; }
    if (el.id === 'btnAtualizar') { ler(); return; }
    var a = el.getAttribute('data-act');
    if (a === 'palpites') { S.palpites = !S.palpites; render(); var n = $('[data-act=palpites]'); if (n) n.focus(); }
    else if (a === 'hist') { S.historico = !S.historico; render(); var hh = $('[data-act=hist]'); if (hh) hh.focus(); }
    else if (a === 'det') { S.detalhes = !S.detalhes; render(); var m = $('[data-act=det]'); if (m) m.focus(); }
    else if (a === 'ligar') { post({ t: 'ligar' }); }
    else if (a === 'oferta') { S.ofertaAberta = !S.ofertaAberta; render(); var q = $('[data-act=oferta]'); if (q) q.focus(); }
    else if (a === 'anuncio') { escolherAnuncio(Number(el.getAttribute('data-i'))); render(); var an = $('[data-act=anuncio][data-i="' + el.getAttribute('data-i') + '"]'); if (an) an.focus(); }
    else if (a === 'comparar') { comparar(); render(); var z = $('[data-act=comparar]'); if (z) z.focus(); }
    else if (a === 'responder') {
      var valor = JSON.parse(el.getAttribute('data-valor'));
      post({ t: 'responder', pokemonId: Number(el.getAttribute('data-pokemon')), tipo: el.getAttribute('data-tipo'), valor: valor });
    } else if (a === 'refazer') { post({ t: 'refazer', pokemonId: Number(el.getAttribute('data-pokemon')) }); }
  });
  document.addEventListener('input', function (e) { var k = e.target && e.target.getAttribute && e.target.getAttribute('data-oferta'); if (k) { S.oferta[k] = e.target.value; if (k === 'preco' && S.ofertaMoeda) { S.ofertaMoeda = null; var av = document.querySelector('#ofertaForm .aviso'); if (av) av.remove(); } } });
  $('#selConta').addEventListener('change', function (e) { S.conta = Number(e.target.value); S.dados = null; S.ofertaRes = null; S.anuncioSel = null; S.ofertaMoeda = null; ler(); });

  function aoReceber(msg) {
    var m = msg && msg.data; if (!m || typeof m !== 'object') return;
    if (m.t === 'contas') {
      S.contas = m.lista || []; S.escolhas = m.escolhas || {};
      var primeira = S.contas.filter(function (c) { return c.pronta; })[0] || S.contas[0];
      if (!S.conta || !S.contas.some(function (c) { return c.n === S.conta; })) S.conta = primeira ? primeira.n : 0;
      S.dados = null; ler();
    } else if (m.t === 'dados') {
      if (m.conta !== S.conta) return;
      S.lendo = false; S.ofertaRes = null; S.anuncioSel = null; S.ofertaMoeda = null; S.dados = { snapshot: m.snapshot, motivo: m.motivo }; render();
    } else if (m.t === 'escolhas') { S.escolhas = m.escolhas || {}; render(); }
  }
  try { window.chrome.webview.addEventListener('message', aoReceber); } catch (e) { /* fora do deck */ }

  render();
  post({ t: 'pronto' });
})();
