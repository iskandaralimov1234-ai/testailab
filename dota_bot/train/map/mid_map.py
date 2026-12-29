# Местность мида. Снята с видео матчей 1 на 1 (кадры выправлены в вид сверху и склеены, масштаб по расстоянию между башнями 2919).
# x вдоль линии: башня Света -1460, башня Тьмы 1460. y поперёк: плюс к верхней руне, минус к нижней. Середина линии y = 0.
# На видео видно примерно y от -1000 до 1600. Дальше, у самых рун, местность дорисована по памяти: пологие спуски (кроме RAMPS[2]), края реки и лес.
import os
import numpy as np
from numba import njit

CELL = 64; X0, Y0 = -2560, -2048; NX, NY = 80, 64
RUNES = np.array([[252.0, 1850.0], [602.0, -1788.0]])   # места рун, верхняя и нижняя
RIVER = [(-500, 2048), (-560, 1650), (-400, 1380), (-390, 900), (-420, 430), (-430, -450), (-330, -500), (-260, -780), (-200, -950), (0, -1400), (300, -2048),
         (1000, -2048), (900, -1500), (700, -1200), (620, -950), (760, -800), (850, -620), (700, -560), (560, -520), (330, -420), (230, -330), (230, 330), (300, 420), (350, 700), (520, 800),
         (600, 1000), (700, 1250), (750, 1500), (800, 2048)]
# где можно подняться из реки: лестницы на линии и спуски у рун (x от, x до, y от, y до, x, выше которого уже возвышенность)
RAMPS = [(-620, -400, -450, 430, -530), (200, 470, -330, 330, 350), (-660, -380, 1400, 1660, -530), (660, 940, 1500, 1750, 800), (-300, 40, -1660, -1400, -130), (780, 1080, -1660, -1400, 930)]
TREES = [[(-1780, 820), (-1640, 520), (-1420, 430), (-1160, 490), (-1040, 640), (-830, 720), (-790, 1120), (-850, 1400), (-1000, 2048), (-1500, 2048), (-1560, 1400), (-1600, 1140)],
         [(-2180, 1230), (-2120, 880), (-2000, 870), (-1900, 1180), (-1800, 1400), (-1850, 2048), (-2200, 2048)],
         [(-2560, -560), (-2300, -560), (-1960, -420), (-1690, -470), (-1660, -780), (-1760, -1100), (-1400, -1250), (-900, -1250), (-450, -1700), (-100, -2048), (-2560, -2048)],
         [(-1430, -470), (-1250, -420), (-1080, -560), (-1060, -680), (-1430, -640)], [(-1400, -760), (-1060, -740), (-940, -900), (-1160, -960), (-1340, -900)],
         [(1230, -570), (2440, -580), (2560, -700), (2560, -2048), (1200, -2048), (1180, -1500), (1240, -1100)],
         [(1500, 1250), (2100, 1000), (2560, 760), (2560, 2048), (1100, 2048), (1300, 1550)],
         [(-590, 430), (-600, 900), (-580, 1330), (-430, 1330), (-400, 900), (-420, 430)]]
TRUNKS = [(-2180, -260, 80), (-800, -600, 60), (1010, 690, 75), (1090, 410, 50), (900, 1120, 90), (1530, 850, 80), (1870, 700, 80), (2030, 540, 80), (1960, 130, 60), (540, 900, 70), (-460, -500, 60), (450, 560, 70)]


def inside(poly, x, y):
    p = np.array(poly, float); hit = np.zeros(x.shape, bool); j = len(p) - 1
    for i in range(len(p)):
        (ax, ay), (bx, by) = p[i], p[j]
        with np.errstate(divide='ignore', invalid='ignore'): hit ^= ((ay > y) != (by > y)) & (x < (bx - ax) * (y - ay) / (by - ay) + ax)
        j = i
    return hit


