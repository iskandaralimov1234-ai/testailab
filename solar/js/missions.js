// Задания и звания. Каждое задание — проверка состояния полёта в текущем кадре.
import * as THREE from 'three';

const rel = new THREE.Vector3(), look = new THREE.Vector3(), dir = new THREE.Vector3();

// test(c) возвращает true, когда условие выполнено; hold — сколько секунд его надо удержать.
// c: { S, B: тела по id, W, H }
export const MISSIONS = [
  { id: 'lights', name: 'Огни городов', text: 'Залетите за ночную сторону Земли и посмотрите на неё.', hold: 1.5,
    test: ({ S, B }) => { const e = B.earth; rel.subVectors(S.pos, e.pos); return rel.length() < e.R * 4.5 && rel.normalize().dot(dir.copy(e.pos).normalize()) > 0.72 && facing(S, e) > 0.85; } },
  { id: 'rings', name: 'Сквозь кольца', text: 'Пролетите через кольца Сатурна.',
    test: ({ S, B }, m) => {
      const s = B.saturn, h = rel.subVectors(S.pos, s.pos).dot(s.P), r = Math.sqrt(Math.max(0, rel.lengthSq() - h * h)) / s.R;
      const hit = m.prev !== undefined && Math.abs(h) < 6 && Math.sign(h) !== Math.sign(m.prev) && r > 1.2 && r < 2.3;
      m.prev = h; return hit;
    } },
  { id: 'low', name: 'Бреющий полёт', text: 'Продержитесь у самой поверхности Марса пять секунд.', hold: 5,
    test: ({ S, B }) => S.pos.distanceTo(B.mars.pos) < B.mars.R * 1.45 },
  { id: 'eclipse', name: 'Личное затмение', text: 'Встаньте так, чтобы планета или спутник полностью закрыли Солнце.', hold: 1,
    test: ({ S, B }) => {
      const d = S.pos.length(); dir.copy(S.pos).negate().normalize();
      return facing(S, B.sun) > 0.8 && Object.values(B).some((b) => {
        if (b.id === 'sun' || b.id === 'halley') return false;
        const z = rel.subVectors(b.pos, S.pos).length();
        return z < d && Math.acos(Math.min(1, rel.dot(dir) / z)) + Math.asin(Math.min(1, B.sun.R / d)) < Math.asin(Math.min(1, b.R / z));
      });
    } },
  { id: 'belt', name: 'Пояс астероидов', text: 'Пролетите сквозь пояс между Марсом и Юпитером на полном газу. Цельтесь в плоскость орбит.', hold: 0.6,
    test: ({ S }) => { const r = Math.hypot(S.pos.x, S.pos.z); return S.vel > 8 && r > 91 && r < 117 && Math.abs(S.pos.y) < 6; } },
  { id: 'family', name: 'Семейный портрет', text: 'Поймайте в кадр Юпитер и все четыре его спутника сразу.', hold: 0.8,
    test: ({ B, W, H }) => B.jupiter.scr?.r > 22 && ['jupiter', 'io', 'europa', 'ganymede', 'callisto'].every((id) => {
      const s = B[id].scr; return s.z > 0 && s.x > 0 && s.x < W && s.y > 0 && s.y < H && (id === 'jupiter' || s.z < B.jupiter.scr.z || Math.hypot(s.x - B.jupiter.scr.x, s.y - B.jupiter.scr.y) > B.jupiter.scr.r);
    }) },
  { id: 'fast', name: 'Полный форсаж', text: 'Разгонитесь до предела вдали от планет: газ и форсаж вместе.', test: ({ S }) => S.vel > 85 },
  { id: 'burn', name: 'Опалённые крылья', text: 'Подойдите к Солнцу почти вплотную.', test: ({ S, B }) => S.pos.length() < B.sun.R * 1.55 },
  { id: 'back', name: 'Взгляд назад', text: 'Улетите дальше Нептуна и найдите оттуда Солнце.', hold: 1.5,
    test: ({ S, B }) => S.pos.length() > 385 && facing(S, B.sun) > 0.97 },
  { id: 'tail', name: 'В хвосте кометы', text: 'Перенеситесь в 2061 год и войдите в хвост кометы Галлея.', hold: 0.6,
    test: ({ S, B }) => {
      const h = B.halley; if (!h.tail?.visible) return false;
      rel.subVectors(S.pos, h.pos); dir.copy(h.pos).normalize(); const a = rel.dot(dir);
      return a > 1.5 && a < 18 && rel.addScaledVector(dir, -a).length() < 0.35 + a * 0.06;
    } },
  { id: 'edge', name: 'Край времени', text: 'Отмотайте время до самого начала или конца шкалы.' },
  { id: 'birth', name: 'Личное небо', text: 'Узнайте, как стояли планеты в ваш день рождения.' },
];

function facing(S, b) {
  return look.set(0, 0, -1).applyQuaternion(S.q).dot(new THREE.Vector3().subVectors(b.pos, S.pos).normalize());
}

export const RANKS = [
  { need: 0, name: 'Кадет', trim: '#e8862e' },
  { need: 2, name: 'Пилот', trim: '#2fb5a4' },
  { need: 4, name: 'Штурман', trim: '#d9443a' },
  { need: 7, name: 'Капитан', trim: '#4f7ef0' },
  { need: 10, name: 'Командор', trim: '#f0c23c' },
  { need: 12, name: 'Легенда космоса', trim: '#f5f1e6' },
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
