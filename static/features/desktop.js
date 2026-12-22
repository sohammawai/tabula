/* Settings, Desktop app: Tabula in a window of its own, started from an icon (desktop/app.py). The options live on the
   server (data/app/options.json), because the launcher reads them before there is a page. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T || !T.settings || !T.settings.SECTIONS) return;
  const { esc } = T;
  let st = null, busy = false, stopped = false;
  const post = async (path, body) => {
    const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Tabula": "1" }, body: JSON.stringify(body || {}) });
    const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || "The server did not answer"); return d;
  };
  const load = async () => { try { const r = await fetch("/api/app"); if (r.ok) st = await r.json(); } catch (e) { /* the page's own note says so */ } paint(); };
  const tog = k => () => `<label class="tog st-tog"><input type="checkbox" data-app="${k}" ${st && st.options[k] ? "checked" : ""} ${st ? "" : "disabled"}><i></i></label>`;
  const btn = (k, text, cls = "") => `<button class="btn ${cls}" data-appdo="${k}" ${busy ? "disabled" : ""}>${text}</button>`;
  const icon = () => {
    if (!st) return `<p class="st-note">Asking Tabula…</p>`;
    if (!st.windows) return `<p class="st-note">The desktop app is for Windows. On this computer Tabula runs in the browser.</p>`;
    const on = st.shortcuts.length > 0;
    return btn("icon", on ? "Make the icons again" : "Add Tabula to the desktop", on ? "" : "primary") + (on ? btn("noicon", "Remove the icons") : "") +
      `<p class="st-note">${on ? "Start Tabula from its icon on the desktop or in the Start menu. serve.bat still works too." : "Adds an icon to the desktop and the Start menu. It starts the engines without a black window and opens Tabula by itself."}</p>`;
  };
  const quit = () => `${btn("quit", "Stop Tabula")}<p class="st-note">Ends the engines and everything else Tabula runs. Your games and settings are saved.</p>`;
  const pick = () => !st ? "" : `<div class="chips">${[["auto", `Windows' default${st.auto ? ` (${esc(st.auto)})` : ""}`], ...st.browsers].map(([k, n]) => `<button data-appbrowser="${k}" class="${st.options.browser === k ? "on" : ""}" aria-pressed="${st.options.browser === k}">${k === "auto" ? n : esc(n)}</button>`).join("")}</div>` +
    `<p class="st-note">Used from the next start of Tabula. Each browser keeps its own games and settings, so choose the one you have played in.</p>`;
  const SHOWN = () => !!(st && st.windows);
  T.settings.SECTIONS.push({
    id: "desktop", title: "Desktop app", icon: '<rect x="3" y="4.5" width="18" height="12.5" rx="2"/><path d="M9 20.5h6M12 17v3.5M3 8.5h18"/>',
    help: "Tabula in a window of its own, started from an icon.",
    items: [
      { type: "box", id: "appIcon", label: "Icon", wide: true, render: icon, kw: "desktop app application shortcut start menu install icon exe program" },
      { type: "box", id: "appBrowser", label: "Open Tabula with", wide: true, render: pick, show: SHOWN, kw: "browser helium chrome edge brave vivaldi window" },
      { type: "box", id: "appKeep", label: "Stay ready after the window is closed", render: tog("keep"), show: SHOWN, kw: "background close quit exit fast start", help: "On: the engines wait in the background, so the next start is instant. They keep using memory. Off: closing the window stops everything." },
      { type: "box", id: "appFull", label: "Open at full size", render: tog("full"), show: SHOWN, kw: "maximised window size", help: "Off: the window opens where you last left it." },
      { type: "box", id: "appSplash", label: "Show a small window while starting", render: tog("splash"), show: SHOWN, kw: "splash loading" },
      { type: "box", id: "appQuit", label: "Stop Tabula", wide: true, render: quit, show: () => SHOWN() && st.app, kw: "quit exit shut down close" },
    ],
  });
  const paint = () => { if (document.querySelector('[data-item="appIcon"]')) T.settings.repaint ? T.settings.repaint() : T.settings.paint && T.settings.paint(); };
  document.addEventListener("change", async e => {
    const k = e.target.dataset && e.target.dataset.app; if (!k) return;
    try { st = await post("/api/app", { [k]: e.target.checked }); } catch (x) { T.toast(x.message, 2600); }
    paint();
  });
  document.addEventListener("click", async e => {
    const w = e.target.closest && e.target.closest("[data-appbrowser]");
    if (w) { try { st = await post("/api/app", { browser: w.dataset.appbrowser }); T.toast("Close Tabula and start it again to use it", 2600); } catch (x) { T.toast(x.message, 2600); } paint(); return; }
    const b = e.target.closest && e.target.closest("[data-appdo]"); if (!b || busy) return; const k = b.dataset.appdo;
    if (k === "quit") {
      T.confirm("Stop Tabula?", "The engines stop and this window goes quiet. Your game is saved. Start Tabula again from its icon.", "Stop Tabula", async () => {
        try { await post("/api/app/quit"); stopped = true; window.close(); setTimeout(() => T.toast("Tabula has stopped. You can close this window.", 60000), 400); } catch (x) { T.toast(x.message, 3200); }
      });
      return;
    }
    busy = true; paint();
    try { st = await post("/api/app/shortcuts", { on: k === "icon" }); T.toast(k === "icon" ? "Tabula is on your desktop and in the Start menu" : "The icons are gone", 2400); } catch (x) { T.toast(x.message, 3600); }
    busy = false; paint();
  });
  load();
  T.desktop = { refresh: load, get state() { return st; }, get stopped() { return stopped; } };
})();
