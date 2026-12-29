# Мид 1 на 1 по настоящим правилам: бой кончается, когда упала башня или кто-то умер второй раз. За 10 минут никто не победил: ничья.
# То же, что train/mid_fast.py, но не на линии, а на карте: можно обходить, прятаться за деревьями и обрывом, ходить за руной ногами. Местность в mid_map.py.
# Веса лежат в другом порядке (сначала вход, потом нейрон), так процессор считает все нейроны слоя сразу. Перевод: to_fast, to_js.
import mid_cache
from collections import namedtuple
import numpy as np
from numba import njit
from numba.core import cgutils
from numba.core.imputils import impl_ret_untracked
from numba.extending import intrinsic
from numba.np.arrayobj import make_array
from mid_map import CELL, FAR, NX, NY, RUNES, TALL, TURN_X, TURN_Y, WALL, WAY, X0, Y0

DT = 1 / 15; THINK = 3; N = 32; GAME = 600.0                  # GAME: на этой минуте матча ничья
TOWER = 1460.0; TOWER_RANGE = 700.0; BASE = 7000.0
# Башня первого уровня: 1800 здоровья, 12 брони, восстанавливает до 60 здоровья в минуту. Доли урона по зданиям (герой, ближний крип, дальний) взяты с форума, в игре не проверены.
TOWER_HP = 1800.0; TOWER_REGEN = 60 / 60; TOWER_ARMOR = 1 - 0.06 * 12 / (1 + 0.06 * 12); BY_HERO, BY_MELEE, BY_RANGED, BY_SIEGE = 0.5, 0.7, 0.35, 2.5
# Очки. Всё, что получил один, теряет другой. Два пути к победе равны: 2 смерти 2+2+10, башня 4+10.
WIN, DEATH, TOWER_PAY, LAST, DENY, HEALTH, FAST, LEVEL = 10.0, 2.0, 4.0, 0.1, 0.04, 1.0, 0.0, 0.0  # FAST: сколько добавить за мгновенную победу, к 10-й минуте тает до нуля; LEVEL: за каждый уровень, на который обогнал врага
PAY = np.array([LAST, DENY, DEATH, TOWER_PAY, HEALTH, WIN, FAST, LEVEL])   # обычные очки; при отборе у каждой копии бота свои
HEALED = 0.85                             # с таким здоровьем возвращается с лечения
# Рост героя. Снято с видео матчей 1 на 1 (карта 1x1 Random Cup): 2-й уровень на 1-й минуте, 4-й на 2-й, 6-й на 4-й, 10-й на 7-й.
# Та карта может давать больше обычной, поэтому в каждом бою опыт и золото умножаются на случайное число от SLOW до 1.
XP_AT = np.array([0, 240, 640, 1160, 1760, 2440, 3200, 4000, 4900, 5900, 7000, 8200.0]); SLOW = 0.55
XP = np.array([112, 136, 119.0]); GOLD = np.array([40, 48, 66.0]); XP_RANGE = 1500.0   # крип: ближний, дальний, катапульта
START_GOLD, PASSIVE, KILL_GOLD, SALVE, COURIER = 600.0, 3.0, 200.0, 100.0, 60.0     # золото: в начале, в секунду, за убийство; цена лечения и через сколько его привезут
FIRST_WAVE = 16.0                         # первые крипы сходятся у реки около 0:22
UPHILL = 0.25                             # река ниже берегов: вверх четверть выстрелов мимо и не видно, кто там стоит
# Вещи по списку S.Items из bots/settings.lua, цены и свойства из данных игры (OpenDota dotaconstants): ветки, Wraith Band, ботинки, Magic Wand,
# Power Treads, Dragon Lance, Maelstrom (молния посчитана как +20 урона). ITEM_AT: сколько золота нужно заработать всего, вместе с начальными 600.
ITEM_AT = np.array([0, 805, 1305, 1655, 2555, 4555, 7505.0])
ITEM = np.array([[2, 7, 7, 8, 18, 33, 33], [2, 4, 4, 5, 5, 15, 15], [2, 4, 4, 5, 5, 5, 5], [0, 10, 10, 10, 35, 35, 60], [0, 1.75, 1.75, 1.75, 1.75, 1.75, 1.75],
                 [0, 0, 0, 0, 0, 0, 45], [0, 0, 45, 45, 45, 45, 45], [0, 0, 0, 0, 0, 130, 130]]); iAGI, iSTR, iINT, iAS, iARMOR, iDMG, iMOVE, iRANGE = range(8)
# Ночь каждые пять минут, с 5:00. Ночью Sniper видит на 1400, остальные на 800. Руны: в 2:00 и 4:00 водные на обоих местах, с 6:00 каждые две минуты одна сильная на случайном.
NIGHT, EYES, EYES_SNIPER = 300.0, 800.0, 1400.0
WATER, REACH, WATER_HP, WATER_MANA, HASTE, HASTE_TIME, DOUBLE, DOUBLE_TIME, REGEN, REGEN_TIME = 4.0, 150.0, 40.0, 80.0, 550.0, 22.0, 0.8, 45.0, 0.06, 30.0
SPELL_MANA, JUMP_MANA = 90.0, 60.0        # заклинания других героев
# входы, нейроны, решения: 0 назад, 1 стоять, 2 вперёд, 3 бить героя, 4 шрапнель (у других героев оглушение или удар магией), 5 ульта (у других прыжок),
# 6 бить башню, 7 уйти лечиться, 8 идти к руне, 9 влево поперёк линии, 10 вправо. FREE: какой вход говорит, что решение доступно, -1 всегда
# Назад и вперёд идёт по дорогам: до своей базы и до чужой, в обход обрывов и леса
I, H, M = 63, 64, 11; FREE = np.array([-1, -1, -1, -1, 20, 21, 22, 23, 47, -1, -1])
DUEL = (I + 1) * H + (H + 1) * M
F, Q, C = 15, 12, 10                      # сеть добивания: признаки крипа, нейроны, крипы
CREEP = (F + 1) * Q + (3 * Q + 1) * Q + (Q + 1) + (2 * Q + 1)
VI, VH = 2 * I + 3, 64                    # судья: входы и нейроны
JEND = DUEL + (VI + 1) * VH + VH + 1       # где кончается судья
ALL = JEND + CREEP                        # всё, что учится: решения, судья, добивание
POLICY = DUEL + CREEP                     # то, что играет: решения и добивание
CAP = 3001                                # решений одной стороны за бой не больше
CAPC, KEEP = 800, 0.5                     # выборов крипа записываем не больше CAPC, каждый с такой вероятностью
RULES, NET, PUPIL = 0, 1, 2               # кто играет: правила, сеть, ученик (пробует и записывает)

LOOK = np.array([0, 0.3, 0.7, 1.2, 2.0, 3.5])
S_RADIUS = np.array([0, 400, 425, 450, 475.0]); S_DPS = np.array([0, 30, 45, 60, 75.0]); S_SLOW = np.array([0, 0.10, 0.15, 0.20, 0.25])
HS_DAMAGE = np.array([0, 20, 50, 80, 110.0]); HS_TIME = np.array([0, 0.2, 0.3, 0.4, 0.5]); AIM_RANGE = np.array([0, 160, 240, 320, 400.0])
MAGIC = 0.75; ULT_DAMAGE = 300.0; ULT_MANA = 175.0; S_MANA = 75.0; S_CHARGES = 3.0; S_RESTORE = 35.0
BUILDS = ['hshthuhttt', 'shshsushht', 'hsstsushhh']
SKILLS = np.array([[[b[:n].count(c) for c in 'shut'] for n in range(13)] for b in BUILDS], dtype=np.float64)

# Крипы: числа
X, HP, MAX, DMG, SPA, NEXT, RANGE, ANGRY, Y = range(9); ROWS, ZONE = 9, 8
# Герой
HERO = '''hx hbase hhp hmax hD0 hD hspread hreload hpoint hspeed hrange hmove hregen harmor hready hfire haim hmode hflee hdead hhurt hprovoke
hnuke hnukeRange hnukeCool hnukeReady hsniper hlevel hmana hmanaMax hcharges hrefill hultReady hcast hcastAt hcastX hlastZone hbuild hsh hhs hult hreach
hv hslow hslowTo hstunTo hhunt hjumpReady hstunReady hslips hslipTo hslip hfear hflask hhealTo hrains hults hlow hlast hdeny hkills hdeaths hdealt hlost
hhunter hhuman hjump hjumpCool hstun hstunRange hstunCool hslowPower hnerve hbrave hheals hxp hworth hwalk hrate hbuy hsee
hbrain hsawT hsawX hsawHP hsawLevel hsawSpell hhaste hdouble hregenTo hrunes hitem hy hvy hsawY hcastY hside'''.split()
for _i, _n in enumerate(HERO): globals()[_n] = _i
NF = len(HERO)
# Общее
gT, gAGE, gWAVE, gTOP, gTW0, gTW1, gNZ, gNS0, gNS1, gDODGE, gGREEDY, gGAP, gSCARED, gMISS, gHP0, gHP1, gWIN, gHOW, gRATE, gFIRST = range(20); gPAY = 20; gRUNE, gSPAWNED = 28, 30  # руны: что лежит на верхнем и нижнем месте (0 ничего, 1 лечение, 2 скорость, 3 урон, 4 водная), сколько раз появлялись
# с gPAY лежат очки, в порядке PAY  # gWIN: 0 идёт, 1 или 2 победила сторона 0 или 1; gHOW: 1 башня, 2 смерти
zSIDE, zX, zRAD, zDPS, zSLOW, zFROM, zTO, zY = range(8)

