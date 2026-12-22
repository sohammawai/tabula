// node tests/tourcore.test.js : the tournament rules (static/features/tourcore.js)
"use strict";
const assert = require("assert");
const TC = require("../static/features/tourcore.js");

function field(n, seed) {
  const pool = TC.makePool(seed, 180).sort((a, b) => b.rating - a.rating);
  const ps = pool.slice(20, 20 + n).map(p => ({ ...p, start: p.rating }));
  return ps;
}
function play(ev, r) {
  ev.rounds[ev.rounds.length - 1].forEach(g => {
    if (g.bye || g.result) return;
    const w = ev.players.find(p => p.id === g.w), b = ev.players.find(p => p.id === g.b);
    Object.assign(g, TC.simulate(w, b, ev.tc, r));
  });
}

// Swiss: no rematches, colours balanced, one bye each at most, everyone plays every round
for (const [n, rounds] of [[24, 7], [17, 6], [9, 5], [32, 9], [8, 5]]) {
  for (let seed = 1; seed <= 12; seed++) {
    const r = TC.rng(seed * 7 + n);
    const ev = { format: "swiss", tc: "5+3", players: field(n, seed), rounds: [] };
    for (let k = 0; k < rounds; k++) { ev.rounds.push(TC.swissRound(ev, k)); play(ev, r); }
    const by = TC.games(ev);
    for (const p of ev.players) {
      const gs = by[p.id];
      assert.strictEqual(gs.length, rounds, `${n}/${seed}: ${p.id} played ${gs.length} rounds`);
      const opps = gs.filter(g => g.opp).map(g => g.opp);
      const rematch = opps.length !== new Set(opps).size;
      if (n >= 2 * rounds) assert.ok(!rematch, `${n}/${seed}: rematch for ${p.id}`);
      assert.ok(gs.filter(g => !g.opp).length <= 1, `${n}/${seed}: two byes for ${p.id}`);
      const st = TC.colourState(by, p.id);
      assert.ok(Math.abs(st.diff) <= 2, `${n}/${seed}: colour difference ${st.diff} for ${p.id}`);
    }
    // standings are sorted by points and ranks are consistent
    const s = TC.standings(ev);
    for (let i = 1; i < s.length; i++) assert.ok(s[i - 1].pts >= s[i].pts);
    const total = s.reduce((a, x) => a + x.pts, 0), byes = ev.rounds.flat().filter(g => g.bye).length;
    assert.strictEqual(total, ev.rounds.flat().filter(g => !g.bye).length + byes);
  }
}

// Swiss round 1: top half meets bottom half (1 v n/2+1), colours alternate down the boards
{
  const ev = { format: "swiss", tc: "5+3", players: field(16, 3), rounds: [] };
  const r1 = TC.swissRound(ev, 0);
  const ids = ev.players.map(p => p.id);
  assert.deepStrictEqual([r1[0].w, r1[0].b].sort(), [ids[0], ids[8]].sort());
  assert.strictEqual(r1[0].w, ids[0]); assert.strictEqual(r1[1].b, ids[1]);
}

// Round robin: everyone meets everyone once (twice when double), colours alternate within two
for (const n of [4, 5, 6, 8, 10, 12]) {
  const ids = Array.from({ length: n }, (_, i) => "p" + i);
  for (const double of [false, true]) {
    const sched = TC.roundRobin(ids, double);
    assert.strictEqual(sched.length, (n % 2 ? n : n - 1) * (double ? 2 : 1));
    const meet = {};
    const cw = Object.fromEntries(ids.map(i => [i, 0]));
    sched.flat().forEach(g => { if (g.bye) return; const k = [g.w, g.b].sort().join(); meet[k] = (meet[k] || 0) + 1; cw[g.w]++; cw[g.b]--; });
    assert.strictEqual(Object.keys(meet).length, n * (n - 1) / 2);
    Object.values(meet).forEach(v => assert.strictEqual(v, double ? 2 : 1));
    if (double) Object.values(cw).forEach(v => assert.strictEqual(v, 0));
    else Object.values(cw).forEach(v => assert.ok(Math.abs(v) <= 2, `rr ${n} colour ${v}`));
  }
}

// Knockout: seeds 1 and 2 can only meet in the final; a tied match needs Armageddon, and a draw there goes to Black
assert.deepStrictEqual(TC.bracketOrder(8), [1, 8, 4, 5, 2, 7, 3, 6]);
assert.ok(TC.bracketOrder(16).indexOf(2) >= 8 && TC.bracketOrder(16).indexOf(1) < 8);
{
  const m = { a: "x", b: "y", games: [{ w: "x", b: "y", result: "1-0" }, { w: "y", b: "x", result: "1-0" }] };
  assert.ok(TC.matchState(m, 2).needArmageddon);
  m.games.push({ w: "x", b: "y", result: "1/2-1/2", armageddon: true });
  const s = TC.matchState(m, 2);
  assert.ok(s.done && s.winner === "y" && s.armageddon);
  const m2 = { a: "x", b: "y", games: [{ w: "x", b: "y", result: "1/2-1/2" }, { w: "y", b: "x", result: "0-1" }] };
  assert.strictEqual(TC.matchState(m2, 2).winner, "x");
}

// Arena: win 2, draw 1, double on a streak of two wins, berserk +1 on a win of 7 moves or more
assert.strictEqual(TC.arenaPoints([], 1, false, 40).pts, 2);
assert.strictEqual(TC.arenaPoints([1, 1], 1, false, 40).pts, 4);
assert.strictEqual(TC.arenaPoints([1, 1], 0.5, false, 40).pts, 2);
assert.strictEqual(TC.arenaPoints([0, 1], 1, true, 40).pts, 3);
assert.strictEqual(TC.arenaPoints([], 1, true, 10).pts, 2);

// Ratings: Elo moves the right way; a 50% score against 1800s performs at 1800
assert.ok(TC.eloDelta(1500, 50, 1700, 1) > 14 && TC.eloDelta(1500, 50, 1300, 0) < -14);
assert.strictEqual(TC.kFactor(1500, 10), 40);
assert.strictEqual(TC.performance([1800, 1800, 1800, 1800], 2), 1800);
assert.ok(TC.performance([1800, 1800], 2) > 2400);

// Simulated games: stronger players score more, strong fields draw more
{
  const r = TC.rng(9);
  let s = 0, dHi = 0, dLo = 0;
  for (let i = 0; i < 4000; i++) {
    const g = TC.simulate({ rating: 1900 }, { rating: 1600 }, "5+3", r);
    s += TC.PTS[g.result][0];
    if (TC.simulate({ rating: 2600 }, { rating: 2600 }, "90+30", r).result === "1/2-1/2") dHi++;
    if (TC.simulate({ rating: 1100 }, { rating: 1100 }, "5+3", r).result === "1/2-1/2") dLo++;
  }
  const exp = TC.expected(1935, 1600);
  assert.ok(Math.abs(s / 4000 - exp) < 0.03, `score ${s / 4000} vs ${exp}`);
  assert.ok(dHi > 2 * dLo);
}

// Tiebreaks: a bye counts as a draw against yourself in Buchholz
{
  const ev = { format: "swiss", players: [{ id: "a", rating: 1500 }, { id: "b", rating: 1500 }, { id: "c", rating: 1500 }], rounds: [[{ w: "a", b: "b", result: "1-0" }, { w: "c", bye: true }]] };
  const s = TC.standings(ev);
  const c = s.find(x => x.id === "c"), a = s.find(x => x.id === "a");
  assert.strictEqual(c.bh, 1); assert.strictEqual(a.bh, 0);
}
console.log("tourcore: all passed");
