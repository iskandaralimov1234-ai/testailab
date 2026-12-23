// Конструктор: узлы и кости прямо под пальцем
import { PRESETS } from './body.js';
import { creature, INK, SKY } from './draw.js';
import { valid } from './share.js';

const $ = (id) => document.getElementById(id), c = $('pad'), g = c.getContext('2d'), dlg = $('dBuild');
const BLANK = { n: [[0, 1.72], [0, 1.02]], b: [[0, 1]] }; // голова и туловище, остальное рисует игрок
let d, kind, tool, t, drag = null, edited = false, onDone, view;
const copy = (x) => ({ n: x.n.map((q) => [...q]), b: x.b.map((q) => [...q]) });
const clamp = (x, y) => [Math.max(-125, Math.min(125, Math.round(x * 100))) / 100, Math.max(7, Math.min(220, Math.round(y * 100))) / 100];

let opts;
export function relabel(nt) { // язык сменили при открытом окне
  if (!dlg.open) return;
  const own = $('name').value === (t.names[kind] || ''); t = nt; if (own) $('name').value = t.names[kind] || '';
  $('name').placeholder = t.own; $('bHint').textContent = opts.hint?.() || t.bHint; ui(); tip({ add: 'hAdd', move: 'hMove', del: 'hDel' }[tool]);
}
export function openBuilder(o) {
  opts = o; t = o.t; onDone = o.done; d = copy(o.design || BLANK); kind = o.design ? o.kind : 'blank'; tool = 'add'; edited = false; drag = null;
  $('name').value = o.name || t.names[kind] || ''; $('name').placeholder = t.own; $('bHint').textContent = o.hint?.() || t.bHint; $('bNo').hidden = !!o.first;
  dlg.showModal(); ui(); tip('hAdd'); draw();
}
const tip = (k) => { $('tip').textContent = t[k]; };
const mk = (text, on, fn) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = text; b.setAttribute('aria-pressed', on); b.onclick = fn; return b; };
function ui() {
  const swap = (el, l) => { const i = [...el.children].indexOf(document.activeElement); el.replaceChildren(...l); if (i >= 0) el.children[i].focus(); };
  swap($('presets'), ['blank', ...Object.keys(PRESETS)].map((k) => mk(t.names[k] || t.blank, kind === k && (!edited || k === 'blank'), () => { d = copy(PRESETS[k] || BLANK); kind = k; edited = false; $('name').value = t.names[k] || ''; ui(); draw(); })));
  swap($('tools'), [['add', 'hAdd'], ['move', 'hMove'], ['del', 'hDel']].map(([k, h]) => mk(t[k], tool === k, () => { tool = k; ui(); tip(h); })));
}
function draw() {
  const r = c.getBoundingClientRect(), q = Math.min(2, devicePixelRatio || 1); c.width = r.width * q; c.height = r.height * q; g.setTransform(q, 0, 0, q, 0, 0);
  const s = Math.min(r.width / 2.9, (r.height - 26) / 2.45); view = { s, ox: r.width / 2, oy: r.height - 26 };
  g.fillStyle = SKY; g.fillRect(0, 0, r.width, r.height); g.fillStyle = INK; g.fillRect(0, view.oy, r.width, 26);
  creature(g, d, d.n.map((p) => p[0]), d.n.map((p) => p[1]), 0, view);
  if (drag?.line) { g.strokeStyle = '#ff4a3a'; g.globalAlpha = .6; g.lineWidth = .14 * s; g.lineCap = g.lineJoin = 'round'; g.beginPath(); for (const [x, y] of drag.line) g.lineTo(view.ox + x * s, view.oy - y * s); g.stroke(); g.globalAlpha = 1; }
  d.n.forEach((p, i) => { if (!i) return; g.beginPath(); g.arc(view.ox + p[0] * s, view.oy - p[1] * s, 8, 0, 7); g.fillStyle = '#fff'; g.fill(); g.strokeStyle = INK; g.lineWidth = 2.5; g.stroke(); });
}
const at = (e) => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left - view.ox) / view.s, (view.oy - e.clientY + r.top) / view.s]; };
function hit([x, y], reach = 34) { let b = -1, m = reach / view.s; d.n.forEach((p, i) => { const l = Math.hypot(p[0] - x, p[1] - y); if (l < m) { m = l; b = i; } }); return b; }

