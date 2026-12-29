# Имитация дуэли на миде на Numba. Это перенос duel.js и net.js один в один: при тех же весах и том же зерне бой идёт так же.
# Меняете правила в duel.js, меняйте и здесь, потом запустите: python check_fast.py
# Веса лежат в другом порядке (сначала вход, потом нейрон), так процессор считает все нейроны слоя сразу. Перевод: to_fast, to_js.
from collections import namedtuple
import numpy as np
from numba import njit
from numba.core import cgutils
from numba.core.imputils import impl_ret_untracked
from numba.extending import intrinsic
from numba.np.arrayobj import make_array

DT = 1 / 15; THINK = 3; N = 32; GAME = 180.0
TOWER = 1460.0; TOWER_RANGE = 700.0; BASE = 7000.0
I, H, M = 27, 24, 6                       # входы, нейроны, решения: 0 назад, 1 стоять, 2 вперёд, 3 бить героя, 4 шрапнель, 5 ульта
DUEL = (I + 1) * H + (H + 1) * M
F, Q, C = 15, 12, 10                      # сеть добивания: признаки крипа, нейроны, крипы
CREEP = (F + 1) * Q + (3 * Q + 1) * Q + (Q + 1) + (2 * Q + 1)
VI, VH = 2 * I + 3, 32                    # судья: входы и нейроны
ALL = DUEL + (VI + 1) * VH + VH + 1
CAP = 1001                                # решений одной стороны за бой не больше
RULES, NET, PUPIL = 0, 1, 2               # кто играет: правила, сеть, ученик (пробует и записывает)

LOOK = np.array([0, 0.3, 0.7, 1.2, 2.0, 3.5])
S_RADIUS = np.array([0, 400, 425, 450, 475.0]); S_DPS = np.array([0, 30, 45, 60, 75.0]); S_SLOW = np.array([0, 0.10, 0.15, 0.20, 0.25])
HS_DAMAGE = np.array([0, 20, 50, 80, 110.0]); HS_TIME = np.array([0, 0.2, 0.3, 0.4, 0.5]); AIM_RANGE = np.array([0, 160, 240, 320, 400.0])
MAGIC = 0.75; ULT_DAMAGE = 300.0; ULT_MANA = 175.0; S_MANA = 75.0; S_CHARGES = 3.0; S_RESTORE = 35.0
BUILDS = ['hshthuhttt', 'shshsushht', 'hsstsushhh']
SKILLS = np.array([[[b[:n].count(c) for c in 'shut'] for n in range(11)] for b in BUILDS], dtype=np.float64)

# Крипы: числа
X, HP, MAX, DMG, SPA, NEXT, RANGE, ANGRY = range(8)
# Герой
HERO = '''hx hbase hhp hmax hD0 hD hspread hreload hpoint hspeed hrange hmove hregen harmor hready hfire haim hmode hflee hdead hhurt hprovoke
hnuke hnukeRange hnukeCool hnukeReady hsniper hlevel hmana hmanaMax hcharges hrefill hultReady hcast hcastAt hcastX hlastZone hbuild hsh hhs hult hreach
hv hslow hslowTo hstunTo hhunt hjumpReady hstunReady hslips hslipTo hslip hfear hflask hhealTo hrains hults hlow hlast hdeny hkills hdeaths hdealt hlost
hhunter hhuman hjump hjumpCool hstun hstunRange hstunCool hslowPower hnerve hbrave'''.split()
for _i, _n in enumerate(HERO): globals()[_n] = _i
NF = len(HERO)
# Общее
gT, gAGE, gWAVE, gTOP, gTW0, gTW1, gNZ, gNS0, gNS1, gDODGE, gGREEDY, gGAP, gSCARED, gMISS = range(14)
zSIDE, zX, zRAD, zDPS, zSLOW, zFROM, zTO = range(7)

# c крипы, k сторона и цель крипов, h герои, z шрапнели, s пули, g общее, r случайность (0 бой, 1 решения), vh/vi какие крипы видны
World = namedtuple('World', 'c k h z s g r vh vi')
# Запись решений ученика: входы, решение, его вероятность, время, очки, сколько записано
Trace = namedtuple('Trace', 'x a p t r n')
# Черновик для сетей: вход, нейроны и ответ большой сети, потом то же для сети добивания
Desk = namedtuple('Desk', 'x h p crowd ch s mean top common')
DESK = VI + H + M + C * F + C * Q + 4 * Q


def _perm(parts):
    out, at = [], 0
    for inputs, cells in parts:  # в js: у каждого нейрона его входы и сдвиг подряд
        t = np.arange(at, at + (inputs + 1) * cells).reshape(cells, inputs + 1).T
        out.append(t.ravel()); at += (inputs + 1) * cells
    return np.concatenate(out)


DUEL_PERM = _perm([(I, H), (H, M)])
FULL_PERM = _perm([(I, H), (H, M), (VI, VH), (VH, 1)])
CREEP_PERM = _perm([(F, Q), (3 * Q, Q), (Q, 1), (2 * Q, 1)])


def to_fast(w, perm): return np.asarray(w, dtype=np.float64)[..., perm]


def to_js(w, perm):
    out = np.empty(w.shape, np.float64); out[..., perm] = w
    return out


MEM = 8 * N + 2 * NF + 16 * 7 + 2 * 16 * 2 + 14 + C      # сколько чисел занимает бой: дробных и целых
INTS = 2 * N + 2 + C


# Тот же массив, но без счётчика ссылок: Numba меняет его при каждом обращении, и в бою это съедает много времени.
# Хозяин памяти обязан жить, пока идёт бой, поэтому её выделяет тот, кто бой вызывает.
@intrinsic
def borrow(typingctx, a):
    def build(context, builder, sig, args):
        view = make_array(sig.args[0])(context, builder, args[0])
        view.meminfo = cgutils.get_null_value(view.meminfo.type); view.parent = cgutils.get_null_value(view.parent.type)
        return impl_ret_untracked(context, builder, sig.return_type, view._getvalue())
    return a(a), build


