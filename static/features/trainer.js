/* Opening trainer. Pick a line and a colour: the trainer plays the other side's book moves and you
   have to find yours. The moves you get wrong are remembered and come back in "Review my weak
   moves" until you have played each one right twice running. Lines: engine/openings.py. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const { $, esc } = T;
  const KEY = "tabula.trainer.v1";
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || { lines: {}, weak: {} }; } catch (e) { return { lines: {}, weak: {} }; } };
  const write = v => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch (e) { /* full */ } };
  const sideName = c => (c === "w" ? "White" : "Black");
  let side = "w", query = "", cur = null, timer = null;

  const sanLine = o => { const c = new Chess(), out = []; for (const u of o.uci) { const m = c.move(T.uciObj(u)); if (!m) break; out.push((m.color === "w" ? `${Math.ceil(c.history().length / 2)}.` : "") + m.san); } return out.join(" "); };
  const family = o => o.name.split(",")[0].split(":")[0];
  const myPlies = (o, c) => o.uci.map((_, i) => i).filter(i => (i % 2 === 0) === (c === "w"));
  const wkey = (o, c, ply) => `${o.name}|${c}|${ply}`;
  function weakList() {
    const st = read(), out = [];
    for (const o of T.openings()) for (const c of ["w", "b"]) for (const ply of myPlies(o, c)) {
      const w = st.weak[wkey(o, c, ply)];
      if (w && w.misses > 0 && (w.streak || 0) < Math.max(1, +T.S.trainerRepeats || 2)) out.push({ o, side: c, ply, last: w.last || 0 });
    }
    return out.sort((a, b) => a.last - b.last);
  }

  // ---------------------------------------------------------------- the sheet
  const sheet = T.makeSheet("trainerSheet", "Opening trainer", "wide trainer");
  function paint() {
    const st = read(), all = T.openings(), weak = weakList();
    const q = query.trim().toLowerCase();
    const list = all.filter(o => !q || o.name.toLowerCase().includes(q));
    const fams = new Map(); list.forEach(o => { const f = family(o); (fams.get(f) || fams.set(f, []).get(f)).push(o); });
    const rows = [...fams.entries()].map(([f, os]) => `<div class="of"><div class="ofh">${esc(f)}</div>${os.map(o => {
      const r = (st.lines[o.name] || {})[side] || null, stars = r ? Math.min(3, r.perfect || 0) : 0;
      return `<button class="oline" data-line="${all.indexOf(o)}"><span class="ol-name"><b>${esc(o.name)}</b><span>${esc(sanLine(o))}</span></span>` +
        `<span class="om" title="${r ? `${r.runs} run${r.runs === 1 ? "" : "s"}, ${r.perfect || 0} without a mistake` : "Not trained yet"}">${[0, 1, 2].map(i => `<i class="${i < stars ? "on" : ""}"></i>`).join("")}</span></button>`;
    }).join("")}</div>`).join("");
    sheet.body.innerHTML =
      `<div class="tr-top"><div class="seg histtabs">${[["w", "Train as White"], ["b", "Train as Black"]].map(([c, l]) => `<button data-side="${c}" class="${side === c ? "on" : ""}">${l}</button>`).join("")}</div>` +
      `<button class="btn primary" id="trWeak" ${weak.length ? "" : "disabled"}>Review my weak moves${weak.length ? ` (${weak.length})` : ""}</button></div>` +
      `<input type="search" id="trSearch" placeholder="Find an opening, e.g. Sicilian" value="${esc(query)}" autocomplete="off" spellcheck="false">` +
      (rows || `<div class="emptystate"><b>${all.length ? "No opening by that name" : "The opening list has not loaded"}</b><p>${all.length ? "Try a shorter word." : "Check that the server is running, then open this again."}</p></div>`) +
      `<p class="tip">Three dots filled means three runs of the line without a mistake.</p>`;
  }
  sheet.body.oninput = e => { if (e.target.id === "trSearch") { query = e.target.value; const pos = e.target.selectionStart; paint(); const el = $("#trSearch"); el.focus(); el.setSelectionRange(pos, pos); } };
  sheet.body.onclick = e => {
    const s = e.target.closest("[data-side]"); if (s) { side = s.dataset.side; paint(); return; }
    if (e.target.closest("#trWeak")) { const w = weakList(); if (w.length) startWeak(w, 0); return; }
    const l = e.target.closest("[data-line]"); if (l) startLine(T.openings()[+l.dataset.line], side);
  };

  // ---------------------------------------------------------------- the drill
  const card = document.createElement("div");
  card.className = "puzzle trainer"; card.id = "trainerCard"; card.hidden = true;
  $('.tab[data-tab="game"] .statuscard').after(card);

  function begin(o, c, moves, extra) {
    clearTimeout(timer);
    sheet.close();
    T.loadPosition(T.START, moves, "Opening trainer");
    T.setOrient(c);
    cur = { o, side: c, ply: moves.length, tries: 0, first: 0, mine: 0, state: "ask", msg: "", kind: "", ...extra };
    T.startDrill({ locked: true, status: `Opening trainer · you are ${sideName(c)}`, onMove: attempt, onEnd: () => { clearTimeout(timer); cur = null; paintCard(); } });
    T.showTab("game");
    step();
  }
  const startLine = (o, c) => begin(o, c, [], { weak: null });
  const startWeak = (list, i) => begin(list[i].o, list[i].side, list[i].o.uci.slice(0, list[i].ply), { weak: { list, i } });

  function step() {
    const c = cur, d = T.state().drill; if (!c || !d) return;
    d.hintSq = null; d.answer = null;
    if (c.ply >= c.o.uci.length) { finish(); return; }
    const turn = c.ply % 2 === 0 ? "w" : "b";
    if (turn !== c.side) {
      d.locked = true; c.state = "wait"; paintCard();
      timer = setTimeout(() => { if (cur !== c) return; T.commitMove(T.uciObj(c.o.uci[c.ply])); c.ply++; step(); }, 520);
    } else { d.locked = false; c.state = "ask"; c.tries = 0; paintCard(); T.render(false); }
  }
  function attempt(m) {
    const c = cur; if (!c || c.state !== "ask") return;
    const st = T.state(), d = st.drill, trial = new Chess(st.game.fen()), mv = trial.move(m);
    if (!mv) { T.sound("illegal"); T.render(); return; }
    const store = read(), k = wkey(c.o, c.side, c.ply), w = store.weak[k] || { misses: 0, streak: 0 };
    if (T.uciOf(mv) === c.o.uci[c.ply]) {
      if (c.tries === 0) { c.first++; w.streak = (w.streak || 0) + 1; } else w.streak = 0;
      w.last = Date.now(); if (w.misses) store.weak[k] = w; write(store);
      c.mine++; c.msg = ""; c.kind = "";
      T.commitMove(m); c.ply++;
      if (c.weak) { finish(); return; }
      step();
      return;
    }
    c.tries++; w.misses++; w.streak = 0; w.last = Date.now(); store.weak[k] = w; write(store);
    T.sound("illegal");
    c.kind = "no";
    c.msg = c.tries >= 2 ? `${mv.san} is not the book move. The arrow shows it.` : `${mv.san} is not the ${family(c.o)} move here. Try again.`;
    if (c.tries >= 2) d.answer = c.o.uci[c.ply];
    T.render(false); paintCard();
  }
  function finish() {
    const c = cur, d = T.state().drill; if (!c) return;
    c.state = "done"; if (d) d.locked = true;
    if (c.weak) { c.kind = c.tries === 0 ? "ok" : ""; c.msg = c.tries === 0 ? "Right first time." : `Got there. It will come back until you play it right ${({ 1: "once", 2: "twice running", 3: "three times running" })[+T.S.trainerRepeats] || T.S.trainerRepeats + " times running"}.`; }
    else {
      const store = read(), L = (store.lines[c.o.name] = store.lines[c.o.name] || {}), r = (L[c.side] = L[c.side] || { runs: 0, perfect: 0 });
      r.runs++; if (c.first === c.mine) r.perfect = (r.perfect || 0) + 1; r.last = Date.now(); write(store);
      c.kind = c.first === c.mine ? "ok" : "";
      c.msg = c.first === c.mine ? `Line complete, every move right first time.` : `Line complete: ${c.first} of ${c.mine} moves right first time.`;
      if (c.first === c.mine) T.sound("great");
    }
    paintCard();
  }
  function paintCard() {
    card.hidden = !cur;
    if (!cur) { card.innerHTML = ""; return; }
    const c = cur, done = c.state === "done";
    const total = myPlies(c.o, c.side).length, at = myPlies(c.o, c.side).filter(p => p < c.ply).length;
    const where = c.weak ? `weak move ${c.weak.i + 1} of ${c.weak.list.length}` : `your move ${Math.min(at + (done ? 0 : 1), total)} of ${total}`;
    const msg = c.msg ? `<p class="pz-msg ${c.kind}">${esc(c.msg)}</p>` : c.state === "wait" ? `<p class="pz-msg">${sideName(T.other(c.side))} plays the book move…</p>` : done ? "" : `<p class="pz-msg">Play the book move for ${sideName(c.side)}.</p>`;
    let btns;
    if (done && c.weak) btns = (c.weak.i + 1 < c.weak.list.length ? '<button class="btn small primary" data-tr="nextweak">Next weak move</button>' : "") + '<button class="btn small" data-tr="list">All openings</button>';
    else if (done) btns = '<button class="btn small primary" data-tr="again">Again</button><button class="btn small" data-tr="swap">Other colour</button><button class="btn small" data-tr="playon">Play on against a bot</button><button class="btn small" data-tr="list">All openings</button>';
    else btns = `<button class="btn small" data-tr="hint" ${c.state !== "ask" ? "disabled" : ""}>Hint</button><button class="btn small" data-tr="show" ${c.state !== "ask" ? "disabled" : ""}>Show the move</button>`;
    card.innerHTML = `<div class="pz-head"><span class="pz-glyph book"><svg viewBox="0 0 24 24"><path d="M12 7c-1.7-1.3-4-2-7-2v12.5c3 0 5.3.7 7 2 1.7-1.3 4-2 7-2V5c-3 0-5.3.7-7 2zM12 7v12.5"/></svg></span><div><b>${esc(c.o.name)}</b><span>You are ${sideName(c.side)} · ${where}</span></div></div>` +
      msg + `<div class="pz-btns">${btns}<button class="btn small ghost" data-tr="exit">Exit</button></div>`;
  }
  card.onclick = e => {
    const b = e.target.closest("[data-tr]"); if (!b || b.disabled || !cur) return;
    const c = cur, d = T.state().drill, act = b.dataset.tr;
    if (act === "hint") { d.hintSq = c.o.uci[c.ply].slice(0, 2); c.tries = Math.max(c.tries, 1); c.kind = ""; c.msg = `Look at the ${T.PIECE_NAME[(T.state().game.get(d.hintSq) || {}).type] || "piece"} on ${d.hintSq}.`; paintCard(); T.renderSquares(); }
    else if (act === "show") {
      const store = read(), k = wkey(c.o, c.side, c.ply), w = store.weak[k] || { misses: 0, streak: 0 };
      w.misses++; w.streak = 0; w.last = Date.now(); store.weak[k] = w; write(store);
      d.answer = c.o.uci[c.ply]; c.tries = Math.max(c.tries, 2); c.kind = ""; c.msg = "The arrow shows the book move. Play it to go on."; paintCard(); T.drawArrows();
    }
    else if (act === "again") startLine(c.o, c.side);
    else if (act === "swap") { side = T.other(c.side); startLine(c.o, side); }
    else if (act === "nextweak") startWeak(c.weak.list, c.weak.i + 1);
    else if (act === "playon") { const fen = T.state().game.fen(), col = c.side; T.endDrill(); T.newGame({ fen, level: T.S.level, color: col, tc: "none" }); T.toast(`You play ${sideName(col)} from here against ${T.LEVELS[T.S.level].name}`, 2600); }
    else if (act === "list") { T.endDrill(); paint(); sheet.open(); }
    else if (act === "exit") T.endDrill();
  };
  T.hub.add({ order: 50, title: "Opening trainer", desc: "Learn the main lines move by move", open: () => { paint(); sheet.open(); },
    icon: '<svg viewBox="0 0 24 24"><path d="M12 7c-1.7-1.3-4-2-7-2v12.5c3 0 5.3.7 7 2 1.7-1.3 4-2 7-2V5c-3 0-5.3.7-7 2zM12 7v12.5"/></svg>',
    sub: () => { const w = weakList().length, n = Object.keys(read().lines).length; return w ? `${w} weak move${w === 1 ? "" : "s"} to review` : n ? `${n} line${n === 1 ? "" : "s"} trained` : ""; } });
  T.trainer = { weakList, state: () => cur, startLine };
})();
