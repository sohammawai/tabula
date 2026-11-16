"""
engine/rl_fast.py -- AlphaZero self-play reinforcement learning at speed.

    python tabula.py rl --hours 4                 # continue from the warm start
    python tabula.py rl --from-scratch --hours 8  # tabula rasa: random network

One GENERATION:
  1. SELF-PLAY  N games in parallel with the current best network. Each move
     gets S simulations of engine/search.py with Dirichlet noise at the
     root; the move is sampled from the visit counts (temperature 1) for the
     first plies, then the most-visited move is played. Every position is
     stored with its visit distribution (policy target) and, once the game
     ends, the result from that position's side to move (value target).
     Network calls are batched ACROSS all games, so the CPU always runs
     large, efficient batches.
       - games that hit the ply limit are DISCARDED, never scored as draws
         (same rule as the Phase 3 reference implementation);
       - a side resigns after its search value stays below -0.92 for 3 of
         its own moves; 10% of games never resign so false resignations
         would show up in the logs.
  2. TRAIN      a candidate = the best network fine-tuned on a sliding
     window of the last W generations of self-play, mixed with a share of
     the Stockfish data so the warm-start knowledge is not forgotten.
  3. GATE       candidate vs best, alternating colours over the opening
     suite, fixed simulations per move, no noise. The candidate replaces
     the best only if it scores >= 55%. A bad generation can never make
     the engine worse.

This module never imports Stockfish or the teacher (AST-checked by
tests/test_fast_paths.py): every training target here comes from the
engine's own search and its own game results.
"""
import argparse
import json
import math
import os
import shutil
import time
from dataclasses import asdict, dataclass
from typing import List, Optional

import chess
import numpy as np

import config
from engine import fastboard as fb
from engine.search import Search
from engine.shards import ShardWriter, list_shards

RL_SLOTS = 16


@dataclass
class RLConfig:
    hours: float = 4.0
    generations: Optional[int] = None
    games_per_gen: int = 96
    parallel_games: int = 32
    sims: int = 200
    leaves_per_game: int = 4          # leaves gathered per game per network call
    temp_plies: int = 24
    max_plies: int = 350
    resign_threshold: float = -0.92
    resign_moves: int = 3
    no_resign_fraction: float = 0.1
    window: int = 4                   # generations of self-play data used for training
    sl_share: float = 0.3             # share of each batch from the Stockfish data (0 = pure RL)
    train_steps: int = 1500
    batch_size: int = 256
    lr: float = 2e-4
    gate_games: int = 40
    gate_sims: int = 400
    gate_threshold: float = 0.55
    from_scratch: bool = False
    preset: str = "se6x64"
    threads: int = 0
    seed: int = 0
    models_root: str = os.path.join(config.MODELS_DIR, "rl")
    data_root: str = config.RL_DATA_DIR
    init_model: Optional[str] = None      # default: models/tabula.pt
    start_fens: Optional[List[str]] = None  # default: the initial position (tests use short endgames)
    sl_dir: str = config.SL_DATA_DIR


class _Game:
    __slots__ = ("board", "search", "records", "sims", "root", "hist", "no_resign", "low_streak",
                 "result", "done", "rng")

    def __init__(self, search, rng, no_resign):
        self.board = chess.Board()
        self.search = search
        self.records = []        # (packed position, [(action, prob)], side to move)
        self.sims = 0
        self.root = None
        self.hist = None
        self.no_resign = no_resign
        self.low_streak = {chess.WHITE: 0, chess.BLACK: 0}
        self.result = None       # chess.WHITE / chess.BLACK / None(draw) once finished
        self.done = False
        self.rng = rng


