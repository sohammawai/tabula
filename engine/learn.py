"""
engine/learn.py -- Tabula learns from the games you play against it.

After every finished game in the web app:
  1. Stockfish replays the game in the background (one thread, low priority,
     so it never slows down the next game) and scores every position with
     several candidate moves.
  2. Those positions are written as training data to data/played/. The next
     training run (boost / improve / overnight) mixes them in with extra
     weight, so the network itself improves on the positions it actually meets.
  3. Every position where Tabula's move was clearly worse than Stockfish's
     choice is REMEMBERED in data/experience.json. From then on, whenever that
     position appears -- on the board, or anywhere inside Tabula's search
     tree -- the bad move is discouraged and Stockfish's move is encouraged,
     and at the board Tabula will not play the remembered mistake again. So it
     cannot be beaten twice by the same trap, immediately, without retraining.
"""
import json
import os
import queue
import threading
import time
from typing import Dict, Optional

import chess
import chess.engine

import config

PLAYED_DIR = os.path.join(config.DATA_DIR, "played")
GAMES_LOG = os.path.join(PLAYED_DIR, "games.jsonl")
EXPERIENCE_PATH = os.path.join(config.DATA_DIR, "experience.json")
STUDY_NODES = 300_000          # Stockfish nodes per position (~0.2-0.5 s on one thread)
MISTAKE = 0.08                 # expected-score loss that counts as a mistake worth remembering
MAX_ENTRIES = 20_000


def _epd(board: chess.Board) -> str:
    return " ".join(board.fen().split()[:4])


class Experience:
    """Remembered positions -> (move to avoid, move to prefer)."""

    def __init__(self, path: str = EXPERIENCE_PATH):
        self.path = path
        self.mtime = None
        self.entries: Dict[str, dict] = {}
        self.by_key = {}
        self.reload()

    def reload(self):
        try:
            m = os.path.getmtime(self.path)
        except OSError:
            return
        if m == self.mtime:
            return
        try:
            with open(self.path, encoding="utf-8") as f:
                self.entries = json.load(f)
        except Exception:
            return
        self.mtime = m
        by_key = {}
        for epd, e in self.entries.items():
            try:
                b = chess.Board(epd + " 0 1")
                by_key[b._transposition_key()] = (chess.Move.from_uci(e["avoid"]), chess.Move.from_uci(e["best"]))
            except Exception:
                continue
        self.by_key = by_key

    def __len__(self):
        return len(self.by_key)

    def lookup(self, key):
        return self.by_key.get(key)

    def adjust(self, key, moves, P):
        """Priors of a node whose position is remembered: the old mistake is
        made unlikely to be explored, Stockfish's move likely."""
        hit = self.by_key.get(key)
        if hit is None:
            return P
        avoid, best = hit
        P = P.copy()
        for i, m in enumerate(moves):
            if m == avoid:
                P[i] *= 0.03
            elif m == best:
                P[i] = max(P[i], 0.5)
        return P / P.sum()

    def remember(self, board: chess.Board, avoid: chess.Move, best: chess.Move, loss: float, note: str = ""):
        self.entries[_epd(board)] = {"avoid": avoid.uci(), "best": best.uci(), "loss": round(loss, 3),
                                     "when": time.strftime("%Y-%m-%d %H:%M"), "note": note}
        if len(self.entries) > MAX_ENTRIES:
            for k in sorted(self.entries, key=lambda k: self.entries[k].get("when", ""))[: len(self.entries) - MAX_ENTRIES]:
                del self.entries[k]

    def save(self):
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        tmp = self.path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(self.entries, f, indent=0)
        os.replace(tmp, self.path)
        self.mtime = None
        self.reload()


