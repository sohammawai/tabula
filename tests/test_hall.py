"""The public lobby and the owner of the site (engine/hall.py), with several people connected to the real server at once.

    .venv\\Scripts\\python -m pytest -q tests/test_hall.py
"""
import asyncio
import json
import os
import time

import pytest
import websockets

from test_accounts import Browser, Served, _room, _seat, _until, inside, site  # noqa: F401 (fixtures)

from engine import accounts as ACC
from engine import hall as HA
from engine import online as ONL
from engine import play_server as PS

BOSS = "The.Boss@gmail.com"
GAME = {"variant": "standard", "clock": "5+3", "color": "w"}


@pytest.fixture(autouse=True)
def fresh(site):  # noqa: F811
    site.acc.owners = {ACC._email(BOSS)}
    site.acc.hall_keep({"open": True, "guests": True})
    with site.acc.store.tx() as run:
        run("DELETE FROM removed")
    was, PS.HALL = PS.HALL, HA.Hall(site.acc, PS._tell_all, PS._close_room)
    yield
    PS.HALL = was


def owner(site, email=BOSS, sub="boss", **more):  # noqa: F811
    b = Browser(site)
    s, _ = b.ask("GET", "/play/auth/google?role=owner&next=/play?people")
    import urllib.parse
    q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(b.where).query))
    assert q["scope"] == "openid profile email"
    b.back(q, {"sub": sub, "given_name": "Boss", "email": email, "email_verified": True, **more})
    return b


class Tab:
    """One open page."""
    def __init__(self, b, name, me=None, headers=None, **more):
        self.b, self.name, self.me, self.headers, self.more = b, name, me or os.urandom(16).hex(), headers or {}, more
        self.last, self.said = None, []

    async def __aenter__(self):
        jar = "; ".join(f"{k}={v}" for k, v in self.b.jar.items())
        self.ws = await websockets.connect(f"ws://127.0.0.1:{self.b.site.port}/play/hall", additional_headers={**({"Cookie": jar} if jar else {}), **self.headers})
        await self.do("hello", me=self.me, name=self.name, **self.more)
        return self

    async def __aexit__(self, *a):
        await self.ws.close()

    async def do(self, kind, **m):
        await self.ws.send(json.dumps({"type": kind, **m}))

    async def see(self, test, secs=6):
        """The first picture that passes."""
        if self.last and test(self.last):
            return self.last
        async with asyncio.timeout(secs):
            while True:
                m = json.loads(await self.ws.recv())
                if m["type"] == "hall":
                    self.last = m
                    if test(m):
                        return m
                else:
                    self.said.append(m)

    async def told(self, kind, secs=6):
        async with asyncio.timeout(secs):
            while True:
                for m in self.said:
                    if m["type"] == kind:
                        self.said.remove(m)
                        return m
                m = json.loads(await self.ws.recv())
                if m["type"] == "hall":
                    self.last = m
                else:
                    self.said.append(m)


def test_request_and_accept(site):  # noqa: F811
    async def go():
        async with Tab(Browser(site), "Asha") as a, Tab(Browser(site), "Ben") as b, Tab(Browser(site), "Cleo") as c:
            await a.see(lambda m: m["online"] == 3)
            await a.do("post", **GAME)
            r = (await b.see(lambda m: m["requests"]))["requests"][0]
            assert (r["name"], r["variant"], r["clock"], r["color"]) == ("Asha", "standard", "5+3", "w")
            assert (await a.see(lambda m: m["you"]["post"]))["you"]["post"] == r["id"]
            text = json.dumps(b.last)
            assert a.me not in text and HA.visitor(a.me) not in text and "people" not in b.last and "games" not in b.last and "removed" not in b.last
            await a.do("accept", id=r["id"])
            assert "own request" in (await a.told("error"))["text"]
            await asyncio.gather(b.do("accept", id=r["id"]), c.do("accept", id=r["id"]))       # (both at once: one of them gets it)
            ma = await a.told("match")
            first = await asyncio.wait({asyncio.create_task(b.told("match", 1.5)), asyncio.create_task(c.told("match", 1.5))})
            won = [t.result() for t in first[0] if not t.exception()]
            assert len(won) == 1 and won[0]["code"] == ma["code"] and won[0]["token"] != ma["token"]
            assert not (await c.see(lambda m: not m["requests"]))["requests"]
            wa, wb = await _seat(site, a.b, ma["code"], ma["token"], name="Asha", me=a.me), await _seat(site, b.b, ma["code"], won[0]["token"], name="Ben", me=b.me)
            s = await _until(wa, lambda m: m["ready"] and all(p["online"] for p in m["players"].values()))
            assert s["you"] == "w" and s["clock"]["base"] == 300 and s["clock"]["inc"] == 3
            await wa.send(json.dumps({"type": "move", "uci": "e2e4"}))
            await _until(wb, lambda m: m["ply"] == 1 and m["you"] == "b")
            await a.do("post", **GAME)                             # (in a game now)
            assert "Finish your game" in (await a.told("error"))["text"]
            await wa.close(), await wb.close()
    asyncio.run(go())


