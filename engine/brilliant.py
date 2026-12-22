"""
engine/brilliant.py -- Mr. Brilliant: full strength, plus a hunt for sound sacrifices.

A move counts as Brilliant by the same rule the game review uses (static/app.js
classifyMove): it gives up material (a piece or the exchange, net of what it
captured), it is as good as the best move (within 2% win chance), and the
position was not already won before it (<= 93%) nor lost after it (>= 50%).

lc0 spends almost all of its search on the move it likes best, so a sound
sacrifice it barely looked at can look worse than it is. Mr. Brilliant therefore:
  1. searches normally (lc0, MultiPV 4, per-move statistics on),
  2. lists the sacrifices among the legal moves, most promising first by the
     network's policy, plus any that already appear in the top lines,
  3. gives up to three of them a search of their own (UCI searchmoves),
  4. plays the best-scoring sacrifice that meets the Brilliant rule, else the
     best move.
Step 3 only happens when a position has candidate sacrifices and is not already
decided, so most moves cost no extra time.

All functions take a python-chess *async* UCI engine running lc0 with
UCI_ShowWDL and VerboseMoveStats enabled (see configure()).
"""
import re
from typing import Dict, List, Optional

import chess
import chess.engine

PV = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9, chess.KING: 0}
MAX_LOSS = 2.0          # win% -- the "Excellent" margin of the review
MAX_BEFORE = 93.0       # not already winning
MIN_AFTER = 50.0        # not losing after it
MIN_SAC = 2             # pawns of material left en prise (a piece, or the exchange)
MAX_CANDIDATES = 5
CREATIVE_LOSS = 1.0     # win% Mr. Brilliant will give up (at most) to steer towards a sacrifice
MIN_PRIOR = 0.15        # policy %: below this the network does not consider a move at all

_VERBOSE = re.compile(r"^(\S+)\s+\(\s*\d+\s*\)\s+N:\s+(\d+).*?\(P:\s*([\d.]+)%\)")


def _captured_value(board: chess.Board, move: chess.Move) -> int:
    if board.is_en_passant(move):
        return 1
    p = board.piece_at(move.to_square)
    return PV[p.piece_type] if p else 0


def _exposure(pos: chess.Board) -> int:
    """Worst material loss (pawns) the side NOT to move faces from one capture by the side to move,
    counting a recapture: pieces worth >= 3 only."""
    worst = 0
    for cap in pos.legal_moves:
        if not pos.is_capture(cap):
            continue
        victim = _captured_value(pos, cap)
        if victim < 3:
            continue
        t = pos.copy(stack=False)
        t.push(cap)
        recapture = any(t.is_capture(m) and m.to_square == cap.to_square for m in t.legal_moves)
        attacker = pos.piece_at(cap.from_square)
        worst = max(worst, victim - PV[attacker.piece_type] if recapture else victim)
    return worst


def sacrifice_amount(board: chess.Board, move: chess.Move) -> int:
    """Material (pawns) the mover gives up with this move: what it leaves en prise, net of what it
    captured. A quiet move that merely leaves an already-attacked piece where it was is not a
    sacrifice (0) unless it gives check; a capture or a move that puts more en prise is.
    Same rule as sacrificeAmount() in static/app.js."""
    gained = _captured_value(board, move)
    after = board.copy(stack=False)
    after.push(move)
    worst = _exposure(after)
    if worst - gained < MIN_SAC:
        return worst - gained
    if not board.is_capture(move) and not after.is_check():
        pre = 0
        if not board.is_check():
            null = board.copy(stack=False)
            null.turn = not null.turn
            null.ep_square = None
            pre = _exposure(null)
        if worst <= pre:
            return 0                     # nothing new given up: it was already hanging
    return worst - gained


def is_brilliant(board: chess.Board, move: chess.Move, before: float, after: float, best: Optional[chess.Move]) -> bool:
    if board.piece_type_at(move.from_square) == chess.KING:
        return False                      # a king walk is not a sacrifice
    loss = max(0.0, before - after)
    good = (best is not None and move == best) or loss < MAX_LOSS
    return (good and board.legal_moves.count() > 1 and before <= MAX_BEFORE and after >= MIN_AFTER
            and sacrifice_amount(board, move) >= MIN_SAC)


