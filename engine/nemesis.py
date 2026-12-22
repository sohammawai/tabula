"""
engine/nemesis.py -- Nemesis: an opponent built from your own games.

1. STUDY. Every game you finish against a bot is logged (engine/learn.py, data/played/games.jsonl; the
   page can send its own history too). Stockfish goes over each of YOUR moves: the best move, what yours
   cost in expected score (win% + draw%/2, side to move), and what the position was like when you chose
   it -- the phase, queens on or off, open or closed, kings on opposite wings, your king under fire, how
   sharp it was, who was ahead -- and, for each mistake, what kind it was (a piece left hanging, a tactic
   missed, a mate allowed, an attack on your king, endgame technique, or positional). Studied games are
   kept in data/nemesis/study.jsonl, so each game is studied once.

2. PROFILE. The study, summed up (profile()): your accuracy; the points you lose in each kind of position
   compared with your average (shrunk toward the average when there are few moves, so one bad game is not
   a "weakness"); your results in each opening; your kinds of mistakes and the costliest positions; and
   the opening positions where you went wrong, move by move from the start.

3. THE BOT (choose()). Nemesis plays either at full Stockfish strength or like a human of a set rating
   (Maia, engine/maia.py), and either way it steers:
     memory    in the opening it repeats the moves that once led you into a position you got wrong,
               while that costs it at most a little (it tells you so when you get there);
     openings  from the opening lines, it picks the one where you have scored worst;
     targets   among moves as good as the best (full strength) or among a human's likely moves, it
               prefers those that lead to the kinds of positions where you lose the most points:
               trading queens, simplifying, closing or opening the centre, attacking your king, keeping
               it sharp or calm -- whatever your games show.
   How much it may give up for that is the "ruthlessness" setting; at full strength it never gives up
   more than a fraction of a percent per move, checked by a search of its own (as the personalities do).
   A move is judged by where Stockfish's line from it leads (PLAN plies): a queen trade is offered first,
   taken later. At human strength the targets only reshuffle odds among moves about equally good (tilt()),
   so the bot keeps exactly a real player's rate of mistakes.

Tested on a simulated player with a planted weakness (a human-like 1500 that plays like an 1100 once the
queens are off; Maia, sampled). After 64 of its games the profile put "queens off the board" first (x1.93,
endgames next). Nemesis at the player's strength ("Focused"), 80 games: 33% of the player's moves in queenless
positions (25% without targeting), 0.10 points per steered move, score 70% (the same bot without targeting:
64.5% over 100 games; within the noise at this size). An earlier version that tilted all of a human's odds,
good moves and bad, toward its targets scored worse than no targeting: it boosted careless captures.
"""
import asyncio
import hashlib
import json
import math
import os
import random
import threading
import time
from typing import Dict, List, Optional

import chess
import chess.engine

import config
from engine.brilliant import PV
from engine.styles import (_danger, _exp, _locked_pawns, _material, _open_files, _pressure, _queens_traded, _wdl)

DIR = os.path.join(config.DATA_DIR, "nemesis")
STUDY_PATH = os.path.join(DIR, "study.jsonl")
CLIENT_GAMES = os.path.join(DIR, "games_from_page.jsonl")
GAMES_LOG = os.path.join(config.DATA_DIR, "played", "games.jsonl")
NODES = {"quick": 120_000, "thorough": 600_000}
MISTAKE, BLUNDER = 8.0, 20.0           # expected-score loss (points of 100) that counts as a mistake / blunder
MIN_GAMES = 5
SHRINK = 25                             # moves of "your average" every bucket starts with
CONTEST = (5.0, 95.0)                   # expected score of the best move: the game still open
BANDS = (10, 25, 40, 60, 75, 90)


def _band(e: float) -> int:
    return sum(1 for b in BANDS if e >= b)

# ------------------------------------------------------------------ position features (from the mover's side)
LABEL = {
    ("phase", "opening"): "The opening", ("phase", "middlegame"): "The middlegame", ("phase", "endgame"): "The endgame",
    ("queens", "on"): "Queens on the board", ("queens", "off"): "Queens off the board", ("queens", "uneven"): "Only one side has a queen",
    ("structure", "closed"): "Closed centre, locked pawns", ("structure", "open"): "Open lines and files", ("structure", "mixed"): "Half-open positions",
    ("kings", "opposite"): "Kings on opposite wings", ("kings", "same"): "Kings on the same wing",
    ("danger", "fire"): "Your king under fire", ("danger", "safe"): "Your king safe",
    ("material", "ahead"): "When you are ahead", ("material", "behind"): "When you are behind", ("material", "level"): "Material level",
    ("tension", "sharp"): "Sharp positions, captures everywhere", ("tension", "quiet"): "Quiet positions", ("tension", "normal"): "Normal tension",
    ("length", "late"): "After move 40", ("length", "early"): "Before move 40",
}
# the bucket where you lose points -> how Nemesis steers toward it
STEER_FOR = {
    ("queens", "off"): "trade_queens", ("queens", "on"): "keep_queens",
    ("phase", "endgame"): "simplify",
    ("structure", "closed"): "close", ("structure", "open"): "open",
    ("danger", "fire"): "attack_king", ("kings", "opposite"): "attack_king",
    ("tension", "sharp"): "complicate", ("tension", "quiet"): "calm",
    ("material", "ahead"): "swindle",
}
# (the opening is easy for everyone, so the middlegame always looks "worse than usual" beside it, and
# long games are a symptom more than a kind of position: neither is steered toward)
STEER_LABEL = {
    "trade_queens": "Trade queens", "keep_queens": "Keep the queens on", "simplify": "Simplify toward the endgame",
    "keep_pieces": "Keep pieces on, play it long", "close": "Close the centre", "open": "Open lines",
    "attack_king": "Attack your king", "complicate": "Keep it sharp", "calm": "Keep it quiet", "swindle": "Fight on when worse",
}
OPPOSITE = {"trade_queens": "keep_queens", "keep_queens": "trade_queens", "simplify": "keep_pieces", "keep_pieces": "simplify",
            "close": "open", "open": "close", "complicate": "calm", "calm": "complicate"}
