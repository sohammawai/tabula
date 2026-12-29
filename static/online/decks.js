/* The cards a player brings to the game: six from Spellbook's 26 (also in Hidden Hand and Sacrifice Chess), or six rituals (Ritual Chess).
   The builder (every card, six places, what the deck costs and what it lacks), the auto deck (each press another one that holds together),
   decks ready to play and decks of your own. The table of Draft Chess, where the cards are picked in turn. And how a card looks, for the
   whole page. The rules are the server's (engine/spells.py); what a card costs and says is in cardset.js (DECK, GAMES).

     PlayDecks.auto()              { name, line, cards }: a new deck with a plan, never one of the last few
     PlayDecks.judge(cards, v)     { avg, every, groups, heavy, cheap, help, clash, tone, words }: what can be said about a deck (v: the game it is for)
     PlayDecks.table()             the sixteen cards of a draft
     PlayDecks.weigh(left, mine, theirs)     what each card on the table is worth to a hand, the best first: [{ id, v, why }]
     PlayDecks.face(id, o)         the picture of a card
   In Node (tests/duel.js, tests/decks.test.js) only the first four are of use. */
(function (root, make) {
  "use strict";
  const node = typeof module !== "undefined" && module.exports; if (node && !root.TabulaCards) require("../cardset.js");
  const D = make(root.TabulaCards); if (node) module.exports = D; else root.PlayDecks = D;
})(typeof window !== "undefined" ? window : globalThis, function (T) {
  "use strict";
  const { CARD, ICON, EL, DECK, PLUS, GAMES } = T, SIZE = DECK.size, ALL = Object.keys(DECK.cost), RITES = GAMES.ritual.turns, cardOf = id => CARD[id] || PLUS[id];
  const GROUPS = { attack: ["haste", "blink", "swap", "banish", "sabotage", "knighting", "ascend", "rally"], defence: ["aegis", "phalanx", "frost", "blizzard", "ceasefire", "reinforce", "timewarp"],
    tricks: ["mine", "counter", "silence", "siphon", "mirror"], support: ["channel", "recall", "scry", "foresight", "spyglass", "hourglass"] };
  const GNAME = { attack: "Attack", defence: "Defence", tricks: "Tricks", support: "Support" }, groupOf = id => Object.keys(GROUPS).find(g => GROUPS[g].includes(id)) || (id === "bluff" ? "tricks" : "curse");
  const GICON = { attack: '<path d="M5 19 16.5 7.500M14 4.500l5.5 5.500M19.5 4.5 16 5l3 3zM5 15.5 8.5 19"/>', defence: '<path d="M12 3 19.5 6v5.500c0 4.7-3.1 8-7.5 9.5-4.4-1.5-7.5-4.8-7.5-9.500V6z"/>', tricks: '<path d="M4 6c5-1.5 11-1.5 16 0 0 7-3 13-8 13S4 13 4 6z"/><path d="M8 10.500c1-.8 2-.8 3 0M13 10.500c1-.8 2-.8 3 0M9.5 14.500c1.6 1 3.4 1 5 0"/>', support: '<path d="m12 3 2.4 6.600L21 12l-6.6 2.400L12 21l-2.4-6.600L3 12l6.6-2.400z"/>', curse: '<path d="M3 12c3-5 6-7 9-7s6 2 9 7c-3 5-6 7-9 7s-6-2-9-7z"/><circle cx="12" cy="12" r="2.8"/>' };
  const costOf = id => (id === "mirror" ? 5 : DECK.cost[id]);                          // (a Mirror costs what the copied card costs: about the middle)
  // (where a ritual does something else than the card)
  const RITE_TEXT = { timewarp: { text: "The board goes back to how it stood before your last move. Rituals that were broken since then come back too." } };
  /** The words of a card in Spellbook, where some cards do a little more than in Spell Chess. `v`: another game than Spellbook. */
  const words = (id, v) => { const c = cardOf(id); return { short: c.short, text: c.cure ? `${c.text} ${c.cure}` : c.text, ...(DECK.text[id] || {}), ...((v === "ritual" && RITE_TEXT[id]) || {}) }; };
  /** Cards that leave no trace on the board: in Hidden Hand any of them could be a Bluff. */
  const QUIET = ["counter", "mine", "aegis", "phalanx", "channel", "recall", "scry", "foresight", "spyglass"], quiet = cards => cards.filter(c => QUIET.includes(c)).length;

  // ================================================================ what makes a deck good
  /* Measured in thousands of games between bots with random decks (tests/duel.js). Every card alone is worth about the same for its cost.
     What makes a deck good is how it is put together: about 5 Tempo a card on average, one or two big ones and something for nothing or
     nearly nothing. Four big cards win less than half of their games, three cards for nothing only one in three. And some cards help each
     other, or get in each other's way: */
  const pairs = t => new Set(t.trim().split(/\s+/).map(p => p.split("+").sort().join("+")));
  const HELP = pairs("channel+haste channel+blink channel+timewarp channel+sabotage channel+banish channel+mine siphon+haste siphon+blink siphon+timewarp siphon+swap ascend+rally rally+reinforce banish+reinforce mine+reinforce mine+recall "
    + "haste+silence haste+phalanx blink+phalanx swap+phalanx mirror+phalanx counter+swap counter+knighting blink+mirror ascend+sabotage frost+mine silence+swap");
  const CLASH = pairs("channel+recall channel+phalanx channel+siphon channel+silence blink+haste haste+swap haste+timewarp blink+swap ascend+knighting counter+timewarp mine+timewarp banish+silence aegis+rally frost+haste");
  /** The pairs in a deck that help each other, or don't, the strongest first: [[a, b], ...]. */
  const among = (cards, set) => [...set].map(p => p.split("+")).filter(([a, b]) => cards.includes(a) && cards.includes(b));
  /** Why a pair is good, in a few words. */
  const why = ([a, b]) => { const N = id => CARD[id].name, pays = ["channel", "siphon"].find(c => c === a || c === b), other = pays === a ? b : a; return pays ? `${N(pays)} pays for ${N(other)}.` : `${N(a)} and ${N(b)} work well together.`; };
  const BIG = 7, SMALL = 3, NIL = 1;
  /** About how many turns pass between two cards: a move brings two Tempo and now and then a third, and a card rests before it is back. */
  const INCOME = DECK.turn + 0.35;
  /** The same for six rituals: how long they take, and what they can do. A side charges two at a time. */
  function judgeRites(cards) {
    const n = cards.length, t = cards.map(c => RITES[c]), avg = t.reduce((a, x) => a + x, 0) / (n || 1), groups = Object.fromEntries(Object.keys(GROUPS).map(g => [g, cards.filter(id => GROUPS[g].includes(id)).length])), fast = t.filter(x => x <= 2).length, slow = t.filter(x => x >= 4).length;
    const out = { avg, every: (avg + 0.6) / GAMES.ritual.most, groups, heavy: slow, cheap: fast, help: [], clash: [], tone: "good", words: "" }, say = (tone, words) => Object.assign(out, { tone, words });
    if (n < SIZE) { const m = SIZE - n; return say("open", m === SIZE ? "Pick six rituals, or press Auto deck." : `${m} more ritual${m === 1 ? "" : "s"}.`); }
    if (slow > 4 || avg > 3.7) return say("bad", "Slow: most of these need four turns or more, and the pieces that carry them will be hunted."); if (!slow) return say("warn", "Quick, but nothing big in it: add one that takes four turns or more.");
    if (!fast) return say("warn", "Nothing quick in it: a ritual that is ready after two turns helps when you are in trouble."); if (!groups.attack) return say("warn", "Nothing that attacks: you will have to win by chess alone."); if (!groups.defence) return say("warn", "Nothing that defends: the pieces that carry your rituals will need help.");
    return say("good", avg < 2.8 ? "Quick: something is ready almost every second turn." : avg < 3.3 ? "Balanced: quick rituals, and one or two worth waiting for." : "Patient: big rituals. Keep the pieces that carry them out of reach.");
  }
  const soundRites = c => { const j = judgeRites(c); return c.length === SIZE && new Set(c).size === SIZE && j.tone === "good" && j.avg >= 2.6 && j.avg <= 3.5 && j.cheap >= 1 && j.heavy >= 1 && j.heavy <= 3 && j.groups.attack >= 2 && j.groups.defence >= 1; };
  function judge(cards, v) {
    if (v === "ritual") return judgeRites(cards);
    const c = cards.map(costOf), n = c.length || 1, avg = c.reduce((a, x) => a + x, 0) / n, groups = Object.fromEntries(Object.keys(GROUPS).map(g => [g, cards.filter(id => GROUPS[g].includes(id)).length]));
    const heavy = c.filter(x => x >= BIG).length, cheap = c.filter(x => x <= SMALL).length, nil = c.filter(x => x <= NIL).length, every = Math.max((DECK.rest + 1) / n, avg / INCOME, 1), help = among(cards, HELP), clash = among(cards, CLASH), out = { avg, every, groups, heavy, cheap, nil, help, clash, tone: "good", words: "" };
    const say = (tone, words) => Object.assign(out, { tone, words }), N = id => CARD[id].name, q = v === "hidden" ? quiet(cards) : 9; if (cards.length < SIZE) { const m = SIZE - cards.length; return say("open", m === SIZE ? "Pick six cards, or press Auto deck." : `${m} more card${m === 1 ? "" : "s"}.`); }
    if (heavy > 3 || avg > 6.4) return say("bad", "Heavy: most of the time you couldn't pay for anything. Swap a big card for a cheap one."); if (nil > 2) return say("bad", "Too light: three cards that cost next to nothing leave too few that decide a game.");
    if (q < 2) return say("warn", `${q ? "Only one card" : "No card"} that leaves no trace on the board: they would see through every Bluff. Add an Aegis, a Mine or a Counterspell.`);
    if (!cheap && avg > 5.6) return say("warn", "Nothing cheap in it: a card for 3 Tempo or less helps when you need something at once."); if (avg < 3.9) return say("warn", "Light: there is always something to play, but little that decides a game.");
    if (!groups.attack) return say("warn", "Nothing that attacks: you will have to win by chess alone."); if (!groups.defence) return say("warn", "Nothing that defends: an attack on your king will be hard to stop."); if (!heavy) return say("warn", "No big card: add one for 7 Tempo or more that is worth saving for.");
    const pace = every < 1.75 ? "Quick: two cards every three turns." : every < 2.3 ? "Balanced: a card every second turn." : "Balanced, with big cards worth saving for."; if (clash.length > 1 && clash.length > help.length) return say("warn", clash[0].every(id => costOf(id) >= BIG) ? `${N(clash[0][0])} and ${N(clash[0][1])} are both expensive: you will rarely get to play both.` : `${N(clash[0][0])} and ${N(clash[0][1])} get in each other's way.`);
    return say("good", help.length ? `${pace} ${why(help[0])}` : pace);
  }
  /** Holds a deck together, whatever its plan: about 5 Tempo a card, one or two big ones, one or two cheap ones, something to attack and something to defend with. */
  function sound(cards) { const j = judge(cards); return cards.length === SIZE && new Set(cards).size === SIZE && j.tone === "good" && j.avg >= 4.3 && j.avg <= 5.7 && j.cheap >= 1 && j.cheap <= 2 && j.heavy >= 1 && j.heavy <= 2 && j.groups.support <= 2; }
  /** How good it promises to be, to choose between decks that all hold together. */
  const promise = cards => { const j = judge(cards); return j.help.length - 1.4 * j.clash.length - 1.5 * Math.abs(j.avg - 5); };

  // ================================================================ the auto deck: a plan, and cards that serve it
  const PLANS = [
    { name: "Lightning", core: ["haste"], like: ["channel", "siphon", "phalanx", "silence", "aegis", "sabotage", "reinforce", "counter", "mirror", "banish"], line: "Save up for Haste, then move twice when it hurts most." },
    { name: "Phantom", core: ["blink"], like: ["channel", "siphon", "phalanx", "mirror", "aegis", "frost", "sabotage", "counter", "reinforce"], line: "A piece appears where nobody was looking." },
    { name: "Deep freeze", core: ["frost", "blizzard"], like: ["swap", "siphon", "channel", "mine", "phalanx", "counter", "banish", "sabotage"], line: "Freeze the defenders, then take what they were guarding." },
    { name: "Fortress", core: ["ceasefire", "aegis"], like: ["phalanx", "reinforce", "mirror", "blink", "timewarp", "siphon", "mine", "counter"], line: "Hard to hurt. Their attack runs out, yours begins." },
    { name: "Booby traps", core: ["mine", "counter"], like: ["recall", "reinforce", "frost", "swap", "channel", "sabotage", "aegis", "knighting"], line: "They never know which step is safe." },
    { name: "Pawn storm", core: ["rally", "ascend"], like: ["reinforce", "sabotage", "channel", "siphon", "banish", "mine", "frost", "phalanx"], line: "Push the pawns together until one of them wears a crown." },
    { name: "Executioner", core: ["banish"], like: ["channel", "reinforce", "aegis", "frost", "sabotage", "blink", "siphon", "phalanx", "mirror"], line: "Their best knight or bishop simply leaves the board." },
    { name: "Attrition", core: ["sabotage", "reinforce"], like: ["channel", "banish", "mine", "rally", "siphon", "aegis", "ascend", "mirror"], line: "A pawn less for them, a pawn more for you, and then an endgame." },
    { name: "Pickpocket", core: ["siphon"], like: ["haste", "blink", "swap", "timewarp", "phalanx", "aegis", "counter", "mirror", "silence", "frost"], line: "Take their Tempo and spend it on something big." },
    { name: "Cavalry", core: ["knighting"], like: ["counter", "swap", "siphon", "channel", "frost", "reinforce", "aegis", "haste", "phalanx", "banish"], line: "Pawns in the middle turn into knights." },
    { name: "Second chances", core: ["timewarp"], like: ["channel", "siphon", "phalanx", "aegis", "sabotage", "frost", "reinforce", "mirror", "ceasefire"], line: "Try something bold. If it fails, it never happened." },
    { name: "Copycat", core: ["mirror"], like: ["phalanx", "blink", "counter", "siphon", "aegis", "swap", "sabotage", "frost", "channel", "banish"], line: "Whatever they bring, you have it too." },
  ];
  const RITE_PLANS = [
    { name: "Thunder rite", core: ["haste"], like: ["aegis", "frost", "sabotage", "ceasefire", "blizzard", "reinforce", "ascend"], line: "Five quiet turns, then two moves at once." },
    { name: "Moon walk", core: ["blink"], like: ["aegis", "frost", "sabotage", "ceasefire", "reinforce", "banish", "ascend"], line: "A piece disappears, and stands behind their lines." },
    { name: "Exorcism", core: ["banish"], like: ["aegis", "frost", "sabotage", "knighting", "ceasefire", "reinforce", "blizzard"], line: "Their best knight or bishop is sent away for good." },
    { name: "Crown rite", core: ["ascend", "rally"], like: ["reinforce", "aegis", "sabotage", "banish", "swap", "blink"], line: "Carry a pawn to the sixth rank and crown it there." },
    { name: "Midwinter", core: ["frost", "blizzard"], like: ["swap", "blink", "ceasefire", "sabotage", "banish", "haste"], line: "Freeze the defenders, then take what they were guarding." },
    { name: "Vigil", core: ["ceasefire", "aegis"], like: ["haste", "blink", "swap", "sabotage", "reinforce", "banish", "ascend"], line: "Guard the ones that wait, until the big one is ready." },
    { name: "Night riders", core: ["knighting"], like: ["aegis", "reinforce", "frost", "swap", "sabotage", "haste", "ceasefire"], line: "Pawns in the middle rise as knights." },
    { name: "Second dawn", core: ["timewarp"], like: ["aegis", "sabotage", "frost", "banish", "reinforce", "ascend", "knighting"], line: "Try something bold. If it fails, it never happened." },
    { name: "Changeling", core: ["swap"], like: ["frost", "blizzard", "aegis", "ascend", "sabotage", "reinforce"], line: "Two of your pieces trade places, and nothing is where it was." },
    { name: "Slow poison", core: ["sabotage", "reinforce"], like: ["ascend", "aegis", "banish", "rally", "frost", "blink"], line: "A pawn less for them, a pawn more for you." },
  ];
  const recent = [], recentRites = [], PEOPLE = ["foresight", "spyglass", "hourglass", "scry"], HARD = ["mirror", "recall", "counter", "timewarp"];
  /** Another deck each time: a plan that hasn't come up lately, its core, and the rest drawn from what goes with it; of several that hold
      together, the most promising. `level` 1 to 3: no tricky cards, for the weakest bots. `v`: the game it is for. */
  function auto(rnd = Math.random, { timed = false, level = 8, v = "deck", keep = v === "ritual" ? recentRites : recent } = {}) {
    const rite = v === "ritual", ALL_ = rite ? Object.keys(RITES) : ALL, price = rite ? id => RITES[id] : costOf, good = rite ? soundRites : c => sound(c) && (v !== "hidden" || quiet(c) >= 2), hope = rite ? c => -Math.abs(judgeRites(c).avg - 3) : promise;
    const last = keep.slice(-5), easy = level < 4, plans = (rite ? RITE_PLANS : PLANS).filter(p => !last.some(k => k.startsWith(p.name)) && !(easy && p.core.some(c => HARD.includes(c)))), draw = a => a.splice(rnd() * a.length | 0, 1)[0];
    const before = (last[last.length - 1] || ":").split(":")[1].split(","), had = new Set(keep.map(k => k.split(":")[1]));               // (at least half of the cards change, and no six come back under another name)
    for (let round = 0; round < 12; round++) {
      const p = plans[rnd() * plans.length | 0], found = [];
      for (let tries = 0; tries < 160 && found.length < 5; tries++) {
        const cards = p.core.slice(), like = p.like.slice(), rest = ALL_.filter(c => !PEOPLE.includes(c) && !cards.includes(c) && !like.includes(c));
        while (cards.length < SIZE) { const c = like.length && rnd() < 0.88 ? draw(like) : draw(rest); if (c && !cards.includes(c)) cards.push(c); }
        if (!good(cards) || (easy && cards.some(c => HARD.includes(c)))) continue; const six = cards.slice().sort().join(), key = p.name + ":" + six; if (!had.has(six) && cards.filter(c => before.includes(c)).length < 4 && !found.some(f => f.key === key)) found.push({ key, cards, v: hope(cards) });
      }
      if (!found.length) continue; const { key, cards } = found.sort((a, b) => b.v - a.v)[0];
      keep.push(key); if (keep.length > 36) keep.shift(); return { name: p.name, line: p.line, cards: cards.sort((a, b) => price(a) - price(b) || a.localeCompare(b)) };
    }
    const d = readyOf(v)[0]; return { ...d, cards: d.cards.slice() };
  }
  // decks to start with; the first is the easiest to play
  const READY = [
    { name: "First steps", line: "Every card says what it does. A good first deck.", cards: ["channel", "aegis", "sabotage", "reinforce", "banish", "haste"] },
    { name: "Royal guard", line: "Your king stays safe while the pieces do the work.", cards: ["phalanx", "aegis", "ceasefire", "mirror", "reinforce", "blink"] },
    { name: "Minelayer", line: "Traps on the squares they need.", cards: ["recall", "frost", "counter", "reinforce", "mine", "swap"] },
    { name: "Winter", line: "Nothing of theirs moves when it matters.", cards: ["phalanx", "frost", "siphon", "blizzard", "swap", "timewarp"] },
    { name: "Crown thief", line: "Walk a pawn to the sixth rank, and it is a queen.", cards: ["channel", "ascend", "sabotage", "rally", "reinforce", "mine"] },
    { name: "Headhunter", line: "Save up, then take a piece off the board.", cards: ["channel", "frost", "sabotage", "reinforce", "banish", "blink"] },
  ];
  const READY_HIDDEN = [
    { name: "Poker face", line: "Half of these leave no trace. Which one was it?", cards: ["channel", "aegis", "counter", "sabotage", "mine", "haste"] },
    { name: "Smoke", line: "They hear a card and see nothing. Let them guess.", cards: ["phalanx", "channel", "aegis", "reinforce", "banish", "blink"] },
  ];
  const READY_RITES = [
    { name: "First rites", line: "Every ritual says what it does. A good first deck.", cards: ["aegis", "ascend", "sabotage", "reinforce", "banish", "haste"] },
    { name: "Winter court", line: "Nothing of theirs moves when it matters.", cards: ["frost", "ceasefire", "blizzard", "sabotage", "swap", "blink"] },
    { name: "Procession", line: "The pawns march, and some of them arrive as something else.", cards: ["aegis", "ascend", "rally", "reinforce", "knighting", "haste"] },
    { name: "Vanishing act", line: "Pieces come and go. Mostly theirs go.", cards: ["aegis", "frost", "sabotage", "blink", "swap", "banish"] },
    { name: "Second sight", line: "Dare something. You can always take it back.", cards: ["aegis", "ceasefire", "sabotage", "knighting", "banish", "timewarp"] },
  ];
  /** The decks that are ready to play in this game. */
  const readyOf = v => (v === "ritual" ? READY_RITES : v === "hidden" ? [...READY_HIDDEN, ...READY.filter(d => quiet(d.cards) >= 2)] : READY);

  // ================================================================ Draft Chess: which card to take
  /* What a card adds to a hand, in hundredths of a win. EDGE: how much more often than average a deck with this card wins at its cost (measured,
     tests/duel.js). The rest is how decks hold together, measured in the same games: cards that help each other, or get in each other's way,
     too many big ones or too many that do little, and what the hand still lacks (the more urgent, the fewer picks are left). */
  const EDGE = { mirror: 3.5, channel: 3.4, haste: 2.4, reinforce: 2.1, frost: 2, timewarp: 1.6, siphon: 1.3, aegis: 1.3, blink: 0.4, silence: 0.3, sabotage: 0.1, recall: -0.2, swap: -0.3, rally: -0.3, banish: -0.6, phalanx: -1, ascend: -1.3, knighting: -1.4, ceasefire: -1.6, mine: -1.7, counter: -1.8, blizzard: -1.8,
    foresight: -2, spyglass: -2, scry: -1.5, hourglass: -2 };
  function adds(id, hand, bot) {
    const c = costOf(id), all = [...hand, id], many = f => all.filter(f).length, none = f => !hand.some(f), late = hand.length / (SIZE - 1), parts = [[EDGE[id] || 0, (EDGE[id] || 0) < 0 ? "it does a little less than others at its price" : "it is strong for its price"]], add = (v, why) => parts.push([v, why]);
    for (const h of hand) { const k = [h, id].sort().join("+"), p = ["channel", "siphon"].find(x => x === id || x === h); if (HELP.has(k)) add(2.4, p === id ? `it pays for your ${CARD[h].name}` : p ? `your ${CARD[h].name} pays for it` : `it goes well with ${CARD[h].name}`); if (CLASH.has(k)) add(-2.4, `it gets in the way of ${CARD[h].name}`); }
    if (c <= SMALL && none(x => costOf(x) <= SMALL)) add(0.8 + 4 * late, "you have nothing cheap yet"); if (c >= BIG && none(x => costOf(x) >= BIG)) add(0.8 + 4 * late, "you still need a big card to save for");
    if (GROUPS.attack.includes(id) && none(x => GROUPS.attack.includes(x))) add(0.8 + 4 * late, "you have nothing that attacks yet"); if (GROUPS.defence.includes(id) && none(x => GROUPS.defence.includes(x))) add(0.5 + 3.5 * late, "you have nothing that defends yet");
    const big = many(x => costOf(x) >= BIG), nil = many(x => costOf(x) <= NIL), small = many(x => costOf(x) <= SMALL);
    if (c >= BIG && big > 2) add(big > 3 ? -7 : -2, "you have enough big cards"); if (c <= NIL && nil > 2) add(-8, "you have enough cards that cost nothing"); else if (c <= SMALL && small > 2) add(-2, "you have enough cheap cards");
    if (bot && PEOPLE.includes(id)) add(-14, ""); return { v: parts.reduce((a, p) => a + p[0], 0), why: parts.sort((a, b) => b[0] - a[0])[0], not: parts[parts.length - 1][0] < 0 ? parts[parts.length - 1] : [0, ""] };
  }
  /** What each card that is left would be worth to this side: what it adds to its hand, and what the other side would miss. `bot`: some cards only help people. */
  function weigh(left, mine, theirs, { bot = false } = {}) {
    const them = theirs.length < SIZE ? left.map(id => adds(id, theirs, bot).v) : null, top = them ? them.slice().sort((a, b) => b - a) : [];
    return left.map((id, i) => { const a = adds(id, mine, bot), gone = them ? 0.5 * Math.max(0, them[i] - (them[i] === top[0] ? top[1] ?? top[0] : top[0])) : 0; return { id, v: a.v + gone, why: gone > a.why[0] ? "they need it more than anything else" : a.why[0] > 0.7 ? a.why[1] : "it fits best", not: a.not[0] < -1.5 ? a.not[1] : "" }; }).sort((a, b) => b.v - a.v);
  }
  /** A bot's pick: the best one at the highest level, now and then something else below it. */
  function pick(left, mine, theirs, rnd = Math.random, level = 8) { const off = [0, 11, 8, 6, 4.5, 3, 2, 1.2, 0.5][level]; return weigh(left, mine, theirs, { bot: true }).map(x => [x.v + (rnd() + rnd() - 1) * off, x.id]).sort((a, b) => b[0] - a[0])[0][1]; }
  /** The sixteen cards for a table: cheap ones, middling ones and dear ones, as the referee deals them. */
  function table(rnd = Math.random, { timed = true } = {}) {
    const out = []; let low = -1; for (const [top, n] of GAMES.draft.shape) { const band = ALL.filter(c => costOf(c) > low && costOf(c) <= top && (c !== "hourglass" || timed)); for (let i = 0; i < n; i++) out.push(band.splice(rnd() * band.length | 0, 1)[0]); low = top; }
    return out.sort((a, b) => costOf(a) - costOf(b) || (a < b ? -1 : 1));
  }

  // ================================================================ how a card looks
  const svg = id => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[id] || ICON.counter}</svg>`, esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const gsvg = g => `<svg viewBox="0 0 24 24" aria-hidden="true">${GICON[g]}</svg>`;
  const KIND = { ...GNAME, curse: "Curse" };
  /** o: cost (a number or a sign), turns (the turns a ritual charges, in place of a cost), words (its text below the name: "short" or "text"), say (other words),
      rest (turns until it is back), of (how many turns that is in all), cls, count (a pile), times (how often it works: an offering), charge (a ritual: turns until it
      is ready), on (the square of the piece that carries it), lies (the square of a curse), v (the game: some words differ) */
  function face(id, o = {}) {
    const c = cardOf(id), g = groupOf(id), t = o.say || (o.words ? words(id, o.v)[o.words] : ""), name = c.name;
    return `<span class="cf g-${g} ${t ? "worded" : ""} ${o.cls || ""}" style="--el:${EL[id]}"><span class="cf-in"><i class="cf-art">${svg(id)}</i><b class="cf-name ${name.length > 12 ? "long" : ""}">${name}</b>${t ? `<small class="cf-text">${esc(t)}</small>` : ""}<i class="cf-shine"></i></span>${o.cost === undefined || o.cost === null ? "" : `<em class="cf-cost">${o.cost}</em>`}${o.turns ? `<em class="cf-cost turns">${o.turns}</em>` : ""}${o.count > 1 ? `<em class="cf-count">${o.count}</em>` : ""}${o.times ? `<em class="cf-count times">\u00d7${o.times}</em>` : ""}<i class="cf-kind" title="${KIND[g]}">${gsvg(g)}</i>${o.rest ? `<span class="cf-rest" style="--p:${o.rest / (o.of || DECK.rest)}"><b>${o.rest}</b></span>` : ""}${o.charge ? `<span class="cf-rest charge" style="--p:${Math.max(0, 1 - o.charge / o.of)}"><b>${o.charge}</b></span>` : ""}${o.on || o.lies ? `<small class="cf-at">${o.on || o.lies}</small>` : ""}</span>`;
  }
  /** A card from behind, in the pattern chosen in the settings. */
  const BACKS = { weave: "Weave", rook: "Rook", star: "Star map", sun: "Sunburst", ruby: "Ruby", ivory: "Ivory" };
  const back = (cls = "") => `<span class="cb ${cls}"><i></i></span>`;
  const sign = id => (id === "mirror" ? "=" : DECK.cost[id]);

  // ================================================================ the two kinds of decks
  /* What the builder works with: cards that cost Tempo (Spellbook, Hidden Hand, Sacrifice Chess), or rituals that take turns to charge. Each
     kind has its own last deck and its own saved ones. */
  const BOOKS = {
    deck: { ids: ALL, price: costOf, last: "lastDeck", mine: "myDecks", bars: [[0, 1], [2, 3], [4, 5], [6, 7], [8, 10]], avg: "average cost", one: "card", many: "cards", face: id => ({ cost: sign(id) }), says: id => (id === "mirror" ? "costs what it copies" : `${DECK.cost[id]} Tempo`) },
    ritual: { ids: Object.keys(RITES), price: id => RITES[id], last: "lastRites", mine: "myRites", bars: [[2, 2], [3, 3], [4, 4], [5, 6]], avg: "average turns", one: "ritual", many: "rituals", face: id => ({ turns: RITES[id] }), says: id => `charges for ${RITES[id]} turns` },
  };
  const bookOf = v => (v === "ritual" ? BOOKS.ritual : BOOKS.deck);
  /** The games for which you bring six cards of your own. */
  const BRINGS = ["deck", "hidden", "altar", "ritual"];

  // ================================================================ the builder
  let X = null, B = null;                                  // what online.js lends; the builder that is open: { room, cards, name, line, group, sort, find, el }
  const $ = (q, r = B && B.el) => r.querySelector(q), $$ = (q, r = B && B.el) => Array.from(r.querySelectorAll(q));
  const valid = (c, v) => Array.isArray(c) && c.length === SIZE && new Set(c).size === SIZE && c.every(id => bookOf(v).ids.includes(id));
  const mine = v => (Array.isArray(X.S[bookOf(v).mine]) ? X.S[bookOf(v).mine] : []).filter(d => d && valid(d.cards, v)).slice(0, 12).map(d => ({ name: String(d.name || "My deck").slice(0, 24), cards: d.cards.slice() }));
  const last = v => { const d = X.S[bookOf(v).last]; return d && valid(d.cards, v) ? { name: String(d.name || ""), line: String(d.line || ""), cards: d.cards.slice() } : null; };
  const keepLast = d => { X.S[bookOf(d.v).last] = { name: d.name || "", line: d.line || "", cards: d.cards.slice() }; X.save(); };
  const motion = () => (X.S.calm ? 0 : +X.S.cardAnim);

  /** Six small pictures in a row. */
  const strip = cards => `<span class="strip">${cards.filter(id => id !== "bluff").map(id => `<i style="--el:${EL[id]}" title="${cardOf(id).name}">${svg(id)}</i>`).join("")}</span>`;
  const avgOf = (cards, v) => (cards.length ? (cards.reduce((a, id) => a + bookOf(v).price(id), 0) / cards.length).toFixed(1) : "0");

  /** `room`: the state of the game it is for, or null to look after your decks from the lobby; `v`: the game then. */
  function open(room, done, v = room ? room.variant : "deck") {
    if (B) return; const K = bookOf(v), first = readyOf(v)[0], d = last(v) || { name: first.name, line: first.line, cards: first.cards.slice() }, el = document.createElement("div"), kinds = Object.entries(GNAME).filter(([g]) => GROUPS[g].some(id => K.ids.includes(id)));
    B = { room, done, el, v, cards: d.cards, name: d.name, line: d.line, group: "all", sort: X.S.deckSort || "cost", find: "", tab: "ready", sent: false }; const timed = room ? !!room.clock : true; if (!timed) B.cards = B.cards.filter(c => c !== "hourglass");
    el.className = `db ${v}`; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", `Choose your six ${K.many}`); document.body.appendChild(el); document.body.classList.add("building");
    el.innerHTML = `<header class="db-top"><div><h2>${room ? `Choose your six ${K.many}` : v === "ritual" ? "Your rituals" : "Your decks"}</h2><p id="dbSub"></p></div><div id="dbFoe"></div></header>
      <div class="db-main"><section class="db-pool"><div class="db-bar"><div class="chips" id="dbGroups">${[["all", "All"], ...kinds].map(([k, n]) => `<button class="chip" data-g="${k}">${k === "all" ? "" : gsvg(k)}${n}</button>`).join("")}</div><button class="chip" data-db="sort" title="Another order"></button><input class="field" id="dbFind" placeholder="Search" aria-label="Search the cards" autocomplete="off" spellcheck="false"></div><div class="db-grid" id="dbGrid"></div></section>
      <aside class="db-deck"><div class="db-name"><b id="dbName"></b><small id="dbLine"></small></div><div class="db-slots" id="dbSlots"></div>${v === "hidden" ? `<div class="db-extra" data-card="bluff">${face("bluff")}<p><b>And a Bluff</b>It comes along as a seventh card: they hear that you played something, and nothing happens.</p></div>` : ""}<div class="db-stats" id="dbStats"></div>
        <div class="db-acts"><button class="btn auto" data-db="auto"><svg viewBox="0 0 24 24"><path d="m12 3 1.9 5.100L19 10l-5.1 1.900L12 17l-1.9-5.100L5 10l5.1-1.900zM19 15l.8 2.200L22 18l-2.2.8L19 21l-.8-2.200L16 18l2.2-.8z"/></svg>Auto deck</button><button class="btn" data-db="save">Save</button><button class="btn" data-db="clear">Clear</button></div>
        <div class="db-lists"><div class="tabs" id="dbTabs"><button data-l="ready">Ready to play</button><button data-l="mine">Your own</button></div><div id="dbList"></div></div></aside></div>
      <footer class="db-foot"><button class="btn big" data-db="leave">${room ? "Leave" : "Back"}</button><p id="dbSay"></p><button class="btn gold big" data-db="ready"></button></footer>`;
    el.addEventListener("click", click); el.addEventListener("pointerover", hover); el.addEventListener("pointerout", e => { if (e.target.closest("[data-card]")) peek(null); }); el.addEventListener("contextmenu", e => { if (e.target.closest("[data-card]")) e.preventDefault(); }); holdable(el);
    $("#dbFind").oninput = e => { B.find = e.target.value.trim().toLowerCase(); grid(); }; addEventListener("keydown", keys, true); grid(); paint(); state(room); if (motion()) el.animate([{ opacity: 0, transform: "translateY(18px)" }, { opacity: 1, transform: "none" }], { duration: 260 * motion(), easing: "cubic-bezier(.2,.8,.2,1)" });
    const r = $('[data-db="ready"]'); if (r && matchMedia("(hover: hover)").matches) r.focus({ preventScroll: true });
  }
  function close() { if (!B) return; const b = B; B = null; peek(null); removeEventListener("keydown", keys, true); document.body.classList.remove("building"); if (motion()) { b.el.style.pointerEvents = "none"; b.el.animate([{ opacity: 1 }, { opacity: 0, transform: "translateY(10px)" }], { duration: 180 * motion(), easing: "ease-in" }).onfinish = () => b.el.remove(); } else b.el.remove(); if (b.done) b.done(); }

  /** What the other side is doing, and whether we may start. */
  function state(st) {
    if (!B) return; B.room = st; const f = $("#dbFoe"), sub = $("#dbSub"), go = $('[data-db="ready"]'); go.textContent = st ? "Ready" : "Use this deck"; if (!st) { sub.textContent = B.v === "ritual" ? "Six rituals for Ritual Chess. Those you leave here are the ones you start the next game with." : "Six cards for Spellbook, Hidden Hand and Sacrifice Chess. The deck you leave here is the one you start the next game with."; f.innerHTML = ""; return; }
    const o = st.you === "w" ? "b" : "w", p = st.players[o], here = p.bot || p.joined, chosen = !st.spell.waits.includes(o); if (p.bot) foeSays(); else sub.textContent = "You both choose in secret. The game starts when both are ready.";
    f.className = "db-foe " + (here && (chosen || p.bot) ? "is" : ""); f.innerHTML = `${p.bot ? "" : `<i></i>`}<span>${p.bot ? `Against level ${st.level}` : !here ? "Your friend isn't here yet" : chosen ? `${esc(p.name)} is ready` : `${esc(p.name)} is choosing`}</span>${here ? "" : '<button class="btn small" data-db="link">Show the link</button>'}`;
  }
  /** Spellbook against a bot: it brings the very cards you bring (Settings, Cards: "The bot brings your cards"). */
  const twin = () => B.v === "deck" && X.S.botSame;
  function foeSays() {
    const sub = $("#dbSub"), st = B.room; if (!sub || !st || !st.players[st.you === "w" ? "b" : "w"].bot) return; const idle = B.cards.filter(c => PEOPLE.includes(c)).map(c => CARD[c].name);
    sub.textContent = !twin() ? "The bot brings its own six. You see them when the game is over." : `The bot brings the same six cards as you.${idle.length ? ` It can't use ${idle.length > 1 ? idle.slice(0, -1).join(", ") + " or " : ""}${idle[idle.length - 1]}.` : ""}`;
  }
  function grid() {
    const q = B.find, K = bookOf(B.v), list = K.ids.filter(id => (B.group === "all" || GROUPS[B.group].includes(id)) && (!q || (CARD[id].name + " " + words(id, B.v).text + " " + GNAME[groupOf(id)]).toLowerCase().includes(q))).sort((a, b) => (B.sort === "cost" ? K.price(a) - K.price(b) : 0) || CARD[a].name.localeCompare(CARD[b].name));
    $("#dbGrid").innerHTML = list.map(id => { const off = id === "hourglass" && B.room && !B.room.clock; return `<button class="db-card" data-card="${id}" ${off ? "disabled" : ""} aria-label="${CARD[id].name}, ${K.says(id)}. ${esc(words(id, B.v).text)}">${face(id, { ...K.face(id), v: B.v, words: "short", say: off ? "Needs a game with a clock." : "" })}<i class="db-in"><svg viewBox="0 0 24 24"><path d="m5 13 4.5 4.500L19 7"/></svg></i></button>`; }).join("") || '<p class="db-none">No card like that.</p>'; chosen();
    $$("#dbGroups .chip").forEach(b => b.classList.toggle("on", b.dataset.g === B.group)); $('[data-db="sort"]').textContent = B.sort !== "cost" ? "By name" : B.v === "ritual" ? "By turns" : "By cost";
  }
  const chosen = () => $$("#dbGrid [data-card]").forEach(b => { const on = B.cards.includes(b.dataset.card); b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
  function paint(flip) {
    const j = judge(B.cards, B.v), K = bookOf(B.v), COST_BARS = K.bars, costOf = K.price; $("#dbName").textContent = B.name || "Your deck"; $("#dbLine").textContent = B.line || ""; chosen(); foeSays();
    $("#dbSlots").innerHTML = Array.from({ length: SIZE }, (_, i) => { const id = B.cards[i]; return id ? `<button class="db-slot" data-out="${id}" data-card="${id}" aria-label="Take ${CARD[id].name} out">${face(id, K.face(id))}</button>` : '<span class="db-slot empty"><i></i></span>'; }).join("");
    const most = Math.max(2, ...COST_BARS.map(([a, b]) => B.cards.filter(id => costOf(id) >= a && costOf(id) <= b).length)), bars = COST_BARS.map(([a, b]) => { const n = B.cards.filter(id => costOf(id) >= a && costOf(id) <= b).length; return `<i title="${n} ${n === 1 ? K.one : K.many} ${a === b ? `with ${a} turns` : `${B.v === "ritual" ? "with" : "for"} ${a} to ${b} ${B.v === "ritual" ? "turns" : "Tempo"}`}"><b style="--h:${n / most}"></b><small>${a === b ? a : `${a}\u2013${b}`}</small></i>`; }).join("");
    $("#dbStats").innerHTML = `<div class="db-avg"><b>${B.cards.length ? j.avg.toFixed(1) : "\u2013"}</b><small>${K.avg}</small></div><div class="db-curve" role="img" aria-label="${B.v === "ritual" ? "How many rituals take how long" : "How many cards cost how much"}">${bars}</div><div class="db-groups">${Object.keys(GROUPS).filter(g => GROUPS[g].some(id => K.ids.includes(id))).map(g => `<span class="g-${g} ${j.groups[g] ? "" : "none"}" title="${GNAME[g]}: ${j.groups[g]}">${gsvg(g)}<b>${j.groups[g]}</b></span>`).join("")}</div>`;
    const s = $("#dbSay"); s.textContent = j.words; s.className = j.tone; $('[data-db="ready"]').disabled = B.cards.length !== SIZE; $('[data-db="save"]').disabled = B.cards.length !== SIZE; lists();
    if (flip && motion()) $$(".db-slot").forEach((e, i) => e.animate([{ transform: "rotateY(90deg) scale(.9)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 300 * motion(), delay: i * 45 * motion(), easing: "cubic-bezier(.2,.9,.3,1.1)", fill: "backwards" }));
  }
  function lists() {
    const own = mine(B.v), key = B.cards.slice().sort().join(), row = (d, i, w) => `<div class="db-row ${d.cards.slice().sort().join() === key ? "on" : ""}"><button data-load="${w}${i}"><b>${esc(d.name)}</b>${strip(d.cards)}<em title="${B.v === "ritual" ? "Turns on average" : "Average cost"}">${avgOf(d.cards, B.v)}</em></button>${w === "m" ? `<button class="x" data-del="${i}" aria-label="Delete ${esc(d.name)}" title="Delete">\u00d7</button>` : ""}</div>`;
    $("#dbList").innerHTML = B.tab === "ready" ? readyOf(B.v).map((d, i) => row(d, i, "r")).join("") : own.map((d, i) => row(d, i, "m")).join("") || '<p class="db-none">Decks you save appear here, on every device you sign in on.</p>'; $$("#dbTabs button").forEach(b => b.classList.toggle("on", b.dataset.l === B.tab));
  }

  /** A card flies from the collection to its place in the deck. */
  function fly(from, id) { if (!motion() || !from) return; const slot = $(`.db-slot[data-out="${id}"]`), a = from.getBoundingClientRect(); if (!slot || !a.width) return; const b = slot.getBoundingClientRect(); slot.animate([{ transform: `translate(${a.left - b.left}px, ${a.top - b.top}px) scale(${a.width / b.width})`, transformOrigin: "0 0", zIndex: 5 }, { transform: "none", transformOrigin: "0 0", zIndex: 5 }], { duration: 320 * motion(), easing: "cubic-bezier(.2,.8,.2,1)" }); }
  function toggle(id, from) {
    if (B.cards.includes(id)) { B.cards = B.cards.filter(c => c !== id); X.snd("move"); } else if (B.cards.length >= SIZE) { X.toast("Your deck is full: take a card out first.", 1800); X.snd("no"); const d = $("#dbSlots"); if (motion()) d.animate([{ transform: "none" }, { transform: "translateX(-5px)" }, { transform: "translateX(5px)" }, { transform: "none" }], 180); return; } else { B.cards = [...B.cards, id]; X.snd("drop"); }
    B.name = ""; B.line = ""; paint(); if (B.cards.includes(id)) fly(from, id);
  }
  function load(d, flip = true) { B.cards = d.cards.filter(c => c !== "hourglass" || !B.room || B.room.clock); B.name = d.name; B.line = d.line || ""; paint(flip); }
  function click(e) {
    const c = e.target.closest("[data-card]"), g = e.target.closest("[data-g]"), a = e.target.closest("[data-db]"), l = e.target.closest("[data-load]"), t = e.target.closest("[data-l]"), x = e.target.closest("[data-del]"); if (held) { held = false; return; }
    if (c) { if (c.dataset.card === "bluff") return; peek(null); toggle(c.dataset.card, c.dataset.out ? null : c); return; } if (g) { B.group = g.dataset.g; grid(); $("#dbGrid").scrollTop = 0; return; } if (t) { B.tab = t.dataset.l; lists(); return; }
    if (x) { const own = mine(B.v), d = own.splice(+x.dataset.del, 1)[0]; X.S[bookOf(B.v).mine] = own; X.save(); lists(); X.toast(`${d.name} deleted.`); return; }
    if (l) { const k = l.dataset.load, d = k[0] === "r" ? readyOf(B.v)[+k.slice(1)] : mine(B.v)[+k.slice(1)]; if (d) { load(d); X.snd("drop"); } return; } if (!a) return; const w = a.dataset.db;
    if (w === "auto") { load(auto(Math.random, { v: B.v, timed: !!(B.room && B.room.clock) })); X.snd("spell"); } else if (w === "clear") { B.cards = []; B.name = B.line = ""; paint(); X.snd("move"); } else if (w === "sort") { B.sort = X.S.deckSort = B.sort === "cost" ? "name" : "cost"; X.save(); grid(); } else if (w === "save") name(); else if (w === "leave") leave(); else if (w === "link") { B.done = null; close(); X.link(); } else if (w === "ready") ready();
  }
  function name() {
    const s = X.sheet(`<h3>Save this deck</h3>${strip(B.cards)}<input class="field" id="dkName" maxlength="24" value="${esc(B.name || "My deck")}" aria-label="Name of the deck"><div class="row end"><button class="btn" data-close>Cancel</button><button class="btn gold" data-ok>Save</button></div>`, "small"), i = s.box.querySelector("#dkName"); i.select();
    const go = () => { const n = i.value.trim() || "My deck", own = mine(B.v).filter(d => d.name !== n); own.unshift({ name: n, cards: B.cards.slice() }); X.S[bookOf(B.v).mine] = own.slice(0, 12); X.save(); s.close(); B.name = n; B.line = ""; B.tab = "mine"; paint(); X.toast(`${n} saved.`); }; s.box.querySelector("[data-ok]").onclick = go; i.onkeydown = e => { if (e.key === "Enter") go(); };
  }
  function ready() {
    if (B.cards.length !== SIZE || B.sent) return; keepLast(B); if (!B.room) { X.toast("This deck comes along to your next game."); close(); return; } const st = B.room, bot = st.players[st.you === "w" ? "b" : "w"].bot;
    if (X.send({ type: "deck", cards: B.cards, ...(bot ? { bot: twin() ? B.cards.slice() : rival(st) } : {}) })) { B.sent = true; X.snd("start"); $('[data-db="ready"]').disabled = true; setTimeout(() => { if (B) { B.sent = false; paint(); } }, 4000); }
  }
  /** The bot's own deck: drawn without a look at yours, but never the very same six. */
  function rival(st) { let d; for (let k = 0; k < 9; k++) { d = auto(Math.random, { v: B.v, level: st.level, keep: foes }).cards; if (d.some(c => !B.cards.includes(c))) break; } return d; }
  const foes = [];                                         // (the bots' last decks: another plan every game)
  async function leave() { if (!B.room) { if (B.cards.length === SIZE) keepLast(B); close(); return; } if (await X.ask("Leave this game?", "It hasn't begun yet, so nobody loses.", "Leave", "Stay")) { X.send({ type: "resign" }); X.go("/play"); } }
  function keys(e) { if (!B || document.querySelector(".veil") || /INPUT/.test(document.activeElement.tagName) && e.key !== "Escape") return; if (e.key === "Escape") { if (B.room) return; leave(); } else if (e.key === "Enter" && !/BUTTON|A/.test(document.activeElement.tagName)) ready(); else if (e.key.toLowerCase() === "a" && !e.ctrlKey && !e.metaKey) $('[data-db="auto"]').click(); else return; e.preventDefault(); e.stopPropagation(); }

  // ================================================================ a card in full size, beside the one you point at (or hold, on a phone)
  let P = null, wait = 0, held = false, press = 0;
  function peek(at, id, o = {}) {
    clearTimeout(wait); if (!at) { if (P) { P.remove(); P = null; } return; } if (!X.S.cardPeek) return; if (P && P.dataset.id === id && P.at === at) return;
    if (P) P.remove(); P = document.createElement("div"); P.className = "peek"; P.dataset.id = id; P.at = at; P.innerHTML = face(id, { ...(o.turns ? { turns: o.turns } : { cost: o.cost === undefined ? (PLUS[id] ? null : sign(id)) : o.cost }), words: "text", say: o.say }) + (o.note ? `<p>${esc(o.note)}</p>` : ""); document.body.appendChild(P);
    const r = at.getBoundingClientRect(), w = P.offsetWidth, h = P.offsetHeight, left = r.left - w - 14 > 8 ? r.left - w - 14 : r.right + 14 + w < innerWidth - 8 ? r.right + 14 : Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)), side = left + w <= r.left || left >= r.right;
    P.style.left = left + "px"; P.style.top = (side ? Math.max(8, Math.min(innerHeight - h - 8, r.top + r.height / 2 - h / 2)) : r.top - h - 12 > 8 ? r.top - h - 12 : Math.min(innerHeight - h - 8, r.bottom + 12)) + "px"; if (motion()) P.animate([{ opacity: 0, transform: "scale(.92)" }, { opacity: 1, transform: "none" }], { duration: 140 * motion(), easing: "ease-out" });
  }
  function hover(e) { const c = e.target.closest("[data-card]"); if (!c || e.pointerType === "touch") return; clearTimeout(wait); wait = setTimeout(() => { if (c.isConnected) full(c); }, P ? 60 : 380); }
  /** A card of the builder in full size. */
  const full = c => { const id = c.dataset.card, rite = B && B.v === "ritual"; peek(c, id, { ...(rite ? { turns: RITES[id], say: words(id, "ritual").text } : {}) }); };
  /** Holding a card on a phone shows it in full size; letting go puts it away, and the tap doesn't count. */
  function holdable(el, look = full) {
    el.addEventListener("pointerdown", e => { const c = e.target.closest("[data-card]"); held = false; clearTimeout(press); if (!c || e.pointerType !== "touch") return; const x = e.clientX, y = e.clientY; press = setTimeout(() => { held = true; look(c); if (navigator.vibrate) navigator.vibrate(8); }, 340); const mv = m => { if (Math.hypot(m.clientX - x, m.clientY - y) > 9) end(); }, end = () => { clearTimeout(press); peek(null); removeEventListener("pointermove", mv); removeEventListener("pointerup", end); removeEventListener("pointercancel", end); }; addEventListener("pointermove", mv); addEventListener("pointerup", end); addEventListener("pointercancel", end); });
  }

  // ================================================================ in a room
  /** Called with every state of a game with decks: the builder is open while it is our turn to choose. `asked`: the player opened it. */
  let wanted = false;
  function sync(st, asked) {
    if (st.variant === "draft") { draft(st); return; } if (!BRINGS.includes(st.variant)) return;                 // (a first curse is laid on the board: spells.js)
    if (asked) wanted = true; const mustChoose = st.spell && st.spell.waits && st.spell.waits.includes(st.you) && !st.result; if (!mustChoose) { if (B && B.room) close(); return; }
    if (B) state(st); else if (st.ready || wanted) { wanted = false; open(st); }
  }
  /** What lies over the board until the other side has chosen too. */
  function waiting(st) {
    const w = st.spell && st.spell.waits, v = st.variant, K = bookOf(v); if (!w || !w.length || st.result || v === "curse") return ""; if (!["w", "b"].includes(st.you)) return `<div class="chosen"><h2>Both players are ${v === "draft" ? "drafting" : "choosing"} their ${K.many}</h2><div class="wait"><i></i></div></div>`; if (w.includes(st.you) || v === "draft") return ""; const o = st.players[st.you === "w" ? "b" : "w"];
    return `<div class="chosen"><h2>Your ${K.many} are ready</h2><div class="fan">${st.spell.hand.filter(h => h.id !== "bluff").map((h, i) => `<i style="--k:${i - 2.5}">${face(h.id, K.face(h.id))}</i>`).join("")}</div><p>${esc(o.name)} is still choosing.</p><button class="btn" data-deck="again">Change my deck</button></div>`;
  }
  /** The deck in the lobby, for the panel of the variant. */
  const stage = v => { if (!BRINGS.includes(v)) return ""; const d = last(v) || readyOf(v)[0]; return `<div class="opt mydeck"><span>Your ${v === "ritual" ? "rituals" : "deck"} <b>${esc(d.name || "Your own")}</b></span><button type="button" data-deck="edit" aria-label="Change your ${v === "ritual" ? "rituals" : "deck"}">${strip(d.cards)}<em>${avgOf(d.cards, v)}</em></button></div>`; };
  /** The same deck as a hand of cards, for its tile: all six where there is room (--k), otherwise the three dearest (--j). */
  const hand = () => `<span class="tfan" aria-hidden="true">${(last() || READY[0]).cards.slice().sort((a, b) => costOf(a) - costOf(b)).map((id, i) => `<i style="--k:${i - 2.5};--j:${i - 4}">${face(id, { cost: sign(id) })}</i>`).join("")}</span>`;
  /** Both decks, when the game is over. */
  const reveal = st => (st.spell && st.spell.decks && st.variant !== "curse" ? `<div class="reveal">${["w", "b"].map(c => `<div><small>${esc(st.players[c].bot ? "The bot" : st.players[c].name)}</small>${strip(st.spell.decks[c] || [])}</div>`).join("")}</div>` : "");

  // ================================================================ the table of Draft Chess
  /* Sixteen open cards, their six places above and yours below. A card is chosen with a click and taken with the button (or a second click). The
     referee keeps the time and takes a card for whoever is too late; a bot's pick is thought of here, like its moves. */
  let R = null;                                            // the table that is open: { el, st, sel, n (picks shown), until, key, bot, hint, low }
  const COL = { w: "White", b: "Black" };
  function draft(st) {
    const p = st.spell, on = p && !st.result && p.waits && p.waits.length > 0, me = st.you === "b" ? "b" : "w"; if (!on) { if (R) shut(st, me); return; } if (!st.ready) return;                  // (a friend who isn't here yet)
    if (!R || R.key !== st.game) {
      if (R) R.el.remove(); const el = document.createElement("div"); R = { el, st, key: st.game, sel: null, n: p.picks.length, until: 0, hint: null, me }; el.className = "db dt"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "The draft"); document.body.appendChild(el); document.body.classList.add("building");
      el.innerHTML = `<header class="db-top"><div><h2>The draft</h2><p>Six cards for each of you. What one takes, the other can't have.</p></div><div class="dt-order" id="dtOrder" role="img"></div><div class="dt-clock" id="dtClock"><b></b><small></small></div></header>
        <div class="dt-main"><section class="dt-hand foe" id="dtFoe"></section><section class="dt-pool" id="dtPool"></section><section class="dt-hand me" id="dtMe"></section></div><i class="dt-time" id="dtTime"><b></b></i>
        <footer class="db-foot"><button class="btn big" data-dt="leave">Leave</button><p id="dtSay"></p><div class="dt-acts">${st.mode === "bot" && X.S.hints ? '<button class="btn big" data-dt="hint">Hint</button>' : ""}<button class="btn gold big" data-dt="take"></button></div></footer>`;
      el.addEventListener("click", tap); holdable(el, c => peek(c, c.dataset.card)); el.addEventListener("contextmenu", e => { if (e.target.closest("[data-card]")) e.preventDefault(); }); if (motion()) { el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240 * motion() }); setTimeout(() => R && R.el === el && el.querySelectorAll(".dt-card").forEach((c, i) => c.animate([{ opacity: 0, transform: "translateY(-30px) rotate(-6deg) scale(.8)" }, { opacity: 1, transform: "none" }], { duration: 380 * motion(), delay: i * 34 * motion(), easing: "cubic-bezier(.2,.9,.3,1.1)", fill: "backwards" })), 0); }
      R.beat = setInterval(ticking, 100); addEventListener("keydown", dkeys, true);
    }
    const was = R.n, r = R; r.st = st; r.until = st.pick === null || st.pick === undefined ? 0 : performance.now() + st.pick; if (r.sel && p.picks.some(x => x[1] === r.sel)) r.sel = null; if (p.picks.length !== was) { r.hint = null; r.sent = false; r.low = false; } r.n = p.picks.length; lay();
    for (const [c, id] of p.picks.slice(was)) { glide(c, id); X.snd(c === me ? "drop" : "move"); } if (st.mode === "bot" && st.players[p.waits[0]].bot) botPick(st);
  }
  const theirsOf = (p, c) => p.picks.filter(x => x[0] === c).map(x => x[1]), leftOf = p => p.pool.filter(id => !p.picks.some(x => x[1] === id));
  /** Everything on the table, as it stands now. */
  function lay() {
    const st = R.st, p = st.spell, me = R.me, foe = me === "w" ? "b" : "w", turn = p.waits[0] || "", my = !!turn && turn === st.you, q = s => R.el.querySelector(s), order = GAMES.draft.order, who = c => (st.players[c].bot ? `Level ${st.level}` : st.players[c].name);
    q("#dtOrder").innerHTML = Array.from(order, (c, i) => `<i class="${c} ${i < p.picks.length ? "done" : i === p.picks.length ? "now" : ""}"></i>`).join(""); q("#dtOrder").setAttribute("aria-label", `Pick ${p.picks.length + 1} of ${order.length}`);
    const row = c => { const own = theirsOf(p, c); return `<div class="dt-who ${turn === c ? "now" : ""}"><i class="${c}"></i><b>${esc(who(c))}</b><small>${turn === c ? (c === st.you ? "Your pick" : "is picking") : own.length === SIZE ? "Complete" : c === st.you ? "You" : COL[c]}</small></div><div class="dt-slots">${Array.from({ length: SIZE }, (_, i) => (own[i] ? `<span class="dt-slot" data-card="${own[i]}">${face(own[i], { cost: sign(own[i]) })}</span>` : '<span class="dt-slot empty"></span>')).join("")}</div>`; };
    q("#dtFoe").innerHTML = row(foe) + `<p class="dt-tell">${tell(theirsOf(p, foe), false)}</p>`; q("#dtMe").innerHTML = row(me) + `<p class="dt-tell">${tell(theirsOf(p, me), st.you === me)}</p>`;
    const pool = q("#dtPool"); if (pool.dataset.key !== p.pool.join()) { pool.dataset.key = p.pool.join(); pool.innerHTML = p.pool.map(id => `<button class="dt-card" data-card="${id}" data-pick="${id}" aria-label="${CARD[id].name}, ${id === "mirror" ? "costs what it copies" : `${DECK.cost[id]} Tempo`}. ${esc(words(id).text)}">${face(id, { cost: sign(id), words: "short" })}<i class="dt-gone"></i></button>`).join(""); }
    pool.querySelectorAll(".dt-card").forEach(b => { const id = b.dataset.card, t = p.picks.find(x => x[1] === id); b.classList.toggle("gone", !!t); b.classList.toggle("sel", R.sel === id); b.classList.toggle("tip", !!R.hint && R.hint.id === id); b.disabled = !!t; b.lastChild.className = `dt-gone ${t ? t[0] : ""}`; b.setAttribute("aria-pressed", R.sel === id); });
    const go = q('[data-dt="take"]'), hint = q('[data-dt="hint"]'); go.disabled = !my || !R.sel || !!R.sent; go.textContent = my ? (R.sel ? `Take ${CARD[R.sel].name}` : "Your pick") : !turn ? "Here we go" : st.you === "spectator" ? "Watching" : "Their pick"; if (hint) hint.disabled = !my; R.el.classList.toggle("mypick", my);
    const s = q("#dtSay"); s.className = R.hint && R.sel === R.hint.id ? "good" : ""; s.innerHTML = R.sel ? `<b>${CARD[R.sel].name}</b> ${R.hint && R.sel === R.hint.id ? `is the best pick: ${esc(R.hint.why)}.` : esc(words(R.sel).text)}` : my ? "Choose a card. It is yours for the whole game." : !turn ? "Both hands are complete." : `${esc(who(turn))} is choosing. Look at the cards while you wait.`; ticking();
  }
  /** What a hand looks like so far, in a few words. */
  function tell(cards, own) { if (!cards.length) return ""; const j = judge(cards), few = cards.length < SIZE; if (!few) return own ? esc(j.words) : `${j.avg.toFixed(1)} Tempo on average.`; const lack = !own || cards.length < 3 ? "" : !j.groups.attack ? " Nothing that attacks yet." : !j.groups.defence ? " Nothing that defends yet." : !j.cheap ? " Nothing cheap yet." : !j.heavy ? " No big card yet." : ""; return `${j.avg.toFixed(1)} Tempo on average.${lack}`; }
  function ticking() {
    if (!R) return; const r = R, ms = r.until ? Math.max(0, r.until - performance.now()) : 0, sec = Math.ceil(ms / 1000), c = r.el.querySelector("#dtClock"), my = r.st.spell.waits[0] === r.st.you; c.hidden = !r.until || (r.st.mode === "bot" && !my); if (!r.until) return;
    if (c.firstChild.textContent !== String(sec)) c.firstChild.textContent = sec; c.lastChild.textContent = my ? "for your pick" : "for their pick"; c.classList.toggle("low", my && ms < 8000); r.el.querySelector("#dtTime").classList.toggle("low", my && ms < 8000); r.el.querySelector("#dtTime b").style.transform = `scaleX(${Math.min(1, ms / (GAMES.draft.seconds * 1000)).toFixed(4)})`; if (my && ms < 6000 && ms > 0 && !r.low) { r.low = true; X.snd("low"); }
  }
  function tap(e) {
    const c = e.target.closest("[data-pick]"), a = e.target.closest("[data-dt]"); if (held) { held = false; return; } if (!R) return;
    if (c && !c.disabled) { const id = c.dataset.pick; if (R.sel === id && R.st.spell.waits[0] === R.st.you) { take(); return; } R.sel = id; X.snd("move"); lay(); return; } if (!a) return; const w = a.dataset.dt;
    if (w === "take") take(); else if (w === "hint") tip(); else if (w === "leave") goAway();
  }
  function take() { const st = R.st; if (!R.sel || R.sent || st.spell.waits[0] !== st.you) return; if (X.send({ type: "pick", card: R.sel })) { R.sent = true; const r = R; setTimeout(() => { if (R === r && r.sent) { r.sent = false; lay(); } }, 4000); lay(); } }
  function tip() { const st = R.st, p = st.spell, foe = st.you === "w" ? "b" : "w", best = weigh(leftOf(p), theirsOf(p, st.you), theirsOf(p, foe))[0]; R.hint = best; R.sel = best.id; X.snd("spell"); lay(); }
  async function goAway() { const st = R.st; if (st.you === "spectator") { X.go("/play"); return; } if (await X.ask("Leave this game?", "It hasn't begun yet, so nobody loses.", "Leave", "Stay")) { X.send({ type: "resign" }); X.go("/play"); } }
  /** The bot looks at the table for a moment, and picks. */
  function botPick(st) {
    const p = st.spell, key = `${st.game}:${p.picks.length}`, r = R; if (r.bot === key) return; r.bot = key; const c = p.waits[0], me = c === "w" ? "b" : "w", id = pick(leftOf(p), theirsOf(p, c), theirsOf(p, me), Math.random, st.level);
    setTimeout(() => { if (R === r && r.st.spell.picks.length === p.picks.length && r.st.game === st.game) { if (!X.send({ type: "pick", card: id, bot: true })) r.bot = null; } }, 650 + Math.random() * 750);
  }
  /** A card goes from the table to its new place. */
  function glide(c, id) { const slot = R.el.querySelector(`${c === R.me ? "#dtMe" : "#dtFoe"} [data-card="${id}"]`), from = R.el.querySelector(`.dt-card[data-card="${id}"]`); if (!slot || !from || !motion()) return; const a = from.getBoundingClientRect(), b = slot.getBoundingClientRect(); slot.animate([{ transform: `translate(${a.left - b.left}px, ${a.top - b.top}px) scale(${a.width / b.width})`, transformOrigin: "0 0", zIndex: 6 }, { transform: "none", transformOrigin: "0 0", zIndex: 6 }], { duration: 430 * motion(), easing: "cubic-bezier(.25,.8,.25,1)" }); }
  /** The last card is taken: everybody sees it go, then the board is there. */
  function shut(st, me) {
    const r = R, p = st.spell; clearInterval(r.beat); removeEventListener("keydown", dkeys, true); peek(null); if (p && p.picks && r.key === st.game && !st.result && p.picks.length > r.n) { r.st = { ...st, spell: { ...p, waits: [""] } }; r.sel = null; r.until = 0; const n = r.n; lay(); for (const [c, id] of p.picks.slice(n)) glide(c, id); X.snd("drop"); }
    R = null; const end = () => { document.body.classList.toggle("building", !!B || !!R); if (motion()) { r.el.style.pointerEvents = "none"; r.el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260 * motion(), fill: "forwards" }).onfinish = () => r.el.remove(); } else r.el.remove(); }; if (motion() && !st.result) setTimeout(end, 620 * motion()); else end();
  }
  function dkeys(e) { if (!R || document.querySelector(".veil") || e.ctrlKey || e.metaKey) return; const k = e.key, all = Array.from(R.el.querySelectorAll(".dt-card:not(:disabled)")), i = all.findIndex(b => b.dataset.card === R.sel), step = { ArrowRight: 1, ArrowLeft: -1 }[k]; if (step) { const b = all[(i + step + all.length) % all.length]; if (b) { R.sel = b.dataset.card; lay(); } } else if (k === "Enter" && !/BUTTON/.test(document.activeElement.tagName)) take(); else if (k.toLowerCase() === "h" && R.el.querySelector('[data-dt="hint"]:not(:disabled)')) tip(); else return; e.preventDefault(); e.stopPropagation(); }
  /** The page leaves the game. */
  function quit() { close(); if (R) { const r = R; R = null; clearInterval(r.beat); removeEventListener("keydown", dkeys, true); r.el.remove(); document.body.classList.remove("building"); } }

  return { init(x) { X = x; }, GROUPS, GNAME, BACKS, PLANS, RITE_PLANS, READY, READY_RITES, BRINGS, QUIET, SIZE, groupOf, costOf, cardOf, bookOf, readyOf, words, judge, sound, auto, face, back, sign, strip, svg, gsvg, peek, holdable, wasHeld: () => { const h = held; held = false; return h; }, open, close: quit, sync, state, waiting, stage, hand, reveal, last, table, weigh, pick, get isOpen() { return !!B || !!R; } };
});
