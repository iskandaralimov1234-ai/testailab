# Обучение по правилам настоящего мида: победа за башню или за две смерти врага, за 10 минут никто не победил: ничья. Бой в mid_fast.py.
# Бой идёт на карте (mid_map.py), а не на линии. Способ прежний (PPO, оценка каждого решения), играет только сам с собой и со своими прежними версиями.
# Бот учит всё сам: что делать, когда уходить лечиться и в какого крипа стрелять.
# Запуск: python mid_steps.py [до какого шага] [файл] [потоков] [зерно, - любое] [очки обоим за ничью]
# Если файл есть, продолжает с него. Если нет, начинает с нуля: все сети случайные, готового нет ничего.
# Имя файла не должно начинаться с try-: их показывает экран, а он играет по старым правилам.
import mid_cache
import ctypes, json, math, os, sys, time
import numpy as np
import numba
from numba import njit, prange
from mid_fast import (ALL, C, CAP, CAPC, F, FREE, INTS, JEND, MEM, PAY, POLICY, POLICY_PERM, Q, borrow, CREEP, DUEL, FULL_PERM, H, I, M, NET, PUPIL, RULES, TOWER_HP, VH, VI, Trace, begin, gAGE, gHOW,
                       gHP0, gPAY, gT, gWIN, hdeaths, hdeny, hheals, hkills, hlast, hrains, hrunes, hults, look_both, no_trace, play, prize, reset, rnd, score, sloppy, squash, to_fast, to_js, world, worth)

FIGHTS, EPOCHS, PARTS, CLIP, STEP, PAST, PASS, ERR = 500, 2, 8, 0.2, 50, 40, 0.52, 0.07
CHUNK, SHARE, OTHER = 125, 0.35, 0.45                     # бои идут порциями по CHUNK, чтобы хватило памяти; из решений берём каждое третье: соседние почти одинаковые;
                                                         # OTHER: доля боёв, где вторая сторона играет другим героем (тоже этой сетью)
HORIZON, TRACE = 180.0, 0.98                             # на сколько секунд вперёд смотрит; как далеко назад делится заслуга
SCALE = 0.2                                              # очки делим на 5, так судье легче учиться
STARTS = np.array([0, 0, 0, 5, 5, 5, 4, 1, 2, 3])        # 0 матч с начала, 1 ранен он, 2 ранен соперник, 3 ранены оба, 4 поздний, 5 середина матча
BATCH = 256
CALM_CREEP, RATE_CREEP, MOST = 1.0, 1.0, 40000           # добивание: доля от общего разброса и шага, сколько выборов крипа брать за проход
CHAMP, SELF = PAST, PAST + 1                             # места в наборе сетей: 0..PAST-1 прежние, чемпион, он сам
OUT_W = (I + 1) * H                                      # где в весах начинаются решения, судья и его ответ
JUDGE = DUEL; ANSWER = DUEL + (VI + 1) * VH


# ---------- пачки ----------
@njit(cache=True, error_model='numpy')
def forward(w, at, x, count, n, m, out):  # out = x * веса + сдвиг для всей пачки; входы берутся по 4, так меньше обращений к памяти
    bias = at + n * m; w = borrow(w); x = borrow(x); out = borrow(out)
    for i in range(count):
        o = out[i]; v = x[i]
        for a in range(m): o[a] = w[bias + a]
        k = 0
        while k + 4 <= n:
            v0 = v[k]; v1 = v[k + 1]; v2 = v[k + 2]; v3 = v[k + 3]; p = at + k * m
            for a in range(m): o[a] += w[p + a] * v0 + w[p + m + a] * v1 + w[p + 2 * m + a] * v2 + w[p + 3 * m + a] * v3
            k += 4
        while k < n:
            v0 = v[k]; p = at + k * m
            for a in range(m): o[a] += w[p + a] * v0
            k += 1


