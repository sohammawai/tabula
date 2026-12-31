/* Double Agent, bot against bot: the referee's position knows both spies, each player only what a player may know.

     node tests/agent.js --games 40 --nodes 5000 --part 0/4                      both think (accuse, beware) as on the page
     node tests/agent.js --a '{"dare":0.42}' --b '{"dare":9}'                    A against B, each has White in half of the games
     settings of a player: dare (how sure it is before it accuses; 9: never), fear (how much a suspect in front counts), pick (its spy: "N", "B" or a square's file), wait (how much a turn of waiting clears a suspect), late (it doesn't turn before this half-move), nodes
   One line of JSON: { games, a (won), drawn, white (won), plies, turns, right, wrong, why }. */
"use strict";
const path = require("path"), E = require(path.join(__dirname, "..", "static", "online", "vengine.js"));
const o = { games: 40, nodes: 5000, part: "0/1", seed: 7, a: "{}", b: "{}" }; for (let i = 2; i < process.argv.length; i += 2) o[process.argv[i].slice(2)] = process.argv[i + 1];
const [part, parts] = o.part.split("/").map(Number); let s = (+o.seed * 7919 + part * 104729) >>> 0 || 1; const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
const BASE = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", FILES = { N: ["b", "g"], B: ["c", "f"] };
const P = [o.a, o.b].map(x => ({ dare: E.DARE, fear: E.FEAR, wait: 0.55, late: 0, nodes: +o.nodes, pick: "", ...JSON.parse(x) }));
const recruit = (p, rank) => { const l = p.pick ? FILES[p.pick] || [p.pick] : ["b", "c", "f", "g"]; return l[rnd() * l.length | 0] + rank; };

function play(w, b, t) {
  const side = [w, b], spies = [recruit(w, 8), recruit(b, 1)], start = [`${BASE} ${spies[0]}:${spies[1]}`, `${BASE} ${spies[0]}:-`, `${BASE} -:${spies[1]}`];
  const real = E.start("agent", start[0]), moves = [], brain = []; let found = null, n = 0;
  for (; n < 260; n++) {
    const e = real.over(); if (e) return { ...e, n };
    const c = real.turn, me = side[c]; let u;
    if (n < 2) { const l = real.legal().filter(m => !/[@]/.test(m)); u = l[rnd() * l.length | 0]; }
    else {
      const { p, w: sus } = E.suspicion(start[1 + c], moves, c, me.wait);
      if (!found) { let best = null, top = me.dare; for (const q of real.accusable()) { const i = p.at.indexOf(E.square(q)); if (i >= 0 && sus[i] >= top) { top = sus[i]; best = q; } }
        if (best) { if (real.at[real.spy[c ^ 1]] === E.square(best)) { t.right++; found = best; } else { t.wrong++; u = `A@${best}`; } } }
      if (!u) {
        if (found) p.blame(found); else for (let i = 0; i < 8; i++) p.wary[i] = Math.round(sus[i] * me.fear);
        const q = brain[c] = brain[c] || new E.Search(p); q.p = p; q.tk.fill(0); const r = q.run({ ms: 1e9, nodes: me.nodes, multipv: n < 14 ? 3 : 1, only: n < me.late ? real.legal().filter(m => m[0] !== "T") : null }), l = r.lines.filter(x => x.score > r.lines[0].score - 25); u = p.uci(l[rnd() * l.length | 0].moves[0]).split(",")[0];
        if (u[0] === "T") { t.turns++; if (!t.first) t.first = c + 1; } if (found) { u += `,${found}`; found = null; }
      }
    }
    real.play(u); moves.push(u);
  }
  return { winner: null, why: "too long", n };
}
const t = { games: 0, a: 0, drawn: 0, white: 0, plies: 0, turns: 0, right: 0, wrong: 0, ahead: 0, turned: 0, why: {} };
for (let g = part; g < +o.games; g += parts) { const white = (g / parts | 0) % 2 === 0; t.first = 0; const r = white ? play(P[0], P[1], t) : play(P[1], P[0], t); t.games++; t.plies += r.n; if (!r.winner) t.drawn++; else { if ((r.winner === "w") === white) t.a++; if (r.winner === "w") t.white++; } if (t.first) { t.turned++; if (r.winner && (r.winner === "w") === (t.first === 1)) t.ahead++; } t.why[r.why] = (t.why[r.why] || 0) + 1; }
delete t.first; console.log(JSON.stringify(t));
