"""
tests/test_rl_fast.py -- one tiny generation of the fast RL loop end to end
(self-play -> shards -> candidate training -> gating), in a temp folder.

    python tests/test_rl_fast.py
"""
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import json

import numpy as np

from engine import model as M
from engine.rl_fast import RLConfig, run_rl
from engine.shards import ShardDataset, list_shards

FAILS = []


def check(name, cond, detail=""):
    print(f"[{'PASS' if cond else 'FAIL'}] {name}" + (f" -- {detail}" if detail else ""))
    if not cond:
        FAILS.append(name)


def main():
    print("=" * 70)
    print("FAST RL LOOP (tiny end-to-end run)")
    print("=" * 70)
    with tempfile.TemporaryDirectory() as d:
        init = os.path.join(d, "init.pt")
        net = M.build_network("se6x64")
        M.save_checkpoint(net, init)
        # short king+queen / king+rook endgames: games end naturally (mate,
        # stalemate or the 50-move rule) even with an untrained network
        fens = ["8/8/8/4k3/8/8/4K3/4Q3 w - - 0 1", "8/8/3k4/8/8/2K5/8/7R b - - 0 1",
                "4k3/8/8/8/8/8/3QK3/8 w - - 0 1"]
        cfg = RLConfig(hours=1.0, generations=1, games_per_gen=4, parallel_games=4, sims=24,
                       leaves_per_game=4, max_plies=220, train_steps=12, batch_size=32, gate_games=2,
                       start_fens=fens,
                       gate_sims=16, sl_share=0.0, models_root=os.path.join(d, "models"),
                       data_root=os.path.join(d, "rl"), init_model=init, threads=2, no_resign_fraction=1.0)
        run_rl(cfg, log_fn=lambda *a: None)
        st = json.load(open(os.path.join(d, "models", "state.json")))
        h = st["history"][0]
        sp = h["selfplay"]
        check("1. one generation ran: self-play + training + gate", st["generation"] == 1,
              f"selfplay={sp}, gate={h['gate']}")
        check("2. game accounting: every game is a win, draw or truncation",
              sp["games"] == 4 and sp["white"] + sp["black"] + sp["draws"] + sp["truncated"] == 4)
        shards = list_shards(os.path.join(d, "rl"))
        ds = ShardDataset(slots=16)
        ds.add_shards(shards)
        n_expected = sp["positions"]
        check("3. positions written == positions from non-truncated games", ds.size == n_expected,
              f"{ds.size} vs {n_expected}")
        if ds.size:
            planes, pidx, pprob, wdl = ds.batch(np.arange(ds.size))
            check("4. visit-count policy rows sum to 1, value targets are one-hot WDL",
                  np.allclose(pprob.sum(1), 1, atol=1e-3) and np.all(wdl.max(1) > 0.99))
        check("5. gate produced a decision and the best model file exists",
              isinstance(h["promoted"], bool) and os.path.exists(os.path.join(d, "models", "best.pt")))
    print("=" * 70)
    print("ALL PASSED" if not FAILS else f"{len(FAILS)} FAILED")
    return 0 if not FAILS else 1


if __name__ == "__main__":
    sys.exit(main())
