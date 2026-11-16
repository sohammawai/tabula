"""
engine/shards.py -- the compact on-disk training-data format shared by the
Stockfish warm-start data and the fast self-play data, plus an in-memory
dataset that samples training batches from many shards.

One shard = one .npz file with these arrays (N positions):
    bb        (N, 12) uint64   canonical piece bitboards   (see engine/fastboard.py)
    castle    (N,)    uint8
    ep        (N,)    uint8    64 = no en-passant square
    hm        (N,)    uint8    halfmove clock (clipped)
    pidx      (N, K)  uint16   sparse policy: action indices
    pprob     (N, K)  uint16   sparse policy: probability * 65535 (0 = unused slot)
    wdl       (N, 3)  uint16   value target, per-mille win/draw/loss for the side to move
    cp        (N,)    int16    teacher eval in centipawns (Stockfish data; 0 for self-play)
    ply       (N,)    uint16   ply of the position in its game
About 120 bytes per position, versus 23 KB in the legacy dense replay buffer
(whose 4672-float policy rows dominated its size). 10 million positions fit
in ~1.2 GB of RAM.

Writes are atomic (temp file + os.replace) so a crash never leaves a
half-written shard that the trainer would choke on.
"""
import glob
import os
import time
from typing import Dict, List, Optional, Tuple

import numpy as np

from engine import fastboard as fb

SHARD_GLOB = "*.npz"


class ShardWriter:
    def __init__(self, out_dir: str, prefix: str, shard_size: int, slots: int):
        os.makedirs(out_dir, exist_ok=True)
        self.out_dir, self.prefix = out_dir, prefix
        self.shard_size, self.slots = shard_size, slots
        self.count = 0
        self.shards_written = 0
        self._reset()

    def _reset(self):
        self.bb, self.castle, self.ep, self.hm = [], [], [], []
        self.pidx, self.pprob, self.wdl, self.cp, self.ply = [], [], [], [], []

    def __len__(self):
        return len(self.castle)

    def add(self, board_parts, policy: List[Tuple[int, float]], wdl: Tuple[float, float, float],
            cp: int = 0, ply: int = 0) -> None:
        bbs, castle, ep, hm = board_parts
        idx = np.zeros(self.slots, dtype=np.uint16)
        pr = np.zeros(self.slots, dtype=np.float64)
        pol = sorted(policy, key=lambda t: -t[1])[: self.slots]
        total = sum(p for _, p in pol)
        if total <= 0:
            raise ValueError("policy target has no mass")
        for j, (a, p) in enumerate(pol):
            idx[j] = a
            pr[j] = p / total
        q = np.round(pr * 65535).astype(np.int64)
        # make the quantized row sum exactly 65535 so decoding is exact
        if q.sum() != 65535:
            q[0] += 65535 - q.sum()
        w, d, l = wdl
        s = w + d + l
        wq = np.array([w, d, l], dtype=np.float64) / s * 1000.0
        wq = np.round(wq).astype(np.int64)
        wq[1] += 1000 - wq.sum()
        self.bb.append(bbs)
        self.castle.append(castle)
        self.ep.append(ep)
        self.hm.append(hm)
        self.pidx.append(idx)
        self.pprob.append(q.astype(np.uint16))
        self.wdl.append(wq.astype(np.uint16))
        self.cp.append(int(max(-32000, min(32000, cp))))
        self.ply.append(min(int(ply), 65535))
        if len(self) >= self.shard_size:
            self.flush()

    def flush(self) -> Optional[str]:
        n = len(self)
        if n == 0:
            return None
        name = f"{self.prefix}_{self.shards_written:05d}_{int(time.time())}.npz"
        path = os.path.join(self.out_dir, name)
        tmp = path + ".tmp"
        arrays = dict(
            bb=np.array(self.bb, dtype=np.uint64),
            castle=np.array(self.castle, dtype=np.uint8),
            ep=np.array(self.ep, dtype=np.uint8),
            hm=np.array(self.hm, dtype=np.uint8),
            pidx=np.stack(self.pidx).astype(np.uint16),
            pprob=np.stack(self.pprob).astype(np.uint16),
            wdl=np.stack(self.wdl).astype(np.uint16),
            cp=np.array(self.cp, dtype=np.int16),
            ply=np.array(self.ply, dtype=np.uint16),
        )
        with open(tmp, "wb") as f:
            np.savez(f, **arrays)
        os.replace(tmp, path)
        self.count += n
        self.shards_written += 1
        self._reset()
        return path


