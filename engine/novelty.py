"""
engine/novelty.py -- the Novelty hunter: sound moves almost nobody plays, in the openings Tabula knows.

For every position along the opening lines (engine/openings.py) where theory has a next move, Stockfish
lists the best few moves. A move there is kept as a NOVELTY when
  sound      Stockfish rates it within `sound` points of expected score of the best move (win% + draw%/2),
             and a longer search of its own (`verify`) confirms it;
  rare       Maia (engine/maia.py), which predicts what players of each rating play, gives it at most `rare`
             percent at every rating from 1100 to 1900: the people you play will almost never have seen it;
  new        it is not the book move of any line here, and it does not just transpose back into one.
For each novelty the replies are worked out the same way as in analysis' "Move for a rating": Maia's odds
for every reply at every rating, and Stockfish's verdict on each. The page turns those into what you can
expect to score with the novelty against a player of any rating, next to what you'd score with the book
move, and names the reply most likely to go wrong.

Runs in the background (Hunt), a few minutes for a quick pass over everything; finds are kept in
data/novelty/novelties.json with their starred or dismissed state. scripts/novelty.py runs it from the
command line (an overnight pass at depth "night").
"""
import hashlib
import json
import os
import threading
import time
from typing import Dict, List, Optional

import chess
import chess.engine

import config

DIR = os.path.join(config.DATA_DIR, "novelty")
PATH = os.path.join(DIR, "novelties.json")
DEPTH = {"quick": (0.25, 1.2), "deep": (1.0, 4.0), "night": (3.0, 12.0)}     # seconds: (scan per position, verify per find)
DEFAULTS = {"families": None, "side": "both", "depth": "quick", "sound": 2.0, "rare": 3.0, "gain": 1.5, "min_ply": 4, "threads": None}


def _exp(info, board) -> Optional[float]:
    w = info.get("wdl")
    if w is None:
        sc = info.get("score")
        if sc is None:
            return None
        w = sc.wdl(model="sf", ply=board.ply())
    w = w.pov(board.turn)
    return (w.wins + 0.5 * w.draws) / 10.0


def _cp(info, board) -> Optional[int]:
    sc = info.get("score")
    return None if sc is None else sc.pov(board.turn).score(mate_score=10000)


def _epd(board: chess.Board) -> str:
    return " ".join(board.fen().split()[:4])


def positions(settings: dict) -> List[dict]:
    """Every position along the chosen lines where theory has a next move (deduplicated by position)."""
    from engine.openings import OPENING_LINES, opening_moves
    fams = settings.get("families")
    fams = {f.lower() for f in fams} if fams else None
    side = settings.get("side", "both")
    lines = []
    for name, line in OPENING_LINES:
        ucis = [m.uci() for m in opening_moves(line)]
        lines.append((name, ucis))
    known = set()                                    # every position theory reaches (for transpositions)
    for _, ucis in lines:
        b = chess.Board()
        known.add(_epd(b))
        for u in ucis:
            b.push_uci(u)
            known.add(_epd(b))
    out, seen = [], {}
    for name, ucis in lines:
        if fams and name.split(",")[0].split(":")[0].strip().lower() not in fams and name.lower() not in fams:
            continue
        b = chess.Board()
        for k, u in enumerate(ucis):
            if k >= settings.get("min_ply", 4):
                stm = "w" if b.turn == chess.WHITE else "b"
                if side in ("both", stm):
                    key = _epd(b)
                    if key in seen:
                        seen[key]["names"].append(name)
                    else:
                        books = sorted({ucis2[k] for _, ucis2 in lines if len(ucis2) > k and ucis2[:k] == ucis[:k]})
                        rec = {"epd": key, "fen": b.fen(), "prefix": ucis[:k], "names": [name], "side": stm, "book": books}
                        seen[key] = rec
                        out.append(rec)
            b.push_uci(u)
    return out, known


