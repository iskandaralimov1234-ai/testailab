// Только + - * / и sqrt: такой счёт одинаков на всех устройствах,
// поэтому существо из ссылки проходит у друга ровно столько же.
export const PI = 3.141592653589793, TAU = 6.283185307179586;

export function wrap(a) { return a - TAU * Math.floor((a + PI) / TAU); }

export function sin(a) {
  let x = wrap(a);
  if (x > PI / 2) x = PI - x; else if (x < -PI / 2) x = -PI - x;
  const q = x * x;
  return x * (1 - q / 6 * (1 - q / 20 * (1 - q / 42 * (1 - q / 72 * (1 - q / 110)))));
}
export const cos = (a) => sin(a + PI / 2);

function atan(z) {
  // сводим к |z| < tan(15°)
  let add = 0, neg = z < 0, inv = false;
  if (neg) z = -z;
  if (z > 1) { z = 1 / z; inv = true; }
  if (z > 0.2679491924311227) { z = (z * 1.7320508075688772 - 1) / (z + 1.7320508075688772); add = PI / 6; }
  const q = z * z;
  let r = add + z * (1 - q * (1 / 3 - q * (1 / 5 - q * (1 / 7 - q * (1 / 9 - q / 11)))));
  if (inv) r = PI / 2 - r;
  return neg ? -r : r;
}
export function atan2(y, x) {
  if (x === 0) return y > 0 ? PI / 2 : y < 0 ? -PI / 2 : 0;
  const a = atan(y / x);
  return x > 0 ? a : y >= 0 ? a + PI : a - PI;
}
// Замена tanh: та же форма, но без exp
export const squash = (x) => x / Math.sqrt(1 + x * x);

export function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
