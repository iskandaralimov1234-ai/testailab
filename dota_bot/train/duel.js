// Имитация дуэли на миде вдоль одной прямой: волны, башни, агр крипов, смерть и возвращение.
// Одна сеть (net.js) выбирает крипов, вторая (duel-net) решает: назад, стоять, вперёд, бить героя, шрапнель, ульта.
'use strict';
const { LOOK, FEATURES } = require('./sim');
const { squash } = require('./net');

const DT = 1 / 15, THINK = 3, N = 32, GAME = 180;
const TOWER = 1460, TOWER_RANGE = 700, BASE = 7000;
const INPUTS = 27, HIDDEN = 24, MODES = 6; // 0 назад, 1 стоять, 2 вперёд, 3 бить героя, 4 шрапнель, 5 ульта
const size = (i, h, m) => (i + 1) * h + (h + 1) * m;
const DUEL_SIZE = size(INPUTS, HIDDEN, MODES), OLD = [20, 16, 4]; // OLD: сеть без способностей, их за неё применяют правила

// Числа способностей Sniper из данных игры (OpenDota dotaconstants), по уровням способности.
const SHRAPNEL = { mana: 75, charges: 3, restore: 35, radius: [0, 400, 425, 450, 475], dps: [0, 30, 45, 60, 75], slow: [0, 0.10, 0.15, 0.20, 0.25], time: 10, delay: 1.2, point: 0.3 };
const ULT = { mana: 175, cool: 20, damage: 300, point: 2, speed: 2500 };
const HEADSHOT = { chance: 0.4, damage: [0, 20, 50, 80, 110], time: [0, 0.2, 0.3, 0.4, 0.5] };
const AIM = [0, 160, 240, 320, 400];
const MAGIC = 0.75;
// Сам Sniper: здоровье, урон и броня из силы и ловкости, как в игре (heroes.json оттуда же). Предметы: h.base и h.D0.
const SNIPER = { str: 19, strGain: 2, agi: 27, agiGain: 3.2, attack: 16 };
// Порядок прокачки: h меткий выстрел, s шрапнель, t дальность, u ульта. Последний стоит в bots/settings.lua, он чаще других.
const BUILDS = ['hshthuhttt', 'shshsushht', 'hsstsushhh'];
for (const b of BUILDS) for (const c of 'hst') if (b.split(c).length > 5) throw new Error(`в прокачке ${b} больше четырёх уровней ${c}`);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Линия глазами одного героя: до 5 ближайших крипов с каждой стороны, как в sim.js.
class View {
  constructor(game, me) {
    this.game = game; this.me = me;
    this.hp = new Float64Array(10); this.id = new Int32Array(10); this.f = new Float64Array(10 * FEATURES);
  }

  look() {
    const g = this.game, me = this.me;
    this.hp.fill(0);
    this.foes = this.own = 0;
    for (let s = 0; s < 2; s++) {
      let k = s === 0 ? 0 : 5;
      const end = k + 5;
      for (let i = 0; i < g.top; i++) {
        if (g.hp[i] <= 0 || (g.side[i] === me.side) !== (s === 0)) continue;
        const d = Math.abs(g.x[i] - me.x);
        if (d < 1200) s === 0 ? this.own++ : this.foes++;
        if (k < end && d <= me.range + 50) { this.hp[k] = g.hp[i]; this.id[k++] = i; }
      }
    }
    return this;
  }

  land(i) { return this.me.point + Math.abs(this.game.x[i] - this.me.x) / this.me.speed; }

  observe() {
    const g = this.game, me = this.me, f = this.f, D = me.D * 0.9 - me.spread;
    const foe = g.heroes[1 - me.side], rival = foe.hp > 0 && Math.abs(foe.x - me.x) < 1400 ? 1 : 0;
    for (let s = 0; s < 10; s++) {
      if (this.hp[s] <= 0) continue;
      const i = this.id[s], at = this.land(i), hp = g.hp[i] / D;
      let k = s * FEATURES;
      for (let a = 0; a < 6; a++) f[k + a] = g.hp[i];
      for (let j = 0; j < g.top; j++) {
        if (g.target[j] !== i || g.hp[j] <= 0 || g.angry[j] > g.t || Math.abs(g.x[j] - g.x[i]) > g.range[j]) continue;
        const wait = Math.max(0, g.next[j] - g.t) - at, spa = g.spa[j], dmg = g.dmg[j];
        for (let a = 0; a < 6; a++) if (LOOK[a] >= wait) f[k + a] -= dmg * (Math.floor((LOOK[a] - wait) / spa) + 1);
      }
      for (let a = 0; a < 6; a++, k++) f[k] = clamp(f[k] / D, -2, 12) / 4;
      f[k++] = Math.min(14, hp) / 4; f[k++] = g.hp[i] / g.max[i]; f[k++] = s < 5 ? 0 : 1; f[k++] = at;
      f[k++] = hp <= 1 ? 1 : 0; f[k++] = me.reload / 2;
      f[k++] = Math.min(5, this.foes) / 5; f[k++] = Math.min(5, this.own) / 5; f[k++] = rival;
    }
    return f;
  }
}

