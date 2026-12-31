"""Signing in on the Play site (engine/accounts.py), against the real server and a stand-in for Google.

    .venv\\Scripts\\python -m pytest -q tests/test_accounts.py

The database is a temporary file. To run the same tests on Postgres, set TABULA_TEST_DB to the address of an EMPTY
database made for this: the tests remove their tables from it at the end.
"""
import asyncio
import base64
import hashlib
import http.client
import http.server
import json
import os
import socket
import sys
import threading
import time
import urllib.parse

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import uvicorn
import websockets

from engine import accounts as ACC
from engine import online as ONL
from engine import play_server as PS

CID, SECRET = "test-client", "test-secret"
PHOTO = "https://lh3.googleusercontent.com/a/test=s96-c"


class Google(http.server.BaseHTTPRequestHandler):
    """Answers for codes given out by the test, and checks what the server sends as Google would."""
    codes, change = {}, {}

    def do_POST(self):
        q = dict(urllib.parse.parse_qsl(self.rfile.read(int(self.headers["Content-Length"])).decode()))
        c = self.codes.pop(q.get("code"), None)
        ok = c and q["client_id"] == CID and q["client_secret"] == SECRET and q["redirect_uri"] == c["redirect_uri"] and q["grant_type"] == "authorization_code" \
            and base64.urlsafe_b64encode(hashlib.sha256(q["code_verifier"].encode()).digest()).decode().rstrip("=") == c["code_challenge"]
        claims = {"iss": "https://accounts.google.com", "aud": CID, "exp": time.time() + 3600, "nonce": c["nonce"], **c["person"], **self.change} if ok else {}
        part = lambda d: base64.urlsafe_b64encode(json.dumps(d).encode()).decode().rstrip("=")
        body = json.dumps({"id_token": f"{part({'alg': 'RS256'})}.{part(claims)}.x"} if ok else {"error": "invalid_grant"}).encode()
        self.send_response(200 if ok else 400)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):
        pass


def free():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture(scope="module")
def site(tmp_path_factory):
    g = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Google)
    threading.Thread(target=g.serve_forever, daemon=True).start()
    was, ACC.TOKEN_URL = ACC.TOKEN_URL, f"http://127.0.0.1:{g.server_port}/token"
    acc = ACC.Accounts(CID, SECRET, ACC.Store(os.environ.get("TABULA_TEST_DB", ""), str(tmp_path_factory.mktemp("db") / "a.db")))
    port = free()
    srv = uvicorn.Server(uvicorn.Config(PS.site_app(acc), host="127.0.0.1", port=port, log_level="error"))
    t = threading.Thread(target=srv.run, daemon=True)
    t.start()
    while not srv.started:
        time.sleep(0.02)
    yield type("Site", (), {"port": port, "acc": acc})
    if acc.store.pg:
        with acc.store.tx() as run:
            for x in ("elo", "games", "sessions", "owners", "removed", "site", "users"):
                run(f"DROP TABLE {x}")
    srv.should_exit = True
    t.join(15)
    g.shutdown()
    ACC.TOKEN_URL = was
    PS.KEEP = None


class Browser:
    def __init__(self, site):
        self.site, self.jar = site, {}

    def ask(self, how, path, body=None, headers=None):
        c = http.client.HTTPConnection("127.0.0.1", self.site.port, timeout=20)
        h = {"Cookie": "; ".join(f"{k}={v}" for k, v in self.jar.items()), **(headers or {})}
        c.request(how, path, json.dumps(body) if body is not None else None, {**h, **({"Content-Type": "application/json"} if body is not None else {})})
        r = c.getresponse()
        text = r.read().decode()
        self.set = [v for k, v in r.getheaders() if k.lower() == "set-cookie"]
        for v in self.set:
            k, val = v.split(";")[0].split("=", 1)
            if "max-age=0" in v.lower():
                self.jar.pop(k, None)
            else:
                self.jar[k] = val
        self.where = r.getheader("location")
        try:
            return r.status, json.loads(text)
        except ValueError:
            return r.status, text

    def to_google(self, next="/play"):
        s, _ = self.ask("GET", "/play/auth/google?" + urllib.parse.urlencode({"next": next}))
        assert s == 303 and self.where.startswith(ACC.AUTH_URL + "?")
        return dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(self.where).query))

    def back(self, q, person, state=None):
        code = os.urandom(8).hex()
        Google.codes[code] = {**q, "person": person}
        return self.ask("GET", "/play/auth/callback?" + urllib.parse.urlencode({"code": code, "state": q["state"] if state is None else state}))

    def sign_in(self, sub="1", name="Asha", next="/play", **more):
        self.back(self.to_google(next), {"sub": sub, "given_name": name, "picture": PHOTO, **more})
        return self.ask("GET", "/play/me")[1]["user"]

    def me(self):
        return self.ask("GET", "/play/me")[1]["user"]


