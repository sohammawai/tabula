"""The whole of Tabula on a link: a locked door in front of the server that serve.bat starts.

    python tabula.py share            only with the password
    python tabula.py share --open     for everybody (this is what Share Tabula.bat does)

Tabula itself keeps answering only this computer (127.0.0.1:8000). This is a second small server beside it, and the link
leads to that one. It passes everything on as it is: pages, engines, voices. So what a visitor sees is this very Tabula, with
its engines and its networks, for as long as this computer is on.

With the password one can do nearly everything you can. Left out are the things that belong to the computer itself: the API
keys, installing programs, the desktop app's options and quitting (SHUT). Open to everybody, whoever comes without the password is a
visitor and gets what engine/visitors.py names; the owner signs in at /share/owner.

The Play page of the link is a small server of its own in this process (engine/play_server.py, site_app), the same for everybody
who comes by the link: inside Tabula every visitor would count as the owner there.

The link comes from Tailscale Funnel when it is set up here (its address never changes), or else from Cloudflare's free quick
tunnels (a new address each time, shown only once it has really answered). The password is made once and kept in
data/share/password.txt; change it there. Whoever is signed in has to sign in again after that.
"""
from __future__ import annotations

import asyncio
import contextlib
import hashlib
import hmac
import html
import json
import os
import re
import secrets
import shutil
import ssl
import subprocess
import sys
import time
import urllib.parse
from typing import Optional

import aiohttp
import yarl
from aiohttp import web

from engine import visitors as VIS

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FOLDER = os.path.join(HERE, "data", "share")
PORT, HOME, PLAY_PORT = 8780, "http://127.0.0.1:8000", 8781
COOKIE, DAYS = "tabula_door", 30
LETTERS = "abcdefghjkmnpqrstuvwxyz23456789"          # (nothing that looks like something else)
MOST_BODY = 24 * 1024 * 1024
# (method, start of the path): what stays on this computer
SHUT = [("POST", "/api/champion/key"), ("POST", "/api/champion/pull"), ("POST", "/api/voice/install"), ("POST", "/api/app"), ("POST", "/play/auth/setup"),
        ("POST", "/play/link/start"), ("POST", "/play/link/stop"), ("POST", "/play/link/install")]
HOP = {"connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade", "host", "content-length",
       "accept-encoding", "content-encoding", "expect"}
WORDY = ("text/", "application/json", "application/javascript", "image/svg", "application/manifest")


def password(folder: str = FOLDER) -> str:
    """The password in the file, made the first time."""
    p = os.path.join(folder, "password.txt")
    with contextlib.suppress(OSError):
        with open(p, encoding="utf-8-sig") as f:
            s = f.read().strip()
        if len(s) >= 8:
            return s
    os.makedirs(folder, exist_ok=True)
    s = "-".join("".join(secrets.choice(LETTERS) for _ in range(4)) for _ in range(4))
    with open(p, "w", encoding="utf-8") as f:
        f.write(s + "\n")
    return s


