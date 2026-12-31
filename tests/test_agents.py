"""Double Agent: the referee (engine/agents.py) plays random games, and the browser's copy of the rules (class Agent in
static/online/vengine.js) follows them move by move, knowing both spies, one of them or none. Then the rules one by one, and what each
player is told."""
import json
import os
import random
import shutil
import subprocess
import sys

import chess
import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from engine import agents as AG
from engine import online as ONL

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NODE = shutil.which("node")

FOLLOW = r"""
const E = require(process.argv[1]), games = JSON.parse(require("fs").readFileSync(0, "utf8")), sort = a => a.slice().sort(), bad = [], seen = { moves: 0, checked: 0, turned: 0, wrong: 0, right: 0, saved: 0 };
const say = (g, i, what, a, b) => { if (bad.length < 8) bad.push([g.start, i, g.moves.slice(0, i).slice(-6).join(" "), what, a, b].map(x => (typeof x === "string" ? x : JSON.stringify(x))).join(" | ")); };
const face = p => JSON.stringify([p.h1, p.h2, p.s1, p.s2, p.fl, [...p.at], [...p.spy], [...p.b], [...p.kings], [...p.count], p.mg, p.eg, p.phase, p.ep, p.half, p.full, p.turn, [...p.cr]]);
for (const g of games) {
  const p = E.start("agent", g.start), base = g.start.split(" ").slice(0, 6).join(" "), [w, b] = g.start.split(" ")[6].split(":"), eyes = [`${w}:-`, `-:${b}`, "-:-"].map(x => E.start("agent", `${base} ${x}`));
  for (let i = 0; i <= g.moves.length; i++) {
    const w = g.steps[i], o = p.over(), legal = o ? [] : p.legal();
    if (JSON.stringify(sort(legal)) !== JSON.stringify(sort(w.legal))) say(g, i, "legal", sort(legal), sort(w.legal));
    if (JSON.stringify(o) !== JSON.stringify(w.over)) say(g, i, "over", o, w.over);
    for (const q of [p, ...eyes]) { if (JSON.stringify(q.rows()) !== JSON.stringify(w.rows)) say(g, i, "rows", q.fen(), ""); if (q.view().check !== w.check) say(g, i, "check", q.view().check, w.check); if (JSON.stringify(q.view().last) !== JSON.stringify(w.last)) say(g, i, "last", q.view().last, w.last); }
    if (!o) for (const q of [p, ...eyes]) if (JSON.stringify(sort(q.accusable())) !== JSON.stringify(sort(w.accuse))) say(g, i, "accuse", q.accusable(), w.accuse);
    if (!o) { const mine = eyes[p.turn]; if (JSON.stringify(sort(mine.legal())) !== JSON.stringify(sort(w.legal))) say(g, i, "legal for the mover", mine.legal(), w.legal); if (p.check(p.turn) && legal.length === 1 && legal[0][1] === "@") seen.saved++; }
    if (i % 4 === 0 && !o) {
      const was = face(p), all = p.moves(); seen.checked++; for (const m of all) { p.make(m); p.undo(); if (face(p) !== was) { say(g, i, "undo", p.uci(m), ""); break; } }
      if (face(p.copy()) !== was) say(g, i, "copy", "", "");
      const f = p.fen(), q = E.start("agent", f); if (q.fen() !== f) say(g, i, "fen", f, q.fen()); if (JSON.stringify(sort(q.legal())) !== JSON.stringify(sort(p.legal()))) say(g, i, "fen moves", f, "");
    }
    if (i === g.moves.length) break; const u = g.moves[i];
    for (const q of [p, ...eyes]) { const san = q.san(u); if (san.replace("#", "+") !== w.san.replace("#", "+")) say(g, i, "san", san, w.san); q.play(u); if (q.played[i] !== u) say(g, i, "played", q.played[i], u); }
    if (!w.san.includes("#") !== !((p.over() || {}).why === "checkmate")) say(g, i, "mate sign", w.san, "");
    seen.moves++; if (u[0] === "T") seen.turned++; if (u[0] === "A") seen.wrong++; if (u.includes(",")) seen.right++;
  }
}
console.log(JSON.stringify({ bad, ...seen }));
"""


