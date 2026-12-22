"""
engine/human.py -- Move for a rating, made fast. Everything the page's purple arrow needs, in one place:

* MAIA IN ITS OWN PROCESS. Maia's nine networks run in a helper process (engine/maia_worker.py) that loads
  them once and stays ready, at a higher priority than the chess engines and on a processor core the engines
  may not use (engine/power.py keeps that core for Tabula itself). The web server never computes Maia on its
  own thread, so an analysis at full power cannot slow the arrow down.
* THE POSITION ON THE SCREEN FIRST. Requests wait in a queue by priority: the position you are looking at,
  then the positions after the moves you are likely to play (asked for in advance, so the arrow is already
  there when you play one), which are dropped if they wait too long.
* BATCHES. The positions after the likely moves go through each network together, in one pass.
* ON DISK. Full answers (Maia's odds with Stockfish's verdicts) are kept in data/human_cache.sqlite, so a
  position seen before -- in any earlier session -- comes back at once. The Novelty hunter fills it with the
  opening positions it knows (prepare_openings(), also run by nightly.bat), so the first moves of a game are
  always instant.
"""
import json
import os
import queue
import sqlite3
import subprocess
import sys
import threading
import time
from typing import Dict, List, Optional

import chess
import chess.engine

import config

DB_PATH = os.path.join(config.DATA_DIR, "human_cache.sqlite")
NOW, SOON = 0, 1                 # queue priorities: the position on the screen, a position asked for in advance
STALE = 3.0                      # a position asked for in advance and still waiting after this long is dropped


def key(board: chess.Board) -> str:
    """Maia looks at the last eight positions, so the key is the position plus the last eight moves."""
    return board.fen() + "|" + " ".join(m.uci() for m in board.move_stack[-8:])


# ---------------------------------------------------------------------------------------------------
# Maia, in a helper process
# ---------------------------------------------------------------------------------------------------

class Maia:
    """Maia's odds for positions, computed by engine/maia_worker.py. Thread-safe; falls back to computing
    in this process if the helper cannot start."""

    def __init__(self):
        self.q: "queue.PriorityQueue" = queue.PriorityQueue()
        self.seq = 0
        self.proc: Optional[subprocess.Popen] = None
        self.lock = threading.Lock()
        self.thread: Optional[threading.Thread] = None
        self.failed = False
        self.ratings: List[int] = []

    def start(self):
        with self.lock:
            if self.thread is None:
                self.thread = threading.Thread(target=self._loop, daemon=True, name="maia-dispatch")
                self.thread.start()

    def pid(self) -> Optional[int]:
        return self.proc.pid if self.proc and self.proc.poll() is None else None

    def _spawn(self):
        from engine import maia
        self.ratings = maia.available()
        if not self.ratings or self.failed:
            return None
        root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        kw = {}
        if sys.platform == "win32":
            kw["creationflags"] = 0x00008000 | 0x08000000           # above normal priority, no window
        try:
            self.proc = subprocess.Popen([sys.executable, "-u", "-m", "engine.maia_worker"], cwd=root,
                                         stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                         text=True, bufsize=1, **kw)
            line = self.proc.stdout.readline()                       # "ready" once the networks are loaded
            if not line.startswith("ready"):
                raise RuntimeError(line.strip() or "no answer")
            try:
                from engine.power import gov
                gov().exempt(self.proc.pid)                          # keep it off the engines' cores
            except Exception:
                pass
            return self.proc
        except Exception as e:
            print(f"[human] Maia helper did not start ({e}); computing Maia in the server instead")
            self.failed = True
            self.proc = None
            return None

    def _compute(self, boards: List[chess.Board]) -> List[Dict]:
        """Odds for several positions: in the helper process if it runs, else here."""
        if self.proc is None or self.proc.poll() is not None:
            self.proc = None if self.failed else self._spawn()
        if self.proc is not None:
            try:
                msg = {"boards": [[b.root().fen(), [m.uci() for m in b.move_stack]] for b in boards]}
                self.proc.stdin.write(json.dumps(msg) + "\n")
                self.proc.stdin.flush()
                ans = json.loads(self.proc.stdout.readline())
                if len(ans.get("pols") or []) != len(boards):
                    raise RuntimeError(ans.get("error") or "a short answer")
                out = []
                for b, pols in zip(boards, ans["pols"]):
                    out.append({int(r): {chess.Move.from_uci(u): p for u, p in pol.items()} for r, pol in pols.items()})
                return out
            except Exception as e:
                print(f"[human] Maia helper failed ({e}); restarting it")
                try:
                    self.proc.kill()
                except Exception:
                    pass
                self.proc = None
        from engine import maia
        return maia.policies_batch(boards, maia.available())

    def _loop(self):
        while True:
            pri, t, _seq, boards, box = self.q.get()
            if pri == SOON and time.time() - t > STALE:
                box["out"] = None
                box["done"].set()
                continue
            try:
                box["out"] = self._compute(boards)
            except Exception as e:
                print(f"[human] Maia failed: {e}")
                box["out"] = None
            box["done"].set()

    def ask(self, boards: List[chess.Board], priority: int = NOW, timeout: float = 30.0) -> Optional[List[Dict]]:
        """Odds for each position ({rating: {move: p}}), or None if it was dropped or failed."""
        self.start()
        box = {"done": threading.Event(), "out": None}
        with self.lock:
            self.seq += 1
            self.q.put((priority, time.time(), self.seq, [b.copy() for b in boards], box))
        box["done"].wait(timeout)
        return box["out"]


