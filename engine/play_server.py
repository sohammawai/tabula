"""The server of the Play page (static/online/): every variant, against bots, on one screen or with a friend anywhere.

Three ways to run it, from the same code:

  attach(app, ...)    inside Tabula (server.py), for you: games, the installed engines (Stockfish, Fairy-Stockfish) as
                      bots and for analysis, and the switch that opens your rooms to a friend over the internet
  guest_app()         what that friend reaches: the page and your friend rooms, by their code, and nothing else of Tabula
  site_app()          the Play page as a site of its own (play_site.py), for a free host such as Render: anyone with the
                      address can open a room and send its link, and may sign in to keep their games (engine/accounts.py)

In all three people meet in the public lobby, and the owner sees and manages who is online (engine/hall.py).

Bots and analysis need no engine here: static/online/vengine.js, in the player's own browser, knows every variant. Where
Stockfish or Fairy-Stockfish is installed and knows the rules, the page inside Tabula uses them instead (far stronger).
"""
from __future__ import annotations

import asyncio
import atexit
import contextlib
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from typing import Callable, Optional

import chess
import chess.engine
from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from pydantic import BaseModel

from engine import online as ONL
from engine import variants_rt as VRT
from engine.hall import Hall, address, visitor

HERE = os.path.dirname(os.path.abspath(__file__))
STATIC = os.path.join(os.path.dirname(HERE), "static")
ONLINE = os.path.join(STATIC, "online")
TOOLS = os.path.join(os.path.dirname(HERE), "tools", "cloudflared")
GUEST_PORT = int(os.environ.get("TABULA_PUBLIC_PORT", "8765"))

# the only files the page has (nothing else can be asked for by name)
FILES = {n: os.path.join(ONLINE, n) for n in ("online.css", "cards.css", "online.js", "board.js", "vengine.js", "guide.js", "review.js", "solo.js", "account.js", "hall.js", "spells.js", "arts.js", "cardplay.js", "cardgame.js", "decks.js", "cardreview.js", "drawbacks.js", "drawbacks.css", "agents.js", "agents.css", "icon.svg", "app.webmanifest")}
FILES["piecelook.js"] = os.path.join(STATIC, "piecelook.js")
FILES["pieces.js"] = os.path.join(STATIC, "pieces.js")
FILES["beams.js"] = os.path.join(STATIC, "beams.js")
FILES["cardset.js"] = os.path.join(STATIC, "cardset.js")
# the board in 3D: fetched only by those who switch it on
FILES.update({"board3d.js": os.path.join(STATIC, "board3d.js"), "men3d.js": os.path.join(STATIC, "men3d.js"), "men3d.bin": os.path.join(STATIC, "men3d.bin"), "three.module.min.js": os.path.join(STATIC, "vendor", "three.module.min.js")})
TYPES = {".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json"}


def _stamp() -> str:
    """Changes whenever one of the page's files does: put on their addresses, so a browser may keep them for good."""
    return format(int(max((os.path.getmtime(p) for p in FILES.values() if os.path.isfile(p)), default=0)), "x")


def _page():
    with open(os.path.join(ONLINE, "online.html"), encoding="utf-8") as f:
        html = f.read().replace("{v}", _stamp())
    from fastapi.responses import HTMLResponse
    return HTMLResponse(html, headers={"Cache-Control": "no-cache"})


def _file(name: str, versioned: bool):
    p = FILES.get(name)
    if not p or not os.path.isfile(p):
        return JSONResponse({"error": "not found"}, status_code=404)
    return FileResponse(p, media_type=TYPES.get(os.path.splitext(name)[1]), headers={"Cache-Control": "public, max-age=31536000, immutable" if versioned else "no-cache"})


# ================================================================ engines installed on this computer
STD = ("standard", "chess960", "nocastle", "blindfold")


