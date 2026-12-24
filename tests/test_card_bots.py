"""How the bots of Spell Chess on the PC choose a card (engine/cards.py, Brain.decide): the card is judged together with the move it is
played for, and that move is handed on. Needs Stockfish."""
import random

import chess
import pytest

import engine.cards as CR


@pytest.fixture(scope="module")
def brain():
    from engine.teacher import find_stockfish
    path = find_stockfish()
    if not path:
        pytest.skip("Stockfish is not installed")
    b = CR.Brain(lambda _: path)
    b.ev(chess.Board(), True, 0.05)                                      # (the first question waits for the program to start)
    yield b
    for e in b.engs.values():
        e.quit()


def ask(brain, fen, *hand, **k):
    random.seed(7)
    r = brain.decide(fen, list(hand), k.pop("energy", 6), budget=k.pop("budget", 3.0), **k)
    return r, [chess.Move.from_uci(u) for u in r.get("plan") or []]


def twice(fen, plan):
    """The two moves of a Haste, one after the other; what they take."""
    b, took = chess.Board(fen), []
    for m in plan:
        assert m in b.legal_moves
        took.append(b.piece_type_at(m.to_square))
        b.push(m)
        assert len(took) == 2 or not b.is_check()                       # (a check would end the turn)
        b.turn, b.ep_square = not b.turn, None
    return took


@pytest.mark.parametrize("fen, prize", [
    ("rnb1kbnr/pppp1ppp/8/4p3/4P2q/2N5/PPPP1PPP/R1BQKBNR w KQkq - 2 3", chess.QUEEN),        # g3 is nothing much, but then the queen falls
    ("r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w KQkq - 0 5", None),         # a piece at least
])
def test_haste_finds_the_pair(brain, fen, prize):
    r, plan = ask(brain, fen, "haste")
    assert r["card"] == "haste" and len(plan) == 2
    took = twice(fen, plan)
    assert prize in took if prize else any(t and t != chess.PAWN for t in took), (r, took)


def test_haste_is_kept_when_two_moves_win_nothing(brain):
    r, _ = ask(brain, chess.STARTING_FEN, "haste", energy=3)
    assert r["card"] is None
    r, _ = ask(brain, "rnbqkbnr/ppp1pppp/8/3p4/6Q1/4P3/PPPP1PPP/RNB1KBNR b KQkq - 1 2", "haste", energy=3)       # (the queen falls anyway)
    assert r["card"] is None


def test_a_rule_card_comes_with_its_capture(brain):
    # the bishop on d5 is guarded by a pawn, by a rook or by a pawn and a rook
    r, plan = ask(brain, "6k1/5ppp/4p3/3b4/8/8/5PPP/3Q2K1 w - - 0 1", "frost")
    assert r["card"] == "frost" and r["sel"] == {"sq": "e6"} and [m.uci() for m in plan] == ["d1d5"]
    r, plan = ask(brain, "3r2k1/5ppp/8/3n4/8/8/5PPP/3R2K1 w - - 0 1", "aegis")
    assert r["card"] == "aegis" and r["sel"] == {"sq": "d1"} and [m.uci() for m in plan] == ["d1d5"]
    r, plan = ask(brain, "3r2k1/5ppp/4p3/3b4/8/8/5PPP/3Q2K1 w - - 0 1", "ceasefire")
    assert r["card"] == "ceasefire" and [m.uci() for m in plan] == ["d1d5"]


def test_a_board_card_finds_its_square(brain):
    # Banish the bishop that holds everything together; the pawn that Knighting turns into a fork
    r, plan = ask(brain, "6k1/5ppp/8/8/3b4/8/8/3R2K1 b - - 0 1".replace(" b ", " w "), "banish")
    assert r["card"] == "banish" and r["sel"] == {"sq": "d4"} and not plan
    fen = "r3k3/8/2P5/8/8/8/5PPP/6K1 w - - 0 1"
    r, _ = ask(brain, fen, "knighting")
    assert r["card"] is None or r["sel"] == {"sq": "c6"}


def test_nothing_is_played_that_cannot_be(brain):
    """Random positions and hands: the card is one of the hand and affordable, its squares are allowed, its moves can be played."""
    rnd, seen = random.Random(3), set()
    b = chess.Board()
    for k in range(60):
        moves = list(b.legal_moves)
        if not moves or b.is_game_over():
            b = chess.Board()
            continue
        b.push(rnd.choice([m for m in moves if b.is_capture(m)] or moves) if rnd.random() < 0.4 else rnd.choice(moves))
        if k % 6 != 5 or b.is_game_over():
            continue
        hand = rnd.sample([c for c in CR.CARDS if c not in ("counter", "mine", "mirror")], 5)
        energy, col = rnd.randint(1, 6), "w" if b.turn else "b"
        r = brain.decide(b.fen(), hand, energy, budget=0.8, thr=20)
        c = r["card"]
        if not c:
            continue
        seen.add(c)
        assert c in hand and CR.CARDS[c]["cost"] <= energy
        if c in CR.BOARD_CARDS:
            assert CR.apply(b.fen(), c, col, r["sel"]).get("fen")
        elif c == "frost":
            assert r["sel"]["sq"] in CR.targets(b.fen(), c, col)["squares"]
        elif c == "aegis":
            assert b.color_at(chess.parse_square(r["sel"]["sq"])) == b.turn
        if r["plan"]:
            assert chess.Move.from_uci(r["plan"][0]) in b.legal_moves
    assert seen
