# Пересаживает бота с линии на карту, ничего не теряя: python mid_grow.py ../mid-max.json mid-map.json
# Новые нейроны сначала молчат, новые входы ни на что не влияют, поэтому в прежней обстановке бот решает точно как раньше.
# Шаг учёбы 0.002 вместо 0.0005: на карте почти всё новое, а по замерам 29.12 с таким шагом он учится новому намного быстрее и ничего не портит.
# Новые решения «влево» и «вправо» он сначала пробует редко, дальше учится сам.
import mid_cache
import json, os, sys
import numpy as np
import mid_steps as S
from mid_fast import *

I0, H0, M0, VH0 = 49, 64, 9, 64; VI0 = 2 * I0 + 3; D0 = (I0 + 1) * H0 + (H0 + 1) * M0; J0 = D0 + (VI0 + 1) * VH0 + VH0 + 1; RARE = 0.02
VIEW = np.array([*range(I0), *(I + np.arange(I0)), 2 * I, 2 * I + 1, 2 * I + 2])  # куда переехали входы судьи


def layer_up(w, cells, was, new_cells, now, where, rng):  # строка нейрона: веса входов и сдвиг
    old = np.asarray(w, float).reshape(cells, was + 1); new = np.zeros((new_cells, now + 1)); new[:cells, where] = old[:, :-1]; new[:cells, -1] = old[:, -1]
    if new_cells > cells and rng is not None: new[cells:, :-1] = rng.standard_normal((new_cells - cells, now)) * 0.7 / np.sqrt(now)
    return new.ravel()


def duel_up(w, bias, rng=None):
    a = (I0 + 1) * H0; out = layer_up(w[a:D0], M0, H0, M, H, np.arange(H0), None).reshape(M, H + 1); out[M0:, -1] = bias; out = out.ravel()
    return np.concatenate([layer_up(w[:a], H0, I0, H, I, np.arange(I0), rng), out])


def full_up(w, bias, rng):
    a, b = D0, D0 + (VI0 + 1) * VH0; last = np.zeros(VH + 1); last[:VH0] = w[b:b + VH0]; last[-1] = w[J0 - 1]
    return np.concatenate([duel_up(w[:D0], bias, rng), layer_up(w[a:b], VH0, VI0, VH, VI, VIEW, rng), last, w[J0:]])


def policy_up(w, bias): return np.concatenate([w[:CREEP], duel_up(w[CREEP:], bias)])  # в файле сначала добивание


def main():
    sys.stdout.reconfigure(encoding='utf-8'); S.full_speed(); here = os.path.dirname(os.path.abspath(__file__)); at = lambda p: os.path.join(here, p); out = at(sys.argv[2])
    if os.path.exists(out): raise SystemExit(f'{sys.argv[2]} уже есть, не трогаю')
    with open(at(sys.argv[1]), encoding='utf8') as f: s = json.load(f)
    assert len(s['net']) == J0 + CREEP and len(s['champ']) == D0 + CREEP; rng = np.random.default_rng(5); net = np.array(s['net'])
    # Какой сдвиг дать новому решению, чтобы сначала выбирать его с вероятностью RARE: играем немного и смотрим на оценки остальных.
    w = to_fast(full_up(net, -1e6, rng), FULL_PERM); nets = np.zeros((S.PAST + 2, POLICY), np.float32); nets[:] = S.policy(w); z = S.Room()
    S.roll(np.arange(S.CHUNK) * 91 + 7, nets, w.astype(np.float32), 1, z.X, z.A, z.P, z.TM, z.R, z.ADV, z.RET, z.count, z.CX, z.CV, z.CA, z.CP, z.CI, z.CADV, z.cnt, z.mem, z.ints, PAY, -3.0, 180.0)
    x = z.X[np.arange(CAP) < z.count[:, :, None]].astype(float); x = x[::9][:20000, :I0]; bend = lambda c: (lambda c: c * (27 + c * c) / (27 + 9 * c * c))(np.clip(c, -3, 3))

    def bias(d):
        a = (I0 + 1) * H0; one = d[:a].reshape(H0, I0 + 1); two = d[a:D0].reshape(M0, H0 + 1); q = bend(x @ one[:, :I0].T + one[:, I0]) @ two[:, :H0].T + two[:, H0]
        free = np.ones_like(q, bool); free[:, 4:] = x[:, FREE[4:M0]] > 0; return float(np.median(np.log(np.where(free, np.exp(q), 0).sum(1))) + np.log(RARE))
    short = lambda a: [float(f'{v:.6g}') for v in a]; grown = lambda p: short(policy_up(np.array(p), bias(np.array(p)[CREEP:])))
    rng = np.random.default_rng(5); full = full_up(net, bias(net[:D0]), rng); now = grown(np.concatenate([net[J0:], net[:D0]])); setup = dict(s['setup'], rate=2e-3); old_log = dict(s['log'][-1])
    new = dict(gen=s['gen'], best=s['gen'], weights=now, champ=now, net=short(full), turns=0, old=[grown(o) for o in s['old']], log=[old_log], snaps=[now], setup=setup, base=grown(s['base']), base_gen=s['base_gen'])
    with open(out, 'w', encoding='utf8') as f: json.dump(new, f, separators=(',', ':'), allow_nan=False)
    print(f"{sys.argv[2]}: шаг {s['gen']}, весов было {len(net)}, стало {len(full)}, прежних версий {len(new['old'])}, влево и вправо сначала ходит с вероятностью {RARE} каждое")


if __name__ == '__main__': main()
