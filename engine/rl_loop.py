"""
engine/rl_loop.py — Phase 5: the end-to-end reinforcement-learning loop that
connects the components built in Phases 1-4 into an iterative AlphaZero-style
training system.

    N_g  --self-play-->  (state, pi, z) samples  -->  replay buffer
                                                            |
                                                          train
                                                            |
                                                            v
                                                          N_g+1  --> repeat

==============================================================================
PURE RL
==============================================================================
This module composes ONLY: engine/model.py, engine/mcts.py,
engine/self_play.py, engine/replay_buffer.py, engine/train.py. It contains no
Stockfish integration, no PGN/opening-book loading, and no external
evaluation of any kind. Every training target originates from our own
self-play (MCTS visit counts for policy, real game outcomes for value).
An automated AST-based import check in scripts/test_phase5.py enforces this
as the file evolves.

==============================================================================
THE NETWORK-IDENTITY INVARIANT (the bug this phase most needs to avoid)
==============================================================================
There is exactly ONE `net` object for the whole run. `run_iteration` does
self-play with it, trains THAT SAME object in place (PyTorch optimizers
mutate parameters in place), and returns it. The next iteration therefore
necessarily plays with the updated weights — there is no code path that could
re-run self-play with a stale copy, because no copy is ever made.

This is the correct-by-construction version of the requirement "do not
accidentally generate all self-play games using the original network for
every iteration." It is additionally verified empirically in
scripts/test_phase5.py, which snapshots parameters before/after each
iteration and asserts they differ.

==============================================================================
CHECKPOINT GENERATIONS AND CRASH SAFETY
==============================================================================
Checkpoints are `checkpoint_XXXX.pt` (zero-padded generation), written
ATOMICALLY: each is written to a `.tmp` path first, then `os.replace()`d into
its final name. os.replace is atomic on POSIX and Windows, so an interruption
mid-write leaves the previous known-good checkpoint fully intact rather than a
half-written file that would fail to load. The replay buffer is persisted the
same way. `find_latest_checkpoint` scans the directory and returns the highest
generation found, so an interrupted run resumes from where it stopped instead
of silently restarting from generation 0.
"""
import glob
import os
import re
import time
from dataclasses import asdict, dataclass, field
from typing import Dict, List, Optional, Tuple

import chess
import numpy as np
import torch

import config
from engine import model as M
from engine import train as T
from engine.replay_buffer import ReplayBuffer
from engine.self_play import play_self_play_game

CHECKPOINT_RE = re.compile(r"checkpoint_(\d+)\.pt$")


@dataclass
class SelfPlayMetrics:
    """Per-iteration self-play statistics. Truncated games are tracked
    SEPARATELY from draws throughout -- a truncated game is not a draw, its
    outcome is simply unknown (see engine/self_play.py), and collapsing the
    two would hide exactly the thing we'd want to notice."""
    num_games: int = 0
    avg_game_length: float = 0.0
    min_game_length: int = 0
    max_game_length: int = 0
    white_wins: int = 0
    black_wins: int = 0
    draws: int = 0                  # NATURAL draws only (stalemate, repetition, etc.)
    truncated_games: int = 0        # hit MAX_PLIES; outcome unknown, NOT counted as draws
    total_samples_generated: int = 0
    samples_discarded_truncation: int = 0
    selfplay_time_sec: float = 0.0
    avg_time_per_game_sec: float = 0.0
    avg_time_per_move_sec: float = 0.0
    avg_nn_eval_time_sec: float = 0.0
    total_nn_evals: int = 0


@dataclass
class IterationMetrics:
    generation: int = 0
    selfplay: Optional[dict] = None
    training_performed: bool = False
    training_skipped_reason: Optional[str] = None
    training_steps: int = 0
    train_time_sec: float = 0.0
    avg_total_loss: Optional[float] = None
    avg_policy_loss: Optional[float] = None
    avg_value_loss: Optional[float] = None
    final_total_loss: Optional[float] = None
    learning_rate: Optional[float] = None
    avg_grad_norm: Optional[float] = None
    buffer_size_before: int = 0
    buffer_size_after: int = 0
    buffer_capacity: int = 0
    samples_added: int = 0
    samples_evicted_capacity: int = 0
    iteration_time_sec: float = 0.0
    truncation_warning: Optional[str] = None
    # --- Phase 7: replay-buffer freshness instrumentation ---------------
    # Observational only -- these do NOT change sampling. They exist so the
    # effect of buffer capacity can be reasoned about from logs instead of
    # guessed at (Phase 7 section 9: "do not blindly maximize the replay
    # buffer").
    buffer_fill_fraction: Optional[float] = None      # how full the buffer is
    fraction_new_this_iteration: Optional[float] = None  # share of buffer added this iteration
    expected_fresh_sample_fraction: Optional[float] = None  # P(a sampled item is from this iteration)
    buffer_turnover_iterations: Optional[float] = None  # iterations to fully replace the buffer


