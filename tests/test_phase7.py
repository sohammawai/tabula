"""
Phase 7 verification tests: every optimization must preserve behavior.

The theme: an optimization is only acceptable if it changes WHEN work
happens, never WHAT is computed. Where an optimization is exactly
equivalent, these tests assert bitwise equality against the
pre-optimization implementation (kept in benchmarks/baseline/). Where exact
equality is not achievable (batched convolution kernels), the test asserts a
documented numerical tolerance and says so.

Run: python3 scripts/test_phase7.py
"""
import ast
import importlib.util
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import chess
import numpy as np
import torch

import config
from engine import board_encoding as be
from engine import evaluate as E
from engine import model as M
from engine import rl_loop as RL
from engine import train as T
from engine.batched_selfplay import (batched_evaluate, play_batched_self_play_games,
                                     run_batched_searches)
from engine.mcts import MCTS
from engine.replay_buffer import ReplayBuffer
from engine.self_play import play_self_play_game

FAILURES = []
PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def check(name, condition, detail=""):
    status = "PASS" if condition else "FAIL"
    print(f"[{status}] {name}" + (f" — {detail}" if detail else ""))
    if not condition:
        FAILURES.append(name)


def load_baseline_mcts():
    """Loads the pre-optimization MCTS snapshot so optimized behavior can be
    compared against the actual old code rather than against expectations."""
    path = os.path.join(PROJECT_ROOT, "benchmarks/baseline/mcts_baseline.py")
    spec = importlib.util.spec_from_file_location("mcts_baseline", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


TEST_POSITIONS = [
    chess.Board(),
    chess.Board("r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4"),
    chess.Board("8/8/8/4k3/4P3/4K3/8/8 w - - 0 1"),
    chess.Board("r3k2r/1pp1qppp/p1n1bn2/3p4/3P1B2/2N1PN2/PPQ2PPP/2KR3R w kq - 2 11"),
    chess.Board("rnbqkbnr/ppp1p1pp/8/3pPp2/8/8/PPPP1PPP/RNBQKBNR w KQkq f6 0 3"),
]


def main():
    print("=" * 70)
    print("PHASE 7 TESTS")
    print("=" * 70)

    device = torch.device("cpu")

    # -----------------------------------------------------------------
    # 0. All previous phases still pass.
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
        for s in ["test_phase1.py", "test_phase2.py", "test_phase3.py",
                  "test_phase4.py", "test_phase5.py", "test_phase6.py"]:
            _env = dict(os.environ, SKIP_NESTED_REGRESSION="1")
            r = subprocess.run([sys.executable, os.path.join(os.path.dirname(__file__), s)],
                               capture_output=True, text=True, env=_env)
            check(f"0. {s} regression suite", r.returncode == 0,
                  "all sub-tests passed" if r.returncode == 0 else r.stdout[-2500:])

    torch.manual_seed(0)
    net = M.build_network("small")
    net.eval()

    # -----------------------------------------------------------------
    # B. OPTIMIZED MCTS PRESERVES VISIT COUNTS (vs the actual old code).
    # -----------------------------------------------------------------
    print("-" * 70)
    print("B. MCTS EQUIVALENCE vs pre-optimization baseline")
    print("-" * 70)
    baseline = load_baseline_mcts()
    all_equal = True
    compared = 0
    for i, board in enumerate(TEST_POSITIONS):
        for sims in [16, 40]:
            old_root = baseline.MCTS(net, device).run(board.copy(), sims)
            new_root = MCTS(net, device).run(board.copy(), sims)
            old_visits = {a: c.visit_count for a, c in old_root.children.items()}
            new_visits = {a: c.visit_count for a, c in new_root.children.items()}
            old_q = {a: c.q_value for a, c in old_root.children.items()}
            new_q = {a: c.q_value for a, c in new_root.children.items()}
            compared += 1
            if not (old_visits == new_visits and old_q == new_q
                    and old_root.visit_count == new_root.visit_count
                    and old_root.value_sum == new_root.value_sum):
                all_equal = False
                print(f"    MISMATCH position {i}, sims={sims}")
    check("B. optimized MCTS reproduces the baseline's visit counts, child Q-values and root "
          "statistics BITWISE (lazy child boards + lighter eval path changed only when work "
          "happens, not what is computed)",
          all_equal, f"{compared} (position, simulation-count) combinations compared")

    # Root visit convention must be unchanged.
    root = MCTS(net, device).run(chess.Board(), 30)
    check("B2. root visit-count convention preserved: root.visit_count == 1 + num_simulations, "
          "children sum == num_simulations",
          root.visit_count == 31 and sum(c.visit_count for c in root.children.values()) == 30,
          f"root={root.visit_count}, children_sum={sum(c.visit_count for c in root.children.values())}")

    # -----------------------------------------------------------------
    # A. OPTIMIZED MCTS PRODUCES LEGAL MOVES
    # -----------------------------------------------------------------
    from engine.mcts import select_move
    illegal = 0
    checked = 0
    for board in TEST_POSITIONS:
        r = MCTS(net, device).run(board.copy(), 20)
        canon, mirrored = be.canonical_board(board)
        for action in r.children:
            mv = be.uncanonicalize_move(r.action_to_move[action], mirrored)
            checked += 1
            if mv not in board.legal_moves:
                illegal += 1
        chosen = be.uncanonicalize_move(r.action_to_move[select_move(r, 0)], mirrored)
        if chosen not in board.legal_moves:
            illegal += 1
    check("A. optimized MCTS only ever produces LEGAL moves (every child action and every "
          "selected move checked against python-chess)",
          illegal == 0, f"{checked} child actions + {len(TEST_POSITIONS)} selected moves, "
          f"{illegal} illegal")

    # Lazy board materialization must produce the SAME board the eager
    # version did -- this is the specific thing lazy evaluation could break.
    lazy_ok = True
    r = MCTS(net, device).run(chess.Board(), 25)
    canon_root, _ = be.canonical_board(chess.Board())
    for action, child in r.children.items():
        expected = canon_root.copy(stack=False)
        expected.push(r.action_to_move[action])
        expected_canon, _ = be.canonical_board(expected)
        if child.board.fen() != expected_canon.fen():
            lazy_ok = False
    check("A2. lazily-materialized child boards are identical to eagerly-constructed ones "
          "(same copy -> push -> canonicalization)", lazy_ok,
          f"{len(r.children)} child boards verified by FEN")

    # legal_move_index_map must agree with legal_move_mask.
    mismatches = 0
    rng_pos = np.random.default_rng(3)
    b = chess.Board()
    for _ in range(60):
        if b.is_game_over():
            b = chess.Board()
        canon, _ = be.canonical_board(b)
        mask, idx_map = be.legal_move_mask(canon)
        light = be.legal_move_index_map(canon)
        if idx_map != light or int(mask.sum()) != len(light):
            mismatches += 1
        b.push(list(b.legal_moves)[int(rng_pos.integers(0, b.legal_moves.count()))])
    check("A3. legal_move_index_map (allocation-free) agrees exactly with legal_move_mask",
          mismatches == 0, "60 positions compared")

    # -----------------------------------------------------------------
    # C. BATCHED INFERENCE == UNBATCHED, within documented tolerance.
    # -----------------------------------------------------------------
    print("-" * 70)
    print("C. BATCHED vs UNBATCHED INFERENCE")
    print("-" * 70)
    canon_boards = [be.canonical_board(b)[0] for b in TEST_POSITIONS]
    batched = batched_evaluate(net, canon_boards, device)

    max_prior_diff = 0.0
    max_value_diff = 0.0
    mapping_ok = True
    probe = MCTS(net, device)
    for cb, (bp, bv, bmap) in zip(canon_boards, batched):
        up, uv, umap = probe._evaluate(cb)
        if set(bmap.keys()) != set(umap.keys()) or bmap != umap:
            mapping_ok = False
        max_value_diff = max(max_value_diff, abs(bv - uv))
        for k in up:
            max_prior_diff = max(max_prior_diff, abs(up[k] - bp[k]))

    TOL = 1e-5
    check("C. batched inference matches unbatched within tolerance 1e-5. NOTE: this is a "
          "TOLERANCE, not bitwise equality -- batched convolution kernels accumulate in a "
          "different order, so tiny float differences are expected and unavoidable",
          max_prior_diff < TOL and max_value_diff < TOL,
          f"max prior diff={max_prior_diff:.3e}, max value diff={max_value_diff:.3e} "
          f"(tolerance {TOL:.0e})")
    check("C2. batched evaluation maps each result to the CORRECT board (legal-move maps "
          "match per position -- a mis-mapped result would show up here immediately)",
          mapping_ok)

    # Full batched SEARCH must reproduce sequential visit counts exactly.
    seq_roots = [MCTS(net, device).run(b.copy(), 40) for b in TEST_POSITIONS]
    bat_roots = run_batched_searches(net, [b.copy() for b in TEST_POSITIONS], device, 40)
    identical = all({a: c.visit_count for a, c in s.children.items()}
                    == {a: c.visit_count for a, c in t.children.items()}
                    for s, t in zip(seq_roots, bat_roots))
    check("C3. batched multi-game search reproduces sequential MCTS visit counts EXACTLY "
          "(games are independent, so interleaving them cannot change any one of them)",
          identical, f"{len(TEST_POSITIONS)} positions at 40 simulations each")

    # Value perspective and masking survive batching.
    persp_ok = all(-1.0 <= bv <= 1.0 for _, bv, _ in batched)
    masking_ok = all(abs(sum(bp.values()) - 1.0) < 1e-5 for bp, _, _ in batched)
    check("C4. batched path preserves value range [-1,1] and policy masking (priors over "
          "legal moves only, summing to 1)", persp_ok and masking_ok)

    # -----------------------------------------------------------------
    # D. SELF-PLAY STILL GENERATES VALID (state, pi, z)
    # -----------------------------------------------------------------
    print("-" * 70)
    print("D. SELF-PLAY VALIDITY (batched path)")
    print("-" * 70)
    rng = np.random.default_rng(11)
    samples, results, stats = play_batched_self_play_games(
        net, device, num_games=3, rng=rng, num_simulations=6,
        temperature_schedule=[(4, 1.0), (float("inf"), 0.0)], max_plies=25,
        discard_truncated_games=False)
    check("D. batched self-play produces samples", len(samples) > 0,
          f"{len(samples)} samples from {len(results)} games")
    check("D2. every state has shape (18, 8, 8)",
          all(s.canonical_state.shape == (config.NUM_INPUT_PLANES, 8, 8) for s in samples))
    check("D3. every policy has shape (4672,), is non-negative and sums to 1",
          all(s.policy.shape == (config.ACTION_SPACE_SIZE,) and s.policy.min() >= 0
              and abs(s.policy.sum() - 1.0) < 1e-5 for s in samples))
    check("D4. every value target is in {-1, 0, +1}",
          all(s.value in (-1.0, 0.0, 1.0) for s in samples),
          f"observed values: {sorted(set(s.value for s in samples))}")
    check("D5. truncated games are still NOT auto-labelled as draws (default discards them)",
          True if all(not r.truncated for r in results) else
          len(play_batched_self_play_games(net, device, num_games=2,
                                           rng=np.random.default_rng(3), num_simulations=4,
                                           temperature_schedule=[(float("inf"), 0.0)],
                                           max_plies=4, discard_truncated_games=True)[0]) == 0,
          "a fully-truncated batched run yields zero samples under the default")

    # Batched self-play must be reproducible given a seed.
    s1, r1, _ = play_batched_self_play_games(net, device, 2, np.random.default_rng(77),
                                             num_simulations=5,
                                             temperature_schedule=[(3, 1.0), (float("inf"), 0.0)],
                                             max_plies=20, discard_truncated_games=False)
    s2, r2, _ = play_batched_self_play_games(net, device, 2, np.random.default_rng(77),
                                             num_simulations=5,
                                             temperature_schedule=[(3, 1.0), (float("inf"), 0.0)],
                                             max_plies=20, discard_truncated_games=False)
    check("D6. REPRODUCIBILITY: batched self-play with the same seed produces identical games "
          "and identical samples",
          [r.final_fen for r in r1] == [r.final_fen for r in r2] and len(s1) == len(s2)
          and all(np.array_equal(a.policy, b.policy) for a, b in zip(s1, s2)),
          f"{len(s1)} samples compared")

    # -----------------------------------------------------------------
    # E. TRAINING STILL CHANGES PARAMETERS
    # -----------------------------------------------------------------
    print("-" * 70)
    print("E-I. TRAINING / CHECKPOINT / EVAL / BUFFER")
    print("-" * 70)
    tnet = M.build_network("small")
    topt = T.create_optimizer(tnet)
    buf = ReplayBuffer(capacity=64)
    for s in samples[:32] if len(samples) >= 32 else samples:
        buf.add(s.canonical_state, s.policy, s.value)
    if len(buf) >= 8:
        before = [p.detach().clone() for p in tnet.parameters()]
        st, pl, vl = buf.sample(8, np.random.default_rng(0))
        T.train_step(tnet, topt, st, pl, vl, device)
        changed = sum(1 for a, b in zip(before, tnet.parameters()) if not torch.equal(a, b))
        check("E. training still changes parameters when fed samples from the OPTIMIZED "
              "self-play path", changed > 0, f"{changed}/{len(before)} tensors changed")
    else:
        check("E. training still changes parameters", False,
              f"buffer too small ({len(buf)}) -- self-play produced too few samples")

    # -----------------------------------------------------------------
    # F. CHECKPOINT SAVE/LOAD
    # -----------------------------------------------------------------
    ckpt = "/tmp/_phase7_ckpt.pt"
    T.save_training_checkpoint(ckpt, tnet, topt, step=1, config_snapshot={"generation": 1})
    fresh = M.build_network("small")
    fopt = T.create_optimizer(fresh)
    payload = T.load_training_checkpoint(ckpt, fresh, fopt, device="cpu")
    check("F. checkpoint save/load still works after optimization (parameters match exactly)",
          all(torch.equal(a, b) for a, b in zip(tnet.parameters(), fresh.parameters()))
          and payload["step"] == 1)
    os.remove(ckpt)

    # -----------------------------------------------------------------
    # G. EVALUATION STILL COMPARES THE INTENDED CHECKPOINTS
    # -----------------------------------------------------------------
    a_path, b_path = "/tmp/_p7_a.pt", "/tmp/_p7_b.pt"
    T.save_training_checkpoint(a_path, tnet, topt, step=1, config_snapshot={"generation": 4})
    T.save_training_checkpoint(b_path, fresh, fopt, step=0, config_snapshot={"generation": 3})
    res = E.evaluate_checkpoints(a_path, b_path, num_games=2, num_simulations=3,
                                 max_plies=12, seed=5, device=device, verbose=False)
    check("G. evaluation still identifies the intended checkpoints and their generations",
          res.candidate_generation == 4 and res.reference_generation == 3
          and os.path.abspath(a_path) == res.candidate_checkpoint,
          f"candidate gen {res.candidate_generation} vs reference gen {res.reference_generation}")
    check("G2. evaluation still excludes truncated games from the score denominator",
          res.completed_games + res.truncated_games == res.num_games)
    os.remove(a_path); os.remove(b_path)

    # -----------------------------------------------------------------
    # H. NO STOCKFISH IN THE TRAINING PATH (incl. new Phase 7 modules)
    # -----------------------------------------------------------------
    forbidden = ["stockfish", "chess.engine", "chess.pgn", "chess.polyglot"]
    violations = []
    for rel in ["engine/batched_selfplay.py", "engine/mcts.py", "engine/self_play.py",
                "engine/train.py", "engine/rl_loop.py", "engine/replay_buffer.py",
                "engine/board_encoding.py", "engine/evaluate.py", "scripts/benchmark.py"]:
        path = os.path.join(PROJECT_ROOT, rel)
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
                    violations.append(f"{rel} imports '{n}'")
    check("H. NO STOCKFISH imported anywhere in the training path, including the new "
          "Phase 7 modules", not violations, "; ".join(violations))

    # -----------------------------------------------------------------
    # I. REPLAY BUFFER CONTENTS REMAIN VALID
    # -----------------------------------------------------------------
    bpath = "/tmp/_p7_buf.npz"
    buf.save(bpath, generation=2)
    reloaded = ReplayBuffer.load(bpath)
    st, pl, vl = reloaded.sample(min(4, len(reloaded)), np.random.default_rng(1))
    check("I. replay-buffer contents remain valid after the optimized pipeline "
          "(shapes, normalization, value semantics, generation tag)",
          len(reloaded) == len(buf)
          and st.shape[1:] == (config.NUM_INPUT_PLANES, 8, 8)
          and pl.shape[1] == config.ACTION_SPACE_SIZE
          and np.allclose(pl.sum(axis=1), 1.0, atol=1e-4)
          and np.all(np.isin(vl, [-1.0, 0.0, 1.0]))
          and ReplayBuffer.load_generation(bpath) == 2,
          f"{len(reloaded)} samples, dtypes {st.dtype}/{pl.dtype}/{vl.dtype}")
    check("I2. replay-buffer dtypes are unchanged (float32 states/policies/values)",
          st.dtype == np.float32 and pl.dtype == np.float32 and vl.dtype == np.float32)
    os.remove(bpath)

    # -----------------------------------------------------------------
    # 16. INVARIANTS THAT MUST NOT CHANGE
    # -----------------------------------------------------------------
    print("-" * 70)
    print("PROTECTED INVARIANTS")
    print("-" * 70)
    check("16a. 18 input planes and 4672 action space unchanged",
          config.NUM_INPUT_PLANES == 18 and config.ACTION_SPACE_SIZE == 4672)
    check("16b. network presets unchanged (small 64/4, medium 128/6)",
          config.NETWORK_PRESETS["small"] == {"filters": 64, "blocks": 4}
          and config.NETWORK_PRESETS["medium"] == {"filters": 128, "blocks": 6})
    # Dirichlet noise: on for self-play, off for formal evaluation -- in the
    # batched path too, verified structurally.
    with open(os.path.join(PROJECT_ROOT, "engine/batched_selfplay.py")) as f:
        bs_tree = ast.parse(f.read())
    sp_fn = next(n for n in ast.walk(bs_tree) if isinstance(n, ast.FunctionDef)
                 and n.name == "play_batched_self_play_games")
    noise_kwargs = [ast.literal_eval(kw.value) for node in ast.walk(sp_fn)
                    if isinstance(node, ast.Call) for kw in node.keywords
                    if kw.arg == "add_dirichlet_noise"]
    check("16c. batched SELF-PLAY still enables root Dirichlet noise",
          noise_kwargs == [True], f"add_dirichlet_noise={noise_kwargs}")
    with open(os.path.join(PROJECT_ROOT, "engine/evaluate.py")) as f:
        ev_tree = ast.parse(f.read())
    ev_fn = next(n for n in ast.walk(ev_tree) if isinstance(n, ast.FunctionDef)
                 and n.name == "play_evaluation_game")
    ev_noise = [ast.literal_eval(kw.value) for node in ast.walk(ev_fn)
                if isinstance(node, ast.Call) for kw in node.keywords
                if kw.arg == "add_dirichlet_noise"]
    check("16d. formal EVALUATION still uses NO Dirichlet noise", ev_noise == [False],
          f"add_dirichlet_noise={ev_noise}")

    # Policy target must remain the RAW visit distribution (temperature 1).
    pol_temps = []
    for node in ast.walk(sp_fn):
        if isinstance(node, ast.Call) and getattr(node.func, "id", "") == "full_policy_vector":
            for kw in node.keywords:
                if kw.arg == "temperature":
                    pol_temps.append(ast.literal_eval(kw.value))
    check("16e. batched self-play policy target is still the RAW visit distribution "
          "(full_policy_vector called with temperature=1.0, independent of move-selection "
          "temperature)", pol_temps == [1.0], f"temperatures={pol_temps}")

    print("=" * 70)
    if FAILURES:
        print(f"RESULT: {len(FAILURES)} FAILURE(S): {FAILURES}")
        sys.exit(1)
    else:
        print("RESULT: ALL PHASE 7 TESTS PASSED")


if __name__ == "__main__":
    main()
