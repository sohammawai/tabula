"""
engine/self_play.py — plays a full game of the network against itself using
MCTS, and produces training samples: (canonical state, MCTS visit-count
policy, game-outcome value), all correctly perspective-labeled.

==============================================================================
PURE RL: WHAT THIS MODULE DOES AND DOES NOT DEPEND ON
==============================================================================
This module uses ONLY: the current neural network, engine/mcts.py, and
python-chess's legal-move generation and game-termination rules. It contains
no Stockfish integration, no PGN/opening-book loading, and no external
evaluation of any kind — search below for the string "stockfish" and you
won't find it (there's also an automated test that greps this file's own
source for exactly that, so this stays true as the file evolves).

==============================================================================
TWO BOARDS, TWO JOBS (read this before touching the game loop)
==============================================================================
Phase 2 built MCTS nodes on CANONICAL, history-less boards (mirror() drops
history; children use copy(stack=False)) — deliberately, since MCTS only
ever needs to correctly evaluate POSITION-LOCAL terminal states (checkmate,
stalemate, insufficient material) within a search subtree, not decide when
the actual game is over.

This module owns a SEPARATE, single REAL `chess.Board` for the actual game,
which keeps its FULL move history via normal `board.push()` calls, never
`copy(stack=False)` and never `.mirror()`. All history-dependent rules
(threefold repetition, fifty-move-rule claim) are decided against THIS
board, using `board.outcome(claim_draw=True)` — the "claim_draw=True" here
is intentional and different from MCTS's internal `claim_draw=False`; this
is exactly the division of responsibility Phase 2's corrections established:
MCTS handles position-local terminal states inside a search subtree, the
self-play controller (this module) handles the real game's full-history
termination rules. Before every MCTS call, the loop below explicitly checks
that the real game has not already ended.

==============================================================================
VALUE-TARGET / PERSPECTIVE CONVENTION
==============================================================================
Every recorded sample stores which color was to move in the REAL game at the
moment it was recorded (`mover_color`). Once the game ends with a known
winner (chess.WHITE, chess.BLACK, or None for a draw), each sample's value
target z is assigned independently based on THAT sample's own mover_color,
not a single constant applied to every position:

    z = 0.0                                    if the game was drawn
    z = +1.0   if winner == mover_color         (that sample's mover won)
    z = -1.0   if winner != mover_color         (that sample's mover lost)

This is implemented in `assign_values`, kept as a small separate function
(rather than inlined into the game loop) specifically so it can be unit
tested directly with hand-constructed records and a hand-specified winner,
independent of any actual game or search randomness.

==============================================================================
POLICY-TARGET / TEMPERATURE CONVENTION
==============================================================================
The recorded policy target is ALWAYS the raw, un-temperature-transformed
MCTS visit-count distribution:

    pi_target(a) = N(a) / sum_b N(b)      (temperature == 1, always)

Temperature ONLY affects which move is actually SELECTED and played — it has
no effect on the stored training target. These are two independent uses of
the same visit-count array, computed separately: `full_policy_vector(root,
temperature=1.0)` for the target, `select_move(root, temperature=temp, ...)`
for the move actually played, where `temp` comes from the schedule. In
particular, when the schedule reaches temperature=0 (late game), the move
played becomes deterministic (the most-visited child), but the stored
target still preserves the full visit-count shape — e.g. visit counts
[70, 20, 10] always produce a target of [0.70, 0.20, 0.10], never a one-hot
[1, 0, 0], regardless of what temperature governs move selection at that
ply. (An earlier version of this module used the same schedule-driven
temperature for both purposes, matching the original AlphaZero paper's
convention where pi_a is one object serving both roles — that was changed on
review: collapsing the stored target to one-hot late-game throws away
information a training signal shouldn't have to lose, and decoupling the
two is strictly more informative with no downside.)

==============================================================================
MAX-PLY TRUNCATION: NOT TREATED AS A DRAW BY DEFAULT
==============================================================================
config.SELFPLAY_MAX_PLIES is a SAFETY LIMIT, not a claim about how chess
games actually end. If a game hits it without a natural python-chess
termination (checkmate/stalemate/insufficient material/repetition/fifty- or
seventy-five-move rule), the true outcome is simply UNKNOWN — the position
could easily still be winning or losing for one side. Scoring every such
position z=0 would actively teach the network a falsehood.

So: `GameResult.truncated` is always set accurately (True/False), regardless
of what happens to the samples. But by default (`discard_truncated_games=
True`), a truncated game's samples are NOT generated at all — `samples` is
returned as an empty list, and the caller (e.g. Phase 4's training loop)
sees zero training data from that game, only its statistics. This is
configurable (`discard_truncated_games=False`) for callers that have a
specific, considered reason to want z=0 samples from truncated games anyway
(e.g. some debugging/analysis use), but that is NOT the default, and is not
what Phase 4 should reach for without a specific reason.
"""
import time
from dataclasses import dataclass, field
from typing import List, Optional, Tuple

