/* The games with cards in the browser: a whole game, card by card and move by move, by the referee's rules (engine/spells.py: Spell Chess,
   Minefield, Spellbook, Draft Chess, Hidden Hand, Sacrifice Chess, Ritual Chess, Curse Chess). The referee decides every real game; this
   copy is for the analysis, which goes on from any turn with other cards and other moves, and for the bot games that measure what a card
   is worth (tests/duel.js). tests/test_decks.py and tests/test_more_games.py let both play the same games and compare every step.

     g = new CardGame("deck", { hands: [["haste", ...], ["blink", ...]] })        two decks (sides are 0 for White and 1 for Black)
     g.why(c, "haste")     why this side can't play it now, or null            g.cast("frost", { sq: "f6" })     g.push("e2e4")
     g.state()             what the side to move knows, for decide() in cardplay.js
     g.clone()             the same game once more, to go on from here
     g.call()              Hidden Hand: "that was a Bluff!"                    g.offer("d1", "haste")     Sacrifice Chess: the piece on d1 for this card
     CardGame.replay(rec)  a finished game from the referee's record: every step with the game as it stood before and after it */
(function (root, make) {
  "use strict";
  const node = typeof module !== "undefined" && module.exports;
  if (node && !root.TabulaCards) require("../cardset.js");
  const G = make(node ? require("./vengine.js") : root.VEngine, node ? require("./cardplay.js") : root.CardPlay, root.TabulaCards);
  if (node) module.exports = G; else root.CardGame = G;
})(typeof window !== "undefined" ? window : globalThis, function (E, C, T) {
  "use strict";
  const { CARD, DECK, PLUS, GAMES } = T, PAWN = 1, KING = 6, BL = 16, ALL = Object.keys(CARD), SPELLS = ALL.filter(c => c !== "timewarp");
  const TRAPS = ["counter", "mine"], DARK = [...TRAPS, "aegis", "phalanx", "channel", "recall", "scry", "foresight", "spyglass", "bluff"];      // (the other side sees nothing of these)
  const BOOK = { free: false, hold: 6, every: 0, mineEvery: 0, mines: 2, max: DECK.max, begin: DECK.begin, turn: DECK.turn, after: true, surge: 1, channel: DECK.channel, siphon: DECK.siphon, silence: DECK.silence, recall: DECK.recall, rest: DECK.rest, book: true, cards: ALL };
  /* What the games differ in: hold (cards in the hand at most), every (turns until a new card), mineEvery (turns until a new Mine),
     mines (of one side on the board), max, begin, turn (Tempo at most, at the start, for a turn), after (it comes with the move, not before
     it), surge (at most for a capture and a check), silence (turns without a card), rest (turns until a card that was played is back; 0: it is gone),
     book (Spellbook's rules: six cards of your own, which rest). What else a game has is in its class below. */
  const KINDS = {
    spell: { free: false, hold: 5, every: 3, mineEvery: 0, mines: 2, max: 6, begin: [2, 2], turn: 1, after: false, surge: 2, channel: 2, siphon: 2, silence: 1, rest: 0, cards: SPELLS },
    mines: { free: true, hold: 4, every: 3, mineEvery: 2, mines: 64, max: 6, begin: [2, 2], turn: 1, after: false, surge: 2, channel: 2, siphon: 2, silence: 1, rest: 0, cards: SPELLS.filter(c => c !== "channel" && c !== "siphon") },
    deck: BOOK, draft: BOOK, hidden: BOOK, altar: { ...BOOK, mines: 4 }, ritual: { ...BOOK, free: true, turn: 0, surge: 0, cards: Object.keys(GAMES.ritual.turns) },
    curse: { free: true, hold: 5, every: 0, mineEvery: 0, mines: 0, max: 6, begin: [2, 2], turn: 0, after: true, surge: 0, channel: 2, siphon: 2, silence: 1, rest: 1, cards: Object.keys(GAMES.curse.lasts) },
  };
  const WEIGHT = { common: 55, rare: 35, legendary: 10 }, SIDE = ["White", "Black"];

  class Side {
    constructor(hand, tempo) { this.hand = hand.slice(); this.tempo = this.guess = tempo; this.turns = 0; this.played = this.scry = this.counter = this.now = false; this.chain = 0; this.last = null; this.rest = {}; this.order = []; this.dark = 0; this.shown = []; this.bluffed = this.called = false; this.tells = [0, 0]; this.altar = true; this.gift = null; }
    clone() { const s = Object.assign(Object.create(Side.prototype), this); s.hand = this.hand.slice(); s.rest = { ...this.rest }; s.order = this.order.slice(); s.shown = this.shown.slice(); s.tells = this.tells.slice(); s.gift = this.gift && { ...this.gift }; return s; }
  }

  class CardGame {
    /** o: { hands: [[...], [...]], fen, timed, rule (other numbers than the game's own), cost (other costs), rnd } */
    constructor(kind, o = {}) {
      if (new.target === CardGame && CLASS[kind]) return new CLASS[kind](kind, o);
      this.kind = kind; this.R = { ...KINDS[kind], ...(o.rule || {}) }; this.price = this.R.book ? { ...DECK.cost, ...(o.cost || {}) } : Object.fromEntries(ALL.map(c => [c, CARD[c].cost])); this.timed = o.timed !== false; this.rnd = o.rnd || Math.random;
      this.p = E.start("standard", o.fen); this.sides = [0, 1].map(c => new Side((o.hands || [])[c] || [], this.R.begin[c])); this.rules = []; this.mines = []; this.haste = null; this.extra = 0; this.over = null; this.before = [null, null]; this.fresh = true; this.ply = 0; this.log = []; this.setup(o);
      this.seen = new Map([[this.key(), 1]]); this.begin(this.me, true);
    }
    /** What a game has besides (its class says it), and in `lists` what has to be copied with it. */
    setup() { this.lists = []; }
    clone() {
      const g = Object.assign(Object.create(Object.getPrototypeOf(this)), this); for (const k of this.lists) g[k] = this[k].map(x => (x && typeof x === "object" ? { ...x } : x)); g.p = this.p.copy(); g.sides = this.sides.map(s => s.clone()); g.rules = this.rules.map(r => ({ ...r })); g.mines = this.mines.map(x => ({ ...x }));
      g.before = this.before.slice(); g.log = this.log.slice(); g.seen = new Map(this.seen); return g;
    }
    key() { return this.p.h1 + ":" + this.p.h2; }
    get me() { return this.p.turn; }

    // ------------------------------------------------ turns, Tempo, the hand
    begin(c, first = false) {
      const P = this.sides[c]; P.turns++; P.played = P.scry = P.now = false; this.fresh = true; if (first || this.R.after) return;
      this.gain(c, this.R.turn);
    }
    /** What the last turn brought to the hand: the referee says it (a finished game), or here it is drawn. */
    due(c) { const P = this.sides[c], out = []; if (this.R.every && P.turns % this.R.every === 0 && this.room(P)) out.push(this.draw(P)); if (this.R.mineEvery && P.turns > 1 && P.turns % this.R.mineEvery === 1) out.push("mine"); return out; }
    give(c, ids) { const P = this.sides[c]; for (const id of ids) if (id === "mine" && this.R.mineEvery) P.hand.unshift(id); else P.hand.push(id); }
    room(P) { return Math.max(0, this.R.hold - P.hand.filter(c => !(this.R.mineEvery && c === "mine")).length); }
    draw(P) { const pool = this.R.cards.filter(c => (c !== "hourglass" || this.timed) && !(c === "mine" && this.R.mineEvery) && P.hand.filter(x => x === c).length < 2), w = pool.map(c => WEIGHT[CARD[c].rarity]); let r = this.rnd() * w.reduce((a, x) => a + x, 0), i = 0; while (i < pool.length - 1 && (r -= w[i]) >= 0) i++; return pool[i]; }
    /** `open`: the other side can see this coming in (a move, a capture, a check). */
    gain(c, n, open = true) { const P = this.sides[c]; P.tempo = Math.min(this.R.max, P.tempo + n); if (open) P.guess = Math.min(this.R.max, P.guess + n); }
    cost(id, c) { if (this.R.free) return 0; if (this.R.book && id === "mirror") { const l = this.sides[c ^ 1].last; return l ? this.price[l] : 0; } return this.price[id]; }
    /** Turns until this card is back. */
    resting(c, id) { return this.R.rest ? Math.max(0, (this.sides[c].rest[id] || 0) - this.sides[c].turns) : 0; }
    lastResting(c) { const o = this.sides[c].order; for (let i = o.length - 1; i >= 0; i--) if (o[i] !== "recall" && o[i] !== "bluff" && this.resting(c, o[i])) return o[i]; return null; }

    // ------------------------------------------------ cards
    as(c, id) { return id === "mirror" ? this.sides[c ^ 1].last || "mirror" : id; }
    why(c, id) { const n = this.resting(c, id); return n && !this.over ? `It rests for ${n} more turn${n === 1 ? "" : "s"}.` : this.turnWhy(c) || this.cardWhy(c, id); }
    /** What keeps this side from playing any card at all. `again`: that it has played one this turn is no reason. */
    turnWhy(c, again = false) {
      if (this.over) return "The game is over."; if (this.me !== c) return "Cards are played on your own turn, before your move.";
      const still = Math.max(0, ...this.rules.filter(r => r.kind === "silence" && r.side === c).map(r => r.n)); if (still) return still > 1 ? "You are silenced this turn and the next." : "You are silenced this turn."; return this.sides[c].played && !again ? "One card a turn." : null;
    }
    /** What is wrong with this card at the moment. */
    cardWhy(c, id) {
      const P = this.sides[c], Q = this.sides[c ^ 1], as = this.as(c, id), cost = this.cost(id, c); if (id === "mirror" && !Q.last) return "They haven't played a card you could copy.";
      if (P.tempo < cost) return `This needs ${cost} Tempo. You have ${P.tempo}.`; if (as === "siphon" && Q.tempo < 1) return "They have no Tempo to take."; if (as === "timewarp" && !this.before[c]) return "You haven't made a move that could be taken back.";
      if (as === "spyglass" && this.p.check(c)) return "You are in check: that is the threat."; if (as === "counter" && P.counter) return "A Counterspell is already set."; if (as === "mine" && this.mines.filter(x => x.owner === c).length >= this.R.mines) return `You already have ${this.R.mines} mines.`;
      if (as === "phalanx" && !C.guards(this.p, c).length) return "None of your pieces stands next to your king."; if (this.R.book && as === "recall" && !this.lastResting(c)) return "None of your cards is resting."; return null;
    }
    can(c, id) { return this.why(c, id) === null; }
    /** The rule a card goes by: in Spellbook, Ascend needs only the 6th rank and Knighting the 4th. */
    rule(as) { return !this.R.book ? as : as === "ascend" ? "crown" : as === "knighting" ? "squire" : as; }
    /** Where this card can go now: all its ways, as { sq } or { from, to } or { a, b }. */
    ways(id) { const c = this.me, as = this.as(c, id); let w = C.all(this.p, this.rule(as)); if (as === "mine") w = w.filter(s => !this.mines.some(x => x.owner === c && x.sq === E.square(s.sq))); return w; }
    /** How often a card without a target works at once (more than once only with an offering: Sacrifice Chess). */
    times() { return 1; }
    /** The card has been paid: it rests, or it is gone. */
    spend(P, id, i) { if (this.R.rest) { P.rest[id] = P.turns + this.R.rest; P.order.push(id); } else P.hand.splice(i, 1); }
    /** A card has moved or removed pieces: what is tied to them follows (Ritual Chess). */
    carried() {}
    /** Play a card. Throws when it can't be played like this, and then nothing has changed. */
    cast(id, sel = {}, drew) {
      const c = this.me, P = this.sides[c], Q = this.sides[c ^ 1], foe = c ^ 1, i = P.hand.indexOf(id); if (i < 0) throw new Error("That card isn't in your hand."); const no = this.why(c, id); if (no) throw new Error(no);
      const as = this.as(c, id), k = this.times(c, as), q = C.numbers(as, sel); let next = null;
      if (C.BOARD.includes(as)) { next = C.on(this.p, this.rule(as), sel); if (!next) throw new Error(`${CARD[as].name}: it can't be played there.`); for (let j = 1; j < k; j++) next = C.on(next, this.rule(as), sel) || next; if (!next.moves().length) throw new Error(`${CARD[as].name}: that would leave you without a move.`); }
      else if (["frost", "aegis", "blizzard", "mine"].includes(as)) { if (!C.ways(this.p, as).some(w => w[0] === q[0]) || (as === "mine" && this.mines.some(x => x.sq === q[0] && x.owner === c))) throw new Error(`${CARD[as].name}: it can't be played there.`); }
      const paid = this.cost(id, c), first = !P.played, old = this.p; this.spend(P, id, i);
      P.tempo -= paid; P.guess = Math.max(0, P.guess - (C.BOARD.includes(as) || !first ? paid : this.R.max < 8 ? 3 : 4)); P.played = true; P.now = DARK.includes(as) && !Q.counter; P.dark += P.now; P.chain += first; const step = { c, card: id, as, sel, paid, ply: this.ply };
      if (P.chain >= 3 && !this.R.free) { P.chain = 0; this.gain(c, 1, false); step.chain = true; }
      this.log.push(step); if (Q.counter) { Q.counter = false; Q.dark = 0; if (!Q.shown.includes("counter")) Q.shown.push("counter"); step.fizzled = true; return step; }
      if (!TRAPS.includes(as) && as !== "bluff") P.last = as; if (k > 1) step.times = k;
      const bind = (kind, sq = null, n = 1) => this.rules.push({ kind, sq, side: foe, owner: c, n });
      if (next) { this.p = next; this.tidy(); this.carried(c, as, q, old, step); }
      else if (as === "counter") P.counter = true; else if (as === "mine") this.mines.push({ sq: q[0], owner: c }); else if (as === "frost" || as === "aegis") bind(as, q[0]);
      else if (as === "blizzard") for (const s of C.bind(this.p, as, q).frozen) bind("frost", s); else if (as === "phalanx") for (const s of C.guards(this.p, c)) bind("aegis", s, k);
      else if (as === "ceasefire") bind(as, null, k); else if (as === "silence") bind(as, null, this.R.silence * k); else if (as === "haste") { this.haste = c; this.extra = k - 1; } else if (as === "channel") this.gain(c, this.R.channel * k, false); else if (as === "scry") P.scry = true; else if (as === "bluff") P.bluffed = true;
      else if (as === "siphon") { const n = Math.min(this.R.siphon * k, Q.tempo); Q.tempo -= n; Q.guess = Math.max(0, Q.guess - n); this.gain(c, n, false); step.took = n; }
      else if (as === "recall") { if (this.R.rest) { for (let j = 0; j < k; j++) { const l = this.lastResting(c); if (l) { delete P.rest[l]; step.back = step.back ? step.back + "," + l : l; this.gain(c, this.R.recall, false); } } } else { step.drew = drew || Array.from({ length: Math.min(2, this.room(P)) }, () => { const x = this.draw(P); P.hand.push(x); return x; }); if (drew) this.give(c, drew); } }
      else if (as === "timewarp") { this.p = E.start("standard", this.before[c]); this.tidy(); this.carried(c, as, q, old, step); }
      if ((next || as === "timewarp") && this.tread(c)) this.done(); return step;
    }
    tidy() { this.rules = this.rules.filter(r => r.sq === null || this.p.b[r.sq]); }
    /** The other side's mines under the pieces that have just come to stand on them. */
    tread(c) {
      let gone = false; const at = s => this.p.b[s], under = this.mines.filter(x => x.owner !== c && at(x.sq) && at(x.sq) >> 4 === c).sort((a, b) => ((at(a.sq) & 15) !== KING) - ((at(b.sq) & 15) !== KING));
      for (const x of under) {
        this.mines.splice(this.mines.indexOf(x), 1); const Q = this.sides[x.owner]; if (!Q.shown.includes("mine")) Q.shown.push("mine"); const t = at(x.sq) & 15, note = { c: x.owner, boom: E.name(x.sq), piece: t, ply: this.ply, held: true };
        const held = this.rules.filter(r => r.kind === "aegis" && r.owner === c && r.sq === x.sq); this.log.push(note); if (t === KING || held.length) { for (const r of held) r.met = true; continue; }
        const n = this.p.copy(); n.lp = n.sp = 0; n.put(x.sq, 0); if (n.attacked(n.kings[c], c ^ 1) || (n.turn === c && n.attacked(n.kings[c ^ 1], c))) continue;
        n.passant(-1); for (let i = 0; i < 4; i++) { const r = n.cr[i]; if (r >= 0 && n.b[r] !== (4 | (i >> 1) * 16)) n.right(i, -1); } n.lp = n.sp = 0; n.keys = [n.h1, n.h2]; this.p = n; gone = true; note.held = false; this.tidy();
      }
      return gone;
    }

    // ------------------------------------------------ moves
    allowed() { return this.over ? [] : C.allowed(this.p, this.rules.filter(r => r.side === this.me && r.kind !== "silence")).map(m => this.p.uci(m)); }
    done() { const p = this.p; if (!p.moves().length) this.over = p.check(p.turn) ? { winner: p.turn ^ 1, why: "checkmate" } : { winner: null, why: "stalemate" }; else if (p.bare()) this.over = { winner: null, why: "not enough material" }; return !!this.over; }
    push(u) {
      if (this.over) throw new Error("The game is over."); const c = this.me, P = this.sides[c], m = this.p.read(u); if (m === null || !this.allowed().includes(this.p.uci(m))) throw new Error("illegal move");
      if (this.fresh) { this.before[c] = this.p.fen(); this.fresh = false; this.snap(c); }
      const from = m & 63, to = m >> 6 & 63, k = m >> 16 & 7, took = k === 2 || (k !== 3 && !!this.p.b[to]), step = { c, uci: u, san: this.p.san(m), took, piece: this.p.b[from] & 15, ply: this.ply + 1 };
      for (const r of this.rules) if (r.kind === "aegis" && r.owner === c) { if (k === 3) { const base = c * 56; if (r.sq === to) r.sq = base + (to > from ? 5 : 3); else if (r.sq === from) r.sq = base + (to > from ? 6 : 2); } else if (r.sq === from) r.sq = to; }
      if (this.p.x) this.p.fate = []; this.p.go(m); this.ply++; this.log.push(step); const boom = this.tread(c); this.landed(c, from, to, !took ? -1 : k === 2 ? to + (c ? 8 : -8) : to, step); if (boom) { step.boom = true; step.san = step.san.replace(/[+#]$/, "") + (this.p.check(this.p.turn) ? (this.p.moves().length ? "+" : "#") : ""); if (this.haste === c) { this.haste = null; this.extra = 0; } }
      this.gain(c, (this.R.after ? this.R.turn : 0) + Math.min(this.R.surge, (took ? 1 : 0) + (this.p.check(this.p.turn) ? 1 : 0)));
      if (this.done()) return step; const key = this.key(); this.seen.set(key, (this.seen.get(key) || 0) + 1); if (this.seen.get(key) >= 3 || this.p.half >= 100) { this.over = { winner: null, why: this.seen.get(key) >= 3 ? "threefold repetition" : "fifty moves" }; return step; }
      if (this.haste === c) {
        this.haste = null; const p = this.p, half = p.half; if (!p.check(p.turn)) { p.pass(); p.half = half; p.sp = p.lp = 0; if (p.moves().length) { if (this.extra) { this.haste = c; this.extra--; } p.keys = [p.h1, p.h2]; step.again = true; return step; } p.pass(); p.half = half; p.sp = p.lp = 0; }
        this.extra = 0;
      }
      this.rules = this.rules.filter(r => r.side !== c || r.n > 1).map(r => (r.side === c ? { ...r, n: r.n - 1 } : r)); if (!P.played) P.chain = 0; this.begin(c ^ 1); return step;
    }

    /** Before the first move of a turn: what Time warp needs besides the board. */
    snap() {}
    /** A move has gone from here to there and taken what stood on `at` (-1: nothing). */
    landed() {}

    // ------------------------------------------------ what a side knows
    /** What the side to move knows (bot_view in engine/spells.py). `all`: also the mines the other side has hidden. */
    state(all = false) {
      const c = this.me, P = this.sides[c], Q = this.sides[c ^ 1], names = w => this.mines.filter(x => x.owner === w).map(x => E.name(x.sq)), own = names(c), l = this.R.rest ? this.lastResting(c) : null;
      return { fen: this.p.fen(), mines: { ["wb"[c]]: own, ["bw"[c]]: all ? names(c ^ 1) : [] }, laid: own, hand: P.hand.map(id => ({ id, cost: this.cost(id, c), can: this.can(c, id) })), tempo: P.tempo, max: this.R.max, gain: this.R.turn, free: this.R.free, played: P.played, haste: this.haste === c, extra: this.haste === c ? this.extra : 0,
        rules: this.rules.filter(r => r.side === c && r.kind !== "silence").map(r => ({ kind: r.kind, sq: r.sq === null ? null : E.name(r.sq) })), last: P.hand.includes("mirror") ? Q.last : null, back: this.before[c], rival: Q.guess, resting: l ? this.price[l] : 0, channel: this.R.channel, siphon: this.R.siphon, silence: this.R.silence, recall: this.R.recall, deck: !!this.R.book,
        dark: { n: Q.dark, now: Q.now, mine: Q.shown.includes("mine"), counter: Q.shown.includes("counter") } };
    }

    // ------------------------------------------------ a finished game once more
    /** rec: { kind, timed, hands: { w, b }, story: [{ c, card, sel, drew } | { c, uci } | { c, drew }] }. Returns { game (at the end), steps: [{ ...what happened, was (the game before it), now (after it) }] }.
        A step that can't be played again (which would be a mistake in this file) ends the replay: `stopped`. */
    static replay(rec) {
      let g = new CardGame(rec.kind, { hands: [rec.hands.w, rec.hands.b], timed: rec.timed }), stopped = null; const steps = [];
      for (const s of rec.story) {
        if (s.boom) continue; if (s.drew && !s.card) { g.give("wb".indexOf(s.c), s.drew); continue; }
        const was = g; g = g.clone(); let step; try { step = s.call ? g.call() : s.offer ? g.offer(s.offer, s.gift) : s.card ? g.cast(s.card, s.sel || {}, s.drew) : g.push(s.uci); if (s.fen && !s.boomed && g.p.fen().split(" ").slice(0, 2).join() !== s.fen.split(" ").slice(0, 2).join()) throw new Error("another position"); } catch (e) { stopped = `${s.card || s.uci || s.offer || "call"}: ${e.message}`; g = was; break; }
        steps.push({ ...step, was, now: g });
      }
      return { game: g, steps, stopped };
    }
  }

  // ================================================================ Hidden Hand: a seventh card that does nothing, and calling it (HiddenGame)
  class Hidden extends CardGame {
    cost(id, c) { return id === "bluff" ? 0 : super.cost(id, c); }
    spend(P, id, i) { super.spend(P, id, i); if (id === "bluff") P.rest[id] = P.turns + GAMES.hidden.rest; }
    begin(c, first = false) { super.begin(c, first); const P = this.sides[c]; P.called = false; if (P.bluffed) { P.bluffed = false; this.gain(c, GAMES.hidden.pays, false); } }
    /** Why this side can't call the other side's card now, or null. */
    callWhy(c) {
      const P = this.sides[c], Q = this.sides[c ^ 1], n = GAMES.hidden.call; if (this.over) return "The game is over."; if (!Q.now || Q.called) return "There is no card you could call.";
      if (this.me !== c || !this.fresh || P.played) return "A card is called at the start of your turn, before your own card and your move."; return P.tempo < n ? `Calling needs ${n} Tempo. You have ${P.tempo}.` : null;
    }
    call() {
      const c = this.me, no = this.callWhy(c); if (no) throw new Error(no); const P = this.sides[c], Q = this.sides[c ^ 1], right = Q.bluffed, [won, lost] = right ? [P, Q] : [Q, P], n = GAMES.hidden.call, max = this.R.max;
      Q.called = true; Q.bluffed = false; Q.tells[right ? 0 : 1]++; lost.tempo = Math.max(0, lost.tempo - n); lost.guess = Math.max(0, lost.guess - n); won.tempo = Math.min(max, won.tempo + n); won.guess = Math.min(max, won.guess + n);
      const step = { c, call: true, right, ply: this.ply }; this.log.push(step); return step;
    }
    state(all) { const c = this.me; return { ...super.state(all), ...(all ? { known: this.sides[c ^ 1].bluffed } : {}), call: this.callWhy(c) === null, tells: this.sides[c ^ 1].tells.slice(), bluffs: { pays: GAMES.hidden.pays, call: GAMES.hidden.call } }; }
  }

  // ================================================================ Sacrifice Chess: a piece for a card (AltarGame)
  const TIMES = { 1: [1, 1], 2: [2, 1], 3: [2, 1], 4: [3, 2], 5: [4, 3] }, WORTH = [0, 1, 3, 3, 5, 9, 0], MOST = { haste: 2, counter: 1 }, NOT_PAID = ["foresight", "spyglass", "scry", "hourglass", "timewarp"];
  class Altar extends CardGame {
    points(c) { let n = 0; for (const x of this.p.b) if (x && x >> 4 === c) n += WORTH[x & 15]; return n; }
    behind(c) { return this.points(c ^ 1) - this.points(c) >= GAMES.altar.behind; }
    /** What the piece on this square brings for this card: [how often it works, what still has to be paid]. */
    worth(c, id, s) { const t = this.p.b[s] & 15, cost = this.cost(id, c); return [Math.min(MOST[this.as(c, id)] || 4, TIMES[t][cost > GAMES.altar.small ? 1 : 0] + (this.behind(c) ? 1 : 0)), t === PAWN ? Math.max(0, cost - GAMES.altar.off) : 0]; }
    /** The board without this piece, or null when the side can't do without it. */
    without(c, s) { const n = this.p.copy(); n.lp = n.sp = 0; n.put(s, 0); n.passant(-1); for (let i = 0; i < 4; i++) if (n.cr[i] === s) n.right(i, -1); n.lp = n.sp = 0; n.keys = [n.h1, n.h2]; return C.stands(n, c) && n.moves().length ? n : null; }
    offerings(c) { const out = []; for (let s = 0; s < 64; s++) { const x = this.p.b[s]; if (x && x >> 4 === c && (x & 15) !== KING && this.without(c, s)) out.push(s); } return out; }
    altarWhy(c) { const P = this.sides[c], n = GAMES.altar.opens - P.turns; return !P.altar ? "The altar has had its offering: once a game." : n > 0 && !this.over ? `The altar opens in ${n} turn${n === 1 ? "" : "s"}.` : this.turnWhy(c) || (this.p.attacked(this.p.kings[c], c ^ 1) ? "You are in check: the altar has to wait." : null); }
    offer(sq, id) {
      const c = this.me, P = this.sides[c], no = this.altarWhy(c), s = E.square(sq); if (no) throw new Error(no); const x = this.p.b[s], next = x && x >> 4 === c && (x & 15) !== KING ? this.without(c, s) : null;
      if (!next) throw new Error("Choose one of your own pieces that you can do without."); if (!P.hand.includes(id)) throw new Error("That card isn't in your hand."); if (NOT_PAID.includes(this.as(c, id))) throw new Error(`${CARD[id].name}: an offering is wasted on this card.`);
      const [left, pay] = this.worth(c, id, s), old = this.p, back = () => { this.p = old; P.altar = true; P.gift = null; }; this.p = next; P.altar = false; P.gift = { card: id, left, pay };
      const wrong = this.why(c, id) || (!this.ways(id).length ? `${CARD[id].name}: there is nothing it can be played on now.` : null); if (wrong) { back(); throw new Error(wrong); }
      this.tidy(); this.rules.push({ kind: "altar", sq: null, side: c, owner: c, n: 1 }); const step = { c, offer: sq, gift: id, n: left, pay, piece: x & 15, ply: this.ply }; this.log.push(step); return step;
    }
    gift(c, id) { const g = this.sides[c].gift; return g && g.left && (id === undefined || g.card === id) ? g : null; }
    resting(c, id) { return this.gift(c, id) ? 0 : super.resting(c, id); }
    cost(id, c) { const g = this.gift(c, id); return g ? g.pay : super.cost(id, c); }
    turnWhy(c, again = false) { return super.turnWhy(c, again || !!this.gift(c)); }
    why(c, id) { const g = this.gift(c); return g && g.card !== id && !this.over ? `The offering was made for ${CARD[g.card].name}.` : super.why(c, id); }
    times(c, as) { const g = this.gift(c); return g && !CARD[as].need ? g.left : 1; }
    cast(id, sel, drew) { const g = this.gift(this.me, id), all = !CARD[this.as(this.me, id)].need, step = super.cast(id, sel, drew); if (g) { g.left = all && !step.fizzled ? 0 : g.left - 1; g.pay = 0; step.paidBy = "altar"; } return step; }
    begin(c, first = false) { super.begin(c, first); for (const s of this.sides) s.gift = null; }
    /** Could an offering go to this card? (It may rest, and its cost doesn't matter.) */
    worthy(c, id) { const P = this.sides[c], was = P.gift; if (this.over || c !== this.me || !P.altar || NOT_PAID.includes(this.as(c, id))) return false; P.gift = { card: id, left: 1, pay: 0 }; const no = this.why(c, id); P.gift = was; return !no && this.ways(id).length > 0; }
    state(all) { const c = this.me, g = this.gift(c), s = super.state(all); for (const h of s.hand) h.gift = this.worthy(c, h.id); return { ...s, altar: this.altarWhy(c) === null, behind: this.behind(c), gift: g ? { ...g } : null }; }
  }

  // ================================================================ Ritual Chess: a spell that a piece has to carry first (RitualGame)
  const RITES = GAMES.ritual.turns;
  class Ritual extends CardGame {
    setup() { this.rites = []; this.broke = []; this.then = [null, null]; this.lists = ["rites", "broke", "then"]; }
    cost() { return 0; }
    rite(c, id) { return this.rites.find(r => r.owner === c && r.id === id) || null; }
    /** Does a ritual charge on this square? */
    out(c, s) { return (c ? 8 - (s >> 3) : (s >> 3) + 1) >= GAMES.ritual.rank; }
    begin(c, first = false) { super.begin(c, first); for (const r of this.rites) if (r.owner === c && this.out(c, r.sq)) { r.n = Math.max(0, r.n - 1); r.age++; } }
    bearers(c) { const out = []; for (let s = 0; s < 64; s++) { const x = this.p.b[s]; if (x && x >> 4 === c && (x & 15) !== KING && this.out(c, s) && !this.rites.some(r => r.sq === s)) out.push(s); } return out; }
    why(c, id) {
      const r = this.rite(c, id); if (this.over || (r && !r.n)) return super.why(c, id); if (r) return this.out(c, r.sq) ? `It is charging: ${r.n} more turn${r.n === 1 ? "" : "s"}.` : "It doesn't charge on your first two ranks.";
      const n = this.resting(c, id); if (n) return `It rests for ${n} more turn${n === 1 ? "" : "s"}.`; const no = this.turnWhy(c), most = GAMES.ritual.most; if (no) return no;
      if (this.rites.filter(x => x.owner === c).length >= most) return `Only ${most === 2 ? "two" : most} rituals at a time.`; return this.bearers(c).length ? null : "It needs a piece of yours on the third rank or further.";
    }
    ways(id) { return this.rite(this.me, id) ? super.ways(id) : this.bearers(this.me).map(s => ({ sq: E.name(s) })); }
    cast(id, sel = {}, drew) {
      const c = this.me, P = this.sides[c]; if (!P.hand.includes(id)) throw new Error("That card isn't in your hand."); const no = this.why(c, id); if (no) throw new Error(no); if (this.rite(c, id)) return super.cast(id, sel, drew);
      const s = sel.sq ? E.square(sel.sq) : -1; if (!this.bearers(c).includes(s)) throw new Error("Choose a piece of yours on the third rank or further."); P.played = true;
      const n = RITES[id] + ((this.p.b[s] & 15) === PAWN ? GAMES.ritual.pawn : 0); this.rites.push({ sq: s, owner: c, id, n, age: 0, laid: s }); const step = { c, card: id, as: id, sel: { sq: sel.sq }, begins: n, paid: 0, ply: this.ply }; this.log.push(step); return step;
    }
    spend(P, id, i) { super.spend(P, id, i); this.rites = this.rites.filter(r => !(r.id === id && this.sides[r.owner] === P)); }
    broken(list, step) { for (const r of list) { this.rites.splice(this.rites.indexOf(r), 1); const P = this.sides[r.owner]; P.rest[r.id] = P.turns + GAMES.ritual.broken; this.broke.push({ owner: r.owner, id: r.id, ply: this.ply }); } if (list.length) step.broke = list.map(r => [r.owner, r.id, E.name(r.sq)]); }
    landed(c, from, to, at, step) { this.broken(this.rites.filter(r => r.owner !== c && r.sq === at), step); for (const r of this.rites) if (r.owner === c && r.sq === from) r.sq = to; }
    snap(c) { this.then[c] = { rites: this.rites.map(r => ({ ...r })), ply: this.ply }; }
    carried(c, as, q, old, step) {
      const go = {}; if (as === "blink") go[q[0]] = q[1]; else if (as === "swap") { go[q[0]] = q[1]; go[q[1]] = q[0]; } else if (as === "rally") { const n = old.copy(); n.lp = n.sp = 0; for (const s of C.rally(n)) go[s - (c ? -8 : 8)] = s; }
      else if (as === "timewarp") {
        const t = this.then[c], key = r => r.owner + r.id, then = new Map(t.rites.map(r => [key(r), r])), now = new Set(this.rites.map(key)); for (const r of this.rites) r.sq = then.has(key(r)) ? then.get(key(r)).sq : r.laid;        // (one that was begun since then: its bearer stood where it began)
        for (const x of this.broke) if (x.ply > t.ply && then.has(key(x)) && !now.has(key(x))) { this.rites.push({ ...then.get(key(x)) }); delete this.sides[x.owner].rest[x.id]; }
        this.broke = this.broke.filter(x => x.ply <= t.ply); this.rites = this.rites.filter(r => this.p.b[r.sq] && this.p.b[r.sq] >> 4 === r.owner); return;
      }
      for (const r of this.rites) if (go[r.sq] !== undefined) r.sq = go[r.sq]; this.broken(this.rites.filter(r => !this.p.b[r.sq] || this.p.b[r.sq] >> 4 !== r.owner), step);          // (Banish and Sabotage can take a bearer)
    }
    state(all) {
      const c = this.me, s = super.state(all); for (const h of s.hand) { const r = this.rite(c, h.id); h.turns = RITES[h.id]; if (r) { h.on = E.name(r.sq); h.n = r.n; } }
      return { ...s, ritual: true, resting: 0, rites: this.rites.map(r => ({ sq: E.name(r.sq), owner: "wb"[r.owner], age: r.age, ...(all || r.owner === c ? { id: r.id, n: r.n } : {}) })) };
    }
  }

  // ================================================================ Curse Chess: hidden squares that strike (CurseGame; what they do is in vengine.js, Cursed)
  const CURSES = Object.keys(GAMES.curse.lasts), WORD = { 2: "two", 3: "three" };
  class Curse extends CardGame {
    setup(o) {
      this.p = E.start("standard", o.fen, { curses: [] }); this.laid = []; this.lists = ["laid"]; for (const s of this.sides) s.hand = CURSES.slice();
      (o.hands || []).forEach((h, c) => { if (h && h.length) this.lay(c, h[0], E.square(h[1]), 1); });
    }
    /** A curse on a square. maybe: where the other side may think it is, all it hears is the file. */
    lay(c, kind, s, since) { const maybe = []; for (let q = 16 + (s & 7); q < 48; q += 8) if (!this.p.b[q]) maybe.push(q); this.laid.push({ sq: s, owner: c, kind, since, maybe }); this.p.set(64 + c * 64 + s, E.CURSES.indexOf(kind)); this.p.xp = 0; this.p.keys = [this.p.h1, this.p.h2]; }
    key() { const x = this.p.x; let h = ""; if (x) for (let s = 0; s < 64; s++) if (x[s]) h += s + "." + x[s] + " "; return this.p.fen().split(" ").slice(0, 4).join(" ") + h; }
    begin(c) { const P = this.sides[c]; P.turns++; P.played = false; this.fresh = true; }
    cost() { return 0; }
    free(c) { const out = []; for (let s = 16; s < 48; s++) if (!this.p.b[s] && !this.laid.some(x => x.owner === c && x.sq === s)) out.push(s); return out; }
    lies(c, kind) { return this.laid.find(x => x.owner === c && x.kind === kind) || null; }
    why(c, id) {
      const P = this.sides[c]; let n = Math.max(0, (P.rest[id] || 0) - P.turns); if (n && !this.over) return `It rests for ${n} more turn${n === 1 ? "" : "s"}.`; if (this.over) return "The game is over."; if (this.me !== c) return "Curses are laid on your own turn, before your move."; if (P.played) return "One curse a turn.";
      const x = this.lies(c, id), most = GAMES.curse.most; if (x) { n = x.since + GAMES.curse.stay - P.turns; return n > 0 ? `It lies on ${E.name(x.sq)}. You can move it in ${n} turn${n === 1 ? "" : "s"}.` : null; }
      return this.laid.filter(y => y.owner === c).length >= most ? `Only ${WORD[most] || most} curses at a time.` : null;
    }
    ways() { return this.free(this.me).map(s => ({ sq: E.name(s) })); }
    cast(id, sel = {}) {
      const c = this.me, P = this.sides[c], no = CURSES.includes(id) ? this.why(c, id) : "That card isn't in your hand."; if (no) throw new Error(no); const s = sel.sq ? E.square(sel.sq) : -1; if (!this.free(c).includes(s)) throw new Error("Choose an empty square on the ranks 3 to 6.");
      const old = this.lies(c, id); if (old) { this.laid.splice(this.laid.indexOf(old), 1); this.p.set(64 + c * 64 + old.sq, 0); } P.played = true; this.lay(c, id, s, P.turns); const step = { c, card: id, as: id, sel: { sq: sel.sq }, paid: 0, ply: this.ply, ...(old ? { moved: E.name(old.sq) } : {}) }; this.log.push(step); return step;
    }
    allowed() { return this.over ? [] : this.p.moves().map(m => this.p.uci(m)); }
    landed(c, from, to, at, step) {
      const fate = this.p.fate, foe = c ^ 1; this.p.fate = null; let woke = false;
      for (const [kind, sq, what] of fate) if (what === "struck" || what === "wasted") { woke = true; const i = this.laid.findIndex(x => x.owner === foe && x.kind === kind && E.name(x.sq) === sq); this.laid.splice(i, 1); const Q = this.sides[foe]; Q.rest[kind] = Q.turns + GAMES.curse.rest[kind]; }
      const x = this.p.b[to]; if (x && x >> 4 === c && (woke || !this.p.x[to])) for (const l of this.laid) if (l.owner === foe && l.sq !== to) l.maybe = l.maybe.filter(q => q !== to); if (fate.length) step.fate = fate;
    }
    state(all) {
      const c = this.me, P = this.sides[c], Q = this.sides[c ^ 1], m = this.p.marks();
      return { fen: this.p.fen(), curse: true, played: P.played, hand: CURSES.map(id => ({ id, can: this.can(c, id) })), hexes: m.hexes.map(h => ({ ...h, side: "wb"[h.side] })), curses: this.laid.filter(x => all || x.owner === c).map(x => ({ sq: E.name(x.sq), kind: x.kind, ...(all ? { owner: "wb"[x.owner] } : {}) })),
        hints: this.laid.filter(x => x.owner !== c).map(x => x.maybe.map(E.name)), rest: Object.fromEntries(CURSES.filter(k => (Q.rest[k] || 0) > Q.turns).map(k => [k, Q.rest[k] - Q.turns])) };
    }
  }
  const CLASS = { hidden: Hidden, altar: Altar, ritual: Ritual, curse: Curse };
  CardGame.KINDS = KINDS; CardGame.SIDE = SIDE; CardGame.RITES = RITES; CardGame.CURSES = CURSES; CardGame.TIMES = TIMES; CardGame.NOT_PAID = NOT_PAID; CardGame.MOST = MOST; CardGame.TRAPS = TRAPS; CardGame.DARK = DARK; return CardGame;
});
