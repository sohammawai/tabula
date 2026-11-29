"""
engine/cat.py -- Tabby, the cat. Plays like a club player, wins like Stockfish.

Tabby wears a disguise: a human rating (1500 unless you change it). Her moves come from Maia's network
for that rating (engine/maia.py), the moves real players of that strength choose. But every move she
plays is first checked against full-strength Stockfish, and how much she lets the disguise show depends
on the score:

  level or worse   She plays the most human-looking of the moves that are practically as good as the
                   best (within BLEND points of expected score). Odd-looking, but sound: Stockfish's strength.
  clearly ahead    (her expected score at least `margin`) she plays with you: a human move from her disguise
                   rating, sampled by how often such players choose it, as long as Stockfish says it costs
                   at most `give` points and she stays above the margin. When `grind` is up, she prefers
                   trades on the way, so her lead turns into a won endgame.
  slipping         If the lead drops below the margin, or falls by SLIP points between two of her moves, she
                   stops playing with you. Below ALARM she plays Stockfish's own move, every move, until the
                   lead is back. And a ratchet: her toying never takes her more than RATCHET x give below
                   the best lead she has had in the game, so a strong defender can't wear it down.
  a mate in sight  `pounce`: she takes a forced mate of up to POUNCE moves at once.

Every non-best move is played only after a search of its own confirms it (as the personalities do in
engine/styles.py), so the checks that keep her lead are made at full depth, not by the quick comparison.

Tuning matches (scripts/cat_match.py, 0.1 s a move, one thread each):
  against plain Stockfish, 32 games: 47% (plain Stockfish in her seat, same harness: 48%); 24% of her moves
      her own at 0.19 points each. Clearly ahead in 6 games, won 2 -- plain Stockfish won 4 of its 8:
      against a perfect defender a 72% lead often isn't enough for anyone.
  against a human-like 1500 (Maia-1500, its moves sampled by their odds), 16 games: 16 wins; 38% of her
      moves her own, mostly toying (334 toy moves, 0.28 points each); clearly ahead in all 16, won all 16.
A first version without the slip guard and the ratchet let a strong defender wear the lead down to the
margin, one toy move at a time.
"""
import asyncio
import math
import random
from typing import Optional

import chess
import chess.engine

from engine.styles import _exp, _wdl, _material, _queens_traded

DEFAULTS = {"disguise": 1500, "margin": 72.0, "give": 4.0, "grind": 0.6, "pounce": True}
BLEND = 1.2          # level positions: the human-looking move may cost at most this (expected score %)
VERIFY = 0.8         # ... and its own search may show at most this against the main search
ALARM = 42.0         # below this, Stockfish's move every time
POUNCE = 7           # forced mates of up to this many moves are taken at once
CLOCK_LIMIT = 30     # halfmove clock: past this she makes progress (no toying near the 50-move rule)
SLIP = 3.0           # her lead fell by this much since her last move: no toying until it grows back
RATCHET = 2.0        # toying may take her at most give x RATCHET below the best lead she has had this game

_last: dict = {}     # position she last moved from -> (her expected score then, her best so far this game)


def _remember(board: chess.Board, exp: float, peak: float):
    if len(_last) > 4000:
        _last.clear()
    _last[board.fen()] = (exp, peak)


def _previous(board: chess.Board):
    """(Her expected score when she moved two plies ago, her best lead before that), if this is the same game."""
    if len(board.move_stack) < 2:
        return None
    b = board.copy()
    b.pop()
    b.pop()
    return _last.get(b.fen())


def params(raw: Optional[dict]) -> dict:
    p = dict(DEFAULTS)
    for k, v in (raw or {}).items():
        if k in p and v is not None:
            p[k] = v
    p["disguise"] = int(max(1100, min(1900, round(float(p["disguise"]) / 100) * 100)))
    p["margin"] = float(max(55.0, min(95.0, float(p["margin"]))))
    p["give"] = float(max(0.5, min(20.0, float(p["give"]))))
    p["grind"] = float(max(0.0, min(1.0, float(p["grind"]))))
    p["pounce"] = bool(p["pounce"])
    return p


def mood(exp: float, margin: float) -> str:
    """How she talks: sweet while level, sly once ahead, sinister when she is playing with you."""
    return "sinister" if exp >= margin else "sly" if exp >= 58 else "sweet"


def _trade_bonus(board: chess.Board, mv: chess.Move, after: chess.Board) -> float:
    """Ahead, every even trade brings the won endgame closer."""
    bonus = 0.0
    if board.is_capture(mv):
        gone = _material(board) - _material(after)
        bonus += 0.4 + 0.15 * min(gone, 9) / 3
    if _queens_traded(board, after):
        bonus += 0.8
    return bonus