def estimate_buffer_memory_bytes(capacity: int,
                                  state_shape: Tuple[int, ...] = None,
                                  action_space: int = None) -> Dict[str, float]:
    """Memory the buffer will PREALLOCATE for a given capacity (it allocates
    the whole thing up front, so this is immediate, not gradual)."""
    state_shape = state_shape or (config.NUM_INPUT_PLANES, 8, 8)
    action_space = action_space or config.ACTION_SPACE_SIZE
    state_bytes = int(np.prod(state_shape)) * 4
    policy_bytes = action_space * 4
    value_bytes = 4
    per_sample = state_bytes + policy_bytes + value_bytes
    total = per_sample * capacity
    return {
        "state_bytes_per_sample": state_bytes,
        "policy_bytes_per_sample": policy_bytes,
        "value_bytes_per_sample": value_bytes,
        "bytes_per_sample": per_sample,
        "kib_per_sample": per_sample / 1024,
        "capacity": capacity,
        "total_bytes": total,
        "total_gib": total / 1024 ** 3,
    }


# ---------------------------------------------------------------------------
# Atomic persistence helpers
# ---------------------------------------------------------------------------


def build_resolved_config(
    *,
    generation: int,
    network_preset: str,
    seed: int,
    device: str,
    num_simulations: int,
    num_games: int,
    max_plies: int,
    training_steps: int,
    batch_size: int,
    min_replay_size: int,
    buffer_capacity: int,
    learning_rate: float,
    weight_decay: float,
    optimizer_name: str,
    temperature_schedule,
    discard_truncated_games: bool,
    checkpoint_interval: int,
) -> dict:
    """Builds THE single resolved-configuration dict for a run.

    "Resolved" is the key word: every value here is the ACTUAL value in
    effect, after CLI/function-argument overrides have been applied on top of
    config.py defaults. Storing config-constant *names* (or re-reading
    config.py at load time) would misrepresent any run that overrode a
    default, so this dict records concrete values only. One dict is built per
    run and reused for the run itself and for every checkpoint's metadata, so
    the checkpoint cannot drift from what actually executed.

    The temperature schedule is normalized to a list of [threshold, temp]
    pairs with `inf` rendered as a string, since JSON/torch.save round-trips
    of float('inf') inside tuples are awkward to compare reliably.
    """
    schedule = [["inf" if t == float("inf") else t, temp] for t, temp in temperature_schedule]
    return {
        "generation": generation,
        "network_preset": network_preset,
        "seed": seed,
        "device": str(device),
        "mcts_simulations": num_simulations,
        "selfplay_games_per_iteration": num_games,
        "max_plies": max_plies,
        "training_steps_per_iteration": training_steps,
        "batch_size": batch_size,
        "min_replay_size": min_replay_size,
        "replay_buffer_capacity": buffer_capacity,
        "learning_rate": learning_rate,
        "weight_decay": weight_decay,
        "optimizer": optimizer_name,
        "temperature_schedule": schedule,
        "discard_truncated_games": discard_truncated_games,
        "checkpoint_interval": checkpoint_interval,
    }


def checkpoint_path(checkpoint_dir: str, generation: int) -> str:
    return os.path.join(checkpoint_dir, f"checkpoint_{generation:04d}.pt")


def find_latest_checkpoint(checkpoint_dir: str) -> Optional[Tuple[int, str]]:
    """Returns (generation, path) for the highest-numbered checkpoint, or
    None if the directory has none. Ignores any leftover .tmp files from an
    interrupted write -- those are by definition incomplete and must never
    be picked up as if they were valid."""
    if not os.path.isdir(checkpoint_dir):
        return None
    best = None
    for path in glob.glob(os.path.join(checkpoint_dir, "checkpoint_*.pt")):
        m = CHECKPOINT_RE.search(os.path.basename(path))
        if not m:
            continue
        gen = int(m.group(1))
        if best is None or gen > best[0]:
            best = (gen, path)
    return best


