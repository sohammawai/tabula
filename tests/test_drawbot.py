"""Truce (engine/drawbot.py): the draws it can take at once, and spotting a repetition."""
import os
import sys

import chess

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from engine import drawbot as DRAW   # noqa: E402


def test_a_stalemating_move_is_a_draw_at_once():
    b = chess.Board("k7/8/1Q6/8/8/8/8/7K w - - 0 1")
    assert DRAW._instant_draw(b, chess.Move.from_uci("b6b5")) is None
    # Qc7 leaves Black's king on a8 with no move and not in check: stalemate
    b2 = chess.Board("k7/8/2Q5/8/8/8/8/7K w - - 0 1")
    assert DRAW._instant_draw(b2, chess.Move.from_uci("c6c7")) == "stalemate"


def test_taking_the_last_piece_is_a_draw():
    b = chess.Board("8/8/8/4k3/8/8/3n4/4K3 w - - 0 1")
    assert DRAW._instant_draw(b, chess.Move.from_uci("e1d2")) == "insufficient material"


def test_a_third_repetition_is_a_draw_and_a_second_is_spotted():
    b = chess.Board()
    for u in "g1f3 g8f6 f3g1 f6g8 g1f3 g8f6 f3g1".split():
        b.push_uci(u)
    assert DRAW._repeats(b, chess.Move.from_uci("f6g8"))
    assert DRAW._instant_draw(b, chess.Move.from_uci("f6g8")) == "repetition"
