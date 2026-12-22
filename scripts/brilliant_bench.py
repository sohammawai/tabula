"""Step 1 of the Brilliant benchmark: Stockfish over every position of the benchmark games.

The benchmark (www.chessigma.com/benchmarks/brilliant, "Download the dataset") is 100 real chess.com games,
each with the ply that chess.com's Game Review marked Brilliant. This script analyses every position of every
game with two engine lines (the best and the next best, with their principal variations) and saves the
results, so that scripts/brilliant_bench.js can try Tabula's Brilliant rules against chess.com's labels as
often as it likes without searching again.

    python scripts/brilliant_bench.py data/brilliant.json [--nodes 300000] [--out data/bench/evals.json]
                                       [--jobs 2] [--budget 480]

It saves after every game and skips games already done, so it can be run again until it is complete
(--budget: seconds to work before stopping).
"""
from __future__ import annotations

import argparse
import io
import json
import os
import sys
import time
from concurrent.futures import ProcessPoolExecutor, as_completed

import chess
import chess.engine
import chess.pgn

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)


def load_games(path):
    """The benchmark file: a list of games (or {"games": [...]}) with a PGN and the brilliant ply."""
    with open(path, encoding="utf-8") as f:
        raw = json.load(f)
    if isinstance(raw, dict):
        raw = raw.get("games") or raw.get("data") or list(raw.values())[0]
    out = []
    for i, g in enumerate(raw):
        pgn = g.get("pgn") or g.get("PGN") or g.get("movetext") or ""
        ply = None
        for k in ("ply", "brilliantPly", "brilliant_ply", "brilliant", "plyIndex", "brilliantIndex"):
            if k in g and isinstance(g[k], (int, float)):
                ply = int(g[k])
                break
        game = chess.pgn.read_game(io.StringIO(pgn))
        if game is None:
            continue
        hd = game.headers
        moves = [m.uci() for m in game.mainline_moves()]
        def num(v):
            try:
                return int(v)
            except (TypeError, ValueError):
                return None
        out.append({"i": i, "id": g.get("id") or g.get("url") or hd.get("Link") or str(i), "fen": hd.get("FEN") or chess.STARTING_FEN,
                    "moves": moves, "ply": ply, "white": num(g.get("whiteElo") or hd.get("WhiteElo")),
                    "black": num(g.get("blackElo") or hd.get("BlackElo")), "raw": {k: v for k, v in g.items() if k != "pgn"}})
    return out


def engine_path():
    from engine.teacher import find_stockfish
    return find_stockfish()


def analyse_game(game, nodes):
    eng = chess.engine.SimpleEngine.popen_uci(engine_path())
    try:
        eng.configure({"Threads": 1, "Hash": 64})
        b = chess.Board(game["fen"])
        rows = []
        for k in range(len(game["moves"]) + 1):
            if b.is_game_over():
                res = b.result(claim_draw=False)
                rows.append({"over": True, "mated": b.is_checkmate(), "result": res})
            else:
                infos = eng.analyse(b, chess.engine.Limit(nodes=nodes), multipv=2)
                lines = []
                for info in infos:
                    sc = info.get("score")
                    if sc is None or not info.get("pv"):
                        continue
                    pov = sc.pov(b.turn)
                    lines.append({"cp": pov.score(mate_score=100000), "pv": [m.uci() for m in info["pv"][:10]]})
                rows.append({"lines": lines})
            if k < len(game["moves"]):
                b.push(chess.Move.from_uci(game["moves"][k]))
        return game["i"], rows
    finally:
        eng.quit()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("data")
    ap.add_argument("--nodes", type=int, default=300000)
    ap.add_argument("--out", default=os.path.join(HERE, "data", "bench", "evals.json"))
    ap.add_argument("--jobs", type=int, default=2)
    ap.add_argument("--budget", type=float, default=480)
    a = ap.parse_args()
    games = load_games(a.data)
    os.makedirs(os.path.dirname(a.out), exist_ok=True)
    with open(os.path.join(os.path.dirname(a.out), "games.json"), "w", encoding="utf-8") as f:
        json.dump([{k: g[k] for k in ("i", "id", "fen", "moves", "ply", "white", "black")} for g in games], f)
    done = {}
    if os.path.exists(a.out):
        with open(a.out, encoding="utf-8") as f:
            done = json.load(f)
    if done.get("nodes") not in (None, a.nodes):
        print("the saved evaluations used another node count; use another --out")
        return
    done["nodes"] = a.nodes
    done.setdefault("games", {})
    todo = [g for g in games if str(g["i"]) not in done["games"]]
    print(f"{len(games)} games, {len(todo)} to analyse, {a.nodes} nodes a position")
    t0 = time.time()
    with ProcessPoolExecutor(max_workers=a.jobs) as ex:
        futs = {}
        it = iter(todo)
        for _ in range(a.jobs):
            g = next(it, None)
            if g:
                futs[ex.submit(analyse_game, g, a.nodes)] = g
        while futs:
            for fut in as_completed(list(futs)):
                g = futs.pop(fut)
                i, rows = fut.result()
                done["games"][str(i)] = rows
                tmp = a.out + ".tmp"
                with open(tmp, "w", encoding="utf-8") as f:
                    json.dump(done, f)
                os.replace(tmp, a.out)
                print(f"  game {i}: {len(rows)} positions ({len(done['games'])}/{len(games)}, {time.time() - t0:.0f}s)", flush=True)
                if time.time() - t0 < a.budget:
                    nxt = next(it, None)
                    if nxt:
                        futs[ex.submit(analyse_game, nxt, a.nodes)] = nxt
                break
    left = len(games) - len(done["games"])
    print("done" if not left else f"{left} games left: run again to continue")


if __name__ == "__main__":
    main()
