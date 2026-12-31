/* Analysis on the Play page, for every variant: a board you can move on freely, the engine's best lines as you go, a label for every move
   you try, and a review of a finished game in two looks: a quick one for all of it, then a deep one that puts the first right.

   Brain is where the thinking comes from. Inside your own Tabula, Stockfish and Fairy-Stockfish are asked over a websocket for the
   variants they know. On the web site Stockfish runs in this browser for the variants with ordinary pieces and rules. For all the others
   vengine.js thinks in Web Workers, several positions at the same time. The games with cards have a review of their own: cardreview.js. */
window.PlayReview = (() => {
  "use strict";
  const E = window.VEngine, esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  // ================================================================ the engines
  /** Stockfish in this browser: a program of its own (GPL), which the web site hands out and which is only spoken to in UCI. */
  class Fish {
    constructor(at) {
      this.busy = this.ready = false; this.heard = null; this.w = new Worker(`${at.js}#${encodeURIComponent(at.wasm)}`);
      this.up = new Promise((ok, no) => {
        const slow = setTimeout(() => no(new Error("Stockfish did not start")), 120000); this.w.onerror = e => { clearTimeout(slow); this.lost = true; no(new Error("Stockfish stopped")); if (this.heard) this.heard("bestmove 0000"); };
        this.w.onmessage = e => { const s = String(e.data); if (s === "uciok") { this.say("setoption name Hash value 32"); this.say("setoption name UCI_Chess960 value true"); this.say("isready"); } else if (s === "readyok") { clearTimeout(slow); this.ready = true; ok(this); } else if (this.heard) this.heard(s); };
      });
      this.up.catch(() => {}); this.say("uci");
    }
    say(s) { this.w.postMessage(s); }
    /** Castling is written as king takes rook, as in Chess960: `in_` and `out` change it from and to what this variant writes. */
    go(q, onInfo, end) {
      this.busy = true; const c960 = q.v === "chess960", root = E.start(q.v, q.fen); for (const u of q.moves || []) root.play(u); const want = q.lines || 1; let lines = [], depth = 0, nodes = 0, last = null, told = 0;
      const out = (p, u) => { if (c960) return u; const m = { e1h1: "e1g1", e1a1: "e1c1", e8h8: "e8g8", e8a8: "e8c8" }[u], f = "abcdefgh".indexOf(u[0]) + (+u[1] - 1) * 8; return m && (p.b[f] & 15) === 6 ? m : u; };
      const read = pv => { const p = root.copy(), t = []; for (const u of pv.slice(0, 12)) { const m = p.read(out(p, u)); if (m === null) break; t.push(p.uci(m)); p.go(m); } return t; };
      const tell = force => { const l = lines.filter(Boolean); if (!l.length || (!force && performance.now() - told < 110)) return; told = performance.now(); last = { depth, nodes, lines: l.map(x => ({ score: x.score, mate: x.mate, moves: read(x.pv) })).filter(x => x.moves.length) }; if (last.lines.length) onInfo(last); };
      this.heard = s => {
        if (s.startsWith("bestmove")) { this.heard = null; this.busy = false; tell(true); end(this.lost ? null : { ...(last || { depth: 0, lines: [] }), done: true }); return; }
        if (!s.startsWith("info ") || !s.includes(" pv ") || /(lower|upper)bound/.test(s)) return; const t = s.split(" "), of = k => t[t.indexOf(k) + 1], k = t.includes("multipv") ? +of("multipv") : 1, d = +of("depth"), at = t.indexOf("score");
        if (k === 1 && d > depth) { depth = d; } nodes = +of("nodes") || nodes; const mate = t[at + 1] === "mate" ? +t[at + 2] : null; lines[k - 1] = { score: mate === null ? +t[at + 2] : (mate > 0 ? 1 : -1) * (30000 - Math.abs(mate)), mate, pv: t.slice(t.indexOf("pv") + 1) }; if (k === Math.min(want, root.moves().length)) tell(false);
      };
      if (this.multi !== want) { this.multi = want; this.say(`setoption name MultiPV value ${want}`); }
      this.say(`position fen ${E.start(q.v, q.fen).fen()}${q.moves && q.moves.length ? " moves " + this.turned(q) : ""}`); this.say(`go ${q.depth ? `depth ${q.depth} ` : ""}movetime ${Math.round(q.ms || 1000)}`);
    }
    turned(q) { if (q.v === "chess960") return q.moves.join(" "); const p = E.start(q.v, q.fen); return q.moves.map(u => { const f = "abcdefgh".indexOf(u[0]) + (+u[1] - 1) * 8, king = (p.b[f] & 15) === 6 && Math.abs(u.charCodeAt(0) - u.charCodeAt(2)) > 1, x = king ? u.slice(0, 2) + (u[2] > u[0] ? "h" : "a") + u[1] : u; p.play(u); return x; }).join(" "); }
    stop() { if (this.busy) this.say("stop"); }
    close() { this.lost = true; this.w.terminate(); if (this.heard) { const f = this.heard; this.heard = null; f("bestmove 0000"); } }
  }

  const Brain = {
    engines: {}, url: "/play/f/vengine.js", idle: [], ws: null, asks: new Map(), n: 0,
    fish: null, tank: [], onready: null,                   // fish: { js, wasm }, where the web site keeps Stockfish
    /** Does Stockfish in this browser play this variant? */
    swims(v) { return !!this.fish && !this.sunk && !this.engines[v] && ["standard", "chess960", "nocastle", "blindfold"].includes(v); },
    strong(v) { return !!this.engines[v] || (this.swims(v) && this.tank.some(f => f.ready)); },
    name(v) { return this.engines[v] || (this.strong(v) ? "Stockfish 19" : "Tabula engine"); },
    /** How many positions of this variant can be thought about at the same time. */
    hands(v) { const n = navigator.hardwareConcurrency || 2, phone = matchMedia("(pointer: coarse)").matches; return this.engines[v] ? 1 : Math.max(1, Math.min(phone ? 2 : this.swims(v) ? 3 : 6, n - 1)); },
    launch() { const f = new Fish(this.fish); this.tank.push(f); f.up.then(() => { if (this.onready) this.onready(); }, () => { this.tank = this.tank.filter(x => x !== f); this.sunk = !this.tank.length; }); return f; },
    /** Before a review: as many engines as it wants, loaded. (When Stockfish can't be loaded, the page's own engine takes over.) */
    async crew(v, n) { if (!this.swims(v)) return; try { await (this.tank[0] || this.launch()).up; while (this.tank.length < n) this.launch(); await Promise.all(this.tank.map(f => f.up)); } catch (e) { /* see launch() */ } },
    /** Is there room for a short look at another position beside the search that is running? */
    room(v) {
      if (this.engines[v]) return false; if (!this.swims(v)) return this.hands(v) > 1; if (this.tank.some(f => f.ready && !f.busy && !f.lost)) return true;
      if (this.tank.length === 1 && this.hands(v) > 2) this.launch(); return false;                    // (a second Stockfish is on its way: until it is there, the first one takes a break)
    },
    rest() { const keep = this.tank.filter(f => f.busy || f === this.tank[0]); this.tank.filter(f => !keep.includes(f)).forEach(f => f.close()); this.tank = keep; },
    worker() { return this.idle.pop() || new Worker(this.url); },
    /** Think about a position. onInfo({ depth, nodes, lines: [{ score, mate, moves }], done, over }) with scores for the side to move.
        Returns { stop(), done: Promise(last info) }. With mines on the board, or only some first moves allowed, vengine.js answers:
        Stockfish has never heard of a mine. */
    think(q, onInfo = () => {}) {
      const id = ++this.n; let last = null, over = false, w = null, swim = null, finish;
      const done = new Promise(r => (finish = r)), end = x => { if (over) return; over = true; if (w) { w.onmessage = null; if (w._busy) w.terminate(); else if (this.idle.length < 6) this.idle.push(w); else w.terminate(); w = null; } if (swim) { swim.stop(); swim = null; } this.asks.delete(id); finish(x || last); };
      const hear = m => { if (over) return; if (m.error) { console.warn("analysis:", m.error); end(null); return; } if (m.lines) last = m; if (m.lines || m.over) onInfo(m); if (m.done) { if (w) w._busy = false; end(m); } };
      const here = () => { if (over) return; w = this.worker(); w._busy = true; w.onmessage = e => { if (e.data.id === id) hear(e.data); }; w.onerror = () => end(null); w.postMessage({ do: "analyse", id, v: q.v, fen: q.fen, moves: q.moves, ms: q.ms, depth: q.depth, lines: q.lines || 1, mines: q.mines, only: q.only }); };
      if (this.engines[q.v] && !q.here && !q.mines && !q.only) {
        // (an answer that never comes, from an engine that has stopped or is busy elsewhere, must not hold up a review)
        const late = setTimeout(() => { if (over || w) return; if (last) end(last); else { this.asks.delete(id); here(); } }, (q.ms || 1000) + 12000); done.then(() => clearTimeout(late));
        this.asks.set(id, m => { if (m.none) { here(); return; } hear(m); });
        this.socket().then(s => { if (!over) s.send(JSON.stringify({ id, v: q.v, fen: q.fen || null, moves: q.moves, ms: q.ms, lines: q.lines || 1 })); }, here);
      } else if (this.swims(q.v) && !q.here && !q.mines && !q.only) {
        const f = this.tank.find(x => x.ready && !x.busy && !x.lost); if (!this.tank.some(x => !x.lost)) this.launch();
        if (f) { swim = f; const p = E.start(q.v, q.fen); let e = null; try { for (const u of q.moves || []) p.play(u); e = p.over(); } catch (x) { e = null; } if (e) { swim = null; hear({ over: e, lines: [], depth: 0, done: true }); } else f.go(q, m => { if (swim === f) hear(m); }, m => { if (swim !== f) return; swim = null; if (m) hear(m); else here(); }); } else here();
      } else here();
      return { stop: () => { if (over) return; if (!w && !swim && this.ws && this.ws.readyState === 1 && this.asks.has(id)) this.ws.send(JSON.stringify({ stop: true, id: 0 })); end(last); }, done };
    },
    socket() {
      if (this.ws && this.ws.readyState === 1) return Promise.resolve(this.ws);
      if (this.opening) return this.opening;
      return (this.opening = new Promise((ok, no) => {
        const s = new WebSocket(`${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/play/think`);
        s.onopen = () => { this.ws = s; this.opening = null; ok(s); };
        s.onmessage = e => { const m = JSON.parse(e.data), f = this.asks.get(m.id); if (f) f(m); };
        s.onclose = s.onerror = () => { this.ws = null; this.opening = null; no(new Error("closed")); const w = [...this.asks.values()]; this.asks.clear(); w.forEach(f => f({ none: true })); };
      }));
    },
  };

  // ================================================================ the numbers
  const win = (cp, mate) => (mate != null && mate !== 0 ? (mate > 0 ? 100 : 0) : 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * Math.max(-1000, Math.min(1000, cp)))) - 1));
  const text = (cp, mate) => (mate == null && Math.abs(cp) < 5 ? "0.0" : mate != null ? (mate === 0 ? "#" : (mate > 0 ? "+" : "\u2212") + "M" + Math.abs(mate)) : (cp > 0 ? "+" : cp < 0 ? "\u2212" : "") + (Math.abs(cp) / 100).toFixed(Math.abs(cp) >= 1000 ? 0 : 1));
  const KIND = {
    brilliant: ["Brilliant", "!!", "#17B3A6"], great: ["Great move", "!", "#4E9BE6"], best: ["Best", "\u2605", "#5FBF77"], excellent: ["Excellent", "\u2713", "#79C98A"], good: ["Good", "\u2713", "#8FA79A"], forced: ["Forced", "\u25A1", "#7C889C"],
    inaccuracy: ["Inaccuracy", "?!", "#E9B949"], mistake: ["Mistake", "?", "#EE8A4A"], miss: ["Missed chance", "\u2715", "#E46F8A"], blunder: ["Blunder", "??", "#E5535B"],
  };
  const BAD = ["inaccuracy", "mistake", "miss", "blunder"], SHOW = ["brilliant", "great", ...BAD];
  /** One position's verdict, from White's side: { cp, mate, win, best, second } */
  function white(info, turn) {
    const s = turn === "w" ? 1 : -1;
    if (info && info.over) { const w = info.over.winner; return { cp: w ? (w === "w" ? 9999 : -9999) : 0, mate: null, win: w ? (w === "w" ? 100 : 0) : 50, end: true, lines: [] }; }
    if (!info || !info.lines || !info.lines.length) return null;
    const l = info.lines[0], b = info.lines[1], m = l.mate == null ? null : l.mate * s;
    return { cp: l.score * s, mate: m, win: win(l.score * s, m), best: l.moves[0], line: l, second: b ? win(b.score * s, b.mate == null ? null : b.mate * s) : null, depth: info.depth, lines: info.lines };
  }
  // ------------------------------------------------ what a move gives up (the rule of engine/brilliant.py): a piece at least, and newly
  const worth = p => { const v = p.t.val; return c => Math.round(v[c & 15] / 100); }, isKing = c => (c & 15) === 6;
  /** The most the side to move can win with one capture, counting a recapture (pieces only, not pawns). */
  function exposed(p) {
    let most = 0; const val = worth(p); for (const m of p.moves()) {
      const to = m >> 6 & 63, k = m >> 16 & 7, o = p.b[to]; if (!o || k === 3 || isKing(o) || o >> 4 === p.turn || val(o) < 3) continue; const by = p.b[m & 63], q = p.copy().go(m), back = q.moves().some(x => (x >> 6 & 63) === to && (x >> 16 & 7) !== 3); most = Math.max(most, back ? val(o) - (isKing(by) ? 0 : val(by)) : val(o)); }
    return most;
  }
  function gives(p, u) {
    const m = p.read(u); if (m === null) return 0; const val = worth(p), k = m >> 16 & 7, to = m >> 6 & 63, o = k === 3 ? 0 : p.b[to], got = k === 2 ? 1 : o ? val(o) : 0, by = p.b[m & 63]; if (k === 4 || isKing(by) || u[1] === "@") return 0;
    const q = p.copy().go(m), lost = exposed(q); if (lost - got < 2 || got || q.check(q.turn)) return lost - got;
    if (!p.check(p.turn)) { const n = p.copy(); n.pass(); if (exposed(n) >= lost) return 0; } return lost;              // (it hung before: nothing new is given up)
  }
  const material = v => v.secret || !v.anti && !v.atomic && !v.free && !v.racing && !v.horde;       // (elsewhere a piece less says little)
  /** `more`: { pos: the position before, prev: the label of the move before }, for the brilliant ones and the missed chances. */
  function judge(before, after, played, color, choices, more = {}) {
    const p = v => (color === "w" ? v : 100 - v), had = p(before.win), has = p(after.win), loss = Math.max(0, had - has), best = (before.best && same(before.best, played)) || (after.end && has === 100);
    if (choices === 1) return { kind: "forced", loss: 0 };
    if ((best || loss < 2) && more.pos && material(more.pos.v) && had <= 93 && has >= 50 && gives(more.pos, played) >= 2) return { kind: "brilliant", loss: 0 };
    if (best) return { kind: before.second != null && had - p(before.second) >= 20 && had > 25 ? "great" : "best", loss: 0 };
    const kind = loss < 2 ? "excellent" : loss < 5 ? "good" : loss < 10 ? "inaccuracy" : loss < 20 ? "mistake" : "blunder";
    if (BAD.includes(kind) && more.prev && more.prev.loss >= 10 && has >= 35 && loss >= Math.max(5, 0.5 * more.prev.loss)) return { kind: "miss", loss };
    return { kind, loss };
  }
  const same = (a, b) => a === b || (a.includes(",") !== b.includes(",") && a.split(",")[0] === b.split(",")[0]);      // (Double Agent: a move after a right accusation is still that move)
  const said = s => window.PlayAgents.text(s);             // (a move as it is written; Double Agent has small pictures in it)
  /** Accuracy, by the published method the main review uses: a mean weighted by how sharp the game was, and a harmonic mean. */
  function accuracy(wins, colors) {
    const N = colors.length, acc = []; if (!N) return { w: null, b: null };
    for (let i = 0; i < N; i++) { const p = v => (colors[i] === "w" ? v : 100 - v), d = p(wins[i]) - p(wins[i + 1]); acc.push(d <= 0 ? 100 : Math.max(0, Math.min(100, 103.1668100711649 * Math.exp(-0.04354415386753951 * d) - 3.166924740191411 + 1))); }
    const k = Math.max(2, Math.min(8, Math.floor(N / 10))), W = []; for (let i = 0; i < k - 2; i++) W.push(wins.slice(0, k)); for (let i = 0; i + k <= wins.length; i++) W.push(wins.slice(i, i + k));
    const sd = a => { const m = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length); }, wt = i => Math.max(0.5, Math.min(12, sd(W[Math.min(i, W.length - 1)] || [50])));
    const side = c => { const I = colors.map((x, i) => (x === c ? i : -1)).filter(i => i >= 0); if (!I.length) return null; let sw = 0, sa = 0; for (const i of I) { sw += wt(i); sa += wt(i) * acc[i]; } return (sa / sw + I.length / I.reduce((x, i) => x + 1 / Math.max(acc[i], 1), 0)) / 2; };
    return { w: side("w"), b: side("b") };
  }

  // ================================================================ the analysis board
  const TABS = '<div class="tabs cr-tabs" id="crTab"><button data-tab="moves">Moves</button><button data-tab="report">Report</button></div>';
  class Analysis {
    /** o: { board, side (element), bar (element), variant, start, moves, sans, players, result, you, settings, sound, onBack, title } */
    constructor(o) {
      this.o = o; this.v = o.variant; this.start = o.start || undefined; this.bd = o.board; this.S = o.settings;
      this.pos = [E.start(this.v, this.start)]; this.moves = []; this.sans = [];
      for (const u of o.moves || []) this.push(u);
      this.game = this.moves.length; this.branch = null; this.at = 0; this.on = true; this.info = null; this.job = null; this.evals = []; this.labels = []; this.acc = null; this.running = false;
      this.deep = null; this.hold = false; this.turnNo = 0; this.marks = new Map(); this.keep = new Map(); this.tried = new Set(); this.aside = null; this.idle = false; this.shell(); this.go(o.at ?? this.game, false);
      Brain.onready = () => { if (!this.gone && Brain.swims(this.v) && !this.running) { this.halt(); this.think(); } };
      if (o.review && this.game) this.review();
    }
    push(u) { const p = this.pos[this.moves.length], q = p.copy(); this.sans[this.moves.length] = p.san(u); q.play(u); this.moves.push(u); this.pos[this.moves.length] = q; }
    // where we are: on the game (at), or on a line of your own that left it (branch: { from, moves, sans, pos, at })
    here() { const b = this.branch; return b && b.at > 0 ? b.pos[b.at] : this.pos[b ? b.from : this.at]; }
    path() { const b = this.branch; return b ? [...this.moves.slice(0, b.from), ...b.moves.slice(0, b.at)] : this.moves.slice(0, this.at); }
    turn() { return this.here().turn ? "b" : "w"; }

    shell() {
      const o = this.o, GU = window.Guide.of(this.v);
      o.side.innerHTML = `<div class="an-head"><span class="em">${GU.emblem}</span><div><b>${esc(o.title || "Analysis")}</b><small id="anEng"></small></div><button class="tgl on" id="anOn" title="Engine on or off" aria-label="Engine on or off"><i></i></button></div>
        <div class="an-lines" id="anLines"></div>
        <div class="an-hands" id="anHands"></div>${this.game ? TABS : ""}
        <div class="an-rep" id="anRep"></div>
        <div class="an-moves" id="anMoves"></div>
        <div class="an-note" id="anNote"></div>
        <div class="an-nav"><button data-nav="0" title="To the start" aria-label="To the start"><svg viewBox="0 0 24 24"><path d="M6 5v14M18 6l-8 6 8 6"/></svg></button><button data-nav="-1" title="Back (left arrow)" aria-label="Back"><svg viewBox="0 0 24 24"><path d="m15 6-7 6 7 6"/></svg></button><button data-nav="1" title="Forward (right arrow)" aria-label="Forward"><svg viewBox="0 0 24 24"><path d="m9 6 7 6-7 6"/></svg></button><button data-nav="9" title="To the end" aria-label="To the end"><svg viewBox="0 0 24 24"><path d="M18 5v14M6 6l8 6-8 6"/></svg></button><button data-do="flip" title="Turn the board (F)" aria-label="Turn the board"><svg viewBox="0 0 24 24"><path d="M7 4v14M4 15l3 3 3-3M17 20V6M14 9l3-3 3 3"/></svg></button></div>
        <div class="an-acts">${o.onBack ? `<button class="btn" data-do="back">${esc(o.backText || "Back")}</button>` : ""}<button class="btn" data-do="copy">Copy</button>${this.game ? "" : '<button class="btn" data-do="setup">Position</button><button class="btn" data-do="clear">Start again</button>'}</div>`;
      this.$ = q => o.side.querySelector(q); this.tab("moves");
      o.side.onclick = e => this.click(e);
      this.$("#anHands").onpointerdown = e => { const d = e.target.closest("[data-drop]"); if (!d || d.disabled) return; e.preventDefault(); if (d.classList.contains("sel")) { this.bd.clear(); d.classList.remove("sel"); return; } this.bd.take(d.dataset.drop, e, d); };      // Crazyhouse: drops
      this.bd.on.hand = l => this.$("#anHands").querySelectorAll("[data-drop]").forEach(b => b.classList.toggle("sel", b.dataset.drop === l && !b.parentNode.classList.contains("off")));
      this.bd.on.move = u => this.play(u); this.bd.on.pre = null; this.bd.look.sideways = !!E.VARS[this.v].side; this.bd.look.eatsOwn = !!E.VARS[this.v].own; this.bd.setPre(null);
    }
    /** The moves, or what the review says about the whole game. Until you choose, the report shows as long as you look at the end, and the moves when you step through them. */
    tab(t, chosen = false) { this.show = t; if (chosen) this.chose = true; const T = this.$("#crTab"); this.o.side.classList.toggle("report", !!T && t === "report"); if (T) T.querySelectorAll("button").forEach(b => b.classList.toggle("on", b.dataset.tab === t)); }
    click(e) {
      const tb = e.target.closest("[data-tab]"); if (tb) { this.tab(tb.dataset.tab, true); this.paintMoves(); return; } const n = e.target.closest("[data-nav]"), d = e.target.closest("[data-do]"), m = e.target.closest("[data-ply]"), l = e.target.closest("[data-line]"), b = e.target.closest("[data-br]");
      if (e.target.closest("#anOn")) { this.on = !this.on; this.$("#anOn").classList.toggle("on", this.on); if (this.on) this.think(); else { this.halt(); this.info = null; this.paintLines(); this.bd.arrows([]); this.paintBar(); this.badge(); } return; }
      const c = e.target.closest("[data-kind]"); if (c) { this.jump(c.dataset.kind, c.dataset.side); return; }
      if (n) { const k = +n.dataset.nav; this.step(k === 0 ? -999 : k === 9 ? 999 : k); return; }
      if (m) { this.branch = null; this.go(+m.dataset.ply); return; }
      if (b) { this.branch.at = +b.dataset.br; this.shown(); return; }
      if (l) { const x = this.info && this.info.lines[+l.dataset.line]; if (x) this.play(x.moves[0]); return; }
      if (!d) return; const k = d.dataset.do;
      if (k === "flip") { this.bd.turnTo(!this.bd.flipped); this.paintBar(); this.paintHands(this.here().view()); }
      if (k === "back") this.o.onBack();
      if (k === "game") { const f = this.branch.from; this.branch = null; this.go(f); }
      if (k === "review") this.review();
      if (k === "copy") this.o.onCopy(this);
      if (k === "setup") this.o.onSetup(this);
      if (k === "clear") this.reset(undefined);
    }
    reset(fen) { this.halt(); this.start = fen; this.pos = [E.start(this.v, fen)]; this.moves = []; this.sans = []; this.branch = null; this.keep = new Map(); this.marks.clear(); this.tried.clear(); this.go(0, false); }
    /** To the next move of the game with this label. */
    jump(kind, c) { const N = this.game; for (let k = 1; k <= N; k++) { const i = (this.at - 1 + k + N) % N; if (this.labels[i] && this.labels[i].kind === kind && this.color(i) === c) { this.branch = null; this.go(i + 1); return; } } }
    step(k) {
      const b = this.branch;
      if (b) { const t = b.at + k; if (t <= 0) { const f = b.from; if (k < -1) { this.branch = null; this.go(0); } else { b.at = 0; this.branch = null; this.go(f); } } else { b.at = Math.min(b.moves.length, t); this.shown(k === 1); } return; }
      this.go(Math.max(0, Math.min(this.moves.length, this.at + k)), true, k === 1);
    }
    go(ply, animate = true, forward = false) { if (ply !== this.at && !this.chose && this.show === "report") this.tab("moves"); this.at = ply; this.shown(forward, animate); }
    /** Play a move from here: along the game when it is the game's own, otherwise a line of your own. */
    play(u) {
      const p = this.here(), full = p.v.duck && !u.includes(",") ? null : u;
      if (!full) {                                         // Duck Chess: then the duck
        const q = p.copy(), m = q.read(u + "," + q.duckSquares(u)[0]); if (m === null) return; q.make(m & 0xFFFFF); const v = q.view(); v.duck = p.duck >= 0 ? E.name(p.duck) : null; v.last = [u.slice(0, 2), u.slice(2, 4)]; this.bd.show(v); 
        this.bd.placeDuck(u, p.duckSquares(u), s => this.play(u + "," + s), () => this.shown(false)); this.o.say("Now place the duck."); return;
      }
      if (p.read(full) === null) { this.shown(false); return; }
      const b = this.branch;
      if (!b && !this.game && this.at === this.moves.length) { this.push(full); this.at++; this.shown(true); return; }        // a free board: your moves are the game
      if (!b && this.moves[this.at] === full) { this.go(this.at + 1, true, true); return; }
      const base = b || { from: this.at, moves: [], sans: [], pos: [this.pos[this.at]], at: 0 };
      if (base.moves[base.at] !== full) { base.moves.length = base.sans.length = base.at; base.pos.length = base.at + 1; base.sans.push(p.san(full)); base.moves.push(full); base.pos.push(p.copy().play(full)); }
      base.at++; this.branch = base; this.shown(true);
    }
    shown(forward = false, animate = true) {
      const p = this.here(), v = p.view(), b = this.branch, over = p.over(), san = b ? b.sans[b.at - 1] : this.sans[this.at - 1]; v.hill = !!p.v.hill; v.race = !!p.v.racing;
      this.bd.endDuck(); this.bd.show(v, { animate, blast: forward && p.v.atomic && /x/.test(san || "") && v.last ? v.last[1] : null });
      if (forward && san) this.o.sound(san, v, this.bd);
      this.bd.allow(over ? "none" : "move", p.legal(), v.turn); if (this.hold && !b) { this.hold = false; if (this.free) this.free(); }
      const had = this.keep.get(this.path().join(" ")); this.info = over ? { over, lines: [] } : this.on && had ? had : null; this.bd.arrows([]); this.badge(true); this.paintMoves(); this.paintRep(); this.paintLines(); this.paintBar(); this.paintHands(v); if (this.info && !over) this.paintArrows();
      clearTimeout(this.soon); this.halt(); this.soon = setTimeout(() => this.think(), forward ? 60 : 140);
      if (this.o.onShown) this.o.onShown(this);
    }
    paintHands(v) {
      const h = this.$("#anHands"), M = window.PlayBoard.man, order = this.bd.flipped ? ["w", "b"] : ["b", "w"];
      if (this.here().v.secret) { h.innerHTML = window.PlayDrawbacks.panel(this.here(), !this.game); h.querySelectorAll("select").forEach(s => (s.onchange = () => this.reset(window.PlayDrawbacks.withOne(this.pos[0].fen(), +s.dataset.side, s.value)))); return; }
      if (this.here().v.agent) { const A = window.PlayAgents; h.innerHTML = A.panel(this.here(), !this.game); h.querySelectorAll("select").forEach(s => (s.onchange = () => this.reset(A.withOne(this.pos[0].fen(), +s.dataset.side, s.value)))); h.querySelectorAll("[data-turn]").forEach(b => (b.onclick = () => this.play(b.dataset.turn))); return; }
      h.innerHTML = v.pockets ? order.map(c => `<div class="hand ${v.turn === c ? "" : "off"}">${["P", "N", "B", "R", "Q"].map(l => { const n = v.pockets[c][l] || 0; return `<button data-drop="${l}" ${n ? "" : "disabled"} aria-label="${l}, ${n} in hand">${M(c + l)}${n > 1 ? `<b>${n}</b>` : ""}</button>`; }).join("")}</div>`).join("")
        : v.checks ? `<p class="an-checks">Checks given: White ${v.checks.w}, Black ${v.checks.b}</p>` : "";
    }
    halt() { this.turnNo++; this.idle = false; clearTimeout(this.fillT); if (this.job) { this.job.stop(); this.job = null; } if (this.aside && Brain.engines[this.v]) { this.tried.delete(this.aside.key); this.aside.off = true; this.aside.stop(); this.aside = null; } }
    /** Remember what the engine found about the position after these moves, unless something deeper is known. */
    learn(key, x) { if (!x || (!x.over && !(x.lines && x.lines.length))) return; const o = this.keep.get(key); if (o && !x.over && (o.over || (o.depth || 0) > (x.depth || 0) || ((o.depth || 0) === (x.depth || 0) && o.lines.length > x.lines.length))) return; if (this.keep.size > 1500) this.keep.clear(); this.keep.set(key, x); }
    enough(x) { return !!x && (!!x.over || (x.depth || 0) >= (Brain.strong(this.v) ? 10 : this.v === "duck" ? 3 : 5) || !!x.done); }
    /** The move that led here: { from, to (positions), u, before, key (what `keep` calls the two), i (its place in the game) }. */
    lately() { const b = this.branch, P = this.path(); if (!P.length) return null; return { from: b ? b.pos[b.at - 1] : this.pos[this.at - 1], to: this.here(), u: P[P.length - 1], before: P.slice(0, -1).join(" "), key: P.join(" "), i: b ? -1 : this.at - 1 }; }
    /** The label of the move that led here: the review's, or one from what the engine has found before and after it, better with every depth. */
    label(l = this.lately()) {
      if (!l) return null; if (l.i >= 0 && this.labels[l.i]) return this.labels[l.i]; const x = this.keep.get(l.before), end = l.to.over(), y = end ? { over: end } : this.keep.get(l.key); if (!this.enough(x) || !this.enough(y)) return this.marks.get(l.key) || null;
      const t = l.from.turn ? "b" : "w", a = white(x, t), z = white(y, t === "w" ? "b" : "w"); if (!a || !z) return null; const k = judge(a, z, l.u, t, l.from.legal().length, { pos: l.from, prev: this.marks.get(l.before) }); k.best = a.best; this.marks.set(l.key, k); return k;
    }
    /** The mark in the corner of the square, the note below the lines, and the list. */
    badge(fresh = false) {
      const l = this.lately(), k = this.label(l), v = this.bd.view, was = this.shows, now = k ? k.kind + (k.best || "") : ""; this.shows = now; if (!fresh && was === now) return;
      const on = k && v && v.last && this.S.labels !== false; let at = on ? v.last[1] : null; if (on && l && !this.bd.code(at)) { const c = l.from.turn, s = l.to.kings[c]; if (l.from.v.c960 && l.u.slice(2, 4) === at && s >= 0 && l.from.b[l.from.kings[c]] && l.u.slice(0, 2) === E.name(l.from.kings[c])) at = E.name(s); }        // (castling in Chess960: beside the king)
      this.bd.label(at, k && k.kind, k && KIND[k.kind][1]); this.paintNote(l, k); if (!fresh) this.paintMoves();
    }
    think() {
      if (!this.on || this.running || this.gone) return; const p = this.here(); if (p.over()) return; const path = this.path(), key = path.join(" "), one = !!Brain.engines[this.v];
      if (this.deep && one) { if (!this.branch) return; this.hold = true; if (this.rev) this.rev.stop(); }                  // (one engine for everything: the deep look waits while you try something)
      const me = ++this.turnNo, mine = () => me === this.turnNo && !this.gone, had = this.keep.get(key);
      const main = this.main = () => { this.idle = false; const j = this.job = Brain.think({ v: this.v, fen: this.start, moves: path, ms: 1000 * (this.S.anaTime || 20), lines: this.S.lines || 3 }, x => {
        if (!mine()) return; const had = this.keep.get(key), deeper = !had || had.over || x.depth >= had.depth || (x.depth >= had.depth - 2 && x.lines.length > had.lines.length); if (deeper) { this.info = x; this.paintSoon(); } this.learn(key, x); this.badge();
      }); j.done.then(() => { if (this.job === j && mine()) this.idle = true; }); this.later(me, one ? 1500 : 500); };
      // the position before the last move was never looked at: a short look first, so that the move gets its label
      const before = path.slice(0, -1); if (path.length && this.S.labels !== false && !this.label() && !this.enough(this.keep.get(before.join(" ")))) { this.job = Brain.think({ v: this.v, fen: this.start, moves: before, ms: one ? 350 : 700, lines: 2 }); this.job.done.then(x => { if (!mine()) return; if (x) this.learn(before.join(" "), { ...x, done: true }); main(); }); } else main();
    }

    // ------------------------------------------------ moves that went by too quickly for a label
    /** The whole line on the board: the game, or the moves of your own from where they left it. */
    line() { const b = this.branch; return b ? [...this.moves.slice(0, b.from), ...b.moves] : this.moves; }
    posAt(j) { const b = this.branch; return b && j > b.from ? b.pos[j - b.from] : this.pos[j]; }
    stepAt(k, L = this.line()) { return { from: this.posAt(k - 1), to: this.posAt(k), u: L[k - 1], before: L.slice(0, k - 1).join(" "), key: L.slice(0, k).join(" "), i: this.branch && k > this.branch.from ? -1 : k - 1 }; }
    /** The next position that must be looked at for a missing label: around the move on the board first, then the ones behind it, then those ahead. */
    gap() {
      const L = this.line(), here = this.path().length, far = Brain.hands(this.v) > 2 || Brain.engines[this.v] ? 400 : 16, order = []; for (let k = here; k >= 1 && k > here - far; k--) order.push(k); for (let k = here + 1; k <= L.length && k <= here + far; k++) order.push(k);
      for (const k of order) {
        const s = this.stepAt(k, L); if (this.marks.has(s.key) || (s.i >= 0 && this.labels[s.i])) continue;
        for (const [key, p, j] of [[s.key, s.to, k], [s.before, s.from, k - 1]]) if (j !== here && !this.tried.has(key) && !this.enough(this.keep.get(key)) && !p.over()) return { key, moves: L.slice(0, j) };
        if (this.label(s)) this.news = true;                                                       // (both sides of it are known by now)
      }
      return null;
    }
    later(me, ms) { clearTimeout(this.fillT); this.fillT = setTimeout(() => this.fill(me), ms); }
    /** One look at a time: beside the main search where there is room for a second engine, otherwise in a short break of it. */
    async fill(me) {
      const off = () => this.gone || me !== this.turnNo || !this.on || this.running || !!this.deep; if (off() || this.aside || this.S.labels === false || this.S.fillIn === false) return;
      const g = this.gap(), told = () => { this.news = false; this.badge(); this.paintMoves(); }; if (!g) { if (this.news) told(); return; } const one = !!Brain.engines[this.v];
      const look = () => Object.assign(Brain.think({ v: this.v, fen: this.start, moves: g.moves, ms: one ? 300 : 600, lines: 2 }), { key: g.key }), done = x => { if (x) this.learn(g.key, { ...x, done: true }); told(); };
      if (this.idle || Brain.room(this.v)) { this.tried.add(g.key); const a = this.aside = look(), keep = this.keep, x = await a.done; if (this.aside === a) this.aside = null; if (this.gone || a.off || keep !== this.keep) return; done(x); if (me === this.turnNo) this.later(me, 100); else if (!this.running && !this.deep) this.later(this.turnNo, 900); return; }
      if (!this.enough(this.keep.get(this.path().join(" "))) || !this.job) { this.later(me, 700); return; }
      this.tried.add(g.key); this.job.stop(); const a = this.job = look(), x = await a.done; if (off()) { if (!this.gone) this.tried.delete(g.key); return; } done(x); this.main(); this.later(me, 2400);
    }
    // ------------------------------------------------ painting
    lines() { return (this.info && this.info.lines) || []; }
    /** What the engine says, at most ten times a second: it says it far more often than anyone can read. */
    paintSoon() {
      const paint = () => { this.wait = 0; this.painted = performance.now(); if (!this.gone && this.info) { this.paintLines(); this.paintBar(); this.paintArrows(); } }, left = 100 - (performance.now() - (this.painted || 0));
      if (this.wait) return; if (left <= 0) paint(); else this.wait = setTimeout(paint, left);
    }
    paintLines() {
      const L = this.lines(), t = this.turn() === "w" ? 1 : -1, p = this.here(), over = this.info && this.info.over; this.$("#anEng").textContent = this.on ? `${Brain.name(this.v)}${this.info && this.info.depth ? `, depth ${this.info.depth}` : ""}` : "Engine off";
      if (over) { this.$("#anLines").innerHTML = `<div class="ln end">${over.winner ? (over.winner === "w" ? "White" : "Black") + " wins: " : "Draw: "}${esc(over.why)}</div>`; return; }
      const want = this.S.lines || 3, h = [];
      for (let i = 0; i < want; i++) {
        const l = L[i]; if (!l) { h.push(`<div class="ln off"><b>\u2026</b><span></span></div>`); continue; }
        const q = p.copy(), out = []; let n = q.full, w = q.turn === 0; for (const u of l.moves.slice(0, 10)) { const m = q.read(u); if (m === null) break; const s = q.san(m); out.push(`${w ? `<em>${n}.</em>` : out.length ? "" : `<em>${n}\u2026</em>`}${said(s)}`); q.go(m); if (!w) n++; w = !w; }
        const s = l.score * t, mt = l.mate == null ? null : l.mate * t; h.push(`<button class="ln" data-line="${i}"><b class="${(mt != null ? mt > 0 : s >= 0) ? "w" : "b"}">${text(s, mt)}</b><span>${out.join(" ")}</span></button>`);
      }
      this.$("#anLines").innerHTML = this.on ? h.join("") : "";
    }
    verdict() { const i = this.info || (!this.branch && this.evals[this.at] && this.evals[this.at].info); return i ? white(i, this.turn()) : !this.branch ? this.evals[this.at] : null; }
    paintBar() { const b = this.o.bar; if (!b) return; const v = this.verdict(), w = v ? v.win : 50; b.classList.toggle("flip", this.bd.flipped); b.querySelector("i").style.transform = `scaleY(${(w / 100).toFixed(4)})`; const n = b.querySelector("b"); n.textContent = v ? (v.end ? (v.win === 50 ? "\u00bd" : v.win > 50 ? "1\u20130" : "0\u20131") : text(v.cp, v.mate).replace(/^[+\u2212]/, "")) : ""; n.className = w >= 50 ? "w" : "b"; }
    paintArrows() {
      const L = this.lines(), t = this.turn(); if (this.S.arrows === false || !L.length) { this.bd.arrows([]); return; } const p0 = win(L[0].score, L[0].mate);
      this.bd.arrows(L.map((l, i) => ({ l, i, d: p0 - win(l.score, l.mate) })).filter(x => x.i === 0 || x.d < 6).slice(0, 3).reverse().map(({ l, i }) => { const [u, d] = l.moves[0].split(","); return u[1] === "@" ? { from: u.slice(0, 2), to: u.slice(2, 4), kind: i ? "alt" : "best", side: t } : { from: u.slice(0, 2), to: u.slice(2, 4), kind: i ? "alt" : "best", w: i ? 9 : 15, duck: i ? null : d }; }));
    }
    paintMoves() {
      const M = this.$("#anMoves"), b = this.branch, h = [], first = this.pos[0].turn ? 1 : 0; if (!this.moves.length && !b) { M.innerHTML = '<p class="hintline">Move the pieces: the engine follows.</p>'; return; }
      const keys = []; let key = ""; this.moves.forEach((u, i) => { key += (i ? " " : "") + u; keys.push(key); }); const tag = l => (l && SHOW.includes(l.kind) ? `<i style="--k:${KIND[l.kind][2]}" title="${KIND[l.kind][0]}">${KIND[l.kind][1]}</i>` : "");
      const cell = (i) => { const l = this.labels[i] || this.marks.get(keys[i]); return `<button data-ply="${i + 1}" class="${!b && this.at === i + 1 ? "cur" : ""}">${said(this.sans[i])}${tag(l)}</button>`; };
      const N = this.moves.length; let i = 0, n = this.pos[0].full; const side = () => (b ? `<div class="br"><span>${b.sans.map((s, k) => `<button data-br="${k + 1}" class="${b.at === k + 1 ? "cur" : ""}">${said(s)}${tag(this.marks.get([...this.moves.slice(0, b.from), ...b.moves.slice(0, k + 1)].join(" ")))}</button>`).join("")}</span><button class="btn small" data-do="game">Back to the game</button></div>` : "");
      if (b && b.from === 0) h.push(side());
      if (first && N) { h.push(`<div class="row"><span>${n}.</span><button disabled>\u2026</button>${cell(0)}</div>`); i = 1; n++; if (b && b.from === 1) h.push(side()); }
      for (; i < N; i += 2, n++) { h.push(`<div class="row"><span>${n}.</span>${cell(i)}${i + 1 < N ? cell(i + 1) : ""}</div>`); if (b && (b.from === i + 1 || b.from === i + 2)) h.push(side()); }
      M.innerHTML = h.join(""); const c = M.querySelector(".cur"); if (c) { const r = c.getBoundingClientRect(), R = M.getBoundingClientRect(); if (r.top < R.top + 30 || r.bottom > R.bottom - 10) M.scrollTop += r.top - R.top - R.height / 2; }
    }
    /** Drawback Chess: the piece that has just moved stands attacked, and only their drawback keeps it alive. */
    shelter(m) { try { return window.PlayDrawbacks.shelter(m.from.copy().play(m.u), m.u); } catch (e) { return ""; } }
    paintNote(m = this.lately(), l = this.label(m)) {
      const n = this.$("#anNote"); if (!l || !m) { n.innerHTML = ""; n.hidden = true; return; }
      const K = KIND[l.kind], e = m.i >= 0 && this.evals[m.i], to = (e && e.best) || l.best, bad = BAD.includes(l.kind), best = to && m.from.read(to) !== null ? m.from.san(to) : "", san = m.from.san(m.u);
      n.hidden = false; n.style.setProperty("--k", K[2]); n.innerHTML = `<i>${K[1]}</i><p><b>${said(san)}</b> ${{ brilliant: "is brilliant: it gives up material, and it works.", best: "is the best move.", great: "is the only move that holds everything together.", forced: "was the only legal move.", excellent: "is excellent.", good: "is good.", inaccuracy: "is an inaccuracy.", mistake: "is a mistake.", miss: "lets the chance go that the last move gave.", blunder: "is a blunder." }[l.kind]}${best && best !== san && !["brilliant", "best", "great", "forced"].includes(l.kind) && (bad || l.loss > 1) ? ` Best was <button data-do="game" class="bestwas">${said(best)}</button>.` : ""}${m.from.v.secret ? ` ${esc(this.shelter(m))}` : ""}</p>`;
      const w = n.querySelector(".bestwas"); if (w) w.onclick = ev => { ev.stopPropagation(); const b = this.branch; if (b && b.at > 1) { b.at--; b.moves.length = b.sans.length = b.at; b.pos.length = b.at + 1; } else { this.at = b ? b.from : m.i; this.branch = null; } this.play(to); };
    }
    paintRep() {
      const r = this.$("#anRep"); if (!this.game) { r.innerHTML = ""; return; }
      if (this.running) { r.innerHTML = `<div class="an-run"><span>Reviewing the game</span><div><i style="transform:scaleX(${(this.progress || 0).toFixed(3)})"></i></div></div>${this.graph()}`; this.graphOn(r); return; }
      if (!this.acc) { r.innerHTML = '<button class="btn gold wide" data-do="review">Review this game</button>'; return; }
      const P = this.o.players || { w: "White", b: "Black" }, C = ["brilliant", "great", "best", "excellent", "good", "inaccuracy", "mistake", "miss", "blunder"], cnt = c => k => this.labels.filter((l, i) => l && l.kind === k && this.color(i) === c).length, w = cnt("w"), b = cnt("b"), a = x => (x == null ? "\u2013" : x.toFixed(1));
      r.innerHTML = `<div class="an-acc"><div><small>${esc(P.w)}</small><b>${a(this.acc.w)}</b></div><span>Accuracy</span><div><small>${esc(P.b)}</small><b>${a(this.acc.b)}</b></div></div>${this.graph()}${this.deep ? `<div class="an-run slim"><span>A deeper look: ${this.deep.n} of ${this.deep.of}</span><div><i style="transform:scaleX(${(this.deep.n / this.deep.of).toFixed(3)})"></i></div></div>` : ""}<table class="an-cnt"><tr><th></th>${C.map(k => `<th title="${KIND[k][0]}"><i style="--k:${KIND[k][2]}">${KIND[k][1]}</i></th>`).join("")}</tr>${[["w", w, P.w], ["b", b, P.b]].map(([c, f, n]) => `<tr><td>${esc(n)}</td>${C.map(k => (f(k) ? `<td><button data-kind="${k}" data-side="${c}" title="${KIND[k][0]}: go to the next one">${f(k)}</button></td>` : `<td class="nil" title="${KIND[k][0]}">0</td>`)).join("")}</tr>`).join("")}</table>`; this.graphOn(r);
    }
    graph() {
      const N = this.game, E0 = this.evals, x = i => (N ? (i / N) * 300 : 0), y = v => 64 - v * 0.64; let top = "", dots = ""; for (let i = 0; i <= N; i++) { const e = E0[i]; if (!e) break; top += `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(e.win).toFixed(1)}`; const l = this.labels[i - 1]; if (l && ["mistake", "miss", "blunder", "great", "brilliant"].includes(l.kind)) dots += `<circle cx="${x(i).toFixed(1)}" cy="${y(e.win).toFixed(1)}" r="3" fill="${KIND[l.kind][2]}"/>`; }
      const n = E0.findIndex(e => !e), m = (n < 0 ? N : n - 1); return `<svg class="an-graph" viewBox="0 0 300 64" preserveAspectRatio="none">${top ? `<path class="a" d="${top}L${x(Math.max(0, m)).toFixed(1)} 64L0 64z"/><path class="l" d="${top}"/>` : ""}<path class="m" d="M0 32H300"/>${dots}<path class="c" d="M${x(this.branch ? this.branch.from : this.at).toFixed(1)} 0V64"/></svg>`;
    }
    graphOn(r) { const g = r.querySelector(".an-graph"); if (g) g.onpointerdown = e => { const f = q => { const b = g.getBoundingClientRect(); this.branch = null; const k = Math.max(0, Math.min(this.game, Math.round((q.clientX - b.left) / b.width * this.game))); if (k !== this.at) this.go(k, true, k === this.at + 1); }; f(e); const mv = q => f(q), up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); }; addEventListener("pointermove", mv); addEventListener("pointerup", up); }; }
    color(i) { return (i + (this.pos[0].turn ? 1 : 0)) % 2 ? "b" : "w"; }

    // ------------------------------------------------ the review: every position of the game, then a label for every move; and all of it again, deeper
    judged(k) { const a = this.evals[k - 1], b = this.evals[k]; if (!a || !b) return; this.labels[k - 1] = judge(a, b, this.moves[k - 1], this.color(k - 1), this.pos[k - 1].legal().length, { pos: this.pos[k - 1], prev: this.labels[k - 2] }); }
    async review() {
      if (this.running || this.deep) return; this.running = true; this.halt(); this.progress = 0; this.acc = null; this.labels = []; this.evals = []; if (!this.chose) this.tab("report"); this.paintRep(); const hands = Brain.hands(this.v); await Brain.crew(this.v, hands); if (!this.running) return;
      const N = this.game, ms = Brain.strong(this.v) ? 160 : 320; let next = 0, done = 0, drawn = 0;
      const got = new Array(N + 1);
      const work = async () => {
        while (this.running && next <= N) {
          const i = next++, p = this.pos[i], over = i === N && p.over();       // (a resignation or the clock ends a game, but says nothing about the position)
          const info = over ? { over } : await (this.rev = Brain.think({ v: this.v, fen: this.start, moves: this.moves.slice(0, i), ms, lines: 2 })).done;
          got[i] = white(info, p.turn ? "b" : "w"); if (got[i]) { got[i].info = info; this.learn(this.moves.slice(0, i).join(" "), info); } done++;
          while (got[this.evals.length]) { const k = this.evals.length; this.evals.push(got[k]); if (k) this.judged(k); }
          this.progress = done / (N + 1); if (performance.now() - drawn > 90 || done > N) { drawn = performance.now(); this.paintRep(); }
        }
      };
      await Promise.all(Array.from({ length: hands }, work)); const all = this.running && this.evals.length === N + 1; this.running = false; if (this.gone) return;
      if (all) { this.score(); if (this.o.onReviewed) this.o.onReviewed(this); if (+this.S.revDeep) this.deepen(hands); }
      this.shown(false, false);
    }
    score() { const N = this.game; this.acc = accuracy(this.evals.map(e => e.win), this.moves.slice(0, N).map((_, i) => this.color(i))); }
    /** The second look: every position again with much more time, the one on the board first, then those with a doubtful label. What it finds replaces the first look. */
    async deepen(hands) {
      const N = this.game, strong = Brain.strong(this.v), ms = [0, strong ? 800 : 1700, strong ? 3000 : 6000][+this.S.revDeep] || 800, odd = i => (this.labels[i - 1] && SHOW.includes(this.labels[i - 1].kind)) || (this.labels[i] && SHOW.includes(this.labels[i].kind));
      const left = Array.from({ length: N + 1 }, (_, i) => i).filter(i => !this.evals[i].end).sort((a, b) => odd(b) - odd(a) || a - b), D = (this.deep = { n: 0, of: left.length }); let drawn = 0;
      const work = async () => {
        while (this.deep === D && left.length) {
          if (this.hold) { await new Promise(r => (this.free = r)); continue; }
          const k = left.indexOf(this.at), i = left.splice(k >= 0 && !this.branch ? k : 0, 1)[0], info = await (this.rev = Brain.think({ v: this.v, fen: this.start, moves: this.moves.slice(0, i), ms, lines: 3 })).done;
          if (this.deep !== D) return; if (this.hold) { left.unshift(i); continue; } D.n++; const w = white(info, this.pos[i].turn ? "b" : "w");
          if (w && (w.depth || 0) >= (this.evals[i].depth || 0)) { w.info = info; this.evals[i] = w; this.learn(this.moves.slice(0, i).join(" "), info); if (i) this.judged(i); if (i < N) this.judged(i + 1); this.score(); if (this.at === i && !this.branch && one) { this.info = info; this.paintLines(); this.paintBar(); this.paintArrows(); } }
          if (performance.now() - drawn > 250 || !left.length) { drawn = performance.now(); this.paintRep(); this.badge(); this.paintMoves(); }
        }
      }, one = !!Brain.engines[this.v];
      await Promise.all(Array.from({ length: Math.max(1, one ? 1 : hands - 1) }, work)); if (this.deep !== D) return; this.deep = null; Brain.rest(); if (this.gone) return; this.badge(true); this.paintMoves(); this.paintRep(); if (one && !this.branch) this.think();
    }
    close() { this.gone = true; this.o.side.classList.remove("report"); this.running = false; this.deep = null; if (this.free) this.free(); clearTimeout(this.soon); this.halt(); if (this.aside) { this.aside.stop(); this.aside = null; } if (this.rev) this.rev.stop(); if (Brain.onready) Brain.onready = null; Brain.rest(); }
    /** The game as text: the variant, the start, the moves (and the position on the board, for pasting elsewhere). */
    asText() { const P = this.o.players || {}, L = []; let n = this.pos[0].full, w = !this.pos[0].turn, s = w || !this.moves.length ? "" : `${n}... `; this.sans.slice(0, this.moves.length).forEach(m => { s += (w ? `${n}. ` : "") + m + " "; if (!w) n++; w = !w; }); L.push(`[Variant "${window.Guide.of(this.v).name}"]`); if (P.w) L.push(`[White "${P.w}"]`, `[Black "${P.b}"]`); if (this.start) L.push(`[FEN "${this.start}"]`); if (this.o.result) L.push(`[Result "${this.o.result.winner === "w" ? "1-0" : this.o.result.winner === "b" ? "0-1" : "1/2-1/2"}"]`); return L.join("\n") + "\n\n" + s.trim(); }
  }
  return { Brain, Analysis, TABS, win, text, KIND, BAD, SHOW, white, judge, gives, accuracy };
})();