class Engine:
    """One engine program, started when first needed, closed after ten quiet minutes. One search at a time: a new
    analysis stops the one before it."""

    def __init__(self, path: Callable[[], Optional[str]], threads: Callable[[], int]):
        self.path, self.threads = path, threads
        self.eng = None
        self.lock = asyncio.Lock()
        self.running = None              # the analysis under way (to stop it)
        self.used = 0.0
        self.name = None
        self.bad = 0                     # failures in a row: after three it is left alone

    def ok(self) -> bool:
        try:
            return self.bad < 3 and bool(self.path())
        except Exception:
            return False

    async def _get(self):
        if self.eng is None:
            _, self.eng = await asyncio.wait_for(chess.engine.popen_uci(self.path()), 12)
            self.name = " ".join(self.eng.id.get("name", "Stockfish").split()[:2])
            opts = {"Threads": max(1, int(self.threads())), "Hash": 256}
            await self.eng.configure({k: v for k, v in opts.items() if k in self.eng.options})
        self.used = time.monotonic()
        return self.eng

    async def _fail(self, e):
        self.bad += 1
        print(f"[play] {self.name or 'engine'}: {type(e).__name__}: {e}")
        eng, self.eng = self.eng, None
        if eng is not None:
            with contextlib.suppress(Exception):
                await asyncio.wait_for(eng.quit(), 2)

    def stop(self):
        r = self.running
        if r is not None:
            r.stop()

    async def play(self, board: chess.Board, level: int, most: Optional[float]) -> Optional[str]:
        """A move at strength 1..8 (Skill Level, depth and time together, so that the low levels blunder like people do)."""
        skill, secs, depth = {1: (-9, .05, 4), 2: (-5, .08, 5), 3: (-1, .12, 6), 4: (3, .2, 8), 5: (7, .3, 10), 6: (11, .5, 14), 7: (16, .9, 20), 8: (20, 2.2, None)}[level]
        self.stop()
        async with self.lock:
            try:
                eng = await self._get()
                sk = eng.options.get("Skill Level")
                if sk is not None:
                    await eng.configure({"Skill Level": max(sk.min if sk.min is not None else 0, skill)})
                r = await asyncio.wait_for(eng.play(board, chess.engine.Limit(time=min(secs, most or secs), depth=depth)), 20)
                self.bad = 0
                return r.move.uci() if r.move and r.move in board.legal_moves else None
            except Exception as e:
                await self._fail(e)
                return None

    async def analyse(self, board: chess.Board, secs: float, lines: int, send, wanted) -> bool:
        """Deepen for `secs`, sending each step: await send({depth, nodes, nps, lines: [{score, mate, moves}]}), the last one with
        "done". Stops when `wanted()` turns false or another search begins; when that one was somebody else's (two tabs, one engine)
        and nothing had been seen yet, it begins again after it. False when the engine failed."""
        self.stop()
        for _ in range(60):
            async with self.lock:
                if not wanted():
                    return True
                out = None
                try:
                    eng = await self._get()
                    sk = eng.options.get("Skill Level")
                    if sk is not None:
                        await eng.configure({"Skill Level": 20})
                    last = 0.0
                    with await eng.analysis(board, chess.engine.Limit(time=secs), multipv=lines) as an:
                        self.running = an
                        async for info in an:
                            if not wanted():
                                an.stop()
                            if "pv" not in info and "score" not in info:
                                continue
                            now = time.monotonic()
                            out = _report(an.multipv, board, info)
                            if out and now - last > 0.12:
                                last = now
                                await send({**out, "done": False})
                        out = _report(an.multipv, board, an.info) or out
                    self.bad = 0
                except chess.engine.AnalysisComplete:
                    pass
                except Exception as e:
                    await self._fail(e)
                    return False
                finally:
                    self.running = None
                    self.used = time.monotonic()
                if not wanted():
                    return True
                if out:
                    await send({**out, "done": True})
                    return True
            await asyncio.sleep(0.03)
        return False

    async def rest(self):
        if self.eng is not None and not self.lock.locked() and time.monotonic() - self.used > 600:
            eng, self.eng = self.eng, None
            with contextlib.suppress(Exception):
                await asyncio.wait_for(eng.quit(), 3)


def _report(multipv, board, info):
    lines = []
    for r in multipv:
        sc, pv = r.get("score"), r.get("pv")
        if sc is None or not pv:
            continue
        s = sc.pov(board.turn)
        lines.append({"score": s.score(mate_score=30000), "mate": s.mate(), "moves": [m.uci() for m in pv[:14]]})
    if not lines:
        return None
    return {"depth": multipv[0].get("depth", 0), "nodes": info.get("nodes", 0), "nps": info.get("nps", 0), "lines": lines}


class Engines:
    def __init__(self, stockfish=None, fairy=None, threads=lambda: 2):
        none = lambda: None
        self.sf, self.fairy = Engine(stockfish or none, threads), Engine(fairy or none, threads)

    def of(self, vid: str) -> Optional[Engine]:
        """The installed engine that knows this variant's rules, or None (the browser's own engine then plays it)."""
        if vid in STD:
            return self.sf if self.sf.ok() else self.fairy if self.fairy.ok() else None
        return self.fairy if VRT.V.get(vid, {}).get("uci") and self.fairy.ok() else None

    def have(self) -> dict:
        return {vid: ("Stockfish" if self.of(vid) is self.sf else "Fairy-Stockfish") for vid in VRT.ORDER if self.of(vid) is not None}

    async def close(self):
        for e in (self.sf, self.fairy):
            if e.eng is not None:
                with contextlib.suppress(Exception):
                    await asyncio.wait_for(e.eng.quit(), 2)
                e.eng = None


ENGINES = Engines()
SITTING = set()
HALL: Optional[Hall] = None       # who is online, and the public lobby
BOARD = False                     # the Tabula board stands beside the Play page (site_app)
KEEP = None                       # saves finished games for signed-in players (engine/accounts.py: on the public site, and inside Tabula)


