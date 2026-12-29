"""Spellbook: six cards of your own choice (DeckGame in engine/spells.py), and the same rules in the browser (tests/duel.js,
static/online/cardplay.js).

    .venv\\Scripts\\python -m pytest -q tests/test_decks.py
"""
import asyncio
import json
import os
import random
import re
import shutil
import subprocess

import chess
import pytest

from test_accounts import Browser, _games, _seat, _until, site  # noqa: F401 (a fixture)
from test_hall import Tab

from engine import online as ONL
from engine import spells as SP

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NODE = shutil.which("node")
ALL = list(SP.DECK_COST)


def deck(*first, avoid=()):
    """Six cards, these among them."""
    return [*first, *[c for c in ("scry", "channel", "aegis", "rally", "frost", "silence", "siphon", "recall", "phalanx") if c not in first and c not in avoid]][:SP.SIZE]


def game(fen=None, w=(), b=(), tempo=10, timed=True):
    g = SP.DeckGame(timed, random.Random(1))
    g.choose("w", deck(*w)); g.choose("b", deck(*b))
    if fen:
        g.b = chess.Board(fen)
        assert g.b.is_valid(), fen
    for P in g.sides.values():
        P.tempo = tempo
    return g


def cast(g, card, **sel):
    me = g.turn()
    return g.cast(me, g.sides[me].hand.index(card), card, {k.strip("_"): v for k, v in sel.items()})


def why(g, card, c=None):
    return g.why_not(c or g.turn(), card)


# ================================================================ the referee and the browser
def look(g):
    c = g.turn()
    v, P = g.bot_view(), g.sides[c]
    order = lambda a: sorted(a, key=lambda x: json.dumps(x, separators=(",", ":")))
    return {"fen": g.b.fen(), "tempo": [g.sides[x].tempo for x in "wb"], "guess": [g.sides[x].guess for x in "wb"], "chain": [g.sides[x].chain for x in "wb"], "counter": [g.sides[x].counter for x in "wb"],
            "hands": [sorted(g.sides[x].hand) for x in "wb"], "mines": sorted(chess.square_name(x["sq"]) + x["owner"] for x in g.mines), "rules": sorted(r["kind"] + ("" if r["sq"] is None else chess.square_name(r["sq"])) + r["side"] for r in g.rules),
            "legal": [] if g.over else sorted(m.uci() for m in g._allowed()), "over": g.over, "why": order([x, g.why_not(c, x)] for x in P.hand), "hand": order([h["id"], h["cost"], h["can"]] for h in v["hand"]),
            "laid": sorted(v["laid"]), "bound": sorted(r["kind"] + (r["sq"] or "") for r in v["rules"]), "resting": v.get("resting", 0), **{k: v[k] for k in ("haste", "played", "back", "last", "rival", "dark", "max", "gain", "free", "channel", "siphon")}}


def random_game(kind, seed, most=120):
    rng = random.Random(seed)
    g = kind(True, rng)
    if kind is SP.DeckGame:
        for c in "wb":
            g.choose(c, rng.sample(ALL, SP.SIZE))
    steps, told = [], 0

    def keep():
        nonlocal told
        new = [{**s, "san": g.sans[-1]} if "uci" in s else s for s in g.story[told:]]              # (with the name of the move as the game has it)
        told = len(g.story)
        steps.append({"story": json.loads(json.dumps(new)), "is": look(g)})
    keep()
    while not g.over and len(g.moves) < most:
        me = g.turn(); P = g.sides[me]
        if rng.random() < .75:
            for i in rng.sample(range(len(P.hand)), len(P.hand)):
                c = P.hand[i]
                if g.why_not(me, c):
                    continue
                before = (list(P.hand), P.tempo, dict(P.rest), g.b.fen(), len(g.story))
                try:
                    a = g.aim(me, i, c); sel = {}
                    if a["need"] == "two":
                        f = rng.choice(a["squares"]); t = rng.choice(g.aim(me, i, c, f)["squares"])
                        sel = {"a": f, "b": t} if a["as"] == "swap" else {"from": f, "to": t}
                    elif a["squares"]:
                        sel = {"sq": rng.choice(a["squares"])}
                    g.cast(me, i, c, sel)
                except ValueError:
                    assert before == (P.hand, P.tempo, P.rest, g.b.fen(), len(g.story))
                    continue
                keep()
                break
            if g.over:
                break
        true = [m.uci() for m in g._allowed()]
        assert true and set(true) <= set(g.legal())
        g.push(rng.choice([x for x in true if x[2:4] in ("d5", "e4", "d4", "e5") or rng.random() < .4] or true))
        keep()
        assert not g.b.was_into_check() and all(0 <= s.tempo <= g.MAX for s in g.sides.values())
    rec = g.record()
    assert [s for s in rec["story"] if "boom" not in s and "drew" not in s and "fen" not in s] == []
    return {"kind": rec["kind"], "timed": rec["timed"], "hands": rec["hands"], "steps": steps}


