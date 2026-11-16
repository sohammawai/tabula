"""
engine/evaluate.py — Phase 6: does checkpoint N+1 actually play better than
checkpoint N?

Loss going down is NOT evidence of improvement. The only way to answer the
question is to make the two networks play each other under identical,
controlled conditions and measure the result with honest uncertainty.

==============================================================================
NO STOCKFISH, NO EXTERNAL DATA
==============================================================================
This module plays our own checkpoints against each other. It imports no
engine bridge, no PGN reader, no opening book. `ExternalEngineEvaluator`
below is an ABSTRACT interface reserved for a future phase; it is a stub that
raises, has no Stockfish implementation, and is never referenced by the
training loop. An AST import check in scripts/test_phase6.py enforces this.

==============================================================================
WHAT IS HELD CONSTANT (and why it matters)
==============================================================================
Both players share: the same MCTS class, the same simulation count, the same
c_puct, the same move-selection rule, the same board rules and ply limit, and
the same device. The ONLY intended difference is which checkpoint's weights
are loaded. Two settings differ deliberately from self-play:

  - temperature = 0 (deterministic: always the most-visited move). Self-play
    uses temperature > 0 early for exploration; that would add variance to a
    measurement whose entire purpose is to detect a real difference.
  - NO Dirichlet root noise. Same reason -- it exists to diversify training
    data, and injecting it here would blur the comparison.

Both are enforced structurally: `play_evaluation_game` never passes an rng to
`select_move` and always calls `MCTS.run(..., add_dirichlet_noise=False)`.

==============================================================================
COLOR ALTERNATION
==============================================================================
Game i has the candidate as White when i is even, Black when i is odd. With
an even game count each side plays White exactly half the time, so a
first-move advantage cannot be mistaken for a network improvement.

==============================================================================
UNCERTAINTY
==============================================================================
The score is (wins + 0.5*draws) / games, reported with a Wilson score
interval (verified against published reference values). The Wilson interval
is used rather than the normal approximation because it behaves correctly at
small n and near 0/1, which is exactly the regime a "did it improve?" check
lives in. A 7-5 result gives roughly [0.32, 0.81] -- an interval that
straddles 0.5 and therefore does NOT support "the model is better".

CAVEAT worth stating plainly: applying a binomial interval to a score that
includes half-points for draws is an approximation. Draws are not Bernoulli
successes, and with many draws this interval is somewhat conservative. It is
adequate for the yes/no question here, but it is not a rigorous Elo
confidence interval.
"""
import json
import math
import os
import time
from dataclasses import asdict, dataclass, field
from typing import Dict, List, Optional, Tuple

import chess
import numpy as np
import torch

import config
from engine import board_encoding as be
from engine import model as M
from engine import train as T
from engine.mcts import MCTS, select_move


@dataclass
class GameOutcome:
    game_index: int
    candidate_was_white: bool
    winner: Optional[str]      # "candidate", "reference", or None for a draw
    termination: str
    num_plies: int
    truncated: bool
    final_fen: str


@dataclass
class EvaluationResult:
    candidate_checkpoint: str
    reference_checkpoint: str
    candidate_generation: Optional[int]
    reference_generation: Optional[int]
    num_games: int
    completed_games: int
    mcts_simulations: int
    max_plies: int
    seed: int
    c_puct: float
    temperature: float
    dirichlet_noise: bool
    device: str
    candidate_wins: int
    reference_wins: int
    draws: int
    truncated_games: int
    candidate_score: Optional[float]   # None when no game completed (score undefined)
    win_rate: Optional[float]
    draw_rate: Optional[float]
    score_defined: bool
    confidence_level: float
    confidence_interval: List[float]
    confidence_method: str
    avg_game_length: float
    candidate_wins_as_white: int
    candidate_wins_as_black: int
    games_candidate_white: int
    games_candidate_black: int
    total_time_sec: float
    games_per_hour: float
    timestamp: float
    promotion_gate_enabled: bool
    promotion_threshold: Optional[float]
    promoted: Optional[bool]
    promotion_reason: Optional[str]
    games: List[dict] = field(default_factory=list)


def wilson_interval(successes: float, n: int, confidence: float = 0.95) -> Tuple[float, float]:
    """Wilson score interval. Verified against published reference values
    (e.g. 50/100 -> [0.4038, 0.5962] at 95%).

    `successes` may be fractional (draws count 0.5) -- see the module
    docstring's caveat about applying a binomial interval to a
    draw-inclusive score."""
    if n == 0:
        return (0.0, 1.0)
    z = _z_for_confidence(confidence)
    p = successes / n
    denom = 1 + z * z / n
    center = (p + z * z / (2 * n)) / denom
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / denom
    return (max(0.0, center - half), min(1.0, center + half))


