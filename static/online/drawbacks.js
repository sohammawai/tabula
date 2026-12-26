/* Drawback Chess on the Play page: what each drawback is called and says, choosing one of three, the handicap, your own drawback beside the
   board, the detective's list (what the other side can still have) and what is shown when the game is over.
   The rules are in engine/drawbacks.py (the referee) and in vengine.js (class Bent, class Suspects); this file only has the words and the pictures. */
window.PlayDrawbacks = (() => {
  "use strict";
  const E = window.VEngine; let X = null;                  // X: what online.js lends us (init)
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const other = c => (c === "w" ? "b" : "w"), svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  // the pieces as small drawings, and the red stroke for what is forbidden
  const P = '<circle cx="12" cy="7.5" r="2.8"/><path d="M7.5 19h9M9 19c.3-3.2 1.7-4.6 1.7-8.7h2.6c0 4.1 1.4 5.5 1.7 8.7"/>', R = '<path d="M7.5 19h9M9 19v-8.5h6V19M7.5 5v4L9 10.5h6L16.5 9V5h-2.3v1.7h-1.1V5h-2.2v1.7H9.8V5z"/>',
    N = '<path d="M8 19h9M9 19c0-3.8 3-4.2 3-7-1.4.9-2.9 1.5-4.6 1L6.3 11l4-4.5.6-2 2 1.5c3 .8 4.5 3.5 4.3 7-.1 2.5-1 4-1.3 6"/>', B = '<path d="M8 19h8M9.7 19c0-1.8-2-3-2-6 0-2.8 2.3-4.8 4.3-7 2 2.2 4.3 4.2 4.3 7 0 3-2 4.2-2 6M12 3.8v1.2M13.5 9.3 11 12.3"/>',
    Q = '<path d="M7.5 19h9M8 19 5.5 8.5l4 3.5L12 6l2.5 6 4-3.5L16 19"/><circle cx="12" cy="4.5" r=".9"/>', K = '<path d="M12 3.5v4.3M10.2 5.3h3.6M8 19h8M8.5 19l-1.9-5.5C5.7 10.5 9 8.8 12 11.8c3-3 6.3-1.3 5.4 1.7L15.5 19"/>', no = '<path class="no" d="m4.5 4.5 15 15"/>';
  const small = (d, x, y, k = 0.62) => `<g transform="translate(${x} ${y}) scale(${k})">${d}</g>`;
  /* id: [name, what it says, picture]. The words must say exactly what the rules do. */
  const WORDS = {
    gentle: ["Gentle Knights", "Your knights can't capture.", N + no], clergy: ["Peaceful Bishops", "Your bishops can't capture.", B + no], regal: ["Clean Hands", "Your queen can't capture.", Q + no], unarmed: ["Blunt Towers", "Your rooks can't capture.", R + no], harmless: ["Harmless Pawns", "Your pawns can't capture.", P + no],
    horses: ["Horse Lover", "You can't capture knights.", small(N, 1, 6.5) + '<path class="no" d="M16 4.5c1.2-1.5 3.5-.8 3.5 1 0 1.7-2 2.8-3.5 4-1.5-1.2-3.5-2.3-3.5-4 0-1.8 2.3-2.5 3.5-1z"/>'], proud: ["Too Proud", "Only your pawns may capture pawns.", small(P, 0, 8, 0.55) + small(P, 10.5, 8, 0.55) + '<path d="m9 6 3-2.5L15 6"/>'],
    respect: ["Respect", "You can't capture a piece that is worth more than the one that takes it. Only the king may always be taken.", '<path d="M12 4v15M8 19h8M5 7h14M5 7l-2.5 6h5zM19 7l-2.5 6h5z"/>'],
    edge: ["Fear of the Edge", "You can't capture on the edge of the board.", '<rect x="4" y="4" width="16" height="16" rx="1.5" class="no"/><rect x="8" y="8" width="8" height="8" rx=".8"/>'],
    onebite: ["One Bite at a Time", "You can't capture in two of your moves in a row.", '<path d="M18.5 8A8 8 0 1 0 20 12c-1.5.3-2.6-.4-2.7-1.7-1.4 0-2-1.3-1.3-2.3 1-.3 1.9-.2 2.5 0z"/><circle cx="9.5" cy="10" r=".8"/><circle cx="11" cy="15" r=".8"/>'],
    norevenge: ["No Revenge", "When they capture one of your pieces, you can't take back on that square in your next move.", '<path d="M6 8h8.5a4 4 0 0 1 0 8H8M9 5 6 8l3 3"/><path class="no" d="m4.5 19.5 15-15"/>'],
    evens: ["Every Other Move", "You may only capture in every second move of yours: your 2nd, 4th, 6th and so on.", '<rect x="3.5" y="8" width="4" height="8" rx="1" class="no"/><rect x="10" y="8" width="4" height="8" rx="1" class="fill"/><rect x="16.5" y="8" width="4" height="8" rx="1" class="no"/>'],
    shortsight: ["Short Sight", "You can't capture anything that is more than two squares away.", '<circle cx="7.5" cy="12.5" r="3.5"/><circle cx="16.5" cy="12.5" r="3.5"/><path d="M11 12c.6-.6 1.4-.6 2 0M4 12 3 9M20 12l1-3"/>'],
    knightsfirst: ["Knights First", "As long as you have a knight, only your knights may capture.", small(N, 0, 5.5, 0.75) + '<path d="M17 18V7M14 10l3-3 3 3"/>'], homeguard: ["Home Guard", "You may only capture in your own half of the board. The king may be taken anywhere.", '<path d="M3.5 12h17" class="no"/><path d="M12 14v6.5M7 14v2.5c0 2 2.5 3.3 5 4 2.5-.7 5-2 5-4V14z"/><path d="M7 5h10M7 8h10" opacity=".45"/>'],
    restless: ["Restless", "You can't move the same piece twice in a row.", '<path d="M5 9c2-4 9-5 12.5-1M19 5l-.8 3.8-3.8-.6M19 15c-2 4-9 5-12.5 1M5 19l.8-3.8 3.8.6"/>'],
    contrary: ["Contrary", "You can't move the kind of piece that they have just moved.", '<path d="M4 8h13M14 5l3 3-3 3M20 16H7M10 13l-3 3 3 3"/>'], homebody: ["Homebody", "Your king can't move, and you can't castle.", '<path d="M4 11.5 12 5l8 6.5M6.3 10V19h11.4v-9"/><path d="M12 10.5v4M10.3 12h3.4"/>'],
    nightqueen: ["Night Queen", "Your queen may only move to dark squares.", small(Q, -1, 6.5, 0.75) + '<path d="M20 9.5A4 4 0 1 1 15.5 4a3.3 3.3 0 0 0 4.5 5.5z"/>'], tiredrooks: ["Tired Rooks", "Your rooks move two squares at most.", small(R, -1.5, 6, 0.72) + '<path d="M15 5h4l-4 4.5h4"/>'], tiredbishops: ["Tired Bishops", "Your bishops move two squares at most.", small(B, -1.5, 6, 0.72) + '<path d="M15 5h4l-4 4.5h4"/>'],
    onward: ["Ever Onward", "Your pieces can't move backwards.", '<path d="M12 19V5M7 10l5-5 5 5"/><path class="no" d="M6 20h12"/>'],
    singlesteps: ["Small Steps", "Your pawns can't move two squares at once.", small(P, 0, 6.5, 0.68) + '<path d="M18 17v-3.5M16.5 15l1.5-1.5 1.5 1.5"/><path class="no" d="M18 9.5V4.5M16.5 6 18 4.5 19.5 6"/>'], humble: ["Humble Pawns", "Your pawns may only become knights.", small(P, -1.5, 6.5, 0.62) + small(N, 9.5, 6.5, 0.62) + '<path d="M9 7c1.5-2.5 4.5-2.5 6 0"/>'],
    stiffqueen: ["Stiff Queen", "Your queen can't move diagonally.", '<path d="M12 4v16M4 12h16"/><path class="no" d="m6.5 6.5 11 11M17.5 6.5l-11 11"/>'], haunted: ["Haunted Centre", "You can't move to d4, e4, d5 or e5.", '<path d="M7 19v-8a5 5 0 0 1 10 0v8l-1.7-1.5L13.7 19 12 17.5 10.3 19l-1.6-1.5z"/><circle cx="10.2" cy="11" r=".8"/><circle cx="13.8" cy="11" r=".8"/>'],
    dfile: ["Cursed File", "You can't move to the d-file.", '<path d="M4 5v14M8 5v14M16 5v14M20 5v14" opacity=".5"/><path class="no" d="M12 4v16M9.5 9.5l5 5M14.5 9.5l-5 5"/>'], laterise: ["Late Riser", "Your queen can't move in your first ten moves.", '<circle cx="12" cy="13" r="6.5"/><path d="M12 9.5V13l2.5 1.5M5 6.5 7.5 4M19 6.5 16.5 4"/>'],
    nosidestep: ["No Sidestep", "Your rooks and your queen can't move sideways. Castling is allowed.", '<path d="M12 5v14M9 8l3-3 3 3M9 16l3 3 3-3"/><path class="no" d="M4 12h4M16 12h4"/>'], patient: ["Patient Pawns", "You can't move a pawn in two of your moves in a row.", small(P, -1.5, 6, 0.7) + '<path d="M15 5h5M15 12h5M15.5 5c0 3 4 4 4 7M19.5 5c0 3-4 4-4 7"/>'],
    panic: ["Panic", "When your king is attacked and can move, it must move.", small(K, -1.5, 6, 0.74) + '<path class="no" d="M18 5v5.5M18 13.5v.2"/>'], royalwalk: ["Royal Walk", "In every fourth move of yours the king must move, if it can.", small(K, -2, 2, 0.7) + '<path d="M13 19.5h7M17.5 17l2.5 2.5-2.5 2.5"/><circle cx="14" cy="13" r=".8"/><circle cx="17" cy="13" r=".8"/><circle cx="20" cy="13" r=".8"/>'],
    lovestory: ["Love Story", "You lose when your queen is taken and you have no other.", small(Q, -1.5, 6.5, 0.72) + '<path class="no" d="M17 5.5c1.2-1.5 3.5-.8 3.5 1 0 1.7-2 2.8-3.5 4-1.5-1.2-3.5-2.3-3.5-4 0-1.8 2.3-2.5 3.5-1z"/>'], paperking: ["Paper King", "You lose as soon as an enemy piece stands next to your king.", small(K, 4.5, 5, 0.62) + '<rect x="4" y="4" width="16" height="16" rx="2" class="no" stroke-dasharray="2.5 2.5"/>'],
    numbers: ["Strength in Numbers", "You lose as soon as they have two men more than you. Every pawn and every piece counts as one.", '<circle cx="7" cy="9" r="1.8"/><circle cx="12" cy="7" r="1.8"/><circle cx="17" cy="9" r="1.8"/><path d="M4 17c0-3 1.3-4.5 3-4.5 1 0 1.7.4 2.2 1M9 15.5c0-3 1.3-5 3-5s3 2 3 5M14.8 13.5c.5-.6 1.2-1 2.2-1 1.7 0 3 1.5 3 4.5"/>'], lasttower: ["Last Tower", "You lose when both your rooks are gone.", R + '<path class="no" d="M4 19h2M18 19h2"/>'],
  };
  const HEAVY = { none: ["None", 0], light: ["Light", 1], medium: ["Medium", 2], heavy: ["Heavy", 3] }, KINDS = { P: "pawn", N: "knight", B: "bishop", R: "rook", Q: "queen", K: "king" }, MEN = ["", ...Object.values(KINDS)];
  const of = id => WORDS[id] || ["A drawback", "", '<circle cx="12" cy="12" r="7"/>'], pic = id => `<span class="bn-pic">${svg(of(id)[2])}</span>`;
  const bars = w => `<i class="bn-w ${w}" title="${HEAVY[w][0]}">${[1, 2, 3].map(i => `<s class="${i <= HEAVY[w][1] ? "on" : ""}"></s>`).join("")}</i>`;
  const nameOf = (st, c) => (st.players[c].bot ? "The bot" : st.players[c].name), me = st => (st.you === "both" ? st.turn : st.you), plays = st => ["w", "b", "both"].includes(st.you);

  /** What the drawback of this side asks for now, in a few words ("" when its text says it all). */
  function now(p, c) {
    const i = c === "b" ? 1 : 0, id = p && p.has[i] ? E.BENTS[p.has[i] - 1] : null; if (!id) return ""; const s = p.state(i), on = p.turn === i, sq = () => E.name(s - 1), many = (n, a) => `${n} ${a}${n === 1 ? "" : "s"}`;
    switch (id) {
      case "laterise": return s >= 10 ? "The queen may move" : `Queen asleep: ${many(10 - s, "move")}`;
      case "royalwalk": return s === 3 ? "Next: the king" : `King walks in ${4 - s}`;
      case "evens": return s ? "Next: you may capture" : "Next: no capture";
      case "onebite": return s ? "Next: no capture" : "";
      case "patient": return s ? "Next: no pawn" : "";
      case "restless": return s ? `Rests: ${sq()}` : "";
      case "contrary": return s && on ? `Now: no ${MEN[s]}` : "";
      case "norevenge": return s && on ? `Now: nothing on ${sq()}` : "";
      case "knightsfirst": return s ? "" : "No knights: all may capture";
      case "panic": return s === 1 ? "The king must move" : "";
      case "numbers": { const d = p.count[i ^ 1] - p.count[i]; return d === 1 ? "One behind: careful" : ""; }
      default: return "";
    }
  }
  const big = (id, w, more = "") => `${pic(id)}<span class="bn-t"><b>${of(id)[0]}</b><small>${of(id)[1]}</small></span>${w ? bars(w) : ""}${more}`;

  // ================================================================ choosing one of three (it lies over the board)
  let sel = null, open = "";                               // the card that is marked; the side that has uncovered the screen (two on one screen)
  function waiting(st) {
    const s = st.secret, w = s && s.waits; if (!w || !w.length || st.result || !st.ready) { sel = null; return ""; }
    if (!plays(st)) return '<div class="chosen"><h2>Both players are choosing their drawback</h2><div class="wait"><i></i></div></div>';
    const c = st.you === "both" ? (w.includes("w") ? "w" : "b") : st.you, o = other(c);
    if (!w.includes(c)) return `<div class="chosen bent-ok"><h2>${s.weights[c] === "none" ? "You play without a drawback" : "Your drawback"}</h2>${s.mine ? `<div class="bent on">${big(s.mine, s.weights[c])}</div>` : ""}<p>${esc(nameOf(st, o))} is still choosing.</p>${s.mine ? '<button class="btn" data-bn="again">Choose again</button>' : ""}</div>`;
    if (st.you === "both" && open !== `${st.game}:${c}`) return `<div class="curtain"><h2>${esc(st.players[c].name)} chooses a drawback</h2><p>${esc(st.players[o].name)}, look away. It stays secret until the game is over.</p><button class="btn gold big" data-bn="uncover" data-k="${st.game}:${c}">Show the three</button></div>`;
    if (!s.offers.includes(sel)) sel = null;
    return `<div class="bp"><div class="bp-in"><header><h2>Choose your drawback</h2><p>${s.weights[o] === "none" ? `${esc(nameOf(st, o))} plays without one.` : `Only you know it until the game is over.${st.you === "both" ? "" : ` ${esc(nameOf(st, o))} has ${s.weights[o] === s.weights[c] ? "one of the same weight" : `a ${s.weights[o]} one`}.`}`}</p></header>
      <div class="bp-cards">${s.offers.map((id, i) => `<button class="bent ${sel === id ? "on" : ""}" data-bent="${id}" aria-pressed="${sel === id}" style="--i:${i}">${big(id, s.weights[c])}</button>`).join("")}</div><button class="btn gold big" data-bn="take" ${sel ? "" : "disabled"}>${sel ? `Play with ${of(sel)[0]}` : "Choose one of the three"}</button></div></div>`;
  }
  /** What `waiting` shows depends on this. */
  const key = st => (st.secret ? `${st.secret.waits.join()}:${st.secret.mine}:${open}:${st.game}` : "");

  // ================================================================ the detective: what can the other side still have?
  const files = new Map();
  /** [{ id, out }] for this side, from every move that has been played. */
  function clues(st, c) {
    const pool = (st.secret.pools || {})[c] || []; if (!pool.length) return []; const at = (st.start || "").split(" ").slice(0, 6).join(" "), k = `${st.game}:${c}`; let f = files.get(k);
    if (!f || f.at !== at || f.done.length > st.ply || f.done.some((u, i) => u !== st.moves[i])) { f = { at, done: [], s: new E.Suspects(c === "b" ? 1 : 0, pool, at || undefined) }; if (files.size > 6) files.clear(); files.set(k, f); }
    for (let i = f.done.length; i < st.ply; i++) { f.s.on(st.moves[i]); f.done.push(st.moves[i]); } return f.s.list();
  }
  const watched = st => { const c = me(st); return X.S.detective && st.secret && plays(st) && st.secret.weights[other(c)] !== "none"; };
  function detective(st) {
    if (st.secret.both) return `<div class="bn-file">${both(st)}${handi(st)}</div>`; const c = other(me(st)), l = clues(st, c), left = l.filter(x => !x.out), gone = l.filter(x => x.out).sort((a, b) => b.out - a.out), no = n => `${Math.floor((n + 1) / 2)}${n % 2 ? "." : "..."} ${esc(st.sans[n - 1] || "")}`, row = x => `<li class="${x.out ? "out" : ""}">${pic(x.id)}<span><b>${of(x.id)[0]}</b><small>${x.out ? `Ruled out by ${no(x.out)}` : of(x.id)[1]}</small></span></li>`;
    return `<div class="bn-file"><p class="bn-sum">${left.length === 1 ? `<b>${esc(nameOf(st, c))}</b> can only have <b>${of(left[0].id)[0]}</b>.` : `<b>${left.length}</b> of ${l.length} ${st.secret.weights[c]} drawbacks fit the moves of <b>${esc(nameOf(st, c))}</b>.`}</p><ul>${left.map(row).join("")}</ul>${gone.length ? `<h4>Ruled out</h4><ul>${gone.map(row).join("")}</ul>` : ""}</div>`;
  }

  // ================================================================ beside the board: a line under each player
  function strip(st, c, p) {
    const s = st.secret; if (!s || !s.weights) return ""; const w = s.weights[c], end = s.both, id = end ? end[c] : c === me(st) ? s.mine : null;
    if (w === "none") return `<div class="bn none">${bars(w)}<span class="bn-t"><b>No drawback</b></span></div>`;
    if (id) { const cover = st.you === "both" && !end, n = end ? "" : now(p, c); return `<${cover ? "button" : "div"} class="bn own ${cover ? "cover" : ""} ${n ? "says" : ""}" title="${cover ? "Hold to see it" : esc(of(id)[1])}">${cover ? '<span class="bn-cov">Your drawback: hold to see it</span>' : ""}${pic(id)}<span class="bn-t"><b>${of(id)[0]}</b><small>${of(id)[1]}</small></span>${n ? `<em>${n}</em>` : ""}</${cover ? "button" : "div"}>`; }
    const l = watched(st) && c !== me(st) && !s.waits.length ? clues(st, c) : null, left = l && l.filter(x => !x.out), t = `<span class="bn-pic q">?</span><span class="bn-t"><b>${HEAVY[w][0]} drawback</b>${l ? `<small>${left.length === 1 ? `It must be ${of(left[0].id)[0]}` : `${left.length} of ${l.length} still possible`}</small>` : ""}</span>${bars(w)}`;
    return l ? `<button class="bn foe" data-bn="file" title="Open the detective's list">${t}</button>` : `<div class="bn foe">${t}</div>`;
  }

  // ================================================================ the end: both are shown, and the handicap for the next game
  const both = st => (st.secret && st.secret.both ? `<div class="bn-both">${["w", "b"].map(c => `<div><small>${esc(nameOf(st, c))}</small>${st.secret.both[c] ? `<div class="bent">${big(st.secret.both[c], st.players[c].was || st.secret.weights[c])}</div>` : '<div class="bent"><span class="bn-t"><b>No drawback</b></span></div>'}</div>`).join("")}</div>` : "");
  const chips = (who, on, attr) => `<div class="chips bn-ws" ${attr}="${who}">${Object.entries(HEAVY).map(([k, [n]]) => `<button type="button" class="chip ${k === on ? "on" : ""}" data-w="${k}" aria-pressed="${k === on}">${n}</button>`).join("")}</div>`;
  function handi(st) {
    if (!st.result || !plays(st)) return ""; const c = st.you === "both" ? "w" : st.you, o = other(c), a = st.players[c], b = st.players[o], you = st.you === "both" ? esc(a.name) : "You", they = esc(st.players[o].bot ? "The bot" : b.name);
    return `<div class="bn-next" id="bnNext"><h4>Handicap for the next game</h4>${a.host ? `<div class="bn-row"><span>${you}</span>${chips("mine", a.weight, "data-next")}</div><div class="bn-row"><span>${they}</span>${chips("theirs", b.weight, "data-next")}</div>` : `<p>You: ${HEAVY[a.weight][0].toLowerCase()}. ${they}: ${HEAVY[b.weight][0].toLowerCase()}.</p>`}</div>`;
  }
  /** Both can't be without a drawback: the other side then takes a medium one. */
  const pair = (l, i, w) => { const r = l.slice(); r[i] = w; if (r[0] === "none" && r[1] === "none") r[1 - i] = "medium"; return r; };

  // ================================================================ the lobby: how heavy for whom
  const valid = w => Array.isArray(w) && w.length === 2 && w.every(k => HEAVY[k]) && !(w[0] === "none" && w[1] === "none");
  const weights = L => (valid(L.weights) ? L.weights : ["medium", "medium"]);
  function stage(L) {
    const w = weights(L), m = L.mode, [a, b] = m === "local" ? ["White", "Black"] : ["You", m === "bot" ? "The bot" : m === "hall" ? "The other side" : "Your friend"], d = HEAVY[w[0]][1] - HEAVY[w[1]][1];
    return `<div class="opt bn-stage"><span>Handicap <b>${d ? (m === "local" ? "Uneven" : d > 0 ? "Harder for you" : "Easier for you") : "Even"}</b></span><div class="bn-row"><span>${a}</span>${chips("0", w[0], "data-heavy")}</div><div class="bn-row"><span>${b}</span>${chips("1", w[1], "data-heavy")}</div><p class="fine">${d ? "The stronger player takes the heavier drawback. Each of you still chooses one of three in secret." : "Each of you chooses one of three in secret. Is one of you stronger? Give that player a heavier one."}</p></div>`;
  }
  /** "Medium against light", for a request or an invitation: [the host's, the other side's], told to the other side when `turned`. */
  const said = (w, turned) => { if (!valid(w)) return ""; const [a, b] = turned ? [w[1], w[0]] : w, n = k => (k === "none" ? "no drawback" : `${k} drawback`); return a === b ? `${a} drawbacks` : `you: ${n(a)}, they: ${n(b)}`; };

  // ================================================================ in the analysis: both sides' drawbacks, to read or to choose
  function panel(p, free) {
    const ids = E.BENTS.map(id => [id, of(id)[0]]).sort((a, b) => a[1].localeCompare(b[1])), id = i => (p.has[i] ? E.BENTS[p.has[i] - 1] : "");
    return `<div class="bn-ana">${[1, 0].map(i => { const k = id(i), c = i ? "b" : "w", n = k ? now(p, c) : ""; return `<div class="bn ${k ? "" : "none"} ${n ? "says" : ""}"><i class="bn-side ${c}"></i>${k ? pic(k) : ""}${free ? `<label class="bn-t"><select data-side="${i}" aria-label="Drawback of ${i ? "Black" : "White"}"><option value="-">No drawback</option>${ids.map(([d, name]) => `<option value="${d}" ${d === k ? "selected" : ""}>${name}</option>`).join("")}</select><small>${k ? of(k)[1] : ""}</small></label>` : `<span class="bn-t"><b>${k ? of(k)[0] : "No drawback"}</b><small>${k ? of(k)[1] : ""}</small></span>`}${n ? `<em>${n.replace("you may", "may").replace("You must", "Must")}</em>` : ""}</div>`; }).join("")}</div>`;
  }
  /** The start of an analysis with another drawback for one side (0 White, 1 Black). */
  const withOne = (fen, side, id) => { const w = fen.trim().split(/\s+/), d = (w[6] || "-:-").split(":").slice(0, 2); d[side] = id; return [...w.slice(0, 6), d.join(":")].join(" "); };
  /** After a move: is the piece that has just moved only safe because their drawback forbids them to take it? */
  function shelter(p, u) {
    const i = p.turn, k = p.has[i], to = u.slice(2, 4), t = E.square(to), v = p.b[t] & 15; if (!k || v < 2 || v === 6 || p.over()) return ""; const f = p.barred().filter(m => m.slice(2, 4) === to); if (!f.length || p.legal().some(m => m.slice(2, 4) === to)) return "";
    return `${of(E.BENTS[k - 1])[0]} keeps ${i ? "Black" : "White"} from taking the ${MEN[v]} on ${to}.`;
  }

  // ================================================================ what is said
  const why = { "took the castling king": ["You took the king as it castled through your attack", "Your king was taken: it castled through an attack"], "broke the drawback": ["Their drawback lost them the game", "Your drawback lost you the game"], "no legal move": ["They had no move left", "You had no move left"], "only the kings are left": ["Only the kings are left"] };
  /** Why the game ended, or null when online.js has the words. */
  function says(st) {
    const r = st.result, w = r.winner, l = why[r.why]; if (!l) return null; if (!w) return l[0]; const o = other(w), d = r.why === "broke the drawback" && st.secret && st.secret.both && st.secret.both[o] ? `: ${of(st.secret.both[o])[0]}` : "";
    if (["w", "b"].includes(st.you)) return l[st.you === w ? 0 : 1] + d; const S = c => (c === "w" ? "White" : "Black"); return ({ "took the castling king": `${S(w)} took the king as it castled`, "broke the drawback": `${S(o)}'s drawback lost the game`, "no legal move": `${S(o)} had no move left` })[r.why] + d;
  }
  /** Why this piece (or this square) can't be used now; "" when it isn't the drawback. */
  function stuck(st, p, from, to) {
    if (!p || !st.secret.mine) return ""; const b = p.barred().filter(u => u.slice(0, 2) === from && (!to || u.slice(2, 4) === to)); if (!b.length) return ""; return `${of(st.secret.mine)[0]}: ${of(st.secret.mine)[1]}`;
  }

  function click(e, st) {
    const d = e.target.closest("[data-bent]"), b = e.target.closest("[data-bn]"), n = e.target.closest("[data-next] [data-w]");
    if (d) { sel = d.dataset.bent; X.snd("move"); X.over(true); return true; }
    if (n) { const c = st.you === "both" ? "w" : st.you, i = n.parentNode.dataset.next === "mine" ? 0 : 1, [mine, theirs] = pair([st.players[c].weight, st.players[other(c)].weight], i, n.dataset.w); X.send({ type: "handicap", mine, theirs }); X.snd("move"); return true; }
    if (!b) return false; const k = b.dataset.bn;
    if (k === "take" && sel) { b.disabled = true; if (!X.send({ type: "deck", cards: sel })) b.disabled = false; else X.snd("start"); } else if (k === "again") { sel = st.secret.mine; X.send({ type: "deck", cards: null }); } else if (k === "uncover") { open = b.dataset.k; X.over(true); } else if (k === "file") X.tab("detective"); return true;
  }
  return { init(x) { X = x; }, WORDS, HEAVY, of, pic, bars, waiting, key, strip, detective, watched, both, handi, stage, weights, pair, valid, said, panel, withOne, shelter, says, stuck, click, now, clues };
})();
