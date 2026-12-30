"""Drawback Chess: the referee (engine/drawbacks.py) plays random games, and the browser's copy of the rules (class Bent in
static/online/vengine.js) follows them move by move. Then the rules one by one, and what each player is told."""
import json
import os
import random
import shutil
import subprocess
import sys

import chess
import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from engine import drawbacks as DB
from engine import online as ONL

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NODE = shutil.which("node")
IDS = list(DB.RULES)

FOLLOW = r"""
const E = require(process.argv[1]), games = JSON.parse(require("fs").readFileSync(0, "utf8")), sort = a => a.slice().sort(), bad = [], seen = { moves: 0, checked: 0 };
const say = (g, i, what, a, b) => { if (bad.length < 8) bad.push([g.start, i, g.moves.slice(0, i).slice(-6).join(" "), what, a, b].map(x => (typeof x === "string" ? x : JSON.stringify(x))).join(" | ")); };
const face = p => JSON.stringify([p.h1, p.h2, p.s1, p.s2, p.gone, [...p.mem], [...p.b], [...p.kings], [...p.count], p.mg, p.eg, p.ep, p.half, [...p.cr]]);
for (const g of games) {
  const p = E.start("drawback", g.start), sus = [0, 1].map(c => { const id = g.start.split(" ")[6].split(":")[c]; return id === "-" ? null : { id, s: new E.Suspects(c, E.BENTS, g.start.split(" ").slice(0, 6).join(" ")) }; });
  for (let i = 0; i <= g.moves.length; i++) {
    const w = g.steps[i], o = p.over(), legal = o ? [] : p.legal();
    if (JSON.stringify(sort(legal)) !== JSON.stringify(sort(w.legal))) say(g, i, "legal", sort(legal), sort(w.legal));
    if (JSON.stringify(o) !== JSON.stringify(w.over)) say(g, i, "over", o, w.over);
    if (JSON.stringify(p.rows()) !== JSON.stringify(w.rows)) say(g, i, "rows", p.fen(), "");
    if (!o && p.view().check !== w.check) say(g, i, "check", p.view().check, w.check);
    for (const c of [0, 1]) if (p.has[c] && p.state(c) !== w.state[c]) say(g, i, "state", [p.state(0), p.state(1)], w.state);
    if (i % 5 === 0 && !o) {                                       // taking back leaves nothing behind, the captures are the captures, and the text of a position says it all
      const was = face(p), all = p.moves(), caps = new Int32Array(1024), n = p.gen(caps, 0, true), list = Array.from(caps.subarray(0, n)); seen.checked++;
      for (const m of all) { p.make(m); p.undo(); if (face(p) !== was) { say(g, i, "undo", p.uci(m), ""); break; } }
      const x = { t: 0, f: 0, to: 0, got: 0, promo: 0, c: 0 }, want = all.filter(m => { p.see(m, x); return x.got || x.promo; }); if (JSON.stringify(sort(want)) !== JSON.stringify(sort(list))) say(g, i, "captures", list.map(m => p.uci(m)), want.map(m => p.uci(m)));
      const q = E.start("drawback", p.fen()); if (JSON.stringify(sort(q.legal())) !== JSON.stringify(sort(p.legal())) || q.s1 !== p.s1 || q.s2 !== p.s2) say(g, i, "fen", p.fen(), q.fen());
    }
    if (i === g.moves.length) break; const u = g.moves[i], san = p.san(u); if (san !== w.san) say(g, i, "san", san, w.san); p.play(u); seen.moves++; for (const s of sus) if (s) s.s.on(u);
  }
  sus.forEach((s, c) => { if (s && !s.s.left().includes(s.id) && !["broke the drawback", "no legal move"].includes((p.over() || {}).why)) say(g, g.moves.length, "detective", s.id, s.s.left()); });
}
console.log(JSON.stringify({ bad, ...seen }));
"""


def play(w, b, rng, most=90, start=None):
    g, steps = DB.DrawbackGame(chosen={"w": w, "b": b}, start_fen=start), []
    look = lambda: {"legal": g.legal(), "over": g.over, "rows": g.view("w")["rows"], "check": g.view("w")["check"], "state": [g._state("w") if g.has["w"] else 0, g._state("b") if g.has["b"] else 0]}
    while not g.over and len(g.moves) < most:
        steps.append(look())
        ms = g.legal()
        # (random moves alone castle and take far too rarely)
        good = [u for u in ms if g.b.is_castling(chess.Move.from_uci(u))] or [u for u in ms if g.b.piece_at(chess.parse_square(u[2:4])) and rng.random() < 0.4] or ms
        g.push(rng.choice(good))
        steps[-1]["san"] = g.sans[-1]
    steps.append(look())
    return {"start": g.start_fen, "moves": g.moves, "steps": steps, "over": g.over}


