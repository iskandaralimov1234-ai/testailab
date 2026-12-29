// Сравнивает сети по видам соперников: node versus.js файл1.json файл2.json
// Первая сеть нынешняя, вторая новая.
'use strict';
const { Duel, ruleBrain, netBrain, exactCreep, points } = require('./duel');
const { makePolicy, SIZE } = require('./net');
const load = (f) => { const w = Float64Array.from(require(require('path').resolve(__dirname, f)).weights); return netBrain(w.subarray(SIZE), makePolicy(w.subarray(0, SIZE))); };
const files = process.argv.slice(2), brains = files.map(load), styles = ruleBrain(null, true), game = new Duel();
function test(name, brain, want, foe, seed = 4e9, n = 500) {
  const s = [0, 0, 0, 0, 0, 0, 0, 0];
  for (let i = 0, k = 0; k < n; i++) {
    game.reset(seed + i, want === 'mirror');
    if (want === 'human' ? !game.heroes[1].human : want !== 'mirror' && !!game.heroes[1].hunter !== (want === 'hunter')) continue;
    k++; game.play(brain, foe);
    const p = points(game), h = game.heroes[0];
    [p, p > points(game, 1) ? 100 : 0, h.last, h.kills * 100, h.deaths * 100, h.dealt * 100, h.rains, h.ults].forEach((x, j) => { s[j] += x / n; });
  }
  console.log(`  ${name.padEnd(22)} счёт ${s[0].toFixed(2).padStart(6)}  побед ${s[1].toFixed(0).padStart(3)}%  добил ${s[2].toFixed(1)}  на 100 игр: убийств ${s[3].toFixed(1)}, смертей ${s[4].toFixed(1)}  нанёс ${s[5].toFixed(0)}%  шрапнель ${s[6].toFixed(1)} ульта ${s[7].toFixed(2)}`);
}
for (const [title, want] of [['Сильный игрок', 'human'], ['Охотники (прыжок, стан)', 'hunter'], ['Стрелки и маги', 'other']]) {
  console.log(title);
  test('правила', ruleBrain(exactCreep(0)), want, styles);
  brains.forEach((b, i) => test(files[i], b, want, styles));
}

// Разница вторая минус первая на одних и тех же играх, со средней погрешностью (2 сигмы).
function paired(title, n, play) {
  const d = Array.from({ length: n }, (_, i) => play(i)), m = d.reduce((x, y) => x + y) / n;
  const e = 2 * Math.sqrt(d.reduce((x, y) => x + (y - m) ** 2, 0) / n / n);
  console.log(`  ${title.padEnd(28)} ${m >= 0 ? '+' : ''}${m.toFixed(2)} ± ${e.toFixed(2)}${Math.abs(m) > e ? '' : '  (не доказано)'}`);
}
if (brains.length > 1) {
  const [one, two] = brains;
  console.log(`Разница счёта: ${files[1]} против ${files[0]}`);
  const run = (seed, a, b, mirror, side) => { game.reset(seed, mirror).play(a, b); return points(game, side); };
  for (const want of ['human', true, false]) {
    let seed = 5e8;
    paired(want === 'human' ? 'против сильного игрока' : want ? 'против охотников' : 'против стрелков и магов', 600, () => {
      do game.reset(++seed); while (want === 'human' ? !game.heroes[1].human : !!game.heroes[1].hunter !== want);
      return run(seed, two, styles, false, 0) - run(seed, one, styles, false, 0);
    });
  }
  let wins = 0;
  paired('друг с другом', 500, (i) => {
    const s = 6e8 + i, x = run(s, two, one, true, 0) - points(game, 1), y = run(s, one, two, true, 1) - points(game, 0);
    wins += (x > 0) + (y > 0);
    return (x + y) / 2;
  });
  console.log(`  побед друг с другом: ${(wins / 10).toFixed(0)}%`);
}
