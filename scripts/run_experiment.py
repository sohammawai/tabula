"""
scripts/run_experiment.py — Phase 7 controlled hyperparameter comparison.

Runs a SMALL number of named configurations under otherwise identical
conditions and writes a machine-readable comparison. This is infrastructure
for controlled experiments later; it deliberately does NOT launch a grid
search, and it makes no strength claims -- a few short RL iterations tell
you about throughput and training stability, not about playing strength.
Strength must come from Phase 6 match evaluation.

    python3 scripts/run_experiment.py --preset-configs quick
    python3 scripts/run_experiment.py --configs my_configs.json --iterations 2

Config JSON format: a list of {"name": ..., <override keys>} objects, where
override keys are any of: simulations, learning_rate, batch_size,
training_steps, buffer_capacity, games, max_plies, network_preset.
"""
import argparse
import json
import os
import shutil
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import numpy as np
import torch

import config
from engine import model as M
from engine import rl_loop as RL

# A couple of tiny built-in comparisons so the mechanism is usable
# immediately. Kept deliberately small -- these are smoke-scale.
PRESET_CONFIGS = {
    "quick": [
        {"name": "sims8", "simulations": 8},
        {"name": "sims16", "simulations": 16},
    ],
    "lr": [
        {"name": "lr1e-3", "learning_rate": 1e-3},
        {"name": "lr3e-4", "learning_rate": 3e-4},
    ],
    "batch": [
        {"name": "batch16", "batch_size": 16},
        {"name": "batch32", "batch_size": 32},
    ],
    "network": [
        {"name": "small", "network_preset": "small"},
        {"name": "medium", "network_preset": "medium"},
    ],
}


