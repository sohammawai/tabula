"""The games with cards on the Play page, refereed here: Spell Chess, Minefield, Spellbook and the five that grew out of it (Draft
Chess, Hidden Hand, Sacrifice Chess, Ritual Chess, Curse Chess: each class below says how it goes).

The server holds both hands, the Tempo and the traps, checks every card and every move, and tells each player only what
that player may know. Of the other side's cards you hear that one was played, never which: you see what it does to the board
and what it forbids you, and the rest you have to work out. Their Tempo and their traps are not shown either, and a shield
only when you run into it (`met`). When the game is over, everything is turned face up.

Your turn: at most one card, then your move. A card costs Tempo. In Spell Chess you gain 1 at the start of each of your turns
(up to 6), 1 for a capture, 1 for a check, and 1 for a card on three turns in a row; every third turn you draw a card.

What a card does to the board comes from engine/cards.py, the same rules as the card duel against a bot. Rules that bind the
other side last for their next turn, and never leave them without a move. Checkmate ends the game at once: no card saves
a mated king. Time warp, which takes moves back, is only in Spellbook. The names and pictures: static/cardset.js.

A mine goes off under any enemy piece that lands on it, whether a move or a card brought it there (Blink, Reinforcements,
Rally, Ascend, the rook in castling). A shielded piece survives it, a king kicks it away (cards.spring).

Minefield (MineGame) is the same game with mines without end: both sides start with a Mine and get another every two
turns, every card is free (there is no Tempo), and there is no limit to the mines on the board.

Spellbook (DeckGame) leaves nothing to luck: each side chooses six different cards from all of them before the game, and has all
six in its hand from the first move. Every move gives Tempo, a capture or a check a little more, and a card that was played
rests for some turns before it can be played again. The browser has the same rules a second time, for its bots and the
analysis (static/online/cardplay.js, tests/duel.js); tests/test_decks.py compares the two.

SpellGame has the parts of variants_rt.Game that a room uses (engine/online.py). The position can change between two moves (a
board card, a second move, a mine): `jumps` keeps the position to go on from after that many moves. `story` keeps every card and
every move with the position after it, for the analysis of a finished game.
"""
from __future__ import annotations

import copy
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
NEED = {**{c: v[2] for c, v in CARDS.items()}, "timewarp": None, "bluff": None}     # what a card is played on
NAMES = {"timewarp": "Time warp", "counter": "Counterspell", "mine": "Mine", "mirror": "Mirror", "channel": "Channel", "siphon": "Siphon", "scry": "Scry", "recall": "Recall", "silence": "Silence",
         **{k: v["name"] for k, v in CR.CARDS.items()}}
TRAPS = ("counter", "mine")
DARK = ("counter", "mine", "aegis", "phalanx", "channel", "recall", "scry", "foresight", "spyglass", "bluff")   # cards the other side sees nothing of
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
        self.guess = START_TEMPO       # the Tempo the other side may reckon with: what was gained in the open, less what the cards seem to have cost
        self.dark = 0                  # cards of this side the other one saw nothing of, since its Counterspell last went off
        self.now = False               # the card of its last turn was one of those
        self.shown: set = set()        # the traps of this side that have gone off
        self.rest: Dict[str, int] = {} # Spellbook: a card that was played, and the turn it is back
        self.order: List[str] = []     # Spellbook: the cards played, for Recall
        self.bluffed = False           # Hidden Hand: a Bluff was played, and it hasn't paid yet
        self.called = False            # Hidden Hand: the other side has called the card of this turn
        self.tells = [0, 0]            # Hidden Hand: how often a card of this side was called and was a Bluff, or was real
        self.altar = True              # Sacrifice Chess: nothing has been offered yet
        self.gift: Optional[dict] = None                # Sacrifice Chess: {card, left, off}: what an offering pays for this turn