# ================================================================ rooms over a websocket (the same for all three)
async def _tell(ws, room, seat):
    try:
        await ws.send_json(room.snapshot(seat))
    except Exception:
        room.conns.pop(ws, None)


async def _tell_all(room):
    if KEEP is not None:
        KEEP.look(room)
    for ws, c in list(room.conns.items()):
        await _tell(ws, room, c["seat"])


async def _sit(room, ws, token, hello):
    """Who the player is, looked up beside the game: a slow database never holds up a move."""
    changed = await KEEP.sit(room, ws, token, hello)
    c = room.conns.get(ws)
    gone = None
    if HALL is not None and c and not c.get("owner"):
        gone = HALL.barred([c["account"]], True) if c.get("account") else HALL.barred([c["visitor"], c["address"]])
    if gone:
        await HALL.expel(room, ws, gone)
    elif changed or (c and c.get("owner")):                 # (everybody sees that the host is at the table)
        await _tell_all(room)


async def _rated(room, elo):
    """A game has changed ratings (engine/accounts.py): the table and the lobby hear of it."""
    if HALL is not None:
        HALL.rated({s["user"]["mark"]: s["user"]["elo"] for s in room.seats.values() if s.get("user") and s["user"]["id"] in elo})
    await _tell_all(room)


async def _close_room(code: str, text: str) -> bool:
    r = ONL.ROOMS.pop(code.upper(), None)
    for ws in list(r.conns) if r else []:
        with contextlib.suppress(Exception):
            await ws.send_json({"type": "gone", "text": text})
            await ws.close()
    return r is not None


def _barred(conn, where: str, me):
    """The entry that keeps this visitor out, or None. (An address counts only for somebody who isn't signed in.)"""
    if HALL is None or where == "host":
        return None
    signed = KEEP is not None and where != "guest" and bool(KEEP.acc.token(conn))
    return HALL.barred([visitor(me), address(conn, where)], signed)


async def _is_host(ws, room) -> bool:
    """Asked again each time: the owner may have signed out in another window."""
    c = room.conns.get(ws) or {}
    if c.get("host"):
        return True
    if KEEP is None or not c.get("owner"):
        return False
    try:
        u = await asyncio.to_thread(KEEP.acc.who, KEEP.acc.token(ws))
    except Exception as e:
        print(f"[play] accounts: {type(e).__name__}: {e}", flush=True)
        raise ValueError("Your account can't be reached right now.") from None
    if not (u and u["owner"]) and ws in room.conns:
        room.conns[ws]["owner"] = False
    return bool(u and u["owner"])


def _reseat(room):
    """After a rematch the colours have swapped: every connection's seat follows its token."""
    for c in room.conns.values():
        if c.get("token"):
            c["seat"] = room.seat_of(c["token"])


