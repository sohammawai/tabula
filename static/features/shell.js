/* The shell: the menu on the left, the panel with both players, the bar of actions, and the rooms (the whole look in one click).
   It arranges what the page already has, so every feature keeps working with the same buttons and ids:
   - the rail: Home, Play, Analyse, Train, Modes, Watch, Games; below them Engines, Sound, Search, Settings. Resting the
     mouse on one opens its list; a click does the usual thing (Play: a new game). On a phone it is the bar at the bottom.
   - the panel: opponent, moves, actions, you. Settings, Layout can put the names beside the board or above and below it.
   - the bar: the buttons you want for playing, analysing and watching (Settings, Layout); the rest are under More.
   - the rooms: static/shell.css draws them, Settings, Look (and the first visit) chooses one. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const { $, $$, esc, S } = T;
  const root = document.documentElement, body = document.body;
  const ico = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const I = {
    home: '<path d="M4 11.2 12 4.5l8 6.7V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z"/>',
    play: '<circle cx="12" cy="6.8" r="3"/><path d="M9 10.5h6M10.3 10.5c0 3.2-1.1 4.8-2.3 6.5h8c-1.2-1.7-2.3-3.3-2.3-6.5M7 20.2h10a1.6 1.6 0 0 0-1.6-3.2H8.6A1.6 1.6 0 0 0 7 20.2z"/>',
    analyse: '<path d="M4 5v14h16"/><path d="m7.5 14.5 3.5-4 3 2.2 5-6.2"/><circle cx="19" cy="6.5" r=".6"/>',
    train: '<path d="m3 9.5 9-4.3 9 4.3-9 4.3z"/><path d="M7 11.6v4.2c1.4 1.2 3.1 1.8 5 1.8s3.6-.6 5-1.8v-4.2M21 9.5v5.2"/>',
    modes: '<path d="M12 3.5 14.1 9.9 20.5 12l-6.4 2.1L12 20.5l-2.1-6.4L3.5 12l6.4-2.1z"/><path d="M18.7 3.5v3.2M17.1 5.1h3.2"/>',
    watch: '<path d="M2.8 12S6.3 5.8 12 5.8 21.2 12 21.2 12 17.7 18.2 12 18.2 2.8 12 2.8 12z"/><circle cx="12" cy="12" r="2.9"/>',
    games: '<path d="M5.5 4h11A1.5 1.5 0 0 1 18 5.5V20H7a2 2 0 0 1-2-2V4.5"/><path d="M5 18a2 2 0 0 1 2-2h11M9 8h5.5M9 11.5h5.5"/>',
    engines: '<rect x="7" y="7" width="10" height="10" rx="2"/><path d="M10 3.5V7M14 3.5V7M10 17v3.5M14 17v3.5M3.5 10H7M3.5 14H7M17 10h3.5M17 14h3.5"/>',
    sound: '<path d="M4 10v4h3.8L12 17.5v-11L7.8 10z"/><path class="wv" d="M15.5 9.2a4 4 0 0 1 0 5.6M18.2 6.7a7.5 7.5 0 0 1 0 10.6"/><path class="no" d="m16 9.7 4.6 4.6M20.6 9.7 16 14.3"/>',
    search: '<circle cx="10.8" cy="10.8" r="6.3"/><path d="m20 20-4.7-4.7"/>',
    settings: '<path d="M4 7.5h8.5M17.5 7.5H20M4 16.5h2.5M11.5 16.5H20"/><circle cx="15" cy="7.5" r="2.5"/><circle cx="9" cy="16.5" r="2.5"/>',
    menu: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.6"/>',
    half: '<path d="M5 6.4 7.2 4.8v6.6M17 4.6 7 19.4M13.7 14.7c.1-1.3 1-2.2 2.4-2.2s2.3.8 2.3 2c0 1.7-2.5 2.4-4.7 5h4.9"/>', flag: '<path d="M6 21V4M6 4.5h11l-2.3 4 2.3 4H6"/>', again: '<path d="M19.5 12a7.5 7.5 0 1 1-2.4-5.5"/><path d="M19.8 3.5v4h-4"/>',
    star: '<path d="m12 4 2.4 5 5.5.7-4 3.8 1 5.4-4.9-2.6-4.9 2.6 1-5.4-4-3.8 5.5-.7z"/>', tools: '<path d="M4 8h10M18 8h2M4 16h2M10 16h10"/><circle cx="16" cy="8" r="2"/><circle cx="8" cy="16" r="2"/>',
    dots: '<circle cx="5.5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18.5" cy="12" r="1.3"/>', pause: '<path d="M8.5 5.5v13M15.5 5.5v13"/>', go: '<path d="M8 5.5v13l10-6.5z"/>',
    copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5"/>', down: '<path d="M12 4v11M7.5 10.8 12 15.3l4.5-4.5M5 19.5h14"/>',
    type: '<rect x="3.5" y="6.5" width="17" height="11" rx="2"/><path d="M7 10h.01M10.3 10h.01M13.7 10h.01M17 10h.01M8 14h8"/>', focus: '<path d="M4 9V5a1 1 0 0 1 1-1h4M20 9V5a1 1 0 0 0-1-1h-4M4 15v4a1 1 0 0 0 1 1h4M20 15v4a1 1 0 0 1-1 1h-4"/>',
    full: '<path d="M14.5 4H20v5.5M20 4l-6.5 6.5M9.5 20H4v-5.5M4 20l6.5-6.5"/>', music: '<path d="M9 18V6l10-2v11.5"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="15.5" r="2.5"/>', talk: '<path d="M4 5h16v10.5H9.5L5 19.5v-4H4z"/><path d="M8 9h8M8 12h5"/>',
  };

  // ================================================================ the panel: who is where
  const app = $(".app"), stage = $(".stage"), side = $(".side"), bar = $(".toolbar"), row = $(".boardrow"), pTop = $("#playerTop"), pBot = $("#playerBottom");
  const mid = document.createElement("div"); mid.className = "sidecore"; while (side.firstChild) mid.appendChild(side.firstChild); side.appendChild(mid);
  const wide = matchMedia("(min-width: 961px), (min-width: 640px) and (max-height: 500px) and (orientation: landscape)");
  function place() {
    const big = wide.matches, names = big ? (["side", "stack"].includes(S.players) ? S.players : "panel") : "stack", tools = big && S.toolbar !== "board" ? "panel" : "board";
    root.dataset.names = names; root.dataset.tools = tools; body.classList.toggle("pside", false);
    if (names === "panel") { if (side.firstChild !== pTop) side.insertBefore(pTop, side.firstChild); if (!pBot.parentNode.classList.contains("side") || (side.lastChild !== pBot && side.lastChild.id !== "cardTray")) side.appendChild(pBot); }
    else { if (pTop.nextSibling !== row) stage.insertBefore(pTop, row); if (row.nextSibling !== pBot) row.after(pBot); }
    if (tools === "panel") { if (mid.nextSibling !== bar) mid.after(bar); } else if (stage.lastChild !== bar) stage.appendChild(bar);
    bar.classList.remove("in-panel"); app.classList.remove("tb-panel");
    const tray = $("#cardTray");      // the hand of cards: at the foot of the panel, so it never makes the board smaller; on a phone under your name
    if (tray) { if (big) { if (side.lastChild !== tray) side.appendChild(tray); } else if (pBot.nextSibling !== tray) pBot.after(tray); }
    if (names === "panel" && tray && tray.previousSibling !== pBot) tray.before(pBot);
  }
  T.on("layout", place); wide.addEventListener("change", place);

  // ================================================================ the bar of actions
  function tool(id, label, icon, title, run) {
    const b = document.createElement("button"); b.className = "tool"; b.id = id; b.title = title; b.innerHTML = `${ico(icon)}<span>${label}</span>`; b.onclick = run; bar.appendChild(b); return b;
  }
  const own = {
    tDraw: tool("tDraw", "Draw", I.half, "Offer a draw", () => $("#aDraw").click()),
    tResign: tool("tResign", "Resign", I.flag, "Resign the game", () => $("#aResign").click()),
    tRematch: tool("tRematch", "Rematch", I.again, "The same opponent again, with the colours swapped", () => $("#overRematch").click()),
    tNew: tool("tNew", "New game", I.play, "Choose an opponent", () => T.openNewSheet()),
    tReview: tool("tReview", "Review", I.star, "Judge every move of this game", () => { T.showTab("review"); if (!T.state().review) T.runReview(); }),
    tPause: tool("tPause", "Pause", I.pause, "Pause the game between the bots", () => { const st = T.state(); st.meta.paused ? T.resumeWatch() : T.pauseWatch(); sync(); }),
    tMore: tool("tMore", "More", I.dots, "Everything else for this board", () => (more.hidden ? openMore() : closeMore())),
  };
  // which buttons the bar shows, and in what order; Settings, Layout changes it for each situation
  const BAR = { play: ["tUndo", "tHint", "tDraw", "tResign", "tAsk", "tSolid"], over: ["tRematch", "tNew", "tReview", "tAnalyse", "tSolid"], analysis: ["tUndo", "tFlip", "tEval", "tAsk", "tSolid"], watch: ["tPause", "tNow", "tWatchAna", "tFlip", "tWatch", "tSolid"], drill: ["tFlip", "tSolid"] };
  const NAMES = { tUndo: "Take back", tHint: "Hint", tDraw: "Draw", tResign: "Resign", tAsk: "Commentator", tFlip: "Flip the board", tEval: "Evaluation bar", tNow: "Move now", tAnalyse: "Analysis board", tRematch: "Rematch", tNew: "New game", tReview: "Review", tPause: "Pause", tWatchAna: "Analyse live", tWatch: "Take over", tSolid: "Board in 3D", tView: "Next 3D view" };
  const CAN = { play: ["tUndo", "tHint", "tDraw", "tResign", "tAsk", "tFlip", "tEval", "tNow", "tAnalyse", "tSolid", "tView"], over: ["tRematch", "tNew", "tReview", "tAnalyse", "tFlip", "tSolid", "tView"], analysis: ["tUndo", "tFlip", "tEval", "tAsk", "tReview", "tNew", "tSolid", "tView"], watch: ["tPause", "tNow", "tWatchAna", "tFlip", "tEval", "tAsk", "tWatch", "tSolid", "tView"] };
  const barOf = k => { const v = S.bar && S.bar[k]; return Array.isArray(v) ? v.filter(x => NAMES[x]) : BAR[k] || BAR.drill; };
  const place3 = () => { const st = T.state(); return body.dataset.mode === "drill" ? "drill" : st.mode === "play" && st.over ? "over" : st.mode; };
  function sync() {
    const st = T.state(), k = place3(), list = barOf(k).slice();
    if (k === "analysis" && body.dataset.paused) list.unshift("tAnalyse");
    $$(".tool", bar).forEach(b => { const i = b.id === "tMore" ? 99 : list.indexOf(b.id); b.classList.toggle("out", i < 0); b.style.order = i; });
    own.tDraw.disabled = $("#aDraw").disabled; own.tResign.disabled = $("#aResign").disabled; own.tReview.disabled = !st.hist.length || st.reviewing;
    const paused = !!(st.meta && st.meta.paused), pi = own.tPause; if (pi._p !== paused) { pi._p = paused; pi.innerHTML = `${ico(paused ? I.go : I.pause)}<span>${paused ? "Go on" : "Pause"}</span>`; }
    const w = $("#tWatch span"), wt = st.mode === "watch" ? "Take over" : "Watch"; if (w.textContent !== wt) w.textContent = wt;
    rail.dataset.engine = S.halt ? "off" : /busy/.test(led.className) ? "busy" : /ok/.test(led.className) ? "ok" : "none";
  }
  // ---------------------------------------------------------------- More: the rest of the actions, with their keys
  const more = document.createElement("div"); more.className = "menupop"; more.id = "morePop"; more.hidden = true; more.setAttribute("role", "menu"); body.appendChild(more);
  const key = a => (T.keyFor && T.keyFor(a) ? T.keyName(T.keyFor(a)) : "");
  function moreItems() {
    const st = T.state(), k = place3(), inBar = barOf(k), out = [], hid = id => { const b = document.getElementById(id); return !b || b.hidden; }, dis = id => document.getElementById(id).disabled;
    const push = (id, label, icon, keyA, state) => { if (!inBar.includes(id) && (CAN[k] || []).includes(id) && !hid(id)) out.push({ label, icon, key: key(keyA), run: () => document.getElementById(id).click(), off: dis(id), state }); };
    push("tUndo", "Take back", '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>', "undo"); push("tHint", "Hint", '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.7.5 1.1 1.3 1.1 2.2h5c0-.9.4-1.7 1.1-2.2A6 6 0 0 0 12 3z"/>', "hint");
    push("tDraw", "Offer a draw", I.half); push("tResign", "Resign", I.flag); push("tReview", "Review the game", I.star); push("tNew", "New game", I.play); push("tRematch", "Rematch", I.again); push("tPause", st.meta && st.meta.paused ? "Go on" : "Pause", I.pause);
    push("tNow", "Move now", '<path d="M5 5l9 7-9 7zM18 5v14"/>', "now"); push("tAsk", "Ask the commentator", I.talk); push("tAnalyse", "Analysis board", I.analyse, "analyse"); push("tWatchAna", "Analyse live", I.analyse, null, S.watchAna ? "on" : "off"); push("tWatch", "Take over this game", I.play);
    push("tEval", "Evaluation bar", '<rect x="8" y="3" width="8" height="18" rx="2"/><path d="M8 12h8"/>', "eval", S.evalbar ? "on" : "off"); push("tFlip", "Turn the board", '<path d="M7 4v15M3.5 15.5 7 19l3.5-3.5M17 20V5m-3.5 3.5L17 5l3.5 3.5"/>', "flip"); push("tSolid", S.solid ? "Flat board" : "Board in 3D", '<path d="M12 3 20 7.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/>', "solid", S.solid ? "on" : "off"); push("tView", "Next 3D view", '<path d="M3 12c2.4-4 5.4-6 9-6s6.6 2 9 6c-2.4 4-5.4 6-9 6s-6.6-2-9-6z"/>', "solidView");
    out.push(null);
    out.push({ label: "Type a move", icon: I.type, state: S.panels.moveInput !== false ? "on" : "off", run: () => { S.panels.moveInput = S.panels.moveInput === false; T.save(); T.settings.applyLook(); if (S.panels.moveInput) { T.showTab("game"); setTimeout(() => $("#moveInput").focus(), 30); } } });
    out.push({ label: "Copy the game (PGN)", icon: I.copy, run: () => $("#aPgn").click(), off: !st.hist.length }); out.push({ label: "Save the game as a file", icon: I.down, run: () => $("#aDownload").click(), off: !st.hist.length }); out.push({ label: "Copy the position (FEN)", icon: I.copy, run: () => $("#aFen").click() });
    out.push(null);
    out.push({ label: "Only the board", icon: I.focus, key: key("zen"), run: () => $("#hZen").click() });
    if (document.fullscreenEnabled) out.push({ label: document.fullscreenElement ? "Leave full screen" : "Full screen", icon: I.full, run: fullScreen });
    out.push({ label: "Change these buttons", icon: I.settings, run: () => T.settings.open("layout") });
    return out;
  }
  function fullScreen() { if (document.fullscreenElement) document.exitFullscreen(); else root.requestFullscreen().catch(() => T.toast("The browser did not allow full screen")); }
  let items = [];
  function openMore() {
    items = moreItems(); more.innerHTML = items.map((x, i) => (x ? `<button role="menuitem" data-i="${i}"${x.off ? " disabled" : ""}>${ico(x.icon)}<span>${esc(x.label)}</span>${x.state ? `<i class="sw ${x.state}"></i>` : x.key ? `<kbd>${esc(x.key)}</kbd>` : ""}</button>` : "<hr>")).join("");
    more.hidden = false; const r = own.tMore.getBoundingClientRect(), w = more.offsetWidth, h = more.offsetHeight;
    more.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.right - w + 6)) + "px"; more.style.top = (r.top - h - 8 > 8 ? r.top - h - 8 : Math.min(innerHeight - h - 8, r.bottom + 8)) + "px"; own.tMore.classList.add("on");
    const f = more.querySelector("button:not(:disabled)"); if (f) f.focus({ preventScroll: true });
  }
  function closeMore() { more.hidden = true; own.tMore.classList.remove("on"); }
  more.onclick = e => { const b = e.target.closest("[data-i]"); if (!b) return; const x = items[+b.dataset.i]; closeMore(); x.run(); };
  more.onkeydown = e => { const bs = $$("button:not(:disabled)", more), i = bs.indexOf(document.activeElement); if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); bs[(i + (e.key === "ArrowDown" ? 1 : bs.length - 1)) % bs.length].focus(); } else if (e.key === "Escape") { e.stopPropagation(); closeMore(); own.tMore.focus(); } };
  addEventListener("pointerdown", e => { if (!more.hidden && !more.contains(e.target) && !own.tMore.contains(e.target)) closeMore(); }, true); addEventListener("resize", closeMore);

  // the tools' little pictures: each switch in the grid is a picture with its name
  const TOOL_ICON = {
    maiaOnlyBtn: '<circle cx="9" cy="8.5" r="3"/><path d="M3.5 19c.6-3.4 2.7-5 5.5-5s4.9 1.6 5.5 5M16 6.2a3 3 0 0 1 0 4.8M17.6 14.3c1.7.7 2.7 2.3 3 4.7"/>', threatBtn: '<path d="M12 4 21 19.5H3z"/><path d="M12 10v4.5M12 17v.01"/>', ovBtn: I.analyse, treeBtn: '<path d="M12 4v5M12 9 6 14M12 9l6 5M6 14v4M18 14v4M12 9v9"/><circle cx="12" cy="4.5" r="1.2"/>',
    ratedBtn: '<path d="M4.5 16a7.5 7.5 0 1 1 15 0"/><path d="m12 16 4-5"/>', whyBtn: '<path d="M9.3 9a2.8 2.8 0 1 1 4 2.5c-.9.5-1.3 1-1.3 2.1M12 17v.01"/><circle cx="12" cy="12" r="8.5"/>',
  };
  const NICE = { ratedBtn: "By rating", whyBtn: "Why?", futureBtn: "Future", treeBtn: "Tree" };
  function dressTools() {
    for (const b of $$(".threatrow > .chip")) {
      if (TOOL_ICON[b.id] && !b.querySelector("svg")) { const t = NICE[b.id] || b.textContent.trim(); b.innerHTML = `${ico(TOOL_ICON[b.id])}<span>${esc(t)}</span>`; }
      else if (NICE[b.id]) { const s = b.querySelector("span:not([aria-hidden])"); if (s && s.textContent !== NICE[b.id]) s.textContent = NICE[b.id]; else if (!s) { const n = [...b.childNodes].find(x => x.nodeType === 3 && x.textContent.trim()); if (n) { const sp = document.createElement("span"); sp.textContent = NICE[b.id]; n.replaceWith(sp); } } }
      else if (!b.querySelector("span:not([aria-hidden])")) { const n = [...b.childNodes].find(x => x.nodeType === 3 && x.textContent.trim()); if (n) { const sp = document.createElement("span"); sp.textContent = n.textContent.trim(); n.replaceWith(sp); } }
    }
  }

  // ---------------------------------------------------------------- the four tabs
  // Moves: the game (while analysing, the engine's lines on top). Insight: every switch and card that explains the position.
  // Review: the whole game judged. Engine: who analyses and how hard. Stepping through the game works on all of them.
  const tabOf = n => $(`.tab[data-tab="${n}"]`), gameTab = tabOf("game"), insTab = tabOf("insight"), engTab = tabOf("engine"), live = $(".group.live"), rated = $("#ratedCard"), cmpBox = $("#comparePanel");
  mid.insertBefore($("#tabs"), mid.firstChild); mid.appendChild($(".navrow", gameTab));
  for (const q of [".threatrow", "#ovCtl", "#treeCtl", "#ratedCard", "#pressureCard", "#trailCard", "#whyCard"]) { const el = $(q); if (el) insTab.appendChild(el); }
  insTab.insertAdjacentHTML("beforeend", '<p class="ins-empty">These look at the position on the board. Switch one on, then step through the game.</p>');
  for (const q of ["#comparePanel", "#deepPanel"]) { const el = $(q); if (el) gameTab.insertBefore(el, gameTab.firstChild); }
  const force = document.createElement("div"); force.className = "group force"; force.innerHTML = '<div class="glabel">More power</div>'; for (const q of ["#deepBtn", "#brillMaxBtn"]) { const el = $(q); if (el) force.appendChild(el); }
  engTab.insertBefore(force, live.nextSibling); { const every = $(".statsevery"); if (every) force.nextElementSibling.appendChild(every); }
  function placeLive() {
    const st = T.state(), lines = S.liveLines !== false && body.dataset.mode !== "drill", here = lines && (st.mode === "analysis" && !T.maiaOnly() || st.mode === "watch" && !!S.watchAna), maia = lines && st.mode === "analysis" && T.maiaOnly();
    if (here) { if (live.parentNode !== gameTab) gameTab.insertBefore(live, gameTab.firstChild); } else if (live.parentNode !== engTab) engTab.insertBefore(live, engTab.firstChild);
    // two bots playing: the commentary needs the room, so the three engines' moves are under Insight
    if (cmpBox) { const to = body.dataset.mode === "watch" ? insTab : gameTab; if (cmpBox.parentNode !== to) to.insertBefore(cmpBox, to.firstChild); }
    if (rated) { if (maia) { if (rated.parentNode !== gameTab) gameTab.insertBefore(rated, gameTab.firstChild); } else if (rated.parentNode !== insTab) insTab.insertBefore(rated, $("#pressureCard")); }
  }
  // "Why this move?" pressed on another tab (Y): its card is on Insight
  { const why = $("#whyCard"); if (why) new MutationObserver(() => { if (!why.hidden && insTab.hidden) T.showTab("insight"); }).observe(why, { attributes: true, attributeFilter: ["hidden"] }); }

  // ================================================================ the rail
  const A = {      // entries that are actions of the page itself, not features of the Menu
    newGame: { title: "New game", get sub() { return `${T.SF_LINE.length + T.STYLE_LINE.length + T.SIGNATURE_LINE.length + T.TABULA_LINE.length} opponents, any clock`; }, icon: ico(I.play), run: () => T.openNewSheet() },
    resume: { title: "Back to your game", sub: "", icon: ico(I.go), run: () => leave() },
    board: { title: "Analysis board", sub: "Move freely for both sides", icon: ico(I.analyse), run: () => analyse() },
    watch: { title: "Watch two bots", sub: "Pick both players and the clock", icon: ico(I.watch), run: () => { leave(); $("#tWatch").click(); } },
  };
  const GROUPS = {
    play: { name: "Play", hue: "var(--accent)", first: ["newGame"], tiles: ["Play variants", "Bot ladder", "Shadow", "Nemesis", "Tabby", "Your bots"], go: () => T.openNewSheet() },
    analyse: { name: "Analyse", hue: "var(--sky)", first: ["board"], tiles: ["Import", "Board editor", "Position from a picture"], go: () => analyse() },
    train: { name: "Train", hue: "var(--mint)", first: [], tiles: ["Brilliant moves", "Opening trainer", "Novelty hunter", "Three-check", "Progress"], go: () => tile("Brilliant moves") },
    modes: { name: "Modes", hue: "var(--violet)", first: [], tiles: ["Conquest", "Spell Chess", "Play variants", "Tournaments", "Variant lab"], go: null },
    watch: { name: "Watch", hue: "var(--coral)", first: ["watch"], tiles: ["Bot tournament"], go: () => A.watch.run() },
    games: { name: "Games", hue: "var(--cyan)", first: [], tiles: ["History", "Progress", "Import games", "Game landscape"], go: () => tile("History") },
  };
  const RENAME = { "Brilliant moves": "Puzzles", "Import": "Import a game or position", "Play variants": "Variants and friends", "History": "Your games", "Import games": "Get your online games" };
  const SKIP = ["Home", "Settings", "Customise", "Command bar", "Music studio", "Sound studio"];
  const tileOf = t => T.hub.list().find(x => x.title === t && !(x.hidden && x.hidden()));
  const tile = t => { const x = tileOf(t); if (x) x.open(); };
  const leave = () => { if (T.home && T.home.visible()) T.home.hide(); };
  function analyse() { leave(); if (T.state().mode !== "analysis") T.setMode("analysis"); }

  const rail = document.createElement("nav"); rail.className = "rail"; rail.setAttribute("aria-label", "Main menu");
  const rb = (id, name, icon) => `<button class="rl" data-r="${id}" aria-label="${name}">${ico(icon)}<span>${name}</span></button>`;
  rail.innerHTML = `<button class="rl-brand" data-r="home" aria-label="Tabula, home"><svg viewBox="0 0 32 32" aria-hidden="true"><path class="a" d="M4 7a3 3 0 0 1 3-3h9v12H4z"/><path class="b" d="M16 4h9a3 3 0 0 1 3 3v9H16z"/><path class="b" d="M4 16h12v12H7a3 3 0 0 1-3-3z"/><path class="a" d="M16 16h12v9a3 3 0 0 1-3 3h-9z"/></svg></button>
    <div class="rl-main">${rb("home", "Home", I.home)}${rb("play", "Play", I.play)}${rb("analyse", "Analyse", I.analyse)}${rb("train", "Train", I.train)}${rb("modes", "Modes", I.modes)}${rb("watch", "Watch", I.watch)}${rb("games", "Games", I.games)}</div>
    <div class="rl-foot">${rb("engines", "Engines", I.engines)}${rb("sound", "Sound", I.sound)}${rb("search", "Search", I.search)}${rb("menu", "Menu", I.menu)}${rb("settings", "Settings", I.settings)}</div>`;
  body.insertBefore(rail, body.firstChild);
  const led = $("#enginePill .led");
  new MutationObserver(() => sync()).observe(led, { attributes: true, attributeFilter: ["class"] });

  // ---------------------------------------------------------------- its lists
  const fly = document.createElement("div"); fly.className = "fly"; fly.hidden = true; body.appendChild(fly);
  let flyId = null, openT = 0, closeT = 0;
  const line = (x, i) => `<button class="fly-it${x.big ? " big" : ""}" data-i="${i}"><span class="fi">${x.icon}</span><span class="ft"><b>${esc(x.title)}</b><em>${esc(x.sub || "")}</em></span></button>`;
  let entries = [];
  function groupEntries(id) {
    const g = GROUPS[id], out = g.first.map((k, i) => ({ ...A[k], big: i === 0 }));
    if (id === "play" && T.home && T.home.visible() && T.state().mode === "play" && T.state().hist.length && !T.state().over) out.unshift({ ...A.resume, big: true, sub: `Against ${T.playerName(T.other(T.state().meta.human))}, move ${Math.ceil(T.state().hist.length / 2)}` });
    const known = new Set(Object.values(GROUPS).flatMap(x => x.tiles).concat(SKIP)), names = id === "modes" ? g.tiles.concat(T.hub.list().map(t => t.title).filter(t => !known.has(t))) : g.tiles;
    for (const n of names) { const t = tileOf(n); if (!t) continue; let sub = ""; try { sub = t.sub ? t.sub() : ""; } catch (e) { /* its own business */ } out.push({ title: RENAME[n] || n, sub: sub || t.desc || "", icon: t.icon, run: () => { if (!t.page) leave(); t.open(); } }); }
    return out;
  }
  // Engines and Sound have controls, not a list; their real buttons live here
  const paneE = document.createElement("section"); paneE.className = "fly-pane"; paneE.innerHTML = `<div class="fly-eng"><div class="fe-row"></div><p class="fe-now"></p></div><div class="pw-host"></div><div class="fe-links"></div>`;
  $(".fe-row", paneE).append($("#haltBtn")); $(".fe-now", paneE).append($("#enginePill")); { const u = $("#usageChip"); if (u) $(".fe-links", paneE).append(u); }
  $(".fe-links", paneE).insertAdjacentHTML("beforeend", `<button class="btn small" data-go="analysis">Engine settings</button>`);
  const paneS = document.createElement("section"); paneS.className = "fly-pane"; fly.append(paneE, paneS);
  const sw = (k, label, on, help) => `<button class="fs-sw" data-s="${k}" role="switch" aria-checked="${on}"><span><b>${label}</b><em>${help}</em></span><i class="sw ${on ? "on" : "off"}"></i></button>`;
  function paintSound() {
    paneS.innerHTML = sw("sound", "Move sounds", S.sound, "Pieces, checks, the clock") + `<label class="fs-vol"><span>Volume</span><input type="range" min="0" max="100" value="${+S.volume || 0}" data-s="volume" aria-label="Volume"></label>` +
      sw("music", "Music", !!S.music, "A nocturne that follows the game") + `<label class="fs-vol"><span>Volume</span><input type="range" min="0" max="100" value="${S.musicVol == null ? 55 : +S.musicVol}" data-s="musicVol" aria-label="Music volume"></label>` +
      (T.site ? "" : sw("booth", "Commentary", S.booth !== "off", "Two voices talk about the game")) + sw("chat", "Bots talk", S.chat !== false, "What your opponent says") +
      `<div class="fe-links"><button class="btn small" data-tile="Sound studio">Sound studio</button><button class="btn small" data-tile="Music studio">Music studio</button><button class="btn small" data-go="${T.site ? "sound" : "commentary"}">${T.site ? "Sound" : "Commentary"} settings</button></div>`;
    rail.dataset.sound = S.sound || S.music ? "on" : "off";
  }
  fly.addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.i) { const x = entries[+b.dataset.i]; shut(); x.run(); }
    else if (b.dataset.go) { shut(); T.settings.open(b.dataset.go); }
    else if (b.dataset.tile) { shut(); tile(b.dataset.tile); }
    else if (b.dataset.s) {
      const k = b.dataset.s;
      if (k === "sound") { S.sound = !S.sound; T.save(); T.emit("settings", "sound"); if (S.sound) T.sound("move", true); } else if (k === "music") { S.music = !S.music; T.save(); if (S.music) T.music.start(); else T.music.stop(); T.emit("settings", "music"); }
      else if (k === "booth") { S.booth = S.booth === "off" ? "games" : "off"; T.save(); T.emit("settings", "booth"); } else if (k === "chat") { S.chat = S.chat === false; T.save(); T.emit("settings", "chat"); }
      paintSound();
    }
  });
  fly.addEventListener("input", e => { const k = e.target.dataset.s; if (!k) return; S[k] = +e.target.value; T.save(); T.emit("settings", k); if (k === "volume") { clearTimeout(fly.t); fly.t = setTimeout(() => T.sound("move", true), 90); } });

  function show(id) {
    clearTimeout(openT); clearTimeout(closeT); if (flyId === id) return; const g = GROUPS[id]; flyId = id;
    $$(".fly-list, .fly-head", fly).forEach(x => x.remove()); paneE.hidden = id !== "engines"; paneS.hidden = id !== "sound";
    const name = g ? g.name : id === "engines" ? "Engines" : "Sound"; fly.style.setProperty("--hue", g ? g.hue : "var(--accent)"); fly.insertAdjacentHTML("afterbegin", `<div class="fly-head"><h2>${name}</h2></div>`);
    if (g) { entries = groupEntries(id); fly.insertAdjacentHTML("beforeend", `<div class="fly-list">${entries.map(line).join("")}</div>`); } else if (id === "sound") paintSound(); else { $(".pw-host", paneE).innerHTML = T.power && T.power.panel ? T.power.panel() : ""; T.emit("settings", "pw"); }
    const was = fly.hidden; fly.hidden = false; fly.classList.toggle("in", !was); if (was) requestAnimationFrame(() => fly.classList.add("in"));
    if (wide.matches) { const r = $(`.rl[data-r="${id}"]`, rail).getBoundingClientRect(), h = fly.offsetHeight; fly.style.top = Math.max(10, Math.min(innerHeight - h - 10, r.top - 14)) + "px"; } else fly.style.top = "";
    $$(".rl", rail).forEach(b => b.classList.toggle("open", b.dataset.r === id));
  }
  function shut() { clearTimeout(openT); clearTimeout(closeT); if (!flyId) return; flyId = null; fly.hidden = true; fly.classList.remove("in"); $$(".rl.open", rail).forEach(b => b.classList.remove("open")); }
  const hasFly = id => !!GROUPS[id] || id === "engines" || id === "sound", sleepy = () => { clearTimeout(closeT); closeT = setTimeout(shut, 280); };
  rail.addEventListener("pointerover", e => { if (e.pointerType !== "mouse" || S.railHover === false || !wide.matches) return; const b = e.target.closest(".rl"); if (!b) return; clearTimeout(closeT); clearTimeout(openT); const id = b.dataset.r; if (!hasFly(id)) { openT = setTimeout(shut, 90); return; } openT = setTimeout(() => show(id), flyId ? 60 : 130); });
  rail.addEventListener("pointerleave", e => { if (e.pointerType === "mouse") { clearTimeout(openT); if (flyId) sleepy(); } });
  fly.addEventListener("pointerenter", () => { clearTimeout(closeT); clearTimeout(openT); }); fly.addEventListener("pointerleave", e => { if (e.pointerType === "mouse" && S.railHover !== false && wide.matches && !fly.contains(document.activeElement)) sleepy(); });
  addEventListener("pointerdown", e => { if (flyId && !fly.contains(e.target) && !rail.contains(e.target) && !e.target.closest(".pw-pop, .mz-pop, .us-pop")) shut(); }, true);
  let touch = false; rail.addEventListener("pointerdown", e => { touch = e.pointerType !== "mouse"; });
  rail.addEventListener("click", e => {
    const b = e.target.closest("[data-r]"); if (!b) return; const id = b.dataset.r, g = GROUPS[id];
    if (id === "home") { shut(); T.home.show(); } else if (id === "search") { shut(); T.palette ? T.palette.open() : null; } else if (id === "settings") { shut(); T.settings.open(); } else if (id === "menu") { shut(); T.hub.open(); }
    else if (touch || S.railHover === false || !g || !g.go || !wide.matches) { if (flyId === id) shut(); else show(id); } else { shut(); g.go(); }
  });
  rail.addEventListener("keydown", e => {
    const bs = $$("button", rail).filter(b => b.offsetParent), i = bs.indexOf(document.activeElement); if (i < 0) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); bs[(i + (e.key === "ArrowDown" ? 1 : bs.length - 1)) % bs.length].focus(); }
    else if (e.key === "ArrowRight" && hasFly(bs[i].dataset.r)) { e.preventDefault(); e.stopPropagation(); show(bs[i].dataset.r); const f = $("button, input", fly); const first = $(".fly-it", fly) || f; if (first) first.focus(); }
  });
  fly.addEventListener("keydown", e => {
    const bs = $$("button, input", fly).filter(b => b.offsetParent), i = bs.indexOf(document.activeElement);
    if (e.key === "Escape" || (e.key === "ArrowLeft" && document.activeElement.tagName !== "INPUT")) { e.preventDefault(); e.stopPropagation(); const id = flyId; shut(); const b = $(`.rl[data-r="${id}"]`, rail); if (b) b.focus(); }
    else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && bs.length) { e.preventDefault(); e.stopPropagation(); bs[(i + (e.key === "ArrowDown" ? 1 : bs.length - 1)) % bs.length].focus(); }
  });

  // ================================================================ the rooms: the whole look, one click
  const ROOMS = {
    aurora: { name: "Aurora", desc: "Forest green flowing into midnight blue, and a board to match", board: "aurora", pieces: "glass", c: ["#1C2F3D", "#2B4550", "#93D9B2"] },
    midnight: { name: "Midnight study", desc: "Ink blue, brass and a walnut board", board: "club", pieces: "glass", c: ["#0A0E1A", "#1A2339", "#F3C969"] },
    forest: { name: "Billiard room", desc: "Deep green and a baize board", board: "baize", pieces: "glass", c: ["#08120E", "#16291F", "#E9C46A"] },
    ember: { name: "Fireside", desc: "Warm brown, firelight, a garnet board", board: "garnet", pieces: "glass", c: ["#130C09", "#2B1D16", "#FFB35C"] },
    amethyst: { name: "Amethyst", desc: "Violet dusk with a purple board", board: "amethyst", pieces: "glass", c: ["#0E0A1A", "#231A41", "#D3A9FF"] },
    harbour: { name: "Harbour", desc: "Sea blue and a cool board", board: "harbour", pieces: "glass", c: ["#06121A", "#122C3D", "#74DFE6"] },
    graphite: { name: "Graphite", desc: "Quiet greys, nothing in the way", board: "ash", pieces: "glass", c: ["#0D0E10", "#202327", "#E6EAF2"] },
    crystal: { name: "Crystal", desc: "Ray-traced glass pieces on a glass board", board: "prism", pieces: "prism", lamp: "pointer", c: ["#05070F", "#151C38", "#8EA6FF"] },
    daylight: { name: "Daylight", desc: "Bright and calm, for a sunny room", board: "club", pieces: "glass", light: true, c: ["#E9EEF7", "#FFFFFF", "#2F62D9"] },
  };
  const roomNow = () => (S.skin === "hall" ? (S.theme === "light" ? "daylight" : ROOMS[S.room] && !ROOMS[S.room].light ? S.room : "aurora") : S.skin);
  /** Go to a room. withBoard: its board and pieces come along (otherwise only the colours of the room change). */
  function room(id, withBoard) {
    const r = ROOMS[id]; if (!r) return;
    const o = { skin: "hall", room: id, theme: r.light ? "light" : "dark", accent: "", texture: "auto" }; if (withBoard) Object.assign(o, { board: r.board, pieces: r.pieces, frame: "table", light: r.lamp || "off" });
    T.settings.applySettings(o); sync();
  }
  const roomCard = (id, on) => { const r = ROOMS[id], b = T.BOARDS[r.board]; return `<button class="roomcard${on ? " on" : ""}" data-box="rooms" data-room-id="${id}" aria-pressed="${!!on}" style="--a:${r.c[0]};--b:${r.c[1]};--c:${r.c[2]};--l:${b[0]};--d:${b[1]}"><span class="rc-pic" aria-hidden="true"><i class="rc-rail"></i><i class="rc-board"></i><i class="rc-side"><u></u><u></u><u></u><s></s></i></span><b>${r.name}</b><em>${r.desc}</em></button>`; };

  // the first visit: choose a room (once). What you had is offered too.
  function welcome() {
    const prev = S.hallPrev, sheet = T.makeSheet("roomSheet", prev ? "Welcome to the new Tabula" : "Welcome to Tabula", "rooms"); let pick = roomNow(), board = true;
    const paint = () => { sheet.body.innerHTML = `<p class="rooms-lead">${prev ? "Everything is where you would look for it now: the menu on the left, a bigger board, both players and every move in one panel. " : ""}Choose the room you want to play in. You can change it at any time in Settings.</p>
      <div class="roomgrid">${Object.keys(ROOMS).map(id => roomCard(id, id === pick)).join("")}</div>
      <div class="rooms-foot">${prev ? `<label class="tog"><span>Keep my own board and pieces</span><input type="checkbox" id="roomKeep" ${board ? "" : "checked"}><i></i></label>` : "<span></span>"}<button class="btn primary big" id="roomGo">Start playing</button></div>`; };
    const apply = () => { room(pick, board); if (!board && prev) T.settings.applySettings({ board: prev.board, pieces: prev.pieces, texture: prev.texture || "auto", light: prev.light || "off" }); };
    sheet.body.onclick = e => { const c = e.target.closest("[data-room-id]"); if (c) { pick = c.dataset.roomId; apply(); paint(); T.sound("move"); } else if (e.target.closest("#roomGo")) { S.roomSeen = 1; T.save(); sheet.close(); } };
    sheet.body.onchange = e => { if (e.target.id === "roomKeep") { board = !e.target.checked; apply(); paint(); } };
    paint(); sheet.open();
    new MutationObserver((m, o) => { if (sheet.wrap.hidden) { S.roomSeen = 1; T.save(); o.disconnect(); } }).observe(sheet.wrap, { attributes: true, attributeFilter: ["hidden"] });
  }

  // ================================================================ notices: over the moves, so they never cover the pieces
  T.placeToast = el => {
    const r = side.getBoundingClientRect(), nav = $(".sidecore > .navrow") || bar;
    const here = wide.matches && S.toastPlace !== "board" && r.width > 200 && !body.classList.contains("at-home") && !body.classList.contains("zen") && !document.querySelector(".sheet-wrap:not([hidden]), .conquest:not([hidden]), .carddraft");
    el.classList.toggle("in-panel", here);
    el.style.left = here ? Math.round(r.left + r.width / 2) + "px" : ""; el.style.maxWidth = here ? Math.round(r.width - 28) + "px" : "";
    el.style.bottom = here ? Math.round(innerHeight - (nav.offsetParent ? nav : bar).getBoundingClientRect().top + 10) + "px" : "";
  };

  // ================================================================ keeping it all in step
  function look() { root.dataset.room = S.skin === "hall" ? (S.theme === "light" || root.dataset.theme === "light" ? "daylight" : ROOMS[S.room] && !ROOMS[S.room].light ? S.room : "aurora") : "none"; root.dataset.rail = S.railNames === false ? "icons" : "names"; root.dataset.railside = S.railSide === "right" ? "right" : "left"; root.dataset.evalbar = S.evalbar === false ? "off" : "on"; rail.dataset.sound = S.sound || S.music ? "on" : "off";
    // text on a filled accent: dark on a light colour, white on a dark one
    const hex = S.accent || (S.skin === "hall" ? (ROOMS[root.dataset.room] || ROOMS.aurora).c[2] : "#5B7CFF"), n = parseInt(hex.slice(1), 16), lum = (.299 * (n >> 16 & 255) + .587 * (n >> 8 & 255) + .114 * (n & 255)) / 255; root.style.setProperty("--on-accent", lum > .56 ? "#1E1504" : "#FFFFFF"); root.dataset.accentTone = lum > .56 ? "light" : "dark"; }
  T.on("render", () => { sync(); placeLive(); }); T.on("halt", () => sync()); T.on("settings", () => { look(); sync(); placeLive(); if (flyId === "sound") rail.dataset.sound = S.sound || S.music ? "on" : "off"; });
  addEventListener("keydown", e => { if (e.key === "Escape" && flyId) shut(); });
  T.shell = { entries: groupEntries, line, ROOMS, room, roomNow, roomCard, welcome, BAR, CAN, NAMES, barOf, sync, show, shut, I, ico, place, GROUPS, RENAME, tile, analyse };
  look(); place(); dressTools(); sync(); placeLive();
  addEventListener("pageswap", e => { if (e.viewTransition && S.pageFade === false) e.viewTransition.skipTransition(); });      // (to the Play page: finish.css)
  addEventListener("load", () => {
    dressTools(); sync();
    const want = new URLSearchParams(location.search).get("open"), g = Object.hasOwn(GROUPS, want || "") ? GROUPS[want] : null;      // (from the menu of the Play page: /?open=train)
    if (g && g.go) { const u = new URL(location.href); u.searchParams.delete("open"); history.replaceState(history.state, "", u); setTimeout(g.go, 60); return; }
    if (!S.roomSeen && !new URLSearchParams(location.search).has("test")) setTimeout(() => { if ($$(".sheet-wrap").every(w => w.hidden)) welcome(); }, 500);
  });
})();