class SpellGame:
    vid, kind = "spell", "spell"
    FREE = False                       # cards cost Tempo
    HOLD, START = MAX_HAND, START_HAND # cards in the hand: at most, and to begin with
    MOST_MINES = MAX_MINES             # of one side, on the board
    MINE_EVERY = 0                     # a Mine every so many turns, besides the cards that are drawn
    NOT_DRAWN: tuple = ()
    MAX, BEGIN, TURN = MAX_TEMPO, {"w": START_TEMPO, "b": START_TEMPO}, 1        # Tempo: at most, to begin with, and for every turn
    CHANNEL, SIPHON = 2, 2             # the Tempo these two cards give and take
    SILENCE = 1                        # turns without a card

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
        self.extra = 0                                 # (Sacrifice Chess: moves that Haste still gives after the next one)
        self.events: List[dict] = []
        self.story: List[dict] = []                    # every card and move, with the position after it
        self.before: Dict[str, tuple] = {}             # each side's last turn: how the board stood before its move (Time warp)
        self.fresh = True                              # no move yet this turn
        self.nth, self.drawn = {"w": 0, "b": 0}, {"w": [], "b": []}     # how many cards each side has drawn, and which ones
        self.n = 0
        self.keys = [self._key()]                      # every position that has stood on the board after a move, for repetition
        self.past: Optional[list] = None               # a list: every turn is kept, so that moves can be taken back (against a bot)
        for c, s in self.sides.items():
            s.tempo = s.guess = self.BEGIN[c]
        self._deal()
        self.dealt = {c: list(s.hand) for c, s in self.sides.items()}
        self._begin("w", True)

    def _deal(self):
        for s in self.sides.values():
            while len(s.hand) < self.START:
                c = self._draw(s)
                # to begin with: three different cards, none of the legendary ones, and at least one that can soon be paid
                if c in s.hand or CARDS[c][1] == "legendary" or (not self.FREE and len(s.hand) == self.START - 1 and all(CARDS[x][0] > 2 for x in [*s.hand, c])):
                    continue
                s.hand.append(c)
            if self.MINE_EVERY:
                s.hand.insert(0, "mine")

    def record(self) -> dict:
        """The whole game, for the analysis (static/online/cardgame.js plays it once more): what both sides were dealt, then every card,
        every move and every card that was drawn."""
        return {"kind": self.vid, "timed": self.timed, "hands": self.dealt, "story": self.story}

    # ------------------------------------------------ the parts every game has
    def turn(self) -> str:
        return "w" if self.b.turn else "b"

    def _key(self):
        return self.b._transposition_key()

    def legal(self) -> List[str]:
        """The moves this side can see: a capture that will run into a shield is among them, until it has been tried."""
        return [] if self.over else [m.uci() for m in self._allowed(True)]

    def _allowed(self, blind: bool = False) -> List[chess.Move]:
        every = list(self.b.legal_moves)
        if not any(r["side"] == self.turn() and r["kind"] != "silence" for r in self.rules):
            return every
        if not any(not self._forbidden(m) for m in every):                           # (a card never leaves a side without a move)
            return every
        return [m for m in every if not self._forbidden(m, blind)]

    def _victim(self, m: chess.Move) -> Optional[int]:
        """The square of the piece this move takes."""
        if self.b.is_en_passant(m):
            return m.to_square + (-8 if self.b.turn else 8)
        return m.to_square if self.b.is_capture(m) else None

    def _forbidden(self, m: chess.Move, blind: bool = False) -> Optional[str]:
        me, takes = self.turn(), self._victim(m)
        for r in self.rules:
            if r["side"] != me or (blind and r["kind"] == "aegis" and not r.get("met")):
                continue
            if r["kind"] == "frost" and r["sq"] == m.from_square:
                return f"The piece on {_name(r['sq'])} is frozen this turn."
            if r["kind"] == "aegis" and r["sq"] == takes:
                return f"The piece on {_name(r['sq'])} is shielded this turn."
            if r["kind"] == "ceasefire" and takes is not None:
                return "Ceasefire: no captures this turn."
            if r["kind"] == "altar" and takes is not None:
                return "In the turn of an offering your moves can't take anything."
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
        if self.past == []:
            self._keep()
        if m not in self._allowed():
            for r in self.rules:                                         # run into a shield: from now on it is known
                if r["kind"] == "aegis" and r["side"] == self.turn() and r["sq"] == self._victim(m):
                    r["met"] = True
            raise ValueError(self._forbidden(m) or "illegal move")
        b, me = self.b, self.turn()
        P, foe = self.sides[me], other(me)
        if self.fresh:
            self.before[me], self.fresh = self._snapshot(), False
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
        step = self._tell(me, uci=m.uci())
        boom = self._landed(me, m, at)
        b = self.b                                                       # (a mine or a curse makes a new position)
        if boom:
            san = san.rstrip("+#") + ("#" if b.is_checkmate() else "+" if b.is_check() else "")
            if self.haste == me:
                self.haste, self.extra = None, 0
        self.sans.append(san)
        self._moved(me, at is not None, b.is_check())
        step["fen"] = b.fen()
        if self._judge():
            return
        if self.haste == me:
            self.haste = None
            f = CR.flip_turn(b.fen())
            if f:
                if self.extra:
                    self.haste, self.extra = me, self.extra - 1
                self._jump(f)
                step["fen"] = f
                return                                                  # (the same turn goes on)
            self.extra = 0
            self._say(me, "haste", "ends early: the first move gave check" if b.is_check() else "ends early: there is no second move", own=True)
        # what bound this turn is over (a Silence of two turns has one left)
        self.rules = [{**r, "n": r["n"] - 1} if r["side"] == me else r for r in self.rules if r["side"] != me or r.get("n", 1) > 1]
        if not P.played:
            P.chain = 0
        self._begin(foe)
        self._keep()

    def _snapshot(self) -> tuple:
        """How the board stands before a move, for Time warp."""
        return self.b.fen(), {c: dict(t) for c, t in self.taken.items()}

    def _landed(self, me: str, m: chess.Move, at: Optional[int]) -> bool:
        """What waits where this move has gone (`at`: the square of the piece it took). True if that changed the board."""
        return self._mines(me)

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
        self.keys.append(k)
        often = self.keys.count(k)
        if often >= 3 or self.b.halfmove_clock >= 100:
            self.over = {"winner": None, "why": "threefold repetition" if often >= 3 else "fifty moves"}
        return self.over is not None

    # Taking back is for games against a bot, and for the host of the page (Room.host_back in engine/online.py): between two people it can show
    # what was hidden. The cards a side draws afterwards are the ones it drew before, so that nobody goes back for a better one
    LISTS = ("moves", "sans", "keys", "story")                          # (these only grow: their length is enough)
    STATE = ("jumps", "taken", "sides", "rules", "mines", "haste", "extra", "events", "before", "fresh", "n", "by", "nth")

    def _keep(self):
        """How everything stands at the start of a turn."""
        if self.past is not None:
            self.past.append({"turn": self.turn(), "fen": self.b.fen(), **{k: len(getattr(self, k)) for k in self.LISTS}, **copy.deepcopy({k: getattr(self, k) for k in self.STATE})})

    def can_go_back(self, to: str) -> bool:
        return any(p["turn"] == to and p["story"] < len(self.story) for p in self.past or ())

    def back(self, n: int = 1, to: Optional[str] = None):
        """Back to the start of this side's last turn in which something has been done."""
        to = to or self.turn()
        if self.past is None:
            raise ValueError("There are no take-backs with spell cards against a person.")
        if not self.can_go_back(to):
            raise ValueError("There is nothing to take back.")
        while self.past[-1]["turn"] != to or self.past[-1]["story"] >= len(self.story):
            self.past.pop()
        s = self.past[-1]
        self.b = chess.Board(s["fen"])
        for k in self.LISTS:
            del getattr(self, k)[s[k]:]
        for k, v in copy.deepcopy({k: s[k] for k in self.STATE}).items():
            setattr(self, k, v)
        self.over, self.lifted = None, False

    # ------------------------------------------------ turns, Tempo, the hand
    def _moved(self, me: str, took: bool, check: bool):
        """What a move brings: Surge."""
        self._gain(me, took + check)

    def _begin(self, c: str, first: bool = False):
        P = self.sides[c]
        P.turns += 1
        P.played = P.scry = P.now = False
        self.fresh = True
        if first:
            return
        self._gain(c, self.TURN)
        drew = []
        if P.turns % DRAW_EVERY == 0 and self._room(P):
            drew.append(self._draw(P))
            P.hand.append(drew[0])
        if self.MINE_EVERY and P.turns > 1 and P.turns % self.MINE_EVERY == 1:          # (after two moves, four, six ...: the first one was there to begin with)
            drew.append("mine")
            P.hand.insert(0, "mine")
        if drew:
            self.story.append({"c": c, "drew": drew})

    def _room(self, P: Side) -> int:
        """How many more cards fit in the hand. Mines that are given take no place."""
        return max(0, self.HOLD - sum(1 for c in P.hand if not (self.MINE_EVERY and c == "mine")))

    def cost(self, card: str, me: Optional[str] = None) -> int:
        return 0 if self.FREE else CARDS[card][0]

    def _gain(self, c: str, n: int, open_: bool = True):
        """`open_`: the other side can see this coming in (a move, a capture, a check)."""
        P = self.sides[c]
        P.tempo = min(self.MAX, P.tempo + n)
        if open_:
            P.guess = min(self.MAX, P.guess + n)

    def _draw(self, P: Side) -> str:
        pool = [c for c in CARDS if c not in self.NOT_DRAWN and (c != "hourglass" or self.timed) and P.hand.count(c) < 2]
        c = "w" if P is self.sides["w"] else "b"
        k, drawn = self.nth[c], self.drawn[c]
        self.nth[c] += 1
        if k < len(drawn) and drawn[k] in pool:
            return drawn[k]
        del drawn[k:]
        drawn.append(self.rng.choices(pool, [WEIGHT[CARDS[x][1]] for x in pool])[0])
        return drawn[k]

    def _tell(self, c: str, **more) -> dict:
        """One more step of the story: a card or a move. How the board stands after it (`fen`) is written down when it is over."""
        self.story.append({"c": c, **more})
        return self.story[-1]

    def _say(self, c: str, card: str, what: str, sqs=(), **more):
        """What happened. The other side only hears that a card was played (_heard), and nothing at all of what is marked `own`."""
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
            held = [r for r in self.rules if r["kind"] == "aegis" and r["owner"] == me and r["sq"] == sq]
            shielded = bool(held)
            for r in held:                                              # (both see the shield hold: it is no secret any more)
                r["met"] = True
            left, what = CR.spring(self.b, sq, shielded)
            if left is None:
                more = {"held": True} if shielded else {}
            else:
                gone, more = True, {"boom": True, "was": was}
                self._jump(left.fen())
                self._tidy()
            self.sides[x["owner"]].shown.add("mine")
            self._say(x["owner"], "mine", f"on {_name(sq)} {what}", [sq], sprung=True, **more)
            self._tell(x["owner"], boom=_name(sq))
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
        return self._turn_why(me) or self._card_why(me, card)

    def _turn_why(self, me: str, again: bool = False) -> Optional[str]:
        """What keeps this side from playing any card at all. `again`: that it has played one this turn is no reason."""
        if self.over or self.lifted:
            return "The game is over."
        if self.turn() != me:
            return "Cards are played on your own turn, before your move."
        still = max((r.get("n", 1) for r in self.rules if r["kind"] == "silence" and r["side"] == me), default=0)
        if still:
            return "You are silenced this turn." if still == 1 else "You are silenced this turn and the next."
        return "One card a turn." if self.sides[me].played and not again else None

    def _card_why(self, me: str, card: str) -> Optional[str]:
        """What is wrong with this card at the moment."""
        P, Q = self.sides[me], self.sides[other(me)]
        if card == "mirror" and not Q.last:
            return "They haven't played a card you could copy."
        if P.tempo < self.cost(card, me):
            return f"This needs {self.cost(card, me)} Tempo. You have {P.tempo}."
        as_ = self._as(me, card)
        if as_ == "siphon" and Q.tempo < 1:
            return "They have no Tempo to take."
        if as_ == "timewarp" and me not in self.before:
            return "You haven't made a move that could be taken back."
        if as_ == "spyglass" and self.b.is_check():
            return "You are in check: that is the threat."
        if as_ == "counter" and P.counter:
            return "A Counterspell is already set."
        if as_ == "mine" and sum(1 for x in self.mines if x["owner"] == me) >= self.MOST_MINES:
            return f"You already have {self.MOST_MINES} mines."
        if as_ == "phalanx" and not self._guards(me):
            return "None of your pieces stands next to your king."
        return None

    def _hint_why(self, me: str, i: int, card: str) -> Optional[str]:
        """The same for the hand on the screen, which also says when there is no square for the card."""
        try:
            self.aim(me, i, card)
        except ValueError as e:
            return self.why_not(me, card) or ("There is nothing it can be played on now." if "nothing it can be played on" in str(e) else str(e))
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
        need = NEED[as_]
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
            t = CR.targets(self.b.fen(), self._rule(as_), me, first if need == "two" else None)
            out["squares"], out["step"] = t["squares"], t["step"]
        if not out["squares"]:
            raise ValueError(f"{NAMES[as_]}: there is nothing it can be played on now.")
        return out

    def cast(self, me: str, i, card, sel) -> dict:
        """Play a card. Returns what the room itself has to do ({"seconds": 30} for the clock)."""
        as_ = self._holds(me, i, card)
        sel = {k: v for k, v in sel.items() if isinstance(v, str) and v in chess.SQUARE_NAMES} if isinstance(sel, dict) else {}
        need, P, Q, foe = NEED[as_], self.sides[me], self.sides[other(me)], other(me)
        keys = {None: (), "two": ("a", "b") if as_ == "swap" else ("from", "to")}.get(need, ("sq",))
        if any(k not in sel for k in keys):
            raise ValueError("Choose the squares first.")
        sq = chess.parse_square(sel["sq"]) if "sq" in keys else None
        # everything is checked before the card is spent
        fen = note = None
        sqs = [chess.parse_square(sel[k]) for k in keys]
        k = self._times(me, as_)
        if as_ in CR.BOARD_CARDS:
            r = CR.apply(self.b.fen(), self._rule(as_), me, sel)
            if r.get("error"):
                raise ValueError(f"{NAMES[as_]}: {r['error']}.")
            fen, note = r["fen"], r["note"].split(": ", 1)[1]
            sqs = [chess.parse_square(s) for s in r.get("squares", ())] or sqs
            for _ in range(k - 1):                                       # (Rally, with an offering: several steps)
                r = CR.apply(fen, self._rule(as_), me, sel)
                if not r.get("error"):
                    fen, sqs = r["fen"], [chess.parse_square(s) for s in r["squares"]]
            if not any(chess.Board(fen).legal_moves):
                raise ValueError(f"{NAMES[as_]}: that would leave you without a move.")
        elif need == "empty" and (self.b.piece_at(sq) or any(x["sq"] == sq and x["owner"] == me for x in self.mines)):
            raise ValueError("Mine: choose an empty square.")
        elif need == "area" and not self._area(me, sq):
            raise ValueError(f"{NAMES[as_]}: there is no piece it could freeze.")
        elif need in ("enemy", "own") and sel["sq"] not in CR.targets(self.b.fen(), as_, me)["squares"]:
            raise ValueError(f"{NAMES[as_]}: it can't be played on {sel['sq']}.")
        if self.past == []:
            self._keep()
        paid = self.cost(card, me)
        self._spend(P, i, card)
        P.tempo -= paid
        first, P.played = not P.played, True                             # (with an offering, one card is played several times: Sacrifice Chess)
        P.guess = max(0, P.guess - (paid if as_ in CR.BOARD_CARDS or not first else 3 if self.MAX < 8 else 4))           # (what can be seen on the board gives its price away)
        P.now = as_ in DARK and not Q.counter
        P.dark += P.now
        P.chain += first
        chained = P.chain >= 3 and not self.FREE
        if chained:
            P.chain = 0
            self._gain(me, 1, False)
        more = {"as": as_} if as_ != card else {}
        if chained:
            more["chain"] = True
        if Q.counter:
            Q.counter, Q.dark = False, 0
            Q.shown.add("counter")
            self._say(me, card, "is cancelled by a Counterspell", fizzled=True, **more)
            self._tell(me, card=card, sel=sel, fen=self.b.fen())
            return {}
        if as_ not in TRAPS and as_ != "bluff":
            P.last = as_
        out: dict = {}
        drew: List[str] = []
        piece = lambda s: f"the {chess.piece_name(self.b.piece_type_at(s))} on {_name(s)}"
        bind = lambda kind, s=None, n=1: self.rules.append({"kind": kind, "sq": s, "side": foe, "owner": me, "n": n})
        long = f" for {k} turns" if k > 1 else ""
        if fen:
            self._jump(fen)
            self._tidy()
            self._carried(me, as_, sqs, sel)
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
                bind("aegis", s, k)
            what = f"shields {len(sqs)} piece{'' if len(sqs) == 1 else 's'} around the king{long}"
        elif as_ == "ceasefire":
            bind("ceasefire", None, k)
            what = f"stops {'White' if foe == 'w' else 'Black'} from capturing {long.strip() or 'next turn'}"
        elif as_ == "silence":
            n = self.SILENCE * k
            bind("silence", None, n)
            what = f"stops {'White' if foe == 'w' else 'Black'} from playing a card {'next turn' if n == 1 else f'for {n} turns'}"
        elif as_ == "haste":
            self.haste, self.extra, what = me, k - 1, "gives a second move this turn" if k == 1 else f"gives {k} more moves this turn"
        elif as_ == "hourglass":
            out["seconds"], what = HOURGLASS * k, f"adds {HOURGLASS * k} seconds"
        elif as_ == "bluff":
            P.bluffed, what = True, "does nothing, but they don't know that"
        elif as_ == "siphon":
            n = min(self.SIPHON * k, Q.tempo)
            Q.tempo -= n
            Q.guess = max(0, Q.guess - n)
            self._gain(me, n, False)
            what = f"takes {n} Tempo"
        elif as_ == "channel":
            self._gain(me, self.CHANNEL * k, False)
            what = f"gives {self.CHANNEL * k} Tempo"
        elif as_ == "recall":
            what, drew = self._recall(P, k)
        elif as_ == "scry":
            P.scry, what = True, "looks at the other hand and traps"
        elif as_ == "timewarp":
            back, taken = self.before[me][:2]
            self._jump(back)
            self.taken = {c: dict(t) for c, t in taken.items()}
            self._tidy()
            self._carried(me, as_, sqs, sel)
            what = "takes back the last move and the answer"
        else:                                                           # Foresight and Spyglass: the player's own page does the looking
            what = "looks for the best move" if as_ == "foresight" else "looks for the threat"
        self._say(me, card, what, sqs, **more)
        step = self._tell(me, card=card, sel=sel, **({"drew": drew} if drew else {}))
        if (fen or as_ == "timewarp") and self._mines(me):
            self._done()                                                 # (without that piece there may be no move left)
        step["fen"] = self.b.fen()
        return out

    def _rule(self, card: str) -> str:
        """The name of this card's rule in engine/cards.py."""
        return card

    def _times(self, me: str, as_: str) -> int:
        """How often a card without a target works at once (more than once only with an offering: Sacrifice Chess)."""
        return 1

    def _carried(self, me: str, as_: str, sqs: List[int], sel: dict):
        """A card has moved or removed pieces: what is tied to them follows (Ritual Chess)."""

    def _spend(self, P: Side, i: int, card: str):
        P.hand.pop(i)

    def _recall(self, P: Side, k: int = 1) -> tuple:
        n = min(2 * k, self._room(P))
        for _ in range(n):
            P.hand.append(self._draw(P))
        return f"draws {n} card{'' if n == 1 else 's'}", P.hand[-n:] if n else []

    # ------------------------------------------------ what a player sees
    def view(self, pov: str) -> dict:
        b = self.b
        rows = [["" if p is None else ("w" if p.color else "b") + p.symbol().upper() for p in (b.piece_at(chess.square(f, r)) for f in range(8))] for r in range(7, -1, -1)]
        u = self.moves[-1] if self.moves else None
        return {"variant": self.vid, "turn": self.turn(), "moves": self.moves, "sans": self.sans, "result": self.over, "rows": rows, "check": b.is_check(),
                "last": [u[:2], u[2:4]] if u else None, "pockets": None, "duck": None, "fogged": None, "checks": None,
                "by": self.by, "jumps": [[k, f] for k, f in sorted(self.jumps.items())], "spell": self._table(pov)}

    def _heard(self, e: dict, pov: str) -> Optional[dict]:
        """What this player hears of a card: everything of their own, of the other side's only that there was one. A mine that goes off is
        seen by both, and so is a card that a Counterspell cancels."""
        if e["c"] == pov or e.get("sprung") or e.get("open"):
            return e
        seen = {k: e[k] for k in ("fizzled", "begins") if e.get(k)}                      # (where a ritual begins is seen by both, not which one)
        return None if e.get("own") else {"n": e["n"], "c": e["c"], "id": "card", "what": "", "sqs": e["sqs"] if e.get("begins") else [], "ply": e["ply"], **seen}

    def _table(self, pov: str) -> dict:
        done, player = bool(self.over or self.lifted), pov in ("w", "b")
        laid = lambda c: sum(1 for x in self.mines if x["owner"] == c) + self.sides[c].counter
        seen = lambda c: done or c == pov or (player and self.sides[pov].scry)                        # whose Tempo and traps this player may see
        out = {"sides": {c: {"tempo": s.tempo if seen(c) else None, "cards": len(s.hand), "traps": laid(c) if seen(c) else None, "played": s.played, "draw": DRAW_EVERY - s.turns % DRAW_EVERY} for c, s in self.sides.items()},
               "max": self.MAX, "free": self.FREE, "haste": self.haste if done or self.haste == pov else None, "extra": self.extra if self.haste == pov else 0, "hand": [], "mines": [], "set": False, "last": None, "sees": None,
               # what binds you, and what you have bound yourself; of the other side's shields only those you have run into
               "rules": [{"kind": r["kind"], "sq": _name(r["sq"]) if r["sq"] is not None else None, "side": r["side"], **({"n": r["n"]} if r.get("n", 1) > 1 or r["kind"] == "silence" and self.SILENCE > 1 else {})} for r in self.rules
                         if done or r["owner"] == pov or (r["side"] == pov and (r["kind"] != "aegis" or r.get("met")))],
               "events": [x for e in self.events[-60:] if (x := e if done else self._heard(e, pov))]}
        if self.MINE_EVERY:
            for c, s in self.sides.items():                             # turns until the next Mine
                out["sides"][c]["mine"] = 1 + (-s.turns) % self.MINE_EVERY if s.turns else 1 + self.MINE_EVERY
        if player:
            P, foe = self.sides[pov], other(pov)
            out.update(hand=[{"id": c, "cost": self.cost(c, pov), "why": self._hint_why(pov, i, c)} for i, c in enumerate(P.hand)], set=P.counter,
                       last=self.sides[foe].last if "mirror" in P.hand else None,                    # (a Mirror in the hand shows what it would copy)
                       mines=[_name(x["sq"]) for x in self.mines if x["owner"] == pov])
            if P.scry or done:
                out["sees"] = {"hand": list(self.sides[foe].hand), "counter": self.sides[foe].counter, "mines": [_name(x["sq"]) for x in self.mines if x["owner"] == foe]}
        return out

    def bot_view(self) -> dict:
        """What a bot on the move knows, for its thinking in the player's browser (static/online/cardplay.js, decide)."""
        c = self.turn()
        P, foe = self.sides[c], other(c)
        own = [_name(x["sq"]) for x in self.mines if x["owner"] == c]
        return {"fen": self.b.fen(), "mines": {c: own, foe: []}, "laid": own, "hand": [{"id": x, "cost": self.cost(x, c), "can": self.why_not(c, x) is None} for x in P.hand],
                "tempo": P.tempo, "max": self.MAX, "gain": self.TURN, "free": self.FREE, "played": P.played, "haste": self.haste == c, "extra": self.extra if self.haste == c else 0, "last": self.sides[foe].last if "mirror" in P.hand else None,
                "rules": [{"kind": r["kind"], "sq": _name(r["sq"]) if r["sq"] is not None else None} for r in self.rules if r["side"] == c and r["kind"] != "silence"],
                "back": self.before[c][0] if c in self.before else None, "rival": self.sides[foe].guess, "channel": self.CHANNEL, "siphon": self.SIPHON,
                "dark": {"n": self.sides[foe].dark, "now": self.sides[foe].now, "mine": "mine" in self.sides[foe].shown, "counter": "counter" in self.sides[foe].shown}}


