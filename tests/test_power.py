"""Settings > Performance (engine/power.py): what each level allows, and the gate background work waits at."""
import os
import sys
import threading

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from engine import power as P   # noqa: E402


def test_levels_only_ever_allow_more(monkeypatch):
    monkeypatch.setattr(os, "cpu_count", lambda: 18)
    plans = [P.plan(l) for l in range(0, 101, 5)]
    for a, b in zip(plans, plans[1:]):
        assert b["cpus"] >= a["cpus"] and b["threads"] >= a["threads"] and b["hash_mb"] >= a["hash_mb"]
    eco, bal, full = P.plan(20), P.plan(55), P.plan(100)
    assert eco["cpus"] == 4 and eco["background"] == "pause" and eco["efficient"] and eco["fps"] == 30
    assert 8 <= bal["cpus"] <= 10 and bal["background"] == "slow"
    assert full["cpus"] == 18 and full["threads"] == 17 and full["priority"] == "normal" and full["fps"] == 0
    assert P.preset_of(20) == "eco" and P.preset_of(42) == "custom"


def test_background_work_waits_while_paused(monkeypatch, tmp_path):
    monkeypatch.setattr(P, "PATH", str(tmp_path / "power.json"))
    g = P.Governor()
    g.apply = lambda: None                       # do not touch the test machine's processes
    g._started = True
    g.set("eco")
    assert g.bg_threads(4) == 0
    done = []
    t = threading.Thread(target=lambda: done.append(g.gate()))
    t.start()
    t.join(0.3)
    assert t.is_alive()                           # waiting
    g.set("balanced")
    t.join(3)
    assert done == [True] and g.bg_threads(4) >= 1
    stop = threading.Event()
    g.set("eco")
    stop.set()
    assert g.gate(stop) is False                  # a stopped job does not wait


def test_scripts_are_not_held_back(monkeypatch, tmp_path):
    monkeypatch.setattr(P, "PATH", str(tmp_path / "power.json"))
    g = P.Governor()
    g.apply = lambda: None
    g.set("eco")                                  # the keeper never started: a command-line run
    assert g.gate() is True and g.bg_threads(3) == 3


def test_one_core_is_kept_for_tabula(monkeypatch, tmp_path):
    monkeypatch.setattr(os, "cpu_count", lambda: 18)
    monkeypatch.setattr(P, "PATH", str(tmp_path / "power.json"))
    g = P.Governor()
    g._order = list(range(18))                    # most efficient first: the last is the most capable
    g.reserved = g._order[-1]
    g.page = False
    for level in (0, 20, 55, 100):
        cpus = g.engine_cpus(P.plan(level))
        assert 17 not in cpus and len(cpus) >= 1   # the engines never get the reserved core
    assert len(g.engine_cpus(P.plan(100))) == 17 and len(g.engine_cpus(P.plan(20))) == 4
    g.exempt(1234)
    assert 1234 in g._exempt


def test_whole_fast_cores_are_left_to_the_page(monkeypatch, tmp_path):
    monkeypatch.setattr(os, "cpu_count", lambda: 18)
    monkeypatch.setattr(P, "PATH", str(tmp_path / "power.json"))
    order = [2, 3, 4, 5, 6, 7, 8, 9, 16, 17, 0, 1, 10, 11, 12, 13, 14, 15]      # ten small cores, four fast ones with two threads each
    twins = {c: c for c in order} | {1: 0, 11: 10, 13: 12, 15: 14}
    assert P._whole_cores(order, twins) == [12, 13, 14, 15]
    assert P._whole_cores(list(range(8)), {c: c // 2 for c in range(8)}) == [6, 7]
    assert P._whole_cores(list(range(4)), {c: c // 2 for c in range(4)}) == []   # half of a small computer is too much
    assert P._whole_cores([0], {}) == []
    g = P.Governor()
    g.apply = lambda: None
    g._order, g.reserved, g.kept = order, 15, [12, 13, 14, 15]
    assert g.page is True
    full = P.plan(100)
    assert not set(g.engine_cpus(full)) & {12, 13, 14, 15} and len(g.engine_cpus(full)) == 14
    assert g.threads(16) == 14 and g.threads(2) == 2          # no more threads than processors to run on
    st = g.set_page(False)
    assert st["page"] is False and st["page_cores"] == 4 and len(g.engine_cpus(full)) == 17 and g.threads(16) == 16
    g.set("balanced")
    again = P.Governor()                                      # both choices are remembered
    assert again.page is False and again.level == 55
    g.set_page(True)
    g.level = 100
    g.set_deep(True)
    assert len(g.engine_cpus(full)) == 18                     # Deep analysis: everything
