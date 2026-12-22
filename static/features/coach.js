/* The coach: after a game review, the numbers are put into words. A short summary of the game
   (accuracy, the turning point, the weakest phase), then a note for each key moment, written from
   Stockfish's lines by /api/explain. The summary is also saved with the game for the progress page. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const { $, esc, CLS } = T;
  const BAD = ["blunder", "miss", "mistake", "inaccuracy"];
  const maxNotes = () => Math.max(2, +T.S.coachMax || 12);
  const PHASE_NAME = { o: "opening", m: "middlegame", e: "endgame" };

  const box = document.createElement("div");
  box.className = "coachbox"; box.id = "coachBox"; box.hidden = true;
  $("#reviewResult .accrow").after(box);
  let job = null;          // { key, summary, notes: [{k, cls, text, state}], done }

  // opening while in book (or the first 10 moves), endgame once the queens are off or little is left
  function phaseOf(fen, k, book) {
    if (k < Math.max(book, 20)) return "o";
    const b = fen.split(" ")[0];
    const heavy = (b.match(/[qQ]/g) || []).length, minor = (b.match(/[rRbBnN]/g) || []).length;
    return heavy === 0 || (heavy <= 2 && minor <= 2) || minor + heavy <= 4 ? "e" : "m";
  }
  function summarise({ review, hist, fenAt, playerName }) {
    const N = hist.length, book = T.openingInfo(N).book;
    const mine = hist.some(h => h.you), you = mine ? hist.find(h => h.you).color : null;
    const ph = { w: { o: [0, 0], m: [0, 0], e: [0, 0] }, b: { o: [0, 0], m: [0, 0], e: [0, 0] } };
    let turn = null;
    review.moves.forEach((m, k) => {
      const c = hist[k].color, p = phaseOf(fenAt(k), k, book);
      if (m.cls !== "book") { ph[c][p][0]++; ph[c][p][1] += m.loss || 0; }
      if (BAD.includes(m.cls) && (m.loss || 0) >= 8 && (!turn || m.loss > turn.loss)) turn = { k, loss: m.loss, color: c, san: hist[k].san };
    });
    return { mine, you, ph, turn, book, opening: T.openingInfo(N).name, acc: review.acc, counts: review.counts, N, name: playerName };
  }
  const num = k => { const h = T.state().hist[k]; return `${T.moveNo(k)}${(h ? h.color === "b" : k % 2) ? "…" : "."}`; };
  function summaryText(s) {
    const out = [], side = c => (c === "w" ? "White" : "Black"), who = c => (s.mine ? (c === s.you ? "You" : s.name(c)) : side(c));
    const f = a => (a == null ? "–" : a.toFixed(1) + "%");
    if (s.mine) out.push(`You played at ${f(s.acc[s.you])} accuracy${s.acc[T.other(s.you)] != null ? `; ${s.name(T.other(s.you))} at ${f(s.acc[T.other(s.you)])}` : ""}.`);
    else out.push(`${s.name("w")} played at ${f(s.acc.w)} accuracy, ${s.name("b")} at ${f(s.acc.b)}.`);
    if (s.turn) out.push(`The game turned on move ${T.moveNo(s.turn.k)}: ${who(s.turn.color) === "You" ? "your" : who(s.turn.color) + "'s"} ${s.turn.san} gave up about ${Math.round(s.turn.loss)}% of the winning chances.`);
    else out.push("Neither side made a move that swung the game by itself.");
    const c = s.mine ? s.you : null;
    if (c) {
      const avg = Object.entries(s.ph[c]).filter(([, v]) => v[0] >= 3).map(([p, v]) => [p, v[1] / v[0]]).sort((a, b) => b[1] - a[1]);
      if (avg.length >= 2 && avg[0][1] >= 1.5) {
        const best = avg[avg.length - 1];
        out.push(`Your weakest phase was the ${PHASE_NAME[avg[0][0]]} (about ${avg[0][1].toFixed(1)}% lost per move)${best[1] < 1 ? `; your ${PHASE_NAME[best[0]]} was clean` : ""}.`);
      } else if (avg.length) out.push("You kept the same level through every phase of the game.");
      const n = k => (s.counts[c][k] || 0), bits = [];
      if (n("blunder")) bits.push(`${n("blunder")} blunder${n("blunder") > 1 ? "s" : ""}`);
      if (n("mistake")) bits.push(`${n("mistake")} mistake${n("mistake") > 1 ? "s" : ""}`);
      if (n("brilliant")) bits.push(`${n("brilliant")} brilliant move${n("brilliant") > 1 ? "s" : ""}`);
      if (bits.length) out.push(`In all: ${bits.join(", ")}.`);
    }
    return out;
  }
  // saved with the game, for the progress page
  function saveSummary(s, meta) {
    if (!s.mine) return;
    const h = T.loadHist(), e = h.find(x => x.id === (meta.histId || meta.id) && x.kind !== "watch");
    if (!e) return;
    const c = s.you, cnt = {};
    for (const k of ["brilliant", "great", "best", "inaccuracy", "mistake", "blunder"]) cnt[k] = s.counts[c][k] || 0;
    e.sum = { ph: s.ph[c], cnt, opening: s.opening || "", turn: s.turn && s.turn.color === c ? T.moveNo(s.turn.k) : null };
    T.saveHist(h);
  }

  function pickMoments(review, hist, mine) {
    const all = review.moves.map((m, k) => ({ k, m })).filter(({ k, m }) => hist[k] && (!mine || hist[k].you));
    const bad = all.filter(x => BAD.includes(x.m.cls)).sort((a, b) => (b.m.loss || 0) - (a.m.loss || 0)).slice(0, maxNotes() - 2);
    const good = all.filter(x => x.m.cls === "brilliant" || x.m.cls === "great").slice(0, 2);
    return bad.concat(good).sort((a, b) => a.k - b.k);
  }
  // The badge already names the class (as the review judged it), so the note says what happened:
  // what the move cost, in Stockfish's terms where it can name it, and what was better.
  function noteText(d, m, san) {
    const w = d && d.why, lost = `gave up about ${Math.round(m.loss || 0)}% of the winning chances`;
    if (!w) return `${san} ${lost}.${m.bestSan ? ` The review preferred ${m.bestSan}.` : ""}`;
    if (!BAD.includes(m.cls)) return [w.headline].concat((w.also || []).slice(0, 1)).join(" ");
    if (w.verdict === "best" || w.verdict === "excellent") {
      return `The review marked ${san} down by about ${Math.round(m.loss || 0)}%, but a longer look by Stockfish rates it fine. ${w.headline}`;
    }
    const better = w.best ? ` Better was ${w.best.san}${w.best.why ? ", which " + w.best.why : ""}.` : m.bestSan ? ` The review preferred ${m.bestSan}.` : "";
    return `${san} ${w.problem || lost}.${better}`;
  }
  async function write(ev) {
    const st = T.state(), key = st.startFen + "|" + st.hist.map(T.uciOf).join(" ");
    const s = summarise(ev);
    saveSummary(s, ev.meta);
    const moments = pickMoments(ev.review, ev.hist, s.mine);
    const mine = job = { key, summary: summaryText(s), notes: moments.map(({ k, m }) => ({ k, m, san: ev.hist[k].san, color: ev.hist[k].color, text: "", state: "wait" })), done: false,
                         paused: T.S.coachAuto === false, resume: null };
    paint();
    if (mine.paused) await new Promise(res => (mine.resume = res));       // Settings: notes only when asked for
    if (job !== mine) return;
    mine.paused = false; paint();
    const base = ev.hist.map(T.uciOf);
    for (const n of mine.notes) {
      if (job !== mine) return;
      n.state = "busy"; paint();
      let d = null;
      try {
        const r = await fetch("/api/explain", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fen: st.startFen, moves: base.slice(0, n.k), move: base[n.k], known: T.knownOf(n.k) }) });
        if (r.ok) d = await r.json();
      } catch (e) { /* the note falls back to the review's own numbers */ }
      n.text = noteText(d, n.m, n.san); n.state = "done";
      paint();
    }
    mine.done = true; paint();
  }
  function paint() {
    const st = T.state(), key = st.startFen + "|" + st.hist.map(T.uciOf).join(" ");
    const show = job && st.review && job.key === key;
    box.hidden = !show;
    if (!show) return;
    const left = job.notes.filter(n => n.state !== "done").length;
    const html = `<div class="glabel">The coach</div><div class="coach-sum">${job.summary.map(t => `<p>${esc(t)}</p>`).join("")}</div>` +
      (job.paused && job.notes.length ? `<button class="btn" data-coach="write">Write notes on ${job.notes.length} key moment${job.notes.length === 1 ? "" : "s"}</button>` :
       job.notes.length ? `<div class="glabel">Key moments${left ? ` <span class="count">writing ${job.notes.length - left + 1} of ${job.notes.length}…</span>` : ""}</div>` +
        `<div class="notes">${job.notes.map(n => {
          const c = CLS[n.m.cls] || CLS.good;
          return `<button class="note${T.livePly() === n.k + 1 ? " on" : ""}" data-p="${n.k + 1}"><span class="cls" style="background:${c.color}">${c.glyph}</span>` +
            `<span class="nb"><b>${num(n.k)} ${esc(n.san)}</b><span>${n.state === "done" ? esc(n.text) : n.state === "busy" ? "Looking at it…" : ""}</span></span></button>`;
        }).join("")}</div>` : `<p class="tip">No mistakes worth a note in this game.</p>`);
    if (box._h !== html) { box._h = html; box.innerHTML = html; }
  }
  box.onclick = e => {
    if (e.target.closest('[data-coach="write"]') && job && job.resume) { job.resume(); return; }
    const b = e.target.closest(".note"); if (b) T.navTo(+b.dataset.p);
  };
  T.on("review", ev => { write(ev); });
  T.on("render", paint);
  T.coach = { phaseOf, summarise, summaryText, job: () => job };
})();
