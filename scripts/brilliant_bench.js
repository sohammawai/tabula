/* Step 2 of the Brilliant benchmark: Tabula's Brilliant rules against chess.com's own labels.

     node scripts/brilliant_bench.js [data/bench] [--fit] [--cv 5]

   Reads the games and Stockfish's two lines for every position (scripts/brilliant_bench.py), works out what
   every move gives up (static exchange, once), then scores the rules: how many of chess.com's Brilliant moves
   Tabula also calls Brilliant (hits, out of the labelled ones), and how many other moves it calls Brilliant
   (extra calls per 1,000 moves). With --fit it searches the rules' numbers for the best agreement (F1),
   and with --cv k it reports how well that holds on games it was not fitted on. */
"use strict";
const fs = require("fs"), path = require("path");
const B = require("../static/features/brilcore.js");
const { Chess } = require("../static/chess.js");

const dir = process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : path.join(__dirname, "..", "data", "bench");
const FIT = process.argv.includes("--fit");
const cvAt = process.argv.indexOf("--cv"), CV = cvAt > 0 ? +process.argv[cvAt + 1] : 0;
const games = JSON.parse(fs.readFileSync(path.join(dir, "games.json"), "utf8"));
const evals = JSON.parse(fs.readFileSync(path.join(dir, "evals.json"), "utf8"));

// ---------------------------------------------------------------- every move, once
const cacheFile = path.join(dir, "moves.json");
let moves;
if (fs.existsSync(cacheFile) && fs.statSync(cacheFile).mtimeMs > fs.statSync(path.join(dir, "evals.json")).mtimeMs) moves = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
else {
  moves = [];
  for (const g of games) {
    const rows = evals.games[String(g.i)]; if (!rows) continue;
    const c = new Chess(g.fen);
    for (let k = 0; k < g.moves.length; k++) {
      const fen = c.fen(), u = g.moves[k], mover = c.turn(), r0 = rows[k], r1 = rows[k + 1];
      const mv = { from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] };
      const legal = c.moves().length;
      if (!r0 || r0.over || !r0.lines || !r0.lines.length) { c.move(mv); continue; }
      const cp1 = r0.lines[0].cp, best = r0.lines[0].pv[0], cp2 = r0.lines[1] ? r0.lines[1].cp : null;
      const after = r1.over ? (r1.mated ? 100000 : 0) : -r1.lines[0].cp;
      const pvAfter = r1.over ? null : r1.lines[0].pv;
      const f = B.features({ fen, move: mv, played: u, best, legal, book: false, rating: 1500, before: 50, after: 50, alt: null, pvAfter });
      moves.push({ g: g.i, k, R: (mover === "w" ? g.white : g.black) || 1500, cp1, cp2, cpA: after, isBest: u === best,
        kingMove: f.kingMove, inCheck: f.inCheck, promo: f.promotion, endgame: f.endgame, regain: f.regain, legal,
        sa: { net: f.sacAny.net || 0, piece: f.sacAny.piece || null, kind: f.sacAny.kind || null, ign: !!f.sacAny.ignored, sav: f.sacAny.savable !== false },
        sp: { net: f.sacPiece.net || 0, piece: f.sacPiece.piece || null, kind: f.sacPiece.kind || null, ign: !!f.sacPiece.ignored, sav: f.sacPiece.savable !== false } });
      c.move(mv);
    }
  }
  fs.writeFileSync(cacheFile, JSON.stringify(moves));
}
// which ply is labelled: the index of the move in the game (0-based) or its ply number (1-based)?
const label = {};
{
  let s0 = 0, s1 = 0;
  for (const g of games) {
    const m0 = moves.find(m => m.g === g.i && m.k === g.ply), m1 = moves.find(m => m.g === g.i && m.k === g.ply - 1);
    if (m0 && m0.sa.net > 0) s0++; if (m1 && m1.sa.net > 0) s1++;
  }
  const off = s1 > s0 ? 1 : 0;
  for (const g of games) if (g.ply != null) label[g.i + ":" + (g.ply - off)] = true;
  console.log(`labels: ply numbers ${off ? "count from 1" : "count from 0"} (${Math.max(s0, s1)} of ${games.length} labelled moves give something up)`);
}
const labelled = moves.filter(m => label[m.g + ":" + m.k]);
console.log(`${games.length} games, ${moves.length} moves, ${labelled.length} labelled Brilliant moves found in the analysed games`);