class Duel {
  constructor() {
    for (const k of ['x', 'hp', 'max', 'dmg', 'spa', 'next', 'range']) this[k] = new Float64Array(N);
    this.side = new Int32Array(N); this.target = new Int32Array(N); this.angry = new Float64Array(N);
  }

  // mirror: Sniper против Sniper, для боёв сети с собой. Иначе соперник случайный.
  reset(seed, mirror = false, build = -1) {
    const r = (this.r = random(seed)), u = (this.u = (a, b) => a + (b - a) * r());
    this.hp.fill(0); this.angry.fill(-1); this.t = 0; this.wave = 0; this.top = 0;
    this.towerNext = [0, 0]; this.zones = [];
    this.age = r() < 0.35 ? 0 : u(0, 330); // бой может начаться и позже, когда уже есть ульта
    // Охотник прыгает вплотную, оглушает и замедляет. Остальные стреляют и бьют заклинанием.
    const hunter = !mirror && r() < 0.6;
    const human = !mirror && r() < 0.5; // играет как сильный человек
    const hero = (side, sniper) => {
      const h = {
        side, dir: side ? -1 : 1, x: side ? 900 : -900, base: u(560, 760), hp: 0, max: 0, D0: sniper ? u(42, 54) : u(48, 66), D: 0, spread: 3,
        reload: sniper ? u(1.3, 1.7) : u(1.2, 1.7), point: sniper ? 0.17 : u(0.2, 0.45), speed: sniper ? 3000 : u(900, 1800),
        range: sniper ? u(550, 750) : (r() < 0.35 ? 150 : u(400, 700)), move: u(285, 330), regen: u(2, 5), armor: u(0.7, 0.85),
        ready: 0, fire: -1, aim: -1, mode: 1, flee: false, dead: 0, hurt: -9, provoke: -9, shots: [],
        nuke: sniper || r() < 0.2 ? 0 : u(70, 190), nukeRange: u(500, 900), nukeCool: u(7, 16), nukeReady: u(5, 60),
        sniper, level: 0, mana: 0, manaMax: 0, charges: SHRAPNEL.charges, refill: 0, ultReady: 0, cast: null, lastZone: -9,
        build: BUILDS[build >= 0 ? build : r() < 0.6 ? 2 : Math.floor(r() * BUILDS.length)], sh: 0, hs: 0, ult: 0, reach: u(540, 600),
        v: 0, slow: 0, slowTo: -1, stunTo: -1, hunt: -1, jumpReady: u(30, 70), stunReady: 0,
        slips: 0, slipTo: -1, slip: 1, fear: 0.28, flask: 1, healTo: -1, rains: 0, ults: 0, low: 1, last: 0, deny: 0, kills: 0, deaths: 0, dealt: 0, lost: 0,
      };
      if (hunter && !sniper) Object.assign(h, {
        hunter: true, base: u(640, 860), D0: u(54, 72), range: r() < 0.8 ? 150 : u(300, 500), move: u(295, 340), armor: u(0.62, 0.78),
        jump: r() < 0.7 ? u(600, 1200) : 0, jumpCool: u(8, 16), stun: r() < 0.75 ? u(1, 2.2) : 0, stunRange: u(250, 650), stunCool: u(8, 15),
        jumpReady: u(15, 45), nuke: u(110, 230), reload: u(1.0, 1.4),
        slowPower: u(0.15, 0.5), nerve: u(0.3, 0.55), brave: u(250, 750),
      });
      if (human && !sniper) {
        h.human = true; h.base *= 1.08; h.D0 *= 1.05; h.nuke = Math.max(h.nuke, u(120, 210)); h.nukeCool = u(6, 11);
        if (hunter) Object.assign(h, { jump: r() < 0.85 ? u(800, 1200) : 0, jumpReady: u(5, 25), jumpCool: u(7, 12), stunCool: u(7, 11), nerve: u(0.35, 0.5), brave: u(300, 600) });
      }
      h.max = h.hp = h.base; h.D = h.D0; this.grow(h); h.mana = h.manaMax;
      h.view = new View(this, h);
      return h;
    };
    this.heroes = [hero(0, true), hero(1, mirror)];
    // Характер соперника на правилах.
    this.style = { dodge: r() < 0.85, greedy: r(), gap: u(-150, 250), scared: u(0, 350), miss: u(0, 0.5) };
    if (human) Object.assign(this.style, { dodge: true, greedy: u(0.5, 1), gap: u(-80, 120), scared: u(100, 300), miss: u(0, 0.1) });
    return this;
  }

