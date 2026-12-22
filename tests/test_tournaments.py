"""Tournaments: the rules (static/features/tourcore.js, run with node) and the human-like opponents'
use of the clock (engine/humanbot.py)."""
import os
import random
import shutil
import subprocess
import sys

import chess
import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from engine import humanbot as HB   # noqa: E402


@pytest.mark.skipif(not shutil.which("node"), reason="node is not installed")
def test_tourcore_rules():
    r = subprocess.run(["node", os.path.join(ROOT, "tests", "tourcore.test.js")], capture_output=True, text=True, timeout=120)
    assert r.returncode == 0, r.stderr or r.stdout


def test_think_time_is_human():
    rnd = random.Random(1)
    b = chess.Board()
    assert HB.think_time(b, {chess.Move.from_uci("e2e4"): 0.5}, None, 0, rnd) == 0.0          # no clock: no waiting
    opening = [HB.think_time(b, {chess.Move.from_uci("e2e4"): 0.5, chess.Move.from_uci("d2d4"): 0.4}, 300, 2, rnd) for _ in range(50)]
    b2 = chess.Board("r1bq1rk1/pp2bppp/2n1pn2/2pp4/3P4/2PBPN2/PP1N1PPP/R1BQ1RK1 w - - 0 9")
    hard = [HB.think_time(b2, {chess.Move.from_uci("d4c5"): 0.2, chess.Move.from_uci("e3e4"): 0.2}, 300, 2, rnd) for _ in range(50)]
    assert sum(hard) / 50 > 2 * sum(opening) / 50          # harder, later positions take longer
    short = [HB.think_time(b2, {chess.Move.from_uci("d4c5"): 0.2}, 8, 0, rnd) for _ in range(50)]
    assert max(short) < 1.5                                  # short of time: quick
    assert all(t <= 45 for t in hard)
