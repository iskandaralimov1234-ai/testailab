// Настоящие аппараты: МКС, «Вояджеры», марсоходы. Модели собраны из простых форм и сильно увеличены, высота орбиты МКС настоящая (420 км).
import * as THREE from 'three';
import { UNIT } from './data.js';
import { RAD, TAU, toScene } from './astro.js';

// Путь «Вояджеров»: [сутки от J2000, x, y, z в а.е.], эклиптика, Солнце в центре. Источник: JPL Horizons.
const V1 = [[-8150, 0.98, -0.24, 0], [-8105, 0.99, 0.74, 0.02], [-8060, 0.68, 1.52, 0.03], [-7970, -0.17, 2.55, 0.04], [-7835, -1.42, 3.44, 0.05], [-7745, -2.17, 3.81, 0.05], [-7610, -3.19, 4.18, 0.05], [-7475, -4.78, 3.32, 0.13], [-7340, -6.22, 2.34, 0.21], [-7160, -7.97, 0.97, 0.3], [-6980, -9.53, -0.44, 0.44], [-6574, -10.79, -4.31, 3.24], [-4383, -14.66, -23.58, 17.18], [-2191, -17.61, -41.71, 30.27], [0, -20.36, -59.42, 43.07], [2192, -23.07, -76.95, 55.73], [6575, -28.35, -111.68, 80.82], [10958, -33.58, -146.16, 105.74]];
const V2 = [[-8166, 0.88, -0.49, 0], [-8106, 0.99, 0.77, 0.1], [-8046, 0.53, 1.72, 0.15], [-7986, -0.04, 2.35, 0.17], [-7926, -0.62, 2.78, 0.17], [-7866, -1.17, 3.09, 0.17], [-7746, -2.17, 3.45, 0.15], [-7626, -3.04, 3.59, 0.12], [-7506, -3.78, 3.59, 0.08], [-7446, -4.29, 3.39, 0.09], [-7386, -4.84, 3, 0.12], [-7146, -6.74, 1.31, 0.23], [-6966, -7.92, -0.01, 0.31], [-6726, -9.26, -1.77, 0.4], [-6666, -9.32, -2.37, 0.4], [-6546, -9.03, -3.75, 0.37], [-6066, -7.53, -9.04, 0.25], [-5586, -5.7, -13.97, 0.12], [-5106, -3.74, -18.61, -0.02], [-4506, 0.64, -23.71, 0.2], [-3786, 5.96, -29.57, 0.47], [-3287, 7.31, -32.67, -2.91], [-1095, 13.01, -45.63, -17.81], [1096, 18.54, -58.04, -32.52], [3288, 24, -70.21, -47.09], [5479, 29.4, -82.21, -61.56], [9862, 40.11, -105.96, -90.3]];

const at = (y, m, d) => Date.UTC(y, m - 1, d);
const DEFS = [
  { id: 'iss', parent: 'earth', since: at(1998, 11, 20), R: 0.09, color: '#cfe0ff', orbit: { r: 6791 * UNIT, inc: 51.64, period: 0.0645 } },
  { id: 'curiosity', parent: 'mars', since: at(2012, 8, 6), R: 0.035, color: '#ffc9a3', place: [-4.59, 137.44] },
  { id: 'perseverance', parent: 'mars', since: at(2021, 2, 18), R: 0.035, color: '#ffc9a3', place: [18.44, 77.45] },
  { id: 'voyager1', since: at(1977, 9, 8), R: 0.09, color: '#ffe2a6', path: V1 },
  { id: 'voyager2', since: at(1977, 8, 23), R: 0.09, color: '#ffe2a6', path: V2 },
];

const mat = (color, o = {}) => new THREE.MeshStandardMaterial({ color, metalness: 0.3, roughness: 0.5, emissive: color, emissiveIntensity: 0.1, ...o });
const white = mat('#e6e2d8'), gold = mat('#d9a441', { metalness: 0.6, roughness: 0.35 }), dark = mat('#34373f'), panel = mat('#25407e', { emissiveIntensity: 0.35, side: THREE.DoubleSide }), rust = mat('#c9a24a');
const box = (x, y, z, m, px = 0, py = 0, pz = 0) => { const o = new THREE.Mesh(new THREE.BoxGeometry(x, y, z), m); o.position.set(px, py, pz); return o; };
const rod = (r, l, m, axis, px = 0, py = 0, pz = 0) => {
  const o = new THREE.Mesh(new THREE.CylinderGeometry(r, r, l, 16), m); o.position.set(px, py, pz);
  if (axis === 'x') o.rotation.z = Math.PI / 2; if (axis === 'z') o.rotation.x = Math.PI / 2; return o;
};

