// Тело: узлы и кости (дерево), мышца в каждом суставе. Физика: жёсткие палочки (PBD).
import { sin, cos, atan2, squash, wrap, TAU, PI } from './dmath.js';

export const H = 1 / 240, SUB = 4, HIDDEN = 5, LIMIT = 20; // шаг, шагов на кадр, нейронов, секунд на забег
const G = 9.8, RANGE = 1.0, MIN = .65, R = 0.07;

// Готовые существа. n: узлы [x, y], b: кости [откуда, куда]. Узел 0 — голова.
export const PRESETS = {
  biped: { n: [[0, 1.72], [0, 1.02], [.16, .56], [.02, .1], [.24, .07], [-.1, .54], [-.3, .12], [-.08, .07]], b: [[0, 1], [1, 2], [2, 3], [3, 4], [1, 5], [5, 6], [6, 7]] },
  dog: { n: [[.98, 1.12], [.62, .84], [-.5, .84], [.76, .46], [.66, .07], [.5, .46], [.4, .07], [-.36, .46], [-.5, .07], [-.6, .46], [-.74, .07], [-.86, 1.08]], b: [[0, 1], [1, 2], [1, 3], [3, 4], [1, 5], [5, 6], [2, 7], [7, 8], [2, 9], [9, 10], [2, 11]] },
  ostrich: { n: [[.52, 1.7], [.34, 1.02], [-.36, .98], [.2, .6], [-.02, .12], [.22, .07], [-.1, .56], [-.34, .12], [-.1, .07]], b: [[0, 1], [1, 2], [1, 3], [3, 4], [4, 5], [1, 6], [6, 7], [7, 8]] },
  spider: { n: [[0, .95], [0, .62], [.45, .86], [.8, .07], [.22, .7], [.38, .07], [-.45, .86], [-.8, .07], [-.22, .7], [-.38, .07]], b: [[0, 1], [1, 2], [2, 3], [1, 4], [4, 5], [1, 6], [6, 7], [1, 8], [8, 9]] },
};

// Условия трассы
export function ground(c, x) {
  if (!c.hills || x < 3) return 0;
  const k = Math.min(1, (x - 3) / 12);
  return k * (.34 * sin(x * .62) + .2 * sin(x * 1.37 + 1) + .14);
}

// Разбор чертежа: суставы, стопы, массы
export function plan(d) {
  const N = d.n.length, B = d.b.length;
  const adj = d.n.map(() => []);
  d.b.forEach(([i, j], k) => { adj[i].push(k); adj[j].push(k); });
  // порядок от головы
  const parent = new Array(N).fill(-1), up = new Array(N).fill(-1), seen = [0], done = new Set([0]);
  for (let q = 0; q < seen.length; q++) for (const k of adj[seen[q]]) {
    const o = d.b[k][0] === seen[q] ? d.b[k][1] : d.b[k][0];
    if (!done.has(o)) { done.add(o); parent[o] = seen[q]; up[o] = k; seen.push(o); }
  }
  const len = d.b.map(([i, j]) => Math.sqrt((d.n[i][0] - d.n[j][0]) ** 2 + (d.n[i][1] - d.n[j][1]) ** 2));
  const mass = d.n.map((_, i) => .25 + adj[i].reduce((s, k) => s + len[k] * .9, 0) + (i === 0 ? .35 : 0));
  // сустав: p — общий узел, a — конец кости ближе к голове, b — конец следующей
  const joints = [];
  for (const o of seen) {
    if (parent[o] < 0) continue;
    const p = parent[o], a = parent[p] >= 0 ? parent[p] : d.b[adj[p][0]].find((v) => v !== p);
    if (a !== o) joints.push([p, a, o]);
  }
  const feet = d.n.map((_, i) => i).filter((i) => i && adj[i].length === 1);
  const M = mass.reduce((s, m) => s + m, 0);
  const im = Float64Array.from(mass, (m) => 1 / m), ea = Int32Array.from(d.b, (e) => e[0]), eb = Int32Array.from(d.b, (e) => e[1]);
  return { N, B, len: Float64Array.from(len), mass: Float64Array.from(mass), im, ea, eb, share: Float64Array.from(d.b, ([i, j]) => 1 / (im[i] + im[j])), jt: Int32Array.from(joints.flat()), joints, feet, M, inputs: joints.length * 2 + feet.length + 7 };
}
// веса: вход→скрытый, скрытый→выход, плюс частота внутренних часов
export const genomeSize = (P) => P.inputs * HIDDEN + (HIDDEN + 1) * P.joints.length + 1;

