"""
scripts/benchmark.py — Phase 7 profiling and benchmarking.

Measures self-play, training, replay-buffer, inference and memory
performance, and writes a machine-readable JSON report.

    python3 scripts/benchmark.py --quick
    python3 scripts/benchmark.py --section selfplay --section training
    python3 scripts/benchmark.py --all --output benchmarks/report.json

IMPORTANT: numbers are only meaningful for the machine they were measured
on. Run this on YOUR hardware; do not carry figures over from another
machine. The report records CPU count, torch thread count and device so a
stale report is identifiable.
"""
import argparse
import json
import os
import platform
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import chess
import numpy as np
import torch

import config
from engine import board_encoding as be
from engine import model as M
from engine import train as T
from engine.batched_selfplay import play_batched_self_play_games, run_batched_searches
from engine.mcts import MCTS
from engine.replay_buffer import ReplayBuffer
from engine.self_play import play_self_play_game


def environment_info() -> dict:
    info = {
        "platform": platform.platform(),
        "python": platform.python_version(),
        "torch": torch.__version__,
        "cpu_count": os.cpu_count(),
        "torch_threads": torch.get_num_threads(),
        "cuda_available": torch.cuda.is_available(),
        "device": str(M.resolve_device(config.DEVICE)),
    }
    if torch.cuda.is_available():
        info["cuda_device_name"] = torch.cuda.get_device_name(0)
    try:
        import resource
        info["peak_rss_mib_so_far"] = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024
    except Exception:
        pass
    return info


def peak_rss_mib():
    try:
        import resource
        return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024
    except Exception:
        return None


def bench_inference(net, device, batch_sizes, iters=20) -> dict:
    """Inference throughput vs batch size -- the measurement that decides
    whether batching is worth its complexity."""
    canon, _ = be.canonical_board(chess.Board())
    t = be.encode_board(canon)
    out = {}
    for bs in batch_sizes:
        x = torch.from_numpy(t).unsqueeze(0).repeat(bs, 1, 1, 1).to(device)
        with torch.inference_mode():
            net(x)  # warmup
            t0 = time.perf_counter()
            for _ in range(iters):
                net(x)
            el = time.perf_counter() - t0
        per_pos_ms = el / (iters * bs) * 1000
        out[str(bs)] = {
            "ms_per_batch": el / iters * 1000,
            "ms_per_position": per_pos_ms,
            "positions_per_sec": 1000 / per_pos_ms,
        }
    return out


def bench_mcts(net, device, sims_list, searches=6) -> dict:
    """MCTS search speed and the NN / search-overhead split."""
    out = {}
    board = chess.Board()
    for sims in sims_list:
        mcts = MCTS(net, device)
        mcts.run(board, 5)  # warmup
        mcts.reset_stats()
        t0 = time.perf_counter()
        for _ in range(searches):
            mcts.run(board, sims)
        el = time.perf_counter() - t0
        out[str(sims)] = {
            "ms_per_search": el / searches * 1000,
            "simulations_per_sec": searches * sims / el,
            "nn_eval_sec": mcts.total_eval_time,
            "nn_eval_fraction": mcts.total_eval_time / el if el else 0.0,
            "search_overhead_fraction": (el - mcts.total_eval_time) / el if el else 0.0,
            "nn_eval_calls": mcts.num_evals,
            "ms_per_nn_eval": mcts.total_eval_time / mcts.num_evals * 1000 if mcts.num_evals else 0.0,
        }
    return out


