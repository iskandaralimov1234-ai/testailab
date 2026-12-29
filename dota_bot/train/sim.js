// Быстрая имитация линии. Герой стоит на месте и решает одно: в кого и когда стрелять.
// Параметры боя случайны в каждой волне, чтобы сеть не подстроилась под одну имитацию.
'use strict';

const TICK = 1 / 30;       // как в Доте
const DECIDE = 3;          // решение раз в 3 тика (0,1 с)
const SIDE = 5, C = 10;    // 0..4 свои крипы, 5..9 вражеские
const WAVE_TIME = 45;
const LOOK = [0, 0.3, 0.7, 1.2, 2.0, 3.5]; // на сколько секунд вперёд смотрим
const FEATURES = 15;

// Маленький быстрый генератор случайных чисел с зерном (mulberry32).
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Lane {
  constructor() {
    for (const k of ['hp', 'max', 'dmg', 'spa', 'next', 'dist']) this[k] = new Float64Array(C);
    this.target = new Int32Array(C);
    this.features = new Float64Array(C * FEATURES);
  }

  reset(seed) {
    const r = (this.r = random(seed));
    const u = (this.u = (a, b) => a + (b - a) * r());
    this.foes = this.own = 0;
    for (let i = 0; i < C; i++) {
      const ranged = i % SIDE === 3;
      const absent = i % SIDE === 4 && r() < 0.7;
      this.max[i] = ranged ? 300 : 550;
      this.hp[i] = absent ? 0 : this.max[i] * u(0.75, 1);
      this.dmg[i] = ranged ? u(18, 24) : u(15, 21); // с учётом брони
      this.spa[i] = u(0.95, 1.05);
      this.next[i] = u(0.3, 2);
      this.dist[i] = u(300, 550);
      if (!absent) i < SIDE ? this.own++ : this.foes++;
    }
    this.D = u(36, 90); this.spread = u(2, 4); this.reload = u(1.0, 1.8); // от первого уровня до десятого
    this.point = u(0.15, 0.3); this.speed = u(1200, 3000); this.focus = u(0, 0.8);
    this.t = 0; this.ready = 0; this.aim = -1; this.fire = 0;
    this.shot = -1; this.land = 0; this.last = 0; this.deny = 0;
    // Вражеский герой в половине волн: добивает наших крипов и не даёт добить своих.
    this.rival = r() < 0.5;
    this.rD = u(36, 90); this.rReload = u(1.2, 1.9); this.rDelay = u(0.2, 0.6);
    this.rSkill = u(0.2, 0.9); this.rReady = 0; this.rShot = -1; this.rLand = 0;
    for (let i = 0; i < C; i++) this.retarget(i);
    return this;
  }

  // Крип выбирает новую цель: случайную или ту же, что и остальные.
  retarget(i) {
    const from = i < SIDE ? SIDE : 0;
    let alive = 0;
    for (let j = from; j < from + SIDE; j++) if (this.hp[j] > 0) alive++;
    this.target[i] = -1;
    if (!alive) return;
    let pick = this.r() < this.focus ? 0 : Math.floor(this.r() * alive);
    for (let j = from; j < from + SIDE; j++) if (this.hp[j] > 0 && pick-- === 0) { this.target[i] = j; return; }
  }

  // Соперник стреляет, когда крип вот-вот умрёт от его удара. Иногда зевает.
  rivalAct() {
    if (this.t < this.rReady || this.rShot >= 0 || this.r() > this.rSkill) return;
    for (let i = 0; i < C; i++) {
      if (this.hp[i] <= 0 || (i >= SIDE && this.hp[i] >= this.max[i] / 2)) continue;
      const hp = this.predict(i, this.rDelay);
      if (hp > 0 && hp <= this.rD) {
        this.rShot = i; this.rLand = this.t + this.rDelay; this.rReady = this.t + this.rReload;
        return;
      }
    }
  }

  landTime(i) { return this.point + this.dist[i] / this.speed; }

  // Здоровье крипа через ahead секунд, если никто не сменит цель.
  predict(i, ahead) {
    let hp = this.hp[i];
    for (let j = i < SIDE ? SIDE : 0, end = j + SIDE; j < end; j++) {
      if (this.hp[j] <= 0 || this.target[j] !== i) continue;
      const wait = Math.max(0, this.next[j] - this.t);
      if (ahead >= wait) hp -= this.dmg[j] * (Math.floor((ahead - wait) / this.spa[j]) + 1);
    }
    return hp;
  }

  // То, что видит сеть. Тот же порядок признаков в bots/brain.lua.
  observe() {
    const f = this.features, D = this.D - this.spread;
    let foes = 0, own = 0;
    for (let i = 0; i < C; i++) if (this.hp[i] > 0) i < SIDE ? own++ : foes++;
    for (let i = 0; i < C; i++) {
      if (this.hp[i] <= 0) continue;
      const at = this.landTime(i), hp = this.hp[i] / D;
      let k = i * FEATURES;
      for (let a = 0; a < 6; a++) f[k + a] = this.hp[i];
      for (let j = i < SIDE ? SIDE : 0, end = j + SIDE; j < end; j++) {
        if (this.hp[j] <= 0 || this.target[j] !== i) continue;
        const wait = Math.max(0, this.next[j] - this.t) - at, spa = this.spa[j], dmg = this.dmg[j];
        for (let a = 0; a < 6; a++) if (LOOK[a] >= wait) f[k + a] -= dmg * (Math.floor((LOOK[a] - wait) / spa) + 1);
      }
      for (let a = 0; a < 6; a++, k++) f[k] = Math.max(-2, Math.min(12, f[k] / D)) / 4;
      f[k++] = Math.min(14, hp) / 4;
      f[k++] = this.hp[i] / this.max[i];
      f[k++] = i < SIDE ? 0 : 1;
      f[k++] = at;
      f[k++] = hp <= 1 ? 1 : 0;
      f[k++] = this.reload / 2;
      f[k++] = foes / 5;
      f[k++] = own / 5;
      f[k++] = this.rival ? 1 : 0;
    }
    return f;
  }

  // Играет волну до конца. policy возвращает номер крипа или -1 (ждать).
  play(policy) {
    for (let tick = 0; this.t < WAVE_TIME; tick++) {
      if (tick % DECIDE === 0 && this.aim < 0 && this.t >= this.ready) {
        const a = policy(this);
        // Своего крипа Дота разрешает бить, только когда у него меньше половины здоровья.
        if (a >= SIDE || (a >= 0 && this.hp[a] < this.max[a] / 2)) { this.aim = a; this.fire = this.t + this.point + this.u(0, 0.12); }
      }
      if (this.rival && tick % DECIDE === 0) this.rivalAct();
      this.t += TICK;
      if (this.aim >= 0 && this.t >= this.fire) {
        if (this.hp[this.aim] > 0) { // цель успела умереть: выстрела нет
          this.shot = this.aim;
          this.land = this.fire + this.dist[this.aim] / this.speed;
          this.ready = this.fire - this.point + this.reload;
        }
        this.aim = -1;
      }
      for (let i = 0; i < C; i++) {
        if (this.hp[i] <= 0 || this.next[i] > this.t) continue;
        this.next[i] += this.spa[i];
        const j = this.target[i];
        if (j >= 0) this.hp[j] = Math.max(0, this.hp[j] - this.dmg[i] - this.u(-2, 2));
      }
      if (this.shot >= 0 && this.t >= this.land) {
        const j = this.shot;
        this.shot = -1;
        if (this.hp[j] > 0) {
          this.hp[j] = Math.max(0, this.hp[j] - this.D - this.u(-1, 1) * this.spread);
          if (this.hp[j] === 0) j < SIDE ? this.deny++ : this.last++;
        }
      }
      if (this.rShot >= 0 && this.t >= this.rLand) {
        const j = this.rShot;
        this.rShot = -1;
        if (this.hp[j] > 0) this.hp[j] = Math.max(0, this.hp[j] - this.rD - this.u(-3, 3));
      }
      let foes = 0;
      for (let i = 0; i < C; i++) {
        if (this.hp[i] <= 0) continue;
        if (i >= SIDE) foes++;
        if (this.target[i] < 0 || this.hp[this.target[i]] <= 0) this.retarget(i);
      }
      if (!foes) break;
    }
    return this;
  }
}

