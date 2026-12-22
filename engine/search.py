"""
engine/search.py -- the play-strength MCTS used for actual games (UCI, the
web app, rating matches, fast self-play).

engine/mcts.py remains the small, exhaustively-tested reference PUCT search
of Phases 2-7. This module keeps its two core conventions -- values are
always from the perspective of the side to move at a node, and they flip
sign at every ply on the way up -- and adds what a search needs to actually
play well at a few thousand nodes per move:

BATCHED LEAF EVALUATION WITH VIRTUAL LOSS
    Up to `batch_size` leaves are collected per network call. While a path
    is pending, each edge on it carries a virtual loss (N += 1, W -= 1) so
    the next descent explores elsewhere. Network calls on a CPU are several
    times cheaper per position in batches of 8-32 than one at a time. (The
    reference search deliberately avoided this to stay bit-identical to the
    textbook algorithm; for playing strength the trade is well worth it, as
    in every modern AlphaZero-style engine.)

FIRST-PLAY URGENCY REDUCTION
    An unvisited move is valued at  Q(parent) - fpu * sqrt(sum of visited
    priors)  instead of 0, so the search does not waste visits on unlikely
    moves in won positions or ignore them in lost ones (Leela's default).

CPUCT GROWING WITH VISITS
    cpuct(N) = c + c_factor * ln((N + c_base) / c_base), Leela's schedule.

REAL GAME RULES INSIDE THE TREE
    Each node remembers its position key. A position that repeats an earlier
    position on the path or in the game history (since the last capture or
    pawn move) is scored as a draw, as is the 50-move rule and insufficient
    material -- the reference search had no history and could not see these.

MATE SOLVER
    A move that delivers mate is a PROVEN win. A node with a proven-winning
    move is itself proven won (and its parent's move into it proven lost); a
    node whose every move is proven lost is proven lost. Proven wins are
    always chosen, proven losses never (unless nothing else exists). This is
    what lets a small network finish games instead of shuffling.

TREE REUSE
    After our move and the opponent's reply, the matching grandchild becomes
    the new root, keeping the statistics already gathered for it.

TIME MANAGEMENT
    Nodes, fixed move time, or a game clock. With a clock the search stops
    early once the most-visited move cannot be overtaken in the time left.
"""
import math
import time
from dataclasses import dataclass, field
from typing import Callable, Dict, List, Optional, Tuple

import chess
import numpy as np

import config
from engine import fastboard as fb

INF = float("inf")


def _kingless(board: chess.Board) -> bool:
    """A side has no king (a position set up by hand): it can't be mated, and loses when all its pieces are captured,
    so 'not enough material to mate' is no draw there."""
    return board.king(chess.WHITE) is None or board.king(chess.BLACK) is None


def q_to_cp(q: float) -> int:
    """Leela's mapping from expected-score difference to centipawns."""
    q = max(-0.999, min(0.999, q))
    return int(round(90.0 * math.tan(1.5637541897 * q)))


def _forced_mate_by_checks(b: chess.Board, n: int, budget: list) -> bool:
    """Can the side to move force mate within n moves using only checking
    moves? (Defender replies are all considered.) `budget` caps the work."""
    for m in b.legal_moves:
        if budget[0] <= 0:
            return False
        if not b.gives_check(m):
            continue
        budget[0] -= 1
        b.push(m)
        if b.is_checkmate():
            b.pop()
            return True
        if n > 1:
            replies = list(b.legal_moves)
            forced = bool(replies)
            for r in replies:
                b.push(r)
                ok = _forced_mate_by_checks(b, n - 1, budget)
                b.pop()
                if not ok:
                    forced = False
                    break
            if forced:
                b.pop()
                return True
        b.pop()
    return False


def allows_forced_mate(board: chess.Board, move: chess.Move, depth: int = 4, budget: int = 6000) -> bool:
    """Tactical safety net used before committing to a move: True if after
    `move` the opponent can force mate within `depth` moves through a
    sequence of checks (every defence considered).

    Why it exists: with a few thousand nodes, a tree search guided by a
    confident value network can walk into a short forcing sequence it never
    explored. Seen in a rated game: Tabula was +3 against Stockfish-1700 and
    played Nc4, allowing ...Qg6+ and a mate in three. Only checking moves are
    expanded, so this stays cheap (a few ms typically); `budget` bounds the
    worst case, and running out of budget counts as "no mate found"."""
    b = board.copy(stack=False)
    b.push(move)
    if b.is_game_over():
        return False
    return _forced_mate_by_checks(b, depth, [budget])