# c крипы, k сторона и цель крипов, h герои, z шрапнели, s пули, g общее, r случайность (0 бой, 1 решения), vh/vi какие крипы видны
World = namedtuple('World', 'c k h z s g r vh vi')
# Запись решений ученика: входы, решение, его вероятность, время, очки, сколько записано.
# То же для выбора крипа: признаки крипов, какие видны, кого выбрал (C значит ждать), вероятность, номер решения, сколько записано
Trace = namedtuple('Trace', 'x a p t r n cx cv ca cp ci cn')
# Черновик для сетей: вход, нейроны и ответ большой сети, потом то же для сети добивания
Desk = namedtuple('Desk', 'x h p crowd ch s mean top common odds')
DESK = VI + H + M + C * F + C * Q + 4 * Q + C + 1


def _perm(parts):
    out, at = [], 0
    for inputs, cells in parts:  # в js: у каждого нейрона его входы и сдвиг подряд
        t = np.arange(at, at + (inputs + 1) * cells).reshape(cells, inputs + 1).T
        out.append(t.ravel()); at += (inputs + 1) * cells
    return np.concatenate(out)


DUEL_PERM = _perm([(I, H), (H, M)])
CREEP_PERM = _perm([(F, Q), (3 * Q, Q), (Q, 1), (2 * Q, 1)])
POLICY_PERM = np.concatenate([DUEL_PERM + CREEP, CREEP_PERM])  # в файле сначала добивание, потом решения
FULL_PERM = np.concatenate([_perm([(I, H), (H, M), (VI, VH), (VH, 1)]), CREEP_PERM + JEND])


def to_fast(w, perm): return np.asarray(w, dtype=np.float64)[..., perm]


def to_js(w, perm):
    out = np.empty(w.shape, np.float64); out[..., perm] = w
    return out


MEM = ROWS * N + 2 * NF + 16 * ZONE + 2 * 16 * 2 + 31 + C      # сколько чисел занимает бой: дробных и целых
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
    mem[:] = 0; ints[:] = 0; a = ROWS * N; b = a + 2 * NF; c = b + 16 * ZONE; d = c + 2 * 16 * 2; e = d + 31
    return World(borrow(mem[:ROWS * N].reshape(ROWS, N)), borrow(ints[:2 * N].reshape(2, N)), borrow(mem[a:a + 2 * NF].reshape(2, NF)), borrow(mem[b:b + 16 * ZONE].reshape(16, ZONE)), borrow(mem[c:c + 2 * 16 * 2].reshape(2, 16, 2)),
                 borrow(mem[d:d + 31]), borrow(ints[2 * N:2 * N + 2]), borrow(mem[e:e + C]), borrow(ints[2 * N + 2:2 * N + 2 + C]))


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


# ---------- местность ----------
@njit(cache=True)
def dist(ax, ay, bx, by): return np.sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by))


@njit(cache=True)
def blocked(x, y):  # за краем карты только дорога к базе
    if x < X0 or x >= X0 + CELL * NX: return abs(y) > 200
    if y < Y0 or y >= Y0 + CELL * NY: return True
    return WALL[int((x - X0) / CELL), int((y - Y0) / CELL)] > 0


@njit(cache=True)
def high(x, y):
    if x < X0 or x >= X0 + CELL * NX or y < Y0 or y >= Y0 + CELL * NY: return True
    return TALL[int((x - X0) / CELL), int((y - Y0) / CELL)] > 0


@njit(cache=True)
def clear(ax, ay, bx, by):  # видно ли место b из места a: снизу не видно, что наверху, а деревья и берег закрывают обзор
    up = high(ax, ay)
    if high(bx, by) and not up: return False
    n = int(dist(ax, ay, bx, by) / CELL) + 1
    for k in range(1, n):
        x = ax + (bx - ax) * k / n; y = ay + (by - ay) * k / n
        if x < X0 or x >= X0 + CELL * NX or y < Y0 or y >= Y0 + CELL * NY: continue
        i = int((x - X0) / CELL); j = int((y - Y0) / CELL)
        if WALL[i, j] == 2 or (TALL[i, j] and not up): return False
    return True


@njit(cache=True)
def shift(h, vx, vy, far):  # шаг героя; упёрся в препятствие: идёт вдоль него, пока оно не кончится, в ту же сторону
    x = clamp(h[hx] + vx * far, -BASE, BASE); y = h[hy] + vy * far
    if not blocked(x, y): h[hx] = x; h[hy] = y; h[hside] = 0; return
    first = h[hside] if h[hside] else 1.0
    for way in (first, -first):
        for a in (0.4, 0.8, 1.2, 1.57):
            c = np.cos(a); s = np.sin(a) * way; x = clamp(h[hx] + (vx * c - vy * s) * far, -BASE, BASE); y = h[hy] + (vx * s + vy * c) * far
            if not blocked(x, y): h[hx] = x; h[hy] = y; h[hside] = way; return


@njit(cache=True)
def road(h, k, far):  # шаг по дороге k: 0 на базу Света, 1 на базу Тьмы, 2 к верхней руне, 3 к нижней
    x = h[hx]; y = h[hy]
    if x < X0 or x >= X0 + CELL * NX: shift(h, 1.0 if k == 1 or (k > 1 and x < 0) else -1.0, 0.0, far); return
    if k > 1 and dist(x, y, RUNES[k - 2, 0], RUNES[k - 2, 1]) < 100: return
    a = WAY[k, int((x - X0) / CELL), int((y - Y0) / CELL)]; shift(h, TURN_X[a], TURN_Y[a], far)


@njit(cache=True)
def rune_far(w, s, k):  # сколько идти до места руны k
    x = w.h[s, hx]; y = w.h[s, hy]; at = clamp(x, X0, X0 + CELL * NX - 1)
    return FAR[2 + k, int((at - X0) / CELL), int((clamp(y, Y0, Y0 + CELL * NY - 1) - Y0) / CELL)] + abs(x - at)


@njit(cache=True)
def near_rune(w, s):  # ближняя из лежащих рун или -1
    a = w.g[gRUNE] > 0; b = w.g[gRUNE + 1] > 0
    if a and b: return 0 if rune_far(w, s, 0) <= rune_far(w, s, 1) else 1
    return 0 if a else 1 if b else -1


@njit(cache=True)
def room_to(h, vx, vy):  # сколько места в эту сторону, до 600
    for k in range(1, 10):
        if blocked(h[hx] + vx * 64 * k, h[hy] + vy * 64 * k): return (k - 1) * 64.0
    return 600.0


@njit(cache=True)
def gap_to(w, s): return dist(w.h[0, hx], w.h[0, hy], w.h[1, hx], w.h[1, hy])


# ---------- сам бой ----------
@njit(cache=True)
def grow(w, s):
    h = w.h[s]; was = h[hmax]; full = h[hmanaMax]; h[hlevel] = np.searchsorted(XP_AT, h[hxp], side='right'); lvl = h[hlevel] - 1
    if h[hsniper]:
        k = max(0, np.searchsorted(ITEM_AT, h[hworth], side='right') - 1); h[hitem] = k
        agi = 27 + 3.2 * lvl + ITEM[iAGI, k]; force = 19 + 2 * lvl + ITEM[iSTR, k]; wit = 15 + 2.6 * lvl + ITEM[iINT, k]; armor = agi / 6 + ITEM[iARMOR, k]
        h[hmax] = (120 + 22 * force) * (0.97 + 0.06 * (h[hbase] - 560) / 200); h[hregen] = 0.25 + 0.1 * force; h[hmanaMax] = 75 + 12 * wit
        h[hreload] = 170 / (100 + agi + ITEM[iAS, k]); h[hmove] = 285 + ITEM[iMOVE, k]
        h[hD] = 16 + agi + ITEM[iDMG, k] + (h[hD0] - 48) * 0.5; h[harmor] = 1 - 0.06 * armor / (1 + 0.06 * armor)
        learned = SKILLS[int(h[hbuild]), int(h[hlevel])]; h[hsh] = learned[0]; h[hhs] = learned[1]; h[hult] = learned[2]; h[hrange] = h[hreach] + AIM_RANGE[int(learned[3])] + ITEM[iRANGE, k]
    else:  # другие герои: сила от уровня и золота
        rich = max(0.0, h[hworth] - START_GOLD) / 1000; k = 1 + 0.12 * lvl + 0.08 * rich
        h[hmax] = h[hbase] * k; h[hD] = h[hD0] * k; h[hreload] = h[hrate] / (1 + 0.08 * rich); h[hmove] = h[hwalk] + (45 if rich > 0.7 else 0); h[hmanaMax] = 300 + 35 * lvl
    if h[hhp] > 0: h[hhp] = min(h[hmax], h[hhp] + h[hmax] - was)
    h[hmana] += h[hmanaMax] - full