  // Рост с уровнями.
  grow(h) {
    const T = this.age + this.t, k = 1 + T / 400, was = h.max;
    if (h.sniper) {
      h.level = Math.min(10, 1 + Math.floor(T / 55));
      const agi = SNIPER.agi + SNIPER.agiGain * (h.level - 1), armor = agi / 6;
      h.max = 150 + (h.base - 560) * 0.75 + 22 * (SNIPER.str + SNIPER.strGain * (h.level - 1)); // 150-300 сверх силы: своё и предметы
      h.D = SNIPER.attack + agi + (h.D0 - 42) * k; h.armor = 1 - 0.06 * armor / (1 + 0.06 * armor);
    } else { h.max = h.base * k; h.D = h.D0 * k; }
    if (h.hp > 0) h.hp = Math.min(h.max, h.hp + h.max - was);
    if (!h.sniper) return;
    const learned = h.build.slice(0, h.level), count = (c) => learned.split(c).length - 1, full = h.manaMax;
    h.sh = count('s'); h.hs = count('h'); h.ult = count('u'); h.range = h.reach + AIM[count('t')];
    h.manaMax = 255 + 31 * (h.level - 1); h.mana += h.manaMax - full;
  }

  slowed(h, power, until) {
    if (this.t < h.slowTo && h.slow > power) return;
    h.slow = power; h.slowTo = until;
  }

  // Можно ли сейчас применить способность. Враг должен быть виден.
  canShrapnel(me, foe) {
    return me.sh > 0 && me.charges > 0 && me.mana >= SHRAPNEL.mana && this.t - me.lastZone > 1.5 && foe.hp > 0 && Math.abs(foe.x - me.x) < 1600 && this.covered(foe) < 2;
  }

  canUlt(me, foe) {
    return me.ult > 0 && me.mana >= ULT.mana && this.t >= me.ultReady && foe.hp > 0 && Math.abs(foe.x - me.x) < 1600;
  }

  // Сколько ещё секунд герой будет стоять под чужой шрапнелью.
  covered(h) {
    let left = 0;
    for (const z of this.zones) if (z.side !== h.side && Math.abs(h.x - z.x) < z.radius) left = Math.max(left, z.to - this.t);
    return left;
  }

  rain() {
    const t = this.t;
    let hit0 = false, hit1 = false;
    for (let k = this.zones.length - 1; k >= 0; k--) {
      const z = this.zones[k];
      if (t < z.from) continue;
      if (t >= z.to) { this.zones.splice(k, 1); continue; }
      const me = this.heroes[z.side], foe = this.heroes[1 - z.side];
      // Урон нескольких шрапнелей по одному врагу не складывается.
      if (!(z.side === 0 ? hit0 : hit1) && foe.hp > 0 && Math.abs(foe.x - z.x) < z.radius) { z.side === 0 ? (hit0 = true) : (hit1 = true); this.harm(foe, z.dps * MAGIC * DT, me); this.slowed(foe, z.slow, t + 2); }
      for (let i = 0; i < this.top; i++) {
        if (this.hp[i] <= 0 || this.side[i] === z.side || Math.abs(this.x[i] - z.x) >= z.radius) continue;
        if (this.zones.some((o, n) => n > k && o.side === z.side && t >= o.from && Math.abs(this.x[i] - o.x) < o.radius)) continue;
        this.hp[i] = Math.max(0, this.hp[i] - z.dps * DT);
        if (this.hp[i] === 0) me.last++;
      }
    }
  }

  // Бой с раненым: у обоих уже есть ульта, стоят ближе, у одного мало здоровья. side: кто ранен.
  wound(side) {
    this.age = this.u(280, 330);
    for (const h of this.heroes) {
      this.grow(h); h.hp = h.max; h.mana = h.manaMax; h.x = -h.dir * this.u(200, 700);
    }
    const h = this.heroes[side];
    h.hp = h.max * this.u(0.08, 0.5); h.flask = this.r() < 0.5 ? 1 : 0;
    return this;
  }

  // Поздний бой: ульта уже есть или вот-вот появится.
  late() {
    this.age = this.u(240, 420);
    for (const h of this.heroes) { this.grow(h); h.hp = h.max; h.mana = h.manaMax; }
    return this;
  }

  // Стычка: у обоих есть ульта, стоят ближе, здоровье у обоих неполное.
  clash() {
    this.wound(0);
    for (const h of this.heroes) { h.hp = h.max * this.u(0.3, 0.75); h.flask = this.r() < 0.5 ? 1 : 0; }
    return this;
  }

