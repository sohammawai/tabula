"""
config.py — single source of truth for paths and hyperparameters.

This is being built incrementally, phase by phase, alongside the rest of the
project (see AUDIT.md / project plan). Only the constants actually used by
the code that exists so far (Phase 1: board encoding + model) are defined
here. Later phases (MCTS, self-play, training, evaluation) will add their
own constants to this file as those modules are built — nothing below is a
placeholder for functionality that doesn't exist yet.

All paths are relative to the project root (computed from this file's own
location), so this works on any machine without editing hardcoded paths.
"""
import os

PROJECT_ROOT = os.path.dirname(os.path.abspath(__file__))

CHECKPOINT_DIR = os.path.join(PROJECT_ROOT, "checkpoints")
LOG_DIR = os.path.join(PROJECT_ROOT, "logs")

RANDOM_SEED = 0

# --- Board encoding (engine/board_encoding.py) ---------------------------
NUM_INPUT_PLANES = 18    # see engine/board_encoding.py encode_board() docstring
ACTION_SPACE_SIZE = 4672  # 8x8x73, see engine/board_encoding.py

# --- Network (engine/model.py) --------------------------------------------
# Kept small deliberately: this project targets CPU-only consumer hardware
# (see AUDIT.md hardware section), where MCTS self-play needs many forward
# passes per second. A 20-block/256-filter AlphaZero-scale network would be
# far too slow for that on CPU. "small" is the default; "medium" is offered
# for machines with more compute (or later stages once self-play throughput
# has been profiled and there's headroom to spend on network capacity).
NETWORK_PRESETS = {
    "small": {"filters": 64, "blocks": 4},
    "medium": {"filters": 128, "blocks": 6},
}
NETWORK_PRESET = "small"

# "cpu" pins to CPU (this project's realistic target); "auto" uses CUDA if
# available, falling back to CPU otherwise, for portability to machines
# that do have a discrete GPU.
DEVICE_PREFERENCE = "auto"

# --- MCTS (engine/mcts.py) -------------------------------------------------
# PUCT exploration constant. Higher values weight the prior/exploration term
# more heavily relative to the accumulated value estimate. 1.5 is a common
# starting point for AlphaZero-style search; not yet tuned for this project.
C_PUCT = 1.5

# Root Dirichlet noise (self-play exploration only -- never used in eval
# mode). alpha=0.3, eps=0.25 are the values used for chess in the original
# AlphaZero-style setup; eps is the mixing weight (25% noise, 75% network
# prior).
DIRICHLET_ALPHA = 0.3
DIRICHLET_EPS = 0.25

# --- Self-play (engine/self_play.py) ---------------------------------------
# Conservative defaults for CORRECTNESS TESTING, not tuned for playing
# strength -- see AUDIT.md and the Phase 3 report for why: this project
# targets CPU-only consumer hardware, and Phase 3's job is a correct
# self-play pipeline, not a strong one. Expect to raise
# SELFPLAY_NUM_SIMULATIONS substantially (and revisit throughput) once
# Phase 7 (optimization) and real training experiments are underway.
SELFPLAY_NUM_SIMULATIONS = 40

# Safety cap on game length (plies) so a self-play game against a weak/
# untrained network can't run away indefinitely before insufficient
# material / fifty-move rule would naturally end it. A game that hits this
# cap without a natural termination has result.truncated=True and its
# samples are DISCARDED from training by default (not scored as a draw --
# the true outcome is unknown, and z=0 would actively teach a falsehood for
# a position that may actually be winning or losing; see engine/self_play.py
# module docstring, "MAX-PLY TRUNCATION: NOT TREATED AS A DRAW BY DEFAULT").
SELFPLAY_MAX_PLIES = 200

# Temperature schedule: list of (ply_threshold, temperature) pairs, sorted
# ascending by threshold. Affects ONLY which move is actually selected and
# played -- the recorded policy target is always the raw (temperature=1)
# visit-count distribution, independent of this schedule (see
# engine/self_play.py module docstring, "POLICY-TARGET / TEMPERATURE
# CONVENTION"). For ply < threshold, use that temperature; the last entry
# should have threshold=math.inf to cover the rest of the game.
#
# TEMPERATURE is applied for the first TEMPERATURE_PLIES plies (exploratory
# opening/middlegame), then 0.0 (deterministic) for the remainder. These two
# simple knobs are the single source of truth; SELFPLAY_TEMPERATURE_SCHEDULE
# is DERIVED from them, so the two representations cannot drift apart.
# The default (temp=1.0 for the first 15 plies, then 0.0) is a conservative
# starting point for testing, not a tuned schedule.
TEMPERATURE = 1.0
TEMPERATURE_PLIES = 15