async def _room_socket(ws: WebSocket, code: str, where: str):
    await ws.accept()
    only_friends = where == "guest"
    room = ONL.ROOMS.get(str(code).upper())
    if room is None or (only_friends and room.mode != "friend"):
        await ws.send_json({"type": "gone", "text": "This room doesn't exist, or it has been closed."})
        await ws.close()
        return
    hits, t0 = 0, time.time()
    try:
        while True:
            raw = await ws.receive_text()
            if len(raw) > 2048:
                continue
            hits += 1
            if time.time() - t0 > 5:
                t0, hits = time.time(), 0
            if hits > 60:                       # (a flood: ignored)
                continue
            try:
                m = json.loads(raw)
                kind = m.get("type")
            except (ValueError, AttributeError):
                continue
            if kind == "ping":
                await ws.send_json({"type": "pong", "t": m.get("t")})
                continue
            if kind == "hello":
                gone = _barred(ws, where, m.get("me"))
                if gone:
                    await ws.send_json({"type": "gone", "text": Hall.sorry(gone)})
                    await ws.close()
                    return
                seat, token = room.join(m.get("token"), m.get("name"))
                room.conns[ws] = {"seat": seat, "token": token, "visitor": visitor(m.get("me")), "address": address(ws, where), "host": where == "host"}
                await ws.send_json({"type": "seat", "seat": seat, "token": token})
                await _tell_all(room)
                _wake_bot(room)
                if KEEP is not None and token:
                    who = asyncio.create_task(_sit(room, ws, token, m))
                    SITTING.add(who)
                    who.add_done_callback(SITTING.discard)
                continue
            if ws not in room.conns:
                continue
            seat = room.conns[ws]["seat"]
            try:
                if kind == "move":
                    room.move(seat, str(m.get("uci", ""))[:12], m.get("spent"))
                elif kind == "aim":                              # Spell Chess: the squares a card can go to, for this player only
                    r = room.card(seat, m.get("i"), m.get("id"), first=m.get("first"), aim=True)
                    if r is not None:
                        await ws.send_json({"type": "aim", **r})
                        continue
                elif kind == "cast":
                    room.card(seat, m.get("i"), m.get("id"), m.get("sel"))
                elif kind == "deck":                             # the six cards a player has chosen (or the first curse, the drawback, the spy), or None to choose again
                    room.choose(seat, m.get("cards"), m.get("bot"))
                elif kind == "accuse":                           # Double Agent: "this piece of mine is your spy"
                    room.accuse(seat, m.get("sq"))
                elif kind == "handicap":                         # Drawback Chess: the weights for the next game
                    room.handicap(seat, m.get("mine"), m.get("theirs"))
                elif kind == "pick":                             # Draft Chess: one card from the table
                    room.pick(seat, m.get("card"), bool(m.get("bot")))
                elif kind == "call":                             # Hidden Hand: "that was a Bluff!"
                    room.call(seat)
                elif kind == "offer":                            # Sacrifice Chess: a piece for a card
                    room.sacrifice(seat, m.get("sq"), m.get("card"))
                elif kind == "story":                            # a finished game with all its cards, for this player's analysis
                    await ws.send_json(room.story())
                    continue
                elif kind == "bot":                              # this browser's engine has chosen the bot's move or card
                    if not room.bot(seat, m):
                        continue
                elif kind == "hint":                             # against a bot: this game can no longer raise the rating
                    if room.mode != "bot" or room.result or seat not in ("w", "b"):
                        continue
                    room.help = room.games
                    continue
                elif kind == "resign":
                    room.resign(seat)
                elif kind == "takeback" and m.get("host"):       # the host takes a move back without asking
                    if not await _is_host(ws, room):
                        raise ValueError("Only the host of this page can take a move back without asking.")
                    room.host_back(seat)
                elif kind in ("draw", "takeback"):
                    room.ask(seat, kind, bool(m.get("agree")))
                elif kind == "decline":
                    room.decline(seat)
                elif kind == "rematch":
                    if room.ask_rematch(seat):
                        _reseat(room)
                elif kind == "name" and seat in ("w", "b", "both"):
                    who = m.get("seat") if seat == "both" and m.get("seat") in ("w", "b") else (seat if seat != "both" else "w")
                    room.seats[who]["name"] = ONL.clean(m.get("name"), 20) or room.seats[who]["name"]
                elif kind == "chat" and seat != "spectator":
                    room.say(seat if seat in ("w", "b") else room.game.turn(), m.get("text", ""))
                else:
                    continue
            except ValueError as e:
                await ws.send_json({"type": "error", "text": str(e) or "That didn't work."})
                await _tell(ws, room, seat)
                continue
            await _tell_all(room)
            _wake_bot(room)
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        room.conns.pop(ws, None)
        await _tell_all(room)


def _wake_bot(room):
    if room.bot_turn() and not room.bot_here and not room.bot_busy:
        asyncio.create_task(_bot_play(room))


async def _bot_play(room):
    """The bot's move by an installed engine; when that fails, the player's browser takes over."""
    room.bot_busy = True
    try:
        t0, g = time.monotonic(), room.game
        eng, board = ENGINES.of(room.variant), g.fsf_board()
        most = max(0.03, room.left(g.turn()) / 1000.0 / 30.0) if room.clock and room.running else None
        n = len(g.moves)
        u = await eng.play(board.copy(), room.level, most) if eng is not None and board is not None else None
        if u is None:
            room.bot_here = True
            return
        await asyncio.sleep(max(0.0, min(0.45, most * 4 if most else 0.45) - (time.monotonic() - t0)))        # (an instant reply reads as a flicker)
        if room.game is g and len(g.moves) == n and room.bot_turn():
            room.move(g.turn(), u)
    except Exception as e:
        print(f"[play] bot: {type(e).__name__}: {e}")
        room.bot_here = True
    finally:
        room.bot_busy = False
        await _tell_all(room)


async def _tick():
    """Four times a second: a side that has run out of time loses, and both are told at once."""
    k = 0
    while True:
        await asyncio.sleep(0.25)
        k += 1
        for r in list(ONL.ROOMS.values()):
            try:
                if r.flag():
                    await _tell_all(r)
            except Exception as e:
                print(f"[play] clock: {e}")
        if k % 4 == 0 and HALL is not None:
            try:
                HALL.beat()
            except Exception as e:
                print(f"[play] lobby: {e}")
        if k % 240 == 0:
            ONL.prune()
            for e in (ENGINES.sf, ENGINES.fairy):
                await e.rest()
            # the way in from the internet closes by itself after half an hour without a game with a friend
            now = time.time()
            if any(r.mode == "friend" and (r.conns or now - r.active < 1800) for r in ONL.ROOMS.values()) or (HALL is not None and HALL.through_link()):
                _TUN["used"] = now
            elif _TUN["proc"] is not None and now - max(_TUN["used"], _TUN["since"]) > 1800:
                await asyncio.to_thread(_stop_tunnel)


