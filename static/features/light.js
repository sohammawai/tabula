/* The lamp: a light that hangs over the board and follows the pointer.
   Every piece casts its own shadow away from the light, as a point light would (the further the piece is from the
   lamp, the longer and softer its shadow), pieces right under the lamp catch a little shine, and the squares get a
   pool of light with darker edges. Away from the board, the card, tile or button under the pointer catches a glint,
   and the Home board tilts a few degrees toward it.
   Settings > Effects > "Lamp over the board": follows the pointer, fixed, or off. "Effects: Off" also turns it off,
   and with reduced motion the lamp stays fixed. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const { $, S } = T;
  const board = $("#board"), layer = $("#pieces");
  if (!board || !layer) return;

  const lamp = document.createElement("div");
  lamp.className = "lamp"; lamp.setAttribute("aria-hidden", "true");
  board.insertBefore(lamp, $("#ripples"));

  const REST = { x: 0.18, y: -0.32 };          // where the lamp hangs when the pointer is away: above the top-left
  const TOP = 0.034, LIFT = 0.11;               // piece height and a lifted (dragged) piece, in board widths
  let HEIGHT = 0.85;                            // the lamp's height (Settings > Graphics > Lamp height)
  const px = () => S.px || {};
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const fine = matchMedia("(hover: hover) and (pointer: fine)");

  let mode = "off", cur = { ...REST }, aim = { ...REST }, raf = 0, rect = null, away = null;
  const modeNow = () => (S.fx === "off" || S.light === "off" ? "off" : S.light === "fixed" || reduced.matches ? "fixed" : "pointer");

  // the piece's square (or drag position) straight from its transform, so nothing forces a layout
  const RX = /translate\((-?[\d.]+)%,\s*(-?[\d.]+)%\)/;
  function centre(el) {
    const m = RX.exec(el.style.transform || ""); if (!m) return null;
    return { x: (+m[1] / 100 + 0.5) / 8, y: (+m[2] / 100 + 0.5) / 8 };
  }

  function paint() {
    const w = rect ? rect.width : board.offsetWidth; if (!w) return;
    board.style.setProperty("--lx", (cur.x * 100).toFixed(2) + "%");
    board.style.setProperty("--ly", (cur.y * 100).toFixed(2) + "%");
    if (board.classList.contains("crystal-on")) return;       // the ray-traced pieces cast their own shadows
    const shadows = document.documentElement.dataset.pshadow !== "off", own = window.PieceLook ? PieceLook.shadow(S.pl) : { k: 1, s: 1, d: 1, c: "0,0,0" }, soft = v => (v > 1 ? Math.sqrt(v) : v);      // (the lamp throws longer shadows by itself)
    for (const el of layer.children) {
      if (!el.classList || !el.classList.contains("pc")) continue;
      const c = centre(el); if (!c) continue;
      const dx = c.x - cur.x, dy = c.y - cur.y, d = Math.hypot(dx, dy);
      const top = el.classList.contains("drag") ? LIFT : TOP;
      const k = top / Math.max(HEIGHT - top, 0.2);  // similar triangles: how far the top of the piece's shadow travels
      const ox = dx * k * w, oy = dy * k * w, len = Math.hypot(ox, oy);
      const blur = 0.003 * w + len * 0.55, alpha = Math.max(0.16, 0.42 - 0.14 * Math.min(d, 1.4));
      const shine = 1 + 0.12 * Math.max(0, 1 - d / 0.32);
      const f = ((shadows ? `drop-shadow(${(ox * soft(own.d)).toFixed(1)}px ${(oy * soft(own.d)).toFixed(1)}px ${(blur * own.s).toFixed(1)}px rgba(${own.c},${Math.min(1, alpha * soft(own.k)).toFixed(2)})) ` : "")
        + (shine > 1.004 ? `brightness(${shine.toFixed(3)})` : "")).trim() || "none";
      if (el._lamp !== f) { el._lamp = f; el.style.filter = f; }  // only real changes, so the observer below settles
    }
  }
  function clear() { for (const el of layer.children) if (el.style) { el.style.filter = ""; el._lamp = null; } }

  function step() {
    raf = 0;
    const a = mode === "pointer" ? aim : REST;
    cur.x += (a.x - cur.x) * 0.2; cur.y += (a.y - cur.y) * 0.2;
    const done = Math.abs(a.x - cur.x) < 0.0015 && Math.abs(a.y - cur.y) < 0.0015;
    if (done) { cur.x = a.x; cur.y = a.y; }
    paint();
    if (!done) raf = requestAnimationFrame(step);
  }
  const kick = () => { if (mode !== "off" && !raf) raf = requestAnimationFrame(step); };

  // ---------------------------------------------------------------- the pointer
  function onMove(e) {
    if (mode === "off") return;
    if (mode === "pointer") {
      rect = board.getBoundingClientRect();
      if (rect.width) {
        aim = { x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height };
        clearTimeout(away);
        if (e.pointerType !== "mouse") away = setTimeout(() => { aim = { ...REST }; kick(); }, 1600);  // a finger lifts away
        kick();
      }
    }
    if (e.pointerType === "mouse" && px().glints !== false) glint(e); else if (litEl) hideGlint();
    tilt(e);
  }
  addEventListener("pointermove", onMove, { passive: true });
  addEventListener("pointerdown", onMove, { passive: true });
  document.addEventListener("mouseout", e => { if (!e.relatedTarget) { aim = { ...REST }; kick(); hideGlint(); untilt(); } });
  addEventListener("blur", () => { aim = { ...REST }; kick(); hideGlint(); });

  // new pieces, moved pieces and a new piece set all need their shadows redrawn
  new MutationObserver(() => { if (mode !== "off") kick(); }).observe(layer, { childList: true, attributes: true, subtree: true, attributeFilter: ["class", "style"] });
  new ResizeObserver(() => { rect = null; kick(); }).observe(board);

  // ---------------------------------------------------------------- a glint on whatever card or button is under the mouse
  const LIT = ".hc, .hubtile, .home-links button, .hh-cta, .btn, .chips button, .hg-list button, .bothero, .botline, .rung, .tr-item, .st-sec, .mb-card";
  const gl = document.createElement("div");
  gl.className = "glint"; gl.setAttribute("aria-hidden", "true"); document.body.appendChild(gl);
  let litEl = null;
  function glint(e) {
    const t = e.target && e.target.closest ? e.target.closest(LIT) : null;
    if (mode === "off" || !t || t.disabled) return hideGlint();
    const r = t.getBoundingClientRect();
    if (t !== litEl) {
      litEl = t;
      gl.style.borderRadius = getComputedStyle(t).borderRadius || "10px";
      gl.style.setProperty("--gs", Math.max(160, Math.min(520, Math.max(r.width, r.height) * 1.2)) + "px");
    }
    Object.assign(gl.style, { left: r.left + "px", top: r.top + "px", width: r.width + "px", height: r.height + "px" });
    gl.style.setProperty("--gx", (e.clientX - r.left) + "px"); gl.style.setProperty("--gy", (e.clientY - r.top) + "px");
    gl.classList.add("on");
  }
  function hideGlint() { litEl = null; gl.classList.remove("on"); }
  addEventListener("scroll", hideGlint, { passive: true, capture: true });

  // ---------------------------------------------------------------- the Home board leans toward the pointer
  let tilted = null;
  function tilt(e) {
    const hb = document.querySelector(".home:not([hidden]) .hb-board");
    if (mode !== "pointer" || !hb || e.pointerType !== "mouse" || px().tilt === false) return untilt();
    const r = hb.getBoundingClientRect();
    const nx = Math.max(-1, Math.min(1, (e.clientX - (r.left + r.width / 2)) / (r.width * 1.4)));
    const ny = Math.max(-1, Math.min(1, (e.clientY - (r.top + r.height / 2)) / (r.height * 1.4)));
    hb.style.transform = `perspective(900px) rotateX(${(-ny * 7).toFixed(2)}deg) rotateY(${(nx * 7).toFixed(2)}deg)`;
    hb.style.setProperty("--sx", (50 + nx * 40).toFixed(1) + "%"); hb.style.setProperty("--sy", (50 + ny * 40).toFixed(1) + "%");
    hb.classList.add("tilting"); tilted = hb;
  }
  function untilt() { if (tilted) { tilted.style.transform = ""; tilted.classList.remove("tilting"); tilted = null; } }

  // ---------------------------------------------------------------- settings
  // the lamp's colour and brightness are shared with the ray-traced scene (Settings > Graphics)
  const TONES = { warm: "255,236,206", neutral: "255,250,242", cool: "214,230,255", moon: "190,210,255", ember: "255,196,150" };
  function tone() {
    const root = document.documentElement, c = /^#[0-9a-f]{6}$/i.test(S.lampColour || "") ? S.lampColour : "#FFE2B8", n = parseInt(c.slice(1), 16);
    root.style.setProperty("--lamp-rgb", S.lampTone === "custom" ? `${n >> 16 & 255},${n >> 8 & 255},${n & 255}` : TONES[S.lampTone] || TONES.warm);
    root.style.setProperty("--lamp-k", String(Math.max(0.3, Math.min(2, (+S.lampPower || 100) / 100))));
  }
  function apply() {
    tone();
    HEIGHT = 0.85 * Math.min(2.2, Math.max(0.4, (+px().lampH || 100) / 100));
    if (px().glints === false) hideGlint();
    if (px().tilt === false) untilt();
    mode = modeNow();
    document.documentElement.dataset.lamp = mode;
    if (mode === "off") { cancelAnimationFrame(raf); raf = 0; clear(); hideGlint(); untilt(); return; }
    if (mode === "fixed") { aim = { ...REST }; hideGlint(); untilt(); }
    kick();
  }
  T.on("settings", k => { if (!k || k === "*" || k === "light" || k === "fx" || k === "pieceShadow" || /^lamp|^px\.(lampH|glints|tilt|\*)/.test(k)) apply(); });
  T.on("pieces", kick); T.on("pieceShadow", kick);
  reduced.addEventListener && reduced.addEventListener("change", apply);
  if (!fine.matches) gl.hidden = true;
  apply();
  T.lamp = { apply, state: () => ({ mode, cur: { ...cur } }) };
})();