SELFPLAY_TEMPERATURE_SCHEDULE = [(TEMPERATURE_PLIES, TEMPERATURE), (float("inf"), 0.0)]

# --- Replay buffer (engine/replay_buffer.py) --------------------------------
# MEMORY WARNING: the buffer PREALLOCATES its full capacity up front (see
# engine/replay_buffer.py -- three np.zeros arrays sized to capacity), so
# this number costs its full memory immediately at construction, not
# gradually as samples arrive. Per-sample cost is dominated by the policy
# target:
#     state:  18*8*8*4 B =  4,608 B
#     policy:  4672  *4 B = 18,688 B   <-- 80% of the total
#     value:            4 B
#     TOTAL             = 23,300 B = 22.75 KiB per sample
# So: 20,000 -> 0.43 GiB, 50,000 -> 1.08 GiB, 100,000 -> 2.17 GiB.
# 20,000 is the default because this project targets a 16 GB consumer
# laptop that also has to hold PyTorch, the OS, and a browser; 2+ GiB
# preallocated for the buffer alone is not a reasonable default there.
# Raise it deliberately (and watch RAM) if a real training run needs a
# longer experience horizon.
REPLAY_BUFFER_CAPACITY = 20_000

# --- Training (engine/train.py) ---------------------------------------------
TRAIN_BATCH_SIZE = 32
TRAIN_LEARNING_RATE = 1e-3
TRAIN_WEIGHT_DECAY = 1e-4
TRAIN_OPTIMIZER = "adamw"  # AdamW per instructions, unless a specific reason not to -- none identified yet.

# Gradient clipping (max L2 norm across all parameters). 5.0 is a
# conservative, commonly-used default for small networks -- high enough to
# rarely affect normal gradients, low enough to catch a pathological spike
# (e.g. from a bad batch or numerical instability) before it corrupts the
# network. Not tuned against this project's actual training dynamics yet;
# revisit if training logs show it firing often (a sign of a deeper
# instability) or never (a sign it's not doing anything).
TRAIN_GRAD_CLIP_NORM = 5.0

# Loss weighting: total_loss = POLICY_LOSS_WEIGHT * policy_loss +
# VALUE_LOSS_WEIGHT * value_loss. Both 1.0 (unweighted sum) is the standard
# AlphaZero-style choice -- policy loss (cross-entropy against a
# probability distribution) and value loss (MSE against a target in
# [-1, 1]) are both O(1) in scale for this network, so there's no a priori
# reason to weight one more than the other. Revisit only if training shows
# one loss term dominating/being ignored in practice.
POLICY_LOSS_WEIGHT = 1.0
VALUE_LOSS_WEIGHT = 1.0

TRAIN_CHECKPOINT_INTERVAL = 1000  # steps; tests override with small values



# ===========================================================================
# --- Phase 5: end-to-end RL training loop (engine/rl_loop.py) --------------
# ===========================================================================
# Aliases with the canonical names requested for the training loop. Where an
# equivalent constant already existed from an earlier phase, the name below
# is bound to that SAME value rather than given an independent number, so
# there is exactly one source of truth per knob and the two names cannot
# drift apart.
MCTS_SIMULATIONS = SELFPLAY_NUM_SIMULATIONS
BATCH_SIZE = TRAIN_BATCH_SIZE
LEARNING_RATE = TRAIN_LEARNING_RATE
WEIGHT_DECAY = TRAIN_WEIGHT_DECAY
MAX_PLIES = SELFPLAY_MAX_PLIES
DEVICE = DEVICE_PREFERENCE

# Self-play games generated per RL iteration. Small default: a full
# iteration's self-play is the dominant cost on CPU-only hardware, and
# Phase 5's goal is a correct loop, not a strong network.
SELFPLAY_GAMES_PER_ITERATION = 10

# Gradient training does NOT begin until the buffer holds at least this many
# samples; until then, iterations run self-play only and skip training. This
# prevents training on an almost-empty buffer (which would overfit hard to a
# handful of positions and feed a badly-skewed network straight back into
# the next round of self-play).
MIN_REPLAY_SIZE = 500

# Training steps run per iteration, once MIN_REPLAY_SIZE is met.
TRAINING_STEPS_PER_ITERATION = 100

# Self-play worker processes. 1 = single-process (the Phase 5 default).
# Multiprocessing is NOT implemented yet -- deliberately, per the "do not
# assume multiprocessing automatically improves performance; measure first"
# instruction. This constant exists so the config surface is stable, and
# engine/rl_loop.py raises a clear NotImplementedError rather than silently
# ignoring a value > 1.
NUM_WORKERS = 1