class MineGame(SpellGame):
    """Minefield: a Mine every two turns for the whole game, and no Tempo."""
    vid = "mines"
    FREE = True
    HOLD, START = 4, 2                                                  # (besides the mines)
    MOST_MINES = 64
    MINE_EVERY = 2
    NOT_DRAWN = ("mine", "channel", "siphon")                          # (the last two are about Tempo)


# ================================================================ Spellbook
SIZE, REST = 6, 5                      # cards in a deck, and the turns until one that was played is back
# What a card costs here: measured, not guessed (tests/duel.js says how)
DECK_COST = {
    "channel": 0, "recall": 0, "phalanx": 0, "silence": 1, "hourglass": 1, "spyglass": 1, "scry": 1, "foresight": 2, "aegis": 4, "frost": 4,
    "siphon": 4, "ascend": 3, "ceasefire": 5, "counter": 5, "sabotage": 5, "knighting": 4, "blizzard": 5, "reinforce": 6, "rally": 6, "banish": 7,
    "swap": 8, "mine": 8, "blink": 9, "timewarp": 9, "haste": 10,
    "mirror": 0,                       # (as much as the card it copies)
}


def deck_of(cards, timed: bool = True, pool=DECK_COST) -> List[str]:
    """Six different cards of this pool, or a ValueError that says what is wrong with them."""
    if not isinstance(cards, (list, tuple)) or len(cards) != SIZE or not all(isinstance(c, str) and c in pool for c in cards) or len(set(cards)) != SIZE:
        raise ValueError(f"A deck has {SIZE} different cards.")
    if "hourglass" in cards and not timed:
        raise ValueError("Hourglass needs a game with a clock.")
    return list(cards)


