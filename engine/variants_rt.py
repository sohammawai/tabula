"""The rules of every variant Tabula plays online and against its bots (the Play page, static/online/).

One interface for all of them: Game(variant) -> legal moves (UCI strings; a drop is "N@e4"; a Duck Chess turn is
"e2e4,d5": the move, then the duck's square), push(move), view(for_colour) -> what that player may see, result().

  python-chess's own rules: standard, Chess960, No castling, Blindfold, Crazyhouse, Three-check, King of the Hill,
    Racing Kings, Atomic, Horde, Giveaway (antichess)
  python-chess with a few moves more: Torpedo (pawns may always step two), Sideways pawns, Capture anything
  capture-the-king rules of our own: Duck chess, Fog of war (no check; take the king to win)
  engine/fairy.py's pieces: Chaturanga (counsellor and elephant)

This is the referee, for every game (engine/online.py). Bots and analysis: Fairy-Stockfish or Stockfish where they know the
rules (engine/play_server.py), and static/online/vengine.js in the browser for everything. That engine has these rules
written a second time, on purpose: the tests play random games through both and compare every position.
"""
from __future__ import annotations

import random
from typing import Dict, List, Optional

import chess
import chess.variant

B = chess


# ---------------------------------------------------------------- boards with a few moves more
class _Extra(chess.Board):
    """A board whose extra moves come from extra_moves(); legality is checked by playing the move and looking."""
    def extra_moves(self):
        return iter(())

    def generate_pseudo_legal_moves(self, from_mask=chess.BB_ALL, to_mask=chess.BB_ALL):
        yield from super().generate_pseudo_legal_moves(from_mask, to_mask)
        for m in self.extra_moves():
            if chess.BB_SQUARES[m.from_square] & from_mask and chess.BB_SQUARES[m.to_square] & to_mask:
                yield m

    def generate_legal_moves(self, from_mask=chess.BB_ALL, to_mask=chess.BB_ALL):
        if self.is_variant_end():
            return
        for m in self.generate_pseudo_legal_moves(from_mask, to_mask):
            self.push(m)
            bad = self.was_into_check()
            self.pop()
            if not bad:
                yield m


class TorpedoBoard(_Extra):
    """Pawns may move two squares forward from any rank (en passant applies)."""
    uci_variant = "torpedo"

    def extra_moves(self):
        step = 8 if self.turn == chess.WHITE else -8
        home = 1 if self.turn == chess.WHITE else 6
        for sq in chess.scan_reversed(self.pawns & self.occupied_co[self.turn]):
            if chess.square_rank(sq) == home:
                continue
            mid, to = sq + step, sq + 2 * step
            if not 0 <= to < 64 or self.piece_at(mid) or self.piece_at(to):
                continue
            if chess.square_rank(to) in (0, 7):
                for pt in (chess.QUEEN, chess.ROOK, chess.BISHOP, chess.KNIGHT):
                    yield chess.Move(sq, to, pt)
            else:
                yield chess.Move(sq, to)
        # en passant on the ranks where normal chess has none (python-chess gives the usual one)
        if self.ep_square is not None and not chess.BB_SQUARES[self.ep_square] & self.occupied:
            who = self.pawns & self.occupied_co[self.turn] & chess.BB_PAWN_ATTACKS[not self.turn][self.ep_square]
            for sq in chess.scan_reversed(who & ~chess.BB_RANKS[4 if self.turn else 3]):
                yield chess.Move(sq, self.ep_square)

    def push(self, move):
        pawn = self.piece_type_at(move.from_square) == chess.PAWN
        super().push(move)
        if pawn and not move.promotion and abs(move.to_square - move.from_square) == 16 and self.ep_square is None:
            self.ep_square = (move.from_square + move.to_square) // 2


class SidewaysBoard(_Extra):
    """Pawns may also step one square sideways, without capturing."""
    uci_variant = "sideways"

    def extra_moves(self):
        for sq in chess.scan_reversed(self.pawns & self.occupied_co[self.turn]):
            f = chess.square_file(sq)
            for df in (-1, 1):
                if 0 <= f + df < 8 and not self.piece_at(sq + df):
                    yield chess.Move(sq, sq + df)