function station() {
  const g = new THREE.Group();
  g.add(box(2, 0.05, 0.05, white));
  for (const x of [-0.95, -0.68, 0.68, 0.95]) for (const s of [1, -1]) g.add(box(0.2, 0.01, 0.62, panel, x, 0, s * 0.36), box(0.012, 0.016, 0.66, white, x, 0, s * 0.36));
  for (const s of [1, -1]) g.add(box(0.26, 0.01, 0.34, white, s * 0.3, -0.02, 0.26));
  g.add(rod(0.075, 0.5, white, 'z', 0, -0.08, -0.12), rod(0.065, 0.42, white, 'z', 0, -0.08, 0.34), rod(0.07, 0.4, white, 'x', 0.02, -0.08, -0.28), rod(0.05, 0.16, gold, 'z', 0, -0.08, 0.62), rod(0.05, 0.16, white, 'y', 0, -0.2, 0.1));
  return g;
}
function voyager() {
  const g = new THREE.Group();
  const dish = new THREE.Mesh(new THREE.SphereGeometry(0.62, 40, 14, 0, TAU, 0, 0.72), mat('#f1efe8', { side: THREE.DoubleSide }));
  dish.rotation.x = -Math.PI / 2; dish.position.z = 0.6;
  const bus = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.12, 10), dark); bus.rotation.x = Math.PI / 2;
  const disc = rod(0.075, 0.02, gold, 'x', 0.2, 0, 0);
  g.add(dish, bus, disc, rod(0.02, 0.4, white, 'z', 0, 0, 0.3), rod(0.045, 0.02, gold, 'z', 0, 0, 0.52));
  g.add(rod(0.012, 1.5, white, 'x', -0.85, 0.05, -0.02), rod(0.016, 0.6, white, 'x', 0.45, -0.08, 0), rod(0.05, 0.36, dark, 'x', 0.86, -0.08, 0));
  g.add(rod(0.012, 0.6, white, 'y', 0, 0.42, 0), box(0.13, 0.1, 0.13, dark, 0, 0.74, 0));
  const a = rod(0.007, 1.2, white, 'y', 0.35, -0.5, -0.05); a.rotation.z = 0.7; const b = rod(0.007, 1.2, white, 'y', -0.35, -0.5, -0.05); b.rotation.z = -0.7;
  g.add(a, b);
  return g;
}
function rover() {
  const g = new THREE.Group();
  g.add(box(0.62, 0.2, 0.92, white, 0, 0.5, 0), box(0.5, 0.02, 0.7, gold, 0, 0.61, 0.02));
  for (const s of [1, -1]) {
    for (const z of [-0.62, 0, 0.62]) g.add(rod(0.17, 0.14, dark, 'x', s * 0.5, 0.17, z), rod(0.07, 0.15, rust, 'x', s * 0.5, 0.17, z));
    g.add(box(0.05, 0.05, 1.2, white, s * 0.4, 0.38, 0));
  }
  g.add(rod(0.035, 0.6, white, 'y', 0.2, 0.9, -0.34), box(0.24, 0.13, 0.13, white, 0.2, 1.24, -0.36), rod(0.035, 0.03, dark, 'z', 0.2, 1.24, -0.44));
  const rtg = rod(0.1, 0.34, dark, 'z', 0, 0.62, 0.62); rtg.rotation.x += 0.5;
  const arm = rod(0.028, 0.62, white, 'z', -0.18, 0.42, -0.74); arm.rotation.x += 0.25;
  g.add(rtg, arm, box(0.13, 0.13, 0.13, dark, -0.18, 0.32, -1.04));
  return g;
}

export class Fleet {
  constructor(scene, world) {
    this.world = world;
    this.list = DEFS.map((def) => ({ ...def, craft: true, au: [0, 0, 0], pos: new THREE.Vector3(), delta: new THREE.Vector3(), out: new THREE.Vector3(0, 1, 0), active: false, ang: null, view: 4.4 }));
    for (const c of this.list) {
      c.group = new THREE.Group();
      const model = c.id === 'iss' ? station() : c.path ? voyager() : rover();
      model.scale.setScalar(c.id === 'iss' ? 0.09 : c.path ? 0.085 : 0.034);
      c.group.add(model); c.group.visible = false; scene.add(c.group);
      world.byId[c.id] = c;
    }
  }

  update(ms, d, dps, dt, snap) {
    const v = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0), turn = new THREE.Quaternion();
    for (const c of this.list) {
      c.active = ms >= c.since; c.group.visible = c.active;
      c.delta.copy(c.pos);
      const p = c.parent && this.world.byId[c.parent];
      if (c.orbit) {
        const rate = TAU / c.orbit.period, exact = rate * d;
        c.ang = this.world.follow(snap ? null : c.ang, exact, rate, dps, dt, 1.4);
        const i = c.orbit.inc * RAD, cs = Math.cos(c.ang), sn = Math.sin(c.ang);
        c.out.copy(p.N).multiplyScalar(cs).addScaledVector(p.Q, sn * Math.cos(i)).addScaledVector(p.P, sn * Math.sin(i)).normalize();
        c.pos.copy(p.pos).addScaledVector(c.out, c.orbit.r);
        v.copy(p.N).multiplyScalar(-sn).addScaledVector(p.Q, cs * Math.cos(i)).addScaledVector(p.P, cs * Math.sin(i));
        c.group.up.copy(c.out); c.group.lookAt(v.add(c.pos).x, v.y, v.z);
      } else if (c.place) {
        const la = c.place[0] * RAD, lo = c.place[1] * RAD;
        c.out.set(Math.cos(la) * Math.cos(lo), Math.sin(la), -Math.cos(la) * Math.sin(lo)).applyQuaternion(p.mesh.quaternion);
        c.pos.copy(p.pos).addScaledVector(c.out, p.R * 1.001);
        c.group.quaternion.setFromUnitVectors(Y, c.out).multiply(turn.setFromAxisAngle(Y, 0.8));
      } else {
        const a = c.path; let k = a.findIndex((q) => q[0] > d); if (k < 1) k = k < 0 ? a.length - 1 : 1;
        const f = Math.max(0, (d - a[k - 1][0]) / (a[k][0] - a[k - 1][0]));
        c.au = [1, 2, 3].map((n) => a[k - 1][n] + (a[k][n] - a[k - 1][n]) * f);
        c.pos.fromArray(toScene(c.au));
        c.out.copy(c.pos).negate().normalize().applyAxisAngle(Y, 0.7);
        c.group.up.copy(Y); c.group.lookAt(0, 0, 0);
      }
      if (p) c.au = p.au;
      c.group.position.copy(c.pos);
      c.delta.subVectors(c.pos, c.delta);
    }
  }
}