class DeckGame(SpellGame):
    """Spellbook: six cards of your own choice, all in your hand from the start."""
    vid = "deck"
    MAX, BEGIN, TURN = 10, {"w": 2, "b": 3}, 2
    CHANNEL, SIPHON = 3, 3
    SILENCE = 2
    RECALL = 1                         # the Tempo that comes with it
    POOL = DECK_COST                   # what can be chosen
    same = False                       # a bot that was given the player's own six: the page says so

    def _deal(self):
        self.waits = {"w", "b"}                                         # who still has to choose

    def choose(self, c: str, cards):
        """This side's deck. The game begins when both have chosen."""
        if not self.waits:
            raise ValueError("The game has begun: the cards are chosen.")
        self.sides[c].hand = deck_of(cards, self.timed, self.POOL)
        self.dealt[c] = list(cards)
        self.waits.discard(c)

    def unchoose(self, c: str):
        """Changed my mind: possible as long as the other side is still choosing."""
        if self.waits and c not in self.waits:
            self.sides[c].hand = []
            self.waits.add(c)

    def legal(self) -> List[str]:
        return [] if self.waits else super().legal()

    def push(self, u: str):
        if self.waits:
            raise ValueError("First both players choose their cards.")
        super().push(u)

    # Tempo comes with the moves: two for each, and one more for a capture or a check
    def _moved(self, me: str, took: bool, check: bool):
        self._gain(me, self.TURN + (took or check))

    def _begin(self, c: str, first: bool = False):
        P = self.sides[c]
        P.turns += 1
        P.played = P.scry = P.now = False
        self.fresh = True

    def cost(self, card: str, me: Optional[str] = None) -> int:
        if card == "mirror":
            last = self.sides[other(me)].last if me else None
            return DECK_COST[last] if last else 0
        return DECK_COST[card]

    def _resting(self, P: Side, card: str) -> int:
        """Turns until this card is back."""
        return max(0, P.rest.get(card, 0) - P.turns)

    def why_not(self, me: str, card: str) -> Optional[str]:
        if self.waits:
            return "First both players choose their cards."
        P = self.sides[me]
        n = self._resting(P, card)
        if n and not (self.over or self.lifted):
            return f"It rests for {n} more turn{'' if n == 1 else 's'}."
        why = super().why_not(me, card)
        if not why and self._as(me, card) == "recall" and not self._last_resting(P):
            return "None of your cards is resting."
        return why

    def _last_resting(self, P: Side) -> Optional[str]:
        return next((c for c in reversed(P.order) if c not in ("recall", "bluff") and self._resting(P, c)), None)

    def _rule(self, card: str) -> str:
        # here a pawn on the 6th rank will do for Ascend, and it stays where it is; and one on the 4th for Knighting
        return {"ascend": "crown", "knighting": "squire"}.get(card, card)

    def _spend(self, P: Side, i: int, card: str):
        P.rest[card] = P.turns + REST
        P.order.append(card)

    def _recall(self, P: Side, k: int = 1) -> tuple:
        back = []
        for _ in range(k):
            c = self._last_resting(P)
            if c:
                P.rest.pop(c, None)
                P.tempo = min(self.MAX, P.tempo + self.RECALL)
                back.append(NAMES[c])
        # (a Mirror that copies a Recall may find nothing)
        return f"brings back {' and '.join(back)} and gives {self.RECALL * len(back)} Tempo" if back else "finds nothing to bring back", []

    def _table(self, pov: str) -> dict:
        out = super()._table(pov)
        done = bool(self.over or self.lifted)
        out.update(deck=True, size=SIZE, waits=sorted(self.waits), rest=REST)
        if self.same and not self.waits:
            out["same"] = True
        for x in out["sides"].values():
            x.pop("draw")
        for c, s in self.sides.items():
            if c == pov or done or (pov in ("w", "b") and self.sides[pov].scry):
                out["sides"][c]["rest"] = {x: n for x in s.hand if (n := self._resting(s, x))}
        if pov in ("w", "b") and "mirror" in self.sides[pov].hand and self._resting(self.sides[pov], "mirror"):
            out["last"] = None                                           # (a Mirror that rests shows nothing)
        if done:
            out["decks"] = {c: list(s.hand) for c, s in self.sides.items()}
        return out

    def bot_view(self) -> dict:
        P = self.sides[self.turn()]
        c = self._last_resting(P)
        return {**super().bot_view(), "deck": True, "silence": self.SILENCE, "recall": self.RECALL, "resting": DECK_COST[c] if c else 0}


# ================================================================ Draft Chess
def cost_of(card: str) -> int:
    """What a card counts as in a deck: a Mirror about as much as an average card."""
    return 5 if card == "mirror" else DECK_COST[card]


