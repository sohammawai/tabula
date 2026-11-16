"""Boa's choice (engine/defensive.py): only moves practically as good as the best, safest first."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import chess
import chess.engine
from engine import defensive as D


def line(board, san, w, d, l):
    return {"pv": [board.parse_san(san)], "wdl": chess.engine.PovWdl(chess.engine.Wdl(w, d, l), board.turn)}


def test_prefers_lower_losing_chance_within_tolerance():
    b = chess.Board("r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 6 5")
    lines = [line(b, "d3", 300, 600, 100), line(b, "O-O", 280, 660, 60), line(b, "Bxf7+", 400, 300, 300)]
    assert D.pick(b, lines)["move"] == b.parse_san("O-O")      # same expected score, half the losing chance


def test_never_gives_up_real_value():
    b = chess.Board("r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 6 5")
    lines = [line(b, "d3", 400, 500, 100), line(b, "O-O", 300, 560, 140)]   # 3% worse: not allowed
    assert D.pick(b, lines)["move"] == b.parse_san("d3")


def test_lost_positions_play_the_best_defence():
    b = chess.Board("r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 6 5")
    lines = [line(b, "d3", 0, 100, 900), line(b, "O-O", 0, 100, 890)]
    assert D.pick(b, lines)["move"] == b.parse_san("d3")


if __name__ == "__main__":
    for k, f in list(globals().items()):
        if k.startswith("test_"):
            f()
    print("OK")
