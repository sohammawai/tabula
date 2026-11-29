"""
engine/styles.py -- five more full-strength Stockfish personalities, in the same family as Boa
(engine/defensive.py) and Mr. Brilliant (engine/brilliant.py).

Each is Stockfish 19 at full power. It searches with MultiPV, so it knows its top few moves and their
win/draw/loss chances, and it only ever chooses among moves that are practically as good as the best
one: within TOL[style] of the best move's expected score (expected score = win% + draw%/2, from the
side to move). Among those, its own taste decides. Outside its comfort zone (a lost position, a
won one, the 50-move rule near) it simply plays the best move, so the style never costs a result.

  Hawk      attacker    pieces toward your king, open lines at it, checks; keeps queens on
  Glacier   grinder     trades when ahead, heads for endgames, active king, passed pawns
  Fox       swindler    when worse, picks the defence that leaves you the most ways to go wrong
  Corsair   gambiteer   gambit openings, development and open lines, pawns given for the initiative
  Bastion   fortress    the highest draw chance: closed pawns, locked files, your play taken away

How each keeps Stockfish's full strength (finish()): the main search is exactly plain Stockfish's
(one line, the same time). Then, as extra thinking time (half as long again), a MultiPV look ranks the
top moves at the same depth, the style picks within its tolerance, and a move other than the best is
played only after a search of its own confirms it costs at most VERIFY[style] against the main search.
A first version without that check lost about 150 Elo (Hawk 7/24): small "almost as good" choices add
up over a game. Tuning matches against plain Stockfish, 24 games each at 0.1 s a move (scripts/style_match.py):
plain Stockfish control 52%, Hawk 56%, Glacier 50%, Bastion 54%, Corsair 52%, Fox 50%; all within
the noise of a 24-game match of full strength, while 15-22% of their moves are their own choice
(Fox's only when he is worse, which against Stockfish itself is rare).
"""
import random
from typing import List, Optional

import chess
import chess.engine

from engine.brilliant import PV, sacrifice_amount

STYLES = ("attacker", "grinder", "swindler", "gambiteer", "fortress")

# expected score (%) each will give up at most for its taste: (normally, when clearly ahead)
TOL = {"attacker": (1.5, 0.6), "grinder": (1.2, 0.8), "swindler": (6.0, 0.0), "gambiteer": (2.0, 0.6), "fortress": (1.5, 0.5)}
VERIFY = {"attacker": 0.6, "grinder": 0.6, "gambiteer": 0.8, "fortress": 0.6}     # what the verify search may show it costs
LINES = {"attacker": 6, "grinder": 5, "swindler": 6, "gambiteer": 6, "fortress": 5}

# Corsair's repertoire: sound (or practically sound) gambits, as move lists from the start.
# He plays the next move of a line while the game follows it, if Stockfish thinks it costs at most
# GAMBIT_COST of expected score.
GAMBITS = [
    ("King's Gambit", "e2e4 e7e5 f2f4"),
    ("King's Gambit Accepted", "e2e4 e7e5 f2f4 e5f4 g1f3"),
    ("Danish Gambit", "e2e4 e7e5 d2d4 e5d4 c2c3"),
    ("Scotch Gambit", "e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f1c4"),
    ("Evans Gambit", "e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 b2b4"),
    ("Smith-Morra Gambit", "e2e4 c7c5 d2d4 c5d4 c2c3"),
    ("Vienna Gambit", "e2e4 e7e5 b1c3 g8f6 f2f4"),
    ("Queen's Gambit", "d2d4 d7d5 c2c4"),
    ("Queen's Gambit vs Indian", "d2d4 g8f6 c2c4"),
    ("Albin Countergambit", "d2d4 d7d5 c2c4 e7e5"),
    ("Budapest Gambit", "d2d4 g8f6 c2c4 e7e5"),
    ("Benko Gambit", "d2d4 g8f6 c2c4 c7c5 d4d5 b7b5"),
    ("Marshall Attack", "e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7 f1e1 b7b5 a4b3 e8g8 c2c3 d7d5"),
    ("Schliemann Gambit", "e2e4 e7e5 g1f3 b8c6 f1b5 f7f5"),
    ("Falkbeer Countergambit", "e2e4 e7e5 f2f4 d7d5"),
]
GAMBIT_COST = 8.0