class DraftGame(DeckGame):
    """Draft Chess: sixteen cards lie open on the table and both sides pick six of them in turn. What one side takes, the other can't
    have. Black, who moves second, picks first. Both know all twelve picks; in the game they still don't hear which card was played."""
    vid = "draft"
    ORDER = "bwwbbwwbbwwb"             # who picks when
    SHAPE = ((3, 5), (6, 7), (10, 4))  # how many cards on the table cost at most so much

    def _deal(self):
        self.pool, low = [], -1
        for top, n in self.SHAPE:
            band = [c for c in DECK_COST if low < cost_of(c) <= top and (c != "hourglass" or self.timed)]
            self.pool += self.rng.sample(band, n)
            low = top
        self.pool.sort(key=lambda c: (cost_of(c), c))
        self.picks: List[list] = []                                     # [side, card], in the order they were picked
        self.waits = {self.ORDER[0]}                                    # whose pick it is

    def choose(self, c: str, cards):
        raise ValueError("Here the cards are picked one by one from the table.")

    def unchoose(self, c: str):
        """What has been picked stays picked."""

    def left(self) -> List[str]:
        gone = {x for _, x in self.picks}
        return [c for c in self.pool if c not in gone]

    def pick(self, c: str, card):
        if not self.waits:
            raise ValueError("The game has begun: the cards are picked.")
        if c not in self.waits:
            raise ValueError("It is the other side's pick.")
        if card not in self.left():
            raise ValueError("That card isn't on the table.")
        self.picks.append([c, card])
        self.sides[c].hand.append(card)
        self.dealt[c] = list(self.sides[c].hand)
        self.waits = set(self.ORDER[len(self.picks):len(self.picks) + 1])

    def suggest(self) -> str:
        """A pick for a side that has let its time run out: the kind of card its hand is shortest of."""
        P, bands = self.sides[next(iter(self.waits))], {}
        kind = lambda x: 0 if cost_of(x) <= 3 else 1 if cost_of(x) <= 6 else 2
        for c in self.left():
            bands.setdefault(kind(c), []).append(c)
        want = {0: 2, 1: 3, 2: 1}
        return self.rng.choice(bands[max(bands, key=lambda k: want[k] - sum(1 for x in P.hand if kind(x) == k))])

    def record(self) -> dict:
        return {**super().record(), "pool": self.pool, "picks": self.picks}

    def _table(self, pov: str) -> dict:
        out = super()._table(pov)
        out.update(pool=self.pool, picks=self.picks, decks={c: list(s.hand) for c, s in self.sides.items()})
        return out


# ================================================================ Hidden Hand
class HiddenGame(DeckGame):
    """Hidden Hand: Spellbook with a seventh card, the Bluff. It does nothing, but the other side hears of it like of any card that can't be
    seen on the board. At the start of its next turn it may call such a card. It was a Bluff: the caller takes 3 Tempo from the bluffer.
    It was real: the caller pays 3 to its owner, and doesn't learn which card it was. A Bluff that nobody calls brings 2 Tempo."""
    vid = "hidden"
    BLUFF_REST, PAYS, CALL = 3, 2, 3

    def choose(self, c: str, cards):
        super().choose(c, cards)
        self.sides[c].hand.append("bluff")
        self.dealt[c].append("bluff")

    def cost(self, card: str, me: Optional[str] = None) -> int:
        return 0 if card == "bluff" else super().cost(card, me)

    def _spend(self, P: Side, i: int, card: str):
        super()._spend(P, i, card)
        if card == "bluff":
            P.rest[card] = P.turns + self.BLUFF_REST

    def _begin(self, c: str, first: bool = False):
        super()._begin(c, first)
        P = self.sides[c]
        P.called = False
        if P.bluffed:                                                    # nobody called it
            P.bluffed = False
            self._gain(c, self.PAYS, False)
            self._say(c, "bluff", f"wasn't called and gives {self.PAYS} Tempo", own=True)

    def call_why(self, me: str) -> Optional[str]:
        """Why this side can't call the other side's card now, or None."""
        P, Q = self.sides[me], self.sides[other(me)]
        if self.over or self.lifted:
            return "The game is over."
        if self.waits or not Q.now or Q.called:
            return "There is no card you could call."
        if self.turn() != me or not self.fresh or P.played:
            return "A card is called at the start of your turn, before your own card and your move."
        return f"Calling needs {self.CALL} Tempo. You have {P.tempo}." if P.tempo < self.CALL else None

    def call(self, me: str) -> bool:
        """"That was a Bluff!" True if it was."""
        why = self.call_why(me)
        if why:
            raise ValueError(why)
        if self.past == []:
            self._keep()
        foe = other(me)
        P, Q = self.sides[me], self.sides[foe]
        right, Q.called = Q.bluffed, True
        winner, loser = (P, Q) if right else (Q, P)
        Q.bluffed = False
        Q.tells[0 if right else 1] += 1
        loser.tempo, loser.guess = max(0, loser.tempo - self.CALL), max(0, loser.guess - self.CALL)
        winner.tempo, winner.guess = min(self.MAX, winner.tempo + self.CALL), min(self.MAX, winner.guess + self.CALL)
        self._say(me, "call", f"it was a Bluff and costs them {self.CALL} Tempo" if right else f"the card was real and brings them {self.CALL} Tempo", open=True, right=right)
        self._tell(me, call=True, right=right, fen=self.b.fen())
        return right

    def _table(self, pov: str) -> dict:
        out = super()._table(pov)
        if pov in ("w", "b"):
            foe = self.sides[other(pov)]
            out["call"] = {"now": bool(foe.now and not foe.called and self.turn() == pov and not self.waits), "why": self.call_why(pov), "price": self.CALL}
        return out

    def bot_view(self) -> dict:
        c = self.turn()
        return {**super().bot_view(), "call": self.call_why(c) is None, "tells": list(self.sides[other(c)].tells), "bluffs": {"pays": self.PAYS, "call": self.CALL}}


