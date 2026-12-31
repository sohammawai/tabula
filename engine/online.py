"""Rooms for the Play page (static/online/): a game between two people over the internet, against a bot, or two
people on one screen, in any variant engine/variants_rt.py knows.

The server is the referee: it holds the game, checks every move, runs the clocks and decides the result, so a player
can't move for the other side, take back alone, or stop a clock. A room is reached with its code; each seat has a secret
token kept by that player's browser, so a reload or a lost connection puts them back in their seat.
"""
from __future__ import annotations

import random
import re
import secrets
import time
from typing import Dict, Optional

import chess

from engine import agents as AG
from engine import drawbacks as DB
from engine import ratings as RT
from engine import spells as SP
from engine import variants_rt as VR

ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
MAX_ROOMS = 60                 # (a public site raises it: engine/play_server.py)
ROOMS: Dict[str, "Room"] = {}
MODES = ("bot", "local", "friend")
VARIANTS = {*VR.V, *SP.GAMES, "drawback", "agent"}   # the games with cards have rules of their own (engine/spells.py), and so have Drawback Chess and Double Agent (engine/drawbacks.py, agents.py)
SECRETS = ("drawback", "agent")                    # each side knows something about itself that the other is told only when the game is over
SPY_MS = 60000                 # Double Agent, with a friend: the time to recruit a spy, then it is one at random
PICK_MS, AWAY_MS, BOT_MS = 30000, 60000, 12000          # Draft Chess: the time for a pick, for one who has lost the connection, and for a bot
other = lambda c: "b" if c == "w" else "w"


def _now_ms() -> float:
    return time.monotonic() * 1000.0


def clean(s, most: int) -> str:
    """Text from a player: no control or invisible characters, no tags, not too long."""
    s = re.sub("[\\x00-\\x1f\\x7f<>\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u2064\\ufeff]", "", str(s or ""))
    return re.sub(r"\s+", " ", s).strip()[:most]


