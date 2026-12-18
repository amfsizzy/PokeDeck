/* motor.js : calculo puro do simulador de farm do pokeidle.io.
 * Sem tela, sem arquivo, sem rede. Funciona igual no navegador (<script src>, vira window.SimFarm) e no Node
 * (require / import default de CommonJS). Formato escolhido para encaixar no PokeDeck, cujos scripts de pagina
 * (pvp.js, bonus.js, recompra.js) sao arquivos .js simples, sem import/export, embutidos como recurso.
 *
 * Origem das regras: modelo/sim-caca.mjs (02/12, calibrado em 6 pontos reais do Hunt Analyser), copiado aqui sem
 * dependencia de arquivo. Rotulos: FATO = escrito numa fonte local; CALCULO = sai da formula; PALPITE = parametro
 * sem fonte (aparece marcado no resultado, em `palpites`).
 *
 * Uso:
 *   const sim = SimFarm.criar(DADOS_SIMULADOR);
 *   const r = sim.simular(candidato, cacada, opcoes);
 *   candidato = { especie: id|nome, nivel, pot(1-5), q, ivs[6] (hp,atk,def,spa,spd,spe) | iv | ivTotal, shiny, refino, aoe, z, zTipo }
 *   cacada    = objeto de dados.cacadas ou o id dele ("outland-2022")
 *   opcoes    = { selvagensPorOnda=1, tempoFixo=3.45, forca='medio'|'baixo'|'alto', abates=60, xpMult=1.98, bike='nenhuma', caminhada=0.7 }
 */
