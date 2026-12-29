# Подключать первым, до numba. Numba не замечает, что поменялся соседний файл, и молча берёт старую сборку.
# Поэтому у каждого варианта правил и обучения своя папка сборки: поменялся файл, поменялась и папка.
import hashlib, os, sys
assert 'numba' not in sys.modules, 'mid_cache нужно подключить раньше numba'
here = os.path.dirname(os.path.abspath(__file__)); mark = hashlib.md5()
for name in ('mid_map.py', 'mid_fast.py', 'mid_steps.py'):
    with open(os.path.join(here, name), 'rb') as f: mark.update(f.read())
mark.update(os.environ.get('MID_MAP', '').encode())
os.environ['NUMBA_CACHE_DIR'] = os.path.join(here, '__pycache__', 'mid-' + mark.hexdigest()[:10])
