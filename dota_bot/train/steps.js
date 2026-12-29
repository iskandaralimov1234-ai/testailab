// Обучение с нуля, где оценивается каждое решение, а не бой целиком (PPO, как у OpenAI Five). Играет только сам с собой.
// Сеть и её размер те же, что в боте: 27 входов, 24 нейрона, 6 решений. Добивание крипов он уже выучил сам, эти веса берутся готовыми и не меняются.
// Вторая сеть (судья) нужна только в обучении: предсказывает, чем кончится бой, и решение хорошее, если вышло лучше предсказания.
// Соперники: он сам нынешний, чемпион и прежние версии; часть боёв соперник ошибается. Раз в STEP шагов новичок дерётся с чемпионом, дальше чемпионом идёт победитель.
// Запуск: node steps.js [шагов] [файл] [потоков] [откуда взять добивание]. Если файл есть, продолжает с него.
'use strict';
const fs = require('fs'), path = require('path');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const { Duel, ruleBrain, netBrain, beats, DUEL_SIZE, INPUTS: I, HIDDEN: H, MODES: M, GAME } = require('./duel');
const { makePolicy, squash, SIZE } = require('./net');

const VI = 2 * I + 3, VH = 32, VALUE_SIZE = (VI + 1) * VH + VH + 1, ALL = DUEL_SIZE + VALUE_SIZE;
const FIGHTS = 160, EPOCHS = 2, PARTS = 6, CLIP = 0.2, STEP = 25, PAST = 40, PASS = 0.52, ERR = 0.07, S = 8;
const HORIZON = 40, TRACE = 0.97;                                             // на сколько секунд вперёд смотрит; как далеко назад делится заслуга
const PAY = { last: 0.4, deny: 0.15, kill: 4, death: 2, health: 2 };          // очки; здоровье считается по формуле OpenAI: чем его меньше, тем оно дороже
const STARTS = [0, 0, 4, 4, 4, 1, 2, 3, 3];                                   // 0 обычный бой, 1 ранен он, 2 ранен соперник, 3 ранены оба, 4 поздний
const slope = (v) => { if (v >= 3 || v <= -3) return 0; const q = v * v, a = (q - 9) / (3 + q); return a * a / 9; }; // производная squash
const life = (h) => { const x = Math.max(0, h.hp) / h.max; return (x + 1 - (1 - x) ** 4) / 2; };
const worth = (me, foe) => PAY.last * (me.last - foe.last) + PAY.deny * (me.deny - foe.deny) + PAY.kill * me.kills - PAY.death * me.deaths + PAY.health * (life(me) - life(foe));

