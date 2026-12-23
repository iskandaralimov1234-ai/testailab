import { ground } from './body.js';

export const INK = '#2b1640', SKY = '#ffc91f', FAM = ['#ff4a3a', '#ffffff', '#1f55e8', '#008f7a', '#dd2f9b', '#7b35ff'];
const DARK = ['#b52a20', '#cfc3da', '#143a9f', '#005f52', '#97186a', '#4e1bb0'];
const FACE = [INK, INK, '#fff', '#fff', '#fff', '#fff'];

// Какие кости на дальней стороне тела: в каждой развилке вторая, четвёртая ветка
const sides = new WeakMap();
function far(d) {
  if (sides.has(d)) return sides.get(d);
  const f = new Array(d.b.length).fill(false), used = new Set();
  const go = (v, deep) => {
    let c = 0; const kids = d.b.map((b, k) => [b, k]).filter(([b, k]) => !used.has(k) && b.includes(v));
    for (const [b, k] of kids) { used.add(k); f[k] = deep || (kids.length > 1 && c++ % 2 === 1); }
    for (const [b, k] of kids) go(b[0] === v ? b[1] : b[0], f[k]);
  };
  go(0, false); sides.set(d, f); return f;
}

// view: { s: пикселей в метре, ox, oy }
export function creature(g, d, X, Y, fam, view, { alpha = 1, dead = null, speed = 0, dots = false } = {}) {
  const { s, ox, oy } = view, px = (i) => ox + X[i] * s, py = (i) => oy - Y[i] * s, f = far(d);
  const light = FAM[fam], dark = DARK[fam], face = FACE[fam];
  g.globalAlpha = alpha; g.lineCap = g.lineJoin = 'round'; g.lineWidth = .14 * s;
  for (const pass of [true, false]) {
    g.strokeStyle = pass ? dark : light;
    g.beginPath();
    d.b.forEach(([i, j], k) => { if (f[k] === pass) { g.moveTo(px(i), py(i)); g.lineTo(px(j), py(j)); } });
    g.stroke();
  }
  if (dots) { g.fillStyle = INK; for (let i = 1; i < d.n.length; i++) { g.beginPath(); g.arc(px(i), py(i), .032 * s, 0, 7); g.fill(); } }
  // голова
  const x = px(0), y = py(0), r = .2 * s;
  g.fillStyle = light; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
  if (r > 5) {
    g.strokeStyle = g.fillStyle = face; g.lineWidth = Math.max(1.5, r * .13);
    for (const e of [.02, .52]) {
      const ex = x + e * r, ey = y - .14 * r, q = .13 * r;
      g.beginPath();
      if (dead === 'fell') { g.moveTo(ex - q, ey - q); g.lineTo(ex + q, ey + q); g.moveTo(ex + q, ey - q); g.lineTo(ex - q, ey + q); g.stroke(); }
      else if (dead) { g.moveTo(ex - q, ey); g.lineTo(ex + q, ey); g.stroke(); }
      else { g.arc(ex, ey, q, 0, 7); g.fill(); }
    }
    g.beginPath();
    if (dead === 'fell') g.arc(x + .3 * r, y + .52 * r, .2 * r, Math.PI, 0);
    else if (!dead && speed > 1) { g.arc(x + .3 * r, y + .28 * r, .24 * r, 0, Math.PI); g.fill(); }
    else g.arc(x + .3 * r, y + .26 * r, .2 * r, .3, Math.PI - .3);
    g.stroke();
  }
  g.globalAlpha = 1;
}