class Door:
    def __init__(self, word: str, home: str = HOME, folder: str = FOLDER, open_: bool = False, play: Optional[str] = None):
        """`open_`: everybody may come in, as a visitor. `play`: the address of the link's own Play page (None: Tabula's)."""
        self.word, self.home, self.open, self.play = word, home.rstrip("/"), open_, play
        self.behind_cloudflare = False     # (only then is its header with the visitor's address to be believed)
        self.guests = VIS.Visitors(os.path.join(folder, "guests"), HERE)
        self.secret = self._secret(folder)
        self.wrong: dict = {}              # who -> [times of wrong passwords]
        self.http: Optional[aiohttp.ClientSession] = None
        self.sockets = set()

    @staticmethod
    def _secret(folder: str) -> bytes:
        p = os.path.join(folder, "secret.bin")
        with contextlib.suppress(OSError):
            with open(p, "rb") as f:
                b = f.read()
            if len(b) == 32:
                return b
        os.makedirs(folder, exist_ok=True)
        b = secrets.token_bytes(32)
        with open(p, "wb") as f:
            f.write(b)
        return b

    # ------------------------------------------------ who may come in
    def _seal(self, until: int) -> str:
        return hmac.new(self.secret, f"{until}:{self.word}".encode(), hashlib.sha256).hexdigest()       # (a new password ends every sign-in)

    def ticket(self) -> str:
        until = int(time.time()) + DAYS * 86400
        return f"{until}.{self._seal(until)}"

    def known(self, req: web.Request) -> bool:
        a, _, b = req.cookies.get(COOKIE, "").partition(".")
        return a.isascii() and a.isdigit() and len(a) < 12 and int(a) > time.time() and hmac.compare_digest(b.encode(), self._seal(int(a)).encode())

    def who(self, req: web.Request) -> str:
        return (self.behind_cloudflare and req.headers.get("CF-Connecting-IP")) or req.headers.get("X-Forwarded-For", "").split(",")[-1].strip() or req.remote or "?"

    def tired(self, who: str) -> int:
        """Seconds to wait before another password may be tried: after five wrong ones from one place, or sixty from anywhere."""
        now = time.time()
        self.wrong = {k: v for k, v in ((k, [t for t in v if now - t < 900]) for k, v in self.wrong.items()) if v}
        mine, every = self.wrong.get(who, []), [t for v in self.wrong.values() for t in v]
        if len(mine) >= 5:
            return int(mine[-5] + 900 - now) + 1
        return int(sorted(every)[-60] + 900 - now) + 1 if len(every) >= 60 else 0

    @staticmethod
    def ours(req: web.Request) -> bool:
        """Sent by our own page, not by another website in the same browser."""
        o = req.headers.get("Origin")
        return o is None or urllib.parse.urlsplit(o).netloc.lower() == req.host.lower()

    # ------------------------------------------------ the requests
    async def handle(self, req: web.Request) -> web.StreamResponse:
        if req.path == "/share/ping":
            return web.json_response({"door": "tabula"})
        sock = req.headers.get("Upgrade", "").lower() == "websocket"
        if (sock or req.method not in ("GET", "HEAD")) and not self.ours(req):
            return web.json_response({"error": "not allowed"}, status=403)
        if req.path == "/share/in" and req.method == "POST":
            return await self.sign_in(req)
        known = self.known(req)
        if req.path == "/share/owner":
            return web.Response(status=303, headers={"Location": "/", "Cache-Control": "no-store"}) if known else self.page(req)
        if not known and not self.open:
            if sock or req.path.startswith(("/api/", "/ws/", "/play/me", "/play/f/", "/static/")) or req.method not in ("GET", "HEAD"):
                return web.json_response({"error": "Sign in first: open the link again."}, status=401)
            return self.page(req)
        if req.path == "/share/out":
            r = web.Response(status=303, headers={"Location": "/", "Cache-Control": "no-store"})
            r.del_cookie(COOKIE, path="/")
            return r
        path = re.sub("/+", "/", urllib.parse.unquote(req.path)).rstrip("/").lower()
        if ".." in path or "\\" in path:
            return web.json_response({"error": "not found"}, status=404)
        if self.play and (path == "/play" or path.startswith("/play/")):
            return await self.to_play(req, sock)
        if not known:
            return await self.visitor(req, path or "/", sock)
        if any(req.method == m and (path == p or path.startswith(p + "/")) for m, p in SHUT):
            return web.json_response({"error": "This can only be done at the computer Tabula runs on."}, status=403)
        return await self.go(req, self.socket(req) if sock else self.pass_on(req))

    async def go(self, req: web.Request, job) -> web.StreamResponse:
        try:
            return await job
        except (aiohttp.ClientConnectorError, aiohttp.ServerDisconnectedError):
            if req.path.startswith("/api/"):
                return web.json_response({"error": "Tabula isn't running on its computer right now."}, status=502)
            return self.page(req, "Tabula isn't running on its computer right now. Try again in a minute.", 502, form=False)

    async def to_play(self, req: web.Request, sock: bool):
        """The link's own Play page. It is told where the visitor comes from, to keep out whoever was removed from the lobby."""
        h = {**self._headers(req), "X-Forwarded-For": self.who(req)}
        if not sock:
            return await self.go(req, self.pass_on(req, home=self.play, headers=h))
        with self.guests.count.one("play", self.who(req), VIS.PLAY) as room:
            return await self.go(req, self.socket(req, home=self.play, headers=h)) if room else web.json_response({"error": VIS.BUSY}, status=429)

    async def visitor(self, req: web.Request, path: str, sock: bool) -> web.StreamResponse:
        """Somebody without the password: what engine/visitors.py lets through."""
        G, who, me = self.guests, self.who(req), VIS.Visitors.name(req.cookies)
        if sock:
            most = VIS.SOCKETS.get(path)
            if most is None:
                return web.json_response({"error": VIS.YOURS}, status=403)
            with G.count.one(path, who, most) as room:
                if not room:
                    return web.json_response({"error": VIS.BUSY}, status=429)
                return await (self.idle(req) if path == "/ws/here" else self.go(req, self.socket(req, to=path, guest=True)))
        if req.method in ("GET", "HEAD") and (path in VIS.PAGES or path.startswith("/static/")):
            cookie = None
            if me is None and path in ("/", "/tv"):
                cookie = VIS.Visitors.new_name()
            return await self.go(req, self.pass_on(req, guest=cookie))
        if not path.startswith("/api/"):
            return web.json_response({"error": "not found"}, status=404)
        body = None
        if req.method in ("POST", "PUT"):
            most = VIS.MOST_TOUR if req.method == "PUT" else VIS.MOST_ASK
            raw = await req.content.read(most + 1) if (req.content_length or 0) <= most else b" " * (most + 1)
            while raw and len(raw) <= most and not req.content.at_eof():
                raw += await req.content.read(most + 1 - len(raw))
            if len(raw) > most:
                return web.json_response({"error": "too big"}, status=413)
            try:
                body = json.loads(raw or b"{}")
            except (ValueError, RecursionError):
                body = None
            if not isinstance(body, dict):
                return web.json_response({"error": "not json"}, status=400)
        with G.count.one("ask", who, VIS.ASKING) as room:
            if not room:
                return web.json_response({"error": VIS.BUSY}, status=429)
            try:
                got = await G.answer(req.method, path, req.query, body, me, who, self.ask)
                if got is None:
                    return await self.go(req, self.answer(req, path, body))
                return web.json_response(got[1], status=got[0], headers={"Cache-Control": "no-store"})
            except (aiohttp.ClientError, asyncio.TimeoutError):
                return web.json_response({"error": "Tabula isn't running on its computer right now."}, status=502)
            except (ValueError, TypeError, AttributeError, KeyError):
                return web.json_response({"error": "bad request"}, status=400)

    async def ask(self, method: str, path: str, body):
        """A question of the door's own to Tabula: (status, answer)."""
        async with self.http.request(method, self.home + path, json=body, timeout=aiohttp.ClientTimeout(total=90)) as r:
            j = await r.json(content_type=None)
            return r.status, j if isinstance(j, dict) else {}

    async def answer(self, req: web.Request, path: str, body) -> web.Response:
        """Tabula's answer to a visitor, whole, so that nothing in it gives the owner's folder away."""
        async with self.http.request(req.method, yarl.URL(self.home + path + ("?" + req.rel_url.raw_query_string if req.method == "GET" and req.query_string else ""), encoded=True),
                                     json=body, timeout=aiohttp.ClientTimeout(total=120, sock_connect=5)) as r:
            data, kind = await r.read(), r.headers.get("Content-Type", "application/json")
            if kind.startswith("application/json"):
                data = self.guests.clean(data)
            out = web.Response(body=data, status=r.status, headers={"Content-Type": kind, "Cache-Control": "no-store", **{k: v for k, v in r.headers.items() if k.lower().startswith("x-voice-")}})
            if len(data) > 900 and kind.startswith(WORDY):
                out.enable_compression()
            return out

    async def idle(self, req: web.Request) -> web.StreamResponse:
        """"This page is open", for a visitor: the desktop app counts only the owner's own pages."""
        ws = web.WebSocketResponse(heartbeat=25, max_msg_size=4096)
        await ws.prepare(req)
        self.sockets.add(ws)
        try:
            async for _ in ws:
                pass
        finally:
            self.sockets.discard(ws)
        return ws

    async def sign_in(self, req: web.Request):
        who = self.who(req)
        wait = self.tired(who)
        if wait:
            return self.page(req, f"Too many wrong passwords. Try again in {max(1, round(wait / 60))} min.", 429)
        if (req.content_length or 0) > 4096:
            return self.page(req, "That password is not right.", 403)
        given = str((await req.post()).get("password", "")).strip()
        if not hmac.compare_digest(given.encode(), self.word.encode()):
            self.wrong.setdefault(who, []).append(time.time())
            await asyncio.sleep(0.4)
            return self.page(req, "That password is not right.", 403)
        self.wrong.pop(who, None)
        r = web.Response(status=303, headers={"Location": "/", "Cache-Control": "no-store"})
        r.set_cookie(COOKIE, self.ticket(), max_age=DAYS * 86400, path="/", httponly=True, samesite="Lax", secure=req.headers.get("X-Forwarded-Proto") == "https")
        return r

    def _there(self, req: web.Request, home: Optional[str] = None) -> yarl.URL:
        return yarl.URL((home or self.home) + req.raw_path, encoded=True)          # (the address exactly as it came)

    def _headers(self, req: web.Request) -> dict:
        """What Tabula gets to see: the visitor's request, as if it had been made at this computer."""
        h = {k: v for k, v in req.headers.items() if k.lower() not in HOP and not k.lower().startswith(("cf-", "x-forwarded", "sec-websocket", "tailscale-", "x-real"))}
        jar = "; ".join(f"{k}={v}" for k, v in req.cookies.items() if k not in (COOKIE, VIS.COOKIE))
        h.pop("Cookie", None)
        if jar:
            h["Cookie"] = jar
        if "Origin" in h:
            h["Origin"] = self.home
        if "Referer" in h:
            h["Referer"] = self.home + urllib.parse.urlsplit(h["Referer"]).path
        return h

    async def pass_on(self, req: web.Request, home: Optional[str] = None, headers: Optional[dict] = None, guest: Optional[str] = None) -> web.StreamResponse:
        if (req.content_length or 0) > MOST_BODY:
            return web.json_response({"error": "too big"}, status=413)
        body = await req.read() if req.can_read_body else None
        async with self.http.request(req.method, self._there(req, home), headers=headers or self._headers(req), data=body, allow_redirects=False) as r:
            out = web.StreamResponse(status=r.status, reason=r.reason)
            for k, v in r.headers.items():
                if k.lower() not in HOP and k.lower() not in ("server", "date"):
                    out.headers.add(k, v.replace(home or self.home, "", 1) or "/" if k.lower() == "location" else v)
            out.headers["X-Robots-Tag"] = "noindex, nofollow"
            out.headers["Referrer-Policy"] = "same-origin"
            size = int(r.headers.get("Content-Length") or 0)
            if r.status == 200 and req.method == "GET" and size > 900 and r.content_type.startswith(WORDY) and "Range" not in req.headers:
                out.enable_compression()
                if r.headers.get("ETag"):                          # (what is squeezed is another form of the same file)
                    out.headers["ETag"] = "W/" + r.headers["ETag"].removeprefix("W/")
            elif size or r.status in (204, 304) or req.method == "HEAD":
                out.content_length = size if r.status not in (204, 304) else None
            if guest:
                out.set_cookie(VIS.COOKIE, guest, max_age=VIS.AGE, path="/", httponly=True, samesite="Lax", secure=req.headers.get("X-Forwarded-Proto") == "https")
            await out.prepare(req)
            async for part in r.content.iter_chunked(1 << 16):
                await out.write(part)
            await out.write_eof()
            return out

    async def socket(self, req: web.Request, home: Optional[str] = None, headers: Optional[dict] = None, to: str = "", guest: bool = False) -> web.StreamResponse:
        """`guest`: a visitor at one of the engines: what they send is looked through, and no search goes on for ever."""
        async with self.http.ws_connect(self.home + to if to else self._there(req, home), headers=headers or self._headers(req), max_msg_size=MOST_BODY) as up:
            down = web.WebSocketResponse(heartbeat=25, max_msg_size=MOST_BODY)       # (the beat keeps a quiet line open on the way)
            await down.prepare(req)
            self.sockets.add(down)

            dog = VIS.Watchdog(up.send_str) if guest and to == "/ws/engine" else None
            over = asyncio.get_running_loop().call_later(VIS.ENDLESS, lambda: asyncio.ensure_future(up.close())) if guest and to == "/ws/compare" else None

            async def carry(a, b):
                async for m in a:
                    if m.type == aiohttp.WSMsgType.TEXT:
                        text = m.data
                        if guest and a is down:
                            text = VIS.Visitors.order(to, text) if len(text) <= VIS.MOST_ASK else None
                            if text is None:
                                continue
                            if dog:
                                dog.asked(text)
                        elif dog:
                            dog.told(text)
                        await b.send_str(text)
                    elif m.type == aiohttp.WSMsgType.BINARY:
                        await b.send_bytes(m.data)
                    else:
                        break
            both = [asyncio.create_task(carry(down, up)), asyncio.create_task(carry(up, down))]
            try:
                await asyncio.wait(both, return_when=asyncio.FIRST_COMPLETED)
            finally:
                if dog:
                    dog.rest()
                if over:
                    over.cancel()
                for t in both:
                    t.cancel()
                await asyncio.gather(*both, return_exceptions=True)
                self.sockets.discard(down)
                code = up.close_code if up.closed and up.close_code and up.close_code not in (1005, 1006, 1015) else 1000
                with contextlib.suppress(Exception):
                    await down.close(code=code)
            return down

    def page(self, req, note: str = "", status: int = 200, form: bool = True):
        t = PAGE.replace("{what}", "Sign in as the owner of this Tabula." if self.open else "This Tabula is private.").replace("{note}", f'<p class="note" role="alert">{html.escape(note)}</p>' if note else "").replace("{form}", FORM if form else '<a class="go" href="/">Try again</a>')
        return web.Response(text=t, content_type="text/html", status=status, headers={
            "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "X-Frame-Options": "DENY",
            "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'"})

    # ------------------------------------------------ its life
    def app(self) -> web.Application:
        a = web.Application(client_max_size=MOST_BODY)

        async def life(_):
            self.http = aiohttp.ClientSession(auto_decompress=False, headers={"Accept-Encoding": "identity"}, cookie_jar=aiohttp.DummyCookieJar(), connector=aiohttp.TCPConnector(limit=0),
                                              timeout=aiohttp.ClientTimeout(total=None, sock_connect=5))
            yield
            for w in list(self.sockets):
                with contextlib.suppress(Exception):
                    await w.close(code=1001)
            await self.http.close()
        a.cleanup_ctx.append(life)
        a.router.add_route("*", "/{path:.*}", self.handle)
        return a


