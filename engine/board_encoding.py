"""
engine/board_encoding.py

Converts between chess.Board <-> neural-network tensors, and between
chess.Move <-> a fixed action index. Two design decisions matter most here
and are both spelled out below because getting them wrong silently corrupts
every training example without raising an error:

1. CANONICALIZATION (side-to-move perspective)
   The network always sees the board as if it is White to move. When it is
   actually Black's turn, we mirror the board (python-chess's board.mirror()
   flips ranks AND swaps piece colors) before encoding, and mirror the
   chosen move's squares back afterwards before applying it to the real
   board. This halves the input distribution the network has to learn (it
   never has to learn a separate "I'm Black" policy) and is standard
   AlphaZero-style practice.

   board.mirror() was verified empirically (see chat) to: flip rank r -> 7-r
   for every square, swap piece colors, and flip `turn`. Because a double
   rank-flip is the identity, `canonicalize_move` and `uncanonicalize_move`
   are literally the same transform — flip once to go in, flip once to come
   back out.

2. ACTION SPACE (8x8x73 = 4672)
   Standard AlphaZero-style move encoding. The "8x8" is the FROM square.
   For each from-square there are 73 possible move "planes":
     - 56 queen-like planes: 8 directions x 7 distances (covers all rook/
       bishop/queen moves, all king moves incl. castling as a 2-square king
       move, all pawn single/double pushes and diagonal captures, and
       queen promotions, since "move to the back rank" is geometrically
       just a distance-1 forward queen-like move).
     - 8 knight-move planes.
     - 9 underpromotion planes: 3 directions (forward, capture-left,
       capture-right) x 3 pieces (N, B, R). Any pawn move to the back rank
       that isn't tagged with one of these three underpromotion planes and
       lands via a queen-like plane is assumed to promote to queen — see
       `index_to_move`.
   index = from_square * 73 + plane, giving indices in [0, 4671].
   Many indices are geometrically invalid (walk off the board) or not
   legal on any given position — that's fine, `legal_move_mask` handles
   masking against the actual legal moves of a specific position, and
   `index_to_move` returns None for out-of-board geometry so callers can
   detect it.

No move history is stacked into the input tensor (unlike the original
AlphaZero's 8-position history stack). That's a deliberate tradeoff for
CPU-only hardware: a history stack multiplies the input channel count
(and therefore every convolution's cost) by roughly the history length,
which is expensive per-forward-pass and self-play is already the main
throughput bottleneck on this hardware (see AUDIT.md, hardware section).

There is NO repetition-flag plane. An earlier version of this file included
one (`is_repetition(2)` on the canonical board), but canonicalization uses
`board.mirror()`, which constructs a fresh `chess.Board` with an EMPTY move
stack (verified: `board.mirror().move_stack == []` even when the original
board has real history) — so `is_repetition()` on the mirrored board always
returns False regardless of actual game history. That plane was silently
always-zero for every Black-to-move position, which is a misleading feature,
not a useful one. Rather than patch it with another single-bit
approximation, it's removed outright. Draw/repetition legality is handled
correctly using the real (unmirrored) `chess.Board` game object during
self-play — python-chess's `is_repetition`, `can_claim_draw`, etc. work
correctly on that board, since it has real history. If repetition awareness
in the network's input turns out to matter (evidenced by the engine playing
into avoidable repetitions), revisit this in Phase 7 with a feature that
survives canonicalization, e.g. tracking repetition counts separately and
mirroring only the board tensor's spatial planes.
"""
from typing import Optional, Tuple

import chess
import numpy as np

import config

# ---------------------------------------------------------------------------
# Action-space geometry
# ---------------------------------------------------------------------------

# 8 queen-like directions, as (delta_rank, delta_file) unit steps.
QUEEN_DIRECTIONS = [
    (1, 0),    # N
    (1, 1),    # NE
    (0, 1),    # E
    (-1, 1),   # SE
    (-1, 0),   # S
    (-1, -1),  # SW
    (0, -1),   # W
    (1, -1),   # NW
]

