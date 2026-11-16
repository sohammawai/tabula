"""Checks the lc0 adapter against Tabula's own network on varied positions
(castling, en passant, promotions, Black to move, long halfmove clocks).

The lc0 side is a Python port of lc0's classical 112-plane encoder
(src/neural/encoder.cc, INPUT_CLASSICAL_112_PLANE) and of its move indexing
(castling = king takes rook, plain promotion = knight)."""
import os, random, sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import chess
import numpy as np
import torch

from engine import fastboard as fb
from engine.lc0_export import Lc0Adapter, lc0_moves

LC0_INDEX = {m: i for i, m in enumerate(lc0_moves())}
ORDER = [chess.PAWN, chess.KNIGHT, chess.BISHOP, chess.ROOK, chess.QUEEN, chess.KING]


def lc0_planes(board: chess.Board) -> np.ndarray:
    us = board.turn
    flip = us == chess.BLACK
    out = np.zeros((112, 64), np.float32)
    b = board.copy()
    filled = False
    for h in range(8):
        for i, pt in enumerate(ORDER):
            for c, off in ((us, 0), (not us, 6)):
                for s in b.pieces(pt, c):
                    out[h * 13 + off + i, s ^ 56 if flip else s] = 1
        if filled and b.ep_square is not None:
            # lc0 undoes the double push of a FEN's en-passant pawn in filled history
            ep = b.ep_square ^ 56 if flip else b.ep_square        # our frame: rank 6 (index 5)
            f = chess.square_file(ep)
            out[h * 13 + 6, chess.square(f, 4)] = 0
            out[h * 13 + 6, chess.square(f, 6)] = 1
        if not filled and b.is_repetition(2):
            out[h * 13 + 12] = 1
        if b.move_stack:
            b.pop()
        elif b.board_fen() == chess.STARTING_BOARD_FEN:
            break                       # FillEmptyHistory::FEN_ONLY: start position -> zeros
        else:
            filled = True               # repeat the root position
    them = not us
    out[104] = board.has_queenside_castling_rights(us)
    out[105] = board.has_kingside_castling_rights(us)
    out[106] = board.has_queenside_castling_rights(them)
    out[107] = board.has_kingside_castling_rights(them)
    out[108] = 1.0 if flip else 0.0
    out[109] = board.halfmove_clock
    out[111] = 1
    return out.reshape(112, 8, 8)


def lc0_index(board: chess.Board, m: chess.Move) -> int:
    f, t = m.from_square, m.to_square
    if board.is_castling(m):
        t = chess.square(7 if chess.square_file(t) > chess.square_file(f) else 0, chess.square_rank(f))
    if board.turn == chess.BLACK:
        f, t = f ^ 56, t ^ 56
    s = chess.square_name(f) + chess.square_name(t)
    if m.promotion and m.promotion != chess.KNIGHT:
        s += chess.piece_symbol(m.promotion)
    return LC0_INDEX[s]


def positions(n=400, seed=1):
    rng = random.Random(seed)
    out = []
    fens = [None, "r3k2r/pPpp1ppp/8/3Pp3/8/8/PPP2PpP/R3K2R w KQkq e6 0 12",
            "r3k2r/1P4P1/8/8/8/8/1p4p1/R3K2R b KQkq - 47 60", "4k3/8/8/2pP4/8/8/8/4K3 w - c6 0 1"]
    while len(out) < n:
        b = chess.Board(rng.choice(fens) or chess.STARTING_FEN)
        for _ in range(rng.randint(0, 80)):
            ms = list(b.legal_moves)
            if not ms:
                break
            # prefer pushes/castles/promotions sometimes to hit the special cases
            special = [m for m in ms if b.is_castling(m) or m.promotion or
                       (b.piece_type_at(m.from_square) == chess.PAWN and abs(m.to_square - m.from_square) == 16)]
            b.push(rng.choice(special) if special and rng.random() < 0.4 else rng.choice(ms))
            if not b.is_game_over() and rng.random() < 0.15:
                out.append(b.copy())
        if not b.is_game_over():
            out.append(b.copy())
    return out[:n]


def main(model_path):
    from engine import model as M
    net = M.load_network(model_path, "cpu")
    ad = Lc0Adapter(net).eval()
    boards = positions()
    X = torch.from_numpy(np.stack([lc0_planes(b) for b in boards]))
    Y = torch.from_numpy(np.stack([fb.board_planes(b) for b in boards]))
    with torch.no_grad():
        pol, wdl = ad(X)
        ref_pol, ref_raw = net.forward_full(Y)
        ref_wdl = torch.softmax(ref_raw, 1)
    worst, specials = 0.0, {"castle": 0, "ep": 0, "promo": 0, "black": 0}
    for k, b in enumerate(boards):
        mirrored = b.turn == chess.BLACK
        specials["black"] += mirrored
        specials["ep"] += b.has_legal_en_passant()
        for m in b.legal_moves:
            specials["castle"] += b.is_castling(m)
            specials["promo"] += bool(m.promotion)
            a = float(pol[k, lc0_index(b, m)])
            r = float(ref_pol[k, fb.move_index(m, mirrored)])
            worst = max(worst, abs(a - r))
    dw = float((wdl - ref_wdl).abs().max())
    print(f"{len(boards)} positions; max policy diff {worst:.2e}; max wdl diff {dw:.2e}; special moves seen {specials}")
    assert worst < 1e-3 and dw < 1e-4
    print("OK")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "models/tabula.pt")
