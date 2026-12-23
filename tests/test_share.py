"""The locked door in front of Tabula (engine/share.py): who gets in, what stays shut, and that everything else passes through as it is.

    .venv\\Scripts\\python -m pytest -q tests/test_share.py
"""
import asyncio
import time

import aiohttp
import pytest
import yarl
from aiohttp import web

from engine import share as SH

WORD = "test-word-only-here"


async def _home():
    """A stand-in for Tabula: says what reached it."""
    async def echo(req):
        if req.headers.get("Upgrade", "").lower() == "websocket":
            ws = web.WebSocketResponse(); await ws.prepare(req)
            await ws.send_json({"origin": req.headers.get("Origin"), "host": req.host})
            async for m in ws:
                if m.data == "bye":
                    await ws.close(code=4001)
                elif m.type == aiohttp.WSMsgType.BINARY:
                    await ws.send_bytes(m.data)
                else:
                    await ws.send_str("got " + m.data)
            return ws
        if req.path == "/static/big.js":
            return web.Response(text="x = 1;\n" * 5000, content_type="application/javascript", headers={"ETag": '"abc"'}) if req.headers.get("If-None-Match") != 'W/"abc"' else web.Response(status=304)
        if req.path == "/go":
            raise web.HTTPFound(SH_HOME[0] + "/play")
        return web.json_response({"method": req.method, "path": req.raw_path, "body": (await req.read()).decode(), "h": dict(req.headers)}, headers={"X-Own": "1"})
    a = web.Application(); a.router.add_route("*", "/{p:.*}", echo)
    r = web.AppRunner(a); await r.setup(); s = web.TCPSite(r, "127.0.0.1", 0); await s.start()
    return r, f"http://127.0.0.1:{s._server.sockets[0].getsockname()[1]}"


SH_HOME = [""]


def through(tmp_path, job, down=False):
    async def go():
        home, url = await _home(); SH_HOME[0] = url
        if down:
            await home.cleanup()
        door = SH.Door(WORD, url, str(tmp_path)); r = web.AppRunner(door.app()); await r.setup()
        s = web.TCPSite(r, "127.0.0.1", 0); await s.start(); at = f"http://127.0.0.1:{s._server.sockets[0].getsockname()[1]}"
        try:
            async with aiohttp.ClientSession(cookie_jar=aiohttp.CookieJar(unsafe=True)) as c:
                await job(c, at, door)
        finally:
            await r.cleanup()
            if not down:
                await home.cleanup()
    asyncio.run(asyncio.wait_for(go(), 40))


async def enter(c, at, word=WORD, **h):
    return await c.post(at + "/share/in", data={"password": word}, headers=h, allow_redirects=False)


def test_nothing_without_the_password(tmp_path):
    async def job(c, at, door):
        r = await c.get(at + "/"); t = await r.text()
        assert r.status == 200 and 'type="password"' in t and WORD not in t
        for m, p in (("GET", "/api/status"), ("GET", "/static/app.js"), ("POST", "/api/games"), ("GET", "/api/champion/status"), ("DELETE", "/play/me"), ("GET", "/%61pi/status"), ("PUT", "/x")):
            r = await c.request(m, at + p); t = await r.text()
            assert "X-Own" not in r.headers and (r.status == 401 or 'type="password"' in t), p
        with pytest.raises(aiohttp.WSServerHandshakeError):
            await c.ws_connect(at + "/ws/engine")
        for bad in ("1", "9999999999.abc", f"{10**11}.x", "\u0663.\u0663", door.ticket()[:-1] + "x", "1000000000." + door._seal(1000000000)):
            r = await c.get(at + "/api/status", headers={"Cookie": f"{SH.COOKIE}={bad}"}); assert r.status in (400, 401), bad
        assert (await (await c.get(at + "/share/ping")).json()) == {"door": "tabula"}
    through(tmp_path, job)


