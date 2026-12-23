"""Spell Chess between two people on the Play page: chess with a hand of cards, refereed here.

The server holds both hands, the Tempo and the traps, checks every card and every move, and tells each player only what
that player may know: your own hand and mines, but for the other side just how many cards and set traps there are.

Your turn: at most one card, then your move. A card costs Tempo. You gain 1 at the start of each of your turns (up to 6),
1 for a capture, 1 for a check, and 1 for a card on three turns in a row; every third turn you draw a card.

What a card does to the board comes from engine/cards.py, the same rules as the card duel against a bot. Rules that bind the
other side last for their next turn, and never leave them without a move. Checkmate ends the game at once: no card saves
a mated king. Time warp, which takes moves back, is left out here. The names and pictures: static/cardset.js.

A mine goes off under any enemy piece that lands on it, whether a move or a card brought it there (Blink, Reinforcements,
Rally, Ascend, the rook in castling). A shielded piece survives it, a king kicks it away (cards.spring).

Minefield (MineGame) is the same game with mines without end: both sides start with a Mine and get another every two
turns, every card is free (there is no Tempo), and there is no limit to the mines on the board.

SpellGame has the parts of variants_rt.Game that a room uses (engine/online.py). The position can change between two moves (a
board card, a second move, a mine): `jumps` keeps the position to go on from after that many moves.
"""
from __future__ import annotations

import random
from typing import Dict, List, Optional

import chess

from engine import cards as CR

# the cards of this game: (cost, rarity, what has to be chosen)
CARDS: Dict[str, tuple] = {
    "frost": (2, "common", "enemy"), "aegis": (2, "common", "own"), "foresight": (1, "common", None), "spyglass": (1, "common", None),
    "hourglass": (1, "common", None), "mine": (2, "common", "empty"), "channel": (0, "common", None), "siphon": (1, "common", None), "scry": (1, "common", None),
    "swap": (2, "rare", "two"), "haste": (3, "rare", None), "ceasefire": (3, "rare", None), "blink": (3, "rare", "two"), "reinforce": (3, "rare", "square"),
    "counter": (2, "rare", None), "mirror": (3, "rare", None), "recall": (2, "rare", None), "phalanx": (3, "rare", None), "silence": (2, "rare", None), "rally": (3, "rare", None),
    "knighting": (4, "legendary", "own"), "sabotage": (5, "legendary", "enemy"), "blizzard": (4, "legendary", "area"), "ascend": (5, "legendary", "own"), "banish": (6, "legendary", "enemy"),
}
NAMES = {"counter": "Counterspell", "mine": "Mine", "mirror": "Mirror", "channel": "Channel", "siphon": "Siphon", "scry": "Scry", "recall": "Recall", "silence": "Silence",
         **{k: v["name"] for k, v in CR.CARDS.items()}}
TRAPS = ("counter", "mine")
WEIGHT = {"common": 55, "rare": 35, "legendary": 10}
MAX_TEMPO, START_TEMPO, MAX_HAND, START_HAND, DRAW_EVERY, MAX_MINES, HOURGLASS = 6, 2, 5, 3, 3, 2, 30
other = lambda c: "b" if c == "w" else "w"
_name = chess.square_name


def around(sq: int) -> List[int]:
    f, r = chess.square_file(sq), chess.square_rank(sq)
    return [chess.square(x, y) for x in range(f - 1, f + 2) for y in range(r - 1, r + 2) if 0 <= x < 8 and 0 <= y < 8]


class Side:
    def __init__(self):
        self.hand: List[str] = []
        self.tempo = START_TEMPO
        self.turns = 0
        self.played = False            # a card this turn
        self.chain = 0                 # turns in a row with a card
        self.counter = False           # a Counterspell is set
        self.last: Optional[str] = None                # the last card that took effect (for the other side's Mirror)
        self.scry = False              # sees the other hand until its own next turn


