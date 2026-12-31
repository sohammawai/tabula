"""The Tabula board as a part of the web site (play_site.py): the page at / and the files it needs.

It is the same page the PC version shows (static/index.html), with static/site/ added: there Stockfish runs in each
visitor's own browser, so this server only hands out files, and the smallest free one is enough. The features that need
the PC (the neural networks, commentary, "Why this move" and so on) are left out of the page.

Stockfish itself is not a part of Tabula and not in its repository. It is a separate program under the GPL ("Stockfish.js",
the official engine built for browsers); it is fetched when the site is built, checked against the numbers below, and
handed out as it is, with its licence and the way to its source code beside it (/stockfish/):

    python -m engine.site            fetch it (play_site.py also does this by itself when it is missing)
"""
from __future__ import annotations

import gzip
import hashlib
import json
import os
import re
import sys
import threading
import time
from typing import Optional

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse, Response

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
STATIC = os.path.join(ROOT, "static")
FISH = os.environ.get("TABULA_WEB_ENGINE") or os.path.join(ROOT, "tools", "stockfish-web")

# ---------------------------------------------------------------- the engine's files, exactly these
FISH_VERSION = "19.0.2"
FISH_SOURCE = f"https://github.com/nmrugg/stockfish.js/tree/v{FISH_VERSION}"
_REL = f"https://github.com/nmrugg/stockfish.js/releases/download/v{FISH_VERSION}/"
FISH_FILES = {          # name: (where from, SHA-256)
    "stockfish-19-lite-single.js": (_REL + "stockfish-19-lite-single.js", "2ecba87750dc4dbd47085c1975610980f0cedba87ebab2e47a91f43ba5c3404c"),
    "stockfish-19-lite-single.wasm": (_REL + "stockfish-19-lite-single.wasm", "ee4f115bdb2d32cadf96cada104a05b5ec257d7ad6f57582190b49bc71f096de"),
    "COPYING.txt": (f"https://raw.githubusercontent.com/nmrugg/stockfish.js/v{FISH_VERSION}/Copying.txt", "0b383d5a63da644f628d99c33976ea6487ed89aaa59f0b3257992deac1171e6b"),
}
FISH_ABOUT = f"""Stockfish {FISH_VERSION.split('.')[0]} for web browsers

These files are Stockfish.js {FISH_VERSION} (the "lite, single-threaded" build), a chess engine that runs in your own browser.
They are not a part of Tabula. Tabula only starts the engine and talks to it.

Stockfish is free software under the GNU General Public License, version 3: see COPYING.txt in this folder.
Its source code, for exactly this version:
  {FISH_SOURCE}

Stockfish: the Stockfish developers, https://stockfishchess.org
Stockfish.js: Chess.com and Nathan Rugg, https://github.com/nmrugg/stockfish.js
"""


def _sha(path: str) -> Optional[str]:
    try:
        with open(path, "rb") as f:
            return hashlib.sha256(f.read()).hexdigest()
    except OSError:
        return None


_GOOD: dict = {"at": None, "ok": False}


def ready() -> bool:
    """Are the engine's files here, unchanged? (Read once, and again only when a file changes.)"""
    try:
        at = tuple((os.path.getmtime(p), os.path.getsize(p)) for p in (os.path.join(FISH, n) for n in FISH_FILES))
    except OSError:
        _GOOD.update(at=None, ok=False)
        return False
    if _GOOD["at"] != at:
        _GOOD.update(ok=all(_sha(os.path.join(FISH, n)) == h for n, (_, h) in FISH_FILES.items()), at=at)
    return _GOOD["ok"]


def fetch(say=print) -> bool:
    """Bring the engine's files, whichever are missing or not as they should be. True when all of them are here."""
    import urllib.request
    os.makedirs(FISH, exist_ok=True)
    for name, (url, want) in FISH_FILES.items():
        path = os.path.join(FISH, name)
        if _sha(path) == want:
            continue
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "python"}), timeout=60) as r:
                data = r.read(8_000_000)
        except Exception as e:
            say(f"[site] {name} could not be fetched: {type(e).__name__}: {e}")
            return False
        if hashlib.sha256(data).hexdigest() != want:
            say(f"[site] {name} is not the file it should be: left alone")
            return False
        tmp = f"{path}.{os.getpid()}.tmp"
        with open(tmp, "wb") as f:
            f.write(data)
        os.replace(tmp, path)
        say(f"[site] {name}: {len(data):,} bytes")
    return ready()