@pytest.mark.skipif(NODE is None, reason="node is not installed")
@pytest.mark.parametrize("part", range(4))
def test_the_browser_knows_the_same_rules(part):
    rng = random.Random(50 + part)
    games = [play(k, rng.choice(IDS + [None]), rng) for k in IDS] + [play(rng.choice(IDS + [None]), k, rng) for k in IDS]
    # (and castling through attacks, where a king can be taken on the square it has left)
    lines = ["r3k2r/pp4pp/8/2b1n3/2B1N3/8/PP4PP/R3K2R w KQkq - 0 1", "4k3/8/8/8/8/4r3/3p1p2/R3K2R w KQ - 0 1", "r3k2r/3P1P2/8/1B2R3/8/8/8/4K3 b kq - 0 1", "r3k2r/8/8/3QQ3/3qq3/8/8/R3K2R w KQkq - 0 1"]
    calm = [None, None] + [k for k in IDS if not DB.RULES[k].lost]                    # (these positions would be lost at once by some of the others)
    games += [play(rng.choice(calm), rng.choice(calm), rng, 24, f) for f in lines for _ in range(20)] + [play("homebody", None, rng, 4, "4k3/8/8/8/8/p7/P7/K7 b - - 0 1")]        # (the last one: no legal move)
    r = subprocess.run([NODE, "-e", FOLLOW, os.path.join(HERE, "static", "online", "vengine.js")], input=json.dumps(games), capture_output=True, text=True, encoding="utf-8")
    assert r.returncode == 0, r.stderr[-2000:]
    out = json.loads(r.stdout)
    assert out["bad"] == [], "\n".join(out["bad"])
    assert out["moves"] > 3000 and out["checked"] > 600
    assert {"took the king", "took the castling king", "broke the drawback", "no legal move"} <= {g["over"]["why"] for g in games if g["over"]}


# ================================================================ rule by rule
def game(w=None, b=None, fen=None, moves=""):
    g = DB.DrawbackGame(chosen={"w": w, "b": b}, start_fen=fen)
    for u in moves.split():
        g.push(u)
    return g


def can(g, u):
    return u in g.legal()


