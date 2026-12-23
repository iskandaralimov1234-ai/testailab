import { Walker, PRESETS, plan, ground, LIMIT } from './body.js';
import { Evolution, SHOW, GENS, DUEL } from './evo.js';
import { creature, scene, brain, FAM, INK, SKY } from './draw.js';
import { encode, decode } from './share.js';
import { T } from './lang.js';
import { openBuilder, relabel } from './builder.js';

const $ = (id) => document.getElementById(id);
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* приватный режим */ } } };
let lang = [store.get('solar.lang'), ...(navigator.languages || []).map((l) => l.slice(0, 2))].find((l) => T[l]) || 'ru', t = T[lang];
const num = (v, d = 1) => { const s = Math.max(0, v).toFixed(d); return lang === 'en' ? s : s.replace('.', ','); };

const ME = 0, FRIEND = 2, PACE = 1.5; // цвета; секунд на поколение при скорости 1×
const S = { kind: 'biped', name: null, cond: {}, speed: 1, last: 1, skip: 0, skipAll: 0, cam: 0, rest: 0, wait: 0, reel: 0, race: null, duel: null, foe: null, invite: false, rival: null, rivalDist: 0, beat: false, best: null, mark: 0, marks: [], say: ['s0'], show: null, time: 0 };
let evo, busy = false, acc = 0;

function run(design, w, cond) { const k = new Walker(design, plan(design), w, cond, SHOW); while (!k.dead) k.frame(); return k.dist; }
// На поле выходит лучший на эту минуту, а рядом бегун друга
function show() {
  const c = evo.champs.at(-1) || { gen: 0, w: evo.zero };
  S.show = { gen: c.gen, w: new Walker(evo.design, evo.P, c.w, S.cond, SHOW) }; S.cam = 0; S.rest = 0;
  S.rivalWalker = S.rival && new Walker(S.rival.design, plan(S.rival.design), S.rival.w, S.cond, SHOW);
  if (c.gen && S.say[0] === 's0') say('s1');
  ui();
}

function start(design, kind, nm) {
  Object.assign(S, { kind, name: nm, best: null, tried: null, beyond: false, mark: 0, marks: [], race: null, duel: null, invite: false, skip: 0, wait: 0, beat: false });
  evo = new Evolution(design, S.cond);
  say(...(S.foe ? ['called', S.foe.name] : S.rival ? ['rival', S.rival.name, num(S.rivalDist)] : ['s0'])); show();
}
function say(...a) { S.say = a; const v = t[a[0]]; $('say').textContent = typeof v === 'function' ? v(...a.slice(1)) : v; }

// Обучение идёт в фоне, пока лучший бежит по полю
async function learn() {
  const e = evo; busy = true;
  const c = await e.step().catch((x) => { console.error(x); return null; }); busy = false;
  if (!c || e !== evo) return;
  if (c.w !== S.tried) { // новый чемпион: узнаём в фоне, сколько он пробежит до падения
    S.tried = c.w;
    e.far(c.w, c.cond).then((d) => { if (e === evo && c.cond === S.cond && (!S.best || d > S.best.dist)) { S.best = { w: c.w, dist: d, cond: c.cond, design: e.design }; ui(); } });
  }
  if (evo.log.length >= GENS && (S.foe || S.invite)) { S.skip = 0; toStart(); }
  else if (S.skip && !--S.skip) jump();
  else if (S.skip && performance.now() - S.reel > 1500) { S.reel = performance.now(); show(); } // при перемотке видно, как меняется походка
  else ui();
  if (S.skip && S.speed && !document.querySelector('dialog[open]')) learn(); // при перемотке кадров не ждём
}
function jump() { S.skip = 0; S.invite = false; S.wait = 0; say('sjump', evo.log.length); show(); }
const MARKS = [1000, 750, 500, 400, 300, 200, 150, 100, 75, 50, 40, 30, 20, 10, 5];
function remark(d) { // объявляем то, что зритель видит сейчас на поле
  if (S.rival && !S.beat && d > Math.max(3, S.rivalDist)) { S.beat = true; say('beat', S.rival.name); }
  if (S.show.w.t > LIMIT && !S.beyond) { S.beyond = true; if (S.say[0] !== 'beat') say('beyond'); }
  const m = MARKS.find((v) => d >= v); if (m > S.mark) { S.mark = m; if (S.say[0] !== 'beat') say('sm', m); }
}

