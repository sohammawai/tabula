"""Tabula open to everybody (engine/visitors.py): what a visitor gets, what stays the owner's, and that visitors are kept apart.

    .venv\\Scripts\\python -m pytest -q tests/test_visitors.py
"""
import asyncio
import json
import os
import re

import aiohttp
import pytest
from aiohttp import web

from engine import share as SH
from engine import visitors as VIS

WORD, ROOT = "test-word-only-here", SH.HERE
SAID = []


async def _home(what="tabula"):
    async def all_(req):
        if req.headers.get("Upgrade", "").lower() == "websocket":
            ws = web.WebSocketResponse(); await ws.prepare(req)
            async for m in ws:
                SAID.append((req.path, json.loads(m.data)))
                j = json.loads(m.data)
                if j.get("cmd") == "stop":
                    await ws.send_json({"type": "bestmove", "id": 1, "uci": "e2e4"})
                else:
                    await ws.send_json({"got": j})
            return ws
        body = (await req.read()).decode()
        SAID.append((req.method, req.path, body))
        if req.path == "/api/power":
            return web.json_response({"level": 70, "threads": 9, "hash_mb": 512, "logical": 12, "halt": True})
        if req.path == "/api/voice/status":
            return web.json_response({"ok": True, "url": "http://127.0.0.1:1", "voices": [{"id": "mine"}], "cloud": {"edge": True, "groq": 2, "gemini": 1, "resting": {"groq": [{"key": "gsk_x"}]}, "voices": {"edge": [1], "groq": [2]}}})
        if req.path == "/api/3check/think":
            return web.json_response({"running": True, "fen": "secret"})
        if req.path == "/api/status":
            return web.json_response({"model": os.path.join(ROOT, "models", "tabula.pt")})
        return web.json_response({"from": what, "path": req.raw_path, "body": body, "h": dict(req.headers)})
    a = web.Application(); a.router.add_route("*", "/{p:.*}", all_)
    r = web.AppRunner(a); await r.setup(); s = web.TCPSite(r, "127.0.0.1", 0); await s.start()
    return r, f"http://127.0.0.1:{s._server.sockets[0].getsockname()[1]}"


def through(tmp_path, job):
    SAID.clear()

    async def go():
        home, url = await _home(); play, purl = await _home("play")
        door = SH.Door(WORD, url, str(tmp_path), open_=True, play=purl); r = web.AppRunner(door.app()); await r.setup()
        s = web.TCPSite(r, "127.0.0.1", 0); await s.start(); at = f"http://127.0.0.1:{s._server.sockets[0].getsockname()[1]}"
        try:
            async with aiohttp.ClientSession(cookie_jar=aiohttp.CookieJar(unsafe=True)) as a, aiohttp.ClientSession(cookie_jar=aiohttp.CookieJar(unsafe=True)) as b:
                await job(a, b, at, door)
        finally:
            for x in (r, home, play):
                await x.cleanup()
    asyncio.run(asyncio.wait_for(go(), 40))


def test_every_address_of_tabula_is_decided():
    """A new address in server.py is refused to visitors until somebody names it here or in visitors.py."""
    src = open(ROOT + "/server.py", encoding="utf-8").read()
    has = {(m.upper(), p) for m, p in re.findall(r'^@app\.(get|post|put|delete|websocket)\("([^"]+)"', src, re.M)}
    open_ = {("GET", p) for p in VIS.READ | VIS.PAGES - {"/favicon.ico"}} | {("POST", p) for p in VIS.ASK} | {("WEBSOCKET", p) for p in VIS.SOCKETS if p != "/ws/here"}
    assert open_ <= has, open_ - has
    own = {("GET", "/api/import/games"), ("GET", "/api/power"), ("POST", "/api/power"), ("POST", "/api/deep"), ("GET", "/api/booth"), ("POST", "/api/booth/event"), ("GET", "/api/champion/status"),
           ("GET", "/api/voice/status"), ("POST", "/api/voice/say"), ("GET", "/api/3check/think"), ("POST", "/api/3check/think"), ("POST", "/api/3check/think/stop"),
           ("GET", "/api/tour/store/{name}"), ("PUT", "/api/tour/store/{name}")}
    shut = has - open_ - own
    assert shut == {("GET", "/api/fairy/check"), ("POST", "/api/games"), ("POST", "/api/play/new"), ("POST", "/api/play/move"), ("POST", "/api/play/undo"), ("GET", "/api/play/state"),
                    ("POST", "/api/nemesis/study"), ("GET", "/api/import"), ("POST", "/api/import/start"), ("GET", "/api/import/status"), ("POST", "/api/import/use"), ("DELETE", "/api/import/{source}"),
                    ("GET", "/api/nemesis/status"), ("GET", "/api/nemesis/profile"), ("POST", "/api/nemesis/stop"), ("POST", "/api/nemesis/forget"), ("POST", "/api/shadow/build"), ("GET", "/api/shadow/status"),
                    ("GET", "/api/shadow/profile"), ("POST", "/api/shadow/stop"), ("POST", "/api/shadow/forget"), ("POST", "/api/novelty/prepare"), ("POST", "/api/novelty/start"), ("POST", "/api/novelty/stop"),
                    ("POST", "/api/novelty/mark"), ("POST", "/api/3check/batch/start"), ("GET", "/api/3check/batch"), ("POST", "/api/3check/batch/stop"), ("POST", "/api/3check/batch/clear"), ("GET", "/api/metrics"),
                    ("WEBSOCKET", "/ws/watch"), ("GET", "/api/usage"), ("POST", "/api/voice/install"), ("POST", "/api/champion/key"), ("POST", "/api/champion/pull"), ("POST", "/api/champion/try"),
                    ("POST", "/api/variants/design"), ("POST", "/api/variants/design/stop"), ("DELETE", "/api/variants/{vid}")}