  // Герой ошибается, как человек: slips раз в секунду на 2-5 секунд забывает отойти, и убегает позже обычного.
  sloppy(side, slips) {
    const h = this.heroes[side];
    h.slips = slips; h.fear = this.u(0.08, 0.28);
    return this;
  }

  spawn() {
    this.wave++;
    for (let s = 0; s < 2; s++) for (let k = 0; k < 4; k++) {
      let i = 0;
      while (i < N && this.hp[i] > 0) i++;
      if (i === N) return;
      if (i >= this.top) this.top = i + 1;
      const ranged = k === 3;
      this.side[i] = s; this.x[i] = (s ? 1 : -1) * (2100 + (ranged ? 300 : k * 40));
      this.max[i] = this.hp[i] = ranged ? 300 : 550; this.dmg[i] = ranged ? this.u(18, 24) : this.u(15, 21);
      this.spa[i] = this.u(0.95, 1.05); this.next[i] = 0; this.range[i] = ranged ? 500 : 100 + k * 40;
      this.target[i] = -1; this.angry[i] = -1;
    }
  }

  predict(i, ahead) {
    let hp = this.hp[i];
    for (let j = 0; j < this.top; j++) {
      if (this.target[j] !== i || this.hp[j] <= 0 || this.target[j] !== i || this.angry[j] > this.t || Math.abs(this.x[j] - this.x[i]) > this.range[j]) continue;
      const wait = Math.max(0, this.next[j] - this.t);
      if (ahead >= wait) hp -= this.dmg[j] * (Math.floor((ahead - wait) / this.spa[j]) + 1);
    }
    return hp;
  }

  // Где стоят передние крипы стороны, глазами этой стороны (чем больше, тем ближе к врагу).
  front(side) {
    const d = side ? -1 : 1;
    let best = -Infinity;
    for (let i = 0; i < this.top; i++) if (this.hp[i] > 0 && this.side[i] === side) best = Math.max(best, this.x[i] * d);
    return best === -Infinity ? -700 : clamp(best, -2000, TOWER);
  }

  harm(hero, amount, by) {
    if (hero.hp <= 0) return;
    hero.hp -= amount; hero.lost += amount / hero.max; hero.low = Math.min(hero.low, Math.max(0, hero.hp) / hero.max); // low: до чего довели
    if (by) { by.dealt += amount / hero.max; hero.hurt = this.t; }
    if (hero.hp <= 0) {
      hero.hp = 0; hero.deaths++; hero.dead = this.t + 12 + this.t / 20; hero.aim = -1; hero.cast = null; hero.flee = false;
      if (by || this.t - hero.hurt < 8) this.heroes[1 - hero.side].kills++;
    }
  }

  creeps() {
    const t = this.t;
    for (let i = 0; i < this.top; i++) {
      if (this.hp[i] <= 0) continue;
      const s = this.side[i], d = s ? -1 : 1, foe = this.heroes[1 - s];
      if (this.angry[i] > t && foe.hp > 0 && Math.abs(foe.x - this.x[i]) < 600) {
        if (Math.abs(foe.x - this.x[i]) <= this.range[i]) {
          if (t >= this.next[i]) { this.next[i] = t + this.spa[i]; this.harm(foe, this.dmg[i], null); }
        } else this.x[i] += Math.sign(foe.x - this.x[i]) * 325 * DT;
        continue;
      }
      let j = this.target[i];
      if (j < 0 || this.hp[j] <= 0) {
        let near = Infinity, seen = 0;
        j = -1;
        for (let k = 0; k < this.top; k++) if (this.hp[k] > 0 && this.side[k] !== s) near = Math.min(near, Math.abs(this.x[k] - this.x[i]));
        if (near < 800) for (let k = 0; k < this.top; k++) {
          if (this.hp[k] > 0 && this.side[k] !== s && Math.abs(this.x[k] - this.x[i]) < near + 120 && this.r() * ++seen < 1) j = k;
        }
        this.target[i] = j;
      }
      if (j >= 0) {
        if (Math.abs(this.x[j] - this.x[i]) <= this.range[i]) {
          if (t >= this.next[i]) { this.next[i] = t + this.spa[i]; this.hp[j] = Math.max(0, this.hp[j] - this.dmg[i] - this.u(-2, 2)); }
        } else this.x[i] += d * 325 * DT;
      } else if (foe.hp > 0 && Math.abs(foe.x - this.x[i]) < 450) {
        if (Math.abs(foe.x - this.x[i]) > this.range[i]) this.x[i] += Math.sign(foe.x - this.x[i]) * 325 * DT;
        else if (t >= this.next[i]) { this.next[i] = t + this.spa[i]; this.harm(foe, this.dmg[i], null); }
      } else if (this.x[i] * d < TOWER - this.range[i]) this.x[i] += d * 325 * DT;
    }
    for (let s = 0; s < 2; s++) {
      if (t < this.towerNext[s]) continue;
      const x = s ? TOWER : -TOWER, foe = this.heroes[1 - s];
      const heroIn = foe.hp > 0 && Math.abs(foe.x - x) < TOWER_RANGE;
      let j = -1;
      for (let i = 0; i < this.top; i++) if (this.hp[i] > 0 && this.side[i] !== s && Math.abs(this.x[i] - x) < TOWER_RANGE && (j < 0 || Math.abs(this.x[i] - x) < Math.abs(this.x[j] - x))) j = i;
      if (heroIn && (j < 0 || t - foe.provoke < 2)) this.harm(foe, 75, null);
      else if (j >= 0) this.hp[j] = Math.max(0, this.hp[j] - 95);
      else continue;
      this.towerNext[s] = t + 1;
    }
  }

