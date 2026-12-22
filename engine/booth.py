"""The commentary booth: two commentators who talk over a game.

  Sam   explains: the opening, the plans each side has, what the position needs.
  Riley reacts: blunders, brilliant moves, checks, big captures, mate, the clock, the result.

Everything they say comes from facts read off the board (python-chess) and from how the page classified
the move (Brilliant, Great, Mistake, Blunder ...), never from a script of whole games. The same position
always gets the same words, so a replay reads the same.

comment(event, state) -> [{"who": "sam" | "riley", "text": str, "mood": str}]
`event` is what the page sends after every move (see static/features/booth.js); `state` is a dict the
caller keeps per game, so the booth does not repeat itself.
"""
from __future__ import annotations

import hashlib
from typing import Dict, List, Optional

import chess

NAME = {chess.PAWN: "pawn", chess.KNIGHT: "knight", chess.BISHOP: "bishop", chess.ROOK: "rook", chess.QUEEN: "queen", chess.KING: "king"}
VAL = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9, chess.KING: 0}
SIDE = {chess.WHITE: "White", chess.BLACK: "Black"}


def pick(options: List[str], seed: str) -> str:
    return options[int(hashlib.md5(seed.encode()).hexdigest()[:8], 16) % len(options)]


def L(who: str, text: str, mood: str = "calm", pri: int = 0) -> Dict:
    """pri: how much the line matters, so a listener who is behind can drop the small talk first.
    0 plans, openings and chat; 1 a real event (a mistake, a queen, the clock); 2 the big ones (brilliant, blunder, mate, the result)."""
    return {"who": who, "text": " ".join(text.split()), "mood": mood, "pri": pri}


# ------------------------------------------------------------------ facts about a position
def count(b: chess.Board, color, t) -> int:
    return len(b.pieces(t, color))


def material(b: chess.Board, color) -> int:
    return sum(VAL[t] * count(b, color, t) for t in (chess.PAWN, chess.KNIGHT, chess.BISHOP, chess.ROOK, chess.QUEEN))


def phase(b: chess.Board) -> str:
    q = count(b, chess.WHITE, chess.QUEEN) + count(b, chess.BLACK, chess.QUEEN)
    minors = sum(count(b, c, t) for c in (chess.WHITE, chess.BLACK) for t in (chess.KNIGHT, chess.BISHOP, chess.ROOK))
    if b.fullmove_number <= 10 and q == 2 and minors >= 8:
        return "opening"
    if (q == 0 and minors <= 4) or (q <= 2 and minors <= 2):
        return "endgame"
    return "middlegame"


def pawn_files(b: chess.Board, color) -> List[int]:
    return [chess.square_file(s) for s in b.pieces(chess.PAWN, color)]


def isolated(b: chess.Board, color) -> List[int]:
    files = pawn_files(b, color)
    return [s for s in b.pieces(chess.PAWN, color) if not any(abs(f - chess.square_file(s)) == 1 for f in files)]


def doubled(b: chess.Board, color) -> int:
    files = pawn_files(b, color)
    return sum(files.count(f) - 1 for f in set(files) if files.count(f) > 1)


def passed(b: chess.Board, color) -> List[int]:
    out = []
    enemy = [(chess.square_file(s), chess.square_rank(s)) for s in b.pieces(chess.PAWN, not color)]
    for s in b.pieces(chess.PAWN, color):
        f, r = chess.square_file(s), chess.square_rank(s)
        ahead = (lambda er: er > r) if color == chess.WHITE else (lambda er: er < r)
        if not any(abs(ef - f) <= 1 and ahead(er) for ef, er in enemy):
            out.append(s)
    return out


def open_files(b: chess.Board) -> List[int]:
    return [f for f in range(8) if not any(chess.square_file(s) == f for s in b.pieces(chess.PAWN, chess.WHITE) | b.pieces(chess.PAWN, chess.BLACK))]


def half_open(b: chess.Board, color) -> List[int]:
    mine = pawn_files(b, color)
    theirs = pawn_files(b, not color)
    return [f for f in range(8) if f not in mine and f in theirs]


def castled(b: chess.Board, color) -> Optional[str]:
    k = b.king(color)
    if k is None:
        return None
    home = 0 if color == chess.WHITE else 7
    if chess.square_rank(k) != home:
        return None
    f = chess.square_file(k)
    return "short" if f >= 6 else "long" if f <= 2 else None


