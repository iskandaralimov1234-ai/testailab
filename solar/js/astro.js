// Небесная механика без зависимостей: время, орбиты, ориентация осей.
export const RAD = Math.PI / 180;
export const TAU = Math.PI * 2;
export const AU_KM = 149597870.7;
const OBLIQ = 23.43928 * RAD;

// Сутки от эпохи J2000
export const daysFromMs = (ms) => ms / 86400000 - 10957.5;

export function solveKepler(M, e) {
  M = ((M % TAU) + TAU) % TAU;
  let E = e > 0.8 ? Math.PI : M + e * Math.sin(M);
  for (let k = 0; k < 40; k++) {
    const dE = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    E -= dE;
    if (Math.abs(dE) < 1e-10) break;
  }
  return E;
}

function elementsAt(def, d) {
  if (def.comet) {
    const c = def.comet;
    return { a: c.a, e: c.e, i: c.i * RAD, O: c.node * RAD, w: c.peri * RAD, M: (TAU * (d - c.T)) / c.period };
  }
  const T = d / 36525;
  const v = def.el[0].map((x, k) => x + def.el[1][k] * T);
  return { a: v[0], e: v[1], i: v[2] * RAD, O: v[5] * RAD, w: (v[4] - v[5]) * RAD, M: (v[3] - v[4]) * RAD };
}

function fromE(o, E) {
  const x = o.a * (Math.cos(E) - o.e);
  const y = o.a * Math.sqrt(1 - o.e * o.e) * Math.sin(E);
  const cw = Math.cos(o.w), sw = Math.sin(o.w), cO = Math.cos(o.O), sO = Math.sin(o.O), ci = Math.cos(o.i), si = Math.sin(o.i);
  return [
    (cw * cO - sw * sO * ci) * x + (-sw * cO - cw * sO * ci) * y,
    (cw * sO + sw * cO * ci) * x + (-sw * sO + cw * cO * ci) * y,
    sw * si * x + cw * si * y,
  ];
}

// Гелиоцентрическое положение в а.е., эклиптика J2000. E — эксцентрическая аномалия.
export function helio(def, d) {
  const o = elementsAt(def, d);
  const E = solveKepler(o.M, o.e);
  return { p: fromE(o, E), E };
}

export function orbitPoints(def, d, n) {
  const o = elementsAt(def, d);
  return Array.from({ length: n + 1 }, (_, k) => fromE(o, (k / n) * TAU));
}

// Расстояния от Солнца сжаты (степень 0,55), направления настоящие. 720 выбрано так,
// чтобы Солнце в настоящую величину поместилось внутри орбиты Меркурия, а орбита Луны не задела Венеру
export const squeeze = (r) => 720 * Math.pow(r, 0.55);

// Эклиптика → оси сцены (Y вверх)
export function toScene([x, y, z]) {
  const r = Math.hypot(x, y, z);
  if (r === 0) return [0, 0, 0];
  const k = squeeze(r) / r;
  return [x * k, z * k, -y * k];
}

function equatorialToScene(ra, dec) {
  const x = Math.cos(dec) * Math.cos(ra), y = Math.cos(dec) * Math.sin(ra), z = Math.sin(dec);
  const ye = y * Math.cos(OBLIQ) + z * Math.sin(OBLIQ);
  const ze = -y * Math.sin(OBLIQ) + z * Math.cos(OBLIQ);
  return [x, ze, -ye];
}

// Полюс и восходящий узел экватора: от него отсчитывается нулевой меридиан
export function axis([ra, dec]) {
  return { pole: equatorialToScene(ra * RAD, dec * RAD), node: equatorialToScene((ra + 90) * RAD, 0) };
}

// Луна: эклиптическая долгота и широта (упрощённая теория)
export function moonAngles(d) {
  const L = 218.316 + 13.176396 * d, M = (134.963 + 13.064993 * d) * RAD, F = (93.272 + 13.22935 * d) * RAD;
  return { lon: (L + 6.289 * Math.sin(M)) * RAD, lat: 5.128 * Math.sin(F) * RAD };
}