@pytest.mark.skipif(not NODE, reason="needs Node")
@pytest.mark.parametrize("kind", (SP.DeckGame, SP.SpellGame, SP.MineGame))
@pytest.mark.parametrize("part", range(3))
def test_the_browser_plays_by_the_same_rules(part, kind, tmp_path):
    """Whole games at random: every position, all Tempo, every hand, every card and why it can't be played, every rule and every result."""
    games = [random_game(kind, 1000 * part + k) for k in range(20)]
    f = tmp_path / "games.json"
    f.write_text(json.dumps(games), encoding="utf-8")
    r = subprocess.run([NODE, os.path.join(HERE, "tests", "duel.js"), "replay", str(f)], capture_output=True, text=True, encoding="utf-8", timeout=120)
    assert r.returncode == 0, r.stderr[-900:]
    out = json.loads(r.stdout)
    assert out["wrong"] == [] and out["steps"] > 1500, out["wrong"][:3]
    used = {x["card"] for g in games for s in g["steps"] for x in s["story"] if "card" in x}
    assert used >= set(ALL if kind is SP.DeckGame else SP.CARDS) - {"ascend"} - set(kind.NOT_DRAWN if kind is SP.MineGame else ()) - ({"banish", "sabotage"} if kind is SP.SpellGame else set()), sorted(used)


# ================================================================ the rules, one by one
def names(x):
    """Every card that is named somewhere in what a player is sent."""
    if isinstance(x, dict):
        return set().union(set(x["rest"]) if isinstance(x.get("rest"), dict) else (), *map(names, x.values()))
    return set().union(*map(names, x)) if isinstance(x, (list, tuple)) else {x} & set(ALL) if isinstance(x, str) else set()


def test_the_page_has_the_same_numbers():
    s = open(os.path.join(HERE, "static", "cardset.js"), encoding="utf-8").read()
    s = s[s.index("const DECK = {"):]
    one = lambda k: json.loads(re.search(rf"\b{k}: (\[[^\]]+\]|\d+)", s)[1])
    G = SP.DeckGame
    assert [one(k) for k in ("size", "rest", "max", "begin", "turn", "channel", "siphon", "silence", "recall")] == [SP.SIZE, SP.REST, G.MAX, [G.BEGIN["w"], G.BEGIN["b"]], G.TURN, G.CHANNEL, G.SIPHON, G.SILENCE, G.RECALL]
    assert {k: int(n) for k, n in re.findall(r"(\w+): (\d+)", re.search(r"cost: \{([^}]+)\}", s)[1])} == SP.DECK_COST
    assert set(SP.DECK_COST) == set(SP.NAMES) - {"bluff", *SP.CURSES} and len(SP.DECK_COST) == 26 and max(SP.DECK_COST.values()) == G.MAX             # (every card can be paid)


