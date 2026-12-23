import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RATES, EVENTS } from './data.js';
import { AU_KM, daysFromMs } from './astro.js';
import { World } from './world.js';
import { Moons, shrink } from './moons.js';
import { Catalog } from './catalog.js';
import { createShip } from './ship.js';
import { Sound } from './audio.js';
import { facts, poster, dateText } from './birthday.js';
import { L, LANGS, lang, t, nf, firstLang, loadLang, saveLang, translatePage, dateWords, factLabel, factValue } from './i18n.js';
import { Fleet } from './craft.js';
import { Race, RACE_DATE } from './race.js';
import { Quiz } from './quiz.js';
import { Coach } from './coach.js';
import { School } from './school.js';
import { voice } from './voice.js';
import { moonName } from './lang/moons.js';
import { MISSIONS, RANKS, Missions } from './missions.js';

const PROBE_IDS = new Set(['mercury', 'venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'pluto']);
const sent = () => { try { return new Set(JSON.parse(localStorage.getItem('solar.probes') || '[]')); } catch { return new Set(); } };

const $ = (id) => document.getElementById(id);
const { clamp, smoothstep, lerp } = THREE.MathUtils;
const touch = matchMedia('(pointer: coarse)').matches;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
await loadLang(firstLang());
translatePage();

const T_MIN = Date.UTC(1800, 0, 1), T_MAX = Date.UTC(2100, 0, 1);

// ---------- Рендер ----------
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: false, powerPreference: 'high-performance' });
} catch (e) {
  $('loadText').textContent = t('webgl');
  throw e;
}
renderer.toneMapping = THREE.ACESFilmicToneMapping;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, 1, 0.02, 40000);
scene.add(camera);
// Стартовая чёткость: не больше 2,3 млн пикселей, чтобы встроенная графика справлялась
// Телефон начинает с меньшей чёткости и помнит ту, что подошла в прошлый раз
const SHARP = 'solar.sharp', kept = touch ? +localStorage.getItem(SHARP) || 0 : 0;
let dpr = Math.min(devicePixelRatio, touch ? 1.5 : 2, Math.max(1, Math.sqrt((touch ? 1e6 : 2.3e6) / (innerWidth * innerHeight))));
const TOP = dpr;
if (kept) dpr = Math.min(dpr, Math.max(1, kept));
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: touch ? 2 : 4, resolveDepthBuffer: false }));
const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.42, 0.7, 1.0);
// Свечение размыто, ему хватает половины чёткости. А складывает его с картинкой последний проход:
// отдельное сложение заставляло видеокарту сглаживать весь кадр второй раз
{
  const size = bloom.setSize.bind(bloom); bloom.setSize = (w, h) => size(w / 2, h / 2);
  const quad = bloom._fsQuad, draw = quad.render.bind(quad); quad.render = (r) => { if (quad.material !== bloom.blendMaterial) draw(r); };
}
const view = new RenderPass(scene, camera);
composer.addPass(view);
// Крупный план: спутник в несколько километров и уменьшенный рядом с ним корабль рисуются отдельно,
// иначе одной глубины не хватит и на камень в двух шагах, и на Солнце за ним
class CloseUp extends RenderPass {
  constructor() { super(scene, camera); this.clear = false; this.clearDepth = true; this.enabled = false; this.near = 0.02; }
  render(...args) {
    const { near, far } = camera, mask = camera.layers.mask;
    camera.layers.set(1); camera.near = this.near; camera.far = 60; camera.updateProjectionMatrix();
    super.render(...args);
    camera.layers.mask = mask; camera.near = near; camera.far = far; camera.updateProjectionMatrix();
  }
}
const closeUp = new CloseUp();
composer.addPass(closeUp);
composer.addPass(bloom);
const output = new OutputPass();
output.uniforms.glow = { value: 1 };
output.uniforms.tGlow = { value: bloom.renderTargetsHorizontal[0].texture };
{
  const f = output.material.fragmentShader, line = 'gl_FragColor = texture2D( tDiffuse, vUv );';
  output.material.fragmentShader = f.replace('uniform sampler2D tDiffuse;', 'uniform sampler2D tDiffuse, tGlow; uniform float glow;').replace(line, `${line} if ( glow > 0. ) gl_FragColor.rgb += texture2D( tGlow, vUv ).rgb;`);
}
composer.addPass(output);

const probe = { show: null, busy: false }; // спуск зонда, пока он идёт
let W = 1, H = 1;
function resize() {
  W = innerWidth; H = innerHeight;
  renderer.setPixelRatio(dpr); renderer.setSize(W, H, false);
  composer.setPixelRatio(dpr); composer.setSize(W, H);
  camera.aspect = W / H;
  camera.updateProjectionMatrix();
  probe.show?.resize(W / H);
}
addEventListener('resize', resize);

// ---------- Состояние ----------
const world = new World(scene);
const fleet = new Fleet(scene, world);
const moons = new Moons(scene, world);
const main = [...world.bodies, ...fleet.list]; // тела и аппараты с подписью и строкой в списке
const all = [...main, ...moons.list]; // и ещё несколько сотен маленьких спутников
const near = (b) => !b.craft || b.active;
const ship = createShip();
scene.add(ship.group);
camera.add(ship.streaks);
const fill = new THREE.PointLight('#cfdcff', 0.5, 2.5, 1); // мягкая подсветка корабля со стороны камеры
fill.position.set(0.3, 0.5, 0); fill.layers.enable(1); camera.add(fill);
const sound = new Sound();

const S = {
  mode: 'intro', // intro | fly | map
  ms: Date.now(), rate: 1, lastRate: 1, snap: true,
  pos: new THREE.Vector3(), q: new THREE.Quaternion(), vel: 0, yaw: 0, pitch: 0, roll: 0, bank: 0, boost: 0,
  auto: null, focus: 'earth', scan: null, scanT: 0, k: 1, // k — во сколько раз сейчас уменьшен корабль
  map: { yaw: 0.6, pitch: 0.12, dist: 4.4, tDist: 4.4, tYaw: 0.6, tPitch: 0.12, at: new THREE.Vector3(), blend: 1, from: new THREE.Vector3() },
};
let found;
try { found = new Set(JSON.parse(localStorage.getItem('solar.found') || '[]').filter((id) => world.byId[id])); } catch { found = new Set(); }

const missions = new Missions((m, promoted) => {
  sound.discover(); refreshMissions();
  toast(t('missionDone', { m: L.missions[m.id][0] }), promoted ? t('newRank', { r: L.ranks[missions.rank] }) : t('doneOf', { a: missions.done.size, b: MISSIONS.length }), 7000);
});

const keys = new Set();
const pointer = { x: 0, y: 0, active: false };
const stick = { x: 0, y: 0 };
const hold = { go: false, boost: false, back: false };

// ---------- Интерфейс ----------
const labels = {}, rows = {};
const crafts = document.createElement('p'); crafts.className = 'group';
for (const b of main) {
  const l = document.createElement('button');
  l.className = 'label'; l.tabIndex = -1; l.style.setProperty('--c', b.color);
  l.innerHTML = '<i></i><span></span>';
  l.onclick = () => choose(b.id);
  $('labels').append(l);
  labels[b.id] = { el: l };

  const r = document.createElement('button');
  r.className = b.parent ? 'row moon' : 'row'; r.style.setProperty('--c', b.color);
  r.innerHTML = '<i></i><span></span><em></em>';
  r.onclick = () => { if (innerWidth < 760) document.body.classList.remove('list-open'); choose(b.id); };
  if (b === fleet.list[0]) $('list').append(crafts);
  if (b.craft) r.className = 'row moon';
  $('list').append(r);
  rows[b.id] = r;
}
// После каждой планеты со спутниками — строка, которая открывает их полный список
for (const f of moons.fams) {
  const r = document.createElement('button'), last = [...world.bodies].reverse().find((b) => b.id === f.id || b.parent === f.id);
  r.className = 'row moon more'; r.onclick = () => { document.body.classList.remove('list-open'); catalog.open(f.id); };
  rows[last.id].after(r); f.row = r;
}
// Подписи маленьких спутников: их сотни, а видно не больше четырнадцати, поэтому подписи переиспользуются
const tags = Array.from({ length: 14 }, () => {
  const l = document.createElement('button');
  l.className = 'label'; l.tabIndex = -1; l.innerHTML = '<i></i><span></span>'; l.onclick = () => { if (l.moon) choose(l.moon.id); };
  $('labels').append(l); return l;
});
$('time').max = RATES.length - 1; $('time').min = -(RATES.length - 1);
for (const [code, name] of Object.entries(LANGS)) {
  const b = document.createElement('button'); b.textContent = name; b.lang = code; b.dataset.lang = code; b.onclick = () => useLang(code);
  $('langs').append(b); $('langSel').append(new Option(name, code));
}
$('langSel').onchange = (e) => useLang(e.target.value);

