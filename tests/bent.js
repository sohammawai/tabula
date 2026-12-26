/* How heavy is each drawback? The page's own bot plays both sides; one has the drawback, the other has none and doesn't know it.
   A drawback that costs little scores near 50%, a heavy one far less. The weights in engine/drawbacks.py come from this.

     node tests/bent.js --games 40 --nodes 6000 --part 0/4          every drawback, a quarter of the games (run the parts side by side)
     node tests/bent.js --only evens,restless --games 100
     node tests/bent.js --order gentle,evens,... --near 7 --games 300              each game between two that stand near each other in this order
     node tests/bent.js --pair heavy:heavy --games 200 --weights '{"heavy":["evens",...]}'     two sides with drawbacks of these weights
   One line of JSON for each drawback (or pair): { id, games, won, drawn, plies, why }. */
"use strict";
const path = require("path"), E = require(path.join(__dirname, "..", "static", "online", "vengine.js"));
const o = { games: 40, nodes: 6000, part: "0/1", seed: 7 }; for (let i = 2; i < process.argv.length; i += 2) o[process.argv[i].slice(2)] = process.argv[i + 1];
const [part, parts] = o.part.split("/").map(Number); let s = (+o.seed * 7919 + part * 104729) >>> 0 || 1; const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
const BASE = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

/** One game between two drawbacks ("-": none). Each side searches with its own and knows nothing of the other's. */
function play(w, b) {
  const real = E.start("drawback", `${BASE} ${w}:${b}`), eyes = [E.start("drawback", `${BASE} ${w}:-`), E.start("drawback", `${BASE} -:${b}`)], brain = eyes.map(() => null); let n = 0;
  for (; n < 240; n++) {
    const e = real.over(); if (e) return { ...e, n };
    const c = real.turn, eye = eyes[c]; let u;
    if (n < 2) { const l = real.legal(); u = l[rnd() * l.length | 0]; }                  // (another opening every time)
    else {
      const q = brain[c] = brain[c] || new E.Search(eye); q.p = eye; const r = q.run({ ms: 1e9, nodes: +o.nodes, multipv: n < 14 ? 3 : 1 }), top = r.lines.filter(l => l.score > r.lines[0].score - 25); u = eye.uci(top[rnd() * top.length | 0].moves[0]);
    }
    real.play(u); for (const x of eyes) x.play(u);
  }
  return { winner: null, why: "too long", n };
}
function series(id, pick) {
  const t = { id, games: 0, won: 0, drawn: 0, plies: 0, why: {} };
  for (let g = part; g < +o.games; g += parts) { const white = (g / parts | 0) % 2 === 0, [mine, theirs] = pick(), r = white ? play(mine, theirs) : play(theirs, mine); t.games++; t.plies += r.n; if (!r.winner) t.drawn++; else if ((r.winner === "w") === white) t.won++; const k = (r.winner ? ((r.winner === "w") === white ? "+" : "-") : "=") + r.why; t.why[k] = (t.why[k] || 0) + 1; }
  console.log(JSON.stringify(t));
}
if (o.order) {                                             // one line for each game: [White's, Black's, winner, why, moves]
  const l = o.order.split(","), near = +o.near || 7;
  for (let g = part; g < +o.games; g += parts) { const i = Math.floor(rnd() * l.length); let j = i; while (j === i || j < 0 || j >= l.length) j = i + Math.round((rnd() * 2 - 1) * near); const r = play(l[i], l[j]); console.log(JSON.stringify([l[i], l[j], r.winner, r.why, r.n])); }
} else if (o.pair) { const W = JSON.parse(o.weights), [a, b] = o.pair.split(":"), any = k => (k === "none" ? "-" : W[k][rnd() * W[k].length | 0]); series(o.pair, () => [any(a), any(b)]); }
else for (const id of o.only ? o.only.split(",") : E.BENTS) series(id, () => [id, "-"]);
