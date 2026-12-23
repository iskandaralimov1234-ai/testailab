// Викторина: четыре вопроса по фактам карточки и один по рассказу.
import { BODIES } from './data.js';
import { L, t, factValue } from './i18n.js';

const $ = (id) => document.getElementById(id);
const group = (key) => (/^to[A-Z]/.test(key) ? 'dist' : key);
const mix = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
export const PART_AT = [1, 3, 6, 10, 15]; // сколько викторин нужно для каждой детали корабля

export function questions(id) {
  const body = BODIES.find((b) => b.id === id), [ask, right, ...wrong] = L.bodies[id][3];
  const list = body.facts.map((f) => {
    const [key, , unit, own] = f, ok = factValue(f);
    const others = own ? own.map((v) => factValue([key, v, unit]))
      : [...new Set(BODIES.flatMap((b) => b.facts.filter((g) => b.id !== id && group(g[0]) === group(key)).map(factValue)))].filter((v) => v !== ok);
    return { ask: L.ask[group(key)], ok, options: mix([ok, ...mix(others).slice(0, 2)]) };
  });
  return mix([...list, { ask, ok: right, options: mix([right, ...wrong]) }]);
}

export class Quiz {
  constructor(onPass) {
    this.onPass = onPass;
    try { this.passed = new Set(JSON.parse(localStorage.getItem('solar.quiz') || '[]').filter((id) => BODIES.some((b) => b.id === id))); } catch { this.passed = new Set(); }
    $('qNext').onclick = () => this.next();
    $('qAgain').onclick = () => this.start(this.id);
  }
  get parts() { return PART_AT.filter((n) => this.passed.size >= n).length; }
  start(id) {
    this.id = id; this.list = questions(id); this.i = -1; this.score = 0;
    $('qTitle').textContent = t('quizH', { n: L.bodies[id][0] });
    this.next();
  }
  next() {
    this.i++;
    $('qNote').textContent = ''; $('qAgain').hidden = $('qDone').hidden = true; $('qNext').hidden = true;
    if (this.i >= this.list.length) return this.end();
    const q = this.list[this.i];
    $('qStep').textContent = t('quizQ', { a: this.i + 1, b: this.list.length }); $('qAsk').textContent = q.ask;
    $('qOpts').replaceChildren(...q.options.map((o) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'plain'; b.textContent = o; b.onclick = () => this.answer(b, o); return b; }));
  }
  answer(btn, o) {
    const q = this.list[this.i], good = o === q.ok;
    if (good) this.score++;
    for (const b of $('qOpts').children) { b.disabled = true; if (b.textContent === q.ok) b.classList.add('right'); }
    if (!good) btn.classList.add('wrong');
    $('qNote').textContent = good ? t('quizRight') : t('quizWrong', { a: q.ok });
    $('qNext').hidden = false; $('qNext').focus();
  }
  end() {
    const ok = this.score >= 4, before = this.parts, fresh = ok && !this.passed.has(this.id);
    if (fresh) { this.passed.add(this.id); localStorage.setItem('solar.quiz', JSON.stringify([...this.passed])); }
    $('qStep').textContent = ''; $('qAsk').textContent = t('quizScore', { a: this.score, b: this.list.length }); $('qOpts').replaceChildren();
    const next = PART_AT[this.parts];
    const reward = this.parts > before ? t('quizPart', { p: L.parts[before] }) : next ? t('quizMore', { n: next - this.passed.size }) : t('quizFull');
    $('qNote').textContent = ok ? `${t('quizPass')} ${reward}` : t('quizFail');
    $('qAgain').hidden = ok; $('qDone').hidden = false; $('qDone').focus();
    if (ok) this.onPass(this.parts > before);
  }
  reset() { this.passed.clear(); localStorage.removeItem('solar.quiz'); }
}