def king_shield(b: chess.Board, color) -> int:
    k = b.king(color)
    if k is None:
        return 0
    f, r = chess.square_file(k), chess.square_rank(k)
    step = 1 if color == chess.WHITE else -1
    n = 0
    for df in (-1, 0, 1):
        ff = f + df
        for dr in (1, 2):
            rr = r + step * dr
            if 0 <= ff < 8 and 0 <= rr < 8 and b.piece_at(chess.square(ff, rr)) == chess.Piece(chess.PAWN, color):
                n += 1
                break
    return n


def outposts(b: chess.Board, color) -> List[int]:
    out = []
    for s in b.pieces(chess.KNIGHT, color):
        r = chess.square_rank(s) if color == chess.WHITE else 7 - chess.square_rank(s)
        if r < 3 or r > 5:
            continue
        supported = any(b.piece_at(a) == chess.Piece(chess.PAWN, color) for a in b.attackers(color, s))
        hit = any(b.piece_at(a) == chess.Piece(chess.PAWN, not color) for a in b.attackers(not color, s))
        if supported and not hit:
            out.append(s)
    return out


def hanging(b: chess.Board, color) -> List[int]:
    """Squares of `color` pieces that are attacked and worth losing: undefended, or attacked by something cheaper."""
    out = []
    for s, p in b.piece_map().items():
        if p.color != color or p.piece_type == chess.KING:
            continue
        att = list(b.attackers(not color, s))
        if not att:
            continue
        cheapest = min(VAL[b.piece_type_at(a)] or 100 for a in att)
        if not b.is_attacked_by(color, s) or cheapest < VAL[p.piece_type]:
            out.append(s)
    return out


def sq(s: int) -> str:
    return chess.square_name(s)


def piece_word(b: chess.Board, s: int) -> str:
    p = b.piece_at(s)
    return NAME[p.piece_type] if p else "piece"


FILE_NAME = "abcdefgh"


# ------------------------------------------------------------------ Sam: the plans
def plans(b: chess.Board, color) -> List[str]:
    """Things `color` could sensibly be going for, as sentences, strongest first."""
    me, they = SIDE[color], SIDE[not color]
    out: List[str] = []
    ph = phase(b)
    mine_p, their_p = material(b, color), material(b, not color)
    if their_p - mine_p >= 3:
        out.append(f"{me} is down material, so the job is to make it count with activity: pieces toward the king, open lines, no quiet trades.")
    if mine_p - their_p >= 3:
        out.append(f"{me} is ahead in material, so trades are welcome and the plan is simple: swap pieces and keep everything protected.")
    iso = isolated(b, not color)
    if iso and ph != "opening":
        s = iso[0]
        out.append(f"{they} has an isolated pawn on {sq(s)}, and {me} will pile up on it: a blockade in front, then pieces on the file.")
    if doubled(b, not color) >= 1 and ph != "opening":
        out.append(f"{they}'s doubled pawns are a long-term weakness; {me} wants to trade into an ending where they matter.")
    pp = passed(b, color)
    if pp:
        s = max(pp, key=lambda x: chess.square_rank(x) if color == chess.WHITE else 7 - chess.square_rank(x))
        rel = chess.square_rank(s) if color == chess.WHITE else 7 - chess.square_rank(s)
        if rel >= 4:
            out.append(f"{me}'s passed pawn on {sq(s)} is the trump card: support it, trade the pieces that can stop it, and push.")
        else:
            out.append(f"{me} has a passed pawn on {sq(s)}. It is far from queening, but it is a long-term asset: keep it safe and trade pieces toward the ending.")
    their_pp = passed(b, not color)
    if their_pp:
        s = their_pp[0]
        out.append(f"{they} has a passed pawn on {sq(s)}, so {me} has to blockade it with a piece in front and keep a rook behind it.")
    op = open_files(b)
    rooks = [s for s in b.pieces(chess.ROOK, color)]
    if op and rooks and not any(chess.square_file(r) in op for r in rooks):
        f = op[0]
        out.append(f"The {FILE_NAME[f]}-file is open and {me} would like a rook there before {they} gets one.")
    ho = [f for f in half_open(b, color)]
    if ho and ph != "endgame":
        f = ho[0]
        out.append(f"{me} has a half-open {FILE_NAME[f]}-file to work with: rooks behind it and pressure on {they}'s pawn there.")
    if outposts(b, color):
        s = outposts(b, color)[0]
        out.append(f"{me}'s knight on {sq(s)} is a monster: no pawn can chase it off, so the plan is to keep it there and bring more pieces around it.")
    if count(b, color, chess.BISHOP) >= 2 and count(b, not color, chess.BISHOP) < 2 and ph != "opening":
        out.append(f"{me} has the bishop pair. Open the position and let them rake across the board.")
    if ph in ("opening", "middlegame"):
        c_me, c_they = castled(b, color), castled(b, not color)
        if not c_me and b.fullmove_number >= 6 and b.has_castling_rights(color):
            out.append(f"{me} still has to castle: the king is in the middle, and the centre is the last place to leave it.")
        if c_me and c_they and c_me != c_they:
            out.append(f"The kings are on opposite wings, so it is a race: {me} wants to throw pawns at {they}'s king and not slow down.")
        if c_they and king_shield(b, not color) <= 1:
            out.append(f"{they}'s king has lost most of its pawn cover, and {me} is going to look for a way to open the lines in front of it.")
    if ph == "opening":
        cen = sum(1 for s in (chess.D4, chess.E4, chess.D5, chess.E5) if (p := b.piece_at(s)) and p.piece_type == chess.PAWN and p.color == color)
        if cen == 0:
            out.append(f"{me} has no pawn in the centre yet, so the plan is to hit it from the side with pieces and prepare ...c5 or ...e5 style breaks.")
        elif cen >= 2:
            out.append(f"{me} has built a big pawn centre. The question is whether it is a strength or a target, and {they} will try to undermine it.")
        undeveloped = sum(1 for s in list(b.pieces(chess.KNIGHT, color)) + list(b.pieces(chess.BISHOP, color))
                          if chess.square_rank(s) == (0 if color == chess.WHITE else 7))
        if undeveloped >= 2:
            out.append(f"{me} still has {undeveloped} minor pieces at home: development comes first, before any adventures.")
    if ph == "endgame":
        out.append(f"It is an endgame, so {me}'s king becomes a fighting piece: walk it to the centre, and count pawn moves carefully.")
        if count(b, color, chess.ROOK) and not count(b, not color, chess.ROOK):
            out.append(f"{me} has the rook and {they} doesn't, so activity is everything: the rook behind the passed pawn, or onto the seventh rank.")
    if not out:
        out.append(f"{me} has nothing forcing, so it is about improving the worst piece: find the best square for it, and keep the pawn structure healthy.")
    return out


