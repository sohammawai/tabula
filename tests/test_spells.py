"""Spell Chess between two people (engine/spells.py): every card, what each player may know, and whole games at random.

    .venv\\Scripts\\python -m pytest -q tests/test_spells.py
"""
import asyncio
import json
import os
import random
import re

import chess
import pytest

from test_accounts import Browser, _seat, _until, site  # noqa: F401 (a fixture)
from test_hall import Tab

from engine import online as ONL
from engine import spells as SP

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def game(fen=None, w=(), b=(), tempo=6, timed=True):
    g = SP.SpellGame(timed, random.Random(1))
    if fen:
        g.b = chess.Board(fen)
        assert g.b.is_valid(), fen
    for c, hand in (("w", w), ("b", b)):
        g.sides[c].hand, g.sides[c].tempo = list(hand), tempo
    return g


def cast(g, card, **sel):
    me = g.turn()
    sel = {k.strip("_"): v for k, v in sel.items()}
    return g.cast(me, g.sides[me].hand.index(card), card, sel)


def aim(g, card, first=None):
    me = g.turn()
    return set(g.aim(me, g.sides[me].hand.index(card), card, first)["squares"])


def test_costs_match_the_page():
    s = open(os.path.join(HERE, "static", "cardset.js"), encoding="utf-8").read()
    page = {m[0]: m[1:] for m in re.findall(r'^    (\w+):\s*\{ name: "([^"]+)", cost: (\d), rarity: "(\w+)", need: (?:"(\w+)"|null)', s, re.M)}
    assert set(page) == set(SP.CARDS) | {"timewarp"}
    for c, (cost, rarity, need) in SP.CARDS.items():
        assert page[c] == (SP.NAMES[c], str(cost), rarity, need or ""), c


def test_beginning():
    for seed in range(200):
        g = SP.SpellGame(False, random.Random(seed))
        for P in g.sides.values():
            assert len(set(P.hand)) == 3 and P.tempo == 2 and "hourglass" not in P.hand
            assert min(SP.CARDS[c][0] for c in P.hand) <= 2 and all(SP.CARDS[c][1] != "legendary" for c in P.hand)


def test_one_card_a_turn_and_tempo():
    g = game(w=["channel", "scry", "banish"], tempo=2)
    with pytest.raises(ValueError, match="6 Tempo"):
        cast(g, "banish", sq="b8")
    cast(g, "channel")
    assert g.sides["w"].tempo == 4
    with pytest.raises(ValueError, match="One card"):
        cast(g, "scry")
    with pytest.raises(ValueError, match="own turn"):
        g.cast("b", 0, "x", {}) if g.sides["b"].hand else g.sides["b"].hand.append("scry") or g.cast("b", 0, "scry", {})
    with pytest.raises(ValueError, match="isn't in your hand"):
        g.cast("w", 0, "banish", {})
    g.push("e2e4")
    assert g.sides["b"].tempo == 3 and g.sides["w"].tempo == 4
    g.push("d7d5"); assert g.sides["w"].tempo == 5
    g.push("e4d5"); assert g.sides["w"].tempo == 6                      # a capture gives one


def test_draw_every_third_turn_and_chain():
    g = game(tempo=0)
    for k, u in enumerate(["g1f3", "g8f6", "f3g1", "f6g8", "b1c3", "b8c6"]):
        g.push(u)
    assert len(g.sides["w"].hand) == 0 or g.sides["w"].turns == 4
    assert len(g.sides["w"].hand) == 1 and len(g.sides["b"].hand) == 1
    g = game(w=["channel"] * 3, tempo=0)
    for mine, theirs in (("g1f3", "g8f6"), ("f3g1", "f6g8")):
        cast(g, "channel"); g.push(mine); g.push(theirs)
    assert g.sides["w"].tempo == 6 and g.sides["w"].chain == 2
    g.sides["w"].tempo = 0
    cast(g, "channel")
    assert g.sides["w"].tempo == 3 and g.sides["w"].chain == 0 and g.events[-1]["chain"]


def test_frost():
    g = game(w=["frost"])
    assert aim(g, "frost") == {f + "7" for f in "abcdefgh"} | {"b8", "g8"}
    cast(g, "frost", sq="g8")
    g.push("e2e4")
    assert not any(u.startswith("g8") for u in g.legal())
    with pytest.raises(ValueError, match="frozen"):
        g.push("g8f6")
    g.push("e7e5"); g.push("d2d4")
    assert "g8f6" in g.legal()                                          # one turn only


