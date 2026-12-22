"""
engine/explain.py -- "Why this move": say in plain words what a move does.

Two sources, kept apart:

  * the facts come from Stockfish: the line it expects after the move, what that line wins or
    loses, the threat the opponent had (a null-move search), and how the move compares with the
    best one. Everything said about material and mates is read off those lines, not guessed.
  * the picture of what Tabula's network "looks at" comes from the network alone: its policy
    (how much it likes each legal move before any search) and its value for the position.

The functions that turn lines into sentences are pure (no engine needed) and tested in
tests/test_explain.py.
"""
from typing import List, Optional, Tuple

import chess

from engine.brilliant import PV, sacrifice_amount, win_pct

NAME = {chess.PAWN: "pawn", chess.KNIGHT: "knight", chess.BISHOP: "bishop", chess.ROOK: "rook",
        chess.QUEEN: "queen", chess.KING: "king"}
CENTRE = {chess.D4, chess.E4, chess.D5, chess.E5}
START_MINORS = {chess.B1, chess.G1, chess.C1, chess.F1, chess.B8, chess.G8, chess.C8, chess.F8}


def _art(piece_type: int) -> str:
    return "the queen" if piece_type == chess.QUEEN else "a " + NAME[piece_type]


def _join(parts: List[str]) -> str:
    return parts[0] if len(parts) == 1 else ", ".join(parts[:-1]) + " and " + parts[-1]


# ---------------------------------------------------------------------------
# what a line wins or loses
# ---------------------------------------------------------------------------
def material_story(board: chess.Board, pv: List[chess.Move], plies: int = 8) -> dict:
    """Follow the line and count what each side takes. The count runs for `plies` half-moves and
    then on to the end of any exchange still in progress (a capture or a check), so a line cut in
    the middle of a trade is not reported as a win.
    Returns {"net", "won", "lost", "promo", "when"}: material (pawns) the mover ends up ahead by,
    the piece types it took and lost, promotion gains, and the mover's move number of its last gain."""
    b = board.copy(stack=False)
    me = board.turn
    won, lost, promo, when = [], [], 0, 0
    last_forcing = False
    for i, mv in enumerate(pv[:16]):
        if i >= plies and not last_forcing:
            break
        if mv not in b.legal_moves:
            break
        cap = chess.PAWN if b.is_en_passant(mv) else b.piece_type_at(mv.to_square) if b.is_capture(mv) else None
        mine = b.turn == me
        if cap:
            (won if mine else lost).append(cap)
            if mine:
                when = i // 2 + 1
        if mv.promotion:
            gain = PV[mv.promotion] - 1
            promo += gain if mine else -gain
            if mine:
                when = i // 2 + 1
        b.push(mv)
        last_forcing = bool(cap) or b.is_check()
    net = sum(PV[p] for p in won) - sum(PV[p] for p in lost) + promo
    return {"net": net, "won": won, "lost": lost, "promo": promo, "when": when}


def gain_phrase(story: dict) -> Optional[str]:
    """ "wins a knight", "wins the exchange", "comes out 2 points ahead"; None if nothing is won."""
    net, won, lost = story["net"], sorted(story["won"], key=lambda p: -PV[p]), sorted(story["lost"], key=lambda p: -PV[p])
    if net <= 0:
        return None
    if story["promo"] > 0 and not lost:
        return "queens a pawn" if story["promo"] >= 8 else "promotes a pawn"
    if not lost:
        if len(won) <= 2:
            return "wins " + _join([_art(p) for p in won])
        return f"wins material ({net} points)"
    # took more than it gave back: cancel the even trades and describe what is left
    w, l = won[:], lost[:]
    for p in lost:
        for q in w:
            if PV[q] == PV[p]:
                w.remove(q)
                l.remove(p)
                break
    if w and not l and len(w) <= 2:
        return "wins " + _join([_art(p) for p in w])
    if w == [chess.ROOK] and len(l) == 1 and l[0] in (chess.KNIGHT, chess.BISHOP):
        return "wins the exchange (a rook for a " + NAME[l[0]] + ")"
    if w and l and len(w) <= 2 and len(l) <= 2:
        return "wins " + _join([_art(p) for p in w]) + " for " + _join([_art(p) for p in l])
    return f"comes out {net} point{'s' if net != 1 else ''} ahead after the exchanges"


