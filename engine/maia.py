"""
engine/maia.py -- Maia: what a human of a given rating would play.

Maia (McIlroy-Young, Sen, Kleinberg, Anderson: "Aligning Superhuman AI with Human Behavior: Chess
as a Model System", KDD 2020; github.com/CSSLab/maia-chess, GPL-3.0) is a set of nine small lc0
networks, each trained on millions of Lichess games between players of one rating band: maia-1100
on 1100-1199 players, ..., maia-1900 on 1900-1999. Its policy head is not "the best move": it is
the probability that a player of that rating plays each move, and its top move matches the move
the human actually played about half the time.

This module reads those networks directly (lc0's protobuf weights, no lc0 needed) and runs them in
numpy: a 6-block, 64-filter residual network with squeeze-excitation on lc0's classical 112-plane
input. One position takes a few milliseconds on the processor.

    from engine import maia
    maia.available()                       -> the ratings whose networks are installed
    maia.policy(board, 1500)               -> {move: probability} over the legal moves

The weights live in models/maia/maia-<rating>.pb.gz (scripts/get_maia.py downloads them).
"""
import gzip
import os
import struct
import threading

import chess
import numpy as np

_HERE = os.path.dirname(os.path.abspath(__file__))
DIR = os.environ.get("TABULA_MAIA_DIR") or os.path.join(os.path.dirname(_HERE), "models", "maia")
RATINGS = (1100, 1200, 1300, 1400, 1500, 1600, 1700, 1800, 1900)
URL = "https://raw.githubusercontent.com/CSSLab/maia-chess/master/maia_weights/maia-{}.pb.gz"


# ---------------------------------------------------------------------------------------- protobuf
def _fields(buf):
    """Minimal protobuf wire-format reader: yields (field number, wire type, value)."""
    i, n = 0, len(buf)
    while i < n:
        key, i = _varint(buf, i)
        f, wt = key >> 3, key & 7
        if wt == 0:
            v, i = _varint(buf, i)
        elif wt == 1:
            v = buf[i:i + 8]; i += 8
        elif wt == 2:
            ln, i = _varint(buf, i)
            v = buf[i:i + ln]; i += ln
        elif wt == 5:
            v = buf[i:i + 4]; i += 4
        else:
            raise ValueError(f"unsupported wire type {wt}")
        yield f, wt, v


def _varint(buf, i):
    r = s = 0
    while True:
        b = buf[i]; i += 1
        r |= (b & 0x7F) << s
        if b < 0x80:
            return r, i
        s += 7


def _msg(buf):
    """field -> list of raw values."""
    d = {}
    for f, _, v in _fields(buf):
        d.setdefault(f, []).append(v)
    return d


def _layer(buf):
    """Weights.Layer -> float32 array (LINEAR16, FLOAT16 or BFLOAT16)."""
    d = _msg(buf)
    lo = struct.unpack("<f", d[1][0])[0] if 1 in d else 0.0
    hi = struct.unpack("<f", d[2][0])[0] if 2 in d else 0.0
    raw = bytes(d.get(3, [b""])[0])
    enc = d.get(4, [1])[0]
    u = np.frombuffer(raw, dtype="<u2")
    if enc == 2:
        return u.view(np.float16).astype(np.float32)
    if enc == 3:
        return (u.astype(np.uint32) << 16).view(np.float32)
    return (lo + u.astype(np.float32) * ((hi - lo) / 65535.0)).astype(np.float32)


def _conv_block(buf, eps=1e-5):
    """ConvBlock -> (weights [out, in*k*k], bias [out]) with batch norm folded in."""
    d = _msg(buf)
    get = lambda k: _layer(d[k][0]) if k in d else None
    w, b, mean, var, gamma, beta = (get(k) for k in (1, 2, 3, 4, 5, 6))
    out = len(mean) if mean is not None else len(b)
    w = w.reshape(out, -1)
    b = np.zeros(out, np.float32) if b is None or not len(b) else b
    if mean is not None and len(mean):
        gamma = np.ones(out, np.float32) if gamma is None or not len(gamma) else gamma
        beta = np.zeros(out, np.float32) if beta is None or not len(beta) else beta
        s = gamma / np.sqrt(var + eps)            # lc0 stores the variance in bn_stddivs
        w = w * s[:, None]
        b = (b - mean) * s + beta
    return w.astype(np.float32), b.astype(np.float32)