class Room:
    def __init__(self, mode: str, variant: str, tc: Optional[list], host_color: str, host_name: str, level: int = 3, weights=None):
        """`weights`: Drawback Chess, how heavy a drawback the host and the other side take (the handicap)."""
        if variant not in VARIANTS:
            raise ValueError("unknown variant")
        if mode not in MODES:
            raise ValueError("unknown kind of game")
        if variant in SP.GAMES and mode == "local":
            raise ValueError("Games with spell cards need two screens: on one, both players would see all the cards.")
        self.code = _code()
        self.mode, self.variant = mode, variant
        self.level = max(1, min(8, int(level)))
        base = float(tc[0]) if tc else 0
        self.tc = [int(max(10, min(3 * 3600, base))), int(max(0, min(60, float(tc[1]))))] if base > 0 else None      # seconds, increment
        self.host_token = secrets.token_urlsafe(16)
        hc = host_color if host_color in ("w", "b") else random.choice("wb")
        name = clean(host_name, 20) or ("Player 1" if mode == "local" else "You" if mode == "bot" else "Host")
        self.seats = {hc: {"token": self.host_token, "name": name, "kind": "human"},
                      other(hc): {"token": self.host_token if mode == "local" else None, "kind": "bot" if mode == "bot" else "human",
                                  "name": f"Level {self.level}" if mode == "bot" else "Player 2" if mode == "local" else "Your friend"}}
        for c, w in zip((hc, other(hc)), DB.weights(weights) if variant == "drawback" else ("", "")):
            self.seats[c]["weight"] = w
        self.created = self.active = time.time()
        self.chat = []
        self.conns = {}                 # websocket -> {"seat": "w" | "b" | "both" | "spectator", "token": ...}
        self.bot_busy = False           # the server's engine is choosing a move
        self.bot_here = False           # True: this room's bot is played by the player's own browser (static/online/vengine.js)
        self.games = 0
        self.backs = {"n": 0, "by": None}             # how often the host has taken a move back, and who that was
        self.help = 0                                 # the number of the last game in which a hint or a move back helped against the bot
        self.elo = {}                                 # account -> [rating before, after] of the game that has just ended (engine/accounts.py)
        self.score = {"host": 0.0, "other": 0.0}      # the match so far, by person
        self.owner = None               # (a public site: whose room it is, for its limits)
        self._new_game()

    def _new_game(self):
        if self.variant == "drawback":
            self.game = DB.DrawbackGame({c: s["weight"] for c, s in self.seats.items()})
            for c, s in self.seats.items():
                if s["kind"] == "bot" and c in self.game.waits:
                    self.game.choose(c, random.choice(self.game.offers[c]))
        elif self.variant == "agent":
            self.game = AG.AgentGame()
            for c, s in self.seats.items():
                if s["kind"] == "bot":
                    self.game.choose(c, AG.anyone(c))
        else:
            self.game = SP.GAMES[self.variant](self.tc is not None) if self.variant in SP.GAMES else VR.Game(self.variant)
        if self.variant in SP.GAMES:
            self.game.past = []         # (moves can be taken back: against a bot, and when the host is at the table)
        self.elo = {}
        self.added = []                 # what cards have put on a clock: (length of the story, seat, ms)
        self.result = None
        self.clock = {"w": self.tc[0] * 1000.0, "b": self.tc[0] * 1000.0} if self.tc else None
        self.running, self.since = None, None
        self.pick_from = None           # Draft Chess: since when this pick has been waited for
        self.offer = None               # {"kind": "draw" | "takeback", "by": seat}
        self.rematch = set()
        self.games += 1

    # ------------------------------------------------ seats
    def seat_of(self, token: Optional[str]) -> str:
        if token and token == self.host_token:
            return "both" if self.mode == "local" else next(c for c, s in self.seats.items() if s["token"] == token)
        for c, s in self.seats.items():
            if token and s["token"] == token:
                return c
        return "spectator"

    def join(self, token: Optional[str], name: str):
        """(seat, token): an empty human seat is taken by the first newcomer; the rest watch."""
        name = clean(name, 20)
        seat = self.seat_of(token)
        if seat != "spectator":
            if seat in self.seats and name:
                self.seats[seat]["name"] = name
            return seat, token
        if self.mode == "friend":
            for c, s in self.seats.items():
                if s["kind"] == "human" and s["token"] is None:
                    s["token"] = secrets.token_urlsafe(16)
                    s["name"] = name or "Friend"
                    self.say(None, f"{s['name']} joined.")
                    return c, s["token"]
        return "spectator", None

    def person(self, c: str) -> str:
        return "host" if self.seats[c]["token"] == self.host_token else "other"

    def ready(self) -> bool:
        """Both seats are taken (a game with a friend starts when they arrive)."""
        return all(s["kind"] == "bot" or s["token"] for s in self.seats.values())

    def online(self, c: str) -> bool:
        if self.seats[c]["kind"] == "bot":
            return True
        return any(v["seat"] in (c, "both") for v in self.conns.values())

    def hosts(self) -> list:
        """The seats of whoever runs this page: the person at this computer inside Tabula, the owner on the web site (engine/play_server.py
        marks their connections). They may take moves back in a game with a friend, and the others are told so."""
        return sorted({v["seat"] for v in self.conns.values() if v["seat"] in ("w", "b") and (v.get("host") or v.get("owner"))}) if self.mode == "friend" else []

    def helped(self, c: str) -> bool:
        """Against a bot: this player had a hint, a move back, or the lighter drawback."""
        w = {k: DB.WEIGHTS.index(s["weight"]) for k, s in self.seats.items()} if self.game.kind == "drawback" else {"w": 0, "b": 0}
        return self.help == self.games or w[c] < w[other(c)]

    def bot_turn(self) -> bool:
        return self.mode == "bot" and not self.result and not self.choosing() and self.seats[self.game.turn()]["kind"] == "bot"

    def choosing(self) -> list:
        """Who still has to choose their cards, their drawback or their spy (the game begins when both have)."""
        return sorted(getattr(self.game, "waits", ()))

    # ------------------------------------------------ the clock
    def left(self, c: str) -> float:
        if not self.clock:
            return 0.0
        t = self.clock[c]
        if self.running == c and self.since is not None:
            t -= _now_ms() - self.since
        return t

    def pick_left(self) -> Optional[float]:
        """Draft Chess: the time left for this pick (ms), or None when nobody has to pick now. In Double Agent both recruit at the same time."""
        spies = self.variant == "agent" and self.mode == "friend"
        if not (self.variant == "draft" or spies) or self.result or not self.choosing() or not self.ready() or not self.conns:
            self.pick_from = None                           # (the time runs only while somebody is at the table)
            return None
        if self.pick_from is None:
            self.pick_from = _now_ms()
        if spies:
            return SPY_MS - (_now_ms() - self.pick_from)
        c = self.choosing()[0]
        return (BOT_MS if self.seats[c]["kind"] == "bot" else PICK_MS if self.online(c) else AWAY_MS) - (_now_ms() - self.pick_from)

    def flag(self) -> bool:
        """True if the side to move has run out of time (the game is then over), or a pick was made for a side that let its time run out."""
        late = self.pick_left()
        if late is not None and late < 0 and self.variant == "agent":
            for c in self.choosing():
                self.game.choose(c, AG.anyone(c))
            self.pick_from = None
            return True
        if late is not None and late < 0:
            self.game.pick(self.choosing()[0], self.game.suggest())
            self.pick_from = _now_ms()
            return True
        if self.result or not self.clock or not self.running:
            return False
        c = self.running
        if self.left(c) > 0:
            return False
        self.clock[c] = 0.0
        self.running = None
        w = other(c)
        # no win on time without the material to mate, where a king is mated
        g = self.game
        if g.kind == "pc" and g.b.has_insufficient_material(chess.WHITE if w == "w" else chess.BLACK):
            self._end(None, "time ran out, but not enough material to win")
        elif g.kind in ("spell", *SECRETS) and chess.popcount(g.b.occupied_co[w == "w"]) == 1:
            self._end(None, "time ran out, but not enough material to win")
        else:
            self._end(w, "time ran out")
        return True

    def _end(self, winner, why):
        self.result = {"winner": winner, "why": why}
        self.game.lifted = True
        self.running = None
        self.offer = None
        if self.mode != "local":
            for c in ("w", "b"):
                self.score[self.person(c)] += 0.5 if winner is None else 1.0 if winner == c else 0.0

    # ------------------------------------------------ actions
    def move(self, seat: str, u: str, spent=None, judged: bool = False):
        """`spent`: how long the player's own page says the move took (ms). What the network added is not charged, up to
        half a second a move, so that a friend far away doesn't lose on the clock to the distance."""
        if self.result:
            raise ValueError("The game is over.")
        turn = self.game.turn()
        if seat not in (turn, "both"):
            raise ValueError("It isn't your move.")
        if not self.ready():
            raise ValueError("Your friend isn't here yet.")
        if self.flag():
            return
        if self.game.kind == "agent" and not judged:        # (an accusation is judged in one place only: a refusal must not say that it was right)
            u = u.split(",")[0]
            if u.startswith("A@"):
                self.accuse(seat, u[2:])
                return
        now = _now_ms()
        self.game.push(u)                                   # (raises ValueError for an illegal move)
        if self.clock:
            if self.running == turn and self.since is not None:
                took = now - self.since
                if isinstance(spent, (int, float)) and 0 <= spent < took:
                    took = max(spent, took - 500.0)
                self.clock[turn] -= took
            if len(self.game.moves) > 2:
                self.clock[turn] += self.tc[1] * 1000.0
            self.running = self.game.turn() if len(self.game.moves) >= 2 else None        # (the clocks start once both have moved)
            self.since = now
        self.offer = None                                   # a move declines a standing offer
        if self.game.over:
            self._end(self.game.over["winner"], self.game.over["why"])
        self.active = time.time()

    def accuse(self, seat: str, sq):
        """Double Agent: this side names one of its own pieces. When it is right, it still moves; when it is wrong, that was its move."""
        if self.variant != "agent":
            raise ValueError("There are no spies here.")
        if self.result:
            raise ValueError("The game is over.")
        c = self.game.turn()
        if seat not in (c, "both"):
            raise ValueError("It isn't your move.")
        if not self.ready():
            raise ValueError("Your friend isn't here yet.")
        if self.flag():
            return
        t = self.game.copy()
        if t.accuse(c, sq):
            self.game.accuse(c, sq)
            self.offer, self.active = None, time.time()
        else:
            self.move(seat, "A@" + sq, judged=True)

    def _at_cards(self, seat: str, what: str = "SpellGame") -> bool:
        """May this seat do something with its cards now? False when its time has just run out."""
        if self.game.kind != "spell" or seat not in ("w", "b") or not isinstance(self.game, getattr(SP, what)):
            raise ValueError("There are no cards here." if what == "SpellGame" else "That isn't part of this game.")
        if self.result:
            raise ValueError("The game is over.")
        if not self.ready():
            raise ValueError("Your friend isn't here yet.")
        return not self.flag()

    def call(self, seat: str):
        """Hidden Hand: calling the other side's card a Bluff."""
        if self._at_cards(seat, "HiddenGame"):
            self.game.call(seat)
            self.offer, self.active = None, time.time()

    def sacrifice(self, seat: str, sq, card):
        """Sacrifice Chess: a piece for a card."""
        if self._at_cards(seat, "AltarGame"):
            self.game.offer(seat, sq, card)
            self.offer, self.active = None, time.time()

    def pick(self, seat: str, card, bot: bool = False):
        """Draft Chess: a card from the table. `bot`: this player's page has picked for the bot."""
        if self.variant != "draft" or seat not in ("w", "b"):
            raise ValueError("There is nothing to pick here.")
        if self.result:
            raise ValueError("The game is over.")
        if not self.ready():
            raise ValueError("Your friend isn't here yet.")
        if bot:
            seat = other(seat)
            if self.seats[seat]["kind"] != "bot":
                raise ValueError("It is the other side's pick.")
        self.game.pick(seat, card)
        self.pick_from, self.active = None, time.time()

    def card(self, seat: str, i, card, sel=None, first=None, aim=False) -> Optional[dict]:
        """A game with cards: where a card can be played (`aim`: the answer is for this player alone), or playing it."""
        if not self._at_cards(seat):
            return None
        n = len(self.game.story)
        if aim:
            return self.game.aim(seat, i, card, first)
        more = self.game.cast(seat, i, card, sel)
        if self.clock and more.get("seconds"):
            self.clock[seat] += more["seconds"] * 1000.0
            self.added.append((len(self.game.story), seat, more["seconds"] * 1000.0))
        if self.game.over:                                  # (the card brought a piece onto a mine, and there is no move left)
            self._end(self.game.over["winner"], self.game.over["why"])
        if len(self.game.story) > n:
            self.offer = None                               # (a card answers an offer like a move does)
        self.active = time.time()
        return None

    def choose(self, seat: str, cards, bots=None):
        """What this player begins with: six cards, or in Curse Chess the first curse and its square; `cards` None: they want to choose
        again. It can be done while the friend is still on the way. `bots`: what this player's page has picked for the bot (without
        it, something at random). In Drawback Chess it is one of the three drawbacks, in Double Agent the piece to recruit; two people on one screen choose one after the other."""
        if self.variant in SECRETS:
            if self.result or seat not in ("w", "b", "both"):
                raise ValueError("The game is over." if self.result else "Only the players choose.")
            c = seat if seat != "both" else "w" if "w" in self.choosing() else "b"
            self.game.unchoose(c) if cards is None else self.game.choose(c, cards)
            self.active = time.time()
            return
        if self.variant not in SP.CHOOSES or self.variant == "draft" or seat not in ("w", "b"):
            raise ValueError("There is no deck to choose here.")
        if self.result:
            raise ValueError("The game is over.")
        if cards is None:
            self.game.unchoose(seat)
        else:
            self.game.choose(seat, cards)
            foe = other(seat)
            if self.seats[foe]["kind"] == "bot":
                try:
                    self.game.choose(foe, bots)
                    self.game.same = self.variant == "deck" and set(bots) == set(cards)
                except ValueError:
                    self.game.choose(foe, [random.choice(list(SP.CURSES)), chess.square_name(random.randrange(16, 48))] if self.variant == "curse"
                                     else random.sample([c for c in self.game.POOL if c != "hourglass"], SP.SIZE))
        self.active = time.time()

    def bot(self, seat: str, m: dict) -> bool:
        """The bot's move or card, chosen by the player's own browser. `at` is the turn it thought about: an answer that comes too
        late is not taken."""
        if not (self.bot_here and self.bot_turn() and seat in ("w", "b")):
            return False
        g, me = self.game, self.game.turn()
        if g.kind == "spell":
            if m.get("at") != self.at():
                return False
            if m.get("call"):
                self.call(me)
                return True
            if m.get("offer") is not None:
                self.sacrifice(me, m["offer"], m.get("card"))
                return True
            if m.get("card") is not None:
                hand = g.sides[me].hand
                self.card(me, hand.index(m["card"]) if m["card"] in hand else None, m["card"], m.get("sel"))
                return True
        elif int(m.get("ply", -1)) != len(g.moves):
            return False
        elif g.kind == "agent" and m.get("accuse") is not None:
            self.accuse(me, m["accuse"])
            return True
        self.move(me, str(m.get("uci", ""))[:12])
        return True

    def at(self) -> str:
        """Changes with everything that happens in a game with cards."""
        return f"{self.games}:{len(self.game.moves)}:{len(self.game.story)}"

    def forfeit(self, seat: str):
        """The owner has removed this player (engine/hall.py): a game that was going on is lost."""
        if self.mode == "friend" and self.ready() and not self.result and seat in ("w", "b"):
            self._end(other(seat), "the other player was removed")

    def resign(self, seat: str):
        c = self.game.turn() if seat == "both" else seat
        if not self.result and c in ("w", "b"):
            if self.choosing():                             # (nothing has been played: nobody loses)
                self.pick_from = None
                self.result, self.offer = {"winner": None, "why": "called off before it began"}, None
                self.game.lifted = True
                return
            self._end(other(c), f"{'White' if c == 'w' else 'Black'} resigned")

    def ask(self, seat: str, kind: str, agree: bool = False):
        """A draw or a takeback. Against a bot the page asks its engine first (`agree`); on one screen both are at once."""
        if seat == "spectator" or kind not in ("draw", "takeback"):
            return
        if kind == "takeback" and self.game.kind == "spell" and self.mode != "bot" and not self.hosts():
            raise ValueError("There are no take-backs with spell cards: they would show what was hidden.")
        if kind == "takeback" and not self._can_take_back(seat):
            raise ValueError("There is nothing to take back.")
        if kind == "draw" and self.result:
            return
        if self.mode == "friend":
            if self.offer and self.offer["kind"] == kind and self.offer["by"] == other(seat):
                self._grant(kind, self.offer["by"])
            else:
                self.offer = {"kind": kind, "by": seat}
        elif kind == "takeback" or self.mode == "local" or agree:
            self._grant(kind, seat)
        else:
            raise ValueError("The bot declines the draw and plays on.")

    def host_back(self, seat: str):
        """The host goes back to their own last move, without asking. Everybody at the table is told."""
        if self.mode != "friend" or seat not in ("w", "b"):
            raise ValueError("Only a player at the board can take a move back.")
        if not self._can_take_back(seat, True):
            raise ValueError("The cards are face up now: this game can't go on." if self.result and self.game.kind == "spell" else "The drawbacks are out: this game can't go on." if self.result and self.game.kind == "drawback" else "Both spies are known now: this game can't go on." if self.result and self.game.kind == "agent" else "There is nothing to take back.")
        self._grant("takeback", seat)
        self.rematch = set()
        self.backs = {"n": self.backs["n"] + 1, "by": seat}
        self.say(None, f"{self.seats[seat]['name']} (host) took a move back.")

    def _can_take_back(self, seat: str, host: bool = False) -> bool:
        n = len(self.game.moves)
        # (a game that is over goes on again only if the board ended it, and with a friend only for the host and if nothing hidden has been shown)
        if self.result and (not self.game.over or (self.mode == "friend" and (not host or self.game.kind in ("spell", "fog", *SECRETS)))):
            return False
        if self.game.kind == "spell":
            return self.game.can_go_back(seat)
        return n > 0 and (seat in ("both", "w") or n > 1)

    def _grant(self, kind: str, by: str):
        self.offer = None
        if kind == "draw":
            self._end(None, "draw agreed")
            return
        if self.result and self.mode != "local":           # (taking back the last move also takes back its result)
            w = self.result["winner"]
            for c in ("w", "b"):
                self.score[self.person(c)] -= 0.5 if w is None else 1.0 if w == c else 0.0
        self.result = None
        self.help = self.games                             # (against a bot, this game can't raise a rating any more)
        if self.clock and self.running == by and self.since is not None:
            self.clock[by] = max(1000.0, self.left(by))    # (the time the asker has thought is spent all the same)
        # back to the asker's own move: one ply when the other side is to move, otherwise two
        n = 1 if by == "both" or self.game.turn() != by else 2
        self.game.back(n, by) if self.game.kind == "spell" else self.game.back(n)
        if self.clock:
            while self.game.kind == "spell" and self.added and self.added[-1][0] > len(self.game.story):       # (and so is what an Hourglass gave)
                _, c, ms = self.added.pop()
                self.clock[c] = max(1000.0, self.clock[c] - ms)
            self.running = self.game.turn() if len(self.game.moves) >= 2 else None
            self.since = _now_ms()

    def decline(self, seat: str):
        if self.offer and self.offer["by"] != seat and seat != "spectator":
            self.offer = None

    def handicap(self, seat: str, mine, theirs):
        """Drawback Chess, between two games: other weights for the next one. Whoever has set the table up decides, and the others see it."""
        if self.variant != "drawback" or not (seat == "both" or (seat in ("w", "b") and self.person(seat) == "host")):
            raise ValueError("Only the player who set up the game can change the handicap.")
        if not self.result:
            raise ValueError("The handicap can be changed when this game is over.")
        c = "w" if seat == "both" else seat
        self.seats[c]["weight"], self.seats[other(c)]["weight"] = DB.weights((mine, theirs))
        self.rematch = set()                                # (whoever has agreed to a rematch agreed to the old one)
        self.active = time.time()

    def ask_rematch(self, seat: str) -> bool:
        """True when a new game starts (both asked; against the bot or on one screen at once). Colours swap."""
        if not self.result or seat == "spectator":
            return False
        self.rematch.add(seat)
        if self.mode != "friend" or self.rematch >= {"w", "b"}:
            self.seats = {"w": self.seats["b"], "b": self.seats["w"]}
            self._new_game()
            self.active = time.time()
            return True
        return False

    def say(self, seat: Optional[str], text: str):
        text = clean(text, 160)
        if not text:
            return
        who = "" if seat is None else (self.seats[seat]["name"] if seat in self.seats else "Watching")
        self.chat.append({"n": (self.chat[-1]["n"] + 1) if self.chat else 1, "who": who, "seat": seat, "text": text})
        self.chat = self.chat[-60:]
        self.active = time.time()

    # ------------------------------------------------ what a player sees
    def snapshot(self, seat: str) -> dict:
        pov = seat if seat in ("w", "b") else (self.game.turn() if seat == "both" else "spectator")
        secret = self.game.kind in SECRETS
        if secret and seat == "both" and self.choosing():
            pov = "w" if "w" in self.choosing() else "b"
        v = self.game.view(pov)
        mine = seat == "both" or seat == self.game.turn()
        legal = self.game.legal() if (mine and not self.result and self.ready() and not self.bot_turn()) else []
        fogged = self.game.kind == "fog" and not self.result
        out = {**v, "type": "state", "code": self.code, "mode": self.mode, "variant": self.variant, "you": seat, "game": self.games, "ply": len(self.game.moves),
               "start": self.game.told(pov) if secret else self.game.start_fen, "level": self.level, "ready": self.ready(), "result": self.result,
               "players": {c: {"name": s["name"], "online": self.online(c), "bot": s["kind"] == "bot", "joined": bool(s["token"]) or s["kind"] == "bot", "photo": (s.get("user") or {}).get("photo", ""), **self._elo(s),
                               "score": self.score[self.person(c)] if self.mode != "local" else 0, **({"weight": s["weight"], "host": self.mode == "local" or self.person(c) == "host"} if self.game.kind == "drawback" else {})} for c, s in self.seats.items()},
               "clock": ({"w": max(0, round(self.left("w"))), "b": max(0, round(self.left("b"))), "running": self.running, "inc": self.tc[1], "base": self.tc[0]} if self.clock else None),
               "offer": self.offer, "rematch": sorted(self.rematch), "legal": legal, "chat": self.chat[-40:],
               "taken": self.game.taken if not fogged else {pov: self.game.taken.get(pov, {})}}
        pick = self.pick_left()
        if pick is not None:
            out["pick"] = max(0, round(pick))
        if self.bot_turn() and self.bot_here and seat in ("w", "b"):
            # this browser plays the bot: everything but what the bot itself may not know
            most = max(60.0, min(6000.0, self.left(self.game.turn()) / 25.0)) if self.clock and self.running else None
            cards = self.game.kind == "spell"
            out["think"] = {"level": self.level, "most": most, "view": self.game.bot_view() if fogged or cards or secret else None, **({"at": self.at()} if cards else {})}
        if self.mode == "friend":
            hosts = self.hosts()
            out["hosts"], out["backs"] = hosts, self.backs
            if hosts and seat in ("w", "b"):
                out["undo"] = self._can_take_back(seat, seat in hosts)
        if self.mode == "bot" and self.game.kind == "spell" and seat in ("w", "b"):
            out["undo"] = self._can_take_back(seat)
            if mine and not self.result and not self.choosing():
                out["view"] = self.game.bot_view()          # (for a hint: what this player knows, in the form the page's engine reads)
        return out

    def _elo(self, s) -> dict:
        """The rating beside a name (engine/ratings.py), and what the finished game has done to it."""
        u = s.get("user")
        if s["kind"] == "bot":                             # (interesting only for somebody who has a rating)
            return {"elo": {"elo": RT.bot(self.level, not self.bot_here), "sure": True}} if any((x.get("user") or {}).get("rated") for x in self.seats.values()) else {}
        if not u or not u.get("rated"):
            return {}
        gone = self.elo.get(u["id"]) if self.result else None
        return {"elo": u["elo"], "signed": True, **({"change": gone} if gone else {})}

    def story(self) -> dict:
        """Everything that happened in a finished game with cards, for the analysis. While it is played this stays a secret."""
        if self.game.kind != "spell" or not (self.result or self.game.over):
            raise ValueError("The cards are shown when the game is over.")
        return {"type": "story", "game": self.games, "result": self.result, **self.game.record()}


