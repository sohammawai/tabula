"""
engine/fastboard.py -- fast, allocation-light versions of the hot-path board
utilities, plus the compact on-disk position format used by the large
datasets (Stockfish distillation shards and fast self-play shards).

Everything here is an OPTIMIZED EQUIVALENT of something in
engine/board_encoding.py, which stays the readable reference
implementation. Equivalence is asserted by tests/test_fast_paths.py on many
random positions, so the two can never silently disagree:

  board_planes(board)          == encode_board(canonical_board(board)[0])
  legal_moves_with_indices(b)  == [(m, move_to_index(canonicalize_move(m)))]
  decode_packed(pack(board))   == board_planes(board)

Why it exists: the reference encoder walks python-chess's piece_map() and
writes planes one square at a time (~40 us). The play-strength search
encodes thousands of positions per second, so here the 12 piece bitboards
are taken straight from python-chess's internal integers and expanded with a
single numpy unpackbits call (~6 us), and move -> action index uses a
precomputed lookup table instead of re-deriving the geometry per move.

PACKED POSITION FORMAT (one row per position, canonical frame = side to move
shown as White, exactly like encode_board):
    bb        uint64[12]  own P N B R Q K, then opponent p n b r q k bitboards
    castle    uint8       bit0 own O-O, bit1 own O-O-O, bit2 opp O-O, bit3 opp O-O-O
    ep        uint8       en-passant square (canonical frame), 64 = none
    halfmove  uint8       halfmove clock, clipped to 255
That is 99 bytes per position instead of 18*64*4 = 4608 bytes of float planes.
"""
from typing import Dict, List, Tuple

import chess
import numpy as np

import config
from engine import board_encoding as be

NUM_PLANES = config.NUM_INPUT_PLANES  # 18

# ---------------------------------------------------------------------------
# Move -> action index lookup tables (canonical frame)
# ---------------------------------------------------------------------------


def _build_luts():
    lut = [[-1] * 64 for _ in range(64)]          # [from][to] for non-promotions and queen promotions
    under: Dict[Tuple[int, int, int], int] = {}   # (from, to, piece) for underpromotions
    for f in range(64):
        for t in range(64):
            if f == t:
                continue
            try:
                lut[f][t] = be.move_to_index(chess.Move(f, t))
            except ValueError:
                pass  # not a queen-line or knight geometry: never a legal chess move
    for f in range(48, 56):           # canonical pawns promote from rank 7 (index 6) to rank 8
        for df in (-1, 0, 1):
            t = f + 8 + df
            if not (56 <= t < 64) or abs((t % 8) - (f % 8)) != abs(df):
                continue
            for piece in be.UNDERPROMOTION_PIECES:
                under[(f, t, piece)] = be.move_to_index(chess.Move(f, t, promotion=piece))
    return lut, under


MOVE_LUT, UNDERPROMO_LUT = _build_luts()


def move_index(move: chess.Move, mirrored: bool) -> int:
    """Action index of a REAL-frame move on a board whose side to move is
    Black iff `mirrored`. Same result as
    be.move_to_index(be.canonicalize_move(move, mirrored))."""
    f, t = move.from_square, move.to_square
    if mirrored:
        f ^= 56
        t ^= 56
    p = move.promotion
    if p is None or p == chess.QUEEN:
        return MOVE_LUT[f][t]
    return UNDERPROMO_LUT[(f, t, p)]


def legal_moves_with_indices(board: chess.Board) -> Tuple[List[chess.Move], List[int]]:
    """All legal moves of a REAL board (either colour to move) together with
    their canonical action indices."""
    mirrored = board.turn == chess.BLACK
    moves = list(board.legal_moves)
    lut = MOVE_LUT
    idx = []
    append = idx.append
    if mirrored:
        for m in moves:
            p = m.promotion
            if p is None or p == chess.QUEEN:
                append(lut[m.from_square ^ 56][m.to_square ^ 56])
            else:
                append(UNDERPROMO_LUT[(m.from_square ^ 56, m.to_square ^ 56, p)])
    else:
        for m in moves:
            p = m.promotion
            if p is None or p == chess.QUEEN:
                append(lut[m.from_square][m.to_square])
            else:
                append(UNDERPROMO_LUT[(m.from_square, m.to_square, p)])
    return moves, idx