FORM = ('<form method="post" action="/share/in"><label for="p">Password</label><input id="p" name="password" type="password" autocomplete="current-password" autofocus required>'
        '<button class="go">Open Tabula</button></form>')
PAGE = """<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Tabula</title><style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;min-height:100dvh;display:grid;place-items:center;padding:20px;background:radial-gradient(90% 60% at 50% 0,#16233F,#0A1020 70%);color:#EDF1FB;font:16px/1.5 "Segoe UI",system-ui,sans-serif}
main{width:100%;max-width:360px;padding:30px 28px;border:1px solid #26324F;border-radius:18px;background:#111A30}i{display:grid;grid-template-columns:18px 18px;width:36px;margin-bottom:16px}i b{height:18px;background:#5B5136}i b:nth-child(3n+1){background:#F3C969}
h1{margin:0 0 4px;font-size:25px}p{margin:0 0 20px;color:#9AA8C7}.note{color:#FFB79E}label{display:block;margin-bottom:6px;font-weight:600;font-size:14px}input{width:100%;height:48px;padding:0 14px;border:1px solid #35456B;border-radius:11px;background:#0B1224;color:inherit;font:inherit}
input:focus-visible,.go:focus-visible{outline:2px solid #F3C969;outline-offset:2px}.go{display:block;width:100%;margin-top:14px;padding:13px;border:0;border-radius:11px;background:#F3C969;color:#1D1605;font:700 16px/1.2 "Segoe UI",system-ui,sans-serif;text-align:center;text-decoration:none;cursor:pointer}
</style></head><body><main><i aria-hidden="true"><b></b><b></b><b></b><b></b></i><h1>Tabula</h1><p>{what}</p>{note}{form}</main></body></html>"""