@njit(cache=True)
def make_hero(w, s, sniper, hunter, human, build):
    h = w.h[s]; h[:] = 0; r = w.r
    h[hx] = 900.0 if s else -900.0
    h[hbase] = u(w, 560, 760); h[hD0] = u(w, 42, 54) if sniper else u(w, 48, 66); h[hspread] = 3
    h[hreload] = h[hrate] = u(w, 1.25, 1.45) if sniper else u(w, 1.2, 1.7)
    h[hpoint] = 0.17 if sniper else u(w, 0.2, 0.45)
    h[hspeed] = 3000.0 if sniper else u(w, 900, 1800)
    if sniper: h[hrange] = u(w, 550, 750)
    else: h[hrange] = 150.0 if rnd(r, 0) < 0.35 else u(w, 400, 700)
    h[hmove] = h[hwalk] = u(w, 285, 330); h[hworth] = START_GOLD; h[hregen] = u(w, 2, 5); h[harmor] = u(w, 0.7, 0.85)
    h[hfire] = -1; h[haim] = -1; h[hmode] = 1; h[hhurt] = -9; h[hprovoke] = -9
    if not sniper: h[hnuke] = 0.0 if rnd(r, 0) < 0.2 else u(w, 70, 190)
    h[hnukeRange] = u(w, 500, 900); h[hnukeCool] = u(w, 7, 16); h[hnukeReady] = u(w, 5, 60)
    h[hsniper] = 1.0 if sniper else 0.0; h[hcharges] = S_CHARGES; h[hlastZone] = -9
    if build >= 0: h[hbuild] = build
    else: h[hbuild] = 2.0 if rnd(r, 0) < 0.6 else np.floor(rnd(r, 0) * 3)
    h[hreach] = u(w, 550, 580)
    h[hslowTo] = -1; h[hstunTo] = -1; h[hhunt] = -1; h[hjumpReady] = u(w, 30, 70)
    h[hslipTo] = -1; h[hslip] = 1; h[hfear] = 0.28; h[hflask] = 2; h[hbuy] = -1; h[hsee] = 1; h[hsawT] = -99; h[hsawX] = -h[hx]; h[hsawHP] = 1; h[hsawLevel] = 1; h[hsawSpell] = -99; h[hhaste] = -1; h[hdouble] = -1; h[hregenTo] = -1; h[hhealTo] = -1; h[hlow] = 1
    if hunter and not sniper:
        h[hhunter] = 1; h[hbase] = u(w, 640, 860); h[hD0] = u(w, 54, 72)
        h[hrange] = 150.0 if rnd(r, 0) < 0.8 else u(w, 300, 500)
        h[hmove] = h[hwalk] = u(w, 295, 340); h[harmor] = u(w, 0.62, 0.78)
        h[hjump] = u(w, 600, 1200) if rnd(r, 0) < 0.7 else 0.0
        h[hjumpCool] = u(w, 8, 16)
        h[hstun] = u(w, 1, 2.2) if rnd(r, 0) < 0.75 else 0.0
        h[hstunRange] = u(w, 250, 650); h[hstunCool] = u(w, 8, 15)
        h[hjumpReady] = u(w, 15, 45); h[hnuke] = u(w, 110, 230); h[hreload] = h[hrate] = u(w, 1.0, 1.4)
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
    g[gHP0] = g[gHP1] = TOWER_HP; g[gRATE] = u(w, SLOW, 1); g[gFIRST] = FIRST_WAVE; g[gPAY:gPAY + 8] = PAY
    hunter = (not mirror) and rnd(r, 0) < 0.6
    human = (not mirror) and rnd(r, 0) < 0.5
    make_hero(w, 0, True, hunter, human, build); make_hero(w, 1, mirror, hunter, human, build)
    g[gDODGE] = 1.0 if rnd(r, 0) < 0.85 else 0.0
    g[gGREEDY] = rnd(r, 0); g[gGAP] = u(w, -150, 250); g[gSCARED] = u(w, 0, 350); g[gMISS] = u(w, 0, 0.5)
    if human: g[gDODGE] = 1; g[gGREEDY] = u(w, 0.5, 1); g[gGAP] = u(w, -80, 120); g[gSCARED] = u(w, 100, 300); g[gMISS] = u(w, 0, 0.1)


@njit(cache=True)
def skip(w, lo, hi):  # начать не с нулевой минуты: у обоих уже есть уровни и золото, но не поровну
    T = w.g[gAGE] = u(w, lo, hi); w.g[gFIRST] = 0; w.g[gSPAWNED] = np.floor(T / 120)
    for s in range(2):
        h = w.h[s]; h[hxp] = max(0.0, T - 45) * 472 / 30 * w.g[gRATE] * u(w, 0.8, 1.05); h[hworth] = START_GOLD + T * u(w, 5, 9) * w.g[gRATE]
        grow(w, s); h[hhp] = h[hmax]; h[hmana] = h[hmanaMax]; h[hflask] = np.floor(rnd(w.r, 0) * 3)


@njit(cache=True)
def wound(w, side):
    skip(w, 200, 330)
    for s in range(2):
        grow(w, s); h = w.h[s]; h[hhp] = h[hmax]; h[hmana] = h[hmanaMax]; h[hx] = -side_dir(s) * u(w, 200, 700)
    h = w.h[side]
    h[hhp] = h[hmax] * u(w, 0.08, 0.5); h[hflask] = 1.0 if rnd(w.r, 0) < 0.5 else 0.0


@njit(cache=True)
def midway(w):  # счёт середины матча: башни побиты, кто-то уже умирал
    for s in range(2):
        if rnd(w.r, 0) < 0.6: w.g[gHP0 + s] = TOWER_HP * u(w, 0.1, 1)
        if rnd(w.r, 0) < 0.35: w.h[s, hdeaths] = 1; w.h[1 - s, hkills] = 1


@njit(cache=True)
def begin(w, start, side):  # 0 настоящий матч с нулевой минуты, 1 ранен он, 2 ранен соперник, 3 ранены оба, 4 поздний, 5 середина матча
    if start == 0: return
    if start >= 4:
        if start == 4: skip(w, 240, 420)
        else: skip(w, 45, 480)
    elif start == 3:
        wound(w, 0)
        for s in range(2): w.h[s, hhp] = w.h[s, hmax] * u(w, 0.3, 0.75); w.h[s, hflask] = 1.0 if rnd(w.r, 0) < 0.5 else 0.0
    else: wound(w, side if start == 1 else 1 - side)
    midway(w)
    for s in range(2):  # в половине таких боёв герой уже не на линии, а где-то рядом: иначе бот долго не узнает, что там бывает
        if rnd(w.r, 0) < 0.5:
            for _ in range(30):
                x = -side_dir(s) * u(w, -900, 1500); y = u(w, -1700, 1700)
                if not blocked(x, y): w.h[s, hx] = x; w.h[s, hy] = y; break


@njit(cache=True)
def sloppy(w, side, slips): w.h[side, hslips] = slips; w.h[side, hfear] = u(w, 0.08, 0.28)


@njit(cache=True)
def slowed(w, h, power, until):
    if w.g[gT] < h[hslowTo] and h[hslow] > power: return
    h[hslow] = power; h[hslowTo] = until


@njit(cache=True)
def covered(w, s):
    left = 0.0; x = w.h[s, hx]; y = w.h[s, hy]
    for n in range(int(w.g[gNZ])):
        z = w.z[n]
        if z[zSIDE] != s and dist(x, y, z[zX], z[zY]) < z[zRAD]: left = max(left, z[zTO] - w.g[gT])
    return left


@njit(cache=True)
def can_shrapnel(w, s):
    me = w.h[s]; foe = w.h[1 - s]
    return me[hsh] > 0 and me[hcharges] > 0 and me[hmana] >= S_MANA and w.g[gT] - me[hlastZone] > 1.5 and me[hsee] > 0 and foe[hhp] > 0 and gap_to(w, s) < 1600 and covered(w, 1 - s) < 2


@njit(cache=True)
def can_first(w, s):  # решение 4: у Sniper шрапнель, у прыгуна оглушение, у остальных удар магией
    me = w.h[s]
    if me[hsniper]: return can_shrapnel(w, s)
    t = w.g[gT]; far = gap_to(w, s)
    return me[hsee] > 0 and me[hmana] >= SPELL_MANA and w.h[1 - s, hhp] > 0 and ((t >= me[hstunReady] and far < me[hstunRange]) if me[hhunter] else (me[hnuke] > 0 and t >= me[hnukeReady] and far < me[hnukeRange]))


@njit(cache=True)
def can_second(w, s):  # решение 5: у Sniper ульта, у прыгуна прыжок к врагу
    me = w.h[s]
    if me[hsniper]: return can_ult(w, s)
    far = gap_to(w, s); return me[hhunter] > 0 and me[hjump] > 0 and me[hsee] > 0 and me[hmana] >= JUMP_MANA and w.g[gT] >= me[hjumpReady] and me[hrange] + 50 < far < me[hjump] and w.h[1 - s, hhp] > 0


@njit(cache=True)
def magic(w, me): return me[hnuke] * (1 + 0.15 * (me[hlevel] - 1)) * MAGIC  # урон заклинания другого героя


