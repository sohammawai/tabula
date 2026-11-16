"""
Phase 5 entry point: run the end-to-end pure-RL training loop.

    python3 scripts/run_rl_training.py --iterations 5

Resumes from the latest checkpoint automatically. All defaults come from
config.py; flags below override them for a single run without editing config.

This is PURE self-play RL: no Stockfish, no human games, no opening books.
"""
import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import torch

import config
from engine import model as M
from engine import rl_loop as RL
from engine.metrics_logger import MetricsLogger


def main():
    p = argparse.ArgumentParser(description="Pure self-play RL chess training")
    p.add_argument("--iterations", type=int, default=1)
    p.add_argument("--games", type=int, default=None, help="self-play games per iteration")
    p.add_argument("--simulations", type=int, default=None, help="MCTS simulations per move")
    p.add_argument("--max-plies", type=int, default=None)
    p.add_argument("--training-steps", type=int, default=None)
    p.add_argument("--batch-size", type=int, default=None)
    p.add_argument("--min-replay-size", type=int, default=None)
    p.add_argument("--buffer-capacity", type=int, default=None)
    p.add_argument("--preset", type=str, default=None, choices=list(config.NETWORK_PRESETS))
    p.add_argument("--seed", type=int, default=None)
    p.add_argument("--checkpoint-dir", type=str, default=None)
    p.add_argument("--buffer-path", type=str, default=None)
    p.add_argument("--no-resume", action="store_true", help="start fresh instead of resuming")
    p.add_argument("--device", type=str, default=None, choices=["cpu", "cuda", "auto"])
    args = p.parse_args()

    device = M.resolve_device(args.device or config.DEVICE)
    capacity = args.buffer_capacity if args.buffer_capacity is not None else config.REPLAY_BUFFER_CAPACITY
    mem = RL.estimate_buffer_memory_bytes(capacity)

    print(f"device: {device}")
    print(f"replay buffer: capacity {capacity} -> {mem['total_gib']:.2f} GiB preallocated "
          f"({mem['kib_per_sample']:.1f} KiB/sample)")
    print(f"network preset: {args.preset or config.NETWORK_PRESET}")
    print()

    RL.run_rl_training(
        num_iterations=args.iterations,
        checkpoint_dir=args.checkpoint_dir,
        buffer_path=args.buffer_path,
        device=device,
        seed=args.seed,
        network_preset=args.preset,
        resume=not args.no_resume,
        num_games=args.games,
        num_simulations=args.simulations,
        max_plies=args.max_plies,
        training_steps=args.training_steps,
        batch_size=args.batch_size,
        min_replay_size=args.min_replay_size,
        buffer_capacity=args.buffer_capacity,
        metrics_log=MetricsLogger(),
        verbose=True,
    )


if __name__ == "__main__":
    main()
