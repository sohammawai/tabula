/* The board in 3D: carved pieces on a wooden board you can turn, zoom and play on.
   static/board3d.js draws the board and the pieces (WebGL, only when something moves). The flat board stays underneath as
   the one that knows: squares, marks, arrows, badges and effects are its own layers, laid on the wood or standing over it,
   so everything that draws on the flat board shows here too.
   Settings > Board > "Board in 3D", the 3D button under the board, or the D key; C goes through the views. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const { $, S } = T, board = $("#board"), root = document.documentElement, FILES = "abcdefgh";
  if (!board) return;
  const STAMP = (document.currentScript && new URL(document.currentScript.src).searchParams.get("v")) || "0";
  const VIEWS = { seat: "From your seat", low: "Low, across the board", top: "From above" };
  let view = null, want = "", look = "", broken = false, list = [], held = null, dream = null;
  const fr = s => [FILES.indexOf(s[0]), +s[1] - 1], name = p => p && FILES[p.f] + (p.r + 1);
  const still = () => T.fxLevel() < 1 || matchMedia("(prefers-reduced-motion: reduce)").matches;
  const hidden = () => root.dataset.blind === "hidden";

  // ------------------------------------------------------------ what app.js asks of the 3D board (T.solid() is null when it is flat)
  const api = {
    /** The pieces as they stand now: [{ el, sq, t, c }]. */
    men(all, o = {}) { list = all; if (view) put(o); },
    /** Future sight: the pieces play a line that isn't in the game, in the same form as men(); null brings the game back. */
    dream(all, o = {}) { dream = all; if (view) put(o); },
    /** The square under the pointer. want: the squares that would be an answer; one of them counts even behind a tall piece. */
    at(e, want) {
      const s = name(view.pick(e.clientX, e.clientY)); if (!s || !want || !want.length || want.includes(s)) return s;
      const g = name(view.pick(e.clientX, e.clientY, false)); return g && want.includes(g) ? g : s;
    },
    orbit(e) { view.orbit(e); },
    /** A dragged piece follows the pointer; answers with the square under it. */
    carry(el, e) { if (held !== el) { held = el; if (hidden()) put({ animate: false }); view.grab(el, e.clientX, e.clientY); } return name(view.carry(e.clientX, e.clientY)); },
    drop(sq) { if (!held) return; held = null; view.drop(sq ? fr(sq) : null); if (hidden()) put({ animate: false }); },
    /** Where a square's middle is on the screen: { left, top, width, height } as a flat square would have it. */
    rect(sq) { const b = board.getBoundingClientRect(), p = view.project(...fr(sq), 0.25), w = b.width / 8 * p.k; return { left: b.left + p.x * b.width - w / 2, top: b.top + p.y * b.height - w / 2, width: w, height: w }; },
    /** The move's label stands at the shoulder of its piece, and stays there while the board turns. */
    hang(el, sq) { el._sq = sq; const [f, r] = fr(sq), p = view.project(f, r, (view.high(f, r) || 0.1) + 0.06, 0.34); el.style.left = p.x * 100 + "%"; el.style.top = p.y * 100 + "%"; el.style.scale = p.k.toFixed(3); },
    /** The box that asks what a pawn becomes: at its square, inside the board. */
    ask(box, sq, down) { const p = view.project(...fr(sq), 0), n = 50, t = down ? p.y * 100 - 4 : p.y * 100 + 4 - n; Object.assign(box.style, { left: Math.max(0, Math.min(87.5, p.x * 100 - 6.25)) + "%", bottom: "auto", top: Math.max(0, Math.min(100 - n, t)) + "%" }); },
    select(sq) { const q = sq && S.animPicked !== false ? fr(sq) : null; view.select(q && { f: q[0], r: q[1] }); },
    glow(sq, color, ms) { view.glow(...fr(sq), color, ms); },
    turn(flipped) { view.turn(flipped, still() || S.animFlip === false); },
    enter() { view.enter(); }, fall(sq) { view.fall(...fr(sq)); }, stand() { view.stand(); },
    get view() { return view; },
  };
  function put(o = {}, v = view) {
    const now = dream || list, all = hidden() ? now.filter(p => p.el === held) : now;
    v.set(all.map(p => { const [f, r] = fr(p.sq); return { key: p.el, c: S.blind === "mono" ? "w" : p.c, t: p.t.toUpperCase(), f, r }; }), o);
  }
  T.solid = () => (view ? api : null);

  // ------------------------------------------------------------ open and close
  async function apply() {
    const on = !!S.solid && !broken, [light, dark] = T.boardColours(), o = { room: root.dataset.room || "midnight", light, dark, finish: S.solidMen || "auto" };
    const w = on ? "on " + (S.solidLook || "auto") : "", l = JSON.stringify(o); keys();
    if (w === want) { if (view && l !== look) { look = l; view.dress(o); } return; }
    want = w; if (view) shut(); if (!on) return;
    let v; try {
      const M = await import(`/static/board3d.js?v=${STAMP}`); if (want !== w) return;
      v = await M.open({ ...o, board, three: () => import("three"), men: `/static/men3d.bin?v=${STAMP}`, quality: S.solidLook || "auto", view: VIEWS[S.solidView] ? S.solidView : "seat", flipped: T.state().orient === "b", still,
        pad: () => parseFloat(getComputedStyle(board).marginLeft) || 0, hide: [$("#pieces")],
        onview: hangAll, onturn: keys, cancel: () => T.cancelDrag(), lost: () => fail("The graphics card stopped the 3D board. Here is the flat one.") });
    } catch (e) { if (want === w) fail("The 3D board can't be shown in this browser."); return; }
    if (want !== w) { v.close(); return; }
    list = T.pieces(); put({ animate: false }, v); await v.ready(); if (want !== w) { v.close(); return; }
    T.cancelDrag(); look = l; view = v; v.turn(T.state().orient === "b", true); board.classList.add("solid"); list = T.pieces(); put({ animate: false }); T.emit("solid", true); T.render(false); keys(); apply();
    if (S.solidTip !== false) { S.solidTip = false; T.save(); T.toast(matchMedia("(pointer: coarse)").matches ? "Drag an empty square to turn the board, two fingers to zoom" : "Drag an empty square to turn the board, scroll to zoom", 5200); }
  }
  function shut() { const v = view; view = held = dream = null; T.cancelDrag(); v.close(); board.classList.remove("solid"); const b = $("#badges"); b._h = null; T.emit("solid", false); T.render(false); keys(); }
  function fail(text) { broken = true; T.toast(text, 4200); apply(); }
  const hangAll = () => { const b = $("#badges").firstElementChild; if (!view) return; if (b && b._sq) api.hang(b, b._sq); for (const n of board.querySelectorAll(".fs-num")) if (n._sq) api.hang(n, n._sq); };

  // ------------------------------------------------------------ the button, the keys, the settings
  const btn = $("#tSolid"), cam = $("#tView");
  function keys() {
    const on = !!S.solid && !broken;
    if (btn) { btn.setAttribute("aria-pressed", String(on)); btn.classList.toggle("on", on); btn.title = `${on ? "Flat board" : "Board in 3D"} (${T.keyName(T.keyFor("solid"))})`; btn.querySelector("b").textContent = on ? "2D" : "3D"; btn.querySelector("span").textContent = on ? "Flat" : "3D"; }
    if (cam) { cam.hidden = !on; cam.title = `View: ${view && !view.seat ? "turned by hand" : VIEWS[S.solidView] || VIEWS.seat} (${T.keyName(T.keyFor("solidView"))})`; }
  }
  function flip() { if (broken) { broken = false; S.solid = true; } else S.solid = !S.solid; T.save(); T.emit("settings", "solid"); }
  function next() {
    if (!view) return; const k = Object.keys(VIEWS), n = view.seat ? k[(k.indexOf(view.seat) + 1) % k.length] : S.solidView;
    S.solidView = VIEWS[n] ? n : "seat"; T.save(); view.look(S.solidView); keys(); T.toast(VIEWS[S.solidView], 1300);
  }
  T.solidFlip = flip; T.solidNext = next;
  if (btn) btn.onclick = flip; if (cam) cam.onclick = next;
  T.on("settings", k => { if (k === "solid" && S.solid) broken = false; if (k === "solidView" && view) view.look(S.solidView); apply(); if (k === "blind" && view) put({ animate: false }); });
  // the room and the board's colours can change by other ways than Settings (the room picker, a preset, night and day)
  new MutationObserver(() => { if (view) apply(); }).observe(root, { attributes: true, attributeFilter: ["data-room", "data-theme", "data-skin", "style"] });
  apply();
})();
