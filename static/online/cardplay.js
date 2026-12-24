/* The cards in the browser: what each of them does to a position, and how a bot plays with a hand of them. The referee is
   engine/spells.py with engine/cards.py; tests/test_decks.py lets both play the same games and compares them.
   Runs in the page, in a Web Worker (which brings vengine.js with it) and in Node.

     C.all(pos, "blink")            every way the side to move can play this card: [{ from: "c8", to: "e6" }, ...]
     C.on(pos, "blink", sel)        the position after it (a new one), or null when that may not stand
     C.bind(pos, "frost", sel)      what a card forbids the other side in its next move: { frozen, shield, calm }
     C.decide(state, how)           what a bot does now: { card, sel, moves }, or { moves } when it keeps its cards; { call } and { offer } in two of the games
     C.omen(side)                   a first curse for a bot (Curse Chess)

   A bot compares: the winning chances with each card, played in its best way and followed by the best move (after Haste: the best two),
   against those without it, and against what the Tempo is worth. It is never told what the other side holds or has hidden. */
(function (root, make) {
  "use strict";
  const node = typeof module !== "undefined" && module.exports, worker = typeof WorkerGlobalScope !== "undefined" && root instanceof WorkerGlobalScope;
  if (worker && !root.VEngine) importScripts("vengine.js" + root.location.search);
  const C = make(node ? require("./vengine.js") : root.VEngine);
  if (node) module.exports = C; else root.CardPlay = C;
  if (worker) { const other = root.onmessage; root.onmessage = e => (e.data.do === "cards" ? C.serve(e.data, m => root.postMessage(m)) : other(e)); }
})(typeof self !== "undefined" ? self : globalThis, function (E) {
  "use strict";
  const P = 1, N = 2, B = 3, R = 4, Q = 5, K = 6, BL = 16, { name, square, WIN } = E;
  const BOARD = ["swap", "blink", "reinforce", "knighting", "sabotage", "rally", "banish", "ascend", "crown", "squire"], RULES = ["frost", "aegis", "ceasefire", "phalanx", "blizzard"];
  const FULL = [0, 8, 2, 2, 2, 1];                         // pieces of each kind at the start
  const around = Array.from({ length: 64 }, (_, s) => { const a = []; for (let y = -1; y < 2; y++) for (let x = -1; x < 2; x++) { const f = (s & 7) + x, r = (s >> 3) + y; if (f >= 0 && f < 8 && r >= 0 && r < 8) a.push(r * 8 + f); } return a; });
  const rel = (c, s) => (c ? 7 - (s >> 3) : s >> 3);       // the rank, 0 to 7, from this side's own back rank

  // ================================================================ cards that change the board
  /** May this position stand, with this side to move after its own card? No pawn on the last ranks, no king attacked. */
  function stands(p, me) {
    for (let f = 0; f < 8; f++) if ((p.b[f] & 15) === P || (p.b[56 + f] & 15) === P) return false;
    return !p.attacked(p.kings[me ^ 1], me) && !p.attacked(p.kings[me], me ^ 1);
  }
  /** Change the board for a card, in place (p.save() comes first). Squares are numbers here: [], [square] or [from, to]. */
  function alter(p, card, q) {
    const me = p.turn, x = me * BL, up = me ? -8 : 8, b = p.b;
    if (card === "swap") { const a = b[q[0]], c = b[q[1]]; p.put(q[0], c); p.put(q[1], a); }
    else if (card === "blink") { const a = b[q[0]]; p.put(q[0], 0); p.put(q[1], a); }
    else if (card === "reinforce") p.put(q[0], P | x);
    else if (card === "knighting" || card === "squire") p.put(q[0], N | x);
    else if (card === "crown") p.put(q[0], Q | x);         // (in Spellbook Ascend goes by "crown", and Knighting by "squire")
    else if (card === "sabotage" || card === "banish") p.put(q[0], 0);
    else if (card === "ascend") { p.put(q[0], 0); p.put(q[0] + up, Q | x); }
    p.passant(-1); for (let i = 0; i < 4; i++) { const r = p.cr[i]; if (r >= 0 && b[r] !== (R | (i >> 1) * BL)) p.right(i, -1); }
    if (p.follow) p.follow(card === "swap" ? { [q[0]]: q[1], [q[1]]: q[0] } : card === "blink" ? { [q[0]]: q[1] } : card === "sabotage" || card === "banish" ? { [q[0]]: -1 } : {});      // (a ritual goes where its bearer goes)
  }
  /** Rally: every pawn that can steps forward, the foremost first; one that may not (it would give check) stays. Returns where they stand. */
  function rally(p) {
    const me = p.turn, up = me ? -8 : 8, own = P | me * BL, moved = [];
    const pawns = []; for (let s = 0; s < 64; s++) if (p.b[s] === own) pawns.push(s); pawns.sort((a, b) => rel(me, b) - rel(me, a) || a - b);
    for (const s of pawns) { const t = s + up; if (t < 0 || t > 63 || p.b[t] || rel(me, t) > 6) continue; p.put(s, 0); p.put(t, own); if (stands(p, me)) { moved.push(t); if (p.follow) p.follow({ [s]: t }); } else { p.put(t, 0); p.put(s, own); } }
    p.passant(-1); return moved;
  }
  const lift = (p, card, q) => { p.save(); if (card === "rally") { if (!rally(p).length) { drop(p); return false; } return true; } alter(p, card, q); if (stands(p, p.turn)) return true; drop(p); return false; };
  const drop = p => { p.undo(); p.turn ^= 1; };           // (undo gives the turn away; a card doesn't)

  /** Pawns this side has really lost: one that became a piece doesn't count. */
  function lost(p, me) { const n = [0, 0, 0, 0, 0, 0, 0]; for (let s = 0; s < 64; s++) if (p.b[s] && p.b[s] >> 4 === me) n[p.b[s] & 15]++; let more = 0; for (let t = N; t <= Q; t++) more += Math.max(0, n[t] - FULL[t]); return Math.max(0, 8 - n[P] - more); }

  const FROM = { squire: 3, knighting: 4, crown: 5 };      // a pawn that has come this far (0 is the back rank) can become more
  /** Every way to play a card, as numbers. */
  function ways(p, card) {
    const me = p.turn, b = p.b, out = [], own = s => b[s] && b[s] >> 4 === me, foe = s => b[s] && b[s] >> 4 !== me, t = s => b[s] & 15, tryIt = q => { if (lift(p, card, q)) { drop(p); out.push(q); } };
    if (card === "rally") { tryIt([]); return out; }
    if (card === "reinforce") { if (lost(p, me)) for (let f = 0; f < 8; f++) { const s = (me ? 48 : 8) + f; if (!b[s]) tryIt([s]); } return out; }
    if (card === "swap") { for (let a = 0; a < 64; a++) if (own(a) && t(a) < Q) for (let c = a + 1; c < 64; c++) if (own(c) && t(c) < Q && t(c) !== t(a)) tryIt([a, c]); return out; }
    if (card === "blink") { for (let a = 0; a < 64; a++) if (own(a) && t(a) >= N && t(a) <= R) for (let c = 0; c < 64; c++) if (!b[c] && rel(me, c) < 4) tryIt([a, c]); return out; }
    if (card === "frost") { const can = new Set(); if (true) { p.pass(); for (const m of p.moves()) can.add(m & 63); p.unpass(); } for (let s = 0; s < 64; s++) if (foe(s) && t(s) !== K && can.has(s)) out.push([s]); return out; }
    if (card === "aegis") { for (let s = 0; s < 64; s++) if (own(s) && t(s) !== K) out.push([s]); return out; }
    if (card === "mine") { for (let s = 0; s < 64; s++) if (!b[s]) out.push([s]); return out; }
    if (card === "blizzard") { for (let s = 0; s < 64; s++) if (around[s].some(q => foe(q) && t(q) !== K)) out.push([s]); return out; }
    if (card === "phalanx") return guards(p, me).length ? [[]] : [];
    for (let s = 0; s < 64; s++) {
      if (FROM[card] ? own(s) && t(s) === P && rel(me, s) >= FROM[card] : card === "sabotage" ? foe(s) && t(s) === P : card === "banish" ? foe(s) && (t(s) === N || t(s) === B)
        : card === "ascend" ? own(s) && t(s) === P && rel(me, s) === 6 && !b[s + (me ? -8 : 8)] : false) tryIt([s]);
    }
    return FROM[card] || ["sabotage", "banish", "ascend"].includes(card) ? out : [[]];
  }
  const guards = (p, me) => around[p.kings[me]].filter(s => s !== p.kings[me] && p.b[s] && p.b[s] >> 4 === me);
  const KEYS = { swap: ["a", "b"], blink: ["from", "to"] };
  const text = (card, q) => { const k = KEYS[card] || (q.length ? ["sq"] : []), o = {}; k.forEach((n, i) => { o[n] = name(q[i]); }); return o; };
  const numbers = (card, sel) => (KEYS[card] || (sel && sel.sq ? ["sq"] : [])).map(k => square(sel[k]));
  const all = (p, card) => ways(p, card).map(q => text(card, q));
  /** The position after a card that changes the board. */
  function on(p, card, sel) {
    const n = p.copy(); n.lp = n.sp = 0; if (!lift(n, card, numbers(card, sel))) return null;
    n.lp = n.sp = 0; n.keys = [n.h1, n.h2]; n.played = []; return n;
  }
  /** What a card forbids the other side in its next move, as squares. */
  function bind(p, card, q) {
    const me = p.turn; if (q && !Array.isArray(q)) q = numbers(card, q);
    return card === "frost" ? { frozen: [q[0]] } : card === "aegis" ? { shield: [q[0]] } : card === "ceasefire" ? { calm: true } : card === "phalanx" ? { shield: guards(p, me) }
      : card === "blizzard" ? { frozen: around[q[0]].filter(s => p.b[s] && p.b[s] >> 4 !== me && (p.b[s] & 15) !== K) } : null;
  }

  // ================================================================ the moves that rules leave
  /** The moves of the side to move, where rules bind it ({ kind, sq }): as the referee allows them. A card never leaves a side without a move. */
  function allowed(p, rules) {
    const every = p.moves(); if (!rules || !rules.length) return every;
    const frozen = new Set(), shield = new Set(); let calm = false; for (const r of rules) if (r.kind === "ceasefire" || r.kind === "altar") calm = true; else if (r.kind === "frost") frozen.add(r.sq); else if (r.kind === "aegis") shield.add(r.sq);
    const left = every.filter(m => { const from = m & 63, to = m >> 6 & 63, k = m >> 16 & 7; if (frozen.has(from)) return false; if (k === 3 || (k !== 2 && !p.b[to])) return true; return !calm && !shield.has(k === 2 ? to + (p.turn ? 8 : -8) : to); });
    return left.length ? left : every;
  }

  // ================================================================ how a bot thinks
  const chance = cp => (cp > WIN ? 1 : cp < -WIN ? 0 : 1 / (1 + Math.exp(-0.00368208 * cp)));            // winning chances, as people's games go
  let S = null;                                            // one search for everything: what it has seen once, it remembers
  const look = p => { if (!S) S = new E.Search(p); S.p = p; S.v = p.v; return S; };

  /* How well a bot plays: the depth it looks at, for how long at most, how many of the ways to play a card it notices, how loosely it
     chooses its moves (centipawns). */
  const LEVELS = [null, { depth: 1, ms: 250, sees: 0.12, noise: 230, lines: 14 }, { depth: 2, ms: 350, sees: 0.22, noise: 140, lines: 10 }, { depth: 3, ms: 500, sees: 0.35, noise: 85, lines: 8 }, { depth: 4, ms: 800, sees: 0.55, noise: 50, lines: 6 },
    { depth: 5, ms: 1300, sees: 0.8, noise: 28, lines: 4, wary: true }, { depth: 6, ms: 2000, sees: 1, noise: 14, lines: 3, wary: true }, { depth: 8, ms: 3200, sees: 1, noise: 5, lines: 2, wary: true }, { depth: 12, ms: 5000, sees: 1, noise: 0, lines: 1, wary: true }];
  const PRICE = 0.016;                                     // what a point of Tempo is worth, in winning chances
  const RULE = { ascend: "crown", knighting: "squire" };   // (Spellbook's own rules for these two)

  // Hidden Hand: how often a quiet card is a Bluff when nothing is known of the player, how often a card is called, how often a bot bluffs when it has nothing better to do
  const BLUFF = { share: 0.43, call: 0.25, often: 0.2 };
  // Sacrifice Chess: how often a card works for a pawn, knight, bishop, rook, queen (one that costs at most 6, a dearer one), and what it is worth to keep the altar for later
  const ALTAR = { times: [null, [1, 1], [2, 1], [2, 1], [3, 2], [4, 3]], most: { haste: 2, counter: 1 }, keep: 0.03 };
  // Ritual Chess: what a charged ritual is worth while it waits for its moment, in centipawns (about half of what the card brings when it is played well)
  const HOLD = { aegis: 110, frost: 122, phalanx: 24, ceasefire: 130, ascend: 230, blizzard: 142, sabotage: 95, knighting: 122, reinforce: 122, rally: 145, swap: 185, banish: 170, blink: 205, timewarp: 190, haste: 215 };
  /** The same for one that is on its way, or that has waited long without a use. Of the other side's only the age is known. */
  const charge = r => { if (!r.id) return 45 + 22 * Math.min(4, r.age); const v = HOLD[r.id]; return r.n ? v * (1 - r.n / (r.n + r.age + 2.5)) * 0.9 : v * Math.pow(0.94, Math.max(0, r.age - 4)); };

  /** state: what this side knows.
        fen, mines { w, b } (its own, and those it has seen)      hand [{ id, cost, can }]       tempo, max, gain (Tempo a turn)      played (a card this turn)
        haste (this side has two moves now), extra (and so many more)      rules [{ kind, sq }] (what binds it now)      last (the other side's last card)      back (the position Time warp goes back to)
        rival (the Tempo the other side may have)       laid (its own mines, as squares)       deck (Spellbook: Ascend needs only the 6th rank, Knighting the 4th)       silence (for how many turns)
        dark { n, now, mine, counter }: the other side's cards nobody saw anything of: how many since its last Counterspell, was there one just now,
        and has it shown a mine or a Counterspell before
        Hidden Hand: call (it can call that card a Bluff), tells [Bluffs, real cards] (what the other side's called cards were), bluffs { pays, call }
        Sacrifice Chess: altar (it can offer a piece), behind (by three points), gift { card, left, pay } (the card that has been paid for), and for a card in the hand: gift (an offering could go to it)
        Ritual Chess: ritual, rites [{ sq, owner, age, id, n }], and for a card in the hand: turns, on (its bearer), n (turns it still needs)
        Curse Chess: curse, hexes, curses, hints, rest (haunt() below)
      how: { level } or { depth, ms, sees, noise, lines, wary }, and rnd.
      What a bot does: { card, sel, moves }, { moves }, { call: true }, { offer: "d1", card } (then it is asked again).
      For the analysis: all (report every card), also { card, sel, offer } (weigh this way of playing it too), move (weigh this move too). Then there are
        lines [{ score, mate, line, more }]                            without a card (more: how many of the moves are followed by another one of the same side)
        found [{ card, sel, gain, score, g, moves, line, own }]        every card in its best ways, the best first; own: the one asked for
              begins: a ritual that is begun                           offer, times, pay, plays: a piece for this card, played like this
        own { score, mate, line }                                      the move asked for
        call { odds, g }                                               Hidden Hand: how likely the last card was a Bluff, and what calling it is worth
        cut                                                            the time ran out: what is missing here may still be good */
  function decide(state, how = {}) {
    if (state.curse) return haunt(state, how);
    const L = { ...(LEVELS[how.level] || LEVELS[6]), ...how }, rnd = how.rnd || Math.random, t0 = Date.now(), end = t0 + L.ms, left = () => end - Date.now(), rites = state.ritual ? state.rites : null, gift = state.gift && state.gift.left ? state.gift : null;
    const p = E.start("standard", state.fen, rites ? { rites: rites.map(r => ({ sq: r.sq, side: r.owner === "b" ? 1 : 0, value: charge(r), slow: r.n !== 0 })) } : state.mines), me = p.turn, rules = (state.rules || []).map(r => ({ kind: r.kind, sq: typeof r.sq === "string" ? square(r.sq) : r.sq })), s = look(p);
    const mineNow = rules.length ? { frozen: rules.filter(r => r.kind === "frost").map(r => r.sq), shield: rules.filter(r => r.kind === "aegis").map(r => r.sq), calm: rules.some(r => r.kind === "ceasefire" || r.kind === "altar") } : null, rate = how.price === undefined ? PRICE : how.price;
    let cut = false; const run = (o, rs = rules) => { const m = rs.length ? allowed(p, rs).map(x => p.uci(x)) : null, r = s.run({ ms: Math.max(30, left()), only: m, ...o }); if (r.lines.length && r.depth < o.depth && Math.abs(r.lines[0].score) <= WIN) cut = true; return r; };
    const first = p.moves(); if (!first.length) return { moves: [] }; const also = how.also || null;
    const talk = l => { const q = p.copy(), t = []; for (const m of l.moves.slice(0, 9)) { const u = q.uci(m); if (q.read(u) === null) break; t.push(u); q.go(m); if (t.length <= (l.own || 0)) q.pass(); } return t; };

    // ---------- Hidden Hand: was the last card a Bluff? What its owner's called cards were says how much they bluff; nobody can be read who mixes well, so a good bot calls at random, and more often against one who bluffs too much
    let odds = 0; if (state.tells) { const [b, r] = state.tells; odds = state.known === undefined ? (b + BLUFF.share * 4) / (b + r + 4) : +state.known; }        // (known: the analysis board has all cards open)
    const answer = state.call ? { odds, g: rate * (odds * (2 * state.bluffs.call + state.bluffs.pays) - (1 - odds) * 2 * state.bluffs.call) } : null;
    if (answer && !how.all && rnd() < Math.max(0, Math.min(0.8, BLUFF.call + (L.wary ? (odds - BLUFF.share) * 2.4 : 0)))) return { call: true, moves: [] };

    // ---------- without a card
    // A card nobody saw anything of may have been a mine, and it lies where the best answers land. A Counterspell may be waiting for the next card.
    // How likely that is: about one deck in four has the card at all, unless it has been seen before. (To fear more than that costs games.)
    const dark = (L.wary && !rites && state.dark) || {}, wary = L.wary || {}, real = state.tells ? 1 - odds : 1, fear = dark.now ? (dark.mine ? wary.mineSeen || 0.3 : wary.mine || 0.08) * real : 0, stop = dark.n ? (1 - Math.pow(state.tells ? 0.8 : 0.7, dark.n)) * (dark.counter ? wary.seen || 0.8 : wary.stop || 0.22) : 0;
    const twice = state.haste ? 1 + (state.extra || 0) : 0, base = run({ depth: twice ? Math.max(L.depth + 1, twice + 2) : L.depth, twice, bind: twice ? mineNow : null, multipv: fear ? Math.max(4, L.lines) : L.lines, ms: L.ms * (state.played && !gift ? 1 : 0.45) }), told = l => ({ score: l.score, mate: l.mate, line: talk(l), ...(l.own ? { more: l.own } : {}) });
    const VALUE = [0, 100, 320, 330, 500, 900, 0], hurt = l => { const m = l.moves[0], k = m >> 16 & 7, to = m >> 6 & 63; return k === 3 || p.b[to] || l.score > WIN || l.score < -WIN ? 0 : chance(l.score) - chance(l.score - VALUE[p.b[m & 63] & 15]); };
    if (fear && base.lines.length > 1) {                   // (the likeliest square is the one where it would hurt most)
      const top = base.lines[0].score, likely = base.lines.map(l => Math.exp((l.score - top) / 55) * hurt(l)), i = likely.indexOf(Math.max(...likely));
      base.lines = base.lines.map((l, j) => [chance(l.score) - fear * (j === i ? 0.5 : 0.12) * hurt(l), l]).sort((a, b) => b[0] - a[0]).map(x => x[1]);
    }
    const pick = r => {                                    // the best line, or for a weaker bot one that is nearly as good
      const top = r.lines[0]; if (!L.noise || Math.abs(top.score) > WIN) return top; let best = top, w = -Infinity;
      for (const l of r.lines) if (l.score >= top.score - L.noise * 1.8 && l.score > -WIN) { const v = l.score + (rnd() - 0.5) * 2 * L.noise; if (v > w) { w = v; best = l; } } return best; };
    const plan = l => { const q = p.copy(), t = []; for (let i = 0; i <= (l.own || 0); i++) { if (i) q.pass(); t.push(q.uci(l.moves[i])); q.go(l.moves[i]); } return t; };
    const stay = pick(base), out = { moves: plan(stay), score: base.lines[0].score, depth: base.depth };
    if (how.all) { out.lines = base.lines.map(told); out.found = []; if (answer) out.call = answer; if (how.move) { const had = base.lines.find(l => p.uci(l.moves[0]) === how.move), r = had ? null : run({ depth: Math.max(1, base.depth), only: [how.move], twice, bind: twice ? mineNow : null }); out.own = had ? told(had) : r.lines.length ? told(r.lines[0]) : null; } }
    const v0 = base.lines[0].score, w0 = chance(v0), hand = state.hand || [], usable = state.played && !gift ? [] : hand.filter(c => c.can !== false && c.cost <= state.tempo), altar = state.altar && !state.played && hand.some(c => c.gift);
    if ((!usable.length && !altar) || (v0 > WIN && !also)) { out.cut = cut; return out; } if (also) usable.sort((a, b) => (b.id === also.card) - (a.id === also.card));

    // ---------- every card it can pay, every way it notices to play it: a quick look at each, then the best of them as deeply as the move alone
    const tempo = state.tempo, max = state.max, gain = state.gain === undefined ? 2 : state.gain || (state.ritual ? 0 : 2), spare = Math.max(0, tempo + gain - max);
    const price = cost => rate * Math.max(0, cost - spare), net = (g, c) => (1 - stop) * g - price(c.cost) + stop * rate * 4, D = L.depth, found = [], notice = list => (L.sees >= 1 ? list : list.filter(() => rnd() < L.sees));
    const bound = () => rules.filter(r => r.sq === null || r.sq === undefined || p.b[r.sq]);        // (the rules stay on their squares, unless the square is empty now)
    const after = (card, q, f) => { if (!lift(p, card, q)) return null; const r = f(bound()); drop(p); return r; };               // with the card on the board
    const points = r => (r && r.lines.length ? r.lines[0].score : null), quickly = rs => (!p.any() ? null : rs.length || p.check(me) ? points(run({ depth: 1 }, rs)) : s.glance());         // (null: this card would leave no move at all, and the referee won't have that)
    const idOf = c => { const id = c.id === "mirror" ? state.last : c.id; return id && state.deck ? RULE[id] || id : id; }, still = s.glance();
    /** The ways to play a card that changes the board or binds the other side, by a quick look: [[value, squares], ...], the best first. */
    const quick = id => {
      const tries = []; if (BOARD.includes(id)) for (const q of notice(ways(p, id))) { const v = after(id, q, quickly); if (v !== null) tries.push([v - still, q]); }
      if (RULES.includes(id)) {
        let list = notice(ways(p, id));
        if (id === "blizzard") {                           // the same pieces from several squares, or fewer of them: once is enough
          const all = list.map(q => bind(p, id, q).frozen); list = list.filter((q, i) => !all.some((k, j) => j !== i && (k.length > all[i].length || (k.length === all[i].length && j < i)) && all[i].every(s => k.includes(s))));
        }
        const d = Math.min(D, 2); for (const q of list) { const v = points(run({ depth: d, bind: bind(p, id, q) })); if (v !== null) tries.push([v, q]); }
      }
      return tries.sort((a, b) => b[0] - a[0]);
    };
    const weigh = c => {
      const id = idOf(c), asked = also && !also.offer && also.card === c.id ? numbers(id, also.sel || {}) : null, same = q => !!asked && (id === "swap" ? q.slice().sort().join() === asked.slice().sort().join() : q.join() === asked.join()), times = gift ? gift.left : 1;
      let tries, deep;                                     // [[quick value, squares]] and (squares, depth) => the search with this card
      if (BOARD.includes(id)) { tries = quick(id); deep = (q, d) => after(id, q, rs => { let n = 1; while (id === "rally" && n < times && lift(p, id, q)) n++; const r = run({ depth: d }, rs); while (--n) drop(p); return r; }); }
      else if (RULES.includes(id)) { tries = quick(id); deep = (q, d) => run({ depth: d, bind: bind(p, id, q) }); }
      else if (id === "haste") { if (twice) return; tries = [[0, []]]; deep = (q, d) => run({ depth: Math.max(d + 1, times + 2), twice: times, bind: mineNow }); }
      else if (id === "timewarp") {
        if (!state.back) return; const o = E.start("standard", state.back, state.mines), more = rites ? rites.reduce((a, r) => a + (r.id === c.id && r.on ? 0 : charge(r) * ((r.owner === "b" ? 1 : 0) === me ? 1 : -1)), 0) : 0; look(o);
        const r = s.run({ depth: D, ms: Math.max(30, left()) }), v = r.lines.length ? r.lines[0].score + more : 0; look(p); if (r.lines.length) found.push({ c, sel: {}, v, line: null, g: net(chance(v) - w0, c), own: !!asked }); return;
      } else {
        const g = plain(c, id, asked); if (g) { const alone = !!asked && (id !== "mine" || g.sel.sq === also.sel.sq); found.push({ c, sel: g.sel || {}, v: v0, line: stay, g: net(g.g * times, c), own: alone }); if (asked && !alone) found.push({ c, sel: also.sel, v: v0, line: stay, g: net(g.own, c), own: true }); }
        else if (asked && id === "mine") found.push({ c, sel: also.sel, v: v0, line: stay, g: net(0.01, c), own: true }); return;
      }
      // the most promising ways again, half as deep, and the best of those as deep as the move alone
      let top = tries.slice(0, 7); if (D > 3 && top.length > 2) { top = top.map(([, q]) => [points(deep(q, D - 2)), q]).filter(x => x[0] !== null).sort((a, b) => b[0] - a[0]).slice(0, 2); }
      const last = top.slice(0, 2); if (asked && !last.some(([, q]) => same(q))) last.push([0, asked]);
      for (const [, q] of last) { const r = deep(q, D); if (!r || !r.lines.length) continue; const v = r.lines[0].score; found.push({ c, id, sel: text(id, q), v, line: r.lines[0], times, q, g: net(chance(v) - w0, c), own: same(q) }); if (left() < 20) { cut = true; break; } }
    };
    const begin = [];
    for (const c of usable) {
      if (!idOf(c)) continue; if (left() < L.ms * 0.12) { cut = true; break; } if (!rites) { weigh(c); continue; }
      const i = rites.findIndex(r => r.id === c.id && r.sq === c.on && (r.owner === "b" ? 1 : 0) === me); if (i < 0) { begin.push(c); continue; } p.save(); p.shift(i, -1); weigh(c); drop(p);          // (a ritual that is released is gone, and so is what it was worth)
    }
    if (begin.length) charging(begin); if (altar) offering();
    // the moves that go with a card: written down in the position the card leaves
    const within = (f, g) => (f.stage ? f.stage(g) : BOARD.includes(f.id) ? after(f.id, f.q, () => { let n = 1; while (f.id === "rally" && n < f.times && lift(p, f.id, f.q)) n++; const r = g(); while (--n) drop(p); return r; }) : g());
    const with_ = f => (f.line === stay ? out.moves : !f.line ? null : within(f, () => plan(f.line))), long = f => (!f.line ? [] : within(f, () => talk(f.line)));
    if (how.all) {
      out.cut = cut; out.found = found.map(f => ({ card: f.c.id, sel: f.sel, gain: chance(f.v) - w0, score: f.v, mate: f.line ? f.line.mate : null, g: f.g, moves: with_(f) || [], line: long(f), own: !!f.own, ...(f.line && f.line.own ? { more: f.line.own } : {}), ...(f.begins ? { begins: true } : {}),
        ...(f.offer === undefined ? {} : { offer: name(f.offer), times: f.times, pay: f.pay, plays: f.plays.map(q => text(f.id, q)) }) })).sort((a, b) => b.g - a.g); return out;
    }
    const best = found.sort((a, b) => b.g - a.g)[0], least = how.least !== undefined ? how.least : gift ? -0.02 : 0.004;
    if (!best || best.g <= least) { if (state.bluffs && !gift && usable.some(c => c.id === "bluff") && tempo < max - 1 && rnd() < BLUFF.often) return { ...out, card: "bluff", sel: {}, gain: 0, worth: 0 }; return out; }
    if (best.offer !== undefined) return { ...out, offer: name(best.offer), card: best.c.id, gain: chance(best.v) - w0, worth: best.g, moves: [] };
    return { ...out, card: best.c.id, sel: best.sel, gain: chance(best.v) - w0, worth: best.g, score: best.v, moves: with_(best) || [] };

    /** Cards that change nothing on the board: what they are worth, by what they do to the Tempo, or by where the other side is about to go. */
    function plain(c, id, asked) {
      const rival = state.rival === undefined ? 5 : state.rival, room = max - tempo + c.cost, take = Math.min(state.siphon || 3, rival);
      if (id === "bluff") return { g: rate * ((1 - BLUFF.call) * Math.min(state.bluffs.pays, room) - BLUFF.call * 2 * state.bluffs.call) };
      if (id === "channel") return { g: rate * Math.min(state.channel || 3, room) };
      if (id === "siphon") return take < 1 ? null : { g: rate * (take + Math.min(take, room)) };
      if (id === "counter") return { g: rate * 5 };
      if (id === "silence") return { g: rate * (rival > 7 ? 3 : rival > 5 ? 1.2 : 0.2) * (state.silence === 2 ? (rival > 7 ? 1.8 : 2.4) : 1) };      // (it hurts most when they can't hold more Tempo)
      if (id === "recall") return { g: rate * (Math.min(state.recall || 0, room) + (state.resting > 2 ? Math.min(3, state.resting * 0.45) : 0.2)) };           // (worth keeping for a strong card)
      if (id !== "mine") return null;                      // (Foresight, Spyglass, Scry and Hourglass are for people)
      // a mine: where will the next pieces land? The other side's best answers to the move in mind, each as likely as it is good
      const m0 = stay.moves[0], laid = new Set([...(state.laid || [])].map(q => (typeof q === "string" ? square(q) : q))), hope = new Map(); const was = new Set(); for (let q = 0; q < 64; q++) if (!p.b[q]) was.add(q);
      p.make(m0); if (p.moves().length) {
        const r = s.run({ depth: Math.max(1, D - 1), multipv: 5, ms: Math.max(30, left() * 0.4) }), t = r.lines.map(l => Math.exp((l.score - r.lines[0].score) / 55)), sum = t.reduce((a, x) => a + x, 0) + 0.35;
        const calm = 1 - chance(r.lines[0].score); r.lines.forEach((l, i) => {
          const m = l.moves[0], to = m >> 6 & 63, k = m >> 16 & 7; if (k === 3 || (p.b[m & 63] & 15) === K || !was.has(to) || laid.has(to)) return;
          p.make(m); const piece = p.b[to], them = p.turn ^ 1; p.save(); p.put(to, 0); const fine = !p.attacked(p.kings[them], me) && !p.attacked(p.kings[me], them); const v = fine ? s.glance() : null; drop(p); p.undo();
          if (fine && piece) hope.set(to, (hope.get(to) || 0) + t[i] / sum * Math.max(0, chance(v) - calm)); });
      }
      p.undo(); let sq = -1, w = 0; for (const [q, g] of hope) if (g > w) { w = g; sq = q; }
      return sq < 0 ? null : { g: w + 0.01, sel: { sq: name(sq) }, own: asked ? (hope.get(asked[0]) || 0) + 0.01 : 0 };
    }

    /** Ritual Chess: which ritual to begin, and on which piece. The best bearer is the one that still stands after the other side's best
        answers and is of use where it stands: the search counts the ritual with the piece that carries it. */
    function charging(list) {
      const free = [], d = Math.min(D, 3), i = rites.length, ref = points(run({ depth: d })); for (let q = 0; q < 64; q++) { const x = p.b[q]; if (x && x >> 4 === me && (x & 15) !== K && rel(me, q) >= 2 && !rites.some(r => square(r.sq) === q)) free.push(q); } if (!free.length || ref === null) return;
      // how much it promises: what it is worth on average, and what it could do on the board as it stands
      const promise = c => { const id = idOf(c), v = HOLD[c.id]; if (!BOARD.includes(id)) return v; const t = quick(id)[0]; return t ? v * 0.5 + Math.max(0, Math.min(350, t[0])) * 0.4 : v * 0.25; };
      const tie = (q, v, f) => { p.save(); p.carry(i, me, v, q, true); const r = f(); drop(p); return r; }, asked = also && !also.offer ? list.find(c => c.id === also.card) : null;
      let L2 = list.map(c => [c, promise(c) * Math.pow(0.95, c.turns || 3)]).sort((x, y) => y[1] - x[1]); L2 = L2.filter(([c], j) => c === asked || j < (how.all ? 3 : 2));
      for (const [c, w] of L2) {
        // (the search only sees the next moves: a bearer that the other side can get at soon is worth less)
        const v = Math.round(w * 0.45), risk = q => v * 0.06 * (p.attacked(q, me ^ 1) ? 2.5 : 0) + ((p.b[q] & 15) === P ? w * 0.05 : 0), tries = notice(free).map(q => { const x = tie(q, v, () => points(run({ depth: d }))); return [x === null ? -Infinity : x - risk(q), q]; }).sort((a, b) => b[0] - a[0]);
        const top = tries.slice(0, how.all ? 2 : 1).map(t => t[1]), mine = c === asked && also.sel && also.sel.sq ? square(also.sel.sq) : -1; if (mine >= 0 && !top.includes(mine)) top.push(mine);
        for (const q of top) {
          const stage = f => tie(q, v, f), r = stage(() => run({ depth: D })); if (!r.lines.length) continue; const x = r.lines[0].score - risk(q);
          found.push({ c, id: c.id, sel: { sq: name(q) }, v: x, line: r.lines[0], begins: true, stage, g: chance(x) - w0, own: q === mine }); if (left() < 20) { cut = true; return; }
        }
      }
    }

    /** Sacrifice Chess: a piece of its own for one of the cards. Of every kind of piece the one that is missed least, with every card in its best places. */
    function offering() {
      const keep = how.keep === undefined ? ALTAR.keep : how.keep, asked = also && also.offer ? square(also.offer) : -1, goods = [], count = {}, list = hand.filter(c => c.gift && idOf(c)), D2 = Math.min(D, 2);
      const without = (q, f) => { p.save(); p.put(q, 0); p.passant(-1); for (let i = 0; i < 4; i++) if (p.cr[i] === q) p.right(i, -1); const r = stands(p, me) && p.any() ? f([...bound(), { kind: "altar", sq: null }]) : null; drop(p); return r; };        // (no move of this turn can take anything)
      for (let q = 0; q < 64; q++) { const x = p.b[q]; if (x && x >> 4 === me && (x & 15) !== K) { const v = without(q, quickly); if (v !== null) goods.push([v, q, x & 15]); } } goods.sort((a, b) => b[0] - a[0]);
      const some = goods.filter(g => (count[g[2]] = (count[g[2]] || 0) + 1) <= (how.all ? 2 : 1) || g[1] === asked), ref2 = points(run({ depth: D2 })), tried = new Map(), plans = [];
      /** The board after the offering, with the card played as often as it works, each time in the best place: f looks at it. */
      const stage = (o, f) => without(o.at, rs => {
        const { id, k, list } = o; o.plays = []; if (RULES.includes(id)) { const m = { frozen: [], shield: [], calm: false }; for (const [, q] of list.filter(([, q]) => !q.length || p.b[q[0]] || id === "blizzard").slice(0, id === "phalanx" || id === "ceasefire" ? 1 : k)) { const b = bind(p, id, q); o.plays.push(q); m.frozen.push(...(b.frozen || [])); m.shield.push(...(b.shield || [])); m.calm = m.calm || !!b.calm; } return o.plays.length ? f(rs, { bind: m }) : null; }
        if (id === "haste") { o.plays.push([]); return f(rs, { twice: k, bind: { frozen: [], shield: [], ...mineNow, calm: true } }); } if (!BOARD.includes(id)) { o.plays.push([]); return f(rs, {}); }
        let n = 0; for (; n < k; n++) { let b = null, w = -Infinity; if (id === "rally") b = []; else for (const [, q] of list.slice(0, 12)) if (fits(p, id, q)) { const v = after(id, q, quickly); if (v !== null && v > w) { w = v; b = q; } } if (!b || !lift(p, id, b)) break; o.plays.push(b); }
        const r = n && p.any() ? f([...bound(), { kind: "altar", sq: null }], {}) : null; while (n--) drop(p); return r; });
      for (const c of list) {
        const id = idOf(c), big = c.cost > 6 ? 1 : 0; if (left() < L.ms * 0.2 && !(also && also.card === c.id)) { cut = true; break; }
        const more = ["channel", "siphon", "silence", "recall", "counter"].includes(id) ? plain({ ...c, cost: 0 }, id, null) : null; if (!more && !BOARD.includes(id) && !RULES.includes(id) && id !== "haste") continue; if (!tried.has(id)) tried.set(id, id === "haste" || more ? [] : quick(id)); if (!more && id !== "haste" && !tried.get(id).length) continue;
        for (const [, at, t] of some) {
          const own = at === asked && also.card === c.id, k = Math.min(ALTAR.most[id] || 4, ALTAR.times[t][big] + (state.behind ? 1 : 0)), pay = t === P ? Math.max(0, c.cost - 6) : 0; if (pay > tempo) continue; const o = { c, id, at, k, pay, own, list: tried.get(id), plus: more ? more.g * k : 0 };
          const v = stage(o, (rs, x) => (BOARD.includes(id) || more ? quickly(rs) : points(run({ depth: x.twice ? x.twice + 1 : D2, ...x }, rs)))); if (v === null) continue; o.quick = chance(v) - chance(BOARD.includes(id) || more ? still : ref2) + o.plus - rate * pay; plans.push(o);
        }
      }
      plans.sort((a, b) => b.own - a.own || b.quick - a.quick); let n = 0;
      for (const o of plans) {
        if (!o.own && (n >= (how.all ? 4 : 2) || o.quick < keep - 0.06)) continue; if (left() < 20) { cut = true; break; } n++;
        const r = stage(o, (rs, x) => run({ depth: x.twice ? Math.max(D + 1, x.twice + 2) : D, ...x }, rs)); if (!r || !r.lines.length) continue; const v = r.lines[0].score, g = chance(v) - w0 + o.plus;
        found.push({ c: o.c, id: o.id, sel: {}, v, line: r.lines[0], offer: o.at, times: o.k, pay: o.pay, plays: o.plays.slice(), stage: f => stage(o, f), g: g * (1 - stop / Math.max(1, o.k)) - rate * o.pay - keep, own: o.own });
      }
    }
  }
  /** Can this card still be played on these squares? (ways() found them a moment ago, but the board has changed since.) */
  function fits(p, card, q) {
    const me = p.turn, own = s => p.b[s] && p.b[s] >> 4 === me, foe = s => p.b[s] && p.b[s] >> 4 !== me, t = s => p.b[s] & 15;
    if (card === "swap") return own(q[0]) && own(q[1]) && t(q[0]) < Q && t(q[1]) < Q && t(q[0]) !== t(q[1]); if (card === "blink") return own(q[0]) && t(q[0]) >= N && t(q[0]) <= R && !p.b[q[1]];
    if (card === "reinforce") return !p.b[q[0]] && lost(p, me) > 0; if (FROM[card]) return own(q[0]) && t(q[0]) === P; return card === "sabotage" ? foe(q[0]) && t(q[0]) === P : card === "banish" ? foe(q[0]) && (t(q[0]) === N || t(q[0]) === B) : true;
  }

  // ================================================================ Curse Chess
  /** What a bot does with curses. state: { fen, played, hand [{ id, can }], hexes [the pieces that are struck], curses [its own; for the analysis all of
      them, with their owner], hints [[the squares a curse of the other side may lie on], ...], rest { kind: turns } (those of the other side that can't be
      out there) }. The moves: a square that may be cursed costs as much as it is likely to hurt. The curse: where the other side's best answers land,
      each as likely as it is good, and what it would do to the piece that comes. */
  function haunt(state, how) {
    const L = { ...(LEVELS[how.level] || LEVELS[6]), ...how }, rnd = how.rnd || Math.random, end = Date.now() + L.ms, left = () => end - Date.now(), me = state.fen.split(" ")[1] === "b" ? 1 : 0, side = c => (c === undefined ? me : c === "b" ? 1 : 0);
    const curses = state.curses.map(c => ({ sq: c.sq, kind: c.kind, owner: side(c.owner) })), open = curses.some(c => c.owner !== me), kinds = E.CURSES.slice(1).filter(k => !(state.rest || {})[k]);
    const p = E.start("standard", state.fen, { curses, hexes: state.hexes, hints: open || !(L.wary || how.all) ? null : { side: me, squares: state.hints || [], kinds } }), s = look(p); let cut = false; const run = o => { const r = s.run({ ms: Math.max(30, left()), ...o }); if (r.lines.length && r.depth < o.depth && Math.abs(r.lines[0].score) <= WIN) cut = true; return r; };
    if (!p.any()) return { moves: [] }; const usable = state.played ? [] : state.hand.filter(c => c.can), also = how.also || null, base = run({ depth: L.depth, multipv: L.lines, ms: L.ms * (usable.length ? 0.6 : 1) }), D = L.depth;
    const talk = l => { const q = p.copy(), t = []; for (const m of l.moves.slice(0, 9)) { const u = q.uci(m); if (q.read(u) === null) break; t.push(u); q.go(m); } return t; }, told = l => ({ score: l.score, mate: l.mate, line: talk(l) });
    let stay = base.lines[0]; if (L.noise && Math.abs(stay.score) <= WIN) { let w = -Infinity; for (const l of base.lines) if (l.score >= base.lines[0].score - L.noise * 1.8 && l.score > -WIN) { const v = l.score + (rnd() - 0.5) * 2 * L.noise; if (v > w) { w = v; stay = l; } } }
    const out = { moves: [p.uci(stay.moves[0])], score: base.lines[0].score, depth: base.depth }; if (how.all) { out.lines = base.lines.map(told); out.found = []; if (how.move) { const had = base.lines.find(l => p.uci(l.moves[0]) === how.move), r = had ? null : run({ depth: Math.max(1, base.depth), only: [how.move] }); out.own = had ? told(had) : r.lines.length ? told(r.lines[0]) : null; } }
    if (!usable.length || (Math.abs(out.score) > WIN && !also)) { out.cut = cut; return out; }
    // where the other side will go: its best answers to the move in mind, and what each curse would do to the piece that comes
    const hope = Object.fromEntries(E.CURSES.slice(1).map(k => [k, new Map()])), add = (k, q, g) => hope[k].set(q, (hope[k].get(q) || 0) + g), mine = new Map(curses.filter(c => c.owner === me).map(c => [c.kind, square(c.sq)])), own = also ? square(also.sel.sq) : -1;
    const answers = (weight, ms) => {
      const r = s.run({ depth: Math.max(1, Math.min(D - 1, 7)), multipv: 7, ms: Math.max(30, ms) }); if (!r.lines.length || Math.abs(r.lines[0].score) > WIN) return; const t = r.lines.map(l => Math.exp((l.score - r.lines[0].score) / 70)), sum = t.reduce((a, x) => a + x, 0) + 0.4;
      r.lines.forEach((l, i) => {
        const m = l.moves[0], to = m >> 6 & 63; if ((m >> 16 & 7) === 3 || (p.b[m & 63] & 15) === K || to < 16 || to > 47) return; const at = 64 + me * 64 + to, was = p.x[at]; p.set(at, 0); p.make(m); const plain = chance(s.glance()); p.undo();
        for (const k of E.CURSES.slice(1)) { p.set(at, E.CURSES.indexOf(k)); p.make(m); const v = chance(s.glance()); p.undo(); add(k, to, weight * t[i] / sum * Math.max(0, v - plain)); } p.set(at, was);
      });
    };
    p.make(stay.moves[0]); if (p.any()) answers(1, left() * 0.5); p.undo(); if (D > 2 && !p.check(me)) { p.pass(); if (p.any()) answers(0.35, left() * 0.5); p.unpass(); }        // (and where they would go if nothing happened: those squares stay good for longer)
    const list = [], free = q => q > 15 && q < 48 && !p.b[q] && q !== (stay.moves[0] >> 6 & 63) && !curses.some(c => c.owner === me && square(c.sq) === q);
    for (const c of usable) {
      const lies = mine.has(c.id) ? mine.get(c.id) : -1, stays = lies >= 0 ? (hope[c.id].get(lies) || 0) + 0.012 : 0; let top = [...hope[c.id]].filter(([q]) => free(q)).sort((a, b) => b[1] - a[1]).slice(0, how.all ? 2 : 1); const asked = also && also.card === c.id; if (asked && !top.some(t => t[0] === own)) top.push([own, hope[c.id].get(own) || 0]);
      for (const [q, g] of top) list.push({ card: c.id, sel: { sq: name(q) }, g: g - stays, gain: g, score: out.score, mate: null, moves: out.moves, line: [], own: !!asked && q === own });
    }
    if (how.all) { out.cut = cut; out.found = list.sort((a, b) => b.g - a.g); return out; } if (L.sees < 1 && rnd() > L.sees) return out;
    const near = list.map(f => [f.g * (0.8 + 0.4 * rnd()), f]).sort((a, b) => b[0] - a[0])[0]; return near && near[0] > 0.008 ? { ...out, card: near[1].card, sel: near[1].sel, gain: near[1].gain, worth: near[1].g } : out;
  }
  /** The first curse, before the game: one of the squares where the other side's pieces like to go, so that nobody can be sure of any. */
  function omen(c, rnd = Math.random) {
    const S = [["f6", 20, "toad doom stone"], ["c6", 17, "toad doom stone"], ["d6", 9, "doom shame stone"], ["e6", 8, "doom rage stone"], ["e5", 12, "doom rage shame"], ["d5", 13, "doom rage shame"], ["c5", 8, "doom toad rage"], ["b4", 5, "toad doom stone"], ["g4", 4, "toad stone doom"], ["f5", 4, "toad doom rage"]];
    let r = rnd() * S.reduce((a, x) => a + x[1], 0), i = 0; while (i < S.length - 1 && (r -= S[i][1]) >= 0) i++; const k = S[i][2].split(" "), q = S[i][0]; return [k[Math.min(2, Math.floor(rnd() * rnd() * 3.4))], c ? q[0] + (9 - +q[1]) : q];
  }

  // ================================================================ the worker
  function serve(job, post) {
    try { const t = Date.now(), r = decide(job.state, { level: job.level, ...(job.how || {}) }); post({ id: job.id, ...r, ms: Date.now() - t, done: true }); }
    catch (e) { post({ id: job.id, error: String(e && e.message || e), done: true }); }
  }

  return { all, on, ways, bind, rally, stands, allowed, guards, around, lost, numbers, text, decide, omen, serve, chance, LEVELS, BOARD, RULES, BLUFF, ALTAR, HOLD, PRICE };
});
