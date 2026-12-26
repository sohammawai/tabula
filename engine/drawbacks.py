"""Drawback Chess: chess in which each side has a secret drawback, a rule that only binds that side.

There is no check and no mate: you win by taking the king. You lose with no legal move, and some drawbacks add another way to lose.
A king that castled away from an attack, or through one, can still be taken on the square it left or passed, in the very next move.

Before the game each side is offered three drawbacks of one weight (light, medium or heavy) and picks one. That is also the handicap:
the stronger player takes a heavier weight, the weaker one a lighter one or none. The other side is told the weight, never the
drawback, until the game is over. Nothing here gives it away before that: not the view, not the way a move is written.

DrawbackGame is the referee, used by engine/online.py like variants_rt.Game. The same rules are written a second time in
static/online/vengine.js (class Bent), on purpose: tests/test_drawbacks.py plays random games through both and compares them.
The names and the texts are in static/online/drawbacks.js. The weights were measured by bots (tests/bent.js): see README.
"""
from __future__ import annotations

import random
from typing import Dict, List, Optional

import chess

from engine import variants_rt as VR

P, N, B, R, Q, K = range(1, 7)
WORTH = (0, 1, 3, 3, 5, 9, 10)
WEIGHTS = ("none", "light", "medium", "heavy")
OFFERS = 3
other = lambda c: "b" if c == "w" else "w"
dark = lambda s: (s & 7) + (s >> 3) & 1 == 0                    # (a1 is dark)
far = lambda a, b: max(abs((a & 7) - (b & 7)), abs((a >> 3) - (b >> 3)))


class M:
    """A move, as a drawback sees it: the piece (t), from, to, what it takes (got), and what a pawn becomes (promo). Castling is a move of the king."""
    __slots__ = ("t", "f", "to", "got", "promo", "w")

    def __init__(self, t, f, to, got, promo, w):
        self.t, self.f, self.to, self.got, self.promo, self.w = t, f, to, got, promo, w


class Rule:
    """ok(m, st): may this move be made? first(m, st): when one of the moves is like this, only such moves may be made. step(st, m, own): what
    the drawback remembers after a move of either side. lost(game, side): has this side lost by its drawback?"""
    __slots__ = ("weight", "ok", "first", "step", "lost")

    def __init__(self, weight, ok=None, first=None, step=None, lost=None):
        self.weight, self.ok, self.first, self.step, self.lost = weight, ok, first, step, lost


def _own(f):
    return lambda st, m, own: f(st, m) if own else st


def _beside(g, side):
    k = g.b.king(side)
    return k is not None and bool(chess.BB_KING_ATTACKS[k] & g.b.occupied_co[not side])