function startRace() {
  const c = evo.champs.filter((k, i, a) => !i || k.w !== a[i - 1].w), n = Math.min(4, c.length), pick = [{ gen: 0, w: evo.zero }];
  for (let i = 0; i < n; i++) pick.push(c[Math.round(((i / Math.max(1, n - 1)) ** 1.3) * (c.length - 1))]);
  S.race = [...new Set(pick)].map((k, i) => ({ gen: k.gen, fam: i, w: new Walker(evo.design, evo.P, k.w, S.cond, SHOW) }));
  S.skip = 0; S.cam = 0; S.rest = 0; if (S.speed !== 1) setSpeed(1); say('srace'); ui();
}
function endRace() { S.race = null; say('sback'); show(); }

// ——— вызов друга: 100 поколений каждому, потом 100 метров рядом ———
const link = (k, ...r) => `${location.origin}${location.pathname}#${k}=${r.map((x) => encode({ ...x, name: x.name || '' })).join('.')}`;
const left = () => Math.max(0, GENS - evo.log.length);
async function toStart() { // сто поколений пройдены
  const e = evo; S.invite = !S.foe && S.invite; ui();
  const w = await e.pick(S.cond); if (e !== evo || S.duel) return;
  const me = { design: e.design, w, cond: S.cond, name: S.name || t.names[S.kind] || '' };
  if (S.foe) startDuel(S.foe, me, true); else if (S.invite) { S.invite = false; show(); shareBox(t.duTitle, t.duText, link('d', me), t.duMsg); }
}
function startDuel(a, b, mine) { // a бросил вызов, b его принял
  const side = (r, fam) => {
    const P = plan(r.design), k = new Walker(r.design, P, r.w, a.cond, DUEL); while (!k.dead && !k.t100) k.frame();
    return { ...r, P, fam, end: k, w: r.w, k: new Walker(r.design, P, r.w, a.cond, DUEL) };
  };
  const A = side(a, FRIEND), B = side(b, ME), v = (r) => (r.end.t100 ? 1000 - r.end.t100 : r.end.dist), d = v(A) - v(B);
  S.duel = { a: A, b: B, mine, count: 3, rest: 0, over: false, win: Math.abs(d) < 1e-9 ? null : d > 0 ? A : B };
  S.cond = a.cond; S.race = null; S.skip = 0; S.cam = 0; S.leader = null; acc = 0; if (S.speed !== 1) setSpeed(1); say('duGo'); ui();
}
const label = (r) => { const D = S.duel, n = r.name || (r === D.a || !D.mine ? t.friend : t.own); return D.mine && r === D.b ? `${n} (${t.you})` : !D.mine && D.a.name === D.b.name ? `${n} ${r === D.a ? 1 : 2}` : n; };
const verdict = (mine) => { const w = S.duel.win; return !w ? t.duDraw : mine && w === S.duel.b ? t.duWon : t.duWin(label(w)); };
function result() {
  const D = S.duel;
  $('duT').textContent = verdict(D.mine);
  $('duP').replaceChildren(...[D.a, D.b].sort((x) => (x === D.win ? -1 : 0)).map((r) => { const p = document.createElement('li'), i = document.createElement('i'), k = r.end; i.style.background = FAM[r.fam]; p.append(i, `${label(r)}: ${k.t100 ? t.duTime(num(k.t100, 2)) : t.duOut[k.dead](num(k.dist))}`); return p; }));
  $('duSend').hidden = !D.mine; $('duRe').textContent = D.mine ? t.duRetry : t.duRevenge; $('duRe').className = D.mine ? '' : 'main';
  $('duSend').textContent = t.duSend; $('duAgain').textContent = t.duAgain; $('dDuel').returnValue = ''; $('dDuel').showModal();
}
function draw2(foe) { // рисуем нового бегуна против того же соперника
  S.foe = foe; S.cond = foe.cond; S.rival = null;
  openBuilder({ t, first: true, hint: () => t.called(S.foe.name), done: (d, kind, nm) => start(d, kind, nm) });
}
function shareBox(title, text, url, msg) {
  $('sT').textContent = title; $('sP').textContent = text; $('copy').textContent = t.copy; $('link').value = url; $('send').hidden = !navigator.share;
  $('send').onclick = () => navigator.share({ text: msg, url }).catch(() => {}); $('dShare').showModal();
}

