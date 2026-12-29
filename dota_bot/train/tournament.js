// Турнир дуэлей 1 на 1. В каждом поколении бойцы дерутся с чемпионом, бывшими чемпионами
// и соперниками на правилах. Лучший вызывает чемпиона на матч: победил, занял трон.
// Запуск: node tournament.js [поколений] [файл с начальными весами]
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const { Duel, ruleBrain, netBrain, exactCreep, points, DUEL_SIZE } = require('./duel');
const { makePolicy, SIZE } = require('./net');

const ALL = SIZE + DUEL_SIZE, POP = 48, HALL = 12, TITLE = 12;
const CHAMP = POP, CENTER = POP + 1, FIRST = POP + 2, SLOTS = FIRST + 1 + HALL, RULES = -1, EXACT = -2;
const MAX = 4096; // матчей за один раз
const FILE = path.join(__dirname, 'champion.json');

if (!isMainThread) {
  const { bank, match, score, stats } = workerData, game = new Duel();
  const styles = ruleBrain(null, true), exact = ruleBrain(exactCreep(0));
  parentPort.on('message', ({ from, step, count }) => {
    const brains = new Map([[RULES, styles], [EXACT, exact]]);
    const get = (i) => {
      if (!brains.has(i)) { const w = bank.slice(i * ALL, (i + 1) * ALL); brains.set(i, netBrain(w.subarray(SIZE), makePolicy(w.subarray(0, SIZE)))); }
      return brains.get(i);
    };
    for (let j = from; j < count; j += step) {
      game.reset(match[j * 3 + 2], match[j * 3 + 1] >= 0).play(get(match[j * 3]), get(match[j * 3 + 1]));
      score[j * 2] = points(game, 0); score[j * 2 + 1] = points(game, 1);
      const [a, b] = game.heroes;
      stats.set([a.last, a.deny, a.kills, a.deaths, a.dealt, a.lost, b.last], j * 7);
    }
    parentPort.postMessage(0);
  });
} else main();

