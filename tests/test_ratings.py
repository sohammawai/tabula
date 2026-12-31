"""The Elo ratings of the Play page (engine/ratings.py): the arithmetic, the games from before, and whole games over the socket."""
import asyncio
import json
import time

import pytest

from engine import accounts as ACC, play_server as PS, ratings as RT
from test_accounts import Browser, Served, _games, _room, _seat, _until, inside, site  # noqa: F401 (inside, site: fixtures)

MATE = ("f2f3", "e7e5", "g2g4", "d8h4")


def test_the_arithmetic():
    assert RT.step(1200, 0, 1200, 2) == 1220 and RT.step(1200, 0, 1200, 0) == 1180 and RT.step(1200, 0, 1200, 1) == 1200
    assert RT.step(1200, RT.FIRST, 1200, 2) == 1210                                         # (smaller steps after the first games)
    assert RT.step(1200, 0, 1200, 2, share=50) == 1210
    assert RT.step(1200, 0, 1600, 2) > RT.step(1200, 0, 1200, 2) > RT.step(1200, 0, 800, 2) > 1200
    assert RT.step(1200, 0, 800, 2, held=True) == 1200 and RT.step(1200, 0, 1200, 0, held=True) == 1180
    assert RT.step(101, 0, 100, 0) == RT.FLOOR
    a, b = RT.step(1500, 50, 1300, 0), RT.step(1300, 50, 1500, 2)
    assert abs((a + b) - 2800) < 1e-9                                                         # (what one loses the other wins)
    for t in (RT.PAGE_BOTS, RT.ENGINE_BOTS):
        assert len(t) == 8 and list(t) == sorted(t)
    assert RT.bot(1) == RT.PAGE_BOTS[0] and RT.bot(8, True) == RT.ENGINE_BOTS[7] and RT.bot(None) == RT.bot(3) == RT.bot(99)


@pytest.fixture
def acc(tmp_path):
    a = ACC.Accounts("x", "y", ACC.Store(path=str(tmp_path / "a.db")))
    yield a
    a.store.close()


def _game(gid, played, result, mode="friend", level=None, variant="standard"):
    return {"id": gid, "played": played, "variant": variant, "mode": mode, "result": result, "data": {"you": "w", "level": level, "moves": ["e2e4", "e7e5"], "players": {"w": "A", "b": "B"}}}


def test_games_from_before_count_once_in_order(acc):
    ann, ben = acc.enter("g-ann", "Ann", ""), acc.enter("g-ben", "Ben", "")
    with acc.store.tx() as run:
        ids = dict(run("SELECT name, id FROM users"))
        # saved by the version without ratings
        for who, g in ((ids["Ann"], _game("G2", 200, "win")), (ids["Ben"], _game("G2", 200, "loss")), (ids["Ann"], _game("G1", 100, "win", "bot", 5)),
                       (ids["Ann"], _game("G3", 300, "loss")), (ids["Ann"], _game("G4", 400, "local", "local")), (ids["Ben"], _game("G5", 500, "draw", "bot", None))):
            run("INSERT INTO games (uid, id, played, variant, mode, result, data) VALUES (?, ?, ?, ?, ?, ?, ?)", (who, g["id"], g["played"], g["variant"], g["mode"], g["result"], json.dumps(g["data"])))
    a1 = RT.step(1200, 0, RT.PAGE_BOTS[4], 2)
    a2, b2 = RT.step(a1, 1, 1200, 2), RT.step(1200, 0, a1, 0)
    a3, b3 = RT.step(a2, 2, 1200, 0, share=50), RT.step(b2, 1, RT.PAGE_BOTS[2], 1)
    assert acc.who(ann)["elo"] == {"elo": round(a3), "sure": False, "n": 3} and acc.who(ben)["elo"] == {"elo": round(b3), "sure": False, "n": 2}
    acc.counted = False                                                                       # (the server starts again)
    assert acc.who(ann)["elo"]["n"] == 3
    g = acc.games(ids["Ann"])
    assert [x["id"] for x in g["games"]] == ["G4", "G3", "G2", "G1"] and "elo" not in g["games"][0]
    assert g["games"][3]["elo"] == round(a1) - 1200 and sum(x.get("elo", 0) for x in g["games"]) == round(a3) - 1200
    assert g["rating"] == {"elo": round(a3), "n": 3, "sure": False, "best": round(a2), "line": [1200, round(a1), round(a2), round(a3)]}
    # removing a lost game from the list doesn't bring the points back
    acc.drop(ids["Ann"], "G3")
    assert acc.who(ann)["elo"]["elo"] == round(a3) and "G3" not in [x["id"] for x in acc.games(ids["Ann"])["games"]]
    acc.forget(ids["Ann"])
    with acc.store.tx() as run:
        assert not run("SELECT 1 FROM elo WHERE uid = ?", (ids["Ann"],)) and len(run("SELECT 1 FROM elo")) == 2


