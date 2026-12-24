/* The card games in Node, by the page's own copy of the rules (static/online/cardgame.js). For two things:

     tests/test_decks.py       replays the referee's games here and compares every position, all Tempo and every card that can be played
     node tests/duel.js        what the cards should cost: bots play each other with decks drawn at random, and for every card it is worked
                               out how much it adds to a deck's chances. A card that wins too often is too cheap.
          --games 400  --workers 6  --depth 3  --cost '{"haste": 9}'  --rule '{"rest": 5}'  --out file.jsonl  --seconds 60 (at most)
          --vary 1                         every game with other costs, each card's one lower, the same or one higher: shows what a step of cost does
          --auto 1                         one side with a deck from the page's Auto deck button (static/online/decks.js), the other with a random one
          --auto ready                     the same with the decks that are ready to play
          --versus '{"price": 0.03}'       every pair of decks twice, with colours changed: a bot that thinks differently against the usual one
          --kind draft --picks 1           one side picks as the bots do, the other at random
          --kind ritual                    another game than Spellbook: draft, hidden, altar, ritual, curse (with curse, each side has three of the five)
     node tests/duel.js read file.jsonl ...       the same table from games played before
     node tests/duel.js replay games.json         the referee's games, step by step (for test_decks.py and test_more_games.py)

   The costs come from static/cardset.js (DECK), which test_decks.py compares with the referee's. */
"use strict";
const path = require("path"), fs = require("fs"), at = f => path.join(__dirname, "..", "static", f);
const E = require(at("online/vengine.js")), C = require(at("online/cardplay.js")), CardGame = require(at("online/cardgame.js")), { DECK } = globalThis.TabulaCards;

/** A bot's whole turn: a card if it is worth it, then the move (after Haste two or more). A call and an offering come before that. `only`: the cards it may use. */
function turn(g, how, only) {
  const c = g.me, sees = played => { const s = g.state(); if (only) s.hand = s.hand.filter(h => only.includes(h.id)); if (played) s.played = true; return s; }, again = () => C.decide(sees(true), how).moves, did = []; let r = C.decide(sees(), how), card = null;
  try {
    if (r.call) { did.push({ call: g.call().right }); r = C.decide(sees(), how); } if (r.offer) { const s = g.offer(r.offer, r.card); did.push({ offer: s.piece, card: r.card, n: s.n, worth: r.worth }); r = C.decide(sees(), how); }
    while (r.card) {
      card = card || { card: r.card, gain: r.gain }; const s = g.cast(r.card, r.sel); if (s.begins) did.push({ begins: r.card, piece: g.p.b[E.square(r.sel.sq)] & 15 }); if (g.over) return { ...r, ...card, did };
      const last = g.log[g.log.length - 1]; if (g.gift && g.gift(c)) { r = C.decide(sees(), how); continue; } if (last.fizzled || last.boom || !r.moves.length || did.some(d => d.offer)) r = { moves: again() }; break;          // (the plan has come to nothing: think again)
    }
  } catch (e) { r = { card: r.card || r.offer || "call", error: e.message, moves: again() }; }
  for (const u of r.moves) { if (g.over || g.me !== c) break; g.push(g.allowed().includes(u) ? u : again()[0]); }
  return { ...r, ...(card || {}), did };
}

