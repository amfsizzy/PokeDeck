/* simulador-tradutor.js : traduz o que o assistente leu da conta (ficha do deposito, estado) para o motor do simulador
 * (motor.js) e monta a resposta da janela: tres numeros, uma frase e a lista do que e palpite.
 * Funcao pura: sem tela, sem arquivo, sem rede, sem tocar no jogo. Roda igual no WebView2 (window.SimTradutor) e no Node (module.exports).
 *
 * Entrada: o resumo que AccountPane.ReadAssistenteAsync devolve ({ conta: { estado }, deposito: { pokemons } }).
 * Rotulos: [lido] veio da ficha ou do estado; [palpite] valor suposto, vai para a lista de palpites e acende o selo "estimativa".
 */
(function (raiz, fabrica) {
  const SimTradutor = fabrica();
  if (typeof module !== 'undefined' && module.exports) module.exports = SimTradutor;
  raiz.SimTradutor = SimTradutor;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const REGIOES = ['kanto', 'johto', 'hoenn', 'sinnoh', 'unova', 'kalos', 'alola', 'galar', 'paldea'];
  const NOME_IV = { hp: 'HP', atk: 'Ataque', def: 'Defesa', spAtk: 'Ataque Especial', spDef: 'Defesa Especial', speed: 'Velocidade' };
  const ORDEM_IV = ['hp', 'atk', 'def', 'spAtk', 'spDef', 'speed']; // ordem do motor: hp, atk, def, spa, spd, spe
  const XP_MULT_PADRAO = 1.98;
  // Nivel do selvagem de caçadas lido do mapa do jogo (slug sem acento, minusculo). Só entra o que foi visto (hoje só a forma Trash, coleta de 10/12);
  // é o 2º lugar de consulta, depois do nível medido ao vivo (nivelDoSelvagemMedido) e antes da tabela da espécie, com aviso.
  const NIVEL_DO_MAPA = { wormadam_trash_cloak_sinnoh: 2000 };
  const SELVAGENS_POR_ONDA_HOENN = 12; // medido na coleta de Hoenn (mensagem de spawn com 12 selvagens); outras regioes seguem sem dado

  const norm = (s) => String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

  // ---------------------------------------------------------------- formatacao (pt-BR sem depender de ICU)
  function milhar(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }
  function decimal(n, casas) { return n.toFixed(casas).replace('.', ','); }
  function compacto(n) {
    if (!(n > 0)) return '0';
    if (n >= 1e9) return decimal(n / 1e9, 1) + ' bi';
    if (n >= 1e6) return decimal(n / 1e6, 1) + ' M';
    if (n >= 1e4) return decimal(n / 1e3, 1) + ' mil';
    return milhar(n);
  }
  const vezes = (n) => (n >= 10 ? milhar(n) : decimal(n, 1)) + (Math.abs(n - 1) < 0.05 ? ' vez' : ' vezes');

  /** XP do treinador por abate = XP base x bonusXp.tr (o jogo entrega no welcome; conferido: xpTreinador / xp = bonusXp.tr). null se nao veio. */
  function bonusXpDaConta(estado) {
    const v = estado && estado.bonusXp && num(estado.bonusXp.tr);
    return v && v > 0 ? v : null;
  }

  function criar(SimFarm, DADOS) {
    const sim = SimFarm.criar(DADOS);
    const porNome = new Map();
    for (const e of DADOS.especies) {
      const k = norm(e.nome);
      if (!porNome.has(k)) porNome.set(k, []);
      porNome.get(k).push(e);
    }
    const cacadaOutland = new Map(DADOS.cacadas.filter((c) => c.regiao === 'Outland').map((c) => [norm(c.nome), c]));

    // -------------------------------------------------------------- ficha -> candidato
    function ivsDaFicha(ficha, palpites) {
      const orig = ficha && ficha.ivs && typeof ficha.ivs === 'object' ? ficha.ivs : {};
      const lidos = ORDEM_IV.map((k) => num(orig[k]));
      const presentes = lidos.filter((v) => v !== null);
      const media = presentes.length ? Math.round(presentes.reduce((s, v) => s + v, 0) / presentes.length) : 16;
      const falta = [];
      const ivs = lidos.map((v, i) => { if (v === null) { falta.push(NOME_IV[ORDEM_IV[i]]); return media; } return v; });
      if (falta.length) palpites.push('IV de ' + falta.join(', ') + ' não veio na ficha: usei a média (' + media + ').');
      return { ivs, ivPalpite: falta.length > 0 };
    }

    function refinoDaFicha(ficha, palpites) {
      const r = ficha && ficha.refino && typeof ficha.refino === 'object' ? ficha.refino : null;
      if (!r) return 0;
      const v = ['hp', 'atk', 'def', 'spAtk', 'spDef'].map((k) => num(r[k]) || 0);
      if (v.every((x) => x === v[0])) return v[0];
      const media = Math.round(v.reduce((s, x) => s + x, 0) / v.length);
      palpites.push('Refino diferente em cada atributo: o simulador só aceita um valor, usei a média (' + media + ').');
      return media;
    }

    // [lido] campo de Z-Move na ficha, se existir (hoje nenhuma ficha amostrada tem)
    function zDaFicha(ficha) {
      for (const k of ['zMove', 'zmove', 'z', 'zMoveAtivo']) if (typeof ficha[k] === 'boolean') return ficha[k];
      return null;
    }
    // formas Mega da especie (so as que existem em DADOS), para perguntar uma vez
    function megasDe(nomeEspecie) {
      const base = norm(nomeEspecie);
      const achadas = [];
      for (const e of DADOS.especies) {
        if (!e.mega) continue;
        const n = norm(e.nome);
        if (n.startsWith('mega ') && (n === 'mega ' + base || n.startsWith('mega ' + base + ' '))) achadas.push(e);
      }
      return achadas;
    }

    function resolverEspecie(nome) {
      const lista = porNome.get(norm(nome));
      return lista && lista.length ? lista[0] : null;
    }

    /** Ficha do deposito -> candidato do motor. escolhas = { mega: 'nao' | idDaEspecieMega, z: true | false } (so o que ja foi respondido). */
    function fichaParaCandidato(ficha, escolhas) {
      const esc = escolhas || {};
      const palpites = [];
      const perguntas = [];
      let esp = resolverEspecie(ficha.nome);
      if (!esp) throw new Error('espécie fora da tabela: ' + ficha.nome);
      const jaMega = !!esp.mega;
      if (!jaMega) {
        const megas = megasDe(esp.nome);
        if (megas.length) {
          if (esc.mega === undefined || esc.mega === null) {
            perguntas.push({ tipo: 'mega', pokemonId: ficha.id, texto: 'Seu ' + esp.nome + ' usa a forma Mega?', opcoes: [{ valor: 'nao', rotulo: 'Não' }].concat(megas.map((m) => ({ valor: m.id, rotulo: m.nome }))) });
            palpites.push('Mega: a ficha não diz se o ' + esp.nome + ' usa a forma Mega, por isso contei como não.');
          } else if (esc.mega !== 'nao') {
            const m = megas.find((x) => x.id === Number(esc.mega));
            if (m) esp = m;
          }
        }
      }
      let z;
      const zLido = zDaFicha(ficha);
      if (zLido !== null) z = zLido;
      else if (esc.z === true || esc.z === false) z = esc.z;
      else {
        z = false;
        perguntas.push({ tipo: 'z', pokemonId: ficha.id, texto: 'Seu ' + ficha.nome + ' usa Z-Move?', opcoes: [{ valor: false, rotulo: 'Não' }, { valor: true, rotulo: 'Sim' }] });
        palpites.push('Z-Move: a ficha não diz se o ' + ficha.nome + ' usa, por isso contei como não.');
      }
      const { ivs, ivPalpite } = ivsDaFicha(ficha, palpites);
      const q = num(ficha.quality);
      const pot = num(ficha.potencia);
      if (num(ficha.level) === null || !(ficha.level >= 1)) palpites.push('Nível não veio na ficha: usei 1.');
      if (q === null) palpites.push('Qualidade não veio na ficha: usei 1.');
      if (pot === null) palpites.push('Potência não veio na ficha: usei P1.');
      const candidato = {
        especie: esp.id,
        nivel: num(ficha.level) >= 1 ? ficha.level : 1,
        pot: pot === null ? 1 : pot,
        q: q === null ? 1 : q,
        ivs,
        aoe: !!ficha.tmAoe,
        z: !!z,
        zTipo: z ? (ficha.tmElemental || esp.t1) : '',
        shiny: !!ficha.shiny,
        refino: refinoDaFicha(ficha, palpites),
      };
      if (ivPalpite) candidato.ivPalpite = true;
      return { candidato, palpites, perguntas, especie: esp };
    }

    // -------------------------------------------------------------- caçada
    /** Nivel dos selvagens da caçada atual, lido dos eventos spawn pelo assistente (nivelMin/nivelMax do trecho da MESMA caçada). So vale quando todos tiveram o mesmo nivel; senao null (nao inventa). */
    function nivelDoSelvagemMedido(med, slug) {
      if (!med || typeof med !== 'object' || !slug) return null;
      const lista = [];
      if (med.atual) lista.push(med.atual);
      if (Array.isArray(med.anteriores)) for (let i = med.anteriores.length - 1; i >= 0; i--) lista.push(med.anteriores[i]);
      for (const x of lista) {
        if (!x || x.slug !== slug) continue;
        const mn = num(x.nivelMin), mx = num(x.nivelMax);
        if (mn !== null && mn === mx && mn >= 1 && mn <= 100000) return mn;
      }
      return null;
    }

    /** huntSlug/outlandTier -> caçada do motor. Slug desconhecido: estimativa pela espécie do slug, com aviso. Sem espécie: cacada null. */
    function cacadaDoEstado(estado, medicao) {
      const slug = estado && typeof estado.huntSlug === 'string' ? estado.huntSlug : '';
      if (!slug) return { cacada: null, motivo: 'sem-slug' };
      const chave = norm(slug.replace(/_/g, ' '));
      // Outland: o nivel do selvagem e o da area (150, provado na coleta de 10/12), nunca o nivel do tier do catalogo (ex.: 3250).
      const out = cacadaOutland.get(chave);
      if (out) return { cacada: out, outland: true, estimada: false, slug };
      const partes = chave.split(' ');
      let regiao = '';
      if (REGIOES.includes(partes[partes.length - 1])) regiao = partes.pop();
      // O slug de forma traz o manto: wormadam_trash_cloak_sinnoh = "Wormadam Trash"; wormadam_plant_cloak_sinnoh = "Wormadam" (forma Plant e a base).
      let e = resolverEspecie(partes.join(' '));
      if (!e && partes[partes.length - 1] === 'cloak') {
        const semManto = partes.slice(0, -1);
        e = resolverEspecie(semManto.join(' ')) || (semManto[semManto.length - 1] === 'plant' ? resolverEspecie(semManto.slice(0, -1).join(' ')) : null);
      }
      if (e && e.nivelHunt > 0) {
        const nomeReg = regiao ? regiao.charAt(0).toUpperCase() + regiao.slice(1) : '';
        // Nivel do selvagem lido do mapa do jogo (coleta de 10/12, docs/SIMULADOR-AMOSTRAS.md): vale mais que o nivelHunt da especie.
        // Nivel lido ao vivo dos selvagens (spawn) da caçada atual vale para qualquer forma/espécie; depois o do mapa (so Trash); a tabela e so o ultimo recurso.
        const nivelAoVivo = nivelDoSelvagemMedido(medicao, slug);
        const nivelMapa = nivelAoVivo || NIVEL_DO_MAPA[chave.replace(/ /g, '_')];
        const nivel = nivelMapa || e.nivelHunt;
        const cacada = { id: 'estimada:' + slug, nome: e.nome + (nomeReg ? ', ' + nomeReg : ''), regiao: nomeReg || '?', nivel, especies: [e.id], palpites: [] };
        // Slug especie_regiao com as duas partes conhecidas: caçada normal, sem aviso de erro. So o que foi estimado entra nos palpites.
        if (regiao) {
          return {
            cacada, outland: false, estimada: false, slug,
            palpite: nivelMapa
              ? 'Nível do selvagem (' + nivel + '): ' + (nivelAoVivo ? 'lido dos selvagens que apareceram nesta caçada' : 'lido do mapa do jogo para esta caçada') + '; a tabela da espécie diz ' + e.nivelHunt + ', não usei.'
              : 'Nível do selvagem (' + e.nivelHunt + '): é o nível de caça do ' + e.nome + ', tirado da tabela do jogo; só conferi em Barboach, em Hoenn.',
          };
        }
        return {
          cacada, outland: false, estimada: true, slug,
          aviso: 'A caçada "' + slug + '" não está na minha tabela: estimei pelo ' + e.nome + ' no nível ' + nivel + (nivelMapa ? ' (lido dos selvagens/mapa)' : ' da espécie') + '.',
        };
      }
      return { cacada: null, motivo: 'desconhecida', slug };
    }

    // -------------------------------------------------------------- resposta da janela
    function vazio(motivo) {
      const m = {
        conta: 'Ainda não tenho sua conta.',
        deposito: 'Li a conta, mas ainda não tenho a lista dos seus pokémons.',
      };
      return { estado: 'vazio', motivo, titulo: m[motivo] || m.conta, texto: 'Ligue o Modo assistente ou abra a conta no jogo para eu ler seu Pokémon e a caçada.', botao: 'Ligar o Modo assistente' };
    }

    function fraseDe(nome, r, cacada, outland) {
      const out = outland ? ' Na Outland o XP por abate é o mesmo em todas as caçadas, então não adianta trocar: fique onde está.' : '';
      if (r.sobrevive === 'aguenta') {
        if (outland) return 'Seu ' + nome + (r.todosMatamEmUm ? ' mata cada selvagem com um golpe aqui.' : ' dá conta dos selvagens daqui.') + ' Fique onde está: qualquer outra caçada da Outland rende igual.';
        return 'Seu ' + nome + ' derruba os selvagens com folga em ' + cacada.nome + '.';
      }
      if (r.sobrevive === 'apertado') return 'O ' + nome + ' dá conta daqui, mas leva pancada forte. Fica no limite: se faltar cura ou item, ele pode cair.' + out;
      if (outland) return 'Aqui o ' + nome + ' não segura: os selvagens da Outland são fortes demais para ele. Trocar de caçada da Outland não muda isso, porque todas têm o mesmo nível de selvagem; o caminho é reforçar o pokémon (nível, qualidade, refino) antes de voltar.';
      return 'Aqui o ' + nome + ' não segura: os selvagens são fortes demais para ele. Esta caçada está pesada para o nível dele.';
    }

    /** O trecho medido pelo assistente que serve a esta caçada e a este pokémon: o aberto agora, senão o mais recente já fechado. Só confiável vira número. */
    function medidoDe(med, slug, ativoId) {
      if (!med || typeof med !== 'object' || !slug) return null;
      const lista = [];
      if (med.atual) lista.push(med.atual);
      if (Array.isArray(med.anteriores)) for (let i = med.anteriores.length - 1; i >= 0; i--) lista.push(med.anteriores[i]);
      const dele = lista.filter((x) => x && x.slug === slug && x.ativoId === ativoId);
      if (!dele.length) return null;
      const bom = dele.find((x) => x.confiavel && x.porMinuto);
      if (bom) {
        const pm = bom.porMinuto;
        const min = Math.round((num(bom.tempoAtivoSeg) || 0) / 6) / 10;
        const abates = (num(pm.abates) || 0) * 60, xp = (num(pm.xpTreinador) || 0) * 60, ouro = (num(pm.ouro) || 0) * 60, drops = (num(pm.drops) || 0) * 60;
        return {
          estado: 'medido', minutos: min, nivelMin: num(bom.nivelMin), nivelMax: num(bom.nivelMax), abatesPorHora: abates, xpPorHora: xp, ouroPorHora: ouro, dropsPorHora: drops, selvagensPorOnda: num(bom.selvagensPorOnda),
          texto: 'medido: ' + milhar(abates) + ' abates, ' + compacto(xp) + ' XP e ' + compacto(ouro) + ' de ouro por hora (' + String(min).replace('.', ',') + ' min de caçada)',
        };
      }
      const t = dele[0];
      const min = Math.round((num(t.tempoAtivoSeg) || 0) / 6) / 10;
      return { estado: 'medindo', minutos: min, texto: 'ainda medindo: ' + String(min).replace('.', ',') + ' min e ' + (num(t.abates) || 0) + ' abates de caçada; preciso de 5 min e 30 abates para confiar no número' };
    }

    /**
     * Compara a sua caçada medida com a média dos jogadores (agregado baixado). Só mostra com amostra de 5 instalações ou mais;
     * com 20 ou mais diz que a amostra é boa. NUNCA troca o número medido: é só um texto ao lado dele.
     */
    function compararAgregado(medido, agregado) {
      if (!medido || medido.estado !== 'medido' || !agregado || !Array.isArray(agregado.celulas)) return null;
      const certa = agregado.celulas.filter((c) => c && num(c.n) >= 5 && c.xpMin && num(c.xpMin.mediana) > 0);
      const igual = certa.find((c) => c.nivelMin === medido.nivelMin && c.nivelMax === medido.nivelMax);
      const c = igual || certa.find((x) => medido.nivelMin != null && x.nivelMin <= medido.nivelMax && x.nivelMax >= medido.nivelMin);
      // Opção ligada, mas sem célula com 5 jogadores ou mais para esta caçada (inclui k = 4): diz isso, sem número nenhum.
      if (!c) return { n: null, semDados: true, boaAmostra: false, diferencaPct: null, texto: 'Comparação com outros jogadores: sem dados suficientes ainda (só mostro com 5 jogadores ou mais medindo esta caçada).' };
      const meu = medido.xpPorHora, med = c.xpMin.mediana * 60;
      if (!(meu > 0) || !(med > 0)) return null;
      const dif = Math.round((meu - med) / med * 100);
      const quanto = Math.abs(dif) < 3 ? 'no mesmo nível da' : Math.abs(dif) + '% ' + (dif > 0 ? 'acima da' : 'abaixo da');
      const amostra = num(c.n) >= 20 ? '' : ' (amostra pequena)';
      return { n: num(c.n), semDados: false, boaAmostra: num(c.n) >= 20, diferencaPct: dif, texto: 'Sua medição: XP por hora ' + quanto + ' mediana de ' + num(c.n) + ' jogadores nesta caçada (mediana: ' + compacto(med) + ' por hora)' + amostra + '.' };
    }

    /**
     * Painel de caçada medida: o que o assistente já mediu, por caçada (slug) e pokémon. Só trechos confiáveis; só números, o slug e o nome
     * da espécie (da lista de pokémons que o simulador já lê). Média ponderada pelo tempo ativo. Nada daqui vai para fora do computador.
     */
    function historicoMedido(med, pokemons) {
      if (!med || typeof med !== 'object') return [];
      const lista = [];
      if (Array.isArray(med.anteriores)) for (const x of med.anteriores) lista.push(x);
      if (med.atual) lista.push(med.atual);
      const grupos = new Map();
      lista.forEach((x, ordem) => {
        if (!x || !x.confiavel || !x.porMinuto || typeof x.slug !== 'string' || !(num(x.tempoAtivoSeg) > 0)) return;
        const chave = x.slug + '|' + x.ativoId;
        let g = grupos.get(chave);
        if (!g) { g = { slug: x.slug, ativoId: x.ativoId, trechos: 0, seg: 0, abates: 0, xp: 0, ouro: 0, drops: 0, nivelMin: null, nivelMax: null, ordem }; grupos.set(chave, g); }
        const w = num(x.tempoAtivoSeg), pm = x.porMinuto;
        g.trechos++; g.seg += w; g.ordem = ordem;
        g.abates += (num(pm.abates) || 0) * w; g.xp += (num(pm.xpTreinador) || 0) * w; g.ouro += (num(pm.ouro) || 0) * w; g.drops += (num(pm.drops) || 0) * w;
        if (num(x.nivelMin) != null) g.nivelMin = g.nivelMin == null ? num(x.nivelMin) : Math.min(g.nivelMin, num(x.nivelMin));
        if (num(x.nivelMax) != null) g.nivelMax = g.nivelMax == null ? num(x.nivelMax) : Math.max(g.nivelMax, num(x.nivelMax));
      });
      const fichas = Array.isArray(pokemons) ? pokemons.filter((p) => p && typeof p === 'object') : [];
      return [...grupos.values()].sort((a, b) => b.ordem - a.ordem).slice(0, 12).map((g) => {
        const ficha = fichas.find((p) => p.id === g.ativoId);
        const cac = cacadaDoEstado({ huntSlug: g.slug }, null);
        const porHora = (soma) => soma / g.seg * 60;
        return {
          slug: g.slug,
          cacada: cac.cacada ? cac.cacada.nome : g.slug,
          pokemon: ficha && typeof ficha.nome === 'string' ? ficha.nome : 'outro pokémon',
          trechos: g.trechos,
          minutos: Math.round(g.seg / 6) / 10,
          nivelMin: g.nivelMin, nivelMax: g.nivelMax,
          abatesPorHora: porHora(g.abates), xpPorHora: porHora(g.xp), ouroPorHora: porHora(g.ouro), dropsPorHora: porHora(g.drops),
        };
      });
    }

    /** snapshot = { conta: { estado }, deposito: { pokemons } } (ou null); escolhas = { [idDoPokemon]: { mega, z } }; medidos = { selvagensPorOnda, tempoFixo } (opcional). */
    function responder(snapshot, escolhas, medidos) {
      const estado = snapshot && snapshot.conta && snapshot.conta.estado;
      if (!estado) return vazio('conta');
      const lista = snapshot.deposito && Array.isArray(snapshot.deposito.pokemons) ? snapshot.deposito.pokemons : null;
      if (!lista) return vazio('deposito');
      // o ativo precisa ter id definido nos dois lados: undefined === undefined nao pode casar com um item sem id
      const idAtivo = estado.activeId;
      const ficha = idAtivo === undefined || idAtivo === null ? null : lista.find((p) => p && p.id !== undefined && p.id !== null && p.id === idAtivo);
      if (!ficha) return { estado: 'sem-pokemon', titulo: 'Não achei seu pokémon ativo.', texto: 'A lista de pokémons não traz o que está caçando agora. Leia a conta de novo daqui a pouco.', botao: '' };
      const cac = cacadaDoEstado(estado, snapshot.medicao);
      const avisos = [];
      if (!cac.cacada) {
        return { estado: 'sem-cacada', pokemon: { id: ficha.id, nome: ficha.nome, nivel: ficha.level }, titulo: 'Não reconheci a caçada atual.', texto: cac.slug ? 'A caçada "' + cac.slug + '" não está na minha tabela, então não dá nem para estimar.' : 'A conta não está caçando agora.', botao: '' };
      }
      if (cac.aviso) avisos.push(cac.aviso);
      let fc;
      try { fc = fichaParaCandidato(ficha, (escolhas || {})[ficha.id]); } catch (e) {
        return { estado: 'sem-pokemon', pokemon: { id: ficha.id, nome: ficha.nome, nivel: ficha.level }, titulo: 'Não conheço este pokémon.', texto: 'A espécie "' + ficha.nome + '" não está na tabela do simulador.', botao: '' };
      }
      const bonus = bonusXpDaConta(estado);
      const opcoes = { abates: 60 };
      let ondaMedida = false;
      if (medidos && medidos.selvagensPorOnda > 0) { opcoes.selvagensPorOnda = medidos.selvagensPorOnda; ondaMedida = true; }
      else if (cac.cacada.regiao === 'Hoenn') { opcoes.selvagensPorOnda = SELVAGENS_POR_ONDA_HOENN; ondaMedida = true; }
      if (medidos && medidos.tempoFixo > 0) opcoes.tempoFixo = medidos.tempoFixo;
      if (bonus && bonus > 0) opcoes.xpMult = bonus;
      const r = sim.simular(fc.candidato, cac.cacada, opcoes);
      const palpites = [];
      if (cac.aviso) palpites.push(cac.aviso);
      if (cac.palpite) palpites.push(cac.palpite);
      for (const p of fc.palpites) palpites.push(p);
      if (!(bonus && bonus > 0)) palpites.push('Bônus de XP da conta não veio no estado: usei x' + decimal(XP_MULT_PADRAO, 2) + '.');
      for (const p of r.palpites) {
        if (p.chave === 'onda' && ondaMedida) palpites.push('Selvagens por onda (' + opcoes.selvagensPorOnda + '): medido numa coleta só, em Hoenn; nas outras regiões ninguém mediu.');
        else palpites.push(p.texto);
      }
      if (!cac.outland && cac.cacada.nivel > 500) palpites.push('XP por abate acima do nível 500: uso a fórmula do próprio jogo, que bateu exata em 150 e 500; acima disso ainda não foi conferida.');
      const nome = fc.especie.nome;
      const medido = medidoDe(snapshot.medicao, estado.huntSlug, estado.activeId);
      let numeros = { abates: milhar(r.abatesPorHora), xp: compacto(r.xpPorHora), aguenta: r.sobrevive, abatesNum: r.abatesPorHora, xpNum: r.xpPorHora, origem: 'modelo' };
      if (medido && medido.estado === 'medido') {
        numeros = { abates: milhar(medido.abatesPorHora), xp: compacto(medido.xpPorHora), aguenta: r.sobrevive, abatesNum: medido.abatesPorHora, xpNum: medido.xpPorHora, origem: 'medido',
          modelo: { abates: numeros.abates, xp: numeros.xp, abatesNum: numeros.abatesNum, xpNum: numeros.xpNum } };
      }
      const detalhes = [
        ['Golpes para matar um selvagem', String(r.golpesParaMatar)],
        ['Folga de dano', vezes(r.folga) + ' a vida dele'],
        ['Pior pancada que você leva', Math.round(r.piorPancadaPct) + '% da sua vida'],
        ['Vantagem de tipo', r.vantagemTipo.textoAtaque + ' / ' + r.vantagemTipo.textoDefesa],
        ['Nível do selvagem', milhar(r.nivelSelvagem)],
        ['Vida de um selvagem', milhar(r.porEspecie[0].vidaSelvagem)],
      ];
      return {
        estado: 'pronto',
        pokemon: { id: ficha.id, nome, nivel: milhar(fc.candidato.nivel) },
        cacada: { nome: cac.cacada.nome, regiao: cac.cacada.regiao, nivel: cac.cacada.nivel, outland: !!cac.outland, estimada: !!cac.estimada },
        frase: fraseDe(nome, r, cac.cacada, !!cac.outland) + (r.extrapolado ? ' Acima do nível 850 a conta é só uma estimativa.' : ''),
        numeros,
        medido: medido && medido.estado ? medido : null,
        comparacao: compararAgregado(medido, snapshot.agregado),
        historico: historicoMedido(snapshot.medicao, lista),
        palpites,
        detalhes,
        perguntas: fc.perguntas,
        avisos,
        outland: !!cac.outland,
      };
    }

    // -------------------------------------------------------------- vale comprar
    /** Limites reais do jogo (wiki: qualidade 0,8 a 1,8; potência inteira 1 a 5; IV inteiro 1 a 32; refino inteiro sem teto, mas acima de 100 é erro de digitação; nível inteiro 1 ou mais). Devolve os campos digitados fora do limite. */
    function foraDoLimite(f) {
      const out = [];
      if (!f) return ['sem pokémon oferecido'];
      const inteiro = (v) => typeof v === 'number' && isFinite(v) && Math.floor(v) === v;
      const lv = num(f.level);
      if (lv === null || !inteiro(lv) || lv < 1 || lv > 10000) out.push('nível deve ser um número inteiro de 1 a 10000');
      const q = f.quality === undefined || f.quality === null ? null : num(f.quality);
      if (f.quality !== undefined && f.quality !== null && (q === null || q < 0.8 || q > 1.8)) out.push('qualidade deve ficar entre 0,8 e 1,8');
      const pt = f.potencia === undefined || f.potencia === null ? null : num(f.potencia);
      if (f.potencia !== undefined && f.potencia !== null && (pt === null || !inteiro(pt) || pt < 1 || pt > 5)) out.push('potência deve ser um número inteiro de 1 a 5');
      if (f.ivs && typeof f.ivs === 'object') {
        const ruim = ORDEM_IV.filter((k) => f.ivs[k] !== undefined && f.ivs[k] !== null && (num(f.ivs[k]) === null || !inteiro(num(f.ivs[k])) || num(f.ivs[k]) < 1 || num(f.ivs[k]) > 32));
        if (ruim.length) out.push('cada IV deve ser um número inteiro de 1 a 32');
      }
      if (f.refino && typeof f.refino === 'object') {
        const ruim = Object.keys(f.refino).filter((k) => { const v = num(f.refino[k]); return v === null || !inteiro(v) || v < 0 || v > 100; });
        if (ruim.length) out.push('refino deve ser um número inteiro de 0 a 100');
      }
      return out;
    }

    /**
     * Compara o pokémon OFERECIDO com o ativo agora, na mesma caçada e com as mesmas regras do motor.
     * Mostra os dois números: % a mais (ou a menos) de XP por hora e horas para o preço se pagar. Só diz "vale" quando o ganho passa da margem de erro
     * (MARGEM_VALE_PCT) E não falta dado (IV, refino, preço), a caçada não é extrapolada (nível > 850) e o oferecido não morre. Senão "não dá para dizer" com o motivo.
     * veredito: 'vale' | 'nao-vale' | 'margem' (dentro da margem de erro) | 'nao-da'.
     * opcoes = { escolhas: { [id]: {z, mega} }, preco: número em ouro ou null }.
     */
    const MARGEM_VALE_PCT = 15;
    function valeComprar(snapshot, oferecida, opcoes) {
      const op = opcoes || {};
      const base = responder(snapshot, op.escolhas);
      if (base.estado !== 'pronto') return { veredito: 'nao-da', motivo: 'não consegui ler a sua conta e o pokémon ativo agora', pctXp: null, horasParaPagar: null, textoHoras: '', texto: 'Não dá para dizer: não consegui ler o pokémon que você usa agora.' };
      const estado = snapshot.conta.estado;
      const cac = cacadaDoEstado(estado, snapshot.medicao);
      const ficha = snapshot.deposito.pokemons.find((p) => p && p.id === estado.activeId);
      const escolhas = op.escolhas || {};
      const fora = foraDoLimite(oferecida);
      if (fora.length) return { veredito: 'nao-da', motivo: 'valor fora do limite do jogo: ' + fora.join('; '), pctXp: null, horasParaPagar: null, textoHoras: '', texto: 'Não dá para dizer: recusei os dados digitados porque há valor fora do limite do jogo (' + fora.join('; ') + '). Corrija e compare de novo.' };
      let fa, fo;
      try { fa = fichaParaCandidato(ficha, escolhas[ficha.id]); fo = fichaParaCandidato(oferecida, escolhas[oferecida && oferecida.id]); } catch (e) {
        return { veredito: 'nao-da', motivo: 'não conheço a espécie do pokémon oferecido', pctXp: null, horasParaPagar: null, textoHoras: '', texto: 'Não dá para dizer: a espécie do pokémon oferecido não está na tabela do simulador.' };
      }
      const bonus = bonusXpDaConta(estado);
      const o = { abates: 60 };
      if (cac.cacada.regiao === 'Hoenn') o.selvagensPorOnda = SELVAGENS_POR_ONDA_HOENN;
      if (bonus && bonus > 0) o.xpMult = bonus;
      const ra = sim.simular(fa.candidato, cac.cacada, o);
      const ro = sim.simular(fo.candidato, cac.cacada, o);
      const pctXp = ra.xpPorHora > 0 ? Math.round((ro.xpPorHora / ra.xpPorHora - 1) * 1000) / 10 : null;
      const faltas = [];
      const temIvCompleto = (f) => !!(f && f.ivs && ORDEM_IV.every((k) => num(f.ivs[k]) !== null));
      if (!temIvCompleto(oferecida)) faltas.push('IV do pokémon oferecido');
      if (!temIvCompleto(ficha)) faltas.push('IV do seu pokémon');
      if (!oferecida || !oferecida.refino || typeof oferecida.refino !== 'object') faltas.push('refino do pokémon oferecido');
      if (!ficha.refino || typeof ficha.refino !== 'object') faltas.push('refino do seu pokémon');
      const preco = num(op.preco);
      if (preco === null || !(preco > 0)) faltas.push('preço legível');
      if (ra.extrapolado || ro.extrapolado) faltas.push('caçada até o nível 850 (acima disso a conta é só estimativa)');
      if (pctXp === null) faltas.push('XP por hora do seu pokémon (ele não aguenta esta caçada, não há o que comparar)');
      // horas para pagar: o ouro extra por hora vem do ouro MEDIDO da sua caçada, escalado pela diferença de abates do modelo
      let horasParaPagar = null, ouroExtraHora = null;
      let textoHoras;
      const med = medidoDe(snapshot.medicao, estado.huntSlug, estado.activeId);
      if (med && med.estado === 'medido' && med.ouroPorHora > 0 && ra.abatesPorHora > 0 && preco > 0) {
        const extra = med.ouroPorHora * (ro.abatesPorHora / ra.abatesPorHora - 1);
        if (extra > 0) { ouroExtraHora = extra; horasParaPagar = Math.round((preco / extra) * 10) / 10; textoHoras = 'o preço se paga em cerca de ' + decimal(horasParaPagar, 1) + ' horas de caçada'; }
        else textoHoras = 'com este pokémon o ouro por hora não sobe, então o preço não se paga em ouro';
      } else {
        textoHoras = 'horas para se pagar: falta medir o ouro (alguns minutos de caçada com o Modo assistente ligado)';
      }
      const morre = ro.sobrevive === 'morre';
      let veredito, motivo = '';
      if (faltas.length) { veredito = 'nao-da'; motivo = 'falta ' + faltas.join(', '); }
      else if (!morre && pctXp > MARGEM_VALE_PCT && horasParaPagar === null) { veredito = 'nao-da'; motivo = med && med.estado === 'medido' && med.ouroPorHora > 0 ? 'com este pokémon o ouro por hora não sobe, o preço não se paga em ouro' : 'falta medir o ouro, então só dá para mostrar a diferença de XP'; }
      else if (morre) { veredito = 'nao-vale'; motivo = 'o pokémon oferecido não aguenta esta caçada'; }
      else if (pctXp > MARGEM_VALE_PCT) veredito = 'vale';
      else if (pctXp < -MARGEM_VALE_PCT) veredito = 'nao-vale';
      else veredito = 'margem';
      const pctTxt = pctXp === null ? '' : (pctXp >= 0 ? '+' : '') + decimal(pctXp, 1) + '% de XP por hora';
      const cab = { vale: 'Vale comprar', 'nao-vale': 'Não vale', margem: 'Diferença dentro da margem de erro (' + MARGEM_VALE_PCT + '%), não dá para dizer que vale', 'nao-da': 'Não dá para dizer' }[veredito];
      const texto = cab + (motivo ? ': ' + motivo : '') + (pctTxt ? '. ' + pctTxt : '') + '; ' + textoHoras + '.';
      // Explicação em frases (IA local 0.9): modelo de texto fixo. NÃO calcula nada: só escreve os números que o motor já devolveu (ra/ro/med) e o veredito acima.
      const numeros = {
        xpHoraAtivo: ra.xpPorHora, xpHoraOferecido: ro.xpPorHora, abatesHoraAtivo: ra.abatesPorHora, abatesHoraOferecido: ro.abatesPorHora,
        pctXp, margemPct: MARGEM_VALE_PCT, preco: preco, horasParaPagar, ouroExtraHora, ouroHoraMedido: med && med.estado === 'medido' ? med.ouroPorHora : null, sobrevive: ro.sobrevive,
      };
      const explicacao = explicarVale({ veredito, motivo, numeros, caca: cac.cacada ? cac.cacada.nome : '' });
      return { veredito, motivo, pctXp, margemPct: MARGEM_VALE_PCT, horasParaPagar, textoHoras, sobrevive: ro.sobrevive, texto, numeros, explicacao };
    }

    /**
     * Texto da explicação do "Vale comprar?": só repete os números de `v.numeros` (que são a saída do motor) com o mesmo formato de milhar() e decimal().
     * Sem cálculo próprio e sem número que o motor não tenha dado; campo ausente vira "sem número" em vez de inventar.
     */
    function explicarVale(v) {
      const n = v.numeros || {};
      const tem = (x) => typeof x === 'number' && isFinite(x);
      const l = [];
      const onde = v.caca ? ' em ' + v.caca : '';
      if (tem(n.xpHoraAtivo) && tem(n.xpHoraOferecido)) {
        l.push('Pela conta do motor' + onde + ', o pokémon que você usa rende ' + milhar(n.xpHoraAtivo) + ' XP por hora (' + milhar(n.abatesHoraAtivo) + ' abates por hora) e o oferecido rende ' + milhar(n.xpHoraOferecido) + ' XP por hora (' + milhar(n.abatesHoraOferecido) + ' abates por hora).');
      } else l.push('O motor não deu o XP por hora de um dos dois pokémon, então não há número para comparar.');
      if (tem(n.pctXp)) l.push('A diferença é de ' + (n.pctXp >= 0 ? '+' : '') + decimal(n.pctXp, 1) + '% de XP por hora; o veredito só muda para "vale" ou "não vale" quando passa de ' + n.margemPct + '%, que é a margem de erro do cálculo.');
      if (tem(n.horasParaPagar) && tem(n.preco) && tem(n.ouroExtraHora)) l.push('Na sua caçada o ouro medido é ' + milhar(n.ouroHoraMedido) + ' por hora; com o pokémon oferecido o ouro extra é ' + milhar(n.ouroExtraHora) + ' por hora. O preço de ' + milhar(n.preco) + ' de ouro dividido por esse ouro extra dá ' + decimal(n.horasParaPagar, 1) + ' horas para se pagar.');
      else if (tem(n.preco)) l.push('Preço digitado: ' + milhar(n.preco) + ' de ouro; não há número de horas para se pagar' + (v.motivo ? ' (' + v.motivo + ')' : '') + '.');
      if (n.sobrevive === 'morre') l.push('O motor diz que o pokémon oferecido não aguenta esta caçada.');
      else if (n.sobrevive === 'apertado') l.push('O motor diz que o pokémon oferecido aguenta, mas no limite.');
      l.push(v.veredito === 'vale' ? 'Conclusão: vale comprar.' : v.veredito === 'nao-vale' ? 'Conclusão: não vale comprar.' : v.veredito === 'margem' ? 'Conclusão: a diferença está dentro da margem de erro, não dá para dizer que vale.' : 'Conclusão: não dá para dizer' + (v.motivo ? ' (' + v.motivo + ')' : '') + '.');
      return l;
    }

    return { responder, fichaParaCandidato, cacadaDoEstado, valeComprar, explicarVale, sim };
  }

  return { criar, compacto, milhar, bonusXpDaConta, SELVAGENS_POR_ONDA_HOENN };
});
