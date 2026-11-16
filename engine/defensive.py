"""
engine/defensive.py -- "Boa": full-strength Stockfish that squeezes.

Stockfish searches with MultiPV and reports win/draw/loss chances (UCI_ShowWDL) for each of its top
moves. Boa only ever chooses among moves that are practically as good as the best one (within
TOLERANCE of expected score), and among those prefers, in order of weight:

  * the lowest chance of LOSING (Stockfish's L) -- risk first, the heart of the style
  * nothing left hanging, no material given up (no sacrifices, ever)
  * a safe king: few enemy attacks on the squares around it
  * squeezing: fewer legal moves left for the opponent (take their counterplay away)
  * when ahead: trading pieces off (fewer pieces = fewer tricks), towards an endgame it converts

It plays the plain best move when the position is lost or nearly lost (best defence is the best
move), when the win is already overwhelming (convert, don't dawdle), and when the 50-move counter
is getting high (no accidental draws).
"""
from typing import List, Optional

import chess

from engine.brilliant import PV, sacrifice_amount

TOLERANCE = 1.0          # expected score (%) Boa will give up at most for a safer move
TOLERANCE_AHEAD = 0.5    # ...when clearly winning (keep converting)


def _wdl(info, board):
    """(win, draw, loss) in % for the side to move, from Stockfish's WDL (or its score)."""
    w = info.get("wdl")
    if w is None:
        sc = info.get("score")
        if sc is None:
            return None
        w = sc.wdl(model="sf", ply=board.ply())
    w = w.pov(board.turn)
    return w.wins / 10.0, w.draws / 10.0, w.losses / 10.0


def _hanging(pos: chess.Board, color: bool) -> int:
    """Material (pawns) of `color` that is attacked and not defended, or attacked by something cheaper."""
    total = 0
    for sq, p in pos.piece_map().items():
        if p.color != color or p.piece_type == chess.KING:
            continue
        attackers = pos.attackers(not color, sq)
        if not attackers:
            continue
        cheapest = min(PV[pos.piece_type_at(a)] or 100 for a in attackers)
        if not pos.attackers(color, sq) or cheapest < PV[p.piece_type]:
            total += PV[p.piece_type]
    return total


def _king_danger(pos: chess.Board, color: bool) -> int:
    k = pos.king(color)
    if k is None:
        return 0
    zone = chess.SquareSet(chess.BB_KING_ATTACKS[k]) | chess.SquareSet.from_square(k)
    return sum(len(pos.attackers(not color, sq)) for sq in zone)


def _material(pos: chess.Board) -> int:
    return sum(PV[p.piece_type] for p in pos.piece_map().values() if p.piece_type != chess.KING)


def solidity(board: chess.Board, mv: chess.Move, ahead: bool) -> float:
    """Penalty (lower is better) for how loose the position is after `mv`."""
    me = board.turn
    after = board.copy(stack=False)
    after.push(mv)
    pen = 0.0
    pen += 0.6 * _hanging(after, me)
    pen += 0.35 * _king_danger(after, me)
    pen += 0.04 * after.legal_moves.count()                 # the squeeze: fewer replies is better
    if sacrifice_amount(board, mv) >= 1:
        pen += 3.0                                           # never gives material away
    if ahead and board.is_capture(mv):
        pen -= 0.08 * (_material(board) - _material(after)) + 0.5   # trade down when winning
    # pawn moves in front of its own (castled) king loosen the shelter
    if board.piece_type_at(mv.from_square) == chess.PAWN:
        k = board.king(me)
        if k is not None and abs(chess.square_file(mv.from_square) - chess.square_file(k)) <= 1 \
                and chess.square_rank(k) in (0, 7) and chess.square_file(k) in (0, 1, 2, 5, 6, 7):
            pen += 0.8
    return pen


def pick(board: chess.Board, lines: List[dict]) -> dict:
    """lines: Stockfish MultiPV infos, best first. Returns {"move", "best", "why"}."""
    best = lines[0]["pv"][0]
    res = {"move": best, "best": best, "why": None}
    b = _wdl(lines[0], board)
    if b is None or len(lines) < 2:
        return res
    best_exp = b[0] + b[1] / 2
    if best_exp < 20 or best_exp > 97 or board.halfmove_clock >= 40:
        return res                                          # lost, already won, or the 50-move rule nears
    ahead = best_exp >= 65
    tol = TOLERANCE_AHEAD if best_exp >= 85 else TOLERANCE
    scored = []
    for info in lines:
        pv = info.get("pv")
        w = _wdl(info, board) if pv else None
        if not pv or w is None:
            continue
        exp = w[0] + w[1] / 2
        if best_exp - exp > tol:
            continue
        key = w[2] * 1.0 + solidity(board, pv[0], ahead) + 0.6 * (best_exp - exp)
        scored.append((key, pv[0], w))
    if not scored:
        return res
    scored.sort(key=lambda x: x[0])
    mv = scored[0][1]
    res["move"] = mv
    if mv != best:
        res["why"] = {"san": board.san(mv), "best_san": board.san(best), "loss_chance": round(scored[0][2][2], 1),
                      "best_loss_chance": round(b[2], 1)}
    return res
