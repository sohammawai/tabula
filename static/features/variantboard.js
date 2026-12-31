/* The Variant board: the game screen of the Variant lab. It looks and behaves like the main board (your board colours and
   texture, frame and coordinates, your piece set, sliding pieces and the knight's hop, the capture fade, drag and drop,
   legal-move markers, last-move and check highlights, the sounds) on any board size, with an evaluation bar, a best-move
   arrow, move labels (Best, Good, Mistake...), captured pieces and material, optional clocks, and a move list you can
   step through. Every part has its own switch in Settings, Variant board. The rules and the bot are the server's
   (engine/fairy.py); the analysis comes from /api/variants/analyse. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const TV = window.TabulaVariants; if (!TV) return;
  const { esc, S } = T;
  const sheet = TV.sheet;
  const on = k => S[k] !== false;                       // a switch that is on unless switched off
  const FILES = "abcdefghij";
  const VAL = { P: 1, N: 3, B: 3, R: 5, Q: 9, K: 0, A: 7, C: 8, Z: 10, H: 4, L: 3, E: 3, F: 3, D: 3, M: 3, Y: 5, U: 6, V: 6, G: 6 };
  const HOP = "NHLE";                                   // the pieces that jump like a knight
  let G = null;                                         // the game being played or watched
  let tick = 0, anaBusy = false, hintOn = false;

  const api = TV.api;
  const colName = c => (c === "w" ? "White" : "Black");
  const specOf = () => G.spec;
  const setS = (k, v) => { S[k] = v; T.save(); };

  // ------------------------------------------------------------ geometry
  // a square is numbered y * w + x (y = 0 is White's first rank). On screen a column c and a row r count from the top left.
  function cr(sq) {
    const { w, h } = G.spec, x = sq % w, y = Math.floor(sq / w), yTop = h - 1 - y;
    return G.flip ? [w - 1 - x, y] : [x, yTop];
  }
  function sqAt(c, r) {
    const { w, h } = G.spec, x = G.flip ? w - 1 - c : c, yTop = G.flip ? h - 1 - r : r;
    return (h - 1 - yTop) * w + x;
  }
  const sqName = sq => FILES[sq % G.spec.w] + (Math.floor(sq / G.spec.w) + 1);
  const view = () => G.st[G.ply];
  const live = () => G.ply === G.moves.length;           // looking at the latest position
  const codeAt = (v, sq) => { const { w, h } = G.spec; const p = v.rows[h - 1 - Math.floor(sq / w)][sq % w]; return p === "#" ? "#" : p || ""; };

  // ------------------------------------------------------------ pieces
  const pieceHtml = code => TV.glyph(code[0], code[1], on("vbBadges"));
  function placeEl(el, sq) { const [c, r] = cr(sq); el.style.transform = `translate(${c * 100}%, ${r * 100}%)`; }
  function lift(el, hop) {
    if (!el || !on("vbLift")) return;
    const lvl = T.fxLevel ? T.fxLevel() : 2;
    if (lvl < 1 || (lvl < 2 && !hop)) return;
    const svg = el.querySelector("svg"); if (!svg) return;
    const d = Math.max(120, +S.anim || 200);
    if (hop) svg.animate([{ transform: "translateY(0) scale(1)" }, { transform: "translateY(-30%) scale(1.14) rotate(-6deg)", offset: 0.48 }, { transform: "translateY(0) scale(1.08, 0.9)", offset: 0.86 }, { transform: "translateY(0) scale(1)" }], { duration: d + 120, easing: "cubic-bezier(.3,.7,.4,1)" });
    else svg.animate([{ transform: "translateY(0) scale(1)" }, { transform: "translateY(-9%) scale(1.13)", offset: 0.45 }, { transform: "translateY(0) scale(1.07, 0.93)", offset: 0.82 }, { transform: "translateY(0) scale(1)" }], { duration: d + 90, easing: "cubic-bezier(.3,.7,.4,1)" });
  }
  function makeEl(code, sq, fadeIn) {
    const el = document.createElement("div");
    el.className = "pc " + code[0];
    el.innerHTML = pieceHtml(code);
    placeEl(el, sq);
    if (fadeIn) { el.style.opacity = "0"; requestAnimationFrame(() => requestAnimationFrame(() => { el.style.opacity = ""; })); }
    G.layer.appendChild(el);
    return { el, code };
  }
  // bring the piece layer to the position of view v. mv = [from, to] when this is one move forward (or back, rev), to animate it
  function syncPieces(v, mv, rev) {
    const { w, h } = G.spec;
    const anim = mv && on("vbSlide") && +S.anim > 0;
    const want = new Map();
    for (let ry = 0; ry < h; ry++) for (let x = 0; x < w; x++) { const p = v.rows[ry][x]; if (p && p !== "#") want.set((h - 1 - ry) * w + x, p); }
    const P = G.pieces;
    let mover = null;
    if (anim) {
      const [a, b] = mv;
      const m = P.get(a);
      if (m) {
        const gone = P.get(b);
        if (gone && !rev) {                                    // the captured piece fades out where it stood
          P.delete(b);
          if (on("vbCapFx")) { gone.el.style.zIndex = "3"; gone.el.classList.add("fade"); setTimeout(() => gone.el.remove(), (+S.anim || 200) + 80); } else gone.el.remove();
        }
        P.delete(a); P.set(b, m); mover = m;
        if (mover.code !== want.get(b) && want.get(b)) { mover.code = want.get(b); mover.el.innerHTML = pieceHtml(mover.code); }
        mover.el.style.zIndex = "6";
        setTimeout(() => { if (mover.el) mover.el.style.zIndex = ""; }, (+S.anim || 200) + 140);
      }
    }
    for (const [sq, e] of [...P]) {
      if (want.get(sq) === e.code) continue;
      P.delete(sq); e.el.remove();
    }
    for (const [sq, code] of want) {
      if (P.has(sq)) { if (!anim) placeEl(P.get(sq).el, sq); continue; }
      P.set(sq, makeEl(code, sq, anim && rev));
    }
    if (anim) {
      for (const [sq, e] of P) placeEl(e.el, sq);
      if (mover && mv) { const code = mover.code; lift(mover.el, HOP.includes(code[1]) && on("vbHop")); }
    } else {
      for (const e of P.values()) { e.el.style.transition = "none"; }
      for (const [sq, e] of P) placeEl(e.el, sq);
      void G.layer.offsetWidth;
      for (const e of P.values()) e.el.style.transition = "";
    }
  }

  // ------------------------------------------------------------ squares
  function hillSet() { const { w } = G.spec; return new Set((((G.spec.win || {}).hill) || []).map(([hx, hy]) => hy * w + hx)); }
  function paintSquares() {
    const { w, h } = G.spec, v = view();
    const legal = G.sel != null && live() ? v.legal.filter(m => m[0] === G.sel) : [];
    const dests = new Set(legal.map(m => m[1]));
    const hill = on("vbHill") ? hillSet() : new Set();
    const style = S.dotStyle || "dot", cs = on("vbCoords") ? (S.coordStyle || "inside") : "off";
    let out = "";
    for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
      const sq = sqAt(c, r), x = sq % w, y = Math.floor(sq / w), code = codeAt(v, sq);
      if (code === "#") { out += `<div class="sq vhole" data-sq="${sq}"></div>`; continue; }
      const dark = (x + y) % 2 === 0;
      let cls = "sq " + (dark ? "d" : "l");
      if (on("vbLast") && v.last && (v.last[0] === sq || v.last[1] === sq)) cls += " last";
      if (G.sel === sq && live()) cls += " sel";
      if (on("vbCheck") && v.check && code && code[1] === "K" && code[0] === v.turn) cls += " check";
      if (hill.has(sq)) cls += " vhill";
      let inner = "";
      if (dests.has(sq) && on("vbDots")) {
        if (style === "square") cls += " tgt";
        else inner += code || style === "ring" ? '<i class="ring"></i>' : '<i class="dot"></i>';
      }
      if (cs === "inside") {
        if (c === 0) inner += `<span class="cr">${y + 1}</span>`;
        if (r === h - 1) inner += `<span class="cf">${FILES[x]}</span>`;
      } else if (cs === "all") inner += `<span class="ca">${FILES[x]}${y + 1}</span>`;
      out += `<div class="${cls}" data-sq="${sq}">${inner}</div>`;
    }
    G.squares.innerHTML = out;
    if (G.xf) {                                              // coordinates outside the board
      const show = cs === "outside";
      G.xf.innerHTML = show ? Array.from({ length: w }, (_, c) => `<span>${FILES[G.flip ? w - 1 - c : c]}</span>`).join("") : "";
      G.xr.innerHTML = show ? Array.from({ length: h }, (_, r) => `<span>${G.flip ? r + 1 : h - r}</span>`).join("") : "";
      G.xf.hidden = G.xr.hidden = !show;
    }
  }
  function paintBadge() {
    const el = G.badge; if (!el) return;
    el.innerHTML = "";
    if (!on("vbLabels") || G.ply < 1 || G.watch) return;
    const lab = labelAt(G.ply); if (!lab) return;
    const k = T.CLS[lab], to = view().last && view().last[1]; if (to == null) return;
    const { w, h } = G.spec, [c, r] = cr(to);
    const edge = (c === w - 1 ? " er" : "") + (r === 0 ? " et" : "");
    el.innerHTML = `<div class="badge ${lab}${edge}" style="left:${(c + 1) / w * 100}%;top:${r / h * 100}%;background:${k.color};--lc:${k.color}" title="${esc(k.label)}">${k.glyph}</div>`;
  }
  function paintArrow() {
    const svg = G.arrows; if (!svg) return; const glow = T.beams.on(), shine = list => { if (svg._beams || list.length) Beams.sync(svg._beams || (svg._beams = Beams.layer(svg.parentNode, svg)), list, { anim: true, still: T.beams.still(), cols: G.spec.w, rows: G.spec.h }); };
    const a = G.watch ? null : G.an[G.ply];
    if (!(hintOn || on("vbArrow")) || !a || !a.top || !a.top.length || view().result || !live()) { svg.innerHTML = ""; shine([]); return; }
    const { w, h } = G.spec, m = a.top[0].move;
    const [c1, r1] = cr(m[0]), [c2, r2] = cr(m[1]);
    const x1 = (c1 + .5) * 100, y1 = (r1 + .5) * 100, x2 = (c2 + .5) * 100, y2 = (r2 + .5) * 100;
    shine(glow ? [{ key: [x1, y1, x2, y2].join(), a: [x1, y1], z: [x2, y2], color: T.beams.color("best"), w: 17 * (+T.S.arrowW || 1), frame: true }] : []); if (glow) { svg.innerHTML = ""; return; }
    const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len, head = 34;
    const ex = x2 - ux * head * .7, ey = y2 - uy * head * .7;
    svg.setAttribute("viewBox", `0 0 ${w * 100} ${h * 100}`);
    svg.innerHTML = `<g opacity=".82" fill="rgb(27,170,107)" stroke="rgb(27,170,107)"><line x1="${x1}" y1="${y1}" x2="${ex}" y2="${ey}" stroke-width="15" stroke-linecap="round"/>` +
      `<polygon stroke="none" points="${x2},${y2} ${x2 - ux * head - uy * head * .55},${y2 - uy * head + ux * head * .55} ${x2 - ux * head + uy * head * .55},${y2 - uy * head - ux * head * .55}"/></g>`;
  }

  // ------------------------------------------------------------ analysis (eval bar, hints, move labels)
  const cap = x => Math.max(-12, Math.min(12, x));
  function labelAt(k) {
    if (G.watch || k < 1) return null;
    const b = G.an[k - 1], a = G.an[k];
    if (!b || !a || !b.top || !b.top.length) return null;
    const col = G.st[k - 1].turn, mine = col === G.side;
    if (!mine && !on("vbLabelBot")) return null;
    const mv = G.moves[k - 1];
    if (b.top.length === 1) return "obvious";
    const sB = b.score, sA = a.score;
    const loss = col === "w" ? cap(sB) - cap(sA) : cap(sA) - cap(sB);
    const same = t => t.move[0] === mv[0] && t.move[1] === mv[1] && (t.move[2] || "") === (mv[2] || "");
    const first = b.top.findIndex(same);
    const best = col === "w" ? sB : -sB;
    if (best >= 90 && loss > 3) return "miss";
    if (first === 0) return b.top.length > 1 && Math.abs(b.top[0].score - b.top[1].score) >= 1.2 ? "great" : "best";
    if (loss <= 0.08) return "best";
    if (loss <= 0.2) return "excellent";
    if (loss <= 0.45) return "good";
    if (loss <= 0.9) return "inaccuracy";
    if (loss <= 2.0) return "mistake";
    return "blunder";
  }
  const wantsAnalysis = () => !G.watch && (on("vbEval") || on("vbLabels") || on("vbArrow") || on("vbLines") || hintOn);
  async function analyse(ply) {
    if (G.an[ply] || G.anPend[ply]) return G.an[ply];
    const g = G, moves = G.moves.slice(0, ply);
    g.anPend[ply] = true;
    try {
      const r = await api("/api/variants/analyse", { id: g.spec.id, moves, seconds: +S.vbSeconds || 0.6, depth: 5, lines: on("vbLines") ? 3 : 2 }, "POST", 30000);
      if (G === g && g.moves.slice(0, ply).join("|") === moves.join("|")) g.an[ply] = r;
    } catch (e) { /* the page keeps working without analysis */ } finally { delete g.anPend[ply]; }
    if (!g.an[ply]) { g.anFail = g.anFail || {}; g.anFail[ply] = (g.anFail[ply] || 0) + 1; }
    return g.an[ply];
  }
  // the position on the board first and the one before it (its badge needs both), then the newest ones, then all the others: one at a time, never
  // while the bot is thinking, and a position that can't be looked at is asked for twice at most
  async function pump() {
    if (anaBusy || !G || !wantsAnalysis()) return;
    anaBusy = true;
    try {
      while (G && wantsAnalysis() && !G.busy) {
        const g = G;
        const order = [g.ply, g.ply - 1, g.moves.length, ...Array.from({ length: g.moves.length + 1 }, (_, i) => g.moves.length - i)];
        const k = order.find(p => p >= 0 && p <= g.moves.length && !g.an[p] && !g.anPend[p] && ((g.anFail || {})[p] || 0) < 2);
        if (k == null) break;
        await analyse(k);
        if (G !== g) break;
        paintAnalysis();
      }
    } finally { anaBusy = false; }
  }
  const fmtScore = (s, mate) => (mate != null ? (mate > 0 ? "M" + mate : "-M" + (-mate)) : (s >= 90 ? "M" : s <= -90 ? "-M" : (s > 0 ? "+" : "") + s.toFixed(1)));
  function paintAnalysis() {
    if (!G) return;
    const a = G.watch ? null : G.an[G.ply], v = view();
    const bar = G.evalEl;
    if (bar) {
      bar.parentElement.hidden = !on("vbEval") || !!G.watch;
      const sc = v && v.result ? (v.result.winner == null ? 0 : v.result.winner === 0 ? 20 : -20) : (a ? a.score : 0);
      const pct = a || (v && v.result) ? 100 / (1 + Math.exp(-sc * 0.55)) : 50;
      bar.querySelector(".evalfill").style.height = pct.toFixed(1) + "%";
      bar.classList.toggle("flip", G.flip);
      const txt = bar.querySelector(".vevtxt");
      if (txt) { txt.textContent = a || (v && v.result) ? (v.result ? "" : fmtScore(a.score, a.mate)) : "…"; txt.hidden = !on("vbEvalNum"); txt.className = "vevtxt " + (sc >= 0 ? "w" : "b"); }
    }
    const box = G.linesEl;
    if (box) {
      if (!on("vbLines") || G.watch) box.hidden = true;
      else {
        box.hidden = false;
        box.innerHTML = a && a.top && a.top.length ? `<b>Engine</b> <span>depth ${a.depth}</span>` + a.top.map((t, i) => `<div class="vline${i ? "" : " best"}"><b>${esc(t.name)}</b><span>${fmtScore(t.score, null)}</span></div>`).join("")
          : `<b>Engine</b> <span>${v && v.result ? "game over" : "thinking…"}</span>`;
      }
    }
    paintBadge(); paintArrow(); paintMoves();
  }

  // ------------------------------------------------------------ players, material, clocks
  function material() {
    const start = G.st[0], now = view(), cnt = v => { const m = { w: {}, b: {} }; for (const row of v.rows) for (const p of row) if (p && p !== "#") m[p[0]][p[1]] = (m[p[0]][p[1]] || 0) + 1; return m; };
    const a = cnt(start), b = cnt(now), got = { w: [], b: [] };           // got.w: black pieces White has taken
    for (const col of ["w", "b"]) for (const L of Object.keys(a[col])) {
      const lost = Math.max(0, a[col][L] - (b[col][L] || 0));
      for (let i = 0; i < lost; i++) got[col === "w" ? "b" : "w"].push([col, L]);
    }
    const val = col => Object.entries(b[col]).reduce((s, [L, n]) => s + (VAL[L] != null ? VAL[L] : 3) * n, 0);
    const val0 = col => Object.entries(a[col]).reduce((s, [L, n]) => s + (VAL[L] != null ? VAL[L] : 3) * n, 0);
    const diff = val("w") - val("b") - (val0("w") - val0("b"));          // the armies are not always equal at the start: count only what changed
    for (const k of ["w", "b"]) got[k].sort((p, q) => (VAL[q[1]] || 3) - (VAL[p[1]] || 3));
    return { got, diff };
  }
  const clockText = ms => { const s = Math.max(0, ms) / 1000; if (s >= 3600) return Math.floor(s / 3600) + ":" + String(Math.floor(s % 3600 / 60)).padStart(2, "0") + ":" + String(Math.floor(s % 60)).padStart(2, "0"); return Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0") + (s < 10 ? "." + Math.floor(s * 10 % 10) : ""); };
  function paintPlayers() {
    const v = view(), mat = on("vbCaptured") ? material() : null;
    const top = G.flip ? "w" : "b", bot = top === "w" ? "b" : "w";
    for (const [el, col] of [[G.pTop, top], [G.pBot, bot]]) {
      const me = !G.watch && col === G.side;
      const nm = G.watch ? "Tabula " + colName(col) : me ? "You" : "Tabula";
      const sub = G.watch ? "" : me ? "" : G.level[0].toUpperCase() + G.level.slice(1) + (G.busy && v.turn === col ? " · thinking…" : "");
      el.querySelector(".pname").textContent = nm;
      el.querySelector(".psub").textContent = G.watch ? (v.turn === col && !v.result ? "to move" : "") : (v.turn === col && !v.result && !G.busy ? "to move" : sub);
      el.querySelector(".avatar").innerHTML = T.pieceSvg(col, "k");
      el.classList.toggle("turn", !v.result && !G.flagged && v.turn === col && live());
      const c = el.querySelector(".captured");
      if (mat) {
        const adv = col === "w" ? mat.diff : -mat.diff;
        c.innerHTML = mat.got[col].map(([cc, L], i) => `<span class="vcap${i && mat.got[col][i - 1][1] !== L ? " gap" : ""}">${TV.glyph(cc, L, false)}</span>`).join("") + (adv > 0 ? `<span class="adv">+${adv}</span>` : "");
      } else c.innerHTML = "";
      const ck = el.querySelector(".clock");
      ck.hidden = !G.clock;
      if (G.clock) { ck.textContent = clockText(G.clock[col]); ck.classList.toggle("run", !v.result && !G.flagged && v.turn === col && G.moves.length > 0 && live()); ck.classList.toggle("low", G.clock[col] < 15000); }
    }
  }
  function paintClocks() {
    if (!G || !G.clock) return;
    const v = G.st[G.moves.length];
    if (v && !v.result && !G.flagged && !G.watch && G.moves.length > 0) {
      const now = performance.now(), dt = now - G.clock.t; G.clock.t = now;
      G.clock[v.turn] -= dt;
      if (G.clock[v.turn] <= 0) { G.clock[v.turn] = 0; G.flagged = v.turn; T.sound("end"); paintAll(); return; }
    } else G.clock.t = performance.now();
    for (const [el, col] of [[G.pTop, G.flip ? "w" : "b"], [G.pBot, G.flip ? "b" : "w"]]) {
      const ck = el.querySelector(".clock"); ck.textContent = clockText(G.clock[col]); ck.classList.toggle("low", G.clock[col] < 15000);
    }
  }

  // ------------------------------------------------------------ move list, status
  function paintMoves() {
    const el = G.movesEl; if (!el) return;
    if (!on("vbList")) { el.parentElement.hidden = true; return; }
    el.parentElement.hidden = false;
    let out = "";
    for (let i = 0; i < G.names.length; i += 2) {
      out += `<span class="n">${i / 2 + 1}.</span>`;
      for (const k of [i, i + 1]) {
        if (k >= G.names.length) { out += "<span></span>"; continue; }
        const lab = on("vbLabels") && !G.watch ? labelAt(k + 1) : null, cl = lab && T.CLS[lab];
        out += `<span class="m${G.ply === k + 1 ? " cur" : ""}${lab === "obvious" ? " obv" : ""}" data-ply="${k + 1}">${esc(G.names[k])}${cl ? `<i class="ann" style="background:${cl.color}" title="${esc(cl.label)}">${cl.glyph}</i>` : ""}</span>`;
      }
    }
    const was = el.scrollTop, atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 30;
    el.innerHTML = out || `<div class="empty">No moves yet</div>`;
    const cur = el.querySelector(".cur");
    if (cur && !atEnd) cur.scrollIntoView({ block: "nearest" }); else if (atEnd || live()) el.scrollTop = el.scrollHeight; else el.scrollTop = was;
  }
  function statusText() {
    const v = view();
    if (G.watch) return `Self-play · move ${Math.ceil(G.ply / 2)}` + (G.ply === G.moves.length && v.result ? ` · ${TV.resultText(v.result)}` : "");
    if (G.flagged) return `${colName(G.flagged === "w" ? "b" : "w")} wins on time`;
    if (v.result) return TV.resultText(v.result);
    if (!live()) return `Looking at move ${Math.ceil(G.ply / 2)} of ${Math.ceil(G.moves.length / 2)}`;
    if (G.busy) return "The bot is thinking…";
    return `${colName(v.turn)} to move` + (v.turn === G.side ? " (you)" : "") + (v.check ? " · check" : "") + (G.spec.win && G.spec.win.checks ? ` · checks given: White ${v.checks[0]}, Black ${v.checks[1]}` : "");
  }
  function paintStatus() {
    G.stat.textContent = statusText();
    G.review.hidden = live() || !!G.watch;
    const v = view();
    G.root.classList.toggle("vb-over", !!(v.result || G.flagged));
  }
  function paintAll() { const gd = G.root.querySelector(".vgguide"); if (gd) gd.hidden = !on("vbGuide"); paintSquares(); paintBadge(); paintArrow(); paintPlayers(); paintStatus(); paintAnalysis(); updateTools(); }
  function updateTools() {
    const q = id => G.root.querySelector(id);
    const busyOrOver = G.busy;
    const set = (id, dis) => { const b = q(id); if (b) b.disabled = !!dis; };
    set("#vbUndo", busyOrOver || !G.moves.length); set("#vbPrev", G.ply <= 0); set("#vbNext", live()); set("#vbFirst", G.ply <= 0); set("#vbLast", live());
    set("#vbHint", !!G.watch || !wantsHintAvail());
    const h = q("#vbHint"); if (h) h.classList.toggle("on", hintOn);
  }
  const wantsHintAvail = () => !!G && !G.watch;

  // ------------------------------------------------------------ the layout
  function build() {
    const s = G.spec, { w, h } = s;
    const tools = G.watch
      ? `<button class="tool" id="vbPause" title="Pause or resume"><svg viewBox="0 0 24 24"><path d="M8 5v14M16 5v14"/></svg><span>${G.watch.timer ? "Pause" : "Resume"}</span></button>
         <button class="tool" id="vbStep" title="One move forward"><svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg><span>Step</span></button>
         <button class="tool" id="vbFlip" title="Flip the board (F)"><svg viewBox="0 0 24 24"><path d="M7 4v14M3 14l4 4 4-4M17 20V6M13 10l4-4 4 4"/></svg><span>Flip</span></button>
         <button class="tool on" id="vbYou" title="Play this variant yourself"><svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg><span>Play it</span></button>`
      : `<button class="tool" id="vbFirst" title="First position (Home)"><svg viewBox="0 0 24 24"><path d="M6 5v14M18 5l-8 7 8 7"/></svg></button>
         <button class="tool" id="vbPrev" title="Back (←)"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button>
         <button class="tool" id="vbNext" title="Forward (→)"><svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg></button>
         <button class="tool" id="vbLast" title="Latest position (End)"><svg viewBox="0 0 24 24"><path d="M18 5v14M6 5l8 7-8 7"/></svg></button>
         <button class="tool" id="vbFlip" title="Flip the board (F)"><svg viewBox="0 0 24 24"><path d="M7 4v14M3 14l4 4 4-4M17 20V6M13 10l4-4 4 4"/></svg><span>Flip</span></button>
         <button class="tool" id="vbHint" title="Show the engine's best move (H)"><svg viewBox="0 0 24 24"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z"/></svg><span>Hint</span></button>
         <button class="tool" id="vbUndo" title="Take back (Backspace)"><svg viewBox="0 0 24 24"><path d="M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3"/></svg><span>Take back</span></button>
         <button class="tool" id="vbNew" title="New game"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg><span>New</span></button>`;
    const card = id => `<div class="player" id="${id}"><div class="avatar"></div><div class="pinfo"><div class="pname"></div><div class="psub"></div></div><div class="captured"></div><div class="clock" hidden></div></div>`;
    const st = s.stats || {};
    sheet.body.innerHTML = `<div class="vgame" style="--cols:${w};--rows:${h}">
      <div class="vgtop"><button class="btn small ghost" id="vbBack">← All variants</button><span class="vstat" id="vbStat"></span></div>
      <div class="vgmain">
        <div class="vgcol">
          ${card("vbTop")}
          <div class="vgrow"><div class="vevwrap"><div class="evalbar" id="vbEval" title="Who is ahead, by the engine"><div class="evalfill"></div><span class="vevtxt"></span></div></div>
            <div class="vgwrap"><div class="vxf" hidden></div><div class="vxr" hidden></div>
              <div class="board vbx" id="vbBoard" style="--cols:${w};--rows:${h}"><div class="squares" id="vbSquares"></div><div class="pieces" id="vbPieces"></div>
                <svg class="arrows" id="vbArrows" viewBox="0 0 ${w * 100} ${h * 100}" preserveAspectRatio="none" aria-hidden="true"></svg><div class="badges" id="vbBadge"></div><div class="vbpromo" id="vbPromo" hidden></div></div></div></div>
          ${card("vbBot")}
          <div class="toolbar vbtools">${tools}</div>
          <div class="vreview" id="vbReview" hidden><span>You are looking at an earlier position.</span><button class="btn small" id="vbLive">Back to the game</button><button class="btn small" id="vbFrom">Play from here</button></div>
        </div>
        <div class="vgside">
          <p class="vdesc">${esc(s.desc)}</p>
          ${G.watch ? "" : `<div class="vopts"><label>You play<select id="vbSide"><option value="w"${G.side === "w" ? " selected" : ""}>White</option><option value="b"${G.side === "b" ? " selected" : ""}>Black</option></select></label>
            <label>Bot<select id="vbLevel">${[["easy", "Easy"], ["medium", "Medium"], ["strong", "Strong"], ["max", "Maximum"]].map(([k, l]) => `<option value="${k}"${G.level === k ? " selected" : ""}>${l}</option>`).join("")}</select></label>
            <label>Clock<select id="vbClockSel">${[["0", "None"], ["1", "1 min"], ["3", "3 min"], ["5", "5 min"], ["10", "10 min"], ["15", "15 min"]].map(([k, l]) => `<option value="${k}"${String(S.vbClock || 0) === k ? " selected" : ""}>${l}</option>`).join("")}</select></label></div>`}
          <div class="vlines" id="vbLines" hidden></div>
          <div class="vml"><h4>Moves</h4><div class="moves vbmoves" id="vbMoves"></div></div>
          <p class="vbal">Balanced by self-play. In the final <b>${st.games || "?"}</b> games White scored ${TV.pct(st.white_pct)}, ${TV.pct(st.draw_pct)} were drawn and they lasted ${st.avg_plies ? Math.round(st.avg_plies / 2) : "?"} moves on average.</p>
          <div class="vgguide"${on("vbGuide") ? "" : " hidden"}><h4>The pieces</h4>${TV.guideHtml(s)}</div>
        </div></div></div>`;
    const q = sel => sheet.body.querySelector(sel);
    Object.assign(G, { root: q(".vgame"), stat: q("#vbStat"), squares: q("#vbSquares"), layer: q("#vbPieces"), board: q("#vbBoard"), arrows: q("#vbArrows"), badge: q("#vbBadge"),
      evalEl: q("#vbEval"), linesEl: q("#vbLines"), movesEl: q("#vbMoves"), pTop: q("#vbTop"), pBot: q("#vbBot"), review: q("#vbReview"), xf: q(".vxf"), xr: q(".vxr"), promo: q("#vbPromo") });
    G.pieces = new Map();
    sheet.title.textContent = s.name + (G.watch ? " · self-play" : "");
  }

  // ------------------------------------------------------------ showing a position
  function show(ply, animate) {
    const prev = G.ply; G.ply = ply; G.sel = null; closePromo();
    const v = view();
    let mv = null, rev = false;
    if (animate && ply === prev + 1 && v.last) mv = [v.last[0], v.last[1]];
    else if (animate && ply === prev - 1 && G.st[prev].last) { mv = [G.st[prev].last[1], G.st[prev].last[0]]; rev = true; }
    syncPieces(v, mv, rev);
    paintAll();
    pump();
  }
  function soundFor(v, took, promoted) {
    if (!on("vbSound")) return;
    T.sound(v.result || G.flagged ? "end" : v.check ? "check" : took ? "capture" : promoted ? "promote" : "move");
  }

  // ------------------------------------------------------------ playing
  const state = moves => api("/api/variants/state", { id: G.spec.id, moves });
  async function commit(m, name, byBot) {
    const g = G, before = g.st[g.moves.length], took = !!codeAt(before, m[1]), followed = live();
    g.moves.push(m); g.names.push(name);
    const v = await state(g.moves);
    if (G !== g) return;
    g.st.push(v);
    if (g.clock) { g.clock[before.turn] += (+S.vbInc || 0) * 1000; }
    if (followed) show(g.moves.length, true); else { paintAll(); pump(); }           // someone looking at an earlier move stays there
    soundFor(v, took, !!m[2]);
    if (!v.result && byBot === false) botTurn();
  }
  async function play(spec, opts = {}) {
    stop();
    const side = opts.side || S.vbSide || "w", level = opts.level || S.vbLevel || "strong";
    G = { spec, moves: [], names: [], st: [], ply: 0, sel: null, side, level, busy: false, watch: null, flip: side === "b", an: {}, anPend: {}, flagged: null, clock: null, drag: null };
    G.st.push(await state([]));
    const mins = +S.vbClock || 0;
    if (mins > 0) { const ms = mins * 60000; G.clock = { w: ms, b: ms, t: performance.now() }; }
    build(); syncPieces(view(), null); paintAll();
    sheet.open();
    startTick();
    if (on("vbSound")) T.sound("start");
    if (side === "b") botTurn();
    pump();
  }
  async function botTurn() {
    const g = G; if (!g || g.watch || view().result || g.flagged || !live()) return;
    if (view().turn === g.side) return;
    g.busy = true; paintAll();
    const t0 = performance.now(), n = g.moves.length;
    try {
      const r = await api("/api/variants/bot", { id: g.spec.id, moves: g.moves, level: g.level }, "POST", 60000);
      const wait = (+S.vbBotDelay || 0) - (performance.now() - t0);
      if (wait > 0) await new Promise(res => setTimeout(res, wait));
      if (G !== g || g.moves.length !== n) return;
      g.busy = false;
      if (r.move) await commit(r.move, r.name || "?", true);
    } catch (e) { if (G === g) T.toast("The bot could not move: " + e.message, 2600); }
    if (G === g) { g.busy = false; paintAll(); pump(); }
  }
  const canMove = () => G && !G.watch && live() && !G.busy && !G.flagged && !view().result && view().turn === G.side;
  function tryMove(from, to) {
    const v = view(), here = v.legal.filter(m => m[0] === from && m[1] === to);
    if (!here.length) return false;
    if (here.length > 1 || here[0][2]) {
      const opts = here.map(m => m[2]);
      const auto = S.promo === "queen" && opts.includes("Q") ? "Q" : null;
      if (auto) { userMove([from, to, auto]); return true; }
      promoPicker(from, to, opts); return true;
    }
    userMove([from, to, ""]); return true;
  }
  async function userMove(m) {
    const v = view(), i = v.legal.findIndex(x => x[0] === m[0] && x[1] === m[1] && (x[2] || "") === (m[2] || ""));
    G.sel = null; closePromo();
    await commit(m, i >= 0 ? v.names[i] : "?", false);
  }
  function promoPicker(from, to, options) {
    const el = G.promo, { w } = G.spec, [c, r] = cr(to);
    el.hidden = false; el.style.setProperty("--pc", c); el.style.setProperty("--pr", r);
    el.innerHTML = options.map(L => `<button data-p="${L}" title="${esc((TV.pieces()[L] || {}).name || L)}">${TV.glyph(G.side, L, on("vbBadges"))}</button>`).join("");
    el.style.left = (c / w * 100) + "%"; el.style.top = r === 0 ? "0" : "auto"; el.style.bottom = r === 0 ? "auto" : "0";
    el.style.width = (100 / w) + "%";
    el.onclick = e => { const b = e.target.closest("[data-p]"); if (b) userMove([from, to, b.dataset.p]); };
    G.board.classList.add("vb-promoting");
  }
  function closePromo() { if (G && G.promo) { G.promo.hidden = true; G.promo.innerHTML = ""; G.board && G.board.classList.remove("vb-promoting"); } }
  async function takeBack(n) {
    if (G.busy || !n || G.moves.length < n) return;
    G.moves.splice(-n); G.names.splice(-n); G.st.splice(-n);
    for (const k of Object.keys(G.an)) if (+k > G.moves.length) delete G.an[k];
    G.flagged = null; hintOn = false;
    show(G.moves.length, false);
    if (view().turn !== G.side && !view().result) botTurn();
  }

  // ------------------------------------------------------------ watching it play itself
  async function watch(spec) {
    stop();
    G = { spec, moves: [], names: [], st: [], ply: 0, sel: null, side: "w", level: "strong", busy: false, watch: { timer: 0 }, flip: false, an: {}, anPend: {}, flagged: null, clock: null };
    sheet.open(); sheet.title.textContent = spec.name + " · self-play";
    sheet.body.innerHTML = `<p class="tip">Tabula is playing this variant against itself…</p>`;
    let r;
    try { r = await api("/api/variants/demo", { id: spec.id, seed: Math.floor(Math.random() * 1e6) + 1 }); } catch (e) { sheet.body.innerHTML = `<p class="tip">That did not work: ${esc(e.message)}</p>`; return; }
    const fr = r.frames;
    G.st = fr.map((f, i) => ({ rows: f.rows, last: f.last, check: f.check, turn: f.turn, legal: [], names: [], checks: [0, 0], result: i === fr.length - 1 ? r.result : null }));
    G.names = fr.slice(1).map(f => f.san); G.moves = G.names.map(() => [0, 0, ""]);
    build(); syncPieces(view(), null); paintAll();
    runWatch();
  }
  function runWatch() {
    clearInterval(G.watch.timer);
    G.watch.timer = setInterval(() => {
      if (!G || !G.watch) return;
      if (G.ply >= G.moves.length) { clearInterval(G.watch.timer); G.watch.timer = 0; const b = G.root.querySelector("#vbPause span"); if (b) b.textContent = "Resume"; return; }
      show(G.ply + 1, true); soundFor(view(), false, false);
    }, Math.max(450, (+S.anim || 200) + 500));
    const b = G.root.querySelector("#vbPause span"); if (b) b.textContent = "Pause";
  }
  function stopWatch() { if (G && G.watch && G.watch.timer) { clearInterval(G.watch.timer); G.watch.timer = 0; } }
  function startTick() { clearInterval(tick); tick = setInterval(() => { if (G && G.clock) paintClocks(); }, 200); }
  function stop() { clearInterval(tick); tick = 0; stopWatch(); G = null; hintOn = false; document.removeEventListener("pointermove", dragMove); document.removeEventListener("pointerup", dragEnd); }

  // ------------------------------------------------------------ pointer: click and drag
  function squareFromEvent(e) {
    const rc = G.board.getBoundingClientRect(), { w, h } = G.spec;
    const c = Math.floor((e.clientX - rc.left) / rc.width * w), r = Math.floor((e.clientY - rc.top) / rc.height * h);
    return c < 0 || r < 0 || c >= w || r >= h ? null : sqAt(c, r);
  }
  function onDown(e) {
    if (!G || e.button > 0 || G.promo && !G.promo.hidden && e.target.closest(".vbpromo")) return;
    if (!G.promo.hidden) closePromo();
    const sq = squareFromEvent(e); if (sq == null) return;
    if (!canMove()) return;
    const v = view(), mine = v.legal.some(m => m[0] === sq);
    const method = S.moveMethod || "both";
    if (G.sel != null && G.sel !== sq && method !== "drag" && v.legal.some(m => m[0] === G.sel && m[1] === sq)) { tryMove(G.sel, sq); return; }
    if (!mine) { if (G.sel != null) { G.sel = null; paintSquares(); } else if (v.legal.length && codeAt(v, sq) && on("vbSound") && codeAt(v, sq)[0] !== v.turn) { /* clicking the other side's piece does nothing */ } return; }
    const was = G.sel === sq;
    G.sel = sq; paintSquares();
    const pe = G.pieces.get(sq);
    if (pe && method !== "click" && on("vbDrag")) {
      G.drag = { sq, el: pe.el, x0: e.clientX, y0: e.clientY, moved: false, was, id: e.pointerId };
      document.addEventListener("pointermove", dragMove); document.addEventListener("pointerup", dragEnd);
      e.preventDefault();
    }
  }
  function dragMove(e) {
    const d = G && G.drag; if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 5) return;
    if (!d.moved) { d.moved = true; d.el.classList.add("drag"); }
    const rc = G.board.getBoundingClientRect(), { w, h } = G.spec;
    const x = (e.clientX - rc.left) / rc.width * w - 0.5, y = (e.clientY - rc.top) / rc.height * h - 0.5;
    d.el.style.transform = `translate(${x * 100}%, ${y * 100}%) scale(${S.dragGrow !== false ? 1.14 : 1})`;
    const sq = squareFromEvent(e);
    if (sq !== d.over) { d.over = sq; G.squares.querySelectorAll(".hover").forEach(n => n.classList.remove("hover")); const n = sq != null && G.squares.querySelector(`[data-sq="${sq}"]`); if (n) n.classList.add("hover"); }
  }
  function dragEnd(e) {
    document.removeEventListener("pointermove", dragMove); document.removeEventListener("pointerup", dragEnd);
    const d = G && G.drag; if (!d) return; G.drag = null;
    d.el.classList.remove("drag");
    G.squares.querySelectorAll(".hover").forEach(n => n.classList.remove("hover"));
    if (!d.moved) { if (d.was) { G.sel = null; paintSquares(); } return; }
    const sq = squareFromEvent(e);
    if (sq != null && sq !== d.sq) {
      const pe = G.pieces.get(d.sq);
      // the piece lands where it was dropped, then the move is made
      if (v0().legal.some(m => m[0] === d.sq && m[1] === sq)) {
        if (pe) { pe.el.style.transition = "none"; placeEl(pe.el, sq); void pe.el.offsetWidth; pe.el.style.transition = ""; }
        const ok = tryMove(d.sq, sq);
        if (ok) { if (pe && G.promo && !G.promo.hidden) placeEl(pe.el, d.sq); return; }
      } else if (on("vbSound")) T.sound("illegal");
    }
    const pe = G.pieces.get(d.sq); if (pe) placeEl(pe.el, d.sq);          // back to where it was
    paintSquares();
  }
  const v0 = () => view();

  // ------------------------------------------------------------ events
  sheet.body.addEventListener("pointerdown", e => { if (G && e.target.closest("#vbBoard")) onDown(e); });
  sheet.body.addEventListener("click", async e => {
    if (!G) return;
    const t = e.target, id = (t.closest("button[id]") || {}).id;
    const ply = t.closest("[data-ply]");
    if (ply) { stopWatch(); show(+ply.dataset.ply, true); return; }
    if (id === "vbBack") { TV.back(); return; }
    if (id === "vbFlip") { G.flip = !G.flip; syncPieces(view(), null); paintAll(); return; }
    if (id === "vbPrev") { show(Math.max(0, G.ply - 1), true); return; }
    if (id === "vbNext") { show(Math.min(G.moves.length, G.ply + 1), true); return; }
    if (id === "vbFirst") { show(0, false); return; }
    if (id === "vbLast" || id === "vbLive") { show(G.moves.length, false); return; }
    if (id === "vbHint") { hintOn = !hintOn; if (hintOn) pump(); paintArrow(); updateTools(); return; }
    if (id === "vbNew") { play(G.spec, { side: G.side, level: G.level }); return; }
    if (id === "vbUndo") { const n = view().turn === G.side && G.moves.length >= 2 ? 2 : 1; if (live()) takeBack(n); return; }
    if (id === "vbFrom") { takeBack(G.moves.length - G.ply); return; }
    if (id === "vbPause") { if (G.watch.timer) { stopWatch(); t.closest("button").querySelector("span").textContent = "Resume"; } else runWatch(); return; }
    if (id === "vbStep") { stopWatch(); if (G.ply < G.moves.length) show(G.ply + 1, true); return; }
    if (id === "vbYou") { const spec = G.spec; stop(); play(spec); return; }
  });
  sheet.body.addEventListener("change", e => {
    if (!G) return;
    if (e.target.id === "vbSide") { setS("vbSide", e.target.value); play(G.spec, { side: e.target.value, level: G.level }); }
    if (e.target.id === "vbLevel") { G.level = e.target.value; setS("vbLevel", G.level); }
    if (e.target.id === "vbClockSel") { setS("vbClock", +e.target.value); play(G.spec, { side: G.side, level: G.level }); }
  });
  document.addEventListener("keydown", e => {
    if (!G || sheet.wrap.hidden || !on("vbKeys") || e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|SELECT|TEXTAREA)$/.test((e.target || {}).tagName || "")) return;
    const k = e.key;
    if (k === "ArrowLeft") show(Math.max(0, G.ply - 1), true);
    else if (k === "ArrowRight") show(Math.min(G.moves.length, G.ply + 1), true);
    else if (k === "Home") show(0, false);
    else if (k === "End") show(G.moves.length, false);
    else if (k === "f" || k === "F") { G.flip = !G.flip; syncPieces(view(), null); paintAll(); }
    else if ((k === "h" || k === "H") && !G.watch) { hintOn = !hintOn; if (hintOn) pump(); paintArrow(); updateTools(); }
    else if (k === "Backspace" && !G.watch && live()) { takeBack(view().turn === G.side && G.moves.length >= 2 ? 2 : 1); }
    else if (k === "Escape" && G.sel != null) { G.sel = null; paintSquares(); }
    else return;
    e.preventDefault();
  });
  // a change in Settings repaints at once
  T.on && T.on("settings", () => { if (G && G.root && !sheet.wrap.hidden) { syncPieces(view(), null); paintAll(); if (!G.watch) pump(); } });

  // a game continued from a list of moves (used by tests, and handy for carrying on a game from elsewhere)
  async function load(spec, moves, opts = {}) {
    await play(spec, { ...opts, side: opts.side || "w" });
    const g = G;
    for (const m of moves) { g.moves.push(m); g.names.push("?"); g.st.push(await state(g.moves)); if (G !== g) return; }
    g.names = g.st.slice(1).map((v, i) => { const prev = g.st[i]; const j = prev.legal.findIndex(x => x[0] === g.moves[i][0] && x[1] === g.moves[i][1] && (x[2] || "") === (g.moves[i][2] || "")); return j >= 0 ? prev.names[j] : "?"; });
    syncPieces(view(), null); show(g.moves.length, false);
  }
  window.TabulaVB = { play, watch, stop, load, state: () => G };
})();
