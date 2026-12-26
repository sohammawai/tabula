"""The host of the Play page (the owner of the site, or the person at this computer) may take moves back in a game with a friend:
engine/online.py, engine/play_server.py. Everybody at the table is told, and nobody else can do it."""
import asyncio
import json
import random

import pytest

import engine.online as ONL
import engine.play_server as PS
import engine.spells as SP
from test_accounts import Browser, Served, _room, _seat, _until, free, inside, site  # noqa: F401
from test_hall import BOSS, fresh, owner  # noqa: F401


def table(variant="standard", host="w", tc=None):
    r = ONL.Room("friend", variant, tc, "w", "Host")
    r.join(None, "Friend")
    r.conns = {1: {"seat": "w", "owner": host == "w"}, 2: {"seat": "b", "host": host == "b"}}
    return r


def play(r, moves):
    for u in moves.split():
        r.move(r.game.turn(), u)


def test_back_to_the_hosts_own_move():
    r = table()
    with pytest.raises(ValueError):
        r.host_back("w")
    play(r, "e2e4 e7e5 g1f3")
    r.host_back("w")
    assert r.game.moves == ["e2e4", "e7e5"] and r.game.turn() == "w"
    r.host_back("w")                                                     # (their own turn: the answer goes too)
    assert r.game.moves == [] and r.backs == {"n": 2, "by": "w"}
    assert [c["text"] for c in r.chat][-1] == "Host (host) took a move back."
    b = table(host="b")
    play(b, "e2e4")
    assert not b.snapshot("b")["undo"]
    play(b, "e7e5 g1f3")
    b.host_back("b")
    assert b.game.moves == ["e2e4"]


def test_everybody_sees_who_the_host_is():
    r = table()
    play(r, "e2e4 e7e5")
    for seat in ("w", "b", "spectator"):
        assert r.snapshot(seat)["hosts"] == ["w"]
    r.conns[1]["owner"] = False
    assert r.snapshot("b")["hosts"] == [] and "undo" not in r.snapshot("w")


def test_after_a_mate_but_not_after_giving_up():
    r = table(host="w")
    play(r, "f2f3 e7e5 g2g4 d8h4")
    assert r.result["winner"] == "b" and r.score == {"host": 0, "other": 1}
    r.rematch.add("b")
    assert r.snapshot("w")["undo"] and not r.snapshot("b")["undo"]
    r.host_back("w")
    assert r.result is None and r.score == {"host": 0, "other": 0} and r.game.moves == ["f2f3", "e7e5"] and not r.rematch
    r.resign("w")
    with pytest.raises(ValueError):
        r.host_back("w")


@pytest.mark.parametrize("variant", ["duck", "crazyhouse", "atomic", "fog", "chess960"])
def test_other_variants(variant):
    r = table(variant)
    rng = random.Random(4)
    while len(r.game.moves) < 5 and not r.result:
        u = rng.choice(r.game.legal())
        for duck in ("",) if variant != "duck" else (",a4", ",h5"):      # (the duck has to move each time)
            try:
                r.move(r.game.turn(), u + duck)
                break
            except ValueError:
                continue
    if not r.result:
        before = r.game.moves[:4]
        r.host_back("w")
        assert r.game.moves == before and r.game.turn() == "w"


def test_the_clock_is_no_way_to_win_time(monkeypatch):
    now = [1_000_000.0]
    monkeypatch.setattr(ONL, "_now_ms", lambda: now[0])
    r = table(tc=[300, 0])
    play(r, "e2e4 e7e5")
    now[0] += 60_000
    r.host_back("w")                                                     # a minute of thought is spent all the same
    assert r.clock["w"] == 240_000 and r.clock["b"] == 300_000


def test_an_hourglass_goes_back_too():
    r = table("deck", tc=[300, 0])
    r.choose("w", ["hourglass", "aegis", "frost", "rally", "scry", "swap"])
    r.choose("b", ["aegis", "frost", "rally", "scry", "swap", "blink"])
    for _ in range(3):
        full = r.clock["w"]
        r.card("w", r.game.sides["w"].hand.index("hourglass"), "hourglass")
        assert r.clock["w"] == full + 30_000
        r.host_back("w")
        assert r.clock["w"] == full and not r.game.story and not r.added


def dump(g):
    return json.dumps({"fen": g.b.fen(), "moves": g.moves, "hands": {c: [s.hand, s.tempo, s.rest if hasattr(s, "rest") else 0, s.counter] for c, s in g.sides.items()}, "mines": g.mines, "rules": g.rules,
                       "rites": getattr(g, "rites", 0), "curses": getattr(g, "curses", 0), "story": len(g.story)}, sort_keys=True, default=str)


@pytest.mark.parametrize("variant", list(SP.GAMES))
def test_card_games_go_back_whole(variant):
    """Random moves; then the host goes back. The board, both hands, Tempo, traps and rituals are as they were at the start of that turn."""
    for seed in range(3):
        r = table(variant)
        rng = random.Random(seed)
        r.game.rng = random.Random(seed)
        while r.choosing():
            c = r.choosing()[0]
            if variant == "draft":
                r.game.pick(c, r.game.suggest())
            elif variant == "curse":
                r.choose(c, [rng.choice(list(SP.CURSES)), ONL.chess.square_name(rng.randrange(16, 48))])
            else:
                r.choose(c, rng.sample([x for x in r.game.POOL if x != "hourglass"], SP.SIZE))
        starts = []
        for _ in range(24):
            if r.result:
                break
            me = r.game.turn()
            if me == "w" and r.game.fresh:
                starts.append(dump(r.game))
            for i, c in rng.sample(list(enumerate(r.game.sides[me].hand)), len(r.game.sides[me].hand)):      # (a card with no square to choose, if one can be played)
                try:
                    r.card(me, i, c)
                    break
                except ValueError:
                    continue
            if not r.result and r.game.turn() == me:
                for u in rng.sample(r.game.legal(), len(r.game.legal())):                    # (a secret shield refuses the first one that takes there)
                    try:
                        r.move(me, u)
                        break
                    except ValueError:
                        continue
        if r.result or not starts:
            continue
        r.host_back("w")
        assert dump(r.game) in starts[-2:], variant
        for seat in ("w", "b", "spectator"):
            json.dumps(r.snapshot(seat))


