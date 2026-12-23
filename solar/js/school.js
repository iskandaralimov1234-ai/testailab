// Режим для школы: урок из восьми остановок и сравнение планет в настоящем масштабе.
import { BODIES } from './data.js';
import { L, t, nf, factLabel, factValue } from './i18n.js';
import { ball } from './birthday.js';
import { voice } from './voice.js';

const $ = (id) => document.getElementById(id);
const STOPS = [{ body: 'sun', rate: 3 }, { all: true, rate: 7 }, { body: 'earth', rate: 3 }, { body: 'moon', rate: 4 }, { body: 'venus', rate: 3 }, { body: 'jupiter', rate: 3, pair: ['jupiter', 'earth'] }, { body: 'saturn', rate: 3 }, { body: 'halley', rate: 5, date: Date.UTC(2061, 7, 10) }];
const SIZED = BODIES.filter((b) => b.facts[0][0] === 'diam');
const diam = (id) => SIZED.find((b) => b.id === id).facts[0][1];

export class School {
  // game: { goto(stop), end(), open(dialogId), tex(id) }
  constructor(game) {
    this.game = game; this.i = -1;
    let big = false; try { big = localStorage.getItem('solar.big') === '1'; } catch { /* ничего */ }
    $('bigText').checked = big; document.body.classList.toggle('big-text', big);
    $('bigText').onchange = (e) => { document.body.classList.toggle('big-text', e.target.checked); localStorage.setItem('solar.big', e.target.checked ? '1' : '0'); };
    $('lessonGo').onclick = () => { $('school').close(); this.go(0); };
    $('compareGo').onclick = () => { $('school').close(); this.compare('jupiter', 'earth'); };
    $('lPrev').onclick = () => this.go(this.i - 1);
    $('lNext').onclick = () => this.go(this.i + 1);
    $('lClose').onclick = () => this.stop();
    $('lAnswerBtn').onclick = () => { $('lAnswer').hidden = false; $('lAnswerBtn').hidden = true; };
    $('lPair').onclick = () => this.compare(...STOPS[this.i].pair);
    $('lSay').onclick = () => { if (voice.talking) voice.stop(); else this.game.say(L.lesson[this.i].slice(0, 2).join('. '), $('lSay'), false, `lesson-${this.i + 1}`); };
    $('cmpA').onchange = $('cmpB').onchange = () => this.draw();
  }
  get on() { return this.i >= 0; }
  go(i) {
    if (i < 0) return;
    if (i >= STOPS.length) { this.stop(); this.game.end(true); return; }
    voice.stop();
    if (!this.on) document.body.classList.add('lesson');
    this.i = i; this.game.goto(STOPS[i]); this.show();
  }
  show() {
    if (!this.on) return;
    const [head, text, ask, answer] = L.lesson[this.i];
    $('lStep').textContent = t('of', { a: this.i + 1, b: STOPS.length });
    $('lHead').textContent = head; $('lText').textContent = text; $('lAsk').textContent = ask; $('lAnswer').textContent = answer;
    $('lAnswer').hidden = true; $('lAnswerBtn').hidden = false; $('lPair').hidden = !STOPS[this.i].pair;
    $('lPrev').disabled = this.i === 0; $('lNext').textContent = this.i === STOPS.length - 1 ? t('finish') : t('next');
    $('lesson').hidden = false; $('lesson').scrollTop = 0;
  }
  stop() { if (!this.on) return; this.i = -1; voice.stop(); $('lesson').hidden = true; document.body.classList.remove('lesson'); this.game.end(false); }

  names() {
    for (const s of [$('cmpA'), $('cmpB')]) { const v = s.value; s.replaceChildren(...SIZED.map((b) => new Option(L.bodies[b.id][0], b.id))); s.value = v || s.options[0].value; }
  }
  compare(a, b) { this.names(); $('cmpA').value = a; $('cmpB').value = b; this.game.open('compare'); this.draw(); }
  draw() {
    const ids = [$('cmpA').value, $('cmpB').value], d = ids.map(diam), c = $('cmpView'), W = (c.width = 960), H = (c.height = 440), x = c.getContext('2d');
    x.fillStyle = '#07080c'; x.fillRect(0, 0, W, H);
    // Общий масштаб: оба тела целиком входят в кадр, кольца Сатурна тоже
    const reach = ids.map((id, k) => d[k] * (id === 'saturn' ? 2.3 : 1)), k = Math.min((W - 120) / (reach[0] + reach[1]), (H - 40) / Math.max(...d));
    let left = (W - k * (reach[0] + reach[1]) - 40) / 2;
    ids.forEach((id, n) => {
      const r = Math.max(1, (d[n] * k) / 2), w = reach[n] * k, cx = left + w / 2, cy = H / 2; left += w + 40;
      if (id === 'sun') {
        const g = x.createRadialGradient(cx, cy, 0, cx, cy, r); g.addColorStop(0, '#fff0c4'); g.addColorStop(0.7, '#ffbe58'); g.addColorStop(1, '#f07a1c');
        x.fillStyle = g; x.beginPath(); x.arc(cx, cy, r, 0, 7); x.fill(); return;
      }
      const ring = (a, b) => { x.save(); x.translate(cx, cy); x.rotate(-0.12); x.scale(1, 0.2); x.strokeStyle = '#cdb27a'; x.lineWidth = r * 0.62; x.beginPath(); x.arc(0, 0, r * 1.88, a, b); x.stroke(); x.restore(); };
      if (id === 'saturn') ring(Math.PI, Math.PI * 2);
      const img = this.game.tex(id);
      if (img) { const s = ball(img, r, [-0.6, 0.35, 0.8], 0.6, 0, 1024); x.drawImage(s, cx - s.width / 2, cy - s.height / 2); }
      if (id === 'saturn') ring(0, Math.PI);
    });
    const big = d[0] >= d[1] ? 0 : 1, ratio = d[big] / d[1 - big], name = (i) => L.bodies[ids[i]][0];
    $('cmpText').textContent = ratio < 1.1 ? t('cmpSame') : `${t('cmpWide', { a: name(big), n: L.times(ratio < 10 ? +ratio.toFixed(1) : Math.round(ratio), nf(ratio, ratio < 10 ? 1 : 0, 0)) })}. ${ratio ** 3 >= 2 ? t('cmpVol', { n: nf(+(ratio ** 3).toPrecision(2)), b: name(1 - big) }) : ''}`;
    $('cmpFacts').replaceChildren(...ids.map((id) => {
      const box = document.createElement('div'), h = document.createElement('h3'), dl = document.createElement('dl');
      h.textContent = L.bodies[id][0];
      for (const f of BODIES.find((b) => b.id === id).facts) { const r = document.createElement('div'), a = document.createElement('dt'), b = document.createElement('dd'); a.textContent = factLabel(f); b.textContent = factValue(f); r.append(a, b); dl.append(r); }
      box.append(h, dl); return box;
    }));
  }
}