# ================================================================ signing in and out
def test_sign_in_and_out(site):
    b = Browser(site)
    assert b.ask("GET", "/play/info")[1]["account"] is True
    assert b.me() is None
    q = b.to_google("/play?room=ABC123")
    assert q["scope"] == "openid profile" and q["code_challenge_method"] == "S256" and q["redirect_uri"].endswith("/play/auth/callback")
    b.back(q, {"sub": "in-out", "given_name": "Asha", "picture": PHOTO})
    assert b.where == "/play?room=ABC123#signin=done"
    assert any("httponly" in c.lower() and "samesite=lax" in c.lower() for c in b.set if "session" in c)
    u = b.me()
    assert u["name"] == "Asha" and u["photo"] == PHOTO and "in-out" not in json.dumps(u)
    kept = dict(b.jar)
    assert b.ask("POST", "/play/auth/out")[0] == 200 and b.me() is None
    b.jar = kept                                  # (the old cookie is worth nothing now)
    assert b.me() is None


def test_same_person_same_account(site):
    a, b, c = Browser(site), Browser(site), Browser(site)
    ida, idb, idc = a.sign_in("same")["id"], b.sign_in("same", "Asha M")["id"], c.sign_in("else")["id"]
    assert ida == idb != idc and a.me()["name"] == "Asha M"


def test_forged_sign_ins(site):
    who = {"sub": "forged", "given_name": "Eve"}
    b = Browser(site)
    b.back(b.to_google(), who, state="wrong")
    assert "failed" in b.where and b.me() is None
    b.back(b.to_google(), who, state="")
    assert b.me() is None
    b.back(b.to_google(), who, state="\u00e9")
    assert "failed" in b.where and b.me() is None
    q = b.to_google()                             # someone else's finished sign-in, opened in this browser
    v = Browser(site)
    v.back(q, who)
    assert "failed" in v.where and v.me() is None
    for wrong in ({"aud": "another-app"}, {"iss": "https://evil.example"}, {"exp": time.time() - 3600}, {"nonce": "old"}, {"sub": ""}):
        Google.change = wrong
        try:
            b.back(b.to_google(), who)
            assert "failed" in b.where and b.me() is None, wrong
        finally:
            Google.change = {}
    q = b.to_google()
    b.ask("GET", "/play/auth/callback?" + urllib.parse.urlencode({"code": "never-given", "state": q["state"]}))
    assert "failed" in b.where and b.me() is None
    q = b.to_google()
    b.ask("GET", "/play/auth/callback?" + urllib.parse.urlencode({"error": "access_denied", "state": q["state"]}))
    assert b.where == "/play#signin=cancelled" and b.me() is None


@pytest.mark.parametrize("to", ["https://evil.example", "//evil.example", "/play/../../x", "/play\\evil", "/play?a=1\r\nSet-Cookie: x=1", "/", "/play#x", "javascript:1", ""])
def test_never_sent_to_another_site(site, to):
    b = Browser(site)
    q = b.to_google(to)
    b.back(q, {"sub": "next", "given_name": "N"})
    assert b.where == "/play#signin=done"


