/* Pressure: how hard this position is for a human, not how good it is (the same sums as engine/pressure.py).
   From Move for a rating's answer (Maia's odds for every rating, Stockfish's verdict on each move) it works
   out the chance that a player of the slider's rating goes wrong here (plays a move that gives away 8 or more
   points of expected score), for the side to move now and for the other side after the likeliest reply.
   With "Maia only" there are no verdicts, so it shows how split the players are instead, and says so.
   Other features listen: T.on("pressure", p) (the music, the landscape). */
(() => {
  "use strict";
  const T = window.Tabula; if (!T || !T.rated) return;
  const { $, esc, S } = T;
  const WRONG = 8, REST_LOSS = 15, REST_WRONG = 0.7;

  // the pressure on the side to move in one answer, for one rating
  function pressureOf(d, R) {
    if (!d || !d.moves || !d.moves.length) return null;
    const { moves, other } = T.rated.mix(d, R);
    const top = moves[0];
    const best = d.best && !S.maiaOnly ? d.moves.find(m => m.uci === d.best) : null;
    if (!best || best.win == null) return { kind: "spread", pressure: Math.round(100 * (1 - top.q)), top, loss: null, topLoss: null };
    let wrong = 0, loss = 0;
    for (const m of moves) {
      const l = m.win == null ? REST_LOSS : Math.max(0, best.win - m.win);
      loss += m.q * l; if (l >= WRONG) wrong += m.q;
    }
    loss += other * REST_LOSS; wrong += other * REST_WRONG;
    return { kind: "wdl", pressure: Math.round(100 * Math.min(1, wrong)), loss, top, best,
      topLoss: top.win == null ? null : Math.max(0, best.win - top.win), win: best.win };
  }
  T.pressureOf = pressureOf;

  const card = document.createElement("div");
  card.className = "pscard"; card.id = "pressureCard"; card.hidden = true;
  card.innerHTML = `<div class="ps-head"><span class="ps-title">Pressure</span><span class="ps-for" id="prFor"></span></div><div class="ps-body" id="prBody"></div>`;
  ($("#ratedCard") || $('.tab[data-tab="game"] .statuscard')).after(card);
  const body = $("#prBody");
  const set = (el, html) => { if (el._h !== html) { el._h = html; el.innerHTML = html; } };

  const word = (p, kind) => kind === "spread"
    ? (p < 25 ? "Most agree" : p < 50 ? "Split" : p < 70 ? "Very split" : "Anyone's guess")
    : (p < 12 ? "Calm" : p < 30 ? "Tricky" : p < 55 ? "Hard" : p < 75 ? "Treacherous" : "A trap");
  const heat = p => `hsl(${Math.round(200 - 200 * Math.min(1, p / 85))} 85% ${p > 60 ? 58 : 55}%)`;
  const side = c => (c === "w" ? "White" : "Black");

  let childT = 0, childKey = "", last = null;
  function paint() {
    const st = T.state(), ply = T.livePly();
    const show = st.mode === "analysis" && !st.drill && !st.reviewing && S.pressure !== false && !S.maiaOff && !(T.deepPart && T.deepPart("deepMaia"));     // the gauge is Maia's (paused by Deep analysis)
    card.hidden = !show;
    if (!show) return;
    const R = T.rated.rating();
    $("#prFor").textContent = `for a ${R} player`;
    const key = T.rated.keyAt(st, ply);
    const d = T.rated.get(key);
    const turn = T.fenAt(ply).split(" ")[1];
    if (S.halt) { set(body, `<p class="ps-wait">The engines are off, so nothing is measured.</p>`); emit(null); return; }
    const judging = d && d.moves && d.moves.length && !S.maiaOnly && d.stage !== "full";
    const me = judging ? null : pressureOf(d, R);
    if (judging) {
      set(body, `<div class="ps-g pending"><div class="ps-g-top"><span class="ps-who">On ${side(turn)}, to move</span><b>…</b></div><i class="ps-bar"><em></em></i></div>` +
        `<div class="ps-g pending"><div class="ps-g-top"><span class="ps-who">On ${side(turn === "w" ? "b" : "w")}</span><b>…</b></div><i class="ps-bar"><em></em></i></div>`);
      return;
    }
    if (!me && T.kinglessGame && T.kinglessGame()) { set(body, `<p class="ps-wait">Pressure is measured with Maia, which only knows normal chess (a king on each side).</p>`); emit(null); return; }
    if (!me) { set(body, `<p class="ps-wait">${d && d.over ? "The game is over here." : "Measuring…"}</p>`); emit(null); return; }
    // the other side, after the move most players of this rating make here
    const ck = T.rated.keyAt(st, ply) + " " + me.top.uci;
    const childAt = st.startFen + "|" + st.hist.slice(0, ply).map(T.uciOf).concat(me.top.uci).join(" ");
    const cd = T.rated.get(childAt);
    const ready = cd && (cd.stage === "full" || S.maiaOnly || me.kind === "spread");
    const them = ready ? pressureOf(cd, R) : null;
    if (!ready && childKey !== ck && me.kind === "wdl") { childKey = ck; fetchChild(st, ply, me.top.uci, childAt); }
    const gauge = (who, p, note) => p ? `<div class="ps-g" style="--h:${heat(p.pressure)};--v:${p.pressure}%">` +
      `<div class="ps-g-top"><span class="ps-who">${who}</span><b>${p.pressure}%</b><span class="ps-word">${word(p.pressure, p.kind)}</span></div>` +
      `<i class="ps-bar"><em></em></i>${note ? `<p class="ps-note">${note}</p>` : ""}</div>`
      : `<div class="ps-g pending"><div class="ps-g-top"><span class="ps-who">${who}</span><b>…</b></div><i class="ps-bar"><em></em></i></div>`;
    let noteMe;
    if (me.kind === "spread") noteMe = `${me.pressure < 25 ? "Most" : "Only " + Math.round(100 - me.pressure) + "% of"} ${R} players agree on <b>${esc(me.top.san)}</b>. Without the engines this is how split they are, not how often they go wrong.`;
    else if (me.topLoss != null && me.topLoss >= WRONG) noteMe = `The popular move, <b>${esc(me.top.san)}</b>, is the mistake${me.best ? `; <b>${esc(me.best.san)}</b> is right` : ""}.`;
    else if (me.pressure < 12) noteMe = `Almost any sensible move is fine here.`;
    else noteMe = `${me.pressure}% of ${R} players go wrong here, giving away ${me.loss.toFixed(1)} points on average.`;
    set(body, gauge(`On ${side(turn)}, to move`, me, noteMe) +
      gauge(`On ${side(turn === "w" ? "b" : "w")}, after ${esc(me.top.san)}`, them, them && them.kind === "wdl" && them.pressure >= 30 ? `Steer here and ${side(turn === "w" ? "b" : "w")} has to find something.` : ""));
    emit({ ply, key, turn, me, them, R });
  }
  function emit(p) {
    const sig = p ? `${p.key}|${p.me.pressure}|${p.them ? p.them.pressure : "-"}|${p.R}` : "none";
    if (sig === last) return;
    last = sig; T.pressureNow = p; T.emit("pressure", p);
  }
  async function fetchChild(st, ply, uci, k) {
    clearTimeout(childT);
    childT = setTimeout(async () => {
      if (S.halt) return;
      const st2 = { startFen: st.startFen, hist: st.hist.slice(0, ply) };
      try {
        const r = await fetch("/api/human", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fen: st2.startFen, moves: st2.hist.map(T.uciOf).concat(uci), stage: S.maiaOnly ? "fast" : "full" }) });
        const d = await r.json();
        if (d && d.moves) { T.rated.put(k, d); paint(); }
      } catch (e) { /* the next render asks again */ }
    }, 260);
  }
  T.on("render", paint);
  T.on("rated", paint);
  T.on("halt", paint);
  T.on("deep", () => { childKey = ""; paint(); });
  T.on("maiaOnly", () => { childKey = ""; paint(); });
  T.on("maia", () => { childKey = ""; paint(); });
  T.pressure = { paint, pressureOf };
  paint();
})();
