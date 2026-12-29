// Образец для check_fast.py: играет бои и учит на старом коде, печатает итоги. Сам по себе не нужен.
'use strict';
const fs = require('fs'), path = require('path');
const { Duel, ruleBrain, netBrain, beats, DUEL_SIZE } = require('./duel');
const { makePolicy, SIZE } = require('./net');
const S = require('./steps');
const [file, fights, out] = [process.argv[2], Number(process.argv[3]), process.argv[4]];
const saved = JSON.parse(fs.readFileSync(file, 'utf8')), policy = makePolicy(Float64Array.from(saved.weights.slice(0, SIZE)));
const nets = [saved.net.slice(0, DUEL_SIZE), saved.champ, ...saved.old.slice(0, 3)].map((w) => netBrain(Float64Array.from(w), policy)), rules = ruleBrain(null, true);
const KEYS = ['x', 'hp', 'max', 'D', 'mana', 'charges', 'last', 'deny', 'kills', 'deaths', 'dealt', 'lost', 'rains', 'ults', 'low', 'ready'];
const g = new Duel(), games = [];
for (let k = 0; k < fights; k++) {
  // виды: сеть с сетью, сеть с правилами, правила с правилами; начало боя и ошибки по кругу
  const kind = k % 4, side = k >> 2 & 1, start = k % 5, a = kind === 3 ? rules : nets[k % nets.length], b = kind >= 2 ? rules : nets[(k >> 1) % nets.length];
  g.reset(k * 7919 + 13, kind < 2 || k % 8 === 3); // при k % 8 === 3 оба Sniper играют по правилам
  if (start === 4) g.late(); else if (start === 3) g.clash(); else if (start) g.wound(start === 1 ? side : 1 - side);
  if (k % 3 === 0) g.sloppy(1 - side, 0.07);
  g.play(side ? b : a, side ? a : b);
  let crowd = 0; for (let i = 0; i < g.top; i++) crowd += g.x[i] + g.hp[i] * 3;
  games.push([...g.heroes.flatMap((h) => KEYS.map((n) => h[n])), crowd, g.r(), beats(g, 0) ? 1 : 0]);
}
// Один шаг обучения на случайных решениях: сами вероятности, оценка судьи и производные.
let seed = 5; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const n = 1000, X = new Float32Array(n * S.VI), rows = [], w = Float64Array.from(saved.net), grad = new Float64Array(S.ALL), z = S.desk();
let ent = 0, miss = 0;
for (let i = 0; i < n; i++) {
  for (let k = 0; k < S.VI; k++) X[i * S.VI + k] = rnd() * 3 - 1.5;
  if (rnd() < 0.6) X[i * S.VI + 20] = 0;
  if (rnd() < 0.6) X[i * S.VI + 21] = 0;
  S.chances(w, X, i * S.VI, z.h, z.p);
  let act = Math.floor(rnd() * S.M); while (z.p[act] === 0) act--;
  const row = [act, z.p[act] * (0.7 + 0.6 * rnd()), rnd() * 4 - 2, rnd() * 4 - 2];
  S.learn(w, grad, X, i * S.VI, ...row, 0.01, z); ent += z.ent; miss += z.miss * z.miss;
  rows.push(row);
}
fs.writeFileSync(path.resolve(out), JSON.stringify({ games, X: Array.from(X), rows, grad: Array.from(grad), ent, miss }));