# ------------------------------------------------------------------ shared measures
def _wdl(info, board) -> Optional[tuple]:
    w = info.get("wdl")
    if w is None:
        sc = info.get("score")
        if sc is None:
            return None
        w = sc.wdl(model="sf", ply=board.ply())
    w = w.pov(board.turn)
    return w.wins / 10.0, w.draws / 10.0, w.losses / 10.0


def _exp(w):
    return w[0] + w[1] / 2


def _material(pos: chess.Board, color=None) -> int:
    return sum(PV[p.piece_type] for p in pos.piece_map().values() if p.piece_type != chess.KING and (color is None or p.color == color))


def _hanging(pos: chess.Board, color: bool) -> int:
    total = 0
    for sq, p in pos.piece_map().items():
        if p.color != color or p.piece_type == chess.KING:
            continue
        att = pos.attackers(not color, sq)
        if not att:
            continue
        cheapest = min(PV[pos.piece_type_at(a)] or 100 for a in att)
        if not pos.attackers(color, sq) or cheapest < PV[p.piece_type]:
            total += PV[p.piece_type]
    return total


def _zone(pos: chess.Board, color: bool) -> chess.SquareSet:
    k = pos.king(color)
    if k is None:
        return chess.SquareSet()
    z = chess.SquareSet(chess.BB_KING_ATTACKS[k]) | chess.SquareSet.from_square(k)
    # and the squares one more step out, toward the middle (where attacks gather)
    f, r = chess.square_file(k), chess.square_rank(k)
    step = 1 if color == chess.WHITE else -1
    for df in (-1, 0, 1):
        ff, rr = f + df, r + 2 * step
        if 0 <= ff < 8 and 0 <= rr < 8:
            z.add(chess.square(ff, rr))
    return z


def _pressure(pos: chess.Board, me: bool) -> float:
    """How hard `me` is pressing the enemy king: attacks on its zone, pieces near it, open files at it."""
    them = not me
    k = pos.king(them)
    if k is None:
        return 0.0
    zone = _zone(pos, them)
    hits = sum(len(pos.attackers(me, sq)) for sq in zone)
    near = 0.0
    for sq, p in pos.piece_map().items():
        if p.color == me and p.piece_type in (chess.QUEEN, chess.ROOK, chess.BISHOP, chess.KNIGHT):
            d = chess.square_distance(sq, k)
            near += max(0, 4 - d) * (1.5 if p.piece_type == chess.QUEEN else 1.0)
    files = 0
    for df in (-1, 0, 1):
        f = chess.square_file(k) + df
        if not 0 <= f < 8:
            continue
        their_pawns = any(pos.piece_at(chess.square(f, r)) == chess.Piece(chess.PAWN, them) for r in range(8))
        if not their_pawns:
            files += 1
            if any(pos.piece_at(chess.square(f, r)) in (chess.Piece(chess.ROOK, me), chess.Piece(chess.QUEEN, me)) for r in range(8)):
                files += 1
    return hits + 0.5 * near + 1.2 * files


def _danger(pos: chess.Board, me: bool) -> int:
    return sum(len(pos.attackers(not me, sq)) for sq in _zone(pos, me))


def _mobility(pos: chess.Board, color: bool) -> int:
    p = pos.copy(stack=False)
    p.turn = color
    p.ep_square = None
    return sum(1 for _ in p.pseudo_legal_moves)


def _open_files(pos: chess.Board) -> int:
    return sum(1 for f in range(8) if not any(pos.piece_type_at(chess.square(f, r)) == chess.PAWN for r in range(8)))


def _locked_pawns(pos: chess.Board) -> int:
    """Pawns blocked head-on by an enemy pawn: the more, the more closed the position."""
    n = 0
    for sq in pos.pieces(chess.PAWN, chess.WHITE):
        ahead = sq + 8
        if ahead < 64 and pos.piece_at(ahead) == chess.Piece(chess.PAWN, chess.BLACK):
            n += 1
    return n


