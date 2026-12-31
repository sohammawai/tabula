/* How strong are the page's bots? Level L plays standard chess against Stockfish held to a known rating (UCI_Elo, 1320 and up), which moves
   up after a win and down after a loss; the weakest levels play the levels above them. The ratings in engine/ratings.py come from this.

     node tests/botelo.js --sf tools/stockfish19/stockfish.exe --level 5 --games 6 --from 1700 --seed 1
     node tests/botelo.js --level 1 --against 2 --games 20
     node tests/botelo.js --engine 1 --level 3 --games 10 --from 1500       the levels where Stockfish is installed
   One line of JSON for each game: [level, opponent (rating, or "L2"), score]. */
"use strict";
const path = require("path"), { spawn } = require("child_process"), E = require(path.join(__dirname, "..", "static", "online", "vengine.js"));
const o = { sf: "tools/stockfish19/stockfish.exe", level: 5, games: 6, from: 1700, step: 100, seed: 1 }; for (let i = 2; i < process.argv.length; i += 2) o[process.argv[i].slice(2)] = process.argv[i + 1];
let s = (+o.seed * 7919 + +o.level * 131) >>> 0 || 1; const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
class Fish {
  constructor() { this.p = spawn(o.sf); this.b = ""; this.w = null; this.p.stdout.on("data", d => { this.b += d; let i; while ((i = this.b.indexOf("\n")) >= 0) { const l = this.b.slice(0, i).trim(); this.b = this.b.slice(i + 1); if (this.w && l.startsWith(this.w[0])) { const f = this.w[1]; this.w = null; f(l); } } }); this.say("uci"); }
  say(t) { this.p.stdin.write(t + "\n"); }
  wait(k, t) { return new Promise(r => { this.w = [k, r]; this.say(t); }); }
  async set(elo) { this.say("setoption name Threads value 1"); this.say("setoption name UCI_LimitStrength value true"); this.say(`setoption name UCI_Elo value ${elo}`); this.say("ucinewgame"); await this.wait("readyok", "isready"); }
  /** As engine/play_server.py plays the levels where Stockfish is installed. */
  async level(n) { const [k, secs, depth] = [0, [-9, .05, 4], [-5, .08, 5], [-1, .12, 6], [3, .2, 8], [7, .3, 10], [11, .5, 14], [16, .9, 20], [20, 2.2, 0]][n]; this.go = `go movetime ${secs * 1000}${depth ? ` depth ${depth}` : ""}`; this.say("setoption name Threads value 1"); this.say(`setoption name Skill Level value ${Math.max(0, k)}`); this.say("ucinewgame"); await this.wait("readyok", "isready"); }
  async move(m) { return (await this.wait("bestmove", `position startpos${m.length ? " moves " + m.join(" ") : ""}\n${this.go || "go movetime 250"}`)).split(" ")[1]; }
}
(async () => {
  const f = o.against ? null : new Fish(), me = o.engine ? new Fish() : null; let elo = +o.from;
  for (let g = 0; g < +o.games; g++) {
    if (f) await f.set(elo); if (me) await me.level(+o.level); const p = E.start("standard"), white = g % 2 === 0, moves = []; let e = null, n = 0;
    for (; !(e = p.over()) && n < 240; n++) { let u; if (n < 2) { const l = p.legal(); u = l[rnd() * l.length | 0]; } else if ((p.turn === 0) === white) u = me ? await me.move(moves) : E.botMove(p, +o.level); else u = f ? await f.move(moves) : E.botMove(p, +o.against); p.play(u); moves.push(u); }
    const v = !e || !e.winner ? 0.5 : (e.winner === "w") === white ? 1 : 0; console.log(JSON.stringify([+o.level, f ? elo : "L" + o.against, v])); if (f) elo = Math.max(1320, Math.min(3000, elo + (v === 1 ? 1 : v === 0 ? -1 : 0) * +o.step));
  }
  for (const x of [f, me]) if (x) x.say("quit");
})();
