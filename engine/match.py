"""
engine/match.py -- rated games between UCI engines, and an Elo estimate.

HOW THE RATING IS MEASURED
    Opponent: Stockfish with UCI_LimitStrength=true and UCI_Elo=X. Stockfish
    documents that this Elo is calibrated at a 60s+0.6s time control and
    anchored to the CCRL 40/4 rating list, so 60+0.6 is the default here and
    a number reported at another time control is labelled as such.

    Openings: engine/openings.py; each opening is played twice with colours
    reversed, so opening luck and the first-move advantage cancel out.

    Clocks are measured by THIS process around every engine call, so engine
    start-up and pipe latency count against the engine (no hidden time).

    Rating: maximum-likelihood fit of a single rating R to all games at all
    levels, with expected score 1 / (1 + 10^((opponent - R) / 400)); draws
    count half. The 95% interval is the likelihood-ratio interval. This is
    the standard way rating lists turn results against anchors into a number,
    and it uses every game rather than just the closest level.

ADJUDICATION (saves hours, never decides a close game)
    resign: a side resigns when BOTH engines have scored the position at
            >= 1000 cp in the opponent's favour for 4 consecutive plies;
    draw:   after ply 80, both engines within 10 cp for 10 consecutive plies;
    plus the normal rules (mate, stalemate, repetition, 50 moves, material).
"""
import concurrent.futures as cf
import io
import json
import math
import os
import sys
import threading
import time
from dataclasses import asdict, dataclass, field
from typing import List, Optional, Tuple

import chess
import chess.engine
import chess.pgn

import config


def parse_tc(tc: str) -> Tuple[float, float]:
    base, _, inc = tc.partition("+")
    return float(base), float(inc or 0)


@dataclass
class EngineSpec:
    name: str
    command: List[str]
    options: dict = field(default_factory=dict)
    elo: Optional[float] = None          # known rating (anchors)


def tabula_spec(model_path: str, threads: int = 2, batch_size: int = None, name: str = "Tabula",
                extra: Optional[dict] = None) -> EngineSpec:
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    opts = {"Model": model_path, "Threads": threads}
    if batch_size:
        opts["BatchSize"] = batch_size
    if extra:
        opts.update(extra)
    return EngineSpec(name=name, command=[sys.executable, os.path.join(root, "tabula.py"), "uci"], options=opts)


LC0_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "lc0")


def lc0_spec(weights: Optional[str] = None, backend: str = "onnx-dml", threads: int = 2,
             name: str = "Tabula-lc0", extra: Optional[dict] = None) -> EngineSpec:
    """Tabula's network searched by Leela Chess Zero's C++ MCTS (see engine/lc0_export.py)."""
    exe = os.path.join(LC0_DIR, "lc0.exe" if os.name == "nt" else "lc0")
    weights = weights or os.path.join(LC0_DIR, "tabula_lc0_fp16.pb.gz")
    cmd = [exe, f"--weights={weights}", f"--backend={backend}", f"--threads={threads}"]
    for k, v in (extra or {}).items():
        cmd.append(f"--{k}={v}")
    return EngineSpec(name=name, command=cmd, options={})


def stockfish_spec(elo: Optional[int] = None, path: Optional[str] = None, threads: int = 1,
                   hash_mb: int = 16) -> EngineSpec:
    from engine.teacher import find_stockfish
    opts = {"Threads": threads, "Hash": hash_mb}
    if elo is not None:
        opts.update({"UCI_LimitStrength": True, "UCI_Elo": int(elo)})
    return EngineSpec(name=f"Stockfish{'-' + str(elo) if elo else ''}", command=[find_stockfish(path)],
                      options=opts, elo=elo)


@dataclass
class GameRecord:
    white: str
    black: str
    result: str              # "1-0" | "0-1" | "1/2-1/2"
    termination: str
    plies: int
    opening: str
    pgn: str
    time_white: float
    time_black: float


def _open(spec: EngineSpec):
    eng = chess.engine.SimpleEngine.popen_uci(spec.command, timeout=120)
    opts = {k: v for k, v in spec.options.items() if k in eng.options or k in ("UCI_LimitStrength", "UCI_Elo")}
    if opts:
        eng.configure(opts)
    return eng


