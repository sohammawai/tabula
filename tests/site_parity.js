/* Used by tests/test_site.py: reads positions as JSON, answers with what the web site's own code makes of them, so that
   Python (engine/clockman.py, engine/brilliant.py, server.py) and JavaScript (static/site/) can be compared. */
"use strict";
const path = require("path"), E = require(path.join(__dirname, "../static/site/engine.js")), S = require(path.join(__dirname, "../static/site/sacrifice.js"));
const find = (g, u) => g.fast_moves().find(m => E.uciOf(m) === u);
let text = ""; process.stdin.on("data", d => { text += d; }).on("end", () => {
  const out = JSON.parse(text).map(t => {
    const line = new E.Line().at(t.fen, t.moves), g = line.g, fen = g.fen(), r = { legal: g.fast_moves().map(E.uciOf).sort() };
    r.difficulty = E.difficulty(line);
    r.plans = t.clocks.map(c => { const p = E.plan(line, c.time, c.inc, { opp: c.opp, lag: c.lag, boost: c.boost }); return [p.target, p.cap, p.min]; });
    r.repeats = E.repeating(line).sort();
    r.playable = E.playable(g);
    r.amounts = Object.fromEntries(r.legal.map(u => [u, S.sacrificeAmount(g, find(g, u))]));
    r.sacrifices = S.sacrifices(g, new Set());
    r.upcoming = t.pvs.map(pv => S.upcoming(g, pv));
    r.left = t.pvs.map(pv => S.materialLeft(g, pv, 4));
    r.pressure = t.pvs.filter(pv => pv.length).map(pv => S.pressure(g, find(g, pv[0]), pv));
    r.same = g.fen() === fen;                     // (looking must leave the board as it was)
    return r;
  });
  process.stdout.write(JSON.stringify(out));
});
