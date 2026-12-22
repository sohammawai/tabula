"""The Variant lab: designs chess variants, plays each one against itself to balance it, and keeps the playable ones.

    python -m engine.variantlab design --count 6 --games 60 --rounds 3 --out data/variants

A candidate is made from a random board (size, holes), an army (standard pieces with fairy ones swapped in, matched
by worth) and a way to win (checkmate, king of the hill, a race to the far rank, three checks, capture the king,
lose your queen, give everything away). Then it is played against itself: the share White wins, how many
games are drawn, how long they last and how they end. If White or Black wins too often the lab changes the army
(a piece swapped for a stronger or weaker one, a pawn taken away) and plays again, keeping whichever version is
closer to even. A last check has a deeper search play a shallow one, to see that skill decides the games (a
variant where it doesn't is a coin flip). Playable ones are saved as JSON next to a short description.
"""
from __future__ import annotations

import argparse
import json
import multiprocessing as mp
import os
import random
import sys
import time
from typing import Dict, List, Optional

if __package__ in (None, ""):                                    # run as a script
    sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from engine import fairy as F

# rough worth of the pieces on an ordinary board (pawn = 1), to swap like for like
WORTH = {"P": 1, "N": 3, "B": 3.2, "R": 5, "Q": 9, "A": 7, "C": 8, "Z": 11.5, "H": 4.8, "L": 2.4, "E": 2.4, "F": 1.8, "D": 1.8,
         "M": 3.4, "Y": 1.6, "U": 1.6, "V": 6, "G": 6.8}
SWAPPABLE = [c for c in WORTH if c not in "PK"]

ADJ_BOARD = {(8, 8): "", (10, 8): "Grand", (9, 9): "Great", (6, 6): "Tiny", (7, 7): "Compact", (10, 10): "Vast", (8, 10): "Tall", (6, 8): "Narrow"}
NOUN_WIN = {"mate": "", "hill": "Hill", "race": "Race", "checks": "Three-check", "regicide": "Regicide", "extinct": "Hunt", "giveaway": "Giveaway"}
FLAVOUR = ["Bastion", "Gambit", "Frontier", "Crossing", "Siege", "Ladder", "Harbour", "Maze", "Citadel", "Ember", "Tide", "Lantern", "Orchard", "Compass"]


# ------------------------------------------------------------------ making candidates
def _back_rank(rng: random.Random, w: int) -> List[str]:
    presets = {
        6: ["RNQKBR", "RBQKNR", "RNBKQR", "NRQKRB"],
        7: ["RNBQKNR", "RBNKQNR", "NRBQKBR"],
        8: ["RNBQKBNR"],
        9: ["RNBQKBNRB", "RNBAQKBNR", "RNBQKCBNR"],
        10: ["RNBQKBNRAC", "RNABQKBCNR", "RNBQKBNR" + "BN"],
    }
    base = list(rng.choice(presets.get(w, presets[8])))
    base = (base + list("NBRNBR"))[:w]
    rank = base[:]
    if rng.random() < 0.3:                                     # a less classical arrangement
        k = rank.index("K")
        rest = [c for i, c in enumerate(rank) if i != k]
        rng.shuffle(rest)
        pos = rng.choice([i for i in range(1, w - 1)])
        rest.insert(pos, "K")
        rank = rest
    return rank


def _swap_for(rng: random.Random, c: str, allow=None) -> str:
    """A piece of about the same worth as c (a different one)."""
    pool = [x for x in (allow or SWAPPABLE) if x != c and 0.7 * WORTH[c] <= WORTH[x] <= 1.35 * WORTH[c]]
    return rng.choice(pool) if pool else c


