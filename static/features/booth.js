/* The commentary booth, on the board page.
   Every move of a game here (yours, a bot's, a tournament round, Watch) goes to the server's booth
   (engine/booth.py), which gives back what Sam (the plans) and Riley (the reactions) would say. The lines are shown
   in a small strip, can be read aloud, and are also what the big screen (/tv) shows and speaks. */
(() => {
  "use strict";
  const T = window.Tabula, S = T.S, $ = T.$;
  const BV = () => window.BoothVoice;
  let gid = "", sent = new Set(), timers = {}, shown = [], hideAt = 0;
  let nextK = 0;                     // the next move to post: moves go to the booth strictly in order
  const ready = new Set();           // moves that may go (a bot's at once, yours once labelled or after a short wait)

  const names = c => {
    const st = T.state();
    const n = T.playerName(c);
    return n === "You" ? (S.playerName || "You") : n;
  };
  const mode = () => T.state().mode;
  const wanted = () => (S.booth || "games") !== "off" && (mode() === "play" || mode() === "watch");
  let askUntil = 0;                                    // after the Ask button: the strip shows wherever you are
  const visible = () => (wanted() && (S.booth === "always" || mode() === "watch" || (T.inTour && T.inTour()))) || Date.now() < askUntil;
  // each post is given up after a few seconds: a busy server must not leave the booth answering moves that are
  // long gone (and the order is kept by allow() below, which never lets a move go before the one it answers)
  const post = body => {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 6000);
    return fetch("/api/booth/event", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, talk: S.boothTalk || "normal" }), signal: ctl.signal })
      .then(r => r.json()).catch(() => null).finally(() => clearTimeout(t));
  };

  // ---------------------------------------------------------------- staying current
  // How far behind the game a line may be and still be said, by how much it matters (small talk, an event, a big
  // moment), and how old in seconds. Settings, Commentary: Keep up with the game.
  const LAG = { strict: [0, 1, 2], normal: [1, 2, 4], relaxed: [2, 4, 8] };
  const AGE = { strict: 5, normal: 9, relaxed: 18 };
  const LAG_AI = { strict: [1, 2, 4], normal: [3, 5, 10], relaxed: [5, 8, 14] };       // the champion needs a few seconds to write
  const lagOf = l => ((l.who === "champ" ? LAG_AI : LAG)[S.boothLag] || (l.who === "champ" ? LAG_AI : LAG).normal)[Math.min(2, l.pri || 0)];
  function fresh(l) {
    if (l.gid && l.gid !== gid) return false;
    return T.state().hist.length - (l.ply || 0) <= lagOf(l);
  }
  function tune() {
    const B = BV(); if (!B) return;
    B.fresh = fresh; B.maxAge = AGE[S.boothLag] || 9;
    B.rate(S.boothRate || 1); B.volume((S.boothVolume ?? 100) / 100);
  }
  tune();

  // ---------------------------------------------------------------- the strip
  const strip = document.createElement("div");
  strip.id = "boothStrip"; strip.className = "booth-strip"; strip.hidden = true;
  strip.innerHTML = `<div class="bs-head"><span class="bs-t">Commentary</span>
      <button class="bs-voice" title="Read the commentary aloud" aria-pressed="false" aria-label="Read aloud"></button>
      <button class="bs-x" title="Hide" aria-label="Hide the commentary">×</button></div><div class="bs-lines"></div>`;
  document.body.appendChild(strip);
  const linesEl = $(".bs-lines", strip), voiceBtn = $(".bs-voice", strip);
  const ICON_ON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>';
  const ICON_OFF = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9z"/><path d="M17 9l5 6M22 9l-5 6"/></svg>';
  function paintVoice() { const on = !!S.boothVoice && BV() && BV().enabled; voiceBtn.innerHTML = on ? ICON_ON : ICON_OFF; voiceBtn.setAttribute("aria-pressed", on ? "true" : "false"); }
  // where it lives: in the side panel's Game tab, under the game's status (the default), or floating over the page
  const docked = () => S.boothDock !== "float";
  function place() {
    const want = docked(), sc = document.querySelector('.tab[data-tab="game"] .statuscard');
    strip.classList.toggle("docked", want && !!sc);
    if (want && sc) { if (strip.parentNode !== sc.parentNode || strip.previousElementSibling !== sc) sc.after(strip); strip.style.left = strip.style.top = strip.style.bottom = ""; }
    else if (strip.parentNode !== document.body) {
      document.body.appendChild(strip);
      if (S.boothPos) { strip.style.left = S.boothPos[0] + "px"; strip.style.top = S.boothPos[1] + "px"; strip.style.bottom = "auto"; }
    }
    $(".bs-x", strip).title = docked() ? (S.boothFold ? "Show the lines" : "Fold") : "Hide";
    $(".bs-x", strip).textContent = docked() ? (S.boothFold ? "+" : "\u2212") : "\u00d7";
  }
  function paint() {
    place();
    const dk = strip.classList.contains("docked");
    // docked, it stays in its place through the game (folded if you like); floating, it shows while there is something to read
    const show = visible() && (dk || (shown.length > 0 && Date.now() > hideAt));
    strip.hidden = !show;
    if (!show) return;
    strip.classList.toggle("folded", dk && !!S.boothFold);
    const n = Math.max(1, Math.min(6, +S.boothLines || 3));
    linesEl.innerHTML = shown.length ? shown.slice(-n).map(l => `<p class="bs-l ${l.who}"><b>${T.esc(l.who === "champ" ? (l.name || "The Champion") : l.who === "sam" ? "Sam" : "Riley")}</b><span>${T.esc(l.text)}</span></p>`).join("")
      : `<p class="bs-empty">${T.esc(S.boothBrain === "ai" || !S.boothBrain ? "The champion is watching. Remarks come as the game goes; press C to ask." : "Sam and Riley are watching.")}</p>`;
    if (dk && !S.boothFold) linesEl.scrollTop = linesEl.scrollHeight;
    paintVoice();
  }
  voiceBtn.addEventListener("click", () => {
    S.boothVoice = !S.boothVoice; T.save(); T.emit("settings");
    if (S.boothVoice) { if (!BV() || !BV().supported) { T.toast("This browser can't read aloud", 2200); S.boothVoice = false; } else BV().unlock(); } else if (BV()) BV().mute();
    paintVoice();
  });
  // drag it by its heading, if it is in the way; the place is remembered
  const head = $(".bs-head", strip);
  if (S.boothPos && !docked()) { strip.style.left = S.boothPos[0] + "px"; strip.style.top = S.boothPos[1] + "px"; strip.style.bottom = "auto"; }
  head.addEventListener("pointerdown", e => {
    if (e.target.closest("button") || strip.classList.contains("docked")) return;
    const r = strip.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    head.setPointerCapture(e.pointerId);
    const mv = ev => {
      const x = Math.max(4, Math.min(innerWidth - r.width - 4, ev.clientX - dx)), y = Math.max(4, Math.min(innerHeight - r.height - 4, ev.clientY - dy));
      strip.style.left = x + "px"; strip.style.top = y + "px"; strip.style.bottom = "auto"; S.boothPos = [Math.round(x), Math.round(y)];
    };
    const up = () => { head.removeEventListener("pointermove", mv); head.removeEventListener("pointerup", up); T.save(); };
    head.addEventListener("pointermove", mv); head.addEventListener("pointerup", up);
  });
  $(".bs-x", strip).addEventListener("click", () => {
    if (strip.classList.contains("docked")) { S.boothFold = !S.boothFold; T.save(); paint(); return; }
    hideAt = Date.now() + 10 * 60 * 1000; strip.hidden = true;
  });
  T.on("settings", k => { if (!k || /^booth/.test(k)) paint(); });
  // the browser wants a click before it speaks: the first click anywhere turns the voices on if they are wanted
  document.addEventListener("pointerdown", () => { if (S.boothVoice && BV() && !BV().enabled) { BV().unlock(); paintVoice(); } }, { capture: true });

  // ---------------------------------------------------------------- grey arrows for what the champion talks about
  // A remark comes with the moves it names (found in the engine's lines, so only real moves); they are drawn on the
  // board in grey while it is shown or said, and go when the game moves on or the next remark comes.
  let arrT = 0, arrFen = "";
  const GREYS = ["rgba(150,150,150,0.88)", "rgba(150,150,150,0.68)", "rgba(150,150,150,0.52)", "rgba(150,150,150,0.4)"];
  const placement = f => String(f || "").split(" ")[0];
  function showArrows(l) {
    if (S.champArrows === false || !l.arrows || !l.arrows.length) return;
    if (l.fen && placement(l.fen) !== placement(T.fenAt(T.livePly()))) return;        // the board is somewhere else now
    clearTimeout(arrT);
    arrFen = placement(T.fenAt(T.livePly()));
    T.setArrows("champ", l.arrows.map((u, i) => ({ uci: u, color: GREYS[Math.min(i, 3)], w: i ? 13 : 16 })));
    const secs = Math.max(5, Math.min(20, l.text.split(/\s+/).length * 0.42 + 2));
    arrT = setTimeout(clearArrows, secs * 1000);
  }
  function clearArrows() { clearTimeout(arrT); T.setArrows("champ", null); }
  T.on("move", () => { if (arrFen && placement(T.fenAt(T.livePly())) !== arrFen) clearArrows(); });
  T.on("game", clearArrows);

  function take(lines) {
    if (!lines || !lines.length) return;
    for (const l of lines) {
      if (!l.ask && !fresh(l)) continue;             // it came back too late to be worth showing
      shown.push(l);
      const spoken = l.ask ? (BV() && S.askSpeak !== false) : (visible() && S.boothVoice && BV());
      if (l.arrows && l.arrows.length) { if (spoken) l.onstart = showArrows; else if (l.ask || visible()) showArrows(l); }
      if (l.ask) { askUntil = Date.now() + 30000; asking = false; paintAsk(); if (spoken) { BV().unlock(); BV().say({ ...l, pri: 2 }); } }
      else if (spoken) BV().say(l);
    }
    shown = shown.slice(-12);
    hideAt = Math.min(hideAt, Date.now());
    paint();
  }

  // ---------------------------------------------------------------- the champion's remarks arrive a moment later
  // The server answers a move at once (Sam and Riley's lines, if they are the ones talking), and the champion's remark
  // when the language model has written it: the page asks for new lines every 0.8 seconds while a game is on.
  let feedN = -1, aiWarned = 0;
  function got(r) {
    if (!r) return;
    take(r.lines);
    if (typeof r.n === "number" && feedN < 0) feedN = r.n - (r.lines ? r.lines.length : 0);
    if (r.ai && !r.ai.ok && !aiWarned) {
      aiWarned = Date.now();
      T.toast(`The AI commentator: ${String(r.ai.error).replace(/ \(Settings, Commentary\)$/, "")}. Sam and Riley are filling in; Settings, Commentary has the setup.`, 6000);
    }
  }
  const seenN = new Set();
  setInterval(() => {
    if (!(wanted() || asking) || !ai() || !gid || document.hidden) return;
    fetch("/api/booth?since=" + Math.max(0, feedN)).then(r => r.json()).then(j => {
      const fresh = (j.lines || []).filter(l => l.who === "champ" && l.gid === gid && !seenN.has(l.n) && (!l.ask || asking));
      fresh.forEach(l => seenN.add(l.n));
      if (typeof j.n === "number") feedN = j.n;
      if (fresh.length) take(fresh);
    }).catch(() => {});
  }, 800);

  // ---------------------------------------------------------------- the Ask button: the commentator speaks now
  // The toolbar's Commentator button (and the C key): a remark about the board as it is this moment, in any mode.
  // It is said aloud even when the commentary is not being read out, and shown in the strip for half a minute.
  let asking = false, askT = 0;
  function paintAsk() {
    const b = $("#tAsk"); if (!b) return;
    b.hidden = S.askBtn === false || (S.booth || "games") === "off";
    b.classList.toggle("on", asking); b.disabled = asking;
    const sp = $("span", b); if (sp) sp.textContent = asking ? "Wait…" : "Ask";
  }
  function askNow() {
    if ((S.booth || "games") === "off") { T.toast("The commentary is off (Settings, Commentary)", 2200); return; }
    if (asking) return;
    if (!gid) { gid = Date.now().toString(36) + Math.random().toString(36).slice(2, 5); nextK = T.state().hist.length; }
    const st = T.state(), ply = T.livePly(), mv = ply > 0 ? st.hist[ply - 1] : null;
    asking = true; paintAsk();
    clearTimeout(askT); askT = setTimeout(() => { if (asking) { asking = false; paintAsk(); T.toast("The commentator did not answer in time", 2400); } }, 75000);
    if (BV()) BV().unlock();
    post({ ...base(), kind: "ask", fen: T.fenAt(ply), ply, san: mv ? mv.san : "", color: mv ? mv.color : "", clocks: secs(),
           prev: mv ? T.fenAt(ply - 1) : undefined, uci: mv ? T.uciOf(mv) : undefined,
           opening: T.openingInfo ? T.openingInfo(ply).name : "", ...(ai() ? sansTo(ply) : {}) })
      .then(r => {
        if (!r) { asking = false; paintAsk(); T.toast("Tabula's server did not answer", 2200); return; }
        if (r.ai && !r.ai.ok) T.toast(`AI commentator: ${r.ai.error}. Sam answers instead.`, 4000);
        if (r.lines && r.lines.length) { clearTimeout(askT); take(r.lines); }
        if (typeof r.n === "number" && feedN < 0) feedN = r.n;
      });
  }
  T.askCommentator = askNow;
  const tb = document.querySelector(".toolbar"), hintBtn = document.getElementById("tHint");
  if (tb && !document.getElementById("tAsk")) {
    const b = document.createElement("button");
    b.className = "tool"; b.id = "tAsk"; b.title = "The commentator talks about the position right now (C)";
    b.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 5h16v10H9l-5 4z"/><path d="M8 9h8M8 12h5"/></svg><span>Ask</span>';
    b.addEventListener("click", askNow);
    tb.insertBefore(b, hintBtn ? hintBtn.nextSibling : null);
  }
  document.addEventListener("keydown", e => {
    if (e.key !== "c" && e.key !== "C") return;
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest("input, textarea, select, [contenteditable]")) return;
    if (document.querySelectorAll(".sheet-wrap:not([hidden])").length) return;
    if (S.askKey === false || (T.actionFor && T.actionFor(e.key))) return;          // a shortcut you set on C wins
    askNow();
  });
  T.on("settings", paintAsk); paintAsk();

  // ---------------------------------------------------------------- events
  const ai = () => (S.boothBrain || "ai") === "ai";
  // who is playing, for the champion: the bots' own descriptions and records, or you
  function player(c) {
    const st = T.state(), i = T.botFor(c), L = i !== null && T.LEVELS[i];
    if (!T.isEngineSide(c)) return { name: names(c), kind: "you" };
    if (!L) return { name: names(c), kind: "bot" };
    const ar = T.tournament && T.tournament.arena ? T.tournament.arena()[i] : null;
    return { name: L.name, kind: "bot", tag: L.tag || "", bio: L.bio || L.desc || "",
             arena: ar && ar.g ? `arena rating ${Math.round(ar.r)} after ${ar.g} games (${ar.w} won, ${ar.d} drawn, ${ar.l} lost)` : "" };
  }
  function tourText() {
    const st = T.state(), TT = T.tournament, t = TT && TT.state && TT.state();
    if (!st.meta || !st.meta.tour || !t || !t.games) return "";
    const done = t.games.filter(g => g.result).length, rows = TT.standings(t).slice(0, 5);
    const nm = i => (T.LEVELS[i] && T.LEVELS[i].name) || "?";
    return `round robin, game ${Math.min(t.games.length, done + 1)} of ${t.games.length}. Standings: ` +
      rows.map((r, k) => `${k + 1}. ${nm(r.bot)} ${r.pts} from ${r.p}`).join(", ");
  }
  const tcText = () => { const m = T.state().meta || {}; return m.clockTc ? `${m.clockTc} clock` : m.tc && m.tc !== "none" ? `${m.tc} clock` : ""; };
  const base = () => {
    const st = T.state();
    const b = { gid, white: names("w"), black: names("b"), label: st.meta && st.meta.tour ? (st.meta.tour.roundLabel || st.meta.label || "Bot tournament") : (st.mode === "watch" ? "Watch: a bot match" : "Bot game"),
             event: st.meta && st.meta.tour ? st.meta.tour.id : null };
    if (ai()) Object.assign(b, { brain: "ai", ai: { online: S.champOnline !== false, local: S.champLocal !== false, url: S.champUrl || "", model: S.champModel || "auto", name: S.champName || "", len: S.champLen || "normal", you: S.champYou !== false, speed: S.champSpeed || "fast" },
                                 players: { w: player("w"), b: player("b") }, tour: tourText(), tc: tcText() });
    return b;
  };
  const sansTo = k => { const h = T.state().hist, from = Math.max(0, k - 23); return { sans: h.slice(from, k).map(m => m.san), firstPly: from }; };
  const secs = () => { const c = T.clocks(); return c && c.on ? { w: Math.round(c.w / 1000), b: Math.round(c.b / 1000) } : null; };

  let rewindAt = -1;
  function sendMove(k) {
    const rewind = k === rewindAt; if (rewind) rewindAt = -1;
    const st = T.state(), mv = st.hist[k];
    if (!mv || !gid) return;
    const key = gid + ":" + k;
    if (sent.has(key)) return;
    sent.add(key); clearTimeout(timers[key]);
    const c = st.liveCls && st.liveCls[k], inp = c && c.inp || {};
    post({ ...base(), kind: "move", rewind: !!rewind, fen: k === st.hist.length - 1 ? st.game.fen() : T.fenAt(k + 1), prev: T.fenAt(k), uci: T.uciOf(mv), san: mv.san, ply: k + 1, color: mv.color,
           cls: c ? c.cls : "", loss: c ? c.loss : 0, before: inp.before, after: inp.after, bestSan: c ? c.bestSan : null,
           opening: T.openingInfo ? T.openingInfo(k + 1).name : "", clocks: secs(), ...(ai() ? sansTo(k) : {}) }).then(got);
  }
  // a move may go: post it and every later one that is waiting for it, in order. Yours waits for its label, and the
  // bot's reply waits for yours, so the booth never hears about a move before the one it answers.
  function allow(k) {
    ready.add(k);
    const n = T.state().hist.length;
    while (ready.has(nextK) && nextK < n) { ready.delete(nextK); sendMove(nextK); nextK++; }
  }

  // a new game: the page announces it before it has set the board up, so the welcome waits a moment
  function ensureGid() {
    if (gid) return;
    const st = T.state();
    gid = Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    nextK = Math.max(0, st.hist.length - 1); ready.clear();
    if (st.hist.length <= 1) post({ ...base(), kind: "start", fen: st.startFen, ply: 0 }).then(got);
  }
  T.on("game", () => {
    gid = ""; sent = new Set(); shown = []; hideAt = 0; ready.clear(); nextK = 0; paint();
    Object.values(timers).forEach(clearTimeout); timers = {};
    if (BV()) BV().clear();
    setTimeout(() => { if (wanted() && !gid) ensureGid(); }, 150);
  });
  T.on("move", () => {
    if (!wanted()) return;
    ensureGid();
    const st = T.state(), k = st.hist.length - 1;
    if (k < 0) return;
    if (k < nextK) {                                  // a take-back: start again from here
      nextK = k; ready.clear(); rewindAt = k;
      for (const key of [...sent]) if (+key.split(":")[1] >= k) sent.delete(key);
    }
    const key = gid + ":" + k;
    if (BV()) BV().refresh();                         // the game moved on: what was waiting may be out of date now
    if (st.liveCls && st.liveCls[k] || T.isEngineSide(st.hist[k].color)) allow(k);
    else { clearTimeout(timers[key]); timers[key] = setTimeout(() => allow(k), 2600); }
  });
  T.on("classified", ({ k }) => { if (wanted() && gid) allow(k); });
  T.on("gameover", g => {
    if (!wanted() || !gid) return;
    const n = T.state().hist.length;                  // the last moves go first, labelled or not
    for (let k = nextK; k < n; k++) allow(k);
    post({ ...base(), kind: "end", result: g.result, reason: g.reason, ply: T.state().hist.length, ...(ai() ? sansTo(T.state().hist.length) : {}) }).then(got);
  });
  T.on("settings", () => {
    tune();
    if (BV()) { if (S.boothVoice) BV().unlock(); else BV().mute(); }
    paint();
  });
  setInterval(paint, 1500);
})();