# ---------------------------------------------------------------- the link
QUIET = 0x08000000 if os.name == "nt" else 0


def _tailscale() -> Optional[str]:
    p = os.path.join(os.environ.get("ProgramFiles", r"C:\Program Files"), "Tailscale", "tailscale.exe")
    return p if os.path.isfile(p) else shutil.which("tailscale")


async def _run(*cmd, secs=25):
    p = await asyncio.create_subprocess_exec(*cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, creationflags=QUIET)
    try:
        out, _ = await asyncio.wait_for(p.communicate(), secs)
    except asyncio.TimeoutError:
        p.kill()
        return 1, "it took too long"
    return p.returncode, out.decode("utf-8", "replace")


async def _answers(host: str, by: Optional[str] = None) -> bool:
    """Whether the link really leads here from outside. The name is looked up away from this computer, whose own DNS would remember a
    "no such name" for a while. `by`: another name of the same place to connect through."""
    try:
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=9)) as s:
            async with s.get("https://1.1.1.1/dns-query", params={"name": host, "type": "A"}, headers={"Accept": "application/dns-json"}) as r:
                ips = [a["data"] for a in (await r.json(content_type=None)).get("Answer") or [] if a.get("type") == 1]
        if not ips:
            return False
        r, w = await asyncio.wait_for(asyncio.open_connection(ips[0], 443, ssl=ssl.create_default_context(), server_hostname=host), 9)
        w.write(f"GET /share/ping HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n".encode())
        got = await asyncio.wait_for(r.read(4000), 9)
        w.close()
        return b'"door"' in got
    except (OSError, ValueError, asyncio.TimeoutError, aiohttp.ClientError):
        return False