def _z_for_confidence(confidence: float) -> float:
    """Two-sided normal critical value. Table lookup for the common levels,
    with a bisection fallback on the normal CDF (via math.erf) so arbitrary
    levels work without pulling in SciPy as a dependency."""
    table = {0.80: 1.281551566, 0.90: 1.644853627, 0.95: 1.959963985,
             0.98: 2.326347874, 0.99: 2.575829304}
    if confidence in table:
        return table[confidence]
    target = (1 + confidence) / 2
    lo, hi = 0.0, 10.0
    for _ in range(200):
        mid = (lo + hi) / 2
        cdf = 0.5 * (1 + math.erf(mid / math.sqrt(2)))
        if cdf < target:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def compute_score_stats(
    candidate_wins: int,
    reference_wins: int,
    draws: int,
    truncated_games: int,
    confidence_level: float = 0.95,
) -> dict:
    """Computes the candidate's score and confidence interval from a set of
    game results.

    THE CENTRAL RULE: truncated games have NO known chess result and are
    excluded from BOTH the score numerator and the denominator. Only
    COMPLETED games (decisive + genuine draws) contribute:

        completed_games = candidate_wins + reference_wins + draws
        num_games       = completed_games + truncated_games
        score           = (candidate_wins + 0.5 * draws) / completed_games

    Counting a truncated game as half a point would be inventing a result:
    an unfinished game may well have been winning or losing for either side.
    Worked example (4W / 2L / 2D / 2 truncated, 10 total):
        completed = 8, score = (4 + 1) / 8 = 0.625
    NOT (4 + 1) / 10 = 0.50.

    The confidence interval likewise uses n = completed_games, so truncated
    games neither shift the estimate nor falsely narrow the interval.

    CAVEAT (unchanged from before): representing draws as half-points inside
    a binomial (Wilson) interval is an approximation. Draws are not Bernoulli
    successes, so with many draws this interval is somewhat conservative. It
    is adequate for the yes/no "did it improve?" question, but it is NOT a
    rigorous draw-aware Elo confidence interval.

    If completed_games == 0 (every game truncated -- a real situation with
    weak networks and a low ply limit), the score is genuinely UNDEFINED and
    is returned as None with a maximally-uncertain interval, rather than
    fabricating 0.5 out of nothing.
    """
    completed_games = candidate_wins + reference_wins + draws
    num_games = completed_games + truncated_games

    if completed_games == 0:
        return {
            "completed_games": 0,
            "num_games": num_games,
            "candidate_score": None,
            "win_rate": None,
            "draw_rate": None,
            "confidence_interval": [0.0, 1.0],
            "score_defined": False,
        }

    points = candidate_wins + 0.5 * draws
    score = points / completed_games
    ci_low, ci_high = wilson_interval(points, completed_games, confidence_level)
    return {
        "completed_games": completed_games,
        "num_games": num_games,
        "candidate_score": score,
        "win_rate": candidate_wins / completed_games,
        "draw_rate": draws / completed_games,
        "confidence_interval": [ci_low, ci_high],
        "score_defined": True,
    }


def decide_promotion(
    stats: dict,
    gate_threshold: float,
    gate_require_significance: bool,
    gate_min_games: int,
    confidence_level: float,
    truncated_games: int,
) -> Tuple[bool, str]:
    """Pure promotion-gate decision, separated from the match-running code so
    it can be unit tested directly against synthetic results.

    The minimum-sample check counts COMPLETED games only. Truncated games
    have no known result and must never help satisfy a minimum-sample
    requirement: 40 games of which 13 truncated is a 27-game match for
    decision purposes, and with a 30-game minimum the gate must refuse.

    Returns (promoted, reason)."""
    completed = stats["completed_games"]
    num_games = stats["num_games"]
    score = stats["candidate_score"]
    ci_low, ci_high = stats["confidence_interval"]

    if not stats["score_defined"]:
        return False, (f"gate declined: 0 of {num_games} games completed "
                       f"({truncated_games} truncated), so the score is undefined -- "
                       f"there is nothing to decide on")

    if completed < gate_min_games:
        return False, (f"gate declined: only {completed} COMPLETED games (of {num_games} played, "
                       f"{truncated_games} truncated), below EVAL_MIN_GAMES_FOR_GATE="
                       f"{gate_min_games}; too few known results to decide")

    if score <= gate_threshold:
        return False, (f"score {score:.4f} (over {completed} completed games) did not exceed "
                       f"threshold {gate_threshold}")

    if gate_require_significance and ci_low <= 0.5:
        return False, (
            f"score {score:.4f} exceeded threshold {gate_threshold}, but the "
            f"{confidence_level:.0%} confidence interval [{ci_low:.4f}, {ci_high:.4f}] "
            f"(n={completed} completed games) includes 0.5 -- the result is not statistically "
            f"distinguishable from no improvement, so promotion was declined")

    return True, (f"score {score:.4f} over {completed} completed games exceeded threshold "
                  f"{gate_threshold}"
                  + (f" with CI lower bound {ci_low:.4f} > 0.5" if gate_require_significance else ""))


