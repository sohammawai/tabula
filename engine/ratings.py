"""The Elo rating of signed-in players on the Play page.

Every finished game counts: against a bot (each level has a fixed rating), a friend, or somebody from the lobby, in every variant.
Two people on one screen don't count, because nobody knows who played which side.

  - Everybody starts at 1200. A game moves the rating by up to 40 points, and by up to 20 after the first 20 games.
  - A player without an account counts as 1200, and the game for half, because nobody knows how strong they are.
  - Against a bot, a game with a take back or a hint (or with the easier drawback) can't raise the rating. A loss still counts.

Each counted game is one row in the table `elo`: what the opponent was worth at that moment, the result, and the rating after it. The
rows stay when a game is removed from the list of saved games (else a loss could be wiped out), and go when the result itself is taken
back or the account is deleted. The first time this runs, all games that accounts have already saved are counted, the oldest first.

The functions take `run` from accounts.Store.tx(): one transaction, for Postgres and SQLite alike.
"""
import json
from typing import Optional

START, FLOOR = 1200.0, 100.0
FIRST, FAST, SLOW = 20, 40.0, 20.0                          # games with big steps; the steps
SURE = 10                                                    # before this many games a rating is marked with "?"
# Level 1 to 8, measured in standard chess against Stockfish at known strengths (tests/botelo.js; about 100 points either way,
# only levels 6 to 8 of the installed Stockfish are estimates after a few games):
# Tabula's own engine in the browser, and an installed Stockfish or Fairy-Stockfish
PAGE_BOTS = (800, 1300, 1550, 1800, 1900, 2050, 2200, 2400)
ENGINE_BOTS = (1100, 1200, 1350, 1600, 2500, 2800, 3050, 3300)

TABLES = (
    "CREATE TABLE IF NOT EXISTS elo (uid TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, id TEXT NOT NULL, played BIGINT NOT NULL, variant TEXT NOT NULL, "
    "foe INTEGER NOT NULL, share INTEGER NOT NULL, score INTEGER NOT NULL, held INTEGER NOT NULL, rating DOUBLE PRECISION NOT NULL, PRIMARY KEY (uid, id))",
    "CREATE INDEX IF NOT EXISTS elo_played ON elo (uid, played)",
)
SCORE = {"win": 2, "draw": 1, "loss": 0}


def bot(level, engine: bool = False) -> int:
    n = level if isinstance(level, int) and 1 <= level <= 8 else 3
    return (ENGINE_BOTS if engine else PAGE_BOTS)[n - 1]


def step(rating: float, games: int, foe: float, score: int, share: int = 100, held: bool = False) -> float:
    """The rating after one more game. `score` in half points; `share`: how much of it counts, in per cent; `held`: it can't go up."""
    k = (FAST if games < FIRST else SLOW) * share / 100.0
    d = k * (score / 2.0 - 1.0 / (1.0 + 10.0 ** ((foe - rating) / 400.0)))
    return max(FLOOR, rating + (min(0.0, d) if held else d))


def now(run, uid: str) -> dict:
    """{elo, n}: the rating (None before the first game) and how many games it stands on."""
    r = run("SELECT rating FROM elo WHERE uid = ? ORDER BY played DESC, id DESC LIMIT 1", (uid,))
    n = int(run("SELECT COUNT(*) FROM elo WHERE uid = ?", (uid,))[0][0])
    return {"elo": r[0][0] if r else None, "n": n}


def shown(r: dict) -> Optional[dict]:
    """As the pages get it."""
    return None if r["elo"] is None else {"elo": round(r["elo"]), "sure": r["n"] >= SURE, "n": r["n"]}


