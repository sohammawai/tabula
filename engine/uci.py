"""
engine/uci.py -- the Universal Chess Interface front-end.

With this, the network + search is a normal chess engine: load
`tabula_uci.bat` (Windows) / `python tabula.py uci` into Arena, CuteChess,
BanksiaGUI, Nibbler, or run it as a Lichess bot, and the rating matches in
engine/match.py talk to it exactly the way they talk to Stockfish.

Supported: uci, isready, setoption, ucinewgame, position (startpos/fen +
moves), go (wtime btime winc binc movestogo movetime nodes infinite), stop,
quit. The search runs on a background thread so `stop` works mid-search.
"""
import os
import sys
import threading
import time
from typing import Optional

import chess

import config

ENGINE_NAME = "Tabula 2.0"
ENGINE_AUTHOR = "Tabula project (AlphaZero-style network + MCTS)"


def default_model_path() -> Optional[str]:
    for cand in (os.path.join(config.MODELS_DIR, "tabula.pt"),
                 os.path.join(config.MODELS_DIR, "warmstart", "best.pt"),
                 os.path.join(config.MODELS_DIR, "warmstart", "latest.pt")):
        if os.path.exists(cand):
            return cand
    return None


class UciEngine:
    def __init__(self, model_path: Optional[str] = None, backend: str = "auto", threads: int = 0,
                 batch_size: int = 0, out=None):
        self.out = out or sys.stdout
        self.options = {
            "Model": model_path or default_model_path() or "",
            "Backend": backend,
            "Threads": threads or min(8, os.cpu_count() or 2),
            "BatchSize": batch_size or 0,  # 0 = auto (bigger on a GPU)
            "Nodes": 0,                      # 0 = use the clock
            "MoveOverhead": 100,             # ms reserved per move for process/pipe latency
            "CPuct": int(config.SEARCH_CPUCT * 100),
            "FpuReduction": int(config.SEARCH_FPU_REDUCTION * 100),
            "PolicyTemp": int(config.SEARCH_POLICY_TEMPERATURE * 100),
        }
        self.board = chess.Board()
        self.search = None
        self._loaded_key = None
        self._thread: Optional[threading.Thread] = None
        self._stop = threading.Event()
        self._lock = threading.Lock()

    # -------------------------------------------------------------- io
    def send(self, line: str):
        with self._lock:
            self.out.write(line + "\n")
            self.out.flush()

    # -------------------------------------------------------------- setup
    def _ensure_loaded(self):
        key = (self.options["Model"], self.options["Backend"], self.options["Threads"],
               self.options["BatchSize"], self.options["CPuct"], self.options["FpuReduction"],
               self.options["PolicyTemp"], self.options["MoveOverhead"])
        if key == self._loaded_key and self.search is not None:
            return
        from engine.inference import make_evaluator
        from engine.search import Search
        path = self.options["Model"]
        if not path or not os.path.exists(path):
            raise FileNotFoundError(f"no trained model found (Model option = {path!r}); train one first "
                                    f"with `python tabula.py train`, or set the Model option")
        ev = make_evaluator(path, backend=self.options["Backend"], threads=int(self.options["Threads"]))
        self.search = Search(ev, batch_size=int(self.options["BatchSize"]),
                             cpuct=self.options["CPuct"] / 100.0,
                             fpu_reduction=self.options["FpuReduction"] / 100.0,
                             policy_temperature=max(0.05, self.options["PolicyTemp"] / 100.0),
                             move_overhead=self.options["MoveOverhead"] / 1000.0)
        self._loaded_key = key

    # -------------------------------------------------------------- commands
    def cmd_uci(self):
        self.send(f"id name {ENGINE_NAME}")
        self.send(f"id author {ENGINE_AUTHOR}")
        self.send(f"option name Model type string default {self.options['Model'] or '<empty>'}")
        self.send("option name Backend type combo default auto var auto var gpu var onnx var onnx-int8 var torch")
        self.send(f"option name Threads type spin default {self.options['Threads']} min 1 max 128")
        self.send(f"option name BatchSize type spin default {self.options['BatchSize']} min 0 max 256")
        self.send("option name Nodes type spin default 0 min 0 max 100000000")
        self.send(f"option name MoveOverhead type spin default {self.options['MoveOverhead']} min 0 max 5000")
        self.send(f"option name CPuct type spin default {self.options['CPuct']} min 10 max 1000")
        self.send(f"option name FpuReduction type spin default {self.options['FpuReduction']} min 0 max 200")
        self.send(f"option name PolicyTemp type spin default {self.options['PolicyTemp']} min 10 max 500")
        self.send("uciok")

    def cmd_setoption(self, args: str):
        # setoption name <id> [value <x>]
        parts = args.split(" value ", 1)
        name = parts[0].replace("name", "", 1).strip()
        value = parts[1].strip() if len(parts) > 1 else ""
        for k in self.options:
            if k.lower() == name.lower():
                if isinstance(self.options[k], int):
                    try:
                        self.options[k] = int(value)
                    except ValueError:
                        pass
                else:
                    self.options[k] = "" if value == "<empty>" else value
                return

    def cmd_position(self, args: str):
        tokens = args.split()
        if not tokens:
            return
        if tokens[0] == "startpos":
            board = chess.Board()
            rest = tokens[1:]
        elif tokens[0] == "fen":
            if "moves" in tokens:
                mi = tokens.index("moves")
                fen = " ".join(tokens[1:mi])
                rest = tokens[mi:]
            else:
                fen = " ".join(tokens[1:])
                rest = []
            board = chess.Board(fen)
        else:
            return
        if rest and rest[0] == "moves":
            for mv in rest[1:]:
                board.push_uci(mv)
        self.board = board

    def cmd_go(self, args: str):
        self.wait()
        tokens = args.split()
        opts = {}
        i = 0
        while i < len(tokens):
            t = tokens[i]
            if t in ("wtime", "btime", "winc", "binc", "movestogo", "movetime", "nodes", "depth", "mate"):
                if i + 1 < len(tokens):
                    try:
                        opts[t] = int(tokens[i + 1])
                    except ValueError:
                        pass
                i += 2
            else:
                if t == "infinite":
                    opts["infinite"] = True
                i += 1
        self._ensure_loaded()
        board = self.board.copy()
        self._stop.clear()
        self._thread = threading.Thread(target=self._think, args=(board, opts), daemon=True)
        self._thread.start()

    def _think(self, board: chess.Board, opts: dict):
        nodes = movetime = clock = None
        if opts.get("infinite"):
            nodes = 10 ** 9
        elif "nodes" in opts:
            nodes = max(1, opts["nodes"])
        elif "movetime" in opts:
            movetime = opts["movetime"] / 1000.0
        elif "wtime" in opts or "btime" in opts:
            mine = "wtime" if board.turn == chess.WHITE else "btime"
            inc = "winc" if board.turn == chess.WHITE else "binc"
            clock = {"time": opts.get(mine, 0) / 1000.0, "inc": opts.get(inc, 0) / 1000.0,
                     "movestogo": opts.get("movestogo")}
        elif self.options["Nodes"]:
            nodes = int(self.options["Nodes"])
        else:
            nodes = 800
        if self.options["Nodes"] and nodes is None:
            nodes = int(self.options["Nodes"])
        t0 = time.perf_counter()
        try:
            res = self.search.search(board, nodes=nodes, movetime=movetime, clock=clock,
                                     stop_event=self._stop, info_callback=self._info)
            self._info(res)
            self.send(f"bestmove {res.best_move.uci()}")
        except Exception as e:  # never leave a GUI hanging without a bestmove
            self.send(f"info string error: {e}")
            legal = list(board.legal_moves)
            self.send(f"bestmove {legal[0].uci() if legal else '0000'}")

    def _info(self, r):
        nps = int(r.nodes / max(r.time_sec, 1e-6))
        if r.mate_in is not None:
            score = f"mate {r.mate_in}"
        else:
            score = f"cp {r.cp}"
        pv = " ".join(m.uci() for m in r.pv)
        self.send(f"info depth {r.depth} seldepth {r.seldepth} nodes {r.tree_nodes} nps {nps} "
                  f"score {score} time {int(r.time_sec*1000)} pv {pv}")

    def wait(self):
        if self._thread is not None and self._thread.is_alive():
            self._thread.join()

    def run(self, stream=None):
        stream = stream or sys.stdin
        for raw in stream:
            line = raw.strip()
            if not line:
                continue
            cmd, _, args = line.partition(" ")
            if cmd == "uci":
                self.cmd_uci()
            elif cmd == "isready":
                try:
                    self._ensure_loaded()
                except Exception as e:
                    self.send(f"info string {e}")
                self.send("readyok")
            elif cmd == "setoption":
                self.cmd_setoption(args)
            elif cmd == "ucinewgame":
                self.wait()
                if self.search is not None:
                    self.search.clear()
            elif cmd == "position":
                self.wait()
                self.cmd_position(args)
            elif cmd == "go":
                self.cmd_go(args)
            elif cmd == "stop":
                self._stop.set()
                self.wait()
            elif cmd == "quit":
                self._stop.set()
                self.wait()
                break
            elif cmd == "d":
                self.send(str(self.board))
        self._stop.set()
        self.wait()