class SpellGame:
    vid, kind = "spell", "spell"
    FREE = False                       # cards cost Tempo
    HOLD, START = MAX_HAND, START_HAND # cards in the hand: at most, and to begin with
    MOST_MINES = MAX_MINES             # of one side, on the board
    MINE_EVERY = 0                     # a Mine every so many turns, besides the cards that are drawn
    NOT_DRAWN: tuple = ()

    def __init__(self, timed: bool, rng: Optional[random.Random] = None):
        self.timed, self.rng = timed, rng or random.SystemRandom()
        self.b = chess.Board()
        self.start_fen = self.b.fen()
        self.moves: List[str] = []
        self.sans: List[str] = []
        self.by = ""                                   # who made each move ("w", "b"): Haste makes two in a row
        self.jumps: Dict[int, str] = {}
        self.over = None
        self.lifted = False
        self.taken = {"w": {}, "b": {}}
        self.sides = {"w": Side(), "b": Side()}
        self.rules: List[dict] = []                    # {kind, sq, side (whom it binds), owner}
        self.mines: List[dict] = []                    # {sq, owner}
        self.haste: Optional[str] = None
        self.events: List[dict] = []
        self.n = 0
        self.seen = {self._key(): 1}
        for s in self.sides.values():
            while len(s.hand) < self.START:
                c = self._draw(s)
                # to begin with: three different cards, none of the legendary ones, and at least one that can soon be paid
                if c in s.hand or CARDS[c][1] == "legendary" or (not self.FREE and len(s.hand) == self.START - 1 and all(CARDS[x][0] > 2 for x in [*s.hand, c])):
                    continue
                s.hand.append(c)
            if self.MINE_EVERY:
                s.hand.insert(0, "mine")
        self._begin("w", True)

    # ------------------------------------------------ the parts every game has
    def turn(self) -> str:
        return "w" if self.b.turn else "b"

    def _key(self):
        return self.b._transposition_key()

    def legal(self) -> List[str]:
        return [] if self.over else [m.uci() for m in self._allowed()]

    def _allowed(self) -> List[chess.Move]:
        every = list(self.b.legal_moves)
        if not any(r["side"] == self.turn() and r["kind"] != "silence" for r in self.rules):
            return every
        return [m for m in every if not self._forbidden(m)] or every                 # (a card never leaves a side without a move)

    def _victim(self, m: chess.Move) -> Optional[int]:
        """The square of the piece this move takes."""
        if self.b.is_en_passant(m):
            return m.to_square + (-8 if self.b.turn else 8)
        return m.to_square if self.b.is_capture(m) else None

    def _forbidden(self, m: chess.Move) -> Optional[str]:
        me, takes = self.turn(), self._victim(m)
        for r in self.rules:
            if r["side"] != me:
                continue
            if r["kind"] == "frost" and r["sq"] == m.from_square:
                return f"The piece on {_name(r['sq'])} is frozen this turn."
            if r["kind"] == "aegis" and r["sq"] == takes:
                return f"The piece on {_name(r['sq'])} is shielded this turn."
            if r["kind"] == "ceasefire" and takes is not None:
                return "Ceasefire: no captures this turn."
        return None

    def push(self, u: str):
        if self.over:
            raise ValueError("the game is over")
        try:
            m = chess.Move.from_uci(u)
        except ValueError:
            raise ValueError("not a move")
        legal = list(self.b.legal_moves)
        if m not in legal:
            m = chess.Move(m.from_square, m.to_square, chess.QUEEN)
            if m not in legal:
                raise ValueError("illegal move")
        if m not in self._allowed():
            raise ValueError(self._forbidden(m) or "illegal move")
        b, me = self.b, self.turn()
        P, foe = self.sides[me], other(me)
        at = self._victim(m)
        if at is not None:
            v = b.piece_at(at).symbol().upper()
            self.taken[me][v] = self.taken[me].get(v, 0) + 1
        san, castled = b.san(m), b.is_castling(m)
        for r in self.rules:                                            # a shield goes where its piece goes
            if r["kind"] == "aegis" and r["owner"] == me:
                if r["sq"] == m.from_square:
                    r["sq"] = m.to_square
                elif castled and r["sq"] == chess.square(7 if chess.square_file(m.to_square) == 6 else 0, chess.square_rank(m.to_square)):
                    r["sq"] = chess.square(5 if chess.square_file(m.to_square) == 6 else 3, chess.square_rank(m.to_square))
        b.push(m)
        self.moves.append(m.uci())
        self.by += me
        boom = self._mines(me)
        b = self.b                                                       # (a mine makes a new position)
        if boom:
            san = san.rstrip("+#") + ("#" if b.is_checkmate() else "+" if b.is_check() else "")
            self.haste = None if self.haste == me else self.haste
        self.sans.append(san)
        self._gain(me, (at is not None) + b.is_check())                  # Surge
        if self._judge():
            return
        if self.haste == me:
            self.haste = None
            f = CR.flip_turn(b.fen())
            if f:
                self._jump(f)
                return                                                  # (the same turn goes on)
            self._say(me, "haste", "ends early: the first move gave check" if b.is_check() else "ends early: there is no second move")
        self.rules = [r for r in self.rules if r["side"] != me]          # what bound this turn is over
        if not P.played:
            P.chain = 0
        self._begin(foe)

    def _done(self) -> bool:
        """Is the game over as the board stands? (Without counting it as a position that has come up once more.)"""
        o = self.b.outcome(claim_draw=False)
        if o is not None:
            why = {chess.Termination.CHECKMATE: "checkmate", chess.Termination.STALEMATE: "stalemate", chess.Termination.INSUFFICIENT_MATERIAL: "not enough material"}
            self.over = {"winner": None if o.winner is None else "w" if o.winner else "b", "why": why.get(o.termination, "drawn")}
        return self.over is not None

    def _judge(self) -> bool:
        if self._done():
            return True
        k = self._key()
        self.seen[k] = self.seen.get(k, 0) + 1
        if self.seen[k] >= 3 or self.b.halfmove_clock >= 100:
            self.over = {"winner": None, "why": "threefold repetition" if self.seen[k] >= 3 else "fifty moves"}
        return self.over is not None

    def back(self, n: int):
        raise ValueError("There are no take-backs with spell cards.")

    # ------------------------------------------------ turns, Tempo, the hand
    def _begin(self, c: str, first: bool = False):
        P = self.sides[c]
        P.turns += 1
        P.played = P.scry = False
        if first:
            return
        self._gain(c, 1)
        if P.turns % DRAW_EVERY == 0 and self._room(P):
            P.hand.append(self._draw(P))
        if self.MINE_EVERY and P.turns > 1 and P.turns % self.MINE_EVERY == 1:          # (after two moves, four, six ...: the first one was there to begin with)
            P.hand.insert(0, "mine")

    def _room(self, P: Side) -> int:
        """How many more cards fit in the hand. Mines that are given take no place."""
        return max(0, self.HOLD - sum(1 for c in P.hand if not (self.MINE_EVERY and c == "mine")))

    def cost(self, card: str) -> int:
        return 0 if self.FREE else CARDS[card][0]

    def _gain(self, c: str, n: int):
        P = self.sides[c]
        P.tempo = min(MAX_TEMPO, P.tempo + n)

    def _draw(self, P: Side) -> str:
        pool = [c for c in CARDS if c not in self.NOT_DRAWN and (c != "hourglass" or self.timed) and P.hand.count(c) < 2]
        return self.rng.choices(pool, [WEIGHT[CARDS[c][1]] for c in pool])[0]

    def _say(self, c: str, card: str, what: str, sqs=(), **more):
        """What happened, for both players. `secret`: the other side only hears that a trap was set."""
        self.n += 1
        self.events.append({"n": self.n, "c": c, "id": card, "what": what, "sqs": [_name(s) for s in sqs], "ply": len(self.moves), **more})
        self.events = self.events[-120:]

    def _jump(self, fen: str):
        self.b = chess.Board(fen)
        self.jumps[len(self.moves)] = fen

    def _mines(self, me: str) -> bool:
        """This side's pieces have just moved, by a move or by a card: the other side's mines under them go off. (A mine is set on
        an empty square and none lasts under an enemy piece, so one that lies under a piece now has just been stepped on.) True
        if a piece was destroyed. The page shows it standing there first: `was`."""
        gone, mine = False, me == "w"
        under = [x for x in self.mines if x["owner"] != me and self.b.color_at(x["sq"]) == mine]
        for x in sorted(under, key=lambda x: self.b.piece_type_at(x["sq"]) != chess.KING):       # (castling: the king is there first)
            sq, was = x["sq"], self.b.fen()
            self.mines.remove(x)
            shielded = any(r["kind"] == "aegis" and r["owner"] == me and r["sq"] == sq for r in self.rules)
            left, what = CR.spring(self.b, sq, shielded)
            if left is None:
                more = {"held": True} if shielded else {}
            else:
                gone, more = True, {"boom": True, "was": was}
                self._jump(left.fen())
                self._tidy()
            self._say(x["owner"], "mine", f"on {_name(sq)} {what}", [sq], sprung=True, **more)
        return gone

    def _tidy(self):
        """A piece has left its square without a move: nothing is frozen or shielded there any more."""
        self.rules = [r for r in self.rules if r["sq"] is None or self.b.piece_at(r["sq"])]

    # ------------------------------------------------ cards
    def _as(self, me: str, card: str) -> str:
        """What a card is cast as: Mirror is the other side's last card."""
        return self.sides[other(me)].last or "mirror" if card == "mirror" else card

    def why_not(self, me: str, card: str) -> Optional[str]:
        """Why this card can't be played now, or None. (Whether a target exists is only looked up when it is picked.)"""
        P, Q = self.sides[me], self.sides[other(me)]
        if self.over or self.lifted:
            return "The game is over."
        if self.turn() != me:
            return "Cards are played on your own turn, before your move."
        if any(r["kind"] == "silence" and r["side"] == me for r in self.rules):
            return "You are silenced this turn."
        if P.played:
            return "One card a turn."
        if P.tempo < self.cost(card):
            return f"This needs {self.cost(card)} Tempo. You have {P.tempo}."
        if card == "mirror" and not Q.last:
            return "They haven't played a card you could copy."
        as_ = self._as(me, card)
        if as_ == "siphon" and Q.tempo < 1:
            return "They have no Tempo to take."
        if as_ == "spyglass" and self.b.is_check():
            return "You are in check: that is the threat."
        if as_ == "counter" and P.counter:
            return "A Counterspell is already set."
        if as_ == "mine" and sum(1 for x in self.mines if x["owner"] == me) >= self.MOST_MINES:
            return f"You already have {self.MOST_MINES} mines."
        if as_ == "phalanx" and not self._guards(me):
            return "None of your pieces stands next to your king."
        return None

    def _holds(self, me: str, i, card) -> str:
        """The card at this place in the hand (the page also says which one it means, in case the hand has changed)."""
        hand = self.sides[me].hand
        if not isinstance(i, int) or isinstance(i, bool) or not 0 <= i < len(hand) or hand[i] != card:
            raise ValueError("That card isn't in your hand.")
        why = self.why_not(me, card)
        if why:
            raise ValueError(why)
        return self._as(me, card)

    def _area(self, me: str, sq: int) -> List[int]:
        col = me == "w"
        return [s for s in around(sq) if self.b.piece_at(s) and self.b.color_at(s) != col and self.b.piece_type_at(s) != chess.KING]

    def _guards(self, me: str) -> List[int]:
        col = me == "w"
        k = self.b.king(col)
        return [s for s in around(k) if s != k and self.b.color_at(s) == col]

    def aim(self, me: str, i, card, first=None) -> dict:
        """The squares this card can be played on: {as, need, step, squares}."""
        as_ = self._holds(me, i, card)
        need = CARDS[as_][2]
        out = {"i": i, "id": card, "as": as_, "need": need, "step": 1, "squares": []}
        if need is None:
            return out
        if need == "empty":
            mined = {x["sq"] for x in self.mines if x["owner"] == me}
            out["squares"] = [_name(s) for s in chess.SQUARES if not self.b.piece_at(s) and s not in mined]
        elif need == "area":
            out["squares"] = [_name(s) for s in chess.SQUARES if self._area(me, s)]
        else:
            if first is not None and (not isinstance(first, str) or first not in chess.SQUARE_NAMES):
                raise ValueError("Choose a square on the board.")
            t = CR.targets(self.b.fen(), as_, me, first if need == "two" else None)
            out["squares"], out["step"] = t["squares"], t["step"]
        if not out["squares"]:
            raise ValueError(f"{NAMES[as_]}: there is nothing it can be played on now.")
        return out

    def cast(self, me: str, i, card, sel) -> dict:
        """Play a card. Returns what the room itself has to do ({"seconds": 30} for the clock)."""
        as_ = self._holds(me, i, card)
        sel = {k: v for k, v in sel.items() if isinstance(v, str) and v in chess.SQUARE_NAMES} if isinstance(sel, dict) else {}
        need, P, Q, foe = CARDS[as_][2], self.sides[me], self.sides[other(me)], other(me)
        keys = {None: (), "two": ("a", "b") if as_ == "swap" else ("from", "to")}.get(need, ("sq",))
        if any(k not in sel for k in keys):
            raise ValueError("Choose the squares first.")
        sq = chess.parse_square(sel["sq"]) if "sq" in keys else None
        # everything is checked before the card is spent
        fen = note = None
        sqs = [chess.parse_square(sel[k]) for k in keys]
        if as_ in CR.BOARD_CARDS:
            r = CR.apply(self.b.fen(), as_, me, sel)
            if r.get("error"):
                raise ValueError(f"{NAMES[as_]}: {r['error']}.")
            fen, note = r["fen"], r["note"].split(": ", 1)[1]
            sqs = [chess.parse_square(s) for s in r.get("squares", ())] or sqs
            if not any(chess.Board(fen).legal_moves):
                raise ValueError(f"{NAMES[as_]}: that would leave you without a move.")
        elif need == "empty" and (self.b.piece_at(sq) or any(x["sq"] == sq and x["owner"] == me for x in self.mines)):
            raise ValueError("Mine: choose an empty square.")
        elif need == "area" and not self._area(me, sq):
            raise ValueError(f"{NAMES[as_]}: there is no piece it could freeze.")
        elif need in ("enemy", "own") and sel["sq"] not in CR.targets(self.b.fen(), as_, me)["squares"]:
            raise ValueError(f"{NAMES[as_]}: it can't be played on {sel['sq']}.")
        P.hand.pop(i)
        P.tempo -= self.cost(card)
        P.played = True
        P.chain += 1
        chained = P.chain >= 3 and not self.FREE
        if chained:
            P.chain = 0
            self._gain(me, 1)
        more = {"as": as_} if as_ != card else {}
        if chained:
            more["chain"] = True
        if Q.counter:
            Q.counter = False
            self._say(me, card, "is cancelled by a Counterspell", fizzled=True, **more)
            return {}
        if as_ not in TRAPS:
            P.last = as_
        out: dict = {}
        piece = lambda s: f"the {chess.piece_name(self.b.piece_type_at(s))} on {_name(s)}"
        bind = lambda kind, s=None: self.rules.append({"kind": kind, "sq": s, "side": foe, "owner": me})
        if fen:
            self._jump(fen)
            self._tidy()
            what = note
        elif as_ == "counter":
            P.counter, what = True, "is set, face down"
        elif as_ == "mine":
            self.mines.append({"sq": sq, "owner": me})
            what = f"is hidden on {_name(sq)}"
        elif as_ == "frost":
            bind("frost", sq)
            what = f"freezes {piece(sq)}"
        elif as_ == "aegis":
            bind("aegis", sq)
            what = f"shields {piece(sq)}"
        elif as_ == "blizzard":
            sqs = self._area(me, sq)
            for s in sqs:
                bind("frost", s)
            what = f"freezes {len(sqs)} piece{'' if len(sqs) == 1 else 's'} around {_name(sq)}"
        elif as_ == "phalanx":
            sqs = self._guards(me)
            for s in sqs:
                bind("aegis", s)
            what = f"shields {len(sqs)} piece{'' if len(sqs) == 1 else 's'} around the king"
        elif as_ == "ceasefire":
            bind("ceasefire")
            what = f"stops {'White' if foe == 'w' else 'Black'} from capturing next turn"
        elif as_ == "silence":
            bind("silence")
            what = f"stops {'White' if foe == 'w' else 'Black'} from playing a card next turn"
        elif as_ == "haste":
            self.haste, what = me, "gives a second move this turn"
        elif as_ == "hourglass":
            out["seconds"], what = HOURGLASS, f"adds {HOURGLASS} seconds"
        elif as_ == "siphon":
            n = min(2, Q.tempo)
            Q.tempo -= n
            self._gain(me, n)
            what = f"takes {n} Tempo"
        elif as_ == "channel":
            self._gain(me, 2)
            what = "gives 2 Tempo"
        elif as_ == "recall":
            n = min(2, self._room(P))
            for _ in range(n):
                P.hand.append(self._draw(P))
            what = f"draws {n} card{'' if n == 1 else 's'}"
        elif as_ == "scry":
            P.scry, what = True, "looks at the other hand and traps"
        else:                                                           # Foresight and Spyglass: the player's own page does the looking
            what = "looks for the best move" if as_ == "foresight" else "looks for the threat"
        self._say(me, card, what, sqs, **more, **({"secret": True} if as_ in TRAPS else {}))
        if fen and self._mines(me):
            self._done()                                                 # (without that piece there may be no move left)
        return out

    # ------------------------------------------------ what a player sees
    def view(self, pov: str) -> dict:
        b = self.b
        rows = [["" if p is None else ("w" if p.color else "b") + p.symbol().upper() for p in (b.piece_at(chess.square(f, r)) for f in range(8))] for r in range(7, -1, -1)]
        u = self.moves[-1] if self.moves else None
        return {"variant": self.vid, "turn": self.turn(), "moves": self.moves, "sans": self.sans, "result": self.over, "rows": rows, "check": b.is_check(),
                "last": [u[:2], u[2:4]] if u else None, "pockets": None, "duck": None, "fogged": None, "checks": None,
                "by": self.by, "jumps": [[k, f] for k, f in sorted(self.jumps.items())], "spell": self._table(pov)}

    def _table(self, pov: str) -> dict:
        done, player = bool(self.over or self.lifted), pov in ("w", "b")
        laid = lambda c: sum(1 for x in self.mines if x["owner"] == c) + self.sides[c].counter
        out = {"sides": {c: {"tempo": s.tempo, "cards": len(s.hand), "traps": laid(c), "played": s.played, "draw": DRAW_EVERY - s.turns % DRAW_EVERY} for c, s in self.sides.items()},
               "max": MAX_TEMPO, "free": self.FREE, "haste": self.haste, "hand": [], "mines": [], "set": False, "last": None, "sees": None,
               "rules": [{"kind": r["kind"], "sq": _name(r["sq"]) if r["sq"] is not None else None, "side": r["side"]} for r in self.rules],
               "events": [e if not e.get("secret") or e["c"] == pov else {"n": e["n"], "c": e["c"], "id": "trap", "what": "is set, face down", "sqs": [], "ply": e["ply"]} for e in self.events[-60:]]}
        if self.MINE_EVERY:
            for c, s in self.sides.items():                             # turns until the next Mine
                out["sides"][c]["mine"] = 1 + (-s.turns) % self.MINE_EVERY if s.turns else 1 + self.MINE_EVERY
        if player:
            P, foe = self.sides[pov], other(pov)
            out.update(hand=[{"id": c, "cost": self.cost(c), "why": self.why_not(pov, c)} for c in P.hand], set=P.counter, last=self.sides[foe].last,
                       mines=[_name(x["sq"]) for x in self.mines if x["owner"] == pov])
            if P.scry or done:
                out["sees"] = {"hand": list(self.sides[foe].hand), "counter": self.sides[foe].counter, "mines": [_name(x["sq"]) for x in self.mines if x["owner"] == foe]}
        return out


class MineGame(SpellGame):
    """Minefield: a Mine every two turns for the whole game, and no Tempo."""
    vid = "mines"
    FREE = True
    HOLD, START = 4, 2                                                  # (besides the mines)
    MOST_MINES = 64
    MINE_EVERY = 2
    NOT_DRAWN = ("mine", "channel", "siphon")                          # (the last two are about Tempo)


GAMES = {g.vid: g for g in (SpellGame, MineGame)}
