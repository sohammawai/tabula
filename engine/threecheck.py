"""
engine/threecheck.py -- Three-check chess: the rules, an engine of Tabula's own, and analysis of
single positions or whole sets of them.

THE VARIANT
    Ordinary chess, plus one way to win: give check three times. Checkmate still wins, and stalemate,
    repetition and the 50-move rule still draw. A position is written as a FEN with the checks each
    side still needs, "... w KQkq - 3+3 0 1" (White needs 3, Black needs 3), or lichess's style with
    the checks already given at the end, "... w KQkq - 0 1 +1+0". A plain FEN means no checks yet.

THE ENGINE ("Tabula 3-check")
    Alpha-beta with iterative deepening, a transposition table, principal variation search, null-move
    pruning, late-move reductions, killer and history move ordering, and a quiescence search. What
    makes it a three-check engine rather than a chess engine with a counter:

    * A third check ends the game on the spot, so it is scored like mate ("wins in N").
    * A side that has given two checks wins with ANY check; every node tests that first.
    * Checking moves are searched early, are extended a ply, and the quiescence search plays checks
      as well as captures (in its first ply), because in this variant a check is never quiet.
    * The evaluation counts each side's checks and, above all, how exposed each king is: how many
      checks the other side has available right now (squares its knights, bishops, rooks and queens
      can reach that attack the king), scaled up by how few checks it still needs. Material counts
      for less than in chess: a pawn up rarely matters when your king is about to be checked twice.

    In pure Python it searches a few thousand positions a second: deep enough to see every forcing
    sequence of checks a few moves ahead, which is where three-check games are decided.

FAIRY-STOCKFISH
    When Fairy-Stockfish (the multi-variant Stockfish, with three-check support) is installed, the
    analysis uses it instead: put the binary in tools/fairy-stockfish/ (any file whose name starts
    with "fairy-stockfish"), or on the PATH, or name it in $TABULA_FAIRY. It is far stronger.
    engine_name() says which engine is in use.

Results of analyse() (one dict per line, best first; scores from the side to move's point of view):
    {"uci", "san", "cp", "win", "pv", "pv_uci"}   win: N = wins in N moves, -N = loses in N, None
plus {"depth", "nodes", "nps", "engine", "fen", "checks"} for the whole search.
"""
import os
import platform
import shutil
import threading
import time
from typing import Dict, List, Optional, Tuple

import chess
import chess.engine
from chess.variant import ThreeCheckBoard

import config

# ---------------------------------------------------------------------------------------------------
# Positions
# ---------------------------------------------------------------------------------------------------


def parse(text: str) -> ThreeCheckBoard:
    """A three-check position from a FEN in either style (or a plain FEN: no checks yet).
    Also accepts 'startpos'. Raises ValueError for anything that is not a legal position."""
    t = " ".join((text or "").strip().split())
    moves: List[str] = []
    if " moves " in f" {t} ":
        head, _, tail = f" {t} ".partition(" moves ")
        t, moves = head.strip(), tail.split()
    b = _parse_fen(t)
    for u in moves:
        try:
            mv = chess.Move.from_uci(u)
        except ValueError:
            raise ValueError(f"not a move: {u}")
        if mv not in b.legal_moves:
            raise ValueError(f"illegal move {u}")
        b.push(mv)
    return b


def _parse_fen(t: str) -> ThreeCheckBoard:
    if not t or t.lower() in ("startpos", "start"):
        return ThreeCheckBoard()
    try:
        b = ThreeCheckBoard(t)
    except ValueError:
        parts = t.split(" ")
        try:
            if len(parts) != 4:                  # (4 fields: no move counters)
                raise ValueError
            b = ThreeCheckBoard(t + " 0 1")
        except ValueError:
            raise ValueError("not a FEN: it needs the board, then w or b, castling, en passant (and the checks)") from None
    if not b.is_valid():
        raise ValueError("not a legal position: " + ", ".join(_status_words(b.status())))
    return b


def _status_words(st) -> List[str]:
    out = [s.name.lower().replace("_", " ") for s in chess.Status if s and st & s and s.name]
    return out or ["invalid"]


def plain(b: ThreeCheckBoard) -> chess.Board:
    """The same position on an ordinary board (the search counts the checks itself)."""
    p = chess.Board(None)
    p.set_board_fen(b.board_fen())
    p.turn = b.turn
    p.castling_rights = b.castling_rights
    p.ep_square = b.ep_square
    p.halfmove_clock = b.halfmove_clock
    p.fullmove_number = b.fullmove_number
    return p


def given(b: ThreeCheckBoard) -> Tuple[int, int]:
    """Checks given so far by (White, Black)."""
    return 3 - b.remaining_checks[chess.WHITE], 3 - b.remaining_checks[chess.BLACK]


def fen(b: ThreeCheckBoard) -> str:
    """The position as a FEN with the checks still needed ('3+3' style, python-chess and Fairy-Stockfish)."""
    return b.fen()


