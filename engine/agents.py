"""Double Agent: normal chess in which each side has secretly recruited one enemy knight or bishop.

Before the first move both sides pick their spy: one of the four knights and bishops the other side starts with. Then, instead of moving:

  turn     once per game, your spy changes to your colour where it stands. Only while it stands on your half of the board; once the other
           side has turned theirs, yours may turn anywhere. It may not give check, and your king must be safe afterwards.
  accuse   once per game, not in check, and not after the other side has turned theirs: you name one of your own knights and bishops on
           the other side's half as the traitor. Right: it stays yours for good, and you still move. Wrong: that was your turn.

There is no mate and no stalemate while the side to move can still turn its spy. Both spies are shown when the game is over. Until then a
player is told only their own: nothing in the view, or in the way a move is written, may give the other one away.

How the turns are written: "T@c3" the piece on c3 turns; "A@f6" a wrong accusation of the piece on f6; "e2e4,f6" a move after a right one.
A spy goes by the square its piece started on. AgentGame is the referee, used by engine/online.py like variants_rt.Game; the same rules are
written a second time in static/online/vengine.js (class Agent), on purpose: tests/test_agents.py plays random games through both.
"""
from __future__ import annotations

import random
from typing import Dict, List, Optional

import chess

from engine import variants_rt as VR

HOMES = ("b1", "g1", "c1", "f1", "b8", "g8", "c8", "f8")         # the pieces that can be recruited, by where they start; the last four are Black's
PLAIN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"
other = lambda c: "b" if c == "w" else "w"
offers = lambda c: list(HOMES[4:] if c == "w" else HOMES[:4])      # whom this side can recruit
half = lambda s, c: (s < 32) == (c == "w")                       # is this square on that side's half?