def bench_selfplay(net, device, sims, max_plies, num_games, batch_sizes) -> dict:
    """Sequential vs batched self-play throughput on identical settings."""
    sched = [(6, 1.0), (float("inf"), 0.0)]
    out = {}

    rng = np.random.default_rng(5)
    t0 = time.perf_counter()
    plies = 0
    for _ in range(num_games):
        _s, r, _st = play_self_play_game(net, device, num_simulations=sims,
                                         temperature_schedule=sched, max_plies=max_plies,
                                         rng=rng, discard_truncated_games=False)
        plies += r.num_plies
    el = time.perf_counter() - t0
    seq_ms_per_move = el / plies * 1000 if plies else 0.0
    out["sequential"] = {
        "games": num_games, "plies": plies, "seconds": el,
        "games_per_hour": num_games / el * 3600, "ms_per_move": seq_ms_per_move,
        "sec_per_game": el / num_games,
    }

    out["batched"] = {}
    for bs in batch_sizes:
        rng = np.random.default_rng(5)
        t0 = time.perf_counter()
        _s, rs, _st = play_batched_self_play_games(net, device, bs, rng, num_simulations=sims,
                                                   temperature_schedule=sched,
                                                   max_plies=max_plies,
                                                   discard_truncated_games=False)
        el = time.perf_counter() - t0
        tp = sum(r.num_plies for r in rs)
        ms_per_move = el / tp * 1000 if tp else 0.0
        out["batched"][str(bs)] = {
            "games": bs, "plies": tp, "seconds": el,
            "games_per_hour": bs / el * 3600, "ms_per_move": ms_per_move,
            "speedup_per_move_vs_sequential": seq_ms_per_move / ms_per_move if ms_per_move else 0.0,
        }
    return out


def bench_training(net, device, batch_sizes, steps=20) -> dict:
    """Training throughput: batches/sec, samples/sec, step time."""
    out = {}
    rng = np.random.default_rng(0)
    for bs in batch_sizes:
        buf = ReplayBuffer(capacity=max(bs * 2, 64))
        for _ in range(max(bs * 2, 64)):
            state = rng.standard_normal((config.NUM_INPUT_PLANES, 8, 8)).astype(np.float32)
            policy = np.zeros(config.ACTION_SPACE_SIZE, dtype=np.float32)
            idx = rng.choice(config.ACTION_SPACE_SIZE, size=8, replace=False)
            raw = rng.random(8).astype(np.float32) + 1e-3
            policy[idx] = raw / raw.sum()
            buf.add(state, policy, float(rng.choice([-1.0, 0.0, 1.0])))

        opt = T.create_optimizer(net)
        s, p, v = buf.sample(bs, rng)
        T.train_step(net, opt, s, p, v, device)  # warmup

        t_sample = t_step = 0.0
        t0 = time.perf_counter()
        for _ in range(steps):
            ts = time.perf_counter()
            s, p, v = buf.sample(bs, rng)
            t_sample += time.perf_counter() - ts
            ts = time.perf_counter()
            T.train_step(net, opt, s, p, v, device)
            t_step += time.perf_counter() - ts
        el = time.perf_counter() - t0
        out[str(bs)] = {
            "steps": steps,
            "seconds": el,
            "batches_per_sec": steps / el,
            "samples_per_sec": steps * bs / el,
            "ms_per_step": t_step / steps * 1000,
            "ms_per_buffer_sample": t_sample / steps * 1000,
            "buffer_sampling_fraction": t_sample / el if el else 0.0,
        }
    return out


def bench_replay_buffer(capacity=2000, batch_size=64) -> dict:
    """Insertion, sampling, save and load performance plus memory."""
    rng = np.random.default_rng(0)
    states, policies, values = [], [], []
    for _ in range(capacity):
        state = rng.standard_normal((config.NUM_INPUT_PLANES, 8, 8)).astype(np.float32)
        policy = np.zeros(config.ACTION_SPACE_SIZE, dtype=np.float32)
        idx = rng.choice(config.ACTION_SPACE_SIZE, size=8, replace=False)
        raw = rng.random(8).astype(np.float32) + 1e-3
        policy[idx] = raw / raw.sum()
        states.append(state); policies.append(policy)
        values.append(float(rng.choice([-1.0, 0.0, 1.0])))

    buf = ReplayBuffer(capacity=capacity)
    t0 = time.perf_counter()
    for s, p, v in zip(states, policies, values):
        buf.add(s, p, v)
    t_insert = time.perf_counter() - t0

    t0 = time.perf_counter()
    n_samples = 100
    for _ in range(n_samples):
        buf.sample(batch_size, rng)
    t_sample = time.perf_counter() - t0

    path = "/tmp/_bench_buffer.npz"
    t0 = time.perf_counter(); buf.save(path, generation=0); t_save = time.perf_counter() - t0
    t0 = time.perf_counter(); ReplayBuffer.load(path); t_load = time.perf_counter() - t0
    size_mb = os.path.getsize(path) / 1024 ** 2
    os.remove(path)

    mem = (buf._states.nbytes + buf._policies.nbytes + buf._values.nbytes)
    return {
        "capacity": capacity,
        "insert_us_per_sample": t_insert / capacity * 1e6,
        "inserts_per_sec": capacity / t_insert,
        "ms_per_sample_batch": t_sample / n_samples * 1000,
        "sample_batches_per_sec": n_samples / t_sample,
        "batch_size": batch_size,
        "save_sec": t_save,
        "load_sec": t_load,
        "file_size_mib": size_mb,
        "in_memory_mib": mem / 1024 ** 2,
        "bytes_per_sample": mem // capacity,
    }


