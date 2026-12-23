// «Небо в день рождения»: расчёт фактов и картинка. Дата и имя никуда не отправляются.
import { TAU, RAD, helio, daysFromMs, moonAngles } from './astro.js';
import { L, t, nf, dateWords } from './i18n.js';

const DAY = 86400000;
const PLANETS = [['mercury', 10], ['venus', 14], ['earth', 15], ['mars', 12], ['jupiter', 30], ['saturn', 22], ['uranus', 19], ['neptune', 19]];
// Расстояния до ярких звёзд, световые годы
const STARS = [4.4, 8.6, 11.5, 16.7, 25, 33.8, 36.7, 42.9, 51, 65.3, 79.3]; // названия в js/lang/, в том же порядке

export const dateText = (ms) => dateWords(ms, { utc: true });

export function moonPhase(byId, ms) {
  const d = daysFromMs(ms), e = helio(byId.earth.def, d).p;
  const el = (((moonAngles(d).lon - Math.atan2(-e[1], -e[0])) % TAU) + TAU) % TAU; // угол Луна — Солнце
  return { el, lit: (1 - Math.cos(el)) / 2, name: L.phases[Math.round(el / (TAU / 8)) % 8] };
}

export function facts(byId, ms, now = Date.now()) {
  const b = new Date(ms), n = new Date(now);
  let age = n.getFullYear() - b.getUTCFullYear();
  if (n.getMonth() < b.getUTCMonth() || (n.getMonth() === b.getUTCMonth() && n.getDate() < b.getUTCDate())) age--;
  const days = Math.max(0, Math.floor((Date.UTC(n.getFullYear(), n.getMonth(), n.getDate(), 12) - ms) / DAY));
  const exact = days / 365.2422, mars = 686.98, moon = moonPhase(byId, ms);
  const F = L.birth, merc = Math.floor(days / 87.969);
  const out = [
    [F.moon[0], F.moon[1](moon.name, Math.round(moon.lit * 100))],
    [F.days[0], L.days(days)],
    [F.flown[0], F.flown[1](nf(exact * 0.94, 1))],
    [F.mercury[0], L.years(merc)],
    [F.mars[0], F.mars[1](nf(days / mars, 1))],
    [F.next[0], dateText(ms + (Math.floor(days / mars) + 1) * mars * DAY)],
  ];
  const k = STARS.reduce((a, y, i) => (Math.abs(y - exact) < Math.abs(STARS[a] - exact) ? i : a), 0);
  if (exact > 3 && Math.abs(STARS[k] - exact) / exact < 0.16) out.push([F.star[0], F.star[1](L.stars[k], Math.round(STARS[k]))]);
  return { age, days, moon, list: out };
}

// Освещённый шар из прямоугольной карты
export function ball(img, r, light, lon = 0, tilt = 0, mw = 512) {
  const src = document.createElement('canvas'), mh = mw / 2; src.width = mw; src.height = mh;
  const sx = src.getContext('2d', { willReadFrequently: true }); sx.drawImage(img, 0, 0, mw, mh);
  const map = sx.getImageData(0, 0, mw, mh).data;
  const c = document.createElement('canvas'), n = (c.width = c.height = Math.ceil(r * 2) + 2);
  const x = c.getContext('2d'), out = x.createImageData(n, n), L = Math.hypot(...light), ct = Math.cos(tilt), st = Math.sin(tilt);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const X = (i + 0.5 - n / 2) / r, Y = -(j + 0.5 - n / 2) / r, d2 = X * X + Y * Y;
    if (d2 > 1.06) continue;
    const Z = Math.sqrt(Math.max(0, 1 - d2)), px = X * ct + Y * st, py = -X * st + Y * ct;
    const u = (((Math.atan2(px, Z) + lon) / TAU + 0.5) % 1 + 1) % 1, v = Math.acos(Math.max(-1, Math.min(1, py))) / Math.PI;
    const k = (Math.min(mh - 1, Math.floor(v * mh)) * mw + Math.floor(u * mw)) * 4;
    const s = Math.pow(Math.max(0, (X * light[0] + Y * light[1] + Z * light[2]) / L), 0.7) * 1.12 + 0.05, o = (j * n + i) * 4;
    for (let q = 0; q < 3; q++) out.data[o + q] = map[k + q] * s;
    out.data[o + 3] = 255 * Math.min(1, Math.max(0, (1 - Math.sqrt(d2)) * r + 0.5));
  }
  x.putImageData(out, 0, 0);
  return c;
}

export const layout = (byId, d, cx, cy) => PLANETS.map(([id, r], i) => {
  const p = helio(byId[id].def, d).p, a = Math.atan2(p[1], p[0]), R = 88 + i * 49;
  return { id, r, a, R, x: cx + Math.cos(a) * R, y: cy - Math.sin(a) * R, b: byId[id] };
});

// Подпись стоит сбоку от планеты; если там сосед, пробуем другую сторону, низ и верх
export function placeLabels(spots, width, cx, cy, W) {
  const half = (p) => (p.id === 'saturn' ? p.r * 1.9 : p.r), H = 12;
  const hit = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const busy = spots.map((p) => ({ p, box: [p.x - half(p), p.y - p.r, p.x + half(p), p.y + p.r] }));
  busy.push({ p: null, box: [cx - 40, cy - 40, cx + 40, cy + 40] });
  return spots.map((p) => {
    const w = width(p.b.name), off = half(p) + 9, right = [p.x + off, p.y], left = [p.x - off - w, p.y], v = p.r + H + 5;
    const tries = [...(p.x >= cx ? [right, left] : [left, right]), [p.x - w / 2, p.y + v], [p.x - w / 2, p.y - v],
      [p.x + p.r * 0.6, p.y + v], [p.x + p.r * 0.6, p.y - v], [p.x - p.r * 0.6 - w, p.y + v], [p.x - p.r * 0.6 - w, p.y - v]];
    let best = null;
    for (const [tx, y] of tries) {
      const x = Math.max(16, Math.min(W - 16 - w, tx)), box = [x, y - H, x + w, y + H];
      const cost = busy.reduce((s, o) => s + (o.p === p ? 0 : hit(box, o.box)), 0);
      if (!best || cost < best.cost) best = { p, x, y, box, cost };
    }
    busy.push({ p: null, box: best.box });
    return best;
  });
}

