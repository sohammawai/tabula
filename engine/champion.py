"""The champion: one voice at the microphone, a former world champion talking a live game through.

Nothing it says is a stored sentence. Each remark is written on the spot by a language model running on this
computer (Ollama, https://ollama.com), from the facts of this game only: the players and their styles, the event and
the standings, the moves so far, the opening, how the page judged the move, Stockfish's view and main line, what is
hanging, the plans each side has, the clock, and what the champion already said. Anything it says about a move is
checked against those facts: a remark that names a move that is not in them is thrown away, so it cannot talk about
moves that never happened.

The booth (engine/booth.py) still decides *when* there is something worth saying (and its notes go along as talking
points); the champion decides *what* to say.

One request at a time goes to the model, newest and most important first; a remark about a move the game has long
left behind is dropped instead of said late.
"""
from __future__ import annotations

import json
import re
import threading
import time
import urllib.error
import urllib.request
from typing import Callable, Dict, List, Optional

import chess
import chess.engine

from engine import booth as B

DEFAULT_URL = "http://127.0.0.1:11434"
# the models we look for first, best first; any other model you have works too
PREFER = ["qwen2.5:14b", "qwen3:14b", "qwen2.5:7b", "qwen3:8b", "llama3.1:8b", "gemma3:12b", "gemma3:4b", "mistral-nemo",
          "qwen2.5:3b", "llama3.2:3b", "phi4-mini", "gemma2:2b", "llama3.2:1b"]
RECOMMEND = [
    {"model": "qwen2.5:7b", "label": "Qwen 2.5 7B", "size": "4.7 GB", "note": "the best commentary; wants about 8 GB of free memory"},
    {"model": "llama3.2:3b", "label": "Llama 3.2 3B", "size": "2.0 GB", "note": "quicker on a modest laptop, a little plainer"},
]
LENGTH = {"short": 32, "normal": 55, "long": 85}
SIDE = {chess.WHITE: "White", chess.BLACK: "Black"}
CLS_WORD = {"brilliant": "Brilliant (a sound sacrifice)", "great": "Great (the only good move)", "best": "the engine's best",
            "excellent": "Excellent", "good": "Good", "book": "a book move", "inaccuracy": "an Inaccuracy",
            "mistake": "a Mistake", "miss": "a Miss (a chance let go)", "blunder": "a Blunder"}


def clean_url(url: Optional[str]) -> str:
    u = (url or "").strip().rstrip("/") or DEFAULT_URL
    if not re.match(r"^https?://", u):
        u = "http://" + u
    return u


def _req(url: str, path: str, body: Optional[dict] = None, timeout: float = 5.0):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    r = urllib.request.Request(url + path, data=data, headers={"Content-Type": "application/json"} if data else {},
                               method="POST" if data is not None else "GET")
    return urllib.request.urlopen(r, timeout=timeout)


def _err(e: Exception) -> str:
    if isinstance(e, urllib.error.HTTPError):
        try:
            msg = json.loads(e.read().decode("utf-8", "replace")).get("error") or ""
        except Exception:
            msg = ""
        return f"Ollama answered {e.code}" + (f": {msg}" if msg else "")
    if isinstance(e, urllib.error.URLError):
        return "Ollama is not running at this address"
    if isinstance(e, TimeoutError) or "timed out" in str(e):
        return "Ollama took too long to answer"
    return str(e) or e.__class__.__name__


# ---------------------------------------------------------------- is Ollama there, which models, downloading one
_status: Dict[str, tuple] = {}
PULLS: Dict[str, dict] = {}          # model -> {status, done, total, error, finished}


def status(url: Optional[str] = None, force: bool = False) -> dict:
    url = clean_url(url)
    hit = _status.get(url)
    if hit and not force and time.time() - hit[0] < 15:
        out = dict(hit[1])
    else:
        try:
            with _req(url, "/api/tags", timeout=3) as r:
                j = json.loads(r.read().decode("utf-8"))
            models = [{"name": m.get("name") or m.get("model"), "size": m.get("size") or 0}
                      for m in (j.get("models") or []) if isinstance(m, dict) and (m.get("name") or m.get("model"))]
            models = [m for m in models if not re.search(r"embed|bge|minilm|nomic", m["name"], re.I)]
            out = {"ok": True, "url": url, "models": models, "error": None}
        except Exception as e:
            out = {"ok": False, "url": url, "models": [], "error": _err(e)}
        _status[url] = (time.time(), dict(out))
    out["pulls"] = {k: dict(v) for k, v in PULLS.items()}
    out["recommend"] = RECOMMEND
    return out


def pick_model(models: List[dict], wanted: Optional[str] = None) -> Optional[str]:
    names = [m["name"] for m in models]
    if wanted and wanted != "auto":
        for n in names:
            if n == wanted or n.split(":")[0] == wanted or n == wanted + ":latest":
                return n
    for p in PREFER:
        for n in names:
            if n == p or n.startswith(p + "-") or (":" not in p and n.split(":")[0] == p):
                return n
    return names[0] if names else None


def pull(url: Optional[str], model: str) -> dict:
    """Start downloading a model in Ollama (in the background); status() reports how far it has got."""
    url = clean_url(url)
    cur = PULLS.get(model)
    if cur and not cur.get("finished"):
        return cur
    PULLS[model] = {"status": "starting", "done": 0, "total": 0, "error": None, "finished": False}

    def run():
        p = PULLS[model]
        try:
            with _req(url, "/api/pull", {"model": model, "name": model, "stream": True}, timeout=60 * 60 * 6) as r:
                for raw in r:
                    try:
                        j = json.loads(raw.decode("utf-8"))
                    except ValueError:
                        continue
                    if j.get("error"):
                        raise RuntimeError(j["error"])
                    p["status"] = j.get("status") or p["status"]
                    if j.get("total"):
                        p["total"], p["done"] = int(j["total"]), int(j.get("completed") or 0)
            p["status"] = "success"
        except Exception as e:
            p["error"] = _err(e) if not isinstance(e, RuntimeError) else str(e)
        p["finished"] = True
        _status.pop(url, None)

    threading.Thread(target=run, daemon=True).start()
    return PULLS[model]


