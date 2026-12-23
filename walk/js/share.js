// Существо целиком помещается в ссылку: чертёж, мозг, условия и имя.
import { plan, genomeSize } from './body.js';

export function encode({ design, w, cond, name }) {
  const nm = new TextEncoder().encode(name.slice(0, 16));
  const out = [2, (cond.hills ? 1 : 0) | (cond.ice ? 2 : 0) | (cond.wind ? 4 : 0), 0, design.n.length];
  for (const [x, y] of design.n) out.push(Math.round(x * 100) + 128, Math.round(y * 100));
  for (const [i, j] of design.b) out.push(i << 4 | j);
  for (const v of w) out.push(Math.round(v * 32) + 128);
  out.push(...nm);
  return btoa(String.fromCharCode(...out)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Ссылку мог изменить кто угодно, поэтому проверяем всё. Если что-то не так — null.
export function decode(s) {
  try {
    const a = Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    let k = 4; const N = a[3];
    if (a[0] !== 2 || N < 3 || N > 12) return null;
    const design = { n: [], b: [] };
    for (let i = 0; i < N; i++) design.n.push([(a[k++] - 128) / 100, a[k++] / 100]);
    for (let i = 0; i < N - 1; i++) { const v = a[k++]; design.b.push([v >> 4, v & 15]); }
    if (!valid(design)) return null;
    const size = genomeSize(plan(design)), w = new Float64Array(size);
    if (a.length < k + size) return null;
    for (let i = 0; i < size; i++) w[i] = (a[k++] - 128) / 32;
    const name = [...new TextDecoder().decode(a.slice(k))].slice(0, 16).join('').trim();
    return { design, w, name, cond: { hills: !!(a[1] & 1), ice: !!(a[1] & 2), wind: !!(a[1] & 4) } };
  } catch { return null; }
}

export function valid(d) {
  const N = d.n.length;
  if (N < 3 || N > 12 || d.b.length !== N - 1) return false;
  for (const [i, j] of d.b) {
    if (i >= N || j >= N || i === j) return false;
    if (Math.hypot(d.n[i][0] - d.n[j][0], d.n[i][1] - d.n[j][1]) < .12) return false;
  }
  const seen = new Set([0]); // все кости соединены
  for (let r = 0; r < N; r++) for (const [i, j] of d.b) { if (seen.has(i)) seen.add(j); if (seen.has(j)) seen.add(i); }
  return seen.size === N && d.n[0][1] - Math.min(...d.n.map((q) => q[1])) > .4;
}
