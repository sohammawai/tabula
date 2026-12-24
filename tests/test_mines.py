"""Mines in two places: the referee (engine/spells.py) and the engine in the player's browser (static/online/vengine.js), which draws the
arrows of Spyglass and Foresight. Both must agree on what a mine does, and the arrows must count the mines the player knows of.

    .venv\\Scripts\\python -m pytest -q tests/test_mines.py          (needs Node)
"""
import json
import os
import random
import shutil
import subprocess

import chess
import pytest

from engine import cards as CR
from engine import spells as SP

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(not NODE, reason="Node is not installed")


def node(script, data):
    """Run a script with the browser's engine as E and `data` as D; what it returns comes back."""
    code = "const E = require(process.argv[1]); let s = ''; process.stdin.on('data', d => (s += d)).on('end', () => { const D = JSON.parse(s); process.stdout.write(JSON.stringify((() => {" + script + "})())); });"
    r = subprocess.run([NODE, "-e", code, os.path.join(HERE, "static", "online", "vengine.js")], input=json.dumps(data), capture_output=True, text=True, encoding="utf-8", timeout=100)
    assert r.returncode == 0, r.stderr[-1500:]
    return json.loads(r.stdout)


def positions(n, seed):
    """Boards from random games, with mines of both sides on empty squares (and now and then under one's own piece)."""
    rng, out = random.Random(seed), []
    while len(out) < n:
        b = chess.Board()
        for _ in range(rng.randrange(6, 90)):
            m = list(b.legal_moves)
            if not m or b.is_game_over():
                break
            b.push(rng.choice(m))
        if b.is_game_over() or not any(b.legal_moves):
            continue
        mines = []
        for c in "wb":
            for sq in rng.sample(range(64), rng.randrange(1, 14)):
                if b.piece_at(sq) is None or b.color_at(sq) == (c == "w"):
                    mines.append((c, sq))
        out.append((b.fen(en_passant="xfen"), mines))
    return out


def sides(mines):
    return {c: sorted(chess.square_name(s) for o, s in mines if o == c) for c in "wb"}


@pytest.mark.parametrize("seed", range(4))
def test_the_page_and_the_referee_agree(seed):
    """Every legal move in boards full of mines: the same position afterwards, the same mines left, the same way to write it."""
    boards = positions(60, seed)
    page = node("""return D.map(([fen, mines]) => { const p = E.start("standard", fen, mines), out = {};
      for (const u of p.legal()) { const q = p.copy(), san = p.san(u); q.play(u); const o = q.over(); out[u] = [q.fen(), [1, 2].map(k => [...q.mine].map((m, s) => (m & k ? E.name(s) : "")).filter(Boolean).sort()), san, o ? [o.winner, o.why] : null]; }
      return out; });""", [(f, sides(m)) for f, m in boards])
    blown = moves = 0
    for (fen, mines), told in zip(boards, page):
        b = chess.Board(fen)
        assert set(told) == {m.uci() for m in b.legal_moves}
        for u, (after, left, san, over) in told.items():
            g = SP.SpellGame(False, random.Random(1))
            g.b, g.mines = chess.Board(fen), [{"owner": o, "sq": s} for o, s in mines]
            g.push(u)
            moves += 1
            blown += any(e.get("boom") for e in g.events)
            assert g.b.fen(en_passant="xfen").split()[:4] == after.split()[:4], (fen, mines, u)
            assert sides([(x["owner"], x["sq"]) for x in g.mines]) == {"w": left[0], "b": left[1]}, (fen, mines, u)
            assert g.sans == [san], (fen, mines, u)
            if g.over and g.over["why"] != "fifty moves":
                assert over == [g.over["winner"], g.over["why"]], (fen, mines, u)
    assert moves > 1000 and blown > 100


def test_taking_moves_back():
    """The search makes and takes back moves by the million: the board, its fingerprint and the mines must come back exactly."""
    n = node("""let n = 0, seed = 7; const rnd = k => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % k;
      const state = p => JSON.stringify([[...p.b], [...p.mine], p.h1, p.h2, p.mg, p.eg, p.phase, p.turn, p.ep, [...p.cr], [...p.kings], [...p.count], p.half, p.mp, p.lp, p.sp]);
      for (const [fen, mines] of D) { const p = E.start("standard", fen, mines), first = state(p), walk = d => { const was = state(p), ms = p.moves(); if (!d || !ms.length) return;
          for (let k = 0; k < 4; k++) { p.make(ms[rnd(ms.length)]); n++; const q = E.start("standard", p.fen(), { w: [...p.mine].flatMap((m, s) => (m & 1 ? [E.name(s)] : [])), b: [...p.mine].flatMap((m, s) => (m & 2 ? [E.name(s)] : [])) });
            for (const x of ["h1", "h2", "mg", "eg", "phase"]) if (p[x] !== q[x] && p.ep === q.ep) throw new Error(x + " differs after " + fen); walk(d - 1); p.undo(); if (state(p) !== was) throw new Error("not taken back: " + fen); } };
        walk(4); if (state(p) !== first) throw new Error("the board changed: " + fen); } return n;""", [(f, sides(m)) for f, m in positions(12, 9)])
    assert n > 3000


def best(fen, mines=None, only=None, ms=700):
    """The browser engine's first choice, asked the way the page asks it."""
    return node("""const out = []; E.serve({ do: "analyse", id: 1, v: "standard", fen: D.fen, moves: [], ms: D.ms, lines: 1, mines: D.mines, only: D.only }, m => out.push(m)); const l = out[out.length - 1].lines[0];
      return { move: l.moves[0], moves: l.moves, score: l.score, mate: l.mate };""", {"fen": fen, "mines": mines, "only": only, "ms": ms})


