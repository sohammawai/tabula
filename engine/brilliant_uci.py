"""
engine/brilliant_uci.py -- Mr. Brilliant as a UCI engine (lc0 + the sacrifice hunt of
engine/brilliant.py), so he can be rated like any other engine:

    python tabula.py lc0 rate --brilliant

Every move that meets the Brilliant rule is appended to the log file (JSON lines) so the
rating run can report how many brilliancies he found per game.

usage: python engine/brilliant_uci.py [--weights W] [--backend onnx-dml] [--threads 2] [--log FILE]
"""
import argparse
import asyncio
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import chess          # noqa: E402
import chess.engine   # noqa: E402

from engine import brilliant as B          # noqa: E402
from engine.match import LC0_DIR           # noqa: E402


def out(line):
    sys.stdout.write(line + "\n")
    sys.stdout.flush()


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--weights", default=os.path.join(LC0_DIR, "tabula_lc0_fp16.pb.gz"))
    ap.add_argument("--backend", default="onnx-dml" if os.name == "nt" else "onnx-cpu")
    ap.add_argument("--threads", type=int, default=2)
    ap.add_argument("--log", default=None)
    a = ap.parse_args()
    exe = os.path.join(LC0_DIR, "lc0.exe" if os.name == "nt" else "lc0")
    _, eng = await chess.engine.popen_uci([exe, f"--weights={a.weights}", f"--backend={a.backend}",
                                           f"--threads={a.threads}"], cwd=LC0_DIR)
    await B.configure(eng)
    loop = asyncio.get_running_loop()
    board = chess.Board()
    game_id = 0
    while True:
        line = await loop.run_in_executor(None, sys.stdin.readline)
        if not line:
            break
        parts = line.strip().split()
        if not parts:
            continue
        cmd = parts[0]
        if cmd == "uci":
            out("id name Mr-Brilliant (lc0 + Tabula network)")
            out("id author Tabula")
            out("uciok")
        elif cmd == "isready":
            out("readyok")
        elif cmd == "ucinewgame":
            game_id += 1
        elif cmd == "position":
            try:
                if parts[1] == "startpos":
                    board = chess.Board()
                    rest = parts[2:]
                else:
                    k = parts.index("moves") if "moves" in parts else len(parts)
                    board = chess.Board(" ".join(parts[2:k]))
                    rest = parts[k:]
                if rest and rest[0] == "moves":
                    for u in rest[1:]:
                        board.push_uci(u)
            except (ValueError, IndexError):
                board = chess.Board()
        elif cmd == "go":
            kv = {parts[i]: parts[i + 1] for i in range(1, len(parts) - 1) if parts[i] in
                  ("wtime", "btime", "winc", "binc", "movetime", "nodes")}
            mine = "wtime" if board.turn == chess.WHITE else "btime"
            inc = "winc" if board.turn == chess.WHITE else "binc"
            if "nodes" in kv:
                main_l, verify_l = B.budget(nodes=int(kv["nodes"]))
            elif "movetime" in kv:
                main_l, verify_l = B.budget(movetime=int(kv["movetime"]) / 1000.0)
            else:
                main_l, verify_l = B.budget(time_left=int(kv.get(mine, 60000)) / 1000.0,
                                            inc=int(kv.get(inc, 0)) / 1000.0)
            t0 = time.monotonic()
            strings = []
            an = await eng.analysis(board, main_l, multipv=5, game=f"g{game_id}")
            async for info in an:
                if info.get("string"):
                    strings.append(info["string"])
            lines = [l for l in an.multipv if l.get("pv")]
            if not lines:
                best = await an.wait()
                out(f"bestmove {best.move.uci() if best and best.move else next(iter(board.legal_moves)).uci()}")
                continue
            res = await B.pick(eng, board, lines, strings, verify_l, game=f"g{game_id}")
            sc = lines[0].get("score")
            cp = sc.pov(board.turn).score(mate_score=100000) if sc is not None else 0
            out(f"info depth {lines[0].get('depth', 1)} score cp {cp} time {int((time.monotonic() - t0) * 1000)}")
            if res["brilliant"] and a.log:
                with open(a.log, "a", encoding="utf-8") as f:
                    f.write(json.dumps({"game": game_id, "fen": board.fen(), **res["brilliant"],
                                        "checked": res["checked"]}) + "\n")
            if res.get("creative") and a.log:
                with open(a.log, "a", encoding="utf-8") as f:
                    f.write(json.dumps({"game": game_id, "fen": board.fen(), "kind": "creative", **res["creative"]}) + "\n")
            if res["brilliant"]:
                out(f"info string brilliant {res['brilliant']['san']} (sacrifice {res['brilliant']['sacrifice']})")
            out(f"bestmove {res['move'].uci()}")
        elif cmd == "quit":
            break
    await eng.quit()


if __name__ == "__main__":
    asyncio.run(main())
