/* The way from Tabula to the Play page (/play): the well-known variants, two players on one screen, and friends on any network.
   A tile in the Menu (and so on Home), a line in the Variant lab, and the way back for Spell Chess: /#spell opens the card duel.
   Settings, Features: Play page. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T || !T.hub) return;
  // a window of Tabula's own: no tabs, and in the same browser as this one
  T.popup = (url, name) => {
    const w = Math.min(1440, screen.availWidth - 40), h = Math.min(900, screen.availHeight - 60);
    return window.open(url, name, `popup,width=${w},height=${h},left=${Math.round((screen.availWidth - w) / 2)},top=${Math.round((screen.availHeight - h) / 2)}`);
  };
  // right here, and "Back to Tabula" returns (a game you were in is offered again). Bots in the middle of a tournament play
  // on in this page, so then, or when you prefer it (Settings, Features), the Play page gets a window of its own.
  const go = q => {
    const url = "/play" + (q || ""), t = T.tournament && T.tournament.state();
    if ((T.S.playWhere === "window" || (t && t.running)) && T.popup(url, "tabula-play")) return;
    T.leaving = true; location.href = url;
  };
  T.hub.add({ order: 2, title: "Play variants", desc: "Spell games, Duck, Fog of War, Crazyhouse and many more, against bots or a friend anywhere", page: true, open: () => go(), hidden: () => T.S.playOn === false,
    icon: '<svg viewBox="0 0 24 24"><path d="M4 14c0 3.5 3 5.5 8 5.5s8-2 8-5.5c0-1.5-1-2.5-2.5-2.5-1.8 0-2.3 1.5-4.5 1.5"/><path d="M4 14c0-1 .5-2.5 2-2.5 1.2 0 1.5.7 2.5 1.1C7 9.5 7 4.5 11 4.5s4.5 4.5 2.5 8"/><path d="M14.2 7.2 17.5 8l-3 1.5"/></svg>' });
  if (!T.site) T.hub.add({ order: 2.1, title: "Spellbook", desc: "Bring six spells of your own choice, against bots or a friend anywhere", page: true, open: () => go("?bot&v=deck"), hidden: () => T.S.playOn === false,
    icon: '<svg viewBox="0 0 24 24"><path d="M12 6.5C10.2 5 7.6 4.5 4 4.5v13c3.6 0 6.2.5 8 2 1.8-1.5 4.4-2 8-2v-13c-3.6 0-6.2.5-8 2z"/><path d="M12 6.5v13"/><path d="m16 8.3.7 1.5 1.5.7-1.5.7-.7 1.5-.7-1.5-1.5-.7 1.5-.7z"/></svg>' });
  addEventListener("pageshow", () => { T.leaving = false; });
  T.playPage = go;
  const spell = () => {
    if (location.hash !== "#spell") return; history.replaceState(null, "", location.pathname + location.search);
    setTimeout(() => { if (T.home) T.home.hide(); const t = T.hub.list().find(x => x.title === "Spell Chess"); if (t) t.open(); }, 350);
  };
  addEventListener("hashchange", spell); addEventListener("load", spell);
})();