# ---------------------------------------------------------------------------
# Board -> canonical bitboards / planes
# ---------------------------------------------------------------------------

_flip = chess.flip_vertical


def canonical_bitboards(board: chess.Board) -> Tuple[List[int], int, int, int]:
    """(12 bitboards, castle_bits, ep_square_or_64, halfmove) in the canonical
    frame (side to move shown as White)."""
    occ_w = board.occupied_co[chess.WHITE]
    occ_b = board.occupied_co[chess.BLACK]
    kinds = (board.pawns, board.knights, board.bishops, board.rooks, board.queens, board.kings)
    if board.turn == chess.WHITE:
        own, opp = occ_w, occ_b
        bbs = [k & own for k in kinds] + [k & opp for k in kinds]
        ep = board.ep_square if board.ep_square is not None else 64
        c = board.castling_rights
        castle = ((1 if c & chess.BB_H1 else 0) | (2 if c & chess.BB_A1 else 0)
                  | (4 if c & chess.BB_H8 else 0) | (8 if c & chess.BB_A8 else 0))
    else:
        own, opp = occ_b, occ_w
        bbs = [_flip(k & own) for k in kinds] + [_flip(k & opp) for k in kinds]
        ep = (board.ep_square ^ 56) if board.ep_square is not None else 64
        c = board.castling_rights
        castle = ((1 if c & chess.BB_H8 else 0) | (2 if c & chess.BB_A8 else 0)
                  | (4 if c & chess.BB_H1 else 0) | (8 if c & chess.BB_A1 else 0))
    # castling_rights may contain stale bits in exotic set-ups; python-chess's
    # has_*_castling_rights() also requires the king/rook to be in place, so
    # use clean_castling_rights() semantics to stay identical to encode_board.
    if castle:
        castle = _clean_castle_bits(board, castle)
    return bbs, castle, ep, min(board.halfmove_clock, 255)


def _clean_castle_bits(board: chess.Board, castle: int) -> int:
    us, them = board.turn, not board.turn
    out = 0
    if castle & 1 and board.has_kingside_castling_rights(us):
        out |= 1
    if castle & 2 and board.has_queenside_castling_rights(us):
        out |= 2
    if castle & 4 and board.has_kingside_castling_rights(them):
        out |= 4
    if castle & 8 and board.has_queenside_castling_rights(them):
        out |= 8
    return out


def planes_from_parts(bbs, castle: int, ep: int, halfmove: int) -> np.ndarray:
    arr = np.array(bbs, dtype="<u8")
    bits = np.unpackbits(arr.view(np.uint8), bitorder="little").reshape(12, 64)
    out = np.zeros((NUM_PLANES, 64), dtype=np.float32)
    out[:12] = bits
    if castle & 1:
        out[12] = 1.0
    if castle & 2:
        out[13] = 1.0
    if castle & 4:
        out[14] = 1.0
    if castle & 8:
        out[15] = 1.0
    if ep < 64:
        out[16, ep] = 1.0
    if halfmove:
        out[17] = min(halfmove / 100.0, 1.0)
    return out.reshape(NUM_PLANES, 8, 8)


def board_planes(board: chess.Board) -> np.ndarray:
    """(18, 8, 8) float32 network input for a REAL board of either colour.
    Identical to be.encode_board(be.canonical_board(board)[0])."""
    bbs, castle, ep, hm = canonical_bitboards(board)
    return planes_from_parts(bbs, castle, ep, hm)


# ---------------------------------------------------------------------------
# Packed format (datasets)
# ---------------------------------------------------------------------------

