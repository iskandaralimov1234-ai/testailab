# Переносит чемпиона из mid-self.json в бота для Доты и пишет контрольные примеры для тестов.
# Запуск: python mid_export.py [файл обучения] [папка бота]. Папка по умолчанию та, где лежат bots и tests.
# Прежние веса бота перезаписываются: они остаются в train/champion.json, вернуть их можно командой node train/export.js.
import mid_cache
import json, os, sys
import numpy as np
from numba import njit
from mid_fast import *

sys.stdout.reconfigure(encoding='utf-8')
here = os.path.dirname(os.path.abspath(__file__)); arg = lambda i, d: sys.argv[i] if len(sys.argv) > i else d
saved = json.load(open(os.path.join(here, arg(1, 'mid-self.json')), encoding='utf8')); root = arg(2, os.path.join(here, '..'))
LOOKS = [0, 0.3, 0.7, 1.2, 2, 3.5]; assert list(LOOK) == LOOKS
num = lambda x: f'{x:.6g}'
js = np.array([float(num(x)) for x in saved['weights']]); assert len(js) == POLICY and np.isfinite(js).all()
creep, net = to_fast(js[:CREEP], CREEP_PERM), to_fast(js[CREEP:], DUEL_PERM)


def save(name, text):
    with open(os.path.join(root, name), 'w', encoding='utf8', newline='\n') as f: f.write(text)


def table(name, head, w):
    rows = ',\n'.join('\t\t' + ', '.join(map(num, w[i:i + 12])) for i in range(0, len(w), 12))
    save(name, f'-- Создано train/mid_export.py, руками не менять.\nreturn {{\n\t{head},\n\tweights = {{\n{rows},\n\t}},\n}}\n')


@njit
def watch(seed, start, net, F_, C_, N_, most):  # играет бой и по пути записывает, что видели обе сети
    mem = np.zeros(MEM); ints = np.zeros(INTS, np.int64); w = world(mem, ints); reset(w, seed, True, -1); begin(w, start, 0)
    room = np.zeros(DESK); buf = desk(room); tr = no_trace(); g = w.g; tick = 0; a = b = 0
    while g[gWIN] == 0 and g[gAGE] + g[gT] < GAME:
        if g[gT] >= g[gWAVE] * 30: spawn(w)
        if tick % 150 == 0: grow(w, 0); grow(w, 1)
        if tick % THINK == 0:
            for s in range(2):
                if w.h[s, hhp] > 0 and rnd(w.r, 1) < 0.03:
                    if a < most: sense(w, s, F_[a]); a += 1
                    foes, own = look(w, s)
                    if b < most and foes + own > 0 and w.vh.max() > 0:
                        observe(w, s, foes, own, C_[b]); N_[b] = w.vh > 0; b += 1
                act(w, s, NET, net, tr, buf)
        g[gT] += DT; creeps(w); rain(w); hero(w, 0); hero(w, 1); tick += 1
    room[0] = 0; mem[0] = 0
    return a, b


f, c, live = np.zeros((4000, I)), np.zeros((4000, C, F)), np.zeros((4000, C), np.bool_); a = b = 0
for seed in range(40):
    x, y = watch(seed * 31 + 1, seed % 6, np.concatenate([net, creep]), f[a:], c[b:], live[b:], min(100, 4000 - a)); a += x; b += y
f, c, live = np.round(f[:a], 6), np.round(c[:b], 6), live[:b]
answers = []; h, p = np.zeros(H), np.zeros(M)
for x in f:
    scores(net, x, h, p); free = np.array([m < 4 or x[16 + m] > 0 for m in range(M)]); order = np.sort(p[free])
    answers.append((int(np.argmax(np.where(free, p, -np.inf))), order[-1] - order[-2]))
# по 300 примеров, все решения сети должны встретиться; почти равные ответы не берём: их решает округление
pick, count = [], np.zeros(M, int)
for k in np.random.default_rng(1).permutation(len(f)):
    m, gap = answers[k]
    if gap > 1e-4 and len(pick) < 300 and count[m] < 90: pick.append(k); count[m] += 1
crowd = []; room = np.zeros(DESK); d = desk(room)
for k in np.random.default_rng(2).permutation(len(c))[:300]:
    vh = live[k].astype(float); d.crowd[:] = c[k]; best = pick_creep(creep, d, vh); rows = np.flatnonzero(vh)
    crowd.append(f"{{ answer = {0 if best < 0 else int(np.searchsorted(rows, best)) + 1}, rows = {{ {', '.join('{ ' + ', '.join(f'{v:.6f}' for v in c[k][r]) + ' }' for r in rows)} }} }},")

table('bots/brain_weights.lua', f"features = {F}, hidden = {Q},\n\tlook = {{ {', '.join(num(v) for v in LOOKS)} }}", js[:CREEP])
table('bots/duel_weights.lua', f'inputs = {I}, hidden = {H}, modes = {M}', js[CREEP:])
save('tests/brain_samples.lua', 'return {\n' + '\n'.join(crowd) + '\n}\n')
save('tests/duel_samples.lua', 'return {\n' + '\n'.join(f"{{ answer = {answers[k][0]}, input = {{ {', '.join(f'{v:.6f}' for v in f[k])} }} }}," for k in pick) + '\n}\n')
print(f"Готово: шаг {saved['best']} записан в {os.path.abspath(root)}. Примеров {len(pick)} и {len(crowd)}, решений сети в них: " + ', '.join(f'{n} {k}' for n, k in zip(('назад', 'стоять', 'вперёд', 'герой', 'шрапнель', 'ульта', 'башня', 'лечиться'), count)))