# ================================================================ the page itself
class RoomIn(BaseModel):
    mode: str = "bot"
    variant: str = "standard"
    tc: list = [300, 3]
    color: str = "r"
    name: str = ""
    level: int = 3
    me: str = ""
    weights: list = []                 # Drawback Chess: how heavy a drawback you and the other side take


def _pages(app: FastAPI, where: str):
    """The page, its files, its rooms and the lobby. where: host (inside Tabula), guest (through the tunnel) or site."""
    @app.websocket("/play/hall")
    async def ws_hall(ws: WebSocket):
        await HALL.socket(ws, where)

    @app.websocket("/play/ws/{code}")
    async def ws_room(ws: WebSocket, code: str):
        await _room_socket(ws, code, where)

    @app.get("/play")
    def play_page():
        return _page()

    @app.get("/play/f/{name}")
    def play_file(name: str, request: Request):
        return _file(name, "v" in request.query_params)

    @app.get("/play/peek/{code}")
    def play_peek(code: str):
        """What a room is, before anyone sits down: for the invitation page and the list of games to go on with."""
        r = ONL.ROOMS.get(code.upper())
        if r is None or (where == "guest" and r.mode != "friend"):
            return JSONResponse({"error": "gone"}, status_code=404)
        host = next(s["name"] for s in r.seats.values() if s["token"] == r.host_token)
        return {"variant": r.variant, "mode": r.mode, "host": host, "tc": r.tc, "free": not r.ready(), "over": bool(r.result), "ply": len(r.game.moves), "players": {c: s["name"] for c, s in r.seats.items()},
                **({"weights": [next(s["weight"] for s in r.seats.values() if (s["token"] == r.host_token) == h) for h in (True, False)]} if r.variant == "drawback" and r.mode != "local" else {})}

    @app.get("/play/info")
    def play_info(request: Request):
        return {"where": where, "variants": VRT.catalog(), "engines": ENGINES.have() if where == "host" else {}, "link": _link() if where == "host" else None, "account": _account(where, request),
                "claim": where == "site" and KEEP is not None and bool(KEEP.acc.owners), "board": where == "site" and BOARD, "fish": _fish() if where == "site" and BOARD else None}


def _fish():
    """Where the web site keeps Stockfish for the visitor's own browser (engine/site.py): the analysis of ordinary chess uses it."""
    from engine import site as SITE
    return {k: f"/stockfish/{n}?v={SITE.FISH_VERSION}" for k, n in zip(("js", "wasm"), SITE.FISH_FILES)} if SITE.ready() else None


def _account(where: str, request: Request):
    """Signing in: False (none here), True (the site), or inside Tabula "here", and "setup" until Google knows it."""
    if KEEP is None or where == "guest":
        return False
    if where == "site":
        return True
    from engine import accounts as ACC
    return False if request.url.hostname not in ACC.LOCAL else "here" if KEEP.acc.ready else "setup"


def _rooms(app: FastAPI, where: str):
    @app.post("/play/room")
    async def play_room(q: RoomIn, request: Request):
        owner = None
        gone = _barred(request, where, q.me)
        if gone:
            return JSONResponse({"error": Hall.sorry(gone)}, status_code=403)
        if where == "site":
            fwd = request.headers.get("x-forwarded-for", "")
            owner = (fwd.split(",")[0].strip() if fwd else (request.client.host if request.client else "")) or "?"
        try:
            r = ONL.create(q.mode, q.variant, q.tc, q.color, q.name, q.level, owner=owner, most_of_one=12 if owner else 0, weights=q.weights)
        except (ValueError, TypeError, IndexError) as e:
            return JSONResponse({"error": str(e) or "That game could not be started."}, status_code=400)
        if q.mode == "bot":
            r.bot_here = where != "host" or r.game.kind in ("spell", *ONL.SECRETS) or ENGINES.of(q.variant) is None              # (only the page's own bot knows the cards, the drawbacks and the spies)
        if where == "host" and q.mode == "friend":
            await _open_guest()
        return {"code": r.code, "token": r.host_token}


def _ticking(app: FastAPI):
    async def begin():
        app.state.play_tick = asyncio.create_task(_tick())
    app.router.on_startup.append(begin) if hasattr(app.router, "on_startup") else app.add_event_handler("startup", begin)