_maia = Maia()


def maia_service() -> Maia:
    return _maia


# ---------------------------------------------------------------------------------------------------
# Answers
# ---------------------------------------------------------------------------------------------------

def candidates(pol: Dict) -> List[chess.Move]:
    """Each network's likeliest moves until 92% of its odds are covered (at most 7)."""
    cands: List[chess.Move] = []
    for r in sorted(pol):
        acc = 0.0
        for mv, p in sorted(pol[r].items(), key=lambda kv: -kv[1])[:7]:
            if mv not in cands:
                cands.append(mv)
            acc += p
            if acc >= 0.92:
                break
    return cands


def assemble(board: chess.Board, pol: Dict, evals: Optional[Dict] = None, best: Optional[chess.Move] = None,
             engine_name: Optional[str] = None, extra: Optional[List[chess.Move]] = None) -> Dict:
    """The answer the page reads: every candidate with each rating's odds, and Stockfish's verdict when known.
    evals: {move: {"win", "cp", "mate", "pv"}}."""
    from engine import obvious as OBV
    ratings = sorted(pol)
    cands = candidates(pol)
    for m in (extra or []):
        if m not in cands:
            cands.append(m)
    ev_uci = {m.uci(): e for m, e in (evals or {}).items()}
    tags = OBV.tags(board, pol, ev_uci or None)
    obvious = OBV.label(board, pol, ev_uci or None)
    out_moves = []
    for mv in cands:
        e = (evals or {}).get(mv) or {}
        b = board.copy(stack=False)
        line = []
        for m in (e.get("pv") or [mv])[:6]:
            if m not in b.legal_moves:
                break
            line.append(b.san(m))
            b.push(m)
        out_moves.append({"uci": mv.uci(), "san": board.san(mv), "p": {str(r): round(pol[r].get(mv, 0.0), 5) for r in ratings},
                          "win": e.get("win"), "cp": e.get("cp"), "mate": e.get("mate"), "line": line,
                          "tag": tags.get(mv.uci())})
    return {"ratings": ratings, "moves": out_moves, "best": best.uci() if best else None,
            "legal": board.legal_moves.count(), "engine": engine_name, "turn": "w" if board.turn else "b",
            "obvious": obvious, "stage": "full" if evals else "fast"}


def judge(board: chess.Board, pol: Dict, analyse, secs: float):
    """Stockfish's verdict on Maia's candidates: one look at the best three moves, then (if needed) one at
    the candidates outside them. analyse(board, limit, multipv, root_moves) returns python-chess infos.
    Returns (evals, best)."""
    from engine.explain import win_pct

    def pack(info):
        pv = info.get("pv") or []
        sc = info["score"].pov(board.turn)
        return {"win": round(win_pct(info, board), 1), "cp": sc.score(mate_score=100000), "mate": sc.mate(), "pv": pv}
    cands = candidates(pol)
    evals: Dict = {}
    top = analyse(board, chess.engine.Limit(time=secs), min(3, board.legal_moves.count()), None)
    top = [i for i in (top if isinstance(top, list) else [top]) if i.get("pv")]
    for i in top:
        evals.setdefault(i["pv"][0], pack(i))
    best = top[0]["pv"][0] if top else None
    rest = [m for m in cands if m not in evals]
    if rest:
        more = analyse(board, chess.engine.Limit(time=secs), len(rest), rest)
        for i in (more if isinstance(more, list) else [more]):
            if i.get("pv"):
                evals.setdefault(i["pv"][0], pack(i))
    if best is not None:                         # a shallower look can flatter a move: never above the best
        cap = evals[best]["win"]
        for e in evals.values():
            if e["win"] > cap:
                e["win"] = cap
    return evals, best