def selfplay_generation(evaluator, cfg: RLConfig, n_games: int, writer: ShardWriter, rng, log_fn=print):
    """Plays n_games self-play games (batched) and writes their positions."""
    stats = {"games": 0, "white": 0, "black": 0, "draws": 0, "truncated": 0, "resigned": 0,
             "positions": 0, "plies": 0}
    pending = n_games
    active: List[_Game] = []
    t0 = time.time()
    nn_calls = 0

    def start_game():
        s = Search(evaluator, batch_size=cfg.leaves_per_game)
        g = _Game(s, np.random.default_rng(int(rng.integers(2 ** 62))), rng.random() < cfg.no_resign_fraction)
        if cfg.start_fens:
            g.board = chess.Board(cfg.start_fens[int(rng.integers(len(cfg.start_fens)))])
        return g

    while pending > 0 or active:
        while pending > 0 and len(active) < cfg.parallel_games:
            active.append(start_game())
            pending -= 1
        # make sure every game has a root for its current position (single
        # evaluations here: one per move, ~0.5% of the network calls)
        for g in active:
            if g.root is None:
                g.root, g.hist = g.search._prepare_root(g.board, reuse=False)
                g.search._add_noise(g.root, g.rng)
                g.sims = 0
        leaves, owners = [], []
        for g in active:
            want = min(cfg.leaves_per_game, cfg.sims - g.sims)
            got, term, _d, _m = g.search._gather(g.root, g.board, g.hist, max(1, want))
            g.sims += len(got) + term
            leaves += got
            owners += [g] * len(got)
        if leaves:
            x = np.stack([leaf.planes for _, leaf in leaves])
            logits, values, _ = evaluator(x)
            nn_calls += 1
            for j, (path, leaf) in enumerate(leaves):
                s = owners[j].search
                s._expand(leaf, logits[j])
                leaf.pending = False
                s._backup(path, leaf, float(values[j]))
        finished = []
        for g in active:
            if g.sims >= cfg.sims or g.root.solved != 0:
                _play_move(g, cfg)
                if g.done:
                    finished.append(g)
        for g in finished:
            active.remove(g)
            _finish(g, cfg, writer, stats)
    stats["seconds"] = time.time() - t0
    stats["nn_calls"] = nn_calls
    return stats


def _play_move(g: _Game, cfg: RLConfig):
    root = g.root
    board = g.board
    N = root.N
    total = N.sum()
    order = np.argsort(-N)[:RL_SLOTS]
    mirrored = board.turn == chess.BLACK
    policy = [(fb.move_index(root.moves[i], mirrored), float(N[i] / total)) for i in order if N[i] > 0]
    if root.win_idx >= 0:                     # proven mate: teach the mating move
        policy = [(fb.move_index(root.moves[root.win_idx], mirrored), 1.0)]
    g.records.append((fb.pack_board(board), policy, board.turn, board.ply()))

    # resignation bookkeeping (value of the side to move)
    best_q = max((root.W[i] / root.N[i]) for i in range(len(N)) if N[i] > 0) if total else 0.0
    if root.solved == -1 or best_q < cfg.resign_threshold:
        g.low_streak[board.turn] += 1
    else:
        g.low_streak[board.turn] = 0
    if not g.no_resign and g.low_streak[board.turn] >= cfg.resign_moves:
        g.result = not board.turn
        g.done = True
        return

    if root.win_idx >= 0:
        i = root.win_idx
    elif len(board.move_stack) < cfg.temp_plies:
        p = N / total
        i = int(g.rng.choice(len(N), p=p))
    else:
        i = int(np.argmax(N))
    board.push(root.moves[i])
    g.root = None
    out = board.outcome(claim_draw=True)
    if out is not None:
        g.result = out.winner
        g.done = True
    elif len(board.move_stack) >= cfg.max_plies:
        g.result = "truncated"
        g.done = True


def _finish(g: _Game, cfg: RLConfig, writer: ShardWriter, stats: dict):
    stats["games"] += 1
    stats["plies"] += g.board.ply()
    if g.result == "truncated":
        stats["truncated"] += 1
        return                                # unknown outcome: never taught as a draw
    if g.result is None:
        stats["draws"] += 1
    elif g.result == chess.WHITE:
        stats["white"] += 1
    else:
        stats["black"] += 1
    if not g.board.is_game_over(claim_draw=True):
        stats["resigned"] += 1
    for packed, policy, turn, ply in g.records:
        if g.result is None:
            wdl = (0.0, 1.0, 0.0)
        elif g.result == turn:
            wdl = (1.0, 0.0, 0.0)
        else:
            wdl = (0.0, 0.0, 1.0)
        writer.add(packed, policy, wdl, cp=0, ply=ply)
        stats["positions"] += 1


