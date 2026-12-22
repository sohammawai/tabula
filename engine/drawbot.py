"""
engine/drawbot.py -- Truce, the bot that only ever wants a draw.

Whatever the position, Truce plays for a draw: ahead, behind or level. It never tries to win and it fights
hard not to lose. Each move:

  1. A draw on the board now: a move that stalemates, repeats the position a third time, leaves too little
     material to mate, or reaches the fifty-move rule is played at once, even from a winning position.
  2. Otherwise it looks at the moves that can lead to a draw -- Stockfish's best moves, every capture (trades
     take the game towards a drawn ending), every check (perpetual check) and every move that repeats an
     earlier position -- with a search of their own, and plays the one with the best drawing chances:
         score = draw% - LOSS x loss% - WIN x win% (+ a little for repeating and for trading down)
     Stockfish's win/draw/loss model rates simple, level positions as the most drawish, so being clearly ahead
     (expected score AHEAD or more) it steers back to equality and trades pieces; level, it keeps any small edge
     as insurance; and being behind it heads for fortresses, perpetual checks
     and repetitions. A loss counts LOSS times as much as a draw, and no move may raise its losing chances more
     than SAFE points above Stockfish's own move: it never gives away a game to get a draw. It never mates
     either, while any other move is legal.

Test matches (scripts/truce_match.py, 0.1 s a move, one thread each):
  against plain Stockfish, 8 games: 7 draws, 1 loss (plain Stockfish in its seat: 5 draws, 2 wins, 1 loss).
  against a human-like 1500 (Maia-1500, sampled), 6 games: 6 draws (it gave back a won position 74 times).
  starting a queen up against Stockfish, 3 games: 2 draws, 1 loss (it gave the queen's worth back a little too far).
  Earlier versions that checked 14 candidates in the same time, and so each too shallowly, lost 3 of 8 to Stockfish.

why = {"kind": "draw" | "repeat" | "trade" | "check" | "hold" | "spoil" | "best", "draw": draw% after the move,
       "exp": its expected score before, "san"}
"""
from typing import Optional

import chess
import chess.engine

from engine.styles import _exp, _wdl, _material

LOSS = 3.0           # a point of losing chances weighs this much against a point of drawing chances
SAFE = 1.5           # never a move whose losing chances are more than this above the best move's
WIN = 0.5            # ...and a point of winning chances this much (it wants a draw, not a win)
AHEAD = 62.0         # its expected score from which it starts giving an advantage back
REPEAT = 8.0         # bonus for a move that returns to a position seen before in the game
TRADE = 1.2          # bonus per point of material that comes off the board with a capture (up to TRADE_MAX)
TRADE_MAX = 9.0
MAX_CANDS = 8


def _instant_draw(board: chess.Board, mv: chess.Move) -> Optional[str]:
    b = board.copy()
    b.push(mv)
    if b.is_checkmate():
        return None
    if b.is_stalemate():
        return "stalemate"
    if b.is_insufficient_material():
        return "insufficient material"
    if b.is_repetition(3):
        return "repetition"
    if b.halfmove_clock >= 100:
        return "fifty moves"
    return None


def _repeats(board: chess.Board, mv: chess.Move) -> bool:
    b = board.copy()
    b.push(mv)
    return b.is_repetition(2)


async def choose(eng, board: chess.Board, main: dict, extra: float, game=None) -> dict:
    """After the main search: Truce's move. Returns {"move", "best", "why"}."""
    best = main["pv"][0]
    w = _wdl(main, board)
    eb = _exp(w) if w else 50.0
    res = {"move": best, "best": best, "why": {"kind": "best", "exp": round(eb, 1), "draw": round(w[1], 1) if w else None}}
    legal = list(board.legal_moves)
    if len(legal) < 2:
        return res
    # 1. a draw on the board right now
    for mv in legal:
        why = _instant_draw(board, mv)
        if why:
            res.update(move=mv, why={"kind": "draw", "reason": why, "exp": round(eb, 1), "draw": 100.0, "san": board.san(mv)})
            return res
    # 2. the moves that can lead to a draw, each with a search of its own
    cands = [best]
    for mv in legal:
        if board.is_capture(mv) or board.gives_check(mv) or _repeats(board, mv):
            cands.append(mv)
    for mv in legal:                                   # then the rest, for small positions
        cands.append(mv)
    cands = list(dict.fromkeys(cands))[:MAX_CANDS]
    try:
        infos = await eng.analyse(board, chess.engine.Limit(time=max(0.15, extra)), multipv=len(cands), root_moves=cands, game=game)
    except Exception:
        return res
    if isinstance(infos, dict):
        infos = [infos]
    before = _material(board)
    scored = []
    for info in infos:
        pv = info.get("pv")
        if not pv:
            continue
        mv = pv[0]
        ww = _wdl(info, board)
        if ww is None:
            continue
        win, draw, loss = ww
        # winning chances only count against a move when Truce is clearly ahead: in a level position a small
        # edge is its best insurance against losing, so it keeps it (and gives it back only when far ahead)
        s = draw - LOSS * loss - (WIN * win if eb >= AHEAD else 0.0)
        kind = "hold"
        if _repeats(board, mv):
            s += REPEAT
            kind = "repeat"
        if board.is_capture(mv):
            b = board.copy()
            b.push(mv)
            gone = before - _material(b)
            s += min(TRADE_MAX, TRADE * gone)
            if kind == "hold":
                kind = "trade"
        if kind == "hold" and board.gives_check(mv):
            kind = "check"
        scored.append((s, draw, mv, kind, _exp(ww)))
    if not scored:
        return res
    # safety: losing chances no more than SAFE above the best move's; and no mate while anything else is legal
    loss_best = next((100 - e - (d / 2) for (_, d, m, _, e) in scored if m == best), None)
    def loss_of(t):
        return 100 - t[4] - t[1] / 2                   # expected score = win + draw/2, so loss = 100 - win - draw
    if loss_best is not None:
        safe = [t for t in scored if loss_of(t) <= loss_best + SAFE]
        scored = safe or scored
    def mates(mv):
        b = board.copy()
        b.push(mv)
        return b.is_checkmate()
    calm = [t for t in scored if not mates(t[2])]
    scored = calm or scored
    s, draw, mv, kind, e = max(scored, key=lambda t: t[0])
    if mv != best and eb >= 60 and e < eb - 5:
        kind = "spoil"                                 # ahead, and steering it back to equal on purpose
    res.update(move=mv, why={"kind": kind if mv != best else ("best" if kind == "hold" else kind), "exp": round(eb, 1),
                             "draw": round(draw, 1), "san": board.san(mv)})
    return res
