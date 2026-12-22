"""
Check Truce, the drawing bot (engine/drawbot.py): how often its games end in a draw.

  python scripts/truce_match.py --opp sf --games 10 --movetime 0.1         against plain Stockfish
  python scripts/truce_match.py --opp maia1500 --games 10 --movetime 0.1   against a human-like 1500
  python scripts/truce_match.py --opp sf --start winning                   Truce starts a queen up

Prints wins, draws and losses from Truce's side, and how the draws came about.
"""
import argparse
import asyncio
import os
import random
import sys

import chess
import chess.engine

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from engine import drawbot as DRAW               # noqa: E402
from engine import maia                          # noqa: E402

OPENINGS = ["e2e4 e7e5", "d2d4 d7d5", "e2e4 c7c5", "c2c4 e7e5", "g1f3 d7d5", "e2e4 e7e6", "e2e4 c7c6", "d2d4 g8f6"]
# Truce (to move as White) a queen up / a rook down
PLAIN = False
STARTS = {"winning": "rnb1kbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 3",
          "losing": "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/1NBQKBNR w Kkq - 0 3"}


def find_sf():
    from engine.teacher import find_stockfish
    return os.environ.get("SF") or find_stockfish()


async def play(opp, truce_white, opening, movetime, path, rng, start=None):
    _, eng = await chess.engine.popen_uci(path)
    _, ref = await chess.engine.popen_uci(path)
    for e in (eng, ref):
        await e.configure({k: v for k, v in {"Threads": 1, "Hash": 64, "UCI_ShowWDL": True}.items() if k in e.options})
    board = chess.Board(start) if start else chess.Board()
    if not start:
        for u in opening.split():
            board.push_uci(u)
    kinds = {}
    try:
        while not board.is_game_over(claim_draw=True) and board.ply() < 300:
            if (board.turn == chess.WHITE) == truce_white:
                main = await eng.analyse(board, chess.engine.Limit(time=movetime), game="t")
                if PLAIN:                                   # the control: plain Stockfish in Truce's seat
                    await eng.analyse(board, chess.engine.Limit(time=0.5 * movetime), game="t")
                    res = {"move": main["pv"][0], "why": {"kind": "best"}}
                else:
                    res = await DRAW.choose(eng, board, main, 0.5 * movetime, game="t")
                mv = res["move"]
                k = res["why"]["kind"]
                kinds[k] = kinds.get(k, 0) + 1
            elif opp == "sf":
                mv = (await ref.play(board, chess.engine.Limit(time=movetime), game="r")).move
            else:
                pol = maia.policy(board, int(opp[4:]))
                mv = rng.choices(list(pol), weights=list(pol.values()))[0]
            board.push(mv)
        out = board.outcome(claim_draw=True)
        r = board.result(claim_draw=True)
        if r == "*":
            r, why = "1/2-1/2", "move limit"
        else:
            why = out.termination.name.lower().replace("_", " ") if out else "?"
        pts = 0.5 if r == "1/2-1/2" else 1.0 if (r == "1-0") == truce_white else 0.0
        return pts, why, board.ply(), kinds
    finally:
        for e in (eng, ref):
            try:
                await e.quit()
            except Exception:
                pass


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--opp", default="sf")
    ap.add_argument("--games", type=int, default=10)
    ap.add_argument("--movetime", type=float, default=0.1)
    ap.add_argument("--start", choices=["winning", "losing"], default=None)
    ap.add_argument("--plain", action="store_true", help="the control: plain Stockfish in Truce's seat")
    a = ap.parse_args()
    global PLAIN
    PLAIN = a.plain
    path, rng = find_sf(), random.Random(7)
    tally, reasons, kinds_all = {1.0: 0, 0.5: 0, 0.0: 0}, {}, {}
    for g in range(a.games):
        white = True if a.start else g % 2 == 0
        pts, why, n, kinds = await play(a.opp, white, OPENINGS[(g // 2) % len(OPENINGS)], a.movetime, path, rng,
                                        STARTS.get(a.start) if a.start else None)
        tally[pts] += 1
        if pts == 0.5:
            reasons[why] = reasons.get(why, 0) + 1
        for k, v in kinds.items():
            kinds_all[k] = kinds_all.get(k, 0) + v
        print(f"  game {g + 1}: {pts} ({why}, {n // 2} moves) {kinds}", flush=True)
    print(f"{'Plain Stockfish' if a.plain else 'Truce'} vs {a.opp}{' from ' + a.start if a.start else ''}: wins {tally[1.0]}, draws {tally[0.5]}, losses {tally[0.0]}; "
          f"draws by {reasons}; its moves {kinds_all}", flush=True)


if __name__ == "__main__":
    asyncio.run(main())