def play_game(white: EngineSpec, black: EngineSpec, opening_name: str, opening_moves: List[chess.Move],
              tc: str = None, max_plies: int = 400, engines=None, adjudicate: bool = True) -> GameRecord:
    tc = tc or config.RATE_TIME_CONTROL
    base, inc = parse_tc(tc)
    own = engines is None
    if own:
        engines = {chess.WHITE: _open(white), chess.BLACK: _open(black)}
    names = {chess.WHITE: white.name, chess.BLACK: black.name}
    board = chess.Board()
    for m in opening_moves:
        board.push(m)
    clock = {chess.WHITE: base, chess.BLACK: base}
    used = {chess.WHITE: 0.0, chess.BLACK: 0.0}
    last_score = {chess.WHITE: None, chess.BLACK: None}
    resign_streak = {chess.WHITE: 0, chess.BLACK: 0}
    draw_streak = 0
    result, termination = None, None
    comments = []
    try:
        for eng in engines.values():
            try:
                eng.configure({})
            except Exception:
                pass
        game_id = object()
        while result is None:
            outcome = board.outcome(claim_draw=True)
            if outcome is not None:
                result = outcome.result()
                termination = outcome.termination.name.lower()
                break
            if board.ply() >= max_plies:
                result, termination = "1/2-1/2", "max_plies"
                break
            side = board.turn
            limit = chess.engine.Limit(white_clock=clock[chess.WHITE], black_clock=clock[chess.BLACK],
                                       white_inc=inc, black_inc=inc)
            t0 = time.perf_counter()
            try:
                play = engines[side].play(board, limit, game=game_id, info=chess.engine.INFO_SCORE)
            except chess.engine.EngineError as e:
                result = "0-1" if side == chess.WHITE else "1-0"
                termination = f"engine error: {e}"
                break
            dt = time.perf_counter() - t0
            used[side] += dt
            clock[side] -= dt
            if clock[side] < 0:
                result = "0-1" if side == chess.WHITE else "1-0"
                termination = "time forfeit"
                break
            clock[side] += inc
            move = play.move
            if move is None or move not in board.legal_moves:
                result = "0-1" if side == chess.WHITE else "1-0"
                termination = f"illegal move {move}"
                break
            score = play.info.get("score") if play.info else None
            cp = score.pov(side).score(mate_score=100000) if score is not None else None
            last_score[side] = cp
            comments.append(f"{cp/100:+.2f}/{dt:.1f}s" if cp is not None else f"{dt:.1f}s")
            board.push(move)

            if adjudicate:
                opp = not side
                s_mover, s_opp = last_score[side], last_score[opp]
                # resign: both engines agree the side that just moved is lost
                if s_mover is not None and s_opp is not None and s_mover <= -1000 and s_opp >= 1000:
                    resign_streak[side] += 1
                else:
                    resign_streak[side] = 0
                if resign_streak[side] >= 2:   # 2 own moves each = 4 plies of agreement
                    result = "0-1" if side == chess.WHITE else "1-0"
                    termination = "adjudication (resign)"
                    break
                if board.ply() >= 80 and s_mover is not None and s_opp is not None \
                        and abs(s_mover) <= 10 and abs(s_opp) <= 10:
                    draw_streak += 1
                else:
                    draw_streak = 0
                if draw_streak >= 10:
                    result, termination = "1/2-1/2", "adjudication (draw)"
                    break
    finally:
        if own:
            for eng in engines.values():
                try:
                    eng.quit()
                except Exception:
                    pass

    game = chess.pgn.Game()
    game.headers.update({"Event": f"Tabula rating match ({tc})", "White": names[chess.WHITE],
                         "Black": names[chess.BLACK], "Result": result, "Opening": opening_name,
                         "Termination": termination, "TimeControl": tc.replace("+", "+")})
    start = chess.Board()
    node = game
    stack = board.move_stack
    n_open = len(opening_moves)
    for k, mv in enumerate(stack):
        node = node.add_variation(mv)
        if k >= n_open and (k - n_open) < len(comments):
            node.comment = comments[k - n_open]
    pgn = str(game)
    return GameRecord(white=names[chess.WHITE], black=names[chess.BLACK], result=result,
                      termination=termination, plies=board.ply(), opening=opening_name, pgn=pgn,
                      time_white=used[chess.WHITE], time_black=used[chess.BLACK])


