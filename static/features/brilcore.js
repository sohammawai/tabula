/* Move labels the way chess.com's Game Review gives them (Classification V2), with no screen: used by
   static/app.js in the browser and by scripts/brilliant_bench.js (node) to measure Tabula against the moves
   chess.com itself marked Brilliant.

   What chess.com publishes (support article "How are moves classified?"):
   - Expected points: the mover's winning chances from the engine evaluation AND the player's rating
     (1.00 always winning, 0.00 always losing). A move is judged by the expected points it loses:
     Best 0.00, Excellent up to 0.02, Good up to 0.05, Inaccuracy up to 0.10, Mistake up to 0.20, Blunder above.
   - Brilliant: a good piece sacrifice. The best move or very near it; not in a bad position after it; not
     completely winning anyway without it; more generous for newer players.
   - Great: critical to the outcome (losing to equal, equal to winning, or the only good move); more
     generous for newer players.
   - Miss: failing to take advantage of the opponent's mistake.
   What it does not publish: the curve from evaluation and rating to expected points, and the exact
   Brilliant rules. Those are fitted here against chess.com's own labels (see FIT below and
   scripts/brilliant_bench.js), so they are measured, not guessed.

   Material is judged by static exchange: what the opponent wins by capturing and both sides recapturing
   with their cheapest piece while it pays, using legal moves only (pins and checks count). */