@njit(cache=True, error_model='numpy')
def backward(g, at, x, d, count, n, m):  # производные весов слоя: сумма по пачке вход * ошибка; решения берутся по 4
    bias = at + n * m; i = 0; g = borrow(g); x = borrow(x); d = borrow(d)
    while i + 4 <= count:
        x0 = x[i]; x1 = x[i + 1]; x2 = x[i + 2]; x3 = x[i + 3]; d0 = d[i]; d1 = d[i + 1]; d2 = d[i + 2]; d3 = d[i + 3]
        for k in range(n):
            v0 = x0[k]; v1 = x1[k]; v2 = x2[k]; v3 = x3[k]; p = at + k * m
            for a in range(m): g[p + a] += v0 * d0[a] + v1 * d1[a] + v2 * d2[a] + v3 * d3[a]
        for a in range(m): g[bias + a] += d0[a] + d1[a] + d2[a] + d3[a]
        i += 4
    while i < count:
        x0 = x[i]; d0 = d[i]
        for k in range(n):
            v0 = x0[k]; p = at + k * m
            for a in range(m): g[p + a] += v0 * d0[a]
        for a in range(m): g[bias + a] += d0[a]
        i += 1


@njit(cache=True, error_model='numpy')
def bend(s, count, m, y):
    one = s.dtype.type(1)
    for i in range(count):
        for a in range(m): y[i, a] = squash(s[i, a], one)


@njit(cache=True, error_model='numpy')
def slope(v, one):  # производная squash
    q = min(v * v, 9 * one); a = (q - 9 * one) / (3 * one + q)
    return a * a / (9 * one)


@njit(cache=True, error_model='numpy')
def answers(w, y, count, v):  # ответ судьи по его нейронам
    for i in range(count):
        s = w[JEND - 1]
        for a in range(VH): s += w[ANSWER + a] * y[i, a]
        v[i] = s


@njit(cache=True, error_model='numpy')
def learn_batch(w, g, x, act, old, adv, ret, ent, count):
    T = w.dtype.type; one = T(1); lo = T(1 - CLIP); hi = T(1 + CLIP)
    s = np.empty((count, H), w.dtype); y = np.empty((count, H), w.dtype); p = np.empty((count, M), w.dtype); d = np.zeros((count, M), w.dtype); b = np.zeros((count, H), w.dtype)
    forward(w, 0, x, count, I, H, s); bend(s, count, H, y); forward(w, OUT_W, y, count, H, M, p)
    entropy = 0.0; error = 0.0
    for i in range(count):
        top = T(-np.inf); total = T(0); r = p[i]
        for m in range(M):
            if (FREE[m] < 0 or x[i, FREE[m]] > 0) and r[m] > top: top = r[m]
        for m in range(M):
            r[m] = np.exp(r[m] - top) if FREE[m] < 0 or x[i, FREE[m]] > 0 else T(0)
            total += r[m]
        e = T(0); lg = np.empty(M, w.dtype)
        for m in range(M):
            r[m] /= total; lg[m] = np.log(r[m]) if r[m] > 0 else T(0); e -= r[m] * lg[m]
        ratio = r[act[i]] / old[i]
        push = T(0) if (adv[i] > 0 and ratio > hi) or (adv[i] < 0 and ratio < lo) else adv[i] * ratio
        for m in range(M):
            if r[m] > 0: d[i, m] = -push * ((one if m == act[i] else T(0)) - r[m]) + ent * r[m] * (lg[m] + e)
        entropy += e
        for a in range(H):
            v = T(0)
            for m in range(M): v += d[i, m] * w[OUT_W + a * M + m]
            b[i, a] = v * slope(s[i, a], one)
    backward(g, OUT_W, y, d, count, H, M); backward(g, 0, x, b, count, I, H)
    js = np.empty((count, VH), w.dtype); jy = np.empty((count, VH), w.dtype); miss = np.empty((count, 1), w.dtype); c = np.empty((count, VH), w.dtype)
    forward(w, JUDGE, x, count, VI, VH, js); bend(js, count, VH, jy); answers(w, jy, count, miss[:, 0])
    for i in range(count):
        v = miss[i, 0] - ret[i]; miss[i, 0] = v; error += v * v
        for a in range(VH): c[i, a] = v * w[ANSWER + a] * slope(js[i, a], one)
    backward(g, ANSWER, jy, miss, count, VH, 1); backward(g, JUDGE, x, c, count, VI, VH)
    return entropy, error