def test_frost_never_leaves_a_side_without_a_move():
    g = game("7k/8/8/8/8/8/r7/6K1 w - - 0 1", w=["blizzard"])
    cast(g, "blizzard", sq="a2")
    g.push("g1f1")
    assert all(u.startswith("h8") for u in g.legal())
    g = game("k7/P7/1K6/8/8/7p/8/8 w - - 0 1", w=["frost"])
    cast(g, "frost", sq="h3")
    g.push("b6a6")                                                      # the frozen pawn has the only move
    assert g.legal() == ["h3h2"]


def test_shields_follow_and_castle():
    g = game("4k3/8/8/3p4/8/2N5/8/4K2R w K - 0 1", w=["aegis"])
    cast(g, "aegis", sq="c3")
    g.push("c3e4")
    assert "d5e4" in g.legal() and g.view("b")["spell"]["rules"] == [] and g.view("w")["spell"]["rules"]          # (nobody tells Black)
    with pytest.raises(ValueError, match="shielded"):
        g.push("d5e4")
    assert "d5e4" not in g.legal() and [r["sq"] for r in g.view("b")["spell"]["rules"]] == ["e4"]                 # (run into it: now it is known)
    g = game("4k3/8/8/8/8/3b4/8/4K2R w K - 0 1", w=["aegis"])
    cast(g, "aegis", sq="h1")
    g.push("e1f2")                                                      # (castling goes through the bishop's line)
    g = game("4k3/8/7b/8/8/8/8/R3K3 w Q - 0 1", w=["phalanx"])
    with pytest.raises(ValueError, match="next to your king"):
        cast(g, "phalanx")
    g = game("4k3/8/8/6b1/8/8/8/R3K3 w Q - 0 1", w=["aegis"])
    cast(g, "aegis", sq="a1")
    g.push("a1d1")
    assert g.rules[0]["sq"] == chess.D1 and "g5d8" in g.legal()


def test_shield_and_en_passant():
    g = game("4k3/8/8/8/3p4/8/4P3/4K3 w - - 0 1", w=["aegis"])
    cast(g, "aegis", sq="e2")
    g.push("e2e4")
    with pytest.raises(ValueError, match="shielded"):
        g.push("d4e3")
    assert "d4e3" not in g.legal()


def test_ceasefire_and_silence():
    g = game("4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1", w=["ceasefire", "silence"], b=["scry"])
    cast(g, "ceasefire"); g.push("e1e2")
    assert "d5e4" not in g.legal()
    g.push("d5d4")
    cast(g, "silence"); g.push("e2e1")
    with pytest.raises(ValueError, match="silenced"):
        cast(g, "scry")
    g.push("e8e7"); g.push("e1e2")
    cast(g, "scry")


def test_haste():
    g = game(w=["haste"], b=[])
    cast(g, "haste")
    g.push("e2e4")
    assert g.turn() == "w" and g.jumps[1].split()[1] == "w"
    g.push("d2d4")
    assert g.turn() == "b" and g.by == "ww" and g.sides["b"].turns == 1 and g.sides["w"].turns == 1
    g = game("4k3/8/8/8/8/8/8/R3K3 w - - 0 1", w=["haste"])
    cast(g, "haste"); g.push("a1a8")                                    # check: no second move
    assert g.turn() == "b" and "check" in g.events[-1]["what"]


def test_what_binds_you_lasts_through_a_second_move():
    g = game("4k3/8/8/3p4/4P3/8/8/R3K3 b - - 0 1", w=["haste"], b=["frost"])
    cast(g, "frost", sq="a1")
    g.push("e8e7")
    cast(g, "haste")
    g.push("e1e2")
    assert g.turn() == "w" and not any(u.startswith("a1") for u in g.legal())


