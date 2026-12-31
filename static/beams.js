/* Energy arrows: a beam of light from one square to another, with lightning running along it, a pulse that shoots
   to the tip, a glowing head and framed squares. The main board (app.js) and the Play page (online/board.js) share it.

     const layer = Beams.layer(host, before)              an empty layer over a board
     Beams.set(Beams.from(S))                             how arrows look from now on (STYLES, OPTIONS below); arrows on a board change at once
     Beams.demo(element, { light, dark, colors, look })   a small board with arrows, for the settings
     Beams.tiles("style" | "palette", ...)                the ready-made styles and colour sets as buttons (fill() draws their pictures)
     Beams.warm(["#0a6edc", ...])                         prepares colours while the page is quiet
     Beams.sync(layer, [{ key, a: [x, y], z: [x, y], color, w, frame, live, engine }], { anim, still, cols, rows })

   Places are in hundredths of a square, from the top left as the board is seen (8 by 8 unless `cols` and `rows` say otherwise). An arrow is known by its key:
   one that stays is left alone, a new one shoots out of its square, one that is gone fades. `live`: the arrow being
   drawn, which follows the pointer. `still`: no movement (the look stays).

   Everything that moves only slides or fades (transform, opacity), so the graphics chip does it alone: the page has
   nothing to work out while the arrows run, and nothing is painted again. */
