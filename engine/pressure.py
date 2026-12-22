"""Pressure: how hard a position is for a human, not how good it is.

Move for a rating already knows, for every candidate move, how often players of each rating play it (Maia) and
what it is worth (Stockfish's expected score, 0-100, for the side to move). From those two this module works out:

  pressure   the chance that a player of the given rating goes wrong here: plays a move that gives away at least
             WRONG points of expected score. 0 = anyone finds a good move, 100 = almost everyone goes wrong.
  loss       the expected score a player of that rating gives away here, on average.

Without Stockfish's verdicts ("Maia only", or before they arrive) it falls back to how split the players are
("spread": one minus the share of the most popular move), which is labelled as such.

It also maps a whole game (landscape()): the position's value for White, the pressure on the side to move and
what the move played cost, ply by ply, for the Game landscape.
"""
from __future__ import annotations

import math
from typing import Callable, Dict, List, Optional

import chess

WRONG = 8.0          # points of expected score: a move giving away this much counts as going wrong
REST_LOSS = 15.0     # what the moves Maia barely considers cost on average (they are mostly poor)
REST_WRONG = 0.7     # ...and how many of them count as going wrong
BLUNDER = 20.0       # a played move costing this much is a cliff in the landscape


def _ratings(ans: Dict) -> List[int]:
    return sorted(int(r) for r in ans.get("ratings") or [])


def mix(ans: Dict, rating: float) -> Dict:
    """Each move's share for one rating, from Maia's per-band odds (as the page's slider does): between two
    bands the log-odds are interpolated, below the lowest band they are flattened, above the highest the
    highest is used. Returns {"moves": [(move dict, q)], "other": q of everything not listed}."""
    rs = _ratings(ans)
    moves = ans.get("moves") or []
    if not rs or not moves:
        return {"moves": [], "other": 1.0}
    lo, hi = rs[0], rs[-1]

    def L(p, r):
        return math.log(max(float(p.get(str(r), 0.0) or 0.0), 1e-7))
    rest = {str(r): max(1e-7, 1.0 - sum(float(m["p"].get(str(r), 0.0) or 0.0) for m in moves)) for r in rs}
    if rating <= lo:
        t = 1.0 + (lo - rating) / 800.0

        def base(p):
            return L(p, lo) / t
    elif rating >= hi:
        def base(p):
            return L(p, hi)
    else:
        a = max(r for r in rs if r <= rating)
        b = min((r for r in rs if r > rating), default=a)
        t = 0.0 if b == a else (rating - a) / (b - a)

        def base(p):
            return (1 - t) * L(p, a) + t * L(p, b)
    z = [base(m["p"]) for m in moves]
    zr = base(rest)
    mx = max(max(z), zr)
    e = [math.exp(v - mx) for v in z]
    er = math.exp(zr - mx)
    tot = sum(e) + er
    out = sorted(((m, v / tot) for m, v in zip(moves, e)), key=lambda x: -x[1])
    return {"moves": out, "other": er / tot}


def pressure(ans: Dict, rating: float) -> Optional[Dict]:
    """The pressure on the side to move for a player of this rating (see the module's notes), or None when
    there are no moves."""
    mx = mix(ans, rating)
    if not mx["moves"]:
        return None
    top, top_q = mx["moves"][0]
    best = next((m for m in ans["moves"] if m["uci"] == ans.get("best")), None)
    if best is None or best.get("win") is None:
        spread = 1.0 - top_q
        return {"kind": "spread", "pressure": round(100 * spread), "loss": None, "top": top["uci"], "top_q": round(top_q, 3),
                "top_loss": None, "best": None, "win": None}
    bw = float(best["win"])
    wrong = loss = 0.0
    for m, q in mx["moves"]:
        if m.get("win") is None:          # not judged: counted as an average unlisted move
            l = REST_LOSS
        else:
            l = max(0.0, bw - float(m["win"]))
        loss += q * l
        if l >= WRONG:
            wrong += q
    loss += mx["other"] * REST_LOSS
    wrong += mx["other"] * REST_WRONG
    top_loss = None if top.get("win") is None else round(max(0.0, bw - float(top["win"])), 1)
    return {"kind": "wdl", "pressure": int(round(100 * min(1.0, wrong))), "loss": round(loss, 1), "top": top["uci"],
            "top_q": round(top_q, 3), "top_loss": top_loss, "best": ans.get("best"), "win": round(bw, 1)}


def likely_line(first: chess.Board, answer_of: Callable[[chess.Board], Optional[Dict]], rating: float, plies: int) -> List[Dict]:
    """The likeliest continuation for players of this rating: at each step the move most of them play.
    answer_of(board) gives Move for a rating's answer for a position (Maia's odds at least)."""
    b = first.copy()
    out: List[Dict] = []
    for _ in range(max(0, plies)):
        if b.is_game_over():
            break
        ans = answer_of(b)
        mx = mix(ans or {}, rating)
        if not mx["moves"]:
            break
        m, q = mx["moves"][0]
        try:
            mv = chess.Move.from_uci(m["uci"])
        except ValueError:
            break
        if mv not in b.legal_moves:
            break
        out.append({"uci": m["uci"], "san": b.san(mv), "q": round(q, 3), "color": "w" if b.turn else "b"})
        b.push(mv)
    return out


def landscape(first: chess.Board, moves: List[chess.Move], rating: float,
              answer_of: Callable[[chess.Board], Optional[Dict]],
              played_win: Callable[[chess.Board, chess.Move], Optional[float]],
              upto: Optional[int] = None) -> List[Dict]:
    """A game, ply by ply: for the position before each move, its value for White (expected score, 0-100),
    the pressure on the side to move, and what the move played cost. answer_of(board) gives a judged answer
    (or None if it is not known yet: the ply is then left out and the map is unfinished); played_win(board,
    move) gives the expected score of a move the answer did not judge. upto: how many plies to look at."""
    out: List[Dict] = []
    b = first.copy()
    for i, mv in enumerate(moves):
        if upto is not None and i >= upto:
            break
        if mv not in b.legal_moves:
            break
        ans = answer_of(b)
        if ans is None:
            break
        pr = pressure(ans, rating) if ans.get("moves") else None
        best = next((m for m in ans.get("moves") or [] if m["uci"] == ans.get("best")), None)
        bw = best.get("win") if best else None
        pm = next((m for m in ans.get("moves") or [] if m["uci"] == mv.uci()), None)
        pw = pm.get("win") if pm else None
        if pw is None and bw is not None:
            pw = played_win(b, mv)
        white = None if bw is None else (bw if b.turn == chess.WHITE else 100.0 - bw)
        cost = None if (bw is None or pw is None) else round(max(0.0, float(bw) - float(pw)), 1)
        out.append({"ply": i, "turn": "w" if b.turn else "b", "san": b.san(mv), "uci": mv.uci(),
                    "white": None if white is None else round(white, 1),
                    "pressure": pr["pressure"] if pr else None, "kind": pr["kind"] if pr else None,
                    "cost": cost, "cliff": bool(cost is not None and cost >= BLUNDER),
                    "best": ans.get("best"), "best_san": best["san"] if best else None})
        b.push(mv)
    return out