export async function poster(world, ms, name) {
  await Promise.all(['500 60px Unbounded', '400 24px Onest', '600 24px Onest'].map((f) => document.fonts.load(f, 'Небо Osmon ʻ 123')));
  const W = 1080, H = 1350, c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d'), cx = W / 2, cy = 500, d = daysFromMs(ms);
  x.fillStyle = '#07080c'; x.fillRect(0, 0, W, H);

  // Звёзды: рисунок зависит от даты
  let s = (Math.abs(Math.round(ms / DAY)) % 2147483646) + 1; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 20; i++) rnd();
  for (let i = 0; i < 620; i++) {
    const m = rnd() ** 8;
    x.fillStyle = `rgba(${rnd() > 0.6 ? '255,226,190' : '214,226,255'},${0.15 + rnd() * 0.4 + m * 0.4})`;
    x.beginPath(); x.arc(rnd() * W, rnd() * H, 0.6 + m * 1.8, 0, TAU); x.fill();
  }
  const g = x.createRadialGradient(cx, cy, 0, cx, cy, 330);
  g.addColorStop(0, 'rgba(255,214,140,1)'); g.addColorStop(0.09, 'rgba(255,190,100,.95)'); g.addColorStop(0.115, 'rgba(255,150,60,.34)'); g.addColorStop(0.35, 'rgba(255,130,50,.09)'); g.addColorStop(1, 'rgba(255,120,40,0)');
  x.fillStyle = g; x.fillRect(0, 0, W, H);

  const spots = layout(world.byId, d, cx, cy);
  for (const p of spots) { // орбита ярче сразу позади планеты
    const n = 90;
    for (let k = 0; k < n; k++) {
      x.strokeStyle = p.b.color; x.globalAlpha = 0.13 + 0.72 * (1 - k / n) ** 3; x.lineWidth = 1.6;
      x.beginPath(); x.arc(cx, cy, p.R, -p.a + (k / n) * TAU, -p.a + ((k + 1.02) / n) * TAU); x.stroke();
    }
  }
  x.globalAlpha = 1;
  x.font = '500 21px Onest'; x.textBaseline = 'middle';
  for (const p of spots) {
    const img = world.tex[p.id === 'earth' ? 'earth-day' : p.id].image, back = [-Math.cos(p.a), -Math.sin(p.a), 0.45];
    x.fillStyle = '#07080c'; x.beginPath(); x.arc(p.x, p.y, p.r + 4, 0, TAU); x.fill();
    const ring = (from, to) => { x.save(); x.translate(p.x, p.y); x.rotate(-0.42); x.scale(1, 0.32); x.strokeStyle = '#d9c08c'; x.lineWidth = 9; x.beginPath(); x.arc(0, 0, p.r * 1.8, from, to); x.stroke(); x.restore(); };
    if (p.id === 'saturn') ring(Math.PI, TAU);
    const b = ball(img, p.r, back, p.id === 'jupiter' ? -0.85 : 0.6);
    x.drawImage(b, p.x - b.width / 2, p.y - b.height / 2);
    if (p.id === 'saturn') ring(0, Math.PI);
  }
  for (const { p, x: lx, y: ly } of placeLabels(spots, (t) => x.measureText(t).width, cx, cy, W)) {
    x.lineWidth = 6; x.lineJoin = 'round'; x.strokeStyle = 'rgba(7,8,12,.85)'; x.strokeText(p.b.name, lx, ly);
    x.fillStyle = '#f2ead9'; x.fillText(p.b.name, lx, ly);
  }

  x.textBaseline = 'alphabetic';
  const fit = (t, size, max, w) => { do { x.font = `${w} ${size}px Unbounded`; size -= 2; } while (x.measureText(t).width > max && size > 18); };
  const left = 72, title = name || t('mySky'), f = facts(world.byId, ms);
  x.fillStyle = '#f2ead9'; fit(title, 68, W - left * 2, 400); x.fillText(title, left, 1062);
  x.fillStyle = '#ffb454'; fit(dateText(ms), 36, W - left * 2, 400); x.fillText(dateText(ms), left, 1118);

  const e = f.moon.el, m = ball(world.tex.moon.image, 50, [Math.sin(e), 0, -Math.cos(e)]);
  x.drawImage(m, left - 1, 1158);
  const col = (X, a, b) => { x.fillStyle = '#f2ead9'; x.font = '600 26px Onest'; x.fillText(a, X, 1204); x.fillStyle = '#b3ab9b'; x.font = '400 22px Onest'; x.fillText(b, X, 1236); };
  col(left + 126, f.moon.name, t('lit', { n: Math.round(f.moon.lit * 100) }));
  col(left + 520, L.days(f.days), t('around'));
  x.fillStyle = '#b3ab9b'; x.font = '400 20px Onest';
  x.fillText(t('foot'), left, 1304);
  return c;
}
