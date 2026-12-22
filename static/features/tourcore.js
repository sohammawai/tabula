/* Tournaments, the rules: no screen, no engine, just the arithmetic of real events (tested with node:
   tests/tourcore.test.js). Used by static/features/tourney.js and the big screen (static/tv.js).

   - The circuit: a pool of players (invented names, realistic ratings) that you meet again and again,
     whose ratings move with their results like yours.
   - Formats: Swiss (score groups, top half meets bottom half, no rematches, colours balanced, a bye for the
     odd player), round robin (Berger tables), knockout (seeded bracket, one- or two-game matches, an
     Armageddon game when a match is tied: a draw goes to Black), arena (play as many games as you can in the
     time; win 2, draw 1, and on a streak of two wins every result counts double; berserk halves your clock
     for an extra point).
   - Tiebreaks: Swiss: Buchholz cut 1, Buchholz, Sonneborn-Berger, wins. Round robin: Sonneborn-Berger,
     direct encounter, wins. Unplayed rounds (byes, forfeits) count as a draw against an opponent with the
     player's own final score.
   - Ratings: Elo, K 40 for your first 30 games, 20 after, 10 from 2400. Performance rating by the logistic
     formula.
   - The other boards: decided by the players' ratings (white's edge, more draws among stronger players),
     with a length and a way of ending that fit the result and the time control. */
