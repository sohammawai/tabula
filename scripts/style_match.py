"""
Tune and check the style bots (engine/styles.py): each plays matches against plain Stockfish at the
same time per move, and the report says how strong it stays and how much its style shows.

  python scripts/style_match.py --styles attacker,grinder --games 20 --movetime 0.2

Per style it prints:
  score      its result against plain Stockfish (50% = no strength lost)
  styled     share of its moves that were not Stockfish's first choice
  cost       average expected score (%) given up per styled move, by Stockfish's own judgement
  and a fingerprint: checks, captures, queen trades, sacrifices, game length, draws
Both sides use the same engine binary, threads and hash, and the same main search; the style bot then
thinks half as long again for its comparison (as in the app). Colours alternate; openings vary.
"""
import argparse
import asyncio
import os
import random
import sys
import time

import chess
import chess.engine

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from engine import styles as STY                         # noqa: E402
from engine.brilliant import sacrifice_amount             # noqa: E402

OPENINGS = ["e2e4 e7e5", "d2d4 d7d5", "e2e4 c7c5", "d2d4 g8f6 c2c4 e7e6", "c2c4 e7e5", "e2e4 e7e6", "e2e4 c7c6",
            "g1f3 d7d5", "d2d4 g8f6 c2c4 g7g6", "e2e4 e7e5 g1f3 b8c6", "d2d4 d7d5 c2c4 c7c6", "e2e4 d7d6"]


def find_sf():
    from engine.teacher import find_stockfish
    return os.environ.get("SF") or find_stockfish()


async def play(style, bot_white, opening, movetime, threads, hash_mb, path):
    _, bot = await chess.engine.popen_uci(path)
    _, ref = await chess.engine.popen_uci(path)
    for e in (bot, ref):
        await e.configure({k: v for k, v in {"Threads": threads, "Hash": hash_mb, "UCI_ShowWDL": True}.items() if k in e.options})
    board = chess.Board()
    if style != "gambiteer":                      # (Corsair chooses his own openings)
        for u in opening.split():
            board.push_uci(u)
    st = {"moves": 0, "styled": 0, "cost": 0.0, "checks": 0, "caps": 0, "qtrades": 0, "sacs": 0, "traps": 0, "gambit": 0}
    limit = chess.engine.Limit(time=movetime)
    try:
        while not board.is_game_over(claim_draw=True) and board.ply() < 300:
            bots_turn = (board.turn == chess.WHITE) == bot_white
            if bots_turn:
                main = await bot.analyse(board, limit, game="bot")          # full strength, one line
                if style == "none":                                         # (the control: plain Stockfish, same harness)
                    await bot.analyse(board, chess.engine.Limit(time=0.5 * movetime), game="bot")
                    res = {"move": main["pv"][0], "best": main["pv"][0], "why": None}
                else:
                    res = await STY.finish(bot, board, main, style, 0.5 * movetime, game="bot")
                mv = res["move"]
                st["moves"] += 1
                why = res.get("why") or {}
                if mv != res["best"]:
                    st["styled"] += 1
                    st["cost"] += float(why.get("cost", 0) or 0)
                    if why.get("kind") == "gambit":
                        st["gambit"] += 1
                    st["traps"] += int(why.get("traps", 0) or 0)
                after = board.copy(stack=False); after.push(mv)
                st["checks"] += after.is_check()
                st["caps"] += board.is_capture(mv)
                st["qtrades"] += STY._queens_traded(board, after)
                st["sacs"] += sacrifice_amount(board, mv) >= 1
            else:
                mv = (await ref.play(board, limit, game="ref")).move
            board.push(mv)
        r = board.result(claim_draw=True)
        if r == "*":
            r = "1/2-1/2"
        pts = 0.5 if r == "1/2-1/2" else 1.0 if (r == "1-0") == bot_white else 0.0
        return pts, board.ply(), st
    finally:
        for e in (bot, ref):
            try:
                await e.quit()
            except Exception:
                pass


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--styles", default=",".join(STY.STYLES))
    ap.add_argument("--games", type=int, default=10)
    ap.add_argument("--movetime", type=float, default=0.15)
    ap.add_argument("--threads", type=int, default=1)
    ap.add_argument("--hash", type=int, default=64)
    ap.add_argument("--tol", default="", help="override tolerances, e.g. attacker=2.0,grinder=1.5")
    a = ap.parse_args()
    for kv in filter(None, a.tol.split(",")):
        k, v = kv.split("=")
        STY.TOL[k] = (float(v), STY.TOL[k][1])
    path = find_sf()
    rnd = random.Random(7)
    for style in a.styles.split(","):
        t0 = time.time()
        tot = {"pts": 0.0, "plies": 0, "draws": 0}
        agg = {}
        for g in range(a.games):
            pts, plies, st = await play(style, g % 2 == 0, OPENINGS[(g // 2) % len(OPENINGS)], a.movetime, a.threads, a.hash, path)
            tot["pts"] += pts; tot["plies"] += plies; tot["draws"] += pts == 0.5
            for k, v in st.items():
                agg[k] = agg.get(k, 0) + v
            print(f"  {style} game {g + 1}: {pts}", flush=True)
        n, m = a.games, max(1, agg["moves"])
        print(f"{style:10s} tol {STY.TOL.get(style, (0,))[0]}: score {100 * tot['pts'] / n:.0f}% ({tot['pts']}/{n}), draws {tot['draws']}, "
              f"styled {100 * agg['styled'] / m:.0f}% of moves, cost {agg['cost'] / max(1, agg['styled']):.2f}%/styled move, "
              f"checks {agg['checks'] / n:.1f}/game, captures {agg['caps'] / n:.1f}, queen trades {agg['qtrades'] / n:.2f}, "
              f"sacrifices {agg['sacs'] / n:.1f}, gambit moves {agg['gambit'] / n:.1f}, traps set {agg['traps'] / n:.1f}, "
              f"length {tot['plies'] / n / 2:.0f} moves ({time.time() - t0:.0f}s)", flush=True)


if __name__ == "__main__":
    asyncio.run(main())
