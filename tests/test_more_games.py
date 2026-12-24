"""The five games that grew out of Spellbook: Draft Chess, Hidden Hand, Sacrifice Chess, Ritual Chess and Curse Chess.

The first part lets the referee (engine/spells.py) play whole games at random and the browser's copy (static/online/cardgame.js, with
vengine.js) follow them step by step. Then the rules one by one, what each player is told, and the numbers on the page."""
import json
import os
import random
import re
import shutil
import subprocess
import sys

import chess
import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from engine import online as ONL
from engine import spells as SP

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NODE = shutil.which("node")
KINDS = {"draft": SP.DraftGame, "hidden": SP.HiddenGame, "altar": SP.AltarGame, "ritual": SP.RitualGame, "curse": SP.CurseGame}
sq = chess.square_name


# ================================================================ the referee and the browser
def look(g):
    c = g.turn()
    v, P = g.bot_view(), g.sides[c]
    order = lambda a: sorted(a, key=lambda x: json.dumps(x, separators=(",", ":")))
    S = [g.sides[x] for x in "wb"]
    out = {"fen": g.b.fen(), "legal": [] if g.over else sorted(m.uci() for m in g._allowed()), "over": g.over, "why": order([x, g.why_not(c, x)] for x in P.hand), "played": P.played,
           "rest": [{k: n - s.turns for k in s.hand if (n := s.rest.get(k, 0)) > s.turns} for s in S]}
    if g.vid == "curse":
        return {**out, "hand": order([h["id"], h["can"]] for h in v["hand"]), "curses": sorted(",".join([sq(x["sq"]), x["owner"], x["kind"], str(x["since"]), " ".join(map(sq, x["maybe"]))]) for x in g.curses),
                "laidin": sorted(",".join([sq(x["sq"]), x["owner"], x["kind"]]) for x in g.curses), "hexes": sorted(",".join([sq(h["sq"]), h["side"], h["kind"], str(h["left"]), h.get("was", "")]) for h in g.hexes),
                "view": {**v, "hexes": sorted(({k: h[k] for k in ("sq", "kind", "side", "left", "was") if k in h} for h in v["hexes"]), key=lambda h: chess.parse_square(h["sq"]))}}
    out.update(tempo=[s.tempo for s in S], guess=[s.guess for s in S], chain=[s.chain for s in S], counter=[s.counter for s in S], hands=[sorted(s.hand) for s in S], mines=sorted(sq(x["sq"]) + x["owner"] for x in g.mines),
               rules=sorted(r["kind"] + ("" if r["sq"] is None else sq(r["sq"])) + r["side"] for r in g.rules), lasts=sorted(r["kind"] + str(r["n"]) for r in g.rules), hand=order([h["id"], h["cost"], h["can"]] for h in v["hand"]),
               laid=sorted(v["laid"]), worthy=sorted(h["id"] for h in v["hand"] if h.get("gift")), bound=sorted(r["kind"] + (r["sq"] or "") for r in v["rules"]), bluff=[[s.bluffed, s.called, s.tells] for s in S], altar=[[s.altar, s.gift] for s in S],
               **{k: v[k] for k in ("haste", "back", "last", "rival", "dark", "max", "free", "channel", "siphon", "extra", "resting")})
    if g.vid == "ritual":
        out["rites"] = sorted(",".join([sq(r["sq"]), r["owner"], r["id"], str(r["n"]), str(r["age"])]) for r in g.rites)
    return json.loads(json.dumps(out))


def begin(vid, seed, timed=True):
    rng = random.Random(seed)
    g = KINDS[vid](timed, rng)
    if vid == "draft":
        while g.waits:
            g.pick(min(g.waits), rng.choice(g.left()))
    elif vid == "curse":
        for c in "wb":
            g.choose(c, [rng.choice(list(SP.CURSES)), sq(rng.randrange(16, 48))])
    else:
        for c in "wb":
            g.choose(c, rng.sample([x for x in g.POOL if timed or x != "hourglass"], SP.SIZE))
    return g, rng


