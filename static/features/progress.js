/* Progress: your own games in numbers. Accuracy over time, results by opponent and by colour, and
   where you lose ground: by phase of the game and by opening. Built from the games saved in this
   browser; the phase and mistake figures come from games you have reviewed. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const { esc, LEVELS } = T;
  const sheet = T.makeSheet("progressSheet", "Progress", "wide progress");
  const pct = (a, b) => (b ? Math.round(100 * a / b) : 0);

  // games imported from chess.com and Lichess (Games, Get your online games), shown next to yours here or on their own
  let imported = [], src = "tabula";
  async function loadImported() {
    if (T.S.impProgress === false) { imported = []; return; }
    try { imported = ((await fetch("/api/import/games").then(r => r.json())).games || []).map(g => ({ ...g, imported: true })); }
    catch (e) { imported = []; }
    if (!imported.length && src !== "tabula") src = "tabula";
  }
  const SRC_NAME = { tabula: "Tabula", "chess.com": "chess.com", lichess: "Lichess", all: "All" };
  function chosen() {
    const mine = T.ladder.myGames().slice().reverse();          // oldest first
    const online = imported.slice().sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")));
    return src === "tabula" ? mine : src === "all" ? mine.concat(online) : online.filter(g => g.source === src);
  }
  function openingOf(g) {
    if (g.opening) return g.opening.split(",")[0].split(":")[0];
    if ((g.startFen || T.START) !== T.START) return "";
    if (g.sum && g.sum.opening) return g.sum.opening.split(",")[0].split(":")[0];
    let best = 0, name = "";
    for (const o of T.openings()) {
      let k = 0; while (k < o.uci.length && k < g.moves.length && o.uci[k] === g.moves[k]) k++;
      if (k > best && k >= 3) { best = k; name = o.name.split(",")[0].split(":")[0]; }
    }
    return name;
  }
  function stats() {
    const games = chosen();
    const s = T.ladder.scoreOf;
    const by = (key) => { const m = new Map(); games.forEach(g => { const k = key(g); if (k === "" || k == null) return; const r = m.get(k) || { n: 0, pts: 0, acc: [], w: 0, d: 0, l: 0 }; r.n++; r.pts += s(g); if (g.acc != null) r.acc.push(g.acc); s(g) === 1 ? r.w++ : s(g) === 0 ? r.l++ : r.d++; m.set(k, r); }); return m; };
    const ph = { o: [0, 0], m: [0, 0], e: [0, 0] }, cnt = { blunder: 0, mistake: 0, inaccuracy: 0, brilliant: 0, great: 0 };
    let reviewed = 0;
    games.forEach(g => { if (!g.sum) return; reviewed++; for (const p of "ome") { ph[p][0] += g.sum.ph[p][0]; ph[p][1] += g.sum.ph[p][1]; } for (const k in cnt) cnt[k] += g.sum.cnt[k] || 0; });
    return { games, total: by(() => "all").get("all") || { n: 0, pts: 0, acc: [], w: 0, d: 0, l: 0 }, bot: by(g => g.level), colour: by(g => g.human),
             opening: by(openingOf), speed: by(g => g.speed || ""), ph, cnt, reviewed, accs: games.filter(g => g.acc != null).map(g => ({ acc: g.acc, date: g.date, level: g.level })) };
  }
  const mean = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);

  // accuracy over time: one dot per reviewed game, with a five-game moving average
  function chart(accs) {
    const W = 560, H = 170, L = 34, R = 10, Tp = 10, B = 24, n = accs.length;
    const lo = Math.max(0, Math.floor((Math.min(...accs.map(a => a.acc)) - 5) / 10) * 10), hi = 100;
    const x = i => L + (n === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (n - 1)), y = v => Tp + (H - Tp - B) * (1 - (v - lo) / (hi - lo));
    const avg = accs.map((_, i) => mean(accs.slice(Math.max(0, i - 4), i + 1).map(a => a.acc)));
    const grid = []; for (let v = lo; v <= hi; v += (hi - lo) / 4) grid.push(v);
    return `<svg class="pchart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Accuracy in each reviewed game, oldest to newest">` +
      grid.map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="g"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${Math.round(v)}</text>`).join("") +
      (n > 1 ? `<polyline class="avg" points="${avg.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ")}"/>` : "") +
      accs.map((a, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(a.acc).toFixed(1)}" r="3.6"><title>${a.acc.toFixed(1)}% vs ${esc((LEVELS[a.level] || {}).name || "Tabula")} · ${new Date(a.date).toLocaleDateString()}</title></circle>`).join("") +
      `<text x="${L}" y="${H - 6}">oldest</text><text x="${W - R}" y="${H - 6}" text-anchor="end">newest</text></svg>`;
  }
  const bar = (label, value, max, text, cls = "") => `<div class="hbar ${cls}"><b>${esc(label)}</b><i><em style="width:${max ? Math.max(2, 100 * value / max).toFixed(1) : 0}%"></em></i><span>${esc(text)}</span></div>`;

  function srcBar() {
    if (!imported.length) return "";
    const have = ["tabula", ...["chess.com", "lichess"].filter(x => imported.some(g => g.source === x)), "all"];
    return `<div class="chips psrc" role="group" aria-label="Which games">${have.map(x => `<button data-src="${x}" class="${src === x ? "on" : ""}" aria-pressed="${src === x}">${SRC_NAME[x]}</button>`).join("")}</div>`;
  }
  function paint() {
    const st = stats(), n = st.total.n;
    if (!n && src !== "tabula" && src !== "all") { src = "all"; return paint(); }
    if (!n && src === "tabula" && imported.length) { src = "all"; return paint(); }      // (only imported games so far)
    if (!n && src === "all") src = "tabula";
    if (!n) {
      sheet.body.innerHTML = `<div class="emptystate"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M4 19V5M4 19h16M8 15l3-4 3 2 5-6"/></svg><b>No finished games yet</b><p>Play a bot to the end and your results start to add up here.</p><button class="btn primary" data-go="new">New game</button></div>`;
      return;
    }
    let [rating] = T.ladder.estimateText(T.ladder.estimate());
    let ratingLabel = "estimated rating";
    if (src === "chess.com" || src === "lichess") { const r = st.games.slice().reverse().find(g => g.myRating); rating = r ? String(r.myRating) : "–"; ratingLabel = `your ${SRC_NAME[src]} rating lately`; }
    const acc = mean(st.accs.map(a => a.acc)), recent = mean(st.accs.slice(-5).map(a => a.acc)), early = mean(st.accs.slice(0, Math.max(0, st.accs.length - 5)).map(a => a.acc));
    const trend = recent != null && early != null && st.accs.length >= 8 ? recent - early : null;
    let html = srcBar() + `<div class="pstats"><div><b>${n}</b><span>game${n === 1 ? "" : "s"} played</span></div><div><b>${pct(st.total.pts, n)}%</b><span>score (${st.total.w}–${st.total.d}–${st.total.l})</span></div>` +
      `<div><b>${acc == null ? "–" : acc.toFixed(1) + "%"}</b><span>average accuracy</span></div><div><b>${esc(rating)}</b><span>${esc(ratingLabel)}</span></div></div>`;
    html += `<div class="glabel">Accuracy, game by game</div>`;
    html += st.accs.length ? chart(st.accs) + `<p class="tip">${st.accs.length} reviewed game${st.accs.length === 1 ? "" : "s"}. The line is the average of the last five.` +
      (trend == null ? "" : ` Your last five average ${recent.toFixed(1)}%, ${Math.abs(trend) < 1 ? "level with" : trend > 0 ? (trend).toFixed(1) + " points above" : (-trend).toFixed(1) + " points below"} the games before them.`) + `</p>`
      : `<p class="tip">Accuracy appears once a game has been reviewed. Open a game from History and press Game review.</p>`;

    html += `<div class="pcols"><div><div class="glabel">Where you lose ground</div>`;
    if (st.reviewed) {
      const rows = [["Opening", "o"], ["Middlegame", "m"], ["Endgame", "e"]].map(([l, k]) => [l, st.ph[k][0] ? st.ph[k][1] / st.ph[k][0] : null, st.ph[k][0]]);
      const max = Math.max(...rows.map(r => r[1] || 0), 0.1), worst = rows.filter(r => r[1] != null).sort((a, b) => b[1] - a[1])[0];
      html += rows.map(r => bar(r[0], r[1] || 0, max, r[1] == null ? "no moves yet" : `${r[1].toFixed(1)}% a move`, worst && r[0] === worst[0] && worst[1] >= 1 ? "worst" : "")).join("") +
        `<p class="tip">Winning chances given up per move, from ${st.reviewed} reviewed game${st.reviewed === 1 ? "" : "s"}. ` +
        `In those games: ${st.cnt.blunder} blunder${st.cnt.blunder === 1 ? "" : "s"}, ${st.cnt.mistake} mistake${st.cnt.mistake === 1 ? "" : "s"}, ${st.cnt.brilliant} brilliant move${st.cnt.brilliant === 1 ? "" : "s"}.</p>`;
    } else html += `<p class="tip">Review a game and its opening, middlegame and endgame are measured here.</p>`;
    html += `</div><div><div class="glabel">By colour</div>` +
      [["w", "White"], ["b", "Black"]].map(([c, l]) => { const r = st.colour.get(c); return bar(l, r ? r.pts / r.n : 0, 1, r ? `${pct(r.pts, r.n)}% of ${r.n}` : "no games"); }).join("") + `</div></div>`;

    const table = (title, entries, label) => entries.length ? `<div class="glabel">${title}</div><table class="st"><thead><tr><th>${label}</th><th class="num">Games</th><th class="num opt">W</th><th class="num opt">D</th><th class="num opt">L</th><th class="num">Score</th><th class="num">Accuracy</th></tr></thead><tbody>` +
      entries.map(([k, r, av]) => `<tr><td class="who">${av || ""}<b>${esc(k)}</b></td><td class="num">${r.n}</td><td class="num opt">${r.w}</td><td class="num opt">${r.d}</td><td class="num opt">${r.l}</td><td class="num strong">${pct(r.pts, r.n)}%</td><td class="num">${r.acc.length ? mean(r.acc).toFixed(1) + "%" : "–"}</td></tr>`).join("") + `</tbody></table>` : "";
    if (src !== "tabula") html += table("By speed", ["bullet", "blitz", "rapid", "classical", "daily"].filter(k => st.speed.get(k)).map(k => [k[0].toUpperCase() + k.slice(1), st.speed.get(k), ""]), "Speed");
    html += table("By opponent", [...st.bot.entries()].sort((a, b) => b[1].n - a[1].n).map(([lvl, r]) => [(LEVELS[lvl] || { name: "Tabula" }).name, r, LEVELS[lvl] ? T.botAvatar(LEVELS[lvl]) : ""]), "Bot");
    html += table("By opening", [...st.opening.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 8).map(([k, r]) => [k, r, ""]), "Opening");
    const nOn = st.games.filter(g => g.imported).length, nHere = n - nOn;
    html += `<p class="tip">Built from ${nHere ? `the ${nHere} finished game${nHere === 1 ? "" : "s"} saved in this browser (the last 80 are kept)` : ""}${nHere && nOn ? " and " : ""}${nOn ? `${nOn} game${nOn === 1 ? "" : "s"} imported from chess.com and Lichess (Games, Get your online games); accuracy is for games reviewed here` : ""}.</p>`;
    sheet.body.innerHTML = html;
  }
  sheet.body.onclick = e => {
    if (e.target.closest('[data-go="new"]')) { sheet.close(); T.openNewSheet(); }
    const b = e.target.closest("[data-src]"); if (b) { src = b.dataset.src; paint(); }
  };
  T.hub.add({ order: 40, title: "Progress", desc: "Your accuracy, results and weak spots", open: async () => { await loadImported(); paint(); sheet.open(); },
    icon: '<svg viewBox="0 0 24 24"><path d="M4 19V5M4 19h16M8 15l3-4 3 2 5-6"/></svg>',
    sub: () => { const n = T.ladder.myGames().length; return n ? `${n} game${n === 1 ? "" : "s"} played` : ""; } });
  T.progress = { stats, openingOf };
})();
