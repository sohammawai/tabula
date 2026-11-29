"""
Check Tabby, the cat (engine/cat.py): her strength, and whether she does what she promises.

  python scripts/cat_match.py --opp sf --games 20 --movetime 0.1        strength: against plain Stockfish
  python scripts/cat_match.py --opp maia1500 --games 20 --movetime 0.1  behaviour: against a human-like 1500

The human-like opponent is Maia at that rating, its moves sampled by their odds (so it plays like a
real player of that rating, mistakes included). Per match it prints her score, how many of her moves
were her own (human-looking or toying) and how much they cost, how long the games ran, and the promise:
of the games in which she got clearly ahead (her margin), how many she then failed to win.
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
from engine import cat as CAT                    # noqa: E402
from engine import maia                          # noqa: E402
from engine.styles import _exp, _wdl             # noqa: E402

OPENINGS = ["e2e4 e7e5", "d2d4 d7d5", "e2e4 c7c5", "d2d4 g8f6 c2c4 e7e6", "c2c4 e7e5", "e2e4 e7e6", "e2e4 c7c6",
            "g1f3 d7d5", "d2d4 g8f6 c2c4 g7g6", "e2e4 e7e5 g1f3 b8c6", "d2d4 d7d5 c2c4 c7c6", "e2e4 d7d6"]


def find_sf():
    from engine.teacher import find_stockfish
    return os.environ.get("SF") or find_stockfish()


async def play(opp, cat_white, opening, movetime, path, params, rng, plain=False):
    _, eng = await chess.engine.popen_uci(path)
    _, ref = await chess.engine.popen_uci(path)
    for e in (eng, ref):
        await e.configure({k: v for k, v in {"Threads": 1, "Hash": 64, "UCI_ShowWDL": True}.items() if k in e.options})
    board = chess.Board()
    for u in opening.split():
        board.push_uci(u)
    st = {"moves": 0, "own": 0, "cost": 0.0, "toy": 0, "human": 0, "pounce": 0, "ahead": False, "max": 0.0}
    limit = chess.engine.Limit(time=movetime)
    try:
        while not board.is_game_over(claim_draw=True) and board.ply() < 300:
            if (board.turn == chess.WHITE) == cat_white:
                main = await eng.analyse(board, limit, game="cat")
                if plain:                                       # the control: plain Stockfish through the same harness
                    await eng.analyse(board, chess.engine.Limit(time=0.5 * movetime), game="cat")
                    w = _wdl(main, board)
                    res = {"move": main["pv"][0], "best": main["pv"][0], "why": {"kind": "best", "exp": _exp(w) if w else 50.0}}
                else:
                    res = await CAT.choose(eng, board, main, params, 0.5 * movetime, game="cat")
                mv, why = res["move"], res["why"] or {}
                st["moves"] += 1
                e = why.get("exp")
                if e is not None:
                    st["max"] = max(st["max"], e)
                    if e >= CAT.params(params)["margin"]:
                        st["ahead"] = True
                if mv != res["best"]:
                    st["own"] += 1
                    st["cost"] += float(why.get("cost") or 0)
                st[why.get("kind", "best")] = st.get(why.get("kind", "best"), 0) + 1
            else:
                if opp == "sf":
                    mv = (await ref.play(board, limit, game="ref")).move
                else:
                    band = int(opp[4:])
                    pol = maia.policy(board, band)
                    mv = rng.choices(list(pol), weights=list(pol.values()))[0]
            board.push(mv)
        r = board.result(claim_draw=True)
        if r == "*":
            r = "1/2-1/2"
        pts = 0.5 if r == "1/2-1/2" else 1.0 if (r == "1-0") == cat_white else 0.0
        return pts, board.ply(), st
    finally:
        for e in (eng, ref):
            try:
                await e.quit()
            except Exception:
                pass


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--opp", default="sf", help="sf, or maia<rating> (e.g. maia1500)")
    ap.add_argument("--games", type=int, default=10)
    ap.add_argument("--movetime", type=float, default=0.1)
    ap.add_argument("--margin", type=float, default=None)
    ap.add_argument("--give", type=float, default=None)
    ap.add_argument("--disguise", type=int, default=None)
    ap.add_argument("--plain", action="store_true", help="the control: plain Stockfish in Tabby's seat")
    a = ap.parse_args()
    params = {k: v for k, v in {"margin": a.margin, "give": a.give, "disguise": a.disguise}.items() if v is not None}
    path = find_sf()
    rng = random.Random(11)
    t0 = time.time()
    pts = plies = 0.0
    agg = {}
    ahead = slipped = 0
    for g in range(a.games):
        p, n, st = await play(a.opp, g % 2 == 0, OPENINGS[(g // 2) % len(OPENINGS)], a.movetime, path, params, rng, a.plain)
        pts += p
        plies += n
        for k, v in st.items():
            if isinstance(v, (int, float)) and not isinstance(v, bool):
                agg[k] = agg.get(k, 0) + v
        if st["ahead"]:
            ahead += 1
            slipped += p < 1.0
        print(f"  game {g + 1}: {p}  ({n // 2} moves, own {st['own']}/{st['moves']}, toy {st.get('toy', 0)}, peak {st['max']:.0f}%)", flush=True)
    m = max(1, agg.get("moves", 0))
    print(f"{'Plain Stockfish' if a.plain else 'Tabby'} vs {a.opp} {params or ''}: score {100 * pts / a.games:.0f}% ({pts}/{a.games}), length {plies / a.games / 2:.0f} moves, "
          f"own moves {100 * agg.get('own', 0) / m:.0f}% (toy {agg.get('toy', 0)}, human {agg.get('human', 0)}, pounce {agg.get('pounce', 0)}), "
          f"cost {agg.get('cost', 0) / max(1, agg.get('own', 0)):.2f}%/own move; clearly ahead in {ahead} games, did not win {slipped} of them "
          f"({time.time() - t0:.0f}s)", flush=True)


if __name__ == "__main__":
    asyncio.run(main())
