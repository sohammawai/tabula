/* Mr. Brilliant in the browser: engine/brilliant.py's hunt for sound sacrifices (pick_sf), move for move the same rules.
   His main search is Stockfish at full strength. Then every sacrifice on the board gets a short look, the most promising
   ones a search of their own, and one is played only if it costs next to nothing. With none, he prefers, among moves that
   are as good, the one that attacks, sets a sacrifice up, or at least keeps the pieces on.
   engine.js calls pick() with its own way of searching; the Spotter uses it too. No screen here, and no engine. */
(function (root) {
  "use strict";
  const inNode = typeof module !== "undefined" && module.exports;
  const ChessC = typeof root.Chess === "function" ? root.Chess : (inNode ? require("../chess.js").Chess : null);
  const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  const EP = 8, MIN_SAC = 2, MAX_LOSS = 2, MAX_BEFORE = 93, MIN_AFTER = 50, MAX_SCREEN = 12, MAX_VERIFY = 3, STEER_LINES = 5;
  const KEEP_LOSS = 1, KEEP_PLIES = 4, KEEP_GAIN = 0.4, TRADE_FREE_BELOW = 20;
  const sqName = i => "abcdefgh"[i & 15] + "87654321"[i >> 4];
  const uciOf = m => sqName(m.from) + sqName(m.to) + (m.promotion || "");
  const isCapture = m => !!m.captured || !!(m.flags & EP);
  const taken = m => (m.captured ? VAL[m.captured] : m.flags & EP ? 1 : 0);
  const apart = (a, b) => Math.max(Math.abs((a & 15) - (b & 15)), Math.abs((a >> 4) - (b >> 4)));
  const winPct = l => (l && l.wdl ? (l.wdl[0] + l.wdl[1] / 2) / 10 : null);
  const find = (g, uci) => g.fast_moves().find(m => uciOf(m) === uci) || null;

  // ---------------------------------------------------------------- what a move gives up
  /** The most the side to move can win with one capture, counting a recapture (pieces only, not pawns). */
  function exposure(g) {
    let worst = 0;
    for (const c of g.fast_moves()) {
      const victim = taken(c); if (victim < 3) continue;
      g.fast_make(c);
      const back = g.fast_moves().some(m => m.to === c.to && isCapture(m));
      g.fast_undo();
      worst = Math.max(worst, back ? victim - VAL[c.piece] : victim);
    }
    return worst;
  }
  function sacrificeAmount(g, m) {
    const gained = taken(m), check0 = g.fast_in_check(), fen = g.fen();
    g.fast_make(m);
    const worst = exposure(g), gives = g.fast_in_check();
    g.fast_undo();
    if (worst - gained < MIN_SAC || isCapture(m) || gives) return worst - gained;
    let pre = 0;
    if (!check0) {                                     // was it hanging already? Then nothing new is given up
      const f = fen.split(" "); f[1] = f[1] === "w" ? "b" : "w"; f[3] = "-";
      const o = new ChessC(); if (o.load(f.join(" "))) pre = exposure(o);
    }
    return worst <= pre ? 0 : worst - gained;
  }
  function isBrilliant(g, m, before, after, best) {
    if (m.piece === "k") return false;
    return (uciOf(m) === best || Math.max(0, before - after) < MAX_LOSS) && g.fast_moves().length > 1 && before <= MAX_BEFORE && after >= MIN_AFTER && sacrificeAmount(g, m) >= MIN_SAC;
  }
  const kingOf = (g, color) => { const b = g.fast_state().board; for (let i = 0; i < 120; i++) { if (i & 0x88) { i += 7; continue; } const p = b[i]; if (p && p.type === "k" && p.color === color) return i; } return -1; };
  function sacrifices(g, banned) {
    const out = [], them = g.fast_turn() === "w" ? "b" : "w", k = kingOf(g, them);
    for (const m of g.fast_moves()) {
      if (m.piece === "k" || banned.has(uciOf(m)) || sacrificeAmount(g, m) < MIN_SAC) continue;
      g.fast_make(m); const check = g.fast_in_check(); g.fast_undo();
      out.push([(check ? 3 : 0) + (isCapture(m) ? 1 : 0) + (k >= 0 ? Math.max(0, 4 - apart(m.to, k)) / 4 : 0), uciOf(m)]);
    }
    return out.sort((a, b) => b[0] - a[0]).slice(0, MAX_SCREEN).map(x => x[1]);
  }

  // ---------------------------------------------------------------- pressure on their king
  const KNIGHT = [-33, -31, -18, -14, 14, 18, 31, 33], RING = [-17, -16, -15, -1, 1, 15, 16, 17], LINES = [-16, -1, 1, 16], DIAGS = [-17, -15, 15, 17];
  function reach(b, from) {                            // squares the piece on `from` attacks
    const p = b[from], out = []; if (!p) return out;
    const steps = { n: KNIGHT, k: RING, p: p.color === "w" ? [-17, -15] : [15, 17] }[p.type];
    if (steps) { for (const d of steps) if (!((from + d) & 0x88)) out.push(from + d); return out; }
    for (const d of p.type === "r" ? LINES : p.type === "b" ? DIAGS : RING) for (let s = from + d; !(s & 0x88); s += d) { out.push(s); if (b[s]) break; }
    return out;
  }
  function pressure(g, m, pv) {
    const me = g.fast_turn();
    g.fast_make(m);
    const b = g.fast_state().board, k = kingOf(g, me === "w" ? "b" : "w"), zone = new Set(RING.map(d => k + d).filter(s => !(s & 0x88)));
    let hits = 0, threats = 0;
    for (let i = 0; i < 120; i++) { if (i & 0x88) { i += 7; continue; } if (b[i] && b[i].color === me) for (const s of reach(b, i)) if (zone.has(s)) hits++; }
    for (const s of reach(b, m.to)) if (b[s] && b[s].color !== me && (b[s].type === "q" || b[s].type === "r")) threats++;
    const check = g.fast_in_check();
    g.fast_undo();
    return hits + (check ? 3 : 0) + 2 * threats + upcoming(g, pv);
  }
  /** How soon the line has the mover sacrificing: 3 on the next move, 2 on the one after, else 0. */
  function upcoming(g, pv) {
    let n = 0, r = 0;
    for (let i = 0; i < Math.min(5, pv.length); i++) {
      const m = find(g, pv[i]); if (!m) break;
      if ((i === 2 || i === 4) && m.piece !== "k" && sacrificeAmount(g, m) >= MIN_SAC) { r = i === 2 ? 3 : 2; break; }
      g.fast_make(m); n++;
    }
    while (n--) g.fast_undo();
    return r;
  }
  function attackingChoice(g, best, before, lines, margin) {
    const own = lines.find(l => l.pv[0] === best), mb = find(g, best); if (!mb) return null;
    const base = pressure(g, mb, own ? own.pv : [best]);
    let rank = [0, before], pick = null;
    for (const l of lines) {
      const uci = l.pv[0], w = winPct(l), m = find(g, uci);
      if (!m || uci === best || before - w > margin || sacrificeAmount(g, m) >= MIN_SAC) continue;
      const gain = pressure(g, m, l.pv) - base;
      if (gain > 0 && (gain > rank[0] || (gain === rank[0] && w > rank[1]))) { rank = [gain, w]; pick = uci; }
    }
    return pick;
  }

  // ---------------------------------------------------------------- keeping the pieces on
  function materialLeft(g, pv, plies) {
    let n = 0;
    for (const u of pv.slice(0, plies)) { const m = find(g, u); if (!m) break; g.fast_make(m); n++; }
    const b = g.fast_state().board; let s = 0;
    for (let i = 0; i < 120; i++) { if (i & 0x88) { i += 7; continue; } if (b[i] && b[i].type !== "k") s += b[i].type === "p" ? 0.25 : 1; }
    while (n--) g.fast_undo();
    return s;
  }
  function keepPieces(g, lines, maxLoss) {
    if (lines.length < 2 || winPct(lines[0]) < TRADE_FREE_BELOW) return null;
    const top = winPct(lines[0]), n = Math.min(KEEP_PLIES, ...lines.map(l => l.pv.length)), base = materialLeft(g, lines[0].pv, n);
    let pick = null, key = [base + KEEP_GAIN - 1e-9, 0];
    for (const l of lines.slice(1)) {
      const w = winPct(l), m = find(g, l.pv[0]);
      if (!m || top - w > maxLoss || sacrificeAmount(g, m) > 0) continue;
      const k = materialLeft(g, l.pv, n);
      if (k > key[0] || (k === key[0] && w > key[1])) { pick = l; key = [k, w]; }
    }
    return pick && { uci: pick.pv[0], loss: +(top - winPct(pick)).toFixed(2), kept: +(key[0] - base).toFixed(2) };
  }

  // ---------------------------------------------------------------- his choice
  const margins = t => (t === "precise" ? [0.6, 0.15] : t === "bold" ? [1.9, 0.8] : t === "aggressive" ? [1.9, 1.5] : [1.5, 0.4]);
  const sanOf = (g, uci) => { const t = new ChessC(g.fen()), m = t.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); return m ? m.san : uci; };
  const one = x => Math.round(x * 10) / 10;
  const describe = (g, uci, before, after, source, pv) => ({ uci, san: sanOf(g, uci), before: one(before), after: one(after), loss: one(Math.max(0, before - after)),
    sacrifice: sacrificeAmount(g, find(g, uci)), source, pv: (pv || [uci]).slice(0, 12) });
  /** o: { line, main (Stockfish's best line), limit, exclude, steer, tuning, left(), stopped(), note(text), search(question) } */
  async function pick(o) {
    const g = o.line.g, best = o.main.pv[0], before = winPct(o.main), [giveUp, steerLoss] = margins(o.tuning);
    const res = { move: best, best, brilliant: null, checked: [], creative: null };
    if (before == null) return res;
    if (isBrilliant(g, find(g, best), before, before, best)) { res.brilliant = describe(g, best, before, before, "search", o.main.pv); return res; }
    if (before < TRADE_FREE_BELOW || before > MAX_BEFORE) return res;            // decided already
    const part = (share, most, floor) => {                                       // a check's share of his thinking time
      if (o.limit.nodes) return { nodes: Math.max(20000, o.limit.nodes * share) };
      const t = Math.max(floor, (o.limit.time || 1) * share), left = o.left ? o.left() : null;
      return { time: left == null ? t : Math.max(0.05, Math.min(t, left * most)) };
    };
    const screen = () => part(0.35, 0.3, 0.08), deep = () => part(0.5, 0.2, 0.1);
    const alone = async uci => { const r = await o.search({ ...deep(), roots: [uci] }), l = r && r.lines[0]; return l && l.pv[0] === uci ? l : null; };
    const canGive = before >= MIN_AFTER, no = new Set(o.exclude || []), list = canGive ? sacrifices(g, new Set([...no, best])) : [];
    if (list.length && !o.stopped()) {
      if (o.note) o.note(`Screening ${list.length} sacrifice${list.length > 1 ? "s" : ""}…`);
      const r = await o.search({ ...screen(), multipv: list.length, roots: list });
      const near = [];
      for (const l of r ? r.lines : []) {
        const w = winPct(l); if (w == null) continue;
        res.checked.push({ move: l.pv[0], win: one(w) });
        if (before - w < giveUp + 3) near.push([w, l.pv[0]]);
      }
      near.sort((a, b) => b[0] - a[0]);
      let top = null;
      for (const [, uci] of near.slice(0, MAX_VERIFY)) {
        if (o.stopped()) break;
        if (o.note) o.note(`Checking the sacrifice ${sanOf(g, uci)}…`);
        const l = await alone(uci); if (!l) continue;
        const w = winPct(l);
        res.checked.push({ move: uci, win: one(w), deep: true });
        if (before - w < giveUp && isBrilliant(g, find(g, uci), before, w, best) && (!top || w > top.w)) top = { w, uci, pv: l.pv };
      }
      if (top) { res.move = top.uci; res.brilliant = describe(g, top.uci, before, top.w, "verified", top.pv); return res; }
    }
    if (!o.steer || o.stopped()) return res;
    // no sacrifice today: attack, set one up, or keep the pieces on, among moves that are practically as good
    const r = await o.search({ ...screen(), multipv: STEER_LINES }), lines = (r ? r.lines : []).filter(l => winPct(l) != null && !no.has(l.pv[0]));
    if (o.tuning === "aggressive" && lines.length && !o.stopped()) {
      const ref = Math.max(before, winPct(lines[0])), uci = attackingChoice(g, best, ref, lines, steerLoss);
      if (uci) {
        const l = await alone(uci), w = winPct(l);
        if (w != null && ref - w <= steerLoss) { res.move = uci; res.creative = { san: sanOf(g, uci), loss: +Math.max(0, ref - w).toFixed(2), attack: true }; return res; }
      }
    }
    if (lines.length > 1 && lines[0].pv[0] === best) {
      const top = winPct(lines[0]), base = upcoming(g, lines[0].pv);
      let found = null, key = [0, 0];
      for (const l of canGive ? lines.slice(1) : []) {
        const w = winPct(l), m = find(g, l.pv[0]);
        if (!m || top - w > steerLoss || m.piece === "k" || sacrificeAmount(g, m) > 0) continue;
        const up = upcoming(g, l.pv);
        if (up >= MIN_SAC && up > base && (up > key[0] || (up === key[0] && w > key[1]))) { found = l; key = [up, w]; }
      }
      if (found) { res.move = found.pv[0]; res.creative = { san: sanOf(g, res.move), best_san: sanOf(g, best), loss: +(top - key[1]).toFixed(2), sets_up: key[0] }; }
      else {
        const k = keepPieces(g, lines, Math.min(KEEP_LOSS, giveUp));
        if (k) { res.move = k.uci; res.creative = { san: sanOf(g, k.uci), best_san: sanOf(g, best), loss: k.loss, keeps: k.kept }; }
      }
    }
    return res;
  }

  const API = { pick, sacrifices, sacrificeAmount, isBrilliant, upcoming, pressure, attackingChoice, keepPieces, materialLeft, winPct, margins };
  if (inNode) module.exports = API;
  root.TabulaSacrifice = API;
})(typeof window !== "undefined" ? window : globalThis);