BARE = "4k3/8/8/8/8/8/8/4K3 w - - 0 1"
RULE = [   # drawback, position, moves before, allowed now, forbidden now
    ("gentle", "4k3/8/8/3p4/8/2N1P3/8/4K3 w - - 0 1", "", "c3b5 e3e4", "c3d5"),
    ("clergy", "4k3/8/8/3p4/8/1B6/8/4K3 w - - 0 1", "", "b3c4", "b3d5"),
    ("regal", "3rk3/8/8/8/8/8/8/3QK3 w - - 0 1", "", "d1d7", "d1d8"),
    ("unarmed", "4k3/8/8/8/8/8/8/R3K2r w - - 0 1", "", "a1a8", "h1e1"),
    ("harmless", "4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1", "", "e4e5", "e4d5"),
    ("horses", "4k3/8/8/3n4/4P3/8/8/3QK3 w - - 0 1", "", "e4e5 d1d4", "e4d5 d1d5"),
    ("proud", "4k3/8/8/3p4/4P3/8/8/3QK3 w - - 0 1", "", "e4d5", "d1d5"),
    ("respect", "4k3/8/8/3r1n2/4P3/8/8/2RBK3 w - - 0 1", "", "c1c5", "e4d5 e4f5"),
    ("edge", "r3k3/8/2p5/8/8/8/6B1/R3K3 w - - 0 1", "", "g2c6 a1a7", "a1a8"),
    ("onebite", "4k3/8/8/3p4/4P3/5p2/6P1/4K3 w - - 0 1", "g2f3 d5d4", "f3f4", "e1e9"),
    ("norevenge", "4k3/8/8/3p4/4P3/3P4/8/4K3 b - - 0 1", "d5e4", "d3d4", "d3e4"),
    ("evens", "4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1", "", "e4e5", "e4d5"),
    ("shortsight", "4k3/8/8/3p1p2/4P3/8/8/3QK3 w - - 0 1", "", "e4d5 d1d4", "d1d5"),
    ("knightsfirst", "4k3/8/8/3p4/4P3/2N5/8/4K3 w - - 0 1", "", "c3d5 e4e5", "e4d5"),
    ("homeguard", "4k3/8/8/3p4/2p1P3/3P4/8/4K3 w - - 0 1", "", "d3c4", "e4d5"),
    ("restless", None, "g1f3 a7a6", "b1c3", "f3g5"),
    ("contrary", None, "g1f3 b8c6", "e2e4", "b1c3 f3g5"),
    ("homebody", "4k3/8/8/8/8/8/8/R3K2R w KQ - 0 1", "", "a1a2", "e1g1 e1e2"),
    ("nightqueen", "4k3/8/8/8/8/8/8/3QK3 w - - 0 1", "", "d1d2 d1d4", "d1d3 d1c2"),
    ("tiredrooks", "4k3/8/8/8/8/8/8/R3K3 w Q - 0 1", "", "a1a3 e1c1", "a1a4"),
    ("tiredbishops", "4k3/8/8/8/8/8/6B1/4K3 w - - 0 1", "", "g2e4", "g2d5"),
    ("onward", "4k3/8/8/8/3R4/8/8/4K3 w - - 0 1", "", "d4d5 d4a4", "d4d3"),
    ("singlesteps", None, "", "e2e3", "e2e4"),
    ("humble", "4k3/P7/8/8/8/8/8/4K3 w - - 0 1", "", "a7a8n", "a7a8q a7a8r a7a8b"),
    ("stiffqueen", "4k3/8/8/8/3Q4/8/8/4K3 w - - 0 1", "", "d4d5 d4a4", "d4e5"),
    ("haunted", None, "", "e2e3 c2c4", "e2e4 d2d4"),
    ("dfile", None, "", "e2e4", "d2d4 d2d3"),
    ("laterise", None, "e2e4 a7a6", "f1e2", "d1h5"),
    ("nosidestep", "4k3/8/8/8/8/8/8/R3K3 w Q - 0 1", "", "a1a5 e1c1", "a1b1"),
    ("patient", None, "e2e4 a7a6", "g1f3", "d2d4"),
    ("panic", "4k3/8/8/8/4r3/8/3P4/R3K3 w - - 0 1", "", "e1f1", "a1a2 d2d4"),
    ("royalwalk", "4k3/8/8/8/8/8/P7/4K3 w - - 0 1", "a2a3 e8d8 a3a4 d8e8 a4a5 e8d8", "e1e2", "a5a6"),
]


@pytest.mark.parametrize("rule", RULE, ids=[r[0] for r in RULE])
def test_what_a_drawback_forbids(rule):
    k, fen, before, yes, no = rule
    for w, b in ((k, None),):
        g, free = game(w, b, fen, before), game(None, None, fen, before)
        for u in yes.split():
            assert can(g, u), f"{k}: {u} should be allowed"
        for u in no.split():
            assert not can(g, u), f"{k}: {u} should be forbidden"
        assert set(g.legal()) <= set(free.legal())
    assert {r[0] for r in RULE} | {i for i, r in DB.RULES.items() if r.lost} == set(IDS)


def test_ways_to_lose():
    g = game("lovestory", None, "3rk3/8/8/8/8/8/8/3QK3 w - - 0 1", "d1d8 e8d8"); assert g.over == {"winner": "b", "why": "broke the drawback"}
    g = game(None, "paperking", "4k3/8/8/8/8/8/8/R3K3 w - - 0 1", "a1a7 e8f8 a7f7"); assert g.over == {"winner": "w", "why": "broke the drawback"}
    g = game("paperking", None, "4k3/8/8/8/8/8/3r4/6K1 w - - 0 1", "g1f1 d2e2"); assert g.over["winner"] == "b"
    g = game("numbers", None, "3rk3/8/8/8/8/8/1P1P4/4K3 b - - 0 1", "d8d2"); assert g.over is None and len(g.legal()) > 0
    g = game("numbers", None, "3rk3/p7/8/8/8/8/1P1P4/4K3 b - - 0 1", "d8d2 b2b3 a7a6 b3b4 d2d8 e1e2"); assert g.over is None
    g = game("numbers", None, "3rk3/pp6/8/8/8/8/1P1P4/4K3 b - - 0 1", "d8d2"); assert g.over == {"winner": "b", "why": "broke the drawback"}
    g = game("lasttower", None, "4k3/8/8/8/8/8/6b1/4K2R b - - 0 1", "g2h1"); assert g.over["winner"] == "b"
    g = game(None, None, "7k/8/8/8/8/p7/P7/K7 w - - 0 1", "a1b1 h8g8 b1a1"); assert g.over is None
    g = game("homebody", None, "4k3/8/8/8/8/p7/P7/K7 b - - 0 1", "e8e7"); assert g.over == {"winner": "b", "why": "no legal move"}
    g = game(None, None, "4k3/8/8/8/8/8/p7/K7 w - - 0 1", "a1a2"); assert g.over == {"winner": None, "why": "only the kings are left"}


