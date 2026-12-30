/* Tabula Play: every variant, against a bot, two people on one screen, or a friend anywhere; and analysis for all of them.
   The server referees (engine/online.py). This page draws the game, shows your own moves at once, and sends them; a move the referee
   refuses is taken back. board.js is the board, vengine.js the rules and the engine, review.js the analysis, guide.js the words,
   account.js signing in with Google, hall.js the public lobby and who is online, drawbacks.js Drawback Chess. The games with cards: spells.js the hand, decks.js the
   deck builder and the draft, arts.js what the newer ones have besides, cardplay.js the bots, cardgame.js the rules once more, cardreview.js the analysis. */
(() => {
  "use strict";
  const $ = (q, r = document) => r.querySelector(q), $$ = (q, r = document) => Array.from(r.querySelectorAll(q));
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const E = window.VEngine, PB = window.PlayBoard, fx = PB.fx, GU = window.Guide, PR = window.PlayReview, Brain = PR.Brain, ACC = window.PlayAccount, HALL = window.PlayHall, SP = window.PlaySpells, DB = window.PlayDrawbacks, DK = window.PlayDecks, CR = window.CardReview;
  const app = $("#app"), V = document.documentElement.dataset.v || "0";
  const store = { get(k, d) { try { const v = JSON.parse(localStorage.getItem("tabula.play." + k)); return v ?? d; } catch (e) { return d; } }, set(k, v) { const t = JSON.stringify(v); try { if (localStorage.getItem("tabula.play." + k) === t) return; localStorage.setItem("tabula.play." + k, t); } catch (e) { return; /* private window */ } ACC.changed(k); } };
  Brain.url = `/play/f/vengine.js?v=${V}`; Brain.cards = `/play/f/cardplay.js?v=${V}`;
  const ico = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const I = {
    back: ico('<path d="M9 7 4 12l5 5M4 12h10a6 6 0 0 1 6 6"/>'), half: ico('<path d="M5 6.4 7.2 4.8v6.6M17 4.6 7 19.4M13.7 14.7c.1-1.3 1-2.200 2.400-2.200s2.300.8 2.300 2c0 1.700-2.500 2.400-4.700 5h4.900"/>'), flag: ico('<path d="M6 21V4M6 5c4-2 7 2 12 0v8c-5 2-8-2-12 0"/>'), flip: ico('<path d="M7 4v14M4 15l3 3 3-3M17 20V6M14 9l3-3 3 3"/>'),
    hint: ico('<path d="M9.500 18h5M10 21h4M12 3a6 6 0 0 0-3.5 10.900c.6.500 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z"/>'), eye: ico('<path d="M4 19V5M4 19h16M8 15l3-4 3 2 5-6"/>'), chat: ico('<path d="M5 5h14v10H10l-4 4v-4H5z"/>'), x: ico('<path d="m6 6 12 12M18 6 6 18"/>'),
    check: ico('<path d="m5 13 4.5 4.500L19 7"/>'), copy: ico('<rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6.500A2.500 2.5 0 0 0 13.5 4h-7A2.500 2.5 0 0 0 4 6.500v7A2.500 2.5 0 0 0 6.5 16H8"/>'), again: ico('<path d="M20 11a8 8 0 1 0-2.3 6.300M20 5v6h-6"/>'), next: ico('<path d="m9 6 6 6-6 6"/>'),
    bot: ico('<rect x="4" y="8" width="16" height="11" rx="3.5"/><path d="M12 4.500V8M9 13v.5M15 13v.5M9.500 16.200h5"/><circle cx="12" cy="3.5" r="1.2"/>'), friend: ico('<circle cx="8.5" cy="8.5" r="3.5"/><circle cx="16.5" cy="9.5" r="2.8"/><path d="M2.500 19c.8-3.4 3.2-5 6-5s5.200 1.6 6 5M14 14.500c.8-.4 1.6-.5 2.5-.5 2.6 0 4.5 1.4 5.2 4.4"/>'),
    two: ico('<rect x="3.5" y="5" width="17" height="14" rx="3"/><path d="M12 5v14"/><circle cx="7.7" cy="12" r="1.6"/><circle cx="16.3" cy="12" r="1.6"/>'), globe: ico('<circle cx="12" cy="12" r="8"/><path d="M4 12h16M12 4c2.7 2.4 4 5 4 8s-1.3 5.6-4 8c-2.7-2.4-4-5-4-8s1.3-5.6 4-8z"/>'), lens: ico('<path d="M4 19V9M9 19v-6M14 19V6M19 19v-9"/>'), solo: ico('<path d="M10 6V4.7a2 2 0 1 1 4 0V6h4v4h1.3a2 2 0 1 1 0 4H18v4.5h-4.2v-1.3a1.9 1.9 0 1 0-3.8 0v1.3H5.5V14h1.2a2 2 0 1 0 0-4H5.5V6z" transform="translate(-.3 .6)"/>'),
    white: ico('<circle cx="12" cy="12" r="7.5" fill="#F4F1E8" stroke="none"/>'), black: ico('<circle cx="12" cy="12" r="7.5" fill="#20283A" stroke="#7C88A6"/>'), random: ico('<path d="M12 4.500a7.500 7.5 0 0 1 0 15z" fill="#F4F1E8" stroke="none"/><path d="M12 4.500a7.500 7.5 0 0 0 0 15z" fill="#20283A" stroke="none"/><circle cx="12" cy="12" r="7.5"/>'),
  };

  // ================================================================ settings, kept in this browser
  const DEF = { set: "auto", theme: "auto", light: "#E7D3B0", dark: "#A2774F", coords: "in", last: true, dots: true, size: 100, frame: "wood", round: true, speed: 200, scale: 92, shadow: true, solid: false, solidMen: "auto", solidLook: "auto", solidView: "seat", solidTip: true,
    sound: true, vol: 70, sMove: true, sCheck: true, sEnd: true, sChat: true, sLow: true, premove: true, queen: false, askResign: true, turnBoard: false, hints: true, peek: false, typed: true, danger: true,
    room: "auto", glow: true, sky: true, calm: false, fx: 1, big: false, lines: 3, arrows: true, arrowLook: "energy", arrowMove: true, labels: true, fillIn: true, hostBack: true, anaTime: 20, bar: true, revDeep: 1, name: "",
    signin: true, keep: true, sync: true, photo: true, lobby: true, invites: true, spells: true, mines: true, spellShow: true,
    drawbackGame: true, detective: true, barred: true,
    deckGame: true, draftGame: true, hiddenGame: true, altarGame: true, ritualGame: true, curseGame: true, cardSize: "m", cardBack: "weave", tempoLook: "gems", cardAnim: 1, cardIntro: true, cardDrag: true, cardQuick: false, cardPeek: true, cardCost: true, tempoNotes: true, cardGlow: true, cardNames: true, botSame: true, sCards: true, deckSort: "cost", lastDeck: {}, myDecks: [], lastRites: {}, myRites: [] };
  // how much graphics, in one choice (Settings, Look): each one sets these switches and nothing else
  const FLAT = { fx: 1, arrowMove: true, glow: true, sky: true, shadow: true, solid: false, solidLook: "auto" }, GFX = { light: ["Lightest", { ...FLAT, fx: 0.5, arrowMove: false, glow: false, sky: false, shadow: false }], smooth: ["Smooth", FLAT], deep: ["3D", { ...FLAT, solid: true }], best: ["3D, finest", { ...FLAT, solid: true, solidLook: "best" }] };
  const gfxNow = () => Object.keys(GFX).find(k => Object.entries(GFX[k][1]).every(([n, v]) => String(S[n]) === String(v)));
  const CARDS = { deck: "deckGame", draft: "draftGame", hidden: "hiddenGame", altar: "altarGame", ritual: "ritualGame", curse: "curseGame", spell: "spells", mines: "mines" };        // the variants with spell cards, and the switch of each
  const SWITCH = { ...CARDS, drawback: "drawbackGame" }, offered = id => !SWITCH[id] || S[SWITCH[id]];          // (what is switched off isn't among the variants; a link to it still works)
  const S = { ...DEF, ...store.get("settings", {}) };
  const save = () => { store.set("settings", S); dress(); };
  const THEMES = {
    walnut: ["Walnut", "#E7D3B0", "#A2774F"], championship: ["Championship", "#C6B79F", "#695A50"], tournament: ["Tournament", "#EEEBD8", "#6E9257"], ocean: ["Ocean", "#DCE7F2", "#5F8FB4"], slate: ["Slate", "#C9D1DC", "#5F6C80"], midnight: ["Midnight", "#8391B8", "#3A4670"],
    rose: ["Rose", "#F3DFE3", "#B06A7E"], sand: ["Sand", "#F2E8D5", "#C9A877"], plum: ["Plum", "#DDD3EA", "#8468A8"], mint: ["Mint", "#E3F0EA", "#67A190"], baize: ["Baize", "#E9EBD2", "#5F8F62"], garnet: ["Garnet", "#F0DCC8", "#9C5A4A"], harbour: ["Harbour", "#DCE9EF", "#5E8CA3"], coal: ["Coal", "#A9ADB5", "#4A4E57"], custom: ["Your own", null, null],
  };
  // the room: the main app's own choice (on the same computer), unless one is chosen here
  const SAME = (() => { try { return localStorage.getItem("tabula.settings.v3") ? "Same as Tabula" : "Standard"; } catch (e) { return "Standard"; } })();      // (a guest has no main app)
  const ROOMS = { auto: [SAME], midnight: ["Midnight study", "#0A0E1A", "#1A2339", "#F3C969"], forest: ["Billiard room", "#08120E", "#16291F", "#E9C46A"], ember: ["Fireside", "#130C09", "#2B1D16", "#FFB35C"], amethyst: ["Amethyst", "#0E0A1A", "#231A41", "#D3A9FF"],
    harbour: ["Harbour", "#06121A", "#122C3D", "#74DFE6"], graphite: ["Graphite", "#0D0E10", "#202327", "#E6EAF2"], crystal: ["Crystal", "#05070F", "#151C38", "#8EA6FF"], daylight: ["Daylight", "#E9EEF7", "#FFFFFF", "#2F62D9"] };
  const appRoom = () => { try { const a = JSON.parse(localStorage.getItem("tabula.settings.v3") || "null"); return a && a.skin === "hall" ? (a.theme === "light" ? "daylight" : ROOMS[a.room] && a.room !== "daylight" ? a.room : "midnight") : "midnight"; } catch (e) { return "midnight"; } };
  // the main app's board colours and pieces, on the same computer
  const tabula = () => { try { return JSON.parse(localStorage.getItem("tabula.settings.v3") || "null") || {}; } catch (e) { return {}; } }, appBoard = () => { try { const b = JSON.parse(localStorage.getItem("tabula.board.now") || "null"); return b && /^#[0-9a-f]{6}$/i.test(b[0]) && /^#[0-9a-f]{6}$/i.test(b[1]) ? b : null; } catch (e) { return null; } };
  const colours = k => (k === "auto" ? [SAME, ...(appBoard() || THEMES.walnut.slice(1))] : THEMES[k] || THEMES.walnut);
  const pieceSet = k => { const own = x => window.TabulaPieces.sets.includes(x) && !["prism", "custom"].includes(x); return k !== "auto" && own(k) ? k : own(tabula().pieces) ? tabula().pieces : "birch"; };
  const roomNow = () => (S.room !== "auto" && ROOMS[S.room] ? S.room : appRoom());
  let screen = null;                                       // what is open now: { board, close(), key(e) }
  function dress() {
    const t = colours(S.theme), R = document.documentElement.style, b = document.body.classList;
    const rm = roomNow(); document.documentElement.dataset.room = rm; const tc = $('meta[name="theme-color"]'); if (tc) tc.content = ROOMS[rm][1];
    R.setProperty("--light", t[1] || S.light); R.setProperty("--dark", t[2] || S.dark); R.setProperty("--size", S.size / 100); R.setProperty("--pc", S.scale + "%");
    b.toggle("square", !S.round); b.toggle("noshadow", !S.shadow); b.toggle("noglow", !S.glow); b.toggle("nosky", !S.sky); b.toggle("calm", !!S.calm); b.toggle("big", !!S.big);
    const H = document.documentElement.dataset; H.back = DK.BACKS[S.cardBack] ? S.cardBack : "weave"; H.cards = S.cardSize; H.tempo = S.tempoLook; R.setProperty("--ca", S.calm ? 0.01 : Math.max(0.01, +S.cardAnim)); b.toggle("noready", !S.cardGlow); b.toggle("nonames", !S.cardNames);
    b.remove("frame-wood", "frame-thin", "frame-none"); b.add("frame-" + S.frame); fx.level = +S.fx; PB.pieces(pieceSet(S.set));
    $$(".bd").forEach(e => { const d = e._board; if (!d || d.demo) return; d.speed = S.speed; Object.assign(d.look, { coords: S.coords, last: S.last, dots: S.dots, queen: S.queen, beams: S.arrowLook !== "classic", beamMove: S.arrowMove !== false }); d.drawArrows(); d.coords(); d.lights(); d.dots(); solid(d); });
    solidKeys(); document.body.classList.toggle("blind", !!(screen && screen.blind && screen.blind() && !S.peek));
  }

  // ================================================================ the board in 3D (static/board3d.js, fetched when it is first switched on)
  const STAMP = document.documentElement.dataset.v, VIEWS = { seat: "From your seat", low: "Low, across the board", top: "From above" }; let solidBroken = false;
  function solid(d) {
    const t = colours(S.theme), on = S.solid && !solidBroken;
    return d.solid(!on ? null : { base: `/play/f/board3d.js?v=${STAMP}`, three: "/play/f/three.module.min.js?v=170", men: `/play/f/men3d.bin?v=${STAMP}`, finish: S.solidMen, quality: S.solidLook, room: roomNow(), light: t[1] || S.light, dark: t[2] || S.dark, view: VIEWS[S.solidView] ? S.solidView : "seat",
      turned: solidKeys, failed: e => { solidBroken = true; toast(e ? "The 3D board can't be shown in this browser." : "The graphics card stopped the 3D board. Here is the flat one."); dress(); } }).then(v => { solidKeys(); if (v && S.solidTip) { S.solidTip = false; store.set("settings", S); toast(matchMedia("(pointer: coarse)").matches ? "Drag an empty square to turn the board, two fingers to zoom." : "Drag an empty square to turn the board, scroll to zoom.", 5200); } });
  }
  const solidBoard = () => { const e = $("#bd"); return e && e._board && e._board.deep; };
  /** The two buttons in the header: flat or 3D, and from where one looks. */
  function solidKeys() {
    const on = S.solid && !solidBroken, b = $("#btn3d"), v = $("#btnView"), here = !!$("#bd"); b.hidden = !here; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); b.title = b.ariaLabel = on ? "Flat board (D)" : "Board in 3D (D)"; b.firstElementChild.textContent = on ? "2D" : "3D";
    v.hidden = !here || !on; const d = solidBoard(); v.title = v.ariaLabel = `View: ${d && !d.seat ? "turned by hand" : VIEWS[S.solidView] || VIEWS.seat} (V)`;
  }
  function solidFlip() { if (solidBroken) { solidBroken = false; S.solid = true; } else S.solid = !S.solid; save(); }
  function solidTurn() { const d = solidBoard(); if (!d) return; const k = Object.keys(VIEWS), next = d.seat ? k[(k.indexOf(d.seat) + 1) % k.length] : S.solidView; S.solidView = VIEWS[next] ? next : "seat"; store.set("settings", S); d.look(S.solidView); solidKeys(); toast(VIEWS[S.solidView], 1300); }

  // ================================================================ sounds, made here (no files)
  let AC = null;
  // The first sound of a page opens the sound device, and that holds the page still for up to a third of a second:
  // it is done while nothing is happening, a moment after the page has opened, and not in the middle of the first move.
  const warm = () => { if (!AC && S.sound && S.vol) try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { /* no sound here */ } }, wake = () => { if (AC && AC.state === "suspended") AC.resume(); };
  { const go = () => setTimeout(() => (window.requestIdleCallback ? requestIdleCallback(warm, { timeout: 4000 }) : warm()), 900); if (document.readyState === "complete") go(); else addEventListener("load", go, { once: true }); for (const e of ["pointerup", "keydown"]) addEventListener(e, wake, { capture: true, passive: true }); }
  function snd(kind) {
    if (!S.sound || !S.vol || (["move", "capture", "castle", "duck", "drop", "boom", "promote"].includes(kind) && !S.sMove) || (["spell", "ice", "fizzle", "curse", "free", "altar", "charge"].includes(kind) && !S.sCards) || (kind === "check" && !S.sCheck) || (["win", "lose", "draw", "start"].includes(kind) && !S.sEnd) || (kind === "chat" && !S.sChat) || (kind === "low" && !S.sLow)) return;
    try { AC = AC || new (window.AudioContext || window.webkitAudioContext)(); if (AC.state === "suspended") AC.resume(); } catch (e) { return; }
    const t = AC.currentTime + 0.005, out = AC.createGain(); out.gain.value = 0.5 * S.vol / 100; out.connect(AC.destination);
    const tone = (f, d, type = "sine", g = 0.5, at = 0, to = 1) => { const o = AC.createOscillator(), e = AC.createGain(); o.type = type; o.frequency.setValueAtTime(f, t + at); if (to !== 1) o.frequency.exponentialRampToValueAtTime(f * to, t + at + d); e.gain.setValueAtTime(0.0001, t + at); e.gain.exponentialRampToValueAtTime(g, t + at + 0.008); e.gain.exponentialRampToValueAtTime(0.0001, t + at + d); o.connect(e).connect(out); o.start(t + at); o.stop(t + at + d + 0.03); };
    // wood on wood: a short burst of noise through two resonances
    const wood = (f, d, g, at = 0) => { const n = Math.floor(AC.sampleRate * d), bf = AC.createBuffer(1, n, AC.sampleRate), x = bf.getChannelData(0); for (let i = 0; i < n; i++) x[i] = (Math.random() * 2 - 1) * Math.exp(-i / (n * 0.16)); for (const [k, q, a] of [[1, 5, 1], [2.7, 7, 0.45]]) { const s = AC.createBufferSource(), p = AC.createBiquadFilter(), e = AC.createGain(); s.buffer = bf; p.type = "bandpass"; p.frequency.value = f * k; p.Q.value = q; e.gain.value = g * a; s.connect(p).connect(e).connect(out); s.start(t + at); } };
    const rumble = (d, g) => { const n = Math.floor(AC.sampleRate * d), bf = AC.createBuffer(1, n, AC.sampleRate), x = bf.getChannelData(0); let l = 0; for (let i = 0; i < n; i++) { l = l * 0.965 + (Math.random() * 2 - 1) * 0.035; x[i] = l * 9 * Math.exp(-i / (n * 0.28)); } const s = AC.createBufferSource(), e = AC.createGain(); s.buffer = bf; e.gain.value = g; s.connect(e).connect(out); s.start(t); };
    ({ move: () => { wood(430, 0.11, 3.2); tone(150, 0.07, "sine", 0.3); }, capture: () => { wood(330, 0.13, 4); wood(900, 0.06, 1.8, 0.015); tone(110, 0.1, "sine", 0.42); }, castle: () => { wood(430, 0.1, 3); wood(380, 0.1, 3, 0.1); }, drop: () => { wood(520, 0.1, 3.6); tone(210, 0.09, "sine", 0.35); },
      check: () => { wood(430, 0.1, 2.8); tone(880, 0.3, "sine", 0.2, 0.02); tone(1175, 0.36, "sine", 0.16, 0.09); }, promote: () => { wood(430, 0.1, 3); [523, 659, 988].forEach((f, k) => tone(f, 0.4, "sine", 0.2, 0.05 + k * 0.06)); }, boom: () => { rumble(0.7, 1.3); wood(200, 0.2, 4); tone(70, 0.45, "sine", 0.7, 0, 0.5); },
      duck: () => { tone(560, 0.07, "sawtooth", 0.09, 0, 0.72); tone(470, 0.1, "sawtooth", 0.09, 0.09, 0.66); }, start: () => { tone(392, 0.3, "sine", 0.22); tone(587, 0.5, "sine", 0.22, 0.12); }, chat: () => { tone(740, 0.1, "sine", 0.2); tone(988, 0.14, "sine", 0.16, 0.07); }, low: () => { for (let k = 0; k < 3; k++) tone(990, 0.07, "square", 0.05, k * 0.13); },
      spell: () => [659, 880, 1319].forEach((f, k) => tone(f, 0.5, "sine", 0.16, k * 0.07, 1.02)), ice: () => { [1568, 2093, 2637].forEach((f, k) => tone(f, 0.45, "sine", 0.1, k * 0.05, 0.97)); wood(2400, 0.08, 1.2); }, fizzle: () => { tone(620, 0.5, "triangle", 0.22, 0, 0.35); tone(300, 0.4, "sine", 0.18, 0.08, 0.5); },
      curse: () => { tone(233, 0.9, "sine", 0.24, 0, 0.5); tone(247, 0.9, "sine", 0.2, 0.02, 0.5); tone(117, 0.8, "triangle", 0.3, 0.05, 0.6); wood(170, 0.2, 1.6, 0.03); }, free: () => { [587, 740, 880, 1175].forEach((f, k) => tone(f, 0.42, "sine", 0.14, k * 0.055)); wood(1300, 0.06, 1); },
      altar: () => { rumble(0.9, 0.7); tone(98, 1.3, "sine", 0.5); tone(147, 1.1, "sine", 0.24, 0.05); [784, 988].forEach((f, k) => tone(f, 0.8, "sine", 0.07, 0.18 + k * 0.1)); }, charge: () => [277, 370, 466, 554].forEach((f, k) => tone(f, 0.55, "sine", 0.13, k * 0.075, 1.04)),
      no: () => tone(180, 0.09, "sine", 0.25, 0, 0.8), win: () => [392, 523, 659, 784].forEach((f, k) => { tone(f, 0.9 - k * 0.1, "triangle", 0.24, k * 0.1); tone(f * 2, 0.6, "sine", 0.07, k * 0.1); }), lose: () => [392, 349, 294].forEach((f, k) => tone(f, 0.75, "triangle", 0.22, k * 0.17)), draw: () => [440, 523].forEach((f, k) => tone(f, 0.65, "sine", 0.22, k * 0.12)) }[kind] || (() => {}))();
  }
  function quake(bd, wait) { bd.host.classList.remove("shake"); void bd.host.offsetWidth; if (!S.calm && +S.fx) setTimeout(() => bd.host.classList.add("shake"), wait); }
  /** The sound (and the light) of a move that has just been played. */
  function played(san, view, bd) {
    const to = view.last && view.last[1], at = to && bd.view ? bd.spot(to) : null, wait = bd.speed / 1000 * 0.85, take = /x/.test(san);
    if (screen && screen.v === "atomic" && take) { snd("boom"); if (at) fx.blast(at[0], at[1], at[2], wait); quake(bd, wait * 1000); }
    else if (/=/.test(san)) { snd("promote"); if (at) { fx.glow(at[0], at[1], "rgba(255,226,150,.9)", at[2] * 1.2, wait); fx.sparks(at[0], at[1], ["#FFE9A6", "#F3C969"], 24, 260, wait); } }
    else if (/[+#]/.test(san)) { snd("check"); if (at && take) fx.sparks(at[0], at[1], "#FFC46B", 10, 170, wait); }
    else if (take) { snd("capture"); if (at) fx.sparks(at[0], at[1], ["#FFD79A", "#E8B26A"], 9, 160, wait); }
    else if (/^O/.test(san)) snd("castle"); else if (san.includes("@") && !/^[A-Z]?[a-h]?[1-8]?x?[a-h][1-8](=.)?@/.test(san)) { snd("drop"); if (at) fx.ring(at[0], at[1], "#FFD98A", at[2] * 0.8, 3, 0.03); } else snd("move");
  }
  let toastT = 0;
  function toast(text, ms = 2600, top = false) { const t = $("#toast"), f = $(".frame"), r = f && f.getBoundingClientRect(), half = innerWidth / 2, on = r && r.width && !$(".sheet") && !$(".side.ana"); t.textContent = text; t.hidden = false; t.style.maxWidth = on ? `${Math.max(260, r.width - 16)}px` : "";
    // (over the board, not over the cards beside it, unless there is a sheet on top or the board is too narrow for the words)
    t.style.left = r && r.width && !$(".sheet") ? `${Math.max(t.offsetWidth / 2 + 12, Math.min(innerWidth - t.offsetWidth / 2 - 12, r.left + r.width / 2))}px` : `${half}px`; t.style.top = on && top ? `${r.top + 12}px` : ""; t.style.bottom = !on ? "" : top ? "auto" : `${Math.max(12, innerHeight - r.bottom + 12)}px`; t.getAnimations().forEach(a => a.cancel()); t.animate([{ opacity: 0, transform: "translate(-50%, 10px)" }, { opacity: 1, transform: "translate(-50%, 0)" }], { duration: 180, easing: "ease-out" }); clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), ms); }
  async function copy(text, done) { try { await navigator.clipboard.writeText(text); toast(done); } catch (e) { const a = document.createElement("textarea"); a.value = text; document.body.appendChild(a); a.select(); const ok = document.execCommand("copy"); a.remove(); toast(ok ? done : "Copying isn't allowed here. Select the text and press Ctrl+C."); } }

  // ================================================================ windows over the page
  function sheet(html, cls = "") {
    const v = document.createElement("div"); v.className = "veil"; v.innerHTML = `<div class="sheet ${cls}" role="dialog" aria-modal="true">${html}</div>`; document.body.appendChild(v); const was = document.activeElement;
    const close = () => { if (!v.isConnected) return; removeEventListener("keydown", key, true); v.remove(); if (was && was.isConnected) was.focus(); if (v.onclosed) v.onclosed(); }, key = e => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
    v.addEventListener("pointerdown", e => { if (e.target === v) close(); }); v.addEventListener("click", e => { if (e.target.closest("[data-close]")) close(); }); addEventListener("keydown", key, true);
    v._close = close; const f = v.querySelector("[autofocus], .btn.gold, button"); if (f) f.focus({ preventScroll: true }); return { el: v, box: v.firstChild, close };
  }
  const ask = (title, text, yes, no = "Cancel") => new Promise(r => { const s = sheet(`<h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ""}<div class="row end"><button class="btn" data-close>${esc(no)}</button><button class="btn gold" data-yes>${esc(yes)}</button></div>`, "small"); s.el.onclosed = () => r(false); s.box.querySelector("[data-yes]").onclick = () => { s.el.onclosed = null; s.close(); r(true); }; });

  // ================================================================ where we are
  let INFO = { where: "site", variants: [], engines: {}, link: null };
  const name = id => GU.of(id).name;
  /** The page is about to change: a 3D board gives its memory back. */
  function noBoard() { const e = $("#bd"); if (e && e._board) e._board.solid(null); }
  function open(next) { noBoard(); if (screen && screen.close) screen.close(); screen = null; $("#topMid").innerHTML = ""; $$(".veil").forEach(v => v.remove()); document.body.classList.remove("blind", "playing"); document.documentElement.style.setProperty("--hue", "#F3C969"); next(); dress(); }
  function go(url, replace) { history[replace ? "replaceState" : "pushState"](null, "", url); route(); }
  function route() {
    const q = new URLSearchParams(location.search), room = (q.get("room") || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    // links that choose in the lobby what a click would: /play?friend, /play?lobby, and which game: &v=spell (features/playlink.js, site/after.js)
    const v = q.get("v"); if (q.has("lobby") && S.lobby) L.mode = "hall"; else if (q.has("friend")) L.mode = "friend"; else if (q.has("bot")) L.mode = "bot"; if (v && (E.VARS[v] || v === "solo" || CARDS[v]) && offered(v)) L.variant = v;
    if (q.has("lobby") || q.has("friend") || q.has("bot") || v) history.replaceState(null, "", "/play");
    if (room) open(() => arrive(room)); else if (q.has("saved")) open(() => saved(q.get("saved"))); else if (q.has("solo")) open(solo); else if (q.has("analyse")) open(() => analysis({ variant: E.VARS[q.get("analyse")] || CARDS[q.get("analyse")] ? q.get("analyse") : "standard", start: q.get("fen") || undefined })); else if (q.has("people")) open(people); else open(lobby);
    HALL.at(room ? "game" : ["saved", "solo", "people"].find(k => q.has(k)) || (q.has("analyse") ? "analysis" : "lobby"));
  }
  addEventListener("popstate", route);
  document.addEventListener("click", e => { const a = e.target.closest("a[href^='/play']"); if (!a || e.ctrlKey || e.metaKey || e.shiftKey || a.target) return; e.preventDefault(); const t = a.getAttribute("href"); if (screen && screen.leave) screen.leave().then(ok => ok && go(t)); else go(t); });
  addEventListener("keydown", e => { if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) || e.ctrlKey || e.metaKey || $(".veil")) return; if ($("#bd") && e.key === "d") return solidFlip(); if ($("#bd") && e.key === "v") return solidTurn(); if (screen && screen.key) screen.key(e); });

  // ---------------------------------------------------------------- a small board that shows a variant's special rule, over and over
  function demo(host, id) {
    if (CARDS[id]) return SP.demo(host, PB, E, id);
    const g = GU.of(id), d = g.demo, bd = new PB.Board(host, { demo: true }), mv = d.moves.split(" "); bd.speed = 320; let p, k, T = 0, round = 0;
    const draw = (animate, blast) => { const v = p.view(); if (d.eyes) { const see = p.visible(0), o = !!p.over(); v.rows = v.rows.map((r, y) => r.map((c, x) => (o || see.has("abcdefgh"[x] + (8 - y)) ? c : "?"))); if (!o && v.last && p.turn === 0) v.last = v.last.map(s => (see.has(s) ? s : null)); } v.hill = !!p.v.hill; v.race = !!p.v.racing; bd.show(v, { animate, blast }); };
    const tick = () => {
      if (!host.isConnected) return; if (document.hidden) { T = setTimeout(tick, 800); return; }
      if (k === 0) { p = E.start(id, d.fen || undefined); draw(false); host.classList.toggle("ghosts", !!d.hide && round % 2 === 1); }
      if (k >= mv.length) { k = 0; round++; T = setTimeout(tick, 1900); return; }
      T = setTimeout(() => { if (!host.isConnected) return; const u = mv[k++], san = p.san(u); p.play(u); const boom = p.v.atomic && /x/.test(san); draw(true, boom ? u.slice(2, 4) : null); if (boom) { const s = bd.spot(u.slice(2, 4)); fx.blast(s[0], s[1], s[2], 0.26); } T = setTimeout(tick, k >= mv.length ? 300 : 150); }, k ? 950 : 1100);
    };
    k = 0; tick(); return { stop: () => clearTimeout(T) };
  }

  // ================================================================ who is online (hall.js), for the owner of the site
  function people() { screen = { people: true }; document.title = "Online | Tabula Play"; app.onclick = null; app.innerHTML = '<div class="people" id="people"></div>'; }

  // ================================================================ the lobby
  const L = { mode: "bot", variant: "standard", tc: "5+3", color: "r", level: 3, ...store.get("lobby", {}) };
  const TCS = ["1+0", "3+2", "5+3", "10+5", "15+10", "30+0", "none"];
  let bench = [];                                          // small boards on the page, to stop when it goes
  function lobby() {
    screen = { lobby: true, close: () => { bench.forEach(b => b.stop()); bench = []; } }; if (!(E.VARS[L.variant] || L.variant === "solo" || CARDS[L.variant]) || !offered(L.variant)) L.variant = "standard"; L.level = Math.max(1, Math.min(8, +L.level || 3));
    const MODES = [["bot", "Against a bot", "Eight strengths", I.bot], ["hall", "Public lobby", "Play someone online", I.globe], ["friend", "With a friend", "On any network", I.friend], ["local", "Two players here", "One screen", I.two], ["analyse", "Analysis", "Any variant", I.lens]].filter(([k]) => (k !== "hall" || S.lobby) && (INFO.where !== "guest" || k === "hall" || k === "analyse"));      // (through a friend's link: only what works there)
    if (!MODES.some(m => m[0] === L.mode)) L.mode = MODES[0][0];
    // (the shelf of card games: Spellbook stands two rows high, four games beside it, and those that are left share the last row)
    const spans = ids => { const big = ids[0] === "deck", n = ids.length - (big ? 1 : 0), beside = big ? Math.min(4, n) : 0, rows = beside > 2 ? 2 : 1, out = big ? [[n ? 6 : 12, rows, 2]] : []; for (let i = 0; i < beside; i++) out.push([beside === 1 || (beside === 3 && i === 2) ? 6 : 3, 1, 1]); for (let i = beside; i < n; i += 4) { const k = Math.min(4, n - i); for (let j = 0; j < k; j++) out.push([12 / k, 1, 1]); } if (n % 2) out[out.length - 1][2] = 2; return out; };
    const tile = (id, i, ids) => { const x = GU.of(id), at = CARDS[id] ? spans(ids)[i] : null; return `<button class="card ${id === "deck" ? `feature ${at[1] === 2 ? "tall" : ""}` : ""}" data-v="${id}" style="--hue:${x.hue}${at ? `;--sp:${at[0]};--s2:${at[2]}` : ""}"><span class="em">${x.emblem}</span><span class="ct"><b>${x.name}${x.isNew ? '<i class="new">New</i>' : ""}</b><small>${x.line}</small></span>${id === "deck" ? DK.hand() : ""}</button>`; };
    app.innerHTML = `<div class="lobby">
      <nav class="modes" aria-label="How to play">${MODES.map(([k, n, s, i]) => `<button class="mode" data-mode="${k}">${i}<span><b>${n}</b><small>${s}</small></span></button>`).join("")}</nav>
      <div class="hall"><div class="left"><section class="mine" id="mine" hidden></section><div id="hallHost"></div><div class="shelves">${GU.SHELVES.map(([k, n, ids]) => [k, n, ids.filter(offered)]).filter(s => s[2].length).map(([k, n, ids]) => `<section class="shelf ${k}" aria-label="${n}"><h2>${n}</h2><div class="grid">${ids.map(tile).join("")}</div></section>`).join("")}</div></div>
      <aside class="stagecard" id="stage"></aside></div><div class="dock away" id="dock"></div></div>`;
    const pick = () => {
      const g = GU.of(L.variant), duel = CARDS[L.variant] && L.mode === "local", app0 = L.variant === "spell" && INFO.where === "host", special = L.variant === "solo" || duel, m = special ? "" : L.mode; document.documentElement.style.setProperty("--hue", g.hue); $$(".mode[data-mode]").forEach(b => b.classList.toggle("on", b.dataset.mode === L.mode && !special)); $$(".card").forEach(b => { const on = b.dataset.v === L.variant; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
      bench.forEach(b => b.stop()); bench = []; const hh = $("#hallHost"), inHall = L.mode === "hall"; if (inHall !== !!hh.firstChild) hh.innerHTML = inHall ? HALL.box : "";
      $("#stage").innerHTML = `<span class="mark" aria-hidden="true">${g.emblem}</span><div class="show"><div class="demo"></div><div class="about"><h1>${g.name}</h1><p class="win"><b>To win</b>${esc(g.win)}</p></div></div>
        <div class="setup">
          ${m && m !== "analyse" ? DK.stage(L.variant) : ""}${L.variant === "drawback" && m && m !== "analyse" ? DB.stage(L) : ""}
          ${m === "analyse" || special ? "" : `<div class="opt"><span>Clock</span><div class="chips" data-opt="tc">${TCS.map(t => `<button class="chip" data-val="${t}">${t === "none" ? "None" : t}</button>`).join("")}</div></div>`}
          ${m === "bot" || m === "friend" || m === "hall" ? `<div class="opt"><span>You play</span><div class="chips colours" data-opt="color">${[["w", "White", I.white], ["r", "Random", I.random], ["b", "Black", I.black]].map(([k, n, i]) => `<button class="chip" data-val="${k}">${i}${n}</button>`).join("")}</div></div>` : ""}
          ${m === "bot" ? `<div class="opt"><span>Strength <b id="lvName">${GU.LEVELS[L.level]}</b></span><input type="range" min="1" max="8" step="1" value="${L.level}" id="level" aria-label="Bot strength"></div>` : ""}
          ${m === "friend" || m === "hall" ? `<div class="opt"><span>Your name</span><input class="field" id="nameIn" maxlength="20" value="${esc(S.name)}" placeholder="How ${m === "hall" ? "others see" : "your friend sees"} you" autocomplete="nickname"></div>${m === "hall" ? '<p class="fine" id="hallFine">The owner of this page can see who is online, watch games, and take moves back in their own games.</p>' : '<div id="linkState"></div>'}` : ""}
          ${duel ? `<p class="fine">${g.name} needs two screens: on one, you would see each other's cards.</p>` : app0 && m === "bot" ? '<p class="fine">There is also the <a href="/#spell">card duel</a> in the main app, with ultimates and a collection.</p>' : ""}
          <details class="how" ${known().includes(L.variant) ? "" : "open"}><summary>How it plays</summary><ul class="rules">${g.rules.map(r => `<li>${esc(r)}</li>`).join("")}</ul><h3>Tips</h3><ul class="rules">${g.tips.map(r => `<li>${esc(r)}</li>`).join("")}</ul></details>
          <div class="startrow"><button class="btn gold wide big" id="start" ${m === "hall" ? "data-hall=1" : ""}>${special ? (L.variant === "solo" ? "Solve puzzles" : MODES.some(k => k[0] === "friend") ? "Play with a friend" : "To the public lobby") : m === "hall" ? "Post a request" : m === "friend" ? "Create the game" : m === "analyse" ? "Open the board" : "Play"}</button></div>
        </div>`;
      $$("[data-opt]").forEach(c => $$(".chip", c).forEach(b => b.classList.toggle("on", b.dataset.val === String(L[c.dataset.opt])))); bench.push(L.variant === "solo" ? window.PlaySolo.demo($("#stage .demo"), PB) : demo($("#stage .demo"), L.variant)); store.set("lobby", L);
      const lv = $("#level"); if (lv) lv.oninput = () => { L.level = +lv.value; $("#lvName").textContent = GU.LEVELS[L.level]; store.set("lobby", L); dock(g); }; const ni = $("#nameIn"); if (ni) ni.onchange = () => { S.name = ni.value.trim(); save(); HALL.changed(); };
      $("#start").onclick = begin; if (m === "friend") linkState(); if (HALL_ON) HALL.at("lobby"); dock(g);
    };
    app.onclick = e => { const m = e.target.closest("[data-mode]"), v = e.target.closest(".card"), c = e.target.closest("[data-opt] .chip"); const hw = e.target.closest("[data-heavy] [data-w]"); if (hw) { L.weights = DB.pair(DB.weights(L), +hw.parentNode.dataset.heavy, hw.dataset.w); $(".bn-stage").outerHTML = DB.stage(L); store.set("lobby", L); snd("move"); } else if (e.target.closest("[data-deck]")) DK.open(null, () => { if (screen && screen.lobby) pick(); }, L.variant); else if (m) { L.mode = m.dataset.mode; pick(); snd("move"); } else if (v && v.dataset.v === "any") surprise(); else if (v) { L.variant = v.dataset.v; withSomeone(); pick(); snd("move"); } else if (c) { L[c.parentNode.dataset.opt] = c.dataset.val; $$(".chip", c.parentNode).forEach(b => b.classList.toggle("on", b === c)); store.set("lobby", L); dock(GU.of(L.variant)); } };
    /** On a phone the panel is far below the games: a bar at the bottom says what is chosen and starts it (its first part leads to the panel). */
    let seeing = null; const dock = g => {
      const d = $("#dock"), go = $("#start"), lines = [(MODES.find(m => m[0] === L.mode) || [])[1], L.mode === "analyse" || L.variant === "solo" ? "" : L.tc === "none" ? "no clock" : L.tc, L.mode === "bot" && L.variant !== "solo" ? GU.LEVELS[L.level] : ""].filter(Boolean); if (seeing) seeing.disconnect();
      d.innerHTML = `<button class="what" data-dock="more" title="Clock, colour and rules"><span class="em">${g.emblem}</span><span><b>${g.name}</b><small>${L.variant === "solo" ? g.line : lines.join(", ")}</small></span><svg class="more" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button><button class="btn gold big" data-dock="go">${go.textContent}</button>`;
      d.onclick = e => { const b = e.target.closest("[data-dock]"); if (!b) return; if (b.dataset.dock === "go") go.click(); else $("#stage").scrollIntoView({ behavior: S.calm ? "auto" : "smooth", block: "start" }); };
      seeing = new IntersectionObserver(es => d.classList.toggle("away", es[es.length - 1].isIntersecting), { threshold: 0.4 }); seeing.observe(go);
    };
    // the dice run over the cards and stop on one
    const surprise = () => { const all = [...Object.keys(GU.NAMES).filter(offered), ...Object.keys(CARDS).filter(k => S[CARDS[k]] && L.mode !== "local")].filter(k => k !== L.variant), end = all[Math.random() * all.length | 0], n = S.calm ? 0 : 9; let k = 0; const roll = () => { if (!$("#stage")) return; $$(".card.roll").forEach(c => c.classList.remove("roll")); if (k >= n) { L.variant = end; pick(); snd("start"); return; } $(`.card[data-v="${all[Math.random() * all.length | 0]}"]`).classList.add("roll"); snd("move"); k++; setTimeout(roll, 45 + k * k * 2.6); }; roll(); };
    pick(); myGames();
  }
  /** Whether friends can reach this computer now, with the way to close it again (only where Tabula itself runs). */
  async function linkState(stop) {
    if (INFO.where !== "host") return; try { INFO.link = await (await fetch(`/play/link/${stop ? "stop" : "status"}`, { method: "POST" })).json(); } catch (e) { return; }
    const box = $("#linkState"); if (!box) return; box.innerHTML = INFO.link.url ? '<p class="onair"><i></i><span>You are online. Links you sent work until Tabula closes.</span><button class="quiet">Go offline</button></p>' : ""; const b = box.querySelector("button"); if (b) b.onclick = () => { b.disabled = true; linkState(true).then(() => toast("Offline. Old links no longer work.")); };
  }
  /** A game with spell cards can't be played by two on one screen: then with a friend and a link. */
  function withSomeone() { if (CARDS[L.variant] && L.mode === "local") L.mode = INFO.where === "guest" ? "hall" : "friend"; }
  /** The games you have started before: their rules stay folded. */
  const known = () => store.get("known", []);
  async function begin() {
    if (!known().includes(L.variant)) store.set("known", [...known(), L.variant].slice(-40));
    const b = $("#start"); if (L.variant === "solo") { go("/play?solo"); return; } if (CARDS[L.variant] && L.mode === "local") { withSomeone(); go("/play", true); return; } if (L.mode === "analyse") { go(`/play?analyse=${L.variant}`); return; } const n = $("#nameIn"); if (n) { S.name = n.value.trim(); save(); } if (L.mode === "hall") { HALL.post({ variant: L.variant, clock: L.tc, color: L.color, ...(L.variant === "drawback" ? { weights: DB.weights(L) } : {}) }); return; } b.disabled = true;
    const [m, i] = L.tc === "none" ? [0, 0] : L.tc.split("+").map(Number);
    try { const r = await fetch("/play/room", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: L.mode, variant: L.variant, tc: [m * 60, i], color: L.variant === "drawback" && L.mode === "local" ? "w" : L.color, ...(L.variant === "drawback" ? { weights: DB.weights(L) } : {}), name: L.mode === "local" ? "" : S.name, level: L.level, me: HALL.me }) }), j = await r.json(); if (!r.ok) throw new Error(j.error); keepRoom(j.code, j.token, L.variant, L.mode); go(`/play?room=${j.code}`); }
    catch (e) { toast(e.message && !/fetch|JSON/i.test(e.message) ? e.message : INFO.where === "site" ? "The server didn't answer. Check your connection and try again." : "The server didn't answer. Is Tabula still running?"); b.disabled = false; }
  }
  // games you can go back to (their seats are remembered in this browser)
  const rooms = () => store.get("rooms", []);
  function keepRoom(code, token, v, mode) { store.set("rooms", [{ code, token, v, mode, t: Date.now() }, ...rooms().filter(r => r.code !== code)].slice(0, 12)); }
  async function myGames() {
    const box = $("#mine"), list = await Promise.all(rooms().slice(0, 8).map(async r => { try { const x = await fetch(`/play/peek/${r.code}`); return x.ok ? { ...r, ...(await x.json()) } : (x.status === 404 ? { gone: r.code } : null); } catch (e) { return null; } }));
    const gone = list.filter(x => x && x.gone).map(x => x.gone); if (gone.length) store.set("rooms", rooms().filter(r => !gone.includes(r.code))); const live = list.filter(x => x && !x.gone && !x.over && (x.ply > 0 || x.mode === "friend")); if (!box || !box.isConnected || !live.length) return;
    box.hidden = false; box.innerHTML = `<h2>Go on with</h2><div>${live.map(r => { const g = GU.of(r.variant); return `<a class="goon" href="/play?room=${r.code}" style="--hue:${g.hue}"><span class="em">${g.emblem}</span><span><b>${g.name}</b><small>${r.mode === "friend" ? (r.free ? "Waiting for your friend" : `${esc(r.players.w)} and ${esc(r.players.b)}`) : r.mode === "bot" ? "Bot" : "Two players"}${r.ply ? `, move ${Math.floor(r.ply / 2) + 1}` : ""}</small></span></a>`; }).join("")}</div>`;
  }

  // ================================================================ arriving at a game: your own seat, or an invitation
  async function arrive(code) {
    const h = location.hash.match(/t=([^&]+)/); if (h) { keepRoom(code, decodeURIComponent(h[1]), null, null); history.replaceState(null, "", location.pathname + location.search); }
    const mine = rooms().find(r => r.code === code); if (mine) { game(code, mine.token); return; }
    app.innerHTML = '<div class="wait"><i></i></div>'; let r = null, status = 0; try { const x = await fetch(`/play/peek/${code}`); status = x.status; if (x.ok) r = await x.json(); } catch (e) { /* below */ }
    if (new URLSearchParams(location.search).get("room")?.toUpperCase() !== code) return;
    if (!r) { app.innerHTML = `<div class="lost"><h1>${status === 404 ? "This game is closed" : "No answer"}</h1><p>${status === 404 ? "The room doesn't exist any more. Ask your friend for a new link." : INFO.where === "site" ? "This site isn't reachable right now. Check your connection." : "The computer that runs this game isn't reachable right now. Ask your friend whether it is still on."}</p><button class="btn gold big" onclick="location.reload()">Try again</button></div>`; return; }
    if (!r.free) { game(code, null); return; }
    const g = GU.of(r.variant), tc = r.tc ? `${Math.round(r.tc[0] / 60 * 10) / 10} minutes${r.tc[1] ? ` and ${r.tc[1]} seconds a move` : ""}` : "No clock"; document.documentElement.style.setProperty("--hue", g.hue); screen = { close: () => { bench.forEach(b => b.stop()); bench = []; } };
    app.innerHTML = `<div class="invited"><div class="demo"></div><div><p class="from"><b>${esc(r.host)}</b> invites you to play</p><h1>${g.name}</h1><p class="win"><b>To win</b>${esc(g.win)}</p><ul class="rules">${g.rules.map(x => `<li>${esc(x)}</li>`).join("")}</ul><p class="tc">${tc}${r.weights ? `<br>Handicap: ${DB.said(r.weights, true)}` : ""}</p><div class="joinrow"><input class="field" id="jn" maxlength="20" value="${esc(S.name)}" placeholder="Your name" autocomplete="nickname"><button class="btn gold big" id="join">Join the game</button></div></div></div>`;
    bench.push(demo($(".invited .demo"), r.variant)); const join = () => { S.name = $("#jn").value.trim(); save(); open(() => game(code, null)); }; $("#join").onclick = join; $("#jn").onkeydown = e => { if (e.key === "Enter") join(); }; $("#jn").focus();
  }

  // ================================================================ a game
  let G = null;
  function table(cls = "") {
    noBoard();
    app.innerHTML = `<div class="table ${cls}"><div class="evalbar" id="bar" hidden><i></i><b></b></div><div class="frame"><div id="bd"></div><div id="over"></div></div><aside class="side" id="side"></aside></div>`; document.body.classList.add("playing");
    const bd = new PB.Board($("#bd")); bd.speed = S.speed; return bd;
  }
  function game(code, token) {
    const bd = table(); G = screen = { v: null, code, token, bd, st: null, views: [], pos: null, ply: null, tab: "moves", tries: 0, rtt: null, at: 0, closed: false,
      close() { this.closed = true; clearInterval(this.beat); clearTimeout(this.retry); if (this.ws) this.ws.close(); if (this.bot) this.bot.terminate(); if (this.cards) this.cards.terminate(); DK.close(); if (this.ana) this.ana.close(); if (this.hintJob) this.hintJob.stop(); G = null; app.onclick = null; }, blind() { return this.v === "blindfold" && this.st && !this.st.result && !this.ana; },
      key: gameKey, leave: async () => { const s = G && G.st; if (!s || G.closed || s.result || s.mode !== "friend" || !s.players.w.joined || !s.players.b.joined || s.you === "spectator") return true; return ask("Leave the game?", "Your clock keeps running. You can come back from the Play page.", "Leave", "Stay"); } };
    bd.on.move = userMove; bd.on.pre = u => (G.pre = u); bd.on.hand = handSel; bd.on.no = why; bd.on.touch = () => { if (G.ply != null) live(); };
    $("#side").innerHTML = '<div class="wait"><i></i></div>'; app.onclick = gameClick; G.beat = setInterval(() => { if (G && G.ws && G.ws.readyState === 1) G.ws.send(JSON.stringify({ type: "ping", t: Math.round(performance.now()) })); }, 15000); connect();
  }
  const handSel = l => $$("#side .seat.me [data-drop]").forEach(b => b.classList.toggle("sel", b.dataset.drop === l));
  function connect() {
    const g = G; if (!g || g.closed) return; const ws = g.ws = new WebSocket(`${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/play/ws/${encodeURIComponent(g.code)}`);
    ws.onopen = () => { g.tries = 0; net(""); ws.send(JSON.stringify({ type: "hello", token: g.token, name: S.name, me: HALL.me, ...ACC.hello() })); ws.send(JSON.stringify({ type: "ping", t: Math.round(performance.now()) })); };
    ws.onmessage = e => { if (g.closed) return; let m; try { m = JSON.parse(e.data); } catch (x) { return; }
      if (m.type === "pong") { g.rtt = Math.max(0, Math.round(performance.now() - m.t)); }
      else if (m.type === "seat") { if (m.token) { g.token = m.token; } g.seat = m.seat; }
      else if (m.type === "gone") { g.closed = true; store.set("rooms", rooms().filter(r => r.code !== g.code)); document.body.classList.remove("playing"); app.innerHTML = `<div class="lost"><h1>This game is closed</h1><p>${esc(m.text)}</p><a class="btn gold big" href="/play">Back to Play</a></div>`; }
      else if (m.type === "aim") SP.aim(m); else if (m.type === "story") { if (g.onstory) g.onstory(m); }
      else if (m.type === "error") { g.pending = null; if (!SP.refused(m.text)) toast(m.text); snd("no"); if (g.st) paint(false); }
      else if (m.type === "state") onState(m); };
    ws.onclose = () => { if (g.closed || g.ws !== ws) return; g.tries++; net(g.tries > 1 ? "Connection lost. Trying again" : ""); g.retry = setTimeout(connect, Math.min(6000, 400 * g.tries)); };
  }
  const send = o => { if (G && G.ws && G.ws.readyState === 1) { G.ws.send(JSON.stringify(o)); return true; } toast("Not connected right now."); return false; };
  function net(t) { let n = $("#net"); if (!t) { if (n) n.remove(); return; } if (!n) { n = document.createElement("div"); n.id = "net"; document.body.appendChild(n); } n.textContent = t; }

  // ---------------------------------------------------------------- the referee has spoken
  const mineTo = st => !st.result && st.ready && (st.you === st.turn || st.you === "both") && st.legal.length > 0;
  function onState(st) {
    const old = G.st, first = !old, fresh = first || old.game !== st.game; G.st = st; G.at = performance.now(); if (G.token) keepRoom(G.code, G.token, st.variant, st.mode);
    if (G.v !== st.variant) { G.v = st.variant; const g = GU.of(st.variant); document.documentElement.style.setProperty("--hue", g.hue); document.title = `${g.name} | Tabula Play`; $("#topMid").innerHTML = `<span class="em">${g.emblem}</span><b>${g.name}</b>`; const v = E.VARS[st.variant] || {}; G.bd.look.sideways = !!v.side; G.bd.look.eatsOwn = !!v.own; }
    if (fresh) { G.views = []; G.pos = null; G.pre = null; G.ply = null; G.low = false; G.thinkKey = null; if (G.tab === "detective") G.tab = "moves"; G.bd.setPre(null); G.bd.turnTo(st.you === "b" && st.variant !== "racing"); $$(".veil").forEach(v => v.remove()); if (G.ana) closeReview(false); if (!first) snd("start"); }
    if (st.spell) SP.before(old, st); if (st.spell && st.spell.waits) DK.sync(st);
    positions(st);
    const grew = !fresh && st.ply > old.ply, undone = !fresh && st.backs && old.backs && st.backs.n > old.backs.n, back = !fresh && (st.ply < old.ply || undone), mine = G.pending && st.moves[st.ply - 1] === G.pending; G.pending = null;
    if (back) { G.thinkKey = null; G.ply = null; G.pre = null; G.bd.setPre(null); const by = undone ? st.backs.by : null; toast(!by || by === st.you ? "Move taken back." : `${st.players[by].name} (host) took a move back.`, by && by !== st.you ? 3200 : undefined); if (by && by !== st.you) snd("chat"); if (old.result && !st.result) { $$(".veil").forEach(v => (v._close ? v._close() : v.remove())); if (G.ana) closeReview(false); } }
    if (grew && !mine && !G.ana) { const san = st.sans[st.ply - 1]; if (G.ply == null) { paint(true, true); played(san === "?" ? "" : san, liveView(), G.bd); if (st.duck) quack(st); } }
    else if (!G.ana) paint(!first && !fresh && !mine);
    if (st.mode === "local" && !G.ana && (S.turnBoard || st.variant === "fog") && st.variant !== "racing" && !st.result) { G.bd.turnTo(st.turn === "b"); if (st.variant === "fog" && (grew || (first && st.ply))) curtain(st); }
    side(first || fresh || !old || old.ready !== st.ready || !!old.result !== !!st.result);
    if (old && !fresh) {
      const joined = ["w", "b"].some(c => st.players[c].joined && !old.players[c].joined); if (joined) { snd("start"); toast(`${st.players[st.you === "w" ? "b" : "w"].name} is here. ${!((st.spell || st.secret || {}).waits || []).length ? "Good luck!" : st.variant === "curse" ? "Hide your first curse!" : st.variant === "draft" ? "The draft begins!" : st.secret ? "Choose your drawback!" : `Choose your ${DK.bookOf(st.variant).many}!`}`); }
      const a = st.chat[st.chat.length - 1], b = old.chat[old.chat.length - 1]; if (a && (!b || a.n !== b.n) && a.seat && a.seat !== st.you) { snd("chat"); if (G.tab !== "chat") { G.unread = true; toast(`${a.who}: ${a.text}`); side(false); } }
      if (st.offer && (!old.offer || old.offer.kind !== st.offer.kind) && st.offer.by !== st.you) snd("chat");
      if (wanted(st) && !wanted(old)) { snd("chat"); const b = $('.sheet [data-r="rematch"]'); if (b) { b.textContent = "Accept the rematch"; b.classList.add("hot"); } toast(`${st.players[st.you === "w" ? "b" : "w"].name} wants a rematch.`); }
    }
    if (st.result && (first ? !st.ply || true : !old.result || fresh)) { if (!first) setTimeout(() => G && G.st.game === st.game && G.st.result && result(G.st), st.variant === "atomic" || (st.spell && SP.stepped()) ? 900 : 550); }
    if (st.spell && !G.ana) SP.after(st);
    if (st.secret && st.result && old && !fresh) { const n = $(".veil #bnNext"); if (n && old.players.w.weight + old.players.b.weight !== st.players.w.weight + st.players.b.weight) { n.outerHTML = DB.handi(st); if (!st.players[st.you === "both" ? "w" : st.you]?.host) toast("The handicap for the next game has changed."); } }
    if (st.think) (st.spell ? cardBot : bot)(st); if (G.pre && mineTo(st)) { const u = G.pre; G.pre = null; G.bd.setPre(null); const ok = st.legal.includes(u) ? u : st.legal.includes(u + "q") ? u + "q" : null; if (ok) setTimeout(() => G && G.st === st && userMove(ok), 40); }
    dress();
  }
  /** Every position of the game so far, by our own rules (in fog: only what we were shown). */
  function positions(st) {
    const fog = st.fogged, now = { rows: st.rows, last: st.last, check: st.check, turn: st.turn, duck: st.duck, pockets: st.pockets, checks: st.checks };
    if (fog) { G.pos = null; G.views.length = Math.min(G.views.length, st.ply); G.views[st.ply] = now; return; }
    if (st.spell) {                                        // (a card, a second move or a mine: the position to go on from after that move)
      const key = `${st.game}:${st.ply}:${st.jumps.map(j => j.join()).join()}`; if (G.replayed === key && G.pos) return; const jump = new Map(st.jumps); let p = null; G.views = []; G.pos = null;
      try { for (let i = 0; i <= st.ply; i++) { if (!i) p = E.start("standard"); else p.play(st.moves[i - 1]); if (jump.has(i)) p = E.start("standard", jump.get(i)); const v = p.view(); if (i) v.last = [st.moves[i - 1].slice(0, 2), st.moves[i - 1].slice(2, 4)]; G.views[i] = v; } G.pos = p; G.replayed = key; } catch (e) { console.warn("rules differ:", e.message); }
      G.views[st.ply] = now; return;
    }
    try {
      let p = G.pos; const same = p && G.from === (st.start || "") && p.played.length <= st.ply && p.played.every((u, i) => u === st.moves[i]); if (!same) { p = E.start(st.variant, st.start || undefined); G.views = [p.view()]; G.from = st.start || ""; }
      for (let i = p.played.length; i < st.ply; i++) { p.play(st.moves[i]); G.views[i + 1] = p.view(); } G.views.length = st.ply + 1; G.pos = p;
    } catch (e) { console.warn("rules differ:", e.message); G.pos = null; G.views[st.ply] = now; }
  }
  function liveView() { return G.views[G.st.ply] || G.st; }
  const extra = v => ({ ...v, hill: G.v === "koth", race: G.v === "racing", marks: CARDS[G.v] && G.st.spell && G.ply == null ? SP.marks(G.st, !G.pending) : null });
  function paint(animate, forward, boom) {                 // boom: the square of a mine that goes off now
    const st = G.st, bd = G.bd, at = G.ply == null ? st.ply : G.ply, land = st.spell && G.ply == null ? SP.stepped() : null, v = extra(land || G.views[at] || liveView()), san = st.sans[at - 1] || "";
    bd.endDuck(); bd.label(null); bd.arrows([]); bd.show(v, { animate, blast: boom || (forward && G.v === "atomic" && /x/.test(san) && v.last ? v.last[1] : null), wait: boom ? 0 : 0.8 });
    bd.barred = null; if (st.secret && S.barred && G.ply == null && mineTo(st) && G.pos && G.pos.played.length === st.ply) { const n = new Map(); for (const u of G.pos.barred()) { const f = u.slice(0, 2), t = u.slice(2, 4), l = n.get(f) || n.set(f, []).get(f); if (!l.includes(t)) l.push(t); } bd.barred = n; }
    const me = st.you === "both" ? st.turn : st.you; if (land || G.ply != null || st.result || !["w", "b"].includes(me)) bd.allow("none"); else if (mineTo(st)) bd.allow("move", st.legal, me); else if (S.premove && st.ready && st.you !== "both" && G.v !== "duck") bd.allow("pre", [], me); else bd.allow("none");
  }
  function live() { clearTimeout(G.later); G.ply = null; paint(true); moves(); }
  /** A mine has just gone off: the board without the piece it took (`sq`), or only without the mine. `again`: a curse has changed the piece there. */
  function sprung(sq, again) { if (!G || !G.st || G.ana || G.ply != null) return; if (again && !G.pending) { paint(true); return; } if (sq && !G.pending) paint(true, false, sq); else { G.bd.view = extra(G.bd.view); G.bd.lights(); } if (sq) quake(G.bd, 0); }
  function browse(k) { const n = G.st.ply, at = G.ply == null ? n : G.ply; let to = k === "first" ? 0 : k === "last" ? n : at + k; to = Math.max(0, Math.min(n, to)); while (to > 0 && to < n && !G.views[to]) to += k === 1 || k === "last" ? 1 : -1; if (to === at) return; const fwd = to === at + 1, mine = fwd && G.st.spell ? SP.took(G.st, to) : null; G.ply = to === n ? null : to; clearTimeout(G.later); if (mine) { const g = G; G.bd.arrows([]); G.bd.show({ ...mine.view, marks: [] }); G.bd.allow("none"); G.later = setTimeout(() => { if (G !== g || (G.ply == null ? G.st.ply : G.ply) !== to) return; const p = G.bd.spot(mine.sq); paint(true, false, mine.sq); snd("boom"); fx.blast(p[0], p[1], p[2] * 0.7, 0); }, 260); } else paint(true, fwd); if (fwd) played(G.st.sans[to - 1] === "?" ? "" : G.st.sans[to - 1], G.views[to] || liveView(), G.bd); moves(); }
  function why(kind, s, to) { if (G.st.secret) { const t = mineTo(G.st) ? DB.stuck(G.st, G.pos, s, to) : ""; if (t) { snd("no"); toast(t, 3200); } return; } const bound = kind === "stuck" && CARDS[G.v] && G.st.spell && mineTo(G.st) ? SP.stuck(s) : ""; if (bound) { snd("no"); toast(bound, 2400); return; } if (kind === "stuck" && CARDS[G.v] && G.st.spell && G.st.spell.rules.some(r => r.sq === s && r.kind === "frost" && r.side === G.st.you)) { snd("no"); toast("This piece is frozen for this turn.", 1500); return; } if (kind === "duck") { snd("no"); toast("The duck needs another empty square.", 1600); return; } const st = G.st; if (kind === "stuck" && mineTo(st)) { snd("no"); if (st.check) toast("Your king is in check.", 1500); else if (G.v === "giveaway" && st.legal.length && G.pos && G.pos.b[E.square(st.legal[0].slice(2, 4))]) toast("You must capture.", 1500); } }

  function userMove(u) {
    const st = G.st, bd = G.bd; if (!mineTo(st)) return;
    if (G.v === "duck" && !u.includes(",")) {               // the piece first, then the duck
      const p = G.pos, q = p.copy(), m = q.read(u + "," + p.duckSquares(u)[0]); if (m === null) { paint(false); return; } q.make(m & 0xFFFFF); const v = q.view(); v.duck = p.duck >= 0 ? E.name(p.duck) : null; v.last = [u.slice(0, 2), u.slice(2, 4)]; const san = p.san(u + "," + p.duckSquares(u)[0]).split("@")[0]; bd.show(extra(v)); played(san, v, bd);
      if (q.kings[p.turn ^ 1] < 0) { send({ type: "move", uci: `${u},${p.duckSquares(u)[0]}` }); G.pending = `${u},${p.duckSquares(u)[0]}`; return; }         // the king is gone: no need for the duck
      bd.placeDuck(u, p.duckSquares(u), s => { const full = `${u},${s}`; v.duck = s; bd.show(extra(v)); snd("duck"); G.pending = full; if (!send({ type: "move", uci: full, spent: spent() })) paint(false); hintLine(); }, () => { paint(true); hintLine(); }); hintLine(); return;
    }
    let v = null, san = ""; if (G.pos) { try { san = G.pos.san(u); v = G.pos.copy().play(u).view(); } catch (e) { v = null; } } else { const r = st.rows.map(x => x.slice()), [a, b] = PB.ends(u), at = s => [8 - +s[1], "abcdefgh".indexOf(s[0])]; if (a) { const [y, x] = at(a), [y2, x2] = at(b); san = r[y2][x2] ? "x" : ""; r[y2][x2] = u[4] ? r[y][x][0] + u[4].toUpperCase() : r[y][x]; r[y][x] = ""; v = { rows: r, last: [a, b], turn: st.turn === "w" ? "b" : "w" }; } }
    if (!send({ type: "move", uci: u, spent: spent() })) { paint(false); return; } G.pending = u; if (v) { bd.show(extra(v), { blast: G.v === "atomic" && /x/.test(san) ? v.last[1] : null }); bd.allow("none"); played(san, v, bd); }
    if (st.clock && st.clock.running) { const k = st.clock; k[k.running] = Math.max(0, k[k.running] - (performance.now() - G.at)); G.at = performance.now(); k.running = null; }
  }
  const spent = () => Math.round(performance.now() - G.at);
  function quack(st) { const s = G.bd.spot(st.duck); snd("duck"); fx.ring(s[0], s[1], "#FFD23F", s[2] * 0.7, 3, 0.1); }
  function hintLine() { let h = $("#say"); document.body.classList.toggle("ducking", !!(G && G.bd.stage && !G.bd.stage.spell)); if (G && G.bd.stage && !G.bd.stage.spell) { if (!h) { h = document.createElement("div"); h.id = "say"; $(".frame").appendChild(h); } h.innerHTML = 'Place the duck <button class="btn small" data-act="undoduck">Take the move back</button>'; } else if (h) h.remove(); }
  function curtain(st) { const o = $("#over"), who = st.players[st.turn].name; o.innerHTML = `<div class="curtain"><h2>${esc(who)}'s turn</h2><p>Hand over the screen, then uncover the board.</p><button class="btn gold big">Uncover the board</button></div>`; o.querySelector("button").onclick = () => (o.innerHTML = ""); }

  // ---------------------------------------------------------------- the panel beside the board
  const fmt = ms => { const s = Math.max(0, ms) / 1000; if (s < 10) return `0:0${Math.floor(s)}.${Math.floor(s * 10) % 10}`; const m = Math.floor(s / 60), r = String(Math.floor(s % 60)).padStart(2, "0"); return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}:${r}` : `${m}:${r}`; };
  const WORTH = { P: 1, N: 3, B: 3, R: 5, Q: 9, K: 0, F: 2, A: 2 };
  function lost() {                                        // what each side has lost, and who is ahead
    const st = G.st, n = { w: {}, b: {} }, add = (o, c, d) => { if (c && c !== "?") o[c[0]][c[1]] = (o[c[0]][c[1]] || 0) + d; }; if (st.pockets) return null; const cur = extra(G.views[G.ply == null ? st.ply : G.ply] || liveView());
    if (st.fogged) { const t = st.taken[st.you] || {}, me = st.you === "b" ? "w" : "b"; for (const k in t) n[me][k] = t[k]; return { n, ahead: 0 }; }
    if (!G.views[0]) return null; G.views[0].rows.flat().forEach(c => add(n, c, 1)); cur.rows.flat().forEach(c => add(n, c, -1)); if (G.ply == null && st.spell && st.spell.hexes) for (const h of st.spell.hexes) if (h.was && h.was !== "P") { add(n, h.side + h.was, -1); add(n, h.side + "P", 1); } let a = 0;     // (a knight that is a toad for a while hasn't been taken)
    cur.rows.flat().forEach(c => { if (c) a += (c[0] === "w" ? 1 : -1) * WORTH[c[1]]; }); return { n, ahead: G.v === "horde" ? 0 : a };
  }
  function seat(c, me) {
    const st = G.st, p = st.players[c], k = st.clock, o = c === "w" ? "b" : "w", t = lost(), v = G.views[G.ply == null ? st.ply : G.ply] || st, caps = t ? ["Q", "R", "B", "N", "A", "F", "P"].map(l => { const q = t.n[o][l] || 0; return q > 0 ? `<span>${(q > 3 ? [0] : Array(q).fill(0)).map(() => PB.man(o + l)).join("")}${q > 3 ? `<em>${q}</em>` : ""}</span>` : ""; }).join("") : "";
    const up = t && (c === "w" ? t.ahead : -t.ahead) > 0 ? `<em class="up">+${Math.abs(t.ahead)}</em>` : "", can = me && (st.you === c || st.you === "both"), hand = v.pockets ? `<div class="hand">${["P", "N", "B", "R", "Q"].map(l => { const q = v.pockets[c][l] || 0; return `<button data-drop="${l}" ${q ? "" : "disabled"} ${can ? "" : "tabindex='-1'"} aria-label="${l}, ${q} in hand">${PB.man(c + l)}${q > 1 ? `<b>${q}</b>` : ""}</button>`; }).join("")}</div>` : st.spell ? SP.hand(st, c) : st.secret ? DB.strip(st, c, G.pos) : "";
    const host = st.hosts && st.hosts.includes(c) ? '<em class="host" title="Runs this page and can take moves back. You are told when it happens.">Host</em>' : "", chk = v.checks ? `<span class="checks" title="Checks given">${[0, 1, 2].map(i => `<i class="${i < v.checks[c] ? "on" : ""}"></i>`).join("")}</span>` : "", score = st.mode !== "local" && (st.players.w.score || st.players.b.score) ? `<span class="score">${half(p.score)}</span>` : "";
    return `<div class="seat ${c} ${me ? "me" : ""} ${!st.result && st.turn === c && st.ready ? "turn" : ""}"><span class="av">${p.bot ? I.bot : ACC.face(p.photo, p.name)}${st.mode === "friend" && p.joined ? `<i class="${p.online ? "on" : ""}" title="${p.online ? "Connected" : "Away"}"></i>` : ""}</span><span class="who"><b>${esc(p.bot ? `Level ${st.level}` : p.name)}${host}${score}${chk}</b><small>${p.bot ? GU.LEVELS[st.level] : st.mode === "friend" && !p.joined ? "Not here yet" : st.mode === "friend" && !p.online ? "Away" : c === "w" ? "White" : "Black"}</small><span class="caps">${caps}${up}</span></span>${k ? `<span class="clock" data-clock="${c}">${fmt(k[c])}</span>` : ""}${hand}</div>`;
  }
  const half = x => (x % 1 ? (x > 1 ? Math.floor(x) : "") + "\u00bd" : String(x));
  function side(full) {
    const st = G.st, s = $("#side"), bot = G.bd.flipped ? "w" : "b", me = G.bd.flipped ? "b" : "w"; if (!s || G.ana) return;
    if (full || !$("#mid")) { s.innerHTML = `<div id="seatT"></div><div class="mid" id="mid"><div class="tabs">${[["moves", "Moves"], ...(st.mode === "friend" ? [["chat", "Chat"]] : []), ...(st.secret && (DB.watched(st) || st.secret.both) ? [["detective", st.secret.both ? "Drawbacks" : "Detective"]] : []), ["rules", "Rules"]].map(([k, n]) => `<button data-tab="${k}">${n}</button>`).join("")}</div><div class="pane" id="pane"></div><div id="offer"></div><div class="acts" id="acts"></div></div><div id="seatB"></div>`; G.shown = null; }
    $("#seatT").innerHTML = seat(bot, false); $("#seatB").innerHTML = seat(me, true); pane(); acts(); offer(); waiting(); tick(); $$("#side [data-tab]").forEach(b => { b.classList.toggle("on", b.dataset.tab === G.tab); b.classList.toggle("dot", b.dataset.tab === "chat" && !!G.unread); });
  }
  function pane() {
    const st = G.st, p = $("#pane"); if (!p) return; p.className = "pane " + G.tab;
    if (G.tab === "moves") { moves(); return; } if (G.tab === "detective" && !(st.secret && (DB.watched(st) || st.secret.both))) { G.tab = "moves"; p.className = "pane moves"; moves(); return; }
    if (G.tab === "detective") { const f = p.querySelector(".bn-file"), y = f ? f.scrollTop : 0; p.innerHTML = DB.detective(st); p.firstChild.scrollTop = y; G.shown = "detective"; return; }
    if (G.tab === "rules") { if (G.shown === "rules") return; const g = GU.of(G.v); p.innerHTML = `<p class="win"><b>To win</b>${esc(g.win)}</p><ul class="rules">${g.rules.map(r => `<li>${esc(r)}</li>`).join("")}</ul><h4>Tips</h4><ul class="rules">${g.tips.map(r => `<li>${esc(r)}</li>`).join("")}</ul>${st.spell ? SP.book(st.variant) : ""}`; G.shown = "rules"; return; }
    if (G.shown !== "chat") { p.innerHTML = `<div class="log" id="log"></div>${st.you === "spectator" ? "" : `<div class="quick">${["Good luck!", "Nice move", "Oops", "Good game"].map(q => `<button class="chip" data-say="${q}">${q}</button>`).join("")}</div><form id="chatf"><input class="field" id="chatIn" maxlength="160" placeholder="Write a message" autocomplete="off"><button class="btn" aria-label="Send">${I.next}</button></form>`}`; G.shown = "chat"; const f = $("#chatf"); if (f) f.onsubmit = e => { e.preventDefault(); const i = $("#chatIn"); if (i.value.trim()) send({ type: "chat", text: i.value }); i.value = ""; }; }
    const l = $("#log"); l.innerHTML = st.chat.map(c => (c.seat ? `<div class="${c.seat === st.you ? "me" : ""}"><b>${esc(c.who)}</b><span>${esc(c.text)}</span></div>` : `<p>${esc(c.text)}</p>`)).join("") || "<p>Say hello.</p>"; l.scrollTop = l.scrollHeight; G.unread = false;
  }
  function moves() {
    if (!G || G.tab !== "moves") return; const st = G.st, p = $("#pane"); if (!p) return; const at = G.ply == null ? st.ply : G.ply, first = st.start && / b /.test(st.start) ? 1 : 0, h = []; const cell = i => { if (i >= st.sans.length) return ""; const [a, d] = G.v === "duck" ? st.sans[i].split("@") : [st.sans[i]]; return `<button data-ply="${i + 1}" class="${at === i + 1 ? "cur" : ""}">${esc(a === "?" ? "\u2026" : a)}${d ? `<small>${PB.man("duck")}${d}</small>` : ""}</button>`; };
    let i = 0, n = 1; if (st.spell) { h.push(SP.list(st, cell)); i = st.sans.length; } if (first && st.sans.length) { h.push(`<div class="row"><span>1.</span><button disabled>\u2026</button>${cell(0)}</div>`); i = 1; n = 2; } for (; i < st.sans.length; i += 2, n++) h.push(`<div class="row"><span>${n}.</span>${cell(i)}${cell(i + 1)}</div>`);
    const typed = G.v === "blindfold" && S.typed && mineTo(st) ? `<form id="typef"><input class="field" id="typeIn" placeholder="Type a move, e.g. Nf3" autocomplete="off" spellcheck="false"></form>` : "";
    p.innerHTML = `<div class="list ${st.spell ? "cards" : ""}" id="list">${h.join("") || `<p class="hintline">${st.spell && st.spell.waits && st.spell.waits.length && !st.result ? (st.variant === "curse" ? "The game starts when both have hidden a curse." : st.variant === "draft" ? "The game starts after the draft." : `The game starts when both have chosen their ${DK.bookOf(st.variant).many}.`) : st.ready && st.secret && st.secret.waits.length ? "The game starts when both have a drawback." : st.ready ? (mineTo(st) ? "Your move." : "Waiting for the first move.") : "The game starts when your friend joins."}</p>`}</div>${typed}`; G.shown = "moves"; const L2 = $("#list"), c = L2.querySelector(".cur"); if (st.spell && G.ply == null) L2.scrollTop = L2.scrollHeight; else if (c) { const r = c.getBoundingClientRect(), R = L2.getBoundingClientRect(); if (r.top < R.top || r.bottom > R.bottom) L2.scrollTop += r.top - R.top - R.height / 2; }
    const f = $("#typef"); if (f) { f.onsubmit = e => { e.preventDefault(); const t = $("#typeIn").value.trim().replace(/0/g, "O").replace(/[+#!?]/g, ""), u = st.legal.find(x => x === t.toLowerCase() || G.pos.san(x).replace(/[+#]/g, "") === t); if (u) userMove(u); else { snd("no"); toast(`${t || "That"} isn't a legal move here.`); } }; if (!/Mobi|Android/i.test(navigator.userAgent)) $("#typeIn").focus({ preventScroll: true }); }
  }
  function acts() {
    const st = G.st, a = $("#acts"); if (!a) return; const b = (k, i, t, cls = "", off = false) => `<button class="act ${cls}" data-act="${k}" ${off ? "disabled" : ""} title="${t}">${i}<span>${t}</span></button>`, sp = st.you === "spectator", mayHost = st.mode === "friend" && S.hostBack && (st.hosts || []).includes(st.you), hb = b("hostback", I.back, "Take back", "", !st.undo), ask2 = st.spell && (st.mode === "bot" || (st.hosts || []).length), again = st.rematch.length ? (st.rematch.includes(st.you) ? "Asked" : "Accept") : "Rematch";
    a.innerHTML = st.result ? (sp ? "" : b("rematch", I.again, again, st.rematch.length && !st.rematch.includes(st.you) ? "hot" : "gold", st.rematch.includes(st.you))) + (st.ply && (!st.spell || ["w", "b"].includes(st.you)) ? b("review", I.eye, "Review") : "") + (mayHost && st.undo ? hb : "") + b("flip", I.flip, "Turn") + `<a class="act" href="/play" title="Play something else">${I.x}<span>Leave</span></a>`
      : sp ? b("flip", I.flip, "Turn") : (mayHost ? hb : st.spell ? (ask2 ? b("takeback", I.back, "Take back", "", !st.undo) : "") : b("takeback", I.back, "Take back", "", !(st.ply > (st.you === "b" ? 1 : 0)))) + b("draw", I.half, "Draw", "", !st.ready || !st.ply) + (st.mode === "friend" || !S.hints || G.v === "fog" ? "" : b("hint", I.hint, "Hint", "", !mineTo(st) || (st.spell && !st.view))) + b("flip", I.flip, "Turn") + b("resign", I.flag, "Resign", "", !st.ready);
  }
  function offer() { const st = G.st, o = $("#offer"), f = st.offer; if (!o) return; const them = f && f.by !== st.you && st.you !== "spectator"; o.innerHTML = !f ? "" : them ? `<div class="offer"><p>${esc(st.players[f.by].name)} ${f.kind === "draw" ? "offers a draw." : "asks to take a move back."}</p><button class="btn gold small" data-act="${f.kind}">Accept</button><button class="btn small" data-act="decline">Decline</button></div>` : `<div class="offer"><p>${f.kind === "draw" ? "Draw offered." : "Takeback asked."} Waiting for an answer.</p></div>`; }
  function tick() { const st = G && G.st; if (!st || !st.clock) return; const k = st.clock, run = !st.result && k.running, d = performance.now() - G.at; $$("[data-clock]").forEach(e => { const c = e.dataset.clock, on = run === c, t = k[c] - (on ? d : 0), s = fmt(t); if (e.textContent !== s) e.textContent = s; e.classList.toggle("run", on); e.classList.toggle("low", t < 20000 && t > 0); if (on && c === st.you && t < 10000 && t > 0 && !G.low) { G.low = true; snd("low"); } }); }
  setInterval(tick, 100);

  function gameClick(e) {
    if (!G || !G.st || G.ana) return; const st = G.st; if (st.spell && SP.click(e)) return; if (st.secret && DB.click(e, st)) return; const a = e.target.closest("[data-act]"), t = e.target.closest("[data-tab]"), m = e.target.closest("[data-ply]"), q = e.target.closest("[data-say]");
    if (t) { G.tab = t.dataset.tab; side(false); return; } if (q) { send({ type: "chat", text: q.dataset.say }); return; } if (m) { const k = +m.dataset.ply; if (G.views[k]) { clearTimeout(G.later); G.ply = k === st.ply ? null : k; paint(true); moves(); } return; } if (!a) return; const k = a.dataset.act;
    if (k === "flip") { G.bd.turnTo(!G.bd.flipped); side(false); } else if (k === "undoduck") { const s = G.bd.stage; if (s) { G.bd.endDuck(); s.stop(); } } else if (k === "decline" || k === "rematch") send({ type: k }); else if (k === "takeback") send({ type: k }); else if (k === "hostback") { if (send({ type: "takeback", host: true })) a.disabled = true; } else if (k === "review") review(); else if (k === "hint") hint(a); else if (k === "resign") { if (!S.askResign) send({ type: k }); else ask("Resign this game?", "", "Resign", "Play on").then(y => y && send({ type: k })); } else if (k === "draw") draw(a);
  }
  $("#app").addEventListener("pointerdown", e => { const d = e.target.closest(".seat.me [data-drop]"); if (!d || d.disabled || !G || G.ana || G.ply != null) return; e.preventDefault(); if (d.classList.contains("sel")) { G.bd.clear(); d.classList.remove("sel"); return; } G.bd.take(d.dataset.drop, e, d); });
  function gameKey(e) { if (!G || !G.st) return; if (G.ana) { anaKey(e, G.ana); return; } const k = e.key; if (k === "ArrowLeft") browse(-1); else if (k === "ArrowRight") browse(1); else if (k === "ArrowUp") browse("first"); else if (k === "ArrowDown") browse("last"); else if (k === "f") { G.bd.turnTo(!G.bd.flipped); side(false); } else if (G.st.spell && /^[1-9]$/.test(k)) SP.pick(+k - 1); else if (G.st.spell && k === "Enter" && SP.chosen && SP.chosen.mode === "offer") SP.act("give"); else if (G.st.spell && k === "Enter" && SP.chosen && !SP.chosen.need) SP.cast(); else if (G.st.spell && k.toLowerCase() === "c" && G.st.spell.call && !G.st.spell.call.why) SP.act("call"); else if (G.st.spell && k.toLowerCase() === "a" && G.st.spell.altar) SP.act("altar"); else if (k === "Escape") { const s = G.bd.stage; if (G.st.spell && SP.drop()) { /* the card goes back */ } else if (s) { G.bd.endDuck(); s.stop(); } else { G.bd.clear(); if (G.pre) { G.pre = null; G.bd.setPre(null); } } } else return; e.preventDefault(); }

  async function hint(b) { const st = G.st; b.disabled = true; if (st.spell) { const r = await think(st, { level: 8, ms: 2200 }); if (G && G.st === st && G.ply == null) SP.advise(r, st); b.disabled = false; return; } const j = (G.hintJob = Brain.think({ v: G.v, fen: st.start, moves: st.moves, ms: 900, lines: 1 })), r = await j.done; if (!G || G.st !== st || G.ply != null) return; const l = r && r.lines && r.lines[0]; if (!l) { toast("No hint here."); return; } const [u, d] = l.moves[0].split(","); G.bd.arrows([u[1] === "@" ? { from: u.slice(0, 2), to: u.slice(2, 4), kind: "hint", side: st.turn } : { from: u.slice(0, 2), to: u.slice(2, 4), kind: "hint", duck: d }]); }
  async function draw(b) {
    const st = G.st, at = st.spell ? { v: "standard", fen: G.pos && G.pos.fen(), moves: [] } : { v: G.v, fen: st.start, moves: st.moves }; if (st.mode !== "bot") { if (st.mode === "local") { if (await ask("Agree to a draw?", "", "Draw", "Play on")) send({ type: "draw" }); } else send({ type: "draw" }); return; }
    b.disabled = true; let agree = false; if (st.ply >= 30 && G.pos) { const r = await Brain.think({ ...at, ms: 500, lines: 1 }).done, s = r && r.lines && r.lines[0] ? r.lines[0].score * (st.turn === st.you ? -1 : 1) : 999; agree = s <= (st.ply >= 80 ? 25 : -30); } if (G && G.st === st) { if (agree) send({ type: "draw", agree: true }); else { toast("The bot wants to play on."); b.disabled = false; } }
  }
  /** This browser plays the bot, when no installed engine does. */
  function bot(st) {
    // (the key has the moves in it: after a takeback the same move number is another position)
    const key = `${st.game}:${st.ply}:${st.moves.join(" ")}`; if (G.thinkKey === key) return; G.thinkKey = key; const t0 = performance.now(), g = G, k = st.think; if (!g.bot) { g.bot = new Worker(Brain.url); g.bot.onerror = () => { g.bot = null; any(); }; }
    const any = () => { if (g !== G || g.thinkKey !== key) return; let l = []; try { l = st.secret ? st.moves.reduce((p, m) => p.play(m), E.start(st.variant, k.view.start)).legal() : k.view ? k.view.legal : g.pos ? g.pos.legal() : []; } catch (e) { /* nothing to play */ } const u = l[Math.random() * l.length | 0]; if (u) play(g.pos && g.pos.v.duck ? `${u},${g.pos.duckSquares(u)[0]}` : u); }, play = u => setTimeout(() => { if (g === G && !g.closed && g.thinkKey === key && g.st.ply === st.ply && !g.st.result) send({ type: "bot", uci: u, ply: st.ply }); }, Math.max(0, Math.min(500, (k.most || 1e9) * 3) - (performance.now() - t0)));
    g.bot.onmessage = e => { const m = e.data; if (m.id !== key) return; if (m.move) play(m.move); else any(); }; g.bot.postMessage({ do: "bot", id: key, room: `${g.code}:${st.game}`, v: st.variant, fen: st.start, moves: st.moves, level: k.level, most: k.most, ...(st.secret ? { secret: k.view } : { view: k.view }) });
  }

  /** Asks the engine that knows the cards (cardplay.js, in a worker of its own). */
  const asked = new Map();
  function think(st, how, view = st.view) {
    const g = G, id = `${Date.now()}:${Math.random()}`; if (!g.cards) { g.cards = new Worker(Brain.cards); g.cards.onmessage = e => { const f = asked.get(e.data.id); asked.delete(e.data.id); if (f) f(e.data); }; g.cards.onerror = () => { asked.forEach(f => f({ error: "stopped" })); asked.clear(); if (g.cards) g.cards.terminate(); g.cards = null; }; }
    return new Promise(done => { asked.set(id, done); g.cards.postMessage({ do: "cards", id, state: view, how }); });
  }
  /** A bot with cards: this browser thinks about the card and the move together, and plays them one after the other. */
  async function cardBot(st) {
    const g = G, k = st.think, key = k.at; if (g.thinkKey === key) return; g.thinkKey = key; const t0 = performance.now(), v = k.view, L = window.CardPlay.LEVELS[k.level], fast = Math.min(1, (k.most || 1e9) / 900), ev = st.spell.events, last = ev.length ? ev[ev.length - 1].n : 0;
    const say = (o, ms) => setTimeout(() => { if (g === G && !g.closed && g.thinkKey === key && !g.st.result) send({ type: "bot", at: key, ...o }); }, Math.max(0, ms * fast - (performance.now() - t0)));
    // the move that goes with the card just played, or the second one after Haste, unless something came in between
    const p = g.plan, gift = v.gift && v.gift.left; g.plan = null; if (p && p.game === st.game && p.moves.length && (v.played || v.haste) && !gift && !ev.some(e => e.n > p.n && (e.fizzled || e.sprung))) { g.plan = { ...p, n: last, moves: p.moves.slice(1) }; say({ uci: p.moves[0] }, p.card ? 1000 : 620); return; }
    const r = await think(st, { ...L, level: k.level, ms: Math.max(60, Math.min(L.ms, k.most || 1e9)) }, v); if (g !== G || g.thinkKey !== key || g.st.result) return;
    // (a call and an offering come first: then the bot is asked again, and after an offering for every single card and the move)
    if (r.call) { say({ call: true }, 1100); return; } if (r.offer) { g.gave = `${st.game}:${st.ply}`; say({ offer: r.offer, card: r.card }, 1000); return; }
    if (r.card) { g.plan = g.gave === `${st.game}:${st.ply}` ? null : { game: st.game, n: last, card: true, moves: r.moves || [] }; say({ card: r.card, sel: r.sel || {} }, gift ? 850 : 700); return; }
    const u = r.moves && r.moves[0] ? r.moves[0] : any(st, v); if (!u) return; g.plan = r.moves && r.moves[1] ? { game: st.game, n: last, moves: r.moves.slice(1) } : null; say({ uci: u }, 520);
  }
  /** Any move at all, should the engine ever fail: the game goes on. */
  function any(st, v) { if (v.curse) { const l = v.legal || []; return l.length ? l[Math.random() * l.length | 0] : null; } try { const p = E.start("standard", v.fen), l = window.CardPlay.allowed(p, (v.rules || []).map(r => ({ kind: r.kind, sq: r.sq ? E.square(r.sq) : null }))); return l.length ? p.uci(l[Math.random() * l.length | 0]) : null; } catch (e) { return null; } }

  // ---------------------------------------------------------------- waiting for a friend: the link; and for the other side's cards
  function waiting() {
    const st = G.st, o = $("#over"), w = st.spell && st.spell.waits ? st.spell.waits.join() : "", key = `${st.ready}:${w}:${st.you}:${DB.key(st)}`; if (!o) return;
    if (st.mode === "friend" && !st.ready && st.you !== "spectator") { if (!o.querySelector(".invite")) o.innerHTML = '<div class="invite" id="invite"></div>'; else if (o.dataset.key === key) return; o.dataset.key = key; invite(); return; }
    const h = G.ana ? "" : st.secret ? DB.waiting(st) : st.spell && st.spell.waits ? DK.waiting(st) : ""; if (h) { if (o.dataset.key !== key || !o.firstChild) { const again = !!o.querySelector(".bp"); o.innerHTML = h; o.dataset.key = key; const b = o.querySelector(".bp"); if (b && !again) b.classList.add("deal"); } } else if (o.querySelector(".invite, .chosen, .bp") || (st.secret && o.querySelector('[data-bn="uncover"]'))) { o.innerHTML = ""; o.dataset.key = ""; }
  }
  function invite() {
    const box = $("#invite"); if (!box) return; const link = INFO.where === "host" ? (INFO.link && INFO.link.url ? `${INFO.link.url}/play?room=${G.code}` : null) : `${location.origin}/play?room=${G.code}`, k = INFO.link || {}, ins = k.install, g = GU.of(G.v);
    let h; if (link) h = `<h2>Send your friend this link</h2><p>They open it in any browser and play ${esc(g.name)} with you.</p><div class="linkrow"><input class="field" readonly value="${esc(link)}" aria-label="Link to the game"><button class="btn gold" data-i="copy">${I.copy}Copy</button></div>${navigator.share ? '<button class="btn wide" data-i="share">Share it</button>' : ""}<small>${INFO.where === "host" ? "It works on any network while Tabula is running on this computer." : "Anyone with the link can take the empty seat, so send it only to your friend."}</small>${INFO.where === "host" ? '<button class="quiet" data-i="stop">Go offline</button>' : ""}`;
    else if (k.starting) h = `<div class="wait"><i></i></div><h2>Making your link</h2><p>${k.again ? "Cloudflare's address didn't work. Trying another one." : "It is shown once it works, usually within half a minute."}</p>`;
    else if (!k.cloudflared) h = ins && ins.running ? `<div class="wait"><i></i></div><h2>Downloading</h2><p>${ins.size ? `${Math.round(ins.got / 1e6)} of ${Math.round(ins.size / 1e6)} MB` : `${Math.round(ins.got / 1e6)} MB`}</p>` : `<h2>One download, once</h2><p>To give your game an address on the internet, Tabula uses cloudflared, Cloudflare's free tunnel program. It isn't on this computer yet.</p><p>The button downloads it (about 60 MB) from Cloudflare's own releases on github.com into tabula/tools/cloudflared. You need no account.</p>${ins && ins.error ? `<p class="bad">It didn't work: ${esc(ins.error)}</p>` : ""}<button class="btn gold big" data-i="install">Download cloudflared</button>`;
    else h = `<h2>Your friend isn't here yet</h2><p>Go online to get a link that works on any network. Only this Play page is reachable through it, nothing else on your computer.</p>${k.error ? `<p class="bad">${esc(k.error)}</p>` : ""}<button class="btn gold big" data-i="start">Go online</button>`;
    if (DK.BRINGS.includes(G.v) && G.st) { const m = G.st.spell.waits.includes(G.st.you); h += `<div class="mydeck">${m ? "" : DK.strip(G.st.spell.hand.map(c => c.id))}<button class="btn wide" data-deck="${m ? "open" : "again"}">${m ? `Choose your six ${DK.bookOf(G.v).many} meanwhile` : "Change my deck"}</button></div>`; }
    box.innerHTML = h; const act = async w => { try { INFO.link = await (await fetch(`/play/link/${w}`, { method: "POST" })).json(); } catch (e) { toast("Tabula didn't answer."); } invite(); };
    box.onclick = e => { const b = e.target.closest("[data-i]"); if (!b) return; e.stopPropagation(); const w = b.dataset.i; if (w === "copy") copy(link, "Link copied. Send it to your friend."); else if (w === "share") navigator.share({ title: `Play ${g.name} with me`, url: link }).catch(() => {}); else { b.disabled = true; act(w); } }; const f = box.querySelector("input"); if (f) f.onfocus = () => f.select();
    clearTimeout(invite.t); if (INFO.where === "host" && !link && (k.starting || (ins && ins.running))) invite.t = setTimeout(async () => { if (!G || !$("#invite")) return; const was = INFO.link; await act("status"); if (was.install && was.install.running && INFO.link.cloudflared) act("start"); }, 700);
  }

  // ---------------------------------------------------------------- the end of a game
  function outcome(st) { const w = st.result.winner; if (!w) return ["Draw", "draw", "#A9BCDC"]; if (!["w", "b"].includes(st.you)) return [`${w === "w" ? "White" : "Black"} wins`, "win", "#F3C969"]; return w === st.you ? ["Victory", "win", "#F3C969"] : ["Defeat", "lose", "#FF8A95"]; }
  /** Why the game ended, said to the person reading it. */
  function says(st) {
    const d = DB.says(st); if (d) return d;
    const r = st.result, w = r.winner, me = st.you, won = w === me, plays = me === "w" || me === "b", o = w === "w" ? "b" : "w", side = c => (c === "w" ? "White" : "Black");
    const t = { "took the king": plays ? (won ? "You took the king" : "Your king was taken") : `${side(w)} took the king`, "the king exploded": plays ? (won ? "Their king exploded" : "Your king exploded") : `${side(o)}'s king exploded`,
      "gave everything away": plays ? (won ? "You gave everything away" : `${st.players[w] ? (st.players[w].bot ? "The bot" : st.players[w].name) : side(w)} gave everything away first`) : `${side(w)} gave everything away`, "no moves left": plays ? (won ? "You have no moves left, and that wins" : "The other side has no moves left, and that wins") : `${side(w)} has no moves left, and that wins`,
      "stalemated (wins)": plays ? (won ? "You are out of moves, and that wins" : "The other side is out of moves, and that wins") : `${side(w)} is out of moves, and that wins`, "third check": plays ? (won ? "Your third check" : "The third check against you") : "The third check",
      "king on the hill": plays ? (won ? "Your king stands on the hill" : "Their king reached the hill") : `${side(w)}'s king reached the hill`, "reached the 8th rank": plays ? (won ? "Your king got there first" : "Their king got there first") : `${side(w)}'s king got there first`,
      "time ran out": plays ? (won ? "Their time ran out" : "Your time ran out") : `${side(o)}'s time ran out` }[r.why] || (/resigned/.test(r.why) && plays ? (won ? `${st.players[o].name} resigned` : "You resigned") : r.why);
    return t.charAt(0).toUpperCase() + t.slice(1);
  }
  /** Has the other side asked for a rematch, and we haven't answered? */
  const wanted = st => !!st.result && ["w", "b"].includes(st.you) && !st.rematch.includes(st.you) && st.rematch.length > 0;
  function result(st) {
    if (!G || G.ana) return; const [title, tone, col] = outcome(st); snd(tone); const f = $("#bd").getBoundingClientRect(); if (tone === "win") fx.win(f.left + f.width / 2, f.top + f.height * 0.55, f.width);
    const P = st.players, sc = st.mode !== "local" ? `<div class="match"><span>${esc(P.w.name)}</span><b>${half(P.w.score)} : ${half(P.b.score)}</b><span>${esc(P.b.name)}</span></div>` : "", c = ico(tone === "lose" ? '<path d="M12 3.500 5 6.500v5c0 4.200 3 7.200 7 8.500 4-1.300 7-4.300 7-8.500v-5z"/><path d="m9.500 9.500 5 5M14.500 9.500l-5 5"/>' : tone === "draw" ? '<path d="M5 9.500h14M5 14.500h14"/>' : '<path d="m4 17 1.500-9.500 4 4L12 5l2.500 6.500 4-4L20 17zM5 20h14"/>').replace(/\.500/g, ".5").replace(/\.200/g, ".2").replace(/\.300/g, ".3");
    const s = sheet(`<div class="crest">${c}</div><h2>${title}</h2><p>${esc(says(st))}.</p>${sc}${st.spell ? DK.reveal(st) : ""}${st.secret ? DB.both(st) + DB.handi(st) : ""}<div class="row">${st.you === "spectator" ? "" : `<button class="btn gold big ${wanted(st) ? "hot" : ""}" data-r="rematch">${wanted(st) ? "Accept the rematch" : "Rematch"}</button>`}${st.ply && (!st.spell || ["w", "b"].includes(st.you)) ? '<button class="btn big" data-r="review">Review</button>' : ""}</div><div class="row"><button class="btn" data-close>Look at the board</button><a class="btn" href="/play">Play something else</a></div>${st.you === "spectator" || st.ply < 2 || st.spell ? "" : ACC.offer()}`, "end"); s.el.style.setProperty("--rc", col);
    s.box.onclick = e => { if (G && G.st.secret && DB.click(e, G.st)) return; const b = e.target.closest("[data-r]"); if (e.target.closest("a")) { s.close(); return; } if (!b) return; s.close(); if (b.dataset.r === "review") review(); else { send({ type: "rematch" }); if (st.mode === "friend" && !st.rematch.length) toast("Rematch offered."); } };
  }

  // ================================================================ analysis: of this game, or of any position
  function anaOpts(x) { return { settings: S, sound: played, say: t => toast(t, 1500), onCopy: a => { const s = sheet(`<h3>Copy</h3><div class="row"><button class="btn wide" data-c="g">The game, with its moves</button><button class="btn wide" data-c="p">This position (FEN)</button></div>`, "small"); s.box.onclick = e => { const b = e.target.closest("[data-c]"); if (!b) return; s.close(); copy(b.dataset.c === "g" ? a.asText() : a.here().fen(), "Copied."); }; }, ...x }; }
  function barOn(on) { const b = $("#bar"); if (b) b.hidden = !(on && S.bar); $(".table").classList.toggle("hasbar", !!(on && S.bar)); }
  function review() {
    const st = G.st; if (!st.ply || !st.result) return; if (st.spell) { cardReview(); return; } $$(".veil").forEach(v => v.remove()); $("#over").innerHTML = ""; $("#side").classList.add("ana"); barOn(true); const strongBar = $("#bar");
    G.ana = new PR.Analysis(anaOpts({ board: G.bd, side: $("#side"), bar: strongBar, variant: G.v, start: st.start, moves: st.moves, players: { w: st.players.w.name, b: st.players.b.name }, result: { ...st.result, over: st.result }, title: "Review", review: true, onBack: () => closeReview(true), backText: "Back" })); dress();
  }
  /** The games with cards have a review of their own (cardreview.js). Now that the game is over, the server tells the whole story of it. */
  function cardReview() {
    const g = G, st = g.st, name = c => (st.players[c].bot ? `Level ${st.level}` : st.players[c].name); clearTimeout(g.asking);
    g.onstory = m => { clearTimeout(g.asking); g.onstory = null; if (g !== G || g.ana || !g.st.result || m.game !== g.st.game) return; $$(".veil").forEach(v => v.remove()); $("#over").innerHTML = ""; $("#side").classList.add("ana"); barOn(true); g.ana = CR.review({ kind: g.v, board: g.bd, side: $("#side"), bar: $("#bar"), rec: m, you: st.you, players: { w: name("w"), b: name("b") }, result: st.result, title: "Review", onBack: () => closeReview(true), backText: "Back" }); dress(); };
    g.asking = setTimeout(() => { if (g.onstory) { g.onstory = null; toast("The server doesn't have this game any more."); } }, 5000); if (!send({ type: "story" })) { clearTimeout(g.asking); g.onstory = null; toast("Not connected."); }
  }
  function closeReview(show) { if (!G.ana) return; G.ana.close(); G.ana = null; $("#side").classList.remove("ana"); $("#side").onclick = null; barOn(false); G.bd.label(null); G.bd.arrows([]); G.bd.on.move = userMove; G.bd.on.pre = u => (G.pre = u); G.bd.on.hand = handSel; if (show) { G.ply = null; paint(false); side(true); dress(); } }
  function anaKey(e, a) { const k = e.key; if (k === "ArrowLeft") a.step(-1); else if (k === "ArrowRight") a.step(1); else if (k === "ArrowUp") a.step(-999); else if (k === "ArrowDown") a.step(999); else if (k === "f") { a.bd.turnTo(!a.bd.flipped); a.paintBar(); a.paintHands(a.here().view()); } else if (k === "Escape") { if (a.bd.stage) { const s = a.bd.stage; a.bd.endDuck(); s.stop(); } else a.bd.clear(); } else return; e.preventDefault(); }
  function analysis({ variant, start }) {
    const g = GU.of(variant); document.documentElement.style.setProperty("--hue", g.hue); document.title = `${g.name} analysis | Tabula Play`; const bd = table("free"); $("#topMid").innerHTML = `<button class="swap" id="swap"><span class="em">${g.emblem}</span><b>${g.name}</b>${I.next}</button>`; barOn(true); $("#side").classList.add("ana"); let fen = start; if (variant === "chess960" && !fen) fen = E.start960().fen(); const cards = !!CARDS[variant];
    try { E.start(cards ? "standard" : variant, fen); } catch (e) { fen = undefined; toast("That position can't be read. Here is the start."); }
    const a = cards ? CR.board({ kind: variant, fen, board: bd, side: $("#side"), bar: $("#bar"), title: "Analysis board" }) : new PR.Analysis(anaOpts({ board: bd, side: $("#side"), bar: $("#bar"), variant, start: fen, moves: [], title: "Analysis board", onSetup: x => position(x) })); screen = { v: variant, board: bd, close: () => a.close(), key: e => anaKey(e, a) }; bd.speed = S.speed; dress();
    $("#swap").onclick = () => { const s = sheet(`<h3>Choose a variant</h3><div class="grid mini">${[...Object.keys(CARDS), ...Object.keys(GU.NAMES)].filter(offered).map(id => { const x = GU.of(id); return `<button class="card ${id === variant ? "on" : ""}" data-v="${id}" style="--hue:${x.hue}"><span class="em">${x.emblem}</span><b>${x.name}</b></button>`; }).join("")}</div>`, "wide"); s.box.onclick = e => { const b = e.target.closest(".card"); if (b) { s.close(); go(`/play?analyse=${b.dataset.v}`); } }; };
  }
  /** A game from the account, opened in the review. */
  async function saved(id) {
    app.innerHTML = '<div class="wait"><i></i></div>'; const here = () => new URLSearchParams(location.search).get("saved") === id; let g; try { g = await ACC.game(id); if (g.cards ? !CARDS[g.variant] : !E.VARS[g.variant]) throw new Error("This game can't be read."); if (!g.cards) E.start(g.variant, g.start || undefined); }
    catch (e) { if (here()) { app.innerHTML = `<div class="lost"><h1>${e.status === 401 ? "Sign in to open this game" : "This game can't be opened"}</h1><p>${e.status === 401 ? "It is kept in the account it was played with." : esc(e.message)}</p>${e.status === 401 ? '<button class="btn gold big" data-acc="in">Sign in</button>' : '<a class="btn gold big" href="/play">Back to Play</a>'}</div>`; } return; }
    if (!here()) return; const u = GU.of(g.variant), bd = table(), st = { result: { winner: g.winner, why: g.why }, you: g.you, players: { w: { name: g.players.w, bot: g.mode === "bot" && g.you !== "w" }, b: { name: g.players.b, bot: g.mode === "bot" && g.you !== "b" } } }; document.documentElement.style.setProperty("--hue", u.hue); document.title = `${u.name} | Tabula Play`; $("#topMid").innerHTML = `<span class="em">${u.emblem}</span><b>${u.name}</b>`;
    barOn(true); $("#side").classList.add("ana"); if (g.you === "b" && g.variant !== "racing") bd.turnTo(true); const back = () => { go("/play"); ACC.open(); }, named = c => (st.players[c].bot && g.level ? `Level ${g.level}` : g.players[c]);
    const a = g.cards ? CR.review({ kind: g.variant, board: bd, side: $("#side"), bar: $("#bar"), rec: g.cards, you: g.you, players: { w: named("w"), b: named("b") }, result: st.result, title: `${outcome(st)[0]}: ${says(st)}`, onBack: back, backText: "My games" }) : new PR.Analysis(anaOpts({ board: bd, side: $("#side"), bar: $("#bar"), variant: g.variant, start: g.start || undefined, moves: g.moves, players: g.players, result: { ...st.result, over: st.result }, title: `${outcome(st)[0]}: ${says(st)}`, review: true, onBack: back, backText: "My games" })); screen = { v: g.variant, board: bd, close: () => a.close(), key: e => anaKey(e, a) }; dress();
  }
  function position(a) {
    const s = sheet(`<h3>Set a position</h3><p>Paste a FEN, or start from the variant's own beginning.</p><input class="field" id="fenIn" value="${esc(a.here().fen())}" spellcheck="false" aria-label="FEN"><p class="bad" id="fenBad" hidden></p><div class="row end">${a.v === "chess960" ? '<button class="btn" data-n="960">New shuffle</button>' : ""}<button class="btn" data-n="start">The start</button><button class="btn gold" data-n="fen">Use this position</button></div>`);
    s.box.onclick = e => { const b = e.target.closest("[data-n]"); if (!b) return; let f; if (b.dataset.n === "960") f = E.start960().fen(); else if (b.dataset.n === "fen") { f = $("#fenIn").value.trim(); try { const p = E.start(a.v, f); if (!p.count[0] && !p.count[1]) throw new Error("empty"); if (a.v !== "giveaway" && ((p.kings[1] < 0) || (p.kings[0] < 0 && a.v !== "horde"))) throw new Error("king"); const o = p.turn; if (!p.v.free && !p.v.anti && p.kings[o ^ 1] >= 0 && p.check(o ^ 1)) throw new Error("check"); } catch (x) { const w = $("#fenBad"); w.hidden = false; w.textContent = x.message === "king" ? "Each side needs its king." : x.message === "check" ? "The side that just moved is in check, so this position can't come up." : "This isn't a position I can read."; return; } } s.close(); a.reset(f); };
  }

  // ================================================================ solo puzzles (solo.js)
  function solo() { window.PlaySolo.open({ app, $, S, snd, fx, toast, table, esc, store, set: x => (screen = x), I, dress, title: t => ($("#topMid").innerHTML = t) }); }

  // ================================================================ settings
  function settings() {
    const seg = (k, l, o) => `<div class="set"><span>${l}</span><div class="chips">${o.map(([v, n]) => `<button class="chip ${String(S[k]) === String(v) ? "on" : ""}" data-set="${k}" data-val="${v}">${n}</button>`).join("")}</div></div>`, tog = (k, l, h = "") => `<label class="tog"><span>${l}${h ? `<small>${h}</small>` : ""}</span><input type="checkbox" data-tog="${k}" ${S[k] ? "checked" : ""}><i></i></label>`, rng = (k, l, a, b, st, f) => `<div class="set"><span>${l} <b data-out="${k}">${f(S[k])}</b></span><input type="range" min="${a}" max="${b}" step="${st}" value="${S[k]}" data-rng="${k}" aria-label="${l}"></div>`;
    const F = { speed: v => (+v ? `${v} ms` : "off"), size: v => v + "%", scale: v => v + "%", vol: v => v + "%", anaTime: v => v + " s", lines: v => v }, sets = window.TabulaPieces.sets.filter(x => !["prism", "custom"].includes(x)), nm = window.TabulaPieces.names;
    const T = { board: ["Board", () => `<div class="set"><span>Colours</span><div class="themes">${[["auto", colours("auto")], ...Object.entries(THEMES)].map(([k, t]) => `<button class="theme ${S.theme === k ? "on" : ""}" data-set="theme" data-val="${k}" style="--a:${t[1] || S.light};--b:${t[2] || S.dark}"><i></i>${t[0]}</button>`).join("")}</div></div>${S.theme === "custom" ? `<div class="set two"><label>Light squares<input type="color" value="${S.light}" data-col="light"></label><label>Dark squares<input type="color" value="${S.dark}" data-col="dark"></label></div>` : ""}${rng("size", "Size", 60, 100, 1, F.size)}${seg("coords", "Coordinates", [["in", "On the squares"], ["out", "Outside"], ["off", "Off"]])}${seg("frame", "Frame", [["wood", "Wide"], ["thin", "Thin"], ["none", "None"]])}${tog("round", "Rounded corners")}${tog("last", "Highlight the last move")}${tog("dots", "Show where a piece can go")}<h4>In 3D</h4>${tog("solid", "Board in 3D", "Also with the 3D button at the top, or the D key. Turn it by dragging an empty square, zoom by scrolling.")}${S.solid ? seg("solidMen", "Pieces", [["auto", "To suit the room"], ["wood", "Wood"], ["ivory", "Ivory and ebony"], ["marble", "Marble"], ["glass", "Glass"]]) + seg("solidView", "View", [["seat", "Your seat"], ["low", "Low"], ["top", "From above"]]) + seg("solidLook", "Picture", [["auto", "Automatic"], ["best", "Best"], ["light", "Light"]]) : ""}`],
      pieces: ["Pieces", () => `<div class="sets">${["auto", ...sets].map(k => `<button class="pset ${S.set === k ? "on" : ""}" data-set="set" data-val="${k}"><span data-look="${pieceSet(k)}"></span>${k === "auto" ? SAME : nm[k]}</button>`).join("")}</div>${rng("scale", "Size on the square", 74, 104, 1, F.scale)}${rng("speed", "Movement", 0, 500, 20, F.speed)}${tog("shadow", "Shadows")}`],
      play: ["Play", () => `${tog("premove", "Premoves", "Choose your next move while the other side thinks. Not in Duck Chess.")}${tog("queen", "Always promote to a queen")}${tog("askResign", "Ask before resigning")}${tog("hints", "Hint button against bots")}${tog("turnBoard", "Turn the board for each player", "Two players on one screen.")}${tog("typed", "Type moves in Blindfold")}${tog("peek", "Show the pieces in Blindfold")}${tog("drawbackGame", GU.of("drawback").name, "Among the variants. A friend's link always works.")}${tog("detective", "Detective", "In Drawback Chess: a list of what the other side can still have, and what their moves rule out.")}${tog("barred", "Show what your drawback forbids", "A small cross on the squares, while you hold a piece.")}${tog("hostBack", "Take moves back as the host", "In a game with a friend, if this page is yours. Off: you ask them first.")}${tog("lobby", "Public lobby", "Requests from other players, on the Play page.")}${tog("invites", "Invitations from the owner", "The owner of this page may invite you to a game.")}<div class="set"><span>Your name</span><input class="field" data-name maxlength="20" value="${esc(S.name)}"></div>`],
      cards: ["Cards", () => `<div class="cardsamples">${["haste", "aegis", "mine"].map(id => DK.face(id, { cost: DK.sign(id) })).join("")}${DK.back()}</div><div class="set"><span>Back of the cards</span><div class="chips">${Object.entries(DK.BACKS).map(([k, n]) => `<button class="chip ${S.cardBack === k ? "on" : ""}" data-set="cardBack" data-val="${k}">${n}</button>`).join("")}</div></div>${seg("cardSize", "Size of your cards", [["s", "Small"], ["m", "Medium"], ["l", "Large"]])}${seg("tempoLook", "Tempo", [["gems", "Crystals"], ["bar", "Bar"], ["number", "Number only"]])}${seg("cardAnim", "Animations", [["1", "Full"], ["0.5", "Quick"], ["0", "None"]])}${tog("cardIntro", "Opening scene", "Both names, and the cards are dealt.")}${tog("cardDrag", "Drag cards onto the board", "A click works too.")}${tog("cardQuick", "One click plays a card", "For cards that need no square. Off: you confirm it.")}${tog("cardPeek", "Large card", "When you point at a card, or hold it on a phone.")}${tog("cardCost", "Show the price on your Tempo", "While you point at a card.")}${tog("tempoNotes", "Say what changes your Tempo", "A small sign at the crystals: 2 for your move, 3 for a check.")}${tog("cardGlow", "Cards you can play glow")}${tog("cardNames", "Names on the cards")}${tog("spellShow", "Show each card on the board", "Off: a line of text instead.")}${tog("botSame", "The bot brings your cards", "In Spellbook you both have the same six. Off: it chooses its own.")}<h4>Games with cards</h4><p class="fine">What is off isn't shown among the variants. A friend's link always works.</p>${Object.entries(CARDS).map(([v, k]) => tog(k, GU.of(v).name, GU.of(v).line)).join("")}`],
      sound: ["Sound", () => `${tog("sound", "Sounds")}${rng("vol", "Volume", 0, 100, 5, F.vol)}${tog("sMove", "Moves and captures")}${tog("sCheck", "Checks")}${tog("sCards", "Spell cards")}${tog("sEnd", "Start and end of a game")}${tog("sLow", "Ten seconds left")}${tog("sChat", "Messages")}`],
      analysis: ["Analysis", () => `${rng("lines", "Lines", 1, 5, 1, F.lines)}${rng("anaTime", "Think about a position for", 5, 120, 5, F.anaTime)}${seg("revDeep", "Review of a game", [["0", "Quick"], ["1", "Deep"], ["2", "As deep as it can"]])}${tog("bar", "Evaluation bar")}${tog("arrows", "Arrows for the best moves")}${seg("arrowLook", "Arrows look like", [["energy", "Energy beam"], ["classic", "Plain"]])}${tog("arrowMove", "Moving light in the arrows")}${tog("labels", "Label on the board", "Best, good, mistake and so on, in the corner of the square. For the moves you try as well.")}${tog("fillIn", "Label the moves you skipped", "Step through quickly: every move you passed still gets its label, one after another, while you stay on the board.")}`],
      look: ["Look", () => `<div class="set"><span>Room</span><div class="rooms8">${Object.entries(ROOMS).map(([k, r]) => { const c = k === "auto" ? ROOMS[appRoom()] : r; return `<button class="room8 ${(S.room || "auto") === k ? "on" : ""}" data-set="room" data-val="${k}" style="--k:${c[1]};--a:${c[2]};--b:${c[3]}"><i></i>${r[0]}</button>`; }).join("")}</div></div><div class="set"><span>Graphics<small>One choice for the switches below and the 3D board. Smooth runs well almost anywhere.</small></span><div class="chips">${Object.entries(GFX).map(([k, [n]]) => `<button class="chip ${gfxNow() === k ? "on" : ""}" data-gfx="${k}">${n}</button>`).join("")}</div></div>${seg("fx", "Effects", [["1", "Full"], ["0.5", "Fewer"], ["0", "None"]])}${tog("glow", "Light in the variant's colour")}${tog("sky", "Night sky behind the page")}${tog("calm", "Keep the background still")}${tog("big", "Larger text")}<button class="btn" data-reset>Put everything back</button>`], ...(ACC.on ? { account: ["Account", () => ACC.tab(tog)] } : {}) };
    let tab = T[settings.tab] ? settings.tab : "board"; const s = sheet(`<div class="setnav"><h3>Settings</h3>${Object.entries(T).map(([k, t]) => `<button data-t="${k}">${t[0]}</button>`).join("")}<button class="btn gold" data-close>Done</button></div><div class="setbody"></div>`, "settings");
    const draw = () => { settings.tab = tab; $$("[data-t]", s.box).forEach(b => b.classList.toggle("on", b.dataset.t === tab)); const b = $(".setbody", s.box); b.innerHTML = T[tab][1](); $$("[data-look]", b).forEach(x => { const w = document.createElementNS("http://www.w3.org/2000/svg", "svg"); w.setAttribute("viewBox", "0 0 90 45"); w.innerHTML = window.TabulaPieces.symbols(x.dataset.look).replace(/id="/g, 'id="p-').replace(/url\(#/g, "url(#p-").replace(/href="#/g, 'href="#p-') + `<use href="#p-${x.dataset.look}-wN" width="45" height="45"/><use href="#p-${x.dataset.look}-bQ" x="45" width="45" height="45"/>`; x.appendChild(w); }); };
    s.box.addEventListener("click", e => { const t = e.target.closest("[data-t]"), c = e.target.closest("[data-set]"); if (t) { tab = t.dataset.t; draw(); } else if (c) { const k = c.dataset.set, v = c.dataset.val; S[k] = typeof DEF[k] === "number" ? +v : v; save(); if (k === "solidView" && solidBoard()) { solidBoard().look(v); solidKeys(); } if (["cardAnim", "cardSize"].includes(k) && G && G.st && !G.ana) side(false); const y = $(".setbody", s.box).scrollTop; draw(); $(".setbody", s.box).scrollTop = y; } else if (e.target.closest("[data-gfx]")) { Object.assign(S, GFX[e.target.closest("[data-gfx]").dataset.gfx][1]); solidBroken = false; save(); const y = $(".setbody", s.box).scrollTop; draw(); $(".setbody", s.box).scrollTop = y; } else if (e.target.closest("[data-reset]")) { Object.assign(S, DEF, { name: S.name, lastDeck: S.lastDeck, myDecks: S.myDecks, lastRites: S.lastRites, myRites: S.myRites }); save(); draw(); } });
    s.box.addEventListener("input", e => { const t = e.target; if (t.dataset.tog) { S[t.dataset.tog] = t.checked; if (t.dataset.tog === "solid") { solidBroken = false; save(); draw(); return; } } else if (t.dataset.rng) { S[t.dataset.rng] = +t.value; $(`[data-out="${t.dataset.rng}"]`, s.box).textContent = F[t.dataset.rng](t.value); } else if (t.dataset.col) S[t.dataset.col] = t.value; else if ("name" in t.dataset) S.name = t.value.trim(); else return; save(); if ("name" in t.dataset || ["invites", "photo"].includes(t.dataset.tog)) HALL.changed(); if (["lobby", ...Object.values(SWITCH)].includes(t.dataset.tog) && screen && screen.lobby) { screen.close(); lobby(); } if (["signin", "keep", "sync", "photo"].includes(t.dataset.tog)) ACC.toggled(t.dataset.tog); if (G && G.st && !G.ana) { side(true); if (["premove", "hints", "barred"].includes(t.dataset.tog)) paint(false); } if (t.dataset.tog === "bar" && (G ? G.ana : screen && screen.v)) barOn(true); }); draw();
  }
  $("#btnSet").onclick = () => settings(); $("#btnSnd").onclick = () => { S.sound = !S.sound; save(); mute(); if (S.sound) snd("move"); }; const mute = () => $("#btnSnd").classList.toggle("off", !S.sound);
  $("#btn3d").onclick = solidFlip; $("#btnView").onclick = solidTurn;
  $("#btnFull").onclick = () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => toast("Full screen isn't allowed here.")); };

  // ================================================================ the account (account.js)
  /** Settings that another device has changed. Only what this page knows, and only of the right kind. */
  function apply(d, solved) {
    const q = d.settings || {}, l = d.lobby || {}, was = JSON.stringify(L); for (const k in DEF) if (k !== "sync" && typeof q[k] === typeof DEF[k] && (!/^(light|dark)$/.test(k) || /^#[0-9a-f]{6}$/i.test(q[k]))) S[k] = q[k];
    if (["bot", "hall", "friend", "local", "analyse"].includes(l.mode)) L.mode = l.mode; if (E.VARS[l.variant] || l.variant === "solo" || CARDS[l.variant]) L.variant = l.variant; if (TCS.includes(l.tc)) L.tc = l.tc; if (["w", "b", "r"].includes(l.color)) L.color = l.color; if (l.level >= 1 && l.level <= 8) L.level = +l.level;
    const put = (k, v) => { try { localStorage.setItem("tabula.play." + k, JSON.stringify(v)); } catch (e) { /* private window */ } }; put("settings", S); put("lobby", L); const s0 = JSON.stringify(store.get("solo", null)); if (solved) put("solo", solved);
    dress(); mute(); if ((screen && screen.lobby && was !== JSON.stringify(L)) || (new URLSearchParams(location.search).has("solo") && s0 !== JSON.stringify(solved))) route(); else if (G && G.st && !G.ana) side(true);
  }
  const account = () => ACC.init({ S, save, store, esc, sheet, ask, toast, copy, GU, I, apply, settings: t => { settings.tab = t; settings(); }, closeAll: () => $$(".veil").forEach(v => (v._close ? v._close() : v.remove())), leave: () => screen && screen.leave,
    // (signed in without a reload: a connection keeps the cookies it was opened with, so the game's is opened again)
    rejoin: () => { HALL.again(); if (G && !G.closed && G.ws) G.ws.close(); },
    hello: () => { HALL.again(); if (G && G.token && G.ws && G.ws.readyState === 1) G.ws.send(JSON.stringify({ type: "hello", token: G.token, name: S.name, me: HALL.me, ...ACC.hello() })); } }, INFO.account, INFO.claim);
  let HALL_ON = false;
  const hall = () => { HALL_ON = true; HALL.init({ S, L, E, GU, TCS, ACC, esc, sheet, ask, toast, copy, snd, go, keepRoom, closeAll: () => $$(".veil").forEach(v => (v._close ? v._close() : v.remove())), info: () => INFO, link: async what => { INFO.link = await (await fetch(`/play/link/${what}`, { method: "POST" })).json(); } }); };

  DK.init({ S, save, toast, snd, sheet, ask, go, send: o => send(o), link: () => { const i = $("#invite input"); if (i) i.focus(); } });
  DB.init({ S, snd, send: o => send(o), over: () => { if (G && G.st) { const o = $("#over"); if (o) o.dataset.key = ""; waiting(); } }, tab: t => { if (G) { G.tab = t; side(false); const p = $("#pane"); if (p && innerWidth <= 940) p.scrollIntoView({ behavior: S.calm ? "auto" : "smooth", block: "nearest" }); } } });
  SP.init({ S, esc, toast, snd, fx, E, Brain, send: o => send(o), game: () => G, live: () => { if (G && G.ply != null) live(); }, redraw: () => { if (G && G.st && !G.ana) side(false); }, sprung });
  CR.init({ S, $, esc, toast, snd, fx, E, I, PB, PR, GU, sheet, dress, played, table, barOn, go, copy });

  // ================================================================ begin
  (async () => { dress(); mute(); try { const r = await fetch("/play/info"); if (r.ok) INFO = await r.json(); } catch (e) { /* the pages below say so */ } if (INFO.where === "host") { const h = document.createElement("script"); h.src = "/static/presence.js?v=1"; document.head.append(h); } Brain.engines = INFO.engines || {}; Brain.fish = INFO.fish || null; $("#home").hidden = INFO.where !== "host" && !INFO.board; account(); hall(); route(); })();
})();