def loss_phrase(story: dict) -> Optional[str]:
    """ "loses a knight", "loses the exchange", "ends up 3 points down"; None if nothing is lost."""
    flipped = {"net": -story["net"], "won": story["lost"], "lost": story["won"], "promo": -story["promo"], "when": 0}
    g = gain_phrase(flipped)
    if g is None:
        return None
    if g.startswith("wins "):
        return "loses " + g[5:]
    if g.startswith("comes out "):
        return "ends up " + g[10:].replace("ahead", "down")
    return "lets the opponent " + ("queen a pawn" if "queens" in g else "promote a pawn")


def trade_phrase(story: dict) -> Optional[str]:
    """An even exchange: "trades queens", "trades a bishop for a knight"."""
    won, lost = story["won"], story["lost"]
    if story["net"] != 0 or not won or not lost or story["promo"]:
        return None
    if len(won) == 1 and len(lost) == 1:
        if won[0] == lost[0]:
            return f"trades {NAME[won[0]]}s"
        return f"trades {_art(lost[0])} for {_art(won[0])}"
    return "trades pieces"


# ---------------------------------------------------------------------------
# what the move does on the board (no engine)
# ---------------------------------------------------------------------------
def _loose(b: chess.Board, sq: int) -> bool:
    """Is the piece on `sq` attacked and either undefended or attacked by something cheaper?"""
    p = b.piece_at(sq)
    if p is None or p.piece_type == chess.KING:
        return False
    att = b.attackers(not p.color, sq)
    if not att:
        return False
    cheapest = min(PV[b.piece_type_at(a)] or 100 for a in att)
    return not b.attackers(p.color, sq) or cheapest < PV[p.piece_type]


def _passed(b: chess.Board, sq: int, color: bool) -> bool:
    f, r = chess.square_file(sq), chess.square_rank(sq)
    for ps in b.pieces(chess.PAWN, not color):
        pf, pr = chess.square_file(ps), chess.square_rank(ps)
        if abs(pf - f) <= 1 and (pr > r if color == chess.WHITE else pr < r):
            return False
    return True