def result(b: ThreeCheckBoard) -> Optional[Dict]:
    """None while the game goes on, else {"result": "1-0"|"0-1"|"1/2-1/2", "reason": ...}."""
    w, k = given(b)
    if w >= 3:
        return {"result": "1-0", "reason": "three checks"}
    if k >= 3:
        return {"result": "0-1", "reason": "three checks"}
    if b.is_checkmate():
        return {"result": "0-1" if b.turn == chess.WHITE else "1-0", "reason": "checkmate"}
    if b.is_stalemate():
        return {"result": "1/2-1/2", "reason": "stalemate"}
    if b.is_insufficient_material():
        return {"result": "1/2-1/2", "reason": "insufficient material"}
    if b.can_claim_fifty_moves():
        return {"result": "1/2-1/2", "reason": "fifty moves"}
    if b.is_repetition(3):
        return {"result": "1/2-1/2", "reason": "repetition"}
    return None


# ---------------------------------------------------------------------------------------------------
# Evaluation
# ---------------------------------------------------------------------------------------------------

VAL = [0, 100, 310, 320, 480, 900, 0]
# what the checks already given are worth (after two, any check wins, so the search mostly takes over)
CHECKS_WORTH = [0, 170, 520]
# what each check available to the other side costs, by how many checks it has given already
EXPOSED = [16, 34, 70]
TEMPO = 12                  # the move is worth something
RING = 9                    # each square next to the king that the other side attacks

# piece-square tables, a1 = index 0, from White's side (Black's are mirrored)
_P = [0, 0, 0, 0, 0, 0, 0, 0,
      4, 6, 6, -6, -6, 6, 6, 4,
      2, 2, 6, 10, 10, 4, 2, 2,
      0, 0, 8, 20, 20, 6, 0, 0,
      4, 4, 10, 24, 24, 10, 4, 4,
      12, 14, 20, 30, 30, 20, 14, 12,
      40, 44, 50, 56, 56, 50, 44, 40,
      0, 0, 0, 0, 0, 0, 0, 0]
_N = [-40, -24, -18, -16, -16, -18, -24, -40,
      -24, -10, 0, 4, 4, 0, -10, -24,
      -16, 4, 12, 14, 14, 12, 4, -16,
      -12, 6, 16, 20, 20, 16, 6, -12,
      -12, 8, 18, 22, 22, 18, 8, -12,
      -14, 6, 14, 18, 18, 14, 6, -14,
      -24, -8, 2, 6, 6, 2, -8, -24,
      -40, -26, -18, -14, -14, -18, -26, -40]
_B = [-14, -6, -8, -6, -6, -8, -6, -14,
      -4, 10, 4, 6, 6, 4, 10, -4,
      -4, 8, 10, 8, 8, 10, 8, -4,
      -2, 4, 12, 14, 14, 12, 4, -2,
      -2, 6, 10, 14, 14, 10, 6, -2,
      -4, 6, 8, 10, 10, 8, 6, -4,
      -6, 2, 4, 4, 4, 4, 2, -6,
      -14, -8, -8, -6, -6, -8, -8, -14]
_R = [0, 0, 4, 8, 8, 6, 0, 0,
      -6, 0, 0, 0, 0, 0, 0, -6,
      -6, 0, 0, 0, 0, 0, 0, -6,
      -6, 0, 0, 0, 0, 0, 0, -6,
      -4, 0, 0, 2, 2, 0, 0, -4,
      -2, 2, 4, 4, 4, 4, 2, -2,
      10, 14, 14, 14, 14, 14, 14, 10,
      4, 4, 4, 6, 6, 4, 4, 4]
_Q = [-12, -8, -4, 0, 0, -6, -8, -12,
      -8, 0, 4, 2, 2, 2, 0, -8,
      -6, 2, 4, 4, 4, 4, 2, -6,
      -2, 0, 4, 4, 4, 4, 0, -2,
      -2, 0, 4, 4, 4, 4, 0, -2,
      -6, 2, 4, 4, 4, 4, 2, -6,
      -8, 0, 2, 2, 2, 2, 0, -8,
      -12, -8, -6, -4, -4, -6, -8, -12]
# the king: tucked away while pieces are on (in this variant a walk in the open costs checks)
_K = [14, 22, 8, -6, 0, -4, 24, 16,
      8, 8, -6, -16, -16, -10, 8, 8,
      -14, -20, -26, -32, -32, -26, -20, -14,
      -30, -36, -42, -50, -50, -42, -36, -30,
      -40, -46, -52, -60, -60, -52, -46, -40,
      -50, -56, -60, -66, -66, -60, -56, -50,
      -56, -60, -66, -70, -70, -66, -60, -56,
      -60, -64, -70, -74, -74, -70, -64, -60]
_KEND = [-30, -18, -12, -8, -8, -12, -18, -30,
         -18, -4, 4, 8, 8, 4, -4, -18,
         -12, 6, 16, 20, 20, 16, 6, -12,
         -8, 8, 20, 26, 26, 20, 8, -8,
         -8, 8, 20, 26, 26, 20, 8, -8,
         -12, 6, 16, 20, 20, 16, 6, -12,
         -18, -4, 4, 8, 8, 4, -4, -18,
         -30, -18, -12, -8, -8, -12, -18, -30]
PST = [None, _P, _N, _B, _R, _Q, _K]
_FLIP = [sq ^ 56 for sq in range(64)]


def _bits(bb: int):
    while bb:
        lsb = bb & -bb
        yield lsb.bit_length() - 1
        bb ^= lsb