def test_the_game_begins_when_both_have_chosen():
    g = SP.DeckGame(False, random.Random(1))
    mine, theirs = deck("haste"), deck("blink")
    assert g.legal() == [] and g.why_not("w", "scry") == "First both players choose their cards."
    with pytest.raises(ValueError, match="First both"):
        g.push("e2e4")
    for wrong in (None, [], mine[:5], [*mine, "mine"], ["scry"] * 6, [*mine[:5], "joker"], [*mine[:5], 3], {"a": 1}):
        with pytest.raises(ValueError, match="six|6 different"):
            g.choose("w", wrong)
    with pytest.raises(ValueError, match="clock"):
        g.choose("w", [*mine[:5], "hourglass"])
    assert g.waits == {"w", "b"}
    g.choose("w", mine); g.unchoose("w")                                # changed my mind
    assert g.waits == {"w", "b"} and g.sides["w"].hand == []
    g.choose("w", mine); g.choose("w", theirs); g.choose("w", mine)
    assert g.view("b")["spell"]["waits"] == ["b"] and names(g.view("b")) == set() and names(g.view("w")) == set(mine)
    g.choose("b", theirs)
    assert g.waits == set() and len(g.legal()) == 20 and g.record()["hands"] == {"w": mine, "b": theirs}
    g.unchoose("w")
    assert g.waits == set() and g.sides["w"].hand == mine               # too late: the game has begun
    with pytest.raises(ValueError, match="begun"):
        g.choose("w", theirs)


def test_tempo_comes_with_the_moves():
    g = SP.DeckGame(True, random.Random(1)); g.choose("w", deck()); g.choose("b", deck())
    T = lambda: (g.sides["w"].tempo, g.sides["b"].tempo)
    assert T() == (2, 3)
    g.push("e2e4"); assert T() == (4, 3)
    g.push("d7d5"); assert T() == (4, 5)
    g.push("e4d5"); assert T() == (7, 5)                                # a capture: one more
    g.push("d8d5"); g.push("b1c3"); g.push("d5e5"); assert T() == (9, 11 - 1)            # the queen has captured, then given check; at most ten
    g = game("4k3/8/8/8/8/8/4r3/K3R3 w - - 0 1", tempo=0)
    g.push("e1e2"); assert T() == (3, 0)                                # a capture that gives check brings one more, not two


def test_a_card_rests_and_three_in_a_row():
    g = game(w=["scry", "phalanx", "silence"], tempo=5)
    moves = iter("a2a3 a7a6 b2b3 b7b6 c2c3 c7c6 d2d3 d7d6 e2e3 e7e6".split())
    cast(g, "scry")
    assert why(g, "scry") == "It rests for 5 more turns." and why(g, "phalanx") == "One card a turn." and g.sides["w"].tempo == 4
    left = []
    for _ in range(5):
        g.push(next(moves)); g.push(next(moves)); left.append(why(g, "scry"))
    assert left == ["It rests for 4 more turns.", "It rests for 3 more turns.", "It rests for 2 more turns.", "It rests for 1 more turn.", None]
    assert g.view("w")["spell"]["sides"]["w"]["rest"] == {}
    g = game(w=["scry", "phalanx", "silence"], tempo=3)
    for k, u in (("scry", "g1f3 a7a6"), ("phalanx", "f3g1 b7b6"), ("silence", "")):
        cast(g, k)
        for x in u.split():
            g.push(x)
    assert g.sides["w"].tempo == 3 - 1 + 2 + 2 - 1 + 1 and g.sides["w"].chain == 0             # (the third card in a row gives one back)


def test_small_cards_give_more_here():
    g = game(w=["channel", "siphon"], tempo=5); cast(g, "channel"); assert g.sides["w"].tempo == 8
    g = game(w=["siphon"], tempo=5); cast(g, "siphon"); assert (g.sides["w"].tempo, g.sides["b"].tempo) == (4, 2)
    g = game(w=["siphon"], tempo=5); g.sides["b"].tempo = 1; cast(g, "siphon"); assert (g.sides["w"].tempo, g.sides["b"].tempo) == (2, 0)
    g = game(w=["scry"], b=["counter", "haste"]); g.push("a2a3"); cast(g, "counter"); g.push("a7a6"); cast(g, "scry")
    v = g.view("w")["spell"]
    assert v["sees"] is None and "rest" not in v["sides"]["b"] and names(v) <= set(g.sides["w"].hand)                # (the Counterspell has eaten the Scry)


