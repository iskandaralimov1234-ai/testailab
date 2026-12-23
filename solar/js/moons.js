// Все известные спутники планет. Орбиты настоящие; вдали спутник — точка, вблизи — камень в общем масштабе с планетами.
import * as THREE from 'three';
import { UNIT } from './data.js';
import { MOONS, EPOCH } from './moons-data.js';
import { TAU, RAD, axis, solveKepler } from './astro.js';
import { PLANET_FRAG, dotMaterial, orbitLine } from './world.js';
import { ROCK_VERT, look, createBaker } from './rock.js';

const { smoothstep, clamp } = THREE.MathUtils;
const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);

// До двух миллионов километров расстояния до планеты настоящие. Дальние спутники подтянуты ближе:
// расстояния от Солнца сжаты, и без этого они летали бы сквозь соседние планеты и Солнце
export const TRUE_KM = 2e6;
const EDGE = TRUE_KM * UNIT;
const pull = (r) => (r <= EDGE ? r : EDGE * (r / EDGE) ** 0.25);

// Орбита из каталога: эллипс, который медленно поворачивается
class Track {
  constructor(row) {
    const [, , , , a, , e, i, O, O1, w, w1, M, M1, ra, dec] = row;
    this.a = a * UNIT; this.e = e; this.i = i * RAD; this.back = i > 90 ? -1 : 1;
    this.O = O * RAD; this.O1 = O1 * RAD; this.w = w * RAD; this.w1 = w1 * RAD; this.M = M * RAD;
    this.rate = (M1 + w1 + O1 * this.back) * RAD; // средняя скорость по орбите
    const p = ra === undefined ? { pole: [0, 1, 0], node: [1, 0, 0] } : axis([ra, dec]);
    this.P = V(p.pole); this.N = V(p.node); this.Q = new THREE.Vector3().crossVectors(this.P, this.N);
    this.X = new THREE.Vector3(); this.Y = new THREE.Vector3(); this.up = new THREE.Vector3(); this.day = null;
  }
  turn(d) {
    if (this.day !== null && Math.abs(d - this.day) < 0.02) return;
    this.day = d;
    const t = d - EPOCH, O = (this.Ot = this.O + this.O1 * t), w = (this.wt = this.w + this.w1 * t);
    const cw = Math.cos(w), sw = Math.sin(w), cO = Math.cos(O), sO = Math.sin(O), ci = Math.cos(this.i), si = Math.sin(this.i);
    const mix = (v, n, q, p) => v.copy(this.N).multiplyScalar(n).addScaledVector(this.Q, q).addScaledVector(this.P, p);
    mix(this.X, cw * cO - sw * sO * ci, cw * sO + sw * cO * ci, sw * si);
    mix(this.Y, -sw * cO - cw * sO * ci, -sw * sO + cw * cO * ci, cw * si);
    this.up.crossVectors(this.X, this.Y);
  }
  // Средняя долгота: по ней спутник догоняет точное положение
  long(d) { return this.M + this.w + this.O * this.back + this.rate * (d - EPOCH); }
  at(long, d, out) {
    this.turn(d);
    const E = solveKepler(long - this.wt - this.Ot * this.back, this.e);
    this.point(E, out);
    return E;
  }
  point(E, out) {
    out.copy(this.X).multiplyScalar(this.a * (Math.cos(E) - this.e)).addScaledVector(this.Y, this.a * Math.sqrt(1 - this.e * this.e) * Math.sin(E));
    return out.setLength(pull(out.length()));
  }
  get reach() { return pull(this.a * (1 + this.e)); }
}

const idOf = (name) => name.toLowerCase().replace(/[^a-z0-9]/g, '');
const facts = (km, est, year, a, days) => [
  ...(km ? [['diam', km < 5 ? +(km * 2).toFixed(1) : Math.round(km * 2), est ? 'akm' : 'km']] : []),
  Math.abs(days) < 2 ? ['rev', [Math.floor(days * 24), Math.round((days * 24 % 1) * 60) % 60], 'hm'] : ['rev', days < 100 ? +days.toFixed(1) : Math.round(days), 'd'],
  ['toPlanet', a > 1e6 ? Math.round(a / 1e4) * 1e4 : Math.round(a / 100) * 100, a > 1e6 ? 'akm' : 'km'], ['opened', year, 'cal'],
];

