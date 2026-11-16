"""
tests/test_fast_paths.py -- the optimized code paths must agree EXACTLY with
the readable reference implementations, and the Stockfish boundary must hold.

    python tests/test_fast_paths.py
"""
import ast
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import chess
import numpy as np

import config
from engine import board_encoding as be
from engine import fastboard as fb

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FAILS = []


def check(name, cond, detail=""):
    print(f"[{'PASS' if cond else 'FAIL'}] {name}" + (f" -- {detail}" if detail else ""))
    if not cond:
        FAILS.append(name)


def random_positions(n_games=60, seed=0):
    """Positions from random games plus hand-picked edge cases (castling,
    en passant, promotions, underpromotions, both colours to move)."""
    rng = np.random.default_rng(seed)
    out = []
    for _ in range(n_games):
        b = chess.Board()
        for _ in range(int(rng.integers(10, 160))):
            moves = list(b.legal_moves)
            if not moves or b.is_game_over():
                break
            # bias towards pawn pushes so promotions actually happen
            pawn = [m for m in moves if b.piece_type_at(m.from_square) == chess.PAWN]
            pool = pawn if pawn and rng.random() < 0.4 else moves
            b.push(pool[int(rng.integers(len(pool)))])
            out.append(b.copy())
    fens = [
        "r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1",
        "r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R b Kq - 3 10",
        "rnbqkbnr/ppp1p1pp/8/3pPp2/8/8/PPPP1PPP/RNBQKBNR w KQkq f6 0 3",
        "rnbqkbnr/pppp1ppp/8/8/3Pp3/8/PPP1PPPP/RNBQKBNR b KQkq d3 0 3",
        "8/1P6/8/8/8/8/6p1/k1K5 w - - 0 1",
        "8/1P6/8/8/8/8/6p1/k1K5 b - - 0 1",
        "1n2k3/P7/8/8/8/8/7p/4K1N1 w - - 0 1",
        "1n2k3/P7/8/8/8/8/7p/4K1N1 b - - 0 1",
        "4k3/8/8/8/8/8/8/4K3 w - - 99 80",
    ]
    out += [chess.Board(f) for f in fens]
    return out