@njit(cache=True)
def world(mem, ints):
    mem[:] = 0; ints[:] = 0; a = 8 * N; b = a + 2 * NF; c = b + 16 * 7; d = c + 2 * 16 * 2; e = d + 14
    return World(borrow(mem[:8 * N].reshape(8, N)), borrow(ints[:2 * N].reshape(2, N)), borrow(mem[a:a + 2 * NF].reshape(2, NF)), borrow(mem[b:b + 16 * 7].reshape(16, 7)), borrow(mem[c:c + 2 * 16 * 2].reshape(2, 16, 2)),
                 borrow(mem[d:d + 14]), borrow(ints[2 * N:2 * N + 2]), borrow(mem[e:e + C]), borrow(ints[2 * N + 2:2 * N + 2 + C]))


@njit(cache=True)
def rnd(r, i):
    r[i] = (r[i] + 0x6d2b79f5) & 0xffffffff
    a = np.uint32(r[i])
    t = np.uint32(np.uint32(a ^ np.uint32(a >> np.uint32(15))) * np.uint32(np.uint32(1) | a))
    t = np.uint32(np.uint32(t + np.uint32(np.uint32(t ^ np.uint32(t >> np.uint32(7))) * np.uint32(np.uint32(61) | t))) ^ t)
    return np.uint32(t ^ np.uint32(t >> np.uint32(14))) / 4294967296.0


@njit(cache=True)
def u(w, a, b): return a + (b - a) * rnd(w.r, 0)


@njit(cache=True)
def clamp(v, a, b): return a if v < a else b if v > b else v


@njit(cache=True)
def sign(v): return 1.0 if v > 0 else -1.0 if v < 0 else 0.0


@njit(cache=True)
def side_dir(s): return -1.0 if s else 1.0


# ---------- сам бой ----------
@njit(cache=True)
def grow(w, s):
    h = w.h[s]; T = w.g[gAGE] + w.g[gT]; k = 1 + T / 400; was = h[hmax]
    if h[hsniper]:
        h[hlevel] = min(10.0, 1 + np.floor(T / 55))
        agi = 27 + 3.2 * (h[hlevel] - 1); armor = agi / 6
        h[hmax] = 150 + (h[hbase] - 560) * 0.75 + 22 * (19 + 2 * (h[hlevel] - 1))
        h[hD] = 16 + agi + (h[hD0] - 42) * k; h[harmor] = 1 - 0.06 * armor / (1 + 0.06 * armor)
    else:
        h[hmax] = h[hbase] * k; h[hD] = h[hD0] * k
    if h[hhp] > 0: h[hhp] = min(h[hmax], h[hhp] + h[hmax] - was)
    if not h[hsniper]: return
    learned = SKILLS[int(h[hbuild]), int(h[hlevel])]; full = h[hmanaMax]
    h[hsh] = learned[0]; h[hhs] = learned[1]; h[hult] = learned[2]; h[hrange] = h[hreach] + AIM_RANGE[int(learned[3])]
    h[hmanaMax] = 255 + 31 * (h[hlevel] - 1); h[hmana] += h[hmanaMax] - full


@njit(cache=True)
def make_hero(w, s, sniper, hunter, human, build):
    h = w.h[s]; h[:] = 0; r = w.r
    h[hx] = 900.0 if s else -900.0
    h[hbase] = u(w, 560, 760); h[hD0] = u(w, 42, 54) if sniper else u(w, 48, 66); h[hspread] = 3
    h[hreload] = u(w, 1.3, 1.7) if sniper else u(w, 1.2, 1.7)
    h[hpoint] = 0.17 if sniper else u(w, 0.2, 0.45)
    h[hspeed] = 3000.0 if sniper else u(w, 900, 1800)
    if sniper: h[hrange] = u(w, 550, 750)
    else: h[hrange] = 150.0 if rnd(r, 0) < 0.35 else u(w, 400, 700)
    h[hmove] = u(w, 285, 330); h[hregen] = u(w, 2, 5); h[harmor] = u(w, 0.7, 0.85)
    h[hfire] = -1; h[haim] = -1; h[hmode] = 1; h[hhurt] = -9; h[hprovoke] = -9
    if not sniper: h[hnuke] = 0.0 if rnd(r, 0) < 0.2 else u(w, 70, 190)
    h[hnukeRange] = u(w, 500, 900); h[hnukeCool] = u(w, 7, 16); h[hnukeReady] = u(w, 5, 60)
    h[hsniper] = 1.0 if sniper else 0.0; h[hcharges] = S_CHARGES; h[hlastZone] = -9
    if build >= 0: h[hbuild] = build
    else: h[hbuild] = 2.0 if rnd(r, 0) < 0.6 else np.floor(rnd(r, 0) * 3)
    h[hreach] = u(w, 540, 600)
    h[hslowTo] = -1; h[hstunTo] = -1; h[hhunt] = -1; h[hjumpReady] = u(w, 30, 70)
    h[hslipTo] = -1; h[hslip] = 1; h[hfear] = 0.28; h[hflask] = 1; h[hhealTo] = -1; h[hlow] = 1
    if hunter and not sniper:
        h[hhunter] = 1; h[hbase] = u(w, 640, 860); h[hD0] = u(w, 54, 72)
        h[hrange] = 150.0 if rnd(r, 0) < 0.8 else u(w, 300, 500)
        h[hmove] = u(w, 295, 340); h[harmor] = u(w, 0.62, 0.78)
        h[hjump] = u(w, 600, 1200) if rnd(r, 0) < 0.7 else 0.0
        h[hjumpCool] = u(w, 8, 16)
        h[hstun] = u(w, 1, 2.2) if rnd(r, 0) < 0.75 else 0.0
        h[hstunRange] = u(w, 250, 650); h[hstunCool] = u(w, 8, 15)
        h[hjumpReady] = u(w, 15, 45); h[hnuke] = u(w, 110, 230); h[hreload] = u(w, 1.0, 1.4)
        h[hslowPower] = u(w, 0.15, 0.5); h[hnerve] = u(w, 0.3, 0.55); h[hbrave] = u(w, 250, 750)
    if human and not sniper:
        h[hhuman] = 1; h[hbase] *= 1.08; h[hD0] *= 1.05; h[hnuke] = max(h[hnuke], u(w, 120, 210)); h[hnukeCool] = u(w, 6, 11)
        if hunter:
            h[hjump] = u(w, 800, 1200) if rnd(r, 0) < 0.85 else 0.0
            h[hjumpReady] = u(w, 5, 25); h[hjumpCool] = u(w, 7, 12); h[hstunCool] = u(w, 7, 11); h[hnerve] = u(w, 0.35, 0.5); h[hbrave] = u(w, 300, 600)
    h[hmax] = h[hhp] = h[hbase]; h[hD] = h[hD0]; grow(w, s); h[hmana] = h[hmanaMax]