def save_generation_checkpoint(
    checkpoint_dir: str,
    generation: int,
    net: torch.nn.Module,
    optimizer: torch.optim.Optimizer,
    step: int,
    resolved_config: dict,
    numpy_rng: Optional[np.random.Generator] = None,
    buffer: Optional[ReplayBuffer] = None,
) -> str:
    """Writes checkpoint_XXXX.pt ATOMICALLY (tmp file + os.replace), so an
    interruption can never corrupt or truncate a previously-good checkpoint.

    `resolved_config` is the full run configuration (see
    build_resolved_config) with `generation` overwritten to this
    checkpoint's own generation. Buffer metadata identifying WHICH replay
    buffer state belongs to this checkpoint is embedded so a later resume
    can verify the pairing rather than assume it."""
    os.makedirs(checkpoint_dir, exist_ok=True)
    final_path = checkpoint_path(checkpoint_dir, generation)
    tmp_path = final_path + ".tmp"

    snapshot = dict(resolved_config)
    snapshot["generation"] = generation
    if buffer is not None:
        snapshot["buffer_metadata"] = {
            "buffer_generation": generation,
            "buffer_size": len(buffer),
            "buffer_capacity": buffer.capacity,
        }

    T.save_training_checkpoint(tmp_path, net, optimizer, step, snapshot, numpy_rng=numpy_rng)
    os.replace(tmp_path, final_path)  # atomic
    return final_path


def save_replay_buffer_atomic(buffer: ReplayBuffer, path: str, generation: int) -> None:
    """Persists the buffer atomically, tagged with the generation it belongs
    to so a resume can verify checkpoint/buffer consistency."""
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    tmp_path = path + ".tmp.npz"  # np.savez_compressed appends .npz if absent
    buffer.save(tmp_path, generation=generation)
    written = tmp_path if os.path.exists(tmp_path) else tmp_path + ".npz"
    os.replace(written, path)


class ReplayStateError(RuntimeError):
    """Raised when a checkpoint and a replay buffer cannot be safely paired.

    This is deliberately a hard failure. Silently continuing with, say, a
    generation-7 network and a generation-3 (or empty) buffer would resume
    from an invalid training state -- the network would be trained against
    experience that doesn't correspond to it, and nothing downstream would
    reveal the problem."""


def load_and_verify_buffer(
    buffer_path: str,
    expected_generation: int,
    expected_capacity: int,
) -> ReplayBuffer:
    """Loads the replay buffer and verifies it belongs with the checkpoint
    being resumed. Raises ReplayStateError (never returns a fresh/empty
    buffer as a fallback) if the file is missing, predates generation
    metadata, or disagrees on generation or capacity."""
    if not os.path.exists(buffer_path):
        raise ReplayStateError(
            f"Resuming from generation {expected_generation}, but the replay buffer file "
            f"'{buffer_path}' does not exist.\n"
            f"Refusing to continue with a generation-{expected_generation} network and an EMPTY "
            f"replay buffer -- that is an invalid training state (the network would be trained "
            f"against experience that never produced it).\n"
            f"Fix by either: (a) restoring the buffer file that was saved alongside "
            f"checkpoint_{expected_generation:04d}.pt, or (b) starting a fresh run with "
            f"resume=False / --no-resume."
        )

    found_generation = ReplayBuffer.load_generation(buffer_path)
    if found_generation is None:
        raise ReplayStateError(
            f"Replay buffer '{buffer_path}' has no generation metadata (it predates the "
            f"generation-tagged format, or was saved without a generation).\n"
            f"Cannot verify that it belongs with checkpoint generation {expected_generation}, and "
            f"guessing would risk pairing a network with mismatched experience.\n"
            f"Fix by starting a fresh run with resume=False / --no-resume, or by discarding the "
            f"old buffer file."
        )

    if found_generation != expected_generation:
        raise ReplayStateError(
            f"Replay buffer/checkpoint generation MISMATCH.\n"
            f"  checkpoint generation: {expected_generation}\n"
            f"  replay buffer generation: {found_generation}\n"
            f"These do not belong together. Continuing would train a generation-"
            f"{expected_generation} network on generation-{found_generation} experience.\n"
            f"Fix by restoring the matching buffer for checkpoint_{expected_generation:04d}.pt, "
            f"resuming from checkpoint_{found_generation:04d}.pt instead, or starting fresh with "
            f"resume=False / --no-resume."
        )

    found_capacity = ReplayBuffer.load_capacity(buffer_path)
    if found_capacity != expected_capacity:
        raise ReplayStateError(
            f"Replay buffer CAPACITY mismatch.\n"
            f"  configured capacity: {expected_capacity}\n"
            f"  saved buffer capacity: {found_capacity}\n"
            f"Resuming would change the experience horizon mid-run. Fix by setting the capacity "
            f"back to {found_capacity} for this run, or starting fresh with resume=False."
        )

    return ReplayBuffer.load(buffer_path)