@njit(cache=True, parallel=True, error_model='numpy')
def learn(w, X, A, P, ADV, RET, order, mean, dev, ent):  # производные по всем решениям из order, пачками на разных потоках
    n = len(order); parts = (n + BATCH - 1) // BATCH; G = np.zeros((parts, ALL), w.dtype); stat = np.zeros((parts, 2)); T = w.dtype.type
    for b in prange(parts):
        lo = b * BATCH; c = min(BATCH, n - lo)
        x = np.empty((c, VI), w.dtype); a = np.empty(c, np.int64); p = np.empty(c, w.dtype); adv = np.empty(c, w.dtype); ret = np.empty(c, w.dtype)
        for i in range(c):
            k = order[lo + i]; src = X[k]
            for q in range(VI): x[i, q] = src[q]
            a[i] = A[k]; p[i] = P[k]; adv[i] = (ADV[k] - mean) / dev; ret[i] = RET[k]
        stat[b, 0], stat[b, 1] = learn_batch(w, G[b], x, a, p, adv, ret, T(ent), c)
    g = np.zeros(ALL)
    for b in range(parts):
        for k in range(ALL): g[k] += G[b, k]
    return g, stat[:, 0].sum(), stat[:, 1].sum()


# ---------- добивание ----------
@njit(cache=True, error_model='numpy')
def learn_creep(w, g, x, seen, act, old, adv, ent, d, s, h, t, y, dh):  # производные одного выбора крипа; w и g начинаются с весов добивания
    T = w.dtype.type; one = T(1); B = (F + 1) * Q; O = B + (3 * Q + 1) * Q; W = O + Q + 1; n = T(0)
    mean = np.zeros(Q, w.dtype); top = np.full(Q, -one, w.dtype); who = np.full(Q, -1); wait = w[W + 2 * Q]; best = T(-np.inf)
    for i in range(C):
        if not seen[i]: continue
        n += one
        for a in range(Q):
            v = w[F * Q + a]
            for k in range(F): v += x[i, k] * w[k * Q + a]
            s[i, a] = v; v = squash(v, one); h[i, a] = v; mean[a] += v
            if v > top[a]: top[a] = v; who[a] = i
    for a in range(Q): mean[a] /= n; wait += w[W + a] * mean[a] + w[W + Q + a] * top[a]
    d[C] = wait; best = wait
    for i in range(C):
        if not seen[i]: continue
        v = w[O + Q]
        for b in range(Q):
            u = w[B + 3 * Q * Q + b]
            for a in range(Q): u += w[B + a * Q + b] * h[i, a] + w[B + (Q + a) * Q + b] * mean[a] + w[B + (2 * Q + a) * Q + b] * top[a]
            t[i, b] = u; y[i, b] = squash(u, one); v += w[O + b] * y[i, b]
        d[i] = v; best = max(best, v)
    total = T(0); e = T(0)
    for i in range(C + 1):
        d[i] = np.exp(d[i] - best) if i == C or seen[i] else T(0)
        total += d[i]
    for i in range(C + 1):
        d[i] /= total
        if d[i] > 0: e -= d[i] * np.log(d[i])
    ratio = d[act] / old
    push = T(0) if (adv > 0 and ratio > T(1 + CLIP)) or (adv < 0 and ratio < T(1 - CLIP)) else adv * ratio
    for i in range(C + 1):
        p = d[i]
        if p > 0: d[i] = -push * ((one if i == act else T(0)) - p) + ent * p * (np.log(p) + e)
    dm = np.zeros(Q, w.dtype); dt = np.zeros(Q, w.dtype); all_ = np.zeros(Q, w.dtype); last = d[C]; dh[:] = 0
    for i in range(C):
        if not seen[i]: continue
        g[O + Q] += d[i]
        for b in range(Q):
            g[O + b] += d[i] * y[i, b]; dt[b] = d[i] * w[O + b] * slope(t[i, b], one); all_[b] += dt[b]
        for a in range(Q):
            for b in range(Q): g[B + a * Q + b] += dt[b] * h[i, a]; dh[i, a] += w[B + a * Q + b] * dt[b]
    for b in range(Q): g[B + 3 * Q * Q + b] += all_[b]
    g[W + 2 * Q] += last
    for a in range(Q):
        up = last * w[W + Q + a]; mid = last * w[W + a]; g[W + a] += last * mean[a]; g[W + Q + a] += last * top[a]
        for b in range(Q):
            g[B + (Q + a) * Q + b] += all_[b] * mean[a]; g[B + (2 * Q + a) * Q + b] += all_[b] * top[a]
            mid += w[B + (Q + a) * Q + b] * all_[b]; up += w[B + (2 * Q + a) * Q + b] * all_[b]
        dm[a] = mid / n
        if who[a] >= 0: dh[who[a], a] += up
    for i in range(C):
        if not seen[i]: continue
        for a in range(Q):
            v = (dh[i, a] + dm[a]) * slope(s[i, a], one); g[F * Q + a] += v
            for k in range(F): g[k * Q + a] += v * x[i, k]
    return e