def board_facts(board: chess.Board, mv: chess.Move) -> List[Tuple[int, str]]:
    """Things the move visibly does, as (priority, phrase): lower numbers are said first."""
    me = board.turn
    piece = board.piece_type_at(mv.from_square)
    out: List[Tuple[int, str]] = []
    after = board.copy(stack=False)
    after.push(mv)
    if after.is_checkmate():
        return [(0, "is checkmate")]
    safe = not _loose(after, mv.to_square)

    # what the moved piece now attacks: bigger pieces, or pieces nobody defends
    targets = []
    if safe and piece != chess.KING:
        for sq in after.attacks(mv.to_square):
            t = after.piece_at(sq)
            if t is None or t.color == me:
                continue
            if t.piece_type == chess.KING or PV[t.piece_type] > PV[piece] or (t.piece_type != chess.PAWN and not after.attackers(not me, sq)):
                targets.append(t.piece_type)
    targets.sort(key=lambda p: (p != chess.KING, -PV[p]))
    if len(targets) >= 2:
        out.append((11, "forks the " + _join([NAME[p] for p in targets[:3]])))
    elif len(targets) == 1 and targets[0] != chess.KING:
        out.append((34, f"attacks the {NAME[targets[0]]}"))
    elif not targets and piece != chess.KING and safe:
        # no direct win, but it may tip the balance on a square: more attackers than defenders now
        for sq in after.attacks(mv.to_square):
            t = after.piece_at(sq)
            if t is None or t.color == me or t.piece_type == chess.KING:
                continue
            if len(after.attackers(me, sq)) > len(after.attackers(not me, sq)) and \
                    len(board.attackers(me, sq)) <= len(board.attackers(not me, sq)):
                out.append((38, f"adds pressure on the {NAME[t.piece_type]} on {chess.square_name(sq)}"))
                break

    # a sacrifice: it leaves material to be taken (the same measure the Brilliant rule uses)
    sac = sacrifice_amount(board, mv)
    if sac >= 2 and piece not in (chess.KING, chess.PAWN):
        out.append((6, f"sacrifices the {NAME[piece]}"))

    # defence: it steps out of an attack, or protects something that was loose
    if _loose(board, mv.from_square) and safe and piece != chess.PAWN:
        out.append((30, f"moves the {NAME[piece]} out of danger"))
    saved = [sq for sq, p in board.piece_map().items()
             if p.color == me and sq != mv.from_square and p.piece_type not in (chess.KING, chess.PAWN)
             and _loose(board, sq) and not _loose(after, sq)]
    if saved:
        s = max(saved, key=lambda q: PV[board.piece_type_at(q)])
        out.append((32, f"defends the {NAME[board.piece_type_at(s)]} on {chess.square_name(s)}"))
    if board.is_check():
        out.append((36, "gets out of check"))

    if after.is_check():
        out.append((40, "gives check"))
    if board.is_castling(mv):
        out.append((44, "castles: the king is tucked away and the rook comes into play"))
    if mv.promotion:
        out.append((10, f"promotes to a {NAME[mv.promotion]}"))

    # quieter, positional reasons
    rank = chess.square_rank(mv.to_square) if me == chess.WHITE else 7 - chess.square_rank(mv.to_square)
    majors = sum(len(board.pieces(t, c)) * PV[t] for t in (chess.KNIGHT, chess.BISHOP, chess.ROOK, chess.QUEEN) for c in (True, False))
    if piece == chess.PAWN and not mv.promotion:
        if _passed(after, mv.to_square, me) and rank >= 4:
            out.append((46, "pushes the passed pawn" + (", one step from queening" if rank == 6 else "")))
        elif mv.to_square in CENTRE and board.fullmove_number <= 12:
            out.append((52, "takes space in the centre"))
    if piece in (chess.KNIGHT, chess.BISHOP) and mv.from_square in START_MINORS and board.fullmove_number <= 14 and not board.is_capture(mv):
        out.append((54, f"develops the {NAME[piece]}"))
    if piece == chess.ROOK and not board.is_capture(mv):
        f = chess.square_file(mv.to_square)
        mine = any(chess.square_file(s) == f for s in after.pieces(chess.PAWN, me))
        theirs = any(chess.square_file(s) == f for s in after.pieces(chess.PAWN, not me))
        if not mine and not theirs:
            out.append((50, "puts the rook on the open file"))
        elif not mine:
            out.append((53, "puts the rook on a half-open file"))
        elif rank == 6:
            out.append((48, "puts the rook on the seventh rank"))
    if piece == chess.KING and not board.is_castling(mv) and majors <= 20 and not board.is_check():
        out.append((56, "brings the king into the game"))
    return sorted(out)


# ---------------------------------------------------------------------------
# putting it together
# ---------------------------------------------------------------------------
def _mate(info: dict, board: chess.Board) -> Optional[int]:
    sc = info.get("score")
    return sc.pov(board.turn).mate() if sc is not None else None


