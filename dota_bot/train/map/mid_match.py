# Прямые матчи двух сетей по правилам mid_fast.py, с нулевой минуты: python mid_match.py файл1 файл2 [матчей] [шаг1] [шаг2]
# Дерутся чемпионы из файлов. Если указан шаг, то сеть с этого шага. Каждый матч играется дважды, со сменой сторон.
import mid_cache
import json, os, sys
import numpy as np
import numba
import mid_steps as S
from mid_fast import INTS, MEM, POLICY, POLICY_PERM, to_fast

sys.stdout.reconfigure(encoding='utf-8'); S.full_speed(); numba.set_num_threads(4)
arg = lambda i, d: sys.argv[i] if len(sys.argv) > i else d
here, count = os.path.dirname(os.path.abspath(__file__)), int(arg(3, 1000)) // 2 * 2
nets, names = np.zeros((S.PAST + 2, POLICY), np.float32), []
for k in (0, 1):
    s = json.load(open(os.path.join(here, sys.argv[1 + k]), encoding='utf8')); gen = arg(4 + k, None)
    full = s['weights'] if gen is None else s['snaps'][[p['gen'] for p in s['log']].index(int(gen))]
    nets[k] = to_fast(full, POLICY_PERM); names.append(f"{os.path.basename(sys.argv[1 + k])} шаг {s['best'] if gen is None else gen}")
seed = int(np.random.default_rng().integers(2_000_000_000)); jobs = np.array([(0, 1, seed + (k >> 1), k & 1, 0) for k in range(count)])
out = S.exam(jobs, 0.0, nets, np.zeros((count, MEM)), np.zeros((count, INTS), np.int64)); r = dict(zip(S.SEEN, out.mean(0)))
pairs = out[:, 0].reshape(-1, 2).mean(1); pc = lambda x: f'{100 * x:.1f}%'
print(f"{names[0]} против {names[1]}, {count} матчей: побед {pc(r['win'])} (башней {pc(r['winTower'])}, двумя смертями {pc(r['winDeaths'])}), ничьих {pc(r['draw'])}, поражений {pc(1 - r['win'] - r['draw'])}")
print(f"счёт с ничьими пополам {pc(r['score'])} ±{196 * pairs.std() / len(pairs) ** 0.5:.1f}, матч в среднем {r['time'] / 60:.1f} мин")
