/* Thought trails: while it is your move, Tabula notes where your attention goes. The squares your pointer
   rests on, the pieces you pick up and put back, and the moves you hover with a piece in hand. After you move,
   it lays that map over the position, faint heat on the squares you studied and dashed lines for the moves
   you weighed, next to what mattered (Stockfish's move, from Move for a rating's answer), with a line like
   "You spent 40 s on the kingside and hardly looked at the c-file, where the game was decided."
   Nothing leaves the page: the trails are kept in this browser only (the last 150 positions). */
(() => {
  "use strict";
  const T = window.Tabula; if (!T || !T.rated) return;
  const { $, esc, S } = T;
  const FILES = "abcdefgh";
  const STORE = "tabula.trails.v1";
  const trails = new Map(Object.entries((() => { try { return JSON.parse(localStorage.getItem(STORE) || "{}"); } catch (e) { return {}; } })()));
  let rec = null;            // the trail being recorded: { key, color, start, dwell{sq: ms}, picks{sq: n}, cands{uci: ms} }
  let hover = null, lastSel = null, legalFor = { sq: null, to: new Set() }, tickT = 0, lastTick = 0, lastTrail = null;
  const enabled = () => S.trails !== false;

  function persist() {
    const keys = [...trails.keys()];
    while (keys.length > 150) trails.delete(keys.shift());
    try { localStorage.setItem(STORE, JSON.stringify(Object.fromEntries(trails))); } catch (e) { /* storage full */ }
  }

  // ---------------------------------------------------------------- recording
  function mine() {
    const st = T.state();
    if (st.drill || st.over || st.reviewing) return null;
    const ply = T.livePly(), turn = T.fenAt(ply).split(" ")[1];
    if (st.mode === "play") return st.meta && st.meta.human === turn && st.viewPly === null ? turn : null;
    if (st.mode === "analysis") return turn;
    return null;
  }
  function begin() {
    if (!enabled()) { rec = null; return; }
    const st = T.state(), color = mine();
    const key = T.rated.keyAt(st, T.livePly());
    if (!color) { rec = null; return; }
    if (rec && rec.key === key) return;
    lastSel = null;
    rec = { key, color, ply: T.livePly(), fen: T.fenAt(T.livePly()), start: performance.now(), dwell: {}, picks: {}, cands: {}, away: 0 };
    lastTick = performance.now();
  }
  function tick() {
    const now = performance.now(), dt = Math.min(400, now - lastTick); lastTick = now;
    if (!rec || document.hidden) return;
    if (!hover) { rec.away += dt; return; }
    rec.dwell[hover] = (rec.dwell[hover] || 0) + dt;
    const sel = T.selected();
    if (sel !== lastSel) { if (sel) rec.picks[sel] = (rec.picks[sel] || 0) + 1; lastSel = sel; }
    if (sel && hover !== sel) {
      if (legalFor.sq !== sel || legalFor.fen !== rec.fen) {
        let to = [];
        try { to = new Chess(rec.fen).moves({ square: sel, verbose: true }).map(m => m.to); } catch (e) { to = []; }
        legalFor = { sq: sel, fen: rec.fen, to: new Set(to) };
      }
      if (legalFor.to.has(hover)) rec.cands[sel + hover] = (rec.cands[sel + hover] || 0) + dt;
    }
  }
  function squareAt(e) {
    const r = $("#squares").getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    if (x < 0 || x >= 1 || y < 0 || y >= 1) return null;
    const c = Math.floor(x * 8), rr = Math.floor(y * 8);
    const flipped = T.state().orient === "b";
    return flipped ? FILES[7 - c] + (rr + 1) : FILES[c] + (8 - rr);
  }
  const b = T.boardEl();
  b.addEventListener("pointermove", e => { hover = squareAt(e); });
  b.addEventListener("pointerdown", e => { hover = squareAt(e); });
  b.addEventListener("pointerleave", () => { hover = null; });
  tickT = setInterval(tick, 100);

  T.on("move", mv => {
    if (!rec) return;
    const st = T.state();
    const before = T.rated.keyAt(st, st.hist.length - 1);
    if (before !== rec.key || mv.color !== rec.color) { rec = null; return; }
    const total = performance.now() - rec.start;
    const looked = Object.values(rec.dwell).reduce((s, v) => s + v, 0);
    if (total >= 1500 && looked >= 600) {
      const t = { fen: rec.fen, color: rec.color, total: Math.round(total), looked: Math.round(looked),
        dwell: round(rec.dwell), picks: rec.picks, cands: round(rec.cands), played: T.uciOf(mv), san: mv.san, at: Date.now() };
      trails.delete(rec.key); trails.set(rec.key, t); persist();
      lastTrail = { key: rec.key, ply: st.hist.length - 1 };
      ensureBest(rec.key, st, st.hist.length - 1);
    }
    rec = null;
  });
  const round = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v >= 80).map(([k, v]) => [k, Math.round(v)]));

  // what mattered: Stockfish's move from Move for a rating's answer (asked for if it is not known yet)
  const asking = new Set();
  async function ensureBest(key, st, ply) {
    const d = T.rated.get(key);
    if ((d && (d.stage === "full" || S.maiaOnly) && d.moves) || asking.has(key) || S.halt || S.maiaOff || (T.deepPart && T.deepPart("deepMaia"))) return;
    asking.add(key);
    try {
      const r = await fetch("/api/human", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fen: st.startFen, moves: st.hist.slice(0, ply).map(T.uciOf), stage: S.maiaOnly ? "fast" : "full" }) });
      const nd = await r.json();
      if (nd && nd.moves) { T.rated.put(key, nd); paint(); }
    } catch (e) { /* shown without it */ }
    asking.delete(key);
  }

  // ---------------------------------------------------------------- reading a trail
  const area = sq => ({ file: FILES.indexOf(sq[0]), rank: +sq[1] });
  function nearShare(t, squares) {
    // the share of your looking within one square of these squares
    let near = 0;
    for (const [sq, ms] of Object.entries(t.dwell)) {
      const a = area(sq);
      if (squares.some(s => { const b2 = area(s); return Math.abs(a.file - b2.file) <= 1 && Math.abs(a.rank - b2.rank) <= 1; })) near += ms;
    }
    return t.looked ? near / t.looked : 0;
  }
  function sanOf(fen, uci) {
    try { const g = new Chess(fen); const m = g.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || "q" }); return m ? m.san : uci; } catch (e) { return uci; }
  }
  function story(t, best, d) {
    const secs = Math.round(t.total / 1000);
    const parts = [];
    let king = 0, queen = 0, centre = 0;
    for (const [sq, ms] of Object.entries(t.dwell)) { const f = FILES.indexOf(sq[0]); if (f >= 4) king += ms; else queen += ms; if (f >= 2 && f <= 5 && +sq[1] >= 3 && +sq[1] <= 6) centre += ms; }
    const side = king > queen * 1.6 ? ["kingside", king] : queen > king * 1.6 ? ["queenside", queen] : centre / t.looked > 0.5 ? ["centre", centre] : null;
    parts.push(`You took ${secs < 60 ? secs + " s" : Math.floor(secs / 60) + " min " + (secs % 60) + " s"}${side ? `, mostly on the ${side[0]} (${Math.round(100 * side[1] / t.looked)}% of your looking)` : ""}.`);
    const weighed = Object.entries(t.cands).filter(([u]) => u !== t.played).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([u]) => sanOf(t.fen, u));
    if (weighed.length) parts.push(`You weighed ${weighed.map(s => `<b>${esc(s)}</b>`).join(", ")} before <b>${esc(t.san)}</b>.`);
    const put = Object.entries(t.picks).filter(([sq, n]) => sq !== t.played.slice(0, 2) && n >= 1).length;
    if (put >= 2) parts.push(`You picked up ${put} other pieces and put them back.`);
    if (best) {
      if (best === t.played) parts.push(`<b>${esc(t.san)}</b> was also Stockfish's move.`);
      else {
        const bs = sanOf(t.fen, best), share = nearShare(t, [best.slice(0, 2), best.slice(2, 4)]);
        const file = best[2], fileShare = Object.entries(t.dwell).filter(([sq]) => sq[0] === file).reduce((s, [, v]) => s + v, 0) / (t.looked || 1);
        const considered = t.cands[best] != null;
        if (considered) parts.push(`What mattered was <b>${esc(bs)}</b>, and you did consider it.`);
        else if (share < 0.05) parts.push(`What mattered was <b>${esc(bs)}</b>, around ${best.slice(2, 4)}, where you ${share < 0.01 ? "never looked" : "hardly looked (" + Math.max(1, Math.round(share * 100)) + "%)"}${fileShare < 0.03 ? `. You barely touched the ${file}-file` : ""}.`);
        else parts.push(`What mattered was <b>${esc(bs)}</b>. You looked near it (${Math.round(share * 100)}% of the time) but didn't try it.`);
      }
    }
    else if (d && d.moves && d.moves.length) {
      const R = T.rated.rating(), top = T.rated.mix(d, R).moves[0];
      if (top) parts.push(top.uci === t.played ? `Most ${R} players would have played it too.` : `Most ${R} players would have played <b>${esc(top.san)}</b>${t.cands[top.uci] != null ? ", which you did consider" : nearShare(t, [top.uci.slice(0, 2), top.uci.slice(2, 4)]) < 0.05 ? ", somewhere you hardly looked" : ""}.`);
    }
    return parts.join(" ");
  }

  // ---------------------------------------------------------------- drawing
  const svgNS = "http://www.w3.org/2000/svg";
  const layer = document.createElementNS(svgNS, "svg");
  layer.setAttribute("viewBox", "0 0 8 8"); layer.setAttribute("preserveAspectRatio", "none");
  layer.setAttribute("class", "tt-layer"); layer.setAttribute("aria-hidden", "true");
  b.insertBefore(layer, $("#pieces"));
  const card = document.createElement("div");
  card.className = "ttcard"; card.id = "trailCard"; card.hidden = true;
  ($("#pressureCard") || $("#ratedCard") || $('.tab[data-tab="game"] .statuscard')).after(card);
  card.onclick = e => {
    const t = e.target.closest("[data-tt]"); if (!t) return;
    if (t.dataset.tt === "see" && lastTrail) T.navTo(lastTrail.ply);
    if (t.dataset.tt === "off") { S.trails = false; T.save(); rec = null; paint(); T.toast("Thought trails are off. Turn them back on with the eye chip.", 2200); }
  };

  function draw(t, best) {
    if (!t) { layer.innerHTML = ""; layer._k = ""; return; }
    const k = t.at + "|" + best + "|" + T.state().orient;
    if (layer._k === k) return;
    layer._k = k;
    const max = Math.max(...Object.values(t.dwell), 1);
    let s = "";
    for (const [sq, ms] of Object.entries(t.dwell)) {
      const [c, r] = T.colRow(sq), a = Math.sqrt(ms / max);
      s += `<rect x="${c}" y="${r}" width="1" height="1" class="tt-heat" style="opacity:${(0.08 + 0.55 * a).toFixed(3)}"/>`;
    }
    const line = (u, cls, w) => { const [c1, r1] = T.colRow(u.slice(0, 2)), [c2, r2] = T.colRow(u.slice(2, 4)); return `<line x1="${c1 + .5}" y1="${r1 + .5}" x2="${c2 + .5}" y2="${r2 + .5}" class="${cls}" style="stroke-width:${w}"/><circle cx="${c2 + .5}" cy="${r2 + .5}" r="${w * 1.6}" class="${cls} dot"/>`; };
    const cmax = Math.max(...Object.values(t.cands), 1);
    for (const [u, ms] of Object.entries(t.cands)) if (u !== t.played) s += line(u, "tt-cand", (0.035 + 0.05 * ms / cmax).toFixed(3));
    s += line(t.played, "tt-played", 0.075);
    if (best && best !== t.played) {
      const [c, r] = T.colRow(best.slice(2, 4));
      s += `<rect x="${c + .04}" y="${r + .04}" width=".92" height=".92" rx=".12" class="tt-best"/>` + line(best, "tt-bestline", 0.07);
    }
    layer.innerHTML = s;
  }

  function paint() {
    const st = T.state();
    const key = T.rated.keyAt(st, T.livePly());
    const t = enabled() ? trails.get(key) : null;
    const viewingTrail = !!t;
    const d = viewingTrail ? T.rated.get(key) : null;
    const best = d && d.stage === "full" && !S.maiaOnly ? d.best : null;
    draw(viewingTrail ? t : null, best);
    // the card: the trail of the position on the board, or of your last move
    let show = null, here = false;
    if (viewingTrail) { show = t; here = true; }
    else if (lastTrail && enabled() && st.mode === "play" && trails.get(lastTrail.key)) show = trails.get(lastTrail.key);
    card.hidden = !show;
    if (!show) return;
    const sk = here ? key : lastTrail.key, sd = T.rated.get(sk);
    const sb = sd && sd.stage === "full" && !S.maiaOnly ? sd.best : null;
    const html = `<div class="tt-head"><span class="tt-title">Thought trail</span>${here ? `<span class="tt-legend"><i class="h"></i>looked <i class="c"></i>weighed <i class="p"></i>played${sb && sb !== show.played ? ` <i class="b"></i>mattered` : ""}</span>` : `<button class="btn small ghost" data-tt="see">See it on the board</button>`}</div>` +
      `<p class="tt-story">${story(show, sb, sd)}</p>` +
      (here ? `<p class="tt-foot">Only you see this: it is kept in this browser. <button class="lnk" data-tt="off">Turn trails off</button></p>` : "");
    if (card._h !== html) { card._h = html; card.innerHTML = html; }
  }

  // the chip that turns trails on and off
  const row = $(".threatrow");
  const chip = document.createElement("button");
  chip.className = "chip tt-chip"; chip.id = "trailsBtn"; chip.type = "button";
  chip.title = "Thought trails: after each move, see where your attention went";
  chip.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 18c3-1 4-5 7-6s5 2 9-4"/><circle cx="4" cy="18" r="1.6"/><circle cx="20" cy="8" r="1.6"/></svg><span>Trails</span>`;
  if (row) row.appendChild(chip);
  chip.onclick = () => { S.trails = !enabled(); T.save(); begin(); paint(); T.toast(enabled() ? "Thought trails on: make a move and look back at it" : "Thought trails off", 1600); };
  const syncChip = () => { chip.classList.toggle("on", enabled()); chip.setAttribute("aria-pressed", String(enabled())); chip.hidden = T.state().mode !== "analysis"; };

  T.on("render", () => { begin(); paint(); syncChip(); });
  T.on("rated", paint);
  T.on("game", () => { lastTrail = null; rec = null; });
  T.trails = { get: k => trails.get(k) || null, paint };
  begin(); paint(); syncChip();
})();