import chess
import numpy as np
import torch

import config
from engine import board_encoding as be
from engine.mcts import MCTS, full_policy_vector, select_move


@dataclass
class TrainingSample:
    canonical_state: np.ndarray   # (config.NUM_INPUT_PLANES, 8, 8)
    policy: np.ndarray            # (config.ACTION_SPACE_SIZE,)
    value: float                  # z, from the perspective of the mover at this state
    mover_was_white: bool         # which real-game color this sample belonged to (debugging/testing)
    ply: int                      # ply index within the game this sample came from


@dataclass
class GameResult:
    winner: Optional[bool]        # chess.WHITE, chess.BLACK, or None for a draw
    termination: str              # e.g. "CHECKMATE", "INSUFFICIENT_MATERIAL", "MAX_PLIES_TRUNCATED"
    num_plies: int
    final_fen: str
    truncated: bool               # True if the game hit max_plies without a natural termination


@dataclass
class GameStats:
    num_plies: int
    total_time_sec: float
    avg_time_per_move_sec: float
    num_simulations_per_move: int
    total_nn_eval_time_sec: float
    avg_nn_eval_time_sec: float
    num_nn_evals: int


def temperature_for_ply(ply: int, schedule: List[Tuple[float, float]]) -> float:
    """schedule: ascending list of (ply_threshold, temperature). Returns the
    temperature for the first threshold with ply < threshold."""
    for threshold, temp in schedule:
        if ply < threshold:
            return temp
    # Should not happen if the schedule's last threshold is math.inf, but
    # fail loudly rather than silently picking something if it does.
    raise ValueError(f"No temperature defined for ply {ply}; schedule={schedule} must end with an inf threshold")


def assign_values(
    records: List[Tuple[np.ndarray, np.ndarray, bool]],
    winner: Optional[bool],
) -> List[TrainingSample]:
    """Turns recorded (canonical_state, policy, mover_color) tuples into
    TrainingSamples with correctly perspective-assigned value targets. Kept
    separate from the game loop so it's directly unit-testable with
    hand-built records — see the CRITICAL VALUE/PERSPECTIVE tests in
    scripts/test_phase3.py."""
    samples = []
    for ply, (state, policy, mover_color) in enumerate(records):
        if winner is None:
            z = 0.0
        else:
            z = 1.0 if winner == mover_color else -1.0
        samples.append(TrainingSample(
            canonical_state=state, policy=policy, value=z,
            mover_was_white=(mover_color == chess.WHITE), ply=ply,
        ))
    return samples