@njit(cache=True, parallel=True, error_model='numpy')
def learn_creeps(w, X, SEEN_, A, P, ADV, order, mean, dev, ent):  # то же, что learn, для выбора крипов
    n = len(order); parts = (n + BATCH - 1) // BATCH; G = np.zeros((parts, CREEP), w.dtype); stat = np.zeros(parts); T = w.dtype.type
    for part in prange(parts):
        d = np.empty(C + 1, w.dtype); s = np.empty((C, Q), w.dtype); h = np.empty((C, Q), w.dtype); t = np.empty((C, Q), w.dtype); y = np.empty((C, Q), w.dtype); dh = np.empty((C, Q), w.dtype)
        for i in range(part * BATCH, min(n, (part + 1) * BATCH)):
            k = order[i]; stat[part] += learn_creep(w, G[part], X[k], SEEN_[k], int(A[k]), T(P[k]), T((ADV[k] - mean) / dev), T(ent), d, s, h, t, y, dh)
    g = np.zeros(CREEP)
    for part in range(parts):
        for k in range(CREEP): g[k] += G[part, k]
    return g, stat.sum()


# ---------- бои ----------
@njit(cache=True, error_model='numpy')
def credit(v, t, r, n, adv, ret, horizon):  # у каждого решения: насколько вышло лучше, чем ждал судья. На месте n стоит конец боя
    a = 0.0
    for i in range(n - 1, -1, -1):
        keep = math.exp(-(t[i + 1] - t[i]) / horizon); a = r[i + 1] - r[i] + keep * v[i + 1] - v[i] + keep * TRACE * a
        adv[i] = a; ret[i] = a + v[i]


@njit(cache=True, parallel=True, error_model='numpy')
def roll(seeds, nets, full, past, X, A, P, TM, R, ADV, RET, count, CX, CV, CA, CP, CI, CADV, cnt, mem, ints, pay, draw, horizon):  # один шаг боёв; count и cnt[бой, сторона]: сколько записано решений и выборов крипа
    count[:] = 0; cnt[:] = 0
    for f in prange(len(seeds)):
        w = world(mem[f], ints[f]); r = w.r; r[1] = seeds[f]; side = f & 1
        kind = rnd(r, 1); err = rnd(r, 1) < 0.45; start = STARTS[int(rnd(r, 1) * len(STARTS))]
        reset(w, int(rnd(r, 1) * 4e9), rnd(r, 1) >= OTHER, -1); begin(w, start, side); w.g[gPAY:gPAY + 8] = pay
        if err: sloppy(w, 1 - side, 0.03 + 0.1 * rnd(r, 1))
        foe = SELF if kind < 0.6 else CHAMP if kind < 0.75 else int(rnd(r, 1) * past); mine = kind < 0.6
        tr = Trace(borrow(X[f]), borrow(A[f]), borrow(P[f]), borrow(TM[f]), borrow(R[f]), borrow(count[f]),
                   borrow(CX[f]), borrow(CV[f]), borrow(CA[f]), borrow(CP[f]), borrow(CI[f]), borrow(cnt[f]))
        k0 = PUPIL if side == 0 or mine else NET; k1 = PUPIL if side == 1 or mine else NET
        play(w, k0, nets[SELF if side == 0 else foe], k1, nets[SELF if side == 1 else foe], tr)
        for s in range(2):
            n = count[f, s]
            if n == 0: cnt[f, s] = 0; continue
            if s != side and err: count[f, s] = 0; cnt[f, s] = 0; continue  # на ошибках, которые ему навязали, не учится
            look_both(w, s, X[f, s, n]); TM[f, s, n] = w.g[gT]; R[f, s, n] = worth(w, s) + (draw if w.g[gWIN] == 0 else prize(w, s))
            a = np.empty((n + 1, VH), full.dtype); v = np.empty(n + 1, full.dtype)
            forward(full, JUDGE, X[f, s], n + 1, VI, VH, a); bend(a, n + 1, VH, a); answers(full, a, n + 1, v); v[n] = 0  # бой кончился, дальше ждать нечего
            for i in range(n + 1): R[f, s, i] *= SCALE
            credit(v, TM[f, s], R[f, s], n, ADV[f, s], RET[f, s], horizon)
            for i in range(cnt[f, s]): CADV[f, s, i] = ADV[f, s, CI[f, s, i]]  # выбор крипа отвечает за то же, что и решение, при котором он сделан


