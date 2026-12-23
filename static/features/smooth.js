/* Smoothness (Settings, Smoothness). Things that make Tabula feel better to use rather than add to it:
     - Effects that adjust to the computer: if the page starts to stutter, the costly effects ease off, and come back
       once it runs smoothly again;
     - Captured pieces fly to the captured-pieces row, and a piece settles with a small give when it lands;
     - The screen stays awake during a game, so a long think does not dim it;
     - Hovering a move in the move list shows the position after it;
     - Optionally, a warning before leaving the page in the middle of a game.
   (Never losing a game, resting while the tab is hidden, the notice queue and the dragging feel are in app.js; the
   command bar is features/palette.js.) Every one has its own switch. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const S = T.S, $ = T.$;
  const fx = () => (T.fxLevel ? T.fxLevel() : 2);

  // ------------------------------------------------------------ effects that adjust to the computer
  // The browser reports stalls of its own accord (long tasks: 50 ms or more of work at once), so nothing runs on every
  // frame to watch for them, and nothing is taken from the engine. Two seconds in a row with more than half a second of
  // stalls step the effects down a level; half a minute without stalls steps them back up.
  let cap = 2, slow = 0, smooth = 0, told = false, stalled = 0;
  function applyCap() {
    document.body.classList.toggle("perf-1", cap === 1);
    document.body.classList.toggle("perf-0", cap === 0);
  }
  T.perfCap = () => (S.autoSmooth === false ? 2 : cap);
  try {
    new PerformanceObserver(list => { if (!document.hidden) for (const e of list.getEntries()) stalled += e.duration; }).observe({ type: "longtask", buffered: false });
  } catch (e) { /* not in this browser: the effects stay as set */ }
  const born = performance.now();
  setInterval(() => {
    const st = stalled; stalled = 0;
    // (the first seconds after opening are always busy: shaders compile, pictures decode; they do not count)
    if (document.hidden || performance.now() - born < 9000) return;
    if (S.autoSmooth === false) { if (cap !== 2) { cap = 2; applyCap(); } return; }
    if (st > 500) { slow++; smooth = 0; } else if (st < 50) { smooth++; slow = 0; } else { slow = 0; smooth = 0; }
    if (slow >= 2 && cap > 0) {
      cap--; slow = 0; applyCap();
      if (!told && !T.site) { told = true; T.toast("Effects eased off to keep Tabula smooth (Settings, Smoothness)", 2600); }
    } else if (smooth >= 30 && cap < 2) { cap++; smooth = 0; applyCap(); }
  }, 1000);
  T.on("settings", k => { if (k === "autoSmooth" && S.autoSmooth === false) { cap = 2; applyCap(); } });

  // ------------------------------------------------------------ captured pieces fly; pieces settle as they land
  function capturedSquare(mv) { return mv.flags && mv.flags.includes("e") ? mv.to[0] + mv.from[1] : mv.to; }
  function squareRect(sq) {
    const b = $("#board").getBoundingClientRect(), [c, r] = T.colRow(sq), w = b.width / 8;
    return { left: b.left + c * w, top: b.top + r * w, width: w, height: w };
  }
  function fly(mv) {
    const st = T.state(), opp = mv.color === "w" ? "b" : "w", type = mv.captured;
    const bar = $(mv.color === st.orient ? "#playerBottom" : "#playerTop"), row = bar && bar.querySelector(".captured");
    if (!row || row.offsetParent === null) return;
    // the copy in the row that this capture added: the last of its kind
    const mine = [...row.querySelectorAll("svg")].filter(s => { const u = s.querySelector("use"); return u && (u.getAttribute("href") || "").endsWith("-" + opp + type.toUpperCase()); });
    const target = mine[mine.length - 1]; if (!target) return;
    const from = squareRect(capturedSquare(mv)), to = target.getBoundingClientRect();
    if (!to.width) return;
    target.style.opacity = "0";
    const el = document.createElement("div");
    el.className = "cap-fly"; el.innerHTML = T.pieceSvg(opp, type);
    Object.assign(el.style, { left: from.left + "px", top: from.top + "px", width: from.width + "px", height: from.height + "px" });
    document.body.appendChild(el);
    const dx = to.left + to.width / 2 - (from.left + from.width / 2), dy = to.top + to.height / 2 - (from.top + from.height / 2), sc = to.height / from.height;
    const lift = -Math.min(120, Math.abs(dy) * 0.35 + 40);
    const a = el.animate([
      { transform: "translate(0,0) scale(1) rotate(0deg)", opacity: 1 },
      { transform: `translate(${dx * 0.45}px, ${dy * 0.45 + lift}px) scale(${(1 + sc) / 2}) rotate(${dx > 0 ? 160 : -160}deg)`, opacity: 1, offset: 0.45 },
      { transform: `translate(${dx}px, ${dy}px) scale(${sc}) rotate(${dx > 0 ? 360 : -360}deg)`, opacity: 0.9 },
    ], { duration: 560, easing: "cubic-bezier(.4,.1,.3,1)", fill: "forwards" });
    const end = () => { el.remove(); target.style.opacity = ""; target.animate([{ transform: "scale(1.5)" }, { transform: "scale(1)" }], { duration: 220, easing: "ease-out" }); };
    a.onfinish = end; setTimeout(() => { if (el.isConnected) end(); }, 900);
  }
  function settle(sq) {
    const el = T.pieceElAt && T.pieceElAt(sq); if (!el) return;
    el.classList.remove("settle"); void el.offsetWidth; el.classList.add("settle");
    setTimeout(() => el.classList.remove("settle"), 320);
  }
  T.on("move", () => {
    const st = T.state(), mv = st.hist[st.hist.length - 1]; if (!mv || fx() < 1) return;
    const anim = Math.max(0, +S.anim || 0);
    if (mv.captured && S.captureFly !== false) setTimeout(() => fly(mv), Math.min(anim, 160));
    if (S.landSettle !== false) setTimeout(() => {
      settle(mv.to);
      if (mv.flags.includes("k") || mv.flags.includes("q")) settle((mv.flags.includes("k") ? "f" : "d") + mv.to[1]);   // the castling rook too
    }, anim + 10);
  });

  // ------------------------------------------------------------ the screen stays awake during a game
  let lock = null;
  async function wake() {
    const st = T.state(), want = S.wakeLock !== false && !document.hidden && (st.mode === "play" || st.mode === "watch") && !st.over && st.hist.length > 0;
    try {
      if (want && !lock && navigator.wakeLock) { lock = await navigator.wakeLock.request("screen"); lock.addEventListener("release", () => { lock = null; }); }
      else if (!want && lock) { const l = lock; lock = null; await l.release(); }
    } catch (e) { lock = null; }                           // (not allowed here, or the battery is low)
  }
  ["move", "game", "gameover", "settings"].forEach(ev => T.on(ev, () => setTimeout(wake, 0)));
  document.addEventListener("visibilitychange", wake);

  // ------------------------------------------------------------ hovering a move shows the position after it
  const tip = document.createElement("div");
  tip.className = "move-peek"; tip.hidden = true; tip.setAttribute("aria-hidden", "true");
  document.body.appendChild(tip);
  let peekAt = 0, peekTimer = 0;
  const moves = $("#moves");
  if (moves) {
    moves.addEventListener("pointerover", e => {
      const m = e.target.closest(".m[data-p]");
      if (!m || S.movePeek === false || e.pointerType === "touch") return;
      const p = +m.dataset.p; if (p === peekAt && !tip.hidden) return;
      clearTimeout(peekTimer);
      peekTimer = setTimeout(() => {
        const st = T.state(), mv = st.hist[p - 1]; if (!mv) return;
        peekAt = p;
        const c = T.clsOf(p - 1), K = c && (T.CLS || {})[c.cls];
        tip.innerHTML = T.miniBoard(T.fenAt(p), { orient: st.orient, last: [mv.from, mv.to] }) +
          `<div class="mp-cap"><b>${Math.ceil(p / 2)}${mv.color === "w" ? "." : "…"} ${T.esc(mv.san)}</b>${K ? `<span style="background:${K.color}">${T.esc(K.label)}</span>` : ""}</div>`;
        const r = m.getBoundingClientRect(), w = 196, left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2));
        const above = r.top > 260;
        tip.style.left = left + "px"; tip.style.top = (above ? r.top - 8 : r.bottom + 8) + "px"; tip.classList.toggle("above", above);
        tip.hidden = false;
      }, 220);
    });
    moves.addEventListener("pointerout", e => {
      if (e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest(".m[data-p]")) return;
      clearTimeout(peekTimer); tip.hidden = true; peekAt = 0;
    });
    moves.addEventListener("click", () => { tip.hidden = true; peekAt = 0; });
  }

  // ------------------------------------------------------------ a warning before leaving in the middle of a game
  window.addEventListener("beforeunload", e => {
    const st = T.state();
    if (T.leaving || !S.leaveGuard || st.mode !== "play" || st.over || st.hist.length < 2) return;
    e.preventDefault(); e.returnValue = "";
  });
})();
