/* Nemesis: the file it keeps on you, and its settings. The bot is LEVELS[23] (engine/nemesis.py).
   The server studies your finished games with Stockfish (/api/nemesis/study: its own game log plus
   this browser's history) and sums them up (/api/nemesis/profile): your accuracy, where you lose points
   against what you lose in positions as good or as bad for you, your openings, your kinds of mistakes,
   and the costliest positions. This sheet shows that file, and decides how Nemesis uses it: its strength,
   how ruthless it is, which of your weaknesses it aims at, and whether it talks about them. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const { $, esc, S, LEVELS } = T;
  const LVL = 23;
  const DEF = { strength: "full", ratingMode: "edge", edge: 150, rating: 1500, ruthless: 2, targets: null, openings: true, memory: true, taunts: true };
  const STEER = { trade_queens: "Trade queens", keep_queens: "Keep the queens on", simplify: "Simplify toward the endgame", keep_pieces: "Keep pieces on, play it long",
                  close: "Close the centre", open: "Open lines", attack_king: "Attack your king", complicate: "Keep it sharp", calm: "Keep it quiet", swindle: "Fight on when worse" };
  const cfg = () => ({ ...DEF, ...(S.nemesis || {}) });
  const sheet = T.makeSheet("nemesisSheet", "Nemesis", "dash sig-nem");
  let prof = null, status = null, poll = 0, err = null, confirmForget = false;

  // ---------------------------------------------------------------- the server
  async function fetchAll() {
    try {
      const [st, pr] = await Promise.all([fetch("/api/nemesis/status").then(r => r.json()), fetch("/api/nemesis/profile").then(r => r.json())]);
      status = st; prof = pr && !pr.error ? pr : null; err = pr && pr.error ? pr.error : null;
      teachVoice();
    } catch (e) { err = "The server is not answering. Is serve.bat running?"; }
  }
  function pageGames() {
    return T.loadHist().filter(g => g.kind !== "watch" && g.human && g.result && g.result !== "*" && (g.moves || []).length >= 16)
      .map(g => ({ id: g.id, human: g.human, level: g.level, result: g.result, reason: g.reason, startFen: g.startFen, moves: g.moves, date: g.date, tc: g.tc }));
  }
  async function study() {
    try {
      status = await (await fetch("/api/nemesis/study", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ games: pageGames(), depth: "quick" }) })).json();
    } catch (e) { err = "The server is not answering."; }
    paint(); watch();
  }
  // While it studies, only the header and its progress bar change; the file redraws once it's done
  function watch() {
    clearTimeout(poll);
    if (!status || !status.busy) return;
    poll = setTimeout(async () => {
      try { status = await (await fetch("/api/nemesis/status")).json(); } catch (e) { /* keep the last */ }
      if (!status.busy) await fetchAll();
      if (!sheet.wrap.hidden) {
        if (!status.busy) paint();
        else {
          const hero = $(".nm-hero", sheet.body);
          if (!hero) { paint(); }
          else {
            $$prog().forEach(el => el.remove());
            hero.outerHTML = header();
          }
        }
      }
      watch();
    }, 1500);
  }
  const $$prog = () => [...sheet.body.querySelectorAll(":scope > .nm-prog, :scope > .nm-progtxt")];
  // Nemesis greets you with what it knows (only you: in Watch or a tournament it keeps to its general lines)
  function personalLine() {
    if (!prof || !prof.ready) return null;
    const lines = [`I've studied ${prof.games} of your games.`];
    const t = (prof.targets || [])[0];
    if (t) lines.push(`${t.because}. That's where you lose. That's where we're going.`);
    const c = (prof.costly || [])[Math.floor(Math.random() * Math.min(3, (prof.costly || []).length))];
    if (c) lines.push(`${Math.floor(c.ply / 2) + 1}${c.human === "w" ? "." : "…"}${c.san}. Do you remember that one?`);
    if (prof.accuracy) lines.push(`${prof.accuracy.toFixed(1)}% accuracy. Let's see if you can beat your own file.`);
    return lines[Math.floor(Math.random() * lines.length)];
  }
  function teachVoice() { /* (kept for the API: the general greeting stays in app.js) */ }
  T.on("game", () => setTimeout(() => {
    const st = T.state();
    if (st.mode !== "play" || st.meta.level !== LVL || st.hist.length > 1) return;
    if (!prof || !prof.ready) { T.toast(`Nemesis has no file on you yet, so it plays as plain Stockfish. After ${(prof && prof.min_games) || 5} finished games it can study you: Play, Nemesis.`, 5200); return; }
    const line = cfg().taunts === false ? null : personalLine();
    if (line) T.botSayText(T.other(st.meta.human), line, true);
  }, 2200));

  // ---------------------------------------------------------------- pieces of the file
  const fmtWhen = t => { if (!t) return ""; const d = new Date(typeof t === "number" ? t * 1000 : t.replace(" ", "T")); if (isNaN(d)) return ""; const days = Math.floor((Date.now() - d) / 86400000); return days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`; };
  const pct = v => v == null ? "–" : `${Math.round(v)}%`;
  function kpis(p) {
    const rec = p.record || { won: 0, drawn: 0, lost: 0 };
    const trend = p.trend ? p.trend.recent - p.trend.before : null;
    const k = (num, label, sub) => `<div class="nm-kpi"><b>${num}</b><span>${label}</span>${sub ? `<em>${sub}</em>` : ""}</div>`;
    return `<div class="nm-kpis">` +
      k(p.accuracy != null ? p.accuracy.toFixed(1) : "–", "Accuracy", trend == null ? "per move, by Stockfish" : `${trend >= 0 ? "+" : "−"}${Math.abs(trend).toFixed(1)} in your last 10 games`) +
      k(p.mistakes_per_game.toFixed(1), "Mistakes a game", `${p.blunders_per_game.toFixed(1)} of them blunders`) +
      k(pct(p.score), "Your score", `${rec.won} won · ${rec.drawn} drawn · ${rec.lost} lost`) +
      k(String(p.games), "Games studied", p.moves ? `${p.moves.toLocaleString()} of your moves` : "") + `</div>`;
  }
  // a diverging bar: the axis is "what you usually lose in positions as good or as bad for you"
  function terrain(p) {
    const groups = new Set(["phase", "queens", "structure", "kings", "danger", "tension", "material", "length"]);
    const rows = (p.conditions || []).filter(c => groups.has(c.group) && c.moves >= 12);
    const worst = rows.filter(c => c.index >= 1.05).slice(0, 7), best = rows.filter(c => c.index <= 0.95).slice(-4).reverse();
    const aimed = new Set(activeSteers());
    const bar = c => {
      const v = Math.max(0.4, Math.min(2.2, c.index)), half = v >= 1 ? Math.min(1, (v - 1) / 1.2) : Math.min(1, (1 - v) / 0.6);
      const tag = c.steer && aimed.has(c.steer) && c.index >= 1.12 ? `<span class="nm-aim" title="Nemesis steers toward this">Targeted</span>` : "";
      return `<div class="nm-tr${c.confidence === "low" ? " low" : ""}"><span class="nm-tl">${esc(c.label)}${tag}</span>` +
        `<span class="nm-tb" role="img" aria-label="${c.index >= 1 ? `${c.index.toFixed(2)} times your usual loss` : `${c.index.toFixed(2)} of your usual loss`}">` +
        `<i class="${v >= 1 ? "up" : "dn"}" style="--w:${(half * 50).toFixed(1)}%"></i></span>` +
        `<span class="nm-tx">×${c.index.toFixed(2)}</span><span class="nm-tn">${c.moves} move${c.moves === 1 ? "" : "s"}</span></div>`;
    };
    return `<section class="nm-panel nm-terrain"><h3>Where you lose points</h3><p class="nm-sub">Points lost per move in each kind of position, against what you lose in positions just as good or bad for you. ×1.00 is your usual.</p>` +
      `<div class="nm-axis" aria-hidden="true"><span><em>Better</em><em>Worse</em></span></div>` +
      (worst.length ? worst.map(bar).join("") : `<p class="nm-empty">Nothing stands out yet.</p>`) +
      (best.length ? `<h4>Where you're solid</h4>${best.map(bar).join("")}` : "") + `</section>`;
  }
  function phases(p) {
    const ph = p.phases || [];
    if (!ph.length) return "";
    const mx = Math.max(...ph.map(c => Math.max(c.loss, c.expected || 0)), 1);
    return `<section class="nm-panel nm-phase"><h3>By phase</h3><p class="nm-sub">Points lost per move, and what you lose on average in positions like those.</p><div class="nm-cols">` +
      ph.map(c => `<div class="nm-col"><div class="nm-colbars"><i class="exp" style="height:${(100 * (c.expected || 0) / mx).toFixed(1)}%"></i><i class="act${c.index >= 1.12 ? " hot" : ""}" style="height:${(100 * c.loss / mx).toFixed(1)}%"></i></div>` +
        `<b>${c.loss.toFixed(1)}</b><span>${esc(c.label.replace("The ", ""))}</span></div>`).join("") + `</div>` +
      `<div class="nm-legend"><span><i class="act"></i>You</span><span><i class="exp"></i>Your usual</span></div></section>`;
  }
  function motifs(p) {
    const m = p.motifs || [], tot = m.reduce((a, x) => a + x.count, 0);
    if (!tot) return "";
    return `<section class="nm-panel nm-motifs"><h3>Kinds of mistakes</h3><p class="nm-sub">${tot} mistakes, by what went wrong.</p>` +
      `<div class="nm-stack" role="img" aria-label="${m.map(x => `${x.label} ${x.count}`).join(", ")}">${m.map((x, i) => `<i class="m${i}" style="flex:${x.count}" title="${esc(x.label)}: ${x.count}"></i>`).join("")}</div>` +
      `<ul class="nm-mlist">${m.map((x, i) => `<li><i class="m${i}"></i><span>${esc(x.label)}</span><b>${x.count}</b><em>${Math.round(100 * x.count / tot)}%</em></li>`).join("")}</ul></section>`;
  }
  function openings(p) {
    const o = (p.openings || []).filter(x => x.games >= 1).slice(0, 7);
    if (!o.length) return `<section class="nm-panel nm-open"><h3>Openings</h3><p class="nm-empty">No book openings recognised in your games yet.</p></section>`;
    return `<section class="nm-panel nm-open"><h3>Openings</h3><p class="nm-sub">Your score in each line you've met.${cfg().openings ? " Nemesis steers into the worst." : ""}</p>` +
      `<table class="nm-table"><thead><tr><th>Opening</th><th>As</th><th>Games</th><th>Score</th></tr></thead><tbody>` +
      o.map(x => `<tr class="${x.score != null && x.score <= 40 && x.games >= 2 ? "bad" : ""}"><td>${esc(x.name)}</td><td>${x.as === "w" ? "White" : "Black"}</td><td>${x.games}</td><td>${pct(x.score)}</td></tr>`).join("") +
      `</tbody></table></section>`;
  }
  function moments(p) {
    const c = (p.costly || []).slice(0, 6);
    if (!c.length) return "";
    return `<section class="nm-panel nm-moments"><div class="nm-ph"><div><h3>Positions you got wrong</h3><p class="nm-sub">Your costliest moves. Open one to see it on the board, or train on them: find the move you missed.${cfg().memory ? " In the opening, Nemesis tries to get you back to them." : ""}</p></div>` +
      `<button class="btn primary small" data-a="homework">Train on these</button></div>` +
      `<div class="nm-boards">${c.map((m, i) => `<button class="nm-moment" data-moment="${i}" title="Open in analysis">` +
        T.miniBoard(m.fen, { orient: m.human, last: [m.uci.slice(0, 2), m.uci.slice(2, 4)] }) +
        `<span class="nm-mc"><b>${Math.floor(m.ply / 2) + 1}${m.human === "w" ? "." : "…"}${esc(m.san)}?</b><em>Best was ${esc(m.best_san || "–")}</em>` +
        `<span><i>−${Math.round(m.loss)}</i>${esc(m.motif_label || "")}</span></span></button>`).join("")}</div></section>`;
  }
  // ---------------------------------------------------------------- the settings
  function activeSteers() {
    const c = cfg();
    if (c.targets) return Object.keys(c.targets).filter(k => c.targets[k]);
    return ((prof && prof.targets) || []).map(t => t.steer);
  }
  const seg = (k, opts, cur) => `<div class="seg sg-seg" role="group">${opts.map(([v, l]) => `<button data-k="${k}" data-v="${v}" class="${String(cur) === String(v) ? "on" : ""}" aria-pressed="${String(cur) === String(v)}">${l}</button>`).join("")}</div>`;
  const tog = (k, on, label, sub) => `<button class="nm-tog${on ? " on" : ""}" data-tog="${k}" role="switch" aria-checked="${on}"><i></i><span><b>${label}</b>${sub ? `<em>${sub}</em>` : ""}</span></button>`;
  function plan(p) {
    const c = cfg(), auto = !c.targets, found = (p && p.targets) || [];
    const chips = Object.entries(STEER).map(([k, l]) => {
      const f = found.find(t => t.steer === k), on = auto ? !!f : !!(c.targets && c.targets[k]);
      return `<button class="nm-chip${on ? " on" : ""}${f ? " found" : ""}" data-steer="${k}" aria-pressed="${on}" ${auto ? "disabled" : ""} title="${f ? esc(`From your games: ${f.because}, ×${f.index.toFixed(2)}`) : "Not something your games point to"}">${esc(l)}${f ? `<em>×${f.index.toFixed(1)}</em>` : ""}</button>`;
    }).join("");
    const r = T.nemesisRating();
    return `<section class="nm-panel nm-plan"><h3>Its plan</h3>` +
      `<div class="nm-set"><span class="nm-sl">Strength</span>${seg("strength", [["full", "Full strength"], ["human", "Human"]], c.strength)}</div>` +
      (c.strength === "human" ? `<div class="nm-set"><span class="nm-sl">Plays like</span>${seg("ratingMode", [["edge", "A step above you"], ["fixed", "A set rating"]], c.ratingMode)}</div>` +
        (c.ratingMode === "edge" ? `<div class="nm-set"><span class="nm-sl">How far above</span><input type="range" min="0" max="400" step="50" value="${c.edge}" data-r="edge" aria-label="Rating above yours"><output>+${c.edge} · about ${r}</output></div>`
          : `<div class="nm-set"><span class="nm-sl">Rating</span><input type="range" min="800" max="2600" step="50" value="${c.rating}" data-r="rating" aria-label="Rating"><output>${c.rating}</output></div>`) : "") +
      `<div class="nm-set"><span class="nm-sl">Ruthlessness</span>${seg("ruthless", [[1, "Subtle"], [2, "Focused"], [3, "Merciless"]], c.ruthless)}</div>` +
      `<p class="nm-help">${c.strength === "full" ? ({ 1: "Steers only between moves Stockfish rates equal (at most 0.4 points a move). Replays an old game or picks your worst opening only if that costs at most 1.5 points.",
                                                       2: "Gives up at most 0.8 points a move to steer, checked by a search of its own; up to 3 points to replay an old game or reach your worst opening.",
                                                       3: "Gives up at most 1.4 points a move to get you where you go wrong; up to 5 to replay an old game or reach your worst opening." })[c.ruthless]
        : ({ 1: "Plays like the rating, with a gentle lean toward your weak spots among moves about equally good.", 2: "Plays like the rating, leaning clearly toward your weak spots among moves about equally good.", 3: "Plays like the rating; among moves about equally good, it almost always takes the one aimed at you." })[c.ruthless]} Points are winning chances out of 100.</p>` +
      `<div class="nm-set col"><span class="nm-sl">Aims at</span>${seg("auto", [["yes", "What your games show"], ["no", "My choice"]], auto ? "yes" : "no")}<div class="nm-chips">${chips}</div></div>` +
      `<div class="nm-togs">${tog("openings", c.openings, "Your worst openings", "Steers the opening there")}${tog("memory", c.memory, "Your old mistakes", "Replays games back to them")}${tog("taunts", c.taunts, "Talks about them", "Tells you what it's doing")}</div>` +
      `<button class="btn primary nm-play" data-a="play">Play Nemesis</button></section>`;
  }

  // ---------------------------------------------------------------- the sheet
  function header() {
    const st = status || {}, p = prof || {}, busy = st.busy, n = st.unstudied || 0;
    const prog = busy && st.total ? `<div class="nm-prog" role="progressbar" aria-valuemin="0" aria-valuemax="${st.total}" aria-valuenow="${st.done}"><i style="width:${(100 * st.done / st.total).toFixed(1)}%"></i></div>` +
      (st.paused ? `<p class="nm-progtxt">Paused: the engines are off, or the performance level (under Engines) pauses background work. It carries on by itself.</p>` :
      `<p class="nm-progtxt">Studying game ${Math.min(st.done + 1, st.total)} of ${st.total} with Stockfish. You can keep playing; it runs in the background.</p>`) : "";
    const when = fmtWhen(st.finished);
    const sub = p.games ? `File on you · ${p.games} game${p.games === 1 ? "" : "s"} studied${when ? ` · updated ${when}` : ""}` : "No file on you yet";
    return `<header class="sg-hero nm-hero">${T.botAvatar(LEVELS[LVL])}<div class="sg-id"><h3 class="nm-title">Nemesis</h3><p>${esc(sub)}</p></div>` +
      `<div class="sg-acts">${busy ? `<button class="btn" data-a="stop">Stop studying</button>` : n ? `<button class="btn${p.ready ? "" : " primary"}" data-a="study">Study ${n} new game${n === 1 ? "" : "s"}</button>` : ""}` +
      `${p.ready ? `<button class="btn primary" data-a="play">Play Nemesis</button>` : ""}</div></header>${prog}`;
  }
  function paint() {
    if (err && !prof) { sheet.body.innerHTML = header() + `<div class="emptystate"><b>Can't open the file</b><p>${esc(err)}</p></div>`; return; }
    const p = prof || {};
    let html = header();
    if (!p.ready) {
      const have = (status && status.games) || 0, page = pageGames().length;
      html += `<div class="nm-emptyfile"><div class="nm-folder" aria-hidden="true">${T.botAvatar(LEVELS[LVL])}</div><b>${p.games ? `${p.games} of ${p.min_games || 5} games studied` : "Nemesis needs your games"}</b>` +
        `<p>It learns from finished games you play against the bots: at least ${p.min_games || 5}, the more the better. ${have || page ? `There ${have + page === 1 ? "is" : "are"} ${Math.max(have, page)} it can read now.` : "Play a few, then come back."}</p>` +
        `${(status && status.unstudied) || page ? `<button class="btn primary" data-a="study" ${status && status.busy ? "disabled" : ""}>Study my games</button>` : `<button class="btn primary" data-a="newgame">Play a game</button>`}</div>`;
      sheet.body.innerHTML = html; return;
    }
    html += p.headline ? `<p class="nm-lede">${esc(p.headline)}</p>` : "";
    html += kpis(p);
    html += `<div class="nm-grid">${terrain(p)}${plan(p)}${phases(p)}${motifs(p)}${openings(p)}${moments(p)}</div>`;
    html += `<footer class="sg-foot">${confirmForget ? `<span class="nm-warn">Delete the whole study? Your games stay; Nemesis forgets what it learned.</span><button class="btn danger" data-a="forgetyes">Delete the study</button><button class="btn ghost" data-a="forgetno">Keep it</button>`
      : `<button class="btn ghost small" data-a="forget">Forget the study</button>`}<span class="nm-foot">Only moves while the game was still open count; one bad game can't make a weakness. Kept on this computer in data/nemesis.</span></footer>`;
    sheet.body.innerHTML = html;
  }
  function save() { T.save(); T.refreshSignature(); T.renderHero(); }
  sheet.body.addEventListener("click", e => {
    const b = e.target.closest("[data-a],[data-k],[data-tog],[data-steer],[data-moment]"); if (!b || b.disabled) return;
    const c = cfg();
    if (b.dataset.a) {
      const a = b.dataset.a;
      if (a === "study") study();
      else if (a === "stop") fetch("/api/nemesis/stop", { method: "POST" }).then(() => setTimeout(async () => { await fetchAll(); paint(); }, 600));
      else if (a === "play") { S.level = LVL; T.save(); sheet.close(); T.newGame({ level: LVL, color: S.color, tc: S.tc }); }
      else if (a === "newgame") { sheet.close(); T.openNewSheet(); }
      else if (a === "forget") { confirmForget = true; paint(); }
      else if (a === "forgetno") { confirmForget = false; paint(); }
      else if (a === "homework") startHomework(0);
      else if (a === "forgetyes") { confirmForget = false; fetch("/api/nemesis/forget", { method: "POST" }).then(async () => { await fetchAll(); paint(); T.toast("Nemesis forgot its study of you", 2200); }); }
      return;
    }
    if (b.dataset.moment != null) {
      const m = prof.costly[+b.dataset.moment]; if (!m) return;
      sheet.close(); T.setOrient(m.human);
      T.loadPosition(m.start || T.START, m.moves || [], `Nemesis · your ${Math.floor(m.ply / 2) + 1}${m.human === "w" ? "." : "…"}${m.san}? (best ${m.best_san})`);
      return;
    }
    if (b.dataset.tog) { S.nemesis = { ...c, [b.dataset.tog]: !c[b.dataset.tog] }; save(); paint(); return; }
    if (b.dataset.steer) {
      const t = { ...(c.targets || {}) }; t[b.dataset.steer] = !t[b.dataset.steer];
      S.nemesis = { ...c, targets: t }; save(); paint(); return;
    }
    const k = b.dataset.k, v = b.dataset.v;
    if (k === "auto") S.nemesis = { ...c, targets: v === "yes" ? null : Object.fromEntries(activeSteers().map(s => [s, true])) };
    else S.nemesis = { ...c, [k]: k === "ruthless" ? +v : v };
    save(); paint();
  });
  sheet.body.addEventListener("input", e => {
    const k = e.target.dataset.r; if (!k) return;
    S.nemesis = { ...cfg(), [k]: +e.target.value };
    const out = e.target.nextElementSibling;
    if (out) out.textContent = k === "edge" ? `+${e.target.value} · about ${T.nemesisRating()}` : e.target.value;
  });
  sheet.body.addEventListener("change", e => { if (e.target.dataset.r) save(); });

  // ---------------------------------------------------------------- homework: your costliest positions, again
  // Each comes back on the board as it was; find a move as good as Stockfish's. Any move within two points
  // counts (checked by the same explanation as "Why this move?"); your old mistake is called out by name.
  const hwCard = document.createElement("div");
  hwCard.className = "puzzle trainer nm-hw"; hwCard.id = "nemesisHomework"; hwCard.hidden = true;
  $('.tab[data-tab="game"] .statuscard').after(hwCard);
  let hw = null;
  const EYE = '<svg viewBox="0 0 24 24"><path d="M2 12c2.6-4.7 6-7 10-7s7.4 2.3 10 7c-2.6 4.7-6 7-10 7s-7.4-2.3-10-7z"/><circle cx="12" cy="12" r="3.2"/></svg>';
  function startHomework(i) {
    const list = ((prof && prof.costly) || []).filter(m => m.best && m.moves && m.moves.length === m.ply);
    if (!list.length) { T.toast("No positions to train on yet", 1800); return; }
    sheet.close();
    hw = { list, i: Math.min(i, list.length - 1), first: 0, done: 0 };
    loadHw();
  }
  function loadHw() {
    const m = hw.list[hw.i];
    Object.assign(hw, { tries: 0, state: "ask", msg: "", kind: "" });
    T.loadPosition(m.start || T.START, m.moves, "Nemesis homework");
    T.setOrient(m.human);
    T.startDrill({ locked: false, status: `Nemesis homework · ${hw.i + 1} of ${hw.list.length}`, onMove: attemptHw, onEnd: () => { hw = null; paintHw(); } });
    T.showTab("game");
    paintHw();
  }
  async function attemptHw(mv) {
    const h = hw; if (!h || h.state !== "ask") return;
    const st = T.state(), d = st.drill, m = h.list[h.i];
    const trial = new Chess(st.game.fen()), r = trial.move(mv);
    if (!r) { T.sound("illegal"); T.render(); return; }
    const uci = T.uciOf(r);
    if (uci === m.best) { solved(h, r, mv, null); return; }
    if (uci === m.uci) {
      h.tries++; h.kind = "no"; h.msg = `${r.san} is what you played last time. It cost ${Math.round(m.loss)} points of winning chances.`;
      if (h.tries >= 2) { d.answer = m.best; h.msg += ` The arrow shows ${m.best_san}.`; }
      T.sound("illegal"); paintHw(); T.render(false); return;
    }
    h.state = "checking"; h.msg = `Checking ${r.san}…`; h.kind = ""; paintHw();
    let ex = null;
    try {
      ex = await (await fetch("/api/explain", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fen: m.start || T.START, moves: m.moves, move: uci, seconds: 0.5 }) })).json();
    } catch (e) { ex = null; }
    if (hw !== h || h.list[h.i] !== m) return;
    ex = ex && !ex.error ? (ex.why || ex) : null;           // (/api/explain puts Stockfish's verdict under "why")
    if (ex && (ex.verdict === "best" || ex.verdict === "excellent" || (ex.loss != null && ex.loss <= 2))) { solved(h, r, mv, ex); return; }
    h.tries++; h.state = "ask"; h.kind = "no";
    h.msg = ex && ex.headline ? ex.headline : `${r.san} isn't it. Try again.`;
    if (h.tries >= 2) { T.state().drill.answer = m.best; h.msg += ` The arrow shows ${m.best_san}.`; }
    T.sound("illegal"); paintHw(); T.render(false);
  }
  function solved(h, r, mv, ex) {
    const d = T.state().drill;
    T.commitMove(mv);
    if (d) d.locked = true;
    h.state = "done"; h.kind = "ok"; h.done++;
    if (h.tries === 0) h.first++;
    const same = ex && ex.best && ex.best.san && ex.best.san !== r.san ? ` ${ex.best.san} was the engine's choice; yours is as good.` : "";
    h.msg = (h.tries === 0 ? `Right: ${r.san}.` : `${r.san}. Got there.`) + same;
    T.sound("great"); paintHw();
  }
  function paintHw() {
    hwCard.hidden = !hw;
    if (!hw) { hwCard.innerHTML = ""; return; }
    const h = hw, m = h.list[h.i], last = h.i + 1 >= h.list.length;
    const head = `<div class="pz-head"><span class="pz-glyph nm-g">${EYE}</span><div><b>Nemesis homework</b><span>Position ${h.i + 1} of ${h.list.length} · you are ${m.human === "w" ? "White" : "Black"} · once cost you ${Math.round(m.loss)} points</span></div></div>`;
    const msg = h.msg ? `<p class="pz-msg ${h.kind}">${esc(h.msg)}</p>` : `<p class="pz-msg">Find the move you missed in this game.</p>`;
    let btns;
    if (h.state === "done") btns = (last ? `<button class="btn small primary" data-hw="end">Done · ${h.first} of ${h.list.length} first time</button>` : `<button class="btn small primary" data-hw="next">Next position</button>`) + `<button class="btn small" data-hw="analyse">Analyse it</button>`;
    else btns = `<button class="btn small" data-hw="hint" ${h.state !== "ask" ? "disabled" : ""}>Hint</button><button class="btn small" data-hw="show" ${h.state !== "ask" ? "disabled" : ""}>Show the move</button>` + (last ? "" : `<button class="btn small ghost" data-hw="skip">Skip</button>`);
    hwCard.innerHTML = head + msg + `<div class="pz-btns">${btns}<button class="btn small ghost" data-hw="exit">Exit</button></div>`;
  }
  hwCard.addEventListener("click", e => {
    const b = e.target.closest("[data-hw]"); if (!b || b.disabled || !hw) return;
    const a = b.dataset.hw, d = T.state().drill, m = hw.list[hw.i];
    if (a === "hint" && d) { d.hintSq = m.best.slice(0, 2); hw.tries = Math.max(hw.tries, 1); hw.kind = ""; hw.msg = `Look at the piece on ${d.hintSq}.`; paintHw(); T.renderSquares(); }
    else if (a === "show" && d) { d.answer = m.best; hw.tries = Math.max(hw.tries, 2); hw.kind = ""; hw.msg = `The arrow shows ${m.best_san}. Play it to go on.`; paintHw(); T.drawArrows(); }
    else if (a === "next" || a === "skip") { hw.i++; loadHw(); }
    else if (a === "analyse") { T.endDrill(); }
    else if (a === "end" || a === "exit") T.endDrill();
  });

  async function open() { sheet.open(); if (!prof) sheet.body.innerHTML = header() + `<p class="nm-loading">Opening the file…</p>`; await fetchAll(); paint(); watch(); }
  T.heroAction(LVL, () => (prof && prof.ready ? "Open its file on you" : "Build its file on you"), open);
  T.hub.add({ order: 22, title: "Nemesis", desc: "The bot built from your games", open,
    icon: '<svg viewBox="0 0 24 24"><path d="M2 12c2.6-4.7 6-7 10-7s7.4 2.3 10 7c-2.6 4.7-6 7-10 7s-7.4-2.3-10-7z"/><circle cx="12" cy="12" r="3.4"/></svg>',
    sub: () => prof && prof.ready ? `${prof.games} games in its file` : "" });
  // after each finished game the file can grow: study it quietly if Nemesis already has a file
  T.on("gameover", () => { if (prof && prof.ready && !(status && status.busy)) setTimeout(() => fetch("/api/nemesis/study", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ games: pageGames(), depth: "quick" }) }).then(r => r.json()).then(s => { status = s; watch(); }).catch(() => {}), 4000); });
  fetchAll();
  T.nemesis = { open, profile: () => prof, refresh: fetchAll };
})();
