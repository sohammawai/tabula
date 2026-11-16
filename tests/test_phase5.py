"""
Phase 5 verification tests: the end-to-end RL training loop (engine/rl_loop.py).

The most important test here is the END-TO-END SMOKE TEST: two complete tiny
RL iterations (N0 -> self-play -> replay -> train -> N1 -> self-play ->
replay -> train -> N2), proving the whole pipeline actually connects.

Run: python3 scripts/test_phase5.py
"""
import ast
import os
import shutil
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import chess
import numpy as np
import torch

import config
from engine import model as M
from engine import rl_loop as RL
from engine import train as T
from engine.metrics_logger import MetricsLogger
from engine.replay_buffer import ReplayBuffer

FAILURES = []


def check(name, condition, detail=""):
    status = "PASS" if condition else "FAIL"
    print(f"[{status}] {name}" + (f" — {detail}" if detail else ""))
    if not condition:
        FAILURES.append(name)


def _raises(fn, exc=Exception):
    try:
        fn()
        return False
    except exc:
        return True


# Tiny settings for a FAST but genuinely complete RL run. Deliberately small
# per the "do not run a large experiment" instruction -- the point is to
# prove the loop connects, not to train a strong network.
# NOTE on max_plies: an earlier draft of this test used max_plies=16, which
# made EVERY game truncate. Truncated games are correctly discarded (their
# outcome is unknown -- see engine/self_play.py), so the buffer received zero
# samples and training never ran. That was a real finding, not a test
# artifact: MAX_PLIES set too low relative to how long untrained self-play
# games actually run will silently starve the pipeline. engine/rl_loop.py now
# emits an explicit warning for this, tested below. 120 was chosen by
# measuring actual game lengths at these simulation counts (most games
# terminate naturally by ~120 plies).
TINY = dict(
    num_games=3,
    num_simulations=6,
    max_plies=120,
    training_steps=3,
    batch_size=4,
    min_replay_size=8,
    buffer_capacity=2000,
    temperature_schedule=[(4, 1.0), (float("inf"), 0.0)],
)