def test_photo_only_from_google(site):
    for bad in ("https://evil.example/x.png", "http://lh3.googleusercontent.com/a", "https://googleusercontent.com.evil.example/a", 'https://lh3.googleusercontent.com/a"onerror=1', "javascript:1", None):
        assert Browser(site).sign_in("photo", picture=bad)["photo"] == ""
    assert Browser(site).sign_in("photo", "<b>\u202eX</b>")["name"] == "bX/b"


def test_online_address():
    a = ACC.Accounts(CID, SECRET, ACC.Store("", "unused"), "https://play.example/")
    assert a._name("session") == "__Host-tabula_session"
    req = type("R", (), {"headers": {"origin": "https://evil.example", "host": "play.example"}})
    assert not a.own(req) and a.origin(None) == "https://play.example"
    req.headers = {"origin": "https://play.example"}
    assert a.own(req)


def test_from_env(monkeypatch):
    for k in ("GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "DATABASE_URL", "PUBLIC_URL", "RENDER", "RENDER_EXTERNAL_URL"):
        monkeypatch.delenv(k, raising=False)
    assert ACC.from_env() is None
    monkeypatch.setenv("GOOGLE_CLIENT_ID", " a ")
    monkeypatch.setenv("GOOGLE_CLIENT_SECRET", "b\n")
    assert ACC.from_env().cid == "a" and not ACC.from_env().store.pg
    monkeypatch.setenv("RENDER", "true")
    monkeypatch.setenv("RENDER_EXTERNAL_URL", "https://x.onrender.com")
    assert ACC.from_env() is None                 # (a file would be lost there)
    monkeypatch.setenv("DATABASE_URL", "postgresql://u:p@h/db")
    a = ACC.from_env()
    assert a.store.pg and a.base == "https://x.onrender.com"


# ================================================================ what is kept
def test_settings(site):
    b, guest = Browser(site), Browser(site)
    me = b.sign_in("settings")["id"]
    assert guest.ask("PUT", "/play/me/settings", {"x": 1})[0] == 401
    assert b.ask("PUT", "/play/me/settings", {"for": me, "settings": {"size": 80}})[0] == 200
    r = b.ask("GET", "/play/me")[1]
    assert r["settings"] == {"settings": {"size": 80}} and r["at"] > 0
    assert b.ask("PUT", "/play/me/settings", {"for": "someone", "settings": {}})[0] == 409
    assert b.ask("PUT", "/play/me/settings", [1])[0] == 400
    assert b.ask("PUT", "/play/me/settings", {"a": "x" * 20000})[0] == 413
    assert b.ask("PUT", "/play/me/settings", {"a": 1}, {"Origin": "https://evil.example"})[0] == 403
    assert b.ask("GET", "/play/me")[1]["settings"] == {"settings": {"size": 80}}


async def _seat(site, b, code, token=None, **hello):
    jar = "; ".join(f"{k}={v}" for k, v in b.jar.items())
    ws = await websockets.connect(f"ws://127.0.0.1:{site.port}/play/ws/{code}", additional_headers={"Cookie": jar} if jar else {})
    await ws.send(json.dumps({"type": "hello", "token": token, "name": hello.pop("name", ""), "keep": True, "photo": True, **hello}))
    return ws


async def _until(ws, test):
    async with asyncio.timeout(10):
        while True:
            m = json.loads(await ws.recv())
            if m.get("type") == "state" and test(m):
                return m


async def _games(b, n, secs=6):
    for _ in range(int(secs / 0.05)):
        r = (await asyncio.to_thread(b.ask, "GET", "/play/me/games"))[1]
        if len(r["games"]) == n:
            return r
        await asyncio.sleep(0.05)
    raise AssertionError(r)


def _room(b, mode="friend", variant="standard", color="w"):
    return b.ask("POST", "/play/room", {"mode": mode, "variant": variant, "tc": [300, 3], "color": color, "name": "Asha"})[1]


def test_game_with_a_friend_is_kept_for_both(site):
    a, b, guest = Browser(site), Browser(site), Browser(site)
    a.sign_in("friend-a"), b.sign_in("friend-b", "Ben")
    r = _room(a)

    async def play():
        wa, wb = await _seat(site, a, r["code"], r["token"], name="Asha"), await _seat(site, b, r["code"], name="Ben", photo=False)
        s = await _until(wa, lambda m: m["ready"] and m["players"]["w"]["photo"])
        assert s["players"]["w"]["photo"] == PHOTO
        for ws, u in ((wa, "f2f3"), (wb, "e7e5"), (wa, "g2g4"), (wb, "d8h4")):
            await ws.send(json.dumps({"type": "move", "uci": u}))
            s = await _until(ws, lambda m: m["moves"][-1:] == [u])
        assert s["result"]["winner"] == "b" and s["players"]["b"]["photo"] == ""      # (Ben keeps his picture to himself)
        assert not any(x in json.dumps(s) for x in ("friend-a", "friend-b", '"user"'))
        ga, gb = await _games(a, 1), await _games(b, 1)
        assert ga["games"][0]["result"] == "loss" and gb["games"][0]["result"] == "win" and gb["count"]["win"] == 1
        await wa.send(json.dumps({"type": "rematch"}))
        await wb.send(json.dumps({"type": "rematch"}))
        await _until(wa, lambda m: m["game"] == 2 and m["you"] == "b")
        await wb.send(json.dumps({"type": "move", "uci": "e2e4"}))
        await _until(wa, lambda m: m["ply"] == 1)
        await wa.send(json.dumps({"type": "move", "uci": "e7e5"}))
        await _until(wa, lambda m: m["ply"] == 2)
        await wa.send(json.dumps({"type": "resign"}))
        ga = await _games(a, 2)
        assert [g["you"] for g in sorted(ga["games"], key=lambda g: g["id"])] == ["w", "b"] and ga["count"]["loss"] == 2
        await wa.close(), await wb.close()
        return ga["games"][0]["id"]
    gid = asyncio.run(play())
    full = a.ask("GET", f"/play/me/games/{gid}")[1]
    assert full["moves"] and full["players"] == {"w": "Ben", "b": "Asha"} or full["players"] == {"w": "Asha", "b": "Ben"}
    assert guest.ask("GET", f"/play/me/games/{gid}")[0] == 401
    other = Browser(site)
    other.sign_in("friend-c")
    assert other.ask("GET", f"/play/me/games/{gid}")[0] == 404
    other.ask("DELETE", f"/play/me/games/{gid}")
    assert a.ask("GET", f"/play/me/games/{gid}")[0] == 200
    assert a.ask("DELETE", f"/play/me/games/{gid}")[0] == 200 and a.ask("GET", f"/play/me/games/{gid}")[0] == 404
    assert b.ask("GET", f"/play/me/games/{gid}")[0] == 200


def test_a_kept_drawback_game_knows_both_drawbacks(site):
    a, b = Browser(site), Browser(site)
    a.sign_in("bent-a"), b.sign_in("bent-b", "Ben")
    r = a.ask("POST", "/play/room", {"mode": "friend", "variant": "drawback", "tc": [300, 3], "color": "w", "name": "Asha", "weights": ["heavy", "light"]})[1]

    async def play():
        wa, wb = await _seat(site, a, r["code"], r["token"], name="Asha"), await _seat(site, b, r["code"], name="Ben")
        picks = []
        for ws in (wa, wb):
            s = await _until(ws, lambda m: m["ready"] and m["secret"].get("offers"))
            picks.append(s["secret"]["offers"][1])
            await ws.send(json.dumps({"type": "deck", "cards": picks[-1]}))
        s = await _until(wa, lambda m: m.get("secret") and not m["secret"]["waits"] and m.get("legal"))
        await wa.send(json.dumps({"type": "move", "uci": s["legal"][0]}))
        s = await _until(wb, lambda m: m["ply"] == 1 and m.get("legal"))
        await wb.send(json.dumps({"type": "move", "uci": s["legal"][0]}))
        await _until(wa, lambda m: m["ply"] == 2)
        await wa.send(json.dumps({"type": "resign"}))
        games = [(await _games(x, 1))["games"][0] for x in (a, b)]
        await wa.close(), await wb.close()
        return picks, games
    picks, games = asyncio.run(play())
    assert [g["result"] for g in games] == ["loss", "win"]
    for x, g in ((a, games[0]), (b, games[1])):
        full = x.ask("GET", f"/play/me/games/{g['id']}")[1]
        w, k = full["start"].split()[6].split(":")[:2]
        assert [w.split(".")[0], k.split(".")[0]] == picks and full["variant"] == "drawback" and len(full["moves"]) == 2


def test_taken_back_result_and_switch(site):
    a = Browser(site)
    a.sign_in("local")
    r = _room(a, "local")

    async def play():
        ws = await _seat(site, a, r["code"], r["token"], keep=False)
        for u in ("f2f3", "e7e5", "g2g4", "d8h4"):
            await ws.send(json.dumps({"type": "move", "uci": u}))
        await _until(ws, lambda m: m["result"])
        await asyncio.sleep(0.4)
        await _games(a, 0)
        await ws.send(json.dumps({"type": "hello", "token": r["token"], "keep": True}))         # (switched on afterwards)
        assert (await _games(a, 1))["games"][0]["result"] == "local"
        await ws.send(json.dumps({"type": "takeback"}))
        await _games(a, 0)
        await ws.send(json.dumps({"type": "move", "uci": "d8h4"}))
        await _games(a, 1)
        await ws.close()
    asyncio.run(play())


def test_guest_who_signs_in_after_the_game(site):
    a = Browser(site)
    r = _room(a, "bot")

    async def play():
        ws = await _seat(site, a, r["code"], r["token"])
        await ws.send(json.dumps({"type": "move", "uci": "e2e4"}))
        await _until(ws, lambda m: m.get("think") and m["ply"] == 1)
        await ws.send(json.dumps({"type": "bot", "uci": "e7e5", "ply": 1}))
        await _until(ws, lambda m: m["ply"] == 2)
        await ws.send(json.dumps({"type": "resign"}))
        await _until(ws, lambda m: m["result"])
        await ws.close()
        await asyncio.to_thread(a.sign_in, "late")
        ws = await _seat(site, a, r["code"], r["token"])
        assert (await _games(a, 1))["games"][0]["mode"] == "bot"
        await ws.close()
    asyncio.run(play())


def test_database_down_does_not_stop_a_game(site, monkeypatch):
    a = Browser(site)
    a.sign_in("down")
    r = _room(a, "local")

    def broken(*x):
        raise OSError("down")

    async def play():
        monkeypatch.setattr(site.acc, "who", broken)
        ws = await _seat(site, a, r["code"], r["token"])
        await ws.send(json.dumps({"type": "move", "uci": "e2e4"}))
        await _until(ws, lambda m: m["ply"] == 1)
        assert (await asyncio.to_thread(a.ask, "GET", "/play/me"))[0] == 503
        assert (await asyncio.to_thread(a.ask, "GET", "/healthz"))[0] == 200
        monkeypatch.undo()
        await ws.close()
    asyncio.run(play())
    assert a.me()                                # (still signed in once it is back)


def test_oldest_games_make_way_and_pages(site, monkeypatch):
    a = Browser(site)
    uid = a.sign_in("many")["id"]
    monkeypatch.setattr(ACC, "MOST_GAMES", 25)
    for i in range(30):
        site.acc.save(uid, {"id": f"g{i:02}", "played": 1000 + i, "variant": "standard", "mode": "bot", "result": "win", "data": {"you": "w", "moves": ["e2e4"], "players": {}}})
    first = a.ask("GET", "/play/me/games")[1]
    rest = a.ask("GET", "/play/me/games?skip=20")[1]
    assert first["more"] and not rest["more"] and [g["id"] for g in first["games"] + rest["games"]] == [f"g{i:02}" for i in range(29, 4, -1)]
    assert first["count"]["win"] == 25


def test_delete_account(site):
    a, twin, b = Browser(site), Browser(site), Browser(site)
    uid = a.sign_in("gone")["id"]
    twin.sign_in("gone")
    keep = b.sign_in("stays")["id"]
    g = {"id": "x", "played": 1, "variant": "standard", "mode": "bot", "result": "win", "data": {"moves": []}}
    site.acc.save(uid, g), site.acc.save(keep, g)
    assert a.ask("DELETE", "/play/me", headers={"Origin": "https://evil.example"})[0] == 403 and a.me()
    assert a.ask("DELETE", "/play/me")[0] == 200
    assert a.me() is None and twin.me() is None and b.me()
    site.acc.save(uid, g)                         # (a game that ends after the account is gone)
    with site.acc.store.tx() as run:
        assert run("SELECT COUNT(*) FROM games WHERE uid = ?", (uid,))[0][0] == 0 and run("SELECT COUNT(*) FROM games WHERE uid = ?", (keep,))[0][0] == 1
    assert a.sign_in("gone")["id"] != uid


class Served:
    """An app on a port of its own, for as long as the block lasts."""
    def __init__(self, app):
        self.port = free()
        self.srv = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=self.port, log_level="error", lifespan="off"))
        self.t = threading.Thread(target=self.srv.run, daemon=True)

    def __enter__(self):
        self.t.start()
        while not self.srv.started:
            time.sleep(0.02)
        return Browser(self)

    def __exit__(self, *a):
        self.srv.should_exit = True
        self.t.join(10)


