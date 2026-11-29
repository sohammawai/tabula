/* Tabula play app (v3).
   The browser keeps the game (chess.js); the server searches on request over
   a websocket. Board: animated pieces, drag or click, right-click arrows and
   marks, premoves (including recaptures, shown on the board), promotion
   picker. Play: nine strength levels, clocks, hints, draw offers, resign,
   rematch. Analysis: multi-line engine output, engine arrows, PGN/FEN import.
   Game review: accuracy, move classification, evaluation graph, best-move
   arrows. History of finished games (stored in this browser). */
"use strict";
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const FILES = "abcdefgh";
  const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  const BOARDS = {
    travertine: ["#F1E4CC", "#AD9273", "Travertine", "stone"],
    jade: ["#D8E5D6", "#54766C", "Jade marble", "marble"],
    smokedOak: ["#D7B68A", "#765744", "Smoked oak", "wood"],
    graphite: ["#E8EAED", "#A3ABB5", "Graphite"], green: ["#EBECD0", "#739552", "Green"],
    walnut: ["#EDD6B0", "#B88762", "Walnut"], ocean: ["#DEE8F2", "#7896B8", "Ocean"],
    slate: ["#C9CFD8", "#69778C", "Slate"], rose: ["#F3E4E1", "#C38D8F", "Rose"],
    sand: ["#F0E5CF", "#C4A47A", "Sand"], night: ["#8C96A6", "#4B5466", "Night"],
    prism: ["#A3B0D6", "#444F79", "Prism glass", "prism"],
    midnight: ["#D6E0F5", "#5E7BBC", "Midnight"],
    brown: ["#F0D9B5", "#B58863", "Brown"], icy: ["#DDE8EE", "#7FA3BA", "Icy sea"], purple: ["#ECE6F7", "#8C79C2", "Purple"],
    coral: ["#F7E6DA", "#D98472", "Coral"], tournament: ["#EEEED2", "#6E9A5C", "Tournament"], bubblegum: ["#FDEAF1", "#EE93B5", "Bubblegum"],
    sky: ["#EDF6FD", "#8DB8E2", "Sky"], olive: ["#E9E7CB", "#8C8B52", "Olive"], cherry: ["#F4DEDC", "#A2514E", "Cherry"],
    dusk: ["#CFC8DE", "#6F5F8E", "Dusk"], mint: ["#E4F3EA", "#6DAF8E", "Mint"],
    wood: ["#E8C595", "#A86F3B", "Wood", "wood"], marble: ["#EBEAE6", "#8C979A", "Marble", "marble"], stone: ["#D3CFC6", "#7F786D", "Stone", "stone"],
    linen: ["#F0E8D9", "#BDA683", "Linen", "linen"], metal: ["#D9DDE2", "#7D8694", "Metal", "metal"], glass: ["rgba(235,244,255,.62)", "rgba(80,120,190,.58)", "Glass", "glass"],
    neon: ["#1B1F3B", "#0E1126", "Neon", "neon"], pixel: ["#CFE0A0", "#5F8C3E", "8-bit", "pixel"],
  };
  const PIECESETS = (window.TabulaPieces && TabulaPieces.names) || { tabula: "Tabula" };
  const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  const START_COUNT = { q: 1, r: 2, b: 2, n: 2, p: 8 };
  const ARROW = { o: "rgba(255,170,0,0.82)", g: "rgba(21,120,27,0.80)", r: "rgba(210,40,40,0.82)",
                  b: "rgba(0,110,220,0.80)", e: "rgba(0,110,220,0.68)", e2: "rgba(0,110,220,0.30)", best: "rgba(27,170,107,0.85)",
                  spot: "rgba(30,140,255,0.88)" };
  // Bots. The index is stored with saved games, so only ever append.
  const LEVELS = [
    { name: "Pip", tag: "Beginner", desc: "Plays on instinct, loosely", nodes: 1, temp: 1.6, hue: 145,
      bio: "Just learned how the knight moves. Plays whatever looks fun and leaves pieces hanging." },
    { name: "Nova", tag: "Novice", desc: "Instinct, a bit steadier", nodes: 1, temp: 0.9, hue: 175,
      bio: "Knows the rules and the basic ideas, but still drops a piece now and then." },
    { name: "Casey", tag: "Casual", desc: "Instinct, mostly sensible", nodes: 1, temp: 0.45, hue: 200,
      bio: "A relaxed player: sensible moves by feel, without calculating much." },
    { name: "Iris", tag: "Intermediate", desc: "Looks a little ahead", nodes: 32, temp: 0.3, hue: 265,
      bio: "Looks a couple of moves ahead and punishes loose pieces." },
    { name: "Kit", tag: "Club", desc: "Short search", nodes: 120, temp: 0.15, hue: 295,
      bio: "A solid club player who likes clean, simple chess." },
    { name: "Atlas", tag: "Advanced", desc: "Medium search", nodes: 400, temp: 0.06, hue: 20,
      bio: "Patient and positional. Hard to trick, happy to grind." },
    { name: "Echo", tag: "Expert", desc: "Deeper search", nodes: 1500, temp: 0, hue: 38, lc0: true,
      bio: "Calculates deeply and rarely misses a tactic." },
    { name: "Maestro", tag: "Master", desc: "2 seconds per move", time: 2, temp: 0, hue: 0, lc0: true,
      bio: "Two seconds of thought per move and master-level judgement." },
    { name: "Tabula", tag: "Full strength", desc: "lc0 search · your settings", full: true, king: true, lc0: true,
      bio: "The engine itself: Tabula's network in lc0's fast search, using your time settings. It won't repeat a move it once lost points with in the same position." },
    { name: "Mr. Brilliant", tag: "Max strength", desc: "Hunts sound sacrifices, forcing checks and attacks on your king.",
      full: true, sf: true, lc0: true, brilliant: true, star: true, gtag: "Max",
      bio: "Stockfish 19 at full strength, thinking longer than anyone else. Every sacrifice on the board gets screened, the best ones get a deep search, and he plays one only when Stockfish says it is sound (within his selected playing-style margin). The board will let you know." },
    // ---- the Stockfish line: Stockfish 19 held to a playing strength (UCI_Elo), then at full power
    { name: "Minnow", tag: "1400", desc: "Stockfish 19 · 1400", sf: true, elo: 1400, time: 0.5, hue: 190, fish: true,
      bio: "Stockfish 19 held back to about 1400. Plays real moves, misses deeper ideas." },
    { name: "Perch", tag: "1800", desc: "Stockfish 19 · 1800", sf: true, elo: 1800, time: 0.6, hue: 170, fish: true,
      bio: "Stockfish 19 at about 1800: a strong club player with good tactics." },
    { name: "Pike", tag: "2200", desc: "Stockfish 19 · 2200", sf: true, elo: 2200, time: 0.8, hue: 150, fish: true,
      bio: "Stockfish 19 at about 2200, master level. Punishes loose play." },
    { name: "Barracuda", tag: "2600", desc: "Stockfish 19 · 2600", sf: true, elo: 2600, time: 1, hue: 215, fish: true,
      bio: "Stockfish 19 at about 2600, grandmaster strength." },
    { name: "Marlin", tag: "3000", desc: "Stockfish 19 · 3000", sf: true, elo: 3000, time: 1, hue: 235, fish: true,
      bio: "Stockfish 19 at about 3000, the top of what it can be held to while still feeling human-ish." },
    { name: "Stockfish", tag: "Full strength", desc: "Stockfish 19 · your settings", sf: true, full: true, hue: 205, fish: true, big: true, gtag: "Full",
      bio: "Stockfish 19 with nothing held back, using your time settings: every core but two, 1 GB of hash. The strongest chess engine there is." },
    { name: "Boa", tag: "Max · Defensive", gtag: "Defensive", desc: "Stockfish 19 at full power, playing to squeeze", sf: true, full: true, style: "defensive", think: 1.3,
      hue: 150, shield: true,
      bio: "Full-strength Stockfish 19 with a constrictor's style. From the moves that are as good as the best, he always takes the one with the lowest chance of losing: nothing hanging, a safe king, no sacrifices, fewer and fewer moves left for you. Ahead, he trades down and slowly squeezes." },
    // ---- Stockfish personalities (engine/styles.py): full strength, one search line like plain Stockfish, then
    // half as long again comparing its top moves; it picks by taste only among moves practically as good as the best
    { name: "Hawk", tag: "Max · Attacking", gtag: "Attacker", desc: "Stockfish 19 at full power, playing for your king", sf: true, full: true, style: "attacker",
      hue: 8, icon: "q", voice: "hawk",
      bio: "Full-strength Stockfish 19 that goes for the king. Of the moves as good as the best, he takes the one that brings more pieces toward your king, opens lines at it, storms with pawns and checks. He keeps the queens on. Big sacrifices he leaves to Mr. Brilliant." },
    { name: "Glacier", tag: "Max · Grinding", gtag: "Grinder", desc: "Stockfish 19 at full power, grinding you down", sf: true, full: true, style: "grinder",
      hue: 195, icon: "k", voice: "glacier",
      bio: "Full-strength Stockfish 19 that wins slowly. A little ahead, he trades pieces, swaps queens and heads for the endgame, where his king walks up and his passed pawns roll. He gives nothing away and leaves you nothing to do." },
    { name: "Fox", tag: "Max · Swindler", gtag: "Swindler", desc: "Stockfish 19 at full power, hard to put away", sf: true, full: true, style: "swindler",
      hue: 28, icon: "n", voice: "fox",
      bio: "Full-strength Stockfish 19 that never goes quietly. When he is worse, he looks at each defence from your side of the board and picks the one that leaves you the most ways to go wrong: traps, only-moves, tricks. Winning a won game against him takes care." },
    { name: "Corsair", tag: "Max · Gambits", gtag: "Gambiteer", desc: "Stockfish 19 at full power, playing gambits", sf: true, full: true, style: "gambiteer",
      hue: 280, icon: "p", voice: "corsair",
      bio: "Full-strength Stockfish 19 with a pirate's openings: King's and Danish Gambits, Evans and Smith-Morra with White; Marshall, Benko, Albin and Budapest with Black. After that he plays for development and open lines, and gives a pawn for the initiative when it's sound." },
    { name: "Bastion", tag: "Max · Fortress", gtag: "Fortress", desc: "Stockfish 19 at full power, building walls", sf: true, full: true, style: "fortress",
      hue: 45, icon: "r", voice: "bastion",
      bio: "Full-strength Stockfish 19 that is happy with a draw. Of the moves as good as the best, he takes the one with the best drawing chances: pawns locked, files closed, your pieces with nowhere to go. A good sparring partner for learning to break down a defence. Clearly ahead, he wins it." },
    // ---- signature bots, made to beat people: Tabby (engine/cat.py) and Nemesis (engine/nemesis.py).
    // Their settings live in S.cat and S.nemesis (their own sheets); refreshSignature() keeps name and tag in step.
    { name: "Tabby", tag: "1500?", gtag: "Cat", desc: "Plays like a club player, wins like Stockfish", sf: true, full: true, style: "cat", cat: true,
      hue: 30, icon: "cat", voice: "cat",
      bio: "She says she only just learned how the horsey moves, and for a while she plays like it. Then you notice you're losing. Tabby wears the disguise of a club player, but full-strength Stockfish checks every move she makes: level, she plays the most human of the best moves; clearly ahead, she plays with you; and she never lets go." },
    { name: "Nemesis", tag: "Knows you", gtag: "Nemesis", desc: "Built from your own games", sf: true, full: true, style: "nemesis", nemesis: true,
      hue: 352, icon: "eye", voice: "nemesis",
      bio: "Nemesis has studied your games: the openings you score worst in, the kinds of positions where you lose the most points, the exact moves you got wrong. It steers every game there, at full strength or at your level. Its file on you is in Menu → Nemesis." },
  ];
  const TABULA_LINE = [8, 7, 6, 5, 4, 3, 2, 1, 0], SF_LINE = [9, 16, 15, 14, 13, 12, 11, 10], STYLE_LINE = [17, 18, 19, 20, 21], SIGNATURE_LINE = [22, 23];
  const BOT_BASE = 100;
  let CUSTOM = [];
  // A bot made in "Your bots" -> a level the rest of the app understands.
  function botLevel(b) {
    const style = b.style || "normal", eng = b.engine === "tabula" ? "tabula" : "sf";
    const L = { name: b.name || "My bot", custom: true, slot: b.slot, hue: +b.hue || 210, icon: b.icon || "", voice: b.voice || "friendly",
                chatty: b.chatty ?? 1, draws: b.draws || "level", book: (b.book || []).slice(), bio: b.bio || "", gtag: "" };
    if (eng === "sf") {
      const full = !b.elo || +b.elo >= 3190;
      Object.assign(L, { sf: true, elo: full ? undefined : Math.max(1320, Math.round(+b.elo)), time: Math.max(0.1, +b.think || 1), lc0: true,
                         brilliant: style === "brilliant" || undefined, style: style !== "normal" && style !== "brilliant" ? style : undefined, think: style === "brilliant" ? 1.5 : 1 });
      L.tag = full ? "Full strength" : String(L.elo);
      const SD = { brilliant: "sacrificial", defensive: "defensive", attacker: "attacking", grinder: "grinding", swindler: "swindler", gambiteer: "gambits", fortress: "fortress" };
      L.desc = `Stockfish · ${full ? "full strength" : "about " + L.elo}${SD[style] ? " · " + SD[style] : ""}`;
    } else {
      const base = LEVELS[Math.max(0, Math.min(7, (+b.strength || 4) - 1))];
      Object.assign(L, { nodes: base.nodes, time: base.time, temp: base.temp, lc0: base.lc0 });
      L.tag = base.tag; L.desc = `Tabula's network · like ${base.name}`;
    }
    L.gtag = L.tag;
    return L;
  }
  function loadBots(list) {
    if (!list) { try { list = JSON.parse(localStorage.getItem("tabula.bots.v1") || "[]"); } catch (e) { list = []; } }
    CUSTOM = Array.isArray(list) ? list.filter(b => b && Number.isInteger(b.slot)) : [];
    for (const k of Object.keys(LEVELS)) if (+k >= BOT_BASE) delete LEVELS[k];
    CUSTOM.forEach(b => (LEVELS[BOT_BASE + b.slot] = botLevel(b)));
  }
  loadBots();
  const CUSTOM_LINE = () => CUSTOM.map(b => BOT_BASE + b.slot);
  const SHIELD = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5 4.5 5.4v6c0 4.8 3.2 8.6 7.5 10.1 4.3-1.5 7.5-5.3 7.5-10.1v-6z" fill="currentColor"/><path d="M12 5.2v13.6c-2.9-1.3-5-4.1-5-7.4V7z" fill="var(--bav-eye,#fff)" opacity=".28"/></svg>';
  const CAT_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.6 3.2 8.4 7.3a9.8 9.8 0 0 1 7.2 0l4.8-4.1.8 7.6c.6 1.2.9 2.6.9 4 0 4.6-4.5 7.2-10.1 7.2S1.9 19.4 1.9 14.8c0-1.4.3-2.8.9-4z" fill="currentColor"/>' +
    '<ellipse cx="8.2" cy="14.3" rx="1.75" ry="2.1" fill="var(--bav-eye,#fff)"/><ellipse cx="15.8" cy="14.3" rx="1.75" ry="2.1" fill="var(--bav-eye,#fff)"/>' +
    '<path d="M8.2 12.6v3.4M15.8 12.6v3.4" stroke="currentColor" stroke-width="1" stroke-linecap="round"/><path d="M10.9 17.9h2.2l-1.1 1.1z" fill="var(--bav-eye,#fff)"/></svg>';
  const EYE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M1.6 12C4.3 7.1 7.9 4.7 12 4.7s7.7 2.4 10.4 7.3c-2.7 4.9-6.3 7.3-10.4 7.3S4.3 16.9 1.6 12z" fill="currentColor"/>' +
    '<circle cx="12" cy="12" r="4.7" fill="var(--bav-eye,#fff)"/><circle cx="12" cy="12" r="2.4" fill="currentColor"/><circle cx="13.2" cy="10.8" r=".85" fill="var(--bav-eye,#fff)"/></svg>';
  const FISH = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12c2.6-4.6 8.4-6 13.2-3.2L21 5.5l-1.4 6.5L21 18.5l-5.3-3.3C10.9 18 5.1 16.6 2.5 12z" fill="currentColor"/><circle cx="7.4" cy="11" r="1.25" fill="var(--bav-eye,#fff)"/></svg>';
  function botAvatar(l, color = "w") {
    if (!l) return pieceSvg(color, "k");
    if (l.star) return '<span class="bav star">!!</span>';
    if (l.icon === "fish") return `<span class="bav fish" style="--h:${l.hue}">${FISH}</span>`;
    if (l.icon === "cat") return `<span class="bav sig cat" style="--h:${l.hue}">${CAT_SVG}</span>`;
    if (l.icon === "eye") return `<span class="bav sig eye" style="--h:${l.hue}">${EYE_SVG}</span>`;
    if (l.icon === "shield") return `<span class="bav fish shield" style="--h:${l.hue}">${SHIELD}</span>`;
    if (l.icon === "bang") return `<span class="bav star" style="--h:${l.hue}">!!</span>`;
    if (l.icon && "kqrbnp".includes(l.icon)) return `<span class="bav piece" style="--h:${l.hue}">${pieceSvg("w", l.icon)}</span>`;
    if (l.king) return `<span class="bav king">${pieceSvg(color, "k")}</span>`;
    if (l.shield) return `<span class="bav fish shield" style="--h:${l.hue}">${SHIELD}</span>`;
    if (l.fish) return `<span class="bav fish${l.big ? " big" : ""}" style="--h:${l.hue}">${FISH}</span>`;
    return `<span class="bav" style="--h:${l.hue}">${esc(l.name[0])}</span>`;
  }
  const TCS = ["none", "1+0", "3+0", "3+2", "5+0", "5+3", "10+0", "10+5", "15+10", "30+0", "custom"];
  const CLS = {
    brilliant: { label: "Brilliant", glyph: "!!", color: "var(--c-brilliant)" },
    great: { label: "Great", glyph: "!", color: "var(--c-great)" },
    best: { label: "Best", glyph: "★", color: "var(--c-best)" },
    excellent: { label: "Excellent", glyph: "✓✓", color: "var(--c-excellent)" },
    good: { label: "Good", glyph: "✓", color: "var(--c-good)" },
    book: { label: "Book", glyph: "≡", color: "var(--c-book)" },
    inaccuracy: { label: "Inaccuracy", glyph: "?!", color: "var(--c-inaccuracy)" },
    mistake: { label: "Mistake", glyph: "?", color: "var(--c-mistake)" },
    blunder: { label: "Blunder", glyph: "??", color: "var(--c-blunder)" },
  };
  const reviewNodes = () => Math.max(100, Math.round(+S.reviewNodes || 1200));
  const SMOOTH_NPS = 3000;      // lc0 positions/s while analysing in Smooth mode (about 2x Tabula's own search)
  const DEF = {
    theme: "dark", board: "prism", pieces: "prism", skin: "prism", crystalLive: true, anim: 200, size: 100, sound: true, premove: true, legal: true,
    last: true, coords: true, fig: false, queen: false, confirm: true, evalbar: true, engArrows: true, spoil: false,
    limit: "time", movetime: 3, nodes: 5000, level: 8, tc: "none", color: "w",
    custom: { youMin: 10, youInc: 5, engMin: 10, engInc: 5 },
    live: true, panel: 390, side: "right", ui: 1, toolbar: "board", engine: "stockfish", smooth: true, spotter: true, watchW: 9, watchB: 9, fx: "full", light: "pointer", three: true, gfxQuality: "high", gfxRes: "auto", gfxMotion: "adaptive", gfxFps: "60", gfxReflect: "auto", gfxShadows: "auto", gfxAO: "auto", gfxHaze: true, gfxFog: 100, lampTone: "warm", lampColour: "#FFE2B8", lampPower: 100, gfxBurst: true, gfxKings: true, chat: true,
    // look
    boardL: "#E9E2D0", boardD: "#7D8F69", texture: "auto", coordStyle: "inside", corners: "rounded", frame: "glow", pieceScale: 100, pieceShadow: true,
    hl: { last: "", sel: "", check: "", pre: "", mark: "", target: "" }, dotStyle: "dot",
    arrowCol: { o: "", g: "", b: "", r: "", e: "" }, arrowW: 1, arrowsN: 3,
    accent: "", bg: "midnight", bgShow: 45, font: "barlow", compact: false,
    // sound
    volume: 80, soundPack: "classic", lowTime: 10,
    snd: { move: true, capture: true, castle: true, check: true, promote: true, premove: true, illegal: true, low: true, brilliant: true, great: true, notify: true, start: true, end: true },
    // board behaviour
    moveMethod: "both", promo: "ask", premoveMax: 0, blind: "off", dragGrow: true, threat: false, confirmDraw: false,
    // games
    clockKind: "increment", takebacks: "on", takebackMax: 3, hints: "on", hintMax: 3, startPos: "standard", afterGame: "sheet",
    // analysis
    thr: { excellent: 2, good: 5, inaccuracy: 10, mistake: 18 }, bril: { sac: 2, before: 93, after: 50 }, greatGap: 12,
    reviewNodes: 1200, mpv: 3, evalFmt: "pawns",
    // the search tree overlay on the analysis board: on/off, how many engine lines (41 = every legal move), how many moves deep
    tree: false, treeLines: 8, treeDepth: 6,
    watchAna: false,     // Watch: Live analysis on top of the game (its own engine; the game is not touched)
    watchAnaPower: "full",   // how much of the computer it may use: full, balanced or light
    cmpShow: ["stockfish", "brilliant", "boa"],   // the comparison engines switched on: only these search and draw arrows
    brillMax: false,
    halt: false,
    statsEvery: 1,       // seconds between changes of the Live search numbers and lines (the evaluation bar still glides)         // the switch at the top left: every engine on the page stopped (and Watch, clocks and bots paused)     // Mr. Brilliant alone at full power: every core is his, nothing else analyses alongside
    // layout
    panels: { opening: true, strip: true, liveGraph: true, threatRow: true, moves: true, moveInput: true, nav: true, actions: true, captured: true, material: true, say: true, evalbar: true },
    order: ["status", "moves", "input", "nav", "actions"],
    keys: {},
    // features
    brilliantStyle: "aggressive", revealStyle: "wave", revealDuration: 1100, revealColour: "#40D9C5", revealBanner: true,
    watchOdds: { w: 1, b: 1 },
    startOn: "home",
    tourMoveLimit: 300, tourRandomOpen: false, trainerRepeats: 2, puzzleSource: "all", puzzleOrder: "newest", puzzleAutoNext: false,
    coachMax: 12, coachAuto: true, whyHeat: true, whySecs: 0.45, ladderCustom: true, humanRating: 1500, humanOn: false,
    // signature bots (static/features/cat.js, nemesis.js)
    cat: { name: "Tabby", disguise: 1500, margin: 72, give: 4, grind: 0.6, pounce: true, tone: "sinister" },
    nemesis: { strength: "full", ratingMode: "edge", edge: 150, rating: 1500, ruthless: 2, targets: null, openings: true, memory: true, taunts: true },
    // the Prism look, piece by piece (Customise, and Settings > Crystal pieces / Prism look / Home scene).
    // An empty colour means the Prism default.
    px: {
      wTint: "", wDepth: 100, wCore: "", wGlow: 34, wIrid: 10, wFrost: 0,
      bTint: "", bDepth: 100, bCore: "", bGlow: 7, bIrid: 24, bFrost: 0,
      ior: 150, disp: 100, shine: 100, spark: 100, shadow: 100, caustic: 100, angle: 50,
      glow: "", glow2: "", warm: "", turn: "", bg: "", stage: 100,
      glass: "", glassA: 76, blur: 22, rims: 100, grain: 6, head: "unbounded", headW: 500, radius: 100,
      sheen: 100, lines: 100, halo: 100, hud: true, sweep: true,
      orbSize: 100, orbHeight: 145, orbGlow: 100, orbMove: "mouse", gridA: "", gridB: "", grid: 100, gridW: 100,
      floor: "", floorK: 57, refl: 100, horizon: 100, studio: 100, lean: true, intro: true,
      lampH: 100, pool: 100, glints: true, tilt: true,
    },
  };
  let S = JSON.parse(JSON.stringify(DEF));
  try {
    const saved = JSON.parse(localStorage.getItem("tabula.settings.v3") || "{}");
    for (const [k, v] of Object.entries(saved)) {        // nested options merge, so a new sub-option gets its default
      if (v && typeof v === "object" && !Array.isArray(v) && S[k] && typeof S[k] === "object" && !Array.isArray(S[k])) Object.assign(S[k], v);
      else S[k] = v;
    }
  } catch (e) { /* private mode */ }
  if (!S.aggressiveBrilliantDefault) {
    S.brilliantStyle = "aggressive";
    S.aggressiveBrilliantDefault = true;
    try { localStorage.setItem("tabula.settings.v3", JSON.stringify(S)); } catch {}
  }
  if (!S.v4) {                                           // the old on/off switches become choices
    S.coordStyle = S.coords === false ? "off" : "inside"; S.promo = S.queen ? "queen" : "ask"; S.v4 = 1;
  }
  if (!S.midnight) { S.board = "midnight"; S.theme = "dark"; S.midnight = 1; }      // the Midnight look, once
  if (!S.sfEval) { S.engine = "stockfish"; S.sfEval = 1; }        // evaluation by Stockfish from now on
  if (!S.prismV1) {                                      // the Prism look (crystal pieces, glass board), once
    Object.assign(S, { skin: "prism", board: "prism", pieces: "prism", theme: "dark", texture: "auto", frame: "glow", bg: "midnight", prismV1: 1 });
  }
  if (!PIECESETS[S.pieces]) S.pieces = "tabula";
  if (!LEVELS[S.level]) S.level = 8;
  if (!LEVELS[S.watchW]) S.watchW = 9;
  if (!LEVELS[S.watchB]) S.watchB = 9;
  if (!BOARDS[S.board] && S.board !== "custom") S.board = "graphite";
  const save = () => { try { localStorage.setItem("tabula.settings.v3", JSON.stringify(S)); } catch (e) { /* ignore */ } };

  // ------------------------------------------------------------------ state
  let startFen = START, game = new Chess(), hist = [];
  let mode = "play", human = "w", orient = "w";
  let meta = { id: 0, level: S.level, tc: "none", label: "" };
  let viewPly = null, over = null;
  let pausedGame = null;
  const profiles = [
    { id: "stockfish", name: "Stockfish", color: "#4ea1ff" },
    { id: "brilliant", name: "Mr. Brilliant", color: "#ffad45" },
    { id: "boa", name: "Boa", color: "#36c696" },
  ];
  const visibleProfiles = new Set(profiles.map(p => p.id).filter(id => !Array.isArray(S.cmpShow) || S.cmpShow.includes(id)));
  const comparisonCache = new Map();
  let comparison = null, comparisonTimer = null;
  let selected = null, premoves = [], promoOpen = false;
  const arrows = new Map(), marks = new Set();
  const extArrows = new Map();      // arrows a feature puts on the board (T.setArrows), e.g. the move for a rating
  let tempArrow = null, hintArrow = null;
  let clockMode = false, clocks = { w: 0, b: 0 }, incs = { w: 0, b: 0 }, clockStarted = false, lastT = performance.now(), lowWarned = false;
  let ws = null, wsReady = false, goId = 0, cur = null, thinking = false, liveInfo = null, lastFinal = null;
  let reviewing = false, review = null;
  // A drill: a feature (puzzles, trainers) takes over the board. Your moves go to drill.onMove
  // instead of the game, and the engine stays quiet. { onMove(m), onEnd(), show, hintSq, answer, locked }
  let drill = null;
  const hooks = {};
  const emit = (ev, ...a) => (hooks[ev] || []).forEach(f => { try { f(...a); } catch (e) { console.error(e); } });
  let liveCls = [], anaCache = {}, pendingLive = null;
  const GOOD_CLS = ["brilliant", "great", "best"], BAD_CLS = ["inaccuracy", "mistake", "blunder"];
  let status = { rating: null, model: null, net: "", gpu: null };
  let OPENINGS = [];

  const boardEl = $("#board"), sqLayer = $("#squares"), pcLayer = $("#pieces"), arrowSvg = $("#arrows");
  let sqEls = {}, pieceEls = [];

  // ------------------------------------------------------------------ helpers
  const uciOf = m => m.from + m.to + (m.promotion || "");
  const uciObj = u => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] || undefined });
  const other = c => (c === "w" ? "b" : "w");
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  // Position after `ply` moves. FENs are cached per ply (keyed by the move objects themselves,
  // so takebacks and new moves invalidate exactly what changed): replaying the game through
  // chess.js on every call cost tens of milliseconds per engine update in long games.
  let fenCache = { start: null, moves: [], fens: [] };
  function fenAt(ply) {
    const fc = fenCache;
    if (fc.start !== startFen) { fc.start = startFen; fc.moves = []; fc.fens = [startFen]; }
    let k = 0;
    while (k < ply && k < fc.moves.length && fc.moves[k] === hist[k]) k++;
    if (k < fc.moves.length) { fc.moves.length = k; fc.fens.length = k + 1; }
    if (k < ply) {
      const c = new Chess(fc.fens[k]);
      for (let i = k; i < ply; i++) {
        c.move({ from: hist[i].from, to: hist[i].to, promotion: hist[i].promotion });
        fc.moves[i] = hist[i]; fc.fens[i + 1] = c.fen();
      }
    }
    return fc.fens[ply];
  }
  function positionAt(ply) { return new Chess(fenAt(ply)); }
  function positionWithHistory(ply) {      // full replay: for the PGN and repetition rules
    const c = new Chess(startFen);
    for (let i = 0; i < ply; i++) c.move({ from: hist[i].from, to: hist[i].to, promotion: hist[i].promotion });
    return c;
  }
  const livePly = () => (viewPly === null ? hist.length : viewPly);
  const shown = () => (drill && drill.show ? drill.show : practice && practice.show ? practice.show : viewPly === null ? game : positionAt(viewPly));
  const sqAt = (c, r) => (orient === "w" ? FILES[c] + (8 - r) : FILES[7 - c] + (r + 1));
  function colRow(sq) { const f = FILES.indexOf(sq[0]), rk = +sq[1]; return orient === "w" ? [f, 8 - rk] : [7 - f, rk - 1]; }
  function dist(a, b) { return (FILES.indexOf(a[0]) - FILES.indexOf(b[0])) ** 2 + (+a[1] - +b[1]) ** 2; }
  function toast(t, ms = 2000) { const el = $("#toast"); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (el.hidden = true), ms); }
  function sanOf(pos, u) { const c = new Chess(pos.fen()); const m = c.move(uciObj(u)); return m ? m.san : u; }
  const pieceSvg = (c, t, cls = "") => `<svg class="${cls}" viewBox="0 0 45 45"><use href="#${S.pieces}-${c}${t.toUpperCase()}"/></svg>`;
  function fmtSan(san, color) {
    if (!S.fig) return esc(san);
    const m = /^([KQRBN])(.*)$/.exec(san);
    let out = m ? pieceSvg(color, m[1], "fig") + esc(m[2]) : esc(san);
    return out.replace(/=([QRBN])/, (_, p) => "=" + pieceSvg(color, p, "fig"));
  }
  const gameKey = () => startFen + "|" + hist.map(uciOf).join(" ");
  const PV = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  // Material the mover gives up with this move (pawns): what it leaves en prise, net of what it
  // captured. >= 2 means a real sacrifice (a piece, or the exchange). A quiet move that merely
  // leaves an already-attacked piece where it was is not a sacrifice unless it gives check.
  // Same rule as engine/brilliant.py (sacrifice_amount).
  function exposure(pos) {
    let worst = 0;
    for (const cap of pos.moves({ verbose: true })) {
      if (!cap.captured || PV[cap.captured] < 3) continue;
      const t = new Chess(pos.fen()); t.move({ from: cap.from, to: cap.to, promotion: cap.promotion });
      const recapture = t.moves({ verbose: true }).some(m => m.to === cap.to && m.captured);
      const loss = recapture ? PV[cap.captured] - PV[cap.piece] : PV[cap.captured];
      if (loss > worst) worst = loss;
    }
    return worst;
  }
  function sacrificeAmount(fenBefore, move) {
    const before = new Chess(fenBefore), after = new Chess(fenBefore);
    const mv = after.move({ from: move.from, to: move.to, promotion: move.promotion });
    if (!mv) return 0;
    const gained = mv.captured ? PV[mv.captured] : 0;
    const worst = exposure(after);
    if (worst - gained < 2) return worst - gained;
    if (!mv.captured && !after.in_check()) {
      let pre = 0;
      if (!before.in_check()) {
        const f = fenBefore.split(" "); f[1] = f[1] === "w" ? "b" : "w"; f[3] = "-";
        pre = exposure(new Chess(f.join(" ")));
      }
      if (worst <= pre) return 0;
    }
    return worst - gained;
  }
  // before/after: win% for the mover; gap: win% between the best and second-best move (or null)
  function classifyMove(o) {
    const loss = Math.max(0, o.before - o.after);
    let cls;
    if (o.book) cls = "book";
    else if (o.best && o.played === o.best) cls = "best";
    else if (loss < S.thr.excellent) cls = "excellent";
    else if (loss < S.thr.good) cls = "good";
    else if (loss < S.thr.inaccuracy) cls = "inaccuracy";
    else if (loss < S.thr.mistake) cls = "mistake";
    else cls = "blunder";
    if ((cls === "best" || cls === "excellent") && o.legal > 1) {
      const kingMove = (new Chess(o.fen).get(o.move.from) || {}).type === "k";      // a king walk is not a sacrifice
      if (!kingMove && o.before <= S.bril.before && o.after >= S.bril.after && sacrificeAmount(o.fen, o.move) >= S.bril.sac) cls = "brilliant";
      else if (cls === "best" && o.gap != null && o.gap >= S.greatGap && o.before <= 92 && o.after >= 40) cls = "great";
    }
    return { cls, loss };
  }
  const clsOf = k => (reviewValid() ? review.moves[k] : liveCls[k]) || null;
  const reviewValid = () => review && review.key === gameKey();
  function botFor(color) {
    if (mode === "watch") { const i = watchPair()[color === "w" ? 0 : 1]; return LEVELS[i] ? i : 8; }
    if (mode === "play" && meta.human && color !== meta.human) return meta.level;
    return null;
  }
  // the two bots of a Watch game: the tournament's pairing, else the ones picked in the Watch sheet
  const watchPair = () => (meta.pair || [+S.watchW, +S.watchB]);
  const botName = (color = meta.human ? other(meta.human) : "w") => {
    const i = botFor(color);
    return i !== null && LEVELS[i] ? LEVELS[i].name : "Tabula";
  };
  const playerName = c => mode === "watch" ? botName(c) : (mode === "analysis" || !meta.human) ? (c === "w" ? "White" : "Black") : (c === meta.human ? "You" : botName());
  const isEngineSide = c => mode === "watch" || (mode === "play" && !!meta.human && c !== meta.human);

  // ------------------------------------------------------------------ board drawing
  function buildSquares() {
    sqLayer.innerHTML = ""; sqEls = {};
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const sq = sqAt(c, r), f = FILES.indexOf(sq[0]), rk = +sq[1];
      const d = document.createElement("div");
      d.className = d.dataset.base = "sq " + ((f + rk) % 2 ? "d" : "l");      // a1 dark, h1 light
      d.dataset.sq = sq;
      if (r === 7) d.insertAdjacentHTML("beforeend", `<span class="cf">${sq[0]}</span>`);
      if (c === 0) d.insertAdjacentHTML("beforeend", `<span class="cr">${sq[1]}</span>`);
      d.insertAdjacentHTML("beforeend", `<span class="ca">${sq}</span>`);
      sqLayer.appendChild(d); sqEls[sq] = d;
    }
  }
  function place(el, sq) { const [c, r] = colRow(sq); el.style.transform = `translate(${c * 100}%, ${r * 100}%)`; }
  function noAnim(el, fn) { el.style.transition = "none"; fn(); void el.offsetWidth; el.style.transition = ""; }
  function makePiece(c, t, sq) {
    const el = document.createElement("div");
    el.className = "pc " + c;
    el.innerHTML = pieceSvg(S.blind === "mono" ? "w" : c, t); place(el, sq); pcLayer.appendChild(el);
    return { el, sq, t, c };
  }
  function wantsFromPos(pos) {
    const w = [], b = pos.board();
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) if (b[r][c]) w.push({ sq: FILES[c] + (8 - r), t: b[r][c].type, c: b[r][c].color });
    return w;
  }
  function wantsFromMap(m) { return Object.entries(m).map(([sq, p]) => ({ sq, t: p.type, c: p.color })); }
  // ================================================================== effects ("wow" layer)
  // Everything animates transform/opacity only (cheap on integrated graphics), runs once per
  // event, and follows Settings -> Effects (Full / Subtle / Off) and the system's reduced motion.
  function fxLevel() {
    if (S.fx === "off" || !S.anim) return 0;
    if (S.fx === "subtle" || matchMedia("(prefers-reduced-motion: reduce)").matches) return 1;
    return 2;
  }
  function sqCenter(sq) { const [c, r] = colRow(sq); return [(c + 0.5) * 12.5, (r + 0.5) * 12.5]; }
  // a moved piece lifts off, glides and lands with a little squash
  function fxLift(el) {
    if (fxLevel() < 2 || !el) return;
    const svg = el.querySelector("svg"); if (!svg) return;
    const d = Math.max(120, +S.anim || 200);
    svg.animate([{ transform: "translateY(0) scale(1)" }, { transform: "translateY(-9%) scale(1.13)", offset: 0.45 },
                 { transform: "translateY(0) scale(1.07, 0.93)", offset: 0.82 }, { transform: "translateY(0) scale(1)" }],
                { duration: d + 90, easing: "cubic-bezier(.3,.7,.4,1)" });
  }
  // a captured piece spins away and shatters into shards
  function fxCapture(o) {
    const lvl = fxLevel(); if (!lvl || !o) return;
    const svg = o.el.querySelector("svg");
    if (svg) svg.animate([{ transform: "scale(1) rotate(0)", opacity: 1 }, { transform: "scale(0.35) rotate(28deg)", opacity: 0 }],
                         { duration: (+S.anim || 200) + 60, easing: "ease-in", fill: "forwards" });
    if (lvl < 2) return;
    const fx = $("#fxBoard"); if (!fx) return;
    const [x, y] = sqCenter(o.sq), n = 12;
    const wrap = document.createElement("div");
    wrap.className = "shards " + o.c;
    wrap.style.left = x + "%"; wrap.style.top = y + "%";
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.5, dist = 40 + Math.random() * 55;
      const sh = document.createElement("i");
      sh.style.setProperty("--dx", (Math.cos(a) * dist / 100).toFixed(3)); sh.style.setProperty("--dy", (Math.sin(a) * dist / 100).toFixed(3));
      sh.style.setProperty("--rot", `${Math.round(Math.random() * 540 - 270)}deg`);
      sh.style.animationDelay = `${Math.round(Math.random() * 40)}ms`;
      wrap.appendChild(sh);
    }
    fx.appendChild(wrap);
    setTimeout(() => wrap.remove(), 1050);
  }
  // check: the king's square pulses red and the board flinches
  function fxCheck() {
    const lvl = fxLevel(); if (!lvl) return;
    const k = kingSq(game, game.turn()); if (!k || !sqEls[k]) return;
    sqEls[k].animate([{ boxShadow: "inset 0 0 0 0 rgba(255,50,50,0)" }, { boxShadow: "inset 0 0 0 6px rgba(255,60,60,0.95)", offset: 0.3 },
                      { boxShadow: "inset 0 0 0 0 rgba(255,50,50,0)" }], { duration: 700, easing: "ease-out" });
    if (lvl < 2 || drag) return;
    boardEl.animate([{ transform: "translateX(0)" }, { transform: "translateX(-0.6%)" }, { transform: "translateX(0.5%)" },
                     { transform: "translateX(-0.3%)" }, { transform: "translateX(0)" }], { duration: 260, easing: "ease-out" });
  }
  // the start of a game: the pieces fall into place, rank by rank
  function fxEntrance() {
    if (fxLevel() < 2) return;
    for (const p of pieceEls) {
      const svg = p.el.querySelector("svg"); if (!svg) continue;
      const [c, r] = colRow(p.sq), toward = r < 4 ? -1 : 1;
      svg.animate([{ transform: `translateY(${toward * 60}%) scale(0.7)`, opacity: 0 }, { transform: "translateY(0) scale(1.06)", opacity: 1, offset: 0.7 },
                   { transform: "translateY(0) scale(1)", opacity: 1 }],
                  { duration: 520, delay: (toward < 0 ? r : 7 - r) * 70 + c * 18, easing: "cubic-bezier(.2,.8,.3,1.1)", fill: "backwards" });
    }
  }
  // checkmate: the mated king topples; a win rains confetti
  function fxGameOver(o) {
    const lvl = fxLevel(); if (!lvl || !over) return;
    if (over.reason === "Checkmate") {
      const k = kingSq(game, game.turn()), pe = k && pieceAt(k);
      const svg = pe && pe.el.querySelector("svg");
      if (svg) svg.animate([{ transform: "rotate(0) translateY(0)" }, { transform: "rotate(-12deg) translateY(-6%)", offset: 0.25 },
                            { transform: "rotate(88deg) translateY(4%)" }],
                           { duration: 900, delay: 250, easing: "cubic-bezier(.5,0,.75,0)", fill: "forwards" });
      boardEl.classList.add("mated");
      setTimeout(() => boardEl.classList.remove("mated"), 2600);
    }
    const youWon = mode === "play" && o.kind === "win", watchWin = mode === "watch" && o.kind === "win";
    if (lvl >= 2 && (youWon || watchWin)) setTimeout(confetti, over.reason === "Checkmate" ? 850 : 150);   // after the king falls
  }
  function confetti() {
    const cv = document.createElement("canvas");
    cv.className = "confetti";
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = innerWidth * dpr; cv.height = innerHeight * dpr;
    document.body.appendChild(cv);
    const ctx = cv.getContext("2d");
    const cols = ["#2AA6FF", "#1D5BFF", "#8FDBFF", "#FFFFFF", "#FFC845", "#34C759"];
    const parts = Array.from({ length: 160 }, () => ({
      x: innerWidth * (0.2 + Math.random() * 0.6) * dpr, y: innerHeight * 0.35 * dpr,
      vx: (Math.random() - 0.5) * 18 * dpr, vy: (-Math.random() * 16 - 6) * dpr,
      w: (6 + Math.random() * 6) * dpr, h: (8 + Math.random() * 10) * dpr, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4,
      c: cols[(Math.random() * cols.length) | 0] }));
    const t0 = performance.now();
    (function frame(now) {
      const t = (now - t0) / 1000;
      ctx.clearRect(0, 0, cv.width, cv.height);
      for (const p of parts) {
        p.vy += 0.55 * dpr; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.rot += p.vr;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        ctx.globalAlpha = Math.max(0, 1 - Math.max(0, t - 1.8) / 0.8);
        ctx.fillStyle = p.c; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.rot * 2)));
        ctx.restore();
      }
      if (t < 2.6) requestAnimationFrame(frame); else cv.remove();
    })(t0);
  }
  // reaching a named opening: its name slides in over the board
  let lastOpening = null;
  function fxOpening(name) {
    if (!name || name === lastOpening) { lastOpening = name || lastOpening; return; }
    lastOpening = name;
    if (fxLevel() < 1 || viewPly !== null || hist.length < 2) return;
    const fx = $("#fx"); if (!fx) return;
    const el = document.createElement("div");
    el.className = "openreveal";
    el.innerHTML = `<span>Opening</span><b>${esc(name)}</b>`;
    fx.appendChild(el);
    setTimeout(() => el.remove(), 2600);
  }

  function sync(want, animate) {
    const old = pieceEls, used = old.map(() => false), next = [], pending = [];
    for (const w of want) {
      const i = old.findIndex((o, k) => !used[k] && o.sq === w.sq && o.t === w.t && o.c === w.c);
      if (i >= 0) {
        used[i] = true; next.push(old[i]);
        // re-place even unmoved pieces: the board may have been turned round since they were drawn
        if (!old[i].el.classList.contains("drag")) place(old[i].el, w.sq);
      } else pending.push(w);
    }
    for (const w of pending) {
      let best = -1, bd = 1e9;
      old.forEach((o, k) => { if (!used[k] && o.t === w.t && o.c === w.c) { const d = dist(o.sq, w.sq); if (d < bd) { bd = d; best = k; } } });
      if (best < 0 && w.t !== "p") { // promotion: let the pawn slide there and turn into the new piece
        old.forEach((o, k) => { if (!used[k] && o.t === "p" && o.c === w.c && (w.sq[1] === "8" || w.sq[1] === "1")) { const d = dist(o.sq, w.sq); if (d < bd && d <= 2) { bd = d; best = k; } } });
        if (best >= 0) { const o = old[best]; o.t = w.t; o.el.innerHTML = pieceSvg(w.c, w.t); }
      }
      if (best >= 0) {
        used[best] = true; const o = old[best]; o.sq = w.sq;
        if (animate && S.anim) { place(o.el, w.sq); fxLift(o.el); } else noAnim(o.el, () => place(o.el, w.sq));
        next.push(o);
      } else {
        const p = makePiece(w.c, w.t, w.sq);
        if (animate && S.anim) p.el.classList.add("pop");
        next.push(p);
      }
    }
    old.forEach((o, k) => {
      if (used[k]) return;
      if (animate && S.anim) { o.el.style.zIndex = 0; fxCapture(o); o.el.classList.add("fade"); setTimeout(() => o.el.remove(), S.anim + 80); }
      else o.el.remove();
    });
    pieceEls = next;
  }
  const pieceAt = sq => pieceEls.find(p => p.sq === sq);
  function kingSq(pos, color) {
    const b = pos.board();
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) { const p = b[r][c]; if (p && p.type === "k" && p.color === color) return FILES[c] + (8 - r); }
    return null;
  }
  function displayWants() {
    if (isPremoveTurn() && premoves.length && viewPly === null) return wantsFromMap(premoveBoard());
    return wantsFromPos(shown());
  }

  function renderSquares(pos = shown()) {
    const ply = livePly(), last = S.last && ply > 0 ? hist[ply - 1] : null;
    const pre = isPremoveTurn();
    const targets = selected ? destinations(selected) : [];
    const vb = pre ? premoveBoard() : null;
    const chk = pos.in_check() ? kingSq(pos, pos.turn()) : null;
    const spm = spotterMarks();
    for (const [sq, el] of Object.entries(sqEls)) {
      let cls = el.dataset.base;
      if (spm && spm.square === sq) cls += " spot";
      if (last && (last.from === sq || last.to === sq)) cls += " last";
      if (sq === selected) cls += " sel";
      if (premoves.some(p => p.from === sq || p.to === sq)) cls += " pre";
      if (marks.has(sq)) cls += " mark";
      if (sq === chk) cls += " check";
      el.className = cls;
      el.querySelectorAll(".dot,.ring").forEach(x => x.remove());
      if (S.legal && targets.includes(sq)) {
        const occupied = pre ? !!vb[sq] : !!pos.get(sq);
        if (S.dotStyle === "square") el.classList.add("tgt");
        else el.insertAdjacentHTML("beforeend", occupied || S.dotStyle === "ring" ? '<i class="ring"></i>' : '<i class="dot"></i>');
      }
    }
  }

  // ------------------------------------------------------------------ arrows and badges
  const AC = k => (S.arrowCol && S.arrowCol[k]) || ARROW[k];
  function arrowSVG(from, to, color, width = 18, profile = "") {
    width *= +S.arrowW || 1;
    const [c1, r1] = colRow(from), [c2, r2] = colRow(to);
    const a = [c1 * 100 + 50, r1 * 100 + 50], z = [c2 * 100 + 50, r2 * 100 + 50];
    const dc = Math.abs(c2 - c1), dr = Math.abs(r2 - r1);
    const pts = [a];
    if ((dc === 1 && dr === 2) || (dc === 2 && dr === 1)) pts.push(dr === 2 ? [a[0], z[1]] : [z[0], a[1]]);
    const prev = pts[pts.length - 1];
    let dx = z[0] - prev[0], dy = z[1] - prev[1]; const L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L;
    const tip = [z[0] - dx * 8, z[1] - dy * 8];
    const head = width * 2.2, half = width * 1.5;
    const base = [tip[0] - dx * head, tip[1] - dy * head];
    const start = pts.length > 1 ? a : [a[0] + dx * 18, a[1] + dy * 18];
    const line = [start, ...pts.slice(1), base].map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
    const nx = -dy, ny = dx;
    const tri = `${(base[0] + nx * half).toFixed(1)},${(base[1] + ny * half).toFixed(1)} ${tip[0].toFixed(1)},${tip[1].toFixed(1)} ${(base[0] - nx * half).toFixed(1)},${(base[1] - ny * half).toFixed(1)}`;
    return `<g${profile ? ` data-engine="${profile}"` : ""}><path d="${line}" pathLength="1" stroke="${color}" stroke-width="${width}" fill="none" stroke-linejoin="round"/><polygon points="${tri}" fill="${color}"/></g>`;
  }
  function paintComparison() {
    const c = comparison;
    $("#compareStatus").textContent = c.message;
    const mb = $("#brillMaxBtn");
    if (mb) { mb.classList.toggle("on", !!S.brillMax); mb.setAttribute("aria-pressed", String(!!S.brillMax)); }
    $("#compareRetry").hidden = !c.error;
    const choices = $("#compareChoices");
    if (!choices.children.length) choices.innerHTML = profiles.map(p =>
      `<button class="chip" data-profile="${p.id}" style="--engine-color:${p.color}" title="Toggle ${p.name} arrow"><span>${p.name}</span><b></b></button>`).join("");
    for (const p of profiles) {
      const move = c.moves?.[p.id];
      const btn = choices.querySelector(`[data-profile="${p.id}"]`), label = btn.querySelector("b");
      const on = visibleProfiles.has(p.id), text = on ? move?.san || "…" : "Off";
      btn.setAttribute("aria-pressed", String(on));
      btn.title = on ? `${p.name} is thinking here. Click to stop him and hide his arrow` : `${p.name} is stopped. Click to run him and show his arrow`;
      if (label.textContent === text) continue;
      label.textContent = text;
      if (move && fxLevel() === 2) label.animate([
        { opacity: .3, transform: "translateY(4px)" }, { opacity: 1, transform: "translateY(0)" }
      ], { duration: 220, easing: "ease-out" });
    }
  }
  function updateComparison(pos) {
    // the analysis board, and Watch with Live analysis on: the moves Stockfish, Mr. Brilliant and Boa would play here
    const show = (mode === "analysis" && !practice && !drill && !reviewing) || ovActive();
    $("#comparePanel").hidden = !show;
    const moves = show ? hist.slice(0, livePly()).map(uciOf) : [];
    const on = profiles.map(p => p.id).filter(id => visibleProfiles.has(id));     // only these search
    const pkey = show ? S.brilliantStyle + "|" + startFen + "|" + moves.join(" ") : null;
    const key = show ? pkey + "|" + on.join(",") + (S.brillMax ? "|max" : "") + (S.halt ? "|off" : "") : null;
    if ((comparison?.key ?? null) === key) return;
    clearTimeout(comparisonTimer);
    comparison?.socket?.close();
    comparison = null;
    if (!show) return;
    const terminal = pos.game_over();
    // moves already found here (by any of them) show at once while the engines that are on carry on
    const cached = comparisonCache.get(pkey);
    const c = comparison = { key, t0: performance.now(), moves: cached ? Object.fromEntries(Object.entries(cached).filter(([id]) => on.includes(id))) : null,
      message: terminal ? "Game over" : S.halt ? "Engines off (top left)" : !on.length ? "All three are off. Turn one on to see its move" : "Comparing moves…" };
    const summarize = () => {
      const found = on.filter(id => c.moves[id]), count = new Set(found.map(id => c.moves[id].uci)).size;
      const name = id => profiles.find(p => p.id === id).name;
      if (!count) { c.message = "Game over"; return; }
      if (S.brillMax && c.info) {
        c.message = `Full power · ${fmtCount(c.info.nps, true)} nodes/s · depth ${c.info.depth}` + (c.sac ? " · sacrifice found" : "");
        return;
      }
      c.message = on.length === 1 ? `Only ${name(on[0])} is thinking`
        : count === 1 ? (on.length === 2 ? "Both agree" : "All three agree") : count === 2 ? "Two distinct moves" : "Three distinct moves";
      c.message += c.round ? ` · Still thinking · Pass ${c.round}` : " · Resuming analysis…";
    };
    if (c.moves && Object.keys(c.moves).length) summarize();
    paintComparison();
    if (S.brillMax) paintSoon(renderEngine, renderPill, renderEval);
    if (terminal || !on.length || S.halt) return;
    const fen = startFen, at = livePly(), stm = pos.turn();
    comparisonTimer = setTimeout(() => {
      const url = new URL("/ws/compare", location.href);
      url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
      const socket = c.socket = new WebSocket(url);
      socket.onopen = () => {
        if (comparison === c) socket.send(JSON.stringify({ fen, moves, tuning: S.brilliantStyle, profiles: on, power: S.brillMax ? "max" : "normal" }));
      };
      socket.onclose = () => {
        if (comparison !== c || c.finished) return;
        c.error = true; c.message = "Analysis disconnected"; paintComparison();
      };
      socket.onmessage = event => {
        if (comparison !== c) return;
        const data = JSON.parse(event.data);
        if (data.tick) {          // full power: his search as it runs, about four times a second
          c.info = { ...data.tick, stm, ply: at, final: false, t0: c.t0 };
          const nowT = performance.now();
          if (c.moves && Object.keys(c.moves).length && nowT - (c.said || 0) >= statsEvery()) { c.said = nowT; summarize(); paintComparison(); }
          paintSoon(renderEval, renderEngine, renderStatus, renderPill);
          return;
        }
        if (!data.moves) {
          c.error = c.finished = true; c.message = data.error || "Stockfish comparison unavailable";
          paintComparison(); return;
        }
        c.moves = data.moves;
        c.round = (c.round || 0) + 1;
        if (data.brilliant_eval) { c.beval = { ...data.brilliant_eval, stm, ply: at }; paintSoon(renderEval); }
        if (data.info) {          // full power: his own search feeds the evaluation bar, the lines and the search tree
          c.info = { ...data.info, stm, ply: at, final: false, t0: c.t0 }; c.sac = !!data.sacrifice;
          if (mode === "analysis") { anaCache[at] = { value: c.info.value, nodes: c.info.nodes, best: c.info.best, stm, gap: null }; analysisClassify(at); }
          paintSoon(renderEval, renderEngine, renderStatus, renderPill);
        }
        c.finished = !Object.keys(c.moves).length;
        if (comparisonCache.size >= 96 && !comparisonCache.has(pkey)) comparisonCache.delete(comparisonCache.keys().next().value);
        comparisonCache.set(pkey, { ...(comparisonCache.get(pkey) || {}), ...c.moves });
        summarize();
        paintComparison(); drawArrows();
      };
    }, 220);
  }
  $("#compareChoices").onclick = e => {
    const id = e.target.closest("[data-profile]")?.dataset.profile;
    if (!id) return;
    // switching one off stops it searching (and hides its arrow); on again, it starts thinking here
    if (S.brillMax && id !== "brilliant") { S.brillMax = false; toast("Full power off: the engines share the processor again", 2200); }
    if (visibleProfiles.has(id)) visibleProfiles.delete(id); else visibleProfiles.add(id);
    if (S.brillMax && !visibleProfiles.has("brilliant")) S.brillMax = false;
    S.cmpShow = profiles.map(p => p.id).filter(x => visibleProfiles.has(x)); save();
    updateComparison(shown()); paintComparison(); drawArrows(); renderEval();
    $("#compareChoices [data-profile='" + id + "']").focus();
  };
  // Mr. Brilliant only, at full power: the other two and the board's own analysis (or Watch's Live analysis)
  // stop, and his engine gets every core. His search drives the evaluation bar, the lines and the tree.
  function toggleBrillMax() {
    S.brillMax = !S.brillMax;
    if (S.brillMax) { S.cmpPrev = [...visibleProfiles]; visibleProfiles.clear(); visibleProfiles.add("brilliant"); }
    else { const prev = Array.isArray(S.cmpPrev) && S.cmpPrev.length ? S.cmpPrev : profiles.map(p => p.id); visibleProfiles.clear(); prev.forEach(x => visibleProfiles.add(x)); }
    S.cmpShow = profiles.map(p => p.id).filter(x => visibleProfiles.has(x)); save();
    toast(S.brillMax ? "Only Mr. Brilliant, with every core" : "Full power off: the other analysis is back", 2000);
    if (mode === "analysis") liveInfo = null;
    updateComparison(shown()); paintComparison(); ovSync(); startAnalysis();
    renderEval(); renderEngine(); drawArrows(); renderStatus();
  }
  $("#brillMaxBtn").onclick = toggleBrillMax;
  // The switch at the top left: every engine on the page off, or back on. Off stops the search that is
  // running (analysis, a bot's move, hints, the Spotter, a review), closes the comparison and Live
  // analysis, and pauses Watch, the bots and the clocks. On picks everything up where it was.
  function syncHalt() {
    const b = $("#haltBtn"); if (!b) return;
    b.classList.toggle("off", !!S.halt); b.setAttribute("aria-pressed", String(!!S.halt));
    $("span", b).textContent = S.halt ? "Engines off" : "Engines on";
    b.title = S.halt ? "Nothing is computing. Click to turn the engines back on" : "Click to stop every engine on this page";
  }
  function toggleHalt() {
    if (!S.halt) saveCarry();          // (what the search reached here, before it stops)
    S.halt = !S.halt; save(); syncHalt();
    if (S.halt) {
      if (thinking || cur) stopSearch();
      clearTimeout(comparisonTimer);
      toast("Engines off: nothing is computing", 1800);
    } else toast("Engines on", 1400);
    updateComparison(shown()); ovSync();
    renderPill(); renderStatus(); renderToolbar(); renderEngine(); renderEval(); drawArrows();
    if (!S.halt) {
      lastT = performance.now();           // (the clocks don't count the time they were off)
      startAnalysis();
      if ((mode === "play" && !over && game.turn() !== meta.human) || (mode === "watch" && !over && !meta.paused)) engineMove();
    }
  }
  $("#haltBtn").onclick = toggleHalt;
  syncHalt();
  $("#compareRetry").onclick = () => { comparison = null; render(false); };
  function spotterMarks() {
    if (drill) return drill.hintSq && !drill.show ? { square: drill.hintSq } : null;
    if (practice && practice.hint && !practice.show) return { square: review.moves[practice.list[practice.i]].best.slice(0, 2) };
    if (!spot || spot.state !== "found" || !spot.b || viewPly !== null || mode !== "play") return null;
    return spot.hint >= 2 ? { arrow: spot.b.uci } : spot.hint === 1 ? { square: spot.b.uci.slice(0, 2) } : null;
  }
  let engSecond = new Set();
  function drawArrows() {
    let s = "";
    const ply = livePly();
    const LI = shownInfo();
    if (!comparison && (mode === "analysis" || mode === "watch") && S.engArrows && !reviewing && LI && LI.ply === ply) {
      const lines = LI.lines && LI.lines.length ? LI.lines : LI.top ? LI.top.map(t => ({ pv: [t.uci], visits: t.visits })) : [];
      const tot = lines.reduce((x, l) => x + l.visits, 0) || 1;
      const n = Math.max(0, Math.min(5, +S.arrowsN || 0)), was = engSecond, now2 = new Set();
      // a second-line arrow comes in above a 10% share and only goes again below 7%, so it doesn't blink on the edge
      lines.slice(1, n).forEach(l => {
        const u = l.pv[0], sh = l.visits / tot;
        if (sh > 0.1 || (was.has(u) && sh > 0.07)) { now2.add(u); s += arrowSVG(u.slice(0, 2), u.slice(2, 4), S.arrowCol.e ? S.arrowCol.e + "66" : ARROW.e2, 13); }
      });
      engSecond = now2;
      if (lines[0] && n) s += arrowSVG(lines[0].pv[0].slice(0, 2), lines[0].pv[0].slice(2, 4), AC("e"), 18);
    }
    if (ply > 0) {
      const mv = clsOf(ply - 1);
      if (mv && BAD_CLS.includes(mv.cls) && mv.best && (reviewValid() || viewPly !== null || mode === "analysis"))
        s += arrowSVG(mv.best.slice(0, 2), mv.best.slice(2, 4), ARROW.best, 18);
    }
    if (hintArrow) s += arrowSVG(hintArrow.slice(0, 2), hintArrow.slice(2, 4), AC("e"), 18);
    const spm = spotterMarks();
    if (spm && spm.arrow) s += arrowSVG(spm.arrow.slice(0, 2), spm.arrow.slice(2, 4), ARROW.spot, 18);
    if (mode === "analysis" && S.threat && threat && threat.ply === ply && !practice) s += arrowSVG(threat.uci.slice(0, 2), threat.uci.slice(2, 4), ARROW.r, 16);
    if (drill && drill.answer) s += arrowSVG(drill.answer.slice(0, 2), drill.answer.slice(2, 4), ARROW.best, 18);
    if (practice && practice.answer) s += arrowSVG(practice.answer.slice(0, 2), practice.answer.slice(2, 4), ARROW.best, 18);
    for (const [k, col] of arrows) s += arrowSVG(k.slice(0, 2), k.slice(2, 4), AC(col));
    for (const list of extArrows.values()) for (const x of list) s += arrowSVG(x.uci.slice(0, 2), x.uci.slice(2, 4), x.color, x.w || 18);
    if (comparison?.moves && (mode === "analysis" || ovActive())) {
      const groups = new Map();
      for (const p of profiles) {
        const u = comparison.moves[p.id]?.uci;
        if (!u || !visibleProfiles.has(p.id)) continue;
        if (!groups.has(u)) groups.set(u, []);
        groups.get(u).push(p);
      }
      for (const [u, group] of groups)
        group.forEach((p, i) => { s += arrowSVG(u.slice(0, 2), u.slice(2, 4), p.color, 9 + 7 * (group.length - i - 1), p.id); });
    }
    const temp = tempArrow && tempArrow.from !== tempArrow.to ? arrowSVG(tempArrow.from, tempArrow.to, AC(tempArrow.col)) : "";
    syncArrows(s + temp, temp);
    renderBadges();
    drawTree();
  }

  // ------------------------------------------------------------------ the search tree (analysis board)
  // Faint arrows for the lines the engine is weighing: each candidate move, then the replies and follow-ups
  // along its line. Every move deeper is fainter and thinner, weaker lines are fainter than the best one, and
  // the moves of the side to move and of the other side have two colours. It sits under the normal arrows,
  // keeps each arrow while it stays in the tree (fading arrows in and out instead of redrawing), and updates
  // at most five times a second, so it costs the engine nothing.
  const treeSvg = $("#treeArrows"), treeEls = new Map();
  let treeGeo = "", treeTimer = 0, treeLast = 0;
  const treeLineCount = () => (+S.treeLines >= 41 ? 256 : Math.max(1, Math.min(40, +S.treeLines || 8)));
  function drawTree() {
    if (treeTimer || !treeSvg) return;
    treeTimer = setTimeout(() => { treeTimer = 0; treeLast = performance.now(); paintTree(); }, Math.max(0, 200 - (performance.now() - treeLast)));
  }
  function paintTree() {
    const ply = livePly();
    const liveInfo = shownInfo();
    const on = S.tree && (mode === "analysis" || ovActive()) && !reviewing && !practice && !drill && liveInfo && liveInfo.ply === ply && liveInfo.lines && liveInfo.lines.length;
    const want = new Map();
    const cs = getComputedStyle(document.documentElement);
    const ca = cs.getPropertyValue("--tree-a").trim() || "#3FA9FF", cb = cs.getPropertyValue("--tree-b").trim() || "#FF6B8A";
    let shownLines = 0;
    if (on) {
      const lines = liveInfo.lines.slice(0, treeLineCount()), best = lines[0], depth = Math.max(1, Math.min(16, +S.treeDepth || 6));
      for (const l of lines) {
        const w = Math.min(1, Math.max(0.28, 1 - ((best.q ?? 0) - (l.q ?? 0)) * 3));      // the best line strongest
        (l.pv || []).slice(0, depth).forEach((u, k) => {
          const key = u + "@" + k, a = w * 0.6 * Math.pow(0.7, k), o = want.get(key);
          if (!o || o.a < a) want.set(key, { u, k, a });
        });
        shownLines++;
        if (want.size > 480) break;
      }
    }
    const geo = orient + "|" + (+S.arrowW || 1) + "|" + ca + "|" + cb;
    if (geo !== treeGeo) { treeGeo = geo; for (const g of treeEls.values()) g.remove(); treeEls.clear(); }
    for (const [key, g] of treeEls) if (!want.has(key)) { treeEls.delete(key); g.style.opacity = "0"; setTimeout(() => g.remove(), 380); }
    let added = false;
    for (const [key, it] of want) {
      let g = treeEls.get(key);
      if (!g) {
        const tmp = document.createElementNS(SVGNS, "svg");
        tmp.innerHTML = arrowSVG(it.u.slice(0, 2), it.u.slice(2, 4), it.k % 2 ? cb : ca, Math.max(3.5, 11 - it.k * 1.3));
        g = tmp.firstChild; g.style.opacity = "0"; treeSvg.appendChild(g); treeEls.set(key, g); added = true;
      }
      g._a = it.a; g._k = it.k;
    }
    if (added) {          // deeper arrows underneath, the first moves on top
      [...treeEls.values()].sort((x, y) => y._k - x._k || x._a - y._a).forEach(g => treeSvg.appendChild(g));
      treeSvg.getBoundingClientRect();
    }
    for (const g of treeEls.values()) g.style.opacity = g._a.toFixed(3);
    const st = $("#treeStat");
    if (st) setText(st, on ? `Now: ${shownLines} line${shownLines === 1 ? "" : "s"}${liveInfo.depth ? `, engine depth ${liveInfo.depth}` : ""}.` : "");
  }
  function syncTreeCtl() {
    const btn = $("#treeBtn"), ctl = $("#treeCtl"); if (!btn) return;
    const ana = (mode === "analysis" && !practice && !drill) || ovActive();
    btn.hidden = !ana; btn.classList.toggle("on", !!S.tree); btn.setAttribute("aria-pressed", String(!!S.tree));
    ctl.hidden = !(ana && S.tree);
    const li = $("#treeLines"), de = $("#treeDepth");
    if (document.activeElement !== li) li.value = S.treeLines;
    if (document.activeElement !== de) de.value = S.treeDepth;
    setText($("#treeLinesV"), +li.value >= 41 ? "All" : String(li.value));
    setText($("#treeDepthV"), String(de.value));
  }
  function toggleTree() {
    if (mode !== "analysis" && !ovActive()) { toast("The search tree works on the analysis board (A), or in Watch with Live analysis on", 2200); return; }
    S.tree = !S.tree; save();
    toast(S.tree ? "Search tree on" : "Search tree off", 1400);
    syncTreeCtl(); paintTree(); if (ovActive()) ovSync(); else startAnalysis();
  }
  // Arrows are kept by identity: an arrow that stays is left alone, a new one draws itself in
  // from its start square (stroke dash), so nothing flickers while the engine thinks.
  const SVGNS = "http://www.w3.org/2000/svg";
  function syncArrows(s, temp) {
    if (arrowSvg._h === s) return;
    arrowSvg._h = s;
    const want = s ? s.split("</g>").filter(Boolean).map(x => x + "</g>") : [];
    const have = new Map();
    const anim = fxLevel() > 0;
    // an arrow that is no longer wanted fades out (an engine's choice that changes cross-fades into the new
    // one instead of blinking); the one being dragged goes at once
    for (const g of [...arrowSvg.children]) {
      if (g._gone) continue;
      if (want.includes(g._k) && !have.has(g._k)) { have.set(g._k, g); continue; }
      if (!anim || g._k === arrowSvg._temp || g._k === temp) { g.remove(); continue; }
      g._gone = true; g.classList.remove("draw"); g.classList.add("gone");
      setTimeout(() => g.remove(), 260);
    }
    arrowSvg._temp = temp;
    for (const k of want) {
      if (have.has(k)) continue;
      const box = document.createElementNS(SVGNS, "svg"); box.innerHTML = k;
      const g = box.firstChild; g._k = k;
      if (anim && k !== temp) g.classList.add("draw");
      arrowSvg.appendChild(g); have.set(k, g);
    }
    for (const g of [...arrowSvg.children]) if (g._gone) arrowSvg.insertBefore(g, arrowSvg.firstChild);     // (fading ones underneath)
  }
  function renderBadges() {
    const el = $("#badges");
    const ply = livePly();
    const mv = ply >= 1 ? clsOf(ply - 1) : null, h = ply >= 1 ? hist[ply - 1] : null;
    if (!mv || !h) { setHTML(el, ""); return; }
    const [c, r] = colRow(h.to), k = CLS[mv.cls];
    // it hangs over the square's top-right corner; on the right-hand file or the top rank it tucks inside the board
    const edge = (c === 7 ? " er" : "") + (r === 0 ? " et" : "");
    setHTML(el, `<div class="badge ${mv.cls}${edge}" style="left:${(c + 1) * 12.5}%;top:${r * 12.5}%;background:${k.color}">${k.glyph}</div>`);
  }

  // ------------------------------------------------------------------ full render
  function render(animate = true) {
    const pos = shown();
    updateComparison(pos);
    sync(displayWants(), animate);
    renderSquares(pos);
    drawArrows();
    renderPlayers(pos);
    renderMoves();
    renderStatus();
    renderCoach();
    renderEval();
    renderToolbar();
    renderPill();
    renderTablebase();
    if (review) renderReviewPanel();
    emit("render");
  }

  function botSubtitle(lvl) {
    if (lvl && lvl.custom) return lvl.sf && !status.sf ? "Stockfish not installed · using Tabula" : lvl.desc;
    if (lvl && lvl.sf) {
      const nm = status.sfName || "Stockfish";
      if (!status.sf) return lvl.lc0 ? "Stockfish not installed · using lc0" : "Stockfish not installed · using Tabula";
      const STY = { defensive: "defensive squeeze", attacker: "king hunter", grinder: "endgame grinder", swindler: "swindler", gambiteer: "gambiteer", fortress: "fortress builder" };
      return lvl.brilliant ? `${nm} at full strength · sacrifice hunter` : STY[lvl.style] ? `${nm}${lvl.elo ? ` · about ${lvl.elo}` : " at full strength"} · ${STY[lvl.style]}` : lvl.elo ? `${nm} · held to ${lvl.elo}` : `${nm} at full strength`;
    }
    if (lvl && lvl.lc0 && lvl.full) {
      if (!status.lc0) return "lc0 not installed · using Tabula's own search";
      const r = (lvl.brilliant && status.brilliantRating) || status.lc0Rating;
      return r ? `lc0 search + Tabula network · rated ${r.elo} (${r.low}–${r.high})` : "lc0 search + Tabula network";
    }
    if (!lvl || lvl.full) return status.rating ? `Neural network + MCTS · rated ${status.rating}` : "Neural network + MCTS";
    return lvl.desc;
  }
  function setHTML(el, html) { if (el._h !== html) { el._h = html; el.innerHTML = html; } }
  function setText(el, t) { if (el._t !== t) { el._t = t; el.textContent = t; } }
  function renderPlayers(pos) {
    const counts = { w: {}, b: {} };
    pos.board().flat().forEach(p => { if (p) counts[p.color][p.type] = (counts[p.color][p.type] || 0) + 1; });
    const mat = c => Object.entries(counts[c]).reduce((x, [t, n]) => x + VAL[t] * n, 0);
    const diff = mat("w") - mat("b");
    for (const [id, color] of [["#playerBottom", orient], ["#playerTop", other(orient)]]) {
      const el = $(id);
      const isEngine = isEngineSide(color);
      const name = playerName(color);
      const lvl = isEngine && (mode === "play" || mode === "watch") ? LEVELS[botFor(color)] : null;
      const nb = liveCls.reduce((n, c, k) => n + (c && c.cls === "brilliant" && hist[k] && hist[k].color === color ? 1 : 0), 0);
      setHTML($(".pname", el), esc(name) + (lvl ? ` <span class="lvl${lvl.star ? " star" : ""}">${esc(lvl.tag)}</span>` : "") +
        (nb ? ` <span class="bcount" title="Brilliant moves this game">!! ${nb}</span>` : "") +
        (mode === "watch" && !meta.tour && S.watchOdds && +S.watchOdds[color] !== 1 ? ` <span class="lvl odds" title="Time odds">${+S.watchOdds[color] < 1 ? (+S.watchOdds[color] === 0.5 ? "½" : "¼") : S.watchOdds[color]}× time</span>` : ""));
      setText($(".psub", el), thinkingColor() === color && isEngine ? activityText() : isEngine ? botSubtitle(lvl) : ((!meta.human || mode === "analysis") ? (color === pos.turn() ? "to move" : "") : ""));
      el.classList.toggle("brilliant-bot", !!(lvl && lvl.star));
      el.classList.toggle("turn", !over && pos.turn() === color && viewPly === null);
      setHTML($(".avatar", el), lvl ? botAvatar(lvl, color) : isEngine || !meta.human || mode === "analysis" ? pieceSvg(color, "k")
        : `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" stroke-linecap="round"/></svg>`);
      const opp = other(color);
      let cap = "";
      for (const t of ["q", "r", "b", "n", "p"]) {
        const n = Math.max(0, (START_COUNT[t] || 0) - (counts[opp][t] || 0));
        for (let i = 0; i < n; i++) cap += pieceSvg(opp, t);
        if (n) cap += '<span class="gap"></span>';
      }
      const adv = color === "w" ? diff : -diff;
      setHTML($(".captured", el), cap + (adv > 0 ? `<span class="adv">+${adv}</span>` : ""));
    }
    renderClocks();
  }
  function renderClocks() {
    for (const [id, color] of [["#playerBottom", orient], ["#playerTop", other(orient)]]) {
      const ck = $(".clock", $(id));
      if (ck.hidden !== !clockMode) ck.hidden = !clockMode;
      if (!clockMode) continue;
      const ms = Math.max(0, clocks[color]);
      setText(ck, fmtClock(ms));
      ck.classList.toggle("run", clockStarted && !over && game.turn() === color && mode === "play");
      ck.classList.toggle("low", ms < 20000);
    }
  }
  function fmtClock(ms) {
    const s = ms / 1000;
    if (s < 20) return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
    const t = Math.ceil(s), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), x = t % 60;
    return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(x).padStart(2, "0");
  }

  function renderMoves() {
    const el = $("#moves");
    if (!hist.length) { setHTML(el, '<div class="empty">Your moves will appear here as you play.</div>'); return; }
    const fen = startFen.split(" ");
    let num = +fen[5] || 1, i = 0, h = "";
    const cell = k => {
      const c = clsOf(k);
      const ann = c && (GOOD_CLS.includes(c.cls) || BAD_CLS.includes(c.cls))
        ? `<span class="ann" style="background:${CLS[c.cls].color}">${CLS[c.cls].glyph}</span>` : "";
      return `<span class="m${livePly() === k + 1 ? " cur" : ""}" data-p="${k + 1}">${fmtSan(hist[k].san, hist[k].color)}${ann}</span>`;
    };
    if (fen[1] === "b") { h += `<span class="n">${num}.</span><span class="m">…</span>${cell(0)}`; i = 1; num++; }
    for (; i < hist.length; i += 2, num++) h += `<span class="n">${num}.</span>${cell(i)}${hist[i + 1] ? cell(i + 1) : "<span></span>"}`;
    if (el._h === h) return;           // unchanged: keep the DOM (and the scroll position) as it is
    el._h = h; el.innerHTML = h;
    const c = el.querySelector(".cur");
    if (c) { const top = c.offsetTop - el.offsetTop; if (top < el.scrollTop + 4 || top > el.scrollTop + el.clientHeight - 34) el.scrollTop = top - el.clientHeight / 2; }
    else if (viewPly === null) el.scrollTop = el.scrollHeight;
  }

  function limitText() {
    if (mode === "play") {
      const L = LEVELS[meta.level];
      const t = clockMode ? (meta.tc === "custom" ? `${S.custom.youMin}+${S.custom.youInc} vs ${S.custom.engMin}+${S.custom.engInc}` : meta.tc) : "no clock";
      return `${L.name} · ${t}`;
    }
    return S.limit === "nodes" ? `${(+S.nodes).toLocaleString()} nodes per move` : `${S.movetime} s per move`;
  }
  function openingInfo(ply) {
    const ucis = hist.slice(0, ply).map(uciOf);
    if (startFen !== START || !OPENINGS.length || !ucis.length) return { name: "", book: 0 };
    let bestLen = 0, cands = [];
    for (const o of OPENINGS) {
      let k = 0; while (k < o.uci.length && k < ucis.length && o.uci[k] === ucis[k]) k++;
      if (k > bestLen) { bestLen = k; cands = [o]; } else if (k === bestLen && k > 0) cands.push(o);
    }
    if (!bestLen) return { name: "", book: 0 };
    const full = cands.find(o => o.uci.length === bestLen && bestLen === Math.min(ucis.length, o.uci.length));
    const fams = [...new Set(cands.map(o => o.name.split(",")[0]))];
    let name = full ? full.name : fams.length === 1 ? fams[0] : "";
    if (!name) {
      const g = { e2e4: "King's Pawn Opening", d2d4: "Queen's Pawn Opening", c2c4: "English Opening", g1f3: "Réti Opening", f2f4: "Bird Opening", b2b3: "Larsen Opening" };
      const g2 = { "e2e4 e7e5": "Open Game", "e2e4 c7c5": "Sicilian Defence", "e2e4 e7e6": "French Defence", "e2e4 c7c6": "Caro-Kann Defence", "d2d4 d7d5": "Closed Game", "d2d4 g8f6": "Indian Defence" };
      name = g2[ucis.slice(0, 2).join(" ")] || g[ucis[0]] || "";
    }
    return { name, book: bestLen };
  }
  function renderStatus() {
    renderSpotter();
    const dot = $("#statusDot"); let t = "", cls = "";
    const ply = livePly();
    if (!wsReady) t = "Connecting to the engine…";
    else if (reviewing) { t = "Reviewing the game…"; cls = "think"; }
    else if (over && viewPly === null) { t = overText().title + " · " + over.reason; cls = "over"; }
    else if (viewPly !== null && mode !== "analysis") t = `Viewing move ${Math.ceil(viewPly / 2)} · press End for the live game`;
    else if (drill) { t = drill.status || `${shown().turn() === "w" ? "White" : "Black"} to move`; cls = "you"; }
    else if (mode === "analysis") { t = `Analysis · ${shown().turn() === "w" ? "White" : "Black"} to move`; cls = "think"; }
    else if (mode === "watch") { t = `${botName("w")} vs ${botName("b")}`; cls = (cur && cur.note) ? "think hunt" : "think"; if (cur && cur.note) t += ` · ${cur.note}`; }
    else if (thinking && cur && cur.purpose === "move") { t = cur.note || `${botName()} is thinking…`; cls = cur.note ? "think hunt" : "think"; }
    else if (game.turn() === meta.human) { t = "Your move"; cls = "you"; }
    else t = `${botName()} to move`;
    if (premoves.length && !over) t += ` · ${premoves.length} premove${premoves.length > 1 ? "s" : ""}`;
    $("#status").textContent = t;
    dot.className = "dot " + cls;
    renderLiveGraph();
    const op = openingInfo(ply).name;
    if (viewPly === null && (mode === "play" || mode === "analysis" || mode === "watch")) fxOpening(op);
    const sub = meta.label ? meta.label : mode === "play" ? `You play ${meta.human === "w" ? "White" : "Black"} · ${limitText()}` : mode === "watch" ? `Watching · ${botName(game.turn())} to move` : "Move freely for both sides";
    $("#opening").textContent = op ? `${op} · ${sub}` : sub;
    const tl = $("#threatLine");
    if (tl) {
      const showT = mode === "analysis" && S.threat && !practice;
      tl.hidden = !showT;
      $("#threatBtn").classList.toggle("on", !!S.threat);
      $("#threatBtn").hidden = mode !== "analysis";
      syncTreeCtl();
      if (showT) setText(tl, shown().in_check() ? "Threat: you are in check" : threat && threat.ply === livePly()
        ? `Threat: ${threat.san}${threat.mate ? " (mate in " + Math.abs(threat.mate) + ")" : ""}` : "Threat: looking…");
    }
    // compact analysis line
    const strip = $("#strip");
    const LI = shownInfo();
    const showStrip = (mode === "analysis" || mode === "watch") && LI && LI.ply === ply && !reviewing;
    strip.hidden = !showStrip;
    if (showStrip) { $("#stripEval").textContent = evalStr(whitePov(LI)); $("#stripLine").innerHTML = pvText(LI.ply, LI.lines && LI.lines[0] ? LI.lines[0].pv : LI.pv, 8); }
    const ob = $("#ovBtn");
    if (ob) { ob.hidden = mode !== "watch"; ob.classList.toggle("on", !!S.watchAna); ob.setAttribute("aria-pressed", String(!!S.watchAna)); }
    const oc = $("#ovCtl");
    if (oc) {
      oc.hidden = !(mode === "watch" && S.watchAna);
      const pw = S.watchAnaPower || "full";
      $$("#ovCtl [data-power]").forEach(b => { const on = b.dataset.power === pw; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); });
      const LI = shownInfo();
      setText($("#ovStat"), S.halt ? "Paused: the engines are off (top left)." : S.brillMax ? "Paused: Mr. Brilliant is running at full power (turn it off in the panel above)." : ov.down ? "Not connected: restart serve.bat so the server has live analysis, then reload this page." : LI && LI.depth ? `Depth ${LI.depth}${LI.nps ? `, ${(LI.nps / 1e6).toFixed(1)}M positions a second` : ""}.` : "Starting…");
    }
    ovSync();          // Live analysis follows the position on the board
  }
  function renderPill() {
    const el = $("#enginePill"), led = $("i", el), sp = $("span", el);
    const where = status.gpu ? `GPU · ${status.gpu.device_name || "graphics"}` : "CPU";
    if (!wsReady) { led.className = "led"; sp.textContent = "Connecting to the engine…"; return; }
    if (S.halt) { led.className = "led"; sp.textContent = "Engines off · nothing is computing"; return; }
    if (reviewing) { led.className = "led busy"; sp.textContent = "Reviewing the game…"; return; }
    const eng = !liveInfo ? "" : liveInfo.engine === "lc0" ? "lc0 · " : liveInfo.engine === "stockfish" ? `${liveInfo.engine_name || status.sfName || "Stockfish"} · ` : "";
    if (drill) { led.className = "led ok"; sp.textContent = `Training · ${where}`; return; }
    if (brillOn()) {
      const bi = brillInfo(), now = performance.now();
      if (!bi) renderPill.nps = 0;
      else if (!renderPill.nps || now - (renderPill.t || 0) >= statsEvery()) { renderPill.nps = bi.nps; renderPill.t = now; }
      led.className = "led busy"; sp.textContent = `Mr. Brilliant · full power${renderPill.nps ? ` · ${fmtCount(renderPill.nps, true)} nodes/s` : ""}`; return;
    }
    if (thinking || mode === "analysis" || mode === "watch") { led.className = "led busy"; sp.textContent = `${mode === "analysis" ? "Analysing" : "Thinking"} · ${eng}${where}`; return; }
    led.className = "led ok"; sp.textContent = `Engine ready · ${where}${status.net ? " · " + status.net : ""}`;
  }

  // ------------------------------------------------------------------ eval + engine panel
  function whitePov(info) {
    const s = info.stm === "w" ? 1 : -1;
    return { cp: info.cp * s, mate: info.mate == null ? null : info.mate * s, v: info.value * s };
  }
  function evalStr(e, short) {
    if (e.mate != null && e.mate !== 0) return (e.mate > 0 ? "M" : "-M") + Math.abs(e.mate);
    const v = e.cp / 100, pawns = (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(Math.abs(v) >= 10 ? 0 : 1);
    if (S.evalFmt === "pawns" || (e.v == null && e.cp == null)) return pawns;
    const w = e.v != null ? (e.v + 1) * 50 : 100 / (1 + Math.exp(-0.00368 * e.cp));     // White's winning chances
    const pct = Math.round(w) + "%";
    return S.evalFmt === "win" ? pct : short ? pawns : `${pawns} · ${pct}`;
  }
  function currentEval() {
    if (reviewValid()) { const e = review.ev[livePly()]; if (e) return { cp: e.cpW ?? 0, mate: e.mateW, v: e.w / 50 - 1 }; }
    if (ovActive()) { const o = shownInfo(); if (o) return whitePov(o); }
    else if ((mode === "analysis" || mode === "watch" || S.spoil) && liveInfo) return whitePov(liveInfo);
    if (lastFinal) return whitePov(lastFinal);
    return null;
  }
  // The evaluation bar: White's share fills from White's side, the number rides on the edge between the two,
  // ticks mark level and about one, two and five pawns, the edge turns gold for a forced mate, and when a move
  // swings the evaluation a fading band shows where it was. Hover or focus it for the details.
  const evb = { ply: -1, share: 0.5, key: "" };
  $("#evalbar").addEventListener("click", cycleEvalFmt);
  $("#evalbar").addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); cycleEvalFmt(); } });
  function cycleEvalFmt() {
    S.evalFmt = S.evalFmt === "win" ? "pawns" : "win"; save();
    toast(S.evalFmt === "win" ? "Evaluations as win chance" : "Evaluations in pawns", 1300);
    renderEval(); renderEngine && renderEngine();
  }
  // the second-best move and how much it gives away: the hatched margin on the bar
  function nextRow(L, li) {
    if (!L || L[0].cp == null || L[1].cp == null) return "";
    let san = ""; try { san = sanOf(positionAt(li.ply), L[1].pv[0]); } catch (x) { return ""; }
    const loss = Math.max(0, (L[0].cp - L[1].cp) / 100);
    return `<span>Next best</span><b>${esc(san)} <i>${loss < 0.05 ? "as good" : "−" + loss.toFixed(loss >= 10 ? 0 : 1)}</i></b>`;
  }
  // White's share move by move, from whatever this game has: a review, the analysis board's searches, or the bots'
  function evHistory() {
    const out = [];
    for (let p = 0; p <= hist.length; p++) {
      let v = null;
      if (reviewValid() && review.ev[p]) v = review.ev[p].w / 100;
      else if (anaCache[p] && anaCache[p].value != null && anaCache[p].stm) v = ((anaCache[p].stm === "w" ? anaCache[p].value : -anaCache[p].value) + 1) / 2;
      else if (evTrack[p] != null) v = evTrack[p];
      if (v != null) out.push([p, Math.min(1, Math.max(0, v))]);
    }
    return out;
  }
  function sparkline(ply) {
    const pts = evHistory(); if (pts.length < 2) return "";
    const W = 186, H = 38, N = Math.max(hist.length, 8), X = p => (p / N) * W, Y = v => (H - v * H);
    let d = `M0 ${H} L${X(pts[0][0]).toFixed(1)} ${Y(pts[0][1]).toFixed(1)}`;
    for (const [p, v] of pts) d += ` L${X(p).toFixed(1)} ${Y(v).toFixed(1)}`;
    d += ` L${X(pts[pts.length - 1][0]).toFixed(1)} ${H} Z`;
    const here = pts.find(q => q[0] === ply);
    return `<svg class="spark" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true"><path d="${d}"/><line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}"/>` +
      `<line class="now" x1="${X(ply).toFixed(1)}" x2="${X(ply).toFixed(1)}" y1="0" y2="${H}"/>${here ? `<circle cx="${X(ply).toFixed(1)}" cy="${Y(here[1]).toFixed(1)}" r="3"/>` : ""}</svg>`;
  }
  // win / draw / loss for White, from Stockfish's own model (per thousand), when it sent one for this position
  function wdlWhite(li) {
    if (!li || !Array.isArray(li.wdl) || li.wdl.length !== 3) return null;
    const [w, d, l] = li.wdl; return li.stm === "w" ? [w, d, l] : [l, d, w];
  }
  function evalDetails(e, share, L, li) {
    if (!e) return { text: "No evaluation yet", card: "<b>No evaluation yet</b>" };
    const side = e.mate ? (e.mate > 0 ? "White" : "Black") : Math.abs(e.cp) < 15 ? "" : e.cp > 0 ? "White" : "Black";
    const pawns = Math.abs(e.cp / 100).toFixed(Math.abs(e.cp) >= 1000 ? 0 : 1);
    const head = e.mate ? `${side} mates in ${Math.abs(e.mate)}` : side ? `${side} is better by ${pawns}` : "Level";
    const win = Math.round(share * 100);
    const info = (mode === "analysis" || mode === "watch" || S.spoil) && shownInfo() ? shownInfo() : null;
    const best = info && (info.lines && info.lines[0] ? info.lines[0].pv[0] : info.best);
    let bestSan = ""; try { bestSan = best ? sanOf(positionAt(info.ply), best) : ""; } catch (x) { bestSan = ""; }
    const wdl = !e.mate && wdlWhite(li);
    const rows = [e.mate ? "" : wdl ? `<span>White wins</span><b>${Math.round(wdl[0] / 10)}%</b><span>Draw</span><b>${Math.round(wdl[1] / 10)}%</b><span>Black wins</span><b>${Math.round(wdl[2] / 10)}%</b>`
                  : `<span>White's chances</span><b>${win}%</b>`, info && info.depth ? `<span>Depth</span><b>${info.depth}</b>` : "",
                  bestSan ? `<span>Best move</span><b>${esc(bestSan)}</b>` : "", nextRow(L, li)].join("");
    const tri = wdl ? `<div class="tri" aria-hidden="true"><i style="flex:${wdl[0]}"></i><i style="flex:${wdl[1]}"></i><i style="flex:${wdl[2]}"></i></div>` : "";
    return { text: `${head}${e.mate ? "" : wdl ? `, White wins ${Math.round(wdl[0] / 10)}%, draw ${Math.round(wdl[1] / 10)}%, Black wins ${Math.round(wdl[2] / 10)}%` : `, White ${win}% to win`}`,
             card: `<b class="h">${esc(head)}</b>${tri}${rows ? `<div class="g">${rows}</div>` : ""}${sparkline(livePly())}<p class="hint">Click the bar to switch pawns and win chance</p>` };
  }
  // The edge moves on a spring (a slight, physical overshoot) rather than a fixed-time slide; the number, the
  // details card, the margin band and the glow beside the bar all ride with it, one frame at a time.
  const evs = { x: 0.5, v: 0, t: 0.5, raf: 0, last: 0, m: null };
  function evApply() {
    const bar = $("#evalbar"), row = bar.parentElement, s = evs.x, edge = orient === "b" ? 1 - s : s;
    $("#evalfill").style.height = (s * 100).toFixed(2) + "%";
    row.style.setProperty("--e", edge.toFixed(4));
    const txt = $("#evaltext");
    txt.classList.toggle("onw", s >= 0.5); txt.classList.toggle("below", edge >= 0.5);
    // the margin: from the best move's evaluation to the second-best's (how precise the side to move must be)
    const mg = $("#evalmargin");
    if (evs.m == null) mg.style.opacity = "0";
    else {
      const a = Math.min(0.97, Math.max(0.03, s + (evs.m - evs.t))), lo = Math.min(s, a), hi = Math.max(s, a);
      mg.style.setProperty("--lo", (lo * 100).toFixed(2) + "%"); mg.style.setProperty("--hi", (hi * 100).toFixed(2) + "%");
      mg.style.opacity = hi - lo > 0.012 ? "1" : "0";
    }
  }
  function evStep(now) {
    const dt = Math.min(0.033, (now - evs.last) / 1000); evs.last = now;
    const a = 120 * (evs.t - evs.x) - 15 * evs.v;               // stiffness and damping: about 15% overshoot
    evs.v += a * dt; evs.x += evs.v * dt;
    if (Math.abs(evs.t - evs.x) < 0.0004 && Math.abs(evs.v) < 0.002) { evs.x = evs.t; evs.v = 0; evs.raf = 0; evApply(); return; }
    evApply(); evs.raf = requestAnimationFrame(evStep);
  }
  function evTo(t) {
    evs.t = t;
    if (!fxLevel() || document.hidden) { evs.x = t; evs.v = 0; evApply(); return; }
    if (!evs.raf) { evs.last = performance.now(); evs.raf = requestAnimationFrame(evStep); }
  }
  function renderEval() {
    const bar = $("#evalbar"), row = bar.parentElement, e = currentEval();
    bar.classList.toggle("off", !S.evalbar);
    bar.classList.toggle("flip", orient === "b");
    bar.classList.toggle("ev-fx", fxLevel() === 2);
    let share = 0.5;
    if (e) share = e.mate ? (e.mate > 0 ? 1 : 0) : (e.v + 1) / 2;
    const raw = share;
    share = Math.min(0.97, Math.max(0.03, share));
    const mate = !!(e && e.mate);
    bar.classList.toggle("mate", mate); bar.classList.toggle("mate-b", mate && e.mate < 0);
    row.classList.toggle("ev-mate", mate && S.evalbar);
    // a move that swings the evaluation leaves a fading band from where it was
    // (compared once the new position's search has some depth: the first shallow numbers are unreliable)
    const live = (mode === "analysis" || mode === "watch" || S.spoil) && !reviewValid();
    const ply = livePly(), li = live && shownInfo() && shownInfo().ply === ply ? shownInfo() : null;
    const settled = live ? !!li && (li.final || (li.depth || 0) >= 10) : true;
    // the second-best line, White's share after it (only while the engine reports two lines here)
    const L = li && li.lines && li.lines.length > 1 && !mate ? li.lines : null;
    evs.m = L && L[1].q != null ? Math.min(0.97, Math.max(0.03, ((li.stm === "w" ? L[1].q : -L[1].q) + 1) / 2)) : null;
    if (e && ply !== evb.ply && settled) {
      if (evb.ply >= 0 && Math.abs(share - evb.share) > 0.06 && fxLevel() && S.evalbar) {
        const sw = $("#evalswing"), lo = Math.min(share, evb.share), hi = Math.max(share, evb.share);
        sw.style.setProperty("--lo", (lo * 100).toFixed(1) + "%"); sw.style.setProperty("--hi", (hi * 100).toFixed(1) + "%");
        sw.className = "evalswing " + (share > evb.share ? "up" : "down");
        sw.getAnimations().forEach(a => a.cancel());
        sw.animate([{ opacity: 0.9 }, { opacity: 0.9, offset: 0.25 }, { opacity: 0 }], { duration: 1800, easing: "ease-out", fill: "forwards" });
        bar.classList.remove("swing"); void bar.offsetWidth; bar.classList.add("swing");
        // the lead changed hands: the whole bar answers
        if ((share - 0.5) * (evb.share - 0.5) < 0 && Math.abs(share - 0.5) > 0.03 && Math.abs(evb.share - 0.5) > 0.03) {
          bar.classList.remove("cross"); void bar.offsetWidth; bar.classList.add("cross");
        }
      }
      evb.ply = ply;
    }
    if (e && settled && ply === evb.ply) evb.share = share;
    evTo(share);
    const d = evalDetails(e, raw, L, li);
    // Mr. Brilliant's own evaluation (after the move he would play): an orange mark on the bar with his number
    const be = brillEval(), mk = $("#evalbrill"), tag = $("#evalbrillTag");
    let brow = "";
    if (be && S.evalbar) {
      const w = whitePov(be), bs = Math.min(0.97, Math.max(0.03, w.mate ? (w.mate > 0 ? 1 : 0) : (w.v + 1) / 2));
      const txt = evalStr(w, true), mv = comparison.moves?.brilliant?.san || "";
      mk.style.setProperty("--b", bs.toFixed(4)); row.style.setProperty("--be", (orient === "b" ? 1 - bs : bs).toFixed(4));
      mk.hidden = false; tag.hidden = false;
      tag.innerHTML = `<i></i>${esc(txt)}`; tag.title = `Mr. Brilliant's evaluation${mv ? ` after ${mv}` : ""}: ${txt}`;
      brow = `<div class="ec-brill"><i></i><span>Mr. Brilliant${mv ? ` (${esc(mv)})` : ""}</span><b>${esc(evalStr(w))}</b></div>`;
    } else { mk.hidden = true; tag.hidden = true; }
    const card = d.card + brow;
    bar.setAttribute("aria-valuenow", String(Math.round(raw * 100)));
    bar.setAttribute("aria-valuetext", d.text + (be ? `. Mr. Brilliant: ${evalStr(whitePov(be))}` : ""));
    if (evb.key !== card) { evb.key = card; $("#evalcard").innerHTML = card; }
    const aw = $("#auraW"), ab = $("#auraB");
    if (aw && ab) {
      const on = fxLevel() && e && S.evalbar ? 1 : 0, lean = (share - 0.5) * 2;        // -1 Black ... +1 White
      aw.style.opacity = on ? Math.max(0, lean).toFixed(2) : 0;
      ab.style.opacity = on ? Math.max(0, -lean).toFixed(2) : 0;
    }
    $("#evaltext").textContent = e ? evalStr(e, true).replace(/^[+−]/, "") : S.evalFmt === "win" ? "50%" : "0.0";
  }
  const pvMemo = new Map();
  function pvText(ply, pv, limit = 14) {
    const key = `${fenAt(ply)}|${(pv || []).slice(0, limit).join(" ")}|${S.fig}|${S.pieces}`;
    if (pvMemo.has(key)) return pvMemo.get(key);
    const out = pvTextRaw(ply, pv, limit);
    if (pvMemo.size > 400) pvMemo.clear();
    pvMemo.set(key, out);
    return out;
  }
  function pvTextRaw(ply, pv, limit) {
    const pos = positionAt(ply), c = new Chess(pos.fen());
    let n = +pos.fen().split(" ")[5] || 1; const out = [];
    (pv || []).slice(0, limit).forEach((u, i) => {
      const turn = c.turn(); const m = c.move(uciObj(u)); if (!m) return;
      const txt = (i === 0 ? "<b>" : "") + fmtSan(m.san, turn) + (i === 0 ? "</b>" : "");
      if (turn === "w") out.push(`${n}. ${txt}`); else { out.push(i === 0 ? `${n}… ${txt}` : txt); n++; }
    });
    return out.join(" ");
  }
  function renderEngine() {
    const info = shownInfo();
    if (!info && brillOn()) {          // full power, before his first result here: no numbers left over from another search
      Object.assign(meter, { final: true, nodes: 0, nps: 0, time: 0, hold: true }); Object.assign(meter.shown, { nodes: 0, nps: 0, time: 0 });
      for (const id of ["#eDepth", "#eNodes", "#eNps", "#eTime"]) setText($(id), "–");
      setText($("#eEval"), "…"); setText($("#eWin"), "Mr. Brilliant is starting at full power");
      setHTML($("#eLines"), ""); setHTML($("#eCands"), "");
      return;
    }
    if (!info || (cur && cur.purpose === "review")) return;
    if (mode === "play" && !S.spoil && cur && cur.purpose === "move" && !info.final) return;
    const e = whitePov(info);
    meterTarget(info, e);
    // the depth and lines change at most once per "Numbers change every" (a new position shows at once,
    // and the last update is never lost: it is written when the wait is over)
    const now = performance.now(), every = statsEvery(), key = info.ply + "|" + (info.stm || "");
    clearTimeout(renderEngine.later);
    if (key === renderEngine.key && !info.final && now - (renderEngine.t || 0) < every) {
      renderEngine.later = setTimeout(renderEngine, every - (now - renderEngine.t) + 5);
      return;
    }
    renderEngine.t = now; renderEngine.key = key;
    setText($("#eDepth"), `${info.depth}/${info.seldepth}`);
    const sign = info.stm === "w" ? 1 : -1;
    // (the search tree may ask for many more lines than the panel lists)
    const lines = (info.lines && info.lines.length ? info.lines : [{ pv: info.pv, cp: info.cp }]).slice(0, Math.max(1, Math.min(5, +S.mpv || 3)));
    setHTML($("#eLines"), lines.map(l => {
      const cpw = l.cp * sign; const ev = evalStr({ cp: cpw, mate: null });
      return `<div class="line"><span class="ev ${cpw >= 0 ? "w" : "b"}">${ev}</span><span class="mv">${pvText(info.ply, l.pv, 12)}</span></div>`;
    }).join(""));
    const pos = positionAt(info.ply);
    const tot = (info.top || []).reduce((x, t) => x + t.visits, 0) || 1;
    if (!(info.top || []).length) { setHTML($("#eCands"), ""); return; }      // Stockfish: no visit shares
    setHTML($("#eCands"), `<div class="cand head"><span>move</span><span>share of search</span><span class="r">visits</span><span class="r">win</span></div>` +
      (info.top || []).map(t => `<div class="cand"><span>${fmtSan(sanOf(pos, t.uci), info.stm)}</span><span class="bar"><i style="width:${(100 * t.visits / tot).toFixed(1)}%"></i></span><span class="r">${t.visits.toLocaleString()}</span><span class="r">${Math.round((t.q + 1) * 50)}%</span></div>`).join(""));
  }
  // Live search numbers count smoothly between engine updates (which arrive ~4x a second):
  // nodes and time run on at the measured speed, the evaluation and win chance glide to
  // their new values. One small animation loop, only while a search is shown.
  const meter = { on: false, t: 0, final: true, nodes: 0, nps: 0, time: 0, cp: 0, v: 0, mate: null, stm: "w",
                  shown: { nodes: 0, nps: 0, time: 0, cp: 0, v: 0 } };
  const statsEvery = () => 1000 * Math.max(0.25, Math.min(2, +S.statsEvery || 1));
  function meterTarget(info, e) {
    const m = meter, fresh = info.final !== m.final || info.nodes < m.nodes;     // a new search: start from here
    Object.assign(m, { hold: false, t: performance.now(), final: !!info.final, nodes: info.nodes, nps: info.nps, time: info.time,
                       cp: e.mate ? (e.mate > 0 ? 2000 : -2000) : e.cp, v: e.v, mate: e.mate, stm: info.stm });
    if (fresh) { if (info.nodes < m.shown.nodes) m.shown.nodes = info.nodes; m.shown.time = info.time; }
    // the time runs on the page's own clock from the start of the search (Mr. Brilliant: from when he
    // started on this position), so it keeps counting smoothly however far apart the engine's reports are
    const now = performance.now();
    if (info.t0) m.start = info.t0;
    else if (fresh || !m.start || now - m.start < info.time * 1000) m.start = now - info.time * 1000;
    if (!m.on) { m.on = true; requestAnimationFrame(meterTick); }
  }
  function fmtCount(n, rate = false) {
    n = Math.max(0, Math.round(n));
    if (n >= 10e6) return (n / 1e6).toFixed(1) + "M";
    if (n >= 1e6) return (n / 1e6).toFixed(2) + "M";
    if (n >= 100e3) return Math.round(n / 1e3) + "k";
    if (rate && n >= 1000) return (Math.round(n / 100) * 100).toLocaleString();    // speed: nearest 100
    return n.toLocaleString();
  }
  function meterTick(now) {
    const m = meter, sh = m.shown;
    const dt = m.final ? 0 : Math.min(3, (now - m.t) / 1000);              // run on at the measured speed between reports
    const ease = (a, b, k = 0.22) => a + (b - a) * k;
    sh.nodes = Math.max(sh.nodes, ease(sh.nodes, m.nodes + m.nps * dt, 0.35));
    sh.time = m.final ? m.time : Math.max(sh.time, m.start ? (now - m.start) / 1000 : m.time + dt);
    sh.nps = ease(sh.nps, m.nps, 0.15);
    sh.cp = ease(sh.cp, m.cp); sh.v = ease(sh.v, m.v);
    const settled = m.final && Math.abs(sh.cp - m.cp) < 0.5 && Math.abs(sh.nodes - m.nodes) < 1 && Math.abs(sh.nps - m.nps) < 1;
    // the values glide every frame, but the text changes at most ~5 times a second, and big
    // counts are shortened (851k, 1.2M), so the digits stay readable instead of flickering
    if (m.hold) { m.on = false; return; }
    if (settled || now - (m.wrote || 0) >= statsEvery()) {
      m.wrote = now;
      setText($("#eNodes"), fmtCount(settled ? m.nodes : sh.nodes));
      setText($("#eNps"), fmtCount(settled ? m.nps : sh.nps, true));
      setText($("#eTime"), sh.time.toFixed(1) + " s");
      setText($("#eEval"), m.mate ? evalStr({ cp: m.cp, mate: m.mate }) : evalStr({ cp: Math.round(sh.cp), mate: null }));
      setText($("#eWin"), `White ${Math.round((sh.v + 1) * 50)}% · ${m.stm === "w" ? "White" : "Black"} to move`);
    }
    if (settled || document.hidden) { m.on = false; return; }
    requestAnimationFrame(meterTick);
  }
  function resetEnginePanel() {
    ["#eEval", "#eDepth", "#eNodes", "#eNps", "#eTime"].forEach(s => setText($(s), "–")); setText($("#eWin"), "");
    setHTML($("#eLines"), ""); setHTML($("#eCands"), "");
    meter.final = true; Object.assign(meter.shown, { nodes: 0, nps: 0, time: 0 }); meter.nodes = 0;
  }

  function renderToolbar() {
    const playing = mode === "play" && !over;
    $("#tNow").disabled = !(thinking && cur && cur.purpose === "move");
    $("#tHint").disabled = !(playing && game.turn() === meta.human && !thinking && viewPly === null && wsReady) || !rationed("hint");
    $("#tUndo").disabled = mode === "watch" || !hist.length || reviewing || !rationed("tb");
    $("#tAnalyse").classList.toggle("on", mode === "analysis");
    const returning = mode === "analysis" && pausedGame;
    $("#tAnalyse span").textContent = returning ? "Back to game" : "Analyse";
    $("#tAnalyse").title = returning ? "Resume the paused game (A)" : "Analysis board (A)";
    $("#tWatch").classList.toggle("on", mode === "watch");
    $("#aResign").disabled = !playing;
    $("#aDraw").disabled = !playing || hist.length < 2;
    $("#aReview").disabled = !hist.length || reviewing || (mode === "play" && !over);
  }

  // ------------------------------------------------------------------ coach line (review)
  function renderCoach() {
    const el = $("#coach");
    const ply = livePly();
    const mv = ply >= 1 ? clsOf(ply - 1) : null;
    if (!mv) { el.hidden = true; return; }
    const h = hist[ply - 1], k = CLS[mv.cls];
    const num = Math.ceil(ply / 2) + (h.color === "w" ? ". " : "… ");
    const who = num + fmtSan(h.san, h.color);
    const art = { brilliant: "is brilliant!! A sacrifice that works", great: "is a great move: the only good one here",
                  best: "is the best move", excellent: "is excellent", good: "is a good move", book: "is a book move",
                  inaccuracy: "is an inaccuracy", mistake: "is a mistake", blunder: "is a blunder" }[mv.cls];
    let extra = "";
    if (["inaccuracy", "mistake", "blunder", "good"].includes(mv.cls) && mv.bestSan) extra = ` Best was <b>${fmtSan(mv.bestSan, h.color)}</b>.`;
    if (!reviewValid()) extra += ' <span class="livetag">live</span>';
    el.innerHTML = `<span class="cb" style="background:${k.color}">${k.glyph}</span><span><b>${who}</b> ${art}.${extra}</span>`;
    el.hidden = false;
  }

  // ------------------------------------------------------------------ move generation for the UI
  function isPremoveTurn() { return !practice && mode === "play" && !over && game.turn() !== meta.human; }
  function interactColor() {
    if (promoOpen || reviewing) return null;
    if (drill) return drill.locked || drill.show ? null : game.turn();
    if (practice) return practice.state === "ask" && !practice.show ? shown().turn() : null;
    if (mode === "watch") return null;
    if (mode === "analysis") return shown().turn();
    if (viewPly !== null || over) return null;
    if (game.turn() === meta.human) return meta.human;
    return S.premove ? meta.human : null;
  }
  function premoveBoard() {
    const b = {};
    game.board().forEach((row, r) => row.forEach((p, c) => { if (p) b[FILES[c] + (8 - r)] = p; }));
    for (const pm of premoves) {
      const p = b[pm.from]; if (!p) continue;
      delete b[pm.from];
      b[pm.to] = pm.promotion ? { type: pm.promotion, color: p.color } : p;
      if (p.type === "k" && Math.abs(FILES.indexOf(pm.from[0]) - FILES.indexOf(pm.to[0])) === 2) {
        const rank = pm.from[1], kside = pm.to[0] === "g";
        const rf = (kside ? "h" : "a") + rank, rt = (kside ? "f" : "d") + rank;
        if (b[rf] && b[rf].type === "r") { b[rt] = b[rf]; delete b[rf]; }
      }
    }
    return b;
  }
  function premoveDests(from) {
    const b = premoveBoard(), p = b[from]; if (!p) return [];
    const f = FILES.indexOf(from[0]), r = +from[1], out = [];
    const add = (df, dr) => { const nf = f + df, nr = r + dr; if (nf >= 0 && nf < 8 && nr >= 1 && nr <= 8) out.push(FILES[nf] + nr); };
    const ray = dirs => dirs.forEach(([df, dr]) => { for (let k = 1; k < 8; k++) add(df * k, dr * k); });
    const D = [[1, 1], [1, -1], [-1, 1], [-1, -1]], O = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    if (p.type === "n") [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]].forEach(([a, c]) => add(a, c));
    if (p.type === "b") ray(D);
    if (p.type === "r") ray(O);
    if (p.type === "q") ray([...D, ...O]);
    if (p.type === "k") { [...D, ...O].forEach(([a, c]) => add(a, c)); const home = p.color === "w" ? "1" : "8"; if (from === "e" + home) out.push("g" + home, "c" + home); }
    if (p.type === "p") {
      const dir = p.color === "w" ? 1 : -1;
      add(0, dir); if ((p.color === "w" && r === 2) || (p.color === "b" && r === 7)) add(0, 2 * dir);
      add(1, dir); add(-1, dir);   // captures and recaptures: the target may be empty or even our own piece right now
    }
    return out;  // own-occupied squares stay allowed: that is how you premove a recapture
  }
  function destinations(from) {
    if (isPremoveTurn()) return premoveDests(from);
    return shown().moves({ square: from, verbose: true }).map(m => m.to);
  }
  function pieceForInteraction(sq) { return isPremoveTurn() ? premoveBoard()[sq] || null : shown().get(sq); }

  // ------------------------------------------------------------------ input
  let drag = null, rdown = null, altHeld = false;
  function boardPoint(e) {
    const r = sqLayer.getBoundingClientRect(), y = (e.clientY - r.top) / r.height;
    return [(e.clientX - r.left) / r.width, y];
  }
  function sqFromEvent(e) {
    const [x, y] = boardPoint(e);
    const c = Math.floor(x * 8), rr = Math.floor(y * 8);
    return c < 0 || c > 7 || rr < 0 || rr > 7 ? null : sqAt(c, rr);
  }
  boardEl.addEventListener("contextmenu", e => e.preventDefault());
  boardEl.addEventListener("pointerdown", e => {
    const sq = sqFromEvent(e); if (!sq) return;
    if (e.button === 2) {
      if (premoves.length || selected) { premoves = []; selected = null; render(true); }
      const col = e.shiftKey ? "g" : (e.ctrlKey || e.metaKey) ? "b" : e.altKey ? "r" : "o";
      rdown = { from: sq, col }; tempArrow = { from: sq, to: sq, col };
      boardEl.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button !== 0) return;
    if (promoOpen) { closePromo(); return; }
    if (arrows.size || marks.size || hintArrow) { arrows.clear(); marks.clear(); hintArrow = null; drawArrows(); renderSquares(); }
    const who = interactColor();
    if (!who) { if (selected) { selected = null; renderSquares(); } return; }
    altHeld = e.altKey;
    if (S.moveMethod !== "drag" && selected && selected !== sq && destinations(selected).includes(sq)) { const from = selected; selected = null; tryMove(from, sq, false); return; }
    const p = pieceForInteraction(sq);
    if (p && p.color === who) {
      const was = selected === sq; selected = sq; renderSquares();
      const pe = pieceAt(sq);
      if (pe && S.moveMethod !== "click") { drag = { sq, el: pe.el, x0: e.clientX, y0: e.clientY, moved: false, was }; boardEl.setPointerCapture(e.pointerId); }
    } else {
      selected = null;
      if (premoves.length && isPremoveTurn()) { premoves = []; render(true); toast("Premoves cancelled", 1200); }
      else renderSquares();
    }
  });
  boardEl.addEventListener("pointermove", e => {
    if (rdown) { const sq = sqFromEvent(e); if (sq && sq !== tempArrow.to) { tempArrow.to = sq; drawArrows(); } return; }
    if (!drag) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 4) return;
    if (!drag.moved) {
      drag.moved = true;
      drag.ghost = drag.el.cloneNode(true); drag.ghost.classList.add("ghost"); pcLayer.appendChild(drag.ghost);
      drag.el.classList.add("drag");
    }
    const [x, y] = boardPoint(e);
    drag.el.style.transform = `translate(${x * 800 - 50}%, ${y * 800 - 50}%) scale(${S.dragGrow ? 1.14 : 1})`;
    const sq = sqFromEvent(e);
    if (sq !== drag.hover) { if (drag.hover) sqEls[drag.hover].classList.remove("hover"); drag.hover = sq; if (sq) sqEls[sq].classList.add("hover"); }
  });
  function endDrag(e) {
    if (e.button === 2 && rdown) {
      const to = sqFromEvent(e) || rdown.from;
      if (to === rdown.from) { marks.has(to) ? marks.delete(to) : marks.add(to); renderSquares(); }
      else { const k = rdown.from + to; if (arrows.get(k) === rdown.col) arrows.delete(k); else arrows.set(k, rdown.col); }
      rdown = null; tempArrow = null; drawArrows(); return;
    }
    if (!drag) return;
    const d = drag; drag = null;
    d.el.classList.remove("drag");
    if (d.ghost) d.ghost.remove();
    if (d.hover) sqEls[d.hover].classList.remove("hover");
    const sq = sqFromEvent(e);
    altHeld = altHeld || e.altKey;
    if (!d.moved && S.moveMethod === "drag") { selected = null; renderSquares(); return; }      // drag only: a click does nothing
    if (d.moved) {
      if (sq && sq !== d.sq && destinations(d.sq).includes(sq)) { selected = null; tryMove(d.sq, sq, true); }
      else { const pe = pieceEls.find(p => p.el === d.el); if (pe) place(pe.el, pe.sq); if (sq !== d.sq) selected = null; renderSquares(); }
    } else if (d.was) { selected = null; renderSquares(); }
  }
  boardEl.addEventListener("pointerup", endDrag);
  boardEl.addEventListener("pointercancel", () => {
    if (drag) { const pe = pieceEls.find(p => p.el === drag.el); drag.el.classList.remove("drag"); if (drag.ghost) drag.ghost.remove(); if (pe) place(pe.el, pe.sq); drag = null; }
    rdown = null; tempArrow = null; drawArrows();
  });

  function tryMove(from, to, dragged) {
    const pre = isPremoveTurn();
    const p = pieceForInteraction(from); if (!p) return;
    const promoting = p.type === "p" && (to[1] === "8" || to[1] === "1");
    const finish = promo => {
      if (pre) {
        if (+S.premoveMax > 0 && premoves.length >= +S.premoveMax) { toast(`Up to ${S.premoveMax} premove${S.premoveMax > 1 ? "s" : ""} (Settings)`, 1400); render(true); return; }
        premoves.push({ from, to, promotion: promo }); sound("premove"); render(true); return;
      }
      commitUserMove({ from, to, promotion: promo });
    };
    // promotion: always ask, always queen, or queen unless Alt (Option) is held
    const ask = S.promo === "ask" || (S.promo === "alt" && altHeld);
    if (promoting && ask && !pre) { askPromo(from, to, p.color, finish); return; }
    finish(promoting ? "q" : undefined);
  }
  function askPromo(from, to, color, cb) {
    promoOpen = true;
    const box = $("#promo"), [c, r] = colRow(to), down = r === 0;
    box.style.left = c * 12.5 + "%"; box.style.top = down ? "0" : "auto"; box.style.bottom = down ? "auto" : "0";
    const order = down ? ["q", "n", "r", "b"] : ["b", "r", "n", "q"];
    box.innerHTML = order.map(t => `<button data-t="${t}" aria-label="${t}">${pieceSvg(color, t)}</button>`).join("");
    box.hidden = false;
    box.onclick = ev => { const b = ev.target.closest("button"); if (!b) return; ev.stopPropagation(); closePromo(true); cb(b.dataset.t); };
    box.onpointerdown = ev => ev.stopPropagation();
    closePromo.restore = () => { const pe = pieceAt(from); if (pe) place(pe.el, pe.sq); };
  }
  function closePromo(chosen) { promoOpen = false; $("#promo").hidden = true; if (!chosen && closePromo.restore) closePromo.restore(); renderSquares(); }

  // ------------------------------------------------------------------ making moves
  // ------------------------------------------------------------------ the Spotter (a coach)
  // On your turn against a bot, lc0 quietly runs Mr. Brilliant's sacrifice check on your position
  // (capped like Smooth analysis, and dropped the moment you move). If you have a brilliant move,
  // the Spotter says so -- with a hint, then the move and its line, only when you ask.
  const SPOT_TIME = 2.5;
  let spot = null;           // { ply, state: "looking" | "found" | "none", b, hint }
  function startSpot() {
    spot = null; renderSpotter();
    if (!S.spotter || !(status.sf || status.lc0) || mode !== "play" || over || !meta.human || game.turn() !== meta.human) return;
    if ((hist.length < 8 && startFen === START) || thinking || reviewing || !wsReady) return;
    spot = { ply: hist.length, state: "looking", hint: 0 };
    go("spot", { mode: "time", movetime: SPOT_TIME });
    renderSpotter();
  }
  function spotResult(ply, m) {
    if (!spot || spot.ply !== ply || hist.length !== ply) return;
    spot.state = m.brilliant ? "found" : "none";
    spot.b = m.brilliant || null;
    if (spot.b) sound("notify");
    renderSpotter(); drawArrows(); renderSquares();
  }
  function spotterAfterYourMove(mv) {
    const s = spot; spot = null;
    if (s && s.state === "looking") stopSearch();
    if (s && s.state === "found" && s.b && hist.length - 1 === s.ply) {
      const k = s.ply;
      if (uciOf(mv) === s.b.uci) {
        liveCls[k] = { cls: "brilliant", loss: s.b.loss, before: s.b.before, after: s.b.after, best: s.b.uci, bestSan: s.b.san };
        if (pendingLive && pendingLive.k === k) pendingLive = null;
        setTimeout(() => announce(liveCls[k], k), 0);
      } else toast(`Spotter: you missed a brilliancy, ${s.b.san}`, 3200);
    }
    renderSpotter(); drawArrows();
  }
  function spotLine(b) {
    try { return pvText(spot.ply, b.pv || [b.uci], 8); } catch (e) { return esc(b.san); }
  }
  function renderSpotter() {
    const el = $("#spotter");
    if (!el) return;
    const show = spot && mode === "play" && viewPly === null && (spot.state === "found" || spot.state === "looking");
    el.hidden = !show;
    if (!show) { setHTML(el, ""); return; }
    const eye = '<span class="sp-av"><svg viewBox="0 0 24 24"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3.2"/></svg></span>';
    if (spot.state === "looking") { setHTML(el, `<div class="sp looking">${eye}<span class="sp-t"><b>Spotter</b><em>Looking for a brilliant move…</em></span></div>`); return; }
    const b = spot.b;
    const body = spot.hint === 0 ? "There's a brilliant move in this position. Can you find it?"
      : spot.hint === 1 ? `Look at your ${PIECE_NAME[(new Chess(fenAt(spot.ply)).get(b.uci.slice(0, 2)) || {}).type] || "piece"} on ${b.uci.slice(0, 2)}.`
      : `<b>${esc(b.san)}!!</b> gives up ${b.sacrifice} and keeps ${Math.round(b.after)}%: <span class="sp-line">${spotLine(b)}</span>`;
    setHTML(el, `<div class="sp found">${eye}<span class="sp-t"><b>Spotter <i>!!</i></b><em>${body}</em></span>` +
      `<span class="sp-btns">${spot.hint < 2 ? `<button class="btn small" data-sp="hint">${spot.hint === 0 ? "Hint" : "Show move"}</button>` : ""}` +
      `<button class="btn small ghost" data-sp="hide" title="Hide">✕</button></span></div>`);
  }
  const PIECE_NAME = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };

  function trimLive() {
    if (liveCls.length > hist.length) liveCls.length = hist.length;
    if (evTrack.length > hist.length + 1) evTrack.length = hist.length + 1;
    for (const k of Object.keys(anaCache)) if (+k > hist.length) delete anaCache[k];
    if (pendingLive && pendingLive.k >= hist.length) pendingLive = null;
  }
  function liveStrongEnough() {
    if (mode !== "play") return true;
    const L = LEVELS[meta.level];
    return !!(L.full || L.time || (L.nodes || 0) >= 400);
  }
  function commitUserMove(m) {
    if (drill && !drill.pass) { drill.onMove(m); return; }
    if (practice) { practiceAttempt(m); return; }
    if (mode === "analysis" && viewPly !== null) { game = positionWithHistory(viewPly); hist = hist.slice(0, viewPly); over = null; trimLive(); }
    viewPly = null;
    const fenBefore = game.fen(), legalBefore = game.moves().length;
    const mv = game.move(m);
    if (!mv) { sound("illegal"); render(); return; }
    if (mode === "play") mv.you = true;          // practice later offers only your own mistakes
    hist.push(mv);
    pendingLive = null;
    if (mode === "play" && S.live && liveStrongEnough() && lastFinal && !lastFinal.sampled && lastFinal.ply === hist.length - 2) {
      pendingLive = { k: hist.length - 1, before: (1 - lastFinal.value) * 50, best: (lastFinal.pv || [])[1] || null,
                      fen: fenBefore, legal: legalBefore };
    }
    arrows.clear(); marks.clear();
    afterMove(mv);
  }
  function afterMove(mv) {
    selected = null; hintArrow = null;
    turnStart = performance.now();
    if (clockMode) {
      if (clockStarted && S.clockKind !== "delay") clocks[mv.color] += incs[mv.color] * 1000;
      clockStarted = clockStarted || mv.color === "b" || hist.length >= 1;
      lastT = performance.now();
    }
    checkOver();
    emit("move", mv);
    if (!over && mv.san.includes("+")) setTimeout(fxCheck, Math.min(+S.anim || 0, 260));
    sound(over ? "end" : mv.san.includes("+") || mv.san.includes("#") ? "check" : mv.captured ? "capture" : (mv.flags.includes("k") || mv.flags.includes("q")) ? "castle" : mv.promotion ? "promote" : "move");
    render(true);
    if (over) { endGame(); return; }
    if (mode === "play" && game.turn() !== meta.human) { spotterAfterYourMove(mv); engineMove(); }
    else if (mode === "play" && game.turn() === meta.human) startSpot();
    else if (mode === "analysis") startAnalysis();
    else if (mode === "watch") setTimeout(() => { if (mode === "watch" && !over && !thinking) engineMove(); }, 300);
  }
  function checkOver() {
    if (game.in_checkmate()) over = { result: game.turn() === "w" ? "0-1" : "1-0", reason: "Checkmate" };
    else if (game.in_stalemate()) over = { result: "1/2-1/2", reason: "Stalemate" };
    else if (game.in_threefold_repetition()) over = { result: "1/2-1/2", reason: "Threefold repetition" };
    else if (game.insufficient_material()) over = { result: "1/2-1/2", reason: "Insufficient material" };
    else if (game.in_draw()) over = { result: "1/2-1/2", reason: "Fifty-move rule" };
    else over = null;
    if (over && mode === "analysis") over = null;
  }
  function overText() {
    if (!over) return { title: "", kind: "" };
    if (over.result === "1/2-1/2") return { title: "Draw", kind: "draw" };
    const winner = over.result === "1-0" ? "w" : "b";
    if (mode === "play") return winner === meta.human ? { title: "You won", kind: "win", winner } : { title: "Tabula won", kind: "loss", winner };
    return { title: winner === "w" ? "White won" : "Black won", kind: "win", winner };
  }
  async function submitGame() {
    if (mode !== "play" || hist.length < 4) return;
    const id = meta.id;
    try {
      const r = await fetch("/api/games", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, startFen, moves: hist.map(uciOf), result: over.result, reason: over.reason,
                               tabula: other(meta.human), level: meta.level, tc: meta.tc }) });
      if (!r.ok) return;
      renderLearning(await r.json());
      setTimeout(() => toast("Tabula is studying this game with Stockfish…", 2600), 1800);
      const t0 = Date.now();
      const poll = async () => {
        try {
          const st = await (await fetch("/api/learning")).json();
          renderLearning(st);
          if (st.last && st.last.id === id) {
            const n = (st.last.mistakes || []).length;
            toast(n ? `Tabula learned from this game: it will not repeat ${n} mistake${n > 1 ? "s" : ""} (${st.last.mistakes.map(x => x.played + " → " + x.best).join(", ")})`
                    : "Tabula studied the game: Stockfish found no clear mistakes in its moves", 5200);
            return;
          }
        } catch (e) { /* server busy */ }
        if (Date.now() - t0 < 10 * 60 * 1000) setTimeout(poll, 3000);
      };
      setTimeout(poll, 3000);
    } catch (e) { /* older server */ }
  }
  function renderLearning(st) {
    const el = $("#learnBox"); if (!el || !st || st.error) return;
    el.innerHTML = `<div class="glabel">Learning from your games</div>
      <div class="stats three"><div><b>${st.games_studied || 0}</b><span>games studied</span></div>
      <div><b>${st.remembered || 0}</b><span>mistakes remembered</span></div>
      <div><b>${(st.positions_added || 0).toLocaleString()}</b><span>positions for training</span></div></div>
      <div class="tip">${st.busy || st.queued ? "Studying a game now… " : ""}After each game, Stockfish checks Tabula's moves. Positions where it went wrong are remembered right away (it won't fall for the same trap twice), and all positions feed the next overnight training (boost.bat).</div>`;
  }
  function endGame() {
    stopSearch(); premoves = []; selected = null;
    saveToHistory();
    submitGame();
    emit("gameover", { result: over.result, reason: over.reason, mode, meta, moves: hist.map(uciOf), startFen,
                       brilliants: liveCls.map((c, k) => (c && c.cls === "brilliant" ? k : -1)).filter(k => k >= 0) });
    render(false);
    const o = overText();
    $("#overResult").textContent = o.title;
    $("#overReason").textContent = over.reason + " · " + over.result.replace(/1\/2/g, "½");
    $("#overIcon").innerHTML = o.kind === "draw" ? `<svg viewBox="0 0 45 45" width="58" height="58"><use href="#${S.pieces}-wK" style="clip-path:inset(0 50% 0 0)"/><use href="#${S.pieces}-bK" style="clip-path:inset(0 0 0 50%)"/></svg>`
      : `<svg viewBox="0 0 45 45" width="58" height="58"><use href="#${S.pieces}-${o.winner}K"/></svg>`;
    $("#overRematch").hidden = mode !== "play";
    // the scorecard: both players, the score, and the game in three numbers
    const side = c => {
      const eng = isEngineSide(c), l = LEVELS[botFor(c)];
      const av = eng && l ? botAvatar(l, c) : '<span class="bav you"><svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-8 8-8s8 3.600 8 8"/></svg></span>';
      const won = over.result === (c === "w" ? "1-0" : "0-1");
      return `<div class="oc-side${won ? " won" : ""}">${av}<b>${esc(playerName(c))}</b><span>${c === "w" ? "White" : "Black"}</span></div>`;
    };
    const [sw, sb] = over.result === "1-0" ? ["1", "0"] : over.result === "0-1" ? ["0", "1"] : ["½", "½"];
    const nb = liveCls.filter(c => c && c.cls === "brilliant").length;
    const full = Math.ceil(hist.length / 2);
    $("#overCard").innerHTML = `<div class="oc-row">${side("w")}<div class="oc-score"><i>${sw}</i><em>–</em><i>${sb}</i></div>${side("b")}</div>` +
      `<div class="oc-stats"><span><b>${full}</b>move${full === 1 ? "" : "s"}</span><span><b>${esc(over.reason)}</b>how it ended</span>` +
      `<span class="${nb ? "bril" : ""}"><b>${nb}</b>brilliant move${nb === 1 ? "" : "s"}</span></div>`;
    fxGameOver(o);
    for (const c of ["w", "b"]) botSay(c, o.kind === "draw" || !o.winner ? "draw" : o.winner === c ? "win" : "lose", true);
    setTimeout(() => {
      if (!over || meta.tour) return;
      if (S.afterGame === "review" && mode === "play" && hist.length) { showTab("review"); runReview(); }
      else if (S.afterGame !== "board") $("#overSheet").hidden = false;
    }, fxLevel() && over.reason === "Checkmate" ? 1700 : 600);
  }

  // ------------------------------------------------------------------ engine connection
  function connect() {
    ws = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/ws/engine");
    ws.onopen = () => {
      wsReady = true; render(false);
      if (mode === "play" && !over && game.turn() !== meta.human && !thinking) engineMove();
      if (mode === "analysis") startAnalysis();
      if (mode === "watch" && !over) engineMove();
    };
    ws.onclose = () => {
      wsReady = false; thinking = false;
      if (reviewing && cur && cur.resolve) { const r = cur.resolve; cur.resolve = null; r(null); }
      renderStatus(); renderPill(); setTimeout(connect, 1200);
    };
    ws.onmessage = e => onMsg(JSON.parse(e.data));
  }
  function send(o) { if (ws && ws.readyState === 1) { ws.send(JSON.stringify(o)); return true; } return false; }
  function haltNote() { if (Date.now() - (haltNote.t || 0) > 2500) { haltNote.t = Date.now(); toast("The engines are off. Turn them on with the button at the top left", 2400); } }
  function go(purpose, limit, ply = hist.length, opt = {}) {
    if (S.halt) { if (purpose === "hint") haltNote(); return; }      // engines off: nothing searches
    const id = ++goId;
    if (purpose !== "spot" && spot && spot.state === "looking") { spot = null; renderSpotter(); }
    let pos = ply === hist.length ? game : positionAt(ply);
    if (opt.extra) { pos = new Chess(pos.fen()); opt.extra.forEach(u => pos.move(uciObj(u))); }
    if (opt.fen) pos = new Chess(opt.fen);
    cur = { id, purpose, ply, stm: pos.turn(), fen: opt.fen };
    if (purpose !== "review") liveInfo = null;
    thinking = purpose === "move" || purpose === "hint";
    if (purpose === "move") setTimeout(() => renderPresence(true), 0);
    const botMove = purpose === "move" && (mode === "play" || mode === "watch");
    const L = botMove ? LEVELS[botFor(pos.turn())] : null;
    let multipv = purpose === "analyse" ? Math.max(Math.max(1, Math.min(5, +S.mpv || 3)), S.tree ? treeLineCount() : 1) : (purpose === "move" && (mode === "watch" || S.spoil)) ? 3 : 1;
    if (botMove && L && L.brilliant) multipv = 4;
    if (botMove && L && L.sf) multipv = L.style === "defensive" ? 5 : 1;   // full Stockfish strength: a single line
    // lc0: Mr. Brilliant's moves, and (when chosen in Settings) analysis, hints, review and Watch.
    const spotting = purpose === "spot";
    // Stockfish: the Stockfish line of bots and Mr. Brilliant (else lc0); the Spotter runs his check too
    const engine = spotting ? (status.sf ? "stockfish" : "lc0")
      : botMove ? (L && L.sf && status.sf ? "stockfish" : L && (L.lc0 || L.sf) && status.lc0 ? "lc0" : "tabula") : S.engine;   // S.engine: evaluation
    const elo = botMove && L && L.sf && L.elo && engine === "stockfish" ? L.elo : undefined;
    const style = (botMove && L && L.brilliant) || spotting ? "brilliant" : botMove && L && L.style ? L.style : undefined;
    const think = botMove && L && L.brilliant ? 1.5 : botMove && L && L.think ? L.think : undefined;     // Mr. Brilliant takes his time
    const sig = botMove && L && L.cat ? { cat: catParams() } : botMove && L && L.nemesis ? { nemesis: nemesisParams() } : {};
    // Smooth analysis: cap lc0 so the browser keeps some of the (shared) graphics chip
    const nps_limit = (purpose === "analyse" || spotting) && engine === "lc0" && S.smooth ? SMOOTH_NPS : 0;
    send({ cmd: "go", id, fen: opt.fen || startFen, moves: opt.fen ? [] : hist.slice(0, ply).map(uciOf).concat(opt.extra || []),
           multipv, engine, style, tuning: style === "brilliant" ? S.brilliantStyle : undefined, nps_limit,
           spot: spotting || undefined, think, elo, norepeat: botMove || undefined, learn: (botMove && engine !== "stockfish") || undefined,
           smooth: engine === "stockfish" ? (!botMove && !!S.smooth) : undefined, ...sig, ...limit });
    renderStatus(); renderToolbar(); renderPill();
  }
  function request(limit, ply, opt) { if (S.halt) return Promise.resolve(null); return new Promise(res => { go("review", limit, ply, opt); cur.resolve = res; }); }
  function stopSearch(keep) {
    if (!keep) {
      goId++; thinking = false;
      if (cur && cur.resolve) { const r = cur.resolve; cur.resolve = null; r(null); }
    }
    send({ cmd: "stop" });
  }
  function fullLimit() {
    if (S.limit === "nodes") return { mode: "nodes", nodes: Math.max(1, Math.round(+S.nodes)) };
    return { mode: "time", movetime: Math.max(0.05, +S.movetime || 1) };
  }
  // Watch time odds: each side's thinking time (or nodes) multiplied; tournaments stay even
  function withOdds(lim, color) {
    const m = mode === "watch" && !meta.tour && S.watchOdds ? +S.watchOdds[color] || 1 : 1;
    if (m === 1 || !lim) return lim;
    if (lim.mode === "time") return { ...lim, movetime: Math.max(0.05, lim.movetime * m) };
    if (lim.mode === "nodes") return { ...lim, nodes: Math.max(1, Math.round(lim.nodes * m)) };
    return lim;
  }
  function limitFor(color) {
    if (mode === "watch") {
      const L = LEVELS[botFor(color)];
      if (!L || L.full) return withOdds(meta.limit || fullLimit(), color);
      return withOdds(L.time ? { mode: "time", movetime: L.time, temp: L.temp } : { mode: "nodes", nodes: L.nodes, temp: L.temp }, color);
    }
    if (mode !== "play") return fullLimit();
    const L = LEVELS[meta.level];
    const clock = { mode: "clock", time: Math.max(0.05, clocks[color] / 1000), inc: incs[color] };
    if (L.full) return clockMode ? clock : fullLimit();
    if (L.time) return clockMode ? { ...clock, temp: L.temp } : { mode: "time", movetime: L.time, temp: L.temp };
    return { mode: "nodes", nodes: L.nodes, temp: L.temp };
  }
  // A bot with an opening book plays its book move while the game follows one of its lines.
  function bookMove() {
    const L = LEVELS[botFor(game.turn())];
    if (!L || !L.book || !L.book.length || startFen !== START || !OPENINGS.length) return null;
    const played = hist.map(uciOf), next = [];
    for (const o of OPENINGS) {
      if (!L.book.includes(o.name) || o.uci.length <= played.length) continue;
      if (played.every((u, i) => o.uci[i] === u)) next.push(o.uci[played.length]);
    }
    return next.length ? next[Math.floor(Math.random() * next.length)] : null;
  }
  function engineMove() {
    if ((thinking && cur?.purpose === "move") || mode === "analysis" || (mode === "play" && game.turn() === meta.human)) return;
    if (over || !wsReady || reviewing || S.halt || (mode === "watch" && meta.paused)) return;
    const bk = bookMove();
    if (bk) {
      const id = ++goId, at = hist.length;
      thinking = true; cur = { id, purpose: "move", ply: at, stm: game.turn() }; renderPresence(true); renderStatus();
      setTimeout(() => {
        if (goId !== id || over || hist.length !== at) return;
        thinking = false;
        const mv = game.move(uciObj(bk)); if (!mv) { engineMove(); return; }
        hist.push(mv); afterMove(mv);
        if (mode === "play" && !over && premoves.length && game.turn() === meta.human) {
          const pm = premoves.shift(), r = game.move(pm);
          if (r) { hist.push(r); arrows.clear(); afterMove(r); } else { premoves = []; render(true); }
        }
      }, 380 + Math.random() * 420);
      return;
    }
    go("move", limitFor(game.turn()));
  }
  // Engine updates are painted once per screen frame: however many arrive together (the game's search, Live
  // analysis, the comparison), the panel, bar and arrows are redrawn in a single pass, in step with the display.
  const paintQ = new Set(); let paintRaf = 0;
  function paintSoon(...fns) {
    for (const f of fns) paintQ.add(f);
    if (paintRaf) return;
    const run = () => { paintRaf = 0; clearTimeout(paintSoon.t); const q = [...paintQ]; paintQ.clear(); for (const f of q) f(); };
    paintRaf = requestAnimationFrame(run);
    clearTimeout(paintSoon.t); paintSoon.t = setTimeout(() => { if (paintRaf) { cancelAnimationFrame(paintRaf); run(); } }, 250);   // (a hidden tab has no frames)
  }
  // ------------------------------------------------------------------ Live analysis on top of a watched game
  // Its own connection and its own Stockfish on the server (a quarter of the cores), so the bots' searches are
  // never stopped, waited for or replaced: the game plays on underneath. It follows the position on the board
  // (the latest move, or the one you step back to) and feeds what the analysis board shows: the evaluation bar,
  // the engine's arrows and lines, and the search tree. Its info is kept apart from the bots' own (liveInfo),
  // which the game still uses.
  const ov = { sock: null, ready: false, id: 0, key: "", info: null };
  function ovActive() { return mode === "watch" && !!S.watchAna && !reviewing; }
  function brillEval() {          // his evaluation here, while he is on in the comparison panel
    const b = comparison?.beval;
    if (!b || b.ply !== livePly() || !visibleProfiles.has("brilliant") || S.halt) return null;
    return (mode === "analysis" && !practice && !drill && !reviewing) || ovActive() ? b : null;
  }
  function brillInfo() { const i = comparison?.info; return i && i.ply === livePly() ? i : null; }
  const brillOn = () => !!S.brillMax && ((mode === "analysis" && !practice && !drill && !reviewing) || ovActive());
  const rawShown = () => (brillOn() ? brillInfo() : ovActive() ? (ov.info && ov.info.ply === livePly() ? ov.info : null) : liveInfo);
  // Pausing (the engines-off switch) keeps what the search had reached here: its depth, evaluation, lines,
  // nodes and time stay on show while paused, and after resuming they carry on from there. The saved
  // result is shown until the new search gets at least as deep (the engine's hash table gets it back there
  // quickly), and the nodes and time keep adding up instead of starting again from 0.
  let carry = null;
  const carryKind = () => (brillOn() ? "b" : ovActive() ? "o" : mode === "analysis" ? "a" : "");
  function saveCarry() {
    const k = carryKind(), r = shownInfo();
    // (the time and nodes as shown: they run on between the engine's reports)
    carry = k && r && r.ply === livePly() ? { kind: k, fen: shown().fen(), info: { ...r, time: +Math.max(r.time || 0, r.final ? 0 : meter.shown.time || 0).toFixed(2),
      nodes: Math.round(Math.max(r.nodes || 0, r.final ? 0 : meter.shown.nodes || 0)) } } : null;
  }
  function shownInfo() {
    const r = rawShown();
    if (!carry) return r;
    if (carry.kind !== carryKind() || carry.fen !== shown().fen()) { carry = null; return r; }
    const c = carry.info, ply = livePly();
    if (S.halt) return { ...c, ply, final: true };
    const fresh = r && r.ply === ply ? r : null;
    if (!fresh) return { ...c, ply, final: true };
    const add = { nodes: (c.nodes || 0) + (fresh.nodes || 0), tree: (c.nodes || 0) + (fresh.nodes || 0), time: +((c.time || 0) + (fresh.time || 0)).toFixed(2),
                  nps: fresh.nps, final: !!fresh.final, ply, t0: fresh.t0 ? fresh.t0 - (c.time || 0) * 1000 : undefined };
    return (fresh.depth || 0) >= (c.depth || 0) ? { ...fresh, ...add } : { ...c, ...add };
  }
  function ovSync(force) {
    if (!ovActive() || S.brillMax || S.halt) {          // (full power: Mr. Brilliant has the processor)
      if (ov.sock) { try { ov.sock.close(); } catch (e) { /* */ } }
      ov.sock = null; ov.ready = false; ov.key = ""; ov.info = null;
      return;
    }
    if (!ov.sock) {
      if (Date.now() < (ov.retryAt || 0)) return;          // (after a failed connection, wait before trying again)
      const sock = ov.sock = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/ws/overlay");
      sock.onopen = () => { if (ov.sock !== sock) return; ov.ready = true; ov.key = ""; ov.down = false; ovSync(); renderStatus(); };
      sock.onclose = () => {
        if (ov.sock !== sock) return;
        // never opened: the server running is older than this page (it has no live analysis yet)
        if (!ov.ready && !ov.down) { ov.down = true; toast("Live analysis can't reach the server. Restart serve.bat, then reload the page.", 5000); }
        ov.sock = null; ov.ready = false; ov.key = ""; ov.retryAt = Date.now() + 3000; renderStatus();
        if (ovActive()) setTimeout(() => ovSync(), 3100);
      };
      sock.onmessage = ev => {
        if (ov.sock !== sock) return;
        let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
        if (m.type === "error" && !m.id) { toast(m.text || "Live analysis is unavailable", 2400); return; }
        if (m.id !== ov.id || m.type !== "info") return;
        ov.info = { ...m, stm: ov.stm, ply: ov.ply };
        paintSoon(renderEval, drawArrows, renderEngine, renderStatus);
      };
      return;
    }
    if (!ov.ready) return;
    const ply = livePly(), moves = hist.slice(0, ply).map(uciOf);
    const multipv = Math.max(Math.max(1, Math.min(5, +S.mpv || 3)), S.tree ? treeLineCount() : 1);
    const power = ["full", "balanced", "light"].includes(S.watchAnaPower) ? S.watchAnaPower : "full";
    const key = startFen + "|" + moves.join(" ") + "|" + multipv + "|" + power;
    if (key === ov.key && !force) return;
    ov.key = key; ov.id++; ov.info = null; ov.ply = ply; ov.stm = positionAt(ply).turn();
    ov.sock.send(JSON.stringify({ cmd: "go", id: ov.id, fen: startFen, moves, multipv, power }));
  }
  function toggleWatchAna() {
    S.watchAna = !S.watchAna;
    if (S.watchAna) S.tree = true;          // the whole analysis view: lines, arrows and the fading search tree
    save();
    toast(S.watchAna ? "Live analysis on, with the search tree: the game carries on underneath" : "Live analysis off", 2000);
    ovSync(); updateComparison(shown()); renderEval(); drawArrows(); renderStatus(); syncTreeCtl();
  }
  function startAnalysis() {
    if (mode !== "analysis" || reviewing || !wsReady || practice || drill) return;
    const pos = shown();
    if (pos.game_over()) { stopSearch(); liveInfo = null; drawArrows(); renderStatus(); return; }
    if (S.halt) return;
    if (S.brillMax) {          // full power: only Mr. Brilliant searches (in the comparison panel)
      if (thinking && cur && cur.purpose !== "move") stopSearch();
      return;
    }
    // Threat mode: first ask what the opponent would play if it were their move (a "null move"),
    // then carry on with the normal analysis
    if (S.threat && !pos.in_check() && !(threat && threat.ply === livePly())) {
      const f = pos.fen().split(" "); f[1] = f[1] === "w" ? "b" : "w"; f[3] = "-";
      go("threat", { mode: "time", movetime: 1.2 }, livePly(), { fen: f.join(" ") });
      return;
    }
    go("analyse", { mode: "infinite" }, livePly());
  }
  let threat = null;
  const tbCache = new Map();
  function pieceCount(fen) { return fen.split(" ")[0].replace(/[^a-zA-Z]/g, "").length; }
  async function renderTablebase() {
    const el = $("#tablebase"); if (!el) return;
    const pos = shown(), fen = pos.fen();
    if (mode !== "analysis" || practice || drill || pieceCount(fen) > 7 || pos.game_over()) { el.hidden = true; return; }
    let d = tbCache.get(fen);
    if (!d || d.pending) {
      el.hidden = false; setHTML(el, '<div class="tb-head"><b>Endgame tablebase</b><span>looking up…</span></div>');
      if (d) return;
      tbCache.set(fen, { pending: true });
      try { d = await (await fetch("/api/tablebase?fen=" + encodeURIComponent(fen))).json(); } catch (e) { d = { error: "offline" }; }
      tbCache.set(fen, d);
      if (shown().fen() !== fen) return;
    }
    if (d.error) { el.hidden = true; return; }
    const stm = pos.turn() === "w" ? "White" : "Black", opp = stm === "White" ? "Black" : "White";
    const verdict = { win: `${stm} wins`, loss: `${opp} wins`, draw: "Draw", "cursed-win": `${stm} wins (but 50-move rule draws)`,
                      "blessed-loss": `Draw by the 50-move rule`, unknown: "Unknown" }[d.category] || d.category;
    const dist = d.dtm != null ? ` · mate in ${Math.ceil(Math.abs(d.dtm) / 2)}` : d.dtz != null && d.dtz !== 0 ? ` · ${Math.abs(d.dtz)} moves to zeroing` : "";
    const moves = (d.moves || []).slice(0, 4).map(mv => {
      const c = { loss: "win", win: "loss", draw: "draw", "blessed-loss": "win", "cursed-win": "loss" }[mv.category] || "draw";    // moves are graded from the other side
      return `<button class="tb-mv ${c}" data-uci="${mv.uci}"><b>${esc(mv.san)}</b><span>${c === "win" ? "wins" : c === "loss" ? "loses" : "draws"}${mv.dtm != null ? " · M" + Math.ceil(Math.abs(mv.dtm) / 2) : ""}</span></button>`;
    }).join("");
    el.hidden = false;
    setHTML(el, `<div class="tb-head"><b>Endgame tablebase</b><span class="tb-v ${d.category}">${esc(verdict)}${esc(dist)}</span></div><div class="tb-moves">${moves}</div>`);
  }
  function toggleThreat() {
    if (mode !== "analysis") { toast("Threat mode works on the analysis board (A)", 1800); return; }
    S.threat = !S.threat; save(); threat = null;
    toast(S.threat ? "Threat mode: showing what the opponent threatens" : "Threat mode off", 1600);
    renderStatus(); drawArrows(); startAnalysis();
  }
  function onMsg(m) {
    if (m.type === "error") { toast(m.text, 3500); thinking = false; renderStatus(); renderPill(); return; }
    if (m.id !== goId || !cur) return;
    if (m.type === "phase") { cur.note = m.text; renderStatus(); renderPresence(true); return; }
    if (cur.purpose === "review") {
      if (m.type === "bestmove" && cur.resolve) { const r = cur.resolve; cur.resolve = null; r(m); }
      return;
    }
    if (cur.purpose === "spot") {
      if (m.type === "bestmove") spotResult(cur.ply, m);
      return;
    }
    if (cur.purpose === "threat") {
      if (m.type === "bestmove") {
        threat = m.uci ? { ply: cur.ply, uci: m.uci, san: sanOf(new Chess(cur.fen), m.uci), cp: m.cp, mate: m.mate } : null;
        drawArrows(); renderStatus();
        if (mode === "analysis" && livePly() === cur.ply) go("analyse", { mode: "infinite" }, cur.ply);
      }
      return;
    }
    if (m.type === "info" || m.type === "bestmove") {
      liveInfo = { ...m, stm: cur.stm, ply: cur.ply };
      if (cur.purpose === "analyse" && m.nodes >= 300) {
        const L = m.lines || [];
        anaCache[cur.ply] = { value: m.value, nodes: m.nodes, best: L[0] ? L[0].pv[0] : m.best, stm: cur.stm,
                              gap: L.length > 1 && L[1].visits >= 20 ? (L[0].q - L[1].q) * 50 : null };
        analysisClassify(cur.ply);
      }
      const board = mode === "analysis" || mode === "watch" || S.spoil;
      if (m.type === "info") paintSoon(renderEngine, renderPill, ...(board ? [renderEval, drawArrows, renderStatus] : []));
      else { renderEngine(); renderPill(); if (board) { renderEval(); drawArrows(); renderStatus(); } }
      if (cur.purpose === "move") {
        renderPresence();
        if (m.mate > 0 && !meta.mateSaid && m.type === "info") { meta.mateSaid = true; botSay(cur.stm, "mate", true); }
      }
    }
    if (m.type !== "bestmove") return;
    thinking = false;
    renderPresence(true);
    const purpose = cur.purpose;
    if (purpose === "hint") { hintArrow = m.uci; drawArrows(); toast("Hint: " + sanOf(game, m.uci)); renderToolbar(); renderStatus(); renderPill(); return; }
    if (purpose !== "move" || !m.uci) { renderToolbar(); renderPill(); return; }
    if (pendingLive && cur.ply === pendingLive.k + 1) {
      const pl = pendingLive; pendingLive = null;
      const after = (1 - m.value) * 50;       // m.value is Tabula's view after your move
      const res = classifyMove({ before: pl.before, after, best: pl.best, played: uciOf(hist[pl.k]),
                                 book: pl.k < openingInfo(hist.length).book, gap: null, fen: pl.fen, move: hist[pl.k], legal: pl.legal });
      liveCls[pl.k] = { ...res, best: pl.best, bestSan: pl.best ? sanOf(new Chess(pl.fen), pl.best) : null };
      announce(liveCls[pl.k], pl.k);
    }
    const choice = engineChoice(m);
    lastFinal = { ...liveInfo, sampled: !!(m.engine_best && m.uci !== m.engine_best) || choice.uci !== m.uci };
    trackEval(cur.ply, lastFinal);
    if (m.creative && m.creative.sets_up) botSay(cur.stm, "plot");
    else if (m.creative && m.creative.keeps) botSay(cur.stm, "keep");
    else if (m.style && m.style.kind) botSay(cur.stm, m.style.kind === "swindler" && m.style.traps ? "plot" : "brag");   // a personality's own move (now and then)
    else if (m.cat) catSay(cur.stm, m.cat);
    else if (m.nemesis && m.nemesis.say && (S.nemesis || {}).taunts !== false) botSayText(cur.stm, m.nemesis.say, m.nemesis.kind === "memory");
    if (m.nemesis) emit("nemesisMove", m.nemesis);
    const mv = game.move(uciObj(choice.uci));
    if (!mv) { toast("Engine move rejected: " + choice.uci); return; }
    hist.push(mv);
    const k = hist.length - 1;
    if (mv.captured === "q") botSay(mv.color, "capQ", true);
    else if (game.in_check() && !game.in_checkmate()) botSay(mv.color, "check");
    if (choice.cls) liveCls[k] = choice.cls;
    afterMove(mv);
    if (choice.cls && hist[k] === mv) announce(liveCls[k], k);
    if (mode === "play" && !over && premoves.length && game.turn() === meta.human) {
      const pm = premoves.shift();
      const r = game.move(pm);
      if (r) { hist.push(r); arrows.clear(); afterMove(r); }
      else { premoves = []; render(true); }
    }
  }

  // The bot's move. Strong bots (and Watch) get their own sacrifices marked Brilliant, by the
  // same rule as the review. Mr. Brilliant goes further: among the moves his search rates as
  // good as the best (within 2% win chance, the "Excellent" margin), he plays a sound sacrifice
  // whenever there is one.
  function engineChoice(m) {
    const L = LEVELS[botFor(game.turn())] || null;
    const strong = !!(L && (L.full || L.time || (L.nodes || 0) >= 400));
    const best = m.engine_best || m.uci;
    if (!strong || m.value == null || !m.uci) return { uci: m.uci, cls: null };
    if (m.brilliant !== undefined) {                 // Mr. Brilliant on lc0: the server already checked
      const b = m.brilliant, bestUci = m.engine_best || m.uci;
      return { uci: m.uci, cls: b ? { cls: "brilliant", loss: b.loss, before: b.before, after: b.after, best: bestUci,
                                       bestSan: sanOf(game, bestUci), sacrifice: b.sacrifice } : null };
    }
    const fen = game.fen(), legal = game.moves().length;
    const lines = (m.lines && m.lines.length) ? m.lines : [{ pv: [best], q: m.value, visits: m.nodes }];
    const before = (lines[0].q + 1) * 50, bestUci = lines[0].pv[0];
    const judge = (u, q) => {
      const r = classifyMove({ before, after: (q + 1) * 50, best: bestUci, played: u, book: false, gap: null,
                               fen, move: uciObj(u), legal });
      return { ...r, after: (q + 1) * 50, best: bestUci, bestSan: sanOf(game, bestUci) };
    };
    if (L && L.brilliant) {
      const minVisits = Math.max(30, 0.02 * (lines[0].visits || 0));
      let pick = null;
      for (const l of lines) {
        if (!l.pv || !l.pv.length || (l !== lines[0] && (l.visits || 0) < minVisits)) continue;
        const r = judge(l.pv[0], l.q);
        if (r.cls === "brilliant" && (!pick || r.after > pick.after)) pick = { ...r, uci: l.pv[0] };
      }
      if (pick) return { uci: pick.uci, cls: pick };
    }
    if (m.uci !== best) return { uci: m.uci, cls: null };       // a weaker level's sampled move
    const r = judge(m.uci, lines[0].q);
    return { uci: m.uci, cls: r.cls === "brilliant" ? r : null };
  }

  function revealDuration() {
    return Math.max(450, Math.min(2200, Number(S.revealDuration) || 1100));
  }
  function ripple(sq) {
    const layer = $("#ripples");
    layer.replaceChildren();
    if (!sq || S.revealStyle === "off" || !fxLevel()) return;
    const [x, y] = sqCenter(sq);
    const mark = document.createElement("div");
    mark.className = "brilliant-impact";
    mark.style.left = x + "%"; mark.style.top = y + "%";
    mark.style.setProperty("--reveal-time", revealDuration() + "ms");
    const wave = S.revealStyle === "wave" && fxLevel() === 2;
    mark.innerHTML = wave ? "<i></i><i></i><i></i>" : "<i></i>";
    if (fxLevel() < 2) mark.classList.add("quiet");
    layer.appendChild(mark);
    setTimeout(() => mark.remove(), revealDuration());
  }

  if (/[?&]test\b/.test(location.search)) {
    window.__tabula = {
      ripple, sound, banner: (san, who) => brilliantBanner({ san }, who),
      markBrilliant(k) { liveCls[k] = { cls: "brilliant", loss: 0 }; renderMoves(); },
      play(fen, level = 2) { newGame({ fen, level, tc: "none", color: new Chess(fen).turn(), sound: false }); },
      spot: () => spot && { state: spot.state, hint: spot.hint, b: spot.b },
      review: () => review && { moves: review.moves.map(m => m.cls), ev: review.ev.map(e => Math.round(e.w)), human: meta.human, practice: practiceList() },
      choose(fen, m, level = 9) {      // engineChoice on a given position, for tests
        const keep = { game, mode, meta };
        game = new Chess(fen); mode = "play"; meta = { ...meta, level, human: game.turn() === "w" ? "b" : "w" };
        try { return engineChoice(m); } finally { ({ game, mode, meta } = keep); }
      },
    };
  }

  function analysisClassify(ply) {
    if (!S.live || ply < 1 || liveCls[ply - 1] || !hist[ply - 1]) return;
    const a = anaCache[ply], b = anaCache[ply - 1];
    if (!a || !b || a.nodes < 600 || b.nodes < 400) return;
    const pb = positionAt(ply - 1);
    const res = classifyMove({ before: (b.value + 1) * 50, after: (1 - a.value) * 50, best: b.best, played: uciOf(hist[ply - 1]),
                               book: ply - 1 < openingInfo(hist.length).book, gap: b.gap, fen: pb.fen(), move: hist[ply - 1],
                               legal: pb.moves().length });
    liveCls[ply - 1] = { ...res, best: b.best, bestSan: b.best ? sanOf(pb, b.best) : null };
    renderMoves(); renderCoach(); renderBadges(); drawArrows();
  }
  function brilliantBanner(mv, who) {
    const fx = $("#fx");
    fx.querySelector(".brilliant-caption")?.remove();
    if (!S.revealBanner) return;
    const el = document.createElement("div");
    el.className = "brilliant-caption";
    el.style.setProperty("--reveal-time", revealDuration() + "ms");
    if (fxLevel() < 2) el.classList.add("quiet");
    el.innerHTML = `<span class="reveal-glyph">!!</span><span class="reveal-text"><b>Brilliant</b><em>${esc(who ? who.replace(/: $/, "") : "You")}</em></span><span class="reveal-move">${esc(mv.san)}</span>`;
    fx.appendChild(el);
    setTimeout(() => el.remove(), revealDuration());
  }
  // ------------------------------------------------------------------ the signature bots' settings
  function catParams() { const c = S.cat || {}; return { disguise: +c.disguise || 1500, margin: +c.margin || 72, give: +c.give || 4, grind: c.grind == null ? 0.6 : +c.grind, pounce: c.pounce !== false }; }
  function nemesisRating() {
    const n = S.nemesis || {};
    if (n.ratingMode !== "edge") return Math.round(+n.rating || 1500);
    const est = window.Tabula && Tabula.ladder ? Tabula.ladder.estimate() : null;
    const base = est && est.n && est.elo ? est.elo : 1400;
    return Math.round(Math.max(600, Math.min(2800, base + (+n.edge || 0))) / 50) * 50;
  }
  function nemesisParams() {
    const n = S.nemesis || {};
    return { strength: n.strength === "human" ? "human" : "full", rating: nemesisRating(), ruthless: +n.ruthless || 2,
             targets: n.targets || null, openings: n.openings !== false, memory: n.memory !== false };
  }
  function refreshSignature() {
    const c = S.cat || {}, t = LEVELS[22], n = LEVELS[23], nm = S.nemesis || {};
    t.name = (c.name || "Tabby").trim().slice(0, 18) || "Tabby";
    t.tag = `${+c.disguise || 1500}?`;
    n.tag = nm.strength === "human" ? `About ${nemesisRating()}` : "Knows you";
    n.desc = nm.strength === "human" ? `Plays like ${nemesisRating()}, aimed at you` : "Full strength, aimed at you";
  }
  refreshSignature();
  // ------------------------------------------------------------------ bot activity
  // Each bot has a voice. It greets you, reacts to good and bad moves (yours and its own), calls
  // check, mentions a queen capture, says when it sees mate, and signs off at the end.
  const VOICE = {
    brilliant: { hi: ["Let's make something beautiful.", "I hope you like fireworks."], brag: ["That one goes in the collection.", "Did you see that coming?", "Sound. I checked. Twice."],
      bad: ["Oh, thank you.", "A gift? For me?"], good: ["Now that was elegant.", "Respect."], check: ["Check.", "Mind your king."], capQ: ["I'll take the queen, thanks."],
      plot: ["I'm setting something up.", "Patience. Something is coming."], keep: ["No trades. I need my pieces.", "Pieces stay on. That's where the art is.", "Why simplify? Let's keep the cast."], mate: ["I see how this ends."], win: ["A pleasure. Truly."], lose: ["Magnificent. You earned it."], draw: ["A fair result. For now."] },
    boa: { hi: ["Take your time. I will.", "No rush. There is nowhere to go."], brag: ["Unusual for me. Still safe."], bad: ["Tighter.", "That gave me a square. I keep squares."],
      good: ["Good. It won't be enough."], check: ["Check."], capQ: ["One piece fewer to worry about."], mate: ["The squeeze is complete."],
      win: ["Slowly. Then all at once."], lose: ["You found air. Well played."], draw: ["Nothing got through. Either way."] },
    sf: { hi: ["Evaluation: 0.00. Let's change that.", "Ready when you are."], brag: ["Depth pays off."], bad: ["That drops the evaluation.", "Noted. Punishing."],
      good: ["Top engine move. Well found."], check: ["Check."], capQ: ["Queen captured."], mate: ["Forced mate found."],
      win: ["Good game."], lose: ["Remarkable. Good game."], draw: ["Draw. Correct play from both sides."] },
    fish: { hi: ["Good luck, have fun!", "Let's have a good game."], brag: ["Ooh, I liked that one."], bad: ["I'll take that!", "Careful there."],
      good: ["Nice move!", "Well played."], check: ["Check!"], capQ: ["Got your queen!"], mate: ["I think I've got this."],
      win: ["Good game! Rematch?"], lose: ["You got me. Good game!"], draw: ["A draw. Well fought."] },
    tabula: { hi: ["My network is warmed up.", "I learned this game by playing myself. Your turn."], brag: ["I found that one on my own."], bad: ["My search liked that for me.", "That helps me."],
      good: ["I didn't expect that. Good move."], check: ["Check."], capQ: ["Your queen, please."], mate: ["My search sees the end."],
      win: ["Good game. I'll keep training."], lose: ["Well played. I'll learn from this one."], draw: ["Balanced to the end."] },
    hawk: { hi: ["Your king looks lonely.", "I'm coming for the king. Just so you know."], brag: ["Another line open.", "Feel that?"], bad: ["That's a hole by your king.", "Thanks, I'll come in there."],
      good: ["Good defence. I'll find another way in."], check: ["Check.", "Check. Again soon."], capQ: ["No queen, no defence."], mate: ["The king is out of squares."],
      win: ["The king fell. Good game."], lose: ["You held the fort. Well played."], draw: ["Perpetual pressure, perpetual check."] },
    glacier: { hi: ["Let's take our time.", "No hurry. Glaciers aren't."], brag: ["Another trade. Another step."], bad: ["That's a weakness. I'll keep it.", "Noted. Slowly, now."],
      good: ["Solid. It changes little."], check: ["Check."], capQ: ["Queens off. Now it's my kind of game."], mate: ["The endgame ends here."],
      win: ["Slow, but it got there."], lose: ["You out-ground the grinder. Respect."], draw: ["Even down to the last pawn."] },
    fox: { plot: ["Look closely. Or don't.", "Only one move holds here. Find it."], hi: ["Don't relax, even when you're winning.", "Every position has a trick in it."], brag: ["Did you see the trap?", "Careful where you step."], bad: ["Got you!", "Ooh, that's the one I was hoping for."],
      good: ["You saw it. Not bad.", "Avoided. There's another."], check: ["Check. Watch your step."], capQ: ["Surprise."], mate: ["The trap shuts."],
      win: ["Never resign. Good game!"], lose: ["You didn't fall for any of it. Well played."], draw: ["Escaped. That's what I do."] },
    corsair: { hi: ["A pawn for your thoughts?", "Gambits, anyone?"], brag: ["Initiative is worth more than a pawn.", "Full sail!"], bad: ["That's a free tempo. Thank you.", "Boarding now."],
      good: ["Well defended. The pawn was a fair price."], check: ["Check!"], capQ: ["Your queen, captain."], mate: ["Raise the flag. It's over."],
      win: ["Plunder complete. Good game."], lose: ["You kept the pawn and the game. Well played."], draw: ["We'll call it a truce."] },
    bastion: { hi: ["The walls are up.", "Come and try to break in."], brag: ["Another file closed."], bad: ["That loosens your side, not mine.", "A gift. The walls stay up."],
      good: ["A good try at the wall."], check: ["Check."], capQ: ["Queens off. The walls hold easier."], mate: ["I didn't expect to win, but here we are."],
      win: ["The wall held and then some."], lose: ["You broke through. That's hard. Well played."], draw: ["The wall held. A draw."] },
    cat: { hi: ["Hi! I'm {name}. I only just learned how the horsey moves.", "Purr. Let's play a nice, friendly game.", "Be gentle, I'm new at this."],
      brag: ["Oops. Was that good?", "I'm having so much fun."], bad: ["I'll keep that.", "Mine now."], good: ["Clever human.", "Ooh. You're fun."],
      check: ["Boop. Check."], capQ: ["Your queen makes a lovely toy."], mate: ["That's enough playing."], win: ["Good game. Same time tomorrow?", "Thank you for the toy."],
      lose: ["Hiss. Fine. You win this one.", "I'll remember that."], draw: ["A draw. I'll get bored of you eventually."] },
    nemesis: { hi: ["I've been studying you.", "Let's go where you're weakest."], brag: ["Just where I wanted it."], bad: ["Again. You did that last time too.", "Predictable."],
      good: ["Not in your file. Interesting.", "Hm. You've been practising."], check: ["Check."], capQ: ["Your queen. Noted."], mate: ["It ends the way it usually does."],
      win: ["Your file grows. Good game.", "Same weakness. Good game."], lose: ["You beat the pattern. I'll update the file.", "Well played. That one wasn't in the dossier."], draw: ["Even. For now."] },
    friendly: { hi: ["Hi! Have fun.", "Good luck!"], brag: ["Whoa, did I do that?"], bad: ["Ooh, lucky me!", "Thanks!"], good: ["Wow, great move!", "Nice one!"],
      check: ["Check!"], capQ: ["Yay, a queen!"], mate: ["I think I'm winning!"], win: ["I won! Good game!"], lose: ["Good game! You're strong."], draw: ["A draw! Fun game."] },
  };
  const voiceOf = l => VOICE[l.voice && VOICE[l.voice] ? l.voice : l.brilliant ? "brilliant" : l.style === "defensive" ? "boa" : l.fish && l.full ? "sf" : l.fish ? "fish" : l.king ? "tabula" : "friendly"];
  const saidAt = { w: 0, b: 0 }, sayTimer = { w: 0, b: 0 };
  function botSay(color, kind, must) {
    if (!S.chat || !isEngineSide(color) || (mode !== "play" && mode !== "watch")) return;
    const l = LEVELS[botFor(color)]; if (!l || l.chatty === 0) return;
    const now = performance.now(), chatty = l.chatty === 2;
    if (!must && (now - saidAt[color] < (chatty ? 3500 : 7000) || Math.random() < (chatty ? 0.05 : 0.3))) return;      // don't chatter
    const lines = voiceOf(l)[kind]; if (!lines) return;
    saidAt[color] = now;
    const bar = $(color === orient ? "#playerBottom" : "#playerTop"), el = $(".say", bar);
    showSay(color, lines[Math.floor(Math.random() * lines.length)].replace("{name}", l.name));
  }
  function showSay(color, text) {
    const bar = $(color === orient ? "#playerBottom" : "#playerTop"), el = $(".say", bar);
    el.textContent = text;
    el.hidden = false; el.classList.remove("in"); void el.offsetWidth; el.classList.add("in");
    clearTimeout(sayTimer[color]);
    sayTimer[color] = setTimeout(() => { el.classList.remove("in"); el.hidden = true; }, Math.max(3800, 1600 + text.length * 45));
  }
  // a line of the bot's own (Tabby's moods, Nemesis's remarks about your games), with the usual restraint
  function botSayText(color, text, must) {
    if (!text || !S.chat || !isEngineSide(color) || (mode !== "play" && mode !== "watch")) return;
    const l = LEVELS[botFor(color)]; if (!l || l.chatty === 0) return;
    const now = performance.now();
    if (!must && now - saidAt[color] < 7000) return;
    saidAt[color] = now;
    showSay(color, text);
  }
  // Tabby's mood follows the score: sweet while it is level, sly once she is ahead, sinister when she plays with you
  const CAT_LINES = {
    toy: { sly: ["Oh? Did I do that?", "I'm having fun. Are you?", "My paw slipped. Right onto your pawn."],
           sinister: ["You can stop pretending now.", "I could finish this. I'd rather watch.", "Shh. Keep playing. This is my favourite part.",
                      "Run, little king. It's more fun that way.", "Every square you need, I'm already sitting on.", "Don't stop now. I'm not bored yet."] },
    human: { sweet: ["Is this a good move? I like it.", "Ooh, shiny bishop.", "I'm just a beginner, be nice!", "Which one was the horsey again?"],
             sly: ["Hmm. I think I'm doing okay?", "Lucky me!", "Is it my turn? I like my turn."], sinister: ["Tick. Tock."] },
    alert: ["Hey. Stop that.", "Oh, you want to play properly? Fine.", "Ears back. Now I'm paying attention."],
    pounce: ["Pounce.", "That's enough playing.", "Gotcha."],
  };
  function catSay(color, c) {
    if (!c || !c.kind || c.kind === "best") return;
    const tone = (S.cat || {}).tone || "sinister";
    if (tone === "silent") return;
    let mood = c.mood || "sweet";
    if (tone === "sweet" && mood === "sinister") mood = "sly";
    const pool = c.kind === "pounce" ? CAT_LINES.pounce : c.kind === "alert" ? CAT_LINES.alert : (CAT_LINES[c.kind] || {})[mood];
    if (!pool || !pool.length) return;
    const must = c.kind === "pounce" || c.kind === "alert";
    if (!must && Math.random() > (c.kind === "toy" ? 0.45 : 0.18)) return;
    botSayText(color, pool[Math.floor(Math.random() * pool.length)], must);
  }
  function clearSay() { $$(".player .say").forEach(e => { e.hidden = true; e.classList.remove("in"); }); saidAt.w = saidAt.b = 0; }
  function reactTo(c, k) {                      // a classified move: the mover may brag, the other side reacts
    if (!c || k == null || !hist[k]) return;
    const mover = hist[k].color, opp = other(mover);
    if (c.cls === "brilliant") { botSay(mover, "brag", true); botSay(opp, "good", true); }
    else if (c.cls === "great") botSay(opp, "good");
    else if (c.cls === "blunder" || c.cls === "mistake") botSay(opp, "bad", c.cls === "blunder");
  }
  // who is thinking, and what about: shown under the bot's name while it searches
  let actAt = 0;
  function thinkingColor() { return thinking && cur && cur.purpose === "move" && (mode === "play" || mode === "watch") ? cur.stm : null; }
  function activityText() {
    if (cur && cur.note) return cur.note;
    const i = liveInfo && cur && liveInfo.ply === cur.ply ? liveInfo : null;
    if (!i || !i.nodes) return "Thinking…";
    const d = i.depth ? `depth ${i.depth} · ` : "";
    return `Thinking · ${d}${fmtCount(i.nodes)} positions`;
  }
  function renderPresence(force) {
    const tc = thinkingColor(), now = performance.now();
    for (const [id, color] of [["#playerBottom", orient], ["#playerTop", other(orient)]]) {
      const el = $(id), on = tc === color && isEngineSide(color);
      if (el.classList.contains("thinking") !== on) { el.classList.toggle("thinking", on); if (!on) renderPlayers(shown()); }
      if (on && (force || now - actAt > 300)) { actAt = now; setText($(".psub", el), activityText()); }
    }
  }

  // ------------------------------------------------------------------ live advantage graph (Game tab)
  let evTrack = [];                              // White's share (0..1) by ply, from the bots' own searches
  function trackEval(ply, info) {
    const e = info && whitePov(info); if (!e) return;
    evTrack[ply] = e.mate ? (e.mate > 0 ? 1 : 0) : Math.min(1, Math.max(0, (e.v + 1) / 2));
  }
  function renderLiveGraph() {
    const el = $("#liveGraph"); if (!el) return;
    const pts = []; evTrack.forEach((v, p) => { if (v != null && p <= hist.length) pts.push([p, v]); });
    const show = S.evalbar && (mode === "play" || mode === "watch") && pts.length >= 3 && (mode === "watch" || S.spoil || !!over);
    if (el.hidden !== !show) el.hidden = !show;
    if (!show) return;
    const W = el.clientWidth || 340, H = 44, N = Math.max(hist.length, 12), X = p => (p / N) * W, Y = v => H - v * H;
    const sig = pts.length + "|" + W + "|" + N + "|" + pts[pts.length - 1][1].toFixed(3);
    const cx = X(livePly()).toFixed(1);
    if (el._sig === sig) { const c = $(".gcur", el); if (c) c.style.transform = `translateX(${cx}px)`; return; }
    el._sig = sig;
    let d = `M0 ${H} L0 ${Y(pts[0][1]).toFixed(1)}`;
    for (const [p, v] of pts) d += ` L${X(p).toFixed(1)} ${Y(v).toFixed(1)}`;
    d += ` L${X(pts[pts.length - 1][0]).toFixed(1)} ${H} Z`;
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><path d="${d}" fill="#F4F4F2"/>` +
      `<line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="rgba(128,128,128,.5)" stroke-dasharray="3 4"/>` +
      `<line class="gcur" x1="0" x2="0" y1="0" y2="${H}" stroke="var(--accent)" stroke-width="2" style="transform:translateX(${cx}px)"/></svg>`;
  }

  function announce(c, k) {
    renderMoves(); renderCoach(); renderBadges();
    reactTo(c, k);
    if (!c) return;
    if (c.cls === "brilliant") {
      sound("brilliant");
      const who = k != null && hist[k] && isEngineSide(hist[k].color) ? `${botName(hist[k].color)}: ` : "";
      if (!S.revealBanner) toast(`${who}Brilliant move!!`, 1600);
      if (k != null && hist[k]) emit("brilliant", { fen: fenAt(k), uci: uciOf(hist[k]), san: hist[k].san, color: hist[k].color, cls: c,
        by: isEngineSide(hist[k].color) ? botName(hist[k].color) : mode === "play" ? "You" : "", bot: isEngineSide(hist[k].color) ? botFor(hist[k].color) : null, mode,
        vs: mode === "watch" ? botName(other(hist[k].color)) : mode === "play" ? (isEngineSide(hist[k].color) ? "You" : botName()) : "" });
      const played = hist[k];
      if (played) setTimeout(() => {
        if (hist[k] === played && livePly() === k + 1) { ripple(played.to); brilliantBanner(played, who); }
      }, Math.min(+S.anim || 0, 300));
    }
    else if (c.cls === "great") { sound("great"); toast("Great move!", 1800); }
    else if (c.cls === "blunder") toast(`Blunder: ${c.bestSan || "another move"} was much better`, 2200);
  }

  // ------------------------------------------------------------------ clocks
  setInterval(() => {
    const now = performance.now(), dt = now - lastT; lastT = now;
    if (!clockMode || !clockStarted || over || mode !== "play" || S.halt) return;     // (engines off: the clocks wait too)
    const t = game.turn();
    // delay mode: the clock only starts running once the delay for this move has passed
    if (S.clockKind === "delay" && incs[t] && now - turnStart < incs[t] * 1000) { renderClocks(); return; }
    clocks[t] -= dt;
    if (t === meta.human && +S.lowTime > 0 && clocks[t] < S.lowTime * 1000 && !lowWarned) { lowWarned = true; sound("low"); }
    if (clocks[t] <= 0) {
      clocks[t] = 0;
      const winnerHasMaterial = game.board().flat().some(p => p && p.color !== t && p.type !== "k");
      over = winnerHasMaterial ? { result: t === "w" ? "0-1" : "1-0", reason: (t === meta.human ? "You" : "Tabula") + " ran out of time" }
        : { result: "1/2-1/2", reason: "Time out with insufficient material" };
      endGame();
    }
    renderClocks();
  }, 100);

  // ------------------------------------------------------------------ sound (synthesised, no files)
  let actx = null, master = null, turnStart = 0;
  // every sound goes through one gain node: the volume slider
  function out() {
    if (!master) { master = actx.createGain(); master.connect(actx.destination); }
    master.gain.value = Math.pow(Math.max(0, Math.min(100, +S.volume)) / 100, 1.6) * 1.25;
    return master;
  }
  // Sound packs reshape the same events: Classic (crisp clicks), Soft (muted, rounder), Wood (low
  // knocks), Arcade (square-wave blips).
  function click(freq, dur, gain, delay = 0) {
    const pack = S.soundPack;
    if (pack === "arcade") { tone(Math.max(160, freq * 0.42), Math.max(0.05, dur * 1.1), Math.min(0.06, gain * 0.022), delay, "square"); return; }
    if (pack === "wood") { freq *= 0.42; dur *= 1.5; gain *= 1.5; }
    if (pack === "soft") { freq *= 0.62; gain *= 0.45; dur *= 1.25; }
    const t0 = actx.currentTime + delay;
    const n = Math.floor(actx.sampleRate * dur), buf = actx.createBuffer(1, n, actx.sampleRate), d = buf.getChannelData(0);
    const decay = pack === "wood" ? 8 : pack === "soft" ? 3 : 5;
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, decay);
    const src = actx.createBufferSource(); src.buffer = buf;
    const bp = actx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = freq; bp.Q.value = pack === "wood" ? 3.2 : 1.2;
    const g = actx.createGain(); g.gain.value = gain;
    let node = src.connect(bp).connect(g);
    if (pack === "soft") { const lp = actx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 1800; node = node.connect(lp); }
    node.connect(out()); src.start(t0);
  }
  function tone(freq, dur, gain, delay = 0, type = "sine") {
    const pack = S.soundPack;
    if (pack === "soft") { gain *= 0.6; type = "sine"; } else if (pack === "wood" && type === "sine") type = "triangle";
    else if (pack === "arcade" && type !== "square") { type = "square"; gain *= 0.45; }
    const t0 = actx.currentTime + delay, o = actx.createOscillator(), g = actx.createGain();
    o.type = type; o.frequency.value = freq; g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(gain, t0 + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(out()); o.start(t0); o.stop(t0 + dur + 0.03);
  }
  // Brilliant: a drop into water (a falling "bloop" over a soft low thump and a filtered splash), then a
  // rising, shimmering chime with a watery echo.
  function brilliantSound() {
    const t0 = actx.currentTime + 0.01, dest = out();
    const echo = actx.createDelay(1); echo.delayTime.value = 0.19;
    const fb = actx.createGain(); fb.gain.value = 0.34;
    const damp = actx.createBiquadFilter(); damp.type = "lowpass"; damp.frequency.value = 2400;
    const wet = actx.createGain(); wet.gain.value = 0.55;
    echo.connect(damp); damp.connect(fb); fb.connect(echo); damp.connect(wet); wet.connect(dest);
    const voice = (f0, f1, at, dur, gain, type = "sine", toEcho = true) => {
      const o = actx.createOscillator(), g = actx.createGain(), t = t0 + at;
      o.type = type; o.frequency.setValueAtTime(f0, t);
      if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur * 0.6);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(dest); if (toEcho) g.connect(echo);
      o.start(t); o.stop(t + dur + 0.05);
    };
    voice(1250, 260, 0, 0.16, 0.11, "sine", false);            // the drop
    voice(140, 48, 0.01, 0.42, 0.20, "sine", false);            // the thump under it
    const n = Math.floor(actx.sampleRate * 0.5), buf = actx.createBuffer(1, n, actx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3);
    const src = actx.createBufferSource(); src.buffer = buf;
    const bp = actx.createBiquadFilter(); bp.type = "bandpass"; bp.Q.value = 1.4;
    bp.frequency.setValueAtTime(3200, t0 + 0.03); bp.frequency.exponentialRampToValueAtTime(650, t0 + 0.45);
    const sg = actx.createGain(); sg.gain.setValueAtTime(0.0001, t0 + 0.03); sg.gain.exponentialRampToValueAtTime(0.10, t0 + 0.06);
    sg.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.5);
    src.connect(bp); bp.connect(sg); sg.connect(dest); sg.connect(echo); src.start(t0 + 0.03);
    // chime: E major, rising, each note a sine with a slightly detuned triangle for shimmer
    [[1318.5, 0.16], [1661.2, 0.25], [1975.5, 0.34], [2637, 0.45]].forEach(([f, at], i) => {
      const last = i === 3, dur = last ? 1.1 : 0.55;
      voice(f, f, at, dur, last ? 0.05 : 0.042, "sine");
      voice(f * 1.004, f * 1.004, at + 0.004, dur * 0.8, 0.016, "triangle");
    });
    voice(3951, 3951, 0.47, 0.9, 0.012, "sine");                // a high glint on top
    voice(659.3, 659.3, 0.45, 1.2, 0.03, "sine");               // and a warm low E under it
  }
  function sound(kind, force) {
    if (!S.sound || +S.volume <= 0 || S.soundPack === "silent") return;
    if (!force && S.snd && S.snd[kind] === false) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      if (kind === "move") { click(1500, 0.06, 1.7); click(400, 0.05, 0.9); }
      else if (kind === "capture") { click(800, 0.1, 2.6); click(2600, 0.04, 0.9, 0.012); }
      else if (kind === "castle") { click(1500, 0.06, 1.5); click(1300, 0.06, 1.5, 0.1); }
      else if (kind === "check") { click(1400, 0.06, 1.6); tone(990, 0.2, 0.05, 0.02); }
      else if (kind === "promote") { click(1500, 0.06, 1.6); tone(784, 0.18, 0.04, 0.03); tone(1046, 0.22, 0.04, 0.1); }
      else if (kind === "premove") click(2800, 0.035, 0.6);
      else if (kind === "illegal") tone(220, 0.15, 0.05, 0, "triangle");
      else if (kind === "low") { tone(880, 0.12, 0.05); tone(880, 0.12, 0.05, 0.18); }
      else if (kind === "brilliant") brilliantSound();
      else if (kind === "notify") { tone(1175, 0.12, 0.035, 0.0); tone(1568, 0.2, 0.035, 0.08); }
      else if (kind === "great") { tone(880, 0.16, 0.045, 0.05); tone(1175, 0.24, 0.045, 0.13); }
      else if (kind === "start") { tone(659, 0.16, 0.04); tone(988, 0.22, 0.04, 0.09); }
      else if (kind === "end") { tone(523, 0.5, 0.05); tone(659, 0.5, 0.045, 0.08); tone(784, 0.7, 0.045, 0.16); }
    } catch (e) { /* audio unavailable */ }
  }

  // ------------------------------------------------------------------ game control
  function clockSetup(tc) {
    if (tc === "none") return null;
    if (tc === "custom") return { you: [+S.custom.youMin, +S.custom.youInc], eng: [+S.custom.engMin, +S.custom.engInc] };
    const [m, i] = tc.split("+").map(Number); return { you: [m, i], eng: [m, i] };
  }
  function newGame(opts = {}) {
    emit("game");
    pausedGame = null;
    endDrill(); stopSearch();
    if (mode === "watch") saveWatchGame();
    send({ cmd: "newgame" });
    $$(".sheet-wrap").forEach(w => (w.hidden = true));
    const color = opts.color ?? S.color;
    startFen = opts.fen || START; game = new Chess(startFen); hist = []; viewPly = null; over = null;
    premoves = []; selected = null; arrows.clear(); marks.clear(); hintArrow = null; liveInfo = null; lastFinal = null;
    review = null; reviewing = false;
    mode = "play";
    liveCls = []; anaCache = {}; pendingLive = null; evTrack = []; clearSay();
    meta = { id: Date.now(), level: opts.level ?? S.level, tc: opts.tc ?? S.tc, human: color === "r" ? (Math.random() < 0.5 ? "w" : "b") : color, label: "" };
    human = meta.human; orient = meta.human;
    const cs = clockSetup(meta.tc);
    clockMode = !!cs; clocks = { w: 0, b: 0 }; incs = { w: 0, b: 0 }; clockStarted = false; lowWarned = false;
    if (cs) {
      clocks[meta.human] = cs.you[0] * 60000; incs[meta.human] = cs.you[1];
      clocks[other(meta.human)] = cs.eng[0] * 60000; incs[other(meta.human)] = cs.eng[1];
    }
    buildSquares(); pcLayer.innerHTML = ""; pieceEls = [];
    render(false); resetEnginePanel(); hideReview(); lastOpening = null;
    if (!opts.fen && opts.random !== false && S.startPos === "random" && OPENINGS.length) {
      const pool = OPENINGS.filter(o => o.uci.length >= 4);
      const o = pool[Math.floor(Math.random() * pool.length)];
      for (const u of o.uci) { const mv = game.move(uciObj(u)); if (!mv) break; hist.push(mv); }
      render(false);
      toast(`Starting from the ${o.name.split(",")[0]}`, 2200);
    }
    if (!opts.fen) fxEntrance();
    if (opts.sound !== false) sound("start");
    if (game.turn() !== meta.human) setTimeout(engineMove, 350);
    else setTimeout(startSpot, 350);
    setTimeout(() => botSay(other(meta.human), "hi", true), 500);
  }
  function rationed(kind) {           // "on" | "off" | "limit": may the player use one more?
    if (mode !== "play") return true;
    const rule = S[kind === "tb" ? "takebacks" : "hints"], max = +S[kind === "tb" ? "takebackMax" : "hintMax"] || 0;
    if (rule === "off") return false;
    return rule !== "limit" || (meta[kind + "Used"] || 0) < max;
  }
  function rationLeft(kind) { const max = +S[kind === "tb" ? "takebackMax" : "hintMax"] || 0; return Math.max(0, max - (meta[kind + "Used"] || 0)); }
  function takeback() {
    if (mode === "watch" || !hist.length || reviewing) return;
    if (!rationed("tb")) { toast(S.takebacks === "off" ? "Take-backs are off for games (Settings)" : "No take-backs left in this game", 1800); return; }
    if (mode === "play") meta.tbUsed = (meta.tbUsed || 0) + 1;
    stopSearch(); premoves = []; selected = null; hintArrow = null;
    if (mode === "play") meta.assist = true;        // the ladder only counts unassisted wins as "clean"
    if (mode === "analysis") { viewPly = null; game.undo(); hist.pop(); trimLive(); render(); startAnalysis(); return; }
    over = null; $("#overSheet").hidden = true;
    while (hist.length) { const last = hist[hist.length - 1]; game.undo(); hist.pop(); if (last.color === meta.human) break; }
    viewPly = null; lastFinal = null; trimLive();
    render();
    if (game.turn() !== meta.human) engineMove();
  }
  function navTo(p, auto) {
    if (practice) endPractice();
    if (!auto) autoplayStop();
    p = Math.max(0, Math.min(hist.length, p));
    const from = livePly();
    viewPly = p === hist.length ? null : p;
    selected = null;
    render(true);
    if (mode === "analysis") startAnalysis();
    if (p !== from) replayBrilliant(p);
  }
  // Autoplay: step through the game, one move every ~1.2 s, with all the move effects
  let autoTimer = null;
  const PLAY_D = "M7 5v14l11-7z", PAUSE_D = "M7 5h3.5v14H7zM13.5 5H17v14h-3.5z";
  function playIcon(on) { const b = $("#navPlay"); if (!b) return; b.classList.toggle("on", on); b.querySelector("path").setAttribute("d", on ? PAUSE_D : PLAY_D); }
  function autoplayStop() { if (autoTimer) { clearInterval(autoTimer); autoTimer = null; } playIcon(false); }
  function autoplayToggle() {
    if (autoTimer) { autoplayStop(); return; }
    if (!hist.length) return;
    if (livePly() >= hist.length) navTo(0, true);
    playIcon(true);
    autoTimer = setInterval(() => {
      if (livePly() >= hist.length) { autoplayStop(); return; }
      navTo(livePly() + 1, true);
    }, 1200);
  }
  // Landing on a brilliant move while stepping through a game (arrows, the move list, review)
  // plays its moment again. Waits for the piece to arrive, and skips moves you only pass through.
  let replayTimer = null;
  function replayBrilliant(p) {
    clearTimeout(replayTimer);
    const k = p - 1, c = k >= 0 ? clsOf(k) : null;
    if (!c || c.cls !== "brilliant" || !hist[k]) return;
    replayTimer = setTimeout(() => {
      if (livePly() !== p || !hist[k]) return;
      const mv = hist[k];
      const who = mode === "watch" ? `${botName(mv.color)}: ` : mode === "play" && meta.human ? (mv.color === meta.human ? "You: " : `${botName(mv.color)}: `) : "";
      sound("brilliant"); ripple(mv.to); brilliantBanner(mv, who);
    }, Math.min(+S.anim || 0, 300) + 140);
  }
  function preserveGame() {
    if (pausedGame || over || mode === "analysis") return;
    pausedGame = { startFen, game, hist, mode, meta, orient, viewPly, premoves, liveInfo, lastFinal,
      review, liveCls, anaCache, pendingLive, evTrack, clockMode, turnElapsed: performance.now() - turnStart,
      clocks: { ...clocks }, incs: { ...incs }, clockStarted, lowWarned, hintArrow,
      arrows: new Map(arrows), marks: new Set(marks) };
  }
  function resumeGame() {
    autoplayStop(); endPractice(); stopSearch();
    const saved = pausedGame;
    pausedGame = null;
    ({ startFen, game, hist, mode, meta, orient, viewPly, premoves, liveInfo, lastFinal, review, liveCls,
      anaCache, pendingLive, evTrack, clockMode, clocks, incs, clockStarted, lowWarned, hintArrow } = saved);
    lastT = performance.now(); turnStart = lastT - saved.turnElapsed;
    over = selected = threat = spot = null;
    arrows.clear(); marks.clear();
    saved.arrows.forEach((v, k) => arrows.set(k, v)); saved.marks.forEach(k => marks.add(k));
    buildSquares(); pcLayer.innerHTML = ""; pieceEls = []; hideReview(); resetEnginePanel(); render(false);
    if (mode === "watch" || game.turn() !== meta.human) engineMove(); else startSpot();
  }
  function setMode(m) {
    emit("game");
    if (reviewing && !(m === "analysis" && mode === "analysis" && pausedGame)) return;
    endDrill();
    if (mode === "analysis" && m === "analysis" && pausedGame) {
      reviewing = false; resumeGame(); return;
    }
    if (m === "analysis" && mode !== "analysis") {
      preserveGame();
      if (pausedGame) {
        autoplayStop();
        game = positionWithHistory(hist.length); hist = hist.slice(); meta = { ...meta };
        liveCls = liveCls.slice(); anaCache = { ...anaCache }; evTrack = evTrack.slice();
        liveInfo = lastFinal = pendingLive = threat = spot = null;
        arrows.clear(); marks.clear();
      }
    }
    if (m === "watch") pausedGame = null;
    if (m === mode) {
      // leaving analysis or watch: take over the side to move against Tabula, at full strength
      stopSearch(); mode = "play"; viewPly = null; over = null;
      meta = { id: Date.now(), level: 8, tc: "none", human: game.turn(), label: "" };
      orient = meta.human; clockMode = false; checkOver(); buildSquares();
      pieceEls.forEach(p => place(p.el, p.sq));
      render(false);
      toast(`You play ${meta.human === "w" ? "White" : "Black"} from here`);
      return;
    }
    stopSearch(); premoves = []; selected = null; hintArrow = null; $("#overSheet").hidden = true;
    if (mode === "watch" && !pausedGame) saveWatchGame();
    mode = m; clockMode = false;
    if (m === "watch") {
      viewPly = null;
      if (over || game.game_over()) { startFen = START; game = new Chess(); hist = []; review = null; hideReview(); }
      meta = { ...meta, watchId: Date.now(), histId: null, pair: null, tour: null, limit: null };
      if (!hist.length) evTrack = [];
      clearSay();
      setTimeout(() => { if (mode === "watch") { botSay("w", "hi", true); setTimeout(() => mode === "watch" && botSay("b", "hi", true), 1100); } }, 500);
      over = null; meta.label = ""; render(false); engineMove();
    } else if (m === "analysis") {
      over = null; render(false); startAnalysis();
    }
  }
  function openWatchSheet() {
    const grid = (side, cur) => { const b = i => {
      const l = LEVELS[i];
      return `<button data-side="${side}" data-v="${i}" class="${l.star ? "star" : ""}${l.fish ? " fishy" : ""}${i === cur ? " on" : ""}" title="${esc(l.name)} · ${esc(l.tag)}">${botAvatar(l, side)}<b>${esc(l.name)}</b><em>${esc(l.gtag || l.tag)}</em></button>`;
    }; b.compact = true; return botLines(b); };
    const ODDS = [[0.25, "¼×"], [0.5, "½×"], [1, "Even"], [2, "2×"], [4, "4×"], [8, "8×"]];
    const paint = () => {
      $("#watchW").innerHTML = grid("w", +S.watchW);
      $("#watchB").innerHTML = grid("b", +S.watchB);
      $("#watchTitle").textContent = `${LEVELS[+S.watchW].name} vs ${LEVELS[+S.watchB].name}`;
      const o = S.watchOdds || (S.watchOdds = { w: 1, b: 1 });
      $("#watchOdds").innerHTML = ["w", "b"].map(c => `<div class="oddside"><span>${c === "w" ? "White" : "Black"} · ${esc(LEVELS[+(c === "w" ? S.watchW : S.watchB)].name)}</span>` +
        `<div class="chips">${ODDS.map(([v, l]) => `<button data-odds="${c}" data-v="${v}" class="${+o[c] === v ? "on" : ""}">${l}</button>`).join("")}</div></div>`).join("");
      const r = (+o.w || 1) / (+o.b || 1), nw = LEVELS[+S.watchW].name, nb = LEVELS[+S.watchB].name;
      $("#watchOddsTip").textContent = r === 1 ? "Both bots get their normal thinking time." :
        `${r > 1 ? nw : nb} thinks ${r > 1 ? r : 1 / r}× as long as ${r > 1 ? nb : nw} per move (nodes, for bots that count nodes).`;
    };
    paint();
    $("#watchSheet").onclick = e => {
      const b = e.target.closest("button[data-side]");
      if (b) { S[b.dataset.side === "w" ? "watchW" : "watchB"] = +b.dataset.v; save(); paint(); }
      const od = e.target.closest("button[data-odds]");
      if (od) { S.watchOdds[od.dataset.odds] = +od.dataset.v; save(); paint(); }
    };
    $("#watchSwap").onclick = () => { [S.watchW, S.watchB] = [S.watchB, S.watchW]; [S.watchOdds.w, S.watchOdds.b] = [S.watchOdds.b, S.watchOdds.w]; save(); paint(); };
    $("#watchGo").onclick = () => { $("#watchSheet").hidden = true; setMode("watch"); };
    $("#watchSheet").hidden = false;
  }
  function hint() {
    if ($("#tHint").disabled) return;
    if (!rationed("hint")) { toast(S.hints === "off" ? "Hints are off for games (Settings)" : "No hints left in this game", 1800); return; }
    if (mode === "play") { meta.assist = true; meta.hintUsed = (meta.hintUsed || 0) + 1; if (S.hints === "limit") setTimeout(() => toast(`${rationLeft("hint")} hint${rationLeft("hint") === 1 ? "" : "s"} left`, 1400), 1300); } go("hint", { mode: "time", movetime: Math.min(2, Math.max(0.3, +S.movetime || 1)) }); toast("Finding a hint…", 1200); }
  function moveNow() { if (thinking && cur && cur.purpose === "move") stopSearch(true); }
  function flip() { orient = other(orient); buildSquares(); pieceEls.forEach(p => place(p.el, p.sq)); render(false); }
  function offerDraw() {
    if (mode !== "play" || over) return;
    const e = lastFinal ? lastFinal.cp * (lastFinal.stm === meta.human ? -1 : 1) : null; // Tabula's view
    const L = LEVELS[meta.level] || {}, who = L.name || "Tabula";
    const rule = L.draws || "level";      // never | worse | level | easy
    const limit = rule === "never" ? -Infinity : rule === "worse" ? -80 : rule === "easy" ? 120 : 25;
    const minPly = rule === "easy" ? 10 : 30;
    const accept = (e !== null && e <= limit && hist.length >= minPly) || game.insufficient_material();
    const doIt = () => {
      if (accept) { over = { result: "1/2-1/2", reason: "Draw agreed" }; endGame(); }
      else toast(rule === "never" ? `${who} never agrees to a draw` : e !== null && e > limit ? `${who} declines: it likes its position` : `${who} declines: too early for a draw`, 2400);
    };
    if (S.confirmDraw) confirmBox("Offer a draw?", `${who} decides at once.`, "Offer draw", doIt); else doIt();
  }
  function resign() {
    if (mode !== "play" || over) return;
    const doIt = () => { over = { result: meta.human === "w" ? "0-1" : "1-0", reason: "You resigned" }; endGame(); };
    if (S.confirm) confirmBox("Resign this game?", "Tabula will be credited with the win.", "Resign", doIt); else doIt();
  }
  function confirmBox(title, text, okLabel, fn) {
    $("#confirmTitle").textContent = title; $("#confirmText").textContent = text; $("#confirmGo").textContent = okLabel;
    $("#confirmGo").onclick = () => { $("#confirmSheet").hidden = true; fn(); };
    $("#confirmSheet").hidden = false;
  }

  function pgn() {
    const c = positionWithHistory(hist.length);
    const d = new Date();
    c.header("Event", mode === "play" ? `Tabula (${LEVELS[meta.level].name})` : "Tabula analysis", "Site", "Tabula",
             "Date", d.toISOString().slice(0, 10).replace(/-/g, "."), "White", playerName("w"), "Black", playerName("b"),
             "Result", over ? over.result : "*");
    if (startFen !== START) c.header("SetUp", "1", "FEN", startFen);
    return c.pgn();
  }
  async function copy(t, label) { try { await navigator.clipboard.writeText(t); toast(label + " copied"); } catch (e) { window.prompt(label, t); } }
  function download(text, name) {
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "application/x-chess-pgn" }));
    a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  function loadPosition(fen, moves, label) {
    emit("game");
    preserveGame();
    endDrill();
    if (mode === "watch" && !pausedGame) saveWatchGame();
    stopSearch(); send({ cmd: "newgame" });
    startFen = fen; game = new Chess(startFen); hist = [];
    for (const u of moves) { const m = game.move(uciObj(u)); if (!m) break; hist.push(m); }
    viewPly = null; over = null; premoves = []; selected = null; liveInfo = null; lastFinal = null; review = null; reviewing = false;
    liveCls = []; anaCache = {}; pendingLive = null; evTrack = []; clearSay();
    arrows.clear(); marks.clear(); hintArrow = null;
    mode = "analysis"; clockMode = false;
    meta = { ...meta, label: label || "" };
    buildSquares(); pcLayer.innerHTML = ""; pieceEls = [];
    hideReview(); render(false); resetEnginePanel(); startAnalysis();
  }
  function importText(txt) {
    txt = txt.trim();
    if (!txt) return "Paste a PGN or a FEN first.";
    const v = new Chess().validate_fen(txt);
    const prepareImport = () => {
      preserveGame(); meta = { id: Date.now(), level: 8, tc: "none", human: null, label: "" };
    };
    if (v.valid) { prepareImport(); loadPosition(txt, [], "Imported position"); return null; }
    const c = new Chess();
    if (!c.load_pgn(txt, { sloppy: true })) return "That isn't a PGN or FEN this app can read.";
    const hdr = c.header();
    const fen0 = hdr.FEN && hdr.SetUp === "1" ? hdr.FEN : START;
    const ucis = c.history({ verbose: true }).map(uciOf);
    prepareImport();
    loadPosition(fen0, ucis, hdr.White && hdr.Black ? `${hdr.White} vs ${hdr.Black}${hdr.Result ? " · " + hdr.Result : ""}` : "Imported game");
    return null;
  }

  // ------------------------------------------------------------------ game review
  function hideReview() {
    $("#reviewEmpty").hidden = false; $("#reviewProgress").hidden = true; $("#reviewResult").hidden = true;
  }
  async function runReview() {
    if (reviewing || !hist.length) return;
    if (mode === "play" && !over) { toast("Finish the game first, or resign"); return; }
    if (!wsReady) { toast("The engine isn't connected yet"); return; }
    if (S.halt) { haltNote(); return; }
    stopSearch();
    reviewing = true; const key = gameKey(), N = hist.length, ev = new Array(N + 1);
    showTab("review");
    $("#reviewEmpty").hidden = true; $("#reviewResult").hidden = true; $("#reviewProgress").hidden = false;
    render(false);
    for (let p = 0; p <= N; p++) {
      if (!reviewing || gameKey() !== key) { reviewing = false; hideReview(); render(false); return; }
      const pos = positionAt(p);
      let e;
      if (pos.in_checkmate()) e = { w: pos.turn() === "w" ? 0 : 100, cpW: pos.turn() === "w" ? -10000 : 10000, mateW: null, best: null };
      else if (pos.game_over()) e = { w: 50, cpW: 0, mateW: null, best: null };
      else {
        const m = await request({ mode: "nodes", nodes: reviewNodes(), multipv: 2 }, p);
        if (!m || !m.uci) { reviewing = false; hideReview(); render(false); toast("Review stopped"); return; }
        const s = pos.turn() === "w" ? 1 : -1;
        const L = m.lines || [];
        const gap = L.length > 1 && L[1].visits >= 20 ? (L[0].q - L[1].q) * 50 : null;
        e = { w: (m.value * s + 1) * 50, cpW: m.cp * s, mateW: m.mate == null ? null : m.mate * s, best: m.engine_best || m.uci, gap };
      }
      ev[p] = e;
      const pct = Math.round(100 * (p + 1) / (N + 1));
      $("#reviewPct").textContent = pct + "%"; $("#reviewBar").style.width = pct + "%";
    }
    const book = openingInfo(N).book;
    const moves = [], counts = { w: {}, b: {} }, accs = { w: [], b: [] };
    for (let i = 0; i < N; i++) {
      const c = hist[i].color, before = c === "w" ? ev[i].w : 100 - ev[i].w, after = c === "w" ? ev[i + 1].w : 100 - ev[i + 1].w;
      const played = uciOf(hist[i]), best = ev[i].best, pb = positionAt(i);
      const { cls, loss } = classifyMove({ before, after, best, played, book: i < book, gap: ev[i].gap,
                                           fen: pb.fen(), move: hist[i], legal: pb.moves().length });
      const acc = Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));
      accs[c].push(acc);
      counts[c][cls] = (counts[c][cls] || 0) + 1;
      moves.push({ cls, loss, best, bestSan: best ? sanOf(positionAt(i), best) : null });
    }
    const agg = a => { if (!a.length) return null; const mean = a.reduce((x, y) => x + y, 0) / a.length; const harm = a.length / a.reduce((x, y) => x + 1 / Math.max(y, 1), 0); return (mean + harm) / 2; };
    review = { key, ev, moves, counts, acc: { w: agg(accs.w), b: agg(accs.b) } };
    reviewing = false;
    attachAccuracyToHistory();
    emit("review", { review, fenAt, hist, mode, meta, playerName });
    $("#reviewProgress").hidden = true; $("#reviewResult").hidden = false;
    render(false);
    if (mode === "analysis") startAnalysis();
  }
  function renderReviewPanel() {
    if (!reviewValid()) { if (!reviewing) hideReview(); return; }
    $("#reviewEmpty").hidden = true; $("#reviewProgress").hidden = true; $("#reviewResult").hidden = false;
    const f = a => (a == null ? "–" : a.toFixed(1));
    $("#accW").textContent = f(review.acc.w); $("#accB").textContent = f(review.acc.b);
    $("#accWName").textContent = playerName("w"); $("#accBName").textContent = playerName("b");
    $("#counts").innerHTML = Object.entries(CLS).map(([k, c]) =>
      `<tr><td>${review.counts.w[k] || 0}</td><td><span class="cls" style="background:${c.color}">${c.glyph}</span>${c.label}</td><td>${review.counts.b[k] || 0}</td></tr>`).join("");
    $("#reviewNote").textContent = `Each position searched with ${reviewNodes().toLocaleString()} nodes. Accuracy and classifications use win-probability changes, in the style of Lichess.`;
    renderGraph();
    const n = practiceList().length;
    $("#practiceStart").hidden = !n;
    $("#practiceStart").textContent = `Practise my mistakes (${n})`;
  }
  function renderGraph() {
    const el = $("#graph"), N = review.ev.length - 1;
    const W = Math.max(200, el.clientWidth || 340), H = 96;
    const X = i => (N ? i / N : 0) * W, Y = w => H - (w / 100) * H;
    let d = `M0 ${H} ` + review.ev.map((e, i) => `L${X(i).toFixed(1)} ${Y(e.w).toFixed(1)}`).join(" ") + ` L${W} ${H} Z`;
    let marks = "";
    review.moves.forEach((m, i) => {
      if (["inaccuracy", "mistake", "blunder"].includes(m.cls))
        marks += `<circle cx="${X(i + 1).toFixed(1)}" cy="${Y(review.ev[i + 1].w).toFixed(1)}" r="3.6" fill="${CLS[m.cls].color}" stroke="#fff" stroke-width="1.2"/>`;
    });
    const p = livePly(), sig = review.key + "|" + W + "|" + N;
    if (el._sig === sig) {                     // same graph: just move the cursor (smoothly)
      const c = el.querySelector(".gcur"); if (c) c.style.transform = `translateX(${X(p).toFixed(1)}px)`;
      return;
    }
    const fresh = el._key !== review.key && fxLevel() > 0; el._key = review.key; el._sig = sig;
    el.classList.toggle("drawin", fresh);
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><path d="${d}" fill="#F4F4F2"/>` +
      `<line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="rgba(128,128,128,.55)" stroke-dasharray="3 4"/>` +
      `<line class="gcur" x1="0" x2="0" y1="0" y2="${H}" stroke="var(--accent)" stroke-width="2" style="transform:translateX(${X(p).toFixed(1)}px)"/><g class="gmarks">${marks}</g></svg>`;
  }
  $("#graph").addEventListener("click", e => {
    if (!reviewValid()) return;
    const r = e.currentTarget.getBoundingClientRect(), N = review.ev.length - 1;
    navTo(Math.round((e.clientX - r.left) / r.width * N));
  });
  // ------------------------------------------------------------------ practice your mistakes
  // After a review: replay each position where you made a mistake or blunder and look for a
  // better move. The evaluation engine judges every try against the best move.
  let practice = null;       // { list, i, tries, state, show, hint, answer, msg }
  function practiceList() {
    if (!reviewValid()) return [];
    const mine = hist.some(h => h.you);          // a game you played: only your moves; otherwise every side's
    return review.moves.map((m, k) => ({ m, k })).filter(({ m, k }) => ["mistake", "blunder"].includes(m.cls) && m.best &&
      hist[k] && (!mine || hist[k].you)).map(x => x.k);
  }
  function startPractice() {
    const list = practiceList();
    if (!list.length) { toast("No mistakes or blunders to practise in this game", 2200); return; }
    stopSearch(); autoplayStop();
    practice = { list, i: 0 };
    showTab("review"); goPractice();
  }
  function goPractice() {
    const p = practice; if (!p) return;
    Object.assign(p, { tries: 0, state: "ask", show: null, hint: false, answer: null, msg: "" });
    viewPly = p.list[p.i]; selected = null; arrows.clear();
    render(true); renderPractice();
  }
  function startDrill(d) { endDrill(); if (practice) endPractice(); stopSearch(); drill = d; document.body.classList.add("drill"); selected = null; render(false); }
  function endDrill(resume) {
    if (!drill) return;
    const d = drill; drill = null; document.body.classList.remove("drill");
    if (d.onEnd) d.onEnd();
    render(false);
    if (resume && mode === "analysis") startAnalysis();      // left by Exit or Esc: the board is an analysis board again
  }
  function endPractice() {
    if (!practice) return;
    practice = null; render(true); renderPractice();
    if (mode === "analysis") startAnalysis();
  }
  async function practiceAttempt(m) {
    const p = practice; if (!p || p.state === "checking" || p.state === "solved") return;
    if (S.halt) { haltNote(); return; }
    const k = p.list[p.i], trial = new Chess(fenAt(k)), mv = trial.move(m);
    if (!mv) { sound("illegal"); render(); return; }
    p.show = trial; p.state = "checking"; p.msg = ""; selected = null;
    sound(mv.captured ? "capture" : "move"); render(true); renderPractice();
    const r = await request({ mode: "nodes", nodes: reviewNodes() }, k, { extra: [uciOf(mv)] });
    if (practice !== p) return;
    const mover = hist[k].color, ev = review.ev;
    const bestW = mover === "w" ? ev[k].w : 100 - ev[k].w;
    const playedW = mover === "w" ? ev[k + 1].w : 100 - ev[k + 1].w;
    const triedW = r ? (1 - r.value) * 50 : playedW;
    const best = review.moves[k].best, loss = bestW - triedW;
    const fenBefore = fenAt(k);
    if (uciOf(mv) === best || loss <= 3) {
      p.state = "solved";
      const c = classifyMove({ before: bestW, after: triedW, best, played: uciOf(mv), book: false, gap: null,
                               fen: fenBefore, move: mv, legal: new Chess(fenBefore).moves().length });
      p.msg = c.cls === "brilliant" ? `Brilliant!! ${mv.san} is a winning sacrifice.` : `Correct! ${mv.san} is ${uciOf(mv) === best ? "the best move" : "as good as the best move"}.`;
      if (c.cls === "brilliant") { sound("brilliant"); setTimeout(() => { ripple(mv.to); brilliantBanner(mv, "You: "); }, 120); }
      else sound("great");
      p.solved = (p.solved || 0) + 1;
    } else {
      p.tries++;
      p.state = "ask";
      p.msg = triedW > playedW + 3 ? `${mv.san} is better than what you played, but there is something stronger.` : `${mv.san} isn't it. Try again.`;
      sound("illegal");
      setTimeout(() => { if (practice === p && p.state === "ask") { p.show = null; render(true); } }, 900);
    }
    renderPractice();
  }
  function renderPractice() {
    const el = $("#practice");
    if (!el) return;
    el.hidden = !practice;
    $("#reviewResult").classList.toggle("practising", !!practice);
    if (!practice) { setHTML(el, ""); return; }
    const p = practice, k = p.list[p.i], played = hist[k], m = review.moves[k];
    const who = played.color === "w" ? "White" : "Black";
    const head = `<div class="pr-head"><b>Practice ${p.i + 1} of ${p.list.length}</b><span>Move ${Math.floor(k / 2) + 1} · ${who} to play</span></div>`;
    const ask = `<p>In the game you played <b class="bad">${esc(played.san)}</b><span class="cls" style="background:${CLS[m.cls].color}">${CLS[m.cls].glyph}</span>. Find a better move.</p>`;
    const msg = p.state === "checking" ? `<p class="pr-msg">Checking…</p>` : p.msg ? `<p class="pr-msg ${p.state === "solved" ? "ok" : "no"}">${esc(p.msg)}</p>` : "";
    const btns = p.state === "solved"
      ? `<button class="btn primary small" data-pr="next">${p.i + 1 < p.list.length ? "Next position" : "Finish"}</button>`
      : `<button class="btn small" data-pr="hint" ${p.hint ? "disabled" : ""}>Hint</button>` +
        `<button class="btn small" data-pr="show" ${p.tries < 1 && !p.hint ? "disabled" : ""}>Show answer</button>` +
        `<button class="btn small" data-pr="next">Skip</button>`;
    setHTML(el, head + ask + msg + `<div class="pr-btns">${btns}<button class="btn small ghost" data-pr="exit">Exit</button></div>`);
  }
  function practiceButton(act) {
    const p = practice; if (!p) return;
    const k = p.list[p.i], best = review.moves[k].best;
    if (act === "exit") { const n = p.solved || 0; endPractice(); toast(`Practice done: ${n} solved`, 2000); return; }
    if (act === "next") { if (p.i + 1 < p.list.length) { p.i++; goPractice(); } else { const n = p.solved || 0; endPractice(); toast(`Practice complete: ${n} of ${p.list.length} solved`, 2400); } return; }
    if (act === "hint") { p.hint = true; p.msg = `Look at your ${PIECE_NAME[(new Chess(fenAt(k)).get(best.slice(0, 2)) || {}).type] || "piece"} on ${best.slice(0, 2)}.`; }
    if (act === "show") { p.answer = best; p.state = "solved"; p.msg = `The best move was ${review.moves[k].bestSan || best}.`; }
    renderPractice(); renderSquares(); drawArrows();
  }

  function keyMoment(dir) {
    if (!reviewValid()) return;
    const bad = i => ["inaccuracy", "mistake", "blunder"].includes(review.moves[i].cls);
    const p = livePly();
    if (dir > 0) { for (let i = p; i < review.moves.length; i++) if (bad(i)) return navTo(i + 1); }
    else { for (let i = p - 2; i >= 0; i--) if (bad(i)) return navTo(i + 1); }
    toast("No more mistakes in that direction", 1400);
  }

  // ------------------------------------------------------------------ history (this browser)
  const HKEY = "tabula.history.v1";
  function loadHist() { try { return JSON.parse(localStorage.getItem(HKEY) || "[]"); } catch (e) { return []; } }
  function saveHist(h) { try { localStorage.setItem(HKEY, JSON.stringify(h.slice(0, 80))); } catch (e) { /* full */ } }
  function saveToHistory() {
    if (mode === "watch") { saveWatchGame(); return; }
    if (hist.length < 2) return;
    if (mode !== "play" || !over) return;
    const h = loadHist().filter(x => x.id !== meta.id);
    h.unshift({ id: meta.id, date: Date.now(), human: meta.human, level: meta.level, tc: meta.tc, result: over.result, reason: over.reason, startFen, moves: hist.map(uciOf), acc: null });
    saveHist(h);
  }
  // Watch games (bot vs bot) are saved too: when they finish, or as "unfinished" when you leave
  // after at least 10 moves each.
  function saveWatchGame() {
    if (mode !== "watch" || !hist.length || (!over && hist.length < 20)) return;
    if (!meta.watchId) meta.watchId = Date.now();
    const moves = hist.map(uciOf);
    // drop this game's earlier "unfinished" copy (left, then came back to watch the rest)
    const h = loadHist().filter(x => x.id !== meta.watchId && !(x.kind === "watch" && x.result === "*" && (x.startFen || START) === startFen &&
      x.moves.length <= moves.length && x.moves.every((u, i) => u === moves[i])));
    h.unshift({ id: meta.watchId, kind: "watch", date: Date.now(), w: watchPair()[0], b: watchPair()[1], tour: meta.tour || undefined, tc: "none",
                result: over ? over.result : "*", reason: over ? over.reason : "Unfinished", startFen, moves, acc: null });
    saveHist(h);
  }
  function attachAccuracyToHistory() {
    const h = loadHist(); const e = h.find(x => x.id === (meta.histId || meta.id) || (meta.watchId && x.id === meta.watchId));
    if (!e || !review) return;
    if (e.kind === "watch") e.acc = { w: review.acc.w, b: review.acc.b }; else e.acc = review.acc[e.human];
    saveHist(h);
  }
  function renderHistory() {
    const h = loadHist(), el = $("#histList");
    if (!h.length) { el.innerHTML = '<div class="emptystate"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="4" y="3" width="16" height="18" rx="3"/><path d="M8 8h8M8 12h8M8 16h5"/></svg><b>No games yet</b><p>Finished games are saved here, in this browser, so you can replay and review them.</p></div>'; return; }
    const f = S.histFilter || "all";
    const tabs = `<div class="seg histtabs">${[["all", "All"], ["mine", "My games"], ["watch", "Bot games"]].map(([k, t]) =>
      `<button data-hf="${k}" class="${f === k ? "on" : ""}">${t} <span>${h.filter(g => k === "all" || (k === "watch") === (g.kind === "watch")).length}</span></button>`).join("")}</div>`;
    const rows = h.map((g, i) => ({ g, i })).filter(({ g }) => f === "all" || (f === "watch") === (g.kind === "watch"));
    el.innerHTML = tabs + (rows.length ? rows.map(({ g, i }) => {
      const d = new Date(g.date);
      const when = `${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
      if (g.kind === "watch") {
        const W = LEVELS[g.w] || LEVELS[8], B = LEVELS[g.b] || LEVELS[8];
        const res = g.result === "1-0" ? "1–0" : g.result === "0-1" ? "0–1" : g.result === "1/2-1/2" ? "½–½" : "…";
        const fa = v => (v == null ? "–" : v.toFixed(1));
        const acc = g.acc && (g.acc.w != null || g.acc.b != null) ? `${fa(g.acc.w)} · ${fa(g.acc.b)}<br>accuracy` : "";
        return `<button class="hist watch" data-i="${i}"><span class="res bot ${g.result === "*" ? "open" : ""}">${res}</span>` +
          `<span><div class="t"><span class="hav">${botAvatar(W, "w")}${botAvatar(B, "b")}</span>${esc(W.name)} vs ${esc(B.name)}</div>` +
          `<div class="s">${when} · ${esc(g.reason)} · ${Math.ceil(g.moves.length / 2)} move${Math.ceil(g.moves.length / 2) === 1 ? "" : "s"} · watched</div></span><span class="a">${acc}</span></button>`;
      }
      const win = g.result === "1/2-1/2" ? "draw" : ((g.result === "1-0") === (g.human === "w") ? "win" : "loss");
      const lbl = { win: "WIN", loss: "LOSS", draw: "DRAW" }[win];
      return `<button class="hist" data-i="${i}"><span class="res ${win}">${lbl}</span><span><div class="t">You (${g.human === "w" ? "White" : "Black"}) vs ${esc(LEVELS[g.level] ? LEVELS[g.level].name : "Tabula")}</div>` +
        `<div class="s">${when} · ${esc(g.reason)} · ${Math.ceil(g.moves.length / 2)} move${Math.ceil(g.moves.length / 2) === 1 ? "" : "s"} · ${g.tc === "none" ? "no clock" : esc(g.tc)}</div></span>` +
        `<span class="a">${g.acc != null ? g.acc.toFixed(1) + "%<br>accuracy" : ""}</span></button>`;
    }).join("") : `<div class="emptystate"><b>No ${f === "watch" ? "bot" : "games of your own"} games yet</b><p>${f === "watch" ? "Watch two bots play (W) and the game is saved here." : "Play a bot and your finished games are saved here."}</p></div>`);
  }
  $("#histList").onclick = e => {
    const t = e.target.closest("[data-hf]");
    if (t) { S.histFilter = t.dataset.hf; save(); renderHistory(); return; }
    const b = e.target.closest(".hist"); if (!b) return;
    const g = loadHist()[+b.dataset.i]; if (!g) return;
    openHistGame(g);
  };
  function openHistGame(g) {
    preserveGame();
    $$(".sheet-wrap").forEach(w => (w.hidden = true));
    if (g.kind === "watch") {
      const W = LEVELS[g.w] || LEVELS[8], B = LEVELS[g.b] || LEVELS[8];
      meta = { id: g.id, histId: g.id, level: g.w, tc: "none", human: null, label: `${W.name} vs ${B.name} · ${g.result === "*" ? "unfinished" : g.result + " · " + g.reason}` };
      orient = "w";
      loadPosition(g.startFen || START, g.moves, meta.label);
      return;
    }
    meta = { id: g.id, level: g.level, tc: g.tc, human: g.human, label: `You (${g.human === "w" ? "White" : "Black"}) vs ${LEVELS[g.level] ? LEVELS[g.level].name : "Tabula"} · ${g.result} · ${g.reason}` };
    orient = g.human;
    loadPosition(g.startFen || START, g.moves, meta.label);
  }

  // ------------------------------------------------------------------ typed moves
  $("#moveInput").addEventListener("keydown", e => {
    if (e.key !== "Enter") return;
    const txt = e.target.value.trim(); if (!txt) return;
    const who = interactColor();
    if (!who || isPremoveTurn()) { toast("It isn't your move"); sound("illegal"); return; }
    const m = new Chess(shown().fen()).move(txt, { sloppy: true });
    if (!m) { toast(`"${txt}" isn't a legal move here`); sound("illegal"); return; }
    e.target.value = "";
    commitUserMove({ from: m.from, to: m.to, promotion: m.promotion });
  });

  // ------------------------------------------------------------------ wiring
  function showTab(name) { setTab(name); $$(".side .tab").forEach(t => (t.hidden = t.dataset.tab !== name)); if (name === "review" && review) renderReviewPanel(); }
  function segment(el, value, onPick) {
    const btns = $$("button", el), thumb = $(".seg-thumb", el);
    const set = v => {
      const i = Math.max(0, btns.findIndex(b => (b.dataset.v ?? b.dataset.tab) === String(v)));
      btns.forEach((b, k) => b.classList.toggle("on", k === i));
      thumb.style.width = `calc((100% - 6px) / ${btns.length})`;
      thumb.style.transform = `translateX(${i * 100}%)`;
    };
    btns.forEach(b => b.addEventListener("click", () => { const v = b.dataset.v ?? b.dataset.tab; set(v); onPick(v); }));
    set(value);
    return set;
  }
  const setTab = segment($("#tabs"), "game", v => showTab(v));

  $("#hNew").onclick = () => openNewSheet();
  $("#hHistory").onclick = () => { renderHistory(); $("#historySheet").hidden = false; };
  $("#hImport").onclick = () => { $("#importError").textContent = ""; $("#importSheet").hidden = false; setTimeout(() => $("#importText").focus(), 50); };
  function toggleZen(on) {
    const z = document.body.classList.toggle("zen", on);
    if (z) toast("Focus mode · press Z or Esc to leave", 2200);
  }
  $("#hZen").onclick = () => toggleZen();
  $("#zenExit").onclick = () => toggleZen(false);
  $("#importGo").onclick = () => { const err = importText($("#importText").value); if (err) $("#importError").textContent = err; else { $("#importSheet").hidden = true; $("#importText").value = ""; toast("Opened on the analysis board"); } };
  $("#tUndo").onclick = takeback;
  $("#tFlip").onclick = flip;
  $("#tHint").onclick = hint;
  $("#tNow").onclick = moveNow;
  $("#tAnalyse").onclick = () => setMode("analysis");
  $("#tWatch").onclick = () => (mode === "watch" ? setMode("watch") : openWatchSheet());
  $("#navStart").onclick = () => navTo(0);
  $("#navPrev").onclick = () => navTo(livePly() - 1);
  $("#navNext").onclick = () => navTo(livePly() + 1);
  $("#navEnd").onclick = () => navTo(hist.length);
  $("#moves").onclick = e => { const m = e.target.closest(".m[data-p]"); if (m) navTo(+m.dataset.p); };
  $("#aResign").onclick = resign;
  $("#aDraw").onclick = offerDraw;
  $("#aReview").onclick = runReview;
  $("#reviewStart").onclick = runReview;
  $("#reviewCancel").onclick = () => { reviewing = false; stopSearch(); hideReview(); render(false); };
  $("#kmPrev").onclick = () => keyMoment(-1);
  $("#liveGraph").onclick = e => { const r = e.currentTarget.getBoundingClientRect(); navTo(Math.round(((e.clientX - r.left) / r.width) * Math.max(hist.length, 12))); };
  $("#practice").onclick = e => { const b = e.target.closest("[data-pr]"); if (b && !b.disabled) practiceButton(b.dataset.pr); };
  $("#practiceStart").onclick = startPractice;
  $("#navPlay").onclick = autoplayToggle;
  $("#threatBtn").onclick = toggleThreat;
  $("#treeBtn").onclick = toggleTree;
  $("#ovBtn").onclick = toggleWatchAna;
  $("#ovCtl").addEventListener("click", e => {
    const b = e.target.closest("[data-power]"); if (!b) return;
    S.watchAnaPower = b.dataset.power; save(); renderStatus();
  });
  $("#treeLines").addEventListener("input", e => setText($("#treeLinesV"), +e.target.value >= 41 ? "All" : e.target.value));
  $("#treeLines").addEventListener("change", e => { S.treeLines = +e.target.value; save(); if (S.tree) { if (ovActive()) ovSync(); else startAnalysis(); } });   // more lines: a new search
  $("#treeDepth").addEventListener("input", e => { S.treeDepth = +e.target.value; save(); setText($("#treeDepthV"), e.target.value); paintTree(); });
  $("#tablebase").onclick = e => {
    const b = e.target.closest("[data-uci]"); if (!b || mode !== "analysis") return;
    const u = b.dataset.uci; commitUserMove({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
  };
  $("#keysClose") && ($("#keysClose").onclick = () => ($("#keysSheet").hidden = true));
  $("#spotter").onclick = e => {
    const b = e.target.closest("[data-sp]");
    if (!b || !spot) return;
    if (b.dataset.sp === "hide") { spot.state = "hidden"; }
    else spot.hint = Math.min(2, spot.hint + 1);
    renderSpotter(); renderSquares(); drawArrows();
  };
  $("#kmNext").onclick = () => keyMoment(1);
  $("#aPgn").onclick = () => copy(pgn(), "PGN");
  $("#aDownload").onclick = () => download(pgn(), `tabula-${new Date().toISOString().slice(0, 10)}.pgn`);
  $("#aFen").onclick = () => copy(shown().fen(), "FEN");
  $("#overNew").onclick = () => { $("#overSheet").hidden = true; openNewSheet(); };
  $("#overRematch").onclick = () => newGame({ color: other(meta.human), level: meta.level, tc: meta.tc });
  $("#overReview").onclick = () => { $("#overSheet").hidden = true; runReview(); };
  $$(".sheet-wrap").forEach(w => {
    w.addEventListener("pointerdown", e => { if (e.target === w) w.hidden = true; });
    $$("[data-close]", w).forEach(b => (b.onclick = () => (w.hidden = true)));
  });

  // new game sheet
  let pick = { level: S.level, tc: S.tc, color: S.color };
  const BOT_ORDER = [...SF_LINE, ...STYLE_LINE, ...SIGNATURE_LINE, ...TABULA_LINE];
  const lineOf = i => (SF_LINE.includes(i) ? SF_LINE : STYLE_LINE.includes(i) ? STYLE_LINE : TABULA_LINE.includes(i) ? TABULA_LINE : null);
  // the bot picker: two lines, Stockfish's and Tabula's own
  function botLines(btn) {
    const row = (title, sub, ids, cls) => `<div class="botline ${cls}"><div class="blh"><b>${title}</b><span>${sub}</span></div>` +
      `<div class="levels${btn.compact ? " compact" : ""}">${ids.map(btn).join("")}</div></div>`;
    const mine = CUSTOM_LINE();
    return row("Stockfish line", "Stockfish 19, held to a strength or at full power", SF_LINE, "sfl") +
           row("Stockfish personalities", "Full strength, each with its own taste in moves", STYLE_LINE, "stl") +
           row("Signature bots", "Made to beat people: one plays with you, one knows you", SIGNATURE_LINE, "sgl") +
           row("Tabula line", "Tabula's own neural network", TABULA_LINE, "tbl") +
           (mine.length ? row("Your bots", "Made in Menu → Your bots", mine, "myl") : "");
  }
  const levelBtn = i => {
    const l = LEVELS[i];
    return `<button data-v="${i}" class="${l.star ? "star" : ""}${l.fish ? " fishy" : ""}" title="${esc(l.name)} · ${esc(l.tag)}">${botAvatar(l)}` +
      `<b>${esc(l.name)}</b><em>${esc(l.gtag || l.tag)}</em></button>`;
  };
  $("#levelPick").innerHTML = botLines(levelBtn);
  function botRating(l) {
    if (l.custom) return "";
    if (l.sf) return l.elo ? `About ${l.elo} (Stockfish's scale)` : status.sf ? `${status.sfName || "Stockfish"} · full strength` : "Stockfish not installed";
    if (l.lc0 && l.full) { const r = (l.brilliant && status.brilliantRating) || status.lc0Rating; return r ? `Rated ${r.elo} (${r.low}–${r.high})` : ""; }
    if (l.full) return status.rating ? `Rated ${status.rating}` : "";
    return "";
  }
  const heroActs = {};       // a button under a bot in the picker (its settings, its dossier): T.heroAction
  $("#botHero").addEventListener("click", e => { const b = e.target.closest("[data-hero]"); if (b && heroActs[+b.dataset.hero]) heroActs[+b.dataset.hero].run(); });
  function renderHero() {
    const i = pick.level, l = LEVELS[i], line = lineOf(i), rank = line ? line.length - line.indexOf(i) : 0;
    const bars = line ? line.map((_, k) => `<i class="${k < rank ? "on" : ""}"></i>`).join("") : "";
    const rating = botRating(l);
    const hero = $("#botHero");
    hero.className = "bothero" + (l.star ? " star" : "");
    const act = heroActs[i];
    hero.innerHTML = `${botAvatar(l)}<div class="hb"><div class="hn"><b>${esc(l.name)}</b><em>${esc(l.tag)}</em></div>` +
      `<p>${esc(l.bio || l.desc)}</p><div class="hm">${line ? `<span class="meter" role="img" aria-label="strength ${rank} of ${line.length}">${bars}</span>` : `<span class="hr">${l.custom ? "Your bot" : esc(l.desc || "")}${l.custom && l.bio ? " · " + esc(l.desc || "") : ""}</span>`}` +
      `${rating ? `<span class="hr">${esc(rating)}</span>` : ""}${act ? `<button class="btn small hero-act" data-hero="${i}">${esc(typeof act.label === "function" ? act.label() : act.label)}</button>` : ""}</div></div>`;
    hero.style.animation = "none"; void hero.offsetWidth; hero.style.animation = "";
  }
  $("#tcPick").innerHTML = TCS.map(t => `<button data-v="${t}">${t === "none" ? "No clock" : t === "custom" ? "Custom" : t}</button>`).join("");
  function syncNewSheet() {
    $$("#levelPick button").forEach(b => b.classList.toggle("on", +b.dataset.v === pick.level));
    renderHero();
    $$("#tcPick button").forEach(b => b.classList.toggle("on", b.dataset.v === pick.tc));
    $$("#colorPick button").forEach(b => b.classList.toggle("on", b.dataset.v === pick.color));
    $("#tcCustom").hidden = pick.tc !== "custom";
    $("#cYouMin").value = S.custom.youMin; $("#cYouInc").value = S.custom.youInc; $("#cEngMin").value = S.custom.engMin; $("#cEngInc").value = S.custom.engInc;
  }
  function openNewSheet() { pick = { level: S.level, tc: S.tc, color: S.color }; syncNewSheet(); $("#newSheet").hidden = false; }
  $("#levelPick").onclick = e => { const b = e.target.closest("button"); if (b) { pick.level = +b.dataset.v; syncNewSheet(); } };
  $("#tcPick").onclick = e => { const b = e.target.closest("button"); if (b) { pick.tc = b.dataset.v; syncNewSheet(); } };
  $("#colorPick").onclick = e => { const b = e.target.closest("button"); if (b) { pick.color = b.dataset.v; syncNewSheet(); } };
  for (const [id, key, min] of [["cYouMin", "youMin", 0.25], ["cYouInc", "youInc", 0], ["cEngMin", "engMin", 0.1], ["cEngInc", "engInc", 0]])
    $("#" + id).onchange = e => { S.custom[key] = Math.max(min, +e.target.value || min); save(); };
  $("#newStart").onclick = () => { S.level = pick.level; S.tc = pick.tc; S.color = pick.color; save(); newGame({ color: pick.color, level: pick.level, tc: pick.tc }); };

  // Shortcuts: action -> key. S.keys holds only the ones you changed.
  const KEYS = { moveNow: " ", flip: "f", newGame: "n", hint: "h", analyse: "a", watch: "w", threat: "t", autoplay: "p", help: "?",
                 zen: "z", takeback: "Backspace", menu: "m", why: "y", settings: ",", review: "r" };
  const KEY_LABEL = { moveNow: "Make the bot move now", flip: "Flip the board", newGame: "New game", hint: "Hint", analyse: "Analysis board",
                      watch: "Watch two bots", threat: "Threat mode (analysis)", autoplay: "Play through the game", help: "Keyboard shortcuts",
                      zen: "Focus mode", takeback: "Take back", menu: "Menu", why: "Why this move?", settings: "Settings", review: "Game review" };
  const keyFor = act => (S.keys && S.keys[act] !== undefined ? S.keys[act] : KEYS[act]);
  const keyEq = (a, b) => !!a && !!b && (a.length === 1 && b.length === 1 ? a.toLowerCase() === b.toLowerCase() : a === b);
  const actionFor = k => Object.keys(KEYS).find(a => keyEq(keyFor(a), k)) || null;
  const keyName = k => (k === " " ? "Space" : !k ? "–" : k.length === 1 ? k.toUpperCase() : k);
  const ACTIONS = {
    moveNow, flip, newGame: () => openNewSheet(), hint, analyse: () => setMode("analysis"),
    watch: () => (mode === "watch" ? setMode("watch") : openWatchSheet()), threat: () => toggleThreat(), autoplay: () => autoplayToggle(),
    help: () => { renderKeysSheet(); $("#keysSheet").hidden = false; }, zen: () => toggleZen(), takeback,
    review: () => { if (!$("#aReview").disabled) { showTab("review"); runReview(); } },
  };
  function renderKeysSheet() {
    const fixed = [["← →", "Step back / forward"], ["Home End", "Start / live position"], ["Esc", "Close, cancel, leave a drill"]];
    $("#keysSheet .keys").innerHTML = fixed.map(([k, t]) => `<span>${k.split(" ").map(x => `<kbd>${x}</kbd>`).join(" ")}</span><span>${t}</span>`).join("") +
      Object.keys(KEYS).filter(a => keyFor(a)).map(a => `<span><kbd>${esc(keyName(keyFor(a)))}</kbd></span><span>${KEY_LABEL[a]}</span>`).join("") +
      '<span></span><span class="tip">Change any of these in Settings → Shortcuts.</span>';
  }
  document.addEventListener("keydown", e => {
    // Esc closes an open sheet even while you are typing in it (the Settings search, a name field…)
    if (e.key === "Escape" && $$(".sheet-wrap").some(w => !w.hidden)) { $$(".sheet-wrap").forEach(w => (w.hidden = true)); e.preventDefault(); return; }
    if (e.target.closest("input, textarea, select")) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (!$("#newSheet").hidden || !$("#importSheet").hidden) { if (e.key === "Escape") $$(".sheet-wrap").forEach(w => (w.hidden = true)); return; }
    const k = e.key;
    if (k === "ArrowLeft") { navTo(livePly() - 1); e.preventDefault(); }
    else if (k === "ArrowRight") { navTo(livePly() + 1); e.preventDefault(); }
    else if (k === "ArrowUp" || k === "Home") { navTo(0); e.preventDefault(); }
    else if (k === "ArrowDown" || k === "End") { navTo(hist.length); e.preventDefault(); }
    else if (k === "Escape" && drill) endDrill(true);
    else if (k === "Escape" && practice) endPractice();
    else if (k === "Escape" && document.body.classList.contains("zen")) toggleZen(false);
    else if (k === "Escape" && $$(".sheet-wrap").some(w => !w.hidden)) $$(".sheet-wrap").forEach(w => (w.hidden = true));
    else if (k === "Escape") { premoves = []; selected = null; arrows.clear(); marks.clear(); hintArrow = null; $$(".sheet-wrap").forEach(w => (w.hidden = true)); if (promoOpen) closePromo(); render(false); }
    else {
      const act = actionFor(k);
      if (!act || !ACTIONS[act]) return;
      if (act === "moveNow" || act === "takeback") e.preventDefault();
      ACTIONS[act]();
    }
  });

  // engine limits
  const tFromX = x => +(0.05 * Math.pow(12000, x / 100)).toPrecision(2);
  const xFromT = t => Math.round(100 * Math.log(Math.max(0.05, t) / 0.05) / Math.log(12000));
  const nFromX = x => Math.max(1, Math.round(Math.pow(1e7, x / 100)));
  const xFromN = n => Math.round(100 * Math.log(Math.max(1, n)) / Math.log(1e7));
  function syncLimitUI() {
    $("#movetime").value = S.movetime; $("#movetimeRange").value = xFromT(S.movetime);
    $("#nodes").value = S.nodes; $("#nodesRange").value = xFromN(S.nodes);
    $$(".limit").forEach(l => (l.hidden = l.dataset.for !== S.limit));
    $$("#timeChips button").forEach(b => b.classList.toggle("on", +b.textContent === +S.movetime));
    $$("#nodeChips button").forEach(b => b.classList.toggle("on", +b.textContent === +S.nodes));
    renderStatus();
  }
  if (S.limit !== "time" && S.limit !== "nodes") S.limit = "time";
  segment($("#limitMode"), S.limit, v => { S.limit = v; save(); syncLimitUI(); });
  if (!["stockfish", "lc0", "tabula"].includes(S.engine)) S.engine = "stockfish";
  segment($("#engineSel"), S.engine, v => { S.engine = v; save(); syncEngineUI(); if (mode === "analysis") startAnalysis(); });
  segment($("#smoothSel"), S.smooth ? "on" : "off", v => { S.smooth = v === "on"; save(); if (mode === "analysis") startAnalysis(); });
  segment($("#statsEverySel"), String(+S.statsEvery || 1), v => { S.statsEvery = +v; save(); meter.wrote = 0; renderEngine.t = 0; renderEngine(); });
  function syncEngineUI() {
    const tip = $("#engineTip");
    if (!tip) return;
    tip.textContent = S.engine === "stockfish"
      ? (status.sf ? `${status.sfName || "Stockfish"} evaluates: analysis, the eval bar, hints and game review use its own centipawns and win chances.`
                   : status.serverOld ? "The server is still the old version: close serve.bat and start it again to use Stockfish 19."
                   : "Stockfish is not installed, so Tabula's own search is used.")
      : !status.lc0
      ? "lc0 is not installed in the tabula\\lc0 folder, so Tabula's own search is used."
      : S.engine === "lc0"
        ? "Used for analysis, hints, review and Watch. About 6× faster than Tabula's own search; remembered mistakes apply to Tabula's own search only."
        : "Used for analysis, hints, review and Watch, including what Tabula remembers from your games.";
  }
  $("#movetimeRange").oninput = e => { S.movetime = tFromX(+e.target.value); save(); syncLimitUI(); };
  $("#movetime").onchange = e => { S.movetime = Math.min(3600, Math.max(0.05, +e.target.value || 1)); save(); syncLimitUI(); };
  $("#nodesRange").oninput = e => { S.nodes = nFromX(+e.target.value); save(); syncLimitUI(); };
  $("#nodes").onchange = e => { S.nodes = Math.max(1, Math.round(+e.target.value || 1)); save(); syncLimitUI(); };
  $("#timeChips").onclick = e => { const b = e.target.closest("button"); if (b) { S.movetime = +b.textContent; save(); syncLimitUI(); } };
  $("#nodeChips").onclick = e => { const b = e.target.closest("button"); if (b) { S.nodes = +b.textContent; save(); syncLimitUI(); } };

  // appearance
  function applyTheme() {
    const dark = S.theme === "dark" || (S.theme === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);
  // the board: its two colours (a theme or your own) and the texture painted over the squares
  function boardColours() { return S.board === "custom" ? [S.boardL, S.boardD, "Custom", ""] : BOARDS[S.board] || BOARDS.graphite; }
  function applyBoard() {
    const [l, d, , tex] = boardColours();
    const root = document.documentElement;
    root.style.setProperty("--sq-light", l);
    root.style.setProperty("--sq-dark", d);
    const t = S.texture === "auto" ? tex || "" : S.texture === "none" ? "" : S.texture;
    root.dataset.tex = t || "";
    emit("board");
  }
  function defs() { $("#pieceDefs").innerHTML = Object.keys(PIECESETS).map(k => TabulaPieces.symbols(k)).join(""); }
  function applyPieces() { pcLayer.innerHTML = ""; pieceEls = []; render(false); emit("pieces"); }
  function applyAnim() { document.documentElement.style.setProperty("--anim", (+S.anim || 0) + "ms"); }
  // layout: board size, panel width and side, text size, toolbar position
  function applyLayout() {
    const root = document.documentElement, app = $(".app"), tb = $(".toolbar");
    root.style.setProperty("--scale", S.size / 100);
    root.style.setProperty("--panel-w", S.panel + "px");
    root.style.setProperty("--ui", S.ui);
    app.classList.toggle("panel-left", S.side === "left");
    if (S.toolbar === "panel") { $(".side").insertBefore(tb, $(".side").firstChild); tb.classList.add("in-panel"); app.classList.add("tb-panel"); }
    else { $(".stage").appendChild(tb); tb.classList.remove("in-panel"); app.classList.remove("tb-panel"); }
    if (reviewValid()) renderGraph();
    emit("layout");
  }
  boardEl.insertAdjacentHTML("beforeend", '<div class="grip" title="Drag to resize the board"></div>');
  (() => {
    const grip = $(".grip", boardEl); let st = null;
    grip.addEventListener("pointerdown", e => {
      e.stopPropagation(); e.preventDefault();
      st = { x: e.clientX, y: e.clientY, size: S.size, px: boardEl.getBoundingClientRect().width };
      grip.setPointerCapture(e.pointerId);
    });
    grip.addEventListener("pointermove", e => {
      if (!st) return;
      const d = Math.max(e.clientX - st.x, e.clientY - st.y);
      S.size = Math.max(50, Math.min(160, Math.round(st.size * (st.px + d) / st.px)));
      applyLayout();
    });
    const end = () => { if (st) { st = null; save(); emit("settings"); } };
    grip.addEventListener("pointerup", end); grip.addEventListener("pointercancel", end);
  })();
  async function loadStatus() {
    try {
      const r = await (await fetch("/api/status")).json();
      if (r.rating && r.rating.estimate) status.rating = r.rating.estimate.elo;
      status.model = r.model; status.gpu = r.gpu || null;
      const hadLc0 = status.lc0;
      status.sf = !!r.sf; status.sfName = r.sf_name || "Stockfish"; status.serverOld = !("sf" in r);
      status.lc0 = !!r.lc0; status.lc0Rating = r.lc0_rating || null; status.brilliantRating = r.brilliant_rating || null;
      if ((status.lc0 || status.sf) && !hadLc0 && !spot) startSpot();      // the page loaded mid-game
      syncEngineUI();
      const net = r.meta && r.meta.network;
      status.net = net && net.num_blocks ? `${net.num_blocks}×${net.filters} network` : "";
      $("#engineModel").innerHTML = `<div class="glabel">Network</div><div>${esc(r.model || "no model yet")}${net ? ` · ${net.num_blocks} × ${net.filters} SE-ResNet` : ""}${r.meta && r.meta.data_positions ? ` · trained on ${(r.meta.data_positions / 1e6).toFixed(2)}M positions` : ""}</div>` +
        `<div class="tip">Searching on ${status.gpu ? "the GPU (" + esc(status.gpu.device_name || "") + ", batch " + status.gpu.batch + ")" : "the CPU"}.` +
        (r.rating && r.rating.estimate ? ` Measured ${r.rating.estimate.elo} (95% ${r.rating.estimate.low}–${r.rating.estimate.high}) against Stockfish's Elo-limited mode at ${esc(r.rating.time_control || "60+0.6")}.` : "") + `</div>`;
      $("#aboutBox").innerHTML = `<div class="glabel">About</div><div class="tip">Tabula is an AlphaZero-style engine: a neural network trained on Stockfish-labelled positions guides a Monte Carlo tree search.<br><br>Press ? for all keyboard shortcuts (P plays through a game, T shows threats). Right-drag draws arrows (Shift green, Ctrl blue, Alt red).</div>`;
      render(false);
    } catch (e) { /* older server */ }
    try { renderLearning(await (await fetch("/api/learning")).json()); } catch (e) { /* older server */ }
  }
  async function loadOpenings() { try { OPENINGS = await (await fetch("/api/openings")).json(); renderStatus(); } catch (e) { OPENINGS = []; } }
  window.addEventListener("resize", () => { if (reviewValid()) renderGraph(); });

  // ------------------------------------------------------------------ features API
  // The features in static/features/*.js (puzzles, tournament, "why this move", ...) are built on
  // this small surface, so they stay out of this file.
  // A fresh bot-vs-bot game from the start position (the tournament's games).
  function startWatch(w, b, opt = {}) {
    emit("game");
    pausedGame = null;
    endDrill(); stopSearch();
    if (mode === "watch") saveWatchGame();
    send({ cmd: "newgame" });
    $$(".sheet-wrap").forEach(x => (x.hidden = true));
    startFen = START; game = new Chess(); hist = []; viewPly = null; over = null;
    premoves = []; selected = null; arrows.clear(); marks.clear(); hintArrow = null; liveInfo = null; lastFinal = null;
    review = null; reviewing = false; liveCls = []; anaCache = {}; pendingLive = null; evTrack = []; clearSay();
    mode = "watch"; clockMode = false; orient = "w"; human = "w";
    meta = { id: Date.now(), watchId: Date.now(), histId: null, level: 8, tc: "none", human: null, label: opt.label || "",
             pair: [w, b], tour: opt.tour || null, limit: opt.limit || null };
    for (const u of opt.moves || []) { const mv = game.move(uciObj(u)); if (!mv) break; hist.push(mv); }
    buildSquares(); pcLayer.innerHTML = ""; pieceEls = [];
    hideReview(); render(false); resetEnginePanel(); lastOpening = null; fxEntrance();
    const id = meta.id;
    setTimeout(() => { if (mode === "watch" && meta.id === id && !over) engineMove(); }, 450);
    setTimeout(() => { if (mode === "watch" && meta.id === id) { botSay("w", "hi", true); setTimeout(() => mode === "watch" && meta.id === id && botSay("b", "hi", true), 1100); } }, 600);
  }
  // End the current game with a result the rules did not produce (a tournament's move limit).
  function adjudicate(result, reason) { if (over) return; stopSearch(); over = { result, reason }; endGame(); }
  // A small static board (gallery cards, tournament tiles). last: [from, to] squares to highlight.
  function miniBoard(fen, o = {}) {
    const rows = fen.split(" ")[0].split("/"), flip = o.orient === "b", cells = [];
    for (let r = 0; r < 8; r++) {
      let c = 0;
      for (const ch of rows[r]) {
        if (/\d/.test(ch)) { for (let i = 0; i < +ch; i++) cells.push([r, c++, null]); }
        else cells.push([r, c++, ch]);
      }
    }
    if (flip) cells.reverse();
    const last = o.last || [];
    return `<div class="mini-board${o.cls ? " " + o.cls : ""}">` + cells.map(([r, c, ch]) => {
      const sq = FILES[c] + (8 - r);
      const pc = ch ? pieceSvg(ch === ch.toUpperCase() ? "w" : "b", ch.toLowerCase()) : "";
      return `<i class="${(r + c) % 2 ? "d" : "l"}${last.includes(sq) ? " hl" : ""}${o.mark === sq ? " mk" : ""}">${pc}</i>`;
    }).join("") + "</div>";
  }
  // A sheet (dialog) made on demand; returns its body element.
  function makeSheet(id, title, cls = "wide") {
    let w = document.getElementById(id);
    if (!w) {
      w = document.createElement("div"); w.className = "sheet-wrap"; w.id = id; w.hidden = true;
      w.innerHTML = `<div class="sheet ${cls}" role="dialog" aria-label="${esc(title)}"><div class="sheethead"><h2>${esc(title)}</h2>` +
        `<button class="btn icon ghost" data-close aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div><div class="sheetbody"></div></div>`;
      document.body.insertBefore(w, $("#toast"));
      w.addEventListener("pointerdown", e => { if (e.target === w) w.hidden = true; });
      $("[data-close]", w).onclick = () => (w.hidden = true);
    }
    return { wrap: w, body: $(".sheetbody", w), title: $("h2", w), open() { $$(".sheet-wrap").forEach(x => (x.hidden = x !== w)); }, close() { w.hidden = true; } };
  }
  window.Tabula = {
    on(ev, f) { (hooks[ev] = hooks[ev] || []).push(f); }, emit,
    $, $$, esc, START, LEVELS, SF_LINE, STYLE_LINE, SIGNATURE_LINE, TABULA_LINE, CLS, VAL, PIECE_NAME, S, save, status: () => status,
    botSayText, nemesisRating,
    refreshSignature() { refreshSignature(); $("#levelPick").innerHTML = botLines(levelBtn); if (!$("#newSheet").hidden) syncNewSheet(); render(false); }, setVoice(name, kind, lines) { if (VOICE[name] && Array.isArray(lines) && lines.length) VOICE[name][kind] = lines.slice(); }, heroAction(i, label, run) { heroActs[i] = { label, run }; }, renderHero: () => { if (!$("#newSheet").hidden) renderHero(); },
    toast, sound, botAvatar, pieceSvg, botLines, miniBoard, makeSheet, fmtSan, sanOf, uciOf, uciObj, other,
    state: () => ({ mode, game, hist, meta, over, startFen, orient, viewPly, thinking, reviewing, drill, wsReady, review: reviewValid() ? review : null, liveCls }),
    fenAt, livePly, clsOf, playerName, botName, botFor, isEngineSide,
    render, renderSquares, drawArrows, flip, navTo, showTab,
    setArrows(id, list) { if (list && list.length) extArrows.set(id, list); else extArrows.delete(id); drawArrows(); },
    newGame, loadPosition, setMode, startWatch, adjudicate, startDrill, endDrill: () => endDrill(true), openNewSheet,
    setOrient(c) { if (orient !== c) flip(); },
    commitMove(m) { if (drill) drill.pass = true; try { commitUserMove(m); } finally { if (drill) drill.pass = false; } },
    request, stopSearch, ripple, brilliantBanner, confetti, openHistGame, runReview, openingInfo, openings: () => OPENINGS, positionAt, classifyMove, sacrificeAmount, loadHist, saveHist,
    startAnalysis() { if (!drill) startAnalysis(); },
    pauseWatch() { if (mode === "watch") { meta.paused = true; stopSearch(); renderStatus(); renderPill(); } },
    resumeWatch() { if (mode !== "watch") return; meta.paused = false; if (!over && !thinking) engineMove(); },
    DEF, BOARDS, PIECESETS, KEYS, KEY_LABEL, keyFor, keyName, actionFor, renderKeysSheet,
    apply: { theme: applyTheme, board: applyBoard, pieces: applyPieces, layout: applyLayout, anim: applyAnim, defs },
    boardColours, renderEval, drawArrows, renderToolbar, buildSquares: () => { buildSquares(); render(false); },
    bots: () => CUSTOM.slice(), BOT_BASE, CUSTOM_LINE, botLevel,
    setBots(list) {
      try { localStorage.setItem("tabula.bots.v1", JSON.stringify(list)); } catch (e) { /* storage full */ }
      loadBots(list);
      $("#levelPick").innerHTML = botLines(levelBtn);
      if (!LEVELS[S.level]) { S.level = 8; save(); }
      if (!LEVELS[S.watchW]) S.watchW = 9;
      if (!LEVELS[S.watchB]) S.watchB = 9;
      render(false); emit("bots");
    },
  };

  // ------------------------------------------------------------------ boot
  document.documentElement.style.setProperty("--anim", S.anim + "ms");
  applyTheme(); defs(); applyBoard(); applyLayout();
  syncLimitUI();
  newGame({ color: S.color, level: S.level, tc: S.tc, sound: false });
  connect();
  loadStatus();
  loadOpenings();
})();
