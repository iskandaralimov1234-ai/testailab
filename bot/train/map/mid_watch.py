# Экран бота на карте: python mid_watch.py, потом открыть http://localhost:8775
# Матч играет сам симулятор (mid_fast.py), страница только показывает запись. Файл обучения читает и ничего в нём не меняет.
import mid_cache
import glob, json, os, sys, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse
import numpy as np
from numba import njit
from mid_fast import *
from mid_fast import tick as advance
from mid_steps import full_speed
from mid_map import NX, NY, RAMPS

PORT = 8775; here = os.path.dirname(os.path.abspath(__file__)); 
FILE = lambda: max((f for f in glob.glob(os.path.join(here, 'mid-*.json')) if 'before' not in f), key=os.path.getmtime)  # тот, что пишется сейчас
EVERY = 3; MOST = int(GAME / DT / EVERY) + 5; ZONES, SHOTS = 6, 6
SHOW = np.array([hx, hhp, hmax, hmana, hmanaMax, hlevel, hcharges, hlast, hdeny, hkills, hworth, hsh, hhs, hult, hmode, hflee, haim, hcast, hflask, hsniper, hitem, hy])


@njit(cache=True)
def film(seed, start, body, a, kind, b, hs, gs, cs, zs, ss):  # играет матч и записывает кадр каждые EVERY тиков
    mem = np.zeros(MEM); ints = np.zeros(INTS, np.int64); w = world(mem, ints); reset(w, seed, kind != RULES and not body, -1); begin(w, start, 0)
    room = np.zeros(DESK, a.dtype); buf = desk(room); tr = no_trace(); g = w.g; tick = 0; n = 0
    while True:
        over = g[gWIN] != 0 or g[gAGE] + g[gT] >= GAME
        if (tick % EVERY == 0 or over) and n < len(gs):
            t = g[gT]
            for s in range(2):
                for k in range(len(SHOW)): hs[n, s, k] = w.h[s, SHOW[k]]
                hs[n, s, len(SHOW)] = max(0.0, w.h[s, hultReady] - t); hs[n, s, len(SHOW) + 1] = max(0.0, w.h[s, hdead] - t)
                m = int(g[gNS0 + s]); ss[n, s, :, 1] = 0
                for k in range(min(m, SHOTS)): ss[n, s, k, 0] = w.s[s, k, 0] - t; ss[n, s, k, 1] = w.s[s, k, 1] + 10  # цели -2, -3, -4 станут 8, 7, 6, крипы от 10
            gs[n, 0] = g[gAGE] + t; gs[n, 1] = g[gHP0]; gs[n, 2] = g[gHP1]; gs[n, 3] = g[gTW0]; gs[n, 4] = g[gTW1]; gs[n, 5] = g[gWIN]; gs[n, 6] = g[gHOW]; gs[n, 7] = g[gRUNE]; gs[n, 8] = g[gRUNE + 1]
            for i in range(N): cs[n, i, 0] = w.c[X, i]; cs[n, i, 1] = w.c[HP, i] if i < g[gTOP] else 0; cs[n, i, 2] = w.c[MAX, i]; cs[n, i, 3] = w.k[0, i]; cs[n, i, 4] = w.c[Y, i]
            for k in range(min(int(g[gNZ]), ZONES)): z = w.z[k]; zs[n, k, 0] = 1 + z[zSIDE]; zs[n, k, 1] = z[zX]; zs[n, k, 2] = z[zRAD]; zs[n, k, 3] = z[zFROM] <= t; zs[n, k, 4] = z[zY]
            n += 1
        if over: break
        advance(w, tick, NET, a, kind, b, tr, buf); tick += 1
    mem[0] = 0; room[0] = 0; ints[0] = 0  # память боя нужна до конца, иначе Numba освободит её раньше
    return n


seen, state, lock = 0, None, threading.Lock()


def load():
    global seen, state
    try:
        name = FILE(); at = os.stat(name).st_mtime
        if at != seen:
            with open(name, encoding='utf8') as f: state = json.load(f)
            seen = at
    except (OSError, ValueError): pass  # файл как раз пишется: показываем прежнее
    return state


def match(s, me, foe, body):
    fast = lambda i: to_fast(s['snaps'][i], POLICY_PERM).astype(np.float32)
    a = fast(me); kind = RULES if foe < 0 else NET; b = a if foe < 0 else fast(foe)
    hs, gs, cs = np.zeros((MOST, 2, len(SHOW) + 2)), np.zeros((MOST, 9)), np.zeros((MOST, N, 5)); zs, ss = np.zeros((MOST, ZONES, 5)), np.zeros((MOST, 2, SHOTS, 2))
    n = film(int(np.random.default_rng().integers(1 << 31)), 0, body, a, kind, b, hs, gs, cs, zs, ss); r = lambda v, d=1: np.round(v, d).tolist()
    return dict(heroes=r(hs[:n]), world=r(gs[:n], 2), creeps=[[[int(i), *map(int, c[i])] for i in np.flatnonzero(c[:, 1] > 0)] for c in cs[:n]],
                zones=[[list(map(int, q)) for q in z if q[0]] for z in zs[:n]], shots=[[[round(q[0], 2), int(q[1])] for q in side if q[1]] for f in ss[:n] for side in f])


class Page(BaseHTTPRequestHandler):
    def log_message(self, *a): pass

    def do_GET(self):
        url = urlparse(self.path); q = {k: v[0] for k, v in parse_qs(url.query).items()}
        with lock:
            s = load(); kind, code = 'application/json', 200
            if url.path == '/':
                with open(os.path.join(here, 'mid_watch.html'), 'rb') as f: body = f.read()
                kind = 'text/html'
            elif url.path == '/map': body = json.dumps(dict(nx=NX, ny=NY, cell=CELL, x0=X0, y0=Y0, tall=TALL.ravel().tolist(), wall=WALL.ravel().tolist(), runes=RUNES.tolist(), ramps=[r[:4] for r in RAMPS])).encode()
            elif not s: body, code = b'{}', 503
            elif url.path == '/state': body = json.dumps(dict(log=s['log'], steps=[p['gen'] for p in s['log']], best=s['best'], age=max(0, __import__('time').time() - seen))).encode()
            elif url.path == '/match':
                last = len(s['snaps']) - 1; me = min(max(int(q.get('me', last)), 0), last); foe = min(int(q.get('foe', me)), last); body = json.dumps(match(s, me, foe, int(q.get('body', 0))), separators=(',', ':')).encode()
            else: body, code = b'{}', 404
        self.send_response(code); self.send_header('Content-Type', kind + '; charset=utf-8'); self.send_header('Cache-Control', 'no-store'); self.send_header('Content-Length', str(len(body))); self.end_headers()
        try: self.wfile.write(body)
        except ConnectionError: pass


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8'); full_speed(); print(f'http://localhost:{PORT}', flush=True); ThreadingHTTPServer(('127.0.0.1', PORT), Page).serve_forever()