// Во сколько раз уменьшить корабль рядом с маленьким спутником: иначе он крупнее самого спутника
const SMALL = 0.12;
// Спутники мельче 10 км в поперечнике видны, только если их выбрали или попросили показать всех. Исключение — двое со своей историей
export const TINY_KM = 5;
const STORY = ['daphnis', 'valetudo'];
export const shrink = (b) => (b.small ? clamp(b.R / SMALL, 0.0012, 1) : 1);

const LINE_VERT = `attribute vec3 tint; attribute float own, lit; uniform float fam, cam; varying vec3 c;
  void main(){ c=tint*lit*fam*smoothstep(own*.2,own*.65,cam)*(1.-smoothstep(own*3.5,own*9.,cam)); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`;

export class Moons {
  constructor(scene, world) {
    this.scene = scene; this.world = world; this.list = []; this.fams = []; this.shown = []; this.close = null; this.years = {};
    this.whole = null; // планета, у которой попросили показать все орбиты
    for (const [pid, rows] of Object.entries(MOONS)) {
      const fam = { id: pid, planet: world.byId[pid], list: [], ids: [], on: 0, all: 0, idle: true };
      this.fams.push(fam);
      for (const row of rows) {
        const [en, km, est, year, a, days, , i] = row, id = idOf(en), track = new Track(row);
        fam.ids.push(id); this.years[id] = year;
        const big = world.byId[id];
        if (big) { big.track = track; big.orbit.r = track.a; big.orbit.period = days; continue; } // Ио, Титан и другие уже есть в игре
        const regular = i < 30 && a < TRUE_KM * 1.8 && track.e < 0.2;
        const b = {
          id, en, km: km ?? 0.15, tiny: (km ?? 0) < TINY_KM && !STORY.includes(id), est: est || !km, unknown: !km, year, small: true, parent: pid, regular, far: !regular && id !== 'triton' && id !== 'nereid', retro: i > 90, named: !en.startsWith('S/'),
          R: (km ?? 0.15) * UNIT, orbit: { r: track.a, period: days }, track, facts: facts(km, est, year, a, days), family: fam,
          color: i > 90 ? '#ffab73' : regular ? '#d9dbe0' : '#8fbcff',
          au: [0, 0, 0], pos: new THREE.Vector3(), rel: new THREE.Vector3(), delta: new THREE.Vector3(), long: null, spinA: null,
        };
        let s = 7; for (const ch of id) s = (s * 31 + ch.charCodeAt(0)) % 99991;
        b.seed = s / 99991;
        fam.list.push(b); this.list.push(b); world.byId[id] = b;
      }
      fam.reach = Math.max(...fam.list.map((b) => b.track.reach));
    }
    this.total = 1 + this.fams.reduce((n, f) => n + f.ids.length, 0); // и Луна
  }

