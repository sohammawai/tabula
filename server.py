"""
server.py -- the local web app (FastAPI).

    python tabula.py serve        ->  http://127.0.0.1:8000

  * Play vs Tabula   -- click-to-move board, engine eval / principal
                        variation / top candidate moves after every reply.
  * Watch            -- Tabula plays itself live (streamed over a websocket),
                        only while a browser is watching.
  * Telemetry        -- training-loss and validation curves, data volume, and
                        the measured rating, read from logs/metrics.jsonl and
                        results/rating_latest.json.

Training and rating run as separate processes (`tabula.py all/train/rate`);
this server only reads their outputs, and reloads the network automatically
when a newer models/tabula.pt appears.
"""
import asyncio
import json
import os
import sys
import threading
import time
from typing import Optional

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import chess
import chess.engine
from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

import config
from engine.metrics_logger import MetricsLogger

STATIC_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")
app = FastAPI(title="Tabula")
# Windows can map .js to text/plain from the registry; the 3D scenes load as ES modules, which need the right type
import mimetypes
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("text/css", ".css")
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.middleware("http")
async def _no_stale_ui(request, call_next):
    # the UI changes between versions; make browsers revalidate instead of
    # running an old app.js against a new page
    resp = await call_next(request)
    if request.url.path == "/" or request.url.path.startswith("/static/"):
        resp.headers["Cache-Control"] = "no-cache"
    return resp