@njit(cache=True)
def reset(w, seed, mirror, build):
    g = w.g; r = w.r
    r[0] = seed & 0xffffffff
    w.c[HP, :] = 0; w.c[ANGRY, :] = -1; g[:] = 0
    g[gAGE] = 0.0 if rnd(r, 0) < 0.35 else u(w, 0, 330)
    hunter = (not mirror) and rnd(r, 0) < 0.6
    human = (not mirror) and rnd(r, 0) < 0.5
    make_hero(w, 0, True, hunter, human, build); make_hero(w, 1, mirror, hunter, human, build)
    g[gDODGE] = 1.0 if rnd(r, 0) < 0.85 else 0.0
    g[gGREEDY] = rnd(r, 0); g[gGAP] = u(w, -150, 250); g[gSCARED] = u(w, 0, 350); g[gMISS] = u(w, 0, 0.5)
    if human: g[gDODGE] = 1; g[gGREEDY] = u(w, 0.5, 1); g[gGAP] = u(w, -80, 120); g[gSCARED] = u(w, 100, 300); g[gMISS] = u(w, 0, 0.1)


@njit(cache=True)
def wound(w, side):
    w.g[gAGE] = u(w, 280, 330)
    for s in range(2):
        grow(w, s); h = w.h[s]; h[hhp] = h[hmax]; h[hmana] = h[hmanaMax]; h[hx] = -side_dir(s) * u(w, 200, 700)
    h = w.h[side]
    h[hhp] = h[hmax] * u(w, 0.08, 0.5); h[hflask] = 1.0 if rnd(w.r, 0) < 0.5 else 0.0


@njit(cache=True)
def begin(w, start, side):  # 0 обычный бой, 1 ранен он, 2 ранен соперник, 3 ранены оба, 4 поздний
    if start == 4:
        w.g[gAGE] = u(w, 240, 420)
        for s in range(2): grow(w, s); w.h[s, hhp] = w.h[s, hmax]; w.h[s, hmana] = w.h[s, hmanaMax]
    elif start == 3:
        wound(w, 0)
        for s in range(2): w.h[s, hhp] = w.h[s, hmax] * u(w, 0.3, 0.75); w.h[s, hflask] = 1.0 if rnd(w.r, 0) < 0.5 else 0.0
    elif start: wound(w, side if start == 1 else 1 - side)


@njit(cache=True)
def sloppy(w, side, slips): w.h[side, hslips] = slips; w.h[side, hfear] = u(w, 0.08, 0.28)


@njit(cache=True)
def slowed(w, h, power, until):
    if w.g[gT] < h[hslowTo] and h[hslow] > power: return
    h[hslow] = power; h[hslowTo] = until


@njit(cache=True)
def covered(w, s):
    left = 0.0; x = w.h[s, hx]
    for n in range(int(w.g[gNZ])):
        z = w.z[n]
        if z[zSIDE] != s and abs(x - z[zX]) < z[zRAD]: left = max(left, z[zTO] - w.g[gT])
    return left


@njit(cache=True)
def can_shrapnel(w, s):
    me = w.h[s]; foe = w.h[1 - s]
    return me[hsh] > 0 and me[hcharges] > 0 and me[hmana] >= S_MANA and w.g[gT] - me[hlastZone] > 1.5 and foe[hhp] > 0 and abs(foe[hx] - me[hx]) < 1600 and covered(w, 1 - s) < 2


@njit(cache=True)
def can_ult(w, s):
    me = w.h[s]; foe = w.h[1 - s]
    return me[hult] > 0 and me[hmana] >= ULT_MANA and w.g[gT] >= me[hultReady] and foe[hhp] > 0 and abs(foe[hx] - me[hx]) < 1600


@njit(cache=True)
def harm(w, s, amount, by):  # by: ударил герой, а не крип или башня
    h = w.h[s]; t = w.g[gT]
    if h[hhp] <= 0: return
    h[hhp] -= amount; h[hlost] += amount / h[hmax]; h[hlow] = min(h[hlow], max(0.0, h[hhp]) / h[hmax])
    if by: w.h[1 - s, hdealt] += amount / h[hmax]; h[hhurt] = t
    if h[hhp] <= 0:
        h[hhp] = 0; h[hdeaths] += 1; h[hdead] = t + 12 + t / 20; h[haim] = -1; h[hcast] = 0; h[hflee] = 0
        if by or t - h[hhurt] < 8: w.h[1 - s, hkills] += 1


@njit(cache=True)
def rain(w):
    t = w.g[gT]; hit0 = hit1 = False; c = w.c; top = int(w.g[gTOP])
    for k in range(int(w.g[gNZ]) - 1, -1, -1):
        z = w.z[k]
        if t < z[zFROM]: continue
        nz = int(w.g[gNZ])
        if t >= z[zTO]:
            for n in range(k, nz - 1): w.z[n] = w.z[n + 1]
            w.g[gNZ] = nz - 1; continue
        s = int(z[zSIDE]); foe = w.h[1 - s]
        if not (hit0 if s == 0 else hit1) and foe[hhp] > 0 and abs(foe[hx] - z[zX]) < z[zRAD]:
            if s == 0: hit0 = True
            else: hit1 = True
            harm(w, 1 - s, z[zDPS] * MAGIC * DT, True); slowed(w, foe, z[zSLOW], t + 2)
        for i in range(top):
            if c[HP, i] <= 0 or w.k[0, i] == s or abs(c[X, i] - z[zX]) >= z[zRAD]: continue
            other = False
            for n in range(k + 1, nz):
                o = w.z[n]
                if o[zSIDE] == s and t >= o[zFROM] and abs(c[X, i] - o[zX]) < o[zRAD]: other = True; break
            if other: continue
            c[HP, i] = max(0.0, c[HP, i] - z[zDPS] * DT)
            if c[HP, i] == 0: w.h[s, hlast] += 1


