"""Tests for the signature features' pure logic (no engine needed): the rating mix (engine/maia.py),
Nemesis's features, profile, memory and opening steering (engine/nemesis.py), the Novelty hunter's
practical value and traps (engine/novelty.py), and Tabby's settings (engine/cat.py)."""
import math
import os
import sys

import chess

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from engine import cat as CAT          # noqa: E402
from engine import maia                # noqa: E402
from engine import nemesis as NEM      # noqa: E402
from engine import novelty as NOV      # noqa: E402

A, B, C = "a", "b", "c"
POLS = {1100: {A: 0.5, B: 0.3, C: 0.2}, 1500: {A: 0.3, B: 0.5, C: 0.2}, 1900: {A: 0.1, B: 0.8, C: 0.1}}


def _entropy(q):
    return -sum(v * math.log(v) for v in q.values() if v > 0)


def test_mix_sums_to_one_and_follows_the_bands():
    for r in (500, 1100, 1300, 1500, 1700, 1900, 2400):
        q = maia.mix(POLS, r, {A: 50, B: 50, C: 20}, 50)
        assert abs(sum(q.values()) - 1) < 1e-9
    assert maia.mix(POLS, 1500)[B] > maia.mix(POLS, 1100)[B]           # stronger players find b more often
    assert abs(maia.mix(POLS, 1500)[B] - 0.5) < 1e-9                   # a band itself is returned as it is


def test_mix_spreads_below_and_sharpens_toward_stockfish_above():
    assert _entropy(maia.mix(POLS, 600)) > _entropy(maia.mix(POLS, 1100))
    hi = maia.mix(POLS, 2600, {A: 30, B: 50, C: 20}, 50)
    assert hi[B] > maia.mix(POLS, 1900)[B]                             # the engine's choice gains above 1900


def test_features_of_the_start_and_an_endgame():
    f = NEM.features(chess.Board())
    assert f["phase"] == "opening" and f["queens"] == "on" and f["material"] == "level" and f["kings"] == "same"
    end = NEM.features(chess.Board("8/5k2/8/3K4/8/8/5P2/8 w - - 0 50"))
    assert end["phase"] == "endgame" and end["queens"] == "off" and end["length"] == "late"


def _mv(ply, loss, eb, **f):
    base = {"phase": "middlegame", "queens": "on", "structure": "mixed", "kings": "same", "danger": "safe",
            "material": "level", "tension": "normal", "length": "early"}
    base.update(f)
    return {"ply": ply, "uci": "e2e4", "san": "e4", "eb": eb, "ep": eb - loss, "loss": loss, "f": base}


def test_profile_finds_a_planted_weakness_and_is_not_fooled_by_lost_positions():
    games = []
    for g in range(12):
        moves = []
        for i in range(30):
            moves.append(_mv(i * 2, 3.0, 50.0))                        # normal play, queens on
        for i in range(10):
            moves.append(_mv(60 + i * 2, 9.0, 50.0, queens="off"))     # the planted weakness: queens off, still level
        for i in range(10):                                            # long-lost positions: tiny losses, queens on
            moves.append(_mv(90 + i * 2, 0.2, 2.0, material="behind"))
        games.append({"key": f"k{g}", "id": g, "human": "w", "points": 0.5, "result": "1/2-1/2", "moves": moves, "moves_uci": [], "opening": None})
    p = NEM.build_profile(games)
    conds = {c["key"]: c for c in p["conditions"]}
    assert p["contested"] == 12 * 40                                   # the decided positions are left out
    assert conds["queens:off"]["index"] > 1.5
    assert conds["queens:on"]["index"] < 1.0
    assert any(t["steer"] == "trade_queens" for t in p["targets"])
    assert "material:behind" not in conds                              # (only seen in decided games)


def test_memory_replays_toward_an_old_mistake():
    seq = "e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 f3g5 d7d5".split()
    game = {"human": "b", "moves_uci": seq, "moves": [{"ply": 5, "loss": 30.0, "san": "Nf6", "best_san": "Be7"}]}
    b = chess.Board()
    for u in seq[:2]:
        b.push_uci(u)
    mm = NEM.memory_move(b, [game], "b")                               # Nemesis is White, you were Black then
    assert mm and mm["move"] == "g1f3" and mm["reach"] == 3
    b2 = chess.Board()
    for u in seq[:4]:
        b2.push_uci(u)
    mm2 = NEM.memory_move(b2, [game], "b")
    assert mm2["move"] == "f1c4" and mm2["reach"] == 1
    other = chess.Board()
    other.push_uci("d2d4")
    other.push_uci("d7d5")
    assert NEM.memory_move(other, [game], "b") is None                 # a different game: nothing to replay