def play(rng, most=110):
    g, steps = AG.AgentGame({c: AG.anyone(c) for c in "wb"}), []

    def look():
        v = g.view("w")
        return {"legal": g.legal(), "over": g.over, "rows": v["rows"], "check": v["check"], "last": v["last"], "accuse": g.accusable()}
    shy = rng.random() < 0.6                                # (some spies wait: turning later, or as an answer)
    while not g.over and len(g.moves) < most:
        steps.append(look())
        n = len(g.moves)
        can = g.accusable()
        spy = g.at[g.spy[AG.other(g.turn())]]
        right = [q for q in can if spy is not None and q == chess.square_name(spy)]
        if right and rng.random() < 0.3:
            g.accuse(g.turn(), right[0])
        elif can and rng.random() < 0.08:
            g.accuse(g.turn(), rng.choice(can))
        if len(g.moves) == n:
            ms = g.legal()
            turn = [u for u in ms if u[1] == "@"]
            if turn and (len(ms) == 1 or rng.random() < (0.05 if shy else 0.5)):
                g.push(turn[0])
            else:
                ms = [u for u in ms if u[1] != "@"] or turn
                take = [u for u in ms if u[1] != "@" and g.b.piece_at(chess.parse_square(u[2:4]))]
                check = [u for u in ms if u[1] != "@" and g.b.gives_check(chess.Move.from_uci(u))]
                far = [u for u in ms if u[1] != "@" and g.b.piece_type_at(chess.parse_square(u[:2])) in (chess.KNIGHT, chess.BISHOP)]
                g.push(rng.choice(check if check and rng.random() < 0.5 else take if take and rng.random() < 0.3 else far if far and rng.random() < 0.35 else ms))
        steps[-1]["san"] = g.sans[-1]
    steps.append(look())
    return {"start": g.start_fen, "moves": g.moves, "steps": steps}


@pytest.mark.skipif(NODE is None, reason="node is not installed")
@pytest.mark.parametrize("part", range(4))
def test_the_browser_knows_the_same_rules(part):
    rng = random.Random(70 + part)
    random.seed(part)
    games = [play(rng) for _ in range(16)]
    r = subprocess.run([NODE, "-e", FOLLOW, os.path.join(HERE, "static", "online", "vengine.js")], input=json.dumps(games), capture_output=True, text=True, encoding="utf-8")
    assert r.returncode == 0, r.stderr[-2000:]
    out = json.loads(r.stdout)
    assert out["bad"] == [], "\n".join(out["bad"])
    assert out["moves"] > 900 and out["turned"] > 6 and out["wrong"] > 3 and out["right"] > 2, out


# ---------------------------------------------------------------- the rules one by one
def at(fen, w=None, b=None, **spots):
    """A position in the middle of a game. `spots`: where a piece of the start stands now (g8="c3"); the others are taken."""
    g = AG.AgentGame({"w": w or "b8", "b": b or "b1"})
    g.b = chess.Board(fen)
    g.at = {h: chess.parse_square(spots[h]) if h in spots else None for h in AG.HOMES}
    g.seen = {g._key(): 1}
    return g


def turns(g):
    return [u for u in g.legal() if u[1] == "@"]


def test_recruiting():
    g = AG.AgentGame()
    assert g.legal() == [] and g.waits == {"w", "b"}
    for bad in ("g1", "d8", "a7", None, 3, ["g8"]):
        with pytest.raises(ValueError):
            g.choose("w", bad)
    g.choose("w", "g8")
    assert g.legal() == []
    g.unchoose("w")
    g.choose("w", "c8")
    g.choose("b", "f1")
    with pytest.raises(ValueError):
        g.choose("w", "g8")
    assert len(g.legal()) == 20 and g.start_fen.endswith(" c8:f1")


def test_a_spy_turns_only_on_your_half_until_the_other_one_has_turned():
    fen = "4k3/8/8/4n3/8/2N5/8/4K3 w - - 0 1"
    assert turns(at(fen, "g8", "b1", g8="e5", b1="c3")) == []
    assert turns(at("4k3/8/8/8/4n3/2N5/8/4K3 w - - 0 1", "g8", "b1", g8="e4", b1="c3")) == ["T@e4"]
    g = at(fen, "g8", "b1", g8="e5", b1="c3")
    g.turned["b"] = True
    assert turns(g) == ["T@e5"]
    g.push("T@e5")
    assert g.b.piece_at(chess.E5) == chess.Piece(chess.KNIGHT, chess.WHITE) and g.turn() == "b" and g.sans == ["turn Ne5"] and g.turned["w"]
    g.push("e8e7")
    assert turns(g) == []                                   # (once a game)


