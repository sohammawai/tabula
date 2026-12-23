"""The Tabula board as a web site (engine/site.py, static/site/): the page it makes of static/index.html, which files it hands out
and which not, what happens without the browsers' engine, and that Python and the browser come to the same answers.

    .venv\\Scripts\\python -m pytest -q tests/test_site.py
"""
import gzip
import hashlib
import json
import os
import random
import re
import shutil
import subprocess
import threading
import time

import chess
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from engine import brilliant as B, clockman as CM, site
from engine.openings import all_openings

HERE = os.path.dirname(os.path.abspath(__file__))
FAKE = {"stockfish-19-lite-single.js": b"/* not the engine */\n" * 40, "stockfish-19-lite-single.wasm": b"\0asm" + bytes(900), "COPYING.txt": b"GNU GENERAL PUBLIC LICENSE\n" * 30}


@pytest.fixture
def fish(tmp_path, monkeypatch):
    """Stand-ins for the engine's files, so that these tests need no download."""
    for n, data in FAKE.items():
        (tmp_path / n).write_bytes(data)
    monkeypatch.setattr(site, "FISH", str(tmp_path))
    monkeypatch.setattr(site, "FISH_FILES", {n: ("https://example.invalid/" + n, hashlib.sha256(d).hexdigest()) for n, d in FAKE.items()})
    for memory in (site._PACK, site._OPENINGS):
        monkeypatch.setattr(site, "_PACK" if memory is site._PACK else "_OPENINGS", {})
    monkeypatch.setattr(site, "_GOOD", {"at": None, "ok": False})
    monkeypatch.setattr(site, "_NEWEST", [0.0, None])
    return tmp_path


@pytest.fixture
def web(fish):
    app = FastAPI()
    site.attach(app)
    return TestClient(app, follow_redirects=False)


def _index():
    with open(os.path.join(site.STATIC, "index.html"), encoding="utf-8") as f:
        return f.read()


# ---------------------------------------------------------------- the page
def test_every_script_has_a_place():
    """A new feature file has to be put on a list: does the web version keep it, fetch it later, or leave it to the PC?"""
    lists = {"KEEP": site.KEEP, "LATER": site.LATER, "AWAY": site.AWAY}
    scripts = [m.group(2) for m in site._SCRIPT.finditer(_index())]
    assert len(scripts) == len(re.findall(r"<script[^>]*\ssrc=", _index())), "a script tag in index.html that engine/site.py doesn't recognise"
    for s in scripts:
        assert sum(s in names for names in lists.values()) == 1, f"{s} is on none or several of KEEP, LATER and AWAY in engine/site.py"
    for name, names in {**lists, "OWN": site.OWN, "LAST": site.LAST, "EXTRA": site.EXTRA, "AWAY_CSS": site.AWAY_CSS}.items():
        for n in names:
            assert os.path.isfile(os.path.join(site.STATIC, *n.split("/"))), f"{name} names {n}, which is not in static/"
    for name, names in lists.items():
        assert not [n for n in names if n not in scripts], f"{name} names scripts that index.html no longer has"
    assert set(site.AWAY_CSS) <= {m.group(1) for m in site._STYLE.finditer(_index())}


def test_the_page(web):
    r = web.get("/")
    page = r.text
    assert r.status_code == 200 and r.headers["cache-control"] == "no-cache"
    order = re.findall(r'<script src="/static/([^"?]+)\?v=([0-9a-f]{10})"[^>]* onerror="missing\(\)"></script>', page)
    names = [n for n, _ in order]
    assert set(names) == set(site.KEEP + site.OWN + site.LAST) and len(names) == len(set(names))
    assert names.index("site/sacrifice.js") < names.index("site/engine.js") < names.index("site/site.js") < names.index("app.js") and names[-1] == "site/after.js"
    assert page.index("function missing()") < page.index("onerror=")                    # the rescue is there before the first file is asked for
    assert not [n for n in site.AWAY + site.AWAY_CSS if f"/{n}" in page]
    assert 'class="room site"' in page and "fonts.googleapis.com" not in page and f'data-size="{len(FAKE["stockfish-19-lite-single.wasm"])}"' in page
    for path in re.findall(r'(?:src|href)="(/(?:static|stockfish)/[^"]+)"', page) + re.findall(r'data-(?:engine|wasm|openings)="([^"]+)"', page) + re.search(r'data-later="([^"]+)"', page).group(1).split():
        q = web.get(path)
        assert q.status_code == 200 and ("immutable" in q.headers["cache-control"]) == ("?v=" in path), path          # (kept for good only under an address that changes)


