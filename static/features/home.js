/* Home: what you see when Tabula opens. One clear way to play (your last opponent, one click), the
   brilliant move of the day replaying on a small board, your rating and recent games, the next
   rung of the ladder, and the way into every feature. The board stays loaded underneath: leaving
   Home never loses a game in progress. Settings → Layout → "When Tabula opens" skips it. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const { $, esc, LEVELS, S } = T;
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches || S.fx === "off";

  const el = document.createElement("section");
  el.className = "home"; el.id = "home"; el.hidden = true; el.setAttribute("aria-labelledby", "homeTitle");
  document.body.insertBefore(el, $(".app"));

  // ---------------------------------------------------------------- the data each block shows
  const tcText = tc => (!tc || tc === "none" ? "no clock" : tc === "custom" ? "your own clock" : tc.replace("+", " + "));
  const colourText = c => (c === "w" ? "as White" : c === "b" ? "as Black" : "either colour");
  function greeting() { const h = new Date().getHours(); return h < 5 ? "Late night" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening"; }
  function inProgress() { const st = T.state(); return st.mode === "play" && st.hist.length > 0 && !st.over ? st : null; }
  function daily() {
    const all = T.brilliants ? T.brilliants.collection() : [];
    if (!all.length) return null;
    // one per day from the whole collection, so solving it turns it into today's replay
    const prog = T.brilliants.progress(), day = Math.floor((Date.now() - new Date().getTimezoneOffset() * 60000) / 86400000);
    const item = all[(day * 7) % all.length], p = prog[T.brilliants.idOf(item)] || {};
    return { item, solved: !!(p.solved || p.shown) };
  }
  function resultOf(g) {
    if (g.kind === "watch") return { cls: "w", text: g.result === "1/2-1/2" ? "½–½" : (g.result || "*").replace("-", "–") };
    if (!g.result || g.result === "*") return { cls: "d", text: "Unfinished" };
    if (g.result === "1/2-1/2") return { cls: "d", text: "Draw" };
    return (g.result === "1-0") === (g.human === "w") ? { cls: "win", text: "Won" } : { cls: "loss", text: "Lost" };
  }
  const when = d => { if (!d) return ""; const days = Math.floor((Date.now() - d) / 86400000); return days <= 0 ? "Today" : days === 1 ? "Yesterday" : days < 7 ? `${days} days ago` : new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "short" }); };
  function spark(accs) {
    if (accs.length < 2) return "";
    const W = 220, H = 54, lo = Math.min(...accs) - 3, hi = Math.max(...accs) + 3, x = i => (i * W) / (accs.length - 1), y = v => H - ((v - lo) / (hi - lo || 1)) * H;
    const pts = accs.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
    return `<svg class="hs-spark" viewBox="-4 -4 ${W + 8} ${H + 8}" aria-hidden="true"><polyline points="${pts}"/><circle cx="${x(accs.length - 1).toFixed(1)}" cy="${y(accs[accs.length - 1]).toFixed(1)}" r="3.5"/></svg>`;
  }
  function nextRung() {
    if (!T.ladder) return null;
    const c = T.ladder.state().cleared || {}, i = T.ladder.RUNGS.findIndex(l => !c[l]);
    return i < 0 ? { done: true } : { lvl: T.ladder.RUNGS[i], n: i + 1, of: T.ladder.RUNGS.length };
  }

  // ---------------------------------------------------------------- drawing it
  function paint() {
    const L = LEVELS[S.level] || LEVELS[8], st = inProgress(), d = daily();
    const games = T.loadHist().slice(0, 4), est = T.ladder ? T.ladder.estimate() : { n: 0 }, [rating, ratingNote] = T.ladder ? T.ladder.estimateText(est) : ["–", ""];
    const accs = T.progress ? T.progress.stats().accs.slice(-14).map(a => a.acc) : [];
    const rung = nextRung();
    const opp = st ? LEVELS[st.meta.level] : null;
    const cta = st
      ? `<button class="hh-cta" data-h="continue">${T.botAvatar(opp || L)}<span><b>Continue your game</b><em>against ${esc((opp || L).name)} · move ${Math.ceil(st.hist.length / 2)}</em></span><svg class="arr" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button>`
      : `<button class="hh-cta" data-h="play">${T.botAvatar(L)}<span><b>Play ${esc(L.name)}</b><em>${esc(L.gtag || L.tag || "")} · ${colourText(S.color)} · ${tcText(S.tc)}</em></span><svg class="arr" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button>`;
    el.innerHTML = `<div class="home-inner">
      <div class="home-hero">
        <div class="hh-copy">
          <p class="hh-greet">${greeting()}.</p>
          <h2 class="hh-title" id="homeTitle">${st ? "Your game is waiting." : "Your move."}</h2>
          <p class="hh-sub">${est.n ? `Estimated rating <b>${esc(rating)}</b> from ${est.n} rated game${est.n === 1 ? "" : "s"}.` : `${LEVELS.filter(Boolean).length} opponents, from a 1400 club player to Stockfish at full strength.`}</p>
          <div class="hh-actions">${cta}
            <button class="btn" data-h="choose">${st ? "New game" : "Choose an opponent"}</button>
            ${st ? `<button class="btn ghost" data-h="board">Back to the board</button>` : `<button class="btn ghost" data-h="analyse">Analysis board</button>`}
          </div>
        </div>
        ${d ? `<figure class="hh-bril">
          <div class="hb-board" id="hbBoard" role="img" aria-label="${esc(d.solved ? `The brilliant move ${d.item.san}` : "A position with a brilliant move to find")}"></div>
          <figcaption><span class="pz-glyph" aria-hidden="true">!!</span><div><b>Brilliant of the day</b><span>${esc(d.item.by || "")}${d.item.vs ? " vs " + esc(d.item.vs) : ""} · ${d.item.fen.split(" ")[1] === "w" ? "White" : "Black"} to play</span></div>
          <button class="btn small ${d.solved ? "" : "primary"}" data-h="${d.solved ? "replay" : "solve"}">${d.solved ? `Replay ${esc(d.item.san)}` : "Find it"}</button></figcaption>
        </figure>` : ""}
      </div>
      <div class="home-grid">
        <article class="hc hc-rating"><h3>Your progress</h3>
          <div class="hr-num"><b>${esc(rating)}</b><span>${est.n ? "estimated rating" : "no rating yet"}</span></div>
          ${accs.length >= 2 ? `<div class="hr-acc">${spark(accs)}<span>Accuracy, last ${accs.length} reviewed games · now ${accs[accs.length - 1].toFixed(1)}%</span></div>` : `<p class="hc-note">${esc(est.n ? ratingNote : "Beat or draw a rated bot (the Stockfish line) and your estimate appears here.")}</p>`}
          <button class="hc-link" data-h="progress">Open progress</button></article>
        <article class="hc hc-recent"><h3>Recent games</h3>
          ${games.length ? `<ul class="hg-list">${games.map((g, i) => {
            const r = resultOf(g), lv = g.kind === "watch" ? null : LEVELS[g.level];
            const title = g.kind === "watch" ? `${esc((LEVELS[g.w] || {}).name || "?")} vs ${esc((LEVELS[g.b] || {}).name || "?")}` : `vs ${esc((lv || { name: "Tabula" }).name)}`;
            return `<li><button data-h="game" data-i="${i}">${lv ? T.botAvatar(lv) : '<span class="bav watch" aria-hidden="true">◐</span>'}<span class="hg-t"><b>${title}</b><em>${esc(when(g.date))}${g.moves ? ` · ${Math.ceil(g.moves.length / 2)} moves` : ""}</em></span><span class="hg-r ${r.cls}">${r.text}</span></button></li>`;
          }).join("")}</ul><button class="hc-link" data-h="history">All games</button>` : `<p class="hc-note">Your finished games and the bots' games are kept here.</p><button class="hc-link" data-h="watch">Watch two bots play</button>`}</article>
        <article class="hc hc-ladder"><h3>Bot ladder</h3>
          ${rung && rung.done ? `<p class="hc-note">You have cleared every rung. Respect.</p>` : rung ? `<div class="hl-next">${T.botAvatar(LEVELS[rung.lvl])}<div><b>${esc(LEVELS[rung.lvl].name)}</b><span>Rung ${rung.n} of ${rung.of}${LEVELS[rung.lvl].elo ? ` · about ${LEVELS[rung.lvl].elo}` : ""}</span></div></div>
          <div class="hl-bar" role="img" aria-label="${rung.n - 1} of ${rung.of} rungs cleared"><i style="width:${(100 * (rung.n - 1) / rung.of).toFixed(1)}%"></i></div>
          <button class="btn small primary" data-h="rung" data-l="${rung.lvl}">Challenge ${esc(LEVELS[rung.lvl].name)}</button>` : ""}
          <button class="hc-link" data-h="ladder">See the ladder</button></article>
      </div>
      <nav class="home-links" aria-label="Everything else">${(T.hub ? T.hub.list() : []).filter(t => !/^(History|Import|Settings|Home)$/.test(t.title)).map((t, i) => {
        let sub = ""; try { sub = t.sub ? t.sub() : ""; } catch (e) { sub = ""; }
        return `<button data-h="tile" data-t="${esc(t.title)}"><span class="hl-ic" aria-hidden="true">${t.icon}</span><span><b>${esc(t.title)}</b><em>${esc(sub || t.desc || "")}</em></span></button>`;
      }).join("")}</nav>
    </div>`;
    if (d) startReplay($("#hbBoard", el), d);
  }

  // ---------------------------------------------------------------- the replaying board
  let loop = null;
  function startReplay(box, d) {
    clearTimeout(loop);
    const fen = d.item.fen, uci = d.item.uci, from = uci.slice(0, 2), to = uci.slice(2, 4), flip = fen.split(" ")[1] === "b";
    const files = "abcdefgh", pos = {};
    fen.split(" ")[0].split("/").forEach((row, r) => { let c = 0; for (const ch of row) { if (/\d/.test(ch)) c += +ch; else { pos[files[c] + (8 - r)] = ch; c++; } } });
    const xy = sq => { const f = files.indexOf(sq[0]), r = +sq[1]; return flip ? [7 - f, r - 1] : [f, 8 - r]; };
    let sqs = "";
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const f = flip ? 7 - c : c, rank = flip ? r + 1 : 8 - r, sq = files[f] + rank;
      sqs += `<i class="${(f + rank) % 2 ? "d" : "l"}" data-sq="${sq}"></i>`;
    }
    const pcs = Object.entries(pos).map(([sq, ch]) => { const [x, y] = xy(sq), w = ch === ch.toUpperCase();
      return `<span class="hp" data-sq="${sq}" style="transform:translate(${x * 100}%,${y * 100}%)">${T.pieceSvg(w ? "w" : "b", ch.toLowerCase())}</span>`; }).join("");
    box.innerHTML = `<div class="hb-sq">${sqs}</div><div class="hb-pc">${pcs}</div><span class="hb-bang" aria-hidden="true">!!</span>`;
    const show = () => {
      if (!box.isConnected) return;
      const mover = box.querySelector(`.hp[data-sq="${from}"]`), victim = box.querySelector(`.hp[data-sq="${to}"]`), [x, y] = xy(to);
      box.querySelectorAll(`[data-sq="${from}"], [data-sq="${to}"]`).forEach(s => s.tagName === "I" && s.classList.add("hl"));
      if (victim) victim.classList.add("gone");
      if (mover) mover.style.transform = `translate(${x * 100}%,${y * 100}%)`;
      const [bx, by] = xy(to);
      box.style.setProperty("--bx", (bx + 0.5) * 12.5 + "%"); box.style.setProperty("--by", (by + 0.5) * 12.5 + "%");
      box.classList.add("hit");
    };
    // unsolved: show the position and the "!!" hint only; solved: replay the move on a loop
    if (!d.solved) return;
    if (reduced()) { show(); return; }
    loop = setTimeout(() => {
      show();
      loop = setTimeout(() => { if (box.isConnected && !el.hidden) startReplay(box, d); }, 4200);
    }, 1300);
  }

  // ---------------------------------------------------------------- showing and leaving
  let leaving = null;
  function show() {
    clearTimeout(leaving);
    document.documentElement.style.setProperty("--topbar-h", ($(".topbar") || { offsetHeight: 57 }).offsetHeight + "px");
    paint();
    el.hidden = false; document.body.classList.add("at-home");
    requestAnimationFrame(() => el.classList.add("in"));
    const cta = $(".hh-cta", el); if (cta && matchMedia("(min-width: 721px)").matches) cta.focus({ preventScroll: true });
  }
  function hide() {
    if (el.hidden) return;
    clearTimeout(loop);
    el.classList.remove("in"); document.body.classList.remove("at-home");
    leaving = setTimeout(() => { el.hidden = true; }, reduced() ? 0 : 200);
  }
  el.addEventListener("click", e => {
    const b = e.target.closest("[data-h]"); if (!b) return;
    const a = b.dataset.h;
    if (a === "play") T.newGame({ level: S.level, color: S.color, tc: S.tc });
    else if (a === "continue" || a === "board") hide();
    else if (a === "choose") T.openNewSheet();
    else if (a === "analyse") T.setMode("analysis");
    else if (a === "solve" || a === "replay") { const d = daily(); if (d) { hide(); a === "solve" ? T.brilliants.solve(d.item) : T.brilliants.replay(d.item); } }
    else if (a === "progress" || a === "ladder" || a === "tile") {
      const title = a === "progress" ? "Progress" : a === "ladder" ? "Bot ladder" : b.dataset.t;
      const t = T.hub.list().find(x => x.title === title); if (t) t.open();
    }
    else if (a === "rung") T.newGame({ level: +b.dataset.l, color: "r", tc: S.tc });
    else if (a === "history") $("#hHistory").click();
    else if (a === "watch") T.startWatch(+S.watchW, +S.watchB);
    else if (a === "game") { const g = T.loadHist()[+b.dataset.i]; if (g) { hide(); T.openHistGame(g); } }
  });
  // starting or loading anything on the board leaves Home
  T.on("game", hide);
  T.on("brilliants", () => { if (!el.hidden) paint(); });       // the collection loads a moment after Home first draws
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && !el.hidden && [...document.querySelectorAll(".sheet-wrap")].every(w => w.hidden)) { hide(); e.stopPropagation(); }
  });

  // the brand in the top bar goes Home
  const brand = $(".brand");
  brand.setAttribute("role", "button"); brand.tabIndex = 0; brand.setAttribute("aria-label", "Home");
  brand.addEventListener("click", () => (el.hidden ? show() : hide()));
  brand.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); el.hidden ? show() : hide(); } });
  if (T.hub) T.hub.add({ order: 1, title: "Home", desc: "Play, the brilliant of the day, your progress", open: show,
    icon: '<svg viewBox="0 0 24 24"><path d="M4 11.5 12 5l8 6.5V20h-5v-5H9v5H4z"/></svg>' });

  // open on Home unless you chose the board (and not in the test harness unless asked)
  const qs = new URLSearchParams(location.search);
  if ((S.startOn !== "board" && !qs.has("test")) || qs.has("home")) show();
  T.home = { show, hide, paint, visible: () => !el.hidden };
})();