def chat(url: Optional[str], model: str, system: str, prompt: str, words: int = 38, timeout: float = 60.0) -> str:
    body = {"model": model, "stream": False, "keep_alive": "30m", "think": False,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": prompt}],
            "options": {"temperature": 0.85, "top_p": 0.92, "repeat_penalty": 1.12, "num_predict": int(words * 2.4) + 30, "num_ctx": 4096}}
    from engine import usage
    t0 = time.time()
    try:
        with _req(clean_url(url), "/api/chat", body, timeout=timeout) as r:
            j = json.loads(r.read().decode("utf-8"))
    except Exception as e:
        usage.record("ai", "ollama", "", model, False, error=_err(e), secs=time.time() - t0)
        raise RuntimeError(_err(e)) from None
    usage.record("ai", "ollama", "", model, True, tokens=int(j.get("eval_count") or 0), secs=time.time() - t0)
    return ((j.get("message") or {}).get("content") or "").strip()


# ---------------------------------------------------------------- who writes: the online pool, else this computer
from engine import llmpool as POOL                      # noqa: E402

PROVIDERS = POOL.PROVIDERS


def brain(cfg: dict) -> dict:
    """{kind: 'cloud'} when any online model is free to answer, else Ollama on this computer, else {error}."""
    if cfg.get("online", True) and POOL.available():
        return {"kind": "cloud", "model": "online"}
    err = None if POOL.keys() else "no online commentator key yet (Settings, Commentary)"
    if POOL.keys():
        err = "every online commentator is resting after its free limit"
    if cfg.get("local", True):
        st = status(cfg.get("url"))
        model = pick_model(st.get("models") or [], cfg.get("model"))
        if st.get("ok") and model:
            return {"kind": "ollama", "model": model, "note": err}
    return {"error": err or "no commentator available"}


def write(b: dict, cfg: dict, system: str, prompt: str, words: int, temperature: float = 0.8, fast: bool = False) -> str:
    if b["kind"] == "cloud":
        try:
            r = POOL.complete([{"role": "system", "content": system}, {"role": "user", "content": prompt}],
                              max_tokens=int(words * 2.6) + 90, budget=float(cfg.get("budget") or (8 if fast else 14)), temperature=temperature, fast=fast)
            b.update({"model": f"{r['label']} · {r['model']}", "provider": r["provider"]})
            return POOL.Answer(r["text"], r.get("cut", False))
        except RuntimeError as e:
            st = status(cfg.get("url")) if cfg.get("local", True) else {}
            model = pick_model(st.get("models") or [], cfg.get("model"))
            if not (st.get("ok") and model):
                raise
            b.update({"kind": "ollama", "model": model, "note": str(e)})
    return chat(cfg.get("url"), b["model"], system, prompt, words)


# ---------------------------------------------------------------- moves: checking them, and saying them
SAN_TOKEN = re.compile(r"(?<![A-Za-z0-9])(O-O-O|O-O|0-0-0|0-0|[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=?[QRBN])?|[a-h]x[a-h][1-8](?:=?[QRBN])?|[a-h][1-8]=?[QRBN])[+#]?[!?]*(?![A-Za-z0-9])")
PIECE = {"K": "king", "Q": "queen", "R": "rook", "B": "bishop", "N": "knight"}


def _norm(san: str) -> str:
    s = re.sub(r"[+#!?]", "", san).replace("0", "O")
    return re.sub(r"([a-h][18])([QRBN])$", r"\1=\2", s)


def spoken(san: str) -> str:
    """Nxe5+ -> 'knight takes e5, check' (what a voice should read, not the notation)."""
    s = san.strip()
    check = ", checkmate" if "#" in s else ", check" if "+" in s else ""
    s = _norm(s)
    if s in ("O-O", "O-O-O"):
        return ("castles long" if s == "O-O-O" else "castles") + check
    promo = ""
    m = re.search(r"=([QRBN])$", s)
    if m:
        promo = ", promoting to a " + PIECE[m.group(1)]
        s = s[: m.start()]
    if s[0] in PIECE:
        dest = s[-2:]
        return f"{PIECE[s[0]]} {'takes' if 'x' in s else 'to'} {dest}{promo}{check}"
    if "x" in s:
        return f"the {s[0]}-pawn takes {s[-2:]}{promo}{check}"
    return f"{s}{promo}{check}"


def allowed_moves(boards: List[chess.Board], sans: List[str]) -> set:
    ok = {_norm(s) for s in sans if s}
    for b in boards:
        for m in b.legal_moves:
            try:
                ok.add(_norm(b.san(m)))
            except Exception:
                pass
    return ok