  // Входы дуэльной сети. Тот же порядок в bots/duel_brain.lua.
  sense(me, f) {
    const foe = this.heroes[1 - me.side], d = me.dir, dist = Math.abs(foe.x - me.x), seen = foe.hp > 0 && dist < 1600;
    let close = 0, own = 0, foes = 0, reach = 1;
    for (let i = 0; i < this.top; i++) {
      if (this.hp[i] <= 0) continue;
      const q = Math.abs(this.x[i] - me.x);
      if (this.side[i] === me.side) { if (q < 1200) own++; continue; }
      if (q < 500) close++;
      if (q < 1200) { foes++; if (this.hp[i] < me.D * 2) reach = Math.min(reach, (q - me.range) / 1000); }
    }
    f[0] = me.hp / me.max;
    f[1] = seen ? foe.hp / foe.max : 1;
    f[2] = seen ? 1 : 0;
    f[3] = seen ? dist / 1000 : 1.6;
    f[4] = seen ? (me.range - dist) / 1000 : -1;
    f[5] = seen ? (foe.range - dist) / 1000 : -1;
    f[6] = seen ? Math.min(2, foe.hp / (me.D * foe.armor) / 10) : 2;
    f[7] = seen ? Math.min(2, me.hp / (foe.D * me.armor) / 10) : 2;
    f[8] = clamp((me.x * d - this.front(me.side)) / 1000, -2, 2);
    f[9] = clamp((TOWER - me.x * d) / 1000, 0, 1.5);
    f[10] = clamp((me.x * d + TOWER) / 1000, 0, 1.5);
    f[11] = Math.min(5, close) / 5; f[12] = Math.min(5, own) / 5; f[13] = Math.min(5, foes) / 5;
    f[14] = clamp((me.ready - this.t) / me.reload, 0, 1);
    f[15] = clamp(reach, -1, 1);
    f[16] = this.t - me.hurt < 2 ? 1 : 0;
    f[17] = this.t < me.slowTo ? 1 - me.slow : 1;                                   // замедлен ли я
    f[18] = seen ? clamp((foe.v * Math.sign(me.x - foe.x)) / 400, -1.5, 1.5) : 0;   // как быстро он идёт на меня
    f[19] = seen ? clamp((foe.move - me.move) / 100, -1, 1) : 0;                    // кто быстрее
    f[20] = this.canShrapnel(me, foe) ? me.charges / 3 : 0;
    f[21] = this.canUlt(me, foe) ? 1 : 0;
    f[22] = me.manaMax ? me.mana / me.manaMax : 0;
    f[23] = this.covered(me) > 0 ? 1 : 0;                                           // я под чужой шрапнелью
    f[24] = seen ? this.covered(foe) / 10 : 0;                                      // враг под моей
    f[25] = seen && me.ult ? Math.min(2, (ULT.damage * MAGIC) / foe.hp) / 2 : 0;    // больше 0.5: ульта убьёт
    f[26] = me.sh / 4;
    return f;
  }