def run_one(cfg, iterations, base, workdir, seed):
    name = cfg["name"]
    d = os.path.join(workdir, name)
    lr = cfg.get("learning_rate")
    # Learning rate is read from config by create_optimizer, so a per-run
    # override is applied by temporarily setting it. Restored in `finally`
    # so one experiment cannot leak settings into the next.
    old_lr = config.TRAIN_LEARNING_RATE
    old_lr2 = config.LEARNING_RATE
    try:
        if lr is not None:
            config.TRAIN_LEARNING_RATE = lr
            config.LEARNING_RATE = lr
        t0 = time.perf_counter()
        _net, metrics = RL.run_rl_training(
            num_iterations=iterations,
            checkpoint_dir=os.path.join(d, "ckpt"),
            buffer_path=os.path.join(d, "buf.npz"),
            device=M.resolve_device(config.DEVICE),
            seed=seed,
            network_preset=cfg.get("network_preset", base["network_preset"]),
            resume=False, verbose=False,
            num_games=cfg.get("games", base["games"]),
            num_simulations=cfg.get("simulations", base["simulations"]),
            max_plies=cfg.get("max_plies", base["max_plies"]),
            training_steps=cfg.get("training_steps", base["training_steps"]),
            batch_size=cfg.get("batch_size", base["batch_size"]),
            min_replay_size=cfg.get("min_replay_size", base["min_replay_size"]),
            buffer_capacity=cfg.get("buffer_capacity", base["buffer_capacity"]),
            discard_truncated_games=False,
        )
        elapsed = time.perf_counter() - t0
    finally:
        config.TRAIN_LEARNING_RATE = old_lr
        config.LEARNING_RATE = old_lr2

    last = metrics[-1]
    sp = last.selfplay
    return {
        "name": name,
        "overrides": {k: v for k, v in cfg.items() if k != "name"},
        "wall_seconds": elapsed,
        "iterations": iterations,
        "selfplay_seconds": sum(m.selfplay["selfplay_time_sec"] for m in metrics),
        "train_seconds": sum(m.train_time_sec for m in metrics),
        "games_per_hour": (sum(m.selfplay["num_games"] for m in metrics)
                           / max(sum(m.selfplay["selfplay_time_sec"] for m in metrics), 1e-9) * 3600),
        "avg_game_length": sp["avg_game_length"],
        "truncated_games_last_iter": sp["truncated_games"],
        "samples_generated_total": sum(m.selfplay["total_samples_generated"] for m in metrics),
        "final_buffer_size": last.buffer_size_after,
        "training_performed": last.training_performed,
        "final_total_loss": last.final_total_loss,
        "avg_total_loss": last.avg_total_loss,
        "avg_policy_loss": last.avg_policy_loss,
        "avg_value_loss": last.avg_value_loss,
    }


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--preset-configs", choices=sorted(PRESET_CONFIGS), default=None)
    p.add_argument("--configs", type=str, default=None, help="path to a JSON config list")
    p.add_argument("--iterations", type=int, default=1)
    p.add_argument("--seed", type=int, default=1234)
    p.add_argument("--games", type=int, default=3)
    p.add_argument("--simulations", type=int, default=8)
    p.add_argument("--max-plies", type=int, default=60)
    p.add_argument("--training-steps", type=int, default=10)
    p.add_argument("--batch-size", type=int, default=16)
    p.add_argument("--min-replay-size", type=int, default=8)
    p.add_argument("--buffer-capacity", type=int, default=2000)
    p.add_argument("--network-preset", type=str, default=None)
    p.add_argument("--output", type=str, default=None)
    p.add_argument("--keep-workdir", action="store_true")
    args = p.parse_args()

    if args.configs:
        with open(args.configs) as f:
            configs = json.load(f)
    elif args.preset_configs:
        configs = PRESET_CONFIGS[args.preset_configs]
    else:
        raise SystemExit("Provide --preset-configs or --configs")

    base = {
        "games": args.games, "simulations": args.simulations, "max_plies": args.max_plies,
        "training_steps": args.training_steps, "batch_size": args.batch_size,
        "min_replay_size": args.min_replay_size, "buffer_capacity": args.buffer_capacity,
        "network_preset": args.network_preset or config.NETWORK_PRESET,
    }

    workdir = tempfile.mkdtemp(prefix="rl_experiment_")
    print(f"base settings: {base}")
    print(f"configs: {[c['name'] for c in configs]}")
    print(f"iterations per config: {args.iterations}   seed: {args.seed}\n")

    rows = []
    try:
        for cfg in configs:
            print(f"[running] {cfg['name']} ...")
            row = run_one(cfg, args.iterations, base, workdir, args.seed)
            rows.append(row)
            print(f"  {row['wall_seconds']:.1f}s, {row['games_per_hour']:.0f} games/h, "
                  f"samples={row['samples_generated_total']}, "
                  f"loss={row['final_total_loss']}")
    finally:
        if not args.keep_workdir:
            shutil.rmtree(workdir, ignore_errors=True)

    print("\n" + "=" * 78)
    print(f"{'config':<12}{'wall_s':>9}{'games/h':>10}{'samples':>9}{'avg_loss':>11}{'final_loss':>12}")
    print("-" * 78)
    for r in rows:
        al = f"{r['avg_total_loss']:.4f}" if r["avg_total_loss"] is not None else "n/a"
        fl = f"{r['final_total_loss']:.4f}" if r["final_total_loss"] is not None else "n/a"
        print(f"{r['name']:<12}{r['wall_seconds']:>9.1f}{r['games_per_hour']:>10.0f}"
              f"{r['samples_generated_total']:>9}{al:>11}{fl:>12}")
    print("=" * 78)
    print("NOTE: these are THROUGHPUT and training-stability numbers from very short runs.")
    print("They say nothing about playing strength -- use scripts/run_evaluation.py for that.")

    report = {"base": base, "seed": args.seed, "iterations": args.iterations,
              "timestamp": time.time(), "results": rows}
    if args.output:
        os.makedirs(os.path.dirname(args.output) or ".", exist_ok=True)
        with open(args.output, "w") as f:
            json.dump(report, f, indent=2, default=str)
        print(f"\nwritten: {args.output}")


if __name__ == "__main__":
    main()