def add(run, gid: str, played: int, variant: str, sides) -> dict:
    """Count one game. `sides`: [{uid, score, foe: a rating or the other side's uid, share, held}]. Returns {uid: (before, after, games)}
    for whoever it is new for; both ratings are read before either changes."""
    at = {s["uid"]: now(run, s["uid"]) for s in sides}
    out = {}
    for s in sides:
        uid, foe = s["uid"], s["foe"]
        if isinstance(foe, str):
            foe = (at.get(foe) or now(run, foe))["elo"] or START
        old, n = at[uid]["elo"] or START, at[uid]["n"]
        if run("SELECT 1 FROM elo WHERE uid = ? AND id = ?", (uid, gid)) or not run("SELECT 1 FROM users WHERE id = ?", (uid,)):
            continue                                         # (counted already; or the account was deleted during the game)
        new = step(old, n, foe, s["score"], s.get("share", 100), s.get("held", False))
        run("INSERT INTO elo (uid, id, played, variant, foe, share, score, held, rating) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (uid, gid, played, variant, round(foe), s.get("share", 100), s["score"], int(bool(s.get("held"))), new))
        out[uid] = (old, new, n + 1)
    return out


def undo(run, uid: str, gid: str) -> None:
    """The result was taken back. Later games of this player (in another window) are worked out again."""
    r = run("SELECT played FROM elo WHERE uid = ? AND id = ?", (uid, gid))
    if not r:
        return
    run("DELETE FROM elo WHERE uid = ? AND id = ?", (uid, gid))
    if not run("SELECT 1 FROM elo WHERE uid = ? AND played >= ? LIMIT 1", (uid, r[0][0])):
        return
    e = START
    for n, (k, foe, share, score, held, was) in enumerate(run("SELECT id, foe, share, score, held, rating FROM elo WHERE uid = ? ORDER BY played, id", (uid,))):
        e = step(e, n, foe, score, share, bool(held))
        if abs(e - was) > 1e-9:
            run("UPDATE elo SET rating = ? WHERE uid = ? AND id = ?", (e, uid, k))


def story(run, uid: str) -> dict:
    """For the account window: the rating, the best so far, its line, and the change by each game (id -> points)."""
    rows = run("SELECT id, rating FROM elo WHERE uid = ? ORDER BY played, id", (uid,))
    line, by, last = [round(START)], {}, round(START)
    for gid, e in rows:
        by[gid] = round(e) - last
        last = round(e)
        line.append(last)
    most = 160                                               # (a long line is thinned out; its end always stays)
    thin = line if len(line) <= most else [line[round(i * (len(line) - 1) / (most - 1))] for i in range(most)]
    return {"elo": last if rows else None, "n": len(rows), "sure": len(rows) >= SURE, "best": max(line[1:]) if rows else None, "line": thin, "by": by}


def past(run, engine=lambda variant: False) -> int:
    """Once for each database: every game that accounts have saved before there were ratings, in the order they were played.
    `engine(variant)`: whether an installed engine played the bots here."""
    if run("INSERT INTO site (name, value) VALUES ('elo', '1') ON CONFLICT (name) DO NOTHING") != 1:
        return 0
    games = {}
    for uid, gid, played, variant, mode, result, data in run("SELECT uid, id, played, variant, mode, result, data FROM games WHERE result <> 'local' ORDER BY played, id"):
        games.setdefault(gid, []).append((uid, int(played), variant, mode, result, data))
    at = {}
    for gid, rows in games.items():
        sides, before = [], dict(at)
        for uid, played, variant, mode, result, data in rows:
            e, n = before.get(uid, (START, 0))
            other = [r[0] for r in rows if r[0] != uid]
            try:
                level = json.loads(data).get("level") if mode == "bot" else None
            except (ValueError, AttributeError):
                level = None
            foe, share = (bot(level, engine(variant)), 100) if mode == "bot" else (before.get(other[0], (START, 0))[0], 100) if other else (START, 50)
            if result not in SCORE:
                continue
            new = step(e, n, foe, SCORE[result], share)
            run("INSERT INTO elo (uid, id, played, variant, foe, share, score, held, rating) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?) ON CONFLICT (uid, id) DO NOTHING",
                (uid, gid, played, variant, round(foe), share, SCORE[result], new))
            at[uid] = (new, n + 1)
    return len(games)