def random_card(g, rng):
    """One card, one curse or one ritual, wherever it may go. True if there was one."""
    me = g.turn()
    P = g.sides[me]
    for i in rng.sample(range(len(P.hand)), len(P.hand)):
        c = P.hand[i]
        if g.why_not(me, c):
            continue
        try:
            a, sel = g.aim(me, i, c), {}
            if a["need"] == "two":
                f = rng.choice(a["squares"])
                t = rng.choice(g.aim(me, i, c, f)["squares"])
                sel = {"a": f, "b": t} if a["as"] == "swap" else {"from": f, "to": t}
            elif a["squares"]:
                sel = {"sq": rng.choice(a["squares"])}
            g.cast(me, i, c, sel)
            return True
        except ValueError:
            continue
    return False


def random_game(vid, seed, most=130):
    g, rng = begin(vid, seed, seed % 4 > 0)
    steps, told = [], 0

    def keep():
        nonlocal told
        new = [{**s, "san": g.sans[-1]} if "uci" in s else s for s in g.story[told:]]
        told = len(g.story)
        steps.append({"story": json.loads(json.dumps(new)), "is": look(g)})
    keep()
    while not g.over and len(g.moves) < most:
        me = g.turn()
        P = g.sides[me]
        if vid == "hidden" and g.call_why(me) is None and rng.random() < .4:
            g.call(me)
            keep()
        if vid == "altar" and g.altar_why(me) is None and rng.random() < .12:
            try:
                g.offer(me, sq(rng.choice(g.offerings(me) or [0])), rng.choice(P.hand))
                keep()
            except ValueError:
                assert P.altar and not P.gift
        for _ in range(4):
            if rng.random() < .25 and not P.gift or not random_card(g, rng):
                break
            keep()
            if g.over or not (P.gift and P.gift["left"]):
                break
        if g.over:
            break
        true = [m.uci() for m in g._allowed()]
        assert true and set(true) <= set(g.legal())
        g.push(rng.choice([x for x in true if x[2:4] in ("d5", "e4", "d4", "e5", "c4", "f5") or rng.random() < .4] or true))
        keep()
        assert not g.b.was_into_check() and all(0 <= s.tempo <= g.MAX for s in g.sides.values())
        assert all(g.b.color_at(r["sq"]) == (r["owner"] == "w") for r in getattr(g, "rites", ())) and all(g.b.color_at(h["sq"]) == (h["side"] == "w") for h in getattr(g, "hexes", ()))
    rec = g.record()
    assert all("fen" in s or "drew" in s or "boom" in s for s in rec["story"])
    return {"kind": rec["kind"], "timed": rec["timed"], "hands": rec["hands"], "steps": steps}


@pytest.mark.skipif(not NODE, reason="needs Node")
@pytest.mark.parametrize("vid", KINDS)
@pytest.mark.parametrize("part", range(2))
def test_the_browser_plays_by_the_same_rules(part, vid, tmp_path):
    games = [random_game(vid, 1000 * part + k) for k in range(14)]
    f = tmp_path / "games.json"
    f.write_text(json.dumps(games), encoding="utf-8")
    r = subprocess.run([NODE, os.path.join(HERE, "tests", "duel.js"), "replay", str(f)], capture_output=True, text=True, encoding="utf-8", timeout=120)
    assert r.returncode == 0, r.stderr[-900:]
    out = json.loads(r.stdout)
    assert out["wrong"] == [] and out["steps"] > 1200, out["wrong"][:3]
    steps = [x for g in games for s in g["steps"] for x in s["story"]]
    used = {x["card"] for x in steps if "card" in x}
    if vid == "curse":
        fates = {(f[0], f[2]) for x in steps for f in x.get("fate", ())}
        assert used == set(SP.CURSES) and fates >= {(k, "struck") for k in SP.CURSES} | {("doom", "dust"), ("rage", "broken"), ("shame", "over"), ("stone", "over"), ("toad", "over"), ("toad", "wasted")}, sorted(fates)
    elif vid == "ritual":
        assert used == set(SP.RITES) and any("broke" in x for x in steps)
    elif vid == "hidden":
        assert {x["right"] for x in steps if "call" in x} == {True, False} and "bluff" in used
    elif vid == "altar":
        assert {x["n"] for x in steps if "offer" in x} >= {1, 2}