(function (root) {
  "use strict";
  const ChessC = typeof root.Chess === "function" ? root.Chess
    : (typeof require === "function" ? require("../chess.js").Chess : null);
  const PV = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  const NAMES = { p: "a pawn", n: "a knight", b: "a bishop", r: "a rook", q: "the queen" };
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const MATE = 90000;

  // ---------------------------------------------------------------- expected points
  // The Lichess winning-chance curve, its slope scaled by rating: a pawn is worth less to a beginner's
  // results than to a master's. slope(R) runs linearly from lo at 500 to hi at 2000 and on beyond.
  function slope(R, M) {
    const r = clamp(+R || 1500, 300, 3200);
    return clamp(M.lo + (M.hi - M.lo) * (r - 500) / 1500, 0.15, 1.6);
  }
  /** expected points (0..1) for the side to move from its centipawns (mate as +/- 100000 - plies) */
  function ep(cp, R, M) {
    if (cp >= MATE) return 1;
    if (cp <= -MATE) return 0;
    return 1 / (1 + Math.exp(-0.00368208 * slope(R, M) * clamp(cp, -2000, 2000)));
  }
  /** centipawns from a rating-free win% (0..100), when only a win chance is known (live labels) */
  function cpFromWin(w) {
    const p = clamp(w / 100, 0.0005, 0.9995);
    return Math.log(p / (1 - p)) / 0.00368208;
  }

  // ---------------------------------------------------------------- material
  function see(g, sq) {
    let best = null;
    for (const m of g.moves({ verbose: true })) {
      if (m.to !== sq || !m.captured || m.flags.includes("e")) continue;
      if (!best || PV[m.piece] < PV[best.piece]) best = m;
    }
    if (!best) return 0;
    const target = PV[best.captured] + (best.promotion ? PV[best.promotion] - 1 : 0);
    g.move({ from: best.from, to: best.to, promotion: best.promotion });
    const back = see(g, sq);
    g.undo();
    return Math.max(0, target - back);
  }
  /** the most the side to move in g can win by taking one of `side`'s pieces worth at least `min` */
  function hanging(g, side, min) {
    let worst = 0, at = null, piece = null;
    const seen = new Set();
    for (const m of g.moves({ verbose: true })) {
      if (!m.captured || seen.has(m.to) || m.flags.includes("e")) continue;
      seen.add(m.to);
      const p = g.get(m.to);
      if (!p || p.color !== side || p.type === "k" || PV[p.type] < min) continue;
      const v = see(g, m.to);
      if (v > worst) { worst = v; at = m.to; piece = p.type; }
    }
    return { worst, at, piece };
  }
  const passTurn = fen => { const f = fen.split(" "); f[1] = f[1] === "w" ? "b" : "w"; f[3] = "-"; return f.join(" "); };
  function material(g) {
    let w = 0, b = 0;
    for (const row of g.board()) for (const p of row) if (p) { if (p.color === "w") w += PV[p.type]; else b += PV[p.type]; }
    return { w, b };
  }
  /** What a move gives up (see the file's notes): { net, piece, at, kind, ignored, savable, mate } */
  function sacrifice(fenBefore, move, opt = {}) {
    const g = new ChessC(fenBefore), side = g.turn();
    const mv = g.move({ from: move.from, to: move.to, promotion: move.promotion });
    if (!mv) return { net: 0 };
    if (g.in_checkmate()) return { net: 0, mate: true };
    const gained = (mv.captured ? PV[mv.captured] : 0) + (mv.promotion ? PV[mv.promotion] - 1 : 0);
    const min = opt.pawns ? 1 : 3;
    const th = hanging(g, side, min);
    const net = th.worst - gained;
    if (net <= 0) return { net: 0, captured: !!mv.captured };
    const out = { net, piece: th.piece, at: th.at, ignored: false, savable: true };
    // which kind: the moved piece hung on purpose, given by capture, or a piece that stayed behind
    out.kind = th.at === mv.to ? (mv.captured ? "capture" : "hang") : "indirect";
    if (out.kind === "capture" && th.piece === "r" && mv.captured && PV[mv.captured] === 3) out.kind = "exchange";
    if (th.at !== mv.to) {
      const pre = new ChessC(fenBefore);
      if (!pre.in_check()) {
        const pg = new ChessC(passTurn(fenBefore));
        if (see(pg, th.at) >= th.worst) {
          out.ignored = true; out.kind = "ignored";
          // only a choice if some other move would have lost less
          out.savable = new ChessC(fenBefore).moves({ verbose: true }).some(m => {
            if (m.from === move.from && m.to === move.to) return false;
            const t = new ChessC(fenBefore); t.move({ from: m.from, to: m.to, promotion: m.promotion });
            if (t.in_checkmate()) return true;
            return hanging(t, side, min).worst - (m.captured ? PV[m.captured] : 0) < net;
          });
        }
      }
    }
    return out;
  }
  const endgame = fen => { let m = 0; for (const ch of fen.split(" ")[0]) { const t = ch.toLowerCase(); if ("nbrq".includes(t)) m += PV[t]; } return m <= 20; };

  /** plies until the mover has its material back along the engine's line after the move (null: not within the line) */
  function regainPly(fenBefore, move, pvAfter, maxPly = 8) {
    if (!pvAfter || !pvAfter.length) return null;
    const g = new ChessC(fenBefore), side = g.turn();
    const m0 = material(g), base = side === "w" ? m0.w - m0.b : m0.b - m0.w;
    if (!g.move({ from: move.from, to: move.to, promotion: move.promotion })) return null;
    let lowest = Infinity;
    for (let i = 0; i < Math.min(maxPly, pvAfter.length); i++) {
      const u = pvAfter[i];
      if (!g.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] })) return null;
      const m = material(g), bal = side === "w" ? m.w - m.b : m.b - m.w;
      lowest = Math.min(lowest, bal);
      if (lowest < base && bal >= base) return i + 1;          // it went down, and it is back
    }
    return null;
  }

  // ---------------------------------------------------------------- the fitted model (see FIT notes)
  const MODEL = { lo: 0.35, hi: 0.8 };
  const PRESETS = {
    // fitted against chess.com's own Brilliant labels: scripts/brilliant_bench.js
    chesscom: { near: 5, sac: 2, after: 45, won: 100, endgame: true, onlyGap: 10, ignored: true, generous: false, forced: true, promo: false, illusion: 0 },
    strict: { near: 0, sac: 3, after: 50, won: 90, endgame: true, onlyGap: 15, ignored: false, generous: false, forced: true, promo: true, illusion: 4 },
    generous: { near: 4, sac: 1, after: 30, won: 99, endgame: false, onlyGap: 10, ignored: true, generous: true, forced: false, promo: false, illusion: 0 },
  };

  /** Everything about a move that the Brilliant rules look at, worked out once.
      o: { fen, move {from,to,promotion}, played, best, legal, book, rating,
           before, after: the mover's expected points x100 for the best move and for the move played,
           alt: the mover's expected points x100 for the best other move (or null), pvAfter } */
  function features(o) {
    const g = new ChessC(o.fen);
    const piece = (g.get(o.move.from) || {}).type;
    const sacP = sacrifice(o.fen, o.move, { pawns: true });
    const sacN = sacP.net && PV[sacP.piece] >= 3 ? sacP : sacrifice(o.fen, o.move, { pawns: false });
    return {
      kingMove: piece === "k", inCheck: g.in_check(), promotion: !!o.move.promotion,
      sacAny: sacP, sacPiece: sacN, endgame: endgame(o.fen),
      regain: o.pvAfter ? regainPly(o.fen, o.move, o.pvAfter) : null,
      isBest: !!o.best && o.played === o.best,
      loss: Math.max(0, o.before - o.after), before: o.before, after: o.after, alt: o.alt,
      legal: o.legal, book: !!o.book, rating: +o.rating || 1500,
    };
  }
  /** The Brilliant rules on those features, each with its reason: { ok, checks, generous, rating } */
  function decide(f, P) {
    const checks = [], add = (id, ok, text) => checks.push({ id, ok, text });
    const g = P.generous ? clamp((1800 - f.rating) / 1000, 0, 1) : 0;
    const near = P.near + 3 * g, after = P.after - 10 * g, sacMin = Math.max(1, P.sac - (g >= 0.5 ? 1 : 0));
    add("near", f.isBest || f.loss <= near, f.isBest ? "It is the engine's best move" : `It loses ${f.loss.toFixed(1)} points of expected score against the best move (allowed: ${near.toFixed(1)})`);
    const s = sacMin >= 2 ? f.sacPiece : f.sacAny;
    let sacOk = !f.kingMove && s.net >= sacMin && !(s.ignored && !s.savable) && !(s.ignored && !P.ignored);
    let txt = f.kingMove ? "A king move is not a sacrifice" : s.mate ? "It mates at once: nothing is given up"
      : s.net > 0 ? `It gives up ${NAMES[s.piece] || "material"}${s.kind === "indirect" ? " (not the piece that moved)" : s.ignored ? ", left where it was attacked" : ""}: ${s.net} point${s.net === 1 ? "" : "s"} net (needs ${sacMin}+)`
      : "Nothing is given up";
    if (s.ignored && !s.savable) txt += ": it could not have been saved anyway";
    else if (s.ignored && !P.ignored) txt += ": leaving an attacked piece doesn't count here";
    add("sac", sacOk, txt);
    if (P.illusion && sacOk && f.regain != null && f.regain <= P.illusion) add("illusion", false, `The material comes straight back (${f.regain} plies later on the engine's line): not a real sacrifice`);
    add("after", f.after >= after, `After it: ${f.after.toFixed(0)}% expected for the mover (needs ${after.toFixed(0)}%+)`);
    const altV = f.alt != null ? f.alt : f.before;
    add("won", P.won >= 100 || altV < P.won, P.won >= 100 ? "The already-winning check is off"
      : `${f.alt != null ? "With the best other move" : "Before it (the next best move wasn't measured)"}: ${altV.toFixed(0)}% (must be under ${P.won}%)`);
    if (P.endgame && f.endgame) {
      const gap = f.alt != null ? f.before - f.alt : null;
      const only = f.isBest && gap != null && gap >= P.onlyGap;
      add("endgame", only, only ? `Endgame: the only good move, ${gap.toFixed(0)} points better than the next`
        : f.isBest && gap == null ? "Endgame: it must be the only good move, and the next best wasn't measured"
        : f.isBest ? `Endgame: not the only good move (only ${gap.toFixed(0)} points better than the next, needs ${P.onlyGap})` : "Endgame: it must be the only good move");
    }
    if (P.forced && f.inCheck) add("forced", false, "It was played to get out of check: no choice, no credit");
    if (P.promo && f.promotion) add("promo", false, "A promotion isn't counted as a sacrifice");
    if (f.legal <= 1) add("only", false, "It was the only legal move");
    if (f.book) add("book", false, "A book move");
    return { ok: checks.every(c => c.ok), checks, generous: g, rating: f.rating, sac: s };
  }

  /** chess.com's table, on expected points lost (x100) */
  function classByLoss(loss, isBest) {
    if (isBest || loss < 0.1) return "best";
    if (loss < 2) return "excellent";
    if (loss < 5) return "good";
    if (loss < 10) return "inaccuracy";
    if (loss < 20) return "mistake";
    return "blunder";
  }

  const API = { PV, MATE, MODEL, PRESETS, slope, ep, cpFromWin, see, hanging, sacrifice, endgame, regainPly, features, decide, classByLoss, material };
  if (typeof module !== "undefined" && module.exports) module.exports = API; else root.BrilCore = API;
})(typeof window !== "undefined" ? window : globalThis);