def main():
    print("=" * 70)
    print("PHASE 5 TESTS")
    print("=" * 70)

    device = torch.device("cpu")

    # -----------------------------------------------------------------
    # 0. Regression: all previous phases still pass.
    # -----------------------------------------------------------------
    import subprocess
    # Nested regression is skipped when SKIP_NESTED_REGRESSION=1. Without it,
    # each phase re-runs every earlier phase, which re-run *their* earlier
    # phases -- duplicated work that grows exponentially with phase count.
    # Coverage is not lost: the top-level runner invokes every phase
    # script individually.
    _skip_nested = os.environ.get("SKIP_NESTED_REGRESSION") == "1"
    if _skip_nested:
        print("[SKIP] nested phase-regression suites (SKIP_NESTED_REGRESSION=1); "
              "each phase is run individually by the top-level runner")
    else:
        for phase_script in ["test_phase1.py", "test_phase2.py", "test_phase3.py", "test_phase4.py"]:
            _env = dict(os.environ, SKIP_NESTED_REGRESSION="1")
            r = subprocess.run(
                [sys.executable, os.path.join(os.path.dirname(__file__), phase_script)],
                capture_output=True, text=True, env=_env,
            )
            check(f"0. {phase_script} regression suite", r.returncode == 0,
                  "all sub-tests passed" if r.returncode == 0 else r.stdout[-3000:])

    # -----------------------------------------------------------------
    # 1. PURE RL: no Stockfish / PGN / opening-book imports in the loop.
    # -----------------------------------------------------------------
    forbidden = ["stockfish", "chess.engine", "chess.pgn", "chess.polyglot"]
    violations = []
    for relpath in ["engine/rl_loop.py", "engine/self_play.py", "engine/train.py",
                     "engine/replay_buffer.py", "engine/mcts.py"]:
        path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), relpath)
        with open(path) as f:
            tree = ast.parse(f.read(), filename=path)
        for node in ast.walk(tree):
            names = []
            if isinstance(node, ast.Import):
                names = [n.name for n in node.names]
            elif isinstance(node, ast.ImportFrom) and node.module:
                names = [node.module]
            for n in names:
                if any(m in n.lower() for m in forbidden):
                    violations.append(f"{relpath} imports '{n}'")
    check("1. PURE RL: no Stockfish/PGN/opening-book imports anywhere in the RL training pipeline",
          not violations, "; ".join(violations))

    # -----------------------------------------------------------------
    # 2. Memory estimate is computed and sane.
    # -----------------------------------------------------------------
    mem = RL.estimate_buffer_memory_bytes(config.REPLAY_BUFFER_CAPACITY)
    print(f"  buffer memory: {mem['kib_per_sample']:.2f} KiB/sample x {mem['capacity']} "
          f"= {mem['total_gib']:.2f} GiB preallocated")
    check("2. memory estimate: per-sample cost matches the arrays' actual dtypes/shapes",
          mem["bytes_per_sample"] == (config.NUM_INPUT_PLANES * 8 * 8 * 4) + (config.ACTION_SPACE_SIZE * 4) + 4,
          f"{mem['bytes_per_sample']} B/sample")
    check("2b. default replay capacity is reasonable for a 16 GB consumer laptop (< 1 GiB)",
          mem["total_gib"] < 1.0, f"{mem['total_gib']:.2f} GiB at capacity {mem['capacity']}")

    # Verify the estimate against a REAL allocation, rather than trusting arithmetic.
    small_cap = 100
    est = RL.estimate_buffer_memory_bytes(small_cap)
    real_buf = ReplayBuffer(capacity=small_cap)
    real_bytes = real_buf._states.nbytes + real_buf._policies.nbytes + real_buf._values.nbytes
    check("2c. memory estimate matches ACTUAL allocated array bytes (not just arithmetic)",
          real_bytes == est["total_bytes"], f"estimated {est['total_bytes']} B, actual {real_bytes} B")

    # -----------------------------------------------------------------
    # 3. NUM_WORKERS > 1 raises clearly instead of silently ignoring the value.
    # -----------------------------------------------------------------
    tiny_net = M.build_network("small")
    check("3. NUM_WORKERS>1 raises NotImplementedError (not silently ignored)",
          _raises(lambda: RL.generate_selfplay_games(
              tiny_net, device, 1, np.random.default_rng(0), num_workers=4), NotImplementedError))

    # =================================================================
    # 4. CRITICAL END-TO-END SMOKE TEST: two complete RL iterations.
    # =================================================================
    print("-" * 70)
    print("CRITICAL END-TO-END SMOKE TEST: N0 -> selfplay -> train -> N1 -> selfplay -> train -> N2")
    print("-" * 70)

    workdir = tempfile.mkdtemp(prefix="rl_phase5_")
    ckpt_dir = os.path.join(workdir, "checkpoints")
    buf_path = os.path.join(workdir, "replay_buffer.npz")
    log_path = os.path.join(workdir, "metrics.jsonl")
    logger = MetricsLogger(log_path)

    try:
        net, metrics = RL.run_rl_training(
            num_iterations=2,
            checkpoint_dir=ckpt_dir,
            buffer_path=buf_path,
            device=device,
            seed=1234,
            network_preset="small",
            checkpoint_interval=1,
            metrics_log=logger,
            verbose=True,
            **TINY,
        )

        # 1. Network starts from checkpoint N0.
        n0_path = RL.checkpoint_path(ckpt_dir, 0)
        check("SMOKE 1. generation-0 checkpoint was created before any training",
              os.path.exists(n0_path), n0_path)

        # 2/3. Self-play produced valid samples that entered the buffer.
        it1, it2 = metrics[0], metrics[1]
        check("SMOKE 2. self-play produced samples in iteration 1",
              it1.selfplay["total_samples_generated"] > 0,
              f"{it1.selfplay['total_samples_generated']} samples from "
              f"{it1.selfplay['num_games']} games")
        check("SMOKE 3. samples entered the replay buffer",
              it1.buffer_size_after > it1.buffer_size_before,
              f"buffer {it1.buffer_size_before} -> {it1.buffer_size_after}")

        # 4. Training consumed those samples.
        check("SMOKE 4. training actually ran in both iterations (not skipped)",
              it1.training_performed and it2.training_performed,
              f"it1 steps={it1.training_steps} (skip reason: {it1.training_skipped_reason}), "
              f"it2 steps={it2.training_steps} (skip reason: {it2.training_skipped_reason})")

        # 6. New checkpoints N1 and N2 exist.
        n1_path = RL.checkpoint_path(ckpt_dir, 1)
        n2_path = RL.checkpoint_path(ckpt_dir, 2)
        check("SMOKE 6. generation checkpoints N1 and N2 were created",
              os.path.exists(n1_path) and os.path.exists(n2_path),
              f"{os.path.basename(n1_path)}, {os.path.basename(n2_path)}")

        # 7. N1 can be loaded.
        load_net = M.build_network("small")
        load_opt = T.create_optimizer(load_net)
        payload_n1 = T.load_training_checkpoint(n1_path, load_net, load_opt, device="cpu")
        check("SMOKE 7. N1 loads successfully and records its generation",
              payload_n1["config_snapshot"]["generation"] == 1,
              f"generation={payload_n1['config_snapshot']['generation']}, step={payload_n1['step']}")

        # 8. Self-play can run using N1.
        s_n1, m_n1 = RL.generate_selfplay_games(
            load_net, device, num_games=1, rng=np.random.default_rng(7),
            num_simulations=TINY["num_simulations"], max_plies=TINY["max_plies"],
            temperature_schedule=TINY["temperature_schedule"],
            discard_truncated_games=False,
        )
        check("SMOKE 8. self-play runs using the LOADED N1 network",
              m_n1.num_games == 1 and m_n1.total_samples_generated > 0,
              f"{m_n1.total_samples_generated} samples generated with N1")

        # 9. A second training iteration executed (it2 above) -- and a third
        # can be started from the loaded state, proving the loop continues.
        check("SMOKE 9. a second full iteration executed end-to-end",
              it2.generation == 2 and it2.training_steps == TINY["training_steps"],
              f"generation={it2.generation}, steps={it2.training_steps}")

        # =============================================================
        # 5/10. PARAMETER-CHANGE TEST: params(N0) != params(N1) != params(N2)
        # =============================================================
        def load_params(path):
            n = M.build_network("small")
            o = T.create_optimizer(n)
            T.load_training_checkpoint(path, n, o, device="cpu")
            return [p.detach().clone() for p in n.parameters()]

        p0, p1, p2 = load_params(n0_path), load_params(n1_path), load_params(n2_path)
        changed_01 = sum(1 for a, b in zip(p0, p1) if not torch.equal(a, b))
        changed_12 = sum(1 for a, b in zip(p1, p2) if not torch.equal(a, b))
        max_delta_01 = max(float((a - b).abs().max()) for a, b in zip(p0, p1))
        check("PARAM-CHANGE 10a. parameters(N0) != parameters(N1) -- training genuinely "
              "altered the network, not just 'ran without exception'",
              changed_01 > 0, f"{changed_01}/{len(p0)} tensors changed, max |delta|={max_delta_01:.6f}")
        check("PARAM-CHANGE 10b. parameters(N1) != parameters(N2) -- the SECOND iteration "
              "also trained (proving iteration 2 wasn't a no-op)",
              changed_12 > 0, f"{changed_12}/{len(p1)} tensors changed")

        # NETWORK-IDENTITY: the net returned by run_rl_training must match N2
        # (the latest checkpoint), NOT N0 -- i.e. self-play in iteration 2
        # used updated weights, not the original network.
        returned_params = [p.detach().clone() for p in net.parameters()]
        matches_n2 = all(torch.equal(a, b) for a, b in zip(returned_params, p2))
        matches_n0 = all(torch.equal(a, b) for a, b in zip(returned_params, p0))
        check("NETWORK-UPDATE 8. the in-memory net at the end matches N2, NOT N0 -- confirming "
              "each iteration self-played with the UPDATED network rather than a stale copy",
              matches_n2 and not matches_n0,
              f"matches_N2={matches_n2}, matches_N0={matches_n0}")

        # =============================================================
        # 11/12. METRICS: structured JSONL, self-play stats, truncation
        # tracked separately from draws.
        # =============================================================
        events = logger.read_all_events()
        iter_events = [e for e in events if e.get("type") == "iteration"]
        step_events = [e for e in events if e.get("type") == "train_step"]
        check("11. metrics are written as machine-readable JSONL (not just prints)",
              len(iter_events) == 2 and len(step_events) == 2 * TINY["training_steps"],
              f"{len(iter_events)} iteration events, {len(step_events)} train_step events")
        required_step_keys = {"total_loss", "policy_loss", "value_loss", "grad_norm", "learning_rate"}
        check("11b. each train_step event records total/policy/value loss, grad norm, learning rate",
              all(required_step_keys.issubset(e.keys()) for e in step_events),
              f"keys present: {sorted(required_step_keys & set(step_events[0].keys()))}")

        sp = it1.selfplay
        required_sp_keys = {"num_games", "avg_game_length", "min_game_length", "max_game_length",
                             "white_wins", "black_wins", "draws", "truncated_games",
                             "total_samples_generated"}
        check("12. self-play metrics include all required fields",
              required_sp_keys.issubset(sp.keys()),
              f"missing: {required_sp_keys - set(sp.keys())}")
        check("12b. truncated games are tracked SEPARATELY from draws (distinct fields, "
              "truncation never folded into the draw count)",
              "truncated_games" in sp and "draws" in sp
              and sp["white_wins"] + sp["black_wins"] + sp["draws"] + sp["truncated_games"] == sp["num_games"],
              f"W{sp['white_wins']}/B{sp['black_wins']}/D{sp['draws']}/T{sp['truncated_games']} "
              f"= {sp['num_games']} games")
        check("12c. capacity-eviction and truncation-discard counts are reported, not silent",
              hasattr(it1, "samples_evicted_capacity") and "samples_discarded_truncation" in sp,
              f"evicted={it1.samples_evicted_capacity}, "
              f"discarded_by_truncation={sp['samples_discarded_truncation']}")

        # =============================================================
        # 5. REPLAY BUFFER persists across iterations (not cleared).
        # =============================================================
        check("5. replay buffer is NOT cleared between iterations (iteration 2 starts with "
              "iteration 1's samples still present)",
              it2.buffer_size_before == it1.buffer_size_after and it2.buffer_size_before > 0,
              f"it1 ended at {it1.buffer_size_after}, it2 started at {it2.buffer_size_before}")
        check("5b. replay buffer was persisted to disk", os.path.exists(buf_path))
        reloaded_buf = ReplayBuffer.load(buf_path)
        check("5c. persisted replay buffer reloads with the expected sample count",
              len(reloaded_buf) == it2.buffer_size_after,
              f"reloaded {len(reloaded_buf)}, expected {it2.buffer_size_after}")

        # =============================================================
        # 3 (checkpoints). RESUME: continues from latest, not generation 0.
        # =============================================================
        latest = RL.find_latest_checkpoint(ckpt_dir)
        check("3a. find_latest_checkpoint returns the HIGHEST generation",
              latest is not None and latest[0] == 2, f"found generation {latest[0] if latest else None}")

        net_r, metrics_r = RL.run_rl_training(
            num_iterations=1, checkpoint_dir=ckpt_dir, buffer_path=buf_path,
            device=device, seed=1234, network_preset="small", checkpoint_interval=1,
            resume=True, verbose=False, **TINY,
        )
        check("3b. RESUME: a restarted run continues at generation 3, NOT back at generation 0",
              metrics_r[0].generation == 3, f"resumed run produced generation {metrics_r[0].generation}")
        check("3c. RESUME: the reloaded buffer retained prior experience "
              "(started above 0, not from an empty buffer)",
              metrics_r[0].buffer_size_before >= it2.buffer_size_after,
              f"resumed iteration started with {metrics_r[0].buffer_size_before} samples")

        # =============================================================
        # 14. FAILURE RECOVERY: atomic writes; a stray .tmp is ignored.
        # =============================================================
        stray_tmp = RL.checkpoint_path(ckpt_dir, 9) + ".tmp"
        with open(stray_tmp, "w") as f:
            f.write("garbage from an interrupted write")
        latest_after_stray = RL.find_latest_checkpoint(ckpt_dir)
        check("14a. FAILURE RECOVERY: a leftover .tmp file from an interrupted write is IGNORED "
              "by checkpoint discovery (never loaded as if it were valid)",
              latest_after_stray is not None and latest_after_stray[0] == 3,
              f"latest is generation {latest_after_stray[0] if latest_after_stray else None}, "
              f"correctly ignoring the stray checkpoint_0009.pt.tmp")
        os.remove(stray_tmp)

        # The previously-good checkpoint is still loadable after all this.
        verify_net = M.build_network("small")
        verify_opt = T.create_optimizer(verify_net)
        T.load_training_checkpoint(RL.checkpoint_path(ckpt_dir, 2), verify_net, verify_opt)
        check("14b. FAILURE RECOVERY: an earlier known-good checkpoint remains loadable "
              "after subsequent writes", True, "N2 still loads cleanly after N3 was written")

        # =============================================================
        # 6. MIN_REPLAY_SIZE gate: training is skipped on a small buffer.
        # =============================================================
        gate_dir = os.path.join(workdir, "gate_ckpts")
        gate_buf = os.path.join(workdir, "gate_buffer.npz")
        gate_settings = dict(TINY)
        gate_settings["min_replay_size"] = 10_000  # unreachable in one tiny iteration
        _gnet, gate_metrics = RL.run_rl_training(
            num_iterations=1, checkpoint_dir=gate_dir, buffer_path=gate_buf,
            device=device, seed=99, network_preset="small", checkpoint_interval=1,
            resume=False, verbose=False, **gate_settings,
        )
        gm = gate_metrics[0]
        # NOTE: this asserts ONLY that the gate blocked training. An earlier
        # draft also required total_samples_generated > 0 here, which failed
        # for an unrelated reason (that seed truncated all its games) and
        # conflated two independent behaviours. Sample generation is covered
        # by SMOKE 2; this test is about the gate alone.
        check("6. MIN_REPLAY_SIZE gate: training is SKIPPED (self-play only) when the buffer "
              "is below the minimum, rather than training on an almost-empty buffer",
              (not gm.training_performed) and gm.training_steps == 0
              and "MIN_REPLAY_SIZE" in (gm.training_skipped_reason or ""),
              f"training_performed={gm.training_performed}, reason: {gm.training_skipped_reason}")
        check("6c. MIN_REPLAY_SIZE gate: self-play still RAN during the gated iteration "
              "(the gate blocks training, not self-play)",
              gm.selfplay["num_games"] == TINY["num_games"]
              and gm.selfplay["selfplay_time_sec"] > 0,
              f"{gm.selfplay['num_games']} games played in {gm.selfplay['selfplay_time_sec']:.1f}s")

        gate_p0 = load_params(RL.checkpoint_path(gate_dir, 0))
        gate_p1 = load_params(RL.checkpoint_path(gate_dir, 1))
        unchanged = all(torch.equal(a, b) for a, b in zip(gate_p0, gate_p1))
        check("6b. MIN_REPLAY_SIZE gate: with training skipped, network parameters are "
              "genuinely UNCHANGED (confirming the gate blocks the gradient step itself, "
              "not merely the logging of it)",
              unchanged, "all parameter tensors identical between gen 0 and gen 1")

        # =============================================================
        # HIGH-TRUNCATION WARNING: a MAX_PLIES too low for the current
        # network starves the buffer. This must be surfaced explicitly,
        # not left to be inferred from a flat loss curve.
        # =============================================================
        trunc_dir = os.path.join(workdir, "trunc_ckpts")
        trunc_buf = os.path.join(workdir, "trunc_buffer.npz")
        trunc_settings = dict(TINY)
        trunc_settings["max_plies"] = 12  # guarantees every game truncates
        _tnet, trunc_metrics = RL.run_rl_training(
            num_iterations=1, checkpoint_dir=trunc_dir, buffer_path=trunc_buf,
            device=device, seed=5, network_preset="small", checkpoint_interval=1,
            resume=False, verbose=False, **trunc_settings,
        )
        tm = trunc_metrics[0]
        check("TRUNCATION WARNING: when most games hit MAX_PLIES and are discarded, the loop "
              "emits an explicit warning rather than silently producing zero training data",
              tm.truncation_warning is not None
              and tm.selfplay["truncated_games"] == tm.selfplay["num_games"],
              f"warning={tm.truncation_warning!r}")
        check("TRUNCATION WARNING: the starved iteration indeed added 0 samples "
              "(confirming the warning describes a real condition)",
              tm.samples_added == 0 and tm.selfplay["samples_discarded_truncation"] > 0,
              f"added={tm.samples_added}, discarded_by_truncation="
              f"{tm.selfplay['samples_discarded_truncation']}")
        check("TRUNCATION WARNING: a healthy iteration (max_plies=120) does NOT raise the warning",
              it1.truncation_warning is None or it1.selfplay["truncated_games"] < it1.selfplay["num_games"],
              f"it1 truncated {it1.selfplay['truncated_games']}/{it1.selfplay['num_games']}, "
              f"warning={it1.truncation_warning!r}")

        # =============================================================
        # A. FULL CONFIG SNAPSHOT: checkpoints record RESOLVED values.
        # =============================================================
        snap = payload_n1["config_snapshot"]
        required_config_keys = {
            "generation", "network_preset", "seed", "device", "mcts_simulations",
            "selfplay_games_per_iteration", "max_plies", "training_steps_per_iteration",
            "batch_size", "min_replay_size", "replay_buffer_capacity", "learning_rate",
            "weight_decay", "optimizer", "temperature_schedule", "discard_truncated_games",
            "checkpoint_interval",
        }
        check("A. FULL CONFIG SNAPSHOT: checkpoint records every required config field",
              required_config_keys.issubset(snap.keys()),
              f"missing: {sorted(required_config_keys - set(snap.keys()))}")

        # The critical property: OVERRIDDEN values must be recorded, not the
        # config.py defaults. Every TINY value below differs from config.py.
        overridden_ok = (
            snap["mcts_simulations"] == TINY["num_simulations"] != config.MCTS_SIMULATIONS
            and snap["selfplay_games_per_iteration"] == TINY["num_games"] != config.SELFPLAY_GAMES_PER_ITERATION
            and snap["max_plies"] == TINY["max_plies"] != config.MAX_PLIES
            and snap["training_steps_per_iteration"] == TINY["training_steps"] != config.TRAINING_STEPS_PER_ITERATION
            and snap["batch_size"] == TINY["batch_size"] != config.BATCH_SIZE
            and snap["min_replay_size"] == TINY["min_replay_size"] != config.MIN_REPLAY_SIZE
            and snap["replay_buffer_capacity"] == TINY["buffer_capacity"] != config.REPLAY_BUFFER_CAPACITY
        )
        check("A2. FULL CONFIG SNAPSHOT: OVERRIDDEN values are recorded (not config.py defaults) -- "
              "every field below was overridden for this run and differs from the config default",
              overridden_ok,
              f"recorded sims={snap['mcts_simulations']} (config default {config.MCTS_SIMULATIONS}), "
              f"games={snap['selfplay_games_per_iteration']} (default {config.SELFPLAY_GAMES_PER_ITERATION}), "
              f"max_plies={snap['max_plies']} (default {config.MAX_PLIES}), "
              f"batch={snap['batch_size']} (default {config.BATCH_SIZE}), "
              f"capacity={snap['replay_buffer_capacity']} (default {config.REPLAY_BUFFER_CAPACITY})")
        check("A3. FULL CONFIG SNAPSHOT: values are concrete resolved data, not config-constant names",
              isinstance(snap["mcts_simulations"], int) and isinstance(snap["learning_rate"], float)
              and isinstance(snap["temperature_schedule"], list),
              f"lr={snap['learning_rate']}, optimizer={snap['optimizer']}, "
              f"schedule={snap['temperature_schedule']}, device={snap['device']}")
        check("A4. FULL CONFIG SNAPSHOT: each checkpoint's generation field matches its own filename",
              snap["generation"] == 1
              and T.load_training_checkpoint(n2_path, M.build_network("small"),
                                             T.create_optimizer(M.build_network("small")),
                                             device="cpu")["config_snapshot"]["generation"] == 2)

        # =============================================================
        # B. REPLAY GENERATION MATCH
        # =============================================================
        # NOTE: the resume test above advanced this directory to a later
        # generation and rewrote the buffer, so this asserts the INVARIANT
        # (buffer generation == latest checkpoint generation) dynamically
        # rather than hardcoding a number that earlier tests can invalidate.
        buf_gen = ReplayBuffer.load_generation(buf_path)
        latest_gen = RL.find_latest_checkpoint(ckpt_dir)[0]
        check("B. REPLAY GENERATION MATCH: the saved replay buffer records the generation it "
              "belongs to, matching the latest checkpoint",
              buf_gen == latest_gen, f"buffer generation={buf_gen}, latest checkpoint generation={latest_gen}")
        ckpt_buf_meta = payload_n1["config_snapshot"].get("buffer_metadata")
        check("B2. checkpoint embeds buffer metadata (generation, size, capacity)",
              ckpt_buf_meta is not None
              and ckpt_buf_meta["buffer_generation"] == 1
              and "buffer_size" in ckpt_buf_meta and "buffer_capacity" in ckpt_buf_meta,
              f"{ckpt_buf_meta}")

        # =============================================================
        # C. MISMATCH DETECTION: buffer tagged with a different generation.
        # =============================================================
        mismatch_dir = os.path.join(workdir, "mismatch_ckpt")
        mismatch_buf = os.path.join(workdir, "mismatch_buf.npz")
        shutil.copytree(ckpt_dir, mismatch_dir)
        # Save a buffer deliberately tagged with the WRONG generation.
        wrong_buf = ReplayBuffer.load(buf_path)
        RL.save_replay_buffer_atomic(wrong_buf, mismatch_buf, generation=99)
        mismatch_raised = False
        mismatch_msg = ""
        try:
            RL.run_rl_training(num_iterations=1, checkpoint_dir=mismatch_dir,
                               buffer_path=mismatch_buf, device=device, seed=1,
                               network_preset="small", resume=True, verbose=False, **TINY)
        except RL.ReplayStateError as e:
            mismatch_raised = True
            mismatch_msg = str(e)
        check("C. MISMATCH DETECTION: resuming with a replay buffer tagged for a DIFFERENT "
              "generation raises ReplayStateError instead of silently continuing",
              mismatch_raised, f"error message mentions both generations: "
              f"{'99' in mismatch_msg and '3' in mismatch_msg}")
        check("C2. MISMATCH DETECTION: the error message explains what is inconsistent",
              "MISMATCH" in mismatch_msg and "generation" in mismatch_msg.lower()
              and "Fix by" in mismatch_msg,
              mismatch_msg.replace("\n", " | ")[:220])

        # =============================================================
        # D. MISSING BUFFER: valid checkpoint, buffer deleted.
        # =============================================================
        missing_dir = os.path.join(workdir, "missing_ckpt")
        missing_buf = os.path.join(workdir, "definitely_absent.npz")
        shutil.copytree(ckpt_dir, missing_dir)
        missing_raised = False
        missing_msg = ""
        try:
            RL.run_rl_training(num_iterations=1, checkpoint_dir=missing_dir,
                               buffer_path=missing_buf, device=device, seed=1,
                               network_preset="small", resume=True, verbose=False, **TINY)
        except RL.ReplayStateError as e:
            missing_raised = True
            missing_msg = str(e)
        check("D. MISSING BUFFER: resuming a generation-N checkpoint with no replay buffer file "
              "raises loudly instead of silently creating an empty buffer",
              missing_raised, missing_msg.replace("\n", " | ")[:200])
        check("D2. MISSING BUFFER: the error explains the invalid state and how to fix it",
              "does not exist" in missing_msg and "EMPTY" in missing_msg and "Fix by" in missing_msg)

        # Also: a buffer WITHOUT generation metadata (old format) must fail.
        legacy_dir = os.path.join(workdir, "legacy_ckpt")
        legacy_buf = os.path.join(workdir, "legacy_buf.npz")
        shutil.copytree(ckpt_dir, legacy_dir)
        legacy = ReplayBuffer.load(buf_path)
        legacy.save(legacy_buf)  # no generation= -> recorded as unknown
        legacy_raised = False
        legacy_msg = ""
        try:
            RL.run_rl_training(num_iterations=1, checkpoint_dir=legacy_dir,
                               buffer_path=legacy_buf, device=device, seed=1,
                               network_preset="small", resume=True, verbose=False, **TINY)
        except RL.ReplayStateError as e:
            legacy_raised = True
            legacy_msg = str(e)
        check("D3. LEGACY BUFFER: a buffer with no generation metadata fails clearly on resume "
              "rather than being guessed at",
              legacy_raised and "no generation metadata" in legacy_msg,
              legacy_msg.replace("\n", " | ")[:180])

        # Capacity mismatch is also caught.
        cap_dir = os.path.join(workdir, "cap_ckpt")
        shutil.copytree(ckpt_dir, cap_dir)
        cap_settings = dict(TINY)
        cap_settings["buffer_capacity"] = TINY["buffer_capacity"] + 500
        cap_raised = False
        try:
            RL.run_rl_training(num_iterations=1, checkpoint_dir=cap_dir, buffer_path=buf_path,
                               device=device, seed=1, network_preset="small",
                               resume=True, verbose=False, **cap_settings)
        except RL.ReplayStateError:
            cap_raised = True
        check("D4. CAPACITY MISMATCH: resuming with a different buffer capacity than the saved "
              "buffer raises rather than silently changing the experience horizon", cap_raised)

        # =============================================================
        # E. CUDA RNG (skipped cleanly when CUDA is unavailable).
        # =============================================================
        if torch.cuda.is_available():
            cuda_ckpt = os.path.join(workdir, "cuda_ckpt.pt")
            cnet = M.build_network("small")
            copt = T.create_optimizer(cnet)
            T.save_training_checkpoint(cuda_ckpt, cnet, copt, step=0, config_snapshot={})
            cpayload = torch.load(cuda_ckpt, map_location="cpu", weights_only=False)
            has_cuda_state = "cuda_rng_state_all" in cpayload
            torch.cuda.manual_seed_all(1234)
            before = torch.cuda.get_rng_state_all()
            torch.cuda.manual_seed_all(4321)
            T.load_training_checkpoint(cuda_ckpt, M.build_network("small"),
                                       T.create_optimizer(M.build_network("small")))
            after = torch.cuda.get_rng_state_all()
            check("E. CUDA RNG: state is saved in the checkpoint and restored on load",
                  has_cuda_state and all(torch.equal(a, b)
                                          for a, b in zip(cpayload["cuda_rng_state_all"], after)))
        else:
            print("[SKIP] E. CUDA RNG state save/restore — no CUDA device available on this "
                  "machine (CPU-only sandbox). The code path is conditional on "
                  "torch.cuda.is_available(); it is NOT exercised here and remains unverified "
                  "on real hardware.")
            check("E-guard. CPU-only path: no CUDA RNG key is written when CUDA is unavailable "
                  "(CPU-only execution is unchanged)",
                  "cuda_rng_state_all" not in payload_n1,
                  "checkpoint has no cuda_rng_state_all key, as expected on a CPU-only machine")

        # =============================================================
        # 13. REPRODUCIBILITY: same seed + same tiny config -> same results.
        # =============================================================
        # discard_truncated_games=False here so every game contributes samples
        # and training is GUARANTEED to run. Without this, an unlucky seed can
        # truncate all games -> 0 samples -> training skipped -> the test
        # compares None == None and passes VACUOUSLY. (That is exactly what an
        # earlier draft of this test did.) A non-vacuity assertion below
        # enforces that training genuinely happened.
        def run_repro(tag):
            d = os.path.join(workdir, f"repro_{tag}")
            b = os.path.join(workdir, f"repro_{tag}.npz")
            n, m = RL.run_rl_training(
                num_iterations=1, checkpoint_dir=d, buffer_path=b, device=device,
                seed=4321, network_preset="small", checkpoint_interval=1,
                resume=False, verbose=False, discard_truncated_games=False, **TINY,
            )
            return n, m[0]

        net_a, ma = run_repro("a")
        net_b, mb = run_repro("b")
        params_equal = all(torch.equal(x, y) for x, y in zip(net_a.parameters(), net_b.parameters()))

        check("13pre. REPRODUCIBILITY test is NON-VACUOUS: both runs actually generated samples "
              "and performed training (so the equality checks below compare real values, "
              "not None == None)",
              ma.training_performed and mb.training_performed
              and ma.selfplay["total_samples_generated"] > 0
              and ma.final_total_loss is not None,
              f"a: {ma.selfplay['total_samples_generated']} samples, "
              f"{ma.training_steps} train steps, final_loss={ma.final_total_loss}")
        check("13. REPRODUCIBILITY: two runs with the same seed and config produce identical "
              "self-play statistics",
              ma.selfplay["total_samples_generated"] == mb.selfplay["total_samples_generated"]
              and ma.selfplay["avg_game_length"] == mb.selfplay["avg_game_length"],
              f"a: {ma.selfplay['total_samples_generated']} samples / "
              f"{ma.selfplay['avg_game_length']} avg plies; "
              f"b: {mb.selfplay['total_samples_generated']} / {mb.selfplay['avg_game_length']}")
        check("13b. REPRODUCIBILITY: two same-seed runs produce bitwise-identical network parameters",
              params_equal)
        check("13c. REPRODUCIBILITY: two same-seed runs produce identical training losses",
              ma.final_total_loss == mb.final_total_loss,
              f"a={ma.final_total_loss}, b={mb.final_total_loss}")

        # =============================================================
        # 16. Basic profiling numbers were captured.
        # =============================================================
        print("-" * 70)
        print("PROFILING (tiny smoke-test settings -- NOT representative of a real run)")
        print("-" * 70)
        print(f"  self-play: {it1.selfplay['selfplay_time_sec']:.2f}s for "
              f"{it1.selfplay['num_games']} games "
              f"({it1.selfplay['avg_time_per_game_sec']:.2f}s/game, "
              f"{it1.selfplay['avg_time_per_move_sec']*1000:.1f} ms/move, "
              f"{it1.selfplay['avg_nn_eval_time_sec']*1000:.2f} ms/NN-eval)")
        print(f"  training:  {it1.train_time_sec:.2f}s for {it1.training_steps} steps "
              f"({it1.train_time_sec/max(it1.training_steps,1)*1000:.1f} ms/step)")
        print(f"  iteration total: {it1.iteration_time_sec:.2f}s")
        check("16. profiling metrics captured (self-play time, training time, per-game, "
              "per-move, NN inference time)",
              it1.selfplay["selfplay_time_sec"] > 0 and it1.iteration_time_sec > 0
              and it1.selfplay["avg_time_per_move_sec"] > 0)

    finally:
        shutil.rmtree(workdir, ignore_errors=True)

    print("=" * 70)
    if FAILURES:
        print(f"RESULT: {len(FAILURES)} FAILURE(S): {FAILURES}")
        sys.exit(1)
    else:
        print("RESULT: ALL PHASE 5 TESTS PASSED")


if __name__ == "__main__":
    main()
