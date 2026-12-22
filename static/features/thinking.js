/* The bot's thinking, shown (Settings, Thinking). app.js marks a player bar "thinking" while that side's bot is
   searching; around that:
     - the ring round the avatar: Orbit (two arcs turning opposite ways and a soft breathing glow), Classic, or none;
     - a thought bubble with bouncing dots;
     - the avatar ponders: a slow tilt now and then;
     - a line under the player: it fills over the time the bot means to take when that is known (a set time per move),
       and sweeps when it is not (a clock, or a number of positions);
     - the bot's edge of the board glows softly;
     - a short flash when it has found its move;
     - (in app.js) the count of positions climbs smoothly.
   Each has its own switch. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const S = T.S, $ = T.$;

  function applyClasses() {
    const b = document.body.classList;
    // (page-wide switches: "th-" so they can never clash with the parts' own names)
    b.toggle("th-orbit", (S.thinkRing || "orbit") === "orbit");
    b.toggle("th-noring", S.thinkRing === "off");
    const calm = !!(T.deepPart && T.deepPart("deepFx"));      // (Deep analysis: the decorations rest)
    b.toggle("th-bob", S.thinkBob !== false && !calm);
    b.toggle("th-bubble", S.thinkBubble !== false && !calm);
  }
  applyClasses();
  T.on("settings", applyClasses);

  const aura = document.createElement("div");
  aura.className = "think-aura"; aura.hidden = true; aura.setAttribute("aria-hidden", "true");
  $("#board").appendChild(aura);

  const bars = {};
  for (const id of ["playerTop", "playerBottom"]) {
    const el = document.getElementById(id); if (!el) continue;
    const bub = document.createElement("span");
    bub.className = "think-bubble"; bub.setAttribute("aria-hidden", "true"); bub.innerHTML = "<i></i><i></i><i></i>";
    el.appendChild(bub);
    const bar = document.createElement("span");
    bar.className = "think-bar"; bar.setAttribute("aria-hidden", "true"); bar.innerHTML = "<b></b>";
    el.appendChild(bar);
    bars[id] = bar;
    // the bar knows the bot started thinking (or stopped) when its player bar says so
    let was = el.classList.contains("thinking");
    new MutationObserver(() => {
      const now = el.classList.contains("thinking");
      if (now === was) return;
      was = now;
      if (now) start(el, id); else stop(el, id);
    }).observe(el, { attributes: true, attributeFilter: ["class"] });
  }

  function start(el, id) {
    const info = T.thinkInfo && T.thinkInfo(), bar = bars[id];
    if (bar) {
      bar.classList.remove("timed", "sweep", "done");
      if (S.thinkBar !== false) {
        void bar.offsetWidth;
        if (info && info.expect > 250) {
          const left = Math.max(200, info.expect - (performance.now() - info.t0));
          bar.style.setProperty("--dur", left + "ms"); bar.classList.add("timed");
        } else bar.classList.add("sweep");
      }
    }
    if (S.thinkAura !== false) {
      aura.classList.toggle("top", id === "playerTop"); aura.classList.toggle("bottom", id === "playerBottom");
      aura.hidden = false; aura.classList.remove("out");
    }
  }
  function stop(el, id) {
    const bar = bars[id];
    if (bar) { bar.classList.remove("timed", "sweep"); if (S.thinkBar !== false) { bar.classList.add("done"); setTimeout(() => bar.classList.remove("done"), 500); } }
    if (!aura.hidden) { aura.classList.add("out"); setTimeout(() => { if (aura.classList.contains("out")) aura.hidden = true; }, 420); }
    // it has found its move (not when the game simply ended or was left)
    const st = T.state();
    if (S.thinkAha !== false && !st.over && (st.mode === "play" || st.mode === "watch")) {
      el.classList.remove("aha"); void el.offsetWidth; el.classList.add("aha");
      setTimeout(() => el.classList.remove("aha"), 700);
    }
  }
  T.on("game", () => { aura.hidden = true; Object.values(bars).forEach(b => b.classList.remove("timed", "sweep", "done")); });
})();