def finish_text(raw: str, allowed: set, words: int) -> Optional[str]:
    """The model's answer as one spoken remark, or None if it is unusable (a made-up move, empty, a list...)."""
    t = re.sub(r"<think>.*?</think>", " ", raw or "", flags=re.S)
    t = re.sub(r"[*_#`>\[\]]", "", t)
    t = re.sub(r"\([^)]*\)", "", t)                                  # stage directions, asides
    t = re.sub(r"^\s*[\w .'-]{1,30}:\s+", "", t.strip())            # "Champion: ..."
    t = t.strip().strip('"').strip("\u201c\u201d").strip()
    t = re.sub(r"\s+", " ", t)
    t = re.sub(r"\s+([,.!?;:])", r"\1", t)
    # keep decimals and abbreviations inside their sentence while cutting it into sentences
    t = re.sub(r"(\d)\.(\d)", "\\1\u2024\\2", t)
    t = re.sub(r"\b(e\.g|i\.e|vs|etc|approx)\.", lambda m: m.group(0).replace(".", "\u2024"), t, flags=re.I)
    whole = re.findall(r"[^.!?]+[.!?]+[\"\u201d']?", t)
    tail = t[sum(len(x) for x in whole):].strip()
    # a last piece without its full stop was cut off (the model ran out of room): it is left out
    if tail and (getattr(raw, "cut", False) or not whole):
        tail = ""
    raw_sents = whole + ([tail] if tail else [])
    # a sentence that names a move not in the facts is dropped (small models invent moves); so is one that reads out an
    # engine number ("plus zero point three"): the rest is kept
    sents = [x.replace("\u2024", ".") for x in raw_sents
             if all(_norm(tok) in allowed for tok in SAN_TOKEN.findall(x)) and not re.search(r"\d\u2024\d|\d+ ?(%|percent)|tenths? of a pawn|centipawn", x, re.I)]
    sents = [SAN_TOKEN.sub(lambda m: spoken(m.group(0)), x) for x in sents]
    out = ""
    for s in sents[:3]:
        if out and len((out + s).split()) > words * 1.35:
            break
        out += s
    out = out.strip()
    if len(out.split()) < 4:
        return None
    if out[-1] not in ".!?":
        out += "."
    return out[0].upper() + out[1:]


# ---------------------------------------------------------------- arrows for what the champion talks about
_PW = {"king": chess.KING, "queen": chess.QUEEN, "rook": chess.ROOK, "bishop": chess.BISHOP, "knight": chess.KNIGHT, "pawn": chess.PAWN}
_SPOKEN = re.compile(r"\b(?:(king|queen|rook|bishop|knight|pawn)|([a-h])-?(?:pawn|file pawn)?)\s+(?:on\s+[a-h][1-8]\s+)?(to|takes|captures|goes to|comes to|drops back to|lands on|jumps to|heads to|recaptures on)\s+([a-h][1-8])\b"
                     r"|\b(castles(?:\s+long|\s+queenside)?|castling(?:\s+long|\s+queenside)?)\b"
                     r"|\b(?:plays|pushes|answers with|follows with|then)\s+([a-h][1-8])\b", re.I)


def arrows_for(text: str, b: chess.Board, prev: Optional[chess.Board], look: Optional[dict], played: Optional[str] = None) -> List[str]:
    """The moves a remark names, as from-to squares (uci, at most four, in the order they are said), found in the
    engine's lines, the threat, the move just played and the legal moves, so only real moves get an arrow."""
    pool: List[Tuple[chess.Board, chess.Move]] = []
    if prev is not None and played:
        try:
            mv0 = chess.Move.from_uci(played)
            if mv0 in prev.legal_moves:
                pool.append((prev, mv0))                       # the move just played comes first
        except ValueError:
            pass

    def walk(start: chess.Board, sans: List[str]):
        bb = start.copy(stack=False)
        for sn in sans:
            try:
                mv = bb.parse_san(sn)
            except ValueError:
                return
            pool.append((bb.copy(stack=False), mv))
            bb.push(mv)

    for c in ((look or {}).get("cands") or []):
        walk(b, c["line"])
    th = (look or {}).get("threat")
    if th:
        nb = chess.Board(b.fen())
        nb.turn, nb.ep_square = not b.turn, None
        if nb.is_valid():
            walk(nb, th["line"])
    pool.extend((b, mv) for mv in b.legal_moves)
    if prev is not None:
        pool.extend((prev, mv) for mv in prev.legal_moves)
    out: List[str] = []
    for m in _SPOKEN.finditer(text or ""):
        if m.group(6):
            to6 = chess.parse_square(m.group(6).lower())
            want = lambda bd, mv, to6=to6: mv.to_square == to6
        elif m.group(5):
            long_ = bool(re.search(r"long|queen", m.group(5), re.I))
            want = lambda bd, mv: bd.is_castling(mv) and (bd.is_queenside_castling(mv) == long_)
        else:
            pt = _PW.get((m.group(1) or "").lower()) if m.group(1) else chess.PAWN
            fl = (m.group(2) or "").lower()
            to = chess.parse_square(m.group(4).lower())
            cap = m.group(3).lower() in ("takes", "captures", "recaptures on")

            def want(bd, mv, pt=pt, fl=fl, to=to, cap=cap):
                pc = bd.piece_at(mv.from_square)
                return (pc and pc.piece_type == pt and mv.to_square == to and (not fl or chess.square_file(mv.from_square) == "abcdefgh".index(fl))
                        and (not cap or bd.is_capture(mv)))
        for bd, mv in pool:
            if want(bd, mv):
                u = mv.uci()[:4]
                if u not in out:
                    out.append(u)
                break
        if len(out) >= 4:
            break
    return out


# ---------------------------------------------------------------- Stockfish's view, quickly
VALS = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9, chess.KING: 0}
PNAME = {chess.PAWN: "pawn", chess.KNIGHT: "knight", chess.BISHOP: "bishop", chess.ROOK: "rook", chess.QUEEN: "queen", chess.KING: "king"}


def _pv_san(b: chess.Board, pv, n: int = 6) -> List[str]:
    out, bb = [], b.copy()
    for m in (pv or [])[:n]:
        if m not in bb.legal_moves:
            break
        out.append(bb.san(m))
        bb.push(m)
    return out


def _pawns(sc) -> str:
    w = sc.white()
    if w.mate() is not None:
        return f"mate in {abs(w.mate())} for {'White' if w.mate() > 0 else 'Black'}"
    return f"{(w.score() or 0) / 100:+.1f}"


