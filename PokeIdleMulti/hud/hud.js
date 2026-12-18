'use strict';
/* PokeDeck — a HUD (barra de cima, rodapé e menus). Roda num WebView2 leve dentro do deck; quem manda nos dados é o
   deck (C#): ele empurra o estado inteiro (mensagem {t:'state'}) e este script devolve ações ({a:'...'}). */
const $ = s => document.querySelector(s);
const post = o => { try { chrome.webview.postMessage(o); } catch (e) { /* fora do deck (teste no navegador) */ } };
const fmt = n => (n == null ? '–' : Number(n).toLocaleString('pt-BR'));
const esc = t => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const ICON = {
  ext: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>',
  chevD: '<svg class="chev" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6l5 5 5-5"/></svg>',
  chev: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg>',
  power: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.77.04"/></svg>',
  chest: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="8" width="18" height="13" rx="2"/><path d="M3 12h18M12 8v13M7 8a2.5 2.5 0 0 1 0-5c2 0 5 5 5 5s3-5 5-5a2.5 2.5 0 0 1 0 5"/></svg>',
  warn: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 2.5 20h19z"/><path d="M12 10v4M12 17.5v.01"/></svg>',
  chestOk: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="8" width="18" height="12" rx="2"/><path d="M3 12h18M12 12v3"/><path d="M5 8a7 4 0 0 1 14 0"/></svg>',
  close: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
};
const svg = (d, w = 18) => `<svg viewBox="0 0 24 24" width="${w}" height="${w}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const IC = {
  balls: svg('<circle cx="12" cy="12" r="9"/><path d="M3 12h5.5M15.5 12H21"/><circle cx="12" cy="12" r="3.2"/>'),
  revives: svg('<path d="M12 3l2.1 5.9L20 11l-5.9 2.1L12 19l-2.1-5.9L4 11l5.9-2.1z"/><path d="M19 3v4M17 5h4"/>'),
  potions: svg('<path d="M9.5 3h5M10.5 3v5.2L5.7 17.4A2.6 2.6 0 0 0 8 21h8a2.6 2.6 0 0 0 2.3-3.6L13.5 8.2V3"/><path d="M7.7 14.5h8.6"/>'),
  cart: svg('<path d="M3 4h2.3l2.2 10.2h9.9l1.9-7.4H6.2"/><circle cx="9.3" cy="18.6" r="1.4"/><circle cx="16.6" cy="18.6" r="1.4"/>', 15),
  target: svg('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.2"/>'),
  coin: svg('<circle cx="12" cy="12" r="9"/><path d="M14.8 9.2a3.4 3.4 0 0 0-2.8-1.2c-1.7 0-3 .9-3 2.2 0 3 6 1.6 6 4.6 0 1.3-1.3 2.2-3 2.2a3.5 3.5 0 0 1-3-1.4M12 6.5V8m0 8v1.5"/>'),
  down: svg('<path d="M12 4v15M6 13l6 6 6-6"/>', 15),
  up: svg('<path d="M12 20V5M6 11l6-6 6 6"/>'),
  swords: svg('<path d="M14.5 17.5 3 6V3h3l11.5 11.5"/><path d="M13 19l6-6M16 16l4 4M19 21l2-2"/><path d="m14.5 6.5 3-3H21V7l-3 3"/><path d="M5 14l4 4M7 17l-3 3M3 19l2 2"/>', 15),
};
IC.gem = svg('<path d="M6 3h12l4 6-10 12L2 9z"/><path d="M2 9h20M9 3l-2 6 5 12 5-12-2-6"/>', 15);
IC.dl = svg('<path d="M12 3v12M7 10l5 5 5-5M5 20h14"/>', 15);
const BALLS = [[1, 'Poké Ball'], [2, 'Great Ball'], [3, 'Super Ball'], [4, 'Ultra Ball']];
const POTIONS = [[0, 'Melhor custo-benefício'], [200, 'Small Potion'], [201, 'Great Potion'], [202, 'Ultra Potion'], [203, 'Hyper Potion'], [204, 'Ultimate Potion'], [70070, 'Golden Potion']];
const REVIVES = [[0, 'Mais barato (automático)'], [205, 'Revive'], [206, 'Max Revive']];
const ITEMS = [['balls', IC.balls, 'Pokébola'], ['revives', IC.revives, 'Revive'], ['potions', IC.potions, 'Poção']];
const ZOOMS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5];
const COLORS = ['var(--acc-0)', 'var(--acc-1)', 'var(--acc-2)', 'var(--acc-3)']; // cores por conta: tokens.css, uma versão por tema (contraste AA)
const REWARDS = [['xp', 'XP'], ['cap', 'Cap.'], ['shiny', 'Shiny']];

/* ================= estado ================= */
let S = null;                       // o que o deck mandou
const ui = { open: null, liveAcct: 0, advOpen: false, logOpen: false, autoLogOpen: false, rotomOpen: false, groups: { auto: null, pvp: null, ah: null, eco: null }, pending: false, confirmNs: null, confirmTimer: null, askRedeem: null, askTimer: null, hrs: { t: 1, k: 1 }, askHrs: 1, flashAuto: null, pick: null, livesTab: 'lives', sec: { canais: true, auto: false, bau: false, reg: false }, flashCh: null, msgTimer: null, spent: [] };
const MENUS = {
  pvp: { btn: '#btn-pvp', el: '#menu-pvp', render: renderPvp },
  ah: { btn: '#btn-ah', el: '#menu-ah', render: renderAutoHunt },
  lives: { btn: '#btn-lives', el: '#menu-lives', render: renderLives },
  auto: { btn: '#btn-auto', el: '#menu-auto', render: renderAuto },
  eco: { btn: '#btn-eco', el: '#menu-eco', render: renderEco },
  more: { btn: '#btn-more', el: '#menu-more', render: renderMore },
  noite: { btn: '#btn-more', el: '#menu-noite', render: renderNoite, sub: true },
  ram: { btn: '#meter-ram', el: '#menu-ram', render: renderRam, up: true },
  cafe: { btn: '#btn-cafe', el: '#menu-cafe', render: renderCafe, up: true },
};
const A = () => S.accounts;
const cur = () => S.accounts[S.current];
const accCol = i => COLORS[i % 4];
const accShort = i => { const n = S.accounts[i].name.trim(), m = /^conta\s*(\d)/i.exec(n); return m ? m[1] : (n[0] || String(i + 1)).toUpperCase(); };

/* ================= avisos ================= */
let toastTimer;
function toast(t) { const e = $('#toast'); e.textContent = t; e.hidden = false; report(); clearTimeout(toastTimer); toastTimer = setTimeout(() => { e.hidden = true; report(); }, 5000); }

/* ================= menus: abrir / fechar ================= */
function openMenu(id) {
  if (!S) return;
  if (ui.open && ui.open !== id) closeMenu(true);
  ui.open = id;
  const m = MENUS[id];
  m.render(); fixTitles();
  const el = $(m.el); el.hidden = false;
  $(m.btn).setAttribute('aria-expanded', 'true');
  place(id);
  if (!el.hasAttribute('tabindex')) el.tabIndex = -1;
  el.focus({ preventScroll: true });
  post({ a: 'menu', open: true, id });
  report();
}
function closeMenu(skipFocus) {
  if (!ui.open) return;
  const m = MENUS[ui.open]; $(m.el).hidden = true; $(m.btn).setAttribute('aria-expanded', 'false');
  const btn = $(m.btn); ui.open = null; ui.lp = null; ui.pick = null;
  if (!skipFocus) btn.focus({ preventScroll: true });
  post({ a: 'menu', open: false });
  report();
}
function place(id) {
  const m = MENUS[id], el = $(m.el), b = $(m.btn).getBoundingClientRect();
  el.style.maxHeight = '';
  const w = el.offsetWidth; const left = Math.min(Math.max(8, b.left), innerWidth - w - 8);
  if (m.up) { el.style.top = 'auto'; el.style.bottom = (innerHeight - b.top + 6) + 'px'; el.style.left = left + 'px'; el.style.maxHeight = (b.top - 60) + 'px'; }
  else { el.style.bottom = 'auto'; el.style.top = (b.bottom + 6) + 'px'; el.style.left = left + 'px'; el.style.maxHeight = Math.max(200, innerHeight - b.bottom - 14) + 'px'; }
}
function rerender() {
  if (!ui.open) return;
  const m = MENUS[ui.open], el = $(m.el), sc = el.scrollTop;
  const focus = document.activeElement && el.contains(document.activeElement) ? document.activeElement : null;
  const key = focus ? (focus.dataset.k2 || null) : null;
  m.render(); fixTitles(); place(ui.open); lpPlace(el); el.scrollTop = sc;
  if (key) { const again = el.querySelector('[data-k2="' + key + '"]'); if (again) again.focus({ preventScroll: true }); }
  report();
}
/* Retângulos que o deck deixa visíveis (o resto da janela é do jogo): barra, rodapé, menu aberto e aviso. */
let lastReport = '';
function report() {
  const rs = [];
  /* Menus: mede pelo layout (offset*), que ignora transform/animação; senão o recorte pegava o menu ainda encolhido. */
  const add = (sel, kind) => { const e = $(sel); if (!e || e.hidden) return; const r = kind === 'menu' ? { left: e.offsetLeft, top: e.offsetTop, width: e.offsetWidth, height: e.offsetHeight } : e.getBoundingClientRect(); if (r.width > 0) rs.push([Math.round(r.left), Math.round(r.top), Math.ceil(r.width), Math.ceil(r.height), kind]); };
  add('#top', 'bar'); if (!S || !S.fullscreen) add('#bottom', 'foot');
  if (ui.open) add(MENUS[ui.open].el, 'menu');
  add('#toast', 'toast'); add('#bau', 'toast');
  const json = JSON.stringify({ a: 'rects', r: rs, w: innerWidth, h: innerHeight });
  if (json !== lastReport) { lastReport = json; post(JSON.parse(json)); }
}
let bauTimer;
/* Aviso do baú: pequeno, roxo, no canto de baixo, ~3 s, some sozinho (sem botão). */
function chestToast(t) { const e = $('#bau'); e.innerHTML = ICON.chestOk + '<span>' + esc(t) + '</span>'; e.hidden = false; report(); clearTimeout(bauTimer); bauTimer = setTimeout(() => { e.hidden = true; report(); }, 3000); }
function fixTitles() {
  document.querySelectorAll('button[aria-label]:not([title])').forEach(b => b.title = b.getAttribute('aria-label'));
  document.querySelectorAll('button[title]:not([aria-label])').forEach(b => { if (!b.textContent.trim()) b.setAttribute('aria-label', b.title); });
}
document.addEventListener('pointerdown', e => {
  if (!ui.open) return; const m = MENUS[ui.open];
  if ($(m.el).contains(e.target) || $(m.btn).contains(e.target)) return;
  closeMenu(true);
}, true);
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && ui.pick) { e.preventDefault(); ui.pick = null; rerender(); }
  else if (e.key === 'Escape' && ui.open) { e.preventDefault(); closeMenu(); }
  else if (e.key === 'F11') { e.preventDefault(); post({ a: 'fullscreen' }); }
});
addEventListener('resize', () => { if (ui.open) place(ui.open); report(); });
for (const id of Object.keys(MENUS).filter(k => !MENUS[k].sub)) $(MENUS[id].btn).addEventListener('click', () => { ui.open === id ? closeMenu() : openMenu(id); });

/* ================= contas escolhidas por chips ================= */
function sig(kind, i) {
  const a = S.accounts[i];
  if (kind === 'auto') return JSON.stringify(a.restock);
  if (kind === 'pvp') return JSON.stringify([a.pvp, a.pvpScreen, a.pvpSpeed]);
  if (kind === 'ah') return JSON.stringify([a.autohunt]);
  return JSON.stringify([a.ultra, a.anim, a.fps, a.sprites, a.zoom, a.adblock]);
}
/* Grupo = contas que usam a mesma configuração. Sem escolha feita, é quem já está igual à da aba. */
function group(kind) {
  if (ui.groups[kind]) return ui.groups[kind];
  return S.accounts.map((a, i) => i).filter(i => sig(kind, i) === sig(kind, S.current));
}
const inGroup = (kind, i) => group(kind).includes(i);
function targets(kind) { const g = group(kind); return g.includes(S.current) ? g.filter(i => !S.accounts[i].off) : [S.current]; }
function whoText(kind) { const t = targets(kind); return t.length === 1 ? S.accounts[t[0]].name : 'as ' + t.length + ' contas'; }
/* Pílulas compactas (uma por conta + "todas"): ficam no cabeçalho do menu, ao lado do liga/desliga. */
function chipsRow(kind) {
  const c = S.current;
  return `<div class="chips" role="group" aria-label="Contas que usam esta configuração" data-testid="${kind}-chips">` + S.accounts.map((a, i) =>
    `<button type="button" class="chip${i === c ? ' cur' : ''}${a.off ? ' offc' : ''}" data-act="chip" data-kind="${kind}" data-i="${i}" style="--c:${accCol(i)}" aria-pressed="${inGroup(kind, i)}" aria-label="${esc(a.name)} usa esta configuração" title="${esc(a.name)}${inGroup(kind, i) ? ' usa esta configuração' : ' tem a própria configuração'}">${esc(accShort(i))}</button>`).join('') +
    `<button type="button" class="chip-all" data-act="chipAll" data-kind="${kind}" aria-label="Aplicar esta configuração em todas as contas" title="Aplicar esta configuração em todas as contas" data-testid="${kind}-todas">Todas</button></div>`;
}
function affectNote(kind) { return inGroup(kind, S.current) ? '' : `<div class="affect" data-testid="${kind}-propria"><b>${esc(S.accounts[S.current].name)}</b> usa a própria configuração</div>`; }
/* Cabeçalho do menu: título (+ linha curta) à esquerda; à direita, pílulas de conta e o liga/desliga. */
function headHtml(title, sub, kind, ctl) {
  return `<div class="m-head"><div class="grow"><div class="m-title">${title}</div>${sub ? `<div class="m-sub">${sub}</div>` : ''}</div><div class="head-ctl">${kind ? chipsRow(kind) : ''}${ctl || ''}</div></div>${kind ? affectNote(kind) : ''}`;
}
function stateOf(kind, fn) { const t = targets(kind); const n = t.filter(i => fn(S.accounts[i])).length; return n === 0 ? '' : n === t.length ? 'good' : 'wait'; }

/* ================= barra e rodapé ================= */
function tagOf(a, i) { return a.off ? 'desligada' : a.ultra ? 'ULTRA' : i === S.current ? 'jogando' : ''; }
function renderHud() {
  document.querySelectorAll('[data-layout]').forEach(b => { const on = b.dataset.layout === S.layout; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on); });
  $('#tabs').innerHTML = S.accounts.map((a, i) => `<button type="button" class="${i === S.current ? 'current' : ''} ${a.off ? 'off' : ''}" data-act="select" data-i="${i}" data-testid="tab-${i}" title="${esc(a.name)} · botão direito: mais opções"><span class="dot ${a.off ? '' : a.ultra ? 'ultra' : (a.status === 'bad' ? 'bad' : a.status === 'warn' ? 'warn' : 'ok')}"></span><span class="tab-name">${esc(a.name)}</span><span class="tab-detail">${tagOf(a, i)}</span></button>`).join('');
  const c = cur();
  const ab = $('#btn-auto'), pb = $('#btn-pvp'), as = stateOf('auto', a => a.restock.on), ps = stateOf('pvp', a => a.pvp);
  const hb = $('#btn-ah'), hs = stateOf('ah', a => a.autohunt && !a.autohuntStop);
  { const al = $('#ah-alert'), st = S.accounts.map((x, n) => [x, n]).filter(([x]) => x.autohunt && x.autohuntStop && x.autohuntWhy);
    if (st.length) { const t = 'AutoHunt parado' + (S.accounts.length > 1 ? (st.length === 1 ? ' · ' + (st[0][0].name || 'conta ' + (st[0][1] + 1)) : ' · ' + st.length + ' contas') : '') + ': ' + st[0][0].autohuntWhy; al.textContent = t; al.title = st.map(([x, n]) => (x.name || 'conta ' + (n + 1)) + ': ' + x.autohuntWhy).join('\n'); al.hidden = false; } else { al.hidden = true; al.textContent = ''; } }
  hb.className = 'pill ' + hs; hb.title = hb.ariaLabel = 'AutoHunt · ' + (hs === 'good' ? 'ligado' : hs === 'wait' ? 'ligado, parado ou em parte' : 'desligado') + ' · ' + whoText('ah');
  ab.className = 'pill ' + as; ab.title = ab.ariaLabel = 'Auto Market · ' + (as === 'good' ? 'ligado' : as === 'wait' ? 'em parte' : 'desligado') + ' · ' + whoText('auto');
  pb.className = 'pill ' + ps; pb.title = pb.ariaLabel = 'PvP · ' + (ps === 'good' ? 'na fila' : ps === 'wait' ? 'em parte' : 'fora da fila') + ' · ' + whoText('pvp');
  $('#btn-eco').classList.toggle('on', S.accounts.some(a => !a.off && a.ultra));
  $('#lives-badge').textContent = S.lives.filter((l, i) => l.on && !S.accounts[i].off).length;
  $('#btn-lives').classList.toggle('on', S.lives.some((l, i) => l.on && !S.accounts[i].off));
  $('#btn-sim').setAttribute('aria-pressed', String(!!S.simulador));
  $('#zoom-val').textContent = Math.round(c.zoom * 100) + '%';
  renderFooter(); fixTitles();
  const root = document.documentElement; root.classList.toggle('full', !!S.fullscreen);
  $('#bottom').hidden = !!S.fullscreen;
  report();
}
const mb = v => v >= 1024 ? (v / 1024).toFixed(2).replace('.', ',') + ' GB' : Math.round(v) + ' MB';
function renderFooter() {
  const f = S.foot, on = S.accounts.filter(a => !a.off).length;
  $('#summary').innerHTML = `<strong>${on}</strong> de ${S.accounts.length} contas ligadas`;
  if (f.ready) {
    $('#cpu-val').textContent = f.cpu; $('#ram-total').textContent = mb(f.total);
    $('#ram-game').textContent = mb(f.game); $('#ram-lives').textContent = mb(f.lives); $('#ram-web').textContent = mb(f.web);
    $('#ram-stack').innerHTML = `<i class="seg-game" style="width:${f.game / f.total * 100}%"></i><i class="seg-lives" style="width:${f.lives / f.total * 100}%"></i><i class="seg-web" style="width:${f.web / f.total * 100}%"></i>`;
  }
  $('#lives-n').textContent = 'Lives ' + f.liveCount;
  $('#priv-alert').hidden = !S.avisoPrivacidade;
  { const nv = S.versao && S.versao.aviso && S.versao.nova; $('#ver-alert').hidden = !nv; if (nv) $('#ver-txt').textContent = 'Versão nova disponível: ' + S.versao.nova; }
  $('#btn-lives').title = $('#btn-lives').ariaLabel = 'Lives · ' + f.liveCount + ' no ar agora';
}

/* ================= botão do cafézinho (Pix) ================= */
/* Chave aleatória e QR do Pix (BR Code estático, sem valor, sem nome nem dado pessoal). O texto "copia e cola" e a chave que vão
   para a área de transferência vêm do deck (PixCafe.cs); o QR é desenhado do mesmo texto por scripts/gerar-pix-qr.py. */
const PIX_KEY = 'cf22bb60-6f2d-406f-b136-7418a74c4c54';
const PIX_QR = '@@PIX_QR@@';
function renderCafe() {
  $('#menu-cafe').innerHTML = `<div class="cafe-head"><div class="m-title">Quer me pagar um cafézinho?</div><button type="button" class="cafe-x" data-act="cafeClose" aria-label="Fechar" title="Fechar">${ICON.close}</button></div>`
    + `<div class="cafe-qr" role="img" aria-label="QR code do Pix">${PIX_QR}</div>`
    + `<div class="cafe-key"><span>Chave Pix (aleatória)</span><code data-testid="cafe-key">${esc(PIX_KEY)}</code></div>`
    + `<div class="cafe-btns"><button type="button" class="u-btn" data-act="cafeCopy" data-w="key">Copiar chave</button><button type="button" class="u-btn" data-act="cafeCopy" data-w="payload">Copiar Pix copia e cola</button></div>`;
}

/* ================= menu LIVES ================= */
const GUARD_SHORT = [[/^Sem bônus/, 'sem bônus'], [/^Esperando/, 'lendo o bônus…'], [/^Conta não vinculada/, 'conta não vinculada']];
function guardChips(g) {
  const chip = (name, [cls, txt]) => { const sh = (GUARD_SHORT.find(([re]) => re.test(txt)) || [])[1] || txt.replace(/(?<!\.)\.$/, ''); return `<span class="gchip ${cls}" title="${esc(name + ': ' + txt)}">${cls === 'ok' ? '' : ICON.warn}<b>${name}</b> ${esc(sh)}</span>`; };
  return `<div class="gline" role="status">${chip('Twitch', g.t)}${chip('Kick', g.k)}</div>`;
}
function guardDets(g) {
  const det = (name, t) => t ? `<div class="gdet" title="${esc(name + ': ' + t)}"><b>${name}</b> ${esc(t)}</div>` : '';
  return det('Twitch', g.lt) + det('Kick', g.lk);
}
const LPIC = {
  t: '<svg class="lp-ic t" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M4 3h17v11l-5 5h-4l-3 3H8v-3H4zM11 7v5h2V7zm5 0v5h2V7z" fill-rule="evenodd"/></svg>',
  k: '<svg class="lp-ic k" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5 3h5v6l4-6h5l-5 8 5 10h-5l-4-7v7H5z"/></svg>',
};
/* A lista de canais da vaga: quem está no ar primeiro (maior saldo desta conta no topo), os fora do ar no fim. */
function livePicker(s, k, L) {
  const key = 'lp' + k + s.site, open = ui.lp === key;
  const list = (L.chans && L.chans[s.site]) || [];
  const have = new Map(list.map(c => [c.ch, c]));
  if (s.ch && !have.has(s.ch)) have.set(s.ch, { ch: s.ch, up: s.st === 'off' ? false : null, pts: s.pts });
  const all = [...have.values()].map(c => c.ch === s.ch && s.pts != null ? { ...c, pts: s.pts } : c);
  const rank = c => (c.up === false ? 2 : c.nb ? 1 : 0);
  all.sort((a, b) => rank(a) - rank(b) || (b.pts == null ? -1 : b.pts) - (a.pts == null ? -1 : a.pts) || a.ch.localeCompare(b.ch));
  const rows = all.map(c => {
    const used = c.ch !== s.ch && L.slots.some(o => o.site === s.site && o.ch === c.ch);
    const st = c.up === false ? '<span class="lp-s">offline</span>' : c.up ? '<span class="lp-s on">no ar</span>' : '<span class="lp-s">?</span>';
    const tip = used ? 'Já está em outra vaga' : c.nb ? 'Sem bônus do jogo: este canal não vende nenhum bônus do PokeIdle, então o deck não o escolhe sozinho. Dá para abrir à mão' : 'Abrir ' + esc(c.ch);
    return `<button type="button" class="lp-opt${c.up === false ? ' down' : ''}${c.nb ? ' nb' : ''}${c.ch === s.ch ? ' sel' : ''}" role="option" aria-selected="${c.ch === s.ch}" data-act="lpPick" data-k="${k}" data-to="${esc(c.ch)}" ${used ? 'disabled' : ''} title="${tip}">${LPIC[s.site]}<span class="lp-n">${esc(c.ch)}</span>${c.nb ? '<span class="lp-s nbtag">sem bônus</span>' : ''}${st}<span class="lp-p">${c.pts == null ? '–' : fmt(c.pts)}</span></button>`;
  }).join('');
  const label = s.ch ? esc(s.ch) : 'Abrir um canal…';
  return `<div class="lp" data-lp="${key}"><button type="button" class="lp-btn" data-act="lpToggle" data-lpkey="${key}" aria-haspopup="listbox" aria-expanded="${open}" title="${s.ch ? 'Trocar canal (1 clique)' : 'Abrir um canal nesta vaga'}" aria-label="${s.ch ? 'Trocar canal: ' + esc(s.ch) : 'Abrir um canal nesta vaga'}"><span class="lp-t">${label}</span><i aria-hidden="true">▾</i></button>${open ? `<div class="lp-list" role="listbox" aria-label="Canais, do maior saldo de pontos ao menor">${rows || '<div class="lp-sep">Nenhum canal na lista</div>'}</div>` : ''}</div>`;
}
/*RK-START*/
/* Ranking de uma plataforma: TODOS os canais da lista (e os das vagas), do maior saldo ao menor; sem saldo conhecido vai por último.
   list: [{ch, up (true/false/null), pts (número/null)}]. */
function rankAll(list) {
  const byPts = (a, b) => (b.pts == null ? -1 : b.pts) - (a.pts == null ? -1 : a.pts) || (b.up === true) - (a.up === true) || String(a.ch).localeCompare(String(b.ch));
  return list.slice().sort(byPts);
}
/*RK-END*/
/* O resgate manual dentro do cartão do canal: a pessoa escolhe o bônus (só os que o canal vende) e a duração com o preço real, e
   confirma. Não depende do Auto-resgate. Nenhum botão fica cinza: o erro vira aviso roxo de ~5 s (ou texto no cartão). */
const MR_KINDS = [['xp', 'XP'], ['cap', 'Captura'], ['shiny', 'Shiny']];
const MR_HOURS = [1, 3, 5, 10];
/* O que o cartão aberto mostra para o resgate: as leituras (feitas depois de abrir), o que dá para escolher e o preço. */
function mrState(p) {
  const L = S.lives[p.a], reads = L.mread || {}, chKey = String(p.ch).toLowerCase();
  const rd = k => { const r = reads[p.site + '|' + chKey + '|' + k]; return r && r.at >= p.t0 ? r : null; };
  const usable = k => { const r = rd(k); return !!(r && !r.err && (r.durs || []).some(d => !d.paused)); };
  const pending = MR_KINDS.filter(([k]) => !rd(k));
  const okKinds = MR_KINDS.filter(([k]) => usable(k));
  if (!p.kind || (!pending.some(([k]) => k === p.kind) && !usable(p.kind))) { const f = okKinds[0]; if (f) p.kind = f[0]; }
  const cur = p.kind && usable(p.kind) ? rd(p.kind) : null;
  let free = [];
  if (cur) { free = cur.durs.filter(d => !d.paused); if (!free.some(d => d.h === p.h)) p.h = free[0].h; }
  const fail = !pending.length && !okKinds.length ? (MR_KINDS.map(([k]) => rd(k) && rd(k).err).find(x => x) || 'Este canal não tem bônus para resgatar agora.') : null;
  return { rd, pending, okKinds, cur, free, fail, dur: cur ? free.find(x => x.h === p.h) : null };
}
/* Baixa o saldo na tela na hora do resgate: vale até o deck mandar o saldo novo (outro número) ou passarem 30 s; um estado antigo que chegue
   no meio do caminho não devolve o saldo velho. O deck confere de verdade em seguida e corrige se o resgate não passou. */
function spendLocal(a, site, ch, cost) {
  const L = S.lives[a], key = String(ch).toLowerCase();
  const sl = L.slots.find(s => s.site === site && s.ch && s.ch.toLowerCase() === key && s.pts != null);
  const cn = ((L.chans && L.chans[site]) || []).find(c => String(c.ch).toLowerCase() === key && c.pts != null);
  const from = sl ? sl.pts : cn ? cn.pts : null;
  if (from == null) return;
  ui.spent = ui.spent.filter(e => !(e.a === a && e.site === site && e.key === key));
  ui.spent.push({ a, site, key, from, cost, at: Date.now() });
  reapplySpent();
}
function reapplySpent() {
  if (!S || !S.lives || !ui.spent.length) return;
  const now = Date.now();
  ui.spent = ui.spent.filter(e => now - e.at < 30000);
  for (const e of ui.spent) {
    const L = S.lives[e.a]; if (!L) continue;
    L.slots.forEach(s => { if (s.site === e.site && s.ch && s.ch.toLowerCase() === e.key && s.pts === e.from) s.pts = Math.max(0, e.from - e.cost); });
    ((L.chans && L.chans[e.site]) || []).forEach(c => { if (String(c.ch).toLowerCase() === e.key && c.pts === e.from) c.pts = Math.max(0, e.from - e.cost); });
    Object.keys(L.mread || {}).forEach(k => { const r = L.mread[k]; if (k.startsWith(e.site + '|' + e.key + '|') && r.pts === e.from) r.pts = Math.max(0, e.from - e.cost); });
  }
}
/* O corpo do cartão aberto: bônus, duração, preço "600 de 900" e [Resgatar]. */
function cardBody(s, a, p) {
  const st = mrState(p);
  if (st.fail) return `<div class="lv-opts" data-testid="lv-opts"><div class="lv-fail" role="status" data-testid="lv-fail">${esc(st.fail)}</div></div>`;
  const kinds = st.okKinds.map(([k, lab]) => `<button type="button" class="lv-chip" data-act="mrKind" data-kind="${k}" aria-pressed="${p.kind === k}" title="Resgatar +15% ${lab}">${lab}</button>`).join('') + (st.pending.length ? '<span class="lv-wait">lendo…</span>' : '');
  const hours = st.cur ? MR_HOURS.filter(h => st.free.some(d => d.h === h)).map(h => `<button type="button" class="lv-chip" data-act="mrHours" data-h="${h}" aria-pressed="${p.h === h}">${h} h</button>`).join('') : '';
  const bal = st.cur && st.cur.pts != null ? st.cur.pts : s.pts;
  const price = st.dur ? `<span class="lv-price" data-testid="mr-price">${fmt(st.dur.cost)} <span>de ${bal == null ? '–' : fmt(bal)}</span></span>` : '<span class="lv-price" data-testid="mr-price">lendo o preço…</span>';
  return `<div class="lv-opts" data-testid="lv-opts"><div class="lv-grp" role="group" aria-label="Bônus">${kinds}</div>${hours ? `<div class="lv-grp" role="group" aria-label="Duração">${hours}</div>` : ''}<div class="lv-act">${price}<button type="button" class="lv-go" data-act="mrGo" data-testid="mr-go">Resgatar</button></div>${p.msg ? `<div class="lv-msg" role="status" data-testid="lv-msg">${esc(p.msg)}</div>` : ''}</div>`;
}
/* A lista nunca passa do fim do menu: cabe embaixo, ou sobe, ou encolhe; no lado direito alinha pela borda direita. */
function lpPlace(root) {
  const list = root.querySelector('.lp-list'); if (!list) return;
  const menu = root.closest('.menu') || root, wrap = list.parentElement;
  list.style.top = ''; list.style.bottom = ''; list.style.left = ''; list.style.right = ''; list.style.maxHeight = '';
  let r = list.getBoundingClientRect(); const mb = menu.getBoundingClientRect(), wb = wrap.getBoundingClientRect();
  if (r.right > mb.right - 6) { list.style.left = 'auto'; list.style.right = '0'; }
  const below = mb.bottom - wb.bottom - 10, above = wb.top - mb.top - 10, lh = r.height;
  if (lh > below) {
    if (above > below) { list.style.top = 'auto'; list.style.bottom = 'calc(100% + 4px)'; list.style.maxHeight = Math.max(90, Math.min(lh, above)) + 'px'; }
    else list.style.maxHeight = Math.max(90, below) + 'px';
  }
}
function lpClose() { if (!ui.lp) return; ui.lp = null; document.querySelectorAll('.lp-list').forEach(x => x.remove()); document.querySelectorAll('.lp-btn[aria-expanded="true"]').forEach(b => b.setAttribute('aria-expanded', 'false')); report(); }
document.addEventListener('pointerdown', e => { if (ui.lp && !e.target.closest('.lp')) lpClose(); }, true);
/* Os canais da conta numa plataforma para o Ranking: a lista da conta mais os das vagas (com o saldo e se estão no ar). */
function rankList(L, site) {
  const list = ((L.chans && L.chans[site]) || []).map(c => ({ ...c }));
  for (const s of L.slots) if (s.site === site && s.ch) { const f = list.find(c => c.ch === s.ch); if (f) { if (s.pts != null) f.pts = s.pts; if (s.st === 'live') f.up = true; } else list.push({ ch: s.ch, up: s.st === 'live' ? true : s.st === 'off' ? false : null, pts: s.pts }); }
  return rankAll(list);
}
/* A aba Ranking: só texto, por plataforma (Twitch, Kick), canal e pontos em ordem. Atualiza com cada leitura de saldo e logo após cada resgate. */
function renderRank(L) {
  const col = (site, name) => `<div class="lv-rkcol"><h4>${name}</h4><ol>${rankList(L, site).map((c, i) => `<li${ui.flashCh && ui.flashCh === site + '|' + String(c.ch).toLowerCase() ? ' class="flash"' : ''}><span class="lv-rkn">${i + 1}</span><span class="n" title="${esc(c.ch)}">${esc(c.ch)}</span><b>${c.pts == null ? '–' : fmt(c.pts)}</b></li>`).join('') || '<li class="meta">Nenhum canal na lista</li>'}</ol></div>`;
  return `<div class="lv-rank" data-testid="rank">${col('t', 'Twitch')}${col('k', 'Kick')}</div>`;
}
function renderLives() {
  const a = ui.liveAcct, acc = S.accounts[a], L = S.lives[a];
  const tabs = S.accounts.map((x, i) => `<button type="button" role="tab" aria-selected="${i === a}" data-act="liveAcct" data-i="${i}">${esc(x.name)}<small>${x.off ? 'desligada' : S.lives[i].on ? esc(S.lives[i].summary || 'sem live') : 'lives desligadas'}</small></button>`).join('');
  let body;
  if (acc.off) body = `<div class="warnrow" style="display:flex;align-items:center;gap:8px">Conta desligada <button type="button" class="mini" data-act="power" data-i="${a}" aria-label="Ligar ${esc(acc.name)}" style="border-color:var(--border)">${ICON.power}</button></div>`;
  else if (!L.on) body = `<div class="row"><div class="grow"><div class="lbl">Lives desta conta</div><div class="sub">desligadas: nada abre nem rende pontos</div></div><button type="button" class="switch" role="switch" data-act="livesOn" data-i="${a}" aria-checked="false" aria-label="Ligar as lives desta conta"></button></div>`;
  else {
    const g = L.guard;
    const sec = (id, title, inner) => `<div class="lv-sec${ui.sec[id] ? ' open' : ''}" data-sec="${id}"><button type="button" class="lv-sh" data-act="lvSec" data-sec="${id}" aria-expanded="${!!ui.sec[id]}" data-testid="lv-sh-${id}">${title}<span class="lv-chev" aria-hidden="true">▼</span></button>${ui.sec[id] ? `<div class="lv-sb">${inner}</div>` : ''}</div>`;
    // Um cartão por vaga de live: plataforma, nome (abre a troca de live), no ar/fora e pontos; o resto do cartão abre o resgate.
    const card = (s, k) => {
      const plat = `<span class="lv-plat ${s.site}" title="${s.site === 't' ? 'Twitch' : 'Kick'}">${s.site === 't' ? 'T' : 'K'}</span>`;
      if (!s.ch) {
        return `<div class="lv-card free" data-slot="${k}"><div class="lv-row">${plat}<div class="lv-name">${livePicker(s, k, L)}</div><span class="lv-st"><i></i>vaga livre</span><span class="lv-meta">${esc(s.note || 'nenhuma live no ar')}</span></div></div>`;
      }
      const open = ui.pick && ui.pick.k === k && ui.pick.a === a && ui.pick.ch === s.ch;
      const stTxt = s.st === 'live' ? 'no ar' : s.st === 'err' ? 'erro' : 'fora';
      // Resgate parado (os pontos pareceram voltar): não é a live com erro; o clique retoma o resgate desta conta.
      const stHtml = s.st === 'stop' ? `<button type="button" class="lv-resume" data-act="liveResume" data-k="${k}" title="Volta a resgatar os pontos desta conta">resgate parado, clique para retomar</button>` : `<span class="lv-st${s.st === 'live' ? ' on' : ''}"><i></i>${stTxt}</span>`;
      const meta = [s.why ? (s.why === 'escolhida' ? 'escolhida por você' : 'maior saldo da lista') : '', s.rate || '', s.cost && s.pts != null ? (s.pts >= s.cost ? 'dá p/ bônus' : 'faltam ' + fmt(s.cost - s.pts)) : ''].filter(Boolean).join(' · ');
      return `<div class="lv-card${open ? ' open' : ''}" data-slot="${k}" data-ch="${esc(s.ch)}" data-site="${s.site}"><div class="lv-row" data-act="cardToggle" data-k="${k}" role="button" tabindex="0" aria-expanded="${!!open}" aria-label="Resgatar em ${esc(s.ch)}">${plat}<div class="lv-name">${livePicker(s, k, L)}</div>${stHtml}<span class="lv-pts" data-testid="lv-pts">${s.pts == null ? '–' : fmt(s.pts)}</span><button type="button" class="mini lv-x" data-act="liveClose" data-k="${k}" aria-label="Fechar a live de ${esc(s.ch)}" title="Fechar esta live (a vaga não abre outra sozinha)">${ICON.close}</button><span class="lv-chev" aria-hidden="true">▼</span></div>${open ? cardBody(s, a, ui.pick) + (meta ? `<div class="lv-meta2">${esc(meta)}</div>` : '') : ''}</div>`;
    };
    let canais = `<div class="lv-cards" data-testid="lv-cards">${L.slots.map((s, k) => card(s, k)).join('') || '<div class="meta">Nenhuma vaga de live</div>'}</div>`;
    if (L.shut > 0) canais += `<div class="row" id="lives-shut"><div class="grow"><div class="lbl">${L.shut} ${L.shut === 1 ? 'canal de fora' : 'canais de fora'}</div><div class="sub">não abrem nesta conta até trazer de volta</div></div><button type="button" data-act="liveBack" data-i="${a}" aria-label="Trazer de volta os canais de fora">trazer de volta</button></div>`;
    // Automático: por site, o bônus (Não/XP/Cap./Shiny) e a duração (1/3/5/10 h).
    const autoNow = site => site === 't' ? L.autoT : L.autoK, autoH = site => (site === 't' ? L.autoHT : L.autoHK) || 1;
    const bonusSel = site => `<div class="seg" role="group" aria-label="Resgate automático ${site === 't' ? 'Twitch' : 'Kick'}">${[['', 'Não'], ...REWARDS].map(([v, l]) => `<button type="button" data-act="autoredeem" data-site="${site}" data-v="${v}" aria-pressed="${autoNow(site) === (v || null)}">${l}</button>`).join('')}</div>`;
    const hoursSel = site => `<div class="seg" role="group" aria-label="Duração do resgate automático ${site === 't' ? 'Twitch' : 'Kick'}">${MR_HOURS.map(h => `<button type="button" data-act="autoHours" data-site="${site}" data-h="${h}" aria-pressed="${autoH(site) === h}">${h} h</button>`).join('')}</div>`;
    const undoRow = site => { const key = site === 't' ? L.undoT : L.undoK, nm = (REWARDS.find(r => r[0] === key) || [])[1]; return !autoNow(site) && nm ? `<div class="rk-why" role="status">Auto-resgate da ${site === 't' ? 'Twitch' : 'Kick'} desligado (era ${esc(nm)}) <button type="button" class="rk-go" data-act="redeemUndo" data-site="${site}" data-v="${key}" data-i="${a}">voltar</button></div>` : ''; };
    const autoSite = (site, name) => `<div class="lv-asite${ui.flashAuto === site ? ' flash' : ''}" data-redeemrow="${site}"><div class="lv-alab">${name}</div>${bonusSel(site)}${hoursSel(site)}${undoRow(site)}</div>`;
    const auto = `<div class="lv-set">${autoSite('t', 'Twitch')}${autoSite('k', 'Kick')}<div class="lv-hint">Pede a duração escolhida. Se o canal não vender essa, usa a mais próxima menor e anota no Registro.</div></div>`;
    const sw = (lbl, sub, act, on, aria, extra) => `<div class="row"><div class="grow"><div class="lbl">${lbl}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div><button type="button" class="switch" role="switch" data-act="${act}" ${extra || ''} aria-checked="${on}" aria-label="${aria}"></button></div>`;
    const bau = `<div class="lv-set">${sw('Baú da Twitch', 'pega sozinho (todas as contas)', 'chest', S.chest, 'Pegar o baú da Twitch sozinho')}${sw('Lives desta conta', '', 'livesOn', true, 'Lives desta conta', `data-i="${a}"`)}${sw('Guarda do bônus', 'resgata 1 em canal offline quando o bônus vai acabar', 'guard', L.guardOn, 'Guarda do bônus', `data-i="${a}"`)}${guardDets(g)}</div>`;
    const reg = `<div class="lv-set"><div class="log lv-log" data-testid="lv-log">${L && L.log && L.log.length ? L.log.map(esc).join('<br>') : 'Nenhum resgate registrado hoje.'}</div><div class="lv-regbar"><button type="button" data-act="chats" title="Abrir em janela: mostra as janelas das lives (entrar na Twitch/Kick e resgatar na mão)" aria-label="Mostrar as janelas das lives">Janelas das lives ${ICON.ext}</button></div><div class="live-note" data-testid="live-note">As lives rodam sem vídeo: o PokeDeck só avisa à Twitch e à Kick que você está assistindo. Todas juntas usam cerca de 50 MB. O que pesa na memória é o jogo das contas.</div></div>`;
    const lives = sec('canais', 'Canais', canais) + sec('auto', 'Automático', auto) + sec('bau', 'Baú e guarda', bau) + sec('reg', 'Registro', reg)
      + (L.notes && L.notes.length ? `<div class="warnrow one" role="status">${ICON.warn}${L.notes.map(n => `<span class="wn" title="${esc(n.tip)}">${esc(n.text)}</span>`).join('<i>·</i>')}</div>` : '');
    body = `<div class="lv-bonus" data-testid="lv-bonus">${guardChips(g)}</div>`
      + `<div class="lv-tabs" role="tablist"><button type="button" role="tab" class="lv-tab" aria-selected="${ui.livesTab === 'lives'}" data-act="lvTab" data-tab="lives">Lives</button><button type="button" role="tab" class="lv-tab" aria-selected="${ui.livesTab === 'rank'}" data-act="lvTab" data-tab="rank">Ranking</button></div>`
      + (ui.livesTab === 'rank' ? renderRank(L) : lives);
  }
  $('#menu-lives').innerHTML = `<div class="m-title">Lives</div><div class="live-tabs" role="tablist">${tabs}</div>${body}`;
}

/* ================= menu AUTO MARKET ================= */
function renderAuto() {
  const c0 = cur(), c = c0.restock;
  const num = (it, f, v, lab) => `<input type="number" class="num" min="0" max="10000000" step="${f === 'below' ? 1 : 10}" value="${v}" data-act="cfgNum" data-item="${it}" data-f="${f}" data-k2="n-${it}-${f}" aria-label="${lab}" title="${lab}">`;
  const rows = ITEMS.map(([k, ico, name]) => {
    const r = c[k];
    const pick = k === 'balls' ? `<select class="pick" data-act="cfgId" data-item="balls" data-k2="id-balls" aria-label="Qual pokébola" title="Qual pokébola">${BALLS.map(([id, n]) => `<option value="${id}" ${r.id === id ? 'selected' : ''}>${n}</option>`).join('')}</select>`
      : k === 'potions' ? `<select class="pick" data-act="cfgId" data-item="potions" data-k2="id-potions" aria-label="Qual poção" title="Qual poção">${POTIONS.map(([id, n]) => `<option value="${id}" ${r.id === id ? 'selected' : ''}>${n}</option>`).join('')}</select>`
        : `<select class="pick" data-act="cfgId" data-item="revives" data-k2="id-revives" aria-label="Qual revive" title="Qual revive">${REVIVES.map(([id, n]) => `<option value="${id}" ${r.id === id ? 'selected' : ''}>${n}</option>`).join('')}</select>`;
    return `<div class="row cfg-row" data-item="${k}"><span class="ico" aria-hidden="true">${ico}</span><button type="button" class="switch" role="switch" data-act="cfgOn" data-item="${k}" aria-checked="${r.on}" aria-label="Recomprar ${name}" title="Recomprar ${name}"></button><div class="grow">${pick}</div>
      <label class="fld" title="Repor quando tiver menos de"><span aria-hidden="true">${IC.down}</span>${num(k, 'below', r.below, 'Repor quando tiver menos de')}</label>
      <label class="fld" title="Quantidade a comprar de uma vez"><span aria-hidden="true">${IC.cart}</span>${num(k, 'buy', r.buy, 'Quantidade a comprar de uma vez')}</label></div>`;
  }).join('');
  const extra = `<div class="row cfg-row"><span class="ico" aria-hidden="true">${IC.coin}</span><div class="grow"><div class="sub">Nunca deixar o ouro abaixo de</div></div><label class="fld wide" title="Limite de ouro"><input type="number" class="num wide" min="0" step="100000" value="${c.goldFloor}" data-act="cfgFloor" data-k2="floor" aria-label="Limite de ouro" title="Limite de ouro"></label></div>
    <div class="row cfg-row"><span class="ico" aria-hidden="true">${IC.up}</span><div class="grow"><div class="sub">Poção escolhida em 1º no uso</div></div><button type="button" class="switch" role="switch" data-act="cfgFirst" aria-checked="${c.potionFirst}" aria-label="Poção escolhida em primeiro" title="Poção escolhida em primeiro na fila de Usar Poções"></button></div>`;
  const sn = S.sniper;
  $('#menu-auto').innerHTML = headHtml('Auto Market', esc(c0.restockLine || ''), 'auto',
      `<button type="button" class="switch" role="switch" data-act="restock" aria-checked="${c.on}" aria-label="Compra automática" title="Liga ou desliga a compra automática" ${c0.off ? 'disabled' : ''}></button>`) +
   `<div class="cfgbox" ${c.on ? '' : 'style="opacity:.55"'}>${rows}<div class="m-sep"></div>${extra}</div>
   <div class="m-sep"></div>${rotomHtml(sn)}
   <div class="m-sep"></div><button type="button" class="disclose" data-act="autoLog" aria-expanded="${ui.autoLogOpen}">${ICON.chev}Compras</button>
   ${ui.autoLogOpen ? `<div class="log">${c0.restockLog && c0.restockLog.length ? c0.restockLog.map(esc).join('<br>') : 'Nenhuma compra registrada nesta conta.'}</div>` : ''}`;
}
/* Rotom Sniper: as opções são as que a própria extensão guarda (Radar do cockpit dela); o deck grava direto no armazenamento dela. */
function rotomHtml(sn) {
  const sub = !sn.has ? 'não instalada · vale para todas as contas' : sn.on == null ? 'estado desconhecido' : sn.on ? 'ligado · vale para todas as contas' : 'desligado · vale para todas as contas';
  const head = `<div class="row" title="O Rotom Sniper é uma extensão só: liga ou desliga em todas as contas ao mesmo tempo"><span class="ico" aria-hidden="true">${IC.target}</span><div class="grow"><div class="lbl">Rotom Sniper</div><div class="sub">${sub}</div></div>` +
    (sn.has ? `<button type="button" class="switch" role="switch" data-act="sniper" aria-checked="${!!sn.on}" aria-label="Rotom Sniper" title="Liga ou desliga o Rotom Sniper em todas as contas"></button>`
      : `<button type="button" class="mini" data-act="rotomInstall" aria-label="Instalar o Rotom Sniper" title="${sn.busy ? 'Instalando…' : 'Instalar o Rotom Sniper (baixa da loja do Chrome e instala em todas as contas)'}" style="border-color:var(--border)" ${sn.busy ? 'disabled' : ''}>${IC.dl}</button>`) + '</div>';
  if (!sn.has) return head;
  const c = sn.cfg;
  const open = `<button type="button" class="disclose" data-act="rotomOpen" aria-expanded="${ui.rotomOpen}">${ICON.chev}Radar de compra</button>`;
  if (!ui.rotomOpen) return head + open;
  if (!c) return head + open + '<div class="m-hint">Recarregue uma conta (⟳) para o deck ler as opções do Rotom.</div>';
  const fld = (k, ico, lab, step) => `<label class="fld" title="${lab}"><span aria-hidden="true">${ico}</span><input type="number" class="num" min="0" step="${step || 1}" value="${+c[k] || 0}" data-act="rotomNum" data-k="${k}" data-k2="rotom-${k}" aria-label="${lab}"></label>`;
  const swr = (k, lab) => `<button type="button" class="switch" role="switch" data-act="rotomSw" data-k="${k}" aria-checked="${!!c[k]}" aria-label="${lab}" title="${lab}"></button>`;
  const line = (flag, name, extra, coin, gem) => `<div class="row cfg-row">${swr(flag, name)}<div class="grow"><div class="sub">${name}</div></div>${extra}${fld(coin, IC.coin, 'Teto em Coins (0 = não compra em Coins)', 100)}${fld(gem, IC.gem, 'Teto em Gemas (0 = não compra em Gemas)')}</div>`;
  return head + open + `<div class="cfgbox">
    ${line('snipeAnyShiny', 'Qualquer Shiny', '', 'maxPriceShinyGold', 'maxPriceShinyGems')}
    ${line('snipeAnyP5', 'Qualquer P5', '', 'maxPriceP5Gold', 'maxPriceP5Gems')}
    ${line('snipeByNote', 'Por nota', fld('minNote', IC.up, 'Nota mínima (0 a 10)', 0.5), 'maxPriceNoteGold', 'maxPriceNoteGems')}
    <div class="row cfg-row">${swr('ignoreOutland', 'Ignorar variantes Outland')}<div class="grow"><div class="sub">Ignorar variantes Outland</div></div></div>
    <div class="m-hint">Teto = preço máximo; 0 não compra naquela moeda. Regras por Pokémon/item ficam no cockpit da própria extensão.</div></div>`;
}
/* AutoHunt: Desligado / Ligado por conta; uma linha curta de estado (caçada, filtro da /hunt, ou o motivo de estar parado). */
function renderAutoHunt() {
  const c = cur();
  $('#menu-ah').innerHTML = headHtml('AutoHunt', esc(c.autohuntLine || ''), 'ah',
      `<button type="button" class="switch" role="switch" data-act="ahSw" aria-checked="${!!c.autohunt}" aria-label="AutoHunt" title="Liga ou desliga o AutoHunt (segue a melhor caçada da lista da /hunt)" ${c.off ? 'disabled' : ''}></button>`) + `
   <div class="m-sep"></div>` + targets('ah').map(i => `<div class="m-sub" data-testid="ah-linha-${i}" style="padding:3px 8px"><b style="color:${accCol(i)}">${esc(S.accounts[i].name)}</b> · ${esc(S.accounts[i].autohuntLine || '')}</div>`).join('');
}
function renderPvp() {
  const c = cur();
  const seg = (act, vals, v) => `<div class="seg" role="group">${vals.map(([x, l]) => `<button type="button" data-act="${act}" data-v="${x}" aria-pressed="${String(v) === String(x)}">${l}</button>`).join('')}</div>`;
  $('#menu-pvp').innerHTML = headHtml('PvP', esc(c.pvpLine || ''), 'pvp',
      `<button type="button" class="switch" role="switch" data-act="pvpSw" aria-checked="${c.pvp}" aria-label="Fila de PvP" title="Liga ou desliga a fila de PvP" ${c.off ? 'disabled' : ''}></button>`) + `
   <div class="m-sep"></div><div class="m-title">Partidas da fila</div>
   ${c.pvpNote ? `<div class="warnrow">${esc(c.pvpNote)}</div>` : ''}
   <div style="padding:2px 8px 6px">${seg('pvpScreen', [['completa', 'Mostrar'], ['mini', 'Minimizada'], ['off', 'Escondida']], c.pvpScreen)}</div>
   <div class="m-title">Velocidade</div>
   <div style="padding:2px 8px 6px">${seg('pvpSpeed', [[0, 'Do jogo'], [1, '1×'], [2, '2×'], [4, '4×'], [8, '8×'], [16, '16×'], [32, '32×']], c.pvpSpeed)}</div>`;
}

/* ================= menu ECONOMIA ================= */
function sw(act, checked, label) { return `<button type="button" class="switch" role="switch" data-act="${act}" aria-checked="${checked}" aria-label="${label}"></button>`; }
function segs(act, vals, curv) { return `<div class="seg" role="group">${vals.map(([v, l]) => `<button type="button" data-act="${act}" data-v="${v}" aria-pressed="${String(curv) === String(v)}">${l}</button>`).join('')}</div>`; }
function ecoLine(a) {
  return a.off ? 'desligada' : [a.ultra ? 'ULTRA' : 'normal', a.anim ? 'menos animações' : 'animações', a.fps + ' quadros',
    a.sprites >= 5000 ? 'sprites parados' : a.sprites >= 1500 ? 'sprites bem lentos' : a.sprites >= 660 ? 'sprites lentos' : 'sprites normais',
    Math.round(a.zoom * 100) + '%', a.adblock ? 'sem anúncios' : 'com anúncios'].join(' · ');
}
function renderEco() {
  const f = S.foot, e = cur();
  const summary = S.accounts.map((a, i) => `<div class="row eco-acct${i === S.current ? ' cur' : ''}" data-i="${i}" data-testid="eco-conta-${i}"><span class="dot ${a.off ? '' : a.ultra ? 'ultra' : 'ok'}"></span><div class="grow"><div class="lbl">${esc(a.name)}</div><div class="sub">${esc(ecoLine(a))}</div></div><button type="button" class="switch" role="switch" data-act="powerSw" data-i="${i}" aria-checked="${!a.off}" aria-label="Conta ${esc(a.name)} ligada" title="Ligar ou desligar ${esc(a.name)}"></button></div>`).join('');
  const now = f.ready ? `Jogo ${mb(f.game)} · Lives ${mb(f.lives)} · Web ${mb(f.web)} (placa de vídeo ${mb(f.webGpu)} · navegador ${mb(f.webNav)} · barra e menus ${mb(f.webBar)}) · CPU ${f.cpu}` : 'medindo…';
  $('#menu-eco').innerHTML = headHtml('Economia', '', 'eco', '') + `
   <div class="eco-cols"><div>
   <div class="row"><div class="grow"><div class="lbl">Modo leve (ULTRA)</div></div>${sw('ultra', e.ultra, 'Modo leve')}</div>
   <div class="row"><div class="grow"><div class="lbl">Menos animações</div></div>${sw('anim', e.anim, 'Menos animações')}</div>
   <div class="row"><div class="grow"><div class="lbl">Voltar ao leve sozinho</div><div class="sub">conta parada há 5 min volta ao modo leve</div></div>${sw('memLeve', (S.memoria || {}).leve, 'Voltar ao leve sozinho')}</div>
   <div class="row"><div class="grow"><div class="lbl">Renovar contas paradas</div><div class="sub">sessão nova (o login fica) se passar de +${(S.memoria || {}).mb || 600} MB ou ${(S.memoria || {}).horas || 12} h, fora de uso e entre baús</div></div>${sw('memRenovar', (S.memoria || {}).renovar, 'Renovar contas paradas')}</div>
   <div class="row"><div class="grow"><div class="lbl">Agora</div><div class="sub">${now}</div></div></div>
   <button type="button" class="disclose" data-act="advToggle" aria-expanded="${ui.advOpen}">${ICON.chev}Avançado</button>
   ${ui.advOpen ? `<div class="adv">
     <div class="row"><div class="grow"><div class="lbl">Quadros do mapa</div><div class="sub">menos = menos CPU</div></div></div>
     <div style="padding:0 8px 6px">${segs('fps', [['60', '60'], ['30', '30'], ['15', '15'], ['10', '10']], e.fps)}</div>
     <div class="row"><div class="grow"><div class="lbl">Sprites animados</div><div class="sub">mais lento = menos CPU</div></div></div>
     <div style="padding:0 8px 6px">${segs('sprites', [['220', 'Normal'], ['660', 'Lento'], ['1500', 'Bem lento'], ['5000', 'Quase parados']], e.sprites)}</div>
     <div class="row"><div class="grow"><div class="lbl">Zoom</div></div>${segs('zoomv', [['0.9', '90%'], ['1', '100%']], e.zoom)}</div>
     <div class="row"><div class="grow"><div class="lbl">Bloquear anúncios</div><div class="sub">nas lives da conta</div></div>${sw('adblock', e.adblock, 'Bloquear anúncios')}</div>
     <div class="row"><div class="grow"><div class="lbl">Economia do jogo</div><div class="sub">no menu do jogo</div></div></div>
   </div>` : ''}
   </div><div><div class="m-title">Cada conta</div>${summary}</div></div>`;
}

/* ================= menu CONFIGURAÇÕES (os três pontinhos): lista única, em grupos ================= */
const MI = (d, vb) => `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const MIC = {
  ext: MI('<path d="M10 4a2 2 0 1 1 4 0v1h3a1 1 0 0 1 1 1v3h-1a2 2 0 1 0 0 4h1v3a1 1 0 0 1-1 1h-3v-1a2 2 0 1 0-4 0v1H7a1 1 0 0 1-1-1v-3H5a2 2 0 1 1 0-4h1V6a1 1 0 0 1 1-1h3z"/>'),
  upd: MI('<path d="M20 11a8 8 0 0 0-14.5-3.5M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.5 3.5M20 20v-4h-4"/>'),
  eco: MI('<circle cx="12" cy="12" r="1.6"/><path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.5 5.5a9 9 0 0 0 0 13M18.5 5.5a9 9 0 0 1 0 13"/>'),
  full: MI('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  can: MI('<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 21h8M12 17v4"/>'),
  natal: MI('<path d="m12 3 2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.5 6.6 19.5l1.2-6L3.3 9.3l6.1-.7z"/>'),
  noite: MI('<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>'),
  ass: MI('<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15v4M17 17h4"/>'),
  imp: MI('<path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 17v3h16v-3"/>'),
  dia: MI('<path d="M3 12h4l2-6 4 12 2-6h6"/>'),
  volt: MI('<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>'),
  sob: MI('<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.01"/>'),
};
/* Um item do menu: botão de linha inteira. extra: sw (é interruptor), on, dis, cls, tid (data-testid). */
function miItem(act, ic, lb, sb, extra) {
  const x = extra || {};
  const sw = x.sw ? ` role="switch" aria-checked="${!!x.on}"` : '';
  return `<button type="button" class="mi${x.cls ? ' ' + x.cls : ''}" data-act="${act}" data-k2="${act}"${x.tid ? ` data-testid="${x.tid}"` : ''}${sw}${x.dis ? ' disabled' : ''}${x.exp != null ? ` aria-expanded="${x.exp}"` : ''}>${ic ? `<span class="ic" aria-hidden="true">${ic}</span>` : ''}<span class="tx"><span class="lb">${lb}</span>${sb ? `<span class="sb"${x.sbtid ? ` data-testid="${x.sbtid}"` : ''}>${sb}</span>` : ''}</span>${x.sw ? '<span class="sw" aria-hidden="true"></span>' : ''}</button>`;
}
/* Linha com o interruptor e, à direita, o botão "i" (alvo de 44 px) que abre a janela com o que a opção envia. */
function miInfoRow(act, ic, lb, sb, extra, info) {
  return `<div class="mi-row">${miItem(act, ic, lb, sb, extra)}<button type="button" class="mi-info" data-act="info:${info}" data-k2="info-${info}" data-testid="info-${info}" aria-label="O que ${esc(lb)} envia" title="O que envia"><span aria-hidden="true">i</span></button></div>`;
}
/* Aparência (1.10): tema Roxo (padrão) ou Natal vinho, e as luzinhas ligadas ou desligadas. Só visual: fica salvo neste computador (localStorage da HUD) e nada vai ao deck nem ao jogo.
   O tema vira <html data-tema="vinho"> (tokens.css troca as cores); sem escolha, nenhum atributo e o roxo de sempre. As luzinhas vão em <html data-enfeites="off"> quando desligadas. */
const TEMAS = [['roxo', 'Roxo'], ['vinho', 'Natal vinho']];
const pref = { tema: 'roxo', enfeites: true };
function prefLer() { try { const t = localStorage.getItem('pokedeck.tema'), e = localStorage.getItem('pokedeck.enfeites'); if (t === 'vinho') pref.tema = 'vinho'; if (e === 'off') pref.enfeites = false; } catch (e) { /* sem armazenamento: fica no padrão */ } }
function prefAplicar() { const r = document.documentElement; if (pref.tema === 'vinho') r.setAttribute('data-tema', 'vinho'); else if (r.getAttribute('data-tema') === 'vinho') r.removeAttribute('data-tema'); if (pref.enfeites) r.removeAttribute('data-enfeites'); else r.setAttribute('data-enfeites', 'off'); }
function prefSalvar() { try { localStorage.setItem('pokedeck.tema', pref.tema); localStorage.setItem('pokedeck.enfeites', pref.enfeites ? 'on' : 'off'); } catch (e) { /* idem */ } }
prefLer(); prefAplicar();
function renderMore() {
  const v = S.versao || {}, tray = (S.noite && S.noite.tray) || '', ass = !!S.assist;
  let h = '<div class="gt">Mais usados</div>';
  h += miItem('more:extensions', MIC.ext, 'Extensões', 'Instale e gerencie em cada conta.');
  h += miItem('verCheck', MIC.upd, 'Procurar atualização', v.busy ? 'Procurando…' : (v.msg ? esc(v.msg) : 'Você está na versão ' + esc(v.atual || '') + '.'), { dis: !!v.busy, tid: 'versao-procurar', sbtid: 'versao-msg' });
  if (v.nova) h += miItem('verUpdate', MIC.upd, 'Atualizar para ' + esc(v.nova), 'Baixa e instala agora.', { cls: 'dest', dis: !!v.busy, tid: 'versao-atualizar' });
  h += '<div class="gt">No dia a dia</div>';
  h += miItem('echo', MIC.eco, 'Eco', 'Um clique numa conta se repete nas outras.', { sw: 1, on: S.echo });
  h += miItem('more:fullscreen', MIC.full, S.fullscreen ? 'Sair da tela cheia' : 'Tela cheia', 'Atalho F11.');
  h += miItem('more:channels', MIC.can, 'Canais das lives', 'Canais, vagas e resgates.');
  h += miItem('more:noite', MIC.noite, 'Resumo da noite', 'O que rendeu enquanto você não mexia.');
  if (tray === 'tray' || tray === 'exit') h += miItem('more:askclose', MIC.volt, 'Voltar a perguntar ao fechar', 'Hoje o X faz sempre: ' + (tray === 'tray' ? 'continuar na bandeja' : 'sair') + '.', { cls: 'disc', tid: 'voltar-perguntar' });
  h += '<div class="gt">Aparência</div>';
  h += `<div class="tema-seg" role="radiogroup" aria-label="Tema">${TEMAS.map(([v, l]) => `<button type="button" role="radio" class="tema-op" data-act="tema" data-v="${v}" data-k2="tema-${v}" data-testid="tema-${v}" aria-checked="${pref.tema === v}">${l}</button>`).join('')}</div>`;
  h += miItem('enfeites', MIC.natal, 'Enfeites de Natal', 'Luzinhas vermelhas e verdes na barra do topo, nos dois temas.', { sw: 1, on: pref.enfeites, tid: 'enfeites-chave' });
  h += '<div class="gt">Assistente de IA</div>';
  h += miInfoRow('assist', MIC.ass, 'Modo assistente', 'Uma IA lê status, drops, menus e batalha; chat, amigos e bloqueios nunca. O simulador liga este modo.', { sw: 1, on: ass, tid: 'assistente-chave' }, 'assist');
  const sa = !!ui.sec.saiba;
  h += `<button type="button" class="saiba-btn" data-act="secToggle" data-sec="saiba" data-k2="sec-saiba" aria-expanded="${sa}"${sa ? ' aria-controls="mm-saiba"' : ''}>Saiba mais${ICON.chevD}</button>`;
  if (sa) h += '<div class="saiba" id="mm-saiba"><p>Opcional, para quem é avançado.</p><p>A IA não compra, vende nem move pokémon. Ela só lê arquivos e faz consultas.</p><p>Ligado, ele também abre telas do jogo só para olhar e lê o que a página recebe, por assunto. Chat, amigos e bloqueios nunca, e nomes de jogadores nunca vão a disco.</p><p>Por sua conta e risco. Veja o README (Modo assistente).</p></div>';
  h += miInfoRow('usage', MIC.dia, 'Enviar contagem anônima de uso', 'Conta 1 vez por dia que o deck foi aberto, com um número aleatório e a versão; nunca nome, conta ou caçada.', { sw: 1, on: S.usage !== false, tid: 'contador-chave' }, 'usage');
  h += miInfoRow('medicao', MIC.dia, 'Ajudar a calibrar o simulador', (S.medicao ? 'Ligado: 1 vez por dia manda números arredondados das suas caçadas (sem nome, conta nem pokémon) e baixa a média dos jogadores.' : 'Desligado. Se ligar, 1 vez por dia manda números arredondados das suas caçadas (sem nome, conta nem pokémon) e baixa a média dos jogadores.'), { sw: 1, on: !!S.medicao, tid: 'medicao-chave' }, 'medicao');
  const ra = !!ui.sec.rara;
  h += `<button type="button" class="gt-btn" data-act="secToggle" data-sec="rara" data-k2="sec-rara" aria-expanded="${ra}"${ra ? ' aria-controls="mm-suporte"' : ''}>Suporte e versão${ICON.chevD}</button>`;
  if (ra) {
    h += '<div id="mm-suporte" role="group" aria-label="Suporte e versão">';
    h += miItem('more:import', MIC.imp, 'Importar do PokeMulti', 'Copia uma conta para um espaço livre.');
    h += miItem('more:diag', MIC.dia, 'Diagnóstico', 'Gera um arquivo para enviar se o jogo não carregar.');
    h += miItem('more:relato', MIC.sob, 'Reportar bug / sugestão', 'Abre uma janela; nada sai sem você apertar Enviar.', { tid: 'reportar' });
    h += `<div class="vers" role="group" aria-label="Versão" data-testid="versao-linha">Versão <strong data-testid="versao-atual">${esc(v.atual || '')}</strong>${v.anterior ? ' · guardada: ' + esc(v.anterior) : ' · sem versão guardada'}</div>`;
    h += miItem('verBack', MIC.volt, 'Voltar para a versão anterior', 'Use se a versão nova ficar instável.', { cls: 'sec', dis: !(v.anterior && !v.busy), tid: 'versao-voltar' });
    h += '</div>';
  }
  h += miItem('more:about', MIC.sob, 'Sobre o PokeDeck', 'Créditos e licença.', { tid: 'sobre' });
  $('#menu-more').innerHTML = h;
}
/* Setas, Home e End andam entre os itens do menu Configurações (Enter e Espaço ativam o botão em foco). */
$('#menu-more').addEventListener('keydown', e => {
  const k = e.key; if (k !== 'ArrowDown' && k !== 'ArrowUp' && k !== 'Home' && k !== 'End') return;
  const l = [...$('#menu-more').querySelectorAll('button:not(:disabled)')]; if (!l.length) return;
  e.preventDefault();
  const i = l.indexOf(document.activeElement);
  const n = k === 'Home' ? 0 : k === 'End' ? l.length - 1 : k === 'ArrowDown' ? (i + 1) % l.length : (i < 0 ? l.length - 1 : (i - 1 + l.length) % l.length);
  l[n].focus({ preventScroll: false });
});

/* ================= RESUMO DA NOITE ================= */
function renderNoite() {
  const n = S.noite || { lines: [] }, r = n.night;
  const botoes = `<div class="m-sep"></div><div class="row"><div class="grow"></div><button type="button" class="u-btn" data-act="noiteSeen">Marcar como visto</button><button type="button" class="u-btn" data-act="noiteClose">Fechar</button></div>`;
  if (!r) {
    $('#menu-noite').innerHTML = `<div class="m-title">Resumo da noite</div>
     <div class="m-hint">Ainda não houve uma noite para resumir. A noite começa depois que ninguém mexe no deck por um tempo, à noite, e o resumo aparece quando você volta (se ela durou pelo menos 2 h).</div>${botoes}`;
    return;
  }
  const big = (v, l) => `<div class="rc-stat"><div class="n">${v}</div><div class="l">${l}</div></div>`;
  let rows = '';
  rows += `<div class="lbl" style="padding:2px 0">${r.bonus ? `Bônus resgatados: ${r.bonus} (${esc(r.plataformas)})` : 'Bônus resgatados: nenhum'}</div>`;
  if (r.bonusHoras && r.bonusHoras.length)
    rows += `<details class="nt-det"><summary>Por hora</summary>${r.bonusHoras.map(h => `<div class="sub" style="padding-left:12px">${esc(h.hora)}: ${h.n}${h.canais.length ? ' · ' + esc(h.canais.join(', ')) : ''}</div>`).join('')}</details>`;
  rows += r.pausas.length ? r.pausas.map(p => `<div class="lbl" style="padding:2px 0">${esc(p)}</div>`).join('') : '<div class="lbl" style="padding:2px 0">AutoHunt: sem pausas</div>';
  rows += `<div class="lbl" style="padding:2px 0">${r.pico ? 'Pico de RAM: ' + esc(r.pico) : 'Pico de RAM: sem medição'}</div>`;
  if (r.tomadas > 0) rows += `<div class="lbl" style="padding:2px 0">Conta aberta em outro lugar: ${r.tomadas} ${r.tomadas === 1 ? 'vez' : 'vezes'}</div>`;
  $('#menu-noite').innerHTML = `<div class="m-title">Resumo da noite</div>
   <div class="m-hint">De ${esc(r.de)} até ${esc(r.ate)} (${esc(r.duracao)} sem ninguém mexer)</div>
   <div class="rc-big nt-big">${big(esc(r.farm), 'farmando')}${big(r.pontos, 'pontos das lives')}${big(r.bonus, 'bônus')}${big(r.baus, 'baús')}</div>
   <div style="padding:6px 0 2px">${rows}</div>${botoes}`;
}
/* O gráfico de RAM das últimas 2 h (opção A aprovada): 3 números grandes (agora, máximo, mínimo), uma linha fina roxa e os
   acontecimentos (baú, Nova sessão, conta aberta, renovação) como bolinhas; o texto de cada um só aparece ao passar o mouse,
   tocar ou usar Tab, embaixo da bolinha (nunca em cima dos números). */
const gbTxt = v => (v / 1024).toFixed(1).replace('.', ',');
const hhmm = t => new Date(t).toTimeString().slice(0, 5);
function ramChart() {
  const c = (S.noite && S.noite.chart) || [], ev = (S.noite && S.noite.events) || [];
  if (c.length < 2) return '<div class="m-hint">Gráfico de RAM (2 h): juntando medições…</div>';
  const W = 600, H = 64, padT = 8, padB = 6, t0 = c[0][0], t1 = c[c.length - 1][0];
  const lo = Math.min(...c.map(p => p[1])), hi = Math.max(...c.map(p => p[1])), cur = c[c.length - 1][1], span = Math.max(1, hi - lo);
  const x = t => 4 + (t - t0) / Math.max(1, t1 - t0) * (W - 8), y = v => H - padB - (v - lo) / span * (H - padT - padB);
  const pts = c.map(p => x(p[0]).toFixed(1) + ',' + y(p[1]).toFixed(1)).join(' ');
  const dots = ev.map((m, i) => {
    const left = (x(m[0]) / W * 100).toFixed(2), top = (y(m[1]) / H * 100).toFixed(2), label = hhmm(m[0]) + ' · ' + gbTxt(m[1]) + ' GB · ' + m[2];
    return `<button type="button" class="rc-ev" data-i="${i}" style="left:${left}%;top:${top}%" aria-label="${esc(label)}" data-tip="${esc(label)}"></button>`;
  }).join('');
  return `<div class="rc"><div class="rc-head"><span class="t">RAM das últimas 2 h</span></div>
   <div class="rc-big">
    <div class="rc-stat rc-now"><div class="n">${gbTxt(cur)}<small>GB</small></div><div class="l">agora</div></div>
    <div class="rc-stat rc-max"><div class="n">${gbTxt(hi)}<small>GB</small></div><div class="l">máximo</div></div>
    <div class="rc-stat rc-min"><div class="n">${gbTxt(lo)}<small>GB</small></div><div class="l">mínimo</div></div>
   </div>
   <div class="rc-plot"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="RAM total das últimas 2 horas, de ${gbTxt(lo)} a ${gbTxt(hi)} GB"><polyline points="${pts}" fill="none" stroke="var(--acc)" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>${dots}<div class="rc-tip" hidden></div></div>
   <div class="rc-axis"><span>há 2 h</span><span>1 h</span><span>agora</span></div>
   <div class="rc-hint">${ev.length ? 'Bolinhas: baú, Nova sessão, conta aberta, renovação. Passe o mouse para ver.' : 'Sem baú, Nova sessão nem conta aberta nas últimas 2 h.'}</div></div>`;
}
/* A dica acompanha o mouse, o toque e o Tab nas bolinhas; o menu redesenha de tempos em tempos, então a bolinha ativa é lembrada. */
function ramTipShow(i) { ui.ramTip = i; const b = document.querySelector('#menu-ram .rc-ev[data-i="' + i + '"]'); if (b) ramTip(b, true); }
function ramTipHide() { ui.ramTip = null; const t = document.querySelector('#menu-ram .rc-tip'); if (t) t.hidden = true; }
if (typeof document !== 'undefined') for (const [type, fn] of [['mouseover', true], ['focusin', true], ['click', true], ['mouseout', false], ['focusout', false]])
  document.addEventListener(type, e => { const b = e.target && e.target.closest && e.target.closest('.rc-ev'); if (!b) return; fn ? ramTipShow(+b.dataset.i) : ramTipHide(); });
/* A dica da bolinha: embaixo dela, dentro do gráfico, sem passar das bordas (os 3 números ficam livres). */
function ramTip(btn, on) {
  const plot = btn.parentElement, tip = plot && plot.querySelector('.rc-tip'); if (!tip) return;
  if (!on) { tip.hidden = true; return; }
  tip.textContent = btn.dataset.tip; tip.hidden = false;
  const pw = plot.clientWidth, w = tip.offsetWidth, cx = btn.offsetLeft;
  tip.style.left = Math.max(0, Math.min(pw - w, cx - w / 2)) + 'px';
  tip.style.top = (btn.offsetTop + 24) + 'px';
}
/* ================= menu de USO (sobe do rodapé): memória e CPU por conta, sessão e Nova sessão ================= */
const RAM_WARN_MB = 600;
/* há quanto tempo (ms) em texto curto: "45 s", "12 min", "3 h 05 min" */
function fmtAge(ms) {
  const s = Math.max(0, Math.floor(ms / 1000)); if (s < 60) return s + ' s';
  const m = Math.floor(s / 60); if (m < 60) return m + ' min';
  return Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') + ' min';
}
function renderRam() {
  const f = S.foot; if (!f.ready) { $('#menu-ram').innerHTML = '<div class="m-title">Uso</div><div class="m-hint">Medindo…</div>'; return; }
  const part = (n, v, c) => `<div class="mem-row"><span>${n}</span><strong>${mb(v)}</strong><div class="bar2"><i class="${c}" style="width:${v / f.total * 100}%"></i></div></div>`;
  const now = Date.now();
  const rows = S.accounts.map((a, i) => {
    const u = (f.byAcct || [])[i] || {};
    const confirming = ui.confirmNs === i;
    const warn = u.mb != null && u.mb >= RAM_WARN_MB;
    let nums;
    if (a.off) nums = '<span class="u-off">desligada</span>';
    else if (u.parked) nums = '<span class="u-off">login descarregado</span>';
    else if (u.mb == null) nums = '<span class="u-off">medindo…</span>';
    else nums = `<strong class="u-ram${warn ? ' u-warn' : ''}">${mb(u.mb)}</strong><span class="u-cpu">CPU ${u.cpu}%</span><span class="u-age" title="há quanto tempo esta sessão está aberta">${u.since ? fmtAge(now - u.since) : '—'}</span>`;
    const can = !a.off && !u.parked;
    const ns = confirming
      ? `<button type="button" class="u-btn u-confirm" data-act="newSession" data-i="${i}" aria-label="Confirmar nova sessão de ${esc(a.name)}">Confirmar?</button>`
      : `<button type="button" class="u-btn" data-act="newSessionAsk" data-i="${i}"${can ? '' : ' disabled'} aria-label="Nova sessão de ${esc(a.name)}" title="Descarta e abre o jogo desta conta do zero (o login fica)">Nova sessão</button>`;
    const tip = warn && !confirming ? `<div class="u-tip">Passou de ${RAM_WARN_MB} MB: uma Nova sessão costuma baixar.</div>` : '';
    return `<div class="u-row${warn ? ' u-rowwarn' : ''}" data-acct="${i}"><span class="u-name">${esc(a.name)}</span><div class="u-nums">${nums}</div>
      <div class="u-btns">${ns}<button type="button" class="u-btn" data-act="reloadAcct" data-i="${i}"${can ? '' : ' disabled'} aria-label="Recarregar ${esc(a.name)}" title="Recarrega a página desta conta">Recarregar</button></div>${tip}</div>`;
  }).join('');
  $('#menu-ram').innerHTML = `<div class="m-title">Uso por conta</div>${rows}<div class="m-sep"></div>${ramChart()}<div class="m-sep"></div>
   <div class="u-sum">${part('Lives (todas)', f.lives, 'seg-lives')}${part('Total do deck', f.total, 'seg-game')}</div>
   <div class="m-hint" style="padding-top:6px">Memória privada do jogo de cada conta, CPU em % do PC e há quanto tempo a sessão está aberta. “Nova sessão” reinicia só aquela conta; o login e as lives ficam. CPU total: ${f.cpu}. Jogo ${mb(f.game)} · Web ${mb(f.web)} (placa de vídeo ${mb(f.webGpu)} · navegador ${mb(f.webNav)} · barra e menus ${mb(f.webBar)}). A memória da /hunt já está dentro de “Jogo”.</div>`;
  if (ui.ramTip != null) ramTipShow(ui.ramTip);
}
/* Nova sessão pede confirmação curta: o primeiro clique arma o botão por 4 s, o segundo confirma. */
function askNewSession(i) {
  ui.confirmNs = i; clearTimeout(ui.confirmTimer);
  ui.confirmTimer = setTimeout(() => { ui.confirmNs = null; rerender(); }, 4000);
  rerender();
}
function doNewSession(i) {
  clearTimeout(ui.confirmTimer); ui.confirmNs = null;
  post({ a: 'newSession', i }); toast('Abrindo sessão nova em ' + S.accounts[i].name + '…'); rerender();
}

/* ================= edição (otimista: muda aqui e manda para o deck) ================= */
const clone = o => JSON.parse(JSON.stringify(o));
const clampN = v => Math.min(10000000, Math.max(0, Math.round(+v) || 0));
function sendRestock(list) { post({ a: 'restock', list: list.map(i => ({ i, cfg: S.accounts[i].restock })) }); }
function autoEdit(fn) { const t = targets('auto'); const src = clone(cur().restock); fn(src); t.forEach(i => { S.accounts[i].restock = clone(src); }); sendRestock(t); renderHud(); rerender(); }

document.addEventListener('change', e => {
  const t = e.target.closest('[data-act]'); if (!t) return; const act = t.dataset.act;
  if (act === 'pickSel' && ui.open === 'lives') { if (!t.value) return; const sl = S.lives[ui.liveAcct].slots[+t.dataset.k]; post({ a: 'liveSwap', i: ui.liveAcct, site: sl.site, from: sl.ch || '', to: t.value }); toast('Trocando para ' + t.value + '…'); return; }

  if (act === 'rkHours') { ui.hrs[t.dataset.site] = +t.value || 1; ui.askRedeem = null; rerender(); return; }
  if (act === 'rotomNum') { const k = t.dataset.k, v = k === 'minNote' ? Math.min(10, Math.max(0, +t.value || 0)) : clampN(t.value); S.sniper.cfg[k] = v; post({ a: 'sniperCfg', k, v }); rerender(); return; }
  if (ui.open !== 'auto') return;
  if (act === 'cfgNum') autoEdit(c => c[t.dataset.item][t.dataset.f] = clampN(t.value));
  else if (act === 'cfgFloor') autoEdit(c => c.goldFloor = clampN(t.value));
  else if (act === 'cfgId') autoEdit(c => c[t.dataset.item].id = +t.value);
});
document.addEventListener('click', e => {
  const t = e.target.closest('[data-act]'); if (!t || t.disabled) return;
  const act = t.dataset.act, i = +t.dataset.i, k = +t.dataset.k, acc = S.accounts;
  switch (act) {
    case 'cafeClose': closeMenu(); break;
    case 'privClose': S.avisoPrivacidade = false; post({ a: 'privClose' }); renderHud(); break;
    case 'verCheck': case 'verUpdate': case 'verBack': case 'verSeen': post({ a: act }); break;
    case 'cafeCopy': post({ a: 'copyPix', w: t.dataset.w }); break;
    case 'select': post({ a: 'select', i }); S.current = i; ui.liveAcct = i; renderHud(); rerender(); break;
    case 'power': case 'powerSw': post({ a: 'power', i, on: acc[i].off }); acc[i].off = !acc[i].off; renderHud(); rerender(); break;
    case 'liveAcct': ui.lp = null; ui.pick = null; ui.liveAcct = i; rerender(); break;
    case 'lpToggle': { const was = ui.lp === t.dataset.lpkey; ui.lp = was ? null : t.dataset.lpkey; rerender(); break; }
    case 'lpPick': { const sl = S.lives[ui.liveAcct].slots[k], to = t.dataset.to; ui.lp = null; ui.pick = null; if (to !== sl.ch) { post({ a: 'liveSwap', i: ui.liveAcct, site: sl.site, from: sl.ch || '', to }); toast('Trocando para ' + to + '…'); } rerender(); break; }
    case 'newSessionAsk': askNewSession(i); break;
    case 'chooseBonus': ui.flashAuto = t.dataset.site; rerender(); { const row = document.querySelector(`[data-redeemrow="${t.dataset.site}"]`); if (row) row.scrollIntoView({ block: 'nearest' }); } clearTimeout(ui.flashTimer); ui.flashTimer = setTimeout(() => { ui.flashAuto = null; rerender(); }, 3000); break;
    case 'redeemUndo': { const L = S.lives[ui.liveAcct], v = t.dataset.v; if (t.dataset.site === 't') L.autoT = v; else L.autoK = v; post({ a: 'autoRedeem', i: ui.liveAcct, site: t.dataset.site, v }); rerender(); break; }
    case 'redeemAsk': ui.askHrs = ui.hrs[t.dataset.site]; ui.askRedeem = t.dataset.site + '|' + t.dataset.ch + '|' + t.dataset.i; clearTimeout(ui.askTimer); ui.askTimer = setTimeout(() => { ui.askRedeem = null; rerender(); }, 4000); rerender(); break;
    case 'redeemAt': clearTimeout(ui.askTimer); ui.askRedeem = null; post({ a: 'redeemAt', i: +t.dataset.i, site: t.dataset.site, ch: t.dataset.ch, h: ui.askHrs }); toast('Pedindo o resgate em ' + t.dataset.ch + '… (o resultado aparece em seguida)'); rerender(); break;
    case 'newSession': doNewSession(i); break;
    case 'reloadAcct': post({ a: 'reloadAcct', i }); toast('Recarregando ' + acc[i].name + '…'); break;
    case 'livesOn': post({ a: 'livesOn', i, on: !S.lives[i].on }); S.lives[i].on = !S.lives[i].on; renderHud(); rerender(); break;
    case 'lvTab': ui.livesTab = t.dataset.tab; ui.pick = null; ui.lp = null; rerender(); break;
    case 'lvSec': { const id = t.dataset.sec; ui.sec[id] = !ui.sec[id]; if (id === 'canais') ui.pick = null; ui.lp = null; rerender(); break; }
    case 'cardToggle': {
      const sl = S.lives[ui.liveAcct].slots[k]; if (!sl || !sl.ch) break;
      ui.lp = null;
      if (ui.pick && ui.pick.k === k && ui.pick.a === ui.liveAcct) { ui.pick = null; rerender(); break; }
      ui.pick = { a: ui.liveAcct, k, site: sl.site, ch: sl.ch, kind: null, h: 1, t0: Date.now(), msg: null };
      MR_KINDS.forEach(([kd]) => post({ a: 'readBonus', i: ui.liveAcct, site: sl.site, ch: sl.ch, kind: kd }));
      rerender(); break;
    }
    case 'mrKind': { const p = ui.pick; if (!p) break; p.kind = t.dataset.kind; p.msg = null; rerender(); break; }
    case 'mrHours': { const p = ui.pick; if (!p) break; p.h = +t.dataset.h || 1; p.msg = null; rerender(); break; }
    case 'mrGo': {
      const p = ui.pick; if (!p) break;
      const st = mrState(p);
      if (!st.dur) { toast(st.fail || 'Ainda estou lendo o preço. Tente de novo em instantes.'); break; }
      const sigk = p.kind + '|' + p.h;
      if (p.last && p.last.sig === sigk && Date.now() - p.last.at < 4000) break; /* o segundo clique do MESMO bônus em andamento: ignorado em silêncio */
      p.last = { sig: sigk, at: Date.now() };
      post({ a: 'redeemAt', i: p.a, site: p.site, ch: p.ch, kind: p.kind, h: p.h });
      spendLocal(p.a, p.site, p.ch, st.dur.cost);
      ui.flashCh = p.site + '|' + String(p.ch).toLowerCase();
      p.msg = 'Resgatado, confirmando no jogo…';
      clearTimeout(ui.msgTimer); ui.msgTimer = setTimeout(() => { if (ui.pick === p && p.msg) { p.msg = null; rerender(); } }, 5000);
      rerender(); break;
    }
    case 'autoHours': { const L = S.lives[ui.liveAcct], h = +t.dataset.h || 1; if (t.dataset.site === 't') L.autoHT = h; else L.autoHK = h; post({ a: 'autoHours', i: ui.liveAcct, site: t.dataset.site, h }); rerender(); break; }
    case 'redeem': { const sl = S.lives[ui.liveAcct].slots[k]; post({ a: 'redeem', i: ui.liveAcct, site: sl.site, ch: sl.ch, kind: t.dataset.kind }); toast('Pedindo o resgate em ' + sl.ch + '… (o resultado aparece em seguida)'); break; }
    case 'liveBack': post({ a: 'liveBack', i: ui.liveAcct }); toast('Trazendo de volta os canais de fora…'); break;
    case 'liveResume': { const sl = S.lives[ui.liveAcct].slots[k]; post({ a: 'liveResume', i: ui.liveAcct, site: sl.site }); toast('Retomando o resgate…'); break; }
    case 'liveClose': { const sl = S.lives[ui.liveAcct].slots[k]; post({ a: 'liveClose', i: ui.liveAcct, site: sl.site, ch: sl.ch }); toast('Fechando a live de ' + sl.ch + '.'); break; }
    case 'autoredeem': { const L = S.lives[ui.liveAcct], v = t.dataset.v || null; if (t.dataset.site === 't') L.autoT = v; else L.autoK = v; post({ a: 'autoRedeem', i: ui.liveAcct, site: t.dataset.site, v }); rerender(); break; }
    case 'guard': { const L = S.lives[i]; L.guardOn = !L.guardOn; post({ a: 'guard', i, on: L.guardOn }); rerender(); break; }
    case 'chest': S.chest = !S.chest; post({ a: 'chest', on: S.chest }); rerender(); break;
    case 'chats': post({ a: 'chats', i: ui.liveAcct }); break;
    case 'logToggle': ui.logOpen = !ui.logOpen; rerender(); break;
    case 'autoLog': ui.autoLogOpen = !ui.autoLogOpen; rerender(); break;
    case 'restock': { const v = !cur().restock.on; autoEdit(c => c.on = v); toast('Auto Market: compra automática ' + (v ? 'ligada' : 'desligada') + ' em ' + whoText('auto') + '.'); break; }
    case 'cfgOn': { const it = t.dataset.item, v = !cur().restock[it].on; autoEdit(c => c[it].on = v); break; }
    case 'cfgFirst': { const v = !cur().restock.potionFirst; autoEdit(c => c.potionFirst = v); break; }
    case 'sniper': S.sniper.on = !S.sniper.on; post({ a: 'sniper', on: S.sniper.on }); rerender(); break;
    case 'rotomInstall': post({ a: 'rotomInstall' }); S.sniper.busy = true; toast('Baixando o Rotom Sniper…'); rerender(); break;
    case 'rotomOpen': ui.rotomOpen = !ui.rotomOpen; rerender(); break;
    case 'rotomSw': { const k = t.dataset.k, v = !S.sniper.cfg[k]; S.sniper.cfg[k] = v; post({ a: 'sniperCfg', k, v }); rerender(); break; }
    case 'pvpSw': { const v = !cur().pvp, tg = targets('pvp'); tg.forEach(n => acc[n].pvp = v); post({ a: 'pvp', t: tg, on: v }); toast('PvP: fila ' + (v ? 'ligada' : 'desligada') + ' em ' + whoText('pvp') + '.'); renderHud(); rerender(); break; }
    case 'pvpScreen': case 'pvpSpeed': { const tg = targets('pvp'), key = act === 'pvpScreen' ? 'pvpScreen' : 'pvpSpeed', v = act === 'pvpScreen' ? t.dataset.v : +t.dataset.v; tg.forEach(n => acc[n][key] = v); post({ a: 'pvpView', t: tg, screen: acc[tg[0]].pvpScreen, speed: acc[tg[0]].pvpSpeed }); rerender(); break; }
    case 'ahSw': { const v = !cur().autohunt, tg = targets('ah'); tg.forEach(n => { acc[n].autohunt = v; acc[n].autohuntLine = v ? 'ligando…' : 'desligado'; acc[n].autohuntStop = false; }); post({ a: 'autohunt', t: tg, on: v }); toast('AutoHunt: ' + (v ? 'ligado' : 'desligado') + ' em ' + whoText('ah') + '.'); renderHud(); rerender(); break; }
    case 'chip': chipClick(t.dataset.kind, i); break;
    case 'chipAll': chipAll(t.dataset.kind); break;
    case 'ultra': case 'anim': case 'adblock': { const v = !cur()[act], tg = targets('eco'); tg.forEach(n => acc[n][act] = v); post({ a: 'eco', k: act, t: tg, v }); renderHud(); rerender(); break; }
    case 'fps': case 'sprites': { const tg = targets('eco'), v = +t.dataset.v; tg.forEach(n => acc[n][act] = v); post({ a: 'eco', k: act, t: tg, v }); renderHud(); rerender(); break; }
    case 'zoomv': { const tg = targets('eco'), v = +t.dataset.v; tg.forEach(n => acc[n].zoom = v); post({ a: 'eco', k: 'zoom', t: tg, v }); renderHud(); rerender(); break; }
    case 'advToggle': ui.advOpen = !ui.advOpen; rerender(); break;
    case 'memLeve': case 'memRenovar': { S.memoria = S.memoria || {}; const k = act === 'memLeve' ? 'leve' : 'renovar'; S.memoria[k] = !S.memoria[k]; post({ a: 'mem', k, on: S.memoria[k] }); rerender(); break; }
    case 'tema': { pref.tema = t.dataset.v === 'vinho' ? 'vinho' : 'roxo'; prefAplicar(); prefSalvar(); rerender(); const f = document.querySelector('#menu-more [data-k2="tema-' + pref.tema + '"]'); if (f) f.focus(); break; }
    case 'enfeites': { pref.enfeites = !pref.enfeites; prefAplicar(); prefSalvar(); rerender(); const f = document.querySelector('#menu-more [data-k2="enfeites"]'); if (f) f.focus(); break; }
    case 'echo': S.echo = !S.echo; post({ a: 'echo', on: S.echo }); rerender(); break;
    case 'more:askclose': { S.noite.tray = ''; post({ a: 'more:askclose' }); toast('Vou perguntar de novo ao fechar.'); rerender(); const eco = document.querySelector('#menu-more [data-k2="echo"]'); if (eco) eco.focus(); break; }
    case 'secToggle': { const k = t.dataset.sec; ui.sec[k] = !ui.sec[k]; rerender(); break; }
    case 'noiteSeen': post({ a: 'noiteSeen' }); closeMenu(true); break;
    case 'noiteClose': post({ a: 'noiteSeen' }); closeMenu(true); break;
    case 'assist': S.assist = !S.assist; post({ a: 'assist', on: S.assist }); rerender(); break;
    case 'medicao': S.medicao = !S.medicao; post({ a: 'medicao', on: S.medicao }); rerender(); break;
    case 'usage': S.usage = !(S.usage !== false); post({ a: 'usage', on: S.usage }); rerender(); break;
    default:
      if (act.startsWith('more:')) { post({ a: act }); closeMenu(true); }
      else if (act.startsWith('info:')) post({ a: act });
  }
});
/* A conta marcada passa a usar a configuração mostrada (a da aba do topo): copia e avisa o deck. */
function adopt(kind, i) {
  const src = cur(), d = S.accounts[i];
  if (kind === 'auto') { d.restock = clone(src.restock); sendRestock([i]); }
  else if (kind === 'ah') { d.autohunt = src.autohunt; d.autohuntLine = src.autohunt ? 'ligando…' : 'desligado'; post({ a: 'autohunt', t: [i], on: d.autohunt }); }
  else if (kind === 'pvp') { d.pvp = src.pvp; d.pvpScreen = src.pvpScreen; d.pvpSpeed = src.pvpSpeed; post({ a: 'pvp', t: [i], on: d.pvp }); post({ a: 'pvpView', t: [i], screen: d.pvpScreen, speed: d.pvpSpeed }); }
  else { ['ultra', 'anim', 'fps', 'sprites', 'zoom', 'adblock'].forEach(k => { d[k] = src[k]; post({ a: 'eco', k, t: [i], v: src[k] }); }); }
}
function chipClick(kind, i) {
  let g = group(kind).slice();
  if (i !== S.current && !g.includes(S.current)) g = [S.current];
  if (g.includes(i)) g = g.filter(x => x !== i);
  else { if (i !== S.current) adopt(kind, i); g.push(i); }
  ui.groups[kind] = g; renderHud(); rerender();
}
/* "Todas": todas as contas passam a usar a configuração mostrada. */
function chipAll(kind) {
  const g = group(kind).slice();
  for (let i = 0; i < S.accounts.length; i++) if (i !== S.current && !(g.includes(S.current) && g.includes(i))) adopt(kind, i);
  ui.groups[kind] = S.accounts.map((a, i) => i);
  toast('Todas as contas agora usam a configuração de ' + S.accounts[S.current].name + '.');
  renderHud(); rerender();
}
function stepZoom(dir) {
  const c = cur(), z = c.zoom;
  const v = dir < 0 ? [...ZOOMS].reverse().find(l => l < z - 0.001) ?? ZOOMS[0] : ZOOMS.find(l => l > z + 0.001) ?? ZOOMS[ZOOMS.length - 1];
  c.zoom = v; post({ a: 'eco', k: 'zoom', t: [S.current], v }); renderHud(); rerender();
}
$('#zoom-out').addEventListener('click', () => stepZoom(-1));
$('#zoom-in').addEventListener('click', () => stepZoom(1));
$('#btn-sim').addEventListener('click', () => post({ a: 'simulador' }));
document.querySelectorAll('[data-layout]').forEach(b => b.addEventListener('click', () => { post({ a: 'layout', v: b.dataset.layout }); S.layout = b.dataset.layout; renderHud(); }));
$('#tabs').addEventListener('contextmenu', e => { e.preventDefault(); const t = e.target.closest('[data-i]'); if (t) post({ a: 'tabMenu', i: +t.dataset.i }); });
document.addEventListener('contextmenu', e => e.preventDefault());

/* ================= mensagens do deck ================= */
chrome.webview && chrome.webview.addEventListener('message', ev => {
  const m = ev.data; if (!m) return;
  if (m.t === 'state') {
    const first = !S; S = m.s; reapplySpent();
    if (first) ui.liveAcct = S.current;
    renderHud();
    if (ui.open) {
      const el = $(MENUS[ui.open].el), ae = document.activeElement;
      // não troca o menu debaixo de quem está digitando num campo
      if (ae && el.contains(ae) && (ae.tagName === 'INPUT' || ae.tagName === 'SELECT')) ui.pending = true; else rerender();
    }
  } else if (m.t === 'toast') toast(m.text);
  else if (m.t === 'chest') chestToast(m.text);
  else if (m.t === 'close') closeMenu(true);
  else if (m.t === 'open') { if (S && MENUS[m.id]) openMenu(m.id); }
});
document.addEventListener('focusout', () => { if (ui.pending) setTimeout(() => { if (ui.pending && !(document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'SELECT'))) { ui.pending = false; rerender(); } }, 50); });
post({ a: 'ready' });