def fetch_later(first: float = 10):
    """At start, when the build did not bring the engine: a few tries in the background. Until then / leads to the Play page.
    The first try has a few seconds before the site opens, so that whoever woke it up finds the board there."""
    if ready():
        return
    tried = threading.Event()

    def go():
        for wait in (0, 5, 30, 120, 600):
            time.sleep(wait)
            try:
                if fetch():
                    return
            except OSError as e:                      # (a full or read-only disk)
                print(f"[site] {e}")
            finally:
                tried.set()
    threading.Thread(target=go, name="stockfish-web", daemon=True).start()
    tried.wait(first)


# ---------------------------------------------------------------- the page
# Every script of static/index.html is on one of these lists (tests/test_site.py makes sure of it).
KEEP = ("chess.js", "piecelook.js", "pieces.js", "portraits.js", "beams.js", "features/brilcore.js", "features/audiokit.js", "app.js", "features/games.js", "features/hub.js", "features/brilliants.js",
        "features/alerts.js", "features/feedback.js", "features/playlink.js", "features/coach.js", "features/ladder.js", "features/progress.js",
        "features/trainer.js", "features/editor.js", "features/bots.js", "features/settings.js", "features/smooth.js", "features/palette.js",
        "features/thinking.js", "features/motion.js", "features/music.js", "features/soundstudio.js", "features/home.js", "features/light.js",
        "features/prism.js", "features/studio.js", "features/photo.js", "features/shell.js", "features/solid.js")
# only fetched when the look needs them (static/site/after.js)
LATER = ("features/stage3d.js", "features/crystal.js")
# these need the PC: its engines and networks, its files, your keys
AWAY = ("presence.js", "cardset.js", "voicebox.js", "boothvoice.js", "features/tournament.js", "features/tourcore.js", "features/tourney.js", "features/cardfx.js",
        "features/cards.js", "features/conquest.js", "features/booth.js", "features/variants.js", "features/variantboard.js", "features/why.js", "features/rated.js",
        "features/pressure.js", "features/future.js", "features/trails.js", "features/voices.js", "features/cat.js", "features/nemesis.js", "features/shadow.js",
        "features/novelty.js", "features/threecheck.js", "features/desktop.js", "features/importer.js", "features/deep.js", "features/power.js", "features/usage.js",
        "features/landscape.js")
AWAY_CSS = ("threecheck.css", "futures.css", "tourney.css", "power.css", "cardgames.css", "usage.css")
# fetched by a script under the script's own stamp: when one of them changes, the stamp has to change too
CARRIES = {"features/solid.js": ("board3d.js", "men3d.js", "men3d.bin")}
OWN = ("site/sacrifice.js", "site/engine.js", "site/site.js")       # before app.js
LAST = ("site/after.js",)                                            # after everything
FOLDERS = ("sounds/", "music/", "vision/", "fonts/", "vendor/")
EXTRA = ("icon.svg", "brilliants.json", "site/site.css", "features/prism-glsl.js", "board3d.js", "men3d.js", "men3d.bin")
TYPES = {".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".woff2": "font/woff2", ".ogg": "audio/ogg", ".mp3": "audio/mpeg",
         ".wav": "audio/wav", ".bin": "application/octet-stream", ".txt": "text/plain; charset=utf-8", ".wasm": "application/wasm", ".png": "image/png", ".webp": "image/webp"}
ABOUT = "Play chess against Stockfish at any strength, analyse your games and get every move reviewed, all in your browser. Free, nothing to install."

# A file that does not arrive (a telephone in a tunnel) would leave the page half built. Then it is loaded again: what has come
# stays in the browser, so only the missing part is asked for. After three times it says so and leaves the choice to you.
AGAIN = '''<script>function missing() {
  if (missing.on) return; missing.on = 1; var n = 3; try { n = +sessionStorage.getItem("tabula.again") || 0; sessionStorage.setItem("tabula.again", n < 3 ? n + 1 : 0); } catch (e) { /* no storage: ask at once */ }
  if (n < 3) { setTimeout(function () { location.reload(); }, 600 * Math.pow(3, n)); return; }
  addEventListener("load", function () { var d = document.createElement("div"); d.setAttribute("role", "alert"); d.style.cssText = "position:fixed;inset:0;z-index:99999;display:grid;place-content:center;justify-items:center;gap:18px;padding:24px;text-align:center;background:#12161f;color:#e8ecf5;font:17px/1.5 system-ui,sans-serif";
    d.innerHTML = '<b style="font-size:22px">Tabula did not load completely</b><span>Some of its files did not arrive. Check your connection, then try again.</span><button style="padding:12px 26px;border:0;border-radius:12px;background:#f3c969;color:#1e1504;font:600 16px system-ui,sans-serif;cursor:pointer">Try again</button>';
    d.querySelector("button").onclick = function () { location.reload(); }; document.body.appendChild(d); });
}</script>
'''

