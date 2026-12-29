# Проверка правил, очков и обучения для mid_fast.py и mid_steps.py. Запуск: python mid_check.py. Ничего не меняет.
import mid_cache
import sys, time
import numpy as np
import numba
from numba import njit
from mid_fast import *
import mid_steps as S

sys.stdout.reconfigure(encoding='utf-8'); S.full_speed(); numba.set_num_threads(5); t0 = time.time()
fails = 0; rng = np.random.default_rng(3)
mem, ints = np.zeros(MEM), np.zeros(INTS, np.int64)


def say(name, ok, more=''):
    global fails
    fails += not ok; print(f"{'да ' if ok else 'НЕТ'}  {name} {more}", flush=True)


def fresh(seed=1, start=0):
    w = world(mem, ints); reset(w, seed, True, -1); begin(w, start, 0); return w


net = lambda k=0.01: (rng.standard_normal(POLICY) * k).astype(np.float32)
def always(mode):  # сеть, которая выбирает всегда одно решение
    w = np.zeros(POLICY, np.float32); w[(I + 1) * H + H * M + mode] = 9; return w


# --- правила ---
w = fresh(); harm(w, 0, 1e9, False); one = w.g[gWIN]; w.h[0, hhp] = 100; harm(w, 0, 1e9, False)
say('вторая смерть кончает бой, смерть от башни или крипов считается', one == 0 and w.g[gWIN] == 2 and w.g[gHOW] == 2 and w.h[1, hkills] == 2)
w = fresh(); harm(w, 0, 1e9, True); harm(w, 1, 1e9, True)
say('по одной смерти у каждого: бой идёт дальше', w.g[gWIN] == 0)
w = fresh(); hit_tower(w, 1, 1799 / TOWER_ARMOR); one = w.g[gWIN]; hit_tower(w, 1, 2 / TOWER_ARMOR)
say('башня падает после 1800 урона, побеждает другая сторона', one == 0 and w.g[gWIN] == 1 and w.g[gHOW] == 1 and score(w, 0) == 1 and score(w, 1) == 0)
hit_tower(w, 0, 1e9); say('засчитано то, что случилось первым', w.g[gWIN] == 1)
w = fresh(); w.g[gHP0] = 1000; w.g[gHP0 + 1] = 1790
for k in range(900): creeps(w)
say('башня восстанавливает 60 здоровья в минуту, но не выше 1800', abs(w.g[gHP0] - 1060) < 0.01 and w.g[gHP0 + 1] == TOWER_HP)
w = fresh(); play(w, NET, always(0), NET, always(0), no_trace())
say('если оба прячутся, крипы сами башню не сносят и на 10-й минуте ничья', w.g[gWIN] == 0 and abs(w.g[gT] - 600) < 0.1 and score(w, 0) == 0.5, f'башни {w.g[gHP0]:.0f} и {w.g[gHP0 + 1]:.0f}')
w = fresh(); w.g[gHP0 + 1] = 1; w.h[0, hx] = TOWER - w.h[0, hrange] + 5; x = np.zeros(VI); look_both(w, 0, x); near = x[22]
w.h[0, hx] = TOWER - w.h[0, hrange] - 5; look_both(w, 0, x); far = x[22]
say('бить башню можно, только когда она достаёт', near == 1 and far == 0)
w = fresh(); w.h[0, hx] = TOWER - w.h[0, hrange] + 5; w.h[1, hhp] = 0; w.h[1, hdead] = 999; was = w.g[gHP0 + 1]
only = always(6); room = np.zeros(DESK, np.float32); buf = desk(room);  # room держим сами: desk не владеет памятью
tr = no_trace(); act(w, 0, NET, only, tr, buf); aimed = w.h[0, haim]
for k in range(12): w.g[gT] += DT; hero(w, 0)
say('выстрел героя по башне доходит и снимает столько, сколько должен', aimed == -4 and abs((was - w.g[gHP0 + 1]) / (w.h[0, hD] * BY_HERO * TOWER_ARMOR) - 1) < 0.08, f'снял {was - w.g[gHP0 + 1]:.0f}')
w = fresh(); w.g[gHP0 + 1] = 900; w.h[0, hdeaths] = 1; w.h[1, hkills] = 1; w.g[gAGE] = 300; look_both(w, 0, x)
say('сеть видит башни, смерти и время, судья видит то же с другой стороны', list(x[28:33]) == [0.5, 1, 0, 1, 0.5] and list(x[I + 28:I + 33]) == [1, 0.5, 1, 0, 0.5])