class CaptureAnythingBoard(_Extra):
    """Every piece, the king included, may capture its own side's pieces as well (never a king)."""
    uci_variant = "captureanything"

    def extra_moves(self):
        own = self.occupied_co[self.turn] & ~self.kings
        for sq in chess.scan_reversed(self.occupied_co[self.turn]):
            p = self.piece_type_at(sq)
            targets = (chess.BB_PAWN_ATTACKS[self.turn][sq] if p == chess.PAWN else self.attacks_mask(sq)) & own
            for t in chess.scan_reversed(targets):
                if p == chess.PAWN and chess.square_rank(t) in (0, 7):
                    for pt in (chess.QUEEN, chess.ROOK, chess.BISHOP, chess.KNIGHT):
                        yield chess.Move(sq, t, pt)
                else:
                    yield chess.Move(sq, t)

    def push(self, move):
        # (python-chess reads "king onto its own rook" as castling: take the piece off first, keep the state for pop)
        if move and self.piece_type_at(move.from_square) == chess.KING and self.occupied_co[self.turn] & chess.BB_SQUARES[move.to_square] \
                and chess.square_distance(move.from_square, move.to_square) == 1:
            state = chess._BoardState(self)
            self._remove_piece_at(move.to_square)
            super().push(move)
            self._stack[-1] = state
        else:
            super().push(move)


# ---------------------------------------------------------------- the variants
V: Dict[str, dict] = {}


def _add(vid, name, group, desc, **kw):
    V[vid] = {"id": vid, "name": name, "group": group, "desc": desc, **kw}


_add("standard", "Standard", "Classic", "Normal chess.", cls=chess.Board, uci="chess")
_add("chess960", "Chess960", "Popular", "Fischer random: the back rank is shuffled (the same for both sides). Castle by moving your king onto your rook.", cls=chess.Board, uci="chess", c960=True)
_add("crazyhouse", "Crazyhouse", "Popular", "Pieces you capture change sides and join your hand: on your turn you may drop one onto any empty square instead of moving.", cls=chess.variant.CrazyhouseBoard, uci="crazyhouse", drops=True)
_add("3check", "3-Check", "Popular", "Normal chess, but giving check three times also wins.", cls=chess.variant.ThreeCheckBoard, uci="3check", checks=True)
_add("koth", "King of the Hill", "Popular", "Normal chess, and one more way to win: bring your king to one of the four centre squares.", cls=chess.variant.KingOfTheHillBoard, uci="kingofthehill", hill=True)
_add("duck", "Duck Chess", "Popular", "After every move you must place the duck on another empty square. Nothing can pass through or land on it (knights jump it). There is no check: take the king to win. Being stalemated wins.", kind="duck")
_add("fog", "Fog of War", "Popular", "You only see the squares your pieces can move to. There is no check: take the king to win.", kind="fog")
_add("atomic", "Atomic", "Popular", "Every capture explodes: the capturing piece and all pieces next to it (pawns excepted) are destroyed. Blow up the enemy king to win.", cls=chess.variant.AtomicBoard, uci="atomic")
_add("racing", "Racing Kings", "More", "No checks are ever allowed. Race your king to the 8th rank; if Black can reach it on the very next move, it's a draw.", cls=chess.variant.RacingKingsBoard, uci="racingkings", race=True)
_add("horde", "Horde", "More", "White has 36 pawns and no king. Black wins by capturing every white piece; White wins by checkmate.", cls=chess.variant.HordeBoard, uci="horde")
_add("giveaway", "Giveaway", "More", "Lose everything to win. Captures are forced, the king is an ordinary piece, and you win when you have no pieces or no moves left.", cls=chess.variant.AntichessBoard, uci="antichess")
_add("torpedo", "Torpedo", "More", "Pawns can always move one or two squares forward, from any rank. En passant applies.", cls=TorpedoBoard)
_add("sideways", "Sideways Pawns", "More", "Pawns may also step one square left or right (without capturing).", cls=SidewaysBoard)
_add("captureany", "Capture Anything", "More", "Any piece may capture your own pieces as well as the enemy's, never a king. Clear your own way, or open a line in one move.", cls=CaptureAnythingBoard)
_add("nocastle", "No Castling", "More", "Normal chess without castling.", cls=chess.Board, uci="chess", fen="rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w - - 0 1")
_add("blindfold", "Blindfold", "More", "Normal chess, played without seeing the pieces: follow the moves in your head. (The move list and last move stay visible.)", cls=chess.Board, uci="chess", blind=True)
_add("chaturanga", "Chaturanga", "More", "The ancestor of chess. The counsellor steps one square diagonally, the elephant jumps exactly two, pawns only ever step one square, and nobody castles.", kind="fairy")