def reasons(board: chess.Board, mv: chess.Move, pv: List[chess.Move], mate: Optional[int], before: float,
            threat: Optional[dict] = None, recapture: Optional[int] = None) -> List[str]:
    """Every true thing worth saying about a (good) move, most important first.
    recapture: the piece type the opponent has just taken on this move's target square, if any. Taking
    back is then said as that, not as "wins a knight"."""
    story = material_story(board, pv)
    if recapture is not None and not (board.is_capture(mv)):
        recapture = None
    facts = board_facts(board, mv)
    out: List[Tuple[int, str]] = list(facts)
    if facts and facts[0][0] == 0:
        return ["is checkmate"]
    if mate is not None and mate > 0:
        out.append((2, f"forces checkmate in {mate}"))
    gain = gain_phrase(story)
    if mv.promotion and gain and gain.split()[0] in ("queens", "promotes"):
        gain = None                                   # already said: "promotes to a queen"
    if recapture is not None:
        ahead = story["net"] - PV[recapture]
        out.append((12, f"takes back on {chess.square_name(mv.to_square)}" +
                    (f" and comes out {ahead} point{'s' if ahead != 1 else ''} ahead" if ahead >= 1 else "")))
        gain = threat = None
    if gain and not (mate is not None and mate > 0):
        when = story["when"]
        out.append((12, gain + (f" in {when} moves" if when >= 2 else "")))
    if threat and story["net"] > -2 and not (mate is not None and mate < 0):
        said = threat.get("why") and "#" not in threat["san"]          # "...Qxf7#" needs no "which is checkmate"
        out.append((16, f"stops the threat of {threat['san']}" + (f", which {threat['why']}" if said else "")))
    trade = trade_phrase(story) if recapture is None else None
    if recapture is not None:
        pass
    elif trade and board.is_capture(mv):
        out.append((42 if before < 62 else 26, trade + (", simplifying while ahead" if before >= 62 else "")))
    elif board.is_capture(mv) and not gain:
        victim = chess.PAWN if board.is_en_passant(mv) else board.piece_type_at(mv.to_square)
        out.append((43, f"takes the {NAME[victim]}"))
    seen, uniq = set(), []
    for _, text in sorted(out):
        if text not in seen:
            seen.add(text)
            uniq.append(text)
    return uniq


def verdict(loss: float, is_best: bool) -> str:
    """The same bands as the game review (static/app.js classifyMove), in win% lost."""
    if is_best:
        return "best"
    if loss < 2.0:
        return "excellent"
    if loss < 5.0:
        return "good"
    if loss < 10.0:
        return "inaccuracy"
    if loss < 18.0:
        return "mistake"
    return "blunder"


LEAD = {"inaccuracy": "is an inaccuracy", "mistake": "is a mistake", "blunder": "is a blunder", "miss": "is a miss"}

# What the page has already said about the move. The game review, or the analysis running on the board, looked at it
# for longer than the short look taken here, so the words keep to that label, those percentages and that better move:
# the badge on the board and the explanation beside it never disagree.
_FINE = ("best", "great", "brilliant")
_LABELS = _FINE + ("excellent", "good", "inaccuracy", "mistake", "blunder", "miss", "book", "obvious")


def settle(known, board: chess.Board, mv: chess.Move) -> Optional[dict]:
    """The page's label for the move, checked: {"v", "best", "before", "after"}, or None without one."""
    if not isinstance(known, dict) or known.get("cls") not in _LABELS:
        return None
    best = None
    try:
        best = chess.Move.from_uci(str(known.get("best") or ""))
        if best not in board.legal_moves:
            best = None
    except ValueError:
        pass
    num = lambda k: float(known[k]) if isinstance(known.get(k), (int, float)) and 0 <= known[k] <= 100 else None
    cls = known["cls"]
    return {"v": "best" if cls in _FINE else cls, "best": best, "before": num("before"), "after": num("after")}