# Save a checkpoint every N iterations (1 = every iteration).
CHECKPOINT_INTERVAL = 1

# Directory layout for the RL loop's own artifacts.
RL_CHECKPOINT_DIR = os.path.join(CHECKPOINT_DIR, "rl")
REPLAY_BUFFER_PATH = os.path.join(PROJECT_ROOT, "data", "replay_buffer.npz")

# ===========================================================================
# --- Phase 6: checkpoint-vs-checkpoint evaluation (engine/evaluate.py) -----
# ===========================================================================
# Formal evaluation is deliberately NOT the same as self-play: it uses
# temperature 0 (deterministic play) and NO Dirichlet root noise, so the only
# intended difference between the two players is the network checkpoint.
EVAL_NUM_GAMES = 40
EVAL_MCTS_SIMULATIONS = 40
EVAL_MAX_PLIES = 300
EVAL_SEED = 12345

# Statistical confidence level for the reported interval on the candidate's
# score. 0.95 -> a 95% interval.
EVAL_CONFIDENCE_LEVEL = 0.95

# --- Promotion gate --------------------------------------------------------
# OPTIONAL and OFF by default. When enabled, a candidate is promoted only if
# its score exceeds EVAL_PROMOTION_THRESHOLD.
#
# 0.55 is the conventional AlphaGo-Zero-style threshold (candidate must win
# ~55% against the reference), NOT a tuned value for this project and NOT a
# claim about strength. It is deliberately above 0.5 so that noise alone is
# less likely to promote an equal network.
#
# EVAL_GATE_REQUIRE_SIGNIFICANCE additionally requires the confidence
# interval's LOWER bound to exceed 0.5 before promoting -- i.e. the match
# must actually be statistically distinguishable from "no difference", not
# just numerically above threshold on a handful of games. This is what
# prevents a noisy 7-5 result from silently redirecting the training lineage.
EVAL_PROMOTION_GATE_ENABLED = False
EVAL_PROMOTION_THRESHOLD = 0.55
EVAL_GATE_REQUIRE_SIGNIFICANCE = True
EVAL_MIN_GAMES_FOR_GATE = 30

EVAL_RESULTS_DIR = os.path.join(PROJECT_ROOT, "eval_results")

# ===========================================================================
# --- Phase 7: performance options (measured, not assumed) ------------------
# ===========================================================================
# Batch self-play games together so their network evaluations are combined
# into one forward pass. Each game's MCTS remains bit-for-bit the sequential
# search (games are independent; interleaving them cannot change any one of
# them -- asserted by a Phase 7 test). Measured on the 1-core sandbox:
# 1.69x per-move speedup at batch 6. Batch size should be tuned per machine
# with scripts/benchmark.py; inference throughput saturated around 8-16
# there, so larger batches mostly add latency without extra throughput.
SELFPLAY_BATCH_GAMES = 8

# Use the batched self-play path in the legacy RL loop (engine/rl_loop.py).
#
# UNIFIED-BUILD NOTE: Phase 7 set this to True, but a bug in
# rl_loop.generate_selfplay_games read the flag before resolving its default,
# so the batched path was never actually taken and every Phase 5/6/7 test ran
# the sequential path. The bug is fixed (the flag now works), and the default
# is False so the reference loop keeps exactly the behaviour its tests were
# written against: with batching on, games draw their randomness from
# per-game generators, so seeded test games take different paths. Set True
# to use it; the production RL stage (engine/rl_fast.py) batches across
# games regardless.
USE_BATCHED_SELFPLAY = False

# Replay-buffer freshness instrumentation (Phase 7 section 9). Purely
# observational: records how much of the buffer is recent experience so the
# effect of buffer size can be reasoned about later. Does not change
# sampling.
TRACK_BUFFER_FRESHNESS = True


# ===========================================================================
# --- Tabula 2.0: warm start, play-strength search, rating ------------------
# ===========================================================================
# Everything below was added when the seven phases were unified into one
# project with a 2200+ strength target. The pure-RL pipeline above is
# unchanged; these settings drive the NEW stages:
#
#   datagen  -> Stockfish labels positions (warm-start data)      engine/datagen.py
#   train    -> the network distils those labels                  engine/distill.py
#   play     -> fast batched MCTS for actual games                engine/search.py
#   rate     -> rated matches vs Stockfish's Elo-limited mode     engine/match.py
#   rl       -> AlphaZero self-play fine-tuning with gating        engine/rl_fast.py
#
# Stockfish is used ONLY by datagen (to label positions) and rate (to
# measure). The self-play modules never import it (AST-checked by tests).
TOOLS_DIR = os.path.join(PROJECT_ROOT, "tools")
DATA_DIR = os.path.join(PROJECT_ROOT, "data")
SL_DATA_DIR = os.path.join(DATA_DIR, "sl")          # Stockfish-labelled shards
RL_DATA_DIR = os.path.join(DATA_DIR, "rl")          # fast self-play shards
REFINE_DATA_DIR = os.path.join(DATA_DIR, "refine")  # positions Tabula reached, labelled by Stockfish
MODELS_DIR = os.path.join(PROJECT_ROOT, "models")   # trained networks (.pt / .onnx)
RESULTS_DIR = os.path.join(PROJECT_ROOT, "results") # rating matches, PGNs, reports
STOCKFISH_PATH = os.environ.get("TABULA_STOCKFISH")  # None -> auto-detect (tools/, PATH)

