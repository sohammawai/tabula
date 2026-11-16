"""
engine/lichess.py -- import Stockfish-evaluated positions from the Lichess
evaluation database (database.lichess.org, released under CC0).

    python tabula.py lichess --positions 30000000

The file is ~416 million positions, each analysed by Stockfish at high depth,
often with several principal variations. It is STREAMED: the download is
decompressed on the fly and stops once enough positions have been written, so
only a fraction of the file is ever transferred. Re-running continues where
the last run stopped.

Every position becomes one training example in the usual shard format:
  policy target  from the principal variations' first moves, softened by how
                 much worse each one is (the same formula as our own Stockfish
                 data; a single PV gives a one-hot target)
  value target   win/draw/loss per mille from the deepest evaluation, using
                 Stockfish's own WDL model (verified against our SF 17.1
                 labels: mean error 0.005)
Positions searched to depth < 20 are skipped.
"""
import io
import json
import math
import multiprocessing as mp
import os
import time
import urllib.request

import chess

URL = "https://database.lichess.org/lichess_db_eval.jsonl.zst"
_AS = (-37.45051876, 121.19101539, -132.78783573, 420.70576692)
_BS = (90.26261072, -137.26549898, 71.10130540, 51.35259597)
_VAL = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9, chess.KING: 0}


def wdl_from_cp(cp: float, material: int):
    """Stockfish's win-rate model: normalized centipawns (side to move) and
    total material (P=1 N=B=3 R=5 Q=9, both sides) -> per-mille (w, d, l)."""
    m = min(max(material, 17), 78) / 58.0
    a = ((_AS[0] * m + _AS[1]) * m + _AS[2]) * m + _AS[3]
    b = ((_BS[0] * m + _BS[1]) * m + _BS[2]) * m + _BS[3]
    x = max(-4000.0, min(4000.0, cp * a / 100.0))
    w = 1.0 / (1.0 + math.exp((a - x) / b))
    l = 1.0 / (1.0 + math.exp((a + x) / b))
    return (round(w * 1000), max(0, 1000 - round(w * 1000) - round(l * 1000)), round(l * 1000))


def _material(board: chess.Board) -> int:
    return sum(_VAL[p.piece_type] for p in board.piece_map().values())


def open_stream(src: str):
    """Text lines of a .jsonl.zst file or URL, decompressed while reading."""
    if src.startswith("http"):
        req = urllib.request.Request(src, headers={"User-Agent": "Tabula chess engine (training data import)"})
        raw = urllib.request.urlopen(req, timeout=120)
    else:
        raw = open(src, "rb")
    try:
        from compression import zstd          # Python 3.14+
        f = zstd.ZstdFile(raw)
    except ImportError:
        import zstandard                       # older Pythons: pip install zstandard
        f = zstandard.ZstdDecompressor().stream_reader(raw, read_size=1 << 20)
    return io.TextIOWrapper(io.BufferedReader(f, 1 << 20), encoding="utf-8")


def _first_move(board: chess.Board, line: str):
    tok = line.split(" ", 1)[0]
    if not tok:
        return None
    try:
        mv = chess.Move.from_uci(tok)
    except ValueError:
        return None
    # UCI_Chess960 castling (king takes own rook) -> standard notation
    piece = board.piece_at(mv.from_square)
    if piece and piece.piece_type == chess.KING:
        target = board.piece_at(mv.to_square)
        if target and target.color == piece.color and target.piece_type == chess.ROOK:
            rank = chess.square_rank(mv.from_square)
            file = 6 if chess.square_file(mv.to_square) > chess.square_file(mv.from_square) else 2
            mv = chess.Move(mv.from_square, chess.square(file, rank))
    return mv if mv in board.legal_moves else None


def convert(obj: dict, white_pov: bool, min_depth: int = 20, tau: float = 0.04):
    """One Lichess record -> (board_parts, policy[(index, p)], wdl, cp) or None."""
    from engine import fastboard as fb
    from engine.teacher import Line, policy_from_lines
    evals = obj.get("evals") or []
    if not evals:
        return None
    deepest = max(evals, key=lambda e: e.get("depth", 0))
    if deepest.get("depth", 0) < min_depth or not deepest.get("pvs"):
        return None
    try:
        board = chess.Board(obj["fen"] + " 0 1")
    except (ValueError, KeyError):
        return None
    if board.is_game_over():
        return None
    sign = 1 if (not white_pov or board.turn == chess.WHITE) else -1
    mat = _material(board)

    def score(pv):
        if "mate" in pv and pv["mate"] is not None:
            m = int(pv["mate"]) * sign
            return (30000 - abs(m)) * (1 if m > 0 else -1), m
        if "cp" in pv and pv["cp"] is not None:
            return int(pv["cp"]) * sign, None
        return None, None

    cands = [e for e in evals if e.get("depth", 0) >= deepest["depth"] - 6 and e.get("pvs")]
    pol_eval = max(cands, key=lambda e: (len(e["pvs"]), e.get("depth", 0)))
    lines = []
    seen = set()
    for pv in pol_eval["pvs"]:
        cp, mate = score(pv)
        mv = _first_move(board, pv.get("line", ""))
        if cp is None or mv is None or mv in seen:
            continue
        seen.add(mv)
        wdl = (1000, 0, 0) if (mate is not None and mate > 0) else (0, 0, 1000) if mate is not None else wdl_from_cp(cp, mat)
        lines.append(Line(move=mv, cp=cp, mate=mate, wdl=wdl, depth=pol_eval.get("depth", 0)))
    if not lines:
        return None
    vcp, vmate = score(deepest["pvs"][0])
    if vcp is None:
        return None
    vwdl = (1000, 0, 0) if (vmate is not None and vmate > 0) else (0, 0, 1000) if vmate is not None else wdl_from_cp(vcp, mat)
    mirrored = board.turn == chess.BLACK
    policy = [(fb.move_index(mv, mirrored), p) for mv, p in policy_from_lines(lines, tau)]
    return fb.pack_board(board), policy, vwdl, vcp


