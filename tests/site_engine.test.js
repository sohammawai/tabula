/* node tests/site_engine.test.js : the web site's engine side (static/site/engine.js, sacrifice.js) with the real Stockfish for browsers,
   run by Node. About half a minute. Without the engine's files (python -m engine.site fetches them) only the part that needs none is tried. */
"use strict";
const assert = require("assert"), fs = require("fs"), path = require("path");
const E = require("../static/site/engine.js"), S = require("../static/site/sacrifice.js"), { Chess } = require("../static/chess.js"), { spawner, LITE } = require("../scripts/site_bots.js");
const engine = () => new E.Uci(spawner(process.execPath, [LITE]), { hash: 16 }), sleep = ms => new Promise(r => setTimeout(r, ms)), ms = () => performance.now();
const words = s => s.split(" "), legal = (moves, u, fen = E.START) => { const g = new Chess(fen); for (const m of moves) g.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] }); return !!g.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); };
const made = [];
/** A page of its own: ask() sends a request the way app.js does and waits for its answer; log keeps everything that was said. */
function page(main = engine(), o = {}) {
  let n = 0, waits = []; const log = [], P = { log, main };
  P.brain = new E.Brain(main, m => { log.push(m); waits = waits.filter(w => !w(m)); }, { style: S, ...o });
  P.ask = (m, most = 20000) => new Promise((ok, bad) => { const id = ++n, t = ms(), late = setTimeout(() => bad(new Error("no answer to " + JSON.stringify(m))), most);
    waits.push(x => x.id === id && (x.type === "bestmove" || x.type === "error") && (clearTimeout(late), ok({ ...x, ms: ms() - t, infos: log.filter(l => l.id === id && l.type === "info").length }), true));
    P.brain.handle({ cmd: "go", id, engine: "stockfish", fen: E.START, moves: [], ...m }); });
  P.send = m => P.brain.handle(m); made.push(main); return P;
}
const LEGAL = words("e2e4 e7e5 g1f3 d7d6 f1c4 c8g4 b1c3 g7g6"), RUY = words("e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7 f1e1 b7b5 a4b3 d7d6 c2c3 e8g8 h2h3 c6a5 b3c2 c7c5 d2d4 d8c7 b1d2 c5d4");