def test_counting_twice_and_taking_back(acc):
    t = acc.enter("g", "Ann", "")
    uid = acc.who(t)["id"]
    side = lambda score, foe=1200: [{"uid": uid, "score": score, "foe": foe}]
    first = acc.rate(_game("A", 10, "win"), side(2))
    assert first == {uid: (1200.0, 1220.0, 1)} and acc.rate(_game("A", 10, "win"), side(2)) == {}
    acc.rate(_game("B", 20, "loss"), side(0)), acc.rate(_game("C", 30, "win"), side(2, 1500))
    acc.unrate(uid, "B")
    assert acc.who(t)["elo"]["elo"] == round(RT.step(1220, 1, 1500, 2)) and acc.who(t)["elo"]["n"] == 2
    assert acc.unrate(uid, "C") == {"elo": 1220, "sure": False, "n": 1} and acc.unrate(uid, "nothing")["n"] == 1
    assert acc.unrate(uid, "A") is None and acc.who(t)["elo"] is None
    assert acc.rate(_game("X", 1, "win"), [{"uid": "nobody", "score": 2, "foe": 1200}]) == {}
    for i in range(400):
        acc.rate(_game(f"N{i:03}", 100 + i, "win"), side(2, 1300))
    s = acc.games(uid)["rating"]
    assert s["n"] == 400 and s["sure"] and len(s["line"]) == 160 and s["line"][0] == 1200 and s["line"][-1] == s["elo"] == s["best"]


async def _elo(b, test, secs=6):
    for _ in range(int(secs / 0.05)):
        u = await asyncio.to_thread(b.me)
        if test(u["elo"]):
            return u["elo"]
        await asyncio.sleep(0.05)
    raise AssertionError(u)


async def _play(seats, moves):
    for i, u in enumerate(moves):
        await seats[i % 2].send(json.dumps({"type": "move", "uci": u}))
        s = await _until(seats[i % 2], lambda m: m["moves"][-1:] == [u])
    return s


def test_a_game_between_two_accounts(site):  # noqa: F811
    a, b = Browser(site), Browser(site)
    a.sign_in("elo-a"), b.sign_in("elo-b", "Ben")
    assert a.me()["elo"] is None
    r = _room(a)

    async def play():
        wa, wb = await _seat(site, a, r["code"], r["token"], name="Asha"), await _seat(site, b, r["code"], name="Ben", keep=False)
        s = await _until(wa, lambda m: m["ready"] and m["players"]["b"].get("signed"))
        assert s["players"]["b"]["elo"] is None
        await _play((wa, wb), MATE)
        for ws in (wa, wb):
            s = await _until(ws, lambda m: m["result"] and m["players"]["b"].get("change"))
            assert s["players"]["w"]["change"] == [1200, 1180] and s["players"]["b"]["change"] == [1200, 1220]
            assert s["players"]["b"]["elo"] == {"elo": 1220, "sure": False, "n": 1} and "mark" not in json.dumps(s["players"])
        assert (await _games(a, 1))["games"][0]["elo"] == -20 and not (await _games(b, 0))["games"]        # (Ben's games aren't kept, his rating is)
        await wa.send(json.dumps({"type": "rematch"})), await wb.send(json.dumps({"type": "rematch"}))
        s = await _until(wa, lambda m: m["game"] == 2)
        assert "change" not in s["players"]["w"] and s["players"]["w"]["elo"]["elo"] == 1220
        await wa.close(), await wb.close()
    asyncio.run(play())
    assert a.me()["elo"]["elo"] == 1180 and b.me()["elo"]["elo"] == 1220


