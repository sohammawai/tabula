"""Tournament opponents up to 2000: they play like people of their rating, not like a weakened engine.

Each move is drawn from Maia's odds for the player's rating (the same mix as Move for a rating: between two
bands the log-odds are interpolated, below 1100 they spread wider), so a 1300 makes a 1300's moves, including
a 1300's mistakes. A short Stockfish search beforehand only supplies the fallback move.

They also use the clock like people: quickly in the opening and in obvious positions, longer when the
choice is hard (Maia's players disagree), about a thirtieth of the time left plus most of the increment, and
faster when short of time.
"""
from __future__ import annotations

import asyncio
import random
from typing import Dict, Optional

import chess


def _moves(pol: Dict) -> Dict:
    """Maia's answer with chess.Move keys (the helper process may send strings)."""
    out = {}
    for band, d in pol.items():
        out[int(band)] = {(chess.Move.from_uci(m) if isinstance(m, str) else m): p for m, p in d.items()}
    return out


def think_time(board: chess.Board, q: Dict, time_left: Optional[float], inc: float, rnd: random.Random,
               opp_left: Optional[float] = None) -> float:
    """Seconds a human of this kind would spend on the move (0 without a clock).
    The budget comes from the shared clock plan (engine/clockman.py: phase, increment, the opponent's clock,
    how hard the position is); on top of that a human takes longer when the likely moves are split and
    plays an obvious one at once."""
    if not time_left:
        return 0.0
    from engine import clockman as CM
    if board.legal_moves.count() == 1:
        return 0.3 if time_left > 6 else 0.15
    p = CM.plan(time_left, inc, opp_left=opp_left, board=board)
    top = max(q.values()) if q else 1.0
    hard = 1.0 - top                                   # how split the players are: 0 obvious .. ~0.8 wide open
    t = p["target"] * (0.3 + 1.6 * hard) * rnd.uniform(0.75, 1.3)
    if top > 0.8:
        t = min(t, 0.5 + 0.3 * p["target"])            # an obvious move is played quickly
    if time_left < 10:
        t = min(t, 0.3 + time_left / 30.0)
    return max(0.25 if time_left > 3 else 0.12, min(t, p["cap"], time_left * 0.15))


async def choose(board: chess.Board, rating: float, roots=None, time_left: Optional[float] = None, inc: float = 0.0,
                 stopped=None, rnd: Optional[random.Random] = None, shape=None, opp_left: Optional[float] = None) -> Optional[Dict]:
    """{"move", "q" (its share at this rating), "think" (seconds spent)} or None if Maia is not installed.
    shape(board, {band: {move: p}}) -> {move: q}, if given, replaces the plain mix at the rating (Shadow's odds)."""
    from engine import maia
    from engine import human as HUM
    if not maia.available():
        return None
    rnd = rnd or random.Random()
    pols = await asyncio.to_thread(HUM.maia_service().ask, [board], HUM.NOW)
    if not pols or not pols[0]:
        return None
    q = shape(board, _moves(pols[0])) if shape else maia.mix(_moves(pols[0]), float(rating))
    if roots:
        q = {m: v for m, v in q.items() if m in roots} or q
    q = {m: v for m, v in q.items() if m in board.legal_moves}
    if not q:
        return None
    moves = list(q)
    tot = sum(q.values())
    mv = rnd.choices(moves, weights=[v / tot for v in q.values()])[0]
    secs = think_time(board, q, time_left, inc, rnd, opp_left)
    if secs > 0:
        step = 0.1
        waited = 0.0
        while waited < secs:
            if stopped and stopped():
                break
            await asyncio.sleep(min(step, secs - waited))
            waited += step
    return {"move": mv, "q": round(q[mv] / tot, 3), "think": round(secs, 2)}