// Все тексты, которых нет в разметке. Вызывается при старте и при смене языка.
let timeF;
function retext() {
  translatePage();
  timeF = new Intl.DateTimeFormat(L.locale, { hour: '2-digit', minute: '2-digit' });
  for (const b of moons.list) { b.name = moonName(b.en, lang); b.type = L.moonOf[b.parent]; b.text = L.moons[b.id] ?? L.moonText(b); }
  for (const f of moons.fams) f.row.textContent = `${t('moonsH')}: ${f.ids.length}`;
  for (const l of tags) l.moon = null;
  catalog.show();
  for (const b of main) {
    [b.name, b.type, b.text] = (b.craft ? L.craft : L.bodies)[b.id];
    labels[b.id].el.querySelector('span').textContent = rows[b.id].querySelector('span').textContent = b.name;
    rows[b.id].querySelector('em').setAttribute('aria-label', t('studied'));
  }
  for (const b of document.querySelectorAll('#langs button')) b.setAttribute('aria-pressed', b.dataset.lang === lang);
  $('langSel').value = lang;
  $('events').replaceChildren(new Option(t('jump'), ''), ...L.events.map(([name], i) => new Option(name, i)));
  $('keys').innerHTML = (touch ? L.fingers : L.keys).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
  $('pImg').alt = t('posterAlt'); $('loadText').textContent = t('loading');
  $('mode').textContent = t(S.mode === 'fly' ? 'map' : 'fly');
  showSound(); setRate(S.rate); refreshList(); refreshMissions(); coach.show(); school.show(); showShared();
  if (!$('card').hidden) showCard(S.focus);
}
async function useLang(code) { voice.stop(); await saveLang(code); retext(); }

const studied = () => world.bodies.filter((b) => found.has(b.id)).length;
function refreshList() {
  for (const b of main) {
    rows[b.id].classList.toggle('found', found.has(b.id));
    rows[b.id].classList.toggle('on', S.focus === b.id);
    rows[b.id].querySelector('em').textContent = found.has(b.id) ? '✓' : '';
  }
  catalog.show();
  $('count').textContent = t('of', { a: studied(), b: world.bodies.length });
  crafts.textContent = `${t('crafts')}: ${t('of', { a: fleet.list.filter((c) => found.has(c.id)).length, b: fleet.list.length })}`;
  $('bar').style.width = `${(studied() / world.bodies.length) * 100}%`;
}

function refreshMissions() {
  const r = missions.rank, up = RANKS[r + 1], n = missions.next && L.missions[missions.next.id];
  ship.paint(RANKS[r].trim); ship.equip(quiz.parts);
  $('rank').textContent = L.ranks[r];
  $('mName').textContent = n ? n[0] : t('allDone');
  $('mText').textContent = n ? (touch && n[2]) || n[1] : '';
  $('mRank').textContent = `${t('rankNow', { r: L.ranks[r] })} ${up ? t('rankLeft', { u: L.ranks[r + 1], n: up.need - missions.done.size }) : t('rankTop')}`;
  $('mList').innerHTML = MISSIONS.map((m) => `<li class="${missions.done.has(m.id) ? 'done' : ''}"><i aria-hidden="true">${missions.done.has(m.id) ? '✓' : ''}</i><div><b>${L.missions[m.id][0]}</b><p>${(touch && L.missions[m.id][2]) || L.missions[m.id][1]}</p></div></li>`).join('');
}

function distText(au) {
  const km = au * AU_KM;
  return km >= 1e9 ? t('bkm', { n: nf(km / 1e9, 2) }) : t('mkm', { n: nf(km / 1e6, 1) });
}
function lightText(au) {
  const s = (au * AU_KM) / 299792.458;
  return s < 3600 ? t('ms', { a: Math.floor(s / 60), b: Math.floor(s % 60) }) : t('hm', { a: Math.floor(s / 3600), b: Math.floor((s % 3600) / 60) });
}

function showCard(id) {
  const b = world.byId[id];
  if ($('card').dataset.id !== id) document.body.classList.remove('card-open'); // на телефоне карточка нового тела свёрнута в кнопку
  $('card').dataset.id = id; $('cShort').textContent = b.name;
  $('card').style.setProperty('--c', b.color);
  $('cType').textContent = b.type; $('cName').textContent = b.name; $('cText').textContent = b.text;
  $('cFacts').innerHTML = (b.craft ? L.craft[id][3] : b.facts.map((f) => [factLabel(f), factValue(f)])).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
  $('cQuiz').hidden = !!b.craft || b.small || !found.has(id);
  const fam = moons.fams.find((f) => f.id === (b.small ? b.parent : id));
  $('cProbe').hidden = !PROBE_IDS.has(id); $('cProbe').textContent = t('probeCard') + (sent().has(id) ? ' ✓' : '');
  $('cMoons').hidden = !fam; if (fam) $('cMoons').textContent = t('moonsOf', { n: fam.ids.length });
  if (voice.talking && S.said !== id) voice.stop();
  $('card').hidden = false;
  liveCard();
}
function liveCard() {
  const b = world.byId[S.focus], e = world.byId.earth;
  if ($('card').hidden) return;
  const rs = Math.hypot(...b.au), re = Math.hypot(b.au[0] - e.au[0], b.au[1] - e.au[1], b.au[2] - e.au[2]);
  const out = [];
  if (b.id !== 'sun') out.push([t('nowSun'), distText(rs)], [t('light'), lightText(rs)]);
  if (b.id !== 'earth' && b.id !== 'moon' && b.id !== 'iss') out.push([t('nowEarth'), distText(re)]);
  $('cLive').innerHTML = out.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
}

let toastTimer;
function toast(title, text, ms = 5200) {
  $('toast').innerHTML = '<b></b><span></span>';
  $('toast').firstChild.textContent = title; $('toast').lastChild.textContent = text;
  $('toast').classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('show'), ms);
}

// ---------- Время ----------
function setRate(i) {
  if (race.on && i) return; // во время гонки планеты стоят
  const n = RATES.length - 1;
  S.rate = clamp(i, -n, n);
  if (S.rate) S.lastRate = S.rate;
  $('time').value = S.rate;
  $('rate').textContent = S.rate < 0 ? t('backward', { r: L.rates[-S.rate].toLowerCase() }) : L.rates[S.rate];
  $('time').setAttribute('aria-valuetext', $('rate').textContent);
  $('play').setAttribute('aria-label', t(S.rate ? 'pause' : 'run'));
  $('play').classList.toggle('paused', !S.rate);
}
$('time').oninput = (e) => setRate(+e.target.value);
$('play').onclick = () => { setRate(S.rate ? 0 : S.lastRate); sound.click(); };
$('slower').onclick = () => { setRate(S.rate - 1); sound.click(); };
$('faster').onclick = () => { setRate(S.rate + 1); sound.click(); };
$('events').onchange = (e) => {
  const i = e.target.value, ev = i !== '' && EVENTS[+i], [name, note] = ev ? L.events[+i] : [];
  e.target.selectedIndex = 0; e.target.blur();
  if (!ev) return;
  S.ms = ev.t ?? Date.now(); S.snap = true;
  setRate(ev.body === 'halley' ? 5 : 1);
  if (note) toast(name, note, 7000);
  if (ev.body) { stepWorld(0); choose(ev.body); }
};

