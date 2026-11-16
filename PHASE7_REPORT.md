# Phase 7 — Performance Optimization Report

All figures measured on the development sandbox: **1 CPU core, 3 GB RAM, no CUDA,
torch threads = 1**. Numbers on a 14-core laptop will differ substantially —
re-run `scripts/benchmark.py` on the target machine before drawing conclusions.

## Baseline vs optimized

| Metric | Baseline | Optimized | Speedup |
|---|---|---|---|
| MCTS (40 sims, small net) | 493 sims/s | 741 sims/s | **1.50x** |
| MCTS search overhead share | 43% | 25% | — |
| Self-play per move (batch 4-6) | 29.6 ms | 16.4-17.5 ms | **1.56-1.69x** |
| Combined (MCTS + batching) | — | — | **~2.5x** |

Memory unchanged: replay buffer still 22.75 KiB/sample, model 1.31 MiB (small).

## Accepted optimizations

1. **Lazy child boards** — `Node` stores the move; the board is materialized on
   first access. Profiling showed `canonical_board`/`mirror` called 2601 times for
   123 expansions (~21 boards per expansion) because a board was built for every
   legal move, most never visited. **Bitwise identical** to baseline.
2. **Allocation-free legal-move lookup** — `legal_move_index_map()` skips the dense
   (4672,) mask that `_evaluate` never used. ~18 KB less zeroing per expansion.
3. **`torch.inference_mode()`** instead of `no_grad()` — same numerics, less bookkeeping.
4. **Gather only legal logits** — index the tensor instead of converting all 4672
   values to numpy. Kept float32 and sorted-index order deliberately, so results stay
   bitwise identical (a float64 cast or unsorted summation order would change the softmax).
5. **Batched multi-game self-play** (`engine/batched_selfplay.py`) — N games advance in
   lockstep sharing one forward pass. Inference goes 923 → 2841 positions/s from batching.

## Rejected optimizations

- **Leaf-parallel MCTS with virtual loss** — the natural way to batch *inside* one search,
  but virtual loss changes PUCT selection, i.e. the search mathematics. Section 3 forbids
  this. Batching across independent games gets the same hardware benefit with zero change
  to any individual search.
- **Process-level multiprocessing self-play** — measured on this 1-core machine:
  1 worker 2177 games/h, 2 workers 2024, 4 workers 2096. No gain; slightly worse from
  process startup and CPU oversubscription. `NUM_WORKERS > 1` still raises rather than
  silently pretending to parallelize. **This result does not transfer to a 14-core machine** —
  benchmark it there with `scripts/benchmark.py --section parallel`.
- **Reduced precision (fp16/quantization)** — not attempted. Section 6 requires measured
  proof of preserved correctness first, and CPU fp16 is generally slower anyway.

## Network preset comparison

| | small (64f/4b) | medium (128f/6b) | ratio |
|---|---|---|---|
| Parameters | 344,378 | 1,834,042 | 5.33x |
| Model memory | 1.31 MiB | 7.00 MiB | 5.33x |
| Inference (batch 8) | 0.416 ms/pos | 1.592 ms/pos | **3.83x slower** |
| Training step (batch 16) | 26.0 ms | 103.9 ms | **3.99x slower** |

Medium costs ~4x per position for 5.3x parameters. That is *affordable* on this hardware
in the sense that it runs, but it would cut self-play throughput by roughly 4x for the same
wall-clock. **No strength claim is made either way** — more parameters is not more skill.
Deciding between presets requires a Phase 6 match, which requires trained checkpoints.

## Buffer freshness instrumentation

Per-iteration metrics now record `buffer_fill_fraction`, `fraction_new_this_iteration`,
`expected_fresh_sample_fraction`, and `buffer_turnover_iterations`. Under uniform sampling
the expected share of a batch drawn from the current iteration equals that iteration's share
of the buffer — so a large capacity relative to per-iteration output means most gradient
steps use experience from older networks. Observed example: iteration 1 → 100% fresh,
iteration 2 → 52.2% fresh, full turnover ~5 iterations.

Per-sample ages are **not** tracked: that needs a generation stamp per slot and therefore a
replay-buffer format change, which is checked against checkpoints. Deferred rather than
done silently.

## Correctness

Nothing in section 16 changed: 18 planes, 4672 actions, canonicalization, raw-visit policy
targets, temperature affecting only move selection, truncated games not auto-drawn, value
perspective, sign-flipping backup, Dirichlet noise on for self-play and off for evaluation.
All verified by tests, several structurally via AST inspection rather than by assertion.

Batched inference matches unbatched to **5.6e-09** (tolerance 1e-5) — a tolerance, not
bitwise equality, because batched convolution kernels accumulate in a different order.
Full batched *searches* reproduce sequential visit counts **exactly**.

## Not done (out of scope)

No long training run, no final model selection, no Elo claim, no Stockfish anywhere in
training, no architecture redesign, no Phase 8.
