# Сверка быстрого кода со старым: бои должны совпасть до последней цифры, производные до ошибки округления.
# Запуск: python check_fast.py [боёв] [файл с сетями]. Ничего не меняет, образец пишет во временную папку.
import json, os, subprocess, sys, tempfile
import numpy as np
from numba import njit
from duel_fast import *
import steps_fast as S

sys.stdout.reconfigure(encoding='utf-8')
S.full_speed()
here = os.path.dirname(os.path.abspath(__file__))
fights, file = int(sys.argv[1]) if len(sys.argv) > 1 else 400, os.path.join(here, sys.argv[2] if len(sys.argv) > 2 else 'steps.json')
with tempfile.TemporaryDirectory() as tmp:
    out = os.path.join(tmp, 'sample.json'); subprocess.run(['node', os.path.join(here, 'check_fast.js'), file, str(fights), out], check=True)
    ref = json.load(open(out, encoding='utf8'))
saved = json.load(open(file, encoding='utf8'))
creep = to_fast(saved['weights'][:CREEP], CREEP_PERM); nets = [to_fast(w, DUEL_PERM) for w in [saved['net'][:DUEL], saved['champ'], *saved['old'][:3]]]
KEYS = np.array([hx, hhp, hmax, hD, hmana, hcharges, hlast, hdeny, hkills, hdeaths, hdealt, hlost, hrains, hults, hlow, hready])


@njit(cache=True)
def one(seed, mirror, start, side, slips, ka, a, kb, b, creep, mem, ints):
    w = world(mem, ints); reset(w, seed, mirror, -1); begin(w, start, side)
    if slips: sloppy(w, 1 - side, slips)
    tr = no_trace()
    if side: play(w, kb, b, ka, a, creep, tr)
    else: play(w, ka, a, kb, b, creep, tr)
    crowd = 0.0
    for i in range(int(w.g[gTOP])): crowd += w.c[X, i] + w.c[HP, i] * 3
    return w.h.copy(), crowd, rnd(w.r, 0), beats(w, 0)


bad = 0; kills = 0; mem, ints = np.zeros(MEM), np.zeros(INTS, np.int64)
for k in range(fights):
    kind, side, n = k % 4, k >> 2 & 1, len(nets)
    h, crowd, dice, won = one(k * 7919 + 13, kind < 2 or k % 8 == 3, k % 5, side, 0.07 if k % 3 == 0 else 0.0, RULES if kind == 3 else NET, nets[k % n], RULES if kind >= 2 else NET, nets[(k >> 1) % n], creep, mem, ints)
    mine = [*h[0, KEYS], *h[1, KEYS], crowd, dice, float(won)]; kills += h[0, hkills] + h[1, hkills]
    if mine != ref['games'][k]:
        bad += 1
        if bad <= 5: print(f'бой {k} (вид {kind}) не совпал:', [(i, a, b) for i, (a, b) in enumerate(zip(mine, ref['games'][k])) if a != b][:4])
print(f'бои: совпало {fights - bad} из {fights}, убийств в них {kills:.0f}')

rows = np.array(ref['rows']); X_ = np.array(ref['X']).reshape(-1, VI); want = to_fast(ref['grad'], FULL_PERM); order = np.arange(len(rows)); fails = bad
for kind, limit in ((np.float64, 1e-10), (np.float32, 1e-4)):
    g, ent, miss = S.learn(to_fast(saved['net'], FULL_PERM).astype(kind), X_.astype(np.float32), rows[:, 0].astype(np.uint8), rows[:, 1].astype(kind), rows[:, 2].astype(kind), rows[:, 3].astype(kind), order, 0.0, 1.0, 0.01)
    off = np.abs(g - want).max() / np.abs(want).max(); ok = off < limit and abs(ent / ref['ent'] - 1) < limit and abs(miss / ref['miss'] - 1) < limit; fails += not ok
    print(f'производные {kind.__name__}: наибольшая ошибка {off:.1e}', 'совпало' if ok else 'НЕ СОВПАЛО')

# Настоящий шаг боёв: записи полные, а заслуга каждого решения равна сумме по определению.
shape = (40, 2, CAP); x = np.zeros((*shape, VI), np.float32); a = np.zeros(shape, np.uint8); p, adv, ret = (np.zeros(shape, np.float32) for _ in range(3)); t, r = np.zeros(shape), np.zeros(shape); count = np.zeros((40, 2), np.int64)
full = to_fast(saved['net'], FULL_PERM); pool = np.zeros((S.PAST + 2, DUEL), np.float32); pool[:] = full[:DUEL]
S.roll(np.arange(40) * 977 + 5, pool, full.astype(np.float32), creep.astype(np.float32), 1, x, a, p, t, r, adv, ret, count, np.zeros((40, MEM)), np.zeros((40, INTS), np.int64))
js = to_js(full, FULL_PERM)[DUEL:]; w1 = js[:(VI + 1) * VH].reshape(VH, VI + 1); w2 = js[(VI + 1) * VH:]
def judge(z):
    c = np.clip(z @ w1[:, :VI].T + w1[:, VI], -3, 3); return (c * (27 + c * c) / (27 + 9 * c * c)) @ w2[:VH] + w2[VH]
off = 0
for f, s in zip(*np.nonzero(count)):
    n = count[f, s]; v = judge(x[f, s, :n + 1].astype(float)); tt, rr = t[f, s, :n + 1], r[f, s, :n + 1]
    keep = np.exp(-np.diff(tt) / S.HORIZON); d = np.diff(rr) + keep * v[1:] - v[:-1]
    for i in (0, n // 2, n - 1):
        fade = np.concatenate([[1], np.cumprod(keep[i:-1] * S.TRACE)]); off = max(off, abs((fade * d[i:]).sum() - adv[f, s, i]))
    assert np.all(np.diff(tt) > 0) and p[f, s, :n].min() > 0 and n < CAP
ok = off < 1e-3 and count.sum() > 5000; fails += not ok
print(f'заслуга решений: наибольшая ошибка {off:.1e} на {count.sum()} решениях', 'совпало' if ok else 'НЕ СОВПАЛО')
sys.exit(1 if fails else 0)