def checker(board: chess.Board):
    """A fast gives_check for the side to move (python-chess's makes and unmakes every move).
    Direct checks from the square each piece type needs, discovered checks from the pieces that stand
    between one of our sliders and their king; castling, en passant and promotions ask python-chess."""
    us = board.turn
    k = board.king(not us)
    if k is None:
        return lambda m: False
    occ = board.occupied
    diag = chess.BB_DIAG_ATTACKS[k][chess.BB_DIAG_MASKS[k] & occ]
    ortho = chess.BB_RANK_ATTACKS[k][chess.BB_RANK_MASKS[k] & occ] | chess.BB_FILE_ATTACKS[k][chess.BB_FILE_MASKS[k] & occ]
    target = (0, chess.BB_PAWN_ATTACKS[not us][k], chess.BB_KNIGHT_ATTACKS[k], diag, ortho, diag | ortho, 0)
    own = board.occupied_co[us]
    rq = (board.rooks | board.queens) & own
    bq = (board.bishops | board.queens) & own
    snipers = ((chess.BB_RANK_ATTACKS[k][0] | chess.BB_FILE_ATTACKS[k][0]) & rq) | (chess.BB_DIAG_ATTACKS[k][0] & bq)
    blockers = 0
    for sn in _bits(snipers):
        b = chess.between(k, sn) & occ
        if b and not (b & (b - 1)) and b & own:
            blockers |= b
    piece_type_at = board.piece_type_at
    slow = board.gives_check
    kings = board.kings
    rays = chess.BB_RAYS

    def gives(m: chess.Move) -> bool:
        fr, to = m.from_square, m.to_square
        if m.promotion or (kings >> fr) & 1 and abs(fr - to) == 2:
            return slow(m)
        pt = piece_type_at(fr)
        if pt == chess.PAWN and board.ep_square == to and fr % 8 != to % 8 and not board.piece_at(to):
            return slow(m)
        if (target[pt] >> to) & 1:
            return True
        if (blockers >> fr) & 1 and not (rays[k][fr] >> to) & 1:
            return True
        return False
    return gives


def _checks_available(board: chess.Board, attacker: bool) -> Tuple[int, int]:
    """(checking moves `attacker` has right now, ignoring pins, discovered checks and pawn checks;
    squares next to the other king that `attacker` attacks)."""
    k = board.king(not attacker)
    if k is None:
        return 0, 0
    occ = board.occupied
    own = board.occupied_co[attacker]
    diag = chess.BB_DIAG_ATTACKS[k][chess.BB_DIAG_MASKS[k] & occ]
    ortho = (chess.BB_RANK_ATTACKS[k][chess.BB_RANK_MASKS[k] & occ] |
             chess.BB_FILE_ATTACKS[k][chess.BB_FILE_MASKS[k] & occ])
    knight = chess.BB_KNIGHT_ATTACKS[k]
    ring = chess.BB_KING_ATTACKS[k]
    n = 0
    hit = 0
    pieces = board.pieces_mask
    for sq in _bits(pieces(chess.KNIGHT, attacker)):
        a = chess.BB_KNIGHT_ATTACKS[sq]
        n += (a & knight & ~own).bit_count()
        hit |= a
    for pt, target in ((chess.BISHOP, diag), (chess.ROOK, ortho), (chess.QUEEN, diag | ortho)):
        for sq in _bits(pieces(pt, attacker)):
            a = board.attacks_mask(sq)
            n += (a & target & ~own).bit_count()
            hit |= a
    # pawns attack the ring too (and a pawn push can check, which the search sees anyway)
    pw = pieces(chess.PAWN, attacker)
    if attacker == chess.WHITE:
        hit |= ((pw << 7) & ~chess.BB_FILE_H) | ((pw << 9) & ~chess.BB_FILE_A)
    else:
        hit |= ((pw >> 9) & ~chess.BB_FILE_H) | ((pw >> 7) & ~chess.BB_FILE_A)
    return n, (hit & ring).bit_count()