// ---------- Режимы ----------
function setMode(m) {
  S.mode = m;
  document.body.dataset.mode = m;
  $('mode').textContent = t(m === 'fly' ? 'map' : 'fly');
  ship.group.visible = m === 'fly';
  camera.clearViewOffset();
  keys.clear(); pointer.active = false; hold.go = hold.boost = hold.back = false;
}
function choose(id) {
  const b = world.byId[id];
  sound.click();
  if (race.on) return; // в гонке автопилота нет
  if (b.craft && Math.max(S.ms, 0) < b.since) { S.ms = Date.now(); S.snap = true; setRate(1); stepWorld(0); toast(t('notYetT', { n: b.name }), t('notYetP'), 6000); }
  if (b.craft && b.parent && Math.abs(S.rate) > 1) setRate(1); // рядом с аппаратом время идёт как обычно
  if (b.craft && b.parent) awaitDay(b);
  if (b.small) { moons.wake(b); calmDown(b); }
  world.want(b.craft || b.small ? b.parent : id); moons.whole = null;
  S.focus = id;
  if (S.mode === 'fly') flyTo(id); else lookAt(id);
  showCard(id); refreshList();
}
// Маленькие спутники обегают планету за часы: рядом с ними время замедляется, чтобы не кружилась голова
function calmDown(b) {
  let i = Math.abs(S.rate);
  while (i > 1 && ((RATES[i].s / 86400) * Math.PI * 2) / Math.abs(b.orbit.period) > 0.12) i--;
  if (i !== Math.abs(S.rate)) setRate(i * Math.sign(S.rate));
}
// Откуда смотреть на спутник: с освещённой стороны и так, чтобы за ним была видна планета
function moonSide(b, out) {
  out.copy(b.pos).normalize().multiplyScalar(-1); // к Солнцу
  const away = v3.copy(b.rel).normalize(), w = 0.5 + 1.2 * smoothstep(away.dot(out), -0.8, 0);
  return out.addScaledVector(away, w).addScaledVector(UP, 0.16).normalize();
}
// Аппарат на ночной стороне почти не виден: переводим время до ближайшего дня
function awaitDay(b) {
  const lit = () => -v1.copy(b.pos).normalize().dot(b.out), step = b.place ? 1800e3 : 180e3;
  if (lit() > 0.3) return;
  for (let i = 0; i < 60 && lit() < 0.45; i++) { S.ms += step; S.snap = true; stepWorld(0); }
  if (b.place) toast(t('dayT'), t('dayP'), 6000);
}
const nearTurn = (from, to) => from + ((((to - from) % (Math.PI * 2)) + Math.PI * 3) % (Math.PI * 2)) - Math.PI; // кратчайший поворот
function lookAt(id) {
  const b = world.byId[id], m = S.map;
  m.from.copy(m.at); m.blend = 0;
  m.tDist = b.R * (b.view ? b.view * 1.05 : 3.9);
  if (b.craft) { m.tDist = b.R * 5; m.tYaw = Math.atan2(b.out.x, b.out.z) + 0.35; m.tPitch = clamp(Math.asin(b.out.y) + 0.2, -1.4, 1.4); m.tYaw = nearTurn(m.yaw, m.tYaw); return; }
  if (b.small) { moonSide(b, v1); m.tDist = b.R * 4.6; m.tPitch = clamp(Math.asin(v1.y), -1.4, 1.4); m.tYaw = nearTurn(m.yaw, Math.atan2(v1.x, v1.z)); return; }
  // Камера встаёт с освещённой стороны
  if (id !== 'sun') m.tYaw = Math.atan2(-b.pos.x, -b.pos.z) + 0.75;
  m.tYaw = nearTurn(m.yaw, m.tYaw);
  m.tPitch = 0.22;
}
function overview() {
  S.focus = 'sun'; $('card').hidden = true; refreshList();
  const m = S.map; m.from.copy(m.at); m.blend = 0; m.tDist = 3400 * Math.max(1, 1.25 / camera.aspect); m.tPitch = 0.62;
}
// Вся семья планеты: отъезжаем так, чтобы в кадр вошли орбиты дальних спутников
function showFamily(id) {
  if (S.mode === 'fly') toggleMode();
  const f = moons.fams.find((x) => x.id === id), m = S.map;
  S.focus = moons.whole = id; world.want(id); lookAt(id); showCard(id); refreshList();
  m.tDist = f.reach * 2.5 * Math.max(1, 0.85 / camera.aspect); m.tPitch = 0.5;
}
function toggleMode() {
  stopRace();
  sound.click();
  if (S.mode === 'fly') {
    S.auto = null;
    const m = S.map, f = world.byId[S.focus];
    const v = camera.position.clone().sub(f.pos);
    m.at.copy(f.pos); m.dist = v.length(); m.yaw = m.tYaw = Math.atan2(v.x, v.z); m.pitch = m.tPitch = Math.asin(clamp(v.y / m.dist, -1, 1));
    setMode('map'); overview();
  } else { // взлетаем оттуда, где сейчас камера
    S.pos.copy(camera.position).clampLength(0, LIMIT); S.q.copy(camera.quaternion); S.vel = 0;
    moons.whole = null; setMode('fly'); flyTo(S.focus);
  }
}

// Точка прибытия: рядом с телом, с освещённой стороны
const UP = new THREE.Vector3(0, 1, 0), LIMIT = 13600; // дальше «Вояджеров» лететь некуда
function arrival(b, out) {
  const k = b.R * (b.view || 3.3) + 0.5 * shrink(b);
  if (b.small) return moonSide(b, out).multiplyScalar(k).add(b.pos);
  if (b.craft) return out.copy(b.out).multiplyScalar(0.32).add(b.pos).addScaledVector(UP, 0.05);
  if (b.id === 'sun') return out.copy(S.auto?.from ?? S.pos).setY(0).normalize().multiplyScalar(b.R * 3.2).setY(60);
  out.copy(b.pos).negate().normalize().applyAxisAngle(UP, b.comet ? 1.45 : 0.85);
  out.y += 0.28;
  return out.normalize().multiplyScalar(k).add(b.pos);
}
function flyTo(id) {
  const b = world.byId[id], to = arrival(b, new THREE.Vector3()), d = to.distanceTo(S.pos);
  if (Math.abs(S.rate) > 5) setRate(5 * Math.sign(S.rate));
  // Дуга в обход Солнца, если прямая проходит слишком близко
  const ab = to.clone().sub(S.pos), t = clamp(-S.pos.dot(ab) / Math.max(ab.lengthSq(), 1e-6), 0, 1);
  const miss = S.pos.clone().addScaledVector(ab, t).length();
  S.auto = { id, from: S.pos.clone(), q0: S.q.clone(), t: 0, T: clamp(2.6 + Math.sqrt(d) * 0.12, 2.6, 12), lift: id === 'sun' ? 0 : Math.max(0, 480 - miss) * 2, dist: d, last: S.pos.clone(), k: shrink(b) };
  if (S.auto.k < 1) S.auto.T += 1.6 - Math.log10(S.auto.k) * 0.7; // к камню в несколько километров подлетаем дольше
}

// ---------- Ввод ----------
const block = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);
addEventListener('keydown', (e) => {
  if (S.mode === 'intro' || S.mode === 'probe' || document.querySelector('dialog[open]') || e.ctrlKey || e.metaKey || e.altKey) return;
  const el = document.activeElement;
  const inField = el && /INPUT|SELECT/.test(el.tagName);
  if (inField && /^(Arrow|Space|Enter)/.test(e.code)) return;
  if (e.code === 'Space' && el?.tagName === 'BUTTON' && el.matches(':focus-visible')) return;
  if (block.has(e.code)) e.preventDefault();
  if (!e.repeat) {
    if (e.code === 'Space') $('play').click();
    if (e.code === 'Comma') setRate(S.rate - 1);
    if (e.code === 'Period') setRate(S.rate + 1);
    if (e.code === 'KeyM') toggleMode();
    if (e.code === 'KeyH') document.body.classList.toggle('clean');
    if (e.code === 'KeyN') $('sound').click();
    if (e.code === 'Escape') { document.body.classList.remove('clean'); $('card').hidden = true; }
  }
  keys.add(e.code);
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => { keys.clear(); pointer.active = false; });

const canvas = $('view');
const drag = new Map();
let pinch = 0, moved = 0;
canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  document.activeElement?.blur?.();
  drag.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY }); moved = drag.size > 1 ? 99 : 0; pinch = 0; stick.x = stick.y = 0; hold.go = hold.boost = hold.back = false;
});
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'mouse') { pointer.x = e.clientX; pointer.y = e.clientY; pointer.active = true; }
  const p = drag.get(e.pointerId);
  if (!p) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y;
  p.x = e.clientX; p.y = e.clientY; moved += Math.abs(dx) + Math.abs(dy);
  if (S.mode === 'fly') {
    if (drag.size === 2) return glide();
    if (e.pointerType !== 'mouse') { stick.x = clamp((p.x - p.x0) / 90, -1, 1); stick.y = clamp((p.y - p.y0) / 90, -1, 1); }
    return;
  }
  if (S.mode !== 'map') return;
  if (drag.size === 2) {
    const [a, b] = [...drag.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
    if (pinch) zoom(pinch / d);
    pinch = d;
  } else { S.map.tYaw -= dx * 0.005; S.map.tPitch = clamp(S.map.tPitch + dy * 0.005, -1.5, 1.5); }
});
// Полёт на телефоне: раздвинуть два пальца — вперёд, ещё шире — форсаж, свести — назад. Сдвиг обоих пальцев поворачивает
function glide() {
  const [a, b] = [...drag.values()], gap = Math.hypot(a.x - b.x, a.y - b.y), x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
  if (!pinch) { pinch = gap; drag.mid = [x, y]; }
  const d = gap - pinch, wide = Math.min(W, H); moved = 99;
  hold.go = d > wide * 0.07; hold.boost = d > wide * 0.42; hold.back = d < -wide * 0.07;
  const turn = (u) => Math.sign(u) * clamp((Math.abs(u) - 14) / 110, 0, 1);
  stick.x = turn(x - drag.mid[0]); stick.y = turn(y - drag.mid[1]);
}
const release = (e) => {
  if (!drag.delete(e.pointerId)) return;
  stick.x = stick.y = 0; pinch = 0; hold.go = hold.boost = hold.back = false;
  for (const p of drag.values()) { p.x0 = p.x; p.y0 = p.y; }
  if (e.type === 'pointerup' && moved < 6 && S.mode !== 'intro' && S.mode !== 'probe') pick(e.clientX, e.clientY);
};
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);
canvas.addEventListener('pointerleave', () => { pointer.active = false; });
canvas.addEventListener('wheel', (e) => { e.preventDefault(); if (S.mode === 'map') zoom(Math.exp(clamp(e.deltaY, -240, 240) * 0.0012)); }, { passive: false });
function zoom(k) { S.map.tDist = clamp(S.map.tDist * k, world.byId[S.focus].R * (world.byId[S.focus].small ? 2 : 1.35), 15000); }