def win_pct(info: dict, board: chess.Board) -> Optional[float]:
    """Expected score (0-100) for the side to move, from lc0's WDL (else from the score)."""
    wdl = info.get("wdl")
    if wdl is None and info.get("score") is not None:
        wdl = info["score"].wdl(model="sf", ply=board.ply())
    if wdl is None:
        return None
    w = wdl.pov(board.turn)
    return (w.wins + 0.5 * w.draws) / 10.0


async def configure(eng):
    opts = {"UCI_ShowWDL": True, "VerboseMoveStats": True, "PerPVCounters": True}
    await eng.configure({k: v for k, v in opts.items() if k in eng.options})


def parse_verbose(strings: List[str], board: chess.Board) -> Dict[chess.Move, dict]:
    """lc0's per-move statistics (VerboseMoveStats) -> {move: {"n": visits, "p": policy %}}."""
    out = {}
    for s in strings:
        m = _VERBOSE.match(s.strip())
        if not m or m.group(1) == "node":
            continue
        try:
            mv = chess.Move.from_uci(m.group(1))
        except ValueError:
            continue
        if mv in board.legal_moves:
            out[mv] = {"n": int(m.group(2)), "p": float(m.group(3))}
    return out


def candidates(board: chess.Board, lines: List[dict], stats: Dict[chess.Move, dict], best_visits: int) -> List[chess.Move]:
    """Sacrifices worth a search of their own, most promising first."""
    seen = {}
    for info in lines:
        pv = info.get("pv") or []
        if pv:
            seen[pv[0]] = int(info.get("nodes", 0))
    sacs = []
    for mv in board.legal_moves:
        if board.piece_type_at(mv.from_square) == chess.KING or sacrifice_amount(board, mv) < MIN_SAC:
            continue
        st = stats.get(mv, {})
        visits = max(seen.get(mv, 0), st.get("n", 0))
        well_searched = visits >= max(150, 0.06 * best_visits)
        if well_searched:
            continue                      # its score from the main search is already reliable
        prior = st.get("p", 0.0)
        if prior < MIN_PRIOR and mv not in seen:
            continue                      # the network does not consider it at all
        sacs.append((prior + (100 if mv in seen else 0), mv))
    sacs.sort(key=lambda x: -x[0])
    return [mv for _, mv in sacs[:MAX_CANDIDATES]]


async def verify(eng, board: chess.Board, move: chess.Move, limit: chess.engine.Limit, game=None):
    """(win%, line) for the side to move if it plays `move`, from a search of that move alone.
    Pass the same `game` key as the main search so lc0 keeps (and extends) its tree."""
    info = await eng.analyse(board, limit, root_moves=[move], game=game)
    if not info.get("pv") or info["pv"][0] != move:
        return None, None
    return win_pct(info, board), list(info["pv"])


def upcoming_sacrifice(board: chess.Board, pv: List[chess.Move]) -> int:
    """How soon the line has the mover sacrificing: 3 if on its next move, 2 on the one after,
    0 if not at all. Lets Mr. Brilliant steer into positions where a brilliancy follows."""
    b = board.copy(stack=False)
    for i, mv in enumerate(pv[:5]):
        if mv not in b.legal_moves:
            return 0
        if i in (2, 4) and b.piece_type_at(mv.from_square) != chess.KING and sacrifice_amount(b, mv) >= MIN_SAC:
            return 3 if i == 2 else 2
        b.push(mv)
    return 0


def flair(board: chess.Board, mv: chess.Move, pv: List[chess.Move]) -> float:
    """A small taste for sharp, attacking chess, used only between moves of (almost) equal value."""
    score = float(upcoming_sacrifice(board, pv))
    after = board.copy(stack=False)
    after.push(mv)
    if after.is_check():
        score += 1.0
    if 1 <= sacrifice_amount(board, mv) < MIN_SAC:
        score += 1.0                              # a pawn sacrifice: a gambit
    king = after.king(after.turn)
    if king is not None:
        score += 0.5 * max(0, 4 - chess.square_distance(mv.to_square, king)) / 4   # closer to their king
    return score


