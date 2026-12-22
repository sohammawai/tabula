"""Piece voices: each piece says, in the first person, how it is doing in the position.

What a piece says comes from plain facts about the board, not from a script: whether it is attacked and by
what, defended, pinned, how many squares it has, and the things players learn about each piece (a knight on
an outpost or on the rim, a bishop hemmed in by its own pawns, a rook on an open file or the seventh rank, a
passed or isolated pawn, the king's shelter, or in an endgame its walk to the centre). It also names its
"dream square" when there is a clearly better one within reach. The page adds what Maia and Stockfish want
from the piece (static/features/voices.js).

speak(board, square) -> {"piece", "color", "mood", "lines": [...], "dream": square name or None, "facts": {...}}
Moods: proud, happy, excited, calm, bored, sad, worried, scared.
"""
from __future__ import annotations

import hashlib
from typing import Dict, List, Optional

import chess

VALUE = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9, chess.KING: 100}
NAME = {chess.PAWN: "pawn", chess.KNIGHT: "knight", chess.BISHOP: "bishop", chess.ROOK: "rook", chess.QUEEN: "queen", chess.KING: "king"}


def _pick(options: List[str], seed: str) -> str:
    """The same piece in the same position always says the same thing."""
    h = int(hashlib.md5(seed.encode()).hexdigest()[:8], 16)
    return options[h % len(options)]


def _rank_from(color: bool, sq: int) -> int:
    """1-8 from the piece's own side."""
    r = chess.square_rank(sq) + 1
    return r if color == chess.WHITE else 9 - r


def _endgame(board: chess.Board) -> bool:
    queens = len(board.pieces(chess.QUEEN, chess.WHITE)) + len(board.pieces(chess.QUEEN, chess.BLACK))
    minors_rooks = sum(len(board.pieces(t, c)) for t in (chess.KNIGHT, chess.BISHOP, chess.ROOK) for c in (chess.WHITE, chess.BLACK))
    return queens == 0 and minors_rooks <= 4 or queens <= 2 and minors_rooks <= 1


def _passed(board: chess.Board, color: bool, sq: int) -> bool:
    f, r = chess.square_file(sq), chess.square_rank(sq)
    for p in board.pieces(chess.PAWN, not color):
        pf, pr = chess.square_file(p), chess.square_rank(p)
        if abs(pf - f) <= 1 and ((pr > r) if color == chess.WHITE else (pr < r)):
            return False
    return True


def _pawn_can_attack(board: chess.Board, by: bool, sq: int) -> bool:
    """Can a pawn of colour `by` ever attack sq (one of its pawns on an adjacent file, behind sq from its side)?"""
    f, r = chess.square_file(sq), chess.square_rank(sq)
    for p in board.pieces(chess.PAWN, by):
        pf, pr = chess.square_file(p), chess.square_rank(p)
        if abs(pf - f) == 1 and ((pr < r) if by == chess.WHITE else (pr > r)):
            return True
    return False


def _outpost(board: chess.Board, color: bool, sq: int) -> bool:
    if _rank_from(color, sq) not in (4, 5, 6) or chess.square_file(sq) in (0, 7):
        return False
    if _pawn_can_attack(board, not color, sq):
        return False
    return any(board.piece_type_at(s) == chess.PAWN and board.color_at(s) == color for s in board.attackers(color, sq))


def _open_file(board: chess.Board, f: int) -> str:
    own_w = any(chess.square_file(s) == f for s in board.pieces(chess.PAWN, chess.WHITE))
    own_b = any(chess.square_file(s) == f for s in board.pieces(chess.PAWN, chess.BLACK))
    return "open" if not own_w and not own_b else "half-w" if not own_w else "half-b" if not own_b else "closed"


def _reach(board: chess.Board, sq: int) -> List[int]:
    """Squares the piece on sq could go to now, ignoring checks (it may not be its side's turn)."""
    p = board.piece_at(sq)
    if not p:
        return []
    b = board.copy(stack=False)
    b.turn = p.color
    b.ep_square = None
    return [m.to_square for m in b.generate_pseudo_legal_moves(from_mask=chess.BB_SQUARES[sq])]