def test_there_is_no_check_and_a_king_can_be_taken():
    g = game(None, None, None, "e2e4 f7f6 d1h5"); assert g.view("b")["check"] and "g7g6" in g.legal() and "a7a6" in g.legal()
    g.push("a7a6"); g.push("h5e8"); assert g.over == {"winner": "w", "why": "took the king"} and g.sans[-1] == "Qxe8" and g.legal() == []
    g = game("regal", None, None, "e2e4 f7f6 d1h5 a7a6"); assert "h5e8" not in g.legal()                        # (a drawback holds for the king as well)


@pytest.mark.parametrize("fen,castle,take,san", [
    ("4k3/8/8/8/8/4r3/8/4K2R w K - 0 1", "e1g1", "e3e1", "Rxe1"),                                         # out of an attack: the empty square
    ("4k3/8/8/8/2b5/8/8/4K2R w K - 0 1", "e1g1", "c4f1", "Bxf1"),                                         # through one: the rook stands there
    ("4k3/8/8/8/8/8/3p4/4K2R w K - 0 1", "e1g1", "d2e1q", "dxe1=Q"),                                      # a pawn hits the empty square
    ("r3k3/8/8/3Q4/8/8/8/4K3 b q - 0 1", "e8c8", "d5d8", "Qxd8"),
])
def test_a_king_that_castled_through_an_attack(fen, castle, take, san):
    g = game(None, None, fen, castle); assert take in g.legal()
    h = g.copy(); g.push(take); assert g.over["why"] == "took the castling king" and g.sans[-1] == san and g.over["winner"] == ("b" if " w " in fen else "w")
    assert not any(c and c[1] == "K" and c[0] == ("w" if " w " in fen else "b") for r in g.view("w")["rows"] for c in r)
    quiet = next(u for u in h.legal() if u[2:4] not in ("e1", "f1", "g1", "e8", "d8", "c8") and u != "d2d1q"); h.push(quiet); back = h.legal()[0]; h.push(back)
    assert h.passed == () and h.over is None                                                                  # (only in the very next move)


def test_a_pawn_does_not_walk_onto_the_king():
    g = game(None, None, "4k3/8/8/8/8/8/4p3/R3K3 w Q - 0 1", "e1c1"); assert "e2e1q" in g.legal()
    g.push("e2e1q"); assert g.over is None


# ================================================================ the table: choosing, the handicap, the secrets
def hush(snap, *ids):
    """No word of these drawbacks in what a player is sent (the list of all that are possible is no secret)."""
    s = json.loads(json.dumps(snap)); s["secret"].pop("pools", None)
    return not any(f'"{i}' in json.dumps(s) or f"{i}:" in json.dumps(s) or f":{i}" in json.dumps(s) for i in ids)


