"""Several people at one engine at the same moment (server.py): one Stockfish and not one each, and nobody's search is cut short.

    .venv\\Scripts\\python -m pytest -q tests/test_many_players.py
"""
import asyncio

import chess
import chess.engine
import pytest

import server as S

needs_stockfish = pytest.mark.skipif(not S.SfHolder.path(), reason="Stockfish is not installed")


@needs_stockfish
def test_one_engine_for_everybody(monkeypatch):
    async def go():
        made, real = [], chess.engine.popen_uci

        async def popen(*a, **k):
            r = await real(*a, **k); made.append(r[1]); return r
        monkeypatch.setattr(chess.engine, "popen_uci", popen)
        h = S.SfHolder()
        monkeypatch.setattr(S.POWER, "hash_mb", lambda want: 16)
        got = await asyncio.gather(*[h.get(smooth=bool(k % 2)) for k in range(8)])
        try:
            assert len(made) == 1 and all(e is made[0] for e in got)
        finally:
            for e in made:
                await e.quit()
    asyncio.run(asyncio.wait_for(go(), 40))


@needs_stockfish
def test_new_settings_wait_for_the_search(monkeypatch):
    async def go():
        monkeypatch.setattr(S.POWER, "hash_mb", lambda want: 16)
        n = {"t": 1}; monkeypatch.setattr(S.POWER, "threads", lambda want: n["t"])
        h = S.SfHolder(); eng = await h.get()
        try:
            async def bot():
                async with S.EngineTurn(h):
                    t = asyncio.get_running_loop().time()
                    r = await eng.analyse(chess.Board(), chess.engine.Limit(time=1.0))
                    return asyncio.get_running_loop().time() - t, r
            task = asyncio.create_task(bot()); await asyncio.sleep(0.2)
            n["t"] = 2; await h.get()                                     # (somebody else, with other settings)
            took, r = await task
            assert took > 0.9 and r.get("pv") and h.threads == 2 and not h.lock.locked()
        finally:
            await eng.quit()
    asyncio.run(asyncio.wait_for(go(), 40))


def test_everybody_gets_a_turn_in_order():
    async def go():
        class H:
            lock = None
        h = H(); h.lock = asyncio.Lock(); order = []

        async def one(name, endless=False, stop=None, secs=0.03):
            async with S.EngineTurn(h, stop, endless) as mine:
                order.append((name, mine))
                if mine and endless:
                    while not stop.is_set():
                        await asyncio.sleep(0.005)
                elif mine:
                    await asyncio.sleep(secs)
        a, b, gone = S.StopOrder(), S.StopOrder(), S.StopOrder()
        ts = [asyncio.create_task(one("analysis 1", True, a))]; await asyncio.sleep(0.02)
        for name, kw in (("move 1", {}), ("analysis 2", {"endless": True, "stop": b}), ("move 2", {}), ("called off", {"stop": gone}), ("move 3", {})):
            ts.append(asyncio.create_task(one(name, **kw))); await asyncio.sleep(0.002)
        gone.drop()
        out = asyncio.create_task(one("page closed")); await asyncio.sleep(0.002); out.cancel()
        await asyncio.sleep(0.4); b.set(); await asyncio.gather(*ts)
        assert [n for n, mine in order if mine] == ["analysis 1", "move 1", "move 2", "move 3", "analysis 2"] and ("called off", False) in order
        assert not h.queue and not h.lock.locked()
    asyncio.run(asyncio.wait_for(go(), 20))