@pytest.fixture
def inside(tmp_path, monkeypatch, site):
    """The Play page inside Tabula, with an empty data folder. (site: for its stand-in for Google)"""
    from fastapi import FastAPI
    for k in ("GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"):
        monkeypatch.delenv(k, raising=False)
    engines, keep, app, home = PS.ENGINES, PS.KEEP, FastAPI(), ACC.HomeAccounts(str(tmp_path))
    PS.attach(app, accounts=home)
    with Served(app) as b:
        b.home, b.mine = home, {"Origin": f"http://127.0.0.1:{b.site.port}"}
        yield b
    home.store.close()
    PS.ENGINES, PS.KEEP = engines, keep


REAL = "123456-abc.apps.googleusercontent.com"


def test_setup_inside_tabula(inside, tmp_path):
    b = inside
    assert b.ask("GET", "/play/info")[1]["account"] == "setup" and b.me() is None
    assert b.ask("GET", "/play/auth/google")[0] == 303 and b.where == "/play#signin=failed"
    good = {"client_id": f" {REAL} ", "client_secret": "GOCSPX-a-secret"}
    for h in ({}, {"Origin": "https://evil.example"}, {**b.mine, "Host": "evil.example"}, {"Origin": "http://evil.example", "Host": "evil.example"}):
        assert b.ask("POST", "/play/auth/setup", good, h)[0] == 403
    for d in ({}, [], {"client_id": "x", "client_secret": "GOCSPX-a-secret"}, {"client_id": REAL, "client_secret": "two words here"}, {"client_id": REAL + ".evil.example", "client_secret": "GOCSPX-a-secret"}, {"client_id": "x" * 5000}):
        assert b.ask("POST", "/play/auth/setup", d, b.mine)[0] in (400, 413)
    assert not b.home.ready and not (tmp_path / "signin.json").exists()
    s, d = b.ask("POST", "/play/auth/setup", good, b.mine)
    assert s == 200 and d == {"ok": True} and b.ask("GET", "/play/info")[1]["account"] == "here"
    assert "GOCSPX" not in json.dumps(b.ask("GET", "/play/info")[1])
    q = b.to_google()
    assert q["client_id"] == REAL and q["redirect_uri"] == f"http://127.0.0.1:{b.site.port}/play/auth/callback"
    again = ACC.HomeAccounts(str(tmp_path))                    # (Tabula started again)
    assert again.ready and again.cid == REAL