def test_board_cards():
    g = game(w=["swap"]); cast(g, "swap", a="a1", b="b1")
    assert g.b.piece_at(chess.A1).symbol() == "N" and not g.b.has_queenside_castling_rights(True) and g.turn() == "w" and 0 in g.jumps
    g = game(w=["blink"])
    assert aim(g, "blink") == {"a1", "b1", "c1", "f1", "g1", "h1"}
    assert aim(g, "blink", "b1") == {f + r for f in "abcdefgh" for r in "34"}
    cast(g, "blink", from_="b1", to="e4")
    assert g.b.piece_at(chess.E4).symbol() == "N"
    g = game("4k3/pppppppp/8/8/8/8/PPPPP3/4K3 w - - 0 1", w=["reinforce"])
    assert aim(g, "reinforce") == {"f2", "g2", "h2"}
    g = game("4k3/8/8/P7/8/8/8/4K3 w - - 0 1", w=["knighting"]); cast(g, "knighting", sq="a5")
    assert g.b.piece_at(chess.A5).symbol() == "N"
    g = game("4k3/8/8/P7/8/8/p7/4K3 w - - 0 1", w=["sabotage"]); cast(g, "sabotage", sq="a2")
    assert not g.b.piece_at(chess.A2)
    g = game(w=["banish"]); cast(g, "banish", sq="g8")
    assert not g.b.piece_at(chess.G8)
    g = game("8/P7/4k3/8/8/8/8/4K3 w - - 0 1", w=["ascend"]); cast(g, "ascend", sq="a7")
    assert g.b.piece_at(chess.A8).symbol() == "Q"
    g = game(w=["rally"]); cast(g, "rally")
    assert g.b.pieces(chess.PAWN, True) == chess.SquareSet(chess.BB_RANK_3)


def test_a_card_that_is_refused_is_not_spent():
    g = game("4k3/8/8/8/8/8/r7/4K2R w - - 0 1", w=["blink", "frost", "mine"])
    for card, sel in (("blink", {"from": "h1", "to": "h8"}), ("blink", {"from": "h1"}), ("blink", None), ("frost", {"sq": "e8"}), ("frost", {"sq": "z9"}), ("mine", {"sq": "a2"}), ("mine", {"sq": 5})):
        with pytest.raises(ValueError):
            g.cast("w", g.sides["w"].hand.index(card), card, sel)
    for i in (-1, 9, "0", None, True, 1.0):
        with pytest.raises(ValueError):
            g.cast("w", i, "blink", {"from": "h1", "to": "h2"})
    assert g.sides["w"].hand == ["blink", "frost", "mine"] and g.sides["w"].tempo == 6 and not g.events and not g.sides["w"].played


def test_mine():
    g = game(w=["mine"])
    cast(g, "mine", sq="f6"); g.push("e2e4"); g.push("g8f6")
    assert not g.b.piece_at(chess.F6) and not g.mines and g.turn() == "w" and g.events[-1]["boom"] and g.sans[-1] == "Nf6"
    # a king kicks it away
    g = game("4k3/8/8/8/8/8/8/R3K3 w - - 0 1", w=["mine"])
    cast(g, "mine", sq="e7"); g.push("a1a2"); g.push("e8e7")
    assert g.b.piece_at(chess.E7) and not g.mines
    # a piece that covers its king stays, and so does its owner's king
    g = game("4k3/8/2n5/8/8/8/8/3R1K2 w - - 0 1", w=["mine"])
    cast(g, "mine", sq="e7"); g.push("d1e1")
    assert g.b.is_check()
    g.push("c6e7")
    assert g.b.piece_at(chess.E7).symbol() == "n" and "doesn't go off" in g.events[-1]["what"]
    # the piece that would give mate is gone, and so is the mate
    g = game("6k1/5ppp/8/8/8/8/8/R5K1 b - - 0 1", b=["mine"])
    cast(g, "mine", sq="a8"); g.push("h7h6"); g.push("a1a8")
    assert g.over is None or g.over["why"] == "not enough material"
    assert g.sans[-1] == "Ra8"


def lay(g, *mines):
    """Mines on the board as if they had been set earlier: "w e4" is one of White's on e4."""
    for m in mines:
        g.mines.append({"owner": m[0], "sq": chess.parse_square(m[2:])})


def left(g):
    return sorted(f"{x['owner']} {chess.square_name(x['sq'])}" for x in g.mines)


