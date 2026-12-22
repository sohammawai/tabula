/* Three-check: chess where three checks win (checkmate still wins). One screen, three modes:
   Play against the engine, Analyse a position (engine lines that deepen while you look), and a
   Position set (paste or load many positions, the engine works through them, results to open or export).
   The rules run here with chess.js plus a check count for each side; the engine is engine/threecheck.py
   on the server (Tabula's own three-check search, or Fairy-Stockfish when installed). */
(() => {
  "use strict";
  const T = window.Tabula; if (!T || !window.Chess) return;
  const { $, $$, esc, S } = T;
  const FILES = "abcdefgh";
  const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  const DEF = { mode: "play", side: "w", level: 12, think: 1, mpv: 3, setText: "", setSecs: 3, setLines: 3 };
  const cfg = () => ({ ...DEF, ...(S.tc3 || {}) });
  const put = (k, v) => { S.tc3 = { ...cfg(), [k]: v }; T.save(); };
  const sheet = T.makeSheet("tc3Sheet", "Three-check", "dash sig-3c");
  async function api(url, body) {           // the server's JSON; errors carry its message
    const r = await fetch(url, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `The server answered ${r.status}.`);
    return j;
  }

  // ------------------------------------------------------------------ positions and the rules
  // A line of play: the start position (plain FEN + checks already given) and the moves from it.
  let line = { start: START, given: { w: 0, b: 0 }, moves: [] };   // moves: {uci, san, fen, given, check}
  let ply = 0;                 // the position shown: after `ply` moves
  let orient = "w";
  let sel = null, drag = null, promo = null;
  let game = null;             // play mode: {you, over, thinking}
  let info = { engine: "", fairy: false };

  const posAt = n => n === 0 ? { fen: line.start, given: line.given } : { fen: line.moves[n - 1].fen, given: line.moves[n - 1].given };
  const cur = () => posAt(ply);
  // the 3-check FEN the server reads: checks still needed, "3+3", after the en-passant field
  function tcFen(p) {
    const f = p.fen.split(" ");
    return [f[0], f[1], f[2], f[3], `${3 - p.given.w}+${3 - p.given.b}`, f[4] || 0, f[5] || 1].join(" ");
  }
  // a FEN from the server (or typed) -> {fen, given}; both check styles, or a plain FEN
  function readFen(text) {
    let t = String(text || "").trim().replace(/\s+/g, " ");
    if (!t || /^start(pos)?$/i.test(t)) return { fen: START, given: { w: 0, b: 0 } };
    let given = { w: 0, b: 0 };
    let m = t.match(/\s\+(\d)\+(\d)$/);                       // lichess: checks given, at the end
    if (m) { given = { w: +m[1], b: +m[2] }; t = t.slice(0, m.index); }
    const f = t.split(" ");
    const i = f.findIndex((x, k) => k >= 3 && /^\d\+\d$/.test(x));   // python-chess: checks needed
    if (i >= 0) { const [a, b] = f[i].split("+").map(Number); given = { w: 3 - a, b: 3 - b }; f.splice(i, 1); }
    while (f.length < 6) f.push(f.length === 4 ? "0" : f.length === 5 ? "1" : "-");
    const fen = f.slice(0, 6).join(" ");
    const c = new Chess();
    if (!c.load(fen)) throw new Error("That is not a legal position.");
    if (given.w > 2 || given.b > 2) throw new Error("A side with three checks has already won.");
    return { fen: c.fen(), given };
  }
  function chessAt(n) {                        // chess.js at a ply, with the line's history (repetitions)
    const c = new Chess(line.start);
    for (let i = 0; i < n; i++) c.move(line.moves[i].san);
    return c;
  }
  // the game's state at a ply: over? why?
  function statusAt(n) {
    const p = posAt(n), c = new Chess(p.fen);
    if (p.given.w >= 3) return { over: "1-0", why: "White gave three checks" };
    if (p.given.b >= 3) return { over: "0-1", why: "Black gave three checks" };
    if (c.in_checkmate()) return c.turn() === "w" ? { over: "0-1", why: "Checkmate" } : { over: "1-0", why: "Checkmate" };
    if (c.in_stalemate()) return { over: "½-½", why: "Stalemate" };
    const boardOnly = p.fen.split(" ")[0].replace(/[^a-zA-Z]/g, "");
    if (boardOnly.length === 2) return { over: "½-½", why: "Only the kings are left" };
    if (+p.fen.split(" ")[4] >= 100) return { over: "½-½", why: "Fifty moves without a capture or a pawn move" };
    if (n > 0 && chessAt(n).in_threefold_repetition()) return { over: "½-½", why: "The same position three times" };
    return null;
  }
  function play(m) {                         // m: {from, to, promotion}; plays at the shown ply (cuts the line there)
    const p = cur(), c = new Chess(p.fen);
    const mv = c.move({ from: m.from, to: m.to, promotion: m.promotion || "q" });
    if (!mv) return false;
    const check = c.in_check();
    const given = { ...p.given };
    if (check) given[mv.color] += 1;
    line.moves = line.moves.slice(0, ply);
    line.moves.push({ uci: mv.from + mv.to + (mv.promotion || ""), san: mv.san.replace(/[+#]$/, "") + (given[mv.color] >= 3 || c.in_checkmate() ? "#" : check ? "+" : ""),
      fen: c.fen(), given, check, color: mv.color });
    ply = line.moves.length;
    T.sound && T.sound(mv.captured ? "capture" : check ? "check" : "move");
    return true;
  }
  function setLine(p) { line = { start: p.fen, given: { ...p.given }, moves: [] }; ply = 0; sel = null; }

  // ------------------------------------------------------------------ the board
  function boardHtml() {
    const p = cur(), c = new Chess(p.fen), rows = c.board();
    const last = ply > 0 ? line.moves[ply - 1] : null;
    const lastSq = last ? [last.uci.slice(0, 2), last.uci.slice(2, 4)] : [];
    const targets = sel ? c.moves({ square: sel, verbose: true }).map(m => m.to) : [];
    const kingInCheck = c.in_check() ? findKing(rows, c.turn()) : null;
    let html = "";
    for (let i = 0; i < 64; i++) {
      const r = orient === "w" ? Math.floor(i / 8) : 7 - Math.floor(i / 8);
      const f = orient === "w" ? i % 8 : 7 - (i % 8);
      const sq = FILES[f] + (8 - r), pc = rows[r][f];
      const cls = ["t3-sq", (r + f) % 2 ? "d" : "l"];
      if (lastSq.includes(sq)) cls.push("last");
      if (sel === sq) cls.push("sel");
      if (targets.includes(sq)) cls.push(pc ? "cap" : "to");
      if (kingInCheck === sq) cls.push("chk");
      const coordF = (orient === "w" ? r === 7 : r === 0) ? `<em class="cf">${FILES[f]}</em>` : "";
      const coordR = (orient === "w" ? f === 0 : f === 7) ? `<em class="cr">${8 - r}</em>` : "";
      html += `<div class="${cls.join(" ")}" data-sq="${sq}">${coordF}${coordR}${pc ? `<span class="t3-pc" data-sq="${sq}">${T.pieceSvg(pc.color, pc.type)}</span>` : ""}</div>`;
    }
    return html;
  }
  function findKing(rows, color) {
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) { const p = rows[r][f]; if (p && p.type === "k" && p.color === color) return FILES[f] + (8 - r); }
    return null;
  }
  function sqCenter(sq) {
    const f = FILES.indexOf(sq[0]), r = 8 - +sq[1];
    const x = orient === "w" ? f : 7 - f, y = orient === "w" ? r : 7 - r;
    return [x * 12.5 + 6.25, y * 12.5 + 6.25];
  }
  function arrowSvg(list) {      // list: [{uci, w (0..1)}], in % of the board
    if (!list.length) return "";
    return `<svg class="t3-arrows" viewBox="0 0 100 100" aria-hidden="true"><defs><marker id="t3ah" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="2.6" markerHeight="2.6" orient="auto"><path d="M0 0 10 5 0 10z" fill="currentColor"/></marker></defs>` +
      list.map((a, i) => {
        const [x1, y1] = sqCenter(a.uci.slice(0, 2)), [x2, y2] = sqCenter(a.uci.slice(2, 4));
        const dx = x2 - x1, dy = y2 - y1, d = Math.hypot(dx, dy) || 1, k = (d - 3.2) / d;
        return `<line class="a${i}" x1="${x1}" y1="${y1}" x2="${(x1 + dx * k).toFixed(2)}" y2="${(y1 + dy * k).toFixed(2)}" stroke-width="${(2.3 - i * 0.55).toFixed(2)}" marker-end="url(#t3ah)"/>`;
      }).join("") + "</svg>";
  }
  function pips(color) {
    const g = cur().given[color];
    return `<div class="t3-pips ${color}" role="img" aria-label="${color === "w" ? "White" : "Black"} has given ${g} check${g === 1 ? "" : "s"} of three">` +
      `<span class="t3-who">${color === "w" ? "White" : "Black"}</span>` +
      [0, 1, 2].map(i => `<i class="${i < g ? "on" : ""}${i === g - 1 && ply > 0 && line.moves[ply - 1].check && line.moves[ply - 1].color === color ? " new" : ""}"></i>`).join("") +
      `<b>${g}<small>/3</small></b></div>`;
  }
  function evalBar(res) {
    let w = 50, label = "";
    const ln = res && res.lines && res.lines[0];
    if (res && res.over) { w = res.over.result === "1-0" ? 100 : res.over.result === "0-1" ? 0 : 50; }
    else if (ln) {
      const side = res.turn === "w" ? 1 : -1;
      if (ln.win != null) { const n = ln.win * side; w = n > 0 ? 100 : 0; label = `${n > 0 ? "W" : "B"}#${Math.abs(ln.win)}`; }
      else { const cp = ln.cp * side; w = 50 + 50 * (2 / (1 + Math.exp(-cp / 260)) - 1); label = (cp >= 0 ? "+" : "−") + Math.abs(cp / 100).toFixed(1); }
    }
    const top = orient === "w" ? 100 - w : w;
    return `<div class="t3-evbar${orient === "b" ? " flip" : ""}" role="img" aria-label="Evaluation ${label || "not yet"}"><i style="height:${top.toFixed(1)}%"></i></div>`;
  }

  // ------------------------------------------------------------------ the screen
  let think = null;          // latest live analysis
  let pollT = 0, setPollT = 0;
  let batch = null;          // the position set's snapshot

  function hero() {
    const c = cfg();
    const modes = [["play", "Play"], ["analyse", "Analyse"], ["set", "Position set"]];
    return `<header class="sg-hero t3-hero"><div class="bav sig t3av" aria-hidden="true">${ICON}</div>` +
      `<div class="sg-id"><h2 class="nm-title">Three-check</h2><p>Check the king three times and you win; checkmate still wins too. Engine: <b>${esc(info.engine || "…")}</b>${info.fairy ? "" : ` <button class="t3-link" data-a="engines">stronger engine?</button>`}</p></div>` +
      `<div class="sg-acts"><div class="seg sg-seg t3-modes" role="tablist">${modes.map(([v, l]) => `<button role="tab" data-mode="${v}" class="${c.mode === v ? "on" : ""}" aria-selected="${c.mode === v}">${l}</button>`).join("")}</div></div></header>`;
  }
  function paint() {
    const c = cfg();
    sheet.body.innerHTML = hero() + (c.mode === "set" ? setView() : `<div class="t3-main">${boardView()}<div class="t3-side">${c.mode === "play" ? playPanel() : analysePanel()}</div></div>`);
    if (c.mode !== "set") bindBoard();
  }
  function boardView() {
    const top = orient === "w" ? "b" : "w", bot = orient === "w" ? "w" : "b";
    const showEval = cfg().mode === "analyse";
    const arrows = showEval && think && think.lines && think.fen === tcFen(cur()) ? think.lines.slice(0, 3).map(l => ({ uci: l.uci })) : [];
    return `<div class="t3-boardcol">${pips(top)}<div class="t3-boardrow">${showEval ? evalBar(think && think.fen === tcFen(cur()) ? think : null) : ""}` +
      `<div class="t3-board" id="t3Board">${boardHtml()}${arrowSvg(arrows)}${promo ? promoHtml() : ""}</div></div>${pips(bot)}` +
      `<div class="t3-nav"><button class="btn icon ghost" data-nav="first" aria-label="First move"><svg viewBox="0 0 24 24"><path d="M6 5v14M18 6l-8 6 8 6z"/></svg></button>` +
      `<button class="btn icon ghost" data-nav="prev" aria-label="Previous move"><svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg></button>` +
      `<button class="btn icon ghost" data-nav="next" aria-label="Next move"><svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg></button>` +
      `<button class="btn icon ghost" data-nav="last" aria-label="Last move"><svg viewBox="0 0 24 24"><path d="M18 5v14M6 6l8 6-8 6z"/></svg></button>` +
      `<button class="btn icon ghost" data-nav="flip" aria-label="Flip the board"><svg viewBox="0 0 24 24"><path d="M7 4v13l-3-3M17 20V7l3 3"/></svg></button></div></div>`;
  }
  function movesHtml() {
    if (!line.moves.length) return `<p class="t3-empty">No moves yet.</p>`;
    const startBlack = line.start.split(" ")[1] === "b";
    let n = +line.start.split(" ")[5] || 1, out = "", i = 0;
    if (startBlack) { out += `<span class="t3-no">${n}.</span><span class="t3-m dim">…</span>`; }
    for (const m of line.moves) {
      i++;
      if (m.color === "w") out += `<span class="t3-no">${n}.</span>`;
      out += `<button class="t3-m${i === ply ? " cur" : ""}${m.check ? " chk" : ""}" data-ply="${i}">${T.fmtSan ? T.fmtSan(m.san, m.color) : esc(m.san)}</button>`;
      if (m.color === "b") n++;
    }
    return `<div class="t3-moves">${out}</div>`;
  }
  function statusLine() {
    const st = statusAt(ply);
    if (st) return `<div class="t3-result"><b>${st.over}</b><span>${esc(st.why)}</span></div>`;
    const c = new Chess(cur().fen), turn = c.turn() === "w" ? "White" : "Black";
    if (game && cfg().mode === "play") {
      if (game.thinking) return `<div class="t3-status"><i class="t3-dot"></i>The engine is thinking…</div>`;
      if (ply < line.moves.length) return `<div class="t3-status">Looking back at move ${Math.ceil(ply / 2)}. <button class="t3-link" data-nav="last">Back to the game</button></div>`;
      return `<div class="t3-status">${c.turn() === game.you ? "Your move" : `${turn} to move`}${c.in_check() ? " — you are in check" : ""}.</div>`;
    }
    return `<div class="t3-status">${turn} to move${c.in_check() ? ", in check" : ""}.</div>`;
  }
  const levelWord = l => l >= 20 ? "Full strength" : l >= 16 ? "Strong" : l >= 11 ? "Club" : l >= 6 ? "Casual" : "Beginner";
  function playPanel() {
    const c = cfg();
    return `<section class="nm-panel t3-panel"><h3>Play</h3>` + statusLine() +
      `<div class="t3-setrow"><span>You play</span><div class="seg sg-seg">${[["w", "White"], ["b", "Black"], ["r", "Random"]].map(([v, l]) => `<button data-k="side" data-v="${v}" class="${c.side === v ? "on" : ""}">${l}</button>`).join("")}</div></div>` +
      `<label class="t3-setrow"><span>Engine strength</span><input type="range" min="1" max="20" step="1" value="${c.level}" data-k="level" aria-label="Engine strength"><output>${c.level} · ${levelWord(c.level)}</output></label>` +
      `<label class="t3-setrow"><span>Time per move</span><input type="range" min="0.5" max="10" step="0.5" value="${c.think}" data-k="think" aria-label="Time per move"><output>${c.think} s</output></label>` +
      `<div class="t3-acts"><button class="btn primary" data-a="new">New game</button><button class="btn" data-a="takeback"${!game || !line.moves.length || game.thinking ? " disabled" : ""}>Take back</button>` +
      `<button class="btn ghost" data-a="toAnalyse"${line.moves.length ? "" : " disabled"}>Analyse this game</button></div>` +
      `<h4>Moves</h4>${movesHtml()}</section>`;
  }
  function linesHtml() {
    const here = tcFen(cur());
    const st = statusAt(ply);
    if (st) return `<p class="t3-empty">The game is over here: ${esc(st.why.toLowerCase())}.</p>`;
    if (!think || think.fen !== here) return `<p class="t3-empty">${think && think.running ? "Starting…" : "Press Start to see the engine's best lines."}</p>`;
    if (think.error) return `<p class="t3-empty">${esc(think.error)}</p>`;
    if (!think.lines || !think.lines.length) return `<p class="t3-empty">Thinking…</p>`;
    const side = think.turn === "w" ? 1 : -1;
    return `<ol class="t3-lines">` + think.lines.map((l, i) => {
      let sc, cls = "";
      if (l.win != null) { const n = l.win * side; sc = `${n > 0 ? "White" : "Black"} wins in ${Math.abs(l.win)}`; cls = n > 0 ? "w" : "b"; }
      else { const v = l.cp * side / 100; sc = (v >= 0 ? "+" : "−") + Math.abs(v).toFixed(2); cls = v > 0.35 ? "w" : v < -0.35 ? "b" : ""; }
      const pv = l.pv.slice(0, 12).map((s, k) => `<button class="t3-pvm" data-pv="${i}" data-k="${k}">${esc(s)}</button>`).join(" ");
      return `<li><span class="t3-sc ${cls}">${sc}</span><div class="t3-pv">${pv}</div></li>`;
    }).join("") + `</ol><p class="t3-meta">${esc(think.engine || "")} · depth ${think.depth || 0}${think.nodes ? ` · ${Number(think.nodes).toLocaleString()} positions` : ""}${think.running ? " · still thinking" : ""}</p>`;
  }
  function analysePanel() {
    const c = cfg(), here = cur();
    const running = think && think.running && think.fen === tcFen(here);
    return `<section class="nm-panel t3-panel"><div class="t3-ph"><h3>Engine</h3>` +
      `<div class="seg sg-seg" aria-label="Lines">${[1, 3, 5].map(n => `<button data-k="mpv" data-v="${n}" class="${c.mpv === n ? "on" : ""}">${n} line${n > 1 ? "s" : ""}</button>`).join("")}</div>` +
      `<button class="btn ${running ? "" : "primary"}" data-a="${running ? "stop" : "start"}">${running ? "Stop" : "Start"}</button></div>` +
      `${think && think.verdict && think.fen === tcFen(here) ? `<p class="t3-verdict">${esc(think.verdict)}</p>` : ""}` +
      `<div id="t3Lines">${linesHtml()}</div></section>` +
      `<section class="nm-panel t3-panel"><h3>Position</h3>${statusLine()}` +
      `<div class="t3-checkset">${["w", "b"].map(col => `<div class="t3-cs"><span>${col === "w" ? "White" : "Black"} has given</span><div class="t3-step"><button class="btn icon ghost" data-chk="${col}" data-d="-1" aria-label="One check fewer">−</button><b>${here.given[col]}</b><button class="btn icon ghost" data-chk="${col}" data-d="1" aria-label="One check more">+</button></div></div>`).join("")}</div>` +
      `<label class="t3-fen"><span>FEN</span><input id="t3Fen" value="${esc(tcFen(here))}" spellcheck="false" autocomplete="off"></label>` +
      `<div class="t3-acts"><button class="btn" data-a="loadFen">Load</button><button class="btn ghost" data-a="copyFen">Copy</button><button class="btn ghost" data-a="reset">Start position</button></div>` +
      `<h4>Moves</h4>${movesHtml()}</section>`;
  }

  // ------------------------------------------------------------------ the position set
  function setView() {
    const c = cfg(), b = batch || { items: [] };
    const running = b.running;
    const done = b.done || 0, total = (b.items || []).length;
    return `<div class="t3-set">` +
      `<section class="nm-panel t3-in"><h3>Positions</h3><p class="nm-sub">One per line: a FEN with the checks still needed (<code>… w KQkq - 3+3 0 1</code>), lichess's style with the checks given at the end (<code>… 0 1 +1+0</code>), a plain FEN, or <code>startpos moves e2e4 e7e5</code>. Add a name after <code> ; </code>.</p>` +
      `<textarea id="t3Text" rows="9" spellcheck="false" placeholder="startpos ; the start&#10;r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR w KQkq - 3+3 2 3 ; Qxf7 threat"${running ? " disabled" : ""}>${esc(c.setText)}</textarea>` +
      `<div class="t3-setgrid"><label class="t3-setrow"><span>Time per position</span><input type="range" min="1" max="60" step="1" value="${c.setSecs}" data-k="setSecs"${running ? " disabled" : ""}><output>${c.setSecs} s</output></label>` +
      `<div class="t3-setrow"><span>Lines per position</span><div class="seg sg-seg">${[1, 3, 5].map(n => `<button data-k="setLines" data-v="${n}" class="${c.setLines === n ? "on" : ""}"${running ? " disabled" : ""}>${n}</button>`).join("")}</div></div></div>` +
      `<div class="t3-acts">${running ? `<button class="btn" data-a="setStop">Stop</button>` : `<button class="btn primary" data-a="setGo">Analyse all</button>`}` +
      `<label class="btn ghost t3-file">Load a file<input type="file" accept=".txt,.fen,.epd,.csv,text/plain" id="t3File"></label>` +
      `<button class="btn ghost" data-a="setCsv"${done ? "" : " disabled"}>Export CSV</button><button class="btn ghost" data-a="setClear"${total && !running ? "" : " disabled"}>Clear results</button>` +
      `<span class="t3-count" id="t3Count"></span></div></section>` +
      `<section class="nm-panel t3-out" id="t3Out">${setResults()}</section></div>`;
  }
  function setResults() {
    const b = batch || { items: [] }, items = b.items || [];
    if (!items.length) return `<h3>Results</h3><p class="t3-empty">Paste positions on the left and press Analyse all. Results stay here until you clear them, even if you close Tabula.</p>`;
    const done = b.done || 0, total = items.length;
    const eta = b.running ? Math.max(0, (total - done) * (b.seconds || 3)) : 0;
    const head = `<div class="t3-oh"><h3>Results</h3><span>${done} of ${total}${b.paused ? " · paused (engines off, or the performance level)" : b.running ? ` · about ${eta < 90 ? Math.ceil(eta) + " s" : Math.ceil(eta / 60) + " min"} left` : ""}${b.engine ? ` · ${esc(b.engine)}` : ""}</span></div>` +
      `<div class="t3-prog"><i style="width:${(100 * done / total).toFixed(1)}%"></i></div>`;
    return head + `<div class="t3-rows">` + items.map((it, i) => {
      const name = it.label || `Position ${i + 1}`;
      if (it.error) return `<div class="t3-row bad"><div class="t3-rn">${i + 1}</div><div class="t3-rb"><b>${esc(name)}</b><span class="t3-err">Skipped: ${esc(it.error)}</span><code>${esc(it.input)}</code></div></div>`;
      const p = readFen(it.fen), turn = p.fen.split(" ")[1];
      const best = it.lines && it.lines[0];
      const pend = !it.lines && !it.over;
      const now = b.running && b.current === i;
      const lines = (it.lines || []).slice(0, 3).map(l => {
        const side = turn === "w" ? 1 : -1;
        const sc = l.win != null ? `${l.win * side > 0 ? "W" : "B"}#${Math.abs(l.win)}` : ((l.cp * side >= 0 ? "+" : "−") + Math.abs(l.cp * side / 100).toFixed(2));
        return `<li><b>${esc(sc)}</b> ${esc(l.pv.slice(0, 8).join(" "))}</li>`;
      }).join("");
      return `<div class="t3-row${pend ? " pend" : ""}${now ? " now" : ""}" data-open="${i}" tabindex="0" role="button" aria-label="Open ${esc(name)} for analysis">` +
        `<div class="t3-rn">${i + 1}</div>${T.miniBoard(p.fen, { cls: "t3-mini", last: [] })}` +
        `<div class="t3-rb"><div class="t3-rh"><b>${esc(name)}</b><span class="t3-rc">${turn === "w" ? "White" : "Black"} to move · checks ${p.given.w}–${p.given.b}</span></div>` +
        (pend ? `<span class="t3-wait">${now ? "Analysing…" : "Waiting"}</span>` :
          `<div class="t3-rv">${esc(it.verdict || "")}${best ? ` · best <b>${esc(best.san)}</b>` : ""}</div><ol class="t3-rl">${lines}</ol>`) +
        `</div></div>`;
    }).join("") + `</div>`;
  }
  async function pollSet() {
    clearTimeout(setPollT);
    try { batch = await api("/api/3check/batch"); } catch (e) { return; }
    if (sheet.wrap.hidden || cfg().mode !== "set") return;
    const out = $("#t3Out", sheet.body);
    if (out) out.innerHTML = setResults();
    const done = (batch && batch.done) || 0, total = (batch && batch.items || []).length, running = batch && batch.running;
    const csv = $('[data-a="setCsv"]', sheet.body), clr = $('[data-a="setClear"]', sheet.body);
    if (csv) csv.disabled = !done;
    if (clr) clr.disabled = !total || running;
    const acts = $(".t3-in .t3-acts", sheet.body);
    if (batch && !batch.running && acts && acts.querySelector('[data-a="setStop"]')) { paint(); return; }
    if (batch && batch.running) setPollT = setTimeout(pollSet, 1000);
  }
  function exportCsv() {
    const items = (batch && batch.items) || [];
    const q = v => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;
    const rows = [["n", "name", "fen", "verdict", "best", "eval_white", "wins_in", "line", "depth", "engine", "error"].join(",")];
    items.forEach((it, i) => {
      const l = it.lines && it.lines[0];
      const side = it.turn === "b" ? -1 : 1;
      rows.push([i + 1, it.label, it.fen || it.input, it.verdict, l && l.san, l && l.cp != null ? (l.cp * side / 100).toFixed(2) : "",
        l && l.win != null ? l.win * side : "", l && l.pv.join(" "), it.depth, it.engine, it.error].map(q).join(","));
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([rows.join("\r\n")], { type: "text/csv" }));
    a.download = "three-check-analysis.csv"; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  // ------------------------------------------------------------------ engine calls
  async function startThink() {
    const fen = tcFen(cur());
    if (statusAt(ply)) return;
    think = { running: true, fen, lines: [] };
    try { think = { ...(await api("/api/3check/think", { fen, multipv: cfg().mpv, seconds: 120 })), fen }; }
    catch (e) { think = { running: false, fen, error: "The engine did not answer." }; }
    repaintEngine(); poll();
  }
  async function poll() {
    clearTimeout(pollT);
    if (sheet.wrap.hidden || cfg().mode !== "analyse") return stopThink();
    let r;
    try { r = await api("/api/3check/think"); } catch (e) { return; }
    if (r && r.fen) { const p = readFen(r.fen); r.fen = tcFen(p); }
    if (r && r.fen === tcFen(cur())) think = r;
    repaintEngine();
    if (r && r.running) pollT = setTimeout(poll, 450);
  }
  function stopThink() {
    clearTimeout(pollT);
    if (think && think.running) { think.running = false; api("/api/3check/think/stop", {}).catch(() => {}); }
  }
  function repaintEngine() {
    if (cfg().mode !== "analyse" || sheet.wrap.hidden) return;
    const box = $("#t3Lines", sheet.body);
    if (!box) return;
    box.innerHTML = linesHtml();
    const ph = $(".t3-ph .btn[data-a]", sheet.body), running = think && think.running && think.fen === tcFen(cur());
    if (ph) { ph.dataset.a = running ? "stop" : "start"; ph.textContent = running ? "Stop" : "Start"; ph.classList.toggle("primary", !running); }
    const v = $(".t3-verdict", sheet.body);
    const vt = think && think.verdict && think.fen === tcFen(cur()) ? think.verdict : "";
    if (v) v.textContent = vt; else if (vt) box.insertAdjacentHTML("beforebegin", `<p class="t3-verdict">${esc(vt)}</p>`);
    const bar = $(".t3-evbar", sheet.body);
    if (bar) bar.outerHTML = evalBar(think && think.fen === tcFen(cur()) ? think : null);
    const brd = $("#t3Board", sheet.body);
    if (brd) {
      const old = $(".t3-arrows", brd); if (old) old.remove();
      const arrows = think && think.fen === tcFen(cur()) && think.lines ? think.lines.slice(0, 3).map(l => ({ uci: l.uci })) : [];
      brd.insertAdjacentHTML("beforeend", arrowSvg(arrows));
    }
  }
  async function engineMove() {
    if (!game || game.over) return;
    const st = statusAt(ply);
    if (st) { game.over = true; return; }
    const c = new Chess(cur().fen);
    if (c.turn() === game.you) return;
    game.thinking = true; paint();
    const at = line.moves.length, myGame = game;
    let r;
    try { r = await api("/api/3check/move", { fen: tcFen(cur()), level: cfg().level, seconds: cfg().think }); }
    catch (e) { r = null; }
    if (game !== myGame) return;
    game.thinking = false;
    if (r && r.uci && line.moves.length === at) {
      ply = line.moves.length;
      play({ from: r.uci.slice(0, 2), to: r.uci.slice(2, 4), promotion: r.uci[4] });
      const st2 = statusAt(ply);
      if (st2) { game.over = true; T.sound && T.sound("end"); }
    } else if (!r || !r.uci) T.toast && T.toast("The engine did not answer. Is Tabula's server running?");
    paint();
  }
  function newGame() {
    const c = cfg();
    const you = c.side === "r" ? (Math.random() < 0.5 ? "w" : "b") : c.side;
    setLine({ fen: START, given: { w: 0, b: 0 } });
    orient = you; game = { you, over: false, thinking: false };
    T.sound && T.sound("start");
    paint();
    engineMove();
  }

  // ------------------------------------------------------------------ input on the board
  function userMove(from, to) {
    const c = new Chess(cur().fen);
    if (cfg().mode === "play") {
      if (!game || game.thinking || game.over || ply !== line.moves.length || c.turn() !== game.you) return false;
    }
    const legal = c.moves({ square: from, verbose: true }).filter(m => m.to === to);
    if (!legal.length) return false;
    if (legal.some(m => m.promotion)) { promo = { from, to, color: c.turn() }; sel = null; repaintBoard(); return true; }
    finishMove({ from, to });
    return true;
  }
  function finishMove(m) {
    const wasAnalysing = cfg().mode === "analyse";
    if (!play(m)) return;
    sel = null; promo = null;
    if (cfg().mode === "play") {
      if (statusAt(ply)) { game.over = true; T.sound && T.sound("end"); paint(); return; }
      paint(); engineMove(); return;
    }
    paint();
    if (wasAnalysing && think && think.running !== false) startThink();
  }
  function promoHtml() {
    const [x, y] = sqCenter(promo.to);
    const left = Math.min(87.5, Math.max(0, x - 6.25)), down = y < 50;
    return `<div class="t3-promo" style="left:${left}%;${down ? `top:${y - 6.25}%` : `bottom:${100 - y - 6.25}%`}" role="dialog" aria-label="Promote to">` +
      ["q", "r", "b", "n"].map(p => `<button data-promo="${p}" aria-label="${{ q: "Queen", r: "Rook", b: "Bishop", n: "Knight" }[p]}">${T.pieceSvg(promo.color, p)}</button>`).join("") + `</div>`;
  }
  function repaintBoard() {
    const b = $("#t3Board", sheet.body); if (!b) return;
    const arrows = $(".t3-arrows", b);
    b.innerHTML = boardHtml() + (arrows ? arrows.outerHTML : "") + (promo ? promoHtml() : "");
  }
  function squareAt(ev) {
    const b = $("#t3Board", sheet.body), r = b.getBoundingClientRect();
    const x = Math.floor((ev.clientX - r.left) / r.width * 8), y = Math.floor((ev.clientY - r.top) / r.height * 8);
    if (x < 0 || x > 7 || y < 0 || y > 7) return null;
    const f = orient === "w" ? x : 7 - x, rank = orient === "w" ? 8 - y : y + 1;
    return FILES[f] + rank;
  }
  function bindBoard() {
    const b = $("#t3Board", sheet.body); if (!b) return;
    b.addEventListener("pointerdown", ev => {
      const pb = ev.target.closest("[data-promo]");
      if (pb) { const p = promo; promo = null; finishMove({ from: p.from, to: p.to, promotion: pb.dataset.promo }); return; }
      if (promo) { promo = null; repaintBoard(); return; }
      const sq = squareAt(ev); if (!sq) return;
      const c = new Chess(cur().fen), pc = c.get(sq);
      if (sel && sel !== sq && userMove(sel, sq)) return;
      if (pc && pc.color === c.turn()) {
        sel = sq; repaintBoard();
        const el = $(`.t3-pc[data-sq="${sq}"]`, b);
        if (el) {
          drag = { from: sq, el, moved: false, x: ev.clientX, y: ev.clientY };
          b.setPointerCapture(ev.pointerId);
        }
      } else { sel = null; repaintBoard(); }
    });
    b.addEventListener("pointermove", ev => {
      if (!drag) return;
      const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return;
      drag.moved = true;
      drag.el.classList.add("drag");
      drag.el.style.transform = `translate(${dx}px, ${dy}px) scale(1.12)`;
    });
    const end = ev => {
      if (!drag) return;
      const d = drag; drag = null;
      if (!d.moved) return;
      const to = squareAt(ev);
      if (!to || to === d.from || !userMove(d.from, to)) { sel = d.from; repaintBoard(); }
    };
    b.addEventListener("pointerup", end);
    b.addEventListener("pointercancel", () => { drag = null; repaintBoard(); });
  }
  function goto(n) {
    ply = Math.max(0, Math.min(line.moves.length, n)); sel = null; promo = null;
    paint();
    if (cfg().mode === "analyse" && think && think.running) startThink();
  }

  // ------------------------------------------------------------------ events
  sheet.body.addEventListener("click", async e => {
    const t = e.target.closest("[data-mode],[data-a],[data-nav],[data-ply],[data-k],[data-pv],[data-chk],[data-open]");
    if (!t || t.tagName === "INPUT" || t.tagName === "TEXTAREA") return;
    if (t.dataset.mode) {
      if (t.dataset.mode === cfg().mode) return;
      stopThink(); put("mode", t.dataset.mode); promo = null; sel = null;
      paint();
      if (t.dataset.mode === "set") pollSet();
      return;
    }
    if (t.dataset.nav) {
      const n = { first: 0, prev: ply - 1, next: ply + 1, last: line.moves.length }[t.dataset.nav];
      if (t.dataset.nav === "flip") { orient = orient === "w" ? "b" : "w"; paint(); return; }
      goto(n); return;
    }
    if (t.dataset.ply) { goto(+t.dataset.ply); return; }
    if (t.dataset.pv != null && t.dataset.k != null && think && think.lines) {
      const l = think.lines[+t.dataset.pv]; if (!l) return;
      stopThink();
      for (let k = 0; k <= +t.dataset.k; k++) { const u = l.pv_uci[k]; if (!u || !play({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] })) break; }
      paint(); startThink(); return;
    }
    if (t.dataset.chk) {
      const col = t.dataset.chk, p = cur(), g = { ...p.given };
      g[col] = Math.max(0, Math.min(2, g[col] + +t.dataset.d));
      setLine({ fen: p.fen, given: g }); stopThink(); paint(); return;
    }
    if (t.dataset.open != null) {
      const it = batch && batch.items[+t.dataset.open];
      if (!it || !it.fen) return;
      setLine(readFen(it.fen)); orient = it.fen.split(" ")[1] === "b" ? "b" : "w";
      put("mode", "analyse"); game = null;
      think = it.lines ? { running: false, fen: tcFen(cur()), lines: it.lines, depth: it.depth, engine: it.engine, verdict: it.verdict, turn: it.turn } : null;
      paint(); return;
    }
    if (t.dataset.k && t.dataset.v != null) {
      const v = t.dataset.v, num = +v;
      put(t.dataset.k, isNaN(num) ? v : num);
      if (t.dataset.k === "mpv" && think && think.running) { paint(); startThink(); return; }
      paint(); return;
    }
    switch (t.dataset.a) {
      case "new": stopThink(); newGame(); break;
      case "takeback": {
        if (!game || game.thinking) break;
        // back to before your last move: the engine's reply (if any) and your move come off
        let n = line.moves.length;
        while (n > 0 && line.moves[n - 1].color !== game.you) n--;
        if (n > 0) n--;
        line.moves = line.moves.slice(0, n); ply = n; game.over = false;
        paint(); engineMove(); break;
      }
      case "toAnalyse": game = null; put("mode", "analyse"); paint(); startThink(); break;
      case "start": startThink(); break;
      case "stop": stopThink(); think = think ? { ...think, running: false } : null; repaintEngine(); break;
      case "loadFen": {
        try { setLine(readFen($("#t3Fen", sheet.body).value)); game = null; orient = cur().fen.split(" ")[1]; stopThink(); think = null; paint(); }
        catch (err) { T.toast && T.toast(err.message); }
        break;
      }
      case "copyFen": try { await navigator.clipboard.writeText(tcFen(cur())); T.toast && T.toast("FEN copied"); } catch (err) { /* no clipboard */ } break;
      case "reset": setLine({ fen: START, given: { w: 0, b: 0 } }); game = null; stopThink(); think = null; paint(); break;
      case "setGo": {
        const text = $("#t3Text", sheet.body).value;
        put("setText", text);
        try { batch = await api("/api/3check/batch/start", { text, seconds: cfg().setSecs, multipv: cfg().setLines }); }
        catch (err) { T.toast && T.toast(/no positions/i.test(err.message) ? "No positions found. Paste one FEN per line." : err.message, 3500); }
        paint(); pollSet(); break;
      }
      case "setStop": batch = await api("/api/3check/batch/stop", {}); paint(); break;
      case "setClear": batch = await api("/api/3check/batch/clear", {}); paint(); break;
      case "setCsv": exportCsv(); break;
      case "engines": T.toast && T.toast("For a much stronger engine, put Fairy-Stockfish in Tabula's tools/fairy-stockfish folder and restart. Tabula uses it automatically.", 7000); break;
    }
  });
  sheet.body.addEventListener("keydown", e => {
    if (e.target.closest("input,textarea")) { if (e.key === "Enter" && e.target.id === "t3Fen") $('[data-a="loadFen"]', sheet.body).click(); return; }
    const row = e.target.closest("[data-open]");
    if (row && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); row.click(); return; }
    if (cfg().mode === "set") return;
    if (e.key === "ArrowLeft") { e.preventDefault(); goto(ply - 1); }
    if (e.key === "ArrowRight") { e.preventDefault(); goto(ply + 1); }
  });
  sheet.body.addEventListener("input", e => {
    const k = e.target.dataset.k;
    if (e.target.id === "t3Text") { put("setText", e.target.value); countPositions(); return; }
    if (!k) return;
    const v = +e.target.value; put(k, v);
    const out = e.target.nextElementSibling;
    if (out) out.textContent = k === "level" ? `${v} · ${levelWord(v)}` : k === "think" || k === "setSecs" ? `${v} s` : String(v);
  });
  sheet.body.addEventListener("change", async e => {
    if (e.target.id !== "t3File" || !e.target.files[0]) return;
    const text = await e.target.files[0].text();
    const keep = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
      .map(l => l.includes(",") && !l.includes("/") ? "" : l.replace(/^"(.*)"$/, "$1")).filter(Boolean).join("\n");
    put("setText", keep);
    const ta = $("#t3Text", sheet.body); if (ta) ta.value = keep;
    countPositions();
  });
  let countT = 0;
  function countPositions() {
    clearTimeout(countT);
    countT = setTimeout(async () => {
      const el = $("#t3Count", sheet.body); if (!el) return;
      try {
        const r = await api("/api/3check/check", { text: cfg().setText });
        const bad = r.items.filter(i => i.error).length;
        el.textContent = r.items.length ? `${r.items.length - bad} position${r.items.length - bad === 1 ? "" : "s"} ready${bad ? `, ${bad} not readable` : ""}` : "";
      } catch (err) { el.textContent = ""; }
    }, 300);
  }
  // stop the engine when the sheet closes
  new MutationObserver(() => { if (sheet.wrap.hidden) { stopThink(); clearTimeout(setPollT); } }).observe(sheet.wrap, { attributes: true, attributeFilter: ["hidden"] });

  const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2.5v3.2M10.4 4.1h3.2"/><path d="M8.2 18.5 7 10.3c1.5-1.3 3.2-1.9 5-1.9s3.5.6 5 1.9l-1.2 8.2z"/><path d="M6.6 21h10.8"/><circle cx="8.6" cy="13.7" r=".9" fill="currentColor"/><circle cx="12" cy="13.7" r=".9" fill="currentColor"/><circle cx="15.4" cy="13.7" r=".9" fill="currentColor"/></svg>';

  async function open(mode) {
    if (mode) put("mode", mode);
    if (!line.moves.length && !game && cfg().mode === "play") { /* a fresh screen: show the start, game begins on New game */ }
    paint(); sheet.open();
    try { info = await api("/api/3check/info"); } catch (e) { info = { engine: "unavailable", fairy: false }; }
    const h = $(".t3-hero", sheet.body); if (h) h.outerHTML = hero();
    if (cfg().mode === "set") { pollSet(); countPositions(); }
  }
  T.hub.add({ order: 53, title: "Three-check", desc: "Three checks win: play the engine, analyse, or work through a set of positions", open: () => open(),
    icon: ICON, sub: () => "Play · Analyse · Position set" });
  T.threeCheck = { open, readFen, tcFen };
})();