class QuickEye:
    """A small Stockfish of the champion's own (one thread): the three best moves with their lines, and the threat
    (what the side that just moved would play if it could move again)."""

    def __init__(self, path_fn: Callable[[], Optional[str]]):
        self.path_fn, self.eng, self.lock = path_fn, None, threading.Lock()

    def _engine(self):
        if self.eng is None:
            p = self.path_fn()
            if not p:
                return None
            self.eng = chess.engine.SimpleEngine.popen_uci(p)
            self.eng.configure({k: v for k, v in {"Threads": 1, "Hash": 32}.items() if k in self.eng.options})
        return self.eng

    def look(self, b: chess.Board, secs: float = 0.35) -> Optional[dict]:
        if b.is_game_over():
            return None
        with self.lock:
            try:
                eng = self._engine()
                if not eng:
                    return None
                infos = eng.analyse(b, chess.engine.Limit(time=secs), multipv=3)
                threat = None
                if not b.is_check():
                    nb = chess.Board(b.fen())                     # the same position, the other side to move
                    nb.turn, nb.ep_square = not b.turn, None
                    if nb.is_valid() and not nb.is_game_over():
                        ti = eng.analyse(nb, chess.engine.Limit(time=secs * 0.4))
                        tpv = _pv_san(nb, ti.get("pv"), 3)
                        if tpv and ti.get("score") is not None:
                            threat = {"line": tpv, "score": _pawns(ti["score"]), "cp": ti["score"].pov(nb.turn).score(mate_score=10000)}
            except Exception:
                try:
                    if self.eng:
                        self.eng.quit()
                except Exception:
                    pass
                self.eng = None
                return None
        if isinstance(infos, dict):
            infos = [infos]
        cands = []
        for inf in infos:
            if inf.get("score") is None or not inf.get("pv"):
                continue
            cands.append({"line": _pv_san(b, inf["pv"], 6), "score": _pawns(inf["score"]),
                          "cp": inf["score"].pov(b.turn).score(mate_score=10000)})
        if not cands:
            return None
        w = infos[0]["score"].white()
        return {"cp": w.score(), "mate": w.mate(), "line": cands[0]["line"], "cands": cands, "threat": threat, "board": b}


# ---------------------------------------------------------------- what the board shows (python-chess, no engine)
def _tactics(prev: chess.Board, b: chess.Board, move: chess.Move) -> List[str]:
    """Plain facts about the move just played: captures, checks, forks, pins, sacrifices, structure."""
    out = []
    try:
        mover = prev.turn
        piece = prev.piece_at(move.from_square)
        cap = prev.piece_at(move.to_square) or (chess.Piece(chess.PAWN, not mover) if prev.is_en_passant(move) else None)
        pn = PNAME[piece.piece_type] if piece else "piece"
        if cap:
            out.append(f"it captured a {PNAME[cap.piece_type]}")
        if b.is_check():
            out.append("it gives check")
        # attacked by the moved piece now
        targets = [s for s in b.attacks(move.to_square) if b.piece_at(s) and b.piece_at(s).color != mover
                   and (VALS[b.piece_at(s).piece_type] >= 3 or b.piece_at(s).piece_type == chess.KING)]
        if len(targets) >= 2:
            out.append(f"the {pn} on {chess.square_name(move.to_square)} now attacks " +
                       " and ".join(f"the {PNAME[b.piece_at(s).piece_type]} on {chess.square_name(s)}" for s in targets[:3]) + " (a fork)")
        # pins on the opponent
        for s in chess.SQUARES:
            pc = b.piece_at(s)
            if pc and pc.color != mover and pc.piece_type != chess.KING and b.is_pinned(not mover, s) and VALS[pc.piece_type] >= 3:
                out.append(f"the {PNAME[pc.piece_type]} on {chess.square_name(s)} is pinned to its king")
                break
        # is the moved piece hanging / a sacrifice?
        if b.is_attacked_by(not mover, move.to_square) and not b.is_attacked_by(mover, move.to_square) and piece and piece.piece_type != chess.KING:
            out.append(f"the {pn} on {chess.square_name(move.to_square)} can be taken and nothing defends it")
        elif piece and cap and VALS[piece.piece_type] > VALS[cap.piece_type] + 1 and b.is_attacked_by(not mover, move.to_square):
            out.append(f"it gives up the {pn} for less material: a sacrifice, unless the follow-up wins it back")
        if prev.is_castling(move):
            out.append("castling" + (" long" if chess.square_file(move.to_square) == 2 else ""))
        if piece and piece.piece_type == chess.PAWN:
            f = chess.square_file(move.to_square)
            ahead = [chess.square(ff, r) for ff in (f - 1, f, f + 1) if 0 <= ff < 8
                     for r in (range(chess.square_rank(move.to_square) + 1, 8) if mover == chess.WHITE else range(0, chess.square_rank(move.to_square)))]
            if not any(b.piece_at(q) == chess.Piece(chess.PAWN, not mover) for q in ahead):
                out.append(f"the pawn on {chess.square_name(move.to_square)} is a passed pawn")
        if move.promotion:
            out.append(f"it promotes to a {PNAME[move.promotion]}")
    except Exception:
        pass
    return out


def _king_safety(b: chess.Board) -> List[str]:
    out = []
    for c in (chess.WHITE, chess.BLACK):
        k = b.king(c)
        if k is None:
            continue
        zone = chess.SquareSet(chess.BB_KING_ATTACKS[k]) | chess.SquareSet.from_square(k)
        att = sum(len(b.attackers(not c, s)) for s in zone)
        shield = B.king_shield(b, c)
        if att >= 6:
            out.append(f"{SIDE[c]}'s king is under real pressure ({att} attacks on the squares around it)")
        elif shield <= 1 and B.phase(b) != "endgame" and B.castled(b, c):
            out.append(f"{SIDE[c]}'s king has thin pawn cover")
        if not B.castled(b, c) and B.phase(b) != "opening" and B.phase(b) != "endgame" and chess.square_file(k) in (3, 4):
            out.append(f"{SIDE[c]}'s king is still in the centre")
    return out


