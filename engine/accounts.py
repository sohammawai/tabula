"""Accounts for the Play page: sign in with Google, and what is kept for the player who does.

Signing in is optional. Someone who does keeps their finished games, results and settings; everyone else plays as before.
The site (play_site.py) has accounts for every device. Inside Tabula they are kept on this computer (data/play), and a name is
all it takes: no password, because whoever sits at the computer can open the files anyway. Google can be used there too, once the page
has been given a client of your own. A friend coming through your link has none.

  Google    the authorization code flow with PKCE, state and nonce. The code is exchanged here, server to server, so the
            identity comes straight from Google over HTTPS. Asked for: the name and the picture, not the e-mail address.
  session   a random token in an HttpOnly cookie; the database holds only its SHA-256
  owner     whoever signs in through "I own this site" with an address in OWNER_EMAIL. Only then is the e-mail address asked
            for, and only its fingerprint is kept. The owner sees and manages who is online (engine/hall.py)
  database  Postgres when DATABASE_URL is set (Neon's free plan, for example), otherwise a file on this computer

Settings of the site, all from the environment: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, DATABASE_URL, OWNER_EMAIL (several with
commas), and PUBLIC_URL for an address of your own (Render tells its own address). Without the first two the page simply has no sign-in. PUT_ONLINE.md has the steps.
"""
from __future__ import annotations

import asyncio
import base64
import contextlib
import hashlib
import json
import os
import re
import secrets
import sqlite3
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Optional

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, RedirectResponse

from engine import ratings as RT

AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
ISSUERS = ("https://accounts.google.com", "accounts.google.com")
LOCAL = ("127.0.0.1", "localhost", "::1")
STAY = 90 * 86400                  # a session lasts this long after the last visits (seconds)
MOST_GAMES = 2000                  # for each player; the oldest make way
MOST_SETTINGS = 16384              # bytes
PAGE = 20
HERE = "here:"                     # in place of Google's number, for somebody who signed in on this computer with a name
NO_STORE = {"Cache-Control": "no-store"}
FOLDER = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "play")

TABLES = (
    "CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, google TEXT NOT NULL UNIQUE, name TEXT NOT NULL, photo TEXT NOT NULL, "
    "settings TEXT NOT NULL DEFAULT '', settings_at BIGINT NOT NULL DEFAULT 0, created BIGINT NOT NULL, seen BIGINT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, uid TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, ends BIGINT NOT NULL)",
    "CREATE INDEX IF NOT EXISTS sessions_uid ON sessions (uid)",
    "CREATE TABLE IF NOT EXISTS games (uid TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, id TEXT NOT NULL, played BIGINT NOT NULL, "
    "variant TEXT NOT NULL, mode TEXT NOT NULL, result TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (uid, id))",
    "CREATE INDEX IF NOT EXISTS games_played ON games (uid, played)",
    "CREATE TABLE IF NOT EXISTS owners (uid TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, email TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS removed (mark TEXT PRIMARY KEY, batch TEXT NOT NULL, name TEXT NOT NULL, ends BIGINT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS site (name TEXT PRIMARY KEY, value TEXT NOT NULL)",
    *RT.TABLES,
)


# ================================================================ the database
class Store:
    """The same few statements for Postgres and for a file (SQLite). Every call may block: use a thread from async code."""

    def __init__(self, url: str = "", path: str = ""):
        self.pg = url.startswith(("postgres://", "postgresql://"))
        self.url, self.path = url, path
        self.lock = threading.RLock()
        self.db = None
        self.made = False

    def _open(self):
        with self.lock:
            if self.db is None:
                if self.pg:
                    from psycopg_pool import ConnectionPool
                    # (a free database sleeps: connections are checked before use, and none is kept for long. No prepared
                    #  statements, because the address may lead to a pooler)
                    self.db = ConnectionPool(self.url, min_size=0, max_size=4, timeout=12, max_idle=120, open=True,
                                             check=ConnectionPool.check_connection, kwargs={"prepare_threshold": None, "connect_timeout": 10})
                else:
                    os.makedirs(os.path.dirname(os.path.abspath(self.path)), exist_ok=True)
                    self.db = sqlite3.connect(self.path, check_same_thread=False, isolation_level=None)
                    self.db.execute("PRAGMA foreign_keys = ON")
                    self.db.execute("PRAGMA journal_mode = WAL")
            if not self.made:
                with self._tx() as run:
                    for t in TABLES:
                        run(t)
                self.made = True

    @contextlib.contextmanager
    def _tx(self):
        if self.pg:
            with self.db.connection() as c:                 # (commits at the end, rolls back on an error)
                def run(sql, args=()):
                    cur = c.execute(sql.replace("?", "%s"), args or None)
                    return cur.fetchall() if cur.description else cur.rowcount
                yield run
        else:
            with self.lock:
                def run(sql, args=()):
                    cur = self.db.execute(sql, args)
                    return cur.fetchall() if cur.description else cur.rowcount
                self.db.execute("BEGIN IMMEDIATE")
                try:
                    yield run
                except BaseException:
                    self.db.execute("ROLLBACK")
                    raise
                self.db.execute("COMMIT")

    @contextlib.contextmanager
    def tx(self):
        self._open()
        with self._tx() as run:
            yield run

    def close(self):
        with self.lock:
            db, self.db = self.db, None
            if db is not None:
                with contextlib.suppress(Exception):
                    db.close()


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _email(address) -> str:
    """The fingerprint of an e-mail address. (Gmail takes no notice of dots and capitals, so neither does this.)"""
    a = str(address or "").strip().lower()
    user, at, host = a.partition("@")
    if not user or not at or "." not in host:
        return ""
    return _hash(f"{user.replace('.', '')}@gmail.com" if host in ("gmail.com", "googlemail.com") else a)