class Node:
    __slots__ = ("moves", "idx", "P", "N", "W", "proven", "children", "n", "w", "sumN",
                 "expanded", "terminal", "tval", "solved", "win_idx", "key", "irrev", "planes",
                 "pending", "board")

    def __init__(self):
        self.moves: List[chess.Move] = []
        self.idx: List[int] = []
        self.P = None
        self.N = None
        self.W = None
        self.proven = None
        self.children: List[Optional["Node"]] = []
        self.n = 0
        self.w = 0.0
        self.sumN = 0.0
        self.expanded = False
        self.terminal = False
        self.tval = 0.0
        self.solved = 0          # +1 side to move wins (proven), -1 loses, 0 unknown
        self.win_idx = -1
        self.key = None
        self.irrev = False
        self.planes = None
        self.pending = False
        self.board = None        # this node's position, kept so children need one push, not a replay

    def q(self) -> float:
        return self.w / self.n if self.n else 0.0


@dataclass
class SearchResult:
    best_move: chess.Move
    value: float                       # root value for the side to move, in [-1, 1]
    cp: int
    nodes: int                         # simulations this search
    time_sec: float
    pv: List[chess.Move]
    moves: List[chess.Move]            # root moves ...
    visits: List[int]                  # ... and their visit counts
    q_values: List[float]
    priors: List[float]
    depth: int
    seldepth: int
    tree_nodes: int                    # total visits under the root incl. reused ones
    mate_in: Optional[int] = None
    stopped_early: bool = False
    nn_batches: int = 0

    def visit_policy(self) -> Dict[chess.Move, float]:
        tot = sum(self.visits)
        return {m: v / tot for m, v in zip(self.moves, self.visits)} if tot else {}