def attacking_choice(board, best, before, lines, margin):
    """Rank sound alternatives by forcing play and concrete pressure around the king."""
    def pressure(move, pv):
        after = board.copy(stack=False)
        after.push(move)
        king = after.king(after.turn)
        zone = chess.SquareSet(chess.BB_KING_ATTACKS[king])
        # Includes discovered attacks and lines opened for a different piece.
        hits = sum(len(after.attackers(board.turn, sq)) for sq in zone)
        heavy = after.pieces(chess.QUEEN, after.turn) | after.pieces(chess.ROOK, after.turn)
        threats = len(after.attacks(move.to_square) & heavy)
        return hits + 3 * after.is_check() + 2 * threats + upcoming_sacrifice(board, pv)

    baseline = next((pv for mv, _, pv in lines if mv == best), [best])
    best_pressure = pressure(best, baseline)
    rank, choice = (0, before), None
    for mv, score, pv in lines:
        if mv == best or before - score > margin or sacrifice_amount(board, mv) >= MIN_SAC:
            continue
        gain = pressure(mv, pv) - best_pressure
        if gain > 0 and (gain, score) > rank:
            rank, choice = (gain, score), (mv, score)
    return choice


async def pick(eng, board: chess.Board, lines: List[dict], strings: List[str], verify_limit, game=None,
               on_check=None, stopped=None, creative: bool = True, tuning="aggressive") -> dict:
    """After the main search: choose Mr. Brilliant's move.
    lines: lc0's MultiPV infos (best first); strings: its info strings; verify_limit(k) -> Limit
    for each of k candidate checks. Returns {"move", "best", "brilliant": {...} | None, "checked": [...]}."""
    best_info = lines[0]
    best = best_info["pv"][0]
    before = win_pct(best_info, board)
    res = {"move": best, "best": best, "brilliant": None, "checked": [], "creative": None}
    if before is None:
        return res
    scored = {}                                   # move -> (win%, source, line); only well-searched lines count
    sacrifice_margin, steer_margin = style_margins(tuning)
    min_visits = max(150, 0.06 * int(best_info.get("nodes", 0)))
    for info in lines:
        pv = info.get("pv") or []
        w = win_pct(info, board)
        if pv and w is not None and (pv[0] == best or int(info.get("nodes", 0)) >= min_visits):
            scored[pv[0]] = (w, "search", list(pv))
    if is_brilliant(board, best, before, before, best):
        res["brilliant"] = _desc(board, best, before, before, "search", scored[best][2])
        return res
    if MIN_AFTER <= before <= MAX_BEFORE:          # otherwise the game is decided: no brilliancy possible
        stats = parse_verbose(strings, board)
        cands = candidates(board, lines, stats, int(best_info.get("nodes", 0)))
        for mv in cands:
            if stopped is not None and stopped():
                break
            if on_check is not None:
                await on_check(f"Checking the sacrifice {board.san(mv)}…")
            w, pv = await verify(eng, board, mv, verify_limit(len(cands)), game=game)
            res["checked"].append({"move": mv.uci(), "win": None if w is None else round(w, 1)})
            if w is not None:
                scored[mv] = (w, "verified", pv)
        choice = None
        for mv, (w, src, pv) in scored.items():
            if mv != best and before - w < sacrifice_margin and is_brilliant(board, mv, before, w, best):
                if choice is None or w > choice[1]:
                    choice = (mv, w, src, pv)
        if choice:
            mv, w, src, pv = choice
            res["move"] = mv
            res["brilliant"] = _desc(board, mv, before, w, src, pv)
            return res
    # No brilliancy now. Between moves worth (almost) the same -- within CREATIVE_LOSS -- prefer the
    # sharpest: one whose line has him sacrificing next, a gambit, a check, play near their king.
    if creative and 15.0 <= before <= 97.0:
        if tuning == "aggressive":
            attack = attacking_choice(board, best, before, [(m, w, pv or [m]) for m, (w, _, pv) in scored.items()], steer_margin)
            if attack:
                mv, w = attack
                res.update(move=mv, creative={"san": board.san(mv), "loss": round(max(0, before - w), 2), "attack": True})
                return res
        best_flair, pick_mv = flair(board, best, scored[best][2]), best
        for mv, (w, src, pv) in scored.items():
            if mv == best or before - w > steer_margin:
                continue
            f = flair(board, mv, pv or [mv])
            if f > best_flair + 0.75:
                best_flair, pick_mv = f, mv
        if pick_mv != best:
            res["move"] = pick_mv
            res["creative"] = {"uci": pick_mv.uci(), "san": board.san(pick_mv), "flair": round(best_flair, 2),
                               "loss": round(max(0.0, before - scored[pick_mv][0]), 1)}
    return res