def _photo(url) -> str:
    """Google's address of the player's picture, or nothing: other players' browsers load it, so no other host will do."""
    u = str(url or "")
    try:
        host = urllib.parse.urlsplit(u).hostname or ""
    except ValueError:
        return ""
    return u if len(u) < 600 and u.startswith("https://") and host.endswith(".googleusercontent.com") and not re.search(r"[\s\"'<>\\]", u) else ""


class Accounts:
    def __init__(self, cid: str, secret: str, store: Store, base: str = "", owners=()):
        self.cid, self.secret, self.store = cid, secret, store
        self.owners = {x for x in map(_email, owners) if x}
        self.base = base.rstrip("/")                         # the address people reach the site at; "" on your own computer
        self.engine = lambda variant: False                  # whether an installed engine plays the bots here (play_server.py)
        self.counted = False                                 # the games from before there were ratings

    @contextlib.contextmanager
    def _rated(self):
        """A transaction that sees everybody's rating."""
        if not self.counted:
            with self.store.tx() as run:
                n = RT.past(run, self.engine)
            self.counted = True
            if n:
                print(f"[play] ratings: {n} earlier games counted", flush=True)
        with self.store.tx() as run:
            yield run

    @property
    def ready(self) -> bool:
        return bool(self.cid and self.secret)

    # ------------------------------------------------ players and their sessions
    def enter(self, google: str, name: str, photo: str, owner: str = "") -> str:
        """The player with this Google identity, made at the first visit. Returns the token of a new session.
        `owner`: the fingerprint of an address that Google has confirmed and that is one of the owner's."""
        now, token = int(time.time()), secrets.token_urlsafe(32)
        with self.store.tx() as run:
            run("INSERT INTO users (id, google, name, photo, created, seen) VALUES (?, ?, ?, ?, ?, ?) "
                "ON CONFLICT (google) DO UPDATE SET name = excluded.name, photo = excluded.photo, seen = excluded.seen",
                (secrets.token_hex(12), google, name, photo, now, now))
            uid = run("SELECT id FROM users WHERE google = ?", (google,))[0][0]
            if owner in self.owners:
                run("INSERT INTO owners (uid, email) VALUES (?, ?) ON CONFLICT (uid) DO UPDATE SET email = excluded.email", (uid, owner))
            run("DELETE FROM sessions WHERE ends < ?", (now,))
            run("INSERT INTO sessions (hash, uid, ends) VALUES (?, ?, ?)", (_hash(token), uid, now + STAY))
        return token

    def who(self, token: Optional[str]) -> Optional[dict]:
        if not token or len(token) > 100:
            return None
        now = int(time.time())
        with self._rated() as run:
            r = run("SELECT u.id, u.name, u.photo, u.settings, u.settings_at, s.ends, u.google, o.email FROM sessions s JOIN users u ON u.id = s.uid "
                    "LEFT JOIN owners o ON o.uid = u.id WHERE s.hash = ? AND s.ends > ?", (_hash(token), now))
            elo = RT.now(run, r[0][0]) if r else None
        if not r:
            return None
        # (mark: the Google account, for the list of removed people. It stays the same when an account is deleted and made again)
        return {**dict(zip(("id", "name", "photo", "settings", "settings_at", "ends"), r[0])), "mark": "u:" + _hash(r[0][6])[:32], "owner": r[0][7] in self.owners, "local": r[0][6].startswith(HERE), "elo": RT.shown(elo)}

    def renew(self, token: str) -> None:
        now = int(time.time())
        with self.store.tx() as run:
            run("UPDATE sessions SET ends = ? WHERE hash = ?", (now + STAY, _hash(token)))

    def leave(self, token: Optional[str]) -> None:
        if token:
            with self.store.tx() as run:
                run("DELETE FROM sessions WHERE hash = ?", (_hash(token),))

    def forget(self, uid: str) -> None:
        """Delete the player and everything kept for them."""
        with self.store.tx() as run:
            for sql in ("DELETE FROM elo WHERE uid = ?", "DELETE FROM games WHERE uid = ?", "DELETE FROM sessions WHERE uid = ?", "DELETE FROM owners WHERE uid = ?", "DELETE FROM users WHERE id = ?"):
                run(sql, (uid,))

    def set_settings(self, uid: str, text: str) -> int:
        at = int(time.time() * 1000)
        with self.store.tx() as run:
            run("UPDATE users SET settings = ?, settings_at = ? WHERE id = ?", (text, at, uid))
        return at

    # ------------------------------------------------ the owner's lists (engine/hall.py)
    def hall(self):
        """The lobby's switches, and who has been removed."""
        now = int(time.time())
        with self.store.tx() as run:
            run("DELETE FROM removed WHERE ends > 0 AND ends < ?", (now,))
            kept = run("SELECT value FROM site WHERE name = 'hall'")
            return json.loads(kept[0][0]) if kept else {}, [tuple(r) for r in run("SELECT mark, batch, name, ends FROM removed")]

    def hall_keep(self, switches: dict) -> None:
        with self.store.tx() as run:
            run("INSERT INTO site (name, value) VALUES ('hall', ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value", (json.dumps(switches),))

    def hall_remove(self, rows) -> None:
        with self.store.tx() as run:
            for r in rows:
                run("INSERT INTO removed (mark, batch, name, ends) VALUES (?, ?, ?, ?) ON CONFLICT (mark) DO UPDATE SET batch = excluded.batch, name = excluded.name, ends = excluded.ends", r)

    def hall_restore(self, batch: str) -> None:
        with self.store.tx() as run:
            run("DELETE FROM removed WHERE batch = ?", (batch,))

    # ------------------------------------------------ games
    def save(self, uid: str, g: dict) -> None:
        with self.store.tx() as run:
            if not run("SELECT 1 FROM users WHERE id = ?", (uid,)):
                return                                       # (the account was deleted during the game)
            run("INSERT INTO games (uid, id, played, variant, mode, result, data) VALUES (?, ?, ?, ?, ?, ?, ?) "
                "ON CONFLICT (uid, id) DO UPDATE SET played = excluded.played, result = excluded.result, data = excluded.data",
                (uid, g["id"], g["played"], g["variant"], g["mode"], g["result"], json.dumps(g["data"], separators=(",", ":"))))
            run("DELETE FROM games WHERE uid = ? AND id IN (SELECT id FROM games WHERE uid = ? ORDER BY played DESC, id DESC LIMIT 1000 OFFSET ?)", (uid, uid, MOST_GAMES))

    def rate(self, g: dict, sides) -> dict:
        """A finished game counts for the players' ratings (engine/ratings.py)."""
        with self._rated() as run:
            return RT.add(run, g["id"], g["played"], g["variant"], sides)

    def unrate(self, uid: str, gid: str) -> Optional[dict]:
        with self._rated() as run:
            RT.undo(run, uid, gid)
            return RT.shown(RT.now(run, uid))

    def drop(self, uid: str, gid: str) -> None:
        with self.store.tx() as run:
            run("DELETE FROM games WHERE uid = ? AND id = ?", (uid, gid))

    def games(self, uid: str, skip: int = 0) -> dict:
        with self._rated() as run:
            elo = RT.story(run, uid)
            rows = run("SELECT id, played, variant, mode, result, data FROM games WHERE uid = ? ORDER BY played DESC, id DESC LIMIT ? OFFSET ?", (uid, PAGE + 1, skip))
            count = {r: int(n) for r, n in run("SELECT result, COUNT(*) FROM games WHERE uid = ? GROUP BY result", (uid,))}
        out = []
        for gid, played, variant, mode, result, data in rows[:PAGE]:
            d = json.loads(data)
            out.append({"id": gid, "played": played, "variant": variant, "mode": mode, "result": result, "you": d.get("you"), "players": d.get("players"), "ply": len(d.get("moves") or []), **({"elo": elo["by"][gid]} if gid in elo["by"] else {})})
        return {"games": out, "more": len(rows) > PAGE, "count": {k: count.get(k, 0) for k in ("win", "loss", "draw", "local")}, **({} if skip else {"rating": {k: v for k, v in elo.items() if k != "by"}})}

    def game(self, uid: str, gid: str) -> Optional[dict]:
        with self.store.tx() as run:
            r = run("SELECT played, variant, mode, result, data FROM games WHERE uid = ? AND id = ?", (uid, gid))
        return {"id": gid, "played": r[0][0], "variant": r[0][1], "mode": r[0][2], "result": r[0][3], **json.loads(r[0][4])} if r else None

    # ------------------------------------------------ Google
    def exchange(self, code: str, verifier: str, redirect: str, nonce: str) -> dict:
        """The code from Google's page, turned into who it is. Raises ValueError when anything doesn't fit."""
        body = urllib.parse.urlencode({"code": code, "client_id": self.cid, "client_secret": self.secret, "redirect_uri": redirect,
                                       "grant_type": "authorization_code", "code_verifier": verifier}).encode()
        try:
            with urllib.request.urlopen(urllib.request.Request(TOKEN_URL, data=body, headers={"Accept": "application/json"}), timeout=15) as r:
                got = json.loads(r.read(200_000))
        except urllib.error.HTTPError as e:
            why = ""
            with contextlib.suppress(Exception):
                why = str(json.loads(e.read(20_000)).get("error", ""))[:80]
            raise ValueError(f"Google answered {e.code} {why}".strip()) from None
        except (OSError, ValueError) as e:
            raise ValueError(f"Google could not be reached ({type(e).__name__})") from None
        try:
            part = got["id_token"].split(".")[1]
            c = json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))
        except Exception:
            raise ValueError("Google's answer could not be read") from None
        # The token came from Google itself over HTTPS, in answer to our secret, so its signature adds nothing; what it says is checked.
        if c.get("iss") not in ISSUERS or c.get("aud") != self.cid or not c.get("sub") or not secrets.compare_digest(str(c.get("nonce", "")), nonce):
            raise ValueError("Google's answer was not meant for this sign-in")
        if not isinstance(c.get("exp"), (int, float)) or c["exp"] < time.time() - 60:
            raise ValueError("Google's answer has expired")
        return c

    # ------------------------------------------------ cookies and addresses
    def origin(self, request) -> Optional[str]:
        """The site's own address. Never taken from what a visitor sends, except on your own computer."""
        if self.base:
            return self.base
        return f"{request.url.scheme}://{request.url.netloc}" if request.url.hostname in LOCAL else None

    def _name(self, what: str) -> str:
        return ("__Host-" if self.base.startswith("https://") else "") + "tabula_" + what

    def put(self, resp, what: str, value: str, age: int) -> None:
        resp.set_cookie(self._name(what), value, max_age=age, path="/", httponly=True, samesite="lax", secure=self.base.startswith("https://"))

    def token(self, conn) -> Optional[str]:
        return conn.cookies.get(self._name("session"))

    def own(self, conn) -> bool:
        """Sent by our own page (a browser names the page a request comes from)."""
        o = conn.headers.get("origin")
        if o is None:
            return True
        if self.base:
            return o == self.base
        return urllib.parse.urlsplit(o).netloc == conn.headers.get("host") and conn.url.hostname in LOCAL