def list_shards(data_dir: str) -> List[str]:
    if not os.path.isdir(data_dir):
        return []
    return sorted(p for p in glob.glob(os.path.join(data_dir, "**", SHARD_GLOB), recursive=True)
                  if not p.endswith(".tmp"))


def count_positions(data_dir: str) -> int:
    total = 0
    for p in list_shards(data_dir):
        try:
            with np.load(p) as z:
                total += int(z["castle"].shape[0])
        except Exception:
            pass
    return total


def load_shard(path: str) -> Dict[str, np.ndarray]:
    with np.load(path) as z:
        return {k: z[k] for k in z.files}


class ShardDataset:
    """All positions from a list of shards, concatenated in RAM, with batch
    decoding to network-ready tensors. Shards can be appended while training
    is running (the trainer rescans the data directory periodically)."""

    KEYS = ("bb", "castle", "ep", "hm", "pidx", "pprob", "wdl", "cp", "ply")

    def __init__(self, slots: int = 8):
        self.slots = slots
        self.paths: List[str] = []
        self._parts: Dict[str, List[np.ndarray]] = {k: [] for k in self.KEYS}
        self._arrays: Optional[Dict[str, np.ndarray]] = None
        self.size = 0

    def add_shards(self, paths: List[str], max_positions: Optional[int] = None) -> int:
        added = 0
        for p in paths:
            if p in self.paths:
                continue
            try:
                d = load_shard(p)
            except Exception as e:  # a shard being written right now, or corrupt
                print(f"[data] skipping unreadable shard {os.path.basename(p)}: {e}")
                continue
            k = d["pidx"].shape[1]
            if k < self.slots:   # pad narrower shards
                pad = self.slots - k
                d["pidx"] = np.pad(d["pidx"], ((0, 0), (0, pad)))
                d["pprob"] = np.pad(d["pprob"], ((0, 0), (0, pad)))
            elif k > self.slots:  # keep the top slots (rows are sorted by probability)
                d["pidx"] = d["pidx"][:, : self.slots]
                d["pprob"] = d["pprob"][:, : self.slots]
            for key in self.KEYS:
                self._parts[key].append(d[key])
            self.paths.append(p)
            n = d["castle"].shape[0]
            added += n
            self.size += n
            if max_positions and self.size >= max_positions:
                break
        if added:
            self._arrays = None
        return added

    def _consolidate(self):
        if self._arrays is None:
            # Copy shard by shard into preallocated arrays, releasing each piece
            # as soon as it is copied: peak memory stays ~1x the dataset (tens
            # of millions of positions fit in a laptop's RAM), not 2x.
            arrays = {}
            for k in self.KEYS:
                parts = self._parts[k]
                if not parts:
                    arrays[k] = np.zeros((0,))
                    continue
                if len(parts) == 1:
                    arrays[k] = parts[0]
                    continue
                n = sum(len(x) for x in parts)
                out = np.empty((n,) + parts[0].shape[1:], dtype=parts[0].dtype)
                o = 0
                parts.reverse()
                while parts:
                    x = parts.pop()
                    out[o:o + len(x)] = x
                    o += len(x)
                    del x
                arrays[k] = out
                self._parts[k] = [out]
            self._arrays = arrays
        return self._arrays

    def arrays(self) -> Dict[str, np.ndarray]:
        return self._consolidate()

    def batch(self, idx: np.ndarray, augment_rng: Optional[np.random.Generator] = None):
        """-> planes (B,18,8,8) f32, pidx (B,K) int64, pprob (B,K) f32, wdl (B,3) f32.
        With `augment_rng`, positions without castling rights are mirrored
        a<->h at random (planes and policy indices together)."""
        a = self._consolidate()
        castle = a["castle"][idx]
        planes = fb.decode_packed(a["bb"][idx], castle, a["ep"][idx], a["hm"][idx])
        pidx = a["pidx"][idx].astype(np.int64)
        pprob = a["pprob"][idx].astype(np.float32) / 65535.0
        wdl = a["wdl"][idx].astype(np.float32) / 1000.0
        if augment_rng is not None:
            flip = (castle == 0) & (augment_rng.random(len(idx)) < 0.5)
            if flip.any():
                planes[flip] = fb.mirror_files_planes(planes[flip])
                pidx[flip] = fb.MIRROR_LUT[pidx[flip]]
        return planes, pidx, pprob, wdl