# 8 knight-move deltas, as (delta_rank, delta_file).
KNIGHT_DELTAS = [
    (1, 2), (2, 1), (2, -1), (1, -2),
    (-1, -2), (-2, -1), (-2, 1), (-1, 2),
]

# Underpromotion pieces and directions. Direction is always "forward" (dr=+1
# in canonical frame, since the side to move's pawns always advance toward
# increasing rank after canonicalization) with df in {-1, 0, +1}.
UNDERPROMOTION_PIECES = [chess.KNIGHT, chess.BISHOP, chess.ROOK]
UNDERPROMOTION_DIRS = [(1, -1), (1, 0), (1, 1)]  # capture-left, straight, capture-right

NUM_QUEEN_PLANES = 56
NUM_KNIGHT_PLANES = 8
NUM_UNDERPROMOTION_PLANES = 9
NUM_PLANES_PER_SQUARE = NUM_QUEEN_PLANES + NUM_KNIGHT_PLANES + NUM_UNDERPROMOTION_PLANES  # 73
ACTION_SPACE_SIZE = 64 * NUM_PLANES_PER_SQUARE  # 4672

assert ACTION_SPACE_SIZE == config.ACTION_SPACE_SIZE, (
    "config.ACTION_SPACE_SIZE must match the geometry defined in this file"
)

# ---------------------------------------------------------------------------
# Canonicalization
# ---------------------------------------------------------------------------


def canonical_board(board: chess.Board) -> Tuple[chess.Board, bool]:
    """Returns (canonical_board, was_mirrored). canonical_board.turn is
    always chess.WHITE. was_mirrored tells the caller whether moves need to
    be flipped back before being applied to the real `board`."""
    if board.turn == chess.WHITE:
        return board, False
    return board.mirror(), True


def canonicalize_move(move: chess.Move, was_mirrored: bool) -> chess.Move:
    """Maps a move in the real board's frame into the canonical frame."""
    if not was_mirrored:
        return move
    return chess.Move(
        chess.square_mirror(move.from_square),
        chess.square_mirror(move.to_square),
        promotion=move.promotion,
        drop=move.drop,
    )


def uncanonicalize_move(move: chess.Move, was_mirrored: bool) -> chess.Move:
    """Maps a move chosen in the canonical frame back to the real board's
    frame. This is literally the same transform as canonicalize_move,
    because mirroring ranks twice is the identity — kept as a separate
    function name for readability at call sites."""
    return canonicalize_move(move, was_mirrored)


# ---------------------------------------------------------------------------
# Board -> tensor
# ---------------------------------------------------------------------------

_PIECE_ORDER = [chess.PAWN, chess.KNIGHT, chess.BISHOP, chess.ROOK, chess.QUEEN, chess.KING]


