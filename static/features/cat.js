/* Tabby, the cat: her settings. She is the signature bot at LEVELS[22] (engine/cat.py on the server).
   Everything here is stored in S.cat and sent with each of her moves: her name, the rating she pretends
   to be (her disguise), how far ahead she must be before she plays with you, how much she may give up
   on one of those moves, whether she trades down when ahead, whether she takes a forced mate at once,
   and how she talks. The strip at the top shows what she does at each score, and moves with the settings. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const { $, esc, S, LEVELS } = T;
  const LVL = 22, ALARM = 42;
  const DEF = { name: "Tabby", disguise: 1500, margin: 72, give: 4, grind: 0.6, pounce: true, tone: "sinister" };
  const cfg = () => ({ ...DEF, ...(S.cat || {}) });
  const sheet = T.makeSheet("catSheet", "Tabby", "dash sig-cat");

  const zoneCopy = c => [
    { from: 0, to: ALARM, cls: "z-sf", title: "Stockfish's move", text: "Behind or close to it: no games, every move full strength." },
    { from: ALARM, to: c.margin, cls: "z-hu", title: "The most human good move", text: `Of the moves as good as Stockfish's, the one a ${c.disguise} player would most likely pick.` },
    { from: c.margin, to: 100, cls: "z-toy", title: "Plays with you", text: `Moves a ${c.disguise} player might make, each costing at most ${c.give} points, and never below ${c.margin}%.` },
  ];
  const giveWord = g => g <= 1.5 ? "Tiny" : g <= 3 ? "Small" : g <= 5 ? "Moderate" : "Bold";
  const marginWord = m => m < 64 ? "a small edge" : m < 78 ? "clearly ahead" : m < 88 ? "far ahead" : "completely winning";
  const grindWord = g => g < 0.15 ? "None" : g < 0.75 ? "Some" : "Lots";

  function strip(c) {
    const z = zoneCopy(c);
    return `<div class="cat-strip" role="img" aria-label="What ${esc(c.name)} does at each of her winning chances">` +
      `<div class="cs-bar">${z.map(x => `<i class="${x.cls}" style="flex:${x.to - x.from}"></i>`).join("")}<b class="cs-mark" style="left:${c.margin}%"></b></div>` +
      `<div class="cs-scale"><span style="left:0">0%</span><span style="left:${ALARM}%">${ALARM}%</span><span style="left:${c.margin}%">${c.margin}%</span><span style="left:100%">100%</span></div>` +
      `<div class="cs-keys">${z.map(x => `<div class="cs-key ${x.cls}"><b>${x.title}</b><span>${esc(x.text)}</span></div>`).join("")}</div>` +
      `<p class="cs-note">Her winning chances, by Stockfish. Toying never takes her more than ${(2 * c.give).toFixed(c.give % 0.5 ? 1 : 0)} points below the best lead she has had in the game, and if her chances drop by 3 points between two of her moves she stops until the lead is back.</p></div>`;
  }
  const row = (label, help, ctl, id) => `<div class="sg-row"${id ? ` id="${id}"` : ""}><div class="sg-l"><b>${label}</b>${help ? `<span>${help}</span>` : ""}</div><div class="sg-c">${ctl}</div></div>`;
  const seg = (k, opts, cur) => `<div class="seg sg-seg" role="group">${opts.map(([v, l]) => `<button data-k="${k}" data-v="${v}" class="${String(cur) === String(v) ? "on" : ""}" aria-pressed="${String(cur) === String(v)}">${l}</button>`).join("")}</div>`;

  function paint() {
    const c = cfg(), L = LEVELS[LVL];
    sheet.title.textContent = c.name;
    sheet.body.innerHTML =
      `<header class="sg-hero">${T.botAvatar(L)}<div class="sg-id"><label class="sg-name"><span class="vh">Name</span><input id="catName" maxlength="18" value="${esc(c.name)}" spellcheck="false" autocomplete="off"></label>` +
      `<p>Plays like a ${c.disguise}. Wins like Stockfish. Her picker card says “${c.disguise}?”, and that's all your opponent sees.</p></div>` +
      `<div class="sg-acts"><button class="btn primary" data-a="play">Play ${esc(c.name)}</button></div></header>` +
      strip(c) +
      `<div class="sg-grid">` +
      row("Her disguise", "The rating whose moves she copies (Maia's network for that rating).",
        `<input type="range" min="1100" max="1900" step="100" value="${c.disguise}" data-k="disguise" aria-label="Disguise rating"><output>${c.disguise}</output>`) +
      row("When she starts playing", `Her winning chances before she toys with you: ${marginWord(c.margin)}.`,
        `<input type="range" min="60" max="90" step="1" value="${c.margin}" data-k="margin" aria-label="Margin"><output>${c.margin}%</output>`) +
      row("What she risks on a toy move", "The most one of those moves may cost, in points of winning chances.",
        `<input type="range" min="1" max="8" step="0.5" value="${c.give}" data-k="give" aria-label="Risk per move"><output>${giveWord(c.give)} · ${c.give}</output>`) +
      row("Trading down when ahead", "How much she prefers trades on the way to a won endgame.",
        seg("grind", [[0, "None"], [0.6, "Some"], [1, "Lots"]], c.grind < 0.15 ? 0 : c.grind < 0.75 ? 0.6 : 1)) +
      row("Forced mates", "Take a forced mate of up to seven moves at once, or keep playing.",
        seg("pounce", [[true, "Pounce"], [false, "Keep playing"]], c.pounce)) +
      row("How she talks", "Sweet the whole game, or sweet until she's winning.",
        seg("tone", [["sweet", "Sweet"], ["sinister", "Sweet, then sinister"], ["silent", "Silent"]], c.tone)) +
      `</div>` +
      `<footer class="sg-foot"><button class="btn ghost" data-a="reset">Back to her defaults</button><span class="sg-saved" id="catSaved" aria-live="polite"></span></footer>`;
  }
  function changed(note) {
    T.save(); T.refreshSignature(); T.renderHero();
    const el = $("#catSaved"); if (el) { el.textContent = note || "Saved"; clearTimeout(changed.t); changed.t = setTimeout(() => { if (el.isConnected) el.textContent = ""; }, 1400); }
  }
  function set(k, v) { S.cat = { ...cfg(), [k]: v }; }

  sheet.body.addEventListener("input", e => {
    const k = e.target.dataset.k;
    if (e.target.id === "catName") { set("name", e.target.value.slice(0, 18)); T.refreshSignature(); sheet.title.textContent = cfg().name || "Tabby"; return; }
    if (!k) return;
    set(k, +e.target.value);
    const c = cfg(), out = e.target.nextElementSibling;
    if (out) out.textContent = k === "margin" ? `${c.margin}%` : k === "give" ? `${giveWord(c.give)} · ${c.give}` : String(c[k]);
    const old = $(".cat-strip", sheet.body); if (old) old.outerHTML = strip(c);
    if (k === "margin") $(".sg-row:nth-child(2) .sg-l span", sheet.body).textContent = `Her winning chances before she toys with you: ${marginWord(c.margin)}.`;
  });
  sheet.body.addEventListener("change", e => {
    if (e.target.id === "catName") { if (!cfg().name.trim()) set("name", DEF.name); changed(); paint(); return; }
    if (e.target.dataset.k) { changed(); paint(); }
  });
  sheet.body.addEventListener("click", e => {
    const b = e.target.closest("[data-k],[data-a]"); if (!b || b.tagName === "INPUT") return;
    if (b.dataset.a === "play") { S.level = LVL; T.save(); sheet.close(); T.newGame({ level: LVL, color: S.color, tc: S.tc }); return; }
    if (b.dataset.a === "reset") { S.cat = { ...DEF }; changed("Back to defaults"); paint(); return; }
    const k = b.dataset.k, raw = b.dataset.v;
    set(k, raw === "true" ? true : raw === "false" ? false : isNaN(+raw) ? raw : +raw);
    changed(); paint();
  });

  function open() { paint(); sheet.open(); }
  T.heroAction(LVL, "Customise", open);
  T.hub.add({ order: 23, title: "Tabby", desc: "The cat: plays like a club player, wins like Stockfish", open,
    icon: '<svg viewBox="0 0 24 24"><path d="M4 4.5 8.4 8a9 9 0 0 1 7.2 0L20 4.5l.7 6.6c.5 1.1.8 2.4.8 3.7 0 4.2-4.2 6.7-9.5 6.7S2.5 19 2.5 14.8c0-1.3.3-2.6.8-3.7z"/><path d="M8.6 14.2v1.6M15.4 14.2v1.6"/></svg>',
    sub: () => { const c = cfg(); return `${c.name} · disguised as ${c.disguise}`; } });
  T.cat = { open, cfg };
})();