def test_a_name_is_enough_inside_tabula(inside):
    b, say = inside, lambda x, name, h=None: x.ask("POST", "/play/auth/here", {"name": name}, inside.mine if h is None else h)
    assert b.ask("GET", "/play/auth/names")[1] == {"names": []}
    for h in ({}, {"Origin": "https://evil.example"}, {"Origin": "http://evil.example", "Host": "evil.example"}):
        assert say(b, "Asha", h)[0] == 403
    assert b.ask("GET", "/play/auth/names", headers={"Host": "evil.example"})[0] == 403
    for wrong in ("", "  ", "\u200b", None, 5, ["x"], "x" * 2000):
        assert say(b, wrong)[0] in (400, 413)
    assert b.ask("POST", "/play/auth/here", [], b.mine)[0] == 400 and b.me() is None
    assert say(b, " Asha ")[0] == 200
    me = b.me()
    assert me["name"] == "Asha" and me["local"] and not me["owner"]
    again, other = Browser(b.site), Browser(b.site)
    say(again, "ASHA"), say(other, "Ben")
    assert again.me()["id"] == me["id"] != other.me()["id"]
    assert sorted(x.lower() for x in b.ask("GET", "/play/auth/names")[1]["names"]) == ["asha", "ben"]
    b.home.save(me["id"], {"id": "g", "played": 1, "variant": "standard", "mode": "bot", "result": "win", "data": {"moves": []}})
    b.home.cid, b.home.secret = CID, SECRET              # (Google is set up later: the games go along)
    assert b.sign_in("asha-google", "Asha G")["id"] == me["id"] and not b.me()["local"]
    assert len(b.ask("GET", "/play/me/games")[1]["games"]) == 1 and b.ask("GET", "/play/auth/names")[1] == {"names": ["Ben"]}
    assert other.sign_in("asha-google")["id"] == me["id"]        # (it has an account: Ben's stays Ben's)
    say(other, "Ben")
    assert other.me()["local"] and other.me()["id"] != me["id"]