# ---------------------------------------------------------------------------------------------------
# On disk
# ---------------------------------------------------------------------------------------------------

class Store:
    def __init__(self, path: str = DB_PATH):
        self.path = path
        self.lock = threading.Lock()
        self.db: Optional[sqlite3.Connection] = None

    def _open(self):
        if self.db is None:
            os.makedirs(os.path.dirname(self.path), exist_ok=True)
            self.db = sqlite3.connect(self.path, check_same_thread=False, timeout=5)
            self.db.execute("CREATE TABLE IF NOT EXISTS answers (k TEXT PRIMARY KEY, v TEXT, t REAL)")
            self.db.commit()
        return self.db

    def get(self, k: str) -> Optional[Dict]:
        with self.lock:
            try:
                row = self._open().execute("SELECT v FROM answers WHERE k = ?", (k,)).fetchone()
                return json.loads(row[0]) if row else None
            except Exception:
                return None

    def has(self, k: str) -> bool:
        return self.get(k) is not None

    def put(self, k: str, v: Dict):
        if not v or v.get("stage") != "full":
            return
        with self.lock:
            try:
                db = self._open()
                db.execute("INSERT OR REPLACE INTO answers VALUES (?, ?, ?)", (k, json.dumps(v), time.time()))
                db.commit()
            except Exception as e:
                print(f"[human] could not keep an answer: {e}")

    def count(self) -> int:
        with self.lock:
            try:
                return self._open().execute("SELECT COUNT(*) FROM answers").fetchone()[0]
            except Exception:
                return 0


_store = Store()


def store() -> Store:
    return _store


# ---------------------------------------------------------------------------------------------------
# The openings, prepared in advance (the Novelty hunter's positions)
# ---------------------------------------------------------------------------------------------------

def opening_positions() -> List[chess.Board]:
    """Every position along the Novelty hunter's opening lines, from the first move to the end of each line
    (deduplicated by position and recent moves, which is what Maia sees)."""
    from engine.openings import OPENING_LINES, opening_moves
    seen, out = set(), []
    for _name, line in OPENING_LINES:
        b = chess.Board()
        for mv in [None] + list(opening_moves(line)):
            if mv is not None:
                b.push(mv)
            if b.is_game_over():
                break
            k = key(b)
            if k not in seen:
                seen.add(k)
                out.append(b.copy())
    return out


def prepare_openings(eng, secs: float = 0.15, stop: Optional[threading.Event] = None, progress=None, gate=None,
                     fit=None) -> int:
    """Work out Move for a rating for every opening position not yet on disk (Maia in batches, Stockfish with
    `eng`, a synchronous python-chess engine). progress(done, total) after each. Returns how many were added."""
    from engine import maia
    if not maia.available():
        return 0
    todo = [b for b in opening_positions() if not _store.has(key(b))]
    total, added = len(todo), 0
    name = "Stockfish"
    try:
        name = (eng.id or {}).get("name") or name
    except Exception:
        pass

    def analyse(board, limit, multipv, root_moves):
        return eng.analyse(board, limit, multipv=multipv, root_moves=root_moves, game="tabula-human-prep")
    for i in range(0, total, 8):
        if stop is not None and stop.is_set():
            break
        if gate is not None and not gate():
            break
        if fit is not None:
            fit()
        chunk = todo[i:i + 8]
        pols = _maia.ask(chunk, priority=SOON, timeout=120) if _maia.thread else None
        if pols is None:
            pols = maia.policies_batch(chunk, maia.available())
        for b, pol in zip(chunk, pols):
            if stop is not None and stop.is_set():
                break
            try:
                evals, best = judge(b, pol, analyse, secs)
                _store.put(key(b), assemble(b, pol, evals, best, name))
                added += 1
            except chess.engine.EngineTerminatedError:
                raise
            except Exception as e:
                print(f"[human] could not prepare a position: {e}")
        if progress:
            progress(min(total, i + len(chunk)), total)
    return added