def opening_line(name: str, color_just_moved: bool, seed: str) -> Optional[str]:
    if not name:
        return None
    return pick([f"That is the {name}.", f"We are in the {name}.", f"The {name}: well-trodden ground.", f"Following the {name} so far."], seed)


# ------------------------------------------------------------------ Riley: the reactions
def why_bad(prev: chess.Board, b: chess.Board, move: chess.Move, mover) -> str:
    """A short reason a move was bad, from the board: what it leaves hanging, or the mate it allows."""
    for m in b.legal_moves:
        c = b.copy(); c.push(m)
        if c.is_checkmate():
            return f"it allows {b.san(m)}, which is mate"
    h = hanging(b, mover)
    if h:
        h.sort(key=lambda s: -VAL[b.piece_type_at(s)])
        s = h[0]
        if s == move.to_square:
            return f"the {piece_word(b, s)} on {sq(s)} is just hanging now"
        return f"it leaves the {piece_word(b, s)} on {sq(s)} en prise"
    cap = prev.piece_at(move.to_square)
    if prev.is_capture(move) and cap and VAL[cap.piece_type] <= 1 and prev.piece_type_at(move.from_square) != chess.PAWN:
        return "it grabs a pawn and walks into trouble"
    return "it gives the opponent far too much"


def how_good(prev: chess.Board, b: chess.Board, move: chess.Move, mover) -> str:
    """What makes a brilliant/great move stand out, in a few words."""
    pt = prev.piece_type_at(move.from_square)
    victim = prev.piece_at(move.to_square)
    if b.is_checkmate():
        return "and it is mate"
    if prev.is_capture(move) is False and b.is_attacked_by(not mover, move.to_square) and not prev.is_capture(move):
        att = [VAL[b.piece_type_at(a)] or 100 for a in b.attackers(not mover, move.to_square)]
        if att and min(att) < VAL[pt] and pt != chess.KING:
            return f"the {NAME[pt]} is simply offered: take it, and the rest of the combination follows"
    if b.is_check():
        return "with check, and the opponent has to answer"
    if victim:
        return f"it takes the {NAME[victim.piece_type]} and the follow-up is the point"
    return "and it is the quiet kind, the one nobody sees coming"