def test_threats_count_the_mines():
    # the knight fork on c2 wins the rook, unless c2 is mined
    fork = "r3k3/8/8/8/1n6/8/PP3PPP/R3K2R b - - 0 1"
    assert best(fork)["move"] == "b4c2"
    r = best(fork, {"w": ["c2"], "b": []})
    assert r["move"] != "b4c2" and r["score"] < 0
    assert best(fork, {"w": [], "b": ["c2"]})["move"] == "b4c2"            # (their own mine doesn't hurt them)
    # a queen for a knight is worth stepping on a mine
    assert best("4k3/8/8/8/2n5/8/3Q1PPP/6K1 b - - 0 1", {"w": ["d2"], "b": []})["move"] == "c4d2"
    # mate on a mined square is no mate, and mate on another one is found
    ladder = "7k/6pp/8/8/8/8/8/K2RR3 w - - 0 1"
    assert best(ladder)["mate"] == 1
    assert best(ladder, {"w": [], "b": ["d8"]})["move"] == "e1e8"
    assert best(ladder, {"w": [], "b": ["d8", "e8"]})["mate"] != 1
    # a king may step on a mine
    assert best("8/8/8/8/8/2q5/8/K6k w - - 0 1", {"w": [], "b": ["a2", "b1"]}, ms=100)["move"] in ("a1a2", "a1b1")


def test_only_the_allowed_moves_are_shown():
    """Foresight with a frozen piece: the best of the moves that may be played."""
    fen = "6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1"
    assert best(fen)["move"] == "a1a8"
    legal = [m.uci() for m in chess.Board(fen).legal_moves if not m.uci().startswith("a1")]
    assert best(fen, only=legal)["move"] in legal
    assert best(fen, {"w": [], "b": ["h3"]}, only=legal, ms=300)["move"] in set(legal) - {"h2h3", "g2h3"}


def test_the_card_rule_for_mines():
    """cards.spring, for a position after a card, where the side that cast it is still to move."""
    b = chess.Board("4k3/8/8/8/4N3/8/8/K3R3 w - - 0 1")
    assert CR.spring(b, chess.E4) == (None, "doesn't go off: the knight covers the other king")
    assert CR.spring(b, chess.E4, True) == (None, "goes off, but the shield saves the knight")
    assert CR.spring(b, chess.A1) == (None, "is kicked away by the king")
    n, what = CR.spring(b, chess.E1)
    assert what == "destroys the rook" and n.piece_at(chess.E1) is None and n.turn == chess.WHITE


def test_a_step_onto_a_mine_is_seen_before_it_is_played():
    """cards._stepped: what the PC's Spyglass and Foresight ask of every move, since Stockfish knows no mines."""
    b, mv = chess.Board("4k3/8/8/8/8/8/8/4K2R w K - 0 1"), chess.Move.from_uci
    assert CR._stepped(b, mv("h1h5"), set()) is None
    assert CR._stepped(b, mv("h1h5"), {chess.H4}) is None                   # (it flies over it)
    assert CR._stepped(b, mv("h1h5"), {chess.H5}).piece_at(chess.H5) is None
    left = CR._stepped(b, mv("e1g1"), {chess.F1})                           # the rook, in castling
    assert left.piece_at(chess.F1) is None and left.king(chess.WHITE) == chess.G1 and left.turn == chess.BLACK
    assert CR._stepped(b, mv("e1g1"), {chess.G1}) is None                   # a king kicks it away
    assert b.fen() == "4k3/8/8/8/8/8/8/4K2R w K - 0 1"
    line = [mv(x) for x in ("e2e4", "b8c6", "g1f3", "d7d5")]
    assert CR._plain(chess.Board(), line, {True: {chess.D5}, False: set()}) == ["e2e4", "b8c6", "g1f3"]
    assert CR._plain(chess.Board(), line, {True: {chess.C6}, False: {chess.F3}}) == ["e2e4"]


def test_the_arrows_against_a_bot_count_mines():
    """The same question to Stockfish itself, as the PC's card game asks it (needs Stockfish)."""
    from engine.teacher import find_stockfish
    path = find_stockfish()
    if not path:
        pytest.skip("Stockfish is not installed")
    brain = CR.Brain(lambda b: path)
    try:
        ladder = "7k/6pp/8/8/8/8/8/K2RR3 w - - 0 1"
        first = lambda **k: brain.peek(k.pop("fen", ladder), k.pop("threat", False), **k)["moves"][0]
        assert first()["uci"] in ("d1d8", "e1e8") and first(mines={"w": [], "b": ["d8"]})["uci"] == "e1e8"
        assert first(only=["a1a2", "d1d2"])["uci"] in ("a1a2", "d1d2")
        # what they threaten: the fork, until its square is mined
        fork = "8/5ppk/7p/8/1n6/8/5PPP/R3R1K1 w - - 0 1"         # (the king on h7: no check with which a rook gets away)
        assert first(fen=fork, threat=True)["uci"] == "b4c2"
        assert first(fen=fork, threat=True, mines={"w": ["c2"], "b": []})["uci"] != "b4c2"
        # a queen is worth a knight
        assert first(fen="4k3/8/8/8/2n5/8/3Q1PPP/6K1 w - - 0 1", threat=True, mines={"w": ["d2"], "b": []})["uci"] == "c4d2"
        # every move there is steps on a mine
        assert first(fen="7k/8/8/8/8/8/p7/K7 w - - 0 1", mines={"w": [], "b": ["a2", "b2", "b1"]})["uci"][:2] == "a1"
    finally:
        for e in brain.engs.values():
            e.quit()