// Правила для сравнения.
function rule(exact) {
  return (env) => {
    const D = env.D - env.spread, now = new Array(C).fill(0), later = new Array(C).fill(0);
    let best = -1, deny = -1, soon = false;
    for (let i = 0; i < C; i++) {
      if (env.hp[i] <= 0) continue;
      const at = env.landTime(i);
      if (exact) { now[i] = env.predict(i, at); later[i] = env.predict(i, at + env.reload); } else {
        let dps = 0;
        for (let j = 0; j < C; j++) if (env.hp[j] > 0 && env.target[j] === i) dps += env.dmg[j] / env.spa[j];
        now[i] = env.hp[i] - dps * at; later[i] = now[i] - dps * env.reload;
      }
      if (now[i] <= 0) continue;
      const kill = now[i] <= D;
      if (i >= SIDE) {
        if (kill && (best < 0 || now[i] < now[best])) best = i;
        if (!kill && later[i] <= D) soon = true;
      } else if (kill && env.hp[i] < env.max[i] / 2 && (deny < 0 || now[i] < now[deny])) deny = i;
    }
    return best >= 0 ? best : soon ? -1 : deny;
  };
}
const RULES = {
  'просто бить подряд': (env) => { for (let i = SIDE; i < C; i++) if (env.hp[i] > 0) return i; return -1; },
  'наш бот на правилах': rule(false),
  'правила с точным временем ударов': rule(true),
};

function evaluate(policy, waves, seed) {
  const env = new Lane();
  let last = 0, deny = 0, foes = 0, own = 0;
  for (let w = 0; w < waves; w++) {
    env.reset(seed + w).play(policy);
    last += env.last; deny += env.deny; foes += env.foes; own += env.own;
  }
  return { last: last / foes, deny: deny / own };
}

module.exports = { Lane, RULES, evaluate, C, SIDE, FEATURES, LOOK };