(function (raiz, fabrica) {
  const SimFarm = fabrica();
  if (typeof module !== 'undefined' && module.exports) module.exports = SimFarm;
  raiz.SimFarm = SimFarm;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  // ------------------------------------------------------------ constantes (FATO, completo/wiki/05-stats.md, 16-combate.md)
  const K = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];
  const EXPO = { hp: 0.95, atk: 0.8, def: 0.8, spa: 0.8, spd: 0.8, spe: 0.95 };
  const BONUS_POT = [0, 0.05, 0.1, 0.25, 1]; // P1..P5 (P5 = +100% e PALPITE moderado, nota de 02/12)
  const MULT_HP_SELVAGEM = 5;
  const MULT_DANO_SELVAGEM = 1.8;
  const INTERVALO_SELVAGEM_S = 1.4;
  const INVESTIDA_POWER = 30;
  const INVESTIDA_S = 2.0;
  const INTERVALO_GOLPES_S = 0.9;
  const ALEATORIO_MEDIO = 0.925; // media do sorteio 0,85 a 1,00
  const Z_POWER = 2800;
  const Z_CD_S = 60;
  const Z_ALVOS_DIAGONAL = 3;
  const VELOCIDADE_BIKE = { nenhuma: 0, comum: 1, incomum: 1.2, rara: 1.6, mitica: 2, lendaria: 2.5 };
  const IV_MEDIO_SELVAGEM = 16.5; // IV medio do sorteio 1 a 32
  const XP_MULT_CONTA = 1.98; // informado pela dona do projeto
  // AJUSTADO A 2 PONTOS MEDIDOS no socket (nivel 150 = 13.508 e nivel 500 = 60.804), os dois exatos. Ate o 150 a forma 0,6 x n^2 + 8 e a do jogo;
  // acima, 13.500 x (n/150)^1,25 e INFERIDA desses 2 pontos (a fonte do jogo nao esta no repositorio): so ha 1 ponto acima de 150, pedir mais coleta.
  const XP_ANCORA = 0.6 * 150 * 150;
  const xpPorAbate = (n) => (n <= 150 ? Math.floor((6 * n * n) / 10) + 8 : Math.round(XP_ANCORA * Math.pow(n / 150, 1.25)));

  // CALIBRACAO nos 6 pontos reais (AJUSTE, nao regra publicada; ver modelo/abates-por-hora.md secao 1)
  const CALIB = {
    C: 18.5,
    KAPPA: 0.92,
    T_FIXO_S: 3.45, // caminhada + pausa entre ondas por abate
    F_MIN_S: 4.218 - 3.45, // luta minima por abate
    CAMINHADA: 0.7, // PALPITE: fatia do tempo fixo que e caminhada
    APRIMORADO: 1, // PALPITE: fator de stats aprimorados
  };
  const TETO_KPH = 3600 / (CALIB.T_FIXO_S + CALIB.F_MIN_S);

  // Forca dos selvagens (PALPITE): fator sobre o stat calibrado. medio = calibrado (1). baixo = IV 1, q 0,8; alto = IV 32, q 1,5
  // (cenarios de modelo/facilidade-de-matar.md), com base 60 como no comentario do sim-caca.mjs: (60+2iv)/(60+32) x q^0,8.
  const fatorForca = (iv, q) => ((60 + 2 * iv) / (60 + 2 * 16)) * Math.pow(q, 0.8);
  const FORCA = { baixo: fatorForca(1, 0.8), medio: 1, alto: fatorForca(32, 1.5) };

  const lim = (v, a, b) => Math.min(b, Math.max(a, v));

  // ------------------------------------------------------------ recarga (calculadora/cooldown-golpes.mjs)
  function cooldownDoPoder(power) {
    const p = Number.isFinite(power) && power > 15 ? power : 15;
    const seg = p <= 100 ? 10 + ((p - 15) * 20) / 85 : 30 + ((p - 100) * 30) / 500;
    return Math.round(seg * 10) / 10;
  }
  const potencialSpeed = (s) => Math.min(7, s <= 120 ? s / 20 : 6 + (s - 120) / 40);
  const ivSpd = (iv) => Math.min(32, Math.max(1, Math.round(Number(iv) || 1)));
  const descontoSpeedPct = (speedBase, iv) => potencialSpeed(speedBase) * (ivSpd(iv) / 32);

  function criar(dados) {
    const esp = new Map(dados.especies.map((e) => [e.id, e]));
    const porNome = new Map();
    for (const e of dados.especies) if (!porNome.has(e.nome)) porNome.set(e.nome, e);
    const cacadaPorId = new Map(dados.cacadas.map((c) => [c.id, c]));
    const tipos = dados.tipos;
    const DIAGONAL = dados.diagonal;
    const golpesDe = (id) => (dados.golpes[id] || []).map((g) => ({ nome: g[0], tipo: g[1], cat: g[2], power: g[3] }));

    // -------------------------------------------------------- tipos
    const AMPLIFICA = new Map([[0, 0], [0.25, 1 / 6], [0.5, 1 / 3], [1, 1], [2, 2.5], [4, 5.5]]);
    function mult1(atq, def) {
      if (def === atq) return DIAGONAL[atq] !== undefined ? DIAGONAL[atq] : 1;
      const l = tipos[atq] || {};
      return l[def] !== undefined ? l[def] : 1;
    }
    function efetividade(atq, t1, t2, amplificar) {
      let v = mult1(atq, t1);
      if (t2 && t2 !== t1) v *= mult1(atq, t2);
      if (amplificar === false) return v;
      return AMPLIFICA.has(v) ? AMPLIFICA.get(v) : v;
    }

    // -------------------------------------------------------- atributos (FATO, validada em conferencia/validacao-formula.md)
    function statsDe(e, { nivel, iv = 16, ivs = null, q = 1, pot = 1, shiny = false, refino = 0 }) {
      const ivv = ivs || K.map(() => iv);
      const m = (1 + BONUS_POT[lim(Math.round(pot), 1, 5) - 1]) * (shiny ? 3 : 1);
      const out = {};
      K.forEach((k, i) => {
        const base = e[k] + (k === 'spe' ? 0 : refino);
        out[k] = Math.round((base + 2 * ivv[i]) * (nivel / 100) * Math.pow(q, EXPO[k]) * m);
      });
      out.ivSpd = ivv[5];
      return out;
    }
    // Vida de combate = max(24, arred(HP x 12)) [FATO: completo/wiki/05-stats.md:55-57 e completo/wiki/06-nota.md:89; o selvagem ainda leva x5 por cima]
    const hpCombate = (hpStat) => Math.max(24, Math.round(hpStat * 12));

    function montarLutador(cfg) {
      const e = cfg.esp;
      const st = statsDe(e, cfg);
      const lista = golpesDe(e.id).filter((g) => g.power > 15);
      const desc = descontoSpeedPct(e.spe, st.ivSpd) / 100;
      const golpes = lista.map((g) => ({ ...g, cd: cooldownDoPoder(g.power) * (1 - desc), z: false }));
      if (cfg.z) golpes.push({ nome: 'Z-Move ' + cfg.z.tipo, tipo: cfg.z.tipo, cat: cfg.z.fisico ? 'P' : 'S', power: Z_POWER, cd: Z_CD_S * (1 - desc), z: true });
      const intervalo = cfg.intervaloFixo !== undefined ? cfg.intervaloFixo : Math.max(0.4, INTERVALO_GOLPES_S - 0.01 * st.ivSpd);
      const investida = Math.max(0.4, INVESTIDA_S - 0.01 * st.ivSpd);
      const hp = hpCombate(st.hp) * (cfg.multHp !== undefined ? cfg.multHp : 1);
      return { cfg, esp: e, st, golpes, intervalo, investida, hpMax: hp, tipos: [e.t1, e.t2 || null], multDano: cfg.multDano !== undefined ? cfg.multDano : 1, aoe: !!cfg.aoe };
    }

    // -------------------------------------------------------- dano (FATO, completo/wiki/16-combate.md:10-19)
    function danoDoGolpe(a, g, d) {
      const fis = g.cat === 'P';
      const atk = fis ? a.st.atk : a.st.spa;
      const def = Math.max(1, fis ? d.st.def : d.st.spd);
      const base = ((2 * a.cfg.nivel / 5 + 2) * g.power * (atk / def)) / 50 + 2;
      const stab = g.tipo === a.tipos[0] || g.tipo === a.tipos[1] ? 1.5 : 1;
      const ef = efetividade(g.tipo, d.tipos[0], d.tipos[1]);
      return Math.max(ef === 0 ? 0 : 1, base * stab * ef * ALEATORIO_MEDIO) * a.multDano;
    }
    function investidaDe(a, d) {
      let tipo = a.tipos[0];
      if (efetividade(tipo, d.tipos[0], d.tipos[1]) === 0 && a.tipos[1]) tipo = a.tipos[1];
      return { nome: 'Investida', tipo, cat: 'P', power: INVESTIDA_POWER };
    }
    const novoEstado = (a) => ({ pronto: a.golpes.map(() => 0), proxAto: 0, proxInv: 0 });
    // Escolha do golpe [FATO: completo/wiki/16-combate.md:23-27]: a cada ataque o pokemon usa, entre os golpes ja recarregados, o de maior
    // dano esperado contra o alvo (poder, STAB, tipo e Ataque contra Defesa); sem nenhum pronto, usa a Investida. Por isso nao e palpite.
    function proximoAto(a, e, d, agora) {
      let tPronto = Infinity;
      for (const p of e.pronto) tPronto = Math.min(tPronto, p);
      const tInv = e.proxInv;
      const t0 = Math.max(agora, e.proxAto, Math.min(tPronto, tInv));
      let melhor = -1; let melhorDano = -1;
      for (let i = 0; i < a.golpes.length; i++) {
        if (e.pronto[i] <= t0 + 1e-9) {
          const dn = danoDoGolpe(a, a.golpes[i], d);
          if (dn > melhorDano) { melhorDano = dn; melhor = i; }
        }
      }
      if (melhor >= 0) return { t: t0, idx: melhor, dano: melhorDano, golpe: a.golpes[melhor] };
      const inv = investidaDe(a, d);
      if (tInv <= t0 + 1e-9) return { t: t0, idx: -1, dano: danoDoGolpe(a, inv, d), golpe: inv };
      return null;
    }
    function aplicarAto(a, e, ato, t) {
      e.proxAto = t + a.intervalo;
      if (ato.idx >= 0) e.pronto[ato.idx] = t + a.golpes[ato.idx].cd;
      else e.proxInv = t + a.investida;
    }

    // luta contra um bando (AoE: todos levam cada golpe; Z-Move: ate 3 alvos)
    function lutarBando(a, ea, bando, opt) {
      let t = (opt && opt.t0) || 0;
      const vivos = bando.map((w) => ({ w, hp: w.hpMax, e: novoEstado(w) }));
      for (const v of vivos) { v.e.proxAto = t; v.e.proxInv = t; }
      let danoRecebido = 0; let abates = 0;
      let hpA = opt && opt.hpAtual !== undefined ? opt.hpAtual : a.hpMax;
      let morreu = false; let engajamentos = 0; let alvoAtual = null; let guarda = 0;
      while (vivos.length && guarda++ < 6000) {
        const alvo = vivos[0];
        if (alvo !== alvoAtual) { engajamentos++; alvoAtual = alvo; }
        const ato = proximoAto(a, ea, alvo.w, t);
        let tSel = Infinity; let selv = null; let atoSel = null;
        for (const v of vivos) {
          const at = proximoAto(v.w, v.e, a, t);
          if (at && at.t < tSel) { tSel = at.t; selv = v; atoSel = at; }
        }
        if (!ato && !atoSel) { t += 0.1; continue; }
        if (ato && ato.t <= tSel) {
          t = ato.t;
          aplicarAto(a, ea, ato, t);
          let alvos = [alvo];
          if (a.aoe) alvos = vivos.slice();
          else if (ato.golpe.z) alvos = vivos.slice(0, Z_ALVOS_DIAGONAL);
          for (const v of alvos) v.hp -= (v === alvo ? ato.dano : danoDoGolpe(a, ato.golpe, v.w));
          for (let i = vivos.length - 1; i >= 0; i--) if (vivos[i].hp <= 0) { vivos.splice(i, 1); abates++; }
        } else {
          t = tSel;
          aplicarAto(selv.w, selv.e, atoSel, t);
          danoRecebido += atoSel.dano;
          hpA -= atoSel.dano;
          if (hpA <= 0) { morreu = true; break; }
        }
      }
      return { t, danoRecebido, abates, engajamentos, morreu, hpFim: hpA };
    }

    // -------------------------------------------------------- selvagem (CALIBRADO; PALPITE: stats, golpes, forca)
    // Nivel usado na vida do selvagem: o nivel real ate 850 (limite da conferencia); acima disso cresce com a raiz (PALPITE, so extrapolacao).
    const nivelParaHp = (n) => (n <= 850 ? n : 850 * Math.sqrt(n / 850));
    const nivelEfetivoSelvagem = (nivelHunt, c) => Math.min(nivelHunt, c.C * Math.sqrt(nivelHunt));
    function montarSelvagem(espSel, nivelHunt, opt) {
      const c = opt.calib;
      const apr = opt.aprimorado !== undefined ? opt.aprimorado : c.APRIMORADO;
      const fator = opt.fator !== undefined ? opt.fator : 1;
      const s = Math.max(1, Math.round(c.KAPPA * nivelEfetivoSelvagem(nivelHunt, c) * fator));
      const a = montarLutador({ esp: espSel, nivel: nivelHunt, iv: 1, q: 1, intervaloFixo: INTERVALO_SELVAGEM_S, multHp: MULT_HP_SELVAGEM * apr, multDano: MULT_DANO_SELVAGEM * apr });
      for (const k of K) a.st[k] = s;
      // Vida: por padrao usa o HP base da especie (medido: 7 Barboach nivel 500 = 24.857 contra 24.900 esperado, ver SIMULADOR-AMOSTRAS.md).
      // opt.hpModo = 'unico' devolve o valor unico antigo (so serve para comparar com o modelo antigo nos testes).
      // Atributos: cada um pela formula do jogador com a base da PROPRIA especie, IV medio 16,5 e qualidade 1 (selvagem = (base + 2 x IV) x nivel/100).
      // Conferido: HP em 7 Barboach (IV inteiro de 1 a 32) e a defesa especial implicita no dano medido (376 contra 370). hpModo 'unico' volta ao stat unico antigo.
      let hpStat = s;
      if (opt.hpModo !== 'unico') {
        const nv = nivelParaHp(nivelHunt) / 100;
        const st = (base) => Math.max(1, Math.round((base + 2 * IV_MEDIO_SELVAGEM) * nv * fator));
        hpStat = st(espSel.hp);
        a.st.atk = st(espSel.atk); a.st.def = st(espSel.def); a.st.spa = st(espSel.spa); a.st.spd = st(espSel.spd); a.st.spe = st(espSel.spe);
      }
      a.hpMax = hpCombate(hpStat) * MULT_HP_SELVAGEM * apr;
      a.st.ivSpd = 16;
      return a;
    }

    // corrida de abates: uma caçada (uma especie selvagem), um lutador
    function correr(a, espSel, nivelHunt, opt) {
      const calib = opt.calib;
      const abates = opt.abates !== undefined ? opt.abates : 60;
      const bando = opt.bando !== undefined ? opt.bando : 1;
      const v = VELOCIDADE_BIKE[opt.bike || 'nenhuma'] || 0;
      const w = opt.caminhada !== undefined ? opt.caminhada : calib.CAMINHADA;
      const caminhaPorEng = (calib.T_FIXO_S * w) / (1 + v);
      const pausaPorOnda = calib.T_FIXO_S * (1 - w); // a pausa entre ondas e uma por onda (nao por abate): com 1 por onda da no mesmo
      const ea = novoEstado(a);
      let t = 0; let tTotal = 0; let dano = 0; let nAb = 0; let maxDano = 0; let mortes = 0;
      const nLutas = Math.ceil(abates / bando);
      for (let i = 0; i < nLutas; i++) {
        const sel = Array.from({ length: bando }, () => montarSelvagem(espSel, nivelHunt, { calib, aprimorado: opt.aprimorado, fator: opt.fator, hpModo: opt.hpModo }));
        const r = lutarBando(a, ea, sel, { t0: t, hpAtual: a.hpMax });
        const luta = Math.max(calib.F_MIN_S * r.engajamentos, r.t - t);
        const dur = luta + caminhaPorEng * r.engajamentos + pausaPorOnda;
        tTotal += dur; t += dur;
        dano += r.danoRecebido; nAb += r.abates;
        maxDano = Math.max(maxDano, r.danoRecebido);
        if (r.morreu) mortes++;
      }
      const tAb = tTotal / Math.max(1, nAb);
      return {
        kph: mortes > 0 ? 0 : 3600 / tAb, kphSemMorte: 3600 / tAb, tPorAbate: tAb,
        danoPctHp: (100 * dano / Math.max(1, nAb)) / a.hpMax, maxDanoLutaPctHp: (100 * maxDano) / a.hpMax, mortes, hpMax: a.hpMax,
      };
    }

    // -------------------------------------------------------- candidato
    const resolverEspecie = (x) => {
      const e = typeof x === 'number' ? esp.get(x) : (esp.get(Number(x)) || porNome.get(x));
      if (!e) throw new Error('especie desconhecida: ' + x);
      return e;
    };
    function ivsDeSoma(soma) {
      const s = lim(Math.round(soma), 6, 192); const med = Math.floor(s / 6); const rest = s - med * 6;
      return K.map((_, i) => med + (i < rest ? 1 : 0));
    }
    function lutadorDe(c) {
      const e = resolverEspecie(c.especie);
      const ivs = c.ivs && c.ivs.length === 6 ? c.ivs.map(Number) : (c.ivTotal != null ? ivsDeSoma(c.ivTotal) : K.map(() => (c.iv != null ? c.iv : 16)));
      const base = { nivel: c.nivel, ivs, q: c.q != null ? c.q : 1, pot: c.pot || 1, shiny: !!c.shiny, refino: c.refino || 0 };
      let z = null;
      if (c.z) {
        const st = statsDe(e, base);
        z = { tipo: c.zTipo || e.t1, fisico: st.atk > st.spa };
      }
      return montarLutador({ esp: e, ...base, z, aoe: !!c.aoe });
    }

    // -------------------------------------------------------- vantagem de tipo (CALCULO, amplificacao de caçada)
    function textoMult(m) {
      if (m === 0) return 'imune';
      const n = Math.round(m * 1000) / 1000;
      return 'x' + String(n).replace('.', ',');
    }
    function vantagemTipo(a, sel) {
      // ataque: o golpe de maior dano do candidato (com STAB e tipo) contra o selvagem
      let melhor = null; let dn = -1;
      for (const g of a.golpes) {
        const d = danoDoGolpe(a, g, sel);
        if (d > dn) { dn = d; melhor = g; }
      }
      const ataque = melhor ? efetividade(melhor.tipo, sel.tipos[0], sel.tipos[1]) : 1;
      // defesa: o pior golpe do selvagem (poder 100 ou mais, senao qualquer) contra o candidato
      const gs = sel.golpes.filter((g) => !g.z);
      const fortes = gs.filter((g) => g.power >= 100);
      const lista = fortes.length ? fortes : gs;
      let defesa = lista.length ? 0 : 1;
      for (const g of lista) defesa = Math.max(defesa, efetividade(g.tipo, a.tipos[0], a.tipos[1]));
      return { ataque, golpeAtaque: melhor ? melhor.nome : '', tipoAtaque: melhor ? melhor.tipo : '', defesa };
    }
    function rotuloAtaque(m) { return m > 1.01 ? 'vantagem ' + textoMult(m) : m < 0.99 ? 'desvantagem ' + textoMult(m) : 'neutro (x1)'; }
    function rotuloDefesa(m) { return m > 1.01 ? 'apanha ' + textoMult(m) : m < 0.99 ? 'resiste ' + textoMult(m) : 'neutro (x1)'; }

    // -------------------------------------------------------- entrada principal
    function simular(candidato, cacada, opcoes) {
      const o = opcoes || {};
      const c0 = typeof cacada === 'string' ? cacadaPorId.get(cacada) : cacada;
      if (!c0) throw new Error('cacada desconhecida: ' + cacada);
      // nivel do selvagem ajustavel (padrao o da cacada): serve para testar cenarios, p.ex. Unova 5.000 a 8.600
      const nivelSel = o.nivelSelvagem > 0 ? Math.round(o.nivelSelvagem) : c0.nivel;
      const c = { ...c0, nivel: nivelSel };
      const nivelAlterado = nivelSel !== c0.nivel;
      const bando = Math.max(1, Math.round(o.selvagensPorOnda || 1));
      const forcaNome = o.forca || 'medio';
      const fator = FORCA[forcaNome] !== undefined ? FORCA[forcaNome] : 1;
      const calib = { ...CALIB, T_FIXO_S: o.tempoFixo !== undefined ? o.tempoFixo : CALIB.T_FIXO_S };
      const xpMult = o.xpMult !== undefined ? o.xpMult : XP_MULT_CONTA;
      const a = lutadorDe(candidato);
      const ropt = { abates: o.abates !== undefined ? o.abates : 60, bando, bike: o.bike || 'nenhuma', caminhada: o.caminhada, calib, aprimorado: o.aprimorado, fator, hpModo: o.hpSelvagem };
      const porEspecie = [];
      for (const id of c.especies) {
        const e = resolverEspecie(id);
        const r = correr(a, e, c.nivel, ropt);
        const sel = montarSelvagem(e, c.nivel, { calib, fator, hpModo: o.hpSelvagem });
        const vt = vantagemTipo(a, sel);
        // folga de dano = melhor golpe (dano medio) / vida do selvagem; golpes para matar = teto de 1/folga; pior pancada = maior golpe dele / vida do candidato
        let melhorDano = 0;
        for (const g of a.golpes) melhorDano = Math.max(melhorDano, danoDoGolpe(a, g, sel));
        const folga = melhorDano / sel.hpMax;
        let pancada = 0;
        for (const g of sel.golpes) pancada = Math.max(pancada, danoDoGolpe(sel, g, a));
        porEspecie.push({ nome: e.nome, tipos: e.t1 + (e.t2 ? '/' + e.t2 : ''), ...r, ...vt, folga, golpesParaMatar: Math.max(1, Math.ceil(1 / Math.max(folga, 1e-12) - 1e-9)), piorPancadaPct: 100 * pancada / a.hpMax, vidaSelvagem: sel.hpMax });
      }
      const n = porEspecie.length;
      const media = (f) => porEspecie.reduce((s, r) => s + f(r), 0) / n;
      const kph = media((r) => r.kph);
      const kphSemMorte = media((r) => r.kphSemMorte);
      const morrem = porEspecie.filter((r) => r.mortes > 0).length;
      const danoPctHp = media((r) => r.danoPctHp);
      const pico = Math.max(...porEspecie.map((r) => r.maxDanoLutaPctHp));
      let sobrevive;
      if (morrem === n) sobrevive = 'morre';
      else if (morrem > 0) sobrevive = 'apertado';
      else sobrevive = danoPctHp < 15 && pico < 70 ? 'aguenta' : 'apertado';
      const xpAb = xpPorAbate(c.nivel) * xpMult;
      const ataque = media((r) => r.ataque);
      const defesa = media((r) => r.defesa);
      const palpites = [
        { chave: 'forca', texto: 'Força dos selvagens (' + forcaNome + '): IV, qualidade e potência deles não aparecem em nenhuma fonte.' },
        { chave: 'onda', texto: 'Selvagens por onda (' + bando + '): ninguém mediu ainda.' },
        { chave: 'tempoFixo', texto: 'Tempo fixo por abate (' + String(calib.T_FIXO_S).replace('.', ',') + ' s): ajuste calibrado, ainda não cronometrado.' },
        { chave: 'hpSelvagem', texto: 'Atributos e vida do selvagem: base da espécie com IV médio 16,5 e qualidade 1 (vida conferida em 7 Barboach nível 500; defesa especial conferida por faixa em Barboach e Ancient Dragonite).' },
        { chave: 'golpesSelvagem', texto: 'Golpes do selvagem: supõe os golpes da própria espécie, com a mesma regra de recarga.' },
        { chave: 'caminhada', texto: 'Parte do tempo fixo que é caminhada (' + Math.round((o.caminhada !== undefined ? o.caminhada : calib.CAMINHADA) * 100) + '%): só importa com bicicleta.' },
        { chave: 'critico', texto: 'Crítico: não aparece em nenhuma fonte, então não é contado.' },
      ];
      if ((candidato.pot || 1) === 5) palpites.push({ chave: 'p5', texto: 'Potência P5 como x2 nos atributos: lido do código, mas a nota de 02/12 chama de palpite moderado.' });
      if (candidato.ivPalpite) palpites.push({ chave: 'iv', texto: 'IV de Defesa e Defesa Especial: o anúncio não mostra, foi repartido do que sobra do total.' });
      for (const p of c.palpites || []) palpites.push({ chave: 'cacada', texto: 'Caçada: ' + p + ' é palpite.' });
      if (nivelAlterado) palpites.push({ chave: 'nivelSel', texto: 'Nível do selvagem trocado de ' + c0.nivel + ' para ' + nivelSel + ': cenário de teste. A pasta tem os tipos dos selvagens de Unova, mas não os atributos.' });
      const extrapolado = c.nivel > 850;
      if (extrapolado) palpites.push({ chave: 'extrapola', texto: 'Selvagem acima do nível 850: o resultado, em especial "morre", é estimativa extrapolada (a calibração só foi conferida até 850), não decisão.' });
      return {
        cacada: c.id, cacadaNome: c.nome, selvagensPorOnda: bando, forca: forcaNome,
        segPorAbate: porEspecie.reduce((s, r) => s + r.tPorAbate, 0) / n,
        abatesPorHora: kph, abatesPorHoraSemMorte: kphSemMorte,
        xpPorAbate: xpAb, xpPorHora: kph * xpAb, xpPorHoraSemMorte: kphSemMorte * xpAb,
        sobrevive, danoPctHp, picoPctHp: pico, especiesQueMatam: morrem, especiesNaCacada: n,
        vantagemTipo: { ataque, defesa, textoAtaque: rotuloAtaque(ataque), textoDefesa: rotuloDefesa(defesa), golpeAtaque: n === 1 ? porEspecie[0].golpeAtaque : '' },
        nivelSelvagem: nivelSel, nivelPadrao: c0.nivel, extrapolado,
        golpesParaMatar: Math.max(...porEspecie.map((r) => r.golpesParaMatar)), folga: Math.min(...porEspecie.map((r) => r.folga)),
        piorPancadaPct: Math.max(...porEspecie.map((r) => r.piorPancadaPct)), todosMatamEmUm: porEspecie.every((r) => r.golpesParaMatar === 1),
        vida: a.hpMax, porEspecie, palpites,
      };
    }

    return { simular, lutadorDe, statsDe, hpCombate, danoDoGolpe, efetividade, montarSelvagem, correr, resolverEspecie, ivsDeSoma, cacadaPorId };
  }

  return { criar, CALIB, FORCA, TETO_KPH, XP_MULT_CONTA, xpPorAbate, cooldownDoPoder, VELOCIDADE_BIKE, K, BONUS_POT };
});
