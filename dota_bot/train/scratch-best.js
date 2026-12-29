// Лучшая версия новичка: турнир каждый с каждым только между его поколениями. Запуск: node scratch-best.js
'use strict';
const fs = require('fs'), path = require('path');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const { Duel, ruleBrain, netBrain, points } = require('./duel');
const { makePolicy, SIZE } = require('./net');
const FILE = path.join(__dirname, 'scratch.json'), GAMES = 40, ALL = 6;
const make = (a) => { const w = Float64Array.from(a); return netBrain(w.subarray(SIZE), makePolicy(w.subarray(0, SIZE))); };
const s = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const picks = s.log.map((p, i) => i).filter((i) => s.log[i].gen >= s.gen * 0.6 && (s.log[i].gen % 100 === 0 || i >= s.log.length - 4));

if (!isMainThread) {
  const g = new Duel(), brains = picks.map((i) => make(s.snaps[i])), rules = ruleBrain(null, true), out = [];
  let job = 0;
  for (let a = 0; a < picks.length; a++) for (let b = a + 1; b < picks.length; b++) if (job++ % ALL === workerData) {
    let win = 0;
    for (let k = 0; k < GAMES; k++) { const side = k & 1; g.reset(1.2e9 + (k >> 1), true).play(brains[side ? b : a], brains[side ? a : b]); win += points(g, side) > points(g, 1 - side); }
    out.push([a, b, win / GAMES]);
  }
  const exam = [];
  for (let a = 0; a < picks.length; a++) if (a % ALL === workerData) {
    const r = { a, wins: 0, kills: 0, deaths: 0, last: 0 }, n = 200;
    for (let k = 0; k < n; k++) { g.reset(1.4e9 + k).play(brains[a], rules); const h = g.heroes[0]; r.wins += (points(g) > points(g, 1)) / n; for (const x of ['kills', 'deaths', 'last']) r[x] += h[x] / n; }
    exam.push(r);
  }
  parentPort.postMessage({ out, exam });
} else {
  Promise.all(Array.from({ length: ALL }, (_, i) => new Promise((ok, no) => new Worker(__filename, { workerData: i }).once('message', ok).once('error', no)))).then((parts) => {
    const wins = picks.map(() => 0), exam = [];
    for (const p of parts) { for (const [a, b, w] of p.out) { wins[a] += w; wins[b] += 1 - w; } for (const e of p.exam) exam[e.a] = e; }
    const order = picks.map((_, i) => i).sort((x, y) => wins[y] - wins[x]);
    for (const i of order) console.log(`поколение ${String(s.log[picks[i]].gen).padStart(4)}  побед над своими ${(100 * wins[i] / (picks.length - 1)).toFixed(0)}%  | проверка на правилах: побед ${(100 * exam[i].wins).toFixed(0)}% добил ${exam[i].last.toFixed(1)} убийств/смертей на 100: ${(100 * exam[i].kills).toFixed(0)}/${(100 * exam[i].deaths).toFixed(0)}`);
    const best = picks[order[0]];
    s.weights = s.snaps[best]; s.best = s.log[best].gen;
    fs.writeFileSync(FILE, JSON.stringify(s));
  });
}
