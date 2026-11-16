"""
engine/mcts.py — AlphaZero-style Monte Carlo Tree Search with PUCT.

==============================================================================
VALUE-PERSPECTIVE CONVENTION (read this before touching backup/selection code)
==============================================================================
Every Node wraps a CANONICAL board (board.turn == chess.WHITE always — see
engine/board_encoding.py). The network's value output for a position is
defined as: "how good is this position for the player about to move here."
That is also exactly what each Node's `.q_value` (= value_sum / visit_count)
represents: the average outcome from the perspective of THAT NODE'S OWN
mover, not the root's mover, not any fixed color.

This matters because the mover alternates every single ply. Two consequences
follow, both implemented and both explicitly tested:

1. SELECTION (picking a child from a parent): a child's `.q_value` is stated
   in the CHILD's mover's terms. But the parent is choosing on behalf of its
   OWN mover, and the child's mover is the parent's opponent. So from the
   parent's point of view, a child that is great for the child's mover
   (`child.q_value` near +1) is BAD for the parent's mover. The value used in
   PUCT selection is therefore `-child.q_value`, not `child.q_value` directly.
   Forgetting this negation is the single most common AlphaZero-implementation
   bug — an engine that negates nowhere, or negates twice, still "runs
   without crashing" but silently prefers moves that help its opponent. This
   is why the test suite includes a forced mate-in-one search using a mock
   network with a CONSTANT value output (so the search has zero information
   from the network about who's winning) — if the sign convention here were
   wrong, that test would fail to find the mate, because it relies entirely
   on the backup/selection sign logic being right.

2. BACKUP (propagating a leaf's value up to the root after a simulation):
   a value that is good for the leaf's mover is bad for the leaf's parent's
   mover, good for the grandparent's mover, and so on — it must flip sign at
   EVERY step up the path, not just once. See `_backup` below.

TERMINAL DETECTION / REPETITION-HISTORY SEPARATION: a terminal node's value
is defined from the perspective of the player to move AT that terminal
node. Checkmate always means the player to move has been mated (they have
no legal moves and are in check) — so a checkmate node's value is always -1
for the mover at that node, never +1. Draws are 0. See `_terminal_value`.

MCTS nodes only ever have POSITION-LOCAL information — no game history. This is unavoidable, not
an oversight: child nodes are created via `board.copy(stack=False)` (cheap,
correctness-first, per the "don't prematurely optimize" instruction — a full
stack copy at every node would be needlessly expensive), and canonicalization
via `board.mirror()` independently also discards history (verified in
Phase 1: `board.mirror().move_stack == []` even when the source board has
real history). So MCTS terminal detection uses
`board.outcome(claim_draw=False)`, i.e. only outcomes decidable from the
CURRENT position alone: checkmate, stalemate, insufficient material, and the
automatic seventy-five-move / fivefold-repetition rules (the halfmove clock
IS preserved by `copy(stack=False)`, so seventy-five-move detection still
works; fivefold-repetition detection needs history MCTS doesn't have, so it
will simply never fire inside search — not a wrong answer, just a case MCTS
doesn't independently catch).

MCTS deliberately does NOT attempt to detect threefold repetition or claim
the fifty-move rule (`claim_draw=True`'s extra cases) — both require real
game history, which no MCTS node has by construction, and there is no
reliable way to reconstruct it after mirroring. Patching this with another
board-history input feature was considered and rejected (see Phase 1
correction: an earlier repetition-flag plane was removed for exactly this
reason — it was silently always-wrong under canonicalization).

This is a clean division of responsibility, not a gap: the Phase 3 self-play
CONTROLLER maintains the one real `chess.Board` for the actual game, with
full history, and is responsible for deciding when a game ends by
repetition or the fifty-move rule using that real board (`can_claim_*` /
`outcome(claim_draw=True)` on the *real* board, not on any MCTS node). MCTS's
job is narrower and fully correct within that scope: search a subtree and
correctly evaluate whichever position-local terminal states it encounters.

==============================================================================
PUCT FORMULA
==============================================================================
For a parent node and each of its children (one per legal move):

    score(a) = -child.q_value  +  C_PUCT * child.prior * sqrt(parent.visit_count) / (1 + child.visit_count)

The first term is the (parent-perspective) exploitation term; the second is
the exploration term, standard PUCT (Rosin / AlphaGo Zero / AlphaZero-style).
Unvisited children use Q=0 (a simple, commonly-used "first play urgency" of
zero rather than something more elaborate — a reasonable starting point, not
claimed to be tuned).
"""
import math
import time
from typing import Callable, Dict, Optional, Tuple

