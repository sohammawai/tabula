/* The menu: one place for everything beyond a plain game. Each feature adds its own tile. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const { $, esc } = T;
  const tiles = [];
  const sheet = T.makeSheet("hubSheet", "Menu", "wide hub");

  function paint() {
    sheet.body.innerHTML = `<div class="hubgrid">${tiles.map((t, i) => {
      let sub = ""; try { sub = t.sub ? t.sub() : ""; } catch (e) { sub = ""; }
      return `<button class="hubtile" data-i="${i}"><span class="hubicon">${t.icon}</span><b>${esc(t.title)}</b><span class="hubsub">${esc(sub || t.desc || "")}</span></button>`;
    }).join("")}</div>`;
  }
  sheet.body.onclick = e => { const b = e.target.closest(".hubtile"); if (b) { sheet.close(); tiles[+b.dataset.i].open(); } };

  T.hub = {
    add(t) { tiles.push(t); tiles.sort((a, b) => (a.order || 50) - (b.order || 50)); },
    open() { paint(); sheet.open(); },
    list: () => tiles.slice(),
  };

  const btn = document.createElement("button");
  btn.className = "btn icon lbl"; btn.id = "hMenu"; btn.title = "Menu (M)";
  btn.innerHTML = '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/></svg><span>Menu</span>';
  btn.onclick = () => T.hub.open();
  const actions = $(".topactions");
  actions.insertBefore(btn, $("#hHistory"));

  document.addEventListener("keydown", e => {
    if (e.target.closest("input, textarea, select") || e.ctrlKey || e.metaKey || e.altKey) return;
    if (T.actionFor(e.key) === "menu" && [...document.querySelectorAll(".sheet-wrap")].every(w => w.hidden)) T.hub.open();
  });

  // the two older entries, so the menu is complete on a phone (where the top bar hides them)
  T.hub.add({ order: 90, title: "History", desc: "Your games and the bots' games", open: () => $("#hHistory").click(),
    icon: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
    sub: () => { const n = T.loadHist().length; return n ? `${n} saved game${n === 1 ? "" : "s"}` : ""; } });
  T.hub.add({ order: 95, title: "Import", desc: "Open a PGN or a FEN", open: () => $("#hImport").click(),
    icon: '<svg viewBox="0 0 24 24"><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19h14"/></svg>' });
})();