def _passed(pos: chess.Board, color: bool) -> float:
    """Passed pawns of `color`, weighted by how far up they are."""
    total = 0.0
    them = not color
    for sq in pos.pieces(chess.PAWN, color):
        f, r = chess.square_file(sq), chess.square_rank(sq)
        ranks = range(r + 1, 8) if color == chess.WHITE else range(0, r)
        blocked = any(pos.piece_at(chess.square(ff, rr)) == chess.Piece(chess.PAWN, them)
                      for ff in (f - 1, f, f + 1) if 0 <= ff < 8 for rr in ranks)
        if not blocked:
            total += 1 + (r if color == chess.WHITE else 7 - r) / 3
    return total


def _queens_traded(board: chess.Board, after: chess.Board) -> bool:
    """The move takes a queen off while both sides had one (a queen trade, or the start of one)."""
    q = lambda p: len(p.pieces(chess.QUEEN, chess.WHITE)) + len(p.pieces(chess.QUEEN, chess.BLACK))
    return q(board) >= 2 and q(after) < q(board)


def _developed(pos: chess.Board, color: bool) -> int:
    home = 0 if color == chess.WHITE else 7
    n = 0
    for pt, files in ((chess.KNIGHT, (1, 6)), (chess.BISHOP, (2, 5))):
        for f in files:
            if pos.piece_at(chess.square(f, home)) != chess.Piece(pt, color):
                n += 1
    k = pos.king(color)
    if k is not None and chess.square_file(k) in (2, 6) and chess.square_rank(k) == home:
        n += 1
    return n


# ------------------------------------------------------------------ the tastes (lower key = preferred)
def _attacker(board, mv, after, me, ahead):
    key = -0.35 * (_pressure(after, me) - _pressure(board, me))
    key -= 0.25 * _pressure(after, me)
    if after.is_check():
        key -= 1.0
    if _queens_traded(board, after):
        key += 3.0                                    # attackers keep the queens on
    if board.piece_type_at(mv.from_square) == chess.PAWN:   # pawn storm toward their king
        k = board.king(not me)
        if k is not None and abs(chess.square_file(mv.to_square) - chess.square_file(k)) <= 1:
            key -= 0.8
    key += 0.5 * _hanging(after, me)
    if sacrifice_amount(board, mv) >= 2:
        key += 2.0                                    # (big sacrifices are Mr. Brilliant's job)
    return key


def _grinder(board, mv, after, me, ahead):
    key = 0.0
    lost = _material(board) - _material(after)
    if board.is_capture(mv) and lost > 0:
        key -= (0.9 if ahead else 0.35) * min(lost, 9) / 3 + (0.6 if ahead else 0.1)
    if _queens_traded(board, after):
        key -= 1.5 if ahead else 0.6
    key -= 0.6 * (_passed(after, me) - _passed(board, me))
    if _material(after) <= 26:                        # an endgame: the king is a fighting piece
        k = after.king(me)
        if k is not None:
            key += 0.25 * (abs(3.5 - chess.square_file(k)) + abs(3.5 - chess.square_rank(k)))
    key += 0.03 * _mobility(after, not me)           # and less play for the other side
    key += 0.7 * _hanging(after, me)
    if sacrifice_amount(board, mv) >= 1:
        key += 2.5
    return key


def _gambiteer(board, mv, after, me, ahead):
    key = 0.0
    sac = sacrifice_amount(board, mv)
    if sac == 1:
        key -= 1.0                                    # a pawn for the initiative: gladly
    elif sac >= 2:
        key += 1.5
    key -= 0.6 * (_developed(after, me) - _developed(board, me))
    key -= 0.4 * (_open_files(after) - _open_files(board))
    key -= 0.08 * (_mobility(after, me) - _mobility(board, me))
    if after.is_check():
        key -= 0.4
    if _queens_traded(board, after):
        key += 1.5
    return key