// ——— интерфейс ———
function setSpeed(v) { if (v) S.last = v; S.speed = v; ui(); }
const btn = (text, on, fn, aria) => { const b = document.createElement('button'); b.textContent = text; b.setAttribute('aria-pressed', !!on); if (aria) b.setAttribute('aria-label', aria); b.onclick = fn; return b; };
function group(el, list) { // не теряем фокус при перерисовке
  const i = [...el.children].indexOf(document.activeElement); el.replaceChildren(...list); if (i >= 0) el.children[i]?.focus();
}
function ui() {
  const D = S.duel, F = !!S.foe && !D; document.body.classList.toggle('duel', !!D);
  $('genWord').textContent = D ? t.m100 : S.race ? t.race : t.gen; $('gen').textContent = S.race || D ? '' : S.show.gen;
  group($('speeds'), [[0, '❚❚', t.pause], [1, '1×'], [4, '4×'], [16, '16×']].map(([v, x, a]) => btn(x, S.speed === v, () => setSpeed(v), a || `${t.speed} ${x}`)));
  group($('conds'), ['hills', 'ice', 'wind'].map((k) => btn(t[k], S.cond[k], () => toggle(k)))); for (const b of $('conds').children) b.disabled = F || !!D;
  $('next').textContent = t.next; $('next').hidden = !!S.race || !!D;
  $('skip').textContent = S.skip ? t.stop(S.skipAll - S.skip, S.skipAll) : t.skip(10); $('skip100').textContent = t.skip(100); $('skip100').hidden = !!S.skip; $('skip').disabled = $('skip100').disabled = !!S.race || !!D || (F && !left());
  $('share').textContent = F ? t.duReady(evo.log.length) : t.share; $('race').hidden = F;
  const ready = evo.champs.length >= 5; $('race').disabled = !ready; $('race').textContent = S.race ? t.back : ready ? t.race : t.raceSoon;
  $('rec').textContent = S.race || D || !S.best ? '' : `${t.record}: ${num(S.best.dist)} ${t.m}`;
  $('board').hidden = !S.race && !D; $('dist').parentElement.hidden = !!S.race;
  drawHist();
}
function toggle(k) {
  S.cond = { ...S.cond, [k]: !S.cond[k] }; S.best = null; S.tried = null; S.beat = false; S.mark = 0; S.marks.push(evo.log.length);
  evo.setCond(S.cond);
  if (S.rival) S.rivalDist = run(S.rival.design, S.rival.w, S.cond);
  if (S.race) startRace(); else { say('scond'); show(); }
}
function setLang(l) {
  lang = l; t = T[l]; store.set('solar.lang', l); document.documentElement.lang = l; document.title = t.title;
  for (const e of document.querySelectorAll('[data-t]')) e.textContent = t[e.dataset.t];
  $('speeds').setAttribute('aria-label', t.speed); $('conds').setAttribute('aria-label', t.track);
  for (const el of document.querySelectorAll('.langs')) group(el, Object.keys(T).map((k) => { const b = btn(T[k].lang, k === l, () => setLang(k)); b.lang = k; b.dataset.s = k.toUpperCase(); return b; }));
  const el = (tag, x) => { const e = document.createElement(tag); e.append(...[x].flat()); return e; };
  $('howText').replaceChildren(...t.howP.flatMap(([h, x]) => [...(h ? [el('h3', h)] : []), Array.isArray(x) ? el('ol', x.map((i) => el('li', i))) : el('p', x)]));
  say(...S.say); ui(); relabel(t);
}