// ---------------------------------------------------------------- the rules, fast (numbers only)
function verdict(m, P, M) {
  if (m.kingMove || m.legal <= 1) return false;
  if (P.forced && m.inCheck) return false;
  if (P.promo && m.promo) return false;
  const g = P.generous ? Math.max(0, Math.min(1, (1800 - m.R) / 1000)) : 0;
  const near = P.near + 3 * g, after = P.after - 10 * g, sacMin = Math.max(1, P.sac - (g >= 0.5 ? 1 : 0));
  const s = sacMin >= 2 ? m.sp : m.sa;
  if (s.net < sacMin) return false;
  if (s.ign && (!s.sav || !P.ignored)) return false;
  if (P.illusion && m.regain != null && m.regain <= P.illusion) return false;
  const before = 100 * B.ep(m.cp1, m.R, M), aft = 100 * B.ep(m.cpA, m.R, M);
  if (!m.isBest && before - aft > near) return false;
  if (aft < after) return false;
  const alt = m.isBest ? (m.cp2 != null ? 100 * B.ep(m.cp2, m.R, M) : before) : before;
  if (P.won < 100 && alt >= P.won) return false;
  if (P.endgame && m.endgame) { if (!m.isBest || m.cp2 == null || before - alt < P.onlyGap) return false; }
  return true;
}
function score(P, M, set) {
  let hit = 0, fp = 0, n = 0, lab = 0;
  for (const m of set) {
    n++;
    const L = label[m.g + ":" + m.k];
    if (L) lab++;
    if (verdict(m, P, M)) { if (L) hit++; else fp++; }
  }
  const prec = hit + fp ? hit / (hit + fp) : 0, rec = lab ? hit / lab : 0;
  return { hit, fp, lab, n, prec, rec, f1: prec + rec ? 2 * prec * rec / (prec + rec) : 0, per1000: 1000 * fp / Math.max(1, n) };
}
const show = (name, r) => console.log(`${name.padEnd(26)} found ${r.hit}/${r.lab} (${(100 * r.rec).toFixed(0)}%), extra ${r.fp} (${r.per1000.toFixed(1)} per 1,000 moves), precision ${(100 * r.prec).toFixed(0)}%, F1 ${(100 * r.f1).toFixed(1)}`);

for (const [k, P] of Object.entries(B.PRESETS)) show("preset " + k, score(P, B.MODEL, moves));

