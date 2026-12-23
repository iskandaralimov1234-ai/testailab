// «Небо в день рождения»: расчёт фактов и картинка. Дата и имя никуда не отправляются.
import { TAU, RAD, helio, daysFromMs, moonAngles } from './astro.js';

const DAY = 86400000;
const PLANETS = [['mercury', 10], ['venus', 14], ['earth', 15], ['mars', 12], ['jupiter', 30], ['saturn', 22], ['uranus', 19], ['neptune', 19]];
// Расстояния до ярких звёзд, световые годы
const STARS = [['Альфа Центавра', 4.4], ['Сириус', 8.6], ['Процион', 11.5], ['Альтаир', 16.7], ['Вега', 25], ['Поллукс', 33.8], ['Арктур', 36.7], ['Капелла', 42.9], ['Кастор', 51], ['Альдебаран', 65.3], ['Регул', 79.3]];
const PHASES = ['Новолуние', 'Молодая луна', 'Первая четверть', 'Растущая луна', 'Полнолуние', 'Убывающая луна', 'Последняя четверть', 'Старая луна'];

const nf = (x, d = 0) => x.toLocaleString('ru-RU', { minimumFractionDigits: d && 1, maximumFractionDigits: d });
export function plural(n, one, few, many) {
  const a = Math.abs(n) % 100, b = a % 10;
  return a > 10 && a < 20 ? many : b === 1 ? one : b > 1 && b < 5 ? few : many;
}
export const dateText = (ms) => new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(ms);

export function moonPhase(byId, ms) {
  const d = daysFromMs(ms), e = helio(byId.earth.def, d).p;
  const el = (((moonAngles(d).lon - Math.atan2(-e[1], -e[0])) % TAU) + TAU) % TAU; // угол Луна — Солнце
  return { el, lit: (1 - Math.cos(el)) / 2, name: PHASES[Math.round(el / (TAU / 8)) % 8] };
}

export function facts(byId, ms, now = Date.now()) {
  const b = new Date(ms), n = new Date(now);
  let age = n.getFullYear() - b.getUTCFullYear();
  if (n.getMonth() < b.getUTCMonth() || (n.getMonth() === b.getUTCMonth() && n.getDate() < b.getUTCDate())) age--;
  const days = Math.max(0, Math.floor((Date.UTC(n.getFullYear(), n.getMonth(), n.getDate(), 12) - ms) / DAY));
  const exact = days / 365.2422, mars = 686.98, moon = moonPhase(byId, ms);
  const out = [
    ['Луна в тот день', `${moon.name}, освещена на ${Math.round(moon.lit * 100)} %`],
    ['Вы на Земле', `${nf(days)} ${plural(days, 'день', 'дня', 'дней')}`],
    ['Пролетели вокруг Солнца', `${nf(exact * 0.94, 1)} млрд км`],
    ['Возраст на Меркурии', `${nf(Math.floor(days / 87.969))} ${plural(Math.floor(days / 87.969), 'год', 'года', 'лет')}`],
    ['Возраст на Марсе', `${nf(days / mars, 1)} марсианского года`],
    ['Следующий марсианский день рождения', dateText(ms + (Math.floor(days / mars) + 1) * mars * DAY)],
  ];
  const star = STARS.reduce((a, s) => (Math.abs(s[1] - exact) < Math.abs(a[1] - exact) ? s : a));
  if (exact > 3 && Math.abs(star[1] - exact) / exact < 0.16) out.push(['Звезда вашего возраста', `${star[0]}: её свет летит к нам около ${Math.round(star[1])} ${plural(Math.round(star[1]), 'года', 'лет', 'лет')}`]);
  return { age, days, moon, list: out };
}

// Освещённый шар из прямоугольной карты
function ball(img, r, light, lon = 0, tilt = 0) {
  const src = document.createElement('canvas'); src.width = 512; src.height = 256;
  const sx = src.getContext('2d', { willReadFrequently: true }); sx.drawImage(img, 0, 0, 512, 256);
  const map = sx.getImageData(0, 0, 512, 256).data;
  const c = document.createElement('canvas'), n = (c.width = c.height = Math.ceil(r * 2) + 2);
  const x = c.getContext('2d'), out = x.createImageData(n, n), L = Math.hypot(...light), ct = Math.cos(tilt), st = Math.sin(tilt);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const X = (i + 0.5 - n / 2) / r, Y = -(j + 0.5 - n / 2) / r, d2 = X * X + Y * Y;
    if (d2 > 1.06) continue;
    const Z = Math.sqrt(Math.max(0, 1 - d2)), px = X * ct + Y * st, py = -X * st + Y * ct;
    const u = (((Math.atan2(px, Z) + lon) / TAU + 0.5) % 1 + 1) % 1, v = Math.acos(Math.max(-1, Math.min(1, py))) / Math.PI;
    const k = (Math.min(255, Math.floor(v * 256)) * 512 + Math.floor(u * 512)) * 4;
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
  await Promise.all(['500 60px Unbounded', '400 24px Onest', '600 24px Onest'].map((f) => document.fonts.load(f, 'Небо 123')));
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
  const L = 72, title = name || 'Моё небо', f = facts(world.byId, ms);
  x.fillStyle = '#f2ead9'; fit(title, 68, W - L * 2, 400); x.fillText(title, L, 1062);
  x.fillStyle = '#ffb454'; fit(dateText(ms), 36, W - L * 2, 400); x.fillText(dateText(ms), L, 1118);

  const e = f.moon.el, m = ball(world.tex.moon.image, 50, [Math.sin(e), 0, -Math.cos(e)]);
  x.drawImage(m, L - 1, 1158);
  const col = (X, a, b) => { x.fillStyle = '#f2ead9'; x.font = '600 26px Onest'; x.fillText(a, X, 1204); x.fillStyle = '#b3ab9b'; x.font = '400 22px Onest'; x.fillText(b, X, 1236); };
  col(L + 126, f.moon.name, `Луна освещена на ${Math.round(f.moon.lit * 100)} %`);
  col(L + 520, `${nf(f.days)} ${plural(f.days, 'день', 'дня', 'дней')}`, 'в полёте вокруг Солнца');
  x.fillStyle = '#b3ab9b'; x.font = '400 20px Onest';
  x.fillText('Планеты стоят под настоящими углами, расстояния условные', L, 1304);
  return c;
}