def test_a_changed_file_gets_a_new_address(web, monkeypatch, tmp_path):
    before = dict(re.findall(r'/static/([^"?]+)\?v=([0-9a-f]{10})"', web.get("/").text))
    copy = tmp_path / "static"
    shutil.copytree(site.STATIC, copy, ignore=shutil.ignore_patterns("sounds", "music", "vision", "online"))
    with open(copy / "app.js", "a", encoding="utf-8") as f:
        f.write("\n// changed\n")
    monkeypatch.setattr(site, "STATIC", str(copy)); monkeypatch.setattr(site, "_NEWEST", [0.0, None])
    after = dict(re.findall(r'/static/([^"?]+)\?v=([0-9a-f]{10})"', web.get("/").text))
    assert [n for n in before if after[n] != before[n]] == ["app.js"]


# ---------------------------------------------------------------- the files
@pytest.mark.parametrize("path", [
    "features/why.js", "features/voices.js", "presence.js", "threecheck.css", "tv.css", "tv.html", "index.html", "online/online.js", "site/site.txt", "nothing.js",
    "../server.py", "..%2fserver.py", "%2e%2e/engine/site.py", "sounds/../../README.md", "sounds/%2e%2e/%2e%2e/data/champion_keys.json", "sounds//box_33_m.ogg", "music/CREDITS.md",
    "..%5cserver.py", "app.js%00", "C:/Windows/win.ini", "", "features", "features/"])
def test_other_files_stay_shut(web, path):
    assert web.get("/static/" + path).status_code == 404


def test_what_it_hands_out(web):
    small = web.get("/static/app.js", headers={"accept-encoding": "gzip"}); plain = web.get("/static/app.js", headers={"accept-encoding": "identity"})
    with open(os.path.join(site.STATIC, "app.js"), "rb") as f:
        text = f.read()
    assert small.content == plain.content == text and small.headers["content-encoding"] == "gzip" and "content-encoding" not in plain.headers
    assert int(small.headers["content-length"]) < len(text) / 3 and plain.headers["vary"] == "Accept-Encoding" and "immutable" not in plain.headers["cache-control"]
    assert web.get("/static/sounds/box_33_m.ogg").headers["content-type"] == "audio/ogg" and web.head("/static/app.js").status_code == 200
    got = web.get("/static/site/openings.json").json()
    assert got == [{"name": n, "uci": [m.uci() for m in mv]} for n, mv in all_openings()] and len(got) > 40


def test_the_engine_and_its_licence(web):
    for n, data in FAKE.items():
        r = web.get("/stockfish/" + n)
        assert r.status_code == 200 and r.content == data
    assert web.get("/stockfish/stockfish-19-lite-single.wasm").headers["content-type"] == "application/wasm"
    about = web.get("/stockfish/").text
    assert "GNU General Public License" in about and site.FISH_SOURCE in about and "/stockfish/COPYING.txt" in about
    assert web.get("/stockfish/other.js").status_code == 404 and web.get("/stockfish/..%2f..%2fserver.py").status_code == 404


@pytest.mark.parametrize("harm", ["gone", "changed"])
def test_without_the_engine(web, fish, harm):
    """Missing, or not the file it should be: the Play page then stands at /, and nothing is handed out as Stockfish."""
    p = fish / "stockfish-19-lite-single.js"
    p.unlink() if harm == "gone" else p.write_bytes(b"something else")
    r = web.get("/")
    assert r.status_code == 307 and r.headers["location"] == "/play" and web.get("/stockfish/stockfish-19-lite-single.js").status_code == 404


def test_a_wrong_download_is_refused(fish, monkeypatch):
    import urllib.request
    (fish / "COPYING.txt").unlink(); said = []

    class Answer:
        def __init__(self, data): self.data = data
        def __enter__(self): return self
        def __exit__(self, *a): pass
        def read(self, n): return self.data
    monkeypatch.setattr(urllib.request, "urlopen", lambda req, timeout: Answer(b"not the licence"))
    assert site.fetch(said.append) is False and not (fish / "COPYING.txt").exists() and "not the file it should be" in said[-1]
    monkeypatch.setattr(urllib.request, "urlopen", lambda req, timeout: Answer(FAKE["COPYING.txt"]))
    assert site.fetch(said.append) is True and sorted(os.listdir(fish)) == sorted(FAKE)


def test_a_build_without_the_engine(web, fish, monkeypatch):
    """Then the site fetches it when it starts, and whoever woke it up finds the board; a slow line doesn't hold it up for long."""
    (fish / "COPYING.txt").unlink()
    assert web.get("/").status_code == 307

    def bring(say=print):
        time.sleep(0.2)
        (fish / "COPYING.txt").write_bytes(FAKE["COPYING.txt"])
        return site.ready()
    monkeypatch.setattr(site, "fetch", bring)
    site.fetch_later()
    assert web.get("/").status_code == 200
    (fish / "COPYING.txt").unlink()
    done = threading.Event()

    def slow(say=print):
        done.wait(5)
        return True
    monkeypatch.setattr(site, "fetch", slow)
    t = time.monotonic()
    site.fetch_later(first=0.1)
    assert time.monotonic() - t < 1
    done.set()

    def full(say=print):
        raise OSError("no space left")
    monkeypatch.setattr(site, "fetch", full)
    t = time.monotonic()
    site.fetch_later()                                # a disk that can't be written to: the site starts all the same
    assert time.monotonic() - t < 1