async def funnel(port: int, say) -> Optional[str]:
    """Tailscale Funnel: https://<this computer>.<your network>.ts.net, the same every time."""
    exe = _tailscale()
    if not exe:
        return None
    code, out = await _run(exe, "status", "--json")
    try:
        st = json.JSONDecoder().raw_decode(out[out.index("{"):])[0]          # (a warning can stand before or after it)
    except ValueError:
        st = {}
    if st.get("BackendState") != "Running":
        say("Tailscale is installed but not signed in. " + ("Open it from the Start menu, sign in, then start this again." if os.name == "nt" else "Sign in with:  sudo tailscale up"))
        return None
    host = str((st.get("Self") or {}).get("DNSName") or "").rstrip(".")
    if not host:
        return None
    # (while Funnel is not allowed yet, Tailscale names a page and waits until Enable has been pressed there)
    p = await asyncio.create_subprocess_exec(exe, "funnel", "--bg", str(port), stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, creationflags=QUIET)
    out, asked, end = "", False, time.monotonic() + 30
    try:
        while time.monotonic() < end:
            try:
                part = await asyncio.wait_for(p.stdout.read(4096), 2)
            except asyncio.TimeoutError:
                continue
            if not part:
                break
            out += part.decode("utf-8", "replace")
            link = re.search(r"https://login\.tailscale\.com/\S+(?=\s)", out)
            if link and not asked:
                asked, end = True, time.monotonic() + 1800
                say(f"Tailscale has to allow public links once. Open this page and press Enable; the rest goes on by itself:\n\n    {link.group(0)}\n")
        code = await asyncio.wait_for(p.wait(), 5)
    except asyncio.TimeoutError:
        code = 1
    finally:
        await _end(p)
    if code:
        say(f"Tailscale Funnel did not start: {out.strip()[-300:]}")
        return None
    say("Waiting for the Tailscale link to answer (the first time takes a few minutes) ...")
    for _ in range(100):
        if await _answers(host):
            return "https://" + host
        await asyncio.sleep(3)
    say("The Tailscale link has not answered in five minutes. It may still begin to work: https://" + host)
    return "https://" + host


