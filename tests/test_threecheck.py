"""Three-check (engine/threecheck.py): positions in both check styles, the fast check test, the game's
end, a set of positions from text, and the engine taking a won third check / not allowing a lost one."""
import os
import random
import sys

import chess

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from engine import threecheck as TC   # noqa: E402

NEEDS_ONE = "rnbqkbnr/ppp2ppp/8/3pp3/4P3/5Q2/PPPP1PPP/RNB1KBNR w KQkq - 0 3 +2+0"


def test_both_check_styles_and_plain_fen():
    a = TC.parse("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 1+3 0 1")      # checks still needed
    b = TC.parse("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1 +2+0")     # checks given
    assert TC.given(a) == (2, 0) == TC.given(b)
    assert TC.given(TC.parse(chess.STARTING_FEN)) == (0, 0)
    assert TC.given(TC.parse("startpos")) == (0, 0)
    try:
        TC.parse("8/8/8/8/8/8/8/8 w - - 0 1")
        assert False, "a board without kings is not a position"
    except ValueError:
        pass


def test_fast_check_test_agrees_with_python_chess():
    rng = random.Random(3)
    for _ in range(60):
        b = chess.Board()
        for _ in range(rng.randint(0, 90)):
            moves = list(b.legal_moves)
            if not moves:
                break
            gives = TC.checker(b)
            for m in moves:
                assert gives(m) == b.gives_check(m), (b.fen(), m.uci())
            b.push(rng.choice(moves))


def test_the_third_check_ends_the_game():
    b = TC.parse(NEEDS_ONE)
    b.push_san("Bb5+")
    assert TC.result(b) == {"result": "1-0", "reason": "three checks"}


def test_a_set_of_positions_from_text():
    items = TC.read_positions("# a comment\nstartpos ; the start\n\nstartpos moves e2e4 e7e5 ; after e4 e5\nnonsense\n"
                              "startpos moves e2e5\n")
    assert [i.get("label") for i in items] == ["the start", "after e4 e5", "", ""]
    assert items[1]["fen"].startswith("rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w")
    assert "error" in items[2] and "illegal" in items[3]["error"]


def test_engine_takes_the_third_check():
    res = TC.analyse(NEEDS_ONE, seconds=0, nodes=3000, multipv=1, prefer="tabula")
    best = res["lines"][0]
    assert best["win"] == 1
    b = TC.parse(NEEDS_ONE)
    b.push_uci(best["uci"])
    assert TC.result(b)["result"] == "1-0"
    assert res["verdict"] == "White wins in 1"


def _allows_check(b, mv):
    b.push(mv)
    try:
        return any(b.gives_check(m) for m in b.legal_moves)
    finally:
        b.pop()


def test_engine_does_not_allow_a_losing_third_check():
    # Black has given two checks: any check loses for White. Some moves allow one, some do not.
    fens = ["4k3/8/8/q7/8/8/3P4/4K2R w K - 0 1 +0+2", "r3k3/8/8/8/8/2n5/P7/R3K3 w - - 0 1 +0+2",
            "4k3/8/8/8/1b6/8/3P1P2/4K3 w - - 0 1 +0+2"]
    for f in fens:
        b = TC.parse(f)
        safe = [m for m in b.legal_moves if not _allows_check(b, m)]
        assert safe, f
        res = TC.analyse(b, seconds=0, nodes=4000, multipv=1, prefer="tabula")
        mv = chess.Move.from_uci(res["lines"][0]["uci"])
        assert mv in safe, (f, mv.uci())


def test_verdict_words():
    tcb = TC.parse("startpos")
    assert TC.verdict({"lines": [{"cp": 10, "win": None}]}, tcb).startswith("Equal")
    assert TC.verdict({"lines": [{"cp": 250, "win": None}]}, tcb) == "White is clearly better (+2.5)"
    black = TC.parse("startpos moves e2e4")
    assert TC.verdict({"lines": [{"cp": None, "win": 3}]}, black) == "Black wins in 3"