(function (root) {
  "use strict";

  // ------------------------------------------------------------------ random numbers that can be replayed
  function rng(seed) {
    let a = seed >>> 0 || 1;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const gauss = r => { let u = 0, v = 0; while (!u) u = r(); while (!v) v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };

  // ------------------------------------------------------------------ the circuit
  const FIRST = ["Aarav", "Ananya", "Arjun", "Diya", "Ishaan", "Kavya", "Rohan", "Meera", "Vikram", "Priya", "Elena", "Dmitri", "Olga", "Sergei", "Irina",
    "Mikhail", "Sofia", "Lucas", "Mateo", "Valentina", "Camila", "Diego", "Lucía", "Wei", "Mei", "Jun", "Lin", "Hiro", "Yuki", "Kenji", "Aiko", "Min-jun", "Seo-yeon",
    "Amara", "Kwame", "Chidi", "Zanele", "Tunde", "Nia", "Omar", "Layla", "Yusuf", "Fatima", "Karim", "Noor", "Liam", "Emma", "Noah", "Olivia", "Hannah",
    "Jonas", "Freya", "Lars", "Ingrid", "Pierre", "Chloé", "Luca", "Giulia", "Marco", "Ana", "João", "Beatriz", "Tomás", "Agnieszka", "Piotr", "Kateryna",
    "Andriy", "Nadia", "Eitan", "Tamar", "Siddharth", "Nikhil", "Riya", "Tanvi", "Aditi", "Kabir", "Sara", "David", "Maya", "Ethan", "Grace", "Felix", "Clara"];
  const LAST = ["Sharma", "Iyer", "Reddy", "Nair", "Kulkarni", "Banerjee", "Menon", "Joshi", "Patel", "Gupta", "Sokolova", "Volkov", "Ivanova", "Petrov", "Smirnov",
    "Kuznetsova", "Novak", "Horvat", "García", "Fernández", "López", "Martínez", "Ramírez", "Chen", "Wang", "Liu", "Zhang", "Tanaka", "Sato", "Nakamura", "Kim", "Park",
    "Okafor", "Mensah", "Adeyemi", "Dlamini", "Abebe", "Haddad", "Mansour", "Rahman", "Aziz", "Karimi", "Jensen", "Nielsen", "Larsen", "Berg", "Müller", "Schmidt",
    "Weber", "Dubois", "Laurent", "Rossi", "Bianchi", "Esposito", "Silva", "Costa", "Santos", "Kowalski", "Nowak", "Shevchenko", "Bondarenko", "Cohen", "Levi",
    "O'Brien", "Murphy", "Walsh", "Johnson", "Carter", "Brooks", "Hughes", "Andersson", "Lindqvist", "Virtanen", "Korhonen", "Popescu", "Dimitrov", "Georgiou"];
  function titleFor(rating, r) {
    if (rating >= 2500) return r() < 0.85 ? "GM" : "IM";
    if (rating >= 2400) return r() < 0.75 ? "IM" : r() < 0.6 ? "GM" : "FM";
    if (rating >= 2300) return r() < 0.7 ? "FM" : r() < 0.4 ? "IM" : "CM";
    if (rating >= 2200) return r() < 0.55 ? "CM" : r() < 0.4 ? "FM" : "";
    return "";
  }
  /** A fresh circuit of n players, the same for the same seed. */
  function makePool(seed = 2026, n = 180) {
    const r = rng(seed), used = new Set(), out = [];
    for (let i = 0; i < n; i++) {
      let name;
      do { name = FIRST[Math.floor(r() * FIRST.length)] + " " + LAST[Math.floor(r() * LAST.length)]; } while (used.has(name));
      used.add(name);
      // most players are club level; a tail of masters and a few grandmasters
      let rating = i < 12 ? 2350 + r() * 400 : i < 30 ? 2050 + r() * 350 : 1550 + gauss(r) * 330;
      rating = Math.round(clamp(rating, 750, 2780));
      out.push({ id: "p" + (i + 1), name, title: titleFor(rating, r), rating, games: Math.round(30 + r() * 400), peak: rating + Math.round(r() * 80) });
    }
    return out;
  }
  const label = p => (p.title ? p.title + " " : "") + p.name;

  // ------------------------------------------------------------------ ratings
  const expected = (ra, rb) => 1 / (1 + Math.pow(10, (rb - ra) / 400));
  function kFactor(rating, games) { return games < 30 ? 40 : rating >= 2400 ? 10 : 20; }
  function eloDelta(rating, games, opp, score) { return kFactor(rating, games) * (score - expected(rating, opp)); }
  /** Performance rating: the rating that would have expected this score against these opponents. */
  function performance(opps, score) {
    if (!opps.length) return null;
    const avg = opps.reduce((s, x) => s + x, 0) / opps.length;
    const p = clamp(score / opps.length, 0.01, 0.99);
    return Math.round(avg + clamp(-400 * Math.log10(1 / p - 1), -800, 800));
  }

  // ------------------------------------------------------------------ a game between two others, decided by ratings
  const TERM_WIN = ["checkmate", "resignation", "resignation", "resignation", "time"], TERM_DRAW = ["agreement", "agreement", "repetition", "insufficient material", "stalemate", "fifty moves"];
  function tcSeconds(tc) { const [m, i] = String(tc || "5+3").split("+").map(Number); return { base: (m || 5) * 60, inc: i || 0 }; }
  /** Simulate one game. armageddon: a draw counts as a win for Black. Returns { result, reason, plies, secs }. */
  function simulate(white, black, tc, r, armageddon) {
    const avg = (white.rating + black.rating) / 2;
    const e = expected(white.rating + 35, black.rating);          // White's first move is worth about 35 points
    let pd = clamp(0.08 + (avg - 1000) / 2600 * 0.5, 0.06, 0.6) * (1 - Math.min(0.85, Math.abs(e - 0.5) * 1.7));
    const pw = Math.max(0.01, e - pd / 2), x = r();
    let result = x < pw ? "1-0" : x < pw + pd ? "1/2-1/2" : "0-1";
    let reason = result === "1/2-1/2" ? TERM_DRAW[Math.floor(r() * TERM_DRAW.length)] : TERM_WIN[Math.floor(r() * TERM_WIN.length)];
    const { base, inc } = tcSeconds(tc);
    const fast = base + 40 * inc < 400;
    if (result !== "1/2-1/2" && fast && r() < 0.18) reason = "time";
    let plies = Math.round(clamp(76 + gauss(r) * 26 + (result === "1/2-1/2" && reason === "agreement" ? -24 : 0), 22, 220));
    if (reason === "checkmate") plies = Math.max(plies - 10, 24);
    if (armageddon && result === "1/2-1/2") { result = "0-1"; reason = "draw: Black wins the Armageddon"; }
    // how long it takes on the clock: each side uses most of its time in a long game, less in a short one
    const use = clamp(plies / 90, 0.25, 0.95);
    const secs = Math.round(2 * (base * use * (0.7 + r() * 0.3)) + plies * inc * 0.9);
    return { result, reason, plies, secs };
  }

  // ------------------------------------------------------------------ results and scores
  const PTS = { "1-0": [1, 0], "0-1": [0, 1], "1/2-1/2": [0.5, 0.5] };
  /** Every finished game of an event, from each player's side: { opp, colour, score, played }. Byes and
      forfeits are unplayed. */
  function games(ev) {
    const by = {};
    ev.players.forEach(p => (by[p.id] = []));
    (ev.rounds || []).forEach((round, ri) => round.forEach(g => {
      if (g.bye) { if (by[g.w]) by[g.w].push({ round: ri, opp: null, colour: null, score: g.half ? 0.5 : g.zero ? 0 : 1, played: false }); return; }
      if (!g.result) return;
      const [sw, sb] = PTS[g.result];
      if (by[g.w]) by[g.w].push({ round: ri, opp: g.b, colour: "w", score: sw, played: !g.forfeit });
      if (by[g.b]) by[g.b].push({ round: ri, opp: g.w, colour: "b", score: sb, played: !g.forfeit });
    }));
    return by;
  }
  function scores(ev) { const by = games(ev), s = {}; for (const id in by) s[id] = by[id].reduce((a, g) => a + g.score, 0); return s; }

  /** Standings with tiebreaks, best first. */
  function standings(ev) {
    const by = games(ev), sc = scores(ev), rated = Object.fromEntries(ev.players.map(p => [p.id, p]));
    const rr = ev.format === "rr";
    const rows = ev.players.map(p => {
      const gs = by[p.id], own = sc[p.id];
      const oppScores = gs.map(g => (g.played && g.opp ? sc[g.opp] : own));
      const bh = oppScores.reduce((a, x) => a + x, 0);
      const bhc1 = oppScores.length ? bh - Math.min(...oppScores) : 0;
      const sb = gs.reduce((a, g) => a + g.score * (g.played && g.opp ? sc[g.opp] : own), 0);
      const wins = gs.filter(g => g.played && g.score === 1).length;
      const played = gs.filter(g => g.played);
      const perf = performance(played.map(g => rated[g.opp].start || rated[g.opp].rating), played.reduce((a, g) => a + g.score, 0));
      return { id: p.id, p, pts: own, bh, bhc1, sb, wins, games: gs.length, perf, withdrawn: !!(ev.withdrawn || []).includes(p.id) };
    });
    const de = (a, b) => {          // direct encounter between two tied players
      const g = by[a.id].filter(x => x.opp === b.id && x.played);
      if (!g.length) return 0;
      const s = g.reduce((x, y) => x + y.score, 0);
      return s > g.length / 2 ? -1 : s < g.length / 2 ? 1 : 0;
    };
    rows.sort((a, b) => b.pts - a.pts || (rr ? b.sb - a.sb || de(a, b) || b.wins - a.wins
      : b.bhc1 - a.bhc1 || b.bh - a.bh || b.sb - a.sb || b.wins - a.wins) || (b.p.start || b.p.rating) - (a.p.start || a.p.rating));
    let rank = 0;
    rows.forEach((r, i) => {
      const prev = rows[i - 1];
      const tied = prev && prev.pts === r.pts && (rr ? prev.sb === r.sb && !de(prev, r) && prev.wins === r.wins : prev.bhc1 === r.bhc1 && prev.bh === r.bh && prev.sb === r.sb && prev.wins === r.wins);
      rank = tied ? rank : i + 1;
      r.rank = rank;
    });
    return rows;
  }

  // ------------------------------------------------------------------ colours
  function colourState(by, id) {
    const cs = by[id].filter(g => g.colour).map(g => g.colour);
    const diff = cs.filter(c => c === "w").length - cs.filter(c => c === "b").length;
    const last = cs[cs.length - 1] || null, last2 = cs.length >= 2 && cs[cs.length - 1] === cs[cs.length - 2] ? cs[cs.length - 1] : null;
    return { diff, last, last2 };
  }
  /** Who takes White: the one who needs it more (more Blacks so far, then not White last time), else by rank. */
  function colours(by, a, b, aFirst) {
    const A = colourState(by, a), B = colourState(by, b);
    const must = s => (s.diff <= -2 || s.last2 === "b" ? "w" : s.diff >= 2 || s.last2 === "w" ? "b" : null);
    const ma = must(A), mb = must(B);
    if (ma && ma !== mb) return ma === "w" ? [a, b] : [b, a];
    if (mb && mb !== ma) return mb === "w" ? [b, a] : [a, b];
    if (A.diff !== B.diff) return A.diff < B.diff ? [a, b] : [b, a];
    if (A.last !== B.last && A.last && B.last) return A.last === "b" ? [a, b] : [b, a];
    return aFirst ? [a, b] : [b, a];
  }
  function colourBad(by, w, b) {
    const W = colourState(by, w), B = colourState(by, b);
    return (W.diff >= 2 || W.last2 === "w") || (B.diff <= -2 || B.last2 === "b");
  }

  // ------------------------------------------------------------------ Swiss
  /** Pair one Swiss round. Returns [{ w, b } | { w, bye: true }], boards in order. */
  function swissRound(ev, r) {
    const by = games(ev), sc = scores(ev);
    const seed = Object.fromEntries(ev.players.map((p, i) => [p.id, i]));          // players are kept in seed order
    const out = (ev.withdrawn || []);
    const halfByes = ((ev.halfByes || {})[ev.rounds.length] || []);
    let act = ev.players.filter(p => !out.includes(p.id) && !halfByes.includes(p.id)).map(p => p.id);
    act.sort((a, b) => sc[b] - sc[a] || seed[a] - seed[b]);
    const pairs = [];
    halfByes.filter(id => !out.includes(id)).forEach(id => pairs.push({ w: id, bye: true, half: true }));
    // the odd one out: the lowest-placed player who has not had a bye
    if (act.length % 2) {
      const hadBye = id => by[id].some(g => !g.opp && !g.half);
      const cand = [...act].reverse().find(id => !hadBye(id)) || act[act.length - 1];
      act = act.filter(id => id !== cand);
      pairs.push({ w: cand, bye: true });
    }
    const met = (a, b) => by[a].some(g => g.opp === b);
    // the ideal opponent for each player: within its score group, top half meets bottom half
    const groups = {};
    act.forEach(id => (groups[sc[id]] = groups[sc[id]] || []).push(id));
    const ideal = {};
    for (const k in groups) {
      const g = groups[k], h = Math.floor(g.length / 2);
      g.forEach((id, i) => (ideal[id] = i < h ? g[i + h] : g[i - h]));
    }
    // depth-first: the highest unpaired player takes the best remaining opponent; back up on a dead end
    let steps = 0;
    const cost = (a, b, strict) => 1000 * Math.abs(sc[a] - sc[b]) + (ideal[a] === b ? 0 : 3 + Math.abs(act.indexOf(ideal[a]) - act.indexOf(b))) + (colourBad(by, ...colours(by, a, b, true)) ? (strict ? 1e6 : 40) : 0);
    function solve(left, strict) {
      if (!left.length) return [];
      if (++steps > 40000) return null;
      const a = left[0], rest = left.slice(1);
      const cands = rest.filter(b => !met(a, b)).sort((x, y) => cost(a, x, strict) - cost(a, y, strict));
      for (const b of cands) {
        if (strict && cost(a, b, true) >= 1e6) continue;
        const sub = solve(rest.filter(x => x !== b), strict);
        if (sub) return [[a, b], ...sub];
      }
      return null;
    }
    let sol = solve(act, true);
    if (!sol) { steps = 0; sol = solve(act, false); }
    if (!sol) {         // nothing without a rematch: pair in order (a tiny field late in a long event)
      sol = [];
      for (let i = 0; i + 1 < act.length; i += 2) sol.push([act[i], act[i + 1]]);
    }
    const games2 = sol.map(([a, b], i) => {
      const first = ev.rounds.length === 0 ? i % 2 === 0 : seed[a] < seed[b];
      const [w, bl] = colours(by, a, b, first);
      return { w, b: bl };
    });
    games2.sort((x, y) => Math.max(sc[y.w], sc[y.b]) - Math.max(sc[x.w], sc[x.b]) || Math.min(seed[x.w], seed[x.b]) - Math.min(seed[y.w], seed[y.b]));
    return [...games2, ...pairs];
  }

  // ------------------------------------------------------------------ round robin
  /** The whole schedule: rounds of [{ w, b }] by the Berger tables (twice over with colours reversed if double). */
  function roundRobin(ids, double) {
    const list = ids.slice(); if (list.length % 2) list.push(null);
    const n = list.length, rounds = [];
    let arr = list.slice();
    for (let r = 0; r < n - 1; r++) {
      const round = [];
      for (let i = 0; i < n / 2; i++) {
        const a = arr[i], b = arr[n - 1 - i];
        if (a === null || b === null) { const p = a === null ? b : a; round.push({ w: p, bye: true }); continue; }
        round.push(i === 0 ? (r % 2 ? { w: b, b: a } : { w: a, b }) : (i % 2 ? { w: b, b: a } : { w: a, b }));
      }
      rounds.push(round);
      arr = [arr[0], arr[n - 1], ...arr.slice(1, n - 1)];
    }
    return double ? rounds.concat(rounds.map(rd => rd.map(g => (g.bye ? g : { w: g.b, b: g.w })))) : rounds;
  }

  // ------------------------------------------------------------------ knockout
  /** Seed order for a bracket of n (a power of two): 1 v n, and the top seeds meet as late as possible. */
  function bracketOrder(n) {
    let o = [1];
    while (o.length < n) { const m = o.length * 2 + 1; o = o.flatMap(s => [s, m - s]); }
    return o;
  }
  /** Who won a knockout match so far: { done, winner, games, score:[a, b], needArmageddon }. */
  function matchState(m, len) {
    const s = [0, 0];
    let arma = null;
    for (const g of m.games) {
      if (!g.result) continue;
      if (g.armageddon) { arma = g; continue; }
      const [sw, sb] = PTS[g.result];
      if (g.w === m.a) { s[0] += sw; s[1] += sb; } else { s[0] += sb; s[1] += sw; }
    }
    const regular = m.games.filter(g => !g.armageddon && g.result).length;
    if (regular < len) return { done: false, score: s };
    if (s[0] !== s[1]) return { done: true, winner: s[0] > s[1] ? m.a : m.b, score: s };
    if (!arma) return { done: false, score: s, needArmageddon: true };
    const blackWon = arma.result !== "1-0";
    return { done: true, winner: blackWon ? arma.b : arma.w, score: s, armageddon: true };
  }

  // ------------------------------------------------------------------ arena
  /** Points for one arena game for one player: win 2, draw 1; on fire (two wins in a row before it) double;
      berserk adds 1 to a win of at least 7 moves. Returns { pts, fire }. */
  function arenaPoints(prev, score, berserk, plies) {
    const fire = prev.length >= 2 && prev[prev.length - 1] === 1 && prev[prev.length - 2] === 1;
    let pts = score === 1 ? 2 : score === 0.5 ? 1 : 0;
    if (fire) pts *= 2;
    if (berserk && score === 1 && plies >= 14) pts += 1;
    return { pts, fire };
  }

  const TC = { rng, hash, makePool, label, expected, kFactor, eloDelta, performance, simulate, tcSeconds, games, scores, standings,
    swissRound, roundRobin, bracketOrder, matchState, arenaPoints, colours, colourState, PTS };
  if (typeof module !== "undefined" && module.exports) module.exports = TC; else root.TourCore = TC;
})(typeof window !== "undefined" ? window : this);
