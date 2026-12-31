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
  // Small lit scenes: a board in the tile's colour, and your own pieces standing on it (the look is in finish.css, .sc-*).
  const man = (c, t, x, size, more = "") => `<i class="sc-p ${more}" style="left:${x}%;--s:${size}px">${T.pieceSvg(c, t)}</i>`;
  const stage = (inside, more = "") => `<span class="sc ${more}"><i class="sc-floor"></i>${inside}</span>`;
  const card = (hue, icon, cls) => `<i class="sc-card ${cls}" style="--c:${hue}"><svg viewBox="0 0 24 24">${icon}</svg></i>`;
  const DUCK = '<svg viewBox="0 0 100 92"><defs><linearGradient id="dkA" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFE98A"/><stop offset=".55" stop-color="#FFCF3F"/><stop offset="1" stop-color="#E39A1C"/></linearGradient><linearGradient id="dkB" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFB25A"/><stop offset="1" stop-color="#E8701F"/></linearGradient></defs>' +
    '<path d="M24 53c0 23 17 34 38 34 22 0 34-14 34-35 0-9-3-15-7-15-9 0-13 11-27 11h-7c5-6 7-12 7-19C62 13 52 4 39 4 26 4 16 14 16 27c0 8 4 13 9 17-1 3-1 6-1 9z" fill="url(#dkA)"/><path d="M50 58c10 2 21-1 29-9 1 14-7 25-20 25-10 0-15-7-9-16z" fill="#E9A425" opacity=".75"/><path d="M27 12c4-4 10-5 15-4-7 1-12 5-15 11-2-2-2-5 0-7z" fill="#fff" opacity=".55"/>' +
    '<path d="M18 23C10 21 3 24 1 30c7 5 15 6 22 3 2-4 0-9-5-10z" fill="url(#dkB)"/><path d="M3 30c6 1 13 1 19-1" stroke="#B9531A" stroke-width="1.6" fill="none" stroke-linecap="round"/><circle cx="33" cy="22" r="4.2" fill="#2A1D12"/><circle cx="31.6" cy="20.5" r="1.4" fill="#fff"/></svg>';
  const CUP = '<svg viewBox="0 0 90 96"><defs><linearGradient id="cpA" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#B9801F"/><stop offset=".3" stop-color="#FFE9A8"/><stop offset=".62" stop-color="#F0B93C"/><stop offset="1" stop-color="#8E5C12"/></linearGradient></defs><path d="M20 16H7c0 18 8 27 20 28M70 16h13c0 18-8 27-20 28" fill="none" stroke="url(#cpA)" stroke-width="5" stroke-linecap="round"/><path d="M18 7h54c0 29-7 46-22 50v13h-10V57C25 53 18 36 18 7z" fill="url(#cpA)"/><path d="M27 70h36l5 12H22z" fill="url(#cpA)"/><rect x="17" y="82" width="56" height="9" rx="3" fill="#3A2A1C"/><rect x="17" y="6" width="56" height="4.5" rx="2" fill="#FFF0C2"/></svg>';
  const FLAG = c => `<svg viewBox="0 0 40 60"><path d="M7 58V3" style="fill:none;stroke:#E9E2D3;stroke-width:3;stroke-linecap:round"/><path d="M8 5c9-5 17 5 28 0v20c-11 5-19-5-28 0z" style="fill:${c};stroke:none"/></svg>`;
  const ART = {
    friend: () => stage(man("w", "k", 27, 78) + man("b", "k", 73, 78) + '<i class="sc-bril link"><svg viewBox="0 0 24 24"><path d="M10 14a4 4 0 0 0 5.7 0l3.1-3.1a4 4 0 0 0-5.7-5.7L11.6 6.7M14 10a4 4 0 0 0-5.7 0l-3.1 3.1a4 4 0 0 0 5.7 5.7l1.5-1.5"/></svg></i>'),
    lobby: () => stage('<i class="sc-ring"></i><i class="sc-ring two"></i>' + man("b", "r", 17, 50, "far") + man("w", "b", 83, 50, "far") + man("b", "n", 33, 60, "mid") + man("b", "p", 68, 54, "mid") + man("w", "q", 50, 80)),
    cards: () => stage(card("#6FC8FF", '<path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9M12 6.5l-2.5-2M12 6.5l2.5-2M12 17.5l-2.5 2M12 17.5l2.5 2"/>', "l") + card("#7FE0A8", '<path d="M12 3l7.5 2.8v5.7c0 4.7-3 7.8-7.5 9.5-4.5-1.7-7.5-4.8-7.5-9.5V5.8zM12 8v8M8.5 11.5h7"/>', "r") + card("#FFC45E", '<path class="full" d="M13.5 2.5 5 13.5h6L9.5 21.5l9.5-12h-6.5z"/>', "m"), "deck"),
    variants: () => stage(man("b", "r", 21, 58, "mid") + man("w", "n", 80, 66, "mid") + `<i class="sc-p" style="left:50%;--s:80px">${DUCK}</i>`),
    puzzles: () => stage(man("b", "k", 76, 56, "mid") + man("b", "p", 24, 48, "mid") + '<i class="sc-hit"></i>' + man("w", "q", 50, 80) + '<i class="sc-bril">!!</i>'),
    conquest: () => stage(man("b", "r", 78, 56, "mid") + `<i class="sc-p flag mid" style="left:78%;--s:30px;--up:41px">${FLAG("#8A7BD8")}</i>` + man("w", "r", 40, 64) + `<i class="sc-p flag" style="left:40%;--s:36px;--up:50px">${FLAG("#F3C969")}</i>`),
    events: () => stage(man("w", "n", 20, 58, "mid") + man("b", "n", 80, 58, "mid") + `<i class="sc-p" style="left:50%;--s:80px">${CUP}</i>`),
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
      </figure>` : T.brilliants && T.brilliants.waiting() ? '<figure class="hm-bril hh-bril hm-wait" aria-hidden="true"><div class="hb-board"></div><figcaption><div><b>Brilliant of the day</b><span>One moment</span></div></figcaption></figure>' : ""}
      <nav class="hm-modes" aria-label="Modes">${MODES_.filter(m => tileAt(m[0])).map(([t, n, h, a]) => `<button class="hm-mode" data-h="tile" data-t="${esc(t)}" style="--hue:${h}"><span class="hm-art" aria-hidden="true">${typeof ART[a] === "function" ? ART[a]() : ART[a] || ""}</span><b>${n}</b><em>${esc(tileSub(tileAt(t)) || SHORT[t])}</em></button>`).join("")}</nav>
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