// Вероятности решений. Недоступные способности исключены, как в боте.
function chances(w, x, at, h, p) {
  for (let a = 0; a < H; a++) { const o = a * (I + 1); let s = w[o + I]; for (let k = 0; k < I; k++) s += w[o + k] * x[at + k]; h[a] = s; h[H + a] = squash(s); }
  let top = -Infinity, sum = 0;
  for (let m = 0; m < M; m++) {
    if (m >= 4 && x[at + 16 + m] <= 0) { p[m] = -Infinity; continue; }
    const o = (I + 1) * H + m * (H + 1); let s = w[o + H]; for (let a = 0; a < H; a++) s += w[o + a] * h[H + a];
    p[m] = s; if (s > top) top = s;
  }
  for (let m = 0; m < M; m++) sum += p[m] = p[m] === -Infinity ? 0 : Math.exp(p[m] - top);
  for (let m = 0; m < M; m++) p[m] /= sum;
}
function judge(w, x, at, h) {
  let v = w[DUEL_SIZE + VALUE_SIZE - 1];
  const out = DUEL_SIZE + (VI + 1) * VH;
  for (let a = 0; a < VH; a++) { const o = DUEL_SIZE + a * (VI + 1); let s = w[o + VI]; for (let k = 0; k < VI; k++) s += w[o + k] * x[at + k]; h[a] = s; h[VH + a] = squash(s); v += w[out + a] * h[VH + a]; }
  return v;
}
// Ошибка и её производная для одного решения. x: входы судьи, первые I из них входы самой сети.
function learn(w, g, x, at, act, old, adv, ret, ent, z) {
  chances(w, x, at, z.h, z.p);
  const p = z.p, ratio = p[act] / old, push = (adv > 0 && ratio > 1 + CLIP) || (adv < 0 && ratio < 1 - CLIP) ? 0 : adv * ratio;
  let e = 0;
  for (let m = 0; m < M; m++) if (p[m] > 0) e -= p[m] * Math.log(p[m]);
  z.back.fill(0);
  for (let m = 0; m < M; m++) {
    if (p[m] === 0) continue;
    const d = -push * ((m === act ? 1 : 0) - p[m]) + ent * p[m] * (Math.log(p[m]) + e), o = (I + 1) * H + m * (H + 1);
    for (let a = 0; a < H; a++) { g[o + a] += d * z.h[H + a]; z.back[a] += d * w[o + a]; }
    g[o + H] += d;
  }
  for (let a = 0; a < H; a++) { const d = z.back[a] * slope(z.h[a]), o = a * (I + 1); if (d === 0) continue; for (let k = 0; k < I; k++) g[o + k] += d * x[at + k]; g[o + I] += d; }
  const v = judge(w, x, at, z.j), miss = v - ret, out = DUEL_SIZE + (VI + 1) * VH;
  g[ALL - 1] += miss;
  for (let a = 0; a < VH; a++) { g[out + a] += miss * z.j[VH + a]; const d = miss * w[out + a] * slope(z.j[a]), o = DUEL_SIZE + a * (VI + 1); if (d === 0) continue; for (let k = 0; k < VI; k++) g[o + k] += d * x[at + k]; g[o + VI] += d; }
  z.loss = -Math.min(ratio * adv, Math.max(1 - CLIP, Math.min(1 + CLIP, ratio)) * adv) - ent * e + miss * miss / 2; z.ent = e; z.miss = miss;
}
const desk = () => ({ h: new Float64Array(2 * H), p: new Float64Array(M), back: new Float64Array(H), j: new Float64Array(2 * VH), loss: 0, ent: 0, miss: 0 });
const begin = (g, start, side) => { if (start === 4) g.late(); else if (start === 3) g.clash(); else if (start) g.wound(start === 1 ? side : 1 - side); };