def gate_match(cand_eval, best_eval, games: int, sims: int, log_fn=print) -> dict:
    """Candidate vs best, alternating colours over the opening suite."""
    from engine.openings import all_openings
    ops = all_openings()
    pts = 0.0
    res = {"w": 0, "d": 0, "l": 0}
    for gi in range(games):
        name, moves = ops[(gi // 2) % len(ops)]
        cand_white = gi % 2 == 0
        board = chess.Board()
        for m in moves[:8]:
            board.push(m)
        engines = {chess.WHITE: Search(cand_eval if cand_white else best_eval),
                   chess.BLACK: Search(best_eval if cand_white else cand_eval)}
        while not board.is_game_over(claim_draw=True) and board.ply() < 300:
            r = engines[board.turn].search(board, nodes=sims)
            board.push(r.best_move)
        out = board.outcome(claim_draw=True)
        if out is None or out.winner is None:
            pts += 0.5
            res["d"] += 1
        elif (out.winner == chess.WHITE) == cand_white:
            pts += 1
            res["w"] += 1
        else:
            res["l"] += 1
        log_fn(f"    gate game {gi+1}/{games}: candidate {'W' if cand_white else 'B'} "
               f"{out.result() if out else '1/2 (ply limit)'}  running {pts}/{gi+1}")
    return {"points": pts, "games": games, "score": pts / games, **res}


def run_rl(cfg: RLConfig, log_fn=print):
    from engine import model as M
    from engine.distill import DistillConfig, train
    from engine.export import export_onnx, publish_model
    from engine.inference import OnnxEvaluator, make_evaluator, onnx_available
    from engine.metrics_logger import MetricsLogger

    log = MetricsLogger()
    rng = np.random.default_rng(cfg.seed or None)
    rl_root = cfg.models_root
    os.makedirs(rl_root, exist_ok=True)
    state_path = os.path.join(rl_root, "state.json")
    st = json.load(open(state_path)) if os.path.exists(state_path) else {}
    best_path = os.path.join(rl_root, "best.pt")
    if not os.path.exists(best_path):
        if cfg.from_scratch:
            net = M.build_network(cfg.preset)
            M.save_checkpoint(net, best_path, extra={"kind": "tabula-net", "generation": 0})
        else:
            src = cfg.init_model or os.path.join(config.MODELS_DIR, "tabula.pt")
            if not os.path.exists(src):
                raise SystemExit("no warm-start model (models/tabula.pt): run `python tabula.py all` first, "
                                 "or use --from-scratch for pure self-play")
            shutil.copyfile(src, best_path)
        st = {"generation": 0, "promotions": 0, "history": []}
    gen = int(st.get("generation", 0))
    deadline = time.time() + cfg.hours * 3600
    threads = cfg.threads or max(1, min(8, os.cpu_count() or 2))

    start_gen = gen
    while time.time() < deadline and (cfg.generations is None or gen < start_gen + cfg.generations):
        gen += 1
        g_t0 = time.time()
        log_fn(f"\n=== RL generation {gen} ===")
        best_eval = make_evaluator(best_path, threads=threads)
        gdir = os.path.join(cfg.data_root, f"g{gen:04d}")
        writer = ShardWriter(gdir, f"rl_g{gen:04d}", shard_size=5000, slots=RL_SLOTS)
        sp = selfplay_generation(best_eval, cfg, cfg.games_per_gen, writer, rng, log_fn)
        writer.flush()
        log_fn(f"  self-play: {sp['games']} games (W{sp['white']} B{sp['black']} D{sp['draws']} "
               f"T{sp['truncated']}, {sp['resigned']} resigned), {sp['positions']:,} positions, "
               f"{sp['seconds']/60:.1f} min")

        # ---- train a candidate on the window (+ some Stockfish data) ----
        dirs = [os.path.join(cfg.data_root, f"g{k:04d}") for k in range(max(1, gen - cfg.window + 1), gen + 1)]
        dirs = [d for d in dirs if list_shards(d)]
        if not dirs:
            log_fn("  no self-play positions yet (every game hit the ply limit and was discarded); "
                   "skipping training this generation")
            st["generation"] = gen
            entry = {"generation": gen, "selfplay": sp, "gate": None, "promoted": False,
                     "minutes": (time.time() - g_t0) / 60, "note": "no data"}
            st.setdefault("history", []).append(entry)
            json.dump(st, open(state_path, "w"), indent=2)
            log.log_event({"type": "rl_iteration", **entry})
            continue
        weights = [(1.0 - cfg.sl_share) / len(dirs)] * len(dirs)
        if cfg.sl_share > 0 and list_shards(cfg.sl_dir):
            dirs.append(cfg.sl_dir)
            weights.append(cfg.sl_share)
        cand_dir = os.path.join(rl_root, f"cand_g{gen:04d}")
        dcfg = DistillConfig(data_dirs=dirs, data_weights=weights, run_dir=cand_dir, init_from=best_path,
                             steps=cfg.train_steps, batch_size=cfg.batch_size, lr=cfg.lr, min_lr=cfg.lr / 10,
                             warmup_steps=100, slots=RL_SLOTS, eval_interval=max(100, cfg.train_steps // 3),
                             checkpoint_interval=10 ** 9, resume=False, val_fraction=0.05,
                             threads=threads, max_positions=3_000_000)
        cand_path = train(dcfg, metrics_log=log, verbose=False)
        cand_path = os.path.join(cand_dir, "latest.pt")   # the end of the schedule, not the noisy best-val

        # ---- gate ----
        cand_eval = make_evaluator(cand_path, threads=threads)
        g = gate_match(cand_eval, best_eval, cfg.gate_games, cfg.gate_sims, log_fn)
        promoted = g["score"] >= cfg.gate_threshold
        log_fn(f"  gate: candidate scored {g['points']}/{g['games']} ({g['score']*100:.0f}%) -> "
               f"{'PROMOTED' if promoted else 'kept previous best'}")
        if promoted:
            shutil.copyfile(cand_path, best_path)
            st["promotions"] = st.get("promotions", 0) + 1
            if cfg.models_root == os.path.join(config.MODELS_DIR, "rl"):
                publish_model(best_path)
        entry = {"generation": gen, "selfplay": sp, "gate": g, "promoted": promoted,
                 "minutes": (time.time() - g_t0) / 60}
        st["generation"] = gen
        st.setdefault("history", []).append(entry)
        json.dump(st, open(state_path, "w"), indent=2)
        log.log_event({"type": "rl_iteration", **entry})
    log_fn(f"\nRL finished at generation {gen}; {st.get('promotions', 0)} promotions. Best: {best_path}")


def main(argv=None):
    p = argparse.ArgumentParser(prog="tabula.py rl", description="AlphaZero self-play RL with gating.")
    d = RLConfig()
    p.add_argument("--hours", type=float, default=d.hours)
    p.add_argument("--generations", type=int, default=None)
    p.add_argument("--games", type=int, default=d.games_per_gen, help="self-play games per generation")
    p.add_argument("--parallel", type=int, default=d.parallel_games, help="games played simultaneously")
    p.add_argument("--sims", type=int, default=d.sims, help="simulations per self-play move")
    p.add_argument("--train-steps", type=int, default=d.train_steps)
    p.add_argument("--sl-share", type=float, default=d.sl_share,
                   help="share of each batch from Stockfish data (0 = pure RL)")
    p.add_argument("--gate-games", type=int, default=d.gate_games)
    p.add_argument("--gate-sims", type=int, default=d.gate_sims)
    p.add_argument("--from-scratch", action="store_true", help="tabula rasa: start from a random network")
    p.add_argument("--preset", type=str, default=d.preset)
    p.add_argument("--threads", type=int, default=0)
    a = p.parse_args(argv)
    cfg = RLConfig(hours=a.hours, generations=a.generations, games_per_gen=a.games, parallel_games=a.parallel,
                   sims=a.sims, train_steps=a.train_steps, sl_share=0.0 if a.from_scratch else a.sl_share,
                   gate_games=a.gate_games, gate_sims=a.gate_sims, from_scratch=a.from_scratch,
                   preset=a.preset, threads=a.threads)
    run_rl(cfg)
