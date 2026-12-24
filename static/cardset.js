/* The spell cards: names, costs, words, pictures and colours. Shared by the card duel (features/cards.js) and Spell Chess
   against a person on the Play page (online/spells.js; its costs are checked against engine/spells.py by the tests). */
(typeof window === "undefined" ? globalThis : window).TabulaCards = (() => {
  "use strict";
  const ICON = {
    frost: '<path d="M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7"/><path d="M9.5 3.6 12 5.6l2.5-2M9.5 20.4 12 18.4l2.5 2M3.2 10.1l3-.6-1.1-3M20.8 13.9l-3 .6 1.1 3M3.2 13.9l3 .6-1.1 3M20.8 10.1l-3-.6 1.1-3"/>',
    aegis: '<path d="M12 2.8 19.5 6v5.6c0 4.7-3.1 8.4-7.5 9.9-4.4-1.5-7.5-5.2-7.5-9.9V6z"/><path d="M12 6.5v11.5M7.8 9.6h8.4"/>',
    foresight: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><path d="m12 8.6 1 2.4 2.4 1-2.4 1-1 2.4-1-2.4-2.4-1 2.4-1z"/>',
    spyglass: '<path d="m3 14.5 12.6-7.3 2.3 4-12.6 7.3z"/><path d="m15.6 7.2 2.4-1.4 2.3 4-2.4 1.4M7.7 16.1 9 21M5.6 17.3 4 21"/>',
    hourglass: '<path d="M6 3h12M6 21h12M7.5 3c0 4.5 4.5 6 4.5 9s-4.5 4.5-4.5 9M16.5 3c0 4.5-4.5 6-4.5 9s4.5 4.5 4.5 9"/><path d="M9.5 18.6h5L12 16z"/>',
    swap: '<path d="M4 8.5h13.5l-3.6-3.6M20 15.5H6.5l3.6 3.6"/><circle cx="4.5" cy="8.5" r="1.2"/><circle cx="19.5" cy="15.5" r="1.2"/>',
    haste: '<path d="M13.5 2.5 5.5 13.5h6l-1.5 8 8.5-11.5h-6z"/><path d="M2 8h3M1.5 12h2.5M3 16h2"/>',
    ceasefire: '<path d="M5 21V3"/><path d="M5 4.2c4.2-2.3 7.8 2.3 14 0v8.6c-6.2 2.3-9.8-2.3-14 0"/>',
    blink: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.2" stroke-dasharray="2.2 2.2"/><path d="M12 1v3M12 20v3M1 12h3M20 12h3"/>',
    timewarp: '<path d="M4.5 7.5A8.5 8.5 0 1 1 3.5 12"/><path d="M4.5 3v4.5H9M12 7.5V12l3 2"/>',
    reinforce: '<path d="M12 4.2a2.6 2.6 0 0 1 1.6 4.7c1.5 1 2.3 2.8 2.3 4.6H8.1c0-1.8.8-3.6 2.3-4.6A2.6 2.6 0 0 1 12 4.2zM7 13.5h10l1.2 3.8H5.8z"/><path d="M6 20.5h12M19.5 3.5v5M17 6h5"/>',
    knighting: '<path d="M4 9.5 7.5 13 12 6l4.5 7L20 9.5 18.5 18h-13z"/><path d="M5.5 21h13"/><circle cx="12" cy="4" r="1.3"/><circle cx="3.5" cy="8.5" r="1.1"/><circle cx="20.5" cy="8.5" r="1.1"/>',
    counter: '<path d="M12 2.8 19.5 6v5.6c0 4.7-3.1 8.4-7.5 9.9-4.4-1.5-7.5-5.2-7.5-9.9V6z"/><path d="m8.5 8.5 7 7M15.5 8.5l-7 7"/>',
    mine: '<circle cx="12" cy="13.5" r="5.5"/><path d="M12 8V4.5M12 4.5l2-1.5M8.2 9.7 6.5 8M15.8 9.7 17.5 8M6.5 13.5H4.5M19.5 13.5h-2M8.2 17.3 6.8 19M15.8 17.3l1.4 1.7"/>',
    mirror: '<path d="M12 3v18"/><path d="M9.5 6.5 4 12l5.5 5.5zM14.5 6.5 20 12l-5.5 5.5z"/>',
    channel: '<path d="M12 21c-3.9 0-6.5-2.6-6.5-6 0-4 4-6 4.5-11 2.5 2 3 4.5 2.5 7 1.2-.6 2-1.8 2.2-3 2 2 3.8 4.3 3.8 7 0 3.4-2.6 6-6.5 6z"/><path d="M12 21c-1.7 0-2.8-1.1-2.8-2.6 0-1.8 1.7-2.6 2.8-4.4 1.1 1.8 2.8 2.6 2.8 4.4 0 1.5-1.1 2.6-2.8 2.6z"/>',
    recall: '<rect x="4" y="6.5" width="9" height="13" rx="1.4" transform="rotate(-8 8.5 13)"/><rect x="10" y="4.5" width="9" height="13" rx="1.4" transform="rotate(8 14.5 11)"/><path d="M14.5 8.5v5M12 11h5"/>',
    phalanx: '<path d="M7 3.5 11 5v4.2c0 3-1.7 5.2-4 6.3-2.3-1.1-4-3.3-4-6.3V5zM17 8.5l4 1.5v4.2c0 3-1.7 5.2-4 6.3-2.3-1.1-4-3.3-4-6.3V10z"/><path d="M12 2.5v3M10.5 4h3"/>',
    blizzard: '<path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9"/><path d="M9.8 4.4 12 6.2l2.2-1.8M9.8 19.6 12 17.8l2.2 1.8"/><circle cx="12" cy="12" r="9.5" stroke-dasharray="1.5 3"/>',
    siphon: '<path d="M4 6c4 0 4 12 8 12s4-12 8-12"/><circle cx="4" cy="6" r="1.6"/><path d="m17.5 4.5 2.5 1.5-1.5 2.5"/>',
    silence: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="m15.5 9.5 5 5M20.5 9.5l-5 5"/>',
    scry: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3.2"/><path d="M12 2v2M12 20v2M4.5 4.5l1.4 1.4M18.1 18.1l1.4 1.4"/>',
    rally: '<path d="M5 20V9l3-3 3 3v11M13 20v-8l3-3 3 3v8"/><path d="M3 21h18M8 3v1.5M16 6v1.5"/>',
    banish: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5" stroke-dasharray="2 2.2"/><path d="M12 12 7 7M12 12l5-5"/>',
    ascend: '<path d="M12 21V9M7.5 13.5 12 9l4.5 4.5"/><path d="M5 6.5 8 3l4 3 4-3 3 3.5"/><circle cx="12" cy="21" r=".8"/>',
    bluff: '<path d="M4 6c5-1.5 11-1.5 16 0 0 7-3 13-8 13S4 13 4 6z"/><path d="M8 10.8c1-1 2-1 3 0M13 10.8c1-1 2-1 3 0M9 14.6c2 1.6 4 1.6 6 0"/>',
    call: '<path d="M4 5.5h16v10h-9l-4.5 4v-4H4z"/><path d="M12 8v3.4M12 13.2v.2"/>',
    altar: '<path d="M12 2.5c3 2.6 4.5 4.8 4.5 7.2a4.5 4.5 0 0 1-9 0c0-1.6.8-2.8 1.8-3.7.2 1.3.8 2 1.7 2.3-.2-2 0-4 1-5.8z"/><path d="M5 17.5h14M7.5 21v-3.5M16.5 21v-3.5M4.5 21h15"/>',
    stone: '<path d="M4 18.5 6.5 9.5 12 5l6 3.5 2 10z"/><path d="m9 9.5 3 3-2 3.5M14.5 8.5l1 4.5"/>',
    doom: '<path d="M12 3.5a7.5 7.5 0 0 0-5 13.1V19h10v-2.4a7.5 7.5 0 0 0-5-13.1z"/><circle cx="9.2" cy="11" r="1.5"/><circle cx="14.8" cy="11" r="1.5"/><path d="M10.5 19v2M13.5 19v2M12 13.8v1.4"/>',
    toad: '<path d="M4 13.5C4 10 7.5 8.2 12 8.2s8 1.8 8 5.3-3.5 5.5-8 5.5-8-2-8-5.5z"/><circle cx="7.5" cy="6.8" r="2.2"/><circle cx="16.5" cy="6.8" r="2.2"/><path d="M7.5 14c2.8 1.8 6.2 1.8 9 0"/>',
    shame: '<circle cx="12" cy="12" r="8.5"/><path d="M15.8 8.2 10 14M8.8 12.2l3 3M8.2 15.8 10 14"/><path d="m6 6 12 12"/>',
    rage: '<path d="M12 21a7 7 0 0 1-7-7c0-3 2-5 3-8 2 1 3 2.5 3.2 4.2C12.5 9 13.5 6.5 13 3c3.5 2 6 6 6 10.5A7.2 7.2 0 0 1 12 21z"/><path d="m8.8 13.2 2 1M15.2 13.2l-2 1M10 17.5c1.3-.8 2.7-.8 4 0"/>',
    sabotage: '<circle cx="10.5" cy="14" r="6.5"/><path d="M15 9.5 17.5 7M17.5 7c1-1 2.6-.6 3 .5M20.8 3.2l.4 1.6M22.5 5.3l-1.4.6M19.2 4.6l.8.9"/><path d="M7.5 12.2a3.5 3.5 0 0 1 3-2.2"/>',
  };
  const CARD = {
    frost:     { name: "Frost lock", cost: 2, rarity: "common", need: "enemy", short: "An enemy piece can't move next turn.", text: "Freeze an enemy piece. It can't move on their next turn." },
    aegis:     { name: "Aegis", cost: 2, rarity: "common", need: "own", short: "Your piece can't be captured next turn.", text: "Shield one of your pieces. It can't be captured on their next turn, and no mine can hurt it." },
    foresight: { name: "Foresight", cost: 1, rarity: "common", need: null, short: "See your best move.", text: "See your best move." },
    spyglass:  { name: "Spyglass", cost: 1, rarity: "common", need: null, short: "See what they threaten.", text: "See what your opponent threatens." },
    hourglass: { name: "Hourglass", cost: 1, rarity: "common", need: null, short: "Add 30 seconds to your clock.", text: "Add 30 seconds to your clock." },
    swap:      { name: "Swap", cost: 2, rarity: "rare", need: "two", short: "Two of your pieces trade places.", text: "Two of your pieces trade places. Not the king or queen." },
    haste:     { name: "Haste", cost: 3, rarity: "rare", need: null, short: "Move twice this turn.", text: "After your move, move again. Not if your first move gives check." },
    ceasefire: { name: "Ceasefire", cost: 3, rarity: "rare", need: null, short: "They can't capture next turn.", text: "Your opponent can't capture on their next turn." },
    blink:     { name: "Blink", cost: 3, rarity: "rare", need: "two", short: "Teleport a minor piece or rook.", text: "Teleport a knight, bishop or rook to an empty square in your half." },
    timewarp:  { name: "Time warp", cost: 3, rarity: "rare", need: null, short: "Take back your move and their reply.", text: "Take back your last move and their reply." },
    reinforce: { name: "Reinforcements", cost: 3, rarity: "rare", need: "square", short: "A lost pawn comes back.", text: "A pawn you lost returns on your second rank." },
    knighting: { name: "Knighting", cost: 4, rarity: "legendary", need: "own", short: "An advanced pawn becomes a knight.", text: "A pawn on the far half of the board becomes a knight." },
    counter:   { name: "Counterspell", cost: 2, rarity: "rare", need: null, trap: true, short: "Set it: their next card fizzles.", text: "Set face down. The next card your opponent plays fizzles, and their Tempo is spent." },
    mine:      { name: "Mine", cost: 2, rarity: "common", need: "empty", trap: true, short: "Hide a mine on an empty square.", text: "Hide a mine on an empty square. The first enemy piece that lands on it is destroyed. A king or a shielded piece survives it." },
    mirror:    { name: "Mirror", cost: 3, rarity: "rare", need: null, short: "Cast their last card yourself.", text: "Cast a copy of the last card your opponent played, at this card's cost." },
    sabotage:  { name: "Sabotage", cost: 5, rarity: "legendary", need: "enemy", short: "Remove one enemy pawn.", text: "Remove one enemy pawn." },
    // the expansion: unlocked with shards (Card duel, Collection)
    channel:   { name: "Channel", cost: 0, rarity: "common", need: null, short: "Gain 2 Tempo.", text: "Gain 2 Tempo. Your card for this turn." },
    recall:    { name: "Recall", cost: 2, rarity: "rare", need: null, short: "Draw two cards.", text: "Draw two cards (up to a hand of five)." },
    phalanx:   { name: "Phalanx", cost: 3, rarity: "rare", need: null, short: "Shield every piece next to your king.", text: "Every piece next to your king is shielded on their next turn: none of them can be captured, and no mine can hurt them." },
    blizzard:  { name: "Blizzard", cost: 4, rarity: "legendary", need: "area", short: "Freeze every enemy piece in a 3×3 area.", text: "Pick a square: every enemy piece (not the king) in the 3×3 area around it is frozen on their next turn." },
    // the third set
    siphon:    { name: "Siphon", cost: 1, rarity: "common", need: null, short: "Steal 2 of their Tempo.", text: "Take up to 2 Tempo from your opponent." },
    scry:      { name: "Scry", cost: 1, rarity: "common", need: null, short: "See their hand and traps.", text: "See your opponent's cards, their set Counterspell and their mines, until your next turn." },
    silence:   { name: "Silence", cost: 2, rarity: "rare", need: null, short: "They can't play a card next turn.", text: "Your opponent can't play a card (or an ultimate) on their next turn." },
    rally:     { name: "Rally", cost: 3, rarity: "rare", need: null, short: "Every pawn that can steps forward.", text: "Every pawn of yours that can step one square forward does (never onto the last rank, never giving check)." },
    ascend:    { name: "Ascend", cost: 5, rarity: "legendary", need: "own", short: "A pawn on your 7th rank becomes a queen.", text: "A pawn on your 7th rank steps up and becomes a queen (the square ahead must be empty, and it can't give check)." },
    banish:    { name: "Banish", cost: 6, rarity: "legendary", need: "enemy", short: "Remove an enemy knight or bishop.", text: "Remove one enemy knight or bishop from the board." },
  };
  /* The newer games on the Play page, with cards of their own (none of these are in the card duel) and their numbers. The referee has the
     same numbers (engine/spells.py); tests/test_more_games.py compares them. */
  const PLUS = {
    bluff: { name: "Bluff", rarity: "rare", need: null, short: "Does nothing. Only you know that.", text: "Does nothing, but they are told that you played a card. If they don't call it, you gain 2 Tempo on your next turn." },
    stone: { name: "Stone", rarity: "common", need: "curse", short: "The piece can't move for three turns.", text: "The piece turns to stone and can't move for three turns.", cure: "It breaks free as soon as another piece of its side steps next to it." },
    doom:  { name: "Doom", rarity: "legendary", need: "curse", short: "The piece crumbles after three turns.", text: "The piece crumbles to dust after three turns.", cure: "It is saved if it takes something or gives check before that." },
    toad:  { name: "Toad", rarity: "legendary", need: "curse", short: "The piece is a pawn for six turns.", text: "A knight, bishop, rook or queen turns into a pawn for six turns. A pawn has nothing to fear.", cure: "It turns back at once when it takes something." },
    shame: { name: "Shame", rarity: "common", need: "curse", short: "The piece can't capture for six turns.", text: "The piece can't capture anything for six turns.", cure: "It is free again when it goes back to its own first two ranks." },
    rage:  { name: "Rage", rarity: "rare", need: "curse", short: "The piece must capture whenever it can.", text: "For five turns the piece must capture whenever it can, and then nothing else may move.", cure: "Its first capture sets it free." },
  };
  const GAMES = {
    draft: { pool: 16, shape: [[3, 5], [6, 7], [10, 4]], order: "bwwbbwwbbwwb", seconds: 30 },           // (shape: how many cards cost at most so much)
    hidden: { rest: 3, pays: 2, call: 3 },
    altar: { opens: 6, small: 6, off: 6, behind: 3, most: 4 },
    ritual: { most: 2, broken: 5, rank: 3, pawn: 1, turns: { aegis: 2, frost: 2, ceasefire: 2, ascend: 2, blizzard: 2, sabotage: 3, knighting: 3, reinforce: 3, rally: 3, timewarp: 3, swap: 4, blink: 5, banish: 5, haste: 6 } },
    curse: { most: 2, stay: 3, lasts: { stone: 3, doom: 3, toad: 6, shame: 6, rage: 5 }, rest: { stone: 4, doom: 6, toad: 7, shame: 4, rage: 4 } },
  };
  // each card's element: the colour of its art, its burst and its sound
  const EL = { frost: "#8FD8FF", blizzard: "#B8E8FF", aegis: "#FFD27A", phalanx: "#FFC85A", foresight: "#C9A8FF", spyglass: "#FF8A8A",
    hourglass: "#F2D38C", swap: "#7FE0C2", haste: "#FFB347", ceasefire: "#F4F1E8", blink: "#9D8CFF", timewarp: "#7EC8FF",
    reinforce: "#9BE37D", knighting: "#FFD966", counter: "#FF9F6B", mine: "#FF7A4D", mirror: "#C6D4FF", sabotage: "#FF5F5F",
    channel: "#6BF0E0", recall: "#A6E3FF", siphon: "#FF8FB1", scry: "#C9A8FF", silence: "#AEB8D0", rally: "#B6F08A", ascend: "#FFE08A", banish: "#9D7BFF",
    bluff: "#E6A6FF", call: "#FFD36B", altar: "#FF9A4D", stone: "#D2C8B4", doom: "#B877FF", toad: "#9BDB5A", shame: "#9DB2E6", rage: "#FF6A55" };
  /* Spellbook (the Play page): six cards of your own choice. What each of them costs there was measured by letting bots play thousands of
     games (tests/duel.js). The referee has the same numbers (DECK_COST in engine/spells.py). */
  const DECK = {
    size: 6, rest: 5, max: 10, begin: [2, 3], turn: 2, channel: 3, siphon: 3, silence: 2, recall: 1,
    cost: { channel: 0, recall: 0, phalanx: 0, silence: 1, hourglass: 1, spyglass: 1, scry: 1, foresight: 2, aegis: 4, frost: 4, siphon: 4, ascend: 3, ceasefire: 5,
      counter: 5, sabotage: 5, knighting: 4, blizzard: 5, reinforce: 6, rally: 6, banish: 7, swap: 8, mine: 8, blink: 9, timewarp: 9, haste: 10, mirror: 0 },
    // where a card does something else here, or more than in Spell Chess
    text: {
      channel: { short: "Gain 3 Tempo.", text: "Gain 3 Tempo. Your card for this turn." },
      siphon: { short: "Steal 3 of their Tempo.", text: "Take up to 3 Tempo from your opponent." },
      recall: { short: "Your last card is ready again. Gain 1 Tempo.", text: "The card you played before this one is ready again at once, and you gain 1 Tempo." },
      mirror: { short: "Cast their last card, at its price.", text: "Cast a copy of the last card your opponent played, for what that card costs. While you hold a Mirror, you see which card it is." },
      ascend: { short: "Crown a pawn on the 6th or 7th rank.", text: "A pawn of yours on the 6th or 7th rank becomes a queen where it stands. It can't give check." },
      timewarp: { short: "Undo your move and their reply.", text: "The board goes back to how it stood before your last move. Cards and Tempo stay as they are." },
      scry: { short: "See their cards, Tempo and traps.", text: "See your opponent's deck, Tempo, set Counterspell and mines, until your next turn." },
      silence: { short: "No card for them, two turns long.", text: "Your opponent can't play a card on their next two turns." },
      knighting: { short: "Turn a pawn on the 4th rank into a knight.", text: "A pawn of yours on the 4th rank or further becomes a knight where it stands. It can't give check." },
      hourglass: { short: "Add 30 seconds to your clock.", text: "Add 30 seconds to your clock. Only in a game with a clock." },
    },
  };
  return { ICON, CARD, EL, DECK, PLUS, GAMES };
})();
