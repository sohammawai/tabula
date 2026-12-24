"""Spell cards: the rules of each card, checked with python-chess, and how a bot decides which card to play.

A card is played on your own turn, before your move, and costs energy. Some change the board (Swap, Blink,
Reinforcements, Knighting, Sabotage): the game goes on from the new position. Others set a rule for the opponent's
next turn (Frost lock, Aegis, Ceasefire) or for your own (Haste: a second move). Foresight and Spyglass show what
the engine sees; Time warp takes back a move pair; Hourglass adds time.

Every board change keeps the game legal: no pawn on the first or last rank, the side not to move never left in
check, your own king never put in check by your own card.

The bot looks at each card it holds with a quick Stockfish search: what the card would gain it, in centipawns, from
the move it is about to play. It plays the card with the best gain for its cost, if the gain is worth it.
"""
from __future__ import annotations

import random
import threading
import time
from typing import Callable, Dict, List, Optional, Tuple

import chess
import chess.engine

# id: (name, cost, rarity, what it needs)
CARDS: Dict[str, dict] = {
    "frost":     {"name": "Frost lock",     "cost": 2, "rarity": "common",    "need": "enemy"},
    "aegis":     {"name": "Aegis",          "cost": 2, "rarity": "common",    "need": "own"},
    "foresight": {"name": "Foresight",      "cost": 1, "rarity": "common",    "need": None},
    "spyglass":  {"name": "Spyglass",       "cost": 1, "rarity": "common",    "need": None},
    "hourglass": {"name": "Hourglass",      "cost": 1, "rarity": "common",    "need": None},
    "swap":      {"name": "Swap",           "cost": 2, "rarity": "rare",      "need": "own2"},
    "haste":     {"name": "Haste",          "cost": 3, "rarity": "rare",      "need": None},
    "ceasefire": {"name": "Ceasefire",      "cost": 3, "rarity": "rare",      "need": None},
    "blink":     {"name": "Blink",          "cost": 3, "rarity": "rare",      "need": "own+square"},
    "timewarp":  {"name": "Time warp",      "cost": 3, "rarity": "rare",      "need": None},
    "reinforce": {"name": "Reinforcements", "cost": 3, "rarity": "rare",      "need": "square"},
    "knighting": {"name": "Knighting",      "cost": 4, "rarity": "legendary", "need": "own"},
    "sabotage":  {"name": "Sabotage",       "cost": 5, "rarity": "legendary", "need": "enemy"},
    # rule cards on many squares at once (the page keeps the rules; the bot weighs them here)
    "phalanx":   {"name": "Phalanx",        "cost": 3, "rarity": "rare",      "need": None},
    "blizzard":  {"name": "Blizzard",       "cost": 4, "rarity": "legendary", "need": "area"},
    # the third set
    "rally":     {"name": "Rally",          "cost": 3, "rarity": "rare",      "need": None},
    "banish":    {"name": "Banish",         "cost": 6, "rarity": "legendary", "need": "enemy"},
    "ascend":    {"name": "Ascend",         "cost": 5, "rarity": "legendary", "need": "own"},
}
BOARD_CARDS = ("swap", "blink", "reinforce", "knighting", "sabotage", "rally", "banish", "ascend", "crown", "squire")     # (the last two: Ascend and Knighting in Spellbook)
RULE_CARDS = ("frost", "aegis", "ceasefire", "phalanx", "blizzard")        # these bind the other side's next move
VALUE = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9, chess.KING: 20}
GLANCE = 1500                                                           # nodes for a first look at one of many choices
MATE = 3000


def _sq(name: str) -> int:
    return chess.parse_square(name)


def _rel_rank(color: bool, sq: int) -> int:
    """1..8 from this side's own back rank."""
    r = chess.square_rank(sq) + 1
    return r if color == chess.WHITE else 9 - r


def _clean(b: chess.Board) -> chess.Board:
    b.ep_square = None
    b.castling_rights = b.clean_castling_rights()
    return b


