// Какая прокачка лучше для нынешней сети: node builds.js
'use strict';
const { Duel, BUILDS, ruleBrain, netBrain, points } = require('./duel');
const { makePolicy, SIZE } = require('./net');
const w = Float64Array.from(require('./champion.json').weights), brain = netBrain(w.subarray(SIZE), makePolicy(w.subarray(0, SIZE)));
const game = new Duel(), styles = ruleBrain(null, true), n = 1200, all = BUILDS.map(() => []);
for (let i = 0; i < n; i++) BUILDS.forEach((_, b) => { game.reset(7e8 + i, false, b).play(brain, styles); all[b].push(points(game)); });
all.forEach((list, b) => {
  const d = list.map((x, i) => x - all[0][i]), m = d.reduce((x, y) => x + y) / n, e = 2 * Math.sqrt(d.reduce((x, y) => x + (y - m) ** 2, 0) / n / n);
  console.log(BUILDS[b], 'счёт', (list.reduce((x, y) => x + y) / n).toFixed(2), 'к первой', m.toFixed(2), '±', e.toFixed(2));
});