@njit(cache=True)
def can_ult(w, s):
    me = w.h[s]; foe = w.h[1 - s]
    return me[hult] > 0 and me[hmana] >= ULT_MANA and w.g[gT] >= me[hultReady] and me[hsee] > 0 and foe[hhp] > 0 and gap_to(w, s) < 1600


@njit(cache=True)
def creep_dies(w, i, by):  # by: чей герой добил, -1 никто. Опыт получает вражеский герой рядом, за не отданного крипа половину
    s = int(w.k[0, i]); foe = w.h[1 - s]; kind = 2 if w.c[RANGE, i] > 600 else 1 if w.c[RANGE, i] >= 500 else 0
    if by == 1 - s: foe[hlast] += 1; foe[hworth] += GOLD[kind]
    elif by == s: w.h[s, hdeny] += 1
    if foe[hhp] > 0 and dist(foe[hx], foe[hy], w.c[X, i], w.c[Y, i]) < XP_RANGE: foe[hxp] += XP[kind] * w.g[gRATE] * (0.5 if by == s else 1.0)


@njit(cache=True)
def night(w): return int((w.g[gAGE] + w.g[gT]) / NIGHT) % 2 == 1


@njit(cache=True)
def look_around(w, s):  # видит ли герой соперника: своими глазами, глазами башни или своих крипов. Снизу наверх не видно, выстрелы выдают. Что увидел, помнит
    me = w.h[s]; foe = w.h[1 - s]; x = foe[hx]; y = foe[hy]; t = w.g[gT]; dark = night(w); far = gap_to(w, s); me[hsee] = 0
    if foe[hhp] <= 0 or far >= 1600: return
    sight = 1600.0 if not dark else EYES_SNIPER if me[hsniper] else EYES
    at = -TOWER * side_dir(s); see = t - me[hhurt] < 2 or (far < sight and clear(me[hx], me[hy], x, y)) or (dist(x, y, at, 0.0) < (EYES if dark else 1600.0) and clear(at, 0.0, x, y))
    if not see:
        for i in range(int(w.g[gTOP])):
            if w.c[HP, i] > 0 and w.k[0, i] == s and dist(w.c[X, i], w.c[Y, i], x, y) < 750 and clear(w.c[X, i], w.c[Y, i], x, y): see = True; break
    if see: me[hsee] = 1; me[hsawT] = t; me[hsawX] = x; me[hsawY] = y; me[hsawHP] = foe[hhp] / foe[hmax]; me[hsawLevel] = foe[hlevel]


# ---------- руны ----------
@njit(cache=True)
def runes(w):
    g = w.g; clock = g[gAGE] + g[gT]; n = np.floor(clock / 120)
    if n > g[gSPAWNED]:
        g[gSPAWNED] = n
        if n <= 2: g[gRUNE] = g[gRUNE + 1] = WATER
        else: g[gRUNE] = g[gRUNE + 1] = 0; g[gRUNE + int(rnd(w.r, 0) * 2)] = 1 + np.floor(rnd(w.r, 0) * 3)


@njit(cache=True)
def can_rune(w, s): return near_rune(w, s) >= 0


@njit(cache=True)
def take_rune(w, s):  # идёт к ближней руне и берёт её, когда дошёл. По дороге его видно и можно подстрелить, а опыта с линии он не получает
    me = w.h[s]; g = w.g; t = g[gT]; k = near_rune(w, s)
    if k < 0 or dist(me[hx], me[hy], RUNES[k, 0], RUNES[k, 1]) > REACH: return
    kind = g[gRUNE + k]; g[gRUNE + k] = 0; me[hrunes] += 1
    if kind == WATER: me[hhp] = min(me[hmax], me[hhp] + WATER_HP); me[hmana] = min(me[hmanaMax], me[hmana] + WATER_MANA)
    elif kind == 1: me[hregenTo] = t + REGEN_TIME
    elif kind == 2: me[hhaste] = t + HASTE_TIME
    else: me[hdouble] = t + DOUBLE_TIME


@njit(cache=True)
def can_tower(w, s): return w.g[gHP0 + 1 - s] > 0 and dist(TOWER * side_dir(s), 0.0, w.h[s, hx], w.h[s, hy]) <= w.h[s, hrange]


@njit(cache=True)
def finish(w, loser, how):  # считается то, что случилось первым
    if w.g[gWIN] == 0: w.g[gWIN] = 2 - loser; w.g[gHOW] = how


@njit(cache=True)
def hit_tower(w, s, amount):
    w.g[gHP0 + s] = max(0.0, w.g[gHP0 + s] - amount * TOWER_ARMOR)
    if w.g[gHP0 + s] == 0: finish(w, s, 1)


@njit(cache=True)
def harm(w, s, amount, by):  # by: ударил герой, а не крип или башня
    h = w.h[s]; t = w.g[gT]
    if h[hhp] <= 0: return
    h[hhp] -= amount; h[hlost] += amount / h[hmax]; h[hlow] = min(h[hlow], max(0.0, h[hhp]) / h[hmax])
    if by: w.h[1 - s, hdealt] += amount / h[hmax]; h[hhurt] = t
    if h[hhp] <= 0:
        h[hhp] = 0; h[hdeaths] += 1; h[hdead] = t + 12 + (w.g[gAGE] + t) / 20; h[haim] = -1; h[hcast] = 0; h[hflee] = 0; h[hhaste] = h[hdouble] = h[hregenTo] = -1
        foe = w.h[1 - s]; foe[hsawX] = -side_dir(s) * BASE; foe[hsawY] = 0; foe[hsawHP] = 1; foe[hsawT] = t; foe[hworth] += KILL_GOLD; foe[hxp] += 100 + 0.13 * h[hxp]
        foe[hkills] += 1  # считается любая смерть: и от башни, и от крипов
        if h[hdeaths] >= 2: finish(w, s, 2)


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
        if not (hit0 if s == 0 else hit1) and foe[hhp] > 0 and dist(foe[hx], foe[hy], z[zX], z[zY]) < z[zRAD]:
            if s == 0: hit0 = True
            else: hit1 = True
            harm(w, 1 - s, z[zDPS] * MAGIC * DT, True); slowed(w, foe, z[zSLOW], t + 2)
        for i in range(top):
            if c[HP, i] <= 0 or w.k[0, i] == s or dist(c[X, i], c[Y, i], z[zX], z[zY]) >= z[zRAD]: continue
            other = False
            for n in range(k + 1, nz):
                o = w.z[n]
                if o[zSIDE] == s and t >= o[zFROM] and dist(c[X, i], c[Y, i], o[zX], o[zY]) < o[zRAD]: other = True; break
            if other: continue
            c[HP, i] = max(0.0, c[HP, i] - z[zDPS] * DT)
            if c[HP, i] == 0: creep_dies(w, i, s)


@njit(cache=True)
def spawn(w):
    c = w.c; w.g[gWAVE] += 1; clock = w.g[gAGE] + w.g[gT] - w.g[gFIRST]; siege = clock > 285 and int(np.round(clock / 30)) % 10 == 0  # катапульта в волне на 5:00
    for s in range(2):
        for k in range(5 if siege else 4):
            i = 0
            while i < N and c[HP, i] > 0: i += 1
            if i == N: return
            if i >= w.g[gTOP]: w.g[gTOP] = i + 1
            ranged = k == 3
            w.k[0, i] = s; c[Y, i] = 0; c[X, i] = (1.0 if s else -1.0) * (2100 + (300 if ranged else k * 40))
            c[MAX, i] = c[HP, i] = 300.0 if ranged else 550.0
            c[DMG, i] = u(w, 18, 24) if ranged else u(w, 15, 21)
            c[SPA, i] = u(w, 0.95, 1.05); c[NEXT, i] = 0; c[RANGE, i] = 500.0 if ranged else 100.0 + k * 40
            if k == 4: c[X, i] = (1.0 if s else -1.0) * 2450; c[MAX, i] = c[HP, i] = 935.0; c[DMG, i] = 40.0; c[SPA, i] = 3.0; c[RANGE, i] = 690.0
            w.k[1, i] = -1; c[ANGRY, i] = -1


@njit(cache=True)
def front(w, s):
    d = side_dir(s); best = -np.inf
    for i in range(int(w.g[gTOP])):
        if w.c[HP, i] > 0 and w.k[0, i] == s: best = max(best, w.c[X, i] * d)
    return -700.0 if best == -np.inf else clamp(best, -2000.0, TOWER)


@njit(cache=True)
def creep_to(c, i, tx, ty, far):  # шаг крипа к точке; через обрыв и деревья не лезет
    d = dist(tx, ty, c[X, i], c[Y, i])
    if d == 0: return
    x = c[X, i] + (tx - c[X, i]) / d * far; y = c[Y, i] + (ty - c[Y, i]) / d * far
    if not blocked(x, y): c[X, i] = x; c[Y, i] = y
    elif not blocked(c[X, i], y): c[Y, i] = y


@njit(cache=True)
def march(c, i, d, far):  # крип идёт по линии, а если его увели в сторону, сначала возвращается на неё
    y = c[Y, i]
    if y == 0: c[X, i] += d * far; return
    if abs(y) < far: c[Y, i] = 0; return
    creep_to(c, i, c[X, i] + d * min(abs(y), 200.0), 0.0, far)