def evaluate(board: chess.Board, checks: List[int]) -> int:
    """Static evaluation in centipawns from the side to move's point of view. checks = [Black, White]
    checks given (indexed by colour, as chess.WHITE == 1)."""
    s = 0
    pieces = board.pieces_mask
    phase = 0
    for pt in (chess.KNIGHT, chess.BISHOP, chess.ROOK, chess.QUEEN):
        phase += (pieces(pt, True) | pieces(pt, False)).bit_count() * (1, 1, 2, 4)[pt - 2]
    phase = min(phase, 24)
    for color, sign in ((chess.WHITE, 1), (chess.BLACK, -1)):
        for pt in range(1, 6):
            bb = pieces(pt, color)
            if not bb:
                continue
            table = PST[pt]
            v = VAL[pt]
            if color:
                s += sign * sum(v + table[sq] for sq in _bits(bb))
            else:
                s += sign * sum(v + table[_FLIP[sq]] for sq in _bits(bb))
        k = board.king(color)
        if k is not None:
            kk = k if color else _FLIP[k]
            s += sign * ((_K[kk] * phase + _KEND[kk] * (24 - phase)) // 24)
        # this side's checks, and how many more it can give
        s += sign * CHECKS_WORTH[min(checks[color], 2)]
        n, ring = _checks_available(board, color)
        s += sign * (n * EXPOSED[min(checks[color], 2)] + ring * RING)
        # bishops pair
        if pieces(chess.BISHOP, color).bit_count() >= 2:
            s += sign * 30
    return (s if board.turn == chess.WHITE else -s) + TEMPO


# ---------------------------------------------------------------------------------------------------
# Search
# ---------------------------------------------------------------------------------------------------

INF = 10 ** 7
WIN = 100000
WIN_SOON = WIN - 1000       # any score above this is a forced win
MAX_PLY = 96
TT_SIZE = 1 << 20
EXACT, LOWER, UPPER = 0, 1, 2
QCHECK_PLIES = 1            # plies of the quiescence search that also play quiet checks


def win_moves(score: int) -> Optional[int]:
    """Moves until the win (+) or the loss (-), or None for an ordinary score."""
    if score >= WIN_SOON:
        return (WIN - score + 1) // 2
    if score <= -WIN_SOON:
        return -((WIN + score + 1) // 2)
    return None


class Stop(Exception):
    pass


class Searcher:
    """One search at a time. stop() from another thread ends it at the next node check."""

    def __init__(self):
        self.tt: Dict = {}
        self.history = [[0] * 64 for _ in range(64)]
        self._stop = threading.Event()
        self.qchecks = QCHECK_PLIES

    def stop(self):
        self._stop.set()

    # --- helpers -----------------------------------------------------------------------------------

    def _key(self, board, checks):
        return (board._transposition_key(), checks[0], checks[1])

    def _order(self, board, moves, tt_move, ply, with_checks):
        killers = self.killers[ply]
        gives = checker(board) if with_checks else None
        hist = self.history
        scored = []
        for m in moves:
            if m == tt_move:
                sc = 10 ** 9
            else:
                sc = 0
                cap = board.piece_type_at(m.to_square)
                if cap or board.is_en_passant(m):
                    sc = 10 ** 7 + 10 * VAL[cap or 1] - VAL[board.piece_type_at(m.from_square)] // 10
                if m.promotion:
                    sc += 10 ** 7 + VAL[m.promotion]
                if gives is not None and gives(m):
                    sc += 5 * 10 ** 6
                if not sc:
                    if m in killers:
                        sc = 10 ** 6
                    else:
                        sc = hist[m.from_square][m.to_square]
            scored.append((sc, m))
        scored.sort(key=lambda t: t[0], reverse=True)
        return [m for _, m in scored]

    def _tick(self):
        self.nodes += 1
        if not (self.nodes & 1023):
            if self._stop.is_set() or (self.deadline and time.time() > self.deadline):
                raise Stop()
            if self.max_nodes and self.nodes > self.max_nodes:
                raise Stop()

    def _check_win(self, board, checks):
        """A side that has given two checks wins with any check: is there one?"""
        gives = checker(board)
        for m in board.generate_legal_moves():
            if gives(m):
                return m
        return None

    # --- quiescence ---------------------------------------------------------------------------------

    def qsearch(self, board, checks, alpha, beta, ply, qply):
        self._tick()
        us = board.turn
        in_check = board.is_check()
        if ply >= MAX_PLY:
            return evaluate(board, checks)
        if checks[us] == 2:
            if self._check_win(board, checks):
                return WIN - ply - 1
        if not in_check:
            stand = evaluate(board, checks)
            if stand >= beta:
                return stand
            if stand > alpha:
                alpha = stand
            if qply >= 8:
                return stand
            moves = []
            gives = checker(board) if qply < self.qchecks else None
            for m in board.generate_legal_moves():
                if board.is_capture(m) or m.promotion == chess.QUEEN:
                    moves.append(m)
                elif gives is not None and gives(m):
                    moves.append(m)
            if not moves:
                return stand
            moves = self._order(board, moves, None, ply, False)
            best = stand
        else:
            moves = list(board.generate_legal_moves())
            if not moves:
                return -WIN + ply
            if qply >= 12:
                return evaluate(board, checks)
            moves = self._order(board, moves, None, ply, False)
            best = -INF
        for m in moves:
            board.push(m)
            gave = board.is_check()
            if gave:
                checks[us] += 1
            if gave and checks[us] >= 3:
                score = WIN - ply - 1
            else:
                score = -self.qsearch(board, checks, -beta, -alpha, ply + 1, qply + 1)
            if gave:
                checks[us] -= 1
            board.pop()
            if score > best:
                best = score
                if score > alpha:
                    alpha = score
                    if alpha >= beta:
                        break
        return best

    # --- main search --------------------------------------------------------------------------------

    def search(self, board, checks, depth, alpha, beta, ply, null_ok=True, excluded=()):
        self._tick()
        us = board.turn
        root = ply == 0
        pv_node = beta - alpha > 1
        if not root:
            if board.halfmove_clock >= 100:
                return 0
            key = self._key(board, checks)
            if key in self.path:
                return 0
            # mate distance pruning
            alpha = max(alpha, -WIN + ply)
            beta = min(beta, WIN - ply - 1)
            if alpha >= beta:
                return alpha
        else:
            key = self._key(board, checks)
        in_check = board.is_check()
        if in_check and ply < MAX_PLY - 8:
            depth += 1
        if depth <= 0:
            return self.qsearch(board, checks, alpha, beta, ply, 0)
        if ply >= MAX_PLY:
            return evaluate(board, checks)

        if checks[us] == 2 and not excluded:
            m = self._check_win(board, checks)
            if m is not None:
                if root:
                    self.pv[0] = [m]
                return WIN - ply - 1

        entry = self.tt.get(key)
        tt_move = None
        if entry is not None:
            e_depth, e_flag, e_score, e_move = entry
            tt_move = e_move
            if not root and not pv_node and e_depth >= depth:
                s = e_score
                if s >= WIN_SOON:
                    s -= ply
                elif s <= -WIN_SOON:
                    s += ply
                if e_flag == EXACT or (e_flag == LOWER and s >= beta) or (e_flag == UPPER and s <= alpha):
                    return s

        static = None
        if not in_check and not pv_node:
            static = evaluate(board, checks)
            # reverse futility: far above beta at low depth
            if depth <= 3 and static - 120 * depth >= beta and abs(beta) < WIN_SOON:
                return static
            # null move: not when the other side is one check from winning, or in pawn endings
            them = not us
            if (null_ok and depth >= 3 and static >= beta and checks[them] < 2 and
                    board.occupied_co[us] & ~(board.pawns | board.kings)):
                board.push(chess.Move.null())
                try:
                    r = 2 + depth // 4
                    score = -self.search(board, checks, depth - 1 - r, -beta, -beta + 1, ply + 1, False)
                finally:
                    board.pop()
                if score >= beta and score < WIN_SOON:
                    return beta

        moves = [m for m in board.generate_legal_moves() if m not in excluded]
        if not moves:
            if excluded:
                return -INF
            return -WIN + ply if in_check else 0
        moves = self._order(board, moves, tt_move, ply, depth >= 2)

        self.path.add(key)
        best, best_move = -INF, None
        orig_alpha = alpha
        try:
            for i, m in enumerate(moves):
                capture = board.is_capture(m)
                board.push(m)
                gave = board.is_check()
                if gave:
                    checks[us] += 1
                try:
                    if gave and checks[us] >= 3:
                        score = WIN - ply - 1
                        child_pv = []
                    else:
                        ext = 1 if gave and ply < MAX_PLY // 2 else 0
                        nd = depth - 1 + ext
                        if i == 0:
                            score = -self.search(board, checks, nd, -beta, -alpha, ply + 1)
                        else:
                            r = 0
                            if depth >= 3 and i >= 3 and not capture and not gave and not in_check and not m.promotion:
                                r = 1 + (i >= 8) + (depth >= 6)
                            score = -self.search(board, checks, nd - r, -alpha - 1, -alpha, ply + 1)
                            if r and score > alpha:
                                score = -self.search(board, checks, nd, -alpha - 1, -alpha, ply + 1)
                            if alpha < score < beta:
                                score = -self.search(board, checks, nd, -beta, -alpha, ply + 1)
                        child_pv = self.pv[ply + 1]
                finally:
                    if gave:
                        checks[us] -= 1
                    board.pop()
                if score > best:
                    best, best_move = score, m
                    self.pv[ply] = [m] + list(child_pv)
                    if score > alpha:
                        alpha = score
                        if alpha >= beta:
                            if not capture:
                                k = self.killers[ply]
                                if m not in k:
                                    k.insert(0, m)
                                    del k[2:]
                                self.history[m.from_square][m.to_square] += depth * depth
                            break
        finally:
            self.path.discard(key)

        if not excluded:
            flag = EXACT if orig_alpha < best < beta else (LOWER if best >= beta else UPPER)
            s = best
            if s >= WIN_SOON:
                s += ply
            elif s <= -WIN_SOON:
                s -= ply
            if len(self.tt) > TT_SIZE:
                self.tt.clear()
            self.tt[key] = (depth, flag, s, best_move)
        return best

    # --- the public entry --------------------------------------------------------------------------

    def run(self, tcb: ThreeCheckBoard, seconds: float = 2.0, multipv: int = 1, max_depth: int = 64,
            nodes: int = 0, on_info=None) -> Dict:
        """Iterative deepening on a three-check position. on_info(result) is called after each depth."""
        self._stop.clear()
        board = plain(tcb)
        w, b = given(tcb)
        checks = [b, w]                                   # indexed by colour
        self.nodes = 0
        self.deadline = time.time() + seconds if seconds else 0
        self.max_nodes = nodes
        self.killers = [[] for _ in range(MAX_PLY + 2)]
        self.pv = [[] for _ in range(MAX_PLY + 2)]
        self.path = set()
        # history of this game (repetitions): the positions before the current one, if known
        legal = list(board.legal_moves)
        t0 = time.time()
        out = {"lines": [], "depth": 0, "nodes": 0, "nps": 0, "engine": "Tabula 3-check"}
        if not legal or result(tcb):
            out["over"] = result(tcb)
            return out
        multipv = max(1, min(multipv, len(legal)))
        finished: List[Dict] = []
        for depth in range(1, max_depth + 1):
            lines = []
            excluded: List[chess.Move] = []
            try:
                for k in range(multipv):
                    prev = finished[k]["score"] if k < len(finished) else None
                    score = self._root(board, checks, depth, prev, tuple(excluded))
                    if score == -INF or not self.pv[0]:
                        break
                    pv = list(self.pv[0])
                    excluded.append(pv[0])
                    lines.append({"score": score, "pv": pv})
            except Stop:
                if lines and finished:   # keep finished lines of this depth that beat the old ones
                    pass
                break
            lines.sort(key=lambda l: -l["score"])
            finished = lines
            out = self._report(tcb, board, finished, depth, t0)
            if on_info:
                on_info(out)
            best = finished[0]["score"]
            if abs(best) >= WIN_SOON and depth >= 2 * (WIN - abs(best)) + 2:
                break                      # a forced result, proved
            if self.deadline and time.time() - t0 > 0.55 * (self.deadline - t0):
                break                      # the next depth would not finish
        if not finished:                    # not even depth 1: take the first legal move
            finished = [{"score": 0, "pv": [legal[0]]}]
            out = self._report(tcb, board, finished, 0, t0)
        return out

    def _root(self, board, checks, depth, prev, excluded):
        if prev is None or depth < 4 or abs(prev) >= WIN_SOON:
            return self.search(board, checks, depth, -INF, INF, 0, True, excluded)
        window = 40
        alpha, beta = prev - window, prev + window
        while True:
            score = self.search(board, checks, depth, alpha, beta, 0, True, excluded)
            if score <= alpha:
                alpha = max(-INF, alpha - window * 3)
            elif score >= beta:
                beta = min(INF, beta + window * 3)
            else:
                return score
            window *= 3
            if window > 2000:
                return self.search(board, checks, depth, -INF, INF, 0, True, excluded)

    def _report(self, tcb, board, lines, depth, t0):
        el = max(1e-6, time.time() - t0)
        res = []
        for ln in lines:
            sans, b = [], tcb.copy(stack=False)
            ucis = []
            for m in ln["pv"]:
                if m not in b.legal_moves:
                    break
                sans.append(b.san(m))
                ucis.append(m.uci())
                b.push(m)
                if b.is_variant_end() or b.is_game_over():
                    break
            if not ucis:
                continue
            res.append({"uci": ucis[0], "san": sans[0], "cp": int(ln["score"]) if abs(ln["score"]) < WIN_SOON else None,
                        "win": win_moves(ln["score"]), "pv": sans, "pv_uci": ucis})
        return {"lines": res, "depth": depth, "nodes": self.nodes, "nps": int(self.nodes / el), "time": round(el, 2),
                "engine": "Tabula 3-check"}


# ---------------------------------------------------------------------------------------------------
# Fairy-Stockfish, when it is installed
# ---------------------------------------------------------------------------------------------------


def find_fairy() -> Optional[str]:
    cands = []
    env = os.environ.get("TABULA_FAIRY")
    if env:
        cands.append(env)
    tools = os.path.join(config.TOOLS_DIR, "fairy-stockfish")
    windows = platform.system() == "Windows"
    for d in (tools, config.TOOLS_DIR):
        if os.path.isdir(d):
            for root, _dirs, files in os.walk(d):
                for f in sorted(files):
                    low = f.lower()
                    if low.startswith("fairy-stockfish") or low.startswith("fairy_stockfish"):
                        if (windows and low.endswith(".exe")) or (not windows and "." not in low):
                            cands.append(os.path.join(root, f))
    for name in ("fairy-stockfish", "fairy-stockfish.exe"):
        p = shutil.which(name)
        if p:
            cands.append(p)
    for c in cands:
        if c and os.path.isfile(c):
            return c
    return None


def engine_name() -> str:
    return "Fairy-Stockfish" if find_fairy() else "Tabula 3-check"


def _fairy_lines(tcb: ThreeCheckBoard, infos) -> List[Dict]:
    out = []
    for info in infos:
        pv = info.get("pv") or []
        if not pv:
            continue
        sc = info.get("score")
        cp = win = None
        if sc is not None:
            pov = sc.pov(tcb.turn)
            if pov.is_mate():
                win = pov.mate()
            else:
                cp = pov.score()
        sans, b = [], tcb.copy(stack=False)
        for m in pv:
            if m not in b.legal_moves:
                break
            sans.append(b.san(m))
            b.push(m)
        out.append({"uci": pv[0].uci(), "san": sans[0] if sans else pv[0].uci(), "cp": cp, "win": win,
                    "pv": sans, "pv_uci": [m.uci() for m in pv[:len(sans)]]})
    return out


class FairyEngine:
    """Fairy-Stockfish over UCI (python-chess sets UCI_Variant to 3check from the board type)."""

    def __init__(self, path: str, threads: int = 0, hash_mb: int = 128):
        self.eng = chess.engine.SimpleEngine.popen_uci(path)
        from engine.power import gov
        self.power = gov()
        self.threads = None
        opts = {"Hash": self.power.hash_mb(hash_mb)}
        self.eng.configure({k: v for k, v in opts.items() if k in self.eng.options})
        self._stop = threading.Event()

    def _fit(self):
        n = self.power.threads(max(1, (os.cpu_count() or 2) - 1))
        if n != self.threads and "Threads" in self.eng.options:
            self.eng.configure({"Threads": n})
            self.threads = n

    def run(self, tcb, seconds=2.0, multipv=1, nodes=0, on_info=None, max_depth=0):
        self._stop.clear()
        self._fit()
        t0 = time.time()
        limit = chess.engine.Limit(time=seconds or None, nodes=nodes or None, depth=max_depth or None)
        mpv = max(1, min(multipv, tcb.legal_moves.count()))
        res = {"lines": [], "depth": 0, "nodes": 0, "nps": 0, "engine": "Fairy-Stockfish"}
        last = 0.0
        with self.eng.analysis(tcb, limit, multipv=mpv) as an:
            for _info in an:
                if self._stop.is_set():
                    an.stop()
                now = time.time()
                if on_info and now - last > 0.35 and an.multipv and an.multipv[0].get("pv"):
                    last = now
                    on_info(self._pack(tcb, an.multipv, t0))
            res = self._pack(tcb, an.multipv, t0)
        if on_info:
            on_info(res)
        return res

    def _pack(self, tcb, infos, t0):
        infos = [i for i in infos if i.get("pv")]
        first = infos[0] if infos else {}
        return {"lines": _fairy_lines(tcb, infos), "depth": first.get("depth", 0), "nodes": first.get("nodes", 0),
                "nps": first.get("nps", 0), "time": round(time.time() - t0, 2), "engine": "Fairy-Stockfish"}

    def stop(self):
        self._stop.set()

    def close(self):
        try:
            self.eng.quit()
        except Exception:
            pass


# ---------------------------------------------------------------------------------------------------
# One call for everything
# ---------------------------------------------------------------------------------------------------

_lock = threading.Lock()                 # one search at a time (the engine is shared)
_fairy: Optional[FairyEngine] = None
_fairy_failed = False


def _engine(prefer: str = "auto"):
    """The engine to use: Fairy-Stockfish when installed (unless prefer == 'tabula'), else our own."""
    global _fairy, _fairy_failed
    if prefer != "tabula" and not _fairy_failed:
        path = find_fairy()
        if path:
            if _fairy is None:
                try:
                    _fairy = FairyEngine(path)
                except Exception as e:           # a broken binary: say so once, use our own
                    print(f"[3check] Fairy-Stockfish did not start ({e}); using Tabula's own engine")
                    _fairy_failed = True
            if _fairy is not None:
                return _fairy
    return Searcher()


def _finish(res: Dict, tcb: ThreeCheckBoard) -> Dict:
    w, b = given(tcb)
    res.update(fen=tcb.fen(), checks={"w": w, "b": b}, turn="w" if tcb.turn else "b", over=result(tcb),
               verdict=verdict(res, tcb))
    return res


def verdict(res: Dict, tcb: ThreeCheckBoard) -> str:
    """The analysis in words, from White's side: 'White wins in 3', 'Black is better (-1.4)', 'Equal'."""
    over = result(tcb)
    if over:
        return {"1-0": "White has won", "0-1": "Black has won"}.get(over["result"], "Drawn") + f" ({over['reason']})"
    if not res.get("lines"):
        return ""
    ln = res["lines"][0]
    side = tcb.turn
    if ln.get("win") is not None:
        n = ln["win"]
        winner = side if n > 0 else not side
        return f"{'White' if winner else 'Black'} wins in {abs(n)}"
    cp = ln.get("cp") or 0
    white = cp if side == chess.WHITE else -cp
    p = white / 100
    if abs(p) < 0.35:
        return f"Equal ({p:+.1f})"
    who = "White" if p > 0 else "Black"
    word = "is better" if abs(p) < 1.5 else "is clearly better" if abs(p) < 4 else "is winning"
    return f"{who} {word} ({p:+.1f})"


def analyse(position, seconds: float = 2.0, multipv: int = 3, nodes: int = 0, prefer: str = "auto",
            on_info=None) -> Dict:
    """Analyse one three-check position (a FEN, or a ThreeCheckBoard). One search at a time."""
    tcb = position if isinstance(position, ThreeCheckBoard) else parse(position)
    if result(tcb):
        return _finish({"lines": [], "depth": 0, "nodes": 0, "nps": 0, "engine": engine_name()}, tcb)
    with _lock:
        eng = _engine(prefer)
        _desk.current = eng
        try:
            res = eng.run(tcb, seconds=seconds, multipv=multipv, nodes=nodes,
                          on_info=(lambda r: on_info(_finish(r, tcb))) if on_info else None)
        except chess.engine.EngineError as e:
            print(f"[3check] Fairy-Stockfish failed ({e}); using Tabula's own engine")
            res = Searcher().run(tcb, seconds=seconds, multipv=multipv, nodes=nodes)
        finally:
            _desk.current = None
    return _finish(res, tcb)


def best_move(position, seconds: float = 1.0, level: int = 20) -> Dict:
    """The engine's move in a game. level 1..20: below 20 our own engine plays, cut short by nodes,
    and from level 12 down it sometimes picks its second or third choice when they are close."""
    import random
    tcb = position if isinstance(position, ThreeCheckBoard) else parse(position)
    level = max(1, min(20, int(level)))
    if level >= 20:
        res = analyse(tcb, seconds=seconds, multipv=1)
    else:
        nodes = int(120 * 1.6 ** level)
        res = analyse(tcb, seconds=seconds, multipv=1 if level > 12 else 3, nodes=nodes, prefer="tabula")
    lines = res.get("lines") or []
    if not lines:
        return {"uci": None, "res": res}
    pick = lines[0]
    if level <= 12 and len(lines) > 1 and lines[0].get("win") is None:
        slack = (13 - level) * 18                        # how much worse a move it may play, in centipawns
        ok = [l for l in lines if l.get("cp") is not None and lines[0]["cp"] - l["cp"] <= slack and l.get("win") is None]
        if ok:
            pick = random.choice(ok)
    return {"uci": pick["uci"], "san": pick["san"], "line": pick, "depth": res.get("depth"), "engine": res.get("engine"),
            "verdict": res.get("verdict")}


# ---------------------------------------------------------------------------------------------------
# The desk: live analysis that deepens while you look, and analysis of a whole set of positions
# ---------------------------------------------------------------------------------------------------

DATA_DIR = os.path.join(config.DATA_DIR, "threecheck")
BATCH_PATH = os.path.join(DATA_DIR, "batch.json")


def read_positions(text: str) -> List[Dict]:
    """A set of positions from text: one per line, a FEN (either check style) or 'startpos', optionally
    followed by ' ; a name' or a tab and a name. Blank lines and lines starting with # are skipped.
    A PGN-style 'moves' suffix is allowed: 'startpos moves e2e4 e7e5'. Each item says what was wrong."""
    out = []
    for raw in (text or "").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        label = ""
        for sep in (" ; ", ";", "\t", " | "):
            if sep in line:
                line, label = line.split(sep, 1)
                line, label = line.strip(), label.strip()
                break
        item = {"input": raw.strip(), "label": label}
        try:
            item["fen"] = parse(line).fen()
        except ValueError as e:
            item["error"] = str(e) or "not a position"
        out.append(item)
    return out


class Desk:
    def __init__(self):
        self.current = None              # the engine searching right now (to stop it)
        self.think_state: Dict = {"running": False}
        self._think_id = 0
        self.batch: Dict = {"running": False, "items": [], "done": 0}
        self._batch_stop = threading.Event()
        self._batch_thread: Optional[threading.Thread] = None
        try:
            import json
            with open(BATCH_PATH, encoding="utf-8") as f:
                self.batch = json.load(f)
            self.batch["running"] = False
        except Exception:
            pass

    def _halt(self):
        eng = self.current
        if eng is not None:
            eng.stop()

    # --- live analysis -----------------------------------------------------------------------------
    def think(self, fen_text: str, multipv: int = 3, seconds: float = 30.0) -> Dict:
        tcb = parse(fen_text)
        self._think_id += 1
        my = self._think_id
        self._halt()
        self.think_state = {"running": True, "id": my, "fen": tcb.fen(), "lines": [], "depth": 0,
                            "engine": engine_name()}

        def info(r):
            if self._think_id == my:
                self.think_state = {**r, "running": True, "id": my}

        def go():
            try:
                r = analyse(tcb, seconds=seconds, multipv=multipv, on_info=info)
                if self._think_id == my:
                    self.think_state = {**r, "running": False, "id": my}
            except Exception as e:
                if self._think_id == my:
                    self.think_state = {"running": False, "id": my, "error": str(e)}
        threading.Thread(target=go, daemon=True, name="3check-think").start()
        return self.think_state

    def stop_think(self):
        self._think_id += 1
        self._halt()
        self.think_state = {**self.think_state, "running": False}
        return self.think_state

    def move(self, fen_text: str, level: int = 20, seconds: float = 1.0) -> Dict:
        """The engine's move in a game (stops any live analysis first)."""
        self.stop_think()
        return best_move(fen_text, seconds=seconds, level=level)

    # --- a set of positions ------------------------------------------------------------------------
    def batch_start(self, text: str, seconds: float = 3.0, multipv: int = 3) -> Dict:
        if self.batch.get("running"):
            return self.batch_snapshot()
        items = read_positions(text)
        if not items:
            raise ValueError("no positions found")
        seconds = max(0.2, min(120.0, float(seconds)))
        multipv = max(1, min(5, int(multipv)))
        self.batch = {"running": True, "items": items, "done": 0, "seconds": seconds, "multipv": multipv,
                      "engine": engine_name(), "started": time.time()}
        self._batch_stop.clear()
        self._batch_thread = threading.Thread(target=self._batch_run, daemon=True, name="3check-batch")
        self._batch_thread.start()
        return self.batch_snapshot()

    def _batch_run(self):
        b = self.batch
        try:
            from engine.power import gov
            power = gov()
            for i, it in enumerate(b["items"]):
                def paused(p):
                    b["paused"] = p
                if not power.gate(self._batch_stop, paused):     # Settings > Performance
                    break
                b["current"] = i
                if "error" not in it and "lines" not in it:
                    self.stop_think()
                    try:
                        r = analyse(it["fen"], seconds=b["seconds"], multipv=b["multipv"])
                        it.update(lines=r["lines"], depth=r["depth"], nodes=r["nodes"], verdict=r["verdict"],
                                  engine=r["engine"], checks=r["checks"], turn=r["turn"], over=r["over"])
                    except Exception as e:
                        it["error"] = str(e)
                b["done"] = i + 1
                self._save()
        finally:
            b["running"] = False
            b.pop("current", None)
            b["finished"] = time.time()
            self._save()

    def batch_stop(self):
        self._batch_stop.set()
        self._halt()
        return self.batch_snapshot()

    def batch_clear(self):
        self.batch_stop()
        self.batch = {"running": False, "items": [], "done": 0}
        self._save()
        return self.batch_snapshot()

    def batch_snapshot(self) -> Dict:
        b = self.batch
        return {k: v for k, v in b.items()}

    def _save(self):
        import json
        try:
            os.makedirs(DATA_DIR, exist_ok=True)
            tmp = BATCH_PATH + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(self.batch, f)
            os.replace(tmp, BATCH_PATH)
        except Exception:
            pass


_desk = Desk()


def desk() -> Desk:
    return _desk
