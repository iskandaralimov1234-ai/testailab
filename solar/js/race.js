// Гонка: кольца от Земли до Юпитера и личный рекорд.
import * as THREE from 'three';

export const RACE_DATE = Date.UTC(2025, 0, 1, 12); // Марс и Юпитер в этот день почти за спиной у Земли
const UP = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), a = new THREE.Vector3();

export class Race {
  constructor(scene, world) {
    this.scene = scene; this.world = world; this.on = false; this.rings = [];
    this.geo = new THREE.TorusGeometry(1, 0.035, 12, 72);
    const best = parseFloat(localStorage.getItem('solar.race')); this.best = best > 0 ? best : null;
  }

  // Трасса зависит только от даты, поэтому у всех одинаковая
  build() {
    const B = this.world.byId, sunward = (b, k, up = 0, turn = 0) => b.pos.clone().negate().normalize().applyAxisAngle(UP, turn).multiplyScalar(k).add(b.pos).addScaledVector(UP, up);
    const E = B.earth, M = B.moon, R = B.mars, J = B.jupiter;
    const start = sunward(E, 5.5, 0.6, 2.3), belt = R.pos.clone().lerp(J.pos, 0.42).addScaledVector(UP, 2.5);
    const pts = [start, sunward(E, 3.6, 1, 1.3), M.pos.clone().sub(E.pos).normalize().multiplyScalar(1.9).add(M.pos).addScaledVector(UP, 0.8),
      R.pos.clone().lerp(M.pos, 0.45).addScaledVector(UP, 1.5), sunward(R, 2.1, 1, 0.5), belt, J.pos.clone().lerp(R.pos, 0.24).addScaledVector(UP, 4), sunward(J, 6.6, 2.6, 0.5)];
    const path = new THREE.CatmullRomCurve3(pts, false, 'centripetal'), n = 14;
    this.clear();
    this.start = start;
    for (let i = 1; i <= n; i++) {
      const u = i / n, pos = path.getPoint(u), free = Math.min(...this.world.bodies.map((b) => pos.distanceTo(b.pos) - b.R));
      const m = new THREE.Mesh(this.geo, new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      m.position.copy(pos); m.scale.setScalar(Math.min(4, Math.max(0.5, free * 0.16)));
      m.lookAt(path.getPoint(Math.max(0, u - 0.02)));
      this.scene.add(m); this.rings.push(m);
    }
  }
  clear() { for (const m of this.rings) { this.scene.remove(m); m.material.dispose(); } this.rings = []; }

  begin() { this.build(); this.on = true; this.i = 0; this.t = 0; this.wait = 3; this.prev = null; this.paint(); }
  stop() { this.on = false; this.clear(); }
  get target() { return this.on ? this.rings[this.i] : null; }
  paint() {
    this.rings.forEach((m, k) => { const d = k - this.i; m.visible = d >= 0 && d < 4; m.material.color.set(d === 0 ? '#ffb454' : '#7db7ff').multiplyScalar(d === 0 ? 1.5 : 0.75 / (d + 0.5)); });
  }

  // Возвращает 'count' | 'go' | 'ring' | 'finish' | null
  step(dt, pos) {
    if (this.wait > 0) {
      const before = Math.ceil(this.wait); this.wait -= dt;
      this.prev = pos.clone();
      return this.wait <= 0 ? 'go' : Math.ceil(this.wait) !== before ? 'count' : null;
    }
    this.t += dt;
    const m = this.rings[this.i], n = a.set(0, 0, 1).applyQuaternion(m.quaternion);
    const s0 = v.subVectors(this.prev, m.position).dot(n), s1 = v.subVectors(pos, m.position).dot(n);
    let hit = false;
    if (s0 * s1 <= 0 && s0 !== s1) hit = v.lerpVectors(this.prev, pos, s0 / (s0 - s1)).distanceTo(m.position) < m.scale.x * 1.05;
    this.prev.copy(pos);
    if (!hit) return null;
    this.i++; this.paint();
    if (this.i < this.rings.length) return 'ring';
    this.record = !this.best || this.t < this.best;
    if (this.record) { this.best = this.t; localStorage.setItem('solar.race', this.t.toFixed(2)); }
    this.stop();
    return 'finish';
  }
}
