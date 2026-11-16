"""
engine/datagen.py -- warm-start data: Stockfish plays varied games and
labels every position it sees.

Per position we store
    policy target : Stockfish's top-K moves (MultiPV), softened by how much
                    worse each one is (engine/teacher.policy_from_lines)
    value target  : Stockfish's own win/draw/loss estimate for the side to move
Both are much richer than "the move that was played" and "who won the game".

Where the positions come from matters as much as the labels, so games are
deliberately varied:
  * start from a random prefix of a real opening line (engine/openings.py),
    or occasionally from 2-6 completely random moves;
  * the first few free plies are sampled more loosely from Stockfish's top
    moves, later plies almost always take the best move;
  * with a small probability a random legal move is played instead (a
    "blunder"), so the network also sees -- and learns to punish -- the kind
    of mistakes weaker opponents make, which pure engine-vs-engine games
    never contain;
  * clearly decided games are usually adjudicated early (saves compute), but
    a share are played out to mate so the network learns to finish.

Runs N worker processes (one Stockfish each, single-threaded) under the
'spawn' start method, which is what Windows uses, so the same code path is
exercised on every OS. Workers lower their own priority so the machine stays
usable. Stop any time with Ctrl+C or by creating a file named STOP in the
output folder; everything already labelled is kept, and the next run simply
adds more shards.
"""
import multiprocessing as mp
import os
import sys
import time
from dataclasses import asdict, dataclass
from typing import Optional

import chess
import numpy as np

import config


@dataclass
class DatagenConfig:
    out_dir: str = config.SL_DATA_DIR
    nodes: int = config.DATAGEN_NODES
    multipv: int = config.DATAGEN_MULTIPV
    policy_tau: float = config.DATAGEN_POLICY_TAU
    play_tau: float = config.DATAGEN_PLAY_TAU
    opening_tau: float = config.DATAGEN_OPENING_TAU
    opening_random_plies: int = config.DATAGEN_OPENING_RANDOM_PLIES
    random_opening_prob: float = config.DATAGEN_RANDOM_OPENING_PROB
    random_move_prob: float = config.DATAGEN_RANDOM_MOVE_PROB
    random_move_max_ply: int = config.DATAGEN_RANDOM_MOVE_MAX_PLY
    play_to_mate_prob: float = config.DATAGEN_PLAY_TO_MATE_PROB
    max_plies: int = config.DATAGEN_MAX_PLIES
    shard_size: int = config.DATAGEN_SHARD_SIZE
    hash_mb: int = config.DATAGEN_HASH_MB
    slots: int = config.POLICY_SLOTS
    stockfish_path: Optional[str] = None
    low_priority: bool = True
    # Label only a random share of each game's positions with the full MultiPV
    # search; the other moves are chosen by a cheap single-line search. Same
    # compute buys ~1.8x more distinct GAMES for ~10% fewer labels, and the
    # value head generalises from games, not from near-duplicate positions.
    record_prob: float = config.DATAGEN_RECORD_PROB
    cheap_nodes: int = config.DATAGEN_CHEAP_NODES
    # "stockfish": Stockfish picks the moves (warm-start data).
    # "engine":    Tabula's own search picks the moves and Stockfish only
    #              labels the positions (refine stage, DAgger-style): the
    #              network then learns exactly the positions it walks into.
    driver: str = "stockfish"
    engine_model: Optional[str] = None
    engine_nodes: int = 160
    engine_temp_plies: int = 16


def lower_priority():
    """Below-normal priority (inherited by the Stockfish child process)."""
    try:
        if sys.platform == "win32":
            import ctypes
            BELOW_NORMAL_PRIORITY_CLASS = 0x00004000
            k32 = ctypes.windll.kernel32
            k32.SetPriorityClass(k32.GetCurrentProcess(), BELOW_NORMAL_PRIORITY_CLASS)
        else:
            os.nice(10)
    except Exception:
        pass


def _engine_move(search, board, cfg, rng):
    r = search.search(board, nodes=cfg.engine_nodes, reuse_tree=True)
    if len(board.move_stack) < cfg.engine_temp_plies and sum(r.visits) > 0:
        v = np.array(r.visits, dtype=np.float64)
        return r.moves[int(rng.choice(len(v), p=v / v.sum()))]
    return r.best_move