def test_blink_onto_a_mine():
    """A piece that teleports onto a mine is destroyed like one that walks there."""
    g = game(w=["blink", "frost"])
    lay(g, "b e4", "b c3")
    cast(g, "blink", from_="b1", to="e4")
    assert g.b.piece_at(chess.E4) is None and g.b.piece_at(chess.B1) is None and left(g) == ["b c3"]
    assert g.turn() == "w" and g.sides["w"].played and g.over is None and g.jumps[0] == g.b.fen()           # (still White's turn: a move is due)
    card, mine = g.events[-2:]
    assert (card["id"], card["c"], card["sqs"]) == ("blink", "w", ["b1", "e4"])
    assert (mine["id"], mine["c"], mine["sqs"], mine["what"]) == ("mine", "b", ["e4"], "on e4 destroys the knight") and mine["sprung"] and mine["boom"]
    assert chess.Board(mine["was"]).piece_at(chess.E4).symbol() == "N"                                      # (the page shows it land first)
    for pov in ("w", "b", "spectator"):
        assert g.view(pov)["spell"]["events"][-1] == mine and g.view(pov)["rows"][4][4] == ""
    g.push("e2e4"); assert g.b.piece_at(chess.E4).symbol() == "P" and g.turn() == "b"
    # one's own mine is no danger, and stays where it is
    g = game(w=["blink"]); lay(g, "w e4"); cast(g, "blink", from_="b1", to="e4")
    assert g.b.piece_at(chess.E4).symbol() == "N" and left(g) == ["w e4"]
    # the other side's mine is not given away before the card is played
    g = game(w=["blink"]); lay(g, "b e4")
    assert "e4" in aim(g, "blink", "b1") and "e4" not in json.dumps(g.view("w")["spell"])


def test_other_cards_that_bring_a_piece_onto_a_mine():
    g = game("4k3/pppppppp/8/8/8/8/PPPPP3/4K3 w - - 0 1", w=["reinforce"]); lay(g, "b g2")
    cast(g, "reinforce", sq="g2")
    assert g.b.piece_at(chess.G2) is None and not g.mines and g.events[-1]["what"] == "on g2 destroys the pawn"
    g = game(w=["rally"]); lay(g, "b a3", "b d3", "w e3", "b h4")
    cast(g, "rally")
    assert g.b.pieces(chess.PAWN, True) == chess.SquareSet(chess.BB_RANK_3) - chess.SquareSet([chess.A3, chess.D3]) and left(g) == ["b h4", "w e3"]
    booms = [e for e in g.events if e.get("boom")]
    assert len(booms) == 2 and chess.Board(booms[0]["was"]).pieces(chess.PAWN, True) == chess.SquareSet(chess.BB_RANK_3)
    g = game("8/P7/4k3/8/8/8/8/4K3 w - - 0 1", w=["ascend"]); lay(g, "b a8"); cast(g, "ascend", sq="a7")
    assert g.b.piece_at(chess.A8) is None and g.events[-1]["what"] == "on a8 destroys the queen" and g.over["why"] == "not enough material"


def test_castling_onto_a_mine():
    g = game("4k3/8/8/8/8/8/P7/4K2R w K - 0 1"); lay(g, "b f1"); g.push("e1g1")
    assert g.b.piece_at(chess.F1) is None and g.b.piece_at(chess.G1).symbol() == "K" and not g.mines and g.sans == ["O-O"] and g.events[-1]["what"] == "on f1 destroys the rook"
    g = game("4k3/8/8/8/8/8/P7/R3K3 w Q - 0 1", w=["aegis"]); lay(g, "b c1", "b d1"); cast(g, "aegis", sq="a1"); g.push("e1c1")
    assert g.b.piece_at(chess.C1).symbol() == "K" and g.b.piece_at(chess.D1).symbol() == "R" and not g.mines
    assert [e["what"] for e in g.events[-2:]] == ["on c1 is kicked away by the king", "on d1 goes off, but the shield saves the rook"]


