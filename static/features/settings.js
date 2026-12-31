/* Settings. One schema describes every option: its section, label, control and what to redraw
   when it changes. From it come the full Settings page (sections, search, reset per section, a
   live preview board), the short list on the Settings tab, presets, and export / import.
   The values live in the app's settings object (window.Tabula.S); defaults in Tabula.DEF. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const { $, $$, esc, S } = T;
  const root = document.documentElement;
  const PKEY = "tabula.presets.v1", BGKEY = "tabula.bgimage";
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } };
  const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

  // ---------------------------------------------------------------- reading and writing a setting ("hl.last" is S.hl.last)
  const get = k => k.split(".").reduce((o, p) => (o == null ? o : o[p]), S);
  const defOf = k => k.split(".").reduce((o, p) => (o == null ? o : o[p]), T.DEF);
  function set(k, v) {
    const ps = k.split("."), last = ps.pop();
    let o = S; for (const p of ps) { if (typeof o[p] !== "object" || o[p] === null) o[p] = {}; o = o[p]; }
    o[last] = v;
  }

  // ---------------------------------------------------------------- the textures: SVG noise, a tile painted over each square
  function noise(fx, fy, oct, seed, color, k, off, type = "fractalNoise", extra = "") {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240"><filter id="f" x="0" y="0" width="100%" height="100%">` +
      `<feTurbulence type="${type}" baseFrequency="${fx} ${fy}" numOctaves="${oct}" seed="${seed}" stitchTiles="stitch"/>` +
      `<feColorMatrix values="0 0 0 0 ${color[0]} 0 0 0 0 ${color[1]} 0 0 0 0 ${color[2]} ${k} 0 0 0 ${off}"/></filter>` +
      `<rect width="240" height="240" filter="url(#f)"/>${extra}</svg>`;
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  }
  const pattern = body => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240">${body}</svg>`)}")`;
  const TEX = {
    wood: () => [noise(0.006, 0.11, 3, 3, [0.24, 0.11, 0.03], 1.5, -0.62), noise(0.11, 0.006, 3, 7, [0.16, 0.06, 0.01], 1.6, -0.6)],
    satin: () => [noise(0.004, 0.2, 2, 3, [0.2, 0.13, 0.07], 0.42, -0.17), noise(0.2, 0.004, 2, 7, [0.07, 0.04, 0.02], 0.5, -0.19)],      // a fine, quiet grain
    marble: () => [noise(0.011, 0.015, 5, 11, [0.38, 0.4, 0.44], -2.3, 0.62, "turbulence"), noise(0.013, 0.011, 5, 4, [0.9, 0.93, 0.95], -2.1, 0.5, "turbulence")],
    stone: () => [noise(0.7, 0.7, 2, 2, [0.2, 0.18, 0.15], 1.1, -0.42), noise(0.6, 0.6, 2, 9, [0.1, 0.09, 0.07], 1.2, -0.45)],
    linen: () => {
      const lines = (c, a) => Array.from({ length: 40 }, (_, i) => `<path d="M0 ${i * 6 + 0.5}H240M${i * 6 + 0.5} 0V240" stroke="${c}" stroke-opacity="${a}" stroke-width="1"/>`).join("");
      return [pattern(lines("#5a4020", 0.1)), pattern(lines("#2a1a08", 0.14))];
    },
    metal: () => [noise(0.002, 0.7, 2, 5, [1, 1, 1], 0.9, -0.3), noise(0.002, 0.7, 2, 8, [0.05, 0.06, 0.08], 0.9, -0.28)],
    glass: () => [pattern('<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".45"/><stop offset=".45" stop-color="#fff" stop-opacity=".08"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/></linearGradient></defs><rect width="240" height="240" fill="url(#g)"/>'),
                  pattern('<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".28"/><stop offset=".4" stop-color="#fff" stop-opacity=".05"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/></linearGradient></defs><rect width="240" height="240" fill="url(#g)"/>')],
    neon: () => ["none", "none"],
    pixel: () => {
      const dots = (c, a) => { let d = ""; for (let y = 0; y < 240; y += 20) for (let x = (y / 20) % 2 ? 10 : 0; x < 240; x += 20) d += `M${x} ${y}h10v10h-10z`; return `<path d="${d}" fill="${c}" fill-opacity="${a}"/>`; };
      return [pattern(dots("#ffffff", 0.18)), pattern(dots("#000000", 0.12))];
    },
  };
  const texCache = {};
  function texOf(t) { if (!TEX[t]) return ["none", "none"]; return (texCache[t] = texCache[t] || TEX[t]()); }
  function applyTexture() {
    const t = root.dataset.tex || "", [l, d] = texOf(t);
    root.style.setProperty("--tex-l", l); root.style.setProperty("--tex-d", d);
  }

  // ---------------------------------------------------------------- the look (everything that is CSS)
  const FONT_LINKS = {
    barlow: T.site ? "https://fonts.googleapis.com/css2?family=Barlow:wght@400;500;600;700&family=Barlow+Condensed:ital,wght@0,500;0,600;0,700;1,700;1,800&display=swap" : "",      // (elsewhere index.html has it)
    serif: "https://fonts.googleapis.com/css2?family=Playfair+Display:wght@600;700&family=Source+Serif+4:wght@400;600;700&display=swap",
    rounded: "https://fonts.googleapis.com/css2?family=Nunito:wght@400;600;700;800&display=swap",
    mono: "https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;600;700&display=swap",
  };
  function loadFont(f) {
    if (!FONT_LINKS[f] || document.querySelector(`link[data-font="${f}"]`)) return;
    const l = document.createElement("link"); l.rel = "stylesheet"; l.href = FONT_LINKS[f]; l.dataset.font = f; document.head.appendChild(l);
  }
  function hexA(hex, a) { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`; }
  const HL_ALPHA = { last: 0.42, sel: 0.6, pre: 0.45, mark: 0.7, check: 1, target: 0.32 };
  function applyLook() {
    root.dataset.coords = S.coordStyle || "inside";
    root.style.setProperty("--reveal-colour", /^#[0-9a-f]{6}$/i.test(S.revealColour) ? S.revealColour : "#40D9C5");
    root.dataset.corners = S.corners || "rounded";
    root.dataset.frame = S.frame || "glow";
    root.dataset.blind = S.blind || "off";
    root.dataset.blur = S.gfxBlur === false ? "off" : "on";
    root.dataset.pshadow = S.pieceShadow === false ? "off" : "on";
    root.dataset.skin = S.skin || "hall";
    root.dataset.font = S.font || "system"; loadFont(S.font);
    root.dataset.bg = S.bg === "image" && !localStorage.getItem(BGKEY) ? "midnight" : S.bg || "midnight";
    for (const [k, a] of Object.entries(HL_ALPHA)) {
      const c = S.hl && S.hl[k];
      if (c) root.style.setProperty("--hl-" + k, hexA(c, a)); else root.style.removeProperty("--hl-" + k);
    }
    root.style.setProperty("--piece-scale", (+S.pieceScale || 100) / 100);
    if (S.accent) { root.style.setProperty("--accent", S.accent); root.style.setProperty("--accent-soft", hexA(S.accent, 0.16)); root.dataset.accent = "1"; }
    else { root.style.removeProperty("--accent"); root.style.removeProperty("--accent-soft"); delete root.dataset.accent; }
    const img = S.bg === "image" ? localStorage.getItem(BGKEY) : null;
    if (img) root.style.setProperty("--bg-image", `url("${img}")`); else root.style.removeProperty("--bg-image");
    root.style.setProperty("--bg-dim", (100 - (+S.bgShow || 45)) + "%");
    document.body.classList.toggle("compact", !!S.compact);
    applyPrism(); applyTexture(); applyPanels(); coordFrame(); T.apply.pieceLook();
  }

  // ---------------------------------------------------------------- the Prism look's tokens (prism.css draws everything from them)
  // Colours go on the root as "r, g, b" (--c-*), strengths as numbers where 1 is the standard look (--px-*).
  const PX = { accent: "#5B7CFF", glow: "#5EF0FF", glow2: "#9B7BFF", warm: "#FF5FA8", turn: "#FFC857", bg: "#04060C", glass: "#161E38", floor: "#1F2434" };
  const HEADS = {      // headline faces: the stack, and the tracking that suits it at display sizes
    unbounded: ['"Unbounded", "Barlow", "Segoe UI", sans-serif', -0.045], condensed: ['"Barlow Condensed", "Barlow", sans-serif', -0.01],
    serif: ['"Playfair Display", Georgia, serif', -0.02], rounded: ['"Nunito", "Barlow", sans-serif', -0.03],
    mono: ['"JetBrains Mono", ui-monospace, monospace', -0.05], system: ['system-ui, -apple-system, "Segoe UI", sans-serif', -0.03],
  };
  const hex6 = (v, d) => (/^#[0-9a-f]{6}$/i.test(v || "") ? v : d);
  const trip = hex => { const n = parseInt(hex.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
  const tripS = a => a.map(v => Math.round(Math.min(255, Math.max(0, v)))).join(", ");
  const mixRgb = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
  function hsl(h, s2, l) {
    const c = (1 - Math.abs(2 * l - 1)) * s2, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2;
    const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
  }
  function inkOf(rgb) {          // a pale tint of the glass's own hue, for hairlines, separators and fills
    const [r, g, b] = rgb.map(v => v / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
    let h = 0; if (d) h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    const sat = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
    return hsl(h * 60, Math.min(1, sat * 2.3), 0.83);
  }
  const numOr = (v, d) => (Number.isFinite(+v) ? +v : d);
  const prismOn = () => root.dataset.skin === "prism" && root.dataset.theme === "dark";
  function applyPrism() {
    const px = S.px || {}, st = root.style, put = (k, v) => st.setProperty(k, v);
    const bg = trip(hex6(px.bg, PX.bg)), glass = trip(hex6(px.glass, PX.glass));
    put("--c-accent", tripS(trip(hex6(S.accent, PX.accent))));
    for (const k of ["glow", "glow2", "warm", "turn"]) put("--c-" + k, tripS(trip(hex6(px[k], PX[k]))));
    put("--c-bg", tripS(bg)); put("--c-glass", tripS(glass)); put("--c-glass2", tripS(mixRgb(glass, bg, 0.72)));
    put("--c-surface", tripS(mixRgb(glass, bg, 0.55))); put("--c-surface2", tripS(mixRgb(glass, bg, 0.25))); put("--c-ink", tripS(inkOf(glass)));
    for (const k of ["last", "sel", "pre", "target"]) { const c = S.hl && S.hl[k]; if (/^#[0-9a-f]{6}$/i.test(c || "")) put("--c-" + k, tripS(trip(c))); else st.removeProperty("--c-" + k); }
    const pc = (k, d, lo = 0, hi = 9) => String(Math.min(hi, Math.max(lo, numOr(px[k], d) / 100)));
    put("--px-glass-a", pc("glassA", 76, 0.1, 1)); put("--px-blur", Math.max(0, numOr(px.blur, 22)) + "px");
    put("--px-rims", pc("rims", 100)); put("--px-grain", pc("grain", 6, 0, 0.4)); put("--px-halo", pc("halo", 100)); put("--px-stage", pc("stage", 100));
    put("--px-sheen", pc("sheen", 100)); put("--px-lines", pc("lines", 100)); put("--px-radius", pc("radius", 100)); put("--px-pool", pc("pool", 100, 0.3, 3));
    const head = HEADS[px.head] || HEADS.unbounded;
    if (FONT_LINKS[px.head]) loadFont(px.head);
    if (HEADS[px.head] || root.dataset.skin === "prism") put("--headline", head[0]); else st.removeProperty("--headline");      // (automatic: each look has its own)
    put("--px-track", head[1] + "em"); put("--px-headw", String(Math.min(900, Math.max(100, Math.round(numOr(px.headW, 500))))));
    root.dataset.pxHud = px.hud === false ? "off" : "on";
  }
  // outside coordinates: a frame of labels around the board
  let frame = null, frameKey = "";
  function coordFrame() {
    const board = $("#board"), row = board.parentElement;
    if (S.coordStyle !== "outside") { if (frame) { frame.remove(); frame = null; frameKey = ""; } return; }
    if (!frame) { frame = document.createElement("div"); frame.className = "coordframe"; frame.setAttribute("aria-hidden", "true"); row.appendChild(frame); }
    const o = T.state().orient, key = o;
    if (frameKey !== key) {
      const files = "abcdefgh".split(""), ranks = "87654321".split("");
      if (o === "b") { files.reverse(); ranks.reverse(); }
      frame.innerHTML = files.map((f, i) => `<span class="f" style="left:${i * 12.5}%">${f}</span>`).join("") + ranks.map((r, i) => `<span class="r" style="top:${i * 12.5}%">${r}</span>`).join("");
      frameKey = key;
    }
    Object.assign(frame.style, { left: board.offsetLeft + "px", top: board.offsetTop + "px", width: board.offsetWidth + "px", height: board.offsetHeight + "px" });
  }
  window.addEventListener("resize", () => coordFrame());
  // panels: show or hide, and the order of the Game tab
  const PANELS = [["opening", "Opening name"], ["liveGraph", "Advantage graph"], ["moves", "Move list"], ["moveInput", "Box to type a move"], ["nav", "Buttons to step through the game"], ["threatRow", "Switches on the Insight tab"],
                  ["captured", "Captured pieces"], ["material", "Material count (+2)"]];
  const BLOCKS = { status: ["Status and cards", [".statuscard", ".tourstrip", "#puzzleCard", "#trainerCard", "#ratedCard", "#pressureCard", "#trailCard", "#whyCard", "#spotter", "#tablebase", "#coach"]],
                   moves: ["Move list", ["#moves"]], input: ["Box to type a move", [".moveinput"]] };
  function applyPanels() {
    for (const [k] of PANELS) document.body.classList.toggle("hide-" + k, !!S.panels && S.panels[k] === false);
    const tab = $('.tab[data-tab="game"]'); if (!tab) return;
    const order = (S.order || []).filter(k => BLOCKS[k]);
    for (const k of Object.keys(BLOCKS)) if (!order.includes(k)) order.push(k);
    for (const k of order) for (const sel of BLOCKS[k][1]) { const el = $(":scope > " + sel, tab); if (el) tab.appendChild(el); }
  }

  // ---------------------------------------------------------------- what to redraw after a change
  const APPLY = {
    theme: () => T.apply.theme(), board: () => T.apply.board(), pieces: () => T.apply.pieces(), layout: () => { T.apply.layout(); coordFrame(); },
    anim: () => T.apply.anim(), look: applyLook, render: () => T.render(false), arrows: () => T.drawArrows(), pieceLook: () => T.apply.pieceLook(), eval: () => { T.render(false); T.renderEval(); },
    toolbar: () => T.renderToolbar(), keys: () => T.renderKeysSheet(),
    bril: () => { if (T.brilliance) T.brilliance.reclassify(); refreshBril(); },
  };
  function changed(item) {
    T.save();
    for (const a of [].concat(item.on || "look")) APPLY[a] && APPLY[a]();
    if (item.on !== "look") applyLook();
    T.emit("settings", item.k);
    paintPreview();
    if (item.k === "three" || item.k === "lampTone" || item.k === "solid") repaint();   // rows that only show for some values
  }

  // ---------------------------------------------------------------- the controls
  const SWATCH_COLORS = ["#FFB547", "#F7D04A", "#7ED957", "#1BAA6B", "#46D6FF", "#3A82FF", "#8C6CF2", "#FF4FD8", "#FF5A5F"];
  const ACCENTS = ["#3A82FF", "#1F63F0", "#46D6FF", "#1BAA6B", "#7ED957", "#FFB547", "#F08C00", "#FF5A5F", "#FF4FD8", "#8C6CF2"];
  const seg = (k, label, opts, o = {}) => ({ type: "seg", k, label, opts, ...o });
  const tog = (k, label, o = {}) => ({ type: "tog", k, label, ...o });
  const rng = (k, label, min, max, step, fmt, o = {}) => ({ type: "rng", k, label, min, max, step, fmt, ...o });
  const col = (k, label, o = {}) => ({ type: "col", k, label, swatches: SWATCH_COLORS, ...o });
  const box = (id, label, render, bind, o = {}) => ({ type: "box", id, label, render, bind, ...o });

  const fallbackOf = it => (typeof it.fallback === "function" ? it.fallback() : it.fallback) || "#FFB547";
  function renderCtl(it) {
    const v = it.k ? get(it.k) : undefined;
    if (it.type === "seg") return `<div class="chips" data-k="${it.k}">${it.opts.map(([val, l]) => `<button data-v="${esc(String(val))}" class="${String(v) === String(val) ? "on" : ""}">${esc(l)}</button>`).join("")}</div>`;
    if (it.type === "tog") return `<label class="tog st-tog"><input type="checkbox" data-k="${it.k}" ${v ? "checked" : ""}><i></i></label>`;
    if (it.type === "rng") return `<input type="range" data-k="${it.k}" min="${it.min}" max="${it.max}" step="${it.step}" value="${v}" aria-label="${esc(it.label)}"><span class="val">${esc(it.fmt ? it.fmt(+v) : String(v))}</span>`;
    if (it.type === "col") return `<div class="st-colors" data-k="${it.k}"><button class="def${v ? "" : " on"}" data-c="" title="${it.def ? "Not set" : "The theme's own colour"}">${it.def || "Theme"}</button>` +
      (it.swatches || []).map(c => `<button style="--c:${c}" data-c="${c}" class="${v === c ? "on" : ""}" title="${c}" aria-label="${esc(it.label)} ${c}"></button>`).join("") +
      `<input type="color" value="${v || fallbackOf(it)}" data-k="${it.k}" title="Any colour" aria-label="${esc(it.label)}: any colour"></div>`;
    if (it.type === "box") return it.render(it);
    return "";
  }
  function renderItem(it) {
    if (it.show && !it.show()) return "";
    return `<div class="st-item${it.wide ? " wide" : ""}${it.type === "tog" ? " tg" : ""}" data-item="${it.id || it.k}"><div class="st-label"><b>${esc(it.label)}${isChanged(it) ? `<button class="st-back" data-back="${it.k}" title="Back to the default" aria-label="${esc(it.label)}: back to the default">${BACK}</button>` : ""}</b>${it.help ? `<span>${esc(it.help)}</span>` : ""}</div>` +
      `<div class="st-ctl">${renderCtl(it)}</div></div>`;
  }
  const BACK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12a7 7 0 1 0 2.3-5.2"/><path d="M4.5 4v4h4"/></svg>';
  const isChanged = it => !!it.k && it.k in ITEM && JSON.stringify(get(it.k)) !== JSON.stringify(defOf(it.k));
  // one listener for every control on the page (and on the Settings tab)
  function wire(el) {
    el.addEventListener("click", e => {
      const chip = e.target.closest(".chips[data-k] button");
      if (chip) {
        const it = ITEM[chip.parentElement.dataset.k]; if (!it) return;
        const opt = it.opts.find(([v]) => String(v) === chip.dataset.v);
        set(it.k, opt[0]); changed(it); repaint(); return;
      }
      const cb = e.target.closest(".st-colors[data-k] button");
      if (cb) { const it = ITEM[cb.parentElement.dataset.k]; set(it.k, cb.dataset.c); changed(it); repaint(); return; }
      const back = e.target.closest("[data-back]");
      if (back) { const it = ITEM[back.dataset.back]; if (it) { set(it.k, clone(defOf(it.k))); changed(it); repaint(); } return; }
      const bx = e.target.closest("[data-box]");
      if (bx) { const it = ITEM[bx.dataset.box]; if (it && it.click) { it.click(e, bx); } }
    });
    el.addEventListener("input", e => {
      const t = e.target, k = t.dataset.k, it = k && ITEM[k]; if (!it) return;
      if (it.type === "rng") { set(k, +t.value); const val = t.nextElementSibling; if (val) val.textContent = it.fmt ? it.fmt(+t.value) : t.value; changed(it); }
      else if (it.type === "col" && t.type === "color") { set(k, t.value.toUpperCase()); changed(it); $$(`.st-colors[data-k="${k}"] button`, el).forEach(b => b.classList.toggle("on", b.dataset.c === get(k))); }
    });
    el.addEventListener("change", e => {
      const t = e.target, k = t.dataset.k, it = k && ITEM[k]; if (!it) return;
      if (it.type === "tog") { set(k, t.checked); changed(it); repaint(); }
      else if (it.type === "col" && t.type === "color") repaint();
      else if (it.change) it.change(e);
    });
  }

  // ---------------------------------------------------------------- custom controls
  const SW = (k, [l, d, n, tex], on) => {
    const [tl, td] = tex ? texOf(tex) : ["none", "none"];
    return `<button data-box="board" data-v="${k}" class="${on ? "on" : ""}" title="${esc(n)}"><span class="sw4" style="--l:${l};--d:${d};--tl:${tl};--td:${td}"><i></i><i></i><i></i><i></i>${k === "custom" ? "<em>+</em>" : ""}</span>${esc(n)}</button>`;
  };
  const boardPicker = box("board", "Board", () => `<div class="st-sw">${Object.entries(T.BOARDS).map(([k, v]) => SW(k, v, S.board === k)).join("")}${SW("custom", [S.boardL, S.boardD, "Your colours", ""], S.board === "custom")}</div>`,
    null, { wide: true, keys: ["board"], on: "board", click: (e, b) => { S.board = b.dataset.v; changed(boardPicker); repaint(); } });
  const piecePicker = box("pieces", "Piece set", () => (setTimeout(() => T.emit("setsShown")), "") + `<div class="st-pcs">${Object.entries(T.PIECESETS).map(([k, n]) => `<button data-box="pieces" data-v="${k}" class="${S.pieces === k ? "on" : ""}" title="${esc(n)}"><span><svg viewBox="0 0 45 45"><use href="#${k}-wN"/></svg><svg viewBox="0 0 45 45"><use href="#${k}-bQ"/></svg></span><b>${esc(n)}</b></button>`).join("")}</div>`,
    null, { wide: true, keys: ["pieces"], on: "pieces", click: (e, b) => { S.pieces = b.dataset.v; changed(piecePicker); repaint(); } });
  const customColours = box("boardCustom", "Your board colours", () => `<label class="st-row"><span>Light squares</span><input type="color" data-box="boardCustom" data-side="L" value="${S.boardL}"></label><label class="st-row"><span>Dark squares</span><input type="color" data-box="boardCustom" data-side="D" value="${S.boardD}"></label>`,
    null, { keys: ["boardL", "boardD"], on: "board", show: () => S.board === "custom", help: "Pick any two colours." });
  customColours.input = true;
  const bgImage = box("bgImage", "Your picture", () => `<label class="btn small"><input type="file" accept="image/*" data-box="bgImage" hidden>${localStorage.getItem(BGKEY) ? "Change picture" : "Choose a picture"}</label>` +
      (localStorage.getItem(BGKEY) ? '<button class="btn small" data-box="bgImage" data-act="clear">Remove</button>' : ""),
    null, { keys: [], show: () => S.bg === "image", help: "Stored in this browser only, scaled down to 1920 px.",
      click: (e, b) => { if (b.dataset.act === "clear") { try { localStorage.removeItem(BGKEY); } catch (x) { /* */ } S.bg = "midnight"; changed(bgImage); repaint(); } } });
  // your own piece pictures: 12 files, matched to pieces by their names (wK.png, black-queen.svg, …)
  const PNAME = { k: "king", q: "queen", r: "rook", b: "bishop", n: "knight", p: "pawn" };
  function pieceOfFile(name) {
    const n = name.toLowerCase().replace(/\.[a-z0-9]+$/, "");
    let m = n.match(/(?:^|[^a-z])([wb])[-_ ]?([kqrbnp])(?:[^a-z]|$)/) || n.match(/^([wb])([kqrbnp])$/);
    if (m) return m[1] + m[2].toUpperCase();
    const col = /white|light/.test(n) ? "w" : /black|dark/.test(n) ? "b" : null;
    const t = Object.entries(PNAME).find(([, w]) => n.includes(w));
    return col && t ? col + t[0].toUpperCase() : null;
  }
  function readPiece(file) {
    return new Promise(res => {
      const r = new FileReader();
      if (file.type === "image/svg+xml" || /\.svg$/i.test(file.name)) {
        r.onload = () => res("data:image/svg+xml;base64," + btoa(unescape(encodeURIComponent(r.result)))); r.onerror = () => res(null); r.readAsText(file); return;
      }
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = () => {                     // pictures are scaled to 256 px: sharp on any board, small enough to keep
        const k = Math.min(1, 256 / Math.max(img.width, img.height)), cv = document.createElement("canvas");
        cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
        cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height); URL.revokeObjectURL(url); res(cv.toDataURL("image/png"));
      };
      img.onerror = () => { URL.revokeObjectURL(url); res(null); };
      img.src = url;
    });
  }
  async function uploadPieces(files) {
    const map = { ...(TabulaPieces.custom() || {}) }, unknown = [];
    for (const f of files) {
      const id = pieceOfFile(f.name);
      if (!id) { unknown.push(f.name); continue; }
      const data = await readPiece(f); if (data) map[id] = data;
    }
    if (!TabulaPieces.setCustom(map)) { T.toast("Those pictures are too big for the browser's storage. Try smaller files.", 3200); return; }
    T.apply.defs(); S.pieces = "custom"; T.save(); T.apply.pieces();
    const have = Object.keys(map).length;
    T.toast(unknown.length ? `Could not tell which piece ${unknown.length === 1 ? "this is" : "these are"}: ${unknown.slice(0, 3).join(", ")}. Name files like wK.png or black-queen.svg.`
      : have < 12 ? `${have} of 12 pieces loaded. The missing ones show faded.` : "Your own set is ready", 3600);
    repaint();
  }
  const ownSet = box("ownSet", "Your own set", () => {
    const c = TabulaPieces.custom() || {};
    const cells = ["w", "b"].flatMap(col => ["K", "Q", "R", "B", "N", "P"].map(k => `<span class="own${c[col + k] ? " has" : ""}" title="${col === "w" ? "White" : "Black"} ${PNAME[k.toLowerCase()]}: ${col}${k}">` +
      (c[col + k] ? `<img src="${c[col + k]}" alt="">` : `${col}${k}`) + "</span>")).join("");
    return `<div class="ownset">${cells}</div><div class="st-row"><label class="btn small primary"><input type="file" multiple accept="image/png,image/svg+xml,image/webp,image/jpeg" data-box="ownSet" hidden>Upload pictures…</label>` +
      (Object.keys(c).length ? `<button class="btn small" data-box="ownSet" data-act="use">Use this set</button><button class="btn small danger" data-box="ownSet" data-act="clear">Remove</button>` : "") + `</div>`;
  }, null, { wide: true, keys: [], help: "12 pictures, one per piece, named like wK.png, bQ.svg or white-knight.png. PNG with a transparent background or SVG looks best.",
    click: (e, b) => {
      if (b.dataset.act === "use") { S.pieces = "custom"; T.save(); T.apply.pieces(); repaint(); }
      else if (b.dataset.act === "clear") { TabulaPieces.setCustom(null); if (S.pieces === "custom") S.pieces = "tabula"; T.save(); T.apply.defs(); T.apply.pieces(); repaint(); }
    } });
  const soundEvents = [["move", "Move"], ["capture", "Capture"], ["castle", "Castling"], ["check", "Check"], ["promote", "Promotion"], ["premove", "Premove"], ["illegal", "Illegal move"],
                       ["low", "Low time"], ["start", "Game start"], ["end", "Game end"], ["brilliant", "Brilliant move"], ["great", "Great move"], ["notify", "Notifications"]];
  const soundChecks = box("snd", "Which sounds", () => `<div class="st-checks">${soundEvents.map(([k, l]) => `<label><input type="checkbox" data-box="snd" data-ev="${k}" ${S.snd[k] !== false ? "checked" : ""}>${l}<button class="test" data-box="snd" data-test="${k}" title="Play it">▶</button></label>`).join("")}</div>`,
    null, { wide: true, keys: ["snd"], click: (e, b) => { if (b.dataset.test) { e.preventDefault(); T.sound(b.dataset.test, true); } } });
  const sxStudioBox = box("sxStudio", "Sound studio", () => `<div class="st-row"><button class="btn small primary" data-box="sxStudio">Open the Sound studio</button></div>`, null,
    { wide: true, keys: ["sx"], help: "Every sound's volume, pitch, tone, variety, piece weight, stereo, your opponent's moves, a room, a ticking clock, presets.",
      click: (e, b) => { e.preventDefault(); if (T.soundStudio) T.soundStudio.open(); } });
  // Maia on the analysis board: with the engines, alone, or off (the same as the chip on the analysis board)
  // ---------------------------------------------------------------- the AI commentator (engine/champion.py, through Ollama)
  let chSt = null, chBusy = false, chTry = null, chPoll = 0;
  const chCfg = () => ({ online: S.champOnline !== false, local: S.champLocal !== false, url: S.champUrl || "", model: S.champModel || "auto", name: S.champName || "", len: S.champLen || "normal", you: S.champYou !== false });
  function chFetch(force) {
    if (chBusy && !force) return;
    chBusy = true;
    fetch(`/api/champion/status?url=${encodeURIComponent(S.champUrl || "")}${force ? "&force=1" : ""}`).then(r => r.json())
      .catch(() => ({ ok: false, models: [], error: "Tabula's server did not answer (restart serve.bat after an update)" }))
      .then(j => {
        chSt = j; chBusy = false; repaint();
        const pulling = Object.values(j.pulls || {}).some(p => !p.finished);
        clearTimeout(chPoll); if (pulling) chPoll = setTimeout(() => chFetch(true), 1500);
      });
  }
  const gb = n => (n / 1e9).toFixed(1) + " GB";
  const restFor = sec => (sec >= 3600 ? `${Math.round(sec / 3600)} h` : sec >= 60 ? `${Math.round(sec / 60)} min` : `${sec} s`);
  const champBox = box("champSetup", "The AI commentator", () => {
    if (!chSt) { chFetch(); return `<p class="st-vb-state">Looking for the commentator…</p>`; }
    const k = chSt, pool = k.pool || { providers: {}, order: [] }, models = k.models || [], have = new Set(models.map(m => m.name));
    const nKeys = Object.values(pool.providers).reduce((n, p) => n + p.keys.length, 0);
    const order = pool.order || [];
    const head = nKeys
      ? (order.length ? `Online: ${nKeys} key${nKeys > 1 ? "s" : ""}. The next remark goes to <b>${esc(order[0][1])}</b> (${esc(order[0][0])})` +
          (order.length > 1 ? `, then ${order.slice(1, 3).map(o => esc(o[1])).join(", ")} if that one is busy.` : ".")
        : `Every online key is resting after its free limit. ${k.ok && models.length ? "The model on this computer fills in." : "Sam and Riley fill in."}`)
      : `No online keys yet. Add free keys below (more providers and more keys means it never runs out); each remark goes to the best model that is free at that moment, by itself.`;
    const last = pool.last && pool.last.model ? `<p class="st-note">Last remark: ${esc(pool.last.label)} · ${esc(pool.last.model)}, ${pool.last.secs} s.</p>` : "";
    const rows = Object.entries(pool.providers).map(([id, p]) => {
      const keysHtml = p.keys.map(x => `<span class="st-chkey ${x.state}" title="${esc(x.why || (x.models || []).join(", "))}">${esc(x.key)} · ${x.state === "ready" ? esc(x.best || "ready") : x.state === "resting" ? `resting ${restFor(x.until)}` : "refused"}` +
        `<button class="lnk" data-box="champSetup" data-act="delkey" data-p="${id}" data-i="${x.i}" aria-label="Remove this key">×</button></span>`).join("");
      return `<div class="st-chprov"><div class="st-chph"><b>${esc(p.label)}</b><span>${esc(p.note)}</span></div>` +
        `<div class="st-chkeys">${keysHtml}</div>` +
        `<div class="st-row"><input type="password" data-k="champSetup" data-f="key" data-p="${id}" placeholder="Paste a key (several: one per line)" autocomplete="off" spellcheck="false" aria-label="${esc(p.label)} key">` +
        `<button class="btn small${p.keys.length ? "" : " primary"}" data-box="champSetup" data-act="addkey" data-p="${id}">Add</button></div>` +
        `<p class="st-note">Free key: ${esc(p.get)}</p></div>`;
    }).join("");
    let local = "";
    if (S.champLocal !== false) {
      const state = k.ok ? (models.length ? `Ollama is running (${esc(S.champModel && S.champModel !== "auto" ? S.champModel : k.model || "?")}): it answers only when no online key can.` : "Ollama is running, but has no model yet.")
                         : `${esc(k.error || "Ollama was not found")}.`;
      const opts = `<option value="auto"${(S.champModel || "auto") === "auto" ? " selected" : ""}>Best one I have${k.model ? ` (${esc(k.model)})` : ""}</option>` +
        models.map(m => `<option value="${esc(m.name)}"${S.champModel === m.name ? " selected" : ""}>${esc(m.name)}${m.size ? ` · ${gb(m.size)}` : ""}</option>`).join("");
      local = `<details class="st-chlocal"><summary>This computer (Ollama), the last resort</summary><p class="st-note">${state}</p>` +
        `<div class="st-row"><input type="text" data-k="champSetup" data-f="url" value="${esc(S.champUrl || "")}" placeholder="http://127.0.0.1:11434" aria-label="Ollama address" spellcheck="false">` +
        `<button class="btn small" data-box="champSetup" data-act="check">Check again</button></div>` +
        (k.ok && models.length ? `<div class="st-row"><label>Model</label><select data-k="champSetup" data-f="model" aria-label="Model">${opts}</select></div>` : "") + `</details>`;
    }
    const tried = chTry ? (chTry.busy ? `<p class="st-note">Thinking about the position on the board…</p>` : chTry.error ? `<p class="st-note">${esc(chTry.error)}</p>`
      : `<blockquote class="st-chq">${esc(chTry.text)}<small>${esc(chTry.model)}, ${chTry.secs} s${chTry.note ? ` (${esc(chTry.note)})` : ""}</small></blockquote>`) : "";
    return `<div class="st-ch"><p class="st-vb-state ${nKeys && order.length ? "ok" : "off"}" role="status">${head}</p>${last}` +
      `<div class="st-row"><button class="btn small primary" data-box="champSetup" data-act="try" ${chTry && chTry.busy ? "disabled" : ""}>Ask about the position on the board</button>` +
      `<button class="btn small" data-box="champSetup" data-act="check">Refresh</button></div>${tried}` +
      `<div class="st-chlist">${rows}</div>${local}` +
      `<div class="st-row"><label>Name</label><input type="text" data-k="champSetup" data-f="name" value="${esc(S.champName || "")}" placeholder="The Champion" maxlength="30" aria-label="The commentator's name"></div>` +
      `<p class="st-note">To write a remark, the game's moves, the engine's lines and the players' names go to the provider answering it. Keys stay on this computer.</p></div>`;
  }, null, { wide: true, keys: ["champUrl", "champModel", "champName"], kw: "ai llm ollama groq gemini openrouter cerebras github mistral sambanova nvidia api key keys free online local model commentator champion grandmaster qwen llama personalised natural",
    show: () => S.booth !== "off" && (S.boothBrain || "ai") === "ai",
    help: "A language model writes every remark fresh (a free online one, or one on this computer), from this game's facts: the players and their styles, the standings, the moves, Stockfish's view and main line, the clock. A remark that names a move not in those facts is thrown away. Runs offline; a remark takes a few seconds, more on a modest laptop.",
    change: e => {
      const t = e.target, f = t.dataset.f, v = t.value.trim();
      if (f === "url") { if (v && !/^https?:\/\/[^\s/]+$/i.test(v.replace(/\/+$/, ""))) { T.toast("An address like http://127.0.0.1:11434", 2200); return; } S.champUrl = v.replace(/\/+$/, ""); chFetch(true); }
      else if (f === "model") S.champModel = v || "auto";
      else if (f === "key") return;
      else if (f === "name") S.champName = v.slice(0, 30);
      else return;
      T.save(); T.emit("settings", "champ"); repaint();
    },
    click: (e, b) => {
      const act = b.dataset.act;
      const keyFor = (prov, key) => fetch("/api/champion/key", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider: prov, key }) })
        .then(r => r.json()).catch(() => ({ error: "Tabula's server did not answer (restart serve.bat after an update)" }));
      if (act === "addkey") {
        const p = b.dataset.p, inp = sheet.body.querySelector(`[data-k="champSetup"][data-f="key"][data-p="${p}"]`), key = inp ? inp.value.trim() : "";
        if (!key) { T.toast("Paste the key into the box first", 2000); return; }
        b.disabled = true; b.textContent = "Checking…";
        fetch("/api/champion/key", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider: p, key }) })
          .then(r => r.json()).catch(() => ({ error: "Tabula's server did not answer (restart serve.bat after an update)" }))
          .then(j => {
            if (j.error) { T.toast(j.error, 4500); b.disabled = false; b.textContent = "Add"; return; }
            T.toast(`${j.added} key${j.added === 1 ? "" : "s"} added${j.errors && j.errors.length ? ` (${j.errors.length} refused: ${j.errors[0]})` : ""}`, 3200); chFetch(true);
          });
      } else if (act === "delkey") {
        fetch("/api/champion/key", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider: b.dataset.p, remove: +b.dataset.i }) })
          .then(() => { T.toast("Key removed", 1500); chFetch(true); });
      }
      else if (act === "check") { chSt = null; chFetch(true); repaint(); }
      else if (act === "pull") {
        fetch("/api/champion/pull", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: S.champUrl || "", model: b.dataset.m }) })
          .then(r => r.json()).then(() => { T.toast("Downloading in Ollama. You can keep playing.", 2600); chFetch(true); }).catch(() => T.toast("Could not start the download", 2200));
      } else if (act === "try") {
        chTry = { busy: true }; repaint();
        fetch("/api/champion/try", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fen: T.fenAt(T.livePly()), ai: chCfg() }) })
          .then(r => r.json()).then(j => {
            chTry = j.error ? { error: j.error } : j; repaint();
            if (j.text) {
              const V = TVo(), vol = Math.max(0, Math.min(1, (S.boothVolume ?? 100) / 100));
              const browser = () => { try { const u = new SpeechSynthesisUtterance(j.text); u.volume = vol; u.rate = 0.97; speechSynthesis.cancel(); speechSynthesis.speak(u); } catch (err) { /* ignore */ } };
              if (V && V.natural()) V.audioFor({ text: j.text, voice: V.voiceFor("champ"), speed: 0.97, role: "champ", mood: "calm" }).then(url => V.play(url, vol)).catch(() => browser()); else browser();
            }
          }).catch(() => { chTry = { error: "Tabula's server did not answer" }; repaint(); });
      }
    } });
  // ---------------------------------------------------------------- Voices: Voicebox (static/voicebox.js) or the computer's own
  const TVo = () => window.TabulaVoice;
  if (TVo()) { TVo().useSettings(S); TVo().onStatus(() => repaint()); }
  const ROLES = [["voiceSam", "Sam (commentator)", "sam", "And that is a quiet move, but it gets the knight ready to jump to f5."],
    ["voiceRiley", "Riley (commentator)", "riley", "Oh, what a blunder! The queen is just hanging there!"],
    ["voiceMoves", "Reading moves aloud", "moves", "Knight takes f3, check."],
    ["voiceChamp", "The AI champion", "champ", "A quiet move, but the knight is heading for f5, and from there it will bother the king all game."],
    ["voicePieces", "Piece voices", "piece", "I am a knight, and I love a good fork."]];
  let netPoll = 0;
  const netBox = box("netVoices", "Online voices", () => {
    const V = TVo(), k = V && V.known, c = (k && k.cloud) || null;
    if (V && !k) V.status();
    if (!c) return `<p class="st-vb-state">Looking for the online voices…</p>`;
    const rest = kind => (c.resting && c.resting[kind] || []).length;
    const edge = c.edge ? `<p class="st-vb-state ok" role="status">Microsoft's voices are ready: free, no key, no daily limit.</p>`
      : c.installing ? `<p class="st-vb-state" role="status">Installing Microsoft's voices (edge-tts)…</p>`
      : `<p class="st-vb-state off" role="status">Microsoft's voices are not installed yet. One click adds them (the edge-tts package, about 1 MB, into Tabula's Python).${c.installError ? ` Last try: ${esc(c.installError)}` : ""}</p>` +
        `<div class="st-row"><button class="btn small primary" data-box="netVoices" data-act="install">Install</button></div>`;
    const prem = (name, n, kind, sel) => n
      ? `<div class="st-row"><label>${name}</label><select data-k="netVoices" data-f="${kind === "groq" ? "voiceGroq" : "voiceGemini"}" aria-label="${name} voice">${sel}</select>` +
        `<button class="btn small" data-box="netVoices" data-act="try" data-kind="${kind}">Try</button></div>` +
        `<p class="st-note">${n} key${n > 1 ? "s" : ""} from the AI commentator${rest(kind) ? `; ${rest(kind)} resting after the free limit` : ""}.</p>`
      : `<p class="st-note">${name}: add a ${kind === "groq" ? "Groq" : "Gemini"} key in Commentary, The AI commentator, and it speaks for the champion too.</p>`;
    const opts = (list, cur) => list.map(v => `<option value="${esc(v.id.split(":")[1])}"${v.id.split(":")[1] === cur ? " selected" : ""}>${esc(v.name)} (${esc(v.gender)}${v.style ? ", " + esc(v.style) : ""})</option>`).join("");
    return `<div class="st-vb">${edge}` +
      prem("Orpheus (Groq)", c.groq, "groq", opts(c.voices.groq, S.voiceGroq || "troy")) +
      prem("Gemini", c.gemini, "gemini", opts(c.voices.gemini, S.voiceGemini || "Charon")) + `</div>`;
  }, null, { wide: true, keys: ["voiceGroq", "voiceGemini"], kw: "online voices edge microsoft neural cloud groq orpheus gemini install natural free",
    show: () => S.voiceEngine !== "browser" && S.voiceEngine !== "voicebox",
    help: "Microsoft's voices read everything (they are the ones Edge reads pages aloud with). Orpheus and Gemini sound even more human but have small free limits, so they speak only for the AI champion while the limits last, then Microsoft's voices take over by themselves.",
    change: e => { const t = e.target, f = t.dataset.f; if (f !== "voiceGroq" && f !== "voiceGemini") return; S[f] = t.value; T.save(); T.emit("settings", f); },
    click: (e, b) => {
      const V = TVo(); if (!V) return;
      if (b.dataset.act === "install") {
        b.disabled = true; b.textContent = "Installing…";
        fetch("/api/voice/install", { method: "POST" }).then(r => r.json()).catch(() => ({})).then(() => {
          clearInterval(netPoll);
          let n = 0;
          netPoll = setInterval(() => {
            V.status(true).then(j => {
              const c = j && j.cloud || {};
              if (c.edge || !c.installing || ++n > 150) { clearInterval(netPoll); repaint(); if (c.edge) T.toast("Microsoft's voices are installed", 2200); else if (c.installError) T.toast(c.installError, 5000); }
            });
          }, 2000);
          repaint();
        });
      } else if (b.dataset.act === "try") {
        const kind = b.dataset.kind, voice = kind === "groq" ? "groq:" + (S.voiceGroq || "troy") : "gemini:" + (S.voiceGemini || "Charon");
        b.disabled = true; b.textContent = "…";
        V.audioFor({ text: "Knight to f5! Now that is a move with real menace: the king suddenly looks very lonely.", voice, speed: 1, mood: "excited" })
          .then(url => V.play(url, Math.max(0, Math.min(1, (S.boothVolume ?? 100) / 100))).done)
          .catch(err => T.toast(String(err.message || err), 5000))
          .finally(() => { b.disabled = false; b.textContent = "Try"; });
      }
    } });
  const vbBox = box("vbStatus", "Voicebox", () => {
    const V = TVo(), k = V && V.known;
    if (V && !k) V.status();
    const line = !V ? "Not loaded." : !k ? "Looking for Voicebox…"
      : k.ok ? `Connected at ${esc(k.url)}: ${k.voices.length} voices.` : `${esc(k.error || "Not found")} (${esc(k.url || "")}). ${S.voiceEngine === "voicebox" ? "Until it is, the computer's own voices speak." : "Until it is, the online voices speak."}`;
    return `<div class="st-vb"><p class="st-vb-state ${k && k.ok ? "ok" : "off"}" role="status">${line}</p>` +
      `<div class="st-row"><input type="text" data-k="vbStatus" value="${esc(S.voiceboxUrl || "")}" placeholder="http://127.0.0.1:17493" aria-label="Voicebox address" spellcheck="false">` +
      `<button class="btn small" data-box="vbStatus" data-act="check">Check again</button></div></div>`;
  }, null, { wide: true, keys: ["voiceboxUrl"], kw: "voicebox natural voice kokoro qwen tts address port local",
    help: "Voicebox is a free voice studio that runs on this computer (voicebox.sh). Install it, start it, and download the Kokoro model in Voicebox, Models (82 MB). Voices you clone or design in Voicebox appear here as well.",
    show: () => S.voiceEngine !== "browser" && S.voiceEngine !== "online",
    change: e => { const v = e.target.value.trim(); if (v && !/^https?:\/\/[^\s/]+$/i.test(v.replace(/\/+$/, ""))) { T.toast("An address like http://127.0.0.1:17493", 2200); return; }
      S.voiceboxUrl = v.replace(/\/+$/, ""); T.save(); T.emit("settings", "voiceboxUrl"); if (TVo()) TVo().status(true); },
    click: () => { if (TVo()) TVo().status(true); repaint(); } });
  function netOptions(cur, piece, nearest) {
    const k = TVo() && TVo().known, list = (k && k.cloud && k.cloud.voices && k.cloud.voices.edge) || [];
    let h = `<option value="auto"${!cur || cur === "auto" ? " selected" : ""}>${piece ? "A different voice for each piece" : `The nearest to the Voicebox voice${nearest ? ` (${esc(nearest)})` : ""}`}</option>`;
    const accents = [...new Set(list.map(v => v.accent))];
    for (const a of accents) h += `<optgroup label="${esc(a)}">${list.filter(v => v.accent === a).map(v => `<option value="${esc(v.id)}"${v.id === cur ? " selected" : ""}>${esc(v.name)} (${esc(v.gender)})</option>`).join("")}</optgroup>`;
    if (cur && cur !== "auto" && !list.some(v => v.id === cur)) h = `<option value="${esc(cur)}" selected>${esc(cur)}</option>` + h;
    return h;
  }
  const netName = id => { const k = TVo() && TVo().known, v = ((k && k.cloud && k.cloud.voices && k.cloud.voices.edge) || []).find(x => x.id === id); return v ? `${v.name}, ${v.accent}` : String(id || "").replace(/^edge:|Neural$/g, ""); };
  function voiceOptions(cur, piece) {
    if (TVo() && TVo().mode() === "online") return netOptions(cur, piece);
    const k = TVo() && TVo().known, list = (k && k.ok ? k.voices : []);
    const mine = list.filter(v => v.source === "profile"), presets = list.filter(v => v.source !== "profile" && (!v.language || /^en/i.test(v.language)));
    const label = v => `${v.name}${v.gender ? ` (${v.gender}${v.engine ? ", " + v.engine : ""})` : v.engine ? ` (${v.engine})` : ""}`;
    const o = v => `<option value="${esc(v.id)}"${v.id === cur ? " selected" : ""}>${esc(label(v))}</option>`;
    let h = piece ? `<option value="auto"${cur === "auto" ? " selected" : ""}>A different voice for each piece</option>` : "";
    if (mine.length) h += `<optgroup label="Your Voicebox voices">${mine.map(o).join("")}</optgroup>`;
    const engines = [...new Set(presets.map(v => v.engine || "other"))];
    for (const en of engines) h += `<optgroup label="${esc(en)}">${presets.filter(v => (v.engine || "other") === en).map(o).join("")}</optgroup>`;
    if (cur && cur !== "auto" && !list.some(v => v.id === cur)) h = `<option value="${esc(cur)}" selected>${esc(cur)}</option>` + h;
    return h;
  }
  const roleItem = (V, role, text) => ({ text, voice: role === "piece" ? V.voiceFor("piece", "n") : V.voiceFor(role), speed: 1, mood: role === "riley" ? "excited" : "calm" });
  const vbRoles = box("vbRoles", "Who speaks in which voice", () => (setTimeout(() => { const V = TVo(); if (V) warm(ROLES.map(r => roleItem(V, r[2], r[3]))); }, 200), "") + `<div class="st-vbroles">${ROLES.map(([k, l, role]) => {
      const V = TVo(), net = V && V.mode() === "online", kk = net ? k + "Net" : k;
      const opts = net ? netOptions(S[kk] || "auto", k === "voicePieces", k === "voicePieces" ? "" : netName(V.edgeOf(S[k] || V.DEF[k])))
        : voiceOptions(S[k] || (V && V.DEF[k]), k === "voicePieces");
      return `<label>${esc(l)}</label><select data-k="vbRoles" data-role="${kk}" aria-label="${esc(l)}">${opts}</select>` +
      `<button class="btn small" data-box="vbRoles" data-test="${role}" data-k2="${k}">Try</button>`; }).join("")}</div>`,
    null, { wide: true, keys: ROLES.map(r => r[0]), kw: "sam riley commentator piece voices read moves aloud test try",
      show: () => S.voiceEngine !== "browser",
      help: "With Voicebox: its presets (Kokoro is quick on any computer; Qwen sounds richer but needs a strong computer), or a voice you cloned. With online voices: Microsoft's voices, by accent; each part starts with the one nearest to its Voicebox voice.",
      change: e => { const t = e.target, k = t.dataset.role; if (!k) return; S[k] = t.value; T.save(); T.emit("settings", k); },
      click: (e, b) => {
        const V = TVo(), role = b.dataset.test, r = ROLES.find(x => x[2] === role); if (!V || !r) return;
        const voice = role === "piece" ? V.voiceFor("piece", "n") : V.voiceFor(role);
        b.disabled = true; b.textContent = "…";
        V.audioFor({ ...roleItem(V, role, r[3]), role })
          .then(url => { const by = V.usedBy(url); if (by && /^(groq|gemini):/.test(by)) T.toast(`Spoken by ${by.startsWith("groq") ? "Orpheus (Groq)" : "Gemini"}: ${by.split(":")[1]}`, 2200); return V.play(url, Math.max(0, Math.min(1, (S.boothVolume ?? 100) / 100))).done; })
          .catch(err => T.toast(`${V.mode() === "online" ? "Online voices" : "Voicebox"}: ${err.message || err}`, 4200))
          .finally(() => { b.disabled = false; b.textContent = "Try"; });
      } });

  // Voice profiles per bot: each bot reads its own moves in a voice of its own
  const BV_LINE = "Knight takes f 3, check.";
  let bvPlay = null, bvSay = "";
  // Voicebox needs a few seconds to make a line the first time (and to fetch a voice it has not used yet), so the
  // sample lines are made in the background as soon as this part of Settings is shown: Hear and Try then play at once.
  let warmQ = [], warmBusy = false;
  const warmed = new Set();
  function warm(items) {
    const V = TVo();
    if (!V || !V.natural() || S.voicePrep === false || !V.usable()) return;
    for (const it of items) { const k = JSON.stringify(it); if (!warmed.has(k)) { warmed.add(k); warmQ.push(it); } }
    if (warmBusy) return;
    warmBusy = true;
    const next = () => {
      const it = warmQ.shift();
      if (!it || sheet.wrap.hidden) { warmBusy = false; if (it) { warmed.delete(JSON.stringify(it)); warmQ.unshift(it); } return; }
      V.audioFor(it).catch(() => {}).then(() => setTimeout(next, 50));
    };
    next();
  }
  const hearItem = (V, n) => { const p = V.botProfile(n); return { text: `${n} here. ${BV_LINE}`, voice: p.voice, speed: 1.05 * p.speed }; };
  const botVoicesBox = box("botVoices", "Each bot's voice", () => {
    const V = TVo(); if (!V || !V.botProfile) return `<p class="st-vb-state off">Voices are not loaded.</p>`;
    setTimeout(() => warm(V.BOT_NAMES.map(n => hearItem(V, n))), 300);
    const names = [...new Set([...V.BOT_NAMES, ...Object.values(T.LEVELS || {}).map(l => l && l.name).filter(Boolean)])];
    const picks = S.voiceBotPick || {}, seed = +S.voiceBotSeed || 0, k = V.known;
    const rows = names.map(n => {
      const p = V.botProfile(n), mine = picks[n] && picks[n] !== "auto", cur = mine ? picks[n] : "auto";
      const sel = S.voiceEngine === "browser" ? "<span></span>" :
        `<select data-k="botVoices" data-bot="${esc(n)}" aria-label="Voice for ${esc(n)}"><option value="auto"${cur === "auto" ? " selected" : ""}>${seed ? "Dealt" : "Hand-picked"}: ${esc(/^edge:/.test(p.voice) ? netName(p.voice) : String(p.voice).replace(/^kokoro:/, ""))}</option>${(V.mode() === "online" ? netOptions(cur, false) : voiceOptions(cur, false)).replace(/<option value="auto"[^<]*<\/option>/, "")}</select>`;
      return `<div class="st-bvrow${bvSay === n ? " on" : ""}"><b>${esc(n)}</b>${sel}<button class="btn small" data-box="botVoices" data-act="hear" data-bot="${esc(n)}">${bvSay === n ? "…" : "Hear"}</button></div>`;
    }).join("");
    const off = (S.speakMoves || "off") === "off"
      ? `<p class="st-note">Moves are not being read aloud yet, so no bot speaks. <button class="btn small" data-box="botVoices" data-act="reading">Read the bots' moves</button></p>` : "";
    return `<div class="st-bv">${off}<div class="st-row"><button class="btn small" data-box="botVoices" data-act="shuffle">Shuffle the voices</button>` +
      `<button class="btn small" data-box="botVoices" data-act="reset">Back to the hand-picked cast</button></div>` +
      `<div class="st-bvlist">${rows}</div>${!V.usable() && S.voiceEngine !== "browser" ? `<p class="st-note">No natural voice is ready (Voicebox is not running and the online voices are not installed), so for now the computer's own voices speak, each in its own pitch.</p>` : ""}</div>`;
  }, null, { wide: true, keys: ["voiceBotPick", "voiceBotSeed"], kw: "bot voices profile each different who is playing announce moves hear shuffle cast",
    show: () => S.voiceBots !== false,
    help: "Every bot reads its moves in its own voice and pace, so you can tell who is playing by ear. Pick a voice for one bot, or shuffle them all. Shadow, which plays like you, speaks in the move reader's voice.",
    change: e => {
      const t = e.target, n = t.dataset.bot; if (!n) return;
      const m = { ...(S.voiceBotPick || {}) }; if (t.value === "auto") delete m[n]; else m[n] = t.value;
      S.voiceBotPick = m; T.save(); T.emit("settings", "voiceBotPick");
    },
    click: (e, b) => {
      const V = TVo(), act = b.dataset.act; if (!V) return;
      if (act === "shuffle") { S.voiceBotSeed = ((+S.voiceBotSeed || 0) % 24) + 1; T.save(); T.emit("settings", "voiceBotSeed"); repaint(); T.toast("Voices dealt out again", 1600); }
      else if (act === "reset") { S.voiceBotSeed = 0; S.voiceBotPick = {}; T.save(); T.emit("settings", "voiceBotSeed"); repaint(); T.toast("Back to the hand-picked cast", 1600); }
      else if (act === "reading") { S.speakMoves = "bot"; T.save(); T.emit("settings", "speakMoves"); repaint(); T.toast("The bots now read their moves", 1800); }
      else if (act === "hear") {
        const n = b.dataset.bot, p = V.botProfile(n), text = `${n} here. ${BV_LINE}`;
        if (bvPlay) { bvPlay.stop(); bvPlay = null; }
        bvSay = n; repaint();
        const done = () => { if (bvSay === n) { bvSay = ""; repaint(); } };
        const vol = Math.max(0, Math.min(1, (S.volume ?? 80) / 100));
        const browser = () => { try { const u = new SpeechSynthesisUtterance(text), en = (speechSynthesis.getVoices() || []).filter(v => /^en/i.test(v.lang));
          if (en.length > 1) u.voice = en[p.h % en.length]; u.rate = 1.05 * p.speed; u.pitch = p.pitch; u.volume = vol; u.onend = done; speechSynthesis.cancel(); speechSynthesis.speak(u); } catch (err) { done(); } };
        if (S.voiceEngine === "browser") { browser(); return; }
        V.audioFor(hearItem(V, n))
          .then(url => { bvPlay = V.play(url, vol); return bvPlay.done; })
          .catch(err => { T.toast(`Voicebox: ${err.message || err}`, 3200); browser(); return null; })
          .then(done);
      }
    } });

  // Voice check: say a line full of S sounds in each voice, measure how harsh it comes out, and tune the cleaning
  const CHECK_LINE = "Check! Her sister's rook seizes the sixth rank, a swift, sassy sacrifice.";
  let vcRes = null, vcBusy = false, vcLast = 0, vcPlay = null;
  const vcWord = sc => (sc === null ? "could not be measured" : sc >= 1.1 ? "harsh" : sc >= 0.8 ? "a little sharp" : "clean");
  const vcCheck = box("voiceCheck", "Check the sound", () => {
    const V = TVo();
    const rows = vcRes ? vcRes.map((r, i) => `<div class="st-vcrow"><b>${esc(r.label)}</b><span class="vc-bar" title="Harshness ${r.score === null ? "?" : r.score}"><i style="width:${Math.min(100, Math.round((r.score || 0) / 1.6 * 100))}%"></i></span>` +
      `<em class="${r.score !== null && r.score >= 1.1 ? "bad" : r.score !== null && r.score >= 0.8 ? "mid" : "good"}">${vcWord(r.score)}</em>` +
      `<button class="btn small" data-box="voiceCheck" data-act="play" data-i="${i}">Hear it</button></div>`).join("") : "";
    const lv = V && vcRes && vcRes[vcLast] ? V.levelFor(vcRes[vcLast].url) : "";
    return `<div class="st-vc"><div class="st-row"><button class="btn small primary" data-box="voiceCheck" data-act="check" ${vcBusy ? "disabled" : ""}>${vcBusy ? "Checking…" : vcRes ? "Check again" : "Check my voices"}</button>` +
      `<button class="btn small" data-box="voiceCheck" data-act="harsh" title="Clean up more">Sounds harsh</button>` +
      `<button class="btn small" data-box="voiceCheck" data-act="dull" title="Clean up less">Sounds dull</button>` +
      `<button class="btn small" data-box="voiceCheck" data-act="reset">Reset</button></div>` + rows +
      (lv ? `<p class="tip">The last line you heard was cleaned at: <b>${lv === "off" ? "no cleaning" : lv}</b>.</p>` : "") + `</div>`;
  }, null, { wide: true, keys: ["voiceClean", "voiceCleanBias", "voiceLimit"], kw: "check test voice sound quality harsh distort scratchy tune auto measure sibilant",
    show: () => S.voiceEngine !== "browser",
    help: "Says a line full of S sounds in each of your voices, measures how harsh it comes out, and tells you. 'Sounds harsh' and 'Sounds dull' nudge the cleaning (in Auto, how early it steps in) and say the line again.",
    click: async (e, b) => {
      const V = TVo(); if (!V) return;
      const act = b.dataset.act, order = ["off", "gentle", "strong"];
      const say = async i => {
        const r = vcRes && vcRes[i]; if (!r) return;
        vcLast = i; if (vcPlay) vcPlay.stop();
        vcPlay = V.play(r.url, Math.max(0, Math.min(1, (S.boothVolume ?? 100) / 100)));
        repaint();
      };
      if (act === "check") {
        vcBusy = true; vcRes = []; repaint();
        const who = [["Sam", V.voiceFor("sam"), "calm"], ["Riley", V.voiceFor("riley"), "excited"], ["Reading moves", V.voiceFor("moves"), "calm"], ["A knight", V.voiceFor("piece", "n"), "calm"]];
        for (const [label, voice, mood] of who) {
          try { const url = await V.audioFor({ text: CHECK_LINE, voice, speed: 1, mood }); vcRes.push({ label, url, score: V.score(url) }); }
          catch (err) { T.toast(`Voicebox: ${err.message || err}`, 3600); break; }
          repaint();
        }
        vcBusy = false; repaint();
        if (vcRes.length) {
          const worst = Math.max(...vcRes.map(r => r.score || 0));
          T.toast(worst >= 1.1 ? "Some voices come out harsh. In Auto the cleaning handles it line by line." : worst >= 0.8 ? "A little sharp in places. Auto softens those lines." : "Your voices come out clean.", 3600);
        }
      } else if (act === "play") say(+b.dataset.i);
      else if (act === "harsh" || act === "dull") {
        const up = act === "harsh";
        if ((S.voiceClean || "auto") === "auto") S.voiceCleanBias = Math.max(-0.5, Math.min(0.5, +((+S.voiceCleanBias || 0) + (up ? -0.1 : 0.1)).toFixed(2)));
        else { const at = Math.max(0, order.indexOf(S.voiceClean)); S.voiceClean = order[Math.max(0, Math.min(2, at + (up ? 1 : -1)))]; }
        T.save(); T.emit("settings", "voiceClean"); repaint();
        if (vcRes && vcRes.length) say(vcLast); else T.toast(up ? "Cleaning up more. Check my voices to hear it." : "Cleaning up less. Check my voices to hear it.", 2600);
      } else if (act === "reset") { S.voiceClean = "auto"; S.voiceCleanBias = 0; S.voiceLimit = true; T.save(); T.emit("settings", "voiceClean"); repaint(); T.toast("Back to Auto", 1800); }
    } });

  const maiaBox = box("maiaMode", "Maia (human-like moves)", () => {
    const m = T.maiaMode ? T.maiaMode() : "both";
    return `<div class="chips">${[["both", "Maia + engines"], ["only", "Maia only"], ["off", "Maia off"]].map(([v, l]) =>
      `<button data-box="maiaMode" data-v="${v}" class="${m === v ? "on" : ""}" aria-pressed="${m === v}">${l}</button>`).join("")}</div>`;
  }, null, { keys: ["maiaOnly", "maiaOff"], kw: "maia human rating pressure future sight",
    help: "On the analysis board. Maia off: no Move for a rating, no pressure gauge, no Future sight and nothing asked of Maia; Stockfish, Mr. Brilliant and Boa only. The human-like bots still play with Maia.",
    click: (e, b) => { e.preventDefault(); if (T.setMaiaMode) T.setMaiaMode(b.dataset.v); repaint(); } });
  // Settings, Bots: a time per move for any bot, used when there is no clock
  const BOT_SECS = [0.5, 1, 2, 3, 5, 8, 10, 15, 20, 30, 60];
  const ownSpeed = L => (L.full ? (S.limit === "time" ? `${S.movetime} s` : "your nodes") : L.time ? `${L.time} s` : (L.nodes || 1) <= 1 ? "at once" : (L.nodes || 1) <= 120 ? "quick" : "short search");
  const botTimesBox = box("botTimes", "Time per move for each bot", () => {
    const rows = [];
    // the bots you can play or watch (tournament players keep the event's own pace), in the order of the bot list
    const order = [...(T.TABULA_LINE || []).slice().reverse(), ...(T.SF_LINE || []), ...(T.STYLE_LINE || []), ...(T.SIGNATURE_LINE || [])];
    T.LEVELS.forEach((L, i) => { if (L && L.custom && !order.includes(i)) order.push(i); });
    order.forEach(i => {
      const L = T.LEVELS[i];
      if (!L || !L.name) return;
      const v = S.botTimes && +S.botTimes[i] > 0 ? +S.botTimes[i] : 0;
      rows.push(`<label><span>${esc(L.name)}<i>${esc(L.custom ? "your bot" : L.tag || "")}</i></span><select data-k="botTimes" data-i="${i}" aria-label="${esc(L.name)}: time per move">` +
        `<option value="0"${v ? "" : " selected"}>Own: ${esc(ownSpeed(L))}</option>` +
        BOT_SECS.map(x => `<option value="${x}"${v === x ? " selected" : ""}>${x} s</option>`).join("") + `</select></label>`);
    });
    return `<div class="st-bottimes">${rows.join("")}</div><div class="st-row"><button class="btn small ghost" data-box="botTimes" data-clear="1">Back to their own speeds</button></div>`;
  }, null, { wide: true, keys: ["botTimes"], show: () => S.botPace !== "fixed", kw: "speed slow fast seconds per move untimed",
    help: "Used when there is no clock. With Like a person, it is the average and the bot varies around it.",
    change: e => { const t = e.target, i = t.dataset.i; if (i == null) return; S.botTimes = { ...(S.botTimes || {}) }; if (+t.value > 0) S.botTimes[i] = +t.value; else delete S.botTimes[i]; T.save(); T.emit("settings", "botTimes"); },
    click: (e, b) => { if (b.dataset.clear) { S.botTimes = {}; T.save(); T.emit("settings", "botTimes"); repaint(); } } });
  // Settings, Analysis & review: the animated move feedback, one switch per effect, and presets that set them
  const FB_FX = [
    ["fbLand", "Labels arrive their own way", "Brilliant drops in, a Blunder shakes, a Mistake tilts"],
    ["fbFlip", "Real changes of mind flip the label", "and show the way it came: ? \u2192 \u2713 \u2192 !! (small ones just swap)"],
    ["fbRing", "Ring fills as the engine grows sure", "pulses once when the label settles"],
    ["fbPiece", "The piece reacts", "glows, lifts, wobbles or shudders (never for Best or Excellent)"],
    ["fbTrail", "Trail of light along a Brilliant move", "with sparks at the end"],
    ["fbRings", "Rings from the square", "Brilliant and Great"],
    ["fbLight", "Light across the board", "a bloom for Brilliant and Great"],
    ["fbShards", "Crystal shards for a Brilliant", ""],
    ["fbCracks", "Red flash and cracks for a Blunder", "an amber flash for a Mistake"],
    ["fbBoard", "The board itself moves", "pulses for a Brilliant, jolts for a Blunder"],
    ["fbArrows", "Arrows: the punishing reply and the better move", "not during your own game"],
    ["fbEval", "Evaluation bar reacts", "a bump, and what the move gave away"],
    ["fbStreak", "Streaks of strong moves glow in the move list", "and a Brilliant after one gets a bigger banner"],
    ["fbReplay", "Click a label in the move list to replay it", ""],
    ["fbHaptic", "Vibrate on big moments", "phones and tablets"],
    ["fbGlow", "The move's square glows", "softly, in its label's colour, while you look at it"],
    ["fbAfter", "Slow-motion replay of a Brilliant or Great", "fading copies of the piece along its path"],
    ["fbParticles", "Particles", "sparkles for Great, embers for a Blunder"],
    ["fbSpot", "Spotlight on a Brilliant", "the rest of the board dims for a moment"],
    ["fbZoom", "The board leans in on a Brilliant", "a short zoom toward the square"],
    ["fbList", "The move flashes in the move list", ""],
    ["fbCard", "The verdict card slides in", ""],
    ["fbShimmer", "Brilliant and Great badges shimmer", ""],
    ["fbStreakTone", "Sounds climb during a streak", "each strong move in a row a little higher"],
  ];
  const FB_PRESETS = {
    subtle: { fbLand: true, fbFlip: true, fbRing: true, fbPiece: false, fbTrail: true, fbRings: true, fbLight: false, fbShards: false, fbCracks: false, fbBoard: false, fbArrows: true, fbEval: false, fbStreak: true, fbReplay: true, fbHaptic: false, fbGlow: true, fbAfter: false, fbParticles: false, fbSpot: false, fbZoom: false, fbList: true, fbCard: true, fbShimmer: true, fbStreakTone: false },
    normal: { fbLand: true, fbFlip: true, fbRing: true, fbPiece: true, fbTrail: true, fbRings: true, fbLight: true, fbShards: true, fbCracks: true, fbBoard: false, fbArrows: true, fbEval: true, fbStreak: true, fbReplay: true, fbHaptic: true, fbGlow: true, fbAfter: true, fbParticles: true, fbSpot: true, fbZoom: false, fbList: true, fbCard: true, fbShimmer: true, fbStreakTone: true },
    epic: { fbLand: true, fbFlip: true, fbRing: true, fbPiece: true, fbTrail: true, fbRings: true, fbLight: true, fbShards: true, fbCracks: true, fbBoard: true, fbArrows: true, fbEval: true, fbStreak: true, fbReplay: true, fbHaptic: true, fbGlow: true, fbAfter: true, fbParticles: true, fbSpot: true, fbZoom: true, fbList: true, fbCard: true, fbShimmer: true, fbStreakTone: true },
    none: Object.fromEntries(FB_FX.map(([k]) => [k, false])),
  };
  const fbIs = name => FB_FX.every(([k]) => !!S[k] === FB_PRESETS[name][k]);
  const fbPresetBox = box("fbPreset", "Effects at once", () => `<div class="chips">${[["subtle", "Subtle"], ["normal", "Normal"], ["epic", "Epic"], ["none", "All off"]].map(([v, l]) =>
    `<button data-box="fbPreset" data-v="${v}" class="${fbIs(v) ? "on" : ""}" aria-pressed="${fbIs(v)}">${l}</button>`).join("")}</div>`, null,
    { keys: FB_FX.map(([k]) => k), show: () => S.fbStyle !== "classic", kw: "animation strength intensity effects epic subtle",
      help: "Sets the switches below in one go. Subtle: the badge, its ring, the trail, rings, arrows and the quiet touches. Normal: everything but the board moving. Epic: everything.",
      click: (e, b) => { Object.assign(S, FB_PRESETS[b.dataset.v]); T.save(); T.emit("settings", "fbPreset"); repaint(); } });
  const fbEffectsBox = box("fbEffects", "Effects", () => `<div class="st-checks fb-checks">${FB_FX.map(([k, l, h]) =>
    `<label title="${esc(h)}"><input type="checkbox" data-k="fbEffects" data-fx="${k}" ${S[k] ? "checked" : ""}><span>${esc(l)}${h ? `<i>${esc(h)}</i>` : ""}</span></label>`).join("")}</div>`, null,
    { wide: true, keys: FB_FX.map(([k]) => k), show: () => S.fbStyle !== "classic", kw: "animation trail shards cracks arrows ring piece light streak replay vibrate",
      help: "Each one on or off. Light, shards, particles, the spotlight and the board moving also stay off when Graphics is set to fewer effects.",
      change: e => { const k = e.target.dataset.fx; if (!k) return; S[k] = e.target.checked; T.save(); T.emit("settings", k); repaint(); } });
  const panelChecks = box("panels", "Show in the panel", () => `<div class="st-checks">${PANELS.map(([k, l]) => `<label><input type="checkbox" data-box="panels" data-p="${k}" ${S.panels[k] !== false ? "checked" : ""}>${esc(l)}</label>`).join("")}</div>`,
    null, { wide: true, keys: ["panels"] });
  const orderBox = box("order", "Order on the Moves tab", () => {
    const order = (S.order || []).filter(k => BLOCKS[k]); for (const k of Object.keys(BLOCKS)) if (!order.includes(k)) order.push(k);
    return `<div class="st-order">${order.map((k, i) => `<div><span>${esc(BLOCKS[k][0])}</span><button data-box="order" data-k2="${k}" data-d="-1" ${i ? "" : "disabled"} aria-label="Move up">↑</button><button data-box="order" data-k2="${k}" data-d="1" ${i < order.length - 1 ? "" : "disabled"} aria-label="Move down">↓</button></div>`).join("")}</div>`;
  }, null, { keys: ["order"], help: "Top to bottom.", click: (e, b) => {
    const order = (S.order || []).filter(k => BLOCKS[k]); for (const k of Object.keys(BLOCKS)) if (!order.includes(k)) order.push(k);
    const i = order.indexOf(b.dataset.k2), j = i + +b.dataset.d; if (j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]]; S.order = order; changed(orderBox); repaint();
  } });
  let listening = null;
  const keysBox = box("keys", "Keyboard shortcuts", () => `<div class="st-keys">${Object.keys(T.KEYS).map(a => `<span>${esc(T.KEY_LABEL[a])}</span><button class="kbtn${listening === a ? " listen" : ""}" data-box="keys" data-a="${a}">${listening === a ? "Press a key…" : esc(T.keyName(T.keyFor(a)))}</button><button class="kclr" data-box="keys" data-a="${a}" data-clear="1" title="No key">✕</button>`).join("")}</div>`,
    null, { wide: true, keys: ["keys"], help: "Click a shortcut, then press the new key. Esc cancels.", click: (e, b) => {
      if (b.dataset.clear) { S.keys[b.dataset.a] = ""; changed(keysBox); repaint(); return; }
      listening = listening === b.dataset.a ? null : b.dataset.a; repaint();
    } });
  window.addEventListener("keydown", e => {
    if (!listening) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const a = listening; listening = null;
    if (e.key === "Escape") { repaint(); return; }
    if (["Shift", "Control", "Alt", "Meta", "Tab", "Enter", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) { T.toast("That key is kept for moving through the game", 1800); repaint(); return; }
    const other = T.actionFor(e.key);
    if (other && other !== a) { S.keys[other] = T.keyFor(a) || ""; T.toast(`${T.KEY_LABEL[other]} moved to ${T.keyName(T.keyFor(a)) || "no key"}`, 2200); }
    S.keys[a] = e.key; changed(keysBox); repaint();
  }, true);
  // ---------------------------------------------------------------- modes: the switches added over time, set in one click
  // (Showcase, Focus, Low power; Defaults puts every switch they touch back). Each change can be undone (undoBox).
  const FB_ALL = ["fbLand", "fbFlip", "fbRing", "fbTrail", "fbRings", "fbPiece", "fbLight", "fbShards", "fbCracks", "fbBoard", "fbArrows", "fbEval", "fbStreak",
    "fbHaptic", "fbReplay", "fbGlow", "fbAfter", "fbParticles", "fbSpot", "fbZoom", "fbList", "fbCard", "fbShimmer", "fbStreakTone"];
  const FB_LOUD = ["fbParticles", "fbShards", "fbCracks", "fbBoard", "fbLight", "fbTrail", "fbShimmer", "fbZoom", "fbGlow"];
  const ANIM_ALL = ["animDist", "animKnight", "animCastle", "animFlip", "animCheck", "animLast", "animDots", "animHover", "animPicked", "animList"];
  const all = (ks, v) => Object.fromEntries(ks.map(k => [k, v]));
  const MODES = [
    { id: "showcase", name: "Showcase", desc: "Every effect on: every part of the animated labels, the thinking decorations, every animation, 3D scenes, and bots that chat often.",
      s: { ...all(FB_ALL, true), fbStyle: "rich", fbSound: "all", thinkRing: "orbit", ...all(["thinkBubble", "thinkBob", "thinkBar", "thinkAura", "thinkAha", "thinkCount"], true),
           ...all(ANIM_ALL, true), movePhys: true, captureFly: true, landSettle: true, movePeek: true, fx: "full", three: true, gfxBurst: true, gfxKings: true, gfxHaze: true,
           light: "pointer", chat: true, chatOften: "often", revealBanner: true, tabAlert: true, pieceShadow: true, dragGrow: true,
           ...all(["vbSlide", "vbHop", "vbLift", "vbCapFx", "vbLabelBot", "vbLines", "vbEval"], true) } },
    { id: "focus", name: "Focus", desc: "Calm and quiet: labels without the fireworks, big moments only for sounds, no bot chat or commentary, no 3D, soft sounds, a plain background and fewer panels.",
      s: { fbStyle: "rich", fbSound: "big", ...all(FB_LOUD, false), fbHaptic: false, fbStreak: false, fbStreakTone: false, fbRings: false,
           thinkRing: "classic", thinkBubble: false, thinkBob: false, thinkAura: false, thinkAha: false, animHover: false, movePhys: false, captureFly: false,
           fx: "subtle", three: false, chat: false, chatOften: "rare", booth: "off", boothVoice: false, speakMoves: "off", tabAlert: false, revealBanner: false,
           soundPack: "soft", light: "fixed", bg: "plain", panels: { liveGraph: false, strip: false, threatRow: false },
           vbLift: false, vbHop: false, vbCapFx: false, vbLines: false } },
    { id: "low", name: "Low power", desc: "For a laptop on battery or an older computer: the heavy effects off, no 3D, 30 frames a second, and everything rests while the tab is hidden.",
      s: { ...all(FB_LOUD, false), thinkRing: "classic", thinkAura: false, thinkBubble: false, thinkBob: false, movePhys: false, captureFly: false, landSettle: false, animHover: false,
           fx: "subtle", three: false, gfxQuality: "low", gfxFps: "30", gfxHaze: false, gfxBurst: false, gfxKings: false, light: "fixed", pieceShadow: false,
           smooth: true, autoSmooth: true, restAway: true, restWatch: true, wakeLock: false,
           vbLift: false, vbHop: false, vbCapFx: false, vbLines: false, vbSeconds: 0.3 } },
  ];
  const MODE_KEYS = [...new Set(MODES.flatMap(m => Object.keys(m.s)))];
  MODES.push({ id: "default", name: "Defaults", desc: "Every switch the modes change, back to how Tabula comes. Nothing else changes.", s: Object.fromEntries(MODE_KEYS.map(k => [k, clone(T.DEF[k])])) });
  // how many settings a mode would change now (0: it is what you have)
  const differs = (k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.entries(v).some(([kk, vv]) => JSON.stringify((S[k] || {})[kk]) !== JSON.stringify(vv)) : JSON.stringify(S[k]) !== JSON.stringify(v));
  const changesOf = m => Object.entries(m.s).filter(([k, v]) => differs(k, v)).length;
  function useMode(id) {
    const m = MODES.find(x => x.id === id); if (!m) return;
    const n = changesOf(m);
    if (!n) { T.toast(`${m.name}: already set`, 1400); return; }
    remember(`Mode: ${m.name}`); applySettings(m.s);
    T.toast(`${m.name}: ${n} setting${n === 1 ? "" : "s"} changed (Undo in Settings, Presets and backup)`, 2400);
  }
  // ---------------------------------------------------------------- how much graphics: one choice for all of it (GFX in app.js)
  const GFX = T.GFX, GFX_KEYS = Object.keys(GFX.smooth), GFX_SAY = [
    ["smooth", "Smooth", "The quickest. The board, the labels and the sounds are all here; the heavy effects rest."],
    ["balanced", "Balanced", "Labels with rings and glow, and pieces that lift and land. Fine on most laptops."],
    ["high", "High", "Particles, glass, 3D scenes and light in the air. Better with a good graphics chip."],
    ["ultra", "Ultra", "Everything at its finest, up to 120 frames a second, with the lamp following the pointer."]];
  const gfxPick = () => Object.fromEntries(GFX_KEYS.map(k => [k, S[k]]));
  const gfxNow = () => (GFX_SAY.find(([id]) => GFX_KEYS.every(k => GFX[id][k] === S[k])) || ["own"])[0];
  const gfxHtml = () => { const now = gfxNow(), list = now === "own" || S.gfxMine ? [...GFX_SAY, ["own", "My own", now === "own" ? "The switches below as you set them. Kept here if you choose a level." : "Your own mix from before."]] : GFX_SAY;
    return `<div class="gfx-levels" role="radiogroup" aria-label="How much graphics">${list.map(([id, n, d]) => `<button type="button" role="radio" aria-checked="${id === now}" class="${id === now ? "on" : ""}" data-box="gfxLevel" data-id="${id}"><b>${n}</b><span>${d}</span></button>`).join("")}</div>`; };
  function gfxUse(id) {
    const now = gfxNow(); if (id === now || (id !== "own" && !GFX[id]) || (id === "own" && !S.gfxMine)) return;
    if (now === "own") S.gfxMine = gfxPick();
    applySettings(id === "own" ? S.gfxMine : GFX[id]);
    const b = document.querySelector(`.gfx-levels [data-id="${id}"]`); if (b) b.focus({ preventScroll: true });
    T.toast(`Graphics: ${id === "own" ? "my own" : GFX_SAY.find(x => x[0] === id)[1]}`, 1400);
  }
  const gfxPaint = () => document.querySelectorAll(".gfx-levels").forEach(e => { e.outerHTML = gfxHtml(); });
  T.on("settings", k => { if (GFX_KEYS.includes(k)) gfxPaint(); });
  T.gfx = { now: gfxNow, use: gfxUse };
  if (T.gfxMoved) setTimeout(() => T.toast("Tabula is now set to run smooth. More graphics: Settings, Graphics", 5200), 3000);
  const gfxBox = box("gfxLevel", "How much graphics", gfxHtml, null, { wide: true, keys: [], kw: "level smooth balanced high ultra low quality effects performance fast lag slow fps speed preset",
    help: "One choice for every effect. Each switch can still be changed by hand afterwards, here and on the pages Animation, Thinking, Smoothness, and Analysis and review. The 3D board has its own switch on the page Board.",
    click: (e, b) => gfxUse(b.dataset.id) });

  const modesBox = box("modes", "Modes", () => `<div class="st-modes">${MODES.map(m => { const n = changesOf(m);
      return `<div class="st-mode${n ? "" : " on"}"><b>${esc(m.name)}</b><p>${esc(m.desc)}</p><span class="acts"><button class="${n ? "primary" : ""}" data-box="modes" data-id="${m.id}"${n ? "" : " disabled"}>${n ? "Use" : "In use"}</button>` +
        `<small>${n ? `changes ${n} setting${n === 1 ? "" : "s"}` : "nothing to change"}</small></span></div>`; }).join("")}</div>`,
    null, { wide: true, keys: [], kw: "showcase focus low power battery calm quiet effects all on preset mode",
      help: "Each mode sets the effect and feature switches it is about and leaves the rest (your board, pieces and bots) alone. Every switch can still be changed by hand afterwards.",
      click: (e, b) => useMode(b.dataset.id) });

  // ---------------------------------------------------------------- undo: the settings just before the last preset, mode, import or reset
  const UNDO_KEY = "tabula.settings.undo.v1";
  // (not settings: what is happening now. Never saved in a file or a preset, never brought back by one)
  const SESSION = ["halt", "brillMax", "deep"];
  const FILE_KEYS = () => Object.keys(T.DEF).filter(k => !SESSION.includes(k));
  const fullSnap = () => Object.fromEntries(FILE_KEYS().map(k => [k, clone(S[k])]));
  function remember(label) { write(UNDO_KEY, { label, at: Date.now(), s: fullSnap(), bots: T.bots ? T.bots() : undefined }); }
  function undo() {
    const u = read(UNDO_KEY, null); if (!u || !u.s) { T.toast("Nothing to undo", 1400); return; }
    const redo = /\(undone\)$/.test(u.label), base = u.label.replace(/ \(undone\)$/, "");
    const back = { label: redo ? base : `${base} (undone)`, at: Date.now(), s: fullSnap(), bots: T.bots ? T.bots() : undefined };
    applySettings(u.s);
    if (Array.isArray(u.bots) && T.setBots) T.setBots(u.bots);
    write(UNDO_KEY, back);                    // (so the undo itself can be undone)
    T.toast(redo ? `Back again: ${base}` : `Undone: ${base}`, 2000); repaint();
  }
  const ago = t => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
  const undoBox = box("undoSet", "Undo", () => { const u = read(UNDO_KEY, null);
      return u && u.s ? `<div class="st-row"><span class="st-undo">${esc(u.label)}, ${ago(u.at)}</span><button class="btn small" data-box="undoSet">${/\(undone\)$/.test(u.label) ? "Redo it" : "Undo it"}</button></div>`
                      : `<div class="st-row"><span class="st-undo muted">Nothing to undo yet. A mode, a preset, an imported file or a reset can be undone here.</span></div>`; },
    null, { wide: true, keys: [], kw: "undo revert back restore previous", help: "Puts back every setting as it was just before the last mode, preset, imported file or reset.",
      click: () => undo() });

  const presetsBox = box("presets", "Presets", () => {
    const mine = read(PKEY, []);
    const card = (p, i, own) => { const b = (p.s.board === "custom" ? [p.s.boardL, p.s.boardD] : T.BOARDS[p.s.board || S.board] || T.BOARDS.midnight);
      return `<div class="st-preset"><span class="pv4" style="--l:${b[0]};--d:${b[1]}"><i></i><i></i><i></i><i></i></span><b>${esc(p.name)}</b>` +
        `<span class="acts"><button class="primary" data-box="presets" data-act="use" data-i="${i}" data-own="${own ? 1 : 0}">Use</button>${own ? `<button data-box="presets" data-act="save" data-i="${i}" title="Save the current settings into this preset">Update</button><button class="del" data-box="presets" data-act="del" data-i="${i}">Delete</button>` : ""}</span></div>`; };
    return `<div class="st-presets">${BUILTIN.map((p, i) => card(p, i, false)).join("")}${mine.map((p, i) => card(p, i, true)).join("")}</div>` +
      `<div class="st-row" style="margin-top:8px"><input type="text" id="presetName" placeholder="Name for the current settings, e.g. Blitz nights" maxlength="40"><button class="btn small primary" data-box="presets" data-act="new">Save as a preset</button></div>`;
  }, null, { wide: true, keys: [], help: "A preset is a whole set of choices. The built-in ones change only what they are about.", click: (e, b) => {
    const mine = read(PKEY, []), i = +b.dataset.i;
    if (b.dataset.act === "use") { const p = b.dataset.own === "1" ? mine[i] : BUILTIN[i]; remember(`Preset: ${p.name}`); applySettings(p.s); T.toast(`Preset: ${p.name}`, 1600); }
    else if (b.dataset.act === "del") { mine.splice(i, 1); write(PKEY, mine); repaint(); }
    else if (b.dataset.act === "save") { mine[i].s = snapshot(); write(PKEY, mine); T.toast(`Updated ${mine[i].name}`, 1400); repaint(); }
    else if (b.dataset.act === "new") {
      const name = ($("#presetName") || {}).value; if (!name || !name.trim()) { T.toast("Give the preset a name first", 1600); return; }
      mine.push({ name: name.trim().slice(0, 40), s: snapshot() }); if (!write(PKEY, mine)) T.toast("Browser storage is full"); repaint();
    }
  } });
  let pending = null;          // a file read, waiting for Apply
  const backupBox = box("backup", "Back up and move", () => `<div class="st-row"><button class="btn small" data-box="backup" data-act="export">Export settings file</button>` +
      `<label class="btn small"><input type="file" accept="application/json,.json" data-box="backup" hidden>Import a file…</label>` +
      `<button class="btn small danger" data-box="backup" data-act="reset">Reset everything</button></div>` +
      (pending ? `<div class="st-import"><b>${esc(pending.name)}</b><p>${esc(pending.summary)}</p>` +
        `<div class="st-row"><button class="btn small primary" data-box="backup" data-act="apply">Apply</button><button class="btn small" data-box="backup" data-act="cancel">Cancel</button></div></div>` : ""),
    null, { wide: true, keys: [], help: "The file holds your settings, presets, your bots and background picture: open it on another computer with Import.", click: (e, b) => {
      if (b.dataset.act === "export") exportFile();
      else if (b.dataset.act === "apply") applyImport();
      else if (b.dataset.act === "cancel") { pending = null; repaint(); }
      else if (b.dataset.act === "reset") {
        if (b.dataset.sure) { const keep = { level: S.level, tc: S.tc, color: S.color, watchW: S.watchW, watchB: S.watchB, custom: S.custom, midnight: 1, sfEval: 1, v4: 1 };
          remember("Reset everything"); applySettings({ ...Object.fromEntries(FILE_KEYS().map(k => [k, clone(T.DEF[k])])), ...keep }); T.toast("All settings are back to their defaults (Undo above)"); }
        else { b.dataset.sure = "1"; b.textContent = "Sure? Click again"; setTimeout(() => { if (b.isConnected) { delete b.dataset.sure; b.textContent = "Reset everything"; } }, 3000); }
      }
    } });

  // ---------------------------------------------------------------- crystal materials: each sets only the glass
  const GLASS_KEYS = ["wTint", "wDepth", "wCore", "wGlow", "wIrid", "wFrost", "bTint", "bDepth", "bCore", "bGlow", "bIrid", "bFrost", "ior", "disp", "shine", "spark"];
  const MATERIALS = [
    ["Prism", "Opal glass and violet obsidian", {}],
    ["Diamond", "Colourless fire and black diamond", { wTint: "#F2F6FF", wDepth: 30, wCore: "#FFFFFF", wGlow: 8, wIrid: 6, bTint: "#2B2B33", bDepth: 140, bCore: "#4A4A5A", bGlow: 3, bIrid: 12, ior: 242, disp: 320, shine: 130, spark: 170 }],
    ["Emerald and ruby", "Green and red gemstones", { wTint: "#63D69B", wDepth: 150, wCore: "#7CFFC4", wGlow: 26, wIrid: 6, bTint: "#B0153A", bDepth: 100, bCore: "#FF2D55", bGlow: 16, bIrid: 10, ior: 158, disp: 80 }],
    ["Amber and jet", "Honey resin and polished jet", { wTint: "#FFB84D", wDepth: 130, wCore: "#FFC266", wGlow: 30, wIrid: 4, bTint: "#2A2018", bDepth: 140, bCore: "#5A3510", bGlow: 6, bIrid: 18, ior: 154, disp: 60, shine: 110 }],
    ["Ice and smoke", "Frosted ice and smoked glass", { wTint: "#D7F1FF", wDepth: 80, wCore: "#EAF8FF", wGlow: 42, wIrid: 4, wFrost: 55, bTint: "#3A4552", bDepth: 110, bCore: "#6C8AA6", bGlow: 6, bIrid: 8, bFrost: 35, ior: 131, disp: 40, shine: 80, spark: 70 }],
    ["Neon", "Glass lit from inside", { wTint: "#8FF7FF", wDepth: 50, wCore: "#5EF0FF", wGlow: 90, wIrid: 18, bTint: "#4A1050", bDepth: 70, bCore: "#FF3FD8", bGlow: 48, bIrid: 30, ior: 150, disp: 150, spark: 120 }],
    ["Rose quartz and onyx", "Soft pink stone and black onyx", { wTint: "#FFD3DF", wDepth: 110, wCore: "#FFC9D6", wGlow: 30, wIrid: 12, wFrost: 20, bTint: "#1E1A22", bDepth: 130, bCore: "#3C2A3A", bGlow: 4, bIrid: 14, ior: 154, disp: 70 }],
    ["Clear and smoke", "Plain glass, no colour, no rainbow", { wTint: "#FFFFFF", wDepth: 0, wCore: "#FFFFFF", wGlow: 12, wIrid: 0, bTint: "#2E2E2E", bDepth: 100, bCore: "#3A3A3A", bGlow: 2, bIrid: 0, disp: 0 }],
  ].map(([name, desc, v]) => ({ name, desc, v: Object.fromEntries(GLASS_KEYS.map(k => [k, k in v ? v[k] : T.DEF.px[k]])) }));
  const same = (a, b) => String(a ?? "").toUpperCase() === String(b ?? "").toUpperCase();
  const materialOn = m => GLASS_KEYS.every(k => same(S.px[k], m.v[k]));
  // several px values at once (a material, a look's piece of it): one save, one redraw, one event
  function setPx(values, label) {
    Object.assign(S.px, clone(values)); T.save(); applyLook(); T.emit("settings", "px.*"); paintPreview(); repaint();
    if (label) T.toast(label, 1400);
  }
  const gemOf = (tint, core) => `<i style="--t:${esc(hex6(tint, "#9BD1E9"))};--c:${esc(hex6(core, "#9EDBFF"))}"></i>`;
  const materialsBox = box("pxMaterial", "Material", () => `<div class="st-mats">${MATERIALS.map((m, i) => `<button data-box="pxMaterial" data-i="${i}" class="${materialOn(m) ? "on" : ""}" title="${esc(m.desc)}">` +
      `<span class="gems">${gemOf(m.v.wTint || "#9BD1E9", m.v.wCore || "#9EDBFF")}${gemOf(m.v.bTint || "#39345E", m.v.bCore || "#521FA8")}</span><b>${esc(m.name)}</b></button>`).join("")}</div>`,
    null, { wide: true, keys: GLASS_KEYS.map(k => "px." + k), help: "A starting point for the glass: every value below can still be changed.", kw: "gem gemstone diamond emerald ruby amber ice neon glass crystal",
      click: (e, b) => { const m = MATERIALS[+b.dataset.i]; if (m) setPx(m.v, `Material: ${m.name}`); } });
  const studioBox = box("studioOpen", "Customise", () => `<div class="st-row"><button class="btn small primary" data-box="studioOpen">Open Customise</button></div>`,
    null, { keys: [], help: "Every part of the Prism look in one panel, with the board still in view while you change it.", kw: "customise customize studio look design colours theme editor",
      click: () => { sheet.close(); if (T.studio) T.studio.open(); } });
  const hexOr = (k, d) => () => hex6(get(k), d);

  // ---------------------------------------------------------------- the schema
  const pct = v => v + "%", sec = v => (v < 1 ? v.toFixed(2) : v.toFixed(1)).replace(/\.?0+$/, "") + " s", ms = v => (v ? v + " ms" : "off"), times = v => v.toFixed(2).replace(/\.?0+$/, "") + "×";
  // ---------------------------------------------------------------- Brilliant: presets and a checker
  // after a Brilliant rule changes: redraw the preset row and the checker only (a slider being dragged stays put)
  function refreshBril() {
    for (const it of [brilPresetBox, brilTestBox]) $$(`[data-item="${it.id}"] .st-ctl`).forEach(el => (el.innerHTML = it.render(it)));
  }
  T.on("render", () => { if (!sheet.wrap.hidden) refreshBril(); });
  const BRIL_NOTES = {
    chesscom: "Chess.com's rules: a good piece sacrifice, the best move or very near it, not losing after it, not already winning without it, the only good move in an endgame, kinder to newer players.",
    strict: "Classic !!: only the engine's best move, a whole piece, a position at least equal, no help for lower ratings.",
    generous: "Generous: any good sacrifice counts, pawns too, even when already winning.",
    custom: "Your own mix of the rules below.",
  };
  const brilPresetBox = box("brilPreset", "Brilliant moves (!!)", () => {
    const B = T.brilliance, cur = B ? B.preset() : "chesscom";
    const chips = [["chesscom", "Chess.com"], ["strict", "Strict"], ["generous", "Generous"]].map(([k, l]) => `<button data-box="brilPreset" data-v="${k}" class="${cur === k ? "on" : ""}">${l}</button>`).join("") +
      (cur === "custom" ? `<button class="on" disabled>Custom</button>` : "");
    return `<div class="chips">${chips}</div><p class="st-note">${esc(BRIL_NOTES[cur])}</p>`;
  }, null, { wide: true, keys: [], help: "How Tabula decides that a move is Brilliant. Changing it re-judges your games at once, with no new search.",
    click: (e, b) => { const B = T.brilliance; if (!B || !b.dataset.v) return; Object.assign(S.bril, B.presets[b.dataset.v]); T.save(); B.reclassify(); T.emit("settings", "bril"); repaint(); } });
  const brilTestBox = box("brilTest", "Check a move", () => {
    const B = T.brilliance; if (!B) return "";
    const st = T.state(), k = T.livePly() - 1;
    const list = B.list();
    const listHtml = list.length ? `<p class="st-note">Brilliant in this game: ${list.map(x => `<button class="lnk" data-box="brilTest" data-k="${x.k}">${T.moveNo(x.k)}${x.color === "w" ? "." : "…"}${esc(x.san)}</button>`).join(", ")}</p>` : `<p class="st-note">No brilliant moves in this game under these rules.</p>`;
    if (k < 0) return `<p class="st-note">Play or step to a move on the board, and it is checked here against the rules above.</p>${st.hist.length ? listHtml : ""}`;
    const a = B.at(k);
    if (!a || !a.judged) return `<p class="st-note"><b>${a ? esc(a.san) : "This move"}</b> hasn't been judged yet: run a game review (or let the analysis board look at it) and it can be checked.</p>${listHtml}`;
    const rows = a.checks.map(c => `<li class="${c.ok ? "ok" : "no"}"><i aria-hidden="true">${c.ok ? "✓" : "✗"}</i>${esc(c.text)}</li>`).join("");
    return `<p class="st-note"><b>${T.moveNo(k)}${a.color === "w" ? "." : "…"}${esc(a.san)}</b> ${a.ok ? "is <b>Brilliant</b>" : "is not Brilliant"} under these rules${a.generous > 0 ? ` (judged at ${a.rating}, ${Math.round(a.generous * 100)}% of the generosity)` : a.rating ? ` (judged at ${a.rating})` : ""}.</p>` +
      `<ul class="st-bcheck">${rows}</ul>${listHtml}`;
  }, null, { wide: true, keys: [], help: "The move on the board, step by step.",
    click: (e, b) => { if (b.dataset.k != null) { T.navTo(+b.dataset.k + 1); repaint(); } } });
  const roomsBox = box("rooms", "Room", () => { const sh = T.shell; if (!sh) return ""; const now = sh.roomNow(); return `<div class="roomgrid">${Object.keys(sh.ROOMS).map(id => sh.roomCard(id, id === now)).join("")}</div>`; },
    null, { wide: true, keys: ["room"], kw: "theme look colours style skin dark light mode aurora green blue midnight forest fire crystal graphite daylight appearance", click: (e, b) => { if (!b.dataset.roomId) return; remember("Room"); T.shell.room(b.dataset.roomId, S.roomBoard !== false); repaint(); } });
  const SPOTS = [["play", "While you play"], ["over", "After a game"], ["analysis", "On the analysis board"], ["watch", "Watching two bots"]];
  const barBox = box("bar", "Buttons under the moves", () => { const sh = T.shell; if (!sh) return ""; return `<div class="st-bars">${SPOTS.map(([k, l]) => { const on = sh.barOf(k); return `<div><b>${l}</b><div class="chips">${[...new Set(on.concat(sh.CAN[k]))].map(id => `<button data-box="bar" data-spot="${k}" data-id="${id}" class="${on.includes(id) ? "on" : ""}" aria-pressed="${on.includes(id)}">${esc(sh.NAMES[id])}</button>`).join("")}</div></div>`; }).join("")}</div>${Object.keys(S.bar || {}).length ? '<div class="st-row"><button class="btn small" data-box="bar" data-spot="">Back to the usual buttons</button></div>' : ""}`; },
    null, { wide: true, keys: ["bar"], kw: "toolbar buttons actions hint take back draw resign flip commentator customise order", help: "Choose what is one click away in each situation. They appear in the order you switch them on; the others stay under More.",
      click: (e, b) => { const k = b.dataset.spot, sh = T.shell; if (!k) S.bar = {}; else { const now = sh.barOf(k), id = b.dataset.id; S.bar = { ...(S.bar || {}), [k]: now.includes(id) ? now.filter(x => x !== id) : now.concat(id) }; } T.save(); T.emit("settings", "bar"); repaint(); } });
  // ---------------------------------------------------------------- arrows: the picture at the top, the ready-made styles and the colour sets (beams.js)
  const share = v => Math.round(v * 100) + "%", beamsOn = () => T.beams.on(), arrowKeys = /^arrow/;
  const ARROW_SW = ["#FFAA00", "#7ED957", "#1BAA6B", "#46D6FF", "#3A82FF", "#8C6CF2", "#FF5A5F"];
  const acol = (k, label, fallback, o = {}) => col("arrowCol." + k, label, { on: "arrows", fallback, def: "Default", swatches: ARROW_SW, kw: "arrow colour color", ...o });
  const acol2 = (k, label, fallback) => col(k, label, { on: "arrows", fallback, def: "Auto", swatches: ARROW_SW, help: "Auto: the arrow's own colour.", show: beamsOn, kw: "arrow colour color" });
  // the names that beams.js uses for the colours, and ours
  const ARROW_KEY = { best: "e", other: "e2", better: "best", threat: "threat", hint: "hint", o: "o", g: "g", b: "b", r: "r" };
  function arrowColours() {
    const c = S.arrowCol || {}, C = Object.fromEntries(Object.entries(ARROW_KEY).map(([k, m]) => [k, c[m] || ""])); for (const [k, key] of Object.entries(Beams.PARTS)) C[k] = S[key] || "";
    return C;
  }
  const arrowBase = () => ({ best: "#006EDC", other: "#7FB6EE", better: "#1BAA6B", threat: "#D22828", hint: "#006EDC", o: "#FFAA00" });
  const arrowTiles = kind => Beams.tiles(kind, { S, C: arrowColours(), mine: S.arrowMineCol, base: arrowBase() });
  const arrowDemo = box("arrowDemo", "How they look now", () => '<div class="arrow-now" data-demo="now"></div>', null, { wide: true, keys: [], show: () => beamsOn(), kw: "arrow preview" });
  const arrowStyles = box("arrowStyles", "Ready-made styles", () => arrowTiles("style"), null, { wide: true, keys: [], show: () => beamsOn(), kw: "arrow preset energy plasma laser comets guide quiet neon", help: "A start: everything below can still be changed by hand. Your colours stay." });
  const arrowPalette = box("arrowPalette", "Colour sets", () => arrowTiles("palette"), null, { wide: true, keys: [], show: () => !!window.Beams, kw: "arrow colour color preset palette ice fire neon royal forest silver", help: "All arrows at once. Each colour can still be changed below." });
  function arrowFill() {
    if (!window.Beams || !main.querySelector("[data-demo]")) return;
    const [light, dark] = S.board === "custom" ? [S.boardL, S.boardD] : T.BOARDS[S.board] || T.BOARDS.midnight, c = k => T.beams.color(k);
    Beams.fill(main, { S, light, dark, still: T.beams.still(), w: +S.arrowW || 1, colors: { best: c("e"), other: c("e2"), better: c("best"), threat: c("threat"), o: c("o") } });
  }
  T.on("settings", k => {           // a slider moves: the picture follows, and the buttons show whether this is still a ready-made one
    if (!arrowKeys.test(k || "") || sheet.wrap.hidden) return;
    main.querySelectorAll("[data-tiles]").forEach(e => { const t = document.createElement("div"); t.innerHTML = arrowTiles(e.dataset.tiles); if (t.querySelector(".on").dataset.arrow !== e.querySelector(".on").dataset.arrow) e.replaceWith(t.firstChild); });
    arrowFill();
  });
  document.addEventListener("click", e => {
    const b = e.target.closest("[data-arrow]"); if (!b || !main.contains(b)) return;
    const [kind, id] = b.dataset.arrow.split(":"); let o;
    if (kind === "style") o = Beams.useStyle(S, id);
    else { const p = Beams.usePalette(arrowColours(), S.arrowMineCol, id); o = p && { arrowMineCol: p.mine, arrowCol: { ...Object.fromEntries(Object.entries(ARROW_KEY).map(([k, m]) => [m, p.colors[k]])), spot: p.colors.hint, pre: p.colors.r, stockfish: p.colors.best, brilliant: p.colors.b, boa: p.colors.better }, ...Object.fromEntries(Object.entries(Beams.PARTS).map(([k, key]) => [key, p.colors[k]])) }; }
    if (!o) return; applySettings(o); const n = main.querySelector(`[data-arrow="${b.dataset.arrow}"]`); if (n) n.focus({ preventScroll: true });
  });

  // ---------------------------------------------------------------- the pieces: their own outline, texture, light and colours (piecelook.js)
  const PL = window.PieceLook, plOn = () => S.pieces !== "prism" && S.pl.on !== false, plNow = () => PL.norm(S.pl);
  const plRow = c => {
    const o = { on: "pieceLook", help: c.help, kw: "piece " + (c.kw || ""), show: () => plOn() && (!c.lamp || S.light === "off" || S.fx === "off") && (c.k.slice(0, 2) !== "sh" || c.k === "sharp" || S.pieceShadow !== false) && (!c.when || c.when(plNow(), S.pieces)) };
    if (c.t === "rng") return rng("pl." + c.k, c.n, c.min, c.max, c.step, c.f, o);
    if (c.t === "seg") return seg("pl." + c.k, c.n, c.opts, o);
    return col("pl." + c.k, c.n, { ...o, def: "Set's own", fallback: c.base, swatches: /^fill/.test(c.k) ? ["#F2EBDC", "#D9B98A", "#B23A48", "#17614F", "#2F5FA8", "#5B3F8C", "#2B2B30"] : ["#FFFFFF", "#F4EBDD", "#C9A24B", "#8A5A2B", "#23180F", "#101014"] });
  };
  const plMen = () => ["K", "Q", "R", "B", "N", "P"].map((k, i) => ["w", "b"].map((c, r) => `<i class="${(i + r) % 2 ? "d" : "l"}" style="grid-area:${r + 1}/${i + 1}"><svg viewBox="0 0 45 45" aria-hidden="true"><use href="#${S.pieces}-${c}${k}"/></svg></i>`).join("")).join("");
  const plPicture = box("plNow", "Your pieces now", () => `<div class="pl-now">${plMen()}</div><div class="pl-acts"><button class="btn small" data-plhold>Hold to see the original</button><button class="btn small" data-box="plNow" data-act="reset">Back to the original</button><button class="btn small" data-box="plNow" data-act="every">Use on every set</button><button class="btn small" data-box="plNow" data-act="set">Choose another set</button></div>`,
    null, { wide: true, keys: [], show: plOn, kw: "piece preview compare", click: (e, b) => { if (b.dataset.act === "set") { open("pieces"); return; } if (b.dataset.act === "every") { remember("Pieces: one look on every set"); const v = clone(S.pl); applySettings({ pls: Object.fromEntries(TabulaPieces.sets.filter(k => k !== "prism").concat("custom").map(k => [k, v])) }); T.toast("Every set has this look now (Undo is under Presets and backup)", 2600); return; } if (b.dataset.act !== "reset") return; remember("Pieces: original"); applySettings({ pl: { ...PL.BASE } }); } });
  const plStyles = box("plStyles", "Ready-made looks", () => `<div class="pl-styles">${PL.tiles(S.pieces, PL.styleNow(S.pl), 'data-box="plStyles" data-v')}</div>`,
    null, { wide: true, keys: [], show: plOn, kw: "piece preset bold fine crisp soft engraved oak marble granite steel antique emerald", help: "A start: everything below can still be changed by hand.",
      click: (e, b) => { const v = b.dataset.v, o = PL.style(v, S.pl); if (!o) return; remember("Pieces: ready-made look"); applySettings({ pl: o }); const n = main.querySelector(`[data-box="plStyles"][data-v="${v}"]`); if (n) n.focus({ preventScroll: true }); } });
  const plGlass = box("plGlass", "Crystal pieces are in use", () => '<div class="pl-acts"><button class="btn small" data-box="plGlass" data-act="crystal">Glass settings</button><button class="btn small" data-box="plGlass" data-act="set">Choose another set</button></div>', null, { wide: true, keys: [], show: () => S.pieces === "prism", help: "They are made of ray-traced glass and have a page of their own. The settings here are for every other set, your own pictures included.", click: (e, b) => open(b.dataset.act === "set" ? "pieces" : "crystal") });
  const plOpen = box("plOpen", "Edit the pieces", () => '<button class="btn small" data-box="plOpen">Outline, sharpness, texture, light&hellip;</button>', null, { keys: [], show: () => !!PL, help: "Every detail of how this set is drawn.", click: () => open(S.pieces === "prism" ? "crystal" : "piecelook") });
  const plRows = PL ? PL.CONTROLS.map(g => g[1].map(plRow)) : [];
  T.on("settings", k => { if (!/^pl\./.test(k || "") || sheet.wrap.hidden) return; const now = PL.styleNow(S.pl); main.querySelectorAll('[data-box="plStyles"]').forEach(b => { b.classList.toggle("on", b.dataset.v === now); b.setAttribute("aria-pressed", b.dataset.v === now); }); });
  if (PL) PL.hold(document.documentElement, "[data-plhold]", on => T.apply.pieceLook(on ? { on: false } : null));

  const SECTIONS = [
    { id: "presets", title: "Presets and backup", icon: '<path d="M5 4h11l3 3v13H5z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>', help: "Switch the whole look in one click, or carry your setup to another computer.",
      items: [modesBox, undoBox, presetsBox, backupBox] },
    { id: "brilliant", title: "Mr. Brilliant", icon: '<path d="m6 4-1 10m0 4v1M17 4l-1 10m0 4v1"/>', items: [
      seg("brilliantStyle", "Playing style", [["precise", "Precise"], ["balanced", "Balanced"], ["bold", "Bold"], ["aggressive", "Aggressive"]], { on: "render", help: "Aggressive hunts sacrifices first, then checks, attacks on major pieces and pressure around the king. Applies to play and comparison analysis." }),
      seg("revealStyle", "Landing-square effect", [["ripple", "Ripple"], ["wave", "Echo rings"], ["focus", "Single ring"], ["off", "Off"]]),
      seg("revealShape", "Ripple shape", [["round", "Circle"], ["square", "Square rings"], ["diamond", "Diamond"]], { show: () => S.revealStyle === "ripple",
        help: "How the wave moves out through the squares." }),
      col("revealColour", "Reveal colour"),
      rng("revealDuration", "Reveal duration", 450, 2200, 50, v => (v / 1000).toFixed(2) + " s"),
      tog("revealBanner", "Show move caption"),
    ] },
    { id: "board", title: "Board", icon: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 12h16M12 4v16"/>', items: [
      boardPicker, customColours,
      seg("texture", "Texture", [["auto", "From the theme"], ["none", "None"], ["flow", "Green to blue"], ["satin", "Fine grain"], ["wood", "Wood"], ["marble", "Marble"], ["stone", "Stone"], ["linen", "Linen"], ["metal", "Metal"], ["glass", "Glass"], ["neon", "Neon"], ["pixel", "8-bit"], ["prism", "Prism glass"]], { on: "board", help: "Painted over the square colours." }),
      seg("coordStyle", "Coordinates", [["inside", "Inside"], ["outside", "Outside"], ["all", "On every square"], ["off", "Off"]], { on: "layout", kw: "letters numbers files ranks" }),
      seg("corners", "Corners", [["rounded", "Rounded"], ["round", "Very round"], ["square", "Square"]]),
      tog("solid", "Board in 3D", { kw: "3d three dimensional carved wooden pieces perspective camera turn rotate zoom", help: "Carved pieces on a real board. Drag an empty square to turn it, scroll to zoom. Also with the 3D button under the board, or the D key." }),
      seg("solidMen", "3D pieces", [["auto", "To suit the room"], ["wood", "Wood"], ["ivory", "Ivory and ebony"], ["marble", "Marble"], ["glass", "Glass"]], { show: () => S.solid, kw: "3d material finish" }),
      seg("solidView", "3D view", [["seat", "Your seat"], ["low", "Low"], ["top", "From above"]], { show: () => S.solid, kw: "3d camera angle", help: "The C key goes through them." }),
      seg("solidLook", "3D picture", [["auto", "Automatic"], ["best", "Best"], ["light", "Light"]], { show: () => S.solid, kw: "3d quality speed graphics", help: "Light: no mirror in the lacquer and simpler pieces, for slower graphics chips. Automatic chooses by the device." }),
      seg("frame", "Frame", [["glow", "Glow"], ["shadow", "Shadow"], ["line", "Thin line"], ["wood", "Wooden frame"], ["none", "None"]]),
      rng("size", "Board size", 50, 100, 1, pct, { on: "layout", help: "100% is as large as the window allows. You can also drag the board's bottom-right corner." }),
    ] },
    { id: "pieces", title: "Pieces", icon: '<path d="M9 20h6M10 20l.5-6h3l.5 6M9.5 14c-1-1-2-2.5-2-4.5a4.5 4.5 0 0 1 9 0c0 2-1 3.500-2 4.500"/>'.replace("3.500", "3.5").replace("4.500", "4.5"), items: [
      piecePicker, plOpen, ownSet,
      rng("pieceScale", "Piece size", 75, 112, 1, pct, { on: "look" }),
      tog("pieceShadow", "Piece shadow", { on: "look" }),
      rng("anim", "Animation speed", 0, 600, 20, ms, { on: "anim", help: "How long a piece takes to slide. 0 turns animation off.", kw: "slide move speed" }),
      seg("fx", "Effects", [["full", "Full"], ["subtle", "Subtle"], ["off", "Off"]], { on: "eval", help: "Lifts, captures, check shake, confetti, the brilliant-move wave and the background glow." }),
      seg("blind", "Blindfold", [["off", "Off"], ["mono", "All one colour"], ["hidden", "Pieces hidden"]], { on: "pieces", help: "Training for visualisation. Hidden pieces can still be dragged." }),
    ] },
    ...(PL ? [{ id: "piecelook", title: "Edit the pieces", icon: '<path d="M4 20l1-4.5L15.5 5a2.1 2.1 0 0 1 3 0l.5.5a2.1 2.1 0 0 1 0 3L8.5 19z"/><path d="M13.5 7l3.5 3.5"/>', help: "Each piece set keeps its own look, on the board, in lists and on Home. The 3D board has its own materials.", items: [
      tog("pl.on", "My own look for the pieces", { on: "pieceLook", help: "Off shows this set as it was drawn. Your values are kept.", show: () => S.pieces !== "prism", kw: "piece edit custom outline texture" }),
      plGlass, plPicture, plStyles, ...plRows.flat(),
    ] }] : []),
    { id: "crystal", show: () => S.pieces === "prism" || S.skin === "prism", title: "Crystal pieces", icon: '<path d="M6 3h12l3 6-9 12L3 9z"/><path d="M3 9h18M9 3l3 6 3-6M12 9v12"/>', help: "The glass the Prism pieces are made of. It shows on the board, in captured pieces, on Home and on the kings at the end of a game.", items: [
      materialsBox,
      col("px.wTint", "White pieces: glass colour", { short: "Glass colour", fallback: "#9BD1E9", help: "The colour light takes on inside the glass.", kw: "tint" }),
      rng("px.wDepth", "White pieces: colour depth", 0, 300, 5, pct, { short: "Colour depth", help: "How strongly thick parts take the colour. 0 is perfectly clear." }),
      col("px.wCore", "White pieces: inner light", { short: "Inner light", fallback: "#9EDBFF", kw: "glow core" }),
      rng("px.wGlow", "White pieces: inner light strength", 0, 150, 1, pct, { short: "Inner light strength", kw: "glow" }),
      rng("px.wIrid", "White pieces: rainbow sheen", 0, 100, 1, pct, { short: "Rainbow sheen", help: "A thin-film shimmer at the edges, like a soap bubble.", kw: "iridescence" }),
      rng("px.wFrost", "White pieces: frost", 0, 100, 1, pct, { short: "Frost", help: "Frosted glass blurs what you see through it.", kw: "matte rough" }),
      col("px.bTint", "Black pieces: glass colour", { short: "Glass colour", fallback: "#39345E", kw: "tint" }),
      rng("px.bDepth", "Black pieces: colour depth", 0, 300, 5, pct, { short: "Colour depth", help: "Lower lets more light through the dark glass." }),
      col("px.bCore", "Black pieces: inner light", { short: "Inner light", fallback: "#521FA8", kw: "glow core" }),
      rng("px.bGlow", "Black pieces: inner light strength", 0, 150, 1, pct, { short: "Inner light strength", kw: "glow" }),
      rng("px.bIrid", "Black pieces: rainbow sheen", 0, 100, 1, pct, { short: "Rainbow sheen", kw: "iridescence" }),
      rng("px.bFrost", "Black pieces: frost", 0, 100, 1, pct, { short: "Frost", kw: "matte rough" }),
      rng("px.ior", "Refraction", 105, 245, 1, v => (v / 100).toFixed(2) + (v >= 236 ? " diamond" : v <= 134 && v >= 130 ? " ice" : v === 150 ? " glass" : ""), { help: "How strongly the glass bends what is behind it: 1.33 water, 1.5 glass, 2.42 diamond.", kw: "ior index bend" }),
      rng("px.disp", "Rainbow edges", 0, 400, 5, pct, { help: "How far the glass splits light into colours.", kw: "dispersion fire spectrum" }),
      rng("px.shine", "Reflections", 0, 200, 5, pct, { help: "How much of the room the surface mirrors.", kw: "fresnel mirror" }),
      rng("px.spark", "Lamp highlight", 0, 250, 5, pct, { help: "The bright spot of the lamp on the glass.", kw: "specular sparkle" }),
      rng("px.shadow", "Shadows", 0, 200, 5, pct, { help: "How dark the pieces' shadows are, on the board and on Home." }),
      rng("px.caustic", "Focused light", 0, 300, 5, pct, { help: "The light each piece's glass gathers into its shadow.", kw: "caustics" }),
      rng("px.angle", "Viewing angle", 30, 75, 1, v => v + "°", { help: "Lower looks across the board, higher looks down on it. The pieces resize to stay on their squares.", kw: "camera perspective tilt elevation" }),
    ] },
    { id: "prismlook", show: () => S.skin === "prism", title: "Prism look", icon: '<path d="M12 3 3 20h18z"/><path d="M12 3v17M7.5 11.5l9 0"/>', help: "Colours, glass and type of the Prism interface. They apply with Look: Prism in the dark theme.", items: [
      studioBox,
      col("px.glow", "Glow colour", { fallback: "#5EF0FF", help: "Light rims, the last move, legal-move dots and the brilliant-move burst.", kw: "cyan highlight" }),
      col("px.glow2", "Second glow", { fallback: "#9B7BFF", help: "The selected piece and the middle of the spectrum.", kw: "violet purple" }),
      col("px.warm", "Warm glow", { fallback: "#FF5FA8", help: "Premoves and the board's lower light.", kw: "rose pink" }),
      col("px.turn", "Turn colour", { fallback: "#FFC857", help: "Whose turn it is and the running clock.", kw: "amber clock" }),
      col("px.bg", "Background", { fallback: "#04060C", help: "The room behind everything, and the sky of the Home scene.", kw: "backdrop black" }),
      rng("px.stage", "Background glow", 0, 250, 5, pct, { help: "The soft coloured light in the room." }),
      rng("px.grain", "Film grain", 0, 25, 1, pct, { kw: "noise texture" }),
      col("px.glass", "Glass tint", { fallback: "#161E38", help: "The colour of panels, cards and sheets.", kw: "panel surface" }),
      rng("px.glassA", "Glass opacity", 15, 100, 1, pct, { help: "Lower shows more of what is behind a panel.", kw: "transparency" }),
      rng("px.blur", "Glass blur", 0, 48, 1, v => v + " px", { kw: "frosted backdrop" }),
      rng("px.rims", "Spectrum lines", 0, 200, 5, pct, { help: "The thin rainbow along the top of panels.", kw: "rainbow hairline" }),
      rng("px.radius", "Roundness", 0, 250, 5, pct, { help: "Corners of panels, cards and buttons.", kw: "corners radius" }),
      seg("px.head", "Headline font", [["auto", "Automatic"], ["unbounded", "Unbounded"], ["condensed", "Condensed"], ["serif", "Serif"], ["rounded", "Rounded"], ["mono", "Mono"], ["system", "System"]], { help: "The few big words: the Home title, sheet titles, results.", kw: "typeface title" }),
      rng("px.headW", "Headline weight", 200, 800, 100, v => ({ 200: "Thin", 300: "Light", 400: "Regular", 500: "Medium", 600: "Semibold", 700: "Bold", 800: "Heavy" })[v] || String(v), { kw: "bold thin" }),
      rng("px.sheen", "Glass sheen on the squares", 0, 250, 5, pct, { help: "With the Prism glass texture." }),
      rng("px.lines", "Lines between squares", 0, 300, 5, pct, { help: "With the Prism glass texture.", kw: "grid" }),
      rng("px.halo", "Board halo", 0, 250, 5, pct, { help: "The coloured light around the board (with Frame: Glow).", kw: "glow aura" }),
      tog("px.hud", "Corner marks around the board", { kw: "brackets hud" }),
      tog("px.sweep", "Light sweep when a game starts", { kw: "animation scan" }),
    ] },
    { id: "homescene", show: () => S.skin === "prism" || (T.shell && T.shell.roomNow() === "crystal"), title: "Home scene", icon: '<circle cx="12" cy="8" r="3"/><path d="M3 19l4-6h10l4 6zM9 13l-1 6M15 13l1 6"/>', help: "The ray-traced scene behind Home. It needs 3D scenes on and a graphics chip.", items: [
      rng("px.orbSize", "Orb size", 30, 300, 5, pct, { kw: "light ball sphere" }),
      rng("px.orbHeight", "Orb height", 60, 320, 5, v => (v / 100).toFixed(2) + " squares", { kw: "light" }),
      rng("px.orbGlow", "Glow in the air", 0, 300, 5, pct, { help: "The orb's light scattering through the haze.", kw: "haze volumetric" }),
      seg("px.orbMove", "The orb", [["mouse", "Follows the mouse"], ["drift", "Drifts by itself"], ["still", "Stays put"]], { help: "Drifting keeps the scene moving, so the graphics chip stays busy while Home is open." }),
      col("px.gridA", "Grid near the orb", { fallback: hexOr("px.glow", "#5EF0FF"), help: "Empty follows the glow colour.", kw: "lines colour" }),
      col("px.gridB", "Grid far away", { fallback: hexOr("px.glow2", "#9B7BFF"), help: "Empty follows the second glow.", kw: "lines colour" }),
      rng("px.grid", "Grid brightness", 0, 300, 5, pct),
      rng("px.gridW", "Grid line thickness", 20, 400, 5, pct),
      col("px.floor", "Floor colour", { fallback: "#1F2434", kw: "ground" }),
      rng("px.floorK", "Checkerboard contrast", 0, 100, 1, pct, { kw: "squares" }),
      rng("px.refl", "Reflections in the floor", 0, 200, 5, pct, { kw: "mirror" }),
      rng("px.horizon", "Spectrum on the horizon", 0, 300, 5, pct, { kw: "rainbow sky" }),
      rng("px.studio", "Studio light in the glass", 0, 250, 5, pct, { help: "Soft lights only the pieces' glass reflects, as in a product photo.", kw: "softbox" }),
      tog("px.lean", "Camera leans with the mouse", { kw: "parallax" }),
      tog("px.intro", "Pieces drop in when Home opens", { kw: "animation" }),
    ] },
    { id: "graphics", title: "Graphics", icon: '<path d="M12 3v3M12 18v3M3 12h3M18 12h3"/><circle cx="12" cy="12" r="4"/>', help: "The ray-traced Home scene, the lamp over the board and the 3D moments. Higher settings look better and ask more of the graphics chip.", items: [
      gfxBox,
      tog("crystalLive", "Live ray-traced pieces", { help: "With the Prism crystal pieces: trace them on the board in real time, lit by the lamp, with shadows and the light they focus. Off: the same pieces as still pictures.", kw: "ray tracing 3d pieces crystal glass refraction" }),
      tog("three", "3D scenes", { help: "The ray-traced board behind Home, the burst of light for a brilliant move, and the kings at the end of a game." }),
      seg("gfxQuality", "Quality", [["low", "Low"], ["medium", "Medium"], ["high", "High"], ["ultra", "Ultra"]], { show: () => Tabula.S.three !== false, help: "Sets everything below that says \"From quality\": resolution, reflections, shadow detail and shading in the creases." }),
      seg("gfxRes", "Resolution", [["auto", "From quality"], ["half", "Fast"], ["native", "Native"], ["1.5", "1.5× sharper"], ["2", "2× supersampled"]], { show: () => Tabula.S.three !== false, help: "The finished picture once nothing is moving. Supersampled traces four rays per screen pixel: the cleanest edges, and the slowest." , kw: "high resolution hd 4k sharp crisp supersampling anti-aliasing" }),
      seg("gfxMotion", "While moving", [["adaptive", "Adapt to stay smooth"], ["sharp", "Always full resolution"]], { show: () => Tabula.S.three !== false, help: "Adapt lowers the resolution for a moment while the lamp moves, then traces a sharp frame when it stops." }),
      seg("gfxFps", "Frame rate", [["30", "30"], ["60", "60"], ["120", "120"]], { show: () => Tabula.S.three !== false, help: "A cap while the scene moves. Nothing is drawn while it is still." }),
      seg("gfxReflect", "Reflections", [["auto", "From quality"], ["on", "On"], ["off", "Off"]], { show: () => Tabula.S.three !== false, kw: "ray tracing mirror lacquer" }),
      seg("gfxShadows", "Shadows", [["auto", "From quality"], ["soft", "Soft"], ["hard", "Hard"], ["off", "Off"]], { show: () => Tabula.S.three !== false, kw: "ray traced shadow penumbra" }),
      seg("gfxAO", "Ambient occlusion", [["auto", "From quality"], ["on", "On"], ["off", "Off"]], { show: () => Tabula.S.three !== false, help: "Darkens creases and the floor where pieces stand." }),
      tog("gfxHaze", "Light in the air", { show: () => Tabula.S.three !== false, help: "The lamp's glow scattering through the haze." }),
      rng("gfxFog", "Fog", 0, 200, 5, pct, { show: () => Tabula.S.three !== false, help: "How quickly the far squares fade into the background." }),
      seg("lampTone", "Lamp colour", [["warm", "Warm"], ["neutral", "Daylight"], ["cool", "Cool"], ["moon", "Moonlight"], ["ember", "Ember"], ["custom", "Your own"]], { help: "For the ray-traced scene and the lamp over the board." }),
      col("lampColour", "Your lamp colour", { fallback: "#FFE2B8", show: () => Tabula.S.lampTone === "custom" }),
      rng("lampPower", "Lamp brightness", 40, 200, 5, pct),
      rng("px.lampH", "Lamp height", 40, 220, 5, pct, { help: "A lower lamp casts longer shadows.", kw: "light shadow length" }),
      rng("px.pool", "Pool of light", 30, 250, 5, pct, { help: "How wide the lamp's pool of light is on the board.", kw: "spot lamp" }),
      tog("px.glints", "Glints on cards and buttons", { kw: "shine hover light" }),
      tog("px.tilt", "Home board leans toward the mouse", { kw: "tilt 3d" }),
      seg("light", "Lamp over the board", [["pointer", "Follows the pointer"], ["fixed", "Fixed"], ["off", "Off"]], { help: "A light above the board: every piece casts its own shadow away from it and the squares under it glow. It also puts a glint on the card or button under the mouse.", kw: "light lighting shadow raytracing glow mouse cursor tilt" }),
      tog("gfxBlur", "Blurred glass behind windows", { help: "What is behind an open window or a glass panel is blurred. It looks fine and costs a lot on a large screen.", kw: "backdrop frosted transparent blur" }),
      tog("gfxBurst", "Brilliant-move burst", { show: () => Tabula.S.three !== false }),
      tog("gfxKings", "Kings at the end of a game", { show: () => Tabula.S.three !== false }),
    ] },
    { id: "marks", title: "Highlights", icon: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M12 4v16M4 12h16"/><path d="M4 4h8v8H4z" fill="currentColor"/>', items: [
      col("hl.last", "Last move", { fallback: () => (prismOn() ? hex6(S.px.glow, PX.glow) : "#FFB547") }), col("hl.sel", "Selected piece", { fallback: () => (prismOn() ? hex6(S.px.glow2, PX.glow2) : "#FFB547") }), col("hl.check", "Check", { fallback: "#FF2828" }),
      col("hl.pre", "Premove", { fallback: () => (prismOn() ? hex6(S.px.warm, PX.warm) : "#DC3C3C") }), col("hl.mark", "Right-click marks", { fallback: "#EB4034" }),
      tog("legal", "Show legal moves", { on: "render" }),
      seg("dotStyle", "Legal-move markers", [["dot", "Dots"], ["ring", "Rings"], ["square", "Tinted squares"]], { on: "render" }),
      col("hl.target", "Marker colour", { fallback: () => (prismOn() ? hex6(S.px.glow, PX.glow) : "#000000") }),
      tog("last", "Highlight the last move", { on: "render" }),
    ] },
    { id: "arrows", title: "Arrows", icon: '<path d="M5 19 19 5M19 5h-7M19 5v7"/>', help: "Every arrow on the board: the engine's, hints, threats and the ones you draw.", items: [
      arrowDemo,
      seg("arrowLook", "Arrows", [["energy", "Beam of light"], ["classic", "Plain"]], { on: "arrows", help: "Beam of light: a glowing beam with everything below. Plain: flat arrows, with only colours and thickness.", kw: "energy glow dynamic lightning animated laser arrow style look" }),
      arrowStyles,
      rng("arrowW", "Thickness", 0.5, 1.6, 0.05, times, { on: "arrows", kw: "arrow width size" }),
      seg("arrowFx", "Inside the beam", [["lightning", "Lightning"], ["plasma", "Plasma"], ["laser", "Laser"], ["sparks", "Comets"], ["steps", "Chevrons"], ["clean", "Nothing"]], { on: "arrows", show: beamsOn, kw: "arrow effect kind" }),
      seg("arrowHead", "Tip", [["crystal", "Crystal"], ["spear", "Spear"], ["triangle", "Triangle"], ["open", "Open"], ["orb", "Orb"]], { on: "arrows", show: beamsOn, kw: "arrow head point shape" }),
      tog("arrowTaper", "Thin at the start", { on: "arrows", show: beamsOn, kw: "arrow taper pointed shape" }),
      seg("arrowKnight", "A knight's arrow", [["bent", "Goes round the corner"], ["straight", "Straight"]], { on: "arrows", show: beamsOn, kw: "arrow L shape bent" }),
      rng("arrowGlow", "Glow", 0, 2, 0.05, share, { on: "arrows", show: beamsOn, kw: "arrow shine brightness" }),
      rng("arrowSolid", "Strength", 0.3, 1, 0.05, share, { on: "arrows", show: beamsOn, help: "Lower: more of the board shows through.", kw: "arrow opacity transparent see through" }),
      tog("arrowMove", "Moving light", { on: "arrows", show: beamsOn, help: "Off: the arrows keep their glow and stand still.", kw: "arrow animate dynamic lightning pulse" }),
      rng("arrowSpeed", "Speed", 0.3, 3, 0.1, times, { on: "arrows", show: () => beamsOn() && S.arrowMove, kw: "arrow fast slow" }),
      tog("arrowPulse", "Pulse that shoots to the tip", { on: "arrows", show: () => beamsOn() && S.arrowMove, kw: "arrow beat flash" }),
      seg("arrowFrames", "Marked squares", [["both", "Both"], ["target", "Only where it goes"], ["off", "None"]], { on: "arrows", show: beamsOn, help: "For the best move, hints and the arrows you draw. Not while several engines are compared.", kw: "arrow frame border square" }),
      seg("arrowFrame", "How they are marked", [["box", "Frame"], ["corners", "Corners"], ["ring", "Ring"]], { on: "arrows", show: () => beamsOn() && S.arrowFrames !== "off", kw: "arrow square" }),
      arrowPalette,
      acol("e", "Engine's best move", "#006EDC"), acol("e2", "Engine's other moves", "#006EDC", { help: "Always drawn paler than the best move." }), acol("stockfish", "Stockfish, when engines are compared", "#4EA1FF", { show: () => !T.site }), acol("brilliant", "Mr. Brilliant, when compared", "#FFAD45", { show: () => !T.site }), acol("boa", "Boa, when compared", "#36C696", { show: () => !T.site }),
      acol("best", "The better move after a mistake", "#1BAA6B"), acol("threat", "Threat", "#D22828"),
      acol("hint", "Hint", "#006EDC", { help: "Default: as the engine's best move." }), acol("spot", "What the commentator points at", "#1E8CFF"), acol("pre", "Premove", "#E84848"),
      acol("o", "Yours: right-drag", "#FFAA00"), acol("g", "Yours: Shift + right-drag", "#15781B"), acol("b", "Yours: Ctrl + right-drag", "#006EDC"), acol("r", "Yours: Alt + right-drag", "#D22828"),
      acol2("arrowLight", "Colour of the light inside", "#D9F4FF"), acol2("arrowTip", "Colour of the tip", "#FFFFFF"), acol2("arrowMark", "Colour of the marked squares", "#FFD24A"),
      tog("engArrows", "Engine arrows in analysis", { on: "arrows" }),
      rng("arrowsN", "How many engine arrows", 1, 5, 1, v => String(v), { on: "arrows" }),
    ] },
    { id: "page", title: "Room and theme", icon: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/>', items: [
      roomsBox,
      tog("roomBoard", "Bring the room's own board and pieces", { help: "On: choosing a room also sets the board, the pieces and the frame that go with it. Off: only the colours of the room change." }),
      seg("skin", "Drawn as", [["hall", "Rooms"], ["prism", "Prism glass"], ["midnight", "The first Midnight"]], { on: ["theme", "board"], help: "Rooms: the look chosen above. The other two are Tabula's earlier looks; Prism glass has a page of its own here.", kw: "futuristic style skin design prism old" }),
      box("studioOpen2", "Customise", () => `<div class="st-row"><button class="btn small primary" data-box="studioOpen2">Open Customise</button></div>`,
        null, { keys: [], help: "A panel beside the board, so you see every change as you make it: rooms, pieces, board, layout and light. Save looks of your own there, or share one as a code.", kw: "customise customize studio colours editor", click: () => { sheet.close(); if (T.studio) T.studio.open(); } }),
      seg("theme", "Light or dark", [["dark", "The room as it is"], ["light", "Always Daylight"], ["auto", "Daylight when the computer is light"]], { on: "theme", kw: "dark mode light mode theme auto system" }),
      col("accent", "Accent colour", { swatches: ACCENTS, fallback: () => (S.skin === "hall" && T.shell ? T.shell.ROOMS[T.shell.roomNow()].c[2] : prismOn() ? "#5B7CFF" : "#3A82FF"), help: "Buttons, the selected tab, links." }),
      seg("bg", "Background", [["midnight", "Midnight glow"], ["board", "Board colours"], ["plain", "Plain"], ["image", "Your picture"]]),
      bgImage,
      rng("bgShow", "How much of the picture shows", 15, 85, 5, pct, { show: () => S.bg === "image" }),
      seg("font", "Font", [["barlow", "Barlow"], ["system", "System"], ["serif", "Serif"], ["rounded", "Rounded"], ["mono", "Monospace"]], { kw: "typeface text" }),
      seg("ui", "Text size", [[0.9, "S"], [1, "M"], [1.12, "L"], [1.25, "XL"]], { on: "layout" }),
      tog("fig", "Figurine notation", { on: "render", help: "♘f3 instead of Nf3." }),
      tog("compact", "Compact mode", { help: "Tighter spacing, for small screens." }),
    ] },
    { id: "sound", title: "Sound", icon: '<path d="M4 10v4h4l5 4V6L8 10z"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/>', items: [
      tog("sound", "Sounds"),
      rng("volume", "Volume", 0, 100, 1, pct),
      seg("soundPack", "Sound pack", [["board", "Wooden board"], ["tourn", "Tournament set"], ["marble", "Marble"], ["classic", "Classic"], ["soft", "Soft"], ["arcade", "Arcade"], ["silent", "Silent"]], { help: "Wooden board, Tournament set (plastic pieces on a vinyl mat) and Marble are real pieces on a real board, a different take each time. Press ▶ below to hear one." }),
      sxStudioBox,
      soundChecks,
      seg("lowTime", "Low-time warning", [[0, "Off"], [5, "5 s"], [10, "10 s"], [20, "20 s"], [30, "30 s"], [60, "1 min"]]),
      seg("speakMoves", "Read moves aloud", [["off", "Off"], ["bot", "The bot's moves"], ["all", "Every move"]], { kw: "speech voice accessibility blind announce",
        help: "\u201cKnight takes f3, check.\u201d Useful for blindfold practice, or when you are not looking at the screen." }),
    ] },
    { id: "moving", title: "Moving pieces", icon: '<path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3"/>', items: [
      seg("moveMethod", "Move pieces by", [["both", "Drag or click"], ["drag", "Dragging only"], ["click", "Clicking only"]]),
      seg("promo", "Promotion", [["ask", "Always ask"], ["queen", "Always a queen"], ["alt", "Queen; hold Alt to choose"]], { kw: "promote queen auto" }),
      tog("premove", "Premoves", { on: "render", help: "Move while the bot is thinking." }),
      seg("premoveMax", "Premoves queued at once", [[1, "1"], [2, "2"], [3, "3"], [0, "No limit"]], { show: () => S.premove }),
      tog("dragGrow", "Piece grows while dragged"),
      tog("threat", "Threat mode in analysis", { help: "Shows what the opponent would play if it were their move (also T)." }),
      tog("confirm", "Confirm before resigning"),
      tog("confirmDraw", "Confirm before offering a draw"),
    ] },
    { id: "games", title: "Games", icon: '<circle cx="12" cy="13" r="7"/><path d="M12 9v4l2 2M9 3h6"/>', items: [
      seg("clockKind", "Clock bonus", [["increment", "Increment (added after each move)"], ["delay", "Delay (the clock waits first)"]], { help: "Applies to time controls with a bonus, such as 3+2." }),
      seg("takebacks", "Take-backs", [["on", "Allowed"], ["limit", "A few per game"], ["off", "Off"]], { on: "toolbar" }),
      rng("takebackMax", "Take-backs per game", 1, 10, 1, v => String(v), { show: () => S.takebacks === "limit", on: "toolbar" }),
      seg("hints", "Hints", [["on", "Allowed"], ["limit", "A few per game"], ["off", "Off"]], { on: "toolbar" }),
      rng("hintMax", "Hints per game", 1, 10, 1, v => String(v), { show: () => S.hints === "limit", on: "toolbar" }),
      seg("startPos", "Starting position", [["standard", "Standard"], ["random", "A random book opening"]], { help: "Random openings: new games start a few moves into a main line." }),
      seg("afterGame", "When a game ends", [["sheet", "Show the result"], ["review", "Start the review"], ["board", "Stay on the board"]]),
      tog("histBoards", "Final position in Your games", { kw: "history list board picture saved games", help: "A small board beside each saved game, showing how it ended." }),
      tog("chat", "Bot chat", { help: "Bots greet you and react to moves." }),
      tog("live", "Move quality while playing", { help: "Brilliant!!, Great!, Blunder?? as you play." }),
      tog("liveAside", "Move quality against every bot", { show: () => S.live, kw: "badge label feedback weak human maia first move after a card stockfish side", help: "Weak and human-like bots can't judge your move themselves, and no bot can judge the first one or one after a card. Stockfish then takes a short look on the side, so every move gets its badge." }),
      tog("liveBot", "Judge the bot's moves too", { show: () => S.live && S.liveAside !== false, kw: "badge label feedback opponent", help: "A badge on every move of the bot as well, not only on its brilliant ones." }),
      tog("spotter", "Brilliant spotter", { help: "Tells you when you have a brilliant move." }),
      tog("spoil", "Show the bot's thinking while playing", { on: "eval" }),
    ] },
    { id: "bots", title: "Bots", icon: '<rect x="5" y="8" width="14" height="11" rx="3"/><path d="M12 8V4M9 13h.01M15 13h.01M9.5 16.5h5"/>',
      help: "How long the bots take and how they behave. Timed games use the clock instead (each bot plans its time against it); tournaments keep their own rules.", items: [
      tog("botFaces", "Portraits of the opponents", { kw: "face picture avatar icon letter look", help: "A drawn face for each of Tabula's players and a fish for each step of the Stockfish line. Off: a letter and a plain fish." }),
      seg("botPace", "Thinking time without a clock", [["own", "Each bot's own"], ["natural", "Like a person"], ["fixed", "The same for all"]], { repaint: true,
        kw: "speed slow fast instant delay seconds per move untimed no clock think time",
        help: "Each bot's own: Pip answers at once, Maestro takes 2 s, Stockfish uses your time setting; change any of them in the table below. Like a person: quick in the opening and on recaptures, longer when there is a lot to weigh. The same for all: every bot takes the seconds you set." }),
      rng("botFixed", "Seconds per move", 0.2, 30, 0.1, v => (v < 10 ? v.toFixed(1) : Math.round(v)) + " s", { show: () => S.botPace === "fixed", kw: "untimed think time" }),
      botTimesBox,
      tog("botClockSafe", "Bots plan around slow moves", { kw: "clock time flag lose on time lag delay slow computer websocket", help: "On a clock the page measures how long it takes around every move (the connection to the engine, drawing the board) and tells the bot, so it keeps that much in hand and does not run out of time on a slow computer." }),
      tog("botPanic", "Bots play at once when nearly out of time", { kw: "clock time flag lose on time panic scramble", help: "A bot with about a second left stops thinking and plays the best move it has so far, as a person would." }),
      tog("botNatural", "Bots vary their thinking time", { kw: "clock time human natural random variation", help: "Like a person, a bot does not spend the same time on two moves: a little more or less each time, and now and then an easy move played quickly." }),
      tog("botClockHold", "The clock waits through a bot's show delays", { kw: "clock time watch pause gap book move delay flag", help: "The pause between watched moves and the pause before a book move are for the eye. Off: they come off the bot's clock like thinking time does." }),
      rng("botMinPause", "Shortest pause before a bot moves", 0, 5, 0.1, v => (v ? v.toFixed(1) + " s" : "none"), { kw: "delay instant reply wait",
        help: "Even a bot that knows its move at once waits this long, so its moves do not land the instant you let go of yours." }),
      seg("watchTc", "Watch: clock", [["none", "No clock"], ["1+0", "1+0"], ["3+0", "3+0"], ["3+2", "3+2"], ["5+0", "5+0"], ["10+0", "10+0"], ["15+10", "15+10"], ["custom", "Custom"]], { kw: "timed match bots clock time control blitz bullet rapid spectate watch",
        help: "Bots watched against each other play on a clock, like a game you play. The Watch page has the same choice, and the time odds there then change each bot's starting time." }),
      rng("watchMin", "Watch: custom minutes", 0.5, 60, 0.5, v => v + " min", { show: () => S.watchTc === "custom", kw: "timed match clock time control" }),
      rng("watchInc", "Watch: custom increment", 0, 30, 1, v => v + " s", { show: () => S.watchTc === "custom", kw: "timed match clock time control increment" }),
      tog("watchFlag", "Watch: a bot that runs out of time loses", { show: () => S.watchTc !== "none", kw: "timed match flag timeout clock for show",
        help: "Off: the clocks only run for show and nobody loses on time." }),
      rng("watchGap", "Watch: pause between moves", 0, 5, 0.1, v => (v ? v.toFixed(1) + " s" : "none"), { kw: "speed bot vs bot spectate",
        help: "Added after each move in a Watch game, so you can follow it. Tournament games keep their pace." }),
      rng("shadowAdj", "Shadow's strength", -400, 400, 50, v => (v === 0 ? "just like you" : `${Math.abs(v)} ${v > 0 ? "stronger" : "weaker"}`), { kw: "shadow plays like you rating elo harder easier stronger weaker",
        help: "Shadow keeps your openings and habits, but plays as if its rating were higher or lower than yours, and finds the good moves more (or less) often. Also in Play, Shadow." }),
      seg("botResign", "Bots resign lost games", [["off", "Never"], ["lost", "When completely lost"], ["early", "When clearly lost"]], { kw: "resignation give up",
        help: "After three moves in a row that its own search calls lost (down about ten pawns, or six when clearly lost, or getting mated), in games of at least 12 moves. Truce, Fox and Tabby never resign." }),
      seg("chatOften", "How often bots talk", [["rare", "Rarely"], ["normal", "Now and then"], ["often", "Often"]], { show: () => S.chat, kw: "chat messages speech bubble",
        help: "Their remarks during a game. Bot chat itself is switched on and off under Games." }),
    ] },
    { id: "animation", title: "Animation", icon: '<path d="M4 18c4 0 5-12 9-12 3 0 3 6 7 6"/><circle cx="20" cy="12" r="1.6"/>',
      help: "How things move on the board. Each one can be switched off. (The speed of a move is under Moving pieces; Graphics sets how many effects there are in all.)", items: [
      tog("pageFade", "Soft change between pages", { kw: "fade transition page play site", help: "From here to the Play page and back, one page fades into the other and the menu stands still. In Chrome, Edge and Safari." }),
      tog("animKnight", "Knights hop", { kw: "knight jump arc", help: "Up in an arc and a small landing, instead of sliding." }),
      tog("animDist", "Long moves take a little longer", { kw: "speed distance queen across", help: "A queen crossing the board does not zip; a step of one square is quicker." }),
      tog("animCastle", "The rook follows the king when castling", { kw: "castle stagger" }),
      tog("animFlip", "The board turns when flipped", { kw: "flip rotate spin orientation" }),
      tog("animCheck", "A king in check throbs", { kw: "check pulse red" }),
      tog("animLast", "Last-move squares fade in", { kw: "highlight last move fade" }),
      tog("animDots", "Legal-move dots pop in", { kw: "dots rings legal moves" }),
      tog("animHover", "A piece lifts under the pointer", { kw: "hover lift mouse", help: "Only pieces you can move, and not on touch screens." }),
      tog("animPicked", "A picked-up piece floats", { kw: "select click selected float", help: "After you click a piece, until you put it down." }),
      tog("animList", "New moves slide into the move list", { kw: "move list notation" }),
    ] },
    { id: "thinking", title: "Thinking", icon: '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 8 8"/><circle cx="12" cy="12" r="2"/>',
      help: "How a bot looks while it thinks. Each part can be switched off.", items: [
      seg("thinkRing", "Ring round the avatar", [["orbit", "Orbit"], ["classic", "Classic"], ["off", "Off"]], { kw: "spinner thinking animation avatar",
        help: "Orbit: two arcs turning opposite ways, and a glow that breathes. Classic: the single spinning arc." }),
      tog("thinkBubble", "Thought bubble", { help: "Three dots bouncing in a small bubble by the avatar.", kw: "dots" }),
      tog("thinkBob", "The avatar ponders", { help: "A slow tilt now and then, as if weighing it up.", kw: "tilt bob head" }),
      tog("thinkBar", "Thinking line under the player", { kw: "progress bar time",
        help: "Fills over the time the bot means to take when that is known (a set time per move); sweeps when it is not." }),
      tog("thinkAura", "The bot's edge of the board glows", { kw: "aura glow side board" }),
      tog("thinkAha", "A flash when it has found its move", { kw: "decide found move" }),
      tog("thinkCount", "Positions count up smoothly", { kw: "counter nodes depth numbers", help: "The \u201cThinking \u00b7 depth \u00b7 positions\u201d line climbs instead of jumping." }),
    ] },
    { id: "smooth", title: "Smoothness", icon: '<path d="M3 16c3-8 6-8 9 0s6 8 9 0"/>',
      help: "Things that make Tabula feel better to use. Each one can be switched off.", items: [
      tog("keepMoving", "Keep the game moving", { kw: "stuck frozen bot silent engine hang waiting recover", help: "If a bot goes silent for much longer than it meant to think, it is asked again. If that fails too, a simple move is played for it, so a game never stands still." }),
      tog("keepGame", "Never lose a game", { kw: "save resume continue refresh crash restore autosave",
        help: "Your game against a bot (or the analysis board) is kept after every move. If the page is refreshed, the server restarts or the browser closes, Tabula offers to continue it, clocks included." }),
      tog("autoSmooth", "Effects adjust to this computer", { kw: "performance fps frame rate lag stutter slow adaptive",
        help: "If the page starts to stutter, the costly effects (light, shards, particles, the spotlight, the board moving, glows that keep running) ease off, and come back after half a minute of smooth running." }),
      tog("restAway", "Rest while the tab is hidden", { kw: "battery cpu background pause hidden away",
        help: "The analysis board, the comparison engines and Live analysis stop searching while you are in another tab or window, and carry on when you come back. A game against a bot keeps going: its clock is running." }),
      tog("restWatch", "Pause Watch games too", { show: () => S.restAway !== false, help: "A bot-against-bot game waits for you while the tab is hidden (tournament games carry on)." }),
      tog("cmdBar", "Command bar (Ctrl+K)", { kw: "palette search quick jump keyboard ctrl k cmd",
        help: "Type a few letters to go anywhere: the Menu, a game against any bot, a switch, or any setting by name." }),
      tog("movePhys", "Pieces feel physical when dragged", { kw: "drag lean spring smooth", help: "A dragged piece follows with a little give and leans into the direction you carry it." }),
      tog("captureFly", "Captured pieces fly to the captured row", { kw: "capture animation tray" }),
      tog("landSettle", "Pieces settle as they land", { kw: "landing squash bounce", help: "A small give when a piece arrives, the castling rook too." }),
      seg("toastPlace", "Where notices appear", [["panel", "Over the moves"], ["board", "Over the board"]], { kw: "toast messages notifications place position", help: "Short messages such as Hint or Premove cancelled. Over the moves: they never cover a piece. On a phone they are at the bottom." }),
      tog("toastQueue", "Notices take turns", { kw: "toast messages overlap queue", help: "A new notice waits until the one showing can be read, and never covers the Brilliant banner." }),
      tog("wakeLock", "Keep the screen awake during a game", { kw: "sleep dim screen lock phone laptop", help: "While you play or watch, so a long think does not dim the screen. Where the browser allows it." }),
      tog("movePeek", "Hover a move to see its position", { kw: "preview tooltip move list mini board", help: "In the move list, the board after that move, and its label." }),
      tog("leaveGuard", "Ask before leaving in the middle of a game", { kw: "close tab warning beforeunload", help: "The browser asks before the page is closed or reloaded while you are playing. (Never lose a game keeps it anyway.)" }),
    ] },
    { id: "commentary", title: "Commentary", icon: '<path d="M4 5h16v10H9l-5 4z"/><path d="M8 9h8M8 12h5"/>',
      help: "The AI champion talks the game through in one voice, written fresh by a language model on this computer; or Sam explains the plans while Riley reacts. The big screen (/tv) hears the same, with these settings.", items: [
      seg("booth", "Commentary booth", [["games", "Watch and tournaments"], ["always", "Every game"], ["off", "Off"]], { kw: "commentators sam riley", repaint: true }),
      seg("boothBrain", "Who commentates", [["ai", "The AI champion"], ["classic", "Sam and Riley"]], { show: () => S.booth !== "off", repaint: true, kw: "ai llm ollama champion grandmaster natural personalised commentator",
        help: "The AI champion: one former world champion at the microphone, every remark written fresh for this game by a language model on this computer (Ollama). Sam and Riley: the built-in pair, from ready-made sentences. Without Ollama, Sam and Riley fill in." }),
      champBox,
      tog("usageChip", "Usage meter under Engines", { kw: "usage meter limit quota api calls keys today count free allowance", on: "settings",
        help: "A chip by the music button: how much of the online services' free allowance is used today. Click it for everything: each service, key and model, what is left, which keys are resting, the voices, and the last 14 days." }),
      tog("usageWarn", "Warn when a free limit is nearly used", { kw: "usage limit warning quota toast", show: () => S.usageChip !== false }),
      tog("askBtn", "Commentator button (Ask)", { show: () => S.booth !== "off", on: "settings", kw: "ask commentator now button speak talk press position",
        help: "Press it (or the C key) and the commentator talks about the position on the board at that moment, in any game or on the analysis board." }),
      tog("askSpeak", "Say the answer aloud", { show: () => S.booth !== "off" && S.askBtn !== false, kw: "ask commentator speak voice read", help: "Even when the commentary is not being read out." }),
      tog("askKey", "The C key asks the commentator", { show: () => S.booth !== "off" && S.askBtn !== false, kw: "shortcut key c ask commentator" }),
      tog("champArrows", "Grey arrows for the moves the champion talks about", { show: () => S.booth !== "off" && (S.boothBrain || "ai") === "ai", kw: "arrows board show explain commentator grey lines",
        help: "While a remark is shown or said, the moves it names (from the engine's lines, the threat or the move just played) are drawn on the board in grey, in the order they are said." }),
      tog("champLocal", "Use this computer when no online key can answer", { show: () => S.booth !== "off" && (S.boothBrain || "ai") === "ai", repaint: true, kw: "ollama local fallback offline",
        help: "Ollama, if it is installed: slower and much weaker at chess, so only as a last resort. Off: Sam and Riley fill in instead." }),
      seg("champSpeed", "Quick or deep", [["fast", "Fast"], ["best", "Best model"]], { show: () => S.booth !== "off" && (S.boothBrain || "ai") === "ai", kw: "speed latency slow quick commentator delay model",
        help: "Fast: each remark on a move goes to the quickest good model and the champion starts speaking after its first sentence, so it keeps up with the game. Best model: the strongest model every time, a few seconds later. Your questions and the final verdict always get the best model." }),
      seg("champLen", "How long the champion talks", [["short", "Short"], ["normal", "Normal"], ["long", "In depth"]], { show: () => S.booth !== "off" && (S.boothBrain || "ai") === "ai", kw: "ai remark length words" }),
      tog("champYou", "The champion may talk to you", { show: () => S.booth !== "off" && (S.boothBrain || "ai") === "ai", kw: "ai address viewer coach you",
        help: "When you are the one playing, the champion can speak to you directly, like a coach beside the board. Off: always about the players, never to you." }),
      tog("boothVoice", "Read the commentary aloud", { help: "Two voices, using what this computer has. Click anywhere once to switch them on.", show: () => S.booth !== "off", on: "settings" }),
      seg("boothTalk", "How much they talk", [["key", "Key moments only"], ["normal", "Normal"], ["chatty", "Chatty"]], { show: () => S.booth !== "off",
        help: "Key moments only: brilliant moves, blunders, the queen, the clock and the result. Chatty: Sam explains the plan every couple of moves." }),
      seg("boothLag", "Keep up with the game", [["strict", "Only the latest move"], ["normal", "Normal"], ["relaxed", "Relaxed"]], { show: () => S.booth !== "off", kw: "lag delay behind late old busy",
        help: "When the computer is busy or the game is fast, lines about moves the game has already left behind are skipped. Only the latest move: they talk about nothing older. Relaxed: a big moment is still said a few moves later." }),
      rng("boothRate", "Speaking speed", 0.7, 1.6, 0.05, v => v.toFixed(2) + "×", { show: () => S.booth !== "off" && S.boothVoice, kw: "voice rate fast slow" }),
      rng("boothVolume", "Commentary volume", 0, 100, 5, pct, { show: () => S.booth !== "off" && S.boothVoice, kw: "voice loud" }),
      seg("boothDock", "Where the commentary shows", [["panel", "In the panel"], ["float", "Floating"]], { show: () => S.booth !== "off", kw: "commentary box panel overlay floating dock place",
        help: "In the panel: a box on the Moves tab, under the moves, that stays put (fold it with its − button). Floating: a small box over the page that you can drag anywhere." }),
      seg("boothLines", "Lines shown", [[1, "1"], [2, "2"], [3, "3"], [4, "4"], [5, "5"]], { show: () => S.booth !== "off", help: "How many of the latest lines the commentary box shows." }),
    ] },
    { id: "voices", title: "Voices", icon: '<path d="M12 4a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V7a3 3 0 0 1 3-3z"/><path d="M6 11a6 6 0 0 0 12 0M12 17v3"/>',
      help: "Who speaks, and in which voice: the commentators, the move reader and the piece voices. With Voicebox they speak in natural voices made on this computer; without it, in the computer's own voices.", items: [
      seg("voiceEngine", "Voices from", [["auto", "Best available"], ["voicebox", "Voicebox only"], ["online", "Online voices"], ["browser", "This computer"]], { kw: "voicebox tts natural robotic speech synthesis online edge cloud", repaint: true,
        help: "Best available: Voicebox when its app is running (natural voices made on this computer), and online voices when it is not. Online voices: Microsoft's natural voices, free and without a key, plus Orpheus and Gemini for the AI champion if you added their keys. This computer: the voices Windows has (robotic). A line that fails is read by the next voice, and last by the computer's own." }),
      netBox,
      seg("voicePremium", "The AI champion's voice", [["auto", "Best free"], ["gemini", "Gemini first"], ["groq", "Orpheus"], ["off", "Like the others"]], { kw: "champion commentator premium voice gemini orpheus groq",
        show: () => S.voiceEngine !== "browser",
        help: "Best free: Orpheus (Groq) for the champion's remarks while its free limit lasts (about 100 lines a day), then the usual voice; it answers in about a second. Gemini first: Gemini for every remark until its limit (about 10 a day): the most human, but each line takes a few seconds more. Like the others: the champion's own Voicebox or Microsoft voice. Needs the keys you added for the AI commentator." }),
      vbBox, vbRoles,
      tog("voiceBots", "A different voice for each bot", { kw: "bot voice profile each announce moves who is playing ear",
        help: "Each bot reads its own moves in a voice and pace of its own (when Read moves aloud is on), so you can tell who is playing by ear. Off: every move is read by the move reader.", repaint: true }),
      botVoicesBox,
      tog("voiceMood", "Say it with feeling", { show: () => S.voiceEngine !== "browser", kw: "emotion mood excited",
        help: "Riley is quicker when excited and Sam slower when bored; engines that take a direction (Qwen) are also told the mood." }),
      seg("voiceClean", "Smooth harsh S sounds", [["auto", "Auto"], ["off", "Off"], ["gentle", "Gentle"], ["strong", "Strong"]], { show: () => S.voiceEngine !== "browser", kw: "distort distorting distortion scratchy harsh sibilant de-esser crackle noise tinny sound quality voicebox",
        help: "If the voices sound scratchy or distorted, this softens the loud S and SH sounds as each line plays. Auto measures each line and cleans only the harsh ones. Strong also takes the very top off, which is a little duller. Takes effect on the next line." }),
      rng("voiceCleanBias", "Auto: how early it steps in", -0.5, 0.5, 0.1, v => (v === 0 ? "normal" : v < 0 ? "sooner " + Math.abs(v) : "later " + v), { show: () => S.voiceEngine !== "browser" && (S.voiceClean || "auto") === "auto", kw: "auto sensitivity harsh threshold voice clean",
        help: "Lower: even slightly sharp lines are cleaned. Higher: only the harshest are. 'Sounds harsh' and 'Sounds dull' in Check the sound move this." }),
      vcCheck,
      tog("voiceLimit", "Keep every word at an even level", { show: () => S.voiceEngine !== "browser", kw: "limiter loud clipping crackle distort volume compress",
        help: "A limiter on the voices, so a word that comes out louder than the rest does not crackle on the speakers." }),
      tog("voicePrep", "Make lines ahead", { show: () => S.voiceEngine !== "browser", kw: "prefetch latency delay lag ready",
        help: "Each line is made as soon as it is written, so it is ready when its turn comes. Off: made only when it is about to be said (less work, more waiting)." }),
    ] },
    { id: "variantboard", title: "Variant board", icon: '<path d="M4 4h16v16H4zM4 12h16M12 4v16"/>',
      help: "The game screen of the Variant lab (Modes, Variant lab). It uses your board colours, frame, pieces, sounds and animation speed from the other sections; these switches are for the parts that are its own.", items: [
      tog("vbSlide", "Pieces slide", { kw: "variant fairy animation move", help: "A piece glides to its square (the speed is Animation, Move speed). Off: it jumps." }),
      tog("vbHop", "Knight-like pieces hop", { show: () => S.vbSlide !== false, kw: "variant jump leap", help: "Pieces that leap like a knight (the Nightrider's cousins, the Camel...) hop over the others." }),
      tog("vbLift", "Pieces lift as they land", { show: () => S.vbSlide !== false, kw: "variant bounce squash" }),
      tog("vbCapFx", "Captured pieces fade out", { show: () => S.vbSlide !== false, kw: "variant capture" }),
      tog("vbDrag", "Drag and drop", { kw: "variant mouse move", help: "Pick a piece up and drop it. Settings, Moving pieces decides whether clicking works as well." }),
      tog("vbDots", "Show where the selected piece can go", { kw: "variant legal moves dots hints" }),
      tog("vbLast", "Mark the last move", { kw: "variant highlight" }),
      tog("vbCheck", "Red glow on a king in check", { kw: "variant" }),
      tog("vbHill", "Mark the hill squares", { kw: "variant king of the hill centre" }),
      tog("vbCoords", "Coordinates", { kw: "variant files ranks letters numbers", help: "Follows Board, Coordinates (inside, on every square, outside)." }),
      tog("vbBadges", "Badges on the fairy pieces", { kw: "variant archbishop chancellor letters", help: "The small tag that tells the new pieces from the ordinary ones. They keep their colour glow either way." }),
      tog("vbSound", "Sounds", { kw: "variant move capture check" }),
      tog("vbEval", "Evaluation bar", { kw: "variant engine who is ahead", help: "The engine looks at each position and the bar shows who is ahead." }),
      tog("vbEvalNum", "Number on the bar", { show: () => S.vbEval !== false, kw: "variant" }),
      tog("vbLines", "Engine's best moves", { kw: "variant top lines analysis", help: "The three best moves with their scores, under the board." }),
      tog("vbLabels", "Move labels", { kw: "variant best good mistake blunder feedback", help: "Best, Good, Inaccuracy, Mistake and the rest, on the board and in the move list." }),
      tog("vbLabelBot", "Label the bot's moves too", { show: () => S.vbLabels !== false, kw: "variant" }),
      tog("vbArrow", "Always show the best move as an arrow", { kw: "variant hint engine", help: "Off: only while you hold the Hint button (key H)." }),
      rng("vbSeconds", "Engine time per position", 0.2, 3, 0.1, v => (+v).toFixed(1) + " s", { kw: "variant analysis depth think", help: "More time means steadier labels. The bot is never slowed down: it is analysed while you think." }),
      tog("vbList", "Move list", { kw: "variant moves notation" }),
      tog("vbCaptured", "Captured pieces and material", { kw: "variant" }),
      tog("vbGuide", "Piece guide", { kw: "variant how pieces move diagrams" }),
      tog("vbKeys", "Keyboard keys", { kw: "variant arrows home end f h backspace", help: "Left/Right/Home/End step through the game, F flips, H shows the hint, Backspace takes back." }),
      seg("vbClock", "Clock", [[0, "None"], [1, "1 min"], [3, "3 min"], [5, "5 min"], [10, "10 min"], [15, "15 min"]], { kw: "variant time control", help: "Also under the board when you start a game." }),
      rng("vbInc", "Time added after each move", 0, 15, 1, v => v + " s", { show: () => +S.vbClock > 0, kw: "variant increment" }),
      rng("vbBotDelay", "Least time the bot takes to move", 0, 2000, 50, v => (v / 1000).toFixed(2) + " s", { kw: "variant bot delay pace", help: "So a quick reply does not feel like a flicker." }),
    ] },
    { id: "spellcards", title: "Spell Chess", icon: '<rect x="3.5" y="5" width="10" height="14" rx="1.6" transform="rotate(-10 8.5 12)"/><rect x="10.5" y="4" width="10" height="14" rx="1.6" transform="rotate(8 15.5 11)"/>',
      help: "Chess with a hand of cards (Modes, Spell Chess; and the battles of Conquest). One card a turn, before your move, paid for with Tempo.", items: [
      tog("cardsOn", "Spell Chess", { kw: "spell cards card duel menu tile", help: "Off: Spell Chess leaves the menu. A card game already under way plays on." }),
      tog("cardsDraft", "Draft your hand", { kw: "spell cards draft pick choose deck", help: "Before a game of Spell Chess, pick each card of your hand from three. Off: the hand is dealt at random. (Conquest battles are always dealt.)" }),
      tog("cardsSurge", "Surge: captures and checks give Tempo", { kw: "spell cards tempo energy capture check aggressive", help: "Each capture or check gives the side that made it a point of Tempo, so bold play pays for more spells." }),
      tog("cardsNew", "Traps and Mirror in the deck", { kw: "spell cards counterspell mine mirror trap", help: "Counterspell (set face down: their next card fizzles), Mine (hidden on a square: the first enemy piece to step on it is destroyed) and Mirror (cast their last card yourself). The bot uses them too, and its traps stay hidden." }),
      tog("cardsTips", "Tips in your first games", { kw: "spell cards tutorial help tips guide learn", help: "Short tips the first time something happens: your first turn, a Surge, a trap, your ultimate ready. Each shows once. The full guide is in Spell Chess, How to play." }),
      tog("cardsHeroes", "Heroes", { kw: "spell cards hero passive ultimate wintermere ironclad sage magpie mason", help: "Each side has a hero: a passive power, and an ultimate once a game that charges (+1 each turn, +1 each capture). The ultimate is not a card: no Tempo, and you can still play a card that turn. Pick yours in the Spell Chess sheet." }),
      tog("cardsCollect", "Collection and shards", { kw: "spell cards unlock shards collection progress", help: "Every card game earns shards (a win 30, a draw 15, a loss 8). Spend them in Spell Chess, Deck and collection, on new cards and heroes. Off: every card and hero is open." }),
      tog("cardsDeck", "Play from your deck", { kw: "spell cards deck building draw pile", help: "You draw from your own deck of ten cards (Spell Chess, Deck and collection), shuffled, instead of from every card you own." }),
      tog("cardsExpansion", "New cards: Channel, Recall, Phalanx, Blizzard, Siphon, Scry, Silence, Rally, Ascend, Banish", { kw: "spell cards expansion channel recall phalanx blizzard", help: "Channel (+2 Tempo), Recall (draw two), Phalanx (shield the pieces around your king), Blizzard (freeze a 3×3 area). With Collection on, they are unlocked with shards; the bot may hold them." }),
      tog("cardsChain", "Chain: a card three turns running gives Tempo", { kw: "spell cards combo chain streak bonus", help: "Play a card on three turns in a row and gain a point of Tempo. A turn without a card breaks the chain." }),
      seg("cardsBotSkill", "How the bot plays its cards", [["casual", "Casual"], ["clever", "Clever"], ["ruthless", "Ruthless"]], { kw: "spell cards bot difficulty smart combo", help: "Casual: plays cards loosely and misses some. Clever: weighs each card with the engine and saves Tempo for a dearer card when the gain now is small. Ruthless: thinks longer, plays every card that helps, and times its traps." }),
      tog("cardsBot", "The bot plays cards too", { kw: "spell cards opponent ai", help: "It looks at each card with a quick engine search and plays the one that helps it most, more cleverly the stronger the bot." }),
      tog("cardsHidden", "The bot's cards stay face down", { kw: "spell cards hidden secret traps count tempo name reveal", help: "You see that the bot played a card and what it changed on the board, not which card it was, how many traps lie or how much Tempo it has. When the game is over, every card is turned up. The bot doesn't look at yours either." }),
      tog("cardsLegend", "Legendary cards in the deck", { kw: "spell cards knighting sabotage rare", help: "Knighting and Sabotage. They cost the most Tempo and change the most." }),
      seg("cardsHand", "Starting hand", [[3, "3 cards"], [4, "4 cards"], [5, "5 cards"]], { kw: "spell cards deal draw", help: "Each side then draws a card every third turn, up to five." }),
      seg("cardsTempo", "Tempo at the start", [[0, "0"], [1, "1"], [2, "2"], [3, "3"], [4, "4"]], { kw: "spell cards energy mana cost", help: "Then 1 more at the start of each of your turns, up to 6." }),
      tog("cardsAnim", "Card animations", { kw: "spell cards reveal flip burst effects motion", help: "The card flying to the middle of the board, the bursts where it lands. Off: a short note instead." }),
      tog("cardsPeek", "Large card on hover", { kw: "spell cards big preview read zoom hover hold", help: "Point at a card in your hand (or hold a finger on it) to see it large, with its full text and, if it can't be played now, why." }),
      tog("cardsTilt", "Cards lean towards the pointer", { kw: "spell cards tilt hover 3d" }),
      seg("cardsFx", "Card effects", [["full", "Cinematic"], ["lite", "Light"], ["off", "Off"]], { kw: "spell cards particles sparks effects animation quality cinematic performance", help: "Cinematic: light, sparks, frost, fire and shock waves where cards land, drawn only while they play. Light: the same with far fewer particles, for a slower computer. Off: no effects (Card animations still fly the card in)." }),
      tog("cardsTaunts", "The bot talks back", { kw: "spell cards taunt chat lines voice hero", help: "Its hero's lines when it casts, uses its ultimate, counters your card or sets off a mine. Needs bot chat on (Settings, Bots)." }),
      tog("cardsQuests", "Daily quests", { kw: "spell cards quests daily challenges shards rewards", help: "Three quests a day (win a duel, play a legendary, freeze pieces...), each paying shards. Shown in Spell Chess, Play." }),
      tog("cardsSound", "Card sounds", { kw: "spell cards audio whoosh chime" }),
      tog("cardsLog", "Card log on the Moves tab", { kw: "spell cards history played" }),
    ] },
    { id: "conquest", title: "Conquest", icon: '<path d="M4 6.5 9 4l6 2.5L20 4v13.5L15 20l-6-2.5L4 20z"/><path d="M9 4v13.5M15 6.5V20"/>',
      help: "The war-table campaign (Modes, Conquest): take territories from four bot houses, one game at a time.", items: [
      tog("conquestOn", "Conquest", { kw: "campaign map war territories houses menu tile", help: "Off: the Conquest tile leaves the Menu. Your campaign is kept." }),
      seg("conquestDifficulty", "Difficulty of a new campaign", [["squire", "Squire"], ["knight", "Knight"], ["warlord", "Warlord"]], { kw: "campaign hard easy strength", help: "Squire: weaker guardians and 7 Resolve. Knight: as designed, 5 Resolve. Warlord: stronger guardians, 3 Resolve and more raids." }),
      seg("conquestClock", "Clock in the battles", [["3+2", "3+2"], ["5+3", "5+3"], ["10+5", "10+5"], ["none", "None"]], { kw: "campaign time control" }),
      tog("conquestTrial", "The Trial: a first game sets your rating", { kw: "campaign trial rating atlas placement balance", help: "A new campaign starts with one game against Atlas (about 1600). Its result sets your rating for the campaign; you can retake it once. Off: no Trial." }),
      tog("conquestBalance", "Help against guardians above your rating", { kw: "campaign balance handicap odds help power-ups", help: "From the Trial's rating: a guardian 250 above you gives +1 Tempo; 500 above, a card more; 550, it starts without a knight; 900, without a rook; 1300, without its queen." }),
      tog("conquestSpoils", "Spoils: choose a reward for every land you take", { kw: "campaign spoils rewards perks war cards boons loot", help: "One of three: a war card that starts every battle in your hand, a lasting boon, or gold. Harder lands (a higher tier, a capital, a guardian far above your rating) give finer and legendary spoils." }),
      tog("conquestMuster", "The houses muster every fifth turn", { kw: "campaign difficulty scaling guards stronger challenge", help: "Some of their guardians grow stronger as the campaign goes on, so the island gets harder the longer you take (and their lands' spoils richer). Off: their guardians stay as they are." }),
      tog("conquestCamp", "Gold, the War camp and walls", { kw: "campaign gold shop relics supplies walls upgrades progression", help: "Battles and taxes bring gold. At the War camp buy relics (kept all campaign) and supplies (for the next battle), and build walls on your lands. Off: none of it." }),
      tog("conquestCards", "Battles are Spell Chess", { kw: "campaign spell cards perks tempo", help: "The perks of your lands (Forge, Library, Shrine...) then give you cards and Tempo. Off: plain chess." }),
      tog("conquestRaids", "The houses raid your lands", { kw: "campaign defend attack enemy turn", help: "After some of your turns a house attacks one of your lands and you defend it in a game. Off: they only hold what they have." }),
      tog("conquestAnim", "Map animations", { kw: "campaign capture flood motion", help: "Lands filling with colour when they change hands, the army marching. Off: the map changes at once." }),
      tog("conquestNames", "Land names on the map", { kw: "campaign labels territories" }),
    ] },
    { id: "analysis", title: "Analysis and review", icon: '<path d="M4 19V5M4 19h16M8 15l3-4 3 2 5-6"/>', items: [
      tog("evalbar", "Evaluation bar", { on: "eval" }),
      tog("evalBtn", "Evaluation bar button", { on: "toolbar", kw: "evaluation bar button toggle quick switch shortcut key e", help: "Under the moves or in More, a button that turns the evaluation bar on or off (the E key does the same; the key can be changed under Keyboard shortcuts)." }),
      maiaBox,
      seg("evalFmt", "Show evaluations as", [["pawns", "Pawns (+1.2)"], ["win", "Win chance (62%)"], ["both", "Both"]], { on: "eval" }),
      rng("mpv", "Engine lines in analysis", 1, 5, 1, v => String(v)),
      tog("deep", "Deep analysis", { kw: "stockfish full power speed nps fast every core hash threads meter",
        help: "Stockfish on the analysis board gets the whole computer: every core the power level allows and a bigger hash table, at normal priority. The parts switched on below pause while it lasts, and a speed meter shows how fast it searches. Also in the command bar (Ctrl+K)." }),
      tog("deepCompare", "Deep analysis: pause the comparison engines", { kw: "mr brilliant boa compare", help: "The panel comparing Stockfish, Mr. Brilliant and Boa stops searching." }),
      tog("deepMaia", "Deep analysis: pause Maia", { kw: "move for a rating pressure future sight human", help: "Move for a rating, Pressure and Future sight wait." }),
      tog("deepLook", "Deep analysis: pause the look back", { kw: "lookback backfill labels skipped moves", help: "Moves you skipped past are not filled in afterwards. The move on the board always gets its label." }),
      tog("deepFx", "Deep analysis: rest the decorative effects", { kw: "animation particles glow shimmer calm", help: "Particles, shimmer, the 3D bursts and the thinking decorations; labels still appear." }),
      tog("deepMeter", "Deep analysis: speed meter", { kw: "nps positions per second depth hash", help: "Positions a second now, on average and at best, the depth, how full the hash table is, and a graph." }),
      seg("deepThreads", "Deep analysis: threads", [["all", "Every core"], ["all-1", "All but one"]], { kw: "cores cpu", help: "All but one leaves a core for the browser, which can make the page smoother on a busy computer." }),
      seg("deepHash", "Deep analysis: hash table", [["auto", "Auto"], ["1024", "1 GB"], ["2048", "2 GB"], ["4096", "4 GB"]], { kw: "memory ram tt", help: "Auto: an eighth of the computer's memory, between 1 and 4 GB. Never more than a third of the memory, and the power level (Settings, Power) sets the ceiling." }),
      tog("anaLabels", "Move labels in analysis", { on: "render", kw: "move feedback labels brilliant blunder analysis board",
        help: "Brilliant!!, Great!, Mistake? and the rest on the analysis board. (Move quality while playing is for your games.)" }),
      tog("anaBackfill", "Look back at the position before a move", { show: () => S.anaLabels !== false, kw: "missing labels feedback quick moves",
        help: "A label needs the position before the move searched too. If you moved quickly, or came to a position by jumping or loading a game, the engine looks back at it for a moment first, so the move still gets its label. Moves you skipped past are filled in too, one at a time, while the engine thinks about the position you are at." }),
      tog("maiaGrade", "Grade moves in Maia-only analysis", { on: "render", kw: "maia only labels move feedback brilliant blunder engine quiet",
        help: "When the analysis board shows Maia only, the engine still searches quietly so your moves get their labels and animations. Its lines, arrows and evaluation stay hidden. Off: no engine at all, and no labels." }),
      seg("anaSettle", "Sounds wait until the label is sure", [["quick", "Briefly"], ["normal", "Normal"], ["sure", "Until very sure"]], { kw: "live analysis label flicker change provisional thinking longer brilliant sound banner",
        help: "In live analysis the label shows at once and keeps being re-judged for as long as the engine thinks (it never stops on its own). The Brilliant banner, the Great sound and the \u201cThinking longer\u201d note wait until the label has settled, so they come once." }),
      seg("fbStyle", "Move feedback", [["rich", "Animated"], ["classic", "Classic"]], { on: "render", kw: "animation effects labels badge brilliant blunder trail ring arrows",
        help: "Animated: each label arrives its own way, the ring around it fills as the engine grows sure, Brilliant moves leave a trail of light, bad moves show the reply that punishes them and the better move, the evaluation bar reacts, and each label has a short sound. Click a label in the move list to see its moment again. Classic: the labels as they were." }),
      seg("fbSound", "Label sounds", [["all", "Every label"], ["big", "Big moments only"], ["off", "Off"]], { show: () => S.fbStyle !== "classic", kw: "tone chime" }),
      fbPresetBox, fbEffectsBox,
      seg("reviewNodes", "Review depth", [[600, "Fast"], [1200, "Normal"], [3000, "Deep"], [6000, "Very deep"]], { help: "How hard each position is searched in a game review." }),
      seg("clsModel", "Move labels", [["chesscom", "Chess.com (Classification V2)"], ["classic", "Tabula classic"]], { on: "bril",
        help: "Chess.com: expected points from the evaluation and the player's rating, cut at 0.02 / 0.05 / 0.10 / 0.20, with Great, Miss and Brilliant as chess.com defines them. Classic: Tabula's win chance and your own cut-offs." }),
      rng("thr.excellent", "Excellent: loses less than", 0.5, 5, 0.5, pct, { help: "Win chance given up. Above each line a move drops a class.", show: () => S.clsModel === "classic", on: "bril" }),
      rng("thr.good", "Good: less than", 2, 10, 0.5, pct, { show: () => S.clsModel === "classic", on: "bril" }),
      rng("thr.inaccuracy", "Inaccuracy: less than", 5, 20, 1, pct, { show: () => S.clsModel === "classic", on: "bril" }),
      rng("thr.mistake", "Mistake: less than (more is a blunder)", 10, 35, 1, pct, { show: () => S.clsModel === "classic", on: "bril" }),
      brilPresetBox,
      rng("bril.near", "Brilliant: how close to the best move", 0, 6, 0.5, v => (v ? `within ${v}%` : "only the best move"), { on: "bril", help: "Win chance it may give up against the engine's best move." }),
      seg("bril.sac", "Brilliant: what it must give up", [[1, "Any material"], [2, "A piece or the exchange"], [3, "A whole piece"], [5, "A rook or more"]], { on: "bril", help: "Net, after the opponent's best captures (static exchange)." }),
      rng("bril.after", "Brilliant: not worse than, after it", 20, 60, 1, v => `${v}%+`, { on: "bril", help: "The mover's win chance once it is played." }),
      rng("bril.won", "Brilliant: not already winning without it", 80, 100, 1, v => (v >= 100 ? "off" : `under ${v}%`), { on: "bril", help: "With the best other move. If that already wins, the sacrifice is only a nice way to win." }),
      tog("bril.endgame", "Brilliant in endgames: only the only good move", { on: "bril" }),
      rng("bril.onlyGap", "Endgames: better than the next move by", 5, 25, 1, v => `${v}%`, { on: "bril", show: () => S.bril.endgame }),
      tog("bril.ignored", "Leaving an attacked piece counts as a sacrifice", { on: "bril", help: "Playing a stronger move instead of saving it, when it could have been saved." }),
      tog("bril.forced", "Getting out of check is never brilliant", { on: "bril", help: "No choice, no credit." }),
      tog("bril.promo", "A promotion is never brilliant", { on: "bril" }),
      seg("bril.illusion", "When the material comes straight back", [[0, "Still counts"], [2, "Not within 2 plies"], [4, "Not within 4 plies"]], { on: "bril", help: "Along the engine's line after the move: a sacrifice that wins the material straight back is only a trick." }),
      tog("bril.generous", "More generous for lower ratings", { on: "bril", help: "As chess.com does: closer moves, cheaper sacrifices and worse positions count for newer players (fully at 800 and below, not at all from 1800). Your moves are judged at your rating, a bot's at its own." }),
      brilTestBox,
      rng("greatGap", "Great: only good move by", 5, 25, 1, pct, { help: "How much better than the second-best move.", on: "bril" }),
    ] },
    { id: "layout", title: "Layout", icon: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M14 4v16"/>', help: "Where everything goes, and what is on screen.", items: [
      seg("players", "Names and clocks", [["panel", "In the panel"], ["side", "Beside the board"], ["stack", "Above and below"]], { on: "layout", kw: "player bar clock name layout bigger board side column", help: "In the panel, the board can use the whole height of the window. (On a phone they are always above and below.)" }),
      seg("toolbar", "Action buttons", [["panel", "In the panel"], ["board", "Under the board"]], { on: "layout" }),
      barBox,
      seg("side", "The panel is on the", [["right", "Right"], ["left", "Left"]], { on: "layout" }),
      rng("panel", "Panel width", 320, 560, 10, v => v + " px", { on: "layout" }),
      panelChecks, orderBox,
      tog("liveLines", "Engine lines above the moves", { on: "render", help: "On the analysis board (and in Watch with Analyse live): the evaluation, the best lines, or Maia's move for a rating. Off: they are on the Engine and Insight tabs." }),
      tog("railNames", "Names in the menu", { on: "look", help: "Off: only pictures, and a slimmer menu." }),
      tog("railHover", "Menu lists open under the mouse", { help: "Off: they open with a click." }),
      seg("startOn", "When Tabula opens", [["home", "Show Home"], ["board", "Go straight to the board"]]),
      tog("tabAlert", "Show \u201cYour move\u201d in the tab title", { kw: "notification alert background title", help: "When Tabula is in a tab you are not looking at and the bot has moved, or the game has ended." }),
      tog("stResume", "Settings opens where you left off", { kw: "remember last section scroll position reopen search", help: "Off: it always opens on the first page." }),
    ] },
    { id: "keys", title: "Shortcuts", icon: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h1M11 10h1M15 10h2M7 14h10"/>', items: [keysBox] },
    { id: "features", title: "More features", icon: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>', items: [
      seg("tourMoveLimit", "Tournament: move limit", [[200, "100 moves"], [300, "150 moves"], [500, "250 moves"], [0, "No limit"]], { help: "A game still going then is scored a draw." }),
      tog("tourClockOn", "Tournament: allow a clock", { kw: "bot tournament watch timed clock time control flag", help: "Off: the Bot tournament sheet has no clock choice and every game uses seconds per move." }),
      seg("tourClock", "Tournament: clock", [["none", "No clock"], ["1+0", "1+0"], ["2+1", "2+1"], ["3+0", "3+0"], ["3+2", "3+2"], ["5+0", "5+0"], ["5+3", "5+3"]], { show: () => S.tourClockOn !== false, kw: "bot tournament watch timed clock time control blitz bullet",
        help: "The clock both bots play on in a Bot tournament (also on the sheet). A bot that runs out of time loses the game, as in a real event; time odds do not apply." }),
      tog("tourStrip", "Tournament: live standings on the board", { kw: "bot tournament strip leaders progress", help: "The small panel with the top three and the progress bar while a Bot tournament plays." }),
      tog("tourToasts", "Tournament: say each result", { kw: "bot tournament announce result toast", help: "A short message when a game ends, with the next pairing." }),
      tog("tourRandomOpen", "Tournament: random openings by default"),
      tog("playOn", "Variants and friends in the menu", { kw: "variants crazyhouse duck fog atomic friend online multiplayer two players", help: "The page with the well-known variants, two players on one screen and games with a friend on another network. Off: its tile leaves the Menu and Home." }),
      seg("playWhere", "Variants and friends open", [["here", "In this window"], ["window", "In a window of their own"]], { kw: "variants friend play page same window new tab popup browser", help: "In this window, Back to Tabula brings you back. While a Bot tournament is running they get their own window, so the bots can play on." }),
      seg("trainerRepeats", "Opening trainer: learned after", [[1, "1 right answer"], [2, "2 in a row"], [3, "3 in a row"], [4, "4 in a row"]]),
      seg("puzzleSource", "Puzzles to solve", [["all", "All"], ["bots", "The bots' brilliant moves"], ["you", "Your own"]]),
      seg("puzzleOrder", "Puzzle order", [["newest", "Newest first"], ["oldest", "Oldest first"], ["random", "Shuffled"]]),
      tog("puzzleAutoNext", "Next puzzle automatically after solving"),
      seg("coachMax", "Coach: notes per game", [[4, "4"], [8, "8"], [12, "12"], [20, "20"]]),
      tog("coachAuto", "Coach writes notes by itself", { help: "Off: a button asks first (each note is a short Stockfish search)." }),
      tog("whyHeat", "Why this move: heat map on the board"),
      seg("whySecs", "Why this move: how long Stockfish looks", [[0.25, "Quick"], [0.45, "Normal"], [1, "Long"], [2, "Longer"]]),
      tog("ladderCustom", "Bot ladder: list your bots too"),
    ] },
  ];
  const ITEM = {};
  SECTIONS.forEach(sc => sc.items.forEach(it => { it.sec = sc.id; ITEM[it.k || it.id] = it; }));
  // controls that need their own input handling
  document.addEventListener("input", e => {
    const t = e.target;
    if (t.dataset.box === "boardCustom") { S[t.dataset.side === "L" ? "boardL" : "boardD"] = t.value.toUpperCase(); S.board = "custom"; changed(customColours); }
  });
  document.addEventListener("change", e => {
    const t = e.target, b = t.dataset.box;
    if (b === "boardCustom") repaint();
    else if (b === "snd") { S.snd[t.dataset.ev] = t.checked; T.save(); if (t.checked) T.sound(t.dataset.ev, true); }
    else if (b === "panels") { S.panels[t.dataset.p] = t.checked; changed(panelChecks); }
    else if (b === "bgImage" && t.files && t.files[0]) loadBackground(t.files[0]);
    else if (b === "backup" && t.files && t.files[0]) importFile(t.files[0]);
    else if (b === "ownSet" && t.files && t.files.length) { uploadPieces([...t.files]); t.value = ""; }
  });

  // keys each section owns (for its Reset button and for presets)
  const keysOf = it => (it.k ? [it.k] : it.keys || []);
  const SNAP_KEYS = [...new Set(SECTIONS.flatMap(sc => sc.items.flatMap(keysOf)).map(k => k.split(".")[0]))];
  function snapshot() { const o = {}; for (const k of SNAP_KEYS) if (!SESSION.includes(k)) o[k] = clone(S[k]); return o; }
  function applySettings(o) {
    if (o && typeof o.pieces === "string") S.pieces = T.PIECESETS[o.pieces] ? o.pieces : "tabula";      // (first: "pl" is the look of the set in use)
    for (const [k, v] of Object.entries(o || {})) {
      if (k === "bgImage") continue;
      if (k === "pls") { S.pls = v && typeof v === "object" && !Array.isArray(v) ? clone(v) : {}; continue; }
      if (v && typeof v === "object" && !Array.isArray(v) && S[k] && typeof S[k] === "object" && !Array.isArray(S[k])) Object.assign(S[k], clone(v));
      else S[k] = clone(v);
    }
    if (!T.BOARDS[S.board] && S.board !== "custom") S.board = "midnight";
    if (!T.PIECESETS[S.pieces]) S.pieces = "tabula";
    T.save(); applyAll(); repaint();
  }
  function resetSection(id) {
    const sc = SECTIONS.find(x => x.id === id);
    for (const it of sc.items) for (const k of keysOf(it)) set(k, clone(defOf(k)));
    if (id === "keys") S.keys = {};
    T.save(); applyAll(); repaint(); T.toast(`${sc.title}: back to the defaults`, 1600);
  }
  function applyAll() {
    T.apply.theme(); T.apply.board(); T.apply.anim(); T.apply.layout(); applyLook();
    T.apply.pieces(); T.renderEval(); T.drawArrows(); T.renderToolbar(); T.renderKeysSheet();
    T.emit("settings", "*"); paintQuick(); paintPreview();
  }

  // ---------------------------------------------------------------- built-in presets: each changes only what it is about
  const BUILTIN = [
    { name: "Aurora (standard)", s: { skin: "hall", room: "aurora", board: "aurora", pieces: "glass", theme: "dark", bg: "midnight", accent: "", texture: "auto", frame: "table", corners: "rounded", font: "system", soundPack: "board", light: "off", coordStyle: "inside" } },
    { name: "Midnight study", s: { skin: "hall", room: "midnight", board: "club", pieces: "glass", theme: "dark", bg: "midnight", accent: "", texture: "auto", frame: "table", corners: "rounded", font: "system", soundPack: "board", light: "off", coordStyle: "inside" } },
    { name: "Crystal", s: { skin: "hall", room: "crystal", board: "prism", pieces: "prism", theme: "dark", bg: "midnight", accent: "", texture: "auto", frame: "table", corners: "rounded", font: "system", light: "pointer", three: true, crystalLive: true, px: clone(T.DEF.px), hl: clone(T.DEF.hl) } },
    { name: "Championship match", s: { skin: "hall", room: "midnight", board: "championship", pieces: "championship", theme: "dark", bg: "midnight", accent: "", texture: "auto", frame: "table", corners: "square", font: "system", soundPack: "board", light: "off", coordStyle: "outside" } },
    { name: "Tournament hall", s: { skin: "hall", board: "tournament", pieces: "classic", theme: "light", bg: "plain", accent: "#1E8C58", texture: "auto", frame: "shadow", corners: "square", font: "system", soundPack: "tourn", fx: "subtle", coordStyle: "outside", light: "off" } },
    { name: "Wooden set", s: { skin: "hall", room: "ember", board: "wood", pieces: "wood", theme: "dark", bg: "midnight", accent: "", texture: "auto", frame: "wood", corners: "square", font: "serif", soundPack: "board", fx: "subtle", light: "off" } },
    { name: "Marble", s: { skin: "hall", board: "marble", pieces: "marble", theme: "light", bg: "midnight", accent: "", texture: "auto", frame: "table", corners: "rounded", font: "serif", soundPack: "marble", light: "off" } },
    { name: "Neon night", s: { skin: "hall", room: "amethyst", board: "neon", pieces: "neon", theme: "dark", bg: "midnight", accent: "#FF4FD8", texture: "auto", frame: "glow", soundPack: "arcade", fx: "full", font: "system", light: "off" } },
    { name: "8-bit", s: { skin: "hall", room: "forest", board: "pixel", pieces: "pixel", theme: "dark", bg: "midnight", accent: "#7ED957", texture: "auto", frame: "line", corners: "square", soundPack: "arcade", font: "mono", anim: 120, light: "off" } },
    { name: "Prism glass (earlier look)", s: { skin: "prism", board: "prism", pieces: "prism", theme: "dark", bg: "midnight", accent: "", texture: "auto", frame: "glow", corners: "rounded", font: "barlow", soundPack: "board", fx: "full", coordStyle: "inside", three: true, crystalLive: true, light: "pointer", px: clone(T.DEF.px), hl: clone(T.DEF.hl) } },
    { name: "Blitz", s: { anim: 100, premove: true, premoveMax: 0, promo: "queen", moveMethod: "both", fx: "subtle", chat: false, afterGame: "board", lowTime: 20, confirm: false } },
    { name: "Training", s: { legal: true, threat: true, live: true, spotter: true, hints: "on", takebacks: "on", coordStyle: "all", evalFmt: "both", chat: true, afterGame: "review" } },
  ];

  // ---------------------------------------------------------------- export, import, background picture
  function exportFile() {
    // every setting (not just those on the Settings pages), but never what is happening now (SESSION)
    const data = { app: "tabula", kind: "settings", version: 2, date: new Date().toISOString(), settings: fullSnap(),
                   presets: read(PKEY, []), bots: T.bots(), bgImage: localStorage.getItem(BGKEY) || undefined };
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }));
    a.download = `tabula-settings-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 800);
    T.toast("Settings file saved to your downloads");
  }
  // only settings this Tabula knows, each of the right kind; anything else in the file is left out (and counted)
  function checkSettings(o) {
    const ok = {}, skipped = [];
    for (const [k, v] of Object.entries(o && typeof o === "object" ? o : {})) {
      const d = T.DEF[k];
      const fits = !(k in T.DEF) || SESSION.includes(k) ? false : d === null || d === undefined ? true
        : Array.isArray(d) ? Array.isArray(v) : typeof d === "object" ? !!v && typeof v === "object" && !Array.isArray(v) : typeof v === typeof d;
      if (fits) ok[k] = v; else skipped.push(k);
    }
    return { ok, skipped };
  }
  function importFile(file) {
    if (file.size > 8e6) { T.toast("That file is too big to be a Tabula settings file", 2600); return; }
    const r = new FileReader();
    r.onload = () => {
      let d; try { d = JSON.parse(r.result); } catch (e) { T.toast("That file is not a Tabula settings file", 2600); return; }
      if (!d || d.app !== "tabula" || !d.settings || typeof d.settings !== "object") { T.toast("That file is not a Tabula settings file", 2600); return; }
      const { ok, skipped } = checkSettings(d.settings);
      const diff = Object.entries(ok).filter(([k, v]) => differs(k, v)).length;
      const presets = Array.isArray(d.presets) ? d.presets.filter(p => p && typeof p.name === "string" && p.s && typeof p.s === "object") : [];
      const bots = Array.isArray(d.bots) ? d.bots.filter(b => b && Number.isInteger(b.slot)) : [];
      const pic = typeof d.bgImage === "string" && d.bgImage.startsWith("data:image/") ? d.bgImage : null;
      const parts = [`${Object.keys(ok).length} settings, ${diff} different from yours`];
      if (bots.length) parts.push(`${bots.length} bot${bots.length === 1 ? "" : "s"}`);
      if (presets.length) parts.push(`${presets.length} preset${presets.length === 1 ? "" : "s"}`);
      if (pic) parts.push("a background picture");
      const when = d.date && !isNaN(Date.parse(d.date)) ? ` Saved ${new Date(d.date).toLocaleString()}.` : "";
      pending = { name: file.name, ok, presets, bots, pic,
        summary: parts.join(", ") + "." + when + (skipped.length ? ` ${skipped.length} unknown or damaged entr${skipped.length === 1 ? "y is" : "ies are"} left out.` : "") + " Your current settings can be brought back with Undo." };
      repaint();
    };
    r.readAsText(file);
  }
  function applyImport() {
    const p = pending; if (!p) return;
    pending = null;
    remember(`Import of ${p.name}`);
    if (p.presets.length) write(PKEY, p.presets);
    if (p.pic) { try { localStorage.setItem(BGKEY, p.pic); } catch (e) { /* too big */ } }
    if (p.bots.length && T.setBots) T.setBots(p.bots);
    applySettings(p.ok);
    T.toast(`Imported ${p.name}${p.bots.length ? ` with ${p.bots.length} bot${p.bots.length === 1 ? "" : "s"}` : ""}`, 2400);
  }
  function loadBackground(file) {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, 1920 / Math.max(img.width, img.height)), cv = document.createElement("canvas");
      cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
      cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(url);
      let data = cv.toDataURL("image/jpeg", 0.84);
      try { localStorage.setItem(BGKEY, data); } catch (e) {
        try { data = cv.toDataURL("image/jpeg", 0.6); localStorage.setItem(BGKEY, data); } catch (x) { T.toast("That picture is too big for the browser's storage", 2600); return; }
      }
      S.bg = "image"; T.save(); applyLook(); repaint(); T.toast("Background set", 1400);
    };
    img.onerror = () => { URL.revokeObjectURL(url); T.toast("That file could not be opened as a picture", 2400); };
    img.src = url;
  }

  // ---------------------------------------------------------------- the page
  let query = "", activeSec = "page", onlyMine = false;
  const sheet = T.makeSheet("settingsSheet", "Settings", "settings");
  const head = $(".sheethead", sheet.wrap);
  head.insertAdjacentHTML("beforeend", '<input type="search" class="st-search" id="stSearch" placeholder="Search settings, e.g. arrows or volume" autocomplete="off" spellcheck="false">');
  head.insertAdjacentHTML("beforeend", '<button class="btn small st-mine" id="stMine" aria-pressed="false" title="Only the settings that are different from the defaults">What I changed</button>');
  head.appendChild($("[data-close]", head));
  sheet.body.className = "st-wrap";
  // (on a phone the list of pages is behind the button that names the page you are on)
  sheet.body.innerHTML = '<button class="st-pages" id="stPages" aria-expanded="false" aria-controls="stNav"></button><nav class="st-nav" id="stNav" aria-label="Settings sections"></nav><div class="st-main" id="stMain"></div>' +
    '<aside class="st-pv"><div class="glabel">Preview</div><div class="pv-wrap" id="pvWrap"></div><p class="tip">Changes apply straight away and are saved in this browser.</p>' +
    '<div class="pvbtns"><button class="btn small primary" id="pvStudio">Customise beside the board</button><button class="btn small" id="pvBril">Brilliant animation</button><button class="btn small" id="pvSound">Test the sounds</button></div></aside>';
  const nav = $("#stNav"), main = $("#stMain"), pages = $("#stPages");
  const showPages = on => { sheet.body.classList.toggle("pages", on); pages.setAttribute("aria-expanded", String(on)); };
  pages.onclick = () => showPages(!sheet.body.classList.contains("pages"));
  wire(main);
  $("#pvStudio").onclick = () => { sheet.close(); if (T.home && T.home.visible()) T.home.hide(); if (T.studio) T.studio.open(); };
  // where you left off (Settings, Page: Settings opens where you left off): the section, how far into it, and the search
  let saveT = 0;
  function rememberSpot() {
    clearTimeout(saveT);
    saveT = setTimeout(() => {
      if (sheet.wrap.hidden || S.stResume === false) return;
      const el = $(`#st-${activeSec}`);
      S.stLast = { sec: activeSec, off: el && !query ? Math.max(0, Math.round(main.scrollTop)) : 0, q: $("#stSearch").value || "" };
      T.save();
    }, 250);
  }
  $("#stSearch").addEventListener("input", e => { query = e.target.value.trim().toLowerCase(); showPages(false); paintMain(); rememberSpot(); });
  nav.onclick = e => {
    const b = e.target.closest("button[data-sec]"); if (!b) return;
    if (query) { query = ""; $("#stSearch").value = ""; paintMain(); }
    onlyMine = false; activeSec = b.dataset.sec; showPages(false); paintMain(); main.scrollTop = 0; rememberSpot();
  };
  $("#stMine").onclick = () => { showPages(false); onlyMine = !onlyMine; if (onlyMine && query) { query = ""; $("#stSearch").value = ""; } paintMain(); main.scrollTop = 0; };
  main.addEventListener("scroll", () => {
    if (!query && !onlyMine) rememberSpot();
  }, { passive: true });
  main.addEventListener("click", e => { const r = e.target.closest("[data-reset]"); if (r) resetSection(r.dataset.reset); });
  $("#pvBril").onclick = () => { T.sound("brilliant", true); const st = T.state(), last = st.hist[T.livePly() - 1]; sheet.close(); setTimeout(() => { T.ripple(last ? last.to : "e4"); T.brilliantBanner(last || { san: "Preview" }, ""); }, 120); };
  $("#pvSound").onclick = () => { ["move", "capture", "check"].forEach((k, i) => setTimeout(() => T.sound(k, true), i * 380)); };

  const matches = it => { if (!query) return true; const h = `${it.label} ${it.help || ""} ${it.kw || ""} ${(SECTIONS.find(s => s.id === it.sec) || {}).title}`.toLowerCase(); return query.split(/\s+/).every(w => h.includes(w)); };
  // the list on the left: every page under one of a few headings
  const NAV = [["Graphics and speed", ["graphics", "performance", "smooth", "animation"]], ["Look", ["page", "board", "pieces", "piecelook", "marks", "arrows", "crystal", "prismlook", "homescene"]], ["Playing", ["games", "moving", "bots", "thinking"]], ["Analysis", ["analysis", "brilliant"]], ["Sound", ["sound", "commentary", "voices"]],
    ["Modes", ["spellcards", "conquest", "variantboard", "features"]], ["Layout and data", ["layout", "keys", "presets", "desktop"]]];
  const secOn = sc => !sc.show || sc.show();
  // headings inside the long pages: where a new subject starts
  const SUBJECTS = {
    piecelook: PL ? Object.fromEntries(PL.CONTROLS.map(([n, list]) => ["pl." + list[0].k, n])) : {},
    analysis: { evalbar: "On the board", maiaMode: "Who looks at the position", deep: "Deep analysis", anaLabels: "Labels while you analyse", fbStyle: "How a label looks and sounds", reviewNodes: "Review", clsModel: "What earns each label", brilPreset: "Brilliant and Great" },
    graphics: { crystalLive: "3D", lampTone: "The lamp", gfxBlur: "Windows and big moments" }, marks: { "hl.last": "Highlights", legal: "Legal moves" }, arrows: { arrowW: "Shape", arrowGlow: "Light and movement", arrowFrames: "Squares", arrowPalette: "Colours", engArrows: "In analysis" }, games: { clockKind: "Clock and help", startPos: "The game", chat: "While you play" },
    bots: { botPace: "Thinking time", watchTc: "Watching two bots", shadowAdj: "Manners" }, smooth: { keepMoving: "Saving and resting", movePhys: "Moving pieces", toastPlace: "The page" },
    commentary: { booth: "The booth", usageChip: "Online services", askBtn: "Asking the commentator", champArrows: "The AI commentator", boothVoice: "Reading it aloud", boothDock: "On screen" },
    variantboard: { vbSlide: "Pieces", vbDots: "The board", vbSound: "Sound and analysis", vbList: "The panel", vbClock: "The clock" }, spellcards: { cardsOn: "Rules", cardsHeroes: "Heroes and collection", cardsBotSkill: "The bot", cardsLegend: "Cards at the start", cardsAnim: "Look and sound" },
    conquest: { conquestOn: "The campaign", conquestCards: "Battles and raids", conquestAnim: "The map" }, features: { tourMoveLimit: "Bot tournament", playOn: "Variants and friends", trainerRepeats: "Training", coachMax: "Coach and Why this move", ladderCustom: "Bot ladder" },
    page: { accent: "Colours and text" }, layout: { players: "The board and the panel", bar: "The buttons", side: "The panel", railNames: "The menu", startOn: "Opening Tabula" },
  };
  function navGroups() {
    const known = new Set(NAV.flatMap(g => g[1])), rest = SECTIONS.filter(sc => !known.has(sc.id)).map(sc => sc.id);
    return NAV.map(([name, ids]) => [name, (name === "Modes" ? ids.concat(rest) : ids).map(id => SECTIONS.find(sc => sc.id === id)).filter(sc => sc && secOn(sc))]);
  }
  function paintNav() {
    nav.innerHTML = navGroups().map(([name, scs]) => `<div class="st-navg"><h4>${esc(name)}</h4>${scs.map(sc => `<button data-sec="${sc.id}" class="${sc.id === activeSec && !query && !onlyMine ? "on" : ""}"><svg viewBox="0 0 24 24">${sc.icon}</svg>${esc(sc.title)}</button>`).join("")}</div>`).join("");
    const here = SECTIONS.find(sc => sc.id === activeSec), one = here && !query && !onlyMine;
    pages.innerHTML = `<svg viewBox="0 0 24 24">${one ? here.icon : '<path d="M4 6h16M4 12h16M4 18h16"/>'}</svg><b>${one ? esc(here.title) : "All pages"}</b><span>${SECTIONS.filter(secOn).length} pages</span><svg class="chev" viewBox="0 0 24 24"><path d="M6 9.5l6 6 6-6"/></svg>`;
    const n = SECTIONS.filter(secOn).reduce((a, sc) => a + sc.items.filter(it => isChanged(it) && !(it.show && !it.show())).length, 0), m = $("#stMine"); m.textContent = `What I changed${n ? ` (${n})` : ""}`; m.classList.toggle("on", onlyMine); m.setAttribute("aria-pressed", onlyMine);
    const on = $("button.on", nav); if (on && nav.scrollWidth > nav.clientWidth + 4) on.scrollIntoView({ block: "nearest", inline: "center" });
  }
  function paintMain() {
    const keep = main.scrollTop, all = !!query || onlyMine; if (!SECTIONS.some(sc => sc.id === activeSec && secOn(sc))) activeSec = "page";
    let html = "", found = 0;
    for (const sc of navGroups().flatMap(g => g[1])) {
      if (!all && sc.id !== activeSec) continue;
      const heads = all ? {} : SUBJECTS[sc.id] || {}; let h = "";           // (a heading waits for the first of its rows that shows)
      const items = sc.items.filter(it => (query ? matches(it) : onlyMine ? isChanged(it) : true)).map(it => { h = heads[it.k || it.id] || h; const row = renderItem(it), top = row && h ? `<h4 class="st-head">${esc(h)}</h4>` : ""; if (row) h = ""; return top + row; }).filter(Boolean);
      if (!items.length) continue;
      found += items.length;
      html += `<section class="st-sec" id="st-${sc.id}"><div class="st-sechead"><h3>${esc(sc.title)}</h3>${sc.help && !all ? `<p>${esc(sc.help)}</p>` : "<p></p>"}` +
        (sc.id !== "presets" && sc.id !== "desktop" && !all ? `<button class="st-reset" data-reset="${sc.id}">Reset this page</button>` : "") + `</div>${items.join("")}</section>`;
    }
    main.innerHTML = (query ? `<p class="st-found">${found ? `${found} setting${found === 1 ? "" : "s"} match “${esc(query)}”` : ""}</p>` : onlyMine && found ? `<p class="st-found">${found} setting${found === 1 ? " is" : "s are"} different from the defaults. The arrow beside each one puts it back.</p>` : "") +
      (html || `<div class="st-empty">${onlyMine ? "Everything is at its default." : `No setting matches “${esc(query)}”. Try a shorter word.`}</div>`);
    main.classList.toggle("one", !all);
    arrowFill();
    if (!query) main.scrollTop = keep;
    paintNav();
  }
  function repaint() { if (!sheet.wrap.hidden) { paintMain(); paintPreview(); } paintQuick(); T.emit("settingsPaint"); }
  // the preview: a small board drawn with the same classes as the real one
  const PV_FEN = "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R";
  function paintPreview() {
    const wrapEl = $("#pvWrap"); if (!wrapEl || sheet.wrap.hidden) return;
    const files = "abcdefgh", rows = PV_FEN.split("/"), pcs = [];
    rows.forEach((row, r) => { let c = 0; for (const ch of row) { if (/\d/.test(ch)) c += +ch; else { pcs.push([files[c] + (8 - r), ch]); c++; } } });
    const last = ["f8", "c5"], sel = "f3", dots = ["g5", "h4", "d4", "e5"], ring = "e5", chk = "e8";
    let sq = "";
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const s = files[c] + (8 - r), f = c, rk = 8 - r;
      let cls = "sq " + ((f + rk) % 2 ? "d" : "l");
      if (S.last && last.includes(s)) cls += " last"; if (s === sel) cls += " sel"; if (s === chk) cls += " check"; if (s === "a6") cls += " mark";
      if (S.legal && dots.includes(s) && S.dotStyle === "square") cls += " tgt";
      const mark = S.legal && dots.includes(s) && S.dotStyle !== "square" ? (s === ring || S.dotStyle === "ring" ? '<i class="ring"></i>' : '<i class="dot"></i>') : "";
      sq += `<div class="${cls}">${r === 7 ? `<span class="cf">${files[c]}</span>` : ""}${c === 0 ? `<span class="cr">${rk}</span>` : ""}<span class="ca">${s}</span>${mark}</div>`;
    }
    const pieces = pcs.map(([s, ch]) => { const c = files.indexOf(s[0]), r = 8 - +s[1], w = ch === ch.toUpperCase();
      return `<div class="pc ${w ? "w" : "b"}" style="transform:translate(${c * 100}%,${r * 100}%)">${T.pieceSvg(S.blind === "mono" ? "w" : w ? "w" : "b", ch.toLowerCase())}</div>`; }).join("");
    const ar = (a, b, k, w) => { const x1 = files.indexOf(a[0]) * 100 + 50, y1 = (8 - +a[1]) * 100 + 50, x2 = files.indexOf(b[0]) * 100 + 50, y2 = (8 - +b[1]) * 100 + 50;
      const col = T.beams.color(k), W = w * (+S.arrowW || 1);
      const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy), ux = dx / L, uy = dy / L, bx = x2 - ux * (8 + W * 2.2), by = y2 - uy * (8 + W * 2.2), h = W * 1.5;
      return `<path d="M${x1 + ux * 18} ${y1 + uy * 18}L${bx} ${by}" stroke="${col}" stroke-width="${W}" fill="none"/><polygon points="${bx - uy * h},${by + ux * h} ${x2 - ux * 8},${y2 - uy * 8} ${bx + uy * h},${by - ux * h}" fill="${col}"/>`; };
    const arrows = ar("e1", "g1", "o", 18) + (S.engArrows && +S.arrowsN ? ar("c2", "c3", "e", 18) : "");
    const out = S.coordStyle === "outside" ? `<div class="pv-coords">${files.split("").map((f, i) => `<span style="left:${18 + (i + .5) * 31}px;bottom:2px">${f}</span>`).join("")}${[8, 7, 6, 5, 4, 3, 2, 1].map((n, i) => `<span style="left:4px;top:${(i + .5) * 31 - 6}px">${n}</span>`).join("")}</div>` : "";
    const beams = T.beams.on(), at = s => [files.indexOf(s[0]) * 100 + 50, (8 - +s[1]) * 100 + 50], glow = (a, b, k) => ({ key: a + b, a: at(a), z: at(b), w: 18 * (+S.arrowW || 1), color: T.beams.color(k), frame: true });
    wrapEl.innerHTML = `<div class="pv-board board"><div class="squares">${sq}</div><div class="pieces">${pieces}</div><svg class="arrows" viewBox="0 0 800 800" preserveAspectRatio="none">${beams ? "" : arrows}</svg></div>${out}`;
    if (beams) Beams.sync(Beams.layer(wrapEl.firstChild), [glow("e1", "g1", "o"), ...(S.engArrows && +S.arrowsN ? [glow("c2", "c3", "e")] : [])], { still: T.beams.still() });
  }
  function open(secId) {
    onlyMine = false; if (secId || S.stResume === false) { query = ""; $("#stSearch").value = ""; }
    const L = !secId && S.stResume !== false && S.stLast && SECTIONS.some(sc => sc.id === S.stLast.sec) ? S.stLast : null;
    if (secId) activeSec = secId; else if (L) { query = (L.q || "").trim().toLowerCase(); $("#stSearch").value = L.q || ""; activeSec = L.sec; } else activeSec = "page";
    paintMain(); sheet.open(); paintPreview();
    const go = () => { main.scrollTo({ top: L && !query ? +L.off || 0 : 0, behavior: "instant" }); }; go(); requestAnimationFrame(go);
    setTimeout(() => { if (matchMedia("(min-width: 721px) and (hover: hover)").matches) $("#stSearch").focus(); }, 60);
  }

  // ---------------------------------------------------------------- the Settings tab: the everyday few
  const quick = $("#quickSettings");
  const QUICK = ["theme", "board", "pieces", "volume"];
  function paintQuick() {
    if (!quick) return;
    const mine = read(PKEY, []);
    quick.innerHTML = `<div class="qs">` +
      `<button class="btn primary open-all" data-q="all"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>All settings</button>` +
      `<div class="group"><div class="glabel">Preset</div><select id="qsPreset" class="qs-preset"><option value="">Choose a preset…</option>${BUILTIN.map((p, i) => `<option value="b${i}">${esc(p.name)}</option>`).join("")}${mine.map((p, i) => `<option value="m${i}">${esc(p.name)}</option>`).join("")}</select></div>` +
      `<button class="btn" data-q="studio"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h12l3 6-9 12L3 9z"/><path d="M3 9h18"/></svg>Customise the look</button>` +
      QUICK.map(k => `<div class="group">${renderItem(ITEM[k])}</div>`).join("") +
      `<button class="btn" data-q="bril">Preview the brilliant-move animation</button></div>`;
  }
  if (quick) {
    wire(quick);
    quick.addEventListener("click", e => {
      const b = e.target.closest("[data-q]"); if (!b) return;
      if (b.dataset.q === "all") open();
      else if (b.dataset.q === "studio") { if (T.studio) T.studio.open(); }
      else { T.sound("brilliant", true); const st = T.state(), last = st.hist[T.livePly() - 1]; T.ripple(last ? last.to : "e4"); T.brilliantBanner(last || { san: "Preview" }, ""); }
    });
    quick.addEventListener("change", e => {
      if (e.target.id !== "qsPreset" || !e.target.value) return;
      const v = e.target.value, p = v[0] === "b" ? BUILTIN[+v.slice(1)] : read(PKEY, [])[+v.slice(1)];
      if (p) { applySettings(p.s); T.toast(`Preset: ${p.name}`, 1600); }
    });
  }

  // ---------------------------------------------------------------- ways in
  const gear = document.createElement("button");
  gear.className = "btn icon"; gear.id = "hSettings"; gear.title = `Settings (${T.keyName(T.keyFor("settings"))})`; gear.setAttribute("aria-label", "Settings");
  gear.innerHTML = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>';
  gear.onclick = () => open();
  const acts = $(".topactions"); acts.insertBefore(gear, $("#hZen") || null);
  document.addEventListener("keydown", e => {
    if (e.target.closest("input, textarea, select") || e.ctrlKey || e.metaKey || e.altKey || listening) return;
    if (T.actionFor(e.key) === "settings" && [...document.querySelectorAll(".sheet-wrap")].every(w => w.hidden)) { e.preventDefault(); open(); }
  });
  if (T.hub) T.hub.add({ order: 85, title: "Settings", desc: "Look, sound, rules, layout, shortcuts", open: () => open(),
    icon: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>' });
  T.on("board", applyTexture);
  T.on("render", () => { if (S.coordStyle === "outside") coordFrame(); });
  T.on("layout", () => setTimeout(coordFrame, 0));
  T.settings = { open, close: () => sheet.close(), applyAll, applyLook, snapshot, applySettings, SECTIONS, SUBJECTS, NAV, ITEM, BUILTIN, texOf, MODES, useMode, undo, remember,
                 wire, renderCtl, get, set, defOf, changed, repaint, setPx, MATERIALS, GLASS_KEYS, materialOn, fallbackOf, hex6, PX, clone, isOpen: () => !sheet.wrap.hidden };

  applyLook(); paintQuick(); T.renderKeysSheet();
})();
