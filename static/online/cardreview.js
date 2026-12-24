/* Analysis of the games with spell cards (Spellbook, Spell Chess, Minefield, Draft Chess, Hidden Hand, Sacrifice Chess, Ritual Chess, Curse
   Chess): a finished game step by step, with every card, every move, every pick of a draft, every call, offering, ritual and curse judged, and a board on which you go on from any point with both hands open, or set up a duel of your own (/play?analyse=deck).

   The rules are cardgame.js, the thinking is decide() in cardplay.js, in several Web Workers at once, each with a position of its own: first
   quickly for the whole game, then deeply. What a card was worth: the winning chances with it, followed by the best moves, less those without
   it, less what its Tempo would have been worth later. Judged is what the player could know: stepping on a hidden mine is no mistake, and in
   Curse Chess it is known on which file a curse lies.

   A suggestion of the engine (plays()) is { moves, more (how many of them are followed by another one of the same side), line, score, v } and
   maybe { card, sel }, { card, sel, begins } (a ritual), { card, offer, times, plays } (a piece for this card) or { call }. enact() plays it. */
window.CardReview = (() => {
  "use strict";
  const { CARD, ICON, EL, DECK, GAMES } = window.TabulaCards, CG = window.CardGame, CP = window.CardPlay, DK = window.PlayDecks, PR = window.PlayReview, E = window.VEngine, { win, text, Brain, BAD } = PR;
  const K = { ...PR.KIND, info: ["Shows you something", "i", "#7C8FB8"], mine: ["A hidden mine", "\u2739", "#FF7A4D"] }, LOOKS = ["foresight", "spyglass", "scry", "hourglass"], SIDE = ["w", "b"], MAN = ["", "pawn", "knight", "bishop", "rook", "queen", "king"], CURSES = CG.CURSES;
  let X = null;                                            // what online.js lends
  const svg = id => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[id] || ICON.counter}</svg>`, chance = CP.chance, other = c => c ^ 1, nameOf = id => DK.cardOf(id).name, up = t => t.charAt(0).toUpperCase() + t.slice(1), join = l => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}`);
  const spots = sel => ["sq", "from", "to", "a", "b"].filter(k => sel && sel[k]).map(k => sel[k]);
  const where = (id, sel) => (!sel ? "" : sel.sq ? ` ${sel.sq}` : sel.from ? ` ${sel.from}\u2013${sel.to}` : sel.a ? ` ${sel.a} and ${sel.b}` : "");
  const chip = (id, sel, as, more = "") => `<span class="sp-chip" style="--el:${EL[as || id]}">${svg(id)}${nameOf(id)}${where(id, sel)}${more}</span>`;
  /** A suggestion's card in words, for the position g it is played in. */
  const tagOf = (p, g) => {
    if (p.call) return '<span class="sp-chip" style="--el:' + EL.call + '">' + svg("call") + "Call it</span>"; const as = g.as(g.me, p.card); if (p.offer === undefined) return chip(p.card, p.sel, as, p.begins ? ": begin" : "");
    const at = p.plays.map(q => where(p.card, q).trim()).filter(Boolean); return `<span class="sp-chip" style="--el:${EL.altar}">${svg("altar")}${up(MAN[g.p.b[E.square(p.offer)] & 15] || "piece")} ${p.offer}</span>${chip(p.card, null, as, `${p.times > 1 ? ` \u00d7${p.times}` : ""}${at.length ? ` ${at.join(", ")}` : ""}`)}`;
  };
  /** Play what a suggestion has besides its moves. Stops where it can't go on. */
  const enact = (g, p) => { if (p.call) g.call(); else if (p.offer !== undefined) { g.offer(p.offer, p.card); for (const sel of p.plays.length ? p.plays : [{}]) if (g.gift(g.me, p.card)) g.cast(p.card, sel); } else if (p.card) g.cast(p.card, p.sel); return g; };
  const own = p => (p.moves || []).slice(0, 1 + (p.more || 0));                                    // the moves of the side itself
  // what a step was besides a move: its sign, its colour and its name
  const signOf = s => (s.call ? "call" : s.offer ? "altar" : s.card), tint = s => (s.call ? EL.call : s.offer ? EL.altar : EL[s.as] || EL[s.card]), titleOf = s => (s.call ? "Call" : s.offer ? "Offering" : s.begins ? `${nameOf(s.card)} begins` : nameOf(s.card)), does = s => !!(s.card || s.call || s.offer);
  const signed = x => (x > 0 ? "+" : x < 0 ? "\u2212" : "") + Math.abs(x) + "%";

  // ================================================================ the workers
  const crew = {
    idle: [],
    ask(state, how) {
      const w = this.idle.pop() || new Worker(Brain.cards); let over = false, end; const done = new Promise(r => (end = r));
      w.onmessage = e => { if (over) return; over = true; if (this.idle.length < 6) this.idle.push(w); else w.terminate(); if (e.data.error) console.warn("cards:", e.data.error); end(e.data.error ? null : e.data); };
      w.onerror = () => { if (over) return; over = true; w.terminate(); end(null); }; w.postMessage({ do: "cards", id: 1, state, how }); return { done, stop() { if (over) return; over = true; w.terminate(); end(null); } };
    },
    get hands() { return Math.max(1, Math.min(matchMedia("(pointer: coarse)").matches ? 2 : 6, (navigator.hardwareConcurrency || 2) - 1)); },
    rest() { this.idle.splice(1).forEach(w => w.terminate()); },
  };
  /** Look at a position with its cards, deeper round by round: every card at first, then only those that could still be the best, and the one that
      was played. own: { card, sel } or { move }. tell(result) after every round. Returns { done: Promise(the deepest result), stop() }. */
  function study(state, { upto = 14, ms = 3000, own = {}, lines = 3 } = {}, tell = () => {}) {
    let over = false, job = null, got = null; const t0 = performance.now(), left = () => ms - (performance.now() - t0);
    const run = async () => {
      let took = 0;
      for (const depth of [2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]) {
        if (over || depth > upto || (got && left() < took * 1.8)) break; let hand = state.hand;
        if (got && depth > 4) { const top = Math.max(0, got.found.length ? got.found[0].g : 0), keep = new Set(got.found.filter(f => f.own || f.g > top - 0.08).map(f => f.card)); hand = hand.filter(h => keep.has(h.id) || (own.card && h.id === own.card)); }
        const t = performance.now(); job = crew.ask({ ...state, hand }, { all: true, depth, ms: Math.max(400, got ? left() : ms * 2), noise: 0, sees: 1, lines, wary: false, also: own.card ? own : null, move: own.move || null });
        const r = await job.done; if (over || !r) break; took = performance.now() - t; if (r.cut && got) break; r.found = r.found || []; r.lines = r.lines || [];
        if (got) r.found = [...r.found, ...got.found.filter(f => !hand.some(h => h.id === f.card))].sort((a, b) => b.g - a.g); got = { ...r, depth }; tell(got); if (!r.lines.length) break;
      }
      return got;
    };
    return { done: run(), stop() { over = true; if (job) job.stop(); } };
  }

  // ================================================================ what a card or a move was worth
  /** The best thing to do with the cards here, if any of them is worth its Tempo. */
  const topOf = r => (r && r.found && r.found[0] && r.found[0].g > 0.004 ? r.found[0] : null);
  const byLoss = loss => (loss < 2 ? "excellent" : loss < 5 ? "good" : loss < 10 ? "inaccuracy" : loss < 20 ? "mistake" : "blunder");
  /** The label of a step, from what the engine says about the position it was made in: { kind, loss (points of winning chances), best, own, missed }. */
  function judge(s, r) {
    if (!r || r.score === undefined) return null; const top = topOf(r), found = r.found || [];
    if (s.call) { const c = r.call || { odds: CP.BLUFF.share, g: 0 }, bad = !s.right && c.g < -0.012; return { kind: s.right ? (c.odds < 0.36 ? "great" : "best") : bad ? "inaccuracy" : "good", loss: bad ? -100 * c.g : 0, odds: c.odds, top: null }; }        // (a call that is right is right; one that is wrong was worth a try, or not)
    if (s.card || s.offer) {
      if (LOOKS.includes(s.as)) return { kind: "info", loss: 0, top }; const own = found.find(f => f.own); if (!own) return { kind: "good", loss: 0, top };
      if (s.card === "bluff") { const l = 100 * Math.max(0, (top ? top.g : 0) - own.g); return { kind: l < 2 ? (s.fared === "paid" ? "excellent" : "good") : byLoss(l), loss: l < 2 ? 0 : l, top: l < 2 ? null : top, own }; }
      const loss = 100 * Math.max(0, (top ? top.g : 0) - own.g), next = found.find(f => f.card !== own.card), second = Math.max(0, next ? next.g : 0);
      if (loss < 0.5) return { kind: own.g > 0.15 && own.g - second > 0.1 ? "great" : "best", loss: 0, top, own }; let kind = byLoss(loss); if (s.as === "mine" && BAD.includes(kind)) kind = "good";        // (a mine may still go off much later)
      return { kind, loss, top, own };
    }
    const best = r.lines && r.lines[0], own = r.own; if (!best) return null; const c = s.c, had = 100 * chance(best.score), has = own ? 100 * chance(own.score) : had, loss = Math.max(0, had - has), mate = s.now.over && s.now.over.winner === c;
    if (s.boom) return { kind: "mine", loss: 0 }; const P = s.was.sides[c], first = s.was.fresh && (!P.played || (P.gift && P.gift.left)), missed = first && top && top.g >= 0.05 ? top : null, second = r.lines[1];
    let kind = s.was.allowed().length === 1 ? "forced" : mate ? "best" : null;
    if (!kind && loss < 2 && had <= 93 && has >= 50 && !s.was.haste && PR.gives(s.was.p, s.uci) >= 2) kind = "brilliant";
    if (!kind) kind = best.line[0] === s.uci || loss < 0.3 ? (second && had - 100 * chance(second.score) >= 20 && had > 25 && best.line[0] === s.uci ? "great" : "best") : byLoss(loss);
    const l = { kind, loss: kind === "forced" || mate ? 0 : loss, best, missed }; if (missed && missed.g >= 0.1 && !missed.begins && !CURSES.includes(missed.card) && !BAD.includes(kind) && !mate) { l.kind = "miss"; l.loss = Math.max(l.loss, 100 * missed.g); } return l;
  }
  /** A draft, pick by pick: what each card was worth to the hand at that moment, against the best one on the table (decks.js, weigh). The numbers are
      hundredths of a win; a hand that is picked blindly loses about five of them with every pick, a strong bot next to none. */
  function drafted(rec) {
    const left = rec.pool.slice(), H = { w: [], b: [] };
    return rec.picks.map(([side, id]) => {
      const l = DK.weigh(left, H[side], H[side === "w" ? "b" : "w"]), i = l.findIndex(x => x.id === id), loss = l[0].v - l[i].v, c = side === "w" ? 0 : 1; left.splice(left.indexOf(id), 1); H[side].push(id);
      return { c, id, best: l[0], own: l[i], loss, kind: i === 0 || loss < 0.3 ? (l.length > 1 && !i && l[0].v - l[1].v >= 5 ? "great" : "best") : loss < 2 ? "excellent" : loss < 4.5 ? "good" : loss < 7.5 ? "inaccuracy" : loss < 12 ? "mistake" : "blunder" };
    });
  }
  /** Accuracy of a side: every step's loss as the main review counts it, between the plain and the harmonic mean. */
  function accuracy(losses) { if (!losses.length) return null; const a = losses.map(d => Math.max(1, Math.min(100, 103.1668 * Math.exp(-0.04354 * d) - 2.1669))); return (a.reduce((x, y) => x + y, 0) / a.length + a.length / a.reduce((x, y) => x + 1 / y, 0)) / 2; }

  // ================================================================ the board with everything beside it
  const VISTA = new WeakMap();                             // what the engine saw in a position, by its game (a game that goes on from it starts with nothing)
  class CardAnalysis {
    /** o: { kind, board, side, bar, rec (a finished game's record) or game (a CardGame to start from), players, you ("w" or "b"), title, review, onBack, backText } */
    constructor(o) {
      this.o = o; this.kind = o.kind; this.v = o.kind; this.bd = o.board; this.S = X.S; this.you = o.you === "b" ? 1 : 0; const r = o.rec ? CG.replay(o.rec) : null; this.first = r ? (r.steps.length ? r.steps[0].was : r.game) : o.game; this.steps = r ? r.steps : [];
      this.draft = o.rec && o.rec.pool && o.rec.picks ? drafted(o.rec) : null; this.pickAt = null; this.giving = false; this.steps.forEach((s, i) => { s.first = !i || this.steps[i - 1].now.me !== this.steps[i - 1].was.me || this.steps[i - 1].c !== s.c; }); if (r && r.stopped) console.warn("replay:", r.stopped);
      this.game = this.steps.length; this.branch = null; this.at = 0; this.on = true; this.info = null; this.job = null; this.running = false; this.deep = null; this.acc = null; this.turnNo = 0; this.sel = null; this.shell(); this.go(o.review ? this.game : o.at || 0, false); if (o.review && this.game) this.review();
    }
    // where we are: on the game (at), or on a line of your own that left it (branch: { from, steps, at })
    lately() { const b = this.branch; return b ? b.steps[b.at - 1] : this.at ? this.steps[this.at - 1] : null; }
    g() { const s = this.lately(); return s ? s.now : this.first; }
    here() { const g = this.g(); return { view: () => this.view(g, this.lately()), fen: () => g.p.fen() }; }
    turn() { return SIDE[this.g().me]; }

    shell() {
      const o = this.o, u = window.Guide.of(this.kind), nav = (k, t, d) => `<button data-nav="${k}" title="${t}" aria-label="${t}"><svg viewBox="0 0 24 24"><path d="${d}"/></svg></button>`;
      o.side.innerHTML = `<div class="an-head"><span class="em">${u.emblem}</span><div><b>${X.esc(o.title || "Analysis")}</b><small id="anEng"></small></div><button class="tgl on" id="anOn" title="Engine on or off" aria-label="Engine on or off"><i></i></button></div>
        <div class="an-lines cr-lines" id="anLines"></div><div class="cr-hands" id="crHands"></div>${this.game ? PR.TABS : ""}<div class="an-rep" id="anRep"></div><div class="an-moves cr-moves" id="anMoves"></div><div class="an-note" id="anNote"></div>
        <div class="an-nav">${nav(0, "To the start", "M6 5v14M18 6l-8 6 8 6")}${nav(-1, "Back (left arrow)", "m15 6-7 6 7 6")}${nav(1, "Forward (right arrow)", "m9 6 7 6-7 6")}${nav(9, "To the end", "M18 5v14M6 6l8 6-8 6")}<button data-do="flip" title="Turn the board (F)" aria-label="Turn the board"><svg viewBox="0 0 24 24"><path d="M7 4v14M4 15l3 3 3-3M17 20V6M14 9l3-3 3 3"/></svg></button></div>
        <div class="an-acts">${o.onBack ? `<button class="btn" data-do="back">${X.esc(o.backText || "Back")}</button>` : ""}<button class="btn" data-do="copy">Copy</button>${this.saved ? '<button class="btn gold" data-do="restore">The game</button>' : ""}<button class="btn" data-do="setup">${this.kind === "curse" ? "Position" : this.game ? (this.kind === "ritual" ? "Change rituals" : "Change cards") : "Set up"}</button>${this.game ? "" : '<button class="btn" data-do="clear">Start again</button>'}</div>`;
      this.$ = q => o.side.querySelector(q); this.tab(this.game && this.show ? this.show : "moves"); o.side.onclick = e => this.click(e); this.bd.on.move = u => this.play(u); this.bd.on.pre = null; this.bd.on.hand = null; this.bd.look.sideways = this.bd.look.eatsOwn = false; this.bd.setPre(null);
      const up_ = () => { if (!this.down) return; setTimeout(() => { this.down = false; if (this.stale && !this.gone) this.paint(true); }, 0); }; o.side.onpointerdown = () => { this.down = true; clearTimeout(this.downT); this.downT = setTimeout(up_, 4000); }; o.side.onpointerup = o.side.onpointercancel = up_; document.addEventListener("pointerup", this.up_ = up_);      // (the engine doesn't redraw a button while it is being pressed)
      o.side.onpointerover = e => { const c = e.target.closest("[data-hand]"); clearTimeout(this.peekT); if (!c || e.pointerType === "touch" || (this.sel === c.dataset.hand && +c.dataset.side === this.g().me)) { DK.peek(null); return; } this.peekT = setTimeout(() => { if (c.isConnected) this.large(c); }, 380); }; o.side.onpointerleave = () => { clearTimeout(this.peekT); DK.peek(null); };
    }
    tab(t, chosen) { PR.Analysis.prototype.tab.call(this, t, chosen); }
    large(c) { const g = this.g(), id = c.dataset.hand, s = +c.dataset.side, no = s === g.me ? g.why(s, id) : "", f = s === g.me && this.info && (this.info.found || []).find(x => x.card === id); DK.peek(c, id, { cost: this.sign(g, s, id), say: this.words(id), note: no || (f ? `Best${where(id, f.sel) ? ` on${where(id, f.sel)}` : ""}: ${signed(Math.round(100 * f.g))}` : "") }); }
    words(id) { return this.first.R.book || !CARD[id] ? DK.words(id, this.kind).text : CARD[id].text.replace(" (or an ultimate)", ""); }
    sign(g, c, id) { return g.R.free ? null : g.R.book && id === "mirror" && !g.sides[c ^ 1].last ? "=" : g.cost(id, c); }
    click(e) {
      const at = q => e.target.closest(q), n = at("[data-nav]"), d = at("[data-do]"), m = at("[data-step]"), l = at("[data-play]"), b = at("[data-br]"), a = at("[data-art]"), pk = at("[data-pick]"), k = at("[data-kind]"), h = at("[data-hand]"), tb = at("[data-tab]"); if (DK.wasHeld()) return; if (tb) { this.tab(tb.dataset.tab, true); this.paintMoves(); return; }
      if (at("#anOn")) { this.on = !this.on; this.$("#anOn").classList.toggle("on", this.on); this.halt(); if (this.on) this.think(); else { this.info = null; this.paint(); } return; }
      if (a) { this.act(a.dataset.art); return; } if (pk) { this.branch = null; this.pickAt = +pk.dataset.pick; this.go(0); return; }
      if (k) { this.jump(k.dataset.kind, +k.dataset.side); return; } if (n) { const x = +n.dataset.nav; this.step(x === 0 ? -999 : x === 9 ? 999 : x); return; } if (m) { this.branch = null; this.go(+m.dataset.step); return; } if (b) { this.branch.at = +b.dataset.br; this.shown(); return; }
      if (l) { this.follow(this.plays()[+l.dataset.play]); return; } if (h) { DK.peek(null); if (+h.dataset.side !== this.g().me) { X.toast("It is the other side's turn.", 1500); return; } this.pick(h.dataset.hand); return; } if (!d) return; const w = d.dataset.do;
      if (w === "flip") { this.bd.turnTo(!this.bd.flipped); this.paintBar(); this.paintHands(); } else if (w === "back") this.o.onBack(); else if (w === "game") { const f = this.branch.from; this.branch = null; this.go(f); } else if (w === "review") this.review(); else if (w === "copy") this.copy(); else if (w === "setup") this.setup(); else if (w === "restore") this.restore(); else if (w === "clear") this.reset();
    }
    jump(kind, c) { const N = this.game; for (let k = 1; k <= N; k++) { const i = (this.at - 1 + k + N) % N, s = this.steps[i]; if (s.label && s.label.kind === kind && s.c === c) { this.branch = null; this.go(i + 1); return; } } }
    step(k) {
      const b = this.branch; if (b) { const t = b.at + k; if (t <= 0) { const f = b.from; this.branch = null; this.go(k < -1 ? 0 : f); } else { b.at = Math.min(b.steps.length, t); this.shown(k === 1); } return; }
      const N = this.steps.length, to = Math.max(0, Math.min(N, this.at + k)); if (to !== this.at) this.go(to, true, k === 1);
    }
    /** What became of a Bluff: "called", "paid" (nobody called it), or nothing yet. */
    fared(s) { if (s.card !== "bluff") return ""; const b = this.branch, L = b ? [...this.steps.slice(0, b.from), ...b.steps] : this.steps, i = L.indexOf(s), t = i < 0 ? null : L.slice(i + 1).find(x => x.c !== s.c); return !t ? "" : t.call ? "called" : "paid"; }
    judge(s, r) { s.fared = this.fared(s); return judge(s, r); }
    go(at, animate = true, forward = false) { if (at) this.pickAt = null; if (at !== this.at && !this.chose && this.show === "report") this.tab("moves"); this.at = at; this.shown(forward, animate); }
    reset(game) { this.halt(); this.first = game || new CG(this.kind, { hands: this.kind === "curse" ? [] : this.first.sides.map(s => s.hand.slice()), fen: undefined, timed: true }); if (!game) this.first.sides.forEach((s, c) => { s.tempo = s.guess = this.first.R.begin[c]; }); this.steps = []; this.game = 0; this.branch = null; this.acc = null; this.deep = null; this.go(0, false); }

    // ------------------------------------------------ playing on
    /** A move or a card from here: along the game when it is the game's own, otherwise a line of your own. */
    add(make) {
      const was = this.g(), now = was.clone(); let s; try { s = make(now); } catch (e) { X.toast(e.message, 2200); X.snd("no"); this.shown(false); return false; }
      s = { ...s, was, now, first: now.log.length === 1 || !this.lately() || this.lately().c !== s.c || this.lately().now.me !== this.lately().was.me }; if (now.me !== was.me && this.kind === "mines") now.give(now.me, now.due(now.me).filter(id => id === "mine"));
      const b = this.branch, L = b ? b.steps : this.steps, i = b ? b.at : this.at, next = L[i], same = next && next.uci === s.uci && next.card === s.card && next.offer === s.offer && next.gift === s.gift && !!next.call === !!s.call && JSON.stringify(next.sel || {}) === JSON.stringify(s.sel || {});
      if (same) { if (b) b.at++; else this.at++; } else if (b) { b.steps.length = b.at; b.steps.push(s); b.at++; } else if (!this.game) { this.steps.length = this.at; this.steps.push(s); this.at++; } else this.branch = { from: this.at, steps: [s], at: 1 }; this.shown(true); return true;
    }
    play(u) { this.sel = null; return this.add(g => g.push(u)); }
    cast(id, sel) { this.sel = null; return this.add(g => g.cast(id, sel || {})); }
    /** One of the engine's suggestions, with its card and the moves that belong to it. */
    follow(p) {
      if (!p) return; const c = this.g().me, on = () => this.g().me === c && !this.g().over; if (p.call) { this.act("call"); return; }
      if (p.offer !== undefined) { if (!this.add(g => g.offer(p.offer, p.card))) return; for (const sel of p.plays.length ? p.plays : [{}]) if (on() && this.g().gift(c, p.card) && !this.cast(p.card, sel)) return; } else if (p.card && !this.cast(p.card, p.sel)) return;
      for (const u of own(p)) if (!on() || !this.play(u)) return;
    }
    /** Calling a card a Bluff, or going to the altar with a piece. */
    act(w) {
      const g = this.g(), c = g.me, no = w === "call" ? g.callWhy(c) : g.altarWhy(c); if (this.giving) { this.giving = false; this.shown(false, false); return; } if (no) { X.toast(no, 2200); X.snd("no"); return; }
      if (w === "call") { this.add(x => x.call()); return; } this.bd.endDuck(); this.sel = null; this.giving = true; X.snd("drop"); this.paintHands(); X.toast("Which card is the offering for?", 1800);
    }
    /** The altar, with the card chosen: now the piece. */
    give(id) {
      const g = this.g(), c = g.me; if (!g.worthy(c, id)) { X.toast("An offering is wasted on this card now.", 2200); X.snd("no"); return; } const L = g.offerings(c).filter(s => g.worth(c, id, s)[1] <= g.sides[c].tempo); if (!L.length) { X.toast("There is no piece you could give up for it now.", 2200); X.snd("no"); return; }
      const v = this.view(g, null), T = s => { const [n, pay] = g.worth(c, id, s); return (g.p.b[s] & 15) === 1 ? (pay ? `${pay}` : n > 1 ? `\u00d7${n}` : "free") : `\u00d7${n}`; }; v.marks.push(...L.map(s => [E.name(s), "offered", `<i class="aura" style="--el:${EL.altar}"></i>`, `<i class="tagged worth" style="--el:${EL.altar}"><b>${T(s)}</b></i>`]));
      this.sel = id; X.snd("drop"); this.paintHands(); this.bd.show(v, { animate: false }); this.bd.aimAt(L.map(E.name), null, sq => { this.giving = false; if (this.add(x => x.offer(sq, id))) this.onward(id); }, () => this.shown(false, false), EL.altar);
    }
    /** A card that has been paid for works more than once: on to its next square. */
    onward(id) { const g = this.g(); if (g.gift && !g.over && g.gift(g.me, id)) this.pick(id); }
    /** A card from the hand: where it can go lights up on the board. */
    pick(id) {
      if (this.giving) { this.bd.endDuck(); this.give(id); return; } const g = this.g(), c = g.me, no = g.why(c, id); this.bd.endDuck(); if (this.sel === id) { this.sel = null; this.paintHands(); return; } if (no) { X.toast(no, 2200); X.snd("no"); return; }
      const W = g.ways(id), keys = W.length ? Object.keys(W[0]) : []; if (!W.length) { X.toast("There is nothing to play it on.", 2200); X.snd("no"); return; } const put = sel => { if (this.cast(id, sel)) this.onward(id); }; if (!keys.length) { this.cast(id, {}); return; }
      this.sel = id; X.snd("drop"); this.paintHands(); const col = EL[g.as(c, id)], off = () => { this.sel = null; this.paintHands(); this.shown(false, false); };
      if (keys.length === 1) { this.bd.aimAt(W.map(w => w.sq), null, sq => put({ sq }), off, col); return; }
      const [a, b] = keys, both = a === "a", firsts = new Set(W.flatMap(w => (both ? [w.a, w.b] : [w.from]))); this.bd.aimAt([...firsts], null, one => { const to = W.filter(w => w[a] === one).map(w => w[b]).concat(both ? W.filter(w => w.b === one).map(w => w.a) : []); this.bd.aimAt(to, one, two => put(both ? { a: one, b: two } : { from: one, to: two }), off, col); }, off, col);
    }

    // ------------------------------------------------ showing a position
    view(g, s) {
      const v = g.p.view(), m = []; v.last = s && s.uci ? [s.uci.slice(0, 2), s.uci.slice(2, 4)] : null; for (const x of g.mines) m.push([E.name(x.sq), x.owner === this.you ? "mine" : "mine foe", svg("mine")]);
      const had = new Set(); for (const r of g.rules) if (r.sq !== null && !had.has(r.sq + r.kind)) { had.add(r.sq + r.kind); m.push([E.name(r.sq), r.kind === "frost" ? "frost" : "aegis", svg(r.kind)]); } if (s && does(s)) for (const q of s.offer ? [s.offer] : spots(s.sel)) m.push([q, "aim", ""]);
      const A = window.PlayArts.of(this.kind); if (A.marks && (g.rites || g.laid)) m.push(...A.marks({ you: SIDE[this.you], result: {}, spell: g.rites ? { rites: g.rites.map(r => ({ sq: E.name(r.sq), owner: SIDE[r.owner], id: r.id, n: r.n, age: r.age, on: g.out(r.owner, r.sq) })) } : { hints: [], curses: g.laid.map(x => ({ sq: E.name(x.sq), kind: x.kind, owner: SIDE[x.owner] })), hexes: g.p.marks().hexes } })); v.marks = m; return v;
    }
    shown(forward = false, animate = true) {
      const g = this.g(), s = this.lately(), v = this.view(g, s); this.sel = null; this.giving = false; this.bd.endDuck(); this.bd.show(v, { animate, blast: forward && s && s.boom ? s.uci.slice(2, 4) : null }); if (forward && s) { if (does(s)) { X.snd(s.fizzled || (s.call && !s.right) ? "fizzle" : s.offer ? "altar" : s.call ? "free" : s.begins ? "charge" : CURSES.includes(s.card) ? "curse" : ["frost", "blizzard"].includes(s.as) ? "ice" : "spell"); this.sparkle(s); } else { X.played(s.san, v, this.bd); if ((s.fate || []).some(f => f[2] === "struck")) X.snd("curse"); } }
      this.bd.allow(g.over ? "none" : "move", g.allowed(), v.turn); this.info = (this.on && VISTA.get(g)) || null; this.halt(); this.badge(); this.paint(); clearTimeout(this.soon); this.soon = setTimeout(() => this.think(), forward ? 80 : 160);
    }
    sparkle(s) { const col = tint(s), q = s.offer ? [s.offer] : spots(s.sel); for (const x of q) { const [a, b, w] = this.bd.spot(x); X.fx.ring(a, b, col, w * 0.9, 4, 0); } }
    /** Where the badge of a step goes: the square of the move or the card, or beside the king of whoever played it. */
    spot(s) { const q = s.uci ? [s.uci.slice(2, 4)] : s.offer ? [s.offer] : spots(s.sel); return q.length ? q[q.length - 1] : E.name(s.now.p.kings[s.c]); }
    badge() { const s = this.lately(), l = s && s.label, on = l && K[l.kind] && this.S.labels !== false; this.bd.label(on ? this.spot(s) : null, on ? l.kind : null, on ? K[l.kind][1] : null); this.paintNote(); }

    // ------------------------------------------------ thinking
    halt() { this.turnNo++; this.idle = false; clearTimeout(this.fillT); if (this.job) { this.job.stop(); this.job = null; } }
    own(s) { return s.call ? {} : s.offer ? { offer: s.offer, card: s.gift } : s.card ? { card: s.card, sel: s.sel } : { move: s.uci }; }
    think() {
      if (!this.on || this.running || this.gone) return; const g = this.g(), s = this.lately(), me = ++this.turnNo, mine = () => me === this.turnNo && !this.gone;
      const main = () => { this.later(me, 500); if (g.over) { this.idle = true; return; } const j = this.job = study(g.state(true), { ms: 1000 * (this.S.anaTime || 20), lines: Math.max(2, this.S.lines || 3) }, r => { if (!mine()) return; const had = VISTA.get(g); if (!had || r.depth >= had.depth) { VISTA.set(g, r); this.info = r; this.paint(true); } }); j.done.then(() => { if (this.job === j && mine()) this.idle = true; }); };
      if (s && !s.label && !this.deep) { this.job = study(s.was.state(), { upto: 5, ms: 1100, own: this.own(s), lines: 2 }); this.job.done.then(r => { if (!mine()) return; if (r) { s.seen = r; s.label = this.judge(s, r); this.badge(); this.paintMoves(); } main(); }); } else main();
    }
    /** Steps that went by too quickly for a label get it while you stay here, one after another, beside the search for the board. */
    gap() {
      const b = this.branch, L = b ? [...this.steps.slice(0, b.from), ...b.steps] : this.steps, here = b ? b.from + b.at : this.at, far = crew.hands > 2 ? 400 : 16, free = s => !s.label && (s.tried || 0) < 2;
      for (let k = here; k >= 1 && k > here - far; k--) if (free(L[k - 1])) return L[k - 1]; for (let k = here + 1; k <= L.length && k <= here + far; k++) if (free(L[k - 1])) return L[k - 1]; return null;
    }
    later(me, ms) { clearTimeout(this.fillT); this.fillT = setTimeout(() => this.fill(me), ms); }
    async fill(me) {
      if (this.gone || me !== this.turnNo || !this.on || this.running || this.deep || this.aside || this.S.labels === false || this.S.fillIn === false) return; const s = this.gap(); if (!s) return; if (crew.hands < 2 && !this.idle) { this.later(me, 900); return; }
      s.tried = (s.tried || 0) + 1; const a = this.aside = study(s.was.state(), { upto: 5, ms: 1000, own: this.own(s), lines: 2 }), r = await a.done; if (this.aside === a) this.aside = null; if (this.gone) return;
      if (r && !s.label) { s.seen = s.seen || r; s.label = this.judge(s, r); this.badge(); this.paintMoves(); } if (!this.running && !this.deep) this.later(this.turnNo, me === this.turnNo ? 80 : 900);
    }
    /** What the engine suggests here, the best first: with a card (played and followed by its moves) or without one. */
    plays() {
      const r = this.info; if (!r || !r.lines) return []; const w0 = r.score === undefined ? 0.5 : chance(r.score), seen = new Set(), out = [];
      for (const f of r.found || []) { const k = f.card + (f.offer === undefined ? "" : "*"); if (seen.has(k)) continue; seen.add(k); out.push({ ...f, moves: f.moves || [], line: f.line || [], v: w0 + f.g }); }
      if (r.call && r.call.g > 0) out.push({ call: true, score: r.score, mate: null, moves: [], line: [], v: w0 + r.call.g, g: r.call.g });
      r.lines.forEach(l => out.push({ score: l.score, mate: l.mate, moves: l.line.slice(0, 1 + (l.more || 0)), more: l.more, line: l.line, v: chance(l.score) })); out.sort((a, b) => b.v - a.v); const n = Math.max(2, this.S.lines || 3), top = out.slice(0, n); const bare = p => !p.card && !p.call; if (!top.some(bare)) { const q = out.find(bare); if (q) top[top.length - 1] = q; } return top;
    }
    /** A line in words, from the position the card leaves. */
    talk(p) { if (p.call) return `It was a Bluff: ${GAMES.hidden.call} Tempo go over.`; let g = this.g(); try { if (p.card) g = enact(g.clone(), p); } catch (e) { return ""; } let q = g.p.copy(), n = q.full, out = []; p.line.slice(0, 7).forEach((u, i) => { const m = q.read(u); if (m === null) return; const w = q.turn === 0; out.push(`${w ? `<em>${q.full}.</em>` : i ? "" : `<em>${n}\u2026</em>`}${X.esc(q.san(m))}`); q.go(m); if (i < (p.more || 0)) q.pass(); }); return out.join(" "); }

    // ------------------------------------------------ painting
    paint(live = false) { if (live && this.down) { this.stale = true; return; } this.stale = false; this.paintLines(); this.paintBar(); this.paintHands(); this.paintArrows(); if (!live) { this.paintMoves(); this.paintRep(); } }
    paintLines() {
      const L = this.$("#anLines"), g = this.g(), t = g.me ? -1 : 1, r = this.info; this.$("#anEng").textContent = this.on ? `Tabula engine${r && r.depth ? `, depth ${r.depth}` : ""}` : "Engine off";
      if (g.over) { L.innerHTML = `<div class="ln end">${g.over.winner === null ? "Draw: " : `${CG.SIDE[g.over.winner]} wins: `}${X.esc(g.over.why)}</div>`; return; } if (!this.on) { L.innerHTML = ""; return; } const P = this.plays(), n = Math.max(2, this.S.lines || 3), h = [];
      for (let i = 0; i < n; i++) { const p = P[i]; if (!p) { h.push('<div class="ln off"><b>\u2026</b><span></span></div>'); continue; } const m = p.mate == null ? null : p.mate * t, s = p.score * t; h.push(`<button class="ln" data-play="${i}"><b class="${(m != null ? m > 0 : s >= 0) ? "w" : "b"}">${text(s, m)}</b><span>${p.card || p.call ? tagOf(p, g) + " " : ""}${p.offer && innerWidth < 560 ? "" : this.talk(p)}</span>${p.card || p.call ? `<em class="${p.g > 0.004 ? "up" : ""}">${signed(Math.round(100 * p.g))}</em>` : ""}</button>`); } L.innerHTML = h.join("");
    }
    /** White's chances on the board, without the cards still in the hands. */
    white() { const g = this.g(), r = this.info || VISTA.get(g) || (this.next() || {}).seen; if (g.over) return { win: g.over.winner === null ? 50 : g.over.winner ? 0 : 100, end: true }; if (!r || r.score === undefined) return null; const t = g.me ? -1 : 1, b = r.lines && r.lines[0]; return { win: win(r.score * t, b && b.mate != null ? b.mate * t : null), cp: r.score * t, mate: b && b.mate != null ? b.mate * t : null }; }
    next() { return this.branch ? this.branch.steps[this.branch.at] : this.steps[this.at]; }
    paintBar() { const b = this.o.bar; if (!b) return; const v = this.white(), w = v ? v.win : 50; b.classList.toggle("flip", this.bd.flipped); b.querySelector("i").style.transform = `scaleY(${(w / 100).toFixed(4)})`; const n = b.querySelector("b"); n.textContent = v ? (v.end ? (v.win === 50 ? "\u00bd" : v.win ? "1\u20130" : "0\u20131") : text(v.cp, v.mate).replace(/^[+\u2212]/, "")) : ""; n.className = w >= 50 ? "w" : "b"; }
    paintArrows() {
      const p = this.on && this.S.arrows !== false && !this.bd.stage ? this.plays()[0] : null; const gift = p && p.offer, q = p && p.card && (gift || (p.sel && p.sel.sq)); this.bd.plan(q || null, q ? DK.svg(gift ? "altar" : p.card) : "", q ? (gift ? EL.altar : EL[p.card]) : ""); if (!p) { this.bd.arrows([]); return; } const A = [], side = this.turn(); for (const s of gift ? p.plays : [p.sel || {}]) { if (s.from) A.push({ from: s.from, to: s.to, kind: "hint", w: 12, side }); if (s.a) A.push({ from: s.a, to: s.b, kind: "hint", w: 12, side }); }
      own(p).forEach((u, i) => A.push({ from: u.slice(0, 2), to: u.slice(2, 4), kind: i ? "alt" : "best", w: i ? 10 : 14, side })); this.bd.arrows(A.reverse());
    }
    paintHands() {
      const g = this.g(), H = this.$("#crHands"), P = this.o.players || { w: "White", b: "Black" }, found = (this.info && this.info.found) || [], order = this.bd.flipped ? [0, 1] : [1, 0];
      H.innerHTML = order.map(c => {
        const d = g.sides[c], now = g.me === c && !g.over, mines = g.R.mineEvery ? d.hand.filter(x => x === "mine").length : 0, seen = new Set();
        const over = g.over || !now, art = this.kind === "hidden" && now && g.callWhy(c) === null ? ["call", "Call it", true] : this.kind === "altar" ? ["altar", !d.altar ? "Used" : "Altar", d.altar && !over && d.turns >= GAMES.altar.opens, d.altar && !g.over && d.turns < GAMES.altar.opens ? `in ${GAMES.altar.opens - d.turns} turn${GAMES.altar.opens - d.turns === 1 ? "" : "s"}` : ""] : null, gift = d.gift && d.gift.left ? d.gift : null, best = art && art[2] && this.info ? (art[0] === "call" ? this.info.call : found.find(x => x.offer !== undefined)) : null;
        return `<div class="cr-hand ${now ? "now" : ""}"><div class="cr-who"><i class="${SIDE[c]}"></i><b>${X.esc(P[SIDE[c]])}</b>${g.R.free ? "" : `<span title="Tempo">${d.tempo}<small> Tempo</small></span>`}${d.counter ? `<span class="traps" title="A Counterspell is set">${svg("counter")}</span>` : ""}${art ? `<button class="cr-art ${art[2] ? "" : "off"} ${this.giving && now ? "on" : ""}" data-art="${art[0]}" ${art[2] ? "" : "disabled"} style="--el:${EL[art[0]]}">${svg(art[0])}${art[1]}${best ? `<em class="${best.g > 0.004 ? "up" : ""}">${signed(Math.round(100 * best.g))}</em>` : art[3] ? `<em>${art[3]}</em>` : ""}</button>` : ""}</div><div class="cr-cards ${d.hand.length > 6 ? "seven" : ""}">${d.hand.map(id => {
          if (id === "mine" && mines && seen.has(id)) return ""; seen.add(id); const no = now ? (this.giving ? (g.worthy(c, id) ? null : "x") : g.why(c, id)) : "x", f = now && found.find(x => x.card === id && (x.offer !== undefined) === this.giving), x = f ? Math.round(100 * f.g) : null, look = now && LOOKS.includes(id);
          return `<button class="cr-card ${no ? "off" : ""} ${this.sel === id && now ? "sel" : ""}" data-hand="${id}" data-card="${id}" data-side="${c}" style="--el:${EL[id]}" aria-label="${nameOf(id)}">${DK.face(id, this.look(g, c, id, mines))}<em class="${x > 0 ? "up" : ""}">${x !== null && !no ? signed(x) : look && !no ? "?" : ""}</em></button>`; }).join("") || "<small>No cards</small>"}</div></div>`; }).join("");
    }
    /** How a card in a hand looks: its price, or how far a ritual is, or where a curse lies. */
    look(g, c, id, mines = 0) {
      const o = { cost: this.sign(g, c, id), rest: g.resting(c, id), count: mines > 1 && id === "mine" ? mines : 0 }, r = g.rite && g.rite(c, id), x = g.lies && g.lies(c, id), d = g.sides[c]; if (id === "bluff") o.of = GAMES.hidden.rest;
      if (g.rites) Object.assign(o, r ? { cost: null, charge: r.n, of: CG.RITES[id], on: E.name(r.sq) } : { cost: null, turns: CG.RITES[id] }); if (g.laid) Object.assign(o, { cost: null, of: GAMES.curse.rest[id], lies: x ? E.name(x.sq) : null }); if (d.gift && d.gift.left && d.gift.card === id) o.times = d.gift.left > 1 ? d.gift.left : 0; return o;
    }
    /** What a pick of the draft was worth, in words. */
    pickNote(n) {
      const p = this.draft[this.pickAt], Q = K[p.kind], nm = `<b>${nameOf(p.id)}</b>`, say = { great: `is the pick of the table: ${p.own.why}.`, best: `is the best pick: ${p.own.why}.`, excellent: "is an excellent pick.", good: "is a good pick.", inaccuracy: "isn't the best pick.", mistake: "is a mistake.", blunder: "is a blunder." }[p.kind];
      n.hidden = false; n.style.setProperty("--k", Q[2]); n.innerHTML = `<i>${Q[1]}</i><p>Pick ${this.pickAt + 1}: ${nm} ${say}${p.own.not && BAD.includes(p.kind) ? ` ${up(p.own.not)}.` : ""}${p.best.id !== p.id && p.loss >= 2 ? ` Better ${chip(p.best.id, null)}: ${p.best.why}.` : ""}</p>`;
    }
    paintNote() {
      const n = this.$("#anNote"), s = this.lately(), l = s && s.label; if (!s && this.draft && this.pickAt !== null) { this.pickNote(n); return; } if (!l) { n.innerHTML = ""; n.hidden = true; return; } const Q = K[l.kind], say = p => { const g = s.was.clone(), w = []; try { if (p.card) enact(g, p); for (const u of own(p)) { if (g.over || g.me !== s.c) break; w.push(g.push(u).san); } } catch (e) {} return w.join(", "); };
      const act = does(s), pct = l.own ? signed(Math.round(100 * l.own.gain)) : "", gains = l.own && l.own.gain > 0.005, what = s.call ? "<b>The call</b>" : s.offer ? `<b>The ${MAN[s.piece]} on ${s.offer} for ${nameOf(s.gift)}</b>${s.n > 1 ? `, which works ${s.n === 2 ? "twice" : `${s.n} times`},` : ""}` : s.begins ? `<b>${nameOf(s.card)}</b> on the ${MAN[s.was.p.b[E.square(s.sel.sq)] & 15]} ${s.sel.sq}` : s.card ? `<b>${nameOf(s.card)}</b>${s.card === "mirror" && s.as !== "mirror" ? `, as ${nameOf(s.as)},` : ""}${where(s.card, s.sel)}` : `<b>${X.esc(s.san)}</b>`, to = act ? (l.top && l.kind !== "best" && l.kind !== "great" && l.kind !== "info" ? l.top : null) : l.missed && (l.kind === "miss" || l.kind === "best" || l.kind === "great") ? l.missed : BAD.includes(l.kind) || l.loss > 1.5 ? (l.missed && l.missed.g > 0.1 ? l.missed : l.best ? { moves: l.best.line.slice(0, 1 + (l.best.more || 0)), more: l.best.more } : null) : null;
      const verdict = s.call ? (s.right ? "caught a Bluff." : "hit a real card.") + ` From what was known, a Bluff was ${Math.round(100 * l.odds)}% likely.`
        : s.card === "bluff" ? (BAD.includes(l.kind) ? "gives away the turn's card: there was something better to play." : "costs nothing, and they have to guess.") + ({ called: ` It was called: ${GAMES.hidden.call} Tempo lost.`, paid: ` Nobody called it: ${GAMES.hidden.pays} Tempo.` }[s.fared] || "")
        : s.offer ? { best: `is the best offering here${gains ? `: ${pct} on the board` : ""}.`, great: `is a great offering: ${pct} on the board.`, excellent: "is an excellent offering.", good: "is a good offering.", inaccuracy: "costs a little more than it brings.", mistake: "is a mistake: the piece was worth more.", blunder: "is a blunder: the piece was worth far more." }[l.kind]
        : s.begins ? { best: "is the best ritual to begin here.", great: "is a great ritual to begin here.", excellent: "is an excellent ritual to begin.", good: "is a good ritual to begin.", inaccuracy: "isn't the best ritual to begin here.", mistake: "is a mistake here.", blunder: "is a blunder here." }[l.kind]
        : CURSES.includes(s.card) ? { best: "is the best curse to lay here.", great: "is a great curse: they are bound to come there.", excellent: "is an excellent curse.", good: "lies well there.", inaccuracy: "could lie on a better square.", mistake: "is a mistake here.", blunder: "is a blunder here." }[l.kind]
        : s.card ? { best: l.own && l.own.gain > 0.005 ? `is the best card here: ${signed(Math.round(100 * l.own.gain))} on the board.` : "is the best card here.", great: `is a great card: ${signed(Math.round(100 * (l.own ? l.own.gain : 0)))} on the board.`, excellent: "is an excellent card.", good: "is a good card.", info: "shows you something. The engine can't put a number on that.", inaccuracy: l.own && l.own.gain < 0.01 ? "changes little here." : "isn't the best use of the turn.", mistake: "is a mistake here.", blunder: "is a blunder here." }[l.kind]
        : { brilliant: "is brilliant: it gives up material, and it works.", best: "is the best move.", great: "is the only move that holds everything together.", forced: "was the only move.", excellent: "is excellent.", good: "is good.", inaccuracy: "is an inaccuracy.", mistake: "is a mistake.", blunder: "is a blunder.", miss: "lets a chance go.", mine: "steps on a hidden mine. Nobody could know that." }[l.kind];
      const foe = CG.SIDE[s.c ^ 1], fate = (s.fate || []).map(([k, q, w]) => ({ struck: ` ${foe}'s hidden ${nameOf(k)} strikes there${BAD.includes(l.kind) ? "" : ": only its file was known"}.`, wasted: ` ${foe}'s ${nameOf(k)} on ${q} finds nothing to do.`, broken: ` That breaks ${nameOf(k)}.`, over: ` ${nameOf(k)} on ${q} is over.`, dust: ` ${nameOf(k)}: the piece on ${q} crumbles.` }[w] || "")).join(""), broke = s.broke ? ` It breaks ${join(s.broke.map(([o, id]) => `${CG.SIDE[o]}'s ${nameOf(id)}`))}.` : "";
      const cancel = (s.fizzled ? " A Counterspell cancelled it." : "") + broke + fate, b = to ? `${to.card ? tagOf(to, s.was) : ""} ${X.esc(say(to))}` : ""; n.hidden = false; n.style.setProperty("--k", Q[2]); n.innerHTML = `<i>${Q[1]}</i><p>${what} ${verdict}${cancel}${b.trim() ? ` ${to.card && !act ? (l.kind === "best" || l.kind === "great" ? `Stronger still, with a ${this.kind === "ritual" ? "ritual" : this.kind === "curse" ? "curse" : "card"} first:` : "Better first") : "Better"} <button class="bestwas">${b}</button>` : ""}</p>`;
      const w = n.querySelector(".bestwas"); if (w) w.onclick = e => { e.stopPropagation(); const br = this.branch; if (br && br.at > 1) { br.at--; br.steps.length = br.at; } else { this.at = br ? br.from : this.at - 1; this.branch = null; } this.follow(to); };
    }
    paintMoves() {
      const M = this.$("#anMoves"), b = this.branch, L = this.steps, h = []; if (this.draft && this.game) h.push(`<div class="cr-draft"><span>Draft</span><div>${this.draft.map((p, k) => `<button data-pick="${k}" class="${this.pickAt === k ? "cur" : ""}" style="--el:${EL[p.id]}" title="${k + 1}. ${CG.SIDE[p.c]}: ${nameOf(p.id)} (${K[p.kind][0]})"><i class="${SIDE[p.c]}"></i>${svg(p.id)}<b style="--k:${K[p.kind][2]}">${K[p.kind][1]}</b></button>`).join("")}</div></div>`); if (!L.length && !b) { M.innerHTML = '<p class="hintline">Move a piece or play a card: the engine follows. All cards are open here, for both sides.</p>'; return; }
      const tag = l => (l && (PR.SHOW.includes(l.kind) || l.kind === "mine") ? `<i style="--k:${K[l.kind][2]}" title="${K[l.kind][0]}">${K[l.kind][1]}</i>` : ""), sign = id => `<u style="--el:${EL[id]}">${svg(id)}</u>`, one = (s, k, cur, data) => `<button ${data}="${k}" class="${cur ? "cur" : ""} ${does(s) ? "crd" : ""}" ${does(s) ? `style="--el:${tint(s)}" title="${s.call ? (s.right ? "The call was right" : "The call was wrong") : s.offer ? `The ${MAN[s.piece]} on ${s.offer} for ${nameOf(s.gift)}` : nameOf(s.card) + where(s.card, s.sel)}"` : ""}>${does(s) ? svg(signOf(s)) + (s.fizzled ? `<s>${titleOf(s)}</s>` : titleOf(s)) : X.esc(s.san)}${(s.fate || []).map(([k]) => sign(k)).join("")}${(s.broke || []).map(x => sign(x[1])).join("")}${tag(s.label)}</button>`;
      const line = () => (b ? `<div class="br"><span>${b.steps.map((s, k) => one(s, k + 1, b.at === k + 1, "data-br")).join("")}</span><button class="btn small" data-do="game">Back to the game</button></div>` : ""); let row = null;
      const flush = () => { if (row) { h.push(`<div class="row"><span>${row.n}.</span><div>${row.c[0].join("")}</div><div>${row.c[1].join("")}</div></div>`); if (row.br) h.push(line()); row = null; } }; if (b && !b.from) h.push(line());
      L.forEach((s, i) => { const n = s.was.p.full; if (!row || row.n !== n) { flush(); row = { n, c: [[], []], br: false }; } row.c[s.c].push(one(s, i + 1, !b && this.at === i + 1, "data-step")); if (b && b.from === i + 1) row.br = true; }); flush();
      M.innerHTML = h.join(""); const c = M.querySelector(".cur"); if (c) { const r = c.getBoundingClientRect(), R = M.getBoundingClientRect(); if (r.top < R.top + 30 || r.bottom > R.bottom - 10) M.scrollTop += r.top - R.top - R.height / 2; }
    }
    paintRep() {
      const r = this.$("#anRep"), N = this.game; if (!N) { r.innerHTML = ""; return; } if (this.running) { r.innerHTML = `<div class="an-run"><span>Looking at every card and every move</span><div><i style="transform:scaleX(${(this.progress || 0).toFixed(3)})"></i></div></div>${this.graph()}`; this.graphOn(r); return; } if (!this.acc) { r.innerHTML = '<button class="btn gold wide" data-do="review">Review this game</button>'; return; }
      const P = this.o.players || { w: "White", b: "Black" }, C = ["brilliant", "great", "best", "excellent", "good", "inaccuracy", "mistake", "miss", "blunder"], cnt = (c, k) => this.steps.filter(s => s.c === c && s.label && s.label.kind === k).length, a = x => (x == null ? "\u2013" : x.toFixed(1)), noun = { ritual: "ritual", curse: "curse" }[this.kind] || "card", won = c => this.steps.filter(s => s.c === c && (s.offer || (s.card && !s.paidBy)) && s.label && s.label.own).reduce((t, s) => t + 100 * s.label.own.gain, 0), used = c => this.steps.filter(s => s.c === c && s.card && !s.begins).length, picks = this.draft && [0, 1].map(c => accuracy(this.draft.filter(p => p.c === c).map(p => p.loss)));
      r.innerHTML = `<div class="an-acc"><div><small>${X.esc(P.w)}</small><b>${a(this.acc[0])}</b></div><span>Accuracy</span><div><small>${X.esc(P.b)}</small><b>${a(this.acc[1])}</b></div></div>${this.graph()}${this.deep ? `<div class="an-run slim"><span>A deeper look: ${this.deep.n} of ${this.deep.of}</span><div><i style="transform:scaleX(${(this.deep.n / this.deep.of).toFixed(3)})"></i></div></div>` : ""}<table class="an-cnt"><tr><th></th>${C.map(k => `<th title="${K[k][0]}"><i style="--k:${K[k][2]}">${K[k][1]}</i></th>`).join("")}</tr>${[[0, P.w], [1, P.b]].map(([c, n]) => `<tr><td>${X.esc(n)}</td>${C.map(k => (cnt(c, k) ? `<td><button data-kind="${k}" data-side="${c}" title="${K[k][0]}: go to the next one">${cnt(c, k)}</button></td>` : `<td class="nil" title="${K[k][0]}">0</td>`)).join("")}</tr>`).join("")}</table><p class="cr-sum" title="Winning chances the cards brought on the board, added up">${[0, 1].map(c => `<span><i class="${SIDE[c]}"></i>${noun === "ritual" ? `${this.steps.filter(s => s.c === c && s.begins).length} rituals begun, ${used(c)} released:` : `${used(c)} ${noun}${used(c) === 1 ? "" : "s"} brought`} ${signed(Math.round(won(c)))}</span>`).join("")}</p>${picks ? `<p class="cr-sum" title="How good the picks of the draft were">${[0, 1].map(c => `<span><i class="${SIDE[c]}"></i>Draft ${a(picks[c])}</span>`).join("")}</p>` : ""}`; this.graphOn(r);
    }
    /** White's chances after every step, from what was found in the review. */
    curve() { return Array.from({ length: this.game + 1 }, (_, i) => { const g = i ? this.steps[i - 1].now : this.first; if (g.over) return g.over.winner === null ? 50 : g.over.winner ? 0 : 100; const r = i < this.game ? this.steps[i].seen : this.last; if (!r || r.score === undefined) return null; const w = 100 * chance(r.score); return g.me ? 100 - w : w; }); }
    graph() {
      const N = this.game, W = this.curve(), x = i => (i / N) * 300, y = v => 64 - v * 0.64, pts = W.map((v, i) => [i, v]).filter(p => p[1] !== null); let dots = "", cards = ""; const top = pts.map(([i, v], k) => `${k ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join("");
      this.steps.forEach((s, i) => { const v = W[i + 1]; if (does(s)) cards += `<path d="M${x(i + 1).toFixed(1)} 64v-7" stroke="${tint(s)}"/>`; if (v !== null && s.label && ["mistake", "miss", "blunder", "great", "brilliant", "mine"].includes(s.label.kind)) dots += `<circle cx="${x(i + 1).toFixed(1)}" cy="${y(v).toFixed(1)}" r="3" fill="${K[s.label.kind][2]}"/>`; }); const end = pts.length ? x(pts[pts.length - 1][0]).toFixed(1) : 0;
      return `<svg class="an-graph" viewBox="0 0 300 64" preserveAspectRatio="none">${top ? `<path class="a" d="${top}L${end} 64L${x(pts[0][0]).toFixed(1)} 64z"/><path class="l" d="${top}"/>` : ""}<path class="m" d="M0 32H300"/><g class="k">${cards}</g>${dots}<path class="c" d="M${x(this.branch ? this.branch.from : this.at).toFixed(1)} 0V64"/></svg>`;
    }
    graphOn(r) { PR.Analysis.prototype.graphOn.call(this, r); }

    // ------------------------------------------------ the review: the whole game quickly, then deeply
    async review() {
      if (this.running || this.deep) return; this.running = true; this.halt(); this.progress = 0; this.acc = null; this.steps.forEach(s => { s.label = s.seen = null; }); if (!this.chose) this.tab("report"); this.paintRep(); const all = this.steps.length, order = this.steps.map((_, i) => i), hands = crew.hands; let n = 0, drawn = 0;
      const work = async () => { while (this.running && order.length) { const s = this.steps[order.shift()], r = await (this.look_ = study(s.was.state(), { upto: 4, ms: 900, own: this.own(s), lines: 2 })).done; if (!this.running) return; this.learn(s, r); this.progress = ++n / all; if (performance.now() - drawn > 90) { drawn = performance.now(); this.paintRep(); } } };
      const end = this.steps[all - 1].now; await Promise.all([...Array.from({ length: hands }, work), ...(end.over ? [] : [study(end.state(), { upto: 4, ms: 900 }).done.then(r => { this.last = r; })])]); this.running = false; if (this.gone) return; this.score(); if (+this.S.revDeep) this.deepen(hands); this.shown(false, false);
    }
    learn(s, r) { if (!r || (s.seen && s.seen.depth > r.depth)) return; s.seen = r; const l = this.judge(s, r); if (l) s.label = l; }
    score() { this.acc = [0, 1].map(c => { const turns = []; for (const s of this.steps) if (s.c === c && s.label) { if (s.first || !turns.length) turns.push(0); turns[turns.length - 1] += s.label.loss; } return accuracy(turns); }); }
    async deepen(hands) {
      const ms = [0, 4000, 14000][+this.S.revDeep] || 4000, odd = s => (s.label && (PR.SHOW.includes(s.label.kind) || does(s)) ? 1 : 0), left = this.steps.slice().sort((a, b) => odd(b) - odd(a) || a.was.ply - b.was.ply), D = (this.deep = { n: 0, of: left.length }); let drawn = 0;
      const work = async () => {
        while (this.deep === D && left.length) {
          const at = this.steps[this.at - 1], k = at && !this.branch ? left.indexOf(at) : -1, s = left.splice(Math.max(0, k), 1)[0], r = await study(s.was.state(), { upto: +this.S.revDeep > 1 ? 10 : 7, ms, own: this.own(s), lines: 3 }).done; if (this.deep !== D) return;
          D.n++; this.learn(s, r); if (performance.now() - drawn > 300 || !left.length) { drawn = performance.now(); this.score(); this.paintRep(); this.badge(); this.paintMoves(); }
        }
      };
      await Promise.all(Array.from({ length: Math.max(1, hands - 1) }, work)); if (this.deep !== D) return; this.deep = null; crew.rest(); if (this.gone) return; this.score(); this.badge(); this.paintMoves(); this.paintRep();
    }
    close() { this.gone = true; this.o.side.classList.remove("report"); this.running = false; this.deep = null; clearTimeout(this.soon); clearTimeout(this.peekT); this.halt(); if (this.aside) { this.aside.stop(); this.aside = null; } DK.peek(null); this.bd.plan(null); this.bd.endDuck(); crew.rest(); this.o.side.onpointerover = this.o.side.onpointerleave = this.o.side.onpointerdown = this.o.side.onpointerup = this.o.side.onpointercancel = null; document.removeEventListener("pointerup", this.up_); }

    // ------------------------------------------------ your own cards, your own position; and the game as text
    /** Other cards, another Tempo or position, to go on from. A game under review is kept: a button leads back to it. */
    setup() { edit(this, game => { if (this.game) this.saved = { first: this.first, steps: this.steps, game: this.game, acc: this.acc, last: this.last, at: this.branch ? this.branch.from : this.at }; this.reset(game); this.shell(); this.paint(); }); }
    restore() { const s = this.saved; this.halt(); this.saved = null; Object.assign(this, s, { branch: null }); this.shell(); this.go(s.at, false); }
    asText() {
      const P = this.o.players || {}, L = [`[Variant "${window.Guide.of(this.kind).name}"]`], f = this.first; if (P.w) L.push(`[White "${P.w}"]`, `[Black "${P.b}"]`); if (!f.laid) [0, 1].forEach(c => L.push(`[${CG.SIDE[c]} cards "${f.sides[c].hand.map(nameOf).join(", ")}"]`)); if (f.p.fen() !== E.start("standard").fen()) L.push(`[FEN "${f.p.fen()}"]`); const r = this.o.result; if (r) L.push(`[Result "${r.winner === "w" ? "1-0" : r.winner === "b" ? "0-1" : "1/2-1/2"}"]`);
      let t = "", n = -1, side = -1; for (const s of this.steps) { const k = s.was.p.full; if (k !== n) { t += `${k}. `; n = k; side = -1; } if (s.c === 1 && side === -1) t += "... "; side = s.c; t += s.call ? `{Call: ${s.right ? "a Bluff" : "a real card"}} ` : s.offer ? `{${up(MAN[s.piece])} ${s.offer} for ${nameOf(s.gift)}} ` : s.begins ? `{${nameOf(s.card)} begins on ${s.sel.sq}} ` : s.card ? `{${nameOf(s.card)}${where(s.card, s.sel).replace("\u2013", "-")}${s.fizzled ? ", cancelled" : ""}} ` : `${s.san} `; } return L.join("\n") + "\n\n" + t.trim();
    }
    copy() { const s = X.sheet('<h3>Copy</h3><div class="row"><button class="btn wide" data-c="g">The game, with its cards</button><button class="btn wide" data-c="p">This position (FEN)</button></div>', "small"); s.box.onclick = e => { const b = e.target.closest("[data-c]"); if (!b) return; s.close(); X.copy(b.dataset.c === "g" ? this.asText() : this.g().p.fen(), "Copied."); }; }
  }

  // ================================================================ choosing hands, Tempo and the position
  function edit(a, done) {
    const g = a.g(), R = g.R, deck = !!R.book, rite = a.kind === "ritual", none = a.kind === "curse", most = deck ? DK.SIZE : 5, D = [0, 1].map(c => ({ hand: none ? [] : g.sides[c].hand.filter(id => id !== "bluff"), tempo: g.sides[c].tempo })); let c = g.me;
    const all = none ? [] : R.cards.slice().sort((p, q) => (rite ? CG.RITES[p] - CG.RITES[q] : deck ? DK.costOf(p) - DK.costOf(q) : CARD[p].cost - CARD[q].cost) || nameOf(p).localeCompare(nameOf(q))), s = X.sheet(`<h3>${none ? "Position" : rite ? "Rituals and position" : "Cards and position"}</h3>${none ? '<p class="cr-word">Both sides have all five curses. Lay them on the board, for either side, before each move.</p>' : '<div class="tabs" id="crTabs"><button data-c="0">White</button><button data-c="1">Black</button></div><div class="cr-now"></div><div class="cr-all"></div>'}${R.free ? "" : '<label class="set cr-tempo"><span>Tempo <b></b></span><input type="range" min="0" step="1" aria-label="Tempo"></label>'}<input class="field" id="crFen" spellcheck="false" aria-label="Position (FEN)" value="${X.esc(g.p.fen())}"><p class="bad" hidden></p><div class="row end">${deck ? `<button class="btn" data-n="auto">${rite ? "Auto rituals" : "Auto deck"}</button>` : ""}<button class="btn" data-n="start">Start position</button><button class="btn gold" data-n="ok">Go on from here</button></div>`, "wide"), q = x => s.box.querySelector(x), rng = q(".cr-tempo input");
    const spell = id => D[c].hand.filter(x => x === id).length, draw = () => {
      if (none) return;
      s.box.querySelectorAll("#crTabs button").forEach(b => b.classList.toggle("on", +b.dataset.c === c)); const other_ = D[c].hand.filter(x => x !== "mine" || !R.mineEvery).length; q(".cr-now").innerHTML = `<b>${CG.SIDE[c]}</b> ${D[c].hand.length ? DK.strip(D[c].hand) : rite ? "no rituals" : "no cards"} <small>${other_} of ${most}</small>`;
      q(".cr-all").innerHTML = all.map(id => { const n = spell(id); return `<button class="db-card ${n ? "on" : ""}" data-card="${id}" aria-pressed="${!!n}" aria-label="${nameOf(id)}">${DK.face(id, rite ? { turns: CG.RITES[id] } : { cost: R.free ? null : deck ? DK.sign(id) : CARD[id].cost, count: n > 1 ? n : 0 })}</button>`; }).join(""); if (rng) { rng.max = R.max; rng.value = D[c].tempo; q(".cr-tempo b").textContent = D[c].tempo; } };
    if (rng) rng.oninput = () => { D[c].tempo = +rng.value; q(".cr-tempo b").textContent = rng.value; };
    s.box.addEventListener("click", e => {
      const t = e.target.closest("[data-c]"), k = e.target.closest(".cr-all [data-card]"), n = e.target.closest("[data-n]"); if (DK.wasHeld()) return; if (t) { c = +t.dataset.c; draw(); return; }
      if (k) { const id = k.dataset.card, had = spell(id), H = D[c].hand, top = deck ? 1 : R.mineEvery && id === "mine" ? 9 : 2, room = R.mineEvery && id === "mine" ? 9 : most - H.filter(x => x !== "mine" || !R.mineEvery).length; if (had >= top || (had && room <= 0)) D[c].hand = H.filter(x => x !== id); else if (room <= 0) { X.toast(`${most} ${rite ? "rituals" : "cards"} at most: take one out first.`, 1800); X.snd("no"); return; } else H.push(id); X.snd("drop"); draw(); return; }
      if (!n) return; if (n.dataset.n === "auto") { D[c].hand = DK.auto(Math.random, { timed: true, v: a.kind }).cards; X.snd("spell"); draw(); return; } if (n.dataset.n === "start") { q("#crFen").value = E.start("standard").fen(); return; }
      let game; const bad = q(".bad"); try { const p = E.start("standard", q("#crFen").value.trim()); if (p.kings[0] < 0 || p.kings[1] < 0) throw new Error("Each side needs its king."); if (p.check(p.turn ^ 1)) throw new Error("The side that just moved is in check, so this position can't come up."); game = new CG(a.kind, { hands: none ? [] : D.map(d => (a.kind === "hidden" ? [...d.hand, "bluff"] : d.hand)), fen: p.fen(), timed: true }); } catch (x) { bad.hidden = false; bad.textContent = /king|check/.test(x.message) ? x.message : "This isn't a position I can read."; return; }
      D.forEach((d, i) => { const f = game.sides[i], w = g.sides[i]; f.tempo = f.guess = d.tempo; f.last = w.last; }); game.mines = game.p.fen() === g.p.fen() ? g.mines.map(x => ({ ...x })) : []; s.close(); done(game);
    }); DK.holdable(s.box); draw();
  }

  /** Two hands from a drafted table. */
  function table() { const left = DK.table(Math.random, { timed: true }), H = { w: [], b: [] }; for (const c of GAMES.draft.order) { const id = DK.pick(left, H[c], H[c === "w" ? "b" : "w"]); left.splice(left.indexOf(id), 1); H[c].push(id); } return [H.w, H.b]; }

  return {
    init(x) { X = x; if (Brain.cards === undefined) Brain.cards = "/play/f/cardplay.js"; }, study, judge, CardAnalysis, K,
    /** The review of a finished game: rec is the referee's record of it (the "story"). */
    review: o => new CardAnalysis({ ...o, review: true }),
    /** A free board with both hands open: your last deck against an automatic one, or some cards of each kind. */
    board(o) {
      const v = o.kind, auto = () => DK.auto(Math.random, { timed: true, v }).cards, last = () => (DK.last(v) || DK.readyOf(v)[0]).cards.slice(), some = [["haste", "blink", "frost", "aegis", "swap"], ["banish", "frost", "reinforce", "counter", "sabotage"]], hands = v === "curse" ? [] : v === "draft" ? table() : v === "hidden" ? [last(), auto()].map(h => [...h, "bluff"]) : ["deck", "altar", "ritual"].includes(v) ? [last(), auto()] : v === "mines" ? some.map(h => ["mine", ...h.slice(0, 4)]) : some;
      const game = new CG(v, { hands, fen: o.fen, timed: true }); if (!game.R.free) game.sides.forEach(s => { s.tempo = s.guess = Math.ceil(game.R.max / 2); }); return new CardAnalysis({ ...o, game });
    },
  };
})();