def test_switched_off_when_the_game_began(site):  # noqa: F811
    a, b = Browser(site), Browser(site)
    a.sign_in("off-a"), b.sign_in("off-b", "Ben")
    r = _room(a)

    async def play():
        wa, wb = await _seat(site, a, r["code"], r["token"], rated=False), await _seat(site, b, r["code"])
        s = await _until(wa, lambda m: m["ready"] and m["players"]["b"].get("signed"))
        assert "elo" not in s["players"]["w"]
        await _play((wa, wb), MATE[:3])
        await wb.send(json.dumps({"type": "hello", "token": None, "rated": False}))                           # (too late; and a stranger's token changes nothing)
        await wa.send(json.dumps({"type": "hello", "token": r["token"], "rated": True}))
        await asyncio.sleep(0.4)
        await wa.send(json.dumps({"type": "resign"}))
        await _elo(b, lambda e: e and e["elo"] == 1220)
        await asyncio.sleep(0.3)
        await wa.close(), await wb.close()
    asyncio.run(play())
    assert a.me()["elo"] is None


def test_against_a_guest_and_against_yourself(site):  # noqa: F811
    a = Browser(site)
    a.sign_in("elo-g")

    async def play(other):
        r = _room(a)
        wa, wb = await _seat(site, a, r["code"], r["token"]), await _seat(site, other, r["code"])
        await _until(wa, lambda m: m["ready"] and m["players"]["w"].get("signed"))
        await asyncio.sleep(0.3)
        await _play((wa, wb), MATE)
        await asyncio.sleep(0.5)
        await wa.close(), await wb.close()
    asyncio.run(play(Browser(site)))
    assert a.me()["elo"]["elo"] == 1190                                                       # (half a step)
    asyncio.run(play(a))
    assert a.me()["elo"] == {"elo": 1190, "sure": False, "n": 1}


def test_against_a_bot_with_and_without_help(site):  # noqa: F811
    a = Browser(site)
    a.sign_in("elo-bot")

    async def play(helping):
        r = a.ask("POST", "/play/room", {"mode": "bot", "variant": "standard", "tc": [300, 3], "color": "b", "name": "Asha", "level": 5})[1]
        ws = await _seat(site, a, r["code"], r["token"])
        s = await _until(ws, lambda m: m["ready"] and m["players"]["b"].get("signed") and m.get("think"))
        for i, u in enumerate(MATE):
            await ws.send(json.dumps({"type": "move", "uci": u} if i % 2 else {"type": "bot", "uci": u, "ply": i}))
            s = await _until(ws, lambda m: m["ply"] == i + 1)
            if helping and i == 1:
                await ws.send(json.dumps({"type": "hint"}))
        assert s["result"]["winner"] == "b"
        s = await _until(ws, lambda m: m["players"]["b"].get("change"))
        if not helping:                                                                       # the result is taken back, and the points with it; the same mate again brings nothing
            await ws.send(json.dumps({"type": "takeback"}))
            await _until(ws, lambda m: not m["result"] and m["players"]["b"]["elo"] is None)
            await ws.send(json.dumps({"type": "move", "uci": "d8h4"}))
            again = await _until(ws, lambda m: m["result"] and m["players"]["b"].get("change"))
            assert again["players"]["b"]["change"] == [1200, 1200, 1]
        await ws.close()
        return s["players"]["b"]["change"]
    assert asyncio.run(play(False)) == [1200, round(RT.step(1200, 0, RT.PAGE_BOTS[4], 2))]
    assert asyncio.run(play(True)) == [1200, 1200, 1]
    assert a.me()["elo"]["n"] == 2


def test_the_lobby_shows_ratings(site):  # noqa: F811
    p = PS.HALL
    assert p is not None
    from engine.hall import Person
    x = Person("u:mark")
    x.marks = {"u:mark"}
    p.people["u:mark"] = x
    try:
        x.elo = {"elo": 1300, "sure": True, "n": 12}
        r = {"id": "1", "by": x, "variant": "standard", "clock": None, "color": "r", "at": time.time()}
        assert p._post(r)["elo"]["elo"] == 1300
        x.rated = False
        assert p._post(r)["elo"] is None
    finally:
        p.people.pop("u:mark")