# ---------------------------------------------------------------------------
# Self-play phase of one iteration
# ---------------------------------------------------------------------------


def generate_selfplay_games(
    net: torch.nn.Module,
    device: torch.device,
    num_games: int,
    rng: np.random.Generator,
    num_simulations: Optional[int] = None,
    max_plies: Optional[int] = None,
    temperature_schedule: Optional[List[Tuple[float, float]]] = None,
    discard_truncated_games: bool = True,
    num_workers: int = 1,
    use_batched: Optional[bool] = None,
    batch_games: Optional[int] = None,
) -> Tuple[List, SelfPlayMetrics]:
    """Plays `num_games` self-play games with the CURRENT net and returns
    (all_samples, metrics)."""
    # Resolve the default BEFORE deciding which path to take. (Bug fixed in
    # the unified build: this line used to come after the check below, so
    # use_batched=None never took the batched path even though
    # config.USE_BATCHED_SELFPLAY is True -- the Phase 7 speed-up was never
    # actually used by the RL loop.)
    use_batched = use_batched if use_batched is not None else config.USE_BATCHED_SELFPLAY

    # PHASE 7: batched self-play. Games run concurrently in ONE process and
    # share batched network evaluations. This is preferred over process-level
    # parallelism on this project's target hardware because it was MEASURED
    # faster (1.69x per move at batch 6) while multiprocessing showed no gain
    # on a low-core machine -- see PHASE7_REPORT.md.
    if use_batched and num_workers == 1:
        from engine.batched_selfplay import play_batched_self_play_games
        batch = batch_games if batch_games is not None else config.SELFPLAY_BATCH_GAMES
        all_samples, lengths, times = [], [], []
        white_wins = black_wins = draws = truncated = 0
        discarded_truncation = 0
        t0 = time.perf_counter()
        remaining = num_games
        while remaining > 0:
            this_batch = min(batch, remaining)
            samples, results, _stats = play_batched_self_play_games(
                net, device, this_batch, rng,
                num_simulations=num_simulations,
                temperature_schedule=temperature_schedule,
                max_plies=max_plies,
                discard_truncated_games=discard_truncated_games,
            )
            all_samples.extend(samples)
            for result in results:
                lengths.append(result.num_plies)
                if result.truncated:
                    truncated += 1
                    if discard_truncated_games:
                        discarded_truncation += result.num_plies
                elif result.winner == chess.WHITE:
                    white_wins += 1
                elif result.winner == chess.BLACK:
                    black_wins += 1
                else:
                    draws += 1
            remaining -= this_batch
        selfplay_time = time.perf_counter() - t0
        metrics = SelfPlayMetrics(
            num_games=num_games,
            avg_game_length=float(np.mean(lengths)) if lengths else 0.0,
            min_game_length=int(np.min(lengths)) if lengths else 0,
            max_game_length=int(np.max(lengths)) if lengths else 0,
            white_wins=white_wins, black_wins=black_wins, draws=draws,
            truncated_games=truncated,
            total_samples_generated=len(all_samples),
            samples_discarded_truncation=discarded_truncation,
            selfplay_time_sec=selfplay_time,
            avg_time_per_game_sec=selfplay_time / num_games if num_games else 0.0,
            avg_time_per_move_sec=selfplay_time / sum(lengths) if sum(lengths) else 0.0,
            avg_nn_eval_time_sec=0.0, total_nn_evals=0,
        )
        return all_samples, metrics

    if num_workers != 1:
        raise NotImplementedError(
            f"NUM_WORKERS={num_workers} requested, but multiprocessing self-play is not "
            "implemented yet (deliberately deferred to the optimization phase, so that "
            "parallelism is added against measured profiling data rather than assumed to "
            "help). Set NUM_WORKERS=1."
        )

    num_simulations = num_simulations if num_simulations is not None else config.MCTS_SIMULATIONS
    max_plies = max_plies if max_plies is not None else config.MAX_PLIES
    temperature_schedule = (temperature_schedule if temperature_schedule is not None
                             else config.SELFPLAY_TEMPERATURE_SCHEDULE)
    use_batched = use_batched if use_batched is not None else config.USE_BATCHED_SELFPLAY

    all_samples = []
    lengths, times, move_times, nn_eval_times, nn_evals = [], [], [], [], []
    white_wins = black_wins = draws = truncated = 0
    discarded_truncation = 0

    t0 = time.perf_counter()
    for _ in range(num_games):
        samples, result, stats = play_self_play_game(
            net, device,
            num_simulations=num_simulations,
            temperature_schedule=temperature_schedule,
            max_plies=max_plies,
            rng=rng,
            discard_truncated_games=discard_truncated_games,
        )
        all_samples.extend(samples)
        lengths.append(result.num_plies)
        times.append(stats.total_time_sec)
        move_times.append(stats.avg_time_per_move_sec)
        nn_eval_times.append(stats.avg_nn_eval_time_sec)
        nn_evals.append(stats.num_nn_evals)

        if result.truncated:
            truncated += 1
            # Samples were discarded (default) -- record how many, so the
            # loss of data is visible in the metrics rather than silent.
            if discard_truncated_games:
                discarded_truncation += result.num_plies
        elif result.winner == chess.WHITE:
            white_wins += 1
        elif result.winner == chess.BLACK:
            black_wins += 1
        else:
            draws += 1
    selfplay_time = time.perf_counter() - t0

    metrics = SelfPlayMetrics(
        num_games=num_games,
        avg_game_length=float(np.mean(lengths)) if lengths else 0.0,
        min_game_length=int(np.min(lengths)) if lengths else 0,
        max_game_length=int(np.max(lengths)) if lengths else 0,
        white_wins=white_wins,
        black_wins=black_wins,
        draws=draws,
        truncated_games=truncated,
        total_samples_generated=len(all_samples),
        samples_discarded_truncation=discarded_truncation,
        selfplay_time_sec=selfplay_time,
        avg_time_per_game_sec=float(np.mean(times)) if times else 0.0,
        avg_time_per_move_sec=float(np.mean(move_times)) if move_times else 0.0,
        avg_nn_eval_time_sec=float(np.mean(nn_eval_times)) if nn_eval_times else 0.0,
        total_nn_evals=int(np.sum(nn_evals)) if nn_evals else 0,
    )
    return all_samples, metrics


