"""
engine/maia_worker.py -- the helper process that runs Maia for the web server (engine/human.py starts it).

It loads every installed Maia network once, says "ready", and then answers one JSON line per request:
    in:  {"boards": [[start_fen, [uci, ...]], ...]}
    out: {"pols": [{"1100": {"e2e4": 0.41, ...}, ...}, ...]}
Running here, Maia has its own processor time: the server's thread is never busy with it, and the power
keeper (engine/power.py) leaves this process on the core kept free of chess engines.
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import chess  # noqa: E402

from engine import maia  # noqa: E402


def main():
    ratings = maia.available()
    if not ratings:
        print("no networks", flush=True)
        return
    maia.policies_batch([chess.Board()], ratings)              # load and warm every network
    print("ready", flush=True)
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
            boards = []
            for fen, moves in req["boards"]:
                b = chess.Board(fen)
                for u in moves:
                    b.push_uci(u)
                boards.append(b)
            pols = maia.policies_batch(boards, ratings)
            out = [{str(r): {m.uci(): round(p, 6) for m, p in pol.items()} for r, pol in pp.items()} for pp in pols]
            sys.stdout.write(json.dumps({"pols": out}) + "\n")
        except Exception as e:
            sys.stdout.write(json.dumps({"error": str(e), "pols": []}) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