def play_self_play_game(
    net: torch.nn.Module,
    device: torch.device,
    num_simulations: Optional[int] = None,
    temperature_schedule: Optional[List[Tuple[float, float]]] = None,
    max_plies: Optional[int] = None,
    c_puct: Optional[float] = None,
    dirichlet_alpha: Optional[float] = None,
    dirichlet_eps: Optional[float] = None,
    rng: Optional[np.random.Generator] = None,
    return_debug_info: bool = False,
    discard_truncated_games: bool = True,
):
    """Plays one full self-play game and returns (samples, result, stats),
    or (samples, result, stats, debug_info) if return_debug_info=True.

    discard_truncated_games (default True): if the game hits max_plies
    without a natural termination, `samples` is returned as an empty list
    rather than z=0-labeled positions — see module docstring, "MAX-PLY
    TRUNCATION: NOT TREATED AS A DRAW BY DEFAULT". `result.truncated` is
    always set accurately regardless of this flag.

    debug_info (test-support only, off by default so normal self-play stays
    lean) is a list of one dict per recorded ply:
        {"fen": <real board FEN before the move>,
         "legal_move_mask": <(4672,) float32 array, from board_encoding>,
         "mover_color": <chess.WHITE/chess.BLACK>}
    This exists so tests can directly verify things like "illegal actions
    have probability 0 in the recorded policy" and "the stored perspective
    matches the real board's turn" without having to reconstruct a
    chess.Board from an encoded tensor (which the tensor doesn't carry
    enough information to do exactly, e.g. full move number).

    rng is REQUIRED (not defaulted to an internally-created one) so that
    reproducibility is the caller's explicit choice, not something that
    silently works or doesn't depending on whether they remembered to pass
    a seed — matches the same design decision made in engine/mcts.py's
    select_move/run for add_dirichlet_noise.
    """
    if rng is None:
        raise ValueError("play_self_play_game requires an rng (np.random.Generator) for reproducibility.")

    num_simulations = num_simulations if num_simulations is not None else config.SELFPLAY_NUM_SIMULATIONS
    temperature_schedule = temperature_schedule if temperature_schedule is not None else config.SELFPLAY_TEMPERATURE_SCHEDULE
    max_plies = max_plies if max_plies is not None else config.SELFPLAY_MAX_PLIES

    mcts = MCTS(net, device, c_puct=c_puct, dirichlet_alpha=dirichlet_alpha, dirichlet_eps=dirichlet_eps)

    board = chess.Board()  # THE real game board -- full history, never copy(stack=False)/mirror()'d directly
    records: List[Tuple[np.ndarray, np.ndarray, bool]] = []
    move_times: List[float] = []
    debug_info: List[dict] = []

    ply = 0
    game_start = time.perf_counter()
    while True:
        # Explicit check, every iteration, using the REAL board with full
        # history and claim_draw=True -- this is the self-play controller's
        # job per the Phase 2/3 division of responsibility (see module
        # docstring). MCTS is never asked to search a finished position.
        if board.outcome(claim_draw=True) is not None:
            break
        if ply >= max_plies:
            break

        move_t0 = time.perf_counter()
        root = mcts.run(board, num_simulations, add_dirichlet_noise=True, rng=rng)

        temp = temperature_for_ply(ply, temperature_schedule)
        canon_board, mirrored = be.canonical_board(board)
        assert canon_board.fen() == root.board.fen(), (
            "internal consistency check failed: MCTS root board doesn't match "
            "this module's own canonicalization of the same real board"
        )
        state_tensor = be.encode_board(canon_board)
        # Training target: ALWAYS the raw visit-count distribution
        # (temperature=1), independent of the move-selection temperature —
        # see module docstring, "POLICY-TARGET / TEMPERATURE CONVENTION".
        policy_vec = full_policy_vector(root, temperature=1.0)
        mover_color = board.turn
        records.append((state_tensor, policy_vec, mover_color))

        if return_debug_info:
            mask, _idx_to_move = be.legal_move_mask(canon_board)
            debug_info.append({"fen": board.fen(), "legal_move_mask": mask, "mover_color": mover_color})

        # Move actually played: uses the SCHEDULE temperature (which may be
        # 0 for deterministic play), completely independent of the target
        # computed above.
        action_idx = select_move(root, temperature=temp, rng=rng if temp > 0 else None)
        canonical_move = root.action_to_move[action_idx]
        real_move = be.uncanonicalize_move(canonical_move, mirrored)

        # Requirement: every played move is legal, and the board stays valid
        # after every move -- enforced live (not just tested), so a bug here
        # fails loudly during self-play itself rather than only in tests.
        if real_move not in board.legal_moves:
            raise RuntimeError(
                f"self-play produced an illegal move: {real_move} on board {board.fen()}"
            )
        board.push(real_move)
        if not board.is_valid():
            raise RuntimeError(f"board became invalid after pushing {real_move}: {board.fen()}")

        move_times.append(time.perf_counter() - move_t0)
        ply += 1

    total_time = time.perf_counter() - game_start

    outcome = board.outcome(claim_draw=True)
    if outcome is not None:
        winner = outcome.winner
        termination = outcome.termination.name
        truncated = False
    else:
        # Hit max_plies without a natural termination. The true outcome is
        # UNKNOWN -- NOT scored as a draw (see module docstring, "MAX-PLY
        # TRUNCATION: NOT TREATED AS A DRAW BY DEFAULT"). winner stays None
        # here only as a placeholder in case discard_truncated_games=False
        # forces samples to be generated anyway; by default those samples
        # are never produced at all (see below).
        winner = None
        termination = "MAX_PLIES_TRUNCATED"
        truncated = True

    if truncated and discard_truncated_games:
        samples = []
    else:
        samples = assign_values(records, winner)

    result = GameResult(
        winner=winner, termination=termination, num_plies=ply,
        final_fen=board.fen(), truncated=truncated,
    )
    stats = GameStats(
        num_plies=ply,
        total_time_sec=total_time,
        avg_time_per_move_sec=(sum(move_times) / len(move_times)) if move_times else 0.0,
        num_simulations_per_move=num_simulations,
        total_nn_eval_time_sec=mcts.total_eval_time,
        avg_nn_eval_time_sec=(mcts.total_eval_time / mcts.num_evals) if mcts.num_evals else 0.0,
        num_nn_evals=mcts.num_evals,
    )
    return (samples, result, stats, debug_info) if return_debug_info else (samples, result, stats)
