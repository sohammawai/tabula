"""
Phase 3 verification tests: self-play (engine/self_play.py).

Run: python3 scripts/test_phase3.py
"""
import ast
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import chess
import numpy as np
import torch

import config
from engine import board_encoding as be
from engine import model as M
from engine import self_play as SP

FAILURES = []


def check(name, condition, detail=""):
    status = "PASS" if condition else "FAIL"
    print(f"[{status}] {name}" + (f" — {detail}" if detail else ""))
    if not condition:
        FAILURES.append(name)


def main():
    print("=" * 70)
    print("PHASE 3 TESTS")
    print("=" * 70)

    device = torch.device("cpu")

    # -----------------------------------------------------------------
    # 0. Phase 1 + Phase 2 regression (subprocess, so their own sys.exit
    # doesn't affect this script).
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
        for phase_script in ["test_phase1.py", "test_phase2.py"]:
            _env = dict(os.environ, SKIP_NESTED_REGRESSION="1")
            r = subprocess.run(
                [sys.executable, os.path.join(os.path.dirname(__file__), phase_script)],
                capture_output=True, text=True, env=_env,
            )
            check(f"0. {phase_script} regression suite", r.returncode == 0,
                  "all sub-tests passed" if r.returncode == 0 else r.stdout[-3000:])

    torch.manual_seed(config.RANDOM_SEED)
    net = M.build_network("small")
    net.eval()

    # Conservative settings for FAST correctness testing (not tuned for
    # strength — per Phase 3 instructions, this is deliberate).
    TEST_SIMS = 12
    TEST_MAX_PLIES = 50
    TEST_SCHEDULE = [(6, 1.0), (float("inf"), 0.0)]

    # -----------------------------------------------------------------
    # 4 & 17. No Stockfish anywhere in the self-play path (AST-based check on
    # actual import statements, NOT a raw substring grep -- the module
    # docstrings in this codebase explicitly discuss the absence of
    # Stockfish/PGN integration in prose, e.g. "no Stockfish integration",
    # which would falsely trip a naive substring search; what actually
    # matters is whether the code IMPORTS anything Stockfish/PGN-related).
    # -----------------------------------------------------------------
    source_files = [
        os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), p)
        for p in ["engine/self_play.py", "engine/mcts.py", "engine/model.py", "engine/board_encoding.py"]
    ]
    forbidden_import_markers = ["stockfish", "chess.engine", "chess.pgn", "chess.polyglot"]
    violations = []
    for path in source_files:
        with open(path) as f:
            tree = ast.parse(f.read(), filename=path)
        for node in ast.walk(tree):
            imported_names = []
            if isinstance(node, ast.Import):
                imported_names = [n.name for n in node.names]
            elif isinstance(node, ast.ImportFrom):
                if node.module:
                    imported_names = [node.module] + [f"{node.module}.{n.name}" for n in node.names]
            for name in imported_names:
                if any(marker in name.lower() for marker in forbidden_import_markers):
                    violations.append(f"{os.path.basename(path)} imports '{name}'")
    check("4&17. no Stockfish / PGN / opening-book IMPORTS anywhere in the self-play "
          "code path (AST-based check of actual import statements)", not violations, "; ".join(violations))

    modules_before = set(sys.modules.keys())
    check("4&17. importing engine.self_play does not import chess.engine (dynamic check)",
          "chess.engine" not in sys.modules)

    # -----------------------------------------------------------------
    # 1, 2, 3, 6, 7, 8, 9, 10. One full self-play game: termination, legality,
    # validity, shapes, normalization, masking, perspective — using debug info.
    # -----------------------------------------------------------------
    rng = np.random.default_rng(config.RANDOM_SEED)
    # discard_truncated_games=False here: this block is testing SAMPLE
    # STRUCTURE (shapes, sums, masking, perspective), so we want samples
    # regardless of whether this particular game happens to finish
    # naturally within TEST_MAX_PLIES. The DEFAULT discard behavior is
    # tested separately and explicitly below.
    samples, result, stats, debug_info = SP.play_self_play_game(
        net, device, num_simulations=TEST_SIMS, temperature_schedule=TEST_SCHEDULE,
        max_plies=TEST_MAX_PLIES, rng=rng, return_debug_info=True,
        discard_truncated_games=False,
    )

    check("1. self-play game terminates", result.num_plies > 0 and (not result.truncated or result.num_plies == TEST_MAX_PLIES),
          f"num_plies={result.num_plies}, termination={result.termination}, truncated={result.truncated}")
    check("2&3. final board FEN parses and is valid (no illegal move slipped through -- "
          "play_self_play_game itself would have raised RuntimeError otherwise)",
          chess.Board(result.final_fen).is_valid(), f"final_fen={result.final_fen}")
    check("6. policy vectors have shape (4672,) for every sample",
          all(s.policy.shape == (config.ACTION_SPACE_SIZE,) for s in samples),
          f"{len(samples)} samples checked")
    check("7. policy probabilities sum to 1 for every sample",
          all(abs(float(s.policy.sum()) - 1.0) < 1e-5 for s in samples),
          f"max deviation: {max(abs(float(s.policy.sum()) - 1.0) for s in samples):.2e}")
    check("9. at least one legal action has nonzero probability in every sample",
          all((s.policy > 0).sum() >= 1 for s in samples))

    mask_violations = 0
    for s, d in zip(samples, debug_info):
        illegal_mass = s.policy[d["legal_move_mask"] == 0].sum()
        if illegal_mass > 1e-9:
            mask_violations += 1
    check("8. illegal actions have probability 0 (checked against the real legal-move "
          "mask at each recorded ply, not just self-consistency)",
          mask_violations == 0, f"{mask_violations}/{len(samples)} samples had nonzero mass on illegal actions")

    perspective_mismatches = sum(
        1 for s, d in zip(samples, debug_info)
        if s.mover_was_white != (d["mover_color"] == chess.WHITE)
    )
    check("10. canonical states always have the correct perspective "
          "(recorded mover color matches the real board's turn at that ply)",
          perspective_mismatches == 0, f"{perspective_mismatches}/{len(samples)} mismatches")

    check("sample count matches recorded ply count", len(samples) == result.num_plies,
          f"{len(samples)} samples vs {result.num_plies} plies")

    # -----------------------------------------------------------------
    # POLICY TARGET vs MOVE-SELECTION TEMPERATURE: must be independent.
    # The exact example from the correction request: visit counts
    # [70, 20, 10] must produce a stored target of [0.70, 0.20, 0.10],
    # even when move-selection temperature is 0 (which only affects which
    # move gets PLAYED, never the stored target).
    # -----------------------------------------------------------------
    import engine.mcts as MC
    synthetic_root = MC.Node(be.canonical_board(chess.Board())[0], parent=None, prior=1.0)
    synthetic_root.is_expanded = True
    action_ids = [101, 102, 103]
    visit_counts = [70, 20, 10]
    for a, v in zip(action_ids, visit_counts):
        child = MC.Node(chess.Board(), parent=synthetic_root, prior=1.0 / 3)
        child.visit_count = v
        child.is_expanded = True
        synthetic_root.children[a] = child

    target = MC.full_policy_vector(synthetic_root, temperature=1.0)
    expected_target = {101: 0.70, 102: 0.20, 103: 0.10}
    got_target = {a: float(target[a]) for a in action_ids}
    check("POLICY TARGET: raw visit counts [70,20,10] -> stored target [0.70,0.20,0.10] exactly",
          all(abs(got_target[a] - expected_target[a]) < 1e-9 for a in action_ids),
          f"got {got_target}, expected {expected_target}")

    selected_at_temp0 = MC.select_move(synthetic_root, temperature=0)
    check("POLICY TARGET vs SELECTION: temperature=0 move selection is deterministic argmax (101, "
          "the 70-visit child) while the STORED TARGET above remains [0.70,0.20,0.10], NOT one-hot",
          selected_at_temp0 == 101 and not (got_target[101] == 1.0 and got_target[102] == 0.0),
          f"selected={selected_at_temp0}, target={got_target}")

    # Same check via a REAL search (not hand-built stats), to confirm the
    # production self-play code path (not just the primitives) keeps these
    # independent -- pick a ply from the actual game run above that's past
    # the schedule's temperature=0 threshold (ply >= 6 in TEST_SCHEDULE) and
    # confirm its recorded sample is NOT one-hot despite deterministic play.
    late_ply_samples = [s for s in samples if s.ply >= 6]
    non_onehot_late = [s for s in late_ply_samples if int((s.policy > 0).sum()) > 1]
    check("POLICY TARGET vs SELECTION (real self-play data): at least one late-game "
          "(temperature=0 phase) sample has a NON-one-hot stored policy target",
          len(late_ply_samples) == 0 or len(non_onehot_late) > 0,
          f"{len(non_onehot_late)}/{len(late_ply_samples)} late-game samples are non-one-hot "
          f"(0 late-game samples means this game never reached ply 6, which is fine)")

    # -----------------------------------------------------------------
    # MAX-PLY TRUNCATION: default behavior discards samples; opt-out keeps them.
    # Force truncation with a tiny max_plies that a real game essentially
    # cannot naturally complete within.
    # -----------------------------------------------------------------
    trunc_rng = np.random.default_rng(config.RANDOM_SEED + 1)
    trunc_samples_default, trunc_result_default, _ = SP.play_self_play_game(
        net, device, num_simulations=TEST_SIMS, temperature_schedule=TEST_SCHEDULE,
        max_plies=5, rng=trunc_rng,  # discard_truncated_games defaults to True
    )
    check("TRUNCATION (default): a game that hits max_plies is marked truncated=True",
          trunc_result_default.truncated and trunc_result_default.num_plies == 5,
          f"truncated={trunc_result_default.truncated}, num_plies={trunc_result_default.num_plies}")
    check("TRUNCATION (default): samples are DISCARDED (empty list) for a truncated game, "
          "NOT scored as z=0 draws",
          trunc_samples_default == [],
          f"got {len(trunc_samples_default)} samples, expected 0")

    trunc_rng_2 = np.random.default_rng(config.RANDOM_SEED + 1)
    trunc_samples_optout, trunc_result_optout, _ = SP.play_self_play_game(
        net, device, num_simulations=TEST_SIMS, temperature_schedule=TEST_SCHEDULE,
        max_plies=5, rng=trunc_rng_2, discard_truncated_games=False,
    )
    check("TRUNCATION (opt-out): discard_truncated_games=False still produces samples "
          "for a truncated game (explicit override works)",
          trunc_result_optout.truncated and len(trunc_samples_optout) == 5,
          f"truncated={trunc_result_optout.truncated}, num_samples={len(trunc_samples_optout)}")

    # A naturally-terminating game (from the Fool's-mate-style short game
    # tested later, or any game that finishes before max_plies) must NOT be
    # discarded regardless of the flag -- discard only applies to truncation.
    check("TRUNCATION: does not affect naturally-terminated games (samples from the earlier "
          "structural-test game, which we ran with discard_truncated_games=False, are present "
          "whenever result.truncated is False)",
          result.truncated or len(samples) == result.num_plies,
          f"result.truncated={result.truncated}, len(samples)={len(samples)}")

    # -----------------------------------------------------------------
    # 11, 12, 13. Value targets via assign_values, directly and exactly.
    # -----------------------------------------------------------------
    fake_state = np.zeros((config.NUM_INPUT_PLANES, 8, 8), dtype=np.float32)
    fake_policy = np.zeros(config.ACTION_SPACE_SIZE, dtype=np.float32)
    fake_policy[0] = 1.0
    synthetic_records = [
        (fake_state, fake_policy, chess.WHITE),   # ply 0: White to move
        (fake_state, fake_policy, chess.BLACK),   # ply 1: Black to move
        (fake_state, fake_policy, chess.WHITE),   # ply 2: White to move
        (fake_state, fake_policy, chess.BLACK),   # ply 3: Black to move
    ]

    white_win_samples = SP.assign_values(synthetic_records, winner=chess.WHITE)
    check("11. White-win value targets: White-to-move samples get z=+1, Black-to-move get z=-1",
          [s.value for s in white_win_samples] == [1.0, -1.0, 1.0, -1.0],
          f"got {[s.value for s in white_win_samples]}")

    black_win_samples = SP.assign_values(synthetic_records, winner=chess.BLACK)
    check("12. Black-win value targets: Black-to-move samples get z=+1, White-to-move get z=-1",
          [s.value for s in black_win_samples] == [-1.0, 1.0, -1.0, 1.0],
          f"got {[s.value for s in black_win_samples]}")

    draw_samples = SP.assign_values(synthetic_records, winner=None)
    check("13. Draw value targets: every sample gets z=0.0 regardless of mover",
          all(s.value == 0.0 for s in draw_samples),
          f"got {[s.value for s in draw_samples]}")

    # -----------------------------------------------------------------
    # 14. Deliberately constructed short game with a KNOWN outcome (Fool's
    # mate: White is checkmated by Black on move 2 -- fastest possible
    # checkmate, 4 plies). Built via real python-chess moves, NOT self-play/
    # MCTS, so the test is independent of search randomness. Records are
    # built the same way play_self_play_game does (state before each move,
    # tagged with the mover at that ply), then run through the SAME
    # assign_values function used in production.
    # -----------------------------------------------------------------
    foolsmate_board = chess.Board()
    foolsmate_moves = ["f3", "e5", "g4", "Qh4#"]
    foolsmate_records = []
    expected_movers = [chess.WHITE, chess.BLACK, chess.WHITE, chess.BLACK]
    for i, san in enumerate(foolsmate_moves):
        canon, mirrored = be.canonical_board(foolsmate_board)
        state = be.encode_board(canon)
        dummy_policy = np.zeros(config.ACTION_SPACE_SIZE, dtype=np.float32)
        dummy_policy[0] = 1.0
        mover_color = foolsmate_board.turn
        foolsmate_records.append((state, dummy_policy, mover_color))
        foolsmate_board.push_san(san)
    check("14a. Fool's mate fixture: recorded movers alternate White/Black/White/Black as expected",
          [mc for (_, _, mc) in foolsmate_records] == expected_movers,
          f"got {[mc for (_, _, mc) in foolsmate_records]}")
    check("14b. Fool's mate fixture: game actually ends in checkmate with Black winning",
          foolsmate_board.is_checkmate() and foolsmate_board.outcome(claim_draw=True).winner == chess.BLACK)

    foolsmate_samples = SP.assign_values(foolsmate_records, winner=chess.BLACK)
    expected_values = [-1.0, 1.0, -1.0, 1.0]  # White-to-move plies lose (-1), Black-to-move plies win (+1)
    check("14c. SHORT DETERMINISTIC TEST GAME: exact value target assigned to every recorded "
          "position in a known, hand-verified game outcome (Fool's mate, Black wins)",
          [s.value for s in foolsmate_samples] == expected_values,
          f"got {[s.value for s in foolsmate_samples]}, expected {expected_values}")

    # -----------------------------------------------------------------
    # 15. Repetition detected using the REAL board (same call the self-play
    # loop actually uses: board.outcome(claim_draw=True)).
    # -----------------------------------------------------------------
    rep_board = chess.Board()
    for san in ["Nf3", "Nf6", "Ng1", "Ng8", "Nf3", "Nf6", "Ng1", "Ng8"]:
        rep_board.push_san(san)
    rep_outcome = rep_board.outcome(claim_draw=True)
    check("15. threefold repetition correctly detected via the real board's full history",
          rep_outcome is not None and rep_outcome.termination == chess.Termination.THREEFOLD_REPETITION,
          f"outcome={rep_outcome}")
    # Confirm this genuinely depends on history: the exact mechanism MCTS
    # children use (board.copy(stack=False), see engine/mcts.py _expand)
    # drops move history regardless of whose turn it is, so the SAME
    # position, copied that way, fails to detect the repetition -- this is
    # exactly the Phase 2-documented limitation this module is designed
    # around, verified concretely against the real code path rather than
    # just asserted in a docstring. (Note: canonical_board() itself is NOT
    # the right thing to test here -- when the position already has White
    # to move, as it does here, canonical_board is a no-op that returns the
    # original board object with FULL history intact; the history loss
    # specifically comes from copy(stack=False), used for every MCTS child
    # regardless of color, which is what's tested below.)
    stack_dropped_rep = rep_board.copy(stack=False)
    stack_dropped_outcome = stack_dropped_rep.outcome(claim_draw=True)
    check("15b. (contrast) the SAME position via copy(stack=False) -- exactly what MCTS "
          "uses for every child node -- does NOT detect the repetition, confirming MCTS "
          "genuinely can't do this alone and the self-play controller must use the real board",
          stack_dropped_outcome is None or stack_dropped_outcome.termination != chess.Termination.THREEFOLD_REPETITION,
          f"outcome after copy(stack=False)={stack_dropped_outcome}")

    # -----------------------------------------------------------------
    # 16. Fifty-move rule via the real board.
    # -----------------------------------------------------------------
    fifty_board = chess.Board("8/8/8/4k3/8/4K3/4P3/8 w - - 100 60")
    fifty_outcome = fifty_board.outcome(claim_draw=True)
    check("16. fifty-move rule correctly detected via the real board",
          fifty_outcome is not None and fifty_outcome.termination == chess.Termination.FIFTY_MOVES,
          f"outcome={fifty_outcome}")

    # -----------------------------------------------------------------
    # 18. Reproducibility with a seed: identical net + identical seeded rng
    # -> identical game (moves, result, and every sample's policy/value).
    # -----------------------------------------------------------------
    torch.manual_seed(777)
    net_a = M.build_network("small"); net_a.eval()
    torch.manual_seed(777)
    net_b = M.build_network("small"); net_b.eval()

    rng_a = np.random.default_rng(2024)
    rng_b = np.random.default_rng(2024)
    samples_a, result_a, _ = SP.play_self_play_game(
        net_a, device, num_simulations=8, temperature_schedule=[(4, 1.0), (float("inf"), 0.0)],
        max_plies=20, rng=rng_a,
    )
    samples_b, result_b, _ = SP.play_self_play_game(
        net_b, device, num_simulations=8, temperature_schedule=[(4, 1.0), (float("inf"), 0.0)],
        max_plies=20, rng=rng_b,
    )
    check("18. reproducibility: same seed -> identical game result",
          result_a.final_fen == result_b.final_fen and result_a.termination == result_b.termination,
          f"a: {result_a.final_fen} ({result_a.termination}); b: {result_b.final_fen} ({result_b.termination})")
    check("18b. reproducibility: same seed -> identical sample count and values",
          len(samples_a) == len(samples_b) and [s.value for s in samples_a] == [s.value for s in samples_b])
    check("18c. reproducibility: same seed -> bitwise-identical policy vectors and states",
          all(np.array_equal(a.policy, b.policy) and np.array_equal(a.canonical_state, b.canonical_state)
              for a, b in zip(samples_a, samples_b)))

    # rng requirement enforced (no silent non-determinism)
    def _raises(fn):
        try:
            fn()
            return False
        except ValueError:
            return True
    check("play_self_play_game requires an rng (raises without one)",
          _raises(lambda: SP.play_self_play_game(net, device, num_simulations=1, max_plies=1)))

    # -----------------------------------------------------------------
    # PERFORMANCE MEASUREMENT (not pass/fail -- reported for the record).
    # A handful of short games with conservative settings, per instructions
    # not to run anything large yet.
    # -----------------------------------------------------------------
    print("-" * 70)
    print("PERFORMANCE MEASUREMENT (conservative settings, small sample)")
    print("-" * 70)
    n_perf_games = 3
    perf_sims = 25
    perf_schedule = [(10, 1.0), (float("inf"), 0.0)]
    perf_max_plies = 80
    perf_rng = np.random.default_rng(999)
    all_stats = []
    for i in range(n_perf_games):
        _s, r, st = SP.play_self_play_game(
            net, device, num_simulations=perf_sims, temperature_schedule=perf_schedule,
            max_plies=perf_max_plies, rng=perf_rng,
        )
        all_stats.append((r, st))
        print(f"  game {i+1}: {r.num_plies} plies, {st.total_time_sec:.2f}s total, "
              f"{st.avg_time_per_move_sec*1000:.1f} ms/move avg, "
              f"{st.num_nn_evals} NN evals, {st.avg_nn_eval_time_sec*1000:.2f} ms/eval avg, "
              f"result={r.termination}({r.winner})")

    avg_plies = sum(r.num_plies for r, st in all_stats) / n_perf_games
    avg_game_time = sum(st.total_time_sec for r, st in all_stats) / n_perf_games
    avg_move_time = sum(st.avg_time_per_move_sec for r, st in all_stats) / n_perf_games
    avg_eval_time = sum(st.avg_nn_eval_time_sec for r, st in all_stats) / n_perf_games
    games_per_hour = 3600.0 / avg_game_time if avg_game_time > 0 else float("inf")
    print(f"  AVERAGES over {n_perf_games} games: {avg_plies:.1f} plies/game, "
          f"{avg_game_time:.2f}s/game, {avg_move_time*1000:.1f} ms/move, "
          f"{avg_eval_time*1000:.3f} ms/NN-eval, {perf_sims} simulations/move")
    print(f"  ESTIMATED throughput at these (conservative, untuned) settings: "
          f"~{games_per_hour:.1f} games/hour on THIS sandbox machine (single process, no batching)")
    print("  NOTE: this is a correctness-phase measurement on sandbox hardware, not a claim "
          "about the user's laptop or about tuned/optimized throughput (Phase 7).")
    check("performance measurement completed and produced sane (positive, finite) numbers",
          avg_plies > 0 and avg_game_time > 0 and avg_move_time > 0)

    print("=" * 70)
    if FAILURES:
        print(f"RESULT: {len(FAILURES)} FAILURE(S): {FAILURES}")
        sys.exit(1)
    else:
        print("RESULT: ALL PHASE 3 TESTS PASSED")


if __name__ == "__main__":
    main()