_SCRIPT = re.compile(r'^<script( type="module")? src="/static/([^"?]+)(\?[^"]*)?"></script>\n?', re.M)
_FONTS = re.compile(r'^<link rel="(?:preconnect|stylesheet)" href="https://fonts\.google.*\n', re.M)      # (only when chosen: features/settings.js)
_STYLE = re.compile(r'^<link rel="stylesheet" href="/static/([^"?]+)(\?[^"]*)?">\n?', re.M)


def _stamp(rel: str) -> str:
    """Goes on a file's address and changes with its contents, so that a browser may keep the file for good."""
    own = _sha(os.path.join(STATIC, *rel.split("/"))) or "0"
    if rel in CARRIES:
        own = hashlib.sha256("".join([own] + [_sha(os.path.join(STATIC, r)) or "0" for r in CARRIES[rel]]).encode()).hexdigest()
    return own[:10]


def build_page() -> str:
    with open(os.path.join(STATIC, "index.html"), encoding="utf-8") as f:
        html = f.read()
    tag = lambda rel, more="": f'<script src="/static/{rel}?v={_stamp(rel)}"{more} onerror="missing()"></script>\n'
    style = lambda rel: f'<link rel="stylesheet" href="/static/{rel}?v={_stamp(rel)}" onerror="missing()">\n'
    later = []

    def script(m):
        rel = m.group(2)
        if rel in LATER:                                  # (modules import each other by their full address: it stays as it is)
            later.append(f"/static/{rel}{m.group(3) or ''}")
            return ""
        if rel not in KEEP:
            return ""
        own = ""
        if rel == "app.js":
            js, wasm = (f"/stockfish/{n}?v={FISH_VERSION}" for n in list(FISH_FILES)[:2])
            size = os.path.getsize(os.path.join(FISH, list(FISH_FILES)[1]))
            own = "".join(tag(r) for r in OWN[:-1]) + tag(OWN[-1], f' data-engine="{js}" data-wasm="{wasm}" data-size="{size}" data-source="{FISH_SOURCE}" data-openings="/static/site/openings.json?v={_stamp_openings()}"')
        return own + tag(rel)
    html = _SCRIPT.sub(script, html)
    html = _STYLE.sub(lambda m: "" if m.group(1) in AWAY_CSS else style(m.group(1)), html)
    html = _FONTS.sub("", html).replace('<link rel="icon"', AGAIN + '<link rel="icon"', 1)
    html = html.replace("</head>", f'{style("site/site.css")}<meta name="description" content="{ABOUT}">\n'
                        f'<meta property="og:title" content="Tabula"><meta property="og:description" content="{ABOUT}">\n<meta name="theme-color" content="#12161f">\n</head>', 1)
    html = html.replace('class="room"', 'class="room site"', 1)
    names = " ".join(later)
    end = "".join(tag(r, f' data-later="{names}"') for r in LAST)
    return html.replace("</body>", end + "</body>", 1)


_NEWEST = [0.0, None]


def _newest():
    """When the page's files last changed: looked up every other second at most."""
    if _NEWEST[1] is None or time.monotonic() - _NEWEST[0] > 2:
        files = [os.path.join(STATIC, *r.split("/")) for r in ("index.html", "site/site.css") + KEEP + LATER + OWN + LAST + sum(CARRIES.values(), ())]
        files += [os.path.join(STATIC, n) for n in os.listdir(STATIC) if n.endswith(".css")] + [os.path.join(FISH, n) for n in FISH_FILES]
        _NEWEST[:] = [time.monotonic(), max(os.path.getmtime(p) for p in files)]
    return _NEWEST[1]


_OPENINGS: dict = {}