def _code() -> str:
    while True:
        c = "".join(secrets.choice(ALPHABET) for _ in range(6))
        if c not in ROOMS:
            return c


def create(mode: str, variant: str, tc, color: str, name: str, level: int = 3, owner: Optional[str] = None, most_of_one: int = 0, weights=None) -> Room:
    prune()
    r = Room(mode, variant, tc, color, name, level, weights)
    if owner and most_of_one:
        mine = sorted((x for x in ROOMS.values() if x.owner == owner), key=lambda x: (bool(x.conns), x.active))
        if len(mine) >= most_of_one:
            if mine[0].conns:
                raise ValueError("You have too many games open. Close one first.")
            ROOMS.pop(mine[0].code, None)                  # (the oldest quiet room of the same person makes way)
    if len(ROOMS) >= MAX_ROOMS:
        idle = sorted((x for x in ROOMS.values() if not x.conns), key=lambda x: x.active)
        if not idle:
            raise ValueError("Every table is taken right now. Try again in a few minutes.")
        ROOMS.pop(idle[0].code, None)
    r.owner = owner
    ROOMS[r.code] = r
    return r


def prune():
    """Rooms left alone are closed: a day for a game with a friend, a few hours for the rest, an hour once it is over."""
    now = time.time()
    for code, r in list(ROOMS.items()):
        if r.conns:
            continue
        idle = now - r.active
        if idle > (24 * 3600 if r.mode == "friend" else 6 * 3600) or (r.result and idle > 3600):
            ROOMS.pop(code, None)
