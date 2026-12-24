/* The Tabula board on the web site, after all its features have loaded. What only the PC version can do leaves the menus and
   the settings; what the site has beside the board (a friend by a link, the lobby) comes into them; and the 3D scenes are
   fetched when they are wanted. How this version plays is in site.js, how it is put together in engine/site.py. */
(() => {
  "use strict";
  const T = window.Tabula, SITE = window.TabulaSite, D = document.currentScript.dataset;
  if (!T || !SITE) return;
  if (!window.missing || !missing.on) try { sessionStorage.removeItem("tabula.again"); } catch (e) { /* no storage */ }      // everything has arrived (engine/site.py, AGAIN)
  const { $, S } = T, sh = T.shell, set = T.settings;
  const ico = p => `<svg viewBox="0 0 24 24">${p}</svg>`;

  // ---------------------------------------------------------------- playing with people: the Play page, straight to the right place
  const page = (order, title, desc, q, icon) => T.hub.add({ order, title, desc, icon: ico(icon), page: true, open: () => T.playPage(q), hidden: () => S.playOn === false });
  page(1.2, "Play a friend", "Send a link and play, on any two devices", "?friend", '<path d="M10 14a4 4 0 0 0 5.7 0l3.1-3.1a4 4 0 0 0-5.7-5.7L11.6 6.7"/><path d="M14 10a4 4 0 0 0-5.7 0l-3.1 3.1a4 4 0 0 0 5.7 5.7l1.5-1.5"/>');
  page(1.4, "Public lobby", "Play whoever is online now", "?lobby", '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.6 2.4 3.8 5.2 3.8 8.5s-1.2 6.1-3.8 8.5c-2.6-2.4-3.8-5.2-3.8-8.5S9.4 5.9 12 3.5z"/>');
  page(2.1, "Spellbook", "Bring six spells of your own choice", "?friend&v=deck", '<path d="M12 6.5C10.2 5 7.6 4.5 4 4.5v13c3.6 0 6.2.5 8 2 1.8-1.5 4.4-2 8-2v-13c-3.6 0-6.2.5-8 2z"/><path d="M12 6.5v13"/><path d="m16 8.3.7 1.5 1.5.7-1.5.7-.7 1.5-.7-1.5-1.5-.7 1.5-.7z"/>');
  page(2.2, "Spell Chess", "Chess with a hand of spells, against a friend", "?friend&v=spell", '<path d="M13 3 5 13.5h6L10 21l9-11.5h-6.5z"/>');
  sh.GROUPS.play.tiles = ["Play a friend", "Public lobby", "Bot ladder", "Your bots"];
  sh.GROUPS.modes.tiles = ["Play variants", "Spellbook", "Spell Chess"];
  sh.GROUPS.watch.tiles = [];
  sh.RENAME["Play variants"] = "Chess variants";

  Object.assign(T.home.art, {
    friend: '<svg viewBox="0 0 220 120"><path class="ln" stroke-dasharray="2 8" d="M62 34C84 6 136 6 158 34"/><g transform="translate(62 74)"><circle class="s2" cy="-20" r="13"/><path class="s2" d="M-9-9H9c0 11 5 19 12 26h-42c7-7 12-15 12-26z"/><rect class="s2" x="-25" y="15" width="50" height="13" rx="5"/></g><g transform="translate(158 74)"><circle class="s3" cy="-20" r="13"/><path class="s3" d="M-9-9H9c0 11 5 19 12 26h-42c7-7 12-15 12-26z"/><rect class="s3" x="-25" y="15" width="50" height="13" rx="5"/></g></svg>',
    lobby: '<svg viewBox="0 0 220 120"><circle class="s1" cx="110" cy="60" r="46"/><path class="ln" d="M64 60h92M110 14c15 13 22 28 22 46s-7 33-22 46c-15-13-22-28-22-46s7-33 22-46zM71 36h78M71 84h78"/><g transform="translate(66 78) scale(.62)"><circle class="s2" cy="-20" r="13"/><path class="s2" d="M-9-9H9c0 11 5 19 12 26h-42c7-7 12-15 12-26z"/><rect class="s2" x="-25" y="15" width="50" height="13" rx="5"/></g><g transform="translate(152 46) scale(.62)"><circle class="s3" cy="-20" r="13"/><path class="s3" d="M-9-9H9c0 11 5 19 12 26h-42c7-7 12-15 12-26z"/><rect class="s3" x="-25" y="15" width="50" height="13" rx="5"/></g></svg>',
  });
  Object.assign(T.home.short, { "Play a friend": "Send a link and play", "Public lobby": "Play whoever is online" });
  T.home.tiles.splice(0, T.home.tiles.length, ["Play a friend", "Play a friend", "var(--mint)", "friend"], ["Public lobby", "Public lobby", "var(--violet)", "lobby"],
    ["Spell Chess", "Spell Chess", "var(--rose)", "cards"], ["Play variants", "Chess variants", "var(--cyan)", "variants"], ["Brilliant moves", "Puzzles", "var(--sky)", "puzzles"]);

  // ---------------------------------------------------------------- the settings that mean something here
  const section = id => set.SECTIONS.find(x => x.id === id), SUB = set.SUBJECTS;
  for (const id of ["commentary", "voices", "variantboard", "spellcards", "conquest"]) { const i = set.SECTIONS.indexOf(section(id)); if (i >= 0) set.SECTIONS.splice(i, 1); }
  const without = (id, no) => { const sc = section(id); sc.items = sc.items.filter(it => !no.test(it.k || it.id)); };
  without("analysis", /^(maiaMode|maiaGrade|deep.*)$/); without("bots", /^shadowAdj$/); without("features", /^(tour.*|why.*)$/);
  SUB.bots.botResign = "Manners"; SUB.features.coachMax = "Coach";
  const add = (id, after, it) => { const sc = section(id), i = sc.items.findIndex(x => (x.k || x.id) === after); sc.items.splice(i + 1, 0, it); it.sec = id; set.ITEM[it.k || it.id] = it; };
  add("analysis", "mpv", { type: "tog", k: "siteTables", label: "Endgame tables", kw: "tablebase syzygy lichess endgame solved pieces",
    help: "With 7 pieces or fewer on the analysis board the result is known for certain: Lichess's tables have it. Only the position is sent to them." });
  const HELP = {                       // where the PC version's words speak of things that are not here
    botResign: "After three moves in a row that its own search calls lost (down about ten pawns, or six when clearly lost, or getting mated), in games of at least 12 moves.",
    keepGame: "Your game against a bot (or the analysis board) is kept after every move. If the page is refreshed or the browser closes, Tabula offers to continue it, clocks included.",
    watchGap: "Added after each move in a Watch game, so you can follow it.",
    restWatch: "A bot-against-bot game waits for you while the tab is hidden.",
    liveLines: "On the analysis board (and in Watch with Analyse live): the evaluation and the best lines. Off: they are on the Engine tab.",
    playOn: "Games with a friend, the public lobby, Spell Chess and the other variants. Off: their tiles leave the Menu and Home.",
    playWhere: "In this window, Back to Tabula brings you back.",
  };
  for (const k of Object.keys(HELP)) set.ITEM[k].help = HELP[k];
  Object.assign(set.ITEM.reviewNodes, { opts: [[120, "Fast"], [250, "Normal"], [600, "Deep"], [1200, "Very deep"]], help: "How hard each position is searched in a game review. Your own device does it, so deeper takes longer." });
  for (const m of set.MODES) { m.desc = m.desc.replace("no bot chat or commentary", "no bot chat"); for (const k of Object.keys(m.s)) if (/^(vb|booth|smooth$)/.test(k)) delete m.s[k]; }
  set.SECTIONS.push({ id: "about", title: "About", icon: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11.5v4.5M12 8v.01"/>', items: [{ type: "box", id: "about", label: "Tabula on the web", wide: true, render: () => `<div class="site-about">${SITE.about}</div>`, kw: "licence license stockfish gpl source code credits" }] });
  set.ITEM.about = section("about").items[0];
  set.NAV[set.NAV.length - 1][1].push("about");
  document.addEventListener("click", e => { if (e.target.closest && e.target.closest("[data-site=about]")) set.open("about"); });

  // the buttons under the moves: nobody to ask about the position here
  for (const l of [...Object.values(sh.BAR), ...Object.values(sh.CAN)]) { const i = l.indexOf("tAsk"); if (i >= 0) l.splice(i, 1); }
  delete sh.NAMES.tAsk;

  // the Engine tab: one engine, at one speed (site.css hides the choices; their labels have no name to hide them by)
  { const s = $("#smoothSel"); s.previousElementSibling.hidden = s.nextElementSibling.hidden = true; $("#engineSel").previousElementSibling.textContent = "Engine"; }
  { const p = $("#ovCtl .treenote"); p.firstChild.textContent = "A second Stockfish follows the game while the bots play. "; }

  // ---------------------------------------------------------------- 3D: the burst of a brilliant move and the kings after a game when the
  // page has come to rest, the crystal pieces when they are chosen
  const later = (D.later || "").split(" ").filter(Boolean), had = new Set();
  const bring = name => { const src = later.find(x => x.includes(name)); if (!src || had.has(src)) return; had.add(src); const s = document.createElement("script"); s.type = "module"; s.src = src; s.onerror = () => { had.delete(src); s.remove(); }; document.head.append(s); };
  const want = () => { if (S.three) bring("stage3d"); if (S.pieces === "prism") bring("crystal"); };
  const rest = window.requestIdleCallback || (f => setTimeout(f, 300));
  if (S.pieces === "prism") bring("crystal");
  addEventListener("load", () => setTimeout(() => rest(() => { want(); T.on("settings", want); }), 2500));
  T.on("settings", () => { if (S.pieces === "prism") bring("crystal"); });
})();
