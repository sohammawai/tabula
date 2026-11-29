"""Mr. Brilliant's rules (engine/brilliant.py). The same rules live in static/app.js;
sacrifice_amount was cross-checked against the JavaScript on 6,000 random moves."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import chess

from engine import brilliant as B


def sac(fen, san):
    b = chess.Board(fen)
    return B.sacrifice_amount(b, b.parse_san(san))


def test_sacrifices():
    italian = "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 6 5"
    assert sac(italian, "Bxf7+") == 2                     # bishop for a pawn
    assert sac(italian, "O-O") < 2
    assert sac("r2qkbnr/ppp2ppp/2np4/4p3/2B1P1b1/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 2 5", "Nxe5") >= 2   # Legal's mate idea
    assert sac("rnbqkb1r/pppppppp/5n2/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 1 2", "Qh5") == 9          # just hangs the queen


def test_already_hanging_is_not_a_sacrifice():
    # the knight on c6 is attacked by d5 before Black moves: a quiet move that leaves it is not a sacrifice
    fen = "r1bq1rk1/bpp2ppp/p1n5/3P2N1/3p4/2PQB3/PP3PPP/RN3RK1 b - - 1 12"
    assert sac(fen, "g6") == 0 and sac(fen, "Re8") == 0
    assert sac(fen, "Qxg5") >= 2                          # but giving the queen for a knight is


def test_brilliant_rule():
    b = chess.Board("r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 6 5")
    bxf7, castle = b.parse_san("Bxf7+"), b.parse_san("O-O")
    assert B.is_brilliant(b, bxf7, before=58, after=57, best=castle)       # sound and within 2%
    assert not B.is_brilliant(b, bxf7, before=58, after=54, best=castle)   # costs 4%: only "Good"
    assert not B.is_brilliant(b, bxf7, before=97, after=97, best=bxf7)     # already winning
    assert not B.is_brilliant(b, bxf7, before=48, after=47, best=bxf7)     # worse than equal after it
    assert not B.is_brilliant(b, castle, before=58, after=58, best=castle) # not a sacrifice


def test_steering_towards_a_sacrifice():
    b = chess.Board("r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 6 5")
    line = [b.parse_san("d3")]
    b2 = b.copy(); b2.push(line[0]); line.append(b2.parse_san("d6")); b2.push(line[1]); line.append(b2.parse_san("Bxf7+"))
    assert B.upcoming_sacrifice(b, line) == 3              # his very next move would be the sacrifice
    assert B.upcoming_sacrifice(b, line[:2]) == 0
    assert B.flair(b, line[0], line) > B.flair(b, b.parse_san("a3"), [b.parse_san("a3")])


def _info(board, sans, win):
    """A MultiPV line for `board` with the given SAN moves and a win chance (%) for the mover."""
    b, pv = board.copy(), []
    for s in sans:
        m = b.parse_san(s)
        pv.append(m)
        b.push(m)
    w = int(win * 10)
    return {"pv": pv, "wdl": chess.engine.PovWdl(chess.engine.Wdl(w, 0, 1000 - w), board.turn)}


def test_avoids_trades_when_it_costs_nothing():
    b = chess.Board()
    for s in ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6"]:
        b.push_san(s)
    trade = _info(b, ["Bxc6", "dxc6", "Nxe5", "Qd4"], 52.0)         # a bishop for a knight, then more
    keep = _info(b, ["Ba4", "Nf6", "O-O", "Be7"], 51.7)             # same position, pieces still on
    assert B.material_left(b, keep["pv"]) > B.material_left(b, trade["pv"])
    got = B.keep_pieces(b, [trade, keep])
    assert got and got["san"] == "Ba4" and got["best_san"] == "Bxc6" and got["loss"] <= B.KEEP_LOSS
    # not when the trade is clearly better, nor when the position is lost
    assert B.keep_pieces(b, [trade, _info(b, ["Ba4", "Nf6", "O-O", "Be7"], 49.0)]) is None
    assert B.keep_pieces(b, [_info(b, ["Bxc6", "dxc6", "Nxe5", "Qd4"], 12.0), _info(b, ["Ba4", "Nf6", "O-O", "Be7"], 11.9)]) is None
    # and a repetition he may not play is not a way to keep the pieces
    assert B.keep_pieces(b, [trade, keep], exclude=[keep["pv"][0]]) is None


def test_budget():
    main, ver = B.budget(movetime=3.0)
    assert main.time == 3.0 and abs(ver(3).time - 0.8) < 1e-9
    main, ver = B.budget(time_left=60.0, inc=0.6)
    assert 3.0 < main.time < 4.0 and ver(1).time <= 60 / 16 + 1e-9
    main, ver = B.budget(nodes=3000)
    assert main.nodes == 3000 and ver(2).nodes == 1200


def test_stockfish_style_uses_deep_scores():
    import asyncio
    b = chess.Board("r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 6 5")

    class Search:
        async def analyse(self, board, limit, root_moves, game, multipv=None):
            if multipv:
                return [_info(b, ["Bxf7+"], 58), _info(b, ["Nxe5"], 57)]
            san = b.san(root_moves[0])
            return _info(b, [san], self.scores[san])

    async def run():
        search = Search()
        for style, scores, expected in [
            ("balanced", {"Bxf7+": 57, "Nxe5": 57.8}, "Nxe5"),
            ("precise", {"Bxf7+": 57, "Nxe5": 56.2}, "O-O"),
            ("bold", {"Bxf7+": 56.2, "Nxe5": 55}, "Bxf7+"),
        ]:
            search.scores = scores
            result = await B.pick_sf(search, b, _info(b, ["O-O"], 58), None, None, steer=False, tuning=style)
            assert b.san(result["move"]) == expected
    asyncio.run(run())


if __name__ == "__main__":
    for k, f in list(globals().items()):
        if k.startswith("test_"):
            f()
    print("OK")
