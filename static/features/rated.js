/* Move for a rating. On the analysis board: drag a rating and see the move a player of that rating
   would most likely play here, the other moves they'd consider with their odds, and what Stockfish
   thinks of each. 1100-1900 come straight from Maia's networks (trained on Lichess games of each
   rating band, engine/maia.py); below 1100 Maia's 1100 odds are flattened, above 1900 Maia's 1900
   odds lean more and more towards Stockfish's judgement. The server sends every band's odds at once
   (/api/human), so dragging the slider is instant. */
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

  const card = document.createElement("div");
  card.className = "ratedcard"; card.id = "ratedCard"; card.hidden = true;
  card.innerHTML =
    `<div class="rated-head"><span class="rated-title">Move for a rating</span>` +
    `<button class="btn icon ghost small" data-r="close" aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>` +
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
    btn.hidden = !show;
    const open = show && !!S.humanOn;
    btn.classList.toggle("on", open); btn.setAttribute("aria-pressed", String(open));
    card.hidden = !open;
    if (!open) { T.setArrows("rated", null); return; }
    const R = rating();
    if (+range.value !== R) range.value = R;
    $("#ratedVal").textContent = R;
    $("#ratedBand").textContent = band(R);
    card.style.setProperty("--fill", pct(R) + "%");
    if (!cur || cur.key !== key) { load(); }
    if (!cur || cur.loading) { set(body, `<p class="rated-wait">Asking players of every rating…</p>`); T.setArrows("rated", null); foot(null, R); return; }
    const d = cur.data;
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
    let html = `<div class="rated-pick"><b class="rated-san">${esc(top.san)}</b>${C ? `<span class="vd" style="background:${C.color}">${C.label}</span>` : ""}` +
      `<button class="btn small" data-r="play" data-uci="${top.uci}">Play it</button></div>` +
      `<p class="rated-note">${note}</p>` +
      `<div class="rated-list" role="list">` +
      shown.map(m => {
        const c = quality(d, m, fen), K = c && T.CLS[c];
        return `<button class="rrow${m.uci === top.uci ? " me" : ""}" role="listitem" data-r="play" data-uci="${m.uci}" title="Play ${esc(m.san)}${m.line && m.line.length > 1 ? ": " + esc(m.line.join(" ")) : ""}">` +
          `<b>${esc(m.san)}</b><i><em style="width:${(100 * m.q / maxq).toFixed(1)}%"></em></i><span class="q">${m.q < 0.01 ? "<1" : Math.round(m.q * 100)}%</span>` +
          `<span class="g"${K ? ` style="color:${K.color}" title="${K.label}"` : ""}>${K ? K.glyph : ""}</span>` +
          `<span class="w">${m.win != null ? Math.round(m.win) + "%" : ""}</span></button>`;
      }).join("") +
      (other >= 0.03 ? `<div class="rrow rest"><b>Others</b><i><em style="width:${(100 * other / maxq).toFixed(1)}%"></em></i><span class="q">${Math.round(other * 100)}%</span><span class="g"></span><span class="w"></span></div>` : "") +
      `</div>` +
      `<div class="rated-acts"><button class="btn small ghost" data-r="roll" title="Play one of these moves at random, as often as a ${R} player would">Roll a ${R} move</button>` +
      `<span class="rated-key">${best ? `Right: ${fen.split(" ")[1] === "w" ? "White" : "Black"}'s winning chances after the move` : ""}</span></div>`;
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
  function load() {
    const { st, ply, key } = here();
    if (cache.has(key)) { cur = { key, data: cache.get(key) }; return; }
    cur = { key, loading: true };
    clearTimeout(timer);
    const mine = ++seq;
    timer = setTimeout(async () => {             // stepping quickly through a game asks only where you stop
      let data = null, err = null;
      try {
        const r = await fetch("/api/human", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fen: st.startFen, moves: st.hist.slice(0, ply).map(T.uciOf) }) });
        if (r.status === 404) err = "This needs the newer server. Restart serve.bat.";
        else data = await r.json();
        if (data && data.error && !data.moves) err = data.error;
      } catch (e) { err = "The server is not answering."; }
      if (data && data.moves && data.moves.length && !data.error) cache.set(key, data);
      if (mine !== seq || !cur || cur.key !== key) return;
      cur = { key, data, err };
      paint();
    }, 180);
  }

  function play(uci) {
    T.commitMove({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  }

  // ---------------------------------------------------------------- events
  btn.onclick = () => { S.humanOn = !S.humanOn; T.save(); paint(); };
  range.oninput = () => { S.humanRating = +range.value; paint(); };
  range.onchange = () => T.save();
  card.onclick = e => {
    const t = e.target.closest("[data-r]"); if (!t) return;
    const what = t.dataset.r;
    if (what === "close") { S.humanOn = false; T.save(); paint(); }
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
  T.on("render", paint);
  T.rated = { mix, state: () => cur, paint };
  paint();
})();
