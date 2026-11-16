"""
tests/test_search.py -- the play-strength search (engine/search.py).

    python tests/test_search.py
"""
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import chess
import numpy as np
import torch

import config
from engine import model as M
from engine.inference import TorchEvaluator
from engine.search import Search, q_to_cp

FAILS = []


def check(name, cond, detail=""):
    print(f"[{'PASS' if cond else 'FAIL'}] {name}" + (f" -- {detail}" if detail else ""))
    if not cond:
        FAILS.append(name)


class UniformEvaluator:
    """No chess knowledge at all: uniform policy, value 0. Anything the
    search finds with this evaluator comes from the search itself (terminal
    detection + solver + sign conventions)."""
    has_wdl = False
    name = "uniform"

    def __call__(self, x):
        b = x.shape[0]
        return (np.zeros((b, config.ACTION_SPACE_SIZE), np.float32), np.zeros(b, np.float32), None)


class MaterialEvaluator(UniformEvaluator):
    """Uniform policy + a crude material value (side to move), for tests
    that need SOME sense of who is winning."""
    def __call__(self, x):
        b = x.shape[0]
        w = np.array([1, 3, 3, 5, 9, 0], np.float32)
        own = (x[:, 0:6].sum(axis=(2, 3)) * w).sum(1)
        opp = (x[:, 6:12].sum(axis=(2, 3)) * w).sum(1)
        return (np.zeros((b, config.ACTION_SPACE_SIZE), np.float32), np.tanh((own - opp) / 8.0), None)