export function scene(g, W, H, view, cam, cond, rec, time, unit) {
  const { s, ox, oy } = view;
  g.fillStyle = SKY; g.fillRect(0, 0, W, H);
  // дальние холмы едут медленнее
  for (const [k, c, h, p] of [[.12, '#ffbd0a', 1.5, .5], [.3, '#f9ab00', .75, .9]]) {
    g.fillStyle = c; g.beginPath(); g.moveTo(0, H);
    for (let i = 0; i <= W + 12; i += 12) { const u = i / s + cam * k; g.lineTo(i, oy - s * h * (1 + .35 * Math.sin(u * p) + .22 * Math.sin(u * p * 2.3 + 2))); }
    g.lineTo(W, H); g.fill();
  }
  if (cond.wind) {
    g.strokeStyle = '#fff'; g.lineWidth = 2; g.lineCap = 'round'; g.globalAlpha = .75; g.beginPath();
    for (let i = 0; i < 16; i++) {
      const v = 260 + (i * 53) % 190, l = 40 + (i * 37) % 90, span = W + 200;
      const x = ((i * 397 - time * v) % span + span) % span - 100, y = oy * (.12 + ((i * 61) % 80) / 100);
      g.moveTo(x, y); g.lineTo(x + l, y);
    }
    g.stroke(); g.globalAlpha = 1;
  }
  const x0 = -ox / s, x1 = (W - ox) / s;
  // таблички расстояния
  g.textAlign = 'center'; g.textBaseline = 'middle';
  const fs = Math.max(11, Math.min(17, s * .16)); g.font = `500 ${fs}px Unbounded, sans-serif`;
  for (let m = Math.max(0, Math.ceil(x0 / 5 - 1) * 5); m < x1 + 1; m += 5) {
    const x = ox + m * s, y = oy - ground(cond, m) * s, h = s * .62;
    g.fillStyle = INK; g.fillRect(x - 1.5, y - h, 3, h);
    const t = `${m} ${unit}`, w = g.measureText(t).width + fs * 1.1;
    g.fillRect(x - w / 2, y - h - fs * .95, w, fs * 1.9); g.fillStyle = SKY; g.fillText(t, x, y - h + fs * .05);
  }
  for (const r of rec) if (r.x > .5) {
    const x = ox + r.x * s, y = oy - ground(cond, r.x) * s, h = s * 1.15;
    g.fillStyle = INK; g.fillRect(x - 1.5, y - h, 3, h);
    g.fillStyle = r.c; g.beginPath(); g.moveTo(x, y - h); g.lineTo(x + s * .36, y - h + s * .13); g.lineTo(x, y - h + s * .26); g.fill();
    if (r.t) { g.fillStyle = INK; g.fillText(r.t, x, y - h - fs); }
  }
  // земля
  g.beginPath(); g.moveTo(0, H);
  for (let i = 0; i <= W + 6; i += cond.hills ? 6 : W + 6) g.lineTo(i, oy - ground(cond, (i - ox) / s) * s);
  g.lineTo(W + 6, H); g.closePath(); g.fillStyle = INK; g.fill();
  if (cond.ice) { g.strokeStyle = '#a9ecff'; g.lineWidth = Math.max(4, s * .06); g.beginPath(); for (let i = -12; i <= W + 12; i += 6) g.lineTo(i, oy - ground(cond, (i - ox) / s) * s); g.stroke(); }
}

export function brain(g, W, H, w) {
  g.clearRect(0, 0, W, H);
  if (!w) return;
  const { inp, hid, out, w: v } = w, nI = inp.length, nH = hid.length, nO = out.length, r = Math.min(5, H / nI * .36);
  const yy = (i, n) => H * (i + .5) / n, X = [r + 2, W / 2, W - 7];
  let q = 0;
  const line = (xa, ya, xb, yb, k) => { const a = Math.min(.95, Math.abs(k) * .55); if (a < .05) return; g.globalAlpha = a; g.strokeStyle = k > 0 ? SKY : '#ff6a5c'; g.lineWidth = .6 + a * 1.8; g.beginPath(); g.moveTo(xa, ya); g.lineTo(xb, yb); g.stroke(); };
  for (let h = 0; h < nH; h++) for (let i = 0; i < nI; i++) line(X[0], yy(i, nI), X[1], yy(h, nH), inp[i] * v[q++]);
  for (let o = 0; o < nO; o++) { q++; for (let h = 0; h < nH; h++) line(X[1], yy(h, nH), X[2], yy(o, nO), hid[h] * v[q++]); }
  g.globalAlpha = 1;
  for (const [a, x] of [[inp, X[0]], [hid, X[1]], [out, X[2]]]) a.forEach((k, i) => {
    g.beginPath(); g.arc(x, yy(i, a.length), x === X[0] ? r : 5.5, 0, 7); g.fillStyle = '#5a3f74'; g.fill();
    g.globalAlpha = Math.min(1, Math.abs(k)); g.fillStyle = k > 0 ? SKY : '#ff6a5c'; g.fill(); g.globalAlpha = 1;
  });
}
