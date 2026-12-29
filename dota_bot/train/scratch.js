// Опыт как у OpenAI: Sniper начинает со случайных весов и учится только на боях с собой.
// Соперники: он сам нынешний, чемпион и прежние чемпионы. Других обученных ботов здесь нет.
// Больше чем в половине боёв соперник (он же сам) ошибается, как человек: забывает отойти. Без ошибок оба так осторожны, что убивать некого.
// Чемпион: раз в STEP поколений новичок дерётся с ним, и дальше передаётся только победитель. После LOSE поражений подряд новичок снова начинает с чемпиона.
// Новичок побеждает, если в прямых боях не слабее (EVEN) и заметно лучше чемпиона наказывает ошибки (GAIN: убийства минус смерти за бой).
// Победа считается по убийствам, при равенстве по очкам. За убийство дают KILL, за смерть отнимают DEATH: если поровну, оба прячутся и никто не убивает.
// За урон дают мало (HIT), зато много за то, до какого здоровья соперник доведён (LOW): иначе ульта уходит на здорового.
// Какие бои у каждого новичка, записано в BOUTS: обычные, поздние (ульта уже есть), с раненым и стычки, где ранены оба.
// Раз в STEP поколений силу измеряют бои с собой же, каким он был BACK поколений назад, и с соперниками на правилах.
// Запуск: node scratch.js [поколений] [файл] [скорость] [разброс] [потоков]. Если файл есть, продолжает с него.
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const { Duel, ruleBrain, netBrain, points, beats, DUEL_SIZE } = require('./duel');
const { makePolicy, SIZE } = require('./net');

const ALL = SIZE + DUEL_SIZE, POP = 64, F = 6, PAST = 60, STEP = 20, BACK = 200, LOSE = 8, EVEN = 0.5, GAIN = 0.04, ERR = 0.07;
const KILL = Number(process.env.KILL || 40), DEATH = Number(process.env.DEATH || 12), HIT = 1.5, LOW = 12;
const CENTER = POP, BEFORE = POP + 1, CHAMP = POP + 2, BEFORE0 = POP + 3, FIRST = POP + 4, SLOTS = FIRST + PAST, RULES = -1, K = 10, MAX = 2048;

// Соперник (он нынешний, чемпион или случайный прежний), начало (0 обычное, 1 ранен он, 2 ранен соперник, 3 ранены оба, 4 позднее), ошибается ли соперник.
const PREV = -2, BOUTS = [[CENTER, 0, 0], [CENTER, 4, 0], [CENTER, 0, 1], [CHAMP, 4, 1], [PREV, 4, 1], [PREV, 0, 1], [CHAMP, 1, 0], [PREV, 2, 1], [CHAMP, 3, 0], [CENTER, 3, 1]];

if (!isMainThread) {
  const { bank, match, score, stats } = workerData, game = new Duel(), styles = ruleBrain(null, true);
  parentPort.on('message', ({ from, step, count }) => {
    const brains = new Map([[RULES, styles]]);
    const get = (i) => {
      if (!brains.has(i)) { const w = bank.slice(i * ALL, (i + 1) * ALL); brains.set(i, netBrain(w.subarray(SIZE), makePolicy(w.subarray(0, SIZE)))); }
      return brains.get(i);
    };
    for (let j = from; j < count; j += step) {
      const [who, rival, seed, side, hurt, slips] = match.subarray(j * F, j * F + F), a = get(who), b = get(rival);
      game.reset(seed, rival !== RULES);
      if (hurt === 4) game.late();
      else if (hurt === 3) game.clash();
      else if (hurt) game.wound(hurt === 1 ? side : 1 - side); // 1: ранен он, 2: ранен соперник
      if (slips) game.sloppy(1 - side, slips);
      game.play(side ? b : a, side ? a : b);
      const me = game.heroes[side], foe = game.heroes[1 - side];
      // Крипы и урон: что хорошо одному, плохо другому (points уже даёт 10 за убийство и смерть, здесь их цена своя).
      score[j] = points(game, side) - points(game, 1 - side) - 20 * (me.kills - me.deaths) + KILL * me.kills - DEATH * me.deaths
        - 2 * (4 - HIT) * (me.dealt - me.lost) + LOW * ((1 - foe.low) ** 2 - (1 - me.low) ** 2);
      stats.set([me.last, me.deny, me.kills, me.deaths, me.dealt, me.lost, me.rains, me.ults, foe.last, beats(game, side) ? 1 : 0], j * K);
    }
    parentPort.postMessage(0);
  });
} else main();