# что записывает проверка: очки (ничья 0.5), победы, ничьи, победы башней и смертями, чем кончаются бои, на какой секунде, урон башне и прочее
SEEN = ('score', 'win', 'draw', 'winTower', 'winDeaths', 'endTower', 'endDeaths', 'time', 'tower', 'kills', 'deaths', 'last', 'deny', 'rains', 'ults', 'heals', 'runes')


@njit(cache=True, parallel=True, error_model='numpy')
def exam(jobs, slips, nets, mem, ints):  # здесь он не пробует, а делает лучшее, как в боте. Место сети -1: правила
    out = np.zeros((len(jobs), len(SEEN)))
    for j in prange(len(jobs)):
        who, rival, seed, side, start = jobs[j]; body = start >= 10; start %= 10;  # 10 и больше: соперник играет другим героем, сторона 1
        w = world(mem[j], ints[j]); tr = no_trace(); g = w.g
        reset(w, seed, rival != -1 and not body, -1); begin(w, start, side); mine = g[gHP0 + 1 - side]
        if slips: sloppy(w, 1 - side, slips)
        a = who if side == 0 else rival; b = rival if side == 0 else who
        play(w, RULES if a < 0 else NET, nets[max(a, 0)], RULES if b < 0 else NET, nets[max(b, 0)], tr)
        h = w.h[side]; o = out[j]; won = g[gWIN] == 1 + side
        o[0] = score(w, side); o[1] = won; o[2] = g[gWIN] == 0; o[3] = won and g[gHOW] == 1; o[4] = won and g[gHOW] == 2
        o[5] = g[gHOW] == 1; o[6] = g[gHOW] == 2; o[7] = g[gAGE] + g[gT]; o[8] = (mine - g[gHP0 + 1 - side]) / TOWER_HP
        o[9] = h[hkills]; o[10] = h[hdeaths]; o[11] = h[hlast]; o[12] = h[hdeny]; o[13] = h[hrains]; o[14] = h[hults]; o[15] = h[hheals]; o[16] = h[hrunes]
    return out


# ---------- обучение ----------
def full_speed():  # Windows замедляет фоновые программы до трёх раз. Просим обычную скорость только для этого процесса
    if os.name != 'nt': return
    class State(ctypes.Structure): _fields_ = [('version', ctypes.c_ulong), ('control', ctypes.c_ulong), ('state', ctypes.c_ulong)]
    k = ctypes.WinDLL('kernel32'); k.GetCurrentProcess.restype = ctypes.c_void_p; k.SetProcessInformation.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_void_p, ctypes.c_ulong]
    s = State(1, 1, 0); k.SetProcessInformation(k.GetCurrentProcess(), 4, ctypes.byref(s), ctypes.sizeof(s))


