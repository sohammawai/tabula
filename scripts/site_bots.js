/* How strong are the bots of the web site? Matches between them, in node, with the engine the site uses.

     node scripts/site_bots.js games=60 easy:0 easy:1            Pip against Nova
     node scripts/site_bots.js games=60 easy:2 lite:1320         Casey against Stockfish held to 1320
     node scripts/site_bots.js games=60 lite:1800 full:1800      the browser's Stockfish against the PC's, both held to 1800

   secs=40 ends a match after that time, with the games played so far. set=easy:0/loose=20,depth=2 tries other numbers;
   from=10 begins with another opening, so that several matches can run beside each other.

   Every opening (engine/openings.py, by way of python) is played twice with the colours swapped. */
"use strict";
const { spawn, spawnSync } = require("child_process"), path = require("path"), fs = require("fs");
const ROOT = path.join(__dirname, ".."), E = require(path.join(ROOT, "static/site/engine.js"));
const LITE = path.join(ROOT, "tools/stockfish-web/stockfish-19-lite-single.js");
const spawner = (cmd, args) => ({ line, fail }) => {
  const p = spawn(cmd, args, { stdio: ["pipe", "pipe", "ignore"] }); let buf = "";
  p.stdout.on("data", d => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l) line(l); } });
  p.on("exit", c => fail(new Error("exit " + c))); p.stdin.on("error", () => {});
  return { post: s => p.stdin.write(s + "\n"), kill: () => p.kill() };
};
function fullPath() {
  const dir = path.join(ROOT, "tools/stockfish19"), found = [];
  (function walk(d) { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const q = path.join(d, f.name); if (f.isDirectory()) walk(q); else if (/^stockfish.*\.exe$/i.test(f.name)) found.push(q); } })(dir);
  return found[0];
}
// A held-back Stockfish has made up its mind one ply after its level, so the search may end there. This is its own rule from Elo to level.
const level = elo => { const e = (elo - 1320) / (3190 - 1320); return Math.max(0, Math.min(19, (((37.2473 * e - 40.8525) * e + 22.2943) * e - 0.311438))); };
function player(spec, engines, over) {
  const [kind, v] = spec.split(":");
  const uci = kind === "full" ? (engines.full ||= new E.Uci(spawner(fullPath(), []), { hash: 16 })) : (engines.lite ||= new E.Uci(spawner(process.execPath, [LITE]), { hash: 16 }));
  if (kind === "easy") { const e = { ...E.EASY[+v], ...(over[spec] || {}) }; if (!e.elo) return { name: spec, move: (q, n) => E.easyMove(uci, q, e, n) }; return player("lite:" + e.elo, engines, over); }
  if (kind === "full") return { name: spec, move: async q => { const lv = level(+v); return (await uci.search({ ...q, skill: Math.floor(lv), multipv: 4, depth: Math.floor(lv) + 2 })).best; } };
  return { name: spec, move: async q => { const skill = E.skillFor(+v); return (await uci.search({ ...q, skill, multipv: 4, depth: skill + 2 })).best; } };
}
async function game(white, black, opening, most = 240) {
  const line = new E.Line(), moves = opening.slice(), START = E.START;
  for (;;) {
    const g = line.at(START, moves).g, legal = g.fast_moves();
    if (!legal.length) return g.fast_in_check() ? (g.fast_turn() === "w" ? 0 : 1) : 0.5;
    const st = g.fast_state(), key = line.keys[line.keys.length - 1];
    if (st.half >= 100 || g.fast_insufficient() || line.keys.filter(k => k === key).length >= 3 || moves.length >= most) return 0.5;
    const me = g.fast_turn() === "w" ? white : black, u = await me.move({ fen: START, moves: moves.slice() }, legal.length);
    if (!u || !legal.some(m => E.uciOf(m) === u)) throw new Error(`${me.name} played ${u} in ${g.fen()}`);
    moves.push(u);
  }
}
const elo = s => (s <= 0 || s >= 1 ? (s <= 0 ? -999 : 999) : -400 * Math.log10(1 / s - 1));
module.exports = { spawner, LITE, player, game, elo, level, fullPath };
if (require.main === module) (async () => {
  const args = process.argv.slice(2), secs = +(args.find(a => a.startsWith("secs=")) || "secs=3600").slice(5), most = +(args.find(a => a.startsWith("games=")) || "games=40").slice(6), specs = args.filter(a => /^(easy|lite|full):/.test(a)), over = {}, from = +(args.find(a => a.startsWith("from=")) || "from=0").slice(5);
  for (const a of args.filter(x => x.startsWith("set="))) { const [spec, kv] = a.slice(4).split("/"); over[spec] = Object.fromEntries(kv.split(",").map(x => { const [k, v] = x.split("="); return [k, +v]; })); }
  const py = process.env.PYTHON || path.join(ROOT, ".venv/Scripts/python");
  const books = JSON.parse(spawnSync(py, ["-c", "import json\nfrom engine.openings import all_openings\nprint(json.dumps([[m.uci() for m in mv] for _,mv in all_openings()]))"], { cwd: ROOT, encoding: "utf8" }).stdout);
  const eng = {}, [a, b] = [player(specs[0], eng, over), player(specs[1], eng, over)], t0 = Date.now(); let pts = 0, w = 0, d = 0, l = 0, n = 0;
  for (let i = 0; i < most && (i & 1 || Date.now() - t0 < secs * 1000); i++, n++) {
    const op = books[((i >> 1) + from) * 7 % books.length].slice(0, 6), r = i & 1 ? 1 - await game(b, a, op) : await game(a, b, op);
    pts += r; r === 1 ? w++ : r === 0 ? l++ : d++;
  }
  const s = pts / n, se = Math.sqrt(Math.max(s * (1 - s), 0.25 / n) / n);
  console.log(`${specs[0]} v ${specs[1]}${Object.entries(over).map(([k, o]) => ` (${k} with ${Object.entries(o).map(x => x.join("=")).join(", ")})`).join("")}: ${n} games, +${w} =${d} -${l}  ${(100 * s).toFixed(0)}%  ${elo(s).toFixed(0)} Elo (${elo(Math.max(0.005, s - 1.96 * se)).toFixed(0)} to ${elo(Math.min(0.995, s + 1.96 * se)).toFixed(0)})  ${((Date.now() - t0) / n / 1000).toFixed(2)} s a game`);
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