def play_one_game(teacher, rng: np.random.Generator, cfg: DatagenConfig, writer, stop_event=None,
                  search=None) -> int:
    """Plays and labels one game. Returns the number of positions recorded."""
    from engine import fastboard as fb
    from engine.openings import OPENING_LINES, opening_moves
    from engine.teacher import policy_from_lines, sample_line

    board = chess.Board()
    if rng.random() < cfg.random_opening_prob:
        for _ in range(int(rng.integers(2, 7))):
            moves = list(board.legal_moves)
            if not moves:
                break
            board.push(moves[int(rng.integers(len(moves)))])
    else:
        _name, line = OPENING_LINES[int(rng.integers(len(OPENING_LINES)))]
        moves = opening_moves(line)
        for m in moves[: int(rng.integers(0, len(moves) + 1))]:
            board.push(m)

    free_plies = int(rng.integers(0, cfg.opening_random_plies + 1))
    play_to_mate = rng.random() < cfg.play_to_mate_prob
    decisive_streak = 0
    quiet_streak = 0
    recorded = 0
    start_ply = board.ply()

    while not board.is_game_over(claim_draw=True):
        if stop_event is not None and stop_event.is_set():
            break
        if board.ply() - start_ply >= cfg.max_plies:
            break
        record = rng.random() < cfg.record_prob
        if record:
            lines = teacher.analyse(board, cfg.nodes, cfg.multipv)
        else:
            lines = teacher.analyse(board, cfg.cheap_nodes, cfg.multipv if free_plies > 0 else 1)
        if not lines:
            break
        best = lines[0]

        # ---- record (position, soft policy, WDL) -------------------------
        if record:
            mirrored = board.turn == chess.BLACK
            policy = [(fb.move_index(mv, mirrored), p) for mv, p in policy_from_lines(lines, cfg.policy_tau)]
            writer.add(fb.pack_board(board), policy, best.wdl, cp=best.cp, ply=board.ply())
            recorded += 1

        # ---- adjudication --------------------------------------------------
        if abs(best.cp) >= 1000 or best.mate is not None:
            decisive_streak += 1
        else:
            decisive_streak = 0
        if abs(best.cp) <= 20 and board.ply() >= 100:
            quiet_streak += 1
        else:
            quiet_streak = 0
        if (decisive_streak >= 4 and not play_to_mate) or quiet_streak >= 16:
            break

        # ---- choose the move actually played -------------------------------
        if search is not None and free_plies <= 0:
            move = _engine_move(search, board, cfg, rng)
        elif board.ply() < cfg.random_move_max_ply and rng.random() < cfg.random_move_prob:
            legal = list(board.legal_moves)
            move = legal[int(rng.integers(len(legal)))]
        elif free_plies > 0:
            move = sample_line(lines, cfg.opening_tau, rng)
            free_plies -= 1
        else:
            move = sample_line(lines, cfg.play_tau, rng)
        board.push(move)
    return recorded


def _worker_main(worker_id: int, cfg_dict: dict, seed: int, stop_event, counter, run_tag: str):
    cfg = DatagenConfig(**cfg_dict)
    if cfg.low_priority:
        lower_priority()
    from engine.shards import ShardWriter
    from engine.teacher import Teacher

    rng = np.random.default_rng(seed)
    prefix = "sf" if cfg.driver == "stockfish" else "eng"
    writer = ShardWriter(cfg.out_dir, f"{prefix}_{run_tag}_w{worker_id:02d}", cfg.shard_size, cfg.slots)
    teacher = Teacher(cfg.stockfish_path, threads=1, hash_mb=cfg.hash_mb)
    search = None
    if cfg.driver == "engine":
        from engine.inference import make_evaluator
        from engine.search import Search
        search = Search(make_evaluator(cfg.engine_model, backend="onnx", threads=1), batch_size=8)
    try:
        while not stop_event.is_set():
            n = play_one_game(teacher, rng, cfg, writer, stop_event, search=search)
            if search is not None:
                search.clear()
            with counter.get_lock():
                counter.value += n
    except KeyboardInterrupt:
        pass
    finally:
        try:
            writer.flush()
        finally:
            teacher.close()


def run_datagen(cfg: DatagenConfig, workers: int, hours: Optional[float] = None,
                max_positions: Optional[int] = None, seed: Optional[int] = None,
                metrics_log=None, verbose: bool = True) -> int:
    """Runs worker processes until the time budget, the position target, a
    STOP file, or Ctrl+C. Returns the number of positions generated."""
    from engine.shards import count_positions
    from engine.teacher import find_stockfish

    cfg.stockfish_path = find_stockfish(cfg.stockfish_path)
    os.makedirs(cfg.out_dir, exist_ok=True)
    stop_file = os.path.join(cfg.out_dir, "STOP")
    if os.path.exists(stop_file):
        os.remove(stop_file)
    seed = int(seed if seed is not None else time.time()) & 0x7FFFFFFF
    run_tag = time.strftime("%Y%m%d_%H%M%S")
    already = count_positions(cfg.out_dir)

    ctx = mp.get_context("spawn")
    stop_event = ctx.Event()
    counter = ctx.Value("q", 0)
    procs = [ctx.Process(target=_worker_main, daemon=False,
                         args=(i, asdict(cfg), seed + 7919 * i, stop_event, counter, run_tag))
             for i in range(workers)]
    if verbose:
        print(f"[datagen] {workers} workers, Stockfish: {cfg.stockfish_path}")
        print(f"[datagen] {cfg.nodes} nodes x MultiPV {cfg.multipv} per position -> {cfg.out_dir}")
        print(f"[datagen] {already:,} positions already on disk; "
              f"stop with Ctrl+C or by creating {stop_file}")
    for p in procs:
        p.start()

    t0 = time.time()
    last_report = 0.0
    try:
        while True:
            time.sleep(2.0)
            n = counter.value
            elapsed = time.time() - t0
            done = False
            if hours is not None and elapsed >= hours * 3600:
                done = True
            if max_positions is not None and n >= max_positions:
                done = True
            if os.path.exists(stop_file):
                done = True
            if not any(p.is_alive() for p in procs):
                done = True
            if elapsed - last_report >= 60 or done:
                last_report = elapsed
                rate = n / max(elapsed, 1e-9)
                if verbose:
                    print(f"[datagen] {elapsed/60:6.1f} min  {n:>10,} new positions  "
                          f"{rate*3600:>10,.0f}/hour  (total on disk ~{already + n:,})", flush=True)
                if metrics_log is not None:
                    metrics_log.log_event({"type": "datagen", "elapsed_sec": elapsed, "positions": n,
                                           "positions_per_hour": rate * 3600,
                                           "total_positions": already + n})
            if done:
                break
    except KeyboardInterrupt:
        if verbose:
            print("\n[datagen] stopping (finishing the current positions and saving)...")
    stop_event.set()
    for p in procs:
        p.join(timeout=120)
    for p in procs:
        if p.is_alive():
            p.terminate()
    if verbose:
        print(f"[datagen] done: {counter.value:,} positions in {(time.time()-t0)/60:.1f} min")
    return counter.value