  act(me, brain) {
    if (me.hp <= 0 || me.aim !== -1 || me.cast || this.t < me.stunTo) return;
    const foe = this.heroes[1 - me.side];
    if (me.slips && this.t >= me.slipTo && this.r() < me.slips * THINK * DT) { me.slipTo = this.t + this.u(2, 5); me.slip = this.r() < 0.5 ? 1 : 2; }
    const slip = this.t < me.slipTo;
    if (me.hp < me.max * me.fear && this.t >= me.hunt && !slip) me.flee = true;
    if (me.flee) {
      me.mode = 0;
      // Отступлением управляют правила: замедлить погоню.
      if (this.canShrapnel(me, foe) && Math.abs(foe.x - me.x) < 900 && this.t - me.hurt < 3) this.cast(me, 4, foe);
      return;
    }
    if (me.x * me.dir < -2300) { me.mode = 2; return; } // идём на линию
    let mode = brain.mode(this, me);
    if (slip && mode < me.slip) mode = me.slip; // вместо отхода стоит или лезет вперёд
    me.mode = mode;
    if (mode >= 4) { this.cast(me, mode, foe); return; }
    const ready = this.t >= me.ready, inRange = foe.hp > 0 && Math.abs(foe.x - me.x) <= me.range;
    if (mode === 3) {
      if (ready && inRange) {
        me.aim = -2; me.fire = this.t + me.point + this.u(0, 0.1); me.provoke = this.t;
        for (let i = 0; i < this.top; i++) if (this.hp[i] > 0 && this.side[i] !== me.side && Math.abs(this.x[i] - me.x) < 500) this.angry[i] = this.t + 2.3;
      } else me.mode = inRange ? 1 : me.hunter ? 4 : 2; // 4: гнаться за героем
      return;
    }
    if (mode !== 0 && ready) {
      const v = me.view.look();
      if (v.foes + v.own === 0) return;
      const s = brain.creep(v, this);
      if (s >= 5 || (s >= 0 && v.hp[s] < this.max[v.id[s]] / 2)) { me.aim = v.id[s]; me.fire = this.t + me.point + this.u(0, 0.1); }
    }
  }

  cast(me, mode, foe) {
    me.mode = 1;
    me.cast = mode === 4 ? { mode, at: this.t + SHRAPNEL.point, x: foe.x + foe.v * (SHRAPNEL.point + 1) } : { mode, at: this.t + ULT.point };
  }

  release(me, foe) {
    const t = this.t, c = me.cast;
    me.cast = null;
    if (c.mode === 4) {
      if (me.charges === SHRAPNEL.charges) me.refill = t + SHRAPNEL.restore;
      me.charges--; me.mana -= SHRAPNEL.mana; me.lastZone = t; me.rains++;
      this.zones.push({ side: me.side, x: c.x, radius: SHRAPNEL.radius[me.sh], dps: SHRAPNEL.dps[me.sh], slow: SHRAPNEL.slow[me.sh], from: t + SHRAPNEL.delay, to: t + SHRAPNEL.delay + SHRAPNEL.time });
    } else if (foe.hp > 0) {
      me.mana -= ULT.mana; me.ultReady = t + ULT.cool; me.ults++;
      me.shots.push({ at: t + Math.abs(foe.x - me.x) / ULT.speed, to: -3 });
    }
  }

  // Охотник в атаке: прыжок, потом оглушение и замедление.
  strike(me, foe) {
    const t = this.t, dist = Math.abs(foe.x - me.x);
    if (me.jump && t >= me.jumpReady && dist > me.range + 50 && dist < me.jump && this.r() < 0.15) {
      me.x = foe.x + Math.sign(me.x - foe.x) * 90; me.jumpReady = t + me.jumpCool;
    } else if (t >= me.stunReady && dist < me.stunRange && this.r() < 0.15) {
      me.stunReady = t + me.stunCool;
      if (me.stun) { foe.stunTo = t + me.stun; foe.aim = -1; foe.cast = null; }
      this.slowed(foe, me.slowPower, t + me.stun + 2.5);
      this.harm(foe, me.nuke * (1 + (this.age + t) / 300) * MAGIC, me);
    }
  }