def test_a_shield_withstands_a_mine():
    """Aegis, then a step onto a mine: the piece lives, the mine is used up, and the shield still holds on their turn."""
    g = game("4k3/8/8/3p4/8/2N5/8/4K3 w - - 0 1", w=["aegis"]); lay(g, "b e4")
    cast(g, "aegis", sq="c3"); g.push("c3e4")
    e = g.events[-1]
    assert g.b.piece_at(chess.E4).symbol() == "N" and not g.mines and e["sprung"] and e["held"] and "boom" not in e and e["what"] == "on e4 goes off, but the shield saves the knight"
    assert "d5e4" not in g.legal() and g.sans == ["Ne4"]
    # for that one turn: the next mine takes it
    g.push("e8e7"); lay(g, "b g5"); g.push("e4g5")
    assert g.b.piece_at(chess.G5) is None and g.events[-1]["boom"]
    # the shield has to be on the piece that steps there
    g = game("4k3/8/8/3p4/8/2N5/3P4/4K3 w - - 0 1", w=["aegis"]); lay(g, "b e4"); cast(g, "aegis", sq="d2"); g.push("c3e4")
    assert g.b.piece_at(chess.E4) is None
    # Phalanx shields every piece beside the king
    g = game("4k3/8/8/8/8/8/3BP3/4K3 w - - 0 1", w=["phalanx"]); lay(g, "b g5"); cast(g, "phalanx"); g.push("d2g5")
    assert g.b.piece_at(chess.G5).symbol() == "B"


def test_mines_that_do_not_go_off():
    # a piece that covers its king stays, after a card as after a move
    g = game("4k3/8/8/8/8/8/4r3/K1N5 b - - 0 1"); g.push("e2e1"); g.sides["w"].hand, g.sides["w"].tempo = ["blink"], 6
    lay(g, "b d1"); g.b = chess.Board("4k3/8/8/8/8/8/8/K1N1r3 w - - 0 1")
    cast(g, "blink", from_="c1", to="d1")
    assert g.b.piece_at(chess.D1).symbol() == "N" and not g.mines and g.events[-1]["what"] == "on d1 doesn't go off: the knight covers its king"
    # a card can't give check, and neither can the mine it sets off: it is still the same side's turn
    g = game("4k3/8/8/8/4N3/8/8/K3R3 w - - 0 1", w=["blink"]); lay(g, "b e3"); cast(g, "blink", from_="e4", to="e3")
    assert g.b.piece_at(chess.E3).symbol() == "N" and not g.b.was_into_check() and g.events[-1]["what"] == "on e3 doesn't go off: the knight covers the other king"
    # after a move the other king may well be in check from the piece behind
    g = game("4k3/8/8/8/4N3/8/8/K3R3 w - - 0 1"); lay(g, "b g5"); g.push("e4g5")
    assert g.b.is_check() and g.sans == ["Ng5+"] and g.b.piece_at(chess.G5) is None


def test_a_mine_that_leaves_no_move_ends_the_game():
    r = ONL.create("friend", "spell", [180, 2], "w", "Ann"); r.join(None, "Ben")
    g = r.game; g.b = chess.Board("7k/8/8/8/8/8/5q2/1N5K w - - 0 1"); g.sides["w"].hand, g.sides["w"].tempo = ["blink"], 6; lay(g, "b e4")
    r.card("w", 0, "blink", {"from": "b1", "to": "e4"})
    assert r.result == {"winner": None, "why": "stalemate"} and r.snapshot("b")["result"] and r.running is None
    with pytest.raises(ValueError, match="over"):
        r.move("w", "h1h2")


def test_counterspell_and_mirror():
    g = game(w=["sabotage", "scry"], b=["counter", "mirror"])
    g.push("e2e4"); cast(g, "counter")
    assert g.view("w")["spell"]["events"] == [{"n": 1, "c": "b", "id": "card", "what": "", "sqs": [], "ply": 1}] and g.view("b")["spell"]["events"][0]["id"] == "counter"
    g.push("e7e5")
    cast(g, "sabotage", sq="a7")
    assert g.b.piece_at(chess.A7) and g.sides["w"].tempo == 1 and g.events[-1]["fizzled"] and not g.sides["b"].counter
    heard = g.view("b")["spell"]["events"][-1]
    assert heard["fizzled"] and heard["id"] == "card" and g.view("w")["spell"]["events"][-1]["id"] == "sabotage"           # (that it was cancelled, not what it was)
    g.push("d2d4")
    with pytest.raises(ValueError, match="copy"):
        cast(g, "mirror")                                               # the card that fizzled can't be copied
    g.push("a7a6")
    cast(g, "scry")
    assert g.view("w")["spell"]["sees"]["hand"] == g.sides["b"].hand
    g.push("a2a3")
    assert g.view("w")["spell"]["sees"] is not None
    cast(g, "mirror")
    assert g.sides["b"].scry and g.events[-1]["as"] == "scry"
    g.push("b7b6")
    assert g.view("w")["spell"]["sees"] is None