def test_scry_shows_deck_tempo_and_traps():
    g = game(w=["scry"], b=["mine", "haste"], tempo=8)
    g.push("a2a3"); cast(g, "mine", sq="e5"); g.push("a7a6")
    assert g.view("w")["spell"]["sees"] is None
    cast(g, "scry"); v = g.view("w")["spell"]
    assert v["sees"] == {"hand": g.sides["b"].hand, "counter": False, "mines": ["e5"]} and v["sides"]["b"]["tempo"] == 2 and v["sides"]["b"]["traps"] == 1 and v["sides"]["b"]["rest"] == {"mine": 5}
    g.push("b2b3"); assert g.view("w")["spell"]["sees"]
    g.push("b7b6"); v = g.view("w")["spell"]; assert v["sees"] is None and v["sides"]["b"]["tempo"] is None and "rest" not in v["sides"]["b"]


def test_mirror_costs_what_it_copies():
    g = game(w=["mirror"], b=["frost", "haste"], tempo=9)
    assert why(g, "mirror") == "They haven't played a card you could copy."
    g.push("a2a3"); cast(g, "frost", sq="b1"); g.push("a7a6")
    v = g.view("w")["spell"]; m = next(c for c in v["hand"] if c["id"] == "mirror")
    assert v["last"] == "frost" and m["cost"] == SP.DECK_COST["frost"] and m["why"] is None
    g.sides["w"].tempo = 3; assert why(g, "mirror") == "This needs 4 Tempo. You have 3."
    g.sides["w"].tempo = 4; cast(g, "mirror", sq="b8")
    assert g.sides["w"].tempo == 0 and g.events[-1]["as"] == "frost" and "b8" not in {m[:2] for m in legal_after(g, "h2h3")}
    assert g.view("w")["spell"]["last"] is None                         # it rests, and shows nothing until it is back


def legal_after(g, u):
    g.push(u)
    return g.legal()


def test_recall_makes_the_last_card_ready():
    g = game(w=["recall", "scry"], tempo=5)
    assert why(g, "recall") == "None of your cards is resting."
    cast(g, "scry"); g.push("a2a3"); g.push("a7a6")
    assert why(g, "scry").startswith("It rests")
    t = g.sides["w"].tempo; cast(g, "recall")
    assert g.sides["w"].tempo == t + 1 and g._resting(g.sides["w"], "scry") == 0 and g._resting(g.sides["w"], "recall") == SP.REST
    g.push("b2b3"); g.push("b7b6"); assert why(g, "scry") is None


def test_silence_lasts_two_turns():
    g = game(w=["silence"], b=["scry"])
    cast(g, "silence"); g.push("a2a3")
    assert why(g, "scry") == "You are silenced this turn and the next."
    g.push("a7a6"); g.push("b2b3"); assert why(g, "scry") == "You are silenced this turn."
    g.push("b7b6"); g.push("c2c3"); assert why(g, "scry") is None
    assert game(w=["silence"]).rules == []


def test_new_pieces_where_they_stand():
    g = game("4k3/8/8/8/3P4/2P5/8/4K3 w - - 0 1", w=["knighting"])
    assert g.aim("w", g.sides["w"].hand.index("knighting"), "knighting")["squares"] == ["d4"]
    with pytest.raises(ValueError, match="4th rank"):
        cast(g, "knighting", sq="c3")
    cast(g, "knighting", sq="d4"); assert g.b.piece_at(chess.D4) == chess.Piece.from_symbol("N") and g.b.turn == chess.WHITE
    g = game("7k/8/3P4/8/8/8/4P3/K7 w - - 0 1", w=["ascend"]); cast(g, "ascend", sq="d6"); assert g.b.piece_at(chess.D6) == chess.Piece.from_symbol("Q")
    g = game("k7/3p4/8/8/8/3p4/8/7K b - - 0 1", b=["ascend"]); cast(g, "ascend", sq="d3"); assert g.b.piece_at(chess.D3) == chess.Piece.from_symbol("q")
    g = game("3k4/8/3P4/8/8/8/8/K7 w - - 0 1", w=["ascend"])            # it would give check
    before = (g.b.fen(), g.sides["w"].tempo)
    with pytest.raises(ValueError):
        cast(g, "ascend", sq="d6")
    assert before == (g.b.fen(), g.sides["w"].tempo) and why(g, "ascend") is None