class Learner:
    """One background thread that studies finished games, oldest first."""

    def __init__(self, experience: Optional[Experience] = None):
        self.q = queue.Queue()
        self.exp = experience or Experience()
        self.teacher = None
        self.status = {"busy": False, "queued": 0, "games_studied": 0, "positions_added": 0,
                       "remembered": len(self.exp), "last": None}
        self.lock = threading.Lock()
        self.thread = threading.Thread(target=self._run, name="tabula-learner", daemon=True)
        self.thread.start()

    def submit(self, game: dict) -> dict:
        os.makedirs(PLAYED_DIR, exist_ok=True)
        game = dict(game, received=time.strftime("%Y-%m-%d %H:%M:%S"))
        with open(GAMES_LOG, "a", encoding="utf-8") as f:
            f.write(json.dumps(game) + "\n")
        self.q.put(game)
        with self.lock:
            self.status["queued"] = self.q.qsize()
        return self.snapshot()

    def snapshot(self) -> dict:
        with self.lock:
            s = dict(self.status)
        s["remembered"] = len(self.exp)
        return s

    def _run(self):
        while True:
            game = self.q.get()
            with self.lock:
                self.status.update(busy=True, queued=self.q.qsize())
            try:
                res = self.study(game)
            except Exception as e:
                res = {"id": game.get("id"), "error": str(e)}
            with self.lock:
                self.status.update(busy=False, queued=self.q.qsize(), last=res)
                if "error" not in res:
                    self.status["games_studied"] += 1
                    self.status["positions_added"] += res.get("positions", 0)

    def study(self, game: dict) -> dict:
        from engine import fastboard as fb
        from engine.shards import ShardWriter
        from engine.teacher import Teacher, policy_from_lines
        if self.teacher is None:
            self.teacher = Teacher(threads=1, hash_mb=64, low_priority=True)
        tabula = game.get("tabula")            # "w" / "b" / None (analysis games: label only)
        tabula_color = {"w": chess.WHITE, "b": chess.BLACK}.get(tabula)
        board = chess.Board(game.get("startFen") or chess.STARTING_FEN)
        writer = ShardWriter(PLAYED_DIR, f"pl_{time.strftime('%Y%m%d_%H%M%S')}", 10_000, config.POLICY_SLOTS)
        positions = 0
        mistakes = []
        for uci in game.get("moves", []):
            try:
                mv = chess.Move.from_uci(uci)
            except ValueError:
                break
            if mv not in board.legal_moves or board.is_game_over():
                break
            lines = self.teacher.analyse(board, STUDY_NODES, multipv=4)
            if lines:
                mirrored = board.turn == chess.BLACK
                policy = [(fb.move_index(m, mirrored), p) for m, p in policy_from_lines(lines, config.DATAGEN_POLICY_TAU)]
                writer.add(fb.pack_board(board), policy, lines[0].wdl, cp=lines[0].cp, ply=board.ply())
                positions += 1
                if tabula_color is not None and board.turn == tabula_color and mv != lines[0].move:
                    played = next((ln for ln in lines if ln.move == mv), None)
                    if played is None:
                        only = self.teacher.engine.analyse(board, chess.engine.Limit(nodes=STUDY_NODES), root_moves=[mv])
                        sc = only.get("score")
                        if sc is not None:
                            w = sc.pov(board.turn).wdl(model="sf", ply=board.ply())
                            e_played = (w.wins + 0.5 * w.draws) / 1000.0
                        else:
                            e_played = lines[0].expected_score
                    else:
                        e_played = played.expected_score
                    loss = lines[0].expected_score - e_played
                    if loss >= MISTAKE:
                        san_bad, san_best = board.san(mv), board.san(lines[0].move)
                        self.exp.remember(board, mv, lines[0].move, loss, note=f"{san_bad}? -> {san_best}")
                        mistakes.append({"ply": board.ply(), "played": san_bad, "best": san_best, "loss": round(loss, 3)})
            board.push(mv)
        writer.flush()
        if mistakes:
            self.exp.save()
        return {"id": game.get("id"), "positions": positions, "mistakes": mistakes, "remembered_total": len(self.exp)}

