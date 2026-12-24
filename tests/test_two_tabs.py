"""Two tabs of the Play page and one engine (engine/play_server.py): a question that is cut short by the other tab's is asked again,
so that nobody waits for an answer that never comes."""
import asyncio

import chess
import chess.engine

from engine.play_server import Engine


class Analysis:
    """A search that says nothing until it is stopped (`mute`), or one that finds a move at once."""

    def __init__(self, mute):
        self.mute, self.stopped = mute, asyncio.Event()
        line = {"depth": 7, "nodes": 900, "score": chess.engine.PovScore(chess.engine.Cp(31), chess.WHITE), "pv": [chess.Move.from_uci("e2e4")]}
        self.info, self.multipv = ({}, []) if mute else (line, [line])
        self.told = False

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def __aiter__(self):
        return self

    def stop(self):
        self.stopped.set()

    async def __anext__(self):
        if self.mute:
            await self.stopped.wait()
            raise StopAsyncIteration
        if self.told:
            raise StopAsyncIteration
        self.told = True
        return self.info


class Fake:
    options = {}

    def __init__(self, mute):
        self.mute, self.asked = list(mute), 0

    async def analysis(self, board, limit, multipv=1):
        self.asked += 1
        return Analysis(self.mute.pop(0) if self.mute else False)


def ask(mute, wanted=lambda: True):
    async def go():
        e, fake, said = Engine(lambda: "none", lambda: 1), Fake(mute), []

        async def get():
            return fake

        async def send(x):
            said.append(x)
        e._get = get
        t = asyncio.create_task(e.analyse(chess.Board(), 1, 1, send, wanted))
        for _ in mute:
            while e.running is None and not t.done():
                await asyncio.sleep(0.001)
            e.stop()                                                     # (somebody else's question)
            await asyncio.sleep(0.01)
        return await asyncio.wait_for(t, 5), said, fake.asked
    return asyncio.run(go())


def test_a_search_that_was_cut_short_is_done_again():
    fine, said, asked = ask([True, True])
    assert fine and asked == 3 and said[-1]["done"] and said[-1]["lines"][0]["moves"] == ["e2e4"]


def test_a_search_nobody_wants_any_more_is_not():
    want = iter([True] + [False] * 50)
    fine, said, asked = ask([True], lambda: next(want))
    assert fine and asked == 1 and not said


def test_the_usual_question_gets_one_answer():
    fine, said, asked = ask([])
    assert fine and asked == 1 and [x["done"] for x in said] == [False, True]