RULES: Dict[str, Rule] = {
    # what can't capture, and what can't be captured
    "gentle": Rule("light", lambda m, st: not (m.got and m.t == N)),
    "clergy": Rule("medium", lambda m, st: not (m.got and m.t == B)),
    "regal": Rule("medium", lambda m, st: not (m.got and m.t == Q)),
    "unarmed": Rule("medium", lambda m, st: not (m.got and m.t == R)),
    "harmless": Rule("medium", lambda m, st: not (m.got and m.t == P)),
    "horses": Rule("heavy", lambda m, st: m.got != N),
    "proud": Rule("medium", lambda m, st: m.got != P or m.t == P),
    "respect": Rule("medium", lambda m, st: m.got == K or WORTH[m.got] <= WORTH[m.t]),
    # where, when and how it can capture
    "edge": Rule("heavy", lambda m, st: not m.got or (0 < m.to & 7 < 7 and 0 < m.to >> 3 < 7)),
    "onebite": Rule("medium", lambda m, st: not (m.got and st), step=_own(lambda st, m: 1 if m.got else 0)),
    "norevenge": Rule("heavy", lambda m, st: not (m.got and st == m.to + 1), step=lambda st, m, own: 0 if own or not m.got else m.to + 1),
    "evens": Rule("heavy", lambda m, st: not m.got or st == 1, step=_own(lambda st, m: st ^ 1)),
    "shortsight": Rule("medium", lambda m, st: not m.got or far(m.f, m.to) <= 2),
    "knightsfirst": Rule("medium", lambda m, st: not m.got or m.t == N or not st, step=None),
    "homeguard": Rule("medium", lambda m, st: not m.got or m.got == K or (m.to >> 3 < 4) == m.w),
    # how it can move
    "restless": Rule("heavy", lambda m, st: st != m.f + 1, step=_own(lambda st, m: m.to + 1)),
    "contrary": Rule("heavy", lambda m, st: st != m.t, step=lambda st, m, own: st if own else m.t),
    "homebody": Rule("heavy", lambda m, st: m.t != K),
    "nightqueen": Rule("light", lambda m, st: m.t != Q or dark(m.to)),
    "tiredrooks": Rule("medium", lambda m, st: m.t != R or far(m.f, m.to) <= 2),
    "tiredbishops": Rule("light", lambda m, st: m.t != B or far(m.f, m.to) <= 2),
    "onward": Rule("medium", lambda m, st: m.to >> 3 >= m.f >> 3 if m.w else m.to >> 3 <= m.f >> 3),
    "singlesteps": Rule("light", lambda m, st: m.t != P or abs(m.to - m.f) != 16),
    "humble": Rule("light", lambda m, st: not m.promo or m.promo == N),
    "stiffqueen": Rule("light", lambda m, st: m.t != Q or m.f & 7 == m.to & 7 or m.f >> 3 == m.to >> 3),
    "haunted": Rule("medium", lambda m, st: m.to not in (27, 28, 35, 36)),
    "dfile": Rule("medium", lambda m, st: m.to & 7 != 3),
    "laterise": Rule("light", lambda m, st: m.t != Q or st >= 10, step=_own(lambda st, m: min(10, st + 1))),
    "nosidestep": Rule("medium", lambda m, st: m.t not in (R, Q) or m.f >> 3 != m.to >> 3),
    "patient": Rule("light", lambda m, st: not (st and m.t == P), step=_own(lambda st, m: 1 if m.t == P else 0)),
    "panic": Rule("medium", first=lambda m, st: m.t == K and st == 1, step=None),
    "royalwalk": Rule("heavy", first=lambda m, st: m.t == K and st == 3, step=_own(lambda st, m: (st + 1) % 4)),
    # how it can lose
    "lovestory": Rule("light", lost=lambda g, side: not g.b.queens & g.b.occupied_co[side]),
    "paperking": Rule("heavy", lost=_beside),
    "numbers": Rule("light", lost=lambda g, side: chess.popcount(g.b.occupied_co[side]) <= chess.popcount(g.b.occupied_co[not side]) - 2),
    "lasttower": Rule("light", lost=lambda g, side: not g.b.rooks & g.b.occupied_co[side]),
}


def pool(weight: str) -> List[str]:
    """The drawbacks of one weight, in the order of the table."""
    return [k for k, r in RULES.items() if r.weight == weight]


def weights(w) -> tuple:
    """(the host's, the other side's) weight, checked. Nothing said: medium for both."""
    w = tuple(w) if isinstance(w, (list, tuple)) and w else ("medium", "medium")
    if len(w) != 2 or not all(isinstance(x, str) and x in WEIGHTS for x in w):
        raise ValueError("That handicap doesn't exist.")
    if w == ("none", "none"):
        raise ValueError("At least one side needs a drawback.")
    return w