class HomeAccounts(Accounts):
    """The accounts inside Tabula, on your own computer: a name is enough. For Google, the client is typed in on the page,
    once, and kept in a file beside the accounts; GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET take its place when they are set."""

    def __init__(self, folder: str = FOLDER):
        self.file = os.path.join(folder, "signin.json")
        cid, secret = (os.environ.get(k, "").strip() for k in ("GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"))
        self.fixed = bool(cid and secret)
        if not self.fixed:
            cid = secret = ""
            with contextlib.suppress(OSError, ValueError, KeyError, TypeError):
                with open(self.file, encoding="utf-8") as f:
                    d = json.load(f)
                cid, secret = str(d["client_id"]), str(d["client_secret"])
        super().__init__(cid, secret, Store(path=os.path.join(folder, "accounts.db")))

    # ------------------------------------------------ a name, and no more
    def names(self) -> list:
        """Who has signed in here with a name, the last one first."""
        with self.store.tx() as run:
            return [r[0] for r in run("SELECT name FROM users WHERE google LIKE ? ORDER BY seen DESC, name LIMIT 12", (HERE + "%",))]

    def enter_here(self, name: str) -> str:
        """The same name is the same person, however it is written. Returns the token of a new session."""
        from engine.online import clean
        name = clean(name, 20)
        if not name:
            raise ValueError("Type a name first.")
        return self.enter(HERE + name.casefold(), name, "")

    def adopt(self, token: Optional[str], google: str) -> None:
        """Somebody signed in with a name connects Google: their games go along, unless this Google account has its own."""
        u = self.who(token)
        if u and u["local"]:
            with self.store.tx() as run:
                if not run("SELECT 1 FROM users WHERE google = ?", (google,)):
                    run("UPDATE users SET google = ? WHERE id = ?", (google, u["id"]))

    def set_client(self, cid: str, secret: str) -> None:
        """Raises ValueError with what to tell the person."""
        cid, secret = str(cid or "").strip(), str(secret or "").strip()
        if self.fixed:
            raise ValueError("The Google client is set outside Tabula, in GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.")
        if not re.fullmatch(r"[0-9A-Za-z_-]{6,120}\.apps\.googleusercontent\.com", cid):
            raise ValueError("The client ID should end in .apps.googleusercontent.com.")
        if not re.fullmatch(r"[\x21-\x7e]{10,200}", secret):
            raise ValueError("The client secret doesn't look right. Copy it again from Google.")
        os.makedirs(os.path.dirname(self.file), exist_ok=True)
        with open(self.file + ".new", "w", encoding="utf-8") as f:
            json.dump({"client_id": cid, "client_secret": secret}, f)
        os.replace(self.file + ".new", self.file)
        self.cid, self.secret = cid, secret


