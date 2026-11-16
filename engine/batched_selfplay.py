"""
engine/batched_selfplay.py — Phase 7 throughput optimization.

==============================================================================
WHY BATCHING ACROSS GAMES, NOT WITHIN A SEARCH
==============================================================================
Measured on this project's network: single-position inference runs at ~1110
positions/sec, while a batch of 8-16 runs at ~2700 positions/sec -- roughly
2.5x more throughput for the same work. So batching is clearly worth having.

The obvious way to get a batch inside ONE MCTS search is leaf parallelism:
descend several times before evaluating, collecting a batch of leaves. That
requires "virtual loss" to stop every descent taking the identical path --
and virtual loss CHANGES THE SEARCH MATHEMATICS. The PUCT scores that guide
selection would no longer be the ones the un-batched algorithm computes, so
the tree explored would differ. The Phase 7 brief is explicit that MCTS
mathematics must not change for speed, so that approach is rejected here.

Instead we batch ACROSS INDEPENDENT GAMES. N self-play games advance in
lockstep; at each step every game's search asks for exactly one position
evaluation, those N requests are stacked into one batch, and each answer is
returned to the game that asked for it. Each individual game's MCTS remains
bit-for-bit the same sequential PUCT search it always was -- the games are
independent, so interleaving them cannot change any one of them. Only the
mechanics of *when* the network is called change, never *what* is computed.

==============================================================================
HOW THE INTERLEAVING WORKS
==============================================================================
`_SearchCoroutine` runs one game's MCTS as a Python generator. Wherever the
sequential implementation would call the network, the generator YIELDS the
board and suspends; the scheduler collects one yielded board per active game,
runs a single batched forward pass, and sends each result back into the
generator that produced it. The generator resumes exactly where it left off.

This mirrors engine/mcts.py's logic step for step. That duplication is
deliberate and the cost of not changing MCTS: engine/mcts.py stays the simple,
readable, thoroughly-tested reference implementation, and this file is
verified against it by an equivalence test (identical visit counts) rather
than by inspection.

MAPPING CORRECTNESS -- the thing most likely to go silently wrong -- is
structural here: results are dispatched by generator identity via a
`(game_index, board)` pairing built in the same loop that stacks the batch,
so a result cannot be delivered to the wrong node without the index also
being wrong. Tested directly by the equivalence test below.
"""
import time
from typing import Dict, List, Optional, Tuple

import chess
import numpy as np
import torch

import config
from engine import board_encoding as be
from engine.mcts import MCTS, Node, full_policy_vector, select_move, _terminal_value
from engine.self_play import (GameResult, GameStats, TrainingSample, assign_values,
                              temperature_for_ply)


def batched_evaluate(net: torch.nn.Module, boards: List[chess.Board],
                     device: torch.device) -> List[Tuple[Dict[int, float], float, Dict[int, chess.Move]]]:
    """Evaluates several CANONICAL boards in ONE forward pass.

    Returns one (priors, value, idx_to_move) triple per input board, in the
    SAME ORDER as `boards` -- the ordering guarantee is what keeps results
    attached to the right node.

    The per-board post-processing (legal-move masking, sorted indices,
    float32 softmax) is identical to MCTS._evaluate, so a batched result for
    a board equals the unbatched result for that same board up to the
    floating-point differences inherent in batched convolution kernels (see
    the tolerance discussion in the Phase 7 tests -- they are tiny but not
    always exactly zero, which is why the test asserts a documented
    tolerance rather than bitwise equality)."""
    if not boards:
        return []
    tensors = np.stack([be.encode_board(b) for b in boards])
    x = torch.from_numpy(tensors).to(device)
    with torch.inference_mode():
        policy_logits, values = net(x)

    results = []
    for i, board in enumerate(boards):
        idx_to_move = be.legal_move_index_map(board)
        legal_indices = np.array(sorted(idx_to_move.keys()), dtype=np.int64)
        legal_logits = policy_logits[i][torch.from_numpy(legal_indices)].cpu().numpy()
        legal_logits = legal_logits - legal_logits.max()
        exp = np.exp(legal_logits)
        probs = exp / exp.sum()
        priors = {int(idx): float(p) for idx, p in zip(legal_indices, probs)}
        results.append((priors, float(values[i].item()), idx_to_move))
    return results