def _replies(eng, board: chess.Board, after: chess.Board, secs: float) -> Dict:
    """Maia's odds for each reply at every rating, and Stockfish's verdict: our expected score after each."""
    from engine import maia
    pols = maia.policies(after)
    cands = []
    for r in sorted(pols):
        acc = 0.0
        for mv, p in sorted(pols[r].items(), key=lambda kv: -kv[1])[:6]:
            if mv not in cands:
                cands.append(mv)
            acc += p
            if acc >= 0.9:
                break
    try:
        top = eng.analyse(after, chess.engine.Limit(time=secs * 0.5), game="novelty")
        if top.get("pv") and top["pv"][0] not in cands:
            cands.append(top["pv"][0])
    except Exception:
        top = None
    infos = eng.analyse(after, chess.engine.Limit(time=secs), multipv=len(cands), root_moves=cands, game="novelty")
    infos = infos if isinstance(infos, list) else [infos]
    out = []
    for i in infos:
        pv = i.get("pv")
        e = _exp(i, after) if pv else None
        if not pv or e is None:
            continue
        mv = pv[0]
        out.append({"uci": mv.uci(), "san": after.san(mv), "p": {str(r): round(pols[r].get(mv, 0.0), 4) for r in sorted(pols)},
                    "e": round(100.0 - e, 1), "line": _san_line(after, pv[:5])})
    rest = {str(r): round(max(0.0, 1.0 - sum(pols[r].get(chess.Move.from_uci(x["uci"]), 0.0) for x in out)), 4) for r in sorted(pols)}
    best_e = min((x["e"] for x in out), default=None)       # our expected score after their best reply
    return {"replies": sorted(out, key=lambda x: -max(x["p"].values())), "rest": rest, "floor": best_e}


def _san_line(board: chess.Board, pv) -> List[str]:
    b = board.copy(stack=False)
    out = []
    for m in pv:
        if m not in b.legal_moves:
            break
        out.append(b.san(m))
        b.push(m)
    return out


def _id(epd: str, uci: str) -> str:
    return hashlib.sha1((epd + " " + uci).encode()).hexdigest()[:12]


def load() -> List[dict]:
    try:
        with open(PATH, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, list) else []
    except (OSError, ValueError):
        return []


def save(items: List[dict]):
    os.makedirs(DIR, exist_ok=True)
    tmp = PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(items, f)
    os.replace(tmp, PATH)


def mark(nid: str, status: str) -> bool:
    items = load()
    for it in items:
        if it["id"] == nid:
            it["status"] = status
            save(items)
            return True
    return False


def practical(rep: dict, rating: float) -> Optional[float]:
    """Our expected score against a player of this rating, from the odds of each reply (Maia) and
    Stockfish's verdict on each; the replies not listed count as their best reply."""
    from engine import maia
    if not rep or not rep.get("replies") or rep.get("floor") is None:
        return None
    bands = sorted(rep["rest"], key=int)
    pols = {int(b): {x["uci"]: x["p"].get(b, 0.0) for x in rep["replies"]} for b in bands}
    for b in bands:
        pols[int(b)]["_rest"] = rep["rest"][b]
    evals = {x["uci"]: 100.0 - x["e"] for x in rep["replies"]}           # their expected score after each reply
    q = maia.mix(pols, rating, evals, max(evals.values()))
    return sum(q[x["uci"]] * x["e"] for x in rep["replies"]) + q.get("_rest", 0.0) * rep["floor"]


def trap(rep: dict, by: float = 10.0) -> Optional[dict]:
    """Their likeliest reply that hands us at least `by` points over their best reply."""
    best = None
    for x in rep.get("replies", []):
        if rep.get("floor") is None or x["e"] - rep["floor"] < by:
            continue
        p = max(x["p"].values())
        if p >= 0.04 and (best is None or p > best[0]):
            best = (p, x)
    return None if best is None else {**best[1], "peak": round(best[0], 4)}


BANDS = (1100, 1300, 1500, 1700, 1900)