class DrawbackGame(VR.Game):
    def __init__(self, heavy: Optional[dict] = None, chosen: Optional[dict] = None, start_fen: Optional[str] = None):
        """`heavy`: the weight for each side. `chosen`: the drawbacks themselves (for tests, and to play a game again)."""
        self.vid, self.d, self.kind = "drawback", {}, "drawback"
        self.moves, self.sans, self.over = [], [], None
        self.duck, self.lifted = None, False
        self.taken = {"w": {}, "b": {}}
        self.b = chess.Board(start_fen) if start_fen else chess.Board()
        self.base = self.b.fen()
        self.passed = ()                                        # the squares a king has just castled from and over: it can still be taken there
        self.st = {"w": 0, "b": 0}                              # what each side's drawback remembers
        self.heavy = dict(heavy or {"w": "medium", "b": "medium"})
        self.offers = {c: random.sample(pool(self.heavy[c]), OFFERS) if self.heavy[c] != "none" else [] for c in "wb"}
        self.has: Dict[str, Optional[str]] = {"w": None, "b": None}
        self.waits = {c for c in "wb" if self.offers[c]}
        if chosen is not None:
            self.has, self.waits = {c: chosen.get(c) for c in "wb"}, set()
        self.seen = {self._key(): 1}

    # ------------------------------------------------ choosing
    def choose(self, c: str, what):
        if not self.waits or self.moves:
            raise ValueError("The game has begun.")
        if not isinstance(what, str) or what not in self.offers[c]:
            raise ValueError("Choose one of your three drawbacks.")
        self.has[c] = what
        self.waits.discard(c)

    def unchoose(self, c: str):
        if not self.waits:
            raise ValueError("The game has begun.")
        if self.offers[c]:
            self.has[c] = None
            self.waits.add(c)

    # ------------------------------------------------ the moves
    def _key(self):
        """The position for the threefold repetition: only what both players can see."""
        b = self.b
        return (b.board_fen(), b.turn, b.castling_rights, b.ep_square if b.ep_square is not None and any(b.generate_pseudo_legal_ep()) else None)

    def _kc_moves(self) -> List[chess.Move]:
        """Every move of the pieces, and the pawns that can take a king on the empty square it has just castled from."""
        ms = super()._kc_moves()
        b = self.b
        for s in self.passed:
            if b.piece_at(s) is None:
                for f in chess.scan_reversed(chess.BB_PAWN_ATTACKS[not b.turn][s] & b.pawns & b.occupied_co[b.turn]):
                    ms += [chess.Move(f, s, pt) for pt in (Q, R, B, N)]
        return ms

    def _caught(self, mv: chess.Move) -> bool:
        """Does this move take a king that has just castled, on a square it left or passed?"""
        if mv.to_square not in self.passed:
            return False
        return self.b.piece_type_at(mv.from_square) != P or mv.from_square & 7 != mv.to_square & 7

    def _read(self, mv: chess.Move) -> M:
        b = self.b
        t = b.piece_type_at(mv.from_square)
        got = K if self._caught(mv) else b.piece_type_at(mv.to_square) or (P if b.is_en_passant(mv) else 0)
        return M(t, mv.from_square, mv.to_square, got, mv.promotion or 0, b.turn)

    def _state(self, c: str) -> int:
        """What this side's drawback goes by: what it remembers, or how the board stands."""
        side, k = c == "w", self.has[c]
        if k == "knightsfirst":
            return 1 if self.b.knights & self.b.occupied_co[side] else 0
        if k == "panic":
            q = self.b.king(side)
            return 1 if q is not None and self.b.is_attacked_by(not side, q) else 0
        return self.st[c]

    def _allowed(self) -> List[chess.Move]:
        ms, me = self._kc_moves(), self.turn()
        if not self.has[me]:
            return ms
        rule, st = RULES[self.has[me]], self._state(me)
        if rule.ok:
            ms = [m for m in ms if rule.ok(self._read(m), st)]
        if rule.first:
            ms = [m for m in ms if rule.first(self._read(m), st)] or ms
        return ms

    def legal(self) -> List[str]:
        return [] if self.over or self.waits else [m.uci() for m in self._allowed()]

    def push(self, u: str):
        if self.over:
            raise ValueError("the game is over")
        if self.waits:
            raise ValueError("Both sides choose their drawback first.")
        try:
            mv = chess.Move.from_uci(u)
        except ValueError:
            raise ValueError("not a move")
        legal, b, me = self._allowed(), self.b, self.turn()
        if mv not in legal:
            mv = chess.Move(mv.from_square, mv.to_square, chess.QUEEN)         # (a promotion sent without its piece)
            if mv not in legal:
                raise ValueError("Your drawback doesn't allow that move." if chess.Move.from_uci(u) in self._kc_moves() else "illegal move")
        m, caught, side = self._read(mv), self._caught(mv), b.turn
        san = self._san(mv)
        if caught and "x" not in san:                           # (it takes the king, though the square is empty)
            to = chess.square_name(mv.to_square)
            san = san.replace(to, "x" + to, 1)
        got = b.piece_type_at(mv.to_square) if caught else m.got       # (what is taken off the board: with a king, the rook it castled with)
        for t in {got, m.got} - {0, None}:
            s = chess.piece_symbol(t).upper()
            self.taken[me][s] = self.taken[me].get(s, 0) + 1
        castles = b.is_castling(mv)
        b.push(mv)
        if caught and b.king(not side) is not None:
            b.remove_piece_at(b.king(not side))
        for c in "wb":
            step = self.has[c] and RULES[self.has[c]].step
            if step:
                self.st[c] = step(self.st[c], m, c == me)
        self.passed = (mv.from_square, (mv.from_square + mv.to_square) // 2) if castles else ()
        self.moves.append(mv.uci())
        self.sans.append(san)
        self._end(me, m.got == K, caught)

    def _end(self, mover: str, king: bool, caught: bool):
        b, foe = self.b, other(mover)
        if king:
            self.over = {"winner": mover, "why": "took the castling king" if caught else "took the king"}
            return
        for c in (foe, mover):
            r = self.has[c] and RULES[self.has[c]].lost
            if r and r(self, c == "w"):
                self.over = {"winner": other(c), "why": "broke the drawback"}
                return
        if chess.popcount(b.occupied) == 2:
            self.over = {"winner": None, "why": "only the kings are left"}
        elif not self._allowed():
            self.over = {"winner": mover, "why": "no legal move"}
        else:
            self._drawn()

    # ------------------------------------------------ what a player is told
    def fen_for(self, *sides) -> str:
        """The start, with the drawbacks of these sides: a word behind the usual ones ("gentle:-"), as static/online/vengine.js reads it."""
        return self.base + " " + ":".join((self.has[c] if c in sides else None) or "-" for c in "wb")

    @property
    def start_fen(self) -> str:
        """The start with both drawbacks: for the finished game, never for a player while it goes on."""
        return self.fen_for("w", "b")

    def shown(self) -> bool:
        return bool(self.over or self.lifted)

    def told(self, pov: str) -> str:
        return self.start_fen if self.shown() else self.fen_for(*[c for c in "wb" if c == pov])

    def view(self, pov: str) -> dict:
        out = super().view(pov)
        s = {"waits": sorted(self.waits), "weights": self.heavy, "pools": {c: pool(w) for c, w in self.heavy.items() if w != "none"}}
        if pov in ("w", "b"):
            s.update(mine=self.has[pov], state=self._state(pov) if self.has[pov] else 0, offers=self.offers[pov] if not self.moves or self.shown() else [])
        if self.shown():
            s["both"] = self.has
        out["secret"] = s
        return out

    def bot_view(self) -> dict:
        """For the browser that plays the bot: the start with the bot's own drawback, and what the other side may have."""
        me = self.turn()
        return {"start": self.fen_for(me), "ply": len(self.moves), "pool": pool(self.heavy[other(me)]) if self.heavy[other(me)] != "none" else []}

    # ------------------------------------------------ taking back
    def back(self, n: int):
        keep = {k: self.__dict__[k] for k in ("heavy", "offers")}
        fresh = DrawbackGame(self.heavy, self.has, self.base)
        for u in self.moves[:max(0, len(self.moves) - n)]:
            fresh.push(u)
        self.__dict__.update(fresh.__dict__)
        self.__dict__.update(keep)

    def copy(self) -> "DrawbackGame":
        g = super().copy()
        g.st, g.has, g.offers, g.heavy, g.waits = dict(self.st), dict(self.has), dict(self.offers), dict(self.heavy), set(self.waits)
        return g

    def fsf_board(self):
        return None