def test_bad_requests_and_floods(site):  # noqa: F811
    async def go():
        async with Tab(Browser(site), "A\u202e<b>" + "x" * 60) as a, Tab(Browser(site), "") as b:
            for bad in ({"variant": "nope"}, {"clock": "1+99"}, {"clock": None}, {"color": "x"}, {"variant": ["standard"]}, {"clock": {}}):
                await a.do("post", **{**GAME, **bad})
                assert "can't be offered" in (await a.told("error"))["text"], bad
            await a.do("post", **GAME)
            await a.do("post", **{**GAME, "variant": "atomic"})     # (one request each: the new one takes its place)
            m = await b.see(lambda m: m["requests"] and m["requests"][0]["variant"] == "atomic")
            assert len(m["requests"]) == 1 and m["requests"][0]["name"] == "Ab" + "x" * 18
            for raw in ("{", "[]", "3", "null", '"x"', '{"type":[]}', "x" * 5000):
                await a.ws.send(raw)
            await a.do("withdraw")
            await b.see(lambda m: not m["requests"])
            await b.do("post", **GAME)
            assert await a.see(lambda m: m["requests"] and m["requests"][0]["name"] == "Guest")
        async with Tab(Browser(site), "No number", me="short") as c:
            assert "out of date" in (await c.told("error"))["text"]
    asyncio.run(go())


def test_a_reload_keeps_the_request_and_leaving_ends_it(site, monkeypatch):  # noqa: F811
    monkeypatch.setattr(HA, "GRACE", 1.2)

    async def go():
        async with Tab(Browser(site), "Ben") as b:
            async with Tab(Browser(site), "Asha") as a:
                await a.do("post", **GAME)
                await b.see(lambda m: m["requests"])
            async with Tab(a.b, "Asha", me=a.me) as a2:
                assert (await a2.see(lambda m: m["you"]["post"]))["requests"]
                await asyncio.sleep(2.2)
                assert (await b.see(lambda m: m["online"] == 2))["requests"]
            rid = b.last["requests"][0]["id"]
            await b.do("accept", id=rid)                            # (closed a moment ago)
            assert "left" in (await b.told("error"))["text"]
            await b.see(lambda m: not m["requests"] and m["online"] == 1)
    asyncio.run(go())


def test_who_is_the_owner(site):  # noqa: F811
    good = owner(site, "theboss@googlemail.com")
    assert good.where == "/play?people#signin=owner" and good.me()["owner"] is True
    assert "gmail" not in json.dumps(good.ask("GET", "/play/me")[1])
    again = Browser(site)
    assert again.sign_in("boss")["owner"] is True                   # (the usual sign-in is enough from now on)
    for n, wrong in enumerate(({"email": "other@gmail.com"}, {"email_verified": False}, {"email_verified": "true"}, {"email": ""}, {"email": None}, {"email": "theboss@gmail.com.evil.example"})):
        b = owner(site, **{"sub": f"not{n}", **wrong}) if "email" in wrong else owner(site, sub=f"not{n}", **wrong)
        assert b.where.endswith("#signin=notowner") and b.me()["owner"] is False, wrong
    plain = Browser(site)
    assert plain.sign_in("same-mail", email=BOSS, email_verified=True)["owner"] is False      # (not asked, not taken)
    site.acc.owners = {ACC._email("new@example.com")}               # (OWNER_EMAIL has been changed)
    assert good.me()["owner"] is False
    site.acc.owners = set()
    b = Browser(site)
    b.ask("GET", "/play/auth/google?role=owner")
    assert "email" not in b.where