ORDER = ["standard", "chess960", "crazyhouse", "3check", "koth", "duck", "fog", "atomic", "racing", "horde", "giveaway", "torpedo", "sideways", "captureany", "nocastle", "blindfold", "chaturanga"]


def catalog() -> List[dict]:
    out = []
    for vid in ORDER:
        d = V[vid]
        out.append({k: d.get(k) for k in ("id", "name", "group", "desc")} | {"drops": bool(d.get("drops")), "duck": d.get("kind") == "duck",
                    "fog": d.get("kind") == "fog", "blind": bool(d.get("blind")), "checks": bool(d.get("checks")), "hill": bool(d.get("hill")),
                    "race": bool(d.get("race")), "promote": "QRBNK" if vid == "giveaway" else ("F" if vid == "chaturanga" else "QRBN")})
    return out


CHATURANGA_SPEC = {"name": "Chaturanga", "w": 8, "h": 8, "setup": "rnykfynr/pppppppp/......../......../......../......../PPPPPPPP/RNYKFYNR",
                   "win": {"mate": True}, "rules": {"double_step": False, "promo": "F", "stalemate": "draw", "max_plies": 800, "steps_to_draw": 100}}


# ---------------------------------------------------------------- one game
class Game:
    def __init__(self, vid: str, start_fen: Optional[str] = None):
        if vid not in V:
            raise ValueError("unknown variant")
        self.vid, self.d = vid, V[vid]
        self.kind = self.d.get("kind", "pc")
        self.moves: List[str] = []
        self.sans: List[str] = []
        self.over = None
        self.duck: Optional[int] = None
        self.taken = {"w": {}, "b": {}}                       # what each side has captured (piece letters)
        self.lifted = False                                   # Fog of war: the game has ended off the board (resigned, time): show everything
        if self.kind == "fairy":
            from engine import fairy as FY
            self.FY = FY
            self.fv = FY.Variant(CHATURANGA_SPEC)
            self.fp = FY.start(self.fv)
            self.seen = {self.fp.h: 1}
            self.start_fen = None
            return
        if self.d.get("c960"):
            self.b = chess.Board(start_fen, chess960=True) if start_fen else chess.Board.from_chess960_pos(random.randrange(960))
        elif self.kind in ("duck", "fog"):
            self.b = chess.Board(start_fen) if start_fen else chess.Board()
        else:
            cls = self.d["cls"]
            self.b = cls(start_fen or self.d.get("fen") or cls.starting_fen)
        self.start_fen = self.b.fen()
        self.seen = {self._key(): 1}

    # ------------------------------------------------ whose turn, the moves
    def turn(self) -> str:
        if self.kind == "fairy":
            return "w" if self.fp.turn == self.FY.WHITE else "b"
        return "w" if self.b.turn else "b"

    def _kc_moves(self) -> List[chess.Move]:
        """Duck chess and Fog of war: every move by the piece rules, check ignored; castling only needs empty squares."""
        b = self.b
        if self.kind == "duck" and self.duck is not None:
            t = b.copy(stack=False)
            t.set_piece_at(self.duck, chess.Piece(chess.KNIGHT, b.turn))       # a blocker of the mover's own: nothing lands on it
            ms = [m for m in t.generate_pseudo_legal_moves() if m.from_square != self.duck and not t.is_castling(m)]
            occ = t.occupied
        else:
            ms = [m for m in b.generate_pseudo_legal_moves() if not b.is_castling(m)]
            occ = b.occupied
        k = b.king(b.turn)
        if k is not None and chess.square_file(k) == 4 and chess.square_rank(k) == (0 if b.turn else 7):
            r = chess.square_rank(k)
            for side, rook_f, between, to_f in (("K", 7, (5, 6), 6), ("Q", 0, (1, 2, 3), 2)):
                if not b.has_kingside_castling_rights(b.turn) if side == "K" else not b.has_queenside_castling_rights(b.turn):
                    continue
                if any(occ & chess.BB_SQUARES[chess.square(f, r)] for f in between):
                    continue
                ms.append(chess.Move(k, chess.square(to_f, r)))
        return ms

    def legal(self) -> List[str]:
        if self.over:
            return []
        if self.kind == "fairy":
            return [self._fz(m) for m in self.FY.legal(self.fv, self.fp)]
        if self.kind in ("duck", "fog"):
            return [m.uci() for m in self._kc_moves()]
        return [m.uci() for m in self.b.legal_moves]

    def _fz(self, m) -> str:
        return chess.square_name(m[0]) + chess.square_name(m[1]) + (m[2].lower() if m[2] else "")

    def duck_squares(self, move: str) -> List[str]:
        """Where the duck may go after this move: any empty square but the one it is on."""
        b = self.b.copy(stack=False)
        b.push(chess.Move.from_uci(move))
        return [chess.square_name(s) for s in chess.SQUARES if not b.piece_at(s) and s != self.duck]

    def push(self, u: str):
        if self.over:
            raise ValueError("the game is over")
        if self.kind == "fairy":
            leg = {self._fz(m): m for m in self.FY.legal(self.fv, self.fp)}
            if u not in leg:
                raise ValueError("illegal move")
            m = leg[u]
            san = self._fairy_san(m, leg.values())
            mover = self.turn()
            self.fp = self.FY.make(self.fv, self.fp, m)
            self.moves.append(u)
            p = self.fp
            check, stuck = self.FY.in_check(self.fv, p, p.turn), not self.FY.legal(self.fv, p)
            self.sans.append(san + ("#" if check and stuck else "+" if check else ""))
            self.seen[p.h] = self.seen.get(p.h, 0) + 1
            if stuck:
                self.over = {"winner": mover, "why": "checkmate"} if check else {"winner": None, "why": "stalemate"}
            elif sum(1 for c in p.b if c) == 2:
                self.over = {"winner": None, "why": "not enough material"}
            elif self.seen[p.h] >= 3:
                self.over = {"winner": None, "why": "threefold repetition"}
            elif p.clock >= 100:
                self.over = {"winner": None, "why": "fifty moves"}
            return
        duck_to = None
        mu = u
        if self.kind == "duck":
            if "," not in u:
                raise ValueError("place the duck too")
            mu, dsq = u.split(",", 1)
            duck_to = chess.parse_square(dsq)
        try:
            mv = chess.Move.from_uci(mu)
        except ValueError:
            raise ValueError("not a move")
        legal = self._kc_moves() if self.kind in ("duck", "fog") else list(self.b.legal_moves)
        if mv not in legal:
            # a promotion sent without its piece: a queen
            q = chess.Move(mv.from_square, mv.to_square, chess.QUEEN)
            if q in legal:
                mv = q
            else:
                raise ValueError("illegal move")
        b = self.b
        victim = b.piece_at(mv.to_square)
        captured_king = victim is not None and victim.piece_type == chess.KING and victim.color != b.turn
        if victim is None and b.is_en_passant(mv):
            victim = chess.Piece(chess.PAWN, not b.turn)
        if victim is not None and victim.color != b.turn:
            t = self.taken["w" if b.turn else "b"]
            t[victim.symbol().upper()] = t.get(victim.symbol().upper(), 0) + 1
        san = self._san(mv)
        mover = b.turn
        if self.kind == "duck":
            after = b.copy(stack=False); after.push(mv)
            if after.piece_at(duck_to) or duck_to == self.duck:
                raise ValueError("the duck must go to another empty square")
        b.push(mv)
        if self.kind == "duck":
            self.duck = duck_to
            san += "@" + chess.square_name(duck_to)
        self.moves.append(u); self.sans.append(san)
        self._judge(mover, captured_king)
        if san.endswith("#") and self.over and self.over["winner"] != ("w" if mover else "b"):
            self.sans[-1] = san[:-1]                            # (python-chess marks any end that way, also Black missing the race)

    def _fairy_san(self, m, legal) -> str:
        """Chaturanga: F the counsellor, A the elephant (alfil)."""
        b = self.fp.b
        kind = {"P": "", "Y": "A"}.get(self.fv.let[abs(b[m[0]])], self.fv.let[abs(b[m[0]])])
        frm, to = chess.square_name(m[0]), chess.square_name(m[1])
        cap = "x" if b[m[1]] else ""
        if not kind:
            return (frm[0] if cap else "") + cap + to + ("=" + m[2] if m[2] else "")
        twins = [chess.square_name(o[0]) for o in legal if o[1] == m[1] and o[0] != m[0] and b[o[0]] == b[m[0]]]
        mark = "" if not twins else frm[0] if all(t[0] != frm[0] for t in twins) else frm[1] if all(t[1] != frm[1] for t in twins) else frm
        return kind + mark + cap + to

    def _san(self, mv: chess.Move) -> str:
        b = self.b
        if self.kind in ("duck", "fog", "drawback"):
            p = b.piece_at(mv.from_square)
            cap = b.piece_at(mv.to_square) is not None or (p.piece_type == chess.PAWN and chess.square_file(mv.from_square) != chess.square_file(mv.to_square))
            if p.piece_type == chess.KING and abs(chess.square_file(mv.to_square) - chess.square_file(mv.from_square)) == 2:
                return "O-O" if chess.square_file(mv.to_square) == 6 else "O-O-O"
            s = "" if p.piece_type == chess.PAWN else p.symbol().upper()
            if p.piece_type == chess.PAWN:
                s += chess.square_name(mv.from_square)[0] if cap else ""
            else:
                twins = [m.from_square for m in self._kc_moves() if m.to_square == mv.to_square and m.from_square != mv.from_square
                         and b.piece_type_at(m.from_square) == p.piece_type and not (p.piece_type == chess.KING)]
                if twins:
                    f, r = chess.square_file(mv.from_square), chess.square_rank(mv.from_square)
                    s += chess.square_name(mv.from_square)[0] if all(chess.square_file(t) != f for t in twins) else str(r + 1) if all(chess.square_rank(t) != r for t in twins) else chess.square_name(mv.from_square)
            return s + ("x" if cap else "") + chess.square_name(mv.to_square) + ("=" + chess.piece_symbol(mv.promotion).upper() if mv.promotion else "")
        if self.vid == "captureany" and b.color_at(mv.to_square) == b.turn and b.piece_type_at(mv.from_square) == chess.KING \
                and chess.square_distance(mv.from_square, mv.to_square) == 1:
            san = "Kx" + chess.square_name(mv.to_square)            # (python-chess would write a king taking its own rook as castling)
            b.push(mv)
            san += "#" if b.is_checkmate() else "+" if b.is_check() else ""
            b.pop()
            return san
        try:
            san = b.san(mv)
        except Exception:
            return mv.uci()
        if self.vid == "giveaway":                                  # (python-chess marks the last move as mate; nobody is mated here)
            san = san.rstrip("#+")
        if self.vid == "sideways" and b.piece_type_at(mv.from_square) == chess.PAWN and chess.square_rank(mv.from_square) == chess.square_rank(mv.to_square):
            san = chess.square_name(mv.from_square)[0] + san        # a sideways step: "de4", from the d-file to e4
        if self.vid == "captureany" and "x" not in san and not b.is_castling(mv) and b.color_at(mv.to_square) == b.turn:
            to = chess.square_name(mv.to_square)                    # taking your own piece is written as a capture too
            san = san.replace(to, "x" + to, 1)
            if b.piece_type_at(mv.from_square) == chess.PAWN and san[0] == "x":
                san = chess.square_name(mv.from_square)[0] + san
        return san

    def _judge(self, mover: bool, captured_king: bool):
        b = self.b
        w = "w" if mover else "b"
        if self.kind in ("duck", "fog"):
            if captured_king:
                self.over = {"winner": w, "why": "took the king"}
                return
            if not self._kc_moves():
                # Duck chess: the stalemated player wins; Fog of war: stalemate is a draw
                self.over = {"winner": "b" if b.turn == chess.BLACK else "w", "why": "stalemated (wins)"} if self.kind == "duck" else {"winner": None, "why": "stalemate"}
                return
            self._drawn()
            return
        o = b.outcome(claim_draw=False)
        if o is None:
            self._drawn()
            return
        t = o.termination
        why = {chess.Termination.CHECKMATE: "checkmate", chess.Termination.STALEMATE: "stalemate", chess.Termination.INSUFFICIENT_MATERIAL: "not enough material",
               chess.Termination.SEVENTYFIVE_MOVES: "seventy-five moves", chess.Termination.FIVEFOLD_REPETITION: "repetition", chess.Termination.FIFTY_MOVES: "fifty moves",
               chess.Termination.THREEFOLD_REPETITION: "threefold repetition"}.get(t, "")
        if t in (chess.Termination.VARIANT_WIN, chess.Termination.VARIANT_LOSS, chess.Termination.VARIANT_DRAW):
            why = {"atomic": "the king exploded", "koth": "king on the hill", "racing": "reached the 8th rank", "horde": "the horde is gone",
                   "giveaway": "gave everything away", "3check": "third check"}.get(self.vid, "won")
            if t == chess.Termination.VARIANT_DRAW:
                why = "both kings reached the 8th rank" if self.vid == "racing" else "drawn"
        if self.vid == "giveaway" and o.winner is not None and b.occupied_co[o.winner]:
            why = "no moves left"
        self.over = {"winner": None if o.winner is None else ("w" if o.winner else "b"), "why": why or "over"}

    def _key(self):
        return (self.b._transposition_key(), self.duck)

    def _drawn(self):
        """The same position for the third time, or fifty moves by each side without a capture or a pawn move."""
        k = self._key()
        self.seen[k] = self.seen.get(k, 0) + 1
        if self.seen[k] >= 3:
            self.over = {"winner": None, "why": "threefold repetition"}
        elif self.b.halfmove_clock >= 100:
            self.over = {"winner": None, "why": "fifty moves"}

    # ------------------------------------------------ what a player sees
    def visible(self, pov: str) -> Optional[set]:
        """Fog of war: the squares `pov` sees (its pieces and where they can move), else None (everything). Onlookers
        see nothing while the game goes on: a second window must not show a player the other side."""
        if self.kind != "fog" or self.over or self.lifted:
            return None
        if pov not in ("w", "b"):
            return set()
        col = pov == "w"
        t = self.b.copy(stack=False)
        t.turn = col
        t.ep_square = self.b.ep_square if self.b.turn == col else None
        seen = set(chess.scan_reversed(t.occupied_co[col]))
        saved, self.b = self.b, t
        try:
            for m in self._kc_moves():
                seen.add(m.to_square)
                if t.is_en_passant(m):                        # the pawn that can be taken in passing shows as well
                    seen.add(m.to_square + (-8 if col else 8))
        finally:
            self.b = saved
        return seen

    def view(self, pov: str) -> dict:
        out = {"variant": self.vid, "turn": self.turn(), "moves": self.moves, "sans": self.sans, "result": self.over}
        if self.kind == "fairy":
            rows = []
            for r in range(7, -1, -1):
                row = []
                for f in range(8):
                    c = self.fp.b[r * 8 + f]
                    if not c:
                        row.append("")
                    else:
                        letter = self.fv.let[abs(c)]
                        row.append(("w" if c > 0 else "b") + {"Y": "A"}.get(letter, letter))      # F the counsellor, A the elephant
                rows.append(row)
            out.update(rows=rows, check=self.FY.in_check(self.fv, self.fp, self.fp.turn), last=self._last(), pockets=None, duck=None, fogged=None, checks=None)
            return out
        b = self.b
        seen = self.visible(pov)
        rows = []
        for r in range(7, -1, -1):
            row = []
            for f in range(8):
                s = chess.square(f, r)
                p = b.piece_at(s)
                if seen is not None and s not in seen:
                    row.append("?")
                else:
                    row.append("" if p is None else ("w" if p.color else "b") + p.symbol().upper())
            rows.append(row)
        pockets = None
        if isinstance(b, chess.variant.CrazyhouseBoard):
            pockets = {c: {chess.piece_symbol(pt).upper(): b.pockets[col].count(pt) for pt in (chess.PAWN, chess.KNIGHT, chess.BISHOP, chess.ROOK, chess.QUEEN)}
                       for c, col in (("w", chess.WHITE), ("b", chess.BLACK))}
        checks = None
        if isinstance(b, chess.variant.ThreeCheckBoard):
            checks = {"w": 3 - b.remaining_checks[chess.WHITE], "b": 3 - b.remaining_checks[chess.BLACK]}
        check = False if self.kind in ("duck", "fog") else b.is_check()
        last = self._last()
        if seen is not None and last:                           # only the ends of the last move that this side can see
            mover = "b" if self.b.turn else "w"
            last = last if mover == pov else [q if chess.parse_square(q) in seen else None for q in last]
            if last == [None, None]:
                last = None
        out.update(rows=rows, check=check, last=last, pockets=pockets, checks=checks,
                   duck=chess.square_name(self.duck) if self.duck is not None else None, fogged=seen is not None)
        if seen is not None:            # the fog hides the other side's moves too
            mine = lambda i: (i % 2 == 0) == (pov == "w")
            out["sans"] = [s if mine(i) else "?" for i, s in enumerate(self.sans)]
            out["moves"] = [u if mine(i) else "?" for i, u in enumerate(self.moves)]
        return out

    def _last(self):
        if not self.moves:
            return None
        u = self.moves[-1].split(",")[0]
        if "@" in u:
            return [u[2:4], u[2:4]]
        return [u[0:2], u[2:4]]

    # ------------------------------------------------ taking back, and what a bot is told
    def back(self, n: int):
        """Take back the last n moves (played again from the start: captures, pockets, repetitions all come right)."""
        moves = self.moves[:max(0, len(self.moves) - n)]
        fresh = Game(self.vid, self.start_fen)
        for u in moves:
            fresh.push(u)
        self.__dict__.update(fresh.__dict__)

    def bot_view(self) -> dict:
        """Fog of war: what the side to move may know, for a bot that plays it (the same as a person would see)."""
        me = self.turn()
        v = self.view(me)
        c = self.b.turn
        rights = ("K" if self.b.has_kingside_castling_rights(c) else "") + ("Q" if self.b.has_queenside_castling_rights(c) else "")
        ep = self.b.ep_square
        return {"rows": v["rows"], "turn": me, "legal": self.legal(), "ply": len(self.moves), "taken": self.taken[me],
                "castling": (rights if c else rights.lower()) or "-", "ep": chess.square_name(ep) if ep is not None and any(m.to_square == ep and self.b.is_en_passant(m) for m in self._kc_moves()) else "-"}

    def copy(self) -> "Game":
        g = type(self).__new__(type(self))
        g.__dict__.update(self.__dict__)
        g.moves, g.sans, g.seen, g.taken = list(self.moves), list(self.sans), dict(self.seen), {c: dict(t) for c, t in self.taken.items()}
        if self.kind == "fairy":
            g.fp = self.fp
        else:
            g.b = self.b.copy(stack=False)
        return g

    def fsf_board(self) -> Optional[chess.Board]:
        """The position as a board Fairy-Stockfish can search (None for the variants it doesn't know)."""
        if self.kind != "pc" or not self.d.get("uci"):
            return None
        return self.b