def main():
    print("=" * 70)
    print("FAST PATHS + STOCKFISH BOUNDARY")
    print("=" * 70)

    # 1. opening suite is legal
    from engine.openings import OPENING_LINES, all_openings
    ok, bad = True, ""
    try:
        ops = all_openings()
    except Exception as e:
        ok, bad, ops = False, str(e), []
    check("1. every opening line in engine/openings.py is legal", ok and len(ops) == len(OPENING_LINES),
          bad or f"{len(ops)} lines")

    positions = random_positions()

    # 2. planes identical to the reference encoder
    mism = 0
    for b in positions:
        ref = be.encode_board(be.canonical_board(b)[0])
        fast = fb.board_planes(b)
        if not np.array_equal(ref, fast):
            mism += 1
    check("2. fastboard.board_planes == encode_board(canonical_board(b))", mism == 0,
          f"{len(positions)} positions, {mism} mismatches")

    # 3. move indices identical
    mism = 0
    for b in positions:
        moves, idx = fb.legal_moves_with_indices(b)
        mirrored = b.turn == chess.BLACK
        for m, i in zip(moves, idx):
            if i != be.move_to_index(be.canonicalize_move(m, mirrored)):
                mism += 1
    check("3. fastboard move indices == move_to_index(canonicalize_move(m))", mism == 0,
          f"{sum(len(list(b.legal_moves)) for b in positions)} moves, {mism} mismatches")

    # 4. packed round trip
    parts = [fb.pack_board(b) for b in positions]
    bb = np.array([p[0] for p in parts], dtype=np.uint64)
    castle = np.array([p[1] for p in parts], dtype=np.uint8)
    ep = np.array([p[2] for p in parts], dtype=np.uint8)
    hm = np.array([p[3] for p in parts], dtype=np.uint8)
    dec = fb.decode_packed(bb, castle, ep, hm)
    ref = np.stack([fb.board_planes(b) for b in positions])
    check("4. decode_packed(pack_board(b)) == board_planes(b) (vectorized)", np.array_equal(dec, ref))

    # 5. unpack to board round trip (canonical piece placement)
    mism = 0
    for b, p in zip(positions[:300], parts[:300]):
        canon = be.canonical_board(b)[0]
        rb = fb.unpack_to_board(p[0], p[1], p[2], p[3])
        if rb.board_fen() != canon.board_fen() or rb.castling_rights != canon.clean_castling_rights():
            mism += 1
    check("5. unpack_to_board reproduces the canonical board", mism == 0, f"{mism} mismatches")

    # 6. shard writer / dataset round trip
    from engine.shards import ShardDataset, ShardWriter, list_shards
    with tempfile.TemporaryDirectory() as d:
        w = ShardWriter(d, "t", shard_size=50, slots=8)
        rng = np.random.default_rng(1)
        expected = []
        for b in positions[:120]:
            moves, idx = fb.legal_moves_with_indices(b)
            if not moves:
                continue
            k = min(len(idx), 5)
            pr = rng.dirichlet([1.0] * k)
            pol = list(zip(idx[:k], pr))
            wdl = tuple(rng.dirichlet([1, 1, 1]))
            w.add(fb.pack_board(b), pol, wdl, cp=12, ply=b.ply())
            expected.append((b, pol, wdl))
        w.flush()
        ds = ShardDataset(slots=8)
        ds.add_shards(list_shards(d))
        planes, pidx, pprob, wdl = ds.batch(np.arange(ds.size))
        ok_planes = np.array_equal(planes, np.stack([fb.board_planes(b) for b, _, _ in expected]))
        ok_prob = np.allclose(pprob.sum(1), 1.0, atol=1e-4) and np.allclose(wdl.sum(1), 1.0, atol=1e-3)
        top_ok = all(int(pidx[i, 0]) == max(pol, key=lambda t: t[1])[0] for i, (_, pol, _) in enumerate(expected))
        check("6. shard round trip: planes exact, policy/wdl rows sum to 1, top move preserved",
              ok_planes and ok_prob and top_ok and ds.size == len(expected), f"{ds.size} positions")

    # 7. Stockfish teacher (skipped if no Stockfish binary is installed)
    try:
        from engine.teacher import Teacher, find_stockfish, policy_from_lines
        path = find_stockfish()
    except FileNotFoundError:
        path = None
    if path:
        with Teacher(path, threads=1, hash_mb=16) as t:
            b = chess.Board("r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4")
            lines = t.analyse(b, nodes=20000, multipv=4)
            pol = policy_from_lines(lines, 0.04)
            check("7a. teacher finds Scholar's mate (Qxf7#) as best move",
                  lines and lines[0].move == chess.Move.from_uci("h5f7") and lines[0].mate == 1,
                  f"best={lines[0].move if lines else None} mate={lines[0].mate if lines else None}")
            check("7b. teacher WDL is per-mille and the soft policy sums to 1",
                  all(sum(ln.wdl) == 1000 for ln in lines) and abs(sum(p for _, p in pol) - 1) < 1e-9,
                  f"{len(lines)} lines, wdl={lines[0].wdl}")
    else:
        print("[SKIP] 7. no Stockfish binary found")

    # 9. a<->h mirror augmentation == python-chess's own horizontal flip
    bad = 0
    count = 0
    for b in positions:
        if b.castling_rights or b.is_game_over():
            continue
        m = b.transform(chess.flip_horizontal)
        count += 1
        if not np.array_equal(fb.mirror_files_planes(fb.board_planes(b)[None])[0], fb.board_planes(m)):
            bad += 1
            continue
        _m1, i1 = fb.legal_moves_with_indices(b)
        _m2, i2 = fb.legal_moves_with_indices(m)
        if sorted(fb.MIRROR_LUT[np.array(i1, dtype=np.int64)].tolist()) != sorted(i2):
            bad += 1
    lut = fb.MIRROR_LUT
    check("9. mirror augmentation matches chess.flip_horizontal (planes + move indices), LUT is an involution",
          bad == 0 and count > 0 and bool(np.all(lut[lut] == np.arange(len(lut)))),
          f"{count} castling-free positions, {bad} mismatches")

    # 8. self-play modules never touch the Stockfish teacher
    banned = {"engine.teacher", "engine.datagen", "chess.engine", "stockfish"}
    offenders = []
    for rel in ("engine/self_play.py", "engine/batched_selfplay.py", "engine/rl_loop.py",
                "engine/rl_fast.py", "engine/mcts.py", "engine/search.py"):
        path = os.path.join(PROJECT_ROOT, rel)
        if not os.path.exists(path):
            continue
        tree = ast.parse(open(path, encoding="utf-8").read())
        for node in ast.walk(tree):
            names = []
            if isinstance(node, ast.Import):
                names = [a.name for a in node.names]
            elif isinstance(node, ast.ImportFrom):
                names = [node.module or ""] + [f"{node.module}.{a.name}" for a in node.names]
            for n in names:
                if any(n == bnd or n.startswith(bnd + ".") or n.endswith("teacher") for bnd in banned):
                    offenders.append(f"{rel}: {n}")
    check("8. no self-play / search module imports Stockfish or the teacher", not offenders, "; ".join(offenders))

    print("=" * 70)
    print(f"{'ALL PASSED' if not FAILS else str(len(FAILS)) + ' FAILED'}")
    return 0 if not FAILS else 1


if __name__ == "__main__":
    sys.exit(main())
