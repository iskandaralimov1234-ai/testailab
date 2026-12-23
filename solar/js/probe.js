// Спуск зонда: расчёт превращается в показ на минуту с приборами. Модуль загружается только при первом запуске.
import * as THREE from 'three';
import { PROBES } from './probe-data.js';
import { descent } from './descent.js';
import { Sky, col } from './probe-sky.js';
import { createProbe, glow, Flow } from './probe-model.js';
import { TXT } from './lang/probe.js';
import { L, lang, nf } from './i18n.js';

const { clamp, lerp, smoothstep, damp } = THREE.MathUtils;
const C = (k) => k - 273.15, UP = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0);
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), c1 = new THREE.Color();
export const DONE = 'solar.probes';
export function doneList() { try { return JSON.parse(localStorage.getItem(DONE) || '[]').filter((x) => PROBES[x]); } catch { return []; } }

const say = (key, v) => (TXT[lang].ui[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => v[k]);
const deg = (k) => `${nf(Math.round(C(k)))} °C`.replace('-', '−');
const speed = (v) => (v >= 1000 ? say('kms', { n: nf(v / 1000, 1) }) : say('ms', { n: nf(v, v < 20 ? 1 : 0) }));
const height = (z) => (Math.abs(z) < 1 ? say('m', { n: nf(Math.round(z * 1000)) }) : say('km', { n: nf(z, Math.abs(z) < 20 ? 1 : 0) })).replace('-', '−');
const press = (p) => (p === 0 ? say('vacuum') : p < 1e-4 ? say('bar', { n: `${nf(p / 10 ** Math.floor(Math.log10(p)), 1)}·10${String(Math.floor(Math.log10(p))).replace(/./g, (c) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[c] ?? '⁻')}` }) : say('bar', { n: nf(p, p < 0.01 ? 5 : p < 1 ? 3 : 1) }));

// Показ: вход в атмосферу, спуск, последние метры. Где условия меняются быстро, там времени больше
function plan(path, d) {
  const n = path.length, s = new Float32Array(n), last = path[n - 1], solid = !!d.z;
  let a = path.findIndex((p) => p.step >= 0), b = n - 1; if (d.orbit) a = path.findIndex((p) => p.step === 1);
  if (solid) { const tail = d.orbit ? 7 : 6.5; while (b > a && last.t - path[b].t < tail) b--; }
  const first = d.orbit ? 0 : Math.max(0, path.findIndex((p) => p.load > 0.02) - 6);
  const free = path.findIndex((p) => p.step === 1), parts = [[first, a, d.orbit ? 15 : 14, 0.25, 0.25, 0.5], ...(d.balloon ? [[a, free, 13, 0.35, 0.65, 0], [free, b, 9, 0.5, 0.5, 0]] : [[a, b, d.orbit ? 9 : 31, 0.35, 0.65, 0]]), [b, n - 1, solid ? 6.5 : 0.01, 1, 0, 0]];
  let at = 0;
  for (const [i0, i1, len, kt, kz, kv] of parts) {
    if (i1 <= i0) continue;
    const A = path[i0], B = path[i1], w = new Float32Array(i1 - i0 + 1); let sum = 0, dv = 1e-9, dz = 1e-9;
    for (let i = i0 + 1; i <= i1; i++) { dv += Math.abs(path[i].v - path[i - 1].v); dz += Math.abs(path[i].z - path[i - 1].z); }
    for (let i = i0 + 1; i <= i1; i++) { sum += (kt * (path[i].t - path[i - 1].t)) / (B.t - A.t) + (kz * Math.abs(path[i].z - path[i - 1].z)) / dz + (kv * Math.abs(path[i].v - path[i - 1].v)) / dv; w[i - i0] = sum; }
    for (let i = i0; i <= i1; i++) s[i] = at + (w[i - i0] / sum) * len;
    at += len;
  }
  for (let i = 0; i < first; i++) s[i] = -1;
  return { s, total: at, first, a };
}

function events(path, d, s, a) {
  const out = [], add = (i, key, v = {}, mark) => i >= 0 && s[i] >= 0 && out.push({ s: s[i], z: path[i].z, key, v, mark });
  const max = (k, to = path.length) => { let m = 0; for (let i = 1; i < to; i++) if (path[i][k] > path[m][k]) m = i; return m; };
  if (d.orbit) { add(1, 'orbit', { v: speed(path[0].v) }, 'orbitM'); add(a, 'down', {}, 'downM'); } else {
    add(path.findIndex((p, i) => s[i] >= 0), 'entry', { v: speed(d.v0 * 1000) }, 'entryM');
    const m = max('load', a); add(m, d.balloon ? 'peakB' : 'peak', { g: nf(path[m].load), t: deg(path[max('shield', a)].shield) }, 'peakM');
    d.steps.forEach((q, i) => add(path.findIndex((p) => p.step === i), q.say ?? q.id, { z: height(q.at) }, `${q.say ?? q.id}M`));
  }
  for (const [lo, hi, name] of d.clouds ?? []) add(path.findIndex((p) => p.z <= hi && p.step >= 0), 'cloud', { n: say(name) }, name);
  if (d.id !== 'earth' && path.at(-1).P > 2) { const i = path.findIndex((p) => p.P >= 1); add(i, 'bar1', { t: deg(path[i].T) }, 'bar1M'); }
  const e = path.length - 1; add(e, d.end === 'land' ? 'land' : 'lost', { v: speed(path[e].v), p: press(path[e].P), t: deg(path[e].T) }, d.end === 'land' ? 'landM' : 'lostM');
  return out.sort((x, y) => x.s - y.s);
}

export class ProbeShow {
  constructor(id, { renderer, touch, calm, sound, canvas, name, done }) {
    Object.assign(this, { id, renderer, calm, sound, canvas, done, touch, name });
    const d = (this.d = PROBES[id]); d.id = id;
    this.path = descent(id); const p = plan(this.path, d); Object.assign(this, p); this.ev = events(this.path, d, this.s, this.a);
    this.now = this.last = 0; this.i = p.first; this.fast = 1; this.shake = 0; this.end = false; this.wait = 0; this.st = { ...this.path[p.first] };
    this.scene = new THREE.Scene(); this.camera = new THREE.PerspectiveCamera(50, 1, 0.3, 4e6); this.camera.layers.enableAll();
    this.sky = new Sky(d, touch); this.scene.add(this.sky.group);
    this.m = createProbe(id, d); this.m.pu.tNoise.value = this.sky.tex; this.m.root.traverse((o) => { o.renderOrder = o === this.m.plasma ? 6 : 2; }); this.m.root.rotation.order = 'XZY'; this.scene.add(this.m.root);
    this.sunL = new THREE.DirectionalLight('#fff', 2); this.sunL.position.copy(this.sky.sun).multiplyScalar(50); this.hemi = new THREE.HemisphereLight('#fff', '#888', 1); this.rim = new THREE.PointLight('#fff', 0, 30, 1.2);
    this.scene.add(this.sunL, this.hemi, this.rim);
    this.lines = new Flow(touch ? 120 : 220, 34, this.sky.tex); this.puffs = new Flow(touch ? 14 : 24, 58, this.sky.tex, true); this.scene.add(this.lines.mesh, this.puffs.mesh);
    this.cam = { az: 1.8, el: -0.02, dist: 7, y: 0.6, taz: 0, tel: 0, zoom: 1 }; if (d.look.ring) this.cam.az = 1.75;
    this.dom(); this.listen(); this.ready = this.warm(renderer);
  }

  async warm(renderer) {
    this.frame(0); const s = this.sky; for (const p of [s.back, s.front]) if (p) renderer.compile(p.sc, s.eye); for (const o of [this.m.chute, this.m.plasma, this.lines.mesh, this.puffs.mesh]) o.visible = true;
    renderer.initTexture(this.sky.tex);
    await Promise.race([renderer.compileAsync(this.scene, this.camera).catch(() => {}), new Promise((r) => setTimeout(r, 4000))]);
    this.frame(0);
  }

  // ---------- Приборы ----------
  dom() {
    const el = (this.el = document.createElement('section')); el.id = 'probe'; el.setAttribute('aria-label', say('title', { n: this.name }));
    el.innerHTML = `<div class="shade"></div><header><b></b><span class="pace"></span></header>
      <dl class="gauges">${['alt', 'spd', 'tmp', 'prs', 'wnd', 'load', 'shd'].map((k) => `<div class="g-${k}"><dt></dt><dd></dd></div>`).join('')}</dl>
      <aside><div class="air"><h3></h3></div><div class="way"><i></i></div></aside>
      <p class="talk" role="status"></p>
      <nav><button class="fast"></button><button class="skip"></button><button class="out"></button></nav>
      <article hidden><h2></h2><p class="sum"></p><dl></dl><p class="real"></p><p class="fine"></p><div class="acts"><button class="main again"></button><button class="plain out"></button></div></article>`;
    document.body.append(el); const $ = (q) => el.querySelector(q);
    this.g = Object.fromEntries(['alt', 'spd', 'tmp', 'prs', 'wnd', 'load', 'shd'].map((k) => [k, $(`.g-${k} dd`)]));
    $('.fast').onclick = () => { this.fast = this.fast === 1 ? 3 : 1; this.text(); }; $('.skip').onclick = () => this.skip();
    for (const b of el.querySelectorAll('.out')) b.onclick = () => this.done(); $('.again').onclick = () => this.restart();
    this.text();
  }
  text() {
    const $ = (q) => this.el.querySelector(q), d = this.d;
    $('header b').textContent = say('title', { n: this.name });
    for (const [k, t] of [['alt', d.p ? 'alt1' : 'alt'], ['spd', 'spd'], ['tmp', 'tmp'], ['prs', 'prs'], ['wnd', 'wnd'], ['load', 'load'], ['shd', d.balloon ? 'shdB' : 'shd']]) $(`.g-${k} dt`).textContent = say(t);
    $('.fast').textContent = say('fast'); $('.fast').setAttribute('aria-pressed', this.fast > 1); $('.skip').textContent = say('skip');
    for (const b of this.el.querySelectorAll('.out')) b.textContent = say('out'); $('.again').textContent = say('again');
    const big = Math.max(...d.gas.map((g) => g[1]));
    $('.air').innerHTML = `<h3>${say(d.air === 'none' ? 'traces' : 'air')}</h3>` + d.gas.map(([n, p]) => `<div><span>${n}</span><i style="--w:${big ? Math.max(1.5, p) : 0}%"></i><b>${p ? `${nf(p, 3, 0)} %` : ''}</b></div>`).join('');
    let y = -1; const way = $('.way'); way.innerHTML = '<i></i>';
    for (const e of this.ev) { const at = (e.s / this.total) * 100; if (at - y < 5.4) continue; y = at; const s = document.createElement('span'); s.style.top = `calc(22px + (100% - 44px) * ${at / 100})`; const w = say(e.mark); s.innerHTML = `<b>${w[0].toUpperCase() + w.slice(1)}</b><small>${height(d.p && e.key === 'bar1' ? 0 : e.z)}</small>`; way.append(s); }
  }

  listen() {
    const c = this.canvas, drag = new Map(); this.off = new AbortController(); const o = { signal: this.off.signal };
    c.addEventListener('pointerdown', (e) => drag.set(e.pointerId, [e.clientX, e.clientY]), o);
    c.addEventListener('pointermove', (e) => {
      const p = drag.get(e.pointerId); if (!p) return;
      if (drag.size === 1) { this.cam.taz += (e.clientX - p[0]) * 0.006; this.cam.tel = clamp(this.cam.tel + (e.clientY - p[1]) * 0.005, -1.2, 1.3); }
      else { const [a, b] = [...drag.values()], was = Math.hypot(a[0] - b[0], a[1] - b[1]); p[0] = e.clientX; p[1] = e.clientY; this.cam.zoom = clamp((this.cam.zoom * was) / Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1])), 0.5, 2.6); }
      p[0] = e.clientX; p[1] = e.clientY;
    }, o);
    for (const n of ['pointerup', 'pointercancel']) c.addEventListener(n, (e) => drag.delete(e.pointerId), o);
    c.addEventListener('wheel', (e) => { this.cam.zoom = clamp(this.cam.zoom * Math.exp(e.deltaY * 0.001), 0.5, 2.6); }, o);
    addEventListener('keydown', (e) => { if (e.code === 'Escape') this.done(); else if (e.code === 'Space' && document.activeElement?.tagName !== 'BUTTON') { e.preventDefault(); this.el.querySelector('.fast').click(); } }, o);
  }

  // ---------- Ход показа ----------
  restart() { this.now = 0; this.i = this.first; this.cam.az = this.d.look.ring ? 1.75 : 1.8; this.end = false; this.wait = 0; this.said = null; this.cam.taz = this.cam.tel = 0; this.el.querySelector('article').hidden = true; this.el.classList.remove('over', 'noise', 'lost'); this.m.fall = null; }
  skip() { if (!this.end) { this.now = this.total; this.wait = 9; } }
  step(dt) {
    if (!this.end) { this.now = Math.min(this.total, this.now + dt * this.fast); if (this.now >= this.total) { this.wait += dt * this.fast; if (this.wait > (this.d.end === 'land' ? 3.4 : 2.6)) this.finish(); } }
    this.frame(dt);
  }

  frame(dt) {
    const { path, s, d, m, st, cam, sky } = this;
    while (this.i < path.length - 2 && s[this.i + 1] <= this.now) this.i++;
    while (this.i > this.first && s[this.i] > this.now) this.i--;
    const a = path[this.i], b = path[this.i + 1], k = clamp((this.now - s[this.i]) / Math.max(1e-6, s[this.i + 1] - s[this.i]), 0, 1), was = st.step;
    for (const q in a) st[q] = q === 'P' || q === 'rho' ? (a[q] > 0 ? a[q] * (b[q] / a[q]) ** k : 0) : lerp(a[q], b[q], k);
    st.step = a.step; const landed = this.now >= this.total && d.end === 'land', pace = (b.t - a.t) / Math.max(1e-6, s[this.i + 1] - s[this.i]);
    const flying = !d.orbit && st.step < 0, id = d.steps?.[st.step]?.id, chuted = id === 'chute' || id === 'drogue', time = (this.time = (this.time || 0) + dt);
    if (st.step !== was && was !== undefined && dt) { this.since = 0; if (!landed) this.bang(id); } this.since = (this.since ?? 9) + dt;

    // Положение зонда: на входе нос смотрит по скорости, потом зонд висит под парашютом
    const dive = Math.asin(clamp(st.down / Math.max(st.v, 0.01), 0, 1)), swing = landed ? 0 : Math.min(1, Math.abs(st.z) * 5) * (chuted ? 0.09 : 0.025) * (1 + st.wind / 300);
    v1.set(Math.cos(dive), -Math.sin(dive), -0.26 * Math.cos(dive)).normalize(); this.dir = v1.clone();
    q1.setFromUnitVectors(DOWN, v1);
    m.pod.quaternion.slerp(flying ? q1 : q1.identity(), flying ? 1 : 1 - Math.exp(-dt * 2.5));
    m.root.rotation.set(flying ? 0 : Math.sin(time * 1.1) * swing, flying || landed ? m.root.rotation.y : m.root.rotation.y + dt * 0.12, flying ? 0 : Math.cos(time * 0.83) * swing);
    if (d.orbit && !landed) { const side = Math.sqrt(Math.max(0, 1 - Math.sin(dive) ** 2)) * (st.step ? 0 : 1); m.root.rotation.set(0, 0.5, damp(m.root.rotation.z, 1.25 * side * smoothstep(st.v, 0, 500), 2, dt)); }
    const open = !flying && !m.keep, off = open ? clamp(this.since + (this.i > this.a + 20 ? 9 : 0), 0, 9) : 0;
    const ball = m.balloon, held = ball && st.step < 1; // шар: пока зонд не отцепился, камера смотрит на весь шар
    m.lander.visible = !flying && !m.keep || !!d.orbit || !!ball; m.pod.visible = m.hasPod && (flying || m.keep || (ball ? held || this.since < 7 && !landed && st.z > 0.02 : off < 5));
    if (ball) {
      const go = held ? 0 : this.since; m.pod.position.set(go * go * 2.2, go * 2 + go * go * 1.6, -go * go * 1.4); m.lander.quaternion.copy(held ? m.pod.quaternion : q2.identity());
      ball.film.hot.value = flying ? smoothstep(st.shield, 420, 760) * 0.9 : 0; ball.film.sun.value.copy(sky.sun);
      const aim = held ? v2.set(0, ball.up, 0).applyQuaternion(m.pod.quaternion) : v2.set(0, 0, 0); this.aim ??= aim.clone(); this.aim.lerp(aim, dt ? 1 - Math.exp(-dt * 1.6) : 1);
    }
    m.shield.position.y = open ? -(off ** 2) * 3.2 : 0; m.shield.rotation.x = open ? off * 0.5 : 0; m.cap.position.y = open ? off ** 2 * 5 : 0;
    m.lander.position.y = 0;

    // Парашют наполняется, а отцепленный улетает вверх
    const want = chuted ? 1 : 0; m.fill = dt ? damp(m.fill ?? 0, want, chuted ? 2.2 : 9, dt) : want; const gone = !chuted && !flying && was !== undefined ? this.since : 0;
    m.chute.visible = !flying && !landed && (chuted || gone < 1.6) && !d.orbit && !ball; const r = chuted ? 0.12 + 0.88 * m.fill : 1, small = id === 'drogue' ? 0.45 : 1; m.chute.scale.set(r * small, (chuted ? 0.6 + 0.4 * m.fill : 1) * (0.5 + small / 2), r * small); m.chute.position.y = chuted ? (m.keep ? -0.6 : 0) : gone * 26 + gone * gone * 20;

    // Жар
    const hot = flying ? smoothstep(st.heat, 0, 1) * Math.min(1, st.heat / Math.max(...(this.hs ??= [Math.max(...path.map((p) => p.heat))]))) : 0, kHot = hot ** 0.45;
    m.plasma.visible = kHot > 0.02; m.pu.k.value = kHot * (d.look.hot ?? 1) * 1.15 * (0.9 + Math.random() * 0.2); m.pu.t.value += dt;
    glow(flying ? st.shield : Math.max(st.T, st.shield - this.since * 900), m.shieldM.emissive); m.shieldM.emissiveIntensity = 0.85;
    this.rim.color.copy(m.pu.c.value); this.rim.intensity = kHot * 26; this.rim.position.copy(v1).multiplyScalar(1.6).add(UP);
    if (m.engine) { const on = (id === 'engine' || d.orbit) && !landed ? 1 : 0; m.eng = damp(m.eng ?? 0, on, 6, dt || 1); m.engine.visible = m.eng > 0.02; m.engine.material.uniforms.k.value = m.eng * (0.85 + Math.random() * 0.3); m.engine.scale.set(1, 0.85 + Math.random() * 0.3, 1); if (sky.gu) sky.gu.uGlow.value = m.eng * Math.max(0, 1 - st.z * 120) * 0.8; }

    // Камера: сама медленно облетает зонд, человек может повернуть её
    const near = 1 - smoothstep(st.z, 0, 0.25), solid = !!d.z, wantD = (held ? 128 : flying ? 6.4 : chuted ? 17 : 6) * (this.camera.aspect < 0.8 ? 1.5 : 1), wantY = flying ? 0.7 : chuted ? 4.7 : 1;
    let wantE = flying ? 0.16 : chuted ? 0.1 : 0.16; if (solid) wantE = lerp(wantE, 0.13, near); if (d.look.ring && !flying) wantE = -0.02;
    const ease = dt ? 1 - Math.exp(-dt * 1.3) : 1; cam.dist += (lerp(wantD, 6.4 * (this.camera.aspect < 0.8 ? 1.35 : 1), solid ? near : 0) - cam.dist) * ease; cam.y += (lerp(wantY, 1.05, solid ? near : 0) - cam.y) * ease; cam.el += (wantE - cam.el) * ease; if (!flying && !d.look.ring) cam.turn = damp(cam.turn ?? 0, 0.8, 0.5, dt || 1); if (flying) cam.turn = 0; if (!this.calm) cam.az += dt * 0.018;
    const az = cam.az + (cam.turn || 0) + cam.taz, el = clamp(cam.el + cam.tel, -1.4, 1.45), D = cam.dist * cam.zoom;
    this.camera.position.set(Math.cos(az) * Math.cos(el) * D, Math.sin(el) * D + cam.y, Math.sin(az) * Math.cos(el) * D);
    if (this.aim) this.camera.position.add(this.aim);
    if (solid) this.camera.position.y = Math.max(this.camera.position.y, 0.5 - st.z * 1000 + (st.z < 0.3 ? sky.height(this.camera.position.x, this.camera.position.z) : 0));
    this.shake = damp(this.shake, flying ? Math.min(1, st.load / 90) * 0.1 + kHot * 0.02 : 0, 5, dt || 1);
    if (!this.calm) this.camera.position.add(v2.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(this.shake));
    v2.set(0, cam.y, 0); if (this.aim) v2.add(this.aim); this.camera.lookAt(v2); this.camera.updateMatrixWorld();

    sky.update(st, this.camera, dt, path.at(-1).x - st.x);
    const f = sky.k, high = d.look.tau[1] ? smoothstep(d.look.tau[1] * Math.exp(-st.z / d.look.H), 0, 0.35) : 0;
    this.sunL.color.copy(sky.sunCol); const under = d.look.deck?.[0][2] > 0.85 && st.z < 66 ? 0.35 : 1; this.sunL.intensity = 1.15 * f.light ** 1.5 * under;
    this.hemi.color.copy(f.zen).lerp(c1.set('#ffffff'), 0.35); this.hemi.groundColor.copy(f.hor).lerp(c1.set('#ffffff'), 0.15); this.hemi.intensity = (0.35 + 1.5 * high) * (0.45 + 0.55 * f.light);

    // Частицы
    const run = landed ? 0 : clamp(st.v, 0, 1e5), rate = run > 400 ? 95 : 6 + 60 * smoothstep(Math.log10(run + 1), 0.4, 2.6) * (st.z < 0.4 && solid ? st.z * 2.5 : 1);
    v2.copy(v1).multiplyScalar(-rate); if (!flying) v2.set(st.wind * -0.03, rate, 0);
    const lu = this.lines.u, pu = this.puffs.u, inCloud = clamp(f.fog * 1.2, 0, 1) * (d.clouds.length ? 1 : 0);
    if (flying) { lu.c.value.copy(m.pu.c.value).multiplyScalar(1 + kHot * 2); lu.a.value = kHot * 0.8 + 0.12 * smoothstep(st.load, 0.02, 1); lu.len.value = 5; lu.wid.value = 0.03; }
    else { lu.c.value.set(d.look.rain ?? (d.p0 ? '#ffffff' : '#000')).multiplyScalar(0.5 + 0.5 * f.light); lu.a.value = d.orbit || landed ? 0 : (d.look.rain ? 0.12 + 0.35 * Math.min(1, f.fog * 6) : 0.14); lu.len.value = 0.12 + rate * 0.012; lu.wid.value = 0.02; if (id === 'engine' && st.z < 0.03) { lu.a.value = 0; } }
    if (ball) { const k = held ? 9 : 1; lu.box.value = 34 * k; lu.len.value *= k; lu.wid.value *= k; if (!flying) lu.a.value *= 0.35; }
    const dust = m.eng > 0.3 && st.z < 0.025 && d.id === 'mars' ? 1 : 0;
    pu.a.value = damp(pu.a.value, flying ? 0 : dust ? 0.5 : inCloud * 0.75, 2, dt || 1); pu.c.value.copy(f.hor).multiplyScalar(1.02); pu.len.value = 13; this.lines.move(v2, dt); this.puffs.move(v2, dt * 0.8);

    sky.draw(this.renderer); this.hud(st, pace, landed, dt); this.sound?.air?.(landed ? 0.012 * (d.p0 ? 1 : 0) : flying ? 0.02 + 0.16 * kHot : d.orbit ? 0.03 : 0.035 + 0.05 * Math.min(1, (st.rho * st.v * st.v) / 400), flying ? 500 + kHot * 900 : 320 + Math.min(700, st.wind * 3));
  }

  hud(st, pace, landed, dt) {
    const g = this.g, el = this.el; this.tick = (this.tick ?? 1) + dt;
    if (this.tick > 0.08 || !dt) {
      this.tick = 0; g.alt.textContent = height(st.z); g.spd.textContent = speed(landed ? 0 : st.v); g.tmp.textContent = deg(st.T); g.prs.textContent = press(st.P); g.wnd.textContent = this.d.orbit ? say('none') : say('ms', { n: nf(st.wind) });
      g.load.textContent = `${nf(landed ? this.d.g / 9.80665 : st.load, st.load < 10 ? 1 : 0)} g`; g.shd.parentNode.hidden = this.d.orbit || st.step >= 0; g.shd.textContent = deg(st.shield);
      el.querySelector('.pace').textContent = landed || this.end ? '' : pace * this.fast < 1.5 ? say('live') : say('pace', { n: nf(Math.round(pace * this.fast)) });
      el.querySelector('.way i').style.top = `calc(22px + (100% - 44px) * ${this.now / this.total})`;
    }
    // Подпись держится не меньше двух с половиной секунд, важная вытесняет обычную
    let e = null; for (const x of this.ev) if (x.s <= this.now + 0.05) e = x;
    this.kept = (this.kept ?? 9) + dt * this.fast;
    if (e && e !== this.said && (this.kept > 2.5 || e.s >= this.total - 0.1 || !this.said)) { this.said = e; this.kept = 0; const p = el.querySelector('.talk'); p.textContent = say(e.key, e.v); p.classList.remove('new'); void p.offsetWidth; p.classList.add('new'); }
    if (this.d.end === 'crush') el.classList.toggle('noise', this.now > this.total - 4 && !this.end); if (this.wait > 0.6 && this.d.end === 'crush') el.classList.add('lost');
  }

  bang(id) { this.shake = 0.35; if (this.sound?.live && id) { this.sound.tone(196, 0.12, 0.005, 0.7); this.sound.tone(294, 0.06, 0.02, 1.2); } }

  finish() {
    this.end = true; const { path, el, d } = this, $ = (q) => el.querySelector(q), T = TXT[lang].planets[this.id], last = path.at(-1), top = (k) => path.reduce((m, p) => Math.max(m, p[k]), 0);
    const list = new Set(doneList()); list.add(this.id); try { localStorage.setItem(DONE, JSON.stringify([...list])); } catch { /* не страшно */ }
    el.classList.add('over'); $('.talk').textContent = ''; $('article h2').textContent = say(d.end === 'land' ? 'endLand' : 'endLost'); $('.sum').textContent = T[0]; $('.real').textContent = T[1];
    const rows = [['rTime', say('min', { n: nf((last.t - path[0].t) / 60) })], ['rLoad', `${nf(top('load'), top('load') < 10 ? 1 : 0)} g`]];
    if (!d.orbit) rows.push([d.balloon ? 'rHeatB' : 'rHeat', deg(top('shield'))]); rows.push(['tmp', deg(last.T)], ['prs', press(last.P)]); if (!d.orbit) rows.push(['rWind', say('ms', { n: nf(Math.max(...path.filter((p) => p.step >= 0).map((p) => p.wind))) })], ['rDrift', say('km', { n: nf(last.drift) })]);
    $('article dl').innerHTML = rows.map(([k, v]) => `<div><dt>${say(k)}</dt><dd>${v}</dd></div>`).join('');
    $('.fine').textContent = `${say(d.known === 2 ? 'known2' : 'known1')} ${say('drawn')} ${say('count', { a: list.size, b: Object.keys(PROBES).length })}`;
    $('article').hidden = false; $('article').scrollTop = 0; if (this.sound?.live) this.sound.discover(); if (!this.touch) $('.again').focus({ preventScroll: true });
  }

  resize(a) { this.camera.aspect = a; this.camera.fov = a < 0.8 ? 58 : 48; this.camera.updateProjectionMatrix(); }
  close() { this.off.abort(); this.el.remove(); this.sky.dispose(); this.scene.traverse((o) => { o.geometry?.dispose(); o.material?.dispose?.(); }); this.sound?.air?.(0, 260); }
}