async def quick(port: int, say, tries: int = 4):
    """A Cloudflare quick tunnel: (address, process), or (None, None) when none of the addresses it gives comes to life."""
    from engine.play_server import _cloudflared
    exe = _cloudflared()
    if not exe:
        say("cloudflared isn't installed. In Tabula: Play, With a friend, Create the game, Go online.")
        return None, None
    for n in range(1, tries + 1):
        say(f"Asking Cloudflare for a link (try {n} of {tries}) ...")
        p = await asyncio.create_subprocess_exec(exe, "tunnel", "--no-autoupdate", "--protocol", "http2" if n % 2 == 0 else "auto", "--url", f"http://127.0.0.1:{port}",
                                                 stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, creationflags=QUIET)
        host = asyncio.get_running_loop().create_future()

        async def read(p=p, host=host):
            async for line in p.stdout:
                m = re.search(rb"https://([a-z0-9-]+\.trycloudflare\.com)", line)
                if m and m.group(1) != b"api.trycloudflare.com" and not host.done():
                    host.set_result(m.group(1).decode())
            if not host.done():
                host.set_result(None)
        asyncio.create_task(read())
        with contextlib.suppress(asyncio.TimeoutError):
            h, end = await asyncio.wait_for(host, 25), time.monotonic() + 40
            while h and p.returncode is None and time.monotonic() < end:
                if await _answers(h):
                    return "https://" + h, p
                await asyncio.sleep(2.5)
        await _end(p)
    say("Cloudflare gave no link that works. Its free links are out of order now and then. Tailscale (free, with an address that stays) is the way that lasts: see README, The whole of Tabula on a link.")
    return None, None