def test_opening_choice_heads_for_your_worst_line():
    prof = {"openings": [{"name": "Petrov Defence", "as": "b", "games": 4, "score": 12.5, "mean_loss": 6.0},
                         {"name": "Italian, Giuoco Piano", "as": "b", "games": 3, "score": 83.0, "mean_loss": 2.0}]}
    b = chess.Board()
    b.push_uci("e2e4")
    b.push_uci("e7e5")
    oc = NEM.opening_choice(b, prof, "b")                              # White to move: the Petrov needs 2.Nf3
    assert oc and oc["move"] == "g1f3" and oc["name"] == "Petrov Defence"


def test_steering_measures():
    b = chess.Board("r1bqkb1r/pppp1ppp/2n2n2/4p3/4P3/3Q1N2/PPPP1PPP/RNB1KB1R w KQkq - 0 1")
    me = chess.WHITE
    quiet = chess.Move.from_uci("b1c3")
    assert NEM._steer("keep_queens", b, quiet, NEM._after(b, quiet), me) == 0.0
    b2 = chess.Board("rnb1kbnr/pppp1ppp/8/4p3/4P2q/5Q2/PPPP1PPP/RNB1KBNR w KQkq - 0 1")
    trade = chess.Move.from_uci("f3f7")                                 # not a trade: a check
    assert NEM._steer("attack_king", b2, trade, NEM._after(b2, trade), me) > 0


REP = {"replies": [{"uci": "d7d5", "san": "d5", "p": {"1100": 0.4, "1900": 0.1}, "e": 95.0},
                   {"uci": "d7d6", "san": "d6", "p": {"1100": 0.4, "1900": 0.8}, "e": 50.0}],
       "rest": {"1100": 0.2, "1900": 0.1}, "floor": 50.0}


def test_practical_value_and_the_trap():
    lo, hi = NOV.practical(REP, 1100), NOV.practical(REP, 1900)
    assert 60 < lo < 75 and 50 < hi < 58 and lo > hi                  # the weaker side falls for d5 more often
    t = NOV.trap(REP)
    assert t["san"] == "d5" and t["peak"] == 0.4


def test_novelty_positions_have_book_moves_and_no_duplicates():
    pos, known = NOV.positions({"families": ["Italian"], "side": "both", "min_ply": 4})
    assert pos and all(p["book"] for p in pos)
    assert len({p["epd"] for p in pos}) == len(pos)
    assert all(p["names"][0].startswith("Italian") for p in pos)


def test_cat_settings_are_clamped():
    p = CAT.params({"disguise": 2500, "margin": 20, "give": 99, "grind": -1})
    assert p["disguise"] == 1900 and p["margin"] == 55 and p["give"] == 20 and p["grind"] == 0
    assert CAT.mood(80, 72) == "sinister" and CAT.mood(60, 72) == "sly" and CAT.mood(50, 72) == "sweet"


def test_tilt_only_reshuffles_between_comparable_moves():
    q = {"good_trade": 0.2, "good_quiet": 0.4, "blunder_capture": 0.3, "other": 0.1}
    evals = {"good_trade": 50.0, "good_quiet": 51.0, "blunder_capture": 20.0}
    steer = {"good_trade": 1.8, "blunder_capture": 1.8, "good_quiet": 0.0}
    t = NEM.tilt(q, evals, steer, beta=2.0)
    assert abs(sum(t.values()) - 1) < 1e-9
    assert t["blunder_capture"] == q["blunder_capture"] and t["other"] == q["other"]   # the mistakes keep their odds
    assert abs(t["good_trade"] + t["good_quiet"] - 0.6) < 1e-9                         # the good moves keep their share...
    assert t["good_trade"] > q["good_trade"]                                           # ...re-split toward the target


def test_a_move_is_judged_by_where_its_line_leads():
    # a capture of the queen trades at once; a quiet move whose expected line trades queens counts too
    b = chess.Board("rnb1kbnr/ppp2ppp/8/3q4/8/8/PPP2PPP/RNBQKBNR w KQkq - 0 4")
    offer = chess.Move.from_uci("d1d5")                       # Qxd5: a capture, queens come off at once
    quiet = chess.Move.from_uci("g1f3")
    t = [{"steer": "trade_queens", "weight": 1.0}]
    assert NEM.taste(b, offer, chess.WHITE, t) > 0
    line = [quiet, chess.Move.from_uci("d5d1"), chess.Move.from_uci("e1d1")]   # ...Qxd1+ Kxd1: the trade comes later
    assert NEM.taste(b, quiet, chess.WHITE, t, line) > NEM.taste(b, quiet, chess.WHITE, t) == 0