export class Walker {
  constructor(design, P, genome, cond, limit = LIMIT) {
    this.limit = limit; this.t100 = 0; // t100: время на отметке 100 м
    this.design = design; this.P = P; this.w = genome; this.c = cond;
    const { N, joints } = P;
    this.x = new Float64Array(N); this.y = new Float64Array(N);
    this.vx = new Float64Array(N); this.vy = new Float64Array(N);
    this.px = new Float64Array(N); this.py = new Float64Array(N);
    this.on = new Uint8Array(N); this.touch = new Uint8Array(N);
    this.push = new Float64Array(N); this.rest = Float64Array.from(joints, ([p, a, b]) => angle(design.n, p, a, b));
    this.ang = new Float64Array(joints.length); this.last = new Float64Array(joints.length);
    this.goal = new Float64Array(joints.length);
    this.inp = new Float64Array(P.inputs); this.hid = new Float64Array(HIDDEN); this.out = new Float64Array(joints.length);
    const kv = joints.map(([p, a, b]) => {
      const la = d2(design.n, p, a), lb = d2(design.n, p, b), m = P.mass;
      const I = 1 / (1 / (m[a] * la) + 1 / (m[b] * lb) + (1 / m[p]) * (1 / la + 1 / lb));
      return [Math.min(260, .12 * I / (H * H)), Math.min(9, .22 * I / H)];
    });
    this.kp = Float64Array.from(kv, (k) => k[0]); this.kd = Float64Array.from(kv, (k) => k[1]);
    this.neck = joints.length ? joints[0][0] : 1;
    this.tmax = P.M * G;
    let low = 1e9; for (const q of design.n) low = Math.min(low, q[1]);
    for (let i = 0; i < N; i++) { this.x[i] = design.n[i][0]; this.y[i] = design.n[i][1] - low + R; }
    this.x0 = this.cx(); this.t = 0; this.dist = 0; this.best = 0; this.bestT = 0; this.dead = null; this.step = 0; this.limp = 0;
    this.low = this.y[0] * MIN;
  }
  cx() { let s = 0; for (let i = 0; i < this.P.N; i++) s += this.x[i] * this.P.mass[i]; return s / this.P.M; }

  think() {
    const { joints, feet, inputs } = this.P, I = this.inp, w = this.w, J = joints.length;
    let k = 0;
    for (let j = 0; j < J; j++) { I[k++] = this.ang[j]; I[k++] = (this.ang[j] - this.last[j]) / (H * SUB) * .12; this.last[j] = this.ang[j]; }
    for (const f of feet) { I[k++] = this.touch[f] ? 1 : 0; this.touch[f] = 0; }
    const nb = this.neck;
    const dx = this.x[0] - this.x[nb], dy = this.y[0] - this.y[nb], L = Math.sqrt(dx * dx + dy * dy) || 1;
    I[k++] = dx / L; I[k++] = dy / L;
    I[k++] = this.vx[0] * .3; I[k++] = this.vy[0] * .3;
    const f = .6 + (w[w.length - 1] + 4) * .35; // 0.6–3.4 Гц
    I[k++] = sin(TAU * f * this.t); I[k++] = cos(TAU * f * this.t); I[k++] = 1;
    const hid = this.hid; let q = 0;
    for (let h = 0; h < HIDDEN; h++) { let s = 0; for (let i = 0; i < inputs; i++) s += I[i] * w[q++]; hid[h] = squash(s); }
    for (let j = 0; j < J; j++) { let s = w[q++]; for (let h = 0; h < HIDDEN; h++) s += hid[h] * w[q++]; this.out[j] = squash(s); this.goal[j] = this.out[j] * RANGE; }
  }

