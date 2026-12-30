/* Energy arrows: a beam of light from one square to another, with lightning running along it, a pulse that shoots
   to the tip, a glowing head and framed squares. The main board (app.js) and the Play page (online/board.js) share it.

     const layer = Beams.layer(host, before)              an empty layer over a board
     Beams.warm(["#0a6edc", ...])                         prepares colours while the page is quiet
     Beams.sync(layer, [{ key, a: [x, y], z: [x, y], color, w, frame, live, engine }], { anim, still, cols, rows })

   Places are in hundredths of a square, from the top left as the board is seen (8 by 8 unless `cols` and `rows` say otherwise). An arrow is known by its key:
   one that stays is left alone, a new one shoots out of its square, one that is gone fades. `live`: the arrow being
   drawn, which follows the pointer. `still`: no movement (the look stays).

   Everything that moves only slides or fades (transform, opacity), so the graphics chip does it alone: the page has
   nothing to work out while the arrows run, and nothing is painted again. */
(() => {
  "use strict";
  const css = `
.beams { position: absolute; inset: 0; pointer-events: none; z-index: 20; container-type: inline-size; --u: calc(12.5cqw / 100); }
.bm { position: absolute; inset: 0; transition: opacity .22s ease-out; }
.bm.gone { opacity: 0 !important; }
.bm-s { position: absolute; transform-origin: 0 50%; height: calc(var(--w) * 3.6 * var(--u)); margin-top: calc(var(--w) * -1.8 * var(--u)); }
.bm.live .bm-s { transition: transform .1s ease-out, width .1s ease-out; }
.bm-o { position: absolute; inset: 0 0 0 calc(var(--w) * -1.2 * var(--u)); overflow: hidden; }
.bm-n { position: absolute; inset: 0 0 0 calc(var(--w) * 1.2 * var(--u)); }
.bm-g { position: absolute; inset: 0 0 0 calc(var(--w) * -1.2 * var(--u)); border-radius: calc(var(--w) * 1.8 * var(--u)) 0 0 calc(var(--w) * 1.8 * var(--u));
  background: linear-gradient(180deg, transparent, var(--c1) 38%, var(--c1) 62%, transparent); opacity: .42; }
.bm-b { position: absolute; left: 0; right: -1px; top: 50%; height: calc(var(--w) * 1.24 * var(--u)); margin-top: calc(var(--w) * -.62 * var(--u)); border-radius: calc(var(--w) * .62 * var(--u)) 0 0 calc(var(--w) * .62 * var(--u));
  background: linear-gradient(180deg, var(--c2), var(--c1) 22%, var(--c0) 50%, var(--c1) 78%, var(--c2)); opacity: .86; }
.bm-f { position: absolute; left: calc(var(--w) * .2 * var(--u)); right: 0; top: 50%; height: calc(var(--w) * 1.5 * var(--u)); margin-top: calc(var(--w) * -.75 * var(--u)); overflow: hidden; }
.bm-f i { position: absolute; top: 0; bottom: 0; left: 0; }
.bm-f .s1 { width: calc(1760 * var(--u)); background-size: calc(220 * var(--u)) 100%; animation: bmRun1 1.15s linear infinite; }
.bm-f .s2 { width: calc(1860 * var(--u)); background-size: calc(310 * var(--u)) 100%; opacity: .62; animation: bmRun2 2.6s linear infinite; }
.bm-f .s3 { width: 100%; top: 34%; bottom: 34%; border-radius: 99px; background: linear-gradient(90deg, transparent 52%, var(--c3) 92%, #fff 98%, transparent); opacity: .8; animation: bmShot 1.9s cubic-bezier(.45, .05, .55, .95) infinite; }
/* a knight's corner: both pieces run past it and are cut along the diagonal, so they meet like a picture frame */
.bm-s.to .bm-o { clip-path: polygon(0 0, 100% 0, calc(100% - var(--w) * 3.6 * var(--u)) 100%, 0 100%); } .bm-s.to.left .bm-o { clip-path: polygon(0 0, calc(100% - var(--w) * 3.6 * var(--u)) 0, 100% 100%, 0 100%); }
.bm-s.off .bm-o { clip-path: polygon(calc(var(--w) * 1.2 * var(--u)) 0, 400% 0, 400% 100%, calc(var(--w) * 4.8 * var(--u)) 100%); } .bm-s.off.left .bm-o { clip-path: polygon(calc(var(--w) * 4.8 * var(--u)) 0, 400% 0, 400% 100%, calc(var(--w) * 1.2 * var(--u)) 100%); }
.bm-s.off :is(.bm-g, .bm-b) { border-radius: 0; } .bm-s.off .bm-f { left: 0; }
.bm-h { position: absolute; left: 100%; top: 50%; width: calc(var(--w) * 4.4 * var(--u)); height: calc(var(--w) * 5 * var(--u)); margin: calc(var(--w) * -2.5 * var(--u)) 0 0 calc(var(--w) * -1.1 * var(--u)); overflow: visible; }
.bm-h.beat { animation: bmBeat 1.9s ease-in-out infinite; }
.bm-q { position: absolute; }
.bm-q b { position: absolute; inset: 0; border: max(2px, calc(5 * var(--u))) solid var(--c4); box-shadow: 0 0 calc(12 * var(--u)) var(--c1), inset 0 0 calc(16 * var(--u)) var(--c1); }
.bm-q b + b { border-color: transparent; box-shadow: 0 0 calc(18 * var(--u)) var(--c4), inset 0 0 calc(26 * var(--u)) var(--c4); opacity: 0; animation: bmGlow 1.9s ease-in-out infinite; }
.beams.still :is(.s1, .s2, .bm-h.beat, .bm-q b + b) { animation: none; } .beams.still .s3, .beams.still .bm-h.beat { display: none; }
@keyframes bmRun1 { from { transform: translateX(-12.5%); } to { transform: translateX(0); } } @keyframes bmRun2 { from { transform: translateX(-16.6667%); } to { transform: translateX(0); } }
@keyframes bmShot { from { transform: translateX(-60%); } 72%, to { transform: translateX(104%); } }
@keyframes bmBeat { 0%, 55% { opacity: 0; } 74% { opacity: .95; } 100% { opacity: 0; } }
@keyframes bmGlow { 0%, 100% { opacity: 0; } 50% { opacity: .6; } }
/* on phones only the main arrow moves, with its lightning and its pulse: each thing that moves costs a slow phone a little on every frame */
@media (pointer: coarse), (max-width: 760px) { .bm.lite .s1, .bm .s2, .bm-q b + b { animation: none; } .bm-h.beat { display: none; } }
@media (prefers-reduced-motion: reduce) { .beams :is(.s1, .s2, .s3, .bm-h.beat, .bm-q b + b) { animation: none; } .beams :is(.s3, .bm-h.beat) { display: none; } }
@media print { .beams { display: none; } }`;
  // the lightning: a jagged strand that joins on to itself, so that it can run for ever. Drawn once for each colour.
  function strand(len, seed, thick, sparks, hot) {
    let q = seed; const rnd = () => ((q = (q * 16807) % 2147483647) - 1) / 2147483646, c = document.createElement("canvas"); c.width = len * 2; c.height = 120; const g = c.getContext("2d", { willReadFrequently: true }); g.scale(2, 2); g.lineJoin = "round"; g.strokeStyle = hot;
    const line = (amp, step, w, a) => { g.beginPath(); g.moveTo(0, 30); let x = 0; while (x < len - step) { x += step * (0.6 + rnd() * 0.8); if (x > len - step * 0.5) break; g.lineTo(x, 30 + (rnd() - 0.5) * amp); } g.lineTo(len, 30); g.lineWidth = w; g.globalAlpha = a; g.stroke(); };
    line(20, 17, thick * 2.6, 0.34); line(17, 13, thick, 1);
    for (let i = 0; i < 3; i++) { let x = 20 + rnd() * (len - 70), y = 30 + (rnd() - 0.5) * 10; g.beginPath(); g.moveTo(x, y); g.lineTo(x += 10 + rnd() * 8, y += (rnd() - 0.5) * 26); g.lineTo(x + 9 + rnd() * 9, y + (rnd() - 0.5) * 14); g.lineWidth = thick * 0.55; g.globalAlpha = 0.75; g.stroke(); }
    g.fillStyle = "#fff"; g.globalAlpha = 1; for (let i = 0; i < sparks; i++) { g.beginPath(); g.arc(rnd() * (len - 8) + 4, 6 + rnd() * 48, 0.9 + rnd() * 1.3, 0, 7); g.fill(); }
    return c.toDataURL();
  }
  let sheet = null;
  function begin() { if (sheet) return; const e = document.createElement("style"); e.textContent = css; document.head.appendChild(e); sheet = e.sheet; }

  // ------------------------------------------------ colours: any colour gives a deep edge, a body, a hot core and a frame
  const seen = new Map(); let pen = null;
  function tones(color) {
    if (seen.has(color)) return seen.get(color);
    pen = pen || document.createElement("canvas").getContext("2d", { willReadFrequently: true }); pen.fillStyle = "#1a6cff"; pen.fillStyle = color; const s = pen.fillStyle, n = s[0] === "#" ? [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16)) : s.match(/[\d.]+/g).map(Number), al = n.length > 3 ? n[3] : 1;
    const [r, g, b] = n.map(v => v / 255), hi = Math.max(r, g, b), lo = Math.min(r, g, b), d = hi - lo, l = (hi + lo) / 2; let h = 0; if (d) h = 60 * (hi === r ? ((g - b) / d + 6) % 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4);
    const sat = d ? d / (1 - Math.abs(2 * l - 1)) : 0, grey = sat < 0.12, S = grey ? sat * 100 : Math.max(82, sat * 100), L = grey ? Math.min(72, Math.max(42, l * 100)) : Math.min(56, Math.max(44, l * 100));
    const hot = h > 195 && h < 260 ? h - 24 : h < 20 || h > 345 ? h + 14 : h, c = (hh, ss, ll) => `hsl(${hh.toFixed(0)} ${ss.toFixed(0)}% ${ll.toFixed(0)}%)`;
    const id = `bmc${seen.size}`, bright = c(hot, grey ? S : 100, 88), add = x => sheet.insertRule(x, sheet.cssRules.length); add(`.${id}{--c0:${c((h + hot) / 2, S, Math.min(76, L + 14))};--c1:${c(h, S, L)};--c2:${c(h, S, L * 0.62)};--c3:${c(hot, grey ? S : 100, 88)};--c4:${c(hot, grey ? S : 100, grey ? 78 : 58)}}`);
    add(`.${id} .s1{background-image:url(${strand(220, 71, 4.6, 7, bright)})}`); add(`.${id} .s2{background-image:url(${strand(310, 1931, 3, 12, bright)})}`); const t = { id, alpha: al >= 0.6 ? 1 : 0.34 + al * 0.6 }; seen.set(color, t); return t;
  }

  // ------------------------------------------------ one arrow
  const HEAD = `<path d="M8 6L84 50L8 94L24 50Z" fill="none" stroke="var(--c1)" stroke-width="15" stroke-linejoin="round" opacity=".3"/><path d="M8 6L84 50L8 94L24 50Z" fill="var(--c1)" stroke="var(--c2)" stroke-width="4" stroke-linejoin="round" opacity=".94"/><path d="M20 24L68 50L20 76L31 50Z" fill="var(--c0)" stroke="var(--c3)" stroke-width="2.4" stroke-linejoin="round" opacity=".9"/><path d="M4 50L58 50" stroke="var(--c3)" stroke-width="5" stroke-linecap="round" opacity=".85"/>`;
  const BEAT = `<path d="M10 9L82 50L10 91L25 50Z" fill="#fff" fill-opacity=".34" stroke="var(--c3)" stroke-width="6" stroke-linejoin="round"/>`;
  const knightly = (dx, dy) => { const a = Math.round(Math.abs(dx) / 100), b = Math.round(Math.abs(dy) / 100); return (a === 1 && b === 2) || (a === 2 && b === 1); };
  /** The straight pieces an arrow is made of: [x, y, length, angle]; the last one carries the head. */
  function legs(s) {
    const [x1, y1] = s.a, [x2, y2] = s.z, w = s.w, back = w * 3.3 - 4;           // (the tip stands a little beyond the middle of the square)
    const leg = (ax, ay, bx, by, off, end) => { const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1; return [ax + dx / L * off, ay + dy / L * off, Math.max(4, L - off - end), Math.atan2(dy, dx) * 180 / Math.PI]; };
    if (!knightly(x2 - x1, y2 - y1)) return [leg(x1, y1, x2, y2, 20, back)];
    const cx = Math.abs(x2 - x1) > Math.abs(y2 - y1) ? x2 : x1, cy = cx === x2 ? y1 : y2; return [leg(x1, y1, cx, cy, 20, -w * 1.8), leg(cx, cy, x2, y2, -w * 1.8, back)];
  }
  function shape(el, s, B) {
    const L2 = legs(s), left = L2.length > 1 && ((L2[1][3] - L2[0][3]) % 360 + 540) % 360 - 180 < 0;           // (the way a knight turns)
    L2.forEach(([x, y, L, a], i) => {
      const e = el._legs[i]; if (L2.length > 1) e.className = `bm-s ${i ? "off" : "to"}${left ? " left" : ""}`; if (e._a != null) a = e._a + ((a - e._a) % 360 + 540) % 360 - 180; e._a = a;           // (it turns the short way round)
      e.style.left = `${(x / B.w).toFixed(3)}%`; e.style.top = `${(y / B.h).toFixed(3)}%`; e.style.width = `calc(${L.toFixed(1)} * var(--u))`; e.style.transform = `rotate(${a.toFixed(2)}deg)`;
    });
  }
  function make(s, o) {
    const el = document.createElement("div"), t = tones(s.color), parts = legs(s), lite = t.alpha < 0.7 || s.w < 10; el.className = `bm ${t.id}${lite ? " lite" : ""}`; el.style.cssText = `--w:${s.w.toFixed(1)};opacity:${t.alpha.toFixed(2)}`; if (s.engine) el.dataset.engine = s.engine;
    el.innerHTML = parts.map((p, i) => `<div class="bm-s"><div class="bm-o"><div class="bm-n"><div class="bm-g"></div><div class="bm-b"></div><div class="bm-f"><i class="s1"></i>${lite ? "" : `<i class="s2"></i><i class="s3"${i ? ' style="animation-delay:.5s"' : ""}></i>`}</div></div></div>${i === parts.length - 1 ? `<svg class="bm-h" viewBox="0 0 88 100">${HEAD}</svg>${lite ? "" : `<svg class="bm-h beat" viewBox="0 0 88 100">${BEAT}</svg>`}` : ""}</div>`).join("");
    el._legs = [...el.children]; shape(el, s, o.B);
    if (o.anim && !s.live) {                              // it shoots out of its square: a window opens along the beam, and the head follows
      const long = Math.min(300, 130 + parts.reduce((n, p) => n + p[2], 0) * 0.28) / parts.length, ease = "cubic-bezier(.25,.75,.3,1)";
      el._legs.forEach((g, i) => { const w = { duration: long, delay: i * long * 0.8, easing: ease, fill: "backwards" }; g.firstChild.animate([{ transform: "translateX(-100%)" }, { transform: "none" }], w); g.firstChild.firstChild.animate([{ transform: "translateX(100%)" }, { transform: "none" }], w); });
      const h = el.querySelector(".bm-h"); h.animate([{ opacity: 0, transform: "translateX(-60%) scale(.35)" }, { opacity: 1, transform: "translateX(6%) scale(1.14)", offset: 0.7 }, { opacity: 1, transform: "none" }], { duration: 230, delay: long * parts.length * 0.72, easing: "ease-out", fill: "backwards" });
    }
    return el;
  }
  function frame(x, y, color, o) {
    const e = document.createElement("div"); e.className = `bm bm-q ${tones(color).id}`; e.style.cssText = `inset:auto;left:${(x - 50) / o.B.w}%;top:${(y - 50) / o.B.h}%;width:${100 / o.B.w}%;height:${100 / o.B.h}%`; e.innerHTML = "<b></b><b></b>";
    if (o.anim) e.animate([{ opacity: 0, transform: "scale(1.22)" }, { opacity: 1, transform: "none" }], { duration: 210, easing: "ease-out" }); return e;
  }

  // ------------------------------------------------ all of them
  function layer(host, before = null) { begin(); const e = document.createElement("div"); e.className = "beams"; e.setAttribute("aria-hidden", "true"); e._on = new Map(); host.insertBefore(e, before); return e; }
  function drop(e, now) { if (now) { e.remove(); return; } e.classList.add("gone"); setTimeout(() => e.remove(), 240); }
  function sync(host, list, o = {}) {
    const on = host._on, want = new Map(), B = { w: o.cols || 8, h: o.rows || 8 }; if (B.w !== 8) host.style.setProperty("--u", `calc(${100 / B.w}cqw / 100)`); host.classList.toggle("still", !!o.still);
    const squares = new Map(); for (const s of [...list].reverse()) if (s.frame) for (const p of [s.a, s.z]) if (!squares.has(p.join())) squares.set(p.join(), s);
    for (const [at, s] of squares) want.set(`q${at}|${s.color}`, { q: at.split(",").map(Number), s });
    list.forEach((s, i) => want.set(s.key, { s, z: i + 1 }));
    // the arrow being drawn keeps its body while it follows the pointer, and stays when it is let go
    const live = list.find(s => s.live), held = [...on].find(([, e]) => e._live);
    if (live && held && !want.has(held[0]) && !on.has(live.key) && held[1]._legs.length === legs(live).length && held[1]._color === live.color) { const e = held[1]; on.delete(held[0]); on.set(live.key, e); shape(e, live, B); }
    for (const [k, e] of [...on]) if (!want.has(k)) { on.delete(k); drop(e, !o.anim || e._live); }
    for (const [k, { s, q, z }] of want) {
      let e = on.get(k); if (!e) { e = q ? frame(q[0], q[1], s.color, { B, anim: o.anim && !s.live }) : make(s, { B, anim: o.anim }); host.appendChild(e); on.set(k, e); }
      if (!q) { e._live = !!s.live; e._color = s.color; e.classList.toggle("live", e._live); if (e.style.zIndex !== String(z)) e.style.zIndex = z; }
    }
  }
  /** The very first arrow is slow (the graphics chip gets ready for it: 0.2 s): it is drawn once where nobody sees it. */
  let drawn = false;
  function first() {
    if (drawn || document.hidden || !document.body) return; drawn = true;
    const e = document.createElement("div"); e.setAttribute("aria-hidden", "true"); e.style.cssText = "position:fixed;left:0;bottom:0;width:320px;height:320px;opacity:.004;pointer-events:none;z-index:2147483000"; document.body.appendChild(e);
    const one = (key, a, z, w, frame) => ({ key, a, z, color: "rgba(0,110,220,0.68)", w, frame }), l = layer(e); sync(l, [one("1", [50, 750], [650, 150], 18, true), one("2", [150, 750], [250, 550], 18, true), { ...one("3", [350, 750], [350, 350], 13), color: "rgba(0,110,220,0.30)" }], { anim: true });
    setTimeout(() => { sync(l, [], {}); e.remove(); }, 700);
  }
  /** Prepares colours before they are needed, one at a time while the page has nothing else to do. */
  function warm(colors) {
    begin(); const left = [...new Set(colors)].filter(c => c && !seen.has(c)), rest = f => (window.requestIdleCallback ? requestIdleCallback(f, { timeout: 3000 }) : setTimeout(f, 60));
    const next = () => { const c = left.shift(); if (c) { tones(c); rest(next); } else first(); }; rest(next);
  }
  window.Beams = { layer, sync, warm };
})();