if (!isMainThread) {
  const { me: id, w, grad, pool, creep, exams } = workerData, game = new Duel(), z = desk(), policy = makePolicy(creep), styles = ruleBrain(null, true);
  const MAX = 90000, X = new Float32Array(MAX * VI), A = new Uint8Array(MAX), P = new Float32Array(MAX), T = new Float32Array(MAX), R = new Float32Array(MAX), V = new Float32Array(MAX), ADV = new Float32Array(MAX), RET = new Float32Array(MAX), order = new Uint32Array(MAX);
  const f = new Float64Array(I), my = grad.subarray(id * (ALL + S), (id + 1) * (ALL + S));
  let n = 0, stop = 0;
  const look = (g, me, at) => { // судья видит обоих, сама сеть только своё
    const foe = g.heroes[1 - me.side];
    g.sense(me, f); X.set(f, at); g.sense(foe, f); X.set(f, at + I);
    X[at + 2 * I] = (g.age + g.t) / 400; X[at + 2 * I + 1] = foe.hp > 0 ? 0 : 1; X[at + 2 * I + 2] = foe.flee ? 1 : 0;
  };
  // Мозг, который пробует разные решения и записывает их. Следы двух сторон пишутся в разные куски памяти.
  const pupil = (from) => { const b = { from, n: 0, creep: policy, mode(g, me) {
    const i = b.from + b.n, foe = g.heroes[1 - me.side];
    look(g, me, i * VI); chances(w, X, i * VI, z.h, z.p);
    let q = g.dice(), m = 0; while (m < M - 1 && (q -= z.p[m]) > 0) m++;
    while (z.p[m] === 0) m--;
    A[i] = m; P[i] = z.p[m]; T[i] = g.t; R[i] = worth(me, foe); V[i] = judge(w, X, i * VI, z.j); b.n++;
    return m;
  } }; return b; };
  const close = (b, side) => { // у каждого решения: насколько вышло лучше, чем ждал судья
    if (!b.n) return;
    const end = b.from + b.n, me = game.heroes[side];
    look(game, me, end * VI);
    let next = judge(w, X, end * VI, z.j), worthNext = worth(me, game.heroes[1 - side]), t = game.t, a = 0;
    for (let i = end - 1; i >= b.from; i--) {
      const keep = Math.exp(-(t - T[i]) / HORIZON), d = worthNext - R[i] + keep * next - V[i];
      a = d + keep * TRACE * a; ADV[i] = a; RET[i] = a + V[i]; next = V[i]; worthNext = R[i]; t = T[i];
    }
    n = end;
  };
  const ops = {
    roll({ fights, past, champ }) {
      n = stop = 0;
      for (let k = 0; k < fights && n < MAX - 2200; k++) {
        const side = k & 1, kind = Math.random(), err = Math.random() < 0.45, start = STARTS[Math.floor(Math.random() * STARTS.length)];
        game.reset(Math.floor(Math.random() * 4e9), true); game.dice = Math.random; begin(game, start, side);
        if (err) game.sloppy(1 - side, 0.03 + 0.1 * Math.random());
        const a = pupil(n), self = kind < 0.6, slot = kind < 0.75 ? champ : Math.floor(Math.random() * past), b = self ? pupil(n + 1001) : netBrain(pool.subarray(slot * DUEL_SIZE, (slot + 1) * DUEL_SIZE), policy);
        game.play(side ? b : a, side ? a : b);
        close(a, side);
        if (self && !err) { // вторая сторона тоже он: сдвигаем её след вплотную к первому
          const to = n, m = b.n; close(b, 1 - side);
          X.copyWithin(to * VI, b.from * VI, (b.from + m) * VI); for (const q of [A, P, ADV, RET]) q.copyWithin(to, b.from, b.from + m);
          n = to + m;
        }
      }
      let s = 0, q = 0; for (let i = 0; i < n; i++) { s += ADV[i]; q += ADV[i] * ADV[i]; order[i] = i; }
      return { n, s, q };
    },
    grad({ part, mean, dev, ent }) {
      if (part === 0) for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)), t = order[i]; order[i] = order[j]; order[j] = t; }
      my.fill(0);
      const from = Math.floor(n * part / PARTS), to = Math.floor(n * (part + 1) / PARTS);
      for (let k = from; k < to; k++) { const i = order[k]; learn(w, my, X, i * VI, A[i], P[i], (ADV[i] - mean) / dev, RET[i], ent, z); my[ALL + 1] += z.ent; my[ALL + 2] += z.miss * z.miss; }
      my[ALL] = to - from;
    },
    exam({ from, step, count }) { // здесь он не пробует, а делает лучшее, как в боте
      const brains = new Map(), get = (i) => { if (i === -1) return styles; if (!brains.has(i)) brains.set(i, netBrain(i === -2 ? w.slice(0, DUEL_SIZE) : pool.slice(i * DUEL_SIZE, (i + 1) * DUEL_SIZE), policy)); return brains.get(i); };
      for (let j = from; j < count; j += step) {
        const e = j * 16, who = get(exams[e]), rival = get(exams[e + 1]), side = exams[e + 3];
        game.reset(exams[e + 2], exams[e + 1] !== -1); begin(game, exams[e + 4], side); if (exams[e + 5]) game.sloppy(1 - side, exams[e + 5]);
        game.play(side ? rival : who, side ? who : rival);
        const h = game.heroes[side]; exams.set([beats(game, side) ? 1 : 0, h.kills, h.deaths, h.last, h.deny, h.rains, h.ults, h.dealt], e + 8);
      }
    },
  };
  parentPort.on('message', (m) => parentPort.postMessage(ops[m.op](m) || 0));
} else if (require.main === module) main();