def encode_board(canon_board: chess.Board) -> np.ndarray:
    """Encodes a CANONICAL board (canon_board.turn must be chess.WHITE) into
    a (NUM_INPUT_PLANES, 8, 8) float32 tensor. Call canonical_board() first
    if you have a board that might have Black to move.

    Planes:
      0-5   own (White, i.e. side-to-move) pieces: P N B R Q K
      6-11  opponent (Black) pieces: p n b r q k
      12    own kingside castling rights   (constant plane, 1.0 or 0.0)
      13    own queenside castling rights  (constant plane)
      14    opponent kingside castling rights (constant plane)
      15    opponent queenside castling rights (constant plane)
      16    en passant target square (one-hot, all-zero if none)
      17    halfmove clock / 100, clipped to [0, 1] (constant plane)

    (There is deliberately no repetition plane — see module docstring.)
    """
    if canon_board.turn != chess.WHITE:
        raise ValueError(
            "encode_board expects a canonical board (turn == WHITE). "
            "Call canonical_board(board) first."
        )

    planes = np.zeros((config.NUM_INPUT_PLANES, 8, 8), dtype=np.float32)

    for square, piece in canon_board.piece_map().items():
        rank, file = divmod(square, 8)
        piece_idx = _PIECE_ORDER.index(piece.piece_type)
        color_offset = 0 if piece.color == chess.WHITE else 6
        planes[piece_idx + color_offset, rank, file] = 1.0

    planes[12, :, :] = 1.0 if canon_board.has_kingside_castling_rights(chess.WHITE) else 0.0
    planes[13, :, :] = 1.0 if canon_board.has_queenside_castling_rights(chess.WHITE) else 0.0
    planes[14, :, :] = 1.0 if canon_board.has_kingside_castling_rights(chess.BLACK) else 0.0
    planes[15, :, :] = 1.0 if canon_board.has_queenside_castling_rights(chess.BLACK) else 0.0

    if canon_board.ep_square is not None:
        rank, file = divmod(canon_board.ep_square, 8)
        planes[16, rank, file] = 1.0

    planes[17, :, :] = min(canon_board.halfmove_clock / 100.0, 1.0)

    return planes


# ---------------------------------------------------------------------------
# Move <-> index
# ---------------------------------------------------------------------------