def compose(board: chess.Board, mv: chess.Move, played: dict, best: dict, threat: Optional[dict] = None,
            recapture: Optional[Tuple[int, int]] = None, label: Optional[str] = None) -> dict:
    """played / best: {"move", "pv", "win", "mate"} (win = expected score % for the mover). label: the page's own
    word for the move, when it has one ("book" and "obvious" are never called worse than playable).
    Returns the explanation: verdict, headline, extra points, the best move with its reason, and
    the parts on their own ("reason": what a good move does, "problem": what a bad one costs)."""
    san = board.san(mv)
    is_best = mv == best["move"]
    loss = max(0.0, best["win"] - played["win"])
    v = verdict(loss, is_best)
    mated = played["mate"] is not None and played["mate"] < 0
    if mated and not (best["mate"] is not None and best["mate"] < 0):
        v = "blunder"                                  # it walks into a mate the best move avoids, whatever the percentages say
    if label in ("book", "obvious"):
        v = v if v in ("best", "excellent") else "good"
    elif label:
        v = label
    rc = lambda m: recapture[1] if recapture and m.to_square == recapture[0] else None    # (square, piece taken)
    why = [] if mated else reasons(board, mv, played["pv"], played["mate"], best["win"], threat, rc(mv))
    best_san = board.san(best["move"])
    best_why = reasons(board, best["move"], best["pv"], best["mate"], best["win"], threat, rc(best["move"])) if not is_best else []
    story = material_story(board, played["pv"])
    res = {"san": san, "verdict": v, "loss": round(loss, 1), "also": [], "win": round(played["win"], 1),
           "reason": why[0] if why else None, "problem": None,
           "best": None if is_best else {"san": best_san, "uci": best["move"].uci(), "win": round(best["win"], 1),
                                         "why": best_why[0] if best_why else None}}
    if v in ("best", "excellent"):
        if mated:
            res["headline"] = f"{san} cannot stop checkmate in {-played['mate']}; nothing can."
        elif why:
            res["headline"] = f"{san} {why[0]}."
            res["also"] = [w[0].upper() + w[1:] + "." for w in why[1:3]]
        else:
            res["headline"] = f"{san} is a quiet move that keeps the position healthy."
        if not is_best:
            res["also"] = res["also"][:1] + [f"{best_san} was just as good." if loss < 0.5 else
                                             f"{best_san} was a touch more exact" + (f": it {best_why[0]}." if best_why else ".")]
        return res
    # a move that gives something away: say what, then what was better
    if mated:
        bad = f"allows checkmate in {-played['mate']}"
    else:
        bad = loss_phrase(story)
        if not bad and best["mate"] is not None and best["mate"] > 0:
            bad = f"misses checkmate in {best['mate']}"
        if not bad:
            g = gain_phrase(material_story(board, best["pv"]))
            bad = f"misses the chance to {_infinitive(g)}" if g and best_why and any(w.startswith(g) for w in best_why) else None
    res["problem"] = bad
    if v == "good":
        res["headline"] = f"{san} is playable" + (f", though it {bad}." if bad else ".")
        if why:
            res["also"].append(f"It {why[0]}.")
    else:
        res["headline"] = f"{san} {LEAD[v]}" + (f": it {bad}." if bad else f": it gives up about {round(loss)}% of the winning chances.")
    same = bool(best_why and why and best_why[0] == why[0])
    res["also"].append(f"Better was {best_san}" + (", which does the same job without the cost." if same else f", which {best_why[0]}." if best_why else "."))
    return res


def _infinitive(phrase: str) -> str:
    """ "wins a knight" -> "win a knight" (for "misses the chance to ...")."""
    for a, b in (("wins ", "win "), ("comes out ", "come out "), ("queens ", "queen "), ("promotes ", "promote ")):
        if phrase.startswith(a):
            return b + phrase[len(a):]
    return phrase


# ---------------------------------------------------------------------------
# the network's view (no search)
# ---------------------------------------------------------------------------
def network_view(evaluator, board: chess.Board, played: Optional[chess.Move] = None, top: int = 5) -> Optional[dict]:
    """Tabula's raw instinct for the position: its favourite moves with their policy shares, its
    win estimate, and a heat map (how much policy lands on each square)."""
    import numpy as np
    from engine import fastboard as fb
    moves, idx = fb.legal_moves_with_indices(board)
    if not moves:
        return None
    logits, values, _ = evaluator(fb.board_planes(board)[None])
    l = np.asarray(logits[0])[idx].astype(np.float64)
    l -= l.max()
    p = np.exp(l)
    p /= p.sum()
    order = sorted(range(len(moves)), key=lambda i: -p[i])
    heat = {}
    for i, mv in enumerate(moves):
        heat[mv.to_square] = heat.get(mv.to_square, 0.0) + float(p[i])
    top_heat = max(heat.values())
    out = {"win": round((float(values[0]) + 1) * 50, 1),
           "top": [{"uci": moves[i].uci(), "san": board.san(moves[i]), "p": round(float(p[i]) * 100, 1)} for i in order[:top]],
           "heat": {chess.square_name(sq): round(v / top_heat, 3) for sq, v in heat.items() if v / top_heat >= 0.04},
           "moves": len(moves)}
    if played is not None and played in moves:
        k = moves.index(played)
        out["played"] = {"rank": order.index(k) + 1, "p": round(float(p[k]) * 100, 1)}
    return out