async function main() {
  const gens = Number(process.argv[2] || 1000);
  const shared = (n) => new Float64Array(new SharedArrayBuffer(n * 8));
  const bank = shared(SLOTS * ALL), match = shared(MAX * 3), score = shared(MAX * 2), stats = shared(MAX * 7);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
  const slot = (i) => bank.subarray(i * ALL, (i + 1) * ALL);
  const start = JSON.parse(fs.readFileSync(path.join(__dirname, process.argv[3] || 'champion.json'), 'utf8')).weights;
  for (const i of [CHAMP, CENTER, FIRST]) slot(i).set(start);
  let hall = 1; // первый в зале славы: начальная сеть
  const n = Math.max(1, Math.min(8, os.cpus().length - 4));
  const workers = Array.from({ length: n }, () => new Worker(__filename, { workerData: { bank, match, score, stats } }));
  for (const w of workers) w.on('error', (e) => { throw e; });
  const fight = async (list) => { // [[кто, с кем, зерно]] -> счёт обеих сторон
    list.forEach((m, j) => match.set(m, j * 3));
    await Promise.all(workers.map((w, i) => new Promise((ok) => { w.once('message', ok); w.postMessage({ from: i, step: n, count: list.length }); })));
    return list.map((_, j) => [score[j * 2], score[j * 2 + 1]]);
  };
  const seed = () => Math.floor(Math.random() * 2e9);
  // Матч за титул. Мало победить чемпиона (каждый бой дважды, со сменой сторон):
  // надо ещё сыграть лучше него против остальных, иначе выигрывает тот, кто приспособился к одному сопернику.
  const title = async (who, bouts) => {
    const list = [];
    for (let k = 0; k < bouts; k++) { const s = seed(); list.push([who, CHAMP, s], [CHAMP, who, s]); }
    for (let k = 0; k < bouts * 2; k++) {
      const s = seed(), foe = k % 4 ? RULES : FIRST + Math.floor(Math.random() * hall);
      list.push([who, foe, s], [CHAMP, foe, s]);
    }
    const r = await fight(list);
    let duel = 0, others = 0;
    for (let k = 0; k < bouts; k++) duel += r[2 * k][0] + r[2 * k + 1][1] - r[2 * k][1] - r[2 * k + 1][0];
    for (let k = bouts; k < bouts * 3; k++) others += r[2 * k][0] - r[2 * k + 1][0];
    return duel > 0 && others > 0;
  };
  const exam = async (who, foe = RULES, count = 200) => {
    const r = await fight(Array.from({ length: count }, (_, k) => [who, foe, 3e9 + k])), s = Array(7).fill(0);
    for (let j = 0; j < count; j++) for (let k = 0; k < 7; k++) s[k] += stats[j * 7 + k] / count;
    return { score: r.reduce((a, x) => a + x[0], 0) / count, wins: r.filter((x) => x[0] > x[1]).length / count, s };
  };
  const show = (name, e) => `${name}: счёт ${e.score.toFixed(2)}, побед ${(100 * e.wins).toFixed(0)}%, добил ${e.s[0].toFixed(1)}, денай ${e.s[1].toFixed(1)}, убийств ${e.s[2].toFixed(2)}, смертей ${e.s[3].toFixed(2)}, нанёс ${e.s[4].toFixed(2)}, получил ${e.s[5].toFixed(2)}`;

  console.log(show('правила', await exam(EXACT)));
  console.log(show('начало ', await exam(CHAMP)));
  const m = new Float64Array(ALL), v = new Float64Array(ALL), noise = new Float64Array(POP / 2 * ALL);
  const t0 = Date.now(), log = [];
  let thrones = 0, last = 0;
  for (let gen = 1; gen <= gens; gen++) {
    const f = gen / gens, sigma = 0.07 - 0.04 * f, rate = 0.012 * (1 - f) + 0.002, center = slot(CENTER);
    // Сеть добивания (первые SIZE весов) заморожена: она уже хороша, учится только дуэль.
    for (let k = 0; k < noise.length; k++) noise[k] = k % ALL < SIZE ? 0 : gauss();
    for (let i = 0; i < POP; i++) {
      const w = slot(i), off = (i >> 1) * ALL, sign = i % 2 ? -1 : 1;
      for (let k = 0; k < ALL; k++) w[k] = center[k] + sign * sigma * noise[off + k];
    }
    // Условия у всех одинаковые: те же соперники и те же зёрна.
    const foes = [CHAMP, FIRST + Math.floor(Math.random() * hall), RULES, RULES, RULES, RULES].map((x) => [x, seed()]);
    const list = [];
    for (let i = 0; i < POP; i++) for (const [x, s] of foes) list.push([i, x, s]);
    const r = await fight(list), fit = Array.from({ length: POP }, (_, i) => foes.reduce((a, _, k) => a + r[i * foes.length + k][0], 0));
    const order = fit.map((_, i) => i).sort((a, b) => fit[a] - fit[b]), rank = Array(POP);
    order.forEach((i, k) => { rank[i] = k / (POP - 1) - 0.5; });
    const best = order[POP - 1];

    // Лучший боец бросает вызов. Раз в 10 поколений это делает и «средний» боец.
    let winner = (await title(best, TITLE)) ? best : gen % 10 === 0 && (await title(CENTER, TITLE * 2)) ? CENTER : -1;
    // Второй матч отсеивает случайные победы.
    if (winner >= 0 && (await title(winner, TITLE * 2))) {
      slot(CHAMP).set(slot(winner)); thrones++; last = gen;
      if (thrones % 3 === 0) { // часть чемпионов остаётся в зале славы
        const at = hall <= HALL ? hall++ : 1 + Math.floor(Math.random() * HALL);
        slot(FIRST + at).set(slot(CHAMP));
      }
    }
    for (let k = SIZE; k < ALL; k++) {
      let g = 0;
      for (let p = 0; p < POP / 2; p++) g += (rank[2 * p] - rank[2 * p + 1]) * noise[p * ALL + k];
      g = g / (POP / 2) - 0.0003 * center[k];
      m[k] = 0.9 * m[k] + 0.1 * g; v[k] = 0.99 * v[k] + 0.01 * g * g;
      center[k] += rate * (m[k] / (1 - 0.9 ** gen)) / (Math.sqrt(v[k] / (1 - 0.99 ** gen)) + 1e-8);
    }
    if (gen % Math.max(5, Math.round(gens / 20)) === 0 || gen === gens) {
      const e = await exam(CHAMP), c = await exam(CENTER);
      log.push([gen, e.score, c.score]);
      console.log(`${String(Math.round((Date.now() - t0) / 1000)).padStart(4)} с  пок. ${String(gen).padStart(4)}  титул переходил ${thrones} раз (последний в ${last})  ${show('чемпион', e)} | средний ${c.score.toFixed(2)}`);
      fs.writeFileSync(FILE, JSON.stringify({ weights: Array.from(slot(CHAMP)), center: Array.from(center), hall: Array.from({ length: hall }, (_, i) => Array.from(slot(FIRST + i))), gen, thrones, log }));
    }
  }
  await Promise.all(workers.map((w) => w.terminate()));
}
