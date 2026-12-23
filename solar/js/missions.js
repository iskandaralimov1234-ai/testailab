// Задания и звания; названия лежат в js/lang/. Каждое задание — проверка состояния полёта в текущем кадре.
import * as THREE from 'three';

const rel = new THREE.Vector3(), look = new THREE.Vector3(), dir = new THREE.Vector3();

// test(c) возвращает true, когда условие выполнено; hold — сколько секунд его надо удержать.
// c: { S, B: тела по id, W, H }
export const MISSIONS = [
  { id: 'lights', hold: 1.5,
    test: ({ S, B }) => { const e = B.earth; rel.subVectors(S.pos, e.pos); return rel.length() < e.R * 4.5 && rel.normalize().dot(dir.copy(e.pos).normalize()) > 0.72 && facing(S, e) > 0.85; } },
  { id: 'rings',
    test: ({ S, B }, m) => {
      const s = B.saturn, h = rel.subVectors(S.pos, s.pos).dot(s.P), r = Math.sqrt(Math.max(0, rel.lengthSq() - h * h)) / s.R;
      const hit = m.prev !== undefined && Math.abs(h) < 20 && Math.sign(h) !== Math.sign(m.prev) && r > 1.2 && r < 2.3;
      m.prev = h; return hit;
    } },
  { id: 'low', hold: 5,
    test: ({ S, B }) => S.pos.distanceTo(B.mars.pos) < B.mars.R * 1.45 + 0.2 },
  { id: 'eclipse', hold: 1,
    test: ({ S, B }) => {
      const d = S.pos.length(); dir.copy(S.pos).negate().normalize();
      return facing(S, B.sun) > 0.8 && Object.values(B).some((b) => {
        if (b.craft || b.id === 'sun' || b.id === 'halley') return false;
        const z = rel.subVectors(b.pos, S.pos).length();
        return z < d && Math.acos(Math.min(1, rel.dot(dir) / z)) + Math.asin(Math.min(1, B.sun.R / d)) < Math.asin(Math.min(1, b.R / z));
      });
    } },
  { id: 'belt', hold: 0.6,
    test: ({ S }) => { const r = Math.hypot(S.pos.x, S.pos.z); return S.vel > 90 && r > 1095 && r < 1390 && Math.abs(S.pos.y) < 70; } },
  { id: 'family', hold: 0.8,
    test: ({ B, W, H }) => B.jupiter.scr?.r > 5 && ['jupiter', 'io', 'europa', 'ganymede', 'callisto'].every((id) => {
      const s = B[id].scr; return s.z > 0 && s.x > 0 && s.x < W && s.y > 0 && s.y < H && (id === 'jupiter' || s.z < B.jupiter.scr.z || Math.hypot(s.x - B.jupiter.scr.x, s.y - B.jupiter.scr.y) > B.jupiter.scr.r);
    }) },
  { id: 'fast', test: ({ S }) => S.vel > 1000 },
  { id: 'burn', test: ({ S, B }) => S.pos.length() < B.sun.R * 1.55 },
  { id: 'back', hold: 1.5,
    test: ({ S, B }) => S.pos.length() > 4700 && facing(S, B.sun) > 0.97 },
  { id: 'tail', hold: 0.6,
    test: ({ S, B }) => {
      const h = B.halley; if (!h.tail?.visible) return false;
      rel.subVectors(S.pos, h.pos); dir.copy(h.pos).normalize(); const a = rel.dot(dir);
      return a > 6 && a < 72 && rel.addScaledVector(dir, -a).length() < 1.4 + a * 0.06;
    } },
  { id: 'edge' },
  { id: 'birth' },
];

function facing(S, b) {
  return look.set(0, 0, -1).applyQuaternion(S.q).dot(new THREE.Vector3().subVectors(b.pos, S.pos).normalize());
}

export const RANKS = [
  { need: 0, trim: '#e8862e' },
  { need: 2, trim: '#2fb5a4' },
  { need: 4, trim: '#d9443a' },
  { need: 7, trim: '#4f7ef0' },
  { need: 10, trim: '#f0c23c' },
  { need: 12, trim: '#f5f1e6' },
];

export class Missions {
  constructor(onDone) {
    this.onDone = onDone; this.state = {};
    try { this.done = new Set(JSON.parse(localStorage.getItem('solar.missions') || '[]').filter((id) => MISSIONS.some((m) => m.id === id))); } catch { this.done = new Set(); }
  }
  get rank() { return RANKS.findLastIndex((r) => this.done.size >= r.need); }
  get next() { return MISSIONS.find((m) => !this.done.has(m.id)); }
  complete(id) {
    if (this.done.has(id)) return;
    const before = this.rank;
    this.done.add(id);
    localStorage.setItem('solar.missions', JSON.stringify([...this.done]));
    this.onDone(MISSIONS.find((m) => m.id === id), this.rank > before);
  }
  check(dt, c) {
    for (const m of MISSIONS) {
      if (!m.test || this.done.has(m.id)) continue;
      const st = (this.state[m.id] ??= { t: 0 });
      if (!m.test(c, st)) { st.t = 0; continue; }
      st.t += dt;
      if (st.t >= (m.hold || 0)) this.complete(m.id);
    }
  }
  reset() { this.done.clear(); this.state = {}; localStorage.removeItem('solar.missions'); }
}