# ================================================================ Sacrifice Chess
class AltarGame(DeckGame):
    """Sacrifice Chess: Spellbook with an altar. Once a game, before your move, you may give up one of your own pieces for a card, even
    one that rests. For a pawn the card costs 6 Tempo less. For any other piece it is free, and the stronger the piece, the more often it
    works this turn, each time where you choose. The altar opens on your sixth turn. Whoever is three points or more behind gets it once more. In the turn of
    an offering no move can take anything: a piece that leaves the board opens lines, and the other side shall have an answer."""
    vid = "altar"
    MOST_MINES = 4
    OPENS = 6                          # (the turn it opens on: a full Tempo bar takes about as long, so nothing big comes earlier than it could anyway)
    SMALL, OFF, BEHIND = 6, 6, 3       # a small card costs at most so much; what a pawn pays; points behind for one more
    TIMES = {"P": (1, 1), "N": (2, 1), "B": (2, 1), "R": (3, 2), "Q": (4, 3)}          # how often a small card works for this piece, and a big one
    MOST = {"haste": 2, "counter": 1}  # (others: 4)
    NOT_PAID = ("foresight", "spyglass", "scry", "hourglass", "timewarp")              # (they only show something, or would bring the offering back)

    def points(self, c: str) -> int:
        return sum(CR.VALUE[p.piece_type] for p in self.b.piece_map().values() if p.piece_type != chess.KING and p.color == (c == "w"))

    def behind(self, c: str) -> bool:
        return self.points(other(c)) - self.points(c) >= self.BEHIND

    def worth(self, me: str, card: str, sq: int) -> tuple:
        """What the piece on this square brings for this card: (how often it works, what still has to be paid)."""
        p, as_ = self.b.piece_at(sq).symbol().upper(), self._as(me, card)
        cost = self.cost(card, me)
        return min(self.MOST.get(as_, 4), self.TIMES[p][cost > self.SMALL] + self.behind(me)), max(0, cost - self.OFF) if p == "P" else 0

    def offerings(self, me: str) -> List[int]:
        """The pieces this side can do without: the position without them has to be a legal one."""
        out = []
        for s, p in sorted(self.b.piece_map().items()):
            if p.color == (me == "w") and p.piece_type != chess.KING:
                n = CR._remove(self.b, s)
                if not CR._ok_after(n, me == "w") and any(n.legal_moves):
                    out.append(s)
        return out

    def worthy(self, me: str, card: str) -> bool:
        """Could an offering go to this card? (It may rest, and its cost doesn't matter, but there has to be something to play it on.)"""
        P = self.sides[me]
        if self.over or self.lifted or self.turn() != me or not P.altar or self._as(me, card) in self.NOT_PAID:
            return False
        was, P.gift = P.gift, {"card": card, "left": 1, "pay": 0}
        try:
            return not (self.aim(me, P.hand.index(card), card)["as"] == "rally" and CR.apply(self.b.fen(), "rally", me, {}).get("error"))
        except ValueError:
            return False
        finally:
            P.gift = was

    def altar_why(self, me: str) -> Optional[str]:
        """Why this side can't offer anything now, or None."""
        if self.waits:
            return "First both players choose their cards."
        if not self.sides[me].altar:
            return "The altar has had its offering: once a game."
        n = self.OPENS - self.sides[me].turns
        if n > 0 and not (self.over or self.lifted):
            return f"The altar opens in {n} turn{'' if n == 1 else 's'}."
        return self._turn_why(me) or ("You are in check: the altar has to wait." if self.b.is_check() else None)

    def offer(self, me: str, sq, card):
        """Give up the piece on this square for this card. The card is played afterwards, as often as the piece was worth."""
        why, P = self.altar_why(me), self.sides[me]
        if why:
            raise ValueError(why)
        s = chess.parse_square(sq) if isinstance(sq, str) and sq in chess.SQUARE_NAMES else None
        if s not in self.offerings(me):
            raise ValueError("Choose one of your own pieces that you can do without.")
        if not isinstance(card, str) or card not in P.hand:
            raise ValueError("That card isn't in your hand.")
        if self._as(me, card) in self.NOT_PAID:
            raise ValueError(f"{NAMES[card]}: an offering is wasted on this card.")
        if self.past == []:
            self._keep()
        times, pay = self.worth(me, card, s)
        b, jump, name = self.b, self.jumps.get(len(self.moves)), chess.piece_name(self.b.piece_type_at(s))
        letter = b.piece_at(s).symbol().upper()
        self._jump(CR._remove(b, s).fen())
        P.altar, P.gift = False, {"card": card, "left": times, "pay": pay}
        try:                                                            # (nothing is given up for a card that can't be played)
            as_ = self.aim(me, P.hand.index(card), card)["as"]
            if as_ == "rally" and CR.apply(self.b.fen(), as_, me, {}).get("error"):
                raise ValueError("Rally: no pawn of yours can step forward.")
        except ValueError:
            self.b, P.altar, P.gift = b, True, None
            self.jumps.pop(len(self.moves))
            if jump:
                self.jumps[len(self.moves)] = jump
            raise
        self._tidy()
        self.rules.append({"kind": "altar", "sq": None, "side": me, "owner": me, "n": 1})
        self._say(me, "altar", f"takes the {name} on {sq}", [s], open=True, piece=letter)
        self._tell(me, offer=sq, gift=card, n=times, fen=self.b.fen())

    # the card that is paid for: it may rest, it costs what is left to pay, and it can be played again
    def _gift(self, me: str, card: Optional[str] = None) -> Optional[dict]:
        g = self.sides[me].gift
        return g if g and g["left"] and card in (None, g["card"]) else None

    def _resting(self, P: Side, card: str) -> int:
        return 0 if P.gift and P.gift["left"] and P.gift["card"] == card else super()._resting(P, card)

    def cost(self, card: str, me: Optional[str] = None) -> int:
        g = self._gift(me, card) if me else None
        return g["pay"] if g else super().cost(card, me)

    def _turn_why(self, me: str, again: bool = False) -> Optional[str]:
        return super()._turn_why(me, again or bool(self._gift(me)))

    def why_not(self, me: str, card: str) -> Optional[str]:
        g = self._gift(me)
        if g and card != g["card"] and not (self.over or self.lifted):
            return f"The offering was made for {NAMES[g['card']]}."
        return super().why_not(me, card)

    def _times(self, me: str, as_: str) -> int:
        g = self._gift(me)
        return g["left"] if g and NEED[as_] is None else 1

    def cast(self, me: str, i, card, sel) -> dict:
        g, all_ = self._gift(me, card), NEED.get(self._as(me, card)) is None
        out = super().cast(me, i, card, sel)
        if g:
            g["left"], g["pay"] = 0 if all_ and not self.events[-1].get("fizzled") else g["left"] - 1, 0      # (a Counterspell stops only one of them)
        return out

    def _begin(self, c: str, first: bool = False):
        super()._begin(c, first)
        for s in self.sides.values():
            s.gift = None

    def _table(self, pov: str) -> dict:
        out = super()._table(pov)
        out.update(altar={c: s.altar for c, s in self.sides.items()}, opens={c: max(0, self.OPENS - max(1, s.turns)) for c, s in self.sides.items()}, behind={c: self.behind(c) for c in "wb"})
        if pov in ("w", "b"):
            why = self.altar_why(pov)
            out.update(offers=[] if why else [_name(s) for s in self.offerings(pov)], offer_why=why, gift=copy.copy(self._gift(pov)))
            for h in out["hand"]:
                h["gift"] = why is None and self.worthy(pov, h["id"])
        return out

    def bot_view(self) -> dict:
        c, v = self.turn(), super().bot_view()
        for h in v["hand"]:
            h["gift"] = self.worthy(c, h["id"])
        return {**v, "altar": self.altar_why(c) is None, "behind": self.behind(c), "gift": copy.copy(self._gift(c))}


# ================================================================ Ritual Chess
# The turns each ritual has to be charged for
RITES = {"aegis": 2, "frost": 2, "ceasefire": 2, "ascend": 2, "blizzard": 2, "sabotage": 3, "knighting": 3, "reinforce": 3, "rally": 3, "timewarp": 3,
         "swap": 4, "blink": 5, "banish": 5, "haste": 6}