async function main() {
  const gens = Number(process.argv[2] || 1000), file = path.resolve(__dirname, process.argv[3] || 'scratch.json');
  const speed = Number(process.argv[4] || 0.03), spread = Number(process.argv[5] || 0.1);
  const shared = (n) => new Float64Array(new SharedArrayBuffer(n * 8));
  const bank = shared(SLOTS * ALL), match = shared(MAX * F), score = shared(MAX), stats = shared(MAX * K);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
  const slot = (i) => bank.subarray(i * ALL, (i + 1) * ALL), center = slot(CENTER);
  for (let k = 0; k < ALL; k++) center[k] = 0.3 * gauss(); // ничего не умеет
  const saved = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { gen: 0, log: [], snaps: [] };
  const { log, snaps } = saved;
  if (snaps.length) center.set(saved.weights);
  const champ = slot(CHAMP);
  champ.set(center);
  let best = saved.best || saved.gen, lost = 0, gate = null, duelKills = null, duelDeaths = null, gain = null;
  let past = 0;
  // Прежние версии берём разные, со всего пути: в snaps чемпион повторяется, пока его не победят.
  const seen = new Set(), various = snaps.filter((w, i) => { const key = w.slice(0, 9).join(); return log[i].gen >= 600 && !seen.has(key) && seen.add(key); });
  const take = Math.min(various.length, PAST - 10);
  for (let k = 0; k < take; k++) slot(FIRST + past++).set(various[Math.floor((k + 1) * various.length / take) - 1]);
  if (!past) slot(FIRST + past++).set(center);
  const n = Number(process.argv[6]) || Math.max(1, Math.min(8, os.cpus().length - 4));
  const workers = Array.from({ length: n }, () => new Worker(__filename, { workerData: { bank, match, score, stats } }));
  for (const w of workers) w.on('error', (e) => { throw e; });
  const fight = async (list) => {
    if (list.length > MAX) throw new Error('слишком много боёв');
    list.forEach((m, j) => { match[j * F + 4] = match[j * F + 5] = 0; match.set(m, j * F); });
    await Promise.all(workers.map((w, i) => new Promise((ok) => { w.once('message', ok); w.postMessage({ from: i, step: n, count: list.length }); })));
    return score.slice(0, list.length);
  };
  const exam = async (foe, count, hurt = 0, who = CHAMP, slips = 0) => {
    const r = await fight(Array.from({ length: count }, (_, k) => [who, foe, 3e9 + (k >> 1), foe === RULES ? 0 : k & 1, hurt, slips])), s = Array(K).fill(0);
    for (let j = 0; j < count; j++) for (let k = 0; k < K; k++) s[k] += stats[j * K + k] / count;
    return { wins: s[9], s };
  };
  const t0 = Date.now() - (log.length ? log.at(-1).sec * 1000 : 0);
  const versusPast = async (gen) => { // против себя же прежнего
    const at = log.findLastIndex((p) => p.gen <= Math.max(0, gen - BACK));
    slot(BEFORE).set(at < 0 ? center : snaps[at]);
    return (await exam(BEFORE, 160)).wins;
  };
  const base = path.join(__dirname, 'scratch-2500.json'); // лучшая версия до отбора по убийствам
  slot(BEFORE0).set(fs.existsSync(base) ? JSON.parse(fs.readFileSync(base, 'utf8')).weights : center);
  // Добивает ли раненого и спасается ли сам: против неизменной версии из scratch-1500.json.
  const fixed = path.join(__dirname, 'scratch-1500.json');
  const wounded = async () => {
    if (!fs.existsSync(fixed)) return {};
    slot(BEFORE).set(JSON.parse(fs.readFileSync(fixed, 'utf8')).snaps.at(-1));
    const a = await exam(BEFORE, 160, 2), b = await exam(BEFORE, 160, 1);
    return { finish: a.s[2], fall: b.s[3] };
  };
  // Бой за звание: новые случайные бои, поровну обычных, поздних и стычек. Потом оба против одних и тех же ошибающихся: чемпиона и прежних.
  const challenge = async () => {
    const seed = Math.floor(Math.random() * 2e9), n = 1200;
    await fight(Array.from({ length: n }, (_, k) => [CENTER, CHAMP, seed + (k >> 1), k & 1, [0, 4, 3][(k >> 1) % 3]]));
    let win = 0;
    duelKills = duelDeaths = 0;
    for (let j = 0; j < n; j++) { win += stats[j * K + 9] / n; duelKills += stats[j * K + 2] / n; duelDeaths += stats[j * K + 3] / n; }
    const net = [], errs = Array.from({ length: n }, (_, k) => [k & 4 ? CHAMP : FIRST + Math.floor(Math.random() * past), seed + n + (k >> 1), k & 1, k & 2 ? 4 : 0, ERR]);
    for (const who of [CENTER, CHAMP]) {
      await fight(errs.map((e) => [who, ...e]));
      let sum = 0;
      for (let j = 0; j < n; j++) sum += (stats[j * K + 2] - stats[j * K + 3]) / n;
      net.push(sum);
    }
    gain = net[0] - net[1];
    return win;
  };
  const measure = async (gen) => {
    const self = await exam(CHAMP, 120), clash = await exam(BEFORE0, 160, 3), late = await exam(BEFORE0, 160, 4), err = await exam(BEFORE0, 400, 0, CHAMP, ERR), old = await versusPast(gen), rules = await exam(RULES, 160), hurt = await wounded(), s = self.s;
    log.push({ gen, sec: Math.round((Date.now() - t0) / 1000), pastWins: old, ruleWins: rules.wins, ruleKills: rules.s[2], ruleDeaths: rules.s[3], ...hurt, best, gate, gain, errWins: err.wins, errKills: err.s[2], errDeaths: err.s[3], duelKills, duelDeaths, clashWins: clash.wins, clashKills: clash.s[2], clashDeaths: clash.s[3], lateWins: late.wins, lateKills: late.s[2], lateDeaths: late.s[3], last: s[0], deny: s[1], kills: s[2], dealt: s[4], rains: s[6], ults: s[7] });
    snaps.push(Array.from(champ, (x) => Number(x.toPrecision(6))));
    console.log(`${String(log.at(-1).sec).padStart(4)} с  пок. ${String(gen).padStart(4)} чемпион ${best} (бой за звание ${gate === null ? '-' : (100 * gate).toFixed(0) + '% убийств/смертей ' + (100 * duelKills).toFixed(0) + '/' + (100 * duelDeaths).toFixed(0)}) наказывает ошибки лучше на ${gain === null ? '-' : (100 * gain).toFixed(0)} | с ошибающимся: убийств/смертей ${(100 * err.s[2]).toFixed(0)}/${(100 * err.s[3]).toFixed(0)} | сам с собой: добил ${s[0].toFixed(1)} урон ${(100 * s[4]).toFixed(0)}% убийств на 100 ${(100 * s[2]).toFixed(0)} | стычки со стартовым: побед ${(100 * clash.wins).toFixed(0)}% убийств/смертей ${(100 * clash.s[2]).toFixed(0)}/${(100 * clash.s[3]).toFixed(0)} | против себя прежнего: побед ${(100 * old).toFixed(0)}% | против правил: побед ${(100 * rules.wins).toFixed(0)}% убийств/смертей ${(100 * rules.s[2]).toFixed(0)}/${(100 * rules.s[3]).toFixed(0)} | убийств за 100 боёв с раненым ${(100 * hurt.finish).toFixed(0)}, ранен сам: смертей ${(100 * hurt.fall).toFixed(0)}`);
    fs.writeFileSync(file, JSON.stringify({ gen, best, weights: snaps.at(-1), log, snaps }));
  };
  if (!snaps.length) await measure(0);
  const m = new Float64Array(ALL), v = new Float64Array(ALL), noise = new Float64Array(POP / 2 * ALL);
  for (let gen = saved.gen + 1, n = 1; gen <= gens; gen++, n++) {
    const f = n / (gens - saved.gen), sigma = spread * (1 - 0.65 * f), rate = speed * (1 - 0.85 * f);
    for (let k = 0; k < noise.length; k++) noise[k] = gauss();
    for (let i = 0; i < POP; i++) {
      const w = slot(i), off = (i >> 1) * ALL, sign = i % 2 ? -1 : 1;
      for (let k = 0; k < ALL; k++) w[k] = center[k] + sign * sigma * noise[off + k];
    }
    const foes = BOUTS.map(([rival, start, errs], k) => [rival === PREV ? FIRST + Math.floor(Math.random() * past) : rival,
      Math.floor(Math.random() * 2e9), (k + gen + (k >> 1)) & 1, start, errs * (0.03 + 0.1 * Math.random())]);
    const list = [];
    for (let i = 0; i < POP; i++) for (const [x, s, side, hurt, slips] of foes) list.push([i, x, s, side, hurt, slips]);
    const r = await fight(list), fit = Array.from({ length: POP }, (_, i) => foes.reduce((a, _, k) => a + r[i * foes.length + k], 0));
    const rank = Array(POP);
    fit.map((_, i) => i).sort((a, b) => fit[a] - fit[b]).forEach((i, k) => { rank[i] = k / (POP - 1) - 0.5; });
    for (let k = 0; k < ALL; k++) {
      let g = 0;
      for (let p = 0; p < POP / 2; p++) g += (rank[2 * p] - rank[2 * p + 1]) * noise[p * ALL + k];
      g = g / (POP / 2) - 0.0003 * center[k];
      m[k] = 0.9 * m[k] + 0.1 * g; v[k] = 0.99 * v[k] + 0.01 * g * g;
      center[k] += rate * (m[k] / (1 - 0.9 ** n)) / (Math.sqrt(v[k] / (1 - 0.99 ** n)) + 1e-8);
    }
    if (gen % STEP !== 0 && gen !== gens) continue;
    gate = await challenge();
    if (gate >= EVEN && gain >= GAIN) {
      champ.set(center); best = gen; lost = 0;
      slot(FIRST + (past < PAST ? past++ : Math.floor(Math.random() * PAST))).set(champ);
    } else if (++lost >= LOSE) { center.set(champ); m.fill(0); lost = 0; }
    await measure(gen);
  }
  await Promise.all(workers.map((w) => w.terminate()));
}