@njit(cache=True)
def creeps(w):
    c = w.c; side = w.k[0]; target = w.k[1]; t = w.g[gT]; top = int(w.g[gTOP])
    x = c[X]; y = c[Y]; hp = c[HP]; dmg = c[DMG]; spa = c[SPA]; nxt = c[NEXT]; rg = c[RANGE]; angry = c[ANGRY]
    for i in range(top):
        if hp[i] <= 0: continue
        s = side[i]; d = side_dir(s); fo = 1 - s; foe = w.h[fo]; far = dist(foe[hx], foe[hy], x[i], y[i])
        if angry[i] > t and foe[hhp] > 0 and far < 600:
            if far <= rg[i]:
                if t >= nxt[i]: nxt[i] = t + spa[i]; harm(w, fo, dmg[i], False)
            else: creep_to(c, i, foe[hx], foe[hy], 325 * DT)
            continue
        j = target[i]
        if j < 0 or hp[j] <= 0:
            near = np.inf; seen = 0; j = -1
            for k in range(top):
                if hp[k] > 0 and side[k] != s: near = min(near, dist(x[k], y[k], x[i], y[i]))
            if near < 800:
                for k in range(top):
                    if hp[k] > 0 and side[k] != s and dist(x[k], y[k], x[i], y[i]) < near + 120:
                        seen += 1
                        if rnd(w.r, 0) * seen < 1: j = k
            target[i] = j
        # Кого достаёт, того и бьёт: сначала крипа, потом героя, потом башню. Мимо стоящей башни не проходит и издалека её не бьёт
        if j >= 0 and dist(x[j], y[j], x[i], y[i]) <= rg[i]:
            if t >= nxt[i]:
                nxt[i] = t + spa[i]; hp[j] = max(0.0, hp[j] - dmg[i] - u(w, -2, 2))
                if hp[j] == 0: creep_dies(w, j, -1)
        elif j < 0 and foe[hhp] > 0 and far <= rg[i]:
            if t >= nxt[i]: nxt[i] = t + spa[i]; harm(w, fo, dmg[i], False)
        elif dist(x[i], y[i], TOWER * d, 0.0) <= rg[i]:
            if t >= nxt[i]: nxt[i] = t + spa[i]; hit_tower(w, fo, dmg[i] * (BY_SIEGE if rg[i] > 600 else BY_RANGED if rg[i] >= 500 else BY_MELEE))
        elif j >= 0:
            if y[i] == 0 and (x[j] - x[i]) * d > 0: march(c, i, d, 325 * DT)
            else: creep_to(c, i, x[j], y[j], 325 * DT)
        elif foe[hhp] > 0 and far < 450: creep_to(c, i, foe[hx], foe[hy], 325 * DT)
        elif x[i] * d < TOWER: march(c, i, d, 325 * DT)
        else: creep_to(c, i, TOWER * d, 0.0, 325 * DT)  # погнался за героем за башню: возвращается к ней
    for s in range(2):
        if w.g[gHP0 + s] > 0: w.g[gHP0 + s] = min(TOWER_HP, w.g[gHP0 + s] + TOWER_REGEN * DT)
        if t < w.g[gTW0 + s]: continue
        at = TOWER if s else -TOWER; foe = w.h[1 - s]; inside = foe[hhp] > 0 and dist(foe[hx], foe[hy], at, 0.0) < TOWER_RANGE; j = -1
        for i in range(top):
            if hp[i] > 0 and side[i] != s and dist(x[i], y[i], at, 0.0) < TOWER_RANGE and (j < 0 or dist(x[i], y[i], at, 0.0) < dist(x[j], y[j], at, 0.0)): j = i
        if inside and (j < 0 or t - foe[hprovoke] < 2): harm(w, 1 - s, 75.0, False)
        elif j >= 0:
            hp[j] = max(0.0, hp[j] - 95)
            if hp[j] == 0: creep_dies(w, j, -1)
        else: continue
        w.g[gTW0 + s] = t + 1


@njit(cache=True)
def cast(w, me, mode, foe):
    me[hmode] = 1; me[hcast] = mode
    if mode == 4: me[hcastAt] = w.g[gT] + 0.3; me[hcastX] = foe[hx] + foe[hv] * (0.3 + 1); me[hcastY] = foe[hy] + foe[hvy] * (0.3 + 1)
    elif not me[hsniper]: me[hcastAt] = w.g[gT] + 0.05
    else: me[hcastAt] = w.g[gT] + 2


@njit(cache=True)
def shoot(w, s, at, to):
    n = int(w.g[gNS0 + s]); w.s[s, n, 0] = at; w.s[s, n, 1] = to; w.g[gNS0 + s] = n + 1


@njit(cache=True)
def leap(me, foe):  # прыжок: встаёт вплотную к врагу, со своей стороны
    d = dist(me[hx], me[hy], foe[hx], foe[hy]); d = d if d > 0 else 1.0
    x = foe[hx] + (me[hx] - foe[hx]) / d * 90; y = foe[hy] + (me[hy] - foe[hy]) / d * 90
    if blocked(x, y): x = foe[hx]; y = foe[hy]
    me[hx] = x; me[hy] = y


@njit(cache=True)
def release(w, s):
    t = w.g[gT]; me = w.h[s]; foe = w.h[1 - s]; mode = me[hcast]
    me[hcast] = 0
    if not me[hsniper]:
        far = gap_to(w, s); foe[hsawSpell] = t
        if mode == 5: leap(me, foe); me[hjumpReady] = t + me[hjumpCool]; me[hmana] -= JUMP_MANA
        elif me[hhunter]:
            me[hstunReady] = t + me[hstunCool]; me[hmana] -= SPELL_MANA
            if foe[hhp] > 0 and far < me[hstunRange] + 150:
                if me[hstun]: foe[hstunTo] = t + me[hstun]; foe[haim] = -1; foe[hcast] = 0
                slowed(w, foe, me[hslowPower], t + me[hstun] + 2.5); harm(w, 1 - s, magic(w, me), True)
        else:
            me[hnukeReady] = t + me[hnukeCool]; me[hmana] -= SPELL_MANA
            if foe[hhp] > 0 and far < me[hnukeRange] + 200: harm(w, 1 - s, magic(w, me), True)
        return
    if mode == 4:
        if me[hcharges] == S_CHARGES: me[hrefill] = t + S_RESTORE
        me[hcharges] -= 1; me[hmana] -= S_MANA; me[hlastZone] = t; me[hrains] += 1
        z = w.z[int(w.g[gNZ])]; w.g[gNZ] += 1; k = int(me[hsh])
        z[zSIDE] = s; z[zX] = me[hcastX]; z[zY] = me[hcastY]; z[zRAD] = S_RADIUS[k]; z[zDPS] = S_DPS[k]; z[zSLOW] = S_SLOW[k]; z[zFROM] = t + 1.2; z[zTO] = t + 1.2 + 10
    elif foe[hhp] > 0:
        me[hmana] -= ULT_MANA; me[hultReady] = t + 20; me[hults] += 1; foe[hsawSpell] = t
        shoot(w, s, t + gap_to(w, s) / 2500, -3)


@njit(cache=True)
def strike(w, s):
    me = w.h[s]; foe = w.h[1 - s]; t = w.g[gT]; far = gap_to(w, s)
    if me[hjump] and t >= me[hjumpReady] and far > me[hrange] + 50 and far < me[hjump] and rnd(w.r, 0) < 0.15:
        leap(me, foe); me[hjumpReady] = t + me[hjumpCool]
    elif t >= me[hstunReady] and far < me[hstunRange] and rnd(w.r, 0) < 0.15:
        me[hstunReady] = t + me[hstunCool]
        if me[hstun]: foe[hstunTo] = t + me[hstun]; foe[haim] = -1; foe[hcast] = 0
        slowed(w, foe, me[hslowPower], t + me[hstun] + 2.5)
        harm(w, 1 - s, magic(w, me), True)