def _desc(board, mv, before, after, src, pv=None):
    return {"uci": mv.uci(), "san": board.san(mv), "before": round(before, 1), "after": round(after, 1),
            "loss": round(max(0.0, before - after), 1), "sacrifice": sacrifice_amount(board, mv), "source": src,
            "pv": [m.uci() for m in (pv or [mv])][:12]}


def budget(time_left: Optional[float] = None, inc: float = 0.0, movetime: Optional[float] = None,
           nodes: Optional[int] = None, extra: float = 0.8, board=None, opp_left: Optional[float] = None):
    """(main search limit, verify_limit(k)). Mr. Brilliant thinks longer than the other bots:
    with a clock about 1/20 of his time plus most of the increment per move, and up to `extra` x
    that again, split over the candidate checks."""
    if nodes:
        main = chess.engine.Limit(nodes=nodes)
        return main, (lambda k: chess.engine.Limit(nodes=max(50, int(nodes * extra / max(1, k)))))
    if movetime is None:
        # the shared clock plan (engine/clockman.py), a little longer than the others: he checks sacrifices too
        from engine import clockman as CM
        t = max(0.05, time_left or 10.0)
        movetime = min(max(0.1, CM.plan(t, inc, opp_left=opp_left, board=board, boost=1.25)["target"]), t / 7)
        extra = min(extra, (t / 16) / max(movetime, 1e-3))      # never spend more than ~1/16 of the clock on checks
    main = chess.engine.Limit(time=movetime)
    return main, (lambda k: chess.engine.Limit(time=max(0.05, movetime * extra / max(1, k))))


# ------------------------------------------------------------------ Mr. Brilliant on Stockfish
# Stockfish is far stronger than the network, so Mr. Brilliant now runs on it. Its main search runs
# at full strength with a single line (MultiPV costs Stockfish strength). Then every sacrifice in the
# position is screened together (UCI searchmoves + MultiPV over just those moves); the most promising
# get a deep search of their own, and one is played only if it is as good as the best move by the
# review's rule and costs no more than SF_MAX_LOSS win chance. No "creative" steering here: on
# Stockfish he keeps all his strength.
SF_MAX_LOSS = 1.5
MAX_SCREEN = 12
MAX_VERIFY = 3           # sacrifices that get a deep search of their own
STEER_LINES = 5          # Stockfish lines compared when setting a sacrifice up / keeping pieces on
STEER_LOSS = 0.4         # expected score (%) he will give for a move that sets one up
KEEP_LOSS = 1.0          # expected score (%) he will give to avoid a trade (more pieces = more brilliancies)
KEEP_PLIES = 4           # how far into the line trades are counted (a capture, the recapture, and on)
KEEP_GAIN = 0.4          # least material (pawns' worth of "pieces left") a move must keep to be preferred
TRADE_FREE_BELOW = 20.0  # lost positions: trades or not, best defence first


def style_margins(tuning):
    """Expected-score points allowed for a sacrifice and for steering toward one."""
    if tuning == "precise":
        return 0.6, 0.15
    if tuning == "bold":
        return 1.9, 0.8
    if tuning == "aggressive":
        return 1.9, 1.5
    return SF_MAX_LOSS, STEER_LOSS


