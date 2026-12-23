/* The command bar (Ctrl+K, or Cmd+K on a Mac; Settings, Smoothness). Type a few letters to get anywhere: anything in
   the Menu, the everyday actions (new game, flip, take back, analysis board), a game against any bot, switches such as
   sound or the engines, and every setting by name (it opens Settings at that setting). Arrow keys and Enter, or click. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const S = T.S, $ = T.$, esc = T.esc;

  const wrap = document.createElement("div");
  wrap.className = "cmdk-wrap"; wrap.hidden = true;
  wrap.innerHTML = `<div class="cmdk" role="dialog" aria-label="Command bar">
      <input class="cmdk-in" type="text" placeholder="Go to a page, play a bot, change a setting" aria-label="Command" autocomplete="off" spellcheck="false">
      <div class="cmdk-list" role="listbox"></div>
      <div class="cmdk-foot"><span><kbd>↑</kbd><kbd>↓</kbd> choose</span><span><kbd>Enter</kbd> run</span><span><kbd>Esc</kbd> close</span></div></div>`;
  document.body.appendChild(wrap);
  const input = $(".cmdk-in", wrap), list = $(".cmdk-list", wrap);
  let items = [], shown = [], sel = 0;

  const click = id => () => { const b = document.getElementById(id); if (b) b.click(); };
  function build() {
    const out = [];
    const add = (group, label, run, hint = "", kw = "", icon = "") => out.push({ group, label, run, hint, kw, icon });
    const sh = T.shell || {}, I = sh.I || {}, pic = p => (p && sh.ico ? sh.ico(p) : ""), from = id => { const x = document.querySelector(`#${id} svg`); return x ? x.outerHTML : ""; }, key = a => { const k = T.keyFor ? T.keyFor(a) : ""; return k === " " ? "Space" : k && k.length === 1 ? k.toUpperCase() : k || ""; };
    add("Do", "New game", () => (T.openNewSheet ? T.openNewSheet() : click("hNew")()), key("newGame"), "start play", pic(I.play));
    add("Do", "Flip the board", () => T.flip(), key("flip"), "rotate turn", from("tFlip"));
    add("Do", "Take back", click("tUndo"), key("takeback"), "undo", from("tUndo"));
    add("Do", "Analysis board", click("tAnalyse"), key("analyse"), "analyse analyze", pic(I.analyse));
    add("Do", "Your games", click("hHistory"), "", "history saved games recent", pic(I.games));
    add("Do", "Settings", () => T.settings && T.settings.open(), key("settings"), "preferences options", pic(I.settings));
    add("Do", "Everything (the menu)", () => T.hub && T.hub.open(), key("menu"), "menu all features", pic(I.menu));
    const R = sh.RENAME || {}, skip = ["Settings", "History", "Command bar", "Home"];
    if (T.hub) T.hub.list().filter(t => !skip.includes(t.title)).forEach(t => add("Go to", R[t.title] || t.title, () => t.open(), "", `${t.title} ${t.desc || ""}`, typeof t.icon === "string" ? t.icon : ""));
    if (sh.ROOMS) for (const [id, m] of Object.entries(sh.ROOMS)) add("Rooms", m.name, () => sh.room(id, S.roomBoard !== false), "", `room theme look colours ${m.desc}`, `<b class="cmdk-room" style="--a:${m.c[1]};--b:${m.c[2]};--k:${m.c[0]}"></b>`);
    add("Switches", `Engines: ${S.halt ? "turn on" : "turn off"}`, click("haltBtn"), "", "halt stop pause engines", pic(I.engines));
    if (T.setDeep && !T.site) add("Switches", `Deep analysis: ${S.deep ? "turn off" : "turn on"}`, () => T.setDeep(!S.deep), "", "stockfish full power speed nps fast every core deep", pic(I.engines));
    add("Switches", `Sound: ${S.sound ? "turn off" : "turn on"}`, () => { S.sound = !S.sound; T.save(); T.emit("settings", "sound"); T.toast(`Sound ${S.sound ? "on" : "off"}`, 1200); }, "", "mute audio volume", pic(I.sound));
    if (!T.site) add("Switches", `Commentary: ${S.booth === "off" ? "turn on" : "turn off"}`, () => { S.booth = S.booth === "off" ? "games" : "off"; T.save(); T.emit("settings", "booth"); }, "", "booth sam riley", pic(I.talk));
    add("Switches", `Move feedback: ${S.fbStyle === "classic" ? "animated" : "classic"}`, () => { S.fbStyle = S.fbStyle === "classic" ? "rich" : "classic"; T.save(); T.emit("settings", "fbStyle"); T.render(false); }, "", "animation effects labels", pic(I.star));
    if (T.settings && T.settings.MODES) {
      T.settings.MODES.forEach(m => add("Presets", m.name, () => T.settings.useMode(m.id), "", "preset mode " + m.desc, pic(I.settings)));
      add("Presets", "Undo the last settings change", () => T.settings.undo(), "", "revert preset mode import reset back", from("tUndo"));
    }
    // a game against any bot (the bot list's own lines, then your bots)
    const order = [...(T.TABULA_LINE || []).slice().reverse(), ...(T.SF_LINE || []), ...(T.STYLE_LINE || []), ...(T.SIGNATURE_LINE || [])];
    T.LEVELS.forEach((L, i) => { if (L && L.custom && !order.includes(i)) order.push(i); });
    order.forEach(i => { const L = T.LEVELS[i]; if (L && L.name) add("Play", `Play ${L.name}`, () => T.newGame({ level: i, color: S.color, tc: S.tc }), L.tag || "", `bot vs against ${L.desc || ""}`, T.botAvatar(L)); });
    // every setting, by name
    if (T.settings && T.settings.SECTIONS) for (const sc of T.settings.SECTIONS) for (const it of !sc.show || sc.show() ? sc.items : []) {
      if (!it.label) continue;
      add("Settings", it.label, () => openSetting(sc.id, it.k || it.id), sc.title, `${it.help || ""} ${it.kw || ""}`);
    }
    return out;
  }
  function openSetting(sec, key) {
    T.settings.open(sec);
    // (Settings may redraw itself once more as it opens: mark the setting again if that happened)
    const mark = first => {
      const el = document.querySelector(`.st-item[data-item="${CSS.escape(key)}"]`);
      if (!el || (!first && el.classList.contains("cmdk-hit"))) return;
      if (first) el.scrollIntoView({ block: "center" });
      el.classList.remove("cmdk-hit"); void el.offsetWidth; el.classList.add("cmdk-hit");
    };
    setTimeout(() => mark(true), 120); setTimeout(() => mark(false), 500);
  }
  // a forgiving match: every word typed must appear (in the name, or failing that the hints), names first
  function score(it, words) {
    const name = it.label.toLowerCase(), more = (it.group + " " + it.hint + " " + it.kw).toLowerCase();
    let s = 0;
    for (const w of words) {
      const i = name.indexOf(w);
      if (i === 0) s += 6; else if (i > 0) s += name[i - 1] === " " ? 4 : 2; else if (more.includes(w)) s += 1; else return -1;
    }
    return s + ({ Do: 1.5, "Go to": 1.3, Switches: 1.2, Rooms: 0.9, Play: 0.6, Presets: 0.3, Settings: 0 }[it.group] || 0);
  }
  function filter() {
    const q = input.value.trim().toLowerCase(), words = q.split(/\s+/).filter(Boolean);
    if (!words.length) shown = items.filter(it => it.group !== "Settings" && it.group !== "Play").concat(items.filter(it => it.group === "Play").slice(0, 6));
    else {                                                    // the best match first; what belongs together stays together
      const hit = items.map(it => [it, score(it, words)]).filter(x => x[1] >= 0).sort((a, b) => b[1] - a[1]).slice(0, 48), groups = [...new Set(hit.map(x => x[0].group))];
      shown = groups.flatMap(g => hit.filter(x => x[0].group === g).slice(0, groups.length > 1 ? 9 : 48).map(x => x[0]));
    }
    sel = 0; paint();
  }
  function paint() {
    let g = "", html = "";
    shown.forEach((it, i) => {
      if (it.group !== g) { g = it.group; html += `<div class="cmdk-g">${esc(g)}</div>`; }
      html += `<button class="cmdk-i${i === sel ? " on" : ""}" data-i="${i}" role="option" aria-selected="${i === sel}">${it.icon ? `<em aria-hidden="true">${it.icon}</em>` : ""}<span>${esc(it.label)}</span>${it.hint ? `<i>${esc(it.hint)}</i>` : ""}</button>`;
    });
    list.innerHTML = html || `<div class="cmdk-empty">Nothing matches “${esc(input.value)}”.</div>`;
    const on = list.querySelector(".cmdk-i.on"); if (on) on.scrollIntoView({ block: "nearest" });
  }
  function run(i) { const it = shown[i]; if (!it) return; close(); setTimeout(() => { try { it.run(); } catch (e) { console.error(e); } }, 30); }
  function open() {
    if (S.cmdBar === false) return;
    items = build(); input.value = ""; wrap.hidden = false; filter();
    setTimeout(() => input.focus(), 0);
  }
  function close() { wrap.hidden = true; }
  input.addEventListener("input", filter);
  input.addEventListener("keydown", e => {
    if (e.key === "ArrowDown") { e.preventDefault(); sel = Math.min(shown.length - 1, sel + 1); paint(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); sel = Math.max(0, sel - 1); paint(); }
    else if (e.key === "Enter") { e.preventDefault(); run(sel); }
    else if (e.key === "Escape") { e.preventDefault(); close(); }
  });
  list.addEventListener("click", e => { const b = e.target.closest(".cmdk-i"); if (b) run(+b.dataset.i); });
  list.addEventListener("pointermove", e => { const b = e.target.closest(".cmdk-i"); if (b && +b.dataset.i !== sel) { sel = +b.dataset.i; [...list.querySelectorAll(".cmdk-i")].forEach(x => x.classList.toggle("on", +x.dataset.i === sel)); } });
  wrap.addEventListener("pointerdown", e => { if (e.target === wrap) close(); });
  document.addEventListener("keydown", e => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k") {
      if (S.cmdBar === false) return;
      e.preventDefault(); if (wrap.hidden) open(); else close();
    }
  }, true);
  T.palette = { open, close };
  if (T.hub) T.hub.add({ order: 86, title: "Command bar", desc: "Ctrl+K: type to go to any page, play any bot or change any setting", open,
    icon: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M7 10l3 2-3 2M12 15h5"/></svg>' });
})();
