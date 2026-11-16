"""
Phase 2 verification tests: MCTS (engine/mcts.py).

Same style as test_phase1.py: a script that runs real checks and prints
PASS/FAIL with concrete numbers, not a claim taken on faith. Includes a
MockNet (test-only, defined here rather than in engine/) so several tests
can control policy/value outputs exactly and verify MCTS behaves as the
math says it should, independent of what a real (currently untrained)
network happens to output.

Run: python3 scripts/test_phase2.py
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import chess
import numpy as np
import torch
import torch.nn as nn

import config
from engine import board_encoding as be
from engine import mcts as MC
from engine import model as M

FAILURES = []


def check(name, condition, detail=""):
    status = "PASS" if condition else "FAIL"
    print(f"[{status}] {name}" + (f" — {detail}" if detail else ""))
    if not condition:
        FAILURES.append(name)


# ---------------------------------------------------------------------------
# MockNet: a test-only stand-in for ChessNet with fully controllable
# policy/value outputs, so tests can verify MCTS's SEARCH LOGIC (selection,
# backup, sign handling) without depending on what a real, currently
# untrained/unhelpful network happens to predict.
# ---------------------------------------------------------------------------


class MockNet(nn.Module):
    def __init__(self, policy_fn=None, value_fn=None):
        super().__init__()
        self.policy_fn = policy_fn  # (x: Tensor[B,C,8,8]) -> Tensor[B, ACTION_SPACE_SIZE]
        self.value_fn = value_fn    # (x: Tensor[B,C,8,8]) -> Tensor[B]
        self._dummy = nn.Parameter(torch.zeros(1), requires_grad=False)  # lets .to(device)/.eval() work normally

    def forward(self, x):
        batch = x.shape[0]
        if self.policy_fn is not None:
            policy_logits = self.policy_fn(x)
        else:
            policy_logits = torch.zeros(batch, config.ACTION_SPACE_SIZE)  # uniform prior after masking/softmax
        if self.value_fn is not None:
            value = self.value_fn(x)
        else:
            value = torch.zeros(batch)
        return policy_logits, value


def constant_value_fn(v):
    def fn(x):
        return torch.full((x.shape[0],), v, dtype=torch.float32)
    return fn


def material_value_fn(x):
    """A simple, fully deterministic heuristic evaluator (own material minus
    opponent material, tanh-squashed) computed directly from the input
    tensor's piece planes — used to test that MCTS correctly threads a
    value signal through search+backup+selection end-to-end, with a
    'network' whose behavior we can reason about by hand."""
    piece_values = torch.tensor([1.0, 3.0, 3.0, 5.0, 9.0, 0.0])  # P N B R Q K
    own = x[:, 0:6].sum(dim=(2, 3))
    opp = x[:, 6:12].sum(dim=(2, 3))
    material = ((own - opp) * piece_values).sum(dim=1)
    return torch.tanh(material / 10.0)


def uniform_policy_fn(x):
    return torch.zeros(x.shape[0], config.ACTION_SPACE_SIZE)


def real_move_for_action(root_board: chess.Board, root: MC.Node, action_idx: int) -> chess.Move:
    """Maps a chosen root-frame action index back to a move on the REAL
    (possibly non-canonical) root_board."""
    _canon, mirrored = be.canonical_board(root_board)
    canon_move = root.action_to_move[action_idx]
    return be.uncanonicalize_move(canon_move, mirrored)


def main():
    print("=" * 70)
    print("PHASE 2 TESTS")
    print("=" * 70)

    device = torch.device("cpu")
    rng = np.random.default_rng(config.RANDOM_SEED)

    # -----------------------------------------------------------------
    # 0. Re-run Phase 1 as a regression check (imported as a subprocess so
    # its own __main__ guard/exit code don't interfere with this script).
    # -----------------------------------------------------------------
    import subprocess
    phase1_result = subprocess.run(
        [sys.executable, os.path.join(os.path.dirname(__file__), "test_phase1.py")],
        capture_output=True, text=True,
    )
    check("0. Phase 1 regression suite", phase1_result.returncode == 0,
          "see full Phase 1 output below" if phase1_result.returncode == 0 else phase1_result.stdout[-2000:])
    print("--- Phase 1 output ---")
    print(phase1_result.stdout)
    print("--- end Phase 1 output ---")

    # -----------------------------------------------------------------
    # 1. Starting position: search runs, produces sane structural output.
    # -----------------------------------------------------------------
    real_net = M.build_network("small")
    real_net.eval()
    mcts_real = MC.MCTS(real_net, device)
    root = mcts_real.run(chess.Board(), num_simulations=50)
    check("1a. starting position: search completes and root has children",
          len(root.children) == 20, f"{len(root.children)} children (expected 20 legal opening moves)")
    check("1b. starting position: children visit counts sum to num_simulations",
          sum(c.visit_count for c in root.children.values()) == 50,
          f"sum={sum(c.visit_count for c in root.children.values())} (expected 50)")
    check("1c. root visit-count convention: root.visit_count == 1 + num_simulations "
          "(distinct from sum of children's visit counts, which == num_simulations)",
          root.visit_count == 51,
          f"root.visit_count={root.visit_count} (expected 51 = 1 + 50)")

    # -----------------------------------------------------------------
    # 8 (requirement). Illegal move masking: children keys are exactly the
    # legal-move indices, and priors sum to ~1 — using the REAL (randomly
    # initialized, so far from move-legality-aware) network, since this
    # tests that masking works regardless of what raw logits look like.
    # -----------------------------------------------------------------
    canon_start, _ = be.canonical_board(chess.Board())
    _mask, idx_to_move_expected = be.legal_move_mask(canon_start)
    child_keys = set(root.children.keys())
    check("illegal move masking: children == exact legal-move index set",
          child_keys == set(idx_to_move_expected.keys()),
          f"{len(child_keys)} children, {len(idx_to_move_expected)} legal moves; "
          f"symmetric diff size={len(child_keys ^ set(idx_to_move_expected.keys()))}")
    prior_sum = sum(c.prior for c in root.children.values())
    check("illegal move masking: priors sum to 1.0 over legal moves only",
          abs(prior_sum - 1.0) < 1e-5, f"sum={prior_sum:.6f}")

    # -----------------------------------------------------------------
    # 9 (requirement). Visit-count normalization.
    # -----------------------------------------------------------------
    pol_t1 = MC.policy_from_visits(root, temperature=1.0)
    check("visit-count normalization: policy sums to 1.0 (temperature=1)",
          abs(sum(pol_t1.values()) - 1.0) < 1e-9, f"sum={sum(pol_t1.values()):.9f}")
    full_vec = MC.full_policy_vector(root, temperature=1.0)
    check("visit-count normalization: full policy vector has correct shape and sums to 1",
          full_vec.shape == (config.ACTION_SPACE_SIZE,) and abs(full_vec.sum() - 1.0) < 1e-9,
          f"shape={full_vec.shape}, sum={full_vec.sum():.9f}")

    # -----------------------------------------------------------------
    # temperature=0 behavior: deterministic argmax, reproducible, no rng needed.
    # -----------------------------------------------------------------
    manual_root = MC.Node(canon_start, parent=None, prior=1.0)
    manual_root.is_expanded = True
    # Hand-construct three children with known visit counts.
    for i, (idx, mv) in enumerate(list(idx_to_move_expected.items())[:3]):
        child = MC.Node(chess.Board(), parent=manual_root, prior=1.0 / 3)
        child.visit_count = [5, 50, 10][i]  # child index 1 has the most visits
        child.is_expanded = True
        manual_root.children[idx] = child
    expected_action = list(idx_to_move_expected.keys())[1]  # the 50-visit one
    picked_1 = MC.select_move(manual_root, temperature=0)
    picked_2 = MC.select_move(manual_root, temperature=0)
    check("temperature=0 behavior: deterministic argmax over visit counts",
          picked_1 == expected_action and picked_1 == picked_2,
          f"picked={picked_1}, expected={expected_action}, repeat_call={picked_2}")

    # -----------------------------------------------------------------
    # temperature>0 behavior: exact formula check + reproducibility via seeded rng.
    # -----------------------------------------------------------------
    probs = MC.policy_from_visits(manual_root, temperature=1.0)
    visits = np.array([5, 50, 10], dtype=np.float64)
    expected_probs = visits / visits.sum()
    actions_in_order = list(idx_to_move_expected.keys())[:3]
    got_probs = np.array([probs[a] for a in actions_in_order])
    check("temperature>0 behavior: T=1 policy matches raw visit-count proportions",
          np.allclose(got_probs, expected_probs, atol=1e-9),
          f"got={got_probs}, expected={expected_probs}")

    rng_a = np.random.default_rng(123)
    rng_b = np.random.default_rng(123)
    picks_a = [MC.select_move(manual_root, temperature=1.0, rng=rng_a) for _ in range(20)]
    picks_b = [MC.select_move(manual_root, temperature=1.0, rng=rng_b) for _ in range(20)]
    check("temperature>0 behavior: same seed -> reproducible sampling sequence",
          picks_a == picks_b, f"20 picks identical across two rng instances with the same seed")
    check("temperature>0 behavior: requires an rng (raises without one)",
          _raises(lambda: MC.select_move(manual_root, temperature=1.0)))

    # -----------------------------------------------------------------
    # PUCT selection: hand-verify the formula on a controlled 2-child parent.
    # -----------------------------------------------------------------
    parent = MC.Node(canon_start, parent=None, prior=1.0)
    parent.visit_count = 100
    c_puct = config.C_PUCT
    child_a = MC.Node(chess.Board(), parent=parent, prior=0.6)
    child_a.visit_count = 10
    child_a.value_sum = 6.0  # q_value = 0.6 (good for child's own mover -> bad for parent -> exploit=-0.6)
    child_b = MC.Node(chess.Board(), parent=parent, prior=0.4)
    child_b.visit_count = 2
    child_b.value_sum = -1.8  # q_value = -0.9 (bad for child's mover -> good for parent -> exploit=+0.9)
    parent.children = {1: child_a, 2: child_b}
    mcts_probe = MC.MCTS(real_net, device, c_puct=c_puct)
    mock_material = MockNet(policy_fn=uniform_policy_fn, value_fn=material_value_fn)
    mcts_material = MC.MCTS(mock_material, device)
    picked_action, picked_child = mcts_probe._select_child(parent)
    score_a = -child_a.q_value + c_puct * child_a.prior * math.sqrt(100) / (1 + child_a.visit_count)
    score_b = -child_b.q_value + c_puct * child_b.prior * math.sqrt(100) / (1 + child_b.visit_count)
    expected_action = 1 if score_a > score_b else 2
    check("PUCT selection: matches hand-computed formula",
          picked_action == expected_action,
          f"score_a={score_a:.4f}, score_b={score_b:.4f}, picked={picked_action}, expected={expected_action}")

    # -----------------------------------------------------------------
    # STRONGER VALUE-PERSPECTIVE TEST (explicit requirement): construct a
    # parent with two children of KNOWN, opposite child-perspective values
    # and EQUAL priors/visit counts, so the only thing that can drive the
    # selection is the sign handling. If _select_child ever used
    # `child.q_value` instead of `-child.q_value`, this test would pick the
    # wrong child and fail immediately. Tested in both directions.
    # -----------------------------------------------------------------
    parent2 = MC.Node(canon_start, parent=None, prior=1.0)
    parent2.visit_count = 50
    child_pos = MC.Node(chess.Board(), parent=parent2, prior=0.5)  # positive child-perspective value
    child_pos.visit_count = 5
    child_pos.value_sum = 4.0  # q_value = +0.8 (great for child's own mover -> bad for parent)
    child_neg = MC.Node(chess.Board(), parent=parent2, prior=0.5)  # negative child-perspective value
    child_neg.visit_count = 5
    child_neg.value_sum = -4.0  # q_value = -0.8 (bad for child's own mover -> good for parent)
    parent2.children = {10: child_pos, 20: child_neg}
    picked_action_2, _ = mcts_probe._select_child(parent2)
    check("STRONGER VALUE TEST (case 1): parent prefers the child with NEGATIVE "
          "child-perspective value (q=-0.8), since that's GOOD for the parent's mover — "
          "this fails if selection used child.q_value instead of -child.q_value",
          picked_action_2 == 20, f"picked action {picked_action_2}, expected 20 (child_neg)")

    # Opposite case: swap which child is positive/negative, confirm the
    # preference flips accordingly (rules out a test that would pass no
    # matter what, e.g. always preferring higher prior or lower dict key).
    parent3 = MC.Node(canon_start, parent=None, prior=1.0)
    parent3.visit_count = 50
    child_pos_3 = MC.Node(chess.Board(), parent=parent3, prior=0.5)
    child_pos_3.visit_count = 5
    child_pos_3.value_sum = 4.0  # q_value = +0.8
    child_neg_3 = MC.Node(chess.Board(), parent=parent3, prior=0.5)
    child_neg_3.visit_count = 5
    child_neg_3.value_sum = -4.0  # q_value = -0.8
    # Same setup, but now put the negative-value child at the LOWER action
    # index (10) so a "prefers lower key" bug wouldn't accidentally pass.
    parent3.children = {10: child_neg_3, 20: child_pos_3}
    picked_action_3, _ = mcts_probe._select_child(parent3)
    check("STRONGER VALUE TEST (case 2, swapped positions): parent still prefers the "
          "NEGATIVE child-perspective child regardless of which action index it's under",
          picked_action_3 == 10, f"picked action {picked_action_3}, expected 10 (child_neg_3)")

    # End-to-end version through a FULL search (not hand-set node stats):
    # a real position where White queen can capture either a rook or a pawn.
    # Capturing the rook leaves Black (the child's own mover after the
    # capture) much worse off materially -> very negative child.q_value ->
    # very good for White (the parent) -> MCTS should clearly prefer it,
    # visiting it far more than the pawn-capture alternative, using the
    # SAME material_value_fn mock net already validated above (not a new
    # hand-tuned mock, so this is a genuine end-to-end check of the full
    # select -> expand -> backup loop, not just the isolated selection step).
    sibling_board = chess.Board("4k3/r7/8/8/3Q3p/8/8/4K3 w - - 0 1")
    root_sibling = mcts_material.run(sibling_board, num_simulations=150)
    canon_sib, mirr_sib = be.canonical_board(sibling_board)
    idx_rook_capture = None
    idx_pawn_capture = None
    for idx, mv in root_sibling.action_to_move.items():
        real_mv = be.uncanonicalize_move(mv, mirr_sib)
        if real_mv.uci() == "d4a7":
            idx_rook_capture = idx
        elif real_mv.uci() == "d4h4":
            idx_pawn_capture = idx
    check("STRONGER VALUE TEST (end-to-end): both candidate captures found among root children",
          idx_rook_capture is not None and idx_pawn_capture is not None)
    if idx_rook_capture is not None and idx_pawn_capture is not None:
        rook_child = root_sibling.children[idx_rook_capture]
        pawn_child = root_sibling.children[idx_pawn_capture]
        check("STRONGER VALUE TEST (end-to-end): rook-capture child has more negative "
              "child-perspective Q than pawn-capture child (Black is worse off after losing the rook)",
              rook_child.q_value < pawn_child.q_value,
              f"rook_child.q_value={rook_child.q_value:.4f}, pawn_child.q_value={pawn_child.q_value:.4f}")
        check("STRONGER VALUE TEST (end-to-end): despite its MORE NEGATIVE child-perspective Q, "
              "MCTS visits the rook-capture branch MORE (proves parent-perspective negation, "
              "not raw child.q_value, drives selection)",
              rook_child.visit_count > pawn_child.visit_count,
              f"rook_child.visit_count={rook_child.visit_count}, pawn_child.visit_count={pawn_child.visit_count}")
        best_sibling_action = MC.select_move(root_sibling, temperature=0)
        check("STRONGER VALUE TEST (end-to-end): final move choice is the rook capture",
              best_sibling_action == idx_rook_capture)

    # -----------------------------------------------------------------
    # Backup alternation: controlled 3-node path, verify exact sums by hand.
    # Directly exercises "positions where the side to move changes after a
    # child" — every node here has an alternating mover by chess's rules,
    # and this test checks the sign flips correctly at each step.
    # -----------------------------------------------------------------
    n0 = MC.Node(chess.Board(), None, 1.0)
    n1 = MC.Node(chess.Board(), n0, 1.0)
    n2 = MC.Node(chess.Board(), n1, 1.0)  # leaf
    path = [n0, n1, n2]
    MC.MCTS._backup(path, leaf_value=0.7)
    check("backup alternation: leaf gets +leaf_value",
          n2.visit_count == 1 and abs(n2.value_sum - 0.7) < 1e-12, f"n2.value_sum={n2.value_sum}")
    check("backup alternation: parent gets -leaf_value",
          n1.visit_count == 1 and abs(n1.value_sum - (-0.7)) < 1e-12, f"n1.value_sum={n1.value_sum}")
    check("backup alternation: grandparent gets +leaf_value again",
          n0.visit_count == 1 and abs(n0.value_sum - 0.7) < 1e-12, f"n0.value_sum={n0.value_sum}")

    # -----------------------------------------------------------------
    # CRITICAL VALUE TEST: forced mate in one, using a mock net with a
    # CONSTANT value (0.0) and uniform policy. The network conveys ZERO
    # information about who's winning — if the search finds the mate
    # anyway, that's proof the terminal-value + backup + selection sign
    # logic is correct, not that the network "knows" the answer.
    # -----------------------------------------------------------------
    # Back-rank mate in one: White plays Qb8#.
    mate_in_one_board = chess.Board("6k1/5ppp/8/8/8/8/5PPP/3Q2K1 w - - 0 1")
    mock_flat = MockNet(policy_fn=uniform_policy_fn, value_fn=constant_value_fn(0.0))
    mcts_mock = MC.MCTS(mock_flat, device, c_puct=1.5)
    root_mate = mcts_mock.run(mate_in_one_board, num_simulations=200)
    best_action = MC.select_move(root_mate, temperature=0)
    best_move_real = real_move_for_action(mate_in_one_board, root_mate, best_action)
    expected_move = chess.Move.from_uci("d1d8")  # Qd1-d8#
    check("CRITICAL: forced mate-in-one found using a mock net with CONSTANT value "
          "(proves terminal-value + backup sign logic, not network knowledge)",
          best_move_real == expected_move,
          f"found {best_move_real.uci() if best_move_real else None}, expected {expected_move.uci()}, "
          f"visits on expected move's child: "
          f"{root_mate.children[be.move_to_index(be.canonicalize_move(expected_move, False))].visit_count}")

    # -----------------------------------------------------------------
    # immediate checkmate as ROOT: must raise, not silently search nothing.
    # Reuse the actual checkmate reached above (Black just got mated by Qd8#)
    # rather than a hand-built fixture, so it's guaranteed genuine.
    # -----------------------------------------------------------------
    checkmate_root = mate_in_one_board.copy()
    checkmate_root.push(expected_move)
    check("immediate checkmate: is actually checkmate (fixture sanity)", checkmate_root.is_checkmate())
    check("immediate checkmate as root: MCTS.run raises ValueError",
          _raises(lambda: mcts_mock.run(checkmate_root, num_simulations=10)))

    # -----------------------------------------------------------------
    # terminal draw: a real draw-by-insufficient-material position, check
    # _terminal_value directly returns 0.0, and that reaching such a node
    # mid-search backs up exactly 0 (not None, not a crash).
    # -----------------------------------------------------------------
    draw_board = chess.Board("8/8/8/4k3/8/8/4K3/8 w - - 0 1")  # king vs king
    check("terminal draw: fixture is actually game-over as a draw",
          draw_board.outcome(claim_draw=True) is not None
          and draw_board.outcome(claim_draw=True).winner is None)
    check("terminal draw: _terminal_value returns exactly 0.0",
          MC._terminal_value(draw_board) == 0.0)

    # A position one ply away from forced insufficient-material draw: the
    # only legal captures leave king vs king. Verify MCTS backs up 0 for that line.
    forced_draw_setup = chess.Board("8/8/8/8/3k4/3P4/8/7K b - - 0 1")  # Black king can capture the pawn
    canon_setup, mirr_setup = be.canonical_board(forced_draw_setup)
    node_setup = MC.Node(canon_setup, None, 1.0)
    leaf_val = mcts_mock._expand(node_setup)
    # find the child corresponding to Kxd3 (capturing the pawn -> K v K draw)
    capture_child = None
    for idx, mv in node_setup.action_to_move.items():
        real_mv = be.uncanonicalize_move(mv, mirr_setup)
        if real_mv.uci() == "d4d3":
            capture_child = node_setup.children[idx]
    check("terminal draw: Kxd3 child exists among expanded children", capture_child is not None)
    if capture_child is not None:
        capture_val = mcts_mock._expand(capture_child)
        check("terminal draw: capturing into K-vs-K position yields terminal value 0.0",
              capture_child.is_terminal and capture_val == 0.0,
              f"is_terminal={capture_child.is_terminal}, value={capture_val}")

    # -----------------------------------------------------------------
    # simple winning / losing position, using the material-based mock net
    # end-to-end through full search (not just _expand in isolation).
    # -----------------------------------------------------------------
    winning_board = chess.Board("4k3/8/8/8/8/8/3Q4/4K3 w - - 0 1")  # White: king+queen vs lone king
    root_winning = mcts_material.run(winning_board, num_simulations=30)
    check("simple winning position: root Q trends positive (good for White, who is winning)",
          root_winning.q_value > 0.3, f"root.q_value={root_winning.q_value:.4f}")

    losing_board = chess.Board("4k3/4q3/8/8/8/8/8/4K3 w - - 0 1")  # White: lone king vs king+queen, White to move
    root_losing = mcts_material.run(losing_board, num_simulations=30)
    check("simple losing position: root Q trends negative (bad for White, who is losing)",
          root_losing.q_value < -0.3, f"root.q_value={root_losing.q_value:.4f}")

    # -----------------------------------------------------------------
    # root Dirichlet noise: changes priors, sums still ~1, deterministic
    # given a seeded rng; eval-mode (no noise) is deterministic/unaffected.
    # -----------------------------------------------------------------
    net_for_noise = M.build_network("small")
    net_for_noise.eval()
    mcts_noise = MC.MCTS(net_for_noise, device)
    root_no_noise = mcts_noise.run(chess.Board(), num_simulations=1, add_dirichlet_noise=False)
    priors_no_noise = {a: c.prior for a, c in root_no_noise.children.items()}

    rng1 = np.random.default_rng(42)
    root_noise_1 = mcts_noise.run(chess.Board(), num_simulations=1, add_dirichlet_noise=True, rng=rng1)
    priors_noise_1 = {a: c.prior for a, c in root_noise_1.children.items()}

    changed = any(abs(priors_noise_1[a] - priors_no_noise[a]) > 1e-9 for a in priors_no_noise)
    sum_ok = abs(sum(priors_noise_1.values()) - 1.0) < 1e-4
    check("root Dirichlet noise: measurably changes root priors vs no-noise run", changed)
    check("root Dirichlet noise: priors still sum to ~1 after mixing", sum_ok,
          f"sum={sum(priors_noise_1.values()):.6f}")

    rng2 = np.random.default_rng(42)
    root_noise_2 = mcts_noise.run(chess.Board(), num_simulations=1, add_dirichlet_noise=True, rng=rng2)
    priors_noise_2 = {a: c.prior for a, c in root_noise_2.children.items()}
    check("root Dirichlet noise: same seed -> identical noised priors (reproducible)",
          all(abs(priors_noise_1[a] - priors_noise_2[a]) < 1e-12 for a in priors_noise_1))

    check("root Dirichlet noise: requires an rng (raises without one)",
          _raises(lambda: mcts_noise.run(chess.Board(), num_simulations=1, add_dirichlet_noise=True)))

    # Repeat no-noise run: must be identical (deterministic eval mode, no
    # exploration randomness at all — requirement #12).
    root_no_noise_2 = mcts_noise.run(chess.Board(), num_simulations=1, add_dirichlet_noise=False)
    priors_no_noise_2 = {a: c.prior for a, c in root_no_noise_2.children.items()}
    check("evaluation mode (no noise): repeated runs are fully deterministic",
          all(abs(priors_no_noise[a] - priors_no_noise_2[a]) < 1e-12 for a in priors_no_noise))

    # -----------------------------------------------------------------
    # canonicalization with Black to move: end-to-end check that MCTS
    # returns a real, legal move on the ORIGINAL (Black-to-move) board.
    # -----------------------------------------------------------------
    black_to_move_board = chess.Board()
    black_to_move_board.push_san("e4")  # Black to move now
    root_black = mcts_real.run(black_to_move_board, num_simulations=30)
    chosen_action = MC.select_move(root_black, temperature=0)
    chosen_real_move = real_move_for_action(black_to_move_board, root_black, chosen_action)
    check("canonicalization with Black to move: chosen move is legal on the real (Black-to-move) board",
          chosen_real_move in black_to_move_board.legal_moves,
          f"chosen move: {chosen_real_move}")
    check("canonicalization with Black to move: root has exactly Black's legal move count as children",
          len(root_black.children) == black_to_move_board.legal_moves.count(),
          f"{len(root_black.children)} vs {black_to_move_board.legal_moves.count()}")

    # -----------------------------------------------------------------
    # A few more searches from known positions, just to show it runs
    # sensibly at slightly larger simulation counts too.
    # -----------------------------------------------------------------
    for label, fen, n_sims in [
        ("starting position", chess.STARTING_FEN, 100),
        ("Italian-ish middlegame", "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 6 5", 100),
        ("king and pawn endgame", "8/8/8/4k3/4P3/4K3/8/8 w - - 0 1", 60),
    ]:
        b = chess.Board(fen)
        r = mcts_real.run(b, num_simulations=n_sims)
        total_child_visits = sum(c.visit_count for c in r.children.values())
        check(f"search from known position: {label}",
              total_child_visits == n_sims and len(r.children) == b.legal_moves.count(),
              f"{len(r.children)} children, {total_child_visits} total child visits (expected {n_sims})")

    print("=" * 70)
    if FAILURES:
        print(f"RESULT: {len(FAILURES)} FAILURE(S): {FAILURES}")
        sys.exit(1)
    else:
        print("RESULT: ALL PHASE 2 TESTS PASSED")


def _raises(fn) -> bool:
    try:
        fn()
        return False
    except ValueError:
        return True


if __name__ == "__main__":
    main()