# ---------------------------------------------------------------------------
# One full RL iteration
# ---------------------------------------------------------------------------


def run_iteration(
    net: torch.nn.Module,
    optimizer: torch.optim.Optimizer,
    buffer: ReplayBuffer,
    generation: int,
    device: torch.device,
    rng: np.random.Generator,
    global_step: int = 0,
    num_games: Optional[int] = None,
    num_simulations: Optional[int] = None,
    max_plies: Optional[int] = None,
    training_steps: Optional[int] = None,
    batch_size: Optional[int] = None,
    min_replay_size: Optional[int] = None,
    temperature_schedule: Optional[List[Tuple[float, float]]] = None,
    num_workers: Optional[int] = None,
    discard_truncated_games: bool = True,
    metrics_log=None,
) -> Tuple[IterationMetrics, int]:
    """Runs ONE complete RL iteration in place on `net`/`optimizer`/`buffer`:
    self-play with the current net -> add samples to buffer -> (if the buffer
    is big enough) train. Returns (metrics, new_global_step).

    Note this mutates `net` in place rather than returning a new network --
    that is the network-identity invariant described in the module docstring,
    and is what guarantees the next iteration self-plays with updated weights.
    """
    num_games = num_games if num_games is not None else config.SELFPLAY_GAMES_PER_ITERATION
    training_steps = training_steps if training_steps is not None else config.TRAINING_STEPS_PER_ITERATION
    batch_size = batch_size if batch_size is not None else config.BATCH_SIZE
    min_replay_size = min_replay_size if min_replay_size is not None else config.MIN_REPLAY_SIZE
    num_workers = num_workers if num_workers is not None else config.NUM_WORKERS

    iter_t0 = time.perf_counter()
    buffer_size_before = len(buffer)

    # --- 1. SELF-PLAY with the CURRENT network ---------------------------
    samples, sp_metrics = generate_selfplay_games(
        net, device, num_games, rng,
        num_simulations=num_simulations, max_plies=max_plies,
        temperature_schedule=temperature_schedule, num_workers=num_workers,
        discard_truncated_games=discard_truncated_games,
    )

    # --- 2. ADD TO REPLAY BUFFER -----------------------------------------
    # Compute eviction explicitly so capacity loss is reported, not silent.
    space_remaining = buffer.capacity - buffer_size_before
    evicted = max(0, len(samples) - space_remaining)
    buffer.add_training_samples(samples)
    buffer_size_after = len(buffer)

    # --- 3. TRAIN (only if the buffer is large enough) --------------------
    metrics = IterationMetrics(
        generation=generation,
        selfplay=asdict(sp_metrics),
        buffer_size_before=buffer_size_before,
        buffer_size_after=buffer_size_after,
        buffer_capacity=buffer.capacity,
        samples_added=len(samples),
        samples_evicted_capacity=evicted,
    )

    # HIGH-TRUNCATION WARNING. If most/all games hit MAX_PLIES, their samples
    # are discarded (correctly -- an unknown outcome must not be taught as a
    # draw), which can silently starve the replay buffer: self-play burns CPU
    # every iteration and training never starts. This was hit for real while
    # building Phase 5 (max_plies=16 with an untrained network truncated 100%
    # of games -> 0 samples -> training skipped forever), so it is surfaced
    # loudly rather than left for someone to discover from a flat loss curve.
    if sp_metrics.num_games > 0:
        trunc_rate = sp_metrics.truncated_games / sp_metrics.num_games
        if trunc_rate >= 0.5:
            metrics.truncation_warning = (
                f"{sp_metrics.truncated_games}/{sp_metrics.num_games} games "
                f"({trunc_rate:.0%}) hit MAX_PLIES and were DISCARDED. The replay buffer is "
                f"being starved. Raise MAX_PLIES (currently {max_plies if max_plies is not None else config.MAX_PLIES}), "
                f"or raise MCTS simulations so games reach real terminations."
            )

    if buffer_size_after < min_replay_size:
        metrics.training_performed = False
        metrics.training_skipped_reason = (
            f"buffer has {buffer_size_after} samples, below MIN_REPLAY_SIZE={min_replay_size}; "
            "running self-play only this iteration"
        )
    elif batch_size > buffer_size_after:
        metrics.training_performed = False
        metrics.training_skipped_reason = (
            f"batch_size={batch_size} exceeds buffer size {buffer_size_after}"
        )
    else:
        train_t0 = time.perf_counter()
        history = T.run_training(
            net, optimizer, buffer, num_steps=training_steps, device=device,
            rng=rng, batch_size=batch_size, start_step=global_step,
        )
        metrics.train_time_sec = time.perf_counter() - train_t0
        metrics.training_performed = True
        metrics.training_steps = len(history)
        metrics.avg_total_loss = float(np.mean([h["total_loss"] for h in history]))
        metrics.avg_policy_loss = float(np.mean([h["policy_loss"] for h in history]))
        metrics.avg_value_loss = float(np.mean([h["value_loss"] for h in history]))
        metrics.final_total_loss = float(history[-1]["total_loss"])
        metrics.avg_grad_norm = float(np.mean([h["grad_norm"] for h in history]))
        metrics.learning_rate = float(optimizer.param_groups[0]["lr"])
        global_step += len(history)

        if metrics_log is not None:
            # Per-step metrics, machine-readable (JSONL), not just prints.
            for h in history:
                metrics_log.log_event({
                    "type": "train_step", "generation": generation, "step": h["step"],
                    "total_loss": h["total_loss"], "policy_loss": h["policy_loss"],
                    "value_loss": h["value_loss"], "grad_norm": h["grad_norm"],
                    "learning_rate": metrics.learning_rate,
                })

    # Phase 7 freshness instrumentation. Uniform sampling means the expected
    # share of a training batch drawn from THIS iteration's games equals that
    # iteration's share of the buffer -- so a large capacity relative to
    # per-iteration output means most gradient steps use stale experience
    # produced by older networks. Recorded so that trade-off is visible.
    #
    # NOTE: this is population-level accounting, not per-sample ages. True
    # per-sample age would require stamping each slot with its generation and
    # persisting that, i.e. a replay-buffer format change; deferred rather
    # than done silently, since the format is checked against checkpoints.
    if buffer_size_after > 0:
        metrics.buffer_fill_fraction = buffer_size_after / buffer.capacity
        metrics.fraction_new_this_iteration = len(samples) / buffer_size_after
        metrics.expected_fresh_sample_fraction = len(samples) / buffer_size_after
        if len(samples) > 0:
            metrics.buffer_turnover_iterations = buffer.capacity / len(samples)

    metrics.iteration_time_sec = time.perf_counter() - iter_t0

    if metrics_log is not None:
        event = {"type": "iteration", **asdict(metrics)}
        metrics_log.log_event(event)

    return metrics, global_step


