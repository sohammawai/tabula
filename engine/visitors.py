"""What somebody without the password may do when Tabula is open to everybody (engine/share.py, --open).

The rule: what is not named here is refused. A visitor gets the board, the engines, the bots, the explanations, the variants and
the Play page. What is yours stays yours: imported games, Shadow and Nemesis (both made from your games), novelties, training,
the tournaments in data/tournaments, the API keys, the power settings and the desktop app. Where the page needs an answer to go
on, a visitor gets one of their own: their own tournaments and their own commentary, kept apart from yours and each other's.

One computer serves everybody, so there are limits to what one visitor, and all of them together, can have running.
"""
from __future__ import annotations

import asyncio
import contextlib
import hashlib
import json
import os
import re
import secrets
import time
from typing import Optional

YOURS = "This belongs to the owner of this Tabula, so it isn't available through this link"
BUSY = "Many people are using this Tabula right now. Try again in a moment."
COOKIE, AGE = "tabula_guest", 180 * 86400
# Passed on to Tabula as they are ("url" and "ai" are taken out of every question: they name other servers and use the keys)
PAGES = {"/", "/tv", "/favicon.ico"}
READ = {"/api/status", "/api/learning", "/api/tablebase", "/api/openings", "/api/variants", "/api/variants/design/status", "/api/novelty/list",
        "/api/novelty/status", "/api/3check/info"}
ASK = {"/api/lookback", "/api/compare", "/api/explain", "/api/human", "/api/human/next", "/api/obvious", "/api/human/line", "/api/voice", "/api/landscape/game",
       "/api/3check/move", "/api/3check/check", "/api/cards/targets", "/api/cards/apply", "/api/cards/flip", "/api/cards/peek", "/api/cards/bot",
       "/api/variants/state", "/api/variants/bot", "/api/variants/analyse", "/api/variants/demo"}
# socket -> how many at once: everybody together, one address (friends in one home, or on one mobile network, share an address)
BIG = (os.cpu_count() or 2) >= 8                # (these two start a Stockfish of their own each time: fewer on a small server)
SOCKETS = {"/ws/engine": (60, 24), "/ws/compare": (4, 2) if BIG else (2, 1), "/ws/overlay": (2, 1) if BIG else (1, 1), "/ws/here": (400, 40)}
PLAY = (300, 60)                                # the Play page's sockets
ASKING = (32, 16)                                # questions being answered at once
LONGEST, ENDLESS = 60.0, 180.0                  # seconds for one search; for an analysis that would run for ever
MOST_ASK, MOST_TOUR = 256 * 1024, 1024 * 1024
MOST_KEPT = 200 * 1024 * 1024                   # everybody's tournaments together
TOURS = {"circuit", "current", "past", "live"}


class Booth:
    """The commentary booth for one visitor: Sam and Riley, from engine/booth.py. The AI commentator uses the owner's keys, so they take its place, and no word is made of it."""

    def __init__(self):
        self.n, self.lines, self.game, self.state, self.used = 0, [], None, {}, time.time()

    def event(self, e: dict) -> dict:
        from engine import booth
        gid, kind = str(e.get("gid", ""))[:80], e.get("kind")
        if self.state.get("gid") != gid or kind == "start":
            self.state = {"gid": gid}
        g = self.game if self.game and self.game.get("gid") == gid else {"gid": gid}
        ply, was = int(e.get("ply") or 0), int(g.get("ply") or 0)
        late = kind == "move" and not e.get("rewind") and ply < was       # (it came after a later move: only what still matters is said)
        try:
            lines = booth.ask(e) if kind == "ask" else booth.comment(e, self.state)
        except Exception as ex:                                           # (never let a slip of the commentary stop a game)
            print(f"[booth] visitor: {type(ex).__name__}: {ex}", flush=True)
            lines = []
        if late:
            lines = [ln for ln in lines if ln.get("pri", 0) >= 2 or (ln.get("pri", 0) >= 1 and was - ply <= 1)]
        else:
            g.update({k: e[k] for k in ("fen", "white", "black", "label", "clocks", "event") if e.get(k) is not None})
            if e.get("uci"):
                g["last"] = e["uci"]
            g["ply"] = ply or was
        g["over"] = {"result": e.get("result"), "reason": e.get("reason")} if kind == "end" else None if kind == "start" else g.get("over")
        g["at"] = time.time()
        self.game, out = g, []
        for ln in lines:
            self.n += 1
            out.append({"n": self.n, "gid": gid, "ply": ply if kind == "move" else g.get("ply", 0), "t": round(time.time(), 2), **ln})
        self.lines = (self.lines + out)[-200:]
        return {"lines": out, "n": self.n, "ai": None}

    def feed(self, since: int) -> dict:
        return {"game": self.game, "lines": [x for x in self.lines if x["n"] > since], "n": self.n, "now": time.time()}