# ------------------------------------------------------------------ one move in, up to a few lines out
def comment(e: Dict, st: Dict) -> List[Dict]:
    """e: {gid, fen (after), prev (before), uci, san, ply, color 'w'|'b' (who moved), cls, loss, before, after,
    bestSan, opening, white, black, over, result, clocks {w,b} seconds or None, kind: 'start'|'move'|'end'}"""
    out: List[Dict] = []
    kind = e.get("kind", "move")
    gid = str(e.get("gid", ""))
    wn, bn = e.get("white") or "White", e.get("black") or "Black"
    if kind == "start":
        st.clear()
        st.update({"said": set(), "last_plan": -99, "last_react": -99, "quiet": 0})
        out.append(L("sam", pick([f"Welcome in. {wn} {'have' if wn == 'You' else 'has'} the white pieces against {bn}.", f"Good to have you with us: {wn} against {bn}, White to move."], gid), "calm", 1))
        out.append(L("riley", pick(["And I have a feeling this one is going to get sharp.", "I am ready. Somebody blunder something, please.", "Let's see who blinks first."], gid + "r"), "happy", 1))
        return out
    if kind == "end":
        res = e.get("result") or ""
        winner = wn if res == "1-0" else bn if res == "0-1" else None
        how = e.get("reason") or ""
        if winner:
            loser = bn if winner == wn else wn
            out.append(L("riley", pick([f"{winner} wins it! {loser} had no answer in the end.", f"That is it: {winner} takes the full point.", f"And {winner} wins. What a game."], gid + res), "excited", 2))
            out.append(L("sam", pick([f"A fair result: the plan worked, and {loser} could not find the resource in time.", f"{winner} converted when it mattered, which is all you can ask of a game."], gid + "e"), "calm", 2))
        else:
            out.append(L("sam", pick(["A draw, and I think both sides will take it.", "Peace is signed. A balanced game, in the end."], gid + "d"), "calm", 2))
            out.append(L("riley", "I wanted blood, but fine, it was an honest fight.", "bored", 2))
        return out

    fen, prev_fen = e.get("fen"), e.get("prev")
    if not fen or not prev_fen:
        return out
    try:
        b, pb = chess.Board(fen), chess.Board(prev_fen)
        move = chess.Move.from_uci(e["uci"])
    except (ValueError, KeyError):
        return out
    if move not in pb.legal_moves:
        return out
    mover = pb.turn
    ply = int(e.get("ply") or 0)
    san, cls = e.get("san") or pb.san(move), e.get("cls") or ""
    seed = f"{gid}:{ply}"
    me_n = wn if mover == chess.WHITE else bn
    loss = float(e.get("loss") or 0)
    said: set = st.setdefault("said", set())
    reacted = False

    # Riley: the big moments
    if b.is_checkmate():
        out.append(L("riley", pick([f"{san}! That is checkmate!", f"Checkmate! {me_n} finishes it with {san}.", f"And there it is: {san}, mate."], seed), "excited", 2))
        st["last_react"] = ply
        return out
    if cls == "brilliant":
        out.append(L("riley", pick([f"Oh, WOW. {san}! Did you see that?", f"{san}?! That is a brilliant move!", f"Stop it. {san}. That is beautiful."], seed), "excited", 2))
        out.append(L("sam", f"Let me explain why it works: {how_good(pb, b, move, mover)}. {pick(['That is a sacrifice the engine loves.', 'It looks impossible until you see the follow-up.'], seed + 'b')}", "calm", 2))
        reacted = True
    elif cls == "great":
        out.append(L("riley", pick([f"{san}! The only move, and they found it.", f"Great move, {san}. That is the one that holds it together.", f"Nice! {san} was critical."], seed), "happy", 1))
        reacted = True
    elif cls == "blunder":
        out.append(L("riley", pick([f"Oh no. {san}?? That is a blunder.", f"{san}. Oh, that hurts to watch.", f"No, no, no. {san} is a huge mistake."], seed), "shocked", 2))
        why = why_bad(pb, b, move, mover)
        best = e.get("bestSan")
        out.append(L("sam", f"{why[0].upper() + why[1:]}." + (f" {best} was the move." if best else ""), "calm", 2))
        reacted = True
    elif cls == "mistake":
        out.append(L("riley", pick([f"Hmm, {san} is a mistake.", f"That is not what I would have played. {san} gives something away."], seed), "worried", 1))
        if e.get("bestSan") and loss >= 8:
            out.append(L("sam", f"{e['bestSan']} was stronger.", "calm", 1))
        reacted = True
    elif cls == "miss":
        out.append(L("riley", pick([f"{san}, and the chance is gone. They missed it.", f"A missed opportunity: {san} lets the opponent back in."], seed), "worried", 1))
        reacted = True
    elif b.is_check() and move.promotion is None and ply % 2 == 0 and ply - st.get("last_react", -99) > 3:
        out.append(L("riley", pick([f"{san}, check! The king has to answer.", "A check, and the initiative is real."], seed), "happy"))
        reacted = True
    cap = pb.piece_at(move.to_square)
    if not reacted and cap and cap.piece_type == chess.QUEEN:
        out.append(L("riley", pick([f"The queen is gone! {san}.", f"{san} takes the queen. That changes everything."], seed), "shocked", 1))
        reacted = True
    elif not reacted and move.promotion:
        out.append(L("riley", f"{san}! A new {NAME[move.promotion]}: the pawn made it.", "excited", 1))
        reacted = True
    elif not reacted and pb.is_castling(move) and f"castle{mover}" not in said:
        said.add(f"castle{mover}")
        out.append(L("sam", pick([f"{me_n} castles, king safe and the rook comes into play.", f"Castling: the king tucks away, and the other rook is connected."], seed), "calm"))
        reacted = True
    if reacted:
        st["last_react"] = ply

    # clock
    clocks = e.get("clocks") or {}
    low = clocks.get("w" if mover == chess.WHITE else "b")
    if low is not None and low < 15 and f"low{mover}" not in said:
        said.add(f"low{mover}")
        out.append(L("riley", pick([f"{me_n} is down to {int(low)} seconds. This is where games get lost.", f"The clock! {int(low)} seconds left for {me_n}."], seed + "c"), "worried", 1))

    # Sam: the opening once, a phase change, then a plan every few moves
    name = e.get("opening") or ""
    if name and f"open:{name}" not in said and ply >= 3 and phase(b) == "opening":
        said.add(f"open:{name}")
        line = opening_line(name, True, seed)
        if line:
            out.append(L("sam", line, "calm"))
    ph = phase(b)
    if st.get("phase") and st["phase"] != ph:
        what = {"middlegame": "We have left the opening: from here it is plans and tactics, not memory.",
                "endgame": "We have reached an endgame. The king is a piece again, and every tempo counts."}.get(ph)
        if what:
            out.append(L("sam", what, "calm"))
    st["phase"] = ph
    talk = e.get("talk") or "normal"                    # key | normal | chatty (Settings, Commentary)
    every, quiet = {"chatty": (4, 8), "key": (10**6, 10**6)}.get(talk, (8, 14))
    if not reacted and not out and ply - st.get("last_plan", -99) >= every and ply >= 6:
        side = not mover
        options = plans(b, side)
        # leave the ones already said alone
        fresh = [o for o in options if o not in said] or options
        text = pick(fresh[:3], seed + "p")
        said.add(text)
        st["last_plan"] = ply
        out.append(L("sam", text, "calm"))
        # Riley chimes in on swings
        before, after = e.get("before"), e.get("after")
        if before is not None and after is not None and abs(float(after) - float(before)) >= 12:
            who = me_n if after > before else (bn if mover == chess.WHITE else wn)
            out.append(L("riley", pick([f"And the evaluation is leaning toward {who} now.", f"{who} is the one pushing here, you can feel it."], seed + "s"), "happy"))
    elif not out and ply - st.get("quiet_at", -99) >= quiet and ply >= 10:
        st["quiet_at"] = ply
        if not b.is_check():
            out.append(L("riley", pick(["Quiet move, but I do not trust a quiet position.", "Nothing flashy, and that usually means something is brewing.", "Both sides are shuffling for the right moment."], seed + "q"), "calm"))
    st.setdefault("quiet_at", ply)
    if talk == "key":                                     # key moments only: the facts were noted above, the chat is not said
        out = [l for l in out if l["pri"] >= 1]
    return out


def ask(e: Dict) -> List[Dict]:
    """The Ask button, with Sam and Riley: Sam says what he makes of the board right now."""
    try:
        b = chess.Board(e.get("fen") or "")
    except ValueError:
        return []
    if b.is_game_over():
        text = "It is over on the board: " + ("checkmate." if b.is_checkmate() else "a draw.")
    else:
        side = b.turn
        diff = material(b, side) - material(b, not side)
        lead = (f"{SIDE[side]}, to move, is up {diff} in material. " if diff > 0 else
                f"{SIDE[side]}, to move, is down {-diff} in material. " if diff < 0 else "Material is level. ")
        ps = plans(b, side)
        text = lead + (ps[0] if ps else f"{SIDE[side]} has to find a useful move and keep the pieces working together.")
    ln = L("sam", text, "calm", 2)
    ln["ask"] = True
    return [ln]