class Room:  # память под записи боёв; одна на всех, кто учится по очереди
    def __init__(self):
        shape, cs, f32 = (CHUNK, 2, CAP), (CHUNK, 2, CAPC), lambda q: np.zeros(q, np.float32)
        self.X, self.A, self.P, self.ADV, self.RET, self.TM, self.R = f32((*shape, VI)), np.zeros(shape, np.uint8), f32(shape), f32(shape), f32(shape), np.zeros(shape), np.zeros(shape)
        self.CX, self.CV, self.CA, self.CP, self.CI, self.CADV = f32((*cs, C, F)), np.zeros((*cs, C), np.bool_), np.zeros(cs, np.uint8), f32(cs), np.zeros(cs, np.int64), f32(cs)
        self.count, self.cnt, self.mem, self.ints = np.zeros((CHUNK, 2), np.int64), np.zeros((CHUNK, 2), np.int64), np.zeros((CHUNK, MEM)), np.zeros((CHUNK, INTS), np.int64)


def policy(w): return np.concatenate([w[:DUEL], w[JEND:]])  # то, что играет, без судьи


class Learner:  # тот, кто учится: веса и память о прошлых поправках
    def __init__(self, w, m, v, turns): self.w, self.m, self.v, self.turns = w, m, v, turns; self.clear()

    def clear(self): self.ent = self.miss = self.cent = 0.0; self.seen = self.cseen = 0

    def told(self):  # разброс решений, промах судьи, разброс добивания с прошлого раза
        r = self.ent / max(1, self.seen), math.sqrt(self.miss / max(1, self.seen)), self.cent / max(1, self.cseen); self.clear(); return r

    def step(self, room, nets, past, rng, rate, calm, pay, draw, horizon):
        z = room; w, m, v = self.w, self.m, self.v; share = np.where(np.arange(ALL) < JEND, 1, RATE_CREEP)
        took, crowd, total, square, n = [], [], 0.0, 0.0, 0; now = w.astype(np.float32)
        for _ in range(FIGHTS // CHUNK):
            roll(rng.integers(1 << 32, size=CHUNK), nets, now, past, z.X, z.A, z.P, z.TM, z.R, z.ADV, z.RET, z.count, z.CX, z.CV, z.CA, z.CP, z.CI, z.CADV, z.cnt, z.mem, z.ints, pay, draw, horizon)
            rows = np.flatnonzero((np.arange(CAP) < z.count[:, :, None]).ravel()); q = z.ADV.ravel()[rows].astype(float); total += q.sum(); square += (q * q).sum(); n += len(q)
            rows = rows[rng.random(len(rows)) < SHARE]; took.append((z.X.reshape(-1, VI)[rows], z.A.ravel()[rows], z.P.ravel()[rows], z.ADV.ravel()[rows], z.RET.ravel()[rows]))
            rows = np.flatnonzero((np.arange(CAPC) < z.cnt[:, :, None]).ravel()); rows = rows[rng.random(len(rows)) < 1.5 * MOST * CHUNK / FIGHTS / max(1, len(rows))]
            crowd.append((z.CX.reshape(-1, C, F)[rows], z.CV.reshape(-1, C)[rows], z.CA.ravel()[rows], z.CP.ravel()[rows], z.CADV.ravel()[rows]))
        X, A, P, ADV, RET = (np.concatenate(q) for q in zip(*took)); del took; CX, CV, CA, CP, CADV = (np.concatenate(q) for q in zip(*crowd))
        mean = total / n; dev = math.sqrt(max(0.0, square / n - mean * mean)) + 1e-8; rows, some = np.arange(len(A)), np.arange(len(CA))
        for _ in range(EPOCHS):
            rng.shuffle(rows); rng.shuffle(some)
            for part in range(PARTS):
                order = rows[len(rows) * part // PARTS:len(rows) * (part + 1) // PARTS]
                g, e, d = learn(w.astype(np.float32), X, A, P, ADV, RET, order, mean, dev, calm)
                g /= len(order); self.ent += e; self.miss += d; self.seen += len(order); self.turns += 1
                order = some[len(some) * part // PARTS:len(some) * (part + 1) // PARTS]
                if len(order):
                    gc, e = learn_creeps(w[JEND:].astype(np.float32), CX, CV, CA, CP, CADV, order, mean, dev, calm * CALM_CREEP)
                    g[JEND:] = gc / len(order); self.cent += e; self.cseen += len(order)
                for a, b in ((0, DUEL), (DUEL, JEND), (JEND, ALL)):
                    size = math.sqrt(float(g[a:b] @ g[a:b]))
                    if not math.isfinite(size): raise RuntimeError('обучение сломалось: не число')
                    if size > 0.5: g[a:b] *= 0.5 / size
                m = 0.9 * m + 0.1 * g; v = 0.999 * v + 0.001 * g * g
                w = w - rate * share * (m / (1 - 0.9 ** self.turns)) / (np.sqrt(v / (1 - 0.999 ** self.turns)) + 1e-8)
        self.w, self.m, self.v = w, m, v; nets[SELF] = policy(w)


def main():
    sys.stdout.reconfigure(encoding='utf-8'); full_speed()
    arg = lambda i, d: sys.argv[i] if len(sys.argv) > i else d
    here = os.path.dirname(os.path.abspath(__file__)); at = lambda p: os.path.join(here, p)
    steps, file, threads, seed, draw = int(arg(1, 3000)), at(arg(2, 'mid-self.json')), int(arg(3, 5)), arg(4, '-'), float(arg(5, -3))
    numba.set_num_threads(min(threads, numba.config.NUMBA_NUM_THREADS)); rng = np.random.default_rng(int(seed) if seed != '-' else None)
    read = lambda p: json.load(open(p, encoding='utf8'))
    s = read(file) if os.path.exists(file) else {'gen': 0, 'best': 0, 'log': [], 'snaps': []}
    log, snaps = s['log'], s['snaps']
    if 'net' in s and (len(s['net']) != ALL or len(s['champ']) != POLICY): raise SystemExit('в файле бот с другим устройством сети, продолжить его нельзя')
    pol = policy; js = lambda p: short(to_js(np.asarray(p, float), POLICY_PERM)); short = lambda a: [float(f'{x:.6g}') for x in a]
    if 'net' in s: w = to_fast(s['net'], FULL_PERM)
    else:
        z = rng.standard_normal(ALL); scale = np.full(ALL, 0.01); scale[:OUT_W] = 1 / math.sqrt(I); scale[JUDGE:ANSWER] = 1 / math.sqrt(VI); scale[JEND:JEND + F * Q] = 1 / math.sqrt(F); scale[JEND + (F + 1) * Q:JEND + (F + 1) * Q + 3 * Q * Q] = 1 / math.sqrt(3 * Q); w = z * scale
    m, v = (to_fast(s[k], FULL_PERM) if s.get(k) else np.zeros(ALL) for k in 'mv')
    best, turns, gate, past = s['best'], s.get('turns', 0), None, 0
    nets = np.zeros((PAST + 2, POLICY), np.float32); champ = to_fast(s['champ'], POLICY_PERM) if s.get('champ') else pol(w); nets[CHAMP] = champ
    for old in s.get('old', []): nets[past] = to_fast(old, POLICY_PERM); past += 1
    if not past: nets[0] = pol(w); past = 1
    nets[SELF] = pol(w)

    def test(who, foe, count, start=0, slips=0.0):  # настоящие матчи с нулевой минуты, каждое зерно с обеих сторон
        base = int(rng.integers(2_000_000_000)); jobs = np.empty((count, 5), np.int64)
        for k in range(count): jobs[k] = who, foe, base + (k >> 1), 0 if foe == -1 or start >= 10 else k & 1, start
        return dict(zip(SEEN, exam(jobs, float(slips), nets, np.zeros((count, MEM)), np.zeros((count, INTS), np.int64)).mean(0).tolist()))

    t0 = time.time() - (log[-1]['sec'] if log else 0)

    def measure(gen, ent=None, miss=None, creep_ent=None):
        back = max((i for i, p in enumerate(log) if p['gen'] <= max(0, gen - 200)), default=-1) if snaps else -1
        old = None
        if back >= 0:  # место 0 на время проверки занимает он же, каким был 200 шагов назад
            keep = nets[0].copy(); nets[0] = to_fast(snaps[back], POLICY_PERM); old = test(SELF, 0, 200); nets[0] = keep
        me, err, rules, others = test(SELF, SELF, 200), test(SELF, SELF, 200, 0, ERR), test(SELF, -1, 200), test(SELF, SELF, 200, 10)
        p = dict(gen=gen, sec=round(time.time() - t0), best=best, gate=gate, pastWins=old['score'] if old else 0.5, ruleWins=rules['score'], ruleDraws=rules['draw'], errWins=err['score'], errDraws=err['draw'],
                 towers=me['endTower'], twoDeaths=me['endDeaths'], draws=me['draw'], time=me['time'], tower=me['tower'], kills=me['kills'], last=me['last'], deny=me['deny'], rains=me['rains'], ults=me['ults'], heals=me['heals'], runes=me['runes'], otherWins=others['score'], creepEnt=creep_ent)
        if ent is not None: p.update(ent=ent, miss=miss)
        log.append(p); snaps.append(js(pol(w))); pc = lambda x: f'{100 * x:.0f}'
        print(f"{p['sec']} с  шаг {gen} чемпион {best} (бой за звание {'-' if gate is None else pc(gate) + '%'}) | сам с собой: башня {pc(p['towers'])}% две смерти {pc(p['twoDeaths'])}% ничья {pc(p['draws'])}%, "
              f"в среднем {p['time'] / 60:.1f} мин, добил {p['last']:.0f}, лечился {p['heals']:.1f}, рун {p['runes']:.1f} | второй ошибается: {pc(p['errWins'])}% | себя прежнего {pc(p['pastWins'])}% | правила {pc(p['ruleWins'])}% | другие герои {pc(p['otherWins'])}% | "
              f"разброс решений {ent or 0:.2f} добивания {creep_ent or 0:.2f} промах судьи {(miss or 0) / SCALE:.1f}", flush=True)
        c = js(champ); full = [short(to_js(a, FULL_PERM)) for a in (w, m, v)]
        with open(file + '.tmp', 'w', encoding='utf8') as f:
            json.dump(dict({k: s[k] for k in ('setup', 'base', 'base_gen', 'history', 'round', 'compared') if k in s}, gen=gen, best=best, weights=c, net=full[0], m=full[1], v=full[2], turns=turns, champ=c, old=[js(nets[i]) for i in range(past)],
                           log=log, snaps=snaps), f, separators=(',', ':'), allow_nan=False)
        for tried in range(20):  # Windows не даёт заменить файл, пока его читает экран
            try: os.replace(file + '.tmp', file); break
            except PermissionError:
                if tried == 19: raise
                time.sleep(0.1)

    if not log: measure(0)
    room = Room(); learner = Learner(w, m, v, turns); own = s.get('setup')  # после отбора или сравнения у бота свои очки и шаг
    pay = np.array(own['pay'] + [0.0] * (len(PAY) - len(own['pay']))) if own else PAY
    for gen in range(s['gen'] + 1, steps + 1):
        left = 1 - gen / steps; rate, calm, horizon = (own['rate'], own['calm'], float(own['horizon'])) if own else (1e-3 * (0.1 + 0.9 * left), 0.01 * (0.1 + 0.9 * left), HORIZON)
        learner.step(room, nets, past, rng, rate, calm, pay, draw, horizon)
        w, m, v, turns = learner.w, learner.m, learner.v, learner.turns
        if gen % STEP and gen != steps: continue
        gate = (2 * test(SELF, CHAMP, 400)['score'] + test(SELF, CHAMP, 200, 10)['score'] + 1 - test(CHAMP, SELF, 200, 10)['score']) / 4
        if past < PAST: nets[past] = pol(w); past += 1
        else: nets[int(rng.integers(PAST))] = pol(w)
        if gate >= PASS: champ = pol(w); nets[CHAMP] = champ; best = gen
        measure(gen, *learner.told())


if __name__ == '__main__': main()