class AgentGame(VR.Game):
    def __init__(self, chosen: Optional[dict] = None):
        """`chosen`: both spies (for tests, and to play a game again)."""
        self.vid, self.d, self.kind = "agent", {}, "agent"
        self.moves, self.sans, self.over = [], [], None
        self.duck, self.lifted = None, False
        self.taken = {"w": {}, "b": {}}
        self.b = chess.Board()
        self.at: Dict[str, Optional[int]] = {h: chess.parse_square(h) for h in HOMES}      # where each of the eight stands now (None: taken)
        self.spy: Dict[str, Optional[str]] = {"w": None, "b": None}                       # whom each side has recruited
        self.turned = {"w": False, "b": False}                    # has this side turned its spy?
        self.named = {"w": False, "b": False}                     # has this side accused?
        self.caught = {"w": False, "b": False}                    # has this side's spy been found out?
        self.found: Optional[int] = None                          # a right accusation in the turn that is going on
        self.waits = {"w", "b"}
        if chosen is not None:
            self.spy, self.waits = {c: chosen[c] for c in "wb"}, set()
        self.seen = {self._key(): 1}

    # ------------------------------------------------ choosing
    def choose(self, c: str, what):
        if not self.waits or self.moves:
            raise ValueError("The game has begun.")
        if not isinstance(what, str) or what not in offers(c):
            raise ValueError("Recruit one of their knights or bishops.")
        self.spy[c] = what
        self.waits.discard(c)

    def unchoose(self, c: str):
        if not self.waits:
            raise ValueError("The game has begun.")
        self.spy[c] = None
        self.waits.add(c)

    # ------------------------------------------------ the spies
    def _key(self):
        return (self.b._transposition_key(), tuple(self.turned.values()), tuple(self.named.values()))

    def _turn_at(self) -> Optional[int]:
        """The square of the spy that the side to move can turn now, or None."""
        return self._why_not()[0]

    def _why_not(self) -> tuple:
        """(the square, "") when the side to move can turn its spy now, otherwise (None, why not)."""
        me, b = self.turn(), self.b
        s = self.at[self.spy[me]] if self.spy[me] else None
        if self.turned[me] or self.caught[me] or s is None:
            return None, "gone"
        if not (half(s, me) or self.turned[other(me)]):
            return None, "half"
        t = b.copy(stack=False)
        t.set_piece_at(s, chess.Piece(b.piece_type_at(s), b.turn))
        if t.is_check():
            return None, "king"
        t.turn = not b.turn
        return (None, "check") if t.is_check() else (s, "")

    def accusable(self) -> List[str]:
        """The squares of the pieces that the side to move can accuse now."""
        me = self.turn()
        if self.over or self.waits or self.named[me] or self.turned[other(me)] or self.b.is_check():
            return []
        return sorted(chess.square_name(self.at[h]) for h in offers(other(me)) if self.at[h] is not None and not half(self.at[h], me))

    def accuse(self, c: str, sq) -> bool:
        """This side names one of its own pieces. True when it is right: then it still moves."""
        if self.over or self.waits:
            raise ValueError("The game is over." if self.over else "Both sides recruit their spy first.")
        if c != self.turn():
            raise ValueError("It isn't your move.")
        if self.named[c]:
            raise ValueError("You have already accused a piece in this game.")
        if self.b.is_check():
            raise ValueError("You can't accuse while your king is in check.")
        if sq not in self.accusable():
            raise ValueError("You can accuse your own knights and bishops on the other side's half.")
        s, foe = chess.parse_square(sq), other(c)
        if self.spy[foe] and self.at[self.spy[foe]] == s:
            self.named[c], self.caught[foe], self.found = True, True, s
            return True
        self.push("A@" + sq)
        return False

    # ------------------------------------------------ the moves
    def legal(self) -> List[str]:
        if self.over or self.waits:
            return []
        s = self._turn_at()
        return [m.uci() for m in self.b.legal_moves] + (["T@" + chess.square_name(s)] if s is not None else [])

    def push(self, u: str):
        if self.over:
            raise ValueError("the game is over")
        if self.waits:
            raise ValueError("Both sides recruit their spy first.")
        me, b = self.turn(), self.b
        if "," in u:                                            # (a game played again: the accusation comes with the move)
            u, sq = u.split(",", 1)
            if self.found is None and not self.accuse(me, sq):
                raise ValueError("illegal move")
        tail = "" if self.found is None else chess.square_name(self.found)
        told = f"caught {self._man(self.found)}, " if tail else ""
        if u.startswith("A@"):
            s = chess.parse_square(u[2:])
            if tail or u[2:] not in self.accusable() or (self.spy[other(me)] and self.at[self.spy[other(me)]] == s):
                raise ValueError("illegal move")
            san = "accuse " + self._man(s)
            self.named[me] = True
            b.push(chess.Move.null())
        elif u.startswith("T@"):
            s = self._turn_at()
            if s is None or u[2:] != chess.square_name(s):
                raise ValueError("Your spy can't turn now.")
            san = told + "turn " + self._man(s)
            self.turned[me] = True
            b.set_piece_at(s, chess.Piece(b.piece_type_at(s), b.turn))
            b.push(chess.Move.null())
            b.clear_stack()
            b.halfmove_clock = 0
        else:
            try:
                mv = chess.Move.from_uci(u)
            except ValueError:
                raise ValueError("not a move")
            if mv not in b.legal_moves:
                mv = chess.Move(mv.from_square, mv.to_square, chess.QUEEN)         # (a promotion sent without its piece)
                if mv not in b.legal_moves:
                    raise ValueError("illegal move")
            san, u = told + b.san(mv).rstrip("#+"), mv.uci()
            got = chess.PAWN if b.is_en_passant(mv) else b.piece_type_at(mv.to_square) if not b.is_castling(mv) else None
            if got:
                k = chess.piece_symbol(got).upper()
                self.taken[me][k] = self.taken[me].get(k, 0) + 1
            for h, s in self.at.items():
                if s == mv.to_square and got:
                    self.at[h] = None
                elif s == mv.from_square:
                    self.at[h] = mv.to_square
            b.push(mv)
        self.found = None
        self.moves.append(u + ("," + tail if tail else ""))
        self._end(me)
        mate = self.over and self.over["why"] == "checkmate"
        self.sans.append(san + ("#" if mate else "+" if b.is_check() else ""))

    def _man(self, s: int) -> str:
        return chess.piece_symbol(self.b.piece_type_at(s)).upper() + chess.square_name(s)

    def _end(self, mover: str):
        b = self.b
        if not any(b.legal_moves) and self._turn_at() is None:
            self.over = {"winner": mover, "why": "checkmate"} if b.is_check() else {"winner": None, "why": "stalemate"}
        elif b.is_insufficient_material():
            self.over = {"winner": None, "why": "not enough material"}
        else:
            self._drawn()

    # ------------------------------------------------ what a player is told
    def fen_for(self, *sides) -> str:
        """The start, with the spies of these sides: a word behind the usual ones ("g8:-"), as static/online/vengine.js reads it."""
        return PLAIN + " " + ":".join((self.spy[c] if c in sides else None) or "-" for c in "wb")

    @property
    def start_fen(self) -> str:
        """The start with both spies: for the finished game, never for a player while it goes on."""
        return self.fen_for("w", "b")

    def shown(self) -> bool:
        return bool(self.over or self.lifted)

    def told(self, pov: str) -> str:
        return self.start_fen if self.shown() else self.fen_for(*[c for c in "wb" if c == pov])

    def view(self, pov: str) -> dict:
        out = super().view(pov)
        s = {"waits": sorted(self.waits), "turned": self.turned, "named": self.named, "caught": self.caught, "found": None if self.found is None else chess.square_name(self.found)}
        if pov in ("w", "b"):
            mine = self.spy[pov]
            at = self.at[mine] if mine else None
            sq, why = self._why_not() if mine and pov == self.turn() and not self.shown() and not self.waits else (None, "")
            s.update(mine=mine, at=None if at is None else chess.square_name(at), offers=offers(pov) if not self.moves else [], why=why,
                     accuse=self.accusable() if pov == self.turn() and not self.shown() else [])
        if self.shown():
            s["both"] = self.spy
        out["spies"] = s
        return out

    def bot_view(self) -> dict:
        """For the browser that plays the bot: the start with the bot's own spy, and what it may do besides moving."""
        return {"start": self.fen_for(self.turn()), "ply": len(self.moves), "accuse": self.accusable(), "found": None if self.found is None else chess.square_name(self.found)}

    # ------------------------------------------------ taking back
    def back(self, n: int):
        fresh = AgentGame(self.spy)
        for u in self.moves[:max(0, len(self.moves) - n)]:
            fresh.push(u)
        self.__dict__.update(fresh.__dict__)

    def copy(self) -> "AgentGame":
        g = super().copy()
        for k in ("at", "spy", "turned", "named", "caught"):
            setattr(g, k, dict(getattr(self, k)))
        g.waits = set(self.waits)
        return g

    def fsf_board(self):
        return None


def anyone(c: str) -> str:
    """A spy at random, for a bot."""
    return random.choice(offers(c))