# ---------------------------------------------------------------- what the champion is told
def _who(p: dict, fallback: str) -> str:
    if not p:
        return fallback
    bits = [p.get("name") or fallback]
    if p.get("kind") == "you":
        bits.append("(the person watching this stream is playing this side)")
    if p.get("tag"):
        bits.append(f"[{p['tag']}]")
    if p.get("bio"):
        bits.append(f"- {p['bio']}")
    if p.get("arena"):
        bits.append(f"Record here: {p['arena']}.")
    return " ".join(bits)


def _structure(b: chess.Board, wn: str, bn: str) -> List[str]:
    """The lasting features of the position, in a few plain facts each way."""
    out = []
    for c, name in ((chess.WHITE, wn), (chess.BLACK, bn)):
        f = []
        try:
            iso = B.isolated(b, c)
            if iso:
                f.append("isolated pawn on " + ", ".join(B.sq(x) for x in iso[:2]))
            if B.doubled(b, c):
                f.append("doubled pawns")
            pp = B.passed(b, c)
            if pp:
                f.append("passed pawn on " + ", ".join(B.sq(x) for x in pp[:2]))
            op = B.outposts(b, c)
            if op:
                f.append("a knight outpost on " + B.sq(op[0]))
            if B.count(b, c, chess.BISHOP) >= 2 and B.count(b, not c, chess.BISHOP) < 2:
                f.append("the bishop pair")
            ho = B.half_open(b, c)
            if ho and B.phase(b) != "endgame":
                f.append("a half-open " + "abcdefgh"[ho[0]] + "-file")
            mob = sum(1 for m in (b if b.turn == c else _flip(b)).legal_moves) if not b.is_check() else None
            if mob is not None:
                f.append(f"{mob} legal moves")
            home = sum(1 for x in list(b.pieces(chess.KNIGHT, c)) + list(b.pieces(chess.BISHOP, c)) if chess.square_rank(x) == (0 if c == chess.WHITE else 7))
            if B.phase(b) == "opening" and home:
                f.append(f"{home} minor piece{'s' if home > 1 else ''} still at home")
        except Exception:
            pass
        if f:
            out.append(f"{name}: " + ", ".join(f))
    try:
        of = B.open_files(b)
        if of:
            out.append("open files: " + ", ".join("abcdefgh"[x] for x in of[:3]))
    except Exception:
        pass
    return out


def _flip(b: chess.Board) -> chess.Board:
    nb = b.copy(stack=False)
    nb.turn, nb.ep_square = not b.turn, None
    return nb


def _trend(ev: List[tuple], wn: str, bn: str) -> str:
    """The evaluation over the game so far, as a commentator would sum it up."""
    if len(ev) < 4:
        return ""
    w = [x for _, x in ev]
    now, then, top, low = w[-1], w[-min(8, len(w))], max(w), min(w)
    lead = lambda v: wn if v >= 50 else bn
    bits = []
    if abs(now - then) >= 20:
        bits.append(f"over the last few moves the game has swung toward {lead(now)}")
    elif 35 <= now <= 65:
        bits.append("the balance has held for a while" if 43 <= now <= 57 else f"{lead(now)} has kept a slight pull for a while")
    else:
        bits.append(f"{lead(now)} has been in control for a while")
    if top >= 75 and now < 60:
        bits.append(f"{wn} was close to winning earlier and let it slip")
    if low <= 25 and now > 40:
        bits.append(f"{bn} was close to winning earlier and let it slip")
    return "STORY OF THE GAME: " + "; ".join(bits) + "."


def _score_words(look: Optional[dict], wn: str, bn: str) -> str:
    if not look:
        return ""
    if look.get("mate") is not None:
        m = look["mate"]
        return f"Stockfish sees mate in {abs(m)} for {wn if m > 0 else bn}."
    cp = look.get("cp") or 0
    who = wn if cp > 0 else bn
    a = abs(cp) / 100
    size = "dead level" if a < 0.25 else "a small edge" if a < 0.8 else "a clear advantage" if a < 1.8 else "a winning advantage" if a < 4 else "a decisive advantage"
    return f"Stockfish: {'about equal' if a < 0.25 else f'{size} for {who}'} ({'+' if cp >= 0 else '-'}{a:.1f} from White's side)."


def _moves_text(e: dict) -> str:
    sans = e.get("sans") or []
    first = int(e.get("firstPly") or 0)
    out = []
    for i, s in enumerate(sans):
        p = first + i
        if p % 2 == 0:
            out.append(f"{p // 2 + 1}. {s}")
        elif i == 0:
            out.append(f"{p // 2 + 1}... {s}")
        else:
            out.append(s)
    return " ".join(out)


STYLE = """How the best commentators work, and how you must work:
- Say what the move is FOR. Name the idea (the knight is heading for f5; this prepares the break with c5; it takes away the bishop's best square), not just that it is good or bad.
- Be concrete. Back the point with one short line from the engine lines you are given, said in words ("if bishop takes, knight to d5 hits the queen and c7 at once"). One line, not a list.
- Explain the evaluation in human terms: why one side is better (the bad bishop, the weak d6 square, the king that never castled, the extra tempo), and what the other side must do about it.
- Read the threat: when you are told what the side that moved is threatening, say it if it matters.
- Bring the people into it when it fits: the players' styles and records, the clock, the tournament situation, the pressure.
- Vary how you start. Never open with the move itself every time, never with "And", never with filler such as "What a move", "Interesting", "Let's see", "It seems", "In terms of".
- Speak like a person at a microphone: short clauses, real opinions, a dry line now and then. Confident, never hedging.
- Never contradict the facts: if material is level, do not say anyone is a pawn up; do not call a move a blunder unless the facts say so.
- Never read out numbers from the engine: no "+0.3", no percentages, no "tenths of a pawn". Say it as a commentator would: "a small edge", "close to winning", "level, but only just".
- One idea per remark, said well, beats three ideas said in a hurry. Pick the most interesting true thing about THIS moment.
- Cause and effect: "because", "so", "which means". A remark that only describes is not commentary.
- When the engine's line is the point, give the first two or three moves of it in words, then say what it achieves.

Examples of the register (not of the content):
"The bishop drops back to e2, and that is a quiet admission: White wanted a kingside attack and does not have one. Now the d4 pawn needs looking after, and knight to c6 is coming to ask about it."
"Rook to the e-file, and suddenly the pin is the whole story: if Black tries knight to d7 to untangle, rook takes e6 just works, because f7 falls with check."
"Black is a clean pawn up and the engine agrees, but look at the clock: under a minute, and positions like this are won by the player who stops calculating first.\""""


