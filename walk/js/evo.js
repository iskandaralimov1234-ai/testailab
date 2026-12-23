// Обучение: CMA-ES с раздельными масштабами. Каждое поколение — 50 вариантов мозга
// вокруг «среднего» мозга. Среднее сдвигается к тем, кто прошёл дальше, а разброс
// каждого веса растёт там, где перемены помогают, и сжимается там, где мешают.
import { Walker, plan, genomeSize } from './body.js';

export const POP = 50, GENS = 100, DUEL = 60, SHOW = 180; // на поле бегут до падения, но не дольше 3 минут
const START = .35, Q = 32, CHUNK = 4;
const snap = (v) => Math.max(-127, Math.min(127, Math.round(v * Q))) / Q; // вес помещается в 1 байт ссылки

export function trial(design, P, w, cond, limit) {
  const k = new Walker(design, P, w, cond, limit); while (!k.dead) k.frame();
  return [k.dist + (k.dead === 'fell' ? 0 : .3) + Math.min(k.t, 6) * .04, k.dist, k.t100];
}

// Пробные забеги идут на всех ядрах сразу. Если это недоступно, считаем сами понемногу.
class Pool {
  constructor() {
    this.free = []; this.queue = []; this.wait = new Map(); this.id = 0; this.size = 0;
    if (typeof Worker === 'undefined') return;
    const n = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 1));
    for (let i = 0; i < n; i++) {
      try {
        const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
        w.onmessage = ({ data }) => { this.free.push(w); const f = this.wait.get(data.id); this.wait.delete(data.id); f?.(data.res); this.pump(); };
        w.onerror = () => this.fail();
        this.free.push(w); this.size++;
      } catch { /* останется счёт без помощников */ }
    }
  }
  fail() { // помощники не запустились: доделываем начатое здесь
    if (!this.size) return;
    this.size = 0; this.queue = []; const all = [...this.wait.values()]; this.wait.clear(); for (const f of all) f(null);
  }
  pump() { while (this.free.length && this.queue.length) this.free.pop().postMessage(this.queue.shift()); }
  async run(design, P, cond, list, limit) {
    const parts = []; for (let i = 0; i < list.length; i += CHUNK) parts.push(list.slice(i, i + CHUNK));
    const out = await Promise.all(parts.map((ws) => (this.size ? new Promise((ok) => { const id = ++this.id; this.wait.set(id, ok); this.queue.push({ id, design, cond, ws, limit }); this.pump(); }) : null)));
    for (let i = 0; i < parts.length; i++) if (!out[i]) { out[i] = parts[i].map((w) => trial(design, P, w, cond, limit)); if (typeof document !== 'undefined') await new Promise((ok) => setTimeout(ok)); }
    return out.flat();
  }
}
let pool;

export class Evolution {
  constructor(design, cond, rand = Math.random) {
    this.design = design; this.P = plan(design); this.cond = cond; this.r = rand; this.n = genomeSize(this.P);
    this.log = []; this.champs = []; this.ver = 0; this.mean = new Float64Array(this.n); this.elite = null;
    const n = this.n, mu = POP / 2, W = Array.from({ length: mu }, (_, i) => Math.log(mu + .5) - Math.log(i + 1)), S = W.reduce((a, b) => a + b);
    this.W = W.map((v) => v / S);
    const me = 1 / this.W.reduce((a, v) => a + v * v, 0), boost = (n + 2) / 3, cs = (me + 2) / (n + me + 5);
    const c1 = Math.min(.5, boost * 2 / ((n + 1.3) ** 2 + me));
    this.k = { me, cs, ds: 1 + 2 * Math.max(0, Math.sqrt((me - 1) / (n + 1)) - 1) + cs, cc: (4 + me / n) / (n + 4 + 2 * me / n), c1, cm: Math.min(1 - c1, boost * 2 * (me - 2 + 1 / me) / ((n + 2) ** 2 + me)), chi: Math.sqrt(n) * (1 - 1 / (4 * n) + 1 / (21 * n * n)) };
    this.reset(); this.zero = Float64Array.from({ length: n }, () => snap(this.gauss() * START));
  }
  reset() { this.sig = 1; this.C = new Float64Array(this.n).fill(START * START); this.pc = new Float64Array(this.n); this.ps = new Float64Array(this.n); }
  gauss() { return Math.sqrt(-2 * Math.log(1 - this.r())) * Math.cos(6.283185307 * this.r()); }
  setCond(c) { this.cond = c; this.ver++; this.reset(); } // опыт остаётся, поиск снова широкий

  // Сколько этот бегун пройдёт на поле, где нет двадцати секунд
  async far(w, cond) { return (await (pool ??= new Pool()).run(this.design, this.P, cond, [w], SHOW))[0][1]; }

  // Кого выставить на 100 метров: из первых ста поколений тот, кто добежит быстрее, а если никто, то дальше всех
  async pick(cond) {
    const list = [...new Set(this.champs.slice(0, GENS).map((c) => c.w))], R = await (pool ??= new Pool()).run(this.design, this.P, cond, list, DUEL);
    return list[R.map(([, d, s], i) => [s ? 1000 - s : d, i]).sort((a, b) => b[0] - a[0])[0][1]];
  }

  // Одно поколение. Вернёт лучшего или null, если за это время сменилась трасса
  async step() {
    const { n, C, W, k } = this, ver = this.ver, old = this.mean;
    const X = Array.from({ length: POP }, () => Float64Array.from(old, (v, i) => snap(v + this.sig * Math.sqrt(C[i]) * this.gauss())));
    if (this.elite) X[POP - 1] = this.elite;
    const res = await (pool ??= new Pool()).run(this.design, this.P, this.cond, X);
    if (ver !== this.ver) return null;
    const R = X.map((w, i) => ({ w, f: res[i][0], dist: res[i][1] })).sort((a, b) => b.f - a.f), top = R[0];
    this.elite = top.w; this.log.push(top.dist);
    const champ = { gen: this.log.length, w: top.w, dist: top.dist, cond: this.cond }; this.champs.push(champ);
    const m = this.mean = new Float64Array(n), { ps, pc } = this; let q = 0;
    for (let i = 0; i < n; i++) {
      let s = 0, z = 0; for (let j = 0; j < W.length; j++) { const v = R[j].w[i]; s += W[j] * v; z += W[j] * ((v - old[i]) / this.sig) ** 2; }
      m[i] = s; const y = (s - old[i]) / this.sig;
      ps[i] = (1 - k.cs) * ps[i] + Math.sqrt(k.cs * (2 - k.cs) * k.me) * y / Math.sqrt(C[i]); q += ps[i] ** 2;
      pc[i] = (1 - k.cc) * pc[i] + Math.sqrt(k.cc * (2 - k.cc) * k.me) * y;
      C[i] = Math.max(1e-5, (1 - k.c1 - k.cm) * C[i] + k.c1 * pc[i] ** 2 + k.cm * z);
    }
    this.sig = Math.max(.05, Math.min(3, this.sig * Math.exp(Math.min(1, k.cs / k.ds * (Math.sqrt(q) / k.chi - 1)))));
    return champ;
  }
}
