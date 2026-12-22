"""Clock management for every bot that plays against a clock.

One plan, shared by Stockfish, the network, Mr. Brilliant and the human-like bots, so they all spend
time the way a sensible player does:

  * a budget per move from the time left, the increment and how much of the game is probably still to
    come (not a flat fraction of the clock);
  * quick in the opening and in obvious positions (one reply, a recapture), slower in tense, open ones;
  * the opponent's clock counts: with far more time than you, play a little faster; when ahead on the
    clock, a critical moment can be given more;
  * a reserve that is never touched, so a bot does not flag, and a calm scramble mode when the clock is
    nearly gone (move on the increment, never freeze);
  * a Pacer for engines: stop early once the best move has settled, and keep thinking (up to a cap)
    while the move is still changing or the score is dropping;
  * the page's own delay per move (the websocket, drawing the board: `lag`, measured by the page and sent
    with every search) is planned around, so a slow computer does not run a bot out of time;
  * a little natural variation in how long a move takes (`natural`), as with a person, and an instant move
    when the clock is all but gone.

`set_context(lag, natural)` is called once per search request; plan() reads it, so every bot that plans
its time through here (Stockfish, the network, Mr. Brilliant, the human-like bots) follows it.
"""
from __future__ import annotations

import contextvars
import random
from typing import Optional

import chess

_CTX: contextvars.ContextVar = contextvars.ContextVar("clock_ctx", default=(0.0, False))


def set_context(lag: float = 0.0, natural: bool = False) -> None:
    """The delay the page adds to each move (seconds, 0 to 1.5) and whether to vary the thinking time a little."""
    try:
        lag = max(0.0, min(1.5, float(lag or 0.0)))
    except (TypeError, ValueError):
        lag = 0.0
    _CTX.set((lag, bool(natural)))

OVERHEAD = 0.08          # seconds kept back for each move: the websocket, the page and the engine's start-up


def reserve(time_left: float, inc: float) -> float:
    """Seconds that are never planned: about a twelfth of the clock, but at least a second or so, and
    less when the increment refills the clock every move."""
    return max(0.4, min(time_left * 0.085, 6.0 - min(3.0, inc * 0.8)))


def horizon(board: Optional[chess.Board]) -> float:
    """How many more moves of its own the side to move should plan for."""
    n = board.fullmove_number if board is not None else 20
    left = 46.0 - 0.55 * n                   # a game is about 40 moves, but long ones happen
    return max(14.0, min(40.0, left))


def difficulty(board: Optional[chess.Board]) -> float:
    """0.25 .. 1.7: how much thought the position deserves, from things visible on the board."""
    if board is None:
        return 1.0
    legal = list(board.legal_moves)
    n = len(legal)
    if n <= 1:
        return 0.0
    f = 0.6 + min(0.7, n / 55.0)             # more choices, more to think about
    caps = sum(1 for m in legal if board.is_capture(m))
    if caps:
        f += min(0.25, 0.05 * caps)          # tension
    if board.is_check():
        f -= 0.15                            # checks narrow the choice
    if n == 2:
        f = min(f, 0.55)
    pieces = chess.popcount(board.occupied)
    if pieces <= 10:
        f *= 0.9                             # a simple ending is mostly technique
    last = board.peek() if board.move_stack else None
    if last is not None and board.is_capture(last) and n <= 8:
        f *= 0.75                            # a recapture
    return max(0.25, min(1.7, f))


