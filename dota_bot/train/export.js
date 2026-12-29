// Переносит веса сети в Lua для Доты и пишет контрольные примеры для проверки.
'use strict';
const fs = require('fs'), path = require('path');
const { Lane, LOOK, FEATURES, C } = require('./sim');
const { makePolicy, SIZE, H } = require('./net');
const duel = require('./duel');

const model = JSON.parse(fs.readFileSync(path.join(__dirname, 'champion.json'), 'utf8'));
const num = (x) => String(Number(x.toPrecision(6)));
const all = model.weights.map((x) => Number(num(x))), w = all.slice(0, SIZE), dw = all.slice(SIZE);
const save = (name, head, list) => fs.writeFileSync(path.join(__dirname, '../bots', name),
  `-- Создано train/export.js, руками не менять.\nreturn {\n\t${head},\n\tweights = {\n${
    Array.from({ length: Math.ceil(list.length / 12) }, (_, i) => '\t\t' + list.slice(i * 12, i * 12 + 12).map(num).join(', ')).join(',\n')
  },\n\t},\n}\n`);
save('brain_weights.lua', `features = ${FEATURES}, hidden = ${H},\n\tlook = { ${LOOK.join(', ')} }`, w);
save('duel_weights.lua', `inputs = ${duel.INPUTS}, hidden = ${duel.HIDDEN}, modes = ${duel.MODES}`, dw);

// Примеры: входы и ответ сети. Lua обязана отвечать так же.
const policy = makePolicy(w), samples = [];
for (let seed = 1; samples.length < 300; seed++) {
  let n = 0;
  new Lane().reset(seed).play((env) => {
    const a = policy(env);
    if (n++ % 17 === 0 && samples.length < 300) {
      const live = [...Array(C).keys()].filter((i) => env.hp[i] > 0);
      samples.push({ rows: live.map((i) => Array.from(env.features.slice(i * FEATURES, (i + 1) * FEATURES))), answer: live.indexOf(a) + 1 });
    }
    return a;
  });
}
fs.writeFileSync(path.join(__dirname, '../tests/brain_samples.lua'), 'return {\n' + samples.map((s) =>
  `{ answer = ${s.answer}, rows = { ${s.rows.map((r) => `{ ${r.map((x) => x.toFixed(6)).join(', ')} }`).join(', ')} } },`).join('\n') + '\n}\n');

// То же для сети движения.
const lines = [], game = new duel.Duel(), hidden = new Float64Array(duel.HIDDEN);
const watch = duel.ruleBrain(duel.exactCreep(0)), rule = watch.mode;
watch.mode = (g, me) => {
  const f = Array.from(g.sense(me, new Float64Array(duel.INPUTS)), (x) => Number(x.toFixed(6)));
  if (g.r() < 0.05) lines.push(`{ answer = ${duel.forward(dw, f, hidden)}, input = { ${f.join(', ')} } },`);
  return rule(g, me);
};
for (let seed = 1; lines.length < 300; seed++) game.reset(seed).play(watch, duel.ruleBrain(null, true));
fs.writeFileSync(path.join(__dirname, '../tests/duel_samples.lua'), 'return {\n' + lines.slice(0, 300).join('\n') + '\n}\n');
console.log('Готово: веса записаны в bots, всего', all.length);