  hero(me) {
    const was = me.x, t = this.t, foe = this.heroes[1 - me.side];
    if (me.hp <= 0) {
      if (t < me.dead) return;
      me.hp = me.max; me.mana = me.manaMax; me.x = -me.dir * BASE;
    }
    if (me.sniper) {
      me.mana = Math.min(me.manaMax, me.mana + (0.9 + 0.13 * me.level + (me.x * me.dir <= -BASE + 200 ? me.manaMax * 0.06 : 0)) * DT);
      if (me.charges < SHRAPNEL.charges && t >= me.refill) { me.charges++; me.refill = t + SHRAPNEL.restore; }
    }
    if (me.cast) {
      if (t >= me.cast.at) this.release(me, foe);
    } else if (me.aim !== -1) {
      if (t >= me.fire) {
        const to = me.aim === -2 ? foe : null, alive = to ? to.hp > 0 : this.hp[me.aim] > 0;
        if (alive) {
          me.shots.push({ at: t + Math.abs((to ? to.x : this.x[me.aim]) - me.x) / me.speed, to: me.aim });
          me.ready = me.fire - me.point + me.reload;
        }
        me.aim = -1;
      }
    } else if (t >= me.stunTo && me.mode !== 1 && me.mode !== 3) {
      const dir = me.mode === 4 ? Math.sign(foe.x - me.x) : (me.mode ? 1 : -1) * me.dir;
      me.x = clamp(me.x + dir * me.move * (t < me.slowTo ? 1 - me.slow : 1) * DT, -BASE, BASE);
    }
    if (me.hunter && t < me.hunt && t >= me.stunTo && foe.hp > 0) this.strike(me, foe);
    me.v = (me.x - was) / DT;
    if (me.x * me.dir <= -BASE + 200) { me.hp = Math.min(me.max, me.hp + me.max * 0.12 * DT); if (me.hp > me.max * 0.85) me.flee = false; }
    // Фласка: 390 здоровья за 13 секунд, полученный урон её сбивает.
    if (me.flask && me.hp < me.max * 0.5 && t - me.hurt > 3) { me.flask = 0; me.healTo = t + 13; }
    if (t - me.hurt < 0.1) me.healTo = -1;
    me.hp = Math.min(me.max, me.hp + (me.regen + (t < me.healTo ? 30 : 0)) * DT);
    for (let k = me.shots.length - 1; k >= 0; k--) {
      const s = me.shots[k];
      if (t < s.at) continue;
      me.shots.splice(k, 1);
      if (s.to === -3) { this.harm(foe, ULT.damage * MAGIC, me); continue; }
      const head = me.hs > 0 && this.r() < HEADSHOT.chance, power = me.D + this.u(-3, 3) + (head ? HEADSHOT.damage[me.hs] : 0);
      if (head && s.to === -2 && foe.hp > 0) { foe.x -= foe.dir * 50; this.slowed(foe, 0.95, t + HEADSHOT.time[me.hs]); }
      if (s.to === -2) { this.harm(foe, power * foe.armor, me); continue; }
      if (this.hp[s.to] <= 0) continue;
      this.hp[s.to] = Math.max(0, this.hp[s.to] - power * 0.9);
      if (this.hp[s.to] === 0) this.side[s.to] === me.side ? me.deny++ : me.last++;
    }
    if (me.nuke && !me.hunter && t >= me.nukeReady && foe.hp > 0 && Math.abs(foe.x - me.x) < me.nukeRange && this.r() < 0.02) {
      me.nukeReady = t + me.nukeCool; this.harm(foe, me.nuke * (1 + (this.age + t) / 300) * MAGIC, me);
    }
  }

  play(a, b) {
    for (let tick = 0; this.t < GAME; tick++) this.step(tick, a, b);
    return this;
  }

  step(tick, a, b) {
    if (this.t >= this.wave * 30) this.spawn();
    if (tick % 150 === 0) for (const h of this.heroes) this.grow(h);
    if (tick % THINK === 0) { this.act(this.heroes[0], a); this.act(this.heroes[1], b); }
    this.t += DT;
    this.creeps(); this.rain(); this.hero(this.heroes[0]); this.hero(this.heroes[1]);
  }
}

function exactCreep(miss) {
  return (v, g) => {
    if (miss && g.r() < miss) return -1;
    const me = v.me, D = me.D * 0.9 - me.spread;
    let best = -1, deny = -1, soon = false, bh = 0, dh = 0;
    for (let s = 0; s < 10; s++) {
      if (v.hp[s] <= 0) continue;
      const i = v.id[s], at = v.land(i), now = g.predict(i, at);
      if (now <= 0) continue;
      if (s >= 5) {
        if (now <= D) { if (best < 0 || now < bh) { best = s; bh = now; } } else if (g.predict(i, at + me.reload) <= D) soon = true;
      } else if (now <= D && g.hp[i] < g.max[i] / 2 && (deny < 0 || now < dh)) { deny = s; dh = now; }
    }
    return best >= 0 ? best : soon ? -1 : deny;
  };
}

// Способности на правилах, как в ability_item_usage_sniper.lua. 0: сейчас не нужно.
function ruleCast(g, me) {
  const foe = g.heroes[1 - me.side], dist = Math.abs(foe.x - me.x);
  if (g.canUlt(me, foe) && dist > 550 && ULT.damage * MAGIC >= foe.hp && !(dist <= me.range && me.D * foe.armor * 2 >= foe.hp)) return 5;
  if (g.canShrapnel(me, foe) && (foe.hp < foe.max * 0.5 || (me.mode === 3 && me.mana > me.manaMax * 0.6))) return 4;
  return 0;
}