def _fortress(board, mv, after, me, ahead, w=None):
    key = 0.0
    key += 0.6 * (_open_files(after) - _open_files(board))
    key -= 0.6 * (_locked_pawns(after) - _locked_pawns(board))
    key += 0.05 * _mobility(after, not me)            # take their play away
    key += 0.4 * _danger(after, me)
    key += 0.8 * _hanging(after, me)
    if board.is_capture(mv):
        key -= 0.3                                    # trades make draws
    if sacrifice_amount(board, mv) >= 1:
        key += 3.0
    return key


TASTE = {"attacker": _attacker, "grinder": _grinder, "gambiteer": _gambiteer, "fortress": _fortress}


def gambit_move(board: chess.Board, me: bool) -> Optional[chess.Move]:
    """Corsair's next book move, while the game (from the standard start) follows one of his gambits."""
    root = board.root()
    if root.fen() != chess.STARTING_FEN or len(board.move_stack) > 20:
        return None
    played = [m.uci() for m in board.move_stack]
    nexts = []
    for _, line in GAMBITS:
        mv = line.split()
        if len(mv) > len(played) and mv[:len(played)] == played:
            nexts.append(mv[len(played)])
    legal = [m for m in (chess.Move.from_uci(u) for u in set(nexts)) if m in board.legal_moves]
    return random.choice(legal) if legal else None


# ------------------------------------------------------------------ choosing
async def finish(eng, board: chess.Board, main: dict, style: str, extra: float, game=None) -> dict:
    """After the main search (one line, full strength, the same time plain Stockfish gets), a second
    look of `extra` seconds with MultiPV: the hash is warm, so the top few moves get compared at a good
    depth. The style chooses among those within its tolerance of the main search's move, judged at the
    same depth; if that second look doesn't even list the main move, the main move is played."""
    best = main["pv"][0]
    res = {"move": best, "best": best, "why": None}
    if style == "gambiteer":
        g = gambit_move(board, board.turn)
        if g is not None:
            return await pick(eng, board, [main], style, limit=chess.engine.Limit(time=extra), game=game)
    try:
        lines = await eng.analyse(board, chess.engine.Limit(time=max(0.05, extra * 0.45)), multipv=LINES[style], game=game)
    except Exception:
        return res
    if isinstance(lines, dict):
        lines = [lines]
    lines = [l for l in lines if l.get("pv")]
    mine = [l for l in lines if l["pv"][0] == best]
    if not mine:
        return res
    ordered = mine + [l for l in lines if l["pv"][0] != best]
    out = await pick(eng, board, ordered, style, limit=chess.engine.Limit(time=max(0.05, extra * 0.3)), game=game)
    if out["move"] == best:
        return out
    # Verify: the styled move gets a search of its own, and is played only if it holds up against the
    # main search's verdict on the best move (the MultiPV look is shallower, and small misjudgements add up)
    m = _wdl(main, board)
    try:
        info = await eng.analyse(board, chess.engine.Limit(time=max(0.05, extra * 0.55)), root_moves=[out["move"]], game=game)
        w = _wdl(info, board)
    except Exception:
        w = None
    limit_cost = VERIFY.get(style, 1.0) if style != "swindler" else TOL["swindler"][0]
    if m is None or w is None or _exp(m) - _exp(w) > limit_cost:
        return res
    return out


def _budget(limit, board, share):
    """Seconds for one of the extra checks: a share of the move's time, or of what is left on the clock."""
    if limit is not None and getattr(limit, "time", None):
        return max(0.05, min(1.0, limit.time * share))
    clock = None
    if limit is not None:
        clock = limit.white_clock if board.turn == chess.WHITE else limit.black_clock
    if clock:
        return max(0.03, min(0.4, clock / 200))
    return 0.2