def load_network_from_checkpoint(path: str, device: torch.device,
                                  preset: Optional[str] = None):
    """Loads a network from a checkpoint. The architecture is taken from the
    checkpoint's own recorded network_config where possible, so evaluating a
    checkpoint never depends on the caller guessing the right preset."""
    payload = torch.load(path, map_location=str(device), weights_only=False)
    net_cfg = payload.get("network_config")
    if net_cfg is not None:
        from engine.model import ChessNet
        net = ChessNet.from_config(net_cfg)
    else:
        net = M.build_network(preset or config.NETWORK_PRESET)
    net.load_state_dict(payload["model_state_dict"])
    net.to(device)
    net.eval()
    generation = None
    snapshot = payload.get("config_snapshot") or {}
    if isinstance(snapshot, dict):
        generation = snapshot.get("generation")
    return net, generation


def play_evaluation_game(
    white_net: torch.nn.Module,
    black_net: torch.nn.Module,
    device: torch.device,
    num_simulations: int,
    max_plies: int,
    c_puct: Optional[float] = None,
) -> Tuple[Optional[bool], str, int, bool, str]:
    """Plays ONE deterministic game. Returns
    (winner_color, termination, num_plies, truncated, final_fen) where
    winner_color is chess.WHITE / chess.BLACK / None.

    Deterministic by construction: temperature 0 and no Dirichlet noise, so
    no rng is needed or used anywhere in this function.
    """
    board = chess.Board()  # the real board, full history (repetition/50-move handled here)
    white_mcts = MCTS(white_net, device, c_puct=c_puct)
    black_mcts = MCTS(black_net, device, c_puct=c_puct)

    ply = 0
    while True:
        if board.outcome(claim_draw=True) is not None:
            break
        if ply >= max_plies:
            break

        mcts = white_mcts if board.turn == chess.WHITE else black_mcts
        root = mcts.run(board, num_simulations, add_dirichlet_noise=False)  # no noise, ever
        action_idx = select_move(root, temperature=0)                        # deterministic, no rng
        _canon, mirrored = be.canonical_board(board)
        move = be.uncanonicalize_move(root.action_to_move[action_idx], mirrored)
        if move not in board.legal_moves:
            raise RuntimeError(f"evaluation produced an illegal move {move} on {board.fen()}")
        board.push(move)
        ply += 1

    outcome = board.outcome(claim_draw=True)
    if outcome is not None:
        return outcome.winner, outcome.termination.name, ply, False, board.fen()
    return None, "MAX_PLIES_TRUNCATED", ply, True, board.fen()