def test_turning_gives_no_check_and_leaves_the_king_safe():
    assert turns(at("8/8/4k3/8/3n4/8/8/4K3 w - - 0 1", "g8", g8="d4")) == []                   # the knight would give check
    assert turns(at("4k3/8/8/8/8/8/3n4/r3K3 w - - 0 1", "g8", g8="d2")) == []                   # the rook's check stays
    assert turns(at("4k3/8/8/8/8/3n4/8/4K3 w - - 0 1", "g8", g8="d3")) == ["T@d3"]               # the check comes from the spy itself: turning ends it


def test_no_mate_while_a_spy_can_turn():
    corner = "6k1/8/8/8/8/8/5nPP/6RK w - - 0 1"                # a smothered mate by the knight on f2
    assert chess.Board(corner).is_checkmate()
    g = at(corner, "g8", g8="f2")
    assert g.legal() == ["T@f2"]
    g.push("T@f2")
    assert g.over is None and not g.b.is_check()
    g = at("6k1/8/8/8/8/7n/6PP/6RK b - - 0 1", "g8", g8="h3")
    g.push("h3f2")
    assert g.over is None and g.sans == ["Nf2+"]
    g = at("6k1/8/8/8/8/7n/6PP/6RK b - - 0 1", "b8", g8="h3")
    g.push("h3f2")
    assert g.over == {"winner": "b", "why": "checkmate"} and g.sans == ["Nf2#"]


def test_accusing():
    fen = "4k3/8/8/4N3/2B5/8/8/4K3 w - - 0 1"
    g = at(fen, b="g1", g1="e5", f1="c4")
    assert g.accusable() == ["e5"]                          # (the bishop stands on White's own half)
    with pytest.raises(ValueError):
        g.accuse("w", "c4")
    with pytest.raises(ValueError):
        g.accuse("b", "e5")
    assert g.accuse("w", "e5") and g.turn() == "w" and g.caught["b"] and g.view("w")["spies"]["found"] == "e5"
    with pytest.raises(ValueError):
        g.accuse("w", "e5")
    g.push("e5f3")
    assert g.moves == ["e5f3,e5"] and g.sans == ["caught Ne5, Nf3"] and g.view("b")["last"] == ["e5", "f3"]
    g.push("e8e7")
    assert g.accusable() == []
    g = at(fen, b="f1", g1="e5", f1="c4")
    assert g.accuse("w", "e5") is False and g.turn() == "b" and g.moves == ["A@e5"] and g.sans == ["accuse Ne5"] and g.named["w"]
    g = at("4k3/8/8/4N3/8/8/8/r3K3 w - - 0 1", b="g1", g1="e5")
    with pytest.raises(ValueError, match="check"):
        g.accuse("w", "e5")
    g = at(fen, b="g1", g1="e5", f1="c4")
    g.turned["b"] = True
    assert g.accusable() == []


def test_taking_back_plays_the_accusations_again():
    g = AG.AgentGame({"w": "g8", "b": "b1"})
    for u in "b1c3 g8f6 c3d5 f6e4".split():
        g.push(u)
    assert g.accuse("w", "d5")
    g.push("d2d3")
    g.push("a7a6")
    g.push("T@e4")
    assert g.moves[-3:] == ["d2d3,d5", "a7a6", "T@e4"] and g.sans[-3:] == ["caught Nd5, d3", "a6", "turn Ne4"]
    g.back(1)
    assert g.turned == {"w": False, "b": False} and g.named["w"] and g.caught["b"] and turns(g) == ["T@e4"]
    g.back(2)
    assert not g.named["w"] and not g.caught["b"] and g.accusable() == ["d5"] and g.spy == {"w": "g8", "b": "b1"}


