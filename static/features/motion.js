/* Animation (Settings, Animation). app.js does the moves themselves (knights hop, long moves take a little longer,
   the castling rook follows the king, the board turns when flipped, the newest move slides into the move list); this
   file adds the rest:
     - a king in check throbs; last-move squares fade in; legal-move dots pop in (switched by classes on the page);
     - a piece you can move lifts a little under the pointer;
     - a piece you have picked up (clicked) floats gently until you put it down.
   Each has its own switch. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const S = T.S, $ = T.$;

  function apply() {
    const b = document.body.classList;
    b.toggle("an-check", S.animCheck !== false);
    b.toggle("an-last", S.animLast !== false);
    b.toggle("an-dots", S.animDots !== false);
    b.toggle("an-hover", S.animHover !== false);
    b.toggle("an-picked", S.animPicked !== false);
  }
  apply();
  T.on("settings", apply);

  // ------------------------------------------------------------ a piece you can move lifts under the pointer
  const board = $("#board"), FILES = "abcdefgh";
  let hov = null;
  function sqAt(e) {
    const r = board.getBoundingClientRect(); if (!r.width) return null;
    const c = Math.floor(((e.clientX - r.left) / r.width) * 8), row = Math.floor(((e.clientY - r.top) / r.height) * 8);
    if (c < 0 || c > 7 || row < 0 || row > 7) return null;
    return T.state().orient === "w" ? FILES[c] + (8 - row) : FILES[7 - c] + (row + 1);
  }
  function movable(sq) {
    const st = T.state(), pos = st.viewPly == null ? st.game : null; if (!pos) return false;
    const p = pos.get(sq); if (!p || st.over) return false;
    if (st.mode === "play") return p.color === st.meta.human;
    if (st.mode === "analysis") return p.color === pos.turn();
    return false;
  }
  function setHov(el) {
    if (hov === el) return;
    if (hov) hov.classList.remove("hov");
    hov = el; if (hov) hov.classList.add("hov");
  }
  board.addEventListener("pointermove", e => {
    if (S.animHover === false || e.pointerType === "touch" || e.buttons) { setHov(null); return; }
    const sq = sqAt(e), el = sq && movable(sq) ? T.pieceElAt(sq) : null;
    setHov(el && !el.classList.contains("drag") ? el : null);
  });
  board.addEventListener("pointerleave", () => setHov(null));
  board.addEventListener("pointerdown", () => setHov(null));

  // ------------------------------------------------------------ a picked-up piece floats
  let picked = null;
  function syncPicked() {
    const sq = T.selected && T.selected(), el = sq && S.animPicked !== false ? T.pieceElAt(sq) : null;
    if (picked === el) return;
    if (picked) picked.classList.remove("picked");
    picked = el; if (picked) picked.classList.add("picked");
  }
  T.on("render", syncPicked); T.on("move", syncPicked);
  // (choosing a piece does not redraw the whole board, so look again after each press and key)
  board.addEventListener("pointerup", () => setTimeout(syncPicked, 0));
  document.addEventListener("keydown", () => setTimeout(syncPicked, 0));
})();
