"""
Three-check analysis from the command line (engine/threecheck.py).

  python scripts/threecheck.py fen "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR w KQkq - 3+3 2 3"
  python scripts/threecheck.py analyse positions.txt --seconds 5 --multipv 3 --csv results.csv
  python scripts/threecheck.py analyse positions.txt --engine tabula      (our own engine even if Fairy-Stockfish is installed)

A positions file has one position per line: a FEN with the checks still needed ("... w KQkq - 3+3 0 1"),
or lichess's style with the checks given at the end ("... w KQkq - 0 1 +1+0"), or a plain FEN (no checks
yet), or "startpos moves e2e4 e7e5 ...". A name can follow after " ; ". Lines starting with # are skipped.
"""
import argparse
import csv
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from engine import threecheck as TC   # noqa: E402


def show(res, label=""):
    head = f"{label}  " if label else ""
    print(f"{head}{res['verdict']}   [{res['engine']}, depth {res['depth']}, {res['nodes']:,} nodes]")
    for i, ln in enumerate(res["lines"], 1):
        score = (f"wins in {ln['win']}" if ln["win"] and ln["win"] > 0 else f"loses in {-ln['win']}" if ln["win"]
                 else f"{ln['cp'] / 100:+.2f}")
        print(f"  {i}. {ln['san']:<8} {score:>12}   {' '.join(ln['pv'][:12])}")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    one = sub.add_parser("fen", help="analyse one position")
    one.add_argument("fen")
    many = sub.add_parser("analyse", help="analyse every position in a file")
    many.add_argument("file")
    many.add_argument("--csv", help="also write the results to this CSV file")
    for p in (one, many):
        p.add_argument("--seconds", type=float, default=3.0)
        p.add_argument("--multipv", type=int, default=3)
        p.add_argument("--engine", choices=["auto", "tabula"], default="auto")
    a = ap.parse_args()
    print(f"Engine: {'Tabula 3-check' if a.engine == 'tabula' else TC.engine_name()}")
    if a.cmd == "fen":
        show(TC.analyse(a.fen, seconds=a.seconds, multipv=a.multipv, prefer=a.engine))
        return
    with open(a.file, encoding="utf-8") as f:
        items = TC.read_positions(f.read())
    rows = []
    for n, it in enumerate(items, 1):
        label = f"#{n}" + (f" {it['label']}" if it["label"] else "")
        if "error" in it:
            print(f"{label}  skipped: {it['error']}   ({it['input']})")
            rows.append({"n": n, "label": it["label"], "input": it["input"], "error": it["error"]})
            continue
        res = TC.analyse(it["fen"], seconds=a.seconds, multipv=a.multipv, prefer=a.engine)
        show(res, label)
        best = res["lines"][0] if res["lines"] else {}
        rows.append({"n": n, "label": it["label"], "fen": res["fen"], "verdict": res["verdict"],
                     "best": best.get("san", ""),
                     "eval_white": (None if best.get("cp") is None else round((best["cp"] if res["turn"] == "w" else -best["cp"]) / 100, 2)),
                     "wins_in": best.get("win"),
                     "line": " ".join(best.get("pv", [])), "depth": res["depth"], "engine": res["engine"]})
    if a.csv:
        keys = ["n", "label", "fen", "input", "verdict", "best", "eval_white", "wins_in", "line", "depth", "engine", "error"]
        with open(a.csv, "w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=keys)
            w.writeheader()
            for r in rows:
                w.writerow({k: r.get(k, "") for k in keys})
        print(f"Wrote {a.csv}")


if __name__ == "__main__":
    main()