def from_env() -> Optional[Accounts]:
    """The accounts this server has been set up for, or None (and why, in the log)."""
    env = lambda k: os.environ.get(k, "").strip()
    cid, secret, url = env("GOOGLE_CLIENT_ID"), env("GOOGLE_CLIENT_SECRET"), env("DATABASE_URL")
    if not cid or not secret:
        print("[play] sign-in is off: GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not set", flush=True)
        return None
    if url and not url.startswith(("postgres://", "postgresql://")):
        print("[play] sign-in is off: DATABASE_URL must begin with postgresql://", flush=True)
        return None
    if not url and env("RENDER"):
        print("[play] sign-in is off: DATABASE_URL is not set, and files on this host don't last", flush=True)
        return None
    return Accounts(cid, secret, Store(url, os.path.join(FOLDER, "accounts.db")), env("PUBLIC_URL") or env("RENDER_EXTERNAL_URL"),
                    re.split(r"[\s,;]+", env("OWNER_EMAIL")))


# ================================================================ the pages' side
def _next(path: Optional[str]) -> str:
    """Where to go after signing in: a place on the Play page, never another site."""
    p = str(path or "")
    return p if re.fullmatch(r"/play(\?[A-Za-z0-9=&_%.~+-]{0,300})?", p) else "/play"


