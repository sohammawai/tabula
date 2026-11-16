"""
engine/lc0_export.py -- run Tabula's network inside Leela Chess Zero (lc0).

lc0 is a fast, heavily tuned C++ MCTS engine. Its ONNX backends can run any
network that speaks lc0's interface, so this module wraps Tabula's network in
a small adapter graph:

  input  /input/planes   (B, 112, 8, 8)  lc0 "classical" 112-plane encoding
  output /output/policy  (B, 1858)       logits in lc0's move order
  output /output/wdl     (B, 3)          win/draw/loss probabilities

Input adapter (all positions are already from the side to move's view in
both engines, ranks flipped when Black is to move):
  planes 0-11   = lc0 planes 0-11 (current position, ours P N B R Q K, theirs)
  planes 12-15  = castling: ours O-O, ours O-O-O, theirs O-O, theirs O-O-O
                  (lc0 planes 105, 104, 107, 106)
  plane  16     = en-passant square. lc0's classical format has no ep plane, so
                  it is rebuilt from the previous position (lc0 planes 13-24):
                  their pawn that left rank 7 and landed on rank 5 of a file.
  plane  17     = halfmove clock / 100, clipped to 1 (lc0 plane 109 = raw count)

Policy adapter: each of lc0's 1858 moves takes the logit of the same move in
Tabula's 4672-move AlphaZero layout. Two encodings differ and are resolved per
position inside the graph:
  * castling: lc0 writes O-O as e1h1 (king takes rook); Tabula as e1g1.
    If our king stands on e1, e1h1/e1a1 can only be castling.
  * promotions: lc0's plain a7a8 means a KNIGHT promotion when a pawn moves
    (a7a8q = queen). Tabula's plain a7a8 is the queen promotion. If our pawn
    stands on the from-square, the knight under-promotion logit is used.

usage:  python -m engine.lc0_export models/tabula.pt models/tabula_lc0.pb.gz [--fp16]
"""
import argparse
import gzip
import io
import os
import re
import struct

import chess
import numpy as np
import torch
import torch.nn as nn

from engine import fastboard as fb

LC0_MAGIC = 0x1C0
_HERE = os.path.dirname(os.path.abspath(__file__))
MOVES_FILE = os.path.join(_HERE, "lc0_moves.txt")


def lc0_moves():
    """lc0's 1858 policy moves (from lc0 src/neural/encoder.cc kMoveStrs)."""
    with open(MOVES_FILE) as f:
        moves = f.read().split()
    assert len(moves) == 1858, len(moves)
    return moves


def policy_tables():
    """(idx_a, idx_b, cond) for the 1858 lc0 moves:
    logit = idx_b if cond-feature is set else idx_a. cond indexes a flattened
    (12*64 + 1) feature vector of the current position; 768 = always 0."""
    sq = chess.parse_square
    idx_a, idx_b, cond = [], [], []
    for m in lc0_moves():
        f, t = sq(m[:2]), sq(m[2:4])
        if len(m) == 5:
            p = {"q": chess.QUEEN, "r": chess.ROOK, "b": chess.BISHOP}[m[4]]
            a = fb.move_index(chess.Move(f, t, p), False)
            idx_a.append(a); idx_b.append(a); cond.append(768)
            continue
        a = fb.move_index(chess.Move(f, t), False)
        b, c = a, 768
        if f == chess.E1 and t in (chess.H1, chess.A1):
            b = fb.move_index(chess.Move(f, chess.G1 if t == chess.H1 else chess.C1), False)
            c = 5 * 64 + chess.E1                      # our king on e1
        elif chess.square_rank(f) == 6 and chess.square_rank(t) == 7 and \
                abs(chess.square_file(f) - chess.square_file(t)) <= 1:
            b = fb.move_index(chess.Move(f, t, chess.KNIGHT), False)
            c = 0 * 64 + f                             # our pawn on the from-square
        idx_a.append(a); idx_b.append(b); cond.append(c)
    return (np.array(idx_a, np.int64), np.array(idx_b, np.int64), np.array(cond, np.int64))


