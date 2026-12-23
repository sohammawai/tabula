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
  const tcText = tc => (!tc || tc === "none" ? "No clock" : tc === "custom" ? "Your own clock" : tc.replace("+", " + "));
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
    if (g.kind === "watch" && g.result && g.result !== "*") return { cls: "w", text: g.result === "1/2-1/2" ? "½–½" : g.result.replace("-", "–") };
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

  // ---------------------------------------------------------------- the pictures on the mode tiles
  const ART = {
    conquest: '<svg viewBox="0 0 220 120"><path class="s1" d="M20 78c-6-22 14-38 34-40 12-20 44-24 60-10 22-8 50-2 58 16 18 4 34 18 26 36-6 16-26 20-42 18-16 14-46 14-62 4-22 10-66 6-74-24z"/><path class="s3" d="M54 38c12-20 44-24 60-10l-10 30-34 8z"/><path class="s2" d="M114 28c22-8 50-2 58 16l-26 26-42-12z"/><path class="ln" d="M54 38l16 28-14 34M70 66l34-8 10-30M104 58l42 12 26-26M146 70l10 28M104 58l-10 44"/><g class="flag"><path d="M88 60V26"/><path class="f" d="M88 26h20l-5 6 5 6H88z"/></g><g class="flag"><path d="M150 72V46"/><path class="f g" d="M150 46h16l-4 5 4 5h-16z"/></g></svg>',
    cards: '<svg viewBox="0 0 220 120"><g transform="translate(74 66) rotate(-16)"><rect class="s1" x="-27" y="-42" width="54" height="80" rx="8"/><path class="ln" d="M0-20v32M-14-12 14 4M14-12-14 4"/></g><g transform="translate(146 66) rotate(16)"><rect class="s2" x="-27" y="-42" width="54" height="80" rx="8"/><path class="ln" d="M-13-18h26v14c0 9-6 14-13 18-7-4-13-9-13-18z"/></g><g transform="translate(110 58)"><rect class="s3" x="-30" y="-46" width="60" height="90" rx="9"/><path class="bolt" d="M6-30-14 4H-1l-5 26L16-8H2z"/></g></svg>',
    variants: '<svg viewBox="0 0 220 120"><g transform="translate(22 14)"><path class="s1" d="M0 0h44v44H0zM88 0h44v44H88zM44 44h44v44H44zM132 44h44v44h-44z"/><path class="s2" d="M44 0h44v44H44zM132 0h44v44h-44zM0 44h44v44H0zM88 44h44v44H88z"/></g><g transform="translate(110 60)"><path class="duck" d="M-34 6c0 20 14 30 34 30s36-10 36-30c0-8-5-13-12-13-9 0-12 7-24 7h-4c6-6 9-13 9-21 0-13-9-21-20-21-12 0-20 9-20 20 0 8 4 13 8 17-4 3-7 6-7 11z"/><path class="bill" d="M-34-24c-6-1-12 0-15 5 5 3 11 4 16 3z"/><circle class="eye" cx="-18" cy="-24" r="3"/></g></svg>',
    puzzles: '<svg viewBox="0 0 220 120"><g transform="translate(44 12)"><path class="s1" d="M0 0h44v44H0zM88 0h44v44H88zM44 44h44v44H44z"/><path class="s2" d="M44 0h44v44H44zM0 44h44v44H0zM88 44h44v44H88z"/></g><circle class="s3" cx="110" cy="58" r="33"/><text x="110" y="72" text-anchor="middle">!!</text></svg>',
    events: '<svg viewBox="0 0 220 120"><path class="s1" d="M30 104V78h42v26zM148 104V84h42v20z"/><path class="s2" d="M72 104V64h76v40z"/><path class="s3" d="M88 14h44v18c0 16-9 25-22 27-13-2-22-11-22-27z"/><path class="ln" d="M88 20H74c0 13 6 20 17 21M132 20h14c0 13-6 20-17 21M110 59v5M100 64h20"/></svg>',
  };
  const MODES_ = [["Conquest", "Conquest", "var(--violet)", "conquest"], ["Spell Chess", "Spell Chess", "var(--rose)", "cards"], ["Play variants", "Variants and friends", "var(--cyan)", "variants"], ["Brilliant moves", "Puzzles", "var(--sky)", "puzzles"], ["Tournaments", "Tournaments", "var(--coral)", "events"]];
  const SHORT = { Conquest: "Win the island, land by land", "Spell Chess": "Chess with a hand of spells", "Play variants": "Duck, Fog of War, Crazyhouse and more", "Brilliant moves": "Find the sacrifice", Tournaments: "Swiss, knockout, arena, rated" };
  // the table: your board and pieces, set up and seen from your chair (paper-flat pieces that always face you)
  function table(fen, flip) {
    let out = ""; fen.split(" ")[0].split("/").forEach((row, r) => { let c = 0; for (const ch of row) { if (/\d/.test(ch)) { c += +ch; continue; } const x = flip ? 7 - c : c, y = flip ? 7 - r : r, w = ch === ch.toUpperCase(); out += `<span class="htable-p" style="--x:${x};--y:${y}"><b>${T.pieceSvg(w ? "w" : "b", ch.toLowerCase())}</b></span>`; c++; } });
    return `<div class="htable" aria-hidden="true"><div class="htable-b"><i class="htable-q"></i>${out}</div></div>`;
  }

  // ---------------------------------------------------------------- drawing it
  const tileSub = t => { let sub = ""; try { sub = t.sub ? t.sub() : ""; } catch (e) { sub = ""; } return sub; };
  function paint() {
    const L = LEVELS[S.level] || LEVELS[8], st = inProgress(), d = daily(), list = T.hub ? T.hub.list().filter(t => !(t.hidden && t.hidden())) : [], tileAt = t => list.find(x => x.title === t);
    const games = T.loadHist().slice(0, 5), est = T.ladder ? T.ladder.estimate() : { n: 0 }, [rating, ratingNote] = T.ladder ? T.ladder.estimateText(est) : ["–", ""];
    const accs = T.progress ? T.progress.stats().accs.slice(-14).map(a => a.acc) : [], rung = nextRung(), opp = st ? LEVELS[st.meta.level] || L : L, foe = st ? T.playerName(T.other(st.meta.human)) : L.name;
    const line = (opp.bio || opp.desc || "").split(/(?<=[.!?])\s/)[0];
    const G = T.shell ? T.shell.GROUPS : {}, R = T.shell ? T.shell.RENAME : {};
    const scene = $(".home3d", el);                          // (the crystal room's 3D scene lives in here too: features/stage3d.js)
    el.innerHTML = `<div class="home-inner hm">
      <section class="hm-hero home-hero">
        <div class="hm-copy">
          <p class="hm-greet">${greeting()}${S.name ? `, ${esc(S.name)}` : ""}.</p>
          <h2 class="hm-title" id="homeTitle">${st ? "Your game is waiting" : `Play ${esc(foe)}`}</h2>
          <p class="hm-sub">${st ? `Against ${esc(foe)}, move ${T.moveNo(st.hist.length)}.` : esc(line)}</p>
          ${st ? "" : `<p class="hm-chips"><button data-h="choose">${T.botAvatar(L)}${esc(L.gtag || L.tag || "Bot")}</button><button data-h="choose"><i class="col ${S.color}"></i>${S.color === "w" ? "White" : S.color === "b" ? "Black" : "Either colour"}</button><button data-h="choose">${T.shell ? T.shell.ico('<circle cx="12" cy="13" r="7.5"/><path d="M12 9v4l2.5 2M9.5 3h5"/>') : ""}${tcText(S.tc)}</button></p>`}
          <div class="hm-acts">${st ? '<button class="btn primary big" data-h="continue">Continue</button><button class="btn big" data-h="choose">New game</button>' : '<button class="btn primary big" data-h="play">Play</button><button class="btn big" data-h="choose">Change opponent</button>'}</div>
        </div>
        ${table(st ? st.game.fen() : T.START, (st ? st.meta.human : S.color) === "b")}
      </section>
      ${d ? `<figure class="hm-bril hh-bril">
        <div class="hb-board" id="hbBoard" role="img" aria-label="${esc(d.solved ? `The brilliant move ${d.item.san}` : "A position with a brilliant move to find")}"></div>
        <figcaption><div><b>Brilliant of the day</b><span>${d.item.fen.split(" ")[1] === "w" ? "White" : "Black"} to play${d.item.by ? `, from ${esc(d.item.by)}` : ""}</span></div><button class="btn small ${d.solved ? "" : "primary"}" data-h="${d.solved ? "replay" : "solve"}">${d.solved ? `Replay ${esc(d.item.san)}` : "Find it"}</button></figcaption>
      </figure>` : ""}
      <nav class="hm-modes" aria-label="Modes">${MODES_.filter(m => tileAt(m[0])).map(([t, n, h, a]) => `<button class="hm-mode" data-h="tile" data-t="${esc(t)}" style="--hue:${h}"><span class="hm-art" aria-hidden="true">${ART[a]}</span><b>${n}</b><em>${esc(tileSub(tileAt(t)) || SHORT[t])}</em></button>`).join("")}</nav>
      <section class="hm-card hm-recent${games.length ? "" : " none"}"><header><h3>Recent games</h3>${games.length ? '<button class="hc-link" data-h="history">All games</button>' : ""}</header>
        ${games.length ? `<ul class="hg-list">${games.map((g, i) => {
          const r = resultOf(g), lv = g.kind === "watch" ? null : LEVELS[g.level], title = g.kind === "watch" ? `${esc((LEVELS[g.w] || {}).name || "?")} and ${esc((LEVELS[g.b] || {}).name || "?")}` : esc(T.oppName ? T.oppName(g) : (lv || { name: "Tabula" }).name);
          return `<li><button data-h="game" data-i="${i}">${lv ? T.botAvatar(lv) : '<span class="bav watch" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.8"/></svg></span>'}<span class="hg-t"><b>${title}</b><em>${esc(when(g.date))}${g.moves ? `, ${Math.ceil(g.moves.length / 2)} moves` : ""}</em></span><span class="hg-r ${r.cls}">${r.text}</span></button></li>`;
        }).join("")}</ul>` : `<p class="hc-note">Your finished games will be listed here, ready to review.</p><button class="btn" data-h="watch">Watch two bots play</button>`}</section>
      <section class="hm-card hm-prog"><header><h3>Your progress</h3><button class="hc-link" data-h="progress">Details</button></header>
        <p class="hm-num"><b>${est.n ? esc(rating) : "Unrated"}</b><span>${est.n ? `estimated from ${est.n} rated game${est.n === 1 ? "" : "s"}` : "Beat or draw a rated bot for an estimate"}</span></p>
        ${accs.length >= 2 ? `<div class="hr-acc">${spark(accs)}<span>Accuracy in your last ${accs.length} reviewed games, now ${accs[accs.length - 1].toFixed(1)}%</span></div>` : (est.n ? `<p class="hc-note">${esc(ratingNote)}</p>` : "")}</section>
      <section class="hm-card hm-ladder"><header><h3>Bot ladder</h3><button class="hc-link" data-h="ladder">All rungs</button></header>
        ${rung && rung.done ? `<p class="hc-note">You have beaten every bot on it.</p>` : rung ? `<div class="hl-next">${T.botAvatar(LEVELS[rung.lvl])}<div><b>${esc(LEVELS[rung.lvl].name)}</b><span>Rung ${rung.n} of ${rung.of}${LEVELS[rung.lvl].elo ? `, about ${LEVELS[rung.lvl].elo}` : ""}</span></div></div>
        <div class="hl-bar" role="img" aria-label="${rung.n - 1} of ${rung.of} rungs cleared"><i style="width:${(100 * (rung.n - 1) / rung.of).toFixed(1)}%"></i></div>
        <button class="btn" data-h="rung" data-l="${rung.lvl}">Challenge ${esc(LEVELS[rung.lvl].name)}</button>` : ""}</section>
      <section class="hm-all" aria-label="Everything in Tabula">${Object.entries(G).map(([id, g]) => `<div style="--hue:${g.hue}"><h3>${g.name}</h3>${(id === "analyse" ? '<button data-h="analyse">Analysis board</button>' : id === "watch" ? '<button data-h="watch">Watch two bots</button>' : id === "play" ? '<button data-h="choose">New game</button>' : "") + g.tiles.map(t => (tileAt(t) ? `<button data-h="tile" data-t="${esc(t)}">${esc(R[t] || t)}</button>` : "")).join("")}</div>`).join("")}</section>
    ${T.site ? T.site.foot : ""}</div>`;
    if (scene) el.prepend(scene);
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
    paint();
    el.hidden = false; document.body.classList.add("at-home");
    requestAnimationFrame(() => el.classList.add("in"));
    const cta = $(".hm-acts .primary", el); if (cta && matchMedia("(min-width: 721px)").matches) cta.focus({ preventScroll: true, focusVisible: false });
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
    else if (a === "analyse") { hide(); if (T.state().mode !== "analysis") T.setMode("analysis"); }
    else if (a === "solve" || a === "replay") { const d = daily(); if (d) { hide(); a === "solve" ? T.brilliants.solve(d.item) : T.brilliants.replay(d.item); } }
    else if (a === "progress" || a === "ladder" || a === "tile") {
      const title = a === "progress" ? "Progress" : a === "ladder" ? "Bot ladder" : b.dataset.t;
      const t = T.hub.list().find(x => x.title === title); if (t) t.open();
    }
    else if (a === "rung") T.newGame({ level: +b.dataset.l, color: "r", tc: S.tc });
    else if (a === "history") $("#hHistory").click();
    else if (a === "watch") { hide(); $("#tWatch").click(); }
    else if (a === "game") { const g = T.loadHist()[+b.dataset.i]; if (g) { hide(); T.openHistGame(g); } }
  });
  // starting or loading anything on the board leaves Home
  T.on("game", hide);
  T.on("brilliants", () => { if (!el.hidden) paint(); });       // the collection loads a moment after Home first draws
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && !e.defaultPrevented && !el.hidden && [...document.querySelectorAll(".sheet-wrap")].every(w => w.hidden)) { hide(); e.stopPropagation(); }
  });

  if (T.hub) T.hub.add({ order: 1, title: "Home", desc: "Play, the brilliant of the day, your progress", open: show,
    icon: '<svg viewBox="0 0 24 24"><path d="M4 11.5 12 5l8 6.5V20h-5v-5H9v5H4z"/></svg>' });

  // open on Home unless you chose the board (and not in the test harness unless asked)
  const qs = new URLSearchParams(location.search);
  if ((S.startOn !== "board" && !qs.has("test")) || qs.has("home")) show();
  T.home = { show, hide, paint, visible: () => !el.hidden, tiles: MODES_, art: ART, short: SHORT };
  addEventListener("load", () => { if (!el.hidden) paint(); });       // the menu's groups arrive with the last scripts
  T.on("settings", () => { if (!el.hidden) paint(); });
})();