def _public(u: dict) -> dict:
    return {"id": u["id"], "name": u["name"], "photo": u["photo"], "owner": u["owner"], "local": u["local"], "elo": u["elo"]}


def attach(app: FastAPI, acc: Accounts) -> None:
    def bad(text: str, status: int):
        return JSONResponse({"error": text}, status_code=status, headers=NO_STORE)

    async def user(request: Request):
        """(player, None) or (None, the answer to give)."""
        if request.method != "GET" and not acc.own(request):
            return None, bad("Not from this page.", 403)
        try:
            u = await asyncio.to_thread(acc.who, acc.token(request))
        except Exception as e:
            print(f"[play] accounts: {type(e).__name__}: {e}", flush=True)
            return None, bad("Your account can't be reached right now.", 503)
        return (u, None) if u else (None, bad("You are signed out.", 401))

    async def ask(fn, *args):
        """A question to the database: (answer, None) or (None, the answer to give)."""
        try:
            return await asyncio.to_thread(fn, *args), None
        except Exception as e:
            print(f"[play] accounts: {type(e).__name__}: {e}", flush=True)
            return None, bad("Your account can't be reached right now.", 503)

    if isinstance(acc, HomeAccounts):
        def ours(request: Request) -> bool:
            """From the page itself, on this computer."""
            return request.url.hostname in LOCAL and request.headers.get("origin") is not None and acc.own(request)

        @app.get("/play/auth/names")
        async def names(request: Request):
            if request.url.hostname not in LOCAL:
                return bad("Not from this page.", 403)
            n, no = await ask(acc.names)
            return no or JSONResponse({"names": n}, headers=NO_STORE)

        @app.post("/play/auth/here")
        async def sign_in_here(request: Request):
            """Sign in with a name."""
            if not ours(request):
                return bad("Not from this page.", 403)
            body = b""
            async for part in request.stream():
                body += part
                if len(body) > 1024:
                    return bad("This name is too long.", 413)
            try:
                name = json.loads(body)["name"]
                if not isinstance(name, str):
                    raise TypeError
                token = await asyncio.to_thread(acc.enter_here, name)
            except (KeyError, TypeError, ValueError) as e:
                return bad(str(e) if type(e) is ValueError else "Type a name first.", 400)
            except Exception as e:
                print(f"[play] accounts: {type(e).__name__}: {e}", flush=True)
                return bad("Accounts can't be opened on this computer right now.", 503)
            r = JSONResponse({"ok": True}, headers=NO_STORE)
            acc.put(r, "session", token, STAY)
            return r

        @app.post("/play/auth/setup")
        async def setup(request: Request):
            """The Google client, typed in on the page."""
            if not ours(request):
                return bad("Not from this page.", 403)
            body = b""
            async for part in request.stream():
                body += part
                if len(body) > 4096:
                    return bad("Too much to keep.", 413)
            try:
                d = json.loads(body)
                await asyncio.to_thread(acc.set_client, d.get("client_id"), d.get("client_secret"))
            except (ValueError, AttributeError) as e:
                return bad("Not a Google client." if isinstance(e, (json.JSONDecodeError, AttributeError)) else str(e), 400)
            except OSError as e:
                print(f"[play] sign-in setup: {type(e).__name__}: {e}", flush=True)
                return bad("It could not be saved on this computer.", 500)
            return JSONResponse({"ok": True}, headers=NO_STORE)

    @app.get("/play/auth/google")
    def sign_in(request: Request, next: str = "/play", role: str = ""):
        """`role`: "owner" also asks Google for the e-mail address, to compare it with OWNER_EMAIL."""
        owner = role == "owner" and bool(acc.owners)
        base = acc.origin(request)
        if base is None or not acc.ready:
            return RedirectResponse("/play#signin=failed", 303, headers=NO_STORE)
        if acc.base and request.headers.get("host") != urllib.parse.urlsplit(acc.base).netloc:
            # (the cookie below must be set for the address Google returns to)
            return RedirectResponse(f"{acc.base}/play/auth/google?{urllib.parse.urlencode({'next': _next(next), **({'role': 'owner'} if owner else {})})}", 303, headers=NO_STORE)
        state, nonce, verifier = (secrets.token_urlsafe(32) for _ in range(3))
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
        q = {"client_id": acc.cid, "redirect_uri": f"{base}/play/auth/callback", "response_type": "code", "scope": "openid profile email" if owner else "openid profile", "state": state, "nonce": nonce,
             "code_challenge": challenge, "code_challenge_method": "S256", "prompt": "select_account"}
        r = RedirectResponse(f"{AUTH_URL}?{urllib.parse.urlencode(q)}", 303, headers=NO_STORE)
        acc.put(r, "signin", base64.urlsafe_b64encode(json.dumps([state, nonce, verifier, _next(next), owner]).encode()).decode().rstrip("="), 900)
        return r

    @app.get("/play/auth/callback")
    def signed_in(request: Request, code: str = "", state: str = "", error: str = ""):
        goto, how, token = "/play", "failed", None
        try:
            raw = request.cookies.get(acc._name("signin"), "")
            want, nonce, verifier, goto, owner = json.loads(base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4)))
            goto = _next(goto)
            if not state or not secrets.compare_digest(want.encode(), state.encode()):
                raise ValueError("another sign-in")
            if error:
                how = "cancelled" if error == "access_denied" else "failed"
                raise ValueError(f"Google said {error[:60]}")
            c = acc.exchange(code, verifier, f"{acc.origin(request)}/play/auth/callback", nonce)
            from engine.online import clean
            proof = _email(c.get("email")) if owner and c.get("email_verified") is True else ""
            proof = proof if proof in acc.owners else ""
            if isinstance(acc, HomeAccounts):
                acc.adopt(acc.token(request), str(c["sub"]))
            token = acc.enter(str(c["sub"]), clean(c.get("given_name") or c.get("name"), 20) or "Player", _photo(c.get("picture")), proof)
            how = ("owner" if proof else "notowner") if owner else "done"
        except Exception as e:
            how = how if how == "cancelled" else "failed"
            if how != "cancelled":
                print(f"[play] sign-in: {type(e).__name__}: {e}", flush=True)
        r = RedirectResponse(f"{goto}#signin={how}", 303, headers=NO_STORE)
        acc.put(r, "signin", "", 0)
        if token:
            acc.put(r, "session", token, STAY)
        return r

    @app.post("/play/auth/out")
    async def sign_out(request: Request):
        if not acc.own(request):
            return bad("Not from this page.", 403)
        _, no = await ask(acc.leave, acc.token(request))
        if no:
            return no
        r = JSONResponse({"ok": True}, headers=NO_STORE)
        acc.put(r, "session", "", 0)
        return r

    @app.get("/play/me")
    async def me(request: Request):
        """Who is signed in, with their settings. {"user": null} for a guest: that is no error."""
        if not acc.token(request):
            return JSONResponse({"user": None}, headers=NO_STORE)
        u, no = await user(request)
        if no:
            if no.status_code != 401:
                return no
            r = JSONResponse({"user": None}, headers=NO_STORE)
            acc.put(r, "session", "", 0)
            return r
        r = JSONResponse({"user": _public(u), "settings": json.loads(u["settings"]) if u["settings"] else None, "at": u["settings_at"]}, headers=NO_STORE)
        if u["ends"] - time.time() < STAY / 2:
            _, late = await ask(acc.renew, acc.token(request))
            if not late:
                acc.put(r, "session", acc.token(request), STAY)
        return r

    @app.put("/play/me/settings")
    async def put_settings(request: Request):
        u, no = await user(request)
        if no:
            return no
        body = b""
        async for part in request.stream():
            body += part
            if len(body) > MOST_SETTINGS:
                return bad("Too much to keep.", 413)
        try:
            d = json.loads(body)
        except ValueError:
            d = None
        if not isinstance(d, dict):
            return bad("Not settings.", 400)
        # (sent for the player who was signed in when they changed: another tab may have switched accounts since)
        if d.pop("for", u["id"]) != u["id"]:
            return bad("Another player is signed in.", 409)
        at, no = await ask(acc.set_settings, u["id"], json.dumps(d, separators=(",", ":")))
        return no or JSONResponse({"at": at}, headers=NO_STORE)

    @app.get("/play/me/games")
    async def my_games(request: Request, skip: int = 0):
        u, no = await user(request)
        if no:
            return no
        g, no = await ask(acc.games, u["id"], max(0, min(MOST_GAMES, skip)))
        return no or JSONResponse(g, headers=NO_STORE)

    @app.get("/play/me/games/{gid}")
    async def my_game(request: Request, gid: str):
        u, no = await user(request)
        if no:
            return no
        g, no = await ask(acc.game, u["id"], gid)
        return no or (JSONResponse(g, headers=NO_STORE) if g else bad("This game isn't in your account.", 404))

    @app.delete("/play/me/games/{gid}")
    async def drop_game(request: Request, gid: str):
        u, no = await user(request)
        if no:
            return no
        _, no = await ask(acc.drop, u["id"], gid)
        return no or JSONResponse({"ok": True}, headers=NO_STORE)

    @app.delete("/play/me")
    async def delete_me(request: Request):
        u, no = await user(request)
        if no:
            return no
        _, no = await ask(acc.forget, u["id"])
        if no:
            return no
        r = JSONResponse({"ok": True}, headers=NO_STORE)
        acc.put(r, "session", "", 0)
        return r


