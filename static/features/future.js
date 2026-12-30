/* Future sight: hold V (or press and hold the chip) and the board fades a few moves forward into the
   likeliest human continuation at your rating (the Move for a rating slider): not the engine's line, the moves
   people like you actually play. Ghost pieces slide through it one move at a time, each landing square numbered;
   let go and the board comes back. The line comes from Maia (/api/human/line, engine/pressure.py). */
(() => {
  "use strict";
  const T = window.Tabula; if (!T || !T.rated) return;
  const { $, esc, S } = T;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const lines = new Map();     // position + rating -> line
  let on = false, run = 0, layer = null, over = null, timers = [], posKey = "";
  const here = () => { const st = T.state(); return T.rated.keyAt(st, T.livePly()); };

  const board = () => T.boardEl();
  const xy = sq => T.colRow(sq);
  const plies = () => Math.max(2, Math.min(12, +S.futurePlies || 6));

  function allowed() {
    const st = T.state();
    return !st.drill && !document.body.classList.contains("drill") && !S.halt && !S.maiaOff && !(T.deepPart && T.deepPart("deepMaia")) && !(T.inTour && T.inTour());
  }
  async function line(st, ply, R) {
    const moves = st.hist.slice(0, ply).map(T.uciOf);
    const k = `${st.startFen}|${moves.join(" ")}|${R}|${plies()}`;
    if (lines.has(k)) return lines.get(k);
    const r = await fetch("/api/human/line", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fen: st.startFen, moves, rating: R, plies: plies() }) });
    if (!r.ok) throw new Error(r.status === 404 ? "This needs the newer server. Restart serve.bat." : "The server did not answer.");
    const d = await r.json();
    if (d.error) throw new Error(d.error);
    if (lines.size > 200) lines.clear();
    if (d.line && d.line.length) lines.set(k, d.line);
    return d.line || [];
  }

  function piece(color, type, sq) {
    const el = document.createElement("div");
    el.className = `pc fs-pc ${color}`;
    el.innerHTML = T.pieceSvg(color, type);
    put(el, sq);
    return el;
  }
  function put(el, sq) { const [c, r] = xy(sq); el.style.transform = `translate(${c * 100}%, ${r * 100}%)`; }

  async function start() {
    if (on) return;
    if (!allowed()) { T.toast(S.halt ? "The engines are off. Turn them on under Engines for Future sight" : (T.deepPart && T.deepPart("deepMaia")) ? "Deep analysis is on, so Maia waits: turn it off for Future sight" : S.maiaOff ? "Maia is off: Future sight is Maia's (turn Maia back on with the chip on the analysis board, or in Settings)" : T.inTour && T.inTour() ? "Not in a tournament game" : "Not during a drill", 1600); return; }
    on = true; const mine = ++run; posKey = here();
    const st = T.state(), ply = T.livePly(), R = T.rated.rating();
    const fen = T.fenAt(ply);
    chip.classList.add("on");
    let ln;
    try { ln = await line(st, ply, R); } catch (e) { if (mine === run) { T.toast(e.message, 2000); stop(); } return; }
    if (mine !== run || !on) return;
    if (!ln.length) { T.toast("No moves to see from here", 1400); stop(); return; }
    show(fen, ln, R, mine);
  }

  function show(fen, ln, R, mine) {
    const b = board();
    layer = document.createElement("div");
    layer.className = "fs-layer"; layer.setAttribute("aria-hidden", "true");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 8 8"); svg.setAttribute("preserveAspectRatio", "none"); svg.classList.add("fs-trail");
    const ghosts = document.createElement("div"); ghosts.className = "fs-ghosts";
    const marks = document.createElement("div"); marks.className = "fs-marks";
    const cap = document.createElement("div"); cap.className = "fs-cap";
    // the numbers and the line of moves stand over the pieces; on the board in 3D its own pieces play the line, so the ghosts stay away
    over = document.createElement("div"); over.className = "fs-layer fs-over"; over.setAttribute("aria-hidden", "true"); over.append(marks, cap);
    layer.append(svg, ghosts);
    b.append(layer, over);
    b.classList.add("futuring");
    // the position now, as ghosts
    const game = new Chess(fen);
    const at = new Map();
    game.board().forEach((row, r) => row.forEach((p, c) => { if (p) { const sq = "abcdefgh"[c] + (8 - r); const el = piece(p.color, p.type, sq); ghosts.appendChild(el); at.set(sq, el); } }));
    const deep = T.solid && T.solid(), men = deep && new Map();
    if (deep) { const real = T.pieces(); for (const [sq, el] of at) { const c = el.classList.contains("w") ? "w" : "b", t = game.get(sq).type, m = real.find(p => p.sq === sq && p.c === c && p.t.toLowerCase() === t); men.set(el, { el: m ? m.el : el, c, t }); } }
    const act = o => { if (deep && T.solid() === deep) deep.dream([...at].map(([sq, el]) => ({ ...men.get(el), sq })), o); };
    act({ animate: false });
    const moveNo = (i, color) => { const full = +fen.split(" ")[5] + Math.floor((i + (fen.split(" ")[1] === "b" ? 1 : 0)) / 2); return color === "w" ? `${full}.` : `${full}…`; };
    cap.innerHTML = `<span class="fs-tag">Future sight · ${R}</span><span class="fs-line">${ln.map((m, i) => `<span data-i="${i}">${i === 0 || m.color === "w" ? `<small>${moveNo(i, m.color)}</small>` : ""}${esc(m.san)}</span>`).join(" ")}</span>`;
    const step = reduced.matches ? 0 : Math.max(380, Math.min(900, (+S.anim || 200) * 2.6));
    const apply = i => {
      if (mine !== run || !layer) return;
      const m = ln[i];
      const mv = game.move({ from: m.uci.slice(0, 2), to: m.uci.slice(2, 4), promotion: m.uci[4] });
      if (!mv) return;
      const el = at.get(mv.from);
      // captures (en passant takes the pawn beside), castling moves the rook too, a pawn can become a queen
      const capSq = mv.flags.includes("e") ? mv.to[0] + mv.from[1] : mv.flags.includes("c") ? mv.to : null;
      if (capSq && at.get(capSq)) { const dead = at.get(capSq); dead.classList.add("fs-dead"); at.delete(capSq); setTimeout(() => dead.remove(), 600); }
      if (el) { at.delete(mv.from); at.set(mv.to, el); put(el, mv.to); el.classList.add("fs-moved"); }
      if (mv.flags.includes("k") || mv.flags.includes("q")) {
        const rk = mv.to[1], [rf, rt] = mv.flags.includes("k") ? ["h" + rk, "f" + rk] : ["a" + rk, "d" + rk];
        const rook = at.get(rf); if (rook) { at.delete(rf); at.set(rt, rook); put(rook, rt); }
      }
      if (mv.promotion && el) { el.innerHTML = T.pieceSvg(mv.color, mv.promotion); if (deep) men.get(el).t = mv.promotion; }
      act({ ms: Math.min(420, step * 0.7) });
      // the path, fading with each move further ahead, and the number on the landing square
      const [c1, r1] = xy(mv.from), [c2, r2] = xy(mv.to);
      const ln2 = document.createElementNS("http://www.w3.org/2000/svg", "line");
      ln2.setAttribute("x1", c1 + 0.5); ln2.setAttribute("y1", r1 + 0.5); ln2.setAttribute("x2", c2 + 0.5); ln2.setAttribute("y2", r2 + 0.5);
      ln2.setAttribute("class", `fs-path ${mv.color}`); ln2.style.opacity = String(Math.max(0.28, 0.9 - i * 0.1));
      svg.appendChild(ln2);
      const mk = document.createElement("span");
      mk.className = `fs-num ${mv.color}`; mk.innerHTML = `<b>${i + 1}</b>`;
      mk.style.left = `${c2 * 12.5}%`; mk.style.top = `${r2 * 12.5}%`;
      mk.title = `${m.san}: ${Math.round(m.q * 100)}% of ${R} players`;
      marks.appendChild(mk); if (deep && T.solid() === deep) { deep.hang(mk, mv.to); deep.glow(mv.to, mv.color === "w" ? "#E9FBFF" : "#3FC1C9", Math.max(400, step)); }
      cap.querySelectorAll(".fs-line > span").forEach(s => s.classList.toggle("now", +s.dataset.i === i));
      cap.querySelectorAll(".fs-line > span").forEach(s => s.classList.toggle("seen", +s.dataset.i < i));
    };
    if (!step) { ln.forEach((_, i) => apply(i)); return; }
    ln.forEach((_, i) => timers.push(setTimeout(() => apply(i), 260 + i * step)));
  }

  function stop() {
    if (!on && !layer) return;
    on = false; run++;
    timers.forEach(clearTimeout); timers = [];
    chip.classList.remove("on");
    const b = board(); b.classList.remove("futuring");
    for (const l of [layer, over]) if (l) { l.classList.add("fs-out"); setTimeout(() => l.remove(), reduced.matches ? 0 : 220); }
    layer = over = null; const deep = T.solid && T.solid(); if (deep) deep.dream(null, { ms: 260 });
  }

  // the chip, for a mouse or a phone: press and hold
  const row = $(".threatrow");
  const chip = document.createElement("button");
  chip.className = "chip fs-chip"; chip.id = "futureBtn"; chip.type = "button";
  chip.title = `Future sight: hold to see the moves players of your rating are likely to play next (or hold ${T.keyName(T.keyFor("future"))})`;
  chip.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/><path d="M16.5 12h4"/></svg><span>Future sight</span>`;
  if (row) row.appendChild(chip);
  chip.addEventListener("pointerdown", e => { e.preventDefault(); chip.setPointerCapture(e.pointerId); start(); });
  chip.addEventListener("pointerup", stop);
  chip.addEventListener("pointercancel", stop);
  chip.addEventListener("keydown", e => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); start(); } });
  chip.addEventListener("keyup", e => { if (e.key === " " || e.key === "Enter") stop(); });

  T.on("future", v => (v ? start() : stop()));
  document.addEventListener("keyup", e => {
    const k = T.keyFor("future");
    if (on && k && e.key.toLowerCase() === k.toLowerCase()) stop();
  });
  window.addEventListener("blur", stop);
  T.on("render", () => {
    const st = T.state();
    chip.hidden = !!st.drill;
    if (on && posKey !== here()) stop();          // the position changed under it
  });
  T.on("halt", stop); T.on("solid", stop);          // (the board turns flat, or 3D, under it)
  T.future = { start, stop };
})();