c.onpointerdown = (e) => {
  const p = at(e), i = hit(p, tool === 'add' ? 70 : 34); if (i < 0) { if (tool === 'add') tip('hAdd'); return; } e.preventDefault();
  if (tool === 'del') { if (i) remove(i); return; }
  if (tool === 'add' && d.n.length >= 12) { tip('full'); return; }
  drag = { i, line: tool === 'add' ? [d.n[i]] : null }; c.setPointerCapture(e.pointerId);
};
c.onpointermove = (e) => { if (!drag) return; const p = clamp(...at(e)); if (tool === 'move') { d.n[drag.i] = p; edited = true; } else { const l = drag.line.at(-1); if (Math.hypot(p[0] - l[0], p[1] - l[1]) > .03) drag.line.push(p); } draw(); };
c.onpointerup = () => {
  if (drag?.line) {
    const room = 12 - d.n.length, all = bones(drag.line), add = all.slice(0, room);
    if (add.length) { const n = [...d.n], b = [...d.b]; let from = drag.i; for (const p of add) { b.push([from, n.length]); from = n.length; n.push(p); } d = { n, b }; edited = true; if (all.length > room) tip('full'); }
  }
  drag = null; ui(); draw();
};
c.onpointercancel = () => { drag = null; draw(); };
// Линия от руки → кости: сгиб становится суставом, длинный прямой участок делится пополам
function bones(line) {
  const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  const thin = (a) => {
    if (a.length < 3) return a;
    const p = a[0], q = a.at(-1), l = dist(p, q); let m = 0, k = 0;
    a.forEach((r, i) => { const h = l < .01 ? dist(r, p) : Math.abs((q[0] - p[0]) * (p[1] - r[1]) - (p[0] - r[0]) * (q[1] - p[1])) / l; if (h > m) { m = h; k = i; } });
    return m < .07 ? [p, q] : [...thin(a.slice(0, k + 1)), ...thin(a.slice(k)).slice(1)];
  };
  const out = [line[0]], pts = thin(line);
  pts.slice(1).forEach((p, i) => {
    const last = i === pts.length - 2;
    if (dist(p, out.at(-1)) < .15) { if (last && out.length > 1 && dist(p, out.at(-2)) > .15) out[out.length - 1] = p; return; }
    if (dist(p, out.at(-1)) > .62) { const o = out.at(-1); out.push(clamp((p[0] + o[0]) / 2, (p[1] + o[1]) / 2)); }
    out.push(p);
  });
  return out.slice(1);
}
function remove(i) { // вместе со всем, что держится на этом узле
  const keep = new Set([0]); for (let k = 0; k < d.n.length; k++) for (const [a, b] of d.b) if (a !== i && b !== i) { if (keep.has(a)) keep.add(b); if (keep.has(b)) keep.add(a); }
  const ids = d.n.map((_, k) => k).filter((k) => keep.has(k)); if (ids.length < 2) return;
  const map = new Map(ids.map((k, j) => [k, j])); d = { n: ids.map((k) => d.n[k]), b: d.b.filter(([a, b]) => map.has(a) && map.has(b)).map(([a, b]) => [map.get(a), map.get(b)]) };
  edited = true; ui(); draw();
}
$('bNo').onclick = () => dlg.close();
$('bGo').onclick = () => {
  if (d.n.length < 3) { tip('few'); return; }
  if (!valid(d)) { tip('low'); return; }
  const k = edited || kind === 'blank' ? 'own' : kind, nm = $('name').value.trim(); dlg.close(); onDone(d, k, nm && nm !== t.names[k] ? nm : null);
};
new ResizeObserver(() => { if (dlg.open) draw(); }).observe(c);