@njit(cache=True)
def spawn(w):
    c = w.c; w.g[gWAVE] += 1
    for s in range(2):
        for k in range(4):
            i = 0
            while i < N and c[HP, i] > 0: i += 1
            if i == N: return
            if i >= w.g[gTOP]: w.g[gTOP] = i + 1
            ranged = k == 3
            w.k[0, i] = s; c[X, i] = (1.0 if s else -1.0) * (2100 + (300 if ranged else k * 40))
            c[MAX, i] = c[HP, i] = 300.0 if ranged else 550.0
            c[DMG, i] = u(w, 18, 24) if ranged else u(w, 15, 21)
            c[SPA, i] = u(w, 0.95, 1.05); c[NEXT, i] = 0; c[RANGE, i] = 500.0 if ranged else 100.0 + k * 40
            w.k[1, i] = -1; c[ANGRY, i] = -1


@njit(cache=True)
def front(w, s):
    d = side_dir(s); best = -np.inf
    for i in range(int(w.g[gTOP])):
        if w.c[HP, i] > 0 and w.k[0, i] == s: best = max(best, w.c[X, i] * d)
    return -700.0 if best == -np.inf else clamp(best, -2000.0, TOWER)


@njit(cache=True)
def creeps(w):
    c = w.c; side = w.k[0]; target = w.k[1]; t = w.g[gT]; top = int(w.g[gTOP])
    x = c[X]; hp = c[HP]; dmg = c[DMG]; spa = c[SPA]; nxt = c[NEXT]; rg = c[RANGE]; angry = c[ANGRY]
    for i in range(top):
        if hp[i] <= 0: continue
        s = side[i]; d = side_dir(s); fo = 1 - s; foe = w.h[fo]
        if angry[i] > t and foe[hhp] > 0 and abs(foe[hx] - x[i]) < 600:
            if abs(foe[hx] - x[i]) <= rg[i]:
                if t >= nxt[i]: nxt[i] = t + spa[i]; harm(w, fo, dmg[i], False)
            else: x[i] += sign(foe[hx] - x[i]) * 325 * DT
            continue
        j = target[i]
        if j < 0 or hp[j] <= 0:
            near = np.inf; seen = 0; j = -1
            for k in range(top):
                if hp[k] > 0 and side[k] != s: near = min(near, abs(x[k] - x[i]))
            if near < 800:
                for k in range(top):
                    if hp[k] > 0 and side[k] != s and abs(x[k] - x[i]) < near + 120:
                        seen += 1
                        if rnd(w.r, 0) * seen < 1: j = k
            target[i] = j
        if j >= 0:
            if abs(x[j] - x[i]) <= rg[i]:
                if t >= nxt[i]: nxt[i] = t + spa[i]; hp[j] = max(0.0, hp[j] - dmg[i] - u(w, -2, 2))
            else: x[i] += d * 325 * DT
        elif foe[hhp] > 0 and abs(foe[hx] - x[i]) < 450:
            if abs(foe[hx] - x[i]) > rg[i]: x[i] += sign(foe[hx] - x[i]) * 325 * DT
            elif t >= nxt[i]: nxt[i] = t + spa[i]; harm(w, fo, dmg[i], False)
        elif x[i] * d < TOWER - rg[i]: x[i] += d * 325 * DT
    for s in range(2):
        if t < w.g[gTW0 + s]: continue
        at = TOWER if s else -TOWER; foe = w.h[1 - s]; inside = foe[hhp] > 0 and abs(foe[hx] - at) < TOWER_RANGE; j = -1
        for i in range(top):
            if hp[i] > 0 and side[i] != s and abs(x[i] - at) < TOWER_RANGE and (j < 0 or abs(x[i] - at) < abs(x[j] - at)): j = i
        if inside and (j < 0 or t - foe[hprovoke] < 2): harm(w, 1 - s, 75.0, False)
        elif j >= 0: hp[j] = max(0.0, hp[j] - 95)
        else: continue
        w.g[gTW0 + s] = t + 1


@njit(cache=True)
def cast(w, me, mode, foe):
    me[hmode] = 1; me[hcast] = mode
    if mode == 4: me[hcastAt] = w.g[gT] + 0.3; me[hcastX] = foe[hx] + foe[hv] * (0.3 + 1)
    else: me[hcastAt] = w.g[gT] + 2


@njit(cache=True)
def shoot(w, s, at, to):
    n = int(w.g[gNS0 + s]); w.s[s, n, 0] = at; w.s[s, n, 1] = to; w.g[gNS0 + s] = n + 1


@njit(cache=True)
def release(w, s):
    t = w.g[gT]; me = w.h[s]; foe = w.h[1 - s]; mode = me[hcast]
    me[hcast] = 0
    if mode == 4:
        if me[hcharges] == S_CHARGES: me[hrefill] = t + S_RESTORE
        me[hcharges] -= 1; me[hmana] -= S_MANA; me[hlastZone] = t; me[hrains] += 1
        z = w.z[int(w.g[gNZ])]; w.g[gNZ] += 1; k = int(me[hsh])
        z[zSIDE] = s; z[zX] = me[hcastX]; z[zRAD] = S_RADIUS[k]; z[zDPS] = S_DPS[k]; z[zSLOW] = S_SLOW[k]; z[zFROM] = t + 1.2; z[zTO] = t + 1.2 + 10
    elif foe[hhp] > 0:
        me[hmana] -= ULT_MANA; me[hultReady] = t + 20; me[hults] += 1
        shoot(w, s, t + abs(foe[hx] - me[hx]) / 2500, -3)


