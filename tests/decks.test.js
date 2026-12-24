/* The decks of Spellbook (static/online/decks.js): the auto deck, the ready decks and what is said about a deck.

     node tests/decks.test.js                                                                                                        */
"use strict";
const path = require("path"), assert = require("assert"), D = require(path.join(__dirname, "..", "static", "online", "decks.js")), { DECK, CARD } = globalThis.TabulaCards;
let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };          // (the same every time)
const ALL = Object.keys(DECK.cost), avg = c => c.reduce((a, x) => a + D.costOf(x), 0) / c.length, legal = (c, timed) => c.length === 6 && new Set(c).size === 6 && c.every(x => ALL.includes(x)) && (timed || !c.includes("hourglass"));
const tests = {
  "every card is in exactly one group, and has words"() {
    const g = Object.values(D.GROUPS).flat(); assert.deepStrictEqual([...g].sort(), [...ALL].sort());
    for (const c of ALL) { const w = D.words(c); assert(w.short && w.text && CARD[c].name, c); assert(w.short.length <= 52, `${c}: ${w.short.length}`); }
  },
  "each press gives another deck that holds together"() {
    const keep = [], seen = {}, names = new Set(), costs = []; let last = null;
    for (let i = 0; i < 1500; i++) {
      const d = D.auto(rnd, { keep, timed: i % 2 === 1 }), j = D.judge(d.cards), key = d.cards.join();
      assert(legal(d.cards, i % 2 === 1), key); assert(D.sound(d.cards), key); assert.strictEqual(j.tone, "good", key);
      assert(j.avg >= 4.3 && j.avg <= 5.7 && j.heavy >= 1 && j.heavy <= 2 && j.cheap >= 1, `${key}: ${j.avg}`);                    // (never only expensive cards)
      assert(d.name && d.line && (!last || (d.name !== last.name && d.cards.filter(c => last.cards.includes(c)).length < 4)), key); names.add(d.name); costs.push(j.avg); d.cards.forEach(c => (seen[c] = (seen[c] || 0) + 1)); last = d;
    }
    assert.strictEqual(names.size, D.PLANS.length); assert(Object.keys(seen).length >= 22, Object.keys(seen).length); const m = costs.reduce((a, b) => a + b) / costs.length; assert(m > 4.7 && m < 5.3, m);
  },
  "no deck comes back soon"() { const keep = [], had = []; for (let i = 0; i < 300; i++) { const k = [...D.auto(rnd, { keep }).cards].sort().join(); assert(!had.slice(-20).includes(k), k); had.push(k); } },
  "the weakest bots get no tricky cards as the heart of a deck"() { for (let i = 0; i < 300; i++) { const d = D.auto(rnd, { level: 1, keep: [] }), p = D.PLANS.find(p => p.name === d.name); assert(!p.core.some(c => ["mirror", "recall", "counter", "timewarp"].includes(c)), d.name); } },
  "a plan has its core in the deck"() { for (let i = 0; i < 400; i++) { const d = D.auto(rnd, { keep: [] }), p = D.PLANS.find(p => p.name === d.name); if (p) assert(p.core.every(c => d.cards.includes(c)), `${d.name}: ${d.cards}`); } },
  "the ready decks are good ones"() { assert(D.READY.length >= 6); for (const d of D.READY) { assert(legal(d.cards, false), d.name); assert.strictEqual(D.judge(d.cards).tone, "good", `${d.name}: ${D.judge(d.cards).words}`); } assert.strictEqual(new Set(D.READY.map(d => d.name)).size, D.READY.length); },
  "what is said about a deck"() {
    const say = (...c) => D.judge(c);
    assert.strictEqual(say().tone, "open"); assert(/^5 more cards/.test(say("haste").words)); assert(/^1 more card\./.test(say("haste", "aegis", "frost", "scry", "swap").words));
    assert.strictEqual(say("haste", "blink", "timewarp", "swap", "mine", "banish").tone, "bad"); assert.strictEqual(say("channel", "recall", "phalanx", "haste", "aegis", "frost").tone, "bad");      // too heavy, too light
    assert(/attacks/.test(say("aegis", "frost", "reinforce", "timewarp", "mine", "scry").words)); assert(/defends/.test(say("haste", "sabotage", "rally", "counter", "scry", "knighting").words));
    for (let i = 0; i < 2000; i++) { const bag = [...ALL], c = []; while (c.length < 6) c.push(bag.splice(rnd() * bag.length | 0, 1)[0]); const j = D.judge(c); assert(["good", "warn", "bad"].includes(j.tone) && j.words.length > 10 && !/undefined|NaN/.test(j.words), c.join()); assert(Math.abs(j.avg - avg(c)) < 1e-9); }
  },
  "six rituals from the button"() {
    const R = Object.keys(globalThis.TabulaCards.GAMES.ritual.turns), keep = [], seen = new Set(); let last = "";
    for (let i = 0; i < 600; i++) { const d = D.auto(rnd, { v: "ritual", keep }), six = d.cards.slice().sort().join(); assert(d.cards.length === 6 && new Set(d.cards).size === 6 && d.cards.every(c => R.includes(c)), six); assert.strictEqual(D.judge(d.cards, "ritual").tone, "good", six); assert(six !== last); last = six; seen.add(six); }
    assert(seen.size > 120, seen.size); for (const d of D.readyOf("ritual")) assert.strictEqual(D.judge(d.cards, "ritual").tone, "good", d.name);
  },
  "a hidden hand has cards to bluff with"() { for (let i = 0; i < 400; i++) { const c = D.auto(rnd, { v: "hidden", keep: [] }).cards; assert(c.length === 6 && !c.includes("bluff") && c.filter(x => D.QUIET.includes(x)).length >= 2, c.join()); } },
  "sixteen open cards, dear and cheap"() {
    const pool = globalThis.TabulaCards.GAMES.draft; for (let i = 0; i < 400; i++) { const t = D.table(rnd, { timed: i % 2 === 0 }); assert(t.length === 16 && new Set(t).size === 16 && t.every(c => ALL.includes(c)), t.join()); assert(i % 2 === 0 || !t.includes("hourglass")); assert(t.filter(c => D.costOf(c) >= 7).length >= 3, t.join()); }
    assert.strictEqual(pool.order.length, 12);
  },
  "a pick has a reason"() {
    for (let i = 0; i < 300; i++) {
      const left = D.table(rnd), H = { w: [], b: [] };
      for (const c of globalThis.TabulaCards.GAMES.draft.order) { const w = D.weigh(left, H[c], H[c === "w" ? "b" : "w"]); assert(w.length === left.length && w.every(x => Number.isFinite(x.v) && left.includes(x.id)), left.join()); assert(w.every((x, k) => !k || w[k - 1].v >= x.v)); assert(!/undefined|NaN/.test(JSON.stringify(w))); const id = D.pick(left, H[c], H[c === "w" ? "b" : "w"], rnd, 1 + (i & 7)); assert(left.includes(id)); left.splice(left.indexOf(id), 1); H[c].push(id); }
      assert(H.w.length === 6 && H.b.length === 6);
    }
  },
  "no line promises what a card doesn't do"() { const t = [...D.PLANS, ...D.READY].map(d => d.line || "").join(" "); assert(!/best piece/i.test(t)); assert(!/[\u200b-\u200f\u202a-\u202e\u2060\ufeff\u00a0]/.test(t)); },
};
let bad = 0; for (const [name, f] of Object.entries(tests)) { try { f(); console.log(`ok    ${name}`); } catch (e) { bad++; console.log(`FAIL  ${name}: ${e.message}`); } } console.log(bad ? `${bad} failed` : "decks: all passed"); process.exit(bad ? 1 : 0);