def _ok_after(b: chess.Board, color: bool) -> Optional[str]:
    """Why this position may not stand, with `color` to move after its own card, else None."""
    if any(_rel_rank(chess.WHITE, s) in (1, 8) for s in b.pieces(chess.PAWN, chess.WHITE)) or \
       any(_rel_rank(chess.WHITE, s) in (1, 8) for s in b.pieces(chess.PAWN, chess.BLACK)):
        return "a pawn can't stand on the first or last rank"
    ok = b.king(not color)
    if ok is not None and b.is_attacked_by(color, ok):
        return "a card can't give check"
    mk = b.king(color)
    if mk is not None and b.is_attacked_by(not color, mk):
        return "a card can't leave your own king in check"
    return None


def _color(c) -> bool:
    return chess.WHITE if c in ("w", "white", True, 1) else chess.BLACK


def pawns_lost(b: chess.Board, color: bool) -> int:
    """Pawns this side has really lost. One that became a piece (a promotion, Knighting, Ascend) is not lost: giving it
    back would leave more pieces than a game of chess can have, and Stockfish refuses such a board."""
    n = lambda t: len(b.pieces(t, color))
    became = max(0, n(chess.KNIGHT) - 2) + max(0, n(chess.BISHOP) - 2) + max(0, n(chess.ROOK) - 2) + max(0, n(chess.QUEEN) - 1)
    return max(0, 8 - n(chess.PAWN) - became)


# ---------------------------------------------------------------- targets
def targets(fen: str, card: str, color, first: Optional[str] = None) -> dict:
    """The squares that can be chosen for this card now: {squares: [...], step: 1|2, why?}."""
    b = chess.Board(fen)
    me = _color(color)
    out: List[str] = []
    if card == "frost":
        out = [chess.square_name(s) for s, p in b.piece_map().items() if p.color != me and p.piece_type != chess.KING
               and any(m.from_square == s for m in _their_moves(b, me))]
    elif card in ("aegis",):
        out = [chess.square_name(s) for s, p in b.piece_map().items() if p.color == me and p.piece_type != chess.KING]
    elif card in ("knighting", "squire"):
        out = [chess.square_name(s) for s in b.pieces(chess.PAWN, me) if _rel_rank(me, s) >= (5 if card == "knighting" else 4)
               and not _ok_after(_promote(b, s, me), me)]
    elif card == "crown":
        out = [chess.square_name(s) for s in b.pieces(chess.PAWN, me) if _rel_rank(me, s) >= 6
               and not _ok_after(_promote(b, s, me, chess.QUEEN), me)]
    elif card == "sabotage":
        out = [chess.square_name(s) for s in b.pieces(chess.PAWN, not me) if not _ok_after(_remove(b, s), me)]
    elif card == "banish":
        out = [chess.square_name(s) for s in (b.pieces(chess.KNIGHT, not me) | b.pieces(chess.BISHOP, not me)) if not _ok_after(_remove(b, s), me)]
    elif card == "ascend":
        out = [chess.square_name(s) for s in b.pieces(chess.PAWN, me) if _rel_rank(me, s) == 7
               and chess.square(chess.square_file(s), 7 if me == chess.WHITE else 0) not in b.piece_map()
               and not _ok_after(_ascend(b, s, me), me)]
    elif card == "reinforce":
        if pawns_lost(b, me) > 0:
            rank = 1 if me == chess.WHITE else 6
            for f in range(8):
                s = chess.square(f, rank)
                if b.piece_at(s) is None and not _ok_after(_drop(b, s, me), me):
                    out.append(chess.square_name(s))
    elif card == "swap":
        if first is None:
            mine = [s for s, p in b.piece_map().items() if p.color == me and p.piece_type not in (chess.KING, chess.QUEEN)]
            out = [chess.square_name(a) for a in mine if any(_swap_ok(b, a, c, me) for c in mine if c != a)]
        else:
            a = _sq(first)
            out = [chess.square_name(c) for c, p in b.piece_map().items() if p.color == me and p.piece_type not in (chess.KING, chess.QUEEN)
                   and c != a and _swap_ok(b, a, c, me)]
    elif card == "blink":
        if first is None:
            out = [chess.square_name(s) for s, p in b.piece_map().items() if p.color == me
                   and p.piece_type in (chess.KNIGHT, chess.BISHOP, chess.ROOK) and _blink_dests(b, s, me)]
        else:
            out = [chess.square_name(t) for t in _blink_dests(b, _sq(first), me)]
    return {"squares": out, "step": 2 if card in ("swap", "blink") and first else 1}


