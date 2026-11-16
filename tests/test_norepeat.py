"""Bots don't repeat positions (server.repeating_moves / fresh_roots)."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import chess
import server


def test_repeating_moves_found():
    b = chess.Board()
    for u in ["g1f3", "g8f6", "f3g1", "f6g8", "g1f3", "g8f6"]:
        b.push_uci(u)
    rep = server.repeating_moves(b)                      # White: Ng1 brings back a position seen before
    assert chess.Move.from_uci("f3g1") in rep and chess.Move.from_uci("e2e4") not in rep
    roots, rep2 = server.fresh_roots(b, {"norepeat": True})
    assert chess.Move.from_uci("f3g1") not in roots and rep2 == rep
    assert server.fresh_roots(b, {}) == (None, [])


def test_no_repetition_no_restriction():
    assert server.fresh_roots(chess.Board(), {"norepeat": True}) == (None, [])


def test_repetition_only_when_losing():
    import asyncio
    import chess.engine
    b = chess.Board()
    for u in ["g1f3", "g8f6", "f3g1", "f6g8", "g1f3", "g8f6"]:
        b.push_uci(u)
    rep = server.repeating_moves(b)
    info = lambda w, d, l, mv: {"pv": [mv], "wdl": chess.engine.PovWdl(chess.engine.Wdl(w, d, l), b.turn)}

    class Eng:                                           # the repetition is a dead draw
        async def analyse(self, board, limit, root_moves=None, game=None):
            return info(0, 1000, 0, root_moves[0])

    lim = chess.engine.Limit(time=1.0)
    run = lambda best: asyncio.run(server.repetition_if_losing(Eng(), b, rep, best, lim, "t"))
    e4 = chess.Move.from_uci("e2e4")
    assert run(info(300, 500, 200, e4)) is None          # fine (55%): keep playing
    assert run(info(100, 500, 400, e4)) is None          # worse (35%) but not losing: keep playing
    assert run(info(0, 200, 800, e4)) == rep[0]          # losing (10%): take the draw


if __name__ == "__main__":
    for k, f in list(globals().items()):
        if k.startswith("test_"):
            f()
    print("OK")
