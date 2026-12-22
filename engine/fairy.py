"""A small rules engine for chess variants: other board sizes and shapes, fairy pieces, other ways to win.

A variant is a plain dict (see `Variant`); `Variant(spec)` compiles it, `start(v)` gives the first position,
`legal(v, pos)` the moves, `make(v, pos, move)` the next position and `result(v, pos)` how the game stands.
There is also a search (`best_move`) so a variant can be played against, and the Variant lab
(engine/variantlab.py) uses it to play variants against themselves.

Not here, on purpose: castling and en passant (variants say "no castling"), so every rule is explained in a line.

Squares are numbered y * width + x, with y = 0 the first rank (White's side). A move is (from, to, promotion),
the promotion being a piece letter or "". Pieces are the letters below; white is upper case, black lower case.
"""
from __future__ import annotations

import random
import time
from typing import Dict, List, Optional, Tuple

WHITE, BLACK = 0, 1
MATE = 100000
HOLE = 127

ORTHO = [(1, 0), (-1, 0), (0, 1), (0, -1)]
DIAG = [(1, 1), (1, -1), (-1, 1), (-1, -1)]


def _sym(a: int, b: int) -> List[Tuple[int, int]]:
    out = set()
    for dx, dy in ((a, b), (b, a)):
        for sx in (1, -1):
            for sy in (1, -1):
                out.add((dx * sx, dy * sy))
    return sorted(out)


# letter -> (name, leaps, rides, royal, short description). "Leaps" jump over anything; "rides" slide until blocked.
LIBRARY: Dict[str, dict] = {
    "P": {"name": "Pawn", "pawn": True, "leaps": [], "rides": [], "blurb": "Moves forward, captures diagonally, promotes on the last rank."},
    "N": {"name": "Knight", "leaps": _sym(1, 2), "rides": [], "blurb": "Jumps in an L."},
    "B": {"name": "Bishop", "leaps": [], "rides": DIAG, "blurb": "Slides diagonally."},
    "R": {"name": "Rook", "leaps": [], "rides": ORTHO, "blurb": "Slides along ranks and files."},
    "Q": {"name": "Queen", "leaps": [], "rides": ORTHO + DIAG, "blurb": "Slides any direction."},
    "K": {"name": "King", "leaps": ORTHO + DIAG, "rides": [], "royal": True, "blurb": "One step any direction. Must not be left attacked."},
    "A": {"name": "Archbishop", "leaps": _sym(1, 2), "rides": DIAG, "blurb": "Bishop and knight in one piece."},
    "C": {"name": "Chancellor", "leaps": _sym(1, 2), "rides": ORTHO, "blurb": "Rook and knight in one piece."},
    "Z": {"name": "Amazon", "leaps": _sym(1, 2), "rides": ORTHO + DIAG, "blurb": "Queen and knight in one piece."},
    "H": {"name": "Nightrider", "leaps": [], "rides": _sym(1, 2), "blurb": "Keeps jumping in the same knight direction until blocked."},
    "L": {"name": "Camel", "leaps": _sym(1, 3), "rides": [], "blurb": "Jumps three squares one way and one the other. Always stays on one colour."},
    "E": {"name": "Zebra", "leaps": _sym(2, 3), "rides": [], "blurb": "Jumps three squares one way and two the other."},
    "F": {"name": "Ferz", "leaps": DIAG, "rides": [], "blurb": "One step diagonally."},
    "D": {"name": "Wazir", "leaps": ORTHO, "rides": [], "blurb": "One step along a rank or file."},
    "M": {"name": "Guard", "leaps": ORTHO + DIAG, "rides": [], "blurb": "Steps like a king, but is an ordinary piece you may lose."},
    "Y": {"name": "Alfil", "leaps": [(2, 2), (2, -2), (-2, 2), (-2, -2)], "rides": [], "blurb": "Jumps exactly two squares diagonally."},
    "U": {"name": "Dabbaba", "leaps": [(2, 0), (-2, 0), (0, 2), (0, -2)], "rides": [], "blurb": "Jumps exactly two squares along a rank or file."},
    "V": {"name": "Dragon horse", "leaps": ORTHO, "rides": DIAG, "blurb": "Bishop that can also step one square straight."},
    "G": {"name": "Dragon king", "leaps": DIAG, "rides": ORTHO, "blurb": "Rook that can also step one square diagonally."},
}
FAIRY = [c for c in LIBRARY if c not in "PNBRQK"]
ORDER = "PNBRQKACZHLEFDMYUVG"            # the numbering of piece types


