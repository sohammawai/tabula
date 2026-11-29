"""
Nemesis from the command line (engine/nemesis.py): study your games, or print the file it keeps on you.

  python scripts/nemesis.py study                 every finished game it hasn't seen (quick, as in the app)
  python scripts/nemesis.py study --deep          ... then every game again at four times the depth (overnight)
  python scripts/nemesis.py profile               the file: accuracy, where you lose points, targets, openings

The app picks the results up by itself (Menu -> Nemesis).
"""
import argparse
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from engine import nemesis as NEM              # noqa: E402


def study(deep: bool):
    st = NEM.Study()
    s = st.start("quick")
    if s["total"]:
        print(f"Studying {s['total']} new game{'s' if s['total'] != 1 else ''}...", flush=True)
        while st.snapshot()["busy"]:
            time.sleep(2)
            x = st.snapshot()
            print(f"\r  {x['done']}/{x['total']}", end="", flush=True)
        print()
        if st.snapshot().get("error"):
            print("Study failed:", st.snapshot()["error"])
    else:
        print("No new games to study.")
    if deep:
        n = NEM.deepen(NEM.NODES["thorough"], log=print)
        print(f"Studied {n} game{'s' if n != 1 else ''} again, more deeply." if n else "Every game is already studied deeply.")


def profile():
    p = NEM.profile(force=True)
    if not p.get("moves"):
        print("No study yet: play a few games against the bots, then run: python scripts/nemesis.py study")
        return
    print(f"{p['games']} games, {p['moves']} of your moves ({p.get('contested', 0)} while the game was open)")
    print(f"accuracy {p['accuracy']}, {p['mistakes_per_game']} mistakes and {p['blunders_per_game']} blunders a game, score {p['score']}%")
    if p.get("headline"):
        print(p["headline"])
    print("\nWhere you lose points (x your usual for positions as good or bad for you):")
    for c in p["conditions"]:
        if c["moves"] >= 12:
            print(f"  {c['label']:42s} x{c['index']:.2f}   {c['moves']:5d} moves")
    print("\nNemesis aims at:", ", ".join(f"{t['label']} (x{t['index']:.2f})" for t in p.get("targets", [])) or "nothing yet")
    print("\nOpenings:")
    for o in p.get("openings", [])[:10]:
        print(f"  {o['name']:34s} as {'White' if o['as'] == 'w' else 'Black'}: {o['games']} games, {o['score']}%")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["study", "profile"])
    ap.add_argument("--deep", action="store_true")
    a = ap.parse_args()
    study(a.deep) if a.cmd == "study" else profile()
