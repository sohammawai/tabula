/* The spell cards: names, costs, words, pictures and colours. Shared by the card duel (features/cards.js) and Spell Chess
   against a person on the Play page (online/spells.js; its costs are checked against engine/spells.py by the tests). */
window.TabulaCards = (() => {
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
  // each card's element: the colour of its art, its burst and its sound
  const EL = { frost: "#8FD8FF", blizzard: "#B8E8FF", aegis: "#FFD27A", phalanx: "#FFC85A", foresight: "#C9A8FF", spyglass: "#FF8A8A",
    hourglass: "#F2D38C", swap: "#7FE0C2", haste: "#FFB347", ceasefire: "#F4F1E8", blink: "#9D8CFF", timewarp: "#7EC8FF",
    reinforce: "#9BE37D", knighting: "#FFD966", counter: "#FF9F6B", mine: "#FF7A4D", mirror: "#C6D4FF", sabotage: "#FF5F5F",
    channel: "#6BF0E0", recall: "#A6E3FF", siphon: "#FF8FB1", scry: "#C9A8FF", silence: "#AEB8D0", rally: "#B6F08A", ascend: "#FFE08A", banish: "#9D7BFF" };
  return { ICON, CARD, EL };
})();