async def _end(p):
    if p is not None and p.returncode is None:
        with contextlib.suppress(ProcessLookupError):
            p.terminate()
        with contextlib.suppress(asyncio.TimeoutError):
            await asyncio.wait_for(p.wait(), 5)


async def _alive(home: str) -> bool:
    try:
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=4)) as s, s.get(home + "/api/app") as r:
            return r.status == 200 and (await r.json()).get("name") == "Tabula"
    except (OSError, ValueError, AttributeError, asyncio.TimeoutError, aiohttp.ClientError):
        return False


def _awake(on: bool):
    """Windows stays awake while the link is up (the screen may still turn off)."""
    if os.name == "nt":
        import ctypes
        ctypes.windll.kernel32.SetThreadExecutionState(0x80000000 | (1 if on else 0))


async def _play_page(port: int):
    """The Play page for everybody who comes by the link: its server, or None when the port is in use."""
    import uvicorn
    from engine.play_server import site_app

    class Quiet(uvicorn.Server):
        def install_signal_handlers(self):
            pass

        @contextlib.contextmanager
        def capture_signals(self):
            yield
    srv = Quiet(uvicorn.Config(site_app(), host="127.0.0.1", port=port, log_level="error", ws_max_size=65536))

    async def serve():
        with contextlib.suppress(SystemExit):
            await srv.serve()
    task = asyncio.create_task(serve())
    while not srv.started and not task.done():
        await asyncio.sleep(0.05)
    return (srv, task) if srv.started else None