async function main() {
  const steps = Number(process.argv[2] || 600), file = path.resolve(__dirname, process.argv[3] || 'steps.json'), N = Number(process.argv[4] || 5), source = path.resolve(__dirname, process.argv[5] || 'scratch.json');
  const shared = (n) => new Float64Array(new SharedArrayBuffer(n * 8));
  const w = shared(ALL), grad = shared(N * (ALL + S)), pool = shared((PAST + 1) * DUEL_SIZE), creep = shared(SIZE), exams = shared(2000 * 16), CHAMP = PAST;
  const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
  const saved = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { gen: 0, best: 0, log: [], snaps: [], m: null, v: null };
  const { log, snaps } = saved, slot = (i) => pool.subarray(i * DUEL_SIZE, (i + 1) * DUEL_SIZE);
  creep.set((saved.weights || JSON.parse(fs.readFileSync(source, 'utf8')).weights).slice(0, SIZE));
  if (saved.net) w.set(saved.net);
  else for (let i = 0; i < ALL; i++) w[i] = i < (I + 1) * H ? gauss() / Math.sqrt(I) : i < DUEL_SIZE ? 0.01 * gauss() : i < DUEL_SIZE + (VI + 1) * VH ? gauss() / Math.sqrt(VI) : 0.01 * gauss();
  const m = Float64Array.from(saved.m || new Float64Array(ALL)), v = Float64Array.from(saved.v || new Float64Array(ALL));
  let best = saved.best, past = 0, turns = saved.turns || 0, gate = null;
  slot(CHAMP).set(saved.champ || w.subarray(0, DUEL_SIZE));
  for (const s of (saved.old || [])) slot(past++).set(s);
  if (!past) slot(past++).set(w.subarray(0, DUEL_SIZE));
  const workers = Array.from({ length: N }, (_, me) => new Worker(__filename, { workerData: { me, w, grad, pool, creep, exams } }));
  for (const k of workers) k.on('error', (e) => { throw e; });
  const all = (make) => Promise.all(workers.map((k, i) => new Promise((ok) => { k.once('message', ok); k.postMessage(make(i)); })));
  const exam = async (who, foe, count, start = 0, slips = 0) => { // start -1: вперемешку обычные, поздние и стычки
    const seed = Math.floor(Math.random() * 2e9), r = Array(8).fill(0);
    for (let k = 0; k < count; k++) exams.set([who, foe, seed + (k >> 1), foe === -1 ? 0 : k & 1, start < 0 ? [0, 4, 3][(k >> 1) % 3] : start, slips], k * 16);
    await all((i) => ({ op: 'exam', from: i, step: N, count }));
    for (let k = 0; k < count; k++) for (let q = 0; q < 8; q++) r[q] += exams[k * 16 + 8 + q] / count;
    return r;
  };
  const t0 = Date.now() - (log.length ? log.at(-1).sec * 1000 : 0), round = (a) => Array.from(a, (x) => Number(x.toPrecision(6)));
  const measure = async (gen, more) => {
    const back = snaps.length ? log.findLastIndex((p) => p.gen <= Math.max(0, gen - 200)) : -1;
    const keep = slot(0).slice(); // место 0 на время проверки занимает он же, каким был 200 шагов назад
    if (back >= 0) slot(0).set(snaps[back].slice(SIZE));
    const old = back >= 0 ? await exam(-2, 0, 160) : [0.5]; slot(0).set(keep);
    const self = await exam(-2, -2, 160), late = await exam(-2, CHAMP, 160, 4), clash = await exam(-2, CHAMP, 160, 3), err = await exam(-2, -2, 300, 0, ERR), rules = await exam(-2, -1, 160);
    log.push({ gen, sec: Math.round((Date.now() - t0) / 1000), pastWins: old[0], ruleWins: rules[0], ruleKills: rules[1], ruleDeaths: rules[2], best, gate, errWins: err[0], errKills: err[1], errDeaths: err[2], lateWins: late[0], lateKills: late[1], lateDeaths: late[2], clashWins: clash[0], clashKills: clash[1], clashDeaths: clash[2], last: self[3], deny: self[4], kills: self[1], rains: self[5], ults: self[6], dealt: self[7], ...more });
    snaps.push([...round(creep), ...round(w.subarray(0, DUEL_SIZE))]);
    const p = log.at(-1), h = (x) => (100 * x).toFixed(0);
    console.log(`${p.sec} с  шаг ${gen} чемпион ${best} (бой за звание ${gate === null ? '-' : h(gate) + '%'}) | сам с собой: добил ${p.last.toFixed(1)}, убийств на 100 ${h(p.kills)} | второй ошибается: ${h(p.errKills)}/${h(p.errDeaths)} | себя прежнего ${h(p.pastWins)}% | правила ${h(p.ruleWins)}% ${h(p.ruleKills)}/${h(p.ruleDeaths)} | разброс решений ${(more.ent || 0).toFixed(2)} промах судьи ${(more.miss || 0).toFixed(2)}`);
    fs.writeFileSync(file, JSON.stringify({ gen, best, weights: [...round(creep), ...round(slot(CHAMP))], net: round(w), m: round(m), v: round(v), turns, champ: round(slot(CHAMP)), old: Array.from({ length: past }, (_, i) => round(slot(i))), log, snaps }));
  };
  if (!log.length) await measure(0, {});
  let ent = 0, miss = 0, seen = 0;
  for (let gen = saved.gen + 1; gen <= steps; gen++) {
    const left = 1 - gen / steps, rate = 1e-3 * (0.1 + 0.9 * left), calm = 0.01 * (0.1 + 0.9 * left);
    const got = await all(() => ({ op: 'roll', fights: Math.ceil(FIGHTS / N), past, champ: CHAMP })), n = got.reduce((a, g) => a + g.n, 0), mean = got.reduce((a, g) => a + g.s, 0) / n, dev = Math.sqrt(got.reduce((a, g) => a + g.q, 0) / n - mean * mean) + 1e-8;
    for (let e = 0; e < EPOCHS; e++) for (let part = 0; part < PARTS; part++) {
      await all(() => ({ op: 'grad', part, mean, dev, ent: calm }));
      let count = 0; for (let i = 0; i < N; i++) { const o = i * (ALL + S) + ALL; count += grad[o]; ent += grad[o + 1]; miss += grad[o + 2]; }
      seen += count; turns++;
      const g = new Float64Array(ALL); for (let i = 0; i < N; i++) for (let k = 0, o = i * (ALL + S); k < ALL; k++) g[k] += grad[o + k] / count;
      for (const [a, b] of [[0, DUEL_SIZE], [DUEL_SIZE, ALL]]) { let q = 0; for (let k = a; k < b; k++) q += g[k] * g[k]; q = Math.sqrt(q); if (!Number.isFinite(q)) throw new Error('обучение сломалось: не число'); if (q > 0.5) for (let k = a; k < b; k++) g[k] *= 0.5 / q; }
      const c1 = 1 - 0.9 ** turns, c2 = 1 - 0.999 ** turns;
      for (let k = 0; k < ALL; k++) { m[k] = 0.9 * m[k] + 0.1 * g[k]; v[k] = 0.999 * v[k] + 0.001 * g[k] * g[k]; w[k] -= rate * (m[k] / c1) / (Math.sqrt(v[k] / c2) + 1e-8); }
    }
    if (gen % STEP !== 0 && gen !== steps) continue;
    gate = (await exam(-2, CHAMP, 600, -1))[0];
    slot(past < PAST ? past++ : Math.floor(Math.random() * PAST)).set(w.subarray(0, DUEL_SIZE));
    if (gate >= PASS) { slot(CHAMP).set(w.subarray(0, DUEL_SIZE)); best = gen; }
    await measure(gen, { ent: ent / seen, miss: Math.sqrt(miss / seen) }); ent = miss = seen = 0;
  }
  await Promise.all(workers.map((k) => k.terminate()));
}
module.exports = { learn, chances, judge, desk, ALL, VI, I, M };