def pack_board(board: chess.Board):
    """-> (bb uint64[12] as python ints, castle, ep, halfmove)"""
    return canonical_bitboards(board)


def decode_packed(bb: np.ndarray, castle: np.ndarray, ep: np.ndarray,
                  halfmove: np.ndarray) -> np.ndarray:
    """Vectorized: (B,12) uint64 + (B,) uint8 x3  ->  (B, 18, 8, 8) float32."""
    b = bb.shape[0]
    bits = np.unpackbits(np.ascontiguousarray(bb, dtype="<u8").view(np.uint8).reshape(b, 12, 8),
                         axis=2, bitorder="little")                 # (B, 12, 64)
    out = np.zeros((b, NUM_PLANES, 64), dtype=np.float32)
    out[:, :12] = bits
    c = castle.astype(np.int32)
    out[:, 12] = ((c & 1) > 0)[:, None]
    out[:, 13] = ((c & 2) > 0)[:, None]
    out[:, 14] = ((c & 4) > 0)[:, None]
    out[:, 15] = ((c & 8) > 0)[:, None]
    has_ep = ep < 64
    if has_ep.any():
        rows = np.nonzero(has_ep)[0]
        out[rows, 16, ep[rows].astype(np.int64)] = 1.0
    out[:, 17] = np.minimum(halfmove.astype(np.float32) / 100.0, 1.0)[:, None]
    return out.reshape(b, NUM_PLANES, 8, 8)


def unpack_to_board(bb_row, castle: int, ep: int, halfmove: int) -> chess.Board:
    """Rebuilds a CANONICAL chess.Board (White to move) from a packed row --
    used for relabelling and debugging. Fullmove number is not stored."""
    board = chess.Board(None)
    kinds = [chess.PAWN, chess.KNIGHT, chess.BISHOP, chess.ROOK, chess.QUEEN, chess.KING]
    for i in range(12):
        bits = int(bb_row[i])
        color = chess.WHITE if i < 6 else chess.BLACK
        piece = chess.Piece(kinds[i % 6], color)
        while bits:
            sq = (bits & -bits).bit_length() - 1
            board.set_piece_at(sq, piece)
            bits &= bits - 1
    board.turn = chess.WHITE
    rights = 0
    if castle & 1:
        rights |= chess.BB_H1
    if castle & 2:
        rights |= chess.BB_A1
    if castle & 4:
        rights |= chess.BB_H8
    if castle & 8:
        rights |= chess.BB_A8
    board.castling_rights = rights
    board.ep_square = None if ep >= 64 else int(ep)
    board.halfmove_clock = int(halfmove)
    return board


# ---------------------------------------------------------------------------
# Left-right mirror augmentation
# ---------------------------------------------------------------------------
# Chess is symmetric under swapping the a- and h-files EXCEPT for castling
# (the king starts on e1, not d1). So for any position where neither side
# has castling rights, the file-mirrored position is an equally valid
# training example, with every move target mirrored the same way. The
# trainer applies this at random to such positions (never to positions with
# castling rights), which roughly doubles the effective data for most of the
# middlegame and endgame.

def _build_mirror_lut():
    lut = np.arange(be.ACTION_SPACE_SIZE, dtype=np.int64)
    for idx in range(be.ACTION_SPACE_SIZE):
        mv = be.index_to_move(idx)
        if mv is None:
            continue                       # off-board geometry: never has probability mass
        f = mv.from_square ^ 7             # a<->h file flip
        t = mv.to_square ^ 7
        try:
            lut[idx] = be.move_to_index(chess.Move(f, t, promotion=mv.promotion))
        except ValueError:
            pass
    return lut


MIRROR_LUT = _build_mirror_lut()


def mirror_files_planes(planes: np.ndarray) -> np.ndarray:
    """(B,18,8,8) -> files reversed (castling planes are all-zero for the
    positions this is applied to; the en-passant plane mirrors correctly)."""
    return planes[..., ::-1].copy()
