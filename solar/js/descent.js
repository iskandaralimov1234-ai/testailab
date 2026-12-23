// Расчёт спуска зонда: воздух тормозит, щит греется, парашют раскрывается. Всё считается до начала показа.
import { PROBES } from './probe-data.js';

const GAS = 8.314462, G0 = 9.80665, SIGMA = 5.67e-8;
export const pick = (rows, x) => { // линейно между строками таблицы, по краям — крайнее значение
  const up = rows[0][0] < rows.at(-1)[0], a = up ? rows : rows.toReversed?.() ?? [...rows].reverse();
  if (x <= a[0][0]) return a[0][1];
  for (let i = 1; i < a.length; i++) if (x <= a[i][0]) { const k = (x - a[i - 1][0]) / (a[i][0] - a[i - 1][0]); return a[i - 1][1] + (a[i][1] - a[i - 1][1]) * k; }
  return a.at(-1)[1];
};

// Столб атмосферы: высота, температура, ln давления. Давление следует из веса газа над точкой
export function column(d) {
  const T = [], lnP = [], gAt = (z) => d.g * (d.R / (d.R + z)) ** 2;
  if (!d.p0 && !d.p) return () => ({ T: d.z[0][1], P: 0, rho: 0 });
  if (d.z) {
    let l = Math.log(d.p0);
    for (let z = 0; z <= d.top + 20; z += 0.25) {
      const t = pick(d.z, z), t2 = pick(d.z, z + 0.25);
      T.push([z, t]); lnP.push([z, l]); l -= (d.mu * gAt(z) * 250) / (GAS * (t + t2) / 2);
    }
  } else {
    const rows = d.p.map(([p, t]) => [Math.log(p), t]), step = 0.02, up = [], down = [];
    let z = 0; for (let l = 0; l > rows[0][0]; l -= step) { const t = pick(rows, l); up.push([z, t, l]); z += (GAS * t * step) / (d.mu * gAt(z)) / 1000; }
    z = 0; for (let l = 0; l < rows.at(-1)[0] + 0.1; l += step) { const t = pick(rows, l); if (l > 0) down.push([z, t, l]); z -= (GAS * t * step) / (d.mu * gAt(z)) / 1000; }
    for (const [a, t, l] of [...down.reverse(), ...up]) { T.push([a, t]); lnP.push([a, l]); }
  }
  // таблица длинная, поэтому поиск делением пополам
  const find = (rows, x) => { let a = 0, b = rows.length - 1; if (x <= rows[0][0]) return rows[0][1]; if (x >= rows[b][0]) return rows[b][1] + (rows === lnP ? ((x - rows[b][0]) * (rows[b][1] - rows[b - 1][1])) / (rows[b][0] - rows[b - 1][0]) : 0); while (b - a > 1) { const m = (a + b) >> 1; if (rows[m][0] <= x) a = m; else b = m; } return rows[a][1] + ((rows[b][1] - rows[a][1]) * (x - rows[a][0])) / (rows[b][0] - rows[a][0]); };
  return (z) => { const t = find(T, z), P = Math.exp(find(lnP, z)); return { T: t, P, rho: (P * 1e5 * d.mu) / (GAS * t) }; };
}

// Путь зонда: [{ t, z, v, down, load, heat, shield, T, P, rho, wind, step }]
export function descent(id) {
  const d = PROBES[id], air = column(d), out = [];
  if (d.orbit) return airless(d);
  const gAt = (z) => d.g * (d.R / (d.R + z)) ** 2;
  let t = 0, z = d.top, v = d.v0 * 1000, dive = (d.dive * Math.PI) / 180, step = -1, beta = d.beta, last = -1e9, open = 1, drift = 0, x = 0;
  while (t < 40000) {
    const a = air(z), g = gAt(z), next = d.steps[step + 1];
    if (next && z <= next.at) { step++; if (next.beta) { open = beta; beta = next.beta; } out.length && (last = -1e9); d.steps[step].t = t; }
    const s = d.steps[step];
    let down = v * Math.sin(dive), drag;
    if (s?.engine) { // двигатели гасят скорость ровно к поверхности
      const vt = s.engine, need = Math.max(0, (down * down - vt * vt) / (2 * Math.max(z * 1000 - 12, 1)));
      drag = z * 1000 > 12 ? g + need : g + (down - vt) * 2;
    } else {
      open += (beta - open) * Math.min(1, 0.02 / 0.8 * (s ? 1 : 0)); // парашют наполняется около секунды
      const b = s ? Math.max(beta, open) : beta * (1 - (d.burnt || 0) * (1 - v / (d.v0 * 1000)));
      drag = (a.rho * v * v) / (2 * b);
    }
    const heat = s ? 0 : d.kq * Math.sqrt(a.rho / d.nose) * v ** 3, shield = Math.min(3700, Math.max(a.T, (heat / (0.85 * SIGMA * (d.sides || 1))) ** 0.25));
    const gap = v > 1500 ? 0.25 : z < 1.5 && d.z ? 0.25 : 2;
    if (t - last >= gap && !(d.z && z <= 0.0005)) { out.push({ t, z, v, down, load: drag / G0, heat, shield, ...a, wind: pick(d.wind, z), drift, x, step }); last = t; }
    if (d.z ? z <= 0 : a.P >= d.limit) { out.push({ t, z: Math.max(z, d.z ? 0 : -1e9), v, down, load: drag / G0, heat, shield, ...a, wind: pick(d.wind, z), drift, x, step }); break; }
    const h = v > 1500 ? 0.02 : s?.engine ? 0.02 : Math.min(0.2, Math.max(0.01, (0.15 * v) / Math.max(drag, 0.1)));
    const dv = g * Math.sin(dive) - drag, dg = (g / v - (v / ((d.R + z) * 1000))) * Math.cos(dive);
    v = Math.max(0.3, v + dv * h); dive = Math.min(Math.PI / 2, dive + dg * h); z -= (v * Math.sin(dive) * h) / 1000; t += h; drift += (s ? pick(d.wind, z) * h : 0) / 1000; x += ((v * Math.cos(dive) + (s ? pick(d.wind, z) : 0)) * h) / 1000;
  }
  return out;
}

// Без воздуха тормозить можно только двигателями: сначала гасим орбитальную скорость, потом садимся вертикально
function airless(d) {
  const out = [], vo = Math.sqrt((d.g * d.R * d.R * 1000) / (d.R + d.orbit)), T1 = d.burn, T2 = 90, zs = 1.5;
  let prev = null, x = 0;
  for (let t = 0; t <= T1 + T2; t += 0.5) {
    const a = Math.min(1, t / T1), b = Math.max(0, (t - T1) / T2), s = a * a * (3 - 2 * a);
    const z = t <= T1 ? d.orbit + (zs - d.orbit) * s : zs * (1 - b) ** 2, side = vo * (1 - a);
    const down = prev ? Math.max(0, ((prev.z - z) * 1000) / 0.5) : 0, v = Math.hypot(side, down);
    const load = Math.hypot(vo / T1 * (a < 1 ? 1 : 0), d.g * (1 - (side / vo) ** 2)) / G0;
    prev = { t, z, v: Math.max(v, t >= T1 + T2 - 0.5 ? 1 : 0), down, load, heat: 0, shield: d.z[0][1], T: d.z[0][1], P: 0, rho: 0, wind: 0, drift: 0, x: (x += (side * 0.5) / 1000), step: t < T1 ? 0 : 1 };
    out.push(prev);
  }
  return out;
}
