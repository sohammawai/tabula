/* Animated move feedback (Settings, Analysis & review: Move feedback).
   The badge itself is drawn by app.js (renderBadges): each label arrives its own way, the ring fills as the search
   grows sure, and a change of mind flips up or down and shows the way it came (? → ✓ → !!). This file adds what
   happens around it, once a label has settled (app.js emits "feedback"):
     - on the board: a crystal trail along a Brilliant move, a ring for a Great one, a red flash for a Blunder, a ghost
       of the move that was missed, and arrows for the reply that punishes a bad move and the move that was better;
     - at the evaluation bar: a small bump and how much the move changed;
     - a short sound for each label (a rising one when the engine came round to a move);
     - a run of strong moves glows in the move list, and a Brilliant after one gets the bigger banner;
     - a Best or Excellent move is the everyday case: its badge and a soft square, nothing that jumps or floats;
     - clicking a label in the move list plays its moment again.
   "Classic" switches all of it off and the labels behave as they did before. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const S = T.S, $ = T.$;
  const rich = () => S.fbStyle !== "classic";
  const RANK = T.labelRank || {};
  const BAD = ["inaccuracy", "mistake", "blunder", "miss"];

  let glowReady = false;          // (the glow is set up further down)
  function applyMode() {
    document.body.classList.toggle("fb-rich", rich());
    document.body.classList.toggle("fb-shimmer", rich() && S.fbShimmer !== false && !(T.deepPart && T.deepPart("deepFx")));
    if (glowReady) paintGlow();
  }
  applyMode();
  T.on("settings", applyMode);

  // ------------------------------------------------------------ the layer over the board
  const board = $("#board");
  const layer = document.createElement("div");
  layer.className = "fbfx"; layer.setAttribute("aria-hidden", "true");
  (($("#ripples") && $("#ripples").nextSibling) ? board.insertBefore(layer, $("#ripples").nextSibling) : board.appendChild(layer));
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 800 800"); svg.setAttribute("preserveAspectRatio", "none"); svg.classList.add("fb-svg");
  svg.innerHTML = `<defs>
      <linearGradient id="fbTrail" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#7DF9FF" stop-opacity="0"/><stop offset=".45" stop-color="#9FFFF0"/><stop offset=".75" stop-color="#FFFFFF"/><stop offset="1" stop-color="#C7A6FF"/></linearGradient>
      <filter id="fbGlow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="7" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
    </defs>`;
  layer.appendChild(svg);

  const center = sq => { const [c, r] = T.colRow(sq); return [c * 100 + 50, r * 100 + 50]; };
  function add(el, ms) { svg.appendChild(el); setTimeout(() => el.remove(), ms); return el; }
  // SVG animations count from when the page loaded: "begin" has to be given from now
  const at = sec => (svg.getCurrentTime() + sec).toFixed(3) + "s";
  function mk(tag, attrs) { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; }
  function clear() { if (beams.length) { beams = []; shine(); } [...svg.querySelectorAll(".fb-e")].forEach(e => e.remove()); [...layer.querySelectorAll(".fb-sq")].forEach(e => e.remove()); }

  // as energy beams (Settings, Highlights and arrows): the same arrows, drawn by beams.js, each for its time
  let glowing = null, beams = [];
  const BEAM = { punish: "#F04646", better: "#3CC86E", gold: "#FFC440", ghost: "rgba(80,225,150,.6)" }, SET = { punish: "threat", better: "best" };
  const shine = () => { if (glowing || beams.length) Beams.sync(glowing || (glowing = Beams.layer(board, layer.nextSibling)), beams, { anim: true, still: T.beams.still() }); };
  function arrow(from, to, cls, ms, dash) {
    const [x1, y1] = center(from), [x2, y2] = center(to);
    if (T.beams.on()) { const b = { key: from + to + cls + Math.random(), a: [x1, y1], z: [x2, y2], color: (T.S.arrowCol && T.S.arrowCol[SET[cls]]) || BEAM[cls], w: 15 * (+T.S.arrowW || 1) }; beams.push(b); shine(); setTimeout(() => { if (!beams.includes(b)) return; beams = beams.filter(x => x !== b); shine(); }, ms - 200); return null; }
    const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L, W = 15, h = W * 1.55;
    const bx = x2 - ux * 30, by = y2 - uy * 30;
    const g = mk("g", { class: "fb-e fb-arrow " + cls });
    g.appendChild(mk("path", { d: `M${x1 + ux * 22} ${y1 + uy * 22}L${bx} ${by}`, "stroke-width": W, "stroke-linecap": "round", fill: "none", ...(dash ? { "stroke-dasharray": "2 26" } : {}) }));
    g.appendChild(mk("polygon", { points: `${bx - uy * h},${by + ux * h} ${x2 - ux * 8},${y2 - uy * 8} ${bx + uy * h},${by - ux * h}` }));
    g.style.setProperty("--life", ms + "ms");
    return add(g, ms);
  }
  function trail(from, to) {                               // a line of crystal light running along the move
    const [x1, y1] = center(from), [x2, y2] = center(to), L = Math.hypot(x2 - x1, y2 - y1);
    const g = mk("g", { class: "fb-e fb-trail" });
    const glow = mk("line", { x1, y1, x2, y2, stroke: "url(#fbTrail)", "stroke-width": 22, "stroke-linecap": "round", filter: "url(#fbGlow)", class: "glow" });
    const core = mk("line", { x1, y1, x2, y2, stroke: "#FFFFFF", "stroke-width": 5, "stroke-linecap": "round", class: "core" });
    [glow, core].forEach(l => { l.style.strokeDasharray = `${L} ${L}`; l.style.strokeDashoffset = L; });
    g.append(glow, core);
    // the gradient runs along the move's own direction
    const grad = svg.querySelector("#fbTrail"); grad.setAttribute("gradientUnits", "userSpaceOnUse");
    grad.setAttribute("x1", x1); grad.setAttribute("y1", y1); grad.setAttribute("x2", x2); grad.setAttribute("y2", y2);
    for (let i = 0; i < 7; i++) {                          // a few sparks thrown off at the end
      const a = (i / 7) * Math.PI * 2 + Math.random() * 0.6, d = 38 + Math.random() * 34;
      const sp = mk("circle", { cx: x2, cy: y2, r: 4 + Math.random() * 3, class: "spark", opacity: 0 });
      const begin = at(0.38 + i * 0.018);
      sp.appendChild(mk("animate", { attributeName: "cx", from: x2, to: x2 + Math.cos(a) * d, dur: "0.8s", begin, fill: "freeze" }));
      sp.appendChild(mk("animate", { attributeName: "cy", from: y2, to: y2 + Math.sin(a) * d, dur: "0.8s", begin, fill: "freeze" }));
      sp.appendChild(mk("animate", { attributeName: "opacity", values: "1;0", dur: "0.8s", begin, fill: "freeze" }));
      g.appendChild(sp);
    }
    return add(g, 2200);
  }
  function ring(sq, cls) {
    const [x, y] = center(sq);
    return add(mk("circle", { cx: x, cy: y, r: 30, class: "fb-e fb-ring " + cls }), 1400);
  }
  function flash(sq, cls) {
    const [c, r] = T.colRow(sq);
    const d = document.createElement("div");
    d.className = "fb-sq " + cls; d.style.left = c * 12.5 + "%"; d.style.top = r * 12.5 + "%";
    layer.appendChild(d); setTimeout(() => d.remove(), 1300);
  }

  // ------------------------------------------------------------ the bigger moments
  // Every effect has its own switch (Settings, Analysis & review: Effects). The heavy ones (light, shards, the board
  // moving) also stay off when the computer is set to fewer effects (Settings, Graphics) or asks for reduced motion.
  const on = k => S[k] !== false && (S[k] !== undefined || (k !== "fbBoard" && k !== "fbZoom"));
  // (and when the computer has been struggling to keep up: features/smooth.js eases them off)
  const heavy = () => (!T.fxLevel || T.fxLevel() >= 2) && (!T.perfCap || T.perfCap() >= 2);
  const pct = sq => { const [c, r] = T.colRow(sq); return [c * 12.5 + 6.25, r * 12.5 + 6.25]; };
  function div(cls, ms, style) {
    const d = document.createElement("div"); d.className = cls; if (style) Object.assign(d.style, style);
    layer.appendChild(d); setTimeout(() => d.remove(), ms); return d;
  }
  // the piece that moved reacts: a glow and a hop for a Brilliant, a lift for a Great, a wobble, a shudder
  function react(sq, cls) {
    if (cls === "best" || cls === "excellent") return;
    const el = T.pieceElAt && T.pieceElAt(sq); if (!el) return;
    const k = "fb-r-" + cls;
    el.classList.remove(...[...el.classList].filter(x => x.startsWith("fb-r-"))); void el.offsetWidth;
    el.classList.add(k); setTimeout(() => el.classList.remove(k), 1300);
  }
  function bloom(sq, cls) { const [x, y] = pct(sq); div("fb-bloom " + cls, 1500, { "--x": x + "%", "--y": y + "%" }); }
  function shards(sq, n) {                                 // crystal shards burst from the square
    const [x, y] = center(sq);
    const g = mk("g", { class: "fb-e fb-shards" });
    const COL = ["#9FFFF0", "#C7A6FF", "#FFFFFF", "#7DD3FF", "#FFE9A8"];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.5, d = 90 + Math.random() * 130, s = 5 + Math.random() * 8, spin = (Math.random() < 0.5 ? -1 : 1) * (180 + Math.random() * 360);
      const p = mk("polygon", { points: `0,${-s * 1.6} ${s * 0.7},0 0,${s * 1.6} ${-s * 0.7},0`, fill: COL[i % COL.length], opacity: 0 });
      const dur = (0.75 + Math.random() * 0.45).toFixed(2) + "s", begin = at(0.32 + Math.random() * 0.12);
      p.appendChild(mk("animateTransform", { attributeName: "transform", type: "translate", from: `${x} ${y}`, to: `${x + Math.cos(a) * d} ${y + Math.sin(a) * d}`, dur, begin, fill: "freeze", additive: "sum" }));
      p.appendChild(mk("animateTransform", { attributeName: "transform", type: "rotate", from: "0", to: String(spin), dur, begin, fill: "freeze", additive: "sum" }));
      p.appendChild(mk("animate", { attributeName: "opacity", values: "0;1;1;0", keyTimes: "0;0.08;0.6;1", dur, begin, fill: "freeze" }));
      g.appendChild(p);
    }
    return add(g, 1900);
  }
  function cracks(sq) {                                    // a few jagged lines run out from a Blunder's square
    const [x, y] = center(sq);
    const g = mk("g", { class: "fb-e fb-cracks" });
    for (let i = 0; i < 4; i++) {
      let a = Math.random() * Math.PI * 2, px = x, py = y, pts = [`${px},${py}`], len = 0;
      for (let j = 0; j < 5; j++) { a += (Math.random() - 0.5) * 1.1; const st = 18 + Math.random() * 22; px += Math.cos(a) * st; py += Math.sin(a) * st; len += st; pts.push(`${px.toFixed(1)},${py.toFixed(1)}`); }
      const l = mk("polyline", { points: pts.join(" "), fill: "none", "stroke-dasharray": `${len} ${len}`, "stroke-dashoffset": len });
      l.appendChild(mk("animate", { attributeName: "stroke-dashoffset", from: len, to: 0, dur: "0.35s", begin: at(0.06 + i * 0.03), fill: "freeze" }));
      l.appendChild(mk("animate", { attributeName: "opacity", values: "1;1;0", keyTimes: "0;0.55;1", dur: "1.4s", begin: at(0.06), fill: "freeze" }));
      g.appendChild(l);
    }
    return add(g, 1500);
  }
  function boardFx(cls, ms) { const b = $("#board"); if (!b) return; b.classList.remove(cls); void b.offsetWidth; b.classList.add(cls); setTimeout(() => b.classList.remove(cls), ms); }
  function buzz(cls) {
    if (!on("fbHaptic") || !navigator.vibrate) return;
    const P = { brilliant: [18, 40, 18, 40, 90], great: [25, 50, 25], blunder: [70, 50, 70], mistake: [40] }[cls];
    if (P) try { navigator.vibrate(P); } catch (e) { /* not allowed here */ }
  }

  // ------------------------------------------------------------ the third round
  // the move's square keeps a soft glow in its label's colour while you look at it
  const under = document.createElement("div");
  under.className = "fb-under"; under.hidden = true; under.setAttribute("aria-hidden", "true");
  $("#squares").after(under);
  function paintGlow() {
    const ply = T.livePly(), c = ply >= 1 ? T.clsOf(ply - 1) : null, mv = ply >= 1 ? T.state().hist[ply - 1] : null;
    const K = c && (T.CLS || {})[c.cls];
    if (!rich() || !on("fbGlow") || !c || !mv || !K || c.cls === "book") { under.hidden = true; return; }
    const [x, y] = T.colRow(mv.to);
    under.style.left = x * 12.5 + "%"; under.style.top = y * 12.5 + "%"; under.style.setProperty("--b3o", `${-x * 100}% ${-y * 100}%`); under.style.setProperty("--lc", K.color);
    under.className = "fb-under " + c.cls; under.hidden = false;
  }
  T.on("render", paintGlow);
  glowReady = true;
  // a Brilliant or Great move plays again in slow motion: fading copies of the piece along its path
  function afterimage(mv, c) {
    const [c1, r1] = T.colRow(mv.from), [c2, r2] = T.colRow(mv.to), K = (T.CLS || {})[c.cls] || {};
    const n = 5;
    for (let i = 0; i < n; i++) {
      const f = i / n;
      const d = div("fb-after", 1500, { left: (c1 + (c2 - c1) * f) * 12.5 + "%", top: (r1 + (r2 - r1) * f) * 12.5 + "%", animationDelay: i * 70 + "ms" });
      d.style.setProperty("--lc", K.color || "#9FFFF0"); d.style.setProperty("--o", (0.18 + 0.12 * i).toFixed(2));
      d.innerHTML = T.pieceSvg(mv.color, mv.piece);
      if (i >= n - 2) d.classList.add("lit");               // only the nearest copies glow (glows are costly to draw)
    }
  }
  // little particles: sparkles rise for Great, embers fall for a Blunder, dust for a Miss
  function particles(sq, kind) {
    const [x, y] = center(sq);
    const g = mk("g", { class: "fb-e fb-parts " + kind });
    const N = { great: 12, blunder: 14, miss: 8 }[kind] || 8;
    for (let i = 0; i < N; i++) {
      const sx = x + (Math.random() - 0.5) * 70, sy = y + (Math.random() - 0.5) * 40;
      const fall = kind === "blunder", drift = kind === "miss";
      const ex = sx + (Math.random() - 0.5) * (drift ? 120 : 50), ey = fall ? sy + 90 + Math.random() * 90 : drift ? sy - 20 + Math.random() * 40 : sy - 90 - Math.random() * 90;
      const r = fall ? 2.5 + Math.random() * 3 : 2 + Math.random() * 3.5;
      const p = mk("circle", { cx: 0, cy: 0, r, opacity: 0 });
      const dur = (0.9 + Math.random() * 0.7).toFixed(2) + "s", begin = at(0.05 + Math.random() * 0.35);
      p.appendChild(mk("animateTransform", { attributeName: "transform", type: "translate", from: `${sx} ${sy}`, to: `${ex} ${ey}`, dur, begin, fill: "freeze" }));
      p.appendChild(mk("animate", { attributeName: "opacity", values: "0;1;1;0", keyTimes: "0;0.1;0.6;1", dur, begin, fill: "freeze" }));
      g.appendChild(p);
    }
    return add(g, 2200);
  }
  // the rest of the board dims for a moment around a Brilliant (a softer dim for a Great)
  function spotlight(sq, soft) { const [x, y] = pct(sq); div("fb-spot" + (soft ? " soft" : ""), 1500, { "--x": x + "%", "--y": y + "%" }); }
  // Epic: the board leans in toward the square
  function zoom(sq) {
    const b = $("#board"); if (!b) return; const [x, y] = pct(sq);
    b.style.transformOrigin = `${x}% ${y}%`; boardFx("fb-zoom", 1100);
    setTimeout(() => { if (!b.classList.contains("fb-zoom")) b.style.transformOrigin = ""; }, 1150);
  }
  // the move's cell in the move list flashes in the label's colour; the verdict card slides in
  function listFlash(k, c) {
    const el = $(`#moves .m[data-p="${k + 1}"]`); if (!el) return;
    el.style.setProperty("--lc", ((T.CLS || {})[c.cls] || {}).color || "#888");
    el.classList.remove("fb-flash"); void el.offsetWidth; el.classList.add("fb-flash"); setTimeout(() => el.classList.remove("fb-flash"), 1300);
  }
  function cardIn(c) {
    const el = $("#coach"); if (!el || el.hidden) return;
    el.style.setProperty("--lc", ((T.CLS || {})[c.cls] || {}).color || "#888");
    el.classList.remove("fb-card"); void el.offsetWidth; el.classList.add("fb-card"); setTimeout(() => el.classList.remove("fb-card"), 1000);
  }

  // ------------------------------------------------------------ the evaluation bar
  function evalBump(c) {
    if (!on("fbEval")) return;
    const bar = $("#evalbar"); if (!bar || bar.offsetParent === null) return;
    if (!BAD.includes(c.cls) || !(c.loss >= 2)) return;       // only when something was given away
    bar.classList.remove("fb-bump-down"); void bar.offsetWidth; bar.classList.add("fb-bump-down");
    setTimeout(() => bar.classList.remove("fb-bump-down"), 900);
    // level with the side that played the move
    const lower = T.state().orient === T.state().hist[T.livePly() - 1]?.color, room = document.documentElement.classList.contains("room");
    setTimeout(() => {
      const r = bar.getBoundingClientRect(); if (!r.height) return;
      const chip = document.createElement("span");
      chip.className = "fb-evalchip down"; chip.textContent = `−${Math.round(c.loss)}%`; chip.title = "Win chance this move gave away";
      document.body.appendChild(chip);
      if (room) {                                             // the menu is right beside the bar: the chip goes on the bar, next to the number, which has settled by now
        const n = $("#evaltext"), q = n && n.offsetParent ? n.getBoundingClientRect() : null, h = chip.offsetHeight, up = q && q.top - h - 5 > r.top + 2;
        chip.style.left = Math.round(r.left + r.width / 2 - chip.offsetWidth / 2) + "px";
        chip.style.top = Math.round(q ? ((lower && up) || q.bottom + h + 5 > r.bottom ? q.top - h - 5 : q.bottom + 5) : lower ? r.bottom - 40 : r.top + 16) + "px";
      } else {                                                // beside the bar (the bar clips what is inside it), on the outer side, away from the board
        if (r.left < $("#board").getBoundingClientRect().left) chip.style.right = Math.round(innerWidth - r.left + 6) + "px"; else chip.style.left = Math.round(r.right + 6) + "px";
        chip.style.top = Math.round(lower ? r.bottom - 34 : r.top + 10) + "px";
      }
      setTimeout(() => chip.remove(), 2200);
    }, room ? 620 : 0);
  }

  // ------------------------------------------------------------ sounds: a short tone for each label
  let ac = null;
  function ctx() { try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === "suspended") ac.resume(); return ac; } catch (e) { return null; } }
  let pitch = 1;
  function notes(seq, type = "sine", gain = 0.16) {
    const a = ctx(); if (!a) return;
    const vol = Math.max(0, Math.min(1, (S.volume ?? 80) / 100)) * gain;
    let t = a.currentTime + 0.01;
    for (const [f, d, g = 1] of seq) {
      if (f) {
        const o = a.createOscillator(), e = a.createGain();
        o.type = type; o.frequency.setValueAtTime(f * pitch, t);
        e.gain.setValueAtTime(0.0001, t); e.gain.exponentialRampToValueAtTime(vol * g, t + 0.012); e.gain.exponentialRampToValueAtTime(0.0001, t + d);
        o.connect(e).connect(a.destination); o.start(t); o.stop(t + d + 0.02);
      }
      t += d * 0.62;
    }
  }
  const TONES = {
    best:       () => notes([[1047, 0.16], [1319, 0.22]]),
    excellent:  () => notes([[988, 0.15], [1245, 0.2]], "sine", 0.13),
    good:       () => notes([[880, 0.18]], "sine", 0.1),
    obvious:    () => notes([[784, 0.14]], "sine", 0.08),
    inaccuracy: () => notes([[440, 0.2]], "triangle", 0.12),
    mistake:    () => notes([[466, 0.16], [370, 0.26]], "triangle", 0.14),
    miss:       () => notes([[523, 0.16], [392, 0.3]], "triangle", 0.12),
    blunder:    () => { notes([[110, 0.32, 1.2]], "sine", 0.3); notes([[311, 0.18], [262, 0.2], [208, 0.34]], "triangle", 0.14); },
  };
  const rise = () => notes([[659, 0.1], [784, 0.1], [988, 0.12], [1319, 0.24]], "sine", 0.12);
  function playTone(c, k) {
    const how = S.fbSound || "all";
    if (how === "off" || S.sound === false) return;
    // the engine came round to it: from a worse first read up to Best or better
    const came = c.path && c.path.length > 1 && RANK[c.path[0]] < RANK[c.cls] && RANK[c.cls] >= 7;
    if (c.cls === "brilliant" || c.cls === "great") { if (came && how === "all") setTimeout(rise, 60); return; }    // they have their own sounds already
    if (how === "big" && c.cls !== "blunder") return;
    if (came && how === "all") { rise(); return; }
    // a streak of strong moves: each one rings a little higher (up to half an octave)
    const up = on("fbStreakTone") && RANK[c.cls] >= 6 && k != null ? Math.min(6, Math.max(0, streakAt(k) - 1)) : 0;
    if (up && TONES[c.cls]) { pitch = Math.pow(2, up / 12); try { TONES[c.cls](); } finally { pitch = 1; } return; }
    (TONES[c.cls] || (() => {}))();
  }

  // ------------------------------------------------------------ streaks
  function streakAt(k) {
    let n = 0;
    for (let j = k; j >= 0; j -= 2) { const c = T.clsOf(j); if (c && RANK[c.cls] >= 7 && c.cls !== "book") n++; else break; }
    return n;
  }

  // ------------------------------------------------------------ the moment a label settles
  function moment(k, c, replay) {
    if (!rich() || !c) return;
    const st = T.state(), mv = st.hist[k];
    if (!mv || T.livePly() !== k + 1) return;            // only for the move on the board
    clear();
    const arrows = on("fbArrows"), mode = st.mode;
    const reply = c.reply || (c.inp && c.inp.pvAfter && c.inp.pvAfter[0]) || null;
    const best = c.best || (c.inp && c.inp.best) || null;
    if (on("fbPiece")) react(mv.to, c.cls);
    const rings = on("fbRings"), light = on("fbLight") && heavy(), shard = on("fbShards") && heavy(), board = on("fbBoard") && heavy(), bad = on("fbCracks");
    switch (c.cls) {
      case "brilliant":
        if (on("fbTrail")) trail(mv.from, mv.to);
        if (rings) { ring(mv.to, "brill"); setTimeout(() => ring(mv.to, "brill2"), 220); }
        if (light) bloom(mv.to, "brill");
        if (shard) shards(mv.to, board ? 16 : 12);
        if (board && !(on("fbZoom") && heavy())) boardFx("fb-pulse", 900);     // (the zoom takes its place when it is on)
        break;
      case "great":
        if (rings) { ring(mv.to, "great"); setTimeout(() => ring(mv.to, "great"), 170); }
        if (light) bloom(mv.to, "great");
        if (arrows) arrow(mv.from, mv.to, "gold", 1800);
        break;
      case "blunder":
        if (bad) { flash(mv.to, "blunder"); cracks(mv.to); if (heavy()) div("fb-vignette red", 1400); }
        if (board) boardFx("fb-jolt", 700);
        break;
      case "mistake": if (bad) { flash(mv.to, "mistake"); if (heavy()) div("fb-vignette amber", 1100); } break;
      case "miss": if (arrows && best && best.length >= 4) arrow(best.slice(0, 2), best.slice(2, 4), "ghost", 2600, true); break;
      default: break;
    }
    const parts = on("fbParticles") && heavy();
    if (on("fbAfter") && (c.cls === "brilliant" || c.cls === "great")) afterimage(mv, c);
    if (parts && ["great", "blunder", "miss"].includes(c.cls)) particles(mv.to, c.cls);
    if (on("fbSpot") && heavy() && (c.cls === "brilliant" || c.cls === "great")) spotlight(mv.to, c.cls === "great");
    if (on("fbZoom") && heavy() && c.cls === "brilliant") zoom(mv.to);
    if (on("fbList")) setTimeout(() => listFlash(k, c), 30);
    if (on("fbCard")) setTimeout(() => cardIn(c), 30);
    paintGlow();
    if (!replay) buzz(c.cls);
    if (arrows && BAD.includes(c.cls)) {
      // the reply that punishes it (not shown during your own game: that would be the bot's move given away) and the
      // move that was better
      if (reply && reply.length >= 4 && mode !== "play") arrow(reply.slice(0, 2), reply.slice(2, 4), "punish", 2600);
      if (best && best.length >= 4 && best !== T.uciOf(mv) && c.cls !== "miss") arrow(best.slice(0, 2), best.slice(2, 4), "better", 2600);
    }
    evalBump(c);
    if (!replay || replay === "sound") playTone(c, k);
    if (c.cls === "brilliant" && on("fbStreak") && streakAt(k - 2) >= 3)    // a Brilliant after a run of strong moves: the bigger banner
      setTimeout(() => { const b = $("#fx .brilliant-caption"); if (b) b.classList.add("epic"); }, 30);
  }
  T.on("feedback", ({ k, c, kind }) => { if (kind === "settle") moment(k, c); else paintGlow(); });
  T.on("game", clear);

  // ------------------------------------------------------------ replay: click a label in the move list
  $("#moves").addEventListener("click", e => {
    const a = e.target.closest(".ann[data-k]"); if (!a || !rich() || !on("fbReplay")) return;
    const k = +a.dataset.k;
    setTimeout(() => {                                     // after the board has gone to that move
      const c = T.clsOf(k); if (!c) return;
      c.landAt = Date.now();
      const bl = $("#badges"); if (bl) { bl._h = ""; bl.innerHTML = ""; }   // drawn afresh, so its arrival plays again
      T.renderBadges();
      moment(k, c, "sound");
      if (c.cls === "brilliant" && T.ripple) T.ripple(T.state().hist[k].to);
    }, 60);
  });
})();