# ---------------------------------------------------------------------------
# Multi-iteration driver with resume
# ---------------------------------------------------------------------------


def run_rl_training(
    num_iterations: int,
    checkpoint_dir: Optional[str] = None,
    buffer_path: Optional[str] = None,
    device: Optional[torch.device] = None,
    seed: Optional[int] = None,
    network_preset: Optional[str] = None,
    resume: bool = True,
    num_games: Optional[int] = None,
    num_simulations: Optional[int] = None,
    max_plies: Optional[int] = None,
    training_steps: Optional[int] = None,
    batch_size: Optional[int] = None,
    min_replay_size: Optional[int] = None,
    buffer_capacity: Optional[int] = None,
    checkpoint_interval: Optional[int] = None,
    temperature_schedule: Optional[List[Tuple[float, float]]] = None,
    discard_truncated_games: bool = True,
    metrics_log=None,
    verbose: bool = True,
) -> Tuple[torch.nn.Module, List[IterationMetrics]]:
    """Runs `num_iterations` RL iterations, resuming from the latest
    checkpoint if one exists (unless resume=False). Returns (net, metrics).

    THE SINGLE `net` OBJECT created (or loaded) here is used for every
    iteration and trained in place -- see the module docstring's
    network-identity invariant.
    """
    checkpoint_dir = checkpoint_dir or config.RL_CHECKPOINT_DIR
    buffer_path = buffer_path or config.REPLAY_BUFFER_PATH
    seed = seed if seed is not None else config.RANDOM_SEED
    network_preset = network_preset or config.NETWORK_PRESET
    buffer_capacity = buffer_capacity if buffer_capacity is not None else config.REPLAY_BUFFER_CAPACITY
    checkpoint_interval = checkpoint_interval if checkpoint_interval is not None else config.CHECKPOINT_INTERVAL
    device = device or M.resolve_device(config.DEVICE)
    num_games = num_games if num_games is not None else config.SELFPLAY_GAMES_PER_ITERATION
    num_simulations = num_simulations if num_simulations is not None else config.MCTS_SIMULATIONS
    max_plies = max_plies if max_plies is not None else config.MAX_PLIES
    training_steps = training_steps if training_steps is not None else config.TRAINING_STEPS_PER_ITERATION
    batch_size = batch_size if batch_size is not None else config.BATCH_SIZE
    min_replay_size = min_replay_size if min_replay_size is not None else config.MIN_REPLAY_SIZE
    temperature_schedule = (temperature_schedule if temperature_schedule is not None
                            else config.SELFPLAY_TEMPERATURE_SCHEDULE)
    learning_rate = config.LEARNING_RATE
    weight_decay = config.WEIGHT_DECAY
    optimizer_name = config.TRAIN_OPTIMIZER

    # THE single resolved-configuration dict for this run: actual values in
    # effect after overrides, built once and reused for every checkpoint so
    # metadata cannot drift from what actually ran.
    resolved_config = build_resolved_config(
        generation=0, network_preset=network_preset, seed=seed, device=device,
        num_simulations=num_simulations, num_games=num_games, max_plies=max_plies,
        training_steps=training_steps, batch_size=batch_size,
        min_replay_size=min_replay_size, buffer_capacity=buffer_capacity,
        learning_rate=learning_rate, weight_decay=weight_decay,
        optimizer_name=optimizer_name, temperature_schedule=temperature_schedule,
        discard_truncated_games=discard_truncated_games,
        checkpoint_interval=checkpoint_interval,
    )

    torch.manual_seed(seed)
    rng = np.random.default_rng(seed)

    net = M.build_network(network_preset)
    net.to(device)
    optimizer = T.create_optimizer(net, learning_rate=learning_rate, weight_decay=weight_decay,
                                   optimizer_name=optimizer_name)

    start_generation = 0
    global_step = 0

    latest = find_latest_checkpoint(checkpoint_dir) if resume else None
    if latest is not None:
        gen, path = latest
        payload = T.load_training_checkpoint(path, net, optimizer, device=str(device), numpy_rng=rng)
        start_generation = gen
        global_step = int(payload.get("step", 0))
        # Buffer must be verified against THIS checkpoint before use. Any
        # inconsistency raises ReplayStateError rather than silently
        # substituting an empty buffer (see load_and_verify_buffer).
        # Generation 0 is the one exception: it is written before any
        # self-play has happened, so no buffer exists yet by construction.
        if gen == 0:
            buffer = ReplayBuffer(capacity=buffer_capacity)
        else:
            buffer = load_and_verify_buffer(buffer_path, expected_generation=gen,
                                            expected_capacity=buffer_capacity)
        if verbose:
            print(f"[resume] loaded {os.path.basename(path)} "
                  f"(generation {gen}, step {global_step}) -- continuing, NOT restarting from 0")
            print(f"[resume] replay buffer verified for generation {gen}: "
                  f"{len(buffer)}/{buffer.capacity} samples")
    else:
        # Save the untrained generation-0 network so N_0 is an explicit,
        # loadable artifact like every later generation, not an implicit
        # in-memory starting state.
        save_generation_checkpoint(
            checkpoint_dir, 0, net, optimizer, step=0,
            resolved_config=resolved_config, numpy_rng=rng,
        )
        buffer = ReplayBuffer(capacity=buffer_capacity)
        if verbose:
            print(f"[init] no existing checkpoint; saved untrained generation 0")

    all_metrics = []
    for i in range(num_iterations):
        generation = start_generation + i + 1  # the generation this iteration PRODUCES
        if verbose:
            print(f"\n=== ITERATION -> generation {generation} ===")

        metrics, global_step = run_iteration(
            net, optimizer, buffer, generation, device, rng,
            global_step=global_step,
            num_games=num_games, num_simulations=num_simulations, max_plies=max_plies,
            training_steps=training_steps, batch_size=batch_size,
            min_replay_size=min_replay_size, temperature_schedule=temperature_schedule,
            discard_truncated_games=discard_truncated_games,
            metrics_log=metrics_log,
        )
        all_metrics.append(metrics)

        if verbose:
            sp = metrics.selfplay
            print(f"  self-play: {sp['num_games']} games, avg {sp['avg_game_length']:.1f} plies "
                  f"(min {sp['min_game_length']}, max {sp['max_game_length']}), "
                  f"W{sp['white_wins']}/B{sp['black_wins']}/D{sp['draws']}/T{sp['truncated_games']}, "
                  f"{sp['total_samples_generated']} samples, {sp['selfplay_time_sec']:.1f}s")
            print(f"  buffer: {metrics.buffer_size_before} -> {metrics.buffer_size_after}"
                  f"/{metrics.buffer_capacity} (+{metrics.samples_added}, "
                  f"evicted {metrics.samples_evicted_capacity})")
            if metrics.fraction_new_this_iteration is not None:
                print(f"  freshness: {metrics.fraction_new_this_iteration:.1%} of the buffer is "
                      f"from this iteration; buffer {metrics.buffer_fill_fraction:.1%} full"
                      + (f"; full turnover in ~{metrics.buffer_turnover_iterations:.0f} iterations"
                         if metrics.buffer_turnover_iterations else ""))
            if metrics.training_performed:
                print(f"  training: {metrics.training_steps} steps, "
                      f"avg loss {metrics.avg_total_loss:.4f} "
                      f"(policy {metrics.avg_policy_loss:.4f}, value {metrics.avg_value_loss:.4f}), "
                      f"{metrics.train_time_sec:.1f}s")
            else:
                print(f"  training: SKIPPED -- {metrics.training_skipped_reason}")
            if metrics.truncation_warning:
                print(f"  WARNING: {metrics.truncation_warning}")

        if (i + 1) % checkpoint_interval == 0:
            # ORDERING MATTERS for crash safety: write the buffer FIRST,
            # then the checkpoint. Both writes are atomic individually, but
            # the pair is not, so a crash between them must leave a
            # DETECTABLE state rather than a silently-wrong one:
            #   - crash after buffer, before checkpoint -> buffer is gen N,
            #     latest checkpoint is gen N-1 -> generation mismatch ->
            #     load_and_verify_buffer raises loudly on resume.
            #   - the reverse order would leave checkpoint gen N with buffer
            #     gen N-1, which is equally detectable, but writing the
            #     buffer first means the checkpoint's own embedded
            #     buffer_metadata is always describing a buffer that has
            #     already been durably written.
            # Either way the mismatch is caught; nothing silently combines
            # incompatible states.
            save_replay_buffer_atomic(buffer, buffer_path, generation=generation)
            path = save_generation_checkpoint(
                checkpoint_dir, generation, net, optimizer, step=global_step,
                resolved_config=resolved_config, numpy_rng=rng, buffer=buffer,
            )
            if verbose:
                print(f"  checkpoint: {os.path.basename(path)} + replay buffer "
                      f"(both atomic, tagged generation {generation})")

    return net, all_metrics