def sacrifices(board: chess.Board, exclude=()) -> List[chess.Move]:
    """Legal sacrifices (piece or exchange, not king moves), most forcing first."""
    out = []
    for mv in board.legal_moves:
        if mv in exclude or board.piece_type_at(mv.from_square) == chess.KING:
            continue
        if sacrifice_amount(board, mv) < MIN_SAC:
            continue
        after = board.copy(stack=False)
        after.push(mv)
        k = after.king(after.turn)
        pri = (3.0 if after.is_check() else 0.0) + (1.0 if board.is_capture(mv) else 0.0)
        if k is not None:
            pri += max(0, 4 - chess.square_distance(mv.to_square, k)) / 4
        out.append((pri, mv))
    out.sort(key=lambda x: -x[0])
    return [mv for _, mv in out[:MAX_SCREEN]]


def material_left(board: chess.Board, pv: List[chess.Move], plies: int = KEEP_PLIES) -> float:
    """Pieces still on the board after `plies` of the line (pieces count 1, pawns 0.25): the fewer
    trades the line contains, the more is left."""
    b = board.copy(stack=False)
    for mv in pv[:plies]:
        if mv not in b.legal_moves:
            break
        b.push(mv)
    return sum(0.25 if p.piece_type == chess.PAWN else 1.0
               for p in b.piece_map().values() if p.piece_type != chess.KING)


def keep_pieces(board: chess.Board, infos: List[dict], exclude=(), max_loss=KEEP_LOSS) -> Optional[dict]:
    """infos: Stockfish MultiPV lines, best first. Among the lines Stockfish scores within KEEP_LOSS of
    its best, the one that trades the fewest pieces -- if that is clearly fewer than the best line's.
    Returns {"move", "san", "best_san", "loss", "kept"} or None to play the best move."""
    infos = [i for i in infos if i.get("pv") and win_pct(i, board) is not None and i["pv"][0] not in set(exclude)]
    if len(infos) < 2:
        return None
    top = win_pct(infos[0], board)
    if top < TRADE_FREE_BELOW:
        return None
    n = min(KEEP_PLIES, min(len(i["pv"]) for i in infos))
    base = material_left(board, infos[0]["pv"], n)
    pick, pick_key = None, (base + KEEP_GAIN - 1e-9, 0.0)
    for info in infos[1:]:
        w, mv = win_pct(info, board), info["pv"][0]
        if top - w > max_loss:
            continue
        if sacrifice_amount(board, mv) > 0:
            continue                                   # keeping pieces means not giving them away either
        key = (material_left(board, info["pv"], n), w)
        if key > pick_key:
            pick, pick_key = info, key
    if pick is None:
        return None
    mv = pick["pv"][0]
    return {"move": mv, "san": board.san(mv), "best_san": board.san(infos[0]["pv"][0]),
            "loss": round(top - win_pct(pick, board), 2), "kept": round(pick_key[0] - base, 2)}


def sf_budget(main: chess.engine.Limit):
    """(screen limit, verify limit) from the main search's limit."""
    if main.nodes:
        return chess.engine.Limit(nodes=max(20000, int(main.nodes * 0.35))), chess.engine.Limit(nodes=max(20000, int(main.nodes * 0.5)))
    t = main.time or 1.0
    return chess.engine.Limit(time=max(0.08, t * 0.35)), chess.engine.Limit(time=max(0.1, t * 0.5))