def detect_white_pov(lines) -> bool:
    """Are the evaluations from White's point of view or the side to move's?
    Decided from positions with Black to move and a clear material balance:
    a White-POV database gives cp the sign of White's material lead."""
    agree = total = 0
    for ln in lines:
        try:
            obj = json.loads(ln)
            b = chess.Board(obj["fen"] + " 0 1")
        except Exception:
            continue
        if b.turn != chess.BLACK:
            continue
        diff = sum((_VAL[p.piece_type] if p.color == chess.WHITE else -_VAL[p.piece_type]) for p in b.piece_map().values())
        if abs(diff) < 3:
            continue
        ev = max(obj.get("evals") or [{}], key=lambda e: e.get("depth", 0))
        pvs = ev.get("pvs") or []
        if not pvs or pvs[0].get("cp") is None or abs(pvs[0]["cp"]) > 1500:
            continue
        total += 1
        agree += int((pvs[0]["cp"] > 0) == (diff > 0))
    if total < 50:
        return True
    return agree / total >= 0.5


def _worker(wid, q, white_pov, out_dir, tag, slots, counter, min_depth):
    from engine.datagen import lower_priority
    from engine.shards import ShardWriter
    lower_priority()
    w = ShardWriter(out_dir, f"lc_{tag}_w{wid:02d}", 10000, slots)
    try:
        while True:
            batch = q.get()
            if batch is None:
                break
            n = 0
            for ln in batch:
                try:
                    r = convert(json.loads(ln), white_pov, min_depth)
                except Exception:
                    r = None
                if r is not None:
                    parts, policy, wdl, cp = r
                    try:
                        w.add(parts, policy, wdl, cp=cp, ply=0)
                        n += 1
                    except ValueError:
                        pass
            with counter.get_lock():
                counter.value += n
    finally:
        w.flush()


def run_import(target: int, src: str = URL, out_dir: str = None, workers: int = None, min_depth: int = 20,
               hours: float = None) -> int:
    import config
    from engine.shards import count_positions
    out_dir = out_dir or os.path.join(config.DATA_DIR, "lichess")
    os.makedirs(out_dir, exist_ok=True)
    state_path = os.path.join(out_dir, "progress.json")
    state = {"lines_done": 0}
    if os.path.exists(state_path):
        try:
            state.update(json.load(open(state_path)))
        except Exception:
            pass
    have = count_positions(out_dir)
    if have >= target:
        print(f"[lichess] {have:,} positions already imported (target {target:,})")
        return have
    workers = workers or max(1, min(6, (os.cpu_count() or 4) - 2))
    print(f"[lichess] {have:,} positions on disk, target {target:,}; reading {src}")
    print(f"[lichess] skipping the first {state['lines_done']:,} records (already imported)" if state["lines_done"] else "", end="")
    stream = open_stream(src)
    skip = state["lines_done"]
    t0 = time.time()
    for _ in range(skip):
        if not stream.readline():
            break
    head = [stream.readline() for _ in range(20000)]
    white_pov = state.get("white_pov")
    if white_pov is None:
        white_pov = detect_white_pov(head)
        state["white_pov"] = white_pov
    print(f"\n[lichess] evaluations are from {'White' if white_pov else 'the side to move'}'s point of view")
    tag = time.strftime("%Y%m%d_%H%M%S")
    ctx = mp.get_context("spawn")
    q = ctx.Queue(maxsize=48)
    counter = ctx.Value("q", 0)
    procs = [ctx.Process(target=_worker, args=(i, q, white_pov, out_dir, tag, config.POLICY_SLOTS, counter, min_depth))
             for i in range(workers)]
    for p in procs:
        p.start()
    lines_sent = skip
    last = time.time()
    batch = [ln for ln in head if ln]
    lines_sent += len(batch)
    q.put(batch)
    batch = []
    try:
        for ln in stream:
            batch.append(ln)
            if len(batch) >= 2000:
                q.put(batch)
                lines_sent += len(batch)
                batch = []
                now = time.time()
                if now - last > 30:
                    last = now
                    done = have + counter.value
                    rate = counter.value / max(now - t0, 1e-9)
                    print(f"[lichess] {done:>12,} positions  ({rate * 3600:,.0f}/hour, {lines_sent:,} records read)", flush=True)
                    state["lines_done"] = max(skip, lines_sent - 48 * 2000 * 2)
                    json.dump(state, open(state_path, "w"))
                if have + counter.value >= target or (hours and now - t0 > hours * 3600):
                    break
        if batch:
            q.put(batch)
            lines_sent += len(batch)
    except KeyboardInterrupt:
        print("\n[lichess] stopping (saving what was converted)...")
    except Exception as e:
        print(f"\n[lichess] the download stopped ({e}); re-run to continue")
    for _ in procs:
        q.put(None)
    for p in procs:
        p.join(timeout=600)
    state["lines_done"] = lines_sent
    json.dump(state, open(state_path, "w"))
    total = count_positions(out_dir)
    print(f"[lichess] done: {total:,} positions in {out_dir} ({(time.time() - t0) / 60:.1f} min)")
    return total