# ---------------------------------------------------------------- inside Tabula
def attach(app: FastAPI, stockfish=None, fairy=None, threads=lambda: 2, accounts=None):
    """`accounts`: engine.accounts.HomeAccounts, or None for the ones kept in data/play."""
    global ENGINES, KEEP, HALL
    from engine import accounts as ACC
    ENGINES = Engines(stockfish, fairy, threads)
    KEEP = ACC.Keeper(accounts or ACC.HomeAccounts())
    KEEP.told, KEEP.acc.engine = _rated, lambda variant: ENGINES.of(variant) is not None
    HALL = Hall(KEEP.acc, _tell_all, _close_room)
    ACC.attach(app, KEEP.acc)
    _pages(app, "host")
    _rooms(app, "host")

    @app.websocket("/play/think")
    async def ws_think(ws: WebSocket):
        await _think_socket(ws)

    @app.get("/play/rooms")
    def play_rooms():
        ONL.prune()
        return {"link": _link(), "rooms": [{"code": r.code, "mode": r.mode, "variant": r.variant, "players": {c: s["name"] for c, s in r.seats.items()}, "ply": len(r.game.moves),
                                            "over": bool(r.result), "token": r.host_token, "waiting": not r.ready()} for r in sorted(ONL.ROOMS.values(), key=lambda r: -r.active)]}

    @app.post("/play/rooms/{code}/close")
    async def close_room(code: str):
        return {"ok": await _close_room(code, "This room has been closed.")}

    @app.post("/play/link/{what}")
    async def play_link(what: str):
        if what == "start":
            if not await _open_guest():
                return JSONResponse({**_link(), "error": _GUEST["error"] or "The play server could not start."}, status_code=500)
            await asyncio.to_thread(_start_tunnel)
        elif what == "stop":
            await asyncio.to_thread(_stop_tunnel)
        elif what == "install":
            _install()
        elif what != "status":
            return JSONResponse({"error": "not found"}, status_code=404)
        return _link()

    _ticking(app)
    app.router.on_shutdown.append(KEEP.close) if hasattr(app.router, "on_shutdown") else app.add_event_handler("shutdown", KEEP.close)


async def _think_socket(ws: WebSocket):
    """Analysis by the engines installed here, step by step: {id, v, fen, moves, ms, lines} in, reports out. A new
    question stops the one before."""
    await ws.accept()
    cur = {"id": None}
    task = None

    async def answer(q):
        me = q.get("id")
        try:
            vid = str(q.get("v"))
            eng = ENGINES.of(vid)
            g = VRT.Game(vid, q.get("fen") or None)
            for u in (q.get("moves") or [])[:800]:
                g.push(str(u))
            board = g.fsf_board()
            if eng is None or board is None:
                await ws.send_json({"id": me, "none": True, "done": True})
                return
            if g.over:
                await ws.send_json({"id": me, "over": g.over, "lines": [], "depth": 0, "nodes": 0, "done": True})
                return

            async def send(x):
                if cur["id"] == me:
                    await ws.send_json({"id": me, "engine": eng.name, **x})
            fine = await eng.analyse(board, max(0.03, min(120.0, float(q.get("ms", 1000)) / 1000.0)), max(1, min(5, int(q.get("lines", 1)))), send, lambda: cur["id"] == me)
            if not fine and cur["id"] == me:
                await ws.send_json({"id": me, "none": True, "done": True})
        except (WebSocketDisconnect, RuntimeError):
            pass
        except Exception as e:
            with contextlib.suppress(Exception):
                await ws.send_json({"id": me, "error": str(e)[:200], "done": True})
    try:
        while True:
            q = json.loads(await ws.receive_text())
            cur["id"] = q.get("id")
            for e in (ENGINES.sf, ENGINES.fairy):
                e.stop()
            if q.get("stop"):
                cur["id"] = None
                continue
            task = asyncio.create_task(answer(q))
    except (WebSocketDisconnect, RuntimeError, ValueError):
        pass
    finally:
        cur["id"] = None
        if task is not None:
            for e in (ENGINES.sf, ENGINES.fairy):
                e.stop()


# ---------------------------------------------------------------- what a friend reaches through the tunnel
def guest_app() -> FastAPI:
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    _squeeze(app)

    @app.get("/")
    def root():
        return RedirectResponse("/play")
    _pages(app, "guest")
    return app


# ---------------------------------------------------------------- the Play page as a site of its own
def site_app(accounts=None, board=False) -> FastAPI:
    """`accounts`: engine.accounts.Accounts for optional sign-in, or None for a site without it. `board`: the Tabula board
    at / as well (engine/site.py); without it / leads to the Play page."""
    global KEEP, HALL, BOARD
    from engine import accounts as ACC
    ONL.MAX_ROOMS = 400
    BOARD = board
    KEEP = ACC.Keeper(accounts) if accounts is not None else None
    if KEEP is not None:
        KEEP.told = _rated
    HALL = Hall(accounts, _tell_all, _close_room)

    @contextlib.asynccontextmanager
    async def life(_):
        tick = asyncio.create_task(_tick())
        yield
        tick.cancel()
        if KEEP is not None:
            await KEEP.close()
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=life)
    _squeeze(app)
    if accounts is not None:
        ACC.attach(app, accounts)

    if board:
        from engine import site as SITE
        SITE.attach(app)
    else:
        @app.api_route("/", methods=["GET", "HEAD"])
        def root():
            return RedirectResponse("/play")

    @app.api_route("/healthz", methods=["GET", "HEAD"])
    def health():
        return {"ok": True, "rooms": len(ONL.ROOMS)}
    _pages(app, "site")
    _rooms(app, "site")
    return app