import chess
import numpy as np
import torch

import config
from engine import board_encoding as be


class Node:
    """A single MCTS tree node, wrapping a CANONICAL board (turn == WHITE)."""

    __slots__ = (
        "_board", "move_from_parent", "parent", "prior", "visit_count", "value_sum",
        "children", "is_expanded", "is_terminal", "terminal_value",
        "action_to_move",
    )

    def __init__(self, board: Optional[chess.Board], parent: Optional["Node"], prior: float,
                 move_from_parent: Optional[chess.Move] = None):
        # PHASE 7 OPTIMIZATION -- LAZY CHILD BOARDS.
        # Previously every child Node was constructed with a fully-built
        # canonical board: for each of a position's ~30 legal moves we did
        # board.copy(stack=False) + push() + mirror(). Profiling showed
        # canonical_board/mirror being called 2601 times for only 123
        # expansions (~21 boards per expansion), because a board was built
        # for EVERY legal move even though most children are never selected
        # in a short search.
        #
        # Now a child stores only the move that reaches it, and its board is
        # materialized on first access (see the `board` property). Selection
        # (PUCT) needs only priors and visit statistics, never a board, so
        # nothing is computed until a node is actually expanded.
        #
        # This changes ONLY when work happens, never what is computed: the
        # materialized board is byte-identical to what the eager version
        # produced (same copy -> same push -> same canonicalization). A
        # Phase 7 test asserts identical visit counts vs the pre-optimization
        # implementation on a deterministic search.
        self._board = board
        self.move_from_parent = move_from_parent
        self.parent = parent
        self.prior = prior
        self.visit_count = 0
        self.value_sum = 0.0
        self.children: Dict[int, "Node"] = {}
        self.is_expanded = False
        self.is_terminal = False
        self.terminal_value = 0.0
        # action_index -> the (canonical-frame) chess.Move it corresponds to.
        # Populated at expansion time; kept around so callers can map a
        # chosen action index back to an actual move without re-decoding.
        self.action_to_move: Dict[int, chess.Move] = {}

    @property
    def board(self) -> chess.Board:
        """The node's CANONICAL board, materialized on first access from the
        parent's board plus the move that reaches this node. Cached
        thereafter, so a node's board is built at most once."""
        if self._board is None:
            parent_board = self.parent.board          # recurses upward if needed
            child_board = parent_board.copy(stack=False)
            child_board.push(self.move_from_parent)
            canon_child, _mirrored = be.canonical_board(child_board)
            self._board = canon_child
        return self._board

    @property
    def q_value(self) -> float:
        """Mean value from the perspective of the player to move AT THIS
        NODE. 0.0 for an unvisited node (first-play-urgency = 0)."""
        if self.visit_count == 0:
            return 0.0
        return self.value_sum / self.visit_count


def _terminal_value(board: chess.Board) -> float:
    """Value for the player to move on a terminal `board`, from that
    player's own perspective. Uses claim_draw=False deliberately: only
    position-local outcomes (checkmate, stalemate, insufficient material,
    seventy-five-move rule, fivefold repetition) are detected here. Claimable
    draws (threefold repetition, fifty-move-rule claim) are NOT checked —
    they require full game history, which no MCTS node has (see module
    docstring, "TERMINAL DETECTION / REPETITION-HISTORY SEPARATION"). The
    Phase 3 self-play controller is responsible for claiming those against
    the real game board."""
    outcome = board.outcome(claim_draw=False)
    assert outcome is not None, "_terminal_value called on a non-terminal board"
    if outcome.winner is None:
        return 0.0
    return 1.0 if outcome.winner == board.turn else -1.0


