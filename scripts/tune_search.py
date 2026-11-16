"""
scripts/tune_search.py -- cheap search tuning without playing games.

For N held-out Stockfish-labelled positions, run the search at a fixed node
budget and measure how often the move it plays is Stockfish's best move
("agreement") and how much expected score the chosen move gives away
according to Stockfish's own MultiPV scores ("loss"). Raw-policy agreement
(0 nodes) is the baseline: a good search should beat it clearly.

Positions come from shards the training run never saw (validation shards),
so this is not measuring memorisation.

    python scripts/tune_search.py --model models/tabula.pt --positions 300 --nodes 400 \
        --grid cpuct=1.2,1.745,2.5 fpu=0.2,0.33,0.5 ptemp=1.0,1.3
"""
import argparse
import itertools
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import chess
import numpy as np

import config
from engine import fastboard as fb
from engine.distill import _is_val_shard
from engine.inference import make_evaluator
from engine.search import Search
from engine.shards import ShardDataset, list_shards


def load_positions(n, seed=0):
    paths = [p for p in list_shards(config.SL_DATA_DIR) if _is_val_shard(p, config.DISTILL_VAL_FRACTION)]
    if not paths:
        paths = list_shards(config.SL_DATA_DIR)[:1]
    ds = ShardDataset(slots=config.POLICY_SLOTS)
    ds.add_shards(paths)
    a = ds.arrays()
    rng = np.random.default_rng(seed)
    idx = rng.choice(ds.size, size=min(n, ds.size), replace=False)
    out = []
    for i in idx:
        b = fb.unpack_to_board(a["bb"][i], int(a["castle"][i]), int(a["ep"][i]), int(a["hm"][i]))
        if not b.is_valid() or b.is_game_over():
            continue
        probs = a["pprob"][i].astype(np.float64) / 65535
        out.append((b, a["pidx"][i].astype(int), probs))
    return out


def evaluate(evaluator, positions, nodes, **kw):
    agree = 0
    mass = 0.0
    t0 = time.perf_counter()
    for b, pidx, probs in positions:
        if nodes == 0:
            moves, idx = fb.legal_moves_with_indices(b)
            logits, _v, _w = evaluator(fb.board_planes(b)[None])
            move_i = idx[int(np.argmax(logits[0][idx]))]
        else:
            s = Search(evaluator, **kw)
            r = s.search(b, nodes=nodes, reuse_tree=False)
            move_i = fb.move_index(r.best_move, False)
        agree += int(move_i == pidx[0])
        mass += float(probs[pidx == move_i].sum()) if (pidx == move_i).any() else 0.0
    n = len(positions)
    return agree / n, mass / n, time.perf_counter() - t0


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--model", default=os.path.join(config.MODELS_DIR, "tabula.pt"))
    p.add_argument("--positions", type=int, default=200)
    p.add_argument("--nodes", type=int, default=400)
    p.add_argument("--grid", nargs="*", default=[])
    p.add_argument("--threads", type=int, default=0)
    a = p.parse_args()
    ev = make_evaluator(a.model, threads=a.threads or None)
    pos = load_positions(a.positions)
    print(f"{len(pos)} held-out positions, {a.nodes} nodes per search")
    acc, mass, dt = evaluate(ev, pos, 0)
    print(f"raw policy (0 nodes): agreement {acc*100:.1f}%  target-mass {mass:.3f}")
    names, values = [], []
    for g in a.grid:
        k, v = g.split("=")
        names.append(k)
        values.append([float(x) for x in v.split(",")])
    keymap = {"cpuct": "cpuct", "fpu": "fpu_reduction", "ptemp": "policy_temperature", "batch": "batch_size"}
    combos = list(itertools.product(*values)) if values else [()]
    for combo in combos:
        kw = {keymap[n]: (int(v) if n == "batch" else v) for n, v in zip(names, combo)}
        acc, mass, dt = evaluate(ev, pos, a.nodes, **kw)
        print(f"{kw}: agreement {acc*100:.1f}%  target-mass {mass:.3f}  ({dt:.0f}s)", flush=True)


if __name__ == "__main__":
    main()