def test_time_warp_takes_back_the_last_move_and_the_answer():
    g = game(w=["timewarp"], tempo=10)
    assert why(g, "timewarp") == "You haven't made a move that could be taken back."
    g.push("e2e4"); g.push("d7d5"); then = g.b.board_fen()
    g.push("e4d5"); g.push("d8d5"); assert g.taken == {"w": {"P": 1}, "b": {"P": 1}}
    cast(g, "timewarp")
    assert g.b.board_fen() == then and g.turn() == "w" and g.taken == {"w": {}, "b": {}} and g.sides["w"].tempo == 10 - SP.DECK_COST["timewarp"]
    assert len(g.moves) == 4                                            # (the story keeps what was played)
    g.push("e4e5"); assert g.turn() == "b"


def test_the_other_side_hears_only_that_a_card_was_played():
    """In all three games with cards: no name, no square, no Tempo, no number of traps. After the game everything is turned over."""
    for kind in (SP.SpellGame, SP.MineGame, SP.DeckGame):
        g = kind(True, random.Random(4))
        if kind is SP.DeckGame:
            g.choose("w", deck("mine", "counter")); g.choose("b", deck("haste", "swap", avoid=("mine", "counter")))
        else:
            g.sides["w"].hand, g.sides["b"].hand = ["mine", "counter"], ["haste", "swap"]
        g.sides["w"].tempo = g.sides["b"].tempo = g.MAX
        cast(g, "mine", sq="e5"); g.push("a2a3")
        for pov in ("b", "spectator"):
            v = g.view(pov)["spell"]; other = v["sides"]["w"]
            assert v["events"] == [{"n": 1, "c": "w", "id": "card", "what": "", "sqs": [], "ply": 0}], kind
            assert names(v) == (set(g.sides["b"].hand) if pov == "b" else set()) and "e5" not in json.dumps(v) and other["tempo"] is None and other["traps"] is None and "rest" not in other
        g.lifted = True                                                 # (the game has ended)
        v = g.view("b")["spell"]
        assert v["events"][0]["id"] == "mine" and v["sides"]["w"]["tempo"] is not None and v["sides"]["w"]["traps"] == 1 and v["sees"]["mines"] == ["e5"]
        assert kind is not SP.DeckGame or v["decks"]["w"] == g.sides["w"].hand


# ================================================================ rooms
def room(mode="friend", color="w"):
    r = ONL.create(mode, "deck", [180, 2], color, "Ann")
    if mode == "friend":
        r.join(None, "Ben")
    return r


def test_a_room_waits_for_both_decks():
    r, mine, theirs = room(), deck("blink"), deck("haste")
    assert r.snapshot("w")["spell"]["waits"] == ["b", "w"] and r.snapshot("w")["legal"] == [] and r.running is None
    with pytest.raises(ValueError, match="First both"):
        r.move("w", "e2e4")
    with pytest.raises(ValueError, match="no deck"):
        r.choose("spectator", mine)
    r.choose("w", mine); r.choose("w", None); assert r.choosing() == ["b", "w"]
    r.choose("w", mine)
    assert r.choosing() == ["b"] and names(r.snapshot("b")) == set() and [c["id"] for c in r.snapshot("w")["spell"]["hand"]] == mine
    r.choose("b", theirs)
    assert r.choosing() == [] and len(r.snapshot("w")["legal"]) == 20 and names(r.snapshot("w")) == set(mine) and names(r.snapshot("spectator")) == set() and "decks" not in r.snapshot("w")["spell"]
    with pytest.raises(ValueError, match="when the game is over"):
        r.story()
    with pytest.raises(ValueError, match="take-backs"):
        r.move("w", "e2e4"); r.ask("w", "takeback")
    r.resign("b")
    s = r.story()
    assert s["kind"] == "deck" and s["hands"] == {"w": mine, "b": theirs} and s["story"][0]["uci"] == "e2e4" and r.snapshot("w")["spell"]["decks"] == {"w": mine, "b": theirs}
    r.ask_rematch("w"); assert not r.choosing()
    r.ask_rematch("b"); assert r.choosing() == ["b", "w"] and r.seats["w"]["name"] == "Ben" and r.snapshot("b")["spell"]["hand"] == [] and r.result is None
    with pytest.raises(ValueError, match="no deck"):
        ONL.create("friend", "spell", None, "w", "Ann").choose("w", mine)