def test_the_site_never_takes_just_a_name(site):
    b = Browser(site)
    assert b.ask("POST", "/play/auth/here", {"name": "Eve"}, {"Origin": f"http://127.0.0.1:{site.port}"})[0] in (404, 405)
    assert b.ask("GET", "/play/auth/names")[0] == 404


def test_client_from_the_environment_stays(monkeypatch, tmp_path):
    monkeypatch.setenv("GOOGLE_CLIENT_ID", CID)
    monkeypatch.setenv("GOOGLE_CLIENT_SECRET", SECRET)
    home = ACC.HomeAccounts(str(tmp_path))
    assert home.ready and home.cid == CID
    with pytest.raises(ValueError):
        home.set_client(REAL, "GOCSPX-a-secret")


def test_broken_setup_file_is_no_setup(monkeypatch, tmp_path):
    for k in ("GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"):
        monkeypatch.delenv(k, raising=False)
    for text in ("", "{", "[]", '{"client_id": "x"}', "null"):
        (tmp_path / "signin.json").write_text(text)
        assert not ACC.HomeAccounts(str(tmp_path)).ready


def test_game_inside_tabula_is_kept(inside):
    b = inside
    b.home.cid, b.home.secret = CID, SECRET
    me = b.sign_in("home", "Ravi")
    assert me["name"] == "Ravi" and me["photo"] == PHOTO

    async def play():
        r = _room(b)
        ws, friend = await _seat(b.site, b, r["code"], r["token"], name="Ravi"), await _seat(b.site, Browser(b.site), r["code"], name="Ben")
        await _until(ws, lambda m: m["ready"] and m["players"]["w"]["photo"])
        for who, u in ((ws, "f2f3"), (friend, "e7e5"), (ws, "g2g4"), (friend, "d8h4")):
            await who.send(json.dumps({"type": "move", "uci": u}))
            await _until(who, lambda m: m["moves"][-1:] == [u])
        g = (await _games(b, 1))["games"][0]
        await ws.close(), await friend.close()
        return g
    g = asyncio.run(play())
    assert g["result"] == "loss" and g["ply"] == 4 and g["players"] == {"w": "Ravi", "b": "Ben"}


def test_no_accounts_through_a_link(inside):
    with Served(PS.guest_app()) as b:
        assert b.ask("GET", "/play/info")[1]["account"] is False and b.ask("GET", "/play")[0] == 200
        assert b.ask("GET", "/play/me")[0] == 404 and b.ask("GET", "/play/auth/google")[0] == 404
        assert b.ask("POST", "/play/auth/setup", {}, {"Origin": f"http://127.0.0.1:{b.site.port}"})[0] == 404
