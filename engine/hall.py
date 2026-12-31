"""The people on the Play page: who is online, the public lobby, and what the owner of the site may do.

Every open page keeps one connection here (/play/hall). A player posts a request in the lobby, somebody accepts it, and the
two are seated in an ordinary room (engine/online.py). Players see the requests and how many people are online. Only the
owner sees who they are, may invite any of them to a game, watch or end a game, and remove somebody for a while or for good.

  the owner   on the site: whoever has proved with Google to have an address in OWNER_EMAIL (engine/accounts.py).
              Inside Tabula: the person at this computer. A friend who comes through the link is never the owner
  a person    a Google account, or for a guest a random number kept in the browser. It identifies them, so nobody
              else is told it: the others see an id made here
  removed     by account, by browser, and guests for at most a day also by their address on the internet, which other
              people may share. Only fingerprints (SHA-256) of these are kept

What a page is shown is always the whole state, sent again when it has changed: a lost connection has nothing to catch up on.
"""
from __future__ import annotations

import asyncio
import contextlib
import hashlib
import ipaddress
import json
import os
import secrets
import time
from typing import Dict, Optional

from fastapi import WebSocket, WebSocketDisconnect

from engine import drawbacks as DB
from engine import online as ONL

CLOCKS = ("1+0", "3+2", "5+3", "10+5", "15+10", "30+0", "none")          # (online.js: TCS)
PLACES = ("lobby", "analysis", "solo", "saved", "people", "game")
GRACE = 12.0                       # a page that is loaded again finds its request still there (seconds)
ANSWER = 60.0                      # an invitation waits this long
DAY = 86400
MOST_TABS, MOST_HERE = 600, 25     # connections in all, and from one address
FOR_EVER = 0


def mark(kind: str, text: str) -> str:
    """A fingerprint that can be compared, and says nothing by itself."""
    return f"{kind}:{hashlib.sha256(text.encode()).hexdigest()[:32]}"


def visitor(me) -> str:
    """A guest's browser, from the number it keeps; "" without one."""
    me = str(me or "")
    return mark("v", me) if 16 <= len(me) <= 64 else ""


def address(conn, where: str) -> str:
    """Where a visitor comes from, as a fingerprint ("" on your own computer)."""
    if where == "host":
        return ""
    h = conn.headers
    # (Cloudflare is in front of the link and of Render, and writes this header itself; elsewhere a visitor could)
    ip = h.get("cf-connecting-ip", "") if where == "guest" or os.environ.get("RENDER") else ""
    ip = (ip or h.get("x-forwarded-for", "").split(",")[0] or (conn.client.host if conn.client else "")).strip()
    with contextlib.suppress(ValueError):
        a = ipaddress.ip_address(ip)
        if a.version == 6:                                       # (a home has a whole /64 of these)
            ip = str(ipaddress.ip_network((a, 64), strict=False))
    return mark("a", ip) if ip else ""


class Person:
    def __init__(self, key: str):
        self.key, self.id = key, secrets.token_hex(6)
        self.name, self.photo, self.google = "Guest", "", ""     # (google: the name of the account, for the owner)
        self.signed = self.owner = False
        self.elo, self.rated = None, True                        # (the rating, and whether they want it to be seen)
        self.invites = True
        self.marks = set()
        self.tabs: Dict[WebSocket, dict] = {}
        self.since, self.left = time.time(), 0.0


