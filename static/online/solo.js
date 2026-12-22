/* Solo puzzles: every piece is yours, every move must capture, and one piece must be left. A piece captures at most twice (then it turns
   black and only waits to be taken), and a king is always the last one standing.
   Every puzzle is made backwards from its solution, so each can be solved; how often blind play solves it decides how hard it is. */
window.PlaySolo = (() => {
  "use strict";
  const FILES = "abcdefgh", nm = s => FILES[s & 7] + ((s >> 3) + 1), DIR = { R: [[1, 0], [-1, 0], [0, 1], [0, -1]], B: [[1, 1], [1, -1], [-1, 1], [-1, -1]] }, HOP = { N: [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]], K: [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]], P: [[-1, 1], [1, 1]] };
  DIR.Q = [...DIR.R, ...DIR.B]; const any = l => l[Math.random() * l.length | 0];
  /** The squares a piece on s could capture on (board: Map square -> { t, n: captures made }); back: where it could have come from instead. */
  function reach(b, s, t, back) {
    const x0 = s & 7, y0 = s >> 3, out = [];
    if (HOP[t]) { for (const [dx, dy] of HOP[t]) { const x = x0 + (back ? -dx : dx), y = y0 + (back ? -dy : dy); if (x < 0 || y < 0 || x > 7 || y > 7 || (t === "P" && (back ? y < 1 : y > 6))) continue; const q = y * 8 + x; if (back ? !b.has(q) : b.has(q)) out.push(q); } return out; }
    for (const [dx, dy] of DIR[t]) { let x = x0 + dx, y = y0 + dy; while (x >= 0 && y >= 0 && x < 8 && y < 8) { const q = y * 8 + x; if (b.has(q)) { if (!back) out.push(q); break; } if (back) out.push(q); x += dx; y += dy; } } return out;
  }
  const moves = b => { const out = []; for (const [s, p] of b) if (p.n < 2) for (const q of reach(b, s, p.t)) if (b.get(q).t !== "K") out.push([s, q]); return out; };
  const after = (b, [s, q]) => { const n = new Map(b), p = b.get(s); n.delete(s); n.set(q, { t: p.t, n: p.n + 1 }); return n; };
  function build(size, king) {
    for (;;) {
      let b = new Map([[Math.random() * 64 | 0, { t: king ? "K" : any("QRBNR"), n: 0 }]]); const way = [], first = [...b][0]; if (first[1].t === "P" && (first[0] < 8 || first[0] > 55)) continue;
      while (b.size < size) {
        const can = [...b].filter(([, p]) => p.n < 2).flatMap(([s, p]) => reach(b, s, p.t, true).filter(f => p.t !== "P" || f > 7).map(f => [f, s])); if (!can.length) break;
        // a piece steps back to f and what it took stands on s again
        const [f, s] = any(can), p = b.get(s), v = any(s < 8 || s > 55 ? "NBRNBRQ" : "PPPNNBBRRQ"), n = new Map(b); n.set(f, { t: p.t, n: p.n + 1 }); n.set(s, { t: v, n: 0 }); b = n; way.unshift([f, s]);
      }
      if (b.size === size) { for (const p of b.values()) p.n = 0; return { b, way }; }
    }
  }
  function luck(b, tries = 160) { let ok = 0; for (let k = 0; k < tries; k++) { let c = b, m; while (c.size > 1 && (m = moves(c)).length) c = after(c, any(m)); if (c.size === 1) ok++; } return ok / tries; }
  function solve(b, seen = new Set(), cap = { n: 60000 }) { if (b.size === 1) return []; const k = [...b].map(([s, p]) => s + p.t + p.n).sort().join(); if (seen.has(k) || --cap.n < 0) return null; seen.add(k); for (const m of moves(b)) { const r = solve(after(b, m), seen, cap); if (r) return [m, ...r]; } return null; }
  /** A puzzle for a level: more pieces as you go, and less room for luck. */
  function puzzle(level) {
    const size = Math.min(14, 2 + Math.floor(Math.sqrt(level * 2.4))), most = level < 4 ? 1 : level < 10 ? 0.4 : level < 25 ? 0.15 : 0.06; let best = null;
    for (let k = 0, t = Date.now(); k < 60 && (k < 6 || Date.now() - t < 350); k++) { const p = build(size, Math.random() < 0.35); p.luck = luck(p.b); if (!best || Math.abs(p.luck - most * 0.6) < Math.abs(best.luck - most * 0.6)) best = p; if (p.luck <= most && p.luck >= most * 0.15) break; } return best;
  }

  function open({ app, $, snd, fx, toast, table, store, set, I, title }) {
    const st = { level: 1, row: 0, best: 0, ...store.get("solo", {}) }, bd = table(); document.documentElement.style.setProperty("--hue", "#B9A2FF"); document.title = "Solo puzzles | Tabula Play"; title(`<span class="em">${I.solo}</span><b>Solo puzzles</b>`);
    let P, b, past, trail, helped, over, last = null, timer = 0;      // trail: the moves made so far
    const view = () => ({ rows: Array.from({ length: 8 }, (_, y) => Array.from({ length: 8 }, (_, x) => { const p = b.get((7 - y) * 8 + x); return p ? (p.n >= 2 ? "b" : "w") + p.t : ""; })), last: last && last.map(nm), turn: "w" });
    const draw = (animate = true) => { bd.arrows([]); bd.show(view(), { animate }); const m = over ? [] : moves(b); bd.allow(over ? "none" : "move", m.map(([s, q]) => nm(s) + nm(q)), "w"); panel(m); };
    const fresh = () => { clearTimeout(timer); P = puzzle(st.level); b = P.b; past = []; trail = []; helped = over = false; last = null; draw(); };
    const at = u => [(u.charCodeAt(0) - 97) + (u[1] - 1) * 8, (u.charCodeAt(2) - 97) + (u[3] - 1) * 8];
    bd.on.move = u => { const m = at(u); past.push([b, last]); trail.push(m); b = after(b, m); last = m; snd("capture"); if (b.size === 1) won(); else { draw(); const s = bd.spot(nm(m[1])); fx.sparks(s[0], s[1], ["#E5DCFF", "#B9A2FF"], 9, 150, 0.12); if (!moves(b).length) { over = true; bd.allow("none"); snd("lose"); panel([]); } } };
    bd.on.no = (k, s) => { const p = b.get((s.charCodeAt(0) - 97) + (s[1] - 1) * 8); if (p && !over) toast(p.n >= 2 ? "This piece has captured twice: it can only be taken." : "This piece has nothing to capture.", 1500); };
    function won() { over = true; if (!helped) { st.level++; st.row++; st.best = Math.max(st.best, st.row); } store.set("solo", st); draw(); snd("win"); const f = bd.host.getBoundingClientRect(); fx.win(f.left + f.width / 2, f.top + f.height / 2, f.width * 0.8); timer = setTimeout(() => app.isConnected && bd.host.isConnected && fresh(), 1700); }
    function panel(m) {
      const left = b.size, done = left === 1, stuck = !done && !m.length, w = $("#side"); if (!w) return;
      w.innerHTML = `<div class="solobox"><div class="lvl"><small>Level</small><b>${st.level}</b></div><div class="nums"><span><b>${left}</b><small>pieces left</small></span><span><b>${st.row}</b><small>in a row</small></span><span><b>${st.best}</b><small>best run</small></span></div>
        <p class="msg ${done ? "good" : stuck ? "bad" : ""}">${done ? (helped ? "Solved, with help. The next one counts again." : "Solved!") : stuck ? "Nothing left to capture. Take a move back, or begin again." : "Capture until one piece is left."}</p>
        <ul class="rules"><li>Every move must capture.</li><li>A piece may capture twice. Then it turns black and can only be taken.</li><li>A king is never taken: it must be the last piece.</li></ul>
        <div class="acts"><button class="act" data-so="undo" ${past.length && !done ? "" : "disabled"}>${I.back}<span>Take back</span></button><button class="act" data-so="again" ${past.length && !done ? "" : "disabled"}>${I.again}<span>Again</span></button><button class="act" data-so="hint" ${done || stuck ? "disabled" : ""}>${I.hint}<span>Hint</span></button><button class="act" data-so="next">${I.next}<span>Another</span></button></div></div>`;
      w.onclick = e => { const x = e.target.closest("[data-so]"); if (!x) return; const k = x.dataset.so;
        if (k === "undo") { [b, last] = past.pop(); trail.pop(); over = false; snd("move"); draw(); } else if (k === "again") { [b, last] = past[0]; past = []; trail = []; over = false; snd("move"); draw(); } else if (k === "next") { if (!done && past.length) { st.row = 0; store.set("solo", st); } fresh(); }
        else {                                               // the puzzle's own way while you are on it, otherwise a search from here
          const on = trail.every((m, i) => m[0] === P.way[i][0] && m[1] === P.way[i][1]), cap = { n: 60000 }, r = on ? P.way.slice(trail.length) : solve(b, new Set(), cap); helped = true;
          if (r && r.length) bd.arrows([{ from: nm(r[0][0]), to: nm(r[0][1]), kind: "hint" }]); else toast(cap.n < 0 ? "No hint from here. Take a move back." : "From here it can't be solved. Take a move back."); } };
    }
    set({ board: bd, close: () => { clearTimeout(timer); const w = $("#side"); if (w) w.onclick = null; }, key: e => { if (e.key === "ArrowLeft" && past.length && !(over && b.size === 1)) { [b, last] = past.pop(); trail.pop(); over = false; draw(); e.preventDefault(); } } }); fresh();
  }
  /** The small board in the lobby: a puzzle that solves itself, then another. */
  function demo(host, PB) {
    const bd = new PB.Board(host, { demo: true }); bd.speed = 320; let T = 0, P, b, k;
    const show = last => bd.show({ rows: Array.from({ length: 8 }, (_, y) => Array.from({ length: 8 }, (_, x) => { const p = b.get((7 - y) * 8 + x); return p ? (p.n >= 2 ? "b" : "w") + p.t : ""; })), last, turn: "w" }, { animate: !!last });
    const tick = () => { if (!host.isConnected) return; if (!P) { P = puzzle(9); b = P.b; k = 0; show(null); T = setTimeout(tick, 1200); return; } if (k >= P.way.length) { P = null; T = setTimeout(tick, 1500); return; } const m = P.way[k++]; b = after(b, m); show(m.map(nm)); T = setTimeout(tick, 900); };
    tick(); return { stop: () => clearTimeout(T) };
  }
  return { open, demo, puzzle, moves, after, solve, luck };
})();