// ================================================================ what should the cards cost?
/** Numbers from a seed, the same in every run. */
const dice = seed => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const FOR_PEOPLE = ["foresight", "spyglass", "scry", "hourglass"];              // (a bot has no use for these)
const cardsOf = kind => (CardGame.KINDS[kind || "deck"].cards.filter(c => !FOR_PEOPLE.includes(c)));
function deal(rnd, pool) { const d = []; while (d.length < DECK.size) { const c = pool[rnd() * pool.length | 0]; if (!d.includes(c)) d.push(c); } return d; }
/** The position as the referee writes it down: the en passant square only if a pawn may really take there (the page notes it for a pinned pawn too). */
function noted(p) { const f = p.fen().split(" "); if (f[3] !== "-") { const to = E.square(f[3]); if (!(p.every ? p.every() : p.moves()).some(m => (m >> 6 & 63) === to && (p.b[m & 63] & 15) === 1)) f[3] = "-"; } return f.join(" "); }
/** One game between two bots of the same strength: { decks, score for White, plies, how often each card was played }. */
function game(seed, o) {
  const rnd = dice(seed), kind = o.kind || "deck", pool = cardsOf(kind), curse = kind === "curse", three = () => pool.slice().sort(() => rnd() - 0.5).slice(0, 3), decks = o.decks ? o.decks.map(d => d.slice()) : curse ? [three(), three()] : [deal(rnd, pool), deal(rnd, pool)], off = {}, cost = { ...o.cost }, cast = [{}, {}], gain = [{}, {}], did = [[], []];
  if (kind === "draft") draft(rnd, decks, o.picks ? seed & 1 : -1);
  const D = o.auto && require(at("online/decks.js")), auto = !D ? null : o.auto === "ready" ? D.READY[(seed >> 1) % D.READY.length] : D.auto(rnd, { keep: [] }), hers = seed & 1; if (auto) decks[hers] = auto.cards.slice();
  if (o.vary) for (const c of pool) { const v = cost[c] === undefined ? DECK.cost[c] : cost[c], can = [-1, 0, 1].filter(d => c !== "mirror" && v + d >= 0 && v + d <= DECK.max), d = can.length ? can[rnd() * can.length | 0] : 0; cost[c] = v + d; if (d && (decks[0].includes(c) || decks[1].includes(c))) off[c] = d; }
  const g = new CardGame(kind, { hands: curse ? decks.map((d, c) => { let h; do h = C.omen(c, rnd); while (!d.includes(h[0])); return h; }) : kind === "hidden" ? decks.map(d => [...d, "bluff"]) : decks, rule: o.rule, cost, rnd });
  // (two first moves of its own for each side, so that no two games are alike)
  const how = { depth: o.depth || 3, ms: 60000, sees: 1, noise: o.noise === undefined ? 12 : o.noise, lines: 3, wary: true, rnd, price: o.price }, hows = [0, 1].map(c => (o.versus && o.side === c ? { ...how, ...o.versus } : how));
  while (!g.over && g.ply < (o.most || 160)) {
    if (g.ply < 4) { const all = g.allowed(), quiet = all.filter(u => /^[a-h][27][a-h][3-6]$|^[bg][18][acfh][36]$/.test(u)), m = quiet.length ? quiet : all; g.push(m[rnd() * m.length | 0]); continue; }
    const c = g.me, r = turn(g, hows[c], curse ? decks[c] : undefined); if (r.did && r.did.length) did[c].push(...r.did); if (r.error) (g.errors = g.errors || []).push(r.card + ": " + r.error); if (r.card) { cast[c][r.card] = (cast[c][r.card] || 0) + 1; gain[c][r.card] = (gain[c][r.card] || 0) + r.gain; }
  }
  let score = 0.5, why = g.over ? g.over.why : "too long";
  if (g.over) score = g.over.winner === null ? 0.5 : g.over.winner ? 0 : 1; else { const s = new E.Search(g.p).run({ depth: 6 }).lines[0].score * (g.p.turn ? -1 : 1); score = s > 250 ? 1 : s < -250 ? 0 : 0.5; }
  for (const s of g.log) { if (s.broke) for (const [w, id] of s.broke) did[w].push({ broken: id }); if (s.card && !s.begins && kind === "ritual") did[s.c].push({ released: s.card }); if (s.fate) for (const [k, , what] of s.fate) did[s.c].push({ fate: k, what, piece: s.piece }); if (s.card === "bluff") did[s.c].push({ bluff: 1 }); else if (s.card && CardGame.DARK.includes(s.as)) did[s.c].push({ dark: s.card }); if (s.card && curse) did[s.c].push({ laid: s.card }); }
  return { seed, kind: o.kind, decks, score, why, ply: g.ply, cast, gain, did: kind === "deck" ? undefined : did, errors: g.errors, off: o.vary ? off : undefined, auto: auto ? { name: auto.name, side: hers } : undefined };
}
/** Draft Chess: sixteen cards of all prices, picked in turn as the page's bot picks them. */
function draft(rnd, decks, only = -1) {          // (only: the one side that picks as the bots do, the other takes what comes)
  const D = require(at("online/decks.js")), { order } = globalThis.TabulaCards.GAMES.draft, open = D.table(rnd).filter(c => !FOR_PEOPLE.includes(c)); decks[0] = []; decks[1] = [];
  for (const c of order) { const s = "wb".indexOf(c), left = open.filter(x => !decks[0].includes(x) && !decks[1].includes(x)); decks[s].push((only < 0 ? rnd() < 0.35 : s !== only) ? left[rnd() * left.length | 0] : D.pick(left, decks[s], decks[s ^ 1], rnd)); }
}
/** What happened in the newer games, all together. */
function events(games) {
  const all = games.flatMap(g => (g.did || []).flatMap((l, c) => l.map(d => ({ ...d, won: c ? 1 - g.score : g.score })))), of = k => all.filter(d => d[k] !== undefined), per = (l, k) => { const m = {}; for (const d of l) (m[d[k]] = m[d[k]] || []).push(d); return Object.entries(m).sort((a, b) => b[1].length - a[1].length); }, share = l => (100 * l.reduce((a, d) => a + d.won, 0) / (l.length || 1)).toFixed(0) + "%", n = games.length, PIECE = " PNBRQK";
  if (of("begins").length) {
    const b = of("begins"), k = of("broken").length, r = of("released").length; console.log(`rituals: ${(b.length / n).toFixed(1)} begun a game, ${(r / n).toFixed(1)} released, ${(k / n).toFixed(1)} broken (${(100 * k / (k + r)).toFixed(0)}% of those that ended)`); console.log("bearers: " + per(b, "piece").map(([p, l]) => `${PIECE[p]} ${(100 * l.length / b.length).toFixed(0)}%`).join(", "));
    for (const [id, l] of per(b, "begins")) { const x = of("broken").filter(d => d.broken === id).length, y = of("released").filter(d => d.released === id).length; console.log(`  ${id.padEnd(10)} begun ${(l.length / n).toFixed(2)}  released ${(y / n).toFixed(2)}  broken ${(100 * x / (x + y || 1)).toFixed(0)}%`); }
  }
  if (of("offer").length) { const l = of("offer"); console.log(`offerings: ${(l.length / n / 2).toFixed(2)} a side; those who made one score ${share(l)}`); for (const [p, x] of per(l, "offer")) console.log(`  ${PIECE[p]} ${(100 * x.length / l.length).toFixed(0)}%  score ${share(x)}  for ${per(x, "card").slice(0, 7).map(([c, y]) => `${c} ${y.length} (${share(y)})`).join(", ")}`); }
  if (of("bluff").length) { const b = of("bluff").length, d = of("dark").length, c = of("call"), ok = c.filter(x => x.call).length; console.log(`quiet cards: ${((b + d) / n).toFixed(1)} a game, ${(100 * b / (b + d)).toFixed(0)}% Bluffs; called ${(100 * c.length / (b + d)).toFixed(0)}%, rightly ${(100 * ok / (c.length || 1)).toFixed(0)}%`); }
  if (of("fate").length) { const f = of("fate"), hit = f.filter(d => d.what === "struck"); console.log(`curses: ${(of("laid").length / n).toFixed(1)} laid a game, ${(hit.length / n).toFixed(1)} struck`); for (const [k, l] of per(hit, "fate")) { const end = w => f.filter(d => d.fate === k && d.what === w).length; console.log(`  ${k.padEnd(6)} struck ${(l.length / n).toFixed(2)} a game: ${per(l, "piece").map(([p, x]) => `${PIECE[p]} ${(100 * x.length / l.length).toFixed(0)}%`).join(", ")}; broken ${(100 * end("broken") / l.length).toFixed(0)}%, over ${(100 * end("over") / l.length).toFixed(0)}%, dust ${(100 * end("dust") / l.length).toFixed(0)}%; its victims score ${share(l)}`); } }
}