  build(renderer, small) {
    this.renderer = renderer; this.width = small ? 512 : 1536; this.segs = small ? 56 : 80;
    this.ball = small ? new THREE.SphereGeometry(1, 64, 40) : new THREE.SphereGeometry(1, 96, 64);
    for (const f of this.fams) {
      const n = f.list.length, g = new THREE.BufferGeometry(), tint = [], own = [], rad = [], lum = [], c = new THREE.Color();
      for (const b of f.list) {
        c.set(b.color).toArray(tint, tint.length); own.push(b.orbit.r > EDGE ? pull(b.orbit.r) : b.orbit.r); rad.push(b.R);
        lum.push(b.lum = clamp(0.42 + Math.log10(b.km + 1) * 0.3, 0.45, 1.3));
      }
      for (const [name, arr, k] of [['position', new Float32Array(n * 3), 3], ['tint', Float32Array.from(tint), 3], ['own', Float32Array.from(own), 1], ['rad', Float32Array.from(rad), 1], ['lum', Float32Array.from(lum), 1]]) g.setAttribute(name, new THREE.BufferAttribute(arr, k));
      f.dots = new THREE.Points(g, dotMaterial('attribute vec3 tint; attribute float own, rad, lum; uniform float fam, cam, px;',
        'tint*lum*fam*(1.-smoothstep(.7,2.2,rad/length(mv.xyz)*px))*(1.-smoothstep(own*9.,own*22.,cam))*mix(.5,1.,smoothstep(own*.12,own*.5,cam))', '(3.4+lum*2.8)'));
      Object.assign(f.dots.material.uniforms, { fam: { value: 0 }, cam: { value: 1 }, px: { value: 1000 } });
      f.dots.frustumCulled = false; f.dots.visible = false;
      f.planet.group.add(f.dots);
      for (const b of f.list) {
        if (b.km < 100 || b.far) continue; // у крупных своя яркая линия, как у Ио
        const pts = Array.from({ length: 257 }, (_, i) => { b.track.turn(EPOCH); return b.track.point((i / 256) * TAU, new THREE.Vector3()); });
        b.line = orbitLine(pts, b.color); b.line.visible = false; f.planet.group.add(b.line);
      }
    }
  }

