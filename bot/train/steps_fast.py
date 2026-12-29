# Обучение из steps.js на Numba: тот же способ (PPO, оценка каждого решения, играет только сам с собой), те же числа и тот же вид файла.
# Быстрее за счёт пачек: судья оценивает сразу весь бой, а сеть учится на BATCH решениях за раз. Бой перенесён в duel_fast.py.
# Запуск: python steps_fast.py [шагов] [файл] [потоков] [откуда взять добивание] [зерно]. Если файл есть, продолжает с него.
# Первый запуск собирает код, это около минуты. Дальше сборка берётся готовой из __pycache__.
import ctypes, json, math, os, sys, time
import numpy as np
import numba
from numba import njit, prange
from duel_fast import (ALL, CAP, INTS, MEM, borrow, CREEP, CREEP_PERM, DUEL, DUEL_PERM, FULL_PERM, H, I, M, NET, PUPIL, RULES, VH, VI, Trace, beats, begin, gT, hdealt,
                       hdeaths, hdeny, hkills, hlast, hrains, hults, layer, look_both, no_trace, play, reset, rnd, sloppy, squash, to_fast, to_js, world, worth)

FIGHTS, EPOCHS, PARTS, CLIP, STEP, PAST, PASS, ERR = 160, 2, 6, 0.2, 25, 40, 0.52, 0.07
HORIZON, TRACE = 40.0, 0.97                              # на сколько секунд вперёд смотрит; как далеко назад делится заслуга
STARTS = np.array([0, 0, 4, 4, 4, 1, 2, 3, 3])           # 0 обычный бой, 1 ранен он, 2 ранен соперник, 3 ранены оба, 4 поздний
BATCH = 256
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
        s = w[ALL - 1]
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
            if (m < 4 or x[i, 16 + m] > 0) and r[m] > top: top = r[m]
        for m in range(M):
            r[m] = np.exp(r[m] - top) if m < 4 or x[i, 16 + m] > 0 else T(0)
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


# ---------- бои ----------
@njit(cache=True, error_model='numpy')
def credit(v, t, r, n, adv, ret):  # у каждого решения: насколько вышло лучше, чем ждал судья. На месте n стоит конец боя
    a = 0.0
    for i in range(n - 1, -1, -1):
        keep = math.exp(-(t[i + 1] - t[i]) / HORIZON); a = r[i + 1] - r[i] + keep * v[i + 1] - v[i] + keep * TRACE * a
        adv[i] = a; ret[i] = a + v[i]


@njit(cache=True, parallel=True, error_model='numpy')
def roll(seeds, nets, full, creep, past, X, A, P, TM, R, ADV, RET, count, mem, ints):  # один шаг боёв; count[бой, сторона] сколько решений записано
    count[:] = 0
    for f in prange(len(seeds)):
        w = world(mem[f], ints[f]); r = w.r; r[1] = seeds[f]; side = f & 1
        kind = rnd(r, 1); err = rnd(r, 1) < 0.45; start = STARTS[int(rnd(r, 1) * len(STARTS))]
        reset(w, int(rnd(r, 1) * 4e9), True, -1); begin(w, start, side)
        if err: sloppy(w, 1 - side, 0.03 + 0.1 * rnd(r, 1))
        foe = SELF if kind < 0.6 else CHAMP if kind < 0.75 else int(rnd(r, 1) * past); mine = kind < 0.6
        tr = Trace(borrow(X[f]), borrow(A[f]), borrow(P[f]), borrow(TM[f]), borrow(R[f]), borrow(count[f]))
        k0 = PUPIL if side == 0 or mine else NET; k1 = PUPIL if side == 1 or mine else NET
        play(w, k0, nets[SELF if side == 0 else foe], k1, nets[SELF if side == 1 else foe], creep, tr)
        for s in range(2):
            n = count[f, s]
            if n == 0: continue
            if s != side and err: count[f, s] = 0; continue  # на ошибках, которые ему навязали, не учится
            look_both(w, s, X[f, s, n]); TM[f, s, n] = w.g[gT]; R[f, s, n] = worth(w.h[s], w.h[1 - s])
            a = np.empty((n + 1, VH), full.dtype); v = np.empty(n + 1, full.dtype)
            forward(full, JUDGE, X[f, s], n + 1, VI, VH, a); bend(a, n + 1, VH, a); answers(full, a, n + 1, v)
            credit(v, TM[f, s], R[f, s], n, ADV[f, s], RET[f, s])