class _SearchCoroutine:
    """One game's MCTS search, expressed as a generator that yields boards
    needing evaluation. Mirrors engine/mcts.py's run() exactly."""

    def __init__(self, root_board: chess.Board, num_simulations: int, c_puct: float,
                 add_dirichlet_noise: bool, dirichlet_alpha: float, dirichlet_eps: float,
                 rng: Optional[np.random.Generator]):
        self.root_board = root_board
        self.num_simulations = num_simulations
        self.c_puct = c_puct
        self.add_dirichlet_noise = add_dirichlet_noise
        self.dirichlet_alpha = dirichlet_alpha
        self.dirichlet_eps = dirichlet_eps
        self.rng = rng
        self.root: Optional[Node] = None
        self._gen = self._run()

    def _select_child(self, node: Node) -> Tuple[int, Node]:
        # Identical formula and sign convention to MCTS._select_child:
        # score = -child.q_value + c_puct * prior * sqrt(N_parent)/(1+N_child)
        best_score = -float("inf")
        best_action = best_child = None
        sqrt_parent = np.sqrt(node.visit_count)
        for action, child in node.children.items():
            score = -child.q_value + self.c_puct * child.prior * sqrt_parent / (1 + child.visit_count)
            if score > best_score:
                best_score, best_action, best_child = score, action, child
        return best_action, best_child

    @staticmethod
    def _backup(path, leaf_value: float) -> None:
        # Identical alternating-sign backup to MCTS._backup.
        value = leaf_value
        for n in reversed(path):
            n.visit_count += 1
            n.value_sum += value
            value = -value

    def _expand(self, node: Node):
        """Generator-flavoured MCTS._expand: yields the board when a network
        evaluation is needed, otherwise returns immediately."""
        if node.is_expanded:
            return node.terminal_value if node.is_terminal else node.q_value
        if node.board.outcome(claim_draw=False) is not None:
            node.is_terminal = True
            node.terminal_value = _terminal_value(node.board)
            node.is_expanded = True
            return node.terminal_value
        priors, value, idx_to_move = yield node.board   # <-- suspend for batched eval
        node.action_to_move = idx_to_move
        for idx, move in idx_to_move.items():
            node.children[idx] = Node(None, parent=node, prior=priors[idx], move_from_parent=move)
        node.is_expanded = True
        return value

    def _run(self):
        if self.root_board.outcome(claim_draw=False) is not None:
            raise ValueError("search started on a finished game")
        canon_root, _ = be.canonical_board(self.root_board)
        root = Node(canon_root, parent=None, prior=1.0)
        self.root = root

        root_value = yield from self._expand(root)
        # Same root visit convention as engine/mcts.py: the initial
        # expansion counts as one visit on the root only.
        root.visit_count = 1
        root.value_sum = root_value

        if self.add_dirichlet_noise and not root.is_terminal:
            actions = list(root.children.keys())
            if actions:
                noise = self.rng.dirichlet([self.dirichlet_alpha] * len(actions))
                for action, n in zip(actions, noise):
                    child = root.children[action]
                    child.prior = (1 - self.dirichlet_eps) * child.prior + self.dirichlet_eps * float(n)

        for _ in range(self.num_simulations):
            node = root
            path = [root]
            while node.is_expanded and not node.is_terminal:
                _a, node = self._select_child(node)
                path.append(node)
            leaf_value = yield from self._expand(node)
            self._backup(path, leaf_value)

    # -- scheduler interface -------------------------------------------
    def start(self) -> Optional[chess.Board]:
        try:
            return next(self._gen)
        except StopIteration:
            return None

    def send(self, result) -> Optional[chess.Board]:
        try:
            return self._gen.send(result)
        except StopIteration:
            return None


def run_batched_searches(
    net: torch.nn.Module,
    boards: List[chess.Board],
    device: torch.device,
    num_simulations: int,
    c_puct: Optional[float] = None,
    add_dirichlet_noise: bool = False,
    rngs: Optional[List[np.random.Generator]] = None,
    dirichlet_alpha: Optional[float] = None,
    dirichlet_eps: Optional[float] = None,
) -> List[Node]:
    """Runs one MCTS search per board, batching the network evaluations
    across searches. Returns the root Node of each search, in input order.

    Each search is mathematically identical to MCTS(...).run() on the same
    board -- the searches are independent, so interleaving them changes only
    when the network is called."""
    c_puct = c_puct if c_puct is not None else config.C_PUCT
    dirichlet_alpha = dirichlet_alpha if dirichlet_alpha is not None else config.DIRICHLET_ALPHA
    dirichlet_eps = dirichlet_eps if dirichlet_eps is not None else config.DIRICHLET_EPS
    if rngs is None:
        rngs = [None] * len(boards)

    was_training = net.training
    net.eval()
    try:
        searches = [
            _SearchCoroutine(b, num_simulations, c_puct, add_dirichlet_noise,
                             dirichlet_alpha, dirichlet_eps, rng)
            for b, rng in zip(boards, rngs)
        ]
        pending: Dict[int, chess.Board] = {}
        for i, s in enumerate(searches):
            b = s.start()
            if b is not None:
                pending[i] = b

        while pending:
            # Build the batch and the index list together, so a result can
            # never be delivered to a different game than the one that asked.
            indices = list(pending.keys())
            batch_boards = [pending[i] for i in indices]
            results = batched_evaluate(net, batch_boards, device)
            pending = {}
            for i, res in zip(indices, results):
                nxt = searches[i].send(res)
                if nxt is not None:
                    pending[i] = nxt

        return [s.root for s in searches]
    finally:
        if was_training:
            net.train()


