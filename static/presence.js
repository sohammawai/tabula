/* "This page is open": a quiet socket that lives as long as the page. The desktop app counts them, so it stops the engines
   when the last Tabula page is closed (desktop/server.py). */
(() => {
  "use strict";
  let tries = 0;
  const here = () => {
    let s; try { s = new WebSocket(`${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/ws/here`); } catch (e) { return; }
    s.onopen = () => { tries = 0; };
    s.onclose = () => { setTimeout(here, Math.min(8000, 700 * ++tries)); };
  };
  here();
})();
