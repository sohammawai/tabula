"""Import your games from chess.com and Lichess (Menu, Import games).

The games are fetched from the two sites' public APIs by username (engine/shadow.py does the fetching and keeps
them in data/shadow/online.jsonl, the file Shadow already reads), and they then feed:
  - Shadow: your openings and habits from hundreds of games instead of a handful;
  - Nemesis: it studies them for your recurring mistakes, as it does your games here;
  - Progress (on the page): results, colours, openings and opponents, next to your Tabula games.
Each of the three has its own switch (data/imported/settings.json, and Progress's on the page). Re-importing a site
replaces that site's games; the usernames, how many and which speeds are remembered for the next time.
"""
from __future__ import annotations

import json
import os
import threading
import time
from collections import Counter
from typing import List

import config
from engine import shadow as SH

DIR = os.path.join(config.DATA_DIR, "imported")
SETTINGS = os.path.join(DIR, "settings.json")
SPEEDS = ("bullet", "blitz", "rapid", "classical", "daily")
DEFAULTS = {"chesscom": "", "lichess": "", "limit": 300, "speeds": ["bullet", "blitz", "rapid", "classical"],
            "shadow": True, "nemesis": True, "last": None}


def settings() -> dict:
    out = dict(DEFAULTS)
    try:
        with open(SETTINGS, encoding="utf-8") as fh:
            out.update({k: v for k, v in json.load(fh).items() if k in DEFAULTS})
    except (OSError, ValueError):
        pass
    return out


def save_settings(**kw) -> dict:
    s = settings()
    for k, v in kw.items():
        if k in DEFAULTS and v is not None:
            s[k] = v
    s["speeds"] = [x for x in s.get("speeds") or [] if x in SPEEDS] or list(DEFAULTS["speeds"])
    s["limit"] = max(20, min(2000, int(s.get("limit") or 300)))
    os.makedirs(DIR, exist_ok=True)
    tmp = SETTINGS + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(s, fh, indent=1)
    os.replace(tmp, SETTINGS)
    return s


def games(source: str = "") -> List[dict]:
    g = SH.online_games()
    return [x for x in g if not source or x.get("source") == source]


def _score(g: dict) -> float:
    r = g.get("result") or ""
    if r == "1/2-1/2":
        return 0.5
    if r in ("1-0", "0-1"):
        return 1.0 if (r == "1-0") == (g.get("human") == "w") else 0.0
    return -1


def summary() -> dict:
    """What has been imported, site by site."""
    out = {}
    for src in ("chess.com", "lichess"):
        gs = games(src)
        if not gs:
            continue
        sc = [_score(g) for g in gs]
        dates = sorted(d for d in (str(g.get("date") or "") for g in gs) if d and "?" not in d)
        mine = [g.get("myRating") for g in gs if g.get("myRating")]
        out[src] = {"games": len(gs), "w": sc.count(1.0), "d": sc.count(0.5), "l": sc.count(0.0),
                    "from": dates[0] if dates else None, "to": dates[-1] if dates else None,
                    "speeds": dict(Counter(g.get("speed") or "?" for g in gs)),
                    "rating": mine[0] if mine else None}       # (the newest game comes first)
    return out


def light() -> List[dict]:
    """Imported games for Progress on the page: no more than it needs (the opening's first moves, not the game)."""
    out = []
    for g in SH.online_games():
        out.append({"source": g.get("source"), "human": g.get("human"), "result": g.get("result"), "date": g.get("date"),
                    "speed": g.get("speed"), "opp": g.get("opp"), "oppRating": g.get("oppRating"), "myRating": g.get("myRating"),
                    "opening": g.get("opening") or "", "startFen": g.get("startFen"), "moves": (g.get("moves") or [])[:16],
                    "plies": len(g.get("moves") or [])})
    return out


def remove(source: str) -> int:
    keep = [g for g in SH.online_games() if g.get("source") != source]
    gone = len(SH.online_games()) - len(keep)
    os.makedirs(SH.DIR, exist_ok=True)
    with open(SH.ONLINE, "w", encoding="utf-8") as fh:
        for g in keep:
            fh.write(json.dumps(g) + "\n")
    return gone


class Importer:
    """One import at a time, in the background; the page asks how it is going."""

    def __init__(self):
        self.lock = threading.Lock()
        self.state = {"busy": False, "stage": "idle", "done": 0, "total": 0, "notes": [], "error": None}

    def snapshot(self) -> dict:
        with self.lock:
            return dict(self.state, notes=list(self.state["notes"]))

    def _set(self, **kw):
        with self.lock:
            self.state.update(kw)

    def start(self, chesscom: str, lichess: str, limit: int, speeds: List[str]) -> dict:
        with self.lock:
            if self.state["busy"]:
                return dict(self.state)
            self.state.update(busy=True, stage="starting", done=0, total=0, notes=[], error=None)
        s = save_settings(chesscom=chesscom, lichess=lichess, limit=limit, speeds=speeds)
        threading.Thread(target=self._run, args=(s,), daemon=True).start()
        return self.snapshot()

    def _run(self, s: dict):
        notes = []
        speeds = set(s["speeds"])
        try:
            for src, user, fetch in (("chess.com", s["chesscom"], SH.fetch_chesscom), ("lichess", s["lichess"], SH.fetch_lichess)):
                if not user:
                    continue
                self._set(stage=src, done=0, total=s["limit"])
                try:
                    got = fetch(user, s["limit"], lambda n: self._set(done=n), speeds=speeds)
                    SH.save_online(got, src)
                    notes.append(f"{len(got)} games from {'chess.com' if src == 'chess.com' else 'Lichess'}")
                except Exception as e:                      # one site failing does not stop the other
                    notes.append(f"{'chess.com' if src == 'chess.com' else 'Lichess'}: {SH._why(e, user)}")
                self._set(notes=list(notes))
            save_settings(last=time.strftime("%Y-%m-%d %H:%M"))
            self._set(busy=False, stage="done", notes=notes)
        except Exception as e:
            self._set(busy=False, stage="error", error=str(e), notes=notes)


IMPORTER = Importer()
