"""Shadow (engine/shadow.py): kinds of move, the book, the fitted habits, and its odds in play."""
import random

import chess
import numpy as np

from engine import shadow as SH


def test_kinds():
    b = chess.Board()
    k = dict(zip(SH.KINDS, SH.kinds(b, chess.Move.from_uci("e2e4"))))
    assert k["pawn"] == 1 and k["capture"] == 0 and k["wing"] == 0
    b = chess.Board("r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 2 4")
    k = dict(zip(SH.KINDS, SH.kinds(b, chess.Move.from_uci("e1g1"))))
    assert k["castle"] == 1 and k["king"] == 0
    k = dict(zip(SH.KINDS, SH.kinds(b, chess.Move.from_uci("b5c6"))))
    assert k["capture"] == 1 and k["trade"] == 1 and k["minor"] == 1
    b.push_uci("b5c6")
    k = dict(zip(SH.KINDS, SH.kinds(b, chess.Move.from_uci("d7c6"))))
    assert k["recapture"] == 1 and k["pawn"] == 1


def test_fit_finds_a_planted_habit():
    # positions where Maia's odds are flat; "you" pick the check twice as often as chance would
    rnd = random.Random(1)
    rows = []
    for _ in range(600):
        n = 6
        lp = np.log(np.full(n, 1 / n))
        F = np.zeros((n, len(SH.KINDS)))
        F[0, SH.KINDS.index("check")] = 1
        y = 0 if rnd.random() < 2 / (2 + n - 1) else rnd.randrange(1, n)
        rows.append((lp, F, y))
    w = SH.fit_weights(rows)
    assert abs(w[SH.KINDS.index("check")] - np.log(2)) < 0.25
    assert np.all(np.abs(np.delete(w, SH.KINDS.index("check"))) < 1e-6)


def test_odds_book_and_habits():
    b = chess.Board()
    prof = {"rating": 1500, "w": [0.0] * len(SH.KINDS), "book": {SH.key(b): {"e2e4": 3, "d2d4": 1}}}
    q = SH.odds(b, {1500: {m: 1 / 20 for m in b.legal_moves}}, prof)
    assert set(q) == {chess.Move.from_uci("e2e4"), chess.Move.from_uci("d2d4")} and abs(q[chess.Move.from_uci("e2e4")] - 0.75) < 1e-9
    # out of book: Maia's odds, leaning on the habit weights (here: loves pawn moves)
    b.push_uci("g1f3")
    w = [0.0] * len(SH.KINDS); w[SH.KINDS.index("pawn")] = 2.0
    prof = {"rating": 1500, "w": w, "book": {}}
    q = SH.odds(b, {1500: {m: 1 / 20 for m in b.legal_moves}}, prof)
    pawn = sum(v for m, v in q.items() if b.piece_type_at(m.from_square) == chess.PAWN)
    assert pawn > 0.9 and abs(sum(q.values()) - 1) < 1e-9