const skip = (n) => { if (S.skip) { jump(); return; } if (S.foe) n = Math.min(n, left()); if (!n) return; S.skip = S.skipAll = n; S.reel = performance.now(); if (!S.speed) setSpeed(S.last); ui(); };
$('skip').onclick = () => skip(10); $('skip100').onclick = () => skip(100);
$('next').onclick = () => { if (!S.speed) setSpeed(S.last); show(); };
$('race').onclick = () => (S.race ? endRace() : startRace());
$('how').onclick = $('about').onclick = () => { $('dHow').showModal(); $('dHow').scrollTop = 0; };
for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => b.closest('dialog').close();
$('build').onclick = () => openBuilder({ t, done: (d, kind, nm) => start(d, kind, nm) });
$('share').onclick = () => {
  if (S.race) endRace();
  if (!S.foe) S.invite = true;
  if (!left()) toStart(); else { S.skip = 0; skip(left()); if (!S.foe) say('duTrain'); }
};
$('copy').onclick = async () => { const l = $('link'); try { await navigator.clipboard.writeText(l.value); } catch { l.select(); document.execCommand('copy'); } $('copy').textContent = t.copied; };
$('duSend').onclick = () => { const { a, b } = S.duel; shareBox(t.duSend, t.duSendText, link('r', { ...a, cond: S.cond }, { ...b, cond: S.cond }), t.duResMsg(S.duel.win ? t.duWin(S.duel.win.name || t.own) : t.duDraw)); };
$('duAgain').onclick = () => $('dDuel').close('again'); $('duRe').onclick = () => $('dDuel').close('re');
$('dDuel').onclose = () => {
  const { a, b, mine } = S.duel, how = $('dDuel').returnValue, c = S.cond;
  if (how === 'again') { startDuel({ ...a, cond: c }, b, mine); return; }
  history.replaceState(null, '', location.pathname); S.duel = null; S.foe = null; say(evo.log.length ? 'sback' : 's0'); show();
  if (how === 're') draw2({ ...(mine ? a : b), cond: c }); else if (!mine) openBuilder({ t, first: true, done: (d, kind, nm) => start(d, kind, nm) });
};
addEventListener('keydown', (e) => { if (e.code === 'Space' && !document.querySelector('dialog[open]') && !e.target.closest('button,input')) { e.preventDefault(); setSpeed(S.speed ? 0 : S.last); } });

// ——— рисование ———
const stage = $('stage'), g = stage.getContext('2d'), hc = $('hist'), bc = $('brain');
let W, H, dpr, floor;
function fit(c) { const r = c.getBoundingClientRect(), w = Math.round(r.width * dpr), h = Math.round(r.height * dpr); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } const x = c.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0); return [x, r.width, r.height]; }
function resize() { dpr = Math.min(2, devicePixelRatio || 1); [, W, H] = fit(stage); floor = $('deck').getBoundingClientRect().top - Math.max(22, H * .035); drawHist(); if (evo) render(0); }
new ResizeObserver(resize).observe($('deck')); addEventListener('resize', resize);