# ================================================================ the numbers on the page
@pytest.mark.skipif(not NODE, reason="needs Node")
def test_the_page_has_the_same_numbers():
    r = subprocess.run([NODE, "-e", "require('./static/cardset.js'); const C = require('./static/online/cardplay.js'); console.log(JSON.stringify({ g: globalThis.TabulaCards.GAMES, a: C.ALTAR }))"], cwd=HERE, capture_output=True, text=True, encoding="utf-8")
    assert r.returncode == 0, r.stderr[-600:]
    out = json.loads(r.stdout)
    G, A, D, H, T, R = out["g"], out["a"], SP.DraftGame, SP.HiddenGame, SP.AltarGame, SP.RitualGame
    assert G["draft"] == {"pool": sum(n for _, n in D.SHAPE), "shape": [list(x) for x in D.SHAPE], "order": D.ORDER, "seconds": ONL.PICK_MS // 1000}
    assert G["hidden"] == {"rest": H.BLUFF_REST, "pays": H.PAYS, "call": H.CALL}
    assert G["altar"] == {"opens": T.OPENS, "small": T.SMALL, "off": T.OFF, "behind": T.BEHIND, "most": T.MOST_MINES}
    assert A["times"][1:] == [list(T.TIMES[p]) for p in "PNBRQ"] and A["most"] == T.MOST
    assert G["ritual"] == {"most": R.MOST, "broken": R.BROKEN, "rank": R.RANK, "pawn": R.PAWN, "turns": SP.RITES}
    assert G["curse"] == {"most": SP.CurseGame.MOST, "stay": SP.CurseGame.STAY, "lasts": SP.CURSES, "rest": SP.CURSE_REST}


# ================================================================ the rules, one by one
def six(*first, avoid=()):
    return [*first, *[c for c in ("scry", "channel", "aegis", "rally", "frost", "silence", "siphon", "recall") if c not in first and c not in avoid]][:SP.SIZE]


def game(kind, fen=None, w=(), b=(), tempo=None):
    """A game with these hands (the rest is filled up), from this position."""
    g = KINDS[kind](True, random.Random(1))
    if kind == "curse":
        g.choose("w", w or ["stone", "a3"]); g.choose("b", b or ["stone", "a6"])
    else:
        fill = (lambda h: [*h, *[c for c in SP.RITES if c not in h]][:SP.SIZE]) if kind == "ritual" else lambda h: six(*h)
        g.choose("w", fill(w)); g.choose("b", fill(b))
    if fen:
        g.b = chess.Board(fen)
    if tempo is not None:
        g.sides["w"].tempo = g.sides["b"].tempo = tempo
    return g


def cast(g, card, me=None, **sel):
    me = me or g.turn()
    return g.cast(me, g.sides[me].hand.index(card), card, sel)


why = lambda g, card, c=None: g.why_not(c or g.turn(), card)
at = lambda g, s: str(g.b.piece_at(chess.parse_square(s)) or "")


def play(g, line):
    for u in line.split():
        g.push(u)


def test_draft_the_table_and_the_order():
    for seed in range(40):
        g = SP.DraftGame(seed % 2 > 0, random.Random(seed))
        cost = sorted(SP.cost_of(c) for c in g.pool)
        assert len(set(g.pool)) == 16 and [sum(1 for c in cost if lo < c <= hi) for lo, hi in ((-1, 3), (3, 6), (6, 10))] == [5, 7, 4] and (g.timed or "hourglass" not in g.pool)
    g = SP.DraftGame(True, random.Random(3))
    with pytest.raises(ValueError, match="one by one"):
        g.choose("w", g.pool[:6])
    with pytest.raises(ValueError, match="First both"):
        g.push("e2e4")
    with pytest.raises(ValueError, match="other side's pick"):
        g.pick("w", g.pool[0])
    who = []
    while g.waits:
        c = next(iter(g.waits)); card = g.suggest(); who.append(c); g.pick(c, card)
        assert card not in g.left()
        with pytest.raises(ValueError, match="on the table|begun"):
            g.pick(next(iter(g.waits), "w"), card)                       # (what is gone is gone, for both)
    a, b = g.sides["w"].hand, g.sides["b"].hand
    assert "".join(who) == "bwwbbwwbbwwb" and len(a) == len(b) == 6 and not set(a) & set(b) and len(g.left()) == 4
    for h in (a, b):                                                    # a side that lets its time run out still gets a sensible hand
        assert sum(1 for c in h if SP.cost_of(c) <= 3) >= 1 and sum(1 for c in h if SP.cost_of(c) > 6) <= 3
    v = g.view("w")["spell"]
    assert v["decks"] == {"w": a, "b": b} and v["sides"]["b"]["tempo"] is None and "rest" not in v["sides"]["b"]
    play(g, "e2e4 e7e5")


def test_hidden_a_bluff_that_nobody_calls_pays():
    g = game("hidden")
    assert g.sides["w"].hand[-1] == "bluff" and len(g.sides["w"].hand) == 7
    t = g.sides["w"].tempo
    cast(g, "bluff"); assert g.sides["w"].tempo == t and why(g, "scry") == "One card a turn."
    play(g, "e2e4 e7e5"); assert g.sides["w"].tempo == t + 2 + 2        # the move, and the Bluff
    assert why(g, "bluff") == "It rests for 2 more turns."
    play(g, "g1f3 b8c6"); assert why(g, "bluff") == "It rests for 1 more turn."
    play(g, "f1c4 f8c5"); assert why(g, "bluff") is None


def test_hidden_calling():
    g = game("hidden", tempo=5); cast(g, "bluff"); g.push("e2e4")
    w, b = g.sides["w"], g.sides["b"]; assert w.tempo == 7 and g.call_why("b") is None
    assert g.call("b") is True and (w.tempo, b.tempo) == (4, 8)
    with pytest.raises(ValueError, match="no card you could call"):
        g.call("b")
    play(g, "e7e5"); assert w.tempo == 4 and b.tempo == 10               # (a Bluff that was called brings nothing)
    g = game("hidden", tempo=5); cast(g, "channel"); g.push("e2e4"); w, b = g.sides["w"], g.sides["b"]; t = w.tempo
    assert g.call("b") is False and w.tempo == min(10, t + 3) and b.tempo == 2
    v = g.view("b")["spell"]; assert "channel" not in json.dumps([e for e in v["events"] if e["c"] == "w"])              # (which card it was stays hidden)
    g = game("hidden", tempo=2); cast(g, "bluff"); g.push("e2e4"); assert g.call_why("b") == "Calling needs 3 Tempo. You have 2."
    g = game("hidden", tempo=9); cast(g, "bluff"); g.push("e2e4"); cast(g, "scry"); assert "start of your turn" in g.call_why("b")
    g = game("hidden", w=["banish"], tempo=9); cast(g, "banish", sq="b8"); g.push("e2e4"); assert g.call_why("b") == "There is no card you could call."      # (everybody saw what it did)
    g = game("hidden", tempo=9); g.push("e2e4"); assert g.call_why("b") == "There is no card you could call."


def test_hidden_a_bluff_looks_like_any_quiet_card():
    seen = []
    for card in ("bluff", "channel"):
        g = game("hidden", tempo=5); cast(g, card); g.push("e2e4"); v = g.view("b")["spell"]; seen.append(json.dumps([v["events"], v["sides"]["w"], v["call"], g.bot_view()["dark"]]))
    assert seen[0] == seen[1] and "bluff" not in seen[0] and "channel" not in seen[0]


def test_hidden_a_counterspell_falls_for_it():
    g = game("hidden", w=["counter"], tempo=9); cast(g, "counter"); g.push("e2e4"); assert g.sides["w"].counter
    cast(g, "bluff"); assert not g.sides["w"].counter


OPEN = "e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 d2d3 d7d6 h2h3 h7h6"             # ten quiet moves: the altar is open


def test_altar_when_it_opens_and_only_once():
    g = game("altar", w=["sabotage"], tempo=9)
    for n in range(5, 0, -1):
        assert g.altar_why("w") == f"The altar opens in {n} turn{'' if n == 1 else 's'}." and g.view("w")["spell"]["opens"]["w"] == n
        play(g, " ".join(OPEN.split()[2 * (5 - n):2 * (6 - n)]))
    assert g.altar_why("w") is None
    with pytest.raises(ValueError, match="do without"):
        g.offer("w", "e1", "sabotage")
    with pytest.raises(ValueError, match="do without"):
        g.offer("w", "e5", "sabotage")
    with pytest.raises(ValueError, match="wasted"):
        g.offer("w", "a2", "scry")
    g.offer("w", "b1", "sabotage"); assert at(g, "b1") == "" and g.altar_why("w") == "The altar has had its offering: once a game."
    assert g.sides["w"].gift == {"card": "sabotage", "left": 2, "pay": 0} and "offering was made for Sabotage" in why(g, "frost")
    t = g.sides["w"].tempo; cast(g, "sabotage", sq="f7"); cast(g, "sabotage", sq="a7"); assert g.sides["w"].tempo == t and at(g, "f7") == at(g, "a7") == ""
    with pytest.raises(ValueError):
        cast(g, "sabotage", sq="b7")


def test_altar_what_a_piece_is_worth():
    g = game("altar", w=["sabotage", "banish", "haste", "counter"], tempo=9); play(g, OPEN)
    worth = lambda s, c: g.worth("w", c, chess.parse_square(s))
    assert worth("a2", "sabotage") == (1, 0) and worth("a2", "banish") == (1, 1) and worth("a2", "haste") == (1, 4)                     # a pawn: 6 Tempo less
    assert [worth(s, "sabotage") for s in ("b1", "c1", "a1", "d1")] == [(2, 0), (2, 0), (3, 0), (4, 0)]
    assert [worth(s, "banish") for s in ("b1", "c1", "a1", "d1")] == [(1, 0), (1, 0), (2, 0), (3, 0)]
    assert worth("d1", "haste") == (2, 0) and worth("d1", "counter") == (1, 0)
    g.b.remove_piece_at(chess.H1); assert g.behind("w") and worth("a2", "sabotage") == (2, 0) and worth("b1", "banish") == (2, 0) and worth("d1", "haste") == (2, 0)


def test_altar_no_capture_in_that_turn():
    g = game("altar", w=["aegis", "haste"], tempo=9); play(g, OPEN); assert "c4f7" in g.legal()
    g.offer("w", "a2", "aegis"); cast(g, "aegis", sq="e4")
    assert "c4f7" not in g.legal() and "f3e5" not in g.legal() and "d3d4" in g.legal()
    with pytest.raises(ValueError, match="can't take anything"):
        g.push("c4f7")
    g.push("d3d4"); assert "e5d4" in g.legal(); play(g, "a7a6"); assert "c4f7" in g.legal()                                          # (for one turn, and for one side)
    g = game("altar", w=["haste"], tempo=9); play(g, OPEN); g.offer("w", "h1", "haste"); cast(g, "haste")
    for u in ("f3g5", "d1h5"):                                          # Haste twice: three moves, and none of them may take
        g.push(u); assert g.turn() == "w" and not any(chess.Move.from_uci(x) in g.b.generate_legal_captures() for x in g.legal())
    g.push("b1c3"); assert g.turn() == "b"


def test_altar_waits_while_the_king_is_in_check():
    g = game("altar", "4r1k1/5p2/8/8/8/8/P7/4K2R w - - 0 1", w=["sabotage"], tempo=9); g.sides["w"].turns = 6
    assert g.altar_why("w") == "You are in check: the altar has to wait."
    play(g, "e1d1 e8e7"); assert g.altar_why("w") is None


def test_altar_only_for_a_card_that_finds_something():
    g = game("altar", w=["ascend", "sabotage", "reinforce", "channel"]); play(g, OPEN); g.sides["w"].tempo = 0; g.sides["w"].rest["sabotage"] = 99
    gift = lambda: {h["id"]: h["gift"] for h in g.view("w")["spell"]["hand"]}
    assert gift() == {"ascend": False, "sabotage": True, "reinforce": False, "channel": True, "scry": False, "aegis": True}               # (it may rest, or cost too much)
    g.b.set_piece_at(chess.A6, chess.Piece.from_symbol("P")); assert gift()["ascend"] and not g.sides["w"].gift


def test_altar_a_pinned_piece_stays_and_nothing_is_lost_on_a_mistake():
    g = game("altar", "4r1k1/8/8/8/8/8/P3N3/4K3 w - - 0 1", w=["sabotage"], tempo=9); g.sides["w"].turns = 6
    assert "e2" not in [sq(s) for s in g.offerings("w")] and "a2" in [sq(s) for s in g.offerings("w")]
    was = g.b.fen()
    with pytest.raises(ValueError):
        g.offer("w", "a2", "sabotage")                                  # (there is no pawn to blow up)
    assert g.b.fen() == was and g.sides["w"].altar and not g.sides["w"].gift


def test_ritual_charging_and_releasing():
    g = game("ritual", w=["banish", "frost", "haste"])
    assert why(g, "banish") == "It needs a piece of yours on the third rank or further." and g.sides["w"].hand[0] == "banish"
    play(g, "g1f3 g8f6"); assert [sq(s) for s in g.bearers("w")] == ["f3"]
    with pytest.raises(ValueError, match="third rank"):
        cast(g, "banish", sq="d2")
    cast(g, "banish", sq="f3"); assert why(g, "frost") == "One card a turn."
    for n, line in ((4, "e2e4 a7a6"), (3, "d2d4 a6a5"), (2, "a2a3 b8a6"), (1, "c2c3 b7b6")):
        play(g, line); assert why(g, "banish") == f"It is charging: {n} more turn{'' if n == 1 else 's'}."
    play(g, "b2b3 h7h6"); assert why(g, "banish") is None
    cast(g, "banish", sq="f6"); assert at(g, "f6") == "" and not g.rites and why(g, "banish").startswith("It rests for 5") and g.b.turn


def test_ritual_pawns_two_at_a_time_and_going_home():
    g = game("ritual", w=["frost", "banish", "haste"]); play(g, "e2e4 a7a6")
    cast(g, "frost", sq="e4"); assert g.rites[0]["n"] == 3              # (a pawn takes a turn longer)
    play(g, "g1f3 a6a5"); cast(g, "banish", sq="f3"); play(g, "b1c3 b7b6"); assert why(g, "haste") == "Only two rituals at a time."
    g.push("f3g1"); g.push("b6b5"); assert why(g, "banish") == "It doesn't charge on your first two ranks."
    n = next(r["n"] for r in g.rites if r["id"] == "banish"); play(g, "a2a3 h7h6"); assert next(r["n"] for r in g.rites if r["id"] == "banish") == n
    g.push("g1f3"); g.push("h6h5"); assert next(r["n"] for r in g.rites if r["id"] == "banish") == n - 1


def test_ritual_taking_the_bearer_breaks_it_and_it_stays_a_secret():
    g = game("ritual", w=["blink", "haste"]); play(g, "e2e4 d7d5"); cast(g, "blink", sq="e4"); play(g, "g1f3")
    v = g.view("b")["spell"]
    assert v["rites"] == [{"sq": "e4", "owner": "w", "age": 0, "on": True}] and "blink" not in json.dumps(v) and v["sides"]["w"]["tempo"] is None
    g.push("d5e4"); assert not g.rites and why(g, "blink", "w") == "It rests for 4 more turns." and "blink" in json.dumps(g.view("b")["spell"]["events"])


def test_curse_the_first_one_and_what_the_other_side_sees():
    g = SP.CurseGame(True, random.Random(1))
    for bad in (["stone", "a2"], ["stone"], ["frost", "a3"], ["stone", "a9"], None, ["stone", 3]):
        with pytest.raises(ValueError):
            g.choose("w", bad)
    g.choose("w", ["toad", "f6"]); assert "f6" not in json.dumps(g.view("b")["spell"]) and g.view("b")["spell"]["hints"] == []
    with pytest.raises(ValueError, match="First both"):
        g.push("e2e4")
    g.choose("b", ["doom", "c3"])
    v = g.view("b")["spell"]; assert v["hints"] == [["f3", "f4", "f5", "f6"]] and "toad" not in json.dumps([v["events"], v["hints"], v["curses"]]) and [x["sq"] for x in v["curses"]] == ["c3"]
    play(g, "e2e4 f7f5"); assert g.view("b")["spell"]["hints"] == [["f3", "f4", "f6"]]                                                 # (nothing happened there: so it isn't on f5)


def test_curse_toad():
    g = game("curse", w=["toad", "f6"], b=["stone", "a3"]); play(g, "e2e4 g8f6")
    assert at(g, "f6") == "p" and g.hexes[0]["was"] == "N" and g.why_not("w", "toad").endswith(".")
    play(g, "e4e5 e7e6 e5f6"); assert not g.hexes
    g = game("curse", w=["toad", "f6"], b=["stone", "a3"]); play(g, "e2e4 g8f6 h2h3 a7a6 h3h4 b7b6 h4h5 c7c6 a2a3 d7d6 b2b3 a6a5"); assert at(g, "f6") == "p" and g.hexes[0]["left"] == 1
    play(g, "c2c3 b6b5"); assert at(g, "f6") == "n" and not g.hexes          # or after six turns
    g = game("curse", w=["toad", "f6"], b=["stone", "a3"]); play(g, "e2e4 g8f6 h2h3 f6f5 h3h4 f5e4"); assert at(g, "e4") == "n" and not g.hexes          # it takes something: a knight again
    g = game("curse", w=["toad", "e5"], b=["stone", "a3"]); play(g, "a2a4 e7e5"); assert at(g, "e5") == "p" and not g.hexes and g.sides["w"].rest["toad"]        # wasted on a pawn


def test_curse_stone():
    g = game("curse", w=["stone", "f6"], b=["toad", "a3"]); play(g, "e2e4 g8f6 h2h3")
    assert not any(u.startswith("f6") for u in g.legal())
    with pytest.raises(ValueError, match="stone"):
        g.push("f6e4")
    play(g, "b8c6 h3h4 a7a6 a2a4"); assert g.hexes[0]["left"] == 1; play(g, "b7b6 a4a5"); assert not g.hexes and any(u.startswith("f6") for u in g.legal())            # after three turns
    g = game("curse", w=["stone", "f6"], b=["toad", "a3"]); play(g, "e2e4 g8f6 h2h3"); assert g.hexes; g.push("e7e6"); assert not g.hexes            # or a friend steps next to it


def test_curse_doom():
    g = game("curse", w=["doom", "f6"], b=["toad", "a3"]); play(g, "e2e4 g8f6 h2h3 a7a6 h3h4 a6a5 h4h5"); assert at(g, "f6") == "n"
    play(g, "a5a4"); assert at(g, "f6") == "" and not g.hexes
    g = game("curse", w=["doom", "f6"], b=["toad", "a3"]); play(g, "e2e4 g8f6 h2h3 f6e4"); assert at(g, "e4") == "n" and not g.hexes            # a capture saves it


def test_curse_shame_and_rage():
    g = game("curse", w=["shame", "f6"], b=["toad", "a3"]); play(g, "e2e4 g8f6 h2h3"); assert "f6e4" not in g.legal() and "f6d5" in g.legal()
    with pytest.raises(ValueError, match="shamed"):
        g.push("f6e4")
    g.push("f6g8"); assert not g.hexes                                  # home again: free
    g = game("curse", w=["rage", "f6"], b=["toad", "a3"]); play(g, "e2e4 g8f6 h2h3"); assert g.legal() == ["f6e4"]
    with pytest.raises(ValueError, match="raging"):
        g.push("a7a6")
    g.push("f6e4"); assert not g.hexes


def test_curse_laying_moving_and_the_king():
    g = game("curse", w=["stone", "e6"], b=["toad", "a3"])
    assert why(g, "stone") == "It lies on e6. You can move it in 3 turns."
    cast(g, "doom", sq="f6"); assert why(g, "rage") == "One curse a turn."
    play(g, "a2a4 a7a6"); assert why(g, "rage") == "Only two curses at a time."
    play(g, "a4a5 b7b6 h2h3 h7h6"); assert why(g, "stone") is None; cast(g, "stone", sq="c5"); assert sorted(sq(x["sq"]) for x in g.curses if x["owner"] == "w") == ["c5", "f6"]
    with pytest.raises(ValueError):
        cast(game("curse"), "doom", sq="e2")
    g = game("curse", "4k3/7p/8/8/8/8/7P/4K3 b - - 0 1", w=["doom", "e6"], b=["toad", "a3"]); play(g, "e8e7 e1e2 e7e6"); assert not g.hexes and not [x for x in g.curses if x["owner"] == "w"]


def test_a_card_without_a_square_says_so():
    g = game("hidden", w=["reinforce"], tempo=9); h = g.view("w")["spell"]["hand"]
    assert next(x for x in h if x["id"] == "reinforce")["why"] and next(x for x in h if x["id"] == "bluff")["why"] is None


# ================================================================ rooms
def room(kind, mode="friend", tc=(180, 2)):
    r = ONL.create(mode, kind, list(tc) if tc else None, "w", "Ann")
    if mode == "friend":
        r.join(None, "Ben")
    r.bot_here = mode == "bot"
    return r


def test_a_draft_goes_on_when_somebody_is_late(monkeypatch):
    now = [1000.0]; monkeypatch.setattr(ONL, "_now_ms", lambda: now[0])
    r = room("draft"); r.conns[object()] = {"seat": "w"}; monkeypatch.setattr(r, "online", lambda c: c == "b")
    assert r.pick_left() == ONL.PICK_MS and not r.flag() and r.snapshot("w")["pick"] == ONL.PICK_MS
    with pytest.raises(ValueError, match="other side's pick"):
        r.pick("w", r.game.pool[0])
    r.pick("b", r.game.pool[0]); assert r.choosing() == ["w"] and r.pick_left() == ONL.AWAY_MS                                          # (White has lost the connection: more time)
    now[0] += ONL.AWAY_MS - 1; assert not r.flag()
    now[0] += 2; assert r.flag() and len(r.game.picks) == 2 and r.game.picks[1][0] == "w"
    for _ in range(20):
        now[0] += ONL.AWAY_MS + 1; r.flag()
    assert not r.choosing() and len(r.snapshot("w")["legal"]) == 20 and "pick" not in r.snapshot("w")
    pool = list(r.game.pool); r.resign("w"); r.ask_rematch("w"); r.ask_rematch("b"); assert r.choosing() == ["b"] and not r.game.picks and r.game.pool != pool


def test_rooms_know_whose_button_it_is():
    r = room("hidden"); r.choose("w", six("banish")); r.choose("b", six("blink")); g = r.game
    with pytest.raises(ValueError):
        r.call("b")
    g.sides["w"].tempo = g.sides["b"].tempo = 6; r.card("w", 6, "bluff", {}); r.move("w", "e2e4")
    with pytest.raises(ValueError):
        r.sacrifice("b", "a7", "blink")
    with pytest.raises(ValueError):
        r.pick("b", "haste")
    r.call("b"); assert g.sides["b"].tempo == 9 and r.snapshot("b")["spell"]["call"]["now"] is False
    r = room("altar"); r.choose("w", six("sabotage")); r.choose("b", six("blink"))
    for k, u in enumerate(OPEN.split()):
        r.move("wb"[k % 2], u)
    with pytest.raises(ValueError):
        r.sacrifice("b", "a7", "blink")                                 # (not on the other side's turn)
    r.sacrifice("w", "b1", "sabotage"); assert r.snapshot("w")["spell"]["gift"]["left"] == 2 and r.snapshot("b")["spell"]["altar"] == {"w": False, "b": True}
    assert "sabotage" not in json.dumps(r.snapshot("b")["spell"]["events"])


@pytest.mark.parametrize("kind", ("draft", "hidden", "altar", "ritual", "curse"))
def test_against_a_bot(kind):
    r = room(kind, "bot")
    if kind == "draft":
        for _ in range(12):
            c = r.choosing()[0]; r.pick("w", r.game.left()[0], bot=c == "b")
    elif kind == "curse":
        r.choose("w", ["toad", "f6"], ["doom", "c3"])
    else:
        r.choose("w", list(SP.RITES)[:6] if kind == "ritual" else six())
    assert not r.choosing(); r.move("w", "e2e4"); t = r.snapshot("w")["think"]
    assert t["at"] == r.at() and not r.bot("w", {"at": "9:9:9", "uci": "e7e5"}) and r.bot("w", {"at": t["at"], "uci": "e7e5"})
    if kind == "curse":
        assert "toad" not in json.dumps([t["view"]["curses"], t["view"]["hints"]]) and "f6" in t["view"]["hints"][0]                       # (the bot only knows the file)
    s = r.snapshot("w"); assert s["undo"]; r.ask("w", "takeback"); assert r.game.moves == [] and r.game.turn() == "w"