def main():
    print("=" * 70)
    print("PLAY-STRENGTH SEARCH")
    print("=" * 70)

    # 1. mate in one, both colours, with zero knowledge
    for fen, mate in [("6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1", "d1d8"),
                      ("3r2k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1", "d8d1")]:
        s = Search(UniformEvaluator(), batch_size=8)
        r = s.search(chess.Board(fen), nodes=400)
        check(f"1. finds back-rank mate in one ({'white' if 'w ' in fen else 'black'}) with a knowledge-free net",
              r.best_move.uci() == mate and r.mate_in == 1, f"move={r.best_move} mate_in={r.mate_in} nodes={r.nodes}")

    # 2. mate in two / three, cross-checked against Stockfish when available
    puzzles = [
        "kbK5/pp6/1P6/8/8/8/8/R7 w - - 0 1",                                    # 1.Ra6! bxa6 2.b7#
        "r2qkb1r/pp2nppp/3p4/2pNN1B1/2BnP3/3P4/PPP2PPP/R2bK2R w KQkq - 1 0",   # Legal: needs a sacrifice
        "6k1/5ppp/8/8/8/8/1q3PPP/2R3K1 b - - 0 1",
    ]
    try:
        from engine.teacher import Teacher
        teacher = Teacher(threads=1, hash_mb=16)
    except Exception:
        teacher = None
    for fen in puzzles:
        b = chess.Board(fen)
        sf_mate = None
        if teacher is not None:
            ln = teacher.analyse(b, nodes=200000, multipv=1)
            sf_mate = ln[0].mate if ln else None
        s = Search(UniformEvaluator(), batch_size=16)
        r = s.search(b, nodes=20000)
        if sf_mate is not None and 0 < sf_mate <= 3:
            ok = r.mate_in is not None and r.mate_in > 0 and b.copy().is_legal(r.best_move)
            # verify the chosen first move really keeps a forced mate per Stockfish
            b2 = b.copy(); b2.push(r.best_move)
            if not b2.is_checkmate():
                after = teacher.analyse(b2, nodes=200000, multipv=1)
                ok = ok and bool(after) and after[0].mate is not None and after[0].mate < 0
            check(f"2. solver proves Stockfish's mate-in-{sf_mate} and plays a mating move",
                  ok, f"{fen.split()[0][:22]}... ours mate_in={r.mate_in} move={r.best_move}")
        elif sf_mate is None and teacher is not None:
            check("2. (puzzle sanity) Stockfish sees no short mate here -- skipped", True, fen)
    if teacher is not None:
        teacher.close()

    # 3. repetition is a draw inside the tree
    b = chess.Board()
    for mv in ["g1f3", "g8f6", "f3g1", "f6g8", "g1f3", "g8f6"]:
        b.push_uci(mv)
    s = Search(MaterialEvaluator(), batch_size=4)
    s.search(b, nodes=300)
    root = s.root
    i = root.moves.index(chess.Move.from_uci("f3g1"))
    child = root.children[i]
    check("3. a move that repeats the game history is scored as a draw in the tree",
          child is not None and child.terminal and child.tval == 0.0,
          f"terminal={getattr(child, 'terminal', None)}")

    # 4. stalemate is a draw, not a win
    b = chess.Board("7k/5Q2/6K1/8/8/8/8/8 w - - 0 1")   # Qf7 would stalemate? (Kh8 has g8? no: Qf7 covers g8,g7) -> Qg7# exists too
    s = Search(UniformEvaluator(), batch_size=8)
    r = s.search(b, nodes=500)
    check("4. prefers mate (Qg7#) over the stalemating Qf7? -- solver picks a mate",
          r.mate_in == 1 and b.copy().is_legal(r.best_move), f"move={r.best_move} mate_in={r.mate_in}")
    bs = b.copy(); bs.push_uci("f7g7")
    check("4b. (sanity) Qg7 is checkmate", bs.is_checkmate())

    # 5. tree reuse keeps statistics
    net = M.build_network("se6x64")
    ev = TorchEvaluator(net, threads=2)
    s = Search(ev, batch_size=16)
    b = chess.Board()
    r1 = s.search(b, nodes=600)
    b.push(r1.best_move)
    # opponent replies with its most-visited move under our tree
    child = s.root.children[s.root.moves.index(r1.best_move)]
    reply = child.moves[int(np.argmax(child.N))]
    b.push(reply)
    before = child.children[child.moves.index(reply)].n
    r2 = s.search(b, nodes=200)
    check("5. tree reuse: the new root starts with the visits it already had",
          before > 1 and r2.tree_nodes >= before + 150, f"carried {before} visits, now {r2.tree_nodes}")

    # 6. every result move is legal through a random game
    rng = np.random.default_rng(3)
    b = chess.Board()
    s = Search(ev, batch_size=8)
    illegal = 0
    for _ in range(40):
        if b.is_game_over(claim_draw=True):
            break
        r = s.search(b, nodes=int(rng.integers(20, 120)))
        if r.best_move not in b.legal_moves:
            illegal += 1
            break
        b.push(r.best_move)
    check("6. 40 consecutive searched moves are all legal", illegal == 0, f"final {b.fen()}")

    # 6b. tactical safety net, on the position from a real rated game where
    # Tabula (+3) played Nc4?? and Stockfish answered Qg6+ with mate in three
    from engine.search import allows_forced_mate
    b = chess.Board("2r1qr1k/1n4p1/5p1p/1P2N3/3BPn2/1P3N1P/2BQ1P2/4R1K1 w - - 0 30")
    flagged = {b.san(m) for m in b.legal_moves if allows_forced_mate(b, m)}
    check("6b. safety net flags Nc4 (allows mate in 3 by checks) and passes Qxf4 (Stockfish's best)",
          "Nc4" in flagged and "Qxf4" not in flagged, f"flagged: {sorted(flagged)}")
    s = Search(MaterialEvaluator(), batch_size=8)
    r = s.search(b, nodes=200)
    check("6c. the search never plays a flagged move when a safe one exists",
          b.san(r.best_move) not in flagged, f"played {b.san(r.best_move)}")

    # 6d. smothered mate (Philidor's legacy, mate in 4 by checks): a bullet
    # game was lost to Nf7+ Kg8 Nh6+ Kh8 Qg8+ Rxg8 Nf7#. Black to move must
    # take the queen; a passive queen move allows the pattern.
    b = chess.Board("5r1k/6pp/8/1q4N1/2Q5/8/6PP/6K1 b - - 0 1")
    check("6d. safety net sees the smothered mate (allows after Qa5, not after Qxc4)",
          allows_forced_mate(b, chess.Move.from_uci("b5a5")) and not allows_forced_mate(b, chess.Move.from_uci("b5c4")))

    # 7. cp mapping is monotone and symmetric
    check("7. q_to_cp is odd and monotone",
          q_to_cp(0.5) == -q_to_cp(-0.5) and q_to_cp(0.1) < q_to_cp(0.5) < q_to_cp(0.9))

    # 8. speed report (informational)
    for backend in ("torch", "onnx"):
        try:
            if backend == "onnx":
                import tempfile
                from engine.export import export_onnx
                from engine.inference import OnnxEvaluator
                d = tempfile.mkdtemp()
                ev2 = OnnxEvaluator(export_onnx(net, os.path.join(d, "n.onnx")), threads=2)
            else:
                ev2 = ev
        except Exception as e:
            print(f"[INFO] {backend}: unavailable ({e})")
            continue
        for bsz in (8, 16, 32):
            s = Search(ev2, batch_size=bsz)
            b = chess.Board("r1bq1rk1/pp2bppp/2n1pn2/3p4/2PP4/2N1PN2/PP3PPP/R2QKB1R w KQ - 0 8")
            t = time.perf_counter()
            r = s.search(b, nodes=1500, reuse_tree=False)
            dt = time.perf_counter() - t
            print(f"[INFO] {backend:5s} batch {bsz:>2}: {r.nodes/dt:7.0f} nodes/s "
                  f"(nn {s.nn_time/dt*100:4.1f}% of time, depth {r.depth}, seldepth {r.seldepth})")

    print("=" * 70)
    print(f"{'ALL PASSED' if not FAILS else str(len(FAILS)) + ' FAILED'}")
    return 0 if not FAILS else 1


if __name__ == "__main__":
    sys.exit(main())