function drawHist() {
  if (!evo || !dpr) return;
  const [x, w, h] = fit(hc); x.clearRect(0, 0, w, h);
  const L = evo.log, n = Math.max(24, L.length), bw = w / n, top = Math.max(10, ...L);
  L.forEach((v, i) => { const k = Math.max(2, v / top * (h - 16)); const r = S.race && S.race.find((q) => q.gen === i + 1); x.fillStyle = r ? FAM[r.fam] : S.race ? '#7a5c96' : S.show?.gen === i + 1 ? '#fff' : SKY; x.fillRect(i * bw, h - k, Math.max(1, Math.min(bw - (bw > 4 ? 2 : 0), 26)), k); });
  x.fillStyle = '#6fe3ff'; for (const m of S.marks) x.fillRect(m * bw - 1, 0, 2, h);
  x.fillStyle = '#5a3f74'; x.fillRect(0, h - 1, w, 1);
  if (L.length) { const i = L.indexOf(Math.max(...L)); x.fillStyle = '#fff'; x.font = '600 12px Onest, sans-serif'; x.textBaseline = 'bottom'; x.textAlign = i * bw > w - 40 ? 'right' : 'left'; x.fillText(`${num(L[i])} ${t.m}`, i * bw, h - L[i] / top * (h - 16) - 1); }
}

