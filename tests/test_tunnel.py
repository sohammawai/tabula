"""The link for a friend (engine/play_server.py): shown only once it works, another address when it doesn't. No internet
needed: a small script stands in for cloudflared.

    .venv\\Scripts\\python -m pytest -q tests/test_tunnel.py
"""
import itertools
import os
import sys
import time

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from engine import play_server as PS


@pytest.fixture
def tun(monkeypatch):
    n = itertools.count(1)
    monkeypatch.setattr(PS, "_cloudflared", lambda: sys.executable)          # (as if it were installed)
    monkeypatch.setattr(PS, "_tunnel_command", lambda: [sys.executable, "-uc", f"import time; print('INF |  https://try-{next(n)}.trycloudflare.com  |'); time.sleep(60)"])
    monkeypatch.setattr(PS, "PATIENCE", 0.5)
    yield monkeypatch
    PS._stop_tunnel()


def until(test, secs=15):
    end = time.time() + secs
    while time.time() < end:
        if test(PS._link()):
            return PS._link()
        time.sleep(0.02)
    raise AssertionError(PS._link())


def test_shown_only_once_it_works(tun):
    ok = []
    tun.setattr(PS, "PATIENCE", 20)
    tun.setattr(PS, "_reach", lambda h: bool(ok))
    PS._start_tunnel()
    until(lambda k: PS._TUN["url"])
    k = PS._link()
    assert k["url"] is None and k["starting"] and not k["again"]
    PS._TUN["since"] -= 60                        # (time alone never makes it ready)
    assert PS._link()["url"] is None
    ok.append(1)
    assert until(lambda k: k["url"])["url"] == "https://try-1.trycloudflare.com"


def test_another_address_when_the_first_is_dead(tun):
    tun.setattr(PS, "_reach", lambda h: h.startswith("try-2."))
    PS._start_tunnel()
    first = PS._TUN["proc"]
    k = until(lambda k: k["url"])
    assert k["url"] == "https://try-2.trycloudflare.com" and k["again"] and not k["error"] and first.poll() is not None


def test_says_so_when_none_works_and_can_start_again(tun):
    tun.setattr(PS, "_reach", lambda h: False)
    PS._start_tunnel()
    k = until(lambda k: k["error"])
    assert "none of them works" in k["error"] and not k["starting"] and k["url"] is None and PS._TUN["proc"] is None
    tun.setattr(PS, "_reach", lambda h: True)
    PS._start_tunnel()
    k = until(lambda k: k["url"])
    assert k["url"] == "https://try-4.trycloudflare.com" and not k["error"] and not k["again"]


def test_stopped_while_waiting(tun):
    tun.setattr(PS, "_reach", lambda h: False)
    PS._start_tunnel()
    until(lambda k: PS._TUN["url"])
    p = PS._TUN["proc"]
    PS._stop_tunnel()
    time.sleep(1)
    k = PS._link()
    assert p.poll() is not None and not k["starting"] and not k["url"] and not k["error"] and PS._TUN["proc"] is None
