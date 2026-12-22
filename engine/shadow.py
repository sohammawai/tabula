"""
engine/shadow.py -- Shadow: a bot that plays like you.

It learns from your own games: the ones you played in Tabula (data/played/games.jsonl, plus the page's
history) and, if you give a username, your public games on chess.com or Lichess.

1. YOUR OPENINGS. Every position where it was your move in the first 15 moves goes into a book with the
   moves you chose and how often. In a position you have been in before, Shadow plays what you played,
   as often as you played it.

2. YOUR LEVEL. Maia (engine/maia.py) gives the odds that a player of each rating plays each move. The
   rating whose odds best explain your moves (most likely, over your positions after move 5) is the level
   Shadow plays at, mistakes included.

3. YOUR HABITS. On top of Maia's odds at that rating, Shadow leans towards the kinds of move you choose
   more often than other players of your rating, and away from those you avoid: captures, trades,
   recaptures, checks, castling, pawn moves and wing pawns, queen, king, minor-piece and rook moves,
   going forward and going back. One weight per kind, fitted to your moves by maximum likelihood (with a
   little shrinkage, so a habit needs real evidence):

       p_shadow(move) ~ p_maia(move at your rating) * exp(sum of weight[kind] for the kinds it is)

4. HOW ALIKE. Before the final fit, Shadow is built from four fifths of your games and asked to guess
   your moves in the other fifth. The share it gets exactly right (its first choice is the move you
   played) is reported next to plain Maia at the same rating, so you can see what the book and the
   habits add. The model is then refitted on all the games.

The profile is kept in data/shadow/profile.json; Maia's odds for your positions are cached in
data/shadow/cache.pkl, so rebuilding after a new game only looks at the new positions.
"""
from __future__ import annotations

import hashlib
import io
import json
import math
import os
import pickle
import random
import threading
import time
import urllib.parse
import urllib.request
from typing import Dict, List, Optional

import chess
import chess.pgn
import numpy as np

import config

DIR = os.path.join(config.DATA_DIR, "shadow")
PROFILE = os.path.join(DIR, "profile.json")
ONLINE = os.path.join(DIR, "online.jsonl")
CACHE = os.path.join(DIR, "cache.pkl")
BOOK_MOVES = 15                 # the book covers your first 15 moves
STYLE_FROM = 10                 # habits and level are judged from ply 10 on (after the opening's main moves)
RATING_GRID = list(range(800, 2101, 50))
KINDS = ["capture", "trade", "recapture", "check", "castle", "pawn", "wing", "queen", "king", "minor", "rook",
         "forward", "back"]
SHRINK = 3.0                    # L2 penalty: how much evidence a habit needs
VAL = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9, chess.KING: 0}
UA = "Tabula chess app (a local program that reads one player's public games for their own practice bot)"


# ------------------------------------------------------------------ positions and kinds of move
def key(board: chess.Board) -> str:
    """The position without the move counters (the same position reached by another order is the same)."""
    return board.epd()


def kinds(board: chess.Board, mv: chess.Move) -> np.ndarray:
    """Which kinds of move this is (0/1 for each of KINDS)."""
    f = np.zeros(len(KINDS), np.float32)
    piece = board.piece_at(mv.from_square)
    if piece is None:
        return f
    pt, me = piece.piece_type, piece.color
    cap = board.is_capture(mv)
    castle = board.is_castling(mv)
    if cap:
        f[0] = 1
        victim = board.piece_at(mv.to_square)
        v = VAL[victim.piece_type] if victim else 1          # en passant takes a pawn
        if v == VAL[pt] and pt != chess.PAWN or (pt == chess.PAWN and v == 1 and board.is_attacked_by(not me, mv.to_square)):
            f[1] = 1                                          # like for like
        if board.move_stack:
            last = board.peek()
            if last.to_square == mv.to_square:
                f[2] = 1                                      # taking back on the square just taken on
    if board.gives_check(mv):
        f[3] = 1
    if castle:
        f[4] = 1
        return f
    if pt == chess.PAWN:
        f[5] = 1
        if chess.square_file(mv.from_square) in (0, 1, 6, 7):
            f[6] = 1
    elif pt == chess.QUEEN:
        f[7] = 1
    elif pt == chess.KING:
        f[8] = 1
    elif pt in (chess.KNIGHT, chess.BISHOP):
        f[9] = 1
    elif pt == chess.ROOK:
        f[10] = 1
    if pt != chess.PAWN:
        d = chess.square_rank(mv.to_square) - chess.square_rank(mv.from_square)
        d = d if me == chess.WHITE else -d
        if d > 0:
            f[11] = 1
        elif d < 0:
            f[12] = 1
    return f