def test_the_same_cards_are_drawn_again():
    """Nobody can go back for a better card."""
    for variant in ("spell", "mines"):
        r = table(variant)
        hands = []
        for _ in range(4):
            while len(r.game.moves) < 14:
                r.move(r.game.turn(), ["g1f3", "g8f6", "f3g1", "f6g8"][len(r.game.moves) % 4] if len(r.game.moves) < 6 else r.game.legal()[0])
            hands.append((list(r.game.sides["w"].hand), list(r.game.sides["b"].hand)))
            for _ in range(5):
                r.host_back("w")
        assert all(h == hands[0] for h in hands)


def test_cards_that_have_been_shown_stay_shown():
    r = table("deck")
    r.choose("w", ["aegis", "frost", "rally", "scry", "swap", "blink"])
    r.choose("b", ["aegis", "frost", "rally", "scry", "swap", "blink"])
    play(r, "f2f3 e7e5 g2g4 d8h4")
    assert r.result and not r.snapshot("w")["undo"]
    with pytest.raises(ValueError, match="face up"):
        r.host_back("w")


def test_the_friend_can_ask_the_host_in_a_card_game():
    r = table("deck")
    r.choose("w", ["aegis", "frost", "rally", "scry", "swap", "blink"])
    r.choose("b", ["aegis", "frost", "rally", "scry", "swap", "blink"])
    play(r, "e2e4 e7e5")
    r.ask("b", "takeback")
    assert r.offer == {"kind": "takeback", "by": "b"}
    r.ask("w", "takeback")
    assert r.game.moves == ["e2e4"] and r.backs["n"] == 0
    r.conns[1]["owner"] = False                                          # without a host at the table nothing has changed
    with pytest.raises(ValueError, match="spell cards"):
        r.ask("b", "takeback")


# ================================================================ over the network: who counts as the host
async def _meet(site, a, b, **k):
    r = await asyncio.to_thread(_room, a, "friend", **k)
    wa = await _seat(site, a, r["code"], r["token"])
    wb = await _seat(site, b, r["code"], None)
    return wa, wb


async def _moves(wa, wb, moves):
    for i, u in enumerate(moves.split()):
        await (wb if i % 2 else wa).send(json.dumps({"type": "move", "uci": u}))
        await _until(wa, lambda m: m.get("ply") == i + 1)


async def _error(ws):
    while True:
        m = json.loads(await asyncio.wait_for(ws.recv(), 5))
        if m["type"] == "error":
            return m["text"]


def test_only_the_owner_of_the_site(site, fresh):  # noqa: F811
    boss, friend = owner(site), Browser(site)

    async def go():
        wa, wb = await _meet(site, boss, friend)
        await _until(wb, lambda m: m.get("hosts") == ["w"])              # (the friend is told before the first move)
        await _moves(wa, wb, "e2e4 e7e5 g1f3")
        await wb.send(json.dumps({"type": "takeback", "host": True}))
        assert "Only the host" in await _error(wb)
        await wa.send(json.dumps({"type": "takeback", "host": True}))
        m = await _until(wb, lambda m: m.get("ply") == 2)
        assert m["backs"] == {"n": 1, "by": "w"} and "took a move back" in m["chat"][-1]["text"]
        await asyncio.to_thread(boss.ask, "POST", "/play/auth/out")      # signed out in another window: no host any more
        await wa.send(json.dumps({"type": "takeback", "host": True}))
        assert "Only the host" in await _error(wa)
        await wa.close(), await wb.close()
    asyncio.run(go())


def test_a_player_who_is_signed_in_is_no_host(site, fresh):  # noqa: F811
    a, b = Browser(site), Browser(site)
    a.sign_in("somebody")

    async def go():
        wa, wb = await _meet(site, a, b)
        await _moves(wa, wb, "e2e4 e7e5 g1f3")
        await wa.send(json.dumps({"type": "hello", "token": None, "host": True, "owner": True}))
        await wa.send(json.dumps({"type": "takeback", "host": True}))
        assert "Only the host" in await _error(wa)
        await wa.close(), await wb.close()
    asyncio.run(go())


def test_inside_tabula_and_through_the_link(inside):  # noqa: F811
    """At this computer you are the host without signing in; a friend who comes through the link never is."""
    async def go():
        with Served(PS.guest_app()) as door:
            r = await asyncio.to_thread(_room, inside, "friend")
            wa, wb = await _seat(inside.site, inside, r["code"], r["token"]), await _seat(door.site, door, r["code"])
            m = await _until(wb, lambda m: m.get("ready"))
            assert m["hosts"] == ["w"]
            await _moves(wa, wb, "e2e4 e7e5")
            await wb.send(json.dumps({"type": "takeback", "host": True}))
            assert "Only the host" in await _error(wb)
            await wa.send(json.dumps({"type": "takeback", "host": True}))
            await _until(wb, lambda m: m.get("ply") == 0)
            await wa.close(), await wb.close()
    asyncio.run(go())