def ground():  # высота (0 река, 1 берег) и препятствия (0 свободно, 1 обрыв, 2 деревья)
    x, y = np.meshgrid(X0 + CELL * (np.arange(NX) + 0.5), Y0 + CELL * (np.arange(NY) + 0.5), indexing='ij')
    if os.environ.get('MID_MAP') == 'line': return (np.abs(x) > 544).astype(np.int8), np.zeros((NX, NY), np.int8)  # старая линия без местности, только для сверки
    low = inside(RIVER, x, y); tall = (~low).astype(np.int8); ramp = np.zeros(low.shape, bool)
    for a, b, c, d, top in RAMPS:
        r = (x > a) & (x < b) & (y > c) & (y < d); ramp |= r; tall[r] = (x[r] < top) if a + b < 0 or top < 0 else (x[r] > top)
    wall = np.zeros(low.shape, np.int8)
    for i in range(NX):
        for j in range(NY):  # край берега, где нет спуска, это обрыв
            if not low[i, j] and not ramp[i, j] and low[max(0, i - 1):i + 2, max(0, j - 1):j + 2].any(): wall[i, j] = 1
    for t in TREES: wall[inside(t, x, y) & ~ramp & ~low] = 2
    for a, b, r in TRUNKS: wall[((x - a) ** 2 + (y - b) ** 2 < r * r) & ~ramp] = 2
    lane = np.abs(y) < 200; wall[lane & (np.abs(x) < 1900)] = 0; tall[(wall > 0)] = 1
    return tall, wall


@njit(cache=True)
def walk_line(wall, ax, ay, bx, by):  # можно ли пройти по прямой
    far = np.sqrt((bx - ax) ** 2 + (by - ay) ** 2); n = int(far / 24) + 1
    for k in range(n + 1):
        i = int((ax + (bx - ax) * k / n - X0) // CELL); j = int((ay + (by - ay) * k / n - Y0) // CELL)
        if i < 0 or j < 0 or i >= NX or j >= NY or wall[i, j]: return False
    return True


@njit(cache=True)
def routes(wall, goal):  # длина пути до цели из каждой клетки и куда идти: до самой дальней клетки пути, видной по прямой
    far = np.full((NX, NY), 1e9); nxt = np.full((NX, NY), -1, np.int64); done = np.zeros((NX, NY), np.bool_); way = np.zeros((NX, NY)); D = 1.41421356
    for i in range(NX):
        for j in range(NY):
            if goal[i, j]: far[i, j] = 0
    while True:
        b = 1e9; bi = bj = -1
        for i in range(NX):
            for j in range(NY):
                if not done[i, j] and far[i, j] < b: b = far[i, j]; bi = i; bj = j
        if bi < 0: break
        done[bi, bj] = True
        for di in range(-1, 2):
            for dj in range(-1, 2):
                i = bi + di; j = bj + dj
                if (di == 0 and dj == 0) or i < 0 or j < 0 or i >= NX or j >= NY or wall[i, j]: continue
                if di and dj and (wall[bi, j] or wall[i, bj]): continue
                q = b + CELL * (D if di and dj else 1.0)
                if q < far[i, j]: far[i, j] = q; nxt[i, j] = bi * NY + bj
    for i in range(NX):
        for j in range(NY):
            if nxt[i, j] < 0: continue
            ax = X0 + CELL * (i + 0.5); ay = Y0 + CELL * (j + 0.5); c = nxt[i, j]; best = c
            while c >= 0:
                bx = X0 + CELL * (c // NY + 0.5); by = Y0 + CELL * (c % NY + 0.5)
                if walk_line(wall, ax, ay, bx, by): best = c
                c = nxt[c // NY, c % NY]
            way[i, j] = np.arctan2(Y0 + CELL * (best % NY + 0.5) - ay, X0 + CELL * (best // NY + 0.5) - ax)
    return far, way


TALL, WALL = ground()


def _fields():
    x, y = np.meshgrid(X0 + CELL * (np.arange(NX) + 0.5), Y0 + CELL * (np.arange(NY) + 0.5), indexing='ij'); lane = np.abs(y) < 200
    goals = [lane & (x < X0 + CELL), lane & (x > X0 + CELL * (NX - 1))] + [(np.abs(x - a) < 40) & (np.abs(y - b) < 40) & (WALL == 0) for a, b in RUNES]
    far, way = zip(*[routes(WALL, g) for g in goals]); far, way = np.array(far), np.array(way)
    for k, turn in ((0, np.pi), (1, 0.0)):  # на самой линии и рядом с ней идём прямо
        for j in range(NY):
            if abs(y[0, j]) < 200: way[k, :, j] = turn
    return far.astype(np.float32), np.round(way / (2 * np.pi) * 256).astype(np.int64) % 256


FAR, WAY = _fields(); WAY = WAY.astype(np.uint8)          # 0 домой Свету, 1 домой Тьме, 2 верхняя руна, 3 нижняя
TURN_X, TURN_Y = np.cos(np.arange(256) / 128 * np.pi), np.sin(np.arange(256) / 128 * np.pi)
for _t in (TURN_X, TURN_Y): _t[np.abs(_t) < 1e-9] = 0