# ================================================================ the referee's side: finished games
def record(room, colour: str) -> dict:
    """A finished game as its player will find it again."""
    w = room.result["winner"]
    more = {"cards": room.game.record()} if room.game.kind == "spell" else {}            # (what the review of a card game needs: both hands, every card and every move)
    return {"id": f"{room.code}-{int(room.created)}-{room.games}", "played": int(time.time()), "variant": room.variant, "mode": room.mode,
            "result": "local" if room.mode == "local" else "draw" if w is None else "win" if w == colour else "loss",
            "data": {"you": "both" if room.mode == "local" else colour, "winner": w, "why": room.result["why"], "level": room.level if room.mode == "bot" else None, "tc": room.tc,
                     "start": room.game.start_fen, "moves": list(room.game.moves), "players": {c: s["name"] for c, s in room.seats.items()}, **more}}


class Keeper:
    """Saves each finished game for the players who are signed in, once, in the background: the game never waits for it.
    A result that is taken back is taken out again."""

    def __init__(self, acc: Accounts):
        self.acc = acc
        self.tasks = set()
        self.told = None                                     # called with (room, {account: rating}) when a game has changed ratings

    def _later(self, room, fn, *args, then=None):
        lock = room.__dict__.setdefault("save_lock", asyncio.Lock())

        async def go():
            async with lock:                                 # (in the order they were asked)
                for wait in (0, 2, 10, 30):
                    await asyncio.sleep(wait)
                    try:
                        r = await asyncio.to_thread(fn, *args)
                        break
                    except Exception as e:
                        print(f"[play] saving a game: {type(e).__name__}: {e}", flush=True)
                else:
                    return
            if then:
                await then(r)
        t = asyncio.create_task(go())
        self.tasks.add(t)
        t.add_done_callback(self.tasks.discard)

    def look(self, room) -> None:
        """Called whenever a room has changed."""
        kept = room.__dict__.setdefault("kept", {})          # (game number, player) -> the game's id
        self._look_elo(room)
        if room.result is None:
            for k in [k for k in kept if k[0] == room.games]:
                self._later(room, self.acc.drop, k[1], kept.pop(k))
            return
        if len(room.game.moves) < 2:
            return
        for colour, seat in room.seats.items():
            u = seat.get("user")
            if u and u["keep"] and (room.games, u["id"]) not in kept:
                g = record(room, colour)
                kept[(room.games, u["id"])] = g["id"]
                self._later(room, self.acc.save, u["id"], g)

    def _look_elo(self, room) -> None:
        """Ratings: a finished game counts once, and no longer when its result is taken back."""
        if room.mode == "local":
            return
        n, users = room.games, {c: s.get("user") for c, s in room.seats.items()}
        want, done = room.__dict__.setdefault("rated", {}), room.__dict__.setdefault("counted", {})
        if room.result is None:
            if len(room.game.moves) >= 2:                    # (whether a game counts is settled when it begins: switching it off can't save a lost one)
                for u in users.values():
                    if u:
                        want.setdefault((n, u["id"]), u["rated"])
            for k in [k for k in done if k[0] == n]:
                gid = done.pop(k)
                room.elo.pop(k[1], None)

                async def back(r, uid=k[1]):
                    await self._tell_elo(room, {uid: r})
                self._later(room, self.acc.unrate, k[1], gid, then=back)
            return
        if len(room.game.moves) < 2 or (users["w"] and users["b"] and users["w"]["id"] == users["b"]["id"]):
            return                                           # (nobody wins points from themselves)
        sides, g = [], None
        for c, u in users.items():
            if not u or (n, u["id"]) in done or not want.setdefault((n, u["id"]), u["rated"]):
                continue
            g, foe = record(room, c), users["b" if c == "w" else "w"]
            bot = room.mode == "bot"
            sides.append({"uid": u["id"], "score": RT.SCORE[g["result"]], "foe": RT.bot(room.level, not room.bot_here) if bot else foe["id"] if foe else RT.START,
                          "share": 100 if bot or foe else 50, "held": bot and room.helped(c)})
            done[(n, u["id"])] = g["id"]
        if sides:
            async def counted(r):
                if room.games == n and room.result:
                    room.elo = {**room.elo, **{uid: [round(a), round(b), *([1] if s["held"] else [])] for s in sides for uid, (a, b, _) in r.items() if uid == s["uid"]}}
                await self._tell_elo(room, {uid: RT.shown({"elo": b, "n": k}) for uid, (_, b, k) in r.items()})
            self._later(room, self.acc.rate, g, sides, then=counted)

    async def _tell_elo(self, room, elo: dict) -> None:
        for s in room.seats.values():
            if s.get("user") and s["user"]["id"] in elo:
                s["user"]["elo"] = elo[s["user"]["id"]]
        if self.told and elo:
            await self.told(room, elo)

    async def sit(self, room, ws, token: Optional[str], hello: dict) -> bool:
        """The player behind this connection, put on their seat. True if the seat now looks different to the others."""
        cookie = self.acc.token(ws) if self.acc.own(ws) else None
        u = None
        if cookie:
            try:
                u = await asyncio.to_thread(self.acc.who, cookie)
            except Exception as e:
                print(f"[play] accounts: {type(e).__name__}: {e}", flush=True)
                return False
        if u and ws in room.conns:
            room.conns[ws].update(account=u["mark"], owner=u["owner"])
        new = {"id": u["id"], "photo": u["photo"] if hello.get("photo") else "", "keep": bool(hello.get("keep", True)),
               "mark": u["mark"], "elo": u["elo"], "rated": bool(hello.get("rated", True))} if u else None
        seats = [s for s in room.seats.values() if token and s["token"] == token]
        changed = any(s.get("user") != new for s in seats)
        for s in seats:
            s["user"] = new
        return changed

    async def close(self):
        """The server is stopping: a moment for the games still being saved."""
        if self.tasks:
            await asyncio.wait(list(self.tasks), timeout=8)
        await asyncio.to_thread(self.acc.store.close)