def test_owner_settings_from_the_environment(monkeypatch):
    for k, v in {"GOOGLE_CLIENT_ID": "a", "GOOGLE_CLIENT_SECRET": "b", "OWNER_EMAIL": " A.b@gmail.com, second@example.com;bad "}.items():
        monkeypatch.setenv(k, v)
    monkeypatch.delenv("DATABASE_URL", raising=False), monkeypatch.delenv("RENDER", raising=False)
    assert ACC.from_env().owners == {ACC._email("ab@gmail.com"), ACC._email("Second@Example.com")}


def test_nobody_else_can_manage(site):  # noqa: F811
    async def go():
        signed = Browser(site)
        signed.sign_in("plain", "Pat")
        async with Tab(signed, "Pat") as p, Tab(Browser(site), "Guest X") as g, Tab(owner(site), "Boss") as o:
            people = (await o.see(lambda m: len(m["people"]) == 3))["people"]
            ids = {x["name"]: x["id"] for x in people}
            await g.do("post", **GAME)
            await o.see(lambda m: m["requests"])
            for t in (p, g):
                assert (await t.see(lambda m: m["online"] == 3))["you"]["owner"] is False and "people" not in t.last
                for kind, m in (("invite", {"to": ids["Boss"], **GAME}), ("remove", {"id": ids["Boss"], "secs": 600}), ("remove", {"id": ids["Pat"], "secs": 0}), ("switch", {"open": False}), ("restore", {"id": "x"}), ("unpost", {"id": o.last["requests"][0]["id"]}), ("end", {"code": "ABCDEF"})):
                    await t.do(kind, **m)
                    assert (await t.told("error"))["text"] == "Only the owner can do this.", kind
            assert o.last["open"] and len(o.last["requests"]) == 1
            await asyncio.to_thread(o.b.ask, "POST", "/play/auth/out")          # (signed out in another window)
            await o.do("remove", id=ids["Pat"], secs=600)
            assert (await o.told("error"))["text"] == "Only the owner can do this."
        with pytest.raises((websockets.ConnectionClosed, AssertionError, TimeoutError)):
            async with Tab(owner(site), "Boss", headers={"Origin": "https://evil.example"}) as x:       # (another site, with the owner's cookie)
                await x.see(lambda m: m["you"]["owner"], 1)
    asyncio.run(go())


def test_owner_invites_anyone(site, monkeypatch):  # noqa: F811
    async def go():
        async with Tab(owner(site), "Boss") as o, Tab(Browser(site), "Ann") as a, Tab(Browser(site), "Ben", invites=False) as b:
            ids = {x["name"]: x["id"] for x in (await o.see(lambda m: len(m["people"]) == 3))["people"]}
            await o.do("invite", to=ids["Ben"], **GAME)
            assert "turned invitations off" in (await o.told("error"))["text"]
            await o.do("invite", to=ids["Ann"], **{**GAME, "variant": "atomic"})
            i = (await a.see(lambda m: m["you"]["invite"]))["you"]["invite"]
            assert (i["name"], i["variant"], i["color"]) == ("Boss", "atomic", "b") and "invite" not in json.dumps((await b.see(lambda m: m["online"] == 3))["requests"])
            assert (await o.see(lambda m: m["sent"]))["sent"] == [ids["Ann"]]
            await b.do("yes", id=i["id"])
            assert "run out" in (await b.told("error"))["text"]
            await a.do("no", id=i["id"])
            assert "can't play now" in (await o.told("note"))["text"]
            monkeypatch.setattr(HA, "ANSWER", 0.5)
            await o.do("invite", to=ids["Ann"], **GAME)
            assert "didn't answer" in (await o.told("note"))["text"]
            await a.see(lambda m: not m["you"]["invite"])
            monkeypatch.setattr(HA, "ANSWER", 60.0)
            await o.do("invite", to=ids["Ann"], **GAME)
            i = (await a.see(lambda m: m["you"]["invite"]))["you"]["invite"]
            await a.do("yes", id=i["id"])
            mo, ma = await o.told("match"), await a.told("match")
            assert mo["code"] == ma["code"]
            wo, wa = await _seat(site, o.b, mo["code"], mo["token"], name="Boss", me=o.me), await _seat(site, a.b, ma["code"], ma["token"], name="Ann", me=a.me)
            assert (await _until(wo, lambda m: m["ready"]))["you"] == "w" and (await _until(wa, lambda m: m["ready"]))["you"] == "b"
            m = await o.see(lambda m: m["games"] and next(p for p in m["people"] if p["name"] == "Ann")["do"] == "playing")
            assert m["games"][0]["players"] == {"w": "Boss", "b": "Ann"} and next(p for p in m["people"] if p["name"] == "Ann")["do"] == "playing"
            await o.do("end", code=mo["code"])
            async with asyncio.timeout(5):
                while json.loads(await wa.recv())["type"] != "gone":
                    pass
            assert mo["code"] not in ONL.ROOMS
    asyncio.run(go())