// ---------------------------------------------------------------- fitting
const GRID = {
  near: [0, 1, 2, 3, 5], sac: [1, 2, 3], after: [25, 30, 35, 40, 45, 50], won: [85, 90, 93, 95, 97, 98, 99, 100],
  endgame: [false, true], onlyGap: [10], ignored: [false, true], generous: [false, true], forced: [false, true], promo: [false, true], illusion: [0, 2, 4],
};
const MODELS = [];
for (const lo of [0.25, 0.35, 0.5, 0.7, 1.0]) for (const hi of [0.6, 0.8, 1.0, 1.2]) MODELS.push({ lo, hi });
function* combos(keys, i = 0, cur = {}) {
  if (i === keys.length) { yield { ...cur }; return; }
  for (const v of GRID[keys[i]]) { cur[keys[i]] = v; yield* combos(keys, i + 1, cur); }
}
function fit(set) {
  // only moves that give something up can ever be called Brilliant: the rest only count in n
  const cand = set.filter(m => m.sa.net > 0 && !m.kingMove && m.legal > 1);
  const lab = set.filter(m => label[m.g + ":" + m.k]).length;
  const isLab = cand.map(m => !!label[m.g + ":" + m.k]);
  let best = null;
  const keys = Object.keys(GRID);
  for (const M of MODELS) {
    // expected points under this model, once per move
    const bef = cand.map(m => 100 * B.ep(m.cp1, m.R, M)), aft = cand.map(m => 100 * B.ep(m.cpA, m.R, M));
    const alt = cand.map((m, i) => (m.isBest ? (m.cp2 != null ? 100 * B.ep(m.cp2, m.R, M) : bef[i]) : bef[i]));
    const gen = cand.map(m => Math.max(0, Math.min(1, (1800 - m.R) / 1000)));
    for (const P of combos(keys)) {
      let hit = 0, fp = 0;
      for (let i = 0; i < cand.length; i++) {
        const m = cand[i];
        if (P.forced && m.inCheck) continue;
        if (P.promo && m.promo) continue;
        const g = P.generous ? gen[i] : 0;
        const sacMin = Math.max(1, P.sac - (g >= 0.5 ? 1 : 0));
        const s = sacMin >= 2 ? m.sp : m.sa;
        if (s.net < sacMin || (s.ign && (!s.sav || !P.ignored))) continue;
        if (P.illusion && m.regain != null && m.regain <= P.illusion) continue;
        if (!m.isBest && bef[i] - aft[i] > P.near + 3 * g) continue;
        if (aft[i] < P.after - 10 * g) continue;
        if (P.won < 100 && alt[i] >= P.won) continue;
        if (P.endgame && m.endgame && (!m.isBest || m.cp2 == null || bef[i] - alt[i] < P.onlyGap)) continue;
        if (isLab[i]) hit++; else fp++;
      }
      const prec = hit + fp ? hit / (hit + fp) : 0, rec = lab ? hit / lab : 0, f1 = prec + rec ? 2 * prec * rec / (prec + rec) : 0;
      if (!best || f1 > best.f1 + 1e-9 || (Math.abs(f1 - best.f1) < 1e-9 && hit > best.hit)) best = { f1, hit, fp, P: { ...P }, M };
    }
  }
  return best;
}
if (FIT) {
  const t0 = Date.now();
  const b = fit(moves);
  console.log(`\nbest fit (${((Date.now() - t0) / 1000).toFixed(0)} s): model ${JSON.stringify(b.M)} rules ${JSON.stringify(b.P)}`);
  show("fitted, all games", score(b.P, b.M, moves));
  fs.writeFileSync(path.join(dir, "fit.json"), JSON.stringify({ P: b.P, M: b.M }, null, 1));
}
if (CV) {
  const ids = games.map(g => g.i), folds = Array.from({ length: CV }, () => []);
  ids.forEach((id, j) => folds[j % CV].push(id));
  let hit = 0, fp = 0, lab = 0, n = 0;
  for (let f = 0; f < CV; f++) {
    const test = new Set(folds[f]);
    const b = fit(moves.filter(m => !test.has(m.g)));
    const r = score(b.P, b.M, moves.filter(m => test.has(m.g)));
    hit += r.hit; fp += r.fp; lab += r.lab; n += r.n;
    console.log(`fold ${f + 1}: ${JSON.stringify(b.P)} ${JSON.stringify(b.M)} -> found ${r.hit}/${r.lab}, extra ${r.fp}`);
  }
  const prec = hit / Math.max(1, hit + fp), rec = hit / Math.max(1, lab);
  console.log(`cross-validated (${CV} folds, games never seen by the fit): found ${hit}/${lab} (${(100 * rec).toFixed(0)}%), extra ${fp} (${(1000 * fp / n).toFixed(1)} per 1,000 moves), precision ${(100 * prec).toFixed(0)}%`);
}
