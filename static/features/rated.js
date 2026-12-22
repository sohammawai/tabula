/* Move for a rating. On the analysis board: drag a rating and see the move a player of that rating
   would most likely play here, the other moves they'd consider with their odds, and what Stockfish
   thinks of each. 1100-1900 come straight from Maia's networks (trained on Lichess games of each
   rating band, engine/maia.py); below 1100 Maia's 1100 odds are flattened, above 1900 Maia's 1900
   odds lean more and more towards Stockfish's judgement. The server sends every band's odds at once
   (/api/human), so dragging the slider is instant.
   It is always on in analysis, with its own purple arrow. To be quick it asks twice: first Maia alone
   (a few hundredths of a second: the move, its odds and whether it is obvious), then Stockfish's judgement
   of each move, from an engine of its own. When you step back through a game it gets the next position
   ready before you ask. Obvious moves (recaptures, the only move, mate, ...) are labelled here and in
   the move list (/api/obvious, engine/obvious.py). */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const { $, esc, S } = T;
  const MIN = 500, MAX = 3000, HUMAN = "rgba(160,96,255,0.86)", HUMAN2 = "rgba(160,96,255,0.34)";
  const cache = new Map();
  let cur = null;            // { key, data, loading, err }
  let hover = null, seq = 0, timer = 0;
  const set = (el, html) => { if (el._h !== html) { el._h = html; el.innerHTML = html; } };

  const row = $(".threatrow");
  const btn = document.createElement("button");
  btn.className = "chip rated"; btn.id = "ratedBtn"; btn.hidden = true; btn.setAttribute("aria-pressed", "false");
  btn.title = "Move for a rating: what a player of a given rating would play here";
  btn.textContent = "Move for a rating";
  row.insertBefore(btn, $("#whyBtn") || null);
  // "Maia only": the analysis board shows nothing but Maia (no Stockfish, Mr. Brilliant or Boa there)
  const only = document.createElement("button");
  only.className = "chip maiaonly"; only.id = "maiaOnlyBtn";
  only.title = "Maia only: the analysis board shows just Maia's move for a rating, and no engine runs there";
  row.insertBefore(only, row.firstChild);
  // one chip, three ways: Maia and the engines → Maia only → the engines only (Maia off) → …
  only.onclick = () => T.setMaiaMode({ both: "only", only: "off", off: "both" }[T.maiaMode()]);

  const card = document.createElement("div");
  card.className = "ratedcard"; card.id = "ratedCard"; card.hidden = true;
  card.innerHTML =
    `<div class="rated-head"><span class="rated-title">Move for a rating</span>` +
    `<button class="btn icon ghost small" data-r="fold" id="ratedFold" aria-label="Show fewer details" aria-expanded="true"><svg viewBox="0 0 24 24"><path d="M6 15l6-6 6 6"/></svg></button></div>` +
    `<label class="rated-dial"><span class="rated-num"><b id="ratedVal"></b><span id="ratedBand"></span></span>` +
    `<input type="range" id="ratedRange" min="${MIN}" max="${MAX}" step="50" aria-label="Rating">` +
    `<span class="rated-scale" aria-hidden="true"><i style="left:0">${MIN}</i><i class="m" style="left:${pct(1100)}%">1100</i><i class="m" style="left:${pct(1900)}%">1900</i><i style="left:100%">${MAX}</i></span></label>` +
    `<div class="rated-body" id="ratedBody"></div>` +
    `<p class="why-foot" id="ratedFoot"></p>`;
  $('.tab[data-tab="game"] .statuscard').after(card);
  const range = $("#ratedRange"), body = $("#ratedBody");
  card.style.setProperty("--maia-a", pct(1100) + "%");
  card.style.setProperty("--maia-b", pct(1900) + "%");

  function pct(r) { return ((r - MIN) / (MAX - MIN) * 100).toFixed(2); }
  const rating = () => Math.max(MIN, Math.min(MAX, Math.round((+S.humanRating || 1500) / 50) * 50));
  const band = r => r < 900 ? "Beginner" : r < 1300 ? "Casual" : r < 1700 ? "Club player" : r < 2000 ? "Strong club player"
    : r < 2200 ? "Expert" : r < 2500 ? "Master" : r < 2700 ? "Grandmaster" : "World class";

  const here = () => {
    const st = T.state(), ply = T.livePly();
    return { st, ply, key: st.startFen + "|" + st.hist.slice(0, ply).map(T.uciOf).join(" ") };
  };
  const usable = st => st.mode === "analysis" && !st.drill && !st.reviewing;

  // ---------------------------------------------------------------- the odds for one rating
  function mix(d, R) {
    const rs = d.ratings, lo = rs[0], hi = rs[rs.length - 1];
    const L = (p, r) => Math.log(Math.max(p[r] || 0, 1e-7));
    const rest = {};                    // each band's odds for the moves not listed
    for (const r of rs) rest[r] = Math.max(1e-7, 1 - d.moves.reduce((s, m) => s + (m.p[r] || 0), 0));
    let base;
    if (R <= lo) { const t = 1 + (lo - R) / 800; base = p => L(p, lo) / t; }            // weaker: flatter odds
    else if (R >= hi) base = p => L(p, hi);
    else {
      let a = lo; for (const r of rs) if (r <= R) a = r;
      const b = rs.find(r => r > R) ?? a, t = b === a ? 0 : (R - a) / (b - a);
      base = p => (1 - t) * L(p, a) + t * L(p, b);
    }
    const best = d.moves.find(m => m.uci === d.best), bw = best && best.win != null ? best.win : null;
    const lam = R > hi && bw != null ? (R - hi) / 500 : 0;       // stronger: lean on Stockfish (3 points of expected score per step)
    const z = d.moves.map(m => base(m.p) - (lam && m.win != null ? lam * Math.max(0, bw - m.win) / 3 : 0));
    const zr = base(rest) - lam * 15 / 3;
    const mx = Math.max(...z, zr);
    const e = z.map(v => Math.exp(v - mx)), er = Math.exp(zr - mx), tot = e.reduce((s, v) => s + v, er);
    const out = d.moves.map((m, i) => ({ ...m, q: e[i] / tot })).sort((x, y) => y.q - x.q);
    return { moves: out, other: er / tot };
  }

  function quality(d, m, fen) {
    const best = d.moves.find(x => x.uci === d.best);
    if (!best || best.win == null || m.win == null) return null;
    const mv = { from: m.uci.slice(0, 2), to: m.uci.slice(2, 4), promotion: m.uci[4] };
    try {
      return T.classifyMove({ before: best.win, after: m.win, best: d.best, played: m.uci, legal: d.legal, fen, move: mv }).cls;
    } catch (e) { return null; }
  }

  // ---------------------------------------------------------------- drawing
  function paint() {
    const { st, ply, key } = here();
    const show = usable(st);
    btn.hidden = true;
    only.hidden = !show;
    const mm = T.maiaMode();
    only.classList.toggle("on", mm === "only"); only.classList.toggle("off", mm === "off"); only.setAttribute("aria-pressed", String(mm !== "both"));
    { const word = { both: "Maia + engines", only: "Maia only", off: "Maia off" }[mm], sp = only.querySelector("span"); if (!sp) only.textContent = word; else if (sp.textContent !== word) sp.textContent = word; }
    only.title = { both: "Maia and the engines. Click: Maia only", only: "Maia only: no engine runs on the analysis board. Click: Maia off",
                   off: "Maia off: no Move for a rating, pressure or Future sight; just the engines. Click: Maia and the engines" }[mm];
    const open = show && mm !== "off";
    if (show && mm === "off") { if (ctrl) ctrl.abort(); clearTimeout(timer); kids++; pre++; seq++; cur = null; }
    card.hidden = !open;
    card.classList.toggle("folded", !!S.humanFold);
    const fb = $("#ratedFold");
    if (fb) { fb.setAttribute("aria-expanded", String(!S.humanFold)); fb.setAttribute("aria-label", S.humanFold ? "Show the other moves" : "Show fewer details"); }
    if (!open) { T.setArrows("rated", null); return; }
    const R = rating();
    if (S.halt || (T.deepPart && T.deepPart("deepMaia"))) {                            // "Engines off" (top left), or Deep analysis pausing Maia: nothing is worked out here
      const deep = !S.halt;
      if (ctrl) ctrl.abort();
      clearTimeout(timer); kids++; pre++; seq++;
      cur = null;
      if (+range.value !== R) range.value = R;
      $("#ratedVal").textContent = R; $("#ratedBand").textContent = band(R);
      set(body, deep ? `<p class="rated-wait">Deep analysis is on, so Maia waits and Stockfish has the computer. Turn Deep analysis off to see the move a ${R} player would play.</p>`
                     : `<p class="rated-wait">The engines are off, so nothing is worked out. Turn them on under Engines to see the move a ${R} player would play.</p>`);
      T.setArrows("rated", null); foot(null, R); return;
    }
    if (+range.value !== R) range.value = R;
    $("#ratedVal").textContent = R;
    $("#ratedBand").textContent = band(R);
    card.style.setProperty("--fill", pct(R) + "%");
    if (!cur || cur.key !== key) { load(); }
    if (!cur || (cur.loading && !cur.data)) { set(body, `<p class="rated-wait">Asking players of every rating…</p>`); T.setArrows("rated", null); foot(null, R); return; }
    // "Maia only": Maia's odds and nothing else, even when an answer kept from before has Stockfish's verdicts
    const d = S.maiaOnly && cur.data && cur.data.moves ? { ...cur.data, best: null, engine: null,
      obvious: cur.data.obvious && cur.data.obvious.label === "Only move" && cur.data.legal > 1 ? null : cur.data.obvious,
      moves: cur.data.moves.map(m => ({ ...m, win: null, cp: null, mate: null, line: [m.san] })) } : cur.data;
    if (cur.err || !d) { set(body, `<p class="rated-wait">${esc(cur.err || "No answer from the server.")}</p>`); T.setArrows("rated", null); foot(null, R); return; }
    if (!d.moves.length) { set(body, `<p class="rated-wait">${d.over ? "The game is over here." : esc(d.error || "No moves here.")}</p>`); T.setArrows("rated", null); foot(null, R); return; }
    const fen = T.fenAt(ply);
    const { moves, other } = mix(d, R);
    const top = moves[0], best = d.moves.find(m => m.uci === d.best);
    const cls = quality(d, top, fen), C = cls && T.CLS[cls];
    const who = top.q >= 0.995 ? `Nearly every ${R} player plays this` : `About ${Math.max(1, Math.round(top.q * 100))}% of ${R} players play this`;
    let note;
    if (!best) note = `${who}.`;
    else if (top.uci === d.best) note = `${who}, and it is ${esc(d.engine || "Stockfish")}'s choice too.`;
    else {
      const bq = (moves.find(m => m.uci === d.best) || { q: 0 }).q;
      note = `${who}. ${esc(d.engine || "Stockfish")} prefers <b>${esc(best.san)}</b>, which ${bq < 0.01 ? "fewer than 1%" : Math.round(bq * 100) + "%"} of them find.`;
    }
    const shown = moves.filter(m => m.q >= 0.015).slice(0, 6);
    const maxq = shown[0] ? shown[0].q : 1;
    const ob = d.obvious;
    const obTop = ob && ob.uci === top.uci;
    let html = `<div class="rated-pick"><b class="rated-san">${esc(top.san)}</b>${obTop ? `<span class="obv" title="${esc(ob.why)}">${esc(OBV[ob.label] || ob.label)}</span>` : ""}${C ? `<span class="vd" style="background:${C.color}">${C.label}</span>` : ""}` +
      `<button class="btn small ghost rr-dice" data-r="roll" title="Roll a ${R} move: one of these at random, as often as a ${R} player would play it" aria-label="Roll a ${R} move"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4.5"/><circle cx="8.7" cy="8.7" r=".9"/><circle cx="15.3" cy="8.7" r=".9"/><circle cx="12" cy="12" r=".9"/><circle cx="8.7" cy="15.3" r=".9"/><circle cx="15.3" cy="15.3" r=".9"/></svg></button>` +
      `<button class="btn small" data-r="play" data-uci="${top.uci}">Play it</button></div>` +
      `<p class="rated-note">${obTop ? `${esc(ob.why)} ` : ""}${note}</p>` +
      (ob && !obTop ? `<p class="rated-obv">Obvious here: <button class="lnk" data-r="play" data-uci="${ob.uci}">${esc(ob.san)}</button> <span class="obv">${esc(OBV[ob.label] || ob.label)}</span> ${esc(ob.why)}</p>` : "") +
      (d.stage === "fast" && !S.maiaOnly ? `<p class="rated-wait small">${esc(d.engine || "Stockfish")} is judging the moves…</p>` : "") +
      `<div class="rated-list" role="list">` +
      shown.map(m => {
        const c = quality(d, m, fen), K = c && T.CLS[c];
        return `<button class="rrow${m.uci === top.uci ? " me" : ""}" role="listitem" data-r="play" data-uci="${m.uci}" title="Play ${esc(m.san)}${m.line && m.line.length > 1 ? ": " + esc(m.line.join(" ")) : ""}">` +
          `<b>${esc(m.san)}${m.tag ? `<small class="obv" title="${esc(OBV[m.tag] || m.tag)}">${esc(OBV_SHORT[m.tag] || "")}</small>` : ""}</b><i><em style="width:${(100 * m.q / maxq).toFixed(1)}%"></em></i><span class="q">${m.q < 0.01 ? "<1" : Math.round(m.q * 100)}%</span>` +
          `<span class="g"${K ? ` style="color:${K.color}" title="${K.label}"` : ""}>${K ? K.glyph : ""}</span>` +
          `<span class="w">${m.win != null ? Math.round(m.win) + "%" : ""}</span></button>`;
      }).join("") +
      (other >= 0.03 ? `<div class="rrow rest"><b>Others</b><i><em style="width:${(100 * other / maxq).toFixed(1)}%"></em></i><span class="q">${Math.round(other * 100)}%</span><span class="g"></span><span class="w"></span></div>` : "") +
      `</div>` +
      `<div class="rated-acts"><span class="rated-key">${best ? `Right: ${fen.split(" ")[1] === "w" ? "White" : "Black"}'s winning chances after the move` : ""}</span></div>`;
    set(body, html);
    const arrows = [{ uci: top.uci, color: HUMAN, w: 18 }];
    const second = moves[1];
    if (second && second.q >= 0.2) arrows.unshift({ uci: second.uci, color: HUMAN2, w: 13 });
    if (hover && hover !== top.uci) arrows.push({ uci: hover, color: HUMAN, w: 14 });
    T.setArrows("rated", arrows);
    foot(d, R);
  }
  function foot(d, R) {
    const src = R < 1100 ? "Below 1100 this is an estimate: Maia's 1100 odds, spread wider."
      : R > 1900 ? `Above 1900 this is an estimate: Maia's 1900 odds, leaning on ${d && d.engine ? esc(d.engine) : "Stockfish"} more the higher you go.`
      : "From Maia, a network trained on millions of Lichess games between players of each rating.";
    set($("#ratedFoot"), `${src} Ratings are Lichess ratings.`);
  }

  // ---------------------------------------------------------------- asking the server
  async function ask(st, ply, stage, signal) {
    const r = await fetch("/api/human", { method: "POST", headers: { "Content-Type": "application/json" }, signal,
      body: JSON.stringify({ fen: st.startFen, moves: st.hist.slice(0, ply).map(T.uciOf), stage }) });
    if (r.status === 404) throw new Error("This needs the newer server. Restart serve.bat.");
    const data = await r.json();
    if (data && data.error && !data.moves) throw new Error(data.error);
    return data;
  }
  const keyAt = (st, ply) => st.startFen + "|" + st.hist.slice(0, ply).map(T.uciOf).join(" ");
  let ctrl = null;
  function load() {
    const { st, ply, key } = here();
    const have = cache.get(key);
    if (have && (have.stage === "full" || S.maiaOnly)) { cur = { key, data: have }; if (!S.maiaOnly) prefetch(st, ply); children(st, ply, have); return; }
    cur = { key, loading: true, data: have || null };
    clearTimeout(timer);
    const mine = ++seq;
    if (ctrl) ctrl.abort();                  // the position changed: questions about the old one are dropped
    ctrl = new AbortController();
    const signal = ctrl.signal;
    const done = (data, err) => {
      if (data && data.moves && !data.error) {
        const old = cache.get(key);
        if (!old || old.stage !== "full") cache.set(key, data);
      }
      if (data && data.moves) T.emit("rated", { key, data: cache.get(key) || data });
      if (mine !== seq || !cur || cur.key !== key) return;
      cur = { key, data: cache.get(key) || data, err, loading: !err && (!data || (data.stage !== "full" && !S.maiaOnly)) };
      if (cur.data && (cur.data.stage === "full" || S.maiaOnly)) cur.loading = false;
      paint();
    };
    // 1. Maia alone, at once: the move, its odds, whether it is obvious
    if (!have) ask(st, ply, "fast", signal).then(d => { done(d); if (mine === seq) children(st, ply, d); }, e => { if (e.name !== "AbortError") done(null, e.message || "The server is not answering."); });
    else children(st, ply, have);
    // 2. Stockfish's judgement, once you stop on a position for a moment (not with "Maia only")
    if (S.maiaOnly) return;
    timer = setTimeout(() => {
      if (mine !== seq) return;
      ask(st, ply, "full", signal).then(d => { done(d); if (mine === seq) prefetch(st, ply); }, e => { if (e.name !== "AbortError") done(null, e.message || "The server is not answering."); });
    }, 80);
  }
  // the moves you are likely to play next (the rated moves, Stockfish's) are asked for now, so that after
  // you play one the purple arrow is already there
  let kids = 0;
  function children(st, ply, d) {
    if (!d || !d.moves || !d.moves.length) return;
    const R = rating(), mixed = mix(d, R).moves;
    const base = st.hist.slice(0, ply).map(T.uciOf), mine = ++kids;
    const ucis = [...new Set([...(d.best ? [d.best] : []), ...mixed.slice(0, 5).map(m => m.uci)])]
      .filter(u => !cache.has(prefixKey(st.startFen, base.concat(u)))).slice(0, 6);
    if (!ucis.length) return;
    // one question for all of them: Maia runs them as one batch, after the position on the screen
    fetch("/api/human/next", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fen: st.startFen, moves: base, next: ucis }) })
      .then(r => r.json()).then(j => {
        if (mine !== kids && kids - mine > 3) return;
        for (const [u, nd] of Object.entries((j && j.answers) || {})) {
          const k = prefixKey(st.startFen, base.concat(u));
          const old = cache.get(k);
          if (nd && nd.moves && !nd.error && (!old || (old.stage !== "full" && nd.stage === "full"))) cache.set(k, nd);
        }
      }).catch(() => {});
  }
  // stepping back through a game: get the next position ready before you press the arrow
  let pre = 0;
  function prefetch(st, ply) {
    const next = ply + 1;
    if (next > st.hist.length) return;
    const k = keyAt(st, next);
    if (cache.has(k) && cache.get(k).stage === "full") return;
    const mine = ++pre;
    setTimeout(() => {
      if (mine !== pre) return;
      ask(st, next, "full").then(d => { if (d && d.moves && !d.error) cache.set(k, d); }).catch(() => {});
    }, 250);
  }

  // ---------------------------------------------------------------- obvious moves in the move list
  const OBV = { "Recapture": "Recapture", "Only move": "Only move", "Escape check": "Escape check", "Free piece": "Free piece", "Mate": "Mate", "Everyone": "Every rating plays it" };
  const OBV_SHORT = { "Recapture": "recap", "Only move": "only", "Escape check": "forced", "Free piece": "free", "Mate": "mate", "Everyone": "all" };
  const labels = new Map();           // game key -> [label per ply]
  const byMove = new Map();           // start + moves up to and including a move -> its label (or null)
  const prefixKey = (start, ucis) => start + "|" + ucis.join(" ");
  // the obvious label of move k of the game on the board (app.js asks, to show a correct obvious move in grey)
  // ...and whether it was also correct, when no verdict says so: by Stockfish's look at the position before it
  // (from Move for a rating's own answers), within the "good" threshold of the best move; else trusted
  T.obviousOk = k => {
    const st = T.state();
    const d = cache.get(prefixKey(st.startFen, st.hist.slice(0, k).map(T.uciOf)));
    if (!d || d.stage !== "full" || !d.best) return true;
    const played = T.uciOf(st.hist[k]), best = d.moves.find(m => m.uci === d.best), m = d.moves.find(x => x.uci === played);
    if (!best || best.win == null || !m || m.win == null) return true;
    return best.win - m.win < ((S.thr && S.thr.good) || 5);
  };
  T.obviousAt = k => {
    const st = T.state();
    if (k >= st.hist.length) return null;
    return byMove.get(prefixKey(st.startFen, st.hist.slice(0, k + 1).map(T.uciOf))) || null;
  };
  let labelT = 0, labelKey = "";
  function moveList() {
    const st = T.state();
    if (!st.hist.length) return;
    if (S.halt || (T.deepPart && T.deepPart("deepMaia"))) {      // engines off, or Deep analysis: show the labels already known, ask for nothing new
      const known = labels.get(st.startFen + "|" + st.hist.map(T.uciOf).join(" "));
      if (known) decorate(known);
      return;
    }
    const key = st.startFen + "|" + st.hist.map(T.uciOf).join(" ");
    const got = labels.get(key);
    if (got) { decorate(got); return; }
    // a shorter game that this one extends: show what is known while the rest is asked
    for (const [k, v] of labels) if (key.startsWith(k)) decorate(v);
    if (labelKey === key) return;
    labelKey = key;
    clearTimeout(labelT);
    labelT = setTimeout(async () => {
      try {
        const r = await fetch("/api/obvious", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fen: st.startFen, moves: st.hist.map(T.uciOf) }) });
        if (!r.ok) return;
        const d = await r.json();
        if (labels.size > 40) labels.clear();
        if (byMove.size > 20000) byMove.clear();
        const list = d.labels || [], ucis = st.hist.map(T.uciOf);
        labels.set(key, list);
        list.forEach((lab, i) => byMove.set(prefixKey(st.startFen, ucis.slice(0, i + 1)), lab || null));
        if (labelKey === key) { decorate(list); T.render && T.render(false); }   // the move list and verdicts turn grey
      } catch (e) { /* no labels */ }
    }, 120);
  }
  function decorate(list) {
    document.querySelectorAll("#moves .m[data-p]").forEach(el => {
      const lab = list[+el.dataset.p - 1];
      const has = el.querySelector(".obvm");
      if (!lab) { if (has) has.remove(); return; }
      if (has && has.dataset.l === lab) return;
      if (has) has.remove();
      el.insertAdjacentHTML("beforeend", `<small class="obvm" data-l="${esc(lab)}" title="Obvious: ${esc(OBV[lab] || lab)}">${esc(OBV_SHORT[lab] || "")}</small>`);
    });
  }

  function play(uci) {
    T.commitMove({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  }

  // ---------------------------------------------------------------- events
  btn.onclick = () => { S.humanFold = !S.humanFold; T.save(); paint(); };
  range.oninput = () => { S.humanRating = +range.value; paint(); };
  range.onchange = () => T.save();
  card.onclick = e => {
    const t = e.target.closest("[data-r]"); if (!t) return;
    const what = t.dataset.r;
    if (what === "fold") { S.humanFold = !S.humanFold; T.save(); paint(); }
    else if (what === "play" && t.dataset.uci) { hover = null; play(t.dataset.uci); }
    else if (what === "roll" && cur && cur.data && cur.data.moves.length) {
      const { moves } = mix(cur.data, rating());
      const tot = moves.reduce((s, m) => s + m.q, 0);
      let x = Math.random() * tot, pick = moves[0];
      for (const m of moves) { x -= m.q; if (x <= 0) { pick = m; break; } }
      hover = null; play(pick.uci);
    }
  };
  card.addEventListener("pointerover", e => {
    const t = e.target.closest(".rrow[data-uci]"), u = t ? t.dataset.uci : null;
    if (u !== hover) { hover = u; paint(); }
  });
  card.addEventListener("pointerleave", () => { if (hover) { hover = null; paint(); } });
  T.on("render", () => { paint(); moveList(); });
  T.on("halt", () => { paint(); moveList(); });
  T.on("deep", () => { cur = null; paint(); moveList(); });
  T.on("maiaOnly", () => { cur = null; paint(); });
  T.on("maia", () => { cur = null; paint(); moveList(); });
  // a feature asked for a position's answer and got it: let the purple arrow use it too
  T.on("humanAnswer", () => { if (cur && cur.loading) { const d = cache.get(cur.key); if (d && d.stage === "full") { cur = { key: cur.key, data: d }; paint(); } } });
  // for the other features (pressure, trails, voices, future sight): the answers known so far, by position
  T.rated = { mix, state: () => cur, paint, rating, keyAt, get: k => cache.get(k) || null,
    put(k, d) { const old = cache.get(k); if (d && d.moves && !d.error && (!old || old.stage !== "full")) cache.set(k, d); },
    ask: (st, ply, stage, signal) => ask(st, ply, stage, signal) };
  paint();
})();