class Net:
    """One Maia network (lc0 classical SE residual tower, classical policy head)."""

    def __init__(self, path):
        with open(path, "rb") as f:
            data = f.read()
        if data[:2] == b"\x1f\x8b":
            data = gzip.decompress(data)
        net = _msg(data)
        fmt = _msg(net[4][0]) if 4 in net else {}
        nf = _msg(fmt[2][0]) if 2 in fmt else {}
        self.conv_policy = nf.get(4, [1])[0] == 2
        if nf.get(1, [1])[0] != 1 or nf.get(4, [1])[0] not in (0, 1, 2):
            raise ValueError(f"{os.path.basename(path)}: not a classical-input residual network")
        w = _msg(net[10][0])
        self.inp = _conv_block(w[1][0])
        self.res = []
        for r in w.get(2, []):
            rd = _msg(r)
            se = None
            if 3 in rd:
                sd = _msg(rd[3][0])
                se = tuple(_layer(sd[k][0]) for k in (1, 2, 3, 4))
            self.res.append((_conv_block(rd[1][0]), _conv_block(rd[2][0]), se))
        self.C = len(self.inp[1])
        if self.conv_policy:                         # Maia: 3x3 conv (BN, relu), then 3x3 conv to 80 planes
            self.pol1 = _conv_block(w[11][0])
            self.pol = _conv_block(w[3][0])
        else:                                        # classical: 1x1 conv, then a dense layer
            self.pol = _conv_block(w[3][0])
            pw, pb = _layer(w[4][0]), _layer(w[5][0])
            self.ip = (pw.reshape(len(pb), -1), pb)

    @staticmethod
    def _conv3(x, wb):
        """3x3 same-padding convolution of x [B, C, 8, 8] -> [B, O, 8, 8] (im2col, then one matmul for
        the whole batch: positions side by side, so a batch costs little more than one position)."""
        w, b = wb
        B, C = x.shape[0], x.shape[1]
        p = np.zeros((B, C, 10, 10), np.float32)
        p[:, :, 1:9, 1:9] = x
        cols = np.empty((C, 3, 3, B, 8, 8), np.float32)
        for dy in range(3):
            for dx in range(3):
                cols[:, dy, dx] = p[:, :, dy:dy + 8, dx:dx + 8].transpose(1, 0, 2, 3)
        out = w @ cols.reshape(C * 9, B * 64) + b[:, None]          # [O, B*64]
        return out.reshape(-1, B, 8, 8).transpose(1, 0, 2, 3)

    def logits_batch(self, planes):
        """planes [B, 112, 8, 8] -> [B, 1858] policy logits in lc0's move order."""
        x = np.maximum(self._conv3(planes, self.inp), 0)
        B = x.shape[0]
        for c1, c2, se in self.res:
            y = np.maximum(self._conv3(x, c1), 0)
            y = self._conv3(y, c2)
            if se is not None:
                w1, b1, w2, b2 = se
                C = y.shape[1]
                pooled = y.reshape(B, C, 64).mean(axis=2)                       # [B, C]
                h = np.maximum(pooled @ w1.reshape(len(b1), C).T + b1, 0)
                z = h @ w2.reshape(len(b2), len(b1)).T + b2                      # [B, 2C]
                g = 1.0 / (1.0 + np.exp(-z[:, :C]))
                y = g[:, :, None, None] * y + z[:, C:2 * C][:, :, None, None]
            x = np.maximum(y + x, 0)
        if self.conv_policy:
            y = np.maximum(self._conv3(x, self.pol1), 0)
            y = self._conv3(y, self.pol).reshape(B, -1)[:, :73 * 64]
            out = np.full((B, 1858), -1e9, np.float32)
            m = _conv_map()
            ok = m >= 0
            out[:, m[ok]] = y[:, ok]
            return out
        w, b = self.pol                              # 1x1 conv
        p = np.maximum(np.einsum("oc,bcs->bos", w, x.reshape(B, x.shape[1], 64)) + b[None, :, None], 0)
        iw, ib = self.ip
        return p.reshape(B, -1) @ iw.T + ib

    def logits(self, planes):
        """planes [112, 8, 8] -> 1858 policy logits in lc0's move order."""
        return self.logits_batch(planes[None])[0]