def test_small_cards():
    g = game(w=["siphon"]); g.sides["w"].tempo = 1; cast(g, "siphon")
    assert (g.sides["w"].tempo, g.sides["b"].tempo) == (2, 4)
    g = game(w=["siphon"]); g.sides["b"].tempo = 0
    with pytest.raises(ValueError, match="no Tempo"):
        cast(g, "siphon")
    g = game(w=["recall", "scry", "scry", "swap", "frost"]); cast(g, "recall")
    assert len(g.sides["w"].hand) == 5
    g = game("4k3/8/8/8/8/8/8/r3K3 w - - 0 1", w=["spyglass", "foresight"])
    with pytest.raises(ValueError, match="in check"):
        cast(g, "spyglass")
    cast(g, "foresight")
    g = game(w=["hourglass"]); assert cast(g, "hourglass") == {"seconds": 30}


def test_what_the_other_side_is_told():
    g = game(w=["mine", "frost"], b=["swap", "scry"])
    cast(g, "mine", sq="e5")
    for pov in ("b", "spectator"):
        t = json.dumps({k: v for k, v in g.view(pov)["spell"].items() if k != "hand"})
        assert "e5" not in t and '"mine"' not in t and "frost" not in t
        assert g.view(pov)["spell"]["sides"]["w"] == {"tempo": None, "cards": 1, "traps": None, "played": True, "draw": 2}
        assert [e["id"] for e in g.view(pov)["spell"]["events"]] == ["card"]
    assert g.view("w")["spell"]["sides"]["w"]["tempo"] == 4 and g.view("w")["spell"]["sides"]["w"]["traps"] == 1 and g.view("w")["spell"]["sides"]["b"]["tempo"] is None
    assert [c["id"] for c in g.view("b")["spell"]["hand"]] == ["swap", "scry"] and g.view("spectator")["spell"]["hand"] == []
    assert g.view("w")["spell"]["mines"] == ["e5"]


def test_mate_and_the_room():
    r = ONL.create("friend", "spell", [180, 2], "w", "Ann")
    _, tok = r.join(None, "Ben")
    for s, u in (("w", "f2f3"), ("b", "e7e5"), ("w", "g2g4"), ("b", "d8h4")):
        r.game.mines.clear(); r.move(s, u)
    assert r.result == {"winner": "b", "why": "checkmate"} and r.snapshot("w")["spell"]["sees"]
    with pytest.raises(ValueError):
        r.card("w", 0, r.game.sides["w"].hand[0], {})
    r.ask_rematch("w"); assert r.ask_rematch("b") and r.game.moves == [] and r.result is None
    with pytest.raises(ValueError, match="take-backs"):
        r.ask("w", "takeback")
    with pytest.raises(ValueError, match="two screens"):
        ONL.create("local", "spell", None, "w", "Ann")
    s = ONL.create("friend", "standard", None, "w", "Ann"); s.join(None, "Ben")
    with pytest.raises(ValueError, match="no cards"):
        s.card("w", 0, "frost", {})


def test_clock_with_haste_and_hourglass():
    r = ONL.create("friend", "spell", [60, 0], "w", "Ann"); r.join(None, "Ben")
    P = r.game.sides["w"]; P.hand, P.tempo = ["haste", "hourglass"], 6
    r.move("w", "e2e4"); r.move("b", "e7e5")
    assert r.running == "w"
    r.card("w", 0, "haste", {}); r.move("w", "d2d4")
    assert r.running == "w" and r.game.turn() == "w"
    r.move("w", "g1f3"); assert r.running == "b"
    r.move("b", "a7a6"); r.card("w", 0, "hourglass", {})
    assert 85_000 < r.left("w") <= 90_000