def _center(w: int, h: int):
    xs = sorted({(w - 1) // 2, w // 2})
    ys = sorted({(h - 1) // 2, h // 2})
    return [[x, y] for x in xs for y in ys]


def _grid(w: int, h: int, white: List[str], black: List[str], holes, pawns: bool = True, pawn_gap: Optional[set] = None):
    rows = [["."] * w for _ in range(h)]
    for x in range(w):
        rows[0][x] = white[x]
        rows[h - 1][x] = black[x].lower()
        if pawns and h >= 5 and not (pawn_gap and ("w", x) in pawn_gap):
            rows[1][x] = "P"
        if pawns and h >= 5 and not (pawn_gap and ("b", x) in pawn_gap):
            rows[h - 2][x] = "p"
    for x, y in holes:
        rows[y][x] = "#"
    return "/".join("".join(r) for r in reversed(rows))


def _letters(setup: str) -> set:
    return {c.upper() for c in setup if c.isalpha()}


def _name(spec: dict, rng: random.Random, used: set) -> str:
    w, h = spec["w"], spec["h"]
    fairy = [F.LIBRARY[c]["name"] for c in "ACZHLEVGMYUFD" if c in _letters(spec["setup"])]
    win = spec["win"]
    key = "giveaway" if win.get("giveaway") else "regicide" if win.get("regicide") else "hill" if win.get("hill") else "race" if win.get("race") \
        else "checks" if win.get("checks") else "extinct" if win.get("extinct") else "mate"
    bits = []
    if spec.get("holes") or "#" in spec["setup"]:
        bits.append("Holey")
    b = ADJ_BOARD.get((w, h))
    if b:
        bits.append(b)
    if fairy:
        bits.append(rng.choice(fairy))
    if NOUN_WIN[key]:
        bits.append(NOUN_WIN[key])
    for _ in range(30):
        name = " ".join(bits + ([] if len(bits) >= 2 else [rng.choice(FLAVOUR)])) or rng.choice(FLAVOUR)
        if name not in used:
            used.add(name)
            return name
        bits.append(rng.choice(FLAVOUR))
    return f"Variant {len(used) + 1}"


def random_candidate(rng: random.Random, used: set, force: Optional[str] = None) -> dict:
    size = rng.choices([(8, 8), (10, 8), (9, 9), (6, 6), (7, 7), (8, 10), (6, 8)], weights=[40, 16, 8, 12, 6, 6, 4])[0]
    w, h = size
    white = _back_rank(rng, w)
    # swap in fairy pieces, the same for both sides: like for like by worth
    for _ in range(rng.choice([0, 1, 1, 2, 2, 3])):
        idx = [i for i, c in enumerate(white) if c in "NBRQ"]
        if not idx:
            break
        i = rng.choice(idx)
        white[i] = _swap_for(rng, white[i], [c for c in SWAPPABLE if c not in "MDFYU" or rng.random() < 0.4])
    black = white[:]
    holes = []
    if rng.random() < 0.22 and h >= 8:
        for _ in range(rng.randint(1, 3)):
            x, y = rng.randrange(1, w - 1), rng.randrange(3, h - 3)
            for hx, hy in ((x, y), (w - 1 - x, h - 1 - y)):
                if [hx, hy] not in holes:
                    holes.append([hx, hy])
    kind = force or rng.choices(["mate", "hill", "race", "checks", "regicide", "extinct", "giveaway"], weights=[34, 16, 8, 12, 10, 8, 12])[0]
    win: dict = {"mate": True}
    rules: dict = {"stalemate": rng.choices(["draw", "win", "loss"], weights=[84, 10, 6])[0], "double_step": rng.random() < 0.8}
    if kind == "hill":
        win["hill"] = _center(w, h)
    elif kind == "race":
        win["race"] = True
    elif kind == "checks":
        win["checks"] = 3
    elif kind == "regicide":
        win = {"mate": False, "regicide": True}
    elif kind == "extinct":
        top = max((c for c in set(white) if c not in "KP"), key=lambda c: WORTH[c], default="Q")
        win["extinct"] = top
    elif kind == "giveaway":
        white = ["M" if c == "K" else c for c in white]
        black = white[:]
        win = {"mate": False, "giveaway": True}
        rules.update({"forced_capture": True, "stalemate": "win"})
    if kind != "giveaway" and rng.random() < 0.06:
        rules["forced_capture"] = True
    setup = _grid(w, h, white, black, [(x, y) for x, y in holes])
    promo = [c for c in dict.fromkeys(white + black) if c not in "KP"]
    rules["promo"] = "".join(sorted(promo, key=lambda c: -WORTH[c]))[:6] or "Q"
    spec = {"w": w, "h": h, "setup": setup, "win": win, "rules": rules, "holes": holes}
    spec["name"] = _name(spec, rng, used)
    spec["desc"] = describe(spec)
    return spec


def valid_start(spec: dict) -> bool:
    """No royal piece may start attacked, and both sides need real choice of moves at the start."""
    try:
        v = compiled(spec)
        p = F.start(v)
    except Exception:
        return False
    for col in (F.WHITE, F.BLACK):
        r = p.r[col]
        if r >= 0 and F.attacked(v, p.b, r, 1 - col):
            return False
    for turn in (F.WHITE, F.BLACK):
        p.turn = turn
        if len(F.legal(v, p)) < 8:
            return False
    p.turn = F.WHITE
    return True


# ------------------------------------------------------------------ description
def describe(spec: dict) -> str:
    w, h = spec["w"], spec["h"]
    win = spec["win"]
    letters = _letters(spec["setup"]) - set("PNBRQK")
    parts = [f"{w} x {h} board" + (" with blocked squares" if "#" in spec["setup"] else "") + "."]
    if letters:
        parts.append("Fairy pieces: " + ", ".join(F.LIBRARY[c]["name"] for c in sorted(letters, key=F.ORDER.index)) + ".")
    if win.get("giveaway"):
        parts.append("Lose all your pieces to win. Captures are compulsory; there is no king to protect.")
    elif win.get("regicide"):
        parts.append("Capture the enemy king to win. There is no check: a king can walk into attack.")
    else:
        parts.append("Checkmate wins.")
        if win.get("hill"):
            parts.append("So does walking your king onto one of the centre squares.")
        if win.get("race"):
            parts.append("So does walking your king to the far rank.")
        if win.get("checks"):
            parts.append(f"So does giving check {win['checks']} times.")
        if win.get("extinct"):
            parts.append(f"Lose your last {F.LIBRARY[win['extinct']]['name'].lower()} and you lose the game.")
    r = spec.get("rules", {})
    if r.get("forced_capture") and not win.get("giveaway"):
        parts.append("Captures are compulsory.")
    if r.get("stalemate") == "win":
        parts.append("Stalemate is a win for the stalemated side.")
    elif r.get("stalemate") == "loss":
        parts.append("Stalemate is a loss.")
    if not r.get("double_step", True):
        parts.append("Pawns move one step at a time.")
    parts.append("No castling and no en passant.")
    return " ".join(parts)


# ------------------------------------------------------------------ playing games
_CACHE: Dict[str, F.Variant] = {}


def compiled(spec: dict) -> F.Variant:
    key = json.dumps({k: spec[k] for k in ("w", "h", "setup", "win", "rules", "holes") if k in spec}, sort_keys=True)
    v = _CACHE.get(key)
    if v is None:
        if len(_CACHE) > 40:
            _CACHE.clear()
        v = _CACHE[key] = F.Variant(spec)
    return v


def play_game(spec: dict, seed: int, depth: int = 2, depth_black: Optional[int] = None, secs: float = 0.6) -> dict:
    """One self-play game: {winner 0/1/None, plies, why, moves (average number of legal moves)}."""
    v = compiled(spec)
    rng = random.Random(seed)
    S = [F.Searcher(v, rng), F.Searcher(v, rng)]
    D = [depth, depth_black or depth]
    p = F.start(v)
    seen, tot = 0, 0
    while True:
        mv = F.legal(v, p)
        seen += 1
        tot += len(mv)
        r = F.result(v, p, mv)
        if r:
            return {"winner": r["winner"], "plies": p.ply, "why": r["why"], "branch": tot / max(1, seen)}
        noise = 0.35 if p.ply < 8 else (0.08 if p.ply < 16 else 0.0)
        m, _, _ = S[p.turn].best(p, D[p.turn], secs, noise=noise)
        if m is None:
            return {"winner": None, "plies": p.ply, "why": "no move", "branch": tot / max(1, seen)}
        p = F.make(v, p, m)


def _job(a):
    spec, seed, depth, depth_b = a
    try:
        return play_game(spec, seed, depth, depth_b)
    except Exception as e:                                      # a broken candidate: count as a draw with the reason
        return {"winner": None, "plies": 0, "why": "error: " + str(e)[:60], "branch": 0}


def evaluate(spec: dict, games: int, pool, seed: int = 0) -> dict:
    jobs = [(spec, seed * 100003 + i, 2, None) for i in range(games)]
    res = pool.map(_job, jobs, chunksize=max(1, games // 16)) if pool else [_job(j) for j in jobs]
    n = len(res)
    w = sum(1 for r in res if r["winner"] == 0)
    b = sum(1 for r in res if r["winner"] == 1)
    d = n - w - b
    ends: Dict[str, int] = {}
    for r in res:
        ends[r["why"]] = ends.get(r["why"], 0) + 1
    errors = sum(c for k, c in ends.items() if k.startswith("error"))
    forced = sum(ends.get(k, 0) for k in ("move limit", "no progress", "repetition"))
    return {"games": n, "white": w, "draw": d, "black": b, "avg_plies": round(sum(r["plies"] for r in res) / max(1, n), 1),
            "branch": round(sum(r["branch"] for r in res) / max(1, n), 1), "ends": ends, "errors": errors,
            "white_pct": round(100.0 * (w + 0.5 * d) / max(1, n), 1), "draw_pct": round(100.0 * d / max(1, n), 1),
            "stalled_pct": round(100.0 * forced / max(1, n), 1)}


def skill_check(spec: dict, games: int, pool, seed: int = 0) -> float:
    """Depth 3 against depth 1, colours swapped: how often the deeper search scores. 50 = skill does not matter."""
    jobs = []
    for i in range(games):
        jobs.append((spec, seed * 7919 + i, 3 if i % 2 == 0 else 1, 1 if i % 2 == 0 else 3))
    res = pool.map(_job, jobs) if pool else [_job(j) for j in jobs]
    pts = 0.0
    for i, r in enumerate(res):
        deep = 0 if i % 2 == 0 else 1
        pts += 1.0 if r["winner"] == deep else 0.5 if r["winner"] is None else 0.0
    return round(100.0 * pts / max(1, len(res)), 1)


def badness(st: dict) -> float:
    """Lower is better: far from even, drawish, endless or broken games all count against a variant."""
    imbalance = abs(st["white_pct"] - 50.0) / 50.0
    pen = imbalance * 2.0
    pen += max(0.0, st["draw_pct"] - 35.0) / 65.0
    pen += max(0.0, st["stalled_pct"] - 10.0) / 90.0 * 1.5
    pen += 0.4 if st["avg_plies"] < 24 else 0.0
    pen += st["errors"] * 5.0 / max(1, st["games"])
    return round(pen, 4)


def playable(st: dict, skill: Optional[float]) -> bool:
    return (abs(st["white_pct"] - 50.0) <= 8.0 and st["draw_pct"] <= 45.0 and st["stalled_pct"] <= 18.0 and st["errors"] == 0
            and 24 <= st["avg_plies"] <= 190 and (skill is None or skill >= 62.0))


# ------------------------------------------------------------------ balancing
def mutations(spec: dict, rng: random.Random, white_too_strong: bool, n: int = 3) -> List[dict]:
    """Variants of `spec` nudged toward balance: the stronger side loses something, or the weaker side gains something."""
    out = []
    rows = spec["setup"].split("/")
    h, w = spec["h"], spec["w"]
    for _ in range(n):
        s = json.loads(json.dumps(spec))
        r = [list(x) for x in rows]
        strong_is_white = white_too_strong
        kind = rng.choice(["nerf", "boost", "pawn", "pawn", "rule"])
        back_s, back_w = (0, h - 1) if strong_is_white else (h - 1, 0)          # (row index of stronger back rank, weaker)
        top = lambda y: h - 1 - y                                               # display row -> rank
        if kind in ("nerf", "boost"):
            # row 0 of the setup text is Black's back rank
            strong_row = (h - 1) if strong_is_white else 0
            weak_row = 0 if strong_is_white else (h - 1)
            row = strong_row if kind == "nerf" else weak_row
            cells = [x for x in range(w) if r[row][x].upper() in SWAPPABLE]
            if not cells:
                continue
            x = rng.choice(cells)
            cur = r[row][x].upper()
            pool = [c for c in SWAPPABLE if (WORTH[c] < WORTH[cur] * 0.95 if kind == "nerf" else WORTH[c] > WORTH[cur] * 1.05) and WORTH[c] <= WORTH[cur] * 2.2 and WORTH[c] >= WORTH[cur] * 0.45]
            if not pool:
                continue
            new = rng.choice(pool)
            r[row][x] = new if r[row][x].isupper() else new.lower()
        elif kind == "pawn":
            row = (h - 2) if strong_is_white else 1                              # the stronger side's pawn row (white pawns sit in text row h-2)
            cells = [x for x in range(w) if r[row][x] in "Pp"]
            if len(cells) <= w // 2:
                continue
            r[row][rng.choice(cells)] = "."
        else:
            s["rules"]["double_step"] = not s["rules"].get("double_step", True)
        s["setup"] = "/".join("".join(x) for x in r)
        promo = [c for c in dict.fromkeys(c.upper() for c in s["setup"] if c.isalpha()) if c not in "KP"]
        s["rules"]["promo"] = "".join(sorted(promo, key=lambda c: -WORTH[c]))[:6] or "Q"
        s["desc"] = describe(s)
        out.append(s)
    return out


def balance(spec: dict, games: int, rounds: int, pool, rng: random.Random, log=lambda *a: None) -> dict:
    best = spec
    best_st = evaluate(best, games, pool, rng.randrange(10 ** 6))
    best["stats"] = best_st
    for rd in range(rounds):
        log(f"  {spec['name']}: round {rd + 1}/{rounds}: White {best_st['white_pct']}%, draws {best_st['draw_pct']}%")
        if badness(best_st) < 0.12:
            break
        kids = mutations(best, rng, best_st["white_pct"] > 50.0, n=2)
        for k in kids:
            if not valid_start(k):
                continue
            st = evaluate(k, games, pool, rng.randrange(10 ** 6))
            if badness(st) < badness(best_st) - 0.01:
                k["stats"] = st
                best, best_st = k, st
    return best


# ------------------------------------------------------------------ the library on disk
def save_variant(spec: dict, out_dir: str) -> str:
    os.makedirs(out_dir, exist_ok=True)
    slug = "".join(c.lower() if c.isalnum() else "-" for c in spec["name"]).strip("-")
    spec["id"] = slug
    path = os.path.join(out_dir, slug + ".json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(spec, f, indent=1)
    return path


def load_all(*dirs: str) -> List[dict]:
    out = []
    for d in dirs:
        if not os.path.isdir(d):
            continue
        for fn in sorted(os.listdir(d)):
            if fn.endswith(".json") and not fn.startswith("_"):      # _progress.json is the designer's notebook, not a variant
                try:
                    with open(os.path.join(d, fn), encoding="utf-8") as f:
                        s = json.load(f)
                    if not isinstance(s, dict) or not s.get("setup") or not s.get("w") or not s.get("h"):
                        continue
                    s.setdefault("id", fn[:-5])
                    out.append(s)
                except (OSError, ValueError):
                    pass
    return out


def design(count: int, games: int, rounds: int, out_dir: str, workers: int = 0, seed: Optional[int] = None,
           progress: Optional[str] = None, kinds: Optional[List[str]] = None, existing: Optional[set] = None) -> List[dict]:
    rng = random.Random(seed if seed is not None else int(time.time()))
    used = set(existing or ())
    workers = workers or max(1, (os.cpu_count() or 2) - 1)
    pool = mp.Pool(workers) if workers > 1 else None
    made: List[dict] = []
    t0 = time.time()
    state = {"phase": "starting", "made": 0, "count": count, "tried": 0, "log": [], "done": False, "started": t0}

    def write():
        if progress:
            tmp = progress + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(state, f)
            os.replace(tmp, progress)

    def log(msg):
        state["log"] = (state["log"] + [msg])[-12:]
        write()
        print(msg, flush=True)

    try:
        attempts = 0
        while len(made) < count and attempts < count * 8:
            attempts += 1
            state["tried"] = attempts
            kind = (kinds[len(made) % len(kinds)] if kinds else None)
            spec = random_candidate(rng, used, force=kind)
            if not valid_start(spec):
                continue
            state["phase"] = f"designing {len(made) + 1} of {count}: {spec['name']}"
            log(f"candidate {attempts}: {spec['name']} ({spec['w']}x{spec['h']})")
            spec = balance(spec, games, rounds, pool, rng, log)
            st = spec["stats"]
            skill = skill_check(spec, 12, pool, rng.randrange(10 ** 6))
            st["skill"] = skill
            spec["balance"] = round(100.0 - 100.0 * min(1.0, badness(st) / 2.0), 1)
            ok = playable(st, skill)
            log(f"  -> White {st['white_pct']}%, draws {st['draw_pct']}%, {st['avg_plies']} plies, skill {skill}: {'kept' if ok else 'dropped'}")
            if ok:
                spec["made"] = time.strftime("%Y-%m-%d")
                save_variant(spec, out_dir)
                made.append(spec)
                state["made"] = len(made)
            write()
    finally:
        if pool:
            pool.close()
            pool.join()
        state.update({"phase": "done", "done": True, "seconds": round(time.time() - t0)})
        write()
    return made


def main():
    ap = argparse.ArgumentParser(description="Design and balance chess variants by self-play")
    ap.add_argument("cmd", choices=["design", "eval"])
    ap.add_argument("--count", type=int, default=4)
    ap.add_argument("--games", type=int, default=60, help="self-play games per version of a candidate")
    ap.add_argument("--rounds", type=int, default=3, help="balancing rounds")
    ap.add_argument("--out", default=os.path.join("data", "variants"))
    ap.add_argument("--workers", type=int, default=0)
    ap.add_argument("--seed", type=int, default=None)
    ap.add_argument("--progress", default=None)
    ap.add_argument("--kinds", default="", help="comma list: mate,hill,race,checks,regicide,extinct,giveaway")
    ap.add_argument("--file", default="")
    a = ap.parse_args()
    if a.cmd == "eval":
        spec = json.load(open(a.file, encoding="utf-8"))
        pool = mp.Pool(a.workers or max(1, (os.cpu_count() or 2) - 1))
        print(json.dumps(evaluate(spec, a.games, pool, 1), indent=1))
        return
    ex = {s["name"] for s in load_all(a.out, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "variants"))}
    design(a.count, a.games, a.rounds, a.out, a.workers, a.seed, a.progress, [k for k in a.kinds.split(",") if k] or None, ex)


if __name__ == "__main__":
    main()