/** The same two decks twice, the other way of thinking on either side: its score out of two. */
function versus(seed, o) { const a = game(seed, { ...o, side: 0 }), b = game(seed, { ...o, side: 1 }); return { seed, score: a.score + 1 - b.score, ply: (a.ply + b.ply) / 2, games: [a, b] }; }

/** How much each card adds to a deck's chances: a logistic fit of the results on the cards of both sides (with a little shrinking), as
    the win rate of a deck with this card against an average one, and how sure that is. */
function table(games) {
  if (games.some(g => g.off)) return steps(games);
  const pool = [...new Set(games.flatMap(g => [...g.decks[0], ...g.decks[1]]))].sort(), n = pool.length, idx = Object.fromEntries(pool.map((c, i) => [c, i])), w = new Float64Array(n + 1);
  const X = games.map(g => { const x = new Float64Array(n + 1); for (const c of g.decks[0]) x[idx[c]]++; for (const c of g.decks[1]) x[idx[c]]--; x[n] = 1; return x; }); let H;
  for (let it = 0; it < 12; it++) {                        // (Newton's method)
    const G = new Float64Array(n + 1); H = Array.from({ length: n + 1 }, (_, i) => { const r = new Float64Array(n + 1); r[i] = i < n ? 1.5 : 1e-6; return r; }); for (let i = 0; i < n; i++) G[i] = -1.5 * w[i];
    games.forEach((g, k) => { const x = X[k]; let s = 0; for (let i = 0; i <= n; i++) s += w[i] * x[i]; const p = 1 / (1 + Math.exp(-s)), v = p * (1 - p), d = g.score - p; for (let i = 0; i <= n; i++) if (x[i]) { G[i] += d * x[i]; for (let j = 0; j <= n; j++) H[i][j] += v * x[i] * x[j]; } });
    const step = solve(H, G); for (let i = 0; i <= n; i++) w[i] += step[i];
  }
  // (how sure it is against the average card: both sides hold six, so what all cards have in common can't be told and doesn't count)
  const inv = i => { const e = new Float64Array(n + 1); for (let k = 0; k < n; k++) e[k] = (k === i ? 1 : 0) - 1 / n; return solve(H, e).reduce((a, x, k) => a + x * e[k], 0); }, mean = w.slice(0, n).reduce((a, x) => a + x, 0) / n, rate = v => 1 / (1 + Math.exp(-v));
  const rows = pool.map((c, i) => { let had = 0, cast = 0, gain = 0; for (const g of games) for (const s of [0, 1]) if (g.decks[s].includes(c)) { had++; cast += g.cast[s][c] || 0; gain += g.gain[s][c] || 0; } return { card: c, rate: rate(w[i] - mean), err: Math.sqrt(inv(i)) / 4, had, cast: cast / had, gain: cast ? gain / cast : 0 }; }).sort((a, b) => b.rate - a.rate);
  return { rows, white: rate(w[n]), n: games.length, draws: games.filter(g => g.score === 0.5).length / games.length, ply: games.reduce((a, g) => a + g.ply, 0) / games.length };
}
/** The same from games in which the costs varied: how strong a card is at the cost it has now, and with one Tempo less or more. */
function steps(games) {
  const pool = [...new Set(games.flatMap(g => [...g.decks[0], ...g.decks[1]]))].sort(), n = pool.length, m = 2 * n + 1, w = new Float64Array(m), rate = v => 1 / (1 + Math.exp(-v)); let H;
  const X = games.map(g => { const x = new Float64Array(m); g.decks.forEach((d, side) => { for (const c of d) { const i = pool.indexOf(c), k = side ? -1 : 1; x[i] += k; x[n + i] += k * ((g.off || {})[c] || 0); } }); x[m - 1] = 1; return x; });
  // (what a step of cost does is about the same for every card: single ones are drawn a little towards the average of all)
  let slope = -0.25; for (let round = 0; round < 3; round++) {
    const mid = i => (i < n || i === m - 1 ? 0 : slope), hold = i => (i < n ? 1.5 : i === m - 1 ? 1e-6 : 60);
    for (let it = 0; it < 10; it++) {
      const G = new Float64Array(m); H = Array.from({ length: m }, (_, i) => { const r = new Float64Array(m); r[i] = hold(i); return r; }); for (let i = 0; i < m; i++) G[i] = -hold(i) * (w[i] - mid(i));
      games.forEach((g, k) => { const x = X[k], on = []; let s = 0; for (let i = 0; i < m; i++) if (x[i]) { on.push(i); s += w[i] * x[i]; } const p = rate(s), v = p * (1 - p), d = g.score - p; for (const i of on) { G[i] += d * x[i]; for (const j of on) H[i][j] += v * x[i] * x[j]; } });
      const st = solve(H, G); for (let i = 0; i < m; i++) w[i] += st[i];
    }
    const moved = pool.map((c, i) => i).filter(i => games.some(g => g.off && g.off[pool[i]])); slope = moved.reduce((a, i) => a + w[n + i], 0) / moved.length;
  }
  const mean = w.slice(0, n).reduce((a, x) => a + x, 0) / n, inv = i => { const e = new Float64Array(m); for (let k = 0; k < n; k++) e[k] = (k === i ? 1 : 0) - 1 / n; return solve(H, e).reduce((a, x, k) => a + x * e[k], 0); };
  const rows = pool.map((c, i) => { let had = 0, cast = 0, gain = 0; for (const g of games) for (const s of [0, 1]) if (g.decks[s].includes(c)) { had++; cast += g.cast[s][c] || 0; gain += g.gain[s][c] || 0; } return { card: c, rate: rate(w[i] - mean), less: rate(w[i] - w[n + i] - mean), more: rate(w[i] + w[n + i] - mean), err: Math.sqrt(inv(i)) / 4, had, cast: cast / had, gain: cast ? gain / cast : 0 }; }).sort((a, b) => b.rate - a.rate);
  return { rows, slope, white: rate(w[m - 1]), n: games.length, draws: games.filter(g => g.score === 0.5).length / games.length, ply: games.reduce((a, g) => a + g.ply, 0) / games.length };
}
/** How the decks from the button did, all together and plan by plan. */
function autos(games) {
  const by = {}; for (const g of games) for (const k of ["all of them", g.auto.name]) (by[k] = by[k] || []).push(g.auto.side ? 1 - g.score : g.score);
  for (const [k, v] of Object.entries(by).sort((a, b) => b[1].reduce((s, x) => s + x, 0) / b[1].length - a[1].reduce((s, x) => s + x, 0) / a[1].length)) { const m = v.reduce((s, x) => s + x, 0) / v.length; console.log(`${k.padEnd(16)} ${(m * 100).toFixed(1).padStart(5)}%  +- ${(100 * Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0)) / v.length).toFixed(1)}  (${v.length} games)`); }
}
function solve(A, b) { const n = b.length, M = A.map((r, i) => [...r, b[i]]); for (let i = 0; i < n; i++) { let k = i; for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[k][i])) k = r; [M[i], M[k]] = [M[k], M[i]]; for (let r = 0; r < n; r++) if (r !== i) { const f = M[r][i] / M[i][i]; if (f) for (let c = i; c <= n; c++) M[r][c] -= f * M[i][c]; } } return M.map((r, i) => r[n] / r[i]); }
function print(games, cost) {
  const t = table(games); console.log(`${t.n} games, ${t.ply.toFixed(0)} plies each, ${(t.draws * 100).toFixed(0)}% drawn, White scores ${(t.white * 100).toFixed(1)}%\ncard        cost  deck wins   +-    played a game   gain each time${t.slope ? "   one less   one more" : ""}`);
  for (const r of t.rows) console.log(`${r.card.padEnd(11)} ${String(cost[r.card] === undefined ? "" : cost[r.card]).padStart(3)}   ${(r.rate * 100).toFixed(1).padStart(5)}%  ${(r.err * 100).toFixed(1).padStart(4)}   ${r.cast.toFixed(2).padStart(8)}        ${(r.gain * 100).toFixed(1).padStart(6)}%${r.less ? `      ${(r.less * 100).toFixed(1)}%      ${(r.more * 100).toFixed(1)}%` : ""}`);
  if (games.some(g => g.did)) events(games);
  if (games.some(g => g.auto)) { console.log("\ndecks from the button against random ones:"); autos(games.filter(g => g.auto)); }
  const e = games.flatMap(g => g.errors || []); if (e.length) console.log(e.length, "cards the referee refused:", [...new Set(e)].slice(0, 5).join("; ")); return t;
}

