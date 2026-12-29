# Отбор: берём бота, делаем 4 копии с разными настройками, каждая учится понемногу, потом турнир. Лучшая идёт дальше и снова делится на 4.
# Запуск: python mid_teams.py [сколько кругов] [файл] [с какого бота начать] [шагов на копию] [матчей на пару] [потоков]
# Если файл есть, продолжает с него. Учатся копии по очереди, каждой достаются все потоки: на одном ноутбуке это не медленнее, чем разом.
# Побеждает тот, у кого больше побед, чем поражений. Очки не сравниваем: у копий они считаются по-разному.
import mid_cache
import json, os, sys, time
import numpy as np
import numba
import mid_steps as S
from mid_fast import ALL, FULL_PERM, INTS, MEM, PAY, POLICY, POLICY_PERM, to_fast, to_js

NAMES = ('крип', 'свой крип', 'смерть', 'башня', 'здоровье', 'победа', 'скорость', 'опыт')      # порядок PAY
START = dict(pay=[float(v) for v in PAY], rate=4e-4, calm=4e-3, horizon=S.HORIZON)      # очки, шаг обучения, тяга пробовать новое, на сколько секунд смотрит вперёд
KEEP = 40                                                                               # сколько прежних победителей помнит как соперников


def whole(setup): return dict(setup, pay=setup['pay'] + [0.0] * (len(PAY) - len(setup['pay'])))  # в старых записях очков меньше


def tell(setup):  # чем настройки отличаются от обычных
    setup = whole(setup); out = [f'{n} {v:g}' for n, v, was in zip(NAMES, setup['pay'], START['pay']) if abs(v - was) > 1e-9]
    out += [f'{name} {setup[k]:.2g}' for k, name in (('rate', 'шаг'), ('calm', 'проб'), ('horizon', 'вперёд')) if abs(setup[k] / START[k] - 1) > 1e-6]
    return ', '.join(out) or 'обычные'


def change(setup, rng, taken):  # меняем что-то одно, каждый раз разное
    for _ in range(100):
        new = json.loads(json.dumps(setup)); what = str(rng.choice(['скорость', 'здоровье', 'смерть', 'башня', 'крип', 'опыт', 'rate', 'calm', 'horizon'])); up = rng.random() < 0.5
        if what == 'скорость': new['pay'][6] = float(rng.choice([0, 1, 2]))
        elif what == 'опыт': new['pay'][7] = float(rng.choice([0, 0.2, 0.4]))
        elif what in NAMES: i = NAMES.index(what); new['pay'][i] = round(min(max(new['pay'][i] * (1.5 if up else 1 / 1.5), PAY[i] / 3), PAY[i] * 3), 4)
        elif what == 'horizon': new[what] = round(min(max(new[what] * (1.33 if up else 0.75), 90), 400))
        else: new[what] = float(f"{min(max(new[what] * (1.6 if up else 1 / 1.6), START[what] / 4), START[what] * 3):.3g}")
        if what not in taken and new != setup: taken.add(what); return new
    return setup


class Copy:
    def __init__(self, base, setup): self.learner = S.Learner(base['w'].copy(), base['m'].copy(), base['v'].copy(), base['turns']); self.setup = setup

    def learn(self, room, nets, past, rng, steps, draw):
        s = self.setup; nets[S.SELF] = S.policy(self.learner.w)
        for _ in range(steps): self.learner.step(room, nets, past, rng, s['rate'], s['calm'], np.array(s['pay']), draw, float(s['horizon']))
        self.play = S.policy(self.learner.w)


def games(nets, a, b, count, rng):  # матчи с нулевой минуты, каждое начало с обеих сторон
    seed = int(rng.integers(2_000_000_000)); jobs = np.array([(a, b, seed + (k >> 1), 0 if b < 0 else k & 1, 0) for k in range(count)])
    return dict(zip(S.SEEN, S.exam(jobs, 0.0, nets, np.zeros((count, MEM)), np.zeros((count, INTS), np.int64)).mean(0).tolist()))


def contest(plays, count, rng):  # каждый с каждым: победы минус поражения на 100 матчей
    nets = np.zeros((S.PAST + 2, POLICY), np.float32); n = len(plays); nets[:n] = plays; won = np.zeros(n)
    for a in range(n):
        for b in range(a): r = games(nets, a, b, count, rng); d = 100 * (r['win'] - (1 - r['win'] - r['draw'])) / (n - 1); won[a] += d; won[b] -= d
    return won