// Правила из mode_laning_sniper.lua. С style это соперники разного характера.
function ruleBrain(creep, useStyle) {
  return {
    creep: creep || ((v, g) => exactCreep(g.style.miss)(v, g)),
    mode(g, me) {
      const spell = me.sniper ? ruleCast(g, me) : 0;
      if (spell) return spell;
      const foe = g.heroes[1 - me.side], x = me.x * me.dir, dist = foe.hp > 0 ? Math.abs(foe.x - me.x) : 9999, st = useStyle ? g.style : null;
      if (st && st.dodge && g.covered(me) > 0 && (g.t >= me.hunt || me.hp < me.max * 0.5)) { me.hunt = -1; return 0; } // выйти из-под шрапнели
      if (me.hunter && foe.hp > 0) {
        // Нападает, когда готовы способности или враг слаб, но не под его башней.
        const tower = TOWER - foe.x * me.dir < me.brave, ready = g.t >= me.stunReady && (!me.jump || g.t >= me.jumpReady);
        const reach = (me.jump || 450) + me.range, weak = foe.hp < foe.max * 0.5;
        if (g.t >= me.hunt && !tower && me.hp > me.max * me.nerve && ((ready && dist < reach) || (weak && dist < 1300)) && g.r() < 0.25) me.hunt = g.t + 7;
        if (tower || me.hp < me.max * 0.25) me.hunt = -1;
        if (g.t < me.hunt) return 3;
      }
      if (me.human && foe.hp > 0) {
        const near = dist <= me.range, hit = foe.D * me.armor, threat = hit * 2 + (foe.ult && g.t >= foe.ultReady && foe.mana >= ULT.mana ? ULT.damage * MAGIC : 0);
        if (me.hp < threat && dist < foe.range + 300) return 0;                                       // отходит, пока его не убили
        if (near && (foe.cast || foe.aim !== -1 || me.hp / me.max > foe.hp / foe.max + 0.15)) return 3; // бьёт, пока Sniper занят или слабее
      }
      if (TOWER - x < 900 - (st ? st.greedy * 150 : 0)) return 0;
      if (dist < (st ? st.scared : Math.min(foe.range + 150, 450)) && me.hp / me.max < foe.hp / foe.max + 0.2) return 0;
      let close = 0, soon = false;
      for (let i = 0; i < g.top; i++) if (g.hp[i] > 0 && g.side[i] !== me.side) {
        const q = Math.abs(g.x[i] - me.x);
        if (q < 500) close++;
        if (q < 1200 && g.hp[i] < me.D * 1.8) soon = true;
      }
      if (dist <= me.range && g.t >= me.ready && (st ? g.r() < st.greedy : !soon && close < 2)) return 3;
      const want = g.front(me.side) - Math.max(100, me.range - 50 + (st ? st.gap : 0));
      return x < want - 80 ? 2 : x > want + 80 ? 0 : 1;
    },
  };
}

// Старая сеть (OLD) узнаётся по числу весов: за неё способности применяют правила.
function netBrain(w, creep) {
  const old = w.length === size(...OLD), shape = old ? OLD : [INPUTS, HIDDEN, MODES];
  if (w.length !== size(...shape)) throw new Error(`весов ${w.length}, а нужно ${size(...shape)}`);
  const f = new Float64Array(INPUTS), h = new Float64Array(HIDDEN);
  return {
    creep,
    mode(g, me) {
      const spell = old ? ruleCast(g, me) : 0;
      if (spell) return spell;
      return forward(w, g.sense(me, f), h, shape);
    },
  };
}

// Недоступные способности (входы 20 и 21 равны нулю) сеть выбрать не может.
function forward(w, f, h, [I, H, M] = [INPUTS, HIDDEN, MODES]) {
  for (let a = 0; a < H; a++) {
    const p = a * (I + 1);
    let s = w[p + I];
    for (let k = 0; k < I; k++) s += w[p + k] * f[k];
    h[a] = squash(s);
  }
  let best = 0, top = -Infinity;
  for (let m = 0; m < M; m++) {
    if (m >= 4 && f[16 + m] <= 0) continue;
    const p = (I + 1) * H + m * (H + 1);
    let s = w[p + H];
    for (let a = 0; a < H; a++) s += w[p + a] * h[a];
    if (s > top) { top = s; best = m; }
  }
  return best;
}

// Счёт одной стороны: крипы, убийства, смерти и обмен ударами.
function points(g, side = 0) {
  const a = g.heroes[side], b = g.heroes[1 - side];
  const s = a.last + 0.35 * a.deny - 0.5 * b.last + 10 * (a.kills - a.deaths) + 4 * (a.dealt - a.lost);
  if (!Number.isFinite(s)) throw new Error('счёт не число: ошибка в имитации');
  return s;
}

// Кто победил: у кого больше убийств, при равенстве у кого больше очков. 1, если победила сторона side.
function beats(g, side) {
  const d = g.heroes[side].kills - g.heroes[1 - side].kills;
  return d ? d > 0 : points(g, side) > points(g, 1 - side);
}

module.exports = { beats, Duel, OLD, BUILDS, size, ruleBrain, netBrain, exactCreep, forward, points, DUEL_SIZE, INPUTS, HIDDEN, MODES, DT, GAME, TOWER };