def move_to_index(move: chess.Move) -> int:
    """Encodes a move (already in canonical frame) into an action index in
    [0, 4671]. Works for any geometrically valid chess move: normal moves,
    captures, castling (as a 2-square king move), en passant (as a diagonal
    pawn move), and all promotions."""
    from_sq, to_sq = move.from_square, move.to_square
    r0, f0 = divmod(from_sq, 8)
    r1, f1 = divmod(to_sq, 8)
    dr, df = r1 - r0, f1 - f0

    if move.promotion is not None and move.promotion != chess.QUEEN:
        piece_idx = UNDERPROMOTION_PIECES.index(move.promotion)
        dir_idx = UNDERPROMOTION_DIRS.index((dr, df))
        plane = NUM_QUEEN_PLANES + NUM_KNIGHT_PLANES + piece_idx * 3 + dir_idx
    elif (dr, df) in KNIGHT_DELTAS:
        plane = NUM_QUEEN_PLANES + KNIGHT_DELTAS.index((dr, df))
    else:
        dist = max(abs(dr), abs(df))
        if dist == 0:
            raise ValueError(f"Zero-length move cannot be encoded: {move}")
        unit = (dr // dist, df // dist)
        dir_idx = QUEEN_DIRECTIONS.index(unit)
        plane = dir_idx * 7 + (dist - 1)

    return from_sq * NUM_PLANES_PER_SQUARE + plane


def index_to_move(index: int, board: Optional[chess.Board] = None) -> Optional[chess.Move]:
    """Decodes an action index back into a chess.Move in canonical frame.
    Purely geometric decoding needs no board, EXCEPT for one ambiguous case:
    a queen-like plane landing a pawn on the back rank must promote, and the
    geometric encoding alone can't tell "this from-square holds a pawn"
    without the board — so pass `board` (the canonical board the index was
    produced against) to get promotion=QUEEN attached correctly in that
    case. Without `board`, such moves are returned with promotion=None,
    which will be rejected as illegal by python-chess if pushed — callers
    that need the move to be immediately legal (e.g. MCTS/self-play) must
    pass `board`.

    Returns None if the geometry walks off the board (e.g. a distance-5
    move from a square 2 rows from the edge) — this is expected for the
    large fraction of the 4672 indices that don't correspond to any move
    on any position; callers should mask against actual legal moves rather
    than trust index_to_move's output to be legal.
    """
    if not (0 <= index < ACTION_SPACE_SIZE):
        raise ValueError(f"index {index} out of range [0, {ACTION_SPACE_SIZE})")

    from_sq, plane = divmod(index, NUM_PLANES_PER_SQUARE)
    r0, f0 = divmod(from_sq, 8)

    if plane < NUM_QUEEN_PLANES:
        dir_idx, dist_minus_1 = divmod(plane, 7)
        dist = dist_minus_1 + 1
        dr, df = QUEEN_DIRECTIONS[dir_idx]
        r1, f1 = r0 + dr * dist, f0 + df * dist
        if not (0 <= r1 < 8 and 0 <= f1 < 8):
            return None
        to_sq = r1 * 8 + f1
        promotion = None
        if board is not None:
            piece = board.piece_at(from_sq)
            if piece is not None and piece.piece_type == chess.PAWN and r1 == 7 and r0 == 6:
                promotion = chess.QUEEN
        return chess.Move(from_sq, to_sq, promotion=promotion)

    elif plane < NUM_QUEEN_PLANES + NUM_KNIGHT_PLANES:
        knight_idx = plane - NUM_QUEEN_PLANES
        dr, df = KNIGHT_DELTAS[knight_idx]
        r1, f1 = r0 + dr, f0 + df
        if not (0 <= r1 < 8 and 0 <= f1 < 8):
            return None
        to_sq = r1 * 8 + f1
        return chess.Move(from_sq, to_sq)

    else:
        sub = plane - NUM_QUEEN_PLANES - NUM_KNIGHT_PLANES
        piece_idx, dir_idx = divmod(sub, 3)
        dr, df = UNDERPROMOTION_DIRS[dir_idx]
        r1, f1 = r0 + dr, f0 + df
        if not (0 <= r1 < 8 and 0 <= f1 < 8):
            return None
        to_sq = r1 * 8 + f1
        return chess.Move(from_sq, to_sq, promotion=UNDERPROMOTION_PIECES[piece_idx])


def legal_move_index_map(canon_board: chess.Board) -> dict:
    """Phase 7 optimization: returns ONLY the {action_index: move} mapping,
    without allocating the full (4672,) float32 mask.

    `legal_move_mask` builds a 4672-element zero array on every call. MCTS
    calls this once per node expansion and never uses the mask itself (it
    only needs the index->move dict, since children are created exclusively
    for legal moves — the mask would be redundant). Skipping the allocation
    removes ~18 KB of zeroing per expansion.

    This is a pure additive helper: `legal_move_mask` is unchanged and still
    used wherever the dense mask is genuinely wanted (e.g. Phase 3's
    self-play debug info and the Phase 1 tests). Both derive the same
    indices from the same `move_to_index`, so they cannot disagree — a
    Phase 7 test asserts equivalence on many positions."""
    if canon_board.turn != chess.WHITE:
        raise ValueError("legal_move_index_map expects a canonical board (turn == WHITE).")
    return {move_to_index(move): move for move in canon_board.legal_moves}


def legal_move_mask(canon_board: chess.Board) -> Tuple[np.ndarray, dict]:
    """Returns (mask, index_to_legal_move) for a CANONICAL board (turn must
    be WHITE). mask is a (4672,) float32 array with 1.0 at indices
    corresponding to legal moves, 0.0 elsewhere. index_to_legal_move maps
    each such index back to the actual chess.Move object (needed because
    index_to_move alone can't disambiguate promotion pieces from geometry
    when the move is, in fact, a legal non-queen promotion encoded on a
    queen-like plane — this only matters for queen promotions, and using
    the board's own legal_moves list sidesteps any ambiguity entirely)."""
    if canon_board.turn != chess.WHITE:
        raise ValueError("legal_move_mask expects a canonical board (turn == WHITE).")

    mask = np.zeros(ACTION_SPACE_SIZE, dtype=np.float32)
    index_to_legal_move = {}
    for move in canon_board.legal_moves:
        idx = move_to_index(move)
        mask[idx] = 1.0
        index_to_legal_move[idx] = move
    return mask, index_to_legal_move