# ---------------------------------------------------------------- at a table
def hush(snap, *squares):
    """Nothing in what this player is sent names these pieces as a spy."""
    s = snap["spies"]
    assert "both" not in s and s.get("mine") not in squares
    for word in (snap["start"].split()[6], json.dumps(snap.get("think"))):
        assert not any(q in word for q in squares), snap


def table(mode="friend", **k):
    r = ONL.Room(mode, "agent", k.get("tc"), "w", "Ann", k.get("level", 3))
    r.bot_here = True
    return r, (r.join(None, "Bo")[0] if mode == "friend" else None)


def test_the_other_spy_stays_secret():
    r, _ = table()
    r.choose("w", "g8")
    b = r.snapshot("b")
    assert b["spies"]["waits"] == ["b"] and b["spies"]["mine"] is None
    hush(b, "g8")
    r.choose("b", "b1")
    for u in ("b1c3", "g8f6", "c3d5", "f6e4"):
        r.move("w" if r.game.turn() == "w" else "b", u)
        hush(r.snapshot("w"), "b1")
        hush(r.snapshot("b"), "g8")
        hush(r.snapshot("spectator"), "b1", "g8")
    w = r.snapshot("w")
    assert "T@e4" in w["legal"] and w["spies"]["at"] == "e4" and w["spies"]["accuse"] == ["d5"]
    assert r.snapshot("b")["legal"] == [] and "mine" not in r.snapshot("spectator")["spies"]
    # a forged "wrong accusation" is judged like any other, and what follows a comma is not read
    r.move("w", "A@d5")
    assert r.game.turn() == "w" and r.game.caught["b"] and len(r.game.moves) == 4
    r.move("w", "d2d3,g1")
    assert r.game.moves[-1] == "d2d3,d5"
    r.resign("b")
    done = r.snapshot("w")
    assert done["spies"]["both"] == {"w": "g8", "b": "b1"} and done["start"].endswith(" g8:b1")
    assert not r._can_take_back("w", True)
    assert not r.ask_rematch("w") and r.ask_rematch("b") and r.choosing() == ["b", "w"]


def test_a_wrong_accusation_costs_the_move():
    r, _ = table(tc=[60, 0])
    r.choose("w", "g8")
    r.choose("b", "g1")
    for u in ("b1c3", "g8f6", "c3d5", "f6e4"):
        r.move(r.game.turn(), u)
    with pytest.raises(ValueError):
        r.accuse("b", "e4")
    r.accuse("w", "d5")
    assert r.game.turn() == "b" and r.game.moves[-1] == "A@d5" and r.running == "b"
    with pytest.raises(ValueError):
        r.accuse("w", "d5")


def test_sixty_seconds_to_recruit(monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(ONL, "_now_ms", lambda: now[0])
    r, _ = table()
    r.conns = {1: {"seat": "w", "token": None}, 2: {"seat": "b", "token": None}}
    assert r.pick_left() == 60000
    r.choose("w", "f8")
    now[0] += 59000
    assert not r.flag() and r.choosing() == ["b"] and r.snapshot("b")["pick"] == 1000
    now[0] += 2000
    assert r.flag() and r.choosing() == [] and r.game.spy["w"] == "f8" and r.game.spy["b"] in AG.offers("b")
    assert "pick" not in r.snapshot("w")


def test_against_a_bot_and_on_one_screen():
    r, _ = table("bot")
    assert r.choosing() == ["w"] and r.pick_left() is None and not r.bot_turn()
    r.choose("w", "g8")
    r.move("w", "e2e4")
    t = r.snapshot("w")["think"]
    assert t["view"]["start"].split()[6] == "-:" + r.game.spy["b"]             # (the bot isn't told the player's spy)
    assert r.bot("w", {"uci": "g8f6", "ply": 1}) and r.game.turn() == "w"
    r = ONL.Room("local", "agent", None, "w", "", 3)
    assert r.snapshot("both")["spies"]["offers"] == AG.offers("w")
    r.choose("both", "c8")
    s = r.snapshot("both")
    assert s["spies"]["waits"] == ["b"] and s["spies"]["mine"] is None
    hush(s, "c8")
    r.choose("both", "c1")
    r.move("both", "e2e4")
    hush(r.snapshot("both"), "c8")
