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
import re
import sys
import threading
import time
from typing import List, Optional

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
from engine.power import gov as power_gov   # noqa: E402  (how much of the computer Tabula may use)
POWER = power_gov()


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
            threads = POWER.threads(max(1, min(4, (os.cpu_count() or 2) // 2)))
            if path != self.path or mtime != self.mtime or self.evaluator is None or threads != getattr(self, "ev_threads", None):
                self.evaluator = make_evaluator(path, threads=threads)
                self.path, self.mtime, self.ev_threads = path, mtime, threads
            s = Search(self.evaluator)
        s.experience = self.experience()
        return s


engine = EngineHolder()


class StopOrder(threading.Event):
    """The order to end one search. It is made together with the request, before the search exists, so an order that comes
    early is never lost; and it is heard at once (tell), not at the search's next look. unwanted: nobody waits for the
    answer any more (the page asked something else, or is gone); without it the search ends and still gives its move, as
    "Move now" needs."""

    def __init__(self):
        super().__init__()
        self._told, self.unwanted = [], False

    def drop(self):
        self.unwanted = True
        self.set()

    def tell(self, call):
        self._told.append(call)
        if self.is_set():
            call()

    def set(self):
        super().set()
        for call in self._told:
            try:
                call()
            except Exception:
                pass


class EngineTurn:
    """One engine process, several pages: `async with EngineTurn(holder, stop, endless) as mine`. An analysis that would
    run for ever (the board of another tab) makes way for whoever asks next, so a game in one tab never waits for a board
    left open in another. Everybody else waits in line. A request called off while it waits gives up its place (mine is False)."""

    def __init__(self, holder, stop=None, endless=False):
        self.holder, self.stop, self.endless, self.mine = holder, stop, endless, False

    async def __aenter__(self):
        h = self.holder
        queue = h.__dict__.setdefault("queue", [])
        # first come, first served; whoever waits for a move goes before an analysis without an end
        queue.insert(len(queue) if self.endless else sum(not t.endless for t in queue), self)
        try:
            while h.lock.locked() or queue[0] is not self:
                other = getattr(h, "running", None)
                if other is not None and other[1] and other[0] is not None and other[0] is not self.stop:
                    other[0].set()
                if self.stop is not None and self.stop.is_set():
                    return False
                await asyncio.sleep(0.01)
            await h.lock.acquire()             # (free, and nobody else is first: at once)
            h.running, self.mine = (self.stop, self.endless), True
            return True
        finally:
            queue.remove(self)

    async def __aexit__(self, *exc):
        if self.mine:
            self.holder.running, self.mine = None, False
            self.holder.lock.release()
        return False


class Lc0Holder:
    """Tabula's network searched by Leela Chess Zero (folder lc0/, see engine/lc0_export.py).
    One engine process, shared; one search at a time."""

    def __init__(self):
        self.eng = None
        self.lock = asyncio.Lock()
        self.starting = asyncio.Lock()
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
        async with self.starting:              # (two players at once: one engine, not one each)
            if self.eng is not None and m != self.weights_mtime:
                await self.close()
            if self.eng is None:
                backend = os.environ.get("TABULA_LC0_BACKEND", "onnx-dml" if os.name == "nt" else "onnx-cpu")
                _, eng = await chess.engine.popen_uci([exe, f"--weights={w}", f"--backend={backend}"],
                                                      cwd=os.path.dirname(exe))
                from engine.brilliant import configure
                await configure(eng)           # WDL, per-PV visit counts, per-move statistics
                self.eng, self.weights_mtime, self.nps = eng, m, 0.0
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
            if POWER.low_priority():          # Settings > Performance: below 70 every engine yields
                level = "low"
            cls = {"high": 0x00008000, "low": 0x00004000}.get(level, 0x00000020)   # ABOVE_NORMAL / BELOW_NORMAL / NORMAL
            ok = k32.SetPriorityClass(h, cls)
            # ProcessPowerThrottling (4): control execution speed (1): state off (0) = full speed, on (1) = the
            # efficiency mode that the Eco levels ask for
            st = Throttle(1, 1, 1 if POWER.efficient() else 0)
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
        self.starting = asyncio.Lock()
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

    async def get(self, smooth=False, deep=None):
        p = self.path()
        if not p:
            return None
        async with self.starting:              # (two players at once: one engine, not one each)
            if self.eng is None:
                _, eng = await chess.engine.popen_uci(p)
                nm = eng.id.get("name", "Stockfish")
                self.name = " ".join(nm.split()[:2]) if nm.lower().startswith("stockfish") else nm
                opts = {"UCI_ShowWDL": True}
                await eng.configure({k: v for k, v in opts.items() if k in eng.options})
                self.prio = self.hash = self.threads = self.elo = None          # (a new engine knows nothing of the old one's settings)
                self.eng = eng
        if deep:
            # Deep analysis (the analysis board): every core the power level allows and a bigger hash table
            threads, hash_mb = deep_plan(deep)
            smooth = False
        else:
            hash_mb = POWER.hash_mb(1024)
            cores = os.cpu_count() or 2
            want = max(1, cores // 2) if smooth else max(1, cores - 2)       # leave the browser some CPU
            threads = POWER.threads(want)
        if "Hash" in self.eng.options:
            o = self.eng.options["Hash"]
            hash_mb = max(o.min or 1, min(o.max or hash_mb, hash_mb))
        new = {k: v for k, v, old in (("Hash", hash_mb, self.hash), ("Threads", threads, self.threads)) if v != old and k in self.eng.options}
        if new:
            # An order to the engine ends the search under way, so it waits for its turn: another player may be waiting for a move.
            async with EngineTurn(self):
                await self.eng.configure(new)
                self.hash, self.threads = new.get("Hash", self.hash), new.get("Threads", self.threads)
        # Smooth analysis also runs below normal priority, so the browser (and the bots' own
        # engines) always get the processor first and the page never stutters; bot moves and
        # review go back to normal priority
        want = "low" if smooth or POWER.low_priority() else "normal"
        if (want, POWER.efficient()) != getattr(self, "prio", None) and set_priority(self.eng, want):
            self.prio = (want, POWER.efficient())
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


class SfBigHolder(SfHolder):
    """Stockfish 19 rebuilt for boards set up by hand (tools/stockfish19big): the same engine and network, with the
    limits that stop the official build at 32 pieces, 8 pawns a side or impossible promotions lifted. Used only for
    such positions; every normal position goes to the official build (the two search identically there)."""

    @staticmethod
    def path():
        d = os.path.join(config.TOOLS_DIR, "stockfish19big")
        if os.path.isdir(d):
            for f in sorted(os.listdir(d)):
                low = f.lower()
                if low.startswith("stockfish") and (low.endswith(".exe") if os.name == "nt" else "." not in low):
                    return os.path.join(d, f)
        return None

    def label(self):
        return "Stockfish 19"


sf_big = SfBigHolder()


class FairyHolder(SfHolder):
    """Fairy-Stockfish (tools/fairy-stockfish): Stockfish taught many rule sets. Here it searches positions where one
    side has no king, under Horde rules (the side without a king loses when all its pieces are captured, the other side
    loses when mated), the way lichess analyses Horde."""

    @staticmethod
    def path():
        from engine.threecheck import find_fairy
        return find_fairy()

    def label(self):
        return "Fairy-Stockfish"

    async def get(self, smooth=False, deep=None):
        # one steady setup: switching it to low priority (Smooth analysis) made it stop at once without a report
        return await super().get(smooth=False, deep=deep)


fairy_sf = FairyHolder()


def _horde_of(fen0, moves):
    """(Horde board, flipped) for a game where exactly one side has no king, else None. Fairy-Stockfish's Horde has
    the kingless side as White, so a game with Black kingless is searched mirrored (colours swapped, board turned)."""
    import chess.variant
    b0 = chess.Board(fen0)
    wk, bk = b0.king(chess.WHITE), b0.king(chess.BLACK)
    if (wk is None) == (bk is None):
        return None
    flip = bk is None
    hb = chess.variant.HordeBoard((b0.mirror() if flip else b0).fen())
    for u in moves:
        hb.push(_flip_move(chess.Move.from_uci(u)) if flip else chess.Move.from_uci(u))
    return hb, flip


def _flip_move(m):
    return chess.Move(chess.square_mirror(m.from_square), chess.square_mirror(m.to_square), m.promotion)


def _flip_info(info):
    """A search report on the mirrored board, back in the real board's squares."""
    fl = lambda u: _flip_move(chess.Move.from_uci(u)).uci()
    for ln in info.get("lines") or []:
        ln["pv"] = [fl(u) for u in ln["pv"]]
    info["pv"] = [fl(u) for u in info.get("pv") or []]
    if info.get("best"):
        info["best"] = fl(info["best"])
    return info


_FAIRY_ERR = {"last": None}


@app.get("/api/fairy/check")
async def api_fairy_check():
    """Is Fairy-Stockfish here, and does it search a Horde position? (For troubleshooting kingless analysis.)"""
    import time as _t
    out = {"path": fairy_sf.path(), "last_error": _FAIRY_ERR["last"]}
    if not out["path"]:
        return out
    try:
        import chess.variant
        eng = await fairy_sf.get()
        hb = chess.variant.HordeBoard()
        t0 = _t.monotonic()
        async with EngineTurn(fairy_sf):
            info = await eng.analyse(hb, chess.engine.Limit(time=1.0))
        out.update(ok=True, name=eng.id.get("name"), variants=len((eng.options.get("UCI_Variant").var or [])) if eng.options.get("UCI_Variant") else 0,
                   depth=info.get("depth"), nodes=info.get("nodes"), nps=info.get("nps"), pv=[m.uci() for m in (info.get("pv") or [])[:4]],
                   score=str(info.get("score")), secs=round(_t.monotonic() - t0, 2))
    except Exception as e:
        out.update(ok=False, error=f"{type(e).__name__}: {e}")
    return out


async def run_fairy(ws, msg, board, stop, allowed=None):
    """Search a position with a kingless side with Fairy-Stockfish (Horde rules), streaming info like the other
    engines. False if Fairy-Stockfish is not installed or the position is not one it can take."""
    import time as _t
    gid = msg.get("id")
    hz = _horde_of(msg.get("fen") or chess.STARTING_FEN, msg.get("moves") or [])
    if hz is None or not fairy_sf.available():
        return False
    hb, flip = hz
    try:
        eng = await fairy_sf.get(smooth=bool(msg.get("smooth")), deep=msg.get("deep") if isinstance(msg.get("deep"), dict) else None)
    except Exception as e:
        print(f"[fairy] could not start: {e}")
        _FAIRY_ERR["last"] = f"start: {type(e).__name__}: {e}"
        fairy_sf.eng = None
        return False
    if eng is None:
        return False
    mode = msg.get("mode", "time")
    if mode == "nodes":           # sized for the neural engines; Stockfish-type search is ~1000x faster per node
        limit = chess.engine.Limit(nodes=max(1, int(msg.get("nodes", 1000))) * 1000)
        tc = _tclock(msg)
        if tc:
            from engine import clockman as _CM
            limit = chess.engine.Limit(nodes=limit.nodes, time=_CM.plan(tc[0], tc[1], opp_left=tc[2], board=board)["cap"])
    elif mode == "clock":
        from engine import clockman as CM
        plan = CM.plan(max(0.05, float(msg.get("time", 60))), max(0.0, float(msg.get("inc", 0))), opp_left=_opp_clock(msg), board=board)
        limit = chess.engine.Limit(time=plan["target"])
    elif mode == "infinite":
        limit = None
    else:
        limit = chess.engine.Limit(time=max(0.02, float(msg.get("movetime", 2.0))))
    temp = float(msg.get("temp", 0) or 0)
    multipv = max(1, min(MAX_LINES, int(msg.get("multipv", 1))))
    if temp > 0:
        multipv = max(multipv, 4)          # a weaker bot picks among the best few moves
    root = [(_flip_move(m) if flip else m) for m in allowed] if allowed else None
    name = fairy_sf.label()

    def report(final=False, elapsed=0.0):
        info = _sf_info(hb, list(an.multipv), final=final, elapsed=elapsed, name=name)
        if info:
            info["engine"] = "stockfish"          # (reads like Stockfish's report; engine_name says Fairy-Stockfish)
            if flip:
                _flip_info(info)
        return info
    async with EngineTurn(fairy_sf, stop, mode == "infinite") as mine:
        if not mine:
            return mode == "infinite" or stop.unwanted      # called off while it waited (a bot told to move now still answers: the caller goes on)
        t0, last = _t.monotonic(), 0.0
        try:
            an = await eng.analysis(hb, limit, multipv=multipv, game="tabula-horde", root_moves=root)
            stop.tell(an.stop)
        except Exception as e:
            print(f"[fairy] search failed: {e}")
            _FAIRY_ERR["last"] = f"search: {type(e).__name__}: {e}"
            try:
                await eng.quit()
            except Exception:
                pass
            fairy_sf.eng = None
            return False
        with an:
            stopped = False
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
                    info = report(elapsed=now - t0)
                    if info:
                        await ws.send_json({"type": "info", "id": gid, **info})
                    last = now
            best = await an.wait()
            info = report(final=True, elapsed=_t.monotonic() - t0) or {}
    mv = best.move if best and best.move else None
    lines = [l for l in an.multipv if l.get("pv") and l.get("score") is not None]
    if temp > 0 and len(lines) > 1:
        import math
        import random
        qs = [l["score"].pov(hb.turn).wdl(model="sf", ply=hb.ply()).expectation() for l in lines]
        w = [math.exp((q - max(qs)) / max(0.02, 0.12 * temp)) for q in qs]
        mv = random.choices([l["pv"][0] for l in lines], weights=w)[0]
    if mv is None:
        return False
    uci = (_flip_move(mv) if flip else mv).uci()
    await ws.send_json({"type": "bestmove", "id": gid, **info, "uci": uci, "engine_best": info.get("best") or uci})
    return True


def deep_plan(deep) -> tuple:
    """Threads and hash (MB) for Deep analysis. `deep`: the page's choices, {"threads": "all" | "all-1",
    "hash": "auto" | MB}. The power level (Settings, Power) still sets the ceiling."""
    from engine.power import total_ram_mb
    deep = deep if isinstance(deep, dict) else {}
    p = POWER.plan()
    cores = max(1, len(POWER.engine_cpus(p)) if POWER.status().get("controls_processes") else min(p["cpus"], os.cpu_count() or 2))
    threads = cores if deep.get("threads", "all") == "all" else max(1, cores - 1)
    ram = total_ram_mb()
    h = deep.get("hash", "auto")
    if h == "auto" or not str(h).isdigit():
        # an eighth of the memory, a power of two, between 1 and 4 GB (and never above the level's own ceiling x4)
        want = 1024
        while want * 2 <= min(4096, ram // 8 if ram else 1024):
            want *= 2
    else:
        want = int(h)
        if ram:
            want = min(want, max(256, ram // 3))      # never most of the memory, whatever was chosen
    hash_mb = max(64, min(want, p["hash_mb"] * 4))
    return threads, hash_mb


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
                    "seldepth": info.get("seldepth", 0), "nps": info.get("nps", 0), "time": info.get("time", elapsed),
                    "hashfull": info.get("hashfull")})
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
        # for the speed meter (Deep analysis): how full the hash table is (per thousand), and what Stockfish was given
        "hashfull": top.get("hashfull"), "threads": sf.threads, "hash_mb": getattr(sf, "hash", None),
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


def only_moves(board, msg):
    """The moves a game mode allows the bot (Spell cards: a frozen piece, a shield, a ceasefire), or None for all."""
    only = msg.get("only")
    if not only:
        return None
    ok = set(str(u) for u in only)
    mv = [m for m in board.legal_moves if m.uci() in ok]
    return mv or None                 # (a rule never leaves a side without a move: then it is lifted)


def fresh_roots(board, msg):
    """(root moves without repetitions or None, the repeating moves), within what a game mode allows."""
    allowed = only_moves(board, msg)
    if not msg.get("norepeat"):
        return allowed, []
    rep = repeating_moves(board)
    if not rep:
        return allowed, []
    pool = allowed or list(board.legal_moves)
    fresh = [m for m in pool if m not in rep]
    return (fresh or allowed or None), (rep if fresh else [])


class _OnlyWS:
    """A last guard for a bot's move under a game mode's rule: a personality's own checks can still name a move the
    rule forbids; then the best allowed move from its lines is played instead."""

    def __init__(self, ws, board, allowed):
        self._ws, self._board, self._ok = ws, board, {m.uci() for m in allowed}
        self._seen: list = []

    def __getattr__(self, k):
        return getattr(self._ws, k)

    async def send_json(self, o):
        if isinstance(o, dict):
            for ln in (o.get("lines") or []):
                pv = ln.get("pv") if isinstance(ln, dict) else None
                if pv and pv[0] in self._ok and pv[0] not in self._seen:
                    self._seen.append(pv[0])
            pv = o.get("pv")
            if isinstance(pv, list) and pv and pv[0] in self._ok and pv[0] not in self._seen:
                self._seen.insert(0, pv[0])
            if o.get("type") == "bestmove" and o.get("uci") and o["uci"] not in self._ok:
                o = {**o, "uci": (self._seen[0] if self._seen else sorted(self._ok)[0])}
        return await self._ws.send_json(o)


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


async def run_human(ws, msg, board, stop, eng, mode):
    """A tournament opponent up to 2000 (engine/humanbot.py): a move a player of its rating would make, after a
    human's thinking time on its clock. A very short Stockfish look first gives the page its usual numbers
    (the bot's view of the position, used for draw offers). False if Maia is not installed."""
    from engine import humanbot as HB
    gid = msg.get("id")
    rating = float((msg.get("human") or {}).get("rating") or 1500)
    info = {}
    try:
        async with EngineTurn(sf):
            await sf.set_elo(None)
            r = await eng.analyse(board, chess.engine.Limit(time=0.05), game="tabula-eval")
        info = _sf_info(board, [r], final=True, elapsed=0.05, name=sf.label()) or {}
    except Exception as e:
        print(f"[human bot] look failed: {e}")
    roots, _ = fresh_roots(board, msg)
    t_left = float(msg.get("time", 0)) if mode == "clock" else None
    inc = float(msg.get("inc", 0)) if mode == "clock" else 0.0
    opp_l = _opp_clock(msg)
    if mode != "clock" and _tclock(msg):
        t_left, inc, opp_l = _tclock(msg)
    res = await HB.choose(board, rating, roots=roots, time_left=t_left, inc=inc, stopped=stop.is_set, opp_left=opp_l)
    if res is None:
        return False
    mv = res["move"]                  # ("Move now" ends the wait, and this is its move; the page drops an answer it no longer wants)
    await ws.send_json({"type": "bestmove", "id": gid, **info, "uci": mv.uci(), "engine_best": (info.get("best") or mv.uci()),
                        "human": {"q": res["q"], "think": res["think"], "rating": rating}})
    return True


async def run_shadow(ws, msg, board, stop, eng, mode):
    """Shadow (engine/shadow.py): plays like you. Your own moves in positions you have played before, else
    Maia at your level leaning towards your habits, with a human's thinking time on its clock. Without a
    profile yet it plays like a player of the rating the page sends."""
    from engine import humanbot as HB
    from engine import shadow as SH
    prof = SH.profile()
    # Shadow's strength (Settings, Bots, or the Shadow sheet): an offset from your own rating, -600 to +600. It moves
    # the rating Maia's odds come from, and sharpens (stronger) or loosens (weaker) the choice among them, so a
    # stronger Shadow finds the good moves more often and a weaker one strays more. Your openings and habits stay.
    try:
        adj = max(-600, min(600, int(msg.get("shadowAdj") or 0)))
    except (TypeError, ValueError):
        adj = 0
    if not prof:
        if adj:
            h = dict(msg.get("human") or {})
            h["rating"] = max(600, min(2600, float(h.get("rating") or 1500) + adj))
            msg = {**msg, "human": h}
        return await run_human(ws, msg, board, stop, eng, mode)
    gid = msg.get("id")
    info = {}
    try:
        async with EngineTurn(sf):
            await sf.set_elo(None)
            r = await eng.analyse(board, chess.engine.Limit(time=0.05), game="tabula-eval")
        info = _sf_info(board, [r], final=True, elapsed=0.05, name=sf.label()) or {}
    except Exception as e:
        print(f"[shadow] look failed: {e}")
    roots, _ = fresh_roots(board, msg)
    t_left = float(msg.get("time", 0)) if mode == "clock" else None
    inc = float(msg.get("inc", 0)) if mode == "clock" else 0.0
    opp_l = _opp_clock(msg)
    if mode != "clock" and _tclock(msg):
        t_left, inc, opp_l = _tclock(msg)
    booked = SH.in_book(board, prof)
    base = float(prof.get("rating") or 1500)
    eff = max(600.0, min(2600.0, base + adj))
    use = {**prof, "rating": eff} if adj else prof
    sharp = max(0.45, min(1.75, 1 + adj / 800))           # +400: odds to the power 1.5; -400: to the power 0.5

    def shaped(b, pols):
        q = SH.odds(b, pols, use)
        if sharp == 1 or not q:
            return q
        q = {m: v ** sharp for m, v in q.items()}
        t = sum(q.values()) or 1.0
        return {m: v / t for m, v in q.items()}
    res = await HB.choose(board, eff, roots=roots, time_left=t_left, inc=inc, stopped=stop.is_set, opp_left=opp_l,
                          shape=shaped)
    if res is None:
        return False
    mv = res["move"]                  # ("Move now" ends the wait, and this is its move; the page drops an answer it no longer wants)
    book = (prof.get("book") or {}).get(SH.key(board)) or {}
    await ws.send_json({"type": "bestmove", "id": gid, **info, "uci": mv.uci(), "engine_best": (info.get("best") or mv.uci()),
                        "human": {"q": res["q"], "think": res["think"], "rating": round(eff), "base": round(base), "adj": adj},
                        "shadow": {"book": booked, "times": int(book.get(mv.uci(), 0))}})
    return True


def _pace_done(pacer, an, board, elapsed):
    """Feed an engine's current best move and score to the clock pacer; True when the search may stop."""
    try:
        lines = [l for l in list(an.multipv) if l.get("pv")]
        if lines:
            top = lines[0]
            sc = top.get("score")
            cp = sc.pov(board.turn).score(mate_score=10000) if sc is not None else None
            mate = sc.pov(board.turn).mate() if sc is not None else None
            pacer.feed(elapsed, top["pv"][0].uci(), cp, mate if mate is not None and mate > 0 else None)
    except Exception:
        pass
    return pacer.done(elapsed)


def _tclock(msg):
    """(time left, increment, opponent's time) for a bot that searches by nodes but also plays against a clock: the
    page sends `tclock` with it, so a slow computer or a big node count cannot run it out of time. None without."""
    tc = msg.get("tclock")
    if not isinstance(tc, dict):
        return None
    try:
        return max(0.05, float(tc.get("time", 0))), max(0.0, float(tc.get("inc", 0) or 0)), (float(tc["opp"]) if tc.get("opp") is not None else None)
    except (TypeError, ValueError):
        return None


def _opp_clock(msg):
    """The opponent's seconds left, if the page sent them."""
    try:
        v = msg.get("opp")
        return float(v) if v is not None else None
    except (TypeError, ValueError):
        return None


async def run_sf(ws, msg, board, stop):
    """Search with Stockfish, streaming info like the other engines. False if it is unavailable."""
    import time as _t
    gid = msg.get("id")
    pacer = None
    sfh = _sf_for(board) or sf
    try:
        deep = msg.get("deep") if isinstance(msg.get("deep"), dict) else None
        if deep:
            POWER.set_deep(True)          # (background work waits; renewed by the page while Deep analysis is on)
        eng = await sfh.get(smooth=bool(msg.get("smooth")), deep=deep)
    except Exception as e:
        print(f"[stockfish] could not start: {e}")
        sfh.eng = None
        return False
    if eng is None:
        return False
    mode = msg.get("mode", "time")
    deadline_s = None                  # the most this whole move may take (search and the style's own checks), in a clock game
    if mode == "nodes":
        # node counts in the app are sized for the neural engines (~1-10k/s); Stockfish searches
        # roughly 1000x more positions per second, so scale them up to a comparable think time
        limit = chess.engine.Limit(nodes=max(1, int(msg.get("nodes", 1000))) * 1000)
        tc = _tclock(msg)
        if tc:                         # ...and never longer than the clock allows
            from engine import clockman as CM
            p0 = CM.plan(tc[0], tc[1], opp_left=tc[2], board=board)
            limit = chess.engine.Limit(nodes=limit.nodes, time=p0["cap"])
    elif mode == "clock":
        t, inc = max(0.05, float(msg.get("time", 60))), max(0.0, float(msg.get("inc", 0)))
        # one shared time plan (engine/clockman.py): a budget from the clock, the increment, the opponent's
        # clock, the phase and how hard the position is; the pacer below stops early when the move is settled
        from engine import clockman as CM
        e0 = int(msg.get("elo") or 0)
        # a bot held to an Elo thinks less the weaker it is, and does not take extra time over a shaky move
        plan = CM.plan(t, inc, opp_left=_opp_clock(msg), board=board, boost=min(1.0, 0.4 + max(0, e0 - 1300) / 2500.0) if e0 else 1.0)
        if e0:
            plan["cap"] = plan["target"]
        deadline_s = plan["cap"]
        # a personality that checks its move afterwards (Hawk, Glacier, Fox, Corsair, Bastion, Tabby, Nemesis, Truce)
        # does that inside the same budget: the main search takes a little over half of it
        from engine import styles as _STY0
        if msg.get("style") in ("cat", "nemesis", "draw") or msg.get("style") in _STY0.STYLES:
            plan = {"target": plan["target"] * 0.6, "cap": plan["cap"] * 0.6, "min": plan["min"] * 0.6}
        pacer = CM.Pacer(plan)
        limit = chess.engine.Limit(time=plan["cap"])
    elif mode == "infinite":
        limit = None
    else:
        limit = chess.engine.Limit(time=max(0.02, float(msg.get("movetime", 2.0))))
    if msg.get("style") == "human" and limit is not None:
        done = await run_human(ws, msg, board, stop, eng, mode)
        if done:
            return True
    if msg.get("style") == "shadow" and limit is not None:
        done = await run_shadow(ws, msg, board, stop, eng, mode)
        if done:
            return True
    brilliant = msg.get("style") == "brilliant" and limit is not None
    defensive = msg.get("style") == "defensive" and limit is not None
    from engine import styles as STY
    styled = msg.get("style") if msg.get("style") in STY.STYLES and limit is not None else None   # Hawk, Glacier, Fox, Corsair, Bastion
    catting = msg.get("style") == "cat" and limit is not None                                       # Tabby (engine/cat.py)
    nemesis = msg.get("style") == "nemesis" and limit is not None                                   # Nemesis (engine/nemesis.py)
    nem_human = nemesis and (msg.get("nemesis") or {}).get("strength") == "human"
    drawing = msg.get("style") == "draw" and limit is not None                                      # Truce (engine/drawbot.py)
    elo = int(msg.get("elo") or 0) or None
    # a defensive bot needs its five lines even when held to an Elo (your own bots can be both)
    # analysis may ask for many lines (the search tree overlay: up to every legal move); bots keep their own
    # (the five new styles search one line at full strength first, like plain Stockfish; their
    # MultiPV comparison comes after, as extra thinking time: engine/styles.py finish())
    multipv = 1 if brilliant or catting or nemesis or drawing else 5 if defensive else 1 if styled else 1 if elo else max(1, min(MAX_LINES, int(msg.get("multipv", 1))))
    if nem_human:                      # Nemesis at a human strength: its moves come from Maia, the search is only a guard
        limit = chess.engine.Limit(time=0.25)
    if defensive and mode not in ("clock", "nodes"):
        limit = chess.engine.Limit(time=max(0.05, float(msg.get("movetime", 2.0)) * float(msg.get("think", 1.0))))
    if brilliant and mode == "clock":
        # same time plan as the other bots, a little longer: the sacrifice checks come on top
        from engine import brilliant as B
        limit, _ = B.budget(time_left=t, inc=inc, board=board, opp_left=_opp_clock(msg))
        from engine import clockman as CM
        deadline_s = min(max(plan["cap"], 1.8 * limit.time), max(0.1, t - CM.OVERHEAD - 0.3 - CM._CTX.get()[0]))
    elif brilliant and mode not in ("nodes",):
        limit = chess.engine.Limit(time=max(0.05, float(msg.get("movetime", 2.0)) * float(msg.get("think", 1.0))))
    async with EngineTurn(sfh, stop, mode == "infinite") as mine:
        if not mine:
            return mode == "infinite" or stop.unwanted      # called off while it waited (a bot told to move now still answers: the caller goes on)
        await sfh.set_elo(elo)
        t0, last, stopped = _t.monotonic(), 0.0, False

        def left():                        # seconds of this move's budget still unspent (a clock game), else None
            return None if deadline_s is None else max(0.0, deadline_s - (_t.monotonic() - t0))

        def fit(more):                     # a personality's own checks never run past the move's budget
            r = left()
            return more if r is None else max(0.05, min(more, r * 0.9))
        roots, rep_moves = fresh_roots(board, msg)
        if drawing:                    # Truce wants repetitions: nothing is taken off the list
            roots, rep_moves = only_moves(board, msg), []
        an = await eng.analysis(board, limit, multipv=multipv, game="tabula-eval", root_moves=roots)
        stop.tell(an.stop)
        with an:
            while True:
                if stop.is_set() and not stopped:
                    an.stop()
                    stopped = True
                try:
                    await asyncio.wait_for(an.get(), timeout=0.1)
                except asyncio.TimeoutError:
                    if pacer is not None and not stopped and _pace_done(pacer, an, board, _t.monotonic() - t0):
                        an.stop()
                        stopped = True
                    continue
                except chess.engine.AnalysisComplete:
                    break
                now = _t.monotonic()
                if pacer is not None and not stopped and _pace_done(pacer, an, board, now - t0):
                    an.stop()
                    stopped = True
                if now - last >= 0.25:
                    info = _sf_info(board, list(an.multipv), elapsed=now - t0, name=sfh.label())
                    if info:
                        await ws.send_json({"type": "info", "id": gid, **info})
                    last = now
            best = await an.wait()
            info = _sf_info(board, list(an.multipv), final=True, elapsed=_t.monotonic() - t0, name=sfh.label()) or {}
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
                    more = 0.5 * B.budget(time_left=t, inc=inc, board=board, opp_left=_opp_clock(msg))[0].time
                elif getattr(limit, "time", None):
                    more = 0.5 * limit.time
                else:
                    more = 0.3
                res = await STY.finish(eng, board, lines[0], styled, fit(more), game="tabula-eval")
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
                    more = 0.5 * B.budget(time_left=t, inc=inc, board=board, opp_left=_opp_clock(msg))[0].time
                elif getattr(limit, "time", None):
                    more = 0.5 * limit.time
                else:
                    more = 0.3
                if catting:
                    from engine import cat as CAT
                    res = await CAT.choose(eng, board, lines[0], msg.get("cat"), fit(more), roots=roots, game="tabula-eval")
                    extra = {"engine_best": res["best"].uci(), "cat": res["why"]}
                else:
                    from engine import nemesis as NEM
                    res = await NEM.choose(eng, board, lines[0], msg.get("nemesis"), fit(more), roots=roots, game="tabula-eval")
                    extra = {"engine_best": res["best"].uci(), "nemesis": res["why"]}
                mv = res["move"]
            except Exception as e:
                print(f"[{'cat' if catting else 'nemesis'}] pick failed: {e}")
        if drawing and lines and not stop.is_set():
            try:
                from engine import drawbot as DRAW
                more = 0.5 * limit.time if getattr(limit, "time", None) else 0.3
                if mode == "clock":
                    from engine import brilliant as B
                    more = 0.5 * B.budget(time_left=t, inc=inc, board=board, opp_left=_opp_clock(msg))[0].time
                res = await DRAW.choose(eng, board, lines[0], fit(more), game="tabula-eval")
                mv = res["move"]
                extra = {"engine_best": res["best"].uci(), "draw": res["why"]}
            except Exception as e:
                print(f"[truce] pick failed: {e}")
        if brilliant and lines and not stop.is_set():
            from engine import brilliant as B

            async def note(text):
                await ws.send_json({"type": "phase", "id": gid, "text": text})
            try:
                screen_l, verify_l = B.sf_budget(limit)
                rem = left()
                if rem is not None and getattr(screen_l, "time", None):         # in a clock game the checks share what is left of the move
                    screen_l = chess.engine.Limit(time=max(0.05, min(screen_l.time, rem * 0.3)))
                    verify_l = chess.engine.Limit(time=max(0.05, min(verify_l.time, rem * 0.2)))
                spot = bool(msg.get("spot"))
                res = await B.pick_sf(eng, board, lines[0], screen_l, verify_l, game="tabula-eval",
                                      on_check=None if spot else note,
                                      stopped=lambda: stop.is_set() or (deadline_s is not None and (left() or 0) <= 0.02),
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
    pacer = None
    if brilliant:
        from engine import brilliant as B
        limit, verify_limit = B.budget(
            time_left=float(msg.get("time", 60)) if mode == "clock" else None,
            inc=float(msg.get("inc", 0) or 0) if mode == "clock" else 0.0,
            board=board, opp_left=_opp_clock(msg),
            movetime=max(0.02, float(msg.get("movetime", 2.0)) * float(msg.get("think", 1.0))) if mode not in ("clock", "nodes") else None,
            nodes=max(1, int(msg.get("nodes", 1000))) if mode == "nodes" else None)
    elif mode == "nodes":
        limit = chess.engine.Limit(nodes=max(1, int(msg.get("nodes", 1000))))
        tc = _tclock(msg)
        if tc:                           # a clock game: the node count, but never longer than the clock allows
            from engine import clockman as _CM
            limit = chess.engine.Limit(nodes=limit.nodes, time=_CM.plan(tc[0], tc[1], opp_left=tc[2], board=board)["cap"])
    elif mode == "clock":
        t, inc = max(0.05, float(msg.get("time", 60))), max(0.0, float(msg.get("inc", 0)))
        from engine import clockman as CM
        plan = CM.plan(t, inc, opp_left=_opp_clock(msg), board=board)
        pacer = CM.Pacer(plan)
        limit = chess.engine.Limit(time=plan["cap"])
    elif mode == "infinite":
        limit = None
    else:
        limit = chess.engine.Limit(time=max(0.02, float(msg.get("movetime", 2.0))))
    multipv = 5 if brilliant else max(1, min(MAX_LINES, int(msg.get("multipv", 1))))
    strings = []
    async with EngineTurn(lc0, stop, mode == "infinite") as mine:
        if not mine:
            return mode == "infinite" or stop.unwanted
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
            stop.tell(an.stop)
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
                    if pacer is not None and not stopped and _pace_done(pacer, an, board, _t.monotonic() - t0):
                        an.stop()
                        stopped = True
                    continue
                except chess.engine.AnalysisComplete:
                    break
                now = _t.monotonic()
                if pacer is not None and not stopped and _pace_done(pacer, an, board, now - t0):
                    an.stop()
                    stopped = True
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
    if rating:
        # (measured on this computer's graphics chip: on another computer it says nothing. The file also holds folder names: not for a page)
        from engine.inference import inference_preference
        chip = str((inference_preference() or {}).get("device", "")).upper().startswith("GPU")
        rating = None if chip and not gpu else {k: v for k, v in rating.items() if k not in ("model", "pgn")}
    return {"model": os.path.basename(path) if path else None,
            "model_time": os.path.getmtime(path) if path else None, "meta": meta,
            "rating": rating, "cpu_count": os.cpu_count(), "gpu": gpu,
            "lc0": lc0.available(), "lc0_rating": _latest_rating("lc0 search") if lc0.available() else None,   # (measured with lc0: without it, it says nothing)
            "brilliant_rating": _latest_rating("Mr. Brilliant") if lc0.available() else None,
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
    known: dict = {}           # what the page already says about the move: {"cls", "best", "before", "after"}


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
        opts = {"Hash": 64, "Threads": POWER.threads(2), "UCI_ShowWDL": True}
        await eng.configure({k: v for k, v in opts.items() if k in eng.options})
        _explain_sf["eng"] = eng
    return _explain_sf["eng"]


_LOOKBACK = {"eng": None, "lock": asyncio.Lock()}


class LookBack(BaseModel):
    fen: str
    ms: int = 700


@app.post("/api/lookback")
async def api_lookback(req: LookBack):
    """A short look at an earlier position, so a move played quickly still gets its label (Settings, Analysis: Look
    back). It runs on the second Stockfish (the one that explains moves), not the analysis engine, so the main search
    is never stopped and its count keeps climbing. It has one thread and a small hash, so it takes as little as it can
    from the main search. Same message shape as the analysis infos (_sf_info)."""
    try:
        board = chess.Board(req.fen)
    except ValueError:
        return {"error": "bad position"}
    if board.is_game_over():
        return {"error": "game over"}
    if not _sf_ok(board):
        return {"error": "more than 32 pieces"}
    async with _LOOKBACK["lock"]:
        if _LOOKBACK["eng"] is None:
            p = sf.path()
            if not p:
                return {"error": "no Stockfish"}
            _, e = await chess.engine.popen_uci(p)
            await e.configure({k: v for k, v in {"Threads": 1, "Hash": 16, "UCI_ShowWDL": True}.items() if k in e.options})
            _LOOKBACK["eng"] = e
        eng = _LOOKBACK["eng"]
        t0 = time.time()
        try:
            infos = await eng.analyse(board, chess.engine.Limit(time=max(0.1, min(3.0, req.ms / 1000))), multipv=min(2, board.legal_moves.count()), info=chess.engine.INFO_ALL)
        except Exception as ex:                          # a crashed helper is started again next time
            _LOOKBACK["eng"] = None
            return {"error": str(ex)}
    out = _sf_info(board, infos if isinstance(infos, list) else [infos], final=True, elapsed=time.time() - t0)
    return out or {"error": "no result"}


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


def _sf_ok(board) -> bool:
    """Does the official Stockfish take this position? It refuses more than 32 pieces, more than 8 pawns a side, or more
    extra pieces than promotions could give (odds games set up by hand); those go to the rebuilt one (sf_big)."""
    if len(board.piece_map()) > 32:
        return False
    for c in (chess.WHITE, chess.BLACK):
        n = lambda t: len(board.pieces(t, c))
        if n(chess.KING) != 1 or n(chess.PAWN) > 8:
            return False
        extra = max(0, n(chess.KNIGHT) - 2) + max(0, n(chess.BISHOP) - 2) + max(0, n(chess.ROOK) - 2) + max(0, n(chess.QUEEN) - 1)
        if extra > 8 - n(chess.PAWN):
            return False
    return True


def _sf_for(board):
    """The Stockfish holder for this position: the official one, or the rebuilt one for boards set up by hand (None
    if that one is not installed)."""
    if _sf_ok(board):
        return sf
    return sf_big if sf_big.available() else None


def plain_move(board, allowed=None):
    """A sensible move without any engine: two plies of counting material, mates first. Only for when every engine has
    failed on a position."""
    import random
    val = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9, chess.KING: 0}
    me, moves = board.turn, [m for m in board.legal_moves if not allowed or m in allowed]

    def count():
        return sum(val[p.piece_type] * (1 if p.color == me else -1) for p in board.piece_map().values())
    best, top = [], None
    for m in moves:
        board.push(m)
        if board.is_checkmate():
            board.pop()
            return m
        worst = None
        for r in board.legal_moves:
            board.push(r)
            s = -1000 if board.is_checkmate() else count()
            board.pop()
            worst = s if worst is None else min(worst, s)
        board.pop()
        s = 0 if worst is None else worst
        if top is None or s > top:
            best, top = [m], s
        elif s == top:
            best.append(m)
    return random.choice(best) if best else None


def _playable(board) -> bool:
    """A position the rules can be played from: one king each, no pawns on the first or last rank, the side not to move
    not in check. Extra material (odds games, positions set up by hand) is fine."""
    ok = (chess.STATUS_TOO_MANY_WHITE_PAWNS | chess.STATUS_TOO_MANY_BLACK_PAWNS | chess.STATUS_TOO_MANY_WHITE_PIECES |
          chess.STATUS_TOO_MANY_BLACK_PIECES | chess.STATUS_BAD_CASTLING_RIGHTS | chess.STATUS_INVALID_EP_SQUARE |
          chess.STATUS_TOO_MANY_CHECKERS | chess.STATUS_IMPOSSIBLE_CHECK)
    return (board.status() & ~ok) == chess.STATUS_VALID


def _comparison_board(q):
    board = chess.Board(q.fen)
    if not _playable(board):
        raise ValueError("Invalid position")
    for move in q.moves:
        board.push_uci(move)
    if _sf_for(board) is None:
        raise ValueError("This board was set up by hand beyond what Stockfish takes (more than 32 pieces or 8 pawns): the neural engine is analysing it instead")
    return board


# Mr. Brilliant at full power keeps one engine between connections: pausing (the engines-off switch)
# or leaving and coming back finds his hash table still full, so his depth climbs back almost at once
# instead of starting over. One full-power search at a time; the next one waits for the last to stop.
_BRILL_FULL = {"eng": None, "session": object(), "lock": asyncio.Lock(), "threads": None}


async def _brill_engine(path, threads):
    threads = POWER.threads(threads)
    eng = _BRILL_FULL["eng"]
    if eng is not None and _BRILL_FULL.get("threads") != threads:
        try:
            await eng.configure({"Threads": threads})
            _BRILL_FULL["threads"] = threads
        except Exception:
            pass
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
        opts = {"UCI_ShowWDL": True, "Threads": threads, "Hash": POWER.hash_mb(512)}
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
        big = not _sf_ok(board)
        path = sf_big.path() if big else sf.path()
        if not path:
            await ws.send_json({"error": "Stockfish is unavailable."})
            return
        full = power == "max" and not big           # (the shared full-power engine is the official build)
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
            opts = {"UCI_ShowWDL": True, "Threads": POWER.threads(2), "Hash": 64}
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
    except ValueError as ex:
        await ws.send_json({"error": str(ex) if "set up by hand" in str(ex) else "Stockfish comparison unavailable."})
    except (OSError, chess.engine.EngineError):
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
    known = X.settle(q.known, board, mv)
    key = (board.fen(), prev, mv.uci(), round(float(q.seconds or 0.45), 2),
           known and (known["v"], str(known["best"]), round(known["before"] or 0), round(known["after"] or 0)))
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
            out["why"] = await X.explain(eng, board, mv, seconds=max(0.15, min(3.0, float(q.seconds or 0.45))), game="tabula-explain", known=q.known)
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
    seconds: float = 0.1       # how long Stockfish looks at the candidates, per pass
    stage: str = "full"        # "fast": Maia's odds and the obvious move only (no Stockfish), in a few hundredths
                               # of a second; "full": with Stockfish's judgement of every candidate


class HumanNextIn(BaseModel):
    fen: str = chess.STARTING_FEN
    moves: list = []           # the position on the screen
    next: list = []            # the moves likely to be played from it (UCI): their positions are asked for now


_HUMAN_CACHE: dict = {}
# Move for a rating has its own Stockfish (a synchronous one, used from a thread), so it never waits behind
# the analysis or "Why this move?"; a newer question makes an older one that is still waiting give up
_human_sf = {"eng": None, "lock": threading.Lock(), "threads": None, "gen": 0}


def _human_engine():
    eng = _human_sf["eng"]
    if eng is None:
        path = sf.path()
        if not path:
            raise RuntimeError("Stockfish not found")
        eng = chess.engine.SimpleEngine.popen_uci(path)
        opts = {"Hash": 64, "UCI_ShowWDL": True}
        eng.configure({k: v for k, v in opts.items() if k in eng.options})
        _human_sf["eng"], _human_sf["threads"] = eng, None
    threads = POWER.threads(2)
    if threads != _human_sf["threads"] and "Threads" in eng.options:
        eng.configure({"Threads": threads})
        _human_sf["threads"] = threads
    return eng


def _human_position(q):
    board = chess.Board(q.fen)
    for u in q.moves:
        board.push_uci(u)
    if not _sf_ok(board):
        raise ValueError("more than 32 pieces")
    return board


def _human_remember(k, out):
    if len(_HUMAN_CACHE) > 2000:
        _HUMAN_CACHE.clear()
    _HUMAN_CACHE[k] = out


def _human_known(board, fast):
    """An answer already worked out: in memory, or on disk (full answers, from any earlier session and from
    the openings the Novelty hunter prepared)."""
    from engine import human as HUM
    k = HUM.key(board)
    if k + "|full" in _HUMAN_CACHE:
        return _HUMAN_CACHE[k + "|full"]
    if fast and k + "|fast" in _HUMAN_CACHE:
        return _HUMAN_CACHE[k + "|fast"]
    disk = HUM.store().get(k)
    if disk:
        _human_remember(k + "|full", disk)
        return disk
    return None


@app.post("/api/human")
async def api_human(q: HumanIn):
    """What a human of each rating plays here. Maia's nine networks (1100-1900, trained on Lichess
    games: engine/maia.py) give the odds of every move; Stockfish judges each candidate. The page
    mixes them for the rating on its slider (static/features/rated.js), so dragging needs no new call.
    The page asks twice: stage "fast" (Maia and the obvious move, at once) and then "full" (Stockfish).
    Maia runs in its own process, first in line for the position on the screen (engine/human.py)."""
    from engine import maia
    from engine import human as HUM
    try:
        b0 = chess.Board(q.fen)
    except ValueError:
        return JSONResponse({"error": "bad position"}, status_code=400)
    if b0.king(chess.WHITE) is None or b0.king(chess.BLACK) is None:
        return {"error": "Maia only knows normal chess, with a king on each side, so there are no moves by rating for this position."}
    try:
        board = _human_position(q)
    except ValueError:
        return {"error": "Maia can't read this position (more than 32 pieces, or more than 8 pawns a side)."}
    if board.is_game_over():
        return {"moves": [], "over": True}
    if not maia.available():
        return {"moves": [], "error": "The Maia networks are not installed. Run: python scripts/get_maia.py"}
    fast = q.stage == "fast"
    known = _human_known(board, fast)
    if known:
        return known
    k = HUM.key(board)
    _human_sf["gen"] += 1
    gen = _human_sf["gen"]
    pols = await asyncio.to_thread(HUM.maia_service().ask, [board], HUM.NOW)
    if not pols:
        return JSONResponse({"error": "Maia could not read this position."}, status_code=500)
    pol = pols[0]
    if fast:
        out = HUM.assemble(board, pol)
        _human_remember(k + "|fast", out)
        return out
    secs = max(0.05, min(3.0, float(q.seconds or 0.1)))

    def verdicts():
        with _human_sf["lock"]:
            if gen != _human_sf["gen"] and gen < _human_sf["gen"] - 2:
                return None                        # three newer questions came in while this one waited: give up
            eng = _human_engine()
            return HUM.judge(board, pol, lambda b, lim, mpv, roots: eng.analyse(b, lim, multipv=mpv, root_moves=roots, game="tabula-human"), secs)
    try:
        res = await asyncio.to_thread(verdicts)
    except Exception as e:
        print(f"[human] Stockfish failed: {e}")
        try:
            _human_sf["eng"].quit()
        except Exception:
            pass
        _human_sf["eng"] = None
        res = None
    if res is None:
        return HUM.assemble(board, pol)
    evals, best = res
    out = HUM.assemble(board, pol, evals, best, sf.label(), extra=list(evals))
    _human_remember(k + "|full", out)
    HUM.store().put(k, out)
    return out


@app.post("/api/human/next")
async def api_human_next(q: HumanNextIn):
    """Maia's answers for the positions after the likely next moves, all in one batch and behind the position
    on the screen in the queue: the page keeps them, so the purple arrow is there the moment a move is played."""
    from engine import maia
    from engine import human as HUM
    try:
        board = _human_position(q)
    except ValueError:
        return JSONResponse({"error": "bad position"}, status_code=400)
    if not maia.available():
        return {"answers": {}}
    answers, todo = {}, []
    for u in q.next[:8]:
        try:
            mv = chess.Move.from_uci(u)
        except ValueError:
            continue
        if mv not in board.legal_moves:
            continue
        b = board.copy()
        b.push(mv)
        if b.is_game_over():
            continue
        known = _human_known(b, True)
        if known:
            answers[u] = known
        else:
            todo.append((u, b))
    if todo:
        pols = await asyncio.to_thread(HUM.maia_service().ask, [b for _, b in todo], HUM.SOON)
        for (u, b), pol in zip(todo, pols or []):
            out = HUM.assemble(b, pol)
            _human_remember(HUM.key(b) + "|fast", out)
            answers[u] = out
    return {"answers": answers}


class ObviousIn(BaseModel):
    fen: str = chess.STARTING_FEN
    moves: list = []


_OBV_CACHE: dict = {}


@app.post("/api/obvious")
async def api_obvious(q: ObviousIn):
    """For each move of a game: its label if it was the obvious move there (a recapture, the only move,
    the only way out of check, a free piece, mate, or what every rating plays), else null. For the move list."""
    from engine import maia
    from engine import obvious as OBV
    try:
        board = chess.Board(q.fen)
        moves = [chess.Move.from_uci(u) for u in q.moves]
    except ValueError:
        return JSONResponse({"error": "bad game"}, status_code=400)
    ratings = maia.available()

    from engine import human as HUM

    def work():
        # the positions before each move; Maia's odds for the ones not seen yet, in one batch
        positions, b = [], board.copy()
        for mv in moves:
            if mv not in b.legal_moves:
                break
            positions.append((b.copy(), mv))
            b.push(mv)
        need = [p for p, _ in positions if HUM.key(p) not in _OBV_CACHE]
        pols = HUM.maia_service().ask(need, HUM.SOON, timeout=60) if (need and ratings) else None
        for p, pol in zip(need, pols or [None] * len(need)):
            if len(_OBV_CACHE) > 5000:
                _OBV_CACHE.clear()
            _OBV_CACHE[HUM.key(p)] = OBV.label(p, pol)
        out = []
        for p, mv in positions:
            lab = _OBV_CACHE.get(HUM.key(p))
            out.append(lab["label"] if lab and lab["uci"] == mv.uci() else None)
        return out
    return {"labels": await asyncio.to_thread(work)}


# ------------------------------------------------------------------ pressure, future sight, piece voices, landscape
class LineIn(BaseModel):
    fen: str = chess.STARTING_FEN
    moves: list = []
    rating: float = 1500
    plies: int = 6


class VoiceIn(BaseModel):
    fen: str = chess.STARTING_FEN
    moves: list = []
    square: str = "e1"


class LandscapeIn(BaseModel):
    fen: str = chess.STARTING_FEN
    moves: list = []
    rating: float = 1500
    budget: float = 4.0        # seconds of work this call may do; the page calls again for the rest


def _human_fast_sync(board):
    """Maia's answer for a position (from memory or disk if known), from a worker thread."""
    from engine import human as HUM
    known = _human_known(board, True)
    if known:
        return known
    pols = HUM.maia_service().ask([board], HUM.NOW)
    if not pols:
        return None
    out = HUM.assemble(board, pols[0])
    _human_remember(HUM.key(board) + "|fast", out)
    return out


def _human_full_sync(board, pol=None, secs=0.1):
    """Move for a rating's judged answer for a position (Maia and Stockfish), worked out if not known and kept
    on disk like the page's own. From a worker thread."""
    from engine import human as HUM
    known = _human_known(board, False)
    if known and known.get("stage") == "full":
        return known
    if pol is None:
        pols = HUM.maia_service().ask([board], HUM.SOON, timeout=60)
        if not pols:
            return None
        pol = pols[0]
    with _human_sf["lock"]:
        eng = _human_engine()
        evals, best = HUM.judge(board, pol, lambda b, lim, mpv, roots: eng.analyse(b, lim, multipv=mpv, root_moves=roots, game="tabula-human"), secs)
    out = HUM.assemble(board, pol, evals, best, sf.label(), extra=list(evals))
    k = HUM.key(board)
    _human_remember(k + "|full", out)
    HUM.store().put(k, out)
    return out


def _played_win_sync(board, mv, secs=0.06):
    from engine.brilliant import win_pct
    with _human_sf["lock"]:
        eng = _human_engine()
        info = eng.analyse(board, chess.engine.Limit(time=secs), root_moves=[mv], game="tabula-human")
    return win_pct(info, board)


@app.post("/api/human/line")
async def api_human_line(q: LineIn):
    """Future sight: the likeliest continuation for players of a rating, a few moves deep (Maia's favourite
    move at each step, mixed for the rating like the page's slider: engine/pressure.py)."""
    from engine import maia
    from engine import pressure as PR
    try:
        board = _human_position(q)
    except ValueError:
        return JSONResponse({"error": "bad position"}, status_code=400)
    if not maia.available():
        return {"line": [], "error": "The Maia networks are not installed."}
    if POWER.halt:
        return {"line": [], "halt": True}
    plies = max(1, min(12, int(q.plies or 6)))
    line = await asyncio.to_thread(PR.likely_line, board, _human_fast_sync, float(q.rating or 1500), plies)
    return {"line": line, "rating": q.rating}


@app.post("/api/voice")
async def api_voice(q: VoiceIn):
    """Piece voices: what the piece on a square says about its life (engine/voices.py)."""
    from engine import voices as VO
    try:
        board = _human_position(q)
        sq = chess.parse_square(q.square)
    except ValueError:
        return JSONResponse({"error": "bad position"}, status_code=400)
    return VO.speak(board, sq)


_LAND_CACHE: dict = {}


@app.post("/api/landscape/game")
async def api_landscape_game(q: LandscapeIn):
    """The Game landscape, one game: ply by ply its value for White, the pressure on the side to move for a
    player of the rating, and what each move cost (engine/pressure.py). Positions already judged (by Move for
    a rating, here or before) are instant; new ones take Stockfish about a fifth of a second each, so a call
    works for at most `budget` seconds and answers with what it has ("done": false means call again)."""
    from engine import maia
    from engine import human as HUM
    from engine import pressure as PR
    try:
        first = chess.Board(q.fen)
        moves = [chess.Move.from_uci(u) for u in q.moves]
    except ValueError:
        return JSONResponse({"error": "bad game"}, status_code=400)
    if not maia.available():
        return {"plies": [], "done": True, "error": "The Maia networks are not installed."}
    rating = float(q.rating or 1500)
    ck = (q.fen, " ".join(q.moves), int(round(rating / 50)))
    if ck in _LAND_CACHE:
        return {"plies": _LAND_CACHE[ck], "done": True, "total": len(moves)}
    budget = max(0.5, min(20.0, float(q.budget or 4.0)))

    def work():
        t0 = time.time()
        positions, b = [], first.copy()
        for mv in moves:
            if mv not in b.legal_moves:
                break
            positions.append(b.copy())
            b.push(mv)
        # Maia's odds for every position not judged yet, in one batch
        need = [p for p in positions if not (_human_known(p, False) or {}).get("stage") == "full"]
        pols = {}
        if need:
            got = HUM.maia_service().ask(need, HUM.SOON, timeout=120) or []
            pols = {HUM.key(p): pol for p, pol in zip(need, got)}
        answers = {}
        for p in positions:
            k = HUM.key(p)
            known = _human_known(p, False)
            if known and known.get("stage") == "full":
                answers[k] = known
                continue
            if POWER.halt or time.time() - t0 > budget:
                break
            if p.is_game_over() or not _sf_ok(p):
                continue
            try:
                answers[k] = _human_full_sync(p, pols.get(k))
            except Exception as e:
                print(f"[landscape] {e}")
                break
        played = {}

        def played_win(bd, mv):
            k = (HUM.key(bd), mv.uci())
            if k not in played:
                try:
                    played[k] = _played_win_sync(bd, mv) if time.time() - t0 <= budget + 2 and _sf_ok(bd) else None
                except Exception:
                    played[k] = None
            return played[k]
        out = PR.landscape(first, moves, rating, lambda bd: answers.get(HUM.key(bd)), played_win)
        return out, len(positions)
    plies, total = await asyncio.to_thread(work)
    done = len(plies) >= total
    if done:
        if len(_LAND_CACHE) > 300:
            _LAND_CACHE.clear()
        _LAND_CACHE[ck] = plies
    return {"plies": plies, "done": done, "total": total, "halt": POWER.halt}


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


# ---------------------------------------------------------------------------
# Import games (engine/importer.py): your games from chess.com and Lichess, for Shadow, Nemesis and Progress
# ---------------------------------------------------------------------------
class ImportReq(BaseModel):
    chesscom: str = ""
    lichess: str = ""
    limit: int = 300
    speeds: list[str] = []


class ImportUse(BaseModel):
    shadow: Optional[bool] = None
    nemesis: Optional[bool] = None


@app.get("/api/import")
def api_import():
    from engine import importer as IM
    return {"settings": IM.settings(), "summary": IM.summary(), "status": IM.IMPORTER.snapshot()}


@app.post("/api/import/start")
def api_import_start(q: ImportReq):
    from engine import importer as IM
    if not q.chesscom.strip() and not q.lichess.strip():
        return JSONResponse({"error": "Give a chess.com or a Lichess username"}, status_code=400)
    return IM.IMPORTER.start(q.chesscom.strip()[:40], q.lichess.strip()[:40], max(20, min(2000, int(q.limit or 300))), q.speeds)


@app.get("/api/import/status")
def api_import_status():
    from engine import importer as IM
    return {"status": IM.IMPORTER.snapshot(), "summary": IM.summary()}


@app.post("/api/import/use")
def api_import_use(q: ImportUse):
    from engine import importer as IM
    return IM.save_settings(shadow=q.shadow, nemesis=q.nemesis)


@app.get("/api/import/games")
def api_import_games():
    from engine import importer as IM
    return {"games": IM.light()}


@app.delete("/api/import/{source}")
def api_import_remove(source: str):
    from engine import importer as IM
    if source not in ("chess.com", "lichess"):
        return JSONResponse({"error": "unknown site"}, status_code=400)
    return {"removed": IM.remove(source), "summary": IM.summary()}


@app.get("/api/nemesis/status")
def api_nemesis_status():
    from engine import nemesis as NEM
    st = nem_study().snapshot()
    games = NEM.study_games()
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


# ------------------------------------------------------------------ Shadow: the bot that plays like you
_shadow_builder = None


def shadow_builder():
    global _shadow_builder
    if _shadow_builder is None:
        from engine import shadow as SH
        _shadow_builder = SH.Builder()
    return _shadow_builder


class ShadowIn(BaseModel):
    games: list = []            # the page's own history
    chesscom: str = ""
    lichess: str = ""
    limit: int = 300


@app.post("/api/shadow/build")
def api_shadow_build(q: ShadowIn):
    from engine import nemesis as NEM
    added = NEM.add_page_games(q.games)
    st = shadow_builder().start(q.chesscom.strip()[:40], q.lichess.strip()[:40], max(20, min(1000, int(q.limit or 300))))
    return {"added": added, **st}


@app.get("/api/shadow/status")
def api_shadow_status():
    from engine import shadow as SH
    st = shadow_builder().snapshot()
    on = SH.online_games()
    st["games"] = {"tabula": len(SH.tabula_games()), "chess.com": sum(1 for g in on if g.get("source") == "chess.com"),
                   "lichess": sum(1 for g in on if g.get("source") == "lichess")}
    return st


@app.get("/api/shadow/profile")
def api_shadow_profile():
    from engine import shadow as SH
    return SH.summary(SH.profile()) or {}


@app.post("/api/shadow/stop")
def api_shadow_stop():
    shadow_builder().cancel()
    return shadow_builder().snapshot()


@app.post("/api/shadow/forget")
def api_shadow_forget():
    from engine import shadow as SH
    shadow_builder().cancel()
    SH.forget()
    return {"ok": True}


# ------------------------------------------------------------------ the Novelty hunter
def hunt():
    global _hunt
    if _hunt is None:
        from engine import novelty as NOV
        _hunt = NOV.Hunt()
    return _hunt


@app.post("/api/novelty/prepare")
def api_novelty_prepare():
    """Prepare the openings for Move for a rating (the hunter's positions, worked out in advance)."""
    return hunt().prepare()


def _prepare_openings_soon():
    """At start-up: if openings are missing from Move for a rating's answers on disk, let the Novelty hunter
    prepare them in the background (it waits while the performance level pauses background work)."""
    try:
        from engine import human as HUM
        missing = sum(1 for b in HUM.opening_positions() if not HUM.store().has(HUM.key(b)))
        if missing and not hunt().snapshot().get("busy"):
            print(f"[human] preparing {missing} opening positions for Move for a rating, in the background")
            hunt().prepare()
    except Exception as e:
        print(f"[human] could not start preparing the openings: {e}")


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


# ------------------------------------------------------------------ Three-check (engine/threecheck.py)
def _tc():
    from engine import threecheck as TC
    return TC


@app.get("/api/3check/info")
def api_3check_info():
    TC = _tc()
    return {"engine": TC.engine_name(), "fairy": TC.find_fairy() is not None}


@app.post("/api/3check/think")
def api_3check_think(q: dict):
    """Start live analysis of a position (it deepens until stopped or `seconds` pass); poll GET."""
    TC = _tc()
    try:
        return TC.desk().think(str(q.get("fen") or "startpos"), int(q.get("multipv") or 3),
                               max(0.5, min(600.0, float(q.get("seconds") or 60))))
    except ValueError as e:
        return JSONResponse({"error": str(e)}, status_code=400)


@app.get("/api/3check/think")
def api_3check_think_status():
    return _tc().desk().think_state


@app.post("/api/3check/think/stop")
def api_3check_think_stop():
    return _tc().desk().stop_think()


@app.post("/api/3check/move")
async def api_3check_move(q: dict):
    """The engine's move in a game: {fen, level 1-20, seconds}."""
    TC = _tc()
    try:
        return await asyncio.to_thread(TC.desk().move, str(q.get("fen") or "startpos"),
                                       int(q.get("level") or 20), max(0.1, min(30.0, float(q.get("seconds") or 1))))
    except ValueError as e:
        return JSONResponse({"error": str(e)}, status_code=400)


@app.post("/api/3check/check")
def api_3check_check(q: dict):
    """Read a set of positions without analysing them (to show what will be analysed)."""
    return {"items": _tc().read_positions(str(q.get("text") or ""))}


@app.post("/api/3check/batch/start")
def api_3check_batch_start(q: dict):
    TC = _tc()
    try:
        return TC.desk().batch_start(str(q.get("text") or ""), float(q.get("seconds") or 3), int(q.get("multipv") or 3))
    except ValueError as e:
        return JSONResponse({"error": str(e)}, status_code=400)


@app.get("/api/3check/batch")
def api_3check_batch():
    return _tc().desk().batch_snapshot()


@app.post("/api/3check/batch/stop")
def api_3check_batch_stop():
    return _tc().desk().batch_stop()


@app.post("/api/3check/batch/clear")
def api_3check_batch_clear():
    return _tc().desk().batch_clear()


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
#   -> {"cmd":"stop"}        end the search; the answer is not wanted any more
#   -> {"cmd":"stop","now":true}   play the best move found so far, now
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
        POWER_REVIEW = {"full": (max(1, cores - 1), False, 1024), "balanced": (max(1, cores // 2), False, 512),
                 "light": (max(1, min(2, cores // 4)), True, 128)}
        power = None

        async def engine_for(want):
            nonlocal eng, power
            want = want if want in POWER_REVIEW else "full"
            if eng is not None and power == want:
                return eng
            if eng is not None:
                try:
                    await asyncio.wait_for(eng.quit(), timeout=2)
                except Exception:
                    pass
            threads, low, hash_mb = POWER_REVIEW[want]
            threads, hash_mb = POWER.threads(threads), POWER.hash_mb(hash_mb)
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

    async def run_go(msg, stop):
        gid = msg.get("id")
        from engine import clockman as _CM
        _CM.set_context(msg.get("lag"), msg.get("natural"))       # the page's own delay per move, and whether to vary the time a little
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
        allowed = only_moves(board, msg)
        gws = _OnlyWS(ws, board, allowed) if allowed else ws
        if board.king(chess.WHITE) is None or board.king(chess.BLACK) is None:
            # a side with no king (set up by hand): Stockfish, Leela and Maia can't play that. Fairy-Stockfish can
            # (Horde rules, as lichess analyses it); without it, Tabula's own search.
            try:
                if await run_fairy(gws, msg, board, stop, allowed):
                    return
            except Exception as e:
                print(f"[fairy] failed: {e}")
                _FAIRY_ERR["last"] = f"{type(e).__name__}: {e}"
            msg = {**msg, "engine": None, "style": None}
        if msg.get("engine") == "stockfish" and _sf_for(board) is None:
            msg = {**msg, "engine": "lc0", "style": None}      # a set-up board and no rebuilt Stockfish: Leela, else the neural engine
        if msg.get("engine") == "stockfish":
            if await run_sf(gws, msg, board, stop):
                return
        if msg.get("engine") == "lc0" and not float(msg.get("temp", 0) or 0):
            if await run_lc0(gws, msg, board, stop):
                return
        mode = msg.get("mode", "time")
        kw = {}
        if mode == "nodes":
            kw["nodes"] = max(1, int(msg.get("nodes", 1000)))
            tc = _tclock(msg)
            if tc:                       # a bot with a node count, in a clock game: never longer than its clock allows
                from engine import clockman as CM
                kw["movetime"] = CM.plan(tc[0], tc[1], opp_left=tc[2], board=board)["cap"]
        elif mode == "clock":
            from engine import clockman as CM
            kw["movetime"] = CM.plan(max(0.05, float(msg.get("time", 60))), max(0.0, float(msg.get("inc", 0))),
                                     opp_left=_opp_clock(msg), board=board)["target"]
        elif mode == "infinite":
            kw["movetime"] = 24 * 3600.0
        else:
            kw["movetime"] = max(0.02, float(msg.get("movetime", 2.0)))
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
        if allowed and move not in allowed:          # a game mode's rule: the best allowed move the search looked at
            ok = set(allowed)
            seen = [(r.visits[i], r.priors[i] if i < len(r.priors) else 0, m) for i, m in enumerate(r.moves) if m in ok]
            move = max(seen, key=lambda x: (x[0], x[1]))[2] if seen else allowed[0]
        if msg.get("norepeat") and r.value > LOSING_PCT / 50.0 - 1.0:
            rep_moves = repeating_moves(board)
            if move in rep_moves:
                fresh = [(r.visits[i], m) for i, m in enumerate(r.moves) if m not in rep_moves and r.visits[i] > 0 and (not allowed or m in allowed)]
                if fresh:
                    move = max(fresh, key=lambda x: x[0])[1]
        info = _ws_info(r, final=True, lines=search.lines(multipv) if multipv > 1 else None)
        await ws.send_json({"type": "bestmove", "id": gid, **info, "uci": move.uci(), "engine_best": r.best_move.uci()})

    async def answer(msg, stop):
        """run_go, with an answer whatever happens: a bot that hits an error still moves, so a game never stands still."""
        def gone(e):                      # the page was closed or reloaded: nobody to answer
            return isinstance(e, WebSocketDisconnect) or "Disconnect" in type(e).__name__ or (isinstance(e, RuntimeError) and "close message" in str(e))
        try:
            await run_go(msg, stop)
        except asyncio.CancelledError:
            raise
        except Exception as e:
            if gone(e) or stop.unwanted:
                return
            import traceback
            traceback.print_exc()
            try:
                if msg.get("mode") == "infinite":
                    await ws.send_json({"type": "error", "id": msg.get("id"), "text": f"The engine stopped on this position ({type(e).__name__}). Step to another move, or restart serve.bat."})
                else:
                    board = chess.Board(msg.get("fen") or chess.STARTING_FEN)
                    for u in msg.get("moves") or []:
                        board.push_uci(u)
                    mv = await loop.run_in_executor(None, lambda: plain_move(board, only_moves(board, msg)))
                    await ws.send_json({"type": "bestmove", "id": msg.get("id"), "uci": mv.uci() if mv else None, "plain": True})
            except Exception as e2:
                if not gone(e2):
                    traceback.print_exc()

    async def stop_current():
        if st["task"] is not None and not st["task"].done():
            st["stop"].drop() if st["stop"] else None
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
                # The order to stop is made here, with the request, and not when its search starts: stepping quickly through
                # a game sends the next request before that, and an order given to nobody left the analysis on one position.
                st["stop"] = StopOrder()
                st["task"] = asyncio.create_task(answer(msg, st["stop"]))
            elif cmd == "stop":
                if st["stop"] is not None:            # ("now": the bot is to play what it has; otherwise the answer is not wanted)
                    st["stop"].set() if msg.get("now") else st["stop"].drop()
            elif cmd == "ping":                 # the page measuring its delay to the server (so a bot can plan its time around it)
                await ws.send_json({"type": "pong", "t": msg.get("t")})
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
            st["stop"].drop()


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
    loop = asyncio.get_running_loop()
    default = loop.get_exception_handler() or (lambda lp, ctx: lp.default_exception_handler(ctx))

    def quiet(lp, ctx):
        # The comparison panel drops its search the moment you step to another move. If its Stockfish was still getting
        # ready, the chess library trips over the answer nobody waits for any more; that engine is closed right after,
        # so nothing is lost and there is no reason to fill this window with an error.
        if isinstance(ctx.get("exception"), asyncio.InvalidStateError) and "pipe_data_received" in str(ctx.get("message", "")):
            return
        default(lp, ctx)
    loop.set_exception_handler(quiet)
    asyncio.create_task(_watch_loop())
    POWER.start()

    def warm_maia():          # start the Maia helper now, so the first Move for a rating is instant too
        try:
            from engine import maia
            from engine import human as HUM
            if maia.available():
                HUM.maia_service().ask([chess.Board()], HUM.NOW, timeout=120)
                # (the openings are prepared only when asked: Novelty hunter > Prepare openings, or nightly.bat)
        except Exception as e:
            print(f"[human] Maia warm-up failed: {e}")
    asyncio.create_task(asyncio.to_thread(warm_maia))


@app.get("/api/power")
def api_power():
    """How much of the computer Tabula may use (Settings > Performance), and how much it is using."""
    return POWER.status()


# ---------------------------------------------------------------- voices through Voicebox (engine/voicebox.py)
from fastapi.responses import Response as _RawResponse   # noqa: E402
import engine.voicebox as VB   # noqa: E402

_VB_SEM = asyncio.Semaphore(2)      # (Voicebox works on one line at a time anyway: no pile of waiting requests)


import engine.cloudvoice as CV   # noqa: E402   (online voices: Edge, Groq's Orpheus, Gemini)

_CV_SEM = asyncio.Semaphore(4)


@app.get("/api/voice/status")
async def api_voice_status(url: str = "", force: int = 0):
    out = dict(await asyncio.to_thread(VB.status, url, bool(force)))
    out["cloud"] = await asyncio.to_thread(CV.status)
    return out


@app.get("/api/usage")
async def api_usage():
    """The usage meter (static/features/usage.js): today's calls to online models and voices, their limits, which
    keys are resting, and the last 14 days."""
    import engine.usage as USAGE
    def gather():
        return {"usage": USAGE.snapshot(), "pool": CH.POOL.status(), "voice": CV.status()}
    return await asyncio.to_thread(gather)


@app.post("/api/voice/install")
async def api_voice_install():
    """Settings, Voices, Install: pip-installs edge-tts (Microsoft's online voices) into Tabula's Python."""
    return await asyncio.to_thread(CV.install_edge)


class VoiceReq(BaseModel):
    text: str
    voice: str
    voices: Optional[List[str]] = None      # the voices to try in order (Voicebox ids, edge:, groq:, gemini:)
    url: str = ""
    speed: float = 1.0
    instructions: Optional[str] = None
    mood: str = ""


@app.post("/api/voice/say")
async def api_voice_say(r: VoiceReq):
    """One line, from the first voice in the list that can say it (cached in data/voicecache): WAV or MP3, with
    X-Voice-Used naming the voice that spoke. 502 with every reason when none could."""
    tried = []
    for voice in [v for v in (r.voices or [r.voice]) if isinstance(v, str) and v][:5]:
        kind = CV.kind_of(voice)
        try:
            if kind == "voicebox":
                known = VB._status.get(VB.clean_url(r.url))
                if known and not known[1].get("ok") and time.time() - known[0] < 20 and len(r.voices or []) > 1:
                    raise RuntimeError(known[1].get("error") or "Voicebox is not running")
                async with _VB_SEM:
                    audio, cached = await asyncio.to_thread(VB.speak, r.text, voice, r.url, r.speed, r.instructions)
                mime = "audio/wav"
            else:
                async with _CV_SEM:
                    audio, mime, cached = await asyncio.to_thread(CV.speak_cloud, r.text, voice, r.speed, r.mood)
                await asyncio.to_thread(VB.prune)
        except RuntimeError as e:
            tried.append(str(e))
            continue
        return _RawResponse(audio, media_type=mime, headers={"X-Voice-Cached": "1" if cached else "0", "X-Voice-Used": voice,
                                                              "X-Voice-Skipped": " | ".join(tried)[:400], "Cache-Control": "no-store"})
    return JSONResponse({"error": " | ".join(tried) or "no voice to try"}, status_code=502)


class DeepReq(BaseModel):
    on: bool = False
    threads: str = "all"
    hash: str = "auto"


@app.post("/api/deep")
def api_deep(r: DeepReq):
    """Deep analysis on or off (the page renews "on" every 15 s while it lasts). While on, background work waits
    and the engines may use every core; the analysis search itself is told its threads and hash in each request."""
    POWER.set_deep(r.on)
    from engine.power import total_ram_mb
    threads, hash_mb = deep_plan({"threads": r.threads, "hash": r.hash})
    return {"on": POWER.deep, "threads": threads, "hash_mb": hash_mb, "cores": os.cpu_count() or 2,
            "ram_mb": total_ram_mb(), "level": POWER.level}


@app.post("/api/power")
def api_power_set(q: dict):
    """{"preset": "eco"|"balanced"|"full"} or {"level": 0-100}; {"halt": true|false} from the page's
    "Engines off" switch (background work waits while it is off)."""
    if "halt" in q and "preset" not in q and "level" not in q:
        return POWER.set_halt(bool(q["halt"]))
    if "page" in q and "preset" not in q and "level" not in q:          # leave whole fast cores to the browser
        return POWER.set_page(bool(q["page"]))
    return POWER.set(q.get("preset") if q.get("preset") else q.get("level", 100))


# ------------------------------------------------------------------ tournaments: kept on the server so the big screen
# (/tv, from a phone or a TV on the same Wi-Fi) sees what the board you play on sees
TOUR_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "tournaments")
_TOUR_NAMES = {"circuit", "current", "past", "live"}
_TOUR_MEM: dict = {}


# ---- the commentary booth (engine/booth.py): the board page posts every move, the big screen (/tv) and the
# page read the lines back. Held in memory: it is only ever the game being played right now.
_BOOTH: dict = {"n": 0, "lines": [], "game": None, "state": {}}


@app.post("/api/booth/event")
async def booth_event(request: Request):
    try:
        e = json.loads((await request.body()) or b"{}")
    except ValueError:
        return JSONResponse({"error": "not json"}, status_code=400)
    from engine import booth
    gid = str(e.get("gid", ""))
    if _BOOTH["state"].get("gid") != gid and e.get("kind") != "start":
        _BOOTH["state"] = {"gid": gid}                       # joined mid-game: no welcome, just carry on
    if e.get("kind") == "start":
        _BOOTH["state"] = {"gid": gid}
    st = _BOOTH["state"]
    g = _BOOTH["game"] if _BOOTH["game"] and _BOOTH["game"].get("gid") == gid else {"gid": gid}
    ply = int(e.get("ply") or 0)
    # a move that arrives after a later one (the page was busy, or waited for its label): the board does not go
    # back, and only what still matters about it is said
    late = e.get("kind") == "move" and not e.get("rewind") and ply < int(g.get("ply") or 0)
    if e.get("kind") == "ask" and _BOOTH["state"].get("gid") != gid:
        _BOOTH["state"] = {"gid": gid}
    ask = e.get("kind") == "ask"                              # the Ask button: a remark about the board right now
    try:
        lines = booth.ask(e) if ask else booth.comment(e, st)
    except Exception as ex:                                  # never let a commentary slip stop a game
        print(f"[booth] {ex}")
        lines = []
    # the AI champion (engine/champion.py): the booth says when, the language model says what, a moment later
    ai = None
    if e.get("brain") == "ai":
        cfg = e.get("ai") or {}
        bb = await asyncio.get_running_loop().run_in_executor(None, CH.brain, cfg)
        if not bb.get("error"):
            kind = e.get("kind") or "move"
            if ask:
                _champion().submit(e, [], 2, cfg)
            elif (lines or kind in ("start", "end")) and not (late and max([ln.get("pri", 0) for ln in lines] or [0]) < 2):
                _champion().submit(e, [ln["text"] for ln in lines], max([ln.get("pri", 0) for ln in lines] or [0]), cfg)
            lines, ai = [], {"ok": True}
        else:
            ai = {"ok": False, "error": bb["error"]}
    if late:
        behind = int(g.get("ply") or 0) - ply
        lines = [ln for ln in lines if ln.get("pri", 0) >= 2 or (ln.get("pri", 0) >= 1 and behind <= 1)]
    else:
        for k in ("fen", "white", "black", "label", "clocks", "event"):
            if e.get(k) is not None:
                g[k] = e[k]
        if e.get("uci"):
            g["last"] = e["uci"]
        g["ply"] = ply or int(g.get("ply") or 0)
    g["over"] = {"result": e.get("result"), "reason": e.get("reason")} if e.get("kind") == "end" else (None if e.get("kind") == "start" else g.get("over"))
    g["at"] = time.time()
    _BOOTH["game"] = g
    out = []
    with _BOOTH_LOCK:
        for ln in lines:
            _BOOTH["n"] += 1
            row = {"n": _BOOTH["n"], "gid": gid, "ply": ply if e.get("kind") == "move" else g["ply"], "t": round(time.time(), 2), **ln}
            _BOOTH["lines"].append(row)
            out.append(row)
        del _BOOTH["lines"][:-200]
    return {"lines": out, "n": _BOOTH["n"], "ai": ai}


import engine.champion as CH   # noqa: E402
_CHAMP: dict = {"c": None}
_BOOTH_LOCK = threading.Lock()


def _champion_push(row: dict):
    """A remark from the champion: into the booth's feed, where the page and the big screen pick it up."""
    with _BOOTH_LOCK:
        _BOOTH["n"] += 1
        _BOOTH["lines"].append({"n": _BOOTH["n"], "t": round(time.time(), 2), **row})
        del _BOOTH["lines"][:-200]


def _champion():
    if _CHAMP["c"] is None:
        _CHAMP["c"] = CH.Champion(sf.path, _champion_push, sf_big.path)
    return _CHAMP["c"]


# ---------------------------------------------------------------- Spell cards (engine/cards.py)
import engine.cards as CARDS   # noqa: E402
_CARD_BRAIN: dict = {"b": None}


def _card_brain():
    if _CARD_BRAIN["b"] is None:
        _CARD_BRAIN["b"] = CARDS.Brain(lambda b: (_sf_for(b) or sf).path())
    return _CARD_BRAIN["b"]


@app.post("/api/cards/targets")
async def cards_targets(request: Request):
    j = json.loads((await request.body()) or b"{}")
    try:
        return CARDS.targets(j["fen"], j["card"], j.get("color", "w"), j.get("first"))
    except (KeyError, ValueError) as ex:
        return JSONResponse({"error": str(ex)}, status_code=400)


@app.post("/api/cards/apply")
async def cards_apply(request: Request):
    j = json.loads((await request.body()) or b"{}")
    try:
        return CARDS.apply(j["fen"], j["card"], j.get("color", "w"), j.get("sel") or {})
    except (KeyError, ValueError) as ex:
        return JSONResponse({"error": str(ex)}, status_code=400)


@app.post("/api/cards/flip")
async def cards_flip(request: Request):
    j = json.loads((await request.body()) or b"{}")
    try:
        return {"fen": CARDS.flip_turn(j["fen"])}
    except (KeyError, ValueError):
        return {"fen": None}


@app.post("/api/cards/peek")
async def cards_peek(request: Request):
    j = json.loads((await request.body()) or b"{}")
    try:
        return await asyncio.get_running_loop().run_in_executor(None, lambda: _card_brain().peek(j["fen"], bool(j.get("threat")), j.get("mines"), j.get("only")))
    except Exception as ex:
        return JSONResponse({"error": str(ex)}, status_code=503)


@app.post("/api/cards/bot")
async def cards_bot(request: Request):
    j = json.loads((await request.body()) or b"{}")
    try:
        return await asyncio.get_running_loop().run_in_executor(None, lambda: _card_brain().decide(
            j["fen"], list(j.get("hand") or []), int(j.get("energy") or 0), float(j.get("skill", 1.0)), bool(j.get("lowTime")),
            budget=max(0.6, min(3.0, float(j.get("budget", 1.6)))), costs=j.get("costs") or None,
            thr=max(15, min(120, int(j.get("thr", 45)))), save=bool(j.get("save"))))
    except Exception as ex:
        print(f"[cards] {ex}")
        return {"card": None, "error": str(ex)}


@app.get("/api/champion/status")
def champion_status(url: str = "", force: int = 0):
    out = CH.status(url, bool(force))
    out["model"] = CH.pick_model(out.get("models") or [])
    out["lastError"] = _CHAMP["c"].last_error if _CHAMP["c"] else ""
    out["pool"] = CH.POOL.status()
    return out


@app.post("/api/champion/key")
async def champion_key(request: Request):
    """Add keys ({provider, key: one or more}), or remove one ({provider, remove: index}) or all ({provider, remove: "all"})."""
    j = json.loads((await request.body()) or b"{}")
    prov = str(j.get("provider") or "")
    try:
        if "remove" in j:
            return CH.POOL.remove_key(prov, None if j["remove"] == "all" else int(j["remove"]))
        return await asyncio.get_running_loop().run_in_executor(None, CH.POOL.add_keys, prov, str(j.get("key") or ""))
    except Exception as ex:
        return JSONResponse({"error": str(ex)}, status_code=400)


@app.post("/api/champion/pull")
async def champion_pull(request: Request):
    j = json.loads((await request.body()) or b"{}")
    model = str(j.get("model") or "").strip()
    if not re.match(r"^[\w.:/-]{2,80}$", model):
        return JSONResponse({"error": "not a model name"}, status_code=400)
    return CH.pull(j.get("url"), model)


@app.post("/api/champion/try")
async def champion_try(request: Request):
    j = json.loads((await request.body()) or b"{}")
    try:
        chess.Board(j.get("fen") or "")
    except ValueError:
        return JSONResponse({"error": "not a position"}, status_code=400)
    try:
        return await asyncio.get_running_loop().run_in_executor(None, lambda: _champion().try_line(j["fen"], j.get("ai") or {}))
    except Exception as ex:
        return JSONResponse({"error": str(ex)}, status_code=503)


@app.get("/api/booth")
def booth_feed(since: int = 0):
    g = _BOOTH["game"]
    return {"game": g, "lines": [l for l in _BOOTH["lines"] if l["n"] > since], "n": _BOOTH["n"], "now": time.time()}


# ---- the Variant lab (engine/fairy.py rules, engine/variantlab.py designer): browse, play against a bot, design more
_VAR_LIB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "variants")
_VAR_USER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "variants")
_VAR_RUN: dict = {"proc": None}
_VAR_SEARCH: dict = {}
_VAR_COMPILED: dict = {}


def _var_specs():
    from engine import variantlab as VL
    out = []
    for src, d in (("library", _VAR_LIB), ("yours", _VAR_USER)):
        for s in VL.load_all(d):
            s["source"] = src
            out.append(s)
    return out


def _var_get(vid: str):
    from engine import fairy as FY
    for s in _var_specs():
        if s["id"] == vid:
            key = (vid, json.dumps(s, sort_keys=True))
            v = _VAR_COMPILED.get(vid)
            if v is None or v[0] != key:
                _VAR_COMPILED[vid] = (key, FY.Variant(s))
            return s, _VAR_COMPILED[vid][1]
    return None, None


def _var_view(v, moves):
    from engine import fairy as FY
    p = FY.replay(v, moves)
    out = FY.view(v, p)
    out["names"] = [FY.describe(v, p, tuple(m)) for m in out["legal"]]
    return out, p


@app.get("/api/variants")
def variants_list():
    from engine import fairy as FY
    out = []
    for s in _var_specs():
        out.append({k: s.get(k) for k in ("id", "name", "desc", "w", "h", "setup", "win", "rules", "holes", "stats", "balance", "source", "made")})
    pieces = {c: {"name": FY.LIBRARY[c]["name"], "blurb": FY.LIBRARY[c]["blurb"], "leaps": FY.LIBRARY[c]["leaps"], "rides": FY.LIBRARY[c]["rides"],
                  "pawn": bool(FY.LIBRARY[c].get("pawn")), "royal": bool(FY.LIBRARY[c].get("royal"))} for c in FY.LIBRARY}
    return {"variants": out, "pieces": pieces}


@app.post("/api/variants/state")
async def variants_state(request: Request):
    body = json.loads((await request.body()) or b"{}")
    s, v = _var_get(str(body.get("id", "")))
    if v is None:
        return JSONResponse({"error": "unknown variant"}, status_code=404)
    try:
        out, _ = _var_view(v, body.get("moves") or [])
    except ValueError as e:
        return JSONResponse({"error": str(e)}, status_code=400)
    return out


_VAR_LEVELS = {"easy": (1, 0.25, 0.5), "medium": (2, 0.6, 0.12), "strong": (4, 2.5, 0.0), "max": (8, 8.0, 0.0)}


@app.post("/api/variants/bot")
async def variants_bot(request: Request):
    from engine import fairy as FY
    body = json.loads((await request.body()) or b"{}")
    s, v = _var_get(str(body.get("id", "")))
    if v is None:
        return JSONResponse({"error": "unknown variant"}, status_code=404)
    try:
        p = FY.replay(v, body.get("moves") or [])
    except ValueError as e:
        return JSONResponse({"error": str(e)}, status_code=400)
    depth, secs, noise = _VAR_LEVELS.get(body.get("level", "strong"), _VAR_LEVELS["strong"])
    key = (body["id"], body.get("level", "strong"))
    srch = _VAR_SEARCH.get(key)
    if srch is None:
        if len(_VAR_SEARCH) > 6:
            _VAR_SEARCH.clear()
        srch = _VAR_SEARCH[key] = FY.Searcher(v)
    srch.v = v

    def think():
        return srch.best(p, depth, secs, noise=noise)
    m, score, reached = await asyncio.to_thread(think)
    if m is None:
        return {"move": None}
    name = FY.describe(v, p, m)
    return {"move": [m[0], m[1], m[2]], "name": name, "score": round(score if p.turn == FY.WHITE else -score, 2), "depth": reached}


_VAR_AN: dict = {}


@app.post("/api/variants/analyse")
async def variants_analyse(request: Request):
    """Analysis of a position of a variant, for the variant board's eval bar, hints and move labels:
    {score (White's point of view, in pawns; mate = +-100), mate (moves to mate, or null), depth, top: [{move, name, score}]}.
    Answers are kept, so stepping back through a game costs nothing."""
    from engine import fairy as FY
    body = json.loads((await request.body()) or b"{}")
    s, v = _var_get(str(body.get("id", "")))
    if v is None:
        return JSONResponse({"error": "unknown variant"}, status_code=404)
    moves = body.get("moves") or []
    try:
        p = FY.replay(v, moves)
    except ValueError as e:
        return JSONResponse({"error": str(e)}, status_code=400)
    secs = max(0.1, min(6.0, float(body.get("seconds", 0.8))))
    depth = max(1, min(8, int(body.get("depth", 4))))
    n = max(1, min(5, int(body.get("lines", 3))))
    key = (body["id"], json.dumps(moves), secs, depth, n)
    if key in _VAR_AN:
        return _VAR_AN[key]
    skey = ("analyse", body["id"])
    srch = _VAR_SEARCH.get(skey)
    if srch is None:
        if len(_VAR_SEARCH) > 6:
            _VAR_SEARCH.clear()
        srch = _VAR_SEARCH[skey] = FY.Searcher(v)
    srch.v = v

    def think():
        ranked, reached = srch.rank(p, depth, secs, n)
        mv = FY.legal(v, p)
        res = FY.result(v, p, mv)
        if res:
            sc = 0.0 if res["winner"] is None else (FY.MATE if res["winner"] == p.turn else -FY.MATE)
            return {"score": 0.0 if res["winner"] is None else (100.0 if res["winner"] == FY.WHITE else -100.0), "mate": None, "depth": 0, "top": [],
                    "over": True}
        if not ranked:
            ranked = [(mv[0], FY.evaluate(v, p))] if mv else []
        sgn = 1 if p.turn == FY.WHITE else -1

        def shown(x):
            if abs(x) > FY.MATE - 100:
                return sgn * (x / abs(x)) * 100.0
            return round(max(-99.0, min(99.0, sgn * x)), 2)
        top = [{"move": [m[0], m[1], m[2]], "name": FY.describe(v, p, m), "score": shown(sc)} for m, sc in ranked]
        best = ranked[0][1] if ranked else 0.0
        mate = None
        if abs(best) > FY.MATE - 100:
            mate = ((FY.MATE - abs(best)) + 2) // 2 * (1 if (best > 0) == (p.turn == FY.WHITE) else -1)
        return {"score": shown(best), "mate": mate, "depth": reached, "top": top, "over": False}
    out = await asyncio.to_thread(think)
    if len(_VAR_AN) > 600:
        _VAR_AN.clear()
    _VAR_AN[key] = out
    return out


@app.post("/api/variants/demo")
async def variants_demo(request: Request):
    """A self-play game of the variant, move by move, for watching."""
    from engine import fairy as FY
    import random as _r
    body = json.loads((await request.body()) or b"{}")
    s, v = _var_get(str(body.get("id", "")))
    if v is None:
        return JSONResponse({"error": "unknown variant"}, status_code=404)

    def run():
        rng = _r.Random(int(body.get("seed", 0)) or None)
        S = [FY.Searcher(v, rng), FY.Searcher(v, rng)]
        p = FY.start(v)
        frames = []
        while True:
            mv = FY.legal(v, p)
            r = FY.result(v, p, mv)
            fr = FY.view(v, p)
            frames.append({"rows": fr["rows"], "last": fr["last"], "turn": fr["turn"], "check": fr["check"], "san": FY.describe(v, p.prev, p.last) if p.last else ""})
            if r or p.ply > 180:
                return {"frames": frames, "result": r or {"winner": None, "why": "stopped"}}
            m, _, _ = S[p.turn].best(p, 2, 0.4, noise=0.3 if p.ply < 8 else 0.0)
            p = FY.make(v, p, m)
    return await asyncio.to_thread(run)


@app.post("/api/variants/design")
async def variants_design(request: Request):
    import subprocess
    body = json.loads((await request.body()) or b"{}")
    pr = _VAR_RUN.get("proc")
    if pr is not None and pr.poll() is None:
        return JSONResponse({"error": "the lab is already designing"}, status_code=409)
    count = max(1, min(12, int(body.get("count", 3))))
    q = {"quick": (30, 2), "standard": (60, 3), "deep": (120, 5)}.get(body.get("quality", "standard"), (60, 3))
    kinds = [k for k in body.get("kinds", []) if k in ("mate", "hill", "race", "checks", "regicide", "extinct", "giveaway")]
    os.makedirs(_VAR_USER, exist_ok=True)
    prog = os.path.join(_VAR_USER, "_progress.json")
    try:
        os.remove(prog)
    except OSError:
        pass
    workers = max(1, (os.cpu_count() or 2) // 2)
    cmd = [sys.executable, "-m", "engine.variantlab", "design", "--count", str(count), "--games", str(q[0]), "--rounds", str(q[1]),
           "--out", _VAR_USER, "--workers", str(workers), "--progress", prog]
    if kinds:
        cmd += ["--kinds", ",".join(kinds)]
    _VAR_RUN["proc"] = subprocess.Popen(cmd, cwd=os.path.dirname(os.path.abspath(__file__)), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return {"ok": True}


@app.get("/api/variants/design/status")
def variants_design_status():
    pr = _VAR_RUN.get("proc")
    running = pr is not None and pr.poll() is None
    try:
        with open(os.path.join(_VAR_USER, "_progress.json"), encoding="utf-8") as f:
            st = json.load(f)
    except (OSError, ValueError):
        st = {}
    st["running"] = running
    return st


@app.post("/api/variants/design/stop")
def variants_design_stop():
    pr = _VAR_RUN.get("proc")
    if pr is not None and pr.poll() is None:
        pr.terminate()
    return {"ok": True}


@app.delete("/api/variants/{vid}")
def variants_delete(vid: str):
    safe = "".join(c for c in vid if c.isalnum() or c in "-_")
    path = os.path.join(_VAR_USER, safe + ".json")
    if safe and os.path.isfile(path):
        os.remove(path)
        return {"ok": True}
    return JSONResponse({"error": "only variants you designed can be removed"}, status_code=404)


@app.get("/api/tour/store/{name}")
def tour_get(name: str):
    if name not in _TOUR_NAMES:
        return JSONResponse({"error": "unknown"}, status_code=404)
    if name == "live":
        return _TOUR_MEM.get("live") or {}
    try:
        with open(os.path.join(TOUR_DIR, name + ".json"), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


@app.put("/api/tour/store/{name}")
async def tour_put(name: str, request: Request):
    if name not in _TOUR_NAMES:
        return JSONResponse({"error": "unknown"}, status_code=404)
    body = await request.body()
    if len(body) > 4_000_000:
        return JSONResponse({"error": "too big"}, status_code=413)
    try:
        data = json.loads(body or b"{}")
    except ValueError:
        return JSONResponse({"error": "not json"}, status_code=400)
    if name == "live":                 # the game being played: often, so it stays in memory
        _TOUR_MEM["live"] = data
        return {"ok": True}
    os.makedirs(TOUR_DIR, exist_ok=True)
    tmp = os.path.join(TOUR_DIR, name + ".json.tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f)
    os.replace(tmp, os.path.join(TOUR_DIR, name + ".json"))
    return {"ok": True}


@app.get("/tv")
def tv_page():
    """The tournament's big screen: pairings, standings, the crosstable and your game, live."""
    return FileResponse(os.path.join(STATIC_DIR, "tv.html"))


@app.get("/")
def index():
    return FileResponse(os.path.join(STATIC_DIR, "index.html"))


# ---------------------------------------------------------------------------
# the Play page: every variant, against bots, on one screen or with a friend anywhere (engine/play_server.py)
# ---------------------------------------------------------------------------
from engine import play_server as PLAY   # noqa: E402

import desktop.server as DESK   # noqa: E402   (the desktop app: how many pages are open, its options, quitting)
DESK.attach(app)
PLAY.attach(app, stockfish=SfHolder.path, fairy=FairyHolder.path, threads=lambda: POWER.threads(max(1, (os.cpu_count() or 2) - 2)))
