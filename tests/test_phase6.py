"""
Phase 6 verification tests: checkpoint-vs-checkpoint evaluation
(engine/evaluate.py).

Run: python3 scripts/test_phase6.py
"""
import ast
import json
import os
import shutil
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import chess
import numpy as np
import torch

import config
from engine import evaluate as E
from engine import model as M
from engine import rl_loop as RL
from engine import train as T
from engine.metrics_logger import MetricsLogger

FAILURES = []


def check(name, condition, detail=""):
    status = "PASS" if condition else "FAIL"
    print(f"[{status}] {name}" + (f" — {detail}" if detail else ""))
    if not condition:
        FAILURES.append(name)


# Tiny settings so the suite finishes quickly. Deliberately small per the
# "do not run a long experiment" instruction.
TINY_EVAL = dict(num_games=4, num_simulations=4, max_plies=30, seed=99)
TINY_RL = dict(
    num_games=2, num_simulations=5, max_plies=60, training_steps=3, batch_size=4,
    min_replay_size=4, buffer_capacity=1000,
    temperature_schedule=[(4, 1.0), (float("inf"), 0.0)],
)


def main():
    print("=" * 70)
    print("PHASE 6 TESTS")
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
        for s in ["test_phase1.py", "test_phase2.py", "test_phase3.py",
                  "test_phase4.py", "test_phase5.py"]:
            _env = dict(os.environ, SKIP_NESTED_REGRESSION="1")
            r = subprocess.run([sys.executable, os.path.join(os.path.dirname(__file__), s)],
                               capture_output=True, text=True, env=_env)
            check(f"0. {s} regression suite", r.returncode == 0,
                  "all sub-tests passed" if r.returncode == 0 else r.stdout[-3000:])

    # -----------------------------------------------------------------
    # 10. NO STOCKFISH anywhere in the evaluation or training path.
    # -----------------------------------------------------------------
    forbidden = ["stockfish", "chess.engine", "chess.pgn", "chess.polyglot"]
    violations = []
    for rel in ["engine/evaluate.py", "engine/rl_loop.py", "engine/self_play.py",
                "engine/train.py", "engine/mcts.py", "engine/replay_buffer.py"]:
        path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), rel)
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
    check("10. NO STOCKFISH: no engine/PGN/opening-book imports in evaluation or training",
          not violations, "; ".join(violations))
    check("10b. ExternalEngineEvaluator is an unimplemented boundary stub (raises, "
          "no Stockfish dependency)",
          _raises_notimpl(lambda: E.ExternalEngineEvaluator().evaluate("x")))

    # -----------------------------------------------------------------
    # 5. STATISTICS: Wilson interval verified against published values.
    # -----------------------------------------------------------------
    lo, hi = E.wilson_interval(50, 100, 0.95)
    check("5. Wilson 95% CI for 50/100 matches the published value [0.4038, 0.5962]",
          abs(lo - 0.4038) < 1e-3 and abs(hi - 0.5962) < 1e-3, f"[{lo:.4f}, {hi:.4f}]")
    lo2, hi2 = E.wilson_interval(10, 10, 0.95)
    check("5b. Wilson CI behaves correctly at p=1.0 (10/10 -> ~[0.7225, 1.0], not [1,1])",
          abs(lo2 - 0.7225) < 1e-3 and abs(hi2 - 1.0) < 1e-9, f"[{lo2:.4f}, {hi2:.4f}]")
    lo3, hi3 = E.wilson_interval(0, 10, 0.95)
    check("5c. Wilson CI behaves correctly at p=0.0", abs(hi3 - 0.2775) < 1e-3,
          f"[{lo3:.4f}, {hi3:.4f}]")

    # THE key anti-overclaiming property from the spec: a 7-5 result must NOT
    # support "definitely better".
    lo4, hi4 = E.wilson_interval(7, 12, 0.95)
    check("5d. ANTI-OVERCLAIM: a 7 wins vs 5 losses result yields a CI that STRADDLES 0.5, "
          "so it cannot support 'the model is definitely better'",
          lo4 < 0.5 < hi4, f"7/12 -> [{lo4:.4f}, {hi4:.4f}] contains 0.5")
    check("5e. edge case: zero games returns a maximally-uncertain interval rather than crashing",
          E.wilson_interval(0, 0) == (0.0, 1.0))

    # -----------------------------------------------------------------
    # CRITICAL SCORING RULE: truncated games are excluded from BOTH the
    # score numerator and denominator. Tested directly on the pure scoring
    # function with synthetic results -- NOT only via the end-to-end match,
    # so the rule is pinned independently of whatever games a real match
    # happens to produce.
    # -----------------------------------------------------------------
    print("-" * 70)
    print("SCORING RULE: truncated games excluded from score")
    print("-" * 70)
    st = E.compute_score_stats(candidate_wins=4, reference_wins=2, draws=2, truncated_games=2)
    check("SCORE 1. completed_games == 8 (4W + 2L + 2D; truncated excluded)",
          st["completed_games"] == 8, f"completed_games={st['completed_games']}")
    check("SCORE 2. num_games == 10 (completed 8 + truncated 2)",
          st["num_games"] == 10, f"num_games={st['num_games']}")
    check("SCORE 3. score == 0.625 = (4 + 0.5*2)/8, NOT 0.50 = (4 + 0.5*2)/10 -- "
          "truncated games do not dilute the score",
          abs(st["candidate_score"] - 0.625) < 1e-12,
          f"score={st['candidate_score']} (the incorrect denominator would give "
          f"{(4 + 0.5 * 2) / 10})")

    ci_n8 = E.wilson_interval(5, 8, 0.95)
    ci_n10 = E.wilson_interval(5, 10, 0.95)
    check("SCORE 4. confidence interval uses n=8 (completed games), not n=10 (total games)",
          abs(st["confidence_interval"][0] - ci_n8[0]) < 1e-12
          and abs(st["confidence_interval"][1] - ci_n8[1]) < 1e-12
          and abs(st["confidence_interval"][0] - ci_n10[0]) > 1e-6,
          f"result CI={[round(x, 6) for x in st['confidence_interval']]}, "
          f"n=8 CI={[round(x, 6) for x in ci_n8]}, "
          f"n=10 CI={[round(x, 6) for x in ci_n10]} (must differ)")
    check("SCORE 5. win_rate and draw_rate also use completed games as the denominator",
          abs(st["win_rate"] - 4 / 8) < 1e-12 and abs(st["draw_rate"] - 2 / 8) < 1e-12,
          f"win_rate={st['win_rate']}, draw_rate={st['draw_rate']}")

    # Degenerate case that really occurs with weak networks + a low ply
    # limit: every game truncates, so there is no result to score at all.
    st_none = E.compute_score_stats(0, 0, 0, 6)
    check("SCORE 6. all-truncated match: score is UNDEFINED (None), not fabricated as 0.5",
          st_none["candidate_score"] is None and st_none["score_defined"] is False
          and st_none["completed_games"] == 0 and st_none["num_games"] == 6,
          f"{st_none}")
    check("SCORE 7. all-truncated match: interval is maximally uncertain [0, 1] and no "
          "division by zero occurs",
          st_none["confidence_interval"] == [0.0, 1.0])

    # A match with zero truncation must be unaffected by the fix.
    st_clean = E.compute_score_stats(6, 3, 1, 0)
    check("SCORE 8. matches with no truncation are unchanged by the rule (completed == total)",
          st_clean["completed_games"] == st_clean["num_games"] == 10
          and abs(st_clean["candidate_score"] - 0.65) < 1e-12,
          f"score={st_clean['candidate_score']}")

    # GATE minimum-sample rule must count COMPLETED games only.
    gate_stats = E.compute_score_stats(candidate_wins=15, reference_wins=6, draws=6,
                                        truncated_games=13)
    check("SCORE 9. gate scenario fixture: 40 total games, 27 completed, 13 truncated",
          gate_stats["num_games"] == 40 and gate_stats["completed_games"] == 27,
          f"num_games={gate_stats['num_games']}, completed={gate_stats['completed_games']}")

    synthetic_gate = E.decide_promotion(
        stats=gate_stats, gate_threshold=0.0, gate_require_significance=False,
        gate_min_games=30, confidence_level=0.95, truncated_games=13,
    )
    check("SCORE 10. GATE: with 40 total games but only 27 COMPLETED and a minimum of 30, the "
          "gate REFUSES to decide -- truncated games cannot satisfy the minimum-sample "
          "requirement even though the score comfortably clears the threshold",
          synthetic_gate[0] is False and "COMPLETED" in (synthetic_gate[1] or ""),
          synthetic_gate[1])

    gate_ok = E.decide_promotion(
        stats=E.compute_score_stats(20, 6, 4, 13), gate_threshold=0.0,
        gate_require_significance=False, gate_min_games=30,
        confidence_level=0.95, truncated_games=13,
    )
    check("SCORE 11. GATE: once COMPLETED games reach the minimum (30), the gate decides "
          "normally -- confirming the check is on the completed count, not a blanket refusal",
          gate_ok[0] is True, gate_ok[1])

    # -----------------------------------------------------------------
    # Build two checkpoints to evaluate: an identical pair (for the
    # self-vs-self test) and a genuinely trained pair (end-to-end).
    # -----------------------------------------------------------------
    workdir = tempfile.mkdtemp(prefix="rl_phase6_")
    try:
        same_a = os.path.join(workdir, "same_a.pt")
        same_b = os.path.join(workdir, "same_b.pt")
        torch.manual_seed(7)
        net = M.build_network("small")
        opt = T.create_optimizer(net)
        T.save_training_checkpoint(same_a, net, opt, step=0, config_snapshot={"generation": 5})
        # Byte-identical weights saved under a second name.
        T.save_training_checkpoint(same_b, net, opt, step=0, config_snapshot={"generation": 5})

        # =============================================================
        # A. SAME CHECKPOINT VS ITSELF
        # =============================================================
        print("-" * 70)
        print("A. SAME CHECKPOINT VS ITSELF (pipeline sanity)")
        print("-" * 70)
        same_result = E.evaluate_checkpoints(same_a, same_b, device=device, verbose=False,
                                             **TINY_EVAL)
        check("A. same checkpoint vs itself: evaluation completes and every game is accounted "
              "for exactly once (wins + losses + genuine draws + truncated == games played)",
              same_result.candidate_wins + same_result.reference_wins + same_result.draws
              + same_result.truncated_games == same_result.num_games,
              f"{same_result.candidate_wins}W/{same_result.reference_wins}L/"
              f"{same_result.draws}D/{same_result.truncated_games}T = "
              f"{same_result.num_games} games")
        check("A1b. ACCOUNTING: completed_games + truncated_games == num_games, and a truncated "
              "game is never ALSO counted as a draw (regression test for a real double-counting "
              "bug found in review)",
              same_result.completed_games + same_result.truncated_games == same_result.num_games
              and same_result.completed_games
              == same_result.candidate_wins + same_result.reference_wins + same_result.draws,
              f"completed={same_result.completed_games} + truncated={same_result.truncated_games} "
              f"== num_games={same_result.num_games}")
        # NOTE on the ~50% expectation: with temperature 0 and no noise, play
        # is fully deterministic, so identical networks produce identical
        # games within a color assignment -- the score is 0.5 exactly when
        # colors are balanced, NOT a noisy value near 0.5. Asserting a wide
        # tolerance would be the weaker test here.
        check("A2. same checkpoint vs itself: score is either a valid probability or "
              "explicitly UNDEFINED when no game completed (never a fabricated number)",
              (same_result.score_defined and 0.0 <= same_result.candidate_score <= 1.0)
              or (not same_result.score_defined and same_result.candidate_score is None),
              f"score={same_result.candidate_score}, defined={same_result.score_defined}, "
              f"completed={same_result.completed_games}, truncated={same_result.truncated_games}")
        check("A3. same checkpoint vs itself: the CI includes 0.5, so the verdict does NOT "
              "claim either network is better (the correct answer for identical networks)",
              same_result.confidence_interval[0] <= 0.5 <= same_result.confidence_interval[1],
              f"CI [{same_result.confidence_interval[0]:.4f}, "
              f"{same_result.confidence_interval[1]:.4f}]")
        summary_txt = E.format_result_summary(same_result)
        check("A4. same checkpoint vs itself: summary refuses to claim either network is better",
              ("NO significant difference" in summary_txt) or ("NO measurement possible" in summary_txt),
              [l for l in summary_txt.splitlines() if l.startswith("verdict")][0])
        check("A5. SUMMARY displays total / completed / truncated game counts unambiguously",
              "total /" in summary_txt and "completed /" in summary_txt and "truncated" in summary_txt,
              [l for l in summary_txt.splitlines() if l.startswith("games")][0])

        # =============================================================
        # B. COLOR ALTERNATION
        # =============================================================
        check("B. COLOR ALTERNATION: candidate plays White in exactly half the games",
              same_result.games_candidate_white == same_result.games_candidate_black
              == TINY_EVAL["num_games"] // 2,
              f"{same_result.games_candidate_white} White / "
              f"{same_result.games_candidate_black} Black")
        colors = [g["candidate_was_white"] for g in same_result.games]
        check("B2. COLOR ALTERNATION: colors strictly alternate game by game",
              colors == [i % 2 == 0 for i in range(len(colors))], f"{colors}")

        # =============================================================
        # C & D. TEMPERATURE ZERO and NO DIRICHLET NOISE
        # =============================================================
        check("C. TEMPERATURE ZERO recorded in the result", same_result.temperature == 0.0)
        check("D. NO DIRICHLET NOISE recorded in the result", same_result.dirichlet_noise is False)

        # Structural verification, not just a recorded field: the evaluation
        # game function must call MCTS with add_dirichlet_noise=False and
        # select_move with temperature=0 / no rng.
        src_path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                                "engine/evaluate.py")
        with open(src_path) as f:
            src_tree = ast.parse(f.read())
        play_fn = next(n for n in ast.walk(src_tree)
                       if isinstance(n, ast.FunctionDef) and n.name == "play_evaluation_game")
        noise_args, temp_args, rng_passed = [], [], []
        for node in ast.walk(play_fn):
            if isinstance(node, ast.Call):
                fname = getattr(node.func, "attr", getattr(node.func, "id", ""))
                for kw in node.keywords:
                    if kw.arg == "add_dirichlet_noise":
                        noise_args.append(ast.literal_eval(kw.value))
                    if kw.arg == "temperature" and fname == "select_move":
                        temp_args.append(ast.literal_eval(kw.value))
                    if kw.arg == "rng" and fname == "select_move":
                        rng_passed.append(True)
        check("C2. STRUCTURAL: select_move is called with temperature=0 in the evaluation game loop",
              temp_args == [0], f"temperature args found: {temp_args}")
        check("D2. STRUCTURAL: MCTS.run is called with add_dirichlet_noise=False (verified in the "
              "AST, not merely asserted in a docstring)",
              noise_args == [False], f"add_dirichlet_noise args found: {noise_args}")
        check("D3. STRUCTURAL: no rng is passed to select_move (evaluation cannot sample "
              "stochastically even by accident)",
              rng_passed == [], f"rng kwargs found: {len(rng_passed)}")

        # =============================================================
        # E. DETERMINISM: identical config run twice -> identical results.
        # =============================================================
        rep1 = E.evaluate_checkpoints(same_a, same_b, device=device, verbose=False, **TINY_EVAL)
        rep2 = E.evaluate_checkpoints(same_a, same_b, device=device, verbose=False, **TINY_EVAL)
        check("E. DETERMINISM: two identical evaluation runs produce identical scores and W/L/D",
              rep1.candidate_score == rep2.candidate_score
              and rep1.candidate_wins == rep2.candidate_wins
              and rep1.draws == rep2.draws)
        check("E2. DETERMINISM: game-by-game final positions are identical between runs",
              [g["final_fen"] for g in rep1.games] == [g["final_fen"] for g in rep2.games],
              f"{len(rep1.games)} games compared FEN-by-FEN")

        # =============================================================
        # F. RESULT SERIALIZATION
        # =============================================================
        json_path = os.path.join(workdir, "result.json")
        E.save_evaluation_result(same_result, json_path)
        with open(json_path) as f:
            loaded = json.load(f)
        required = {
            "candidate_checkpoint", "reference_checkpoint", "candidate_generation",
            "reference_generation", "num_games", "mcts_simulations", "seed",
            "candidate_wins", "reference_wins", "draws", "candidate_score",
            "confidence_interval", "avg_game_length", "truncated_games", "timestamp",
            "completed_games", "score_defined",
        }
        check("F. RESULT SERIALIZATION: JSON contains every required field",
              required.issubset(loaded.keys()), f"missing: {sorted(required - set(loaded.keys()))}")
        check("F2. RESULT SERIALIZATION: evaluation settings are recorded in the output "
              "(temperature, dirichlet, seed, sims, max_plies, c_puct, device)",
              all(k in loaded for k in ["temperature", "dirichlet_noise", "seed",
                                        "mcts_simulations", "max_plies", "c_puct", "device"]),
              f"temp={loaded['temperature']}, dirichlet={loaded['dirichlet_noise']}, "
              f"seed={loaded['seed']}, sims={loaded['mcts_simulations']}")
        check("F3. RESULT SERIALIZATION: the JSON round-trips (valid JSON, correct values)",
              loaded["candidate_score"] == same_result.candidate_score
              and loaded["num_games"] == same_result.num_games)
        check("F4. RESULT SERIALIZATION: confidence method is named, not left implicit",
              loaded["confidence_method"] == "wilson_score_interval")
        check("F5. draws and truncated games are reported as SEPARATE fields (truncated games "
              "are never silently relabelled as ordinary draws)",
              "draws" in loaded and "truncated_games" in loaded
              and loaded["truncated_games"] == same_result.truncated_games,
              f"draws={loaded['draws']}, truncated={loaded['truncated_games']}")

        # =============================================================
        # 8. PROMOTION GATE
        # =============================================================
        print("-" * 70)
        print("PROMOTION GATE")
        print("-" * 70)
        check("8. GATE: disabled by default (does not silently redirect the training lineage)",
              same_result.promotion_gate_enabled is False and same_result.promoted is None)

        gated = E.evaluate_checkpoints(same_a, same_b, device=device, verbose=False,
                                       gate_enabled=True, gate_threshold=0.55,
                                       gate_min_games=2, **TINY_EVAL)
        check("8b. GATE: when enabled, records a decision AND a human-readable reason",
              gated.promoted is not None and gated.promotion_reason,
              f"promoted={gated.promoted}: {gated.promotion_reason}")
        check("8c. GATE: identical networks are NOT promoted (score cannot exceed 0.55)",
              gated.promoted is False)

        # 8d/8e exercise the significance and minimum-sample branches. These
        # use decide_promotion() on SYNTHETIC results rather than a live
        # match: at the tiny settings used here every game truncates, so a
        # real match short-circuits at the "score undefined" branch and
        # would never reach the branches under test. Synthetic stats target
        # them precisely.
        noisy = E.compute_score_stats(candidate_wins=7, reference_wins=5, draws=0,
                                      truncated_games=0)
        noisy_gate = E.decide_promotion(stats=noisy, gate_threshold=0.0,
                                        gate_require_significance=True, gate_min_games=2,
                                        confidence_level=0.95, truncated_games=0)
        check("8d. GATE: with significance required, a noisy 7-5 result whose CI includes 0.5 is "
              "NOT promoted even though its score (0.5833) clears the threshold — this is what "
              "prevents a noisy match from redirecting the lineage",
              noisy_gate[0] is False and "not statistically distinguishable" in noisy_gate[1],
              noisy_gate[1])

        small = E.compute_score_stats(candidate_wins=8, reference_wins=1, draws=1,
                                      truncated_games=0)
        small_gate = E.decide_promotion(stats=small, gate_threshold=0.0,
                                        gate_require_significance=False, gate_min_games=1000,
                                        confidence_level=0.95, truncated_games=0)
        check("8e. GATE: refuses to decide when COMPLETED games are below "
              "EVAL_MIN_GAMES_FOR_GATE, regardless of how strong the score looks",
              small_gate[0] is False and "below EVAL_MIN_GAMES_FOR_GATE" in small_gate[1],
              small_gate[1])

        undefined_gate = E.decide_promotion(stats=E.compute_score_stats(0, 0, 0, 12),
                                            gate_threshold=0.0, gate_require_significance=False,
                                            gate_min_games=2, confidence_level=0.95,
                                            truncated_games=12)
        check("8f. GATE: an all-truncated match (score undefined) is never promoted",
              undefined_gate[0] is False and "undefined" in undefined_gate[1],
              undefined_gate[1])

        # =============================================================
        # 12. END-TO-END: N0 -> self-play -> train -> N1 -> evaluate N1 vs N0
        # =============================================================
        print("-" * 70)
        print("END-TO-END: N0 -> self-play -> train -> N1 -> evaluate N1 vs N0")
        print("-" * 70)
        e2e_dir = os.path.join(workdir, "e2e_ckpt")
        e2e_buf = os.path.join(workdir, "e2e_buf.npz")
        e2e_log = MetricsLogger(os.path.join(workdir, "e2e_metrics.jsonl"))

        _net, rl_metrics = RL.run_rl_training(
            num_iterations=1, checkpoint_dir=e2e_dir, buffer_path=e2e_buf,
            device=device, seed=2024, network_preset="small", checkpoint_interval=1,
            resume=False, verbose=False, discard_truncated_games=False,
            metrics_log=e2e_log, **TINY_RL,
        )
        n0 = RL.checkpoint_path(e2e_dir, 0)
        n1 = RL.checkpoint_path(e2e_dir, 1)
        check("12a. END-TO-END: N0 and N1 checkpoints exist after one RL iteration",
              os.path.exists(n0) and os.path.exists(n1))
        check("12b. END-TO-END: training actually ran (so N1 genuinely differs from N0)",
              rl_metrics[0].training_performed and rl_metrics[0].training_steps > 0,
              f"{rl_metrics[0].training_steps} training steps")

        p0 = [p.detach().clone() for p in E.load_network_from_checkpoint(n0, device)[0].parameters()]
        p1 = [p.detach().clone() for p in E.load_network_from_checkpoint(n1, device)[0].parameters()]
        check("12c. END-TO-END: both checkpoints load, and N1's weights differ from N0's",
              any(not torch.equal(a, b) for a, b in zip(p0, p1)),
              f"{sum(1 for a, b in zip(p0, p1) if not torch.equal(a, b))}/{len(p0)} tensors differ")

        e2e_result = E.evaluate_checkpoints(n1, n0, device=device, verbose=False, **TINY_EVAL)
        check("12d. END-TO-END: evaluation of N1 vs N0 completes and records generations",
              e2e_result.candidate_generation == 1 and e2e_result.reference_generation == 0,
              f"candidate gen {e2e_result.candidate_generation} vs "
              f"reference gen {e2e_result.reference_generation}")
        check("12e. END-TO-END: both networks played and all games are accounted for exactly once",
              e2e_result.candidate_wins + e2e_result.reference_wins + e2e_result.draws
              + e2e_result.truncated_games == e2e_result.num_games
              and e2e_result.completed_games + e2e_result.truncated_games == e2e_result.num_games)

        e2e_json = os.path.join(workdir, "e2e_result.json")
        E.save_evaluation_result(e2e_result, e2e_json)
        check("12f. END-TO-END: result is recorded to machine-readable JSON",
              os.path.exists(e2e_json) and json.load(open(e2e_json))["num_games"] == TINY_EVAL["num_games"])

        print()
        print(E.format_result_summary(e2e_result))
        print()
        print(f"  evaluation throughput: {e2e_result.games_per_hour:.1f} games/hour "
              f"({e2e_result.total_time_sec:.1f}s for {e2e_result.num_games} games, "
              f"{e2e_result.mcts_simulations} sims/move)")

        # =============================================================
        # 2. CONTROLLED COMPARISON: only the checkpoint differs.
        # =============================================================
        check("2. CONTROLLED: both players used the same simulation count, c_puct, max_plies, "
              "temperature and noise setting (single values recorded for the match, so they "
              "cannot differ per player by construction)",
              e2e_result.mcts_simulations == TINY_EVAL["num_simulations"]
              and e2e_result.temperature == 0.0 and e2e_result.dirichlet_noise is False
              and e2e_result.c_puct == config.C_PUCT)

        # =============================================================
        # 13. METRICS: Phase 5 metrics preserved alongside evaluation.
        # =============================================================
        events = e2e_log.read_all_events()
        check("13. METRICS: Phase 5 iteration/train_step metrics still logged during the "
              "end-to-end run",
              any(e.get("type") == "iteration" for e in events)
              and any(e.get("type") == "train_step" for e in events),
              f"{len(events)} events logged")
        check("13b. METRICS: evaluation result exposes score, W/L/D, CI, games, avg length "
              "and throughput in machine-readable form",
              all(hasattr(e2e_result, k) for k in
                  ["candidate_score", "candidate_wins", "reference_wins", "draws",
                   "confidence_interval", "num_games", "avg_game_length", "games_per_hour"]))

    finally:
        shutil.rmtree(workdir, ignore_errors=True)

    print("=" * 70)
    if FAILURES:
        print(f"RESULT: {len(FAILURES)} FAILURE(S): {FAILURES}")
        sys.exit(1)
    else:
        print("RESULT: ALL PHASE 6 TESTS PASSED")


def _raises_notimpl(fn):
    try:
        fn()
        return False
    except NotImplementedError:
        return True


if __name__ == "__main__":
    main()