@njit(cache=True)
def strike(w, s):
    me = w.h[s]; foe = w.h[1 - s]; t = w.g[gT]; dist = abs(foe[hx] - me[hx])
    if me[hjump] and t >= me[hjumpReady] and dist > me[hrange] + 50 and dist < me[hjump] and rnd(w.r, 0) < 0.15:
        me[hx] = foe[hx] + sign(me[hx] - foe[hx]) * 90; me[hjumpReady] = t + me[hjumpCool]
    elif t >= me[hstunReady] and dist < me[hstunRange] and rnd(w.r, 0) < 0.15:
        me[hstunReady] = t + me[hstunCool]
        if me[hstun]: foe[hstunTo] = t + me[hstun]; foe[haim] = -1; foe[hcast] = 0
        slowed(w, foe, me[hslowPower], t + me[hstun] + 2.5)
        harm(w, 1 - s, me[hnuke] * (1 + (w.g[gAGE] + t) / 300) * MAGIC, True)


@njit(cache=True)
def hero(w, s):
    me = w.h[s]; foe = w.h[1 - s]; c = w.c; g = w.g; t = g[gT]; was = me[hx]; d = side_dir(s)
    if me[hhp] <= 0:
        if t < me[hdead]: return
        me[hhp] = me[hmax]; me[hmana] = me[hmanaMax]; me[hx] = -d * BASE
    if me[hsniper]:
        me[hmana] = min(me[hmanaMax], me[hmana] + (0.9 + 0.13 * me[hlevel] + (me[hmanaMax] * 0.06 if me[hx] * d <= -BASE + 200 else 0.0)) * DT)
        if me[hcharges] < S_CHARGES and t >= me[hrefill]: me[hcharges] += 1; me[hrefill] = t + S_RESTORE
    if me[hcast]:
        if t >= me[hcastAt]: release(w, s)
    elif me[haim] != -1:
        if t >= me[hfire]:
            aim = int(me[haim]); at_hero = aim == -2
            if (foe[hhp] if at_hero else c[HP, aim]) > 0:
                shoot(w, s, t + abs((foe[hx] if at_hero else c[X, aim]) - me[hx]) / me[hspeed], aim)
                me[hready] = me[hfire] - me[hpoint] + me[hreload]
            me[haim] = -1
    elif t >= me[hstunTo] and me[hmode] != 1 and me[hmode] != 3:
        way = sign(foe[hx] - me[hx]) if me[hmode] == 4 else (1.0 if me[hmode] else -1.0) * d
        me[hx] = clamp(me[hx] + way * me[hmove] * (1 - me[hslow] if t < me[hslowTo] else 1.0) * DT, -BASE, BASE)
    if me[hhunter] and t < me[hhunt] and t >= me[hstunTo] and foe[hhp] > 0: strike(w, s)
    me[hv] = (me[hx] - was) / DT
    if me[hx] * d <= -BASE + 200:
        me[hhp] = min(me[hmax], me[hhp] + me[hmax] * 0.12 * DT)
        if me[hhp] > me[hmax] * 0.85: me[hflee] = 0
    if me[hflask] and me[hhp] < me[hmax] * 0.5 and t - me[hhurt] > 3: me[hflask] = 0; me[hhealTo] = t + 13
    if t - me[hhurt] < 0.1: me[hhealTo] = -1
    me[hhp] = min(me[hmax], me[hhp] + (me[hregen] + (30.0 if t < me[hhealTo] else 0.0)) * DT)
    for k in range(int(g[gNS0 + s]) - 1, -1, -1):
        if t < w.s[s, k, 0]: continue
        to = int(w.s[s, k, 1]); n = int(g[gNS0 + s])
        for j in range(k, n - 1): w.s[s, j, 0] = w.s[s, j + 1, 0]; w.s[s, j, 1] = w.s[s, j + 1, 1]
        g[gNS0 + s] = n - 1
        if to == -3: harm(w, 1 - s, ULT_DAMAGE * MAGIC, True); continue
        head = me[hhs] > 0 and rnd(w.r, 0) < 0.4; power = me[hD] + u(w, -3, 3) + (HS_DAMAGE[int(me[hhs])] if head else 0.0)
        if head and to == -2 and foe[hhp] > 0: foe[hx] -= side_dir(1 - s) * 50; slowed(w, foe, 0.95, t + HS_TIME[int(me[hhs])])
        if to == -2: harm(w, 1 - s, power * foe[harmor], True); continue
        if c[HP, to] <= 0: continue
        c[HP, to] = max(0.0, c[HP, to] - power * 0.9)
        if c[HP, to] == 0: me[hdeny if w.k[0, to] == s else hlast] += 1
    if me[hnuke] and not me[hhunter] and t >= me[hnukeReady] and foe[hhp] > 0 and abs(foe[hx] - me[hx]) < me[hnukeRange] and rnd(w.r, 0) < 0.02:
        me[hnukeReady] = t + me[hnukeCool]; harm(w, 1 - s, me[hnuke] * (1 + (g[gAGE] + t) / 300) * MAGIC, True)


# ---------- что видит герой ----------
@njit(cache=True)
def look(w, s):
    c = w.c; me = w.h[s]; vh = w.vh; foes = own = 0; vh[:] = 0
    for q in range(2):
        k = q * 5; end = k + 5
        for i in range(int(w.g[gTOP])):
            if c[HP, i] <= 0 or (w.k[0, i] == s) != (q == 0): continue
            d = abs(c[X, i] - me[hx])
            if d < 1200:
                if q == 0: own += 1
                else: foes += 1
            if k < end and d <= me[hrange] + 50: vh[k] = c[HP, i]; w.vi[k] = i; k += 1
    return foes, own