def _their_moves(b: chess.Board, me: bool) -> List[chess.Move]:
    t = b.copy(stack=False)
    t.turn = not me
    t.ep_square = None
    return list(t.legal_moves)


def _swap_ok(b: chess.Board, a: int, c: int, me: bool) -> bool:
    pa, pc = b.piece_at(a), b.piece_at(c)
    if not pa or not pc or pa.color != pc.color or pa.piece_type == pc.piece_type or {chess.QUEEN, chess.KING} & {pa.piece_type, pc.piece_type}:
        return False
    return not _ok_after(_swap(b, a, c), me)


def _swap(b: chess.Board, a: int, c: int) -> chess.Board:
    n = b.copy(stack=False)
    pa, pc = n.piece_at(a), n.piece_at(c)
    n.set_piece_at(a, pc)
    n.set_piece_at(c, pa)
    return _clean(n)


def _blink_dests(b: chess.Board, s: int, me: bool) -> List[int]:
    out = []
    for t in chess.SQUARES:
        if b.piece_at(t) is None and _rel_rank(me, t) <= 4:
            n = b.copy(stack=False)
            n.set_piece_at(t, n.remove_piece_at(s))
            if not _ok_after(_clean(n), me):
                out.append(t)
    return out


def _promote(b: chess.Board, s: int, me: bool, to: int = chess.KNIGHT) -> chess.Board:
    n = b.copy(stack=False)
    n.set_piece_at(s, chess.Piece(to, me))
    return _clean(n)


def _ascend(b: chess.Board, s: int, me: bool) -> chess.Board:
    """Ascend: the pawn on the 7th rank steps onto the last rank as a queen (the square ahead must be empty)."""
    n = b.copy(stack=False)
    n.remove_piece_at(s)
    n.set_piece_at(chess.square(chess.square_file(s), 7 if me == chess.WHITE else 0), chess.Piece(chess.QUEEN, me))
    return _clean(n)


def _rally(b: chess.Board, me: bool) -> Tuple[chess.Board, List[str]]:
    """Rally: every pawn of yours that can step one square forward does (not onto the last rank, never giving check)."""
    n = b.copy(stack=False)
    step = 8 if me == chess.WHITE else -8
    moved = []
    pawns = sorted(n.pieces(chess.PAWN, me), key=lambda q: -chess.square_rank(q) if me == chess.WHITE else chess.square_rank(q))
    for q in pawns:
        t = q + step
        if not 0 <= t < 64 or n.piece_at(t) is not None or _rel_rank(me, t) >= 8:
            continue
        trial = n.copy(stack=False)
        trial.set_piece_at(t, trial.remove_piece_at(q))
        if not _ok_after(_clean(trial), me):
            n = trial
            moved.append(chess.square_name(t))
    return _clean(n), moved


def _remove(b: chess.Board, s: int) -> chess.Board:
    n = b.copy(stack=False)
    n.remove_piece_at(s)
    return _clean(n)


def _drop(b: chess.Board, s: int, me: bool) -> chess.Board:
    n = b.copy(stack=False)
    n.set_piece_at(s, chess.Piece(chess.PAWN, me))
    return _clean(n)


def spring(b: chess.Board, s: int, shielded: bool = False) -> Tuple[Optional[chess.Board], str]:
    """A piece has just landed on the other side's mine on this square, by a move or by a card: the position without it (None
    when it stays), and what happened. The mine is used up either way. A king kicks it away and a shield withstands it. It
    doesn't go off under a piece that covers a king, where the position without that piece could not stand."""
    p = b.piece_at(s)
    name = chess.piece_name(p.piece_type)
    if p.piece_type == chess.KING:
        return None, "is kicked away by the king"
    if shielded:
        return None, f"goes off, but the shield saves the {name}"
    left = _remove(b, s)
    if left.is_attacked_by(not p.color, left.king(p.color)):
        return None, f"doesn't go off: the {name} covers its king"
    if left.turn == p.color and left.is_attacked_by(p.color, left.king(not p.color)):
        return None, f"doesn't go off: the {name} covers the other king"          # (a card can't give check)
    return left, f"destroys the {name}"


