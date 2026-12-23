// Обучение в полёте: подсказка сменяется, когда игрок сделал то, о чём она просит.
import { L, t } from './i18n.js';

const $ = (id) => document.getElementById(id);
const STEPS = [
  { id: 'turn', done: ({ S }, m, dt) => (m.v = (m.v || 0) + (S.auto ? 0 : (Math.abs(S.yaw) + Math.abs(S.pitch)) * dt)) > 0.7 },
  { id: 'gas', mark: 'bGo', done: ({ gas }, m, dt) => (m.v = (m.v || 0) + (gas ? dt : 0)) > 1 },
  { id: 'moon', mark: 'moon', done: ({ S, found }) => S.focus === 'moon' || found.has('moon') },
  { id: 'scan', done: ({ found }) => found.has('moon') },
  { id: 'time', mark: 'faster', done: ({ S }) => Math.abs(S.rate) >= 3 },
  { id: 'end', done: (c, m, dt) => (m.v = (m.v || 0) + dt) > 9 },
];

export class Coach {
  constructor(touch, rows) { this.touch = touch; this.rows = rows; this.i = -1; $('coachSkip').onclick = () => this.stop(); }
  get on() { return this.i >= 0; }
  static get fresh() { return !localStorage.getItem('solar.coach'); }
  start() { this.go(0); }
  stop() { this.i = -1; this.mark(null); $('coach').hidden = true; localStorage.setItem('solar.coach', '1'); }
  go(i) {
    if (i >= STEPS.length) return this.stop();
    this.i = i; this.m = {}; this.show();
  }
  show() {
    if (!this.on) return;
    const s = STEPS[this.i], [head, mouse, finger] = L.coach[s.id];
    $('coachStep').textContent = s.id === 'end' ? '' : t('step', { a: this.i + 1, b: STEPS.length - 1 });
    $('coachHead').textContent = head; $('coachText').textContent = this.touch && finger ? finger : mouse;
    $('coachSkip').textContent = s.id === 'end' ? t('ok') : t('skip');
    $('coach').hidden = false; this.mark(s.mark);
  }
  mark(what) {
    document.querySelectorAll('.mark').forEach((e) => e.classList.remove('mark'));
    if (!what) return;
    if (what === 'moon') { this.rows.moon.classList.add('mark'); this.rows.moon.scrollIntoView({ block: 'nearest' }); $('listBtn').classList.add('mark'); } else $(what).classList.add('mark');
  }
  update(dt, c) { if (this.on && STEPS[this.i].done(c, this.m, dt)) this.go(this.i + 1); }
}