def facts(board: chess.Board, sq: int) -> Dict:
    p = board.piece_at(sq)
    if p is None:
        return {}
    c, t = p.color, p.piece_type
    attackers = list(board.attackers(not c, sq))
    defenders = list(board.attackers(c, sq))
    low_att = min((VALUE[board.piece_type_at(a)] for a in attackers), default=None)
    reach = _reach(board, sq)
    safe = [s for s in reach if not board.is_attacked_by(not c, s) or board.piece_at(s) is not None]
    f = {
        "type": t, "color": c, "attacked": len(attackers), "defended": len(defenders),
        "hanging": bool(attackers) and t != chess.KING and (not defenders or (low_att is not None and low_att < VALUE[t])),
        "by_smaller": low_att is not None and low_att < VALUE[t] and t != chess.KING,
        "pinned": t != chess.KING and board.is_pinned(c, sq),
        "mobility": len(reach), "safe_moves": len(safe),
        "rank": _rank_from(c, sq), "endgame": _endgame(board),
        "checked": t == chess.KING and board.is_check() and board.turn == c,
    }
    return f


def speak(board: chess.Board, sq: int) -> Dict:
    p = board.piece_at(sq)
    if p is None:
        return {"piece": None, "lines": [], "mood": "calm", "dream": None}
    c, t = p.color, p.piece_type
    F = facts(board, sq)
    name = NAME[t]
    seed = board.board_fen() + chess.square_name(sq)
    lines: List[tuple] = []          # (priority, mood, text)
    dream: Optional[int] = None
    sqn = chess.square_name(sq)

    # ---------------------------------------------------------------- danger first
    if F["checked"]:
        lines.append((100, "scared", _pick(["I'm in check! Get me out of here.", "Check! Someone do something.", "They're coming for me. Check!"], seed)))
    if F["pinned"]:
        lines.append((90, "sad", _pick([f"I can't move: I'm pinned to my king.", "Pinned. If I step aside, my king is exposed.", "I'm frozen here, pinned to the king."], seed)))
    if F["hanging"]:
        if F["by_smaller"]:
            lines.append((95, "scared", _pick(["Something smaller than me is attacking me. Help!", f"A cheaper piece has its eye on me. I'm worth more than that.", "I'm attacked by a smaller piece. Move me or lose me."], seed)))
        else:
            lines.append((92, "scared", _pick(["Nobody is defending me and I'm under attack!", "I'm hanging. Anyone? Anyone at all?", "I'm attacked and all alone."], seed)))
    elif F["attacked"] and F["defended"] and t != chess.KING:
        lines.append((40, "calm", _pick(["I'm attacked, but I've got backup.", "They're looking at me, but I'm defended.", "Under fire, but covered."], seed)))

    # ---------------------------------------------------------------- what each piece cares about
    if t == chess.KNIGHT:
        if _outpost(board, c, sq):
            lines.append((70, "proud", _pick(["I'm on an outpost. No pawn can ever chase me away.", "This is my dream square: supported, and no pawn can kick me.", "Look at me, an outpost knight. I'm staying."], seed)))
        else:
            posts = [s for s in _reach(board, sq) if board.piece_at(s) is None and _outpost(board, c, s)
                     and len(board.attackers(not c, s)) <= len(board.attackers(c, s))]
            if posts:
                dream = max(posts, key=lambda s: _rank_from(c, s))
                lines.append((65, "excited", _pick([f"{chess.square_name(dream)} would be my dream square: an outpost no pawn can touch.", f"Put me on {chess.square_name(dream)}! No pawn could ever chase me from there.", f"I can see an outpost on {chess.square_name(dream)}. Take me there."], seed)))
            if chess.square_file(sq) in (0, 7):
                lines.append((60, "sad", _pick(["A knight on the rim is dim. That's me.", "I'm stuck on the edge with half my squares gone.", "Out here on the rim I can barely do anything."], seed)))
            if chess.square_file(sq) in (2, 3, 4, 5) and 3 <= F["rank"] <= 5 and F["mobility"] >= 5 and not any(x[0] >= 60 for x in lines):
                lines.append((45, "happy", _pick(["From here I cover the centre.", "Good square: eight jumps' worth of options.", "Centralised and ready to jump in."], seed)))
            if F["rank"] == 1 and board.fullmove_number > 10:
                lines.append((55, "bored", _pick(["I haven't moved all game. Is anybody going to develop me?", "Still at home. The game started without me.", "Move 10 and I'm still in bed."], seed)))
    elif t == chess.BISHOP:
        light = chess.BB_LIGHT_SQUARES & chess.BB_SQUARES[sq]
        own = [s for s in board.pieces(chess.PAWN, c) if bool(chess.BB_SQUARES[s] & chess.BB_LIGHT_SQUARES) == bool(light)]
        if len(own) >= 4 and F["mobility"] <= 4:
            lines.append((68, "sad", _pick(["My own pawns are on my colour. I'm a tall pawn now.", "Bad bishop, they call me. My pawns block every diagonal.", "Hemmed in by my own pawns. Trade me if you can."], seed)))
        elif F["mobility"] >= 9:
            lines.append((62, "proud", _pick(["Look at my diagonals! I can see the whole board.", "Long diagonal, wide open. This is where I belong.", "I'm raking across the board."], seed)))
        if F["rank"] == 1 and board.fullmove_number > 10:
            lines.append((55, "bored", _pick(["Still on my first square. Develop me, please.", "The game is passing me by back here.", "I'd like to see a diagonal one day."], seed)))
    elif t == chess.ROOK:
        f = chess.square_file(sq)
        state = _open_file(board, f)
        mine_half = "half-w" if c == chess.WHITE else "half-b"
        if F["rank"] == 7:
            lines.append((72, "excited", _pick(["I'm on the seventh rank! Their pawns are mine.", "Rook on the seventh. Pigs on the seventh, they say. Oink.", "From the seventh rank I can eat everything."], seed)))
        elif state == "open":
            lines.append((64, "happy", _pick(["An open file, all mine.", "Nothing in front of me. This file is a highway.", "Open file. I can go all the way."], seed)))
        elif state == mine_half:
            lines.append((55, "happy", _pick(["Half-open file: I'm pressing on their pawn.", "Only their pawn is in my way here. I'm leaning on it.", "Good file. Their pawn feels me."], seed)))
        else:
            opens = [ff for ff in range(8) if _open_file(board, ff) in ("open", mine_half)]
            reach_files = {chess.square_file(s): s for s in _reach(board, sq) if chess.square_rank(s) == chess.square_rank(sq)}
            good = [reach_files[ff] for ff in opens if ff in reach_files and _open_file(board, ff) == "open"] or [reach_files[ff] for ff in opens if ff in reach_files]
            if good:
                dream = min(good, key=lambda s: abs(chess.square_file(s) - 3.5))
                lines.append((60, "excited", _pick([f"{chess.square_name(dream)}! There's an open file there, I could own it.", f"Slide me to {chess.square_name(dream)}, onto the open file.", f"I'm stuck behind pawns. {chess.square_name(dream)} has a clear view."], seed)))
            elif F["mobility"] <= 2 and board.fullmove_number > 12:
                lines.append((50, "bored", _pick(["I'm boxed in. Rooks need open files.", "Nothing to do back here behind the pawns.", "Rooks are meant to move. I can't."], seed)))
    elif t == chess.QUEEN:
        if board.fullmove_number <= 8 and F["rank"] >= 3:
            lines.append((58, "worried", _pick(["I came out early. Now everyone is chasing me.", "Out this soon, every minor piece wants a tempo on me.", "Early queen, easy target. I know."], seed)))
        if F["mobility"] >= 18:
            lines.append((50, "proud", _pick(["I can go almost anywhere. Just say the word.", "So many squares. I'm the queen, after all.", "Point me at something."], seed)))
        elif F["mobility"] <= 4 and board.fullmove_number > 10:
            lines.append((50, "sad", _pick(["I'm the strongest piece and I have nowhere to go.", "Boxed in. What a waste of a queen.", "Free me, please. I'm suffocating."], seed)))
    elif t == chess.KING:
        if F["endgame"]:
            centre = [chess.D4, chess.E4, chess.D5, chess.E5]
            dist = min(chess.square_distance(sq, s) for s in centre)
            if dist >= 2:
                steps = [s for s in chess.SquareSet(chess.BB_KING_ATTACKS[sq]) if not board.is_attacked_by(not c, s) and (board.piece_at(s) is None or board.color_at(s) != c)]
                closer = [s for s in steps if min(chess.square_distance(s, x) for x in centre) < dist]
                if closer:
                    dream = min(closer, key=lambda s: min(chess.square_distance(s, x) for x in centre))
                lines.append((66, "excited", _pick(["It's an endgame: time for me to walk to the centre and fight.", "Endgame! A king is a fighting piece now. Bring me forward.", "The queens are off. Let me out, I want to play."], seed)))
            else:
                lines.append((55, "proud", _pick(["Centralised, the way an endgame king should be.", "Right in the middle of things. I love endgames.", "From here I reach both sides of the board."], seed)))
        else:
            zone = chess.SquareSet(chess.BB_KING_ATTACKS[sq])
            threats = sum(len(board.attackers(not c, s)) for s in zone)
            shield = 0
            for s in zone:
                if board.piece_type_at(s) == chess.PAWN and board.color_at(s) == c and _rank_from(c, s) > F["rank"]:
                    shield += 1
            castled = chess.square_file(sq) in (1, 2, 6) and F["rank"] == 1
            if threats >= 4:
                lines.append((85, "scared", _pick(["Lots of their pieces are aiming at me. I don't like this.", "I can feel the attack coming. Shore up my defences.", "Too many enemy pieces near me. This is getting dangerous."], seed)))
            elif shield <= 1 and not F["endgame"]:
                lines.append((60, "worried", _pick(["My pawn shield is thin. I feel draughty.", "Not many pawns in front of me. I feel exposed.", "Where did my pawn cover go?"], seed)))
            elif castled and shield >= 2:
                lines.append((45, "calm", _pick(["Castled and tucked in. All good here.", "Safe behind my pawns.", "Nice and cosy. Leave my pawns where they are."], seed)))
            elif chess.square_file(sq) in (3, 4) and F["rank"] == 1 and board.fullmove_number > 10 and (board.has_castling_rights(c)):
                lines.append((58, "worried", _pick(["Still in the centre. Castle me, please.", "I'd feel safer castled.", "Shouldn't I be castled by now?"], seed)))
    elif t == chess.PAWN:
        f = chess.square_file(sq)
        own_pawns = board.pieces(chess.PAWN, c)
        isolated = not any(abs(chess.square_file(s) - f) == 1 for s in own_pawns)
        doubled = sum(1 for s in own_pawns if chess.square_file(s) == f) >= 2
        front = sq + (8 if c == chess.WHITE else -8)
        blocked = 0 <= front < 64 and board.piece_at(front) is not None
        if _passed(board, c, sq):
            r = F["rank"]
            if r >= 6:
                lines.append((88, "excited", _pick([f"I'm almost there! {8 - r} more step{'s' if 8 - r != 1 else ''} and I'm a queen!", "Passed and nearly home. Push me!", "Can you see the last rank? I can."], seed)))
            else:
                lines.append((66, "happy", _pick(["I'm a passed pawn. Nothing can stop me but pieces.", "No pawn in my way all the way down. Passed!", "Passed pawn. Push me and they'll have to deal with me."], seed)))
            if not blocked:
                dream = front
        if isolated and len(own_pawns) >= 3:
            lines.append((52, "sad", _pick(["I'm isolated. No pawn next to me can ever help.", "All alone on my file. Isolated pawns get picked off.", "No friends on either side. I'm a target."], seed)))
        if doubled:
            lines.append((48, "sad", _pick(["Two of us on one file. It's crowded in here.", "Doubled. We get in each other's way.", "I've got a pawn stacked on my file. Not ideal."], seed)))
        if blocked and not _passed(board, c, sq):
            lines.append((35, "bored", _pick(["Something is sitting right in front of me.", "Blocked. I'm a wall now.", "I can't go forward. I'll just hold the line."], seed)))

    # what it is going after: enemy pieces it attacks that are loose or worth more than it
    targets = []
    for s2 in board.attacks(sq):
        q = board.piece_at(s2)
        if q is None or q.color == c or q.piece_type == chess.KING:
            continue
        loose = not board.attackers(not c, s2)
        gang = len(board.attackers(c, s2)) > len(board.attackers(not c, s2))
        if loose or VALUE[q.piece_type] > VALUE[t] or gang:
            targets.append((VALUE[q.piece_type] + (2 if loose else 0) + (1 if gang else 0), s2, q, loose, gang))
    enemy_king = board.king(not c)
    if enemy_king is not None and enemy_king in board.attacks(sq) and t != chess.KING:
        if targets:
            _, s2, q, *_ = max(targets, key=lambda x: x[0])
            lines.append((80, "excited", _pick([f"Check, and the {NAME[q.piece_type]} on {chess.square_name(s2)} is next!", f"A fork: their king and the {NAME[q.piece_type]} on {chess.square_name(s2)}."], seed)))
            targets = []
        else:
            lines.append((58, "proud", _pick(["I'm giving check.", "Check! Their king has to deal with me.", "Their king is in my line of fire."], seed)))
    if targets and t != chess.KING:
        targets.sort(key=lambda x: -x[0])
        _, s2, q, loose, gang = targets[0]
        what = f"the {NAME[q.piece_type]} on {chess.square_name(s2)}"
        if len(targets) >= 2:
            lines.append((75, "excited", _pick([f"I'm hitting two things at once: {what} and the {NAME[targets[1][2].piece_type]} on {chess.square_name(targets[1][1])}.",
                                                f"A fork! {what[0].upper() + what[1:]} and the {NAME[targets[1][2].piece_type]} on {chess.square_name(targets[1][1])} are both mine to take."], seed)))
        else:
            if gang and not loose and VALUE[q.piece_type] <= VALUE[t]:
                n_us, n_them = len(board.attackers(c, s2)), len(board.attackers(not c, s2))
                lines.append((52, "excited", _pick([f"We're ganging up on {what}: {n_us} of us, {n_them} defender{'s' if n_them != 1 else ''}.",
                                                    f"{what[0].upper() + what[1:]} is a weak spot. We have it outnumbered, {n_us} to {n_them}."], seed)))
            else:
                lines.append((50 if loose else 46, "happy", _pick([f"I've got my eye on {what}{', and nobody guards it' if loose else ''}.",
                                                                    f"I'm attacking {what}{'. It is loose' if loose else ''}.",
                                                                    f"{what[0].upper() + what[1:]} is in my sights."], seed)))
    if not lines:
        if F["mobility"] == 0 and t != chess.PAWN:
            lines.append((30, "sad", _pick(["I can't move at all.", "No moves for me right now.", "Stuck."], seed)))
        elif F["defended"] and not F["attacked"]:
            lines.append((20, "calm", _pick(["Defended and doing my job.", "All quiet here.", "I'm fine where I am."], seed)))
        else:
            lines.append((20, "calm", _pick(["Nothing to report.", "I'm waiting for my moment.", "Quiet position. I'm watching."], seed)))

    lines.sort(key=lambda x: -x[0])
    seen, out = set(), []
    for pr, mood, text in lines:
        if text not in seen:
            seen.add(text)
            out.append((pr, mood, text))
    return {"piece": name, "color": "w" if c else "b", "square": sqn, "mood": out[0][1],
            "lines": [x[2] for x in out[:3]], "dream": chess.square_name(dream) if dream is not None else None,
            "facts": {k: (bool(v) if isinstance(v, bool) else v) for k, v in F.items() if k not in ("type", "color")}}