class Variant:
    """A compiled variant. `spec` keys (all but w, h, setup optional):

      name, desc, w, h, holes [[x, y], ...], setup "rnbqkbnr/pppppppp/..." (top rank first, '.' empty, '#' hole),
      win: {mate: True, regicide, hill: [[x, y], ...], race, checks: N, extinct: "letters", bare, giveaway},
      rules: {forced_capture, stalemate: "draw" | "win" | "loss", double_step, promo: "QRBN", max_plies, steps_to_draw}
    """

    def __init__(self, spec: dict):
        self.spec = spec
        self.name = spec.get("name", "Variant")
        self.w, self.h = int(spec["w"]), int(spec["h"])
        self.n = self.w * self.h
        self.holes = {int(y) * self.w + int(x) for x, y in spec.get("holes", [])}
        win = spec.get("win") or {"mate": True}
        self.win = {"mate": bool(win.get("mate", True)), "regicide": bool(win.get("regicide")), "race": bool(win.get("race")),
                    "checks": int(win.get("checks") or 0), "extinct": str(win.get("extinct") or ""), "bare": bool(win.get("bare")),
                    "giveaway": bool(win.get("giveaway")), "hill": {int(y) * self.w + int(x) for x, y in win.get("hill", [])}}
        rules = spec.get("rules") or {}
        self.forced = bool(rules.get("forced_capture"))
        self.stalemate = rules.get("stalemate", "draw")
        self.double = rules.get("double_step", True)
        self.promo = [c for c in rules.get("promo", "QRBN")]
        self.max_plies = int(rules.get("max_plies", 240))
        self.draw_clock = int(rules.get("steps_to_draw", 100))
        # piece types in use
        self.setup_rows = self._parse(spec["setup"])
        for ry, row in enumerate(self.setup_rows):
            for x, ch in enumerate(row):
                if ch == "#":
                    self.holes.add((self.h - 1 - ry) * self.w + x)
        used = {c.upper() for row in self.setup_rows for c in row if c.isalpha()}
        used |= set(self.promo) | {"P"}
        used = {c for c in ORDER if c in used}
        self.letters = sorted(used, key=ORDER.index)
        self.tid = {c: i + 1 for i, c in enumerate(self.letters)}
        self.let = {i + 1: c for i, c in enumerate(self.letters)}
        self.royal_t = self.tid.get("K") if any(c.upper() == "K" for row in self.setup_rows for c in row) else None
        self.pawn_t = self.tid["P"]
        # move tables, from every square
        self.leap_to = {}
        self.ray_to = {}
        for c in self.letters:
            if c == "P":
                continue
            t = self.tid[c]
            L, R = LIBRARY[c]["leaps"], LIBRARY[c]["rides"]
            self.leap_to[t] = [[] for _ in range(self.n)]
            self.ray_to[t] = [[] for _ in range(self.n)]
            for s in range(self.n):
                if s in self.holes:
                    continue
                x, y = s % self.w, s // self.w
                for dx, dy in L:
                    xx, yy = x + dx, y + dy
                    if 0 <= xx < self.w and 0 <= yy < self.h and yy * self.w + xx not in self.holes:
                        self.leap_to[t][s].append(yy * self.w + xx)
                for dx, dy in R:
                    ray, xx, yy = [], x + dx, y + dy
                    while 0 <= xx < self.w and 0 <= yy < self.h and yy * self.w + xx not in self.holes:
                        ray.append(yy * self.w + xx)
                        xx, yy = xx + dx, yy + dy
                    if ray:
                        self.ray_to[t][s].append(ray)
        self.mover_types = [t for t in self.leap_to]
        # pawns: captures and pushes
        self.pawn_cap = [[[] for _ in range(self.n)] for _ in (0, 1)]
        self.pawn_from = [[[] for _ in range(self.n)] for _ in (0, 1)]     # squares a pawn of that colour attacks sq from
        for col in (WHITE, BLACK):
            d = 1 if col == WHITE else -1
            for s in range(self.n):
                x, y = s % self.w, s // self.w
                for dx in (-1, 1):
                    xx, yy = x + dx, y + d
                    if 0 <= xx < self.w and 0 <= yy < self.h and yy * self.w + xx not in self.holes:
                        self.pawn_cap[col][s].append(yy * self.w + xx)
                        self.pawn_from[col][yy * self.w + xx].append(s)
        self.home = {WHITE: 1, BLACK: self.h - 2}
        self.last = {WHITE: self.h - 1, BLACK: 0}
        # values (pawns = 1), for the search and for balancing
        self.value = {t: self._value(self.let[t]) for t in self.let}
        rnd = random.Random(7)
        self.zob = [[[rnd.getrandbits(62) for _ in range(self.n)] for _ in range(len(self.letters) + 1)] for _ in (0, 1)]
        self.zturn = rnd.getrandbits(62)
        # a little centralisation: distance to the middle of the board
        cx, cy = (self.w - 1) / 2.0, (self.h - 1) / 2.0
        self.centre = [max(0.0, 1.0 - (abs(s % self.w - cx) + abs(s // self.w - cy)) / (cx + cy + 1e-9)) for s in range(self.n)]

    # ------------------------------------------------------------ setup
    def _parse(self, text: str) -> List[str]:
        rows = text.split("/")
        if len(rows) != self.h or any(len(r) != self.w for r in rows):
            raise ValueError(f"setup must be {self.w} x {self.h}: {text!r}")
        return rows

    def _value(self, c: str) -> float:
        if c == "P":
            return 1.0
        if c == "K":
            return 0.0
        # average number of squares reached on an empty board of this size, with a weight for sliders and one for jumpers
        t = self.tid[c]
        total = 0.0
        cells = [s for s in range(self.n) if s not in self.holes]
        for s in cells:
            total += 0.55 * len(self.leap_to[t][s]) + 0.4 * sum(min(len(r), 7) for r in self.ray_to[t][s])
        v = total / max(1, len(cells))
        if LIBRARY[c]["leaps"] and LIBRARY[c]["rides"]:
            v *= 1.12                                      # a piece that does both is worth more than the two parts
        return round(max(0.8, v), 2)


class Pos:
    __slots__ = ("b", "turn", "r", "checks", "clock", "h", "prev", "ply", "last", "moved")

    def __init__(self):
        self.prev = None
        self.last = None


def start(v: Variant) -> Pos:
    p = Pos()
    p.b = [0] * v.n
    p.r = [-1, -1]
    rows = v.setup_rows
    for ry, row in enumerate(rows):
        y = v.h - 1 - ry
        for x, ch in enumerate(row):
            s = y * v.w + x
            if ch == "#":
                p.b[s] = HOLE
            elif ch != ".":
                t = v.tid[ch.upper()]
                col = WHITE if ch.isupper() else BLACK
                p.b[s] = t if col == WHITE else -t
                if t == v.royal_t:
                    p.r[col] = s
    p.turn, p.checks, p.clock, p.ply = WHITE, [0, 0], 0, 0
    p.h = _hash(v, p)
    return p


def _hash(v: Variant, p: Pos) -> int:
    h = v.zturn if p.turn else 0
    for s, c in enumerate(p.b):
        if c and c != HOLE:
            h ^= v.zob[WHITE if c > 0 else BLACK][abs(c)][s]
    return h


# ------------------------------------------------------------ attacks and moves
def attacked(v: Variant, b: List[int], sq: int, by: int) -> bool:
    sign = 1 if by == WHITE else -1
    for t in v.mover_types:
        code = t * sign
        for s2 in v.leap_to[t][sq]:
            if b[s2] == code:
                return True
        for ray in v.ray_to[t][sq]:
            for s2 in ray:
                c = b[s2]
                if c:
                    if c == code:
                        return True
                    break
    pc = v.pawn_t * sign
    for s2 in v.pawn_from[by][sq]:
        if b[s2] == pc:
            return True
    return False


def in_check(v: Variant, p: Pos, color: int) -> bool:
    r = p.r[color]
    return r >= 0 and attacked(v, p.b, r, 1 - color)


def pseudo(v: Variant, p: Pos, caps_only: bool = False) -> List[tuple]:
    b, us = p.b, p.turn
    sign = 1 if us == WHITE else -1
    out = []
    w = v.w
    for s, c in enumerate(b):
        if c * sign <= 0 or c == HOLE:
            continue
        t = abs(c)
        if t == v.pawn_t:
            y = s // w
            d = w if us == WHITE else -w
            last = v.last[us]
            for s2 in v.pawn_cap[us][s]:
                e = b[s2]
                if e != HOLE and e * sign < 0:
                    if s2 // w == last:
                        out.extend((s, s2, pr) for pr in v.promo)
                    else:
                        out.append((s, s2, ""))
            if not caps_only:
                s2 = s + d
                if 0 <= s2 < v.n and b[s2] == 0:
                    if s2 // w == last:
                        out.extend((s, s2, pr) for pr in v.promo)
                    else:
                        out.append((s, s2, ""))
                        if v.double and y == v.home[us]:
                            s3 = s2 + d
                            if 0 <= s3 < v.n and b[s3] == 0:
                                out.append((s, s3, ""))
            continue
        for s2 in v.leap_to[t][s]:
            e = b[s2]
            if e == 0:
                if not caps_only:
                    out.append((s, s2, ""))
            elif e != HOLE and e * sign < 0:
                out.append((s, s2, ""))
        for ray in v.ray_to[t][s]:
            for s2 in ray:
                e = b[s2]
                if e == 0:
                    if not caps_only:
                        out.append((s, s2, ""))
                else:
                    if e != HOLE and e * sign < 0:
                        out.append((s, s2, ""))
                    break
    return out


def make(v: Variant, p: Pos, m: tuple) -> Pos:
    frm, to, pr = m
    q = Pos()
    b = p.b[:]
    us = p.turn
    c = b[frm]
    cap = b[to]
    h = p.h ^ v.zturn
    zc = v.zob[us]
    ze = v.zob[1 - us]
    t = abs(c)
    h ^= zc[t][frm]
    if cap:
        h ^= ze[abs(cap)][to]
    b[frm] = 0
    if pr:
        nt = v.tid[pr]
        b[to] = nt if us == WHITE else -nt
        h ^= zc[nt][to]
    else:
        b[to] = c
        h ^= zc[t][to]
    q.b, q.turn, q.h, q.ply, q.prev, q.last = b, 1 - us, h, p.ply + 1, p, m
    q.r = p.r[:]
    if t == v.royal_t:
        q.r[us] = to
    if cap and abs(cap) == v.royal_t:
        q.r[1 - us] = -1
    q.clock = 0 if (cap or t == v.pawn_t) else p.clock + 1
    q.checks = p.checks
    q.moved = cap != 0
    if v.win["checks"] and q.r[1 - us] >= 0 and attacked(v, b, q.r[1 - us], us):
        q.checks = p.checks[:]
        q.checks[us] += 1
    return q


def legal(v: Variant, p: Pos) -> List[tuple]:
    mv = pseudo(v, p)
    us = p.turn
    if v.royal_t is not None and not v.win["regicide"]:
        out = []
        r = p.r[us]
        for m in mv:
            if r < 0:
                out.append(m)
                continue
            b = p.b
            frm, to, _ = m
            rs = to if frm == r else r
            # make on a scratch copy: restore afterwards
            old_f, old_t = b[frm], b[to]
            b[to] = b[frm] if not m[2] else (v.tid[m[2]] * (1 if us == WHITE else -1))
            b[frm] = 0
            ok = not attacked(v, b, rs, 1 - us)
            b[frm], b[to] = old_f, old_t
            if ok:
                out.append(m)
    else:
        out = mv
    if v.forced:
        caps = [m for m in out if p.b[m[1]] != 0]
        if caps:
            return caps
    return out


def won_now(v: Variant, p: Pos) -> Optional[int]:
    """The colour that has just won by the move that led to `p`, if any (before looking at stalemate)."""
    if p.last is None:
        return None
    mover = 1 - p.turn
    w = v.win
    to = p.last[1]
    if w["regicide"] and p.r[1 - mover] < 0 and v.royal_t is not None:
        return mover
    if v.royal_t is not None and p.r[mover] >= 0:
        if to in w["hill"] and p.r[mover] == to:
            return mover
        if w["race"] and p.r[mover] == to and to // v.w == v.last[mover]:
            return mover
    if w["checks"] and p.checks[mover] >= w["checks"]:
        return mover
    if w["extinct"] or w["bare"] or w["giveaway"]:
        sign = 1 if p.turn == WHITE else -1         # the side that just lost material
        mine = [abs(c) for c in p.b if c * sign > 0 and c != HOLE]
        if w["giveaway"] and not mine:
            return p.turn                            # lost every piece: that side wins
        if w["bare"] and mine and all(t == v.royal_t for t in mine):
            return mover
        for ch in w["extinct"]:
            if ch in v.tid and v.tid[ch] not in mine:
                return mover
    return None


def result(v: Variant, p: Pos, moves: Optional[List[tuple]] = None) -> Optional[dict]:
    """None while the game goes on, else {"winner": 0 | 1 | None, "why": text}."""
    w = won_now(v, p)
    if w is not None:
        why = {"regicide": "the king was taken", "race": "reached the far rank", "hill": "reached the hill",
               "checks": "gave the last check", "extinct": "wiped out a piece type", "bare": "left only the king", "giveaway": "gave everything away"}
        key = next((k for k in ("regicide", "hill", "race", "checks", "extinct", "bare", "giveaway") if v.win[k]), "")
        if v.win["regicide"] and p.r[p.turn] < 0:
            key = "regicide"
        elif v.win["hill"] and p.last and p.last[1] in v.win["hill"]:
            key = "hill"
        elif v.win["race"] and p.last and p.last[1] // v.w == v.last[w]:
            key = "race"
        return {"winner": w, "why": why.get(key, "won")}
    if moves is None:
        moves = legal(v, p)
    if not moves:
        chk = in_check(v, p, p.turn)
        if chk and v.win["mate"]:
            return {"winner": 1 - p.turn, "why": "checkmate"}
        if v.win["giveaway"] and not any(c * (1 if p.turn == WHITE else -1) > 0 for c in p.b if c != HOLE):
            return {"winner": p.turn, "why": "gave everything away"}
        rule = v.stalemate if not chk else "loss"
        if rule == "win":
            return {"winner": p.turn, "why": "stalemate wins"}
        if rule == "loss":
            return {"winner": 1 - p.turn, "why": "no moves"}
        return {"winner": None, "why": "stalemate"}
    if p.clock >= v.draw_clock:
        return {"winner": None, "why": "no progress"}
    q, n = p.prev, 0
    while q is not None and n < p.clock:
        if q.h == p.h:
            n += 100                                   # repeated once: the engine counts that as a draw
            return {"winner": None, "why": "repetition"}
        q = q.prev
        n += 1
    if p.ply >= v.max_plies:
        return {"winner": None, "why": "move limit"}
    return None


# ------------------------------------------------------------ evaluation and search
def evaluate(v: Variant, p: Pos) -> float:
    """Score for the side to move, in pawns."""
    b = p.b
    sc = 0.0
    val, cen, w = v.value, v.centre, v.w
    pt = v.pawn_t
    for s, c in enumerate(b):
        if not c or c == HOLE:
            continue
        t = abs(c)
        y = s // w
        if c > 0:
            x = val[t] + cen[s] * (0.12 if t != pt else 0.05)
            if t == pt:
                x += 0.06 * (y - 1)
            sc += x
        else:
            x = val[t] + cen[s] * (0.12 if t != pt else 0.05)
            if t == pt:
                x += 0.06 * (v.h - 2 - y)
            sc -= x
    win = v.win
    if win["giveaway"]:
        sc = -sc                                   # the aim is to lose everything: material counts the other way round
    # win-condition terms
    if v.royal_t is not None:
        for col in (WHITE, BLACK):
            r = p.r[col]
            if r < 0:
                continue
            sgn = 1 if col == WHITE else -1
            x, y = r % w, r // w
            if win["hill"]:
                d = min(max(abs(x - hx % w), abs(y - hx // w)) for hx in win["hill"])
                sc += sgn * (0.5 - 0.12 * d) * 2.0
            if win["race"]:
                prog = y if col == WHITE else v.h - 1 - y
                sc += sgn * 0.35 * prog
            if win["checks"]:
                sc += sgn * 1.2 * p.checks[col]
            if win["mate"] and not win["hill"] and not win["race"]:
                # a king near the middle is exposed early, but wanted late: leave it to the material
                pass
    return sc if p.turn == WHITE else -sc


class Searcher:
    def __init__(self, v: Variant, rng: Optional[random.Random] = None):
        self.v = v
        self.tt: Dict[int, tuple] = {}
        self.killers: List[List[Optional[tuple]]] = [[None, None] for _ in range(64)]
        self.nodes = 0
        self.deadline = 0.0
        self.stop = False
        self.rng = rng or random.Random()

    def order(self, p: Pos, moves: List[tuple], ttm, ply: int) -> List[tuple]:
        v, b = self.v, p.b
        val = v.value
        k = self.killers[ply] if ply < 64 else (None, None)

        def key(m):
            if m == ttm:
                return -1000
            cap = b[m[1]]
            if cap:
                return -(val.get(abs(cap), 1) * 10 - val.get(abs(b[m[0]]), 1))
            if m[2]:
                return -50
            if m == k[0] or m == k[1]:
                return -5
            return 0
        return sorted(moves, key=key)

    def q(self, p: Pos, alpha: float, beta: float, ply: int, depth: int) -> float:
        self.nodes += 1
        v = self.v
        stand = evaluate(v, p)
        if depth <= 0:
            return stand
        if stand >= beta:
            return stand
        if stand > alpha:
            alpha = stand
        moves = [m for m in pseudo(v, p, caps_only=True)]
        if not moves:
            return stand
        val = v.value
        moves.sort(key=lambda m: -(val.get(abs(p.b[m[1]]), 1) * 10 - val.get(abs(p.b[m[0]]), 1)))
        us = p.turn
        for m in moves:
            q = make(v, p, m)
            if v.royal_t is not None and not v.win["regicide"] and q.r[us] >= 0 and attacked(v, q.b, q.r[us], 1 - us):
                continue
            w = won_now(v, q)
            if w is not None:
                return MATE - ply
            s = -self.q(q, -beta, -alpha, ply + 1, depth - 1)
            if s >= beta:
                return s
            if s > alpha:
                alpha = s
        return alpha

    def search(self, p: Pos, depth: int, alpha: float, beta: float, ply: int) -> float:
        v = self.v
        self.nodes += 1
        if (self.nodes & 255) == 0 and time.time() > self.deadline:
            self.stop = True
        if self.stop:
            return 0.0
        key = p.h
        if ply > 0:
            # repetition or a drawn clock inside the search counts as 0
            q, n = p.prev, 0
            while q is not None and n < p.clock:
                if q.h == key:
                    return 0.0
                q = q.prev
                n += 1
            if p.clock >= v.draw_clock:
                return 0.0
        ent = self.tt.get(key)
        ttm = None
        if ent:
            ttm = ent[3]
            if ent[0] >= depth and ply > 0:
                if ent[2] == 0:
                    return ent[1]
                if ent[2] == 1 and ent[1] >= beta:
                    return ent[1]
                if ent[2] == 2 and ent[1] <= alpha:
                    return ent[1]
        if depth <= 0:
            return self.q(p, alpha, beta, ply, 4)
        moves = legal(v, p)
        if not moves:
            r = result(v, p, moves)
            if r["winner"] is None:
                return 0.0
            return -(MATE - ply) if r["winner"] != p.turn else (MATE - ply)
        best, bm, a0 = -MATE - 1, None, alpha
        for m in self.order(p, moves, ttm, ply):
            q = make(v, p, m)
            w = won_now(v, q)
            if w is not None:
                s = MATE - ply - 1
            else:
                s = -self.search(q, depth - 1, -beta, -alpha, ply + 1)
            if self.stop:
                return 0.0
            if s > best:
                best, bm = s, m
                if s > alpha:
                    alpha = s
                    if alpha >= beta:
                        if not p.b[m[1]] and ply < 64:
                            k = self.killers[ply]
                            if k[0] != m:
                                k[1], k[0] = k[0], m
                        break
        self.tt[key] = (depth, best, 0 if a0 < best < beta else (1 if best >= beta else 2), bm)
        return best

    def best(self, p: Pos, max_depth: int = 3, seconds: float = 1.0, noise: float = 0.0):
        """(move, score, depth reached). `noise` picks among near-best root moves, for varied self-play."""
        v = self.v
        moves = legal(v, p)
        if not moves:
            return None, 0.0, 0
        if len(moves) == 1:
            return moves[0], 0.0, 0
        self.deadline = time.time() + seconds
        self.stop = False
        self.nodes = 0
        if len(self.tt) > 400000:
            self.tt.clear()
        best_move, best_score, reached = moves[0], 0.0, 0
        scores: Dict[tuple, float] = {}
        for d in range(1, max_depth + 1):
            alpha, beta = -MATE - 1, MATE + 1
            cur_best, cur_score = None, -MATE - 1
            row: Dict[tuple, float] = {}
            ttm = self.tt.get(p.h, (0, 0, 0, None))[3]
            for m in self.order(p, moves, best_move if d > 1 else ttm, 0):
                q = make(v, p, m)
                w = won_now(v, q)
                if w is not None:
                    s = MATE
                else:
                    s = -self.search(q, d - 1, -beta, -max(alpha, cur_score - (noise if noise else 0)), 1)
                if self.stop:
                    break
                row[m] = s
                if s > cur_score:
                    cur_best, cur_score = m, s
            if self.stop:
                break
            best_move, best_score, reached, scores = cur_best, cur_score, d, row
            if abs(best_score) > MATE - 100:
                break
        if noise and scores:
            ok = [m for m, s in scores.items() if s >= best_score - noise]
            best_move = self.rng.choice(ok)
            best_score = scores[best_move]
        return best_move, best_score, reached


def _rank(self: "Searcher", p: Pos, max_depth: int = 4, seconds: float = 1.0, n: int = 3):
    """The best `n` moves with their scores (for the side to move, in pawns; mate scores near +-MATE) and the depth
    reached: [(move, score)], depth. Used to analyse a position (the page's eval bar, hints and move labels). Only the
    top n moves are searched with an exact score; the others are cut off at the n-th best."""
    v = self.v
    moves = legal(v, p)
    if not moves:
        return [], 0
    if len(moves) == 1:
        return [(moves[0], evaluate(v, p))], 0
    self.deadline = time.time() + seconds
    self.stop = False
    self.nodes = 0
    if len(self.tt) > 400000:
        self.tt.clear()
    ranked: List[Tuple[tuple, float]] = []
    reached = 0
    for d in range(1, max_depth + 1):
        row: List[Tuple[tuple, float]] = []
        order = [m for m, _ in ranked] + [m for m in moves if m not in {x for x, _ in ranked}] if ranked else self.order(p, moves, None, 0)
        for m in order:
            q = make(v, p, m)
            if won_now(v, q) is not None:
                s = MATE - 1
            else:
                floor = row[n - 1][1] - 0.01 if len(row) >= n else -MATE - 1
                s = -self.search(q, d - 1, -(MATE + 1), -floor, 1)
            if self.stop:
                break
            row.append((m, s))
            row.sort(key=lambda t: -t[1])
        if self.stop:
            break
        ranked, reached = row, d
        if ranked and abs(ranked[0][1]) > MATE - 100:
            break
    return ranked[:n], reached


Searcher.rank = _rank


def best_move(v: Variant, p: Pos, seconds: float = 1.5, depth: int = 6, searcher: Optional[Searcher] = None):
    s = searcher or Searcher(v)
    return s.best(p, depth, seconds)


# ------------------------------------------------------------ helpers for the page
def square_name(v: Variant, s: int) -> str:
    return "abcdefghijklmnop"[s % v.w] + str(s // v.w + 1)


def describe(v: Variant, p: Pos, m: tuple) -> str:
    """A short readable move: piece letter, from, to, capture, promotion."""
    c = p.b[m[0]]
    cap = p.b[m[1]]
    t = v.let[abs(c)]
    s = ("" if t == "P" else t) + square_name(v, m[0]) + ("x" if cap else "-") + square_name(v, m[1]) + ("=" + m[2] if m[2] else "")
    q = make(v, p, m)
    if in_check(v, q, q.turn):
        s += "+"
    return s


def view(v: Variant, p: Pos) -> dict:
    """What the page needs: the board, whose turn, the legal moves, the result."""
    rows = []
    for y in range(v.h - 1, -1, -1):
        row = []
        for x in range(v.w):
            c = p.b[y * v.w + x]
            row.append("#" if c == HOLE else "" if c == 0 else ("w" if c > 0 else "b") + v.let[abs(c)])
        rows.append(row)
    mv = legal(v, p)
    res = result(v, p, mv)
    return {"rows": rows, "turn": "w" if p.turn == WHITE else "b", "check": in_check(v, p, p.turn), "ply": p.ply,
            "legal": [[a, b2, pr] for a, b2, pr in mv], "result": res, "checks": list(p.checks),
            "last": list(p.last[:2]) if p.last else None}


def replay(v: Variant, moves: List[list]) -> Pos:
    p = start(v)
    for m in moves:
        mv = (int(m[0]), int(m[1]), m[2] if len(m) > 2 and m[2] else "")
        if mv not in legal(v, p):
            raise ValueError("illegal move in the list")
        p = make(v, p, mv)
    return p
