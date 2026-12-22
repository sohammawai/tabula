"""Move for a rating, fast (engine/human.py): the answer kept on disk, the opening positions, the key."""
import os
import sys

import chess

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from engine import human as HUM   # noqa: E402


def test_key_has_the_position_and_the_last_eight_moves():
    b = chess.Board()
    for u in "e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1".split():
        b.push_uci(u)
    k = HUM.key(b)
    assert k.startswith(b.fen()) and k.endswith("e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1")


def test_answers_on_disk(tmp_path):
    st = HUM.Store(str(tmp_path / "h.sqlite"))
    st.put("a", {"stage": "fast", "moves": []})            # only full answers are kept
    assert st.get("a") is None
    st.put("a", {"stage": "full", "moves": [{"uci": "e2e4"}]})
    assert st.get("a")["moves"][0]["uci"] == "e2e4" and st.count() == 1


def test_assemble_without_and_with_verdicts():
    b = chess.Board()
    e4, d4 = chess.Move.from_uci("e2e4"), chess.Move.from_uci("d2d4")
    pol = {1100: {e4: 0.6, d4: 0.4}, 1900: {e4: 0.5, d4: 0.5}}
    fast = HUM.assemble(b, pol)
    assert fast["stage"] == "fast" and [m["uci"] for m in fast["moves"]] == ["e2e4", "d2d4"]
    full = HUM.assemble(b, pol, {e4: {"win": 55.0, "cp": 30, "mate": None, "pv": [e4]}}, e4, "Stockfish")
    assert full["stage"] == "full" and full["best"] == "e2e4" and full["moves"][0]["win"] == 55.0


def test_opening_positions_follow_the_lines():
    ps = HUM.opening_positions()
    assert len(ps) > 300
    assert len({HUM.key(b) for b in ps}) == len(ps)
    assert ps[0].fen() == chess.STARTING_FEN
