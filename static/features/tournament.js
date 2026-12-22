/* Midnight Tournament: a round-robin between the bots you pick, played live on the board, with
   standings, a crosstable and a permanent leaderboard (an arena rating every bot earns from the
   bot-vs-bot games played in this browser). */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const { $, esc, LEVELS } = T;
  const KEY = "tabula.tournament.v1", RKEY = "tabula.arena.v1";
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* full */ } };
  const CLOCKS = ["1+0", "2+1", "3+0", "3+2", "5+0", "5+3"];
  // the longest a game can take: both clocks run out, plus the increments of a long game (about 60 moves each)
  const gameMinutes = tc => { const [m, i] = tc.split("+").map(Number); return Math.round(2 * m + (2 * 60 * (i || 0)) / 60); };
  const moveLimit = () => +T.S.tourMoveLimit || 0;      // plies (Settings); a game still going then is a draw. 0: no limit
  const name = i => (LEVELS[i] ? LEVELS[i].name : "?");
  const PTS = { "1-0": [1, 0], "0-1": [0, 1], "1/2-1/2": [0.5, 0.5] };
  const fmt = p => (p % 1 ? (p >= 1 ? Math.floor(p) : "") + "½" : String(p));

  let t = read(KEY, null);       // { id, bots, rounds, secs, games:[{w,b,result,reason,plies,hid,bril}], running }
  if (t) t.running = false;      // a reload always comes back paused
  let setup = { bots: [9, 16, 15, 14], rounds: 1, secs: 1, random: !!T.S.tourRandomOpen, clock: T.S.tourClock || "none" }, view = "standings", nextTimer = null;
  const allBots = () => [...T.SF_LINE, ...T.STYLE_LINE, 22, 24, ...T.TABULA_LINE, ...T.CUSTOM_LINE()];      // (Tabby and Truce play; Nemesis is about you, so it sits out)
  const saveT = () => write(KEY, t);

  // ---------------------------------------------------------------- pairings and tables
  // Round robin by the circle method; colours alternate by round, and the second cycle reverses them.
  function schedule(bots, rounds) {
    const ids = bots.slice(); if (ids.length % 2) ids.push(null);
    const n = ids.length, out = [];
    for (let r = 0; r < n - 1; r++) {
      for (let i = 0; i < n / 2; i++) {
        const a = ids[i], b = ids[n - 1 - i];
        if (a === null || b === null) continue;
        out.push((r + i) % 2 ? { w: b, b: a } : { w: a, b: b });
      }
      ids.splice(1, 0, ids.pop());
    }
    return rounds === 2 ? out.concat(out.map(g => ({ w: g.b, b: g.w }))) : out;
  }
  function standings(tour) {
    const row = {}; tour.bots.forEach(i => (row[i] = { bot: i, p: 0, w: 0, d: 0, l: 0, pts: 0, sb: 0, bril: 0 }));
    const done = tour.games.filter(g => g.result);
    for (const g of done) {
      const [pw, pb] = PTS[g.result];
      row[g.w].p++; row[g.b].p++; row[g.w].pts += pw; row[g.b].pts += pb;
      if (pw === 1) { row[g.w].w++; row[g.b].l++; } else if (pb === 1) { row[g.b].w++; row[g.w].l++; } else { row[g.w].d++; row[g.b].d++; }
      row[g.w].bril += (g.bril || [0, 0])[0]; row[g.b].bril += (g.bril || [0, 0])[1];
    }
    for (const g of done) {         // Sonneborn-Berger: the points of the opponents you scored against
      const [pw, pb] = PTS[g.result];
      row[g.w].sb += pw * row[g.b].pts; row[g.b].sb += pb * row[g.w].pts;
    }
    return Object.values(row).sort((a, b) => b.pts - a.pts || b.sb - a.sb || b.w - a.w || tour.bots.indexOf(a.bot) - tour.bots.indexOf(b.bot));
  }
  const curIndex = tour => tour.games.findIndex(g => !g.result);
  const finished = tour => curIndex(tour) < 0;

  // ---------------------------------------------------------------- the arena rating (Elo, from every finished bot game)
  function arena() { return read(RKEY, {}); }
  function rate(w, b, result) {
    if (w === b || !PTS[result]) return;
    const a = arena(), get = i => (a[i] = a[i] || { r: 1500, g: 0, w: 0, d: 0, l: 0 });
    const A = get(w), B = get(b), [sa] = PTS[result];
    const ea = 1 / (1 + Math.pow(10, (B.r - A.r) / 400));
    const k = x => (x.g < 10 ? 40 : 24);          // new bots move faster
    const da = k(A) * (sa - ea), db = k(B) * ((1 - sa) - (1 - ea));
    A.r += da; B.r += db; A.g++; B.g++;
    if (sa === 1) { A.w++; B.l++; } else if (sa === 0) { B.w++; A.l++; } else { A.d++; B.d++; }
    write(RKEY, a);
  }

  // ---------------------------------------------------------------- running the games
  const onBoard = () => { const st = T.state(); return !!t && st.mode === "watch" && st.meta.tour === t.id && !st.over; };
  function startGame() {
    clearTimeout(nextTimer);
    const i = curIndex(t); if (i < 0) return;
    const g = t.games[i];
    t.running = true; saveT();
    if (onBoard()) { T.resumeWatch(); paintStrip(); return; }       // paused mid-game: carry on with it
    const op = g.open ? T.openings().find(o => o.name === g.open) : null;
    const clock = t.clock && t.clock !== "none" ? t.clock : null;           // a real clock for both bots, as in a game you play
    T.startWatch(g.w, g.b, { tour: t.id, limit: { mode: "time", movetime: t.secs }, moves: op ? op.uci : [], clock,
                             label: `Bot tournament, game ${i + 1} of ${t.games.length}${clock ? " · " + clock : ""}` });
    paintStrip();
  }
  function pause(quiet) {
    if (!t || !t.running) return;
    clearTimeout(nextTimer); t.running = false; saveT();
    const here = onBoard();
    if (here) T.pauseWatch();
    paintStrip();
    if (!quiet) T.toast(here ? "Tournament paused" : "Tournament paused. The game in progress will be played again.", 2600);
  }
  T.on("move", () => {
    const st = T.state();
    if (t && t.running && st.meta.tour === t.id && !st.over && moveLimit() && st.hist.length >= moveLimit()) T.adjudicate("1/2-1/2", "Move limit");
  });
  T.on("gameover", e => {
    if (e.mode !== "watch" || !e.meta.pair) return;
    const [w, b] = e.meta.pair;
    if (e.startFen === T.START) rate(w, b, e.result);
    if (!t || e.meta.tour !== t.id) return;
    const i = curIndex(t), g = t.games[i];
    if (!g || g.w !== w || g.b !== b) return;
    const hist = T.state().hist, bril = [0, 0];
    e.brilliants.forEach(k => { if (hist[k]) bril[hist[k].color === "w" ? 0 : 1]++; });
    Object.assign(g, { result: e.result, reason: e.reason, plies: e.moves.length, hid: e.meta.watchId, bril });
    saveT(); paintStrip();
    if (finished(t)) {
      t.running = false; saveT();
      setTimeout(() => { const s = standings(t)[0]; view = "standings"; open(); T.confetti(); T.toast(`${name(s.bot)} wins the tournament`, 3200); paintStrip(); }, 2600);
      return;
    }
    const nx = t.games[i + 1];
    const said = e.result === "1/2-1/2" ? `${name(w)} and ${name(b)} drew` : `${name(e.result === "1-0" ? w : b)} beat ${name(e.result === "1-0" ? b : w)}`;
    if (T.S.tourToasts !== false) T.toast(`${said}. Next: ${name(nx.w)} vs ${name(nx.b)}`, 3000);
    nextTimer = setTimeout(() => { if (t && t.running) startGame(); }, 3400);
  });
  // leaving the tournament's game (a new game, analysis, a puzzle...) pauses it
  setInterval(() => {
    if (!t || !t.running) return;
    const st = T.state();
    if (st.over && st.meta.tour === t.id) return;                  // between games
    if (st.mode !== "watch" || st.meta.tour !== t.id) pause();
  }, 800);

  // ---------------------------------------------------------------- the live strip (side panel)
  const strip = document.createElement("div");
  strip.className = "tourstrip"; strip.hidden = true;
  $('.tab[data-tab="game"] .statuscard').before(strip);
  function paintStrip() {
    const st = T.state();
    const live = t && (t.running || (st.meta && st.meta.tour === t.id && st.mode === "watch"));
    strip.hidden = !live || T.S.tourStrip === false;
    if (!live || T.S.tourStrip === false) return;
    const i = curIndex(t), done = t.games.filter(g => g.result).length, top = standings(t).slice(0, 3);
    strip.innerHTML = `<div class="ts-head"><b>Bot tournament</b><span>${i < 0 ? "Finished" : `Game ${i + 1} of ${t.games.length}${t.clock && t.clock !== "none" ? " · " + t.clock : ""}`}</span></div>` +
      `<div class="ts-bar"><i style="width:${(100 * done / t.games.length).toFixed(1)}%"></i></div>` +
      `<ol class="ts-top">${top.map(r => `<li>${T.botAvatar(LEVELS[r.bot])}<b>${esc(name(r.bot))}</b><em>${fmt(r.pts)}</em></li>`).join("")}</ol>` +
      `<div class="ts-btns"><button class="btn small" data-ts="table">Standings</button>` +
      (i < 0 ? "" : `<button class="btn small" data-ts="${t.running ? "pause" : "resume"}">${t.running ? "Pause" : "Resume"}</button>`) + `</div>`;
  }
  strip.onclick = e => {
    const b = e.target.closest("[data-ts]"); if (!b) return;
    if (b.dataset.ts === "table") { view = "standings"; open(); }
    else if (b.dataset.ts === "pause") pause();
    else startGame();
  };

  // ---------------------------------------------------------------- the sheet
  const sheet = T.makeSheet("tourSheet", "Bot tournament", "wide tour");
  const botChip = (i, on) => { const l = LEVELS[i]; return `<button class="tb-bot${on ? " on" : ""}" data-bot="${i}" title="${esc(l.name)} · ${esc(l.tag)}">${T.botAvatar(l)}<b>${esc(l.name)}</b><em>${esc(l.gtag || l.tag)}</em></button>`; };
  function paintSetup() {
    const n = setup.bots.length, games = (n * (n - 1) / 2) * setup.rounds;
    sheet.body.innerHTML =
      `<p class="tip">Every bot plays every other bot. The games run live on the board, one after another, and you can pause at any time.</p>` +
      `<div class="glabel">Players <span class="count">${n} picked</span></div>` +
      `<div class="tb-line"><span>Stockfish line</span><div class="tb-bots">${T.SF_LINE.map(i => botChip(i, setup.bots.includes(i))).join("")}</div></div>` +
      `<div class="tb-line"><span>Stockfish personalities</span><div class="tb-bots">${T.STYLE_LINE.concat([22, 24]).map(i => botChip(i, setup.bots.includes(i))).join("")}</div></div>` +
      `<div class="tb-line"><span>Tabula line</span><div class="tb-bots">${T.TABULA_LINE.map(i => botChip(i, setup.bots.includes(i))).join("")}</div></div>` +
      (T.CUSTOM_LINE().length ? `<div class="tb-line"><span>Your bots</span><div class="tb-bots">${T.CUSTOM_LINE().map(i => botChip(i, setup.bots.includes(i))).join("")}</div></div>` : "") +
      `<div class="tb-opts"><div><div class="glabel">Games against each bot</div><div class="chips" data-opt="rounds">${[[1, "One"], [2, "Two, colours swapped"]].map(([v, l]) => `<button data-v="${v}" class="${setup.rounds === v ? "on" : ""}">${l}</button>`).join("")}</div></div>` +
      `<div><div class="glabel">Openings</div><div class="chips" data-opt="random">${[[0, "Normal start"], [1, "A random book opening each pairing"]].map(([v, l]) => `<button data-v="${v}" class="${+setup.random === v ? "on" : ""}">${l}</button>`).join("")}</div></div>` +
      (T.S.tourClockOn === false ? "" : `<div><div class="glabel">Clock</div><div class="chips" data-optc="clock">${[["none", "No clock"], ...CLOCKS.map(c => [c, c])].map(([v, l]) => `<button data-v="${v}" class="${setup.clock === v ? "on" : ""}">${l}</button>`).join("")}</div></div>`) +
      `<div><div class="glabel">Seconds per move, full-strength bots</div><div class="chips" data-opt="secs">${[0.3, 0.5, 1, 2, 3].map(v => `<button data-v="${v}" class="${setup.secs === v ? "on" : ""}">${v}</button>`).join("")}</div></div></div>` +
      `<div class="tb-foot"><span class="tip">${n < 2 ? "Pick at least two bots." : `${games} game${games === 1 ? "" : "s"}. ${setup.clock !== "none" ? `On a ${setup.clock} clock a game takes at most about ${gameMinutes(setup.clock)} minutes, ${games === 1 ? "so" : `${games} games up to about ${Math.round(games * gameMinutes(setup.clock))} minutes; the bots usually finish sooner. A bot that runs out of time loses.`}` : "Bots held to a strength keep their own thinking time."}`}</span>` +
      `<button class="btn big primary" id="tourStart" ${n < 2 ? "disabled" : ""}>Start the tournament</button></div>` +
      leaderboardHtml(true);
  }
  function crosstable(tour, rows) {
    const cell = (a, b) => {
      if (a === b) return '<td class="x"></td>';
      const r = tour.games.filter(g => g.result && ((g.w === a && g.b === b) || (g.w === b && g.b === a)))
        .map(g => { const [pw, pb] = PTS[g.result]; return fmt(g.w === a ? pw : pb); });
      return `<td>${r.join(" ") || "·"}</td>`;
    };
    return `<div class="scroll-x"><table class="xt"><thead><tr><th></th>${rows.map((r, i) => `<th title="${esc(name(r.bot))}">${i + 1}</th>`).join("")}</tr></thead><tbody>` +
      rows.map((r, i) => `<tr><th><span>${i + 1}</span>${esc(name(r.bot))}</th>${rows.map(c => cell(r.bot, c.bot)).join("")}</tr>`).join("") + `</tbody></table></div>`;
  }
  function leaderboardHtml(compact) {
    const a = arena(), rows = Object.entries(a).filter(([i]) => LEVELS[i]).map(([i, v]) => ({ i: +i, ...v })).sort((x, y) => y.r - x.r);
    if (!rows.length) return compact ? "" : `<div class="emptystate"><b>No rated bot games yet</b><p>Every finished game between two bots, in a tournament or in Watch, moves their arena ratings.</p></div>`;
    return `${compact ? '<div class="glabel lb-title">Arena leaderboard</div>' : ""}<table class="st ranked lb"><thead><tr><th>#</th><th>Bot</th><th class="num">Rating</th><th class="num">Games</th><th class="num opt">W</th><th class="num opt">D</th><th class="num opt">L</th></tr></thead><tbody>` +
      rows.slice(0, compact ? 5 : 99).map((r, k) => `<tr><td>${k + 1}</td><td class="who">${T.botAvatar(LEVELS[r.i])}<b>${esc(name(r.i))}</b></td><td class="num strong">${Math.round(r.r)}${r.g < 10 ? '<i title="Fewer than 10 games: still settling">?</i>' : ""}</td><td class="num">${r.g}</td><td class="num opt">${r.w}</td><td class="num opt">${r.d}</td><td class="num opt">${r.l}</td></tr>`).join("") +
      `</tbody></table>${compact ? "" : '<p class="tip">Arena ratings start at 1500 and move with every finished bot-vs-bot game played from the starting position in this browser. They compare the bots with each other; they are not Elo on any outside scale.</p>'}`;
  }
  function paintTour() {
    const rows = standings(t), i = curIndex(t), done = t.games.filter(g => g.result).length, over = i < 0;
    const tabs = [["standings", "Standings"], ["cross", "Crosstable"], ["games", "Games"], ["arena", "Leaderboard"]];
    const head = `<div class="tour-head"><div><b>${over ? "Final standings" : `Game ${i + 1} of ${t.games.length}`}</b>` +
      `<span>${over ? `${t.games.length} games played` : `${esc(name(t.games[i].w))} vs ${esc(name(t.games[i].b))}${t.running ? " · playing now" : " · paused"}`}</span></div>` +
      `<div class="tour-btns">${over ? "" : `<button class="btn primary" data-tour="${t.running ? "watch" : "resume"}">${t.running ? "Back to the board" : done ? "Resume" : "Start"}</button>`}` +
      `${!over && t.running ? '<button class="btn" data-tour="pause">Pause</button>' : ""}<button class="btn" data-tour="new">${over ? "New tournament" : "End it"}</button></div></div>` +
      `<div class="ts-bar"><i style="width:${(100 * done / t.games.length).toFixed(1)}%"></i></div>` +
      `<div class="seg histtabs">${tabs.map(([k, l]) => `<button data-tv="${k}" class="${view === k ? "on" : ""}">${l}</button>`).join("")}</div>`;
    let body = "";
    if (view === "standings") {
      body = (over ? `<div class="champ">${T.botAvatar(LEVELS[rows[0].bot])}<div><span>Champion</span><b>${esc(name(rows[0].bot))}</b><em>${fmt(rows[0].pts)} of ${rows[0].p}</em></div></div>` : "") +
        `<table class="st ranked"><thead><tr><th>#</th><th>Bot</th><th class="num" title="Games played">P</th><th class="num">W</th><th class="num">D</th><th class="num">L</th><th class="num" title="Brilliant moves">!!</th><th class="num opt" title="Sonneborn-Berger tie-break">SB</th><th class="num">Pts</th></tr></thead><tbody>` +
        rows.map((r, k) => `<tr class="${k === 0 && done ? "lead" : ""}"><td>${k + 1}</td><td class="who">${T.botAvatar(LEVELS[r.bot])}<b>${esc(name(r.bot))}</b></td><td class="num">${r.p}</td><td class="num">${r.w}</td><td class="num">${r.d}</td><td class="num">${r.l}</td><td class="num bril">${r.bril || ""}</td><td class="num opt">${r.sb.toFixed(2).replace(/\.?0+$/, "")}</td><td class="num strong">${fmt(r.pts)}</td></tr>`).join("") + `</tbody></table>`;
    } else if (view === "cross") body = crosstable(t, rows);
    else if (view === "games") {
      body = `<div class="tgames">${t.games.map((g, k) => {
        const res = g.result ? g.result.replace("1/2-1/2", "½–½").replace("-", "–") : k === i ? (t.running ? "live" : "next") : "";
        return `<button class="tgame${g.result ? "" : k === i ? " now" : " todo"}" data-g="${k}" ${g.result ? "" : "disabled"}><span class="n">${k + 1}</span>` +
          `<span class="p">${T.botAvatar(LEVELS[g.w], "w")}<b>${esc(name(g.w))}</b></span><span class="r">${res}</span><span class="p right"><b>${esc(name(g.b))}</b>${T.botAvatar(LEVELS[g.b], "b")}</span>` +
          `<span class="s">${g.result ? `${esc(g.reason)} · ${Math.ceil(g.plies / 2)} moves` : ""}</span></button>`;
      }).join("")}</div>`;
    } else body = leaderboardHtml(false);
    sheet.body.innerHTML = head + body;
  }
  function paint() { if (t) paintTour(); else paintSetup(); }
  function open() { paint(); sheet.open(); }
  sheet.body.onclick = e => {
    const bot = e.target.closest("[data-bot]");
    if (bot) {
      const i = +bot.dataset.bot, at = setup.bots.indexOf(i);
      if (at >= 0) setup.bots.splice(at, 1); else if (setup.bots.length < 8) setup.bots.push(i); else T.toast("Eight bots at most");
      paintSetup(); return;
    }
    const optc = e.target.closest("[data-optc] button");
    if (optc) { setup.clock = optc.dataset.v; T.S.tourClock = setup.clock; T.save(); paintSetup(); return; }
    const opt = e.target.closest("[data-opt] button");
    if (opt) { setup[opt.parentElement.dataset.opt] = +opt.dataset.v; paintSetup(); return; }
    if (e.target.closest("#tourStart")) {
      const order = allBots().filter(i => setup.bots.includes(i));
      // random openings: one per pairing, the same line for both colours in a double round
      const pool = T.openings().filter(o => o.uci.length >= 4), pick = {};
      const games = schedule(order, setup.rounds).map(g => {
        const key = [g.w, g.b].sort().join("-");
        if (setup.random && pool.length && !pick[key]) pick[key] = pool[Math.floor(Math.random() * pool.length)].name;
        return { ...g, result: null, open: setup.random ? pick[key] : null };
      });
      T.S.tourRandomOpen = !!setup.random; T.save();
      t = { id: Date.now(), bots: order, rounds: setup.rounds, secs: setup.secs, clock: T.S.tourClockOn === false ? "none" : setup.clock, games, running: false };
      saveT(); sheet.close(); startGame(); return;
    }
    const tv = e.target.closest("[data-tv]");
    if (tv) { view = tv.dataset.tv; paintTour(); return; }
    const act = e.target.closest("[data-tour]");
    if (act) {
      const a = act.dataset.tour;
      if (a === "watch") sheet.close();
      else if (a === "resume") { sheet.close(); startGame(); }
      else if (a === "pause") { pause(); paintTour(); }
      else if (a === "new") { pause(true); if (t) setup = { bots: t.bots.slice(), rounds: t.rounds, secs: t.secs, clock: t.clock || "none" }; t = null; write(KEY, null); paintStrip(); paintSetup(); }
      return;
    }
    const g = e.target.closest(".tgame[data-g]");
    if (g && t) {
      const game = t.games[+g.dataset.g], h = T.loadHist().find(x => x.id === game.hid);
      if (!h) { T.toast("That game is no longer in the history"); return; }
      pause(true); T.openHistGame(h); paintStrip();
    }
  };

  T.hub.add({ order: 20, title: "Bot tournament", desc: "A round-robin between the bots, live on the board", open,
    icon: '<svg viewBox="0 0 24 24"><path d="M7 4h10v5a5 5 0 0 1-10 0zM7 6H4v1.5A3.5 3.5 0 0 0 7.5 11M17 6h3v1.5A3.5 3.5 0 0 1 16.5 11M12 14v4M8.5 20h7"/></svg>',
    sub: () => { if (!t) return ""; const i = curIndex(t); return i < 0 ? `Finished · ${name(standings(t)[0].bot)} won` : `Game ${i + 1} of ${t.games.length} · ${t.running ? "playing" : "paused"}`; } });
  T.tournament = { schedule, standings, state: () => t, arena, open, _set: x => { t = x; } };
  paintStrip();
})();