async def pick(eng, board: chess.Board, lines: List[dict], style: str, limit=None, game=None) -> dict:
    """lines: Stockfish MultiPV infos, best first. Returns {"move", "best", "why"}."""
    best = lines[0]["pv"][0]
    res = {"move": best, "best": best, "why": None}
    b = _wdl(lines[0], board)
    if b is None:
        return res
    best_exp = _exp(b)
    me = board.turn

    if style == "gambiteer":
        g = gambit_move(board, me)
        if g is not None and g != best:
            w = None
            for info in lines:
                if info.get("pv") and info["pv"][0] == g:
                    w = _wdl(info, board)
            if w is None and eng is not None:
                try:
                    t = _budget(limit, board, 1 / 3)
                    info = await eng.analyse(board, chess.engine.Limit(time=t), root_moves=[g], game=game)
                    w = _wdl(info, board)
                except Exception:
                    w = None
            if w is not None and best_exp - _exp(w) <= GAMBIT_COST:
                res.update(move=g, why={"kind": "gambit", "san": board.san(g)})
                return res
        elif g is not None:
            return res

    if style == "swindler":
        return await _swindle(eng, board, lines, b, res, limit, game)

    if len(lines) < 2 or best_exp > 97 or board.halfmove_clock >= 40:
        return res
    if style == "fortress" and best_exp >= 70:
        return res                                    # clearly winning: no need for a fortress, win it
    if style in ("attacker", "gambiteer") and best_exp < 25:
        return res                                    # (lost: best defence is the best move)
    ahead = best_exp >= 62
    tol = TOL[style][1] if best_exp >= 85 else TOL[style][0]
    taste = TASTE[style]
    scored = []
    for info in lines:
        pv = info.get("pv")
        w = _wdl(info, board) if pv else None
        if not pv or w is None:
            continue
        exp = _exp(w)
        if best_exp - exp > tol:
            continue
        after = board.copy(stack=False)
        after.push(pv[0])
        key = taste(board, pv[0], after, me, ahead) + 0.8 * (best_exp - exp)
        if style == "fortress":
            key -= 0.06 * (w[1] - b[1])                # a higher draw chance
            key += 0.05 * w[2]                          # and a low chance of losing
        scored.append((key, pv[0], w))
    if not scored:
        return res
    scored.sort(key=lambda x: x[0])
    mv = scored[0][1]
    res["move"] = mv
    if mv != best:
        res["why"] = {"kind": style, "san": board.san(mv), "best_san": board.san(best),
                      "cost": round(best_exp - _exp(scored[0][2]), 1)}
    return res


async def _swindle(eng, board, lines, b, res, limit, game):
    """Fox: in a worse position, of the defences within reach of the best, the one that leaves the
    opponent the fewest safe replies: after it, how many of their sensible moves throw the advantage
    away? A quick MultiPV search from their side answers that for each candidate."""
    best_exp = _exp(b)
    if eng is None or len(lines) < 2 or best_exp > 42 or best_exp < 1 or board.halfmove_clock >= 40:
        return res
    tol = TOL["swindler"][0]
    cands = []
    for info in lines:
        pv = info.get("pv")
        w = _wdl(info, board) if pv else None
        if pv and w is not None and best_exp - _exp(w) <= tol:
            cands.append((pv[0], w))
    if len(cands) < 2:
        return res
    t = _budget(limit, board, 1 / (len(cands) + 1))
    scored = []
    for mv, w in cands:
        after = board.copy()
        after.push(mv)
        if after.is_game_over():
            continue
        try:
            infos = await eng.analyse(after, chess.engine.Limit(time=t), multipv=6, game=game)
        except Exception:
            continue
        if isinstance(infos, dict):
            infos = [infos]
        ws = [_wdl(i, after) for i in infos if i.get("pv")]
        ws = [x for x in ws if x is not None]
        if not ws:
            continue
        top = _exp(ws[0])
        # their replies that give back a real part of their advantage (from their side: top - exp)
        traps = sum(1 for x in ws[1:] if top - _exp(x) >= 8)
        only = len(ws) >= 3 and traps >= len(ws) - 1
        key = -traps - (2.0 if only else 0.0) + 0.25 * (best_exp - _exp(w))
        if after.is_check():
            key -= 0.3
        scored.append((key, mv, w, traps))
    if not scored:
        return res
    scored.sort(key=lambda x: x[0])
    mv = scored[0][1]
    res["move"] = mv
    if mv != res["best"]:
        res["why"] = {"kind": "swindler", "san": board.san(mv), "best_san": board.san(res["best"]),
                      "traps": scored[0][3], "cost": round(best_exp - _exp(scored[0][2]), 1)}
    return res
