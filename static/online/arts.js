/* What the newer games with cards add to the hand and to the board: open hands after a draft (Draft Chess), calling a Bluff (Hidden Hand), the altar
   (Sacrifice Chess), pieces that carry a ritual (Ritual Chess), hidden squares and struck pieces (Curse Chess). spells.js asks here at every
   step; whatever a game says nothing about stays as it is in Spellbook. The rules are the server's (engine/spells.py).

     ART[variant] = {
       foe(s, c)        what the other seat shows, or null                  top(s)       what stands above your cards, in place of the Tempo
       more(s)          something beside your Tempo                         card(s, h)   how a card of yours looks: { face, cls, why }
       say(s)           the words below your cards, while none is chosen    act(s, h, sel)   the same for the card you have chosen
       marks(s)         what is marked on the board: [square, class, html below the piece, html above it]
       tell(e, s)       a card or an event, in words: { title, text, id, sound, ms }, or null
     }                                                                                                                                     */
window.PlayArts = (() => {
  "use strict";
  const { PLUS, EL, GAMES } = window.TabulaCards, DK = window.PlayDecks, CG = window.CardGame, svg = DK.svg;
  const NAMES = { P: "pawn", N: "knight", B: "bishop", R: "rook", Q: "queen", K: "king" }, WORD = ["no", "one", "two", "three", "four", "five", "six"], turns = n => `${n} turn${n === 1 ? "" : "s"}`, other = c => (c === "w" ? "b" : "w"), up = t => t.charAt(0).toUpperCase() + t.slice(1);
  const at = (rows, sq) => rows[8 - +sq[1]]["abcdefgh".indexOf(sq[0])] || "", man = (s, sq) => NAMES[at(s.rows, sq)[1]] || "piece", name = id => DK.cardOf(id).name, and = l => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}`);
  const FLAME = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.800c3.200 3.700 5.600 6.700 5.600 10.700A5.600 5.600 0 0 1 12 19.200a5.600 5.600 0 0 1-5.600-5.700c0-2.300 1-3.900 2.200-5.200.3 1.700 1 2.700 2 3.100C10 8.200 10.600 5.200 12 2.800z"/><path d="M8 21.500h8"/></svg>';
  const player = s => s.you === "w" || s.you === "b", mine = s => player(s) && s.turn === s.you && !s.result && s.ready && !(s.spell.waits || []).length, who = (s, c) => (s.players[c].bot ? "The bot" : s.players[c].name);
  /** How many of something are out, as small lights: "Rituals charging: one of two". */
  const slots = (word, n, max, cls = "") => `<div class="sp-tempo slots ${cls}" role="img" aria-label="${word}: ${n} of ${max}"><span>${word}</span>${Array.from({ length: max }, (_, i) => `<i class="${i < n ? "on" : ""}"></i>`).join("")}</div>`;
  /** A mark on the board: the glow below a piece, and the small sign with a number above it. */
  const glow = id => `<i class="aura" style="--el:${EL[id] || "#C6A8FF"}"></i>`, tag = (icon, n, el, cls = "") => `<i class="tagged ${cls}" style="--el:${el}">${icon}${n === "" ? "" : `<b>${n}</b>`}</i>`;
  const faces = (ids, rest, of) => `<div class="backs open">${ids.map(id => DK.face(id, { rest: (rest || {})[id] || 0, of: typeof of === "object" ? of[id] : of })).join("")}</div>`;

  // ================================================================ Draft Chess: both hands are known
  const draft = {
    foe(s, c) { const p = s.spell, own = p.decks && p.decks[c]; if (!own || (p.waits && p.waits.length)) return null; return `<div class="sp-foe"><span class="hidden">Their six cards</span>${faces(own)}</div>`; },
  };

  // ================================================================ Hidden Hand: was that a Bluff?
  const H = GAMES.hidden;
  const hidden = {
    card: (s, h) => (h.id === "bluff" ? { face: { of: H.rest } } : null),
    say(s) {
      const p = s.spell, k = p.call; if (!mine(s) || !k || !k.now) return null; const had = p.events.filter(e => e.id === "call" && e.c === s.you), hit = had.filter(e => e.right).length, so = !had.length ? "" : had.length === 1 ? ` The one you called before was ${hit ? "a Bluff" : "real"}.` : ` Of the ${had.length} you called before, ${hit === had.length ? "all were Bluffs" : hit ? `${WORD[hit] || hit} ${hit === 1 ? "was a Bluff" : "were Bluffs"}` : "none was a Bluff"}.`;
      return `<div class="sp-text"><p><b>Was that a Bluff?</b> ${who(s, other(s.you))} played a card that left no trace.${so}</p>${k.why ? `<p class="why">${k.why}</p>` : `<button class="btn gold small" data-art="call">Call it</button><small class="stake">A Bluff: you win ${H.call} Tempo from them. A real card: you pay ${H.call}.</small>`}</div>`;
    },
    tell(e, s) {
      if (e.id === "call") {
        const own = e.c === s.you, n = `${H.call} Tempo`; if (!player(s)) return { id: "call", title: `${who(s, e.c)} calls`, text: up(e.what) + ".", sound: e.right ? "free" : "no" };
        return own ? { id: "call", title: e.right ? "You caught a Bluff" : "The card was real", text: e.right ? `${n} go from them to you.` : `You pay them ${n}. Which card it was, they keep to themselves.`, sound: e.right ? "free" : "no", ms: 3000 }
          : { id: "call", title: e.right ? "They saw through your Bluff" : "They called a real card", text: e.right ? `${n} go from you to them.` : `${n} go from them to you.`, sound: e.right ? "no" : "free", ms: 3000 };
      }
      if (e.id === "bluff" && /called/.test(e.what)) return { id: "bluff", title: "Nobody called your Bluff", text: `It brings you ${H.pays} Tempo.`, sound: "free", ms: 2000 };
      return null;
    },
  };

  // ================================================================ Sacrifice Chess: a piece for a card
  const A = GAMES.altar, TIMES = { P: CG.TIMES[1], N: CG.TIMES[2], B: CG.TIMES[3], R: CG.TIMES[4], Q: CG.TIMES[5] };
  /** What the piece on this square would bring for this card: [how often it works, what still has to be paid]. (Like AltarGame.worth in engine/spells.py.) */
  function worth(s, h, sq) { const p = s.spell, t = at(s.rows, sq)[1], as = h.id === "mirror" ? p.last || "mirror" : h.id; return [Math.min(CG.MOST[as] || A.most, TIMES[t][h.cost > A.small ? 1 : 0] + (p.behind[s.you] ? 1 : 0)), t === "P" ? Math.max(0, h.cost - A.off) : 0]; }
  /** The pieces that could be given up for this card. */
  const offers = (s, h) => (s.spell.offers || []).filter(q => worth(s, h, q)[1] <= s.spell.sides[s.you].tempo);
  const often = n => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);
  const altar = {
    foe: null,
    sign(s, c) { const p = s.spell, on = p.altar[c]; return `<span class="altarsign ${on ? "on" : ""}" title="${on ? (p.opens[c] ? `The altar opens in ${turns(p.opens[c])}` : "This side can still make its offering") : "The altar has had its offering"}${p.behind[c] ? ". Three points behind: every offering works once more" : ""}">${svg("altar")}${p.behind[c] && on ? "<b>+1</b>" : ""}</span>`; },
    more(s) { const p = s.spell, on = p.altar[s.you], can = !p.offer_why; return `<button type="button" class="altarsign ${on ? "on" : ""} ${can ? "can" : ""}" data-art="altar" title="${on ? (p.opens[s.you] ? `The altar opens in ${turns(p.opens[s.you])}` : "The altar: give up a piece for a card, once a game") : "The altar has had its offering"}" ${on && !s.result ? "" : "disabled"}>${svg("altar")}<span>${on ? "Altar" : "Used"}</span>${on && p.opens[s.you] ? `<b class="soon">${p.opens[s.you]}</b>` : p.behind[s.you] && on ? "<b>+1</b>" : ""}</button>`; },
    card(s, h, sel, mode) { const g = s.spell.gift; if (g) return g.card === h.id ? { face: { times: g.left > 1 ? g.left : 0, cost: g.pay }, cls: "gifted" } : null; return mode === "altar" ? (h.gift ? { why: "", cls: "worthy" } : { cls: "off", why: "An offering is wasted on this card now." }) : null; },
    say(s, mode) { if (mine(s) && s.spell.rules.some(r => r.kind === "altar") && !(s.spell.gift && s.spell.gift.left)) return "<p>Now make your move. In the turn of an offering it can't take anything.</p>"; return mode === "altar" ? `<div class="sp-text"><p><b>The altar</b> takes one piece a game. Which card is it for? It may rest, or cost more than you have.${s.spell.behind[s.you] ? " You are three points behind: it works once more." : ""}</p><button class="quiet" data-cast="0">Back</button></div>` : null; },
    act(s, h, sel) {
      const p = s.spell, g = p.gift, as = h.id === "mirror" && p.last ? p.last : h.id, nm = name(h.id); if (g && g.card === h.id) return { lead: `<b>${nm}</b> ${p.sides[s.you].played ? `${g.left > 1 ? `${often(g.left)} more` : "once more"}, free: the offering has paid for it.` : g.left > 1 ? (DK.cardOf(as).need ? `works ${often(g.left)} this turn, each time where you choose.` : `works ${often(g.left)} at once.`) : "The offering is made: play it."}` };
      if (sel.give) {
        const [n, pay] = worth(s, h, sel.give), t = man(s, sel.give), big = DK.cardOf(as).need;
        return { lead: `<b>Give up your ${t} on ${sel.give}?</b> ${nm} ${n > 1 ? `works ${often(n)}${big ? "" : " at once"} then, and ` : "then "}costs ${pay ? `${pay} Tempo` : "nothing"}.`, act: `<button class="btn gold small" data-art="give" ${sel.sent ? "disabled" : ""}>Sacrifice the ${t}</button>` };
      }
      if (sel.mode === "offer") { const l = offers(s, h); return { lead: `<b>An offering for ${nm}</b> The stronger the piece, the more often it works. A pawn takes ${A.off} Tempo off its price.`, act: l.length ? '<p class="go">Choose one of your pieces.</p>' : '<p class="why">There is no piece you could give up for it now.</p>' }; }
      return { extra: h.gift && !p.offer_why ? `<button class="btn small altarbtn" data-art="offer">${svg("altar")}Sacrifice a piece</button>` : "" };
    },
    /** What each piece would bring, written on the board while one is being chosen. */
    marks(s, sel) { const h = sel && s.spell.hand[sel.i]; if (!h || sel.mode !== "offer") return []; return (sel.give ? [sel.give] : offers(s, h)).map(q => { const [n, pay] = worth(s, h, q); return [q, `offered ${sel.give ? "on" : ""}`, glow("altar"), tag("", at(s.rows, q)[1] === "P" ? (pay ? `${pay}` : n > 1 ? `\u00d7${n}` : "free") : `\u00d7${n}`, EL.altar, "worth")]; }); },
    tell(e, s) { if (e.id !== "altar") return null; const own = e.c === s.you, t = NAMES[e.piece] || "piece"; return { id: "altar", title: own ? "Your offering" : `${who(s, e.c)} makes an offering`, text: `The ${t} on ${e.sqs[0]} is given up for a card.`, sound: "altar", ms: own ? 1500 : 3000 }; },
  };
  altar.offers = offers; altar.worth = worth; altar.stuck = s => (s.spell.rules.some(r => r.kind === "altar" && r.side === s.you) ? "In the turn of an offering your moves can't take anything." : "");

  // ================================================================ Ritual Chess: pieces that carry a spell
  const R = GAMES.ritual;
  const ritual = {
    top: s => slots("Rituals charging", s.spell.rites.filter(r => r.owner === s.you).length, R.most, "rites"),
    foe(s, c) {
      const p = s.spell; if (p.waits && p.waits.length) return null; const n = p.rites.filter(r => r.owner === c).length, sees = p.sees && player(s) ? p.sees.hand : null, d = p.sides[c];
      return `<div class="sp-foe"><span class="hidden">${n ? `${up(WORD[n])} ritual${n > 1 ? "s" : ""} charging` : "No ritual charging"}</span>${sees ? faces(sees, d.rest, R.broken) : `<div class="backs">${Array.from({ length: d.cards }, () => DK.back()).join("")}</div>`}</div>`;
    },
    /** A ritual in the hand: how long it takes, or how far it is. */
    card(s, h) { if (h.on === undefined) return { face: { turns: h.turns, cost: null } }; const wait = h.n > 0; return { face: { cost: null, turns: null, charge: wait ? h.n : 0, of: h.turns, on: h.on }, cls: wait ? "charging" : "ready" }; },
    say(s) {
      const p = s.spell, own = p.rites.filter(r => r.owner === s.you), done = own.filter(r => !r.n), still = own.filter(r => !r.on && r.n); if (s.result || !s.ready || (p.waits || []).length) return null;
      if (!mine(s)) return `<p>Their turn. ${own.length ? "Keep the pieces that carry your rituals out of reach." : "A piece on your third rank or further can carry a ritual."}</p>`; if (p.sides[s.you].played) return "<p>Now make your move.</p>"; if (p.rules.some(r => r.side === s.you)) return null;
      if (done.length) return `<p>${and(done.map(r => `<b>${name(r.id)}</b>`))} ${done.length > 1 ? "are" : "is"} ready: release ${done.length > 1 ? "one of them" : "it"} now, or keep ${done.length > 1 ? "them" : "it"} for a better moment.</p>`;
      if (still.length) return `<p><b>${name(still[0].id)}</b> doesn't charge while its piece stands on your first two ranks.</p>`; return `<p>${own.length < R.most ? (p.hand.some(h => !h.why) ? "Begin a ritual if you like, then make your move." : "Bring a piece to your third rank: it can carry a ritual there.") : "Both of your rituals are charging. Make your move."}</p>`;
    },
    act(s, h, sel) {
      const nm = name(h.id), text = DK.words(h.id, "ritual").text; if (h.on !== undefined) return h.n ? { lead: `<b>${nm}</b> ${text} It is carried by your ${man(s, h.on)} on ${h.on}.` } : null;
      return { lead: `<b>${nm}</b> ${text}`, act: h.why ? null : sel.aim ? `<p class="go">Which piece shall carry it? ${up(WORD[h.turns])} turns, a pawn ${WORD[h.turns + R.pawn]}.</p>` : null };
    },
    marks(s) { return s.spell.rites.map(r => { const own = r.owner === s.you || r.id !== undefined, el = own ? EL[r.id] : "#FF8A5C"; return [r.sq, `rite ${r.owner === s.you ? "own" : "foe"} ${own && r.n === 0 ? "ready" : ""} ${r.on ? "" : "still"}`, `<i class="aura" style="--el:${el}"></i>`, own ? tag(svg(r.id), r.n || "", el, r.n === 0 ? "ready" : "") : tag(FLAME, r.age || "", el)]; }); },
    tell(e, s) {
      const own = e.c === s.you, sq = e.sqs[0], nm = e.id === "card" ? "" : name(e.id); if (e.broken) return { id: e.id, title: own ? `Your ${nm} is broken` : `${nm} is broken`, text: own ? `Its bearer on ${sq} is gone. The ritual rests for ${R.broken} turns.` : `You have stopped it: ${nm} was charging on ${sq}.`, sound: own ? "no" : "free", ms: 3000 };
      if (e.begins) return e.id === "card" ? { id: "card", title: `${who(s, e.c)} begins a ritual`, text: `On ${sq}. Which one, you will see. Take the piece, and it is broken.`, sound: "charge", ms: 3000 } : { id: e.id, title: `Your ${nm} begins`, text: up(e.what.replace(/^begins on /, "")).replace("The ", "On the ") + ".", sound: "charge", ms: 1500 };
      return null;
    },
  };

  // ================================================================ Curse Chess: squares that strike
  const C = GAMES.curse, KINDS = Object.keys(C.lasts), FREE = Array.from({ length: 32 }, (_, i) => "abcdefgh"[i % 8] + (3 + (i >> 3)));
  /** What has happened to a struck piece, and what its owner can do about it. */
  function plight(h, s) {
    const own = h.side === s.you, t = `<b>${name(h.kind)}</b> ${own ? "Your" : "Their"} ${man(s, h.sq)} on ${h.sq}`, n = turns(h.left);
    return { stone: `${t} can't move for ${n}.${own ? " Step next to it with another piece and it is free." : ""}`, doom: h.left ? `${t} crumbles after ${n}${own ? ", unless it takes something or gives check." : "."}` : `${t} would crumble now, but it covers the king.`, toad: `${t} was a ${NAMES[h.was]} and is one again after ${n}${own ? ", or as soon as it takes something." : "."}`,
      shame: `${t} can't capture for ${n}.${own ? " Your first two ranks set it free." : ""}`, rage: `${t} has to capture whenever it can, for ${n}.` }[h.kind];
  }
  const curse = {
    top: s => slots("Your curses on the board", s.spell.curses.filter(x => x.owner === s.you).length, C.most, "curses"),
    foe(s, c) {
      const p = s.spell, d = p.sides[c]; if (p.waits.length) return `<div class="sp-foe"><span class="hidden">${p.waits.includes(c) ? "Hiding a first curse" : "The first curse is hidden"}</span></div>`; const n = s.result ? p.curses.filter(x => x.owner === c).length : (p.hints || []).length;
      return `<div class="sp-foe"><span class="hidden">${n ? `${up(WORD[n])} curse${n > 1 ? "s" : ""} waiting` : "No curse on the board"}</span>${faces(KINDS, d.rest, C.rest)}</div>`;
    },
    card(s, h) { const p = s.spell, x = p.curses.find(y => y.owner === s.you && y.kind === h.id), first = p.waits.includes(s.you); return { face: { cost: null, of: C.rest[h.id], lies: x && x.sq }, ...(first ? { why: "" } : {}), cls: x ? "lies" : "" }; },
    say(s) {
      const p = s.spell; if (s.result) return null; if (p.waits.length) { const x = p.curses.find(y => y.owner === s.you); return p.waits.includes(s.you) ? `<p><b>Hide your first curse.</b> Choose one, then an empty square in the middle. They only learn its file.</p>` : `<div class="sp-text"><p><b>${name(x.kind)}</b> lies on ${x.sq}. ${who(s, other(s.you))} is still choosing.</p><button class="btn small" data-deck="again">Another one</button></div>`; }
      if (!s.ready) return null; const own = p.hexes.filter(h => h.side === s.you).sort((a, b) => (a.kind === "doom" ? -1 : 0) - (b.kind === "doom" ? -1 : 0) || a.left - b.left); if (own.length && (mine(s) || own[0].kind === "doom")) return own.slice(0, 2).map(h => `<p>${plight(h, s)}</p>`).join("");
      if (!mine(s)) return `<p>Their turn. ${p.curses.length ? "They only know the files your curses lie on." : "Your curses strike again when they have rested."}</p>`; if (p.sides[s.you].played) return "<p>Now make your move.</p>"; const can = p.hand.filter(h => !h.why);
      return `<p>${!can.length ? "Make your move." : can.some(h => p.curses.some(x => x.owner === s.you && x.kind === h.id)) && p.curses.filter(x => x.owner === s.you).length >= C.most ? "You can move a curse to another square, then make your move." : "Hide a curse if you like, then make your move."}${p.hints.length ? " Where the squares glow, one of theirs may lie." : ""}</p>`;
    },
    act(s, h, sel) { const c = PLUS[h.id], lies = s.spell.curses.find(x => x.owner === s.you && x.kind === h.id); return { lead: `<b>${c.name}</b> ${c.text} ${c.cure}${lies && !h.why ? ` It lies on ${lies.sq}.` : ""}`, act: h.why && !s.spell.waits.includes(s.you) ? null : sel.aim ? `<p class="go">${lies ? "Choose its new square." : "Choose an empty square."}</p>` : null }; },
    marks(s) {
      const p = s.spell, out = []; if (!s.result) for (const l of p.hints || []) for (const q of l) out.push([q, "hinted", "<i></i>"]);
      for (const x of p.curses) out.push([x.sq, `cursed ${x.owner === s.you ? "own" : "foe"}`, `<i class="rune" style="--el:${EL[x.kind]}">${svg(x.kind)}</i>`]);
      for (const h of p.hexes) out.push([h.sq, `hexed ${h.kind}`, glow(h.kind), tag(svg(h.kind), h.left || "", EL[h.kind])]); return out;
    },
    tell(e, s) {
      const own = e.c === s.you, sq = e.sqs[0]; if (e.id === "card") { const l = s.spell.hints[s.spell.hints.length - 1]; return { id: "card", title: `${who(s, e.c)} hid a curse`, text: l && l.length ? `It lies somewhere on the ${l[0][0]}-file.` : "You don't know where.", sound: "curse", ms: 2600 }; }
      const c = PLUS[e.id]; if (!c) return null; if (!e.fate) return { id: e.id, title: `Your ${c.name}`, text: up(e.what) + ".", sound: "curse", ms: 1300 };
      // (e.c: whose curse it is when it strikes, and whose piece it is when it ends)
      const hit = e.fate === "struck", dust = e.fate === "dust", h = hit && s.spell.hexes.find(x => x.sq === sq && x.kind === e.id), hurt = hit && !own; return { id: e.id, title: hit ? `${own ? "Your" : "Their"} ${c.name} strikes` : dust ? `${c.name}: ${own ? "their piece crumbles" : "your piece crumbles"}` : e.fate === "wasted" ? `${c.name} finds nothing` : `${c.name} is ${e.fate === "over" ? "over" : "broken"}`,
        text: hurt && h ? plight(h, s).replace(/<b>.*?<\/b> /, "") : up(e.what) + ".", sound: hit ? "curse" : dust ? "boom" : e.fate === "wasted" ? "fizzle" : "free", ms: hurt ? 4200 : 2600 };
    },
    /** Why a struck piece can't do what its owner wants. */
    stuck(s, sq) { const h = s.spell.hexes.find(x => x.sq === sq && x.side === s.you); if (h && h.kind === "stone") return `It is stone for ${turns(h.left)}. Step next to it with another piece.`; return s.spell.hexes.some(x => x.side === s.you && x.kind === "rage") ? "Your raging piece has to capture first." : h && h.kind === "shame" ? `It can't capture for ${turns(h.left)}.` : ""; },
  };
  curse.free = s => FREE.filter(q => !at(s.rows, q) && !s.spell.curses.some(x => x.owner === s.you && x.sq === q));

  // ================================================================ the lobby's small board: each game in a few pictures
  /* f: the position (or none: the one before), m: what is marked, t: a sign with a few words, [icon, words] */
  const bears = (sq, id, n) => [sq, `rite own ${n ? "" : "ready"}`, `<i class="aura" style="--el:${EL[id]}"></i>`, tag(svg(id), n || "", EL[id], n ? "" : "ready")], lying = (sq, id) => [sq, "cursed own", `<i class="rune" style="--el:${EL[id]}">${svg(id)}</i>`], struck = (sq, id, n) => [sq, `hexed ${id}`, glow(id), tag(svg(id), n || "", EL[id])], aim = sq => [sq, "aim", ""];
  const DEMO = {
    hidden: [{ f: "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 6 5" }, { t: ["card", "A card..."] }, { f: "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQK2R b KQkq - 0 5", t: ["card", "A Mine?"] }, { t: ["call", "Black calls"] }, { t: ["bluff", "A Bluff!"], w: 1900 }, { f: "r1bq1rk1/pppp1ppp/2n2n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQK2R w KQ - 1 6", w: 1800 }],
    altar: [{ f: "r2q1rk1/ppp2ppp/2npbn2/2b1p3/2B1P3/2NPBN2/PPPQ1PPP/R4RK1 w - - 4 9" }, { m: [["a1", "offered on", glow("altar"), tag("", "\u00d73", EL.altar, "worth")]], t: ["altar", "A rook given"], w: 1700 }, { f: "r2q1rk1/ppp2ppp/2npbn2/2b1p3/2B1P3/2NPBN2/PPPQ1PPP/5RK1 w - - 0 9", m: [aim("f7")], t: ["sabotage", "Sabotage \u00d73"] }, { f: "r2q1rk1/ppp3pp/2npbn2/2b1p3/2B1P3/2NPBN2/PPPQ1PPP/5RK1 w - - 0 9", m: [aim("g7")], t: ["sabotage", "Sabotage \u00d73"], w: 800 }, { f: "r2q1rk1/ppp4p/2npbn2/2b1p3/2B1P3/2NPBN2/PPPQ1PPP/5RK1 w - - 0 9", m: [aim("h7")], t: ["sabotage", "Sabotage \u00d73"], w: 800 }, { f: "r2q1rk1/ppp5/2npbn2/2b1p3/2B1P3/2NPBN2/PPPQ1PPP/5RK1 w - - 0 9", w: 2000 }],
    ritual: [{ f: "r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 7" }, { m: [bears("f3", "banish", 3)], t: ["banish", "Banish, 3 turns"], w: 1800 }, { f: "r1bq1rk1/ppp2pp1/2np1n1p/2b1p3/2B1P3/2NP1N1P/PPP2PP1/R1BQ1RK1 w - - 0 8", m: [bears("f3", "banish", 2)] }, { f: "r1bq1rk1/1pp2pp1/p1np1n1p/2b1p3/2B1P3/2NPBN1P/PPP2PP1/R2Q1RK1 w - - 0 9", m: [bears("f3", "banish", 1)] }, { f: "r2q1rk1/1pp2pp1/p1npbn1p/2b1p3/2B1P3/2NPBN1P/PPPQ1PP1/R4RK1 w - - 2 10", m: [bears("f3", "banish", 0), aim("c5")], t: ["banish", "Ready"], w: 1700 }, { f: "r2q1rk1/1pp2pp1/p1npbn1p/4p3/2B1P3/2NPBN1P/PPPQ1PP1/R4RK1 w - - 0 10", t: ["banish", "Released"], w: 2000 }],
    curse: [{ f: "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2" }, { m: [lying("c6", "toad")], t: ["toad", "A curse, hidden"], w: 1700 }, { f: "rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2", m: [lying("c6", "toad")] }, { f: "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3", m: [lying("c6", "toad")], w: 700 }, { f: "r1bqkbnr/pppp1ppp/2p5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 3", m: [struck("c6", "toad")], t: ["toad", "Now it's a pawn"], w: 2000 }, { f: "r1bqkbnr/pppp1ppp/2p5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 1 3", m: [struck("c6", "toad")] }, { f: "r1bqkbnr/pppp1ppp/8/1n2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4", t: ["toad", "Free again"], w: 2100 }],
  };
  /** Draft Chess in the lobby: sixteen small cards, and both sides pick. */
  function table(host) {
    const order = GAMES.draft.order; let T = 0, k = 0, left = [], got = [[], []]; host.classList.add("minidraft");
    const deal = () => { const t = DK.table(); left = t.slice(); got = [[], []]; k = 0; host.innerHTML = t.map(id => `<span data-id="${id}">${DK.face(id)}</span>`).join(""); };
    const step = () => { if (!host.isConnected) return; if (document.hidden) { T = setTimeout(step, 800); return; } if (k > order.length) deal(); else if (k < order.length) { const c = order[k] === "w" ? 0 : 1, id = DK.pick(left, got[c], got[c ^ 1], Math.random, 6); left = left.filter(x => x !== id); got[c].push(id); const e = host.querySelector(`[data-id="${id}"]`); if (e) e.className = order[k]; } k++; T = setTimeout(step, k > order.length ? 2400 : 620); };
    deal(); T = setTimeout(step, 900); return { stop: () => { clearTimeout(T); host.classList.remove("minidraft"); } };
  }

  const ART = { draft, hidden, altar, ritual, curse }, NONE = {};
  return { of: v => ART[v] || NONE, ART, DEMO, table, FLAME, NAMES, plight, slots };
})();
