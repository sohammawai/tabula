/* Stockfish in the visitor's own browser, for the Tabula board on the web site (site.js puts it behind the page's engine
   connection). It speaks the words server.py speaks on /ws/engine, so static/app.js talks to both in the same way:

     {cmd:"go", id, fen, moves, mode, ...}   "info" about four times a second, then one "bestmove"
     {cmd:"stop"}                            the answer is not wanted any more
     {cmd:"stop", now:true}                  play the best move found so far

   Stockfish is a program of its own (Stockfish.js, under the GPL): it runs in a separate worker and is only spoken to in
   UCI, the common language of chess engines. None of its code is in here.

   The thinking time follows engine/clockman.py, the rule against repeating a position server.py, and Mr. Brilliant
   (sacrifice.js) engine/brilliant.py: change both sides together. node tests/site_engine.test.js tries all of it. */
(function (root) {
  "use strict";
  const inNode = typeof module !== "undefined" && module.exports;
  const ChessC = typeof root.Chess === "function" ? root.Chess : (inNode ? require("../chess.js").Chess : null);
  const now = () => performance.now() / 1000;                       // seconds
  const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  const EP = 8;                                                      // (chess.js: the flag of an en passant capture)
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const sqName = i => "abcdefgh"[i & 15] + "87654321"[i >> 4];
  const uciOf = m => sqName(m.from) + sqName(m.to) + (m.promotion || "");
  const isCapture = m => !!m.captured || !!(m.flags & EP);

  // ---------------------------------------------------------------- the game so far
  /** Every request brings all the moves of the game again. The line is replayed once and then only added to or taken back. */
  class Line {
    constructor() { this.fen = null; this.g = null; this.moves = []; this.made = []; this.keys = []; }
    at(fen, moves) {
      let same = 0;
      if (this.g && this.fen === fen) while (same < moves.length && same < this.moves.length && moves[same] === this.moves[same]) same++;
      else {
        const g = new ChessC();
        this.g = null;
        if (!g.load(fen)) throw new Error("bad position");
        Object.assign(this, { fen, g, moves: [], made: [], keys: [keyOf(g)] });
      }
      while (this.moves.length > same) { this.g.fast_undo(); this.moves.pop(); this.made.pop(); this.keys.pop(); }
      for (let i = same; i < moves.length; i++) {
        const m = this.g.fast_moves().find(x => uciOf(x) === moves[i]);
        if (!m) throw new Error("bad position");
        this.g.fast_make(m); this.moves.push(moves[i]); this.made.push(m); this.keys.push(keyOf(this.g));
      }
      return this;
    }
    get last() { return this.made[this.made.length - 1] || null; }
  }
  // the position as the repetition rule sees it (en passant counts only when a pawn could really take)
  function keyOf(g) {
    const k = g.fast_key();
    return k.endsWith(" -") || g.fast_moves().some(m => m.flags & EP) ? k : k.slice(0, k.lastIndexOf(" ")) + " -";
  }
  /** The moves that bring back a position this game has already had. */
  function repeating(line) {
    const g = line.g, st = g.fast_state(), out = [];
    if (st.half < 3 || line.keys.length < 4) return out;             // (three quiet moves are needed before one can)
    const seen = new Set(line.keys);
    for (const m of g.fast_moves()) {
      if (m.piece === "p" || isCapture(m)) continue;
      g.fast_make(m);
      if (seen.has(keyOf(g))) out.push(uciOf(m));
      g.fast_undo();
    }
    return out;
  }
  const census = g => {
    const n = { w: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 }, all: 0, edge: false }, b = g.fast_state().board;
    for (let i = 0; i < 120; i++) {
      if (i & 0x88) { i += 7; continue; }
      const p = b[i]; if (!p) continue;
      n[p.color][p.type]++; n.all++;
      if (p.type === "p" && ((i >> 4) === 0 || (i >> 4) === 7)) n.edge = true;
    }
    return n;
  };
  /** Does Stockfish take this board? One king each, no more pieces than promotions could give, nobody left in check. */
  function playable(g) {
    const n = census(g);
    if (n.all > 32 || n.edge) return false;
    for (const c of ["w", "b"]) {
      const s = n[c], extra = Math.max(0, s.n - 2) + Math.max(0, s.b - 2) + Math.max(0, s.r - 2) + Math.max(0, s.q - 1);
      if (s.k !== 1 || s.p > 8 || extra > 8 - s.p) return false;
    }
    const f = g.fen().split(" "); f[1] = f[1] === "w" ? "b" : "w"; f[3] = "-";
    const o = new ChessC();
    return o.load(f.join(" ")) && !o.fast_in_check();
  }
  /** A sensible move without any engine: two plies of counting material, mates first. Only for when there is none. */
  function plainMove(g, only) {
    const me = g.fast_turn(), sum = () => { const n = census(g); let s = 0; for (const t in VAL) s += VAL[t] * (n[me][t] - n[me === "w" ? "b" : "w"][t]); return s; };
    let best = [], top = -Infinity;
    for (const m of g.fast_moves()) {
      if (only && !only.includes(uciOf(m))) continue;
      g.fast_make(m);
      const rs = g.fast_moves(), check = g.fast_in_check();
      let s = rs.length ? Infinity : check ? 1e6 : 0;
      for (const r of rs) { g.fast_make(r); const mate = g.fast_in_check() && !g.fast_moves().length; s = Math.min(s, mate ? -1000 : sum()); g.fast_undo(); }
      g.fast_undo();
      if (s > top) { top = s; best = [uciOf(m)]; } else if (s === top) best.push(uciOf(m));
    }
    return best.length ? best[Math.floor(Math.random() * best.length)] : null;
  }

  // ---------------------------------------------------------------- the clock (engine/clockman.py)
  const OVERHEAD = 0.08;
  const reserve = (t, inc) => Math.max(0.4, Math.min(t * 0.085, 6 - Math.min(3, inc * 0.8)));
  const moveNumber = g => +g.fen().split(" ")[5] || 1;
  const horizon = n => clamp(46 - 0.55 * n, 14, 40);
  function difficulty(line) {
    const g = line.g, legal = g.fast_moves(), n = legal.length;
    if (n <= 1) return 0;
    let f = 0.6 + Math.min(0.7, n / 55);
    const caps = legal.filter(isCapture).length;
    if (caps) f += Math.min(0.25, 0.05 * caps);
    if (g.fast_in_check()) f -= 0.15;
    if (n === 2) f = Math.min(f, 0.55);
    if (census(g).all <= 10) f *= 0.9;
    if (line.last && n <= 8) f *= 0.75;                              // few replies: quick (clockman.py too, whatever its note says)
    return clamp(f, 0.25, 1.7);
  }
  /** { target, cap, min } in seconds for this move. o: { opp, boost, lag, natural, rand } */
  function plan(line, left, inc = 0, o = {}) {
    const rand = o.rand || Math.random, lag = clamp(+o.lag || 0, 0, 1.5), g = line.g;
    const t = Math.max(0.05, +left || 0); inc = Math.max(0, +inc || 0);
    const f = difficulty(line);
    if (t < 1.2 + 3 * lag && f > 0) return { target: 0.05, cap: 0.08, min: 0 };        // all but out of time
    let usable = Math.max(0.05, t - reserve(t, inc));
    const n = moveNumber(g), hz = horizon(n);
    usable = Math.max(usable * 0.35, usable - lag * hz);
    const base = usable / hz + Math.max(0, 0.8 * inc - lag);
    const phase = n <= 6 ? 0.25 : n <= 10 ? 0.5 : n <= 30 ? 1.25 : 1;
    let target = base * phase * f;
    if (o.opp > 0) { const r = o.opp / t; if (r > 1.8) target *= 0.88; else if (r < 0.5) target *= 1.12; }
    target *= o.boost || 1;
    if (o.natural) { target *= 0.8 + 0.5 * rand(); if (f <= 0.8 && rand() < 0.2) target *= 0.45; }
    if (t < 12 + 6 * inc) target = Math.min(target, t / 28 + 0.6 * inc);
    if (t < 4) target = Math.min(target, 0.12 + 0.5 * inc);
    let cap = Math.max(target, Math.min(target * 2.3, usable * 0.2 + 0.5 * inc));
    const ceiling = Math.max(0.05, t - OVERHEAD - lag - 0.15);
    target = Math.max(0.05, Math.min(target, ceiling, usable * 0.25 + inc));
    cap = Math.max(target, Math.min(cap, ceiling));
    if (f === 0) return { target: 0.05, cap: 0.05, min: 0 };
    return { target, cap, min: Math.min(target * 0.3, 0.6) };
  }
  /** May the search stop? Early once the best move has settled, later while it still changes or the score drops. */
  class Pacer {
    constructor(p) { Object.assign(this, p, { best: null, changed: 0, scores: [], mate: false }); }
    feed(at, best, cp, mate) {
      if (best && best !== this.best) { this.best = best; this.changed = at; }
      if (cp != null) this.scores.push([at, cp]);
      this.mate = !!mate;
    }
    dropping(at) {
      if (this.scores.length < 3) return false;
      const late = this.scores.filter(s => s[0] >= at * 0.5), early = this.scores.filter(s => s[0] < at * 0.5);
      if (!late.length || !early.length) return false;
      return early.reduce((a, s) => a + s[1], 0) / early.length - late[late.length - 1][1] > 45;
    }
    done(at) {
      if (at >= this.cap) return true;
      if (at < this.min || !this.best) return false;
      const stable = at - this.changed >= 0.45 * at;
      if (this.mate && stable) return true;
      if (at >= 0.55 * this.target && stable && !this.dropping(at)) return true;
      return at >= this.target && at >= this.cap * 0.9;
    }
  }

  // ---------------------------------------------------------------- talking to one engine
  /** The order to stop, made with each request (before its search exists). */
  class Order {
    constructor() { this.set = false; this.unwanted = false; this.fn = null; }
    stop() { this.set = true; if (this.fn) this.fn(); }
    drop() { this.unwanted = true; this.stop(); }
    tell(fn) { this.fn = fn; if (fn && this.set) fn(); }
  }
  /** One "info" line of UCI. */
  function parseInfo(s) {
    const t = s.split(" "), o = { multipv: 1 };
    for (let i = 1; i < t.length; i++) switch (t[i]) {
      case "depth": case "seldepth": case "multipv": case "nodes": case "nps": case "hashfull": case "time": o[t[i]] = +t[++i]; break;
      case "score": o[t[i + 1] === "mate" ? "mate" : "cp"] = +t[i + 2]; i += 2; break;
      case "lowerbound": case "upperbound": o.bound = true; break;
      case "wdl": o.wdl = [+t[i + 1], +t[i + 2], +t[i + 3]]; i += 3; break;
      case "pv": o.pv = t.slice(i + 1); i = t.length; break;
      default:
    }
    return o;
  }
  /** Expected score, 0 to 100, for the side to move. */
  const winPct = l => (l && l.wdl ? (l.wdl[0] + l.wdl[1] / 2) / 10 : null);
  // Stockfish's own win/draw/loss when a line came without one (it is asked for, so this is only a safety net)
  function wdlOf(l) {
    if (l.wdl) return l.wdl;
    if (l.mate != null) return l.mate > 0 ? [1000, 0, 0] : [0, 0, 1000];
    const w = Math.round(1000 / (1 + Math.exp((100 - l.cp) / 40))), b = Math.round(1000 / (1 + Math.exp((100 + l.cp) / 40)));
    return [w, 1000 - w - b, b];
  }

  class Uci {
    /** spawn({line, fail, progress}) starts an engine and gives back { post(text), kill() }. */
    constructor(spawn, o = {}) {
      Object.assign(this, { spawn, hash: o.hash || 16, name: "Stockfish", proc: null, up: null, boot: null, gen: 0, has: {}, job: null, last: Promise.resolve(), used: now(), loaded: 0, onstate: o.onstate || null, failed: null, missing: 0 });
    }
    /** "off", "loading", "ready" or "failed" */
    get state() { return this.failed && !this.up ? "failed" : !this.up ? "off" : this.boot ? "loading" : "ready"; }
    tell() { if (this.onstate) this.onstate(this); }
    post(s) { if (this.proc) this.proc.post(s); }
    start() {
      if (this.up) return this.up;
      const gen = ++this.gen;
      this.has = {}; this.loaded = 0;
      this.up = new Promise((ok, bad) => {
        this.boot = { ok, bad, timer: setTimeout(() => this.fail(gen, new Error("Stockfish did not start")), 600000) };      // (a very slow line)
        try {
          this.proc = this.spawn({
            line: s => { if (gen === this.gen) this.hear(s); },
            fail: e => this.fail(gen, e),
            progress: p => { if (gen === this.gen && this.boot) { this.loaded = p; this.tell(); } },
          });
          this.post("uci");
        } catch (e) { setTimeout(() => this.fail(gen, e), 0); }
      });
      this.up.catch(() => {});
      this.tell();
      return this.up;
    }
    hear(s) {
      if (this.boot) {
        if (s.startsWith("id name ")) this.name = s.slice(8).split(" ").slice(0, 2).join(" ");
        else if (s === "uciok") { this.post("setoption name UCI_ShowWDL value true"); this.post("setoption name Hash value " + this.hash); this.post("isready"); }
        else if (s === "readyok") { const b = this.boot; clearTimeout(b.timer); this.boot = null; this.failed = null; this.missing = 0; b.ok(this); this.tell(); }
        return;
      }
      if (this.job) this.job.hear(s);
    }
    /** The engine crashed, could not be loaded or does not answer: it is let go, and the next search starts a new one. */
    fail(gen, e) {
      if (gen !== this.gen) return;
      this.gen++; this.failed = e || new Error("Stockfish stopped");
      const { proc, boot, job } = this;
      this.missing = boot ? now() : 0;                                             // (it could not even be started)
      this.proc = this.up = this.boot = this.job = null;
      if (proc) try { proc.kill(); } catch (x) { /* already gone */ }
      if (boot) { clearTimeout(boot.timer); boot.bad(this.failed); }
      if (job) job.end(null, this.failed);
      this.tell();
    }
    /** Give its memory back (it starts again by itself when it is needed). */
    close() {
      if (!this.up && !this.proc) return;
      this.fail(this.gen, new Error("closed")); this.failed = null; this.missing = 0; this.tell();
    }
    /** One search at a time: a new one ends the one before it. q: { fen, moves, multipv, skill, roots, depth, nodes, time (s), tick(job) }
        Gives { best, lines: [best first], at } or null when it was called off before it began. */
    search(q, order = new Order()) {
      if (this.job && !this.job.keep) this.job.halt();
      const p = this.last.then(() => this.run(q, order));
      this.last = p.catch(() => {});
      return p;
    }
    async run(q, order) {
      if (order.unwanted) return null;
      await this.start();
      if (order.unwanted) return null;
      const want = { MultiPV: Math.max(1, q.multipv || 1), "Skill Level": q.skill != null ? q.skill : 20 };
      for (const k in want) if (this.has[k] !== want[k]) { this.has[k] = want[k]; this.post(`setoption name ${k} value ${want[k]}`); }
      if (q.fresh) this.post("ucinewgame");
      this.post(`position fen ${q.fen}${q.moves && q.moves.length ? " moves " + q.moves.join(" ") : ""}`);
      const job = this.job = new Job(this, q, this.gen);
      this.post("go" + (q.depth ? ` depth ${q.depth}` : "") + (q.nodes ? ` nodes ${Math.max(1, Math.round(q.nodes))}` : "") +
        (q.time != null ? ` movetime ${Math.max(5, Math.round(q.time * 1000))}` : "") + (q.depth || q.nodes || q.time != null ? "" : " infinite") +
        (q.roots && q.roots.length ? " searchmoves " + q.roots.join(" ") : ""));
      order.tell(() => job.halt());
      try { return await job.over; }
      finally { order.tell(null); if (this.job === job) this.job = null; this.used = now(); }
    }
  }
  class Job {
    constructor(uci, q, gen) {
      Object.assign(this, { uci, q, gen, keep: !!q.keep, t0: now(), full: new Map(), latest: [], raw: [], halted: false });
      this.over = new Promise((ok, bad) => { this.settle = [ok, bad]; });
      this.timer = q.tick ? setInterval(() => q.tick(this), 80) : null;
      // it must answer: told to stop some seconds after its time is up, and replaced if even that brings nothing
      this.guard = q.time != null ? setTimeout(() => this.halt(), q.time * 1000 + 4000) : null;
      // without a time it may be silent for good reasons (a mate found): asked now and then whether it is still there. (Phones
      // may end a worker of a page in the background without a word.)
      this.quiet = 0; this.beat = q.time == null ? setInterval(() => this.listen(), 4000) : null;
    }
    listen() {
      if (++this.quiet === 2) this.uci.post("isready");
      else if (this.quiet > 5) this.uci.fail(this.gen, new Error("Stockfish does not answer"));
    }
    get elapsed() { return now() - this.t0; }
    hear(s) {
      this.quiet = 0;
      if (s.startsWith("info ")) { if (s.includes(" pv ") && s.includes(" score ")) this.raw.push(s); if (this.raw.length > 400) this.read(); }
      else if (s.startsWith("bestmove")) { const b = s.split(" ")[1]; this.end({ best: !b || b === "(none)" ? null : b }); }
    }
    // the lines are kept as text and only read when someone looks
    read() {
      for (const s of this.raw) { const l = parseInfo(s); if (!l.pv || !l.pv.length) continue; this.latest[l.multipv - 1] = l; if (!l.bound) this.full.set(l.pv[0], l); }
      this.raw.length = 0;
    }
    /** Its lines now, best first. best: the move it settled on, once there is one. */
    lines(best) {
      this.read();
      const out = [], seen = new Set(), top = this.latest[0], n = this.latest.length, add = l => { if (l && out.length < n && !seen.has(l.pv[0])) { seen.add(l.pv[0]); out.push(l); } };
      // the places given out at this depth. While it still searches, a score that is only "at least" or "at most" is no place yet;
      // at the end its last word counts, with the moves it saw behind that one before
      for (const l of this.latest) {
        if (!l || (!best && (l.bound || l.depth < top.depth))) break;
        const had = l.bound && this.full.get(l.pv[0]);
        add(had ? { ...l, pv: had.pv } : l);
      }
      // the places after them: what it liked best a step earlier (a move that has just lost the first place is the next one)
      const worth = l => (l.mate != null ? (l.mate > 0 ? 1e6 : -1e6) - l.mate : l.cp);
      if (out.length < n) [...this.full.values()].sort((a, b) => b.depth - a.depth || worth(b) - worth(a)).forEach(add);
      if (!out.length) this.latest.forEach(add);
      return out;
    }
    halt() {
      if (this.halted || !this.settle) return;
      this.halted = true; this.uci.post("stop");
      clearTimeout(this.guard); clearInterval(this.beat);
      this.guard = setTimeout(() => this.uci.fail(this.gen, new Error("Stockfish does not answer")), 6000);
    }
    end(r, err) {
      if (!this.settle) return;
      const [ok, bad] = this.settle; this.settle = null;
      clearTimeout(this.guard); clearInterval(this.timer); clearInterval(this.beat);
      if (err) bad(err); else ok({ ...r, lines: this.lines(r.best), at: this.elapsed });
    }
  }

  // ---------------------------------------------------------------- what the page is told
  /** Stockfish's lines in the shape server.py sends them (_sf_info). */
  function infoOf(lines, o = {}) {
    if (!lines.length) return null;
    const L = lines.map(l => { const w = wdlOf(l); return { ...l, wdl: w, q: +((w[0] - w[2]) / 1000).toFixed(4), cp: l.mate != null ? (l.mate > 0 ? 100000 - l.mate : -100000 - l.mate) : l.cp }; });
    const top = L[0], nodes = Math.max(...L.map(l => l.nodes || 0)), many = o.show ? L.slice(0, o.show) : L;
    return {
      lines: many.map(l => ({ pv: l.pv, q: l.q, cp: l.cp, visits: nodes })),
      cp: top.cp, mate: top.mate != null ? top.mate : null, value: top.q, depth: top.depth || 0, seldepth: top.seldepth || 0,
      nodes, tree: nodes, time: +(top.time != null ? top.time / 1000 : o.at || 0).toFixed(2), nps: top.nps || 0,
      pv: top.pv.slice(0, 16), best: top.pv[0], final: !!o.final, engine: "stockfish", engine_name: o.name || "Stockfish",
      wdl: top.wdl, top: [], hashfull: top.hashfull != null ? top.hashfull : null, threads: 1, hash_mb: o.hash || null,
    };
  }

  // ---------------------------------------------------------------- held to a strength
  /* Stockfish plays weaker by "Skill Level" 0 to 19 (20: nothing held back): it settles after that many plies and sometimes
     takes another of its four best moves. On the PC, UCI_Elo picks the level. The browser's Stockfish has a smaller network and
     plays a little below the PC's at the same level, so its levels are raised here until the two come out even in matches
     (scripts/site_bots.js), and a strength between two levels is played with a bit of both, move by move. */
  const LEVEL = [[1320, 0.15], [1400, 0.5], [1800, 3.85], [2200, 5.8], [2600, 7.85], [3000, 14], [3190, 19]];
  function skillFor(elo, rand = Math.random) {
    let i = 1; while (i < LEVEL.length - 1 && elo > LEVEL[i][0]) i++;
    const [a, b] = [LEVEL[i - 1], LEVEL[i]], y = a[1] + (b[1] - a[1]) * (clamp(elo, 1320, 3190) - a[0]) / (b[0] - a[0]);
    return clamp(Math.floor(y + rand()), 0, 19);
  }

  // ---------------------------------------------------------------- the easy bots
  /* Pip to Echo. On the PC they are Tabula's own network with a very short search. Here they are Stockfish, held back:
     the first three look at every move for a moment and then choose loosely, the more so the weaker they are; the others
     are held to a strength by Stockfish itself. Found by how many positions the bot would search (LEVELS in app.js).
     depth: how far the look goes; loose: points of winning chance that make a move about a third as likely (e times);
     blind: how often it plays what it sees at first glance, without the reply; book: how often it knows the opening.
     Measured with scripts/site_bots.js. */
  const EASY = [
    { upTo: 1, temp: 1.2, depth: 2, loose: 17, blind: 0.34, finish: 0.5, book: 0.35 },   // Pip
    { upTo: 1, temp: 0.6, depth: 3, loose: 10, blind: 0.2, finish: 0.7, book: 0.6 },    // Nova
    { upTo: 1, temp: 0, depth: 4, loose: 6, blind: 0.1, finish: 0.9, book: 0.85 },       // Casey
    { upTo: 32, elo: 1500 }, { upTo: 120, elo: 1800 }, { upTo: 400, elo: 2100 }, { upTo: 1e9, elo: 2400 },   // Iris, Kit, Atlas, Echo
  ];
  const easyFor = m => EASY.find(e => (+m.nodes || 1) <= e.upTo && (e.temp == null || (+m.temp || 0) >= e.temp)) || EASY[EASY.length - 1];
  /** Winning chances on a gentler curve than Stockfish's, so that being a queen up and being a rook up still differ. */
  const softWin = l => (l.mate != null ? (l.mate > 0 ? 100 - 0.2 * Math.min(l.mate, 20) : 0.2 * Math.min(-l.mate, 20)) : 96 / (1 + Math.exp(-0.0032 * clamp(l.cp, -1800, 1800))) + 2);
  function loosePick(lines, loose, rand = Math.random) {
    const w = lines.map(softWin), top = Math.max(...w), p = w.map(x => Math.exp((x - top) / loose));
    let r = rand() * p.reduce((a, b) => a + b, 0);
    for (let i = 0; i < p.length; i++) { r -= p[i]; if (r <= 0) return lines[i]; }
    return lines[0];
  }

  /** One easy bot's move: a glance at every legal move, then its own loose choice. Far ahead it more often plays properly,
      so that a won game also ends (finish: how often). */
  async function easyMove(uci, q, e, legal, rand = Math.random) {
    const r = await uci.search({ ...q, depth: rand() < e.blind ? 1 : e.depth, multipv: legal, fresh: true });
    if (!r || !r.lines.length) return null;
    const top = r.lines[0];
    if ((top.mate > 0 || top.cp > 600) && rand() < e.finish) {
      const w = await uci.search({ ...q, depth: 10, multipv: Math.min(4, legal) });
      if (w && w.lines.length) return loosePick(w.lines, e.loose / 6, rand).pv[0];
    }
    return loosePick(r.lines, e.loose, rand).pv[0];
  }

  // ---------------------------------------------------------------- the page's requests
  const LOSING = 30;                 // expected score (%) below which a bot may repeat a position
  const MANY = 8;                    // positions of a review looked at ahead of time, at most
  class Brain {
    /** main: a Uci; say(message) reaches the page. o: { more(): [Uci] for a review's other positions, rand, nodeScale, reviewTime } */
    constructor(main, say, o = {}) {
      Object.assign(this, { main, say, more: o.more || (() => []), rand: o.rand || Math.random, book: o.book || null, style: o.style || root.TabulaSacrifice || null,
                            nodeScale: o.nodeScale || 1000, reviewTime: o.reviewTime || 6, line: new Line(), order: null, task: Promise.resolve(), ready: new Map() });
    }
    handle(m) {
      if (m.cmd === "go") {
        if (this.order) this.order.drop();
        const order = this.order = new Order();
        this.task = this.task.then(() => (order.unwanted ? null : this.answer(m, order)));
      } else if (m.cmd === "stop") { if (this.order) m.now ? this.order.stop() : this.order.drop(); if (!m.now) this.forget(); }
      else if (m.cmd === "ping") this.say({ type: "pong", t: m.t });
      else if (m.cmd === "newgame") { if (this.order) this.order.drop(); this.forget(); }
    }
    /** An answer whatever happens: a bot still moves when its engine fails, so a game never stands still. */
    async answer(m, order) {
      for (let go = 0; ; go++) {
        const t0 = now();
        try {
          // it could not be had just now: a bot does not wait for it again with every move (site.js goes on trying)
          if (this.main.state === "failed" && this.main.missing && t0 - this.main.missing < 20) throw this.main.failed;
          return await this.go(m, order);
        } catch (e) {
          if (order.unwanted) return;
          if ((go < 1 || now() - t0 > 30) && !this.main.missing && !/bad position/.test(e.message)) continue;                 // (once more, with a fresh engine)
          if (/bad position/.test(e.message)) return this.say({ type: "error", id: m.id, text: "bad position" });
          console.warn("[tabula] Stockfish:", e.message);
          if (m.mode === "infinite" || m.spot) return this.say({ type: "error", id: m.id, text: "Stockfish isn't running. " + (root.navigator && navigator.onLine === false ? "You seem to be offline." : "Reload the page to try again.") });
          const g = this.line.at(m.fen || START, m.moves || []).g;
          return this.say({ type: "bestmove", id: m.id, uci: plainMove(g, m.only), plain: true });
        }
      }
    }
    async go(m, order) {
      const line = this.line.at(m.fen || START, m.moves || []), g = line.g, legal = g.fast_moves().map(uciOf);
      if (!legal.length) return this.say({ type: "bestmove", id: m.id, uci: null });
      if (!playable(g)) {                                                          // a board set up by hand beyond what Stockfish takes
        if (m.mode === "infinite") return this.say({ type: "error", id: m.id, text: "Stockfish can't play this board: it takes one king each and no more pieces than a real game could have." });
        return this.say({ type: "bestmove", id: m.id, uci: plainMove(g, m.only), plain: true });
      }
      const allowed = m.only ? legal.filter(u => m.only.includes(u)) : legal, own = m.engine === "tabula" ? easyFor(m) : null;
      const root0 = allowed.length && allowed.length < legal.length ? allowed : null;
      if (m.ahead) return this.review(m, line, order);
      this.forget();
      const rep = m.norepeat ? repeating(line) : [], fresh = rep.length ? (root0 || legal).filter(u => !rep.includes(u)) : [];
      const job = { m, line, order, roots: fresh.length ? fresh : root0, rep: fresh.length ? rep : [], elo: own ? own.elo : +m.elo || 0 };
      if (own && !own.elo) return this.easy(job, own);
      return this.stockfish(job);
    }
    ask(m, line, more) { return { fen: m.fen || START, moves: (m.moves || []).slice(), ...more }; }
    /** How long, or how many positions: { time } or { nodes, time } or {} (until told to stop), and the clock's plan. */
    limit({ m, line, elo }) {
      const c = { opp: m.opp, lag: m.lag, natural: m.natural, rand: this.rand };
      if (m.mode === "infinite") return { q: {} };
      if (m.mode === "clock") {
        const p = plan(line, m.time, m.inc, { ...c, boost: elo ? Math.min(1, 0.4 + Math.max(0, elo - 1300) / 2500) : 1 });
        if (elo) p.cap = p.target;                                                 // (a weaker bot takes no extra time over a shaky move)
        return { q: { time: p.cap }, plan: p, deadline: p.cap };
      }
      if (m.mode === "nodes") {
        if (elo && m.engine === "tabula") return { q: { time: m.tclock ? Math.min(0.5, plan(line, m.tclock.time, m.tclock.inc, { ...c, opp: m.tclock.opp }).cap) : 0.5 } };
        const q = { nodes: Math.max(1, +m.nodes || 1000) * this.nodeScale };
        if (m.tclock) q.time = plan(line, m.tclock.time, m.tclock.inc, { ...c, opp: m.tclock.opp }).cap;
        return { q };
      }
      return { q: { time: Math.max(0.02, (+m.movetime || 2) * (m.style === "brilliant" ? +m.think || 1 : 1)) } };
    }
    /** Look while the search runs: tell the page how it is going, and end it when the clock's plan says so. */
    watch(m, show, pacer) {
      let told = 0;
      return job => {
        if (pacer && !job.halted) {
          const top = job.lines()[0];
          if (top) pacer.feed(job.elapsed, top.pv[0], top.mate != null ? (top.mate > 0 ? 10000 : -10000) : top.cp, top.mate > 0);
          if (pacer.done(job.elapsed)) job.halt();
        }
        if (now() - told < 0.25 && told) return;
        const info = infoOf(job.lines(), { at: job.elapsed, name: this.main.name, hash: this.main.hash, show });
        if (info) { told = now(); this.say({ type: "info", id: m.id, ...info }); }
      };
    }
    async stockfish(job) {
      const { m, line, order, rep, elo } = job, { q, plan: p, deadline } = this.limit(job), t0 = now();
      const hunt = m.style === "brilliant" && m.mode !== "infinite" && this.style;
      let limit = q, pacer = p && !hunt ? new Pacer(p) : null, most = deadline;
      if (hunt && m.mode === "clock") {                                            // (his sacrifice checks come on top of the plan)
        const c = { opp: m.opp, lag: m.lag, natural: m.natural, rand: this.rand };
        limit = { time: Math.min(Math.max(0.1, plan(line, m.time, m.inc, { ...c, boost: 1.25 }).target), Math.max(0.05, m.time) / 7) };
        most = Math.min(Math.max(deadline, 1.8 * limit.time), Math.max(0.1, m.time - OVERHEAD - 0.3 - (+m.lag || 0)));
      }
      const show = hunt || elo ? 1 : Math.max(1, Math.min(218, +m.multipv || 1));
      const res = await this.main.search(this.ask(m, line, { ...limit, multipv: elo ? 4 : show, skill: elo ? skillFor(elo, this.rand) : 20, roots: job.roots, tick: this.watch(m, show, pacer) }), order);
      if (!res || order.unwanted) return;
      const lines = res.lines, info = infoOf(lines, { final: true, at: res.at, name: this.main.name, hash: this.main.hash, show }) || {};
      let uci = res.best || (lines[0] && lines[0].pv[0]) || (job.roots || line.g.fast_moves().map(uciOf))[0], extra = {};
      const again = rep.length && !order.set ? await this.repeatIfLosing(m, line, lines[0], rep, limit, order) : null;
      if (order.unwanted) return;
      if (again) uci = again;
      else if (hunt && lines.length && !order.set) {
        try {
          const pick = await this.style.pick({
            line, main: lines[0], limit, exclude: rep, steer: !m.spot, tuning: m.tuning || "aggressive",
            left: most == null ? null : () => Math.max(0, most - (now() - t0)), stopped: () => order.set || (most != null && most - (now() - t0) <= 0.02),
            note: m.spot ? null : text => this.say({ type: "phase", id: m.id, text }),
            search: o => this.main.search(this.ask(m, line, o), order),
          });
          if (order.unwanted) return;
          uci = pick.move; extra = { brilliant: pick.brilliant, checked: pick.checked, creative: pick.creative };
        } catch (e) { if (order.unwanted) return; if (this.main.state !== "ready") throw e; console.warn("[brilliant]", e); extra = { brilliant: null }; }
      }
      this.say({ type: "bestmove", id: m.id, ...info, uci, engine_best: hunt || again ? uci : (lines[0] ? lines[0].pv[0] : uci), ...this.played(lines, uci), ...extra });
    }
    // a bot held to a strength often plays another move than the best one it saw: what that move is worth goes along, so
    // that your answer is judged against what was really on the board
    played(lines, uci) {
      if (!lines.length || lines[0].pv[0] === uci) return {};
      const l = lines.find(x => x.pv[0] === uci); if (!l) return {};
      const i = infoOf([l]);
      return { played: { value: i.value, cp: i.cp, mate: i.mate, wdl: i.wdl, pv: i.pv } };
    }
    async repeatIfLosing(m, line, top, rep, limit, order) {
      const w = winPct(top);
      if (w == null || w >= LOSING) return null;
      const short = limit.nodes ? { nodes: limit.nodes * 0.3 } : { time: clamp((limit.time || 1) * 0.3, 0.1, 1.5) };
      const r = await this.main.search(this.ask(m, line, { ...short, roots: rep }), order);
      const l = r && r.lines[0];
      return l && winPct(l) > w ? l.pv[0] : null;
    }
    /** A bot below what Stockfish can be held to: a proper short look for the evaluation, then its own loose choice. */
    async easy(job, e) {
      const { m, line, order } = job, few = m.tclock && m.tclock.time < 8, legal = job.roots || line.g.fast_moves().map(uciOf);
      const show = Math.max(1, Math.min(5, +m.multipv || 1));
      const res = await this.main.search(this.ask(m, line, { time: few ? 0.06 : 0.3, multipv: show, tick: this.watch(m, show, null) }), order);
      if (!res || order.unwanted) return;
      const info = infoOf(res.lines, { final: true, at: res.at, name: this.main.name, hash: this.main.hash }) || {};
      let uci = this.book && this.book(m, e, this.rand);
      if (!uci || !legal.includes(uci)) {
        uci = await easyMove(this.main, this.ask(m, line, { roots: job.roots }), e, legal.length, this.rand) || res.best;
        if (order.unwanted) return;
      }
      const best = res.lines[0] ? res.lines[0].pv[0] : uci;
      let more = {};
      if (uci !== best && !few) {                                                  // and what its move is really worth
        const r = await this.main.search(this.ask(m, line, { time: 0.12, roots: [uci] }));
        if (order.unwanted) return;
        more = r && r.lines[0] ? this.played([{ pv: [best] }, r.lines[0]], uci) : {};
      }
      this.say({ type: "bestmove", id: m.id, ...info, uci, engine_best: best, ...more });
    }
    // ------------------------------------------------ a game review: the next positions are looked at meanwhile
    forget() { for (const r of this.ready.values()) r.order.drop(); this.ready.clear(); }
    async review(m, line, order) {
      const fen = m.fen || START, base = m.moves || [], limit = { nodes: Math.max(1, +m.nodes || 250) * this.nodeScale, time: this.reviewTime }, multipv = Math.max(1, +m.multipv || 2);
      const crew = [this.main, ...this.more()], want = [];
      for (let k = 0; k <= Math.min(m.ahead.length, MANY, crew.length * 2 - 1); k++) want.push(base.concat(m.ahead.slice(0, k)));
      const id = moves => `${fen}|${moves.join(" ")}|${limit.nodes}|${multipv}`, keep = new Set(want.map(id));
      for (const [k, r] of this.ready) if (!keep.has(k)) { r.order.drop(); this.ready.delete(k); }
      for (const moves of want) {
        const k = id(moves);
        if (this.ready.has(k)) continue;
        if (moves.length > base.length) { const t = new Line().at(fen, moves).g; if (!t.fast_moves().length || !playable(t)) continue; }
        const uci = crew.reduce((a, b) => ((b.load || 0) < (a.load || 0) ? b : a)), o = new Order();
        uci.load = (uci.load || 0) + 1;
        const run = uci.search({ fen, moves, ...limit, multipv, keep: true }, o).finally(() => { uci.load--; });
        run.catch(() => {});
        this.ready.set(k, { run, order: o, uci });
      }
      const mine = this.ready.get(id(base));
      order.tell(() => { if (order.unwanted) this.forget(); else mine.order.stop(); });
      let res;
      try { res = await mine.run; }
      finally { order.tell(null); this.ready.delete(id(base)); }                   // (the next request must not call the others off)
      if (order.unwanted || !res) return;
      const info = infoOf(res.lines, { final: true, at: res.at, name: mine.uci.name, hash: mine.uci.hash }) || {};
      const uci = res.best || info.best;
      this.say({ type: "bestmove", id: m.id, ...info, uci, engine_best: info.best || uci });
    }
  }

  const API = { Line, Uci, Order, Pacer, Brain, plan, difficulty, repeating, playable, plainMove, parseInfo, infoOf, winPct, wdlOf, census, loosePick, softWin, easyMove, skillFor, easyFor, EASY, uciOf, sqName, isCapture, VAL, START };
  if (inNode) module.exports = API;
  root.TabulaEngine = API;
})(typeof window !== "undefined" ? window : globalThis);
