/* The menu: one place for everything beyond a plain game. Each feature adds its own tile. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const { $, esc } = T;
  const tiles = [];
  const sheet = T.makeSheet("hubSheet", "Menu", "wide hub");

  // the same groups as the rail's lists (features/shell.js), all on one page, with a filter
  let rows = [], q = "";
  const LAST = ["Settings", "Customise", "Sound studio", "Music studio", "Command bar"];
  function groups() {
    const sh = T.shell, sub = t => { try { return t.sub ? t.sub() : ""; } catch (e) { return ""; } }, shown = t => { try { return !(t.hidden && t.hidden()); } catch (e) { return true; } };
    const out = Object.entries(sh.GROUPS).map(([id, g]) => [g.name, g.hue, sh.entries(id)]);
    out.push(["Sound and look", "var(--accent)", LAST.map(n => tiles.find(t => t.title === n)).filter(t => t && shown(t)).map(t => ({ title: t.title, sub: sub(t) || t.desc, icon: t.icon, run: () => t.open() }))]);
    return out;
  }
  function list() {
    rows = []; const seen = new Set(), has = x => !q || q.split(/\s+/).every(w => `${x.title} ${x.sub}`.toLowerCase().includes(w));
    $(".hubgroups", sheet.body).innerHTML = groups().map(([name, hue, es]) => {
      const mine = es.filter(x => has(x) && !(q && seen.has(x.title))); mine.forEach(x => seen.add(x.title)); if (!mine.length) return "";
      return `<section style="--hue:${hue}"><h3>${esc(name)}</h3>${mine.map(x => { rows.push(x); return T.shell.line({ ...x, big: false }, rows.length - 1); }).join("")}</section>`;
    }).join("") || `<p class="hub-none">Nothing in the menu matches “${esc(q)}”. The command bar (Ctrl+K) also searches bots and settings.</p>`;
  }
  function paint() {
    q = ""; sheet.body.innerHTML = '<input type="search" class="hub-find" placeholder="Find a feature" aria-label="Find a feature" autocomplete="off" spellcheck="false"><div class="hubgroups"></div>'; list();
    const f = $(".hub-find", sheet.body); f.oninput = () => { q = f.value.trim().toLowerCase(); list(); }; f.onkeydown = e => { if (e.key === "Enter" && rows[0]) { e.preventDefault(); sheet.close(); rows[0].run(); } };
    if (matchMedia("(hover: hover)").matches) setTimeout(() => f.focus(), 40);
  }
  sheet.body.onclick = e => { const b = e.target.closest("[data-i]"); if (b) { sheet.close(); rows[+b.dataset.i].run(); } };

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