function pick(x, y) {
  let best = null, bd = 1e9;
  for (const b of main) {
    if (!b.scr || b.scr.z < 0 || !near(b) || (b.craft && !labels[b.id].shown)) continue;
    const d = Math.hypot(b.scr.x - x, b.scr.y - y);
    if (d < Math.max(16, b.scr.r) && b.scr.z < bd) { bd = b.scr.z; best = b; }
  }
  best = moons.close?.scr?.r > 9 ? tiny(x, y, 9) ?? best : best ?? tiny(x, y, touch ? 24 : 16);
  if (best) choose(best.id);
}

$('mode').onclick = toggleMode;
$('all').onclick = () => { if (S.mode === 'fly') toggleMode(); else overview(); };
const showSound = () => { $('sound').setAttribute('aria-pressed', sound.on); $('sound').textContent = t(sound.on ? 'soundOn' : 'soundOff'); };
$('sound').onclick = () => { if (!sound.toggle()) voice.stop(); showSound(); };
$('helpBtn').onclick = () => openDialog('help');
$('coachAgain').onclick = () => { $('help').close(); if (S.mode !== 'fly') toggleMode(); found.delete('moon'); saveFound(); refreshList(); coach.start(); };
$('cMoons').onclick = () => { const b = world.byId[S.focus]; catalog.open(b.small ? b.parent : b.id); };
$('cClose').onclick = () => {
  voice.stop();
  if (getComputedStyle($('cClose')).getPropertyValue('--fold')) document.body.classList.remove('card-open'); else $('card').hidden = true;
};
$('cOpen').onclick = () => { document.body.classList.add('card-open'); $('card').scrollTop = 0; };
$('listBtn').onclick = () => document.body.classList.toggle('list-open');
$('reset').onclick = () => { found.clear(); saveFound(); missions.reset(); quiz.reset(); refreshList(); refreshMissions(); $('help').close(); toast(t('resetT'), t('resetP')); };

function begin(mode) {
  sound.start();
  $('intro').classList.add('gone');
  setTimeout(() => { $('intro').hidden = true; }, 900);
  const e = world.byId.earth;
  if (mode === 'fly') {
    S.pos.copy(camera.position);
    S.q.copy(camera.quaternion);
    setMode('fly'); S.focus = 'earth';
    flyTo('earth');
    if (Coach.fresh && !studied()) coach.start(); else toast(t('atEarth'), t(touch ? 'hintTouch' : 'hintMouse'), 8000);
  } else { S.map.at.copy(e.pos); setMode('map'); overview(); }
  refreshList();
}
$('goFly').onclick = () => begin('fly');
$('goMap').onclick = () => begin('map');

// ---------- День рождения ----------
function openDialog(id) { keys.clear(); pointer.active = false; document.body.classList.remove('list-open'); if (!$(id).open) $(id).showModal(); $(id).scrollTop = 0; }
$('missionsBtn').onclick = () => openDialog('missions');
{ const n = new Date(); $('bDate').max = `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`; }
const askBirth = () => { sound.start(); openDialog('birth'); };
$('goBirth').onclick = askBirth; $('birthBtn').onclick = askBirth;
let card = null;
$('birthForm').onsubmit = async (e) => {
  e.preventDefault();
  const [y, m, d] = $('bDate').value.split('-').map(Number), ms = Date.UTC(y, m - 1, d, 12), name = $('bName').value.trim();
  $('birth').close(); stopRace(); school.stop();
  if (S.mode === 'intro') begin('map'); else if (S.mode === 'fly') toggleMode(); else overview();
  S.ms = ms; S.snap = true; setRate(0); stepWorld(0);
  toast(t('drawing'), t('drawingP'), 20000);
  await world.pictures();
  const canvas = await poster(world, ms, name), blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
  $('toast').classList.remove('show');
  if (card) URL.revokeObjectURL(card.url);
  card = { url: URL.createObjectURL(blob), file: new File([blob], `nebo-${$('bDate').value}.png`, { type: 'image/png' }) };
  $('pImg').src = card.url;
  $('pTitle').textContent = name ? t('namedSky', { n: name }) : t('yourSky');
  $('pDate').textContent = dateText(ms);
  $('pFacts').innerHTML = facts(world.byId, ms).list.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
  $('pSave').href = card.url; $('pSave').download = card.file.name;
  $('pShare').hidden = !navigator.canShare?.({ files: [card.file] });
  openDialog('poster');
  missions.complete('birth');
};
$('pShare').onclick = () => navigator.share({ files: [card.file], title: t('mySky') }).catch(() => {});
$('pLook').onclick = () => $('poster').close();
$('pAgain').onclick = () => { $('poster').close(); openDialog('birth'); };

// ---------- Голос, викторина, ссылка ----------
function saveFound() { localStorage.setItem('solar.found', JSON.stringify([...found])); }
// auto: рассказ после изучения; молчит, если звук выключен или голоса нет
function tell(b, auto) {
  if (auto && !sound.on) return;
  S.said = b.id; speak(`${b.name}. ${b.text}`, $('cSay'), auto, b.id);
}
function speak(text, btn, auto, id) {
  const label = (on) => { btn.textContent = t(on ? 'stop' : 'listen'); btn.classList.toggle('talking', on); };
  if (voice.say(text, () => label(false), id)) label(true);
  else if (!auto) toast(t('noVoiceT'), t('noVoiceP'), 7000);
}
$('cSay').onclick = () => { if (voice.talking) voice.stop(); else tell(world.byId[S.focus]); };
const quiz = new Quiz((part) => { sound.discover(); if (part) ship.equip(quiz.parts); });
$('cQuiz').onclick = () => { voice.stop(); quiz.start(S.focus); openDialog('quiz'); };