def main():
    sys.stdout.reconfigure(encoding='utf-8'); S.full_speed(); arg = lambda i, d: sys.argv[i] if len(sys.argv) > i else d
    here = os.path.dirname(os.path.abspath(__file__)); at = lambda p: os.path.join(here, p)
    rounds, file, origin, steps, count, threads = int(arg(1, 1000)), at(arg(2, 'mid-teams.json')), at(arg(3, 'mid-self.json')), int(arg(4, 100)), int(arg(5, 1000)), int(arg(6, 5))
    numba.set_num_threads(min(threads, numba.config.NUMBA_NUM_THREADS)); rng = np.random.default_rng(); draw = -3.0
    short = lambda a: [float(f'{x:.6g}') for x in a]; js = lambda p: short(to_js(np.asarray(p, float), POLICY_PERM)); fast = lambda p: to_fast(p, POLICY_PERM).astype(np.float32)
    new = not os.path.exists(file)
    with open(origin if new else file, encoding='utf8') as f: s = json.load(f)
    if len(s['net']) != ALL or len(s['champ']) != POLICY: raise SystemExit('в файле бот с другим устройством сети')
    if new: s.update(base=js(S.policy(to_fast(s['net'], FULL_PERM))), base_gen=s['gen'], setup=START, round=0, history=[])  # base: каким он был до отбора, по нему меряем рост
    bot = dict(w=to_fast(s['net'], FULL_PERM), m=to_fast(s['m'], FULL_PERM), v=to_fast(s['v'], FULL_PERM), turns=s['turns'])
    olds = [fast(o) for o in s['old']][-KEEP:]; log, snaps, setup = s['log'], s['snaps'], whole(s['setup']); room = S.Room(); t0 = time.time() - log[-1]['sec']
    if new: print(f"начинаем отбор с шага {s['gen']}: 4 копии по {steps} шагов, {count} матчей на пару", flush=True)
    for turn in range(s['round'] + 1, rounds + 1):
        # Первая копия всегда со старыми настройками. В первом круге одной из копий даём награду за скорость.
        taken = set(); setups = [setup] + ([dict(setup, pay=[*setup['pay'][:6], 2.0, *setup['pay'][7:]])] if turn == 1 else [change(setup, rng, taken)])
        if turn == 1: taken.add('скорость')
        while len(setups) < 4: setups.append(change(setup, rng, taken))
        nets = np.zeros((S.PAST + 2, POLICY), np.float32); nets[:len(olds)] = olds; now = S.policy(bot['w']); nets[S.CHAMP] = now; copies = []
        for one in setups: c = Copy(bot, one); c.learn(room, nets, len(olds), rng, steps, draw); copies.append(c)
        won = contest([c.play for c in copies], count, rng); best = int(np.argmax(won)); c = copies[best]; told = c.learner.told()
        bot = dict(w=c.learner.w, m=c.learner.m, v=c.learner.v, turns=c.learner.turns); setup = c.setup; olds = (olds + [now])[-KEEP:] if len(olds) < KEEP else olds
        if len(olds) >= KEEP: olds[int(rng.integers(KEEP))] = now
        s['gen'] += steps; gen = s['gen']; nets[0] = c.play; nets[1] = fast(s['base']); back = max((i for i, p in enumerate(log) if p['gen'] <= gen - 200), default=0); nets[2] = fast(snaps[back])
        base, past, me, rules = games(nets, 0, 1, 600, rng), games(nets, 0, 2, 200, rng), games(nets, 0, 0, 200, rng), games(nets, 0, -1, 200, rng)
        log.append(dict(gen=gen, sec=round(time.time() - t0), best=gen, gate=None, pastWins=past['score'], ruleWins=rules['score'], ruleDraws=rules['draw'], baseWins=base['win'], baseLosses=1 - base['win'] - base['draw'],
                        errWins=0.5, errDraws=0, towers=me['endTower'], twoDeaths=me['endDeaths'], draws=me['draw'], time=me['time'], tower=me['tower'], kills=me['kills'], last=me['last'], deny=me['deny'],
                        rains=me['rains'], ults=me['ults'], heals=me['heals'], ent=told[0], miss=told[1], creepEnt=told[2]))
        snaps.append(js(c.play)); s['history'].append(dict(round=turn, gen=gen, won=won.round(1).tolist(), best=best, setups=setups)); pc = lambda x: f'{100 * x:.0f}'
        print(f"круг {turn}, шаг {gen}, {log[-1]['sec'] / 60:.0f} мин | турнир: " + '; '.join(f"{'*' if k == best else ''}{tell(one)}: {won[k]:+.1f}" for k, one in enumerate(setups))
              + f" | против себя до отбора {pc(base['win'])}:{pc(1 - base['win'] - base['draw'])} | простой соперник {pc(rules['score'])}% | башня {pc(me['endTower'])}% две смерти {pc(me['endDeaths'])}% ничья {pc(me['draw'])}% | добил {me['last']:.0f} убил {me['kills']:.2f}", flush=True)
        s.update(round=turn, best=gen, weights=snaps[-1], champ=snaps[-1], net=short(to_js(bot['w'], FULL_PERM)), m=short(to_js(bot['m'], FULL_PERM)), v=short(to_js(bot['v'], FULL_PERM)), turns=bot['turns'], old=[js(o) for o in olds], setup=setup)
        with open(file + '.tmp', 'w', encoding='utf8') as f: json.dump(s, f, separators=(',', ':'), allow_nan=False)
        for tried in range(20):  # Windows не даёт заменить файл, пока его читает экран
            try: os.replace(file + '.tmp', file); break
            except PermissionError:
                if tried == 19: raise
                time.sleep(0.1)


if __name__ == '__main__': main()