/** The referee's games once more, for all the card games: the first difference in every one of them.
    games: [{ kind, timed, hands, steps: [{ story: [what the referee wrote down], is: { how the game stands after it } }] }] */
function replay(games) {
  const out = [], sorted = a => a.slice().sort(), same = (a, b) => JSON.stringify(a) === JSON.stringify(b), byId = a => a.slice().sort((x, y) => (JSON.stringify(x) < JSON.stringify(y) ? -1 : 1));
  games.forEach((g, n) => {
    let d = new CardGame(g.kind, { hands: [g.hands.w, g.hands.b], timed: g.timed, fen: g.start }), i = 0; const wb = c => (c === null ? null : "wb"[c]);
    const look = () => { const t = d.state(), c = d.me; return { fen: noted(d.p), tempo: d.sides.map(s => s.tempo), guess: d.sides.map(s => s.guess), chain: d.sides.map(s => s.chain), counter: d.sides.map(s => s.counter), hands: d.sides.map(s => sorted(s.hand)), mines: sorted(d.mines.map(x => E.name(x.sq) + "wb"[x.owner])),
      rules: sorted(d.rules.map(r => r.kind + (r.sq === null ? "" : E.name(r.sq)) + "wb"[r.side])), legal: sorted(d.allowed()), over: d.over ? { winner: wb(d.over.winner), why: d.over.why } : null, why: byId(d.sides[c].hand.map(id => [id, d.why(c, id)])), hand: byId(t.hand.map(h => (h.cost === undefined ? [h.id, h.can] : [h.id, h.cost, h.can]))),
      ...Object.fromEntries(["haste", "played", "back", "last", "resting", "rival", "dark", "max", "gain", "free", "channel", "siphon", "extra"].map(k => [k, t[k]])), laid: sorted(t.laid || []), worthy: sorted(t.hand.filter(h => h.gift).map(h => h.id)), bound: sorted((t.rules || []).map(r => r.kind + (r.sq || ""))), view: { ...t, fen: noted(d.p) }, ...more(d) }; };
    // (what the newer games have besides: every rest, every ritual, every curse)
    const more = d => ({ rest: d.sides.map((s, c) => Object.fromEntries(s.hand.filter(id => (s.rest[id] || 0) > s.turns).map(id => [id, s.rest[id] - s.turns]))), lasts: sorted(d.rules.map(r => r.kind + r.n)), bluff: d.sides.map(s => [s.bluffed, s.called, s.tells]), altar: d.sides.map(s => [s.altar, s.gift]),
      rites: sorted((d.rites || []).map(r => [E.name(r.sq), "wb"[r.owner], r.id, r.n, r.age].join())), curses: sorted((d.kind === "curse" ? d.laid : []).map(x => [E.name(x.sq), "wb"[x.owner], x.kind, x.since, x.maybe.map(E.name).join(" ")].join())), hexes: d.kind === "curse" ? sorted(d.p.marks().hexes.map(h => [h.sq, "wb"[h.side], h.kind, h.left, h.was || ""].join())) : [],
      laidin: d.kind === "curse" ? sorted(d.p.marks().curses.map(x => [x.sq, "wb"[x.owner], x.kind].join())) : [] });
    for (const s of g.steps) {
      const what = s.story.map(x => x.uci || x.card || x.drew || x.boom || x.offer || "call").join(" ");
      try { for (const x of s.story) { if (x.boom) continue; if (x.drew && !x.card) { d.give("wb".indexOf(x.c), x.drew); continue; } d = d.clone(); const r = x.call ? d.call() : x.offer ? d.offer(x.offer, x.gift) : x.card ? d.cast(x.card, x.sel, x.drew) : d.push(x.uci); if (x.san && r.san !== x.san) throw new Error(`${r.san} here, ${x.san} there`);
        for (const [k, a, b] of [["right", r.right, x.right], ["begins", r.begins, x.begins], ["times", x.offer && r.n, x.offer && x.n], ["fate", r.fate && sorted(r.fate.map(f => f.join())), x.fate && sorted(x.fate.map(f => f.join()))], ["broke", r.broke && sorted(r.broke.map(f => ["wb"[f[0]], f[1], f[2]].join())), x.broke && sorted(x.broke.map(f => f.join()))]]) if (!same(a, b)) throw new Error(`${k}: ${JSON.stringify(a)} here, ${JSON.stringify(b)} there`); } } catch (e) { out.push({ game: n, step: i, do: what, error: e.message }); return; }
      const mine = look(); for (const k of Object.keys(s.is)) if (!same(mine[k], s.is[k])) { out.push({ game: n, step: i, do: what, what: k, here: mine[k], referee: s.is[k] }); return; } i++;
    }
    // and in one go, as the analysis does it
    const r = CardGame.replay({ ...g, story: g.steps.flatMap(s => s.story) }), end = g.steps[g.steps.length - 1].is; if (r.stopped || noted(r.game.p) !== end.fen) out.push({ game: n, stopped: r.stopped, here: noted(r.game.p), referee: end.fen });
  }); return out;
}

