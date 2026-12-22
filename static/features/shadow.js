/* Shadow: the bot that plays like you. The bot is LEVELS[25] (engine/shadow.py).
   The server reads your games (its own log, this browser's history and, if you give a username, your public
   chess.com or Lichess games) and builds a profile: your openings move by move, the rating whose players
   make moves most like yours, and the kinds of move you choose more or less often than they do. This sheet
   builds it, shows it, and starts a game against it. After each finished game the profile is rebuilt
   quietly (Maia's work on old positions is cached, so that takes seconds). */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const { esc, S, LEVELS } = T;
  const LVL = 25;
  const sheet = T.makeSheet("shadowSheet", "Shadow", "dash sig-shd");
  let prof = null, status = null, poll = 0, err = null, confirmForget = false, auto = false;
  const KIND = {
    capture: ["Takes", "captures"], trade: ["Trades like for like", "like-for-like trades"], recapture: ["Takes back at once", "recaptures"],
    check: ["Gives check", "checks"], castle: ["Castles", "castling"], pawn: ["Moves pawns", "pawn moves"], wing: ["Pushes wing pawns", "a-, b-, g- and h-pawn moves"],
    queen: ["Moves the queen", "queen moves"], king: ["Moves the king", "king moves"], minor: ["Moves knights and bishops", "knight and bishop moves"],
    rook: ["Moves rooks", "rook moves"], forward: ["Goes forward", "pieces moving up the board"], back: ["Retreats", "pieces moving back"],
  };
  const STAGE = { games: "Collecting your games", "chess.com": "Downloading your chess.com games", lichess: "Downloading your Lichess games",
                  level: "Finding your level: every Maia rating on a sample of your positions", odds: "Reading your moves with Maia at your level",
                  habits: "Learning your habits and testing how alike it is" };

  function pageGames() {
    return T.loadHist().filter(g => g.kind !== "watch" && g.human && g.result && g.result !== "*" && (g.moves || []).length >= 16)
      .map(g => ({ id: g.id, human: g.human, level: g.level, result: g.result, reason: g.reason, startFen: g.startFen, moves: g.moves, date: g.date, tc: g.tc }));
  }

  // ---------------------------------------------------------------- the server
  async function fetchAll() {
    try {
      const [st, pr] = await Promise.all([fetch("/api/shadow/status").then(r => r.json()), fetch("/api/shadow/profile").then(r => r.json())]);
      status = st; prof = pr && pr.rating ? pr : null; err = null;
    } catch (e) { err = "The server is not answering. Is serve.bat running?"; }
    teach();
  }
  // the bot in the picker carries the profile's level and says whether it is built
  function teach() {
    const L = LEVELS[LVL]; if (!L) return;
    L.built = !!prof;
    L.rating = prof ? Math.round(prof.rating) : (T.rated && T.rated.rating ? T.rated.rating() : null) || 1500;
    const a = +S.shadowAdj || 0;
    L.tag = prof ? `Like you · ${Math.max(600, Math.min(2600, L.rating + a))}${a ? ` (${a > 0 ? "+" : "\u2212"}${Math.abs(a)})` : ""}` : "Not built yet";
    L.desc = prof ? "Your openings, your level and your habits" : "Learned from your own games";
    try { T.refreshSignature(); } catch (e) { /* the picker isn't up yet */ }
  }
  async function build(extra = {}) {
    err = null;
    try {
      const body = { games: pageGames(), chesscom: (S.shadow && S.shadow.chesscom) || "", lichess: (S.shadow && S.shadow.lichess) || "", limit: (S.shadow && S.shadow.limit) || 300, ...extra };
      status = await (await fetch("/api/shadow/build", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
    } catch (e) { err = "The server is not answering."; }
    paint(); watch();
  }
  function watch() {
    clearTimeout(poll);
    if (!status || !status.busy) return;
    poll = setTimeout(async () => {
      try { status = await (await fetch("/api/shadow/status")).json(); } catch (e) { /* keep the last */ }
      if (status && !status.busy) {
        await fetchAll();
        if (!auto && prof && status.stage === "ready") T.toast("Shadow has learned your games", 2400);
        auto = false;
        if (!sheet.wrap.hidden) paint();
        return;
      }
      if (!sheet.wrap.hidden) paintProgress();
      watch();
    }, 900);
  }

  // ---------------------------------------------------------------- the sheet
  const n = x => Number(x || 0).toLocaleString();
  const pct = x => `${Math.round(100 * x)}%`;
  function progress() {
    const st = status || {};
    if (!st.busy) return "";
    const frac = st.total ? Math.min(1, st.done / st.total) : 0;
    const txt = (STAGE[st.stage] || "Working") + (st.total && st.stage !== "games" ? ` (${n(st.done)} of ${n(st.total)})` : "") + ". You can keep playing; it runs in the background.";
    return `<div class="sh-progwrap"><div class="nm-prog" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(100 * frac)}"><i style="width:${(100 * frac).toFixed(1)}%"></i></div><p class="nm-progtxt">${esc(txt)}</p></div>`;
  }
  function paintProgress() { const w = sheet.body.querySelector(".sh-progwrap"); if (w) w.outerHTML = progress() || ""; else paint(); }
  function header() {
    const p = prof, busy = status && status.busy;
    const sub = p ? `Plays like you · learned from ${n(p.games)} game${p.games === 1 ? "" : "s"} and ${n(p.moves)} of your moves` : "A bot that learns to play like you, from your own games";
    return `<header class="sg-hero sh-hero">${T.botAvatar(LEVELS[LVL])}<div class="sg-id"><h3 class="nm-title">Shadow</h3><p>${esc(sub)}</p></div>` +
      `<div class="sg-acts">${busy ? `<button class="btn" data-a="stop">Stop</button>` : ""}${p ? playButtons() : ""}</div></header>` + (p ? strength(p) : "") + progress();
  }
  // Shadow's strength: an offset from your own level (the same setting as Settings, Bots)
  const ADJ = [-400, -300, -200, -100, 0, 100, 200, 300, 400];
  const adjName = v => (v === 0 ? "You" : (v > 0 ? "+" : "\u2212") + Math.abs(v));
  function strength(p) {
    const a = +S.shadowAdj || 0, R = Math.round(p.rating);
    const say = a === 0 ? `Plays at your level, about ${R}` : `Plays about ${Math.abs(a)} ${a > 0 ? "stronger" : "weaker"} than you: like a ${Math.max(600, Math.min(2600, R + a))}, with your openings and habits`;
    return `<section class="sh-str"><div class="sh-strh"><b>Strength</b><span>${esc(say)}</span></div><div class="seg sg-seg sh-adj" role="group" aria-label="Shadow's strength">${ADJ.map(v =>
      `<button data-adj="${v}" class="${a === v ? "on" : ""}" aria-pressed="${a === v}" title="${v === 0 ? "Just like you" : `${Math.abs(v)} ${v > 0 ? "stronger" : "weaker"}`}">${adjName(v)}</button>`).join("")}</div></section>`;
  }
  function playButtons() {
    const c = S.shadowColor || "random";
    return `<div class="seg sg-seg sh-col" role="group" aria-label="Your colour">${[["w", "White"], ["random", "Either"], ["b", "Black"]].map(([v, l]) =>
      `<button data-col="${v}" class="${c === v ? "on" : ""}" aria-pressed="${c === v}">${l}</button>`).join("")}</div><button class="btn primary" data-a="play">Play your Shadow</button>`;
  }
  function sources() {
    const st = status || {}, g = st.games || {}, sh = S.shadow || {};
    const page = pageGames().length;
    const lim = sh.limit || 300;
    return `<section class="nm-panel sh-src"><h3>Your games</h3>` +
      `<p class="nm-sub">Shadow reads the games you finished in Tabula${g.tabula || page ? ` (${n(Math.max(g.tabula || 0, page))} so far)` : ""}. Add your online games for a truer copy: a few hundred is plenty.</p>` +
      `<div class="sh-users"><label><span>chess.com username</span><input id="shCc" type="text" autocomplete="off" spellcheck="false" maxlength="40" value="${esc(sh.chesscom || "")}" placeholder="optional">` +
      `${g["chess.com"] ? `<em>${n(g["chess.com"])} games read</em>` : ""}</label>` +
      `<label><span>Lichess username</span><input id="shLi" type="text" autocomplete="off" spellcheck="false" maxlength="40" value="${esc(sh.lichess || "")}" placeholder="optional">` +
      `${g.lichess ? `<em>${n(g.lichess)} games read</em>` : ""}</label></div>` +
      `<div class="nm-set"><span class="nm-sl">Online games to read</span><div class="seg sg-seg" role="group">${[100, 300, 1000].map(v => `<button data-lim="${v}" class="${lim === v ? "on" : ""}" aria-pressed="${lim === v}">${v === 1000 ? "1,000" : v}</button>`).join("")}</div></div>` +
      `<p class="nm-help">Only your public games are read, once, from the site's open API; the usernames and games stay on this computer (data/shadow).</p>` +
      `<button class="btn${prof ? "" : " primary"}" data-a="build" ${status && status.busy ? "disabled" : ""}>${prof ? "Rebuild from my games" : "Build my Shadow"}</button>` +
      (status && status.note ? `<p class="sh-note">${esc(status.note)}</p>` : "") + `</section>`;
  }
  function kpis(p) {
    const a = p.alike;
    const k = (big, label, small) => `<div class="nm-kpi"><b>${big}</b><span>${label}</span><em>${small}</em></div>`;
    return `<div class="nm-kpis">` +
      k(Math.round(p.rating), "Plays like", "the rating whose players move most like you") +
      (a ? k(pct(a.shadow), "Your exact move", `on games it hadn't seen; a plain ${Math.round(p.rating)} bot: ${pct(a.maia)}`) : k("—", "Your exact move", "needs about 20 games to test")) +
      k(n(p.book_positions), "Book positions", `from your first ${15} moves`) +
      k(`${p.score.w}–${p.score.d}–${p.score.l}`, "Your score", "wins, draws and losses in these games") + `</div>`;
  }
  function openings(p) {
    const o = p.openings || {};
    const line = (title, x) => x ? `<div class="sh-op"><span class="sh-opt">${esc(title)}</span><div class="sh-opm">${x.all.map(m => {
      const tot = x.all.reduce((s, y) => s + y.n, 0) || 1, w = Math.max(6, 100 * m.n / tot);
      return `<span class="sh-mv${m === x.all[0] ? " top" : ""}"><b>${esc(m.san)}</b><i style="--w:${w.toFixed(0)}%"></i><em>${m.n}</em></span>`;
    }).join("")}</div></div>` : "";
    const rows = line("As White, move 1", o.white) + (o.black || []).map(b => line(`As Black, against 1.${b.vs}`, b)).join("");
    return `<section class="nm-panel sh-open"><h3>Your openings</h3><p class="nm-sub">In a position you have been in before (your first 15 moves), Shadow plays what you played, as often as you played it.</p>${rows || `<p class="nm-empty">Not enough games from the usual start yet.</p>`}</section>`;
  }
  function habits(p) {
    const R = Math.round(p.rating);
    // only differences your games really show (at least two standard deviations from what a typical player would do)
    const hs = (p.habits || []).filter(h => Math.abs(h.you - h.expected) >= 2 * Math.sqrt(Math.max(1, h.expected))).slice(0, 7);
    const bar = h => {
      const lr = Math.max(-1, Math.min(1, Math.log2(h.ratio)));          // ±1 = twice / half as often
      const w = (Math.abs(lr) * 50).toFixed(1);
      return `<div class="nm-tr"><div class="nm-tl"><span>${esc(KIND[h.kind] ? KIND[h.kind][0] : h.kind)}</span></div>` +
        `<div class="nm-tb"><i class="${lr >= 0 ? "up sh" : "dn sh"}" style="--w:${w}%"></i></div><span class="nm-tx">×${h.ratio.toFixed(2)}</span>` +
        `<span class="nm-tn">${n(h.you)} vs ${n(Math.round(h.expected))}</span></div>`;
    };
    return `<section class="nm-panel sh-hab"><h3>Your habits</h3><p class="nm-sub">How often you choose each kind of move, against players of ${R} in the same positions (after your first five moves). Shadow leans the same way.</p>` +
      (hs.length ? `<div class="nm-axis"><span><em>less often</em><em>more often</em></span></div>${hs.map(bar).join("")}` +
        ((p.habits || []).length > hs.length ? `<p class="nm-help">In every other kind of move you are close to a typical ${R}.</p>` : "")
        : `<p class="nm-empty">Your choices are close to a typical ${R}'s in every kind of move: Shadow plays your level and your openings.</p>`) + `</section>`;
  }
  function alike(p) {
    const a = p.alike;
    if (!a) return `<section class="nm-panel sh-alike"><h3>How alike</h3><p class="nm-empty">With a few more games Shadow can test itself: it learns from four fifths of them and guesses your moves in the rest.</p></section>`;
    const R = Math.round(p.rating), ao = a.after_opening;
    return `<section class="nm-panel sh-alike"><h3>How alike</h3>` +
      `<p class="nm-sub">Built from four fifths of your games, Shadow guessed your moves in the other fifth (${n(a.moves)} moves). Its first choice was the move you played:</p>` +
      `<div class="sh-vs"><div><b>${pct(a.shadow)}</b><span>Shadow</span></div><div><b>${pct(a.maia)}</b><span>a plain ${R} bot</span></div></div>` +
      (ao && ao.moves ? `<p class="nm-help">After your first five moves: ${pct(ao.shadow)} against ${pct(ao.maia)}. People rarely repeat themselves exactly, so about half is a close copy; the gap is what your book and habits add.</p>` : "") +
      `</section>`;
  }
  function paint() {
    let html = header();
    if (err && !prof) { sheet.body.innerHTML = html + `<div class="emptystate"><b>Can't reach Shadow</b><p>${esc(err)}</p></div>`; bindInputs(); return; }
    if (status && status.stage === "error" && status.error) html += `<p class="sh-err">${esc(status.error)}</p>`;
    if (!prof) {
      html += `<p class="nm-lede sh-lede">Shadow reads your games and copies you: your openings move by move, your level, and the kinds of move you like. Then you play it.</p>`;
      html += `<div class="nm-grid">${sources()}</div>`;
      sheet.body.innerHTML = html; bindInputs(); return;
    }
    html += kpis(prof);
    html += `<div class="nm-grid">${openings(prof)}${habits(prof)}${alike(prof)}${sources()}</div>`;
    const when = prof.built ? new Date(prof.built * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "";
    html += `<footer class="sg-foot">${confirmForget ? `<span class="nm-warn">Forget Shadow? Your games stay; the downloaded online games and the profile are deleted.</span><button class="btn danger" data-a="forgetyes">Forget it</button><button class="btn ghost" data-a="forgetno">Keep it</button>`
      : `<button class="btn ghost small" data-a="forget">Forget Shadow</button>`}<span class="nm-foot">Updated ${esc(when)}. It relearns after every game you finish. Kept on this computer in data/shadow.</span></footer>`;
    sheet.body.innerHTML = html; bindInputs();
  }
  function bindInputs() {
    const keep = () => {
      const cc = sheet.body.querySelector("#shCc"), li = sheet.body.querySelector("#shLi");
      S.shadow = { ...(S.shadow || {}), chesscom: cc ? cc.value.trim() : "", lichess: li ? li.value.trim() : "" }; T.save();
    };
    sheet.body.querySelectorAll("#shCc, #shLi").forEach(i => { i.addEventListener("change", keep); i.addEventListener("keydown", e => { if (e.key === "Enter") { keep(); build(); } }); });
  }
  sheet.body.addEventListener("click", e => {
    const b = e.target.closest("[data-a],[data-col],[data-lim],[data-adj]"); if (!b || b.disabled) return;
    if (b.dataset.adj != null) { S.shadowAdj = +b.dataset.adj; T.save(); T.emit("settings", "shadowAdj"); teach(); paint(); return; }
    if (b.dataset.col) { S.shadowColor = b.dataset.col; T.save(); paint(); return; }
    if (b.dataset.lim) { S.shadow = { ...(S.shadow || {}), limit: +b.dataset.lim }; T.save(); paint(); return; }
    const a = b.dataset.a;
    if (a === "build") {
      const cc = sheet.body.querySelector("#shCc"), li = sheet.body.querySelector("#shLi");
      S.shadow = { ...(S.shadow || {}), chesscom: cc ? cc.value.trim() : "", lichess: li ? li.value.trim() : "" }; T.save();
      build();
    } else if (a === "stop") fetch("/api/shadow/stop", { method: "POST" }).then(() => setTimeout(async () => { await fetchAll(); paint(); }, 600));
    else if (a === "play") play();
    else if (a === "forget") { confirmForget = true; paint(); }
    else if (a === "forgetno") { confirmForget = false; paint(); }
    else if (a === "forgetyes") { confirmForget = false; fetch("/api/shadow/forget", { method: "POST" }).then(async () => { await fetchAll(); paint(); T.toast("Shadow forgot your games", 2200); }); }
  });
  function play() {
    const c = S.shadowColor || "random";
    const color = c === "random" ? (Math.random() < 0.5 ? "w" : "b") : c;
    S.level = LVL; T.save(); sheet.close();
    T.newGame({ level: LVL, color, tc: S.tc });
  }
  T.on("settings", k => { if (k === "shadowAdj") teach(); });
  async function open() { sheet.open(); if (!prof) sheet.body.innerHTML = header() + `<p class="nm-loading">Opening…</p>`; await fetchAll(); paint(); watch(); }

  T.heroAction(LVL, () => (prof ? "What it learned" : "Build it from your games"), open);
  T.hub.add({ order: 21, title: "Shadow", desc: "A bot that plays like you", open,
    icon: '<svg viewBox="0 0 24 24"><circle cx="9.6" cy="8.6" r="3.4"/><path d="M3.4 20.6c.7-4 3.2-6.1 6.2-6.1s5.5 2.1 6.2 6.1"/><path d="M14.6 5.6a3.4 3.4 0 0 1 0 6.2M17.4 14.9c1.6.9 2.6 2.7 3 5.1" opacity=".55"/></svg>',
    sub: () => prof ? `About ${Math.round(prof.rating)} · ${prof.games} games` : "" });
  // after each finished game it relearns, quietly
  T.on("gameover", () => {
    if (!prof || (status && status.busy)) return;
    setTimeout(() => { auto = true; fetch("/api/shadow/build", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ games: pageGames() }) })
      .then(r => r.json()).then(s => { status = s; watch(); }).catch(() => {}); }, 6000);
  });
  fetchAll();
  T.shadow = { open, profile: () => prof, refresh: fetchAll };
})();
