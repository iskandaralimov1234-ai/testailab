# Честное сравнение двух вариантов очков: по две копии на вариант, учатся одинаково долго, потом прямые матчи.
# python mid_compare.py с_какого_бота.json куда.json "опыт=0.2" [шагов] [матчей на пару] [потоков] [через сколько шагов сохранять]
# По ходу сохраняется в куда.json.part.npz: если прервётся, та же команда продолжит с места.
# Лучшая копия лучшего варианта записывается в новый файл, продолжать её: python mid_steps.py 60000 куда.json 5 - -3
import mid_cache
import json, os, sys, time
import numpy as np
import numba
import mid_steps as S
from mid_fast import FULL_PERM, POLICY, POLICY_PERM, to_fast, to_js
from mid_teams import NAMES, Copy, games, tell, whole

sys.stdout.reconfigure(encoding='utf-8'); S.full_speed(); arg = lambda i, d: sys.argv[i] if len(sys.argv) > i else d
here = os.path.dirname(os.path.abspath(__file__)); at = lambda p: os.path.join(here, p); out = at(sys.argv[2]); steps, count = int(arg(4, 1000)), int(arg(5, 2000)); numba.set_num_threads(int(arg(6, 5))); EACH = int(arg(7, 50))
if os.path.exists(out): raise SystemExit(f'{sys.argv[2]} уже есть, не трогаю')
with open(at(sys.argv[1]), encoding='utf8') as f: s = json.load(f)
rng = np.random.default_rng(); was = whole(s['setup']); new = json.loads(json.dumps(was)); fast = lambda p: to_fast(p, POLICY_PERM).astype(np.float32)
for part in sys.argv[3].split(','): name, v = part.split('='); new['pay'][NAMES.index(name)] = float(v)
bot = dict(w=to_fast(s['net'], FULL_PERM), m=to_fast(s['m'], FULL_PERM), v=to_fast(s['v'], FULL_PERM), turns=s['turns']); olds = [fast(o) for o in s['old']]; start = S.policy(bot['w'])
kinds, copies, room, t0 = [0, 1, 0, 1], [Copy(bot, x) for x in (was, new, was, new)], S.Room(), time.time(); titles = ('без изменений', sys.argv[3]); own = [list(olds) for _ in copies]
print(f"с шага {s['gen']}: {steps} шагов каждой из 4 копий; общие очки: {tell(was)}", flush=True)
PART, begin = out + '.part.npz', 0
if os.path.exists(PART):
    with np.load(PART) as z:
        begin = int(z['part']); t0 -= float(z['spent'])
        for k, c in enumerate(copies): c.learner.w, c.learner.m, c.learner.v, c.learner.turns = z['w'][k], z['m'][k], z['v'][k], int(z['turns'][k]); own[k] = list(z['own'][k]); c.play = S.policy(c.learner.w)
    print(f'продолжаем с {EACH * begin} шагов', flush=True)


def save(part):  # сначала во временный файл, чтобы выключение посреди записи ничего не испортило
    L = [c.learner for c in copies]
    with open(PART + '.tmp', 'wb') as f: np.savez(f, part=part, spent=time.time() - t0, w=[x.w for x in L], m=[x.m for x in L], v=[x.v for x in L], turns=[x.turns for x in L], own=own)
    os.replace(PART + '.tmp', PART)


for part in range(begin, steps // EACH):  # по очереди маленькими кусками, чтобы всем досталось одинаковое время
    for k, c in enumerate(copies):
        nets = np.zeros((S.PAST + 2, POLICY), np.float32); nets[:len(own[k])] = own[k]; nets[S.CHAMP] = S.policy(c.learner.w); c.learn(room, nets, len(own[k]), rng, EACH, -3.0); own[k][int(rng.integers(len(own[k])))] = c.play
    save(part + 1)
    if part % 4 == 3:
        nets = np.zeros((S.PAST + 2, POLICY), np.float32); nets[:4] = [c.play for c in copies]; nets[4] = start; r = [games(nets, k, 4, 400, rng) for k in range(4)]
        print(f"{EACH * (part + 1)} шагов, {(time.time() - t0) / 60:.0f} мин | против начала, победы-поражения: " + '; '.join(f"{titles[kinds[k]]} {100 * x['win']:.0f}-{100 * (1 - x['win'] - x['draw']):.0f}" for k, x in enumerate(r)), flush=True)
nets = np.zeros((S.PAST + 2, POLICY), np.float32); nets[:4] = [c.play for c in copies]; nets[4] = start; lead = np.zeros(4); between = []
for a in range(4):
    for b in range(a):
        r = games(nets, a, b, count, rng); d = 100 * (2 * r['win'] + r['draw'] - 1); lead[a] += d / 3; lead[b] -= d / 3
        if kinds[a] != kinds[b]: between.append(d if kinds[a] else -d)
        print(f"копия {a + 1} ({titles[kinds[a]]}) против копии {b + 1} ({titles[kinds[b]]}): {d:+.1f}", flush=True)
gain, spread = float(np.mean(between)), float(np.std(between) / 2); side = 1 if gain > 0 else 0; best = max((k for k in range(4) if kinds[k] == side), key=lambda k: lead[k])
mine = [games(nets, k, k, 600, rng) for k in range(4)]; base = [games(nets, k, 4, 1000, rng) for k in range(4)]; rules = [games(nets, k, -1, 400, rng) for k in range(4)]
for k in range(4): print(f"копия {k + 1} ({titles[kinds[k]]}): против начала {100 * base[k]['win']:.0f}-{100 * (1 - base[k]['win'] - base[k]['draw']):.0f}, простой соперник {100 * rules[k]['score']:.0f}, убил {mine[k]['kills']:.2f}, добил {mine[k]['last']:.0f}, не отдал {mine[k]['deny']:.1f}, ничьих {100 * mine[k]['draw']:.0f}")
print(f"ИТОГ: «{sys.argv[3]}» даёт {gain:+.1f} матча из 100 (четыре пары: {', '.join(f'{d:+.1f}' for d in between)}). Дальше идёт копия {best + 1}, {titles[side]}")
c = copies[best]; short = lambda a: [float(f'{x:.6g}') for x in a]; js = lambda p: short(to_js(np.asarray(p, float), POLICY_PERM)); full = lambda a: short(to_js(a, FULL_PERM)); play = js(c.play)
s['compared'] = s.get('compared', []) + [dict(gen=s['gen'], what=sys.argv[3], steps=steps, gain=gain, pairs=between)]; last = dict(s['log'][-1]); m = mine[best]
s['gen'] += steps; last.update(gen=s['gen'], sec=last['sec'] + round(time.time() - t0), best=s['gen'], gate=None, pastWins=base[best]['score'], ruleWins=rules[best]['score'], towers=m['endTower'], twoDeaths=m['endDeaths'], draws=m['draw'], time=m['time'], kills=m['kills'], last=m['last'], deny=m['deny'], rains=m['rains'], ults=m['ults'], heals=m['heals'], tower=m['tower'])
s['log'].append(last); s['snaps'].append(play); s.update(best=s['gen'], weights=play, champ=play, net=full(c.learner.w), m=full(c.learner.m), v=full(c.learner.v), turns=c.learner.turns, old=[js(o) for o in own[best]], setup=c.setup)
with open(out, 'w', encoding='utf8') as f: json.dump(s, f, separators=(',', ':'), allow_nan=False)
os.remove(PART)  # итог записан, черновик больше не нужен