// Ссылка хранит дату, цель и ракурс: #t=…&at=…&v=поворот,наклон,дальность
const r3 = (x) => +x.toFixed(3);
function momentLink() {
  const b = world.byId[S.focus]; let { yaw, pitch, dist } = S.map;
  if (S.mode === 'fly') { v1.subVectors(camera.position, b.pos); dist = v1.length(); yaw = Math.atan2(v1.x, v1.z); pitch = Math.asin(clamp(v1.y / dist, -1, 1)); }
  const dir = lang === 'ru' ? './' : `./${lang}/`; // у каждого языка своя карточка ссылки
  return new URL(`${dir}#t=${new Date(S.ms).toISOString().slice(0, 16)}&at=${b.id}&v=${r3(yaw)},${r3(pitch)},${r3(dist / b.R)}`, location.origin + location.pathname.replace(/[^/]*$/, '')).href;
}
$('cLink').onclick = async () => {
  const url = momentLink(), b = world.byId[S.focus];
  if (touch && navigator.share) { try { await navigator.share({ title: `${b.name}, ${dateWords(S.ms)}`, url }); } catch { /* передумали */ } return; }
  try { await navigator.clipboard.writeText(url); toast(t('linkT'), t('linkP')); } catch { history.replaceState(null, '', url.replace(/.*#/, '#')); toast(t('linkFail'), t('linkP')); }
};
function readMoment() {
  const p = new URLSearchParams(location.hash.slice(1)), ms = Date.parse(`${p.get('t')}Z`), b = world.byId[p.get('at')];
  if (!b || !(ms >= T_MIN && ms <= T_MAX) || (b.craft && ms < b.since)) return null;
  const v = (p.get('v') || '').split(',').map(Number);
  return { ms, id: b.id, v: v.length === 3 && v.every(Number.isFinite) ? v : null };
}
let moment = null;
function showShared() {
  $('goShared').hidden = !moment; $('goFly').className = moment ? 'plain' : 'main';
  if (moment) $('goShared').textContent = t('goShared', { b: world.byId[moment.id].name, d: dateWords(moment.ms, { short: true }) });
}
function openMoment() {
  const { id, v } = moment, b = world.byId[id], m = S.map;
  begin('map'); S.focus = id; world.want(b.craft || b.small ? b.parent : id); lookAt(id);
  if (v) { m.yaw = m.tYaw = v[0]; m.pitch = m.tPitch = clamp(v[1], -1.5, 1.5); m.dist = m.tDist = clamp(v[2] * b.R, b.R * 1.35, 15000); m.from.copy(b.pos); m.blend = 1; }
  setRate(1); showCard(id); refreshList(); moment = null;
}
$('goShared').onclick = openMoment;

// ---------- Зонд ----------
// Сам спуск загружается отдельно, когда его впервые попросили: на запуск игры он не влияет
async function launch(id) {
  if (probe.busy || race.on || !PROBE_IDS.has(id)) return;
  probe.busy = true; const b = world.byId[id], mode = S.mode;
  sound.start(); voice.stop(); if (coach.on) coach.stop(); school.stop(); S.auto = null; S.vel = 0;
  document.body.classList.add('probing'); keys.clear(); pointer.active = false; S.mode = 'probe'; probe.mode = mode;
  // Зонд уходит от корабля к планете, пока готовится спуск
  const from = mode === 'fly' ? ship.group.position.clone() : camera.position.clone().addScaledVector(v1.set(0.3, -0.35, -1).applyQuaternion(camera.quaternion).normalize(), camera.position.distanceTo(b.pos) * 0.12);
  dot.scale.setScalar(camera.position.distanceTo(from) * 0.012); dot.visible = true; probe.shot = { t: 0, from, b };
  sound.click();
  try {
    const [mod] = await Promise.all([import('./probe.js'), new Promise((r) => setTimeout(r, calm ? 300 : 1500))]);
    $('fade').classList.add('on'); await new Promise((r) => setTimeout(r, 420));
    const show = new mod.ProbeShow(id, { renderer, touch, calm, sound, canvas, name: b.name, done: recall });
    show.resize(W / H); await show.ready;
    probe.sharp = { dpr, settled }; acc = -1.5; frames = weak = 0; trial = null; settled = false;
    probe.show = show; view.scene = show.scene; view.camera = show.camera; closeUp.enabled = false; $('labels').hidden = true;
  } catch (e) { console.error(e); recall(); toast(t('probeFail'), t('probeFailP')); }
  dot.visible = false; probe.shot = null; probe.busy = false;
  requestAnimationFrame(() => $('fade').classList.remove('on'));
}
function recall() {
  if (probe.show) { probe.show.close(); trial = null; frames = weak = 0; acc = -1.5; settled = probe.sharp.settled; if (dpr !== probe.sharp.dpr) { dpr = probe.sharp.dpr; probe.show = null; resize(); } }
  probe.show = null; view.scene = scene; view.camera = camera; $('labels').hidden = false;
  document.body.classList.remove('probing'); S.mode = probe.mode; S.camSnap = true; keys.clear(); pointer.active = false;
  if (!$('card').hidden) showCard(S.focus);
}
const dot = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 3, 1.8) }));
dot.visible = false; scene.add(dot);
$('cProbe').onclick = () => launch(S.focus);
$('probeBtn').onclick = () => launch($('probeBtn').dataset.id);
// Кнопка у планеты: видна, когда корабль рядом и никуда не летит
function offerProbe() {
  let id = '';
  if (S.mode === 'fly' && !S.auto && !race.on && !school.on) { const b = world.byId[S.focus], p = PROBE_IDS.has(S.focus) ? b : null; if (p && S.pos.distanceTo(p.pos) < zoneOf(p) * 1.5) id = p.id; }
  const el = $('probeBtn'), key = id + lang; if (el.dataset.key === key) return;
  el.dataset.key = key; el.dataset.id = id; el.hidden = !id; if (id) el.textContent = t('probe', { n: world.byId[id].name });
}

// ---------- Все спутники ----------
const catalog = new Catalog({ moons, world, found, open: openDialog, choose, family: showFamily });

// ---------- Гонка ----------
const race = new Race(scene, world);
const secs = (x) => t('raceSec', { n: nf(x, 2) });
function raceBox(end) {
  $('rHead').textContent = !end ? t('raceH') : race.record ? t('raceNew') : t('raceDone');
  $('rText').textContent = end ? t('raceTime', { t: secs(race.t) }) : t('raceP', { n: 14 });
  $('rBest').textContent = race.best ? t('raceBest', { t: secs(race.best) }) : t('raceNone');
  $('rGo').textContent = t(end ? 'raceAgain' : 'raceGo'); $('rClose').textContent = t(end ? 'done' : 'cancel');
  openDialog('raceBox');
}
// Гонка пока выключена: кнопки raceBtn в разметке нет, трассу нужно построить заново под настоящие размеры тел
if ($('raceBtn')) $('raceBtn').onclick = () => raceBox(false);
$('rGo').onclick = () => {
  $('raceBox').close(); coach.stop(); school.stop(); voice.stop();
  if (S.mode !== 'fly') toggleMode();
  $('card').hidden = $('scan').hidden = true; $('toast').classList.remove('show');
  const f = world.byId[S.focus];
  before ??= { ms: S.ms, id: S.focus, at: S.pos.clone().sub(f.pos), q: S.q.clone() };
  S.ms = RACE_DATE; S.snap = true; setRate(0); stepWorld(0);
  race.begin(); S.auto = null; S.vel = S.yaw = S.pitch = S.roll = 0; pointer.active = false;
  S.pos.copy(race.start); m1.lookAt(S.pos, race.rings[0].position, UP); S.q.setFromRotationMatrix(m1); S.camSnap = true;
  document.body.classList.add('racing'); $('race').hidden = false;
  count();
};
function count() { $('countdown').hidden = false; $('countdown').textContent = Math.ceil(race.wait); sound.click(); }
function stopRace() { if (!race.on) return; race.stop(); endRace(); }
let before = null; // дата и место корабля до гонки: после неё возвращаемся туда же
function endRace() {
  document.body.classList.remove('racing'); $('race').hidden = $('countdown').hidden = true;
  S.ms = before.ms; S.snap = true; S.focus = before.id; stepWorld(0);
  S.pos.copy(world.byId[before.id].pos).add(before.at); S.q.copy(before.q); S.vel = 0; S.camSnap = true;
  before = null; setRate(1); refreshList();
}
$('raceQuit').onclick = stopRace;
function stepRace(dt) {
  if (race.wait > 0) { S.pos.copy(race.start); S.vel = 0; }
  const what = race.step(dt, S.pos);
  if (what === 'count') count();
  if (what === 'go') { $('countdown').textContent = t('raceStart'); sound.discover(); setTimeout(() => { $('countdown').hidden = true; }, 700); }
  if (what === 'ring') sound.ring(race.i);
  if (what === 'finish') { sound.discover(); endRace(); raceBox(true); return; }
  $('raceTime').textContent = secs(race.t); $('raceRing').textContent = t('raceRing', { a: Math.min(race.i + 1, 14), b: 14 });
}
// Стрелка на следующее кольцо: рядом с ним или у края экрана
function placeAim() {
  const m = race.target; $('aim').hidden = !m; if (!m) return;
  v1.copy(m.position).applyMatrix4(camera.matrixWorldInverse); v2.copy(m.position).project(camera);
  let x = (v2.x * 0.5 + 0.5) * W, y = (-v2.y * 0.5 + 0.5) * H; const pad = 46, inside = v1.z < 0 && x > pad && x < W - pad && y > pad + 40 && y < H - pad;
  if (!inside) {
    const l = Math.hypot(v1.x, v1.y) || 1, dx = v1.x / l, dy = -v1.y / l, k = Math.min((W / 2 - pad) / Math.max(1e-3, Math.abs(dx)), (H / 2 - pad - 50) / Math.max(1e-3, Math.abs(dy)));
    x = W / 2 + dx * k; y = H / 2 + dy * k; $('aim').style.setProperty('--a', `${Math.atan2(dy, dx)}rad`);
  }
  $('aim').classList.toggle('in', inside); $('aim').style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
  $('aim').lastChild.textContent = nf(S.pos.distanceTo(m.position), 1);
}

// ---------- Обучение и школа ----------
const coach = new Coach(touch, rows);
const school = new School({
  open: openDialog, tex: (id) => world.pics[id === 'earth' ? 'earth-day' : id], say: speak,
  goto(stop) {
    stopRace(); coach.stop();
    if (S.mode === 'intro') begin('map'); else if (S.mode === 'fly') toggleMode();
    S.ms = stop.date ?? (school.i > 0 && S.ms < Date.UTC(2050, 0, 1) ? S.ms : Date.now()); S.snap = true; stepWorld(0);
    if (stop.all) { overview(); S.map.tDist = 2500 * Math.max(1, 1.25 / camera.aspect); } else { S.focus = stop.body; world.want(stop.body); lookAt(stop.body); }
    if (stop.body === 'earth') S.map.tYaw += 0.75; // видно и день, и ночь
    setRate(stop.rate); refreshList();
  },
  end(done) { if (done) toast(t('lessonEndT'), t('lessonEndP'), 9000); setRate(1); if (S.ms > Date.UTC(2050, 0, 1)) { S.ms = Date.now(); S.snap = true; } showCard(S.focus); },
});
const askSchool = () => { world.pictures(); sound.start(); openDialog('school'); };
$('schoolBtn').onclick = askSchool; $('goSchool').onclick = askSchool;

