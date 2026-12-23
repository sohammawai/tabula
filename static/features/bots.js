/* Your bots: make an opponent of your own. Name and look, engine and strength, playing style,
   thinking time, the openings it plays, how much it talks and whether it takes draws. Your bots
   appear in the bot picker, Watch, the tournament and beside the ladder. Stored in this browser
   (tabula.bots.v1); the app turns each into a level (app.js botLevel). */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const { $, esc, LEVELS } = T;
  const NEXT = "tabula.bots.next";
  const ICONS = ["letter", "n", "q", "k", "r", "b", "p", "fish", "shield", "bang"];
  // the web version (static/site/) has no network of Tabula's own: there the second engine is the easy-going bots' way to play
  const SITE = T.site, NET = SITE ? ["Easy-going", "The way the bots from Pip to Echo play.", "Like one of the bots from Pip to Echo, weakest to strongest.", 7]
                                  : ["Tabula's network", "Tabula's own network, the way the Tabula line of bots plays.", "Like one of the Tabula line, weakest to strongest below full strength.", 8];
  const VOICES = [["friendly", "Friendly", "Hi! Have fun."], ["brilliant", "Showman", "Let's make something beautiful."], ["boa", "Constrictor", "Take your time. I will."],
                  ["sf", "Engine", "Evaluation: 0.00. Let's change that."], ["fish", "Sporty", "Good luck, have fun!"], ["tabula", "Network", "My network is warmed up."]].filter(v => !SITE || v[0] !== "tabula");
  const STYLES = [["normal", "Balanced"], ["brilliant", "Sacrificial"], ["defensive", "Defensive"], ["attacker", "Attacking"], ["grinder", "Grinding"], ["swindler", "Swindler"], ["gambiteer", "Gambits"], ["fortress", "Fortress"]]
    .filter(v => !SITE || SITE.styles.includes(v[0]));
  const TAB_NAMES = ["Pip", "Nova", "Casey", "Iris", "Kit", "Atlas", "Echo", "Maestro"];
  const blank = () => ({ name: "", icon: "letter", hue: Math.floor(Math.random() * 360), engine: "sf", elo: 1800, strength: 4, style: "normal", think: 1,
                         book: [], voice: "friendly", chatty: 1, draws: "level", bio: "" });

  let edit = null, delAsk = null;      // the bot being edited (a copy) and the one asked about deleting
  const sheet = T.makeSheet("botsSheet", "Your bots", "wide mybots");
  const nextSlot = () => { let n = 0; try { n = +localStorage.getItem(NEXT) || 0; } catch (e) { /* */ } const used = T.bots().map(b => b.slot + 1); n = Math.max(n, ...used, 0);
                           try { localStorage.setItem(NEXT, String(n + 1)); } catch (e) { /* */ } return n; };
  const avatar = b => T.botAvatar({ ...T.botLevel({ ...b, name: b.name || "?" }), icon: b.icon === "letter" ? "" : b.icon });

  // ---------------------------------------------------------------- the list
  function paintList() {
    const bots = T.bots();
    sheet.title.textContent = "Your bots";
    sheet.body.innerHTML = (bots.length ? `<div class="mb-list">${bots.map(b => {
      const L = LEVELS[T.BOT_BASE + b.slot] || T.botLevel(b);
      const ask = delAsk === b.slot;
      return `<div class="mb-card">${avatar(b)}<b>${esc(L.name)}</b><span class="sub">${esc(L.desc)}${b.book && b.book.length ? ` · ${b.book.length} opening${b.book.length === 1 ? "" : "s"}` : ""}</span>` +
        `<div class="acts"><button class="btn small primary" data-mb="play" data-s="${b.slot}">Play</button><button class="btn small" data-mb="edit" data-s="${b.slot}">Edit</button>` +
        `<button class="btn small" data-mb="copy" data-s="${b.slot}">Duplicate</button>` +
        (ask ? `<button class="btn small danger" data-mb="delyes" data-s="${b.slot}">Delete ${esc(L.name)}?</button><button class="btn small" data-mb="delno">Keep</button>`
             : `<button class="btn small ghost del" data-mb="del" data-s="${b.slot}">Delete</button>`) + `</div></div>`;
    }).join("")}</div>` : `<div class="emptystate"><span class="bav" style="--h:210;width:54px;height:54px;font-size:22px">?</span><b>No bots of your own yet</b>` +
      `<p>Pick a strength and a style, give it a name and the openings it should play. It joins the bot picker${T.tournament ? ", Watch and tournaments" : " and Watch"}.</p></div>`) +
      `<div class="mb-foot"><button class="btn primary" data-mb="new">Make a bot</button></div>`;
  }

  // ---------------------------------------------------------------- the editor
  const field = (label, help, ctl) => `<div class="st-item"><div class="st-label"><b>${esc(label)}</b>${help ? `<span>${esc(help)}</span>` : ""}</div><div class="st-ctl">${ctl}</div></div>`;
  const chips = (k, opts) => `<div class="chips">${opts.map(([v, l]) => `<button data-f="${k}" data-v="${esc(String(v))}" class="${String(edit[k]) === String(v) ? "on" : ""}">${esc(l)}</button>`).join("")}</div>`;
  function familyGroups() {
    const g = new Map();
    for (const o of T.openings()) { const f = o.name.split(",")[0].split(":")[0]; (g.get(f) || g.set(f, []).get(f)).push(o); }
    return g;
  }
  function paintEdit() {
    const b = edit, L = T.botLevel({ ...b, name: b.name || "My bot" });
    const voice = VOICES.find(v => v[0] === b.voice) || VOICES[0];
    const eloTxt = +b.elo >= 3190 ? "Full strength" : `About ${b.elo}`;
    const book = familyGroups();
    sheet.title.textContent = b.slot == null ? "Make a bot" : `Edit ${b.name || "bot"}`;
    sheet.body.innerHTML = `<div class="mb-form">` +
      `<div class="mb-top">${avatar(b)}<div style="flex:1;min-width:0"><input id="mbName" type="text" maxlength="24" placeholder="Name your bot" value="${esc(b.name)}">` +
      `<span class="mbsay">“${esc(b.chatty === 0 ? "…" : voice[2])}” · ${esc(L.desc)}</span></div></div>` +
      field("Look", "", `<div class="mb-icons">${ICONS.map(i => `<button data-f="icon" data-v="${i}" class="${b.icon === i ? "on" : ""}" aria-label="${i}">${T.botAvatar({ ...L, icon: i === "letter" ? "" : i })}</button>`).join("")}</div>`) +
      field("Colour", "", `<input class="mb-hue" type="range" min="0" max="359" value="${b.hue}" data-in="hue" aria-label="Colour">`) +
      field("Engine", b.engine === "sf" ? "Stockfish, held to the strength you set." : NET[1], chips("engine", [["sf", "Stockfish"], ["tabula", NET[0]]])) +
      (b.engine === "sf"
        ? field("Strength", "On Stockfish's Elo scale. All the way right is full strength.", `<input type="range" min="1320" max="3190" step="10" value="${b.elo}" data-in="elo" aria-label="Strength"><span class="val" id="mbElo">${eloTxt}</span>`) +
          field("Style", { normal: "Plays Stockfish's best move.", brilliant: "Hunts for sound sacrifices, like Mr. Brilliant, and avoids trades.", defensive: "Squeezes, like Boa: the safest of the near-best moves.",
                           attacker: "Goes for the king, like Hawk: pieces toward it, open lines, checks.", grinder: "Trades down and grinds endgames, like Glacier.",
                           swindler: "Sets traps when worse, like Fox.", gambiteer: "Plays gambits and open, fast development, like Corsair.", fortress: "Builds walls and plays for the draw, like Bastion." }[b.style],
            chips("style", STYLES)) +
          field("Thinking time", "Seconds per move without a clock. With a clock it manages its own time.", `<input type="range" min="0.1" max="10" step="0.1" value="${b.think}" data-in="think" aria-label="Thinking time"><span class="val" id="mbThink">${(+b.think).toFixed(1)} s</span>`)
        : field("Strength", NET[2], `<input type="range" min="1" max="${NET[3]}" step="1" value="${b.strength}" data-in="strength" aria-label="Strength"><span class="val" id="mbStr">like ${TAB_NAMES[b.strength - 1]}</span>`)) +
      field("Openings", b.book.length ? `${b.book.length} chosen. It plays these lines move by move while the game follows one of them.` : "None chosen: it finds its own moves from the first one.",
        `<div class="mb-book"><div class="chips"><button data-mb="bookall">All</button><button data-mb="booknone">None</button></div>` +
        `<div class="fams">` + [...book.entries()].map(([f, os]) => `<div class="fam"><b>${esc(f)}</b>${os.map(o => `<button class="chip${b.book.includes(o.name) ? " on" : ""}" data-book="${esc(o.name)}" title="${esc(o.name)}">${esc(o.name.includes(":") ? o.name.split(":")[1].trim() : o.name.includes(",") ? o.name.split(",").slice(1).join(",").trim() : o.name)}</button>`).join("")}</div>`).join("") + `</div></div>`) +
      field("Personality", "How it talks during a game.", chips("voice", VOICES.map(v => [v[0], v[1]]))) +
      field("Chat", "", chips("chatty", [[0, "Silent"], [1, "Now and then"], [2, "Chatty"]])) +
      field("Draw offers", "", chips("draws", [["never", "Never accepts"], ["worse", "Only when worse"], ["level", "When level"], ["easy", "Accepts easily"]])) +
      field("About", "Shown when you pick it.", `<textarea id="mbBio" maxlength="220" placeholder="A line about your bot">${esc(b.bio)}</textarea>`) +
      `<div class="mb-foot"><button class="btn" data-mb="cancel">Cancel</button><button class="btn" data-mb="save">Save</button><button class="btn primary" data-mb="saveplay">Save and play</button></div></div>`;
  }
  // keep the typed name and bio when the editor redraws
  function grab() { const n = $("#mbName"), bio = $("#mbBio"); if (n) edit.name = n.value; if (bio) edit.bio = bio.value; }
  function save() {
    grab();
    const b = { ...edit, name: (edit.name || "").trim().slice(0, 24) || "My bot", bio: (edit.bio || "").trim().slice(0, 220) };
    const list = T.bots();
    if (b.slot == null) { b.slot = nextSlot(); list.push(b); } else { const i = list.findIndex(x => x.slot === b.slot); if (i >= 0) list[i] = b; else list.push(b); }
    T.setBots(list);
    return b;
  }
  function play(slot) {
    const lvl = T.BOT_BASE + slot;
    T.S.level = lvl; T.save(); sheet.close();
    T.newGame({ level: lvl, color: T.S.color, tc: T.S.tc });
  }
  sheet.body.addEventListener("click", e => {
    const t = e.target.closest("[data-mb],[data-f],[data-book]"); if (!t) return;
    if (t.dataset.book) { grab(); const n = t.dataset.book, i = edit.book.indexOf(n); if (i >= 0) edit.book.splice(i, 1); else edit.book.push(n); paintEdit(); return; }
    if (t.dataset.f) {
      grab(); const k = t.dataset.f, v = t.dataset.v;
      edit[k] = ["chatty"].includes(k) ? +v : v;
      paintEdit(); return;
    }
    const a = t.dataset.mb, slot = +t.dataset.s;
    if (a === "new") { edit = blank(); paintEdit(); }
    else if (a === "edit") { edit = JSON.parse(JSON.stringify(T.bots().find(b => b.slot === slot))); edit.book = edit.book || []; paintEdit(); }
    else if (a === "copy") { const b = JSON.parse(JSON.stringify(T.bots().find(x => x.slot === slot))); b.slot = nextSlot(); b.name = (b.name + " 2").slice(0, 24); T.setBots(T.bots().concat(b)); paintList(); }
    else if (a === "del") { delAsk = slot; paintList(); }
    else if (a === "delno") { delAsk = null; paintList(); }
    else if (a === "delyes") { T.setBots(T.bots().filter(b => b.slot !== slot)); delAsk = null; paintList(); T.toast("Bot deleted", 1400); }
    else if (a === "play") play(slot);
    else if (a === "cancel") { edit = null; paintList(); }
    else if (a === "save") { const b = save(); edit = null; paintList(); T.toast(`${b.name} saved`, 1400); }
    else if (a === "saveplay") { const b = save(); edit = null; play(b.slot); }
    else if (a === "bookall") { grab(); edit.book = T.openings().map(o => o.name); paintEdit(); }
    else if (a === "booknone") { grab(); edit.book = []; paintEdit(); }
  });
  sheet.body.addEventListener("input", e => {
    const k = e.target.dataset.in; if (!k || !edit) return;
    edit[k] = +e.target.value;
    if (k === "elo") $("#mbElo").textContent = edit.elo >= 3190 ? "Full strength" : `About ${edit.elo}`;
    else if (k === "think") $("#mbThink").textContent = edit.think.toFixed(1) + " s";
    else if (k === "strength") $("#mbStr").textContent = "like " + TAB_NAMES[edit.strength - 1];
    else if (k === "hue") { const top = $(".mb-top .bav"); if (top) top.style.setProperty("--h", edit.hue); }
  });
  sheet.body.addEventListener("change", e => { if (e.target.dataset.in && edit) { grab(); paintEdit(); } });
  sheet.body.addEventListener("input", e => { if (e.target.id === "mbName" && edit) { edit.name = e.target.value; const sub = $(".mb-top .bav"); if (sub && edit.icon === "letter") sub.textContent = (edit.name || "?")[0]; } });

  function open() { edit = null; delAsk = null; paintList(); sheet.open(); }
  T.hub.add({ order: 25, title: "Your bots", desc: "Make an opponent: strength, style, openings", open,
    icon: '<svg viewBox="0 0 24 24"><rect x="5" y="8" width="14" height="11" rx="3"/><path d="M12 8V5M9 13h.01M15 13h.01M9.5 16.5h5"/><circle cx="12" cy="4" r="1"/></svg>',
    sub: () => { const n = T.bots().length; return n ? `${n} bot${n === 1 ? "" : "s"}` : ""; } });
  T.myBots = { open };
})();