class Lc0Adapter(nn.Module):
    def __init__(self, net):
        super().__init__()
        self.net = net.eval()
        a, b, c = policy_tables()
        self.register_buffer("idx_a", torch.from_numpy(a))
        self.register_buffer("idx_b", torch.from_numpy(b))
        self.register_buffer("cond", torch.from_numpy(c))

    def forward(self, planes):
        cur = planes[:, 0:12]
        ones = torch.ones_like(planes[:, 0:1])
        castle = planes[:, 104:108, 0:1, 0:1] * ones           # (B,4,8,8) full planes
        castle = torch.cat([castle[:, 1:2], castle[:, 0:1], castle[:, 3:4], castle[:, 2:3]], dim=1)
        their_now, their_prev = planes[:, 6], planes[:, 19]   # (B,8,8)
        left = their_prev[:, 6, :] * (1 - their_now[:, 6, :])
        landed = their_now[:, 4, :] * (1 - their_prev[:, 4, :])
        ep_row = (left * landed).unsqueeze(1)                  # (B,1,8)
        z = torch.zeros_like(their_now[:, 0:1, :])
        ep = torch.cat([z, z, z, z, z, ep_row, z, z], dim=1).unsqueeze(1)
        rule50 = torch.clamp(planes[:, 109:110, 0:1, 0:1] / 100.0, max=1.0) * ones
        x = torch.cat([cur, castle, ep, rule50], dim=1)
        logits, raw = self.net.forward_full(x)
        feats = torch.cat([cur.flatten(1), torch.zeros_like(logits[:, 0:1])], dim=1)
        use_b = feats.index_select(1, self.cond) > 0.5
        pol = torch.where(use_b, logits.index_select(1, self.idx_b), logits.index_select(1, self.idx_a))
        wdl = torch.softmax(raw, dim=1)
        return pol, wdl


def export_adapter_onnx(net, path, opset=17):
    model = Lc0Adapter(net).eval()
    x = torch.zeros(2, 112, 8, 8)
    kw = dict(input_names=["/input/planes"], output_names=["/output/policy", "/output/wdl"],
              dynamic_axes={"/input/planes": {0: "batch"}, "/output/policy": {0: "batch"}, "/output/wdl": {0: "batch"}},
              opset_version=opset)
    try:
        torch.onnx.export(model, x, path, dynamo=False, **kw)
    except TypeError:
        torch.onnx.export(model, x, path, **kw)
    return path


# ------------------------------------------------------------------ minimal protobuf writer
def _varint(n):
    out = bytearray()
    while True:
        b = n & 0x7F
        n >>= 7
        out.append(b | (0x80 if n else 0))
        if not n:
            return bytes(out)


def _field(num, wire, payload):
    key = _varint((num << 3) | wire)
    if wire == 0:
        return key + _varint(payload)
    if wire == 2:
        return key + _varint(len(payload)) + payload
    if wire == 5:
        return key + struct.pack("<I", payload)
    raise ValueError(wire)


def net_proto(onnx_bytes: bytes, fp16: bool = False) -> bytes:
    """pblczero.Net with an OnnxModel (lc0 proto/net.proto)."""
    version = _field(1, 0, 0) + _field(2, 0, 30) + _field(3, 0, 0)       # min lc0 0.30.0
    netfmt = (_field(1, 0, 1)        # input  INPUT_CLASSICAL_112_PLANE
              + _field(2, 0, 2)      # output OUTPUT_WDL
              + _field(3, 0, 5)      # network NETWORK_ONNX
              + _field(4, 0, 1)      # policy POLICY_CLASSICAL
              + _field(5, 0, 2))     # value VALUE_WDL
    fmt = _field(1, 0, 0) + _field(2, 2, netfmt)                          # weights_encoding, network_format
    onnx = (_field(1, 2, onnx_bytes) + _field(2, 0, 10 if fp16 else 1)
            + _field(3, 2, b"/input/planes") + _field(5, 2, b"/output/wdl") + _field(6, 2, b"/output/policy"))
    return (_field(1, 5, LC0_MAGIC) + _field(2, 2, b"Tabula network")
            + _field(3, 2, version) + _field(4, 2, fmt) + _field(11, 2, onnx))


def to_fp16(onnx_path):
    import onnx
    from onnxconverter_common import float16
    m = onnx.load(onnx_path)
    m = float16.convert_float_to_float16(m, keep_io_types=False)
    onnx.save(m, onnx_path)


def export_lc0(model_path: str, out_path: str, fp16: bool = False) -> str:
    from engine import model as M
    net = M.load_network(model_path, "cpu")
    tmp = out_path + ".onnx.tmp"
    export_adapter_onnx(net, tmp)
    if fp16:
        to_fp16(tmp)
    data = open(tmp, "rb").read()
    os.remove(tmp)
    with gzip.open(out_path, "wb") as f:
        f.write(net_proto(data, fp16))
    return out_path


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("model"); ap.add_argument("out")
    ap.add_argument("--fp16", action="store_true")
    a = ap.parse_args()
    print(export_lc0(a.model, a.out, a.fp16))