async def choose(eng, board: chess.Board, main: dict, raw: Optional[dict], extra: float, roots=None, game=None) -> dict:
    """After the main search (full strength, one line): Tabby's move. Returns {"move", "best", "why"};
    why = {"kind": "human"|"toy"|"pounce"|"best", "mood", "exp", "san", "cost"?}."""
    from engine import maia
    p = params(raw)
    best = main["pv"][0]
    w = _wdl(main, board)
    eb = _exp(w) if w else 50.0
    why = {"kind": "best", "mood": mood(eb, p["margin"]), "exp": round(eb, 1)}
    res = {"move": best, "best": best, "why": why}
    sc = main.get("score")
    mate = sc.pov(board.turn).mate() if sc is not None else None
    if mate is not None and mate > 0:
        if p["pounce"] and mate <= POUNCE:
            why["kind"] = "pounce"
        return res                                     # (a forced mate is never given away)
    if eb < ALARM or board.halfmove_clock >= CLOCK_LIMIT or board.legal_moves.count() < 2 or not maia.available():
        return res
    prev = _previous(board)
    peak = max(eb, prev[1]) if prev else eb
    _remember(board, eb, peak)
    slipping = prev is not None and eb < prev[0] - SLIP
    floor = max(p["margin"], peak - RATCHET * p["give"])        # the lead toying may never go under
    toy = eb >= p["margin"] and not slipping
    if slipping:
        why["kind"] = "alert"
    band = min(maia.available(), key=lambda r: abs(r - p["disguise"]))
    try:
        pol = await asyncio.to_thread(maia.policy, board, band)
    except Exception as e:
        print(f"[cat] Maia failed: {e}")
        return res
    allowed_roots = set(roots) if roots else None
    ranked = [(m, q) for m, q in sorted(pol.items(), key=lambda kv: -kv[1]) if allowed_roots is None or m in allowed_roots]
    human, acc = [], 0.0
    for m, q in ranked[:7]:
        human.append(m)
        acc += q
        if acc >= 0.92:
            break
    cands = list(dict.fromkeys([best] + human))
    if len(cands) < 2:
        return res
    try:
        infos = await eng.analyse(board, chess.engine.Limit(time=max(0.05, extra * 0.45)), multipv=len(cands), root_moves=cands, game=game)
    except Exception:
        return res
    if isinstance(infos, dict):
        infos = [infos]
    look = {}
    for info in infos:
        if info.get("pv"):
            ww = _wdl(info, board)
            if ww is not None:
                look[info["pv"][0]] = _exp(ww)
    if best not in look:
        return res
    eb_look = look[best]
    pick = None
    if not toy:
        # level: the most human-looking of the near-best moves
        ok = [(pol.get(m, 0.0), m) for m in human if m in look and eb_look - look[m] <= BLEND]
        if ok:
            pick = max(ok, key=lambda x: x[0])[1]
            kind = "human"
    else:
        # ahead: play with the opponent, never letting the lead drop under the margin
        ok = []
        for m in human:
            e = look.get(m)
            if e is None or e < floor or eb_look - e > p["give"]:
                continue
            after = board.copy(stack=False)
            after.push(m)
            weight = math.log(max(pol.get(m, 0.0), 1e-6)) + p["grind"] * 1.6 * _trade_bonus(board, m, after)
            ok.append((weight, m))
        if ok:
            mx = max(x[0] for x in ok)
            ws = [math.exp(x[0] - mx) for x in ok]
            pick = random.choices([x[1] for x in ok], weights=ws)[0]
            kind = "toy"
    if pick is None or pick == best:
        if pick == best:
            why["kind"] = "human" if not toy else "toy"
        return res
    # verify at full depth: the move holds the lead (ahead) or costs next to nothing (level)
    try:
        info = await eng.analyse(board, chess.engine.Limit(time=max(0.05, extra * 0.55)), root_moves=[pick], game=game)
        wv = _wdl(info, board)
    except Exception:
        wv = None
    if wv is None:
        return res
    ev = _exp(wv)
    if toy and (ev < floor or eb - ev > p["give"] + 1.0):
        return res
    if not toy and eb - ev > VERIFY:
        return res
    res["move"] = pick
    why.update(kind=kind, san=board.san(pick), best_san=board.san(best), cost=round(max(0.0, eb - ev), 1), exp=round(ev, 1),
               mood=mood(ev, p["margin"]))
    return res