MOTIF_LABEL = {"mated": "Allowed a mate", "hung": "Left material hanging", "missed": "Missed a tactic",
               "king": "Let the attack in", "endgame": "Endgame technique", "positional": "Positional"}


def _nonpawn(pos: chess.Board) -> int:
    return sum(PV[p.piece_type] for p in pos.piece_map().values() if p.piece_type not in (chess.PAWN, chess.KING))


def _captures(pos: chess.Board) -> int:
    """Captures available to both sides: a measure of how sharp the position is."""
    n = sum(1 for m in pos.legal_moves if pos.is_capture(m))
    p = pos.copy(stack=False)
    p.turn = not p.turn
    p.ep_square = None
    n += sum(1 for m in p.pseudo_legal_moves if p.is_capture(m))
    return n


def features(pos: chess.Board) -> Dict[str, str]:
    me = pos.turn
    full = pos.fullmove_number
    npm = _nonpawn(pos)
    phase = "opening" if full <= 12 and npm >= 50 else "endgame" if npm <= 26 else "middlegame"
    qw, qb = len(pos.pieces(chess.QUEEN, chess.WHITE)), len(pos.pieces(chess.QUEEN, chess.BLACK))
    queens = "on" if qw and qb else "off" if not qw and not qb else "uneven"
    locked, openf = _locked_pawns(pos), _open_files(pos)
    structure = "closed" if locked >= 3 else "open" if openf >= 3 or (locked <= 1 and openf >= 2) else "mixed"
    kw, kb = pos.king(chess.WHITE), pos.king(chess.BLACK)
    kings = "same"
    if kw is not None and kb is not None:
        fw, fb = chess.square_file(kw), chess.square_file(kb)
        if (fw <= 2 and fb >= 5) or (fw >= 5 and fb <= 2):
            kings = "opposite"
    danger = "fire" if _danger(pos, me) >= 5 else "safe"
    diff = _material(pos, me) - _material(pos, not me)
    material = "ahead" if diff >= 2 else "behind" if diff <= -2 else "level"
    caps = _captures(pos)
    tension = "sharp" if caps >= 6 else "quiet" if caps <= 1 else "normal"
    return {"phase": phase, "queens": queens, "structure": structure, "kings": kings, "danger": danger,
            "material": material, "tension": tension, "length": "late" if full >= 40 else "early"}


def _story(board: chess.Board, pv: List[chess.Move], plies: int = 6) -> int:
    from engine.explain import material_story
    try:
        return material_story(board, pv, plies)["net"]
    except Exception:
        return 0


def motif(board: chess.Board, best_pv, played: chess.Move, played_pv, mate_against: bool, phase: str) -> str:
    """What kind of mistake a costly move was, read off Stockfish's lines."""
    if mate_against:
        return "mated"
    after = board.copy(stack=False)
    after.push(played)
    reply = list(played_pv[1:]) if played_pv and played_pv[0] == played else []
    if reply and _story(after, reply) >= 2:                 # the reply wins material: something was left hanging
        first = reply[0]
        if after.gives_check(first) or _pressure(after, after.turn) >= 9:
            return "king"
        return "hung"
    if best_pv and _story(board, list(best_pv)) >= 2:        # the best move won material: a tactic was there
        return "missed"
    if reply and (after.gives_check(reply[0]) or _danger(after, board.turn) >= 6):
        return "king"
    return "endgame" if phase == "endgame" else "positional"


# ------------------------------------------------------------------ the games
def _game_key(g: dict) -> str:
    h = hashlib.sha1((str(g.get("startFen") or "") + " ".join(g.get("moves") or [])).encode()).hexdigest()[:12]
    return f"{g.get('id', 0)}:{h}"


