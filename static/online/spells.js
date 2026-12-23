/* Spell Chess and Minefield against a person: your hand of cards beside the board, choosing where a card goes, and showing what was played.
   The rules live on the server (engine/spells.py): it says which cards can be played, where, and what the other side may see.
   This page asks for the squares of a card ("aim"), plays it ("cast"), and draws the answer. Names and pictures: cardset.js. */
window.PlaySpells = (() => {
  "use strict";
  const { CARD, ICON, EL } = window.TabulaCards, svg = id => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[id] || ICON.counter}</svg>`;
  let X = null;                       // what online.js lends: { S, esc, toast, snd, fx, E, Brain, send, game: () => G, live, redraw, sprung }
  let sel = null;                     // the card in your hand you are looking at: { i, id, key, aim, first, sent }
  let seen = 0, look = null, drawn = -1, newMine = false, shows = 0;
  let steps = [];                     // mines that have just been stepped on and are about to be shown: { n, sq, own, view (the piece still there) }
  const st = () => { const g = X.game(); return g && g.st && g.st.spell ? g.st : null; };
  const textOf = id => CARD[id].text.replace(" (or an ultimate)", "");      // (ultimates belong to the card duel)
  const nameOf = id => (id === "trap" ? "A trap" : CARD[id].name), other = c => (c === "w" ? "b" : "w");
  // the hand and the turn a choice belongs to: when they change, the choice is over
  const keyOf = s => `${s.game}:${s.ply}:${s.turn}:${s.spell.hand.map(c => c.id).join()}`;
  const player = s => s.you === "w" || s.you === "b";

  // ------------------------------------------------ beside the board
  const orbs = (n, max) => `<span class="orbs" role="img" aria-label="${n} of ${max} Tempo">${Array.from({ length: max }, (_, k) => `<i class="${k < n ? "on" : ""}"></i>`).join("")}</span>`;
  const tempo = (d, p) => (p.free ? `<div class="sp-tempo free"><b aria-hidden="true">\u221E</b><span>Every card is free</span></div>` : `<div class="sp-tempo"><b>${d.tempo}</b><span>Tempo</span>${orbs(d.tempo, p.max)}</div>`);
  /** What a seat holds: your cards, or what you may know of the other side's. */
  function hand(s, c) {
    const p = s.spell, d = p.sides[c], mine = s.you === c;
    if (!mine) {
      const sees = p.sees && player(s) ? p.sees : null;
      return `<div class="sp-foe">${tempo(d, p)}<div class="backs" title="${d.cards} card${d.cards === 1 ? "" : "s"} in hand">${sees ? sees.hand.slice(0, 7).map(id => `<i class="face-up" style="--el:${EL[id]}" title="${CARD[id].name}">${svg(id)}</i>`).join("") : "<i></i>".repeat(Math.min(7, d.cards))}${d.cards > 7 ? `<b>+${d.cards - 7}</b>` : ""}</div>${d.traps ? `<span class="traps">${svg("counter")}${d.traps} trap${d.traps === 1 ? "" : "s"} set</span>` : ""}</div>`;
    }
    const mines = p.free ? p.hand.filter(h => h.id === "mine").length : 0, held = p.hand.length - Math.max(0, mines - 1);        // (mines lie in one pile)
    const cards = p.hand.map((h, i) => { const k = CARD[h.id], pile = p.free && h.id === "mine"; if (pile && i) return ""; return `<button class="spell r-${k.rarity} ${h.why ? "off" : ""} ${sel && sel.i === i ? "sel" : ""} ${(drawn >= 0 && i >= drawn) || (pile && newMine) ? "drawn" : ""}" data-spell="${i}" style="--el:${EL[h.id]}" aria-pressed="${!!(sel && sel.i === i)}" aria-label="${k.name}, ${pile ? `you hold ${mines}` : p.free ? "free" : `${h.cost} Tempo`}. ${X.esc(textOf(h.id))}">${pile ? `<em>${mines}</em>` : p.free ? "" : `<em>${h.cost}</em>`}${svg(h.id)}<span>${k.name.replace(/(Counter|Reinforce)(?=[a-z])/, "$1<wbr>")}</span></button>`; }).join("");
    return `<div class="sp-mine">${tempo(d, p)}<div class="spells">${cards}${"<i></i>".repeat(Math.max(0, 5 - held))}</div><div class="sp-say">${say(s)}</div></div>`;
  }
  function say(s) {
    const p = s.spell, h = sel && p.hand[sel.i], bound = p.rules.filter(r => r.side === s.you).map(r => r.kind);
    if (!h) {
      const d = p.sides[s.you], my = s.turn === s.you && !s.result && s.ready;
      const word = s.result ? "The game is over." : !s.ready ? "Your first cards. The game starts when both are here." : !my && d.mine ? `Your next Mine: ${d.mine === 1 ? "on your next turn" : `in ${d.mine} turns`}.` : !my ? `A new card in ${d.draw === 1 ? "your next turn" : `${d.draw} turns`}.` : p.haste === s.you ? "Haste: you move twice this turn." : bound.includes("silence") ? "You are silenced: no card this turn." : bound.includes("ceasefire") ? "Ceasefire: you can't capture this turn." : bound.includes("frost") ? "Some of your pieces are frozen this turn." : d.played ? "Now make your move." : newMine ? "You got a new Mine. Play a card if you like, then move." : "Play a card first if you like, then move.";
      return `<p>${word}</p>`;
    }
    const k = CARD[h.id], as = h.id === "mirror" && p.last ? CARD[p.last] : null;
    const act = h.why ? `<p class="why">${X.esc(h.why)}</p>` : sel.none ? `<p class="why">${X.esc(sel.none)}</p>` : sel.aim ? `<p class="go">${sel.first ? "Now the second square." : "Choose a square on the board."}</p>` : sel.need ? '<p class="go">Looking for its squares</p>' : `<button class="btn gold small" data-cast="1" ${sel.sent ? "disabled" : ""}>Play it</button>`;
    return `<div class="sp-text"><p><b>${k.name}</b> ${X.esc(textOf(h.id))}${as ? ` It would be ${as.name}.` : ""}</p>${act}<button class="quiet" data-cast="0">Back</button></div>`;
  }

  // ------------------------------------------------ choosing and playing a card
  function pick(i) {
    const s = st(); if (!s || !player(s)) return; const h = s.spell.hand[i]; if (!h) return;
    if (sel && sel.i === i) { drop(); return; }
    clear(); const as = h.id === "mirror" ? s.spell.last : h.id; sel = { i, id: h.id, key: keyOf(s), need: !h.why && as && CARD[as].need, aim: null, first: null };
    X.live(); X.snd("drop");
    if (sel.need) X.send({ type: "aim", i, id: h.id });
    X.redraw(); const t = document.querySelector(".sp-say"); if (t) t.scrollIntoView({ block: "nearest" });        // (a small phone: the words and the button into sight)
  }
  function clear() { const g = X.game(); if (g && g.bd.stage && g.bd.stage.spell) g.bd.endDuck(); sel = null; }
  function drop() { if (!sel) return false; clear(); X.redraw(); return true; }
  /** The server's answer: the squares this card can go to. */
  function aim(m) {
    const s = st(); if (!sel || !s || sel.key !== keyOf(s) || m.i !== sel.i || m.id !== sel.id || (m.step === 2) !== !!sel.first) return;
    sel.aim = m; stage(); X.redraw();
  }
  function stage() {
    const g = X.game(), m = sel && sel.aim; if (!m || g.ply != null) return;
    g.bd.aimAt(m.squares, sel.first, s => {
      if (m.need === "two" && !sel.first) { sel.first = s; sel.aim = null; X.send({ type: "aim", i: sel.i, id: sel.id, first: s }); X.redraw(); return; }
      cast(m.need !== "two" ? { sq: s } : m.as === "swap" ? { a: sel.first, b: s } : { from: sel.first, to: s });
    }, drop, EL[m.as]);
  }
  function cast(where) { if (!sel || sel.sent) return; const { i, id } = sel; if (X.send({ type: "cast", i, id, sel: where || {} })) { sel.sent = true; sel.aim = null; X.redraw(); } }
  function click(e) {
    const c = e.target.closest("[data-spell]"), b = e.target.closest("[data-cast]");
    if (c) { pick(+c.dataset.spell); return true; } if (b) { if (b.dataset.cast === "1") cast(); else drop(); return true; } return false;
  }
  /** The server refused something: the card is still there. */
  function refused(text) {
    if (!sel) return false; if (sel.need && !sel.sent && !sel.aim && !sel.first) { sel.none = text; X.redraw(); return true; }        // (nothing to play it on: the card stays open to read)
    clear(); X.redraw(); return false;
  }

  // ------------------------------------------------ the board: what is frozen, shielded or mined
  function marks(s, live) {
    const p = s.spell; if (!p) return []; const out = p.mines.map(q => [q, "mine", svg("mine")]);
    if (p.sees && player(s)) for (const q of p.sees.mines) out.push([q, "mine foe", svg("mine")]);
    for (const x of steps) out.push([x.sq, x.own ? "mine" : "mine foe", svg("mine")]);
    if (live && !s.result) { const had = new Set(); for (const r of p.rules) if (r.sq && !had.has(r.kind + r.sq)) { had.add(r.kind + r.sq); out.push([r.sq, r.kind === "frost" ? "frost" : "aegis", svg(r.kind)]); } }
    return out;
  }

  // ------------------------------------------------ a new state from the server
  /** Before the page draws it: is the choice still good? Which cards are new? */
  function before(old, s) {
    const fresh = !old || old.game !== s.game || !old.spell; if (fresh) { seen = s.spell.events.reduce((a, e) => Math.max(a, e.n), 0); look = null; sel = null; }
    if (fresh || old.ply !== s.ply) steps = [];
    if (!fresh) for (const e of s.spell.events) if (e.n > seen && e.sprung) steps.push({ n: e.n, sq: e.sqs[0], own: e.c === s.you, view: e.boom ? landed(e, s) : null });
    if (sel && (sel.sent || sel.key !== keyOf(s) || s.result)) clear();
    if (look && (look.ply !== s.ply || s.result)) look = null;
    const pile = x => x.spell.hand.filter(c => x.spell.free && c.id === "mine").length, more = fresh ? 0 : (s.spell.hand.length - pile(s)) - (old.spell.hand.length - pile(old));
    if (fresh || s.ply !== old.ply) newMine = !fresh && player(s) && pile(s) > pile(old);
    drawn = !fresh && player(s) && more > 0 ? s.spell.hand.length - more : !fresh && player(s) && s.spell.events.some(e => e.n > seen && e.c === s.you && (e.as || e.id) === "recall" && !e.fizzled) ? old.spell.hand.length - 1 : -1;
    if (drawn >= 0) { clearTimeout(before.t); before.t = setTimeout(() => { drawn = -1; }, 700); }
  }
  /** The board with the piece on the mine, before it goes off. */
  function landed(e, s) { try { return { ...X.E.start("standard", e.was).view(), last: s.last, check: false }; } catch (x) { return null; } }
  /** What the board shows until then, or null: the position as it is. */
  const stepped = () => { const x = steps.find(q => q.view); return x ? x.view : null; };
  /** Looking back through the game: the mine that took a piece at this move, { sq, view }. */
  const took = (s, ply) => { const e = s.spell.events.find(q => q.boom && q.ply === ply), view = e && landed(e, { last: s.moves[ply - 1] ? [s.moves[ply - 1].slice(0, 2), s.moves[ply - 1].slice(2, 4)] : null }); return view ? { sq: e.sqs[0], view } : null; };
  /** After it: the choice goes on, and what was just played is shown. (A piece arrives on a mine before the mine goes off.) */
  function after(s) {
    if (sel && sel.aim) stage();
    const news = s.spell.events.filter(e => e.n > seen); if (news.length) seen = news[news.length - 1].n; let t = 0;
    news.forEach((e, k) => { t += k ? 450 : e.sprung ? 280 : 0; setTimeout(() => { const g = X.game(); if (g && g.st && g.st.game === s.game && !g.closed) show(e, s); }, t); });
    if (look) arrow();
  }
  const COLD = ["frost", "blizzard"], HARD = ["sabotage", "banish"];
  function show(e, s) {
    const g = X.game(), id = e.id, as = e.as || id, own = e.c === s.you, col = EL[as] || "#C6D4FF", spots = g.ply == null ? e.sqs.map(q => g.bd.spot(q)) : [], i = steps.findIndex(x => x.n === e.n);
    if (i >= 0) { steps.splice(i, 1); X.sprung(e.boom ? e.sqs[0] : null); if (look) arrow(); }
    X.snd(e.boom || e.held ? "boom" : e.fizzled ? "fizzle" : e.sprung ? "no" : COLD.includes(as) ? "ice" : HARD.includes(as) ? "boom" : "spell");
    if (e.boom && spots[0]) X.fx.blast(spots[0][0], spots[0][1], spots[0][2] * 0.7, 0);
    else if (e.held && spots[0]) { const [x, y, w] = spots[0]; X.fx.blast(x, y, w * 0.4, 0); X.fx.glow(x, y, rgba(EL.aegis, 0.9), w * 1.1, 0.08); X.fx.ring(x, y, EL.aegis, w * 0.75, 6, 0.08); X.fx.ring(x, y, "#FFF3D0", w * 1.1, 3, 0.2); }       // (the shield holds)
    else for (const q of spots) { X.fx.glow(q[0], q[1], rgba(col, 0.85), q[2] * 1.1); X.fx.ring(q[0], q[1], col, q[2] * 0.85, 4, 0.05); X.fx.sparks(q[0], q[1], ["#FFFFFF", col], 10, 170, 0.05); }
    card(e, s, own, col); if (e.chain && own) X.toast("A card on three turns in a row: 1 Tempo more.");
    if (own && !e.fizzled && (as === "foresight" || as === "spyglass")) seek(as === "spyglass", s);
  }
  const rgba = (h, a) => `rgba(${parseInt(h.slice(1, 3), 16)}, ${parseInt(h.slice(3, 5), 16)}, ${parseInt(h.slice(5, 7), 16)}, ${a})`;
  /** The card itself, for a moment, at the edge of the board: both players see what was played. */
  function card(e, s, own, col) {
    if (!X.S.spellShow) { if (!own || e.sprung || e.fizzled) X.toast(`${nameOf(e.id)}${e.as ? ` (${nameOf(e.as)})` : ""} ${e.what}.`); return; }
    const who = own ? "Your" : `${s.players[e.c].name}'s`;
    notice(e.id === "trap" ? "counter" : e.as || e.id, `${who} ${e.id === "trap" ? "trap" : nameOf(e.id)}${e.as ? `, as ${nameOf(e.as)}` : ""}`, e.what, own, col, own && !e.sprung && !e.fizzled ? 1200 : 2600, e.fizzled);
  }
  function notice(icon, title, text, own, col, ms, dull) {
    const host = document.querySelector(".table .frame"); if (!host) return; host.querySelectorAll(".sp-show").forEach(x => x.remove());
    const d = document.createElement("div"); d.className = `sp-show ${own ? "low" : ""} ${dull ? "fizzled" : ""}`; d.style.setProperty("--el", col); d.setAttribute("role", "status"); d.dataset.n = ++shows;
    d.innerHTML = `<span>${svg(icon)}</span><p><b>${X.esc(title)}</b><small>${X.esc(text)}</small></p>`; host.appendChild(d);
    setTimeout(() => { d.classList.add("out"); setTimeout(() => d.remove(), 260); }, ms);
  }

  // ------------------------------------------------ Foresight and Spyglass: this browser's engine looks
  // It counts the mines you know of (your own, and theirs while Scry shows them): a piece that would only blow up is no threat.
  // And it chooses among the moves a card has left you: a frozen piece is no advice.
  async function seek(threat, s) {
    const g = X.game(); if (!g.pos) return; const f = g.pos.fen().split(" "), p = s.spell;
    const id = threat ? "spyglass" : "foresight", tell = t => (X.S.spellShow ? notice(id, `Your ${nameOf(id)}`, t, true, EL[id], 3600) : X.toast(`${nameOf(id)}: ${t}`, 4200));       // (the answer takes the place of the card's own notice)
    if (threat) { if (s.check) { tell("You are in check: that is the threat."); return; } f[1] = other(f[1]); f[3] = "-"; }
    const theirs = p.sees ? p.sees.mines : [], mines = p.mines.length || theirs.length ? { [s.you]: p.mines, [other(s.you)]: theirs } : null, only = !threat && s.legal.length < g.pos.legal().length ? s.legal : null;
    const fen = f.join(" "), r = await X.Brain.think({ v: "standard", fen, moves: [], ms: 900, lines: 1, mines, only }).done, now = st(), l = r && r.lines && r.lines[0];
    if (!now || X.game() !== g || now.game !== s.game || now.ply !== s.ply || now.turn !== s.turn) return; if (!l || !l.moves.length) { tell(threat ? "They have nothing to threaten you with." : "There is no move to show."); return; }
    const u = l.moves[0]; let san = u; try { san = X.E.start("standard", fen, mines).san(u); } catch (e) { /* the squares will do */ }
    look = { ply: s.ply, from: u.slice(0, 2), to: u.slice(2, 4), kind: threat ? "threat" : "hint" }; arrow(); tell(threat ? `Their best move would be ${san}.` : `${san} is your best move.`);
  }
  function arrow() { const g = X.game(); if (g && g.ply == null && look) g.bd.arrows([look]); }

  // ------------------------------------------------ the list of moves, with the cards between them
  function list(s, move) {
    const ev = s.spell.events, rows = []; let row = null;
    const at = c => { if (!row || row.c !== c) rows.push(row = { c, h: "" }); return row; };
    const chip = e => `<span class="sp-chip ${e.fizzled ? "fizzled" : ""}" style="--el:${EL[e.as || e.id] || "#C6D4FF"}" title="${X.esc(`${nameOf(e.id)} ${e.what}`)}">${svg(e.id === "trap" ? "counter" : e.id)}${nameOf(e.id)}</span>`;
    for (let k = 0; k <= s.moves.length; k++) {
      if (k) at(s.by[k - 1]).h += move(k - 1);
      for (const e of ev) if (e.ply === k) { if (e.sprung || (e.id === "haste" && /^ends/.test(e.what))) { if (row) row.h += chip(e); } else at(e.c).h += chip(e); }
    }
    return rows.map((r, i) => `<div class="sp-row ${r.c}"><i title="${r.c === "w" ? "White" : "Black"}"></i><div>${r.h}</div></div>`).join("");
  }

  // ------------------------------------------------ the lobby's small board
  const FIELD = [["rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", null], [null, "mine", ["e5"]], ["rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1", null],
    ["rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2", null], [null, "mine", ["e5"]], ["rnbqkbnr/pppp1ppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2", null],
    ["rnbqkbnr/pppp1ppp/8/8/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2", null], [null, "mine", ["d4"]], ["rnbqkbnr/pp1p1ppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 3", null],
    ["rnbqkbnr/pp1p1ppp/8/2p5/3PP3/5N2/PPP2PPP/RNBQKB1R b KQkq - 0 3", null], [null, "mine", ["d4"]], ["rnbqkbnr/pp1p1ppp/8/2p5/4P3/5N2/PPP2PPP/RNBQKB1R b KQkq - 0 3", null]];
  const CASTS = [["r1bqk2r/ppp2ppp/2n2n2/3pp3/1b1PP3/2N2N2/PPP2PPP/R1BQKB1R w KQkq - 0 6", null],
    [null, "frost", ["f6"]], ["r1bqk2r/ppp2ppp/2n2n2/3Pp3/1b1P4/2N2N2/PPP2PPP/R1BQKB1R b KQkq - 0 6", null], [null, "blink", ["b4", "d6"]],
    ["r1bqk2r/ppp2ppp/2nb1n2/3Pp3/3P4/2N2N2/PPP2PPP/R1BQKB1R b KQkq - 0 6", null], ["r1bqk2r/ppp2ppp/3b1n2/3Pp3/1n1P4/2N2N2/PPP2PPP/R1BQKB1R w KQkq - 1 7", null],
    [null, "sabotage", ["e5"]], ["r1bqk2r/ppp2ppp/3b1n2/3P4/1n1P4/2N2N2/PPP2PPP/R1BQKB1R w KQkq - 1 7", null]];
  function demo(host, PB, E, v0) {
    const SHOW = v0 === "mines" ? FIELD : CASTS;
    const bd = new PB.Board(host, { demo: true }); bd.speed = 320; let k = 0, t = 0, v = null; const tag = document.createElement("div"); tag.className = "sp-tag"; host.appendChild(tag);
    const step = () => {
      if (!host.isConnected) return; if (document.hidden) { t = setTimeout(step, 800); return; }
      const [fen, id, sqs] = SHOW[k]; if (fen) { v = E.start("standard", fen).view(); bd.show(v, { animate: k > 0 }); tag.hidden = true; } else { bd.show({ ...v, marks: sqs.map(q => [q, id === "frost" || id === "mine" ? id : "aim", id === "mine" ? svg(id) : ""]) }); tag.innerHTML = `${svg(id)}${CARD[id].name}`; tag.style.setProperty("--el", EL[id]); tag.hidden = false; }
      k = (k + 1) % SHOW.length; t = setTimeout(step, fen ? (k === 0 ? 2200 : 1100) : 1300);
    };
    step(); return { stop: () => clearTimeout(t) };
  }
  /** Every card, for the rules beside the game. */
  const book = free => `<h4>The cards</h4><ul class="sp-book">${Object.entries(CARD).filter(([id]) => id !== "timewarp" && !(free && ["channel", "siphon"].includes(id))).sort((a, b) => (free ? (b[0] === "mine") - (a[0] === "mine") : 0) || a[1].cost - b[1].cost).map(([id, c]) => `<li style="--el:${EL[id]}"><span>${svg(id)}</span><p><b>${c.name}</b>${free ? " " : `<em>${c.cost}</em>`}${X.esc(textOf(id))}</p></li>`).join("")}</ul>`;

  return { init(x) { X = x; }, hand, click, aim, marks, before, after, stepped, took, list, demo, book, refused, drop, get aiming() { return !!(sel && sel.aim); }, reset() { sel = null; look = null; seen = 0; steps = []; } };
})();