class Count:
    """How many things are going on, for everybody and for each address."""

    def __init__(self):
        self.now: dict = {}

    @contextlib.contextmanager
    def one(self, what: str, who: str, most: tuple):
        keys = [((what, None), most[0]), ((what, who), most[1])]
        if any(self.now.get(k, 0) >= m for k, m in keys):
            yield False
            return
        for k, _ in keys:
            self.now[k] = self.now.get(k, 0) + 1
        try:
            yield True
        finally:
            for k, _ in keys:
                self.now[k] -= 1
                if not self.now[k]:
                    del self.now[k]


class Visitors:
    def __init__(self, folder: str, root: str):
        """`folder`: where visitors' tournaments are kept. `root`: Tabula's folder, whose name no answer may give away."""
        self.folder, self.count = folder, Count()
        self.booths: dict = {}
        self.live: dict = {}
        self.desk: tuple = ("", 0.0)               # who the one three-check analysis belongs to, and since when
        self.root = [json.dumps(r)[1:-1].encode() for r in (root + os.sep, root)]

    # ------------------------------------------------ who
    @staticmethod
    def name(cookies) -> Optional[str]:
        v = cookies.get(COOKIE, "")
        return hashlib.sha256(v.encode()).hexdigest()[:32] if re.fullmatch(r"[0-9a-f]{32}", v) else None

    @staticmethod
    def new_name() -> str:
        return secrets.token_hex(16)

    # ------------------------------------------------ tournaments of their own
    def _tour(self, me: str, what: str) -> str:
        return os.path.join(self.folder, me, what + ".json")

    def tour_get(self, me: Optional[str], what: str) -> dict:
        if me is None:
            return {}
        if what == "live":
            return self.live.get(me) or {}
        with contextlib.suppress(OSError, ValueError):
            with open(self._tour(me, what), encoding="utf-8") as f:
                return json.load(f)
        return {}

    def tour_put(self, me: str, what: str, data) -> None:
        if what == "live":                         # (often, so it stays in memory)
            self.live.pop(me, None)
            self.live[me] = data
            while len(self.live) > 200:
                self.live.pop(next(iter(self.live)))
            return
        p = self._tour(me, what)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p + ".tmp", "w", encoding="utf-8") as f:
            json.dump(data, f)
        os.replace(p + ".tmp", p)
        self._prune()

    def _prune(self) -> None:
        """The visitors who have been away longest make room."""
        all_, total = [], 0
        for d in os.scandir(self.folder):
            if d.is_dir() and re.fullmatch(r"[0-9a-f]{32}", d.name):
                st = [f.stat() for f in os.scandir(d.path)]
                size = sum(s.st_size for s in st)
                all_.append((max([s.st_mtime for s in st] or [0]), size, d.path))
                total += size
        for at, size, path in sorted(all_)[:-1]:
            if total <= MOST_KEPT and time.time() - at < AGE:
                break
            for f in os.scandir(path):
                os.remove(f.path)
            os.rmdir(path)
            total -= size

    def booth(self, me: str) -> Booth:
        b = self.booths.pop(me, None) or Booth()
        b.used, self.booths[me] = time.time(), b
        while len(self.booths) > 200:
            self.booths.pop(next(iter(self.booths)))
        return b

    # ------------------------------------------------ questions
    @staticmethod
    def no(text: str = YOURS, status: int = 403) -> tuple:
        return status, {"error": text, "ok": False, "busy": False, "running": False}

    async def answer(self, method: str, path: str, query, body: Optional[dict], me: Optional[str], who: str, tabula) -> Optional[tuple]:
        """(status, answer) for a request a visitor's page makes, or None when Tabula itself is to answer it, with `body`.
        `tabula(method, path, body)` asks Tabula and gives (status, answer)."""
        b = body or {}
        for k in ("url", "ai"):
            b.pop(k, None)
        if path.startswith("/api/tour/store/"):
            what = path.rsplit("/", 1)[1]
            if what not in TOURS:
                return 404, {"error": "unknown"}
            if method == "GET":
                return 200, self.tour_get(me, what)
            if method == "PUT" and me is not None:
                await asyncio.to_thread(self.tour_put, me, what, b)
                return 200, {"ok": True}
            return self.no("Reload the page first.", 409)
        if path == "/api/booth/event" and method == "POST":
            return 200, await asyncio.to_thread(self.booth(me or who).event, b)
        if path == "/api/booth" and method == "GET":
            since = query.get("since", "0")
            return 200, self.booth(me or who).feed(int(since) if since.isdecimal() and len(since) < 12 else 0)
        if path == "/api/import/games" and method == "GET":
            return 200, {"games": []}
        if path == "/api/app" and method == "GET":
            return 200, {"name": "Tabula", "app": False, "pages": 1, "windows": False, "options": {}, "shortcuts": [], "browsers": [], "auto": ""}
        if path == "/api/power":                   # (seen, never changed; "engines off" is the visitor's own)
            s, plan = await tabula("GET", path, None)
            if s == 200:
                plan["halt"] = bool(b.get("halt")) if method == "POST" else False
            return s, plan
        if path == "/api/deep" and method == "POST":
            _, plan = await tabula("GET", "/api/power", None)
            return 200, {"on": False, "threads": plan.get("threads", 1), "hash_mb": plan.get("hash_mb", 64), "cores": plan.get("logical", 1), "ram_mb": 0, "level": plan.get("level", 100)}
        if path == "/api/champion/status" and method == "GET":
            return 200, {"ok": False, "url": "", "models": [], "model": None, "error": YOURS, "lastError": "", "pulls": {}, "recommend": [], "pool": {"providers": {}, "order": []}}
        if path == "/api/voice/status" and method == "GET":
            s, st = await tabula("GET", path, None)
            c = st.get("cloud") or {}
            c.update(groq=0, gemini=0, resting={"groq": [], "gemini": []}, installing=False, installError="")
            c["voices"] = {**(c.get("voices") or {}), "groq": [], "gemini": []}
            return s, {"ok": False, "url": "", "voices": [], "error": "Voicebox is for the owner of this Tabula", "cloud": c}
        if path == "/api/voice/say" and method == "POST":
            if not isinstance(b.get("text"), str):
                return 400, {"error": "nothing to say"}
            said = b.get("voices") if isinstance(b.get("voices"), list) else [b.get("voice")]
            b["voices"] = [v for v in said if isinstance(v, str) and v.startswith("edge:")][:3]
            if not b["voices"]:
                return 502, {"error": "this voice is for the owner of this Tabula"}
            b["voice"], b["text"] = b["voices"][0], b["text"][:400]
            return None
        if path in ("/api/3check/think", "/api/3check/think/stop"):
            return await self.three_check(method, path, b, me or who, tabula)
        if (method == "GET" and path in READ) or (method == "POST" and path in ASK):
            return None
        return self.no()

    async def three_check(self, method: str, path: str, b: dict, me: str, tabula) -> tuple:
        """There is one three-check analysis in Tabula: whoever has it running keeps it."""
        mine = self.desk[0] == me
        if method == "POST" and path.endswith("/think"):
            _, st = await tabula("GET", "/api/3check/think", None)
            if st.get("running") and not mine:
                return self.no("Someone else is using the three-check analysis right now. Try again in a minute.", 409)
            self.desk = (me, time.time())
            with contextlib.suppress(TypeError, ValueError):
                b["seconds"] = min(60.0, float(b.get("seconds") or 60))
                b["multipv"] = min(10, int(b.get("multipv") or 3))
            return await tabula("POST", path, b)
        return await tabula(method, path, b if method == "POST" else None) if mine else (200, {"running": False})

    def clean(self, data: bytes) -> bytes:
        """An answer without the name of the folder Tabula is in (it has the owner's name in it)."""
        for r in self.root:
            data = data.replace(r, b"")
        return data

    # ------------------------------------------------ sockets
    @staticmethod
    def order(path: str, text: str) -> Optional[str]:
        """A message to an engine, without what belongs to the owner. None: not passed on."""
        try:
            m = json.loads(text)
        except ValueError:
            return None
        if not isinstance(m, dict):
            return None
        for k in ("deep", "nemesis", "shadowAdj", "url", "ai"):
            m.pop(k, None)
        if m.get("style") in ("nemesis", "shadow"):
            m["style"] = None
        if path == "/ws/overlay":
            m["power"] = "light"
        elif path == "/ws/compare":
            m["power"] = "normal"
        with contextlib.suppress(TypeError, ValueError):
            if m.get("multipv") is not None:
                m["multipv"] = max(1, min(40, int(m["multipv"])))
        return json.dumps(m)


class Watchdog:
    """Ends a visitor's search that has had its time, and has it answer with what it found."""

    def __init__(self, send):
        self.send, self.task, self.id = send, None, None

    def asked(self, text: str) -> None:
        m = json.loads(text)
        if m.get("cmd") == "go":
            self.rest()
            self.id, self.task = m.get("id"), asyncio.create_task(self._end(ENDLESS if m.get("mode") == "infinite" else LONGEST))
        elif m.get("cmd") in ("stop", "newgame"):
            self.rest()

    def told(self, text: str) -> None:
        if self.task is not None and '"bestmove"' in text[:4000]:
            with contextlib.suppress(ValueError, AttributeError):
                m = json.loads(text)
                if m.get("type") == "bestmove" and m.get("id") == self.id:
                    self.rest()

    async def _end(self, secs: float) -> None:
        await asyncio.sleep(secs)
        with contextlib.suppress(Exception):
            await self.send('{"cmd": "stop", "now": true}')

    def rest(self) -> None:
        if self.task is not None:
            self.task.cancel()
            self.task = None