def test_a_game_that_is_left_before_it_begins_counts_for_nobody():
    r = room(); r.choose("w", deck()); r.resign("w")
    assert r.result == {"winner": None, "why": "called off before it began"} and r.score == {"host": 0.0, "other": 0.0}
    with pytest.raises(ValueError, match="over"):
        r.choose("b", deck())
    r.ask_rematch("w"); r.ask_rematch("b"); assert r.choosing() == ["b", "w"]


def test_against_a_bot():
    r, mine, bots = room("bot"), deck("blink", "haste"), ["mine", "counter", "swap", "banish", "sabotage", "blizzard"]
    r.bot_here = True
    r.choose("w", mine, bots); assert r.choosing() == [] and r.game.sides["b"].hand == bots
    s = r.snapshot("w"); assert "think" not in s and s["view"]["deck"] and names(s) == set(mine)
    r.move("w", "e2e4")
    t = r.snapshot("w")["think"]
    assert [c["id"] for c in t["view"]["hand"]] == bots and names(t["view"]) == set(bots)                      # (the bot doesn't know the player's cards)
    assert not r.bot("w", {"at": "0:0:0", "uci": "e7e5"}) and not r.bot("spectator", {"at": t["at"], "uci": "e7e5"})
    r.game.sides["b"].tempo = 10
    assert r.bot("w", {"at": t["at"], "card": "mine", "sel": {"sq": "d5"}}) and r.game.mines and not r.bot("w", {"at": t["at"], "uci": "e7e5"})
    assert r.bot("w", {"at": r.at(), "uci": "e7e5"}) and r.game.moves == ["e2e4", "e7e5"]
    assert r.snapshot("w")["undo"]; r.ask("w", "takeback")
    assert r.game.moves == [] and r.game.mines == [] and r.game.sides["b"].tempo == 3 and r.game.turn() == "w" and not r.snapshot("w")["undo"]
    r = room("bot"); r.choose("w", mine, ["nonsense"]); b = r.game.sides["b"].hand                                           # (a page that picks nonsense: six at random)
    assert len(set(b)) == 6 and set(b) <= set(SP.DECK_COST)



def test_a_bot_with_the_same_cards():
    mine = deck("blink", "haste", "scry")
    r = room("bot"); r.choose("w", mine, list(mine))
    assert set(r.game.sides["b"].hand) == set(mine) and r.snapshot("w")["spell"]["same"]
    r.bot_here = True; r.move("w", "e2e4"); assert "same" not in r.snapshot("w")["think"]["view"]                # (the bot isn't told)
    r = room("bot"); r.choose("w", mine, ["mine", "counter", "swap", "banish", "sabotage", "blizzard"]); assert "same" not in r.snapshot("w")["spell"]
    r = room("friend"); r.choose("w", mine); r.choose("b", list(mine)); assert "same" not in r.snapshot("w")["spell"] and "same" not in r.snapshot("b")["spell"]


def test_no_clock_no_hourglass():
    r = ONL.create("bot", "deck", None, "w", "Ann")
    with pytest.raises(ValueError, match="clock"):
        r.choose("w", deck("hourglass"))
    for _ in range(40):
        r = ONL.create("bot", "deck", None, "w", "Ann"); r.choose("w", deck()); assert "hourglass" not in r.game.sides["b"].hand