w = fresh(); w.g[gRATE] = 1; c = w.c; c[HP, 0] = 0; c[X, 0] = -500; c[RANGE, 0] = 100; w.k[0, 0] = 1; me = w.h[0]; gold = me[hworth]
creep_dies(w, 0, 0); a = me[hxp], me[hworth] - gold; creep_dies(w, 0, -1); b = me[hxp]; w.k[0, 0] = 0; creep_dies(w, 0, 0); foe_half = w.h[1, hxp]; w.k[0, 0] = 1; me[hx] = -3000; creep_dies(w, 0, -1)
say('опыт и золото: добил 112 и 40, погиб сам 112 и 0, не отдал: врагу половина, издалека ничего', a == (112, 40) and b == 224 and foe_half == 56 and me[hxp] == b)
w = fresh(); w.h[0, hx] = 0; w.h[1, hx] = 900; look_around(w, 0); look_around(w, 1); blind = w.h[0, hsee], w.h[1, hsee]; w.k[0, 0] = 0; w.c[HP, 0] = 100; w.c[X, 0] = 700; w.g[gTOP] = 1; look_around(w, 0); lit = w.h[0, hsee]; w.h[0, hx] = -900; w.h[1, hx] = 640; w.c[HP, 0] = 0; look_around(w, 0)
say('снизу не видно, кто наверху; свой крип наверху открывает; сверху видно', blind == (0, 1) and lit == 1 and w.h[0, hsee] == 1)