@pytest.mark.parametrize("kind", [SP.SpellGame, SP.MineGame])
@pytest.mark.parametrize("seed", range(12))
def test_random_games(seed, kind):
    """Whole games with random cards: every position legal, every player with a move, nothing negative, nothing leaked."""
    rng = random.Random(seed)
    for _ in range(6):
        g = kind(True, rng)
        while not g.over and len(g.moves) < 160:
            me = g.turn(); P = g.sides[me]
            if rng.random() < .8:
                for i in rng.sample(range(len(P.hand)), len(P.hand)):
                    c = P.hand[i]
                    if g.why_not(me, c):
                        continue
                    before = (list(P.hand), P.tempo, g.b.fen())
                    try:
                        a = g.aim(me, i, c); sel = {}
                        if a["need"] == "two":
                            f = rng.choice(a["squares"]); t = rng.choice(g.aim(me, i, c, f)["squares"])
                            sel = {"a": f, "b": t} if a["as"] == "swap" else {"from": f, "to": t}
                        elif a["squares"]:
                            sel = {"sq": rng.choice(a["squares"])}
                        g.cast(me, i, c, sel)
                    except ValueError:
                        assert before == (P.hand, P.tempo, g.b.fen())
                        continue
                    break
                assert g.turn() == me and not g.b.was_into_check()
                assert all(g.b.color_at(x["sq"]) in (None, x["owner"] == "w") for x in g.mines)                 # (no mine lasts under an enemy piece)
                assert all(r["sq"] is None or g.b.piece_at(r["sq"]) for r in g.rules)
                if g.over:                                                                                      # (a mine under the card's piece left no move)
                    assert any(e.get("boom") and e["ply"] == len(g.moves) for e in g.events)
                    break
            assert g.legal()
            while True:
                n = len(g.legal())
                try:
                    g.push(rng.choice(g.legal())); break
                except ValueError as x:                                  # (a shield: tried once, it is known, and there is another move)
                    assert "shielded" in str(x) and 0 < len(g.legal()) < n
            assert g.b.king(True) is not None and g.b.king(False) is not None and not g.b.was_into_check()
            assert not g.b.pawns & (chess.BB_RANK_1 | chess.BB_RANK_8)
            assert all(g.b.color_at(x["sq"]) in (None, x["owner"] == "w") for x in g.mines)
            for P in g.sides.values():
                assert 0 <= P.tempo <= 6 and len(P.hand) - (P.hand.count("mine") if g.FREE else 0) <= g.HOLD
            assert len(g.by) == len(g.moves) == len(g.sans)
            for r in g.rules:
                assert r["sq"] is None or g.b.piece_at(r["sq"])
            seen = g.view("w")["spell"]
            assert g.over or all(e["c"] == "w" or e.get("sprung") or (e["id"] == "card" and not e["what"] and not e["sqs"]) for e in seen["events"])
            assert g.over or (seen["sides"]["b"]["tempo"] is None and seen["sides"]["b"]["traps"] is None) or g.sides["w"].scry
            assert g.over or all(r["side"] == "b" or r["kind"] != "aegis" or r in [{"kind": "aegis", "sq": chess.square_name(x["sq"]), "side": "w"} for x in g.rules if x.get("met")] for r in seen["rules"])
        # the page rebuilds every position from the moves and the jumps
        b = chess.Board(); jumps = dict(g.view("w")["jumps"])
        for k in range(len(g.moves) + 1):
            if k:
                b.push_uci(g.moves[k - 1])
            if k in jumps:
                b = chess.Board(jumps[k])
        assert b.fen() == g.b.fen()