def test_everything_with_it(tmp_path):
    async def job(c, at, door):
        r = await enter(c, at, Origin=at); assert r.status == 303 and "HttpOnly" in r.headers["Set-Cookie"] and "SameSite=Lax" in r.headers["Set-Cookie"]
        r = await c.post(yarl.URL(at + "/api/x?a=1&b=%2F", encoded=True), data=b"hello", headers={"Origin": at, "Referer": at + "/play?room=1", "CF-Connecting-IP": "1.2.3.4", "Cookie": "other=5"})
        j = await r.json(); h = j["h"]
        assert (j["method"], j["path"], j["body"]) == ("POST", "/api/x?a=1&b=%2F", "hello") and r.headers["X-Own"] == "1" and "noindex" in r.headers["X-Robots-Tag"]
        assert h["Origin"] == SH_HOME[0] and h["Host"] == SH_HOME[0][7:] and h["Cookie"] == "other=5" and "Cf-Connecting-Ip" not in {k.title() for k in h}
        r = await c.get(at + "/static/big.js")
        assert r.headers["Content-Encoding"] in ("gzip", "deflate") and len(await r.text()) == 35000 and r.headers["ETag"] == 'W/"abc"'
        assert (await c.get(at + "/static/big.js", headers={"If-None-Match": 'W/"abc"'})).status == 304
        assert (await c.get(at + "/go", allow_redirects=False)).headers["Location"] == "/play"
        assert (await c.head(at + "/api/x")).status == 200
        async with c.ws_connect(at + "/ws/engine", origin=at) as ws:
            assert (await ws.receive_json())["origin"] == SH_HOME[0]
            await ws.send_str("a"); assert await ws.receive_str() == "got a"
            await ws.send_bytes(b"\0\1"); assert await ws.receive_bytes() == b"\0\1"
            await ws.send_str("bye"); assert (await ws.receive()).data == 4001
        assert not door.sockets
        await c.get(at + "/share/out"); assert (await c.get(at + "/api/x")).status == 401
    through(tmp_path, job)


def test_what_stays_at_the_computer(tmp_path):
    async def job(c, at, door):
        await enter(c, at)
        for p in ("/api/champion/key", "/api//champion/key", "/api/champion/%6bey", "/API/champion/key/", "/api/app", "/api/app/quit", "/api/voice/install", "/play/link/start", "/play/auth/setup"):
            r = await c.post(at + p, data="{}"); assert r.status == 403 and "X-Own" not in r.headers, p
        for p in ("/api/voice/say", "/api/champion/try", "/play/link/status", "/play/room"):
            assert (await c.post(at + p, data="{}")).status == 200, p
        assert (await c.get(at + "/api/app")).status == 200
        # another website in the same browser
        assert (await c.post(at + "/api/games", data="{}", headers={"Origin": "https://evil.example"})).status == 403
        with pytest.raises(aiohttp.WSServerHandshakeError):
            await c.ws_connect(at + "/ws/engine", origin="https://evil.example")
    through(tmp_path, job)


def test_guessing_is_slowed(tmp_path):
    async def job(c, at, door):
        for _ in range(5):
            assert (await enter(c, at, "wrong", **{"X-Forwarded-For": "9.9.9.9"})).status == 403
        r = await enter(c, at, **{"X-Forwarded-For": "9.9.9.9"}); assert r.status == 429 and "Too many" in await r.text()
        assert (await enter(c, at, **{"X-Forwarded-For": "8.8.8.8"})).status == 303          # (somebody else is not kept out)
        door.wrong = {str(k): [time.time()] * 4 for k in range(15)}
        assert (await enter(c, at, **{"X-Forwarded-For": "7.7.7.7"})).status == 429
        assert (await c.get(at + "/api/x")).status == 200                                      # (nor anybody who is in already)
        door.word = "another-word"; assert (await c.get(at + "/api/x")).status == 401
    through(tmp_path, job)


def test_tabula_is_closed(tmp_path):
    async def job(c, at, door):
        await enter(c, at)
        r = await c.get(at + "/"); assert r.status == 502 and "running on its computer right now" in await r.text()
        assert (await c.get(at + "/api/x")).status == 502
        with pytest.raises(aiohttp.WSServerHandshakeError):
            await c.ws_connect(at + "/ws/engine")
    through(tmp_path, job, down=True)


def test_the_password_file(tmp_path):
    w = SH.password(str(tmp_path)); assert len(w) == 19 and SH.password(str(tmp_path)) == w and SH.password(str(tmp_path / "b")) != w
    (tmp_path / "password.txt").write_text("\ufeffmy own words \n", encoding="utf-8"); assert SH.password(str(tmp_path)) == "my own words"
    assert SH.Door._secret(str(tmp_path)) == SH.Door._secret(str(tmp_path))