class RitualGame(DeckGame):
    """Ritual Chess: no Tempo. A spell is tied to one of your own pieces and has to be charged for some turns first. The other side sees the
    piece glow, and for how long, but not which ritual it carries: if it takes the piece, the ritual is broken. It charges only while
    its bearer stands on your third rank or further, and a pawn takes a turn longer. Once charged, it is released at the start of any turn."""
    vid = "ritual"
    FREE = True
    POOL = RITES
    MOST, BROKEN, RANK, PAWN = 2, 5, 3, 1                               # at a time; turns a broken one rests; where it charges; what a pawn takes longer
    STATE = (*SpellGame.STATE, "rites", "broke")

    def _deal(self):
        super()._deal()
        self.rites: List[dict] = []    # {sq, owner, id, n (turns it still needs), age (turns it has been charged), laid (the square it began on)}
        self.broke: List[dict] = []    # {owner, id, ply}: for Time warp, which may bring one back

    def cost(self, card: str, me: Optional[str] = None) -> int:
        return 0

    def _moved(self, me: str, took: bool, check: bool):
        """There is no Tempo here."""

    def _rite(self, c: str, card: str) -> Optional[dict]:
        return next((r for r in self.rites if r["owner"] == c and r["id"] == card), None)

    def _out(self, c: str, sq: int) -> bool:
        """Does a ritual charge on this square?"""
        return CR._rel_rank(c == "w", sq) >= self.RANK

    def _begin(self, c: str, first: bool = False):
        super()._begin(c, first)
        for r in self.rites:
            if r["owner"] == c and self._out(c, r["sq"]):
                r["n"], r["age"] = max(0, r["n"] - 1), r["age"] + 1

    def bearers(self, me: str) -> List[int]:
        """The pieces a ritual can be tied to."""
        busy = {r["sq"] for r in self.rites}
        return [s for s, p in sorted(self.b.piece_map().items()) if p.color == (me == "w") and p.piece_type != chess.KING and s not in busy and self._out(me, s)]

    def why_not(self, me: str, card: str) -> Optional[str]:
        if self.waits:
            return "First both players choose their cards."
        r = self._rite(me, card)
        if self.over or self.lifted or (r and not r["n"]):
            return super().why_not(me, card)
        if r:
            return f"It is charging: {r['n']} more turn{'' if r['n'] == 1 else 's'}." if self._out(me, r["sq"]) else "It doesn't charge on your first two ranks."
        n = self._resting(self.sides[me], card)
        if n:
            return f"It rests for {n} more turn{'' if n == 1 else 's'}."
        why = self._turn_why(me)
        if why:
            return why
        if sum(1 for x in self.rites if x["owner"] == me) >= self.MOST:
            return f"Only {'two' if self.MOST == 2 else self.MOST} rituals at a time."
        return None if self.bearers(me) else "It needs a piece of yours on the third rank or further."

    def aim(self, me: str, i, card, first=None) -> dict:
        as_ = self._holds(me, i, card)
        if self._rite(me, card):
            return super().aim(me, i, card, first)
        return {"i": i, "id": card, "as": as_, "need": "bearer", "step": 1, "squares": [_name(s) for s in self.bearers(me)]}

    def cast(self, me: str, i, card, sel) -> dict:
        self._holds(me, i, card)
        if self._rite(me, card):                                         # it is charged: here it works
            out = super().cast(me, i, card, sel)
            self._broken([r for r in self.rites if self.b.color_at(r["sq"]) != (r["owner"] == "w")])                 # (Banish and Sabotage can take a bearer)
            return out
        sq = sel.get("sq") if isinstance(sel, dict) else None
        s = chess.parse_square(sq) if isinstance(sq, str) and sq in chess.SQUARE_NAMES else None
        if s not in self.bearers(me):
            raise ValueError("Choose a piece of yours on the third rank or further.")
        if self.past == []:
            self._keep()
        self.sides[me].played = True
        n = RITES[card] + (self.PAWN if self.b.piece_type_at(s) == chess.PAWN else 0)
        self.rites.append({"sq": s, "owner": me, "id": card, "n": n, "age": 0, "laid": s})
        self._say(me, card, f"begins on the {chess.piece_name(self.b.piece_type_at(s))} on {sq}: {n} turns", [s], begins=True)
        self._tell(me, card=card, sel={"sq": sq}, begins=n, fen=self.b.fen())
        return {}

    def _spend(self, P: Side, i: int, card: str):
        super()._spend(P, i, card)
        self.rites = [r for r in self.rites if not (r["id"] == card and self.sides[r["owner"]] is P)]

    def _broken(self, rites: List[dict]):
        """The bearers of these are gone, and the rituals with them."""
        for r in rites:
            self.rites.remove(r)
            P = self.sides[r["owner"]]
            P.rest[r["id"]] = P.turns + self.BROKEN
            self.broke.append({"owner": r["owner"], "id": r["id"], "ply": len(self.moves)})
            self._say(r["owner"], r["id"], f"is broken: its bearer on {_name(r['sq'])} is gone", [r["sq"]], open=True, broken=True)
        if rites:
            self.story[-1]["broke"] = [[r["owner"], r["id"], _name(r["sq"])] for r in rites]

    def _landed(self, me: str, m: chess.Move, at: Optional[int]) -> bool:
        self._broken([r for r in self.rites if r["owner"] != me and r["sq"] == at])
        for r in self.rites:                                             # (castling never moves one: a rook that has been out can't castle)
            if r["owner"] == me and r["sq"] == m.from_square:
                r["sq"] = m.to_square
        return super()._landed(me, m, at)

    def _snapshot(self) -> tuple:
        return (*super()._snapshot(), copy.deepcopy(self.rites), len(self.moves))

    def _carried(self, me: str, as_: str, sqs: List[int], sel: dict):
        go = {}
        if as_ == "blink":
            go = {chess.parse_square(sel["from"]): chess.parse_square(sel["to"])}
        elif as_ == "swap":
            a, c = chess.parse_square(sel["a"]), chess.parse_square(sel["b"])
            go = {a: c, c: a}
        elif as_ == "rally":
            go = {s - (8 if me == "w" else -8): s for s in sqs}
        elif as_ == "timewarp":
            back, ply = self.before[me][2:4]
            then, now = {(r["owner"], r["id"]): r for r in back}, {(r["owner"], r["id"]): r for r in self.rites}
            for k, r in now.items():                                     # (one that was begun since then: its bearer stood where it began)
                r["sq"] = then[k]["sq"] if k in then else r["laid"]
            for x in self.broke:
                k = (x["owner"], x["id"])
                if x["ply"] > ply and k in then and k not in now:
                    self.rites.append(copy.deepcopy(then[k]))
                    self.sides[k[0]].rest.pop(k[1], None)
            self.broke = [x for x in self.broke if x["ply"] <= ply]
            self.rites = [r for r in self.rites if self.b.color_at(r["sq"]) == (r["owner"] == "w")]
            return
        for r in self.rites:
            r["sq"] = go.get(r["sq"], r["sq"])

    def _table(self, pov: str) -> dict:
        out, done = super()._table(pov), bool(self.over or self.lifted)
        out["rites"] = [{"sq": _name(r["sq"]), "owner": r["owner"], "age": r["age"], "on": self._out(r["owner"], r["sq"]), **({"id": r["id"], "n": r["n"]} if done or r["owner"] == pov else {})} for r in self.rites]
        for h in out["hand"]:
            r = self._rite(pov, h["id"])
            h["turns"] = RITES[h["id"]]
            if r:
                h.update(on=_name(r["sq"]), n=r["n"])
        return out

    def bot_view(self) -> dict:
        c, v = self.turn(), super().bot_view()
        for h in v["hand"]:
            r = self._rite(c, h["id"])
            h["turns"] = RITES[h["id"]]
            if r:
                h.update(on=_name(r["sq"]), n=r["n"])
        return {**v, "ritual": True, "resting": 0, "rites": [{"sq": _name(r["sq"]), "owner": r["owner"], "age": r["age"], **({"id": r["id"], "n": r["n"]} if r["owner"] == c else {})} for r in self.rites]}


# ================================================================ Curse Chess
# How many of its own turns the piece suffers, and how long the curse rests after it has struck
CURSES = {"stone": 3, "doom": 3, "toad": 6, "shame": 6, "rage": 5}
CURSE_REST = {"stone": 4, "doom": 6, "toad": 7, "shame": 4, "rage": 4}
NAMES.update(bluff="Bluff", stone="Stone", doom="Doom", toad="Toad", shame="Shame", rage="Rage")