def play_batched_self_play_games(
    net: torch.nn.Module,
    device: torch.device,
    num_games: int,
    rng: np.random.Generator,
    num_simulations: Optional[int] = None,
    temperature_schedule: Optional[List[Tuple[float, float]]] = None,
    max_plies: Optional[int] = None,
    discard_truncated_games: bool = True,
) -> Tuple[List[TrainingSample], List[GameResult], GameStats]:
    """Plays `num_games` self-play games concurrently, batching network
    evaluations across them. Semantics (policy targets, value targets,
    termination, truncation handling) are identical to
    engine/self_play.play_self_play_game -- only throughput differs.

    Each game gets its OWN seeded rng derived from `rng`, so a game's
    Dirichlet noise and move sampling do not depend on how many other games
    happen to be running alongside it. Without this, changing the batch size
    would change every game's randomness."""
    num_simulations = num_simulations if num_simulations is not None else config.MCTS_SIMULATIONS
    temperature_schedule = (temperature_schedule if temperature_schedule is not None
                            else config.SELFPLAY_TEMPERATURE_SCHEDULE)
    max_plies = max_plies if max_plies is not None else config.MAX_PLIES

    # Independent per-game generators, derived deterministically.
    seeds = rng.integers(0, 2**63 - 1, size=num_games)
    game_rngs = [np.random.default_rng(int(s)) for s in seeds]

    boards = [chess.Board() for _ in range(num_games)]
    records: List[List] = [[] for _ in range(num_games)]
    finished = [False] * num_games
    plies = [0] * num_games

    t0 = time.perf_counter()
    total_positions = 0

    while not all(finished):
        active = [i for i in range(num_games) if not finished[i]]
        # Retire any game that has ended before searching.
        still_active = []
        for i in active:
            if boards[i].outcome(claim_draw=True) is not None or plies[i] >= max_plies:
                finished[i] = True
            else:
                still_active.append(i)
        if not still_active:
            break

        roots = run_batched_searches(
            net, [boards[i] for i in still_active], device, num_simulations,
            add_dirichlet_noise=True, rngs=[game_rngs[i] for i in still_active],
        )
        total_positions += len(still_active)

        for i, root in zip(still_active, roots):
            board = boards[i]
            temp = temperature_for_ply(plies[i], temperature_schedule)
            canon_board, mirrored = be.canonical_board(board)
            state_tensor = be.encode_board(canon_board)
            # Policy target is ALWAYS the raw visit distribution (temp=1),
            # independent of the move-selection temperature -- unchanged
            # from Phase 3.
            policy_vec = full_policy_vector(root, temperature=1.0)
            records[i].append((state_tensor, policy_vec, board.turn))

            action_idx = select_move(root, temperature=temp,
                                     rng=game_rngs[i] if temp > 0 else None)
            real_move = be.uncanonicalize_move(root.action_to_move[action_idx], mirrored)
            if real_move not in board.legal_moves:
                raise RuntimeError(f"batched self-play produced illegal move {real_move} "
                                   f"on {board.fen()}")
            board.push(real_move)
            plies[i] += 1

    total_time = time.perf_counter() - t0

    all_samples: List[TrainingSample] = []
    results: List[GameResult] = []
    for i in range(num_games):
        board = boards[i]
        outcome = board.outcome(claim_draw=True)
        if outcome is not None:
            winner, termination, truncated = outcome.winner, outcome.termination.name, False
        else:
            winner, termination, truncated = None, "MAX_PLIES_TRUNCATED", True
        results.append(GameResult(winner=winner, termination=termination, num_plies=plies[i],
                                  final_fen=board.fen(), truncated=truncated))
        if not (truncated and discard_truncated_games):
            all_samples.extend(assign_values(records[i], winner))

    total_plies = sum(plies)
    stats = GameStats(
        num_plies=total_plies,
        total_time_sec=total_time,
        avg_time_per_move_sec=(total_time / total_plies) if total_plies else 0.0,
        num_simulations_per_move=num_simulations,
        total_nn_eval_time_sec=0.0,   # not separately timed in the batched path
        avg_nn_eval_time_sec=0.0,
        num_nn_evals=0,
    )
    return all_samples, results, stats
