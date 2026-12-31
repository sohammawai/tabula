// The pieces' own look (static/piecelook.js on top of static/pieces.js). Run: node tests/piecelook.test.js
const fs = require("fs"), vm = require("vm"), path = require("path"), assert = require("assert");
const at = f => path.join(__dirname, "..", "static", f);
function load(files) {
  const window = {}, ctx = { window, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } };
  vm.createContext(ctx); for (const f of files) vm.runInContext(fs.readFileSync(at(f), "utf8"), ctx, { filename: f });
  return window;
}
const plain = load(["pieces.js"]).TabulaPieces, { TabulaPieces: T, PieceLook: L } = load(["piecelook.js", "pieces.js"]);
let n = 0; const test = (name, fn) => { fn(); n++; console.log("ok", name); };

test("without changes every set is drawn exactly as before", () => {
  for (const s of plain.sets) { assert.equal(T.symbols(s), plain.symbols(s), s); assert.equal(T.symbols(s, {}), plain.symbols(s), s); assert.equal(T.symbols(s, { on: false, line: 300, tex: "wood" }), plain.symbols(s), s); }
});
test("every ready-made look and every end of every control draws every set", () => {
  const looks = L.STYLES.map(s => s[2]);
  for (const c of Object.values(L.ITEMS)) for (const v of c.t === "rng" ? [c.min, c.max] : c.t === "seg" ? c.opts.map(o => o[0]) : ["#123456"]) looks.push({ tex: "marble", rim: 5, depth: 30, gloss: 20, [c.k]: v });
  for (const s of T.sets.filter(x => x !== "prism").concat("custom")) for (const v of looks) {
    const out = T.symbols(s, v); assert(!/undefined|NaN|null|Infinity/.test(out), s + " " + JSON.stringify(v));
    assert.equal((out.match(/<g[\s>]/g) || []).length, (out.match(/<\/g>/g) || []).length, "open groups: " + s);
    const ids = [...out.matchAll(/ id="([^"]+)"/g)].map(m => m[1]); assert.equal(new Set(ids).size, ids.length, "an id twice: " + s);
    for (const m of out.matchAll(/url\(#([^)]+)\)/g)) assert(ids.includes(m[1]), `${s} points at ${m[1]}, which is not there`);
  }
});
test("odd values from a shared file are cleaned", () => {
  const v = L.norm({ line: '"><script>', lineA: 1e9, tex: "x", lineW: "red", rim: -5, sharp: null, exp: "12", fillB: "#17614F", more: 1 });
  assert.equal(v.line, 100); assert.equal(v.lineA, 100); assert.equal(v.tex, "own"); assert.equal(v.lineW, ""); assert.equal(v.rim, 0); assert.equal(v.sharp, 0); assert.equal(v.exp, 12); assert.equal(v.fillB, "#17614F"); assert(!("more" in v));
  for (const x of [null, undefined, 5, "a", []]) assert(L.norm(x).plain);
});
test("every value has a control, and every control a standard inside its range", () => {
  assert.deepEqual(Object.keys(L.BASE).filter(k => k !== "on").sort(), Object.keys(L.ITEMS).sort());
  for (const c of Object.values(L.ITEMS)) if (c.t === "rng") assert(L.BASE[c.k] >= c.min && L.BASE[c.k] <= c.max, c.k);
});
test("a ready-made look is recognised, and leaves the shape alone", () => {
  for (const [id] of L.STYLES) { const v = L.style(id, { wide: 90, tall: 95, line: 5 }); assert.equal(L.styleNow(v), id); assert.equal(v.wide, 90); assert.equal(v.tall, 95); }
  assert.equal(L.styleNow({ line: 37 }), "");
});
test("every set has a look of its own; only the standard set comes with one", () => {
  for (const s of T.sets.concat("custom")) assert.equal(L.norm(L.standard(s)).plain, s !== L.SET, s);
  assert(T.sets.includes(L.SET)); assert.equal(L.styleNow(L.standard(L.SET)), "silver");
  const own = { royal: { line: 150 } }, look = id => own[id] || L.standard(id); T.setLook(look);
  assert.equal(T.symbols("wood"), plain.symbols("wood")); assert.notEqual(T.symbols("royal"), plain.symbols("royal")); assert.equal(T.symbols(L.SET), T.symbols(L.SET, L.standard(L.SET)));
  assert.equal(T.lookKey("wood"), ""); const k = T.lookKey("royal"); own.royal = { line: 150, shK: 20 }; assert.equal(T.lookKey("royal"), k, "a shadow needs no new drawing"); own.royal = { line: 160 }; assert.notEqual(T.lookKey("royal"), k);
  T.setLook(null); assert.equal(T.symbols(L.SET), plain.symbols(L.SET));
});
console.log(n, "passed");