@njit(cache=True, parallel=True, error_model='numpy')
def exam(jobs, slips, nets, creep, mem, ints):  # здесь он не пробует, а делает лучшее, как в боте. Место сети -1: правила
    out = np.zeros((len(jobs), 8))
    for j in prange(len(jobs)):
        who, rival, seed, side, start = jobs[j]; w = world(mem[j], ints[j]); tr = no_trace()
        reset(w, seed, rival != -1, -1); begin(w, start, side)
        if slips: sloppy(w, 1 - side, slips)
        a = who if side == 0 else rival; b = rival if side == 0 else who
        play(w, RULES if a < 0 else NET, nets[max(a, 0)], RULES if b < 0 else NET, nets[max(b, 0)], creep, tr)
        h = w.h[side]; o = out[j]
        o[0] = 1.0 if beats(w, side) else 0.0
        o[1] = h[hkills]; o[2] = h[hdeaths]; o[3] = h[hlast]; o[4] = h[hdeny]; o[5] = h[hrains]; o[6] = h[hults]; o[7] = h[hdealt]
    return out


# ---------- обучение ----------
def full_speed():  # Windows замедляет фоновые программы до трёх раз. Просим обычную скорость только для этого процесса
    if os.name != 'nt': return
    class State(ctypes.Structure): _fields_ = [('version', ctypes.c_ulong), ('control', ctypes.c_ulong), ('state', ctypes.c_ulong)]
    k = ctypes.WinDLL('kernel32'); k.GetCurrentProcess.restype = ctypes.c_void_p; k.SetProcessInformation.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_void_p, ctypes.c_ulong]
    s = State(1, 1, 0); k.SetProcessInformation(k.GetCurrentProcess(), 4, ctypes.byref(s), ctypes.sizeof(s))