# ------------------------------------------------------------------ games
def _read_jsonl(path: str) -> List[dict]:
    out = []
    try:
        with open(path, encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if line:
                    try:
                        out.append(json.loads(line))
                    except ValueError:
                        pass
    except OSError:
        pass
    return out


def _gkey(g: dict) -> str:
    return hashlib.sha1(((g.get("startFen") or "") + " ".join(g.get("moves") or [])).encode()).hexdigest()[:16]


def tabula_games() -> List[dict]:
    """Your finished games in Tabula (the server's log and the page's history, as Nemesis keeps them)."""
    from engine import nemesis as NEM
    out = []
    for g in NEM.all_games():
        c = NEM.human_colour(g)
        if c:
            out.append({"human": c, "startFen": g.get("startFen") or chess.STARTING_FEN, "moves": g.get("moves") or [],
                        "result": g.get("result"), "date": g.get("date") or g.get("id"), "source": "tabula"})
    return out


def online_games() -> List[dict]:
    return _read_jsonl(ONLINE)


def online_allowed(what: str) -> bool:
    """Whether imported games feed this part (Menu, Import games: shadow / nemesis). Yes unless switched off."""
    try:
        with open(os.path.join(config.DATA_DIR, "imported", "settings.json"), encoding="utf-8") as fh:
            return bool(json.load(fh).get(what, True))
    except (OSError, ValueError):
        return True


def all_games(online: bool = True) -> List[dict]:
    seen, out = set(), []
    for g in tabula_games() + (online_games() if online else []):
        k = _gkey(g)
        if k not in seen and len(g.get("moves") or []) >= 10:
            seen.add(k)
            out.append(g)
    return out


def _get(url: str, accept: str = "application/json", timeout: float = 25.0) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": accept})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def _from_pgn(text: str, user: str, source: str) -> Optional[dict]:
    game = chess.pgn.read_game(io.StringIO(text))
    return _from_game(game, user, source) if game is not None else None


def speed_of(tc: Optional[str]) -> str:
    """bullet / blitz / rapid / classical / daily, from a PGN TimeControl such as "180+2" (Lichess's own rule:
    estimated duration = base + 40 x increment)."""
    tc = (tc or "").strip()
    if not tc or tc == "-" or "/" in tc:
        return "daily"
    try:
        base, _, inc = tc.partition("+")
        t = float(base) + 40 * float(inc or 0)
    except ValueError:
        return "daily"
    return "bullet" if t < 180 else "blitz" if t < 480 else "rapid" if t < 1500 else "classical"


def _from_game(game, user: str, source: str) -> Optional[dict]:
    h = game.headers
    if (h.get("Variant") or "Standard").lower() not in ("standard", "chess", "from position"):
        return None
    w, b = (h.get("White") or "").lower(), (h.get("Black") or "").lower()
    human = "w" if w == user.lower() else "b" if b == user.lower() else None
    if human is None:
        return None
    board = game.board()
    start = board.fen()
    moves = []
    for mv in game.mainline_moves():
        moves.append(mv.uci())
    me, opp = ("White", "Black") if human == "w" else ("Black", "White")
    def num(x):
        try:
            return int(x)
        except (TypeError, ValueError):
            return None
    return {"human": human, "startFen": start, "moves": moves, "result": h.get("Result"), "source": source,
            "date": h.get("UTCDate") or h.get("Date"), "tc": h.get("TimeControl"), "speed": speed_of(h.get("TimeControl")),
            "opp": h.get(opp) or "", "oppRating": num(h.get(opp + "Elo")), "myRating": num(h.get(me + "Elo")),
            "opening": h.get("Opening") or "", "url": h.get("Link") or h.get("Site") or ""}


def fetch_chesscom(user: str, limit: int = 300, progress=None, speeds=None) -> List[dict]:
    """Your most recent standard games from chess.com's public API (newest month first). speeds: a set of
    bullet / blitz / rapid / daily to keep (None: all)."""
    user = user.strip()
    base = "https://api.chess.com/pub/player/" + urllib.parse.quote(user.lower())
    months = json.loads(_get(base + "/games/archives")).get("archives") or []
    out = []
    for url in reversed(months):
        data = json.loads(_get(url)).get("games") or []
        for g in reversed(data):
            if g.get("rules") != "chess" or not g.get("pgn"):
                continue
            if speeds and (g.get("time_class") or "") not in speeds:
                continue
            x = _from_pgn(g["pgn"], user, "chess.com")
            if x and len(x["moves"]) >= 10:
                out.append(x)
            if len(out) >= limit:
                return out
        if progress:
            progress(len(out))
    return out


def fetch_lichess(user: str, limit: int = 300, progress=None, speeds=None) -> List[dict]:
    """Your most recent standard games from Lichess's public API. speeds: as for chess.com (daily = correspondence)."""
    user = user.strip()
    PERF = {"bullet": "ultraBullet,bullet", "blitz": "blitz", "rapid": "rapid", "classical": "classical", "daily": "correspondence"}
    perf = ",".join(PERF[s] for s in PERF if not speeds or s in speeds) or "blitz"
    url = (f"https://lichess.org/api/games/user/{urllib.parse.quote(user)}?max={int(limit)}&perfType="
           f"{perf}&moves=true&tags=true&clocks=false&evals=false&opening=true")
    text = _get(url, accept="application/x-chess-pgn", timeout=90).decode("utf-8", "replace")
    out = []
    stream = io.StringIO(text)
    while True:
        game = chess.pgn.read_game(stream)
        if game is None:
            break
        x = _from_game(game, user, "lichess")
        if x and len(x["moves"]) >= 10:
            out.append(x)
    if progress:
        progress(len(out))
    return out[:limit]


def save_online(games: List[dict], source: str) -> int:
    """Replace the stored games from this site with these."""
    os.makedirs(DIR, exist_ok=True)
    keep = [g for g in online_games() if g.get("source") != source]
    with open(ONLINE, "w", encoding="utf-8") as fh:
        for g in keep + games:
            fh.write(json.dumps(g) + "\n")
    return len(games)


# ------------------------------------------------------------------ positions you moved in
def positions(games: List[dict]):
    """[(game index, ply, board before your move, your move)] over your moves."""
    out = []
    for gi, g in enumerate(games):
        try:
            board = chess.Board(g.get("startFen") or chess.STARTING_FEN)
        except ValueError:
            continue
        me = chess.WHITE if g["human"] == "w" else chess.BLACK
        for ply, u in enumerate(g.get("moves") or []):
            try:
                mv = chess.Move.from_uci(u)
            except ValueError:
                break
            if mv not in board.legal_moves:
                break
            if board.turn == me and board.legal_moves.count() > 1:
                out.append((gi, ply, board.copy(stack=1), mv))
            board.push(mv)
    return out


class Cache:
    """Maia's odds for positions already seen, per band (so a rebuild only runs the network on new ones)."""
    def __init__(self):
        self.d: Dict[str, Dict[int, Dict[str, float]]] = {}
        try:
            with open(CACHE, "rb") as fh:
                self.d = pickle.load(fh)
        except Exception:
            self.d = {}

    def need(self, boards, bands, stop=None, progress=None, chunk=48):
        from engine import maia
        todo = {}
        for b in boards:
            k = key(b)
            have = self.d.get(k, {})
            miss = tuple(r for r in bands if r not in have)
            if miss:
                todo.setdefault(miss, {})[k] = b
        done = 0
        total = sum(len(v) for v in todo.values())
        for miss, group in todo.items():
            items = list(group.items())
            for i in range(0, len(items), chunk):
                if stop and stop():
                    return False
                part = items[i:i + chunk]
                res = maia.policies_batch([b for _, b in part], list(miss))
                for (k, _), pol in zip(part, res):
                    slot = self.d.setdefault(k, {})
                    for r, p in pol.items():
                        slot[r] = {m.uci(): round(float(v), 6) for m, v in p.items()}
                done += len(part)
                if progress:
                    progress(done, total)
        return True

    def pol(self, board, band) -> Dict[str, float]:
        return self.d.get(key(board), {}).get(band, {})

    def save(self):
        os.makedirs(DIR, exist_ok=True)
        tmp = CACHE + ".tmp"
        with open(tmp, "wb") as fh:
            pickle.dump(self.d, fh, protocol=pickle.HIGHEST_PROTOCOL)
        os.replace(tmp, CACHE)


def bands_for(rating: float, have) -> List[int]:
    rs = sorted(have)
    if rating <= rs[0]:
        return [rs[0]]
    if rating >= rs[-1]:
        return [rs[-1]]
    a = max(r for r in rs if r <= rating)
    b = min(r for r in rs if r > rating)
    return [a] if a == rating else [a, b]


def mixed(cache: Cache, board, rating: float, bands) -> Dict[chess.Move, float]:
    from engine import maia
    pols = {}
    for r in bands_for(rating, bands):
        p = cache.pol(board, r)
        if p:
            pols[r] = {chess.Move.from_uci(u): v for u, v in p.items()}
    return maia.mix(pols, rating) if pols else {}


# ------------------------------------------------------------------ the fit
def book_of(games: List[dict], pos) -> Dict[str, Dict[str, int]]:
    book: Dict[str, Dict[str, int]] = {}
    for gi, ply, b, mv in pos:
        if b.fullmove_number <= BOOK_MOVES:
            slot = book.setdefault(key(b), {})
            slot[mv.uci()] = slot.get(mv.uci(), 0) + 1
    return book


def fit_rating(cache: Cache, pos, bands) -> float:
    """The rating whose Maia odds give your moves the highest likelihood (judged on 1-in-k positions)."""
    best, best_ll = 1500, -1e18
    for R in RATING_GRID:
        ll = 0.0
        for gi, ply, b, mv in pos:
            q = mixed(cache, b, R, bands)
            ll += math.log(max(q.get(mv, 0.0), 1e-6))
        if ll > best_ll:
            best, best_ll = R, ll
    return float(best)


def _design(cache: Cache, pos, rating, bands):
    """For each position: (log Maia odds of the legal moves, their kinds, index of your move)."""
    rows = []
    for gi, ply, b, mv in pos:
        q = mixed(cache, b, rating, bands)
        if not q or mv not in q:
            continue
        moves = list(q)
        lp = np.log(np.maximum(np.array([q[m] for m in moves]), 1e-7))
        F = np.stack([kinds(b, m) for m in moves])
        rows.append((lp, F, moves.index(mv)))
    return rows


def fit_weights(rows, iters: int = 200) -> np.ndarray:
    """Maximum likelihood with shrinkage, by gradient ascent with a step that halves when it overshoots."""
    k = len(KINDS)
    if not rows:
        return np.zeros(k)
    n, M = len(rows), max(len(r[0]) for r in rows)
    LP = np.full((n, M), -1e9)
    F = np.zeros((n, M, k))
    Y = np.zeros(n, int)
    for i, (lp, f, y) in enumerate(rows):
        LP[i, :len(lp)] = lp
        F[i, :len(lp)] = f
        Y[i] = y
    FY = F[np.arange(n), Y]

    def obj(w):
        z = LP + F @ w
        top = z.max(1, keepdims=True)
        lse = top[:, 0] + np.log(np.exp(z - top).sum(1))
        ll = (z[np.arange(n), Y] - lse).sum()
        p = np.exp(z - lse[:, None])
        grad = (FY - np.einsum("nm,nmk->nk", p, F)).sum(0)
        return ll - SHRINK * (w @ w), grad - 2 * SHRINK * w

    w = np.zeros(k)
    f0, g = obj(w)
    step = 1.0 / n
    for _ in range(iters):
        while True:
            w1 = w + step * g
            f1, g1 = obj(w1)
            if f1 >= f0 or step < 1e-9:
                break
            step *= 0.5
        if f1 - f0 < 1e-6:
            w, f0, g = w1, f1, g1
            break
        w, f0, g = w1, f1, g1
        step *= 1.5
    return w


def habits(rows, w) -> List[dict]:
    """How often you play each kind of move, against what Maia expects of players of your rating."""
    k = len(KINDS)
    seen, expect = np.zeros(k), np.zeros(k)
    for lp, F, y in rows:
        p = np.exp(lp - lp.max())
        p /= p.sum()
        seen += F[y]
        expect += p @ F
    out = []
    for i, name in enumerate(KINDS):
        if expect[i] < 3:
            continue
        out.append({"kind": name, "you": int(seen[i]), "expected": round(float(expect[i]), 1),
                    "ratio": round(float(seen[i] / expect[i]), 2), "weight": round(float(w[i]), 3)})
    out.sort(key=lambda h: -abs(math.log(max(h["ratio"], 0.05))))
    return out


def openings(book, games) -> dict:
    """Your first moves as White and your answers to 1.e4, 1.d4 and the rest as Black."""
    def share(board):
        slot = book.get(key(board), {})
        tot = sum(slot.values())
        if not tot:
            return None
        u, n = max(slot.items(), key=lambda kv: kv[1])
        return {"san": board.san(chess.Move.from_uci(u)), "share": round(n / tot, 2), "games": tot,
                "all": sorted(({"san": board.san(chess.Move.from_uci(x)), "n": c} for x, c in slot.items()), key=lambda d: -d["n"])[:4]}
    start = chess.Board()
    out = {"white": share(start), "black": []}
    for first in ("e2e4", "d2d4", "c2c4", "g1f3"):
        b = start.copy()
        b.push_uci(first)
        s = share(b)
        if s:
            out["black"].append({"vs": start.san(chess.Move.from_uci(first)), **s})
    return out


def predict(model: dict, cache: Cache, b: chess.Board, bands) -> Optional[chess.Move]:
    """Shadow's first choice in this position (for measuring how alike it is)."""
    if b.fullmove_number <= BOOK_MOVES:
        slot = model["book"].get(key(b))
        if slot:
            return chess.Move.from_uci(max(slot.items(), key=lambda kv: kv[1])[0])
    q = mixed(cache, b, model["rating"], bands)
    if not q:
        return None
    w = np.array(model["w"])
    return max(q, key=lambda m: math.log(max(q[m], 1e-7)) + float(kinds(b, m) @ w))


def build(games: List[dict], stop=None, progress=None) -> dict:
    from engine import maia
    bands = maia.available()
    if not bands:
        raise RuntimeError("Maia is not installed (python scripts/get_maia.py)")
    t0 = time.time()
    pos = positions(games)
    if len(pos) < 60:
        raise ValueError(f"Shadow needs more of your games: it found {len(pos)} of your moves, and needs at least 60.")
    style = [p for p in pos if p[1] >= STYLE_FROM]
    rnd = random.Random(7)
    sample = rnd.sample(style, min(len(style), 500))
    cache = Cache()
    say = progress or (lambda *a: None)
    # 1. the level: every band on a sample of your positions
    say("level", 0, 1)
    if not cache.need([p[2] for p in sample], bands, stop, lambda d, t: say("level", d, t)):
        return {}
    rating = fit_rating(cache, sample, bands)
    # 2. Maia's odds at that level for all your positions (the two bands either side)
    near = bands_for(rating, bands)
    if not cache.need([p[2] for p in style], near, stop, lambda d, t: say("odds", d, t)):
        return {}
    cache.save()
    say("habits", 0, 1)
    # 3. how alike: fit on four fifths of the games, guess the other fifth
    test_games = {i for i in range(len(games)) if int(_gkey(games[i]), 16) % 5 == 0}
    train = [p for p in pos if p[0] not in test_games]
    test = [p for p in pos if p[0] in test_games]
    alike = None
    if len(test) >= 40 and len(train) >= 60:
        tr_rows = _design(cache, [p for p in train if p[1] >= STYLE_FROM], rating, bands)
        m = {"book": book_of(games, train), "rating": rating, "w": fit_weights(tr_rows).tolist()}
        plain = {"book": {}, "rating": rating, "w": [0.0] * len(KINDS)}
        test_style = [p for p in test if p[1] >= STYLE_FROM]
        if not cache.need([p[2] for p in test], near, stop):
            return {}
        hit = sum(1 for _, _, b, mv in test if predict(m, cache, b, bands) == mv)
        base = sum(1 for _, _, b, mv in test if predict(plain, cache, b, bands) == mv)
        hit_s = sum(1 for _, _, b, mv in test_style if predict(m, cache, b, bands) == mv)
        base_s = sum(1 for _, _, b, mv in test_style if predict(plain, cache, b, bands) == mv)
        alike = {"moves": len(test), "shadow": round(hit / len(test), 3), "maia": round(base / len(test), 3),
                 "after_opening": {"moves": len(test_style), "shadow": round(hit_s / max(1, len(test_style)), 3),
                                   "maia": round(base_s / max(1, len(test_style)), 3)}}
    else:
        if not cache.need([p[2] for p in pos], near, stop):
            return {}
    # 4. the final model, on all the games
    rows = _design(cache, style, rating, bands)
    w = fit_weights(rows)
    book = book_of(games, pos)
    srcs: Dict[str, int] = {}
    for g in games:
        srcs[g.get("source") or "tabula"] = srcs.get(g.get("source") or "tabula", 0) + 1
    score = {"w": 0, "d": 0, "l": 0}
    for g in games:
        r = g.get("result")
        if r in ("1-0", "0-1"):
            score["w" if (r == "1-0") == (g["human"] == "w") else "l"] += 1
        elif r == "1/2-1/2":
            score["d"] += 1
    prof = {
        "version": 1, "built": int(time.time()), "seconds": round(time.time() - t0, 1),
        "games": len(games), "sources": srcs, "moves": len(pos), "score": score,
        "rating": rating, "w": [round(float(x), 4) for x in w], "kinds": KINDS,
        "book": book, "book_positions": len(book),
        "habits": habits(rows, w), "openings": openings(book, games), "alike": alike,
    }
    os.makedirs(DIR, exist_ok=True)
    tmp = PROFILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(prof, fh)
    os.replace(tmp, PROFILE)
    _PROF["mtime"] = None
    return prof


_PROF = {"mtime": None, "data": None}


def profile() -> Optional[dict]:
    try:
        m = os.path.getmtime(PROFILE)
    except OSError:
        return None
    if _PROF["mtime"] != m:
        try:
            with open(PROFILE, encoding="utf-8") as fh:
                _PROF["data"] = json.load(fh)
            _PROF["mtime"] = m
        except Exception:
            return None
    return _PROF["data"]


def summary(p: Optional[dict]) -> Optional[dict]:
    """The profile without the book (for the page)."""
    if not p:
        return None
    return {k: v for k, v in p.items() if k != "book"}


def forget():
    for f in (PROFILE, ONLINE, CACHE):
        try:
            os.remove(f)
        except OSError:
            pass
    _PROF.update(mtime=None, data=None)


# ------------------------------------------------------------------ building in the background
class Builder:
    def __init__(self):
        self.lock = threading.Lock()
        self.state = {"busy": False, "stage": None, "done": 0, "total": 0, "error": None, "note": None}
        self._stop = False

    def snapshot(self) -> dict:
        with self.lock:
            return dict(self.state)

    def _set(self, **kw):
        with self.lock:
            self.state.update(kw)

    def cancel(self):
        self._stop = True

    def start(self, chesscom: str = "", lichess: str = "", limit: int = 300) -> dict:
        with self.lock:
            if self.state["busy"]:
                return dict(self.state)
            self.state.update(busy=True, stage="games", done=0, total=0, error=None, note=None)
        self._stop = False
        threading.Thread(target=self._run, args=(chesscom, lichess, limit), daemon=True).start()
        return self.snapshot()

    def _run(self, chesscom, lichess, limit):
        try:
            notes = []
            if chesscom:
                self._set(stage="chess.com", done=0, total=limit)
                try:
                    got = fetch_chesscom(chesscom, limit, lambda n: self._set(done=n))
                    save_online(got, "chess.com")
                    notes.append(f"{len(got)} games from chess.com")
                except Exception as e:
                    notes.append(f"chess.com: {_why(e, chesscom)}")
            if lichess:
                self._set(stage="lichess", done=0, total=limit)
                try:
                    got = fetch_lichess(lichess, limit, lambda n: self._set(done=n))
                    save_online(got, "lichess")
                    notes.append(f"{len(got)} games from Lichess")
                except Exception as e:
                    notes.append(f"Lichess: {_why(e, lichess)}")
            games = all_games(online=online_allowed("shadow"))
            self._set(note="; ".join(notes) or None)
            build(games, stop=lambda: self._stop,
                  progress=lambda stage, d, t: self._set(stage=stage, done=d, total=t))
            self._set(busy=False, stage="ready" if not self._stop else "stopped")
        except Exception as e:
            self._set(busy=False, stage="error", error=str(e))


def _why(e: Exception, user: str) -> str:
    import urllib.error
    if isinstance(e, urllib.error.HTTPError) and e.code == 404:
        return f"no player called {user}"
    if isinstance(e, urllib.error.URLError):
        return "could not reach the site"
    return str(e)


# ------------------------------------------------------------------ playing
def odds(board: chess.Board, pols_all: Dict[int, Dict[chess.Move, float]], prof: dict) -> Dict[chess.Move, float]:
    """Shadow's odds for every legal move here: your book first, else Maia at your level leaning your way."""
    from engine import maia
    if board.fullmove_number <= BOOK_MOVES:
        slot = (prof.get("book") or {}).get(key(board))
        if slot:
            q = {}
            for u, n in slot.items():
                mv = chess.Move.from_uci(u)
                if mv in board.legal_moves:
                    q[mv] = float(n)
            if q:
                t = sum(q.values())
                return {m: v / t for m, v in q.items()}
    q = maia.mix(pols_all, float(prof.get("rating") or 1500))
    w = np.array(prof.get("w") or [0.0] * len(KINDS))
    out = {}
    for m, v in q.items():
        if m in board.legal_moves:
            out[m] = math.log(max(v, 1e-7)) + float(kinds(board, m) @ w)
    if not out:
        return {}
    top = max(out.values())
    z = {m: math.exp(v - top) for m, v in out.items()}
    t = sum(z.values())
    return {m: v / t for m, v in z.items()}


def in_book(board: chess.Board, prof: dict) -> int:
    if board.fullmove_number > BOOK_MOVES:
        return 0
    return sum(((prof.get("book") or {}).get(key(board)) or {}).values())
