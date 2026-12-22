/* The Sound studio: every board sound, shaped as you like (Settings → Sound → Open the Sound studio, or Menu).

   What it keeps is S.sx (read by app.js's sound()): a volume for each sound, the pitch, how different
   each take is, the tone, how much a heavier piece weighs in the sound, moves placed left to right across
   the board in stereo, the opponent's moves (quieter, higher or lower, or on another board set), a room for
   the board, a small bell on check, a clock that ticks every second of your low time, and the piano
   flourishes (or synthesised chimes, or none). Presets, and your own saved ones (S.sxPresets). */
(() => {
  "use strict";
  const T = window.Tabula; if (!T || !T.makeSheet) return;
  const S = T.S;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const X = () => { if (!S.sx || typeof S.sx !== "object") S.sx = {}; return S.sx; };
  const num = (k, d, lo, hi) => { const v = X()[k]; return v == null || v === "" || isNaN(+v) ? d : clamp(+v, lo, hi); };
  const vol = k => (X().vol && X().vol[k] != null ? clamp(+X().vol[k], 0, 200) : 100);
  const save = () => T.save();

  const SETS = [["board", "Wooden board", "Weighted wooden pieces on a wooden board"], ["tourn", "Tournament set", "Plastic pieces on a roll-up vinyl board"],
                ["marble", "Marble", "Stone pieces on a stone board, a short ring"], ["classic", "Classic", "Crisp synthesised clicks"],
                ["soft", "Soft", "Muted and round"], ["arcade", "Arcade", "Square-wave blips"], ["silent", "Silent", "No sounds at all"]];
  const EVENTS = [["move", "Move"], ["capture", "Capture"], ["castle", "Castling"], ["check", "Check"], ["promote", "Promotion"], ["premove", "Premove"],
                  ["illegal", "Illegal move"], ["low", "Low time"], ["start", "Game start"], ["end", "Game end"], ["brilliant", "Brilliant move"],
                  ["great", "Great move"], ["notify", "Notifications"]];
  const PRESETS = [
    ["club", "Club", "The wooden board as it comes", { soundPack: "board", sx: {} }],
    ["hall", "Tournament hall", "Plastic set in a big quiet hall; the opponent across the table", { soundPack: "tourn", sx: { room: "hall", roomAmt: 30, them: 80, pan: 40 } }],
    ["blitz", "Blitz", "Snappy and bright, the clock ticking, no flourishes", { soundPack: "board", sx: { ticks: true, pitch: 1, vary: 60, tone: 25, fanfare: "off", vol: { premove: 130 } } }],
    ["night", "Quiet night", "Soft and dark, the opponent further away", { soundPack: "board", sx: { tone: -50, room: "room", roomAmt: 20, them: 65, vary: 80, vol: { illegal: 60, low: 70, capture: 85 } } }],
    ["palace", "Marble palace", "Stone in a cathedral, wide, heavy pieces", { soundPack: "marble", sx: { room: "cathedral", roomAmt: 35, pan: 60, weight: 50, checkBell: true } }],
    ["heavy", "Heavy pieces", "Queens thud, pawns tap", { soundPack: "board", sx: { weight: 100, pitch: -1.5, tone: -15 } }],
  ];
  const same = (a, b) => JSON.stringify(a || {}) === JSON.stringify(b || {});
  const isPreset = p => (S.soundPack || "board") === p.soundPack && same(norm(X()), norm(p.sx));
  // a settings object without its empty parts, keys in order (to compare)
  function norm(o) {
    const r = {};
    Object.keys(o || {}).sort().forEach(k => {
      if (k === "vol") { const v = {}; Object.keys(o.vol || {}).sort().forEach(e => { if (+o.vol[e] !== 100) v[e] = +o.vol[e]; }); if (Object.keys(v).length) r.vol = v; }
      else if (o[k] != null && o[k] !== "") r[k] = o[k];
    });
    return r;
  }

  const sheet = T.makeSheet("soundStudio", "Sound studio", "wide mz-studio-sheet");
  const seg = (k, cur, opts, label) => `<div class="mz-seg" role="group" aria-label="${esc(label)}">${opts.map(([v, l]) =>
    `<button data-sx="${k}" data-v="${v}" class="${String(cur) === String(v) ? "on" : ""}" aria-pressed="${String(cur) === String(v)}">${esc(l)}</button>`).join("")}</div>`;
  const slider = (k, label, min, max, step, val, text) => `<label class="mz-vol"><span>${label}</span><input type="range" min="${min}" max="${max}" step="${step}" value="${val}" data-sx="${k}" aria-label="${esc(label)}"><output>${esc(text)}</output></label>`;
  const check = (k, label, on) => `<label class="mz-check"><input type="checkbox" data-sx="${k}"${on ? " checked" : ""}> ${label}</label>`;
  const FMT = {
    volume: v => `${v}%`, them: v => `${v}%`, vary: v => (+v === 0 ? "always the same" : `${v}%`), weight: v => (+v === 0 ? "off" : `${v}%`), pan: v => (+v === 0 ? "centre" : `${v}%`),
    roomAmt: v => `${v}%`, pitch: v => (+v === 0 ? "as recorded" : `${+v > 0 ? "+" : ""}${v} st`), themPitch: v => (+v === 0 ? "the same" : `${+v > 0 ? "+" : ""}${v} st`),
    tone: v => (+v === 0 ? "as recorded" : +v > 0 ? `brighter ${v}` : `darker ${-v}`),
  };
  const sampled = () => ["board", "tourn", "marble"].includes(S.soundPack || "board");

  function paint() {
    if (sheet.wrap.hidden) return;
    const x = X(), mine = Array.isArray(S.sxPresets) ? S.sxPresets : [];
    const pack = S.soundPack || "board";
    const html = `<div class="ms-grid">` +
      // presets
      `<section class="ms-card ms-wide"><h3>Presets</h3><div class="ms-instr ms-presets">${PRESETS.map(([id, name, desc, p]) =>
        `<button data-sx="preset" data-v="${id}" class="${isPreset(p) ? "on" : ""}" aria-pressed="${isPreset(p)}"><b>${name}</b><span>${desc}</span></button>`).join("")}</div>` +
      `<h4>Your presets</h4>` +
      (mine.length ? `<div class="ms-mine">${mine.map((p, i) => `<span class="ms-chipbtn${isPreset(p) ? " on" : ""}"><button data-sx="mine" data-v="${i}">${esc(p.name)}</button><button data-sx="unmine" data-v="${i}" aria-label="Delete ${esc(p.name)}">×</button></span>`).join("")}</div>`
        : `<p class="ms-help">None yet. Shape the sounds below and save them here.</p>`) +
      `<div class="ms-save"><input type="text" maxlength="24" placeholder="Name these sounds" data-sx="pname" aria-label="Preset name"><button class="btn" data-sx="psave">Save as a preset</button></div></section>` +
      // the board
      `<section class="ms-card"><h3>The board</h3>` + check("sound", "Sounds on", S.sound !== false) +
      slider("volume", "Volume", 0, 100, 1, +S.volume || 0, FMT.volume(+S.volume || 0)) +
      `<div class="ms-instr">${SETS.map(([v, l, d]) => `<button data-sx="pack" data-v="${v}" class="${pack === v ? "on" : ""}" aria-pressed="${pack === v}"><b>${l}</b><span>${d}</span></button>`).join("")}</div>` +
      `<button class="btn ghost" data-sx="demo">Hear a few moves</button></section>` +
      // every sound
      `<section class="ms-card"><h3>Every sound</h3><div class="sx-table">${EVENTS.map(([k, l]) =>
        `<div class="sx-row"><label class="mz-check"><input type="checkbox" data-sx="on" data-k="${k}"${S.snd && S.snd[k] === false ? "" : " checked"}> ${l}</label>` +
        `<input type="range" min="0" max="200" step="5" value="${vol(k)}" data-sx="vol" data-k="${k}" aria-label="${esc(l)} volume"><output>${vol(k)}%</output>` +
        `<button class="sx-play" data-sx="play" data-v="${k}" aria-label="Play ${esc(l)}">▶</button></div>`).join("")}</div></section>` +
      // character
      `<section class="ms-card"><h3>Character</h3>` +
      slider("pitch", "Pitch", -6, 6, 0.5, num("pitch", 0, -6, 6), FMT.pitch(num("pitch", 0, -6, 6))) +
      slider("tone", "Tone", -100, 100, 5, num("tone", 0, -100, 100), FMT.tone(num("tone", 0, -100, 100))) +
      slider("vary", "Variety", 0, 200, 5, num("vary", 100, 0, 200), FMT.vary(num("vary", 100, 0, 200))) +
      slider("weight", "Piece weight", 0, 100, 5, num("weight", 0, 0, 100), FMT.weight(num("weight", 0, 0, 100))) +
      slider("pan", "Stereo", 0, 100, 5, num("pan", 0, 0, 100), FMT.pan(num("pan", 0, 0, 100))) +
      `<p class="ms-help">Variety: how different each take of a sound is (0 plays the same one every time). Piece weight: a queen lands low and heavy, a pawn light and higher. Stereo: a move on the a-file comes from the left, the h-file from the right, as you sit.</p>` +
      (sampled() ? "" : `<p class="ms-help">The synthesised packs take the volumes and the opponent's volume; pitch, tone, variety, weight, stereo and the room are for the real boards.</p>`) + `</section>` +
      // opponent
      `<section class="ms-card"><h3>Your opponent's moves</h3>` +
      slider("them", "Volume", 0, 150, 5, num("them", 100, 0, 150), FMT.them(num("them", 100, 0, 150))) +
      slider("themPitch", "Pitch", -4, 4, 0.5, num("themPitch", 0, -4, 4), FMT.themPitch(num("themPitch", 0, -4, 4))) +
      `<h4>Their board</h4>` + seg("themSet", ["board", "tourn", "marble"].includes(x.themSet) ? x.themSet : "same", [["same", "The same"], ["board", "Wood"], ["tourn", "Plastic"], ["marble", "Marble"]], "Their board") +
      `<p class="ms-help">Quieter, higher or on another set, so you can tell their moves from yours without looking. When bots play each other, white is yours.</p></section>` +
      // room
      `<section class="ms-card"><h3>Room</h3>` + seg("room", ["room", "hall", "cathedral"].includes(x.room) ? x.room : "dry", [["dry", "Dry"], ["room", "Room"], ["hall", "Hall"], ["cathedral", "Cathedral"]], "Room") +
      slider("roomAmt", "Amount", 0, 100, 5, num("roomAmt", 40, 0, 100), FMT.roomAmt(num("roomAmt", 40, 0, 100))) +
      `<p class="ms-help">The space the board is in: a small room, a tournament hall, a cathedral. The music has its own room in the Music studio.</p></section>` +
      // extras
      `<section class="ms-card"><h3>Check, clock and flourishes</h3>` +
      check("checkBell", "A small bell on check, over the knock", !!x.checkBell) +
      `<h4>Low-time warning</h4>` + seg("lowTime", String(+S.lowTime || 0), [["0", "Off"], ["5", "5 s"], ["10", "10 s"], ["20", "20 s"], ["30", "30 s"], ["60", "1 min"]], "Low-time warning") +
      check("ticks", "Then tick every second until you move", !!x.ticks) +
      `<h4>Brilliant moves, promotion, start and end</h4>` + seg("fanfare", ["synth", "off"].includes(x.fanfare) ? x.fanfare : "piano", [["piano", "Piano"], ["synth", "Chimes"], ["off", "None"]], "Flourishes") +
      `</section>` +
      `</div><footer class="ms-foot"><button class="btn ghost" data-sx="reset">Back to the defaults</button></footer>`;
    if (sheet.body._h !== html) {
      const box = sheet.body.querySelector("[data-sx=pname]"), typed = box ? box.value : "", focused = document.activeElement === box;
      sheet.body._h = html; sheet.body.innerHTML = html;
      const b2 = sheet.body.querySelector("[data-sx=pname]"); if (b2) { b2.value = typed; if (focused) b2.focus(); }
    }
  }
  function open() { sheet.open(); sheet.body._h = ""; paint(); }

  // a few moves to hear it all: yours and theirs, across the board, a capture, castling, check, a promotion
  const DEMO = [["move", { mine: true, sq: "e4", piece: "p" }], ["move", { mine: false, sq: "e5", piece: "p" }], ["move", { mine: true, sq: "f3", piece: "n" }],
                ["move", { mine: false, sq: "c6", piece: "n" }], ["capture", { mine: true, sq: "b5", piece: "b" }], ["castle", { mine: false, sq: "g8", piece: "k" }],
                ["move", { mine: true, sq: "a4", piece: "r" }], ["move", { mine: false, sq: "h5", piece: "q" }], ["check", { mine: true, sq: "h7", piece: "q" }],
                ["promote", { mine: false, sq: "a1", piece: "p" }]];
  let demoT = [];
  function demo() { demoT.forEach(clearTimeout); demoT = DEMO.map(([k, info], i) => setTimeout(() => T.sound(k, true, info), 120 + i * 520)); }
  function apply(p) {
    S.soundPack = p.soundPack || "board"; S.sx = JSON.parse(JSON.stringify(p.sx || {})); save();
    if (T.apply && T.apply.sound) try { T.apply.sound(); } catch (e) { /* none */ }
    T.sound("move", true, { mine: true, sq: "e4", piece: "p" });
  }
  function savePreset() {
    const box = sheet.body.querySelector("[data-sx=pname]");
    const name = ((box && box.value) || "").trim().slice(0, 24) || `My sounds ${((S.sxPresets || []).length || 0) + 1}`;
    const L = (Array.isArray(S.sxPresets) ? S.sxPresets : []).filter(p => p.name !== name);
    L.push({ name, soundPack: S.soundPack || "board", sx: JSON.parse(JSON.stringify(norm(X()))) });
    S.sxPresets = L.slice(-8); save();
    if (box) box.value = "";
    T.toast && T.toast(`Saved ${name}`, 1400);
  }
  sheet.body.addEventListener("click", e => {
    const t = e.target.closest("[data-sx]"); if (!t || t.tagName === "INPUT") return;
    const k = t.dataset.sx, v = t.dataset.v, x = X();
    switch (k) {
      case "preset": { const p = PRESETS.find(q => q[0] === v); if (p) { apply(p[3]); T.toast && T.toast(p[1], 1100); } break; }
      case "mine": { const p = (S.sxPresets || [])[+v]; if (p) { apply(p); T.toast && T.toast(p.name, 1100); } break; }
      case "unmine": { const L = (S.sxPresets || []).slice(), p = L.splice(+v, 1)[0]; S.sxPresets = L; save(); if (p && T.toast) T.toast(`Deleted ${p.name}`, 1300); break; }
      case "psave": savePreset(); break;
      case "pack": S.soundPack = v; save(); T.sound("move", true, { mine: true, sq: "e4", piece: "p" }); break;
      case "play": T.sound(v, true, { mine: true, sq: "d4", piece: "n" }); return;
      case "demo": demo(); return;
      case "themSet": if (v === "same") delete x.themSet; else x.themSet = v; save(); T.sound("move", true, { mine: false, sq: "e5", piece: "p" }); break;
      case "room": if (v === "dry") delete x.room; else x.room = v; save(); T.sound("capture", true, { mine: true, sq: "d5", piece: "n" }); break;
      case "lowTime": S.lowTime = +v; save(); break;
      case "fanfare": if (v === "piano") delete x.fanfare; else x.fanfare = v; save(); T.sound("great", true); break;
      case "reset": S.soundPack = "board"; S.sx = {}; S.lowTime = 10; EVENTS.forEach(([e]) => { if (S.snd) S.snd[e] = true; }); save(); T.sound("move", true); break;
    }
    sheet.body._h = ""; paint();
  });
  let previewT = 0;
  sheet.body.addEventListener("input", e => {
    const t = e.target, k = t.dataset.sx, out = t.nextElementSibling; if (!k || t.type !== "range") return;
    const v = +t.value, x = X();
    if (k === "vol") { x.vol = x.vol || {}; x.vol[t.dataset.k] = v; if (out) out.textContent = `${v}%`; }
    else if (k === "volume") { S.volume = v; if (out) out.textContent = FMT.volume(v); }
    else { x[k] = v; if (out && FMT[k]) out.textContent = FMT[k](v); }
    // hear it as it changes (at most a few times a second)
    clearTimeout(previewT);
    previewT = setTimeout(() => {
      if (k === "vol") T.sound(t.dataset.k, true, { mine: true, sq: "d4", piece: "n" });
      else if (k === "them" || k === "themPitch") T.sound("move", true, { mine: false, sq: "e5", piece: "p" });
      else if (k === "pan") { T.sound("move", true, { mine: true, sq: "a4", piece: "r" }); setTimeout(() => T.sound("move", true, { mine: true, sq: "h5", piece: "r" }), 380); }
      else if (k === "weight") { T.sound("move", true, { mine: true, sq: "e4", piece: "p" }); setTimeout(() => T.sound("move", true, { mine: true, sq: "d1", piece: "q" }), 380); }
      else T.sound(k === "roomAmt" ? "capture" : "move", true, { mine: true, sq: "e4", piece: "n" });
    }, 160);
  });
  sheet.body.addEventListener("change", e => {
    const t = e.target, k = t.dataset.sx; if (!k || t.type === "text") return;      // the preset name: nothing to save until Save
    const x = X();
    if (t.type === "checkbox") {
      if (k === "on") { S.snd = S.snd || {}; S.snd[t.dataset.k] = t.checked; if (t.checked) T.sound(t.dataset.k, true); }
      else if (k === "sound") S.sound = t.checked;
      else if (t.checked) x[k] = true; else delete x[k];
      if (k === "checkBell" && t.checked) T.sound("check", true, { mine: true, sq: "e7", piece: "q" });
    }
    save(); sheet.body._h = ""; paint();
  });
  sheet.body.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.dataset && e.target.dataset.sx === "pname") { e.preventDefault(); savePreset(); sheet.body._h = ""; paint(); } });

  T.soundStudio = { open };
  T.hub && T.hub.add && T.hub.add({ order: 57, title: "Sound studio", desc: "Move sounds: board, every sound, opponent, room, clock", open,
    icon: '<svg viewBox="0 0 24 24"><path d="M4 10v4h4l5 4V6L8 10z"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/></svg>' });
})();