function render(dt) {
  const s = Math.min(W / 5.2, floor / 3.5, 230) * (S.duel ? .75 : 1);
  let lead = S.show.w; const D = S.duel;
  if (D) { const [x, y] = [D.a.k, D.b.k]; lead = S.leader || x; if (lead.dead || (lead === x ? y : x).dist > lead.dist + .4) lead = lead === x ? y : x; if (lead.dead) lead = x.dist > y.dist ? x : y; S.leader = lead; }
  if (S.race) { // камера за тем, кто дальше всех из бегущих; меняем, только если новый заметно впереди
    const act = S.race.map((r) => r.w); lead = act.includes(S.leader) && !S.leader.dead ? S.leader : null;
    for (const w of act) if (!w.dead && (!lead || w.dist > lead.dist + .25)) lead = w;
    S.leader = lead ||= act.reduce((x, y) => (y.dist > x.dist ? y : x));
  }
  const want = Math.max(W / s * .12, lead.cx()) ; S.cam += (want - S.cam) * (1 - Math.exp(-dt * (4 + S.speed)));
  const view = { s, ox: W * .5 - S.cam * s, oy: floor };
  const flags = []; if (S.best && !S.race && !D) flags.push({ x: S.best.dist, c: '#fff' }); if (S.rival && !S.race && !D) flags.push({ x: S.rivalDist, c: FAM[FRIEND], t: S.rival.name || t.friend });
  scene(g, W, H, view, S.cam, S.cond, flags, S.time, t.m);
  const vis = (w) => { const x = view.ox + w.x[0] * s; return x > -200 && x < W + 200; };
  const tag = (w, text) => { g.font = `600 ${Math.max(12, s * .1)}px Onest, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'bottom'; g.fillStyle = INK; g.fillText(text, view.ox + w.x[0] * s, view.oy - (w.y[0] + .28) * s); };
  if (S.intro) return;
  if (D) {
    const fx = view.ox + 100 * s, fy = view.oy - ground(S.cond, 100) * s, q = s * .13; // финиш
    if (fx > -s && fx < W + s) { g.fillStyle = INK; g.fillRect(fx - 2, fy - 2.5 * s, 4, 2.5 * s); for (let i = 0; i < 7; i++) for (let j = 0; j < 3; j++) { g.fillStyle = (i + j) % 2 ? '#fff' : INK; g.fillRect(fx + i * q, fy - 2.5 * s + j * q, q + .5, q + .5); } }
    const two = [D.a, D.b], near = Math.abs(D.a.k.x[0] - D.b.k.x[0]) < 1.6;
    two.forEach((r, i) => { if (!vis(r.k)) return; creature(g, r.design, r.k.x, r.k.y, r.fam, view, { dead: r.k.dead, speed: r.k.vx[0] }); g.font = `600 ${Math.max(14, s * .12)}px Onest, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'bottom'; g.fillStyle = INK; g.fillText(label(r), view.ox + r.k.x[0] * s, view.oy - (ground(S.cond, r.k.x[0]) + 2.05 + (near && i ? .22 : 0)) * s); });
    $('board').replaceChildren(...[...two].sort((x, y) => y.k.dist - x.k.dist).map((r) => { const li = document.createElement('li'), i = document.createElement('i'); i.style.background = FAM[r.fam]; li.append(`${label(r)}: ${r.k.t100 ? `${num(r.k.t100, 2)} ${t.sec}` : `${num(r.k.dist)} ${t.m}`}`, i); return li; }));
    $('dist').textContent = `${num(D.over || Math.max(D.a.k.t, D.b.k.t))} ${t.sec}`;
    // полоска дистанции: видно обоих, даже если они далеко друг от друга
    const y0 = document.querySelector('header').getBoundingClientRect().bottom + 26, x0 = Math.max(28, W * .1), len = W - 2 * x0;
    g.strokeStyle = INK; g.lineWidth = 4; g.lineCap = 'round'; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0 + len, y0); g.stroke();
    for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) { g.fillStyle = (i + j) % 2 ? '#fff' : INK; g.fillRect(x0 + len + i * 5 - 7, y0 - 10 + j * 5, 5, 5); }
    for (const r of [...two].sort((x, y) => x.k.dist - y.k.dist)) { g.fillStyle = FAM[r.fam]; g.strokeStyle = INK; g.lineWidth = 2.5; g.beginPath(); g.arc(x0 + len * Math.max(0, Math.min(1, r.k.dist / 100)), y0, 9, 0, 7); g.fill(); g.stroke(); }
    if (D.count > -.7) { g.font = `700 ${Math.min(W * .3, 170)}px Unbounded, sans-serif`; if (D.count <= 0) g.font = `700 ${Math.min(W * .13, 110)}px Unbounded, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = INK; g.fillText(D.count > 0 ? Math.ceil(D.count) : t.duStart, W / 2, view.oy * .42); }
    if (bc.offsetWidth) { const [x, w, h] = fit(bc); brain(x, w, h, lead); }
    return;
  }
  if (S.race) {
    for (const r of S.race) if (vis(r.w)) creature(g, evo.design, r.w.x, r.w.y, r.fam, view, { dead: r.w.dead, speed: r.w.vx[0] });
    // подписи не налезают друг на друга
    const rows = []; for (const r of [...S.race].sort((a, b) => a.w.x[0] - b.w.x[0])) if (vis(r.w)) {
      g.font = `600 ${Math.max(12, s * .1)}px Onest, sans-serif`; const text = `${t.gen} ${r.gen}`, x = view.ox + r.w.x[0] * s, wd = g.measureText(text).width / 2 + 5; let k = 0; while (rows.some((q) => q.k === k && x - wd < q.r)) k++;
      rows.push({ k, r: x + wd }); g.textAlign = 'center'; g.textBaseline = 'bottom'; g.fillStyle = INK; g.fillText(text, x, view.oy - (Math.max(1.55, evo.design.n[0][1]) + .34) * s - k * Math.max(15, s * .13));
    }
    $('board').replaceChildren(...[...S.race].sort((a, b) => b.w.dist - a.w.dist).map((r) => { const li = document.createElement('li'), i = document.createElement('i'); i.style.background = FAM[r.fam]; li.append(`${t.gen} ${r.gen}: ${num(r.w.dist)} ${t.m}${t[r.w.dead] ? ', ' + t[r.w.dead] : ''}`, i); return li; }));
  } else {
    if (S.rivalWalker && vis(S.rivalWalker)) { const r = S.rivalWalker; creature(g, S.rival.design, r.x, r.y, FRIEND, view, { dead: r.dead, speed: r.vx[0] }); tag(r, S.rival.name || t.friend); }
    creature(g, evo.design, lead.x, lead.y, ME, view, { dead: lead.dead, speed: lead.vx[0], dots: true });
    if (lead.dead) { // почему забег закончился
      g.font = `600 ${Math.max(16, s * .15)}px Onest, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'bottom'; g.fillStyle = INK;
      g.fillText(t.end[lead.dead], view.ox + lead.cx() * s, view.oy - (ground(S.cond, lead.cx()) + 2.05) * s);
    }
    $('dist').textContent = `${num(lead.dist)} ${t.m}`;
  }
  if (bc.offsetWidth) { const [x, w, h] = fit(bc); brain(x, w, h, lead); }
}

