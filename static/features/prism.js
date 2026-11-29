/* Prism details that are not pictures: the corner marks around the board, and the one moment of motion when a new
   game starts (a band of light sweeps down the board, as if it were switching on). Only with the Prism look. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const { $, S } = T;
  const board = $("#board"), row = board && board.closest(".boardrow");
  if (!board || !row) return;
  const root = document.documentElement;
  const prism = () => root.dataset.skin === "prism" && root.dataset.theme === "dark";

  // corner marks: four thin brackets just outside the board, kept in place as the board moves or resizes
  const hud = document.createElement("div"); hud.className = "prism-hud"; hud.setAttribute("aria-hidden", "true");
  row.style.position = row.style.position || "relative";
  row.appendChild(hud);
  function place() {
    const b = board.getBoundingClientRect(), r = row.getBoundingClientRect();
    Object.assign(hud.style, { left: b.left - r.left + "px", top: b.top - r.top + "px", width: b.width + "px", height: b.height + "px" });
  }
  new ResizeObserver(place).observe(board); addEventListener("resize", place); place();

  // the switch-on sweep
  const sweep = document.createElement("div"); sweep.className = "prism-sweep"; sweep.setAttribute("aria-hidden", "true");
  board.appendChild(sweep);
  function boot() {
    if (!prism() || S.fx === "off" || (S.px && S.px.sweep === false) || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    sweep.classList.remove("go"); void sweep.offsetWidth; sweep.classList.add("go");
  }
  T.on("game", () => setTimeout(boot, 30));
  T.prism = { sweep: boot };
  T.on("settings", k => { if (!k || k === "layout" || k === "size" || k === "coordStyle" || k === "frame") requestAnimationFrame(place); });
})();
