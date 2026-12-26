"""Проверка бота без Доты. Нужен пакет lupa: python -m pip install lupa"""
import sys
from pathlib import Path

from lupa.luajit21 import LuaRuntime

sys.stdout.reconfigure(encoding="utf-8")
tests = Path(__file__).resolve().parent
lua = LuaRuntime(encoding="utf-8")
lua.globals().BOTS_DIR = (tests.parent / "bots").as_posix()
lua.globals().TESTS_DIR = tests.as_posix()
lua.globals().print = lambda *a: print(*a, flush=True)
sys.exit(1 if lua.eval("dofile")((tests / "tests.lua").as_posix()) else 0)
