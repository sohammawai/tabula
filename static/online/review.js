/* Analysis on the Play page, for every variant: a board you can move on freely, the engine's best lines as you go, and a review of
   a finished game (accuracy, a label for every move, the evaluation over time).

   Brain is where the thinking comes from. Inside your own Tabula, Stockfish and Fairy-Stockfish are asked over a websocket for the
   variants they know. Everywhere else, and for the variants they don't know, vengine.js thinks in a Web Worker in this browser. */
window.PlayReview = (() => {
  "use strict";
  const E = window.VEngine, esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  // ================================================================ the engines
  const Brain = {
    engines: {}, url: "/play/f/vengine.js", idle: [], ws: null, asks: new Map(), n: 0,
    name(v) { return this.engines[v] || "Tabula engine"; },
    worker() { return this.idle.pop() || new Worker(this.url); },
    /** Think about a position. onInfo({ depth, nodes, lines: [{ score, mate, moves }], done, over }) with scores for the side to move.
        Returns { stop(), done: Promise(last info) }. With mines on the board, or only some first moves allowed, vengine.js answers:
        Stockfish has never heard of a mine. */
    think(q, onInfo = () => {}) {
      const id = ++this.n; let last = null, over = false, w = null, finish;
      const done = new Promise(r => (finish = r)), end = x => { if (over) return; over = true; if (w) { w.onmessage = null; if (w._busy) w.terminate(); else if (this.idle.length < 3) this.idle.push(w); else w.terminate(); w = null; } this.asks.delete(id); finish(x || last); };
      const hear = m => { if (over) return; if (m.error) { console.warn("analysis:", m.error); end(null); return; } if (m.lines) last = m; if (m.lines || m.over) onInfo(m); if (m.done) { if (w) w._busy = false; end(m); } };
      const here = () => { if (over) return; w = this.worker(); w._busy = true; w.onmessage = e => { if (e.data.id === id) hear(e.data); }; w.onerror = () => end(null); w.postMessage({ do: "analyse", id, v: q.v, fen: q.fen, moves: q.moves, ms: q.ms, depth: q.depth, lines: q.lines || 1, mines: q.mines, only: q.only }); };
      if (this.engines[q.v] && !q.here && !q.mines && !q.only) {
        this.asks.set(id, m => { if (m.none) { here(); return; } hear(m); });
        this.socket().then(s => { if (!over) s.send(JSON.stringify({ id, v: q.v, fen: q.fen || null, moves: q.moves, ms: q.ms, lines: q.lines || 1 })); }, here);
      } else here();
      return { stop: () => { if (over) return; if (!w && this.ws && this.ws.readyState === 1 && this.asks.has(id)) this.ws.send(JSON.stringify({ stop: true, id: 0 })); end(last); }, done };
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
    great: ["Great move", "!", "#4E9BE6"], best: ["Best", "\u2605", "#5FBF77"], excellent: ["Excellent", "\u2713", "#79C98A"], good: ["Good", "\u2713", "#8FA79A"], forced: ["Forced", "\u25A1", "#7C889C"],
    inaccuracy: ["Inaccuracy", "?!", "#E9B949"], mistake: ["Mistake", "?", "#EE8A4A"], blunder: ["Blunder", "??", "#E5535B"],
  };
  /** One position's verdict, from White's side: { cp, mate, win, best, second } */
  function white(info, turn) {
    const s = turn === "w" ? 1 : -1;
    if (info && info.over) { const w = info.over.winner; return { cp: w ? (w === "w" ? 9999 : -9999) : 0, mate: null, win: w ? (w === "w" ? 100 : 0) : 50, end: true, lines: [] }; }
    if (!info || !info.lines || !info.lines.length) return null;
    const l = info.lines[0], b = info.lines[1], m = l.mate == null ? null : l.mate * s;
    return { cp: l.score * s, mate: m, win: win(l.score * s, m), best: l.moves[0], line: l, second: b ? win(b.score * s, b.mate == null ? null : b.mate * s) : null, depth: info.depth, lines: info.lines };
  }
  function judge(before, after, played, color, choices) {
    const p = v => (color === "w" ? v : 100 - v), loss = Math.max(0, p(before.win) - p(after.win)), best = before.best && same(before.best, played);
    if (choices === 1) return { kind: "forced", loss: 0 };
    if (best) return { kind: before.second != null && p(before.win) - p(before.second) >= 20 && p(before.win) > 25 ? "great" : "best", loss: 0 };
    return { kind: loss < 2 ? "excellent" : loss < 5 ? "good" : loss < 10 ? "inaccuracy" : loss < 20 ? "mistake" : "blunder", loss };
  }
  const same = (a, b) => a === b || (a.includes(",") && a.split(",")[0] === b.split(",")[0] && a === b);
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
  class Analysis {
    /** o: { board, side (element), bar (element), variant, start, moves, sans, players, result, you, settings, sound, onBack, title } */
    constructor(o) {
      this.o = o; this.v = o.variant; this.start = o.start || undefined; this.bd = o.board; this.S = o.settings;
      this.pos = [E.start(this.v, this.start)]; this.moves = []; this.sans = [];
      for (const u of o.moves || []) this.push(u);
      this.game = this.moves.length; this.branch = null; this.at = 0; this.on = true; this.info = null; this.job = null; this.evals = []; this.labels = []; this.acc = null; this.running = false;
      this.keep = new Map(); this.shell(); this.go(o.at ?? this.game, false);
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
        <div class="an-hands" id="anHands"></div>
        <div class="an-rep" id="anRep"></div>
        <div class="an-note" id="anNote"></div>
        <div class="an-moves" id="anMoves"></div>
        <div class="an-nav"><button data-nav="0" title="To the start" aria-label="To the start"><svg viewBox="0 0 24 24"><path d="M6 5v14M18 6l-8 6 8 6"/></svg></button><button data-nav="-1" title="Back (left arrow)" aria-label="Back"><svg viewBox="0 0 24 24"><path d="m15 6-7 6 7 6"/></svg></button><button data-nav="1" title="Forward (right arrow)" aria-label="Forward"><svg viewBox="0 0 24 24"><path d="m9 6 7 6-7 6"/></svg></button><button data-nav="9" title="To the end" aria-label="To the end"><svg viewBox="0 0 24 24"><path d="M18 5v14M6 6l8 6-8 6"/></svg></button><button data-do="flip" title="Turn the board (F)" aria-label="Turn the board"><svg viewBox="0 0 24 24"><path d="M7 4v14M4 15l3 3 3-3M17 20V6M14 9l3-3 3 3"/></svg></button></div>
        <div class="an-acts">${o.onBack ? `<button class="btn" data-do="back">${esc(o.backText || "Back")}</button>` : ""}<button class="btn" data-do="copy">Copy</button>${this.game ? "" : '<button class="btn" data-do="setup">Position</button><button class="btn" data-do="clear">Start again</button>'}</div>`;
      this.$ = q => o.side.querySelector(q);
      o.side.onclick = e => this.click(e);
      this.$("#anHands").onpointerdown = e => { const d = e.target.closest("[data-drop]"); if (!d || d.disabled) return; e.preventDefault(); if (d.classList.contains("sel")) { this.bd.clear(); d.classList.remove("sel"); return; } this.bd.take(d.dataset.drop, e, d); };      // Crazyhouse: drops
      this.bd.on.hand = l => this.$("#anHands").querySelectorAll("[data-drop]").forEach(b => b.classList.toggle("sel", b.dataset.drop === l && !b.parentNode.classList.contains("off")));
      this.bd.on.move = u => this.play(u); this.bd.on.pre = null; this.bd.look.sideways = !!E.VARS[this.v].side; this.bd.look.eatsOwn = !!E.VARS[this.v].own; this.bd.setPre(null);
    }
    click(e) {
      const n = e.target.closest("[data-nav]"), d = e.target.closest("[data-do]"), m = e.target.closest("[data-ply]"), l = e.target.closest("[data-line]"), b = e.target.closest("[data-br]");
      if (e.target.closest("#anOn")) { this.on = !this.on; this.$("#anOn").classList.toggle("on", this.on); if (this.on) this.think(); else { this.halt(); this.info = null; this.paintLines(); this.bd.arrows([]); this.paintBar(); } return; }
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
    reset(fen) { this.halt(); this.start = fen; this.pos = [E.start(this.v, fen)]; this.moves = []; this.sans = []; this.branch = null; this.keep.clear(); this.go(0, false); }
    step(k) {
      const b = this.branch;
      if (b) { const t = b.at + k; if (t <= 0) { const f = b.from; if (k < -1) { this.branch = null; this.go(0); } else { b.at = 0; this.branch = null; this.go(f); } } else { b.at = Math.min(b.moves.length, t); this.shown(k === 1); } return; }
      this.go(Math.max(0, Math.min(this.moves.length, this.at + k)), true, k === 1);
    }
    go(ply, animate = true, forward = false) { this.at = ply; this.shown(forward, animate); }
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
      this.bd.allow(over ? "none" : "move", p.legal(), v.turn);
      const k = !b && this.at > 0 ? this.labels[this.at - 1] : null;
      this.bd.label(k && v.last && this.S.labels !== false ? v.last[1] : null, k && k.kind, k && KIND[k.kind][1]);
      this.info = over ? { over, lines: [] } : null; this.bd.arrows([]); this.paintMoves(); this.paintNote(); this.paintRep(); this.paintLines(); this.paintBar(); this.paintHands(v);
      clearTimeout(this.soon); this.halt(); this.soon = setTimeout(() => this.think(), forward ? 60 : 140);
      if (this.o.onShown) this.o.onShown(this);
    }
    paintHands(v) {
      const h = this.$("#anHands"), M = window.PlayBoard.man, order = this.bd.flipped ? ["w", "b"] : ["b", "w"];
      h.innerHTML = v.pockets ? order.map(c => `<div class="hand ${v.turn === c ? "" : "off"}">${["P", "N", "B", "R", "Q"].map(l => { const n = v.pockets[c][l] || 0; return `<button data-drop="${l}" ${n ? "" : "disabled"} aria-label="${l}, ${n} in hand">${M(c + l)}${n > 1 ? `<b>${n}</b>` : ""}</button>`; }).join("")}</div>`).join("")
        : v.checks ? `<p class="an-checks">Checks given: White ${v.checks.w}, Black ${v.checks.b}</p>` : "";
    }
    halt() { if (this.job) { this.job.stop(); this.job = null; } }
    think() {
      if (!this.on || this.running) return; const p = this.here(); if (p.over()) return;
      const path = this.path(), key = path.join(" "), had = this.keep.get(key); if (had) { this.info = had; this.paintLines(); this.paintBar(); this.paintArrows(); }
      this.job = Brain.think({ v: this.v, fen: this.start, moves: path, ms: 1000 * (this.S.anaTime || 20), lines: this.S.lines || 3 }, x => {
        if (this.path().join(" ") !== key || (had && x.depth < had.depth)) return;
        this.info = x; if (this.keep.size > 400) this.keep.clear(); this.keep.set(key, x); this.paintLines(); this.paintBar(); this.paintArrows();
      });
    }
    // ------------------------------------------------ painting
    lines() { return (this.info && this.info.lines) || []; }
    paintLines() {
      const L = this.lines(), t = this.turn() === "w" ? 1 : -1, p = this.here(), over = this.info && this.info.over; this.$("#anEng").textContent = this.on ? `${Brain.name(this.v)}${this.info && this.info.depth ? ` \u00b7 depth ${this.info.depth}` : ""}` : "Engine off";
      if (over) { this.$("#anLines").innerHTML = `<div class="ln end">${over.winner ? (over.winner === "w" ? "White" : "Black") + " wins: " : "Draw: "}${esc(over.why)}</div>`; return; }
      const want = this.S.lines || 3, h = [];
      for (let i = 0; i < want; i++) {
        const l = L[i]; if (!l) { h.push(`<div class="ln off"><b>\u2026</b><span></span></div>`); continue; }
        const q = p.copy(), out = []; let n = q.full, w = q.turn === 0; for (const u of l.moves.slice(0, 10)) { const m = q.read(u); if (m === null) break; const s = q.san(m); out.push(`${w ? `<em>${n}.</em>` : out.length ? "" : `<em>${n}\u2026</em>`}${esc(s)}`); q.go(m); if (!w) n++; w = !w; }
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
      const cell = (i) => { const l = this.labels[i]; return `<button data-ply="${i + 1}" class="${!b && this.at === i + 1 ? "cur" : ""}">${esc(this.sans[i])}${l && KIND[l.kind] && !["good", "excellent", "forced", "best"].includes(l.kind) ? `<i style="--k:${KIND[l.kind][2]}">${KIND[l.kind][1]}</i>` : ""}</button>`; };
      const N = this.moves.length; let i = 0, n = this.pos[0].full; const side = () => (b ? `<div class="br"><span>${b.sans.map((s, k) => `<button data-br="${k + 1}" class="${b.at === k + 1 ? "cur" : ""}">${esc(s)}</button>`).join("")}</span><button class="btn small" data-do="game">Back to the game</button></div>` : "");
      if (b && b.from === 0) h.push(side());
      if (first && N) { h.push(`<div class="row"><span>${n}.</span><button disabled>\u2026</button>${cell(0)}</div>`); i = 1; n++; if (b && b.from === 1) h.push(side()); }
      for (; i < N; i += 2, n++) { h.push(`<div class="row"><span>${n}.</span>${cell(i)}${i + 1 < N ? cell(i + 1) : ""}</div>`); if (b && (b.from === i + 1 || b.from === i + 2)) h.push(side()); }
      M.innerHTML = h.join(""); const c = M.querySelector(".cur"); if (c) { const r = c.getBoundingClientRect(), R = M.getBoundingClientRect(); if (r.top < R.top + 30 || r.bottom > R.bottom - 10) M.scrollTop += r.top - R.top - R.height / 2; }
    }
    paintNote() {
      const n = this.$("#anNote"), i = this.at - 1, l = !this.branch && i >= 0 ? this.labels[i] : null; if (!l) { n.innerHTML = ""; n.hidden = true; return; }
      const K = KIND[l.kind], e = this.evals[i], bad = ["inaccuracy", "mistake", "blunder"].includes(l.kind), best = e && e.best && this.pos[i].read(e.best) !== null ? this.pos[i].san(e.best) : "";
      n.hidden = false; n.style.setProperty("--k", K[2]); n.innerHTML = `<i>${K[1]}</i><p><b>${esc(this.sans[i])}</b> ${l.kind === "best" ? "is the best move." : l.kind === "great" ? "is the only move that holds everything together." : l.kind === "forced" ? "was the only legal move." : l.kind === "excellent" ? "is excellent." : l.kind === "good" ? "is good." : l.kind === "inaccuracy" ? "is an inaccuracy." : l.kind === "mistake" ? "is a mistake." : "is a blunder."}${best && !["best", "great", "forced"].includes(l.kind) && (bad || l.loss > 1) ? ` Best was <button data-do="game" class="bestwas">${esc(best)}</button>.` : ""}</p>`;
      const w = n.querySelector(".bestwas"); if (w) w.onclick = ev => { ev.stopPropagation(); this.branch = null; this.at = i; this.play(e.best); };
    }
    paintRep() {
      const r = this.$("#anRep"); if (!this.game) { r.innerHTML = ""; return; }
      if (this.running) { r.innerHTML = `<div class="an-run"><span>Reviewing the game</span><div><i style="transform:scaleX(${(this.progress || 0).toFixed(3)})"></i></div></div>${this.graph()}`; this.graphOn(r); return; }
      if (!this.acc) { r.innerHTML = '<button class="btn gold wide" data-do="review">Review this game</button>'; return; }
      const P = this.o.players || { w: "White", b: "Black" }, C = ["great", "best", "excellent", "good", "inaccuracy", "mistake", "blunder"], cnt = c => k => this.labels.filter((l, i) => l && l.kind === k && this.color(i) === c).length, w = cnt("w"), b = cnt("b"), a = x => (x == null ? "\u2013" : x.toFixed(1));
      r.innerHTML = `<div class="an-acc"><div><small>${esc(P.w)}</small><b>${a(this.acc.w)}</b></div><span>Accuracy</span><div><small>${esc(P.b)}</small><b>${a(this.acc.b)}</b></div></div>${this.graph()}<table class="an-cnt"><tr><th></th>${C.map(k => `<th title="${KIND[k][0]}"><i style="--k:${KIND[k][2]}">${KIND[k][1]}</i></th>`).join("")}</tr>${[["w", w, P.w], ["b", b, P.b]].map(([c, f, n]) => `<tr><td>${esc(n)}</td>${C.map(k => `<td class="${f(k) ? "" : "nil"}" title="${KIND[k][0]}">${f(k)}</td>`).join("")}</tr>`).join("")}</table>`; this.graphOn(r);
    }
    graph() {
      const N = this.game, E0 = this.evals, x = i => (N ? (i / N) * 300 : 0), y = v => 64 - v * 0.64; let top = "", dots = ""; for (let i = 0; i <= N; i++) { const e = E0[i]; if (!e) break; top += `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(e.win).toFixed(1)}`; const l = this.labels[i - 1]; if (l && ["mistake", "blunder", "great"].includes(l.kind)) dots += `<circle cx="${x(i).toFixed(1)}" cy="${y(e.win).toFixed(1)}" r="3" fill="${KIND[l.kind][2]}"/>`; }
      const n = E0.findIndex(e => !e), m = (n < 0 ? N : n - 1); return `<svg class="an-graph" viewBox="0 0 300 64" preserveAspectRatio="none">${top ? `<path class="a" d="${top}L${x(Math.max(0, m)).toFixed(1)} 64L0 64z"/><path class="l" d="${top}"/>` : ""}<path class="m" d="M0 32H300"/>${dots}<path class="c" d="M${x(this.branch ? this.branch.from : this.at).toFixed(1)} 0V64"/></svg>`;
    }
    graphOn(r) { const g = r.querySelector(".an-graph"); if (g) g.onpointerdown = e => { const f = q => { const b = g.getBoundingClientRect(); this.branch = null; const k = Math.max(0, Math.min(this.game, Math.round((q.clientX - b.left) / b.width * this.game))); if (k !== this.at) this.go(k, true, k === this.at + 1); }; f(e); const mv = q => f(q), up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); }; addEventListener("pointermove", mv); addEventListener("pointerup", up); }; }
    color(i) { return (i + (this.pos[0].turn ? 1 : 0)) % 2 ? "b" : "w"; }

    // ------------------------------------------------ the review: every position of the game, then a label for every move
    async review() {
      if (this.running) return; this.running = true; this.halt(); this.progress = 0; this.acc = null; this.labels = []; this.evals = []; this.paintRep();
      const N = this.game, strong = !!Brain.engines[this.v], ms = this.S.revTime || (strong ? 160 : 320), hands = strong ? 1 : Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 2) - 1)); let next = 0, done = 0;
      const got = new Array(N + 1);
      const work = async () => {
        while (this.running && next <= N) {
          const i = next++, p = this.pos[i], over = i === N && p.over();       // (a resignation or the clock ends a game, but says nothing about the position)
          const info = over ? { over } : await (this.rev = Brain.think({ v: this.v, fen: this.start, moves: this.moves.slice(0, i), ms, lines: 2 })).done;
          got[i] = white(info, p.turn ? "b" : "w"); if (got[i]) got[i].info = info; done++;
          while (got[this.evals.length]) { const k = this.evals.length; this.evals.push(got[k]); if (k) this.labels[k - 1] = judge(this.evals[k - 1], got[k], this.moves[k - 1], this.color(k - 1), this.pos[k - 1].legal().length); }
          this.progress = done / (N + 1); this.paintRep();
        }
      };
      await Promise.all(Array.from({ length: hands }, work)); const all = this.running && this.evals.length === N + 1; this.running = false;
      if (all) { this.acc = accuracy(this.evals.map(e => e.win), this.moves.slice(0, N).map((_, i) => this.color(i))); if (this.o.onReviewed) this.o.onReviewed(this); }
      this.shown(false, false);
    }
    close() { this.running = false; clearTimeout(this.soon); this.halt(); if (this.rev) this.rev.stop(); }
    /** The game as text: the variant, the start, the moves (and the position on the board, for pasting elsewhere). */
    asText() { const P = this.o.players || {}, L = []; let n = this.pos[0].full, w = !this.pos[0].turn, s = w || !this.moves.length ? "" : `${n}... `; this.sans.slice(0, this.moves.length).forEach(m => { s += (w ? `${n}. ` : "") + m + " "; if (!w) n++; w = !w; }); L.push(`[Variant "${window.Guide.of(this.v).name}"]`); if (P.w) L.push(`[White "${P.w}"]`, `[Black "${P.b}"]`); if (this.start) L.push(`[FEN "${this.start}"]`); if (this.o.result) L.push(`[Result "${this.o.result.winner === "w" ? "1-0" : this.o.result.winner === "b" ? "0-1" : "1/2-1/2"}"]`); return L.join("\n") + "\n\n" + s.trim(); }
  }
  return { Brain, Analysis, win, text, KIND, white, judge, accuracy };
})();
