"""Why this move (engine/explain.py): the sentence builders, on positions where the answer is known."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import chess

from engine import explain as X


def line(board, sans):
    b, pv = board.copy(), []
    for s in sans:
        m = b.parse_san(s)
        pv.append(m)
        b.push(m)
    return pv


def test_material_story_counts_whole_exchanges():
    b = chess.Board("r1bqkbnr/pppp1ppp/2n5/4p3/3PP3/5N2/PPP2PPP/RNBQKB1R b KQkq - 0 3")
    s = X.material_story(b, line(b, ["exd4", "Nxd4", "Nxd4", "Qxd4"]))
    assert s["net"] == 0 and sorted(s["won"]) == [chess.PAWN, chess.KNIGHT] and X.gain_phrase(s) is None
    # a line cut off right after a capture is followed to the end of the exchange
    s = X.material_story(b, line(b, ["exd4", "Nxd4", "Nxd4", "Qxd4"]), plies=3)
    assert s["net"] == 0


def test_gain_and_loss_phrases():
    assert X.gain_phrase({"net": 3, "won": [chess.KNIGHT], "lost": [], "promo": 0, "when": 1}) == "wins a knight"
    assert X.gain_phrase({"net": 9, "won": [chess.QUEEN], "lost": [], "promo": 0, "when": 1}) == "wins the queen"
    assert X.gain_phrase({"net": 2, "won": [chess.ROOK], "lost": [chess.BISHOP], "promo": 0, "when": 2}).startswith("wins the exchange")
    assert X.gain_phrase({"net": 3, "won": [chess.KNIGHT, chess.BISHOP], "lost": [chess.KNIGHT], "promo": 0, "when": 2}) == "wins a bishop"
    assert X.gain_phrase({"net": 0, "won": [chess.KNIGHT], "lost": [chess.BISHOP], "promo": 0, "when": 1}) is None
    assert X.loss_phrase({"net": -3, "won": [], "lost": [chess.BISHOP], "promo": 0, "when": 0}) == "loses a bishop"
    assert X.loss_phrase({"net": -4, "won": [chess.ROOK], "lost": [chess.QUEEN], "promo": 0, "when": 0}) == "loses the queen for a rook"
    assert X.trade_phrase({"net": 0, "won": [chess.QUEEN], "lost": [chess.QUEEN], "promo": 0, "when": 1}) == "trades queens"
    assert X.trade_phrase({"net": 0, "won": [chess.KNIGHT], "lost": [chess.BISHOP], "promo": 0, "when": 1}) == "trades a bishop for a knight"


def facts(fen, san):
    b = chess.Board(fen)
    return [t for _, t in X.board_facts(b, b.parse_san(san))]


def test_board_facts():
    # the classic knight fork on c7: king and rook
    assert "forks the king and rook" in facts("r3k2r/ppp2ppp/8/3N4/8/8/PPP2PPP/R3K2R w KQkq - 0 1", "Nxc7+")
    assert "develops the knight" in facts(chess.STARTING_FEN, "Nf3")
    assert "takes space in the centre" in facts(chess.STARTING_FEN, "e4")
    assert any(f.startswith("castles") for f in facts("r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4", "O-O"))
    assert "is checkmate" in facts("6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1", "Rd8#")
    assert "puts the rook on the open file" in facts("6k1/pp3ppp/8/8/8/8/PP3PPP/R5K1 w - - 0 1", "Rd1")
    # a bishop attacked by a pawn steps away
    assert "moves the bishop out of danger" in facts("rnbqkbnr/pp2pppp/8/2pp4/2B1P3/8/PPPP1PPP/RNBQK1NR w KQkq - 0 3", "Bb5+")
    assert any(f.startswith("pushes the passed pawn") for f in facts("8/8/4k3/8/3P4/8/8/4K3 w - - 0 1", "d5+"))


def P(board, sans, win, mate=None):
    pv = line(board, sans)
    return {"move": pv[0], "pv": pv, "win": win, "mate": mate}


def test_compose_best_move_says_what_it_wins():
    b = chess.Board("r3k2r/ppp2ppp/8/3N4/8/8/PPP2PPP/R3K2R w KQkq - 0 1")
    best = P(b, ["Nxc7+", "Kd7", "Nxa8", "Rxa8"], 92.0)
    r = X.compose(b, best["move"], best, best)
    assert r["verdict"] == "best" and r["best"] is None
    assert r["headline"] == "Nxc7+ forks the king and rook."
    assert r["also"][0] == "Wins a rook and a pawn for a knight in 2 moves."


def test_compose_blunder_names_the_loss_and_the_better_move():
    b = chess.Board("r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3")
    best = P(b, ["g6", "Qf3", "Nf6"], 50.0)
    blunder = P(b, ["Nf6", "Qxf7#"], 0.0, mate=-1)
    r = X.compose(b, blunder["move"], blunder, best)
    assert r["verdict"] == "blunder" and "allows checkmate in 1" in r["headline"] and r["problem"] == "allows checkmate in 1"
    assert r["best"]["san"] == "g6" and any("Better was g6" in t for t in r["also"])


def test_walking_into_mate_is_a_blunder_even_when_already_lost():
    # both moves score about 0%, but only one of them is mated by force
    b = chess.Board("rn1qkbnr/ppp2p1p/3p2p1/4N3/2B1P1b1/2N5/PPPP1PPP/R1BQK2R b KQkq - 0 5")
    best = P(b, ["dxe5", "Qxg4"], 0.7)
    played = P(b, ["Bxd1", "Bxf7+", "Ke7", "Nd5#"], 0.0, mate=-2)
    r = X.compose(b, played["move"], played, best)
    assert r["verdict"] == "blunder" and r["headline"] == "Bxd1 is a blunder: it allows checkmate in 2."
    assert X.verdict(3.0, False) == "good" and X.verdict(7.0, False) == "inaccuracy" and X.verdict(12.0, False) == "mistake"


def test_threat_is_named_when_the_move_stops_it():
    b = chess.Board("r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3")
    best = P(b, ["g6", "Qf3", "Nf6"], 50.0)
    r = X.compose(b, best["move"], best, best, threat={"uci": "h5f7", "san": "Qxf7#", "why": "is checkmate"})
    assert "stops the threat of Qxf7#" in " ".join([r["headline"]] + r["also"])


def test_taking_back_is_not_called_a_win():
    b = chess.Board("r1bqkbnr/pppp1ppp/2n5/4p3/3PP3/5N2/PPP2PPP/RNBQKB1R b KQkq - 0 3")
    b.push_san("exd4")
    best = P(b, ["Nxd4", "Nxd4", "Qxd4"], 55.0)
    r = X.compose(b, best["move"], best, best, recapture=(chess.D4, chess.PAWN))
    assert "takes back on d4" in r["headline"] and "wins" not in r["headline"]


if __name__ == "__main__":
    for k, f in list(globals().items()):
        if k.startswith("test_"):
            f()
    print("OK")