@njit(cache=True)
def observe(w, s, foes, own, f):
    c = w.c; me = w.h[s]; foe = w.h[1 - s]; t = w.g[gT]; D = me[hD] * 0.9 - me[hspread]
    rival = 1.0 if foe[hhp] > 0 and abs(foe[hx] - me[hx]) < 1400 else 0.0
    for q in range(C):
        if w.vh[q] <= 0: continue
        i = w.vi[q]; at = me[hpoint] + abs(c[X, i] - me[hx]) / me[hspeed]; hp = c[HP, i] / D
        b = f[q]
        for a in range(6): b[a] = c[HP, i]
        for j in range(int(w.g[gTOP])):
            if w.k[1, j] != i or c[HP, j] <= 0 or c[ANGRY, j] > t or abs(c[X, j] - c[X, i]) > c[RANGE, j]: continue
            wait = max(0.0, c[NEXT, j] - t) - at; spa = c[SPA, j]; dmg = c[DMG, j]
            for a in range(6):
                if LOOK[a] >= wait: b[a] -= dmg * (np.floor((LOOK[a] - wait) / spa) + 1)
        for a in range(6): b[a] = clamp(b[a] / D, -2.0, 12.0) / 4
        f[q, 6] = min(14.0, hp) / 4; f[q, 7] = c[HP, i] / c[MAX, i]; f[q, 8] = 0 if q < 5 else 1; f[q, 9] = at
        f[q, 10] = 1 if hp <= 1 else 0; f[q, 11] = me[hreload] / 2; f[q, 12] = min(5, foes) / 5; f[q, 13] = min(5, own) / 5; f[q, 14] = rival


@njit(cache=True)
def sense(w, s, f):
    c = w.c; me = w.h[s]; foe = w.h[1 - s]; t = w.g[gT]; d = side_dir(s); dist = abs(foe[hx] - me[hx]); seen = foe[hhp] > 0 and dist < 1600
    close = own = foes = 0; reach = 1.0
    for i in range(int(w.g[gTOP])):
        if c[HP, i] <= 0: continue
        q = abs(c[X, i] - me[hx])
        if w.k[0, i] == s:
            if q < 1200: own += 1
            continue
        if q < 500: close += 1
        if q < 1200:
            foes += 1
            if c[HP, i] < me[hD] * 2: reach = min(reach, (q - me[hrange]) / 1000)
    f[0] = me[hhp] / me[hmax]
    f[1] = foe[hhp] / foe[hmax] if seen else 1.0
    f[2] = 1.0 if seen else 0.0
    f[3] = dist / 1000 if seen else 1.6
    f[4] = (me[hrange] - dist) / 1000 if seen else -1.0
    f[5] = (foe[hrange] - dist) / 1000 if seen else -1.0
    f[6] = min(2.0, foe[hhp] / (me[hD] * foe[harmor]) / 10) if seen else 2.0
    f[7] = min(2.0, me[hhp] / (foe[hD] * me[harmor]) / 10) if seen else 2.0
    f[8] = clamp((me[hx] * d - front(w, s)) / 1000, -2.0, 2.0)
    f[9] = clamp((TOWER - me[hx] * d) / 1000, 0.0, 1.5)
    f[10] = clamp((me[hx] * d + TOWER) / 1000, 0.0, 1.5)
    f[11] = min(5, close) / 5; f[12] = min(5, own) / 5; f[13] = min(5, foes) / 5
    f[14] = clamp((me[hready] - t) / me[hreload], 0.0, 1.0)
    f[15] = clamp(reach, -1.0, 1.0)
    f[16] = 1.0 if t - me[hhurt] < 2 else 0.0
    f[17] = 1 - me[hslow] if t < me[hslowTo] else 1.0
    f[18] = clamp((foe[hv] * sign(me[hx] - foe[hx])) / 400, -1.5, 1.5) if seen else 0.0
    f[19] = clamp((foe[hmove] - me[hmove]) / 100, -1.0, 1.0) if seen else 0.0
    f[20] = me[hcharges] / 3 if can_shrapnel(w, s) else 0.0
    f[21] = 1.0 if can_ult(w, s) else 0.0
    f[22] = me[hmana] / me[hmanaMax] if me[hmanaMax] else 0.0
    f[23] = 1.0 if covered(w, s) > 0 else 0.0
    f[24] = covered(w, 1 - s) / 10 if seen else 0.0
    f[25] = min(2.0, (ULT_DAMAGE * MAGIC) / foe[hhp]) / 2 if seen and me[hult] else 0.0
    f[26] = me[hsh] / 4


@njit(cache=True)
def look_both(w, s, x):  # судья видит обоих, сама сеть только первые I чисел
    foe = w.h[1 - s]
    sense(w, s, x[:I]); sense(w, 1 - s, x[I:2 * I])
    x[2 * I] = (w.g[gAGE] + w.g[gT]) / 400; x[2 * I + 1] = 0 if foe[hhp] > 0 else 1; x[2 * I + 2] = 1 if foe[hflee] else 0


# ---------- сети ----------
@njit(cache=True)
def squash(v, one):  # one задаёт точность: float32 в обучении, float64 в сверке
    q = v * v; k = 27 * one; r = (v * (k + q)) / (k + (9 * one) * q)
    return one if v >= 3 else -one if v <= -3 else r


@njit(cache=True)
def layer(w, at, x, n, m, out):  # out[a] = сдвиг + сумма входов на веса; все нейроны сразу
    for a in range(m): out[a] = w[at + n * m + a]
    for k in range(n):
        v = x[k]; o = at + k * m
        for a in range(m): out[a] += w[o + a] * v


@njit(cache=True)
def scores(w, x, h, p):
    one = w.dtype.type(1)
    layer(w, 0, x, I, H, h)
    for a in range(H): h[a] = squash(h[a], one)
    layer(w, (I + 1) * H, h, H, M, p)


@njit(cache=True)
def chances(w, x, h, p):  # вероятности решений; недоступные способности исключены
    scores(w, x, h, p); top = -np.inf; total = 0.0
    for m in range(M):
        if (m < 4 or x[16 + m] > 0) and p[m] > top: top = p[m]
    for m in range(M):
        p[m] = np.exp(p[m] - top) if m < 4 or x[16 + m] > 0 else 0.0
        total += p[m]
    for m in range(M): p[m] /= total


