/* Customise: the Prism look, piece by piece, in a panel that floats beside the board so every change can be seen
   as it happens. Six tabs: Looks (whole looks, your saved ones, codes to share), Pieces (the crystal), Board,
   Interface, Home (the ray-traced scene) and Light. Every control is the same setting as in Settings, so the two
   always agree; this panel only lays them out for looking while changing. Undo and redo cover any change to the
   look, wherever it was made. The panel can be dragged by its title and minimised; on a phone it is a bottom sheet. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T || !T.settings) return;
  const { $, $$, esc, S } = T;
  const ST = T.settings, root = document.documentElement;
  const LKEY = "tabula.looks.v1", UKEY = "tabula.studio.v1";
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } };
  const clone = ST.clone, hex6 = ST.hex6, PX = ST.PX;
  const GLASS = { wTint: "#9BD1E9", wCore: "#9EDBFF", bTint: "#39345E", bCore: "#521FA8" };
  const same = (a, b) => String(a ?? "").toUpperCase() === String(b ?? "").toUpperCase();

  // ---------------------------------------------------------------- what "the look" is
  const LOOK_KEYS = ["px", "accent", "board", "boardL", "boardD", "texture", "frame", "corners", "hl", "font", "ui", "pieceScale", "pieceShadow", "pl",
                     "lampTone", "lampColour", "lampPower", "light", "bg", "skin", "room", "theme", "pieces", "revealColour", "fx", "anim", "gfxBurst", "gfxKings", "crystalLive", "coordStyle", "dotStyle"];
  const lookNow = () => Object.fromEntries(LOOK_KEYS.map(k => [k, clone(S[k])]));
  // (a crystal look is the Crystal room in other colours; with the older Prism look on, it is that look in other colours)
  const BASE = () => ({ skin: S.skin === "prism" ? "prism" : "hall", room: "crystal", theme: "dark", pieces: "prism", board: "prism", texture: "auto", bg: "midnight", accent: "", px: clone(T.DEF.px), hl: clone(T.DEF.hl) });
  const mat = name => ((ST.MATERIALS || []).find(m => m.name === name) || { v: {} }).v;
  // built-in looks: each is the standard Prism look with these changes (so switching between them is clean)
  const LOOKS = [
    { name: "Prism", s: {} },
    { name: "Diamond", s: { accent: "#5D6CE0", board: "custom", boardL: "#C7CCD8", boardD: "#4B5060", px: { ...mat("Diamond"), glow: "#DDEBFF", glow2: "#B9C2FF", warm: "#FFD1E6", turn: "#FFE9A8", bg: "#050508", glass: "#191C26", floor: "#23252C" } } },
    { name: "Emerald", s: { accent: "#0F7D60", board: "custom", boardL: "#9CCBB6", boardD: "#2E5B4B", px: { ...mat("Emerald and ruby"), glow: "#55FFC1", glow2: "#2FD6B0", warm: "#FF4D6D", turn: "#FFD166", bg: "#020806", glass: "#10251E", floor: "#17241F" } } },
    { name: "Amber", s: { accent: "#B85C0B", board: "custom", boardL: "#D2AE84", boardD: "#6A4526", px: { ...mat("Amber and jet"), glow: "#FFB347", glow2: "#FF7A45", warm: "#FF4D2E", turn: "#FFE08A", bg: "#0A0604", glass: "#2A1C10", floor: "#2A1F17" } } },
    { name: "Ice", s: { accent: "#2D78D2", board: "custom", boardL: "#C3DAE8", boardD: "#45627A", px: { ...mat("Ice and smoke"), glow: "#A6ECFF", glow2: "#7FA8FF", warm: "#C9E6FF", turn: "#E8F6FF", bg: "#03070C", glass: "#142235", floor: "#1B2633" } } },
    { name: "Neon", s: { accent: "#7A5CFF", board: "custom", boardL: "#262B52", boardD: "#10132C", px: { ...mat("Neon"), glow: "#00F0FF", glow2: "#B04DFF", warm: "#FF2BD6", turn: "#FFE600", bg: "#020208", glass: "#12102A", lines: 260, sheen: 50, halo: 180, floor: "#141433", grid: 160 } } },
    { name: "Rose", s: { accent: "#B44A62", board: "custom", boardL: "#E6C7C1", boardD: "#8A5A63", px: { ...mat("Rose quartz and onyx"), glow: "#FFB4A2", glow2: "#E5989B", warm: "#FF8FA3", turn: "#FFD6A5", bg: "#0B0608", glass: "#2A1820", floor: "#2A1D22" } } },
    { name: "Monochrome", s: { accent: "#5C6270", board: "custom", boardL: "#BDBDBD", boardD: "#4D4D4D", px: { ...mat("Clear and smoke"), glow: "#FFFFFF", glow2: "#C8C8C8", warm: "#9A9A9A", turn: "#F2F2F2", bg: "#070707", glass: "#1A1A1A", grain: 10, floor: "#222222" } } },
  ];
  // a code holds only what differs from standard, so everything it leaves out goes back to standard
  function fromCode(o) { const base = Object.fromEntries(LOOK_KEYS.map(k => [k, clone(k === "pl" && window.PieceLook ? PieceLook.standard(o.pieces || T.DEF.pieces) : T.DEF[k])])); for (const [k, v] of Object.entries(o)) base[k] = v && typeof v === "object" ? { ...base[k], ...v } : v; return base; }
  function full(s) { const o = BASE(); for (const [k, v] of Object.entries(s || {})) o[k] = k === "px" || k === "hl" ? { ...o[k], ...clone(v) } : clone(v); if (o.skin === "hall") o.accent = s && s.px ? o.px.glow : ""; return o; }
  function matches(o) {
    for (const [k, v] of Object.entries(o)) {
      if (v && typeof v === "object") { for (const [kk, vv] of Object.entries(v)) if (!same(S[k] && S[k][kk], vv)) return false; }
      else if ((k === "boardL" || k === "boardD") && o.board !== "custom") continue;
      else if (!same(S[k], v)) return false;
    }
    return true;
  }

  // ---------------------------------------------------------------- codes to share a look: only what differs from standard
  const b64 = str => btoa(String.fromCharCode(...new TextEncoder().encode(str)));
  const unb64 = str => new TextDecoder().decode(Uint8Array.from(atob(str), c => c.charCodeAt(0)));
  const okVal = v => (typeof v === "number" ? Number.isFinite(v) : typeof v === "boolean" ? true : typeof v === "string" ? v.length <= 40 && /^[#\w .-]*$/.test(v) : false);
  function encode(o) {
    const d = {};
    for (const k of LOOK_KEYS) {
      const def = T.DEF[k], v = o[k];
      if (def && typeof def === "object") { const sub = {}; for (const [kk, vv] of Object.entries(v || {})) if (!same(vv, def[kk])) sub[kk] = vv; if (Object.keys(sub).length) d[k] = sub; }
      else if (!same(v, def)) d[k] = v;
    }
    return "TABULA-LOOK-1:" + b64(JSON.stringify(d)).replace(/=+$/, "");
  }
  function decode(code) {
    const m = /TABULA-LOOK-1:([A-Za-z0-9+/]+)/.exec(String(code || "")); if (!m) return null;
    let d; try { d = JSON.parse(unb64(m[1] + "===".slice((m[1].length + 3) % 4))); } catch (e) { return null; }
    if (!d || typeof d !== "object") return null;
    const o = {};
    for (const k of LOOK_KEYS) {
      if (!(k in d)) continue;
      const def = T.DEF[k], v = d[k];
      if (def && typeof def === "object") {
        if (!v || typeof v !== "object") continue;
        o[k] = {}; for (const [kk, vv] of Object.entries(v)) if (kk in def && typeof vv === typeof def[kk] && okVal(vv)) o[k][kk] = vv;
      } else if (typeof v === typeof def && okVal(v)) o[k] = v;
    }
    return o;
  }

  // ---------------------------------------------------------------- undo and redo: every change to the look
  let undo = [], redo = [], last = JSON.stringify(lookNow()), quiet = false, lastKey = "", lastAt = 0;
  T.on("settings", k => {
    if (quiet) return;
    const now = JSON.stringify(lookNow()); if (now === last) return;
    const t = performance.now();
    if (!(k && k === lastKey && t - lastAt < 900 && undo.length)) { undo.push(last); if (undo.length > 100) undo.shift(); }   // one slider drag is one step
    redo = []; last = now; lastKey = k || ""; lastAt = t;
    paintHead();
  });
  function travel(from, to) {
    if (!from.length) return;
    to.push(JSON.stringify(lookNow()));
    const o = JSON.parse(from.pop());
    quiet = true; try { ST.applySettings(o); } finally { quiet = false; }
    last = JSON.stringify(lookNow()); lastKey = ""; paint();
  }
  const doUndo = () => travel(undo, redo), doRedo = () => travel(redo, undo);

  // ---------------------------------------------------------------- icons
  const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const IC = {
    looks: '<path d="M12 3a9 9 0 1 0 0 18c1.1 0 2-.9 2-2 0-.5-.2-1-.5-1.3-.3-.4-.5-.8-.5-1.3 0-1.1.9-2 2-2h2.3A4.7 4.7 0 0 0 22 9.7C22 5.9 17.5 3 12 3z"/><circle cx="7.5" cy="11.5" r="1.1"/><circle cx="10" cy="7.3" r="1.1"/><circle cx="15" cy="7.3" r="1.1"/>',
    pieces: '<path d="M6 3h12l3 6-9 12L3 9z"/><path d="M3 9h18M9 3l3 6 3-6M12 9v12"/>',
    board: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 12h16M12 4v16"/>',
    ui: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M8 9v11"/>',
    home: '<circle cx="12" cy="8" r="3"/><path d="M3 20l4-6h10l4 6z"/>',
    light: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>', redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9a5 5 0 0 0 0 10h3"/>',
    min: '<path d="M5 12h14"/>', max: '<path d="M5 15l7-7 7 7"/>', close: '<path d="M6 6l12 12M18 6 6 18"/>',
    reset: '<path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1L3.5 8.5"/><path d="M3.5 3.5v5h5"/>',
    prism: '<path d="M10 4 3 19h14z"/><path d="M13.6 11.6 21 9.5M14.6 13.6 21 13M15.6 15.6 21 16.5"/>',
  };

  // ---------------------------------------------------------------- the tabs
  const TABS = [
    { id: "looks", name: "Looks", sec: "presets" },
    { id: "pieces", name: "Pieces", sec: "crystal", groups: [
      ["Material", ["pxMaterial"]],
      ["White pieces", ["px.wTint", "px.wDepth", "px.wCore", "px.wGlow", "px.wIrid", "px.wFrost"]],
      ["Black pieces", ["px.bTint", "px.bDepth", "px.bCore", "px.bGlow", "px.bIrid", "px.bFrost"]],
      ["Glass", ["px.ior", "px.disp", "px.shine", "px.spark"]],
      ["On the board", ["px.shadow", "px.caustic", "px.angle", "pieceScale", "crystalLive"]],
    ] },
    { id: "board", name: "Board", sec: "board", groups: [
      ["Squares", ["sx:boards", "sx:squares", "texture", "px.sheen", "px.lines"]],
      ["Frame", ["frame", "corners", "px.halo", "px.hud", "coordStyle"]],
      ["Highlights", ["hl.last", "hl.sel", "hl.check", "hl.pre", "hl.target", "dotStyle"]],
    ] },
    { id: "ui", name: "Interface", sec: "prismlook", groups: [
      ["Colours", ["accent", "px.glow", "px.glow2", "px.warm", "px.turn"]],
      ["Room", ["px.bg", "px.stage", "px.grain"]],
      ["Glass", ["px.glass", "px.glassA", "px.blur", "px.rims", "px.radius"]],
      ["Type", ["px.head", "px.headW", "font", "ui"]],
    ] },
    { id: "home", name: "Home", sec: "homescene", groups: [
      ["Orb", ["px.orbSize", "px.orbHeight", "px.orbGlow", "px.orbMove"]],
      ["Grid", ["px.gridA", "px.gridB", "px.grid", "px.gridW"]],
      ["Floor and sky", ["px.floor", "px.floorK", "px.refl", "px.horizon", "px.studio"]],
      ["Camera", ["px.lean", "px.intro"]],
    ] },
    { id: "light", name: "Light", sec: "graphics", groups: [
      ["Lamp", ["lampTone", "lampColour", "lampPower", "px.lampH", "px.pool", "light"]],
      ["Moments", ["px.sweep", "gfxBurst", "gfxKings", "revealColour"]],
      ["Motion", ["fx", "anim", "px.glints", "px.tilt"]],
    ] },
  ];
  const TAB = Object.fromEntries(TABS.map(t => [t.id, t]));
  // The rooms have no glass surfaces, halo or Home orb: there these tabs hold what does change the screen
  const inRoom = () => root.dataset.skin === "hall";
  const plGroups = () => (window.PieceLook ? [["Edit the pieces", ["pl.on", "plNow", "plStyles"]], ...PieceLook.CONTROLS.map(([n, list]) => [n, list.map(c => "pl." + c.k)])] : []);
  const ROOM_GROUPS = {
    pieces: () => [["Set", ["pieces"]], ["On the squares", ["pieceScale", ...(S.pieces === "prism" ? ["px.shadow", "px.caustic", "px.angle", "crystalLive"] : ["pieceShadow"])]], ...(S.pieces === "prism" ? TAB.pieces.groups.slice(0, 4)  : plGroups())],
    board: () => [["Squares", ["sx:boards", "sx:squares", "texture"]], ["Size and frame", ["size", "frame", "corners", "coordStyle"]], TAB.board.groups[2]],
    ui: () => [["Where things are", ["players", "toolbar", "side", "panel"]], ["Menu", ["railNames", "railHover"]], ["Words", ["font", "ui"]], ["Colour", ["accent"]], ["Around the board", ["evalbar", "liveLines", "toastPlace"]]],
    light: () => [["Lamp", ["light", "lampTone", "lampColour", "lampPower"]], ["Moments", ["gfxBurst", "gfxKings", "revealColour"]], ["Motion", ["fx", "anim"]]],
  };
  const groupsOf = t => (inRoom() && ROOM_GROUPS[t.id] ? ROOM_GROUPS[t.id]() : t.groups || []);

  // controls only this panel has: a strip of every board, and the two square colours of the current one
  const cssColour = c => { const m = /rgba?\(([^)]+)\)/.exec(c || ""); if (!m) return hex6(c, "#888888"); const [r, g, b] = m[1].split(",").map(Number); return "#" + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, "0")).join("").toUpperCase(); };
  const OWN = {
    "sx:boards": { type: "box", id: "sx:boards", label: "Board", keys: ["board", "boardL", "boardD"], wide: true, on: "board",
      render: () => `<div class="sx-boards">${Object.entries(T.BOARDS).map(([k, [l, d, n]]) => `<button data-sx-board="${k}" class="${S.board === k ? "on" : ""}" title="${esc(n)}" aria-label="${esc(n)}" aria-pressed="${S.board === k}" style="--l:${esc(l)};--d:${esc(d)}"><i></i></button>`).join("")}` +
        `<button data-sx-board="custom" class="${S.board === "custom" ? "on" : ""}" title="Your colours" aria-label="Your colours" aria-pressed="${S.board === "custom"}" style="--l:${esc(S.boardL)};--d:${esc(S.boardD)}"><i></i><em>+</em></button></div>` },
    "sx:squares": { type: "box", id: "sx:squares", label: "Square colours", keys: [], on: "board", help: "Changing either makes the board your own colours.",
      render: () => { const [l, d] = T.boardColours();
        return `<div class="sx-two"><label class="sx-col"><input type="color" data-box="boardCustom" data-side="L" value="${cssColour(l)}" aria-label="Light squares"><span>Light</span></label>` +
          `<label class="sx-col"><input type="color" data-box="boardCustom" data-side="D" value="${cssColour(d)}" aria-label="Dark squares"><span>Dark</span></label></div>`; } },
  };
  const itemOf = k => OWN[k] || ST.ITEM[k];
  const keysOf = it => (it.k ? [it.k] : it.keys || []);
  const modified = it => keysOf(it).some(k => !same(JSON.stringify(ST.get(k) ?? ""), JSON.stringify(ST.defOf(k) ?? "")));

  // one setting as a row: the label (with a reset when it differs from standard), a line of help, the control
  function control(it) {
    const v = it.k ? ST.get(it.k) : undefined, name = esc(it.short || it.label);
    if (it.type === "rng") {
      const p = (+v - it.min) / (it.max - it.min) * 100, dv = ST.defOf(it.k), d = (+dv - it.min) / (it.max - it.min) * 100;
      return `<input type="range" data-k="${it.k}" min="${it.min}" max="${it.max}" step="${it.step}" value="${v}" aria-label="${name}" style="--p:${p.toFixed(2)}%;--d:${Math.min(100, Math.max(0, d)).toFixed(2)}%">` +
        `<output class="val">${esc(it.fmt ? it.fmt(+v) : String(v))}</output>`;
    }
    if (it.type === "seg") return `<div class="chips sx-chips" data-k="${it.k}" role="group" aria-label="${name}">${it.opts.map(([val, l]) => `<button data-v="${esc(String(val))}" class="${String(v) === String(val) ? "on" : ""}" aria-pressed="${String(v) === String(val)}">${esc(l)}</button>`).join("")}</div>`;
    if (it.type === "tog") return `<label class="sx-switch"><input type="checkbox" role="switch" data-k="${it.k}" ${v ? "checked" : ""} aria-label="${name}"><i></i></label>`;
    if (it.type === "col") {
      const shown = v || ST.fallbackOf(it);
      return `<div class="st-colors sx-col" data-k="${it.k}"><input type="color" data-k="${it.k}" value="${esc(hex6(shown, "#888888"))}" aria-label="${name}">` +
        `<input class="sx-hex${v ? "" : " std"}" data-hex="${it.k}" value="${esc(hex6(shown, "#888888").toUpperCase())}" maxlength="7" spellcheck="false" autocomplete="off" aria-label="${name}, hex code"></div>`;
    }
    if (it.type === "box") return it.render(it);
    return "";
  }
  function row(k, group) {
    const it = itemOf(k); if (!it || (it.show && !it.show())) return "";
    const wide = it.type === "box" || it.type === "seg" || it.wide, name = esc(it.short || it.label);
    if (group && (it.short || it.label) === group) return `<div class="sx-row sx-t-${it.type} wide nolab" data-item="${esc(k)}">${it.help ? `<p class="sx-help">${esc(it.help)}</p>` : ""}<div class="sx-ctl">${control(it)}</div></div>`;
    const reset = it.type !== "box" && modified(it) ? `<button class="sx-r" data-reset="${esc(k)}" title="Back to standard" aria-label="Reset ${name}">${svg(IC.reset)}</button>` : "";
    return `<div class="sx-row sx-t-${it.type}${wide ? " wide" : ""}" data-item="${esc(k)}"><div class="sx-lab"><span class="sx-name">${name}</span>${reset}</div>` +
      (it.help ? `<p class="sx-help">${esc(it.help)}</p>` : "") + `<div class="sx-ctl">${control(it)}</div></div>`;
  }
  const note = (text, act, label) => `<div class="sx-note"><p>${esc(text)}</p>${act ? `<button class="btn small" data-act="${act}">${esc(label)}</button>` : ""}</div>`;
  const prismOn = () => root.dataset.skin === "prism" && root.dataset.theme === "dark";
  function notes(id) {
    if (inRoom() && id !== "home") return "";
    if (id === "pieces") {
      if (S.pieces !== "prism") return note("These change the crystal pieces, and another piece set is in use.", "use-crystal", "Use crystal pieces");
      if (T.crystal && T.crystal.software) return note("No graphics chip was found, so the pieces are drawn once as pictures. They still follow these settings, a moment after each change.");
      if (S.crystalLive === false || S.three === false || S.fx === "off") return note("The pieces are still pictures right now. Turn on Live ray-traced pieces below to see them traced on the board.");
    }
    if (id === "ui" && !prismOn()) return note("These colours belong to the Prism look in the dark theme.", "use-prism", "Switch to Prism");
    if (id === "home") {
      if (S.three === false || S.fx === "off") return note("3D scenes are off, so Home shows a still backdrop.", "three-on", "Turn 3D scenes on");
      if (root.dataset.rt === "off") return note("No graphics chip was found, so Home shows a still backdrop instead of the ray-traced scene.");
    }
    return "";
  }
  function groupsTab(tab) {
    return notes(tab.id) + groupsOf(tab).map(([title, keys]) => { const rows = keys.map(k => row(k, title)).join(""); return rows ? `<section class="sx-group"><h3>${esc(title)}</h3>${rows}</section>` : ""; }).join("");
  }

  // the Looks tab: whole looks, your own, and codes to share
  function lookCard(o, name, attrs, extra = "") {
    const px = { ...T.DEF.px, ...(o.px || {}) }, h = (v, d) => esc(hex6(v, d));
    const [l, d] = o.board === "custom" ? [o.boardL || S.boardL, o.boardD || S.boardD] : T.BOARDS[o.board] || T.BOARDS.prism;
    const style = `--bg:${h(px.bg, PX.bg)};--l:${esc(cssColour(l))};--d:${esc(cssColour(d))};--wt:${h(px.wTint, GLASS.wTint)};--wc:${h(px.wCore, GLASS.wCore)};--bt:${h(px.bTint, GLASS.bTint)};--bc:${h(px.bCore, GLASS.bCore)};` +
      `--s1:${h(px.glow, PX.glow)};--s2:${h(o.accent, PX.accent)};--s3:${h(px.glow2, PX.glow2)};--s4:${h(px.warm, PX.warm)};--s5:${h(px.turn, PX.turn)}`;
    const on = matches(o);
    return `<div class="sx-look${on ? " on" : ""}"><button ${attrs} style="${style}" aria-pressed="${on}"><span class="sx-lp" aria-hidden="true"><i class="b"></i><i class="g w"></i><i class="g k"></i><i class="s"></i></span><b>${esc(name)}</b></button>${extra}</div>`;
  }
  function looksTab() {
    const mine = read(LKEY, []);
    const sh = T.shell, now = sh && sh.roomNow ? sh.roomNow() : "";
    return (sh && sh.ROOMS ? `<section class="sx-group"><h3>Rooms</h3><p class="sx-help">The whole look in one click. ${S.roomBoard === false ? "Your board and pieces stay as they are." : "Its board and pieces come with it."}</p><div class="roomgrid sx-rooms">${Object.keys(sh.ROOMS).map(id => sh.roomCard(id, id === now)).join("")}</div></section>` : "") +
      `<section class="sx-group"><h3>Crystal looks</h3><p class="sx-help">Glass pieces, with a board, colours and Home scene made for them.</p>` +
      `<div class="sx-looks">${LOOKS.map((L, i) => lookCard(full(L.s), L.name, `data-look="b${i}"`)).join("")}</div></section>` +
      `<section class="sx-group"><h3>Your looks</h3>` +
      (mine.length ? `<div class="sx-looks">${mine.map((L, i) => lookCard(L.s, L.name, `data-look="m${i}"`, `<button class="del" data-del="${i}" aria-label="Delete ${esc(L.name)}" title="Delete">${svg(IC.close)}</button>`)).join("")}</div>`
                   : `<p class="sx-help">Save the look you have now to come back to it, or to keep several.</p>`) +
      `<div class="sx-line"><input type="text" id="sxLookName" maxlength="32" placeholder="Name this look" aria-label="Name for the current look"><button class="btn small primary" data-act="save-look">Save</button></div></section>` +
      `<section class="sx-group"><h3>Share</h3><p class="sx-help">A look code holds the whole look as text. Paste one from someone else to try their look.</p>` +
      `<div class="sx-line"><button class="btn small" data-act="copy-code">Copy look code</button></div>` +
      `<div class="sx-line"><input type="text" id="sxCode" placeholder="Paste a look code" aria-label="Look code" spellcheck="false" autocomplete="off"><button class="btn small" data-act="paste-code">Apply</button></div></section>`;
  }

  // ---------------------------------------------------------------- the panel
  const saved = read(UKEY, {});
  let tab = TAB[saved.tab] ? saved.tab : "looks", homeOpened = false, opener = null;
  const panel = document.createElement("section");
  panel.className = "studio"; panel.id = "studio"; panel.hidden = true;
  panel.setAttribute("role", "dialog"); panel.setAttribute("aria-modal", "false"); panel.setAttribute("aria-labelledby", "sxTitle");
  panel.innerHTML = `<div class="sx-head"><h2 id="sxTitle">Customise</h2><div class="sx-acts">` +
    `<button class="sx-ico" data-act="undo" title="Undo (Ctrl+Z)" aria-label="Undo">${svg(IC.undo)}</button><button class="sx-ico" data-act="redo" title="Redo (Ctrl+Shift+Z)" aria-label="Redo">${svg(IC.redo)}</button>` +
    `<button class="sx-ico" data-act="min" aria-label="Minimise" aria-expanded="true">${svg(IC.min)}</button><button class="sx-ico" data-act="close" aria-label="Close Customise">${svg(IC.close)}</button></div></div>` +
    `<div class="sx-tabs" role="tablist" aria-label="Parts of the look"></div><div class="sx-body" id="sxBody" role="tabpanel" tabindex="-1"></div>` +
    `<div class="sx-foot"><button class="btn small" data-act="reset-tab">Reset this tab</button><button class="btn small" data-act="all">All settings</button></div>`;
  document.body.insertBefore(panel, $("#toast"));
  const tabsEl = $(".sx-tabs", panel), body = $("#sxBody"), head = $(".sx-head", panel);
  ST.wire(body);

  const tabsNow = () => TABS.filter(t => !(t.id === "home" && inRoom() && T.shell && T.shell.roomNow() !== "crystal"));      // (the Home scene is the crystal room's)
  function paintTabs() {
    if (!tabsNow().some(t => t.id === tab)) tab = "looks";
    tabsEl.innerHTML = tabsNow().map(t => `<button role="tab" id="sxt-${t.id}" data-tab="${t.id}" aria-selected="${t.id === tab}" aria-controls="sxBody" tabindex="${t.id === tab ? 0 : -1}">${svg(IC[t.id])}<span>${esc(t.name)}</span></button>`).join("");
    body.setAttribute("aria-labelledby", "sxt-" + tab);
  }
  function paintHead() {
    if (panel.hidden) return;
    $('[data-act="undo"]', panel).disabled = !undo.length; $('[data-act="redo"]', panel).disabled = !redo.length;
    const rt = $('[data-act="reset-tab"]', panel); rt.hidden = tab === "looks";
  }
  // keep the keyboard focus on the same control when the panel redraws
  const FOCUS_ATTRS = ["k", "v", "c", "act", "look", "del", "sxBoard", "box", "i", "side", "reset", "hex", "tab"];
  function focusKey(el) {
    if (!el || !panel.contains(el) || el === body) return null;
    if (el.id) return "#" + CSS.escape(el.id);
    const parts = FOCUS_ATTRS.filter(a => el.dataset[a] !== undefined).map(a => `[data-${a.replace(/[A-Z]/g, m => "-" + m.toLowerCase())}="${CSS.escape(el.dataset[a])}"]`);
    const par = el.closest("[data-k]"), pk = par && par !== el ? `[data-k="${CSS.escape(par.dataset.k)}"] ` : "";
    const ty = el.getAttribute("type");
    return parts.length ? pk + el.tagName.toLowerCase() + parts.join("") + (ty ? `[type="${CSS.escape(ty)}"]` : "") : null;
  }
  function paint() {
    if (panel.hidden) return;
    const keep = body.scrollTop, fk = focusKey(document.activeElement), item = document.activeElement && document.activeElement.closest && document.activeElement.closest("[data-item]");
    const typed = Object.fromEntries(["sxLookName", "sxCode"].map(id => [id, ($("#" + id) || {}).value || ""]));
    paintTabs(); paintHead();
    body.innerHTML = tab === "looks" ? looksTab() : groupsTab(TAB[tab]);
    for (const [id, v] of Object.entries(typed)) { const el = $("#" + id); if (el && v) el.value = v; }
    body.scrollTop = keep;
    if (fk) {
      let el = null; try { el = panel.querySelector(fk); } catch (e) { /* */ }
      if (!el && item) { const r = body.querySelector(`[data-item="${CSS.escape(item.dataset.item)}"]`); el = r && r.querySelector("input, button"); }
      if (el) el.focus({ preventScroll: true });
    }
  }
  let paintTimer = 0;
  const paintSoon = () => { cancelAnimationFrame(paintTimer); paintTimer = requestAnimationFrame(paint); };

  // Home: its tab shows the Home scene behind the panel, and puts things back when you leave it
  function homeFor(id) {
    if (!T.home) return;
    if (id === "home" && !T.home.visible() && S.three !== false) { T.home.show(); homeOpened = true; requestAnimationFrame(() => { const b = $(`#sxt-home`); if (b) b.focus({ preventScroll: true }); }); }
    else if (id !== "home" && homeOpened) { homeOpened = false; T.home.hide(); }
  }
  function setTab(id, focus) {
    if (!TAB[id]) return;
    tab = id; write(UKEY, { ...read(UKEY, {}), tab });
    homeFor(id); body.scrollTop = 0; paint(); fitPhone();
    if (focus) { const b = $(`#sxt-${id}`); if (b) b.focus(); }
  }

  // ---------------------------------------------------------------- opening, closing, moving
  function place() {
    const p = read(UKEY, {});
    panel.style.width = panel.style.maxHeight = "";
    if (matchMedia("(max-width: 720px)").matches || !Number.isFinite(p.x)) {
      panel.style.left = panel.style.top = ""; panel.classList.remove("moved");
      // on the board: exactly over the panel of the game, so the whole board stays in view while it changes
      const side = document.querySelector(".side"), r = side && side.offsetParent && !(T.home && T.home.visible()) ? side.getBoundingClientRect() : null;
      if (r && r.width > 300 && innerWidth > 960) { Object.assign(panel.style, { left: r.left + "px", top: r.top + "px", width: r.width + "px", maxHeight: r.height + "px" }); panel.classList.add("moved"); }
      return;
    }
    const w = panel.offsetWidth || 372, x = Math.min(Math.max(8, p.x), innerWidth - w - 8), y = Math.min(Math.max(8, p.y), innerHeight - 120);
    Object.assign(panel.style, { left: x + "px", top: y + "px" }); panel.classList.add("moved");
  }
  // on a phone the panel is a sheet along the bottom: bring the board up under the top bar and give the sheet the
  // room left below it, so the whole board stays in view while it changes
  const phone = () => matchMedia("(max-width: 720px)").matches;
  function fitPhone() {
    panel.style.maxHeight = "";
    if (!phone() || panel.hidden || panel.classList.contains("min") || (T.home && T.home.visible())) return;
    const bd = $("#board"); if (!bd) return;
    const tb = ($(".topbar") || {}).offsetHeight || 58;
    scrollTo({ top: Math.max(0, bd.getBoundingClientRect().top + scrollY - tb - 6), behavior: "instant" });
    requestAnimationFrame(() => { const room = Math.floor(innerHeight - bd.getBoundingClientRect().bottom - 8); panel.style.maxHeight = Math.min(innerHeight * 0.62, Math.max(240, room)) + "px"; });
  }
  function open(id) {
    if (ST.isOpen && ST.isOpen()) ST.close();
    opener = document.activeElement;
    panel.hidden = false; panel.classList.toggle("min", !!read(UKEY, {}).min); place(); setTimeout(() => { if (!panel.hidden) place(); }, 380);      // (again once Home has faded and the board stands)
   
    btn.classList.add("on"); btn.setAttribute("aria-expanded", "true");
    if (id && TAB[id]) tab = id;
    homeFor(tab); paint(); fitPhone();
    requestAnimationFrame(() => { const b = $(`#sxt-${tab}`); if (b) b.focus({ preventScroll: true }); });
  }
  function close() {
    if (panel.hidden) return;
    panel.hidden = true; btn.classList.remove("on"); btn.setAttribute("aria-expanded", "false");
    if (homeOpened) { homeOpened = false; T.home && T.home.hide(); }
    if (opener && opener.isConnected && opener.focus) opener.focus({ preventScroll: true });
  }
  const toggle = () => (panel.hidden ? open() : close());
  // drag by the title bar (not on a phone, where the panel is a sheet along the bottom); a double-click puts it back
  let drag = null;
  head.addEventListener("pointerdown", e => {
    if (e.target.closest("button") || matchMedia("(max-width: 720px)").matches || e.button !== 0) return;
    const r = panel.getBoundingClientRect(); drag = { dx: e.clientX - r.left, dy: e.clientY - r.top, id: e.pointerId };
    head.setPointerCapture(e.pointerId); panel.classList.add("dragging");
  });
  head.addEventListener("pointermove", e => {
    if (!drag || e.pointerId !== drag.id) return;
    const w = panel.offsetWidth, x = Math.min(Math.max(8, e.clientX - drag.dx), innerWidth - w - 8), y = Math.min(Math.max(8, e.clientY - drag.dy), innerHeight - 80);
    Object.assign(panel.style, { left: x + "px", top: y + "px" }); panel.classList.add("moved");
  });
  const endDrag = e => { if (!drag || e.pointerId !== drag.id) return; drag = null; panel.classList.remove("dragging"); const r = panel.getBoundingClientRect(); write(UKEY, { ...read(UKEY, {}), x: r.left, y: r.top }); };
  head.addEventListener("pointerup", endDrag); head.addEventListener("pointercancel", endDrag);
  head.addEventListener("dblclick", e => { if (e.target.closest("button")) return; const p = read(UKEY, {}); delete p.x; delete p.y; write(UKEY, p); place(); });
  addEventListener("resize", () => { if (!panel.hidden) { place(); fitPhone(); } });

  // ---------------------------------------------------------------- what the controls do
  function applyLook(o, label) {
    ST.applySettings(o);
    if (label) T.toast(label, 1500);
    if (T.prism && T.prism.sweep) T.prism.sweep();
  }
  panel.addEventListener("click", e => {
    const t = e.target;
    const tb = t.closest("[data-tab]"); if (tb) { setTab(tb.dataset.tab); return; }
    const del = t.closest("[data-del]");
    if (del) { const mine = read(LKEY, []), i = +del.dataset.del, L = mine[i]; if (!L) return; mine.splice(i, 1); write(LKEY, mine); T.toast(`Deleted ${L.name}`, 1400); paint(); return; }
    const rc = t.closest("[data-room-id]"); if (rc) { T.shell.room(rc.dataset.roomId, S.roomBoard !== false); paint(); return; }
    const lk = t.closest("[data-look]");
    if (lk) {
      const id = lk.dataset.look, i = +id.slice(1);
      if (id[0] === "b") applyLook(full(LOOKS[i].s), `Look: ${LOOKS[i].name}`);
      else { const L = read(LKEY, [])[i]; if (L) applyLook(L.s, `Look: ${L.name}`); }
      return;
    }
    const bd = t.closest("[data-sx-board]");
    if (bd) { S.board = bd.dataset.sxBoard; ST.changed(ST.ITEM.board); T.emit("settings", "board"); paint(); return; }
    const rs = t.closest("[data-reset]");
    if (rs) { const k = rs.dataset.reset, it = itemOf(k); for (const kk of keysOf(it)) ST.set(kk, clone(ST.defOf(kk))); ST.changed(it); if (OWN[k]) T.emit("settings", "board"); paint(); return; }
    const a = t.closest("[data-act]"); if (!a) return;
    const act = a.dataset.act;
    if (act === "close") close();
    else if (act === "min") { const m = !panel.classList.contains("min"); panel.classList.toggle("min", m); a.setAttribute("aria-expanded", String(!m)); a.innerHTML = svg(m ? IC.max : IC.min); a.setAttribute("aria-label", m ? "Expand" : "Minimise"); write(UKEY, { ...read(UKEY, {}), min: m }); fitPhone(); }
    else if (act === "undo") doUndo();
    else if (act === "redo") doRedo();
    else if (act === "all") { const sec = TAB[tab].sec; close(); ST.open(sec); }
    else if (act === "reset-tab") {
      if (!a.dataset.sure) { a.dataset.sure = "1"; a.textContent = "Sure? Click again"; setTimeout(() => { if (a.isConnected) { delete a.dataset.sure; a.textContent = "Reset this tab"; } }, 3000); return; }
      const keys = new Set(groupsOf(TAB[tab]).flatMap(([, ks]) => ks.flatMap(k => { const it = itemOf(k); return it ? keysOf(it) : []; })));
      for (const k of keys) ST.set(k, clone(ST.defOf(k)));
      T.save(); ST.applyAll(); ST.repaint(); T.toast(`${TAB[tab].name}: back to standard`, 1500);
    }
    else if (act === "use-crystal") applyLook({ pieces: "prism" });
    else if (act === "use-prism") applyLook({ skin: "prism", theme: "dark" });
    else if (act === "three-on") applyLook({ three: true, fx: S.fx === "off" ? "full" : S.fx });
    else if (act === "save-look") {
      const inp = $("#sxLookName"), name = inp && inp.value.trim();
      if (!name) { T.toast("Give the look a name first", 1600); inp && inp.focus(); return; }
      const mine = read(LKEY, []); mine.push({ name: name.slice(0, 32), s: lookNow() });
      if (!write(LKEY, mine)) { T.toast("Browser storage is full", 2200); return; }
      T.toast(`Saved ${name}`, 1400); paint();
    }
    else if (act === "copy-code") {
      const code = encode(lookNow());
      const done = () => T.toast("Look code copied", 1500);
      const fallback = () => { const inp = $("#sxCode"); if (inp) { inp.value = code; inp.focus(); inp.select(); } T.toast("Copy the code from the box below", 2200); };
      try { navigator.clipboard.writeText(code).then(done, fallback); } catch (x) { fallback(); }
    }
    else if (act === "paste-code") {
      const inp = $("#sxCode"), o = decode(inp && inp.value);
      if (!o) { T.toast("That is not a look code. They start with TABULA-LOOK-1:", 2600); return; }
      applyLook(fromCode(o), "Look code applied");
    }
  });
  // sliders: the filled part of the track follows the thumb; the panel redraws when a drag ends
  body.addEventListener("input", e => {
    const t = e.target;
    if (t.type === "range") t.style.setProperty("--p", ((t.value - t.min) / (t.max - t.min) * 100).toFixed(2) + "%");
    if (t.type === "color" && t.dataset.k) { const hx = t.parentElement.querySelector(".sx-hex"); if (hx) { hx.value = t.value.toUpperCase(); hx.classList.remove("std"); } }
  });
  body.addEventListener("change", e => {
    const t = e.target;
    if (t.type === "range") paintSoon();
    if (t.dataset.hex) {
      const k = t.dataset.hex, it = ST.ITEM[k], m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(t.value.trim());
      if (!m) { T.toast("A colour code looks like #5EF0FF", 2000); paint(); return; }
      const h = m[1].length === 3 ? m[1].split("").map(c => c + c).join("") : m[1];
      ST.set(k, "#" + h.toUpperCase()); ST.changed(it); paint();
    }
    if (t.dataset.box === "boardCustom") paintSoon();
  });
  body.addEventListener("keydown", e => { if (e.key === "Enter" && (e.target.id === "sxLookName" || e.target.id === "sxCode")) { e.preventDefault(); $(`[data-act="${e.target.id === "sxCode" ? "paste-code" : "save-look"}"]`, panel).click(); } });
  // keys: Esc closes, Ctrl+Z / Ctrl+Shift+Z undo and redo, arrows move along the tabs. Nothing typed here
  // reaches the board's own shortcuts.
  panel.addEventListener("keydown", e => {
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); close(); return; }
    const typing = e.target.matches("input[type=text], input:not([type])");
    if ((e.ctrlKey || e.metaKey) && !typing && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? doRedo() : doUndo(); return; }
    if ((e.ctrlKey || e.metaKey) && !typing && e.key.toLowerCase() === "y") { e.preventDefault(); doRedo(); return; }
    const tb = e.target.closest("[role=tab]");
    if (tb && ["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) {
      e.preventDefault(); const i = TABS.findIndex(t => t.id === tab);
      const j = e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : (i + (e.key === "ArrowRight" ? 1 : -1) + TABS.length) % TABS.length;
      setTab(TABS[j].id, true);
    }
  });
  // redraw when anything changes the settings from elsewhere (Settings, a preset, an import, undo)
  T.on("settingsPaint", () => { if (!panel.hidden) paintSoon(); });
  T.on("settings", k => { if (!panel.hidden && (k === "*" || k === "px.*")) paintSoon(); });

  // ---------------------------------------------------------------- ways in: the top bar, the menu, Settings
  const btn = document.createElement("button");
  btn.className = "btn icon"; btn.id = "hStudio"; btn.title = "Customise the look"; btn.setAttribute("aria-label", "Customise the look"); btn.setAttribute("aria-controls", "studio"); btn.setAttribute("aria-expanded", "false");
  btn.innerHTML = svg(IC.prism);
  btn.onclick = toggle;
  const acts = $(".topactions"); if (acts) acts.insertBefore(btn, $("#hSettings") || null);
  if (T.hub) T.hub.add({ order: 84, title: "Customise", desc: "Pieces, board, colours, Home and light", open: () => open(), icon: svg(IC.prism) });

  T.studio = { open, close, toggle, setTab, looks: LOOKS, encode, decode, lookNow, isOpen: () => !panel.hidden };
})();
