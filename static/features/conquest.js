/* Conquest: a campaign on a war table (Menu, Conquest).

   An island of about twenty lands is split between you and four bot houses, each with its own capital and its own
   bots. On your turn you march on a land on your border and play a game for it against its guardian (a card duel,
   if Battles are card duels is on). Win and the land is yours, with its perk; lose and you lose a point of Resolve.
   Take a house's capital and every land it holds swears fealty to you. Some turns a house raids one of your lands and
   you defend it in a game of your own. Take all four capitals to win; run out of Resolve and the campaign is lost.
   The map is made from a seed: every campaign has its own island. Settings, Conquest has a switch for each part. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const S = T.S, $ = T.$, esc = T.esc;
  const KEY = "tabula.conquest.v1";
  const SQ3 = Math.sqrt(3);

  // ---------------------------------------------------------------- the houses
  const HOUSES = {
    tides: { name: "The Tides", short: "Tides", color: "#2FA4A6", motto: "Patient as the sea",
      pool: ["Minnow", "Perch", "Pike", "Barracuda", "Marlin", "Stockfish"],
      sigil: '<path d="M3 14c2.2 0 2.2-2 4.5-2s2.3 2 4.5 2 2.3-2 4.5-2 2.3 2 4.5 2M3 18.5c2.2 0 2.2-2 4.5-2s2.3 2 4.5 2 2.3-2 4.5-2 2.3 2 4.5 2"/><path d="M8 9.5c0-3 2-5 4.5-5.5-1 1.5-1 3.5.5 4.5 1.2.8 3 .4 3.5-.8.8 2.6-1 5-4 5"/>' },
    sky: { name: "Skyborne", short: "Skyborne", color: "#C2476A", motto: "Strike first, strike twice",
      pool: ["Casey", "Kit", "Atlas", "Hawk", "Corsair", "Fox", "Mr. Brilliant"],
      sigil: '<path d="M12 20V9M12 9c-2-3-5.5-4.5-9-4 1.5 3 4 5 7 5.5M12 9c2-3 5.5-4.5 9-4-1.5 3-4 5-7 5.5M8.5 14.5 12 12.5l3.5 2"/>' },
    frost: { name: "Frost March", short: "Frost", color: "#8FB8E8", motto: "Nothing moves us",
      pool: ["Iris", "Atlas", "Maestro", "Boa", "Glacier", "Bastion"],
      sigil: '<path d="M3 19 9.5 7l3.5 6 2-3.5L21 19z"/><path d="M8 9.8 9.5 11l1.6-1.4M14 12.6l1 .8 1-.9"/>' },
    shade: { name: "Shade Court", short: "Shade", color: "#8A63C9", motto: "We know your moves",
      pool: ["Nova", "Tabby", "Echo", "Tabula", "Nemesis"],
      sigil: '<path d="M15.5 4.5A8 8 0 1 0 19.5 15a6.5 6.5 0 0 1-4-10.5z"/><circle cx="16.5" cy="9" r="1.1"/>' },
  };
  const HOUSE_IDS = Object.keys(HOUSES);
  const WILD = { name: "The Wilds", short: "Wilds", color: "#97A267", pool: ["Pip", "Nova", "Casey", "Iris", "Kit"],
    sigil: '<path d="M12 3 6.5 12h3L6 18h12l-3.5-6h3z"/><path d="M12 18v3"/>' };
  const YOU = { name: "You", color: "#E8C468" };
  const houseOf = id => (id === "you" ? YOU : id === "wild" ? WILD : HOUSES[id]);

  // about how strong each bot plays, to give every land a guardian of the right strength
  const ELO = { Pip: 400, Nova: 700, Casey: 1000, Iris: 1200, Kit: 1350, Minnow: 1400, Tabby: 1500, Atlas: 1600, Perch: 1800,
    Nemesis: 3200, Echo: 1900, Pike: 2200, Maestro: 2300, Barracuda: 2600, Tabula: 2850, Marlin: 3000, Hawk: 3200, Fox: 3200,
    Corsair: 3200, Boa: 3200, Glacier: 3200, Bastion: 3200, "Mr. Brilliant": 3300, Stockfish: 3400 };
  const LADDER = ["Pip", "Nova", "Casey", "Iris", "Kit", "Minnow", "Tabby", "Atlas", "Perch", "Echo", "Pike", "Maestro", "Barracuda", "Tabula", "Marlin", "Stockfish"];
  const DIFF = {
    squire: { base: 400, step: 230, resolve: 7, raid: 0.22, label: "Squire" },
    knight: { base: 700, step: 300, resolve: 5, raid: 0.33, label: "Knight" },
    warlord: { base: 1000, step: 440, resolve: 3, raid: 0.48, label: "Warlord" },
  };
  const levelIndex = name => T.LEVELS.findIndex(L => L && L.name === name && !L.hidden);
  function pickGuard(houseId, tier, diff) {
    const D = DIFF[diff] || DIFF.knight, want = D.base + D.step * tier;
    const near = list => list.filter(n => levelIndex(n) >= 0 && ELO[n]).sort((a, b) => Math.abs(ELO[a] - want) - Math.abs(ELO[b] - want))[0];
    const own = near((houseOf(houseId) || WILD).pool);
    if (own && (tier === 5 || Math.abs(ELO[own] - want) <= 300)) return own;
    return near(LADDER) || own || "Pip";
  }

  // ---------------------------------------------------------------- perks
  const PERKS = {
    forge: { name: "Forge", text: "+1 Tempo at the start of every battle (up to +2).", icon: '<path d="M4 18h16M6 18l1.5-5h9L18 18M9 13V9h6v4M12 9V5M10 6.5h4"/>' },
    library: { name: "Library", text: "Every battle starts with a Foresight card in your hand.", icon: '<path d="M4 5.5C6.5 4.5 9.5 4.5 12 6c2.5-1.5 5.5-1.5 8-.5V19c-2.5-1-5.5-1-8 .5-2.5-1.5-5.5-1.5-8-.5z"/><path d="M12 6v13.5"/>' },
    watchtower: { name: "Watchtower", text: "Every battle starts with a Spyglass card in your hand.", icon: '<path d="M8 21 9.5 9h5L16 21M7.5 9h9L15 5H9zM10.5 13h3M10 17h4"/>' },
    shrine: { name: "Shrine", text: "Every battle starts with a Time warp card in your hand.", icon: '<path d="M4 9.5 12 4l8 5.5M6 9.5V20M18 9.5V20M4 20h16M10 20v-5h4v5"/>' },
    market: { name: "Market", text: "One more card in your starting hand.", icon: '<path d="M4 9h16l-1.5 11h-13zM8.5 9V7a3.5 3.5 0 0 1 7 0v2"/>' },
    fortress: { name: "Fortress", text: "+1 minute on your clock in every battle (up to +2).", icon: '<path d="M4 20V8h3v3h2.5V8h5v3H17V8h3v12zM10 20v-4.5a2 2 0 0 1 4 0V20"/>' },
    harbor: { name: "Harbor", text: "Your fleet can land on any coast: march on any coastal land.", icon: '<path d="M12 4v15M8.5 7.5h7M4.5 13.5a7.5 7.5 0 0 0 15 0M4.5 13.5H7M19.5 13.5H17"/><circle cx="12" cy="4" r="1.4"/>' },
    capital: { name: "Capital", text: "A legendary card (Knighting or Sabotage) in every battle.", icon: '<path d="M4 17 5.5 7l4 4L12 5l2.5 6 4-4L20 17zM4 20h16"/>' },
  };
  // ---------------------------------------------------------------- the war chest: gold, relics, supplies, walls
  const RELICS = {
    banner: { name: "War banner", price: 45, text: "+1 Tempo at the start of every battle.", icon: '<path d="M6 21V3"/><path d="M6 4h12l-3 4 3 4H6"/>' },
    seer: { name: "Seer's eye", price: 35, text: "Every battle starts with a Foresight card.", icon: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>' },
    quarter: { name: "Quartermaster", price: 55, text: "One more card in your starting hand.", icon: '<path d="M4 8h16v12H4zM8 8V5h8v3M4 13h16"/>' },
    mantle: { name: "Hero's mantle", price: 50, text: "Your hero's ultimate starts every battle half charged.", icon: '<path d="M12 3 4 7v5c0 4.5 3.4 8 8 9 4.6-1 8-4.5 8-9V7z"/><path d="M9 11.5 11 14l4-4.5"/>' },
    veteran: { name: "Veterans", price: 70, text: "+1 Resolve now, and 1 more Resolve at most.", icon: '<circle cx="12" cy="8" r="3.5"/><path d="M5 21c.8-4 3.5-6.5 7-6.5s6.2 2.5 7 6.5"/>' },
    siege: { name: "Siege engines", price: 90, text: "When you march on a capital, its guardian starts without a rook.", icon: '<path d="M4 20h16M6 20l3-9h6l3 9M9 11l3-6 3 6M12 5V3"/><circle cx="8" cy="20" r="1.4"/><circle cx="16" cy="20" r="1.4"/>' },
  };
  const SUPPLIES = {
    mercs: { name: "Mercenaries", price: 25, text: "Your next battle: the guardian starts without a knight." },
    rally: { name: "Rally the troops", price: 40, text: "+1 Resolve (up to your most)." },
    scouts: { name: "Scouts", price: 15, text: "Your next battle: a Spyglass card in your hand." },
  };
  const WALL_PRICE = [30, 60];             // walls level 1, level 2
  // Spoils: after every land you take you choose one of three rewards. The harder the land (its guardian's tier, a
  // capital, a guardian far above your rating), the better the band the offers come from: a war card that starts every
  // battle in your hand, a lasting boon, or gold.
  const BANDS = [null, { name: "Spoils", col: "#AFC6E8" }, { name: "Fine spoils", col: "#B79CFF" }, { name: "Legendary spoils", col: "#FFD166" }];
  const BOONS = {
    plunder: { band: 1, name: "Plunder", text: "+35 gold.", icon: "coin", ok: () => true, take: () => { C.gold += 35; } },
    cart: { band: 1, name: "Supply cart", text: "Mercenaries and Scouts for your next battle.", icon: "cart", ok: () => !C.next.mercs || !C.next.scouts, take: () => { C.next.mercs = true; C.next.scouts = true; } },
    horses: { band: 1, name: "Fresh horses", text: "+1 minute on your clock in every battle.", icon: "clock", ok: () => (C.boons.minutes || 0) < 2, take: () => { C.boons.minutes = (C.boons.minutes || 0) + 1; } },
    treasury: { band: 2, name: "Treasury", text: "+80 gold.", icon: "coin", ok: () => true, take: () => { C.gold += 80; } },
    captains: { band: 2, name: "Veteran captains", text: "+1 Tempo at the start of every battle.", icon: "banner", ok: () => (C.boons.tempo || 0) < 2, take: () => { C.boons.tempo = (C.boons.tempo || 0) + 1; } },
    cry: { band: 2, name: "Rallying cry", text: "+1 Resolve.", icon: "heart", ok: () => C.resolve < C.maxResolve, take: () => { C.resolve = Math.min(C.maxResolve, C.resolve + 1); } },
    crown: { band: 3, name: "Crown of the house", text: "+1 Resolve, and 1 more Resolve at most.", icon: "crown", ok: () => !C.boons.crown, take: () => { C.boons.crown = 1; C.maxResolve++; C.resolve++; } },
    oath: { band: 3, name: "Hero's oath", text: "Your hero's ultimate starts every battle fully charged.", icon: "oath", ok: () => !C.boons.oath && S.cardsHeroes !== false, take: () => { C.boons.oath = 1; } },
    host: { band: 3, name: "War host", text: "One more card in your starting hand in every battle.", icon: "cards", ok: () => !C.boons.host, take: () => { C.boons.host = 1; } },
  };
  const WAR_CARDS = { 1: ["frost", "aegis", "siphon", "channel", "foresight"], 2: ["haste", "ceasefire", "swap", "silence", "phalanx", "rally", "blink"], 3: ["sabotage", "blizzard", "banish", "ascend", "knighting"] };
  const MAX_WAR = 3;
  const BOON_ICON = {
    coin: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v9M14.5 9.3c-.5-.8-1.4-1.3-2.5-1.3-1.5 0-2.6.8-2.6 2s1 1.6 2.6 2 2.6.9 2.6 2.1-1.1 2-2.6 2c-1.2 0-2.2-.5-2.7-1.4"/>',
    cart: '<path d="M3 7h13l-1.5 7H5z"/><circle cx="7" cy="18" r="1.8"/><circle cx="14" cy="18" r="1.8"/><path d="M16 9h3l2 3v2h-5"/>',
    clock: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M9.5 3h5"/>',
    banner: '<path d="M6 21V3"/><path d="M6 4h12l-3 4 3 4H6"/>',
    heart: '<path d="M12 20s-7.5-4.6-7.5-10A4.2 4.2 0 0 1 12 7.6 4.2 4.2 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z"/>',
    crown: '<path d="M4 17 5.5 7l4 4L12 5l2.5 6 4-4L20 17zM4 20h16"/>',
    oath: '<path d="M12 3 4 7v5c0 4.5 3.4 8 8 9 4.6-1 8-4.5 8-9V7z"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
    cards: '<rect x="3.5" y="5" width="10" height="14" rx="1.6" transform="rotate(-10 8.5 12)"/><rect x="10.5" y="4" width="10" height="14" rx="1.6" transform="rotate(8 15.5 11)"/>',
  };
  // how good the spoils of a land are: 1 plain, 2 fine, 3 legendary
  function bandOf(x, guard) {
    let q = Math.max(1, x.tier || 1) + (x.capital ? 2 : 0);
    if (C.trial && C.trial.rating && (ELO[guard] || 0) > C.trial.rating + 300) q++;
    return q >= 5 ? 3 : q >= 3 ? 2 : 1;
  }
  function makeSpoils(x, guard) {
    const band = bandOf(x, guard), offers = [];
    const pool = b => [...Object.entries(BOONS).filter(([, v]) => v.band === b && v.ok()).map(([id]) => ({ kind: "boon", id, band: b })),
      ...(WAR_CARDS[b] || []).filter(c => !C.warCards.includes(c) && T.cards && T.cards.CARD[c]).map(c => ({ kind: "card", id: c, band: b }))];
    const draw = b => { const p = pool(b).filter(o => !offers.some(q => q.kind === o.kind && q.id === o.id)); return p.length ? p[Math.floor(Math.random() * p.length)] : null; };
    // one war card when cards are in play, the rest boons or cards; now and then one offer from the band above
    const lucky = band < 3 && Math.random() < 0.22;
    for (let k = 0; k < 3; k++) {
      const b = lucky && k === 2 ? band + 1 : band;
      let o = null;
      if (k === 0 && S.conquestCards !== false && S.cardsOn !== false) { const c = (WAR_CARDS[b] || []).filter(id => !C.warCards.includes(id) && T.cards && T.cards.CARD[id]); if (c.length) o = { kind: "card", id: c[Math.floor(Math.random() * c.length)], band: b }; }
      if (!o && k === 1) { const bp = pool(b).filter(q => q.kind === "boon"); if (bp.length) o = bp[Math.floor(Math.random() * bp.length)]; }
      if (!o) o = draw(b) || draw(Math.max(1, b - 1)) || { kind: "boon", id: "plunder", band: 1 };
      if (o.kind === "card" && (S.conquestCards === false || S.cardsOn === false)) o = draw(b) || { kind: "boon", id: "plunder", band: 1 };
      offers.push(o);
    }
    return { region: x.id, land: x.name, band, offers, at: Date.now() };
  }
  function offerHTML(o, k) {
    const B = BANDS[o.band];
    if (o.kind === "card") {
      const Cd = T.cards.CARD[o.id];
      return `<div class="cq-spoil card b${o.band}" role="button" tabindex="0" data-spoil="${k}" style="--bc:${B.col};--k:${k}"><span class="sp-kind">${o.band === 3 ? "Legendary war card" : o.band === 2 ? "Fine war card" : "War card"}</span>` +
        T.cards.cardHTML(o.id, " mini", 'tabindex="-1" aria-hidden="true"').replace(/^<button/, "<span").replace(/<\/button>$/, "</span>") +
        `<b>${esc(Cd.name)}</b><span class="sp-text">${esc(Cd.short)} Starts every battle in your hand.${C.warCards.length >= MAX_WAR ? ` Replaces ${esc(T.cards.CARD[C.warCards[0]].name)}.` : ""}</span></div>`;
    }
    const V = BOONS[o.id];
    return `<div class="cq-spoil boon b${o.band}" role="button" tabindex="0" data-spoil="${k}" style="--bc:${B.col};--k:${k}"><span class="sp-kind">${o.band === 3 ? "Legendary boon" : o.band === 2 ? "Fine boon" : "Boon"}</span>` +
      `<i class="sp-icon"><svg viewBox="0 0 24 24">${BOON_ICON[V.icon]}</svg></i><b>${esc(V.name)}</b><span class="sp-text">${esc(V.text)}</span></div>`;
  }
  function takeSpoil(k) {
    const sp = C.spoils; if (!sp) return;
    const o = sp.offers[k]; if (!o) return;
    let what;
    if (o.kind === "card") {
      if (C.warCards.length >= MAX_WAR) C.warCards.shift();
      C.warCards.push(o.id); what = `${T.cards.CARD[o.id].name} joins your war cards`;
    } else { BOONS[o.id].take(); what = BOONS[o.id].name; }
    chron(`Spoils of ${sp.land}: ${what}.`, "take");
    C.spoils = null; save();
    // the chosen one rises and bursts into light; the others fall away
    const m = $(".cq-modal", wrap), btn = m && m.querySelector(`[data-spoil="${k}"]`);
    sfx("take");
    if (btn && !quiet()) {
      m.querySelectorAll(".cq-spoil").forEach(b => { if (b !== btn) b.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(30px) scale(.92)" }], { duration: 260, easing: "ease-in", fill: "forwards" }); });
      const r = btn.getBoundingClientRect();
      if (T.cardfx) T.cardfx.burstAt(r.left + r.width / 2, r.top + r.height / 2, BANDS[o.band].col, 1.4);
      btn.animate([{ transform: "none" }, { transform: "translateY(-18px) scale(1.08)", offset: 0.4 }, { transform: "translateY(-60px) scale(.7)", opacity: 0 }], { duration: 620, easing: "cubic-bezier(.3,0,.2,1)", fill: "forwards" })
        .finished.catch(() => {}).then(() => { modal(null); paint(); });
      setTimeout(() => { if (C && !C.spoils && !$(".cq-modal", wrap).hidden) { modal(null); paint(); } }, 1400);       // never left hanging
    } else { modal(null); paint(); }
  }
  // Battle aid from the Trial: the further a guardian's strength is above your rating, the more help you get
  function aidFor(guard) {
    if (!C || !C.trial || C.trial.rating == null || S.conquestBalance === false) return null;
    const gap = (ELO[guard] || 1500) - C.trial.rating;
    if (gap < 250) return null;
    return { tempo: 1, cards: gap >= 500 ? 1 : 0, odds: gap >= 1300 ? "q" : gap >= 900 ? "r" : gap >= 550 ? "n" : null, gap };
  }
  const ODDS_NAME = { q: "queen", r: "rook", n: "knight" };
  // the start position with the guardian's piece taken off (its queen, a rook on the queen's side, or a knight)
  function oddsFen(guardColor, pieces) {
    const rows = ["rnbqkbnr", "pppppppp", "8", "8", "8", "8", "PPPPPPPP", "RNBQKBNR"].map(r => r.replace(/\d/g, d => ".".repeat(+d)).split(""));
    const back = guardColor === "w" ? 7 : 0, cas = { K: true, Q: true, k: true, q: true };
    for (const p of pieces) {
      const file = p === "q" ? 3 : p === "r" ? 0 : 1;
      rows[back][file] = ".";
      if (p === "r") delete cas[guardColor === "w" ? "Q" : "q"];
    }
    const place = rows.map(r => r.join("").replace(/\.+/g, m => String(m.length))).join("/");
    return `${place} w ${Object.keys(cas).join("") || "-"} - 0 1`;
  }
  const PERK_POOL = ["forge", "forge", "library", "watchtower", "shrine", "market", "market", "fortress", "fortress", "harbor"];

  // ---------------------------------------------------------------- names (made up, from syllables)
  const PRE = ["Ash", "Brim", "Cael", "Dun", "Eld", "Fen", "Gar", "Hollow", "Ir", "Kest", "Lun", "Mor", "Nar", "Oss", "Pell", "Quar", "Rav", "Sel", "Thal", "Ul", "Vey", "Wyr", "Corr", "Bel", "Tor", "Hay", "Stan", "Alder", "Black", "Grey", "Saltr", "Orm"];
  const SUF = ["mere", "holt", "reach", "fall", "moor", "wick", "gate", "crag", "fen", "march", "vale", "hold", "ford", "spire", "haven", "stead", "barrow", "combe", "ness", "shaw", "wold", "keep"];

  // ---------------------------------------------------------------- randomness that a seed can repeat
  function rng(seed) {
    let a = seed >>> 0;
    return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const shuffle = (arr, r) => { for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; } return arr; };

  // ---------------------------------------------------------------- the island
  // hexes in axial coordinates (pointy top); neighbour k shares corners K[k] of the hex
  const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
  const EDGE = [[0, 1], [5, 0], [4, 5], [3, 4], [2, 3], [1, 2]];
  const key = (q, r) => q + "," + r;
  const SIZE = 26;
  const center = (q, r) => [SIZE * SQ3 * (q + r / 2), SIZE * 1.5 * r];
  const corner = (q, r, k) => { const [x, y] = center(q, r), a = Math.PI / 180 * (60 * k - 30); return [x + SIZE * Math.cos(a), y + SIZE * Math.sin(a)]; };

  function makeIsland(seed) {
    const RAD = 11;
    for (let attempt = 0; attempt < 40; attempt++) {
      const r = rng(seed * 31 + attempt * 7919 + 1);
      const blobs = Array.from({ length: 9 }, () => { const a = r() * Math.PI * 2, d = r() * RAD * 0.6; return { x: Math.cos(a) * d, y: Math.sin(a) * d, s: 2.2 + r() * 3, w: 0.5 + r() * 0.9 }; });
      const ph = Array.from({ length: 4 }, () => r() * Math.PI * 2);
      const cells = [];
      for (let q = -RAD; q <= RAD; q++) for (let s = Math.max(-RAD, -q - RAD); s <= Math.min(RAD, -q + RAD); s++) {
        const px = q + s / 2, py = s * SQ3 / 2, d = Math.hypot(px, py) / RAD;
        let v = 0; for (const b of blobs) v += b.w * Math.exp(-((px - b.x) ** 2 + (py - b.y) ** 2) / (b.s * b.s));
        v += 0.36 * Math.sin(px * 0.85 + ph[0]) * Math.cos(py * 0.9 + ph[1]) + 0.22 * Math.sin((px + py) * 1.55 + ph[2]) + 0.14 * Math.cos((px - py) * 2.1 + ph[3]);
        v += (r() - 0.5) * 0.26 - 1.15 * d * d;
        cells.push({ q, r: s, v });
      }
      const sorted = cells.map(c => c.v).sort((a, b) => b - a), cut = sorted[Math.floor(cells.length * 0.45)];
      const land = new Set(cells.filter(c => c.v >= cut).map(c => key(c.q, c.r)));
      // keep the largest piece of land
      const seen = new Set(), comps = [];
      for (const k of land) {
        if (seen.has(k)) continue;
        const comp = [], st = [k]; seen.add(k);
        while (st.length) { const c = st.pop(); comp.push(c); const [q, s] = c.split(",").map(Number); for (const [dq, dr] of DIRS) { const n = key(q + dq, s + dr); if (land.has(n) && !seen.has(n)) { seen.add(n); st.push(n); } } }
        comps.push(comp);
      }
      comps.sort((a, b) => b.length - a.length);
      // the rest of the land stays on the map as islets (scenery)
      if (comps[0] && comps[0].length >= 135 && comps[0].length <= 200) return { hexes: comps[0], islets: comps.slice(1).filter(c => c.length >= 2), rand: r };
    }
    return null;
  }

  function makeMap(seed, diff) {
    const isl = makeIsland(seed); if (!isl) return null;
    const r = isl.rand, hexes = isl.hexes, land = new Set(hexes);
    const nb = k => { const [q, s] = k.split(",").map(Number); return DIRS.map(([dq, dr]) => key(q + dq, s + dr)); };
    const bfs = srcs => { const d = new Map(srcs.map(s => [s, 0])), qu = srcs.slice(); for (let i = 0; i < qu.length; i++) for (const n of nb(qu[i])) if (land.has(n) && !d.has(n)) { d.set(n, d.get(qu[i]) + 1); qu.push(n); } return d; };
    // seeds far apart, then lands grown from them with uneven steps (so the borders wander)
    const N = 22, seeds = [hexes[Math.floor(r() * hexes.length)]];
    while (seeds.length < N) {
      const d = bfs(seeds); let bk = null, bv = -1;
      for (const h of hexes) { const v = d.get(h) + r() * 0.9; if (v > bv) { bv = v; bk = h; } }
      seeds.push(bk);
    }
    const owner = new Map(), cost = new Map();
    seeds.forEach((s, i) => { owner.set(s, i); cost.set(s, 0); });
    const open = seeds.slice();
    while (open.length) {
      let bi = 0; for (let i = 1; i < open.length; i++) if (cost.get(open[i]) < cost.get(open[bi])) bi = i;
      const h = open.splice(bi, 1)[0];
      for (const n of nb(h)) {
        if (!land.has(n)) continue;
        const c = cost.get(h) + 1 + r() * 1.3;
        if (!cost.has(n) || c < cost.get(n)) { cost.set(n, c); owner.set(n, owner.get(h)); open.push(n); }
      }
    }
    // small lands join a neighbour
    let groups = () => { const g = new Map(); for (const h of hexes) { const o = owner.get(h); if (!g.has(o)) g.set(o, []); g.get(o).push(h); } return g; };
    for (let pass = 0; pass < 4; pass++) {
      const g = groups();
      for (const [o, list] of g) {
        if (list.length >= 4) continue;
        const cnt = new Map();
        for (const h of list) for (const n of nb(h)) if (land.has(n) && owner.get(n) !== o) cnt.set(owner.get(n), (cnt.get(owner.get(n)) || 0) + 1);
        const into = [...cnt].sort((a, b) => b[1] - a[1])[0];
        if (into) for (const h of list) owner.set(h, into[0]);
      }
    }
    const g = groups(), ids = [...g.keys()], idx = new Map(ids.map((o, i) => [o, i]));
    const names = shuffle(PRE.flatMap(p => SUF.map(s => p + s)).filter(n => !/(.)\1\1/.test(n)), r);
    const regions = ids.map((o, i) => ({ id: i, hexes: g.get(o), name: names[i], adj: [], coastal: false }));
    for (const reg of regions) {
      const adj = new Set();
      for (const h of reg.hexes) for (const n of nb(h)) {
        if (!land.has(n)) reg.coastal = true;
        else if (idx.get(owner.get(n)) !== reg.id) adj.add(idx.get(owner.get(n)));
      }
      reg.adj = [...adj];
      // where the name goes: the hex deepest inside the land
      const inside = new Set(reg.hexes), edge = reg.hexes.filter(h => nb(h).some(n => !inside.has(n)));
      const dd = new Map(edge.map(h => [h, 0])), qu = edge.slice();
      for (let i = 0; i < qu.length; i++) for (const n of nb(qu[i])) if (inside.has(n) && !dd.has(n)) { dd.set(n, dd.get(qu[i]) + 1); qu.push(n); }
      const cx = reg.hexes.reduce((a, h) => a + center(...h.split(",").map(Number))[0], 0) / reg.hexes.length;
      const cy = reg.hexes.reduce((a, h) => a + center(...h.split(",").map(Number))[1], 0) / reg.hexes.length;
      let bh = reg.hexes[0], bs = -1e9;
      for (const h of reg.hexes) { const [x, y] = center(...h.split(",").map(Number)); const sc = (dd.get(h) || 0) * 60 - Math.hypot(x - cx, y - cy); if (sc > bs) { bs = sc; bh = h; } }
      reg.label = center(...bh.split(",").map(Number));
    }
    // the region graph: your home in the middle, four capitals far from it and from each other
    const gd = src => { const d = new Map([[src, 0]]), qu = [src]; for (let i = 0; i < qu.length; i++) for (const n of regions[qu[i]].adj) if (!d.has(n)) { d.set(n, d.get(qu[i]) + 1); qu.push(n); } return d; };
    const mid = regions.map(x => ({ id: x.id, d: Math.hypot(x.label[0], x.label[1]) - x.adj.length * 6 })).sort((a, b) => a.d - b.d)[0].id;
    const chosen = [mid], dist = { [mid]: gd(mid) };
    while (chosen.length < 5) {
      let bid = -1, bv = -1;
      for (const x of regions) { if (chosen.includes(x.id)) continue; const v = Math.min(...chosen.map(c => dist[c].get(x.id) ?? 99)) + r() * 0.5; if (v > bv) { bv = v; bid = x.id; } }
      chosen.push(bid); dist[bid] = gd(bid);
    }
    const homeId = mid, caps = shuffle(chosen.slice(1), r);
    const capOf = {}; HOUSE_IDS.forEach((h, i) => { capOf[h] = caps[i]; });
    for (const x of regions) {
      const dh = dist[homeId].get(x.id) ?? 99;
      if (x.id === homeId) { x.owner = "you"; x.home = true; x.tier = 0; continue; }
      const cap = HOUSE_IDS.find(h => capOf[h] === x.id);
      if (cap) { x.owner = cap; x.capital = true; x.tier = 5; continue; }
      if (dh <= 1 && r() < 0.62) { x.owner = "wild"; x.tier = 0; continue; }
      const near = HOUSE_IDS.map(h => ({ h, d: (dist[capOf[h]].get(x.id) ?? 99) + r() * 0.6 })).sort((a, b) => a.d - b.d)[0];
      x.owner = dh > 1 && r() < 0.07 ? "wild" : near.h;
      const dc = Math.round(near.d);
      x.tier = x.owner === "wild" ? 1 : dc <= 1 ? 4 : dc === 2 ? 3 : dc === 3 ? 2 : 1;
      x.tier = Math.min(x.tier, dh <= 1 ? 1 : dh === 2 ? 2 : 4);        // the lands near home start gentle
    }
    // perks, then guardians
    const pool = shuffle(PERK_POOL.concat(PERK_POOL, PERK_POOL), r);
    for (const x of regions) {
      if (x.capital) x.perk = "capital";
      else if (!x.home && r() < 0.68) {
        let p = pool.pop() || "forge";
        if (p === "harbor" && !x.coastal) p = "fortress";
        x.perk = p;
      }
      if (!x.home) x.guard = pickGuard(x.owner, x.tier, diff);
    }
    return { regions, home: homeId, capOf, islets: isl.islets || [] };
  }

  // ---------------------------------------------------------------- outlines (one smooth path per land)
  function outline(hexKeys) {
    const inside = new Set(hexKeys), edges = new Map();
    // a corner is named by the three hexes that meet there, so every hex names it the same way
    const dirsAt = c => [EDGE.findIndex(e => e[0] === c), EDGE.findIndex(e => e[1] === c)];
    const ck = (q, s, c) => [key(q, s), ...dirsAt(c).map(d => key(q + DIRS[d][0], s + DIRS[d][1]))].sort().join("|");
    for (const h of hexKeys) {
      const [q, s] = h.split(",").map(Number);
      DIRS.forEach(([dq, dr], k) => {
        if (inside.has(key(q + dq, s + dr))) return;
        const a = corner(q, s, EDGE[k][0]), ka = ck(q, s, EDGE[k][0]);
        if (!edges.has(ka)) edges.set(ka, []);
        edges.get(ka).push({ a, kb: ck(q, s, EDGE[k][1]), used: false });
      });
    }
    const loops = [];
    for (const list of edges.values()) for (const e0 of list) {
      if (e0.used) continue;
      const loop = []; let e = e0;
      while (e && !e.used) { e.used = true; loop.push(e.a); e = (edges.get(e.kb) || []).find(x => !x.used); }
      if (loop.length > 2) loops.push(loop);
    }
    const m = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], f = n => n.toFixed(1);
    return loops.map(L => {
      const n = L.length, s0 = m(L[n - 1], L[0]);
      let d = `M${f(s0[0])} ${f(s0[1])}`;
      for (let i = 0; i < n; i++) { const c = L[i], e = m(c, L[(i + 1) % n]); d += `Q${f(c[0])} ${f(c[1])} ${f(e[0])} ${f(e[1])}`; }
      return d + "Z";
    }).join("");
  }

  // ---------------------------------------------------------------- the campaign
  let C = null;
  const save = () => { try { if (C) localStorage.setItem(KEY, JSON.stringify(C)); else localStorage.removeItem(KEY); } catch (e) { /* storage */ } };
  try { C = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (e) { C = null; }
  // campaigns from before the war chest and the Trial: they start with some gold, and the Trial is offered
  if (C) { if (C.gold == null) C.gold = 40; C.relics = C.relics || {}; C.next = C.next || {}; C.boons = C.boons || {}; C.warCards = C.warCards || []; if (C.spoils === undefined) C.spoils = null; if (C.trial === undefined) C.trial = null; }
  let view = null;           // { paths: Map regionId -> path d, coast }
  function newCampaign(seed) {
    const diff = DIFF[S.conquestDifficulty] ? S.conquestDifficulty : "knight";
    let map = null;
    for (let k = 0; k < 6 && !map; k++) map = makeMap(seed + k, diff);
    if (!map) { T.toast("Couldn't draw an island. Try again.", 2200); return; }
    C = { v: 1, id: Date.now().toString(36), seed, diff, turn: 1, resolve: DIFF[diff].resolve, maxResolve: DIFF[diff].resolve + 2,
      regions: map.regions, home: map.home, capOf: map.capOf, islets: map.islets, alive: Object.fromEntries(HOUSE_IDS.map(h => [h, true])),
      battle: null, raid: null, anim: [], log: [], stats: { won: 0, lost: 0, drawn: 0, defended: 0, fell: 0, started: Date.now() }, over: null,
      gold: 20, relics: {}, next: {}, boons: {}, warCards: [], spoils: null, trial: S.conquestTrial === false ? { rating: null, skipped: true, retakes: 0 } : null };
    chron(`Turn 1. You hold ${C.regions[C.home].name}. Four houses hold the rest of the island.`, "start");
    view = null; save();
  }
  function chron(text, kind) { if (!C) return; C.log.unshift({ turn: C.turn, text, kind }); C.log = C.log.slice(0, 80); }
  const R = id => C.regions[id];
  const mine = () => C.regions.filter(x => x.owner === "you");
  const has = perk => mine().filter(x => x.perk === perk).length;
  function attackable(x) {
    if (!C || C.over || x.owner === "you") return false;
    if (x.adj.some(a => R(a).owner === "you")) return true;
    return !!has("harbor") && x.coastal;
  }
  function viaSea(x) { return !x.adj.some(a => R(a).owner === "you") && attackable(x); }

  // ---------------------------------------------------------------- battles
  function perksForBattle(kind) {
    const out = { cards: [], tempo: Math.min(2, has("forge")) + (C.relics.banner ? 1 : 0) + (C.boons.tempo || 0), hand: 3 + Math.min(1, has("market")) + (C.relics.quarter ? 1 : 0) + (C.boons.host ? 1 : 0),
      minutes: Math.min(2, has("fortress")) + (C.boons.minutes || 0) };
    C.warCards.forEach(c => out.cards.push(c));            // war cards from the spoils start in your hand
    const caps = mine().filter(x => x.capital).length;
    for (let i = 0; i < Math.min(2, caps); i++) out.cards.push(i % 2 ? "knighting" : "sabotage");
    if (has("shrine")) out.cards.push("timewarp");
    if (has("library")) out.cards.push("foresight");
    if (has("watchtower")) out.cards.push("spyglass");
    if (C.relics.seer && !out.cards.includes("foresight")) out.cards.push("foresight");
    if (C.next.scouts && !out.cards.includes("spyglass")) out.cards.push("spyglass");
    out.cards = out.cards.slice(0, 4);
    out.hand = Math.min(5, out.hand);
    if (kind === "defend") out.minutes = Math.min(3, out.minutes + 1);
    return out;
  }
  function fight(regionId, kind, house) {
    const x = R(regionId), guardName = kind === "defend" ? C.raid.guard : x.guard;
    const level = levelIndex(guardName);
    if (level < 0) { T.toast(`${guardName} isn't among your bots any more.`, 2400); return; }
    const p = perksForBattle(kind), tc = S.conquestClock || "5+3";
    // walls on a land you defend, help against a guardian far above your rating, the supplies you bought
    if (kind === "defend") { const w = x.walls || 0; p.tempo += w; p.minutes += w; }
    const aid = aidFor(guardName), odds = [];
    if (aid) { p.tempo += aid.tempo; p.hand = Math.min(5, p.hand + aid.cards); if (aid.odds) odds.push(aid.odds); }
    if (C.next.mercs && !odds.includes("n")) odds.push("n");
    if (kind === "attack" && x.capital && C.relics.siege && !odds.includes("r")) odds.push("r");
    p.tempo = Math.min(4, p.tempo);
    const fen = odds.length ? oddsFen(kind === "attack" ? "b" : "w", odds) : null;
    const used = C.next; C.next = {};
    let clocks = null;
    if (tc !== "none") { const [m, i] = tc.split("+").map(Number); clocks = { you: [m + p.minutes, i], eng: [m, i] }; }
    const color = kind === "attack" ? "w" : "b";
    const bid = Date.now().toString(36);
    C.battle = { bid, region: regionId, kind, house: kind === "defend" ? house : x.owner, guard: guardName, at: Date.now(), used, odds };
    save();
    const label = kind === "attack" ? `Conquest · March on ${x.name} · vs ${guardName}` : `Conquest · Defend ${x.name} · vs ${guardName}`;
    const ext = { conquest: { cid: C.id, bid, region: regionId, kind } };
    close(true);
    if (S.conquestCards !== false && T.cards && S.cardsOn !== false) {
      T.cards.start({ level, color, tc: tc === "none" ? "none" : tc, clocks, label, hand: p.hand, extraTempo: p.tempo, extraCards: p.cards, ext, fen, ultStart: C.boons.oath ? 1 : C.relics.mantle ? 0.5 : 0 });
    } else {
      T.newGame({ color, level, tc: tc === "none" ? "none" : tc, clocks, random: false, label, ext, fen: fen || undefined });
    }
  }
  // The Trial: one plain game against Atlas at the start sets your rating; guardians far above it then come with help
  function startTrial(retake) {
    const level = levelIndex("Atlas");
    if (level < 0) { T.toast("Atlas isn't among your bots, so the Trial can't be played.", 2400); return; }
    if (retake) C.trial.retakes = (C.trial.retakes || 0) + 1;
    const bid = Date.now().toString(36), tc = S.conquestClock || "5+3";
    C.battle = { bid, region: C.home, kind: "trial", house: "wild", guard: "Atlas", at: Date.now(), retake: !!retake };
    save();
    close(true);
    T.newGame({ color: "w", level, tc: tc === "none" ? "none" : tc, random: false, label: "Conquest · The Trial · vs Atlas",
      ext: { conquest: { cid: C.id, bid, region: C.home, kind: "trial" } } });
  }
  function trialRating(score, plies) {
    // Atlas plays at about 1600: a win puts you above it, a long loss near it, a quick loss well below
    if (score === 1) return 1950;
    if (score === 0.5) return 1650;
    return plies < 50 ? 1050 : plies < 90 ? 1250 : 1400;
  }
  const currentIsBattle = () => {
    const st = T.state(), cq = st.meta && st.meta.ext && st.meta.ext.conquest;
    return !!(C && C.battle && cq && cq.cid === C.id && cq.bid === C.battle.bid && st.mode === "play" && !st.over);
  };
  function resolveBattle(score, plies = 0) {          // 1 win, 0 loss, 0.5 draw, for you
    const b = C.battle; if (!b) return;
    C.battle = null;
    if (b.kind === "trial") {
      const rating = trialRating(score, plies), retakes = (C.trial && C.trial.retakes) || 0;
      C.trial = { rating, score, retakes };
      chron(`The Trial against Atlas: ${score === 1 ? "a win" : score === 0.5 ? "a draw" : "a loss"}. Your rating is set near ${rating}; guardians far above it will come with help.`, "start");
      save(); return;
    }
    const x = R(b.region), H = houseOf(b.house);
    if (b.kind === "attack") {
      if (score === 1) {
        const was = x.owner; x.owner = "you"; C.stats.won++;
        const loot = 20 + 8 * Math.max(1, x.tier || 1) + (x.capital ? 40 : 0); C.gold += loot; b.loot = loot;
        if (S.conquestSpoils !== false) C.spoils = makeSpoils(x, b.guard);
        C.anim.push({ kind: "take", region: x.id, from: was });
        chron(`You took ${x.name} from ${houseOf(was).name}, beating ${b.guard}.${x.perk ? ` Its ${PERKS[x.perk].name} is yours.` : ""}`, "take");
        if (x.capital && was !== "wild") fall(was, x);
      } else if (score === 0) {
        C.resolve--; C.stats.lost++;
        chron(`${b.guard} held ${x.name} for ${H.name}. You lose a point of Resolve.`, "loss");
        if (C.resolve <= 0) { C.over = { won: false, at: Date.now() }; chron("Your Resolve is spent. The campaign is lost.", "end"); }
      } else { C.stats.drawn++; C.gold += 8; b.loot = 8; chron(`A draw at ${x.name}. ${H.name} keeps it, and your Resolve holds. +8 gold.`, "draw"); }
      if (!C.over) endTurn();
    } else {
      C.raid = null;
      if (score === 1) { C.stats.defended++; C.gold += 18; b.loot = 18; chron(`You held ${x.name} against ${H.name}'s raid (${b.guard}). +18 gold.`, "held"); }
      else if (score === 0) {
        x.owner = b.house; x.guard = b.guard; x.tier = Math.max(1, x.tier || 1); x.walls = 0; C.stats.fell++;
        C.anim.push({ kind: "lose", region: x.id, from: "you" });
        chron(`${x.name} fell to ${H.name}'s raid (${b.guard}).`, "lost");
      } else chron(`The raid on ${x.name} ended in a draw. ${H.name} pulls back.`, "held");
    }
    save();
  }
  function fall(house, capital) {
    C.alive[house] = false;
    const lands = C.regions.filter(x => x.owner === house);
    lands.forEach(x => { x.owner = "you"; C.anim.push({ kind: "fealty", region: x.id, from: house }); });
    C.resolve = Math.min(C.maxResolve, C.resolve + 1);
    chron(`${capital.name} has fallen. ${HOUSES[house].name} is broken, and ${lands.length ? `${lands.length} more land${lands.length === 1 ? "" : "s"} swear${lands.length === 1 ? "s" : ""} fealty to you` : "nothing else was left to it"}. +1 Resolve.`, "fall");
    if (HOUSE_IDS.every(h => !C.alive[h])) { C.over = { won: true, at: Date.now() }; chron("Every capital is yours. The island is yours.", "end"); }
  }
  function endTurn() {
    C.turn++;
    // taxes: a coin for each land you hold, three more for each Market
    C.gold += Math.min(30, mine().length + 3 * has("market"));
    if (S.conquestMuster !== false && C.turn % 5 === 0) {
      let n = 0;
      C.regions.forEach(x => {
        if (x.owner === "you" || x.owner === "wild" || !HOUSES[x.owner] || !C.alive[x.owner] || x.capital || (x.tier || 1) >= 5 || Math.random() > 0.35) return;
        x.tier = (x.tier || 1) + 1; x.guard = pickGuard(x.owner, x.tier, C.diff); n++;
      });
      if (n) chron(`The houses muster: ${n} of their land${n === 1 ? "'s guard grows" : "s' guards grow"} stronger. Their spoils grow richer too.`, "raid");
    }
    if (S.conquestRaids === false || C.over || C.turn < 3) return;
    const D = DIFF[C.diff] || DIFF.knight, r = Math.random();
    if (r > D.raid + Math.min(0.15, C.turn * 0.01)) return;
    // a house on your border raids a land of yours (never your home)
    const targets = mine().filter(x => !x.home && (x.walls || 0) < 2);
    const opts = [];
    for (const t of targets) for (const a of t.adj) { const o = R(a).owner; if (HOUSES[o] && C.alive[o]) opts.push({ t: t.id, from: a, house: o }); }
    if (!opts.length) return;
    const o = opts[Math.floor(Math.random() * opts.length)], src = R(o.from);
    C.raid = { region: o.t, from: o.from, house: o.house, guard: src.guard || pickGuard(o.house, 3, C.diff) };
    chron(`${HOUSES[o.house].name} marches from ${src.name} on ${R(o.t).name}.`, "raid");
  }
  function yieldRaid() {
    const rd = C.raid; if (!rd) return;
    const x = R(rd.region); x.owner = rd.house; x.guard = rd.guard; x.walls = 0; C.stats.fell++;
    C.anim.push({ kind: "lose", region: x.id, from: "you" });
    chron(`You gave up ${x.name} to ${HOUSES[rd.house].name} without a fight.`, "lost");
    C.raid = null; save();
  }

  // the end of a battle game
  T.on("gameover", info => {
    const cq = info && info.meta && info.meta.ext && info.meta.ext.conquest;
    if (!cq || !C || cq.cid !== C.id || !C.battle || cq.bid !== C.battle.bid) return;
    const h = info.meta.human, res = info.result;
    const score = res === "1/2-1/2" ? 0.5 : (res === "1-0") === (h === "w") ? 1 : 0;
    const x = R(C.battle.region), kind = C.battle.kind;
    resolveBattle(score, (info.moves || []).length);
    setTimeout(() => overButtons(score, x, kind), 90);
  });
  function overButtons(score, x, kind) {
    const box = $("#overSheet .sheetbtns"); if (!box) return;
    $("#overRematch").hidden = true;
    let b = $("#overConquest");
    if (!b) { b = document.createElement("button"); b.id = "overConquest"; b.className = "btn big primary"; box.appendChild(b); b.onclick = () => { $("#overSheet").hidden = true; open(); }; }
    b.hidden = false; b.textContent = "Back to the war table";
    $("#overNew").classList.remove("primary");
    let note = $("#overConquestNote");
    if (!note) { $("#overCard").insertAdjacentHTML("afterend", '<p class="cq-overnote" id="overConquestNote"></p>'); note = $("#overConquestNote"); }
    note.textContent = kind === "trial" ? `The Trial is done: your rating is set near ${C.trial ? C.trial.rating : "?"}.` : kind === "attack"
      ? (score === 1 ? `${x.name} is yours.` : score === 0 ? `${x.name} holds. You lose a point of Resolve (${C.resolve} left).` : `A draw: ${x.name} holds, your Resolve doesn't change.`)
      : (score === 1 ? `You held ${x.name}.` : score === 0 ? `${x.name} is lost.` : `The raid on ${x.name} is called off.`);
  }
  T.on("game", () => {
    const b = $("#overConquest"); if (b) b.hidden = true;
    const n = $("#overConquestNote"); if (n) n.remove();
    const nw = $("#overNew"); if (nw) nw.classList.add("primary");
  });

  // ---------------------------------------------------------------- the war table
  let wrap = null, sel = null, confirmEl = null, lastFocus = null;
  function build() {
    wrap = document.createElement("div");
    wrap.id = "conquest"; wrap.className = "conquest"; wrap.hidden = true;
    wrap.setAttribute("role", "dialog"); wrap.setAttribute("aria-label", "Conquest");
    wrap.innerHTML = `<header class="cq-top"><h2>Conquest</h2><div class="cq-meta"></div><div class="cq-actions">` +
      `<button class="cq-btn ghost" data-a="camp">War camp</button><button class="cq-btn ghost" data-a="chron">Chronicle</button><button class="cq-btn ghost" data-a="new">New campaign</button>` +
      `<button class="cq-btn" data-a="close" aria-label="Back to the board">Back to the board</button></div></header>` +
      `<div class="cq-body"><div class="cq-mapwrap"><svg class="cq-map" aria-label="The island"></svg><div class="cq-legend"></div></div><aside class="cq-side"></aside></div>` +
      `<div class="cq-modal" hidden></div>`;
    document.body.appendChild(wrap);
    wrap.addEventListener("click", onClick);
    wrap.addEventListener("keydown", e => {
      if (e.key === "Escape") { e.stopPropagation(); if (!$(".cq-modal", wrap).hidden && C && C.spoils && $(".cq-spoils", wrap)) return; if (!$(".cq-modal", wrap).hidden) modal(null); else if (sel !== null) { sel = null; paint(); } else close(); }
      if ((e.key === "Enter" || e.key === " ") && e.target.closest("[data-spoil]") && C && C.spoils) { e.preventDefault(); takeSpoil(+e.target.closest("[data-spoil]").dataset.spoil); return; }
      if ((e.key === "Enter" || e.key === " ") && e.target.closest(".cq-land")) { e.preventDefault(); select(+e.target.closest(".cq-land").dataset.id); }
    });
    const svg = $(".cq-map", wrap);
    svg.addEventListener("pointerover", e => { const g = e.target.closest(".cq-land"); svg.querySelectorAll(".cq-land.hov").forEach(x => x !== g && x.classList.remove("hov")); if (g) g.classList.add("hov"); });
    svg.addEventListener("pointerleave", () => svg.querySelectorAll(".cq-land.hov").forEach(x => x.classList.remove("hov")));
  }
  function open() {
    if (!wrap) build();
    if (!C) newCampaign(Math.floor(Math.random() * 1e9));
    if (!C) return;
    lastFocus = document.activeElement;
    document.querySelectorAll(".glint.on").forEach(g => g.classList.remove("on"));      // the hover light of the button that opened it
    wrap.hidden = false; document.body.classList.add("cq-open");
    sel = C.raid ? C.raid.region : null;
    drawMap(); paint();
    requestAnimationFrame(() => { wrap.classList.add("in"); playAnims(); });
    if (C.spoils) setTimeout(() => { if (C && C.spoils && wrap && !wrap.hidden) modal("spoils"); }, quiet() ? 0 : 1500);
    setTimeout(() => { const b = $(".cq-side .cq-btn.primary", wrap) || $('[data-a="close"]', wrap); if (b) b.focus({ preventScroll: true }); }, 60);
  }
  function close(quiet) {
    if (!wrap || wrap.hidden) return;
    wrap.classList.remove("in"); modal(null);
    const done = () => { wrap.hidden = true; document.body.classList.remove("cq-open"); };
    if (quiet || S.conquestAnim === false) done(); else setTimeout(done, 180);
    if (!quiet && lastFocus && lastFocus.focus) try { lastFocus.focus({ preventScroll: true }); } catch (e) { /* gone */ }
  }

  const tint = (hex, a) => {             // the colour of a land: its house colour over the dark of the table
    const n = parseInt(hex.slice(1), 16), base = [24, 32, 30];
    const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v, i) => Math.round(base[i] + (v - base[i]) * a));
    return `rgb(${c.join(",")})`;
  };
  const fillOf = x => tint(houseOf(x.owner).color, x.owner === "you" ? 0.62 : x.owner === "wild" ? 0.42 : 0.5);

  function drawMap() {
    const svg = $(".cq-map", wrap);
    if (!view || view.id !== C.id) {
      const all = C.regions.flatMap(x => x.hexes), isl = (C.islets || []).flat();
      const pts = all.concat(isl).map(h => center(...h.split(",").map(Number)));
      const minX = Math.min(...pts.map(p => p[0])) - SIZE * 2.2, maxX = Math.max(...pts.map(p => p[0])) + SIZE * 2.2;
      const minY = Math.min(...pts.map(p => p[1])) - SIZE * 2.2, maxY = Math.max(...pts.map(p => p[1])) + SIZE * 2.2;
      // a little terrain in some hexes: hills, woods, peaks
      const r = rng(C.seed + 99), glyphs = [];
      for (const x of C.regions) for (const h of x.hexes) {
        if (r() > 0.36) continue;
        const [cx, cy] = center(...h.split(",").map(Number)), k = r(), j = (r() - 0.5) * 8, jy = (r() - 0.5) * 6;
        const X = cx + j, Y = cy + jy;
        glyphs.push(k < 0.34 ? `<path d="M${X - 8} ${Y + 4}l5-8 3 4 2-3 6 7"/>` : k < 0.7 ? `<path d="M${X - 6} ${Y + 4}q3-6 6 0M${X} ${Y + 4}q3-5 6 0"/>`
          : `<path d="M${X - 3} ${Y + 5}v-3M${X - 3} ${Y - 4}a3 3 0 1 0 .01 0M${X + 4} ${Y + 5}v-3M${X + 4} ${Y - 3}a2.6 2.6 0 1 0 .01 0"/>`);
      }
      view = { id: C.id, box: [minX, minY, maxX - minX, maxY - minY], paths: C.regions.map(x => outline(x.hexes)), coast: outline(all),
        islets: (C.islets || []).map(outline).join(""), glyphs: glyphs.join("") };
    }
    const [bx, by, bw, bh] = view.box;
    svg.setAttribute("viewBox", `${bx} ${by} ${bw} ${bh}`);
    svg.innerHTML = `<defs>
      <filter id="cqGlow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="9"/></filter>
      <filter id="cqGrain"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" seed="${C.seed % 97}"/><feColorMatrix values="0 0 0 0 .7  0 0 0 0 .8  0 0 0 0 .85  0 0 0 .07 0"/></filter>
      <pattern id="cqWaves" width="46" height="22" patternUnits="userSpaceOnUse"><path d="M0 11q5.75-6 11.5 0t11.5 0 11.5 0 11.5 0" fill="none" stroke="rgba(150,200,220,.07)" stroke-width="1.2"/></pattern>
      <radialGradient id="cqSea" cx="50%" cy="45%" r="70%"><stop offset="0" stop-color="#14324A"/><stop offset=".65" stop-color="#0C1B26"/><stop offset="1" stop-color="#070F16"/></radialGradient>
      <clipPath id="cqLandClip"><path d="${view.coast}"/></clipPath>
    </defs>
    <rect x="${bx - 400}" y="${by - 400}" width="${bw + 800}" height="${bh + 800}" fill="url(#cqSea)"/>
    <rect x="${bx - 400}" y="${by - 400}" width="${bw + 800}" height="${bh + 800}" fill="url(#cqWaves)"/>
    <path d="${view.coast}${view.islets}" class="cq-shallows" filter="url(#cqGlow)"/>
    <path d="${view.islets}" class="cq-islet"/>
    <path d="${view.coast}" class="cq-landbase"/>
    <g class="cq-lands">${C.regions.map(x => `<g class="cq-land o-${x.owner}" data-id="${x.id}" tabindex="0" role="button" aria-label="${esc(x.name)}, ${esc(houseOf(x.owner).name)}"><path class="cq-fill" d="${view.paths[x.id]}" fill="${fillOf(x)}"/></g>`).join("")}</g>
    <g class="cq-flood"></g>
    <g class="cq-terrain" clip-path="url(#cqLandClip)">${view.glyphs}</g>
    <rect x="${bx}" y="${by}" width="${bw}" height="${bh}" filter="url(#cqGrain)" pointer-events="none" clip-path="url(#cqLandClip)"/>
    <g class="cq-borders">${C.regions.map(x => `<path data-id="${x.id}" d="${view.paths[x.id]}"/>`).join("")}</g>
    <path d="${view.coast}" class="cq-coast"/>
    <g class="cq-rings"></g>
    <g class="cq-marks"></g>
    <g class="cq-march"></g>`;
    paintMarks();
  }
  // labels, sigils, perks and the rings around lands you can march on
  function paintMarks() {
    const svg = $(".cq-map", wrap); if (!svg) return;
    svg.querySelectorAll(".cq-land").forEach(g => {
      const x = R(+g.dataset.id);
      g.setAttribute("class", `cq-land o-${x.owner}${attackable(x) ? " can" : ""}${sel === x.id ? " sel" : ""}${C.raid && C.raid.region === x.id ? " raided" : ""}`);
      $(".cq-fill", g).setAttribute("fill", fillOf(x));
      g.setAttribute("aria-label", `${x.name}, ${houseOf(x.owner).name}${x.perk ? ", " + PERKS[x.perk].name : ""}${attackable(x) ? ", you can march on it" : ""}`);
    });
    $(".cq-rings", svg).innerHTML = C.regions.filter(x => attackable(x) || sel === x.id || (C.raid && C.raid.region === x.id))
      .map(x => `<path class="cq-ring${sel === x.id ? " sel" : ""}${C.raid && C.raid.region === x.id ? " raid" : ""}${attackable(x) ? " can" : ""}" d="${view.paths[x.id]}"/>`).join("");
    const names = S.conquestNames !== false;
    $(".cq-marks", svg).innerHTML = C.regions.map(x => {
      const [lx, ly] = x.label, H = houseOf(x.owner), big = x.capital || x.home;
      const sig = x.home ? '<path d="M4 17 5.5 7l4 4L12 5l2.5 6 4-4L20 17zM4 20h16"/>' : x.capital ? H.sigil : "";
      const badge = sig ? `<g class="cq-sig${x.home ? " home" : ""}" transform="translate(${lx - 13} ${ly - (names ? 36 : 13)})"><circle cx="13" cy="13" r="15" fill="${x.owner === "you" ? "#2A2414" : "#121A22"}" stroke="${H.color}"/><g transform="translate(1 1)" fill="none" stroke="${H.color}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${sig}</g></g>` : "";
      const perk = x.perk && x.perk !== "capital" ? `<g class="cq-perk" transform="translate(${lx + (names ? x.name.length * 3.6 + 6 : -9)} ${ly - (names ? 15 : 9)}) scale(.75)"><circle cx="12" cy="12" r="12.5"/><g fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${PERKS[x.perk].icon}</g></g>` : "";
      const label = names ? `<text x="${lx}" y="${ly + 5}" class="cq-name${big ? " big" : ""}">${esc(x.name)}</text>` : "";
      return `<g class="cq-mark" data-id="${x.id}">${badge}${label}${perk}</g>`;
    }).join("");
  }

  // ---------------------------------------------------------------- the side panel
  const resolveHTML = () => Array.from({ length: Math.max(C.maxResolve, C.resolve) }, (_, k) =>
    `<i class="${k < C.resolve ? "on" : ""}"></i>`).join("");
  function botChip(name) {
    const i = levelIndex(name), L = T.LEVELS[i];
    return `<div class="cq-guard">${L ? T.botAvatar(L) : ""}<div><b>${esc(name)}</b><span>${L ? esc(L.tag || "") : ""}${ELO[name] ? ` · plays about ${ELO[name]}` : ""}</span></div></div>`;
  }
  const goldIcon = '<svg class="cq-coin" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v9M14.5 9.3c-.5-.8-1.4-1.3-2.5-1.3-1.5 0-2.6.8-2.6 2s1 1.6 2.6 2 2.6.9 2.6 2.1-1.1 2-2.6 2c-1.2 0-2.2-.5-2.7-1.4"/></svg>';
  const needTrial = () => C && !C.trial && S.conquestTrial !== false;
  function paint() {
    if (!wrap || wrap.hidden || !C) return;
    const D = DIFF[C.diff] || DIFF.knight, held = mine().length;
    $(".cq-meta", wrap).innerHTML = `<span class="cq-res" title="Resolve: you lose one with each attack you lose. At none, the campaign is lost.">${resolveHTML()}<em>Resolve</em></span>` +
      (S.conquestCamp !== false ? `<span class="cq-gold" title="Gold: spend it at the War camp">${goldIcon}<b>${C.gold}</b> gold</span>` : "") +
      `<span><b>${C.turn}</b> turn</span><span><b>${held}</b> of ${C.regions.length} lands</span>` +
      (C.trial && C.trial.rating ? `<span title="Set by the Trial against Atlas">rating <b>${C.trial.rating}</b></span>` : "") + `<span class="cq-diff">${D.label}</span>`;
    $(".cq-legend", wrap).innerHTML = ["you", ...HOUSE_IDS, "wild"].map(h => {
      const H = houseOf(h), n = C.regions.filter(x => x.owner === h).length, dead = HOUSES[h] && !C.alive[h];
      return `<span class="${dead ? "dead" : ""}"><i style="--c:${H.color}"></i>${esc(H.short || H.name)} <b>${dead ? "fallen" : n}</b></span>`;
    }).join("");
    $('[data-a="camp"]', wrap).hidden = S.conquestCamp === false;
    const side = $(".cq-side", wrap);
    let html = "";
    if (C.over) {
      const st = C.stats, days = Math.round((Date.now() - st.started) / 864e5);
      html += `<section class="cq-end ${C.over.won ? "won" : "lost"}"><h3>${C.over.won ? "The island is yours" : "The campaign is lost"}</h3>` +
        `<p>${C.over.won ? `Every capital fell to you in ${C.turn} turns.` : `Your Resolve ran out on turn ${C.turn}.`}</p>` +
        `<dl><div><dt>Battles won</dt><dd>${st.won}</dd></div><div><dt>Lost</dt><dd>${st.lost}</dd></div><div><dt>Raids held</dt><dd>${st.defended}</dd></div><div><dt>Lands held</dt><dd>${held}</dd></div></dl>` +
        `<p class="cq-small">${days >= 2 ? `Fought over ${days} days, on` : "On"} ${D.label}.</p><button class="cq-btn primary" data-a="newnow">Start a new campaign</button></section>`;
    } else if (C.battle) {
      const x = R(C.battle.region), here = currentIsBattle();
      html += `<section class="cq-alert"><h3>${C.battle.kind === "trial" ? "The Trial" : C.battle.kind === "attack" ? `The march on ${esc(x.name)}` : `The defence of ${esc(x.name)}`}</h3>` +
        `<p>${here ? "The game is under way on the board." : "The game was left before its end. You can play it again; nothing is lost."}</p>${botChip(C.battle.guard)}` +
        `<div class="cq-row">${here ? `<button class="cq-btn primary" data-a="close">Return to the game</button>` : `<button class="cq-btn primary" data-a="refight">Play it again</button>`}` +
        `<button class="cq-btn ghost" data-a="calloff">${C.battle.kind === "trial" ? "Leave it for now" : C.battle.kind === "attack" ? "Call it off" : "Give the land up"}</button></div></section>`;
    } else if (C.raid) {
      const x = R(C.raid.region), H = HOUSES[C.raid.house];
      html += `<section class="cq-alert raid" style="--c:${H.color}"><h3>${esc(H.name)} march on ${esc(x.name)}</h3>` +
        `<p>From ${esc(R(C.raid.from).name)}. Defend it in a game (you play Black, with an extra minute), or give it up.</p>${botChip(C.raid.guard)}` +
        `<div class="cq-row"><button class="cq-btn primary" data-a="defend">Defend ${esc(x.name)}</button><button class="cq-btn ghost" data-a="yield">Give it up</button></div></section>`;
    }
    if (C.spoils && !C.over) {
      html += `<section class="cq-alert spoils-wait" style="--c:${BANDS[C.spoils.band].col}"><h3>${esc(BANDS[C.spoils.band].name)} of ${esc(C.spoils.land)}</h3><p>Choose your reward before the next march.</p>` +
        `<div class="cq-row"><button class="cq-btn primary" data-a="spoils">Choose your spoils</button></div></section>`;
    }
    if (needTrial() && !C.battle && !C.over) {
      html += `<section class="cq-alert trial"><h3>The Trial</h3><p>Before the first march, one game against Atlas (about 1600) sets your rating. ` +
        `Guardians far above it then come with help: Tempo, an extra card, and against the strongest, a piece taken off their side.</p>${botChip("Atlas")}` +
        `<div class="cq-row"><button class="cq-btn primary" data-a="trial">Play the Trial</button><button class="cq-btn ghost" data-a="skiptrial">Skip it</button></div>` +
        `<p class="cq-small">You can retake it once in this campaign.</p></section>`;
    }
    if (sel !== null && !C.over) {
      const x = R(sel), H = houseOf(x.owner), can = attackable(x) && !C.battle && !C.raid && !needTrial() && !C.spoils;
      html += `<section class="cq-land-info" style="--c:${H.color}"><div class="cq-li-head"><h3>${esc(x.name)}</h3><span class="cq-owner"><i></i>${esc(H.name)}${x.capital ? " · capital" : x.home ? " · your home" : ""}</span></div>`;
      if (x.perk) html += `<div class="cq-perkcard"><svg viewBox="0 0 24 24">${PERKS[x.perk].icon}</svg><div><b>${PERKS[x.perk].name}</b><span>${PERKS[x.perk].text}</span></div></div>`;
      else if (!x.home) html += `<p class="cq-small">No perk: open country.</p>`;
      if (x.owner !== "you") {
        html += `<div class="cq-tier"><span>Guardian</span>${"<i></i>".repeat(Math.max(1, x.tier || 1))}</div>${botChip(x.guard)}`;
        if (can) {
          const p = perksForBattle("attack");
          const bits = [];
          if (S.conquestCards !== false && S.cardsOn !== false) { bits.push(`${p.hand} cards`); if (p.tempo) bits.push(`+${p.tempo} Tempo`); if (p.cards.length) bits.push(p.cards.map(c => T.cards && T.cards.CARD[c] ? T.cards.CARD[c].name : c).join(", ")); }
          if (p.minutes && S.conquestClock !== "none") bits.push(`+${p.minutes} min`);
          const aid = aidFor(x.guard), odds = [];
          if (aid && aid.odds) odds.push(ODDS_NAME[aid.odds]);
          if (C.next.mercs && !(aid && aid.odds === "n")) odds.push("knight");
          if (x.capital && C.relics.siege && !(aid && aid.odds === "r")) odds.push("rook");
          { const bd = bandOf(x, x.guard); html += `<div class="cq-band b${bd}" style="--bc:${BANDS[bd].col}">${esc(BANDS[bd].name)} if you take it</div>`; }
          if (aid) html += `<div class="cq-aid"><b>Help for your rating</b> (${x.guard} is about ${aid.gap} above you): +1 Tempo${aid.cards ? ", one more card" : ""}${aid.odds ? `, and ${x.guard} starts without a ${ODDS_NAME[aid.odds]}` : ""}.</div>`;
          if (odds.length && !(aid && aid.odds && odds.length === 1)) html += `<p class="cq-small">${x.guard} starts without: ${odds.join(", ")}.</p>`;
          html += `<p class="cq-small">You play White${viaSea(x) ? ", landing from the sea" : ""}${S.conquestClock && S.conquestClock !== "none" ? `, ${S.conquestClock}` : ", no clock"}${bits.length ? `. Your lands give you ${bits.join(" · ")}` : ""}.</p>` +
            `<button class="cq-btn primary big" data-a="march">March on ${esc(x.name)}</button>`;
        } else if (needTrial() && attackable(x)) html += `<p class="cq-small">Play or skip the Trial first.</p>`;
        else if (!C.battle && !C.raid) html += `<p class="cq-small">Not on your border yet. Take a land next to it first${has("harbor") ? "" : ", or a Harbor to cross by sea"}.</p>`;
      } else {
        html += `<p class="cq-small">${x.home ? "Your home. It can't be raided." : (x.walls || 0) >= 2 ? "Yours, behind high walls: no house will raid it." : "Yours. A house on its border may raid it."}</p>`;
        if (!x.home && S.conquestCamp !== false) {
          const w = x.walls || 0;
          html += `<div class="cq-walls"><span>Walls ${"<i class=on></i>".repeat(w)}${"<i></i>".repeat(2 - w)}</span>` +
            (w < 2 ? `<button class="cq-btn small" data-a="walls"${C.gold < WALL_PRICE[w] ? " disabled" : ""}>${w ? "Raise them" : "Build walls"} · ${WALL_PRICE[w]} gold</button>` : `<em>High walls</em>`) + `</div>` +
            `<p class="cq-small">${w ? `Defending here: +${w} Tempo, +${w} min.` : "Walls: +1 Tempo and +1 minute when you defend it; high walls stop raids."}</p>`;
        }
      }
      html += `</section>`;
    } else if (!C.over && !C.battle && !C.raid) {
      const can = C.regions.filter(attackable).length;
      html += `<section class="cq-hint"><h3>Your move</h3><p>Choose a land with a glowing border to march on it. ${can} land${can === 1 ? " is" : "s are"} in reach.</p>` +
        (C.trial && C.trial.rating && (C.trial.retakes || 0) < 1 ? `<p class="cq-small">Rating ${C.trial.rating} from the Trial. <button class="linkbtn" data-a="retrial">Retake the Trial</button> (once)</p>` : "") +
        `<p class="cq-small">Take a house's capital and all its lands swear fealty to you. Take all four to win.</p></section>`;
    }
    if (C.warCards.length || Object.keys(C.boons).length) {
      const bl = [C.boons.tempo ? `+${C.boons.tempo} Tempo` : "", C.boons.minutes ? `+${C.boons.minutes} min` : "", C.boons.host ? "+1 card" : "", C.boons.oath ? "Hero's oath" : "", C.boons.crown ? "Crown" : ""].filter(Boolean);
      html += `<section class="cq-war"><h4>Your war chest</h4>${C.warCards.length ? `<div class="cq-warcards">${C.warCards.map(c => T.cards ? T.cards.cardHTML(c, " mini", 'tabindex="-1"') : "").join("")}</div>` : ""}` +
        (bl.length ? `<p class="cq-small">Boons: ${bl.join(" · ")}</p>` : "") + `</section>`;
    }
    html += `<section class="cq-houses">${HOUSE_IDS.map(h => {
      const H = HOUSES[h], cap = R(C.capOf[h]), n = C.regions.filter(x => x.owner === h).length;
      return `<button class="cq-house${C.alive[h] ? "" : " dead"}" data-cap="${cap.id}" style="--c:${H.color}"><svg viewBox="0 0 24 24">${H.sigil}</svg><span><b>${esc(H.name)}</b><em>${C.alive[h] ? `${n} land${n === 1 ? "" : "s"} · capital ${esc(cap.name)}` : "Fallen"}</em></span></button>`;
    }).join("")}</section>`;
    html += `<section class="cq-chron"><h4>Chronicle</h4><ol>${C.log.slice(0, 5).map(l => `<li class="k-${l.kind}"><span>${l.turn}</span>${esc(l.text)}</li>`).join("")}</ol></section>`;
    side.innerHTML = html;
    paintMarks();
  }
  function select(id) {
    sel = sel === id ? null : id; paint();
    // on a phone the panel is under the map: bring the land's details into view
    if (sel !== null && matchMedia("(max-width: 900px)").matches) { const el = $(".cq-land-info", wrap); if (el) el.scrollIntoView({ behavior: quiet() ? "auto" : "smooth", block: "nearest" }); }
  }

  function onClick(e) {
    const sp = e.target.closest("[data-spoil]");
    if (sp && C && C.spoils) { takeSpoil(+sp.dataset.spoil); return; }
    const land = e.target.closest(".cq-land, .cq-mark");
    if (land && !e.target.closest(".cq-side")) { select(+land.dataset.id); return; }
    const hb = e.target.closest(".cq-house"); if (hb) { select(+hb.dataset.cap); return; }
    const b = e.target.closest("[data-a]"); if (!b) return;
    const a = b.dataset.a;
    if (a === "close") close();
    else if (a === "march" && sel !== null) march(sel);
    else if (a === "defend" && C.raid) fight(C.raid.region, "defend", C.raid.house);
    else if (a === "yield") { const id = C.raid && C.raid.region; yieldRaid(); sel = id; drawMap(); paint(); playAnims(); }
    else if (a === "refight" && C.battle && C.battle.kind === "trial") { C.battle = null; startTrial(false); }
    else if (a === "calloff" && C.battle && C.battle.kind === "trial") { C.battle = null; save(); paint(); }
    else if (a === "trial") startTrial(false);
    else if (a === "retrial" && C.trial && (C.trial.retakes || 0) < 1) startTrial(true);
    else if (a === "skiptrial") { C.trial = { rating: null, skipped: true, retakes: 0 }; chron("You skipped the Trial: no help against the strongest guardians.", "start"); save(); paint(); }
    else if (a === "camp") modal("camp");
    else if (a === "spoils" && C.spoils) modal("spoils");
    else if (a === "buyrelic") buy("relic", b.dataset.id);
    else if (a === "buysupply") buy("supply", b.dataset.id);
    else if (a === "walls" && sel !== null) buy("walls", sel);
    else if (a === "refight" && C.battle) { const bt = C.battle; C.next = { ...(bt.used || {}), ...C.next }; if (bt.kind === "defend") C.raid = C.raid || { region: bt.region, from: bt.region, house: bt.house, guard: bt.guard }; fight(bt.region, bt.kind, bt.house); }
    else if (a === "calloff" && C.battle) {
      const bt = C.battle; C.battle = null;
      if (bt.kind === "attack") { chron(`You called off the march on ${R(bt.region).name}.`, "draw"); endTurn(); }
      else { C.raid = { region: bt.region, from: bt.region, house: bt.house, guard: bt.guard }; yieldRaid(); }
      save(); drawMap(); paint(); playAnims();
    }
    else if (a === "chron") modal("chron");
    else if (a === "new") modal("new");
    else if (a === "newnow") { newCampaign(Math.floor(Math.random() * 1e9)); sel = null; drawMap(); paint(); modal(null); }
    else if (a === "modalclose") modal(null);
  }
  function buy(kind, id) {
    const cost = kind === "relic" ? RELICS[id].price : kind === "supply" ? SUPPLIES[id].price : WALL_PRICE[(R(id).walls || 0)];
    if (cost == null) return;
    if (C.gold < cost) { T.toast(`That costs ${cost} gold: you have ${C.gold}. Battles and taxes bring more.`, 2400); return; }
    if (kind === "relic") {
      if (C.relics[id]) return;
      C.relics[id] = true;
      if (id === "veteran") { C.maxResolve++; C.resolve = Math.min(C.maxResolve, C.resolve + 1); }
      chron(`You bought the ${RELICS[id].name}.`, "take");
    } else if (kind === "supply") {
      if (id === "rally") { if (C.resolve >= C.maxResolve) { T.toast("Your Resolve is already full.", 1800); return; } C.resolve++; }
      else if (C.next[id]) { T.toast("You already have that for the next battle.", 1800); return; }
      else C.next[id] = true;
      chron(`${SUPPLIES[id].name}: ${SUPPLIES[id].text}`, "take");
    } else {
      const x = R(id); if (x.owner !== "you" || x.home || (x.walls || 0) >= 2) return;
      x.walls = (x.walls || 0) + 1;
      chron(`Walls ${x.walls === 2 ? "raised high" : "built"} at ${x.name}.`, "take");
    }
    C.gold -= cost; save(); sfx("take");
    if (kind === "walls") { drawMap(); paint(); } else { modal("camp"); paint(); }
  }
  function modal(kind) {
    const m = $(".cq-modal", wrap); if (!m) return;
    if (!kind) { m.hidden = true; m.innerHTML = ""; return; }
    if (kind === "chron") m.innerHTML = `<div class="cq-dialog wide chron"><h3>Chronicle</h3><ol class="cq-chronlist">${C.log.map(l => `<li class="k-${l.kind}"><span>Turn ${l.turn}</span>${esc(l.text)}</li>`).join("")}</ol><div class="cq-row end"><button class="cq-btn" data-a="modalclose">Close</button></div></div>`;
    if (kind === "spoils" && C.spoils) {
      const sp = C.spoils, B = BANDS[sp.band];
      m.innerHTML = `<div class="cq-dialog spoils b${sp.band}" style="--bc:${B.col}" role="dialog" aria-label="Spoils of ${esc(sp.land)}"><h3>${esc(B.name)} of ${esc(sp.land)}</h3>` +
        `<p class="cq-small">Choose one. Harder lands give better spoils: a guardian's tier, a capital, a guardian far above your rating.</p>` +
        `<div class="cq-spoils">${sp.offers.map(offerHTML).join("")}</div>` +
        (C.warCards.length ? `<p class="cq-small">Your war cards: ${C.warCards.map(c => esc(T.cards.CARD[c].name)).join(", ")} (at most ${MAX_WAR}).</p>` : "") + `</div>`;
      m.hidden = false;
      const first = $(".cq-spoil", m); if (first) first.focus({ preventScroll: true });
      if (!quiet() && T.cardfx) { const r = m.querySelector(".cq-dialog").getBoundingClientRect(); setTimeout(() => T.cardfx.burstAt(r.left + r.width / 2, r.top + 40, B.col, sp.band === 3 ? 1.6 : 1), 120); }
      sfx("take");
      return;
    }
    if (kind === "camp") m.innerHTML = `<div class="cq-dialog wide camp"><h3>War camp <span class="cq-goldbig">${goldIcon}${C.gold} gold</span></h3>` +
      `<p class="cq-small">Gold comes from battles (more for stronger guardians and capitals) and from taxes each turn: one per land, three per Market.</p>` +
      `<h4>Relics <small>kept for the whole campaign</small></h4><div class="cq-shop">${Object.entries(RELICS).map(([id, r]) =>
        `<div class="cq-item${C.relics[id] ? " owned" : ""}"><svg viewBox="0 0 24 24">${r.icon}</svg><div><b>${esc(r.name)}</b><span>${esc(r.text)}</span></div>` +
        (C.relics[id] ? `<em>Yours</em>` : `<button class="cq-btn small" data-a="buyrelic" data-id="${id}"${C.gold < r.price ? " disabled" : ""}>${r.price} gold</button>`) + `</div>`).join("")}</div>` +
      `<h4>Supplies <small>for the next battle</small></h4><div class="cq-shop">${Object.entries(SUPPLIES).map(([id, r]) =>
        `<div class="cq-item${C.next[id] ? " owned" : ""}"><div><b>${esc(r.name)}</b><span>${esc(r.text)}</span></div>` +
        (C.next[id] ? `<em>Ready</em>` : `<button class="cq-btn small" data-a="buysupply" data-id="${id}"${C.gold < r.price ? " disabled" : ""}>${r.price} gold</button>`) + `</div>`).join("")}</div>` +
      `<p class="cq-small">Walls are built on a land of yours: choose it on the map. Walls give you Tempo and time when you defend it; high walls stop raids on it.</p>` +
      `<div class="cq-row end"><button class="cq-btn" data-a="modalclose">Close</button></div></div>`;
    if (kind === "new") m.innerHTML = `<div class="cq-dialog"><h3>Start a new campaign?</h3><p>A new island, new houses and full Resolve. ${C && !C.over ? "This campaign will be lost." : ""}</p>` +
      `<p class="cq-small">Difficulty: ${DIFF[S.conquestDifficulty] ? DIFF[S.conquestDifficulty].label : "Knight"} (Settings, Conquest).</p><div class="cq-row end"><button class="cq-btn ghost" data-a="modalclose">Keep this one</button><button class="cq-btn primary" data-a="newnow">Start a new campaign</button></div></div>`;
    m.hidden = false;
    const f = $(".cq-btn.primary, .cq-btn", m); if (f) f.focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------- motion
  const quiet = () => S.conquestAnim === false || matchMedia("(prefers-reduced-motion: reduce)").matches;
  function march(id) {
    const x = R(id);
    if (quiet()) { fight(id, "attack"); return; }
    // the army sets out from the nearest land of yours (or a harbour)
    const from = x.adj.map(R).filter(a => a.owner === "you")[0] || mine().filter(a => a.perk === "harbor")[0] || R(C.home);
    const [ax, ay] = from.label, [bx, by] = x.label, mx = (ax + bx) / 2 - (by - ay) * 0.25, my = (ay + by) / 2 + (bx - ax) * 0.25;
    const g = $(".cq-march", wrap);
    g.innerHTML = `<path class="cq-route" d="M${ax} ${ay}Q${mx} ${my} ${bx} ${by}"/><g class="cq-army"><circle r="11"/><path d="M-4 5V-6l8 3-8 3"/></g>`;
    const path = $(".cq-route", g), army = $(".cq-army", g), len = path.getTotalLength();
    path.style.strokeDasharray = `${len}`; path.style.strokeDashoffset = `${len}`;
    path.animate([{ strokeDashoffset: len }, { strokeDashoffset: 0 }], { duration: 650, easing: "ease-in-out", fill: "forwards" });
    const t0 = performance.now();
    const step = t => {
      const k = Math.min(1, (t - t0) / 650), e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2, p = path.getPointAtLength(len * e);
      army.setAttribute("transform", `translate(${p.x} ${p.y})`);
      if (k < 1) requestAnimationFrame(step); else setTimeout(() => fight(id, "attack"), 260);
    };
    requestAnimationFrame(step);
    sfx("march");
  }
  // lands that changed hands fill with the new colour from the side they were taken
  function playAnims() {
    if (!C || !C.anim.length) return;
    const list = C.anim.splice(0); save();
    if (quiet()) { paint(); return; }
    const svg = $(".cq-map", wrap), fl = $(".cq-flood", svg);
    list.forEach((a, n) => {
      const x = R(a.region), g = svg.querySelector(`.cq-land[data-id="${x.id}"] .cq-fill`); if (!g) return;
      const from = x.adj.map(R).find(o => o.owner === x.owner && o.id !== x.id) || x;
      const [sx, sy] = from === x ? x.label : [(from.label[0] + x.label[0]) / 2, (from.label[1] + x.label[1]) / 2];
      const prev = fillOf({ owner: a.from || "wild" });
      const id = "cqc" + x.id + "_" + n;
      const reach = Math.max(...x.hexes.map(h => { const [cx, cy] = center(...h.split(",").map(Number)); return Math.hypot(cx - sx, cy - sy); })) + SIZE * 1.5;
      fl.insertAdjacentHTML("beforeend", `<clipPath id="${id}"><path d="${view.paths[x.id]}"/></clipPath><g clip-path="url(#${id})" data-f="${id}"><path d="${view.paths[x.id]}" fill="${prev}"/><circle cx="${sx}" cy="${sy}" r="0" fill="${fillOf(x)}"/><circle class="cq-wave" cx="${sx}" cy="${sy}" r="0"/></g>`);
      const grp = fl.querySelector(`[data-f="${id}"]`), c1 = grp.querySelectorAll("circle")[0], c2 = grp.querySelectorAll("circle")[1];
      const delay = 250 + n * 260, dur = 1100, t0 = performance.now() + delay;
      const step = t => {
        const k = Math.max(0, Math.min(1, (t - t0) / dur)), e = 1 - (1 - k) ** 3;
        c1.setAttribute("r", (reach * e).toFixed(1)); c2.setAttribute("r", (reach * e).toFixed(1)); c2.style.opacity = String(1 - k);
        if (k < 1) requestAnimationFrame(step); else setTimeout(() => grp.remove(), 60);
      };
      requestAnimationFrame(step);
      setTimeout(() => sfx(a.kind === "lose" ? "lose" : "take"), delay);
      if (T.cardfx && a.kind !== "lose") setTimeout(() => {
        try { const pt = svg.createSVGPoint(); pt.x = x.label[0]; pt.y = x.label[1]; const sp = pt.matrixTransform(svg.getScreenCTM()); T.cardfx.burstAt(sp.x, sp.y, a.kind === "fealty" ? "#E8C468" : "#FFE9A8", a.kind === "fealty" ? 0.8 : 1.2); } catch (e) { /* off screen */ }
      }, delay + 120);
    });
  }
  function sfx(kind) {
    if (!S.sound) return;
    const A = window.AudioKit; if (!A || !A.ensure || !A.ensure()) return;
    const ctx = A.ctx(), out = A.bus("sfx"), t = ctx.currentTime;
    const tone = (f, at, dur, type, g0, glide) => {
      const o = ctx.createOscillator(), g = ctx.createGain(); o.type = type; o.frequency.setValueAtTime(f, t + at);
      if (glide) o.frequency.exponentialRampToValueAtTime(f * glide, t + at + dur);
      g.gain.setValueAtTime(0.0001, t + at); g.gain.exponentialRampToValueAtTime(g0, t + at + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t + at + dur);
      o.connect(g).connect(out); o.start(t + at); o.stop(t + at + dur + 0.05);
    };
    if (kind === "march") { [0, 0.16, 0.32].forEach((d, i) => tone(110 + i * 4, d, 0.14, "triangle", 0.18)); tone(196, 0.45, 0.5, "sawtooth", 0.05, 1.5); }
    if (kind === "take") { [392, 494, 587, 784].forEach((f, i) => tone(f, i * 0.09, 0.7, "triangle", 0.07)); }
    if (kind === "lose") { [330, 262, 196].forEach((f, i) => tone(f, i * 0.14, 0.6, "sine", 0.09)); }
  }

  // ---------------------------------------------------------------- the menu
  if (T.hub) T.hub.add({ order: 22, title: "Conquest", desc: "Take the island land by land from four bot houses",
    open: () => { if (S.conquestOn === false) { T.toast("Conquest is off (Settings, Conquest)", 2200); return; } open(); },
    icon: '<svg viewBox="0 0 24 24"><path d="M4 6.5 9 4l6 2.5L20 4v13.5L15 20l-6-2.5L4 20z"/><path d="M9 4v13.5M15 6.5V20"/><path d="m11.5 10 1.5 1.5 2.5-3"/></svg>',
    sub: () => (C ? (C.over ? (C.over.won ? "Won. Start another island" : "Lost. Start another island") : C.raid ? `A raid on ${R(C.raid.region).name}!` : `Turn ${C.turn} · ${mine().length} of ${C.regions.length} lands · ${C.resolve} Resolve`) : ""),
    hidden: () => S.conquestOn === false });
  T.on("settings", k => { if (wrap && !wrap.hidden && (!k || /^conquest/.test(k))) { paintMarks(); paint(); } });
  T.botElo = n => ELO[n] || 0;
  T.conquest = { open, close, state: () => C, newCampaign: s => { newCampaign(s ?? Math.floor(Math.random() * 1e9)); if (wrap && !wrap.hidden) { drawMap(); paint(); } }, resolve: s => { resolveBattle(s); }, HOUSES, PERKS };
})();