# ---------------------------------------------------------------------------------------- input
def _bits(bb):
    return np.unpackbits(np.array([bb], dtype="<u8").view(np.uint8), bitorder="little").astype(np.float32).reshape(8, 8)


def planes(board):
    """lc0's classical 112-plane input for the side to move: 8 positions of history x 13 planes
    (our P N B R Q K, theirs, repetition), castling, side to move, rule-50 count, zeros, ones.
    Everything is seen from the side to move (ranks flipped when Black is to move)."""
    out = np.zeros((112, 8, 8), np.float32)
    black = board.turn == chess.BLACK
    b = board.copy()
    hist = []
    for _ in range(8):
        hist.append((b.copy(stack=False), b.is_repetition(2)))
        if not b.move_stack:
            break
        b.pop()
    root = b
    # a game set up from a FEN has no earlier positions: lc0 repeats the first one (FillEmptyHistory=fen_only),
    # with a pawn that has just made a double step (the en-passant square) put back where it came from
    if len(hist) < 8 and root.board_fen() != chess.STARTING_BOARD_FEN:
        fill = root.copy(stack=False)
        ep = fill.ep_square
        if ep is not None:
            up = 8 if fill.turn == chess.WHITE else -8          # the pawn stands one rank beyond the square
            to, frm = ep - up, ep + up
            pc = fill.piece_at(to)
            if pc and pc.piece_type == chess.PAWN and pc.color != fill.turn and 0 <= frm < 64:
                fill.remove_piece_at(to)
                fill.set_piece_at(frm, pc)
        while len(hist) < 8:
            hist.append((fill, False))
    for i, (pos, rep) in enumerate(hist):
        v = pos.mirror() if black else pos
        base = 13 * i
        for j, pt in enumerate((chess.PAWN, chess.KNIGHT, chess.BISHOP, chess.ROOK, chess.QUEEN, chess.KING)):
            out[base + j] = _bits(int(v.pieces_mask(pt, chess.WHITE)))
            out[base + 6 + j] = _bits(int(v.pieces_mask(pt, chess.BLACK)))
        if rep:
            out[base + 12] = 1
    us, them = board.turn, not board.turn
    out[104] = float(board.has_queenside_castling_rights(us))
    out[105] = float(board.has_kingside_castling_rights(us))
    out[106] = float(board.has_queenside_castling_rights(them))
    out[107] = float(board.has_kingside_castling_rights(them))
    out[108] = float(black)
    out[109] = float(board.halfmove_clock)
    out[111] = 1
    return out


_MOVES = None
_CONV = None


def _conv_map():
    """lc0's table from the 73x8x8 convolutional policy planes to its 1858 moves (-1: no move)."""
    global _CONV
    if _CONV is None:
        with open(os.path.join(_HERE, "lc0_convpolicy.txt")) as f:
            _CONV = np.array([int(x) for x in f.read().split("\n", 1)[1].split()], np.int64)
    return _CONV


def _move_index():
    global _MOVES
    if _MOVES is None:
        with open(os.path.join(_HERE, "lc0_moves.txt")) as f:
            _MOVES = {m: i for i, m in enumerate(f.read().split())}
    return _MOVES


