"""Pressure (engine/pressure.py), future sight's likely line, and piece voices (engine/voices.py)."""
import os
import sys

import chess

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from engine import pressure as PR   # noqa: E402
from engine import voices as VO     # noqa: E402


def answer(moves, best=None):
    """moves: [(uci, {rating: p}, win or None)]"""
    return {"ratings": [1100, 1500, 1900], "best": best,
            "moves": [{"uci": u, "san": u, "p": {str(r): v for r, v in ps.items()}, "win": w} for u, ps, w in moves]}


def test_mix_follows_the_bands():
    a = answer([("e2e4", {1100: 0.2, 1500: 0.5, 1900: 0.8}, None), ("d2d4", {1100: 0.7, 1500: 0.4, 1900: 0.1}, None)])
    low = PR.mix(a, 1100)["moves"][0][0]["uci"]
    high = PR.mix(a, 1900)["moves"][0][0]["uci"]
    assert low == "d2d4" and high == "e2e4"
    # below the lowest band the odds are flatter, above the highest they stay the highest band's
    q900 = PR.mix(a, 500)["moves"][0][1]
    q1100 = PR.mix(a, 1100)["moves"][0][1]
    assert q900 < q1100
    assert abs(PR.mix(a, 2500)["moves"][0][1] - PR.mix(a, 1900)["moves"][0][1]) < 1e-9


def test_pressure_is_the_chance_of_going_wrong():
    # a trap: most players take the bait (loses 40 points), the right move is rarely found
    trap = answer([("a", {1100: 0.8, 1500: 0.75, 1900: 0.6}, 20.0), ("b", {1100: 0.15, 1500: 0.2, 1900: 0.35}, 60.0)], best="b")
    easy = answer([("a", {1100: 0.9, 1500: 0.93, 1900: 0.95}, 55.0), ("b", {1100: 0.05, 1500: 0.05, 1900: 0.04}, 54.0)], best="a")
    pt, pe = PR.pressure(trap, 1500), PR.pressure(easy, 1500)
    assert pt["kind"] == "wdl" and pt["pressure"] >= 70 and pt["top_loss"] == 40.0
    assert pe["pressure"] <= 10 and pe["loss"] < 2
    # stronger players fall for it less
    assert PR.pressure(trap, 1900)["pressure"] < PR.pressure(trap, 1100)["pressure"]


def test_without_verdicts_it_is_the_spread():
    a = answer([("a", {1100: 0.5, 1500: 0.5, 1900: 0.5}, None), ("b", {1100: 0.5, 1500: 0.5, 1900: 0.5}, None)])
    p = PR.pressure(a, 1500)
    assert p["kind"] == "spread" and 45 <= p["pressure"] <= 55


def test_likely_line_and_landscape():
    b = chess.Board()
    book = {chess.Board().fen(): answer([("e2e4", {1100: .6, 1500: .6, 1900: .6}, 54.0), ("d2d4", {1100: .4, 1500: .4, 1900: .4}, 53.0)], best="e2e4")}
    b2 = chess.Board()
    b2.push_uci("e2e4")
    book[b2.fen()] = answer([("e7e5", {1100: .7, 1500: .7, 1900: .7}, 47.0), ("g8f6", {1100: .2, 1500: .2, 1900: .2}, 40.0)], best="e7e5")
    line = PR.likely_line(b, lambda bd: book.get(bd.fen()), 1500, 5)
    assert [x["san"] for x in line] == ["e4", "e5"]
    moves = [chess.Move.from_uci("e2e4"), chess.Move.from_uci("g8f6")]
    land = PR.landscape(b, moves, 1500, lambda bd: book.get(bd.fen()), lambda bd, mv: None)
    assert len(land) == 2
    assert land[0]["white"] == 54.0 and land[1]["white"] == 53.0          # Black's 47 is White's 53
    assert land[1]["cost"] == 7.0 and not land[1]["cliff"]


def test_voices():
    # an outpost knight is proud; a hanging piece is scared; a passed pawn near the end is excited
    b = chess.Board("r1bq1rk1/pp4pp/2p2n2/3pN3/3P4/2P5/PP3PPP/R2QKB1R w KQ - 0 12")
    v = VO.speak(b, chess.E5)
    assert v["piece"] == "knight" and v["mood"] == "proud"
    b = chess.Board("4k3/2r5/8/8/8/8/2N5/4K3 b - - 0 1")
    v = VO.speak(b, chess.C2)
    assert v["mood"] == "scared"
    b = chess.Board("8/3P1k2/8/8/8/8/6K1/8 w - - 0 50")
    v = VO.speak(b, chess.D7)
    assert v["mood"] == "excited" and v["dream"] == "d8"
    # the same piece in the same position always says the same thing
    assert VO.speak(b, chess.D7)["lines"] == v["lines"]
    assert VO.speak(b, chess.E4)["piece"] is None