@njit(cache=True)
def hero(w, s):
    me = w.h[s]; foe = w.h[1 - s]; c = w.c; g = w.g; t = g[gT]; was = me[hx]; was_y = me[hy]; d = side_dir(s)
    if me[hhp] <= 0:
        if t < me[hdead]: return
        me[hhp] = me[hmax]; me[hmana] = me[hmanaMax]; me[hx] = was = -d * BASE; me[hy] = was_y = 0
    me[hmana] = min(me[hmanaMax], me[hmana] + (0.9 + 0.13 * me[hlevel] + (me[hmanaMax] * 0.06 if me[hx] * d <= -BASE + 200 else 0.0)) * DT)
    if me[hsniper]:
        if me[hcharges] < S_CHARGES and t >= me[hrefill]: me[hcharges] += 1; me[hrefill] = t + S_RESTORE
    if me[hcast]:
        if t >= me[hcastAt]: release(w, s)
    elif me[haim] != -1:
        if t >= me[hfire]:
            aim = int(me[haim])
            if aim == -4: alive = g[gHP0 + 1 - s] > 0; to_x = TOWER * d; to_y = 0.0
            elif aim == -2: alive = foe[hhp] > 0; to_x = foe[hx]; to_y = foe[hy]
            else: alive = c[HP, aim] > 0; to_x = c[X, aim]; to_y = c[Y, aim]
            if alive:
                shoot(w, s, t + dist(to_x, to_y, me[hx], me[hy]) / me[hspeed], aim)
                me[hready] = me[hfire] - me[hpoint] + me[hreload]
            me[haim] = -1
    elif t >= me[hstunTo] and me[hmode] != 1 and me[hmode] != 3:
        go = (HASTE if t < me[hhaste] else me[hmove] * (1 - me[hslow] if t < me[hslowTo] else 1.0)) * DT; mode = int(me[hmode])
        if mode == 0: road(me, s, go)
        elif mode == 2: road(me, 1 - s, go)
        elif mode == 4:
            far = gap_to(w, s)
            if far > 0: shift(me, (foe[hx] - me[hx]) / far, (foe[hy] - me[hy]) / far, go)
        elif mode == 8:
            k = near_rune(w, s)
            if k >= 0: road(me, 2 + k, go); take_rune(w, s)
        else: shift(me, 0.0, d if mode == 9 else -d, go)
    if me[hhunter] and t < me[hhunt] and t >= me[hstunTo] and foe[hhp] > 0: strike(w, s)
    me[hv] = (me[hx] - was) / DT; me[hvy] = (me[hy] - was_y) / DT
    if me[hx] * d <= -BASE + 200:
        me[hhp] = min(me[hmax], me[hhp] + me[hmax] * 0.12 * DT)
        if me[hhp] > me[hmax] * 0.85: me[hflee] = 0
    me[hworth] += PASSIVE * g[gRATE] * DT
    if me[hflask] > 0 and t >= me[hhealTo] and me[hhp] < me[hmax] * 0.5 and t - me[hhurt] > 3: me[hflask] -= 1; me[hworth] -= SALVE; me[hhealTo] = t + 13
    if me[hflask] <= 0:  # курьер везёт новое лечение
        if me[hbuy] < 0: me[hbuy] = t + COURIER
        elif t >= me[hbuy]: me[hflask] = 1; me[hbuy] = -1
    if t - me[hhurt] < 0.1: me[hhealTo] = -1; me[hregenTo] = -1
    if t < me[hregenTo]: me[hhp] = min(me[hmax], me[hhp] + me[hmax] * REGEN * DT); me[hmana] = min(me[hmanaMax], me[hmana] + me[hmanaMax] * REGEN * DT)
    me[hhp] = min(me[hmax], me[hhp] + (me[hregen] + (30.0 if t < me[hhealTo] else 0.0)) * DT)
    for k in range(int(g[gNS0 + s]) - 1, -1, -1):
        if t < w.s[s, k, 0]: continue
        to = int(w.s[s, k, 1]); n = int(g[gNS0 + s])
        for j in range(k, n - 1): w.s[s, j, 0] = w.s[s, j + 1, 0]; w.s[s, j, 1] = w.s[s, j + 1, 1]
        g[gNS0 + s] = n - 1
        if to == -3: harm(w, 1 - s, ULT_DAMAGE * MAGIC, True); continue
        if to == -4: hit_tower(w, 1 - s, (me[hD] * (1 + (DOUBLE if t < me[hdouble] else 0.0)) + u(w, -3, 3)) * BY_HERO); continue  # меткий выстрел по зданиям не работает
        if me[hrange] > 300 and not high(me[hx], me[hy]) and (high(foe[hx], foe[hy]) if to == -2 else high(c[X, to], c[Y, to])) and rnd(w.r, 0) < UPHILL: continue
        head = me[hhs] > 0 and rnd(w.r, 0) < 0.4; power = me[hD] * (1 + (DOUBLE if t < me[hdouble] else 0.0)) + u(w, -3, 3) + (HS_DAMAGE[int(me[hhs])] if head else 0.0)
        if head and to == -2 and foe[hhp] > 0:  # отталкивает от себя
            far = gap_to(w, s); x = foe[hx] + (foe[hx] - me[hx]) / max(far, 1.0) * 50; y = foe[hy] + (foe[hy] - me[hy]) / max(far, 1.0) * 50
            if not blocked(x, y): foe[hx] = x; foe[hy] = y
            slowed(w, foe, 0.95, t + HS_TIME[int(me[hhs])])
        if to == -2: harm(w, 1 - s, power * foe[harmor], True); continue
        if c[HP, to] <= 0: continue
        c[HP, to] = max(0.0, c[HP, to] - power * 0.9)
        if c[HP, to] == 0: creep_dies(w, to, s)
    if me[hnuke] and not me[hhunter] and not me[hbrain] and t >= me[hnukeReady] and foe[hhp] > 0 and gap_to(w, s) < me[hnukeRange] and rnd(w.r, 0) < 0.02:
        me[hnukeReady] = t + me[hnukeCool]; harm(w, 1 - s, magic(w, me), True)


# ---------- что видит герой ----------
@njit(cache=True)
def look(w, s):
    c = w.c; me = w.h[s]; vh = w.vh; foes = own = 0; vh[:] = 0
    for q in range(2):
        k = q * 5; end = k + 5
        for i in range(int(w.g[gTOP])):
            if c[HP, i] <= 0 or (w.k[0, i] == s) != (q == 0): continue
            d = dist(c[X, i], c[Y, i], me[hx], me[hy])
            if d < 1200:
                if q == 0: own += 1
                else: foes += 1
            if k < end and d <= me[hrange] + 50: vh[k] = c[HP, i]; w.vi[k] = i; k += 1
    return foes, own


@njit(cache=True)
def observe(w, s, foes, own, f):
    c = w.c; me = w.h[s]; foe = w.h[1 - s]; t = w.g[gT]; D = me[hD] * 0.9 - me[hspread]
    rival = 1.0 if me[hsee] > 0 and foe[hhp] > 0 and gap_to(w, s) < 1400 else 0.0
    for q in range(C):
        if w.vh[q] <= 0: continue
        i = w.vi[q]; at = me[hpoint] + dist(c[X, i], c[Y, i], me[hx], me[hy]) / me[hspeed]; hp = c[HP, i] / D
        b = f[q]
        for a in range(6): b[a] = c[HP, i]
        for j in range(int(w.g[gTOP])):
            if w.k[1, j] != i or c[HP, j] <= 0 or c[ANGRY, j] > t or dist(c[X, j], c[Y, j], c[X, i], c[Y, i]) > c[RANGE, j]: continue
            wait = max(0.0, c[NEXT, j] - t) - at; spa = c[SPA, j]; dmg = c[DMG, j]
            for a in range(6):
                if LOOK[a] >= wait: b[a] -= dmg * (np.floor((LOOK[a] - wait) / spa) + 1)
        for a in range(6): b[a] = clamp(b[a] / D, -2.0, 12.0) / 4
        f[q, 6] = min(14.0, hp) / 4; f[q, 7] = c[HP, i] / c[MAX, i]; f[q, 8] = 0 if q < 5 else 1; f[q, 9] = at
        f[q, 10] = 1 if hp <= 1 else 0; f[q, 11] = me[hreload] / 2; f[q, 12] = min(5, foes) / 5; f[q, 13] = min(5, own) / 5; f[q, 14] = rival