class Hall:
    def __init__(self, acc, tell, close_room):
        """`acc`: engine.accounts.Accounts or None (then there is no owner). `tell(room)`: show a room's players its new
        state. `close_room(code, text)`: end a room for everyone in it."""
        self.acc, self.tell, self.close_room = acc, tell, close_room
        self.people: Dict[str, Person] = {}
        self.posts: Dict[str, dict] = {}
        self.asked: Dict[str, dict] = {}
        self.removed: Dict[str, dict] = {}                       # fingerprint -> {"group", "name", "ends"}
        self.open, self.guests = True, True
        self.loaded, self.loading = acc is None, None
        self.flushing, self.again = False, False
        self.tasks = set()

    def _task(self, co):
        t = asyncio.create_task(co)
        self.tasks.add(t)
        t.add_done_callback(self.tasks.discard)
        return t

    # ------------------------------------------------ what is kept between two starts
    async def _load(self):
        try:
            kept, rows = await asyncio.to_thread(self.acc.hall)
        except Exception as e:
            print(f"[play] lobby: {type(e).__name__}: {e}", flush=True)
            await asyncio.sleep(10)
            self.loading = None
            return
        self.open, self.guests = bool(kept.get("open", True)), bool(kept.get("guests", True))
        for key, group, name, ends in rows:
            self.removed.setdefault(key, {"group": group, "name": name, "ends": ends})
        self.loaded = True
        for p in list(self.people.values()):
            gone = None if p.owner else self.barred(p.marks, p.signed)
            if gone:
                await self._out(p, gone)
        self.soon()

    def ready(self):
        if not self.loaded and self.loading is None:
            self.loading = self._task(self._load())

    # ------------------------------------------------ people who were removed
    def barred(self, marks, signed: bool = False) -> Optional[dict]:
        """The entry that keeps this visitor out, or None. An address counts only for guests: others may share it."""
        now = time.time()
        for m in marks:
            r = self.removed.get(m) if m and not (signed and m.startswith("a:")) else None
            if r and (r["ends"] == FOR_EVER or r["ends"] > now):
                return r
        return None

    @staticmethod
    def sorry(entry: dict) -> str:
        return "The owner has removed you from Tabula Play." + ("" if entry["ends"] == FOR_EVER else " You can come back later.")

    async def _out(self, p: Person, entry: dict):
        """Close everything this person has open here; a game against somebody counts as lost."""
        self._drop(p)
        self.people.pop(p.key, None)
        note = {"type": "out", "text": self.sorry(entry), "until": entry["ends"]}
        for ws in list(p.tabs):
            await self._send(ws, note)
            with contextlib.suppress(Exception):
                await ws.close()
        for room in list(ONL.ROOMS.values()):
            for ws, c in list(room.conns.items()):
                if p.marks & {c.get("visitor"), c.get("account")} - {None, ""}:
                    await self.expel(room, ws, entry)

    async def expel(self, room, ws, entry: dict):
        c = room.conns.pop(ws, None)
        if c is None:
            return
        room.forfeit(c["seat"])
        with contextlib.suppress(Exception):
            await ws.send_json({"type": "gone", "text": self.sorry(entry)})
            await ws.close()
        await self.tell(room)

    # ------------------------------------------------ who is doing what
    def seats(self) -> dict:
        """fingerprint -> [(room, seat)] of everyone connected to a room."""
        out: dict = {}
        for room in ONL.ROOMS.values():
            for c in room.conns.values():
                for m in {c.get("visitor"), c.get("account")} - {None, ""}:
                    out.setdefault(m, []).append((room, c["seat"]))
        return out

    @staticmethod
    def _sits(p: Person, seats: dict) -> list:
        return [x for m in p.marks for x in seats.get(m, ())]

    def busy(self, p: Person, seats: Optional[dict] = None):
        """The game against another person this one is playing now, or None."""
        for room, seat in self._sits(p, self.seats() if seats is None else seats):
            if room.mode == "friend" and room.ready() and not room.result and seat in ("w", "b"):
                return room
        return None

    def _doing(self, p: Person, seats: dict) -> dict:
        room = self.busy(p, seats)
        if room:
            return {"do": "playing", "variant": room.variant, "code": room.code}
        for room, seat in self._sits(p, seats):
            if not room.result:
                do = "watching" if seat == "spectator" else {"bot": "bot", "local": "local"}.get(room.mode, "waiting")
                return {"do": do, "variant": room.variant}
        tabs = sorted(p.tabs.values(), key=lambda t: t["away"])
        return {"do": "away" if tabs and tabs[0]["away"] else tabs[0]["at"] if tabs else "away"}

    # ------------------------------------------------ what everyone is shown
    def _post(self, r: dict) -> dict:
        p = r["by"]
        return {"id": r["id"], "by": p.id, "name": p.name, "photo": p.photo, "owner": p.owner, "signed": p.signed, "elo": p.elo if p.rated else None, "variant": r["variant"], "clock": r["clock"], "color": r["color"], "at": int(r["at"]), **({"weights": r["weights"]} if "weights" in r else {})}

    def may(self, p: Person) -> bool:
        return p.owner or (self.open and (self.guests or p.signed))

    def rated(self, elo: dict) -> None:
        """After a game: {account: rating}."""
        for p in self.people.values():
            for m in p.marks & set(elo):
                p.elo = elo[m]
        self.soon()

    def _views(self):
        """(connection, tab, what it is shown) for every page."""
        here = [p for p in self.people.values() if p.tabs]
        base = {"type": "hall", "online": len(here), "open": self.open, "guests": self.guests, "requests": [self._post(r) for r in sorted(self.posts.values(), key=lambda r: r["at"])]}
        full = None
        for p in here:
            mine = next((r["id"] for r in self.posts.values() if r["by"] is p), None)
            ask = next((a for a in self.asked.values() if a["to"] is p), None)
            you = {"id": p.id, "owner": p.owner, "signed": p.signed, "post": mine, "may": self.may(p),
                   "invite": {"id": ask["id"], "name": ask["by"].name, "photo": ask["by"].photo, "elo": ask["by"].elo if ask["by"].rated else None, "variant": ask["variant"], "clock": ask["clock"],
                              "color": {"w": "b", "b": "w"}.get(ask["color"], "r"), "wait": ANSWER, **({"weights": ask["weights"]} if "weights" in ask else {})} if ask else None}
            out = {**base, "you": you}
            if p.owner:
                full = full or self._all(here)
                out = {**out, **full, "sent": [a["to"].id for a in self.asked.values() if a["by"] is p]}
            for ws, tab in list(p.tabs.items()):
                yield ws, tab, out

    def _all(self, here) -> dict:
        """What only the owner sees."""
        seats, now, groups = self.seats(), time.time(), {}
        for r in self.removed.values():
            if r["ends"] == FOR_EVER or r["ends"] > now:
                g = groups.setdefault(r["group"], {"id": r["group"], "name": r["name"], "ends": r["ends"]})
                g["ends"] = FOR_EVER if FOR_EVER in (g["ends"], r["ends"]) else max(g["ends"], r["ends"])
        return {"people": [{"id": p.id, "name": p.name, "photo": p.photo, "google": p.google, "signed": p.signed, "elo": p.elo if p.rated else None, "owner": p.owner, "invites": p.invites, "since": int(p.since), **self._doing(p, seats)}
                           for p in sorted(here, key=lambda p: (not p.owner, p.since))],
                "games": [{"code": r.code, "variant": r.variant, "players": {c: s["name"] for c, s in r.seats.items()}, "move": len(r.game.moves) // 2 + 1, "over": bool(r.result),
                           "watching": sum(c["seat"] == "spectator" for c in r.conns.values())}
                          for r in sorted(ONL.ROOMS.values(), key=lambda r: -r.created) if r.mode == "friend" and r.ready() and r.conns],
                "removed": list(groups.values())}

    async def _send(self, ws, m: dict) -> bool:
        try:
            await asyncio.wait_for(ws.send_text(json.dumps(m, separators=(",", ":"))), 5)
            return True
        except Exception:
            return False

    def soon(self):
        """Something has changed: everyone whose picture is different now gets the new one."""
        self.again = True
        if not self.flushing:
            self.flushing = True
            self._task(self._flush())

    async def _flush(self):
        try:
            while self.again:
                self.again = False
                jobs = []
                for ws, tab, m in list(self._views()):
                    text = json.dumps(m, sort_keys=True)
                    if tab["last"] != text:
                        tab["last"] = text
                        jobs.append(self._send(ws, m))
                if jobs:
                    await asyncio.gather(*jobs)
                await asyncio.sleep(0.05)                        # (several changes at once travel together)
        finally:
            self.flushing = False

    def beat(self):
        """Once a second: what has run out goes."""
        now = time.time()
        for p in list(self.people.values()):
            if not p.tabs and now - p.left > GRACE:
                self._drop(p)
                self.people.pop(p.key, None)
        if self.posts:
            seats = self.seats()
            for r in [r for r in self.posts.values() if self.busy(r["by"], seats)]:
                self.posts.pop(r["id"], None)
        for a in [a for a in self.asked.values() if a["ends"] < now]:
            self.asked.pop(a["id"], None)
            self._note(a["by"], f"{a['to'].name} didn't answer.")
        for m in [m for m, r in self.removed.items() if r["ends"] != FOR_EVER and r["ends"] < now]:
            self.removed.pop(m, None)
        if self.people:
            self.soon()

    def through_link(self) -> bool:
        """Somebody who came through the link is on the page now (the link then stays open)."""
        return any(t["where"] == "guest" and not t["away"] for p in self.people.values() for t in p.tabs.values())

    def _note(self, p: Person, text: str):
        for ws in list(p.tabs):
            self._task(self._send(ws, {"type": "note", "text": text}))

    def _drop(self, p: Person):
        """Take away this person's request and invitations."""
        for d, sides in ((self.posts, ("by",)), (self.asked, ("by", "to"))):
            for k in [k for k, x in d.items() if any(x[s] is p for s in sides)]:
                d.pop(k, None)

    # ------------------------------------------------ the lobby
    @staticmethod
    def _terms(m: dict) -> dict:
        v, clock, color = m.get("variant"), m.get("clock"), m.get("color")
        if not all(isinstance(x, str) for x in (v, clock, color)) or v not in ONL.VARIANTS or clock not in CLOCKS or color not in ("w", "b", "r"):
            raise ValueError("This game can't be offered here.")
        return {"variant": v, "clock": clock, "color": color, **({"weights": list(DB.weights(m.get("weights")))} if v == "drawback" else {})}       # (Drawback Chess: the handicap)

    def _find(self, pid) -> Person:
        p = next((p for p in self.people.values() if p.id == pid and p.tabs), None)
        if p is None:
            raise ValueError("They have just left.")
        return p

    def _free(self, p: Person):
        if self.busy(p):
            raise ValueError("Finish your game first.")

    def _allowed(self, p: Person):
        if not self.may(p):
            raise ValueError("The lobby is closed right now." if not self.open else "Sign in to play in the lobby.")

    def post(self, p: Person, ws, m: dict):
        self._allowed(p)
        self._free(p)
        terms = self._terms(m)
        for k in [k for k, r in self.posts.items() if r["by"] is p]:
            self.posts.pop(k)
        rid = secrets.token_hex(6)
        self.posts[rid] = {"id": rid, "by": p, "ws": ws, "at": time.time(), **terms}

    def accept(self, p: Person, ws, rid):
        r = self.posts.get(str(rid))
        if r is None:
            raise ValueError("Somebody was faster, or the request was taken back.")
        if r["by"] is p:
            raise ValueError("This is your own request.")
        self._allowed(p)
        self._free(p)
        if not r["by"].tabs or self.busy(r["by"]):
            self.posts.pop(r["id"], None)
            self.soon()
            raise ValueError("They have just left.")
        self._match(r, p, ws)

    def _match(self, r: dict, other: Person, ws):
        """Seat the two of them, and tell each page where its seat is."""
        host = r["by"]
        clock = None if r["clock"] == "none" else [int(r["clock"].split("+")[0]) * 60, int(r["clock"].split("+")[1])]
        room = ONL.create("friend", r["variant"], clock, r["color"], host.name, owner=f"hall:{host.key}", most_of_one=12, weights=r.get("weights"))
        _, token = room.join(None, other.name)
        self._drop(host)
        self._drop(other)
        # the page that asked; if it is gone, the one they are most likely looking at
        at = r["ws"] if r["ws"] in host.tabs else min(host.tabs, key=lambda w: host.tabs[w]["away"])
        for w, t in ((at, room.host_token), (ws, token)):
            self._task(self._send(w, {"type": "match", "code": room.code, "token": t, "variant": room.variant}))

    # ------------------------------------------------ the owner
    def invite(self, p: Person, ws, m: dict):
        to = self._find(m.get("to"))
        if to is p:
            raise ValueError("This is you.")
        self._free(p)
        terms = self._terms(m)
        if not to.invites:
            raise ValueError(f"{to.name} has turned invitations off.")
        if self.busy(to):
            raise ValueError(f"{to.name} is in a game.")
        if any(a["to"] is to for a in self.asked.values()):
            raise ValueError(f"{to.name} already has an invitation.")
        aid = secrets.token_hex(6)
        self.asked[aid] = {"id": aid, "by": p, "to": to, "ws": ws, "ends": time.time() + ANSWER, **terms}

    def answer(self, p: Person, ws, aid, yes: bool):
        a = self.asked.get(str(aid))
        if a is None or a["to"] is not p:
            raise ValueError("This invitation has run out.")
        if yes:
            self._free(p)
            if not a["by"].tabs or self.busy(a["by"]):
                self.asked.pop(a["id"], None)
                self.soon()
                raise ValueError(f"{a['by'].name} can't play any more.")
            self._match(a, p, ws)
        else:
            self.asked.pop(a["id"], None)
            self._note(a["by"], f"{p.name} can't play now.")

    async def _keep(self, fn, *args):
        if self.acc is None:
            return
        try:
            await asyncio.to_thread(fn, *args)
        except Exception as e:
            print(f"[play] lobby: {type(e).__name__}: {e}", flush=True)
            raise ValueError("Done, but it could not be saved: it lasts until the server restarts.") from None

    async def remove(self, pid, secs):
        p = self._find(pid)
        if p.owner:
            raise ValueError("The owner can't be removed.")
        now, group = int(time.time()), secrets.token_hex(6)
        secs = int(secs) if isinstance(secs, (int, float)) and 0 < secs <= 366 * DAY else 0
        ends, rows = now + secs if secs else FOR_EVER, []
        for m in p.marks:
            till = min(ends or now + DAY, now + DAY) if m.startswith("a:") else ends
            self.removed[m] = {"group": group, "name": p.name, "ends": till}
            rows.append((m, group, p.name, till))
        await self._out(p, {"ends": ends})
        await self._keep(self.acc.hall_remove if self.acc else None, rows)

    async def restore(self, group):
        for m in [m for m, r in self.removed.items() if r["group"] == group]:
            self.removed.pop(m)
        await self._keep(self.acc.hall_restore if self.acc else None, str(group))

    async def switch(self, m: dict):
        self.open, self.guests = (bool(m[k]) if k in m else was for k, was in (("open", self.open), ("guests", self.guests)))
        for r in [r for r in self.posts.values() if not self.may(r["by"])]:
            self.posts.pop(r["id"], None)
        await self._keep(self.acc.hall_keep if self.acc else None, {"open": self.open, "guests": self.guests})

    async def _still_owner(self, p: Person, tab: dict) -> bool:
        """Asked again for everything the owner does: they may have signed out in another window."""
        if not p.owner or tab["where"] == "guest":
            return False
        if tab["where"] == "host":
            return True
        try:
            u = await asyncio.to_thread(self.acc.who, tab["cookie"])
        except Exception as e:
            print(f"[play] lobby: {type(e).__name__}: {e}", flush=True)
            raise ValueError("Your account can't be reached right now.") from None
        return bool(u and u["owner"])

    # ------------------------------------------------ one page's connection
    async def _arrive(self, ws, where: str, m: dict):
        """(person, None), or (None, what to tell them)."""
        me, at, u, cookie = visitor(m.get("me")), address(ws, where), None, None
        if not me:
            return None, {"type": "error", "text": "This page is out of date. Load it again."}
        if self.acc is not None and where != "guest" and self.acc.own(ws):
            cookie = self.acc.token(ws)
            u = await asyncio.to_thread(self.acc.who, cookie) if cookie else None
        elif where == "host":
            return None, {"type": "error", "text": "Not from this page."}
        owner = where == "host" or bool(u and u["owner"])
        marks = {x for x in (me, at, u["mark"] if u else "") if x}
        gone = None if owner else self.barred(marks, bool(u))
        if gone:
            return None, {"type": "out", "text": self.sorry(gone), "until": gone["ends"]}
        if sum(len(p.tabs) for p in self.people.values()) >= MOST_TABS or (at and sum(t["address"] == at for p in self.people.values() for t in p.tabs.values()) >= MOST_HERE):
            return None, {"type": "error", "text": "Too many people are here right now. Try again later."}
        key = "host" if where == "host" else u["mark"] if u else me
        p = self.people.get(key)
        if p is None:
            p = self.people[key] = Person(key)
        p.owner, p.signed, p.google = owner, bool(u), u["name"] if u and not u["local"] else ""
        p.elo = u["elo"] if u else None
        p.marks |= marks
        p.tabs[ws] = {"where": where, "address": at, "cookie": cookie, "photo": u["photo"] if u else "", "at": "lobby", "away": False, "last": ""}
        self._told(p, ws, m)
        return p, None

    @staticmethod
    def _told(p: Person, ws, m: dict):
        """What the page says about itself."""
        tab = p.tabs[ws]
        tab["at"] = m.get("at") if m.get("at") in PLACES else tab["at"]
        tab["away"] = bool(m.get("away"))
        p.name = ONL.clean(m.get("name"), 20) or p.google or ("The owner" if p.owner else "Guest")
        p.photo = tab["photo"] if m.get("photo", True) else ""
        p.invites, p.rated = bool(m.get("invites", True)), bool(m.get("rated", True))

    async def _do(self, p: Person, ws, m: dict):
        kind = m.get("type")
        if kind == "at":
            self._told(p, ws, m)
        elif kind == "post":
            self.post(p, ws, m)
        elif kind == "withdraw":
            for k in [k for k, r in self.posts.items() if r["by"] is p]:
                self.posts.pop(k)
        elif kind == "accept":
            self.accept(p, ws, m.get("id"))
        elif kind in ("yes", "no"):
            self.answer(p, ws, m.get("id"), kind == "yes")
        elif kind in ("invite", "uninvite", "remove", "restore", "switch", "unpost", "end"):
            if not await self._still_owner(p, p.tabs[ws]):
                raise ValueError("Only the owner can do this.")
            if kind == "invite":
                self.invite(p, ws, m)
            elif kind == "uninvite":
                for k in [k for k, a in self.asked.items() if a["by"] is p and a["to"].id == m.get("to")]:
                    self.asked.pop(k)
            elif kind == "remove":
                await self.remove(m.get("id"), m.get("secs"))
            elif kind == "restore":
                await self.restore(m.get("id"))
            elif kind == "switch":
                await self.switch(m)
            elif kind == "unpost":
                self.posts.pop(str(m.get("id")), None)
            else:
                await self.close_room(str(m.get("code")), "The owner has ended this game.")

    async def socket(self, ws: WebSocket, where: str):
        await ws.accept()
        self.ready()
        p, hits, t0 = None, 0, time.time()
        try:
            while True:
                raw = await (ws.receive_text() if p else asyncio.wait_for(ws.receive_text(), 20))
                hits += 1
                if time.time() - t0 > 5:
                    t0, hits = time.time(), 1
                if len(raw) > 1024 or hits > 30:                 # (a flood: ignored)
                    continue
                try:
                    m = json.loads(raw)
                    kind = m.get("type")
                except (ValueError, AttributeError):
                    continue
                if p is None:
                    if kind != "hello":
                        continue
                    p, no = await self._arrive(ws, where, m)
                    if no:
                        await self._send(ws, no)
                        await ws.close()
                        return
                elif kind == "ping":
                    await self._send(ws, {"type": "pong"})
                    continue
                elif ws not in p.tabs:
                    return
                else:
                    try:
                        await self._do(p, ws, m)
                    except ValueError as e:
                        await self._send(ws, {"type": "error", "text": str(e)})
                self.soon()
        except (WebSocketDisconnect, RuntimeError, asyncio.TimeoutError):
            pass
        except Exception as e:                                   # (the database: the page tries again by itself)
            print(f"[play] lobby: {type(e).__name__}: {e}", flush=True)
            with contextlib.suppress(Exception):
                await ws.close(1013)
        finally:
            if p is not None and p.tabs.pop(ws, None) is not None:
                p.left = time.time()
                self.soon()