# ---------------------------------------------------------------------------
# with Stockfish
# ---------------------------------------------------------------------------
async def find_threat(eng, board: chess.Board, limit, game=None) -> Optional[dict]:
    """What the opponent would do if the mover passed: reported only when it wins a piece's worth
    or mates."""
    if board.is_check():
        return None
    nb = board.copy(stack=False)                       # the same position with the other side to move
    nb.turn = not nb.turn
    nb.ep_square = None
    if not nb.is_valid() or not any(nb.legal_moves):
        return None
    info = await eng.analyse(nb, limit, game=game)
    pv = info.get("pv") or []
    if not pv:
        return None
    m = _mate(info, nb)
    story = material_story(nb, pv)
    if m is not None and m > 0:
        why = "is checkmate" if m == 1 else f"mates in {m}"
    elif story["net"] >= 2:
        why = gain_phrase(story)
    else:
        return None
    dots = "…" if nb.turn == chess.BLACK else ""
    return {"uci": pv[0].uci(), "san": dots + nb.san(pv[0]), "why": why}


async def explain(eng, board: chess.Board, mv: chess.Move, seconds: float = 0.4, game=None, known=None) -> dict:
    """Stockfish's side of the explanation for `mv` played on `board`. known: what the page already says about the
    move, {"cls", "best", "before", "after"} (see settle)."""
    k = settle(known, board, mv)
    limit = chess.engine.Limit(time=seconds)
    infos = await eng.analyse(board, limit, multipv=2, game=game)
    if isinstance(infos, dict):
        infos = [infos]
    infos = [i for i in infos if i.get("pv")]

    def pack(info):
        return {"move": info["pv"][0], "pv": list(info["pv"]), "win": win_pct(info, board), "mate": _mate(info, board)}
    best = pack(infos[0])
    played = next((pack(i) for i in infos if i["pv"][0] == mv), None)
    if played is None:
        info = await eng.analyse(board, chess.engine.Limit(time=seconds * 0.7), root_moves=[mv], game=game)
        played = pack(info)
        if played["win"] > best["win"]:           # a shallower look can flatter the move: never above the best
            played["win"] = best["win"]
    if k:
        if k["v"] == "best":
            best = played
        elif k["v"] not in ("book", "obvious"):
            want = k["best"] if k["best"] and k["best"] != mv else best["move"] if best["move"] != mv else None
            if want is None:                          # the label says there was better and names nothing: the second line
                want = next((i["pv"][0] for i in infos if i["pv"][0] != mv), None)
            if want is None:
                k = None                              # (one legal move: there was nothing better)
            elif want != best["move"]:
                other = next((pack(i) for i in infos if i["pv"][0] == want), None)
                best = other or pack(await eng.analyse(board, chess.engine.Limit(time=seconds * 0.5), root_moves=[want], game=game))
        if k and k["before"] is not None and k["after"] is not None and k["v"] not in ("book", "obvious"):
            best, played = dict(best, win=max(k["before"], k["after"])), dict(played, win=k["after"])
            if k["v"] == "best":
                best = played
    threat = await find_threat(eng, board, chess.engine.Limit(time=max(0.08, seconds * 0.35)), game=game)
    recapture = None
    if board.move_stack:                              # did the opponent just take something? then taking back is no "win"
        prev = board.peek()
        pb = board.copy()
        pb.pop()
        if pb.is_capture(prev):
            recapture = (prev.to_square, chess.PAWN if pb.is_en_passant(prev) else pb.piece_type_at(prev.to_square))
    res = compose(board, mv, played, best, threat, recapture, k["v"] if k else None)
    b = board.copy(stack=False)
    line = []
    for m in played["pv"][:8]:
        if m not in b.legal_moves:
            break
        line.append(b.san(m))
        b.push(m)
    res["line"] = line
    res["threat"] = threat
    return res