def _stepped(b: chess.Board, m: chess.Move, mined: set) -> Optional[chess.Board]:
    """The board after a move that sets off a mine (these squares hold the other side's), or None when no piece is lost."""
    lands = [m.to_square]
    if b.is_castling(m):
        lands.append(chess.square(5 if chess.square_file(m.to_square) > 4 else 3, chess.square_rank(m.to_square)))
    if not mined.intersection(lands):
        return None
    n, lost = b.copy(stack=False), False
    n.push(m)
    for s in lands:
        left = spring(n, s)[0] if s in mined else None
        if left is not None:
            n, lost = left, True
    return n if lost else None


def _plain(b: chess.Board, line: List[chess.Move], laid: Dict[bool, set]) -> List[str]:
    """The engine's line, up to the first move that would set off a mine."""
    n, out = b.copy(stack=False), []
    for m in line:
        if _stepped(n, m, laid[not n.turn]) is not None:
            break
        out.append(m.uci())
        n.push(m)
    return out


# ---------------------------------------------------------------- applying a board card
def apply(fen: str, card: str, color, sel: dict) -> dict:
    """The new position after a board card ({fen, note}), or {error}. Rule cards are checked, not applied."""
    b = chess.Board(fen)
    me = _color(color)
    if b.turn != me:
        return {"error": "a card is played on your own turn"}
    try:
        if card == "swap":
            a, c = _sq(sel["a"]), _sq(sel["b"])
            if not _swap_ok(b, a, c, me):
                return {"error": "those two can't swap"}
            n = _swap(b, a, c)
            pa, pc = b.piece_at(a), b.piece_at(c)
            note = f"Swap: {chess.piece_name(pa.piece_type)} {sel['a']} and {chess.piece_name(pc.piece_type)} {sel['b']} trade places"
        elif card == "blink":
            s, t = _sq(sel["from"]), _sq(sel["to"])
            if t not in _blink_dests(b, s, me):
                return {"error": "it can't blink there"}
            n = b.copy(stack=False)
            p = n.remove_piece_at(s)
            n.set_piece_at(t, p)
            n = _clean(n)
            note = f"Blink: the {chess.piece_name(p.piece_type)} jumps from {sel['from']} to {sel['to']}"
        elif card == "reinforce":
            s = _sq(sel["sq"])
            if sel["sq"] not in targets(fen, card, color)["squares"]:
                return {"error": "no reinforcements can land there"}
            n = _drop(b, s, me)
            note = f"Reinforcements: a pawn returns on {sel['sq']}"
        elif card in ("knighting", "squire"):
            s = _sq(sel["sq"])
            if sel["sq"] not in targets(fen, card, color)["squares"]:
                return {"error": "only a pawn on your opponent's half can be knighted" if card == "knighting" else "only a pawn on your 4th rank or further can be knighted"}
            n = _promote(b, s, me)
            note = f"Knighting: the pawn on {sel['sq']} becomes a knight"
        elif card == "crown":
            s = _sq(sel["sq"])
            if sel["sq"] not in targets(fen, card, color)["squares"]:
                return {"error": "only a pawn on your 6th or 7th rank can become a queen"}
            n = _promote(b, s, me, chess.QUEEN)
            note = f"Ascend: the pawn on {sel['sq']} becomes a queen"
        elif card == "sabotage":
            s = _sq(sel["sq"])
            if sel["sq"] not in targets(fen, card, color)["squares"]:
                return {"error": "that pawn can't be sabotaged"}
            n = _remove(b, s)
            note = f"Sabotage: the pawn on {sel['sq']} is gone"
        elif card == "banish":
            s = _sq(sel["sq"])
            if sel["sq"] not in targets(fen, card, color)["squares"]:
                return {"error": "only an enemy knight or bishop can be banished"}
            p = b.piece_at(s)
            n = _remove(b, s)
            note = f"Banish: the {chess.piece_name(p.piece_type)} on {sel['sq']} is gone"
        elif card == "ascend":
            s = _sq(sel["sq"])
            if sel["sq"] not in targets(fen, card, color)["squares"]:
                return {"error": "only a pawn on your 7th rank, with the square ahead empty, can ascend"}
            n = _ascend(b, s, me)
            note = f"Ascend: the pawn on {sel['sq']} becomes a queen"
        elif card == "rally":
            n, moved = _rally(b, me)
            if not moved:
                return {"error": "no pawn can step forward"}
            note = f"Rally: {len(moved)} pawn{'s' if len(moved) != 1 else ''} step{'' if len(moved) != 1 else 's'} forward"
            return {"fen": n.fen(), "note": note, "squares": moved}
        else:
            return {"error": "not a board card"}
    except (KeyError, ValueError):
        return {"error": "choose the squares first"}
    why = _ok_after(n, me)
    if why:
        return {"error": why}
    return {"fen": n.fen(), "note": note}