def evaluate_checkpoints(
    candidate_path: str,
    reference_path: str,
    num_games: Optional[int] = None,
    num_simulations: Optional[int] = None,
    max_plies: Optional[int] = None,
    seed: Optional[int] = None,
    device: Optional[torch.device] = None,
    c_puct: Optional[float] = None,
    confidence_level: Optional[float] = None,
    gate_enabled: Optional[bool] = None,
    gate_threshold: Optional[float] = None,
    gate_require_significance: Optional[bool] = None,
    gate_min_games: Optional[int] = None,
    verbose: bool = True,
) -> EvaluationResult:
    """Plays `num_games` games between two checkpoints with alternating
    colors and returns a full EvaluationResult."""
    num_games = num_games if num_games is not None else config.EVAL_NUM_GAMES
    num_simulations = num_simulations if num_simulations is not None else config.EVAL_MCTS_SIMULATIONS
    max_plies = max_plies if max_plies is not None else config.EVAL_MAX_PLIES
    seed = seed if seed is not None else config.EVAL_SEED
    confidence_level = confidence_level if confidence_level is not None else config.EVAL_CONFIDENCE_LEVEL
    c_puct = c_puct if c_puct is not None else config.C_PUCT
    device = device or M.resolve_device(config.DEVICE)
    gate_enabled = gate_enabled if gate_enabled is not None else config.EVAL_PROMOTION_GATE_ENABLED
    gate_threshold = gate_threshold if gate_threshold is not None else config.EVAL_PROMOTION_THRESHOLD
    gate_require_significance = (gate_require_significance if gate_require_significance is not None
                                  else config.EVAL_GATE_REQUIRE_SIGNIFICANCE)
    gate_min_games = gate_min_games if gate_min_games is not None else config.EVAL_MIN_GAMES_FOR_GATE

    # Seeding: evaluation itself is deterministic (temp 0, no noise), so the
    # seed does not steer play. It is still set and RECORDED so the run is
    # fully specified and any future stochastic element cannot silently make
    # results irreproducible.
    torch.manual_seed(seed)

    candidate_net, candidate_gen = load_network_from_checkpoint(candidate_path, device)
    reference_net, reference_gen = load_network_from_checkpoint(reference_path, device)

    outcomes: List[GameOutcome] = []
    t0 = time.perf_counter()

    for i in range(num_games):
        candidate_is_white = (i % 2 == 0)  # strict alternation
        white_net = candidate_net if candidate_is_white else reference_net
        black_net = reference_net if candidate_is_white else candidate_net

        winner_color, termination, plies, truncated, final_fen = play_evaluation_game(
            white_net, black_net, device, num_simulations, max_plies, c_puct=c_puct
        )

        if winner_color is None:
            winner = None
        elif winner_color == chess.WHITE:
            winner = "candidate" if candidate_is_white else "reference"
        else:
            winner = "reference" if candidate_is_white else "candidate"

        outcomes.append(GameOutcome(
            game_index=i, candidate_was_white=candidate_is_white, winner=winner,
            termination=termination, num_plies=plies, truncated=truncated, final_fen=final_fen,
        ))
        if verbose:
            side = "W" if candidate_is_white else "B"
            print(f"  game {i+1}/{num_games} (candidate as {side}): "
                  f"{winner or 'draw'} — {termination} in {plies} plies")

    total_time = time.perf_counter() - t0

    candidate_wins = sum(1 for o in outcomes if o.winner == "candidate")
    reference_wins = sum(1 for o in outcomes if o.winner == "reference")
    # A truncated game also has winner=None, so `draws` must EXCLUDE
    # truncated games or they would be double-counted (once as a draw, once
    # as truncated), making completed_games + truncated_games exceed the
    # number of games actually played. `draws` therefore means "genuine
    # chess draw" only: stalemate, insufficient material, repetition, the
    # fifty-move rule.
    draws = sum(1 for o in outcomes if o.winner is None and not o.truncated)
    truncated_games = sum(1 for o in outcomes if o.truncated)

    # Truncated games have no known result: they are EXCLUDED from both the
    # score and the confidence interval (see compute_score_stats).
    stats = compute_score_stats(candidate_wins, reference_wins, draws,
                                truncated_games, confidence_level)
    completed_games = stats["completed_games"]
    score = stats["candidate_score"]
    score_defined = stats["score_defined"]
    ci_low, ci_high = stats["confidence_interval"]

    promoted = None
    promotion_reason = None
    if gate_enabled:
        promoted, promotion_reason = decide_promotion(
            stats=stats, gate_threshold=gate_threshold,
            gate_require_significance=gate_require_significance,
            gate_min_games=gate_min_games, confidence_level=confidence_level,
            truncated_games=truncated_games,
        )

    result = EvaluationResult(
        candidate_checkpoint=os.path.abspath(candidate_path),
        reference_checkpoint=os.path.abspath(reference_path),
        candidate_generation=candidate_gen,
        reference_generation=reference_gen,
        num_games=num_games,
        completed_games=completed_games,
        mcts_simulations=num_simulations,
        max_plies=max_plies,
        seed=seed,
        c_puct=c_puct,
        temperature=0.0,
        dirichlet_noise=False,
        device=str(device),
        candidate_wins=candidate_wins,
        reference_wins=reference_wins,
        draws=draws,
        truncated_games=truncated_games,
        candidate_score=score,
        win_rate=stats["win_rate"],
        draw_rate=stats["draw_rate"],
        score_defined=score_defined,
        confidence_level=confidence_level,
        confidence_interval=[ci_low, ci_high],
        confidence_method="wilson_score_interval",
        avg_game_length=float(np.mean([o.num_plies for o in outcomes])) if outcomes else 0.0,
        candidate_wins_as_white=sum(1 for o in outcomes if o.winner == "candidate" and o.candidate_was_white),
        candidate_wins_as_black=sum(1 for o in outcomes if o.winner == "candidate" and not o.candidate_was_white),
        games_candidate_white=sum(1 for o in outcomes if o.candidate_was_white),
        games_candidate_black=sum(1 for o in outcomes if not o.candidate_was_white),
        total_time_sec=total_time,
        games_per_hour=(num_games / total_time * 3600) if total_time > 0 else 0.0,
        timestamp=time.time(),
        promotion_gate_enabled=gate_enabled,
        promotion_threshold=gate_threshold if gate_enabled else None,
        promoted=promoted,
        promotion_reason=promotion_reason,
        games=[asdict(o) for o in outcomes],
    )
    return result