async def run(port: int = PORT, home: str = HOME, link: bool = True, open_: bool = False, play_port: int = PLAY_PORT, server_: bool = False):
    """`server_`: on a server (hosting/setup.sh): Tabula has a service of its own, and the link is tried for until it is there."""
    say = lambda s: print(s, flush=True)
    server = None
    while server_ and not await _alive(home):
        await asyncio.sleep(2)
    if not await _alive(home):
        say("Starting Tabula ...")
        server = subprocess.Popen([sys.executable, os.path.join(HERE, "tabula.py"), "serve"], cwd=HERE)
        for _ in range(120):
            await asyncio.sleep(1)
            if await _alive(home):
                break
            if server.poll() is not None:
                say("Tabula did not start. Try serve.bat to see why.")
                return
    play = await _play_page(play_port)
    if play is None:
        say(f"Port {play_port} is in use: Tabula is probably shared already, in another window.")
        return
    door = Door(password(), home, open_=open_, play=f"http://127.0.0.1:{play_port}")
    runner = web.AppRunner(door.app(), access_log=None)
    await runner.setup()
    try:
        await web.TCPSite(runner, "127.0.0.1", port).start()
    except OSError:
        say(f"Port {port} is in use: Tabula is probably shared already, in another window.")
        await runner.cleanup()
        return
    proc = None
    try:
        _awake(True)
        while link:
            url = await funnel(port, say)
            if not url and server_:
                await asyncio.sleep(20)
                continue
            if not url:
                url, proc = await quick(port, say)
            if not url:
                break
            door.behind_cloudflare = proc is not None
            with open(os.path.join(FOLDER, "link.txt"), "w", encoding="utf-8") as f:
                f.write(url + "\n")
            if open_:
                say(f"\n  Tabula is online, and anybody with the link can use it.\n\n  Link:      {url}\n\n  For you alone, to have your own games and settings there too:\n  Owner:     {url}/share/owner\n  Password:  {door.word}\n\n"
                    "  Keep this window open; close it to go offline.\n")
            else:
                say(f"\n  Tabula is online.\n\n  Link:      {url}\n  Password:  {door.word}\n\n  Give the password only to people you trust. Keep this window open; close it to go offline.\n")
            if proc is None:
                await asyncio.Event().wait()
            await proc.wait()
            say("The connection to Cloudflare ended. Getting a new link ...")
        if not link:
            await asyncio.Event().wait()
    finally:
        _awake(False)
        await _end(proc)
        with contextlib.suppress(OSError):
            os.remove(os.path.join(FOLDER, "link.txt"))
        if _tailscale() and link:
            with contextlib.suppress(Exception):
                await asyncio.shield(_run(_tailscale(), "funnel", "--https=443", "off", secs=6))
        await runner.cleanup()
        play[0].should_exit = play[0].force_exit = True
        with contextlib.suppress(asyncio.TimeoutError):
            await asyncio.wait_for(play[1], 5)
        if server is not None and server.poll() is None:
            server.terminate()


def main(port: int = PORT, link: bool = True, open_: bool = False, server: bool = False):
    with contextlib.suppress(KeyboardInterrupt):
        asyncio.run(run(port, link=link, open_=open_, play_port=port + 1, server_=server))
