// Финал: выбирает лучшего из чемпиона, среднего бойца и зала славы и пишет его в champion.json.
// Выбор и итоговая проверка идут на разных играх, которых не было в обучении.
'use strict';
const fs = require('fs'), path = require('path');
const { Duel, ruleBrain, netBrain, exactCreep, points } = require('./duel');
const { makePolicy, SIZE } = require('./net');
const FILE = path.join(__dirname, 'champion.json');
const make = (w) => { const f = Float64Array.from(w); return netBrain(f.subarray(SIZE), makePolicy(f.subarray(0, SIZE))); };
const rules = ruleBrain(null, true), exact = ruleBrain(exactCreep(0)), game = new Duel();

function play(a, b, n, seed, mirror = false) {
  const s = { score: 0, wins: 0, last: 0, deny: 0, dealt: 0, lost: 0, kills: 0, deaths: 0 };
  for (let i = 0; i < n; i++) {
    game.reset(seed + i, mirror).play(a, b);
    const p = points(game, 0), h = game.heroes[0];
    s.score += p / n; s.wins += (p > points(game, 1) ? 1 : 0) / n;
    for (const k of ['last', 'deny', 'dealt', 'lost', 'kills', 'deaths']) s[k] += h[k] / n;
  }
  return s;
}

const model = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const list = [['чемпион', model.weights], ['средний', model.center], ...model.hall.slice(-4).map((w, i) => [`зал славы ${i + 1}`, w])]
  .map(([name, w]) => ({ name, w, brain: make(w) }));
for (const x of list) {
  x.sum = 2 * play(x.brain, rules, 500, 2.5e9).score + play(x.brain, exact, 200, 2.6e9, true).score;
  for (const y of list) if (y !== x) x.sum += play(x.brain, y.brain, 40, 2.7e9, true).score / (list.length - 1);
  console.log(`${x.name.padEnd(14)} ${(x.sum / 4).toFixed(2)}`);
}
const best = list.reduce((a, b) => (b.sum > a.sum ? b : a));
model.weights = best.w;
fs.writeFileSync(FILE, JSON.stringify(model));
console.log(`\nВ бота идёт: ${best.name}. Проверка на 1000 новых игр против соперников на правилах:`);
const old = path.join(__dirname, 'duel-before.json');
const rows = [['правила', exact], ...(fs.existsSync(old) ? [['сеть до турнира', make(JSON.parse(fs.readFileSync(old, 'utf8')).weights)]] : []), ['лучший боец', best.brain]];
for (const [name, brain] of rows) {
  const s = play(brain, rules, 1000, 4e9);
  console.log(`${name.padEnd(16)} счёт ${s.score.toFixed(2)}  побед ${(100 * s.wins).toFixed(0)}%  добил ${s.last.toFixed(1)}  денай ${s.deny.toFixed(1)}  нанёс ${(100 * s.dealt).toFixed(0)}%  получил ${(100 * s.lost).toFixed(0)}%  убийств ${s.kills.toFixed(3)}  смертей ${s.deaths.toFixed(3)}`);
}