def test_the_whole_site(fish):
    """play_site.py: the board, the Play page and what it says about itself, side by side."""
    import play_site
    with TestClient(play_site.app, follow_redirects=False) as c:
        assert c.get("/").status_code == 200 and c.get("/play").status_code == 200 and c.get("/healthz").status_code == 200
        info = c.get("/play/info").json()
        assert info["where"] == "site" and info["board"] is True
        assert c.get("/api/status").status_code == 404 and c.get("/data/champion_keys.json").status_code == 404


# ---------------------------------------------------------------- the same answers in Python and in the browser
def _positions(n):
    rnd = random.Random(5); book = all_openings(); out = []
    for k in range(n):
        b = chess.Board()
        for m in rnd.choice(book)[1][:rnd.randint(0, 12)]:
            b.push(m)
        for _ in range(rnd.randint(0, 70)):
            ms = list(b.legal_moves)
            if not ms:
                break
            caps = [m for m in ms if b.is_capture(m)]
            b.push(rnd.choice(caps if caps and rnd.random() < .25 else ms))
        if b.is_game_over():
            b.pop()
        if k % 4 == 0:                               # a piece goes out and back, twice: positions repeat
            for _ in range(2):
                for _side in range(2):
                    q = [m for m in b.legal_moves if not b.is_capture(m) and b.piece_type_at(m.from_square) in (2, 3, 4, 5)]
                    if q:
                        b.push(q[0])
                for _side in range(2):
                    last = b.move_stack[-2] if len(b.move_stack) > 1 else None
                    back = [m for m in b.legal_moves if last and m.from_square == last.to_square and m.to_square == last.from_square]
                    if back:
                        b.push(back[0])
            if b.is_game_over():
                continue
        pvs = []
        for _ in range(3):
            c, pv = b.copy(), []
            for _ in range(7):
                ms = list(c.legal_moves)
                if not ms:
                    break
                m = rnd.choice([x for x in ms if c.is_capture(x)] or ms) if rnd.random() < .5 else rnd.choice(ms)
                pv.append(m.uci()); c.push(m)
            pvs.append(pv)
        clocks = [dict(time=round(rnd.choice([.5, 2, 3.5, 8, 30, 60, 180, 600, 1800]) * rnd.uniform(.6, 1.4), 2), inc=rnd.choice([0, 0, 1, 2, 5, 10]), opp=rnd.choice([None, 5, 60, 300]),
                       lag=rnd.choice([0, 0, .1, .5]), boost=rnd.choice([1, 1, 1.5, 2.5])) for _ in range(6)]
        out.append((b, dict(fen=chess.STARTING_FEN, moves=[m.uci() for m in b.move_stack], pvs=pvs, clocks=clocks)))
    return out


def _repeating(b):
    out = []
    for m in list(b.legal_moves):
        b.push(m)
        if b.is_repetition(2):
            out.append(m.uci())
        b.pop()
    return sorted(out)


@pytest.mark.skipif(not shutil.which("node"), reason="Node.js is not installed")
def test_python_and_the_browser_agree():
    """How long a bot thinks (engine/clockman.py), which moves repeat a position, and what counts as a sacrifice (engine/brilliant.py)."""
    tests = _positions(80)
    r = subprocess.run(["node", os.path.join(HERE, "site_parity.js")], input=json.dumps([t for _, t in tests]), capture_output=True, text=True, timeout=60)
    assert r.returncode == 0, r.stderr
    got = json.loads(r.stdout)
    assert len(got) == len(tests) > 60 and any(g["repeats"] for g in got) and any(g["sacrifices"] for g in got) and any(any(g["upcoming"]) for g in got)
    for (b, t), g in zip(tests, got):
        at = b.fen()
        assert g["legal"] == sorted(m.uci() for m in b.legal_moves) and g["same"] is True and g["playable"] is True, at
        assert g["difficulty"] == pytest.approx(CM.difficulty(b), abs=1e-9), at
        for c, p in zip(t["clocks"], g["plans"]):
            q = CM.plan(c["time"], c["inc"], opp_left=c["opp"], board=b, boost=c["boost"], lag=c["lag"], natural=False)
            assert p == pytest.approx([q["target"], q["cap"], q["min"]], abs=0.00051), (at, c)
        assert g["repeats"] == _repeating(b), at
        assert g["amounts"] == {m.uci(): B.sacrifice_amount(b, m) for m in b.legal_moves}, at
        mine, theirs = sorted(m.uci() for m in B.sacrifices(b)), sorted(g["sacrifices"])
        assert mine == theirs or min(len(mine), len(theirs)) >= 12, at                # (from twelve on, each side may keep other ones)
        for k, pv in enumerate(t["pvs"]):
            ms = [chess.Move.from_uci(u) for u in pv]
            assert g["upcoming"][k] == B.upcoming_sacrifice(b, ms) and g["left"][k] == B.material_left(b, ms, 4), (at, pv)