def test_over_the_wire_and_kept_for_both(site):  # noqa: F811
    """A request in the public lobby, accepted: both choose, one plays a card and a move, and the finished game is saved with its cards."""
    a, b = Browser(site), Browser(site)
    a.sign_in("deck-a"), b.sign_in("deck-b", "Ben")
    mine, theirs = deck("banish", "swap"), deck("blink", "haste")

    async def go():
        async with Tab(a, "Asha") as x, Tab(b, "Ben") as y:
            await x.do("post", variant="deck", clock="5+3", color="w")
            await y.do("accept", id=(await y.see(lambda m: m["requests"]))["requests"][0]["id"])
            ma, mb = await x.told("match"), await y.told("match")
            wa, wb = await _seat(site, a, ma["code"], ma["token"], name="Asha", me=x.me), await _seat(site, b, ma["code"], mb["token"], name="Ben", me=y.me)
            s = await _until(wa, lambda m: m["ready"] and all(p["online"] for p in m["players"].values()))
            assert s["spell"]["waits"] == ["b", "w"] and s["legal"] == []

            async def refused(ws, m):
                await ws.send(json.dumps(m))
                while (e := json.loads(await ws.recv()))["type"] != "error":
                    pass
                return e["error"] if "error" in e else e.get("text", "")
            for bad in ({"type": "move", "uci": "e2e4"}, {"type": "deck", "cards": mine[:4]}, {"type": "deck", "cards": "scry"}, {"type": "deck", "cards": [[], {}, 1, 2, 3, None]}, {"type": "cast", "i": 0, "id": "scry"}, {"type": "story"}):
                await refused(wa, bad)
            await wa.send(json.dumps({"type": "deck", "cards": mine}))
            s = await _until(wb, lambda m: m["spell"]["waits"] == ["b"]); assert names(s) == set()
            await wa.send(json.dumps({"type": "deck", "cards": None})); await _until(wb, lambda m: m["spell"]["waits"] == ["b", "w"])
            await wa.send(json.dumps({"type": "deck", "cards": mine}))
            await wb.send(json.dumps({"type": "deck", "cards": theirs}))
            s = await _until(wa, lambda m: m["spell"]["waits"] == []); assert names(s) == set(mine) and len(s["legal"]) == 20
            ONL.ROOMS[ma["code"]].game.sides["w"].tempo = 9
            await wa.send(json.dumps({"type": "cast", "i": 0, "id": "banish", "sel": {"sq": "b8"}}))
            s = await _until(wb, lambda m: m["spell"]["events"])
            assert s["rows"][0][1] == "" and names(s) == set(theirs) and s["spell"]["sides"]["w"]["tempo"] is None
            for ws, u in ((wa, "e2e4"), (wb, "e7e5")):
                await ws.send(json.dumps({"type": "move", "uci": u})); s = await _until(ws, lambda m: m["moves"][-1:] == [u])
            await wb.send(json.dumps({"type": "resign"}))
            s = await _until(wa, lambda m: m["result"]); assert s["spell"]["decks"] == {"w": mine, "b": theirs}
            await wa.send(json.dumps({"type": "story"}))
            while (t := json.loads(await wa.recv()))["type"] != "story":
                pass
            ga, _ = await _games(a, 1), await _games(b, 1)
            # the next one is called off while the cards are chosen: nothing to keep
            for ws in (wa, wb):
                await ws.send(json.dumps({"type": "rematch"}))
            await _until(wa, lambda m: m["game"] == 2 and m["spell"]["waits"] == ["b", "w"])
            await wa.send(json.dumps({"type": "resign"})); await _until(wb, lambda m: m["result"] and m["result"]["winner"] is None)
            await asyncio.sleep(.3); await _games(a, 1)
            await wa.close(), await wb.close()
            return t, ga["games"][0]["id"]
    told, gid = asyncio.run(go())
    kept = a.ask("GET", f"/play/me/games/{gid}")[1]
    assert kept["variant"] == "deck" and kept["cards"] == {k: told[k] for k in ("kind", "timed", "hands", "story")} and kept["cards"]["hands"] == {"w": mine, "b": theirs}
    assert [x.get("card") or x["uci"] for x in kept["cards"]["story"]] == ["banish", "e2e4", "e7e5"]