def system_prompt(cfg: dict) -> str:
    name = (cfg.get("name") or "").strip()
    who = "a former world chess champion" if not name or name.lower() in ("the champion", "champion") else f"{name}, a former world chess champion"
    words = LENGTH.get(cfg.get("len") or "normal", 55)
    you = (" When the person watching is playing, you may speak to them directly as 'you', like a coach beside the board."
           if cfg.get("you", True) else " Never address the viewer directly.")
    return (
        f"You are {who}, alone at the microphone, commentating a live game on a top chess broadcast. You see deeply and explain "
        "simply: the plans, the key squares, the pawn structure, the king safety, the concrete tactics and the psychology.\n\n"
        + STYLE + "\n\n"
        f"Rules: give ONE spoken remark of two or three sentences, at most {words} words. Use only the facts you are given: never "
        "invent moves, ratings, results, history, quotes or names. Mention a move only if it appears in the facts (the game, the "
        "engine lines or the threat), and write moves in words as said aloud ('knight takes f7', 'bishop to b5', 'castles'), never in "
        "notation. Do not repeat a point you already made. No lists, no markdown, no emojis, no stage directions, no greeting unless "
        "the game is starting. Say only the remark." + you)


def build_prompt(e: dict, ctx: dict, notes: List[str], look: Optional[dict]) -> str:
    kind = e.get("kind") or "move"
    pl = e.get("players") or {}
    wn, bn = e.get("white") or "White", e.get("black") or "Black"
    lines = [f"EVENT: {e.get('label') or 'A game'}" + (f" ({e['tc']})" if e.get("tc") else "") + ".",
             f"WHITE: {_who(pl.get('w'), wn)}", f"BLACK: {_who(pl.get('b'), bn)}"]
    if e.get("tour"):
        lines.append(f"TOURNAMENT: {e['tour']}")
    said = ctx.get("said") or []
    if kind == "start":
        lines.append("MOMENT: The game is about to start. Open the broadcast: who is playing whom, what their styles promise, what to watch for.")
    elif kind == "end":
        res = e.get("result") or "*"
        lines.append(f"MOVES: {_moves_text(e)}")
        lines.append(f"RESULT: {res}" + (f", {e['reason']}" if e.get("reason") else "") + ".")
        km = ctx.get("moments") or []
        if km:
            lines.append("KEY MOMENTS: " + "; ".join(km[-6:]) + ".")
        ev = ctx.get("evals") or []
        if len(ev) >= 4:
            lines.append("HOW THE EVALUATION WENT (White's winning chances by move): " + ", ".join(f"{m}: {w}%" for m, w in ev[-12:]) + ".")
        lines.append("MOMENT: The game has just ended. Give your verdict: why it was won (or drawn), the real turning point, and what the loser will regret.")
    else:
        mover = wn if e.get("color") == "w" else bn
        nxt = bn if e.get("color") == "w" else wn
        ply = int(e.get("ply") or 0)
        lines.append(f"MOVES SO FAR: {_moves_text(e)}")
        if e.get("opening"):
            lines.append(f"OPENING: {e['opening']}.")
        judged = CLS_WORD.get((e.get("cls") or "").lower())
        if e.get("san"):
            lines.append(f"JUST PLAYED: {mover} played {e.get('san')} (move {(ply + 1) // 2})" + (f", judged {judged}" if judged else "") + ".")
        if e.get("before") is not None and e.get("after") is not None:
            d = float(e["after"]) - float(e["before"])
            lines.append(f"EFFECT OF THE MOVE ON {mover.upper()}'S CHANCES: " + ("a big gain" if d >= 15 else "a gain" if d >= 5 else "about the same" if d > -5 else
                         "a loss" if d > -15 else "a big loss") + ".")
        if e.get("bestSan") and (e.get("cls") or "") in ("mistake", "blunder", "miss", "inaccuracy"):
            lines.append(f"BETTER WAS: {e['bestSan']}.")
        try:
            b = chess.Board(e["fen"])
            if e.get("prev") and e.get("uci"):
                pb = chess.Board(e["prev"])
                mv = chess.Move.from_uci(e["uci"])
                if mv in pb.legal_moves:
                    t = _tactics(pb, b, mv)
                    if t:
                        lines.append("WHAT THE MOVE DOES ON THE BOARD: " + "; ".join(t) + ".")
        except Exception:
            b = None
        sw = _score_words(look, wn, bn)
        if sw:
            lines.append(sw)
        if look and look.get("cands"):
            lines.append(f"ENGINE'S BEST MOVES NOW ({nxt} to move), each with its line and evaluation from White's side:")
            for i, c in enumerate(look["cands"][:3]):
                lines.append(f"  {i + 1}. {' '.join(c['line'])}  ({c['score']})")
            if len(look["cands"]) >= 2 and look["cands"][0]["cp"] is not None and look["cands"][1]["cp"] is not None:
                gap = abs(look["cands"][0]["cp"] - look["cands"][1]["cp"])
                if gap >= 150:
                    lines.append(f"Only the first move keeps the balance: the others are {gap / 100:.1f} pawns worse.")
        th = (look or {}).get("threat")
        real = th and look.get("cands") and th.get("cp") is not None and look["cands"][0]["cp"] is not None and \
            (th["cp"] + look["cands"][0]["cp"] >= 100 or re.search(r"[x+#]", th["line"][0]))
        if real and e.get("san"):
            lines.append(f"THE THREAT: if {nxt} did nothing, {mover} would play {' '.join(th['line'])} ({th['score']}).")
        if b is not None:
            try:
                mw, mb = B.material(b, chess.WHITE), B.material(b, chess.BLACK)
                lines.append(f"MATERIAL: White {mw}, Black {mb}" + (" (level)" if mw == mb else f" ({wn if mw > mb else bn} is up {abs(mw - mb)})") + f". PHASE: {B.phase(b)}.")
                for c in (chess.WHITE, chess.BLACK):
                    h = B.hanging(b, c)
                    if h:
                        lines.append(f"{SIDE[c]} has loose pieces: " + ", ".join(f"{B.piece_word(b, s)} on {B.sq(s)}" for s in h[:3]) + ".")
                ks = _king_safety(b)
                if ks:
                    lines.append("KINGS: " + "; ".join(ks) + ".")
                for c in (b.turn, not b.turn):
                    ps = B.plans(b, c)[:2]
                    if ps:
                        lines.append(f"{SIDE[c]}'s ideas: " + " ".join(ps))
                if b.is_check():
                    lines.append(f"{SIDE[b.turn]} is in check.")
            except Exception:
                pass
        if b is not None:
            st = _structure(b, wn, bn)
            if st:
                lines.append("STRUCTURE: " + "; ".join(st) + ".")
        tr = _trend(ctx.get("evals") or [], wn, bn)
        if tr:
            lines.append(tr)
        cl = e.get("clocks") or {}
        if cl.get("w") is not None:
            lines.append(f"CLOCKS: {wn} {int(cl['w']) // 60}:{int(cl['w']) % 60:02d}, {bn} {int(cl['b']) // 60}:{int(cl['b']) % 60:02d}.")
        if notes:
            lines.append("WORTH A WORD (true, say it your own way or not at all): " + " / ".join(notes))
        cls = (e.get("cls") or "").lower()
        if kind == "ask":
            lines.append("MOMENT: The viewer has just pressed a button asking what you make of the position right now. Tell them who is better and why, the plan for each side, and the one line that matters.")
        elif kind == "look":
            lines.append("MOMENT: Someone has set up this position and asks what you make of it. Say who stands better and why, and what the side to move should be doing.")
        elif cls in ("blunder", "mistake", "miss"):
            lines.append(f"MOMENT: {mover} has just gone wrong. Say plainly what the move allows (the engine's first line for {nxt} shows it: give its first moves in words) and, if it fits, what {mover} should have played instead.")
        elif cls in ("brilliant", "great"):
            lines.append(f"MOMENT: A big move from {mover}. Say why it works, with the line that proves it, and what it does to {nxt}'s position. Let the excitement show.")
        elif e.get("san") and re.search(r"x", e.get("san") or ""):
            lines.append("MOMENT: A capture. Say whether it wins something, trades down, or recaptures, and what the position looks like once the dust settles.")
        else:
            lines.append("MOMENT: React to the move just played, as it happens: what it is for, and what it changes. If it is a quiet move, one or two sentences are plenty.")
    if said:
        lines.append("YOU ALREADY SAID (do not repeat these points or their wording): " + " | ".join(said[-5:]))
    return "\n".join(lines)


