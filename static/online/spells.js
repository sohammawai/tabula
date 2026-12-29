/* The games with cards: your hand beside the board, choosing where a card goes (a click, or dragging it there), and showing what was played.
   What the newer games have besides (a Bluff to call, the altar, rituals, curses) is in arts.js. The rules live on the server (engine/spells.py): it says which cards can be played, where, and what the
   other side may see: that a card was played, not which. This page asks for the squares of a card ("aim"), plays it ("cast"), and draws
   the answer. Names and pictures: cardset.js. How a card looks, and the decks of Spellbook: decks.js. */
window.PlaySpells = (() => {
  "use strict";
  const { CARD, ICON, EL, DECK, PLUS } = window.TabulaCards, DK = window.PlayDecks, AR = window.PlayArts, BLANK = '<rect x="6" y="3.5" width="12" height="17" rx="2.5"/><path d="m12 8 3 4-3 4-3-4z"/>', svg = id => `<svg viewBox="0 0 24 24" aria-hidden="true">${id === "card" ? BLANK : ICON[id] || ICON.counter}</svg>`;
  let X = null;                       // what online.js lends: { S, esc, toast, snd, fx, E, Brain, send, game: () => G, live, redraw, sprung }
  let sel = null;                     // the card in your hand you are looking at: { i, id, key, aim, first, sent, dropAt, mode ("offer": a piece is being chosen for the altar), give (that piece) }
  let mode = "";                      // "altar": a card for the offering is being chosen
  let seen = 0, look = null, drawn = -1, deal = false, newMine = false, shows = 0, foeNow = false, woke = [];
  let steps = [];                     // mines that have just been stepped on and are about to be shown: { n, sq, own, view (the piece still there) }
  let felt = [];                      // squares that a card of the other side has just changed: you see what happened, not the card
  let tempoWas = {};                  // the Tempo that was last shown, so that the crystals fill up from there
  let cause = "";                     // what has just changed your Tempo, in a few words
  const st = () => { const g = X.game(); return g && g.st && g.st.spell ? g.st : null; };
  const art = s => AR.of(s.variant);
  const textOf = (id, deck, v) => (deck || PLUS[id] ? DK.words(id, v).text : CARD[id].text.replace(" (or an ultimate)", ""));      // (ultimates belong to the card duel)
  const nameOf = id => (id === "card" ? "A card" : { call: "Call", altar: "Offering" }[id] || DK.cardOf(id).name), other = c => (c === "w" ? "b" : "w"), quick = () => (X.S.calm ? 0 : +X.S.cardAnim);
  // the hand and the turn a choice belongs to: when they change, the choice is over
  const keyOf = s => `${s.game}:${s.ply}:${s.turn}:${s.spell.hand.map(c => c.id).join()}`;
  const player = s => s.you === "w" || s.you === "b";

  // ------------------------------------------------ beside the board
  const gems = (n, max, cost = 0) => `<span class="gems" role="img" aria-label="${n} of ${max} Tempo">${Array.from({ length: max }, (_, k) => `<i class="${k < n ? "on" : ""} ${cost && k < n && k >= n - cost ? "cost" : ""}" style="--i:${k}"></i>`).join("")}</span>`;
  const tempo = (d, p, c, cost) => { if (p.free) return `<div class="sp-tempo free"><b aria-hidden="true">\u221E</b><span>Every card is free</span></div>`; const n = tempoWas[c] === undefined ? d.tempo : tempoWas[c]; return `<div class="sp-tempo" data-side="${c}" data-now="${d.tempo}"><b>${n}</b><span>Tempo</span>${gems(n, p.max, cost)}</div>`; };
  /** The crystals were drawn as they stood before: now they fill up, or empty, to where they are. */
  function settle() {
    document.querySelectorAll(".sp-tempo[data-now]").forEach(e => {
      const now = +e.dataset.now, c = e.dataset.side, was = tempoWas[c]; if (was === now && +e.firstChild.textContent === now) return; tempoWas[c] = now; e.firstChild.textContent = now; e.querySelectorAll(".gems i").forEach((g, k) => g.classList.toggle("on", k < now));
      if (was !== undefined && was !== now && e.closest(".seat.me")) rise(e, now - was);
    });
  }
  /** "+2 for your move": a small sign that rises from your crystals, so that the way Tempo works explains itself. */
  const notes = () => X.S.tempoNotes && quick() > 0;
  function rise(e, d) {
    if (!notes()) return; const r = e.getBoundingClientRect(), n = document.createElement("div"), q = Math.max(0.8, quick()); document.querySelectorAll(".sp-plus").forEach(x => x.remove()); n.className = `sp-plus ${d > 0 ? "" : "less"}`; n.setAttribute("role", "status"); n.innerHTML = `<b>${d > 0 ? "+" : "\u2212"}${Math.abs(d)}</b>${X.esc(cause)}`; n.style.left = `${Math.round(r.left + r.width * 0.46)}px`; n.style.top = `${Math.round(r.top - 25)}px`; document.body.appendChild(n);
    n.animate([{ opacity: 0, transform: "translate(-50%, 14px)" }, { opacity: 1, transform: "translate(-50%, 0)", offset: 0.12 }, { opacity: 1, transform: "translate(-50%, -2px)", offset: 0.8 }, { opacity: 0, transform: "translate(-50%, -12px)" }], { duration: 1900 * q, easing: "cubic-bezier(.2,.8,.2,1)" }).onfinish = () => n.remove();
  }
  function reason(old, s) {
    const c = s.you, own = s.spell.events.filter(e => e.n > seen && e.c === c && !e.sprung), k = own[own.length - 1]; if (k) return nameOf(k.id) + (k.fizzled ? ", cancelled" : k.chain ? ", 1 back for three in a row" : "");
    if (s.ply > old.ply && old.turn === c) { const san = s.sans[old.ply] || ""; return /[+#]/.test(san) ? "for a check" : /x/.test(san) ? "for a capture" : "for your move"; } return s.spell.sides[c].tempo < old.spell.sides[c].tempo ? "taken by their card" : "";
  }
  /** What a seat holds: your cards, or what you may know of the other side's. */
  function hand(s, c) {
    const p = s.spell, d = p.sides[c], mine = s.you === c, choosing = p.waits && p.waits.length > 0, A = art(s), v = s.variant;
    if (!mine) {
      const own = A.foe && A.foe(s, c); if (own) return own; if (choosing) return `<div class="sp-foe"><span class="hidden">${v === "draft" ? "Drafting six cards" : p.waits.includes(c) ? `Choosing six ${DK.bookOf(v).many}` : `Six ${DK.bookOf(v).many} chosen`}</span></div>`;
      const sees = p.sees && player(s) ? p.sees : null, n = Math.min(7, d.cards), rest = d.rest || {};
      const cards = sees ? sees.hand.slice(0, 7).map(id => DK.face(id, { rest: rest[id], of: id === "bluff" ? 3 : 0 })).join("") : Array.from({ length: n }, (_, k) => DK.back(foeNow && k === n - 1 ? "now" : "")).join("");
      if (d.tempo !== null) requestAnimationFrame(settle); return `<div class="sp-foe">${d.tempo !== null ? tempo(d, p, c) : p.free ? "" : `<span class="hidden">${p.same ? 'Same six cards as yours' : v === 'altar' ? 'Tempo is hidden' : 'Tempo and cards are hidden'}</span>`}<div class="backs ${sees ? "open" : ""}" title="${d.cards} card${d.cards === 1 ? "" : "s"} in hand">${cards}${d.cards > 7 ? `<b>+${d.cards - 7}</b>` : ""}</div>${d.traps ? `<span class="traps">${svg("counter")}${d.traps} trap${d.traps === 1 ? "" : "s"} set</span>` : ""}${A.sign ? A.sign(s, c) : ""}</div>`;
    }
    if (choosing && p.waits.includes(c) && DK.BRINGS.includes(v)) return `<div class="sp-mine"><button class="btn gold wide" data-deck="open">Choose your six ${DK.bookOf(v).many}</button></div>`; if (choosing && v === "draft") return "";
    const mines = p.free ? p.hand.filter(h => h.id === "mine").length : 0, held = p.hand.length - Math.max(0, mines - 1), rest = d.rest || {}, chosen = sel && p.hand[sel.i];        // (mines lie in one pile)
    const cards = p.hand.map((h, i) => {
      const k = DK.cardOf(h.id), pile = p.free && h.id === "mine"; if (pile && i) return ""; const cost = p.free ? null : p.deck && h.id === "mirror" && !p.last ? "=" : h.cost, isNew = deal || (drawn >= 0 && i >= drawn) || (pile && newMine), a = (A.card && A.card(s, h, sel, mode)) || {}, no = a.why === undefined ? h.why : a.why;
      return `<button class="spell r-${k.rarity} ${no ? "off" : ""} ${a.cls || ""} ${sel && sel.i === i ? "sel" : ""} ${isNew ? "drawn" : ""} ${woke.includes(h.id) ? "back" : ""}" data-spell="${i}" data-card="${h.id}" style="--el:${EL[h.id]};--i:${i}" aria-pressed="${!!(sel && sel.i === i)}" aria-label="${k.name}${pile ? `, you hold ${mines}` : h.turns ? `, ${h.turns} turns` : v === "curse" ? "" : p.free ? ", free" : `, ${h.cost} Tempo`}. ${X.esc(textOf(h.id, p.deck, v))}${no ? ` ${X.esc(no)}` : ""}">${DK.face(h.id, { cost, count: pile ? mines : 0, rest: rest[h.id], ...(a.face || {}) })}</button>`; }).join("");
    if (!p.free) requestAnimationFrame(settle); const n = v === "curse" ? 5 : p.deck ? Math.max(p.size, p.hand.length) : 5;
    return `<div class="sp-mine">${A.top ? A.top(s) : A.more ? `<div class="sp-top">${tempo(d, p, c, chosen && !chosen.why && !sel.mode ? chosen.cost : 0)}${A.more(s)}</div>` : tempo(d, p, c, chosen && !chosen.why ? chosen.cost : 0)}<div class="spells ${p.deck ? (n > 6 ? "six seven" : n < 6 ? "six five" : "six") : ""}">${cards}${"<i></i>".repeat(Math.max(0, n - held))}</div><div class="sp-say">${say(s)}</div></div>`;
  }
  function say(s) {
    const p = s.spell, h = sel && p.hand[sel.i], bound = p.rules.filter(r => r.side === s.you).map(r => r.kind), A = art(s);
    if (!h) {
      const own = A.say && A.say(s, mode); if (own) return own; const d = p.sides[s.you], my = s.turn === s.you && !s.result && s.ready;
      const word = s.result ? "The game is over." : p.waits && p.waits.length ? `Your ${DK.bookOf(s.variant).many} are ready.` : !s.ready ? "Your first cards. The game starts when both are here." : !my && p.deck ? "Their turn. Every move of yours brings 2 Tempo, a capture or a check 1 more." : !my && d.mine ? `Your next Mine: ${d.mine === 1 ? "on your next turn" : `in ${d.mine} turns`}.` : !my ? `A new card in ${d.draw === 1 ? "your next turn" : `${d.draw} turns`}.` : p.haste === s.you ? (p.extra ? `Haste: ${["two", "three", "four"][p.extra]} moves this turn.` : "Haste: you move twice this turn.") : bound.includes("silence") ? `You are silenced: no card this turn${p.rules.some(r => r.side === s.you && r.kind === "silence" && r.n > 1) ? " and the next" : ""}.` : bound.includes("ceasefire") ? "Ceasefire: you can't capture this turn." : bound.includes("frost") ? "Some of your pieces are frozen this turn." : d.played ? "Now make your move." : newMine ? "You got a new Mine. Play a card if you like, then move." : p.deck && p.hand.every(c => c.why) ? "No card you can play yet: make your move." : "Play a card first if you like, then move.";
      return `<p>${word}</p>`;
    }
    const k = DK.cardOf(h.id), as = h.id === "mirror" && p.last ? CARD[p.last] : null, a = (A.act && A.act(s, h, sel)) || {};
    const act = a.act ? a.act : h.why ? `<p class="why">${X.esc(h.why)}</p>` : sel.none ? `<p class="why">${X.esc(sel.none)}</p>` : sel.aim ? `<p class="go">${sel.first ? "Now the second square." : "Choose a square on the board."}</p>` : sel.need ? '<p class="go">Looking for its squares</p>' : `<button class="btn gold small" data-cast="1" ${sel.sent ? "disabled" : ""}>Play it</button>`;
    return `<div class="sp-text"><p>${a.lead || `<b>${k.name}</b> ${X.esc(textOf(h.id, p.deck, s.variant))}${as ? ` It would be ${as.name}.` : ""}`}</p>${act}${a.extra || ""}<button class="quiet" data-cast="0">Back</button></div>`;
  }

  // ------------------------------------------------ choosing and playing a card
  function pick(i) {
    const s = st(); if (!s || !player(s)) return; const h = s.spell.hand[i]; if (!h) return;
    if (sel && sel.i === i) { drop(); return; } if (mode === "altar") { if (!h.gift) { X.snd("no"); return; } clear(); sel = { i, id: h.id, key: keyOf(s) }; offering(); return; }
    clear(); if (s.spell.waits && s.spell.waits.includes(s.you)) { if (s.variant === "curse") first(s, i, h.id); return; } const as = h.id === "mirror" ? s.spell.last : h.id; sel = { i, id: h.id, key: keyOf(s), need: !h.why && as && (s.variant === "ritual" && h.on === undefined ? "bearer" : DK.cardOf(as).need), aim: null, first: null };
    X.live(); X.snd("drop"); DK.peek(null);
    if (sel.need) X.send({ type: "aim", i, id: h.id }); else if (X.S.cardQuick && !h.why) { cast(); return; }
    X.redraw(); const t = document.querySelector(".sp-say"); if (t) t.scrollIntoView({ block: "nearest" });        // (a small phone: the words and the button into sight)
  }
  function clear() { const g = X.game(); if (g && g.bd.stage && g.bd.stage.spell) g.bd.endDuck(); sel = null; mode = ""; }
  /** Curse Chess: the first curse, laid before the game (a bot lays its own at the same moment). */
  function first(s, i, id) {
    const bot = s.players[other(s.you)].bot, how = w => ({ type: "deck", cards: [id, w.sq], ...(bot ? { bot: window.CardPlay.omen(s.you === "w" ? 1 : 0, Math.random) } : {}) });
    sel = { i, id, key: keyOf(s), need: "curse", first: null, how, aim: { need: "curse", as: id, squares: AR.ART.curse.free(s) } }; X.live(); X.snd("drop"); DK.peek(null); X.redraw(); stage();
  }
  /** Sacrifice Chess: which piece shall it be? Then the question whether you mean it. */
  function offering() {
    const s = st(), g = X.game(), h = sel && s.spell.hand[sel.i]; if (!h) return; mode = ""; if (g.bd.stage && g.bd.stage.spell) g.bd.endDuck(); sel.mode = "offer"; sel.give = null; sel.aim = null; sel.need = null; X.live(); X.snd("drop"); X.redraw(); const l = AR.ART.altar.offers(s, h);
    if (l.length) g.bd.aimAt(l, null, q => { sel.give = q; X.snd("move"); X.redraw(); X.sprung(null); }, drop, EL.altar); X.sprung(null);
  }
  /** What the buttons of the newer games do. */
  function act(w) {
    const s = st(); if (!s) return; if (w === "call") { if (X.send({ type: "call" })) X.snd("drop"); } else if (w === "offer") offering(); else if (w === "give" && sel && sel.give && !sel.sent) { if (X.send({ type: "offer", sq: sel.give, card: sel.id })) { sel.sent = true; X.redraw(); } }
    else if (w === "altar") { if (sel && s.spell.hand[sel.i] && s.spell.hand[sel.i].gift && !s.spell.offer_why) { offering(); return; } if (s.spell.offer_why) { X.snd("no"); X.toast(s.spell.offer_why, 2200); return; } const on = mode === "altar"; clear(); mode = on ? "" : "altar"; X.live(); X.snd("drop"); X.redraw(); }
  }
  function drop() { if (!sel && !mode) return false; const was = sel && sel.mode; clear(); X.redraw(); if (was) X.sprung(null); return true; }
  /** The server's answer: the squares this card can go to. */
  function aim(m) {
    const s = st(); if (!sel || !s || sel.key !== keyOf(s) || m.i !== sel.i || m.id !== sel.id || (m.step === 2) !== !!sel.first) return;
    sel.aim = m; stage(); X.redraw(); if (sel && sel.dropAt) { const s = sel.dropAt; sel.dropAt = null; put(s); }
  }
  function stage() {
    const g = X.game(), m = sel && sel.aim; if (!m || g.ply != null) return;
    g.bd.aimAt(m.squares, sel.first, s => {
      if (m.need === "two" && !sel.first) { sel.first = s; sel.aim = null; X.send({ type: "aim", i: sel.i, id: sel.id, first: s }); X.redraw(); return; }
      cast(m.need !== "two" ? { sq: s } : m.as === "swap" ? { a: sel.first, b: s } : { from: sel.first, to: s });
    }, drop, EL[m.as]);
  }
  function cast(where) { if (!sel || sel.sent) return; const { i, id } = sel; if (X.send(sel.how ? sel.how(where || {}) : { type: "cast", i, id, sel: where || {} })) { sel.sent = true; sel.aim = null; X.redraw(); } }
  /** The card is let go over this square: played there, if it can be. */
  function put(s) {
    const g = X.game(), m = sel && sel.aim, stage = g && g.bd.stage; if (!sel) return; if (sel.need && !m) { sel.dropAt = s; return; }                 // (the answer is still on its way)
    if (!sel.need) { cast(); return; } if (m.squares.includes(s) && stage && stage.spell) { const done = stage.done; g.bd.endDuck(); done(s); } else { X.snd("no"); X.toast("It can't be played there.", 1400); stageAgain(); }
  }
  const stageAgain = () => { if (sel && sel.aim) stage(); X.redraw(); };
  /** Dragging a card from the hand onto the board. */
  let dragged = false;
  function grab(e) {
    const b = e.target.closest && e.target.closest(".seat.me [data-spell]"), s = st(); dragged = false; if (!b || !s || !X.S.cardDrag || e.button > 0) return; const i = +b.dataset.spell, h = s.spell.hand[i], g = X.game(), first = s.spell.waits && s.spell.waits.includes(s.you); if (!h || (h.why && !first) || g.ana || mode) return;
    const x0 = e.clientX, y0 = e.clientY, id = h.id; let ghost = null, under = null; const at = m => (g.bd.at(m));
    const mv = m => {
      if (!ghost) { if (Math.hypot(m.clientX - x0, m.clientY - y0) < 9) return; dragged = true; if (!sel || sel.i !== i) pick(i); if (!sel) { end(); return; } ghost = document.createElement("div"); ghost.className = "dragcard"; ghost.innerHTML = DK.face(id, { cost: s.spell.free ? null : h.cost, turns: h.on === undefined ? h.turns : 0 }); document.body.appendChild(ghost); document.body.classList.add("carrying"); }
      ghost.style.transform = `translate(${m.clientX - 48}px, ${m.clientY - 88}px) rotate(${Math.max(-12, Math.min(12, (m.clientX - x0) / 40))}deg)`; const q = at(m); if (q !== under) { under = q; g.bd.under(q && sel && (sel.aim ? sel.aim.squares.includes(q) : !sel.need) ? q : null); }
    };
    const end = m => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); removeEventListener("pointercancel", end); g.bd.under(null); document.body.classList.remove("carrying"); if (ghost) { ghost.remove(); ghost = null; if (!m || m.type === "pointercancel") drop(); } setTimeout(() => { dragged = false; }, 0); };
    const up = m => { const had = !!ghost, q = had && at(m); if (had) { if (q) put(q); else drop(); } end(m); };
    addEventListener("pointermove", mv); addEventListener("pointerup", up); addEventListener("pointercancel", end);
  }
  /** While you point at a card: what it would cost, on the crystals, and the card in full size. */
  let peekT = 0;
  function point(e) {
    const b = e.target.closest && e.target.closest("[data-spell]"), s = st(); clearTimeout(peekT); if (!s || e.pointerType === "touch" || document.body.classList.contains("carrying")) return; const h = b && s.spell.hand[+b.dataset.spell];
    if (!s.spell.free && !sel) { const n = s.spell.sides[s.you].tempo; document.querySelectorAll(".seat.me .gems i").forEach((g, k) => g.classList.toggle("cost", !!h && !h.why && X.S.cardCost && k < n && k >= n - h.cost)); }
    if (!h || (sel && sel.i === +b.dataset.spell)) { DK.peek(null); return; } peekT = setTimeout(() => { if (b.isConnected) large(b, h); }, 420);
  }
  const large = (b, h) => { const s = st(), p = s.spell; DK.peek(b, h.id, { cost: p.free ? null : p.deck && h.id === "mirror" && !p.last ? "=" : h.cost, turns: h.turns, say: textOf(h.id, p.deck, s.variant), note: (h.why && !(p.waits && p.waits.length) ? h.why : "") || (h.id === "mirror" && p.last ? `It would be ${CARD[p.last].name}.` : "") }); };
  function click(e) {
    const c = e.target.closest("[data-spell]"), b = e.target.closest("[data-cast]"), k = e.target.closest("[data-deck]"), a = e.target.closest("[data-art]"); if (DK.wasHeld() || (dragged && c)) return true; if (a) { act(a.dataset.art); return true; }
    if (k) { if (k.dataset.deck === "again") X.send({ type: "deck", cards: null }); DK.sync(st(), true); return true; }
    if (c) { pick(+c.dataset.spell); return true; } if (b) { if (b.dataset.cast === "1") cast(); else drop(); return true; } return false;
  }
  /** The server refused something: the card is still there. */
  function refused(text) {
    if (!sel) return false; if (sel.need && !sel.sent && !sel.aim && !sel.first) { sel.none = text; X.redraw(); return true; }        // (nothing to play it on: the card stays open to read)
    clear(); X.redraw(); return false;
  }

  // ------------------------------------------------ the board: what is frozen, shielded or mined
  function marks(s, live) {
    const p = s.spell, A = art(s); if (!p) return []; const out = p.mines.map(q => [q, "mine", svg("mine")]);
    if (p.sees && player(s)) for (const q of p.sees.mines) out.push([q, "mine foe", svg("mine")]);
    for (const x of steps) if (x.boom) out.push([x.sq, x.own ? "mine" : "mine foe", svg("mine")]); else out.push([x.sq, `cursed ${x.own ? "own" : "foe"}`, `<i class="rune" style="--el:${EL[x.id]}">${svg(x.id)}</i>`]); if (A.marks) out.push(...A.marks(s, sel)); for (const q of felt) out.push([q, "felt", ""]);
    if (live && !s.result) { const had = new Set(); for (const r of p.rules) if (r.sq && !had.has(r.kind + r.sq)) { had.add(r.kind + r.sq); out.push([r.sq, r.kind === "frost" ? "frost" : "aegis", svg(r.kind)]); } }
    return out;
  }
  const FILE = "abcdefgh", differ = (a, b) => { const out = []; for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) if (a[y][x] !== b[y][x]) out.push(FILE[x] + (8 - y)); return out; };

  // ------------------------------------------------ a new state from the server
  /** Before the page draws it: is the choice still good? Which cards are new, and what has a card of theirs changed? */
  function before(old, s) {
    const fresh = !old || old.game !== s.game || !old.spell, me = player(s) ? s.you : null; if (fresh) { seen = s.spell.events.reduce((a, e) => Math.max(a, e.n), 0); look = null; sel = null; mode = ""; tempoWas = {}; }
    const top = s.spell.events.reduce((a, e) => Math.max(a, e.n), 0), went = !fresh && (s.ply < old.ply || top < seen); if (went) seen = Math.min(seen, top);       // (a turn was taken back: what comes next counts from there)
    if (fresh || went || old.ply !== s.ply) { steps = []; felt = []; } foeNow = false; woke = [];
    if (!fresh) for (const e of s.spell.events) if (e.n > seen) { if (e.sprung) steps.push({ n: e.n, id: e.id, sq: e.sqs[0], own: e.c === s.you, boom: e.id === "mine", view: e.was ? landed(e, s) : null }); else if (e.id === "card") foeNow = true; }
    if (foeNow && old.ply === s.ply && !s.spell.events.some(e => e.n > seen && e.sprung)) felt = differ(old.rows, s.rows);
    cause = !fresh && me && s.spell.sides[me].tempo !== old.spell.sides[me].tempo ? (went ? "taken back" : reason(old, s)) : ""; if ((sel && (sel.sent || sel.key !== keyOf(s) || s.result)) || (mode && (s.result || s.spell.offer_why))) clear();
    if (look && (look.ply !== s.ply || s.result)) look = null;
    // the first cards are dealt one after the other: when a game begins, or when both decks are chosen
    const began = s.spell.waits ? !!old && !!old.spell && old.game === s.game && old.spell.waits.length > 0 && !s.spell.waits.length : !!old && (fresh || (!old.ready && s.ready)) && !s.ply; if (began) opening(s);
    const pile = x => x.spell.hand.filter(c => x.spell.free && c.id === "mine").length, more = fresh || s.spell.waits ? 0 : (s.spell.hand.length - pile(s)) - (old.spell.hand.length - pile(old));
    if (fresh || s.ply !== old.ply) newMine = !fresh && player(s) && pile(s) > pile(old);
    drawn = !fresh && player(s) && more > 0 ? s.spell.hand.length - more : !fresh && !s.spell.waits && player(s) && s.spell.events.some(e => e.n > seen && e.c === s.you && (e.as || e.id) === "recall" && !e.fizzled) ? old.spell.hand.length - 1 : -1;
    if (s.spell.waits && me && !fresh) { const a = old.spell.sides[me].rest || {}, b = s.spell.sides[me].rest || {}; woke = Object.keys(a).filter(k => !b[k]); }
    if (drawn >= 0 || woke.length) { clearTimeout(before.t); before.t = setTimeout(() => { drawn = -1; woke = []; }, 700); }
  }
  /** The opening scene: who plays whom, and the cards are dealt. It never holds up a move. */
  function opening(s) {
    deal = quick() > 0; setTimeout(() => { deal = false; }, 1300 * (quick() || 1)); if (!X.S.cardIntro || !quick()) return; const host = document.querySelector(".table .frame"), P = s.players; if (!host) return;
    const top = s.you === "b" ? "w" : "b", d = document.createElement("div"), who = c => `<b>${X.esc(P[c].bot ? `Level ${s.level}` : P[c].name)}</b><small>${c === "w" ? "White" : "Black"}</small>`; d.className = "versus"; d.innerHTML = `${who(top)}<div class="fan">${Array.from({ length: 6 }, (_, i) => `<i style="--k:${2.5 - i}">${DK.back()}</i>`).join("")}</div><em>against</em>${who(other(top))}`; host.appendChild(d);
    const q = quick(), kids = Array.from(d.children); kids.forEach((k, i) => k.animate([{ opacity: 0, transform: `translateY(${i < 3 ? -26 : 26}px)` }, { opacity: 1, transform: "none" }], { duration: 420 * q, delay: 60 * i * q, easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards" })); setTimeout(() => { d.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 320 * q, fill: "forwards" }).onfinish = () => d.remove(); }, 1500 * q);
  }
  /** The board with the piece on the mine, before it goes off. */
  function landed(e, s) { try { return { ...X.E.start("standard", e.was).view(), last: s.last, check: false }; } catch (x) { return null; } }
  /** What the board shows until then, or null: the position as it is. */
  const stepped = () => { const x = steps.find(q => q.view); return x ? x.view : null; };
  /** Looking back through the game: the mine that took a piece at this move, { sq, view }. */
  const took = (s, ply) => { const e = s.spell.events.find(q => q.boom && q.ply === ply), view = e && landed(e, { last: s.moves[ply - 1] ? [s.moves[ply - 1].slice(0, 2), s.moves[ply - 1].slice(2, 4)] : null }); return view ? { sq: e.sqs[0], view } : null; };
  /** After it: the choice goes on, and what was just played is shown. (A piece arrives on a mine before the mine goes off.) */
  function after(s) {
    if (sel && sel.aim) stage(); else if (sel && sel.mode === "offer" && !sel.give) offering(); const gift = s.spell.gift; if (gift && !sel && !s.result && player(s) && s.turn === s.you) { const i = s.spell.hand.findIndex(h => h.id === gift.card), n = quick() ? 420 : 0; setTimeout(() => { if (!sel && st() === s) pick(i); }, n); }        // (the card the offering was made for)
    if (felt.length) { clearTimeout(after.t); after.t = setTimeout(() => { felt = []; X.sprung(null); }, 2600); }
    const news = s.spell.events.filter(e => e.n > seen); if (news.length) seen = news[news.length - 1].n; let t = 0;
    news.forEach((e, k) => { t += k ? 450 : e.sprung ? 280 : 0; setTimeout(() => { const g = X.game(); if (g && g.st && g.st.game === s.game && !g.closed) show(e, s); }, t); });
    if (look) arrow();
  }
  const COLD = ["frost", "blizzard"], HARD = ["sabotage", "banish"];
  function show(e, s) {
    const t = art(s).tell && art(s).tell(e, s); if (t) { tell(t, e, s); return; } const g = X.game(), id = e.id, as = e.as || id, own = e.c === s.you, col = EL[as] || "#C6D4FF", spots = g.ply == null ? (id === "card" ? felt : e.sqs).map(q => g.bd.spot(q)) : [], i = steps.findIndex(x => x.n === e.n);
    if (i >= 0) { steps.splice(i, 1); X.sprung(e.boom ? e.sqs[0] : null); if (look) arrow(); }
    X.snd(e.boom || e.held ? "boom" : e.fizzled ? "fizzle" : e.sprung ? "no" : COLD.includes(as) ? "ice" : HARD.includes(as) ? "boom" : "spell");
    if (e.boom && spots[0]) X.fx.blast(spots[0][0], spots[0][1], spots[0][2] * 0.7, 0);
    else if (e.held && spots[0]) { const [x, y, w] = spots[0]; X.fx.blast(x, y, w * 0.4, 0); X.fx.glow(x, y, rgba(EL.aegis, 0.9), w * 1.1, 0.08); X.fx.ring(x, y, EL.aegis, w * 0.75, 6, 0.08); X.fx.ring(x, y, "#FFF3D0", w * 1.1, 3, 0.2); }       // (the shield holds)
    else for (const q of spots) { X.fx.glow(q[0], q[1], rgba(col, 0.85), q[2] * 1.1); X.fx.ring(q[0], q[1], col, q[2] * 0.85, 4, 0.05); X.fx.sparks(q[0], q[1], ["#FFFFFF", col], 10, 170, 0.05); }
    if (id === "card" && !e.fizzled) fly(s, e.c, spots[0]); card(e, s, own, col); if (e.chain && own && !notes()) X.toast("A card on three turns in a row: 1 Tempo more.");
    if (own && !e.fizzled && (as === "foresight" || as === "spyglass")) seek(as === "spyglass", s);
  }
  /** The same for what only the newer games know: a call, an offering, a ritual that begins, a curse that strikes. (Its words: arts.js.) */
  function tell(t, e, s) {
    const g = X.game(), own = e.c === s.you, col = EL[t.id] || "#C6D4FF", i = steps.findIndex(x => x.n === e.n); if (i >= 0) { const x = steps.splice(i, 1)[0]; X.sprung(null, !!x.view); if (look) arrow(); }
    X.snd(t.sound || "spell"); if (g.ply == null) for (const q of e.sqs.map(q => g.bd.spot(q))) { X.fx.glow(q[0], q[1], rgba(col, 0.9), q[2] * 1.15); X.fx.ring(q[0], q[1], col, q[2] * 0.9, 4, 0.05); if (t.sound !== "no") X.fx.sparks(q[0], q[1], ["#FFFFFF", col], t.sound === "altar" || t.sound === "boom" ? 26 : 12, t.sound === "altar" ? 230 : 170, 0.05); }
    if (e.id === "card") fly(s, e.c, e.sqs[0] && g.ply == null ? g.bd.spot(e.sqs[0]) : null); if (X.S.spellShow) notice(t.id, t.title, t.text, own, col, t.ms || 2400, false); else X.toast(`${t.title}. ${t.text}`, t.ms || 2400);
  }
  const rgba = (h, a) => `rgba(${parseInt(h.slice(1, 3), 16)}, ${parseInt(h.slice(3, 5), 16)}, ${parseInt(h.slice(5, 7), 16)}, ${a})`;
  /** A card of the other side, face down, from their seat onto the board. */
  function fly(s, c, to) {
    const from = document.querySelector(`.seat.${c} .backs`), bd = document.querySelector("#bd"), q = quick(); if (!from || !bd || !q || !X.S.spellShow) return; const a = from.getBoundingClientRect(), b = bd.getBoundingClientRect(), d = document.createElement("div"), [x, y] = to ? to : [b.left + b.width / 2, b.top + b.height / 2]; d.className = "flycard"; d.innerHTML = DK.back(); document.body.appendChild(d);
    d.animate([{ transform: `translate(${a.right - 60}px, ${a.top - 30}px) scale(.35) rotate(12deg)`, opacity: 0 }, { opacity: 1, offset: 0.25 }, { transform: `translate(${x - 43}px, ${y - 60}px) scale(1) rotate(-4deg)`, opacity: 1, offset: 0.7 }, { transform: `translate(${x - 43}px, ${y - 60}px) scale(1.5)`, opacity: 0 }], { duration: 760 * q, easing: "cubic-bezier(.3,.7,.3,1)" }).onfinish = () => d.remove();
  }
  /** What was played, for a moment, at the edge of the board. Of the other side's card you learn that there was one, and what it did where you can see it. */
  function card(e, s, own, col) {
    const hid = e.id === "card", name = s.players[e.c].bot ? "The bot" : s.players[e.c].name, what = !hid ? e.what : e.fizzled ? "Your Counterspell cancels it." : felt.length ? `Look at ${felt.slice(0, 4).join(", ")}${felt.length > 4 ? " and more" : ""}.` : s.spell.rules.some(r => r.side === s.you) ? "It binds you this turn." : "Nothing of it can be seen on the board.";
    if (!X.S.spellShow) { if (!own || e.sprung || e.fizzled) X.toast(hid ? `${name} played a card. ${what}` : `${nameOf(e.id)}${e.as ? ` (${nameOf(e.as)})` : ""} ${e.what}.`); return; }
    notice(e.as || e.id, hid ? `${name} played a card` : `${own ? "Your" : `${name}'s`} ${nameOf(e.id)}${e.as ? `, as ${nameOf(e.as)}` : ""}`, what, own, col, own && !e.sprung && !e.fizzled ? 1200 : 2600, e.fizzled);
  }
  function notice(id, title, text, own, col, ms, dull) {
    const host = document.querySelector(".table .frame"); if (!host) return; host.querySelectorAll(".sp-show").forEach(x => x.remove());
    const d = document.createElement("div"); d.className = `sp-show ${own ? "low" : ""} ${dull ? "fizzled" : ""}`; d.style.setProperty("--el", col); d.setAttribute("role", "status"); d.dataset.n = ++shows;
    d.innerHTML = `${id === "card" ? DK.back() : PLUS[id] || CARD[id] ? DK.face(id) : `<span class="sp-sign">${svg(id)}</span>`}<p><b>${X.esc(title)}</b><small>${X.esc(text)}</small></p>`; host.appendChild(d);
    setTimeout(() => { d.classList.add("out"); setTimeout(() => d.remove(), 260); }, ms);
  }

  /** The hint against a bot: the best card and its move, or the best move. The card lights up in the hand, arrows show the rest. */
  function advise(r, s) {
    const g = X.game(), mv = r && r.moves ? r.moves : []; if (r && r.call) { X.snd("move"); notice("call", "Call it", "This card was probably a Bluff.", true, EL.call, 4200); return; }
    if (r && r.offer) { X.snd("move"); g.bd.plan(r.offer, svg("altar"), EL.altar); setTimeout(() => { if (X.game() === g) g.bd.plan(null); }, 5200); notice(r.card, `Give up the ${AR.NAMES[g.bd.code(r.offer)[1]] || "piece"} on ${r.offer} for ${nameOf(r.card)}`, "The altar makes the card stronger, and that is worth more than the piece.", true, EL.altar, 5200); return; }
    if (!r || r.error || (!r.card && !mv.length)) { X.toast("No hint for this position.", 1600); return; } const q = r.sel || {}, L = [], side = s.turn, low = mv.length ? (+mv[0][1] < 5) !== !!g.bd.flipped : false;          // (the words never lie on the start of the arrow)
    if (q.from) L.push({ from: q.from, to: q.to, kind: "hint", w: 12, side }); if (q.a) L.push({ from: q.a, to: q.b, kind: "hint", w: 12, side }); mv.slice(0, 2).forEach((u, i) => L.push({ from: u.slice(0, 2), to: u.slice(2, 4), kind: i ? "alt" : "best", w: i ? 10 : 14, side })); g.bd.arrows(L.reverse()); X.snd("move");
    if (r.card) { const b = document.querySelector(`.seat.me [data-spell][data-card="${r.card}"]`), on = q.sq ? ` ${r.begins ? "carried by" : "on"} ${q.sq}` : q.from ? ` from ${q.from} to ${q.to}` : q.a ? ` with ${q.a} and ${q.b}` : ""; notice(r.card, nameOf(r.card) + on, mv.length > 1 ? "Then make the two moves the arrows show." : "Then the move the arrow shows.", !low, EL[r.card], 5200); if (b && quick()) b.animate([{ transform: "none" }, { transform: "translateY(-12px)" }, { transform: "none" }], { duration: 640, iterations: 3, easing: "ease-in-out" }); }
    else X.toast("Keep your cards for now: make the move the arrow shows.", 2600, low);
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
    const word = e => (e.begins ? (e.id === "card" ? `Ritual on ${e.sqs[0]}` : `${nameOf(e.id)} begins`) : e.id === "call" ? (e.right ? "Bluff caught" : "Wrong call") : e.id === "bluff" && /called/.test(e.what) ? "Not called" : s.variant === "curse" && e.id === "card" ? "A curse" : e.fate === "struck" ? `${nameOf(e.id)} strikes` : e.fate === "broken" ? `${nameOf(e.id)} broken` : e.fate === "dust" ? "Dust" : nameOf(e.id));
    const chip = e => `<span class="sp-chip ${e.fizzled || e.broken || e.fate === "broken" || e.fate === "over" || e.fate === "wasted" ? "fizzled" : ""}" style="--el:${EL[e.as || e.id] || "#C6D4FF"}" title="${X.esc(e.id === "card" ? "Hidden until the game is over" : `${nameOf(e.id)} ${e.what}`)}">${svg(e.id)}${word(e)}</span>`;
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
    if (v0 === "draft") return AR.table(host); const SHOW = v0 === "mines" ? FIELD : AR.DEMO[v0] || CASTS;
    const bd = new PB.Board(host, { demo: true }); bd.speed = 320; let k = 0, t = 0, v = null; const tag = document.createElement("div"); tag.className = "sp-tag"; host.appendChild(tag);
    const step = () => {
      if (!host.isConnected) return; if (document.hidden) { t = setTimeout(step, 800); return; }
      const s = SHOW[k]; if (s.f || s.t || s.m) {              // (the newer games: arts.js)
        if (s.f) v = E.start("standard", s.f).view(); bd.show({ ...v, marks: s.m || [] }, { animate: k > 0 && !!s.f }); tag.hidden = !s.t; if (s.t) { tag.innerHTML = `${svg(s.t[0])}${s.t[1]}`; tag.style.setProperty("--el", EL[s.t[0]] || "#C6D4FF"); } k = (k + 1) % SHOW.length; t = setTimeout(step, s.w || (k === 1 ? 1500 : 1250)); return;
      }
      const [fen, id, sqs] = s; if (fen) { v = E.start("standard", fen).view(); bd.show(v, { animate: k > 0 }); tag.hidden = true; } else { bd.show({ ...v, marks: sqs.map(q => [q, id === "frost" || id === "mine" ? id : "aim", id === "mine" ? svg(id) : ""]) }); tag.innerHTML = `${svg(id)}${CARD[id].name}`; tag.style.setProperty("--el", EL[id]); tag.hidden = false; }
      k = (k + 1) % SHOW.length; t = setTimeout(step, fen ? (k === 0 ? 2200 : 1100) : 1300);
    };
    step(); return { stop: () => clearTimeout(t) };
  }
  /** Every card, for the rules beside the game. */
  const book = kind => {
    if (kind === "curse") return `<h4>The curses</h4><ul class="sp-book">${window.CardGame.CURSES.map(id => `<li style="--el:${EL[id]}"><span>${svg(id)}</span><p><b>${PLUS[id].name}</b>${X.esc(PLUS[id].text)} <u>${X.esc(PLUS[id].cure)}</u></p></li>`).join("")}</ul>`;
    if (kind === "ritual") return `<h4>The rituals, and their turns</h4><ul class="sp-book turns">${Object.entries(window.CardGame.RITES).map(([id, n]) => `<li style="--el:${EL[id]}"><span>${svg(id)}</span><p><b>${CARD[id].name}</b><em>${n}</em>${X.esc(textOf(id, true, kind))}</p></li>`).join("")}</ul>`;
    const deck = !["spell", "mines"].includes(kind), free = kind === "mines", cost = id => (id === "bluff" ? -1 : deck ? DK.costOf(id) : CARD[id].cost), all = [...(kind === "hidden" ? [["bluff", PLUS.bluff]] : []), ...Object.entries(CARD).filter(([id]) => (deck || id !== "timewarp") && !(free && ["channel", "siphon"].includes(id)))];
    return `<h4>The cards</h4><ul class="sp-book">${all.sort((a, b) => (free ? (b[0] === "mine") - (a[0] === "mine") : 0) || cost(a[0]) - cost(b[0])).map(([id, c]) => `<li style="--el:${EL[id]}"><span>${svg(id)}</span><p><b>${c.name}</b>${free ? " " : `<em>${id === "bluff" ? 0 : deck ? DK.sign(id) : c.cost}</em>`}${X.esc(textOf(id, deck))}</p></li>`).join("")}</ul>`;
  };

  return { init(x) { X = x; addEventListener("pointerdown", grab); addEventListener("pointerover", point); DK.holdable(document.querySelector("#app"), c => { const s = st(), h = s && c.dataset.spell && s.spell.hand[+c.dataset.spell]; if (h) large(c, h); }); }, hand, click, aim, pick, cast, marks, before, after, stepped, took, list, demo, book, refused, drop, notice, advise,
    get aiming() { return !!(sel && sel.aim); }, act, get chosen() { return sel; }, get mode() { return mode; }, stuck: q => { const s = st(), f = s && art(s).stuck; return f ? f(s, q) : ""; }, reset() { sel = null; mode = ""; look = null; seen = 0; steps = []; felt = []; } };
})();
