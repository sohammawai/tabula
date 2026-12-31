/* Brilliant moves. Every brilliant move played here (by you or a bot, live or found in a review) is
   collected. Each one is a puzzle, "Find the brilliant move", and can be saved as a picture. The
   collection starts with moves Mr. Brilliant found in test games (static/brilliants.json). */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const { $, esc } = T;
  const KEY = "tabula.brilliants.v1", PKEY = "tabula.puzzles.v1";
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage full or private mode */ } };
  const idOf = b => b.fen.split(" ").slice(0, 4).join(" ") + "|" + b.uci;
  const turnOf = b => b.fen.split(" ")[1];
  const side = c => (c === "w" ? "White" : "Black");
  let seeds = [], waiting = true;      // (until the collection that comes with Tabula has arrived)

  function collection() {
    const mine = read(KEY, []), seen = new Set(mine.map(idOf));
    return mine.concat(seeds.filter(s => !seen.has(idOf(s))));
  }
  const progress = () => read(PKEY, {});
  function setProgress(b, patch) { const p = progress(); p[idOf(b)] = { ...(p[idOf(b)] || {}), ...patch }; write(PKEY, p); }
  function add(b) {
    if (!b.fen || !b.uci) return false;
    const mine = read(KEY, []);
    if (mine.some(x => idOf(x) === idOf(b))) return false;
    mine.unshift(b); write(KEY, mine.slice(0, 300));
    return true;
  }

  // ---------------------------------------------------------------- collecting
  T.on("brilliant", e => {
    const b = { fen: e.fen, uci: e.uci, san: e.san, by: e.by || side(e.color), vs: e.vs || "", date: Date.now(), src: "game",
                before: e.cls && e.cls.before, after: e.cls && e.cls.after, sac: e.cls && e.cls.sacrifice };
    if (add(b) && e.by === "You") setProgress(b, { solved: true, own: true });     // you found it over the board
  });
  T.on("review", ({ review, fenAt, hist, playerName }) => {
    review.moves.forEach((m, k) => {
      if (!m || m.cls !== "brilliant" || !hist[k]) return;
      const c = hist[k].color, ev = review.ev;
      const pov = i => (ev[i] ? (c === "w" ? ev[i].w : 100 - ev[i].w) : null);
      const b = { fen: fenAt(k), uci: T.uciOf(hist[k]), san: hist[k].san, by: playerName(c), vs: playerName(T.other(c)), date: Date.now(),
                  src: "review", before: pov(k), after: pov(k + 1), sac: m.sacrifice };
      if (add(b) && b.by === "You") setProgress(b, { solved: true, own: true });
    });
  });

  // ---------------------------------------------------------------- the gallery
  const sheet = T.makeSheet("brilliantSheet", "Puzzles", "wide gallery");
  let filter = "todo";
  // Settings: which puzzles (all, the bots' or your own) and in what order
  function fromSource(b) { const src = T.S.puzzleSource; return src === "bots" ? b.by !== "You" : src === "you" ? b.by === "You" : true; }
  function ordered(list) {
    if (T.S.puzzleOrder === "oldest") return list.slice().reverse();
    if (T.S.puzzleOrder === "random") { const a = list.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
    return list;
  }
  function listFor(f) {
    const p = progress();
    return collection().filter(b => {
      const s = p[idOf(b)] || {};
      if (f === "todo" && !fromSource(b)) return false;
      return f === "all" || (f === "todo" ? !s.solved && !s.shown : f === "solved" ? s.solved : b.by === "You");
    });
  }
  function paint() {
    const all = collection(), p = progress();
    const solved = all.filter(b => (p[idOf(b)] || {}).solved).length;
    const tabs = [["todo", "To solve"], ["solved", "Solved"], ["mine", "Mine"], ["all", "All"]];
    const list = listFor(filter);
    const head = `<div class="galhead"><div class="galstat"><b>${all.length}</b><span>collected</span></div><div class="galstat"><b>${solved}</b><span>solved</span></div>` +
      `<button class="btn primary" id="galSolve" ${listFor("todo").length ? "" : "disabled"}>Solve puzzles</button></div>` +
      `<div class="seg histtabs">${tabs.map(([k, t]) => `<button data-gf="${k}" class="${filter === k ? "on" : ""}">${t} <span>${listFor(k).length}</span></button>`).join("")}</div>`;
    const cards = list.map(b => {
      const s = p[idOf(b)] || {}, known = s.solved || s.shown, c = turnOf(b);
      return `<article class="bcard${known ? " known" : ""}" data-id="${esc(idOf(b))}">` +
        `<button class="bboard" data-act="${known ? "replay" : "solve"}" aria-label="${known ? "Replay " + esc(b.san) : "Solve this puzzle"}">` +
        T.miniBoard(b.fen, { orient: c, last: known ? [b.uci.slice(0, 2), b.uci.slice(2, 4)] : [] }) + `</button>` +
        `<div class="bmeta"><b>${known ? esc(b.san) + '<i class="bang">!!</i>' : side(c) + " to play"}</b>` +
        `<span>${esc(b.by || side(c))}${b.vs ? " vs " + esc(b.vs) : ""}</span></div>` +
        `<div class="bbtns">${known ? `<button class="btn small" data-act="replay">Replay</button><button class="btn small" data-act="share">Save picture</button>`
                                    : `<button class="btn small primary" data-act="solve">Solve</button>`}</div></article>`;
    }).join("");
    const empty = { todo: ["Nothing left to solve", "New brilliant moves from your games and the bots' games land here as puzzles."],
                    solved: ["No solved puzzles yet", "Solve one and it moves here, with the move shown."],
                    mine: ["No brilliant moves of your own yet", "Play a sound sacrifice in a game and it is kept here."],
                    all: ["No brilliant moves yet", "Watch Mr. Brilliant play, or play a sound sacrifice yourself."] }[filter];
    sheet.body.innerHTML = head + (cards ? `<div class="galgrid">${cards}</div>`
      : `<div class="emptystate"><span class="pz-glyph big">!!</span><b>${empty[0]}</b><p>${empty[1]}</p></div>`);
  }
  sheet.body.onclick = e => {
    const f = e.target.closest("[data-gf]");
    if (f) { filter = f.dataset.gf; paint(); return; }
    if (e.target.closest("#galSolve")) { startRun(ordered(listFor("todo"))); return; }
    const act = e.target.closest("[data-act]"), card = e.target.closest(".bcard");
    if (!act || !card) return;
    const b = collection().find(x => idOf(x) === card.dataset.id); if (!b) return;
    if (act.dataset.act === "solve") { const todo = listFor(filter); startRun([b].concat(todo.filter(x => x !== b && !(progress()[idOf(x)] || {}).solved))); }
    else if (act.dataset.act === "replay") replay(b);
    else if (act.dataset.act === "share") share(b);
  };
  function openGallery() { if (!listFor(filter).length && filter === "todo") filter = "all"; paint(); sheet.open(); }

  // ---------------------------------------------------------------- the puzzle
  let run = null, cur = null;       // run: { list, i }; cur: { item, tries, state, msg, hint }
  const card = document.createElement("div");
  card.className = "puzzle"; card.id = "puzzleCard"; card.hidden = true;
  $('.tab[data-tab="game"] .statuscard').after(card);

  function startRun(list) { if (list.length) openPuzzle({ list, i: 0 }); }
  function openPuzzle(r) {
    const item = r.list[r.i];
    sheet.close();
    T.loadPosition(item.fen, [], "Find the brilliant move");       // ends any puzzle that was open
    T.setOrient(turnOf(item));
    run = r; cur = { item, tries: 0, state: "ask", msg: "", kind: "", hint: false };
    T.startDrill({ status: `Puzzle · ${side(turnOf(item))} to play`, onMove: attempt, onEnd: () => { cur = null; run = null; paintCard(); } });
    T.showTab("game");
    paintCard();
  }
  function replay(item) {
    sheet.close();
    T.loadPosition(item.fen, [item.uci], `${item.by || "Brilliant"}: ${item.san}!!`);
    T.setOrient(turnOf(item));
    const mv = T.state().hist[0];
    if (mv) setTimeout(() => { T.sound("brilliant"); T.ripple(mv.to); T.brilliantBanner(mv, item.by ? item.by + ": " : ""); }, 350);
  }
  async function attempt(m) {
    const c = cur; if (!c || c.state !== "ask") return;
    const st = T.state(), d = st.drill, trial = new Chess(st.game.fen()), mv = trial.move(m);
    if (!mv) { T.sound("illegal"); T.render(); return; }
    const u = T.uciOf(mv);
    if (u === c.item.uci) { solved(m, false); return; }
    // a different sacrifice may be brilliant too: let the engine judge it by the same rule
    const sac = T.sacrificeAmount(c.item.fen, mv);
    d.show = trial; c.state = "checking"; c.msg = "";
    T.sound(mv.captured ? "capture" : "move"); T.render(true); paintCard();
    let also = false;
    if (sac >= 2 && c.item.before != null && st.wsReady) {
      const r = await T.request({ mode: "nodes", nodes: 1200 }, 0, { extra: [u] });
      if (cur !== c) return;
      if (r && r.value != null) { const w = (1 - r.value) * 50; also = c.item.before - w <= 2 && w >= 50; }
    }
    if (cur !== c) return;
    if (also) { d.show = null; solved(m, true); return; }
    c.tries++; c.state = "ask"; c.kind = "no";
    c.msg = sac >= 2 ? `${mv.san} gives up material, but it doesn't hold up. Try again.` : `${mv.san} isn't it. The brilliant move gives something up.`;
    T.sound("illegal");
    setTimeout(() => { if (cur === c && d.show === trial) { d.show = null; T.render(true); } }, 900);
    paintCard();
  }
  function solved(m, also) {
    const c = cur, d = T.state().drill;
    if (T.S.puzzleAutoNext && run && run.i + 1 < run.list.length) {             // Settings: straight on to the next one
      const r = run;
      setTimeout(() => { if (cur === c && run === r) openPuzzle({ list: r.list, i: r.i + 1 }); }, 2600);
    }
    c.state = "solved"; c.kind = "ok"; d.locked = true; d.hintSq = null; d.answer = null;
    T.commitMove(m);
    const mv = T.state().hist[0];
    setProgress(c.item, { solved: true, tries: c.tries, hint: c.hint, date: Date.now() });
    c.msg = also ? `${mv.san} is brilliant too. In the game it was ${c.item.san}.`
      : `Brilliant!! ${mv.san}${c.item.sac ? ` puts ${c.item.sac} point${c.item.sac === 1 ? "" : "s"} of material at risk, and it is sound.` : " is the move."}`;
    setTimeout(() => { T.sound("brilliant"); T.ripple(mv.to); T.brilliantBanner(mv, "You: "); }, 220);
    paintCard();
  }
  function paintCard() {
    card.hidden = !cur;
    if (!cur) { card.innerHTML = ""; return; }
    const c = cur, b = c.item, t = turnOf(b);
    const where = run && run.list.length > 1 ? ` · puzzle ${run.i + 1} of ${run.list.length}` : "";
    const ctx = b.by && b.by !== "You" ? `${esc(b.by)} found it${b.vs ? " against " + esc(b.vs) : ""}.` : b.by === "You" ? "You found this one in a game." : "";
    const msg = c.state === "checking" ? '<p class="pz-msg">Checking…</p>' : c.msg ? `<p class="pz-msg ${c.kind}">${esc(c.msg)}</p>` : "";
    const more = run && run.i + 1 < run.list.length;
    const done = c.state === "solved" || c.state === "shown";
    const btns = done
      ? `${more ? '<button class="btn small primary" data-pz="next">Next puzzle</button>' : ""}<button class="btn small" data-pz="analyse">Analyse</button><button class="btn small" data-pz="share">Save picture</button>`
      : `<button class="btn small" data-pz="hint" ${c.hint ? "disabled" : ""}>Hint</button><button class="btn small" data-pz="show">Show answer</button>${more ? '<button class="btn small" data-pz="next">Skip</button>' : ""}`;
    card.innerHTML = `<div class="pz-head"><span class="pz-glyph">!!</span><div><b>Find the brilliant move</b><span>${side(t)} to play${where}</span></div></div>` +
      (ctx ? `<p class="pz-ctx">${ctx}</p>` : "") + msg +
      `<div class="pz-btns">${btns}<button class="btn small ghost" data-pz="exit">${done && !more ? "Back to the gallery" : "Exit"}</button></div>`;
  }
  card.onclick = e => {
    const b = e.target.closest("[data-pz]"); if (!b || b.disabled || !cur) return;
    const c = cur, d = T.state().drill, act = b.dataset.pz;
    if (act === "hint") {
      c.hint = true; d.hintSq = c.item.uci.slice(0, 2);
      const pc = T.state().game.get(d.hintSq);
      c.msg = `Look at your ${T.PIECE_NAME[(pc || {}).type] || "piece"} on ${d.hintSq}.`; c.kind = "";
      paintCard(); T.renderSquares(); T.drawArrows();
    } else if (act === "show") {
      c.state = "shown"; c.kind = ""; d.locked = true; d.hintSq = null; d.answer = c.item.uci; d.show = null;
      c.msg = `The brilliant move was ${c.item.san}.`;
      setProgress(c.item, { shown: true, date: Date.now() });
      paintCard(); T.render(false);
    } else if (act === "next") {
      if (run && run.i + 1 < run.list.length) openPuzzle({ list: run.list, i: run.i + 1 });
    } else if (act === "analyse") { T.endDrill(); T.startAnalysis(); T.toast("Analysis board"); }
    else if (act === "share") share(c.item);
    else if (act === "exit") { T.endDrill(); openGallery(); }
  };

  // ---------------------------------------------------------------- the picture
  // Drawn as one SVG (board, pieces, the move's arrow, the names), then rasterised to a PNG.
  function cardSvg(b) {
    const css = getComputedStyle(document.documentElement);
    const light = css.getPropertyValue("--sq-light").trim() || "#D6E0F5", dark = css.getPropertyValue("--sq-dark").trim() || "#5E7BBC";
    const set = T.S.pieces, flip = turnOf(b) === "b", N = 66, X = 51, Y = 51;
    const pos = new Chess(b.fen); pos.move(T.uciObj(b.uci));
    const xy = sq => { const f = "abcdefgh".indexOf(sq[0]), r = +sq[1]; return flip ? [X + (7 - f) * N, Y + (r - 1) * N] : [X + f * N, Y + (8 - r) * N]; };
    let sqs = "", pcs = "";
    for (let f = 0; f < 8; f++) for (let r = 1; r <= 8; r++) {
      const sq = "abcdefgh"[f] + r, [x, y] = xy(sq), hl = sq === b.uci.slice(0, 2) || sq === b.uci.slice(2, 4);
      sqs += `<rect x="${x}" y="${y}" width="${N}" height="${N}" fill="${(f + r) % 2 ? dark : light}"/>` + (hl ? `<rect x="${x}" y="${y}" width="${N}" height="${N}" fill="#46D6FF" opacity="0.5"/>` : "");
      const p = pos.get(sq);
      if (p) pcs += `<use href="#${set}-${p.color}${p.type.toUpperCase()}" x="${x + 3}" y="${y + 3}" width="${N - 6}" height="${N - 6}"/>`;
    }
    const [ax, ay] = xy(b.uci.slice(0, 2)).map(v => v + N / 2), [bx, by] = xy(b.uci.slice(2, 4)).map(v => v + N / 2);
    const len = Math.hypot(bx - ax, by - ay) || 1, ux = (bx - ax) / len, uy = (by - ay) / len;
    const tipx = bx - ux * 6, tipy = by - uy * 6, basex = bx - ux * 30, basey = by - uy * 30;
    const arrow = `<path d="M${ax + ux * 16} ${ay + uy * 16}L${basex} ${basey}" stroke="#0A2278" stroke-width="13" stroke-linecap="round" opacity="0.9"/>` +
      `<polygon points="${tipx},${tipy} ${basex - uy * 17},${basey + ux * 17} ${basex + uy * 17},${basey - ux * 17}" fill="#0A2278" opacity="0.9"/>`;
    const font = "'Barlow Condensed','Arial Narrow',Arial,sans-serif";
    const who = `${b.by || side(turnOf(b))}${b.vs ? " vs " + b.vs : ""}`;
    const fit = (s, max, size) => (s.length * size * 0.5 > max ? Math.floor(max / (s.length * 0.5)) : size);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">` +
      `<defs>${$("#pieceDefs").innerHTML}<radialGradient id="bg" cx="0.3" cy="0.45" r="0.9"><stop offset="0" stop-color="#16308C"/><stop offset="0.55" stop-color="#0B1538"/><stop offset="1" stop-color="#060A18"/></radialGradient>` +
      `<linearGradient id="band" x1="0" x2="1"><stop offset="0" stop-color="#46D6FF"/><stop offset="0.55" stop-color="#1A9BF0"/><stop offset="1" stop-color="#0A2278"/></linearGradient></defs>` +
      `<rect width="1200" height="630" fill="url(#bg)"/><rect x="39" y="39" width="552" height="552" rx="14" fill="#060A18" stroke="#46D6FF" stroke-opacity="0.45" stroke-width="2"/>` +
      `<g>${sqs}</g>${arrow}<g>${pcs}</g>` +
      `<rect x="650" y="150" width="500" height="6" fill="url(#band)"/>` +
      `<circle cx="694" cy="96" r="38" fill="#46D6FF"/><text x="694" y="113" font-family="${font}" font-weight="700" font-size="48" text-anchor="middle" fill="#061033">!!</text>` +
      `<text x="750" y="114" font-family="${font}" font-weight="700" font-size="58" fill="#EAF1FF">Brilliant</text>` +
      `<text x="650" y="318" font-family="${font}" font-weight="700" font-size="${fit(b.san, 500, 170)}" fill="#46D6FF">${esc(b.san)}</text>` +
      `<text x="650" y="392" font-family="${font}" font-weight="600" font-size="${fit(who, 500, 40)}" fill="#EAF1FF">${esc(who)}</text>` +
      `<text x="650" y="436" font-family="${font}" font-weight="500" font-size="28" fill="#8E9BC2">${side(turnOf(b))} to play${b.sac ? " · gives up " + b.sac + " point" + (b.sac === 1 ? "" : "s") : ""}</text>` +
      `<rect x="650" y="540" width="34" height="34" rx="9" fill="#3A82FF"/><path d="M658 548h8v8h-8zM668 558h8v8h-8z" fill="#fff"/>` +
      `<text x="696" y="568" font-family="${font}" font-weight="700" font-size="32" fill="#EAF1FF">Tabula</text></svg>`;
  }
  function share(b) {
    const svg = cardSvg(b), img = new Image();
    img.onload = () => {
      const cv = document.createElement("canvas"); cv.width = 1200; cv.height = 630;
      cv.getContext("2d").drawImage(img, 0, 0);
      cv.toBlob(blob => {
        if (!blob) { T.toast("Could not make the picture in this browser"); return; }
        const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
        a.download = `brilliant-${b.san.replace(/[^A-Za-z0-9]/g, "")}.png`;
        document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 800);
        T.toast("Picture saved to your downloads");
      }, "image/png");
    };
    img.onerror = () => T.toast("Could not make the picture in this browser");
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  }

  // ---------------------------------------------------------------- wiring
  fetch("/static/brilliants.json").then(r => (r.ok ? r.json() : [])).then(j => { waiting = false; seeds = Array.isArray(j) ? j : []; T.emit("brilliants"); }).catch(() => { waiting = false; T.emit("brilliants"); });
  T.hub.add({ order: 10, title: "Brilliant moves", desc: "Find the sacrifice. A puzzle from every brilliant move.", open: openGallery,
    icon: '<span class="pz-glyph">!!</span>',
    sub: () => { const n = listFor("todo").length; return n ? `${n} puzzle${n === 1 ? "" : "s"} to solve` : `${collection().length} collected`; } });
  T.brilliants = { collection, waiting: () => waiting, progress, open: openGallery, solve: item => startRun([item]), replay, idOf, cardSvg, _seed: s => { seeds = s; } };
})();