const parts = {
  async "searching by time, by positions and by the clock"() {
    const P = page(); await P.main.start();
    let r = await P.ask({ mode: "time", movetime: 0.5, multipv: 3 });
    assert(legal([], r.uci) && r.lines.length === 3 && r.depth > 8 && r.infos >= 1 && r.final && r.engine === "stockfish", JSON.stringify(r)); assert(r.ms > 350 && r.ms < 2500, "0.5 s took " + r.ms); assert.strictEqual(r.wdl.reduce((a, b) => a + b, 0), 1000);
    r = await P.ask({ mode: "nodes", nodes: 100, moves: words("e2e4 e7e5") }); assert(r.nodes > 15000 && r.nodes < 130000 && r.ms < 4000, "100 units of 1000 positions: " + r.nodes);      // (its last line may be from some time before the end)
    r = await P.ask({ mode: "clock", time: 60, inc: 0, opp: 60, moves: RUY }); assert(legal(RUY, r.uci) && r.ms < 6000, "a move with a minute left took " + r.ms);
    r = await P.ask({ mode: "clock", time: 0.5, inc: 0, opp: 60, moves: RUY }); assert(legal(RUY, r.uci) && r.ms < 450, "a move with half a second left took " + r.ms);
    r = await P.ask({ fen: "k7/8/8/8/8/8/5q2/7K b - - 0 1", mode: "time", movetime: 0.4 }); assert(r.mate > 0 && r.value === 1, "a won ending: " + JSON.stringify([r.mate, r.value]));
    r = await P.ask({ fen: "8/8/8/8/8/1k6/8/K2q4 w - - 0 1", mode: "time", movetime: 0.2 }); assert.strictEqual(r.uci, null);       // checkmate: no move
    r = await P.ask({ mode: "time", movetime: 0.2, only: ["a2a3", "h2h3"] }); assert(["a2a3", "h2h3"].includes(r.uci), "only these moves: " + r.uci);
  },
  async "stopping, and only the last request counts"() {
    const P = page(); await P.main.start();
    let t = ms(), p = P.ask({ mode: "time", movetime: 10 }); setTimeout(() => P.send({ cmd: "stop", now: true }), 300); let r = await p; assert(legal([], r.uci) && r.ms < 1500, "move now: " + r.ms);
    for (let i = 0; i < 30; i++) P.send({ cmd: "go", id: 1000 + i, engine: "stockfish", fen: E.START, moves: words("e2e4 e7e5 g1f3").slice(0, i % 4), mode: "infinite", multipv: 3 });
    r = await P.ask({ mode: "time", movetime: 0.2 }); assert(legal([], r.uci) && r.ms < 2500, "after a flood of requests: " + r.ms); assert.strictEqual(P.log.filter(l => l.id >= 1000 && l.id < 2000 && l.type === "bestmove").length, 0);
    P.send({ cmd: "go", id: 2000, engine: "stockfish", fen: E.START, moves: [], mode: "infinite", multipv: 3 }); await sleep(1300); P.send({ cmd: "stop" }); await sleep(200);
    const mine = P.log.filter(l => l.id === 2000), n = mine.length; assert(n >= 3 && mine[n - 1].depth > mine[0].depth && mine[n - 1].lines.length === 3 && mine.every(l => l.type === "info"), "endless analysis: " + n); await sleep(400); assert.strictEqual(P.log.filter(l => l.id === 2000).length, n, "it went on after the stop");
    P.send({ cmd: "ping", t: 7 }); assert(P.log.some(l => l.type === "pong" && l.t === 7));
  },
  async "bots: every strength plays legal moves, and none walks into a repetition"() {
    const P = page(); await P.main.start();
    for (const [name, m] of [["Pip", { nodes: 1, temp: 1.6 }], ["Nova", { nodes: 1, temp: 0.8 }], ["Casey", { nodes: 1, temp: 0.45 }], ["Kit", { nodes: 120, temp: 0.15 }]]) for (const moves of [["e2e4"], RUY]) { const r = await P.ask({ engine: "tabula", mode: "nodes", norepeat: true, moves, ...m }); assert(legal(moves, r.uci), name + " played " + r.uci); assert(r.ms < 2500, `${name} took ${r.ms}`); if (r.uci !== r.engine_best && r.played) assert(typeof r.played.value === "number"); }
    for (const elo of [1400, 2200, 3000]) { const r = await P.ask({ mode: "time", movetime: 0.3, elo, norepeat: true, moves: RUY }); assert(legal(RUY, r.uci) && r.lines.length === 1, elo + " played " + r.uci); }
    const back = words("g1f3 g8f6 f3g1 f6g8"); for (let i = 0; i < 6; i++) { const r = await P.ask({ mode: "time", movetime: 0.05, norepeat: true, moves: back }); assert(legal(back, r.uci) && r.uci !== "g1f3", "it repeats: " + r.uci); }
  },
  async "Mr. Brilliant and the Spotter find a sacrifice, and only where it is one"() {
    const P = page(), fen = "5rk1/1Q3r2/p4q2/5b2/P7/1B6/1P4PP/5R1K b - - 2 30"; await P.main.start();          // (the first of static/brilliants.json)
    let r = await P.ask({ fen, mode: "time", movetime: 2.5, style: "brilliant", spot: true }); assert(r.brilliant && ["f5e6", "f6d6"].includes(r.brilliant.uci) && r.brilliant.sacrifice >= 3, "the Spotter: " + JSON.stringify(r.brilliant));      // (it has two)
    r = await P.ask({ fen, mode: "time", movetime: 1.5, think: 1.5, style: "brilliant" }); assert(legal([], r.uci, fen) && (!r.brilliant || r.brilliant.uci === r.uci), "Mr. Brilliant: " + JSON.stringify([r.uci, r.brilliant]));
    r = await P.ask({ mode: "time", movetime: 1, style: "brilliant", spot: true, moves: LEGAL }); assert(r.uci === "f3e5" && r.brilliant === null, "a move that is winning anyway isn't brilliant: " + JSON.stringify([r.uci, r.brilliant]));
  },
  async "a review: the same answers, and sooner with help"() {
    const run = async (P, ahead) => { const t = ms(), out = []; for (let k = 0; k <= RUY.length; k++) { const r = await P.ask({ mode: "nodes", nodes: 60, multipv: 2, moves: RUY.slice(0, k), ahead: RUY.slice(k, k + ahead) }); assert(legal(RUY.slice(0, k), r.best) && r.lines.length === 2, `${k}: ${r.best}, ${r.lines.length} lines`); out.push(r.cp); } return [ms() - t, out]; };
    const help = [engine(), engine()]; made.push(...help); const A = page(engine(), { more: () => help }), B = page(); await Promise.all([A.main, B.main, ...help].map(u => u.start()));
    const [[a, x], [b, y]] = await Promise.all([run(A, 6), run(B, 0)]); assert(x.every((v, i) => Math.abs(v - y[i]) < 90), "the two reviews differ: " + x + " / " + y); assert(a < b, `with help ${a | 0} ms, alone ${b | 0} ms`);
  },
};
const without = {
  async "every place holds its own move, also when Stockfish changes its mind at the last moment"() {
    const tell = async (n, said) => {
      const u = new E.Uci(() => ({ post() {}, kill() {} })), seen = [];
      u.start(); u.hear("uciok"); u.hear("readyok"); const p = u.search({ fen: E.START, moves: ["e2e4", "e7e5"], multipv: n, nodes: 1000 }); await sleep(5);
      for (const l of said) { u.hear(/^best/.test(l) ? l : l.replace(/^(\d+) (\d+) (\S+)( up| low)? /, (_, d, k, s, b) => `info depth ${d} multipv ${k} score ${s[0] === "#" ? "mate " + s.slice(1) : "cp " + s}${b === " up" ? " upperbound" : b ? " lowerbound" : ""} nodes 900 pv `)); if (u.job) seen.push(u.job.lines().map(l => l.pv[0] + (l.mate != null ? "#" + l.mate : l.cp)).join(" ")); }
      const r = await p; return [r.best, r.lines.map(l => l.pv[0] + (l.mate != null ? "#" + l.mate : l.cp)).join(" "), seen, r.lines];
    };
    // the new best move comes only with "at least 41", and nothing more is said about the other one
    let r = await tell(2, ["11 1 32 g1f3 b8c6", "11 2 25 d2d4 e5d4 f3d4", "12 1 41 low d2d4", "bestmove d2d4"]);
    assert.deepStrictEqual(r.slice(0, 2), ["d2d4", "d2d441 g1f332"]); assert.deepStrictEqual(r[3][0].pv, words("d2d4 e5d4 f3d4")); assert.strictEqual(r[2][2], "g1f332 d2d425", "while it searches, a bound is no place");
    // the former best move is only "at least 29" in the last words
    r = await tell(2, ["12 1 33 f1b5 g8f6", "12 2 25 d2d4 e5d4", "13 1 33 d2d4 e5d4 f3d4", "13 2 29 low f1b5", "bestmove d2d4"]); assert.deepStrictEqual(r.slice(0, 2), ["d2d4", "d2d433 f1b529"]); assert.deepStrictEqual(r[3][1].pv, words("f1b5 g8f6"));
    // three lines, and the third one takes the lead: the other two keep their order meanwhile
    r = await tell(3, ["9 1 30 g1f3 b8c6", "9 2 20 d2d4 e5d4", "9 3 10 f1c4 g8f6", "10 1 35 f1c4 b8c6", "10 2 31 g1f3 b8c6", "10 3 12 d2d4 e5d4", "bestmove f1c4"]);
    assert.deepStrictEqual(r[2].slice(2, 6), ["g1f330 d2d420 f1c410", "f1c435 g1f330 d2d420", "f1c435 g1f331 d2d420", "f1c435 g1f331 d2d412"]);
    // mates: the quicker one first, being mated later before being mated sooner
    r = await tell(3, ["5 1 #3 a2a3", "5 2 #-2 b2b3", "5 3 #-6 c2c3", "6 1 #2 d2d3", "bestmove d2d3"]); assert.strictEqual(r[2][3], "d2d3#2 a2a3#3 c2c3#-6");
  },
  async "positions Stockfish can't take"() {
    const never = new E.Uci(() => { throw new Error("must not be started"); }), P = page(never);
    let r = await P.ask({ fen: "8/8/8/8/8/8/8/8 w - - 0 1", mode: "time", movetime: 0.1 }); assert(r.type === "error" || r.uci == null, JSON.stringify(r));
    r = await P.ask({ fen: "8/8/8/8/3q4/8/3Q4/3K4 w - - 0 1", mode: "time", movetime: 0.1 }); assert(r.plain && r.uci, "a bot still moves: " + JSON.stringify(r));
    r = await P.ask({ fen: "8/8/8/8/3q4/8/3Q4/3K4 w - - 0 1", mode: "infinite" }); assert(r.type === "error" && /can't play this board/.test(r.text), JSON.stringify(r));
  },
  async "an engine that can't be had: the bots move at once, analysis says so"() {
    let tries = 0; const P = page(new E.Uci(o => { tries++; setTimeout(() => o.fail(new Error("no connection")), 20); return { post() {}, kill() {} }; }));
    const quiet = console.warn; console.warn = () => {};
    try {
      let r = await P.ask({ mode: "time", movetime: 5, moves: ["e2e4"] }); assert(r.plain && legal(["e2e4"], r.uci) && r.ms < 1500, JSON.stringify(r)); const n = tries;
      r = await P.ask({ engine: "tabula", mode: "nodes", nodes: 1, temp: 0.45, moves: RUY }); assert(r.plain && legal(RUY, r.uci) && r.ms < 200, "the next one: " + JSON.stringify(r)); assert.strictEqual(tries, n, "it waited for the engine again");
      r = await P.ask({ mode: "infinite" }); assert(r.type === "error" && /isn't running/.test(r.text), JSON.stringify(r));
    } finally { console.warn = quiet; }
  },
};
if (fs.existsSync(LITE)) parts["an engine that dies in the middle of a search"] = async () => {
  const P = page(); await P.main.start(); const quiet = console.warn; console.warn = () => {};
  try { const p = P.ask({ mode: "time", movetime: 1.2 }); await sleep(400); P.main.fail(P.main.gen, new Error("crashed")); const r = await p; assert(!r.plain && legal([], r.uci) && r.depth > 5, "a fresh engine answers: " + JSON.stringify(r).slice(0, 160)); } finally { console.warn = quiet; }
};

(async () => {
  let bad = 0; const t0 = ms(), one = async ([name, fn]) => { try { await fn(); console.log("ok    " + name); } catch (e) { bad++; console.log("WRONG " + name + "\n      " + (e.message || e)); } };
  for (const x of Object.entries(without)) await one(x);
  if (!fs.existsSync(LITE)) console.log("(Stockfish for browsers isn't here: python -m engine.site fetches it; the other parts were left out)");
  else { const all = Object.entries(parts); for (const two of [all.slice(0, 3), all.slice(3, 5), all.slice(5)]) await Promise.all(two.map(one)); }
  for (const u of made) u.close();
  console.log(bad ? `${bad} wrong` : `all right (${((ms() - t0) / 1000).toFixed(0)} s)`); process.exit(bad ? 1 : 0);
})();
