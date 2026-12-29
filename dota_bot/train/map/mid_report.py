# Отчёт понятными словами: чему бот научился. python mid_report.py [файл] [матчей]. Обучению не мешает: файл только читает.
import mid_cache
import glob, json, os, sys
import numpy as np
import numba
import mid_steps as S
from mid_fast import INTS, MEM, POLICY, POLICY_PERM, to_fast

sys.stdout.reconfigure(encoding='utf-8'); S.full_speed(); numba.set_num_threads(3)
arg = lambda i, d: sys.argv[i] if len(sys.argv) > i else d
here = os.path.dirname(os.path.abspath(__file__)); newest = max((f for f in glob.glob(os.path.join(here, 'mid-*.json')) if 'before' not in f), key=os.path.getmtime)
s = json.load(open(os.path.join(here, arg(1, newest)), encoding='utf8')); count = int(arg(2, 400)) // 2 * 2
log = s['log']; gens = [p['gen'] for p in log]; now = len(log) - 1; rng = np.random.default_rng()
steps = sorted({now} | {min(range(len(gens)), key=lambda i: abs(gens[i] - g)) for g in (gens[-1] - 200, gens[-1] - 1000, gens[-1] - 3000) if gens[0] <= g < gens[-1]}, reverse=True)[:5]
nets = np.zeros((S.PAST + 2, POLICY), np.float32)
for k, i in enumerate(steps): nets[k] = to_fast(s['snaps'][i], POLICY_PERM)
if 'base' in s: nets[len(steps)] = to_fast(s['base'], POLICY_PERM)


def play(a, b, start=0):  # start 10: соперник играет другим героем
    seed = int(rng.integers(2_000_000_000)); jobs = np.array([(a, b, seed + (k >> 1), 0 if b < 0 or start else k & 1, start) for k in range(count)])
    return dict(zip(S.SEEN, S.exam(jobs, 0.0, nets, np.zeros((count, MEM)), np.zeros((count, INTS), np.int64)).mean(0)))


pc = lambda x: f'{100 * x:.0f}'; tell = lambda r: f"побед {pc(r['win'])}, ничьих {pc(r['draw'])}, поражений {pc(1 - r['win'] - r['draw'])}"; me = play(0, 0); mine = play(0, 0, 10)
print(f"шаг {gens[-1]}, чемпион {s['best']}, {log[-1]['sec'] / 60:.0f} мин учёбы")
print(f"сам с собой: двумя смертями {pc(me['endDeaths'])}, башней {pc(me['endTower'])}, ничья {pc(me['draw'])}, матч {me['time'] / 60:.1f} мин")
print(f"за матч: добил {me['last']:.1f}, не отдал {me['deny']:.1f}, убил {me['kills']:.2f}, снял с башни {pc(me['tower'])}%, шрапнелей {me['rains']:.1f}, ульт {me['ults']:.1f}, лечиться уходил {me['heals']:.1f}, рун {me['runes']:.1f}")
print(f"Sniper против другого героя, за которого играет сам: {tell(mine)}")
for k, i in enumerate(steps[1:], 1): print(f"против себя с шага {gens[i]}: {tell(play(0, k))}")
r = play(0, -1); base = play(0, len(steps)) if 'base' in s else None
print(f"против простого соперника: {tell(r)}")
if base:
    print(f"против себя с шага {s['base_gen']}: {tell(base)}; другим героем: {tell(play(0, len(steps), 10))}")
    mark = lambda ok: 'сдан' if ok else 'нет'
    print(f"ЭКЗАМЕН: у себя с шага {s['base_gen']} {pc(base['win'])} побед из нужных 70: {mark(base['win'] >= 0.7)}; у простого соперника {pc(r['win'])} из 90: {mark(r['win'] >= 0.9)}; ничьих {pc(me['draw'])}, можно до 20: {mark(me['draw'] <= 0.2)}")