@njit(cache=True)
def sense(w, s, f):
    c = w.c; me = w.h[s]; foe = w.h[1 - s]; t = w.g[gT]; d = side_dir(s); far = gap_to(w, s); seen = me[hsee] > 0 and foe[hhp] > 0 and far < 1600
    close = own = foes = siege = danger = 0; reach = 1.0
    for i in range(int(w.g[gTOP])):
        if c[HP, i] <= 0: continue
        q = dist(c[X, i], c[Y, i], me[hx], me[hy])
        if w.k[0, i] == s:
            if q < 1200: own += 1
            if dist(c[X, i], c[Y, i], TOWER * d, 0.0) < TOWER_RANGE: siege += 1
            continue
        if dist(c[X, i], c[Y, i], -TOWER * d, 0.0) < TOWER_RANGE: danger += 1
        if q < 500: close += 1
        if q < 1200:
            foes += 1
            if c[HP, i] < me[hD] * 2: reach = min(reach, (q - me[hrange]) / 1000)
    f[0] = me[hhp] / me[hmax]
    f[1] = foe[hhp] / foe[hmax] if seen else 1.0
    f[2] = 1.0 if seen else 0.0
    f[3] = far / 1000 if seen else 1.6
    f[4] = (me[hrange] - far) / 1000 if seen else -1.0
    f[5] = (foe[hrange] - far) / 1000 if seen else -1.0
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
    f[18] = clamp((foe[hv] * (me[hx] - foe[hx]) + foe[hvy] * (me[hy] - foe[hy])) / max(far, 1e-9) / 400, -1.5, 1.5) if seen else 0.0
    f[19] = clamp((foe[hmove] - me[hmove]) / 100, -1.0, 1.0) if seen else 0.0
    f[20] = (me[hcharges] / 3 if me[hsniper] else 1.0) if can_first(w, s) else 0.0
    f[21] = 1.0 if can_second(w, s) else 0.0
    f[22] = 1.0 if can_tower(w, s) else 0.0
    f[23] = 1.0 if me[hhp] < me[hmax] * HEALED else 0.0  # есть что лечить; входы 20-23 нулевые: решения 4-7 недоступны
    f[24] = covered(w, 1 - s) / 10 if seen else 0.0
    f[25] = min(2.0, (ULT_DAMAGE * MAGIC if me[hsniper] else magic(w, me)) / foe[hhp]) / 2 if seen and (me[hult] or not me[hsniper]) else 0.0
    f[26] = me[hsh] / 4 if me[hsniper] else (0.5 if me[hjump] else 0.0) + (0.5 if me[hstun] else 0.0)
    f[27] = me[hmana] / me[hmanaMax] if me[hmanaMax] else 0.0
    f[28] = w.g[gHP0 + 1 - s] / TOWER_HP; f[29] = w.g[gHP0 + s] / TOWER_HP
    f[30] = foe[hdeaths]; f[31] = me[hdeaths]
    f[32] = (w.g[gAGE] + t) / GAME
    f[33] = min(5, siege) / 5; f[34] = min(5, danger) / 5  # свои крипы у чужой башни, чужие у своей
    f[35] = 1.0 if covered(w, s) > 0 else 0.0
    f[36] = me[hlevel] / 12; f[37] = (foe[hlevel] if seen else me[hlevel]) / 12; f[38] = min(1.0, me[hflask])
    f[39] = me[hsniper]; f[40] = me[hrange] / 1000; f[41] = foe[hsniper]
    # память: сколько секунд не видел врага, где он был, сколько было здоровья, готово ли у него, скорее всего, главное заклинание
    f[42] = 0.0 if seen else clamp((t - me[hsawT]) / 10, 0.0, 1.0); f[43] = clamp((me[hsawX] - me[hx]) * d / 2000, -1.5, 1.5); f[44] = me[hsawHP]
    f[45] = 1.0 if t - me[hsawSpell] >= (20 if foe[hsniper] else 10) and (me[hsawLevel] >= 6 or not foe[hsniper]) else 0.0
    f[46] = 1.0 if night(w) else 0.0; f[47] = 1.0 if can_rune(w, s) else 0.0
    f[48] = 1.0 if seen and (t < foe[hstunTo] or t < foe[hslowTo]) else 0.0
    # местность. Стороны считаются от себя: вперёд к чужой базе, влево и вправо поперёк линии. Враг берётся там, где его видел последним
    x = me[hx]; y = me[hy]; fx = me[hsawX]; fy = me[hsawY]
    f[49] = clamp(y * d / 1000, -2.0, 2.0); f[50] = clamp((fy - y) * d / 2000, -1.5, 1.5)
    f[51] = 1.0 if high(x, y) else 0.0; f[52] = 1.0 if high(fx, fy) else 0.0
    f[53] = room_to(me, d, 0.0) / 600; f[54] = room_to(me, -d, 0.0) / 600; f[55] = room_to(me, 0.0, d) / 600; f[56] = room_to(me, 0.0, -d) / 600
    close_ = dist(x, y, fx, fy) < 1600; f[57] = 1.0 if close_ and clear(x, y, fx, fy) else 0.0; f[58] = 1.0 if close_ and clear(fx, fy, x, y) else 0.0  # видно ли отсюда его место и видно ли оттуда меня
    k = near_rune(w, s); f[59] = min(1.5, rune_far(w, s, k) / 3000) if k >= 0 else 1.5; f[60] = 0.0 if k < 0 else clamp((RUNES[k, 1] - y) * d / 2000, -1.5, 1.5)
    f[61] = f[62] = 0.0
    for n in range(int(w.g[gNZ])):  # я под чужой шрапнелью: в какой стороне от меня её середина
        z = w.z[n]
        if z[zSIDE] != s and dist(x, y, z[zX], z[zY]) < z[zRAD]: f[61] = (z[zX] - x) * d / 500; f[62] = (z[zY] - y) * d / 500; break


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
        if (FREE[m] < 0 or x[FREE[m]] > 0) and p[m] > top: top = p[m]
    for m in range(M):
        p[m] = np.exp(p[m] - top) if FREE[m] < 0 or x[FREE[m]] > 0 else 0.0
        total += p[m]
    for m in range(M): p[m] /= total


@njit(cache=True)
def desk(m):
    a = VI + H; b = a + M; c = b + C * F; d = c + C * Q
    return Desk(borrow(m[:VI]), borrow(m[VI:VI + H]), borrow(m[a:a + M]), borrow(m[b:b + C * F].reshape(C, F)), borrow(m[c:c + C * Q].reshape(C, Q)),
                borrow(m[d:d + Q]), borrow(m[d + Q:d + Q + Q]), borrow(m[d + 2 * Q:d + 2 * Q + Q]), borrow(m[d + 3 * Q:d + 3 * Q + Q]), borrow(m[d + 4 * Q:d + 4 * Q + C + 1]))


@njit(cache=True)
def rate_creeps(w, z, vh):  # оценка каждого крипа в z.odds, на месте C оценка «ждать»; возвращает, сколько крипов видно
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
    if n == 0: return 0
    wait = w[W + 2 * Q]; count = w.dtype.type(n)
    for a in range(Q): mean[a] /= count; wait += w[W + a] * mean[a] + w[W + Q + a] * top[a]
    z.odds[C] = wait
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
        z.odds[i] = score
    return n


@njit(cache=True)
def pick_creep(w, z, vh):  # лучший крип или -1: ждать
    if rate_creeps(w, z, vh) == 0: return -1
    top = z.odds[C]; best = -1
    for i in range(C):
        if vh[i] > 0 and z.odds[i] > top: top = z.odds[i]; best = i
    return best


@njit(cache=True)
def try_creep(w, z, vh, r):  # ученик пробует: выбирает по вероятностям. Возвращает место (C: ждать) и вероятность
    if rate_creeps(w, z, vh) == 0: return -1, 1.0
    odds = z.odds; top = odds[C]; total = 0.0
    for i in range(C):
        if vh[i] > 0 and odds[i] > top: top = odds[i]
    for i in range(C + 1):
        odds[i] = np.exp(odds[i] - top) if i == C or vh[i] > 0 else 0.0
        total += odds[i]
    dice = rnd(r, 1) * total; best = C
    for i in range(C):
        if vh[i] <= 0: continue
        dice -= odds[i]
        if dice <= 0: best = i; break
    return best, odds[best] / total


# ---------- соперник на правилах ----------
@njit(cache=True)
def predict(w, i, ahead):
    c = w.c; t = w.g[gT]; hp = c[HP, i]
    for j in range(int(w.g[gTOP])):
        if w.k[1, j] != i or c[HP, j] <= 0 or c[ANGRY, j] > t or dist(c[X, j], c[Y, j], c[X, i], c[Y, i]) > c[RANGE, j]: continue
        wait = max(0.0, c[NEXT, j] - t)
        if ahead >= wait: hp -= c[DMG, j] * (np.floor((ahead - wait) / c[SPA, j]) + 1)
    return hp


@njit(cache=True)
def rule_creep(w, s):
    if rnd(w.r, 0) < w.g[gMISS]: return -1
    c = w.c; me = w.h[s]; D = me[hD] * 0.9 - me[hspread]; best = deny = -1; soon = False; bh = dh = 0.0
    for q in range(C):
        if w.vh[q] <= 0: continue
        i = w.vi[q]; at = me[hpoint] + dist(c[X, i], c[Y, i], me[hx], me[hy]) / me[hspeed]; now = predict(w, i, at)
        if now <= 0: continue
        if q >= 5:
            if now <= D:
                if best < 0 or now < bh: best = q; bh = now
            elif predict(w, i, at + me[hreload]) <= D: soon = True
        elif now <= D and c[HP, i] < c[MAX, i] / 2 and (deny < 0 or now < dh): deny = q; dh = now
    return best if best >= 0 else -1 if soon else deny


@njit(cache=True)
def rule_mode(w, s):
    me = w.h[s]; foe = w.h[1 - s]; g = w.g; t = g[gT]; d = side_dir(s); gap = gap_to(w, s)
    if me[hsniper]:
        if can_ult(w, s) and gap > 550 and ULT_DAMAGE * MAGIC >= foe[hhp] and not (gap <= me[hrange] and me[hD] * foe[harmor] * 2 >= foe[hhp]): return 5
        if can_shrapnel(w, s) and (foe[hhp] < foe[hmax] * 0.5 or (me[hmode] == 3 and me[hmana] > me[hmanaMax] * 0.6)): return 4
    x = me[hx] * d; away = gap if foe[hhp] > 0 else 9999.0
    if g[gDODGE] and covered(w, s) > 0 and (t >= me[hhunt] or me[hhp] < me[hmax] * 0.5): me[hhunt] = -1; return 0
    if me[hhunter] and foe[hhp] > 0:
        tower = TOWER - foe[hx] * d < me[hbrave]; ready = t >= me[hstunReady] and (not me[hjump] or t >= me[hjumpReady])
        reach = (me[hjump] if me[hjump] else 450.0) + me[hrange]; weak = foe[hhp] < foe[hmax] * 0.5
        if t >= me[hhunt] and not tower and me[hhp] > me[hmax] * me[hnerve] and ((ready and away < reach) or (weak and away < 1300)) and rnd(w.r, 0) < 0.25: me[hhunt] = t + 7
        if tower or me[hhp] < me[hmax] * 0.25: me[hhunt] = -1
        if t < me[hhunt]: return 3
    if me[hhuman] and foe[hhp] > 0:
        near = away <= me[hrange]; hit = foe[hD] * me[harmor]
        threat = hit * 2 + (ULT_DAMAGE * MAGIC if foe[hult] and t >= foe[hultReady] and foe[hmana] >= ULT_MANA else 0.0)
        if me[hhp] < threat and away < foe[hrange] + 300: return 0
        if near and (foe[hcast] or foe[haim] != -1 or me[hhp] / me[hmax] > foe[hhp] / foe[hmax] + 0.15): return 3
    siege = 0
    for i in range(int(g[gTOP])):
        if w.c[HP, i] > 0 and w.k[0, i] == s and dist(w.c[X, i], w.c[Y, i], TOWER * d, 0.0) < TOWER_RANGE: siege += 1
    if siege >= 2 and away > 700: return 6 if can_tower(w, s) else 2  # башню держат крипы, соперника рядом нет
    if TOWER - x < 900 - g[gGREEDY] * 150: return 0
    if away < g[gSCARED] and me[hhp] / me[hmax] < foe[hhp] / foe[hmax] + 0.2: return 0
    if away <= me[hrange] and t >= me[hready] and rnd(w.r, 0) < g[gGREEDY]: return 3
    want = front(w, s) - max(100.0, me[hrange] - 50 + g[gGAP])
    return 2 if x < want - 80 else 0 if x > want + 80 else 1


