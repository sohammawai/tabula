/* The board of the Play page. It draws a position, glides the pieces from one position to the next, and turns clicks,
   drags and drops into moves. It knows no rules: it is told which moves are allowed and answers through its events.

     const bd = new PlayBoard.Board(element, { demo })
     bd.show(view, { animate })          view: { rows, last, check, turn, duck } (rows from the 8th rank down, "wN", "" or "?")
                                         blast: the square of an explosion, wait: how long after the glide begins (1 = one glide)
     bd.allow(mode, legal, side)         mode "move" | "pre" (premoves) | "none"; legal as text ("e2e4", "N@f3", "e7e8q")
     bd.on.move = uci => ...             a move was chosen (Duck Chess: without the duck, then bd.placeDuck)
     bd.arrows([{ from, to, kind }])     kind: best, alt, hint, threat; from "N@" for a drop
     bd.solid(options | null)            the same board in 3D (static/board3d.js), or flat again. Everything above works the same way
*/
window.PlayBoard = (() => {
  "use strict";
  const FILES = "abcdefgh", NS = "http://www.w3.org/2000/svg";
  const make = (cls, tag = "div") => { const e = document.createElement(tag); if (cls) e.className = cls; return e; };
  const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const DUCK = `<symbol id="duck" viewBox="0 0 48 48"><ellipse cx="24" cy="42" rx="15" ry="3" fill="rgba(0,0,0,.28)"/>
    <path d="M8 28c0 8 6.5 12.5 16 12.5S40.500 36 40.5 29c0-3-2-5-5-5-3.2 0-4.2 2.2-8.5 2.2-6 0-7-4.2-12-4.2-4 0-7 3-7 6z" fill="#FFCB2E" stroke="#7A4E00" stroke-width="1.6" stroke-linejoin="round"/>
    <path d="M13.500 26.5c0-7 4.2-13 10.5-13s10.500 5.5 10.5 11.5c0 5.2-4 8.5-10.5 8.5s-10.5-2.5-10.5-7z" fill="#FFDD5C"/>
    <path d="M14 24.5c.3-6.2 4.3-11 10-11 6.2 0 10.3 5.2 10.3 11" fill="none" stroke="#7A4E00" stroke-width="1.6" stroke-linecap="round"/>
    <path d="M33.200 20.2 42.5 22.3 41 26.4 32.7 25.8z" fill="#FF8A3D" stroke="#7A3300" stroke-width="1.4" stroke-linejoin="round"/><circle cx="28.6" cy="20" r="2" fill="#1B1204"/><circle cx="29.3" cy="19.3" r=".6" fill="#fff"/>
    <path d="M12.500 31c3 4.2 9.5 5.3 14.5 4" fill="none" stroke="#C98F00" stroke-width="1.7" stroke-linecap="round"/></symbol>`;
  let set = "classic";
  const man = c => (c === "duck" ? '<svg viewBox="0 0 48 48"><use href="#duck"/></svg>' : `<svg viewBox="0 0 45 45"><use href="#${set}-${c}"/></svg>`);
  /** Use a piece set everywhere (its drawings go into the page once). */
  function pieces(name) {
    const T = window.TabulaPieces; set = T && T.sets.includes(name) && !["prism", "custom"].includes(name) ? name : "classic";
    let box = document.getElementById("sprites");
    if (!box) { box = document.createElementNS(NS, "svg"); box.id = "sprites"; box.setAttribute("width", 0); box.setAttribute("height", 0); box.style.position = "absolute"; document.body.appendChild(box); }
    // (also when their look has changed: piecelook.js. The boards only point at these drawings, so they follow by themselves.)
    const key = T ? T.lookKey(set) : ""; if (box.dataset.set === set && box.dataset.look !== key) { box.innerHTML = T.symbols(set) + DUCK; box.dataset.look = key; }
    if (box.dataset.set !== set) { box.innerHTML = (T ? T.symbols(set) : "") + DUCK; box.dataset.set = set; box.dataset.look = key; document.querySelectorAll(".bd").forEach(e => e._board && e._board.redress()); }
  }

  // ---------------------------------------------------------------- the fog: one soft cloud over the squares nobody sees
  let cloud = null;
  function clouds() {
    if (cloud) return cloud;
    const n = 160, c = make("", "canvas"); c.width = c.height = n;
    const x = c.getContext("2d"), im = x.createImageData(n, n), grid = {};
    const val = (o, i, j) => { const k = o + ":" + i + ":" + j; return grid[k] ?? (grid[k] = Math.random()); };
    const noise = (o, u, v) => { const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, f = t => t * t * t * (t * (t * 6 - 15) + 10), s = f(a), t = f(b); return (val(o, i, j) * (1 - s) + val(o, i + 1, j) * s) * (1 - t) + (val(o, i, j + 1) * (1 - s) + val(o, i + 1, j + 1) * s) * t; };
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      // the clouds are bent by a second, slower noise, so they curl instead of lying in squares
      const w = noise(9, i * 0.018, j * 0.018) * 3.4, q = noise(8, j * 0.018, i * 0.018) * 3.4; let f = 0, a = 0.54; for (let o = 0, k = 0.026; o < 4; o++, k *= 2.03, a *= 0.48) f += a * noise(o, i * k + w, j * k * 1.35 + q);
      const l = Math.min(1, Math.max(0, (f - 0.24) * 1.75)), p = (j * n + i) * 4;
      im.data[p] = 24 + 66 * l; im.data[p + 1] = 32 + 78 * l; im.data[p + 2] = 52 + 96 * l; im.data[p + 3] = 255;
    }
    x.putImageData(im, 0, 0); return (cloud = c);
  }

  // energy arrows (static/beams.js, shared with the main board): what each kind of arrow glows in
  const BEAM = { best: "rgba(0,110,220,.8)", alt: "rgba(80,150,225,.42)", hint: "#F0B33C", threat: "#E8484F", green: "#35B56A", red: "#E5535B", blue: "#8A6BF0", gold: "#F0B33C" };
  /* The arrow colours that a player can choose (Settings, Arrows): the key, the kind of arrow, how beams.js calls it, its name. */
  const INK = [["arrowBest", "best", "best", "Best move"], ["arrowAlt", "alt", "other", "Other good moves"], ["arrowThreat", "threat", "threat", "Threat"], ["arrowHint", "hint", "hint", "Hint"], ["arrowC0", "green", "o", "Yours: right-drag"], ["arrowC1", "red", "g", "Yours: Shift + right-drag"], ["arrowC2", "gold", "b", "Yours: Ctrl + right-drag"], ["arrowC3", "blue", "r", "Yours: Alt + right-drag"]];
  INK.of = S => Object.fromEntries(INK.map(([key, kind]) => [kind, /^#[0-9a-f]{6}$/i.test(S[key]) ? S[key] + (kind === "alt" ? "6b" : "") : BEAM[kind]]));
  { const go = () => setTimeout(() => window.Beams && Beams.warm(Object.values(BEAM)), 1200); if (document.readyState === "complete") go(); else addEventListener("load", go, { once: true }); }

  class Board {
    constructor(host, { demo = false } = {}) {
      this.host = host; host._board = this; this.demo = demo; this.flipped = false; this.view = null; this.men = new Map();
      this.on = {}; this.mode = "none"; this.legal = []; this.side = "w"; this.sel = null; this.held = null; this.pre = null; this.stage = null; this.pick = null; this.lines = []; this.mine = []; this.badge = null; this.deep = null;
      this.speed = 200; this.look = { dots: true, last: true, coords: "in", queen: false, danger: true };
      host.classList.add("bd"); if (demo) host.classList.add("demo");
      host.innerHTML = `<div class="bd-grid"></div><div class="bd-hl"></div><div class="bd-dots"></div><div class="bd-pcs"></div><canvas class="bd-fog" width="${demo ? 192 : 512}" height="${demo ? 192 : 512}" hidden></canvas><svg class="bd-ar" viewBox="0 0 800 800" aria-hidden="true"></svg><div class="bd-co" aria-hidden="true"></div><div class="bd-top"></div>`;
      for (const k of ["grid", "hl", "dots", "pcs", "fog", "ar", "co", "top"]) this["_" + k] = host.querySelector(".bd-" + k);
      this.coords(); if (!demo) this.listen();
    }
    // ------------------------------------------------ squares
    xy(s) { const f = FILES.indexOf(s[0]), r = +s[1] - 1; return this.flipped ? [7 - f, r] : [f, 7 - r]; }
    name(x, y) { return this.flipped ? FILES[7 - x] + (y + 1) : FILES[x] + (8 - y); }
    at(e) { if (this.deep) { const p = this.deep.pick(e.clientX, e.clientY); return p && FILES[p.f] + (p.r + 1); } const b = this.host.getBoundingClientRect(), x = Math.floor((e.clientX - b.left) / b.width * 8), y = Math.floor((e.clientY - b.top) / b.height * 8); return x < 0 || y < 0 || x > 7 || y > 7 ? null : this.name(x, y); }
    /** In 3D a tall man hides part of the squares behind him. If he is no answer himself, the square one sees "through" him counts. */
    meant(e) { const s = this.at(e); if (!this.deep || !s || !(this.stage || this.sel || (this.held && this.held.drop))) return s; const t = this.targets(); if (t.has(s) || (!this.stage && this.code(s)[0] === this.side)) return s; const p = this.deep.pick(e.clientX, e.clientY, false), g = p && FILES[p.f] + (p.r + 1); return g && t.has(g) ? g : s; }
    spot(s) { const b = this.host.getBoundingClientRect(), [x, y] = this.xy(s); if (this.deep) { const p = this.deep.project(...fr(s), 0.3); return [b.left + p.x * b.width, b.top + p.y * b.height, b.width / 8 * p.k]; } return [b.left + (x + 0.5) * b.width / 8, b.top + (y + 0.5) * b.height / 8, b.width / 8]; }
    put(e, s) { const [x, y] = this.xy(s); e.style.transform = `translate(${x * 100}%, ${y * 100}%)`; }
    cell(cls, s, layer = this._hl) { const e = make("cell " + cls), [x, y] = this.xy(s); e.style.left = x * 12.5 + "%"; e.style.top = y * 12.5 + "%"; layer.appendChild(e); if (this.deep && layer === this._top) this.stand(e, s); return e; }
    /** In 3D: something upright over a square, h above the board, dx to its right. It keeps its place when the board turns. */
    stand(e, s, h = 0.02, dx = 0, small = false) { e._stand = [s, h, dx, small]; const p = this.deep.project(...fr(s), h, dx); e.style.left = p.x * 100 - (small ? 0 : 6.25) + "%"; e.style.top = p.y * 100 - (small ? 0 : 6.25) + "%"; e.style.scale = p.k.toFixed(3); }
    coords() {
      const c = this._co; c.innerHTML = ""; c.className = "bd-co " + (this.look.coords || "off") + (this.deep ? " b3p" : ""); if (this.look.coords === "off" || this.demo) return;
      for (let k = 0; k < 8; k++) {
        const r = make("r" + ((k % 2) ? " d" : "")), f = make("f" + ((k % 2) ? "" : " d"));
        r.textContent = this.name(0, k)[1]; r.style.top = k * 12.5 + "%"; f.textContent = this.name(k, 7)[0]; f.style.left = k * 12.5 + "%"; c.append(r, f);
      }
    }
    turnTo(flipped) { if (this.flipped === !!flipped) return; this.flipped = !!flipped; if (this.deep) this.deep.turn(this.flipped); this.coords(); this.men.forEach((m, s) => this.put(m.el, s)); this.lights(); this.dots(); this.drawArrows(); this.fog(false); this.showBadge(); }
    redress() { this.men.forEach(m => (m.el.innerHTML = man(m.c))); }
    code(s) { const m = this.men.get(s); return m ? m.c : ""; }

    // ------------------------------------------------ in 3D: board3d.js draws the men and the wood, this board stays the one that knows
    /** o: { base, three, finish, quality, room, light, dark, view, moved(), turned(), failed() }, or null for the flat board. */
    async solid(o) {
      const want = o ? JSON.stringify([o.quality]) : "", look = o ? JSON.stringify([o.finish, o.room, o.light, o.dark]) : ""; if (want === (this._want || "")) { if (this.deep && look !== this._look) { this._look = look; this.deep.dress(o); } return this.deep; }
      this._want = want; if (this.deep) { const d = this.deep; this.deep = null; d.close(); this.host.querySelectorAll(".bd-top > *").forEach(e => (e.style.scale = "")); this.men.forEach((m, s) => this.put(m.el, s)); this.flatAgain(); } if (!o) return null;
      let d; try { const M = await import(o.base); if (this._want !== want || !this.host.isConnected) return null; const pad = () => parseFloat(getComputedStyle(this.host).getPropertyValue("--fp")) || 0;
        d = await M.open({ board: this.host, three: () => import(o.three), men: o.men, room: o.room, light: o.light, dark: o.dark, finish: o.finish, quality: o.quality, view: o.view, flipped: this.flipped, pad, still, low: [this._hl, this._dots, this._fog, this._ar, this._co, ...(this._bm ? [this._bm] : [])], hide: [this._grid, this._pcs],
          onview: () => this._top.querySelectorAll(":scope > *").forEach(e => e._stand && this.deep && this.stand(e, ...e._stand)), cancel: () => { this.drop(); if (this.ink) { this.ink = null; this.drawArrows(); } if (this.sel) this.clear(); }, onturn: () => o.turned && o.turned(d), lost: () => { this.solid(null); if (o.failed) o.failed(); } });
      } catch (e) { if (this._want === want) { this._want = ""; if (o.failed) o.failed(e); } return null; }
      if (this._want !== want || !this.host.isConnected) { d.close(); return null; }
      d.turn(this.flipped, true); this.solidMen({ animate: false }, d); await d.ready();
      if (this._want !== want || !this.host.isConnected) { d.close(); return null; }
      this.drop(); this._look = look; this.deep = d; d.turn(this.flipped, true); this.solidMen({ animate: false }); this.flatAgain(); return d;
    }
    flatAgain() { this.lights(); this.dots(); this.drawArrows(); this.showBadge(); }
    solidMen(o, d = this.deep) { d.set([...this.men].map(([s, m]) => { const [f, r] = fr(s); return { key: m.el, c: m.c === "duck" ? "x" : m.c[0], t: m.c === "duck" ? "duck" : m.c[1], f, r }; }), o); }

    // ------------------------------------------------ a position; the pieces glide from the one before
    show(view, { animate = true, blast = null, wait = 0.8 } = {}) {
      const want = new Map(), last = view.last || null, ms = animate && !still() && this.view ? this.speed : 0;
      view.rows.forEach((row, y) => row.forEach((c, x) => { if (c && c !== "?") want.set(FILES[x] + (8 - y), c); }));
      if (view.duck) want.set(view.duck, "duck");
      this.drop(); this.view = view;
      const gone = [], come = [];
      for (const [s, m] of this.men) if (want.get(s) !== m.c) gone.push(s);
      for (const [s, c] of want) { const m = this.men.get(s); if (!m || m.c !== c) come.push([s, c]); }
      // a piece that took one just like it (its own twin, in Capture Anything and the solo puzzles) still has to move there
      if (last && last[0] && gone.includes(last[0]) && this.men.has(last[1]) && want.get(last[1]) === this.men.get(last[1]).c && this.men.get(last[0]).c === want.get(last[1]) && !gone.includes(last[1])) { gone.push(last[1]); come.push([last[1], want.get(last[1])]); }
      const far = (a, b) => Math.abs(a.charCodeAt(0) - b.charCodeAt(0)) + Math.abs(a.charCodeAt(1) - b.charCodeAt(1));
      const plan = [];
      // the last move's own piece first (it may have become another), then the same pieces by the shortest way
      if (last && last[0] && last[1] && last[0] !== last[1]) { const i = gone.indexOf(last[0]), j = come.findIndex(([s]) => s === last[1]); if (i >= 0 && j >= 0 && come[j][1][0] === this.men.get(last[0]).c[0]) { plan.push([last[0], ...come[j]]); gone.splice(i, 1); come.splice(j, 1); } }
      for (const [s, c] of come) { let k = -1; gone.forEach((g, i) => { if (this.men.get(g).c === c && (k < 0 || far(g, s) < far(gone[k], s))) k = i; }); if (k >= 0) plan.push([gone.splice(k, 1)[0], s, c]); else plan.push([null, s, c]); }
      const off = gone.map(s => { const m = this.men.get(s); this.men.delete(s); return [s, m]; });
      const moving = plan.map(([from, s, c]) => { const m = from ? this.men.get(from) : null; if (from) this.men.delete(from); return [from, s, c, m]; });
      for (const [s, m] of off) {
        if (!ms) { m.el.remove(); continue; }
        const near = blast && Math.max(Math.abs(s.charCodeAt(0) - blast.charCodeAt(0)), Math.abs(+s[1] - +blast[1])) <= 1, t = m.el.style.transform;
        m.el.classList.add("off");
        m.el.animate(near ? [{ opacity: 1, transform: t + " scale(1)" }, { opacity: 1, transform: t + " scale(1.25)", offset: 0.35 }, { opacity: 0, transform: t + " scale(1.9) rotate(18deg)" }] : [{ opacity: 1, transform: t + " scale(1)" }, { opacity: 0, transform: t + " scale(.7)" }],
          { duration: near ? 420 : ms * 0.9, delay: near ? ms * wait : 0, easing: "ease-in", fill: "both" }).finished.then(() => m.el.remove(), () => m.el.remove());
      }
      for (const [from, s, c, m] of moving) {
        let e = m && m.el; const same = m && m.c === c;
        if (!e) { e = make("pc" + (c === "duck" ? " duck" : "")); e.innerHTML = man(c); this._pcs.appendChild(e); }
        const was = e.style.transform; this.put(e, s); const now = e.style.transform;
        const old = this.men.get(s); if (old && old.el !== e) old.el.remove();
        this.men.set(s, { c, el: e });
        if (!ms) { if (!same) e.innerHTML = man(c); continue; }
        if (from) {
          e.classList.add("go"); const d = Math.max(...this.xy(from).map((v, i) => Math.abs(v - this.xy(s)[i])));
          const a = e.animate([{ transform: was }, { transform: now }], { duration: ms * (0.75 + Math.min(7, d) * 0.07), easing: "cubic-bezier(.25,.75,.3,1)" });
          a.finished.then(() => { e.classList.remove("go"); if (!same) e.innerHTML = man(c); }, () => { if (!same) e.innerHTML = man(c); });
        } else { if (!same && m) e.innerHTML = man(c); e.animate([{ opacity: 0, transform: now + " scale(1.5)" }, { opacity: 1, transform: now + " scale(1)" }], { duration: ms, easing: "cubic-bezier(.2,1.2,.4,1)" }); }
      }
      if (this.deep) this.solidMen({ animate: !!ms, ms, blast: blast && fr(blast), wait });
      this.fog(!!ms); this.lights(); this.dots(); this.showBadge();
    }
    fog(fade) {
      const rows = this.view && this.view.rows, cv = this._fog, any = rows && rows.some(r => r.includes("?")); cv.hidden = !any; if (!any) return;
      const key = rows.map(r => r.map(c => (c === "?" ? 1 : 0)).join("")).join() + this.flipped; if (cv._key === key) return; cv._key = key;
      const mask = make("", "canvas"), u = 48; mask.width = mask.height = u * 10; const m = mask.getContext("2d"); m.fillStyle = "#fff"; m.filter = "blur(11px)";
      // (a square at the edge reaches past it, so the blur doesn't thin the fog there)
      const p = new Path2D(); rows.forEach((r, y) => r.forEach((c, x) => { if (c !== "?") return; const [a, b] = this.xy(FILES[x] + (8 - y)), l = a ? 0 : u, t = b ? 0 : u; p.rect((a + 1) * u - l, (b + 1) * u - t, u + l + (a === 7 ? u : 0), u + t + (b === 7 ? u : 0)); })); m.fill(p);
      const x = cv.getContext("2d"), W = cv.width; x.globalCompositeOperation = "source-over"; x.clearRect(0, 0, W, W); x.drawImage(mask, u, u, u * 8, u * 8, 0, 0, W, W); x.globalCompositeOperation = "source-in"; x.imageSmoothingQuality = "high"; x.drawImage(clouds(), 0, 0, W, W);
      if (fade) cv.animate([{ opacity: 0.55 }, { opacity: 1 }], { duration: 260, easing: "ease-out" });
    }

    // ------------------------------------------------ lit squares, dots, arrows, a label in a corner
    lights() {
      const v = this.view, h = this._hl; h.innerHTML = ""; this._top.querySelectorAll(".tag").forEach(e => e.remove()); if (!v) return;
      if (v.hill) for (const s of ["d4", "e4", "d5", "e5"]) this.cell("hill", s);
      if (v.race) for (const f of FILES) this.cell("finish", f + "8");
      for (const [s, kind, icon, sign] of v.marks || []) { this.cell("spelled " + kind, s).innerHTML = icon || ""; if (sign) this.cell("tag", s, this._top).innerHTML = sign; }       // (games with cards: frozen, shielded, mined, carrying a ritual; `sign` lies above the piece)
      if (this.look.last && v.last) for (const s of new Set(v.last)) if (s) this.cell("last" + (this.badge && this.badge.sq === s ? " " + this.badge.kind : ""), s);
      for (const [s, col] of this.mine.filter(a => !a[2]).map(a => [a[0], a[3]])) this.cell("mark " + col, s);
      if (v.check && this.look.danger) { const k = [...this.men].find(([, m]) => m.c === v.turn + "K"); if (k) this.cell("check", k[0]); }
      if (this.pre) { const [a, b] = ends(this.pre); if (a) this.cell("pre", a); this.cell("pre", b); }
      if (this.sel) this.cell("sel", this.sel); if (this.deep) { const q = this.sel && fr(this.sel); this.deep.select(q ? { f: q[0], r: q[1] } : null); }
      if (this.stage) { if (!this.stage.spell) this.cell("last", ends(this.stage.move)[1]); else if (this.stage.first) this.cell("sel", this.stage.first); }
    }
    targets() {                                            // where what is picked up may go: square -> moves
      const out = new Map(), add = (s, u) => out.set(s, [...(out.get(s) || []), u]);
      if (this.stage) { for (const s of this.stage.free) add(s, s); return out; }
      if (this.held && this.held.drop) { if (this.mode === "pre") { for (const f of FILES) for (let r = 1; r < 9; r++) if (this.held.drop !== "P" || (r > 1 && r < 8)) add(f + r, `${this.held.drop}@${f}${r}`); } else for (const u of this.legal) if (u[1] === "@" && u[0] === this.held.drop) add(u.slice(2, 4), u); return out; }
      if (!this.sel) return out;
      if (this.mode === "pre") { for (const s of reach(this.code(this.sel), this.sel, this.look.sideways)) add(s, this.sel + s); return out; }
      for (const u of this.legal) if (u[1] !== "@" && u.slice(0, 2) === this.sel) { add(u.slice(2, 4), u); }
      // castling can also be shown by moving the king two squares, or onto the rook
      const k = this.code(this.sel); if (k[1] === "K") for (const u of this.legal) if (u.slice(0, 2) === this.sel) {
        const to = u.slice(2, 4), step = FILES.indexOf(to[0]) - FILES.indexOf(this.sel[0]), own = this.code(to)[0] === k[0];
        if (own && k[0] && !this.look.eatsOwn) { const g = (step > 0 ? "g" : "c") + to[1]; if (!out.has(g) && Math.abs(FILES.indexOf(g[0]) - FILES.indexOf(this.sel[0])) > 1) add(g, u); }
        else if (!own && Math.abs(step) === 2) { const c = (step > 0 ? "h" : "a") + to[1]; if (this.code(c) === k[0] + "R" && !out.has(c)) add(c, u); }
      }
      return out;
    }
    dots() {
      const d = this._dots; d.innerHTML = ""; const t = this.targets(); if (this.stage) { for (const s of t.keys()) this.cell(this.stage.spell ? "castable" : "ducky", s, d); return; }
      if (!this.look.dots || this.mode === "none") return;
      const no = this.sel && this.barred && this.mode === "move" ? this.barred.get(this.sel) : null; if (no) for (const s of no) if (!t.has(s)) this.cell("barred", s, d);
      for (const [s, u] of t) { if (u[0].length > 3 && this.sel && this.code(this.sel)[1] === "K" && t.size > 1 && [...t].some(([o, w]) => o !== s && w[0] === u[0]) && this.code(s)) continue; this.cell(this.code(s) ? "ring" : "dot", s, d); }
    }
    arrows(list) { this.lines = list || []; this.drawArrows(); }
    drawArrows() {
      const glow = this.look.beams !== false && window.Beams && !this.demo ? [] : null, still = this.look.beamMove === false, ink = this.look.ink || BEAM, thick = this.look.inkWidth || 1;
      const g = this._ar, mid = s => { const [x, y] = this.xy(s); return [x * 100 + 50, y * 100 + 50]; }; let h = "";
      const one = (a, b, cls, w = 15, live = false) => {
        const kind = cls.startsWith("mine") ? cls.slice(5) || "green" : cls, [x1, y1] = mid(a), [x2, y2] = mid(b); if (glow) { if (a !== b) { const m = cls.startsWith("mine"), c = ink[kind] || ink.best, th = w * 1.12 * thick; glow.push({ key: [x1, y1, x2, y2, c, th.toFixed(1)].join(), a: [x1, y1], z: [x2, y2], color: c, w: th, frame: m || cls === "best" || cls === "hint", live }); } return ""; }
        const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy); if (!L) return ""; w *= thick; const own = ink[kind] && ink[kind] !== BEAM[kind] ? ink[kind] : "", ls = own ? ` style="stroke:${own}"` : "", hs = own ? ` style="fill:${own}"` : "";
        const adx = Math.abs(dx), ady = Math.abs(dy), knight = (adx === 100 && ady === 200) || (adx === 200 && ady === 100);
        const head = (px, py, ux, uy) => { const hl = w * 2, hw = w * 1.5, bx = px - ux * hl, by = py - uy * hl; return `<path class="h"${hs} d="M${px} ${py}L${bx - uy * hw} ${by + ux * hw}L${bx + uy * hw} ${by - ux * hw}z"/>`; };
        if (knight) { const cx = adx > ady ? x2 : x1, cy = adx > ady ? y1 : y2, u1 = [Math.sign(cx - x1), Math.sign(cy - y1)], u2 = [Math.sign(x2 - cx), Math.sign(y2 - cy)];
          const e = [x2 - u2[0] * (w * 2 + 6), y2 - u2[1] * (w * 2 + 6)]; return `<g class="${cls}"><path class="l"${ls} stroke-width="${w}" d="M${x1 + u1[0] * 26} ${y1 + u1[1] * 26}L${cx} ${cy}L${e[0]} ${e[1]}"/>${head(x2 - u2[0] * 8, y2 - u2[1] * 8, ...u2)}</g>`; }
        const ux = dx / L, uy = dy / L; return `<g class="${cls}"><path class="l"${ls} stroke-width="${w}" d="M${x1 + ux * 26} ${y1 + uy * 26}L${x2 - ux * (w * 2 + 6)} ${y2 - uy * (w * 2 + 6)}"/>${head(x2 - ux * 8, y2 - uy * 8, ux, uy)}</g>`;
      };
      for (const a of this.lines) {
        if (a.from && a.from[1] === "@") { const [x, y] = mid(a.to); h += `<g class="${a.kind} dropin"><circle cx="${x}" cy="${y}" r="43"/><svg x="${x - 36}" y="${y - 38}" width="72" height="72" viewBox="0 0 45 45"><use href="#${set}-${a.side || "w"}${a.from[0] === "T" ? this.code(a.to)[1] || "N" : a.from[0]}"/></svg></g>`; }
        else h += one(a.from, a.to, a.kind || "best", a.w || 15);
        if (a.duck) { const [x, y] = mid(a.duck); h += `<g class="${a.kind} dropin duckat"><circle cx="${x}" cy="${y}" r="40"/><svg x="${x - 30}" y="${y - 32}" width="60" height="60" viewBox="0 0 48 48"><use href="#duck"/></svg></g>`; }
      }
      for (const [a, b, line, col] of this.mine) if (line) h += one(a, b, "mine " + col, 13);
      if (this.ink && this.ink.to && this.ink.to !== this.ink.from) h += one(this.ink.from, this.ink.to, "mine " + this.ink.col, 13, true);
      g.innerHTML = h; if (window.Beams && (glow || this._bm)) { if (!this._bm) { if (!glow.length) return; this._bm = Beams.layer(this.host, this._ar); if (this.deep) this._bm.classList.add("b3p"); } Beams.sync(this._bm, glow || [], { anim: true, still }); }
    }
    label(sq, kind, glyph) { this.badge = sq ? { sq, kind, glyph } : null; this.showBadge(); this.lights(); }
    showBadge() { const o = this._top.querySelector(".label"); if (o) o.remove(); if (!this.badge) return; const b = this.badge, e = make("label " + b.kind), [x, y] = this.xy(b.sq); e.textContent = b.glyph; e.style.left = (x + 1) * 12.5 + "%"; e.style.top = y * 12.5 + "%"; if (x === 7) e.classList.add("in"); if (y === 0) e.classList.add("low"); this._top.appendChild(e); if (this.deep) { e.classList.add("up"); this.stand(e, b.sq, (this.deep.high(...fr(b.sq)) || 0.1) + 0.06, 0.34, true); } }

    // ------------------------------------------------ what the player may do
    allow(mode, legal = [], side = "w") { this.mode = mode; this.legal = legal; this.side = side; if (mode === "none" && !this.stage) this.clear(); if (mode === "move") this.dots(); }
    clear() { this.sel = null; this.held = null; this.closePick(); this.lights(); this.dots(); }
    setPre(u) { this.pre = u; this.lights(); }
    /** Duck Chess: the piece has moved; choose one of `free` for the duck. done(square), or stop() when the player takes it back. */
    placeDuck(move, free, done, stop) { this.clear(); this.stage = { move, free: new Set(free), done, stop }; this.host.classList.add("ducking"); this.lights(); this.dots(); }
    /** Spell Chess: choose one of `free` for a card. done(square), or stop() when the choice is dropped. */
    aimAt(free, first, done, stop, colour) { this.clear(); this.stage = { spell: true, free: new Set(free), first, done, stop }; this.host.style.setProperty("--el", colour || "#5FE1FF"); this.host.classList.add("ducking", "aiming"); this.lights(); this.dots(); }
    /** The square under a card that is being dragged onto the board, or null. */
    /** The square where the analysis would play a card: [square, the card's picture, its colour], or null. */
    plan(s, icon, el) { const o = this.host.querySelector(".cell.plan"); if (o) o.remove(); if (s) { const c = this.cell("plan", s, this.deep ? this._co : this._top); c.innerHTML = icon || ""; c.style.setProperty("--el", el || "#5FE1FF"); } }
    under(s) { const o = this.host.querySelector(".cell.under"); if (o) o.remove(); if (s) this.cell("under", s, this.deep ? this._co : this._top); }
    endDuck() { if (!this.stage) return; this.stage = null; this.host.classList.remove("ducking", "aiming"); const g = this._top.querySelector(".ghost"); if (g) g.remove(); if (this.deep) this.deep.ghost(null); this.lights(); this.dots(); }

    listen() {
      const h = this.host;
      h.addEventListener("pointerdown", e => this.down(e)); h.addEventListener("pointermove", e => this.over(e));
      h.addEventListener("pointerup", e => this.up(e)); h.addEventListener("pointercancel", () => { this.drop(); if (this.ink) { this.ink = null; this.drawArrows(); } });
      h.addEventListener("pointerleave", () => { const g = this._top.querySelector(".ghost"); if (g && !this.held) g.hidden = true; if (this.deep) this.deep.ghost(null); });
      h.addEventListener("contextmenu", e => e.preventDefault());
    }
    down(e) {
      const s = this.meant(e), spin = () => { if (this.deep && !e.button) this.deep.orbit(e); }; if (!s) return spin();
      if (this.on.touch) this.on.touch();
      if (e.button === 2) {                                // the right button: marks and arrows, or a step back
        if (this.pick) { this.closePick(); return; } if (this.held) { this.drop(); this.clear(); return; } if (this.pre) { this.setPre(null); if (this.on.pre) this.on.pre(null); return; }
        if (this.stage) { const st = this.stage; this.endDuck(); st.stop(); return; }
        this.ink = { from: s, col: e.shiftKey ? "red" : e.altKey ? "blue" : e.ctrlKey ? "gold" : "green" }; try { this.host.setPointerCapture(e.pointerId); } catch (x) { /* fine */ } return;
      }
      if (e.button) return; e.preventDefault();
      if (this.mine.length) { this.mine = []; this.drawArrows(); this.lights(); }
      if (this.pick) { this.closePick(); this.clear(); return; }
      if (this.stage) { const st = this.stage; st.press = s; if (st.free.has(s)) this.ghost(s); else if (st.spell) { this.endDuck(); st.stop(); } else if (this.on.no) this.on.no("duck"); return; }
      if (this.mode === "none") return spin();
      if (this.pre) { this.setPre(null); if (this.on.pre) this.on.pre(null); }
      const t = this.targets();
      if ((this.sel || (this.held && this.held.drop)) && t.has(s) && s !== this.sel) { this.choose(t.get(s), s); return; }
      if (this.sel && this.barred && this.mode === "move" && (this.barred.get(this.sel) || []).includes(s) && this.on.no) this.on.no("barred", this.sel, s);      // (a square that your drawback forbids: say so)
      if (this.held && this.held.drop) { this.held = null; if (this.on.hand) this.on.hand(null); this.dots(); }
      const c = this.code(s); if (!c || c === "duck" || c[0] !== this.side) { this.clear(); if (c && this.on.foe) this.on.foe(s); return spin(); }       // (in 3D: from here the board can be turned)
      const again = this.sel === s; this.sel = s; this.lights(); this.dots();
      if (this.mode === "move" && !this.legal.some(u => u.slice(0, 2) === s && u[1] !== "@") && this.on.no) this.on.no("stuck", s);
      this.held = { sq: s, el: this.men.get(s).el, x: e.clientX, y: e.clientY, again, on: false }; try { this.host.setPointerCapture(e.pointerId); } catch (x) { /* fine */ }
    }
    over(e) {
      if (this.stage) { const s = this.meant(e); if (e.pointerType === "mouse" || e.buttons) this.ghost(s && this.stage.free.has(s) ? s : null); return; }
      if (this.ink) { const s = this.at(e) || this.ink.from; if (s !== this.ink.to) { this.ink.to = s; this.drawArrows(); } return; }
      const h = this.held; if (!h || !h.el) return;
      const dx = e.clientX - h.x, dy = e.clientY - h.y; if (!h.on && Math.hypot(dx, dy) < 5) return;
      if (!h.on) { h.on = true; h.el.classList.add("drag"); if (this.deep) this.deep.grab(h.el, h.x, h.y); }
      const b = this.host.getBoundingClientRect(), w = b.width / 8, lift = e.pointerType === "touch" ? w * 0.55 : 0;       // (a finger covers the piece: hold it a little above)
      if (this.deep) { const p = this.deep.carry(e.clientX, e.clientY); h.under = p && FILES[p.f] + (p.r + 1); }
      else h.el.style.transform = `translate(${e.clientX - b.left - w / 2}px, ${e.clientY - b.top - w / 2 - lift}px) scale(${lift ? 1.5 : 1.12})`;
      const s = this.deep ? h.under : this.at(e); if (s !== h.over) { h.over = s; this._hl.querySelectorAll(".aim").forEach(x => x.remove()); if (s && this.targets().has(s)) this.cell("aim", s); }
    }
    up(e) {
      if (this.ink) {
        const k = this.ink, s = this.at(e); this.ink = null; if (!s) { this.drawArrows(); return; } const same = this.mine.findIndex(a => a[0] === k.from && a[1] === s && a[3] === k.col);
        if (same >= 0) this.mine.splice(same, 1); else this.mine.push([k.from, s, s !== k.from, k.col]); this.drawArrows(); this.lights(); return;
      }
      if (this.stage) { const s = this.meant(e), st = this.stage; if (s && st.free.has(s) && (st.press === s || e.pointerType !== "mouse")) { this.endDuck(); st.done(s); } return; }
      const h = this.held; if (!h || !h.el) return; this.held = null; h.el.classList.remove("drag"); this._hl.querySelectorAll(".aim").forEach(x => x.remove());
      if (!h.on) { if (h.again) this.clear(); return; }
      const s = this.deep ? h.under : this.at(e), t = this.targets(); if (s && this.barred && this.mode === "move" && !t.has(s) && (this.barred.get(h.sq) || []).includes(s) && this.on.no) this.on.no("barred", h.sq, s); if (s && s !== h.sq && t.has(s)) { if (this.deep) this.deep.drop(fr(s)); this.put(h.el, s); this.choose(t.get(s), s, h.el); return; }
      if (this.deep) this.deep.drop(null);
      const now = h.el.style.transform; this.put(h.el, h.sq); if (!still() && !this.deep) h.el.animate([{ transform: now }, { transform: h.el.style.transform }], { duration: 160, easing: "ease-out" });
      if (s === h.sq && !h.again) return; this.clear();
    }
    drop() { const h = this.held; if (h && h.el && h.el.isConnected && h.sq) { h.el.classList.remove("drag"); if (this.men.get(h.sq) && this.men.get(h.sq).el === h.el) this.put(h.el, h.sq); if (this.deep && this.deep.holding) this.deep.drop(null); } this.held = null; }
    ghost(s) { if (this.stage && this.stage.spell) return; if (this.deep) { this.deep.ghost(s && fr(s)); return; } let g = this._top.querySelector(".ghost"); if (!s) { if (g) g.hidden = true; return; } if (!g) { g = make("ghost"); g.innerHTML = man("duck"); this._top.appendChild(g); } g.hidden = false; const [x, y] = this.xy(s); g.style.left = x * 12.5 + "%"; g.style.top = y * 12.5 + "%"; }
    choose(list, s, el) {
      if (this.mode === "pre") { const u = list[0]; this.held = null; this.sel = null; if (el) this.men.forEach((m, q) => { if (m.el === el) this.put(el, q); }); if (this.deep) this.solidMen({ ms: 200 }); this.setPre(u); this.dots(); if (this.on.hand) this.on.hand(null); if (this.on.pre) this.on.pre(u); return; }
      const go = u => { this.held = null; this.sel = null; this.lights(); this.dots(); if (this.on.hand) this.on.hand(null); if (this.on.move) this.on.move(u, !!el); };
      if (list.length > 1 && list[0].length > 4) {
        const q = list.find(u => u[4] === "q"); if (this.look.queen && q) { go(q); return; }
        this.openPick(list, s, go, () => { this.men.forEach((m, k) => this.put(m.el, k)); if (this.deep) this.solidMen({ ms: 200 }); this.clear(); }); return;
      }
      go(list[0]);
    }
    openPick(list, s, go, stop) {
      const [x, y] = this.xy(s), up = y < 4, box = make("pick" + (up ? "" : " up")), order = "qrbnkf"; box.style.left = x * 12.5 + "%"; if (up) box.style.top = y * 12.5 + "%"; else box.style.bottom = (7 - y) * 12.5 + "%";
      for (const u of [...list].sort((a, b) => order.indexOf(a[4]) - order.indexOf(b[4]))) {
        const b = make("", "button"); b.innerHTML = man(this.side + u[4].toUpperCase()); b.setAttribute("aria-label", "Promote to " + u[4].toUpperCase()); let own = false; b.addEventListener("pointerdown", e => { e.stopPropagation(); own = true; });
        // the tap that opened the box ends with a click under the same finger: that one is no choice
        b.addEventListener("click", e => { e.stopPropagation(); if (!own && e.detail) return; this.closePick(true); go(u); }); box.appendChild(b);
      }
      this.pick = { box, stop }; this._top.appendChild(box); this.host.classList.add("picking");
      if (this.deep) { const p = this.deep.project(...fr(s), 0), n = box.children.length * 12.5, t = up ? p.y * 100 - 4 : p.y * 100 + 4 - n; box.style.left = Math.max(0, Math.min(87.5, p.x * 100 - 6.25)) + "%"; box.style.bottom = "auto"; box.style.top = Math.max(0, Math.min(100 - n, t)) + "%"; }
    }
    closePick(done) { if (!this.pick) return; const p = this.pick; this.pick = null; p.box.remove(); this.host.classList.remove("picking"); if (!done) p.stop(); }
    /** Crazyhouse: a piece picked up from the hand, by a click (then a square) or by dragging it onto the board. */
    take(letter, e, button) {
      if (this.mode === "none") return; this.clear(); this.held = { drop: letter }; if (this.on.hand) this.on.hand(letter); this.dots();
      const g = make("flying"); g.innerHTML = man(this.side + letter); const w = this.host.getBoundingClientRect().width / 8; g.style.width = g.style.height = w + "px"; let on = false; const x0 = e.clientX, y0 = e.clientY;
      const mv = m => { if (!on && Math.hypot(m.clientX - x0, m.clientY - y0) < 6) return; if (!on) { on = true; document.body.appendChild(g); } g.style.transform = `translate(${m.clientX - w / 2}px, ${m.clientY - w / 2}px)`; };
      const end = m => { removeEventListener("pointermove", mv); removeEventListener("pointerup", end); removeEventListener("pointercancel", end); g.remove(); if (!on) return; const s = this.meant(m), t = this.targets(); if (s && t.has(s)) this.choose(t.get(s), s); else { this.held = null; if (this.on.hand) this.on.hand(null); this.dots(); } };
      addEventListener("pointermove", mv); addEventListener("pointerup", end); addEventListener("pointercancel", end); if (button && button.releasePointerCapture) try { button.releasePointerCapture(e.pointerId); } catch (x) { /* fine */ }
    }
  }
  const fr = s => [FILES.indexOf(s[0]), +s[1] - 1];
  const ends = u => (u[1] === "@" ? [null, u.slice(2, 4)] : [u.slice(0, 2), u.slice(2, 4)]);
  /** For premoves: every square a piece could ever go to from here, whatever stands in between now. */
  function reach(c, s, sideways) {
    if (!c) return []; const f = FILES.indexOf(s[0]), r = +s[1] - 1, out = [], add = (x, y) => { if (x >= 0 && x < 8 && y >= 0 && y < 8 && (x !== f || y !== r)) out.push(FILES[x] + (y + 1)); }, t = c[1], up = c[0] === "w" ? 1 : -1;
    if (t === "P") { add(f, r + up); add(f, r + 2 * up); add(f - 1, r + up); add(f + 1, r + up); if (sideways) { add(f - 1, r); add(f + 1, r); } }
    if (t === "N") for (const [x, y] of [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]]) add(f + x, r + y);
    if (t === "A") for (const [x, y] of [[2, 2], [2, -2], [-2, 2], [-2, -2]]) add(f + x, r + y);
    if (t === "K" || t === "F") for (let x = -1; x < 2; x++) for (let y = -1; y < 2; y++) if (t === "K" || (x && y)) add(f + x, r + y);
    if (t === "K" && (r === 0 || r === 7)) { add(f + 2, r); add(f - 2, r); }
    for (let k = 1; k < 8; k++) { if (t === "R" || t === "Q") { add(f + k, r); add(f - k, r); add(f, r + k); add(f, r - k); } if (t === "B" || t === "Q") { add(f + k, r + k); add(f - k, r - k); add(f + k, r - k); add(f - k, r + k); } }
    return out;
  }

  // ---------------------------------------------------------------- light over the page: sparks, rings, explosions (drawn only while they last)
  const fx = (() => {
    let cv = null, g = null, P = [], R = [], raf = 0, prev = 0, level = 1;
    const size = () => { const d = Math.min(1.5, devicePixelRatio || 1); cv.width = innerWidth * d; cv.height = innerHeight * d; g.setTransform(d, 0, 0, d, 0, 0); };
    const ready = () => { if (cv) return; cv = make("", "canvas"); cv.id = "fx"; cv.setAttribute("aria-hidden", "true"); document.body.appendChild(cv); g = cv.getContext("2d"); size(); addEventListener("resize", size); };
    const frame = now => {
      raf = 0; const dt = prev ? Math.min(0.05, (now - prev) / 1000) : 0.016; prev = now; g.clearRect(0, 0, innerWidth, innerHeight); g.globalCompositeOperation = "lighter";
      R = R.filter(r => (r.t += dt) < r.life); P = P.filter(p => (p.t += dt) < p.life);
      for (const r of R) { if (r.t < 0) continue; const k = r.t / r.life, q = 1 - Math.pow(1 - k, 3); if (r.fill) { const d = g.createRadialGradient(r.x, r.y, 0, r.x, r.y, r.r * q + 1); d.addColorStop(0, r.c); d.addColorStop(1, r.c.replace(/[\d.]+\)$/, "0)")); g.globalAlpha = (1 - k) * r.a; g.fillStyle = d; g.beginPath(); g.arc(r.x, r.y, r.r * q, 0, 6.3); g.fill(); } else { g.globalAlpha = (1 - k) * r.a; g.strokeStyle = r.c; g.lineWidth = r.w * (1 - k) + 0.5; g.beginPath(); g.arc(r.x, r.y, r.r * q, 0, 6.3); g.stroke(); } }
      for (const p of P) { if (p.t < 0) continue; const e = Math.exp(-p.drag * dt); p.vx *= e; p.vy = p.vy * e + p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; const k = p.t / p.life; g.globalAlpha = 1 - k * k; g.strokeStyle = p.c; g.lineWidth = p.s * (1 - k * 0.6); g.lineCap = "round"; g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(p.x - p.vx * 0.025, p.y - p.vy * 0.025); g.stroke(); }
      g.globalAlpha = 1; if (P.length || R.length) raf = requestAnimationFrame(frame); else { prev = 0; g.clearRect(0, 0, innerWidth, innerHeight); cv.style.visibility = "hidden"; }
    };
    const go = () => { cv.style.visibility = "visible"; if (!raf) { prev = 0; raf = requestAnimationFrame(frame); } };
    const off = () => !level || still();
    return {
      set level(v) { level = v; },
      sparks(x, y, c, n = 18, v = 230, wait = 0) { if (off()) return; ready(); for (let i = 0; i < n * level; i++) { const a = Math.random() * 6.283, q = v * (0.35 + Math.random()); P.push({ x, y, vx: Math.cos(a) * q, vy: Math.sin(a) * q, g: 320, drag: 2.6, t: -wait, life: 0.35 + Math.random() * 0.45, s: 1.4 + Math.random() * 2, c: Array.isArray(c) ? c[Math.random() * c.length | 0] : c }); } go(); },
      ring(x, y, c, r = 60, w = 4, wait = 0, a = 0.9) { if (off()) return; ready(); R.push({ x, y, r, w, c, a, t: -wait, life: 0.5 }); go(); },
      glow(x, y, c, r = 90, wait = 0, a = 0.8) { if (off()) return; ready(); R.push({ x, y, r, c, a, fill: true, t: -wait, life: 0.55 }); go(); },
      /** Atomic: the capture goes off over three squares by three. */
      blast(x, y, w, wait = 0.16) { if (off()) return; this.glow(x, y, "rgba(255,170,70,.95)", w * 2.1, wait, 1); this.glow(x, y, "rgba(255,240,200,.95)", w * 1.1, wait, 1); this.ring(x, y, "#FFC46B", w * 2, 7, wait); this.ring(x, y, "#FF7A3D", w * 1.5, 4, wait + 0.05); this.sparks(x, y, ["#FFE3A0", "#FFB057", "#FF6B3D"], 46, w * 6.5, wait); },
      win(x, y, w) { if (off()) return; this.glow(x, y, "rgba(255,214,120,.8)", w * 0.7, 0, 0.8); for (let k = 0; k < 3; k++) this.sparks(x + (k - 1) * w * 0.3, y - w * 0.12, ["#FFF1C9", "#F3C969", "#FFD98A", "#9FE8FF"], 34, 420, k * 0.16); },
    };
  })();

  return { INK, Board, pieces, man, fx, ends, get set() { return set; } };
})();