// ---------- Кадр ----------
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), q1 = new THREE.Quaternion(), m1 = new THREE.Matrix4(), eul = new THREE.Euler();
const FWD = new THREE.Vector3(0, 0, -1);

function stepWorld(dt) {
  const r = Math.sign(S.rate) * RATES[Math.abs(S.rate)].s;
  let ms = S.ms + r * dt * 1000;
  if (ms < T_MIN || ms > T_MAX) { ms = clamp(ms, T_MIN, T_MAX); setRate(0); missions.complete('edge'); toast(t('edgeT'), t('edgeP')); }
  S.ms = ms;
  world.update(daysFromMs(ms), r / 86400, dt, S.snap);
  fleet.update(ms, daysFromMs(ms), r / 86400, dt, S.snap);
  moons.update(daysFromMs(ms), r / 86400, dt, S.snap, world.byId[S.focus]);
  const jumped = S.snap; S.snap = false;
  return jumped;
}

// Тело, рядом с которым мы находимся. range(b) — радиус окрестности.
// Важнее выбранная цель, затем самое маленькое тело: иначе Юпитер всегда заслонит Ио.
function nearby(range, skipFound) {
  let best = null;
  for (const b of all) {
    if (!near(b) || S.pos.distanceTo(b.pos) > range(b) || (skipFound && found.has(b.id))) continue;
    if (b.id === S.focus) return b;
    if (!best || b.R < best.R) best = b;
  }
  return best;
}
const zoneOf = (b) => (b.craft ? 0.75 : b.id === 'sun' ? 0 : b.small ? b.R * 4 + 2 * shrink(b) : Math.max(b.R * 4 + 2, b.R * ((b.view || 0) + 2) + 1));

function stepFly(dt, jumped) {
  // Рядом с телом корабль движется вместе с ним
  if (!S.auto) {
    // delta уже применена к телам, поэтому окрестность считаем по прежнему положению
    for (const b of all) b.pos.sub(b.delta);
    const lock = nearby(zoneOf) || nearby((b) => zoneOf(b) * 2.4);
    const w = lock ? 1 - smoothstep(S.pos.distanceTo(lock.pos), zoneOf(lock), zoneOf(lock) * 2.4) : 0;
    for (const b of all) b.pos.add(b.delta);
    if (lock) S.pos.addScaledVector(lock.delta, jumped && w > 0 ? 1 : w);
  }

  const on = (...c) => c.some((k) => keys.has(k));
  const held3 = race.on && race.wait > 0; // отсчёт перед стартом
  const go = !held3 && (on('KeyW') || hold.go), back = on('KeyS') || hold.back, boost = on('ShiftLeft', 'ShiftRight') || hold.boost;
  let yaw = 0, pitch = 0, roll = 0;
  if (on('KeyA', 'ArrowLeft')) yaw += 1;
  if (on('KeyD', 'ArrowRight')) yaw -= 1;
  if (on('ArrowUp')) pitch += 1;
  if (on('ArrowDown')) pitch -= 1;
  if (on('KeyQ')) roll += 1;
  if (on('KeyE')) roll -= 1;
  const manual = go || back || yaw || pitch || roll || stick.x || stick.y;
  if (S.auto && manual && S.auto.t > 0.25) S.auto = null;

  let power = 0, warp = 0;
  if (S.auto) {
    const a = S.auto, b = world.byId[a.id];
    a.t += dt;
    const t = clamp(a.t / a.T, 0, 1), u = a.k < 1 ? Math.min(1, t / 0.8) : t, e = u * u * u * (u * (u * 6 - 15) + 10);
    arrival(b, v1);
    if (a.k < 1) { // последний отрезок до маленького спутника: расстояние тает по экспоненте, а не рывком
      const near = v2.subVectors(v1, b.pos).length(); v1.copy(b.pos).add(v2.setLength(near * (1.4 / near) ** (1 - smoothstep(t, 0.55, 0.97))));
    }
    a.last.copy(S.pos);
    S.pos.lerpVectors(a.from, v1, e);
    S.pos.y += Math.sin(Math.PI * e) * a.lift;
    v2.subVectors(S.pos, a.last);
    if (a.t < dt * 2 || v2.lengthSq() < 1e-8) v2.subVectors(v1, a.from);
    const turn = smoothstep(t, 0.52, 0.94);
    v2.normalize(); v3.subVectors(b.pos, S.pos); if (b.craft) v3.addScaledVector(v1.set(0, 1, 0).applyQuaternion(S.q), -0.12); v3.normalize(); // аппарат виден над кораблём
    v2.lerp(v3, turn);
    if (v2.lengthSq() > 1e-6) { m1.lookAt(v3.set(0, 0, 0), v2, UP); q1.setFromRotationMatrix(m1); S.q.slerp(q1, 1 - Math.exp(-dt * lerp(2.2, 7, t))); }
    const speed = Math.sin(Math.PI * t);
    power = 0.35 + speed * 0.65; warp = clamp((a.dist - 60) / 500, 0, 1) * speed * speed;
    S.vel = 0; S.yaw = S.pitch = S.roll = 0;
    if (t >= 1) { S.auto = null; }
  } else {
    if (pointer.active && !touch) {
      const k = Math.min(W, H) * 0.42, x = (pointer.x - W / 2) / k, y = (pointer.y - H / 2) / k;
      const f = (u) => { const s = Math.max(0, Math.abs(u) - 0.09); return -Math.sign(u) * clamp(s * s * 1.1 + s * 0.35, 0, 1); };
      yaw += f(x); pitch += f(y);
    }
    yaw -= stick.x; pitch -= stick.y;
    const ease = 1 - Math.exp(-dt * 4.5);
    S.yaw += (clamp(yaw, -1, 1) - S.yaw) * ease; S.pitch += (clamp(pitch, -1, 1) - S.pitch) * ease; S.roll += (roll - S.roll) * ease;
    S.q.multiply(q1.setFromEuler(eul.set(S.pitch * dt * 1.15, S.yaw * dt * 1.25, S.roll * dt * 1.6))).normalize();

    // Чем ближе к поверхности, тем медленнее: можно и лететь далеко, и маневрировать рядом
    const free = Math.max(0, Math.min(...all.filter(near).map((b) => S.pos.distanceTo(b.pos) - b.R + (b.craft ? 0.4 : 0))));
    const top = clamp(free * 0.75, 0.55 * S.k, 410) * (boost ? 2.8 : 1);
    const want = go ? top : back ? -top * 0.4 : 0;
    S.vel += (want - S.vel) * (1 - Math.exp(-dt * (Math.abs(want) < Math.abs(S.vel) ? 2.6 : 1.5)));
    S.pos.addScaledVector(v1.copy(FWD).applyQuaternion(S.q), S.vel * dt);
    power = go ? (boost ? 1 : 0.6) : clamp(Math.abs(S.vel) / 200, 0, 0.25);
    warp = clamp((Math.abs(S.vel) - 60) / 600, 0, 1);
    if (S.pos.length() > LIMIT) S.pos.setLength(LIMIT);
  }
  let hot = false;
  for (const b of all) {
    if (!near(b)) continue;
    const min = b.craft ? b.R + 0.08 : b.R * (b.id === 'sun' ? 1.35 : 1.06) + 0.16 * shrink(b);
    v1.subVectors(S.pos, b.pos);
    if (v1.length() < min) { S.pos.copy(b.pos).add(v1.setLength(min)); if (!S.auto) S.vel *= 0.9; }
    if (b.id === 'sun' && v1.length() < b.R * 1.9) hot = true;
  }
  document.body.classList.toggle('hot', hot);

  S.bank += ((S.auto ? 0 : S.yaw * 0.6) - S.bank) * (1 - Math.exp(-dt * 4));
  ship.group.position.copy(S.pos);
  ship.group.quaternion.copy(S.q).multiply(q1.setFromEuler(eul.set(S.pitch * 0.18, S.yaw * 0.12, S.bank)));
  // Рядом с маленьким спутником корабль уменьшается вместе с расстоянием до него
  S.k = 1;
  for (const b of moons.shown) { const k = shrink(b); if (k < S.k) { const s = S.pos.distanceTo(b.pos) / 1.2; if (s < S.k) S.k = Math.max(k, s); } }
  ship.group.scale.setScalar(0.085 * S.k);
  const back3 = 0.52 + power * 0.09;
  camera.quaternion.slerp(S.q, S.camSnap ? 1 : 1 - Math.exp(-dt * 7)); S.camSnap = false;
  camera.position.copy(S.pos).add(v1.set(0, 0.13, back3).multiplyScalar(S.k).applyQuaternion(camera.quaternion));
  if (hot && !calm) camera.position.add(v1.set(Math.random() - 0.5, Math.random() - 0.5, 0).multiplyScalar(0.006));
  S.boost += (warp - S.boost) * (1 - Math.exp(-dt * 3));
  camera.near = 0.02;
  camera.fov = (camera.aspect < 0.8 ? 66 : 54) + (calm ? 0 : S.boost * 24);
  camera.updateProjectionMatrix();
  ship.update(world.time, dt, power, calm ? 0 : warp);
  sound.power(power, dt);
  if (race.on) stepRace(dt); else scan(dt);
  coach.update(dt, { S, found, gas: go });
  if (!S.auto) missions.check(dt, { S, B: world.byId, W, H }); // автопилот задания не выполняет
}