def _openings() -> bytes:
    """The openings the page names, in the words of server.py's /api/openings."""
    if not _OPENINGS:
        from engine.openings import all_openings
        _OPENINGS["data"] = json.dumps([{"name": n, "uci": [m.uci() for m in mv]} for n, mv in all_openings()], separators=(",", ":")).encode()
    return _OPENINGS["data"]


def _stamp_openings() -> str:
    return hashlib.sha256(_openings()).hexdigest()[:10]


# ---------------------------------------------------------------- handing the files out
# Text files are compressed once and kept in memory: the free server has a tenth of a processor.
_PACK: dict = {}
_LOCK = threading.Lock()


def _packed(key: str, at, make) -> bytes:
    with _LOCK:
        had = _PACK.get(key)
        if had is None or had[0] != at:
            had = _PACK[key] = (at, gzip.compress(make(), 7))
        return had[1]


def _send(request: Request, data: bytes, kind: str, headers: dict) -> Response:
    headers = {**headers, "Vary": "Accept-Encoding", "X-Content-Type-Options": "nosniff"}
    if "gzip" in request.headers.get("accept-encoding", ""):
        headers["Content-Encoding"] = "gzip"
    else:
        data = gzip.decompress(data)
    return Response(data, media_type=kind, headers=headers)


def allowed(rel: str) -> bool:
    """May this file of static/ be handed out? Only what the board page uses."""
    if rel in KEEP or rel in LATER or rel in OWN or rel in LAST or rel in EXTRA:
        return True
    if rel.endswith(".css"):
        return "/" not in rel and rel not in AWAY_CSS and rel != "tv.css"
    return rel.startswith(FOLDERS) and os.path.splitext(rel)[1] in TYPES


def _path(rel: str) -> Optional[str]:
    if "\\" in rel or "\0" in rel or any(p in ("", ".", "..") for p in rel.split("/")) or not allowed(rel):
        return None
    p = os.path.join(STATIC, *rel.split("/"))
    return p if os.path.isfile(p) else None


def attach(app: FastAPI):
    """The board at /, or the Play page there while the engine is not installed."""
    both = ["GET", "HEAD"]
    gone = lambda: JSONResponse({"error": "not found"}, status_code=404)

    @app.api_route("/", methods=both)
    def board(request: Request):
        if not ready():
            return RedirectResponse("/play")
        return _send(request, _packed("/", _newest(), lambda: build_page().encode()), "text/html; charset=utf-8", {"Cache-Control": "no-cache"})

    @app.api_route("/static/{rel:path}", methods=both)
    def static_file(rel: str, request: Request):
        keep = {"Cache-Control": "public, max-age=31536000, immutable" if "v" in request.query_params else "public, max-age=86400"}
        if rel == "site/openings.json":
            return _send(request, _packed(rel, 0, _openings), "application/json", keep)
        p = _path(rel)
        if p is None:
            return gone()
        ext = os.path.splitext(rel)[1]
        if ext in (".js", ".css", ".svg", ".json", ".txt"):
            return _send(request, _packed(rel, os.path.getmtime(p), lambda: open(p, "rb").read()), TYPES[ext], keep)
        return FileResponse(p, media_type=TYPES[ext], headers=keep)

    @app.api_route("/stockfish/{name}", methods=both)
    def fish_file(name: str, request: Request):
        if name not in FISH_FILES or not ready():
            return gone()
        p = os.path.join(FISH, name)
        return _send(request, _packed("/stockfish/" + name, os.path.getmtime(p), lambda: open(p, "rb").read()), TYPES[os.path.splitext(name)[1]],
                     {"Cache-Control": "public, max-age=31536000, immutable" if "v" in request.query_params else "public, max-age=86400"})

    @app.api_route("/stockfish/", methods=both)
    def fish_about():
        links = "".join(f'<li><a href="/stockfish/{n}">{n}</a></li>' for n in FISH_FILES)
        text = re.sub(r"(https://[^\s,]+)", r'<a href="\1">\1</a>', FISH_ABOUT)
        return HTMLResponse(f'<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Stockfish for web browsers</title>'
                            f'<body style="font:16px/1.6 system-ui;max-width:46em;margin:2em auto;padding:0 1em"><pre style="white-space:pre-wrap;font:inherit">{text}</pre><ul>{links}</ul></body></html>')


if __name__ == "__main__":
    # an unfinished build is no reason to keep the whole site offline: the Play page works without the engine
    print("[site] Stockfish for browsers: " + ("ready" if fetch() else "missing, the site will try again when it starts"))
    sys.exit(0)