let prev = 0;
function tick(now) {
  requestAnimationFrame(tick);
  const dt = Math.min(.05, (now - prev) / 1000 || 0); prev = now; advance(dt);
}
function duelStep(dt) {
  const D = S.duel; if (!S.speed || D.done) return;
  S.time += dt; if (D.count > -.7) D.count -= dt; if (D.count > 0) return;
  for (acc += dt * 60 * (D.over ? 1 : S.speed); acc >= 1; acc--) {
    const { a, b } = D; a.k.frame(); b.k.frame();
    if (!D.over && (a.k.t100 || b.k.t100 || (a.k.dead && b.k.dead))) { D.over = Math.max(a.k.t100 || 0, b.k.t100 || 0) || Math.max(a.k.t, b.k.t); $('say').textContent = verdict(D.mine); }
    if (D.over && (D.rest += 1 / 60) > 2.6) { acc = 0; D.done = true; result(); return; }
  }
}
function advance(dt) {
  if (document.querySelector('dialog[open]')) return;
  if (S.duel) { duelStep(dt); render(dt); return; }
  if (S.speed && !S.race && !(S.foe && !left())) { S.wait -= dt * S.speed; if (!busy && (S.skip || S.wait <= 0)) { S.wait = PACE; learn(); } }
  if (S.speed) {
    // конец забега идёт в обычном темпе при любой скорости, чтобы падение было видно
    const over = S.race ? S.race.every((r) => r.w.dead) : S.show.w.dead;
    S.time += dt; acc += dt * 60 * (over ? 1 : S.speed); const end = performance.now() + 14;
    while (acc >= 1) {
      acc--;
      if (S.race) { for (const r of S.race) r.w.frame(); if (!S.rest && S.race.every((r) => r.w.dead)) { S.rest = 1; acc = 0; say('swin', [...S.race].sort((a, b) => b.w.dist - a.w.dist)[0].gen); } }
      else {
        const was = S.show.w.dead; S.show.w.frame(); S.rivalWalker?.frame();
        if (!S.show.w.dead) remark(S.show.w.dist); else if (!was) acc = 0;
        else if ((S.rest += 1 / 60) > 2.2) { show(); acc = 0; break; }
      }
      if (performance.now() > end) { acc = 0; break; }
    }
  }
  render(dt);
}

addEventListener('hashchange', () => { if (/^#[wdr]=/.test(location.hash)) location.reload(); });
const hash = /^#([wdr])=([\w-]+)(?:\.([\w-]+))?/.exec(location.hash) || [], got = hash[2] && decode(hash[2]), got2 = hash[3] && decode(hash[3]);
if (hash[1] === 'd' && got) { S.foe = got; S.cond = got.cond; }
if (hash[1] === 'w') { S.rival = got; if (S.rival) { S.cond = S.rival.cond; S.rivalDist = run(S.rival.design, S.rival.w, S.cond); } }
document.documentElement.lang = lang;
start(PRESETS.biped, 'biped', null); const bad = !!hash[1] && (!got || (hash[1] === 'r' && !got2)); if (bad) S.say = ['badlink'];
setLang(lang); resize(); requestAnimationFrame(tick);
// сначала рисуем, потом смотрим
if (hash[1] === 'r' && !bad) startDuel(got, got2, false); // нам прислали итог: сразу смотрим забег
else {
S.intro = true; document.body.classList.add('intro'); render(0);
$('dBuild').addEventListener('close', () => { S.intro = false; document.body.classList.remove('intro'); }, { once: true });
openBuilder({ t, first: true, hint: () => (hash[1] ? $('say').textContent : ''), done: (d, kind, nm) => start(d, kind, nm) });
}
window.__walk = { S, get evo() { return evo; }, advance, learn, show, render, run, encode, decode, startRace, startDuel };