def test_removing_somebody(site):  # noqa: F811
    async def go():
        async with Tab(owner(site), "Boss") as o, Tab(Browser(site), "Ann") as a, Tab(Browser(site), "Ben", headers={"X-Forwarded-For": "203.0.113.9"}) as b:
            ids = {x["name"]: x["id"] for x in (await o.see(lambda m: len(m["people"]) == 3))["people"]}
            await b.do("post", **GAME)
            rid = (await a.see(lambda m: m["requests"]))["requests"][0]["id"]
            await a.do("accept", id=rid)
            ma, mb = await a.told("match"), await b.told("match")
            wa, wb = await _seat(site, a.b, ma["code"], ma["token"], name="Ann", me=a.me), await _seat(site, b.b, mb["code"], mb["token"], name="Ben", me=b.me)
            await _until(wa, lambda m: all(p["online"] for p in m["players"].values()))
            await o.do("remove", id=ids["Boss"], secs=600)
            assert "can't be removed" in (await o.told("error"))["text"]
            await o.do("remove", id=ids["Ben"], secs=0)
            gone = await b.told("out")
            assert gone["until"] == 0 and "removed" in gone["text"]
            s = await _until(wa, lambda m: m["result"])
            assert s["result"] == {"winner": s["you"], "why": "the other player was removed"}
            assert [r["name"] for r in (await o.see(lambda m: m["removed"]))["removed"]] == ["Ben"]
            async with Tab(Browser(site), "Ben 2", me=b.me) as again:                      # (the same browser)
                assert (await again.told("out"))["until"] == 0
            async with Tab(Browser(site), "Ben 3", headers={"X-Forwarded-For": "203.0.113.9"}) as other:      # (a new browser, the same address)
                assert (await other.told("out"))["until"] > time.time() + 80000
            wb2 = await _seat(site, b.b, mb["code"], mb["token"], me=b.me)
            assert json.loads(await wb2.recv())["type"] == "gone"
            q = {"mode": "bot", "variant": "standard", "tc": [300, 3], "color": "w", "name": "Ben"}
            assert (await asyncio.to_thread(b.b.ask, "POST", "/play/room", {**q, "me": b.me}))[0] == 403
            assert (await asyncio.to_thread(b.b.ask, "POST", "/play/room", q, {"X-Forwarded-For": "203.0.113.9"}))[0] == 403
            assert (await asyncio.to_thread(b.b.ask, "POST", "/play/room", {**q, "me": a.me}))[0] == 200
            assert (await asyncio.to_thread(b.b.ask, "POST", "/play/room", q, {"X-Forwarded-For": "203.0.113.9", "Cookie": "tabula_session=made-up"}))[0] == 200      # (caught when the room is opened:)
            fake = Browser(site)
            fake.jar["tabula_session"] = "made-up"
            r = _room(fake)
            ws = await websockets.connect(f"ws://127.0.0.1:{site.port}/play/ws/{r['code']}", additional_headers={"Cookie": "tabula_session=made-up", "X-Forwarded-For": "203.0.113.9"})
            await ws.send(json.dumps({"type": "hello", "token": r["token"], "me": os.urandom(16).hex()}))
            async with asyncio.timeout(5):
                while json.loads(await ws.recv())["type"] != "gone":
                    pass
            PS.HALL.loaded, PS.HALL.loading, PS.HALL.removed = False, None, {}                # (the server has restarted: read again from the database)
            async with Tab(Browser(site), "Ben 4", me=b.me) as late:
                assert (await late.told("out"))["type"] == "out"
            await o.do("restore", id=o.last["removed"][0]["id"])
            await o.see(lambda m: not m["removed"])
            async with Tab(Browser(site), "Ben", me=b.me) as back:
                await back.see(lambda m: m["you"]["may"])
            assert site.acc.hall()[1] == []
            await wa.close(), await wb.close(), await wb2.close(), await ws.close()
    asyncio.run(go())


