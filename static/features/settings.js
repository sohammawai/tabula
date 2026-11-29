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
    root.dataset.pshadow = S.pieceShadow === false ? "off" : "on";
    root.dataset.skin = S.skin || "prism";
    root.dataset.font = S.font || "barlow"; loadFont(S.font);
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
    applyPrism(); applyTexture(); applyPanels(); coordFrame();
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
    put("--headline", head[0]); put("--px-track", head[1] + "em"); put("--px-headw", String(Math.min(900, Math.max(100, Math.round(numOr(px.headW, 500))))));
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
  const PANELS = [["opening", "Opening name"], ["strip", "Engine line under the status"], ["liveGraph", "Advantage graph"], ["threatRow", "Threat and Why buttons"],
                  ["moves", "Move list"], ["moveInput", "Type-a-move box"], ["nav", "Move navigation buttons"], ["actions", "Game buttons (draw, resign, PGN…)"],
                  ["captured", "Captured pieces"], ["material", "Material count (+2)"]];
  const BLOCKS = { status: ["Status and cards", [".statuscard", ".tourstrip", "#puzzleCard", "#trainerCard", "#ratedCard", "#whyCard", "#spotter", "#tablebase", "#coach"]],
                   moves: ["Move list", ["#moves"]], input: ["Type-a-move box", [".moveinput"]], nav: ["Navigation buttons", [".navrow"]], actions: ["Game buttons", [".actions"]] };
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
    anim: () => T.apply.anim(), look: applyLook, render: () => T.render(false), arrows: () => T.drawArrows(), eval: () => { T.render(false); T.renderEval(); },
    toolbar: () => T.renderToolbar(), keys: () => T.renderKeysSheet(),
  };
  function changed(item) {
    T.save();
    for (const a of [].concat(item.on || "look")) APPLY[a] && APPLY[a]();
    if (item.on !== "look") applyLook();
    T.emit("settings", item.k);
    paintPreview();
    if (item.k === "three" || item.k === "lampTone") repaint();   // rows that only show for some values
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
    if (it.type === "col") return `<div class="st-colors" data-k="${it.k}"><button class="def${v ? "" : " on"}" data-c="" title="The theme's own colour">Theme</button>` +
      (it.swatches || []).map(c => `<button style="--c:${c}" data-c="${c}" class="${v === c ? "on" : ""}" title="${c}" aria-label="${esc(it.label)} ${c}"></button>`).join("") +
      `<input type="color" value="${v || fallbackOf(it)}" data-k="${it.k}" title="Any colour" aria-label="${esc(it.label)}: any colour"></div>`;
    if (it.type === "box") return it.render(it);
    return "";
  }
  function renderItem(it) {
    if (it.show && !it.show()) return "";
    return `<div class="st-item${it.wide ? " wide" : ""}" data-item="${it.id || it.k}"><div class="st-label"><b>${esc(it.label)}</b>${it.help ? `<span>${esc(it.help)}</span>` : ""}</div>` +
      `<div class="st-ctl">${renderCtl(it)}</div></div>`;
  }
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
  const piecePicker = box("pieces", "Piece set", () => `<div class="st-pcs">${Object.entries(T.PIECESETS).map(([k, n]) => `<button data-box="pieces" data-v="${k}" class="${S.pieces === k ? "on" : ""}" title="${esc(n)}"><span><svg viewBox="0 0 45 45"><use href="#${k}-wN"/></svg><svg viewBox="0 0 45 45"><use href="#${k}-bQ"/></svg></span><b>${esc(n)}</b></button>`).join("")}</div>`,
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
  const panelChecks = box("panels", "Show in the side panel", () => `<div class="st-checks">${PANELS.map(([k, l]) => `<label><input type="checkbox" data-box="panels" data-p="${k}" ${S.panels[k] !== false ? "checked" : ""}>${esc(l)}</label>`).join("")}</div>`,
    null, { wide: true, keys: ["panels"] });
  const orderBox = box("order", "Order of the Game tab", () => {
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
  const presetsBox = box("presets", "Presets", () => {
    const mine = read(PKEY, []);
    const card = (p, i, own) => { const b = (p.s.board === "custom" ? [p.s.boardL, p.s.boardD] : T.BOARDS[p.s.board || S.board] || T.BOARDS.midnight);
      return `<div class="st-preset"><span class="pv4" style="--l:${b[0]};--d:${b[1]}"><i></i><i></i><i></i><i></i></span><b>${esc(p.name)}</b>` +
        `<span class="acts"><button class="primary" data-box="presets" data-act="use" data-i="${i}" data-own="${own ? 1 : 0}">Use</button>${own ? `<button data-box="presets" data-act="save" data-i="${i}" title="Save the current settings into this preset">Update</button><button class="del" data-box="presets" data-act="del" data-i="${i}">Delete</button>` : ""}</span></div>`; };
    return `<div class="st-presets">${BUILTIN.map((p, i) => card(p, i, false)).join("")}${mine.map((p, i) => card(p, i, true)).join("")}</div>` +
      `<div class="st-row" style="margin-top:8px"><input type="text" id="presetName" placeholder="Name for the current settings, e.g. Blitz nights" maxlength="40"><button class="btn small primary" data-box="presets" data-act="new">Save as a preset</button></div>`;
  }, null, { wide: true, keys: [], help: "A preset is a whole set of choices. The built-in ones change only what they are about.", click: (e, b) => {
    const mine = read(PKEY, []), i = +b.dataset.i;
    if (b.dataset.act === "use") { const p = b.dataset.own === "1" ? mine[i] : BUILTIN[i]; applySettings(p.s); T.toast(`Preset: ${p.name}`, 1600); }
    else if (b.dataset.act === "del") { mine.splice(i, 1); write(PKEY, mine); repaint(); }
    else if (b.dataset.act === "save") { mine[i].s = snapshot(); write(PKEY, mine); T.toast(`Updated ${mine[i].name}`, 1400); repaint(); }
    else if (b.dataset.act === "new") {
      const name = ($("#presetName") || {}).value; if (!name || !name.trim()) { T.toast("Give the preset a name first", 1600); return; }
      mine.push({ name: name.trim().slice(0, 40), s: snapshot() }); if (!write(PKEY, mine)) T.toast("Browser storage is full"); repaint();
    }
  } });
  const backupBox = box("backup", "Back up and move", () => `<div class="st-row"><button class="btn small" data-box="backup" data-act="export">Export settings file</button>` +
      `<label class="btn small"><input type="file" accept="application/json,.json" data-box="backup" hidden>Import a file…</label>` +
      `<button class="btn small danger" data-box="backup" data-act="reset">Reset everything</button></div>`,
    null, { wide: true, keys: [], help: "The file holds your settings, presets, your bots and background picture: open it on another computer with Import.", click: (e, b) => {
      if (b.dataset.act === "export") exportFile();
      else if (b.dataset.act === "reset") {
        if (b.dataset.sure) { const keep = { level: S.level, tc: S.tc, color: S.color, watchW: S.watchW, watchB: S.watchB, custom: S.custom, midnight: 1, sfEval: 1, v4: 1 };
          applySettings({ ...clone(T.DEF), ...keep }); T.toast("All settings are back to their defaults"); }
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
  const SECTIONS = [
    { id: "presets", title: "Presets & backup", icon: '<path d="M5 4h11l3 3v13H5z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>', help: "Switch the whole look in one click, or carry your setup to another computer.",
      items: [presetsBox, backupBox] },
    { id: "brilliant", title: "Mr. Brilliant", icon: '<path d="m6 4-1 10m0 4v1M17 4l-1 10m0 4v1"/>', items: [
      seg("brilliantStyle", "Playing style", [["precise", "Precise"], ["balanced", "Balanced"], ["bold", "Bold"], ["aggressive", "Aggressive"]], { on: "render", help: "Aggressive hunts sacrifices first, then checks, attacks on major pieces and pressure around the king. Applies to play and comparison analysis." }),
      seg("revealStyle", "Landing-square effect", [["wave", "Echo rings"], ["focus", "Single ring"], ["off", "Off"]]),
      col("revealColour", "Reveal colour"),
      rng("revealDuration", "Reveal duration", 450, 2200, 50, v => (v / 1000).toFixed(2) + " s"),
      tog("revealBanner", "Show move caption"),
    ] },
    { id: "board", title: "Board", icon: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 12h16M12 4v16"/>', items: [
      boardPicker, customColours,
      seg("texture", "Texture", [["auto", "From the theme"], ["none", "None"], ["wood", "Wood"], ["marble", "Marble"], ["stone", "Stone"], ["linen", "Linen"], ["metal", "Metal"], ["glass", "Glass"], ["neon", "Neon"], ["pixel", "8-bit"], ["prism", "Prism glass"]], { on: "board", help: "Painted over the square colours." }),
      seg("coordStyle", "Coordinates", [["inside", "Inside"], ["outside", "Outside"], ["all", "On every square"], ["off", "Off"]], { on: "layout", kw: "letters numbers files ranks" }),
      seg("corners", "Corners", [["rounded", "Rounded"], ["round", "Very round"], ["square", "Square"]]),
      seg("frame", "Frame", [["glow", "Glow"], ["shadow", "Shadow"], ["line", "Thin line"], ["wood", "Wooden frame"], ["none", "None"]]),
      rng("size", "Board size", 50, 160, 1, pct, { on: "layout", help: "You can also drag the board's bottom-right corner." }),
    ] },
    { id: "pieces", title: "Pieces", icon: '<path d="M9 20h6M10 20l.5-6h3l.5 6M9.5 14c-1-1-2-2.5-2-4.5a4.5 4.5 0 0 1 9 0c0 2-1 3.500-2 4.500"/>'.replace("3.500", "3.5").replace("4.500", "4.5"), items: [
      piecePicker, ownSet,
      rng("pieceScale", "Piece size", 75, 112, 1, pct, { on: "look" }),
      tog("pieceShadow", "Piece shadow", { on: "look" }),
      rng("anim", "Animation speed", 0, 600, 20, ms, { on: "anim", help: "How long a piece takes to slide. 0 turns animation off.", kw: "slide move speed" }),
      seg("fx", "Effects", [["full", "Full"], ["subtle", "Subtle"], ["off", "Off"]], { on: "eval", help: "Lifts, captures, check shake, confetti, the brilliant-move wave and the background glow." }),
      seg("blind", "Blindfold", [["off", "Off"], ["mono", "All one colour"], ["hidden", "Pieces hidden"]], { on: "pieces", help: "Training for visualisation. Hidden pieces can still be dragged." }),
    ] },
    { id: "crystal", title: "Crystal pieces", icon: '<path d="M6 3h12l3 6-9 12L3 9z"/><path d="M3 9h18M9 3l3 6 3-6M12 9v12"/>', help: "The glass the Prism pieces are made of. It shows on the board, in captured pieces, on Home and on the kings at the end of a game.", items: [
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
    { id: "prismlook", title: "Prism look", icon: '<path d="M12 3 3 20h18z"/><path d="M12 3v17M7.5 11.5l9 0"/>', help: "Colours, glass and type of the Prism interface. They apply with Look: Prism in the dark theme.", items: [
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
      rng("px.rims", "Spectrum lines", 0, 200, 5, pct, { help: "The thin rainbow along the top of panels and the top bar.", kw: "rainbow hairline" }),
      rng("px.radius", "Roundness", 0, 250, 5, pct, { help: "Corners of panels, cards and buttons.", kw: "corners radius" }),
      seg("px.head", "Headline font", [["unbounded", "Unbounded"], ["condensed", "Condensed"], ["serif", "Serif"], ["rounded", "Rounded"], ["mono", "Mono"], ["system", "System"]], { help: "The few big words: the Home title, sheet titles, results.", kw: "typeface title" }),
      rng("px.headW", "Headline weight", 200, 800, 100, v => ({ 200: "Thin", 300: "Light", 400: "Regular", 500: "Medium", 600: "Semibold", 700: "Bold", 800: "Heavy" })[v] || String(v), { kw: "bold thin" }),
      rng("px.sheen", "Glass sheen on the squares", 0, 250, 5, pct, { help: "With the Prism glass texture." }),
      rng("px.lines", "Lines between squares", 0, 300, 5, pct, { help: "With the Prism glass texture.", kw: "grid" }),
      rng("px.halo", "Board halo", 0, 250, 5, pct, { help: "The coloured light around the board (with Frame: Glow).", kw: "glow aura" }),
      tog("px.hud", "Corner marks around the board", { kw: "brackets hud" }),
      tog("px.sweep", "Light sweep when a game starts", { kw: "animation scan" }),
    ] },
    { id: "homescene", title: "Home scene", icon: '<circle cx="12" cy="8" r="3"/><path d="M3 19l4-6h10l4 6zM9 13l-1 6M15 13l1 6"/>', help: "The ray-traced scene behind Home. It needs 3D scenes on and a graphics chip.", items: [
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
      tog("gfxBurst", "Brilliant-move burst", { show: () => Tabula.S.three !== false }),
      tog("gfxKings", "Kings at the end of a game", { show: () => Tabula.S.three !== false }),
    ] },
    { id: "marks", title: "Highlights & arrows", icon: '<path d="M5 19 19 5M19 5h-7M19 5v7"/>', items: [
      col("hl.last", "Last move", { fallback: () => (prismOn() ? hex6(S.px.glow, PX.glow) : "#FFB547") }), col("hl.sel", "Selected piece", { fallback: () => (prismOn() ? hex6(S.px.glow2, PX.glow2) : "#FFB547") }), col("hl.check", "Check", { fallback: "#FF2828" }),
      col("hl.pre", "Premove", { fallback: () => (prismOn() ? hex6(S.px.warm, PX.warm) : "#DC3C3C") }), col("hl.mark", "Right-click marks", { fallback: "#EB4034" }),
      tog("legal", "Show legal moves", { on: "render" }),
      seg("dotStyle", "Legal-move markers", [["dot", "Dots"], ["ring", "Rings"], ["square", "Tinted squares"]], { on: "render" }),
      col("hl.target", "Marker colour", { fallback: () => (prismOn() ? hex6(S.px.glow, PX.glow) : "#000000") }),
      tog("last", "Highlight the last move", { on: "render" }),
      col("arrowCol.o", "Arrow: right-drag", { fallback: "#FFAA00", on: "arrows" }), col("arrowCol.g", "Arrow: Shift + right-drag", { fallback: "#15781B", on: "arrows" }),
      col("arrowCol.b", "Arrow: Ctrl + right-drag", { fallback: "#006EDC", on: "arrows" }), col("arrowCol.r", "Arrow: Alt + right-drag", { fallback: "#D22828", on: "arrows" }),
      col("arrowCol.e", "Engine and hint arrows", { fallback: "#006EDC", on: "arrows" }),
      rng("arrowW", "Arrow thickness", 0.5, 1.6, 0.05, times, { on: "arrows" }),
      tog("engArrows", "Engine arrows in analysis", { on: "arrows" }),
      rng("arrowsN", "How many engine arrows", 1, 5, 1, v => String(v), { on: "arrows" }),
    ] },
    { id: "page", title: "Page", icon: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/>', items: [
      seg("skin", "Look", [["prism", "Prism"], ["midnight", "Midnight"]], { on: ["theme", "board"], help: "Prism: smoked glass, crystal light, a wide headline face. Midnight: the earlier navy look. Prism needs the dark theme.", kw: "futuristic style skin design" }),
      box("studioOpen2", "Customise", () => `<div class="st-row"><button class="btn small primary" data-box="studioOpen2">Open Customise</button></div>`,
        null, { keys: [], help: "Change any part of the Prism look: pieces, board, interface, Home and light.", kw: "customise customize studio colours editor", click: () => { sheet.close(); if (T.studio) T.studio.open(); } }),
      seg("theme", "Theme", [["auto", "Auto"], ["light", "Light"], ["dark", "Dark"]], { on: "theme", kw: "dark mode light mode" }),
      col("accent", "Accent colour", { swatches: ACCENTS, fallback: () => (prismOn() ? "#5B7CFF" : "#3A82FF"), help: "Buttons, the selected tab, links." }),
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
      seg("soundPack", "Sound pack", [["classic", "Classic"], ["soft", "Soft"], ["wood", "Wood"], ["arcade", "Arcade"], ["silent", "Silent"]], { help: "Press ▶ below to hear one." }),
      soundChecks,
      seg("lowTime", "Low-time warning", [[0, "Off"], [5, "5 s"], [10, "10 s"], [20, "20 s"], [30, "30 s"], [60, "1 min"]]),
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
      tog("chat", "Bot chat", { help: "Bots greet you and react to moves." }),
      tog("live", "Move quality while playing", { help: "Brilliant!!, Great!, Blunder?? as you play." }),
      tog("spotter", "Brilliant spotter", { help: "Tells you when you have a brilliant move." }),
      tog("spoil", "Show the bot's thinking while playing", { on: "eval" }),
    ] },
    { id: "analysis", title: "Analysis & review", icon: '<path d="M4 19V5M4 19h16M8 15l3-4 3 2 5-6"/>', items: [
      tog("evalbar", "Evaluation bar", { on: "eval" }),
      seg("evalFmt", "Show evaluations as", [["pawns", "Pawns (+1.2)"], ["win", "Win chance (62%)"], ["both", "Both"]], { on: "eval" }),
      rng("mpv", "Engine lines in analysis", 1, 5, 1, v => String(v)),
      seg("reviewNodes", "Review depth", [[600, "Fast"], [1200, "Normal"], [3000, "Deep"], [6000, "Very deep"]], { help: "How hard each position is searched in a game review." }),
      rng("thr.excellent", "Excellent: loses less than", 0.5, 5, 0.5, pct, { help: "Win chance given up. Above each line a move drops a class." }),
      rng("thr.good", "Good: less than", 2, 10, 0.5, pct),
      rng("thr.inaccuracy", "Inaccuracy: less than", 5, 20, 1, pct),
      rng("thr.mistake", "Mistake: less than (more is a blunder)", 10, 35, 1, pct),
      rng("bril.sac", "Brilliant: material sacrificed", 1, 5, 1, v => `${v} point${v === 1 ? "" : "s"}+`, { help: "1 = a pawn, 3 = a piece, 5 = a rook." }),
      rng("bril.before", "Brilliant: not already winning above", 70, 99, 1, pct),
      rng("bril.after", "Brilliant: still at least", 30, 70, 1, pct, { help: "Win chance after the sacrifice." }),
      rng("greatGap", "Great: only good move by", 5, 25, 1, pct, { help: "How much better than the second-best move." }),
    ] },
    { id: "layout", title: "Layout", icon: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M14 4v16"/>', items: [
      seg("startOn", "When Tabula opens", [["home", "Show the home screen"], ["board", "Go straight to the board"]], { help: "The Tabula name in the top bar always takes you Home." }),
      seg("panel", "Panel width", [[320, "Narrow"], [390, "Normal"], [470, "Wide"]], { on: "layout" }),
      seg("side", "Panel side", [["right", "Right"], ["left", "Left"]], { on: "layout" }),
      seg("toolbar", "Toolbar", [["board", "Under the board"], ["panel", "In the panel"]], { on: "layout" }),
      panelChecks, orderBox,
    ] },
    { id: "keys", title: "Shortcuts", icon: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h1M11 10h1M15 10h2M7 14h10"/>', items: [keysBox] },
    { id: "features", title: "Features", icon: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>', items: [
      seg("tourMoveLimit", "Tournament: move limit", [[200, "100 moves"], [300, "150 moves"], [500, "250 moves"], [0, "No limit"]], { help: "A game still going then is scored a draw." }),
      tog("tourRandomOpen", "Tournament: random openings by default"),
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
  function snapshot() { const o = {}; for (const k of SNAP_KEYS) o[k] = clone(S[k]); return o; }
  function applySettings(o) {
    for (const [k, v] of Object.entries(o || {})) {
      if (k === "bgImage") continue;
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
    { name: "Prism (standard)", s: { skin: "prism", board: "prism", pieces: "prism", theme: "dark", bg: "midnight", accent: "", texture: "auto", frame: "glow", corners: "rounded", font: "barlow", soundPack: "classic", fx: "full", coordStyle: "inside", three: true, crystalLive: true, px: clone(T.DEF.px), hl: clone(T.DEF.hl) } },
    { name: "Midnight", s: { skin: "midnight", board: "midnight", pieces: "tabula", theme: "dark", bg: "midnight", accent: "", texture: "auto", frame: "glow", corners: "rounded", font: "barlow", soundPack: "classic", fx: "full", coordStyle: "inside" } },
    { name: "Tournament hall", s: { board: "tournament", pieces: "classic", theme: "light", bg: "plain", accent: "#1BAA6B", texture: "auto", frame: "shadow", corners: "square", font: "system", soundPack: "wood", fx: "subtle", coordStyle: "outside" } },
    { name: "Wooden set", s: { board: "wood", pieces: "wood", theme: "dark", bg: "board", accent: "#F08C00", texture: "auto", frame: "wood", corners: "square", font: "serif", soundPack: "wood", fx: "subtle" } },
    { name: "Marble", s: { board: "marble", pieces: "marble", theme: "light", bg: "plain", accent: "", texture: "auto", frame: "shadow", corners: "rounded", font: "serif", soundPack: "soft" } },
    { name: "Neon night", s: { board: "neon", pieces: "neon", theme: "dark", bg: "plain", accent: "#FF4FD8", texture: "auto", frame: "glow", soundPack: "arcade", fx: "full", font: "system" } },
    { name: "8-bit", s: { board: "pixel", pieces: "pixel", theme: "dark", bg: "board", accent: "#7ED957", texture: "auto", frame: "line", corners: "square", soundPack: "arcade", font: "mono", anim: 120 } },
    { name: "Blitz", s: { anim: 100, premove: true, premoveMax: 0, promo: "queen", moveMethod: "both", fx: "subtle", chat: false, afterGame: "board", lowTime: 20, confirm: false } },
    { name: "Training", s: { legal: true, threat: true, live: true, spotter: true, hints: "on", takebacks: "on", coordStyle: "all", evalFmt: "both", chat: true, afterGame: "review" } },
    { name: "Focus", s: { fx: "off", chat: false, evalbar: false, engArrows: false, bg: "plain", soundPack: "soft", panels: { liveGraph: false, strip: false, opening: true, threatRow: false } } },
  ];

  // ---------------------------------------------------------------- export, import, background picture
  function exportFile() {
    const data = { app: "tabula", kind: "settings", version: 1, date: new Date().toISOString(), settings: snapshot(),
                   presets: read(PKEY, []), bots: T.bots(), bgImage: localStorage.getItem(BGKEY) || undefined };
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }));
    a.download = `tabula-settings-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 800);
    T.toast("Settings file saved to your downloads");
  }
  function importFile(file) {
    const r = new FileReader();
    r.onload = () => {
      let d; try { d = JSON.parse(r.result); } catch (e) { T.toast("That file is not a Tabula settings file", 2600); return; }
      if (!d || d.app !== "tabula" || typeof d.settings !== "object") { T.toast("That file is not a Tabula settings file", 2600); return; }
      if (Array.isArray(d.presets)) write(PKEY, d.presets.filter(p => p && p.name && p.s));
      if (typeof d.bgImage === "string" && d.bgImage.startsWith("data:image/")) { try { localStorage.setItem(BGKEY, d.bgImage); } catch (e) { /* too big */ } }
      if (Array.isArray(d.bots)) T.setBots(d.bots.filter(b => b && Number.isInteger(b.slot)));
      applySettings(d.settings);
      T.toast(`Imported settings${Array.isArray(d.bots) && d.bots.length ? ` and ${d.bots.length} bot${d.bots.length === 1 ? "" : "s"}` : ""}`, 2400);
    };
    r.readAsText(file);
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
  let query = "", activeSec = "board";
  const sheet = T.makeSheet("settingsSheet", "Settings", "settings");
  const head = $(".sheethead", sheet.wrap);
  head.insertAdjacentHTML("beforeend", '<input type="search" class="st-search" id="stSearch" placeholder="Search settings, e.g. arrows, volume, coordinates" autocomplete="off" spellcheck="false">');
  head.appendChild($("[data-close]", head));
  sheet.body.className = "st-wrap";
  sheet.body.innerHTML = '<nav class="st-nav" id="stNav" aria-label="Settings sections"></nav><div class="st-main" id="stMain"></div>' +
    '<aside class="st-pv"><div class="glabel">Preview</div><div class="pv-wrap" id="pvWrap"></div><p class="tip">Changes apply straight away and are saved in this browser.</p>' +
    '<div class="pvbtns"><button class="btn small" id="pvBril">Brilliant animation</button><button class="btn small" id="pvSound">Test the sounds</button></div></aside>';
  const nav = $("#stNav"), main = $("#stMain");
  wire(main);
  $("#stSearch").addEventListener("input", e => { query = e.target.value.trim().toLowerCase(); paintMain(); });
  nav.onclick = e => {
    const b = e.target.closest("button[data-sec]"); if (!b) return;
    if (query) { query = ""; $("#stSearch").value = ""; paintMain(); }
    const el = $(`#st-${b.dataset.sec}`); if (el) main.scrollTo({ top: el.offsetTop - 6 });
    activeSec = b.dataset.sec; paintNav();
  };
  main.addEventListener("scroll", () => {
    if (query) return;
    let cur = SECTIONS[0].id;
    for (const sc of SECTIONS) { const el = $(`#st-${sc.id}`); if (el && el.offsetTop - main.scrollTop < 80) cur = sc.id; }
    if (cur !== activeSec) { activeSec = cur; paintNav(); }
  }, { passive: true });
  main.addEventListener("click", e => { const r = e.target.closest("[data-reset]"); if (r) resetSection(r.dataset.reset); });
  $("#pvBril").onclick = () => { T.sound("brilliant", true); const st = T.state(), last = st.hist[T.livePly() - 1]; sheet.close(); setTimeout(() => { T.ripple(last ? last.to : "e4"); T.brilliantBanner(last || { san: "Preview" }, ""); }, 120); };
  $("#pvSound").onclick = () => { ["move", "capture", "check"].forEach((k, i) => setTimeout(() => T.sound(k, true), i * 380)); };

  const matches = it => { if (!query) return true; const h = `${it.label} ${it.help || ""} ${it.kw || ""} ${(SECTIONS.find(s => s.id === it.sec) || {}).title}`.toLowerCase(); return query.split(/\s+/).every(w => h.includes(w)); };
  function paintNav() { nav.innerHTML = SECTIONS.map(sc => `<button data-sec="${sc.id}" class="${sc.id === activeSec && !query ? "on" : ""}"><svg viewBox="0 0 24 24">${sc.icon}</svg>${esc(sc.title)}</button>`).join(""); }
  function paintMain() {
    const keep = main.scrollTop;
    let html = "", found = 0;
    for (const sc of SECTIONS) {
      const items = sc.items.filter(matches).map(renderItem).filter(Boolean);
      if (!items.length) continue;
      found += items.length;
      html += `<section class="st-sec" id="st-${sc.id}"><div class="st-sechead"><h3>${esc(sc.title)}</h3>${sc.help && !query ? `<p>${esc(sc.help)}</p>` : "<p></p>"}` +
        (sc.id !== "presets" ? `<button class="st-reset" data-reset="${sc.id}">Reset</button>` : "") + `</div>${items.join("")}</section>`;
    }
    main.innerHTML = (query ? `<p class="st-found">${found ? `${found} setting${found === 1 ? "" : "s"} match “${esc(query)}”` : ""}</p>` : "") +
      (html || `<div class="st-empty">No setting matches “${esc(query)}”. Try a shorter word.</div>`);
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
      const col = (S.arrowCol && S.arrowCol[k]) || { o: "rgba(255,170,0,.82)", e: "rgba(0,110,220,.68)" }[k], W = w * (+S.arrowW || 1);
      const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy), ux = dx / L, uy = dy / L, bx = x2 - ux * (8 + W * 2.2), by = y2 - uy * (8 + W * 2.2), h = W * 1.5;
      return `<path d="M${x1 + ux * 18} ${y1 + uy * 18}L${bx} ${by}" stroke="${col}" stroke-width="${W}" fill="none"/><polygon points="${bx - uy * h},${by + ux * h} ${x2 - ux * 8},${y2 - uy * 8} ${bx + uy * h},${by - ux * h}" fill="${col}"/>`; };
    const arrows = ar("e1", "g1", "o", 18) + (S.engArrows && +S.arrowsN ? ar("c2", "c3", "e", 18) : "");
    const out = S.coordStyle === "outside" ? `<div class="pv-coords">${files.split("").map((f, i) => `<span style="left:${18 + (i + .5) * 31}px;bottom:2px">${f}</span>`).join("")}${[8, 7, 6, 5, 4, 3, 2, 1].map((n, i) => `<span style="left:4px;top:${(i + .5) * 31 - 6}px">${n}</span>`).join("")}</div>` : "";
    wrapEl.innerHTML = `<div class="pv-board board"><div class="squares">${sq}</div><div class="pieces">${pieces}</div><svg class="arrows" viewBox="0 0 800 800" preserveAspectRatio="none">${arrows}</svg></div>${out}`;
  }
  function open(secId) {
    paintMain(); sheet.open(); paintPreview();
    if (secId) { activeSec = secId; const el = $(`#st-${secId}`); if (el) main.scrollTo({ top: el.offsetTop - 6 }); paintNav(); }
    else { main.scrollTop = 0; activeSec = SECTIONS[0].id; paintNav(); }
    setTimeout(() => { if (matchMedia("(min-width: 721px)").matches) $("#stSearch").focus(); }, 60);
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
  T.settings = { open, close: () => sheet.close(), applyAll, applyLook, snapshot, applySettings, SECTIONS, ITEM, BUILTIN, texOf,
                 wire, renderCtl, get, set, defOf, changed, repaint, setPx, MATERIALS, GLASS_KEYS, materialOn, fallbackOf, hex6, PX, clone, isOpen: () => !sheet.wrap.hidden };

  applyLook(); paintQuick(); T.renderKeysSheet();
})();