def _squeeze(app):
    """Over the internet the page's files travel compressed (about a quarter of their size)."""
    from starlette.middleware.gzip import GZipMiddleware
    app.add_middleware(GZipMiddleware, minimum_size=800)


_GUEST = {"server": None, "task": None, "port": None, "error": None}


async def _open_guest() -> bool:
    """Start the friends' server beside Tabula's own, on this computer only (the tunnel is what reaches it)."""
    import uvicorn

    class Quiet(uvicorn.Server):
        def install_signal_handlers(self):          # (older uvicorn)
            pass

        @contextlib.contextmanager
        def capture_signals(self):                  # (newer uvicorn)
            yield

    if _GUEST["task"] is not None and not _GUEST["task"].done():
        return True
    for port in range(GUEST_PORT, GUEST_PORT + 6):
        srv = Quiet(uvicorn.Config(guest_app(), host="127.0.0.1", port=port, log_level="error", lifespan="off", ws_max_size=65536))

        async def run():
            try:
                await srv.serve()
            except SystemExit:                       # (uvicorn leaves this way when the port is taken)
                pass
        task = asyncio.create_task(run())
        for _ in range(60):
            await asyncio.sleep(0.05)
            if srv.started or task.done():
                break
        if srv.started:
            _GUEST.update(server=srv, task=task, port=port, error=None)
            return True
        _GUEST["error"] = f"Port {port} is in use."
    return False


# ---------------------------------------------------------------- the link: a Cloudflare quick tunnel to the friends' server
_TUN = {"proc": None, "url": None, "since": 0.0, "used": 0.0, "up": False, "error": None, "log": [], "install": None, "tries": 0}
_TUN_LOCK = threading.RLock()
TRIES, PATIENCE = 3, 25.0         # addresses to try, and the seconds each one gets to begin working


def _cloudflared() -> Optional[str]:
    names = ("cloudflared.exe", "cloudflared-windows-amd64.exe") if os.name == "nt" else ("cloudflared", "cloudflared-linux-amd64")
    for n in names:
        p = os.path.join(TOOLS, n)
        if os.path.isfile(p):
            return p
    return shutil.which("cloudflared")


def _link() -> dict:
    with _TUN_LOCK:                                          # (never between one address and the next)
        t = dict(_TUN)
    on = t["proc"] is not None and t["proc"].poll() is None
    # an address is shown only once it has answered (_watch): Cloudflare names it before it works, and sometimes it never does
    ready = on and t["url"] and t["up"]
    return {"url": t["url"] if ready else None, "starting": on and not ready, "again": t["tries"] > 1, "error": t["error"], "cloudflared": bool(_cloudflared()), "install": t["install"]}


def _start_tunnel():
    with _TUN_LOCK:
        if _TUN["proc"] is not None and _TUN["proc"].poll() is None:
            return
        _TUN["tries"] = 0
        _open_tunnel()


def _tunnel_command() -> Optional[list]:
    exe = _cloudflared()
    return [exe, "tunnel", "--no-autoupdate", "--url", f"http://127.0.0.1:{_GUEST['port'] or GUEST_PORT}"] if exe else None


def _open_tunnel():
    """One run of cloudflared, and so one new address (with _TUN_LOCK held)."""
    cmd = _tunnel_command()
    if not cmd:
        _TUN["error"] = "cloudflared isn't installed."
        return
    _TUN.update(proc=None, url=None, up=False, since=time.time(), error=None, log=[], tries=_TUN["tries"] + 1)
    try:
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                text=True, encoding="utf-8", errors="replace", bufsize=1, creationflags=0x08000000 if os.name == "nt" else 0)      # (no console window)
    except OSError as e:
        _TUN["error"] = f"cloudflared could not start: {e}"
        return
    _TUN["proc"] = proc

    def read():
        for line in proc.stdout:
            with _TUN_LOCK:
                if _TUN["proc"] is not proc:
                    continue
                _TUN["log"] = (_TUN["log"] + [line.strip()])[-40:]
                hit = re.search(r"https://[a-z0-9-]+\.trycloudflare\.com", line)
                if hit and not _TUN["url"] and "api.trycloudflare.com" not in hit.group(0):
                    _TUN.update(url=hit.group(0), error=None)
                    threading.Thread(target=_watch, args=(proc, hit.group(0)), daemon=True).start()
                elif not _TUN["url"] and " ERR " in line:
                    _TUN["error"] = line.split(" ERR ", 1)[1].strip()[:200]
        with _TUN_LOCK:
            if _TUN["proc"] is proc:
                _TUN["error"] = _TUN["error"] if not _TUN["url"] else "The connection to Cloudflare ended. Go online again for a new link."
                _TUN["error"] = _TUN["error"] or "cloudflared stopped before it gave an address."
    threading.Thread(target=read, daemon=True).start()