function scan(dt) {
  let b = null, held = false; // held: выбранная цель ещё рядом, сосед не должен её перехватить
  if (!S.auto || S.auto.t / S.auto.T > 0.85) {
    const range = (o) => o.craft ? 0.62 : o.R * ((o.view || 3.3) + 1.2) + shrink(o);
    b = nearby(range, true) || nearby(range, false);
    held = S.pos.distanceTo(world.byId[S.focus].pos) <= range(world.byId[S.focus]);
  }
  if (b && b.id !== S.near) { S.near = b.id; if (S.focus !== b.id && !S.auto && !held) { S.focus = b.id; if (!b.small) world.want(b.craft ? b.parent : b.id); showCard(b.id); refreshList(); } }
  if (!b) S.near = null;
  const active = b && !found.has(b.id);
  if (!active || S.scan !== b.id) { S.scan = active ? b.id : null; S.scanT = 0; }
  $('scan').hidden = !active;
  if (!active) return;
  S.scanT += dt / 3.2;
  $('scanName').textContent = t('scan', { n: b.name });
  $('scanFill').style.transform = `scaleX(${Math.min(1, S.scanT)})`;
  if (S.scanT < 1) return;
  found.add(b.id); saveFound();
  sound.discover();
  if (!held) S.focus = b.id;
  if (S.focus === b.id) { showCard(b.id); tell(b, true); }
  refreshList();
  const left = world.bodies.length - studied(), lost = fleet.list.filter((c) => !found.has(c.id)).length;
  if (b.craft) toast(t('craftFound', { n: b.name }), lost ? t('craftLeft', { n: lost }) : t('craftAll'));
  else if (b.small) toast(t('scanned', { n: b.name }), t('moonsDone', { a: moons.list.filter((m) => found.has(m.id)).length, b: moons.list.length }));
  else if (!left) openDialog('win');
  else if (!coach.on) toast(t('scanned', { n: b.name }), t('left', { n: left }));
}

function stepMap(dt) {
  const m = S.map, b = world.byId[S.focus], intro = S.mode === 'intro';
  if (intro) {
    m.at.copy(b.pos);
    if (!calm) m.tYaw += dt * 0.025;
    m.yaw = m.tYaw; m.pitch = m.tPitch; m.dist = m.tDist = (W < 760 ? 6 : 4.5) * b.R;
    if (W >= 760) camera.setViewOffset(W, H, -W * 0.2, 0, W, H); else camera.setViewOffset(W, H, 0, H * 0.2, W, H);
  } else {
    if (keys.has('ArrowLeft') || keys.has('KeyA')) m.tYaw -= dt * 1.2;
    if (keys.has('ArrowRight') || keys.has('KeyD')) m.tYaw += dt * 1.2;
    if (keys.has('ArrowUp')) m.tPitch = Math.min(1.5, m.tPitch + dt);
    if (keys.has('ArrowDown')) m.tPitch = Math.max(-1.5, m.tPitch - dt);
    if (keys.has('KeyW')) zoom(Math.exp(-dt * 1.4));
    if (keys.has('KeyS')) zoom(Math.exp(dt * 1.4));
    // На телефоне панель урока закрывает верх экрана, поэтому планету опускаем
    if (school.on && W < 760) camera.setViewOffset(W, H, 0, -H * 0.14, W, H); else if (camera.view?.enabled) camera.clearViewOffset();
    m.blend = Math.min(1, m.blend + dt / 1.5);
    const e = m.blend * m.blend * (3 - 2 * m.blend), k = 1 - Math.exp(-dt * 4);
    m.at.lerpVectors(m.from, b.pos, e);
    m.yaw += (m.tYaw - m.yaw) * k; m.pitch += (m.tPitch - m.pitch) * k; m.dist *= Math.exp(Math.log(m.tDist / m.dist) * (1 - Math.exp(-dt * 3)));
  }
  camera.position.set(Math.sin(m.yaw) * Math.cos(m.pitch), Math.sin(m.pitch), Math.cos(m.yaw) * Math.cos(m.pitch)).multiplyScalar(m.dist).add(m.at);
  // Не проваливаемся внутрь тел во время перелёта камеры
  for (const o of world.bodies) { v1.subVectors(camera.position, o.pos); const min = o.R * (b.parent === o.id && b.craft ? 1.06 : 1.2); if (v1.length() < min) camera.position.copy(o.pos).add(v1.setLength(min)); }
  camera.near = clamp(Math.min(...all.filter(near).map((o) => camera.position.distanceTo(o.pos) - o.R)) * 0.25, 0.02, 20); // чем дальше всё, тем точнее глубина
  camera.up.set(0, 1, 0); camera.lookAt(m.at);
  camera.fov = camera.aspect < 0.8 ? 62 : 46; camera.updateProjectionMatrix();
  ship.update(world.time, dt, 0, 0);
  sound.power(0);
}

function placeLabels() {
  camera.updateMatrixWorld();
  const f = H / 2 / Math.tan((camera.fov * Math.PI) / 360), taken = [];
  const items = [];
  const place = (b) => {
    v1.copy(b.pos).applyMatrix4(camera.matrixWorldInverse);
    const z = -v1.z, dist = v1.length();
    v2.copy(b.pos).project(camera);
    b.scr = { x: (v2.x * 0.5 + 0.5) * W, y: (-v2.y * 0.5 + 0.5) * H, z: z > 0 ? dist : -1, r: (b.R / Math.max(z, 1e-5)) * f };
  };
  for (const b of main) { place(b); items.push(b); }
  const cover = [...world.bodies]; // кто может заслонить подпись
  for (const b of moons.shown) if (b.mesh?.visible) { place(b); cover.push(b); }
  items.sort((a, b) => (b.id === S.focus) - (a.id === S.focus) || !!a.parent - !!b.parent || a.scr.z - b.scr.z);
  for (const b of items) {
    const s = b.scr, L = labels[b.id];
    let show = S.mode !== 'intro' && s.z > 0 && s.x > -40 && s.x < W + 40 && s.y > 0 && s.y < H && s.r < H * 0.3;
    if (b.craft) show = show && b.active && (S.focus === b.id || s.z < (b.parent ? 9 : 2400));
    else if (show && b.parent) show = world.byId[b.parent].scr.z < 1000 && (b.orbit.r / Math.max(world.byId[b.parent].scr.z, 0.01)) * f > 34; // спутник заметно отстоит от планеты
    if (show) for (const o of cover) { // спрятано за другим телом
      if (o !== b && o.scr.z > 0 && o.scr.z < s.z && Math.hypot(o.scr.x - s.x, o.scr.y - s.y) < o.scr.r) { show = false; break; }
    }
    if (show && taken.some((t) => Math.abs(t.x - s.x) < 92 && Math.abs(t.y - s.y) < 20)) show = false;
    if (show) taken.push(s);
    if (L.shown !== show) { L.el.classList.toggle('show', show); L.shown = show; }
    if (!show) continue;
    const at = `translate(${s.x.toFixed(1)}px,${s.y.toFixed(1)}px)`, r = `${Math.max(5, s.r + 5).toFixed(1)}px`;
    if (L.at !== at) L.el.style.transform = L.at = at;
    if (L.r !== r) { L.r = r; L.el.style.setProperty('--r', r); L.el.classList.toggle('big', s.r > 9); }
  }
  // Маленькие спутники: выбранный, тот, что под курсором, затем самые крупные из тех, чьи орбиты видны
  const fam = moons.active, few = [];
  if (fam && S.mode !== 'intro') {
    for (const b of moons.shown) place(b);
    S.hover = pointer.active && S.mode === 'map' && !drag.size ? tiny(pointer.x, pointer.y, 14) : null;
    const zf = f / Math.max(fam.planet.scr.z, 0.01), rank = (b) => (b.id === S.focus ? 1e6 : 0) + (b === S.hover ? 1e5 : 0) + (b.dist < 4 ? 1e3 : 0) + b.km;
    const want = moons.shown.filter((b) => { const s = b.scr; return s.z > 0 && s.x > 0 && s.x < W && s.y > 0 && s.y < H && s.r < H * 0.3 && (b.id === S.focus || b === S.hover || (b.dist < 4 || (b.km >= 14 && b.track.reach * zf > 40 && (!b.far || fam.cam > b.track.reach * 0.35)))); }).sort((a, b) => rank(b) - rank(a));
    for (const b of want) {
      if (few.length >= tags.length) break;
      const s = b.scr, must = b.id === S.focus || b === S.hover;
      if (cover.some((o) => o !== b && o.scr.z > 0 && o.scr.z < s.z && Math.hypot(o.scr.x - s.x, o.scr.y - s.y) < o.scr.r)) continue;
      if (!must && taken.some((q) => Math.abs(q.x - s.x) < 96 && Math.abs(q.y - s.y) < 22)) continue;
      taken.push(s); few.push(b);
    }
  }
  // Подпись остаётся за своим спутником, пока он виден, чтобы имена не перескакивали
  for (const l of tags) if (l.moon && !few.includes(l.moon)) { l.moon = null; l.classList.remove('show'); }
  for (const b of few) {
    const l = tags.find((q) => q.moon === b) ?? tags.find((q) => !q.moon);
    if (l.moon !== b) { l.moon = b; l.lastChild.textContent = b.name; l.style.setProperty('--c', b.color); l.classList.add('show'); }
    l.style.transform = `translate(${b.scr.x.toFixed(1)}px,${b.scr.y.toFixed(1)}px)`;
    l.style.setProperty('--r', `${Math.max(5, b.scr.r + 5).toFixed(1)}px`); l.classList.toggle('big', b.scr.r > 9);
  }
}
// Ближайший к точке экрана маленький спутник
function tiny(x, y, reach) {
  let best = null;
  for (const b of moons.shown) { if (!b.scr || b.scr.z < 0) continue; const d = Math.hypot(b.scr.x - x, b.scr.y - y); if (d < Math.max(reach, b.scr.r)) { reach = d; best = b; } }
  return best;
}

