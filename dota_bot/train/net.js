// Крошечная сеть. Каждый крип проходит через одни и те же веса,
// поэтому число и порядок крипов не важны. Ответ: в кого стрелять или ждать.
'use strict';
const { C, FEATURES: F } = require('./sim');
const H = 12;
const SIZE = (F + 1) * H + (3 * H + 1) * H + (H + 1) + (2 * H + 1);

// Быстрая замена tanh. Точно такая же в bots/brain.lua.
function squash(v) {
  if (v >= 3) return 1;
  if (v <= -3) return -1;
  const q = v * v;
  return (v * (27 + q)) / (27 + 9 * q);
}

function makePolicy(w) {
  const h = new Float64Array(C * H), mean = new Float64Array(H), max = new Float64Array(H), common = new Float64Array(H);
  const B = (F + 1) * H, O = B + (3 * H + 1) * H, W = O + H + 1;
  return (env) => {
    const x = env.observe(), hp = env.hp;
    let n = 0;
    mean.fill(0); max.fill(-1);
    for (let i = 0; i < C; i++) {
      if (hp[i] <= 0) continue;
      n++;
      for (let a = 0, p = 0; a < H; a++, p++) {
        let s = 0;
        for (let k = i * F, end = k + F; k < end; k++) s += w[p++] * x[k];
        s = h[i * H + a] = squash(s + w[p]);
        mean[a] += s;
        if (s > max[a]) max[a] = s;
      }
    }
    if (!n) return -1;
    let wait = w[W + 2 * H], best = -1;
    for (let a = 0; a < H; a++) { mean[a] /= n; wait += w[W + a] * mean[a] + w[W + H + a] * max[a]; }
    // Часть, одинаковая для всех крипов, считается один раз.
    for (let b = 0; b < H; b++) {
      const p = B + b * (3 * H + 1);
      let s = w[p + 3 * H];
      for (let a = 0; a < H; a++) s += w[p + H + a] * mean[a] + w[p + 2 * H + a] * max[a];
      common[b] = s;
    }
    for (let i = 0; i < C; i++) {
      if (hp[i] <= 0) continue;
      let score = w[O + H];
      for (let b = 0; b < H; b++) {
        const p = B + b * (3 * H + 1), q = i * H;
        let s = common[b];
        for (let a = 0; a < H; a++) s += w[p + a] * h[q + a];
        score += w[O + b] * squash(s);
      }
      if (score > wait) { wait = score; best = i; }
    }
    return best;
  };
}
module.exports = { makePolicy, squash, SIZE, H };