class CurseGame(SpellGame):
    """Curse Chess: no cards from a deck and no Tempo. Each side has the same five curses and hides them on empty squares of the ranks 3 to
    6, the first one before the game. The other side only sees the file a curse lies on. The first enemy piece that lands on the square
    is struck: both see it, and its owner has a way to break the curse. A king breaks any curse, and a piece carries only one."""
    vid = "curse"
    FREE = True
    MOST, STAY = 2, 3                  # curses of one side on the board; turns until one can be moved
    curses: List[dict] = []
    hexes: List[dict] = []
    STATE = (*SpellGame.STATE, "curses", "hexes")

    def _deal(self):
        self.waits = {"w", "b"}
        self.curses = []               # {sq, owner, kind, since (its owner's turn), maybe (the squares it may lie on for all the other side knows)}
        self.hexes = []                # {sq, kind, side (whose piece it is), left (its turns), was (a toad: the piece it was)}
        for s in self.sides.values():
            s.hand = list(CURSES)

    def _free(self, me: str) -> List[int]:
        """Where this side can lay a curse."""
        own = {x["sq"] for x in self.curses if x["owner"] == me}
        return [s for s in range(16, 48) if not self.b.piece_at(s) and s not in own]

    def _lay(self, me: str, kind: str, s: int, since: int):
        self.curses.append({"sq": s, "owner": me, "kind": kind, "since": since, "maybe": [q for q in range(16 + s % 8, 48, 8) if not self.b.piece_at(q)]})

    def choose(self, c: str, cards):
        """The first curse, before the game: [which, where]."""
        if not self.waits:
            raise ValueError("The game has begun: the first curses are laid.")
        if not (isinstance(cards, (list, tuple)) and len(cards) == 2 and all(isinstance(x, str) for x in cards) and cards[0] in CURSES and cards[1] in chess.SQUARE_NAMES and 16 <= chess.parse_square(cards[1]) < 48):
            raise ValueError("Choose a curse, and an empty square on the ranks 3 to 6.")
        self.unchoose(c)
        self._lay(c, cards[0], chess.parse_square(cards[1]), 1)
        self.dealt[c] = list(cards)
        self.waits.discard(c)

    def unchoose(self, c: str):
        if self.waits:
            self.curses = [x for x in self.curses if x["owner"] != c]
            self.waits.add(c)

    def legal(self) -> List[str]:
        return [] if self.waits else super().legal()

    def push(self, u: str):
        if self.waits:
            raise ValueError("First both players lay a curse.")
        super().push(u)

    def _moved(self, me: str, took: bool, check: bool):
        """There is no Tempo here."""

    def _begin(self, c: str, first: bool = False):
        P = self.sides[c]
        P.turns += 1
        P.played = False
        self.fresh = True

    def _key(self):
        return super()._key(), tuple(sorted((h["sq"], h["kind"], h["left"]) for h in self.hexes))             # (a curse that wears off is no repetition)

    # ------------------------------------------------ what a struck piece can do
    def _struck(self, side: str) -> Dict[int, str]:
        return {h["sq"]: h["kind"] for h in self.hexes if h["side"] == side}

    def _allowed(self, blind: bool = False) -> List[chess.Move]:
        every, mine = list(self.b.legal_moves), self._struck(self.turn())
        if not mine:
            return every
        free = [m for m in every if mine.get(m.from_square) != "stone" and not (mine.get(m.from_square) == "shame" and self._victim(m) is not None)]
        return [m for m in free if mine.get(m.from_square) == "rage" and self._victim(m) is not None] or free or every             # (a curse never leaves a side without a move)

    def _forbidden(self, m: chess.Move, blind: bool = False) -> Optional[str]:
        mine = self._struck(self.turn())
        kind, at = mine.get(m.from_square), _name(m.from_square)
        if kind == "stone":
            return f"The piece on {at} is stone and can't move."
        if kind == "shame" and self._victim(m) is not None:
            return f"The piece on {at} is shamed and can't capture."
        return "Your raging piece has to capture." if "rage" in mine.values() else None

    def _landed(self, me: str, m: chess.Move, at: Optional[int]) -> bool:
        """The move has been made: what it changes for the struck pieces of this side, then the curse on the square it went to."""
        foe, to, col, fate, changed = other(me), m.to_square, me == "w", [], False

        def tell(who: str, kind: str, sq: int, what: str, does: str, **more):
            fate.append([kind, _name(sq), what])
            self._say(who, kind, does, [sq], sprung=True, fate=what, **more)

        def put(sq: int, p: Optional[chess.Piece]) -> str:
            """Another piece on this square, or none. Returns how the board stood before."""
            was, n = self.b.fen(), self.b.copy(stack=False)
            n.remove_piece_at(sq)
            if p:
                n.set_piece_at(sq, p)
            self._jump(CR._clean(n).fen())
            return was
        name = lambda sq: f"the {chess.piece_name(self.b.piece_type_at(sq))} on {_name(sq)}"
        # 1. the curses go where their pieces go
        self.hexes = [h for h in self.hexes if h["sq"] != at or h["side"] == me]
        own = next((h for h in self.hexes if h["sq"] == m.from_square), None)
        if own:
            own["sq"] = to
            kind, took = own["kind"], at is not None
            free = {"doom": took or self.b.is_check(), "rage": took, "toad": took or m.promotion, "shame": CR._rel_rank(col, to) <= 2}.get(kind)
            if free:
                self.hexes.remove(own)
                was = None
                if kind == "toad" and not m.promotion:
                    was, changed = put(to, chess.Piece.from_symbol(own["was"] if col else own["was"].lower())), True
                tell(me, kind, to, "broken", f"is broken: {name(to)} {'is itself again' if kind == 'toad' else 'is free'}", **({"was": was} if was else {}))
        for h in [h for h in self.hexes if h["side"] == me and h["kind"] == "stone" and h["sq"] != to and chess.square_distance(h["sq"], to) == 1]:
            self.hexes.remove(h)
            tell(me, "stone", h["sq"], "broken", f"is broken: {name(h['sq'])} is free")
        # 2. one turn less for the others
        for h in [h for h in self.hexes if h["side"] == me]:
            h["left"] = max(0, h["left"] - 1)
            if h["left"]:
                continue
            if h["kind"] != "doom":
                self.hexes.remove(h)
                was = None
                if h["kind"] == "toad":
                    was, changed = put(h["sq"], chess.Piece.from_symbol(h["was"] if col else h["was"].lower())), True
                tell(me, h["kind"], h["sq"], "over", f"wears off: {name(h['sq'])} is {'itself again' if was else 'free'}", **({"was": was} if was else {}))
            elif not CR._remove(self.b, h["sq"]).is_attacked_by(not col, self.b.king(col)):                        # (it waits while the piece covers its king)
                what = name(h["sq"])
                self.hexes.remove(h)
                was, changed = put(h["sq"], None), True
                tell(foe, "doom", h["sq"], "dust", f"turns {what} to dust", was=was)
        # 3. what lies on this square? A piece that is cursed already doesn't wake it
        p = self.b.piece_at(to)
        if p and p.color == col and not any(h["sq"] == to for h in self.hexes):
            for x in [x for x in self.curses if x["owner"] == foe]:
                if x["sq"] != to:
                    x["maybe"] = [q for q in x["maybe"] if q != to]
                    continue
                kind, Q = x["kind"], self.sides[foe]
                self.curses.remove(x)
                Q.rest[kind] = Q.turns + CURSE_REST[kind]
                if p.piece_type == chess.KING:
                    tell(foe, kind, to, "wasted", f"is broken by the king on {_name(to)}")
                elif kind == "toad" and p.piece_type == chess.PAWN:
                    tell(foe, kind, to, "wasted", f"finds only a pawn on {_name(to)}")
                else:
                    what, was = name(to), None
                    self.hexes.append({"sq": to, "kind": kind, "side": me, "left": CURSES[kind], **({"was": p.symbol().upper()} if kind == "toad" else {})})
                    if kind == "toad":
                        was, changed = put(to, chess.Piece(chess.PAWN, col)), True
                    tell(foe, kind, to, "struck", f"strikes {what}", **({"was": was} if was else {}))
        if fate:
            self.story[-1]["fate"] = fate
        return changed

    # ------------------------------------------------ laying them
    def _lies(self, me: str, kind: str) -> Optional[dict]:
        return next((x for x in self.curses if x["owner"] == me and x["kind"] == kind), None)

    def why_not(self, me: str, card: str) -> Optional[str]:
        if self.waits:
            return "First both players lay a curse."
        P = self.sides[me]
        n = max(0, P.rest.get(card, 0) - P.turns)
        if n and not (self.over or self.lifted):
            return f"It rests for {n} more turn{'' if n == 1 else 's'}."
        if self.over or self.lifted:
            return "The game is over."
        if self.turn() != me:
            return "Curses are laid on your own turn, before your move."
        if P.played:
            return "One curse a turn."
        x = self._lies(me, card)
        if x:
            n = x["since"] + self.STAY - P.turns
            return f"It lies on {_name(x['sq'])}. You can move it in {n} turn{'' if n == 1 else 's'}." if n > 0 else None
        return f"Only {'two' if self.MOST == 2 else self.MOST} curses at a time." if sum(1 for x in self.curses if x["owner"] == me) >= self.MOST else None

    def aim(self, me: str, i, card, first=None) -> dict:
        self._holds(me, i, card)
        return {"i": i, "id": card, "as": card, "need": "curse", "step": 1, "squares": [_name(s) for s in self._free(me)]}

    def cast(self, me: str, i, card, sel) -> dict:
        self._holds(me, i, card)
        sq = sel.get("sq") if isinstance(sel, dict) else None
        if not isinstance(sq, str) or sq not in chess.SQUARE_NAMES or chess.parse_square(sq) not in self._free(me):
            raise ValueError("Choose an empty square on the ranks 3 to 6.")
        if self.past == []:
            self._keep()
        P, s, moved = self.sides[me], chess.parse_square(sq), self._lies(me, card)
        self.curses = [x for x in self.curses if x is not moved]
        P.played = True
        self._lay(me, card, s, P.turns)
        self._say(me, card, f"{'moves to' if moved else 'is hidden on'} {sq}", [s])
        self._tell(me, card=card, sel={"sq": sq}, fen=self.b.fen())
        return {}

    # ------------------------------------------------ what a player sees
    def _shown(self) -> List[dict]:
        """The struck pieces: both sides see them."""
        return [{**h, "sq": _name(h["sq"])} for h in self.hexes]

    def _table(self, pov: str) -> dict:
        out, done = super()._table(pov), bool(self.over or self.lifted)
        for c, x in out["sides"].items():
            for k in ("tempo", "draw", "traps"):
                x.pop(k, None)
            P = self.sides[c]
            x["rest"] = {k: P.rest[k] - P.turns for k in P.hand if P.rest.get(k, 0) > P.turns}                     # (a curse that has struck is known to both)
        turns = lambda x: max(0, x["since"] + self.STAY - self.sides[x["owner"]].turns)
        out.update(curse=True, waits=sorted(self.waits), hexes=self._shown(),
                   curses=[{"sq": _name(x["sq"]), "kind": x["kind"], "owner": x["owner"], "stay": turns(x)} for x in self.curses if done or x["owner"] == pov],
                   hints=[[_name(q) for q in x["maybe"]] for x in self.curses if x["owner"] != pov and pov in ("w", "b")] if not self.waits else [])
        return out

    def bot_view(self) -> dict:
        c = self.turn()
        P, Q = self.sides[c], self.sides[other(c)]
        return {"fen": self.b.fen(), "curse": True, "played": P.played, "hand": [{"id": k, "can": self.why_not(c, k) is None} for k in P.hand], "hexes": self._shown(),
                "curses": [{"sq": _name(x["sq"]), "kind": x["kind"]} for x in self.curses if x["owner"] == c], "hints": [[_name(q) for q in x["maybe"]] for x in self.curses if x["owner"] != c],
                "rest": {k: Q.rest[k] - Q.turns for k in Q.hand if Q.rest.get(k, 0) > Q.turns}}


GAMES = {g.vid: g for g in (SpellGame, MineGame, DeckGame, DraftGame, HiddenGame, AltarGame, RitualGame, CurseGame)}
CHOOSES = tuple(g.vid for g in GAMES.values() if g not in (SpellGame, MineGame))            # the games in which something is chosen before the first move