def test_a_visitor_and_what_is_yours(tmp_path):
    async def job(a, b, at, door):
        r = await a.get(at + "/"); assert (await r.json())["path"] == "/" and "HttpOnly" in r.headers["Set-Cookie"]
        assert "Set-Cookie" not in (await a.get(at + "/")).headers
        SAID.clear()
        for m, p in (("POST", "/api/champion/key"), ("GET", "/api/import"), ("GET", "/api/usage"), ("DELETE", "/api/import/lichess"), ("POST", "/api/shadow/build"), ("GET", "/api/shadow/profile"), ("POST", "/api/games"),
                     ("POST", "/api//import/start"), ("GET", "/API/Usage"), ("GET", "/%61pi/usage"), ("GET", "/static/../api/usage"), ("GET", "/static/%2e%2e/api/usage"), ("GET", "/static/..%5capi/usage"),
                     ("GET", "/docs"), ("GET", "/openapi.json"), ("POST", "/api/status"), ("PATCH", "/api/status"), ("OPTIONS", "/api/usage"), ("DELETE", "/api/variants/x"), ("POST", "/api/app/quit"), ("GET", "/api/metrics")):
            import yarl
            r = await a.request(m, yarl.URL(at + p, encoded=True), json={} if m == "POST" else None); assert r.status in (403, 404), (p, r.status)
        assert not SAID, SAID                                       # (nothing of it reached Tabula)
        for p in ("/ws/watch", "/ws/x"):
            with pytest.raises(aiohttp.WSServerHandshakeError):
                await a.ws_connect(at + p)
        assert (await (await a.get(at + "/api/status")).json())["model"].replace("/", "\\") == "models\\tabula.pt"
        j = await (await a.post(at + "/api/explain?x=1", json={"fen": "f", "url": "http://evil", "ai": {"k": 1}})).json()
        assert json.loads(j["body"]) == {"fen": "f"} and j["path"] == "/api/explain"
        assert (await a.post(at + "/api/explain", data="[1]")).status == 400 and (await a.post(at + "/api/explain", data="[" * 100000)).status == 400
        assert (await a.post(at + "/api/explain", data=b"x" * (VIS.MOST_ASK + 1))).status == 413
        v = await (await a.get(at + "/api/voice/status?url=http://evil")).json(); assert "gsk" not in json.dumps(v) and v["voices"] == [] and v["cloud"]["groq"] == 0 and v["cloud"]["voices"]["edge"] == [1]
        assert (await a.post(at + "/api/voice/say", json={"text": "hi", "voice": "groq:x"})).status == 502
        j = json.loads((await (await a.post(at + "/api/voice/say", json={"text": "x" * 900, "voice": "groq:x", "voices": ["groq:x", "mine", "edge:a"]})).json())["body"]); assert j["voices"] == ["edge:a"] and len(j["text"]) == 400
        SAID.clear(); p = await (await a.post(at + "/api/power", json={"level": 5, "halt": True})).json(); assert p["level"] == 70 and p["halt"] and SAID == [("GET", "/api/power", "")]
        assert (await (await a.get(at + "/api/power")).json())["halt"] is False
        assert (await a.post(at + "/api/3check/think", json={"fen": "x"})).status == 409 and (await (await a.get(at + "/api/3check/think")).json()) == {"running": False}
        # the owner, in the same place, has it all
        r = await b.get(at + "/share/owner"); assert 'type="password"' in await r.text()
        await b.post(at + "/share/in", data={"password": WORD}); assert (await (await b.get(at + "/api/usage")).json())["from"] == "tabula"
        assert (await b.post(at + "/api/champion/key", json={})).status == 403
    through(tmp_path, job)