def flip_turn(fen: str) -> Optional[str]:
    """Haste: the same position with the mover to move again, unless that would be illegal (the opponent in check)."""
    b = chess.Board(fen)
    if b.is_check():
        return None
    b.turn = not b.turn
    b.ep_square = None
    if b.king(not b.turn) is not None and b.is_attacked_by(b.turn, b.king(not b.turn)):
        return None
    if not any(b.legal_moves):
        return None
    return b.fen()


# ---------------------------------------------------------------- a small Stockfish of its own
class Brain:
    def __init__(self, path_fn: Callable[[chess.Board], Optional[str]]):
        self.path_fn = path_fn
        self.engs: Dict[str, chess.engine.SimpleEngine] = {}
        self.lock = threading.Lock()

    def _eng(self, b: chess.Board):
        p = self.path_fn(b)
        if not p:
            return None
        e = self.engs.get(p)
        if e is None:
            e = chess.engine.SimpleEngine.popen_uci(p)
            e.configure({k: v for k, v in {"Threads": 1, "Hash": 32}.items() if k in e.options})
            self.engs[p] = e
        return e

    def ev(self, b: chess.Board, pov: bool, secs: float = 0.05, roots: Optional[List[chess.Move]] = None, nodes: Optional[int] = None) -> Tuple[int, Optional[chess.Move]]:
        """(centipawns for `pov`, best move) with a short search."""
        if b.is_checkmate():
            return (-MATE if b.turn == pov else MATE), None
        if b.is_game_over():
            return 0, None
        e = self._eng(b)
        if e is None:
            raise RuntimeError("no Stockfish")
        try:
            # a node budget as well as a time: on a quick computer it stops as soon as the search is good enough
            info = e.analyse(b, chess.engine.Limit(time=secs, nodes=nodes or max(4000, int(secs * 300_000))), root_moves=roots or None)
        except chess.engine.EngineTerminatedError:
            self.engs = {k: v for k, v in self.engs.items() if v is not e}
            raise
        sc = info["score"].pov(pov).score(mate_score=MATE)
        sc = max(-MATE, min(MATE, sc))
        pv = info.get("pv") or []
        return sc, (pv[0] if pv else None)

    def peek(self, fen: str, threat: bool, mines: Optional[dict] = None, only: Optional[List[str]] = None) -> dict:
        """Foresight (your best move) or Spyglass (what the opponent would play if it were their move). `mines`: {"w": [...], "b": [...]},
        those the player knows of; `only`: the moves a card has left them."""
        b = chess.Board(fen)
        me = b.turn
        base = None
        if threat:
            with self.lock:
                base, _ = self.ev(b, me, 0.25)
            if b.is_check():
                return {"moves": [], "note": "You are in check: the threat is on your king."}
            n = b.copy(stack=False)
            n.turn = not me
            n.ep_square = None
            if not any(n.legal_moves):
                return {"moves": []}
            b = n
        laid = {c: {_sq(s) for s in (mines or {}).get("w" if c else "b") or [] if s in chess.SQUARE_NAMES} for c in (True, False)}
        moves = [m for m in b.legal_moves if not only or m.uci() in only] or list(b.legal_moves)
        # Stockfish has never heard of a mine: a move that sets one off is judged by the board it leaves, the others by Stockfish
        hot = {m: left for m in moves if (left := _stepped(b, m, laid[not b.turn])) is not None}
        safe = [m for m in moves if m not in hot]
        out = []
        with self.lock:
            e = self._eng(b)
            if e is None:
                return {"error": "no Stockfish"}
            info = e.analyse(b, chess.engine.Limit(time=0.6), multipv=2, root_moves=safe if len(safe) < b.legal_moves.count() else None) if safe else []
            for inf in (info if isinstance(info, list) else [info]):
                pv = inf.get("pv") or []
                if pv:
                    out.append({"uci": pv[0].uci(), "san": b.san(pv[0]), "line": _plain(b, pv[:4], laid), "cp": inf["score"].pov(me).score(mate_score=MATE)})
            worth = sorted(hot, key=lambda m: -(b.is_capture(m) + b.gives_check(m)))[:8]
            for m in worth:
                out.append({"uci": m.uci(), "san": b.san(m).rstrip("+#"), "line": [m.uci()], "cp": self.ev(hot[m], me, 0.05)[0]})
        out.sort(key=lambda x: -x["cp"] if b.turn == me else x["cp"])
        return {"moves": out[:2], "base": base}

    # ------------------------------------------------------------ the bot's choice
    def decide(self, fen: str, hand: List[str], energy: int, skill: float = 1.0, low_time: bool = False,
               budget: float = 1.6, costs: Optional[Dict[str, int]] = None, thr: int = 45, save: bool = False) -> dict:
        """The card this bot plays now ({card, sel, gain, plan}) or {card: None}. `plan`: the moves the card was chosen for (both of
        Haste's; the capture that a Frost lock on the defender prepares), which the page has the bot play, because its engine has never
        heard of cards. `costs`: card costs after a hero's discount; `thr`: the least gain (centipawns) worth a card; `save`: hold a small
        play when a dearer card in hand becomes affordable next turn."""
        b = chess.Board(fen)
        me, col = b.turn, "w" if b.turn else "b"
        cost = lambda c: int((costs or {}).get(c, CARDS[c]["cost"]))
        usable = [c for c in dict.fromkeys(hand) if c in CARDS and cost(c) <= energy
                  and c not in ("foresight", "spyglass", "timewarp")]
        if not usable or b.is_game_over():
            return {"card": None}
        options: List[Tuple[float, str, dict, int, List[str]]] = []
        left = lambda: budget - (time.time() - t0)

        def worth(gain: float, c: str, sel: dict, plan: Tuple[chess.Move, ...] = ()):
            if gain > 0:
                options.append((gain / (1 + 0.35 * cost(c)), c, sel, int(gain), [m.uci() for m in plan]))

        with self.lock:
            t0 = time.time()                                             # (its time begins when it has the engine: another tab may be using it)
            lines = self._lines(b, me)
            if not lines:
                return {"card": None}
            e0, m0 = lines[0]
            after = b.copy(stack=False)
            after.push(m0)
            if after.is_game_over():
                return {"card": None}
            eA = self.ev(after, me, 0.08)[0]                             # (what it has without a card)
            if "hourglass" in usable and low_time:
                worth(120, "hourglass", {})
            if "haste" in usable:
                for v, m1, m2 in self._pairs(b, me, min(left() - 0.1, max(0.5, budget * 0.5))):
                    worth(v - eA, "haste", {}, (m1, m2))
            if any(c in usable for c in RULE_CARDS):
                for v, c, sel, m in self._bound(b, me, [m for _, m in lines], usable, min(left() - 0.05, max(0.4, budget * 0.4))):
                    worth(v - eA, c, sel, (m,))
            board = [c for c in usable if c in BOARD_CARDS]
            for k, c in enumerate(board):
                share = left() / (len(board) - k)
                if share < 0.05:
                    break
                tries = []
                for sel in self._sample(b, c, me):
                    res = apply(fen, c, col, sel)
                    if res.get("fen"):
                        tries.append((sel, chess.Board(res["fen"])))
                for v, sel, _ in self._best(tries, me, share):
                    worth(v - e0, c, sel)
        if not options:
            return {"card": None}
        options.sort(key=lambda o: -o[0])
        # use it or lose it: at full Tempo (the next +1 is wasted) or a full hand (the next draw is wasted) a smaller gain will do
        if energy >= 6 or len(hand) >= 5:
            thr = int(thr * 0.6)
        # two moves, or a piece anywhere: there will be a moment when that wins something, so it isn't spent on a trifle
        need = lambda c: thr * ({"haste": 4.5, "blink": 2.4}.get(c, 1) if cost(c) > 1 else 1)
        good = [o for o in options if o[3] >= need(o[1])]
        if save and good and good[0][3] < 90:
            # a small gain now, and a dearer card in hand that the next turn's Tempo pays for: keep the Tempo
            dear = [c for c in dict.fromkeys(hand) if c in CARDS and energy < cost(c) <= min(6, energy + 1)
                    and CARDS[c]["rarity"] != "common"]
            if dear:
                return {"card": None, "saving": dear[0]}
        if not good:
            return {"card": None}
        pick = good[0]
        if skill < 1.0 and random.random() > skill:        # a weaker bot: sometimes a lesser card, sometimes none
            pick = random.choice(good) if random.random() < 0.6 else None
        if not pick:
            return {"card": None}
        return {"card": pick[1], "sel": pick[2], "gain": pick[3], "plan": pick[4]}

    def _lines(self, b: chess.Board, me: bool, n: int = 4) -> List[Tuple[int, chess.Move]]:
        """This side's best few moves, [(centipawns for `me`, move)]."""
        e = self._eng(b)
        if e is None:
            raise RuntimeError("no Stockfish")
        info = e.analyse(b, chess.engine.Limit(time=0.12, nodes=40000), multipv=n)
        info = info if isinstance(info, list) else [info]
        out = [(max(-MATE, min(MATE, i["score"].pov(me).score(mate_score=MATE))), i["pv"][0]) for i in info if i.get("pv") and "score" in i]
        return sorted(out, key=lambda x: -x[0])

    def _best(self, tries: List[Tuple[object, chess.Board]], me: bool, secs: float, keep: int = 3) -> List[Tuple[int, object, Optional[chess.Move]]]:
        """The best of these choices [(what, the board it leaves)] as (centipawns for `me`, what, the best move there), best first: a glance
        at every one of them, then a longer look at the few that promise most. (Trying a handful at random found a good square only by luck.)"""
        t0, seen = time.time(), []
        for what, n in tries:
            if time.time() - t0 > secs * 0.6 and seen:
                break
            seen.append((*self.ev(n, me, 0.03, nodes=GLANCE), what, n))
        seen.sort(key=lambda x: -x[0])
        out = []
        for v, m, what, n in seen[:keep]:
            if time.time() - t0 < secs:
                v, m2 = self.ev(n, me, 0.06)
                m = m2 or m
            elif out:
                break
            out.append((v, what, m))
        return sorted(out, key=lambda x: -x[0])

    def _pairs(self, b: chess.Board, me: bool, secs: float) -> List[Tuple[int, chess.Move, chess.Move]]:
        """Haste: the best pairs of moves in a row, as (centipawns for `me`, the first, the second). Every first move is tried, not only
        the best single one: the move that prepares a capture is nothing much by itself. (A first move that gives check ends the turn.)"""
        tries = []
        for m in b.legal_moves:
            n = b.copy(stack=False)
            n.push(m)
            f = None if n.is_check() else flip_turn(n.fen())
            if f:
                tries.append((m, chess.Board(f)))
        tries.sort(key=lambda t: not b.is_capture(t[0]))                 # (if the time runs out, the captures have been seen)
        return [(v, m1, m2) for v, m1, m2 in self._best(tries, me, secs, keep=4) if m2]

    def _bound(self, b: chess.Board, me: bool, best: List[chess.Move], usable: List[str], secs: float) -> List[Tuple[int, str, dict, chess.Move]]:
        """The cards that bind the other side's next move, each with the move it is played for: (centipawns for `me`, card, its square, move).
        Besides the engine's best moves every capture is tried: a piece that is only defended once is free when its defender is frozen, when
        the piece that takes it is shielded, or when nobody may take back."""
        t0, name = time.time(), chess.square_name
        worth = lambda s: VALUE.get(b.piece_type_at(s) or 0, 0)
        takes = sorted((m for m in b.legal_moves if b.is_capture(m) and m not in best), key=lambda m: worth(m.from_square) - 10 * worth(m.to_square))
        frost = set(targets(b.fen(), "frost", "w" if me else "b")["squares"]) if {"frost", "blizzard"} & set(usable) else set()
        king = b.king(me)
        guard = {s for s in chess.SquareSet(chess.BB_KING_ATTACKS[king]) if b.color_at(s) == me} if king is not None else set()
        found: List[Tuple[int, str, dict, chess.Move, chess.Board, list]] = []
        for m in best + takes[:8]:
            if time.time() - t0 > secs * 0.65 and found:
                break
            n = b.copy(stack=False)
            n.push(m)
            theirs = list(n.legal_moves)
            if not theirs:
                continue
            r = self.ev(n, me, 0.03, nodes=GLANCE)[1]                    # what they answer when nothing stops them
            if r is None:
                continue
            ideas: List[Tuple[str, dict, list]] = []
            there = r.from_square
            if "frost" in usable and name(there) in frost:
                ideas.append(("frost", {"sq": name(there)}, [x for x in theirs if x.from_square != there]))
            if n.is_capture(r):
                t = r.to_square
                pre = m.from_square if t == m.to_square else t           # (the shield goes where its piece goes)
                if "aegis" in usable and b.color_at(pre) == me and b.piece_type_at(pre) != chess.KING:
                    ideas.append(("aegis", {"sq": name(pre)}, [x for x in theirs if not (x.to_square == t and n.is_capture(x))]))
                if "ceasefire" in usable:
                    ideas.append(("ceasefire", {}, [x for x in theirs if not n.is_capture(x)]))
                held = {m.to_square if s == m.from_square else s for s in guard}
                if "phalanx" in usable and t in held:
                    ideas.append(("phalanx", {}, [x for x in theirs if not (x.to_square in held and n.is_capture(x))]))
            if "blizzard" in usable and name(there) in frost:
                spots = {s: self._area(n, b, s, me) for s in chess.SquareSet(chess.BB_KING_ATTACKS[there] | chess.BB_SQUARES[there])}
                for s in sorted(spots, key=lambda s: (-sum(worth(q) for q in spots[s]), s))[:2]:
                    ideas.append(("blizzard", {"sq": name(s)}, [x for x in theirs if x.from_square not in spots[s]]))
            for c, sel, roots in ideas:
                if roots:                                                # (a rule never leaves a side without a move)
                    found.append((self.ev(n, me, 0.03, roots, GLANCE)[0], c, sel, m, n, roots))
        out = []
        for c in RULE_CARDS:
            for v, _, sel, m, n, roots in sorted((f for f in found if f[1] == c), key=lambda f: -f[0])[:2]:
                if time.time() - t0 < secs:
                    v = self.ev(n, me, 0.06, roots)[0]
                out.append((v, c, sel, m))
        return out

    @staticmethod
    def _area(after: chess.Board, before: chess.Board, centre: int, me: bool) -> set:
        """Blizzard: the enemy pieces (not the king) in the 3x3 square around `centre` that stood there before the
        bot's move as well (the page freezes the squares as they are now)."""
        f0, r0 = chess.square_file(centre), chess.square_rank(centre)
        out = set()
        for df in (-1, 0, 1):
            for dr in (-1, 0, 1):
                f, r = f0 + df, r0 + dr
                if 0 <= f < 8 and 0 <= r < 8:
                    s = chess.square(f, r)
                    p = after.piece_at(s)
                    if p and p.color != me and p.piece_type != chess.KING and before.piece_at(s) == p:
                        out.add(s)
        return out

    def _sample(self, b: chess.Board, card: str, me: bool) -> List[dict]:
        """Every way to play this board card now (at most 60, in no order)."""
        fen, col = b.fen(), "w" if me else "b"
        out: List[dict] = []
        if card == "rally":
            out = [{}]
        elif card == "swap":
            pairs = {tuple(sorted((a, c))) for a in targets(fen, "swap", col)["squares"] for c in targets(fen, "swap", col, a)["squares"]}
            out = [{"a": a, "b": c} for a, c in sorted(pairs)]
        elif card == "blink":
            out = [{"from": s, "to": d} for s in targets(fen, "blink", col)["squares"] for d in targets(fen, "blink", col, s)["squares"]]
        elif card in ("reinforce", "knighting", "sabotage", "banish", "ascend"):
            out = [{"sq": s} for s in targets(fen, card, col)["squares"]]
        random.shuffle(out)
        return out[:60]