def score_for(rec: GameRecord, name: str) -> float:
    if rec.result == "1/2-1/2":
        return 0.5
    white_won = rec.result == "1-0"
    return 1.0 if (rec.white == name) == white_won else 0.0


# ---------------------------------------------------------------------------
# Elo estimation
# ---------------------------------------------------------------------------

def expected(r: float, opp: float) -> float:
    return 1.0 / (1.0 + 10 ** ((opp - r) / 400.0))


def log_likelihood(r: float, results: List[Tuple[float, float, int]]) -> float:
    ll = 0.0
    for opp, points, n in results:
        e = min(max(expected(r, opp), 1e-12), 1 - 1e-12)
        ll += points * math.log(e) + (n - points) * math.log(1 - e)
    return ll


def estimate_elo(results: List[Tuple[float, float, int]]) -> dict:
    """results: [(opponent_elo, points, games)]. Returns {elo, low, high}.
    If every game was won (or lost) the MLE is unbounded; the estimate is
    then reported as a bound ('> low' / '< high')."""
    results = [r for r in results if r[2] > 0]
    if not results:
        return {"elo": None, "low": None, "high": None, "note": "no games"}
    total_pts = sum(p for _, p, _ in results)
    total_n = sum(n for _, _, n in results)
    lo_b = min(o for o, _, _ in results) - 1200
    hi_b = max(o for o, _, _ in results) + 1200
    grid = [lo_b + k for k in range(0, int(hi_b - lo_b) + 1, 2)]
    lls = [log_likelihood(r, results) for r in grid]
    k = max(range(len(grid)), key=lambda i: lls[i])
    best, best_ll = grid[k], lls[k]
    inside = [g for g, l in zip(grid, lls) if l >= best_ll - 1.92]
    note = None
    if total_pts <= 0:
        note = "lost every game: rating is below the lowest level"
    elif total_pts >= total_n:
        note = "won every game: rating is above the highest level"
    return {"elo": best, "low": min(inside), "high": max(inside), "note": note}


def wilson(points: float, n: int, z: float = 1.96) -> Tuple[float, float]:
    if n == 0:
        return (0.0, 1.0)
    p = points / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return (max(0.0, c - h), min(1.0, c + h))


# ---------------------------------------------------------------------------
# Rating ladder
# ---------------------------------------------------------------------------

