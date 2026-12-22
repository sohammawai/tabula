"""
engine/obvious.py -- moves that need no thinking: recaptures, the only move, the only way out of check,
a free piece, mate in one, and the move that players of every rating agree on.

label(board, policies=None, evals=None) looks at a position and says which move (if any) is obvious, and why:
    {"uci", "san", "label", "why"}   or None
tags(board, policies=None, evals=None) gives every move that fits a rule its label ({uci: label}), so a list
of candidate moves can mark the recapture even when it is not the likeliest move.

The rules, in the order they are tried (a move that fits two gets the first: a recapture that is also
the only move is called a recapture):
    Mate          the move mates at once
    Recapture     the last move captured on a square, and taking back there wins back at least as much
                  as the piece taking can lose (by a static exchange count)
    Free piece    takes a piece that nothing defends, with a piece that cannot be taken back for less
    Escape check  in check, with a single reply that does not lose material at once
    Only move     the only legal move; or (with Stockfish's evals) every other move loses 25 points of
                  expected score or more
    Everyone      Maia's networks for 1100 to 1900 all pick the same move, each with 80% or more
"""
from typing import Dict, List, Optional

import chess

VALUE = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9, chess.KING: 100}
WHY = {
    "Mate": "It mates at once.",
    "Only move": "Every other move loses.",
    "Escape check": "The only way out of check that does not lose material.",
    "Recapture": "Takes back the piece that was just captured.",
    "Free piece": "Wins a piece that nothing defends.",
    "Everyone": "Players of every rating, 1100 to 1900, play this.",
}


def _see(board: chess.Board, mv: chess.Move) -> int:
    """Static exchange: material won by the capture `mv` if both sides keep taking on that square with
    their least valuable piece (in pawns)."""
    to = mv.to_square
    victim = board.piece_type_at(to)
    if victim is None and board.is_en_passant(mv):
        victim = chess.PAWN
    if victim is None:
        return 0
    b = board.copy(stack=False)
    gains = [VALUE[victim]]
    piece = b.piece_type_at(mv.from_square)
    b.push(mv)
    on_square = VALUE[piece]
    while True:
        side = b.turn
        attackers = [sq for sq in b.attackers(side, to)
                     if b.is_legal(chess.Move(sq, to, promotion=chess.QUEEN if b.piece_type_at(sq) == chess.PAWN and chess.square_rank(to) in (0, 7) else None))]
        if not attackers:
            break
        sq = min(attackers, key=lambda s: VALUE[b.piece_type_at(s)])
        gains.append(on_square - gains[-1])
        on_square = VALUE[b.piece_type_at(sq)]
        promo = chess.QUEEN if b.piece_type_at(sq) == chess.PAWN and chess.square_rank(to) in (0, 7) else None
        b.push(chess.Move(sq, to, promotion=promo))
        if len(gains) > 32:
            break
    # minimax back up the exchange: each side may stop taking
    for i in range(len(gains) - 1, 0, -1):
        gains[i - 1] = -max(-gains[i - 1], gains[i])
    return gains[0]


def _recapture(board: chess.Board, mv: chess.Move) -> bool:
    if not board.move_stack or not board.is_capture(mv):
        return False
    last = board.peek()
    if mv.to_square != last.to_square:
        return False
    prev = board.copy(stack=True)
    prev.pop()
    if not prev.is_capture(last):
        return False
    return _see(board, mv) >= 0


def _free(board: chess.Board, mv: chess.Move) -> bool:
    if not board.is_capture(mv) or board.is_en_passant(mv):
        return False
    victim = board.piece_type_at(mv.to_square)
    if victim is None or victim == chess.PAWN:
        return False                      # a free pawn is rarely "obvious"
    return _see(board, mv) >= VALUE[victim]


def tags(board: chess.Board, policies: Optional[Dict] = None, evals: Optional[Dict] = None) -> Dict[str, str]:
    """{uci: label} for every legal move that fits one of the rules."""
    out: Dict[str, str] = {}
    legal = list(board.legal_moves)
    if not legal:
        return out
    if len(legal) == 1:
        out[legal[0].uci()] = "Only move"
        return out
    for mv in legal:
        b = board.copy(stack=False)
        b.push(mv)
        if b.is_checkmate():
            out[mv.uci()] = "Mate"
    # the more telling label first: a recapture that is also the only move is called a recapture
    for mv in legal:
        if mv.uci() in out:
            continue
        if _recapture(board, mv):
            out[mv.uci()] = "Recapture"
        elif _free(board, mv):
            out[mv.uci()] = "Free piece"
    if board.is_check():
        safe = [m for m in legal if not _loses_material(board, m)]
        if len(safe) == 1:
            out.setdefault(safe[0].uci(), "Escape check")
    if evals:
        ranked = sorted(((m, e) for m, e in evals.items() if e.get("win") is not None), key=lambda kv: -kv[1]["win"])
        if len(ranked) >= 2 and ranked[0][1]["win"] - ranked[1][1]["win"] >= 25:
            out.setdefault(ranked[0][0], "Only move")
    if policies:
        tops = []
        for r, pol in policies.items():
            if not pol:
                continue
            mv, p = max(pol.items(), key=lambda kv: kv[1])
            tops.append((mv.uci() if isinstance(mv, chess.Move) else str(mv), p))
        if tops and len({u for u, _ in tops}) == 1 and min(p for _, p in tops) >= 0.8:
            out.setdefault(tops[0][0], "Everyone")
    return out


def _loses_material(board: chess.Board, mv: chess.Move) -> bool:
    """After `mv`, can the other side win material at once (a capture with a positive exchange)?"""
    b = board.copy(stack=False)
    b.push(mv)
    for reply in b.legal_moves:
        if b.is_capture(reply) and _see(b, reply) > 0:
            return True
    return False


ORDER = ["Mate", "Recapture", "Free piece", "Escape check", "Only move", "Everyone"]


def label(board: chess.Board, policies: Optional[Dict] = None, evals: Optional[Dict] = None) -> Optional[Dict]:
    """The obvious move here, if there is one."""
    t = tags(board, policies, evals)
    if not t:
        return None
    # several moves can fit a rule (two ways to recapture): obvious only if one move stands out
    for lab in ORDER:
        ms = [u for u, l in t.items() if l == lab]
        if len(ms) == 1:
            mv = chess.Move.from_uci(ms[0])
            return {"uci": ms[0], "san": board.san(mv), "label": lab, "why": WHY[lab]}
        if ms:
            # two recaptures: the obvious one is the one with the cheaper piece (what everybody plays)
            if lab in ("Recapture", "Free piece"):
                ms.sort(key=lambda u: VALUE[board.piece_type_at(chess.parse_square(u[:2]))])
                if VALUE[board.piece_type_at(chess.parse_square(ms[0][:2]))] < VALUE[board.piece_type_at(chess.parse_square(ms[1][:2]))]:
                    mv = chess.Move.from_uci(ms[0])
                    return {"uci": ms[0], "san": board.san(mv), "label": lab, "why": WHY[lab]}
            return None
    return None


def game_labels(board: chess.Board, moves: List[chess.Move], policies_at=None) -> List[Optional[str]]:
    """For each move played in a game from `board`: its label if it was the obvious move, else None.
    policies_at(board) may give Maia's odds for a position (for the 'Everyone' rule)."""
    out: List[Optional[str]] = []
    b = board.copy()
    for mv in moves:
        pol = policies_at(b) if policies_at else None
        lab = label(b, pol)
        out.append(lab["label"] if lab and lab["uci"] == mv.uci() else None)
        b.push(mv)
    return out
