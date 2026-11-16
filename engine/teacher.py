"""
engine/teacher.py -- the Stockfish boundary.

Stockfish is used for exactly two things in this project, and both live
OUTSIDE the self-play loop:

  1. WARM START (engine/datagen.py): Stockfish scores positions so the
     network can first learn from a strong teacher (policy = which moves
     Stockfish likes, value = Stockfish's win/draw/loss estimate).
  2. MEASUREMENT (engine/match.py): rated games against Stockfish's
     Elo-limited mode, to put an honest number on playing strength.

The AlphaZero self-play modules (self_play.py, batched_selfplay.py,
rl_loop.py, rl_fast.py) never import this file; tests/test_phase5.py,
test_phase6.py and tests/test_fast_paths.py check that with an AST scan.
"""
import math
import os
import sys
import platform
import shutil
from dataclasses import dataclass
from typing import List, Optional, Tuple

import chess
import chess.engine

import config


def find_stockfish(explicit: Optional[str] = None) -> str:
    """Locates a Stockfish binary: explicit path > $TABULA_STOCKFISH >
    tools/stockfish (downloaded by `python tabula.py setup`) > PATH > common
    system locations. Raises FileNotFoundError with a helpful message."""
    candidates = []
    if explicit:
        candidates.append(explicit)
    if config.STOCKFISH_PATH:
        candidates.append(config.STOCKFISH_PATH)
    tools = os.path.join(config.TOOLS_DIR, "stockfish")
    if os.path.isdir(tools):
        windows = platform.system() == "Windows"
        for root, _dirs, files in os.walk(tools):
            for f in sorted(files):
                low = f.lower()
                if not low.startswith("stockfish"):
                    continue
                # a Linux/macOS build has no extension; never pick one on Windows
                if (windows and low.endswith(".exe")) or (not windows and "." not in low):
                    candidates.append(os.path.join(root, f))
    for name in ("stockfish", "stockfish.exe"):
        p = shutil.which(name)
        if p:
            candidates.append(p)
    candidates += ["/usr/games/stockfish", "/usr/bin/stockfish", "/usr/local/bin/stockfish",
                   "/opt/homebrew/bin/stockfish"]
    for c in candidates:
        if c and os.path.isfile(c) and (platform.system() == "Windows" or os.access(c, os.X_OK)):
            return c
    raise FileNotFoundError(
        "Stockfish not found. Run `python tabula.py setup` (downloads it into tools/), "
        "or set the TABULA_STOCKFISH environment variable to the binary's path.")


@dataclass
class Line:
    move: chess.Move
    cp: int                 # centipawns, side-to-move POV; mates mapped to +-(30000 - distance)
    mate: Optional[int]     # plies-agnostic UCI mate distance (moves), side-to-move POV, or None
    wdl: Tuple[int, int, int]  # per-mille win/draw/loss for the side to move
    depth: int

    @property
    def expected_score(self) -> float:
        """E = P(win) + 0.5 P(draw), with shorter mates preferred (and
        longer resistance preferred when getting mated) so the policy target
        always points at the fastest win."""
        w, d, _l = self.wdl
        e = (w + 0.5 * d) / 1000.0
        if self.mate is not None:
            if self.mate > 0:
                e = 1.0 - 0.01 * min(self.mate, 50)
            else:
                e = 0.0 + 0.01 * min(-self.mate, 50)
        return e


class Teacher:
    """A single Stockfish process. Not thread-safe; one per worker process."""

    def __init__(self, path: Optional[str] = None, threads: int = 1, hash_mb: int = 16,
                 extra_options: Optional[dict] = None, low_priority: bool = False):
        self.path = find_stockfish(path)
        popen_args = {}
        if low_priority:      # background study while someone is playing: never compete with the game
            if sys.platform == "win32":
                popen_args["creationflags"] = 0x00004000          # BELOW_NORMAL_PRIORITY_CLASS
            else:
                popen_args["preexec_fn"] = lambda: os.nice(10)
        self.engine = chess.engine.SimpleEngine.popen_uci(self.path, **popen_args)
        opts = {"Threads": threads, "Hash": hash_mb}
        self.has_wdl = "UCI_ShowWDL" in self.engine.options
        if self.has_wdl:
            opts["UCI_ShowWDL"] = True
        if extra_options:
            opts.update(extra_options)
        self.engine.configure(opts)
        self.name = self.engine.id.get("name", "Stockfish")

    def analyse(self, board: chess.Board, nodes: int, multipv: int = 1) -> List[Line]:
        infos = self.engine.analyse(board, chess.engine.Limit(nodes=nodes), multipv=multipv)
        if isinstance(infos, dict):
            infos = [infos]
        lines = []
        for info in infos:
            pv = info.get("pv")
            score = info.get("score")
            if not pv or score is None:
                continue
            pov = score.pov(board.turn)
            mate = pov.mate()
            cp = pov.score(mate_score=30000)
            wdl_info = info.get("wdl")
            if wdl_info is not None:
                w = wdl_info.pov(board.turn)
                wdl = (int(w.wins), int(w.draws), int(w.losses))
            else:
                w = pov.wdl(model="sf", ply=board.ply())
                wdl = (int(w.wins), int(w.draws), int(w.losses))
            lines.append(Line(move=pv[0], cp=int(cp), mate=mate, wdl=wdl, depth=int(info.get("depth", 0))))
        # python-chess returns multipv lines in rank order, but be explicit.
        lines.sort(key=lambda ln: -ln.expected_score)
        return lines

    def close(self):
        try:
            self.engine.quit()
        except Exception:
            try:
                self.engine.close()
            except Exception:
                pass

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()


CP_TIEBREAK_SCALE = 250.0


def policy_from_lines(lines: List[Line], tau: float) -> List[Tuple[chess.Move, float]]:
    """Soft policy target over the scored moves:
         logit(move) = (E(move) - E(best)) / tau  +  (cp(move) - cp(best)) / 250
    E is the expected score (win + draw/2). tau=0.04 means a move 0.04 worse in
    expected score (about 15 centipawns in a level position) gets e^-1 of the
    best move's weight. The centipawn term only matters once E saturates: in a
    position that is winning anyway, every winning move has E ~ 1, and
    without the tie-break the target would spread evenly over all of them
    instead of preferring the moves that actually make progress (a move
    250 cp less convincing gets an extra factor e^-1). Moves Stockfish did
    not list get 0."""
    if not lines:
        return []
    es = [ln.expected_score for ln in lines]
    cps = [max(-2000, min(2000, ln.cp)) for ln in lines]
    top = max(es)
    best_cp = max(cps)
    ws = [math.exp((e - top) / tau + (c - best_cp) / CP_TIEBREAK_SCALE) for e, c in zip(es, cps)]
    z = sum(ws)
    return [(ln.move, w / z) for ln, w in zip(lines, ws)]


def sample_line(lines: List[Line], tau: float, rng) -> chess.Move:
    """Picks the move the data-generation game actually plays."""
    if tau <= 0 or len(lines) == 1:
        return lines[0].move
    pol = policy_from_lines(lines, tau)
    r = rng.random()
    acc = 0.0
    for move, p in pol:
        acc += p
        if r <= acc:
            return move
    return pol[-1][0]