def lc0_name(board, mv):
    """A legal move -> lc0's policy name for it (side to move's view; castling as king-takes-rook;
    a plain promotion name means a knight)."""
    f, t = mv.from_square, mv.to_square
    if board.is_castling(mv):
        t = chess.square(7 if chess.square_file(t) > chess.square_file(f) else 0, chess.square_rank(f))
    if board.turn == chess.BLACK:
        f, t = chess.square_mirror(f), chess.square_mirror(t)
    s = chess.square_name(f) + chess.square_name(t)
    if mv.promotion and mv.promotion != chess.KNIGHT:
        s += chess.piece_symbol(mv.promotion)
    return s


# ---------------------------------------------------------------------------------------- api
_nets, _lock = {}, threading.Lock()


def path_for(rating):
    return os.path.join(DIR, f"maia-{rating}.pb.gz")


def available():
    return [r for r in RATINGS if os.path.exists(path_for(r))]


def net(rating):
    with _lock:
        if rating not in _nets:
            _nets[rating] = Net(path_for(rating))
        return _nets[rating]


def policy(board, rating, x=None):
    """{move: probability} over the legal moves for a player of this Maia rating."""
    legal = list(board.legal_moves)
    if not legal:
        return {}
    x = planes(board) if x is None else x
    lg = net(rating).logits(x)
    idx = _move_index()
    z = np.array([lg[idx[lc0_name(board, m)]] for m in legal], np.float64)
    z = np.exp(z - z.max())
    z /= z.sum()
    return dict(zip(legal, z.tolist()))


def policies(board, ratings=None):
    """{rating: {move: probability}} for every installed network (one shared input encoding)."""
    return policies_batch([board], ratings)[0]


def _softmax_legal(board, lg):
    legal = list(board.legal_moves)
    if not legal:
        return {}
    idx = _move_index()
    z = np.array([lg[idx[lc0_name(board, m)]] for m in legal], np.float64)
    z = np.exp(z - z.max())
    z /= z.sum()
    return dict(zip(legal, z.tolist()))


def policies_batch(boards, ratings=None):
    """[{rating: {move: probability}}] for several positions at once: each network runs once over the
    whole batch, which is several times quicker than one position after another."""
    ratings = ratings or available()
    if not boards:
        return []
    x = np.stack([planes(b) for b in boards]).astype(np.float32)
    out = [dict() for _ in boards]
    for r in ratings:
        lg = net(r).logits_batch(x)
        for i, b in enumerate(boards):
            out[i][r] = _softmax_legal(b, lg[i])
    return out


def mix(pols: dict, rating: float, evals: dict = None, best_win: float = None) -> dict:
    """Odds for any rating from the nine bands (the same model as the analysis panel's slider,
    static/features/rated.js): between two bands, their log-odds interpolated; below 1100 the 1100
    odds spread wider; above 1900 the 1900 odds lean on Stockfish's verdict (evals: move -> expected
    score for the mover, best_win: the best move's), more the higher the rating.
    pols: {band: {move: p}} for the same position. Returns {move: q}, summing to 1."""
    import math
    rs = sorted(pols)
    if not rs:
        return {}
    lo, hi = rs[0], rs[-1]
    moves = list(pols[lo])
    L = lambda r, m: math.log(max(pols[r].get(m, 0.0), 1e-7))
    if rating <= lo:
        t = 1 + (lo - rating) / 800
        base = {m: L(lo, m) / t for m in moves}
    elif rating >= hi:
        base = {m: L(hi, m) for m in moves}
    else:
        a = max(r for r in rs if r <= rating)
        b = min(r for r in rs if r > rating)
        t = (rating - a) / (b - a)
        base = {m: (1 - t) * L(a, m) + t * L(b, m) for m in moves}
    lam = (rating - hi) / 500 if rating > hi and evals and best_win is not None else 0.0
    if lam:
        for m in moves:
            base[m] -= lam * (max(0.0, best_win - evals[m]) if m in evals else 15.0) / 3
    mx = max(base.values())
    e = {m: math.exp(v - mx) for m, v in base.items()}
    tot = sum(e.values())
    return {m: v / tot for m, v in e.items()}