# ---------- решения ----------
@njit(cache=True)
def life(h):
    x = max(0.0, h[hhp]) / h[hmax]; y = (1 - x) * (1 - x)
    return (x + 1 - y * y) / 2


@njit(cache=True)
def level(h):  # уровень вместе с долей до следующего: 3.5 значит половина пути от третьего к четвёртому
    k = min(len(XP_AT) - 1, np.searchsorted(XP_AT, h[hxp], side='right'))
    return k + min(1.0, (h[hxp] - XP_AT[k - 1]) / (XP_AT[k] - XP_AT[k - 1]))


@njit(cache=True)
def worth(w, s):  # подсказки по ходу боя
    me = w.h[s]; foe = w.h[1 - s]; g = w.g; p = gPAY
    return (g[p] * (me[hlast] - foe[hlast]) + g[p + 1] * (me[hdeny] - foe[hdeny]) + g[p + 2] * (foe[hdeaths] - me[hdeaths])
            + g[p + 3] * (g[gHP0 + s] - g[gHP0 + 1 - s]) / TOWER_HP + g[p + 4] * (life(me) - life(foe)) + g[p + 7] * (level(me) - level(foe)))


@njit(cache=True)
def prize(w, s):  # за исход: победа, ничья, поражение. Быстрая победа дороже, быстрое поражение тоже
    g = w.g; much = g[gPAY + 5] + g[gPAY + 6] * max(0.0, 1 - (g[gAGE] + g[gT]) / GAME)
    return 0.0 if g[gWIN] == 0 else much if g[gWIN] == 1 + s else -much


@njit(cache=True)
def think(w, s, kind, net, tr, buf):
    if kind == RULES: return rule_mode(w, s)
    f = buf.x; h = buf.h; p = buf.p
    if kind == NET:
        sense(w, s, f); scores(net, f, h, p); best = 0; top = -np.inf
        for m in range(M):
            if (FREE[m] < 0 or f[FREE[m]] > 0) and p[m] > top: top = p[m]; best = m
        return best
    n = tr.n[s]; x = tr.x[s, n]
    look_both(w, s, x); chances(net, x, h, p)
    q = rnd(w.r, 1); m = 0
    while m < M - 1:
        q -= p[m]
        if q <= 0: break
        m += 1
    while p[m] == 0: m -= 1
    tr.a[s, n] = m; tr.p[s, n] = p[m]; tr.t[s, n] = w.g[gT]; tr.r[s, n] = worth(w, s); tr.n[s] = n + 1
    return m


@njit(cache=True)
def act(w, s, kind, net, tr, buf):
    me = w.h[s]; foe = w.h[1 - s]; t = w.g[gT]; d = side_dir(s); c = w.c; me[hbrain] = kind != RULES
    if me[hhp] <= 0 or me[haim] != -1 or me[hcast] or t < me[hstunTo]: return
    if me[hslips] and t >= me[hslipTo] and rnd(w.r, 0) < me[hslips] * THINK * DT: me[hslipTo] = t + u(w, 2, 5); me[hslip] = 1.0 if rnd(w.r, 0) < 0.5 else 2.0
    slip = t < me[hslipTo]
    # Когда уходить лечиться, сеть решает сама. По здоровью уходит только соперник на правилах.
    if kind == RULES:
        if me[hhp] < me[hmax] * me[hfear] and t >= me[hhunt] and not slip: me[hflee] = 1
    elif me[hhp] >= me[hmax] * HEALED: me[hflee] = 0
    if me[hflee]:
        me[hmode] = 0
        if kind == RULES and can_shrapnel(w, s) and gap_to(w, s) < 900 and t - me[hhurt] < 3: cast(w, me, 4, foe)
        return
    if me[hx] * d < -2300: me[hmode] = 2; return
    mode = think(w, s, kind, net, tr, buf)
    if slip and (mode < me[hslip] or mode >= 7): mode = int(me[hslip])
    if mode == 7: me[hheals] += 1; me[hflee] = 1; me[hmode] = 0; return
    me[hmode] = mode
    if mode == 6:
        me[hmode] = 1
        if t >= me[hready]: me[haim] = -4; me[hfire] = t + me[hpoint] + u(w, 0, 0.1)
        return
    if mode == 8: return
    if 4 <= mode < 6: cast(w, me, mode, foe); return
    ready = t >= me[hready]; near = me[hsee] > 0 and foe[hhp] > 0 and gap_to(w, s) <= me[hrange]
    if mode == 3:
        if ready and near:
            me[haim] = -2; me[hfire] = t + me[hpoint] + u(w, 0, 0.1); me[hprovoke] = t
            for i in range(int(w.g[gTOP])):
                if c[HP, i] > 0 and w.k[0, i] != s and dist(c[X, i], c[Y, i], me[hx], me[hy]) < 500: c[ANGRY, i] = t + 2.3
        else: me[hmode] = 1 if near else 4 if me[hhunter] and not me[hbrain] or (me[hbrain] and me[hsee] > 0 and foe[hhp] > 0) else 2
        return
    if mode != 0 and ready:
        foes, own = look(w, s)
        if foes + own == 0: return
        if kind == RULES: q = rule_creep(w, s)
        else:
            observe(w, s, foes, own, buf.crowd)
            if kind == NET: q = pick_creep(net[DUEL:], buf, w.vh)
            else:
                q, chance = try_creep(net[DUEL:], buf, w.vh, w.r); n = tr.cn[s]
                if q >= 0 and n < CAPC and rnd(w.r, 1) < KEEP:
                    for i in range(C):
                        tr.cv[s, n, i] = w.vh[i] > 0
                        if w.vh[i] > 0: tr.cx[s, n, i] = buf.crowd[i]
                    tr.ca[s, n] = q; tr.cp[s, n] = chance; tr.ci[s, n] = tr.n[s] - 1; tr.cn[s] = n + 1
                if q == C: q = -1
        if q >= 5 or (q >= 0 and w.vh[q] < c[MAX, w.vi[q]] / 2): me[haim] = w.vi[q]; me[hfire] = t + me[hpoint] + u(w, 0, 0.1)


@njit(cache=True)
def tick(w, n, kind0, net0, kind1, net1, tr, buf):  # одна пятнадцатая секунды матча
    g = w.g
    if g[gT] >= g[gFIRST] + g[gWAVE] * 30: spawn(w)
    if n % 45 == 0: grow(w, 0); grow(w, 1)
    if n % THINK == 0:
        runes(w); look_around(w, 0); look_around(w, 1); act(w, 0, kind0, net0, tr, buf); act(w, 1, kind1, net1, tr, buf)
    g[gT] += DT
    creeps(w); rain(w); hero(w, 0); hero(w, 1)


@njit(cache=True)
def play(w, kind0, net0, kind1, net1, tr):  # сеть это POLICY чисел: решения, потом добивание
    g = w.g; n = 0; mem = np.zeros(DESK, net0.dtype); buf = desk(mem)
    net0 = borrow(net0); net1 = borrow(net1)
    while g[gWIN] == 0 and g[gAGE] + g[gT] < GAME: tick(w, n, kind0, net0, kind1, net1, tr, buf); n += 1
    mem[0] = 0  # черновик нужен до конца боя, иначе Numba освободит его раньше


@njit(cache=True)
def score(w, s): return 0.5 if w.g[gWIN] == 0 else 1.0 if w.g[gWIN] == 1 + s else 0.0


@njit(cache=True)
def no_trace(): return Trace(np.zeros((2, 0, VI), np.float32), np.zeros((2, 0), np.uint8), np.zeros((2, 0), np.float32), np.zeros((2, 0)), np.zeros((2, 0)), np.zeros(2, np.int64),
                             np.zeros((2, 0, C, F), np.float32), np.zeros((2, 0, C), np.bool_), np.zeros((2, 0), np.uint8), np.zeros((2, 0), np.float32), np.zeros((2, 0), np.int64), np.zeros(2, np.int64))