def run_match(ours: EngineSpec, opponent: EngineSpec, games: int, tc: str, concurrency: int = 1,
              openings=None, pgn_path: Optional[str] = None, verbose: bool = True,
              progress_cb=None, opening_offset: int = 0) -> List[GameRecord]:
    from engine.openings import all_openings
    openings = openings or all_openings()
    pairs = []
    for g in range(games):
        name, moves = openings[((g + opening_offset) // 2) % len(openings)]
        ours_white = g % 2 == 0
        pairs.append((g, name, moves, ours_white))

    records: List[Optional[GameRecord]] = [None] * games
    lock = threading.Lock()
    pts = [0.0]
    done = [0]

    def run(item):
        g, name, moves, ours_white = item
        w, b = (ours, opponent) if ours_white else (opponent, ours)
        rec = play_game(w, b, name, moves, tc=tc)
        with lock:
            records[g] = rec
            pts[0] += score_for(rec, ours.name)
            done[0] += 1
            if pgn_path:
                with open(pgn_path, "a", encoding="utf-8") as f:
                    f.write(rec.pgn + "\n\n")
            if verbose:
                print(f"  [{done[0]:>3}/{games}] {rec.white:>16} - {rec.black:<16} {rec.result:7}  "
                      f"{rec.termination:<22} {rec.plies:>3} plies  ({rec.opening})   "
                      f"score {pts[0]:.1f}/{done[0]}", flush=True)
            if progress_cb:
                progress_cb(rec, pts[0], done[0])
        return rec

    with cf.ThreadPoolExecutor(max_workers=max(1, concurrency)) as ex:
        list(ex.map(run, pairs))
    return [r for r in records if r is not None]


def rate(model_path: str, levels: List[int], games_per_level: int, tc: str, concurrency: int,
         threads: int, out_dir: Optional[str] = None, stockfish_path: Optional[str] = None,
         metrics_log=None, verbose: bool = True, batch_size: int = None, label: str = None) -> dict:
    out_dir = out_dir or config.RESULTS_DIR
    os.makedirs(out_dir, exist_ok=True)
    stamp = time.strftime("%Y%m%d_%H%M%S")
    pgn_path = os.path.join(out_dir, f"rating_{stamp}.pgn")
    ours = tabula_spec(model_path, threads=threads, batch_size=batch_size)
    summary = {"model": os.path.abspath(model_path), "time_control": tc, "label": label,
               "levels": [], "started": stamp, "games_per_level": games_per_level}
    all_results = []
    for elo in levels:
        opp = stockfish_spec(elo, stockfish_path)
        if verbose:
            print(f"\n=== Tabula vs Stockfish UCI_Elo {elo}: {games_per_level} games at {tc} ===")
        recs = run_match(ours, opp, games_per_level, tc, concurrency, pgn_path=pgn_path, verbose=verbose)
        points = sum(score_for(r, ours.name) for r in recs)
        n = len(recs)
        wins = sum(1 for r in recs if score_for(r, ours.name) == 1.0)
        draws = sum(1 for r in recs if score_for(r, ours.name) == 0.5)
        lo, hi = wilson(points, n)
        perf = None
        if 0 < points < n:
            perf = elo + 400 * math.log10(points / (n - points))
        lvl = {"opponent_elo": elo, "games": n, "points": points, "wins": wins, "draws": draws,
               "losses": n - wins - draws, "score": points / n if n else None, "score_ci95": [lo, hi],
               "performance": perf,
               "forfeits": sum(1 for r in recs if "forfeit" in r.termination or "illegal" in r.termination
                               or "error" in r.termination)}
        summary["levels"].append(lvl)
        all_results.append((elo, points, n))
        est = estimate_elo(all_results)
        summary["estimate"] = est
        if verbose:
            print(f"--- vs {elo}: +{wins} ={draws} -{n-wins-draws}  score {points/n*100:.1f}% "
                  f"(95% CI {lo*100:.0f}-{hi*100:.0f}%)  ->  running estimate {est['elo']} "
                  f"[{est['low']}, {est['high']}]")
        if metrics_log is not None:
            metrics_log.log_event({"type": "rating_level", "model": os.path.basename(model_path),
                                   "label": label, **lvl, "estimate": est, "time_control": tc})
        with open(os.path.join(out_dir, f"rating_{stamp}.json"), "w") as f:
            json.dump(summary, f, indent=2)
    summary["finished"] = time.strftime("%Y%m%d_%H%M%S")
    summary["pgn"] = pgn_path
    with open(os.path.join(out_dir, f"rating_{stamp}.json"), "w") as f:
        json.dump(summary, f, indent=2)
    with open(os.path.join(out_dir, "rating_latest.json"), "w") as f:
        json.dump(summary, f, indent=2)
    if metrics_log is not None:
        metrics_log.log_event({"type": "rating", "model": os.path.basename(model_path), "label": label,
                               "estimate": summary["estimate"], "time_control": tc,
                               "levels": summary["levels"]})
    return summary


def _games_from_pgn(path: str, ours: str = "Tabula"):
    """[(opponent_elo, points_for_ours, 1)] for every finished game in a rating PGN."""
    import re
    out = []
    if not path or not os.path.exists(path):
        return out
    with open(path, encoding="utf-8") as f:
        while True:
            g = chess.pgn.read_game(f)
            if g is None:
                break
            w, b, r = g.headers.get("White", ""), g.headers.get("Black", ""), g.headers.get("Result", "*")
            opp = b if w == ours else w
            m = re.search(r"Stockfish-(\d+)", opp)
            if not m or r not in ("1-0", "0-1", "1/2-1/2"):
                continue
            pts = 0.5 if r == "1/2-1/2" else (1.0 if (r == "1-0") == (w == ours) else 0.0)
            out.append((int(m.group(1)), pts, 1))
    return out


def rate_adaptive(model_path: str, hours: float = 2.0, start_elo: int = 1800, games_per_step: int = 16,
                  tc: str = None, concurrency: int = None, threads: int = None, metrics_log=None,
                  max_steps: int = 8, verbose: bool = True, label: str = None,
                  resume_pgn: Optional[str] = None, ours: Optional[EngineSpec] = None,
                  write_latest: bool = True) -> dict:
    """Finds the rating efficiently: play a block of games at a level, refit
    the rating from ALL games so far, put the next block at the new estimate
    (jumping 300 when a block is all wins or all losses), repeat until the
    time budget or max_steps. Blocks near the true rating are the most
    informative, so this needs far fewer games than a fixed ladder."""
    tc = tc or config.RATE_TIME_CONTROL
    cores = os.cpu_count() or 2
    if concurrency is None:
        try:
            from engine.inference import inference_preference
            if inference_preference() is not None:
                concurrency = 1      # the accelerated setting gets the whole machine, one game at a time
        except Exception:
            pass
    concurrency = concurrency or max(1, min(4, cores // 4))
    threads = threads or max(1, (cores - concurrency) // concurrency)
    deadline = time.time() + hours * 3600
    os.makedirs(config.RESULTS_DIR, exist_ok=True)
    stamp = time.strftime("%Y%m%d_%H%M%S")
    pgn_path = os.path.join(config.RESULTS_DIR, f"rating_{stamp}.pgn")
    ours = ours or tabula_spec(model_path, threads=threads)
    results, levels = [], []
    level = start_elo
    est = {"elo": None}
    played = 0
    if resume_pgn:
        # continue an interrupted rating: earlier games count, new ones are appended
        prior = _games_from_pgn(resume_pgn, ours.name)
        pgn_path = resume_pgn
        stamp = os.path.splitext(os.path.basename(resume_pgn))[0].replace("rating_", "")
        played = len(prior)
        if prior:
            results = _merge(prior)
            levels = [{"opponent_elo": l, "games": n, "points": p, "score": p / n} for l, p, n in results]
            est = estimate_elo(results)
            tot_p = sum(p for _, p, _ in results)
            tot_n = sum(n for _, _, n in results)
            level = (max(l for l, _, _ in results) + 300 if tot_p >= tot_n else
                     min(l for l, _, _ in results) - 300 if tot_p <= 0 else est["elo"])
            if verbose:
                print(f"[rate] resuming: {tot_n} earlier games, {tot_p} points -> estimate {est['elo']}")
    for step in range(max_steps):
        if time.time() > deadline - 300:
            break
        level = int(min(3190, max(1320, round(level / 50) * 50)))
        if verbose:
            print(f"\n=== block {step+1}: {games_per_step} games vs Stockfish UCI_Elo {level} at {tc} ===")
        recs = run_match(ours, stockfish_spec(level), games_per_step, tc, concurrency,
                         pgn_path=pgn_path, verbose=verbose, opening_offset=played)
        played += len(recs)
        pts = sum(score_for(r, ours.name) for r in recs)
        n = len(recs)
        results = _merge(results + [(level, pts, n)])
        levels = [{"opponent_elo": l, "games": nn, "points": p, "score": p / nn} for l, p, nn in sorted(results)]
        est = estimate_elo(results)
        if verbose:
            print(f"--- {pts}/{n} vs {level}  ->  estimate {est['elo']} [{est['low']}, {est['high']}]")
        summary = {"model": os.path.abspath(model_path), "time_control": tc, "label": label,
                   "levels": levels, "estimate": est, "pgn": pgn_path, "started": stamp,
                   "method": "adaptive blocks + maximum likelihood"}
        with open(os.path.join(config.RESULTS_DIR, f"rating_{stamp}.json"), "w") as f:
            json.dump(summary, f, indent=2)
        if write_latest:
            with open(os.path.join(config.RESULTS_DIR, "rating_latest.json"), "w") as f:
                json.dump(summary, f, indent=2)
        if metrics_log is not None:
            metrics_log.log_event({"type": "rating", "model": os.path.basename(model_path), "label": label,
                                   "estimate": est, "time_control": tc, "levels": levels})
        if pts >= n:
            level = level + 300
        elif pts <= 0:
            level = level - 300
        else:
            level = est["elo"]
    if verbose and est.get("elo") is not None:
        print(f"\nESTIMATED RATING: {est['elo']} (95% interval {est['low']}..{est['high']}) "
              f"on Stockfish's UCI_Elo scale at {tc}")
    return {"estimate": est, "levels": levels, "pgn": pgn_path}


def _merge(results):
    agg = {}
    for lvl, p, n in results:
        a = agg.setdefault(lvl, [0.0, 0])
        a[0] += p
        a[1] += n
    return [(lvl, p, n) for lvl, (p, n) in agg.items()]