def _read_jsonl(path: str) -> List[dict]:
    out = []
    try:
        with open(path, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line:
                    try:
                        out.append(json.loads(line))
                    except ValueError:
                        pass
    except OSError:
        pass
    return out


def human_colour(g: dict) -> Optional[str]:
    if g.get("human") in ("w", "b"):
        return g["human"]
    t = g.get("tabula")
    return {"w": "b", "b": "w"}.get(t)


_GAMES_CACHE = {"key": None, "data": []}


def _mtime(path):
    try:
        return os.path.getmtime(path)
    except OSError:
        return None


def all_games() -> List[dict]:
    """Your finished games against the bots: the server's log, plus any the page sent (deduplicated;
    re-read only when one of the two files changes)."""
    key = (_mtime(GAMES_LOG), _mtime(CLIENT_GAMES))
    if _GAMES_CACHE["key"] == key:
        return _GAMES_CACHE["data"]
    seen, out = set(), []
    for g in _read_jsonl(GAMES_LOG) + _read_jsonl(CLIENT_GAMES):
        if g.get("kind") == "watch" or human_colour(g) is None or len(g.get("moves") or []) < 16:
            continue
        k = _game_key(g)
        if k in seen:
            continue
        seen.add(k)
        out.append(g)
    _GAMES_CACHE.update(key=key, data=out)
    return out


def study_games() -> List[dict]:
    """The games Nemesis studies: yours here, plus the ones imported from chess.com and Lichess (Menu, Import games)
    unless that is switched off there. (all_games() stays your Tabula games only: Shadow adds the imported ones itself.)"""
    out = list(all_games())
    try:
        from engine import shadow as SH
        if SH.online_allowed("nemesis"):
            seen = {_game_key(g) for g in out}
            for g in SH.online_games():
                if len(g.get("moves") or []) >= 16 and human_colour(g) and _game_key(g) not in seen:
                    seen.add(_game_key(g)); out.append(g)
    except Exception as e:                                  # the imported file unreadable: study what is here
        print(f"[nemesis] imported games skipped: {e}")
    return out


def add_page_games(games: List[dict]) -> int:
    """Games from the page's history (the browser keeps the last 80): stored so they can be studied."""
    have = {_game_key(g) for g in _read_jsonl(GAMES_LOG) + _read_jsonl(CLIENT_GAMES)}
    os.makedirs(DIR, exist_ok=True)
    n = 0
    with open(CLIENT_GAMES, "a", encoding="utf-8") as f:
        for g in games or []:
            if not isinstance(g, dict) or g.get("kind") == "watch" or human_colour(g) is None:
                continue
            if not g.get("result") or g.get("result") == "*" or len(g.get("moves") or []) < 16:
                continue
            k = _game_key(g)
            if k in have:
                continue
            have.add(k)
            keep = {x: g.get(x) for x in ("id", "human", "level", "result", "reason", "startFen", "moves", "date", "tc")}
            f.write(json.dumps(keep) + "\n")
            n += 1
    return n


_STUDY_CACHE = {"mtime": None, "data": {}}


def studied() -> Dict[str, dict]:
    """The studied games by key (re-read only when the file changes: Nemesis looks at them every move)."""
    try:
        m = os.path.getmtime(STUDY_PATH)
    except OSError:
        return {}
    if _STUDY_CACHE["mtime"] != m:
        _STUDY_CACHE.update(mtime=m, data={r["key"]: r for r in _read_jsonl(STUDY_PATH) if "key" in r})
    return _STUDY_CACHE["data"]


def opening_of(moves: List[str], start: Optional[str]) -> Optional[str]:
    """The longest opening line (engine/openings.py) the game follows, by name."""
    if start and start.split()[0] != chess.STARTING_BOARD_FEN:
        return None
    from engine.openings import OPENING_LINES, opening_moves
    best, name = 0, None
    for nm, line in OPENING_LINES:
        ucis = [m.uci() for m in opening_moves(line)]
        k = 0
        while k < len(ucis) and k < len(moves) and ucis[k] == moves[k]:
            k += 1
        if k > best and k >= 3:
            best, name = k, nm
    return name


# ------------------------------------------------------------------ studying (a background thread)
class Study:
    def __init__(self):
        self.lock = threading.Lock()
        self.status = {"busy": False, "done": 0, "total": 0, "current": None, "error": None, "started": None, "finished": None}
        self.stop = threading.Event()
        self.thread = None

    def snapshot(self) -> dict:
        with self.lock:
            return dict(self.status)

    def start(self, depth: str = "quick") -> dict:
        with self.lock:
            if self.status["busy"]:
                return dict(self.status)
            done = studied()
            todo = [g for g in study_games() if _game_key(g) not in done]
            self.status.update(busy=bool(todo), done=0, total=len(todo), current=None, error=None, started=time.time())
            if not todo:
                self.status["finished"] = time.time()
                return dict(self.status)
            self.stop.clear()
            self.thread = threading.Thread(target=self._run, args=(todo, depth), name="nemesis-study", daemon=True)
            self.thread.start()
            return dict(self.status)

    def cancel(self):
        self.stop.set()

    def _paused(self, paused: bool):
        with self.lock:
            self.status["paused"] = paused

    def _run(self, todo, depth):
        eng = None
        try:
            from engine.power import gov
            power = gov()
            want = max(1, min(4, (os.cpu_count() or 4) // 4))
            eng = _engine(max(1, power.bg_threads(want)), 128)
            nodes = NODES.get(depth, NODES["quick"])
            os.makedirs(DIR, exist_ok=True)
            for i, g in enumerate(todo):
                # Settings > Performance: wait while background work is paused, and follow the level's threads
                if not power.gate(self.stop, lambda paused: self._paused(paused)):
                    break
                power.fit(eng, want)
                if self.stop.is_set():
                    break
                with self.lock:
                    self.status.update(done=i, current={"id": g.get("id"), "moves": len(g.get("moves") or [])})
                rec = study_game(eng, g, nodes, self.stop)
                if rec is None:
                    continue
                with open(STUDY_PATH, "a", encoding="utf-8") as f:
                    f.write(json.dumps(rec) + "\n")
                with self.lock:
                    self.status["done"] = i + 1
        except Exception as e:
            with self.lock:
                self.status["error"] = str(e)
            print(f"[nemesis] study failed: {e}")
        finally:
            if eng is not None:
                try:
                    eng.quit()
                except Exception:
                    pass
            with self.lock:
                self.status.update(busy=False, current=None, finished=time.time())


def _engine(threads: int, hash_mb: int):
    """A Stockfish of its own, below normal priority: studying never slows a game."""
    import sys
    from engine.teacher import find_stockfish
    kw = {}
    if sys.platform == "win32":
        kw["creationflags"] = 0x00004000
    else:
        kw["preexec_fn"] = lambda: os.nice(10)
    eng = chess.engine.SimpleEngine.popen_uci(find_stockfish(), **kw)
    opts = {"Threads": threads, "Hash": hash_mb}
    if "UCI_ShowWDL" in eng.options:
        opts["UCI_ShowWDL"] = True
    eng.configure({k: v for k, v in opts.items() if k in eng.options})
    return eng


def _e(info, board) -> Optional[float]:
    w = _wdl(info, board)
    return _exp(w) if w else None


def study_game(eng, g: dict, nodes: int, stop=None) -> Optional[dict]:
    """Stockfish over every move of yours in one game."""
    colour = human_colour(g)
    me = chess.WHITE if colour == "w" else chess.BLACK
    try:
        board = chess.Board(g.get("startFen") or chess.STARTING_FEN)
    except ValueError:
        return None
    moves = []
    limit = chess.engine.Limit(nodes=nodes)
    for ply, u in enumerate(g.get("moves") or []):
        if stop is not None and stop.is_set():
            return None
        try:
            mv = chess.Move.from_uci(u)
        except ValueError:
            break
        if mv not in board.legal_moves:
            break
        if board.turn == me and not board.is_game_over():
            info = eng.analyse(board, limit, game="nemesis")
            best_pv = info.get("pv") or []
            eb = _e(info, board)
            if best_pv and eb is not None:
                best = best_pv[0]
                if mv == best:
                    ep, ppv, sc = eb, best_pv, info.get("score")
                else:
                    inf2 = eng.analyse(board, limit, root_moves=[mv], game="nemesis")
                    ep = _e(inf2, board)
                    ppv = inf2.get("pv") or [mv]
                    sc = inf2.get("score")
                    if ep is None:
                        ep = eb
                loss = max(0.0, eb - ep)
                f = features(board)
                rec = {"ply": ply, "uci": u, "san": board.san(mv), "eb": round(eb, 1), "ep": round(ep, 1), "loss": round(loss, 1), "f": f}
                if loss >= MISTAKE:
                    mate_against = sc is not None and sc.pov(board.turn).mate() is not None and sc.pov(board.turn).mate() < 0
                    rec.update(best=best.uci(), best_san=board.san(best), fen=board.fen(),
                               motif=motif(board, best_pv[:8], mv, ppv[:8], mate_against, f["phase"]),
                               line=[m.uci() for m in ppv[:6]], best_line=[m.uci() for m in best_pv[:6]])
                moves.append(rec)
        board.push(mv)
    if not moves:
        return None
    res = g.get("result") or "*"
    pts = 0.5 if res == "1/2-1/2" else (1.0 if (res == "1-0") == (colour == "w") else 0.0) if res in ("1-0", "0-1") else None
    return {"key": _game_key(g), "id": g.get("id"), "human": colour, "level": g.get("level"), "result": res, "points": pts,
            "date": g.get("date") or g.get("received"), "start": g.get("startFen") or chess.STARTING_FEN,
            "opening": opening_of(g.get("moves") or [], g.get("startFen")), "moves_uci": g.get("moves"), "moves": moves,
            "nodes": nodes, "studied": time.strftime("%Y-%m-%d %H:%M:%S")}


# ------------------------------------------------------------------ the profile
def _acc(loss: float) -> float:
    """Per-move accuracy from the expected-score loss (Lichess's curve)."""
    return max(0.0, min(100.0, 103.1668 * math.exp(-0.04354 * loss) - 3.1669))


_PROFILE_CACHE = {"mtime": None, "data": None}


def profile(force: bool = False) -> dict:
    try:
        m = os.path.getmtime(STUDY_PATH)
    except OSError:
        m = None
    if not force and m is not None and _PROFILE_CACHE["mtime"] == m and _PROFILE_CACHE["data"] is not None:
        return _PROFILE_CACHE["data"]
    data = build_profile(list(studied().values()))
    data["games_total"] = len(study_games())
    _PROFILE_CACHE.update(mtime=m, data=data)
    return data


def build_profile(games: List[dict]) -> dict:
    games = sorted(games, key=lambda g: str(g.get("date") or g.get("studied") or ""))
    out = {"games": len(games), "ready": len(games) >= MIN_GAMES, "min_games": MIN_GAMES}
    moves = [m for g in games for m in g["moves"]]
    if not moves:
        return out
    n = len(moves)
    mean = sum(m["loss"] for m in moves) / n
    mean = max(mean, 0.5)
    pts = [g["points"] for g in games if g.get("points") is not None]
    out.update(moves=n, mean_loss=round(mean, 2), accuracy=round(sum(_acc(m["loss"]) for m in moves) / n, 1),
               mistakes_per_game=round(sum(1 for m in moves if m["loss"] >= MISTAKE) / len(games), 2),
               blunders_per_game=round(sum(1 for m in moves if m["loss"] >= BLUNDER) / len(games), 2),
               score=round(100 * sum(pts) / len(pts), 1) if pts else None,
               record={"won": sum(1 for p in pts if p == 1), "drawn": sum(1 for p in pts if p == 0.5), "lost": sum(1 for p in pts if p == 0)})
    # recent form: the last 10 games against the ones before
    if len(games) >= 12:
        rec = [m for g in games[-10:] for m in g["moves"]]
        old = [m for g in games[:-10] for m in g["moves"]]
        out["trend"] = {"recent": round(sum(_acc(m["loss"]) for m in rec) / len(rec), 1), "before": round(sum(_acc(m["loss"]) for m in old) / len(old), 1)}
    # every kind of position: the points you lose there, against what you lose in positions as good or as bad
    # for you. Only moves while the game was still open count (in a decided game a mistake barely moves the
    # expected score), and each is compared with your own average for its score band, so "ahead" or "late in
    # the game" isn't confused with "already winning" or "already lost".
    live = [m for m in moves if CONTEST[0] <= m["eb"] <= CONTEST[1]]
    out["contested"] = len(live)
    gm = max(0.5, sum(m["loss"] for m in live) / len(live)) if live else mean
    band_tot, band_n = {}, {}
    for m in live:
        b = _band(m["eb"])
        band_tot[b] = band_tot.get(b, 0.0) + m["loss"]
        band_n[b] = band_n.get(b, 0) + 1
    base = {b: (band_tot[b] + 10 * gm) / (band_n[b] + 10) for b in band_n}
    buckets = {}
    for m in live:
        exp_loss = base[_band(m["eb"])]
        for k, v in m["f"].items():
            b = buckets.setdefault((k, v), [0, 0.0, 0, 0.0])
            b[0] += 1
            b[1] += m["loss"]
            b[2] += m["loss"] >= MISTAKE
            b[3] += exp_loss
    conds = []
    for (k, v), (cnt, tot, mist, expect) in buckets.items():
        if (k, v) not in LABEL:
            continue
        idx = (tot + SHRINK * gm) / (expect + SHRINK * gm)
        conds.append({"key": f"{k}:{v}", "group": k, "label": LABEL[(k, v)], "moves": cnt, "loss": round(tot / cnt, 2),
                      "expected": round(expect / cnt, 2), "index": round(idx, 2), "mistake_rate": round(100 * mist / cnt, 1),
                      "steer": STEER_FOR.get((k, v)), "confidence": "high" if cnt >= 150 else "medium" if cnt >= 50 else "low"})
    conds.sort(key=lambda c: -c["index"])
    out["conditions"] = conds
    out["phases"] = [c for c in sorted(conds, key=lambda c: ["opening", "middlegame", "endgame"].index(c["key"].split(":")[1]) if c["group"] == "phase" else 9) if c["group"] == "phase"]
    # targets: where you lose clearly more than usual, with enough moves to believe it
    targets, taken = [], set()
    for c in conds:
        s = c["steer"]
        if not s or s in taken or OPPOSITE.get(s) in taken or c["moves"] < 30 or c["index"] < 1.12:
            continue
        taken.add(s)
        targets.append({"steer": s, "label": STEER_LABEL[s], "because": c["label"], "index": c["index"], "moves": c["moves"],
                        "weight": round(min(1.5, c["index"] - 1.0) * (1.0 if c["moves"] >= 80 else 0.7), 2)})
    out["targets"] = targets[:4]
    # openings: your results and accuracy in each line you met, by colour
    ops = {}
    for g in games:
        if not g.get("opening"):
            continue
        o = ops.setdefault((g["opening"], g["human"]), {"name": g["opening"], "as": g["human"], "games": 0, "points": 0.0, "scored": 0, "loss": 0.0, "moves": 0})
        o["games"] += 1
        if g.get("points") is not None:
            o["points"] += g["points"]
            o["scored"] += 1
        early = [m for m in g["moves"] if m["ply"] < 30]
        o["loss"] += sum(m["loss"] for m in early)
        o["moves"] += len(early)
    olist = []
    for o in ops.values():
        o["score"] = round(100 * o["points"] / o["scored"], 1) if o["scored"] else None
        o["mean_loss"] = round(o["loss"] / o["moves"], 2) if o["moves"] else None
        o["family"] = o["name"].split(",")[0]
        olist.append({k: o[k] for k in ("name", "family", "as", "games", "score", "mean_loss")})
    olist.sort(key=lambda o: (-(o["games"]), o["score"] if o["score"] is not None else 50))
    out["openings"] = olist
    # kinds of mistakes
    mist = [m for m in moves if m["loss"] >= MISTAKE and m.get("motif")]
    mot = {}
    for m in mist:
        e = mot.setdefault(m["motif"], {"motif": m["motif"], "label": MOTIF_LABEL.get(m["motif"], m["motif"]), "count": 0, "loss": 0.0})
        e["count"] += 1
        e["loss"] += m["loss"]
    out["motifs"] = sorted(({**e, "loss": round(e["loss"], 1)} for e in mot.values()), key=lambda e: -e["count"])
    # the costliest moments (with the game they came from)
    costly = []
    for g in games:
        for m in g["moves"]:
            if m["loss"] >= MISTAKE and m.get("fen"):
                costly.append({"fen": m["fen"], "san": m["san"], "best_san": m.get("best_san"), "loss": m["loss"], "motif": m.get("motif"),
                               "motif_label": MOTIF_LABEL.get(m.get("motif"), ""), "eb": m["eb"], "ep": m["ep"],
                               "ply": m["ply"], "game": g.get("id"), "key": g["key"], "human": g["human"], "date": g.get("date"),
                               "uci": m["uci"], "best": m.get("best"), "line": m.get("line"), "best_line": m.get("best_line"),
                               "start": g.get("start"), "moves": (g.get("moves_uci") or [])[:m["ply"]]})
    costly.sort(key=lambda c: -c["loss"])
    out["costly"] = costly[:12]
    out["headline"] = headline(out)
    return out


PHRASE = {
    ("phase", "opening"): "the opening", ("phase", "middlegame"): "the middlegame", ("phase", "endgame"): "endgames",
    ("queens", "on"): "positions with queens on", ("queens", "off"): "positions without queens", ("queens", "uneven"): "positions where only one side has a queen",
    ("structure", "closed"): "closed positions", ("structure", "open"): "open positions", ("structure", "mixed"): "half-open positions",
    ("kings", "opposite"): "games with the kings on opposite wings", ("kings", "same"): "games with the kings on the same wing",
    ("danger", "fire"): "positions where your king is under fire", ("danger", "safe"): "positions where your king is safe",
    ("material", "ahead"): "positions where you are ahead", ("material", "behind"): "positions where you are behind", ("material", "level"): "level positions",
    ("tension", "sharp"): "sharp positions", ("tension", "quiet"): "quiet positions", ("tension", "normal"): "positions of normal tension",
    ("length", "late"): "long games, after move 40", ("length", "early"): "the first 40 moves",
}


def headline(p: dict) -> str:
    """One sentence about you, from the numbers."""
    conds = [c for c in p.get("conditions", []) if c["moves"] >= 30]
    if not conds:
        return ""
    ph = lambda c: PHRASE.get(tuple(c["key"].split(":")), c["label"].lower())
    weak = [c for c in conds if c["index"] >= 1.12][:2]
    strong = sorted([c for c in conds if c["index"] <= 0.9], key=lambda c: c["index"])[:1]
    if not weak and not strong:
        return "No clear pattern yet: you lose about the same in every kind of position."
    s = ""
    if weak:
        s = "You lose the most points in " + " and in ".join(ph(c) for c in weak)
    if strong:
        s += ("; you are at your best in " if s else "You are at your best in ") + ph(strong[0])
    return s + "."


# ------------------------------------------------------------------ the bot
def settings(raw: Optional[dict]) -> dict:
    s = {"strength": "full", "rating": 1500, "ruthless": 2, "targets": None, "openings": True, "memory": True}
    s.update({k: v for k, v in (raw or {}).items() if v is not None})
    s["ruthless"] = int(max(1, min(3, int(s["ruthless"]))))
    s["rating"] = int(max(600, min(2800, int(s["rating"]))))
    return s


TOL = {1: 0.6, 2: 1.2, 3: 2.2}           # full strength: what it may give up to steer (expected score points)
VERIFY = {1: 0.4, 2: 0.8, 3: 1.4}
OPENING_COST = {1: 1.5, 2: 3.0, 3: 5.0}  # to repeat a remembered line, or steer into your worst opening
BETA = {1: 0.6, 2: 1.2, 3: 2.0}          # human strength: how strongly the targets tilt its choices


def _steer(name: str, board: chess.Board, mv: chess.Move, after: chess.Board, me: bool) -> float:
    """How far a move goes toward the kind of position named (positive = toward it)."""
    if name == "trade_queens":
        return (1.5 if _queens_traded(board, after) else 0.0) + (0.3 if board.is_capture(mv) else 0.0)
    if name == "keep_queens":
        return -1.5 if _queens_traded(board, after) else 0.0
    if name == "simplify":
        gone = _material(board) - _material(after)
        return 0.4 * min(gone, 9) / 3 + (0.5 if gone else 0.0) + (0.8 if _queens_traded(board, after) else 0.0)
    if name == "keep_pieces":
        gone = _material(board) - _material(after)
        return -(0.4 * min(gone, 9) / 3 + (0.5 if gone else 0.0))
    if name == "close":
        return 0.8 * (_locked_pawns(after) - _locked_pawns(board)) - 0.5 * (_open_files(after) - _open_files(board))
    if name == "open":
        return 0.6 * (_open_files(after) - _open_files(board)) - 0.6 * (_locked_pawns(after) - _locked_pawns(board)) + \
            (0.3 if board.is_capture(mv) and board.piece_type_at(mv.to_square) == chess.PAWN else 0.0)
    if name == "attack_king":
        return 0.3 * (_pressure(after, me) - _pressure(board, me)) + (0.5 if after.is_check() else 0.0)
    if name == "complicate":
        return 0.12 * (_captures(after) - _captures(board))
    if name == "calm":
        return -0.12 * (_captures(after) - _captures(board))
    return 0.0


def active_targets(prof: dict, s: dict) -> List[dict]:
    """The profile's targets, as switched on in the settings (s["targets"]: {steer: bool}, None = the profile's choice)."""
    chosen = s.get("targets")
    found = {t["steer"]: t for t in prof.get("targets", [])}
    if chosen is None:
        return list(found.values())
    out = []
    for k, on in chosen.items():
        if not on or k not in STEER_LABEL:
            continue
        out.append(found.get(k) or {"steer": k, "label": STEER_LABEL[k], "weight": 0.6, "because": None})
    return out


PLAN = 6           # plies of Stockfish's expected line a move is judged by (a queen trade is offered, then taken)


def _plan_end(board: chess.Board, mv: chess.Move, pv=None) -> chess.Board:
    """Where a move leads: the position after Stockfish's expected line from it (PLAN plies), or after
    the move alone when there is no line."""
    after = board.copy(stack=False)
    after.push(mv)
    if pv and pv[0] == mv:
        for m in pv[1:PLAN]:
            if m not in after.legal_moves:
                break
            after.push(m)
    return after


def taste(board: chess.Board, mv: chess.Move, me: bool, targets: List[dict], pv=None) -> float:
    """How far a move steers toward the positions you get wrong, judged by where its line leads."""
    after = _plan_end(board, mv, pv)
    return sum(t["weight"] * _steer(t["steer"], board, mv, after, me) for t in targets if t["steer"] != "swindle")


def _played_line(board: chess.Board) -> Optional[List[str]]:
    root = board.root()
    if root.board_fen() != chess.STARTING_BOARD_FEN:
        return None
    return [m.uci() for m in board.move_stack]


def memory_move(board: chess.Board, prof_games: List[dict], human: str) -> Optional[dict]:
    """A move that repeats an earlier game of yours toward a position you got wrong (same colours, same
    moves so far). The most expensive of those positions first."""
    played = _played_line(board)
    if played is None or len(played) > 30:
        return None
    best = None
    for g in prof_games:
        if g.get("human") != human or not g.get("moves_uci"):
            continue
        seq = g["moves_uci"]
        if len(seq) <= len(played) or seq[:len(played)] != played:
            continue
        for m in g["moves"]:
            if m["ply"] <= len(played) or m["ply"] > 30 or m["loss"] < 10:
                continue
            nxt = seq[len(played)]
            if best is None or m["loss"] > best["loss"]:
                best = {"move": nxt, "loss": m["loss"], "san": m["san"], "best_san": m.get("best_san"), "ply": m["ply"],
                        "reach": m["ply"] - len(played)}
            break
    return best


def opening_choice(board: chess.Board, prof: dict, human: str) -> Optional[dict]:
    """In the book: the next move toward the opening where you have done worst (with at least 2 games)."""
    played = _played_line(board)
    if played is None or len(played) > 16:
        return None
    from engine.openings import OPENING_LINES, opening_moves
    rec = {o["name"]: o for o in prof.get("openings", []) if o["as"] == human and o["games"] >= 2 and o["score"] is not None}
    if not rec:
        return None
    options = {}
    for name, line in OPENING_LINES:
        ucis = [m.uci() for m in opening_moves(line)]
        if len(ucis) <= len(played) or ucis[:len(played)] != played or name not in rec:
            continue
        o = rec[name]
        bad = (100 - o["score"]) / 100 + (o["mean_loss"] or 0) / 20
        nxt = ucis[len(played)]
        if nxt not in options or bad > options[nxt]["bad"]:
            options[nxt] = {"move": nxt, "bad": bad, "name": name, "score": o["score"], "games": o["games"]}
    if not options:
        return None
    pick = max(options.values(), key=lambda x: x["bad"])
    return pick if pick["score"] <= 45 else None


async def _cost(eng, board, mv, main_exp, t, game):
    try:
        info = await eng.analyse(board, chess.engine.Limit(time=t), root_moves=[mv], game=game)
        e = _e(info, board)
        return None if e is None else main_exp - e
    except Exception:
        return None


async def choose(eng, board: chess.Board, main: dict, raw: Optional[dict], extra: float, roots=None, game=None) -> dict:
    """Nemesis's move after the main search. why = {"kind": "memory"|"opening"|"target"|"human"|"best", "say"?, ...}."""
    s = settings(raw)
    prof = profile()
    me = board.turn
    human = "w" if me == chess.BLACK else "b"
    best = main["pv"][0]
    w = _wdl(main, board)
    eb = _exp(w) if w else 50.0
    res = {"move": best, "best": best, "why": {"kind": "best"}}
    root_ok = (lambda m: True) if not roots else (lambda m: m in roots)
    sc = main.get("score")
    if sc is not None and sc.pov(me).mate() is not None and sc.pov(me).mate() > 0 and s["strength"] == "full":
        return res
    games = list(studied().values()) if s["memory"] else []
    # 1. memory: back into a position you got wrong
    if s["memory"] and games:
        mm = memory_move(board, games, human)
        if mm is not None:
            mv = chess.Move.from_uci(mm["move"])
            if mv in board.legal_moves and root_ok(mv):
                cost = 0.0 if mv == best else await _cost(eng, board, mv, eb, max(0.05, extra * 0.6), game)
                if cost is not None and cost <= OPENING_COST[s["ruthless"]] + (4.0 if s["strength"] == "human" else 0.0):
                    say = None
                    if mm["reach"] == 1:
                        say = f"Remember this position? Last time you played {mm['san']} here."
                    res.update(move=mv)
                    res["why"] = {"kind": "memory", "san": board.san(mv), "say": say, "target_san": mm["san"], "reach": mm["reach"]}
                    return res
    # 2. your worst opening
    if s["openings"]:
        oc = opening_choice(board, prof, human)
        if oc is not None:
            mv = chess.Move.from_uci(oc["move"])
            if mv in board.legal_moves and root_ok(mv):
                cost = 0.0 if mv == best else await _cost(eng, board, mv, eb, max(0.05, extra * 0.6), game)
                if cost is not None and cost <= OPENING_COST[s["ruthless"]] + (4.0 if s["strength"] == "human" else 0.0):
                    res.update(move=mv)
                    res["why"] = {"kind": "opening", "san": board.san(mv), "opening": oc["name"], "score": oc["score"], "games": oc["games"],
                                  "say": f"The {oc['name']}. You've scored {round(oc['score'])}% here." if random.random() < 0.6 else None}
                    return res
    targets = active_targets(prof, s)
    if s["strength"] == "human":
        return await _human(eng, board, main, s, targets, eb, extra, roots, game, res)
    # 3. full strength: among the moves as good as the best, the one that leads where you go wrong
    if any(t["steer"] == "swindle" for t in targets) and eb <= 40:
        from engine import styles as STY
        try:
            lines = await eng.analyse(board, chess.engine.Limit(time=max(0.05, extra * 0.45)), multipv=6, game=game)
            lines = [l for l in (lines if isinstance(lines, list) else [lines]) if l.get("pv")]
            out = await STY._swindle(eng, board, lines, _wdl(lines[0], board), dict(res), chess.engine.Limit(time=extra), game)
            if out["move"] != best:
                out["why"] = {"kind": "target", "steer": "swindle", "san": board.san(out["move"])}
            return out
        except Exception:
            return res
    targets = [t for t in targets if t["steer"] != "swindle"]
    if not targets or eb > 97 or board.halfmove_clock >= 40 or board.legal_moves.count() < 2:
        return res
    try:
        lines = await eng.analyse(board, chess.engine.Limit(time=max(0.05, extra * 0.45)), multipv=6, game=game)
    except Exception:
        return res
    lines = [l for l in (lines if isinstance(lines, list) else [lines]) if l.get("pv") and root_ok(l["pv"][0])]
    look = {l["pv"][0]: _e(l, board) for l in lines if _e(l, board) is not None}
    pvs = {l["pv"][0]: l["pv"] for l in lines}
    if best not in look:
        return res
    tol = TOL[s["ruthless"]] * (0.5 if eb >= 85 else 1.0)
    scored = []
    for mv, e in look.items():
        if look[best] - e > tol:
            continue
        scored.append((taste(board, mv, me, targets, pvs.get(mv)) - 0.6 * (look[best] - e), mv))
    if not scored:
        return res
    scored.sort(key=lambda x: -x[0])
    top_val, mv = scored[0]
    base = next((v for v, m in scored if m == best), 0.0)
    if mv == best or top_val - base < 0.25:
        return res
    cost = await _cost(eng, board, mv, eb, max(0.05, extra * 0.55), game)
    if cost is None or cost > VERIFY[s["ruthless"]]:
        return res
    t = max(targets, key=lambda t: t["weight"] * _steer(t["steer"], board, mv, _plan_end(board, mv, pvs.get(mv)), me))
    res["move"] = mv
    res["why"] = {"kind": "target", "steer": t["steer"], "san": board.san(mv), "best_san": board.san(best), "cost": round(max(0.0, cost), 2),
                  "say": target_line(t)}
    return res


def _after(board, mv):
    a = board.copy(stack=False)
    a.push(mv)
    return a


def target_line(t: dict) -> Optional[str]:
    if random.random() > 0.35:
        return None
    lines = {
        "trade_queens": "Queens off. You don't enjoy these, do you?", "keep_queens": "The queens stay. You like that less.",
        "simplify": "Fewer pieces. Your endgames are where I win.", "keep_pieces": "No trades. A long game suits me better than you.",
        "close": "Let's lock it up. You get impatient in closed positions.", "open": "Open lines. That's where you slip.",
        "attack_king": "Your king again. You crack under pressure.", "complicate": "Let's make it messy. You go wrong when it's sharp.",
        "calm": "Nice and quiet. You get restless.",
    }
    return lines.get(t["steer"])


TILT_TOL = 1.5      # human strength: the targets only reshuffle odds among moves this close to the best one considered


def tilt(q: Dict, evals: Dict, steer: Dict, beta: float, tol: float = TILT_TOL) -> Dict:
    """Reshuffle a human's odds toward the moves that steer where you go wrong, but only among moves of
    about equal quality (within `tol` of the best evaluated one): the odds of everything else -- the
    mistakes a player of that rating makes -- stay exactly as they were. So Nemesis plays at the rating;
    it only chooses differently between comparable moves."""
    if not evals:
        return dict(q)
    top = max(evals.values())
    good = [m for m in q if m in evals and top - evals[m] <= tol]
    mass = sum(q[m] for m in good)
    if len(good) < 2 or mass <= 0:
        return dict(q)
    w = {m: q[m] * math.exp(beta * steer.get(m, 0.0)) for m in good}
    tw = sum(w.values())
    out = dict(q)
    for m in good:
        out[m] = mass * w[m] / tw
    return out


async def _human(eng, board, main, s, targets, eb, extra, roots, game, res):
    """Like a human of the set rating (Maia), choosing between comparable moves the ones that lead
    toward the positions you get wrong."""
    from engine import maia
    bands = maia.available()
    if not bands:
        return res
    R = s["rating"]
    need = sorted(bands, key=lambda r: abs(r - R))[:2] if 1100 < R < 1900 else ([bands[0]] if R <= bands[0] else [bands[-1]])
    pols = await asyncio.to_thread(maia.policies, board, need)
    steerable = [t for t in targets if t["steer"] != "swindle"]
    q0 = maia.mix(pols, R)
    cands, acc = [], 0.0
    for m, v in sorted(q0.items(), key=lambda kv: -kv[1]):
        if roots and m not in roots:
            continue
        cands.append(m)
        acc += v
        if acc >= 0.95 or len(cands) >= 8:
            break
    evals, pvs = None, {}
    if (steerable or R > bands[-1]) and len(cands) >= 2:
        try:
            infos = await eng.analyse(board, chess.engine.Limit(time=max(0.05, extra * 0.5)), multipv=len(cands), root_moves=cands, game=game)
            infos = infos if isinstance(infos, list) else [infos]
            evals = {i["pv"][0]: _e(i, board) for i in infos if i.get("pv") and _e(i, board) is not None}
            pvs = {i["pv"][0]: i["pv"] for i in infos if i.get("pv")}
        except Exception:
            evals = None
    q = maia.mix(pols, R, evals, max(evals.values()) if evals else None) if R > bands[-1] and evals else q0
    if roots:
        q = {m: v for m, v in q.items() if m in roots} or q
    me = board.turn
    steer = {m: taste(board, m, me, steerable, pvs.get(m)) for m in cands} if steerable else {}
    t = tilt(q, evals or {}, steer, BETA[s["ruthless"]]) if steerable and evals else q
    tot = sum(t.values())
    moves = list(t)
    mv = random.choices(moves, weights=[v / tot for v in t.values()])[0]
    res["move"] = mv
    res["best"] = main["pv"][0]
    boosted = (t[mv] / tot) / max(q.get(mv, 1e-9) / max(sum(q.values()), 1e-9), 1e-9)
    cost = round(max(evals.values()) - evals[mv], 2) if evals and mv in evals else None
    if steerable and boosted >= 1.5:
        tt = max(steerable, key=lambda x: x["weight"] * _steer(x["steer"], board, mv, _plan_end(board, mv, pvs.get(mv)), me))
        res["why"] = {"kind": "target", "steer": tt["steer"], "san": board.san(mv), "say": target_line(tt), "cost": cost}
    else:
        res["why"] = {"kind": "human", "san": board.san(mv), "cost": cost}
    return res


def forget():
    """Delete the study (the games themselves stay in the log)."""
    for p in (STUDY_PATH,):
        try:
            os.remove(p)
        except OSError:
            pass
    _PROFILE_CACHE.update(mtime=None, data=None)
    _STUDY_CACHE.update(mtime=None, data={})