class MCTS:
    def __init__(
        self,
        net: torch.nn.Module,
        device: torch.device,
        c_puct: float = None,
        dirichlet_alpha: float = None,
        dirichlet_eps: float = None,
    ):
        self.net = net
        self.device = device
        self.c_puct = c_puct if c_puct is not None else config.C_PUCT
        self.dirichlet_alpha = dirichlet_alpha if dirichlet_alpha is not None else config.DIRICHLET_ALPHA
        self.dirichlet_eps = dirichlet_eps if dirichlet_eps is not None else config.DIRICHLET_EPS

        # Lightweight, purely-additive instrumentation (added in Phase 3 to
        # support its performance-measurement requirement; does not affect
        # search behavior/results in any way — Phase 2's test suite was
        # re-run unchanged after adding this and still passes identically).
        self.total_eval_time = 0.0
        self.num_evals = 0

    def reset_stats(self) -> None:
        self.total_eval_time = 0.0
        self.num_evals = 0

    # ------------------------------------------------------------------
    # Network evaluation / expansion
    # ------------------------------------------------------------------

    def _evaluate(self, board: chess.Board) -> Tuple[Dict[int, float], float, Dict[int, chess.Move]]:
        """Runs the network on a CANONICAL board. Returns (masked_priors,
        value) where masked_priors is a dict action_index -> probability
        over LEGAL moves only (softmax renormalized after masking illegal
        actions — requirement #4), and value is the network's raw scalar
        output, i.e. from the perspective of the player to move on `board`."""
        tensor = be.encode_board(board)
        x = torch.from_numpy(tensor).unsqueeze(0).to(self.device)
        _t0 = time.perf_counter()
        # PHASE 7: inference_mode is a strictly stronger no_grad -- it also
        # skips version-counter/view tracking. Same numerics, less bookkeeping.
        with torch.inference_mode():
            policy_logits, value = self.net(x)
        self.total_eval_time += time.perf_counter() - _t0
        self.num_evals += 1

        # PHASE 7: legal_move_index_map avoids allocating and zeroing a dense
        # (4672,) mask that this function never used.
        idx_to_move = be.legal_move_index_map(board)
        # NOTE: indices are SORTED, matching the pre-optimization
        # implementation exactly. This is not cosmetic: the softmax below
        # sums exp() over these entries, and floating-point addition is not
        # associative, so a different iteration order could produce
        # bit-different priors and therefore different visit counts in
        # near-tie cases. Sorting keeps the optimized path bitwise identical
        # to the baseline (asserted by a Phase 7 test).
        legal_indices = np.array(sorted(idx_to_move.keys()), dtype=np.int64)

        # PHASE 7: gather only the LEGAL logits instead of converting the
        # whole 4672-wide row to numpy first. Identical values, less copying.
        # dtype stays float32 (as the baseline's .numpy() produced) -- casting
        # to float64 here would change the softmax result.
        legal_logits = policy_logits[0][torch.from_numpy(legal_indices)].cpu().numpy()
        value = float(value[0].item())

        # numerically stable softmax over legal moves only
        legal_logits = legal_logits - legal_logits.max()
        exp = np.exp(legal_logits)
        probs = exp / exp.sum()

        priors = {int(idx): float(p) for idx, p in zip(legal_indices, probs)}
        return priors, value, idx_to_move

    def _expand(self, node: Node) -> float:
        """Expands `node` in place (creates its children) if it's not
        terminal, or records its terminal value if it is. Returns the leaf
        value to back up: the network's evaluation (own-perspective) for a
        non-terminal node, or the game-theoretic terminal value (own-
        perspective) for a terminal one. Idempotent-ish: safe to call only
        once per node in normal use (run() only calls it on unexpanded
        nodes), but calling it again on an already-terminal node just
        re-returns the stored terminal value without touching the network."""
        if node.is_expanded:
            # Already expanded earlier (e.g. a terminal node revisited on a
            # later simulation) — just hand back what we already know.
            return node.terminal_value if node.is_terminal else node.q_value

        if node.board.outcome(claim_draw=False) is not None:
            node.is_terminal = True
            node.terminal_value = _terminal_value(node.board)
            node.is_expanded = True
            return node.terminal_value

        priors, value, idx_to_move = self._evaluate(node.board)
        node.action_to_move = idx_to_move
        for idx, move in idx_to_move.items():
            # Lazy: no board built here. See Node.__init__ / Node.board.
            node.children[idx] = Node(None, parent=node, prior=priors[idx],
                                      move_from_parent=move)
        node.is_expanded = True
        return value

    # ------------------------------------------------------------------
    # Selection
    # ------------------------------------------------------------------

    def _select_child(self, node: Node) -> Tuple[int, Node]:
        """PUCT selection among node's children. See module docstring for
        the formula and the sign convention (`-child.q_value`, not
        `child.q_value` — this is a parent-perspective score)."""
        best_score = -float("inf")
        best_action = None
        best_child = None
        sqrt_parent_visits = math.sqrt(node.visit_count)
        for action, child in node.children.items():
            exploit = -child.q_value
            explore = self.c_puct * child.prior * sqrt_parent_visits / (1 + child.visit_count)
            score = exploit + explore
            if score > best_score:
                best_score = score
                best_action = action
                best_child = child
        return best_action, best_child

    # ------------------------------------------------------------------
    # Backup
    # ------------------------------------------------------------------

    @staticmethod
    def _backup(path, leaf_value: float) -> None:
        """Propagates `leaf_value` (stated in the LEAF's own-mover
        perspective) up through `path` (root ... leaf, inclusive), flipping
        sign at every step, since the mover alternates every ply. See module
        docstring point 2."""
        value = leaf_value
        for n in reversed(path):
            n.visit_count += 1
            n.value_sum += value
            value = -value

    # ------------------------------------------------------------------
    # Root Dirichlet noise
    # ------------------------------------------------------------------

    def _add_dirichlet_noise(self, root: Node, rng: np.random.Generator) -> None:
        """Mixes Dirichlet noise into the ROOT's children priors only (not
        used anywhere deeper in the tree, and never in evaluation mode —
        requirement #12). Standard AlphaZero-style self-play exploration:
        P'(a) = (1 - eps) * P(a) + eps * noise(a)."""
        actions = list(root.children.keys())
        if not actions:
            return
        noise = rng.dirichlet([self.dirichlet_alpha] * len(actions))
        for action, n in zip(actions, noise):
            child = root.children[action]
            child.prior = (1 - self.dirichlet_eps) * child.prior + self.dirichlet_eps * float(n)

    # ------------------------------------------------------------------
    # Main entry point
    # ------------------------------------------------------------------

    def run(
        self,
        root_board: chess.Board,
        num_simulations: int,
        add_dirichlet_noise: bool = False,
        rng: Optional[np.random.Generator] = None,
    ) -> Node:
        """Runs `num_simulations` PUCT playouts from `root_board` (may be in
        either color's frame — canonicalized internally) and returns the
        expanded root Node. Raises ValueError if `root_board` is already
        game-over (searching a finished game is a caller bug, not something
        to paper over silently). This check uses claim_draw=False (see
        module docstring's terminal-detection section) — a root board that
        is only a CLAIMABLE draw (threefold repetition / fifty-move) will
        NOT raise here, since that determination needs game history that is
        the self-play controller's responsibility, not MCTS's; MCTS will
        search such a position as if the draw hadn't been claimed.

        `add_dirichlet_noise` should be True during self-play training (for
        exploration) and False during evaluation (requirement #12) — this is
        a caller-supplied flag, not inferred, so eval-mode search is
        guaranteed noise-free by construction rather than by convention.
        """
        if root_board.outcome(claim_draw=False) is not None:
            raise ValueError(
                "MCTS.run() called on a board that is already game-over "
                f"({root_board.outcome(claim_draw=False)}). Check "
                "board.outcome(claim_draw=False) before calling search."
            )
        if add_dirichlet_noise and rng is None:
            raise ValueError("add_dirichlet_noise=True requires an rng (np.random.Generator) for reproducibility.")

        was_training = self.net.training
        self.net.eval()
        try:
            canon_root, _root_mirrored = be.canonical_board(root_board)
            root = Node(canon_root, parent=None, prior=1.0)
            root_value = self._expand(root)
            # ROOT VISIT-COUNT CONVENTION (documented explicitly, kept as-is
            # per review — no correctness problem found here):
            # The root's initial expansion counts as one "visit" for the
            # purposes of sqrt(parent.visit_count) in PUCT at the root —
            # otherwise the very first simulation's selection would see
            # visit_count=0 and ignore priors entirely for that one pick.
            # This does NOT count toward num_simulations; the loop below
            # still runs num_simulations additional playouts. Net effect:
            #
            #     root.visit_count == 1 + num_simulations
            #     sum(c.visit_count for c in root.children.values()) == num_simulations
            #
            # These are NOT the same number, and that's intentional — the
            # "+1" lives only on the root itself (from its own expansion,
            # before any simulation ran), never on any child. Later phases
            # (self-play, Phase 3) computing an MCTS policy target MUST use
            # the CHILDREN's visit counts (as policy_from_visits/
            # full_policy_vector already do below), never root.visit_count,
            # since root.visit_count includes that extra +1 and isn't a
            # per-move distribution anyway.
            root.visit_count = 1
            root.value_sum = root_value

            if add_dirichlet_noise and not root.is_terminal:
                self._add_dirichlet_noise(root, rng)

            for _ in range(num_simulations):
                node = root
                path = [root]
                while node.is_expanded and not node.is_terminal:
                    _action, node = self._select_child(node)
                    path.append(node)
                leaf_value = self._expand(node)
                self._backup(path, leaf_value)

            return root
        finally:
            if was_training:
                self.net.train()