const wrote = {}, write = (id, s) => { if (wrote[id] !== s) $(id).textContent = wrote[id] = s; };
let tick = 1, slow = 0, frames = 0, acc = -2, weak = 0, trial = null, settled = false;
function hud(dt) {
  const slowTime = Math.abs(S.rate) <= 5;
  tick += dt; if (tick > 0.12) { tick = 0; write('date', dateWords(S.ms)); write('clock', slowTime ? timeF.format(S.ms) : ''); } // дату незачем писать каждый кадр
  const a = S.auto && world.byId[S.auto.id];
  write('status', document.body.classList.contains('hot') ? t('hot')
    : a ? t('auto', { n: a.name }) : '');
  slow += dt;
  offerProbe();
  if (slow > 0.4) { slow = 0; liveCard(); }
  adapt(dt);
}
function adapt(dt) {
  // Если кадров мало, снижаем чёткость, а не плавность
  if (settled || document.hidden) return;
  acc += dt; if (acc > 0) frames++; // первые две секунды не в счёт: игра ещё загружается
  if (acc < (touch ? 1 : 1.5)) return;
  const fps = frames / acc; frames = acc = 0;
  if (touch) return adaptPhone(fps);
  if (trial && fps < trial.fps * 1.08) { dpr = trial.dpr; settled = true; resize(); return; } // не помогло: дело не в чёткости
  trial = null; weak = fps < 50 ? weak + 1 : 0;
  if (weak < 2) return;
  weak = 0;
  if (dpr > 0.75) { trial = { fps, dpr }; dpr = Math.max(0.75, dpr * 0.82); acc = -0.5; resize(); }
}

// Телефон: сначала сбавляем чёткость, потом убираем свечение, потом ещё немного чёткости. Если не помогло, возвращаем
// и пробуем позже: телефон греется и может замедлиться через несколько минут. А если стало свободно, чёткость растёт обратно
let fails = 0, ups = 0, good = 0;
const sharpen = (v) => { dpr = v; acc = -0.3; resize(); };
function adaptPhone(fps) {
  if (world.jobs.length) { trial = null; weak = 0; return; } // догружается карта: это ненадолго
  if (trial) {
    const was = trial; trial = null;
    if (fps < was.fps * 1.08) { sharpen(was.dpr); if (++fails > 3) settled = true; acc = -20; return; }
    try { localStorage.setItem(SHARP, dpr.toFixed(2)); } catch { /* память закрыта */ }
  }
  weak = fps < 48 ? weak + 1 : 0; good = fps > 55 ? good + 1 : 0;
  if (good > 12 && dpr < TOP && ups < 3) { good = 0; ups++; sharpen(Math.min(TOP, dpr * 1.25)); try { localStorage.setItem(SHARP, dpr.toFixed(2)); } catch { /* память закрыта */ } return; }
  if (weak < 2) return;
  weak = 0;
  if (dpr > 1.05) { trial = { fps, dpr }; sharpen(Math.max(1, dpr * 0.74)); }
  else if (bloom.enabled) { bloom.enabled = false; output.uniforms.glow.value = 0; }
  else if (dpr > 0.85) { trial = { fps, dpr }; sharpen(0.82); }
}

// Что рисовать крупным планом: ближайший маленький спутник и корабль рядом с ним
function closer(b) {
  const fly = S.mode === 'fly', shipToo = fly && S.k < 0.999;
  if (shipToo !== S.shipClose) { S.shipClose = shipToo; ship.group.traverse((o) => o.layers.set(shipToo ? 1 : 0)); }
  closeUp.enabled = shipToo || !!b?.mesh?.visible;
  closeUp.near = clamp(Math.min(b ? (b.dist - b.R * 1.6) * 0.5 : 1, shipToo ? 0.1 * S.k : 1), 1e-5, 0.05);
}

function frame(dt) {
  world.pump();
  if (probe.show) { probe.show.step(dt); composer.render(dt); adapt(dt); return; }
  if (probe.shot) { const s = probe.shot; s.t += dt; const k = Math.min(1, s.t / 1.7), e = k * k * (1.6 - 0.6 * k); dot.position.lerpVectors(s.from, s.b.pos, e * (1 - (s.b.R * 0.98) / s.from.distanceTo(s.b.pos))); composer.render(dt); return; }
  const jumped = stepWorld(dt);
  if (S.mode === 'fly') stepFly(dt, jumped); else stepMap(dt);
  const px = H / 2 / Math.tan((camera.fov * Math.PI) / 360);
  world.faceCamera(camera, dpr, px);
  closer(moons.draw(camera, dpr, px, S.focus, dt));
  placeLabels(); placeAim();
  hud(dt);
  composer.render(dt);
}

// ---------- Запуск ----------
retext(); resize(); setMode('intro');
try {
  await world.build(renderer, touch, (k) => { $('loadFill').style.transform = `scaleX(${k})`; });
} catch (e) { $('loadText').textContent = t('noload'); throw e; }
moons.build(renderer, touch);
moment = readMoment();
if (moment) { S.ms = moment.ms; S.focus = moment.id; world.want(world.byId[moment.id].small ? world.byId[moment.id].parent : moment.id); }
stepWorld(0);
{ const e = world.byId[S.focus]; S.map.tYaw = Math.atan2(-e.pos.x, -e.pos.z) + 0.95; }
showShared(); refreshList();
frame(0.016);
document.body.classList.add('ready');
// Готовим все материалы заранее, иначе игра вздрагивает, когда планета или аппарат впервые попадает в кадр
{
  moons.warm(camera);
  renderer.setRenderTarget(composer.readBuffer);
  renderer.compileAsync(scene, camera).catch(() => {});
  renderer.setRenderTarget(null);
}
world.loadRest(); if (moment) world.want(moment.id);
addEventListener('hashchange', () => { const m = readMoment(); if (m) location.reload(); });
let last = performance.now();
// Если телефон отобрал видеопамять, картинка застыла бы навсегда: открываем игру заново
canvas.addEventListener('webglcontextlost', () => { const n = +sessionStorage.getItem('solar.lost') || 0; if (n < 3) { sessionStorage.setItem('solar.lost', n + 1); location.reload(); } });
// Телефоны с экраном 120 Гц рисуем через кадр: так они не греются и не замедляются
renderer.setAnimationLoop((now) => { if (touch && now - last < 10) return; const dt = clamp((now - last) / 1000, 0.001, 0.08); last = now; frame(dt); });
window.__solar = { sound, S, composer, bloom, world, fleet, moons, catalog, closeUp, showFamily, camera, frame, renderer, found, flyTo, choose, setRate, begin, toggleMode, missions, race, quiz, coach, school, voice, ship, useLang, momentLink, probe, launch };