def test_minefield():
    """A Mine to begin with and after every two moves, for both, for the whole game; no Tempo and no limit."""
    g = SP.MineGame(False, random.Random(3))
    shuffle = ("h2h3", "h7h6", "h3h4", "h6h5", "a2a3", "a7a6", "a3a4", "a6a5", "g2g3", "g7g6", "g3g4", "g6g5", "f2f3", "f7f6", "f3f4", "f6f5")
    had = {"w": [], "b": []}
    for u in shuffle:
        me = g.turn(); had[me].append(g.sides[me].hand.count("mine"))
        told = g.view(me)["spell"]["sides"][me]["mine"]
        g.push(u)
        assert told == (2 if len(had[me]) % 2 else 1) and g.view(me)["spell"]["free"]
    assert had == {"w": [1, 1, 2, 2, 3, 3, 4, 4], "b": [1, 1, 2, 2, 3, 3, 4, 4]}
    P = g.sides["w"]
    assert len(P.hand) - P.hand.count("mine") == 4 and not {"channel", "siphon"} & set(P.hand)
    # every card is free, and there may be any number of mines
    P.hand, P.tempo = ["mine"] * 5 + ["banish"], 0
    for sq, w, b in (("a6", "b2b3", "e7e6"), ("b6", "c2c3", "d7d6"), ("c6", "d2d3", "c7c5"), ("d5", "e2e3", "b7b6")):
        cast(g, "mine", sq=sq); g.push(w); g.push(b)
    assert g.b.piece_at(chess.B6) is None                       # (b7-b6 stepped on one)
    assert len(g.view("w")["spell"]["mines"]) == 3 and g.view("b")["spell"]["mines"] == [] and g.view("b")["spell"]["sides"]["w"]["traps"] is None and g.view("w")["spell"]["sides"]["w"]["traps"] == 3
    assert g.why_not("w", "banish") is None and all(c["cost"] == 0 for c in g.view("w")["spell"]["hand"])
    had = P.tempo; cast(g, "banish", sq="b8"); assert P.tempo == had and g.b.piece_at(chess.B8) is None
    assert g.why_not("w", "mine") == "One card a turn."
    g.push("c1b2"); g.push("d6d5"); assert g.b.piece_at(chess.D5) is None and g.events[-1]["boom"]
    # not on one screen, no take-backs against a person, a rematch is the same game
    with pytest.raises(ValueError):
        ONL.Room("local", "mines", None, "w", "A")
    room = ONL.Room("friend", "mines", [300, 3], "w", "A")
    assert type(room.game) is SP.MineGame and room.game.vid == "mines"
    with pytest.raises(ValueError, match="take-backs"):
        room.ask("w", "takeback")


def test_over_the_wire_from_the_lobby(site):  # noqa: F811
    """A request in the public lobby, accepted, then a card and a move; the other side never hears what it may not know."""
    async def go():
        async with Tab(Browser(site), "Asha") as a, Tab(Browser(site), "Ben") as b:
            await a.do("post", variant="spell", clock="5+3", color="w")
            r = (await b.see(lambda m: m["requests"]))["requests"][0]
            await b.do("accept", id=r["id"])
            ma, mb = await a.told("match"), await b.told("match")
            wa, wb = await _seat(site, a.b, ma["code"], ma["token"], name="Asha", me=a.me), await _seat(site, b.b, ma["code"], mb["token"], name="Ben", me=b.me)
            await _until(wa, lambda m: m["ready"] and all(p["online"] for p in m["players"].values()))
            room = ONL.ROOMS[ma["code"]]
            room.game.sides["w"].hand[:], room.game.sides["w"].tempo = ["mine", "frost", "swap"], 6
            await wa.send(json.dumps({"type": "aim", "i": 0, "id": "mine"}))
            while (m := json.loads(await wa.recv()))["type"] != "aim":
                pass
            assert len(m["squares"]) == 32
            for bad in ({"type": "cast"}, {"type": "cast", "i": "0", "id": ["mine"]}, {"type": "cast", "i": 0, "id": "mine", "sel": [1]}, {"type": "aim", "i": 2, "id": "swap", "first": {"a": 1}}):
                await wa.send(json.dumps(bad))
                while json.loads(await wa.recv())["type"] != "error":
                    pass
            await wb.send(json.dumps({"type": "cast", "i": 0, "id": "mine", "sel": {"sq": "e5"}}))          # (not their turn, not their card)
            await wa.send(json.dumps({"type": "cast", "i": 0, "id": "mine", "sel": {"sq": "e5"}}))
            s = await _until(wb, lambda m: m["spell"]["events"])
            assert [e["id"] for e in s["spell"]["events"]] == ["card"] and s["spell"]["sides"]["w"]["traps"] is None
            assert s["spell"]["mines"] == [] and "mine" not in json.dumps(s["spell"]["events"]) and s["spell"]["sees"] is None
            assert (await _until(wa, lambda m: m["spell"]["mines"]))["spell"]["mines"] == ["e5"]
            await wa.send(json.dumps({"type": "move", "uci": "e2e4"}))
            await _until(wb, lambda m: m["ply"] == 1)
            await wb.send(json.dumps({"type": "move", "uci": "e7e5"}))
            s = await _until(wa, lambda m: m["ply"] == 2)
            assert s["rows"][3][4] == "" and s["spell"]["events"][-1]["boom"]
            await wa.close(), await wb.close()
    asyncio.run(go())