async def pick_sf(eng, board: chess.Board, main_info: dict, screen_limit, verify_limit, game=None,
                  on_check=None, stopped=None, exclude=(), steer=True, tuning="aggressive") -> dict:
    """exclude: moves he may not play (repetitions). steer: when no sacrifice is on, look for an equal
    move that sets one up (see STEER_LOSS)."""
    best = main_info["pv"][0]
    sacrifice_margin, steer_margin = style_margins(tuning)
    before = win_pct(main_info, board)
    res = {"move": best, "best": best, "brilliant": None, "checked": [], "creative": None}
    if before is None:
        return res
    done = lambda: stopped is not None and stopped()
    if is_brilliant(board, best, before, before, best):
        res["brilliant"] = _desc(board, best, before, before, "search", main_info["pv"])
        return res
    if not (TRADE_FREE_BELOW <= before <= MAX_BEFORE):
        return res                                  # decided already: no brilliancy possible
    can_sac = before >= MIN_AFTER                   # below that a sacrifice could not be "not losing"
    banned = set(exclude) | {best}
    sacs = [m for m in sacrifices(board, exclude=banned)] if can_sac else []
    if sacs and not done():
        if on_check is not None:
            await on_check(f"Screening {len(sacs)} sacrifice{'s' if len(sacs) > 1 else ''}…")
        infos = await eng.analyse(board, screen_limit, multipv=len(sacs), root_moves=sacs, game=game)
        if isinstance(infos, dict):
            infos = [infos]
        cands = []
        for info in infos:
            pv, w = info.get("pv"), win_pct(info, board)
            if not pv or w is None:
                continue
            res["checked"].append({"move": pv[0].uci(), "win": round(w, 1)})
            if before - w < sacrifice_margin + 3:
                cands.append((w, pv[0]))
        cands.sort(key=lambda x: -x[0])
        strongest = None
        for _, mv in cands[:MAX_VERIFY]:
            if done():
                break
            if on_check is not None:
                await on_check(f"Checking the sacrifice {board.san(mv)}…")
            w, pv = await verify(eng, board, mv, verify_limit, game=game)
            if w is None:
                continue
            res["checked"].append({"move": mv.uci(), "win": round(w, 1), "deep": True})
            if before - w < sacrifice_margin and is_brilliant(board, mv, before, w, best):
                if strongest is None or w > strongest[0]:
                    strongest = (w, mv, pv)
        if strongest is not None:
            w, mv, pv = strongest
            res["move"] = mv
            res["brilliant"] = _desc(board, mv, before, w, "verified", pv)
            return res
    # No sacrifice today. Set one up: among moves Stockfish scores the same as its best (within
    # STEER_LOSS in one MultiPV search, so the scores are comparable), prefer the one whose main line
    # has him sacrificing soon. Free: the alternatives are equal by Stockfish's own count.
    if steer and not done():
        try:
            infos = await eng.analyse(board, screen_limit, multipv=STEER_LINES, game=game)
        except chess.engine.EngineError:
            infos = []
        if isinstance(infos, dict):
            infos = [infos]
        infos = [i for i in infos if i.get("pv") and win_pct(i, board) is not None and i["pv"][0] not in set(exclude)]
        if tuning == "aggressive" and infos and not done():
            lines = [(i["pv"][0], win_pct(i, board), i["pv"]) for i in infos]
            reference = max(before, lines[0][1])
            attack = attacking_choice(board, best, reference, lines, steer_margin)
            if attack:
                mv, _ = attack
                score, _ = await verify(eng, board, mv, verify_limit, game=game)
                if score is not None and reference - score <= steer_margin:
                    res.update(move=mv, creative={"san": board.san(mv), "loss": round(max(0, reference - score), 2), "attack": True})
                    return res
        if len(infos) > 1 and infos[0]["pv"][0] == best:
            top = win_pct(infos[0], board)
            base = upcoming_sacrifice(board, infos[0]["pv"])
            pick, pick_key = None, (0, 0.0)
            for info in (infos[1:] if can_sac else []):
                w, pv = win_pct(info, board), info["pv"]
                if top - w > steer_margin or board.piece_type_at(pv[0].from_square) == chess.KING:
                    continue
                if sacrifice_amount(board, pv[0]) > 0:
                    continue                           # an unsound-looking give-away is not a set-up
                up = upcoming_sacrifice(board, pv)
                if up >= MIN_SAC and up > base and (up, w) > pick_key:
                    pick, pick_key = info, (up, w)
            if pick is not None:
                mv = pick["pv"][0]
                res["move"] = mv
                res["creative"] = {"san": board.san(mv), "best_san": board.san(best), "loss": round(top - pick_key[1], 2),
                                   "sets_up": pick_key[0]}
            else:
                # Nothing to set up: at least keep the pieces on. Fewer trades, more material to sacrifice.
                keep = keep_pieces(board, infos, max_loss=min(KEEP_LOSS, sacrifice_margin))
                if keep is not None:
                    res["move"] = keep["move"]
                    res["creative"] = {"san": keep["san"], "best_san": keep["best_san"], "loss": keep["loss"],
                                       "keeps": keep["kept"]}
    return res