  // Тонкие линии орбит всей семьи. Считаются при первом показе и когда орбиты заметно повернулись
  lines(f, d) {
    const list = (f.thin ??= f.list.filter((b) => !b.line)), v = new THREE.Vector3(), LINE_N = this.segs;
    if (!f.web) {
      const g = new THREE.BufferGeometry(), n = list.length * LINE_N, tint = new Float32Array(n * 3), own = new Float32Array(n), lit = new Float32Array(n), index = [], c = new THREE.Color();
      const crowd = clamp(7 / list.filter((b) => b.far).length ** 0.75, 0.1, 0.45);
      list.forEach((b, k) => {
        c.set(b.color);
        for (let i = 0; i < LINE_N; i++) { const at = k * LINE_N + i; c.toArray(tint, at * 3); own[at] = pull(b.orbit.r); lit[at] = b.far ? crowd : 0.3; index.push(at, k * LINE_N + ((i + 1) % LINE_N)); }
      });
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); g.setAttribute('tint', new THREE.BufferAttribute(tint, 3));
      g.setAttribute('own', new THREE.BufferAttribute(own, 1)); g.setAttribute('lit', new THREE.BufferAttribute(lit, 1)); g.setIndex(index);
      f.web = new THREE.LineSegments(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { fam: { value: 0 }, cam: { value: 1 } }, vertexShader: LINE_VERT, fragmentShader: 'varying vec3 c; void main(){ gl_FragColor=vec4(c,1.); }' }));
      f.web.frustumCulled = false; f.planet.group.add(f.web);
    } else if (Math.abs(d - f.webDay) < 500) return;
    f.webDay = d;
    const p = f.web.geometry.attributes.position;
    list.forEach((b, k) => { b.track.turn(d); for (let i = 0; i < LINE_N; i++) { b.track.point((i / LINE_N) * TAU, v); p.setXYZ(k * LINE_N + i, v.x, v.y, v.z); } });
    p.needsUpdate = true;
  }

  // Двигаем только семью рядом с нами и семью выбранного спутника: остальных всё равно не видно
  update(d, dps, dt, snap, focus) {
    this.day = d;
    for (const f of this.fams) {
      if (f !== this.active && f.on < 0.01 && !(focus?.small && focus.family === f)) f.idle = true;
      else this.move(f, d, dps, dt, snap || f.idle);
    }
  }
  move(f, d, dps, dt, snap) {
    const p = f.planet;
    for (const b of f.list) {
      const t = b.track;
      b.delta.copy(b.pos);
      b.long = this.world.follow(snap ? null : b.long, t.long(d), t.rate, dps, dt, 2.2);
      b.E = t.at(b.long, d, b.rel);
      b.pos.copy(b.rel).add(p.pos); b.au = p.au;
      if (f.idle) b.delta.set(0, 0, 0); else b.delta.subVectors(b.pos, b.delta);
      if (b.mesh?.visible) this.pose(b, d, dps, dt, snap);
    }
    f.idle = false;
  }
  wake(b) { if (b.small && b.family.idle) this.move(b.family, this.day, 0, 0, true); }
  pose(b, d, dps, dt, snap) {
    const x = this.x ??= new THREE.Vector3(), y = this.y ??= new THREE.Vector3(), z = this.z ??= new THREE.Vector3(), m = this.m ??= new THREE.Matrix4();
    if (b.far) { // вращение дальних спутников почти не изучено: просто медленно крутим
      const rate = TAU / (0.35 + b.seed * 0.5);
      b.spinA = this.world.follow(snap ? null : b.spinA, rate * d, rate, dps, dt, 0.6);
      b.mesh.quaternion.setFromAxisAngle(b.axis, b.spinA).multiply(b.tilt);
    } else { // повёрнут к планете одной стороной
      x.copy(b.rel).negate().normalize(); z.crossVectors(x, b.track.up).normalize(); y.crossVectors(z, x);
      b.mesh.quaternion.setFromRotationMatrix(m.makeBasis(x, y, z)); b.axis.copy(y);
    }
    b.mesh.position.copy(b.pos);
  }

  // Камень с собственной картой. Держим не больше восьми карт, старые выбрасываем
  mesh(b) {
    if (!b.mesh) {
      b.axis = new THREE.Vector3(b.seed * 2 - 1, 1.2, ((b.seed * 7) % 1) * 2 - 1).normalize(); b.tilt = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.axis);
      b.look = look(b, b.seed); b.salt = new THREE.Vector3(b.seed * 37, (b.seed * 91) % 23, (b.seed * 53) % 31);
      const u = {
        map: { value: null }, relief: { value: null }, pole: { value: b.axis }, center: { value: b.pos }, R: { value: b.R }, time: { value: 0 }, gain: { value: 0.95 }, atmo: { value: new THREE.Color(0) }, haze: { value: 0 }, bump: { value: b.look.lump ? 2.4 : 3.4 },
        axes: { value: V(b.look.axes) }, lump: { value: b.look.lump }, ridge: { value: b.look.ridge }, seed: { value: b.salt },
      };
      b.mesh = new THREE.Mesh(this.ball, new THREE.ShaderMaterial({ uniforms: u, defines: { RELIEF: 1, ROCK: 1 }, vertexShader: ROCK_VERT, fragmentShader: PLANET_FRAG }));
      b.mesh.scale.setScalar(b.R); b.mesh.visible = false; b.mesh.frustumCulled = false;
      this.scene.add(b.mesh);
    }
    if (!b.map) {
      this.bake ??= createBaker(this.renderer, this.width); this.baked ??= [];
      b.map = this.bake(b.look, b.salt); b.mesh.material.uniforms.map.value = b.map.texture; this.baked.push(b);
      if (this.baked.length > 8) { const i = this.baked.findIndex((o) => !o.mesh.visible && o !== b); if (i >= 0) { const [old] = this.baked.splice(i, 1); old.map.dispose(); old.map = null; } }
    }
    return b.mesh;
  }
  warm(camera) { const b = this.world.byId.phobos, m = this.mesh(b); this.scene.add(m); m.visible = false; }

  // Семья, рядом с которой мы находимся, показывается целиком, остальные скрыты
  draw(camera, dpr, px, focusId, dt) {
    const v = this.v ??= new THREE.Vector3(), focus = this.world.byId[focusId];
    let best = null, bd = 900;
    for (const f of this.fams) { const s = camera.position.distanceTo(f.planet.pos); f.cam = s; if (s < bd) { bd = s; best = f; } }
    const own = this.fams.find((f) => f.id === focusId || f.id === focus?.parent);
    this.active = own && own.cam < own.reach * 9 ? own : best;
    this.shown.length = 0; this.close = null; let near = 1;
    // Вблизи выбранного спутника паутина чужих орбит бледнеет
    if (this.whole && this.whole !== focusId) this.whole = null;
    const lone = focus?.parent && focus.parent !== 'sun' && !focus.craft ? focus.parent : null; // выбран спутник: из орбит этой семьи нужна только его
    if (lone) for (const b of this.world.bodies) if (b.parent === lone && b !== focus) b.line.visible = false;
    const calm = focus?.small ? 0.1 + 0.9 * smoothstep(camera.position.distanceTo(focus.pos), focus.track.reach * 0.05, focus.track.reach * 0.4) : 1;
    for (const f of this.fams) {
      f.on += ((f === this.active ? 1 : 0) - f.on) * Math.min(1, dt * 3.5);
      f.all += ((this.whole === f.id ? 1 : 0) - f.all) * Math.min(1, dt * 3.5);
      const on = f.on > 0.01, web = on && f.all > 0.01;
      f.dots.visible = on; if (f.web) f.web.visible = web;
      if (!on) { for (const b of f.list) { if (b.mesh) b.mesh.visible = false; if (b.line) b.line.visible = false; } continue; }
      if (web) this.lines(f, this.day);
      const at = f.dots.geometry.attributes.position, lum = f.dots.geometry.attributes.lum, u = f.dots.material.uniforms;
      u.fam.value = f.on; u.cam.value = f.cam; u.px.value = px; u.dpr.value = dpr;
      if (f.web) { f.web.material.uniforms.fam.value = f.on * f.all * calm; f.web.material.uniforms.cam.value = f.cam; }
      f.list.forEach((b, i) => {
        at.setXYZ(i, b.rel.x, b.rel.y, b.rel.z);
        const s = (b.dist = v.subVectors(b.pos, camera.position).length()), seen = !b.tiny || b === focus || f.all > 0.5 || b.mesh?.visible, big = seen && (b.R / s) * px > 0.9;
        lum.setX(i, b.lum * (b.tiny && b !== focus ? f.all : 1));
        if (big) { this.mesh(b); if (!b.mesh.visible) this.pose(b, this.day, 0, 0, true); }
        if (b.mesh) { b.mesh.visible = big; b.mesh.layers.set(0); }
        if (seen && b.R < SMALL && s < near) { near = s; this.close = b; }
        if (b.line) {
          const lim = b.orbit.r * 7, m = b.line.material.uniforms;
          b.line.visible = f.cam < lim && (lone !== f.id || b === focus); m.cur.value = b.E / TAU;
          m.alpha.value = 0.55 * f.on * clamp((lim - f.cam) / (lim * 0.4), 0, 1) * smoothstep(s, b.orbit.r * 0.004, b.orbit.r * 0.03);
        }
        if (seen && f === this.active) this.shown.push(b);
      });
      at.needsUpdate = lum.needsUpdate = true;
    }
    this.mark(focus?.small ? focus : null, focus);
    if (this.close?.mesh) this.close.mesh.layers.set(1); // рисуется отдельным проходом поверх сцены: у него свой, очень близкий план
    return this.close;
  }
  // Орбита выбранного спутника подсвечена
  mark(b) {
    if (this.marked !== b) {
      if (this.hot) { this.hot.removeFromParent(); this.hot.geometry.dispose(); this.hot.material.dispose(); this.hot = null; }
      this.marked = b;
      if (b && !b.line) {
        b.track.turn(this.day);
        this.hot = orbitLine(Array.from({ length: 1025 }, (_, i) => b.track.point((i / 1024) * TAU, new THREE.Vector3())), '#ffd08a');
        b.family.planet.group.add(this.hot);
      }
    }
    if (this.hot) { const m = this.hot.material.uniforms; m.cur.value = b.E / TAU; m.alpha.value = 0.9 * b.family.on * smoothstep(b.dist ?? 1, b.orbit.r * 0.004, b.orbit.r * 0.03); }
  }
}
