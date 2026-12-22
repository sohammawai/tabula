/* Tournaments: enter real-style events against human-like opponents (Menu → Tournaments).

   You join a circuit of players with names and ratings (static/features/tourcore.js) and enter events:
   Swiss, round robin, knockout or arena, with a clock and increment, real tiebreaks and a rating that moves
   from event to event. Your own games are played on the board against the player you are paired with:
   up to 2000 they play like people of their rating (Maia, with a human's use of the clock:
   engine/humanbot.py), above that Stockfish held to their rating. The other boards are decided by the
   players' ratings and finish over the next minutes, so the round goes on around you. Tournament games are
   played as in a real event: no take-backs, no hints, no evaluation.

   Everything is kept by the server (data/tournaments/), so the big screen (/tv) on a phone or a TV on the
   same Wi-Fi shows the same event, live. */
(() => {
  "use strict";
  const T = window.Tabula, TC = window.TourCore;
  if (!T || !TC) return;
  const { $, esc, S, LEVELS } = T;
  const LV = 400;                 // the players of the event on the board: LEVELS[400 + seed]
  const SPEED = 0.5;              // the other boards finish in half their clock time
  const FORMAT = { swiss: "Swiss", rr: "Round robin", ko: "Knockout", arena: "Arena" };
  const TCS = ["1+0", "3+0", "3+2", "5+0", "5+3", "10+0", "10+5", "15+10", "25+10", "45+15", "90+30"];
  let circuit = null, ev = null, past = [], view = "lobby", tab = "pairings", roundShown = null, ready = false, arenaAuto = null, creating = false;
  const now = () => Date.now();
  const sheet = T.makeSheet("tourneySheet", "Tournaments", "wide tn");
  const body = sheet.body;

  // ------------------------------------------------------------------ keeping it (on the server)
  const putT = {};
  function put(name, data, wait = 250) {
    clearTimeout(putT[name]);
    putT[name] = setTimeout(() => fetch(`/api/tour/store/${name}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }).catch(() => {}), wait);
  }
  const saveEv = () => put("current", ev || {});
  const saveCircuit = () => put("circuit", circuit);
  const savePast = () => put("past", { list: past });
  async function load() {
    const get = n => fetch(`/api/tour/store/${n}`).then(r => (r.ok ? r.json() : {})).catch(() => ({}));
    const [c, e, p] = await Promise.all([get("circuit"), get("current"), get("past")]);
    circuit = c && c.players ? c : null;
    ev = e && e.id ? e : null;
    past = (p && p.list) || [];
    ready = true;
    if (ev) ensureLevels();
    if (!sheet.wrap.hidden) paint();
  }
  function newCircuit(name, rating) {
    circuit = { v: 1, seed: (now() % 100000) + 7, players: TC.makePool((now() % 100000) + 7, 180),
      you: { name: name || "You", rating: Math.round(rating), games: 0, peak: Math.round(rating), history: [] }, h2h: {} };
    saveCircuit();
  }

  // ------------------------------------------------------------------ the players
  const P = id => ev.players.find(p => p.id === id);
  const you = () => ev && ev.players.find(p => p.you);
  const nm = p => (p ? TC.label(p) : "?");
  const hue = p => TC.hash(p.id + p.name) % 360;
  const initials = p => (p.you ? "You" : p.name.split(" ").map(w => w[0]).join("").slice(0, 2));
  const av = p => `<span class="tn-av${p.you ? " you" : ""}" style="--h:${hue(p)}">${esc(initials(p))}</span>`;
  const tchip = p => (p.title ? `<span class="tn-title">${p.title}</span>` : "");
  const pname = (p, rating = true) => p ? `${tchip(p)}<span class="tn-nm">${esc(p.you ? circuit.you.name : p.name)}</span>${rating ? `<span class="tn-rt">${p.start || p.rating}</span>` : ""}` : "";
  function levelFor(p) {
    const human = p.rating <= 2000;
    return {
      name: TC.label(p), tag: String(p.rating), gtag: String(p.rating), hue: hue(p), sf: true, lc0: true, chatty: 0, voice: "quiet", draws: "level",
      tourPlayer: true, rating: p.rating, time: human ? 0.5 : 1,
      ...(human ? { style: "human", humanBot: true } : { elo: Math.min(3190, Math.max(1320, p.rating)) }),
      desc: human ? `Plays like a ${p.rating} player` : `Stockfish held to ${p.rating}`,
      bio: `${TC.label(p)}, rated ${p.rating}. ${human ? "Plays the moves people of that rating play, mistakes included, and uses the clock like them." : "Stockfish 19 held to that rating."}`,
    };
  }
  function ensureLevels() { if (ev) ev.players.forEach((p, i) => { if (!p.you) LEVELS[LV + i] = levelFor(p); }); }
  const levelOf = id => LV + ev.players.findIndex(p => p.id === id);

  // the field: players from the circuit who fit the event, around the right strengths
  function pickField(cfg, n) {
    const me = circuit.you.rating, pool = circuit.players.slice();
    const r = TC.rng(now() % 1e9);
    const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    const f = cfg.field || "open";
    let ok;
    if (f === "around") ok = p => Math.abs(p.rating - me) <= 260;
    else if (f === "stronger") ok = p => p.rating >= me + 60 && p.rating <= me + 520;
    else if (f === "masters") ok = p => p.rating >= 2150;
    else if (f === "under") ok = p => p.rating < cfg.under;
    else ok = () => true;
    let cands = shuffle(pool.filter(ok));
    if (cands.length < n) {        // widen until there are enough
      const extra = shuffle(pool.filter(p => !cands.includes(p))).sort((a, b) => Math.abs(a.rating - me) - Math.abs(b.rating - me));
      cands = cands.concat(extra.slice(0, n - cands.length));
    }
    if (f === "open") {            // an open: a few strong players at the top, a long club tail
      cands.sort((a, b) => b.rating - a.rating);
      const top = cands.slice(0, 40), rest = shuffle(cands.slice(40));
      cands = shuffle(top).slice(0, Math.max(2, Math.round(n * 0.18))).concat(rest);
    }
    return cands.slice(0, n);
  }

  // ------------------------------------------------------------------ events
  const TEMPLATES = () => {
    const me = circuit ? circuit.you.rating : 1200, under = Math.max(1000, Math.ceil((me + 1) / 200) * 200);
    return [
      { key: "open", name: "Tabula Open", format: "swiss", tc: "15+10", size: 24, rounds: 7, field: "open", note: "The classic weekend open: seven rounds, every level." },
      { key: "blitz", name: "Friday Night Blitz", format: "swiss", tc: "3+2", size: 32, rounds: 9, field: "open", note: "Nine quick rounds against a big field." },
      { key: "under", name: `Rapid Swiss, under ${under}`, format: "swiss", tc: "10+5", size: 20, rounds: 5, field: "under", under, note: `Only players rated under ${under}.` },
      { key: "club", name: "Club Championship", format: "rr", tc: "25+10", size: 8, field: "around", note: "Eight players near your rating, everyone plays everyone." },
      { key: "ko", name: "Knockout Cup", format: "ko", tc: "5+3", size: 16, koLen: 2, field: "open", note: "Two-game matches, Armageddon if tied. Lose and you're out." },
      { key: "arena", name: "Blitz Arena", format: "arena", tc: "3+0", minutes: 30, size: 30, field: "around", note: "Thirty minutes, as many games as you can. Streaks score double." },
      { key: "masters", name: "Masters Invitational", format: "rr", tc: "15+10", size: 6, double: true, field: "masters", min: 2100, note: "Six masters, two games against each. By invitation: rating 2100 and up." },
    ];
  };
  function eligible(cfg) {
    const me = circuit.you.rating;
    if (cfg.min && me < cfg.min) return `By invitation: ${cfg.min} and up (you are ${me})`;
    if (cfg.field === "under" && me >= cfg.under) return `Only for players under ${cfg.under}`;
    return "";
  }
  function roundsFor(cfg) {
    if (cfg.format === "swiss") return cfg.rounds || Math.ceil(Math.log2(cfg.size)) + 2;
    if (cfg.format === "rr") return ((cfg.size % 2 ? cfg.size : cfg.size - 1) * (cfg.double ? 2 : 1));
    if (cfg.format === "ko") return Math.log2(cfg.size);
    return 0;
  }
  function describe(cfg) {
    const n = cfg.size;
    if (cfg.format === "arena") return `${cfg.minutes} minutes · ${n} players`;
    if (cfg.format === "ko") return `${n} players · ${roundsFor(cfg)} rounds · ${cfg.koLen === 2 ? "two-game matches" : "one game a match"}`;
    return `${n} players · ${roundsFor(cfg)} rounds`;
  }

  function enter(cfg) {
    const n = cfg.format === "ko" ? cfg.size : cfg.size;
    const field = pickField(cfg, n - 1).map(p => ({ id: p.id, name: p.name, title: p.title, rating: p.rating, start: p.rating }));
    const me = { id: "you", name: circuit.you.name, title: "", rating: circuit.you.rating, start: circuit.you.rating, you: true };
    const players = field.concat(me).sort((a, b) => b.start - a.start || (a.you ? 1 : -1));
    ev = { id: "e" + now(), name: cfg.name, format: cfg.format, tc: cfg.tc, cfg, created: now(), status: "running", players,
      rounds: [], halfByes: {}, withdrawn: [], roundsTotal: roundsFor(cfg) };
    if (cfg.format === "rr") ev.schedule = TC.roundRobin(players.map(p => p.id), !!cfg.double);
    if (cfg.format === "ko") ev.ko = { len: cfg.koLen || 1, rounds: [] };
    if (cfg.format === "arena") ev.arena = { start: now(), end: now() + cfg.minutes * 60000, games: [], busy: {}, seq: {}, pts: {}, berserk: false, last: {} };
    ensureLevels();
    if (cfg.format === "ko") koRound(); else if (cfg.format !== "arena") nextRound();
    view = "event"; tab = cfg.format === "ko" ? "bracket" : cfg.format === "arena" ? "board" : "pairings"; roundShown = null;
    saveEv(); paint();
    T.toast(`Entered ${cfg.name}: you are seed ${players.findIndex(p => p.you) + 1} of ${players.length}`, 2400);
  }

  // a board between two others: decided now, revealed when it finishes
  function simBoard(g, salt) {
    const r = TC.rng(TC.hash(ev.id + ":" + salt + ":" + g.w + ":" + g.b));
    const res = TC.simulate(P(g.w), P(g.b), ev.tc, r, !!g.armageddon);
    g.sim = res; g.startAt = now(); g.endsAt = now() + Math.max(25000, res.secs * 1000 * SPEED * (0.8 + r() * 0.4));
  }
  function reveal(force) {
    if (!ev || ev.status !== "running") return false;
    let changed = false;
    const t = now();
    const show = g => { if (g.sim && !g.result && (force || t >= g.endsAt)) { Object.assign(g, { result: g.sim.result, reason: g.sim.reason, plies: g.sim.plies }); delete g.sim; changed = true; } };
    ev.rounds.forEach(rd => rd.forEach(show));
    if (ev.ko) ev.ko.rounds.forEach(rd => rd.forEach(m => m.games.forEach(show)));
    if (ev.arena) changed = arenaTick(force) || changed;
    if (changed) { progress(); saveEv(); }
    return changed;
  }

  // ---------------- Swiss and round robin
  function nextRound() {
    const r = ev.rounds.length;
    if (r >= ev.roundsTotal) return finish();
    let pairs = ev.format === "rr" ? ev.schedule[r].map(g => ({ ...g })) : TC.swissRound(ev, r);
    pairs.forEach((g, i) => {
      g.board = i + 1;
      if (g.bye) { if (ev.format === "rr") g.zero = true; return; }
      const out = ev.withdrawn;
      if (out.includes(g.w) || out.includes(g.b)) {
        g.forfeit = true; g.result = out.includes(g.w) && out.includes(g.b) ? "0-1" : out.includes(g.w) ? "0-1" : "1-0"; g.reason = "forfeit"; return;
      }
      if (g.w === "you" || g.b === "you") { g.you = true; return; }
      simBoard(g, r);
    });
    ev.rounds.push(pairs);
    roundShown = null;
  }
  function roundDone(rd) { return rd.every(g => g.bye || g.result); }
  function progress() {
    if (!ev || ev.status !== "running") return;
    if (ev.format === "swiss" || ev.format === "rr") {
      const rd = ev.rounds[ev.rounds.length - 1];
      if (rd && roundDone(rd)) {
        if (ev.rounds.length >= ev.roundsTotal) finish();
        else { nextRound(); T.toast(`Round ${ev.rounds.length} is paired`, 1800); }
      }
    } else if (ev.format === "ko") koProgress();
  }

  // ---------------- knockout
  const koName = (r, total) => { const left = total - r; return left === 1 ? "Final" : left === 2 ? "Semifinals" : left === 3 ? "Quarterfinals" : `Round of ${2 ** left}`; };
  function koRound() {
    const rounds = ev.ko.rounds, r = rounds.length;
    let pairs;
    if (!r) {
      const order = TC.bracketOrder(ev.players.length);
      pairs = []; for (let i = 0; i < order.length; i += 2) pairs.push([ev.players[order[i] - 1].id, ev.players[order[i + 1] - 1].id]);
    } else {
      const w = rounds[r - 1].map(m => m.winner);
      pairs = []; for (let i = 0; i < w.length; i += 2) pairs.push([w[i], w[i + 1]]);
    }
    const ms = pairs.map(([a, b], i) => ({ a, b, games: [], you: a === "you" || b === "you", n: i + 1 }));
    ms.forEach(m => koNextGame(m, r));
    rounds.push(ms);
  }
  function koNextGame(m, r) {
    const st = TC.matchState(m, ev.ko.len);
    if (st.done) { m.winner = st.winner; m.arma = !!st.armageddon; return false; }
    const k = m.games.length;
    let g;
    if (st.needArmageddon) {
      const rr = TC.rng(TC.hash(ev.id + "arma" + m.a + m.b));
      const aWhite = rr() < 0.5;
      g = { w: aWhite ? m.a : m.b, b: aWhite ? m.b : m.a, armageddon: true };
    } else {
      const aWhite = k % 2 === 0 ? (TC.hash(ev.id + m.a + m.b) % 2 === 0) : m.games[0].w !== m.a;
      g = { w: aWhite ? m.a : m.b, b: aWhite ? m.b : m.a };
    }
    if (m.you) g.you = true; else simBoard(g, `ko${r}.${k}`);
    m.games.push(g);
    return true;
  }
  function koProgress() {
    const rounds = ev.ko.rounds, r = rounds.length - 1, rd = rounds[r];
    let all = true;
    rd.forEach(m => {
      if (m.winner) return;
      const last = m.games[m.games.length - 1];
      if (last && !last.result) { all = false; return; }
      if (koNextGame(m, r)) all = false;
    });
    if (all && rd.every(m => m.winner)) {
      if (rd.length === 1) finish();
      else { koRound(); T.toast(`${koName(rounds.length - 1, Math.log2(ev.players.length))} are paired`, 1800); }
    }
  }

  // ---------------- arena
  function arenaTick(force) {
    const A = ev.arena;
    let changed = false;
    const t = force ? Math.max(now(), A.end) : now();
    // finished games count if they ended in time
    for (const g of A.games) {
      if (g.sim && !g.result && (force || t >= g.endsAt)) {
        Object.assign(g, { result: g.sim.result, reason: g.sim.reason, plies: g.sim.plies }); delete g.sim;
        if (g.endsAt <= A.end) arenaScore(g);
        changed = true;
      }
    }
    // pair the free players among the others: like with like, never the same twice running
    if (t < A.end) {
      const busy = new Set(A.games.filter(g => !g.result).flatMap(g => [g.w, g.b]));
      const free = ev.players.filter(p => !p.you && !busy.has(p.id)).sort((a, b) => (A.pts[b.id] || 0) - (A.pts[a.id] || 0) || b.start - a.start);
      const r = TC.rng(TC.hash(ev.id + A.games.length));
      while (free.length >= 2) {
        const a = free.shift();
        if (r() < 0.25) continue;            // a breather between games
        let j = free.findIndex(x => A.last[a.id] !== x.id);
        if (j < 0) j = 0;
        const b = free.splice(j, 1)[0];
        const w = r() < 0.5 ? a : b, bl = w === a ? b : a;
        const g = { w: w.id, b: bl.id, n: A.games.length + 1 };
        simBoard(g, "a" + A.games.length);
        g.startAt = t;
        A.games.push(g); A.last[a.id] = b.id; A.last[b.id] = a.id;
        changed = true;
      }
    }
    if (t >= A.end && ev.status === "running" && !A.games.some(g => !g.result && g.you)) {
      A.games.filter(g => g.sim).forEach(g => { Object.assign(g, { result: g.sim.result, reason: g.sim.reason, plies: g.sim.plies, late: true }); delete g.sim; });
      finish(); changed = true;
    }
    return changed;
  }
  function arenaScore(g) {
    const A = ev.arena;
    for (const [id, side] of [[g.w, 0], [g.b, 1]]) {
      const s = TC.PTS[g.result][side];
      const seq = (A.seq[id] = A.seq[id] || []);
      const { pts, fire } = TC.arenaPoints(seq, s, g.berserk && id === "you", g.plies || 40);
      seq.push(s);
      A.pts[id] = (A.pts[id] || 0) + pts;
      (g.pts = g.pts || {})[id] = pts; (g.fire = g.fire || {})[id] = fire;
    }
  }
  function arenaPair() {
    const A = ev.arena;
    if (now() >= A.end - 20000) { T.toast("Too late to start another game", 1800); return; }
    if (A.games.some(g => g.you && !g.result)) { playMine(); return; }
    const busy = new Set(A.games.filter(g => !g.result).flatMap(g => [g.w, g.b]));
    const mine = A.pts.you || 0;
    let cands = ev.players.filter(p => !p.you && !busy.has(p.id) && A.last.you !== p.id);
    if (!cands.length) cands = ev.players.filter(p => !p.you && A.last.you !== p.id);
    cands.sort((a, b) => Math.abs((A.pts[a.id] || 0) - mine) * 60 + Math.abs(a.start - circuit.you.rating) - (Math.abs((A.pts[b.id] || 0) - mine) * 60 + Math.abs(b.start - circuit.you.rating)));
    const opp = cands[Math.floor(Math.random() * Math.min(3, cands.length))];
    // the one who has had White less takes it
    const whites = id => A.games.filter(g => g.w === id && g.result).length - A.games.filter(g => g.b === id && g.result).length;
    const youWhite = whites("you") < whites(opp.id) || (whites("you") === whites(opp.id) && Math.random() < 0.5);
    const g = { w: youWhite ? "you" : opp.id, b: youWhite ? opp.id : "you", you: true, n: A.games.length + 1, berserk: !!A.berserk, startAt: now() };
    A.games.push(g); A.last.you = opp.id; A.last[opp.id] = "you";
    A.berserk = false;
    saveEv(); playMine();
  }

  // ------------------------------------------------------------------ your game
  function myGame() {
    if (!ev || ev.status !== "running") return null;
    if (ev.format === "arena") { const g = ev.arena.games.find(x => x.you && !x.result); return g ? { g, label: `Game ${ev.arena.games.filter(x => x.you).length}` } : null; }
    if (ev.format === "ko") {
      const r = ev.ko.rounds.length - 1, m = ev.ko.rounds[r].find(x => x.you && !x.winner);
      if (!m) return null;
      const g = m.games[m.games.length - 1];
      if (!g || g.result) return null;
      return { g, m, label: `${koName(r, Math.log2(ev.players.length))}${g.armageddon ? ", Armageddon" : `, game ${m.games.length}`}` };
    }
    const rd = ev.rounds[ev.rounds.length - 1], g = rd && rd.find(x => x.you && !x.result);
    return g ? { g, label: `Round ${ev.rounds.length}`, board: g.board } : null;
  }
  function playMine() {
    const mg = myGame(); if (!mg) return;
    const { g } = mg;
    ensureLevels();
    const youWhite = g.w === "you", opp = P(youWhite ? g.b : g.w);
    const [m, i] = ev.tc.split("+").map(Number);
    let clocks = null;
    if (g.armageddon) clocks = youWhite ? { you: [5, 0], eng: [4, 0] } : { you: [4, 0], eng: [5, 0] };
    else if (g.berserk) clocks = { you: [m / 2, 0], eng: [m, i] };
    g.started = now(); g.interrupted = false;
    saveEv();
    T.newGame({ color: youWhite ? "w" : "b", level: levelOf(opp.id), tc: ev.tc, clocks, random: false,
      tour: { id: ev.id, name: ev.name, roundLabel: mg.label, key: gameKey(g) },
      opp: { name: TC.label(opp), rating: opp.start },
      label: `${ev.name} · ${mg.label}${mg.board ? ` · board ${mg.board}` : ""} · vs ${TC.label(opp)} (${opp.start})${g.armageddon ? " · a draw goes to Black" : g.berserk ? " · berserk" : ""}` });
    sheet.close();
    pushLive(true);
  }
  const gameKey = g => `${g.w}|${g.b}|${g.n || g.board || 0}|${g.armageddon ? "A" : ""}`;
  function findByKey(key) {
    const all = ev.format === "arena" ? ev.arena.games : ev.format === "ko" ? ev.ko.rounds.flat().flatMap(m => m.games) : ev.rounds.flat();
    return all.find(g => g.you && !g.result && gameKey(g) === key);
  }

  T.on("gameover", info => {
    const tour = info && info.meta && info.meta.tour;
    restoreOver();
    if (!tour || !ev || tour.id !== ev.id || !info.result || info.result === "*") return;
    const g = findByKey(tour.key);
    if (!g) return;
    let result = info.result, reason = info.reason;
    if (g.armageddon && result === "1/2-1/2") { result = "0-1"; reason = "draw: Black wins the Armageddon"; }
    Object.assign(g, { result, reason, plies: (info.moves || []).length, played: true, endsAt: now() });
    if (ev.arena) { if (g.endsAt <= ev.arena.end + 60000) arenaScore(g); }
    const oppId = g.w === "you" ? g.b : g.w, s = TC.PTS[result][g.w === "you" ? 0 : 1];
    const h = (circuit.h2h[oppId] = circuit.h2h[oppId] || { w: 0, d: 0, l: 0 });
    h[s === 1 ? "w" : s === 0 ? "l" : "d"]++;
    progress(); saveEv(); saveCircuit();
    pushLive(true);
    setTimeout(() => overButtons(s), 60);
    if (ev && ev.format === "arena" && ev.status === "running" && now() < ev.arena.end - 30000) arenaAuto = now() + 8000;
  });
  T.on("game", () => {          // a tournament game left before its end can be started again
    const st = T.state();
    if (st.meta && st.meta.tour && !st.over && ev) { const g = findByKey(st.meta.tour.key); if (g) { g.interrupted = true; saveEv(); } }
  });
  // the game-over card of a tournament game: back to the event instead of a rematch
  function overButtons(score) {
    const box = $("#overSheet .sheetbtns"); if (!box) return;
    $("#overRematch").hidden = true; $("#overNew").hidden = true;
    let b = $("#overTour");
    if (!b) { b = document.createElement("button"); b.id = "overTour"; b.className = "btn big primary"; box.appendChild(b); b.onclick = () => { $("#overSheet").hidden = true; open(); }; }
    b.hidden = false;
    b.textContent = ev && ev.status === "done" ? "Final standings" : "Back to the tournament";
    const live = liveDelta();
    const card = $("#overCard");
    if (card && !$("#overTourNote")) card.insertAdjacentHTML("afterend", `<p class="tn-overnote" id="overTourNote"></p>`);
    const note = $("#overTourNote");
    if (note) note.textContent = `${score === 1 ? "A win" : score === 0 ? "A loss" : "A draw"} for the tournament. Rating change so far: ${fmtD(live)}.`;
  }
  function restoreOver() {
    const b = $("#overTour"); if (b) b.hidden = true;
    const n = $("#overTourNote"); if (n) n.remove();
    if ($("#overRematch")) $("#overRematch").hidden = false;
    if ($("#overNew")) $("#overNew").hidden = false;
  }

  // ------------------------------------------------------------------ ratings
  function allGames() {
    if (!ev) return [];
    if (ev.format === "arena") return ev.arena.games.filter(g => g.result && !g.forfeit && (g.endsAt <= ev.arena.end || g.you));
    if (ev.format === "ko") return ev.ko.rounds.flat().flatMap(m => m.games).filter(g => g.result && !g.forfeit);
    return ev.rounds.flat().filter(g => g.result && !g.bye && !g.forfeit);
  }
  // the rating change of a player from this event's games, from the ratings at the start (as FIDE does)
  function deltaFor(id) {
    const p = P(id); let d = 0;
    const games = id === "you" ? circuit.you.games : 60;
    for (const g of allGames()) {
      if (g.w !== id && g.b !== id) continue;
      const opp = P(g.w === id ? g.b : g.w), s = TC.PTS[g.result][g.w === id ? 0 : 1];
      d += TC.eloDelta(p.start, games, opp.start, s);
    }
    return d;
  }
  const liveDelta = () => (ev ? deltaFor("you") : 0);
  const fmtD = d => (d >= 0 ? "+" : "−") + Math.abs(d).toFixed(1);
  function myScore() {
    let s = 0, n = 0;
    for (const g of allGames()) if (g.w === "you" || g.b === "you") { s += TC.PTS[g.result][g.w === "you" ? 0 : 1]; n++; }
    if (ev.rounds) for (const g of ev.rounds.flat()) if (g.bye && g.w === "you") { s += g.half ? 0.5 : g.zero ? 0 : 1; }
    return { s, n };
  }

  function finish() {
    if (!ev || ev.status === "done") return;
    // the boards still going finish now
    ev.rounds.forEach(rd => rd.forEach(g => { if (g.sim) { Object.assign(g, { result: g.sim.result, reason: g.sim.reason, plies: g.sim.plies }); delete g.sim; } }));
    ev.status = "done"; ev.ended = now();
    const order = ranking();
    const place = order.findIndex(r => r.id === "you") + 1;
    // ratings: you and every player of the circuit who played
    const before = circuit.you.rating;
    const played = allGames().filter(g => g.w === "you" || g.b === "you").length;
    const d = deltaFor("you");
    circuit.you.rating = Math.round(before + d);
    circuit.you.games += played;
    circuit.you.peak = Math.max(circuit.you.peak || 0, circuit.you.rating);
    for (const p of ev.players) {
      if (p.you) continue;
      const cp = circuit.players.find(x => x.id === p.id);
      if (cp) { cp.rating = Math.round(cp.rating + deltaFor(p.id)); cp.games += allGames().filter(g => g.w === p.id || g.b === p.id).length; cp.peak = Math.max(cp.peak || 0, cp.rating); }
    }
    const { s, n } = myScore();
    const perfRow = ev.format === "swiss" || ev.format === "rr" ? TC.standings(ev).find(r => r.id === "you") : null;
    const opps = allGames().filter(g => g.w === "you" || g.b === "you").map(g => P(g.w === "you" ? g.b : g.w).start);
    const perf = perfRow ? perfRow.perf : TC.performance(opps, allGames().filter(g => g.w === "you" || g.b === "you").reduce((a, g) => a + TC.PTS[g.result][g.w === "you" ? 0 : 1], 0));
    const summary = { id: ev.id, name: ev.name, format: ev.format, tc: ev.tc, date: ev.ended, place, of: ev.players.length, score: s, games: n,
      points: ev.arena ? ev.arena.pts.you || 0 : null, perf, before, after: circuit.you.rating, winner: order[0] ? TC.label(P(order[0].id)) : "", withdrawn: ev.withdrawn.includes("you") };
    circuit.you.history.push({ date: ev.ended, event: ev.name, before, after: circuit.you.rating, place, of: ev.players.length });
    past.unshift(summary); past = past.slice(0, 40);
    ev.summary = summary;
    saveEv(); saveCircuit(); savePast();
    pushLive(true);
  }
  // final order for any format
  function ranking() {
    if (ev.format === "swiss" || ev.format === "rr") return TC.standings(ev).map(r => ({ id: r.id }));
    if (ev.format === "arena") {
      const A = ev.arena;
      return ev.players.map(p => ({ id: p.id, pts: A.pts[p.id] || 0 })).sort((a, b) => b.pts - a.pts || P(b.id).start - P(a.id).start);
    }
    // knockout: by the round each went out in, then seed
    const out = {};
    ev.ko.rounds.forEach((rd, r) => rd.forEach(m => { if (m.winner) { const l = m.winner === m.a ? m.b : m.a; out[l] = r; } }));
    const champ = ev.ko.rounds[ev.ko.rounds.length - 1][0].winner;
    return ev.players.map(p => ({ id: p.id, r: p.id === champ ? 99 : out[p.id] ?? -1 })).sort((a, b) => b.r - a.r || P(b.id).start - P(a.id).start);
  }

  function withdraw() {
    if (!ev || ev.status !== "running") return;
    if (!ev.withdrawn.includes("you")) ev.withdrawn.push("you");
    const mg = myGame();
    if (mg) Object.assign(mg.g, { result: mg.g.w === "you" ? "0-1" : "1-0", reason: "withdrew", forfeit: true });
    if (ev.format === "ko") { const m = ev.ko.rounds[ev.ko.rounds.length - 1].find(x => x.you && !x.winner); if (m) m.winner = m.a === "you" ? m.b : m.a; }
    fastForward();
  }
  // play out the rest without you (after withdrawing, or being knocked out and skipping ahead)
  function fastForward() {
    let guard = 0;
    while (ev.status === "running" && guard++ < 200) {
      if (ev.format === "arena") { ev.arena.end = Math.min(ev.arena.end, now()); arenaTick(true); finish(); break; }
      reveal(true);
      progress();
      if (ev.format === "swiss" || ev.format === "rr") { const rd = ev.rounds[ev.rounds.length - 1]; rd.forEach(g => { if (g.you && !g.result) Object.assign(g, { result: g.w === "you" ? "0-1" : "1-0", reason: "forfeit", forfeit: true }); }); }
      if (ev.format === "ko") ev.ko.rounds[ev.ko.rounds.length - 1].forEach(m => m.games.forEach(g => { if (g.you && !g.result) Object.assign(g, { result: g.w === "you" ? "0-1" : "1-0", reason: "forfeit", forfeit: true }); }));
    }
    saveEv(); paint();
  }

  // ------------------------------------------------------------------ the big screen feed (your game, live)
  let liveT = 0, lastLive = "";
  function pushLive(force) {
    const st = T.state();
    const inGame = st.mode === "play" && st.meta && st.meta.tour && ev && st.meta.tour.id === ev.id;
    const data = inGame ? { event: ev.id, fen: st.game.fen(), last: st.hist.length ? T.uciOf(st.hist[st.hist.length - 1]) : null, ply: st.hist.length,
      white: st.meta.human === "w" ? { name: circuit.you.name, rating: circuit.you.rating, you: true } : st.meta.opp,
      black: st.meta.human === "b" ? { name: circuit.you.name, rating: circuit.you.rating, you: true } : st.meta.opp,
      clocks: T.clocks(), turn: st.game.turn(), over: st.over, label: st.meta.tour.roundLabel, at: now() } : { event: ev ? ev.id : null, idle: true, at: now() };
    const sig = JSON.stringify({ ...data, at: 0, clocks: null });
    if (!force && sig === lastLive && now() - liveT < 4000) return;
    lastLive = sig; liveT = now();
    put("live", data, 0);
  }
  T.on("render", () => { if (T.inTour && T.inTour()) pushLive(); });
  setInterval(() => { if (T.inTour && T.inTour()) pushLive(true); }, 3000);

  // ------------------------------------------------------------------ painting
  function open() { sheet.open(); if (!ready) { body.innerHTML = `<p class="tn-wait">Loading…</p>`; load().then(paint); return; } reveal(); paint(); }
  const P2 = x => (x % 1 ? (x >= 1 ? Math.floor(x) : "") + "½" : String(x));
  const resTxt = r => ({ "1-0": "1–0", "0-1": "0–1", "1/2-1/2": "½–½" }[r] || "");

  function paint() {
    if (sheet.wrap.hidden) return;
    if (!circuit) { body.innerHTML = setupHtml(); return; }
    if (view === "event" && ev) body.innerHTML = eventHtml();
    else body.innerHTML = lobbyHtml();
  }

  function setupHtml() {
    const guess = Math.round((+S.humanRating || 1200) / 10) * 10;
    return `<section class="tn-setup"><h3>Join the circuit</h3>
      <p>You'll play rated events against a circuit of 180 players with names and ratings. Up to 2000 they play like real people of their rating; above that, Stockfish held to it. Your rating goes up and down with your results, event after event.</p>
      <label class="tn-field"><span>Your name on the pairings</span><input id="tnName" maxlength="28" value="${esc(T.S.playerName || "You")}"></label>
      <label class="tn-field"><span>Your rating: Lichess, Chess.com, FIDE or a fair guess</span>
        <div class="tn-rate"><input type="range" id="tnRate" min="400" max="2800" step="10" value="${guess}"><output id="tnRateOut">${guess}</output></div></label>
      <p class="tn-small">Your first 30 games move it faster (K 40), so a wrong guess corrects itself.</p>
      <button class="btn primary big" data-tn="join">Join</button></section>`;
  }

  function lobbyHtml() {
    const y = circuit.you;
    const rank = circuit.players.filter(p => p.rating > y.rating).length + 1;
    const hist = y.history.slice(-12);
    const spark = hist.length >= 2 ? (() => {
      const vs = [hist[0].before, ...hist.map(h => h.after)], lo = Math.min(...vs), hi = Math.max(...vs), w = 160, h = 36;
      const pts = vs.map((v, i) => `${(i / (vs.length - 1) * w).toFixed(1)},${(h - 3 - (hi === lo ? 0.5 : (v - lo) / (hi - lo)) * (h - 6)).toFixed(1)}`).join(" ");
      return `<svg class="tn-spark" viewBox="0 0 ${w} ${h}" aria-label="Your rating over your last events"><polyline points="${pts}"/></svg>`;
    })() : "";
    const cur = ev && ev.status === "running" ? `<div class="tn-resume"><div><b>${esc(ev.name)}</b><span>${FORMAT[ev.format]} · ${ev.tc} · in progress</span></div><button class="btn primary" data-tn="resume">Back to it</button></div>` : "";
    const cards = TEMPLATES().map(c => {
      const no = eligible(c);
      return `<article class="tn-ev ${c.format}"><div class="tn-ev-top"><span class="tn-fmt">${FORMAT[c.format]}</span><span class="tn-tc">${c.tc}</span></div>
        <h4>${esc(c.name)}</h4><p class="tn-ev-meta">${describe(c)}</p><p class="tn-ev-note">${esc(c.note)}</p>
        ${no ? `<p class="tn-ev-no">${esc(no)}</p>` : `<button class="btn small${ev && ev.status === "running" ? "" : " primary"}" data-tn="enter" data-k="${c.key}">Enter</button>`}</article>`;
    }).join("");
    const pastRows = past.slice(0, 8).map(e => `<li><span class="tn-p-place">${e.withdrawn ? "–" : ordinal(e.place)}</span><span class="tn-p-name"><b>${esc(e.name)}</b><em>${FORMAT[e.format]} · ${e.tc} · ${e.format === "arena" ? `${e.points} points` : `${P2(e.score)}/${e.games}`}${e.perf ? ` · performance ${e.perf}` : ""}</em></span><span class="tn-p-d ${e.after >= e.before ? "up" : "down"}">${e.after - e.before >= 0 ? "+" : "−"}${Math.abs(e.after - e.before)}</span></li>`).join("");
    return `<div class="tn-lobby">
      <section class="tn-me"><div class="tn-me-rt"><span>Your rating</span><b>${y.rating}</b>${y.games < 30 ? `<em title="Fewer than 30 rated games: it still moves fast">provisional</em>` : ""}</div>
        <dl><div><dt>Games</dt><dd>${y.games}</dd></div><div><dt>Peak</dt><dd>${y.peak}</dd></div><div><dt>Circuit</dt><dd>#${rank} of ${circuit.players.length + 1}</dd></div></dl>${spark}</section>
      ${cur}
      <h3 class="tn-h">Events</h3>
      <div class="tn-evs">${cards}<article class="tn-ev custom"><h4>Your own event</h4><p class="tn-ev-note">Pick the format, clock, size and field.</p><button class="btn small" data-tn="custom">Create</button></article></div>
      ${creating ? customHtml() : ""}
      ${pastRows ? `<h3 class="tn-h">Your events</h3><ul class="tn-past">${pastRows}</ul>` : ""}
      <p class="tn-foot">Opponents up to 2000 play like people of their rating (Maia); above that, Stockfish held to their rating. The boards you don't play on are decided by the players' ratings.</p>
    </div>`;
  }
  const ordinal = n => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th");
  function customHtml() {
    const opt = (v, l, sel) => `<option value="${v}"${sel ? " selected" : ""}>${l}</option>`;
    return `<section class="tn-custom" id="tnCustom"><h3 class="tn-h">Your own event</h3><div class="tn-grid">
      <label class="tn-field"><span>Name</span><input id="cName" maxlength="40" value="My Tabula Tournament"></label>
      <label class="tn-field"><span>Format</span><select id="cFmt">${opt("swiss", "Swiss", 1)}${opt("rr", "Round robin")}${opt("ko", "Knockout")}${opt("arena", "Arena")}</select></label>
      <label class="tn-field"><span>Clock</span><select id="cTc">${TCS.map(t => opt(t, t, t === "5+3")).join("")}</select></label>
      <label class="tn-field"><span>Players</span><select id="cSize"></select></label>
      <label class="tn-field" id="cRoundsBox"><span>Rounds</span><select id="cRounds"></select></label>
      <label class="tn-field" id="cKoBox" hidden><span>Matches</span><select id="cKo">${opt(1, "One game")}${opt(2, "Two games", 1)}</select></label>
      <label class="tn-field" id="cMinBox" hidden><span>Length</span><select id="cMin">${[15, 30, 45, 60, 90].map(m => opt(m, m + " minutes", m === 30)).join("")}</select></label>
      <label class="tn-field" id="cDblBox" hidden><span>Games against each</span><select id="cDbl">${opt(0, "One", 1)}${opt(1, "Two")}</select></label>
      <label class="tn-field"><span>Field</span><select id="cField">${opt("around", "Around my rating", 1)}${opt("open", "Open: every level")}${opt("stronger", "Stronger than me")}${opt("masters", "Masters (2150+)")}</select></label>
      </div><div class="tn-custom-go"><button class="btn ghost" data-tn="nocustom">Cancel</button><button class="btn primary" data-tn="create">Enter it</button></div></section>`;
  }
  function syncCustom() {
    const f = $("#cFmt"); if (!f) return;
    const fmt = f.value, size = $("#cSize"), keep = +size.value;
    const sizes = fmt === "ko" ? [4, 8, 16, 32] : fmt === "rr" ? [4, 5, 6, 7, 8, 9, 10, 11, 12] : fmt === "arena" ? [10, 20, 30, 50] : [8, 10, 12, 16, 20, 24, 32, 48, 64];
    const def = fmt === "ko" ? 16 : fmt === "rr" ? 8 : fmt === "arena" ? 30 : 24;
    size.innerHTML = sizes.map(n => `<option value="${n}"${n === (sizes.includes(keep) ? keep : def) ? " selected" : ""}>${n}</option>`).join("");
    $("#cRoundsBox").hidden = fmt !== "swiss"; $("#cKoBox").hidden = fmt !== "ko"; $("#cMinBox").hidden = fmt !== "arena"; $("#cDblBox").hidden = fmt !== "rr";
    if (fmt === "swiss") {
      const n = +size.value, max = Math.min(11, n - 1), rec = Math.min(max, Math.ceil(Math.log2(n)) + 2), r = $("#cRounds"), was = +r.value;
      r.innerHTML = Array.from({ length: max - 2 }, (_, k) => k + 3).map(k => `<option value="${k}"${k === (was && was <= max ? was : rec) ? " selected" : ""}>${k}${k === rec ? " (usual)" : ""}</option>`).join("");
    }
  }

  // ---------------- the event
  function eventHtml() {
    const y = you(), done = ev.status === "done";
    const fmt = FORMAT[ev.format];
    let where = "";
    if (ev.format === "swiss" || ev.format === "rr") where = done ? "Final" : `Round ${ev.rounds.length} of ${ev.roundsTotal}`;
    else if (ev.format === "ko") where = done ? "Final" : koName(ev.ko.rounds.length - 1, Math.log2(ev.players.length));
    else where = done ? "Final" : `${Math.max(0, Math.ceil((ev.arena.end - now()) / 60000))} min left`;
    const tabs = ev.format === "ko" ? [["bracket", "Bracket"], ["matches", "Matches"]] : ev.format === "arena" ? [["board", "Leaderboard"], ["games", "Games"]]
      : [["pairings", "Pairings"], ["standings", "Standings"], ["cross", "Crosstable"]];
    if (!tabs.some(t => t[0] === tab)) tab = tabs[0][0];
    return `<div class="tn-event">
      <header class="tn-ehead"><div><button class="lnk tn-back" data-tn="lobby">Tournaments</button><h3>${esc(ev.name)}</h3>
        <p>${fmt} · ${ev.tc} · ${ev.players.length} players · <b>${where}</b></p></div>
        <div class="tn-eacts"><button class="btn small" data-tn="tv" title="Pairings, standings and your game for a TV or a second screen (open it on any device on your Wi-Fi)">Big screen</button>
        ${!done ? `<details class="tn-more"><summary class="btn small ghost">More</summary><div class="tn-menu">
          ${(ev.format === "swiss") && ev.rounds.length < ev.roundsTotal - 1 && !(ev.halfByes[ev.rounds.length] || []).includes("you") && !Object.values(ev.halfByes).flat().includes("you") ? `<button data-tn="halfbye">Half-point bye next round</button>` : ""}
          <button data-tn="finishboards">Finish the other boards now</button>
          <button data-tn="withdraw" class="danger">Withdraw</button></div></details>` : ""}</div></header>
      ${done ? finalHtml() : youHtml(y)}
      <nav class="tn-tabs" role="tablist">${tabs.map(([k, l]) => `<button role="tab" aria-selected="${tab === k}" class="${tab === k ? "on" : ""}" data-tab="${k}">${l}</button>`).join("")}</nav>
      <div class="tn-panel">${panelHtml()}</div>
      <p class="tn-foot">${ev.format === "arena" ? "Win 2, draw 1. After two wins in a row every result counts double until you fail to win. Berserk halves your clock for an extra point on a win." : ev.format === "ko" ? "Two-game matches swap colours; a tied match goes to one Armageddon game (White 5 minutes, Black 4, a draw goes to Black)." : ev.format === "rr" ? "Tiebreaks: Sonneborn-Berger, then direct encounter, then wins." : "Tiebreaks: Buchholz cut 1, Buchholz, Sonneborn-Berger, then wins. A bye or forfeit counts as a draw against yourself for Buchholz."} Boards without you are decided by the players' ratings.</p>
    </div>`;
  }
  function stat() {
    const st = myScore(), d = liveDelta();
    let place = "";
    const order = ranking(), i = order.findIndex(r => r.id === "you");
    if (i >= 0 && ev.format !== "ko") place = `${ordinal(i + 1)} of ${ev.players.length}`;
    return `<dl class="tn-stats">${ev.format === "arena" ? "" : `<div><dt>Score</dt><dd>${P2(st.s)}/${st.n + (ev.rounds ? ev.rounds.flat().filter(g => g.bye && g.w === "you").length : 0)}</dd></div>`}
      ${place ? `<div><dt>Place</dt><dd>${place}</dd></div>` : ""}<div><dt>Rating</dt><dd>${circuit.you.rating} <span class="${d >= 0 ? "up" : "down"}">${fmtD(d)}</span></dd></div></dl>`;
  }
  function h2hText(id) {
    const h = circuit.h2h[id]; if (!h || !(h.w + h.d + h.l)) return "First meeting";
    const s = h.w + h.d / 2, o = h.l + h.d / 2;
    return `${s > o ? "You lead" : s < o ? "You trail" : "Level"} ${P2(s)}–${P2(o)} in ${h.w + h.d + h.l} game${h.w + h.d + h.l === 1 ? "" : "s"}`;
  }
  function youHtml(y) {
    if (ev.withdrawn.includes("you")) return `<section class="tn-you"><p>You withdrew. The event is played out without you.</p>${stat()}</section>`;
    if (ev.format === "arena") return arenaYou();
    const mg = myGame();
    if (mg) {
      const g = mg.g, youWhite = g.w === "you", opp = P(youWhite ? g.b : g.w);
      const exp = TC.expected(circuit.you.rating, opp.start);
      return `<section class="tn-you next"><div class="tn-next-l"><span class="tn-kicker">${esc(mg.label)}${mg.board ? ` · Board ${mg.board}` : ""}</span>
          <div class="tn-vs">${av(opp)}<div><b>${pname(opp)}</b><span>${esc(h2hText(opp.id))} · you have ${youWhite ? "White" : "Black"} · expected score ${Math.round(exp * 100)}%</span></div></div>
          ${g.armageddon ? `<p class="tn-arma">Armageddon: White has 5 minutes, Black 4, and a draw goes to Black.</p>` : ""}</div>
        <div class="tn-next-r">${stat()}<button class="btn primary big" data-tn="play">${g.interrupted ? "Start it again" : `Play ${mg.label.toLowerCase().startsWith("round") ? mg.label.toLowerCase() : "your game"}`}</button></div></section>`;
    }
    // waiting: the others are still playing, or you are out
    let msg = "";
    if (ev.format === "ko") {
      const out = ev.ko.rounds.flat().find(m => m.you && m.winner && m.winner !== "you");
      msg = out ? `You were knocked out in the ${koName(ev.ko.rounds.findIndex(rd => rd.includes(out)), Math.log2(ev.players.length)).toLowerCase()} by ${esc(TC.label(P(out.winner)))}. The rest is played without you.` : "Waiting for the other matches.";
      if (out) return `<section class="tn-you"><p>${msg}</p>${stat()}<button class="btn" data-tn="skip">Skip to the end</button></section>`;
    } else {
      const rd = ev.rounds[ev.rounds.length - 1] || [];
      const mine = rd.find(g => g.w === "you" || g.b === "you");
      const left = rd.filter(g => !g.result && !g.bye).length;
      msg = mine && mine.bye ? `You have a ${mine.half ? "half-point" : mine.zero ? "" : "one-point "}bye this round.` : "Your game is done.";
      msg += left ? ` ${left} board${left === 1 ? " is" : "s are"} still playing.` : "";
    }
    return `<section class="tn-you"><p>${msg}</p>${stat()}<button class="btn" data-tn="finishboards">Finish the other boards now</button></section>`;
  }
  function arenaYou() {
    const A = ev.arena, left = Math.max(0, A.end - now()), mm = Math.floor(left / 60000), ss = Math.floor(left / 1000) % 60;
    const seq = A.seq.you || [], fire = seq.length >= 2 && seq[seq.length - 1] === 1 && seq[seq.length - 2] === 1;
    const auto = arenaAuto && arenaAuto > now() ? Math.ceil((arenaAuto - now()) / 1000) : 0;
    const playing = A.games.some(g => g.you && !g.result);
    return `<section class="tn-you arena"><div class="tn-clock" aria-label="Time left"><b>${mm}:${String(ss).padStart(2, "0")}</b><span>left</span></div>
      <div class="tn-apts"><b>${A.pts.you || 0}</b><span>points${fire ? ` <i class="tn-fire" title="On fire: the next win counts double">on fire</i>` : ""}</span></div>
      ${stat()}
      <div class="tn-ago">${left > 20000 ? `<label class="tn-bz"><input type="checkbox" data-tn="berserk"${A.berserk ? " checked" : ""}> Berserk next game</label>
        <button class="btn primary big" data-tn="pair">${playing ? "Back to your game" : auto ? `Next game in ${auto}` : "Pair me"}</button>
        ${auto ? `<button class="btn small ghost" data-tn="stopauto">Wait</button>` : ""}` : `<p>The arena is ending.</p>`}</div></section>`;
  }
  function finalHtml() {
    const s = ev.summary || {};
    const order = ranking().slice(0, 3).map(r => P(r.id));
    const pod = [order[1], order[0], order[2]].map((p, k) => p ? `<div class="tn-pod p${[2, 1, 3][k]}${p.you ? " you" : ""}">${av(p)}<b>${pname(p, false)}</b><span>${[2, 1, 3][k] === 1 ? "Winner" : ordinal([2, 1, 3][k])}</span><i></i></div>` : "").join("");
    const d = (s.after || 0) - (s.before || 0);
    const line = s.withdrawn ? "You withdrew." : s.place === 1 ? `You won the ${esc(ev.name)}!` : `You finished ${ordinal(s.place)} of ${s.of}.`;
    return `<section class="tn-final"><div class="tn-podium">${pod}</div>
      <p class="tn-final-line">${line}</p>
      <dl class="tn-stats big"><div><dt>${ev.format === "arena" ? "Points" : "Score"}</dt><dd>${ev.format === "arena" ? s.points : `${P2(s.score)}/${s.games}`}</dd></div>
        ${s.perf ? `<div><dt>Performance</dt><dd>${s.perf}</dd></div>` : ""}
        <div><dt>Rating</dt><dd>${s.before} → ${s.after} <span class="${d >= 0 ? "up" : "down"}">${d >= 0 ? "+" : "−"}${Math.abs(d)}</span></dd></div></dl>
      <button class="btn primary" data-tn="lobby">Back to the events</button></section>`;
  }

  function panelHtml() {
    if (tab === "pairings") return pairingsHtml();
    if (tab === "standings") return standingsHtml();
    if (tab === "cross") return ev.format === "rr" ? rrCrossHtml() : crossHtml();
    if (tab === "bracket") return bracketHtml();
    if (tab === "matches") return matchesHtml();
    if (tab === "board") return arenaBoardHtml();
    if (tab === "games") return arenaGamesHtml();
    return "";
  }
  const live = g => {
    if (g.result) return `<span class="tn-res${g.forfeit ? " ff" : ""}">${g.forfeit ? (g.result === "1-0" ? "+ –" : "– +") : resTxt(g.result)}</span>`;
    if (g.you) return `<span class="tn-res you">${T.inTour && T.inTour() ? "playing" : "your game"}</span>`;
    const f = Math.min(1, Math.max(0, (now() - g.startAt) / Math.max(1, g.endsAt - g.startAt)));
    const mv = Math.max(1, Math.round(f * (g.sim ? g.sim.plies : 60) / 2));
    return `<span class="tn-res live"><i></i>move ${mv}</span>`;
  };
  function pairingsHtml() {
    const total = ev.rounds.length; if (!total) return "";
    const r = roundShown == null ? total - 1 : roundShown;
    const sc = TC.scores({ ...ev, rounds: ev.rounds.slice(0, r) });
    const rd = ev.rounds[r];
    const sel = `<div class="tn-rsel">${ev.rounds.map((_, k) => `<button class="${k === r ? "on" : ""}" data-round="${k}">${k + 1}</button>`).join("")}</div>`;
    const rows = rd.filter(g => !g.bye).map(g => `<tr class="${g.you ? "me" : ""}"><td class="tn-cbd">${g.board}</td><td class="tn-cw">${pname(P(g.w))}</td><td class="tn-cp">${P2(sc[g.w] || 0)}</td>
      <td class="tn-crs">${live(g)}</td><td class="tn-cp">${P2(sc[g.b] || 0)}</td><td class="tn-cb">${pname(P(g.b))}</td></tr>`).join("");
    const byes = rd.filter(g => g.bye).map(g => `<tr class="${g.w === "you" ? "me" : ""}"><td class="tn-cbd"></td><td class="tn-cw">${pname(P(g.w))}</td><td class="tn-cp">${P2(sc[g.w] || 0)}</td><td class="tn-crs"><span class="tn-res bye">${g.half ? "½ bye" : g.zero ? "rest" : "bye"}</span></td><td></td><td></td></tr>`).join("");
    return `${sel}<table class="tn-table pair"><thead><tr><th>Bd</th><th>White</th><th>Pts</th><th>Result</th><th>Pts</th><th>Black</th></tr></thead><tbody>${rows}${byes}</tbody></table>`;
  }
  function standingsHtml() {
    const rows = TC.standings(ev), rr = ev.format === "rr";
    return `<table class="tn-table stand"><thead><tr><th>#</th><th>Player</th><th>Pts</th>${rr ? "<th title=\"Sonneborn-Berger\">SB</th><th title=\"Wins\">W</th>" : "<th title=\"Buchholz cut 1\">BH-C1</th><th title=\"Buchholz\">BH</th><th title=\"Sonneborn-Berger\">SB</th><th title=\"Wins\">W</th>"}<th title="Performance rating">Perf</th><th title="Rating change">±</th></tr></thead><tbody>` +
      rows.map(r => { const d = deltaFor(r.id); return `<tr class="${r.p.you ? "me" : ""}${r.withdrawn ? " out" : ""}"><td>${r.rank}</td><td>${pname(r.p)}</td><td class="b">${P2(r.pts)}</td>${rr ? `<td>${fmtTb(r.sb)}</td><td>${r.wins}</td>` : `<td>${fmtTb(r.bhc1)}</td><td>${fmtTb(r.bh)}</td><td>${fmtTb(r.sb)}</td><td>${r.wins}</td>`}<td>${r.perf || ""}</td><td class="${d >= 0 ? "up" : "down"}">${r.games ? fmtD(d) : ""}</td></tr>`; }).join("") + "</tbody></table>";
  }
  const fmtTb = x => (Number.isInteger(x) ? String(x) : (x * 2) % 1 === 0 ? P2(x) : x.toFixed(2));
  function crossHtml() {
    const rows = TC.standings(ev), rankOf = Object.fromEntries(rows.map((r, i) => [r.id, i + 1]));
    const R = ev.rounds.length;
    const cell = (id, rd) => {
      const g = rd.find(x => x.w === id || x.b === id);
      if (!g) return `<td class="c"></td>`;
      if (g.bye) return `<td class="c bye">${g.half ? "½" : g.zero ? "–" : "+"}</td>`;
      if (!g.result) return `<td class="c pend">${rankOf[g.w === id ? g.b : g.w]}${g.w === id ? "w" : "b"}</td>`;
      const s = TC.PTS[g.result][g.w === id ? 0 : 1];
      return `<td class="c s${s * 2}">${g.forfeit ? (s ? "+" : "–") : ""}${rankOf[g.w === id ? g.b : g.w]}<i>${g.w === id ? "w" : "b"}</i>${s === 0.5 ? "½" : s}</td>`;
    };
    return `<div class="tn-scroll"><table class="tn-table cross"><thead><tr><th>#</th><th>Player</th><th>Rtg</th>${Array.from({ length: R }, (_, k) => `<th>${k + 1}</th>`).join("")}<th>Pts</th></tr></thead><tbody>` +
      rows.map((r, i) => `<tr class="${r.p.you ? "me" : ""}"><td>${i + 1}</td><td>${pname(r.p, false)}</td><td>${r.p.start}</td>${ev.rounds.map(rd => cell(r.id, rd)).join("")}<td class="b">${P2(r.pts)}</td></tr>`).join("") +
      "</tbody></table></div>";
  }
  function rrCrossHtml() {
    const rows = TC.standings(ev), ids = rows.map(r => r.id);
    const res = (a, b) => {
      const gs = ev.rounds.flat().filter(g => !g.bye && ((g.w === a && g.b === b) || (g.w === b && g.b === a)));
      if (!gs.length) return "";
      return gs.map(g => (g.result ? (s => (s === 0.5 ? "½" : String(s)))(TC.PTS[g.result][g.w === a ? 0 : 1]) : "·")).join(" ");
    };
    return `<div class="tn-scroll"><table class="tn-table cross rr"><thead><tr><th>#</th><th>Player</th>${ids.map((_, i) => `<th>${i + 1}</th>`).join("")}<th>Pts</th><th>SB</th></tr></thead><tbody>` +
      rows.map((r, i) => `<tr class="${r.p.you ? "me" : ""}"><td>${i + 1}</td><td>${pname(r.p)}</td>${ids.map(o => (o === r.id ? `<td class="c x"></td>` : `<td class="c">${res(r.id, o)}</td>`)).join("")}<td class="b">${P2(r.pts)}</td><td>${fmtTb(r.sb)}</td></tr>`).join("") +
      "</tbody></table></div>";
  }
  function bracketHtml() {
    const total = Math.log2(ev.players.length), seed = id => ev.players.findIndex(p => p.id === id) + 1;
    const cols = [];
    for (let r = 0; r < total; r++) {
      const rd = ev.ko.rounds[r];
      const n = ev.players.length / 2 ** (r + 1);
      const ms = Array.from({ length: n }, (_, i) => rd && rd[i]);
      cols.push(`<div class="tn-bcol"><h5>${koName(r, total)}</h5><div class="tn-bms">${ms.map(m => {
        if (!m) return `<div class="tn-match empty"><div>–</div><div>–</div></div>`;
        const st = TC.matchState(m, ev.ko.len), going = !m.winner && m.games.some(g => !g.result);
        const line = (id, k) => `<div class="${m.winner === id ? "win" : m.winner ? "lose" : ""}${id === "you" ? " me" : ""}"><span class="sd">${seed(id)}</span>${pname(P(id), false)}<b>${P2(st.score[k])}${m.arma && m.winner === id ? "<sup>A</sup>" : ""}</b></div>`;
        return `<div class="tn-match${m.you ? " mine" : ""}${going ? " going" : ""}">${line(m.a, 0)}${line(m.b, 1)}</div>`;
      }).join("")}</div></div>`);
    }
    const champ = ev.status === "done" ? ev.ko.rounds[total - 1][0].winner : null;
    cols.push(`<div class="tn-bcol tn-bchamp"><h5>Champion</h5><div class="tn-bms"><div class="tn-champ">${champ ? `${av(P(champ))}<b>${pname(P(champ), false)}</b>` : "?"}</div></div></div>`);
    return `<div class="tn-scroll"><div class="tn-bracket">${cols.join("")}</div></div>`;
  }
  function matchesHtml() {
    const r = ev.ko.rounds.length - 1, total = Math.log2(ev.players.length);
    return ev.ko.rounds.slice().reverse().map((rd, k) => `<h5 class="tn-sub">${koName(r - k, total)}</h5><table class="tn-table pair"><tbody>` +
      rd.map(m => m.games.map((g, i) => `<tr class="${m.you ? "me" : ""}"><td class="tn-cbd">${m.n}.${g.armageddon ? "A" : i + 1}</td><td class="tn-cw">${pname(P(g.w))}</td><td class="tn-crs">${live(g)}</td><td class="tn-cb">${pname(P(g.b))}</td></tr>`).join("")).join("") + "</tbody></table>").join("");
  }
  function arenaBoardHtml() {
    const A = ev.arena, rows = ranking();
    return `<table class="tn-table stand arena"><thead><tr><th>#</th><th>Player</th><th>Points</th><th>Games</th></tr></thead><tbody>` +
      rows.map((r, i) => {
        const p = P(r.id), seq = A.games.filter(g => g.result && (g.w === r.id || g.b === r.id) && g.pts && g.pts[r.id] != null);
        const playing = A.games.some(g => !g.result && (g.w === r.id || g.b === r.id));
        const sq = seq.slice(-14).map(g => `<i class="a${g.pts[r.id]}${g.fire && g.fire[r.id] ? " f" : ""}">${g.pts[r.id]}</i>`).join("");
        return `<tr class="${p.you ? "me" : ""}"><td>${i + 1}</td><td>${pname(p)}${playing ? ` <span class="tn-dot" title="playing"></span>` : ""}</td><td class="b">${A.pts[r.id] || 0}</td><td class="tn-seq">${sq}</td></tr>`;
      }).join("") + "</tbody></table>";
  }
  function arenaGamesHtml() {
    const gs = ev.arena.games.slice().reverse().slice(0, 60);
    return `<table class="tn-table pair"><tbody>${gs.map(g => `<tr class="${g.you ? "me" : ""}"><td class="tn-cbd">${g.n}</td><td class="tn-cw">${pname(P(g.w))}</td><td class="tn-crs">${live(g)}</td><td class="tn-cb">${pname(P(g.b))}</td></tr>`).join("")}</tbody></table>`;
  }

  // ------------------------------------------------------------------ clicks
  body.addEventListener("click", e => {
    const tb = e.target.closest("[data-tab]");
    if (tb) { tab = tb.dataset.tab; roundShown = null; paint(); return; }
    const rs = e.target.closest("[data-round]");
    if (rs) { roundShown = +rs.dataset.round; paint(); return; }
    const b = e.target.closest("[data-tn]"); if (!b) return;
    const k = b.dataset.tn;
    if (k === "join") { newCircuit($("#tnName").value.trim() || "You", +$("#tnRate").value); paint(); return; }
    if (k === "enter") {
      const cfg = TEMPLATES().find(c => c.key === b.dataset.k);
      if (ev && ev.status === "running") { T.toast("Finish or withdraw from your current event first", 2000); view = "event"; paint(); return; }
      enter(cfg); return;
    }
    if (k === "custom") { creating = true; paint(); setTimeout(() => { syncCustom(); $("#tnCustom") && $("#tnCustom").scrollIntoView({ block: "nearest", behavior: "smooth" }); }, 0); return; }
    if (k === "nocustom") { creating = false; paint(); return; }
    if (k === "create") {
      if (ev && ev.status === "running") { T.toast("Finish or withdraw from your current event first", 2000); return; }
      const fmt = $("#cFmt").value;
      const cfg = { key: "custom", name: $("#cName").value.trim() || "My Tabula Tournament", format: fmt, tc: $("#cTc").value, size: +$("#cSize").value,
        rounds: +($("#cRounds").value || 0) || undefined, koLen: +$("#cKo").value, minutes: +$("#cMin").value, double: $("#cDbl").value === "1", field: $("#cField").value };
      creating = false; enter(cfg); return;
    }
    if (k === "resume") { view = "event"; paint(); return; }
    if (k === "lobby") { view = "lobby"; paint(); return; }
    if (k === "play") { playMine(); return; }
    if (k === "pair") { arenaAuto = null; arenaPair(); return; }
    if (k === "stopauto") { arenaAuto = null; paint(); return; }
    if (k === "finishboards") { reveal(true); paint(); return; }
    if (k === "skip") { fastForward(); return; }
    if (k === "halfbye") { const r = ev.rounds.length; (ev.halfByes[r] = ev.halfByes[r] || []).push("you"); saveEv(); T.toast(`Half-point bye in round ${r + 1}`, 1800); paint(); return; }
    if (k === "withdraw") { T.confirm("Withdraw from the tournament?", "Your remaining games are lost by forfeit.", "Withdraw", withdraw); return; }
    if (k === "tv") { window.open("/tv", "tabula-tv"); return; }
  });
  body.addEventListener("input", e => {
    if (e.target.id === "tnRate") $("#tnRateOut").textContent = e.target.value;
    if (["cFmt", "cSize"].includes(e.target.id)) syncCustom();
  });
  body.addEventListener("change", e => {
    if (e.target.id === "cFmt" || e.target.id === "cSize") syncCustom();
    if (e.target.dataset.tn === "berserk") { ev.arena.berserk = e.target.checked; saveEv(); }
  });

  // the clock of the event: boards finish, rounds are paired, the arena pairs you again
  setInterval(() => {
    if (!ev || ev.status !== "running") return;
    const changed = reveal();
    if (ev.format === "arena" && arenaAuto && now() >= arenaAuto && !(T.inTour && T.inTour())) { arenaAuto = null; arenaPair(); return; }
    if (!sheet.wrap.hidden && (changed || ev.format === "arena" || view === "event")) {
      const y = body.scrollTop; const det = $(".tn-more", body); const openMenu = det && det.open;
      if (!body.contains(document.activeElement) || document.activeElement === body || document.activeElement.tagName === "BUTTON") { paint(); body.scrollTop = y; if (openMenu && $(".tn-more", body)) $(".tn-more", body).open = true; }
    }
  }, 1000);

  T.hub.add({ order: 12, title: "Tournaments", desc: "Enter Swiss, round robin, knockout and arena events against human-like players, rated", open,
    icon: '<svg viewBox="0 0 24 24"><path d="M7 4h10v4a5 5 0 0 1-10 0z"/><path d="M7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4"/><path d="M12 13v4M8 20h8M9.5 17h5"/></svg>',
    sub: () => (ev && ev.status === "running" ? `${ev.name}: in progress` : circuit ? `Rating ${circuit.you.rating}` : "Join the circuit") });
  T.tourney = { open, state: () => ({ ev, circuit, past }), _test: { reveal, fastForward, arenaPair, myGame } };
  load();
})();