def plan(time_left: float, inc: float = 0.0, opp_left: Optional[float] = None,
         board: Optional[chess.Board] = None, boost: float = 1.0, lag: Optional[float] = None,
         natural: Optional[bool] = None) -> dict:
    """{"target", "cap", "min"} seconds for this move. `boost` scales the plan (Mr. Brilliant thinks
    longer than the others). `lag`: seconds the page adds around every move (default: what
    set_context() was given); `natural`: vary the time a little, as a person does."""
    c_lag, c_nat = _CTX.get()
    lag = c_lag if lag is None else max(0.0, min(1.5, float(lag)))
    natural = c_nat if natural is None else bool(natural)
    t = max(0.05, float(time_left))
    inc = max(0.0, float(inc))
    if t < 1.2 + 3.0 * lag and (board is None or board.legal_moves.count() > 1):
        return {"target": 0.05, "cap": 0.08, "min": 0.0}          # all but out of time: the first sensible move, at once
    usable = max(0.05, t - reserve(t, inc))
    hz = horizon(board)
    usable = max(usable * 0.35, usable - lag * hz)                 # the page's delay comes off every move still to play
    n = board.fullmove_number if board is not None else 20
    base = usable / hz + max(0.0, 0.8 * inc - lag)
    phase = 0.25 if n <= 6 else 0.5 if n <= 10 else 1.25 if n <= 30 else 1.0     # the opening is cheap, the middlegame is where games turn
    f = difficulty(board)
    target = base * phase * f
    if opp_left is not None and opp_left > 0:
        ratio = opp_left / t
        if ratio > 1.8:
            target *= 0.88                     # the opponent has plenty: do not burn the clock for nothing
        elif ratio < 0.5:
            target *= 1.12                     # well ahead on the clock: a hard move can take longer
    target *= boost
    if natural:                                 # people do not spend the same time twice; some moves are just played
        target *= random.uniform(0.8, 1.3)
        if f <= 0.8 and random.random() < 0.2:
            target *= 0.45
    # running low: stay calm and play on the increment
    if t < 12 + 6 * inc:
        target = min(target, t / 28.0 + 0.6 * inc)
    if t < 4:
        target = min(target, 0.12 + 0.5 * inc)
    cap = min(target * 2.3, usable * 0.2 + 0.5 * inc)
    cap = max(cap, target)
    ceiling = max(0.05, t - OVERHEAD - lag - 0.15)
    target = max(0.05, min(target, ceiling, usable * 0.25 + inc))
    cap = max(target, min(cap, ceiling))
    if f == 0.0:                                # a single legal move
        return {"target": 0.05, "cap": 0.05, "min": 0.0}
    return {"target": round(target, 3), "cap": round(cap, 3), "min": round(min(target * 0.3, 0.6), 3)}


class Pacer:
    """Decides when an engine search may stop. Feed it the engine's current best move and score (centipawns
    from the mover's side) as the search goes; ask `done(elapsed)`.

    The search is stopped early (from about half the target) when the best move has held steady and the
    score is not falling, and kept going, up to the cap, while the move is still changing, the score has
    dropped, or it sees a mate it has not finished with."""

    def __init__(self, p: dict):
        self.target, self.cap, self.min = p["target"], p["cap"], p["min"]
        self.best: Optional[str] = None
        self.changed_at = 0.0
        self.scores: list = []            # (elapsed, cp)
        self.mate = False

    def feed(self, elapsed: float, best: Optional[str], cp: Optional[float], mate=None):
        if best and best != self.best:
            self.best, self.changed_at = best, elapsed
        if cp is not None:
            self.scores.append((elapsed, float(cp)))
        self.mate = mate is not None

    def _dropping(self, elapsed: float) -> bool:
        if len(self.scores) < 3:
            return False
        recent = [c for e, c in self.scores if e >= elapsed * 0.5]
        early = [c for e, c in self.scores if e < elapsed * 0.5]
        if not recent or not early:
            return False
        return (sum(early) / len(early)) - recent[-1] > 45

    def done(self, elapsed: float) -> bool:
        if elapsed >= self.cap:
            return True
        if elapsed < self.min or self.best is None:
            return False
        stable = (elapsed - self.changed_at) >= 0.45 * elapsed
        if self.mate and stable and elapsed >= self.min:
            return True                    # a forced mate does not get better with time
        if elapsed >= 0.55 * self.target and stable and not self._dropping(elapsed):
            return True
        if elapsed >= self.target:
            return stable and not self._dropping(elapsed) or elapsed >= self.cap * 0.9
        return False