def examine(eng, pos: dict, known: set, s: dict, scan: float, verify: float) -> List[dict]:
    """One theory position: its novelties (usually none). Cheap tests first (Stockfish's quick look,
    Maia's rarity, what players actually reply), the long verifying search only for the survivors."""
    from engine import maia
    board = chess.Board(pos["fen"])
    infos = eng.analyse(board, chess.engine.Limit(time=scan), multipv=min(8, board.legal_moves.count()), game="novelty")
    infos = [i for i in (infos if isinstance(infos, list) else [infos]) if i.get("pv")]
    if not infos:
        return []
    look = {}
    for i in infos:
        e = _exp(i, board)
        if e is not None:
            look[i["pv"][0]] = (e, _cp(i, board), i["pv"])
    if not look:
        return []
    eb = max(v[0] for v in look.values())
    books = [m for m in (chess.Move.from_uci(u) for u in pos["book"]) if m in board.legal_moves]
    pols = maia.policies(board)
    cands = []
    for mv, (e, cp, pv) in look.items():
        if mv in books or eb - e > s["sound"] or e < 35:
            continue
        top = max(pols[r].get(mv, 0.0) for r in pols)
        if 100 * top > s["rare"]:
            continue
        after = board.copy(stack=False)
        after.push(mv)
        if _epd(after) in known:                        # just another move order into theory
            continue
        cands.append((eb - e, mv, e, cp, pv, top))
    if not cands:
        return []
    cands.sort(key=lambda x: x[0])
    # the book move: how it does against real players (once per position)
    book_info = []
    for bm in books[:2]:
        ba = board.copy(stack=False)
        ba.push(bm)
        rep = _replies(eng, board, ba, scan)
        e_b = look[bm][0] if bm in look else None
        book_info.append({"uci": bm.uci(), "san": board.san(bm), "e": round(e_b, 1) if e_b is not None else None,
                          "p": {str(r): round(pols[r].get(bm, 0.0), 4) for r in sorted(pols)}, **rep})
    book_prac = {r: max((v for v in (practical(b, r) for b in book_info) if v is not None), default=None) for r in BANDS}
    out = []
    for _, mv, e, cp, pv, top in cands[:4]:
        after = board.copy(stack=False)
        after.push(mv)
        rep = _replies(eng, board, after, scan)
        prac = {r: practical(rep, r) for r in BANDS}
        gains = {r: (prac[r] - book_prac[r]) if prac[r] is not None and book_prac[r] is not None else None for r in BANDS}
        best_gain = max((g for g in gains.values() if g is not None), default=None)
        tr = trap(rep)
        if best_gain is None or not (best_gain >= s.get("gain", 1.5) or (tr is not None and best_gain >= 0)):
            continue
        # verify: the novelty and the best move, each with a longer search of its own
        try:
            iv = eng.analyse(board, chess.engine.Limit(time=verify), root_moves=[mv], game="novelty")
            ib = eng.analyse(board, chess.engine.Limit(time=verify), game="novelty")
        except Exception:
            continue
        ev, eb2 = _exp(iv, board), _exp(ib, board)
        if ev is None or eb2 is None or eb2 - ev > s["sound"] + 0.5 or ev < 35:
            continue
        best_mv = ib["pv"][0] if ib.get("pv") else None
        pv_v = iv.get("pv") or pv
        out.append({
            "id": _id(pos["epd"], mv.uci()), "opening": pos["names"][0], "also": pos["names"][1:], "prefix": pos["prefix"],
            "prefix_san": _san_line(chess.Board(), [chess.Move.from_uci(u) for u in pos["prefix"]]),
            "ply": len(pos["prefix"]), "side": pos["side"], "fen": pos["fen"], "uci": mv.uci(), "san": board.san(mv),
            "e": round(ev, 1), "cp": _cp(iv, board),
            "best": {"uci": best_mv.uci() if best_mv else None, "san": board.san(best_mv) if best_mv else None, "e": round(eb2, 1), "cp": _cp(ib, board)},
            "depth": iv.get("depth"), "maia": {str(r): round(pols[r].get(mv, 0.0), 4) for r in sorted(pols)}, "rarest": round(100 * top, 2),
            "line": _san_line(board, pv_v[:8]), "line_uci": [m.uci() for m in pv_v[:8]], **rep, "book": book_info,
            "gain": {str(r): round(g, 1) for r, g in gains.items() if g is not None},
            "practical": {str(r): round(v, 1) for r, v in prac.items() if v is not None},
            "trap": tr, "found": time.strftime("%Y-%m-%d %H:%M"), "scan": s["depth"], "status": "new",
        })
        if len(out) >= 2:
            break
    return out