(() => {
  "use strict";
  // How far the glow reaches to each side, in thicknesses; and a light that fades like real light: strong in the middle, then ever more softly.
  const K = 3;
  /* The glow is the soft shadow of a rounded bar that lies out of sight above the beam: one shape, so nothing has to join on at the ends or at a knight's corner. r: half its thickness. */
  const W = n => `calc(var(--w) * ${+n.toFixed(2)} * var(--u))`, FAR = 8;
  const bar = (r, l, right) => `top: calc(50% - var(--w) * ${(FAR + r).toFixed(2)} * var(--u)); height: ${W(2 * r)}; left: ${W(l)}; right: ${W(right)}; border-radius: ${W(r)}`, shine = (r, c) => `box-shadow: 0 ${W(FAR)} ${W(r * 1.45)} ${c}`;
  const css = `
.beams { position: absolute; inset: 0; pointer-events: none; z-index: 20; container-type: inline-size; --u: calc(12.5cqw / 100); --g: 1; --v: 1; --o: 1; }
.bm { position: absolute; inset: 0; transition: opacity .22s ease-out; }
.bm.gone { opacity: 0 !important; }
.bm-s { position: absolute; transform-origin: 0 50%; height: calc(var(--w) * ${2 * K} * var(--u)); margin-top: calc(var(--w) * ${-K} * var(--u)); }
.bm.live .bm-s { transition: transform .1s ease-out, width .1s ease-out; }
.bm-o { position: absolute; inset: 0 calc(var(--w) * ${-K - 1.4} * var(--u)) 0 calc(var(--w) * ${-K} * var(--u)); overflow: hidden; } .bm-s.to .bm-o { right: 0; }
.bm-n { position: absolute; inset: 0 calc(var(--w) * ${K + 1.4} * var(--u)) 0 calc(var(--w) * ${K} * var(--u)); } .bm-s.to .bm-n { right: 0; }
/* what stands still: a soft shadow that lifts the arrow off the board, the glow, and the body; all three grow out of the square it starts from */
.bm-t { position: absolute; inset: 0 calc(var(--w) * ${-K - 1.4} * var(--u)) 0 calc(var(--w) * ${-K} * var(--u)); -webkit-mask-image: linear-gradient(90deg, transparent calc(var(--w) * ${K - .2} * var(--u)), #000 min(62%, calc(var(--w) * ${K + 5} * var(--u)))); mask-image: linear-gradient(90deg, transparent calc(var(--w) * ${K - .2} * var(--u)), #000 min(62%, calc(var(--w) * ${K + 5} * var(--u)))); }
.bm-s.to .bm-t { right: 0; } .bm-s.off .bm-t { -webkit-mask-image: none; mask-image: none; }
.bm-d { position: absolute; ${bar(.53, 1.17, 2.27)}; ${shine(.53, "rgba(5, 10, 28, .5)")}; } .bm-s.to .bm-d { right: ${W(K - .53)}; } .bm-s.off .bm-d { left: ${W(2 * K - .53)}; } .bm.lite .bm-d { display: none; }
.beams:is([data-head="open"], [data-head="orb"]) .bm-s:not(.to) .bm-g { right: ${W(3.57)}; } .beams:is([data-head="open"], [data-head="orb"]) .bm-s:not(.to) .bm-d { right: ${W(4.07)}; }
.bm-g { position: absolute; ${bar(.93, 2.07, 2.07)}; ${shine(.93, "var(--c1)")}; opacity: calc(.62 * var(--g)); } .bm-s.off .bm-g { left: ${W(2 * K - .93)}; }
.bm-b { position: absolute; left: calc(var(--w) * ${K} * var(--u)); right: calc(var(--w) * ${K + 1.4} * var(--u) - 1px); top: 50%; height: calc(var(--w) * 1.16 * var(--u)); margin-top: calc(var(--w) * -.58 * var(--u)); border-radius: calc(var(--w) * .58 * var(--u)) 0 0 calc(var(--w) * .58 * var(--u));
  background: linear-gradient(180deg, var(--c2), var(--c1) 16%, var(--c0) 34%, color-mix(in srgb, var(--c3) 62%, var(--c0)) 50%, var(--c0) 66%, var(--c1) 84%, var(--c2)); opacity: .95; } .bm-s.to .bm-b { right: -1px; }
.bm-f { position: absolute; left: calc(var(--w) * .2 * var(--u)); right: 0; top: 50%; height: calc(var(--w) * 2.3 * var(--u)); margin-top: calc(var(--w) * -1.15 * var(--u)); overflow: hidden; }
.bm-f i { position: absolute; top: 0; bottom: 0; left: 0; }
.bm-f .s1 { width: calc(1760 * var(--u)); background-size: calc(220 * var(--u)) 100%; animation: bmRun1 calc(1.15s / var(--v)) linear infinite; }
.bm-f .s2 { width: calc(1860 * var(--u)); background-size: calc(310 * var(--u)) 100%; opacity: .62; animation: bmRun2 calc(2.6s / var(--v)) linear infinite; }
.bm-f .s3 { width: 100%; background: radial-gradient(calc(var(--w) * 1.5 * var(--u)) calc(var(--w) * .85 * var(--u)) at calc(100% - var(--w) * 1.5 * var(--u)) 50%, #fff, color-mix(in srgb, var(--c3) 70%, transparent) 38%, transparent), linear-gradient(90deg, transparent, var(--c3)) 0 50% / calc(100% - var(--w) * 1.5 * var(--u)) 13% no-repeat; opacity: .95; animation: bmShot calc(1.9s / var(--v)) cubic-bezier(.45, .05, .55, .95) infinite; }
/* a knight's corner: both pieces run past it and are cut along the diagonal, so they meet like a picture frame */
.bm-s.to .bm-n { clip-path: polygon(calc(var(--w) * ${-K} * var(--u)) 0, 100% 0, calc(100% - var(--w) * ${2 * K} * var(--u)) 100%, calc(var(--w) * ${-K} * var(--u)) 100%); } .bm-s.to.left .bm-n { clip-path: polygon(calc(var(--w) * ${-K} * var(--u)) 0, calc(100% - var(--w) * ${2 * K} * var(--u)) 0, 100% 100%, calc(var(--w) * ${-K} * var(--u)) 100%); }
.bm-s.off .bm-n { clip-path: polygon(-.3px 0, 400% 0, 400% 100%, calc(var(--w) * ${2 * K} * var(--u) - .3px) 100%); } .bm-s.off.left .bm-n { clip-path: polygon(calc(var(--w) * ${2 * K} * var(--u) - .3px) 0, 400% 0, 400% 100%, -.3px 100%); }
.bm-s.off .bm-b { border-radius: 0; } .bm-s.off .bm-f { left: ${W(K - 1.3)}; } .bm-s.to .bm-f { right: ${W(K - 1.3)}; }           /* (the light ends inside the cut: the last row of pixels of a moving part is not cut) */
.bm-h { position: absolute; left: 100%; top: 50%; width: calc(var(--w) * 4.4 * var(--u)); height: calc(var(--w) * 5 * var(--u)); margin: calc(var(--w) * -2.5 * var(--u)) 0 0 calc(var(--w) * -1.1 * var(--u)); overflow: visible; }
.beams[data-head="open"] .bm-h { margin-left: calc(var(--w) * -3 * var(--u)); } .beams[data-head="orb"] .bm-h { margin-left: calc(var(--w) * -2.8 * var(--u)); }
.bm-s.flip .bm-h > * { transform: translateY(100px) scaleY(-1); }           /* (the light always falls on the upper edge) */
.bm-h .hg { opacity: calc(.6 * var(--g)); filter: blur(6px); }
/* the pulse arrives: a ring runs out over the target */
.bm-r { position: absolute; box-sizing: border-box; left: calc(100% + var(--w) * 3.1 * var(--u)); top: 50%; width: calc(104 * var(--u)); height: calc(104 * var(--u)); margin: calc(-52 * var(--u)); border-radius: 50%; border: max(1.5px, calc(3.4 * var(--u))) solid var(--c3); box-shadow: 0 0 calc(10 * var(--u)) var(--c1), inset 0 0 calc(12 * var(--u)) var(--c1); opacity: 0; animation: bmRing calc(1.9s / var(--v)) linear infinite; }
.beams[data-head="open"] .bm-r { left: calc(100% + var(--w) * 1.2 * var(--u)); } .beams[data-head="orb"] .bm-r { left: calc(100% + var(--w) * 1.4 * var(--u)); }           /* (their beams are longer) */
.bm-h.beat { animation: bmBeat calc(1.9s / var(--v)) ease-in-out infinite; }
.bm-q { position: absolute; } .bm-q b { position: absolute; inset: 0; border: max(1.5px, calc(2.6 * var(--u))) solid color-mix(in srgb, var(--c4) 55%, transparent); box-shadow: inset 0 0 calc(15 * var(--u) * var(--g)) color-mix(in srgb, var(--c1) 55%, transparent); }
.bm-q { --l: linear-gradient(var(--c3), var(--c3)); --t: max(2px, calc(5.4 * var(--u))); --z: 24%; --cs: var(--l) 0 0 / var(--z) var(--t), var(--l) 0 0 / var(--t) var(--z), var(--l) 100% 0 / var(--z) var(--t), var(--l) 100% 0 / var(--t) var(--z), var(--l) 0 100% / var(--z) var(--t), var(--l) 0 100% / var(--t) var(--z), var(--l) 100% 100% / var(--z) var(--t), var(--l) 100% 100% / var(--t) var(--z); }
/* the square it goes to has the stronger mark: a brighter line, more light, and bright corners */
.bm-q.aim b { border-color: var(--c4); box-shadow: 0 0 calc(13 * var(--u) * var(--g)) color-mix(in srgb, var(--c1) 80%, transparent), inset 0 0 calc(30 * var(--u) * var(--g)) color-mix(in srgb, var(--c1) 85%, transparent), inset 0 0 calc(7 * var(--u) * var(--g)) var(--c4); }
.bm-q.aim b::after { content: ""; position: absolute; inset: calc(-1 * max(1.5px, 2.6 * var(--u))); background: var(--cs); background-repeat: no-repeat; }
.bm-q b + b { border-color: transparent; box-shadow: 0 0 calc(18 * var(--u)) var(--c4), inset 0 0 calc(28 * var(--u)) var(--c4); opacity: 0; animation: bmGlow calc(1.9s / var(--v)) linear infinite; } .bm-q.aim b + b::after, .bm-q:not(.aim) b + b { display: none; }
/* the kinds of beam */
.beams[data-fx="laser"] .bm-b { height: calc(var(--w) * .5 * var(--u)); margin-top: calc(var(--w) * -.25 * var(--u)); background: linear-gradient(180deg, var(--c1), var(--c3) 30%, #fff 42%, #fff 58%, var(--c3) 70%, var(--c1)); opacity: 1; }
.beams[data-fx="laser"] .bm-g { opacity: calc(.8 * var(--g)); }
.beams:is([data-fx="laser"], [data-fx="clean"]) :is(.s1, .s2) { display: none; }
.beams[data-fx="sparks"] .bm-b { height: calc(var(--w) * .34 * var(--u)); margin-top: calc(var(--w) * -.17 * var(--u)); opacity: .55; }
.beams[data-fx="steps"] .bm-b { opacity: .72; } .beams[data-fx="steps"] .s2 { display: none; } .beams[data-fx="steps"] .s1 { animation-duration: calc(2.4s / var(--v)); }
.beams[data-fx="plasma"] .s1 { animation-duration: calc(1.9s / var(--v)); } .beams[data-fx="plasma"] .s2 { opacity: .8; animation-duration: calc(4.2s / var(--v)); }
.beams[data-taper="1"] .bm-s:not(.off) :is(.bm-b, .bm-f) { clip-path: polygon(0 44%, 100% 0, 100% 100%, 0 56%); }
.beams[data-pulse="0"] :is(.s3, .bm-h.beat, .bm-r, .bm-q b + b) { display: none; }
/* the marked squares: a box, its corners, or a ring */
.beams[data-frame="corners"] .bm-q b { border-color: transparent; box-shadow: inset 0 0 calc(22 * var(--u) * var(--g)) color-mix(in srgb, var(--c1) 45%, transparent); } .beams[data-frame="corners"] .bm-q { --l: linear-gradient(var(--c4), var(--c4)); --z: 28%; --t: max(2px, calc(6.4 * var(--u))); }
.beams[data-frame="corners"] .bm-q b:first-child::after { content: ""; position: absolute; inset: calc(3 * var(--u)); background: var(--cs); background-repeat: no-repeat; filter: drop-shadow(0 0 calc(4 * var(--u) * var(--g)) var(--c1)); }
.beams[data-frame="ring"] .bm-q b { inset: 6%; border-radius: 50%; } .beams[data-frame="ring"] .bm-q.aim b { border-width: max(2px, calc(4.6 * var(--u))); } .beams[data-frame="ring"] .bm-q b::after { display: none; }
/* colours of their own for the light, the tip and the marked squares */
.beams[data-light] .bm { --c3: var(--l3); } .beams[data-tip] .bm .bm-h { --c0: var(--t0); --c1: var(--t1); --c2: var(--t2); --c3: var(--t3); } .beams[data-mark] .bm.bm-q { --c1: var(--m1); --c3: var(--m3); --c4: var(--m4); }
/* the settings: a small board that shows a style, and the buttons for the ready-made ones */
.bm-tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(132px, 100%), 1fr)); gap: 10px; width: 100%; }
.bm-tile { display: grid; gap: 8px; align-content: start; min-width: 0; min-height: 44px; padding: 8px 8px 9px; border: 1px solid color-mix(in srgb, currentColor 16%, transparent); border-radius: 14px; background: color-mix(in srgb, currentColor 5%, transparent); color: inherit; font: inherit; font-size: 13px; font-weight: 600; text-align: center; cursor: pointer; }
.bm-tile:hover { border-color: color-mix(in srgb, currentColor 34%, transparent); } .bm-tile.on { border-color: var(--accent, var(--gold)); background: color-mix(in srgb, var(--accent, var(--gold)) 14%, transparent); } .bm-tile:focus-visible { outline: 2px solid var(--accent, var(--gold)); outline-offset: 2px; }
.bm-dots { display: flex; height: 22px; border-radius: 8px; overflow: hidden; } .bm-dots i { flex: 1; background: var(--c); }
.bm-demo { position: relative; overflow: hidden; border-radius: 10px; background: repeating-conic-gradient(var(--dk) 0 25%, var(--lt) 0 50%) 0 0 / var(--bx) var(--by); }
.beams.still :is(.s1, .s2, .bm-h.beat, .bm-q b + b) { animation: none; } .beams.still :is(.s3, .bm-h.beat, .bm-r) { display: none; }
@keyframes bmRun1 { from { transform: translateX(-12.5%); } to { transform: translateX(0); } } @keyframes bmRun2 { from { transform: translateX(-16.6667%); } to { transform: translateX(0); } }
@keyframes bmShot { from { transform: translateX(-60%); } 72%, to { transform: translateX(104%); } }
@keyframes bmBeat { 0%, 55% { opacity: 0; } 74% { opacity: .95; } 100% { opacity: 0; } }
@keyframes bmGlow { 0%, 62% { opacity: 0; } 76% { opacity: .75; } 100% { opacity: 0; } }
@keyframes bmRing { 0%, 66% { opacity: 0; transform: scale(.25); } 72% { opacity: .95; } 100% { opacity: 0; transform: scale(1.12); } }
/* on phones only the main arrow moves, with its lightning and its pulse: each thing that moves costs a slow phone a little on every frame */
@media (pointer: coarse), (max-width: 760px) { .bm.lite .s1, .bm .s2, .bm-q b + b { animation: none; } .bm-h.beat, .bm-r, .bm-d { display: none; } .bm-h .hg { filter: none; opacity: calc(.26 * var(--g)); } }
@media (prefers-reduced-motion: reduce) { .beams :is(.s1, .s2, .s3, .bm-h.beat, .bm-q b + b) { animation: none; } .beams :is(.s3, .bm-h.beat, .bm-r) { display: none; } }
@media (hover: hover) and (min-width: 761px) { .bm-s:not(.off) .bm-f { -webkit-mask-image: linear-gradient(90deg, transparent, #000 min(55%, calc(var(--w) * 4 * var(--u)))); mask-image: linear-gradient(90deg, transparent, #000 min(55%, calc(var(--w) * 4 * var(--u)))); } }
@media print { .beams { display: none; } }`;
  // ------------------------------------------------ what can be chosen, and the ready-made styles
  /* Each option: its key in the page's settings, and its values (or its smallest and largest number). */
  const OPTIONS = { fx: ["arrowFx", ["lightning", "plasma", "laser", "sparks", "steps", "clean"]], head: ["arrowHead", ["crystal", "spear", "triangle", "open", "orb"]], glow: ["arrowGlow", 0, 2], solid: ["arrowSolid", 0.3, 1], speed: ["arrowSpeed", 0.3, 3],
    pulse: ["arrowPulse"], frames: ["arrowFrames", ["both", "target", "off"]], frame: ["arrowFrame", ["box", "corners", "ring"]], knight: ["arrowKnight", ["bent", "straight"]], taper: ["arrowTaper"] };
  const BASE = { fx: "lightning", head: "crystal", glow: 1, solid: 1, speed: 1, pulse: true, frames: "both", frame: "box", knight: "bent", taper: false };
  const STYLES = { energy: ["Energy", {}], plasma: ["Plasma", { fx: "plasma", glow: 1.3, speed: 0.8, frame: "ring" }], laser: ["Laser", { fx: "laser", head: "spear", glow: 1.5, speed: 1.6, frame: "corners" }], comet: ["Comets", { fx: "sparks", head: "orb", glow: 0.9, frame: "ring" }],
    guide: ["Guide", { fx: "steps", head: "open", glow: 0.6, frame: "corners", frames: "target", pulse: false }], quiet: ["Quiet", { fx: "clean", head: "triangle", glow: 0.35, solid: 0.8, pulse: false, frames: "off", taper: true }] };
  /* Colours of their own for the light in a beam, the tip and the marked squares; empty: they follow the arrow's colour. A style leaves them alone. */
  const PARTS = { light: "arrowLight", tip: "arrowTip", mark: "arrowMark" }, isColor = c => typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c);
  /* Colour sets: the engine's best move, its other moves, the better move after a mistake, a threat, a hint, and the four you draw with. */
  const PALETTES = { tabula: ["Tabula", {}], ice: ["Ice", "#3CC8FF #3CC8FF #5CF2D6 #7A6BFF #A8E6FF #8FD8FF #5CF2D6 #3A82FF #B38CFF"], fire: ["Fire", "#FF7A1A #FF7A1A #FFC53D #E0203A #FFD36B #FFB547 #F7D04A #FF5FA2 #C2183A"], neon: ["Neon", "#00E5FF #00E5FF #39FF6A #FF2BD6 #FFE600 #FFE600 #39FF6A #7A5CFF #FF2BD6"],
    royal: ["Royal", "#8C6CF2 #8C6CF2 #E8B84A #D1345B #C3B1FF #E8B84A #4FA987 #5B7BFA #D1345B"], forest: ["Forest", "#2FA866 #2FA866 #A3D65C #D9622B #E3C565 #D9B44A #2FA866 #2C8C99 #D9622B"], mono: ["Silver", "#C9D2E0 #C9D2E0 #9FB4CF #6E7A8F #E6EBF3 #D8DEE8 #A9B4C6 #8391A8 #5F6B80"] };
  for (const v of Object.values(PALETTES)) { const c = typeof v[1] === "string" ? v[1].split(" ") : []; v[1] = Object.fromEntries(["best", "other", "better", "threat", "hint", "o", "g", "b", "r"].map((k, i) => [k, c[i] || ""])); }
  for (const k of Object.keys(STYLES)) STYLES[k][1] = { ...BASE, ...STYLES[k][1] };
  /** The look that a page's settings describe; what is missing or makes no sense is as in Energy. */
  function from(S) {
    const l = {}; for (const [k, [key, a, b]] of Object.entries(OPTIONS)) { const v = S[key]; l[k] = Array.isArray(a) ? (a.includes(v) ? v : BASE[k]) : b ? (v !== "" && v != null && isFinite(v) ? Math.min(b, Math.max(a, +v)) : BASE[k]) : typeof v === "boolean" ? v : BASE[k]; } for (const [k, key] of Object.entries(PARTS)) l[k] = isColor(S[key]) ? S[key] : ""; return l;
  }
  /** The same for the settings: { arrowFx: ..., ... } */
  const keys = l => Object.fromEntries(Object.entries(OPTIONS).map(([k, [key]]) => [key, l[k]]));
  const same = (a, b) => Object.keys(BASE).every(k => a[k] === b[k]), named = l => Object.keys(STYLES).find(k => same(STYLES[k][1], l)) || "own";

  // ------------------------------------------------ what runs along a beam: small pictures that join on to themselves, so that they can run for ever
  function canvas(len, draw) { const c = document.createElement("canvas"); c.width = len * 2; c.height = 120; const g = c.getContext("2d", { willReadFrequently: true }); g.scale(2, 2); g.lineJoin = "round"; g.lineCap = "round"; draw(g); return c.toDataURL(); }
  const dice = q => () => ((q = (q * 16807) % 2147483647) - 1) / 2147483646;
  /* Everything is drawn with its own shine, and once more to the left and right, so that the shine joins on as well. */
  const lit = (g, len, hot, blur, draw) => { g.shadowColor = hot; g.shadowBlur = blur; for (const x of [-len, 0, len]) { g.save(); g.translate(x, 0); draw(); g.restore(); } g.shadowBlur = 0; };
  /** A bolt between two points, broken in the middle again and again, as lightning is. */
  function bolt(rnd, a, b, amp, least) { if (Math.hypot(b[0] - a[0], b[1] - a[1]) < least) return [a, b]; const t = 0.36 + rnd() * 0.28, m = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t + (rnd() - 0.5) * amp]; return [...bolt(rnd, a, m, amp * 0.56, least), ...bolt(rnd, m, b, amp * 0.56, least).slice(1)]; }
  const strand = (len, seed, thick, sparks, hot, amp = 34) => canvas(len, g => {
    const rnd = dice(seed), line = (pts, w, a, color = hot) => { g.beginPath(); pts.forEach(p => g.lineTo(...p)); g.strokeStyle = color; g.lineWidth = w; g.globalAlpha = a; g.stroke(); };
    const main = bolt(rnd, [0, 30], [len, 30], amp, 7), forks = [], n = 4;
    for (let i = 0; i < n; i++) { const p = main[Math.floor((i + 0.2 + rnd() * 0.6) / n * (main.length - 4))], up = rnd() < 0.5 ? -1 : 1, end = [p[0] + 26 + rnd() * 30, 30 + up * (17 + rnd() * 9)]; forks.push(bolt(rnd, p, end, 11, 6)); }
    lit(g, len, hot, 16, () => { line(main, thick, 0.55); });
    lit(g, len, hot, 8, () => { for (const f of forks) for (let i = 1; i < f.length; i++) line(f.slice(i - 1, i + 1), thick * (0.72 - 0.6 * i / f.length), 0.95 - 0.5 * i / f.length); line(main, thick * 0.72, 1); line(main, thick * 0.36, 1, "#fff"); });
    lit(g, len, hot, 9, () => { const r = dice(seed + 5); g.fillStyle = "#fff"; g.globalAlpha = 1; for (let i = 0; i < sparks; i++) { g.beginPath(); g.arc(r() * len, 5 + r() * 50, 0.6 + r() * 1.2, 0, 7); g.fill(); } });
  });
  const waves = (len, seed, n, hot) => canvas(len, g => {           // ribbons of light that cross
    const at = dice(seed)() * 6, wave = (amp, off, k) => x => 30 + amp * Math.sin(at + off + x / len * Math.PI * 2 * k) * (0.72 + 0.28 * Math.cos(off * 2 + x / len * Math.PI * 2)), path = f => { g.beginPath(); for (let x = 0; x <= len; x += 2) g.lineTo(x, f(x)); };
    lit(g, len, hot, 14, () => { for (const [amp, off, k, w, a] of [[15, 0, n, 5, 0.5], [12, 2.2, n, 3.2, 0.7], [17, 4.1, n + 1, 1.6, 0.8]]) { path(wave(amp, off, k)); g.strokeStyle = hot; g.lineWidth = w; g.globalAlpha = a; g.stroke(); } path(wave(12, 2.2, n)); g.strokeStyle = "#fff"; g.lineWidth = 1.4; g.globalAlpha = 0.95; g.stroke(); });
  });
  const comets = (len, list, hot) => canvas(len, g => lit(g, len, hot, 14, () => { for (const [x, y, tail, r] of list) { const f = g.createLinearGradient(x - tail, 0, x, 0); f.addColorStop(0, hot.replace(")", " / 0)")); f.addColorStop(1, hot); g.fillStyle = f; g.beginPath(); g.moveTo(x - tail, y); g.quadraticCurveTo(x - tail * 0.3, y - r * 1.5, x, y - r * 1.7); g.lineTo(x, y + r * 1.7); g.quadraticCurveTo(x - tail * 0.3, y + r * 1.5, x - tail, y); g.fill(); g.fillStyle = "#fff"; g.beginPath(); g.ellipse(x, y, r * 1.1, r * 1.75, 0, 0, 7); g.fill(); } }));
  const steps = (len, n, hot) => canvas(len, g => lit(g, len, hot, 9, () => { for (let i = 0; i < n; i++) { const x = (i + 0.5) * len / n, a = [0.45, 0.75, 1][i % 3]; for (const [w, c, k] of [[5.4, hot, 1], [2, "#fff", 1]]) { g.strokeStyle = c; g.lineWidth = w; g.globalAlpha = a * k; g.beginPath(); g.moveTo(x - 7, 15); g.lineTo(x + 6, 30); g.lineTo(x - 7, 45); g.stroke(); } } }));
  const PICTURES = { lightning: h => [strand(220, 71, 4.4, 6, h), strand(310, 1931, 2.6, 12, h, 44)], plasma: h => [waves(220, 5, 2, h), waves(310, 88, 4, h)], sparks: h => [comets(220, [[86, 30, 78, 6.4], [198, 28, 60, 5]], h), comets(310, [[70, 17, 40, 2.6], [165, 43, 46, 3], [280, 22, 44, 2.4]], h)], steps: h => [steps(220, 6, h)] };
  let sheet = null;
  function begin() { if (sheet) return; const e = document.createElement("style"); e.textContent = css; document.head.appendChild(e); sheet = e.sheet; }

  // ------------------------------------------------ colours: any colour gives a deep edge, a body, a hot core and a frame
  const seen = new Map(); let pen = null;
  function tones(color) {
    if (seen.has(color)) return seen.get(color);
    pen = pen || document.createElement("canvas").getContext("2d", { willReadFrequently: true }); pen.fillStyle = "#1a6cff"; pen.fillStyle = color; const s = pen.fillStyle, n = s[0] === "#" ? [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16)) : s.match(/[\d.]+/g).map(Number), al = n.length > 3 ? n[3] : 1;
    const [r, g, b] = n.map(v => v / 255), hi = Math.max(r, g, b), lo = Math.min(r, g, b), d = hi - lo, l = (hi + lo) / 2; let h = 0; if (d) h = 60 * (hi === r ? ((g - b) / d + 6) % 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4);
    const sat = d ? d / (1 - Math.abs(2 * l - 1)) : 0, grey = sat < 0.12, S = grey ? sat * 100 : Math.max(82, sat * 100), L = grey ? Math.min(72, Math.max(42, l * 100)) : h > 240 && h < 300 ? Math.min(68, Math.max(58, l * 100)) : Math.min(56, Math.max(44, l * 100));           // (violet looks darker than it is)
    const hot = h > 195 && h < 260 ? h - 24 * Math.min(1, (260 - h) / 25) : h < 20 || h > 345 ? h + 8 : h, c = (hh, ss, ll) => `hsl(${hh.toFixed(0)} ${ss.toFixed(0)}% ${ll.toFixed(0)}%)`;
    const id = `bmc${seen.size}`, add = x => sheet.insertRule(x, sheet.cssRules.length); const cs = [c((h + hot) / 2, S, Math.min(76, L + 14)), c(h, S, L), c(h, S, L * 0.62), c(hot, grey ? S : 100, 88), c(hot, grey ? S : 100, grey ? 78 : 58)]; add(`.${id}{${cs.map((v, i) => `--c${i}:${v}`).join(";")}}`);
    const hue = Math.round(hot / 8) * 8, t = { cs, id: `${id} bmp${grey ? "g" : hue}`, pic: grey ? "g" : hue, bright: grey ? "hsl(0 0% 88%)" : `hsl(${hue} 100% 88%)`, alpha: al >= 0.6 ? 1 : 0.38 + al * 0.6 }; seen.set(color, t); return t;
  }

  /** The pictures of a kind of beam, in a colour (colours that are close share theirs). */
  const painted = new Set();
  function paint(color, fx, light) {
    const t = tones(light || color), k = fx + (light ? "L" : "") + t.pic; if (painted.has(k) || !PICTURES[fx]) return; painted.add(k);
    PICTURES[fx](t.bright).forEach((u, i) => sheet.insertRule(`.beams[data-fx="${fx}"]${light ? `[data-light="${t.pic}"] .bm` : `:not([data-light]) .bmp${t.pic}`} .s${i + 1}{background-image:url(${u})}`, sheet.cssRules.length));
  }

  // ------------------------------------------------ one arrow
  const poly = (pts, fill, o = "") => `<path d="M${pts.map(p => p.join(" ")).join("L")}Z" fill="${fill}" ${o}/>`, mix = (a, b, k) => `color-mix(in srgb, ${a} ${k}%, ${b})`;
  /** A tip cut like a stone: a = the upper wing, tip, notch, and the same points of the flat face on top (the lower half is the mirror image). */
  function gem([a, tip, n], [A, T, N]) {
    const m = p => [p[0], 100 - p[1]], out = [a, tip, m(a), n], d = `M${out.map(p => p.join(" ")).join("L")}Z`;
    return [`<path class="hg" d="${d}" fill="none" stroke="var(--c1)" stroke-width="13" stroke-linejoin="round"/><path d="${d}" fill="var(--c2)" stroke="${mix("var(--c2)", "#020617", 62)}" stroke-width="5" stroke-linejoin="round"/>` +
      poly([a, tip, T, A], mix("var(--c3)", "var(--c0)", 72)) + poly([m(a), tip, T, m(A)], mix("var(--c2)", "var(--c1)", 78)) + poly([a, n, N, A], "var(--c1)") + poly([m(a), n, N, m(A)], mix("var(--c2)", "#020617", 80)) +
      poly([A, T, N], mix("var(--c0)", "var(--c3)", 68)) + poly([m(A), T, N], mix("var(--c1)", "var(--c0)", 62)) +
      `<path d="M${N.join(" ")}L${T.join(" ")}" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".95"/><path d="M${a.join(" ")}L${tip.join(" ")}" stroke="#fff" stroke-width="1.8" stroke-linecap="round" opacity=".9"/><path d="M${A.join(" ")}L${T.join(" ")}L${m(A).join(" ")}" fill="none" stroke="var(--c3)" stroke-width="1.1" stroke-linejoin="round" opacity=".75"/>`,
      `<path d="${d}" fill="#fff" fill-opacity=".26" stroke="#fff" stroke-width="3.5" stroke-linejoin="round"/>`];
  }
  const HEADS = { crystal: gem([[4, 5], [87, 50], [23, 50]], [[19, 22], [66, 50], [32, 50]]), spear: gem([[-14, 20], [89, 50], [10, 50]], [[4, 33], [66, 50], [20, 50]]), triangle: gem([[12, 9], [86, 50], [12, 50]], [[23, 25], [66, 50], [23, 50]]),
    open: [`<path class="hg" d="M28 8L82 50L28 92" fill="none" stroke="var(--c1)" stroke-width="32" stroke-linejoin="round" stroke-linecap="round"/><path d="M28 10L80 50L28 90" fill="none" stroke="${mix("var(--c2)", "#020617", 62)}" stroke-width="19" stroke-linejoin="round" stroke-linecap="round"/><path d="M28 10L80 50L28 90" fill="none" stroke="var(--c1)" stroke-width="14" stroke-linejoin="round" stroke-linecap="round"/><path d="M27 8L80 48.500" fill="none" stroke="var(--c3)" stroke-width="5.500" stroke-linecap="round"/><path d="M28 90L80 51" fill="none" stroke="var(--c0)" stroke-width="4" stroke-linecap="round"/><path d="M26 7L79 47" stroke="#fff" stroke-width="1.800" stroke-linecap="round"/>`,
      `<path d="M28 10L80 50L28 90" fill="none" stroke="#fff" stroke-width="14" stroke-opacity=".6" stroke-linejoin="round" stroke-linecap="round"/>`],
    orb: [`<circle class="hg" cx="80" cy="50" r="37" fill="var(--c1)"/><circle cx="80" cy="50" r="26" fill="var(--c1)" stroke="${mix("var(--c2)", "#020617", 62)}" stroke-width="3"/><path d="M57 60A25 25 0 0 0 103 60A31 31 0 0 1 57 60Z" fill="var(--c2)"/><circle cx="80" cy="47" r="17" fill="var(--c0)"/><circle cx="78" cy="44" r="10.500" fill="${mix("var(--c3)", "var(--c0)", 70)}"/><ellipse cx="73" cy="37" rx="7.500" ry="4.600" transform="rotate(-32 73 37)" fill="#fff"/><path d="M97 66A25 25 0 0 1 70 73" fill="none" stroke="var(--c3)" stroke-width="2.400" stroke-linecap="round" opacity=".9"/>`, `<circle cx="80" cy="50" r="27" fill="#fff" fill-opacity=".5" stroke="#fff" stroke-width="4"/>`] };
  const REACH = { open: 1.9, orb: 1.7 };           // (heads that the beam runs into: it is this much longer, in thicknesses)
  const knightly = (dx, dy) => { const a = Math.round(Math.abs(dx) / 100), b = Math.round(Math.abs(dy) / 100); return (a === 1 && b === 2) || (a === 2 && b === 1); };
  /** The straight pieces an arrow is made of: [x, y, length, angle]; the last one carries the head. */
  function legs(s, look) {
    const [x1, y1] = s.a, [x2, y2] = s.z, w = s.w, back = w * (3.3 - (REACH[look.head] || 0)) - 4;           // (the tip stands a little beyond the middle of the square)
    const leg = (ax, ay, bx, by, off, end) => { const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1; return [ax + dx / L * off, ay + dy / L * off, Math.max(4, L - off - end), Math.atan2(dy, dx) * 180 / Math.PI]; };
    if (look.knight === "straight" || !knightly(x2 - x1, y2 - y1)) return [leg(x1, y1, x2, y2, 20, back)];
    const cx = Math.abs(x2 - x1) > Math.abs(y2 - y1) ? x2 : x1, cy = cx === x2 ? y1 : y2; return [leg(x1, y1, cx, cy, 20, -w * K), leg(cx, cy, x2, y2, -w * K, back)];
  }
  function shape(el, s, B, look) {
    const L2 = legs(s, look), left = L2.length > 1 && ((L2[1][3] - L2[0][3]) % 360 + 540) % 360 - 180 < 0;           // (the way a knight turns)
    L2.forEach(([x, y, L, a], i) => {
      const e = el._legs[i]; if (L2.length > 1) e.className = `bm-s ${i ? "off" : "to"}${left ? " left" : ""}`; if (e._a != null) a = e._a + ((a - e._a) % 360 + 540) % 360 - 180; e._a = a;           // (it turns the short way round)
      e.classList.toggle("flip", Math.cos(a * Math.PI / 180) < -0.01 || (Math.abs(Math.cos(a * Math.PI / 180)) <= 0.01 && Math.sin(a * Math.PI / 180) > 0));
      e.style.left = `${(x / B.w).toFixed(3)}%`; e.style.top = `${(y / B.h).toFixed(3)}%`; e.style.width = `calc(${L.toFixed(1)} * var(--u))`; e.style.transform = `rotate(${a.toFixed(2)}deg)`;
    });
  }
  const small = matchMedia("(pointer: coarse), (max-width: 760px)");           // (on phones only the main arrow shoots out: the pale ones and the marked squares are simply there)
  function make(s, o) {
    const el = document.createElement("div"), t = tones(s.color), parts = legs(s, o.look), [HEAD, BEAT] = HEADS[o.look.head], lite = t.alpha < 0.7 || s.w < 10; el.className = `bm ${t.id}${lite ? " lite" : ""}`; el.style.cssText = `--w:${s.w.toFixed(1)};opacity:calc(${t.alpha.toFixed(2)} * var(--o))`; if (s.engine) el.dataset.engine = s.engine;
    el.innerHTML = parts.map((p, i) => `<div class="bm-s"><div class="bm-o"><div class="bm-n"><div class="bm-t"><div class="bm-d"></div><div class="bm-g"></div><div class="bm-b"></div></div><div class="bm-f"><i class="s1"></i>${lite ? "" : `<i class="s2"></i><i class="s3"${i ? ' style="animation-delay:.5s"' : ""}></i>`}</div></div></div>${i === parts.length - 1 ? `<svg class="bm-h" viewBox="0 0 88 100">${HEAD}</svg>${lite ? "" : `<svg class="bm-h beat" viewBox="0 0 88 100">${BEAT}</svg><i class="bm-r"></i>`}` : ""}</div>`).join("");
    el._legs = [...el.children]; shape(el, s, o.B, o.look);
    if (o.anim && !s.live && !(lite && small.matches)) {                              // it shoots out of its square: a window opens along the beam, and the head follows
      const long = Math.min(300, 130 + parts.reduce((n, p) => n + p[2], 0) * 0.28) / parts.length, ease = "cubic-bezier(.25,.75,.3,1)";
      const n = parts.length - 1, W = k => `var(--w) * ${k} * var(--u)`;
      el._legs.forEach((g, i) => {
        const last = i === n, lag = last ? 2.6 : 0, w = { duration: last ? long * 1.25 : long, delay: i * long * 0.8, easing: ease, fill: "backwards" };           // (behind the tip: it opens a little later and closes up at the end)
        g.firstChild.animate([{ transform: `translateX(calc(-100% - ${W(lag)}))` }, { transform: "none" }], w);
        g.firstChild.firstChild.animate([{ transform: `translateX(calc(100% + ${W((last ? 2 * K + 1.4 : K) + lag)}))` }, { transform: "none" }], w);           // (as far as its window, which is wider by the glow at the ends)
      });
      const h = el.querySelector(".bm-h"), far = `translateX(calc(${-parts[n][2].toFixed(1)} * var(--u) ${n ? "+" : "-"} ${W(n ? K : 2 * K + 1.4)}))`;           // (the tip flies in front and draws the beam behind it, on a knight's move from the corner on; then it settles)
      h.animate([{ transform: far, opacity: 0 }, { opacity: 1, offset: 0.12 }, { transform: "none", opacity: 1 }], { duration: long, delay: n * long * 0.8, easing: ease, fill: "backwards" });
      h.animate([{ scale: ".92" }, { scale: "1.16", offset: 0.45 }, { scale: "1" }], { duration: 260, delay: long * (0.8 * n + 0.55), easing: "ease-out", fill: "backwards" });
    }
    return el;
  }
  function frame(x, y, color, o, aim) {
    const e = document.createElement("div"); e.className = `bm bm-q${aim ? " aim" : ""} ${tones(color).id}`; e.style.cssText = `inset:auto;left:${(x - 50) / o.B.w}%;top:${(y - 50) / o.B.h}%;width:${100 / o.B.w}%;height:${100 / o.B.h}%`; e.innerHTML = "<b></b><b></b>";
    if (o.anim && !small.matches) e.animate([{ opacity: 0, transform: aim ? "scale(1.5)" : "scale(.7)" }, { opacity: 1, transform: "none" }], { duration: aim ? 260 : 180, delay: aim ? 130 : 0, easing: "cubic-bezier(.2,.9,.25,1.15)", fill: "backwards" }); return e;
  }

  // ------------------------------------------------ all of them
  const layerRefs = new Set(); let now = { ...BASE, light: "", tip: "", mark: "" };
  /** How arrows look from now on. Those that are on a board change with it. */
  function set(l) {
    if (JSON.stringify(now) === JSON.stringify(l)) return; now = { ...l };
    for (const r of layerRefs) { const e = r.deref(); if (!e) layerRefs.delete(r); else if (e.isConnected && e._last && !e._last[1].look) sync(e, e._last[0], { ...e._last[1], anim: false }); }
  }
  function layer(host, before = null) { begin(); const e = document.createElement("div"); e.className = "beams"; e.setAttribute("aria-hidden", "true"); e._on = new Map(); for (const r of layerRefs) if (!r.deref()) layerRefs.delete(r); layerRefs.add(new WeakRef(e)); host.insertBefore(e, before); return e; }
  function drop(e, now) { if (now) { e.remove(); return; } e.classList.add("gone"); setTimeout(() => e.remove(), 240); }
  function tint(host, look) {
    for (const [k, n] of [["light", [3]], ["tip", [0, 1, 2, 3]], ["mark", [1, 3, 4]]]) { if (!look[k]) { delete host.dataset[k]; continue; } const t = tones(look[k]); host.dataset[k] = t.pic; for (const i of n) host.style.setProperty(`--${k[0]}${i}`, t.cs[i]); }
  }
  function sync(host, list, o = {}) {
    const on = host._on, want = new Map(), B = { w: o.cols || 8, h: o.rows || 8 }; if (B.w !== 8) host.style.setProperty("--u", `calc(${100 / B.w}cqw / 100)`); host.classList.toggle("still", !!o.still);
    const look = o.look || now, sig = JSON.stringify(look); host._last = [list, o];
    if (host._sig !== sig) {
      if (host._sig && (host._head !== look.head || host._knight !== look.knight)) { for (const e of on.values()) e.remove(); on.clear(); }           // (made of other parts: made anew)
      host._sig = sig; host._head = look.head; host._knight = look.knight; Object.assign(host.dataset, { fx: look.fx, head: look.head, frame: look.frame, taper: look.taper ? 1 : 0, pulse: look.pulse ? 1 : 0 }); tint(host, look); for (const [v, k] of [["--g", "glow"], ["--v", "speed"], ["--o", "solid"]]) host.style.setProperty(v, look[k]);
    }
    for (const s of list) paint(s.color, look.fx, look.light);
    const squares = new Map(); for (const s of [...list].reverse()) if (s.frame && look.frames !== "off") for (const p of look.frames === "target" ? [s.z] : [s.a, s.z]) if (!squares.has(p.join())) squares.set(p.join(), [s, p === s.z]);
    for (const [at, [s, aim]] of squares) want.set(`q${at}|${s.color}|${aim}`, { q: at.split(",").map(Number), s, aim });
    list.forEach((s, i) => want.set(s.key, { s, z: i + 1 }));
    // the arrow being drawn keeps its body while it follows the pointer, and stays when it is let go
    const live = list.find(s => s.live), held = [...on].find(([, e]) => e._live);
    if (live && held && !want.has(held[0]) && !on.has(live.key) && held[1]._legs.length === legs(live, look).length && held[1]._color === live.color) { const e = held[1]; on.delete(held[0]); on.set(live.key, e); shape(e, live, B, look); }
    for (const [k, e] of [...on]) if (!want.has(k)) { on.delete(k); drop(e, !o.anim || e._live); }
    for (const [k, { s, q, z, aim }] of want) {
      let e = on.get(k); if (!e) { e = q ? frame(q[0], q[1], s.color, { B, anim: o.anim && !s.live }, aim) : make(s, { B, look, anim: o.anim }); host.appendChild(e); on.set(k, e); }
      if (!q) { e._live = !!s.live; e._color = s.color; e.classList.toggle("live", e._live); if (e.style.zIndex !== String(z)) e.style.zIndex = z; }
    }
  }
  /** A small board with arrows in a style. big: three of them, otherwise one. Call it again to change it. */
  function demo(host, { light = "#E7D3B0", dark = "#A2774F", colors = {}, look = null, big = false, still = false, w = 1 } = {}) {
    const [cols, rows] = big ? [8, 3] : [4, 1], P = (x, y) => [x * 100 + 50, y * 100 + 50], c = { best: "rgba(0,110,220,.8)", other: "rgba(0,110,220,.3)", better: "rgba(27,170,107,.85)", threat: "rgba(210,40,40,.82)", o: "rgba(255,170,0,.82)", ...colors }; begin(); host.classList.add("bm-demo"); host.style.aspectRatio = `${cols} / ${rows}`;
    for (const [k, v] of [["--lt", light], ["--dk", dark], ["--bx", `${200 / cols}%`], ["--by", `${200 / rows}%`]]) host.style.setProperty(k, v);
    if (!host._beams) host._beams = layer(host);
    const one = (a, z, color, th, frame) => ({ key: [a, z, color, (th * w).toFixed(1)].join(), a, z, color, w: th * w, frame });
    sync(host._beams, big ? [one(P(0, 1), P(1, 2), c.other, 13), one(P(7, 0), P(7, 2), c.threat, 16), one(P(3, 1), P(3, 2), c.better, 18), one(P(4, 2), P(5, 0), c.o, 18, true), one(P(0, 0), P(3, 0), c.best, 18, true)] : [one(P(0, 0), P(3, 0), c.best, 22, true)], { cols, rows, still, ...(look ? { look: { ...now, ...look } } : {}) });
  }
  // ------------------------------------------------ choosing in the settings: S is a page's settings, C its arrow colours by the names in KINDS
  const KINDS = ["best", "other", "better", "threat", "hint", "o", "g", "b", "r"], SHOWN = ["best", "better", "threat", "hint", "o"];
  const read = t => { try { const v = JSON.parse(t); return v && typeof v === "object" ? v : null; } catch { return null; } };
  /** What to store to have a style. A mix of your own is kept (arrowMine) and can be chosen again as "own". */
  function useStyle(S, id) {
    const l = from(S), was = named(l); if (id === was || (id !== "own" && !STYLES[id]) || (id === "own" && !read(S.arrowMine))) return null;
    return { ...(was === "own" ? { arrowMine: JSON.stringify(keys(l)) } : {}), ...keys(id === "own" ? from(read(S.arrowMine)) : STYLES[id][1]) };
  }
  const clean = c => Object.fromEntries([...KINDS, ...Object.keys(PARTS)].map(k => [k, isColor(c && c[k]) ? c[k].toUpperCase() : ""]));
  const palette = C => { const c = clean(C); return Object.keys(PALETTES).find(id => { const p = clean(PALETTES[id][1]); return Object.keys(p).every(k => !(k in C) || p[k] === c[k]); }) || "own"; };
  /** The colours of a set, and what to keep of your own: { colors, mine }. */
  function usePalette(C, mine, id) {
    const was = palette(C); if (id === was || (id !== "own" && !PALETTES[id]) || (id === "own" && !read(mine))) return null;
    return { colors: clean(id === "own" ? read(mine) : PALETTES[id][1]), mine: was === "own" ? JSON.stringify(clean(C)) : mine };
  }
  /** Buttons with data-arrow="style:plasma" or "palette:ice". base: the colours of the page where a set has none. */
  function tiles(kind, { S, C, mine, base }) {
    begin(); const style = kind === "style", all = style ? STYLES : PALETTES, on = style ? named(from(S)) : palette(C), own = style ? S.arrowMine : mine;
    const one = (id, name, inside) => `<button type="button" role="radio" aria-checked="${id === on}" class="bm-tile${id === on ? " on" : ""}" data-arrow="${kind}:${id}">${inside}<span>${name}</span></button>`;
    const dots = c => `<span class="bm-dots">${SHOWN.map(k => `<i style="--c:${isColor(c[k]) ? c[k] : base[k]}"></i>`).join("")}</span>`;
    const list = Object.entries(all).map(([id, [name, v]]) => one(id, name, style ? `<div data-demo="${id}"></div>` : dots(v)));
    if (on === "own" || read(own)) list.push(one("own", "My own", style ? '<div data-demo="own"></div>' : dots(on === "own" ? C : read(own))));
    return `<div class="bm-tiles" role="radiogroup" aria-label="${style ? "Arrow styles" : "Colour sets"}" data-tiles="${kind}">${list.join("")}</div>`;
  }
  /** Draws the pictures: every [data-demo] in root. "now" is the big one, as the arrows are; only that one and the chosen style move. */
  function fill(root, { S, colors, light, dark, still, w }) {
    const l = from(S), on = named(l);
    for (const e of root.querySelectorAll("[data-demo]")) { const id = e.dataset.demo; demo(e, { light, dark, colors, big: id === "now", w: id === "now" ? w : 1, still: still || (id !== "now" && id !== on), look: id === "now" || id === on ? l : id === "own" ? { ...l, ...from(read(S.arrowMine) || {}), light: l.light, tip: l.tip, mark: l.mark } : { ...l, ...STYLES[id][1] } }); }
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
    begin(); const left = [...new Set(colors)].filter(Boolean), rest = f => (window.requestIdleCallback ? requestIdleCallback(f, { timeout: 3000 }) : setTimeout(f, 60));
    const next = () => { const c = left.shift(); if (c) { paint(c, now.fx, now.light); rest(next); } else first(); }; rest(next);
  }
  window.Beams = { layer, sync, warm, set, from, keys, named, demo, tiles, fill, useStyle, usePalette, isColor, STYLES, OPTIONS, PALETTES, PARTS };
})();
