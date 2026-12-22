"""
The Novelty hunter from the command line (engine/novelty.py): the same hunt as Menu -> Novelty hunter,
for a long unattended run. Finds are merged into data/novelty/novelties.json (stars and dismissals kept;
a deeper verdict replaces a quicker one).

  python scripts/novelty.py --depth night                       every opening line, a few seconds a position
  python scripts/novelty.py --families "Sicilian,French" --side b --depth deep
"""
import argparse
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from engine import novelty as N                 # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--depth", default="deep", choices=list(N.DEPTH))
    ap.add_argument("--families", default="", help="opening families, comma separated (default: all)")
    ap.add_argument("--side", default="both", choices=["both", "w", "b"])
    ap.add_argument("--sound", type=float, default=N.DEFAULTS["sound"], help="at most this many points below the best move")
    ap.add_argument("--rare", type=float, default=N.DEFAULTS["rare"], help="played by at most this many percent at any rating")
    ap.add_argument("--gain", type=float, default=N.DEFAULTS["gain"], help="must beat the book move by this many points somewhere")
    ap.add_argument("--threads", type=int, default=None)
    ap.add_argument("--prepare", action="store_true",
                    help="first prepare the openings for Move for a rating (every position of every line, kept on disk)")
    ap.add_argument("--prepare-only", action="store_true", help="only prepare the openings, no hunt")
    a = ap.parse_args()
    if a.prepare or a.prepare_only:
        from engine import human as HUM
        t0 = time.time()
        eng = N.open_engine(a.threads or 2)
        try:
            n = HUM.prepare_openings(eng, 0.3, progress=lambda d, t: print(f"  prepared {d} of {t}", flush=True) if d % 40 == 0 or d == t else None)
        finally:
            eng.quit()
        print(f"Prepared {n} opening positions for Move for a rating in {time.time() - t0:.0f} s.", flush=True)
        if a.prepare_only:
            return
    s = dict(N.DEFAULTS)
    s.update(depth=a.depth, side=a.side, sound=a.sound, rare=a.rare, gain=a.gain, threads=a.threads,
             families=[f.strip() for f in a.families.split(",") if f.strip()] or None)
    todo, known = N.positions(s)
    t0 = time.time()
    print(f"Hunting through {len(todo)} positions at depth '{a.depth}'...", flush=True)
    n = N.run(todo, known, s, log=lambda m: print(m, flush=True))
    print(f"Done in {(time.time() - t0) / 60:.0f} min: {n} find{'s' if n != 1 else ''}.")


if __name__ == "__main__":
    main()