@njit(cache=True)
def desk(m):
    a = VI + H; b = a + M; c = b + C * F; d = c + C * Q
    return Desk(borrow(m[:VI]), borrow(m[VI:VI + H]), borrow(m[a:a + M]), borrow(m[b:b + C * F].reshape(C, F)), borrow(m[c:c + C * Q].reshape(C, Q)),
                borrow(m[d:d + Q]), borrow(m[d + Q:d + Q + Q]), borrow(m[d + 2 * Q:d + 2 * Q + Q]), borrow(m[d + 3 * Q:d + 3 * Q + Q]))


@njit(cache=True)
def pick_creep(w, z, vh):
    one = w.dtype.type(1); n = 0; B = (F + 1) * Q; O = B + (3 * Q + 1) * Q; W = O + Q + 1
    f = z.crowd; h = z.ch; s = z.s; mean = z.mean; top = z.top; common = z.common; mean[:] = 0; top[:] = -one
    for i in range(C):
        if vh[i] <= 0: continue
        n += 1
        s[:] = 0
        for k in range(F):
            v = f[i, k]; o = k * Q
            for a in range(Q): s[a] += w[o + a] * v
        for a in range(Q):
            v = squash(s[a] + w[F * Q + a], one); h[i, a] = v; mean[a] += v
            if v > top[a]: top[a] = v
    if n == 0: return -1
    wait = w[W + 2 * Q]; best = -1; count = w.dtype.type(n)
    for a in range(Q): mean[a] /= count; wait += w[W + a] * mean[a] + w[W + Q + a] * top[a]
    for b in range(Q): common[b] = w[B + 3 * Q * Q + b]
    for a in range(Q):
        p = B + (Q + a) * Q; q = B + (2 * Q + a) * Q; v = mean[a]; u_ = top[a]
        for b in range(Q): common[b] += w[p + b] * v + w[q + b] * u_
    for i in range(C):
        if vh[i] <= 0: continue
        for b in range(Q): s[b] = common[b]
        for a in range(Q):
            v = h[i, a]; p = B + a * Q
            for b in range(Q): s[b] += w[p + b] * v
        score = w[O + Q]
        for b in range(Q): score += w[O + b] * squash(s[b], one)
        if score > wait: wait = score; best = i
    return best


# ---------- соперник на правилах ----------
@njit(cache=True)
def predict(w, i, ahead):
    c = w.c; t = w.g[gT]; hp = c[HP, i]
    for j in range(int(w.g[gTOP])):
        if w.k[1, j] != i or c[HP, j] <= 0 or c[ANGRY, j] > t or abs(c[X, j] - c[X, i]) > c[RANGE, j]: continue
        wait = max(0.0, c[NEXT, j] - t)
        if ahead >= wait: hp -= c[DMG, j] * (np.floor((ahead - wait) / c[SPA, j]) + 1)
    return hp


@njit(cache=True)
def rule_creep(w, s):
    if rnd(w.r, 0) < w.g[gMISS]: return -1
    c = w.c; me = w.h[s]; D = me[hD] * 0.9 - me[hspread]; best = deny = -1; soon = False; bh = dh = 0.0
    for q in range(C):
        if w.vh[q] <= 0: continue
        i = w.vi[q]; at = me[hpoint] + abs(c[X, i] - me[hx]) / me[hspeed]; now = predict(w, i, at)
        if now <= 0: continue
        if q >= 5:
            if now <= D:
                if best < 0 or now < bh: best = q; bh = now
            elif predict(w, i, at + me[hreload]) <= D: soon = True
        elif now <= D and c[HP, i] < c[MAX, i] / 2 and (deny < 0 or now < dh): deny = q; dh = now
    return best if best >= 0 else -1 if soon else deny


@njit(cache=True)
def rule_mode(w, s):
    me = w.h[s]; foe = w.h[1 - s]; g = w.g; t = g[gT]; d = side_dir(s); gap = abs(foe[hx] - me[hx])
    if me[hsniper]:
        if can_ult(w, s) and gap > 550 and ULT_DAMAGE * MAGIC >= foe[hhp] and not (gap <= me[hrange] and me[hD] * foe[harmor] * 2 >= foe[hhp]): return 5
        if can_shrapnel(w, s) and (foe[hhp] < foe[hmax] * 0.5 or (me[hmode] == 3 and me[hmana] > me[hmanaMax] * 0.6)): return 4
    x = me[hx] * d; dist = gap if foe[hhp] > 0 else 9999.0
    if g[gDODGE] and covered(w, s) > 0 and (t >= me[hhunt] or me[hhp] < me[hmax] * 0.5): me[hhunt] = -1; return 0
    if me[hhunter] and foe[hhp] > 0:
        tower = TOWER - foe[hx] * d < me[hbrave]; ready = t >= me[hstunReady] and (not me[hjump] or t >= me[hjumpReady])
        reach = (me[hjump] if me[hjump] else 450.0) + me[hrange]; weak = foe[hhp] < foe[hmax] * 0.5
        if t >= me[hhunt] and not tower and me[hhp] > me[hmax] * me[hnerve] and ((ready and dist < reach) or (weak and dist < 1300)) and rnd(w.r, 0) < 0.25: me[hhunt] = t + 7
        if tower or me[hhp] < me[hmax] * 0.25: me[hhunt] = -1
        if t < me[hhunt]: return 3
    if me[hhuman] and foe[hhp] > 0:
        near = dist <= me[hrange]; hit = foe[hD] * me[harmor]
        threat = hit * 2 + (ULT_DAMAGE * MAGIC if foe[hult] and t >= foe[hultReady] and foe[hmana] >= ULT_MANA else 0.0)
        if me[hhp] < threat and dist < foe[hrange] + 300: return 0
        if near and (foe[hcast] or foe[haim] != -1 or me[hhp] / me[hmax] > foe[hhp] / foe[hmax] + 0.15): return 3
    if TOWER - x < 900 - g[gGREEDY] * 150: return 0
    if dist < g[gSCARED] and me[hhp] / me[hmax] < foe[hhp] / foe[hmax] + 0.2: return 0
    if dist <= me[hrange] and t >= me[hready] and rnd(w.r, 0) < g[gGREEDY]: return 3
    want = front(w, s) - max(100.0, me[hrange] - 50 + g[gGAP])
    return 2 if x < want - 80 else 0 if x > want + 80 else 1


