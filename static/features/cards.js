/* Spell cards: a card layer on top of a game against a bot (Menu, Card duel; and Conquest battles).

   Each side holds a hand of cards and has Tempo, the energy cards cost. On your own turn, before your move, you may
   play one card. You gain 1 Tempo at the start of each of your turns (up to 6) and draw a card every third turn.
   Board cards (Swap, Blink, Reinforcements, Knighting, Sabotage) change the position and the game goes on from it;
   rule cards (Frost lock, Aegis, Ceasefire) bind the opponent's next turn; Haste gives you a second move; Foresight
   and Spyglass show what the engine sees; Time warp takes back a move pair; Hourglass adds time.
   The rules of each card are checked on the server with python-chess (engine/cards.py), which also decides the
   bot's cards with a quick Stockfish search and says which moves it wants them for. The bot's cards stay face down:
   you see that one was played and what it changed on the board. Settings, Spell cards has a switch for each part. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const S = T.S, $ = T.$, esc = T.esc, $$ = (q, r = document) => Array.from(r.querySelectorAll(q));

  // ---------------------------------------------------------------- the cards
  const { ICON, CARD, EL } = window.TabulaCards;          // cardset.js
  const EXPANSION = ["channel", "recall", "phalanx", "blizzard", "siphon", "scry", "silence", "rally", "ascend", "banish"];

  // ---------------------------------------------------------------- heroes: a passive power and one ultimate a game
  const ULT_AT = 6;                     // charge for the ultimate: +1 each of your turns, +1 each capture you make
  const HEROES = {
    wintermere: { name: "Wintermere", title: "the Frostwarden", color: "#8FD8FF", free: true,
      passive: "Frost lock and Blizzard cost 1 less.", ult: "Whiteout", ultText: "Freeze two enemy pieces of your choice on their next turn.",
      disc: { frost: 1, blizzard: 1 }, art: '<path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9"/><path d="M9.8 4.4 12 6.2l2.2-1.8M9.8 19.6 12 17.8l2.2 1.8M5.6 10.2l.3 2.8-2.6 1.1M18.4 13.8l-.3-2.8 2.6-1.1"/>' },
    ironclad: { name: "Ironclad", title: "the Warlord", color: "#FF8A5B", free: true,
      passive: "Each capture you make gives 1 more Tempo.", ult: "Blitz", ultText: "Move twice this turn, free (as Haste). You can still play a card.",
      disc: {}, art: '<path d="M5 19 19 5M14.5 5H19v4.5M5 5l4 4M15 15l4 4M19 14.5V19h-4.5"/><path d="M4 20l3-1-2-2z"/>' },
    sage: { name: "Sage", title: "the Tactician", color: "#C9A8FF", price: 120,
      passive: "You draw a card every second turn instead of every third.", ult: "Grand plan", ultText: "Gain 3 Tempo and draw a card.",
      disc: {}, art: '<circle cx="12" cy="12" r="8.5"/><path d="M12 6v6l4 2.5"/><path d="M12 2v1.5M12 20.5V22M2 12h1.5M20.5 12H22"/>' },
    magpie: { name: "Magpie", title: "the Trickster", color: "#7FE0C2", price: 120,
      passive: "Counterspell and Mine cost 1 less.", ult: "Pickpocket", ultText: "Steal a random card from their hand.",
      disc: { counter: 1, mine: 1 }, art: '<path d="M4 15c3-1 5-4 6-8 1 3 3 4.5 6 4.5l4-2.5-1.5 4.5C17 17 13 19 8 18.5L4 21z"/><circle cx="14.2" cy="10" r=".9"/>' },
    mason: { name: "Mason", title: "the Architect", color: "#9BE37D", price: 160,
      passive: "Swap, Blink, Reinforcements and Knighting cost 1 less.", ult: "Rebuild", ultText: "A lost pawn returns on your second rank, and you gain 2 Tempo.",
      disc: { swap: 1, blink: 1, reinforce: 1, knighting: 1 }, art: '<path d="M3 20h18M5 20v-6h14v6M8 14V9h8v5M10.5 9V5h3v4"/><path d="M5 17h14M8 11.5h8"/>' },
  };
  const HERO_IDS = Object.keys(HEROES);

  // ---------------------------------------------------------------- your collection: shards, unlocked cards and heroes, your deck
  const CKEY = "tabula.cards.collection.v1", DECK_SIZE = 10;
  const PRICE = { common: 40, rare: 80, legendary: 160 };
  function coll() {
    let c = null; try { c = JSON.parse(localStorage.getItem(CKEY) || "null"); } catch (e) { c = null; }
    if (!c || typeof c !== "object") c = {};
    c.shards = Math.max(0, +c.shards || 0); c.owned = c.owned || {}; c.heroes = c.heroes || {}; c.games = +c.games || 0; c.wins = +c.wins || 0;
    if (!Array.isArray(c.deck)) c.deck = null;
    return c;
  }
  const saveColl = c => { try { localStorage.setItem(CKEY, JSON.stringify(c)); } catch (e) { /* storage */ } };
  const collecting = () => S.cardsCollect !== false;
  // every card of the first sets is yours from the start; the expansion is unlocked with shards
  const owns = (id, c = coll()) => !collecting() || !EXPANSION.includes(id) || !!c.owned[id];
  const ownsHero = (h, c = coll()) => !collecting() || !!HEROES[h].free || !!c.heroes[h];
  const copiesMax = id => (CARD[id].rarity === "legendary" ? 1 : 2);
  // a sensible deck from what you own: two of the good commons and rares, one legendary
  function autoDeck(c = coll()) {
    const pref = ["frost", "aegis", "haste", "swap", "ceasefire", "phalanx", "blizzard", "knighting", "sabotage", "counter", "mine", "recall", "channel", "blink", "reinforce", "foresight", "mirror", "spyglass", "timewarp"];
    const out = [];
    for (const id of pref) {
      if (!owns(id, c) || out.length >= DECK_SIZE) continue;
      if (CARD[id].rarity === "legendary" && out.some(x => CARD[x].rarity === "legendary")) continue;
      out.push(id);
      if (out.length < DECK_SIZE && ["frost", "aegis", "haste"].includes(id)) out.push(id);
    }
    return out.slice(0, DECK_SIZE);
  }
  function myDeck(c = coll()) {
    const d = (c.deck || []).filter(id => CARD[id] && owns(id, c));
    return d.length === DECK_SIZE ? d : autoDeck(c);
  }
  const usingDeck = () => S.cardsDeck !== false;
  const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const RAR = { common: 55, rare: 35, legendary: 10 };
  const MAX_TEMPO = 6, MAX_HAND = 5, DRAW_EVERY = 3, MAX_MINES = 2;
  const SERVER_CARDS = ["frost", "aegis", "foresight", "spyglass", "hourglass", "swap", "haste", "ceasefire", "blink", "timewarp", "reinforce", "knighting", "sabotage", "phalanx", "blizzard", "rally", "ascend", "banish"];
  const NEW_CARDS = ["counter", "mine", "mirror"];
  const PN = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };
  const other = c => (c === "w" ? "b" : "w");
  const side = c => (c === "w" ? "White" : "Black");
  const uci = m => m.from + m.to + (m.promotion || "");

  // ---------------------------------------------------------------- the state of one card game
  let G = null;           // { token, you, me, foe, rules: [], played: {w, b}, turnNo, haste, plan, log: [], timed, skill, name }
  const KEY = "tabula.cards.v1";
  const persist = () => { try { if (G) localStorage.setItem(KEY, JSON.stringify(G)); } catch (e) { /* storage */ } };
  // a card duel that is resumed after a reload gets its hands, Tempo and rules back (the game itself is kept by the app)
  T.ruleMakers.cards = token => {
    let saved = null; try { saved = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) { saved = null; }
    if (!saved || saved.token !== token) return null;
    G = saved; aim = null; G.dark = G.dark || { w: 0, b: 0 }; G.guess = G.guess || { w: 2, b: 2 };
    setTimeout(() => { mount(); paint(); marks(); }, 0);
    return makeRules();
  };
  // The bot's cards stay face down (Settings, Spell Chess): that one was played is seen, and what it changed on the board, but not which it was,
  // nor how many traps lie or how much Tempo is left. When the game is over everything is turned up. The bot is told no more of yours:
  // `dark` counts the cards of a side that changed nothing on the board (each may be a trap), `guess` is the Tempo one would expect it to have.
  const veiled = c => !!(G && S.cardsHidden !== false && c !== G.you && !T.state().over);
  const tempoOf = c => (S.cardsHidden === false ? (c === G.you ? G.me : G.foe).tempo : Math.round(G.guess[c]));
  const guess = (c, d) => { if (G.guess) G.guess[c] = Math.max(0, Math.min(MAX_TEMPO, G.guess[c] + d)); };
  function deck(timed, legend, forBot) {
    const out = [];
    for (const [id, c] of Object.entries(CARD)) {
      if (id === "hourglass" && !timed) continue;
      if (c.rarity === "legendary" && !legend) continue;
      if (forBot && (id === "foresight" || id === "spyglass" || id === "timewarp" || id === "scry")) continue;
      if (NEW_CARDS.includes(id) && S.cardsNew === false) continue;
      if (EXPANSION.includes(id) && S.cardsExpansion === false) continue;
      if (!forBot && !owns(id)) continue;
      out.push([id, RAR[c.rarity]]);
    }
    return out;
  }
  function draw(pool) {
    const total = pool.reduce((a, x) => a + x[1], 0);
    let r = Math.random() * total;
    for (const [id, w] of pool) { if ((r -= w) <= 0) return id; }
    return pool[0][0];
  }

  // ---------------------------------------------------------------- starting a card game
  // opts: { level, color, tc, clocks, label, hand, tempo, legend, extraCards: [ids], extraTempo, ext (merged into meta.ext) }
  async function start(opts = {}) {
    const again = opts.ext && opts.ext.conquest ? null : { level: opts.level, color: opts.color, tc: opts.tc, clocks: opts.clocks, hand: opts.hand, legend: opts.legend, label: opts.label };
    const color = opts.color === "r" || !opts.color ? (Math.random() < 0.5 ? "w" : "b") : opts.color;
    const timed = !!(opts.clocks || (opts.tc && opts.tc !== "none"));
    const legend = opts.legend ?? S.cardsLegend !== false;
    const hand = Math.max(1, Math.min(MAX_HAND, +(opts.hand ?? S.cardsHand ?? 3)));
    const tempo0 = Math.max(0, Math.min(MAX_TEMPO, +(opts.tempo ?? S.cardsTempo ?? 2)));
    const mine = deck(timed, legend, false), theirs = deck(timed, legend, true);
    const L = T.LEVELS[opts.level ?? S.level] || {};
    G = {
      token: Date.now().toString(36) + Math.random().toString(36).slice(2, 7), you: color, timed, legend,
      pools: { you: mine, foe: theirs },
      me: { hand: [], tempo: Math.min(MAX_TEMPO, tempo0 + (+opts.extraTempo || 0)), turns: 0 },
      foe: { hand: [], tempo: tempo0, turns: 0 },
      rules: [], played: { w: -1, b: -1 }, haste: null, plan: null, log: [], turnNo: { w: 0, b: 0 }, dark: { w: 0, b: 0 }, guess: { w: tempo0, b: tempo0 }, notes: [],
      mines: [], counter: { w: false, b: false }, lastCard: { w: null, b: null },
      again, skill: Math.max(0.35, Math.min(1, ((T.botElo && T.botElo(L.name)) || +L.rating || 1800) / 2600)), name: L.name || "The bot",
      elo: (T.botElo && T.botElo(L.name)) || +L.rating || 1800,
      hero: {}, ult: { w: { charge: 0, used: false }, b: { charge: 0, used: false } }, chain: { w: 0, b: 0 }, pile: null, deck: null,
    };
    // heroes: yours from the Card duel sheet (or Settings), the bot's at random
    if (S.cardsHeroes !== false) {
      const mineH = opts.hero || S.cardsHero;
      G.hero[color] = HEROES[mineH] && ownsHero(mineH) ? mineH : "wintermere";
      const rest = HERO_IDS.filter(h => h !== G.hero[color]);
      G.hero[other(color)] = rest[Math.floor(Math.random() * rest.length)];
      const THEME = { wintermere: ["frost", "blizzard", "aegis"], ironclad: ["haste", "sabotage", "banish", "ceasefire"], sage: ["recall", "channel", "silence", "siphon"],
        magpie: ["counter", "mine", "mirror", "siphon"], mason: ["swap", "blink", "reinforce", "knighting", "rally", "ascend"] }[G.hero[other(color)]] || [];
      G.pools.foe = G.pools.foe.map(([id, w]) => [id, THEME.includes(id) ? w * 2.4 : w]);
    }
    // your deck: you draw from it (shuffled; reshuffled when it runs out) instead of from every card
    if (usingDeck()) {
      const d = myDeck().filter(id => (id !== "hourglass" || timed) && (CARD[id].rarity !== "legendary" || legend));
      if (d.length >= 4) { G.deck = d; G.pile = shuffle(d.slice()); }
    }
    // cards given by Conquest perks take places in the hand: at least one card is still dealt at random
    const extra = (opts.extraCards || []).filter(c => CARD[c] && (c !== "hourglass" || timed)).slice(0, MAX_HAND - 1);
    const deal = Math.max(1, hand - extra.length);
    // the draft: you pick each card from three (a Card duel with Settings, Spell cards, Draft on)
    if (S.cardsDraft !== false && !(opts.ext && opts.ext.conquest)) {
      const picks = await draftCards(deal, mine);
      if (!picks) { G = null; return; }
      G.me.hand.push(...picks);
    } else for (let i = 0; i < deal; i++) G.me.hand.push(drawFor(color));
    for (let i = 0; i < hand; i++) G.foe.hand.push(draw(G.pools.foe));
    G.me.hand.push(...extra);
    if (opts.ultStart && G.hero[color]) G.ult[color].charge = Math.round(ULT_AT * opts.ultStart);
    T.newGame({ color, level: opts.level, tc: opts.tc ?? "none", clocks: opts.clocks, random: false, label: opts.label || `Spell Chess, against ${G.name}`, fen: opts.fen || undefined,
      ext: { ...(opts.ext || {}), cards: G.token }, rules: makeRules() });
    // the side to move at the start begins its first turn now
    beginTurn(T.state().game.turn(), true);
    mount(); paint(); persist();
    T.toast(`Spell Chess: one card a turn, before your move.${S.cardsSurge !== false ? " Captures and checks give you Tempo." : ""}`, 3800);
    setTimeout(() => tip("start", "Tempo (the big number) pays for cards: each card's cost is in its corner. On your turn, click a card first, then make your move. +1 Tempo every turn."), 4200);
  }
  // three rounds (or as many as the hand): three cards face up, you keep one
  function draftCards(n, pool) {
    return new Promise(done => {
      const picks = [];
      const el = document.createElement("div");
      el.className = "carddraft"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "Draft your hand");
      document.body.appendChild(el);
      let three = [];
      const offer = () => {
        three = [];
        if (G && G.pile) {                       // from the top of your deck: the two you pass go to the bottom
          for (let k = 0; k < 12 && three.length < 3; k++) {
            if (!G.pile.length) G.pile = shuffle(G.deck.slice());
            // three different cards while the deck still holds a different one: a choice of two copies is no choice
            let at = G.pile.length - 1; while (at >= 0 && three.includes(G.pile[at])) at--;
            three.push(G.pile.splice(at < 0 ? G.pile.length - 1 : at, 1)[0]);
          }
        } else for (let k = 0; k < 40 && three.length < 3; k++) { const id = draw(pool); if (!three.includes(id)) three.push(id); }
        el.innerHTML = `<div class="cdr-in"><h3>Draft your hand</h3><p>Pick ${picks.length + 1} of ${n}: keep one card of three.</p>` +
          `<div class="cdr-cards">${three.map((id, k) => `<div class="cdr-slot" style="--k:${k}">${cardHTML(id, " big", `data-pick="${id}"`)}</div>`).join("")}</div>` +
          `<div class="cdr-hand">${picks.map(id => cardHTML(id, " mini", 'tabindex="-1"')).join("")}</div>` +
          `<button class="btn" data-cdr="random">Deal the rest at random</button></div>`;
        const first = el.querySelector("[data-pick]"); if (first) first.focus({ preventScroll: true });
      };
      el.addEventListener("click", e => {
        const b = e.target.closest("[data-pick]"), r = e.target.closest("[data-cdr]");
        if (b) {
          picks.push(b.dataset.pick); sfx("flip");
          if (G && G.pile) { const k = three.indexOf(b.dataset.pick); three.splice(k, 1); G.pile.unshift(...three); }
          if (picks.length >= n) { el.remove(); done(picks); } else offer();
        }
        else if (r) { if (G && G.pile) G.pile.unshift(...three); while (picks.length < n) picks.push(G && G.pile ? drawFor(G.you) : draw(pool)); el.remove(); done(picks); }
      });
      el.addEventListener("keydown", e => { if (e.key === "Escape") { el.remove(); done(null); } });
      offer();
    });
  }
  const active = () => {
    const st = T.state();
    return !!(G && st.mode === "play" && st.meta && st.meta.ext && st.meta.ext.cards === G.token);
  };
  const youColor = () => T.state().meta.human;
  const plyNow = () => T.segments().reduce((a, s) => a + s.moves.length, 0) + T.state().hist.length;

  // ---------------------------------------------------------------- turns
  function beginTurn(c, first) {
    if (!G) return;
    const P = c === G.you ? G.me : G.foe;
    G.turnNo[c]++;
    P.turns++;
    if (!first) { P.tempo = Math.min(MAX_TEMPO, P.tempo + 1); guess(c, 1); }
    if (!first && G.ult && heroOf(c)) G.ult[c].charge = Math.min(ULT_AT, G.ult[c].charge + 1);
    const every = heroOf(c) === "sage" ? 2 : DRAW_EVERY;
    if (!first && P.turns % every === 0 && P.hand.length < MAX_HAND) {
      const id = drawFor(c);
      P.hand.push(id);
      if (c === G.you) { fresh = id; setTimeout(() => { fresh = null; paint(); }, 900); setTimeout(() => { const d = $("#cardTray .scard.drawn"); if (d && T.cardfx) T.cardfx.sparkleAt(d, EL[id]); }, 120); }
    }
  }
  let fresh = null;
  const canPlayNow = c => G && G.played[c] !== G.turnNo[c];
  // your next card: from your deck if you play with one, else from every card you own
  function drawFor(c) {
    if (c === G.you && G.pile) { if (!G.pile.length) G.pile = shuffle(G.deck.slice()); return G.pile.pop(); }
    return draw(c === G.you ? G.pools.you : G.pools.foe);
  }
  const heroOf = c => (G && G.hero && HEROES[G.hero[c]] ? G.hero[c] : null);
  const costOf = (id, c) => Math.max(0, CARD[id].cost - ((heroOf(c) && HEROES[heroOf(c)].disc[id]) || 0));
  const silenced = c => !!(G && G.rules.some(r => r.kind === "silence" && r.side === c));
  const scrying = c => !!(G && G.scry && G.scry.by === c && G.scry.turn === G.turnNo[c]);
  const ultReady = c => !!(G && heroOf(c) && G.ult && !G.ult[c].used && G.ult[c].charge >= ULT_AT);

  // ---------------------------------------------------------------- the rules the app asks about
  function makeRules() {
    return {
      noTakeback: "Take-backs are a card in Spell Chess (Time warp)",
      noHint: "Hints are cards in Spell Chess (Foresight and Spyglass)",
      userGuard: (from, to) => (active() ? (casting ? "Wait a moment: your card is landing." : guardFor(youColor(), from, to)) : null),
      botOnly: pos => (active() ? planned(pos, other(youColor())) : null),
      afterMoveFen: mv => (active() ? afterMove(mv) : null),
      beforeBotMove: () => (active() ? botTurn() : null),
    };
  }
  // the rules binding side c right now: frost and aegis and ceasefire played by the other side
  const binding = c => (G ? G.rules.filter(r => r.side === c) : []);
  function forbidden(c, mv) {
    const by = name => (veiled(other(c)) ? "" : ` (${name})`);
    for (const r of binding(c)) {
      if (r.kind === "frost" && mv.from === r.sq) return `The ${PN[mv.piece] || "piece"} on ${r.sq} is frozen this turn${by("Frost lock")}.`;
      if (r.kind === "aegis" && mv.to === r.sq && (mv.flags.includes("c") || mv.flags.includes("e"))) return `The piece on ${r.sq} is shielded this turn${by("Aegis")}.`;
      if (r.kind === "ceasefire" && (mv.flags.includes("c") || mv.flags.includes("e"))) return "Ceasefire: no captures this turn.";
    }
    return null;
  }
  function guardFor(c, from, to) {
    const st = T.state();
    if (!binding(c).length || st.game.turn() !== c) return null;
    const all = st.game.moves({ verbose: true });
    if (!all.some(m => !forbidden(c, m))) return null;            // a rule never leaves a side without a move
    const mv = all.find(m => m.from === from && m.to === to), why = mv ? forbidden(c, mv) : null;
    const met = why && binding(c).find(r => r.kind === "aegis" && r.sq === to && !r.met);                    // (a shield you have run into is seen from now on)
    if (met) { met.met = true; setTimeout(() => { marks(); persist(); }, 0); }
    return why;
  }
  function allowedFor(pos, c) {
    if (!binding(c).length) return null;
    const all = pos.moves({ verbose: true });
    const ok = all.filter(m => !forbidden(c, m));
    if (!ok.length || ok.length === all.length) return null;
    return ok.map(uci);
  }
  // The moves the bot's card was chosen for: its engine has never heard of cards, so after a card it plays these (both of Haste's moves, or the
  // capture that a frozen defender makes possible). When one of them can't be played any more the bot thinks for itself again.
  function planned(pos, c) {
    const ok = allowedFor(pos, c), u = G.plan && G.plan.side === c && G.plan.moves[0];
    return u && pos.moves({ verbose: true }).some(m => uci(m) === u) && (!ok || ok.includes(u)) ? [u] : ok;
  }
  // after a move: rules spent, shields follow their piece, Haste's second move, the next turn's Tempo and cards
  function afterMove(mv) {
    const c = mv.color;
    if (G.plan) G.plan = G.haste === c && G.plan.side === c && G.plan.moves.length > 1 && uci(mv) === G.plan.moves[0] ? { side: c, moves: G.plan.moves.slice(1) } : null;
    G.rules = G.rules.filter(r => r.side !== c);               // what bound this move is spent
    if (G.chain && G.played[c] !== G.turnNo[c] && !G.haste) G.chain[c] = 0;      // a turn without a card breaks the chain
    if (mv.captured && G.ult && heroOf(c)) G.ult[c].charge = Math.min(ULT_AT, G.ult[c].charge + 1);
    if (mv.captured && heroOf(c) === "ironclad") { const P = c === G.you ? G.me : G.foe; P.tempo = Math.min(MAX_TEMPO, P.tempo + 1); }
    // Surge: a capture or a check gives the side that made it a point of Tempo
    if (S.cardsSurge !== false) {
      const P = c === G.you ? G.me : G.foe, gain = (mv.captured ? 1 : 0) + (/[+#]/.test(mv.san) ? 1 : 0);
      guess(c, gain);
      if (gain && P.tempo < MAX_TEMPO) { P.tempo = Math.min(MAX_TEMPO, P.tempo + gain); if (c === G.you) { surgeNote(gain, mv); quest("surge5"); if (T.cardfx) T.cardfx.tempo("you"); setTimeout(() => tip("surge", "Surge: your capture or check just paid you a point of Tempo."), 300); } }
    }
    // a shield goes where its piece goes (the rook's too, in castling)
    const home = mv.flags.includes("k") ? ["h", "f"] : mv.flags.includes("q") ? ["a", "d"] : null;
    for (const r of G.rules) if (r.kind === "aegis" && r.owner === c) { if (r.sq === mv.from) r.sq = mv.to; else if (home && r.sq === home[0] + mv.to[1]) r.sq = home[1] + mv.to[1]; }
    clearPeek();
    // a mine of the other side's under it: a piece that is destroyed ends the turn, Haste or not
    const boom = tread(c);
    if (boom) {
      if (G.haste === c) G.haste = null;
      G.plan = null;
      beginTurn(other(c));
      setTimeout(() => { paint(); marks(); persist(); }, 0);
      return boom;
    }
    let next = null;
    if (G.haste === c) {
      G.haste = null;
      const g = T.state().game;
      if (!g.in_check() && !g.game_over()) {
        const f = g.fen().split(" "); f[1] = c; f[3] = "-";
        const fen = f.join(" ");
        next = { fen, note: veiled(c) ? `${G.name} moves again` : `Haste: ${c === G.you ? "you move" : G.name + " moves"} again` };
        if (veiled(c)) { later(`Haste: ${G.name} moves again`); T.toast(`${G.name} moves a second time.`, 1600); }
        fx("haste2", null, c);
        logIt(c, "haste", "moves again", "moves a second time");
      } else { T.toast("Haste fizzles: the first move gave check", 2000); }
    }
    if (!next) { G.plan = null; beginTurn(other(c)); }
    setTimeout(() => { paint(); marks(); persist(); }, 0);
    return next;
  }

  function surgeNote(gain, mv) {
    const why = mv.captured && /[+#]/.test(mv.san) ? "capture and check" : mv.captured ? "capture" : "check";
    const t = $("#cardTray .ct-tempo"); if (t) { t.classList.remove("surge"); void t.offsetWidth; t.classList.add("surge"); }
    const n = $("#cardTray .ct-note"); if (n) { n.textContent = `+${gain} Tempo (${why})`; clearTimeout(surgeNote.t); surgeNote.t = setTimeout(() => paint(), 1800); }
  }
  // Side c's pieces have just moved, by a move or by a card: the other side's mines under them go off. (A mine is set on an empty
  // square and the first enemy piece uses it up, so one that lies under a piece now has just been stepped on.) A king kicks it away, a
  // shield withstands it, and it doesn't go off under a piece that covers a king: that position could not stand. The same rules as
  // engine/spells.py. Returns the board without the pieces that are gone, { fen, note }, or null.
  function tread(c, byCard) {
    const g = new Chess(T.state().game.fen()), on = m => { const p = g.get(m.sq); return p && p.color === c ? p : null; };
    const inCheck = k => { const f = g.fen().split(" "), t = new Chess(); f[1] = k; f[3] = "-"; return !t.load(f.join(" ")) || t.in_check(); };
    const whose = c === G.you ? "your" : `${G.name}'s`, gone = [];
    for (const m of G.mines.filter(m => m.owner !== c && on(m)).sort((a, b) => (on(b).type === "k") - (on(a).type === "k"))) {
      const p = on(m), n = PN[p.type] || "piece";
      G.mines.splice(G.mines.indexOf(m), 1); G.dark[m.owner] = Math.max(0, G.dark[m.owner] - 1);
      if (p.type === "k") { logIt(m.owner, "mine", `the king stepped on the mine on ${m.sq} and kicked it away`, true); continue; }
      if (G.rules.some(r => r.kind === "aegis" && r.owner === c && r.sq === m.sq)) {
        fx("mine", m.sq, m.owner); sfx("sabotage"); setTimeout(() => fx("aegis", m.sq, c), 160);
        logIt(m.owner, "mine", `goes off under the ${n} on ${m.sq}, but the shield holds`, true);
        T.toast(`Mine on ${m.sq}: the shield saves ${whose} ${n}`, 2400);
        continue;
      }
      g.remove(m.sq);
      if (inCheck(c) || (byCard && inCheck(other(c)))) { g.put(p, m.sq); logIt(m.owner, "mine", `the mine on ${m.sq} doesn't go off: the ${n} covers a king`, true); continue; }
      G.rules = G.rules.filter(r => r.sq !== m.sq);
      fx("mine", m.sq, m.owner); sfx("sabotage");
      if (m.owner !== G.you && !gone.length) setTimeout(() => taunt("mine", m.owner), 400);
      logIt(m.owner, "mine", `destroys the ${n} that landed on ${m.sq}`, true);
      gone.push(`Mine on ${m.sq}: ${whose} ${n} is destroyed`);
    }
    if (!gone.length) return null;
    const out = g.fen().split(" "); out[3] = "-";
    return { fen: out.join(" "), note: gone.join(". ") };
  }
  // the same after a card has put pieces somewhere: they land, and then the mine goes off
  async function landed(c) {
    const st = T.state(), fen = st.game.fen();
    if (!active() || !G.mines.some(m => m.owner !== c && (st.game.get(m.sq) || {}).color === c)) return;
    await wait(S.cardsAnim === false ? 0 : 320);
    if (!active() || T.state().game.fen() !== fen) return;
    const boom = tread(c, true);
    marks();
    if (boom) T.rebase(boom.fen, boom.note);
  }

  // ---------------------------------------------------------------- talking to the rules engine
  // (an answer that does not come within 12 seconds counts as none: the game goes on without the card)
  const api = (path, body) => fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout ? AbortSignal.timeout(12000) : undefined })
    .then(r => r.json()).catch(() => ({ error: "Tabula's server did not answer (restart serve.bat after an update)" }));

  // ---------------------------------------------------------------- playing a card (you)
  let aim = null;          // { id, i, step, first, squares }
  let casting = false;     // your card is in the air
  function playable(id) {
    const st = T.state(), c = youColor();
    if (!active() || st.over || st.game.turn() !== c || st.viewPly !== null) return "Cards are played on your turn, before your move.";
    if (!canPlayNow(c)) return "One card a turn.";
    if (G.me.tempo < costOf(id, c)) return `Not enough Tempo (${costOf(id, c)} needed).`;
    if (id === "recall" && G.me.hand.length >= MAX_HAND) return "Your hand is full.";
    if (silenced(c)) return "Silenced: no card this turn.";
    if (id === "siphon" && G.foe.tempo <= 0) return "They have no Tempo to take.";
    if (id === "timewarp" && st.hist.length < 2) return T.segments().length ? "Time warp can't reach back past a card that changed the board." : "Nothing to take back yet.";
    if (id === "hourglass" && !T.clocks().on) return "No clock in this game.";
    if (id === "haste" && G.haste) return "Haste is already on.";
    if (id === "counter" && G.counter[c]) return "A Counterspell is already set.";
    if (id === "mine" && G.mines.filter(m => m.owner === c).length >= MAX_MINES) return `At most ${MAX_MINES} mines at a time.`;
    if (id === "mirror") {
      const last = G.lastCard[other(c)];
      if (!last) return "They haven't played a card to copy yet.";
      if (last === "mirror" || !CARD[last]) return "Nothing to copy.";
      if (last === "timewarp" && st.hist.length < 2) return "Their Time warp can't be copied now.";
      if (last === "hourglass" && !T.clocks().on) return "No clock in this game.";
    }
    return null;
  }
  async function choose(i) {
    const id = G.me.hand[i]; if (!id) return;
    if (aim && aim.i === i) { cancelAim(); return; }
    const why = playable(id); if (why) { T.toast(why, 1800); T.sound("illegal"); return; }
    cancelAim();
    const as = id === "mirror" ? G.lastCard[other(youColor())] : id;      // Mirror casts their last card
    const need = CARD[as].need;
    if (!need) { await resolve(i, id, {}, as); return; }
    const btn = document.querySelector(`#cardTray .scard[data-i="${i}"]`); if (btn) btn.classList.add("pending");
    if (need === "area") {
      const sqs = areaSquares(T.state().game, other(youColor()));
      if (!sqs.length) { if (btn) btn.classList.remove("pending"); T.toast(`${CARD[as].name}: no enemy piece it could freeze.`, 2000); return; }
      aim = { id, as, i, step: 1, first: null, squares: sqs, area: true }; paint(); showTargets(); return;
    }
    if (need === "empty") {
      const g = T.state().game, sqs = [];
      for (const f of "abcdefgh") for (let r = 1; r <= 8; r++) { const sq = f + r; if (!g.get(sq) && !G.mines.some(m => m.sq === sq)) sqs.push(sq); }
      aim = { id, as, i, step: 1, first: null, squares: sqs }; paint(); showTargets(); return;
    }
    const fen = T.state().game.fen();
    const t = await api("/api/cards/targets", { fen, card: as, color: youColor() });
    if (t.error) { if (btn) btn.classList.remove("pending"); T.toast(t.error, 2400); return; }
    if (!t.squares || !t.squares.length) { if (btn) btn.classList.remove("pending"); T.toast(`${CARD[id].name}: no piece or square it can be played on now.`, 2200); return; }
    aim = { id, as, i, step: 1, first: null, squares: t.squares };
    paint(); showTargets();
  }
  function cancelAim() { if (!aim) return; aim = null; hideTargets(); paint(); }
  async function pickSquare(sq) {
    if (!aim) return;
    if (aim.ult) return pickUltSquare(sq);
    const { id, i } = aim, as = aim.as || id;
    if (CARD[as].need === "two" && aim.step === 1) {
      const fen = T.state().game.fen();
      const t = await api("/api/cards/targets", { fen, card: as, color: youColor(), first: sq });
      if (!t.squares || !t.squares.length) { T.toast("Nothing it can pair with from there", 1800); return; }
      aim = { ...aim, step: 2, first: sq, squares: t.squares };
      showTargets(); return;
    }
    const sel = as === "swap" ? { a: aim.first, b: sq } : as === "blink" ? { from: aim.first, to: sq } : { sq };
    hideTargets(); aim = null; paint();
    await resolve(i, id, sel, as);
  }
  const BOARD_CARDS = ["swap", "blink", "reinforce", "knighting", "sabotage", "rally", "ascend", "banish"];
  async function resolve(i, id, sel, as = id) {
    const c = youColor(), st = T.state();
    const fen = st.game.fen();
    let rebaseTo = null, note = "";
    const countered = G.counter[other(c)];
    if (BOARD_CARDS.includes(as) && !countered) {
      const r = await api("/api/cards/apply", { fen, card: as, color: c, sel });
      if (r.error) { T.toast(`${CARD[as].name}: ${r.error}`, 2600); T.sound("illegal"); paint(); return; }
      rebaseTo = r.fen; note = r.note;
      if (r.squares) sel = { ...sel, squares: r.squares };
    }
    if (!active() || T.state().game.fen() !== fen) return;          // the game moved on meanwhile
    // Foresight and Spyglass ask the engine while the card is in the air, so the arrow lands with it
    const look = !countered && (as === "foresight" || as === "spyglass") ? api("/api/cards/peek", glance(fen, as === "spyglass", c)) : null;
    // the card leaves your hand at once and flies from where it was
    const fromEl = document.querySelector(`.scard[data-i="${i}"]`), fr = fromEl && fromEl.getBoundingClientRect();
    const from = fr ? { getBoundingClientRect: () => fr } : null;
    spend(G.me, i, id, c);
    casting = true;
    paint();
    try {
      await reveal(id, from, true, { targets: id === "mirror" ? null : targetsOf(as, sel, c), countered });
      if (!active() || T.state().game.fen() !== fen) { paint(); return; }           // the game was left meanwhile
    if (countered) { fizzle(id, c); paint(); marks(); persist(); return; }
    if (id === "mirror") { logIt(c, "mirror", `copies ${CARD[as].name}`); await reveal(as, null, true, { targets: targetsOf(as, sel, c) }); }
    if (["sabotage", "banish", "knighting", "ascend"].includes(as) && Math.random() < 0.6) taunt("hurt", other(c));
    await effect(as, sel, c, rebaseTo, note, look);
    } finally { casting = false; }
    paint(); marks(); persist();
  }
  // the other side's Counterspell goes off: the card does nothing
  function fizzle(id, c) {
    G.counter[other(c)] = false; G.dark[other(c)] = Math.max(0, G.dark[other(c)] - 1);
    G.lastCard[c] = id;
    sfx("counter");
    const what = veiled(c) ? "card" : CARD[id].name;
    logIt(other(c), "counter", `cancels ${c === G.you ? "your" : G.name + "'s"} ${what}`, true);
    T.toast(`Counterspell! ${c === G.you ? "Your" : G.name + "'s"} ${what} fizzles.`, 2600);
    if (c === G.you) taunt("countered", other(c));
  }
  // the squares a card lands on (where its light flies)
  function targetsOf(id, sel, c) {
    if (!sel) return null;
    if (id === "phalanx") return guardsOf(T.state().game, c);
    const out = sel.squares && !sel.sq ? sel.squares : [sel.sq, sel.a, sel.b, sel.from, sel.to].filter(Boolean);
    return out.length ? out : null;
  }
  function spend(P, i, id, c) {
    P.tempo -= costOf(id, c); guess(c, -2.5);                       // (a card costs about that much)
    P.hand.splice(i, 1);
    G.played[c] = G.turnNo[c];
    if (c === G.you) { quest("cards6"); if (CARD[id].rarity === "legendary") quest("legend"); if (CARD[id].trap) quest("traps2"); }
    // Chain: a card on three turns in a row gives a point of Tempo
    if (G.chain && S.cardsChain !== false) {
      G.chain[c] = (G.chain[c] || 0) + 1;
      if (G.chain[c] >= 3) {
        G.chain[c] = 0; P.tempo = Math.min(MAX_TEMPO, P.tempo + 1);
        if (c === G.you) { chainFlash(); logIt(c, id, "Chain of three: +1 Tempo"); quest("chain"); }
      }
    }
  }

  // ---------------------------------------------------------------- what each card does
  const QUIET = ["counter", "mine", "channel", "recall", "scry", "foresight", "spyglass", "aegis", "phalanx"];       // nothing on the board changes
  const OPEN = ["frost", "blizzard", "ceasefire", "silence"];                                                       // they bind the other side, which has to know
  // What you can see of the bot's card, in words. (Its name comes when the game is over.)
  function seenOf(id, sel, c) {
    const g = T.state().game, one = sq => `${pieceAt(sq).replace(/^the /, "Your ")} ${sq} can't move this turn.`;
    if (id === "frost") return one(sel.sq);
    if (id === "blizzard") { const n = areaOf(g, sel.sq, other(c)).length; return n === 1 ? one(areaOf(g, sel.sq, other(c))[0]) : `${n} of your pieces can't move this turn.`; }
    if (id === "ceasefire") return "You can't capture this turn.";
    if (id === "silence") return "You can't play a card next turn.";
    if (id === "siphon") return "Some of your Tempo is gone.";
    if (id === "hourglass") return "More time on its clock.";
    const sqs = BOARD_CARDS.includes(id) && targetsOf(id, sel, c);
    return sqs && sqs.length ? `Look at ${sqs.slice(0, 4).join(", ")}${sqs.length > 4 ? " and more" : ""}.` : "Nothing on the board has changed.";
  }
  async function effect(id, sel, c, fen, note, look) {
    const who = c === G.you ? "You" : G.name, dim = veiled(c);
    if (id !== "counter" && id !== "mine") G.lastCard[c] = id;
    if (QUIET.includes(id)) G.dark[c]++;
    switch (id) {
      case "counter": G.counter[c] = true; if (!dim) fx("counter", null, c); logIt(c, id, c === G.you ? "is set, face down" : "sets a card face down"); break;
      case "mine": G.mines.push({ sq: sel.sq, owner: c }); if (c === G.you) fx("mine", sel.sq, c); logIt(c, id, c === G.you ? `is hidden on ${sel.sq}` : "is hidden somewhere on the board"); break;
      case "frost": G.rules.push({ kind: "frost", sq: sel.sq, side: other(c), owner: c }); fx("frost", sel.sq, c); if (c === G.you) quest("freeze4"); logIt(c, id, `freezes ${pieceAt(sel.sq)} ${sel.sq}`); break;
      case "aegis": G.rules.push({ kind: "aegis", sq: sel.sq, side: other(c), owner: c }); if (!dim) fx("aegis", sel.sq, c); logIt(c, id, `shields ${pieceAt(sel.sq)} ${sel.sq}`); break;
      case "ceasefire": G.rules.push({ kind: "ceasefire", side: other(c), owner: c }); fx("ceasefire", null, c); logIt(c, id, `${side(other(c))} can't capture next turn`); break;
      case "haste": G.haste = c; if (!dim) fx("haste", null, c); logIt(c, id, "will move twice"); break;
      case "hourglass": T.addClock(c, 30000); fx("hourglass", null, c); logIt(c, id, "+30 seconds"); break;
      case "timewarp": G.rules = []; G.haste = null; fx("timewarp", null, c); logIt(c, id, "takes back a move pair"); T.forceTakeback(); break;
      case "foresight": case "spyglass": await foresee(id === "spyglass", look); logIt(c, id, id === "spyglass" ? "looks at the threat" : "looks at the best move"); break;
      case "siphon": {
        const P = c === G.you ? G.me : G.foe, Q = c === G.you ? G.foe : G.me, n = Math.min(2, Q.tempo);
        Q.tempo -= n; P.tempo = Math.min(MAX_TEMPO, P.tempo + n); fx("siphon", null, c); logIt(c, id, `takes ${n} Tempo`); break;
      }
      case "scry": G.scry = { by: c, turn: G.turnNo[c] }; if (!dim) fx("scry", null, c); logIt(c, id, c === G.you ? "sees their hand and traps" : "sees your hand"); break;
      case "silence": G.rules.push({ kind: "silence", side: other(c), owner: c }); fx("silence", null, c); logIt(c, id, `${c === G.you ? G.name : "you"} can't play a card next turn`); break;
      case "channel": { const P = c === G.you ? G.me : G.foe; P.tempo = Math.min(MAX_TEMPO, P.tempo + 2); if (!dim) fx("channel", null, c); logIt(c, id, "+2 Tempo"); break; }
      case "recall": {
        const P = c === G.you ? G.me : G.foe; let n = 0;
        while (n < 2 && P.hand.length < MAX_HAND) { P.hand.push(drawFor(c)); n++; }
        if (c === G.you) { fresh = P.hand[P.hand.length - 1]; setTimeout(() => { fresh = null; paint(); }, 900); }
        if (!dim) fx("recall", null, c);
        logIt(c, id, `draws ${n} card${n === 1 ? "" : "s"}`); break;
      }
      case "phalanx": {
        const sqs = guardsOf(T.state().game, c);
        sqs.forEach(sq => G.rules.push({ kind: "aegis", sq, side: other(c), owner: c }));
        if (!dim) fx("phalanx", { squares: sqs }, c);
        logIt(c, id, sqs.length ? `shields ${sqs.length} piece${sqs.length > 1 ? "s" : ""} around the king` : "finds no piece next to the king"); break;
      }
      case "blizzard": {
        const sqs = areaOf(T.state().game, sel.sq, other(c));
        sqs.forEach(sq => G.rules.push({ kind: "frost", sq, side: other(c), owner: c }));
        fx("blizzard", { sq: sel.sq, squares: sqs }, c);
        if (c === G.you) quest("freeze4", sqs.length);
        logIt(c, id, `freezes ${sqs.length} piece${sqs.length === 1 ? "" : "s"} around ${sel.sq}`); break;
      }
      default:
        if (fen) {
          const full = `${who === "You" ? "Your" : G.name + "'s"} ${CARD[id].name}: ${note.replace(/^[^:]+:\s*/, "")}`;
          fx(id, sel, c);
          logIt(c, id, note.replace(/^[^:]+:\s*/, ""));
          await wait(S.cardsAnim === false ? 0 : 160);
          if (dim) later(full);
          T.rebase(fen, dim ? `${G.name} played a card. ${seenOf(id, sel, c)}` : full);
          G.rules = G.rules.filter(r => !r.sq || T.state().game.get(r.sq));          // (nothing is frozen or shielded where nothing stands)
          await landed(c);
        }
    }
    T.sound(id === "sabotage" ? "capture" : "notify");
  }
  // what the stretch of the game that ends now is to say when the cards are turned up
  function later(note) { (G.notes = G.notes || []).push({ k: T.segments().length, note }); }
  // the squares around a king, and a 3x3 area
  const around = sq => { const f = sq.charCodeAt(0) - 97, r = +sq[1], out = [];
    for (let df = -1; df <= 1; df++) for (let dr = -1; dr <= 1; dr++) { const ff = f + df, rr = r + dr; if (ff >= 0 && ff < 8 && rr >= 1 && rr <= 8) out.push(String.fromCharCode(97 + ff) + rr); }
    return out; };
  function guardsOf(g, c) {
    let ksq = null; for (const f of "abcdefgh") for (let r = 1; r <= 8; r++) { const p = g.get(f + r); if (p && p.type === "k" && p.color === c) ksq = f + r; }
    if (!ksq) return [];
    return around(ksq).filter(sq => { const p = g.get(sq); return p && p.color === c && p.type !== "k"; });
  }
  const areaOf = (g, sq, enemy) => around(sq).filter(x => { const p = g.get(x); return p && p.color === enemy && p.type !== "k"; });
  function areaSquares(g, enemy) {
    const out = [];
    for (const f of "abcdefgh") for (let r = 1; r <= 8; r++) if (areaOf(g, f + r, enemy).length) out.push(f + r);
    return out;
  }
  const pieceAt = sq => { const p = T.state().game.get(sq); return p ? `the ${PN[p.type]} on` : "the piece on"; };
  // `open`: true when both sides have seen it, or what can be said of it while the card is face down
  function logIt(c, id, what, open) {
    if (!G) return;
    G.log.push({ c, id, what, open, ply: plyNow() });
    G.log = G.log.slice(-40);
  }

  // What the engine has to know: the mines this side knows of (its own, and theirs while Scry shows them), and the moves a card has left it
  function glance(fen, threat, c) {
    const of = k => G.mines.filter(m => m.owner === k).map(m => m.sq);
    return { fen, threat, mines: { [c]: of(c), [other(c)]: scrying(c) ? of(other(c)) : [] }, only: threat ? null : allowedFor(T.state().game, c) };
  }
  // Foresight and Spyglass: the engine's line as arrows, gold for yours, red for the threat
  async function foresee(threat, look) {
    const fen = T.state().game.fen();
    const r = await (look || api("/api/cards/peek", glance(fen, threat, youColor())));
    if (r.error) { T.toast(r.error, 2400); return; }
    if (r.note) { T.toast(r.note, 2400); return; }
    const mv = (r.moves || [])[0];
    if (!mv) { T.toast(threat ? "They have nothing dangerous." : "No move found.", 1800); return; }
    const col = threat ? "rgba(232,72,72,0.92)" : "rgba(246,196,84,0.95)";
    T.setArrows("cards", [{ uci: mv.uci, color: col, w: 18 }]);
    // the line in moves: "d4, then Nf6 Nc3"
    let line = "";
    try {
      const g = new Chess(fen); if (threat) { const f = fen.split(" "); f[1] = f[1] === "w" ? "b" : "w"; f[3] = "-"; g.load(f.join(" ")); }
      const sans = [];
      for (const u of (mv.line || []).slice(0, 4)) { const m = g.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); if (!m) break; sans.push(m.san); }
      if (sans.length > 1) line = `, then ${sans.slice(1).join(" ")}`;
    } catch (e) { line = ""; }
    const danger = threat && r.base != null ? r.base - mv.cp : null;
    T.toast(threat ? (danger != null && danger < 60 ? `Their best idea would be ${mv.san}, and it isn't a real threat.` : `The threat: ${mv.san}${line}${danger != null ? `. It would cost you about ${(danger / 100).toFixed(1)}.` : ""}`)
      : `Foresight: ${mv.san} is your best move${line}.`, 4200);
  }
  function clearPeek() { T.setArrows("cards", null); }


  // ---------------------------------------------------------------- heroes' ultimates (not a card: no Tempo, not the turn's card, can't be countered)
  async function useUlt() {
    if (!G) return;
    const c = youColor(), h = heroOf(c), st = T.state();
    if (!h) return;
    const H = HEROES[h];
    if (!active() || st.over || st.game.turn() !== c || st.viewPly !== null) { T.toast(`${H.ult} is used on your turn, before your move.`, 2000); return; }
    if (G.ult[c].used) { T.toast(`${H.ult} is spent for this game.`, 1800); return; }
    if (silenced(c)) { T.toast("Silenced: no ultimate this turn.", 1800); return; }
    if (G.ult[c].charge < ULT_AT) { T.toast(`${H.ult} is charging: ${G.ult[c].charge} of ${ULT_AT}. +1 each of your turns, +1 each capture.`, 2600); return; }
    cancelAim();
    const fen = st.game.fen();
    if (h === "wintermere" || h === "mason") {
      const t = await api("/api/cards/targets", { fen, card: h === "mason" ? "reinforce" : "frost", color: c });
      if (t.error) { T.toast(t.error, 2200); return; }
      if (!t.squares || !t.squares.length) { T.toast(h === "mason" ? "Rebuild needs a pawn you have lost, and a free square on your second rank." : "No enemy piece to freeze.", 2400); return; }
      aim = { ult: true, kind: h, id: h === "mason" ? "reinforce" : "frost", i: -1, step: 1, first: null, picked: [], squares: t.squares };
      paint(); showTargets(); return;
    }
    if (h === "ironclad" && G.haste) { T.toast("Haste is already on.", 1600); return; }
    if (h === "magpie" && !G.foe.hand.length) { T.toast("Their hand is empty: nothing to steal.", 1800); return; }
    await castUlt(c, {});
  }
  async function pickUltSquare(sq) {
    const c = youColor();
    if (aim.kind === "wintermere") {
      aim.picked.push(sq);
      const rest = aim.squares.filter(x => !aim.picked.includes(x));
      if (aim.picked.length < 2 && rest.length) { aim = { ...aim, step: 2, first: sq, squares: rest }; paint(); showTargets(); return; }
      const sqs = aim.picked.slice(); hideTargets(); aim = null;
      await castUlt(c, { sqs }); return;
    }
    hideTargets(); aim = null;
    const r = await api("/api/cards/apply", { fen: T.state().game.fen(), card: "reinforce", color: c, sel: { sq } });
    if (r.error) { T.toast(`Rebuild: ${r.error}`, 2400); paint(); return; }
    await castUlt(c, { fen: r.fen, note: r.note });
  }
  async function castUlt(c, sel) {
    const h = heroOf(c), H = HEROES[h], P = c === G.you ? G.me : G.foe, Q = c === G.you ? G.foe : G.me;
    G.ult[c].used = true;
    const who = c === G.you ? "You" : G.name;
    if (c === G.you) quest("ult2"); else taunt("ult", c);
    casting = c === G.you;                                       // (no move of yours while it lands)
    try {
    await ultBanner(h, c === G.you);
    if (!active()) return;
    switch (h) {
      case "wintermere":
        (sel.sqs || []).forEach(sq => { G.rules.push({ kind: "frost", sq, side: other(c), owner: c }); fx("frost", sq, c); });
        if (c === G.you) quest("freeze4", (sel.sqs || []).length);
        logIt(c, "ult:" + h, `freezes ${(sel.sqs || []).join(" and ")}`); break;
      case "ironclad": G.haste = c; fx("haste", null, c); logIt(c, "ult:" + h, "will move twice"); break;
      case "sage": {
        P.tempo = Math.min(MAX_TEMPO, P.tempo + 3);
        if (P.hand.length < MAX_HAND) P.hand.push(drawFor(c));
        logIt(c, "ult:" + h, "+3 Tempo and a card"); break;
      }
      case "magpie": {
        if (!Q.hand.length) break;
        const k = Math.floor(Math.random() * Q.hand.length), got = Q.hand.splice(k, 1)[0];
        if (P.hand.length < MAX_HAND) P.hand.push(got);
        if (c === G.you) { fresh = got; setTimeout(() => { fresh = null; paint(); }, 900); }
        logIt(c, "ult:" + h, `steals ${c === G.you ? CARD[got].name : "your " + CARD[got].name}`);
        if (c !== G.you) T.toast(`${G.name}'s Pickpocket steals your ${CARD[got].name}.`, 2600);
        break;
      }
      case "mason":
        P.tempo = Math.min(MAX_TEMPO, P.tempo + 2);
        logIt(c, "ult:" + h, (sel.note || "a pawn returns").replace(/^[^:]+:\s*/, "") + ", +2 Tempo");
        if (sel.fen) { fx("reinforce", null, c); T.rebase(sel.fen, `${who === "You" ? "Your" : G.name + "'s"} Rebuild: ${(sel.note || "").replace(/^[^:]+:\s*/, "")}`); await landed(c); }
        break;
    }
    } finally { casting = false; }
    T.sound("notify");
    paint(); marks(); persist();
  }
  // the bot's hero: each ultimate when it helps (the engine judges the ones that move pieces)
  async function botUlt(c, fen) {
    const h = heroOf(c);
    if (h === "ironclad") {
      if (G.haste) return false;
      const r = await api("/api/cards/bot", { fen, hand: ["haste"], energy: 9, skill: 1, costs: { haste: 0 }, thr: 120 });
      if (!r || r.card !== "haste" || !active() || T.state().game.fen() !== fen) return false;
      await castUlt(c, {}); plan(c, r); return true;
    }
    if (h === "wintermere") {
      const r = await api("/api/cards/bot", { fen, hand: ["frost"], energy: 9, skill: 1, costs: { frost: 0 }, thr: 35 });
      if (!r || r.card !== "frost" || !r.sel) return false;
      const t = await api("/api/cards/targets", { fen, card: "frost", color: c }), g = T.state().game, val = { q: 9, r: 5, b: 3, n: 3, p: 1 };
      const second = ((t && t.squares) || []).filter(x => x !== r.sel.sq).sort((a, b) => (val[(g.get(b) || {}).type] || 0) - (val[(g.get(a) || {}).type] || 0))[0];
      await castUlt(c, { sqs: [r.sel.sq, second].filter(Boolean) }); return true;
    }
    if (h === "sage") { if (G.foe.tempo <= 3 || G.foe.hand.length <= 1) { await castUlt(c, {}); return true; } return false; }
    if (h === "magpie") { if (G.me.hand.length >= 2) { await castUlt(c, {}); return true; } return false; }
    if (h === "mason") {
      const t = await api("/api/cards/targets", { fen, card: "reinforce", color: c });
      const sqs = ((t && t.squares) || []).sort((a, b) => Math.abs(a.charCodeAt(0) - 100.5) - Math.abs(b.charCodeAt(0) - 100.5));
      if (!sqs.length) return false;
      const a = await api("/api/cards/apply", { fen, card: "reinforce", color: c, sel: { sq: sqs[0] } });
      if (!a || a.error || !a.fen) return false;
      if (!active() || T.state().game.fen() !== fen) return false;
      await castUlt(c, { fen: a.fen, note: a.note }); return true;
    }
    return false;
  }
  // the moment: a hero's banner sweeps across the board
  async function ultBanner(h, yours) {
    const H = HEROES[h];
    sfx("ultimate");
    if (S.cardsAnim === false || matchMedia("(prefers-reduced-motion: reduce)").matches) { T.toast(`${yours ? "Your" : G.name + "'s"} ${H.name}: ${H.ult}!`, 2200); return; }
    const b = T.boardEl().getBoundingClientRect();
    const el = document.createElement("div");
    el.className = "ultbanner " + (yours ? "yours" : "foe");
    el.style.setProperty("--hc", H.color);
    el.innerHTML = `<i class="ub-art"><svg viewBox="0 0 24 24">${H.art}</svg></i><div><small>${yours ? "Your hero" : esc(G.name) + "'s hero"} · ${esc(H.name)}</small><b>${esc(H.ult)}</b><span>${esc(H.ultText)}</span></div>`;
    Object.assign(el.style, { left: b.left + "px", top: b.top + b.height / 2 - 60 + "px", width: b.width + "px" });
    const veil = document.createElement("div"); veil.className = "ultveil"; veil.style.setProperty("--hc", H.color);
    document.body.appendChild(veil);
    veil.animate([{ opacity: 0 }, { opacity: 1, offset: 0.2 }, { opacity: 1, offset: 0.75 }, { opacity: 0 }], { duration: yours ? 1100 : 1500, easing: "ease-in-out" }).finished.then(() => veil.remove(), () => veil.remove());
    document.body.appendChild(el);
    if (T.cardfx) setTimeout(() => T.cardfx.ult(H.color), 120);
    const a = el.animate([{ transform: "translateX(-18%) skewX(-8deg)", opacity: 0 }, { transform: "translateX(0) skewX(0)", opacity: 1, offset: 0.22 },
      { transform: "translateX(0) skewX(0)", opacity: 1, offset: 0.8 }, { transform: "translateX(14%) skewX(6deg)", opacity: 0 }], { duration: yours ? 1100 : 1500, easing: "cubic-bezier(.2,.8,.2,1)" });
    await a.finished.catch(() => {});
    el.remove();
  }
  function chainFlash() {
    const t = $("#cardTray .ct-tempo"); if (t) { t.classList.remove("chain"); void t.offsetWidth; t.classList.add("chain"); }
    const n = $("#cardTray .ct-note"); if (n) { n.textContent = "Chain of three: +1 Tempo"; clearTimeout(surgeNote.t); surgeNote.t = setTimeout(() => paint(), 1800); }
    sfx("chain");
  }


  // ---------------------------------------------------------------- daily quests: three a day, shards when done
  const QUESTS = {
    win: { text: "Win a game of Spell Chess", n: 1, reward: 40 },
    cards6: { text: "Play 6 cards", n: 6, reward: 25 },
    ult2: { text: "Use your hero's ultimate twice", n: 2, reward: 25 },
    legend: { text: "Play a legendary card", n: 1, reward: 30 },
    surge5: { text: "Make 5 captures or checks in Spell Chess", n: 5, reward: 25 },
    freeze4: { text: "Freeze 4 enemy pieces", n: 4, reward: 25 },
    traps2: { text: "Set 2 traps", n: 2, reward: 20 },
    chain: { text: "Complete a Chain of three", n: 1, reward: 25 },
    strong: { text: "Beat a bot rated 2000 or more in Spell Chess", n: 1, reward: 60 },
  };
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
  function questsOf(cl) {
    const day = today();
    if (!cl.quests || cl.quests.day !== day) {
      let h = 0; for (const ch of day) h = (h * 31 + ch.charCodeAt(0)) >>> 0;        // the same three all day
      const ids = Object.keys(QUESTS), pick = [];
      while (pick.length < 3) { h = (h * 1103515245 + 12345) >>> 0; const id = ids[h % ids.length]; if (!pick.includes(id)) pick.push(id); }
      cl.quests = { day, list: pick.map(id => ({ id, p: 0, done: false })) };
    }
    return cl.quests;
  }
  function quest(id, k = 1) {
    if (S.cardsQuests === false || !collecting() || !k) return;
    const cl = coll(), q = questsOf(cl).list.find(x => x.id === id && !x.done);
    if (!q) { saveColl(cl); return; }
    q.p = Math.min(QUESTS[id].n, q.p + k);
    if (q.p >= QUESTS[id].n) {
      q.done = true; cl.shards += QUESTS[id].reward;
      setTimeout(() => { T.toast(`Quest complete: ${QUESTS[id].text}. +${QUESTS[id].reward} shards`, 3200); sfx("knighting"); }, 500);
    }
    saveColl(cl);
  }
  function questsHTML(cl) {
    if (S.cardsQuests === false || !collecting()) return "";
    const qs = questsOf(cl); saveColl(cl);
    return `<h4 class="cd-h">Daily quests <small>new ones tomorrow</small></h4><div class="cd-quests">${qs.list.map(q => { const Q = QUESTS[q.id];
      return `<div class="cd-q${q.done ? " done" : ""}"><span>${esc(Q.text)}</span><i style="--q:${(q.p / Q.n).toFixed(3)}"></i><b>${q.done ? "Done" : `${q.p}/${Q.n}`}</b><em>+${Q.reward}</em></div>`; }).join("")}</div>`;
  }

  // ---------------------------------------------------------------- the bot talks back: each hero has its own voice
  const TAUNTS = {
    wintermere: { cast: ["Hold still.", "Cold, isn't it?", "Everything slows down eventually."], ult: ["Whiteout. Nothing moves now.", "Feel that? That's winter."],
      countered: ["Not so fast.", "Frozen before it began."], hurt: ["A chill. Nothing more.", "You'll pay for that in ice."], mine: ["Mind the thin ice."] },
    ironclad: { cast: ["Brace yourself.", "Steel answers steel.", "Forward!"], ult: ["Blitz! Two strikes, no mercy.", "Charge!"],
      countered: ["Blocked. Try harder.", "Your spell breaks on my shield."], hurt: ["A scratch.", "Good hit. My turn next."], mine: ["Boom. Walked right into it."] },
    sage: { cast: ["All according to plan.", "I saw this three moves ago.", "Patience pays."], ult: ["The grand plan unfolds.", "Every piece in its place."],
      countered: ["Predictable.", "I read that one in your eyes."], hurt: ["Interesting. I'll adjust.", "Noted."], mine: ["Foreseen, and placed."] },
    magpie: { cast: ["Ooh, shiny.", "Did you see that? No? Good.", "Sleight of hand."], ult: ["Yoink! Thanks for the card.", "Finders keepers."],
      countered: ["Gone! Like magic.", "Ta-da. Nothing happened."], hurt: ["Hey, that was mine!", "Rude."], mine: ["Surprise!"] },
    mason: { cast: ["Brick by brick.", "Let me rearrange things.", "Solid foundations."], ult: ["Rebuild! Stronger than before.", "Back on its feet."],
      countered: ["Your plans need better footings.", "Torn down."], hurt: ["I'll build it back.", "Cracks can be mended."], mine: ["Watch your step on my site."] },
  };
  function taunt(kind, c) {
    if (S.cardsTaunts === false || !G || !T.botSayText) return;
    const h = heroOf(c) || "sage", lines = (TAUNTS[h] || TAUNTS.sage)[kind];
    if (!lines) return;
    T.botSayText(c, lines[Math.floor(Math.random() * lines.length)], kind === "ult" || kind === "countered" || kind === "mine");
  }

  // ---------------------------------------------------------------- the bot's turn
  async function botTurn() {
    if (!G || S.cardsBot === false) return;
    const st = T.state(), c = other(youColor()), fen0 = st.game.fen();
    if (st.over || st.game.turn() !== c || !canPlayNow(c)) return;
    if (silenced(c)) return;                                  // your Silence: no card, no ultimate this turn
    // its hero's ultimate first (it doesn't count as the turn's card)
    if (ultReady(c) && S.cardsHeroes !== false && !silenced(c)) {
      thinking(true);
      const used = await botUlt(c, fen0).catch(() => false);
      thinking(false);
      if (!active() || T.state().game.turn() !== c) return;
      if (used && T.state().game.fen() !== fen0) { paint(); marks(); persist(); return; }
    }
    const hand = G.foe.hand.filter(id => costOf(id, c) <= G.foe.tempo);
    if (!hand.length) return;
    thinking(true);
    const t0 = performance.now();
    const ck = T.clocks();
    const engineHand = G.foe.hand.filter(id => SERVER_CARDS.includes(id));
    const costs = {}; G.foe.hand.forEach(id => { costs[id] = costOf(id, c); });
    const lvl = S.cardsBotSkill || "clever";
    const skill = lvl === "casual" ? G.skill * 0.55 : lvl === "ruthless" ? 1 : G.skill;
    let r = engineHand.some(id => costOf(id, c) <= G.foe.tempo) ? await api("/api/cards/bot", { fen: fen0, hand: engineHand, energy: G.foe.tempo, skill, lowTime: ck.on && ck[c] < 30000,
      costs, budget: lvl === "ruthless" ? 2.4 : lvl === "casual" ? 0.9 : 1.6, thr: lvl === "ruthless" ? 30 : lvl === "casual" ? 70 : 45, save: lvl !== "casual" }) : {};
    // the cards the engine does not weigh: a trap, a copy, Tempo, by a few rules of its own
    if ((!r || !r.card) && active()) r = await botTrick(hand, fen0, c) || r;
    // bait: you may have a Counterspell set, so a dear card waits and a cheap one goes first
    // (it knows no more than you do of its traps: every card of yours that changed nothing on the board may have been one)
    const doubt = S.cardsHidden === false ? (G.counter[other(c)] ? 0.6 : 0) : Math.min(0.5, 0.18 * G.dark[other(c)]);
    if (r && r.card && lvl !== "casual" && doubt && costOf(r.card, c) >= 3 && (r.gain || 0) < 400 && Math.random() < doubt) {
      const cheap = hand.find(id => costOf(id, c) <= 1 && !CARD[id].trap && !CARD[id].need && (id !== "hourglass" || ck.on) && (id !== "siphon" || G.me.tempo > 0) && id !== "mirror" && id !== "recall");
      if (cheap) r = { card: cheap };
    }
    thinking(false);
    if (!active() || T.state().game.fen() !== fen0 || !r || !r.card) return;
    const i = G.foe.hand.indexOf(r.card); if (i < 0) return;
    const as = r.as || r.card, countered = G.counter[other(c)];
    let fen = null, note = "";
    if (BOARD_CARDS.includes(as) && !countered) {
      const a = await api("/api/cards/apply", { fen: fen0, card: as, color: c, sel: r.sel });
      if (a.error) return;
      fen = a.fen; note = a.note;
      if (a.squares) r.sel = { ...(r.sel || {}), squares: a.squares };
    }
    spend(G.foe, i, r.card, c);
    paint();
    if (performance.now() - t0 < 250) await wait(250);
    const dim = veiled(c);
    if (countered) { await reveal(r.card, $("#playerTop .foecards"), false, { countered: true, dim }); fizzle(r.card, c); paint(); marks(); persist(); return; }
    // face down: the same for every card, so that a trap looks like any other
    if (dim) {
      const say = seenOf(as, r.sel || {}, c);
      if (Math.random() < 0.35) taunt("cast", c);
      await reveal(as, $("#playerTop .foecards"), false, { dim, targets: BOARD_CARDS.includes(as) || OPEN.includes(as) ? targetsOf(as, r.sel || {}, c) : null });
      if (!active() || T.state().game.fen() !== fen0) { paint(); return; }
      if (r.card === "mirror") logIt(c, "mirror", `copies ${CARD[as].name}`, "played a card");
      await effect(as, r.sel || {}, c, fen, note); plan(c, r);
      T.toast(`${G.name} played a card. ${say}`, 3000);
      tip("veil", "The bot's cards stay face down: you see that one was played and what it changed on the board. A card that changes nothing may be a trap: a Mine on some square, or a Counterspell waiting for your next card.");
      paint(); marks(); persist(); return;
    }
    // a mine or a Counterspell is played face down: you see that a trap was set, not what or where
    if (CARD[r.card].trap) { sfx("flip"); T.toast(`${G.name} sets a trap, face down.`, 2200); tip("trap", "A trap is set: a Counterspell (your next card fizzles) or a Mine on some square. Careful where you step."); await effect(r.card, r.sel || {}, c, null, ""); paint(); marks(); persist(); return; }
    if (Math.random() < 0.35) taunt("cast", c);
    await reveal(r.card, $("#playerTop .foecards"), false, { targets: r.card === "mirror" ? null : targetsOf(as, r.sel || {}, c) });
    if (!active() || T.state().game.fen() !== fen0) { paint(); return; }
    if (r.card === "mirror") { logIt(c, "mirror", `copies ${CARD[as].name}`); await reveal(as, null, false, { targets: targetsOf(as, r.sel || {}, c) }); }
    await effect(as, r.sel || {}, c, fen, note); plan(c, r);
    paint(); marks(); persist();
  }
  // the moves its card was chosen for (engine/cards.py, decide)
  function plan(c, r) { if (active() && T.state().game.turn() === c && r.plan && r.plan.length) { G.plan = { side: c, moves: r.plan.slice() }; persist(); } }
  async function botTrick(hand, fen, c) {
    const you = other(c), yours = tempoOf(you), lvl = S.cardsBotSkill || "clever", sk = lvl === "ruthless" ? 1 : lvl === "casual" ? G.skill * 0.55 : G.skill;
    // Channel: Tempo now for a dearer card it holds
    if (hand.includes("channel") && G.foe.hand.some(id => id !== "channel" && costOf(id, c) > G.foe.tempo && costOf(id, c) <= G.foe.tempo + 2) && Math.random() < 0.5 + sk * 0.4)
      return { card: "channel" };
    // Siphon: take your Tempo when you have built some up
    if (hand.includes("siphon") && G.me.tempo > 0 && (yours >= 4 || (yours >= 3 && G.foe.hand.some(id => costOf(id, c) > G.foe.tempo))) && Math.random() < 0.35 + sk * 0.45) return { card: "siphon" };
    // Silence: you have the Tempo and the cards for something big next turn
    if (hand.includes("silence") && !silenced(you) && yours >= 3 && G.me.hand.length >= 2 && Math.random() < 0.35 + sk * 0.45) return { card: "silence" };
    // Mirror: copy your last card, letting the engine choose where (for a card with a target)
    const lastC = G.lastCard[you];
    if (hand.includes("mirror") && lastC && CARD[lastC] && !["mirror", "timewarp", "foresight", "spyglass", "scry"].includes(lastC) && (lastC !== "hourglass" || T.clocks().on)) {
      if (SERVER_CARDS.includes(lastC)) {
        const mr = await api("/api/cards/bot", { fen, hand: [lastC], energy: 9, skill: 1, costs: { [lastC]: 0 }, thr: 30 });
        if (mr && mr.card === lastC) return { card: "mirror", as: lastC, sel: mr.sel, plan: mr.plan, gain: mr.gain };
      } else if (Math.random() < 0.5 + sk * 0.3 && (lastC !== "siphon" || G.me.tempo > 0) && (lastC !== "recall" || G.foe.hand.length < MAX_HAND - 1)) return { card: "mirror", as: lastC };
    }
    // Recall: when its hand runs low
    if (hand.includes("recall") && G.foe.hand.length <= 2 && Math.random() < 0.5 + sk * 0.4) return { card: "recall" };
    // Counterspell: when you have the Tempo for a strong card and the cards to play it
    if (hand.includes("counter") && !G.counter[c] && yours >= 3 && G.me.hand.length >= 2 && Math.random() < 0.3 + sk * 0.45) return { card: "counter" };
    // Mine: on the square where your best move would land (it asks the engine what you are threatening)
    if (hand.includes("mine") && G.mines.filter(m => m.owner === c).length < MAX_MINES && Math.random() < 0.3 + sk * 0.5) {
      const p = await api("/api/cards/peek", { fen, threat: true });
      const g = T.state().game;
      const best = ((p && p.moves) || []).map(m => m.uci.slice(2, 4)).find(sq => !g.get(sq) && !G.mines.some(m => m.sq === sq));
      if (best) return { card: "mine", sel: { sq: best } };
    }
    return null;
  }
  function thinking(on) { const el = $("#playerTop .foecards"); if (el) el.classList.toggle("thinking", on); }

  // ---------------------------------------------------------------- the hand, Tempo and the foe's cards on screen
  function cardHTML(id, extra = "", attrs = "", cost = null) {
    const c = CARD[id], k = cost == null ? c.cost : cost;
    let st = `--el:${EL[id] || "#9fb4d8"}`;
    attrs = attrs.replace(/style="([^"]*)"/, (_, x) => { st += ";" + x; return ""; });
    return `<button class="scard r-${c.rarity}${c.name.length > 10 ? " long" : ""}${c.name.length > 12 ? " xlong" : ""}${extra}" data-card="${id}" style="${st}" title="${esc(c.name)} (${k} Tempo): ${esc(c.text)}" ${attrs} aria-label="${esc(c.name)}, costs ${k} Tempo. ${esc(c.text)}">` +
      `<span class="sc-foil" aria-hidden="true"></span><span class="sc-cost${k < c.cost ? " cheap" : ""}" aria-hidden="true">${k}</span>` +
      `<span class="sc-art" aria-hidden="true"><svg viewBox="0 0 24 24">${ICON[id]}</svg></span>` +
      `<span class="sc-name">${esc(c.name)}</span><span class="sc-text">${esc(extra.includes(" big") ? c.text : c.short)}</span></button>`;
  }
  const orbs = (n, max = MAX_TEMPO) => Array.from({ length: max }, (_, k) => `<i class="${k < n ? "on" : ""}"></i>`).join("");
  function mount() {
    if (!$("#cardTray")) {
      const tray = document.createElement("div");
      tray.className = "cardtray"; tray.id = "cardTray"; tray.hidden = true;
      tray.innerHTML = `<div class="ct-tempo" title="Tempo: cards cost it. +1 at the start of each of your turns, up to ${MAX_TEMPO}."><button class="ct-hero" hidden></button><b></b><span>Tempo</span><div class="ct-orbs"></div></div>` +
        `<div class="ct-hand" role="list" aria-label="Your cards"></div><div class="ct-note" aria-live="polite"></div>`;
      $("#playerBottom").after(tray);
      tray.addEventListener("click", e => { if (e.target.closest(".ct-hero")) { useUlt(); return; } const b = e.target.closest(".scard[data-i]"); if (b) choose(+b.dataset.i); });
      // the card under the pointer leans towards it (one card at a time, a transform only)
      const hand = $(".ct-hand", tray);
      hand.addEventListener("pointermove", e => {
        if (S.cardsTilt === false) return;
        const b = e.target.closest(".scard"); if (!b) return;
        const r = b.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
        b.style.setProperty("--rx", (-y * 14).toFixed(1) + "deg"); b.style.setProperty("--ry", (x * 16).toFixed(1) + "deg");
      });
      hand.addEventListener("pointerout", e => { const b = e.target.closest(".scard"); if (b && !b.contains(e.relatedTarget)) { b.style.removeProperty("--rx"); b.style.removeProperty("--ry"); } });
      // the card under the pointer (or the keyboard, or a held finger), large enough to read
      const big = document.createElement("div"); big.className = "ct-peek"; big.setAttribute("aria-hidden", "true"); big.hidden = true; tray.appendChild(big);
      hand.addEventListener("pointerover", e => { const b = e.pointerType !== "touch" && e.target.closest(".scard[data-i]"); if (b) peek(b, 140); });
      hand.addEventListener("pointerleave", () => peek(null));
      hand.addEventListener("focusin", e => { const b = e.target.closest(".scard[data-i]"); if (b && b.matches(":focus-visible")) peek(b, 0); });
      hand.addEventListener("focusout", () => peek(null));
      hand.addEventListener("pointerdown", e => { const b = e.pointerType === "touch" && e.target.closest(".scard[data-i]"); if (b) peek(b, 380, true); });
      for (const ev of ["pointerup", "pointercancel"]) hand.addEventListener(ev, e => { if (e.pointerType === "touch") peek(null); });
      hand.addEventListener("click", e => { if (peek.held) { peek.held = false; e.stopPropagation(); e.preventDefault(); } }, true);     // a held card was read, not played
      hand.addEventListener("contextmenu", e => { if (e.target.closest(".scard")) e.preventDefault(); });
      if (T.shell) T.shell.place();
    }
    if (!$("#playerTop .foecards")) {
      const f = document.createElement("div");
      f.className = "foecards"; f.title = "Their cards (face down) and Tempo";
      $("#playerTop .clock").before(f);
    }
    if (!$("#cardLog")) {
      const lg = document.createElement("div");
      lg.className = "cardlog"; lg.id = "cardLog"; lg.hidden = true;
      const sc = document.querySelector('.tab[data-tab="game"] .statuscard');
      if (sc) sc.after(lg);
    }
  }
  let lastTempo = null;
  // the big copy of a card in the hand (Settings, Spell Chess: "Large card on hover")
  function peek(b, wait = 0, held = false) {
    const box = $("#cardTray .ct-peek"); if (!box) return;
    clearTimeout(peek.t);
    if (!b || S.cardsPeek === false || !G) { box.hidden = true; return; }
    const i = +b.dataset.i, id = G.me.hand[i]; if (!id) { box.hidden = true; return; }
    peek.t = setTimeout(() => {
      if (!b.isConnected && !document.querySelector(`#cardTray .scard[data-i="${i}"]`)) return;
      if (held) peek.held = true;
      const why = playable(id), t = $("#cardTray").getBoundingClientRect(), r = b.getBoundingClientRect(), w = Math.min(216, t.width - 24);
      box.innerHTML = cardHTML(id, " big", 'tabindex="-1"', costOf(id, youColor())) + (why ? `<p>${esc(why)}</p>` : "");
      box.style.width = w + "px"; box.style.left = Math.round(Math.max(12, Math.min(t.width - w - 12, r.left - t.left + r.width / 2 - w / 2))) + "px";
      box.hidden = false;
    }, box.hidden ? wait : 0);
  }
  function paint() {
    mount();
    const on = active();
    document.body.classList.toggle("cardgame", on);
    const tray = $("#cardTray"), foe = $("#playerTop .foecards"), lg = $("#cardLog");
    tray.hidden = !on; foe.hidden = !on; lg.hidden = !on || S.cardsLog === false;
    if (!on) { hideTargets(); return; }
    const c = youColor(), st = T.state(), mine = st.game.turn() === c && !st.over;
    $(".ct-tempo b", tray).textContent = G.me.tempo;
    $(".ct-orbs", tray).innerHTML = orbs(G.me.tempo);
    if (lastTempo != null && G.me.tempo > lastTempo) $$(".ct-orbs i", tray).forEach((o, k) => { if (k >= lastTempo && k < G.me.tempo) o.classList.add("pop"); });
    lastTempo = G.me.tempo;
    const n = G.me.hand.length;
    $(".ct-hand", tray).innerHTML = G.me.hand.map((id, i) => {
      const why = playable(id), sel = aim && aim.i === i;
      return cardHTML(id, `${why ? " off" : mine ? " can" : ""}${sel ? " aiming" : ""}${fresh === id && i === n - 1 ? " drawn" : ""}`, `data-i="${i}" style="--i:${i};--n:${n}" role="listitem"`, costOf(id, c));
    }).join("") || `<p class="ct-empty">No cards in hand. You draw one every ${heroOf(c) === "sage" ? 2 : DRAW_EVERY} turns.</p>`;
    if (S.cardsPeek !== false) $$(".ct-hand .scard", tray).forEach(b => b.removeAttribute("title"));      // the large copy says it; no second tooltip
    if (!n || aim) peek(null);
    // your hero: its ultimate charges in the ring around it
    const hb = $(".ct-hero", tray), h = heroOf(c);
    hb.hidden = !h;
    if (h) {
      const H = HEROES[h], u = G.ult[c], ready = ultReady(c) && mine;
      hb.style.setProperty("--hc", H.color); hb.style.setProperty("--p", (Math.min(ULT_AT, u.charge) / ULT_AT).toFixed(3));
      hb.className = "ct-hero" + (u.used ? " used" : ultReady(c) ? " ready" : "") + (ready ? " now" : "");
      if (ready) setTimeout(() => tip("ult", `Your hero's ultimate, ${H.ult}, is ready: click the glowing ring above your Tempo. It costs nothing and you can still play a card.`), 200);
      hb.innerHTML = `<svg viewBox="0 0 24 24">${H.art}</svg>`;
      hb.title = `${H.name}, ${H.title}. Passive: ${H.passive} Ultimate, ${H.ult}: ${H.ultText} ${u.used ? "(spent)" : u.charge >= ULT_AT ? "Ready: click to use." : `Charging ${u.charge}/${ULT_AT}.`}`;
      hb.setAttribute("aria-label", hb.title);
    }
    $(".ct-tempo span", tray).textContent = G.chain && G.chain[c] && S.cardsChain !== false ? `Chain ${G.chain[c]}/3` : "Tempo";
    $(".ct-note", tray).textContent = aim ? (aim.ult ? (aim.kind === "wintermere" ? `Whiteout: pick an enemy piece (${aim.picked.length + 1} of 2). Esc cancels.` : "Rebuild: pick the square. Esc cancels.")
      : aim.area ? `${CARD[aim.id].name}: pick the centre of the 3×3 area. Esc cancels.` : aim.step === 2 ? "Now choose where. Esc cancels." : `${CARD[aim.id].name}: choose on the board. Esc cancels.`)
      : !mine ? "" : !canPlayNow(c) ? "Card played: now your move" : "";
    const traps = G.mines.filter(m => m.owner !== c).length + (G.counter[other(c)] ? 1 : 0), mineSet = G.counter[c];
    const fh = heroOf(other(c)), fu = fh && G.ult[other(c)], dim = veiled(other(c)) && !scrying(c);
    foe.innerHTML = (fh ? `<span class="fc-hero${fu.used ? " used" : fu.charge >= ULT_AT ? " ready" : ""}" style="--hc:${HEROES[fh].color};--p:${(Math.min(ULT_AT, fu.charge) / ULT_AT).toFixed(3)}" title="${esc(`${G.name}'s hero: ${HEROES[fh].name}, ${HEROES[fh].title}. Passive: ${HEROES[fh].passive} Ultimate, ${HEROES[fh].ult}: ${HEROES[fh].ultText} ${fu.used ? "(spent)" : `Charge ${fu.charge}/${ULT_AT}.`}`)}"><svg viewBox="0 0 24 24">${HEROES[fh].art}</svg></span>` : "") +
      (scrying(c) ? `<span class="fc-faces" title="Scry: their cards">${G.foe.hand.map(id => `<i style="--el:${EL[id] || "#cfe0ff"}" title="${esc(CARD[id].name)}"><svg viewBox="0 0 24 24">${ICON[id]}</svg></i>`).join("")}</span>`
        : `<span class="fc-backs">${G.foe.hand.map((_, k) => `<i style="--k:${k}"></i>`).join("")}</span>`) +
      (dim ? `<span class="fc-veil" title="Which cards ${esc(G.name)} plays, its Tempo and its traps are hidden until the game is over">Hidden</span>` : `<span class="fc-tempo" title="Their Tempo">${orbs(G.foe.tempo)}</span>`) +
      (traps && !dim ? `<span class="fc-traps" title="Traps they have set, face down: a mine somewhere, or a Counterspell">${scrying(c) ? [G.counter[other(c)] ? "Counterspell" : "", G.mines.filter(m => m.owner !== c).length ? `${G.mines.filter(m => m.owner !== c).length} mine${G.mines.filter(m => m.owner !== c).length > 1 ? "s" : ""}` : ""].filter(Boolean).join(" · ") : `${traps} trap${traps > 1 ? "s" : ""}`}</span>` : "") +
      (silenced(other(c)) ? `<span class="fc-silent">Silenced</span>` : "");
    tray.classList.toggle("countered", !!mineSet);
    if (lg && S.cardsLog !== false) {
      const rows = G.log.slice(-6).reverse().map(l => {
        const u = String(l.id).startsWith("ult:") && HEROES[l.id.slice(4)];
        if (!u && l.open !== true && veiled(l.c)) return `<li class="foe veil"><svg viewBox="0 0 24 24">${BLANK}</svg><span><b>${esc(G.name)}</b> ${esc(l.open || "played a card")}</span></li>`;
        return `<li class="${l.c === c ? "you" : "foe"}${u ? " ult" : ""}"><svg viewBox="0 0 24 24">${u ? u.art : ICON[l.id]}</svg><span><b>${l.c === c ? "You" : esc(G.name)}</b> · ${esc(u ? u.ult : CARD[l.id].name)}: ${esc(l.what)}</span></li>`;
      }).join("");
      lg.innerHTML = `<div class="cl-head"><b>Spell cards</b><span>${G.foe.hand.length} in their hand${dim ? "" : ` · ${G.foe.tempo} Tempo`}</span></div>${rows ? `<ul>${rows}</ul>` : `<p>No card played yet.</p>`}`;
    }
  }

  const BLANK = '<rect x="6" y="3.5" width="12" height="17" rx="2.5"/><path d="m12 8 3 4-3 4-3-4z"/>';      // a card, face down

  // ---------------------------------------------------------------- on the board: targets and markers
  function layer(id, cls) {
    const b = T.boardEl(); if (!b) return null;
    let el = b.querySelector("#" + id);
    if (!el) { el = document.createElement("div"); el.id = id; el.className = cls; b.appendChild(el); }
    return el;
  }
  const at = sq => { const [c, r] = T.colRow(sq); return `left:${c * 12.5}%;top:${r * 12.5}%`; };
  function showTargets() {
    const el = layer("cardTargets", "cardtargets"); if (!el || !aim) return;
    el.hidden = false;
    el.innerHTML = aim.squares.map(sq => `<button class="ctg${aim.first === sq ? " first" : ""}" data-sq="${sq}" style="${at(sq)}" aria-label="${sq}"></button>`).join("") +
      (aim.first ? `<i class="ctg-first" style="${at(aim.first)}"></i>` : "");
    el.onpointerdown = e => { e.stopPropagation(); e.preventDefault(); const t = T.solid && T.solid() ? { dataset: { sq: T.solid().at(e, aim.squares) } } : e.target.closest(".ctg"); if (t && aim.squares.includes(t.dataset.sq)) pickSquare(t.dataset.sq); else cancelAim(); };
  }
  function hideTargets() { const el = T.boardEl() && T.boardEl().querySelector("#cardTargets"); if (el) { el.hidden = true; el.innerHTML = ""; } }
  function marks() {
    const el = layer("cardMarks", "cardmarks"); if (!el) return;
    if (!active()) { el.innerHTML = ""; return; }
    el.innerHTML = G.rules.filter(r => r.kind !== "aegis" || r.met || !veiled(r.owner)).map(r => r.kind === "frost" ? `<i class="cm-frost" style="${at(r.sq)}"><svg viewBox="0 0 24 24">${ICON.frost}</svg></i>`
      : r.kind === "aegis" ? `<i class="cm-aegis" style="${at(r.sq)}"><svg viewBox="0 0 24 24">${ICON.aegis}</svg></i>` : "").join("") +
      (G.rules.some(r => r.kind === "ceasefire") ? `<i class="cm-cease ${G.rules.find(r => r.kind === "ceasefire").side === youColor() ? "you" : "foe"}"><svg viewBox="0 0 24 24">${ICON.ceasefire}</svg>Ceasefire</i>` : "") +
      (G.haste && !veiled(G.haste) ? `<i class="cm-haste"><svg viewBox="0 0 24 24">${ICON.haste}</svg>Haste</i>` : "") +
      (silenced(youColor()) ? `<i class="cm-cease foe"><svg viewBox="0 0 24 24">${ICON.silence}</svg>Silenced</i>` : "") +
      (scrying(youColor()) ? G.mines.filter(m => m.owner !== youColor()).map(m => `<i class="cm-mine foe" style="${at(m.sq)}" title="Their mine (Scry)"><svg viewBox="0 0 24 24">${ICON.mine}</svg></i>`).join("") : "") +
      (G.mines || []).filter(m => m.owner === youColor()).map(m => `<i class="cm-mine" style="${at(m.sq)}" title="Your mine"><svg viewBox="0 0 24 24">${ICON.mine}</svg></i>`).join("");
  }
  let lastOrient = null;
  setInterval(() => { if (!active()) return; const o = T.state().orient; if (o !== lastOrient) { lastOrient = o; marks(); if (aim) showTargets(); } }, 400);

  // ---------------------------------------------------------------- the big moment: a card is revealed over the board
  const wait = ms => new Promise(r => setTimeout(r, ms));
  // The cast: the card flies in, turns its face (theirs), light runs across it, and it dissolves into light that flies
  // to the squares it acts on. A Counterspell shatters it instead. Returns where it was shown.
  async function reveal(id, fromEl, yours, o = {}) {
    const card = o.dim ? { name: "a card", rarity: "common" } : CARD[id], col = o.dim ? "#C6D4FF" : EL[id] || "#cfe0ff";      // (dim: it stays face down)
    const lv = T.cardfx ? T.cardfx.level() : S.cardsAnim === false || matchMedia("(prefers-reduced-motion: reduce)").matches ? "off" : "full";
    sfx("whoosh");
    if (lv === "off") { if (!o.dim) { T.toast(`${yours ? "You play" : G.name + " plays"} ${card.name}`, 1800); sfx(id); } return null; }
    const b = T.boardEl().getBoundingClientRect();
    const el = document.createElement("div");
    el.className = `cardreveal r-${card.rarity}${yours ? " yours" : " foe"}`;
    el.style.setProperty("--el", col);
    el.innerHTML = `<div class="cr-aura"></div>${card.rarity === "legendary" ? '<div class="cr-rays"></div>' : ""}` +
      `<div class="cr-flip${yours ? "" : " down"}"><div class="cr-back"></div><div class="cr-face">${o.dim ? "" : cardHTML(id, " big")}<i class="cr-glare"></i></div></div>` +
      `<div class="cr-who">${o.dim ? `${esc(G.name)} plays <b>a card</b>` : `${yours ? "You cast" : esc(G.name) + " casts"} <b>${esc(card.name)}</b>`}</div>`;
    document.body.appendChild(el);
    const w = Math.min(236, b.width * 0.38), h = w * 1.4;
    const cx = b.left + b.width / 2 - w / 2, cy = b.top + b.height / 2 - h / 2;
    Object.assign(el.style, { left: cx + "px", top: cy + "px", width: w + "px", height: h + "px" });
    const fr = (fromEl && fromEl.getBoundingClientRect()) || { left: b.left + b.width / 2 - 30, top: yours ? b.bottom : b.top - 84, width: 60, height: 84 };
    const dx = fr.left + fr.width / 2 - (cx + w / 2), dy = fr.top + fr.height / 2 - (cy + h / 2), s0 = Math.max(0.18, fr.width / w);
    const fly = el.animate([
      { transform: `translate(${dx}px,${dy}px) scale(${s0}) rotate(${yours ? -9 : 9}deg)`, opacity: 0.25 },
      { transform: `translate(${(dx * 0.12).toFixed(1)}px,${(dy * 0.12 - 16).toFixed(1)}px) scale(1.07) rotate(${yours ? 2 : -2}deg)`, opacity: 1, offset: 0.72 },
      { transform: "none", opacity: 1 }], { duration: yours ? 340 : 470, easing: "cubic-bezier(.16,1,.3,1)", fill: "forwards" });
    await fly.finished.catch(() => {});
    if (o.dim) sfx("flip"); else if (!yours) { el.querySelector(".cr-flip").classList.remove("down"); sfx("flip"); await wait(330); }
    const face = el.querySelector(".cr-face"), rect = face.getBoundingClientRect();
    el.classList.add("lit");
    if (T.cardfx) T.cardfx.reveal(rect, col, card.rarity);
    if (!o.dim) sfx(id);
    await wait(yours ? 230 : o.dim ? 520 : 720);
    if (o.countered) {
      if (T.cardfx) T.cardfx.play("counter", null, yours ? "you" : "foe", { at: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } });
      el.classList.add("shatter");
      await el.animate([{ transform: "none", opacity: 1 }, { transform: "scale(1.05) rotate(-2deg)", opacity: 1, offset: 0.18 }, { transform: "scale(.72) rotate(7deg)", opacity: 0 }],
        { duration: 380, easing: "cubic-bezier(.5,0,1,1)", fill: "forwards" }).finished.catch(() => {});
      el.remove();
      return rect;
    }
    if (T.cardfx) T.cardfx.dissolve(rect, col, o.targets);
    await el.animate([{ opacity: 1, transform: "none", filter: "brightness(1)" }, { opacity: 0, transform: "scale(.86) translateY(-12px)", filter: "brightness(2.4)" }],
      { duration: yours ? 250 : 290, easing: "cubic-bezier(.4,0,1,1)", fill: "forwards" }).finished.catch(() => {});
    el.remove();
    await wait(o.targets ? 220 : 120);                            // the light reaches its squares
    return rect;
  }
  // a card's effect on the board: the effects engine (static/features/cardfx.js), or a simple burst without it
  function fx(kind, sel, c) {
    const squares = !sel ? [] : typeof sel === "string" ? [sel] : (sel.squares && !sel.sq ? sel.squares : [sel.sq, sel.a, sel.b, sel.from, sel.to].filter(Boolean));
    const side = c === G.you ? "you" : "foe";
    if (T.cardfx && T.cardfx.play(kind, squares, side, { sel: sel && typeof sel === "object" ? sel : {}, squares: sel && sel.squares })) return;
    if (S.cardsAnim === false) return;
    const el = layer("cardFx", "cardfx"); if (!el) return;
    const col = EL[kind] || "#cfe0ff";
    const one = (cls, sq) => { const d = document.createElement("i"); d.className = "cf " + cls; d.setAttribute("style", (sq ? at(sq) + ";" : "") + `--el:${col}`); el.appendChild(d); setTimeout(() => d.remove(), 1600); };
    if (!squares.length) one("cf-wave cf-" + kind + (c === G.you ? " you" : " foe"));
    squares.forEach(sq => one("cf-" + kind, sq));
  }

  // ---------------------------------------------------------------- sound: made on the spot, through the board's own sound bus
  function sfx(kind) {
    if (S.cardsSound === false || !S.sound) return;
    const A = window.AudioKit; if (!A || !A.ensure || !A.ensure()) return;
    const ctx = A.ctx(), out = A.bus("sfx"), t = ctx.currentTime, vol = 0.32;
    const noise = (dur, f0, f1, q, g0) => {
      const len = Math.ceil(ctx.sampleRate * dur), buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      const src = ctx.createBufferSource(); src.buffer = buf;
      const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.Q.value = q; bp.frequency.setValueAtTime(f0, t); bp.frequency.exponentialRampToValueAtTime(f1, t + dur);
      const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(g0 * vol, t + dur * 0.25); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      src.connect(bp).connect(g).connect(out); src.start(t); src.stop(t + dur + 0.05);
    };
    const tone = (freqs, dur, type = "sine", g0 = 0.5, delay = 0, glide) => freqs.forEach((f, k) => {
      const o = ctx.createOscillator(), g = ctx.createGain(), s = t + delay + k * 0.06;
      o.type = type; o.frequency.setValueAtTime(f, s); if (glide) o.frequency.exponentialRampToValueAtTime(f * glide, s + dur);
      g.gain.setValueAtTime(0.0001, s); g.gain.exponentialRampToValueAtTime(g0 * vol / freqs.length, s + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, s + dur);
      o.connect(g).connect(out); o.start(s); o.stop(s + dur + 0.05);
    });
    switch (kind) {
      case "whoosh": noise(0.42, 300, 2600, 0.9, 0.9); break;
      case "flip": noise(0.12, 2400, 1400, 2, 0.6); break;
      case "frost": noise(0.6, 5000, 9000, 6, 0.6); tone([1567, 2093, 2637], 0.9, "sine", 0.5, 0.05); break;
      case "aegis": tone([523, 784, 1046], 1.1, "triangle", 0.7); break;
      case "haste": case "haste2": noise(0.25, 800, 4000, 1.5, 0.8); tone([220], 0.3, "sawtooth", 0.25, 0, 3); break;
      case "ceasefire": tone([392, 494, 587], 1.3, "sine", 0.6); break;
      case "swap": tone([440], 0.35, "triangle", 0.5, 0, 1.6); tone([660], 0.35, "triangle", 0.5, 0.12, 0.6); break;
      case "blink": tone([880], 0.4, "sine", 0.5, 0, 2.2); noise(0.3, 6000, 1200, 3, 0.4); break;
      case "sabotage": tone([110], 0.7, "sine", 0.9, 0, 0.45); noise(0.5, 400, 120, 0.7, 0.9); break;
      case "knighting": tone([523, 659, 784, 1046], 1.2, "triangle", 0.7); break;
      case "reinforce": tone([392, 523], 0.6, "triangle", 0.6); break;
      case "timewarp": tone([660], 0.8, "sine", 0.5, 0, 0.5); noise(0.7, 2000, 300, 1, 0.5); break;
      case "hourglass": tone([1318, 1046], 0.5, "sine", 0.4); break;
      case "counter": tone([880, 440], 0.35, "square", 0.25, 0, 0.5); noise(0.3, 3000, 600, 2, 0.5); break;
      case "mine": tone([180], 0.25, "triangle", 0.4); break;
      case "mirror": tone([660, 990], 0.6, "sine", 0.5, 0, 1.02); break;
      case "channel": tone([330, 494, 659], 0.7, "sine", 0.5, 0, 1.5); break;
      case "recall": noise(0.1, 2600, 1600, 2, 0.5); tone([784, 988], 0.4, "triangle", 0.4, 0.1); break;
      case "phalanx": tone([392, 523, 659, 784], 1.0, "triangle", 0.7); break;
      case "blizzard": noise(1.0, 3000, 9000, 3, 0.8); tone([1975, 2637, 3136], 1.2, "sine", 0.4, 0.1); break;
      case "chain": tone([988, 1319, 1760], 0.45, "sine", 0.45); break;
      case "ultimate": noise(0.6, 200, 3000, 0.8, 0.9); tone([196, 294, 392, 587], 1.4, "sawtooth", 0.35, 0.05); tone([784, 1175], 1.2, "sine", 0.4, 0.35); break;
      default: tone([784, 1175], 0.6, "sine", 0.5);
    }
  }

  // ---------------------------------------------------------------- the app's events
  T.on("game", () => { cancelAim(); setTimeout(() => { paint(); marks(); }, 0); });
  T.on("gameover", info => {
    if (G && G.notes && G.notes.length && info && info.meta && info.meta.ext && info.meta.ext.cards === G.token) {
      const segs = T.segments(); for (const n of G.notes) if (segs[n.k]) segs[n.k].note = n.note;
      G.notes = [];
    }
    setTimeout(marks, 0);
    cancelAim(); setTimeout(paint, 0);
    const ext = info && info.meta && info.meta.ext;
    // shards for your collection: every card game pays, a win the most
    if (G && ext && ext.cards === G.token && !G.rewarded && collecting()) {
      G.rewarded = true;
      const r = info.result, won = (r === "1-0" && G.you === "w") || (r === "0-1" && G.you === "b"), draw = r === "1/2-1/2";
      const got = (won ? 30 : draw ? 15 : 8) + (won && G.skill >= 0.9 ? 10 : 0);
      const cl = coll(); cl.shards += got; cl.games++; if (won) cl.wins++;
      const hh = G.hero && G.hero[G.you];
      if (hh) { cl.heroStats = cl.heroStats || {}; const hs = cl.heroStats[hh] = cl.heroStats[hh] || { games: 0, wins: 0 }; hs.games++; if (won) hs.wins++; }
      saveColl(cl);
      if (won) { quest("win"); if ((G.elo || 0) >= 2000) quest("strong"); }
      setTimeout(() => T.toast(`+${got} shards for your card collection (${cl.shards} in all).`, 3200), 900);
    }
    if (G) persist();
    const again = G && G.token === (ext && ext.cards) ? G.again : null;
    if (!ext || !ext.cards || ext.conquest || !again) return;
    // the game-over card of a card duel: deal again (a plain rematch would leave the cards out)
    setTimeout(() => {
      const box = $("#overSheet .sheetbtns"); if (!box) return;
      $("#overRematch").hidden = true;
      let b = $("#overCards");
      if (!b) { b = document.createElement("button"); b.id = "overCards"; b.className = "btn big"; box.insertBefore(b, $("#overNew")); b.onclick = () => { $("#overSheet").hidden = true; if (b._again) start({ ...b._again }); }; }
      b._again = again;
      b.hidden = false; b.textContent = "Deal again";
    }, 80);
  });
  T.on("game", () => { const b = $("#overCards"); if (b) b.hidden = true; });
  T.on("move", () => { if (aim) cancelAim(); });
  T.on("settings", () => { if (G) { paint(); marks(); } });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && aim) { cancelAim(); e.stopPropagation(); } }, true);
  window.addEventListener("resize", () => { if (aim) showTargets(); });


  // ---------------------------------------------------------------- How to play: the guide in the Card duel sheet
  function guidePane() {
    const byKind = [
      ["Rule cards: they bind your opponent's next turn", ["frost", "aegis", "ceasefire", "phalanx", "blizzard", "silence"]],
      ["Board cards: they change the position, and the game goes on from it", ["swap", "blink", "reinforce", "rally", "knighting", "sabotage", "ascend", "banish"]],
      ["Your own turn", ["haste", "timewarp", "hourglass", "channel", "recall", "siphon"]],
      ["Seeing what is hidden", ["foresight", "spyglass", "scry"]],
      ["Traps and tricks", ["counter", "mine", "mirror"]],
    ];
    const row = id => `<li><span class="gd-cost">${CARD[id].cost}</span><b>${esc(CARD[id].name)}</b> <em class="gd-r r-${CARD[id].rarity}">${CARD[id].rarity}</em> ${esc(CARD[id].text)}</li>`;
    return `<div class="cd-guide">
      <section><h4>The idea</h4><p>A normal game of chess against a bot, with one addition: each side holds a hand of spell cards. On your turn, <b>before your move</b>, you may play <b>one</b> card. Then you make your move as usual. The bot does the same. Checkmate still wins; every card is checked by the rules engine, so the position always stays legal.</p></section>
      <section><h4>Tempo: what pays for cards</h4><p>Tempo is the energy of a card game, shown as the big number and the dots beside your hand. Every card has a cost, the number in the hexagon at its top left.</p>
        <ul><li>You start with 2 Tempo (Settings, Spell Chess changes it).</li><li>At the start of each of your turns you gain 1, up to 6 at most.</li>
        <li><b>Surge</b>: each capture or check you make gives 1 more.</li><li><b>Chain</b>: play a card on three turns in a row and gain 1 more.</li>
        <li>Unspent Tempo is kept, so you can save for a dear card: Sabotage costs 5.</li></ul>
        <p>${S.cardsHidden === false ? "The bot's Tempo is shown as dots by its name, beside its face-down cards. Both sides follow the same rules." : "The bot follows the same rules. You see how many cards it holds, but its Tempo is hidden."}</p></section>
      ${S.cardsHidden === false ? "" : `<section><h4>What you see of the bot's cards</h4><p>When the bot plays a card, you see that it did and what it changed on the board, never which card it was. A card that changes nothing may be a trap, a shield or a second move to come: think about why it was played now. When the game is over, every card is turned up in the card log. (Settings, Spell Chess, "The bot's cards stay face down".)</p></section>`}
      <section><h4>A turn, step by step</h4><ol><li>Your turn begins: +1 Tempo, and every third turn a new card (up to five in hand).</li>
        <li>If you want, click a card. Cards that need a target light up the squares you can choose; pick one (two for Swap and Blink). Esc cancels.</li>
        <li>The card flies to the board and takes effect.</li><li>Make your move. (A greyed card can't be played now: point at it to see why.)</li></ol></section>
      <section><h4>The cards</h4>${byKind.map(([h, ids]) => `<h5>${h}</h5><ul class="gd-cards">${ids.filter(id => CARD[id]).map(row).join("")}</ul>`).join("")}
        <p class="gd-small">Commons are the most frequent, legendaries the rarest. "Next turn" always means the very next move of the other side; the rule then ends.</p></section>
      <section><h4>Traps</h4><p>Counterspell and Mine are played face down. ${S.cardsHidden === false ? 'You see that the bot set a trap ("1 trap" beside its cards), never what or where.' : "You only see that the bot played a card, not that it was a trap or how many lie."} A Counterspell cancels the next card its owner's opponent plays, and that Tempo is lost. A Mine destroys the first enemy piece that lands on its square, whether it walks there or a card puts it there. A king kicks the mine away, and a shielded piece survives it. Your own mines are marked on the board for you.</p></section>
      <section><h4>Heroes</h4><p>Each side has a hero (pick yours in the Play tab). A hero has a <b>passive</b> that always works, and an <b>ultimate</b> you can use once a game. The ring around the hero above your Tempo fills as it charges: +1 each of your turns, +1 each capture. When it glows, click it on your turn. An ultimate is not a card: it costs no Tempo, can't be countered, and you can still play a card that turn.</p>
        <ul class="gd-cards">${HERO_IDS.map(h => `<li><b style="color:${HEROES[h].color}">${esc(HEROES[h].name)}</b> ${esc(HEROES[h].passive)} <em>${esc(HEROES[h].ult)}:</em> ${esc(HEROES[h].ultText)}</li>`).join("")}</ul></section>
      <section><h4>Your deck and collection</h4><p>Every card game earns shards: 30 for a win, 15 for a draw, 8 for a loss. In Deck and collection, spend them on the newer cards (Channel, Recall, Phalanx, Blizzard, Siphon, Scry, Silence, Rally, Ascend, Banish) and on more heroes, and build your deck of ten cards (two of a card at most, one of a legendary). You draw from your deck, shuffled. With Draft on, you pick each card of your starting hand from three.</p></section>
      <section><h4>Daily quests</h4><p>Three quests a day, shown in the Play tab: win a duel, play a legendary card, freeze pieces, set traps... Each pays shards when it is done, and new ones come the next day.</p></section>
      <section><h4>The bot</h4><p>The bot judges each of its cards with a quick engine search and plays the one that gains it the most for its cost. Under "How the bot plays its cards": Casual misses chances, Clever weighs every card and saves Tempo for a dearer one, Ruthless thinks longer and plays every card that helps.</p></section>
      <section><h4>Tips</h4><ul><li>Frost the piece that is about to attack you; Aegis the piece that is attacked.</li><li>Haste wins material: attack two things, then take one with the second move.</li>
        <li>Captures pay Tempo back (Surge): trades fund your spells.</li><li>Keep a Counterspell set when the bot hasn't played a card for some turns: it is saving for a big one, which will fizzle.</li>
        <li>Don't step on squares the bot seems to want you to go to: that is where mines are.</li><li>In Conquest, battles are Spell Chess, and your lands give you extra cards and Tempo.</li></ul></section>
      <div class="cd-go"><button class="btn big primary" data-pane="play">Got it: to the table</button></div></div>`;
  }
  // first-time tips during your first card duels (Settings, Spell cards, Tips)
  function tip(id, text) {
    if (S.cardsTips === false) return;
    const cl = coll(); cl.tips = cl.tips || {};
    if (cl.tips[id]) return;
    cl.tips[id] = 1; saveColl(cl);
    const tray = $("#cardTray"); if (!tray) return;
    let el = $(".ct-tip", tray);
    if (!el) { el = document.createElement("div"); el.className = "ct-tip"; el.setAttribute("role", "status"); tray.appendChild(el); }
    el.innerHTML = `<b>Tip</b> ${esc(text)} <button aria-label="Close tip">×</button>`;
    el.hidden = false;
    el.querySelector("button").onclick = () => { el.hidden = true; };
    clearTimeout(tip.t); tip.t = setTimeout(() => { el.hidden = true; }, 9000);
  }

  // ---------------------------------------------------------------- Menu: Card duel
  const sheet = T.makeSheet("cardSheet", "Spell Chess", "wide cardsheet");
  let form = { level: S.level, color: "w", tc: "none", hand: S.cardsHand ?? 3, legend: S.cardsLegend !== false };
  let pane = coll().games ? "play" : "guide";          // play | deck | guide (the guide first, until a first card game)
  // a hero: picture and name; what it does is in the box under the row (the one you point at, else the one you picked)
  function heroCard(h, cl) {
    const H = HEROES[h], have = ownsHero(h, cl), on = (S.cardsHero || "wintermere") === h;
    return `<button class="cd-hero-card${on ? " on" : ""}${have ? "" : " locked"}" data-hero="${h}" style="--hc:${H.color}" aria-pressed="${on}" aria-label="${esc(`${H.name}, ${H.title}. ${H.passive} Ultimate, ${H.ult}: ${H.ultText}`)}">` +
      `<i class="hc-art"><svg viewBox="0 0 24 24">${H.art}</svg></i><b>${esc(H.name)}</b><small>${esc(H.title)}</small>` + (have ? "" : `<span class="hc-price">${H.price} shards</span>`) + `</button>`;
  }
  function heroDetail(h, cl) {
    const H = HEROES[h], have = ownsHero(h, cl), r = cl.heroStats && cl.heroStats[h];
    return `<p><b>Always</b><span>${esc(H.passive)}</span></p><p><b>${esc(H.ult)}</b><span>${esc(H.ultText)} Once a game, when charged.</span></p>` +
      (have ? (r && r.games ? `<p class="hc-rec">${esc(H.name)}: ${r.games} game${r.games === 1 ? "" : "s"}, ${r.wins} won.</p>` : "") : `<p class="hc-rec">Click to unlock ${esc(H.name)} for ${H.price} shards. You have ${cl.shards}.</p>`);
  }
  function openSheet() {
    const cl = coll();
    if (S.cardsHero && !ownsHero(S.cardsHero, cl)) S.cardsHero = "wintermere";
    const tabs = `<div class="seg cd-tabs"><button data-pane="play" class="${pane === "play" ? "on" : ""}">Play</button><button data-pane="deck" class="${pane === "deck" ? "on" : ""}">Deck and collection</button><button data-pane="guide" class="${pane === "guide" ? "on" : ""}">How to play</button></div>` +
      (collecting() ? `<span class="cd-shards" title="Shards: earned in every card game (a win 30, a draw 15, a loss 8). Spend them on new cards and heroes."><svg viewBox="0 0 24 24"><path d="M12 2.5 18 9l-6 12.5L6 9z"/><path d="M6 9h12M12 2.5 9.5 9 12 21.5 14.5 9z"/></svg>${cl.shards}</span>` : "");
    const was = sheet.wrap.hidden ? 0 : sheet.body.scrollTop;
    if (pane === "deck") { sheet.body.innerHTML = `<div class="cd-top">${tabs}</div>` + deckPane(cl); sheet.open(); sheet.body.scrollTop = was; return; }
    if (pane === "guide") { sheet.body.innerHTML = `<div class="cd-top">${tabs}</div>` + guidePane(); sheet.open(); sheet.body.scrollTop = 0; return; }
    const lv = T.LEVELS.map((L, i) => L && L.name && !L.hidden ? `<option value="${i}"${+form.level === i ? " selected" : ""}>${esc(L.name)}${L.rating ? ` · ${L.rating}` : ""}</option>` : "").join("");
    const seg = (k, opts) => `<div class="seg cd-seg" data-k="${k}">${opts.map(([v, l]) => `<button data-v="${v}" class="${String(form[k]) === String(v) ? "on" : ""}">${l}</button>`).join("")}</div>`;
    const mine = usingDeck() ? myDeck(cl) : null;
    sheet.body.innerHTML = `<div class="cd-top">${tabs}</div><div class="cd-play"><div class="cd-main">` +
      `<div class="cd-hero"><div class="cd-fan" aria-hidden="true">${["frost", "haste", "sabotage"].map((id, k) => cardHTML(id, " mini", `style="--k:${k}" tabindex="-1"`)).join("")}</div>` +
      `<div><p class="cd-lede">Chess with a hand of spell cards. Play one card a turn, before your move, and pay for it with Tempo.</p>` +
      `<p class="cd-sub">Freeze a piece, move twice, swap or teleport pieces, set a trap. The bot plays cards too. The rules engine checks every card, so the position is always legal.</p></div></div>` +
      (S.cardsHeroes !== false ? `<h4 class="cd-h">Your hero</h4><div class="cd-heroes">${HERO_IDS.map(h => heroCard(h, cl)).join("")}</div><div class="cd-hd" aria-live="polite">${heroDetail(S.cardsHero || "wintermere", cl)}</div>` : "") +
      questsHTML(cl) + `</div>` +
      `<div class="cd-side"><div class="cd-grid"><label><span>Opponent</span><select data-f="level">${lv}</select></label>` +
      `<label><span>You play</span>${seg("color", [["w", "White"], ["b", "Black"], ["r", "Random"]])}</label>` +
      `<label><span>Clock</span>${seg("tc", [["none", "None"], ["3+2", "3+2"], ["5+3", "5+3"], ["10+5", "10+5"]])}</label>` +
      `<label><span>Starting hand</span>${seg("hand", [[3, "3 cards"], [4, "4 cards"], [5, "5 cards"]])}</label>` +
      `<label><span>Legendary cards</span>${seg("legend", [[true, "In the deck"], [false, "Left out"]])}</label>` +
      `<label><span>How the bot plays its cards</span><div class="seg cd-seg" data-s="cardsBotSkill">${[["casual", "Casual"], ["clever", "Clever"], ["ruthless", "Ruthless"]].map(([v, l]) => `<button data-v="${v}" class="${(S.cardsBotSkill || "clever") === v ? "on" : ""}">${l}</button>`).join("")}</div></label></div>` +
      (mine ? `<div class="cd-decknote"><span>Your deck</span><div class="cd-mini">${mine.map(id => `<i style="--el:${EL[id] || "#9fb4d8"}" title="${esc(CARD[id].name)}"><svg viewBox="0 0 24 24">${ICON[id]}</svg></i>`).join("")}</div><button class="linkbtn" data-pane="deck">Change it</button></div>` : "") +
      `<div class="cd-go"><button class="btn big primary" data-a="go">Deal the cards</button></div></div></div>`;
    sheet.open(); sheet.body.scrollTop = was;
  }
  // point at a hero (or reach it with the keyboard) to read what it does
  const showHero = h => { const d = $(".cd-hd", sheet.body); if (d) d.innerHTML = heroDetail(h || S.cardsHero || "wintermere", coll()); };
  sheet.body.addEventListener("pointerover", e => { const b = e.target.closest("[data-hero]"); if (b) showHero(b.dataset.hero); });
  sheet.body.addEventListener("pointerout", e => { const b = e.target.closest("[data-hero]"); if (b && !b.contains(e.relatedTarget)) showHero(); });
  sheet.body.addEventListener("focusin", e => { const b = e.target.closest("[data-hero]"); if (b) showHero(b.dataset.hero); });
  function deckPane(cl) {
    const d = Array.isArray(cl.deck) ? cl.deck.filter(id => CARD[id] && owns(id, cl)) : autoDeck(cl), count = id => d.filter(x => x === id).length;
    const slots = Array.from({ length: DECK_SIZE }, (_, k) => d[k] ? cardHTML(d[k], " mini", `data-out="${k}" title="Take it out of the deck"`) : `<i class="cd-slot-empty"></i>`).join("");
    const all = Object.keys(CARD).map(id => {
      const have = owns(id, cl), n = count(id), full = n >= copiesMax(id);
      return `<div class="cd-col-card${have ? "" : " locked"}${full ? " full" : ""}">${cardHTML(id, " mini", `data-in="${id}" tabindex="${have ? 0 : -1}"`)}` +
        (have ? `<span class="cd-n">${n}/${copiesMax(id)}</span>` : `<button class="btn small" data-buy="${id}">Unlock · ${PRICE[CARD[id].rarity]}</button>`) + `</div>`;
    }).join("");
    return `<p class="cd-sub">Your deck is ${DECK_SIZE} cards: up to two of a card, one of a legendary. In Spell Chess (and in Conquest battles) you draw from it, shuffled, instead of from every card. ` +
      `${usingDeck() ? "" : "<b>Playing from your deck is off (Settings, Spell Chess).</b>"}</p>` +
      `<h4 class="cd-h">Your deck <small>${d.length}/${DECK_SIZE}${d.length < DECK_SIZE ? " · until all ten are filled you draw from a deck built for you" : ""}</small></h4><div class="cd-deck">${slots}</div>` +
      `<div class="cd-row"><button class="btn small" data-a="auto">Build one for me</button><button class="btn small" data-a="clear">Empty it</button></div>` +
      `<h4 class="cd-h">Collection <small>click a card to add it</small></h4><div class="cd-coll">${all}</div>` +
      `<p class="cd-sub">${cl.games} card game${cl.games === 1 ? "" : "s"} played, ${cl.wins} won.</p>`;
  }
  sheet.body.addEventListener("click", e => {
    const cl = coll();
    const tb = e.target.closest("[data-pane]");
    if (tb) { pane = tb.dataset.pane; openSheet(); return; }
    const hb = e.target.closest("[data-hero]");
    if (hb) {
      const h = hb.dataset.hero;
      if (!ownsHero(h, cl)) {
        if (cl.shards < HEROES[h].price) { T.toast(`${HEROES[h].name} costs ${HEROES[h].price} shards: you have ${cl.shards}. Card games earn them.`, 2600); return; }
        cl.shards -= HEROES[h].price; cl.heroes[h] = true; saveColl(cl); sfx("ultimate"); T.toast(`${HEROES[h].name} joins you.`, 2000);
      }
      S.cardsHero = h; T.save(); openSheet(); return;
    }
    const sk = e.target.closest('[data-s="cardsBotSkill"] button');
    if (sk) { S.cardsBotSkill = sk.dataset.v; T.save(); openSheet(); return; }
    const buy = e.target.closest("[data-buy]");
    if (buy) {
      const id = buy.dataset.buy, price = PRICE[CARD[id].rarity];
      if (cl.shards < price) { T.toast(`${CARD[id].name} costs ${price} shards: you have ${cl.shards}. Card games earn them.`, 2600); return; }
      cl.shards -= price; cl.owned[id] = true; saveColl(cl); sfx("knighting"); T.toast(`${CARD[id].name} unlocked.`, 1800); openSheet(); return;
    }
    const out = e.target.closest("[data-out]");
    if (out) { const d = (Array.isArray(cl.deck) ? cl.deck : autoDeck(cl)).slice(); d.splice(+out.dataset.out, 1); cl.deck = d; saveColl(cl); openSheet(); return; }
    const inn = e.target.closest("[data-in]");
    if (inn) {
      const id = inn.dataset.in, d = (Array.isArray(cl.deck) ? cl.deck : autoDeck(cl)).slice();
      if (!owns(id, cl)) return;
      if (d.length >= DECK_SIZE) { T.toast(`The deck is full (${DECK_SIZE}). Click a card in it to take it out first.`, 2200); return; }
      if (d.filter(x => x === id).length >= copiesMax(id)) { T.toast(CARD[id].rarity === "legendary" ? "One of each legendary." : "Two of a card at most.", 1800); return; }
      d.push(id); cl.deck = d; saveColl(cl); sfx("flip"); openSheet(); return;
    }
    const a = e.target.closest("[data-a]");
    if (a && a.dataset.a === "auto") { cl.deck = autoDeck(cl); saveColl(cl); openSheet(); return; }
    if (a && a.dataset.a === "clear") { cl.deck = []; saveColl(cl); openSheet(); return; }
    const b = e.target.closest(".cd-seg button");
    if (b && b.closest(".cd-seg").dataset.k) { const k = b.closest(".cd-seg").dataset.k, v = b.dataset.v; form[k] = v === "true" ? true : v === "false" ? false : isNaN(+v) || k === "tc" ? v : +v; openSheet(); return; }
    if (a && a.dataset.a === "go") {
      sheet.close();
      start({ level: +form.level, color: form.color, tc: form.tc, hand: +form.hand, legend: form.legend, hero: S.cardsHero });
    }
  });
  sheet.body.addEventListener("change", e => { if (e.target.dataset.f === "level") form.level = +e.target.value; });
  if (T.hub) T.hub.add({ order: 21, title: "Spell Chess", desc: "Chess with spell cards: freeze, shield, swap, haste, sabotage", open: () => { if (S.cardsOn === false) { T.toast("Spell cards are off (Settings, Spell Chess)", 2200); return; } openSheet(); },
    icon: '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="10" height="14" rx="1.6" transform="rotate(-10 8.5 12)"/><rect x="10.5" y="4" width="10" height="14" rx="1.6" transform="rotate(8 15.5 11)"/><path d="m15.6 8.6.9 2 2 .9-2 .9-.9 2-.9-2-2-.9 2-.9z"/></svg>',
    sub: () => (active() ? `In play · ${G.me.hand.length} cards, ${G.me.tempo} Tempo` : "") , hidden: () => S.cardsOn === false });

  T.cards = { start, active, CARD, ICON, cardHTML, state: () => G };
})();