function main() {
  const wt = require("worker_threads"), a = process.argv.slice(2), opt = (k, d) => { const i = a.indexOf("--" + k); return i < 0 ? d : a[i + 1]; };
  if (!wt.isMainThread) { const o = wt.workerData; for (;;) { const r = wt.receiveMessageOnPort(wt.parentPort); if (r && r.message === null) return; if (!r) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5); continue; } wt.parentPort.postMessage(o.versus ? versus(r.message, o) : game(r.message, o)); } }
  if (a[0] === "replay") { const games = JSON.parse(fs.readFileSync(a[1], "utf8")); console.log(JSON.stringify({ games: games.length, steps: games.reduce((n, g) => n + g.steps.length, 0), wrong: replay(games) })); return; }
  const cost = { ...DECK.cost, ...JSON.parse(opt("cost", "{}")) };
  if (a[0] === "read") { print(a.slice(1).filter(f => !f.startsWith("--")).flatMap(f => fs.readFileSync(f, "utf8").trim().split("\n").map(l => JSON.parse(l))), cost); return; }
  const n = +opt("games", 400), k = +opt("workers", 6), from = +opt("seed", 1), out = opt("out", null), o = { kind: opt("kind"), cost: JSON.parse(opt("cost", "{}")), rule: JSON.parse(opt("rule", "{}")), depth: +opt("depth", 3), vary: !!opt("vary"), auto: opt("auto"), picks: !!opt("picks"), price: opt("price") === undefined ? undefined : +opt("price"), decks: opt("decks") ? JSON.parse(opt("decks")) : undefined, versus: opt("versus") ? JSON.parse(opt("versus")) : undefined };
  try { require("os").setPriority(+opt("priority", 10)); } catch (e) { /* (only a wish: 10 leaves the computer to everything else, 0 is an ordinary program) */ }
  const games = [], t0 = Date.now(), most = +opt("seconds", 0); let next = from, over = false;
  const report = () => {
    if (over) return; over = true; const k = games.length; if (!k) { console.log("no game finished"); process.exit(1); }
    if (o.versus) { const v = games.map(x => x.score / 2), mean = v.reduce((a, x) => a + x, 0) / k, sd = Math.sqrt(v.reduce((a, x) => a + (x - mean) ** 2, 0) / k / k); console.log(`${JSON.stringify(o.versus)} scores ${(mean * 100).toFixed(1)}% +- ${(sd * 100).toFixed(1)} against the usual bot (${2 * k} games)`); }
    else print(games, cost);
    if (o.picks) { const v = games.map(g => (g.seed & 1 ? 1 - g.score : g.score)), m = v.reduce((a, x) => a + x, 0) / k; console.log(`the side that picks as the bots do scores ${(100 * m).toFixed(1)}% +- ${(100 * Math.sqrt(v.reduce((a, x) => a + (x - m) ** 2, 0)) / k).toFixed(1)}`); }
    console.log(((Date.now() - t0) / 1000).toFixed(0) + " s"); process.exit(0);
  };
  if (most) setTimeout(report, most * 1000);
  for (let i = 0; i < k; i++) {
    const w = new wt.Worker(__filename, { workerData: o }); const more = () => w.postMessage(next < from + n ? next++ : null);
    w.on("message", g => { if (over) return; games.push(g); if (out) fs.appendFileSync(out, JSON.stringify(g) + "\n"); more(); if (games.length === n) report(); }); w.on("error", e => { console.error(e); process.exit(1); }); more();
  }
}
module.exports = { CardGame, C, E, turn, game, table, replay, deal, dice, cardsOf, DECK };
if (require.main === module || !require("worker_threads").isMainThread) main();