def bench_presets(device, sims=20) -> dict:
    """Compares the small and medium presets: parameters, memory, inference
    and training speed. Deliberately does NOT claim the larger network is
    stronger -- only whether it is affordable on this hardware."""
    out = {}
    for preset in config.NETWORK_PRESETS:
        net = M.build_network(preset).to(device)
        net.eval()
        params = M.count_parameters(net)
        param_bytes = sum(p.numel() * p.element_size() for p in net.parameters())
        inf = bench_inference(net, device, [1, 8], iters=10)
        mcts_stats = bench_mcts(net, device, [sims], searches=3)
        train_stats = bench_training(net, device, [16], steps=8)
        out[preset] = {
            "filters": config.NETWORK_PRESETS[preset]["filters"],
            "blocks": config.NETWORK_PRESETS[preset]["blocks"],
            "parameters": params,
            "model_memory_mib": param_bytes / 1024 ** 2,
            "ms_per_position_batch1": inf["1"]["ms_per_position"],
            "ms_per_position_batch8": inf["8"]["ms_per_position"],
            "mcts_simulations_per_sec": mcts_stats[str(sims)]["simulations_per_sec"],
            "training_ms_per_step_batch16": train_stats["16"]["ms_per_step"],
        }
    # Relative cost, so the affordability question is answerable directly.
    if "small" in out and "medium" in out:
        s, m = out["small"], out["medium"]
        out["medium_vs_small"] = {
            "parameter_ratio": m["parameters"] / s["parameters"],
            "inference_slowdown_batch8": m["ms_per_position_batch8"] / s["ms_per_position_batch8"],
            "mcts_slowdown": s["mcts_simulations_per_sec"] / m["mcts_simulations_per_sec"],
            "training_slowdown": m["training_ms_per_step_batch16"] / s["training_ms_per_step_batch16"],
        }
    return out


def bench_parallel_selfplay(sims, max_plies, games_per_worker, worker_counts) -> dict:
    """Multiprocessing self-play scaling.

    NOTE: this measures PROCESS-level parallelism. On a machine with few
    cores it will show little or no gain (and may be slower, due to process
    startup and CPU oversubscription with torch's own threads). That is a
    legitimate result to record, not a reason to force multiprocessing on.
    """
    import multiprocessing as mp
    out = {}
    for w in worker_counts:
        t0 = time.perf_counter()
        try:
            ctx = mp.get_context("spawn")
            with ctx.Pool(processes=w) as pool:
                args = [(i, sims, max_plies, games_per_worker) for i in range(w)]
                res = pool.map(_worker_selfplay, args)
            el = time.perf_counter() - t0
            total_games = sum(r[0] for r in res)
            total_plies = sum(r[1] for r in res)
            out[str(w)] = {
                "workers": w, "games": total_games, "plies": total_plies,
                "seconds": el, "games_per_hour": total_games / el * 3600,
                "ms_per_move": el / total_plies * 1000 if total_plies else 0.0,
            }
        except Exception as e:
            out[str(w)] = {"workers": w, "error": f"{type(e).__name__}: {e}"}
    return out