class Search:
    def __init__(self, evaluator, *, cpuct: float = None, cpuct_base: float = None,
                 cpuct_factor: float = None, fpu_reduction: float = None,
                 policy_temperature: float = None, batch_size: int = None,
                 max_collisions: int = None, move_overhead: float = 0.05):
        self.evaluator = evaluator
        self.cpuct = config.SEARCH_CPUCT if cpuct is None else cpuct
        self.cpuct_base = config.SEARCH_CPUCT_BASE if cpuct_base is None else cpuct_base
        self.cpuct_factor = config.SEARCH_CPUCT_FACTOR if cpuct_factor is None else cpuct_factor
        self.fpu = config.SEARCH_FPU_REDUCTION if fpu_reduction is None else fpu_reduction
        self.ptemp = config.SEARCH_POLICY_TEMPERATURE if policy_temperature is None else policy_temperature
        self.batch_size = batch_size or getattr(evaluator, "preferred_batch", None) or config.SEARCH_BATCH_SIZE
        self.max_collisions = max_collisions or max(2, self.batch_size // 2)
        self.move_overhead = move_overhead
        self.root: Optional[Node] = None
        self.root_board: Optional[chess.Board] = None
        self.nn_positions = 0
        self.nn_time = 0.0
        self.safety_check = True
        self.safety_overrides = 0
        self._final = False
        # Each tree node keeps its own board so a new child costs one copy and
        # one push instead of replaying every move from the root (python-chess
        # pushes dominate the search's own time). Capped to bound memory in
        # very long analyses; beyond the cap the search replays moves as before.
        self.max_kept_boards = 400_000
        self._boards_kept = 0
        # positions remembered from games Tabula lost points in (engine/learn.py)
        self.experience = None

    # ------------------------------------------------------------------
    # node construction / expansion
    # ------------------------------------------------------------------
    def _new_node(self, board: chess.Board, path_nodes: List[Node], hist_keys: frozenset,
                  is_root: bool = False) -> Node:
        node = Node()
        node.key = board._transposition_key()
        node.irrev = board.halfmove_clock == 0
        moves, idx = fb.legal_moves_with_indices(board)
        if not moves:
            node.terminal = True
            node.expanded = True
            if board.is_check() or not board.occupied_co[board.turn]:   # mated, or (no king) every piece captured
                node.tval = -1.0
                node.solved = -1
            else:
                node.tval = 0.0
            return node
        # The root is only ever "finished" by checkmate/stalemate above: a
        # repeated or 50-move position at the root is a claimable draw, and
        # claiming it is the game controller's decision, not the search's.
        if not is_root and (board.halfmove_clock >= 100 or (board.is_insufficient_material() and not _kingless(board)) or
                            self._is_repetition(node, path_nodes, hist_keys)):
            node.terminal = True
            node.expanded = True
            node.tval = 0.0
            return node
        node.moves = moves
        node.idx = idx
        node.planes = fb.board_planes(board)
        return node

    @staticmethod
    def _is_repetition(node: Node, path_nodes: List[Node], hist_keys: frozenset) -> bool:
        if node.irrev:
            return False
        key = node.key
        # ancestors, nearest first; same side to move every second ply
        for k in range(len(path_nodes) - 2, -1, -2):
            a = path_nodes[k]
            if a.key == key:
                return True
        # stop at the most recent irreversible move on the path
        for a in path_nodes[1:]:
            if a.irrev:
                return False
        return key in hist_keys

    def _expand(self, node: Node, logits_row: np.ndarray):
        l = logits_row[node.idx].astype(np.float64)
        if self.ptemp != 1.0:
            l = l / self.ptemp
        l -= l.max()
        p = np.exp(l)
        p /= p.sum()
        if self.experience is not None:
            p = self.experience.adjust(node.key, node.moves, p)
        k = len(node.moves)
        node.P = p
        node.N = np.zeros(k, dtype=np.float64)
        node.W = np.zeros(k, dtype=np.float64)
        node.proven = np.zeros(k, dtype=np.int8)
        node.children = [None] * k
        node.expanded = True
        node.planes = None

    # ------------------------------------------------------------------
    # selection
    # ------------------------------------------------------------------
    def _select(self, node: Node) -> int:
        if node.win_idx >= 0:
            return node.win_idx
        N = node.N
        sumN = node.sumN
        cpuct = self.cpuct + self.cpuct_factor * math.log((sumN + self.cpuct_base) / self.cpuct_base)
        visited = N > 0
        fpu = node.q() - self.fpu * math.sqrt(float(node.P[visited].sum())) if node.n else 0.0
        q = np.where(visited, node.W / np.maximum(N, 1.0), fpu)
        score = q + (cpuct * math.sqrt(max(sumN, 1.0))) * node.P / (1.0 + N)
        if node.solved == 0 and node.proven.any():
            losing = node.proven < 0
            if not losing.all():
                score = np.where(losing, -INF, score)
        return int(np.argmax(score))

    # ------------------------------------------------------------------
    # backup (with the mate solver)
    # ------------------------------------------------------------------
    @staticmethod
    def _backup(path: List[Tuple[Node, int]], leaf: Node, value: float):
        """`value` is from the LEAF's side to move. Removes the virtual loss
        that _gather added along `path`."""
        leaf.n += 1
        leaf.w += value
        x = -value
        solved = leaf.solved
        for node, i in reversed(path):
            node.W[i] += 1.0 + x          # +1 undoes the virtual loss
            node.n += 1
            node.w += x
            if solved == -1 and node.solved == 0:      # move i mates / wins by force
                node.proven[i] = 1
                node.solved = 1
                node.win_idx = i
            elif solved == 1 and node.proven[i] == 0:  # move i loses by force
                node.proven[i] = -1
                if node.solved == 0 and (node.proven == -1).all():
                    node.solved = -1
            solved = node.solved
            x = -x

    @staticmethod
    def _revert(path: List[Tuple[Node, int]]):
        for node, i in path:
            node.N[i] -= 1.0
            node.W[i] += 1.0
            node.sumN -= 1.0

    # ------------------------------------------------------------------
    # one batch of simulations
    # ------------------------------------------------------------------
    def _gather(self, root: Node, root_board: chess.Board, hist_keys: frozenset, max_leaves: int):
        leaves = []
        collisions = 0
        terminal_hits = 0
        depth_sum = 0
        max_depth = 0
        while len(leaves) < max_leaves and collisions < self.max_collisions:
            node = root
            base = root_board            # nearest position on the path we hold a board for
            pending_moves = []           # moves played since `base`
            path: List[Tuple[Node, int]] = []
            path_nodes = [root]
            while node.expanded and not node.terminal:
                i = self._select(node)
                node.N[i] += 1.0
                node.W[i] -= 1.0
                node.sumN += 1.0
                path.append((node, i))
                child = node.children[i]
                if child is None:
                    board = base.copy(stack=False)
                    for mv in pending_moves:
                        board.push(mv)
                    board.push(node.moves[i])
                    child = self._new_node(board, path_nodes, hist_keys)
                    if self._boards_kept < self.max_kept_boards and not child.terminal:
                        child.board = board
                        self._boards_kept += 1
                    node.children[i] = child
                elif child.board is not None:
                    base = child.board
                    pending_moves = []
                else:
                    pending_moves.append(node.moves[i])
                path_nodes.append(child)
                node = child
            d = len(path)
            depth_sum += d
            max_depth = max(max_depth, d)
            if node.terminal:
                self._backup(path, node, node.tval)
                terminal_hits += 1
                if terminal_hits > 4 * max_leaves:   # the whole tree is solved / terminal
                    break
                continue
            if node.pending:
                self._revert(path)
                collisions += 1
                continue
            node.pending = True
            leaves.append((path, node))
        return leaves, terminal_hits, depth_sum, max_depth

    def _evaluate(self, leaves):
        x = np.stack([leaf.planes for _, leaf in leaves])
        t = time.perf_counter()
        logits, values, _wdl = self.evaluator(x)
        self.nn_time += time.perf_counter() - t
        self.nn_positions += len(leaves)
        for j, (path, leaf) in enumerate(leaves):
            self._expand(leaf, logits[j])
            leaf.pending = False
            self._backup(path, leaf, float(values[j]))

    # ------------------------------------------------------------------
    # root handling
    # ------------------------------------------------------------------
    @staticmethod
    def _history_keys(board: chess.Board) -> frozenset:
        """Keys of earlier positions in the real game that can still repeat
        (since the last capture / pawn move), excluding the current one."""
        keys = set()
        b = board.copy()
        n = min(board.halfmove_clock, len(b.move_stack))
        for _ in range(n):
            b.pop()
            keys.add(b._transposition_key())
        return frozenset(keys)

    def _reuse_root(self, board: chess.Board) -> Optional[Node]:
        if self.root is None or self.root_board is None or not self.root.expanded:
            return None
        old, new = self.root_board, board
        ol, nl = len(old.move_stack), len(new.move_stack)
        if nl < ol or nl - ol > 4 or old.move_stack != new.move_stack[:ol]:
            return None
        if old.root().fen() != new.root().fen():
            return None
        node = self.root
        for mv in new.move_stack[ol:]:
            if not node.expanded or node.terminal:
                return None
            try:
                i = node.moves.index(mv)
            except ValueError:
                return None
            node = node.children[i]
            if node is None or not node.expanded or node.terminal:
                return None
        return node

    def _prepare_root(self, board: chess.Board, reuse: bool):
        root = self._reuse_root(board) if reuse else None
        hist = self._history_keys(board)
        if root is None:
            self._boards_kept = 0
            root = self._new_node(board, [], hist, is_root=True)
            if root.terminal:
                raise ValueError(f"search called on a finished position: {board.fen()}")
            logits, values, _ = self.evaluator(root.planes[None])
            self._expand(root, logits[0])
            root.n = 1
            root.w = float(values[0])
        # the reused root may hold a stale proven state relative to new history; keep it
        self.root = root
        self.root_board = board.copy()
        return root, hist

    @staticmethod
    def _add_noise(root: Node, rng, alpha=0.3, eps=0.25):
        noise = rng.dirichlet([alpha] * len(root.moves))
        root.P = (1 - eps) * root.P + eps * noise

    # ------------------------------------------------------------------
    # public entry point
    # ------------------------------------------------------------------
    def search(self, board: chess.Board, nodes: Optional[int] = None, movetime: Optional[float] = None,
               clock: Optional[dict] = None, stop_event=None, info_callback: Optional[Callable] = None,
               reuse_tree: bool = True, noise: bool = False, rng=None, min_nodes: int = 1) -> SearchResult:
        """Searches `board` (the real game board, WITH move history) and
        returns the chosen move. Limits: `nodes` simulations, `movetime`
        seconds, or `clock` = {"time": s, "inc": s, "movestogo": n|None}."""
        t0 = time.perf_counter()
        root, hist = self._prepare_root(board, reuse_tree and not noise)
        if noise:
            if rng is None:
                raise ValueError("noise=True requires an rng")
            self._add_noise(root, rng)

        budget_time = None
        if movetime is not None:
            budget_time = max(0.01, movetime - self.move_overhead)
        elif clock is not None:
            budget_time = self.allocate_time(clock, board)
        if nodes is None and budget_time is None:
            nodes = 800
        hard_time = budget_time
        if clock is not None and budget_time is not None:
            hard_time = min(budget_time * 2.0, max(0.02, clock["time"] * 0.3 - self.move_overhead))

        start_visits = root.n
        sims = 0
        batches = 0
        depth_total = 0
        seldepth = 0
        last_info = t0
        stopped_early = False
        legal_count = len(root.moves)

        while True:
            if stop_event is not None and stop_event.is_set() and sims >= min_nodes:
                break
            if root.solved != 0 and sims >= min_nodes:
                break
            if legal_count == 1 and sims >= 1 and (nodes is None or nodes > 1):
                break
            elapsed = time.perf_counter() - t0
            if nodes is not None and sims >= nodes:
                break
            if budget_time is not None and elapsed >= budget_time:
                # allow overrun up to hard_time if the best move is still unclear
                if not (hard_time and elapsed < hard_time and self._unclear(root)):
                    break
            if budget_time is not None and sims > 64 and self._decided(root, elapsed, budget_time, sims):
                stopped_early = True
                break
            want = self.batch_size
            if nodes is not None:
                want = max(1, min(want, nodes - sims))
            leaves, term_hits, dsum, dmax = self._gather(root, board, hist, want)
            depth_total += dsum
            seldepth = max(seldepth, dmax)
            if leaves:
                self._evaluate(leaves)
                batches += 1
            sims += len(leaves) + term_hits
            if not leaves and term_hits == 0:
                break
            if info_callback is not None and time.perf_counter() - last_info > getattr(self, "info_interval", 1.0):
                last_info = time.perf_counter()
                info_callback(self._result(root, board, sims, time.perf_counter() - t0, depth_total, seldepth,
                                           start_visits, stopped_early, batches))
        self._final = True
        try:
            return self._result(root, board, sims, time.perf_counter() - t0, depth_total, seldepth,
                                start_visits, stopped_early, batches)
        finally:
            self._final = False

    @staticmethod
    def _unclear(root: Node) -> bool:
        if root.solved != 0:
            return False
        N = root.N
        if len(N) < 2:
            return False
        order = np.argsort(-N)
        best, second = order[0], order[1]
        qb = root.W[best] / max(N[best], 1)
        qs = root.W[second] / max(N[second], 1)
        # most visits but clearly lower Q than the runner-up -> keep thinking
        return N[second] > 0.6 * N[best] or qs > qb + 0.05

    @staticmethod
    def _decided(root: Node, elapsed: float, budget: float, sims: int) -> bool:
        N = root.N
        if len(N) < 2:
            return True
        rate = sims / max(elapsed, 1e-6)
        remaining = rate * max(0.0, budget - elapsed)
        top2 = np.partition(N, -2)[-2:]
        return top2[1] - top2[0] > remaining

    def allocate_time(self, clock: dict, board: chess.Board) -> float:
        remaining = max(0.0, clock.get("time", 0.0) - self.move_overhead)
        inc = clock.get("inc", 0.0) or 0.0
        mtg = clock.get("movestogo")
        if mtg:
            moves_left = max(1, mtg)
        else:
            moves_left = max(12, 40 - board.fullmove_number // 3)
        alloc = remaining / moves_left + 0.8 * inc
        alloc = min(alloc, remaining * 0.25)
        return max(0.02, alloc)

    # ------------------------------------------------------------------
    def _pv(self, root: Node, limit: int = 12) -> List[chess.Move]:
        pv = []
        node = root
        while node is not None and node.expanded and not node.terminal and len(pv) < limit:
            if node is root:
                i = self._safe_choice(root, self.root_board) if self._final else self._choose(root)
            elif node.win_idx >= 0:
                i = node.win_idx
            else:
                if node.N is None or node.N.max() <= 0:
                    break
                i = int(np.argmax(node.N))
            pv.append(node.moves[i])
            node = node.children[i]
        return pv

    def lines(self, k: int = 3, limit: int = 12):
        """Top-k root moves with their principal variations, for multi-line
        analysis displays: [(moves, q for the side to move, visits), ...]."""
        root = self.root
        if root is None or not root.expanded or root.N is None:
            return []
        out = []
        for i in np.argsort(-root.N)[:k]:
            i = int(i)
            if root.N[i] <= 0:
                break
            pv = [root.moves[i]]
            node = root.children[i]
            while node is not None and node.expanded and not node.terminal and len(pv) < limit:
                if node.win_idx >= 0:
                    j = node.win_idx
                else:
                    if node.N is None or node.N.max() <= 0:
                        break
                    j = int(np.argmax(node.N))
                pv.append(node.moves[j])
                node = node.children[j]
            out.append((pv, float(root.W[i] / root.N[i]), int(root.N[i])))
        return out

    def _mate_distance(self, root: Node) -> Optional[int]:
        """Moves to mate along the proven line (positive = we mate)."""
        if root.solved == 0:
            return None
        plies = 0
        node = root
        while node is not None and not node.terminal and plies < 200:
            if node.win_idx >= 0:
                i = node.win_idx
            else:
                if node.N is None:
                    return None
                i = int(np.argmax(node.N))
            node = node.children[i]
            plies += 1
        moves = (plies + 1) // 2
        return moves if root.solved == 1 else -moves

    def _choose(self, root: Node) -> int:
        if root.win_idx >= 0:
            return root.win_idx
        N = root.N.copy()
        if root.proven is not None and (root.proven < 0).any() and not (root.proven < 0).all():
            N[root.proven < 0] = -1
        best = int(np.argmax(N))
        # tie-break equal visit counts by Q
        ties = np.nonzero(N == N[best])[0]
        if len(ties) > 1:
            qs = root.W[ties] / np.maximum(root.N[ties], 1)
            best = int(ties[int(np.argmax(qs))])
        return best

    def _safe_choice(self, root: Node, board: chess.Board) -> int:
        """The most-visited move that does not allow a forced mate by checks
        (up to 4 moves deep: that covers smothered-mate patterns such as
        Nf7+ Kg8 Nh6+ Kh8 Qg8+ Rxg8 Nf7#); falls back to the plain choice if
        every candidate does."""
        i = self._choose(root)
        if root.win_idx >= 0:
            return i
        if self.experience is not None:
            hit = self.experience.lookup(root.key)
            if hit is not None and root.moves[i] == hit[0] and hit[1] in root.moves:
                j = root.moves.index(hit[1])      # remembered mistake: play the remembered improvement
                if root.proven is None or root.proven[j] >= 0:
                    i = j
        if not self.safety_check:
            return i
        if not allows_forced_mate(board, root.moves[i]):
            return i
        order = [int(j) for j in np.argsort(-root.N) if root.N[j] > 0][:6]
        for j in order:
            if j != i and (root.proven is None or root.proven[j] >= 0) \
                    and not allows_forced_mate(board, root.moves[j]):
                self.safety_overrides += 1
                return j
        return i

    def _result(self, root, board, sims, elapsed, depth_total, seldepth, start_visits, stopped_early, batches):
        i = self._safe_choice(root, board) if self._final else self._choose(root)
        nb = max(root.N[i], 1.0)
        q = root.W[i] / nb if root.N[i] > 0 else root.q()
        if root.solved == 1:
            q = 1.0
        elif root.solved == -1:
            q = -1.0
        mate = self._mate_distance(root)
        cp = q_to_cp(q)
        return SearchResult(
            best_move=root.moves[i], value=float(q), cp=cp, nodes=int(sims), time_sec=elapsed,
            pv=self._pv(root), moves=list(root.moves), visits=[int(v) for v in root.N],
            q_values=[float(w / n) if n > 0 else 0.0 for w, n in zip(root.W, root.N)],
            priors=[float(p) for p in root.P], depth=int(round(depth_total / max(sims, 1))) + 1,
            seldepth=int(seldepth), tree_nodes=int(root.n), mate_in=mate, stopped_early=stopped_early,
            nn_batches=batches,
        )

    def advance(self, board: chess.Board):
        """Hint that the game moved on (keeps the tree for reuse)."""
        pass

    def clear(self):
        self.root = None
        self.root_board = None
        self._boards_kept = 0