def test_a_removed_account_stays_out(site):  # noqa: F811
    async def go():
        pat = Browser(site)
        pat.sign_in("pat", "Pat")
        async with Tab(owner(site), "Boss") as o:
            async with Tab(pat, "Patsy") as p:
                m = await o.see(lambda m: len(m["people"]) == 2)
                him = next(x for x in m["people"] if x["name"] == "Patsy")
                assert him["google"] == "Pat" and him["signed"]
                await o.do("remove", id=him["id"], secs=3600)
                await p.told("out")
            pat.ask("DELETE", "/play/me")                            # (a new account of the same Google account, in another browser)
            new = Browser(site)
            new.sign_in("pat", "Pat")
            async with Tab(new, "Somebody else") as p:
                assert (await p.told("out"))["until"] > time.time() + 3000
            friend = Browser(site)                                   # (signed in at the same address: not their fault)
            friend.sign_in("flatmate")
            async with Tab(friend, "Flatmate") as f:
                await f.see(lambda m: m["you"]["may"])
    asyncio.run(go())


def test_the_two_switches(site):  # noqa: F811
    async def go():
        s = Browser(site)
        s.sign_in("switch")
        async with Tab(owner(site), "Boss") as o, Tab(Browser(site), "Guest") as g, Tab(s, "Sam") as p:
            await g.do("post", **GAME)
            await p.do("post", **GAME)
            await o.see(lambda m: len(m["requests"]) == 2)
            await o.do("switch", guests=False)
            m = await g.see(lambda m: not m["guests"])
            assert not m["you"]["may"] and [r["name"] for r in m["requests"]] == ["Sam"]
            await g.do("accept", id=m["requests"][0]["id"])
            assert "Sign in" in (await g.told("error"))["text"]
            await o.do("switch", open=False)
            m = await p.see(lambda m: not m["open"])
            assert not m["requests"] and not m["you"]["may"]
            await p.do("post", **GAME)
            assert "closed" in (await p.told("error"))["text"]
            await o.do("post", **GAME)
            await p.see(lambda m: len(m["requests"]) == 1 and m["requests"][0]["owner"])
            await asyncio.sleep(0.2)
            assert site.acc.hall()[0] == {"open": False, "guests": False}
    asyncio.run(go())


def test_inside_tabula_and_through_the_link(inside):  # noqa: F811
    """At this computer you are the owner; a friend through the link can use the lobby, and is never the owner."""
    PS.HALL.acc = inside.home

    async def go():
        with Served(PS.guest_app()) as door:
            async with Tab(inside, "Me", headers=inside.mine) as o, Tab(door, "Friend", headers={"CF-Connecting-IP": "2001:db8::1"}) as f:
                m = await o.see(lambda m: m["online"] == 2)
                assert m["you"]["owner"] and [p["name"] for p in m["people"]] == ["Me", "Friend"]
                assert (await f.see(lambda m: m["online"] == 2))["you"]["owner"] is False
                await f.do("switch", open=False)
                assert "Only the owner" in (await f.told("error"))["text"]
                await f.do("post", **GAME)
                r = (await o.see(lambda m: m["requests"]))["requests"][0]
                await o.do("accept", id=r["id"])
                mo, mf = await o.told("match"), await f.told("match")
                assert mo["code"] == mf["code"] and door.ask("GET", f"/play/peek/{mf['code']}")[0] == 200
                await o.do("remove", id=next(p["id"] for p in o.last["people"] if p["name"] == "Friend"), secs=600)
                await f.told("out")
                async with Tab(door, "Friend 2", headers={"CF-Connecting-IP": "2001:db8::ffff"}) as g:         # (another address of the same home)
                    await g.told("out")
            async with Tab(inside, "Other site", headers={"Origin": "http://evil.example"}) as x:
                assert (await x.told("error"))["text"] == "Not from this page."
    asyncio.run(go())