# ---------- решения ----------
@njit(cache=True)
def life(h):
    x = max(0.0, h[hhp]) / h[hmax]; y = (1 - x) * (1 - x)
    return (x + 1 - y * y) / 2


@njit(cache=True)
def worth(me, foe):  # очки: крип, свой крип, убийство, смерть, здоровье по формуле OpenAI
    return 0.4 * (me[hlast] - foe[hlast]) + 0.15 * (me[hdeny] - foe[hdeny]) + 4 * me[hkills] - 2 * me[hdeaths] + 2 * (life(me) - life(foe))


@njit(cache=True)
def think(w, s, kind, net, tr, buf):
    if kind == RULES: return rule_mode(w, s)
    f = buf.x; h = buf.h; p = buf.p
    if kind == NET:
        sense(w, s, f); scores(net, f, h, p); best = 0; top = -np.inf
        for m in range(M):
            if (m < 4 or f[16 + m] > 0) and p[m] > top: top = p[m]; best = m
        return best
    n = tr.n[s]; x = tr.x[s, n]
    look_both(w, s, x); chances(net, x, h, p)
    q = rnd(w.r, 1); m = 0
    while m < M - 1:
        q -= p[m]
        if q <= 0: break
        m += 1
    while p[m] == 0: m -= 1
    tr.a[s, n] = m; tr.p[s, n] = p[m]; tr.t[s, n] = w.g[gT]; tr.r[s, n] = worth(w.h[s], w.h[1 - s]); tr.n[s] = n + 1
    return m


@njit(cache=True)
def act(w, s, kind, net, creep, tr, buf):
    me = w.h[s]; foe = w.h[1 - s]; t = w.g[gT]; d = side_dir(s); c = w.c
    if me[hhp] <= 0 or me[haim] != -1 or me[hcast] or t < me[hstunTo]: return
    if me[hslips] and t >= me[hslipTo] and rnd(w.r, 0) < me[hslips] * THINK * DT: me[hslipTo] = t + u(w, 2, 5); me[hslip] = 1.0 if rnd(w.r, 0) < 0.5 else 2.0
    slip = t < me[hslipTo]
    if me[hhp] < me[hmax] * me[hfear] and t >= me[hhunt] and not slip: me[hflee] = 1
    if me[hflee]:
        me[hmode] = 0
        if can_shrapnel(w, s) and abs(foe[hx] - me[hx]) < 900 and t - me[hhurt] < 3: cast(w, me, 4, foe)
        return
    if me[hx] * d < -2300: me[hmode] = 2; return
    mode = think(w, s, kind, net, tr, buf)
    if slip and mode < me[hslip]: mode = int(me[hslip])
    me[hmode] = mode
    if mode >= 4: cast(w, me, mode, foe); return
    ready = t >= me[hready]; near = foe[hhp] > 0 and abs(foe[hx] - me[hx]) <= me[hrange]
    if mode == 3:
        if ready and near:
            me[haim] = -2; me[hfire] = t + me[hpoint] + u(w, 0, 0.1); me[hprovoke] = t
            for i in range(int(w.g[gTOP])):
                if c[HP, i] > 0 and w.k[0, i] != s and abs(c[X, i] - me[hx]) < 500: c[ANGRY, i] = t + 2.3
        else: me[hmode] = 1 if near else 4 if me[hhunter] else 2
        return
    if mode != 0 and ready:
        foes, own = look(w, s)
        if foes + own == 0: return
        if kind == RULES: q = rule_creep(w, s)
        else: observe(w, s, foes, own, buf.crowd); q = pick_creep(creep, buf, w.vh)
        if q >= 5 or (q >= 0 and w.vh[q] < c[MAX, w.vi[q]] / 2): me[haim] = w.vi[q]; me[hfire] = t + me[hpoint] + u(w, 0, 0.1)


@njit(cache=True)
def play(w, kind0, net0, kind1, net1, creep, tr):
    g = w.g; tick = 0; mem = np.zeros(DESK, creep.dtype); buf = desk(mem)
    net0 = borrow(net0); net1 = borrow(net1); creep = borrow(creep)
    while g[gT] < GAME:
        if g[gT] >= g[gWAVE] * 30: spawn(w)
        if tick % 150 == 0: grow(w, 0); grow(w, 1)
        if tick % THINK == 0: act(w, 0, kind0, net0, creep, tr, buf); act(w, 1, kind1, net1, creep, tr, buf)
        g[gT] += DT
        creeps(w); rain(w); hero(w, 0); hero(w, 1)
        tick += 1
    mem[0] = 0  # черновик нужен до конца боя, иначе Numba освободит его раньше


@njit(cache=True)
def beats(w, s):
    a = w.h[s]; b = w.h[1 - s]; d = a[hkills] - b[hkills]
    if d: return d > 0
    def_a = a[hlast] + 0.35 * a[hdeny] - 0.5 * b[hlast] + 10 * (a[hkills] - a[hdeaths]) + 4 * (a[hdealt] - a[hlost])
    def_b = b[hlast] + 0.35 * b[hdeny] - 0.5 * a[hlast] + 10 * (b[hkills] - b[hdeaths]) + 4 * (b[hdealt] - b[hlost])
    return def_a > def_b


@njit(cache=True)
def no_trace(): return Trace(np.zeros((2, 0, VI), np.float32), np.zeros((2, 0), np.uint8), np.zeros((2, 0), np.float32), np.zeros((2, 0)), np.zeros((2, 0)), np.zeros(2, np.int64))