# --- New network presets: SE-ResNet tower + win/draw/loss value head --------
# (the legacy "small"/"medium" presets above are kept byte-for-byte; the
# pure-RL tests pin them). "se" = squeeze-excitation blocks, "wdl" = the
# value head predicts P(win), P(draw), P(loss) instead of one tanh number,
# "conv3" = a 3x3 conv in the policy head (better move-geometry reasoning).
NETWORK_PRESETS.update({
    "se6x64":   {"filters": 64,  "blocks": 6,  "se": True, "value_head": "wdl", "policy_head": "conv3"},
    "se8x96":   {"filters": 96,  "blocks": 8,  "se": True, "value_head": "wdl", "policy_head": "conv3"},
    "se10x128": {"filters": 128, "blocks": 10, "se": True, "value_head": "wdl", "policy_head": "conv3"},
})
WARMSTART_PRESET = "se8x96"

# --- Stockfish data generation (engine/datagen.py) ---------------------------
DATAGEN_NODES = 25_000            # Stockfish nodes per labelled position
DATAGEN_MULTIPV = 4               # top-k moves scored -> soft policy target
DATAGEN_POLICY_TAU = 0.04         # softness of the policy target (expected-score units)
DATAGEN_PLAY_TAU = 0.012          # how the data game picks its next move (near-greedy)
DATAGEN_OPENING_TAU = 0.08        # more variety for the first few free plies
DATAGEN_OPENING_RANDOM_PLIES = 6  # up to this many varied plies after the book prefix
DATAGEN_RANDOM_OPENING_PROB = 0.15  # some games start from 2-6 random moves instead
DATAGEN_RANDOM_MOVE_PROB = 0.02   # occasional blunder injection, so the net learns to punish mistakes
DATAGEN_RANDOM_MOVE_MAX_PLY = 80
DATAGEN_PLAY_TO_MATE_PROB = 0.35  # others are adjudicated once clearly decided
DATAGEN_MAX_PLIES = 300
DATAGEN_SHARD_SIZE = 10_000
DATAGEN_HASH_MB = 16
POLICY_SLOTS = 8                  # sparse policy entries stored per Stockfish position
DATAGEN_RECORD_PROB = 0.5         # share of positions labelled with the full search (rest: cheap moves)
DATAGEN_CHEAP_NODES = 4_000       # nodes for the unlabelled moves

# --- Distillation training (engine/distill.py) --------------------------------
DISTILL_BATCH_SIZE = 256
DISTILL_LR = 1e-3
DISTILL_MIN_LR = 2e-5
DISTILL_WARMUP_STEPS = 500
DISTILL_WEIGHT_DECAY = 0.02       # AdamW, applied to conv/linear weights only
DISTILL_VALUE_WEIGHT = 1.0
DISTILL_VAL_FRACTION = 0.02
DISTILL_EVAL_INTERVAL = 1000
DISTILL_CHECKPOINT_INTERVAL = 2000

# --- Play-strength search (engine/search.py) ----------------------------------
# PUCT constants follow Leela Chess Zero's published defaults (Q in [-1, 1]).
SEARCH_CPUCT = 1.745
SEARCH_CPUCT_BASE = 38739.0
SEARCH_CPUCT_FACTOR = 3.894
SEARCH_FPU_REDUCTION = 0.33
SEARCH_POLICY_TEMPERATURE = 1.0
SEARCH_BATCH_SIZE = 16            # leaves evaluated per network call (virtual loss)
SEARCH_THREADS = 0                # inference threads, 0 = auto

# --- Rating matches (engine/match.py) ------------------------------------------
# Stockfish's UCI_Elo is calibrated at 60s+0.6s against CCRL 40/4, so that
# time control is the default for any rating we report.
RATE_TIME_CONTROL = "60+0.6"
RATE_LEVELS = [1800, 2000, 2200, 2400]
RATE_GAMES_PER_LEVEL = 40
