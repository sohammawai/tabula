"""
Phase 6 entry point: evaluate one checkpoint against another.

    python3 scripts/run_evaluation.py --candidate ckpt/checkpoint_0002.pt \
                                      --reference ckpt/checkpoint_0001.pt --games 40

Or compare the two latest generations in a checkpoint directory:

    python3 scripts/run_evaluation.py --checkpoint-dir checkpoints/rl --latest-vs-previous

No Stockfish, no external data: this plays our own checkpoints against
each other.
"""
import argparse
import glob
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import config
from engine import evaluate as E
from engine import model as M
from engine import rl_loop as RL


def two_latest(checkpoint_dir):
    paths = glob.glob(os.path.join(checkpoint_dir, "checkpoint_*.pt"))
    gens = []
    for p in paths:
        m = re.search(r"checkpoint_(\d+)\.pt$", os.path.basename(p))
        if m:
            gens.append((int(m.group(1)), p))
    if len(gens) < 2:
        raise SystemExit(f"Need at least 2 checkpoints in {checkpoint_dir}, found {len(gens)}")
    gens.sort()
    return gens[-1][1], gens[-2][1]


def main():
    p = argparse.ArgumentParser(description="Evaluate candidate vs reference checkpoint")
    p.add_argument("--candidate", type=str, default=None)
    p.add_argument("--reference", type=str, default=None)
    p.add_argument("--checkpoint-dir", type=str, default=None)
    p.add_argument("--latest-vs-previous", action="store_true",
                   help="evaluate the two highest generations in --checkpoint-dir")
    p.add_argument("--games", type=int, default=None)
    p.add_argument("--simulations", type=int, default=None)
    p.add_argument("--max-plies", type=int, default=None)
    p.add_argument("--seed", type=int, default=None)
    p.add_argument("--confidence", type=float, default=None)
    p.add_argument("--device", type=str, default=None, choices=["cpu", "cuda", "auto"])
    p.add_argument("--output", type=str, default=None, help="path for the JSON result")
    p.add_argument("--gate", action="store_true", help="enable the promotion gate")
    p.add_argument("--gate-threshold", type=float, default=None)
    p.add_argument("--quiet", action="store_true")
    args = p.parse_args()

    if args.latest_vs_previous:
        ckpt_dir = args.checkpoint_dir or config.RL_CHECKPOINT_DIR
        candidate, reference = two_latest(ckpt_dir)
    else:
        if not args.candidate or not args.reference:
            raise SystemExit("Provide --candidate and --reference, or --latest-vs-previous "
                             "with --checkpoint-dir")
        candidate, reference = args.candidate, args.reference

    device = M.resolve_device(args.device or config.DEVICE)
    print(f"candidate: {candidate}")
    print(f"reference: {reference}")
    print(f"device: {device}\n")

    result = E.evaluate_checkpoints(
        candidate, reference,
        num_games=args.games, num_simulations=args.simulations, max_plies=args.max_plies,
        seed=args.seed, device=device, confidence_level=args.confidence,
        gate_enabled=True if args.gate else None,
        gate_threshold=args.gate_threshold,
        verbose=not args.quiet,
    )

    print()
    print(E.format_result_summary(result))

    out = args.output or os.path.join(
        config.EVAL_RESULTS_DIR,
        f"eval_gen{result.candidate_generation}_vs_gen{result.reference_generation}.json")
    E.save_evaluation_result(result, out)
    print(f"\nJSON result: {out}")


if __name__ == "__main__":
    main()
