/* How the pieces look: the owner's own outline, details, texture, light, colours and shadow, on top of any piece set.

   window.PieceLook
     BASE                  every value for a set exactly as it was drawn
     SET, standard(set)    the standard set, and how each set looks before anybody changes it
     CONTROLS              the controls in groups; Settings and the Play page build their rows from this one list
     STYLES                ready-made looks
     norm(raw)             -> clean values; .plain is true when the drawing stays as it is
     shadow(raw)           -> the numbers for the pieces' shadow; shadowVars(raw, style) writes them as CSS variables
     engine(L, id, set)    -> what pieces.js needs to draw one set this way (colours, overlays, filters)
     editor(host, options) -> the controls as a small form (the Play page; the board page has its own Settings)

   Everything is worked out once and drawn into the symbols, so a piece that moves costs no more than before. */
(() => {
  "use strict";
  const BASE = {
    on: true,
    line: 100, lineA: 100, join: "round", lineW: "", lineB: "", rim: 0, rimW: "", rimB: "",
    sharp: 0, def: 100, detW: "", detB: "",
    tex: "own", texK: 100, texS: 100, texA: 0, texW: "", texB: "",
    depth: 0, gloss: 0, from: "left",
    exp: 0, con: 0, high: 0, shad: 0, sat: 0, warm: 0, tint: 0, expW: 0, expB: 0,
    fillW: "", fillB: "", fillK: 100,
    wide: 100, tall: 100,
    shK: 100, shS: 100, shD: 100, shA: 0, shC: "",
  };
  // The owner's standard: this set, drawn this way. Every other set comes as it was drawn.
  const SET = "glass", HOUSE = {
    line: 100, lineA: 85, join: "sharp", lineW: "#101014", rim: 3, sharp: 10, detW: "#23180F", detB: "#F4EBDD",
    tex: "metal", texK: 90, texS: 75, texA: 90, texW: "#101014", texB: "#F4EBDD", depth: 25, gloss: 25, from: "top",
    exp: 29, con: 55, high: 39, shad: -30, sat: -100, fillW: "#F2EBDC", shK: 100, shS: 130, shD: 360, shA: 65, shC: "#23180F",
  };
  /** How a set looks before anybody changes it. */
  const standard = id => (id === SET ? { ...BASE, ...HOUSE, wide: 94 } : { ...BASE });
  const SHADOW = ["shK", "shS", "shD", "shA", "shC"], SHAPE = ["wide", "tall"], HEX = /^#[0-9a-f]{6}$/i;

  // ---------------------------------------------------------------- the controls
  const pct = v => v + "%", plus = v => (v > 0 ? "+" + v : String(v)), deg = v => v + "°";
  const side = v => (v ? `${Math.abs(v)}° ${v < 0 ? "left" : "right"}` : "Straight down");
  const drawn = id => id !== "custom", carved = id => drawn(id) && id !== "pixel" && id !== "flat";
  const R = (k, n, min, max, step, f, o = {}) => ({ k, t: "rng", n, min, max, step, f, ...o });
  const C = (k, n, base, o = {}) => ({ k, t: "col", n, base, ...o });
  const G = (k, n, opts, o = {}) => ({ k, t: "seg", n, opts, ...o });
  const CONTROLS = [
    ["Outline", [
      R("line", "Outline thickness", 0, 300, 5, pct, { help: "100% is how the set was drawn. 0 leaves the outline out.", kw: "border stroke width bold thin" }),
      R("lineA", "Outline strength", 0, 100, 5, pct, { help: "Lower lets the colour underneath show through.", kw: "opacity border", when: (L, id) => drawn(id) || L.line > 100 }),
      G("join", "Corners", [["round", "Round"], ["sharp", "Sharp"]], { help: "The points of the outline: rounded off or cut sharp.", kw: "edge miter", when: (L, id) => drawn(id) && id !== "pixel" && id !== "letters" }),
      C("lineW", "White pieces: outline", "#23180F", { kw: "border" }),
      C("lineB", "Black pieces: outline", "#0E0B0A", { kw: "border" }),
      R("rim", "Second edge", 0, 30, 1, v => (v ? (v / 10).toFixed(1) : "Off"), { help: "A second line around the outline. It keeps dark pieces clear on dark squares.", kw: "halo border contour" }),
      C("rimW", "White pieces: second edge", "#1A1410", { when: L => L.rim > 0, kw: "halo" }),
      C("rimB", "Black pieces: second edge", "#F4EBDD", { when: L => L.rim > 0, kw: "halo" }),
    ]],
    ["Sharpness and definition", [
      R("sharp", "Sharpness", -100, 100, 5, plus, { help: "Above 0 every edge gets crisper, as in a photo editor. Below 0 it gets softer.", kw: "blur crisp soft unsharp" }),
      R("def", "Definition", 0, 200, 5, pct, { help: "How clearly the carved lines, the eye and the small parts stand out.", kw: "detail clarity carving relief structure" }),
      C("detW", "White pieces: carved lines", "#7A5735", { when: (L, id) => carved(id) || id === "pixel", kw: "detail" }),
      C("detB", "Black pieces: carved lines", "#B5A595", { when: (L, id) => carved(id) || id === "pixel", kw: "detail" }),
    ]],
    ["Texture", [
      G("tex", "Texture", [["own", "The set's own"], ["none", "None"], ["wood", "Wood"], ["marble", "Marble"], ["stone", "Stone"], ["metal", "Brushed metal"], ["engraved", "Engraved"]], { help: "The material on the body of the pieces.", kw: "grain material surface pattern" }),
      R("texK", "Texture strength", 0, 250, 5, pct, { when: (L, id) => (L.tex === "own" ? ["birch", "championship", "maple"].includes(id) : L.tex !== "none"), kw: "grain" }),
      R("texS", "Texture size", 50, 250, 5, pct, { when: L => !["own", "none"].includes(L.tex), help: "Small is fine, large is coarse.", kw: "grain scale" }),
      R("texA", "Texture direction", -90, 90, 5, deg, { when: L => !["own", "none", "stone"].includes(L.tex), kw: "grain angle rotate" }),
      C("texW", "White pieces: texture", "#8A5A2B", { when: L => !["own", "none"].includes(L.tex), kw: "grain" }),
      C("texB", "Black pieces: texture", "#9A8674", { when: L => !["own", "none"].includes(L.tex), kw: "grain" }),
    ]],
    ["Light on the pieces", [
      R("exp", "Exposure", -100, 100, 1, plus, { help: "Brighter or darker as a whole, like more or less light on them.", kw: "brightness light" }),
      R("con", "Contrast", -100, 100, 1, plus, { help: "More sets light and dark further apart." }),
      R("high", "Highlights", -100, 100, 1, plus, { help: "Only the bright parts.", kw: "light" }),
      R("shad", "Shadows", -100, 100, 1, plus, { help: "Only the dark parts. Above 0 brings out black pieces.", kw: "dark" }),
      R("expW", "White pieces: exposure", -100, 100, 1, plus, { kw: "brightness" }),
      R("expB", "Black pieces: exposure", -100, 100, 1, plus, { kw: "brightness" }),
      R("depth", "Roundness", -100, 100, 5, plus, { help: "Above 0 the pieces look turned and full. Below 0 they get flat.", kw: "volume shading depth 3d" }),
      R("gloss", "Shine", 0, 100, 5, v => (v ? pct(v) : "Off"), { help: "A polished highlight on every part.", kw: "gloss specular lacquer polish reflection" }),
      G("from", "Light comes from", [["left", "Left"], ["top", "Above"], ["right", "Right"]], { kw: "direction lamp", when: (L, id) => id !== "custom" || L.depth > 0 || L.gloss > 0 }),
    ]],
    ["Colour", [
      C("fillW", "White pieces: colour", "#F0D9B8", { kw: "fill body paint" }),
      C("fillB", "Black pieces: colour", "#4B4541", { kw: "fill body paint" }),
      R("fillK", "Your colour's strength", 0, 100, 5, pct, { when: L => !!(L.fillW || L.fillB), kw: "mix" }),
      R("sat", "Saturation", -100, 100, 1, plus, { help: "-100 is black and white.", kw: "vivid grey vibrance" }),
      R("warm", "Warmth", -100, 100, 1, plus, { help: "Below 0 is cool and blue, above 0 warm and golden.", kw: "temperature white balance" }),
      R("tint", "Tint", -100, 100, 1, plus, { help: "Below 0 is greener, above 0 pinker.", kw: "white balance magenta green" }),
    ]],
    ["Shape", [
      R("wide", "Width", 80, 115, 1, pct, { kw: "slim broad" }),
      R("tall", "Height", 80, 100, 1, pct, { kw: "short" }),
    ]],
    ["Shadow", [
      R("shK", "Shadow strength", 0, 300, 5, pct, { kw: "dark opacity" }),
      R("shS", "Shadow softness", 0, 400, 10, pct, { kw: "blur" }),
      R("shD", "Shadow distance", 0, 500, 10, pct, { help: "Further away, the pieces seem to stand higher.", kw: "offset height" }),
      R("shA", "Shadow direction", -90, 90, 5, side, { kw: "angle", lamp: true }),
      C("shC", "Shadow colour", "#000000"),
    ]],
  ];
  const ITEMS = Object.fromEntries(CONTROLS.flatMap(g => g[1]).map(c => [c.k, c]));

  const STYLES = [
    ["plain", "Original", {}],
    ["silver", "Silver", HOUSE],
    ["bold", "Bold", { line: 170, def: 140, con: 8 }],
    ["fine", "Fine line", { line: 45, def: 80, sharp: 25, join: "sharp" }],
    ["bare", "No outline", { line: 0, depth: 45, def: 110, rim: 0 }],
    ["crisp", "Crisp", { sharp: 60, con: 8, def: 130 }],
    ["soft", "Soft", { sharp: -15, line: 70, con: -18, def: 70, depth: 20, shS: 200 }],
    ["carved", "Engraved", { tex: "engraved", texK: 90, texS: 80, def: 160, line: 90, sat: -30 }],
    ["oak", "Dark oak", { tex: "wood", texK: 130, texS: 110, depth: 55, gloss: 30, fillW: "#B4824A", fillB: "#4A2C1A", detW: "#5E3A1A", detB: "#C79A6A" }],
    ["marble", "Marble", { tex: "marble", texK: 110, depth: 45, gloss: 45, sat: -78, exp: 10, line: 60 }],
    ["granite", "Granite", { tex: "stone", texK: 110, texS: 90, depth: 40, sat: -85, con: 8, line: 80 }],
    ["steel", "Steel", { tex: "metal", texK: 120, depth: 70, gloss: 55, sat: -100, warm: -14, con: 20, line: 65, shad: 14 }],
    ["clear", "Easy to see", { line: 135, rim: 9, con: 22, exp: 4, def: 150, expB: -10 }],
    ["antique", "Antique", { warm: 45, sat: -15, exp: -14, con: -8, tex: "wood", texK: 70, depth: 35 }],
    ["emerald", "Emerald", { fillB: "#17614F", fillW: "#F2EBDC", depth: 45, gloss: 40, line: 85, def: 90 }],
  ];

  // ---------------------------------------------------------------- clean values (a shared settings file may hold anything)
  function norm(raw) {
    const L = {}, r = raw && typeof raw === "object" ? raw : {};
    for (const [k, d] of Object.entries(BASE)) {
      const v = r[k], c = ITEMS[k];
      if (k === "on") L.on = v !== false;
      else if (c.t === "rng") L[k] = v != null && v !== "" && Number.isFinite(+v) ? Math.min(c.max, Math.max(c.min, +v)) : d;
      else if (c.t === "seg") L[k] = c.opts.some(o => o[0] === v) ? v : d;
      else L[k] = HEX.test(v) ? v : "";
    }
    if (!L.on) for (const k of Object.keys(BASE)) if (k !== "on") L[k] = BASE[k];
    L.plain = Object.keys(BASE).every(k => k === "on" || SHADOW.includes(k) || L[k] === BASE[k]);
    L.key = L.plain ? "" : Object.keys(BASE).filter(k => !SHADOW.includes(k)).map(k => L[k]).join("|");
    return L;
  }
  const same = (a, b) => Object.keys(BASE).every(k => k === "on" || SHAPE.includes(k) || a[k] === b[k]);
  const styleNow = raw => { const L = norm({ ...raw, on: true }); const s = STYLES.find(x => same(L, norm(x[2]))); return s ? s[0] : ""; };
  /** The values of a ready-made look; the size of the pieces stays yours. */
  function style(id, raw) {
    const s = STYLES.find(x => x[0] === id); if (!s) return null;
    const now = norm({ ...raw, on: true });
    return { ...BASE, ...s[2], ...Object.fromEntries(SHAPE.map(k => [k, now[k]])) };
  }

  // ---------------------------------------------------------------- the shadow under the pieces
  function shadow(raw) {
    const L = norm(raw), a = L.shA * Math.PI / 180, n = L.shC ? parseInt(L.shC.slice(1), 16) : 0;
    return { k: L.shK / 100, s: L.shS / 100, d: L.shD / 100, x: +(Math.sin(a) * L.shD / 100).toFixed(3), y: +(Math.cos(a) * L.shD / 100).toFixed(3), c: `${n >> 16 & 255}, ${n >> 8 & 255}, ${n & 255}` };
  }
  function shadowVars(raw, css) {
    const s = shadow(raw);
    for (const [k, v] of [["x", s.x], ["y", s.y], ["s", s.s], ["k", s.k], ["c", s.c]]) css.setProperty("--sh-" + k, v);
  }

  // ---------------------------------------------------------------- colours
  const clamp = v => Math.min(1, Math.max(0, v)), lum = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const hex = h => { const n = parseInt(h.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
  function parse(s) {
    if (HEX.test(s)) return [...hex(s), 1];
    const m = /^rgba?\(([^)]+)\)$/.exec(s); if (!m) return null;
    const v = m[1].split(",").map(Number); return [v[0] / 255, v[1] / 255, v[2] / 255, v[3] == null ? 1 : v[3]];
  }
  const text = c => { const [r, g, b] = c.map(v => Math.round(clamp(v) * 255)); return c[3] == null || c[3] >= 1 ? "#" + [r, g, b].map(v => v.toString(16).padStart(2, "0")).join("") : `rgba(${r},${g},${b},${+c[3].toFixed(3)})`; };
  const mix = (a, b, t) => [0, 1, 2].map(i => a[i] + (b[i] - a[i]) * t);
  /** A colour as light or dark, against `base`, as `ratio` says. */
  const shade = (base, ratio) => (ratio <= 1 ? mix([0, 0, 0], base, ratio) : mix(base, [1, 1, 1], Math.min(0.85, (ratio - 1) * 0.55)));

  // exposure, contrast, highlights and shadows as one curve; warmth, tint and saturation before it
  function curve(L, w) {
    const e = Math.pow(2, clampS(L.exp / 100 + (w ? L.expW : L.expB) / 100) * 1.3 / 2.2), k = 1 + (L.con > 0 ? 0.9 : 0.7) * L.con / 100, h = L.high / 100 * 0.35, s = L.shad / 100 * 0.35;
    return v => { let c = clamp(v * e); c += h * c * c + s * (1 - c) * (1 - c); return clamp(0.5 + (clamp(c) - 0.5) * k); };
  }
  const clampS = v => Math.min(2, Math.max(-2, v));
  const gains = L => { const w = L.warm / 100, t = L.tint / 100; return [1 + (w > 0 ? 0.14 : 0.22) * w + 0.04 * t, 1 - 0.15 * t, 1 - (w > 0 ? 0.3 : 0.14) * w + 0.04 * t]; };
  const satOf = L => (L.sat > 0 ? 1 + 1.2 * L.sat / 100 : 1 + L.sat / 100);
  function toner(L, w) {
    const f = curve(L, w), g = gains(L), s = satOf(L);
    return c => { const x = [c[0] * g[0], c[1] * g[1], c[2] * g[2]], l = lum(x); return [f(l + (x[0] - l) * s), f(l + (x[1] - l) * s), f(l + (x[2] - l) * s), c[3]]; };
  }

  // ---------------------------------------------------------------- the textures: line work on one large tile, the same for every piece
  const TILE = 110, made = {};
  function rand(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  const n1 = v => +v.toFixed(1);
  /** -> [[path, width, opacity, "ink" | "light"], ...] */
  function texture(kind) {
    if (made[kind]) return made[kind];
    const r = rand(kind.length * 977 + 5), out = [];
    if (kind === "wood") {
      let fine = "", mid = "", bold = "";
      for (let x = 0; x < TILE; x += 1.7 + r() * 1.9) {
        const wob = () => n1((r() - 0.5) * 2.6), d = `M${n1(x)} 0C${n1(x + wob())} 14 ${n1(x + wob())} 24 ${n1(x + wob())} 37S${n1(x + wob())} 62 ${n1(x + wob())} 74S${n1(x + wob())} 98 ${n1(x)} 110`;
        const q = r(); if (q < 0.5) fine += d; else if (q < 0.85) mid += d; else bold += d;
      }
      let eyes = "";
      for (const [x, y] of [[52, 58], [66, 34], [30, 80], [88, 86], [16, 22]]) for (let i = 1; i < 4; i++) eyes += `M${x} ${n1(y - i * 2.7)}C${n1(x + i * 1.15)} ${n1(y - i)} ${n1(x + i * 1.15)} ${n1(y + i)} ${x} ${n1(y + i * 2.7)}C${n1(x - i * 1.15)} ${n1(y + i)} ${n1(x - i * 1.15)} ${n1(y - i)} ${x} ${n1(y - i * 2.7)}`;
      out.push([fine, 0.35, 0.5, "ink"], [mid, 0.6, 0.5, "ink"], [bold, 1, 0.42, "ink"], [eyes, 0.45, 0.55, "ink"]);
    } else if (kind === "marble") {
      const wide = [], thin = [];
      const vein = (x, y, a, n, into, deep) => {
        let d = `M${n1(x)} ${n1(y)}`;
        for (let i = 0; i < n; i++) {
          const a2 = a + (r() - 0.5) * 1.5, l = 4 + r() * 5, mx = x + Math.cos(a2) * l * 0.5 + (r() - 0.5) * 1.6, my = y + Math.sin(a2) * l * 0.5 + (r() - 0.5) * 1.6;
          x += Math.cos(a2) * l; y += Math.sin(a2) * l; d += `Q${n1(mx)} ${n1(my)} ${n1(x)} ${n1(y)}`;
          if (deep && r() < 0.42) vein(x, y, a + (r() < 0.5 ? -1 : 1) * (0.5 + r() * 0.6), 2 + Math.floor(r() * 3), thin, r() < 0.3);
        }
        into.push(d);
      };
      for (let i = 0; i < 13; i++) vein(-14 + i * 11 + r() * 5, -6 + r() * 6, 1.02 + (r() - 0.5) * 0.35, 19, i % 3 ? thin : wide, true);
      out.push([wide.join(""), 2.6, 0.14, "ink"], [wide.join(""), 0.75, 0.62, "ink"], [thin.join(""), 0.34, 0.6, "ink"]);
    } else if (kind === "stone") {
      const dots = n => { let d = ""; for (let i = 0; i < n; i++) d += `M${n1(r() * TILE)} ${n1(r() * TILE)}h.1`; return d; };
      out.push([dots(620), 0.75, 0.6, "ink"], [dots(230), 1.25, 0.5, "ink"], [dots(520), 0.65, 0.6, "light"], [dots(110), 1.15, 0.45, "light"]);
    } else if (kind === "metal") {
      const rows = (step, off) => { let d = ""; for (let y = off; y < TILE; y += step + r() * step * 0.6) { let x = -r() * 20; while (x < TILE) { const l = 14 + r() * 46; d += `M${n1(x)} ${n1(y)}h${n1(l)}`; x += l + r() * 9; } } return d; };
      out.push([rows(1.1, 0.2), 0.28, 0.55, "ink"], [rows(1.5, 0.7), 0.26, 0.6, "light"]);
    } else {                        // engraved: the hatching of an old print
      let a = "", b = "";
      for (let i = -TILE; i < TILE; i += 1.9) a += `M${n1(i)} ${TILE}L${n1(i + TILE)} 0`;
      for (let i = 0; i < TILE * 2; i += 3.8) b += `M${n1(i)} ${TILE}L${n1(i - TILE)} 0`;
      out.push([a, 0.42, 0.62, "ink"], [b, 0.32, 0.4, "ink"]);
    }
    return (made[kind] = out);
  }

  // ---------------------------------------------------------------- what pieces.js needs for one set
  const STOP = /<stop offset="([^"]+)" stop-color="([^"]+)"\/>/g, GRAD = /<(linear|radial)Gradient id="([^"]+)"([^>]*)>([\s\S]*?)<\/\1Gradient>/g;
  const stopsOf = s => [...s.matchAll(STOP)].map(m => [m[1], parse(m[2])]);
  const mean = cs => { const o = [0, 0, 0]; cs.forEach(c => o.forEach((_, i) => { o[i] += c[i] / cs.length; })); return o; };

  function engine(L, id, set) {
    const E = { L, defs: "", w: null, b: null }, grads = {};
    for (const m of (set.defs || "").matchAll(GRAD)) grads[m[2]] = m;
    const refer = v => { const m = /^url\(#([^)]+)\)$/.exec(v || ""); return m ? m[1] : null; }, done = new Set();
    for (const c of ["w", "b"]) {
      const w = c === "w", p = set[c], tone = toner(L, w), own = w ? L.fillW : L.fillB, k = L.fillK / 100, det = w ? L.detW : L.detB, ink = w ? L.lineW : L.lineB, rimC = w ? L.rimW : L.rimB, texC = w ? L.texW : L.texB;
      const g = grads[refer(p.fill)], average = g ? mean(stopsOf(g[4]).map(s => s[1])) : (parse(p.fill || "") || (w ? [0.92, 0.88, 0.8, 1] : [0.27, 0.25, 0.24, 1])).slice(0, 3), l0 = Math.max(0.02, lum(average)), base = own ? hex(own) : null;
      const paint = col => { if (!base || !k) return col; const n = mix(col, shade(base, lum(col) / l0), k); return [n[0], n[1], n[2], col[3]]; };
      const body = s => { const q = parse(s || ""); return q ? text(tone(paint(q))) : s; }, plain = s => { const q = parse(s || ""); return q ? text(tone(q)) : s; };
      const q = { ...p, fill: body(p.fill), stroke: ink || plain(p.stroke), detail: det || plain(p.detail) };
      if (p.band) q.band = body(p.band); if (p.shade) q.shade = body(p.shade); if (p.grain) q.grain = body(p.grain); if (p.rim) q.rim = plain(p.rim);
      if (p.edge) q.edge = ink || plain(p.edge);
      // the gradients of this colour: recoloured, flatter or fuller, and lit from the chosen side
      for (const [ref, isSide] of [[refer(p.fill), false], [refer(p.side), true]]) {
        const m = grads[ref]; if (!m || done.has(ref)) continue; done.add(ref);
        const d = L.depth / 100, avg = mean(stopsOf(m[4]).map(s => s[1]));
        const stops = stopsOf(m[4]).map(([o, col]) => {
          let x = [...paint(col)];
          if (isSide) x[3] = clamp(x[3] * (d < 0 ? 1 + d : 1 + d * 0.35)); else if (d < 0) x = [...mix(x, paint([...avg, 1]), -d), x[3]];
          return `<stop offset="${o}" stop-color="${text(tone(x))}"/>`;
        }).join("");
        let at = m[3];
        if (L.from !== "left") {
          if (m[1] === "radial") at = at.replace(/cx="[^"]+"/, `cx="${L.from === "right" ? 0.65 : 0.5}"`);
          else { const x2 = +/x2="([^"]+)"/.exec(at)[1], y2 = +/y2="([^"]+)"/.exec(at)[1]; at = L.from === "right" ? ` x1="${x2}" y1="0" x2="0" y2="${y2}"` : ` x1="0" y1="0" x2="0" y2="1"`; }
        }
        E.defs += `<${m[1]}Gradient id="${ref}"${at}>${stops}</${m[1]}Gradient>`;
      }
      // what lies over the body, under the carved lines and the outline
      const over = [], here = base ? mix(average, base, k) : average, dark = (r, a) => text([...shade(tone(here), r), a]);
      if (!["own", "none"].includes(L.tex) && L.texK > 0) {
        const K = L.texK / 100, light = L.tex === "marble" || L.tex === "metal" ? !w : false;
        const inkC = texC ? hex(texC) : tone(light ? mix(here, [1, 1, 1], 0.62) : w ? shade(here, L.tex === "marble" ? 0.52 : 0.42) : L.tex === "engraved" ? mix(here, [1, 0.96, 0.9], 0.5) : shade(here, 0.3)), lightC = tone(mix(here, [1, 1, 1], w ? 0.7 : 0.42));
        E.defs += `<pattern id="${id}-tex-${c}" patternUnits="userSpaceOnUse" width="${TILE}" height="${TILE}" patternTransform="translate(22.5 22.5) rotate(${L.texA}) scale(${L.texS / 100}) translate(-55 -55)"><g fill="none" stroke-linecap="round">` +
          texture(L.tex).map(([d, sw, o, which]) => `<path d="${d}" stroke="${text(which === "ink" ? inkC : lightC)}" stroke-width="${+(sw * (0.75 + 0.25 * Math.min(2.5, K))).toFixed(2)}" stroke-opacity="${+Math.min(1, o * K).toFixed(2)}"/>`).join("") + "</g></pattern>";
        over.push(`url(#${id}-tex-${c})`);
      }
      const dir = L.from === "left" ? 'x1="0" y1="0" x2="1" y2="0"' : L.from === "right" ? 'x1="1" y1="0" x2="0" y2="0"' : 'x1="0" y1="0" x2="0" y2="1"';
      if (L.depth > 0) {
        const d = L.depth / 100, hi = w ? 0.62 : 0.34;
        E.defs += `<linearGradient id="${id}-deep-${c}" ${dir}>` + (L.from === "top" ? [[0, `rgba(255,255,255,${hi * d})`], [0.4, "rgba(255,255,255,0)"], [0.55, dark(0.3, 0)], [1, dark(0.3, 0.62 * d)]]
          : [[0, dark(0.3, 0.45 * d)], [0.1, dark(0.3, 0.12 * d)], [0.24, `rgba(255,255,255,${hi * d})`], [0.46, "rgba(255,255,255,0)"], [0.58, dark(0.3, 0.04 * d)], [1, dark(0.25, 0.72 * d)]]).map(([o, s]) => `<stop offset="${o}" stop-color="${s}"/>`).join("") + "</linearGradient>";
        over.push(`url(#${id}-deep-${c})`);
      }
      if (L.gloss > 0) {
        const a = L.gloss / 100 * (w ? 0.95 : 0.62), cx = L.from === "left" ? 0.3 : L.from === "right" ? 0.7 : 0.5;
        E.defs += `<radialGradient id="${id}-gloss-${c}" cx="${cx}" cy="0.24" r="0.42">` + [[0, a], [0.3, a * 0.62], [0.42, a * 0.16], [1, 0]].map(([o, v]) => `<stop offset="${o}" stop-color="rgba(255,255,255,${+v.toFixed(3)})"/>`).join("") + "</radialGradient>";
        over.push(`url(#${id}-gloss-${c})`);
      }
      E[c] = { p: q, over, rim: rimC || (w ? "#1A1410" : "#F4EBDD") };
    }
    for (const [ref, m] of Object.entries(grads)) if (!done.has(ref)) E.defs += m[0];          // (a sheen both colours share)
    for (const m of (set.defs || "").matchAll(/<filter[\s\S]*?<\/filter>/g)) E.defs += m[0];
    if (L.sharp) { E.defs += filter(`${id}-sharp`, sharpen(L, "SourceGraphic")); E.filter = `url(#${id}-sharp)`; }
    // numbers the drawings use
    const d = L.def / 100;
    E.line = L.line / 100; E.inner = E.line > 1 ? 1 + (E.line - 1) * 0.3 : E.line; E.seal = f => (E.line < 0.5 || E.lineA < 1 ? ` stroke="${f}" stroke-width=".3"` : "");      // (without an outline, the parts have to meet)
    E.lineA = L.lineA / 100; E.rim = L.rim / 10; E.join = L.join === "sharp" ? 'stroke-linejoin="miter" stroke-miterlimit="4"' : 'stroke-linejoin="round"';
    E.cap = L.join === "sharp" ? "butt" : "round"; E.detW = d < 1 ? 0.75 + 0.25 * d : 1 + (d - 1) * 0.7; E.detA = Math.min(1, d); E.carve = Math.max(0, d - 1); E.def = d;
    E.grain = L.tex === "own" ? L.texK / 100 : 0;
    return E;
  }

  // ---------------------------------------------------------------- filters (sharpness, and everything for uploaded pictures)
  const filter = (id, inner) => `<filter id="${id}" filterUnits="userSpaceOnUse" x="-3" y="-3" width="51" height="51" color-interpolation-filters="sRGB">${inner}</filter>`;
  function sharpen(L, from, result = "") {
    const out = result ? ` result="${result}"` : "", v = L.sharp / 100;
    if (v < 0) return `<feGaussianBlur in="${from}" stdDeviation="${+(-v * 0.95).toFixed(3)}"${out}/>`;
    return `<feGaussianBlur in="${from}" stdDeviation=".62" result="soft"/><feComposite in="${from}" in2="soft" operator="arithmetic" k1="0" k2="${+(1 + v * 1.6).toFixed(2)}" k3="${+(-v * 1.6).toFixed(2)}" k4="0"${out}/>`;
  }
  /** An uploaded picture gets the same look with filters: nothing about its lines is known. */
  function pictures(L) {
    const E = engine(L, "custom", { w: { fill: "#EBE1CC" }, b: { fill: "#45403D" } });
    for (const c of ["w", "b"]) {
      const w = c === "w", own = w ? L.fillW : L.fillB, k = own ? L.fillK / 100 : 0, f = [], n = v => +v.toFixed(3); let at = "SourceGraphic";
      if (L.sharp) { f.push(sharpen(L, at, "a")); at = "a"; }
      if (L.def !== 100) { const a = (L.def - 100) / 100 * 0.8; f.push(`<feGaussianBlur in="${at}" stdDeviation="2" result="wide"/><feComposite in="${at}" in2="wide" operator="arithmetic" k1="0" k2="${n(1 + a)}" k3="${n(-a)}" k4="0" result="b0"/><feComposite in="b0" in2="SourceAlpha" operator="in" result="b"/>`); at = "b"; }
      if (k) { const b = hex(own), l = w ? 0.82 : 0.27, r = [0.2126, 0.7152, 0.0722]; f.push(`<feColorMatrix in="${at}" values="${[0, 1, 2].map(i => r.map((v, j) => n(v * b[i] / l * k + (i === j ? 1 - k : 0))).join(" ") + " 0 0").join(" ")} 0 0 0 1 0" result="c"/>`); at = "c"; }
      if (L.warm || L.tint || L.sat) { const g = gains(L), s = satOf(L), r = [0.2126, 0.7152, 0.0722]; f.push(`<feColorMatrix in="${at}" values="${[0, 1, 2].map(i => r.map((v, j) => n(g[j] * (v * (1 - s) + (i === j ? s : 0)))).join(" ") + " 0 0").join(" ")} 0 0 0 1 0" result="d"/>`); at = "d"; }
      if (L.exp || L.con || L.high || L.shad || (w ? L.expW : L.expB)) { const v = curve(L, w), t = Array.from({ length: 17 }, (_, i) => n(v(i / 16))).join(" "); f.push(`<feComponentTransfer in="${at}" result="e">${["R", "G", "B"].map(x => `<feFunc${x} type="table" tableValues="${t}"/>`).join("")}</feComponentTransfer>`); at = "e"; }
      // a line around the picture: its outline spread evenly to all sides
      const line = Math.max(0, L.line - 100) / 100 * 0.95, rim = L.rim / 10, ring = (r, col, o, id) => `<feGaussianBlur in="SourceAlpha" stdDeviation="${n(r)}" result="${id}0"/><feComponentTransfer in="${id}0" result="${id}1"><feFuncA type="linear" slope="14" intercept="-1.72"/></feComponentTransfer><feFlood flood-color="${col}" flood-opacity="${o}"/><feComposite in2="${id}1" operator="in" result="${id}"/>`, under = [];
      if (rim) { f.push(ring(line + rim, E[c].rim, 1, "rim")); under.push("rim"); }
      if (line) { f.push(ring(line, (w ? L.lineW : L.lineB) || (w ? "#23180F" : "#0E0B0A"), L.lineA / 100, "ring")); under.push("ring"); }
      if (under.length) f.push(`<feMerge>${[...under, at].map(x => `<feMergeNode in="${x}"/>`).join("")}</feMerge>`); else if (at !== "SourceGraphic") f.push(`<feOffset in="${at}" dx="0" dy="0"/>`);
      E[c].filter = f.length ? `url(#custom-look-${c})` : ""; if (f.length) E.defs += filter(`custom-look-${c}`, f.join(""));
    }
    return E;
  }

  // ---------------------------------------------------------------- the controls as a form (the Play page)
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  /** options: look() -> the values now, change(values | null), set() -> the piece set, own() -> are they this page's own?, square: [light, dark] */
  function editor(host, o) {
    const open = editor.open || (editor.open = new Set(["Outline"]));
    const val = (c, L) => (c.t === "col" ? "" : c.f ? c.f(L[c.k]) : L[c.k]);
    const row = (c, L) => {
      const id = "ml-" + c.k, back = L[c.k] !== standard(o.set())[c.k] ? `<button type="button" class="ml-back" data-ml-back="${c.k}" title="Back to the standard" aria-label="${esc(c.n)}: back to the standard">&#8634;</button>` : "";
      const small = c.help ? `<small>${esc(c.help)}</small>` : "";
      if (c.t === "rng") return `<div class="set ml-row"><span><label for="${id}">${esc(c.n)}</label> <b>${esc(val(c, L))}</b>${back}${small}</span><input id="${id}" type="range" min="${c.min}" max="${c.max}" step="${c.step}" value="${L[c.k]}" data-ml="${c.k}"></div>`;
      if (c.t === "seg") return `<div class="set ml-row"><span>${esc(c.n)}${back}${small}</span><div class="chips">${c.opts.map(([v, n]) => `<button type="button" class="chip${L[c.k] === v ? " on" : ""}" data-ml-pick="${c.k}" data-v="${v}" aria-pressed="${L[c.k] === v}">${esc(n)}</button>`).join("")}</div></div>`;
      return `<div class="set ml-row ml-col"><label for="${id}">${esc(c.n)}</label>${back}<input id="${id}" type="color" value="${L[c.k] || c.base}" data-ml="${c.k}"></div>`;
    };
    const men = ["wK", "wQ", "wN", "wP", "bK", "bQ", "bN", "bP"];
    function draw() {
      const raw = o.look() || {}, L = norm({ ...raw, on: true }), on = raw.on !== false, id = o.set(), now = styleNow(raw), y = host.parentElement ? host.parentElement.scrollTop : 0;
      host.innerHTML = `<label class="tog"><span>Edit the pieces<small>Your own outline, sharpness, texture, light and colours. Each set keeps its own. Off: this set as it was drawn.</small></span><input type="checkbox" data-ml-on ${on ? "checked" : ""}><i></i></label>` + (on ?
        `<div class="ml-now" style="--l:${o.square()[0]};--d:${o.square()[1]}">${men.map(m => `<i><svg viewBox="0 0 45 45" aria-hidden="true"><use href="#${id}-${m}"/></svg></i>`).join("")}</div>` +
        `<div class="ml-acts"><button type="button" class="chip" data-ml-hold>Hold to see the original</button><button type="button" class="chip" data-ml-reset>Back to the original</button>${o.own() ? '<button type="button" class="chip" data-ml-share>Same as on the board page</button>' : ""}</div>` +
        `<div class="set"><span>Ready-made looks<small>A start: everything below can still be changed.</small></span><div class="ml-styles">${tiles(id, now, 'data-ml-style')}</div></div>` +
        CONTROLS.map(([title, list]) => { if (title === "Shadow" && o.shadow && !o.shadow()) return ""; const rows = list.filter(c => !c.when || c.when(L, id)); return rows.length ? `<details data-ml-group="${esc(title)}"${open.has(title) ? " open" : ""}><summary>${esc(title)}</summary>${rows.map(c => row(c, L)).join("")}</details>` : ""; }).join("") : "");
      if (host.parentElement) host.parentElement.scrollTop = y;
    }
    const put = patch => o.change({ ...norm({ ...(o.look() || {}), on: true }), on: true, ...patch });
    const focus = sel => { const e = host.querySelector(sel); if (e) e.focus({ preventScroll: true }); };
    host.addEventListener("click", e => {
      const t = s => e.target.closest(s), a = t("[data-ml-pick]"), b = t("[data-ml-back]"), s = t("[data-ml-style]");
      if (a) { put({ [a.dataset.mlPick]: a.dataset.v }); draw(); focus(`[data-ml-pick="${a.dataset.mlPick}"][data-v="${a.dataset.v}"]`); }
      else if (b) { put({ [b.dataset.mlBack]: standard(o.set())[b.dataset.mlBack] }); draw(); }
      else if (s) { o.change({ ...style(s.dataset.mlStyle, o.look()), on: true }); draw(); focus(`[data-ml-style="${s.dataset.mlStyle}"]`); }
      else if (t("[data-ml-reset]")) { o.change({ ...BASE }); draw(); focus("[data-ml-reset]"); }
      else if (t("[data-ml-share]")) { o.change(null); draw(); }
      if (a || b || s || t("button")) e.stopPropagation();
    });
    host.addEventListener("input", e => {
      const k = e.target.dataset.ml; if (e.target.matches("[data-ml-on]")) { const L = norm({ ...(o.look() || {}), on: true }); o.change({ ...L, on: e.target.checked }); draw(); e.stopPropagation(); focus("[data-ml-on]"); return; }
      if (!k) return; e.stopPropagation(); const c = ITEMS[k], was = o.look() || {}, v = c.t === "rng" ? +e.target.value : e.target.value;
      put({ [k]: v });
      const n = e.target.closest(".ml-row").querySelector("b"); if (n) n.textContent = val(c, norm({ ...was, on: true, [k]: v }));
      const now = styleNow(o.look()); host.querySelectorAll("[data-ml-style]").forEach(x => { x.classList.toggle("on", x.dataset.mlStyle === now); x.setAttribute("aria-pressed", x.dataset.mlStyle === now); });
    });
    host.addEventListener("change", e => { if (e.target.dataset.ml) { const k = e.target.dataset.ml; draw(); focus(`[data-ml="${k}"]`); } });
    host.addEventListener("toggle", e => { const g = e.target.dataset && e.target.dataset.mlGroup; if (g) { if (e.target.open) open.add(g); else open.delete(g); } }, true);
    hold(host, "[data-ml-hold]", on => o.compare(on));
    draw();
    return { draw };
  }
  const OFF = ["pointerup", "pointercancel", "blur"];
  /** Press and hold (mouse, finger, or the space bar) on a button inside `el`. */
  function hold(el, sel, fn) {
    let down = false; const set = v => { if (down !== v) { down = v; fn(v); } };
    el.addEventListener("pointerdown", e => { if (e.target.closest(sel)) set(true); });
    const off = () => { set(false); if (!el.isConnected) for (const n of OFF) window.removeEventListener(n, off); };
    for (const n of OFF) window.addEventListener(n, off);
    el.addEventListener("keydown", e => { if (e.target.closest(sel) && (e.key === " " || e.key === "Enter")) { e.preventDefault(); set(true); } });
    el.addEventListener("keyup", e => { if (e.target.closest(sel)) set(false); });
    el.addEventListener("contextmenu", e => { if (e.target.closest(sel)) e.preventDefault(); });
  }
  /** Tiles of the ready-made looks, each drawn with the set in use. */
  function tiles(id, now, attr) {
    const T = window.TabulaPieces, set = id === "prism" ? SET : id;
    return STYLES.map(([k, n, v]) => {
      const p = `ps-${k}-`, own = T.symbols(set, v, ["wN", "bQ"]).replace(/id="/g, `id="${p}`).replace(/url\(#/g, `url(#${p}`).replace(new RegExp(`href="#${set}-`, "g"), `href="#${p}${set}-`);
      return `<button type="button" ${attr}="${k}" class="${now === k ? "on" : ""}" aria-pressed="${now === k}"><span><svg viewBox="0 0 90 45" aria-hidden="true">${own}<use href="#${p}${set}-wN" width="45" height="45"/><use href="#${p}${set}-bQ" x="45" width="45" height="45"/></svg></span>${esc(n)}</button>`;
    }).join("");
  }

  window.PieceLook = { BASE, SET, standard, same: (a, b) => { const x = norm(a), y = norm(b); return Object.keys(BASE).every(k => x[k] === y[k]); }, CONTROLS, ITEMS, STYLES, norm, style, styleNow, shadow, shadowVars, engine, pictures, editor, tiles, hold };
})();