# ---------------------------------------------------------------------------
# engine holder: one network, reloaded when models/tabula.pt changes
# ---------------------------------------------------------------------------
class EngineHolder:
    def __init__(self):
        self.lock = threading.Lock()
        self.path = None
        self.mtime = None
        self.evaluator = None
        self._exp = None

    def experience(self):
        """Positions Tabula remembers from games it lost points in (engine/learn.py)."""
        try:
            if self._exp is None:
                from engine.learn import Experience
                self._exp = Experience()
            else:
                self._exp.reload()
        except Exception:
            return None
        return self._exp

    def model_path(self):
        from engine.uci import default_model_path
        return default_model_path()

    def get_search(self):
        from engine.inference import make_evaluator
        from engine.search import Search
        path = self.model_path()
        if path is None:
            return None
        mtime = os.path.getmtime(path)
        with self.lock:
            if path != self.path or mtime != self.mtime or self.evaluator is None:
                self.evaluator = make_evaluator(path, threads=max(1, min(4, (os.cpu_count() or 2) // 2)))
                self.path, self.mtime = path, mtime
            s = Search(self.evaluator)
        s.experience = self.experience()
        return s


engine = EngineHolder()


class Lc0Holder:
    """Tabula's network searched by Leela Chess Zero (folder lc0/, see engine/lc0_export.py).
    One engine process, shared; one search at a time."""

    def __init__(self):
        self.eng = None
        self.lock = asyncio.Lock()
        self.weights_mtime = None
        self.nps = 0.0                 # current NodesPerSecondLimit (0 = unlimited)

    @staticmethod
    def paths():
        from engine.match import LC0_DIR
        exe = os.path.join(LC0_DIR, "lc0.exe" if os.name == "nt" else "lc0")
        for w in ("tabula_lc0_fp16.pb.gz", "tabula_lc0.pb.gz"):
            wp = os.path.join(LC0_DIR, w)
            if os.path.exists(wp):
                return exe, wp
        return exe, None

    def available(self):
        exe, w = self.paths()
        return bool(w) and os.path.exists(exe)

    async def get(self):
        exe, w = self.paths()
        if not w or not os.path.exists(exe):
            return None
        m = os.path.getmtime(w)
        if self.eng is not None and m != self.weights_mtime:
            await self.close()
        if self.eng is None:
            backend = os.environ.get("TABULA_LC0_BACKEND", "onnx-dml" if os.name == "nt" else "onnx-cpu")
            _, self.eng = await chess.engine.popen_uci([exe, f"--weights={w}", f"--backend={backend}"],
                                                       cwd=os.path.dirname(exe))
            from engine.brilliant import configure
            await configure(self.eng)          # WDL, per-PV visit counts, per-move statistics
            self.weights_mtime = m
            self.nps = 0.0
        return self.eng

    async def set_nps(self, nps: float):
        """Cap lc0's speed (analysis in "smooth" mode leaves the graphics chip some room for the
        browser); bot moves always run uncapped."""
        if self.eng is not None and nps != self.nps and "NodesPerSecondLimit" in self.eng.options:
            await self.eng.configure({"NodesPerSecondLimit": nps})
            self.nps = nps
            set_priority(self.eng, "low" if nps > 0 else "normal")     # capped analysis also yields the processor first

    async def close(self):
        if self.eng is not None:
            try:
                await self.eng.quit()
            except Exception:
                pass
        self.eng = None


lc0 = Lc0Holder()


def set_priority(eng, level: str = "normal") -> bool:
    """OS scheduling for an engine process (Windows only; elsewhere it is left alone).
    "high": above-normal priority; "normal"; "low": below normal (it yields to the browser). In every case
    Windows is also told not to power-throttle it: otherwise a background process with no window is treated as unimportant
    and, on hybrid chips (Core Ultra and other P-core + E-core designs), kept on the slow efficiency cores
    at a low clock, which costs Stockfish most of its speed."""
    if os.name != "nt":
        return False
    try:
        pid = eng.transport.get_pid()
    except Exception:
        return False
    try:
        import ctypes
        from ctypes import wintypes

        class Throttle(ctypes.Structure):
            _fields_ = [("Version", wintypes.ULONG), ("ControlMask", wintypes.ULONG), ("StateMask", wintypes.ULONG)]

        k32 = ctypes.windll.kernel32
        h = k32.OpenProcess(0x0200, False, pid)          # PROCESS_SET_INFORMATION
        if not h:
            return False
        try:
            cls = {"high": 0x00008000, "low": 0x00004000}.get(level, 0x00000020)   # ABOVE_NORMAL / BELOW_NORMAL / NORMAL
            ok = k32.SetPriorityClass(h, cls)
            # ProcessPowerThrottling (4): control execution speed (1) with the state off (0) = full speed
            st = Throttle(1, 1, 0)
            k32.SetProcessInformation(h, 4, ctypes.byref(st), ctypes.sizeof(st))
            return bool(ok)
        finally:
            k32.CloseHandle(h)
    except Exception:
        return False


class SfHolder:
    """Stockfish (tools/stockfish19, else the training copy) for the website's evaluation:
    analysis, hints, review and the eval bar. Its own centipawns and WDL, so the numbers match
    what Stockfish shows anywhere else."""

    def __init__(self):
        self.eng = None
        self.lock = asyncio.Lock()
        self.name = None
        self.threads = None
        self.elo = None                # UCI_Elo when a limited-strength bot is playing, else None

    @staticmethod
    def path():
        p = os.environ.get("TABULA_SF_EVAL")
        if p and os.path.exists(p):
            return p
        d = os.path.join(config.TOOLS_DIR, "stockfish19")
        if os.path.isdir(d):
            for f in sorted(os.listdir(d)):
                low = f.lower()
                if low.startswith("stockfish") and (low.endswith(".exe") if os.name == "nt" else "." not in low):
                    return os.path.join(d, f)
        try:
            from engine.teacher import find_stockfish
            return find_stockfish()
        except Exception:
            return None

    def available(self):
        return self.path() is not None

    def label(self):
        if self.name:
            return self.name
        p = self.path() or ""
        return "Stockfish 19" if "stockfish19" in p.replace("\\", "/").lower() else "Stockfish"

    async def get(self, smooth=False):
        p = self.path()
        if not p:
            return None
        if self.eng is None:
            _, self.eng = await chess.engine.popen_uci(p)
            self.prio = None
            nm = self.eng.id.get("name", "Stockfish")
            self.name = " ".join(nm.split()[:2]) if nm.lower().startswith("stockfish") else nm
            opts = {"Hash": 1024, "UCI_ShowWDL": True}
            await self.eng.configure({k: v for k, v in opts.items() if k in self.eng.options})
        cores = os.cpu_count() or 2
        threads = max(1, cores // 2) if smooth else max(1, cores - 2)    # leave the browser some CPU
        if threads != self.threads and "Threads" in self.eng.options:
            await self.eng.configure({"Threads": threads})
            self.threads = threads
        # Smooth analysis also runs below normal priority, so the browser (and the bots' own
        # engines) always get the processor first and the page never stutters; bot moves and
        # review go back to normal priority
        want = "low" if smooth else "normal"
        if want != getattr(self, "prio", None) and set_priority(self.eng, want):
            self.prio = want
        return self.eng

    async def set_elo(self, elo):
        """Limit Stockfish to a playing strength (the Stockfish bots), or None for full strength.
        Evaluation and Mr. Brilliant always run at full strength."""
        if self.eng is None or elo == self.elo or "UCI_LimitStrength" not in self.eng.options:
            return
        if elo:
            o = self.eng.options["UCI_Elo"]
            elo = max(o.min or 1320, min(o.max or 3190, int(elo)))
            await self.eng.configure({"UCI_LimitStrength": True, "UCI_Elo": elo})
        else:
            await self.eng.configure({"UCI_LimitStrength": False})
        self.elo = elo or None


sf = SfHolder()


# the most lines an analysis may ask for: more than any position has legal moves (the most known is 218)
MAX_LINES = 256


def _sf_info(board, lines, final=False, elapsed=0.0, name="Stockfish"):
    """Stockfish MultiPV infos -> the same message shape as _ws_info, with Stockfish's own cp."""
    out = []
    for info in lines:
        pv = info.get("pv") or []
        sc = info.get("score")
        if not pv or sc is None:
            continue
        pov = sc.pov(board.turn)
        wdl = info.get("wdl")
        w = wdl.pov(board.turn) if wdl is not None else pov.wdl(model="sf", ply=board.ply())
        q = (w.wins - w.losses) / 1000.0
        out.append({"pv": [m.uci() for m in pv], "q": round(q, 4), "cp": pov.score(mate_score=100000),
                    "mate": pov.mate(), "wdl": [int(w.wins), int(w.draws), int(w.losses)], "nodes": int(info.get("nodes", 0)), "depth": info.get("depth", 0),
                    "seldepth": info.get("seldepth", 0), "nps": info.get("nps", 0), "time": info.get("time", elapsed)})
    if not out:
        return None
    top = out[0]
    t = float(top["time"] or elapsed)
    return {
        # every line shares the same search, so each gets the full node count ("visits")
        "lines": [{"pv": l["pv"], "q": l["q"], "cp": l["cp"], "visits": top["nodes"]} for l in out],
        "cp": top["cp"], "mate": top["mate"], "value": top["q"], "depth": top["depth"], "seldepth": top["seldepth"],
        "nodes": top["nodes"], "tree": top["nodes"], "time": round(t, 2), "nps": int(top["nps"] or 0),
        "pv": top["pv"][:16], "best": top["pv"][0], "final": final, "engine": "stockfish", "engine_name": name,
        "wdl": top["wdl"],            # win / draw / loss per thousand, for the side to move (the evaluation bar's draw band)
        "top": [],
    }


# ---------------------------------------------------------------------------
# no repeating: a bot keeps the game going. It never plays a move that brings back a position
# already seen in this game, unless every other move leaves it clearly losing -- then (and only
# then) it may take the repetition.
# ---------------------------------------------------------------------------
LOSING_PCT = 30.0          # expected score (%) below which a bot counts as "losing"


def repeating_moves(board):
    out = []
    for mv in list(board.legal_moves):
        board.push(mv)
        if board.is_repetition(2):
            out.append(mv)
        board.pop()
    return out


def fresh_roots(board, msg):
    """(root moves without repetitions or None, the repeating moves)."""
    if not msg.get("norepeat"):
        return None, []
    rep = repeating_moves(board)
    if not rep:
        return None, []
    fresh = [m for m in board.legal_moves if m not in rep]
    return (fresh or None), (rep if fresh else [])


async def repetition_if_losing(eng, board, rep, best_info, limit, game):
    """The move to repeat with when the best new move is losing and repeating is better, else None."""
    from engine import brilliant as B
    w = B.win_pct(best_info, board) if best_info else None
    if not rep or w is None or w >= LOSING_PCT:
        return None
    if limit is not None and limit.nodes:
        short = chess.engine.Limit(nodes=max(1, int(limit.nodes * 0.3)))
    else:
        short = chess.engine.Limit(time=max(0.1, min(1.5, ((limit.time if limit is not None else None) or 1.0) * 0.3)))
    info = await eng.analyse(board, short, root_moves=rep, game=game)
    w2 = B.win_pct(info, board)
    if w2 is not None and w2 > w and info.get("pv"):
        print(f"[norepeat] losing ({w:.0f}%): allowing the repetition {board.san(info['pv'][0])} ({w2:.0f}%)")
        return info["pv"][0]
    return None


async def run_sf(ws, msg, board, stop):
    """Search with Stockfish, streaming info like the other engines. False if it is unavailable."""
    import time as _t
    gid = msg.get("id")
    try:
        eng = await sf.get(smooth=bool(msg.get("smooth")))
    except Exception as e:
        print(f"[stockfish] could not start: {e}")
        sf.eng = None
        return False
    if eng is None:
        return False
    mode = msg.get("mode", "time")
    if mode == "nodes":
        # node counts in the app are sized for the neural engines (~1-10k/s); Stockfish searches
        # roughly 1000x more positions per second, so scale them up to a comparable think time
        limit = chess.engine.Limit(nodes=max(1, int(msg.get("nodes", 1000))) * 1000)
    elif mode == "clock":
        t, inc = max(0.05, float(msg.get("time", 60))), max(0.0, float(msg.get("inc", 0)))
        limit = chess.engine.Limit(white_clock=t, black_clock=t, white_inc=inc, black_inc=inc)
    elif mode == "infinite":
        limit = None
    else:
        limit = chess.engine.Limit(time=max(0.02, float(msg.get("movetime", 2.0))))
    brilliant = msg.get("style") == "brilliant" and limit is not None
    defensive = msg.get("style") == "defensive" and limit is not None
    from engine import styles as STY
    styled = msg.get("style") if msg.get("style") in STY.STYLES and limit is not None else None   # Hawk, Glacier, Fox, Corsair, Bastion
    catting = msg.get("style") == "cat" and limit is not None                                       # Tabby (engine/cat.py)
    nemesis = msg.get("style") == "nemesis" and limit is not None                                   # Nemesis (engine/nemesis.py)
    nem_human = nemesis and (msg.get("nemesis") or {}).get("strength") == "human"
    elo = int(msg.get("elo") or 0) or None
    # a defensive bot needs its five lines even when held to an Elo (your own bots can be both)
    # analysis may ask for many lines (the search tree overlay: up to every legal move); bots keep their own
    # (the five new styles search one line at full strength first, like plain Stockfish; their
    # MultiPV comparison comes after, as extra thinking time: engine/styles.py finish())
    multipv = 1 if brilliant or catting or nemesis else 5 if defensive else 1 if styled else 1 if elo else max(1, min(MAX_LINES, int(msg.get("multipv", 1))))
    if nem_human:                      # Nemesis at a human strength: its moves come from Maia, the search is only a guard
        limit = chess.engine.Limit(time=0.25)
    if defensive and mode not in ("clock", "nodes"):
        limit = chess.engine.Limit(time=max(0.05, float(msg.get("movetime", 2.0)) * float(msg.get("think", 1.0))))
    if brilliant and mode == "clock":
        # same time plan as the other bots, a little longer: the sacrifice checks come on top
        from engine import brilliant as B
        limit, _ = B.budget(time_left=t, inc=inc)
    elif brilliant and mode not in ("nodes",):
        limit = chess.engine.Limit(time=max(0.05, float(msg.get("movetime", 2.0)) * float(msg.get("think", 1.0))))
    async with sf.lock:
        await sf.set_elo(elo)
        t0, last, stopped = _t.monotonic(), 0.0, False
        roots, rep_moves = fresh_roots(board, msg)
        an = await eng.analysis(board, limit, multipv=multipv, game="tabula-eval", root_moves=roots)
        with an:
            while True:
                if stop.is_set() and not stopped:
                    an.stop()
                    stopped = True
                try:
                    await asyncio.wait_for(an.get(), timeout=0.1)
                except asyncio.TimeoutError:
                    continue
                except chess.engine.AnalysisComplete:
                    break
                now = _t.monotonic()
                if now - last >= 0.25:
                    info = _sf_info(board, list(an.multipv), elapsed=now - t0, name=sf.label())
                    if info:
                        await ws.send_json({"type": "info", "id": gid, **info})
                    last = now
            best = await an.wait()
            info = _sf_info(board, list(an.multipv), final=True, elapsed=_t.monotonic() - t0, name=sf.label()) or {}
        mv = best.move if best and best.move else next(iter(roots or board.legal_moves))
        extra = {}
        lines = [l for l in an.multipv if l.get("pv")]
        repeat_mv = None
        if rep_moves and lines and not stop.is_set():
            try:
                repeat_mv = await repetition_if_losing(eng, board, rep_moves, lines[0], limit, "tabula-eval")
            except Exception as e:
                print(f"[norepeat] check failed: {e}")
        if repeat_mv is not None:
            mv, brilliant, defensive, styled, catting, nemesis = repeat_mv, False, False, None, False, False
        if defensive and lines:
            try:
                from engine import defensive as D
                res = D.pick(board, lines)
                mv = res["move"]
                extra = {"engine_best": res["best"].uci(), "defensive": res["why"]}
            except Exception as e:
                print(f"[defensive] pick failed: {e}")
        if styled and lines and not stop.is_set():
            try:
                if mode == "clock":
                    from engine import brilliant as B
                    more = 0.5 * B.budget(time_left=t, inc=inc)[0].time
                elif getattr(limit, "time", None):
                    more = 0.5 * limit.time
                else:
                    more = 0.3
                res = await STY.finish(eng, board, lines[0], styled, more, game="tabula-eval")
                mv = res["move"]
                extra = {"engine_best": res["best"].uci(), "style": res["why"]}
            except Exception as e:
                print(f"[{styled}] pick failed: {e}")
        if (catting or nemesis) and lines and not stop.is_set():
            try:
                if nem_human:
                    more = 0.3
                elif mode == "clock":
                    from engine import brilliant as B
                    more = 0.5 * B.budget(time_left=t, inc=inc)[0].time
                elif getattr(limit, "time", None):
                    more = 0.5 * limit.time
                else:
                    more = 0.3
                if catting:
                    from engine import cat as CAT
                    res = await CAT.choose(eng, board, lines[0], msg.get("cat"), more, roots=roots, game="tabula-eval")
                    extra = {"engine_best": res["best"].uci(), "cat": res["why"]}
                else:
                    from engine import nemesis as NEM
                    res = await NEM.choose(eng, board, lines[0], msg.get("nemesis"), more, roots=roots, game="tabula-eval")
                    extra = {"engine_best": res["best"].uci(), "nemesis": res["why"]}
                mv = res["move"]
            except Exception as e:
                print(f"[{'cat' if catting else 'nemesis'}] pick failed: {e}")
        if brilliant and lines and not stop.is_set():
            from engine import brilliant as B

            async def note(text):
                await ws.send_json({"type": "phase", "id": gid, "text": text})
            try:
                screen_l, verify_l = B.sf_budget(limit)
                spot = bool(msg.get("spot"))
                res = await B.pick_sf(eng, board, lines[0], screen_l, verify_l, game="tabula-eval",
                                      on_check=None if spot else note, stopped=stop.is_set,
                                      exclude=rep_moves, steer=not spot, tuning=msg.get("tuning", "aggressive"))
                mv = res["move"]
                extra = {"brilliant": res["brilliant"], "checked": res["checked"], "engine_best": res["best"].uci(),
                         "creative": res.get("creative")}
            except Exception as e:
                print(f"[brilliant] check failed: {e}")
                extra = {"brilliant": None}
        await ws.send_json({"type": "bestmove", "id": gid, **info, "uci": mv.uci(), "engine_best": mv.uci(),
                            "engine": "stockfish", **extra})
    return True


def _lc0_info(board, lines, final=False, elapsed=0.0):
    """lc0 analysis lines -> the same message shape as _ws_info."""
    from engine.search import q_to_cp
    out, total = [], 0
    for info in lines:
        pv = info.get("pv") or []
        if not pv:
            continue
        sc = info.get("score")
        wdl = info.get("wdl")
        if wdl is not None:
            w = wdl.pov(board.turn)
            q = (w.wins - w.losses) / 1000.0
        elif sc is not None:
            w = sc.pov(board.turn).wdl(model="sf", ply=board.ply())
            q = (w.wins - w.losses) / 1000.0
        else:
            q = 0.0
        n = int(info.get("nodes", 0))
        total += n
        mate = sc.pov(board.turn).mate() if sc is not None else None
        out.append({"pv": [m.uci() for m in pv], "q": round(q, 4), "cp": q_to_cp(q), "visits": n, "mate": mate,
                    "depth": info.get("depth", 0), "seldepth": info.get("seldepth", 0),
                    "nps": info.get("nps", 0), "time": info.get("time", elapsed)})
    if not out:
        return None
    top = out[0]
    t = float(top["time"] or elapsed)
    return {
        "lines": [{k: l[k] for k in ("pv", "q", "cp", "visits")} for l in out],
        "cp": top["cp"], "mate": top["mate"], "value": top["q"], "depth": top["depth"],
        "seldepth": top["seldepth"], "nodes": total, "tree": total, "time": round(t, 2),
        "nps": int(top["nps"] or total / max(t, 1e-6)), "pv": top["pv"][:16], "best": top["pv"][0],
        "final": final, "engine": "lc0",
        "top": [{"uci": l["pv"][0], "visits": l["visits"], "q": l["q"], "prior": 0} for l in out],
    }


async def run_lc0(ws, msg, board, stop):
    """Search with lc0, streaming info like Tabula's own search. Returns False if lc0 is unavailable."""
    import time as _t
    gid = msg.get("id")
    try:
        eng = await lc0.get()
    except Exception as e:
        print(f"[lc0] could not start: {e}")
        lc0.eng = None
        return False
    if eng is None:
        return False
    mode = msg.get("mode", "time")
    brilliant = msg.get("style") == "brilliant" and mode != "infinite"
    verify_limit = None
    if brilliant:
        from engine import brilliant as B
        limit, verify_limit = B.budget(
            time_left=float(msg.get("time", 60)) if mode == "clock" else None,
            inc=float(msg.get("inc", 0) or 0) if mode == "clock" else 0.0,
            movetime=max(0.02, float(msg.get("movetime", 2.0)) * float(msg.get("think", 1.0))) if mode not in ("clock", "nodes") else None,
            nodes=max(1, int(msg.get("nodes", 1000))) if mode == "nodes" else None)
    elif mode == "nodes":
        limit = chess.engine.Limit(nodes=max(1, int(msg.get("nodes", 1000))))
    elif mode == "clock":
        t, inc = max(0.05, float(msg.get("time", 60))), max(0.0, float(msg.get("inc", 0)))
        limit = chess.engine.Limit(white_clock=t, black_clock=t, white_inc=inc, black_inc=inc)
    elif mode == "infinite":
        limit = None
    else:
        limit = chess.engine.Limit(time=max(0.02, float(msg.get("movetime", 2.0))))
    multipv = 5 if brilliant else max(1, min(MAX_LINES, int(msg.get("multipv", 1))))
    strings = []
    async with lc0.lock:
        await lc0.set_nps(max(0.0, float(msg.get("nps_limit", 0) or 0)))
        t0, last = _t.monotonic(), 0.0
        try:
            # remembered mistakes (engine/learn.py) apply at the board: lc0 simply never considers the
            # move Tabula once lost points with in this exact position
            root, rep_moves = fresh_roots(board, msg)
            if msg.get("learn"):
                exp = engine.experience()
                hit = exp.lookup(board._transposition_key()) if exp is not None else None
                pool = root or list(board.legal_moves)
                if hit is not None and hit[0] in pool and len(pool) > 1:
                    root = [m for m in pool if m != hit[0]]
                    print(f"[learn] avoiding {board.san(hit[0])} (remembered mistake)")
            an = await eng.analysis(board, limit, multipv=multipv, game="tabula-web", root_moves=root)
        except Exception as e:
            print(f"[lc0] search failed: {e}")
            await lc0.close()
            return False
        with an:
            stopped = False
            while True:
                if stop.is_set() and not stopped:
                    an.stop()
                    stopped = True
                try:
                    got = await asyncio.wait_for(an.get(), timeout=0.1)
                    if got.get("string"):
                        strings.append(got["string"])
                except asyncio.TimeoutError:
                    continue
                except chess.engine.AnalysisComplete:
                    break
                now = _t.monotonic()
                if now - last >= 0.25:
                    info = _lc0_info(board, list(an.multipv), elapsed=now - t0)
                    if info:
                        await ws.send_json({"type": "info", "id": gid, **info})
                    last = now
            best = await an.wait()
            info = _lc0_info(board, list(an.multipv), final=True, elapsed=_t.monotonic() - t0) or {}
        mv = best.move if best and best.move else (board.legal_moves and next(iter(root or board.legal_moves)))
        extra = {}
        lines = [l for l in an.multipv if l.get("pv")]
        if rep_moves and lines and not stop.is_set():
            try:
                repeat_mv = await repetition_if_losing(eng, board, rep_moves, lines[0], limit, "tabula-web")
                if repeat_mv is not None:
                    mv, brilliant = repeat_mv, False
            except Exception as e:
                print(f"[norepeat] check failed: {e}")
        if brilliant and lines and not stop.is_set():
            from engine import brilliant as B

            async def note(text):
                await ws.send_json({"type": "phase", "id": gid, "text": text})
            try:
                spot = bool(msg.get("spot"))
                res = await B.pick(eng, board, lines, strings, verify_limit, game="tabula-web",
                                   on_check=None if spot else note, stopped=stop.is_set, creative=not spot, tuning=msg.get("tuning", "aggressive"))
                mv = res["move"]
                extra = {"brilliant": res["brilliant"], "checked": res["checked"], "engine_best": res["best"].uci(),
                         "creative": res.get("creative")}
            except Exception as e:
                print(f"[brilliant] check failed: {e}")
                extra = {"brilliant": None}
        await ws.send_json({"type": "bestmove", "id": gid, **info, "uci": mv.uci(), "engine_best": mv.uci(),
                            "engine": "lc0", **extra})
    return True
learner = None


def get_learner():
    global learner
    if learner is None:
        from engine.learn import Learner
        learner = Learner(engine.experience())
    return learner


class GameIn(BaseModel):
    id: int = 0
    startFen: str = chess.STARTING_FEN
    moves: list = []
    result: str = "*"
    reason: str = ""
    tabula: Optional[str] = None
    level: int = 8
    tc: str = "none"


@app.post("/api/games")
def api_games(g: GameIn):
    """A finished game from the web app: logged, then studied by Stockfish in
    the background so Tabula learns from it (see engine/learn.py)."""
    try:
        return get_learner().submit(g.dict())
    except Exception as e:
        return JSONResponse({"error": str(e)}, status_code=500)


@app.get("/api/learning")
def api_learning():
    try:
        return get_learner().snapshot()
    except Exception as e:
        return {"error": str(e)}


def _san_line(board: chess.Board, moves):
    b = board.copy()
    out = []
    for m in moves:
        if m not in b.legal_moves:
            break
        out.append(b.san(m))
        b.push(m)
    return out


def _search_info(board: chess.Board, r):
    order = sorted(range(len(r.moves)), key=lambda i: -r.visits[i])[:5]
    return {
        "best": board.san(r.best_move), "cp": r.cp, "mate": r.mate_in, "nodes": r.tree_nodes,
        "nps": int(r.nodes / max(r.time_sec, 1e-6)), "time": round(r.time_sec, 2),
        "pv": _san_line(board, r.pv),
        "top": [{"san": board.san(r.moves[i]), "visits": r.visits[i],
                 "q": round(r.q_values[i], 3), "prior": round(r.priors[i], 3)} for i in order],
    }


# ---------------------------------------------------------------------------
# play vs engine
# ---------------------------------------------------------------------------
class PlayState:
    def __init__(self):
        self.board = chess.Board()
        self.human = chess.WHITE
        self.think = 2.0
        self.last_info = None
        self.search = None
        self.lock = threading.Lock()


play = PlayState()


class NewGame(BaseModel):
    color: str = "white"
    think: float = 2.0


class MoveReq(BaseModel):
    uci: str


def _state():
    b = play.board
    outcome = b.outcome(claim_draw=True)
    hist_board = chess.Board()
    sans = []
    for m in b.move_stack:
        sans.append(hist_board.san(m))
        hist_board.push(m)
    return {
        "fen": b.fen(), "turn": "white" if b.turn else "black",
        "human": "white" if play.human else "black",
        "status": "over" if outcome else "ongoing",
        "result": outcome.result() if outcome else None,
        "reason": outcome.termination.name.lower().replace("_", " ") if outcome else None,
        "check": b.is_check(),
        "legal": [m.uci() for m in b.legal_moves] if b.turn == play.human and not outcome else [],
        "history": sans, "last": b.move_stack[-1].uci() if b.move_stack else None,
        "engine": play.last_info, "think": play.think,
    }


def _engine_reply():
    if play.board.is_game_over(claim_draw=True):
        return
    if play.search is None:
        play.search = engine.get_search()
    if play.search is None:
        play.last_info = {"error": "no trained model yet -- run `python tabula.py train`"}
        return
    r = play.search.search(play.board, movetime=play.think)
    play.last_info = _search_info(play.board, r)
    play.board.push(r.best_move)


@app.post("/api/play/new")
def api_new(req: NewGame):
    with play.lock:
        play.board = chess.Board()
        play.human = chess.WHITE if req.color.lower() != "black" else chess.BLACK
        play.think = max(0.2, min(30.0, req.think))
        play.last_info = None
        play.search = engine.get_search()
        if play.human == chess.BLACK:
            _engine_reply()
        return _state()


@app.post("/api/play/move")
def api_move(req: MoveReq):
    with play.lock:
        try:
            move = chess.Move.from_uci(req.uci)
        except ValueError:
            return JSONResponse({"error": "bad move"}, status_code=400)
        if play.board.turn != play.human or move not in play.board.legal_moves:
            return JSONResponse({"error": "illegal move"}, status_code=400)
        play.board.push(move)
        _engine_reply()
        return _state()


@app.post("/api/play/undo")
def api_undo():
    with play.lock:
        for _ in range(2):
            if play.board.move_stack:
                play.board.pop()
        while play.board.move_stack and play.board.turn != play.human:
            play.board.pop()
        play.last_info = None
        if play.search:
            play.search.clear()
        return _state()


@app.get("/api/play/state")
def api_state():
    with play.lock:
        return _state()


# ---------------------------------------------------------------------------
# status / telemetry
# ---------------------------------------------------------------------------
@app.get("/api/status")
def api_status():
    path = engine.model_path()
    meta = {}
    if path:
        try:
            import torch
            p = torch.load(path, map_location="cpu", weights_only=False)
            meta = {"network": p.get("network_config"), "step": p.get("step"),
                    "data_positions": p.get("data_positions")}
        except Exception:
            pass
    rating = None
    rp = os.path.join(config.RESULTS_DIR, "rating_latest.json")
    if os.path.exists(rp):
        try:
            rating = json.load(open(rp))
        except Exception:
            pass
    gpu = None
    try:
        from engine.inference import gpu_preference
        gpu = gpu_preference()
    except Exception:
        pass
    return {"model": os.path.basename(path) if path else None,
            "model_time": os.path.getmtime(path) if path else None, "meta": meta,
            "rating": rating, "cpu_count": os.cpu_count(), "gpu": gpu,
            "lc0": lc0.available(), "lc0_rating": _latest_rating("lc0 search"),
            "brilliant_rating": _latest_rating("Mr. Brilliant"),
            "sf": sf.available(), "sf_name": sf.label()}


def _latest_rating(label_part):
    """Newest results/rating_*.json whose label mentions label_part."""
    import glob
    for f in sorted(glob.glob(os.path.join(config.RESULTS_DIR, "rating_*.json")), reverse=True):
        try:
            d = json.load(open(f))
        except Exception:
            continue
        if label_part in (d.get("label") or ""):
            return d.get("estimate")
    return None


_TB_CACHE = {}


@app.get("/api/tablebase")
def api_tablebase(fen: str):
    """Endgame tablebase (7 pieces or fewer) from the Lichess tablebase server, cached.
    The browser can't call it directly from here without CORS trouble, so the server asks."""
    import urllib.parse
    import urllib.request
    try:
        board = chess.Board(fen)
    except ValueError:
        return JSONResponse({"error": "bad fen"}, status_code=400)
    if len(board.piece_map()) > 7:
        return {"error": "too many pieces"}
    key = board.fen()
    if key in _TB_CACHE:
        return _TB_CACHE[key]
    url = "https://tablebase.lichess.ovh/standard?fen=" + urllib.parse.quote(key)
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Tabula chess engine"})
        with urllib.request.urlopen(req, timeout=4) as r:
            d = json.loads(r.read().decode())
    except Exception as e:
        return {"error": f"tablebase unavailable ({type(e).__name__})"}
    out = {"category": d.get("category"), "dtz": d.get("dtz"), "dtm": d.get("dtm"),
           "moves": [{k: m.get(k) for k in ("uci", "san", "category", "dtz", "dtm")} for m in d.get("moves", [])[:8]]}
    if len(_TB_CACHE) > 5000:
        _TB_CACHE.clear()
    _TB_CACHE[key] = out
    return out


# ---------------------------------------------------------------------------
# "Why this move": engine/explain.py. Stockfish supplies the facts (lines, threats, the best
# move); Tabula's network supplies its own picture of the position (policy and value, no search).
# ---------------------------------------------------------------------------
class ExplainIn(BaseModel):
    fen: str = chess.STARTING_FEN
    moves: list = []           # the game up to the position, in UCI
    move: str = ""             # the move to explain
    seconds: float = 0.45      # how long Stockfish looks at it (Settings)


_EXPLAIN_CACHE: dict = {}
_explain_net = {"path": None, "mtime": None, "ev": None, "lock": threading.Lock()}


def _network_view(board, mv):
    """The network's policy and value for `board`, on a small CPU evaluator of its own (the
    engine's evaluator may be busy on the GPU, and is not safe to share between threads)."""
    from engine.explain import network_view
    from engine.inference import make_evaluator
    path = engine.model_path()
    if path is None:
        return None
    n = _explain_net
    with n["lock"]:
        mtime = os.path.getmtime(path)
        if n["ev"] is None or n["path"] != path or n["mtime"] != mtime:
            n["ev"] = make_evaluator(path, backend="onnx", threads=1)
            n["path"], n["mtime"] = path, mtime
        return network_view(n["ev"], board, mv)


_explain_sf = {"eng": None, "lock": asyncio.Lock()}


async def _explain_engine():
    if _explain_sf["eng"] is None:
        p = sf.path()
        if not p:
            return None
        _, eng = await chess.engine.popen_uci(p)
        opts = {"Hash": 64, "Threads": 2, "UCI_ShowWDL": True}
        await eng.configure({k: v for k, v in opts.items() if k in eng.options})
        _explain_sf["eng"] = eng
    return _explain_sf["eng"]


class ComparePosition(BaseModel):
    fen: str
    moves: list[str] = []
    tuning: str = "aggressive"
    # which of the three to run (the ones whose arrows are switched on); the others don't search at all
    profiles: list[str] = ["stockfish", "brilliant", "boa"]
    # "max": Mr. Brilliant on his own at full power (every core, a big hash, normal priority), and his
    # baseline search sent along so the page's evaluation bar and lines can show it
    power: str = "normal"


async def _compare_pass(eng, board, seconds, session, tuning="aggressive", profiles=("stockfish", "brilliant", "boa"), with_info=False):
    from engine import brilliant, defensive

    want = set(profiles)
    limit = chess.engine.Limit(time=seconds)
    choices, depth, extra = {}, None, {}
    # Stockfish's own move, which Mr. Brilliant also starts from (his baseline: is a sacrifice "not losing")
    if want & {"stockfish", "brilliant"}:
        best = await eng.analyse(board, limit, game=session)
        depth = best.get("depth")
        if with_info:
            extra["info"] = _sf_info(board, [best], final=True, elapsed=seconds, name="Mr. Brilliant")
        if "stockfish" in want:
            choices["stockfish"] = best["pv"][0]
        if "brilliant" in want:
            attacking = await brilliant.pick_sf(eng, board, best, *brilliant.sf_budget(limit), game=session, tuning=tuning)
            choices["brilliant"] = attacking["move"]
            # his own evaluation: the position after the move he would play (a sacrifice or a set-up can
            # be a little below Stockfish's best), for the marker on the page's evaluation bar
            mine = best
            if attacking["move"] != best["pv"][0]:
                try:
                    mine = await eng.analyse(board, chess.engine.Limit(time=max(0.1, seconds * 0.3)),
                                             root_moves=[attacking["move"]], game=session)
                except chess.engine.EngineError:
                    mine = None
            bi = _sf_info(board, [mine], final=True, elapsed=seconds, name="Mr. Brilliant") if mine else None
            if bi:
                extra["brilliant_eval"] = {k: bi[k] for k in ("cp", "mate", "value", "wdl", "depth")} | {"pv": bi["pv"][:10]}
            if with_info:
                extra["sacrifice"] = bool(attacking.get("brilliant"))
    if "boa" in want:
        candidates = await eng.analyse(board, limit, multipv=5, game=session)
        choices["boa"] = defensive.pick(board, candidates)["move"]
        if depth is None and candidates:
            depth = candidates[0].get("depth")
    return {"moves": {name: {"uci": move.uci(), "san": board.san(move)}
                      for name, move in choices.items()}, "depth": depth, **extra}


class _LiveEngine:
    """Mr. Brilliant at full power: wraps his engine so the page sees his search as it runs, not only
    at the end of each pass. Every search he makes (his main one, the sacrifice screens and checks)
    adds to one running node count; nodes per second is the current search's own; the evaluation,
    depth and line are his main search's deepest so far, so they never drop back when a new pass
    starts over from depth 1. tick() is sent about four times a second."""

    def __init__(self, eng, board, name):
        self._eng, self._board, self._fen, self._name = eng, board, board.fen(), name
        self.t0 = time.monotonic()
        self.done = 0               # nodes of the searches that have finished
        self.cur = None             # the search running now
        self.best, self.best_depth = None, -1

    def __getattr__(self, k):
        return getattr(self._eng, k)

    async def analyse(self, board, limit, *, multipv=None, game=None, info=chess.engine.INFO_ALL, root_moves=None, options={}):
        main = multipv is None and root_moves is None and board.fen() == self._fen
        an = await self._eng.analysis(board, limit, multipv=multipv, game=game, info=info, root_moves=root_moves, options=options)
        self.cur = (an, main)
        try:
            with an:
                async for _ in an:
                    if main:
                        self._keep(an.info)
                await an.wait()
            if main:
                self._keep(an.info)
        finally:
            self.done += int(an.info.get("nodes", 0) or 0)
            self.cur = None
        return an.info if multipv is None else an.multipv

    def _keep(self, info):
        d = info.get("depth") or 0
        if info.get("pv") and info.get("score") is not None and d >= self.best_depth:
            self.best, self.best_depth = dict(info), d

    def snapshot(self):
        if self.best is None:
            return None
        out = _sf_info(self._board, [self.best], elapsed=time.monotonic() - self.t0, name=self._name)
        if not out:
            return None
        an = self.cur[0] if self.cur else None
        live = an.info if an is not None else {}
        nodes = self.done + int(live.get("nodes", 0) or 0)
        nps = int(live.get("nps", 0) or 0) or out["nps"]
        out.update(nodes=nodes, tree=nodes, nps=nps, time=round(time.monotonic() - self.t0, 2), final=False)
        return out


def _comparison_board(q):
    board = chess.Board(q.fen)
    if not board.is_valid():
        raise ValueError("Invalid position")
    for move in q.moves:
        board.push_uci(move)
    return board


# Mr. Brilliant at full power keeps one engine between connections: pausing (the engines-off switch)
# or leaving and coming back finds his hash table still full, so his depth climbs back almost at once
# instead of starting over. One full-power search at a time; the next one waits for the last to stop.
_BRILL_FULL = {"eng": None, "session": object(), "lock": asyncio.Lock(), "threads": None}


async def _brill_engine(path, threads):
    eng = _BRILL_FULL["eng"]
    if eng is not None:
        try:
            await asyncio.wait_for(eng.ping(), timeout=3)
        except Exception:
            try:
                eng.transport.close()
            except Exception:
                pass
            eng = _BRILL_FULL["eng"] = None
    if eng is None:
        _, eng = await chess.engine.popen_uci(path)
        opts = {"UCI_ShowWDL": True, "Threads": threads, "Hash": 512}
        await eng.configure({k: v for k, v in opts.items() if k in eng.options})
        set_priority(eng, "normal")
        _BRILL_FULL.update(eng=eng, session=object(), threads=threads)
    return eng


@app.websocket("/ws/compare")
async def live_comparison(ws: WebSocket):
    await ws.accept()
    engine_process = None
    worker = None
    receiver = None
    holds_full = False

    async def deepen(board, tuning, profiles, power):
        nonlocal engine_process
        path = sf.path()
        if not path:
            await ws.send_json({"error": "Stockfish is unavailable."})
            return
        full = power == "max"
        cores = os.cpu_count() or 2
        seconds = 0.35
        if full:
            # all but two hardware threads, so the browser and Windows keep enough to draw the page
            # without stutter (every last thread, at a raised priority, starved them: the page lagged)
            await _BRILL_FULL["lock"].acquire()
            nonlocal holds_full
            holds_full = True
            eng = await _brill_engine(path, max(1, cores - 2))
            session = _BRILL_FULL["session"]
        else:
            _, engine_process = await chess.engine.popen_uci(path)
            opts = {"UCI_ShowWDL": True, "Threads": 2, "Hash": 64}
            await engine_process.configure({k: v for k, v in opts.items() if k in engine_process.options})
            set_priority(engine_process, "normal")
            session = object()
            eng = engine_process
        if not full:
            while True:
                await ws.send_json(await _compare_pass(engine_process, board, seconds, session, tuning, profiles))
                seconds *= 1.6
        live = _LiveEngine(eng, board, "Mr. Brilliant")
        lock = asyncio.Lock()

        async def ticker():          # his numbers about four times a second, between the passes too
            while True:
                await asyncio.sleep(0.25)
                snap = live.snapshot()
                if snap:
                    async with lock:
                        await ws.send_json({"tick": snap})

        tick_task = asyncio.create_task(ticker())
        try:
            while True:
                res = await _compare_pass(live, board, seconds, session, tuning, profiles, with_info=True)
                snap = live.snapshot()
                if snap:
                    res["info"] = snap
                async with lock:
                    await ws.send_json(res)
                seconds *= 1.6
        finally:
            tick_task.cancel()

    try:
        q = ComparePosition(**await ws.receive_json())
        board = _comparison_board(q)
        if board.is_game_over() or board.is_repetition(3) or board.is_fifty_moves():
            await ws.send_json({"moves": {}})
            return
        profiles = [p for p in q.profiles if p in ("stockfish", "brilliant", "boa")]
        if not profiles:
            await ws.send_json({"moves": {}, "idle": True})
            return
        worker = asyncio.create_task(deepen(board, q.tuning, profiles, q.power))
        receiver = asyncio.create_task(ws.receive())
        done, _ = await asyncio.wait([worker, receiver], return_when=asyncio.FIRST_COMPLETED)
        if worker in done:
            await worker
    except WebSocketDisconnect:
        pass
    except (ValueError, OSError, chess.engine.EngineError):
        await ws.send_json({"error": "Stockfish comparison unavailable."})
    finally:
        tasks = [task for task in (worker, receiver) if task]
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        if holds_full:                       # (the shared full-power engine stays, with its hash)
            _BRILL_FULL["lock"].release()
        if engine_process:
            try:
                await asyncio.wait_for(engine_process.quit(), timeout=2)
            except (TimeoutError, chess.engine.EngineError):
                engine_process.transport.close()
        try:
            await ws.close()
        except (RuntimeError, WebSocketDisconnect):
            pass


@app.post("/api/compare")
async def compare_moves(q: ComparePosition, request: Request):
    try:
        board = _comparison_board(q)
    except ValueError:
        return JSONResponse({"error": "Invalid position."}, status_code=400)
    if board.is_game_over() or board.is_repetition(3) or board.is_fifty_moves():
        return {"moves": {}}

    # Use the explanation engine so continuous board analysis can keep running.
    async with _explain_sf["lock"]:
        if await request.is_disconnected():
            return {"moves": {}}
        try:
            eng = await _explain_engine()
            if eng is None:
                return JSONResponse({"error": "Stockfish is unavailable."}, status_code=503)
            return await _compare_pass(eng, board, 0.35, object(), q.tuning, q.profiles)
        except (OSError, chess.engine.EngineError):
            _explain_sf["eng"] = None
            return JSONResponse({"error": "Stockfish could not finish. Try again."}, status_code=503)


@app.post("/api/explain")
async def api_explain(q: ExplainIn):
    from engine import explain as X
    try:
        board = chess.Board(q.fen)
        for u in q.moves:
            board.push_uci(u)
        mv = chess.Move.from_uci(q.move)
    except ValueError:
        return JSONResponse({"error": "bad position or move"}, status_code=400)
    if mv not in board.legal_moves:
        return JSONResponse({"error": "that move is not legal here"}, status_code=400)
    prev = board.peek().uci() if board.move_stack else ""
    key = (board.fen(), prev, mv.uci(), round(float(q.seconds or 0.45), 2))
    if key in _EXPLAIN_CACHE:
        return _EXPLAIN_CACHE[key]
    out = {"san": board.san(mv), "uci": mv.uci(), "net": None, "why": None, "engine": None, "note": None}
    try:
        out["net"] = await asyncio.to_thread(_network_view, board, mv)
    except Exception as e:
        print(f"[explain] network view failed: {e}")
    # a small Stockfish of its own, so a question never waits for (or disturbs) a running search
    try:
        eng = await _explain_engine()
    except Exception as e:
        print(f"[explain] Stockfish could not start: {e}")
        eng = None
    if eng is None:
        out["note"] = "Stockfish is not installed, so there is no explanation in words."
        return out
    async with _explain_sf["lock"]:
        try:
            out["why"] = await X.explain(eng, board, mv, seconds=max(0.15, min(3.0, float(q.seconds or 0.45))), game="tabula-explain")
            out["engine"] = sf.label()
        except Exception as e:
            print(f"[explain] failed: {e}")
            _explain_sf["eng"] = None
            out["note"] = "The explanation could not be worked out for this move."
    if out["why"] is not None:
        if len(_EXPLAIN_CACHE) > 400:
            _EXPLAIN_CACHE.clear()
        _EXPLAIN_CACHE[key] = out
    return out


class HumanIn(BaseModel):
    fen: str = chess.STARTING_FEN
    moves: list = []           # the game up to the position, in UCI (Maia looks at the last 8 positions)
    seconds: float = 0.3       # how long Stockfish looks at the candidates, per pass


_HUMAN_CACHE: dict = {}


@app.post("/api/human")
async def api_human(q: HumanIn):
    """What a human of each rating plays here. Maia's nine networks (1100-1900, trained on Lichess
    games: engine/maia.py) give the odds of every move; Stockfish judges each candidate. The page
    mixes them for the rating on its slider (static/features/rated.js), so dragging needs no new call."""
    from engine import maia
    from engine.explain import win_pct
    try:
        board = chess.Board(q.fen)
        for u in q.moves:
            board.push_uci(u)
    except ValueError:
        return JSONResponse({"error": "bad position"}, status_code=400)
    if board.is_game_over():
        return {"moves": [], "over": True}
    ratings = maia.available()
    if not ratings:
        return {"moves": [], "error": "The Maia networks are not installed. Run: python scripts/get_maia.py"}
    secs = max(0.1, min(3.0, float(q.seconds or 0.3)))
    key = (board.fen(), " ".join(m.uci() for m in board.move_stack[-8:]), round(secs, 2))
    if key in _HUMAN_CACHE:
        return _HUMAN_CACHE[key]
    try:
        pol = await asyncio.to_thread(maia.policies, board, ratings)
    except Exception as e:
        print(f"[human] Maia failed: {e}")
        return JSONResponse({"error": "Maia could not read this position."}, status_code=500)
    # candidates: each network's likeliest moves until 92% of its odds are covered (at most 7)
    cands = []
    for r in ratings:
        acc = 0.0
        for mv, p in sorted(pol[r].items(), key=lambda kv: -kv[1])[:7]:
            if mv not in cands:
                cands.append(mv)
            acc += p
            if acc >= 0.92:
                break
    evals, best, engine_name = {}, None, None
    try:
        eng = await _explain_engine()
    except Exception as e:
        print(f"[human] Stockfish could not start: {e}")
        eng = None
    if eng is not None:
        async with _explain_sf["lock"]:
            try:
                def pack(info):
                    pv = info.get("pv") or []
                    sc = info["score"].pov(board.turn)
                    return {"win": round(win_pct(info, board), 1), "cp": sc.score(mate_score=100000), "mate": sc.mate(), "pv": pv}
                top = await eng.analyse(board, chess.engine.Limit(time=secs), multipv=min(3, board.legal_moves.count()), game="tabula-human")
                top = [i for i in (top if isinstance(top, list) else [top]) if i.get("pv")]
                for i in top:
                    evals.setdefault(i["pv"][0], pack(i))
                    if i["pv"][0] not in cands:
                        cands.append(i["pv"][0])
                best = top[0]["pv"][0] if top else None
                rest = [m for m in cands if m not in evals]
                if rest:
                    more = await eng.analyse(board, chess.engine.Limit(time=secs), multipv=len(rest), root_moves=rest, game="tabula-human")
                    for i in (more if isinstance(more, list) else [more]):
                        if i.get("pv"):
                            evals.setdefault(i["pv"][0], pack(i))
                if best is not None:                  # a shallower look can flatter a move: never above the best
                    cap = evals[best]["win"]
                    for m, e in evals.items():
                        if m != best and e["win"] > cap:
                            e["win"] = cap
                engine_name = sf.label()
            except Exception as e:
                print(f"[human] Stockfish failed: {e}")
                _explain_sf["eng"] = None
    out_moves = []
    for mv in cands:
        e = evals.get(mv) or {}
        b = board.copy(stack=False)
        line = []
        for m in (e.get("pv") or [mv])[:6]:
            if m not in b.legal_moves:
                break
            line.append(b.san(m))
            b.push(m)
        out_moves.append({"uci": mv.uci(), "san": board.san(mv), "p": {str(r): round(pol[r].get(mv, 0.0), 5) for r in ratings},
                          "win": e.get("win"), "cp": e.get("cp"), "mate": e.get("mate"), "line": line})
    out = {"ratings": ratings, "moves": out_moves, "best": best.uci() if best else None,
           "legal": board.legal_moves.count(), "engine": engine_name, "turn": "w" if board.turn else "b"}
    if len(_HUMAN_CACHE) > 300:
        _HUMAN_CACHE.clear()
    _HUMAN_CACHE[key] = out
    return out


# ------------------------------------------------------------------ Nemesis: your games, studied
_nem_study = None
_hunt = None


def nem_study():
    global _nem_study
    if _nem_study is None:
        from engine import nemesis as NEM
        _nem_study = NEM.Study()
    return _nem_study


class NemStudyIn(BaseModel):
    games: list = []            # the page's own history (it keeps the last 80 games)
    depth: str = "quick"


@app.post("/api/nemesis/study")
def api_nemesis_study(q: NemStudyIn):
    from engine import nemesis as NEM
    added = NEM.add_page_games(q.games)
    st = nem_study().start(q.depth if q.depth in NEM.NODES else "quick")
    return {"added": added, **st}


@app.get("/api/nemesis/status")
def api_nemesis_status():
    from engine import nemesis as NEM
    st = nem_study().snapshot()
    games = NEM.all_games()
    done = NEM.studied()
    st["games"] = len(games)
    st["unstudied"] = sum(1 for g in games if NEM._game_key(g) not in done)
    return st


@app.get("/api/nemesis/profile")
def api_nemesis_profile():
    from engine import nemesis as NEM
    try:
        return NEM.profile()
    except Exception as e:
        print(f"[nemesis] profile failed: {e}")
        return JSONResponse({"error": str(e)}, status_code=500)


@app.post("/api/nemesis/stop")
def api_nemesis_stop():
    nem_study().cancel()
    return nem_study().snapshot()


@app.post("/api/nemesis/forget")
def api_nemesis_forget():
    from engine import nemesis as NEM
    nem_study().cancel()
    NEM.forget()
    return {"ok": True}


# ------------------------------------------------------------------ the Novelty hunter
def hunt():
    global _hunt
    if _hunt is None:
        from engine import novelty as NOV
        _hunt = NOV.Hunt()
    return _hunt


@app.post("/api/novelty/start")
def api_novelty_start(q: dict):
    return hunt().start(q or {})


@app.get("/api/novelty/status")
def api_novelty_status():
    return hunt().snapshot()


@app.post("/api/novelty/stop")
def api_novelty_stop():
    hunt().cancel()
    return hunt().snapshot()


@app.get("/api/novelty/list")
def api_novelty_list():
    from engine import novelty as NOV
    from engine.openings import OPENING_LINES
    fams = []
    for name, _ in OPENING_LINES:
        f = name.split(",")[0].split(":")[0].strip()
        if f not in fams:
            fams.append(f)
    return {"items": NOV.load(), "families": fams, "positions": len(NOV.positions(dict(NOV.DEFAULTS))[0])}


@app.post("/api/novelty/mark")
def api_novelty_mark(q: dict):
    from engine import novelty as NOV
    st = q.get("status")
    if st not in ("new", "starred", "dismissed"):
        return JSONResponse({"error": "bad status"}, status_code=400)
    return {"ok": NOV.mark(str(q.get("id")), st)}


@app.get("/api/openings")
def api_openings():
    from engine.openings import OPENING_LINES, opening_moves
    return [{"name": name, "uci": [m.uci() for m in opening_moves(line)]} for name, line in OPENING_LINES]


@app.get("/api/metrics")
def api_metrics(limit: int = 4000):
    events = MetricsLogger().read_recent_events(limit)
    keep = ("distill_val", "distill_step", "datagen", "rating", "rating_level", "rl_iteration")
    slim = [e for e in events if e.get("type") in keep]
    return JSONResponse(slim[-limit:])


# ---------------------------------------------------------------------------
# engine socket: the play app keeps the game itself and asks for searches.
#   -> {"cmd":"go","id":n,"fen":start,"moves":[uci..],"mode":"time|nodes|clock|infinite",
#       "movetime":s,"nodes":n,"time":s,"inc":s}
#   -> {"cmd":"stop"}        play the best move found so far, now
#   -> {"cmd":"newgame"}     forget the search tree
#   <- {"type":"info",...} several times a second, then {"type":"bestmove",...}
# ---------------------------------------------------------------------------
def _ws_info(r, final=False, lines=None):
    from engine.search import q_to_cp
    order = sorted(range(len(r.moves)), key=lambda i: -r.visits[i])[:6]
    return {
        "lines": [{"pv": [m.uci() for m in pv], "q": round(q, 4), "cp": q_to_cp(q), "visits": n}
                  for pv, q, n in (lines or [])],
        "cp": r.cp, "mate": r.mate_in, "value": round(r.value, 4), "depth": r.depth, "seldepth": r.seldepth,
        "nodes": r.nodes, "tree": r.tree_nodes, "time": round(r.time_sec, 2),
        "nps": int(r.nodes / max(r.time_sec, 1e-6)), "pv": [m.uci() for m in r.pv[:16]],
        "best": r.best_move.uci(), "final": final,
        "top": [{"uci": r.moves[i].uci(), "visits": r.visits[i], "q": round(r.q_values[i], 4),
                 "prior": round(r.priors[i], 4)} for i in order],
    }


@app.websocket("/ws/overlay")
async def ws_overlay(ws: WebSocket):
    """Analysis on top of a game in progress (Watch: Live analysis). It has its own Stockfish
    process, so it never waits for, or stops, the engines that are playing: the game goes on
    underneath. How much of the computer it may use is its strength (see engine_for). Each "go" replaces the position being analysed;
    the search runs until the next one, streaming the same info as the analysis board."""
    import time as _t
    await ws.accept()
    eng = None
    task = None

    # A search is ended by asking Stockfish to stop and letting it finish, never by cancelling the task:
    # cancelling one that is still starting leaves the engine library waiting forever.
    async def analyse(job, gid, board, multipv):
        t0, last = _t.monotonic(), 0.0
        an = await eng.analysis(board, None, multipv=multipv, game="tabula-overlay")
        job["an"] = an
        if job["stop"]:
            an.stop()
        with an:
            async for _ in an:
                now = _t.monotonic()
                if now - last >= 0.3 and not job["stop"]:
                    info = _sf_info(board, list(an.multipv), elapsed=now - t0, name=sf.label())
                    if info:
                        await ws.send_json({"type": "info", "id": gid, **info})
                    last = now

    async def finish(job):
        if job is None:
            return
        job["stop"] = True
        if job["an"] is not None:
            job["an"].stop()
        try:
            await asyncio.wait_for(asyncio.shield(job["task"]), timeout=5)
        except Exception:
            pass

    try:
        path = sf.path()
        if not path:
            await ws.send_json({"type": "error", "text": "Stockfish is unavailable"})
            return
        # Strength (Watch > Live analysis): how much of the computer the analysis may use.
        #   full:     every core at normal priority, the same as the analysis board. The bots' own
        #             search shares the processor with it, so they think more slowly.
        #   balanced: half the cores, normal priority.
        #   light:    at most two threads at low priority: the bots always come first.
        # Each strength keeps its own process (priority is set when a process starts).
        cores = os.cpu_count() or 2
        POWER = {"full": (max(1, cores - 1), False, 1024), "balanced": (max(1, cores // 2), False, 512),
                 "light": (max(1, min(2, cores // 4)), True, 128)}
        power = None

        async def engine_for(want):
            nonlocal eng, power
            want = want if want in POWER else "full"
            if eng is not None and power == want:
                return eng
            if eng is not None:
                try:
                    await asyncio.wait_for(eng.quit(), timeout=2)
                except Exception:
                    pass
            threads, low, hash_mb = POWER[want]
            extra = {}
            if low:
                extra = {"creationflags": 0x00004000} if os.name == "nt" else {"preexec_fn": lambda: os.nice(10)}
            _, eng = await chess.engine.popen_uci(path, **extra)
            opts = {"UCI_ShowWDL": True, "Threads": threads, "Hash": hash_mb}
            await eng.configure({k: v for k, v in opts.items() if k in eng.options})
            set_priority(eng, "low" if low else "normal")
            power = want
            return eng

        while True:
            msg = await ws.receive_json()
            await finish(task)
            task = None
            if msg.get("cmd") != "go":
                continue
            try:
                board = chess.Board(msg.get("fen") or chess.STARTING_FEN)
                for u in msg.get("moves") or []:
                    board.push_uci(u)
            except ValueError:
                await ws.send_json({"type": "error", "id": msg.get("id"), "text": "bad position"})
                continue
            if board.is_game_over():
                await ws.send_json({"type": "over", "id": msg.get("id")})
                continue
            multipv = max(1, min(MAX_LINES, int(msg.get("multipv", 3))))
            await engine_for(msg.get("power"))
            task = {"stop": False, "an": None}
            task["task"] = asyncio.create_task(analyse(task, msg.get("id"), board, multipv))
    except (WebSocketDisconnect, RuntimeError):
        pass
    except (OSError, chess.engine.EngineError) as e:
        print(f"[overlay] {e}")
    finally:
        await finish(task)
        if eng is not None:
            try:
                await asyncio.wait_for(eng.quit(), timeout=2)
            except Exception:
                eng.transport.close() if hasattr(eng, "transport") else None


@app.websocket("/ws/engine")
async def ws_engine(ws: WebSocket):
    await ws.accept()
    loop = asyncio.get_running_loop()
    st = {"search": None, "stop": None, "task": None}

    async def run_go(msg):
        gid = msg.get("id")
        if st["search"] is None:
            st["search"] = await loop.run_in_executor(None, engine.get_search)
        search = st["search"]
        if search is None:
            await ws.send_json({"type": "error", "id": gid, "text": "no trained model yet"})
            return
        search.info_interval = 0.25
        search.experience = engine.experience()
        try:
            board = chess.Board(msg.get("fen") or chess.STARTING_FEN)
            for u in msg.get("moves") or []:
                board.push_uci(u)
        except ValueError:
            await ws.send_json({"type": "error", "id": gid, "text": "bad position"})
            return
        if not any(board.legal_moves):
            await ws.send_json({"type": "bestmove", "id": gid, "uci": None})
            return
        if msg.get("engine") == "stockfish":
            stop = threading.Event()
            st["stop"] = stop
            if await run_sf(ws, msg, board, stop):
                return
        if msg.get("engine") == "lc0" and not float(msg.get("temp", 0) or 0):
            stop = threading.Event()
            st["stop"] = stop
            if await run_lc0(ws, msg, board, stop):
                return
        mode = msg.get("mode", "time")
        kw = {}
        if mode == "nodes":
            kw["nodes"] = max(1, int(msg.get("nodes", 1000)))
        elif mode == "clock":
            kw["clock"] = {"time": max(0.05, float(msg.get("time", 60))), "inc": max(0.0, float(msg.get("inc", 0))),
                           "movestogo": None}
        elif mode == "infinite":
            kw["movetime"] = 24 * 3600.0
        else:
            kw["movetime"] = max(0.02, float(msg.get("movetime", 2.0)))
        stop = threading.Event()
        st["stop"] = stop
        q: asyncio.Queue = asyncio.Queue()

        multipv = max(1, min(MAX_LINES, int(msg.get("multipv", 1))))

        def cb(r):
            info = _ws_info(r, lines=search.lines(multipv) if multipv > 1 else None)
            loop.call_soon_threadsafe(q.put_nowait, info)

        fut = loop.run_in_executor(None, lambda: search.search(board, stop_event=stop, info_callback=cb, **kw))
        while not fut.done():
            try:
                info = await asyncio.wait_for(q.get(), timeout=0.1)
                await ws.send_json({"type": "info", "id": gid, **info})
            except asyncio.TimeoutError:
                pass
        r = await fut
        move = r.best_move
        temp = float(msg.get("temp", 0) or 0)
        if temp > 0 and len(r.moves) > 1:
            # weaker levels: sample from the search's visit counts (or the
            # network's priors when the search was tiny) at this temperature
            import numpy as np
            vis = np.asarray(r.visits, dtype=np.float64)
            w = vis if vis.sum() >= 24 else np.asarray(r.priors, dtype=np.float64)
            w = np.maximum(w, 1e-12) ** (1.0 / temp)
            move = r.moves[int(np.random.default_rng().choice(len(w), p=w / w.sum()))]
        if msg.get("norepeat") and r.value > LOSING_PCT / 50.0 - 1.0:
            rep_moves = repeating_moves(board)
            if move in rep_moves:
                fresh = [(r.visits[i], m) for i, m in enumerate(r.moves) if m not in rep_moves and r.visits[i] > 0]
                if fresh:
                    move = max(fresh, key=lambda x: x[0])[1]
        info = _ws_info(r, final=True, lines=search.lines(multipv) if multipv > 1 else None)
        await ws.send_json({"type": "bestmove", "id": gid, **info, "uci": move.uci(), "engine_best": r.best_move.uci()})

    async def stop_current():
        if st["task"] is not None and not st["task"].done():
            st["stop"].set() if st["stop"] else None
            try:
                await st["task"]
            except Exception:
                pass

    try:
        while True:
            msg = await ws.receive_json()
            cmd = msg.get("cmd")
            if cmd == "go":
                await stop_current()
                st["task"] = asyncio.create_task(run_go(msg))
            elif cmd == "stop":
                if st["stop"] is not None:
                    st["stop"].set()
            elif cmd == "newgame":
                await stop_current()
                if st["search"] is not None:
                    st["search"].clear()
            elif cmd == "status":
                path = engine.model_path()
                await ws.send_json({"type": "status", "model": os.path.basename(path) if path else None})
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        if st["stop"] is not None:
            st["stop"].set()


# ---------------------------------------------------------------------------
# watch: Tabula vs Tabula, streamed
# ---------------------------------------------------------------------------
watchers: set = set()


@app.websocket("/ws/watch")
async def ws_watch(ws: WebSocket):
    await ws.accept()
    watchers.add(ws)
    try:
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        pass
    finally:
        watchers.discard(ws)


async def _broadcast(msg):
    dead = []
    for ws in list(watchers):
        try:
            await ws.send_json(msg)
        except Exception:
            dead.append(ws)
    for ws in dead:
        watchers.discard(ws)


async def _watch_loop():
    loop = asyncio.get_running_loop()
    from engine.openings import all_openings
    import random
    openings = all_openings()
    while True:
        if not watchers:
            await asyncio.sleep(1.0)
            continue
        search = await loop.run_in_executor(None, engine.get_search)
        if search is None:
            await _broadcast({"type": "info", "text": "no trained model yet"})
            await asyncio.sleep(5.0)
            continue
        name, moves = random.choice(openings)
        board = chess.Board()
        for m in moves[:random.randint(0, 6)]:
            board.push(m)
        await _broadcast({"type": "new_game", "fen": board.fen(), "opening": name})
        while watchers and not board.is_game_over(claim_draw=True) and board.ply() < 300:
            r = await loop.run_in_executor(None, lambda: search.search(board, movetime=0.8))
            info = _search_info(board, r)
            san = board.san(r.best_move)
            board.push(r.best_move)
            await _broadcast({"type": "move", "san": san, "uci": r.best_move.uci(), "fen": board.fen(),
                              "ply": board.ply(), "info": info})
            await asyncio.sleep(0.4)
        out = board.outcome(claim_draw=True)
        await _broadcast({"type": "game_over", "result": out.result() if out else "*",
                          "reason": out.termination.name.lower() if out else "move limit"})
        await asyncio.sleep(3.0)


@app.on_event("startup")
async def _startup():
    asyncio.create_task(_watch_loop())


@app.get("/")
def index():
    return FileResponse(os.path.join(STATIC_DIR, "index.html"))