@njit(cache=True)
def grown(seed, rate, out):  # оба просто стоят у линии: когда сошлись волны и какие уровни по минутам
    mem = np.zeros(MEM); ints = np.zeros(INTS, np.int64); w = world(mem, ints); reset(w, seed, True, -1); g = w.g; g[gRATE] = rate; meet = 0.0; siege = 0.0; tick = 0
    while g[gT] < 540:
        if g[gT] >= g[gFIRST] + g[gWAVE] * 30: spawn(w)
        if tick % 45 == 0: grow(w, 0); grow(w, 1)
        w.h[0, hx] = -900; w.h[1, hx] = 900; g[gT] += DT; creeps(w); hero(w, 0); hero(w, 1); tick += 1; g[gWIN] = 0; w.h[0, hhp] = w.h[0, hmax]; w.h[1, hhp] = w.h[1, hmax]
        if meet == 0 and (w.k[1, :8] >= 0).any() and (w.c[HP, :8] < w.c[MAX, :8]).any(): meet = g[gT]
        if siege == 0 and (w.c[RANGE] > 600).any(): siege = g[gT]
        if tick % 900 == 0: out[tick // 900 - 1] += (w.h[0, hlevel] + w.h[1, hlevel]) / 2
    mem[0] = 0
    return meet, siege


video = {1: 2, 2: 3.8, 3: 5, 4: 6.3, 5: 7, 6: 9, 7: 10, 8: 10, 9: 11}; lv = np.zeros((2, 10)); times = [grown(s, r, lv[k]) for k, r in enumerate((1.0, SLOW)) for s in range(20)]; lv /= 20  # после 5-й минуты в видео всего один матч, поэтому допуск шире
say('волны сходятся около 0:22-0:26, катапульта выходит на 5:00', all(21 < m < 27 and 300 < z < 318 for m, z in times), f'{np.mean([m for m, _ in times]):.0f} с и {times[0][1]:.0f} с')
say('уровни по минутам как в видео', all(abs(lv[0, m - 1] - v) <= (0.7 if m <= 5 else 1.6) for m, v in video.items()), 'у нас ' + ' '.join(f'{v:.1f}' for v in lv[0, :9]) + ', в видео ' + ' '.join(map(str, video.values())))

# --- вещи, руны, ночь, память, другие герои ---
w = fresh(); me = w.h[0]; me[hbase] = 660; me[hD0] = 48; me[hbuild] = 2; me[hreach] = 550; grow(w, 0); one = me.copy(); me[hworth] = 2555; grow(w, 0); two = me.copy(); me[hworth] = 4554; grow(w, 0); less = me[hrange]; me[hworth] = 4555; grow(w, 0)
say('вещи: на старте 582 здоровья и 45 урона, к 2555 золота +16 урона и +45 скорости, Dragon Lance даёт +130 дальности', abs(one[hmax] - 582) < 1 and one[hD] == 45 and one[hrange] == 550 and two[hD] - one[hD] == 16 and two[hmove] - one[hmove] == 45 and me[hrange] - less == 130, f'{one[hmax]:.0f} здоровья, {one[hD]:.0f} урона, выстрел раз в {one[hreload]:.2f} с, потом в {me[hreload]:.2f} с')
def sees(clock, gap, sniper=1, creep=False):
    w = fresh(); w.g[gAGE] = clock; w.h[0, hx] = -gap / 2; w.h[1, hx] = gap / 2; w.h[1, hsniper] = sniper; w.c[HP, 0] = 100 if creep else 0; w.c[X, 0] = gap / 2 - 100; w.k[0, 0] = 0; w.k[1, 0] = -1; w.g[gTOP] = 1; w.h[0, hx] -= 0; look_around(w, 0); look_around(w, 1); return w.h[0, hsee], w.h[1, hsee]
say('ночь: на 1000 Sniper видит, другой герой нет; свой крип рядом с врагом открывает', sees(100, 1000, 0) == (1, 1) and sees(400, 1000, 0)[1] == 0 and sees(400, 1000)[0] == 1 and sees(400, 1500)[0] == 0 and sees(400, 1500, 1, True)[0] == 1)
w = fresh(); w.g[gT] = 121; runes(w); two = w.g[gWATER]; me = w.h[0]; me[hx] = -300; me[hhp] = 300; ok = can_rune(w, 0); room = np.zeros(DESK, np.float32); act(w, 0, NET, always(8), no_trace(), desk(room)); gone = me[haway]; look_around(w, 1); hidden = w.h[1, hsee]; n = 0
while me[haway] and n < 400: w.g[gT] += DT; hero(w, 0); n += 1
say('водная руна: ушёл, врагу не виден, вернулся к реке, +40 здоровья', two == 2 and ok and gone == 1 and hidden == 0 and w.g[gWATER] == 1 and me[hrunes] == 1 and abs(me[hx] + 150) < 30 and 335 < me[hhp] < 380, f'поход {n * DT:.0f} с')
w = fresh(); w.g[gAGE] = 361; runes(w); say('с 6:00 одна сильная руна вместо водных', w.g[gWATER] == 0 and w.g[gPOWER] in (1, 2, 3))
w = fresh(); w.h[0, hx] = -200; w.h[1, hx] = 300; w.h[1, hhp] = w.h[1, hmax] * 0.4; look_around(w, 0); w.h[1, hx] = 5000; w.h[1, hhp] = w.h[1, hmax]; w.g[gT] = 4; look_around(w, 0); f = np.zeros(I); sense(w, 0, f)
say('память: врага не видно, но бот помнит, где он был и сколько было здоровья', f[2] == 0 and abs(f[42] - 0.4) < 1e-6 and abs(f[43] - 0.25) < 1e-6 and abs(f[44] - 0.4) < 1e-6)
def other(seed_from, hunter):  # найти другого героя нужного вида и дать ему волю сети
    for k in range(seed_from, seed_from + 200):
        w = world(mem, ints); reset(w, k, False, -1); h = w.h[1]
        if h[hhunter] == hunter and (h[hjump] > 700 and h[hstun] > 0 if hunter else h[hnuke] > 0): return w
def does(w, mode, gap):
    h = w.h[1]; w.h[0, hx] = 0; h[hx] = gap; h[hstunReady] = h[hjumpReady] = h[hnukeReady] = 0; h[hmana] = 300; look_around(w, 0); look_around(w, 1); room = np.zeros(DESK, np.float32); was = w.h[0, hhp]; act(w, 1, NET, always(mode), no_trace(), desk(room))
    for _ in range(8): w.g[gT] += DT; hero(w, 1)
    return was - w.h[0, hhp], h[hx], w.h[0, hstunTo] > w.g[gT]
a = does(other(1, 1), 4, 200); b = does(other(1, 1), 5, 600); c = does(other(1, 0), 4, 300); w = other(1, 0); w.h[0, hx] = 0; w.h[1, hx] = 400; w.h[1, hmana] = 300; w.h[1, hnukeReady] = 0
for _ in range(300): w.g[gT] += DT; w.h[1, hbrain] = 1; hero(w, 1)
say('другие герои: оглушают, прыгают и бьют магией по решению сети, а сами по себе нет', a[0] > 50 and a[2] and abs(b[1]) < 120 and c[0] > 40 and w.h[0, hhp] == w.h[0, hmax], f'урон {a[0]:.0f} и {c[0]:.0f}, прыгнул с 600 на {abs(b[1]):.0f}')
def hurt(hp, mode):  # что решит бот со здоровьем hp, если сеть выбирает mode
    w = fresh(); w.h[0, hhp] = w.h[0, hmax] * hp; room = np.zeros(DESK, np.float32); act(w, 0, NET, always(mode), no_trace(), desk(room)); return w
say('с малым здоровьем бот сам не убегает: решает сеть', hurt(0.05, 1).h[0, hflee] == 0 and hurt(0.05, 1).h[0, hmode] == 1)
say('сеть решила лечиться: уходит; здоровому это решение недоступно', hurt(0.5, 7).h[0, hflee] == 1 and hurt(0.5, 7).h[0, hmode] == 0 and hurt(0.95, 7).h[0, hflee] == 0)
w = hurt(0.5, 7); room = np.zeros(DESK, np.float32); buf = desk(room); act(w, 0, NET, always(2), tr, buf); still = w.h[0, hflee]; w.h[0, hhp] = w.h[0, hmax] * 0.9; act(w, 0, NET, always(2), tr, buf)
say('вылечился до 85%: возвращается', still == 1 and w.h[0, hflee] == 0 and w.h[0, hmode] == 2)

# --- очки ---
def gain(change):
    w = fresh(); a, b = worth(w, 0) + prize(w, 0), worth(w, 1) + prize(w, 1); change(w)
    return worth(w, 0) + prize(w, 0) - a, worth(w, 1) + prize(w, 1) - b
def dies(w, s): harm(w, s, 1e9, True); w.h[s, hhp] = w.h[s, hmax]  # уже вернулся
def twice(w): dies(w, 1); dies(w, 1)
def trade(w): dies(w, 0); dies(w, 1)
def same(got, want): return np.allclose(got, (want, -want))
say('две смерти врага: +14 и -14', same(gain(twice), 14), str(gain(twice)))
say('башня врага: +14 и -14', same(gain(lambda w: hit_tower(w, 1, 1e9)), 14))
say('размен смертями: 0', same(gain(trade), 0))
def wounds(a, b):  # соперник был с долей здоровья a, стал с b
    w = fresh(); w.h[1, hhp] = w.h[1, hmax] * a; was = worth(w, 0), worth(w, 1); w.h[1, hhp] = w.h[1, hmax] * b; return worth(w, 0) - was[0], worth(w, 1) - was[1]
say('здоровье врага: первая четверть +0.13, последняя +0.47, всё +1, себе столько же в минус; вылечился: обратно', all(np.allclose(wounds(a, b), (v, -v), atol=0.006) for a, b, v in ((1, 0.75, 0.13), (0.25, 0, 0.47), (1, 0, 1), (0, 1, -1))), f'{wounds(1, 0.75)[0]:.2f} и {wounds(0.25, 0)[0]:.2f}')
def quick(clock, fast):  # сколько стоит победа на такой секунде матча
    w = fresh(); w.g[gPAY + 6] = fast; w.g[gAGE] = clock; w.g[gWIN] = 1; return round(prize(w, 0), 6), round(prize(w, 1), 6)
say('быстрая победа: от +10 до +12, поражению столько же в минус; без награды всегда 10', quick(0, 2) == (12, -12) and quick(300, 2) == (11, -11) and quick(600, 2) == (10, -10) and quick(60, 0) == (10, -10))
w = fresh(); w.g[gPAY + 7] = 0.2; a = worth(w, 0); w.h[0, hxp] = 640; b = worth(w, 0), worth(w, 1); w.h[0, hxp] = 900; c = worth(w, 0); w.h[1, hxp] = 900; d = worth(w, 0); w.h[0, hxp] = 99999; e = worth(w, 0)
say('опыт: +0.2 за уровень разницы, поровну ноль, выше 12-го не растёт', abs(b[0] - a - 0.4) < 1e-9 and abs(b[0] + b[1]) < 1e-9 and abs(c - b[0] - 0.1) < 1e-9 and abs(d - a) < 1e-9 and e < 0.2 * 12, f'{b[0] - a:.2f} за два уровня')
w = fresh(); w.g[gPAY + 4] = 3; w.h[1, hhp] = 0; say('у копии могут быть свои очки', abs(worth(w, 0) - 3) < 1e-9)
say('крип: +0.1 и -0.1', same(gain(lambda w: w.h[0].__setitem__(hlast, 1)), 0.1))


# --- целые бои ---
@njit(cache=True)
def many(seeds, a, b, start, out):
    mem = np.zeros(MEM); ints = np.zeros(INTS, np.int64)
    for k in range(len(seeds)):
        w = world(mem, ints); reset(w, seeds[k], True, -1); begin(w, start, 0); play(w, NET, a, NET, b, no_trace())
        o = out[k]; o[0] = w.g[gWIN]; o[1] = w.g[gHOW]; o[2] = w.g[gT] + w.g[gAGE]; o[3] = worth(w, 0) + worth(w, 1); o[4] = prize(w, 0) + prize(w, 1)
        o[5] = w.h[0, hdeaths]; o[6] = w.h[1, hdeaths]; o[7] = w.g[gHP0]; o[8] = w.g[gHP0 + 1]


bold = always(2); out = np.zeros((200, 9)); many(np.arange(200) * 7 + 1, bold, net(3.0), 5, out)
fell = np.where(out[:, 0] == 2, (out[:, 7] == 0) | (out[:, 5] >= 2), np.where(out[:, 0] == 1, (out[:, 8] == 0) | (out[:, 6] >= 2), (out[:, 7:9].min(1) > 0) & (out[:, 5:7].max(1) < 2) & (out[:, 2] > 599.9)))
say('200 боёв: победа только за башню или две смерти, иначе ничья по времени', fell.all(), f'победы {(out[:, 0] == 1).sum()}/{(out[:, 0] == 2).sum()}, ничьих {(out[:, 0] == 0).sum()}')
say('сумма очков двух сторон всегда ноль', np.abs(out[:, 3:5]).max() < 1e-9)

# --- шаг обучения ---
FEAT = F; F = S.CHUNK; shape = (F, 2, CAP); X_ = np.zeros((*shape, VI), np.float32); a = np.zeros(shape, np.uint8); p, adv, ret = (np.zeros(shape, np.float32) for _ in range(3)); t, r = np.zeros(shape), np.zeros(shape); count = np.zeros((F, 2), np.int64)
full = rng.standard_normal(ALL) * 0.05; pool = np.zeros((S.PAST + 2, POLICY), np.float32); pool[:] = np.concatenate([full[:DUEL], full[JEND:]])
cs = (F, 2, CAPC); CX, CV, CA, CP, CI, CADV, cnt = np.zeros((*cs, C, FEAT), np.float32), np.zeros((*cs, C), np.bool_), np.zeros(cs, np.uint8), np.zeros(cs, np.float32), np.zeros(cs, np.int64), np.zeros(cs, np.float32), np.zeros((F, 2), np.int64)
S.roll(np.arange(F) * 977 + 5, pool, full.astype(np.float32), 1, X_, a, p, t, r, adv, ret, count, CX, CV, CA, CP, CI, CADV, cnt, np.zeros((F, MEM)), np.zeros((F, INTS), np.int64), PAY, 0.0, S.HORIZON)
js = to_js(full, FULL_PERM)[DUEL:JEND]; w1 = js[:(VI + 1) * VH].reshape(VH, VI + 1); w2 = js[(VI + 1) * VH:]
def judge(z): c = np.clip(z @ w1[:, :VI].T + w1[:, VI], -3, 3); return (c * (27 + c * c) / (27 + 9 * c * c)) @ w2[:VH] + w2[VH]
off = 0; legal = True
for f, s in zip(*np.nonzero(count)):
    n = count[f, s]; x = X_[f, s, :n + 1].astype(float); v = judge(x); v[n] = 0; keep = np.exp(-np.diff(t[f, s, :n + 1]) / S.HORIZON); d = np.diff(r[f, s, :n + 1]) + keep * v[1:] - v[:-1]
    for i in (0, n // 2, n - 1): off = max(off, abs((np.concatenate([[1], np.cumprod(keep[i:-1] * S.TRACE)]) * d[i:]).sum() - adv[f, s, i]))
    act_ = a[f, s, :n]; legal &= all((x[:n][act_ == m, FREE[m]] > 0).all() for m in range(4, M)) and n < CAP and p[f, s, :n].min() > 0
say('заслуга решений равна сумме по определению', off < 1e-3, f'ошибка {off:.0e} на {count.sum()} решениях')
say('недоступные решения не выбираются, место под запись не кончается', legal, f'решений бить башню {(a[np.arange(CAP) < count[:, :, None]] == 6).sum()}')
n = 300; k = np.flatnonzero((np.arange(CAP) < count[:, :, None]).ravel())[:n]; x = X_.reshape(-1, VI)[k].astype(float); act_ = a.ravel()[k].astype(np.int64); old = p.ravel()[k].astype(float) * 1.03; av = rng.standard_normal(n); rt = rng.standard_normal(n)
g = np.zeros(ALL); S.learn_batch(full, g, x, act_, old, av, rt, 0.01, n)
def loss(w):
    mask = np.ones((n, M), bool); mask[:, 4:] = x[:, FREE[4:]] > 0; bend = lambda c: (lambda c: c * (27 + c * c) / (27 + 9 * c * c))(np.clip(c, -3, 3))
    h = bend(x[:, :I] @ w[:I * H].reshape(I, H) + w[I * H:(I + 1) * H]); o = (I + 1) * H; z = np.where(mask, h @ w[o:o + H * M].reshape(H, M) + w[o + H * M:DUEL], -np.inf)
    lp = z - np.log(np.exp(z).sum(1, keepdims=True)); q = np.exp(lp); ratio = q[np.arange(n), act_] / old; ent = -(q * np.where(mask, lp, 0)).sum(1)
    js = to_js(w, FULL_PERM)[DUEL:JEND]; v = bend(x @ js[:(VI + 1) * VH].reshape(VH, VI + 1)[:, :VI].T + js[:(VI + 1) * VH].reshape(VH, VI + 1)[:, VI]) @ js[-VH - 1:-1] + js[-1]
    return (-np.minimum(ratio * av, np.clip(ratio, 0.8, 1.2) * av) - 0.01 * ent + 0.5 * (v - rt) ** 2).sum()
bad = 0
for i in [*rng.integers(0, DUEL, 25), *rng.integers(DUEL, JEND, 25)]:
    e = np.zeros(ALL); e[i] = 1e-5; bad = max(bad, abs((loss(full + e) - loss(full - e)) / 2e-5 - g[i]) / (1 + abs(g[i])))
say('производные совпадают с проверкой в лоб', bad < 1e-4, f'ошибка {bad:.0e}')
# добивание учится: запись выбора, заслуга и производные
seen = np.arange(CAPC) < cnt[:, :, None]; f, s, k = np.nonzero(seen); ok = np.allclose(CADV[f, s, k], adv[f, s, CI[f, s, k]]) and (CI[f, s, k] < count[f, s]).all() and CP[f, s, k].min() > 0
ok &= all(c == C or CV[i, j, n, c] for i, j, n, c in zip(f, s, k, CA[f, s, k])); say('выбор крипа записан: видимый крип или «ждать», заслуга от своего решения', ok, f'выборов {len(f)}, ждать {100 * (CA[f, s, k] == C).mean():.0f}%')
pick = rng.permutation(len(f))[:60]; cx = CX[f, s, k][pick].astype(float); cv = CV[f, s, k][pick]; ca = CA[f, s, k][pick].astype(int); cp = CP[f, s, k][pick].astype(float) * 1.02; av = rng.standard_normal(len(pick)); w0 = rng.standard_normal(CREEP) * 0.4
def crowd_loss(w):
    B = (FEAT + 1) * Q; O = B + (3 * Q + 1) * Q; W = O + Q + 1; total = 0
    for x, v, act_, old, d in zip(cx, cv, ca, cp, av):
        h = bend(x[v] @ w[:FEAT * Q].reshape(FEAT, Q) + w[FEAT * Q:B]); both = np.concatenate([h, np.tile(h.mean(0), (len(h), 1)), np.tile(np.maximum(h.max(0), -1), (len(h), 1))], 1)
        z = np.append(bend(both @ w[B:B + 3 * Q * Q].reshape(3 * Q, Q) + w[B + 3 * Q * Q:O]) @ w[O:O + Q] + w[O + Q], w[W:W + 2 * Q] @ both[0, Q:] + w[W + 2 * Q])
        lp = z - z.max(); lp -= np.log(np.exp(lp).sum()); ratio = np.exp(lp[len(h) if act_ == C else v[:act_].sum()]) / old; total += -min(ratio * d, np.clip(ratio, 0.8, 1.2) * d) + 0.01 * (np.exp(lp) * lp).sum()
    return total
bend = lambda c: (lambda c: c * (27 + c * c) / (27 + 9 * c * c))(np.clip(c, -3, 3))
gc, _ = S.learn_creeps(w0, cx, cv, ca, cp, av, np.arange(len(pick)), 0.0, 1.0, 0.01); bad = 0
for i in rng.integers(0, CREEP, 60):
    e = np.zeros(CREEP); e[i] = 1e-6; bad = max(bad, abs((crowd_loss(w0 + e) - crowd_loss(w0 - e)) / 2e-6 - gc[i]) / (1 + abs(gc[i])))
say('производные добивания совпадают с проверкой в лоб', bad < 1e-4, f'ошибка {bad:.0e}')
import mid_grow as G
small = rng.standard_normal(G.J0 + CREEP) * 0.4; big = G.full_up(small, -50.0, rng); x0 = rng.random((200, G.VI0)) * 2 - 0.5; x1 = rng.random((200, VI)); x1[:, G.VIEW] = x0; fbig = to_fast(big, FULL_PERM); hh, pp = np.zeros(H), np.zeros(M); worst = 0
def small_net(x):  # прежняя сеть, посчитанная в лоб
    a = (G.I0 + 1) * G.H0; h = bend(small[:a].reshape(G.H0, G.I0 + 1) @ np.append(x[:G.I0], 1)); y = bend(small[G.D0:G.D0 + (G.VI0 + 1) * G.VH0].reshape(G.VH0, G.VI0 + 1) @ np.append(x, 1)); return small[a:G.D0].reshape(G.M0, G.H0 + 1) @ np.append(h, 1), small[G.J0 - G.VH0 - 1:G.J0] @ np.append(y, 1)
judged = np.zeros(200); hid = np.zeros((200, VH)); S.forward(fbig, S.JUDGE, x1, 200, VI, VH, hid); S.bend(hid, 200, VH, hid); S.answers(fbig, hid, 200, judged)
for k in range(200): scores(fbig, x1[k], hh, pp); a, b = small_net(x0[k]); worst = max(worst, np.abs(pp[:G.M0] - a).max(), abs(judged[k] - b))
say('пересадка в большую сеть: решения и оценки судьи те же', worst < 1e-9 and np.array_equal(big[JEND:], small[G.J0:]), f'разница {worst:.0e}')
nets = np.zeros((S.PAST + 2, POLICY), np.float32); nets[0] = nets[1] = net(3.0); jobs = np.array([(0, 1, 5000 + k // 2, k & 1, 0) for k in range(600)]); e = S.exam(jobs, 0.0, nets, np.zeros((600, MEM)), np.zeros((600, INTS), np.int64))
say('у одинаковых сетей поровну', e[:, 0].mean() == 0.5 and abs(e[::2, 0].mean() - 0.5) < 0.1, f'сторона слева {100 * e[::2, 0].mean():.0f}%')
print(f'не прошло: {fails}, {time.time() - t0:.0f} с'); sys.exit(1 if fails else 0)