def _reach(host: str) -> bool:
    """Whether the address works for a friend: Cloudflare passes it on to this computer, and its name has been published.
    The name is asked for only then, and not through this computer's own DNS: that would remember "no such name" for a while."""
    import http.client
    import socket
    import ssl
    import urllib.request
    ctx = ssl.create_default_context()
    c = http.client.HTTPSConnection(host, timeout=8, context=ctx)
    try:
        c.sock = ctx.wrap_socket(socket.create_connection(("trycloudflare.com", 443), 8), server_hostname=host)
        c.request("GET", "/play/info")
        r = c.getresponse()
        if r.status != 200 or json.loads(r.read()).get("where") != "guest":
            return False
    except (OSError, ValueError, AttributeError, http.client.HTTPException):
        return False
    finally:
        c.close()
    try:
        q = urllib.request.Request(f"https://1.1.1.1/dns-query?name={host}&type=A", headers={"Accept": "application/dns-json"})
        with urllib.request.urlopen(q, timeout=8) as r:
            return bool(json.loads(r.read()).get("Answer"))
    except (OSError, ValueError):
        return True                                          # (no answer to that question here: the way in itself works)


def _watch(proc, url: str):
    """Wait for a new address to work. One that never does is given up for another, a few times."""
    end = time.monotonic() + PATIENCE
    while time.monotonic() < end:
        if _TUN["proc"] is not proc:
            return
        if _reach(url.split("//", 1)[1]):
            with _TUN_LOCK:
                if _TUN["proc"] is proc:
                    _TUN["up"] = True
            return
        time.sleep(1.5)
    with _TUN_LOCK:
        if _TUN["proc"] is not proc or proc.poll() is not None:
            return
        print(f"[play] {url} never answered (try {_TUN['tries']} of {TRIES})")
        _TUN["proc"] = None
        _end(proc)
        if _TUN["tries"] < TRIES:
            _open_tunnel()
        else:
            _TUN.update(url=None, up=False, error=f"Cloudflare gave {TRIES} addresses and none of them works. Its free links seem to be out of order right now, and nothing is wrong on this computer. Try again later.")


def _end(p):
    if p.poll() is None:
        with contextlib.suppress(Exception):
            p.terminate()
            p.wait(timeout=5)
        if p.poll() is None:
            with contextlib.suppress(Exception):
                p.kill()


def _stop_tunnel():
    with _TUN_LOCK:
        p, _TUN["proc"] = _TUN["proc"], None
        if p is not None:
            _end(p)
        _TUN.update(url=None, up=False, error=None, tries=0)


atexit.register(_stop_tunnel)


def _install():
    """Download cloudflared, Cloudflare's tunnel program, from its official releases on GitHub into tools/cloudflared.
    Only when the button that says what it downloads, and from where, is pressed."""
    if _cloudflared() or (_TUN["install"] or {}).get("running"):
        return
    base = "https://github.com/cloudflare/cloudflared/releases/latest/download/"
    if os.name == "nt":
        url, name = base + "cloudflared-windows-amd64.exe", "cloudflared.exe"
    elif sys.platform.startswith("linux"):
        url, name = base + "cloudflared-linux-amd64", "cloudflared"
    else:
        _TUN["install"] = {"running": False, "got": 0, "size": None, "error": "On this system, install it yourself: github.com/cloudflare/cloudflared"}
        return
    st = _TUN["install"] = {"running": True, "got": 0, "size": None, "error": None}

    def run():
        import urllib.request
        os.makedirs(TOOLS, exist_ok=True)
        part = os.path.join(TOOLS, name + ".part")
        try:
            with urllib.request.urlopen(url, timeout=60) as r, open(part, "wb") as f:
                st["size"] = int(r.headers.get("Content-Length") or 0) or None
                while True:
                    chunk = r.read(1 << 16)
                    if not chunk:
                        break
                    f.write(chunk)
                    st["got"] += len(chunk)
            if st["size"] and st["got"] != st["size"]:
                raise OSError("the download was cut short")
            os.replace(part, os.path.join(TOOLS, name))
            if os.name != "nt":
                os.chmod(os.path.join(TOOLS, name), 0o755)
            st["running"] = False
        except Exception as e:
            st.update(running=False, error=str(e)[:200])
            with contextlib.suppress(OSError):
                os.remove(part)
    threading.Thread(target=run, daemon=True).start()