  // один кадр: 1/60 секунды
  frame() {
    if (this.dead && this.limp++ > 150) return; // забег окончен: мышцы выключены, тело падает
    const { N, B, len, im, jt, ea, eb, share } = this.P, J = jt.length / 3, { x, y, vx, vy, px, py, on, push, touch, ang, goal, rest, kp, kd, tmax, c } = this;
    const mu = c.ice ? .3 : 1.1, wind = c.wind ? -.8 * H : 0, hills = c.hills, top = mu / H;
    const alive = !this.dead;
    if (alive) this.think();
    for (let s = 0; s < SUB; s++) {
      for (let i = 0; i < N; i++) { vy[i] -= G * H; vx[i] += wind; }
      if (alive) for (let j = 0, q = 0; j < J; j++) {
        const p = jt[q++], a = jt[q++], b = jt[q++];
        const ax = x[a] - x[p], ay = y[a] - y[p], bx = x[b] - x[p], by = y[b] - y[p];
        const la = 1 / (ax * ax + ay * ay), lb = 1 / (bx * bx + by * by);
        const an = wrap(atan2(ax * by - ay * bx, ax * bx + ay * by) - rest[j]);
        ang[j] = an;
        const wa = (ax * (vy[a] - vy[p]) - ay * (vx[a] - vx[p])) * la, wb = (bx * (vy[b] - vy[p]) - by * (vx[b] - vx[p])) * lb;
        let T = kp[j] * (goal[j] - an) - kd[j] * (wb - wa);
        if (T > tmax) T = tmax; else if (T < -tmax) T = -tmax;
        const fb = T * H * lb, fa = -T * H * la;
        const bxf = -by * fb, byf = bx * fb, axf = -ay * fa, ayf = ax * fa;
        vx[b] += bxf * im[b]; vy[b] += byf * im[b];
        vx[a] += axf * im[a]; vy[a] += ayf * im[a];
        vx[p] -= (bxf + axf) * im[p]; vy[p] -= (byf + ayf) * im[p];
      }
      for (let i = 0; i < N; i++) { px[i] = x[i]; py[i] = y[i]; x[i] += vx[i] * H; y[i] += vy[i] * H; on[i] = 0; push[i] = 0; }
      for (let it = 0; it < 4; it++) {
        for (let k = 0; k < B; k++) {
          const i = ea[k], j = eb[k], dx = x[j] - x[i], dy = y[j] - y[i], q = (1 - len[k] / Math.sqrt(dx * dx + dy * dy + 1e-18)) * share[k];
          const a = q * im[i], b = q * im[j];
          x[i] += dx * a; y[i] += dy * a; x[j] -= dx * b; y[j] -= dy * b;
        }
        for (let i = 0; i < N; i++) {
          const g = (hills ? ground(c, x[i]) : 0) + (i ? R : .2);
          if (y[i] < g) { push[i] += g - y[i]; y[i] = g; on[i] = 1; touch[i] = 1; }
        }
      }
      for (let i = 0; i < N; i++) {
        let u = (x[i] - px[i]) / H, v = (y[i] - py[i]) / H;
        if (on[i]) { // трение не больше, чем прижимает опора
          const sl = hills ? (ground(c, x[i] + .02) - ground(c, x[i] - .02)) / .04 : 0, n = 1 / Math.sqrt(1 + sl * sl);
          const tx = n, ty = sl * n, vt = u * tx + v * ty, m = top * push[i];
          const dv = vt > m ? m : vt < -m ? -m : vt;
          u -= dv * tx; v -= dv * ty;
        }
        const v2 = u * u + v * v;
        if (v2 > 400) { const k = 20 / Math.sqrt(v2); u *= k; v *= k; }
        vx[i] = u; vy[i] = v;
      }
    }
    if (!alive) return;
    this.step++; this.t = this.step / 60;
    this.dist = this.cx() - this.x0; if (!this.t100 && this.dist >= 100) this.t100 = this.t;
    if (this.dist > this.best + .15) { this.best = this.dist; this.bestT = this.t; }
    if (y[0] - ground(this.c, x[0]) < this.low) this.dead = 'fell';
    else if (this.t >= this.limit) this.dead = 'time'; else if (this.t - this.bestT > 3.5) this.dead = 'stuck';
  }
}
const d2 = (n, a, b) => (n[a][0] - n[b][0]) ** 2 + (n[a][1] - n[b][1]) ** 2;
function angle(n, p, a, b) {
  const ax = n[a][0] - n[p][0], ay = n[a][1] - n[p][1], bx = n[b][0] - n[p][0], by = n[b][1] - n[p][1];
  return atan2(ax * by - ay * bx, ax * bx + ay * by);
}