# --------------------------------------------------------------------------
# Visit-count policy / move selection (free functions — reusable by
# self-play in a later phase without needing an MCTS instance)
# --------------------------------------------------------------------------


def policy_from_visits(root: Node, temperature: float) -> Dict[int, float]:
    """Requirement #9: visit-count based policy generation.
    pi(a) proportional to N(a)^(1/temperature) for temperature > 0;
    a one-hot on the most-visited action for temperature == 0 (the limit of
    that formula as temperature -> 0, handled directly rather than via a
    literal zero exponent). Returns {action_index: probability} over root's
    children only (already exactly the legal moves at root, since children
    are only ever created for legal moves — requirement #4)."""
    if not root.children:
        raise ValueError("policy_from_visits: root has no children (was it expanded / non-terminal?)")
    if temperature < 0:
        raise ValueError("temperature must be >= 0")

    actions = list(root.children.keys())
    visits = np.array([root.children[a].visit_count for a in actions], dtype=np.float64)

    if temperature == 0:
        probs = np.zeros_like(visits)
        probs[int(np.argmax(visits))] = 1.0
    else:
        # log-space for numerical stability with large visit counts / small temperature
        logs = np.log(visits + 1e-10) / temperature
        logs -= logs.max()
        exp = np.exp(logs)
        probs = exp / exp.sum()

    return {a: float(p) for a, p in zip(actions, probs)}


def full_policy_vector(root: Node, temperature: float) -> np.ndarray:
    """Same as policy_from_visits but scattered into a full
    (ACTION_SPACE_SIZE,) array with zeros at illegal/unexplored actions —
    the shape used for training targets in a later phase."""
    probs = policy_from_visits(root, temperature)
    vec = np.zeros(config.ACTION_SPACE_SIZE, dtype=np.float64)
    for a, p in probs.items():
        vec[a] = p
    return vec


def select_move(root: Node, temperature: float, rng: Optional[np.random.Generator] = None) -> int:
    """Requirement #11: temperature-based sampling from visit counts.
    Returns a chosen action index (root-frame / canonical). temperature=0 is
    deterministic (requirement's "temperature=0 behavior") and needs no rng;
    temperature>0 samples from the distribution and requires an rng, so
    results are reproducible given a seed rather than relying on global
    random state."""
    probs = policy_from_visits(root, temperature)
    if temperature == 0:
        return max(probs, key=probs.get)
    if rng is None:
        raise ValueError("temperature > 0 requires an rng (np.random.Generator) for reproducible sampling.")
    actions = list(probs.keys())
    p = np.array([probs[a] for a in actions])
    return int(rng.choice(actions, p=p))