class Hunt:
    def __init__(self):
        self.lock = threading.Lock()
        self.status = {"busy": False, "done": 0, "total": 0, "current": None, "found": 0, "error": None, "started": None, "finished": None, "settings": None}
        self.stop = threading.Event()
        self.thread = None

    def snapshot(self) -> dict:
        with self.lock:
            return dict(self.status)

    def start(self, raw: Optional[dict] = None) -> dict:
        s = dict(DEFAULTS)
        s.update({k: v for k, v in (raw or {}).items() if k in DEFAULTS and v is not None})
        s["sound"] = float(max(0.5, min(8.0, float(s["sound"]))))
        s["rare"] = float(max(0.2, min(15.0, float(s["rare"]))))
        s["gain"] = float(max(0.0, min(20.0, float(s["gain"]))))
        if s["depth"] not in DEPTH:
            s["depth"] = "quick"
        with self.lock:
            if self.status["busy"]:
                return dict(self.status)
            todo, known = positions(s)
            self.status.update(busy=True, task="hunt", done=0, total=len(todo), current=None, found=0, error=None, started=time.time(), finished=None, settings=s)
            self.stop.clear()
            self.thread = threading.Thread(target=self._run, args=(todo, known, s), name="novelty-hunt", daemon=True)
            self.thread.start()
            return dict(self.status)

    def cancel(self):
        self.stop.set()

    def prepare(self) -> dict:
        """Prepare the openings for Move for a rating: every position of every line the hunter knows, worked
        out in advance (Maia's odds and Stockfish's verdicts, kept on disk by engine/human.py), so the purple
        arrow is instant in the opening. Runs like a hunt: in the background, at the performance level."""
        with self.lock:
            if self.status["busy"]:
                return dict(self.status)
            self.status.update(busy=True, task="prepare", done=0, total=0, current={"opening": "Openings for Move for a rating", "moves": []},
                               found=0, error=None, started=time.time(), finished=None, paused=False)
            self.stop.clear()
            self.thread = threading.Thread(target=self._prepare_run, name="novelty-prepare", daemon=True)
            self.thread.start()
            return dict(self.status)

    def _prepare_run(self):
        from engine import human as HUM
        from engine.power import gov
        power = gov()
        eng = None

        def paused(p):
            with self.lock:
                self.status["paused"] = p

        def progress(done, total):
            with self.lock:
                self.status.update(done=done, total=total, found=done)
        try:
            eng = open_engine(max(1, power.bg_threads(2)))
            HUM.prepare_openings(eng, 0.15, self.stop, progress=progress,
                                 gate=lambda: power.gate(self.stop, paused), fit=lambda: power.fit(eng, 2))
        except Exception as e:
            with self.lock:
                self.status["error"] = str(e)
            print(f"[novelty] preparing the openings failed: {e}")
        finally:
            if eng is not None:
                try:
                    eng.quit()
                except Exception:
                    pass
            with self.lock:
                self.status.update(busy=False, current=None, finished=time.time(), task=None)

    def _run(self, todo, known, s):
        eng = None
        try:
            run(todo, known, s, self)
        except Exception as e:
            with self.lock:
                self.status["error"] = str(e)
            print(f"[novelty] hunt failed: {e}")
        finally:
            with self.lock:
                self.status.update(busy=False, current=None, finished=time.time())


def open_engine(threads: Optional[int] = None):
    from engine.teacher import find_stockfish
    import sys
    kw = {}
    if sys.platform == "win32":
        kw["creationflags"] = 0x00004000                      # below normal priority
    else:
        kw["preexec_fn"] = lambda: os.nice(10)
    eng = chess.engine.SimpleEngine.popen_uci(find_stockfish(), **kw)
    opts = {"Threads": threads or max(1, (os.cpu_count() or 4) // 3), "Hash": 256}
    if "UCI_ShowWDL" in eng.options:
        opts["UCI_ShowWDL"] = True
    eng.configure({k: v for k, v in opts.items() if k in eng.options})
    return eng


def run(todo, known, s, hunt: Optional[Hunt] = None, log=None):
    """The hunt itself (the thread, or scripts/novelty.py). Finds are merged into the file as they come."""
    from engine.power import gov
    power = gov()
    scan, verify = DEPTH[s["depth"]]
    want = s.get("threads") or max(1, (os.cpu_count() or 4) // 3)
    eng = open_engine(max(1, power.bg_threads(want)))
    try:
        found = 0
        for i, pos in enumerate(todo):
            if hunt is not None:
                # Settings > Performance: wait while background work is paused, and follow the level's threads
                def paused(p, hunt=hunt):
                    with hunt.lock:
                        hunt.status["paused"] = p
                if not power.gate(hunt.stop, paused):
                    break
                power.fit(eng, want)
                if hunt.stop.is_set():
                    break
                with hunt.lock:
                    hunt.status.update(done=i, current={"opening": pos["names"][0], "moves": _san_line(chess.Board(), [chess.Move.from_uci(u) for u in pos["prefix"]])})
            try:
                new = examine(eng, pos, known, s, scan, verify)
            except chess.engine.EngineTerminatedError:
                raise
            except Exception as e:
                print(f"[novelty] {pos['names'][0]} ply {len(pos['prefix'])}: {e}")
                new = []
            if new:
                items = load()
                have = {x["id"]: x for x in items}
                for n in new:
                    old = have.get(n["id"])
                    if old is not None:
                        n["status"] = old.get("status", "new")
                        n["found"] = old.get("found", n["found"])
                        if old.get("scan") in ("deep", "night") and n["scan"] == "quick":
                            continue                       # keep the deeper verdict
                        items = [x for x in items if x["id"] != n["id"]]
                    items.append(n)
                    found += 1
                    if log:
                        log(f"  found {n['opening']}: {' '.join(n['prefix_san'])} -> {n['san']} ({n['e']}% vs {n['best']['e']}%)")
                save(items)
            if hunt is not None:
                with hunt.lock:
                    hunt.status.update(done=i + 1, found=found)
        return found
    finally:
        try:
            eng.quit()
        except Exception:
            pass