def test_visitors_are_kept_apart(tmp_path):
    async def job(a, b, at, door):
        assert (await a.put(at + "/api/tour/store/current", json={"id": "x"})).status == 409           # (no name yet)
        await a.get(at + "/"); await b.get(at + "/"); SAID.clear()
        for n in ("current", "live"):
            assert (await a.put(at + f"/api/tour/store/{n}", json={"id": "a" + n})).status == 200
            assert (await (await a.get(at + f"/api/tour/store/{n}")).json()) == {"id": "a" + n} and (await (await b.get(at + f"/api/tour/store/{n}")).json()) == {}
        assert (await a.get(at + "/api/tour/store/..%2f..%2fpassword")).status in (403, 404) and (await a.put(at + "/api/tour/store/evil", json={})).status == 404
        assert (await a.put(at + "/api/tour/store/past", data=b"x" * (VIS.MOST_TOUR + 9))).status == 413
        async with aiohttp.ClientSession(cookies={VIS.COOKIE: "../../x"}, cookie_jar=aiohttp.CookieJar(unsafe=True)) as c:
            assert (await (await c.get(at + "/api/tour/store/current")).json()) == {}
        e = {"kind": "start", "gid": "g1", "fen": "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", "white": "A", "black": "B", "brain": "ai"}
        r = await (await a.post(at + "/api/booth/event", json=e)).json(); assert r["lines"] and r["ai"] is None
        assert (await (await a.get(at + "/api/booth?since=0")).json())["game"]["gid"] == "g1" and (await (await b.get(at + "/api/booth?since=0")).json())["game"] is None
        assert not SAID
    through(tmp_path, job)


def test_the_engines(tmp_path, monkeypatch):
    monkeypatch.setattr(VIS, "LONGEST", 0.3); monkeypatch.setattr(VIS, "ENDLESS", 0.6)

    async def job(a, b, at, door):
        async with a.ws_connect(at + "/ws/engine", origin=at) as ws:
            await ws.send_str("not json"); await ws.send_str("[1]")
            await ws.send_json({"cmd": "go", "id": 1, "mode": "infinite", "multipv": 9999, "deep": {"hash": 99999}, "nemesis": {}, "style": "shadow", "engine": "stockfish"})
            assert (await ws.receive_json())["got"] == {"cmd": "go", "id": 1, "mode": "infinite", "multipv": 40, "style": None, "engine": "stockfish"}
            t = asyncio.get_running_loop().time(); assert (await asyncio.wait_for(ws.receive_json(), 3))["type"] == "bestmove" and 0.4 < asyncio.get_running_loop().time() - t < 1.5
            await ws.send_json({"cmd": "go", "id": 1, "mode": "time", "movetime": 9999}); await ws.receive_json()
            assert (await asyncio.wait_for(ws.receive_json(), 0.6))["type"] == "bestmove"
            await ws.send_json({"cmd": "go", "id": 1}); await ws.receive_json(); await ws.send_json({"cmd": "stop"}); await ws.receive_json()
            n = len(SAID); await asyncio.sleep(0.8); assert len(SAID) == n                             # (called off: no second order)
        async with a.ws_connect(at + "/ws/overlay") as ws:
            await ws.send_json({"cmd": "go", "power": "full"}); assert (await ws.receive_json())["got"]["power"] == "light"
            with pytest.raises(aiohttp.WSServerHandshakeError):
                await a.ws_connect(at + "/ws/overlay")
        await asyncio.sleep(0.1)
        async with a.ws_connect(at + "/ws/overlay"):
            pass
        many = [await a.ws_connect(at + "/ws/engine") for _ in range(VIS.SOCKETS["/ws/engine"][1])]
        with pytest.raises(aiohttp.WSServerHandshakeError):
            await a.ws_connect(at + "/ws/engine")
        other = await a.ws_connect(at + "/ws/engine", headers={"X-Forwarded-For": "5.5.5.5"}); await other.close()
        for w in many:
            await w.close()
        async with a.ws_connect(at + "/ws/here") as ws:
            assert ("/ws/here" not in [s[0] for s in SAID]) and not ws.closed
        await asyncio.sleep(0.1); assert not door.guests.count.now and not door.sockets
        with pytest.raises(aiohttp.WSServerHandshakeError):
            await a.ws_connect(at + "/ws/engine", origin="https://evil.example")
    through(tmp_path, job)


def test_the_play_page_is_the_links_own(tmp_path):
    async def job(a, b, at, door):
        j = await (await a.get(at + "/play/info", headers={"X-Forwarded-For": "1.1.1.1, 5.5.5.5"})).json(); assert j["from"] == "play" and j["h"]["X-Forwarded-For"] == "5.5.5.5"
        assert "gzip" not in j["h"].get("Accept-Encoding", "")                     # (what comes back squeezed would not say so)
        await b.post(at + "/share/in", data={"password": WORD}); assert (await (await b.get(at + "/play")).json())["from"] == "play"
        async with a.ws_connect(at + "/play/hall") as ws:
            await ws.send_json({"type": "hello"}); assert (await ws.receive_json())["got"] == {"type": "hello"}
    through(tmp_path, job)


def test_old_tournaments_make_room(tmp_path, monkeypatch):
    v = VIS.Visitors(str(tmp_path), ROOT); monkeypatch.setattr(VIS, "MOST_KEPT", 3000)
    for i in range(6):
        me = f"{i:032x}"; v.tour_put(me, "past", {"x": "y" * 1000}); os.utime(v._tour(me, "past"), (1e9 + i + 1e8 * 6, 1e9 + i + 1e8 * 6)) if i < 5 else None
    assert v.tour_get(f"{5:032x}", "past") and not v.tour_get(f"{0:032x}", "past")