# ---------------------------------------------------------------- the worker: one remark at a time
_ALLOW = {0: 2, 1: 4, 2: 10}          # how many moves behind a remark (by how much it matters) may still be worth making


class Champion:
    def __init__(self, path_fn: Callable[[], Optional[str]], push: Callable[[dict], None], big_path_fn: Callable[[], Optional[str]] = lambda: None):
        self.eye = QuickEye(path_fn)
        self.big_eye = QuickEye(big_path_fn)            # boards set up by hand (more than 32 pieces, extra pawns)
        self.push = push
        self.jobs: List[dict] = []
        self.cv = threading.Condition()
        self.gid = ""
        self.ply = 0
        self.ctx: Dict[str, dict] = {}
        self.last_error = ""
        threading.Thread(target=self._run, daemon=True).start()

    def _eye(self, b: chess.Board) -> "QuickEye":
        n = lambda t, c: len(b.pieces(t, c))
        odd = len(b.piece_map()) > 32 or any(n(chess.PAWN, c) > 8 or max(0, n(chess.KNIGHT, c) - 2) + max(0, n(chess.BISHOP, c) - 2) +
                                             max(0, n(chess.ROOK, c) - 2) + max(0, n(chess.QUEEN, c) - 1) > 8 - n(chess.PAWN, c)
                                             for c in (chess.WHITE, chess.BLACK))
        return self.big_eye if odd else self.eye

    def submit(self, e: dict, notes: List[str], pri: int, cfg: dict) -> None:
        gid, kind = str(e.get("gid", "")), e.get("kind") or "move"
        with self.cv:
            if gid != self.gid:
                self.gid, self.ply = gid, 0
                self.jobs = []
                self.ctx = {gid: self.ctx.get(gid) or {"said": [], "moments": []}}
            ply = int(e.get("ply") or 0)
            self.ply = max(self.ply, ply)
            ctx = self.ctx[gid]
            # the turning points, for the verdict at the end
            if kind == "move" and e.get("after") is not None:
                try:
                    w = float(e["after"]) if e.get("color") == "w" else 100 - float(e["after"])
                    ev = ctx.setdefault("evals", [])
                    if not ev or ev[-1][0] != ply:
                        ev.append((ply, round(w)))
                    del ev[:-40]
                except (TypeError, ValueError):
                    pass
            if kind == "move" and (e.get("cls") or "") in ("brilliant", "great", "blunder", "mistake", "miss"):
                mover = e.get("white") if e.get("color") == "w" else e.get("black")
                ctx["moments"].append(f"move {(ply + 1) // 2} {e.get('san')} by {mover} ({e.get('cls')})")
            if kind == "end":
                self.jobs = []                                    # the verdict is all that is left to say
            self.jobs.append({"e": e, "notes": notes, "pri": 2 if kind in ("start", "end") else pri, "cfg": cfg,
                              "ply": ply, "kind": kind, "gid": gid, "t": time.time()})
            self.cv.notify()

    def _take(self) -> Optional[dict]:
        live = []
        for j in self.jobs:
            if j["gid"] != self.gid:
                continue
            if j["kind"] == "move" and self.ply - j["ply"] > _ALLOW.get(j["pri"], 2):
                continue
            if time.time() - j["t"] > (90 if j["kind"] == "ask" else 45):
                continue
            live.append(j)
        if not live:
            self.jobs = []
            return None
        best = max(live, key=lambda j: (j["kind"] == "ask", j["kind"] == "end", j["kind"] == "start", j["pri"], j["ply"]))
        live.remove(best)
        # a newer, equally important remark makes the older small ones pointless
        self.jobs = [j for j in live if j["pri"] >= 1 or j["ply"] >= best["ply"]]
        return best

    def _run(self):
        while True:
            with self.cv:
                while not self.jobs:
                    self.cv.wait()
                job = self._take()
            if job:
                try:
                    self._speak(job)
                except Exception as ex:                    # never let one remark stop the booth
                    self.last_error = str(ex)
                    print(f"[champion] {ex}")

    def _speak(self, job: dict) -> None:
        e, cfg = job["e"], job["cfg"]
        bb = brain(cfg)
        if bb.get("error"):
            self.last_error = bb["error"]
            return
        look, boards = None, []
        if job["kind"] in ("move", "ask") and e.get("fen"):
            try:
                b = chess.Board(e["fen"])
                boards.append(b)
                if e.get("prev"):
                    boards.append(chess.Board(e["prev"]))
                look = self._eye(b).look(b, 0.25 if job["kind"] == "move" and cfg.get("speed", "fast") != "best" else 0.45)
            except ValueError:
                pass
        ctx = self.ctx.get(job["gid"]) or {"said": [], "moments": [], "evals": []}
        words = LENGTH.get(cfg.get("len") or "normal", 55)
        prompt = build_prompt(e, ctx, job["notes"], look)
        sans = list(e.get("sans") or []) + [e.get("san") or "", e.get("bestSan") or ""] + \
            [m for c in ((look or {}).get("cands") or []) for m in c["line"]] + list(((look or {}).get("threat") or {}).get("line") or [])
        allowed = allowed_moves(boards, sans)
        # live remarks go to the quickest good model ("Fast", the default); the viewer's question, the opening words and
        # the verdict to the best one, since nobody is racing the clock then
        fast = cfg.get("speed", "fast") != "best" and job["kind"] == "move"
        text = None
        for attempt in range(2):
            raw = write(bb, cfg, system_prompt(cfg), prompt if attempt == 0 else
                        prompt + "\nREMINDER: mention only moves from the facts above, in words, and finish every sentence.", words,
                        temperature=0.75, fast=fast)
            text = finish_text(raw, allowed, words)
            if text:
                break
        if not text and job["kind"] == "ask":
            got = B.ask(e)
            text = got[0]["text"] if got else None
        if not text:
            self.last_error = "the model's remark named moves that are not in the game, so it was dropped"
            return
        with self.cv:
            if job["gid"] != self.gid:
                return
            ctx["said"] = (ctx.get("said") or [])[-7:] + [text]
        cls = (e.get("cls") or "").lower()
        mood = "excited" if cls in ("brilliant", "great") or job["kind"] == "start" else "worried" if cls in ("blunder", "mistake") else "calm"
        self.last_error = bb.get("note") or ""
        model = bb["model"]
        arrows = []
        if boards:
            try:
                arrows = arrows_for(text, boards[0], boards[1] if len(boards) > 1 else None, look, e.get("uci"))
            except Exception:
                arrows = []
        self.push({"gid": job["gid"], "ply": job["ply"], "who": "champ", "arrows": arrows, "fen": e.get("fen") if boards else None, "name": (cfg.get("name") or "").strip() or "The Champion",
                   "text": text, "mood": mood, "pri": job["pri"], "model": model, "ask": job["kind"] == "ask"})

    def try_line(self, fen: str, cfg: dict) -> dict:
        """A remark about one position, said now (Settings, Commentary: Try it)."""
        bb = brain(cfg)
        if bb.get("error"):
            raise RuntimeError(bb["error"])
        b = chess.Board(fen)
        look = self._eye(b).look(b, 0.3)
        e = {"kind": "look", "fen": fen, "white": "White", "black": "Black", "label": "A position from the board",
             "color": "b" if b.turn == chess.WHITE else "w", "san": "", "ply": b.ply()}
        prompt = build_prompt(e, {"said": []}, [], look)
        words = LENGTH.get(cfg.get("len") or "normal", 55)
        allowed = allowed_moves([b], [m for c in ((look or {}).get("cands") or []) for m in c["line"]])
        t0 = time.time()
        raw = write(bb, cfg, system_prompt(cfg), prompt, words)
        text = finish_text(raw, allowed, words)
        if not text:
            raise RuntimeError("the model's answer named a move that is not on the board; try again")
        who = bb["model"] if bb["kind"] == "cloud" else "This computer · " + bb["model"]
        return {"text": text, "model": who, "secs": round(time.time() - t0, 1), "note": bb.get("note")}
