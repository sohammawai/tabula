"""Obvious moves (engine/obvious.py): recaptures, mate, free pieces, the only move, escapes from check."""
import os
import sys

import chess

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from engine import obvious as OBV   # noqa: E402


def board(sans):
    b = chess.Board()
    for s in sans.split():
        b.push_san(s)
    return b


def test_recapture():
    lab = OBV.label(board("e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nxd4"))
    assert lab["san"] == "Qxd4" and lab["label"] == "Recapture"


def test_a_losing_recapture_is_not_obvious():
    # Black's knight takes on d4; taking back with the queen loses her to the e5 pawn
    b = chess.Board("4k3/8/2n5/4p3/3P4/8/8/3QK3 b - - 0 1")
    b.push_san("Nxd4")
    assert OBV._see(b, chess.Move.from_uci("d1d4")) < 0
    assert OBV.tags(b).get("d1d4") is None


def test_mate_in_one_wins_over_everything():
    lab = OBV.label(board("e4 e5 Qh5 Nc6 Bc4 Nf6"))
    assert lab["san"] == "Qxf7#" and lab["label"] == "Mate"


def test_only_legal_move():
    b = chess.Board("k7/8/8/8/8/8/1q6/K7 w - - 0 1")      # the queen on b2 checks: Kxb2 is the only move
    assert [m.uci() for m in b.legal_moves] == ["a1b2"]
    assert OBV.label(b)["san"] == "Kxb2"


def test_free_piece():
    b = chess.Board("4k3/8/8/3n4/8/8/8/3QK3 w - - 0 1")
    lab = OBV.label(b)
    assert lab["san"] == "Qxd5" and lab["label"] == "Free piece"


def test_only_move_from_stockfish_evals():
    b = chess.Board()
    evals = {"e2e4": {"win": 80.0}, "d2d4": {"win": 40.0}}
    assert OBV.tags(b, None, evals).get("e2e4") == "Only move"


def test_every_rating_agrees():
    b = chess.Board()
    mv = chess.Move.from_uci("e2e4")
    pol = {r: {mv: 0.9, chess.Move.from_uci("d2d4"): 0.1} for r in (1100, 1500, 1900)}
    assert OBV.label(b, pol)["label"] == "Everyone"
    pol[1500] = {mv: 0.6, chess.Move.from_uci("d2d4"): 0.4}
    assert OBV.label(b, pol) is None