def save_evaluation_result(result: EvaluationResult, path: str) -> str:
    """Writes the result as JSON, atomically."""
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(asdict(result), f, indent=2, default=str)
    os.replace(tmp, path)
    return path


def format_result_summary(r: EvaluationResult) -> str:
    lines = [
        f"candidate : {os.path.basename(r.candidate_checkpoint)} (generation {r.candidate_generation})",
        f"reference : {os.path.basename(r.reference_checkpoint)} (generation {r.reference_generation})",
        f"games     : {r.num_games} total / {r.completed_games} completed / "
        f"{r.truncated_games} truncated",
        f"settings  : {r.mcts_simulations} sims/move, temp={r.temperature}, "
        f"dirichlet={r.dirichlet_noise}, seed={r.seed}, max_plies={r.max_plies}",
        f"result    : candidate {r.candidate_wins}W / {r.reference_wins}L / {r.draws}D "
        f"(completed games only)",
    ]

    if not r.score_defined:
        lines += [
            "score     : UNDEFINED -- no game reached a real chess result "
            "(every game hit the ply limit).",
            "verdict   : NO measurement possible. Truncated games carry no result and are "
            "excluded from scoring; raise max_plies and/or MCTS simulations so games finish.",
        ]
    else:
        lines += [
            f"score     : {r.candidate_score:.4f}  (over {r.completed_games} completed games; "
            f"truncated games excluded from numerator AND denominator)",
            f"          : [{r.confidence_level:.0%} CI {r.confidence_interval[0]:.4f} - "
            f"{r.confidence_interval[1]:.4f}, {r.confidence_method}, n={r.completed_games}]",
        ]

    lines += [
        f"colors    : candidate won {r.candidate_wins_as_white} as White / "
        f"{r.candidate_wins_as_black} as Black "
        f"({r.games_candidate_white} White games, {r.games_candidate_black} Black games)",
        f"avg length: {r.avg_game_length:.1f} plies    throughput: {r.games_per_hour:.1f} games/hour",
    ]

    # An interpretation line that refuses to overclaim on a straddling interval.
    if r.score_defined:
        if r.confidence_interval[0] > 0.5:
            lines.append(f"verdict   : candidate is better than reference at the "
                         f"{r.confidence_level:.0%} level")
        elif r.confidence_interval[1] < 0.5:
            lines.append(f"verdict   : candidate is WORSE than reference at the "
                         f"{r.confidence_level:.0%} level")
        else:
            lines.append(f"verdict   : NO significant difference detected -- the confidence "
                         f"interval includes 0.5. This match does not support a claim either way.")
    if r.promotion_gate_enabled:
        lines.append(f"gate      : {'PROMOTED' if r.promoted else 'NOT promoted'} — {r.promotion_reason}")
    return "\n".join(lines)


class ExternalEngineEvaluator:
    """Future-compatible interface for evaluating against an EXTERNAL engine
    (e.g. Stockfish) in a LATER phase.

    This is an intentionally unimplemented stub. There is no Stockfish
    integration in this codebase, and there must never be one anywhere in the
    training path -- external engines may only ever be used to MEASURE a
    finished checkpoint, never to generate moves, targets, rewards, filtered
    positions, or training labels.

    Defining the boundary here (rather than leaving it implicit) makes the
    separation explicit and reviewable.
    """

    def evaluate(self, checkpoint_path: str, **kwargs):
        raise NotImplementedError(
            "External-engine evaluation is not implemented in Phase 6 and is deliberately "
            "out of scope. When implemented, it must remain strictly outside the RL training "
            "path: measurement only, never move/target/reward/label generation."
        )