def _worker_selfplay(args):
    """Top-level so it is picklable by the spawn start method."""
    worker_id, sims, max_plies, num_games = args
    import numpy as _np
    import torch as _torch
    sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    from engine import model as _M
    from engine.self_play import play_self_play_game as _play
    _torch.set_num_threads(1)  # avoid oversubscription: each worker single-threaded
    _torch.manual_seed(worker_id)
    net = _M.build_network(config.NETWORK_PRESET)
    net.eval()
    dev = _torch.device("cpu")
    rng = _np.random.default_rng(worker_id)
    plies = 0
    sched = [(6, 1.0), (float("inf"), 0.0)]
    for _ in range(num_games):
        _s, r, _st = _play(net, dev, num_simulations=sims, temperature_schedule=sched,
                           max_plies=max_plies, rng=rng, discard_truncated_games=False)
        plies += r.num_plies
    return (num_games, plies)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--section", action="append", default=None,
                   choices=["inference", "mcts", "selfplay", "training", "replay",
                            "presets", "parallel"])
    p.add_argument("--all", action="store_true")
    p.add_argument("--quick", action="store_true", help="smaller workloads, faster")
    p.add_argument("--preset", type=str, default=None)
    p.add_argument("--output", type=str, default=None)
    p.add_argument("--parallel-workers", type=int, nargs="*", default=[1, 2])
    args = p.parse_args()

    sections = args.section or (["inference", "mcts", "selfplay", "training", "replay",
                                 "presets"] if (args.all or not args.section) else [])
    if args.all and "parallel" not in sections:
        sections.append("parallel")

    device = M.resolve_device(config.DEVICE)
    net = M.build_network(args.preset or config.NETWORK_PRESET).to(device)
    net.eval()

    quick = args.quick
    report = {"environment": environment_info(),
              "network_preset": args.preset or config.NETWORK_PRESET,
              "timestamp": time.time(), "sections": {}}

    print(f"device={device}  cpu_count={os.cpu_count()}  torch_threads={torch.get_num_threads()}")
    print(f"preset={report['network_preset']}  params={M.count_parameters(net):,}\n")

    if "inference" in sections:
        print("[inference] ...")
        report["sections"]["inference"] = bench_inference(
            net, device, [1, 2, 4, 8, 16] if quick else [1, 2, 4, 8, 16, 32, 64])
    if "mcts" in sections:
        print("[mcts] ...")
        report["sections"]["mcts"] = bench_mcts(net, device, [20] if quick else [20, 40, 80],
                                                searches=4 if quick else 6)
    if "selfplay" in sections:
        print("[selfplay] ...")
        report["sections"]["selfplay"] = bench_selfplay(
            net, device, sims=15 if quick else 20, max_plies=30 if quick else 40,
            num_games=4 if quick else 6, batch_sizes=[2, 4] if quick else [2, 4, 8])
    if "training" in sections:
        print("[training] ...")
        report["sections"]["training"] = bench_training(
            net, device, [16, 32] if quick else [16, 32, 64], steps=10 if quick else 20)
    if "replay" in sections:
        print("[replay] ...")
        report["sections"]["replay_buffer"] = bench_replay_buffer(
            capacity=500 if quick else 2000)
    if "presets" in sections:
        print("[presets] ...")
        report["sections"]["network_presets"] = bench_presets(device, sims=15 if quick else 20)
    if "parallel" in sections:
        print("[parallel] ...")
        report["sections"]["parallel_selfplay"] = bench_parallel_selfplay(
            sims=15, max_plies=30, games_per_worker=2, worker_counts=args.parallel_workers)

    report["peak_rss_mib"] = peak_rss_mib()

    print("\n" + "=" * 70)
    print(json.dumps(report, indent=2, default=str))

    out = args.output
    if out:
        os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
        with open(out, "w") as f:
            json.dump(report, f, indent=2, default=str)
        print(f"\nwritten: {out}")


if __name__ == "__main__":
    main()
