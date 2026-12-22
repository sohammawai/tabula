/* Position editor and odds games. Set up any legal position and analyse it or play it against a
   bot; or start a game where one side is missing a piece (a handicap). */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const { $, esc, LEVELS } = T;
  const sheet = T.makeSheet("editorSheet", "Board editor", "wide editor");
  const FILES = "abcdefgh", PIECES = ["K", "Q", "R", "B", "N", "P"];
  let pos = {}, turn = "w", brush = "wP", orient = "w", level = T.S.level, tab = "odds";
  let odds = { who: "bot", piece: "q", color: "w" };

  const fromFen = fen => {
    const out = {}, rows = fen.split(" ")[0].split("/");
    rows.forEach((row, r) => { let c = 0; for (const ch of row) { if (/\d/.test(ch)) c += +ch; else { out[FILES[c] + (8 - r)] = (ch === ch.toUpperCase() ? "w" : "b") + ch.toUpperCase(); c++; } } });
    return out;
  };
  function castling() {
    let s = "";
    if (pos.e1 === "wK") { if (pos.h1 === "wR") s += "K"; if (pos.a1 === "wR") s += "Q"; }
    if (pos.e8 === "bK") { if (pos.h8 === "bR") s += "k"; if (pos.a8 === "bR") s += "q"; }
    return s || "-";
  }
  function toFen() {
    const rows = [];
    for (let r = 8; r >= 1; r--) {
      let row = "", gap = 0;
      for (const f of FILES) { const p = pos[f + r]; if (!p) { gap++; continue; } if (gap) { row += gap; gap = 0; } row += p[0] === "w" ? p[1] : p[1].toLowerCase(); }
      rows.push(row + (gap || ""));
    }
    return `${rows.join("/")} ${turn} ${castling()} - 0 1`;
  }
  // a side with no king: how that side wins and loses
  function kinglessNote(fen) {
    const b = fen.split(" ")[0], none = [!b.includes("K") && "White", !b.includes("k") && "Black"].filter(Boolean);
    if (!none.length) return "";
    return ` ${none.join(" and ")} ${none.length > 1 ? "have" : "has"} no king: ${none.length > 1 ? "they" : "it"} can't be checked, and a side without a king loses when all its pieces are captured.`;
  }
  // null if the position can be played, else what is wrong with it
  function problem(fen) {
    const b = fen.split(" ")[0], n = ch => (b.match(new RegExp(ch, "g")) || []).length;
    // Any position can be played: a side may have no king (it then can't be checked, and loses when all its pieces are
    // captured), pawns may stand anywhere and in any number.
    if (n("K") > 1 || n("k") > 1) return "A side can have at most one king.";
    if (!/[a-z]/.test(b) || !/[A-Z]/.test(b)) return "Each side needs at least one piece.";
    const v = new Chess().validate_fen(fen);
    if (!v.valid) return "That is not a position chess allows.";
    const parts = fen.split(" "); parts[1] = parts[1] === "w" ? "b" : "w"; parts[2] = "-";
    try { if (new Chess(parts.join(" ")).in_check()) return `${parts[1] === "w" ? "White" : "Black"} is in check but it is not their move.`; } catch (e) { return "That is not a position chess allows."; }
    const c = new Chess(fen);
    if (c.game_over()) return c.in_checkmate() ? (c.wiped_out() ? "The side to move has no pieces left." : "This position is already checkmate.") : "This position is already a draw.";
    return null;
  }
  // the starting position with one piece removed for the side giving odds
  function oddsFen(color, piece) {
    const p = fromFen(T.START), rank = color === "w" ? 1 : 8, pr = color === "w" ? 2 : 7;
    const sq = { q: "d" + rank, r: "a" + rank, n: "b" + rank, b: "c" + rank, p: "f" + pr }[piece];
    delete p[sq];
    const keep = pos, kt = turn; pos = p; turn = "w";
    const fen = toFen(); pos = keep; turn = kt;
    return fen;
  }

  const botSelect = () => `<label class="ed-bot"><span>Against</span><select id="edLevel">${[...T.SF_LINE, ...T.STYLE_LINE, ...T.SIGNATURE_LINE, ...T.TABULA_LINE, ...T.CUSTOM_LINE()].map(i => `<option value="${i}" ${i === level ? "selected" : ""}>${esc(LEVELS[i].name)} · ${esc(LEVELS[i].gtag || LEVELS[i].tag)}</option>`).join("")}</select></label>`;
  function board() {
    let h = "";
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const sq = orient === "w" ? FILES[c] + (8 - r) : FILES[7 - c] + (r + 1), p = pos[sq], f = FILES.indexOf(sq[0]), rk = +sq[1];
      h += `<button class="${(f + rk) % 2 ? "d" : "l"}" data-sq="${sq}" aria-label="${sq}${p ? " " + p : ""}">${p ? T.pieceSvg(p[0], p[1].toLowerCase()) : ""}</button>`;
    }
    return `<div class="ed-board">${h}</div>`;
  }
  function paint() {
    const tabs = `<div class="seg histtabs">${[["odds", "Odds game"], ["setup", "Set up a position"]].map(([k, l]) => `<button data-tab="${k}" class="${tab === k ? "on" : ""}">${l}</button>`).join("")}</div>`;
    if (tab === "odds") {
      const names = { q: "the queen", r: "a rook", b: "a bishop", n: "a knight", p: "the f-pawn" };
      const giver = odds.who === "bot" ? T.other(odds.color) : odds.color, fen = oddsFen(giver, odds.piece);
      sheet.body.innerHTML = tabs +
        `<p class="tip">A handicap game: one side starts without a piece. A good way to get a real fight out of a bot that is too strong, or too weak.</p>` +
        `<div class="ed-odds"><div>${T.miniBoard(fen, { orient: odds.color, cls: "big" })}</div><div class="ed-opts">` +
        `<div><div class="glabel">Who gives the odds</div><div class="chips" data-o="who">${[["bot", "The bot plays without"], ["you", "You play without"]].map(([k, l]) => `<button data-v="${k}" class="${odds.who === k ? "on" : ""}">${l}</button>`).join("")}</div></div>` +
        `<div><div class="glabel">The piece</div><div class="chips" data-o="piece">${Object.entries(names).map(([k, l]) => `<button data-v="${k}" class="${odds.piece === k ? "on" : ""}">${l[0].toUpperCase() + l.slice(1)}</button>`).join("")}</div></div>` +
        `<div><div class="glabel">You play</div><div class="chips" data-o="color">${[["w", "White"], ["b", "Black"]].map(([k, l]) => `<button data-v="${k}" class="${odds.color === k ? "on" : ""}">${l}</button>`).join("")}</div></div>` +
        botSelect() + `<button class="btn big primary" id="oddsGo">Play: ${odds.who === "bot" ? esc(LEVELS[level].name) + " without " + names[odds.piece] : "you without " + names[odds.piece]}</button>` +
        `<p class="tip">Odds games are kept in Your games but do not count for the ladder.</p></div></div>`;
      return;
    }
    const fen = toFen(), bad = problem(fen);
    const pal = c => PIECES.map(t => `<button class="${brush === c + t ? "on" : ""}" data-brush="${c + t}" aria-label="${c === "w" ? "White" : "Black"} ${t}">${T.pieceSvg(c, t.toLowerCase())}</button>`).join("");
    sheet.body.innerHTML = tabs + `<div class="ed-wrap"><div>${board()}</div><div class="ed-side">` +
      `<div class="ed-pal">${pal("w")}${pal("b")}<button class="${brush === "x" ? "on" : ""} erase" data-brush="x" title="Eraser"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>` +
      `<p class="tip">Pick a piece, then click squares to place it. Click a square holding the same piece to clear it.</p>` +
      `<div class="chips" data-ed="turn">${[["w", "White to move"], ["b", "Black to move"]].map(([k, l]) => `<button data-v="${k}" class="${turn === k ? "on" : ""}">${l}</button>`).join("")}</div>` +
      `<div class="ed-row"><button class="btn small" data-ed="start">Starting position</button><button class="btn small" data-ed="clear">Clear</button><button class="btn small" data-ed="flip">Flip</button><button class="btn small" data-ed="current">Copy the board</button></div>` +
      `<label class="ed-fen"><span>FEN</span><input id="edFen" type="text" value="${esc(fen)}" spellcheck="false" autocomplete="off"></label>` +
      `<p class="ed-msg ${bad ? "no" : "ok"}">${bad ? esc(bad) : "This position can be played. Castling is allowed wherever a king and rook stand on their starting squares." + kinglessNote(fen)}</p>` +
      botSelect() +
      `<div class="ed-row"><button class="btn big" data-ed="analyse" ${bad ? "disabled" : ""}>Analyse</button><button class="btn big primary" data-ed="play" ${bad ? "disabled" : ""}>Play as ${turn === "w" ? "White" : "Black"}</button><button class="btn big" data-ed="playother" ${bad ? "disabled" : ""}>Play as ${turn === "w" ? "Black" : "White"}</button></div></div></div>`;
  }
  sheet.body.onchange = e => {
    if (e.target.id === "edLevel") { level = +e.target.value; paint(); }
    if (e.target.id === "edFen") {
      const f = e.target.value.trim(), v = new Chess().validate_fen(f);
      if (!v.valid) { T.toast("That FEN is not valid"); return; }
      pos = fromFen(f); turn = f.split(" ")[1] === "b" ? "b" : "w"; paint();
    }
  };
  sheet.body.onclick = e => {
    const t = e.target.closest("[data-tab]"); if (t) { tab = t.dataset.tab; paint(); return; }
    const o = e.target.closest("[data-o] button"); if (o) { odds[o.parentElement.dataset.o] = o.dataset.v; paint(); return; }
    if (e.target.closest("#oddsGo")) {
      const giver = odds.who === "bot" ? T.other(odds.color) : odds.color;
      sheet.close(); T.newGame({ fen: oddsFen(giver, odds.piece), level, color: odds.color, tc: T.S.tc }); return;
    }
    const br = e.target.closest("[data-brush]"); if (br) { brush = br.dataset.brush; paint(); return; }
    const sq = e.target.closest("[data-sq]");
    if (sq) { const s = sq.dataset.sq; if (brush === "x" || pos[s] === brush) delete pos[s]; else pos[s] = brush; paint(); return; }
    const tn = e.target.closest('[data-ed="turn"] button'); if (tn) { turn = tn.dataset.v; paint(); return; }
    const b = e.target.closest("button[data-ed]"); if (!b || b.disabled) return;
    const a = b.dataset.ed;
    if (a === "start") { pos = fromFen(T.START); turn = "w"; paint(); }
    else if (a === "clear") { pos = {}; paint(); }
    else if (a === "flip") { orient = T.other(orient); paint(); }
    else if (a === "current") { const f = (T.state().viewPly === null ? T.state().game : T.positionAt(T.state().viewPly)).fen(); pos = fromFen(f); turn = f.split(" ")[1]; paint(); }
    else if (a === "analyse") { sheet.close(); T.loadPosition(toFen(), [], "Custom position"); }
    else if (a === "play" || a === "playother") { const col = a === "play" ? turn : T.other(turn); sheet.close(); T.newGame({ fen: toFen(), level, color: col, tc: "none" }); }
  };
  function open() { if (!Object.keys(pos).length) pos = fromFen(T.START); level = T.S.level; paint(); sheet.open(); }
  T.hub.add({ order: 60, title: "Board editor", desc: "Odds games, and any position you set up", open,
    icon: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 12h16M12 4v16"/></svg>' });
  T.editor = { toFen, problem, oddsFen, open, _set: (p, t) => { pos = fromFen(p); turn = t || "w"; } };
})();