def test_choosing_and_the_secrets():
    r = ONL.create("friend", "drawback", [300, 3], "w", "Ann", weights=["heavy", "light"]); r.join(None, "Ben")
    a, b = r.snapshot("w"), r.snapshot("b")
    assert a["secret"]["waits"] == ["b", "w"] and a["legal"] == [] and len(a["secret"]["offers"]) == 3 and set(a["secret"]["offers"]) <= set(DB.pool("heavy")) and set(b["secret"]["offers"]) <= set(DB.pool("light"))
    assert a["secret"]["weights"] == {"w": "heavy", "b": "light"} == b["secret"]["weights"] and a["players"]["w"]["host"] and not a["players"]["b"]["host"]
    assert hush(b, *a["secret"]["offers"]) and hush(a, *b["secret"]["offers"]) and hush(r.snapshot("spectator"), *IDS)
    with pytest.raises(ValueError):
        r.choose("w", b["secret"]["offers"][0])
    with pytest.raises(ValueError):
        r.move("w", "e2e4")
    mine, his = a["secret"]["offers"][1], b["secret"]["offers"][2]
    r.choose("w", mine); assert r.snapshot("w")["secret"]["mine"] == mine and r.choosing() == ["b"]
    r.choose("w", None); assert r.choosing() == ["b", "w"]
    r.choose("w", mine); r.choose("b", his); assert r.choosing() == []
    with pytest.raises(ValueError):
        r.choose("w", None)
    for _ in range(6):
        if r.result:
            break
        t = r.game.turn(); r.move(t, r.game.legal()[0])
        assert hush(r.snapshot("b"), mine) and hush(r.snapshot("w"), his) and hush(r.snapshot("spectator"), mine, his) and r.snapshot("spectator")["start"].endswith("-:-")
        assert r.snapshot("w")["start"].endswith(f"{mine}:-") and r.snapshot("b")["start"].endswith(f"-:{his}")
    if not r.result:
        r.resign("b")
    s = r.snapshot("spectator"); assert s["secret"]["both"] == {"w": mine, "b": his} and s["start"].endswith(f"{mine}:{his}")
    from engine import accounts as ACC
    assert ACC.record(r, "w")["data"]["start"].endswith(f" {mine}:{his}")
    r.handicap("w", "none", "medium"); assert r.seats["w"]["weight"] == "none"
    with pytest.raises(ValueError):
        r.handicap("b", "light", "light")
    with pytest.raises(ValueError):
        r.handicap("w", "none", "none")
    r.ask_rematch("w"); r.ask_rematch("b")
    assert r.seats["b"]["name"] == "Ann" and r.game.heavy == {"w": "medium", "b": "none"} and r.choosing() == ["w"] and r.snapshot("b")["secret"]["offers"] == []


def test_taking_back_keeps_the_drawbacks():
    r = ONL.create("friend", "drawback", None, "w", "Ann"); _, t = r.join(None, "Ben")
    r.conns = {1: {"seat": "w", "token": r.host_token, "host": True}, 2: {"seat": "b", "token": t}}
    for c in "wb":
        r.choose(c, r.game.offers[c][0])
    has, offers = dict(r.game.has), dict(r.game.offers)
    for _ in range(3):
        r.move(r.game.turn(), r.game.legal()[0])
    fen = r.game.b.fen(); r.host_back("w"); assert r.game.has == has and r.game.offers == offers and len(r.game.moves) == 2 and r.game.b.fen() != fen
    r.ask("b", "takeback"); r.ask("w", "takeback"); assert len(r.game.moves) == 1
    r.resign("b")
    with pytest.raises(ValueError):
        r.host_back("w")


def test_against_a_bot_and_on_one_screen():
    r = ONL.create("bot", "drawback", None, "b", "Ann", 5, weights=["light", "heavy"]); r.bot_here = True; r.conns = {1: {"seat": "b", "token": r.host_token}}
    assert r.choosing() == ["b"] and r.game.has["w"] in DB.pool("heavy") and r.snapshot("b").get("think") is None
    r.choose("b", r.game.offers["b"][0]); k = r.snapshot("b")["think"]; assert k["view"]["start"].endswith(f'{r.game.has["w"]}:-') and k["view"]["pool"] == DB.pool("light")
    assert r.bot("b", {"uci": r.game.legal()[0], "ply": 0}) and len(r.game.moves) == 1
    r = ONL.create("local", "drawback", None, "w", "Ann"); s = r.snapshot("both"); assert s["secret"]["offers"] == r.game.offers["w"]
    r.choose("both", r.game.offers["w"][0]); s = r.snapshot("both"); assert s["secret"]["offers"] == r.game.offers["b"]
    s["secret"]["offers"] = []; assert hush(s, r.game.has["w"])         # (Black may be offered the same one: that says nothing about White)
    r.choose("both", r.game.offers["b"][1]); assert r.choosing() == [] and r.snapshot("both")["secret"]["mine"] == r.game.has["w"]
    r.move("both", r.game.legal()[0]); s = r.snapshot("both"); assert s["secret"]["mine"] == r.game.has["b"] and (r.game.has["w"] == r.game.has["b"] or hush(s, r.game.has["w"]))
    with pytest.raises(ValueError):
        ONL.create("friend", "drawback", None, "w", "Ann", weights=["none", "none"])
    with pytest.raises(ValueError):
        ONL.create("friend", "drawback", None, "w", "Ann", weights=["huge", 5])
    assert ONL.create("friend", "drawback", None, "w", "Ann").game.heavy == {"w": "medium", "b": "medium"}