def main():
    sys.stdout.reconfigure(encoding='utf-8'); full_speed()
    arg = lambda i, d: sys.argv[i] if len(sys.argv) > i else d
    here = os.path.dirname(os.path.abspath(__file__)); at = lambda p: os.path.join(here, p)
    steps, file, threads, source, seed = int(arg(1, 600)), at(arg(2, 'try-fast.json')), int(arg(3, 5)), at(arg(4, 'scratch.json')), arg(5, None)
    numba.set_num_threads(min(threads, numba.config.NUMBA_NUM_THREADS)); rng = np.random.default_rng(int(seed) if seed else None)
    read = lambda p: json.load(open(p, encoding='utf8'))
    s = read(file) if os.path.exists(file) else {'gen': 0, 'best': 0, 'log': [], 'snaps': []}
    log, snaps = s['log'], s['snaps']
    creep_js = np.array((s if 'weights' in s else read(source))['weights'][:CREEP], float); creep = to_fast(creep_js, CREEP_PERM).astype(np.float32)
    if 'net' in s: w = to_fast(s['net'], FULL_PERM)
    else:
        z = rng.standard_normal(ALL); scale = np.full(ALL, 0.01); scale[:OUT_W] = 1 / math.sqrt(I); scale[JUDGE:ANSWER] = 1 / math.sqrt(VI); w = z * scale
    m, v = (to_fast(s[k], FULL_PERM) if s.get(k) else np.zeros(ALL) for k in 'mv')
    best, turns, gate, past = s['best'], s.get('turns', 0), None, 0
    nets = np.zeros((PAST + 2, DUEL), np.float32); champ = to_fast(s['champ'], DUEL_PERM) if s.get('champ') else w[:DUEL].copy(); nets[CHAMP] = champ
    for old in s.get('old', []): nets[past] = to_fast(old, DUEL_PERM); past += 1
    if not past: nets[0] = w[:DUEL]; past = 1
    nets[SELF] = w[:DUEL]

    def test(who, foe, count, start=0, slips=0.0):  # start -1: вперемешку обычные, поздние и стычки
        base = int(rng.integers(2_000_000_000)); jobs = np.empty((count, 5), np.int64)
        for k in range(count): jobs[k] = who, foe, base + (k >> 1), 0 if foe == -1 else k & 1, (0, 4, 3)[(k >> 1) % 3] if start < 0 else start
        return exam(jobs, float(slips), nets, creep, np.zeros((count, MEM)), np.zeros((count, INTS), np.int64)).mean(0).tolist()

    t0 = time.time() - (log[-1]['sec'] if log else 0)
    short = lambda a: [float(f'{x:.6g}') for x in a]

    def measure(gen, ent=None, miss=None):
        back = max((i for i, p in enumerate(log) if p['gen'] <= max(0, gen - 200)), default=-1) if snaps else -1
        old = [0.5]
        if back >= 0:  # место 0 на время проверки занимает он же, каким был 200 шагов назад
            keep = nets[0].copy(); nets[0] = to_fast(snaps[back][CREEP:], DUEL_PERM); old = test(SELF, 0, 160); nets[0] = keep
        me, late, clash, err, rules = test(SELF, SELF, 160), test(SELF, CHAMP, 160, 4), test(SELF, CHAMP, 160, 3), test(SELF, SELF, 300, 0, ERR), test(SELF, -1, 160)
        p = dict(gen=gen, sec=round(time.time() - t0), pastWins=old[0], ruleWins=rules[0], ruleKills=rules[1], ruleDeaths=rules[2], best=best, gate=gate, errWins=err[0], errKills=err[1],
                 errDeaths=err[2], lateWins=late[0], lateKills=late[1], lateDeaths=late[2], clashWins=clash[0], clashKills=clash[1], clashDeaths=clash[2], last=me[3], deny=me[4], kills=me[1],
                 rains=me[5], ults=me[6], dealt=me[7])
        if ent is not None: p.update(ent=ent, miss=miss)
        log.append(p); crowd = short(creep_js); snaps.append(crowd + short(to_js(w[:DUEL], DUEL_PERM))); pc = lambda x: f'{100 * x:.0f}'
        print(f"{p['sec']} с  шаг {gen} чемпион {best} (бой за звание {'-' if gate is None else pc(gate) + '%'}) | сам с собой: добил {p['last']:.1f}, убийств на 100 {pc(p['kills'])} | "
              f"второй ошибается: {pc(p['errKills'])}/{pc(p['errDeaths'])} | себя прежнего {pc(p['pastWins'])}% | правила {pc(p['ruleWins'])}% {pc(p['ruleKills'])}/{pc(p['ruleDeaths'])} | "
              f"разброс решений {ent or 0:.2f} промах судьи {miss or 0:.2f}", flush=True)
        c = short(to_js(champ, DUEL_PERM)); full = [short(to_js(a, FULL_PERM)) for a in (w, m, v)]
        with open(file + '.tmp', 'w', encoding='utf8') as f:
            json.dump(dict(gen=gen, best=best, weights=crowd + c, net=full[0], m=full[1], v=full[2], turns=turns, champ=c, old=[short(to_js(nets[i], DUEL_PERM)) for i in range(past)],
                           log=log, snaps=snaps), f, separators=(',', ':'), allow_nan=False)
        for tried in range(20):  # Windows не даёт заменить файл, пока его читает экран
            try: os.replace(file + '.tmp', file); break
            except PermissionError:
                if tried == 19: raise
                time.sleep(0.1)

    if not log: measure(0)
    shape = (FIGHTS, 2, CAP); X = np.zeros((*shape, VI), np.float32); A = np.zeros(shape, np.uint8); P, ADV, RET = (np.zeros(shape, np.float32) for _ in range(3)); TM, R = np.zeros(shape), np.zeros(shape)
    fx, fa, fp, fadv, fret = X.reshape(-1, VI), A.ravel(), P.ravel(), ADV.ravel(), RET.ravel()
    count = np.zeros((FIGHTS, 2), np.int64); mem, ints = np.zeros((FIGHTS, MEM)), np.zeros((FIGHTS, INTS), np.int64); ent = miss = 0.0; seen = 0
    for gen in range(s['gen'] + 1, steps + 1):
        left = 1 - gen / steps; rate = 1e-3 * (0.1 + 0.9 * left); calm = 0.01 * (0.1 + 0.9 * left)
        roll(rng.integers(1 << 32, size=FIGHTS), nets, w.astype(np.float32), creep, past, X, A, P, TM, R, ADV, RET, count, mem, ints)
        rows = np.flatnonzero((np.arange(CAP) < count[:, :, None]).ravel()); q = fadv[rows].astype(float); mean, dev = float(q.mean()), float(q.std()) + 1e-8
        for _ in range(EPOCHS):
            rng.shuffle(rows)
            for part in range(PARTS):
                order = rows[len(rows) * part // PARTS:len(rows) * (part + 1) // PARTS]
                g, e, d = learn(w.astype(np.float32), fx, fa, fp, fadv, fret, order, mean, dev, calm)
                g /= len(order); ent += e; miss += d; seen += len(order); turns += 1
                for a, b in ((0, DUEL), (DUEL, ALL)):
                    size = math.sqrt(float(g[a:b] @ g[a:b]))
                    if not math.isfinite(size): raise RuntimeError('обучение сломалось: не число')
                    if size > 0.5: g[a:b] *= 0.5 / size
                m = 0.9 * m + 0.1 * g; v = 0.999 * v + 0.001 * g * g
                w -= rate * (m / (1 - 0.9 ** turns)) / (np.sqrt(v / (1 - 0.999 ** turns)) + 1e-8)
        nets[SELF] = w[:DUEL]
        if gen % STEP and gen != steps: continue
        gate = test(SELF, CHAMP, 600, -1)[0]
        if past < PAST: nets[past] = w[:DUEL]; past += 1
        else: nets[int(rng.integers(PAST))] = w[:DUEL]
        if gate >= PASS: champ = w[:DUEL].copy(); nets[CHAMP] = champ; best = gen
        measure(gen, ent / seen, math.sqrt(miss / seen)); ent = miss = 0.0; seen = 0


if __name__ == '__main__': main()
