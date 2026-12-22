/* The Novelty hunter: sound moves almost nobody plays, in the openings Tabula knows (engine/novelty.py).
   Start a hunt (which openings, which colour, how deep, how sound, how rare), watch it work, and browse
   what it found. Each find shows what you can expect to score with it against a player of the rating you
   set, next to the book move, and the reply most likely to go wrong. Practise a find in the opening
   trainer, open it on the board, star it or dismiss it. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const { $, esc, S } = T;
  const sheet = T.makeSheet("noveltySheet", "Novelty hunter", "dash sig-nov");
  const DEPTHS = [["quick", "Quick", "About a second a position"], ["deep", "Deep", "Several seconds a position"], ["night", "Overnight", "Leave it running"]];
  let items = [], families = [], positions = 0, status = null, poll = 0, err = null;
  let view = { show: "worth", sort: "edge", rating: 1500, open: false };
  const setup = () => ({ families: [], side: "both", depth: "quick", sound: 2, rare: 3, gain: 1.5, ...(S.novelty || {}) });
  try { const v = JSON.parse(localStorage.getItem("tabula.novelty.view") || "null"); if (v) view = { ...view, ...v, open: false }; } catch (e) { /* default */ }
  const keepView = () => { try { localStorage.setItem("tabula.novelty.view", JSON.stringify(view)); } catch (e) { /* */ } };

  // ---------------------------------------------------------------- what you'd score (the same model as the server's)
  function mix(rep, R) {
    const bands = Object.keys(rep.rest).map(Number).sort((a, b) => a - b), lo = bands[0], hi = bands[bands.length - 1];
    const rows = rep.replies.map(x => ({ p: x.p, win: 100 - x.e, e: x.e })).concat([{ p: Object.fromEntries(bands.map(b => [b, rep.rest[b]])), win: null, e: rep.floor, rest: true }]);
    const L = (p, b) => Math.log(Math.max(p[b] || 0, 1e-7));
    let base;
    if (R <= lo) { const t = 1 + (lo - R) / 800; base = p => L(p, lo) / t; }
    else if (R >= hi) base = p => L(p, hi);
    else { let a = lo; for (const b of bands) if (b <= R) a = b; const b = bands.find(x => x > R), t = (R - a) / (b - a); base = p => (1 - t) * L(p, a) + t * L(p, b); }
    const bw = Math.max(...rows.filter(r => !r.rest).map(r => r.win)), lam = R > hi ? (R - hi) / 500 : 0;
    const z = rows.map(r => base(r.p) - (lam ? lam * (r.rest ? 15 : Math.max(0, bw - r.win)) / 3 : 0)), mx = Math.max(...z);
    const e = z.map(v => Math.exp(v - mx)), tot = e.reduce((a, v) => a + v, 0);
    return rows.map((r, i) => ({ ...r, q: e[i] / tot }));
  }
  const practical = (rep, R) => rep && rep.replies && rep.replies.length && rep.floor != null ? mix(rep, R).reduce((a, r) => a + r.q * r.e, 0) : null;
  function edge(it, R) {
    const mine = practical(it, R), book = Math.max(...(it.book || []).map(b => practical(b, R)).filter(v => v != null));
    return { mine, book: isFinite(book) ? book : null, gain: mine != null && isFinite(book) ? mine - book : null };
  }
  function slip(it, R) {
    const rows = mix(it, R).map((r, i) => ({ ...r, x: it.replies[i] })).filter(r => r.x && r.e - it.floor >= 10);
    rows.sort((a, b) => b.q - a.q);
    return rows[0] && rows[0].q >= 0.03 ? rows[0] : null;
  }

  // ---------------------------------------------------------------- the server
  async function load() {
    try {
      const [l, st] = await Promise.all([fetch("/api/novelty/list").then(r => r.json()), fetch("/api/novelty/status").then(r => r.json())]);
      items = l.items || []; families = l.families || []; positions = l.positions || 0; status = st; err = null;
    } catch (e) { err = "The server is not answering. Is serve.bat running?"; }
  }
  async function start() {
    const s = setup();
    try { status = await (await fetch("/api/novelty/start", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...s, families: s.families.length ? s.families : null }) })).json(); }
    catch (e) { err = "The server is not answering."; }
    view.open = false; paint(); watch();
  }
  // While a hunt runs only its own panel changes (and the list when something is found), so a slider
  // being dragged or a card being read is never redrawn under you.
  function watch() {
    clearTimeout(poll);
    if (!status || !status.busy) return;
    poll = setTimeout(async () => {
      const before = status.found;
      try { status = await (await fetch("/api/novelty/status")).json(); } catch (e) { /* keep */ }
      const found = status.found !== before;
      if (found || !status.busy) await load();
      if (!sheet.wrap.hidden) {
        if (!status.busy) paint();
        else {
          const run = $(".nv-run", sheet.body);
          if (run) run.outerHTML = runner(); else paint();
          if (found) { const w = $("#nvListWrap", sheet.body); if (w) w.innerHTML = listHtml(list()); else paint(); paintCount(); }
        }
      }
      watch();
    }, 1500);
  }
  function paintCount() {
    const el = $(".nv-hero .sg-id p", sheet.body); if (!el) return;
    const n = items.filter(i => i.status !== "dismissed").length, st = items.filter(i => i.status === "starred").length;
    el.textContent = n ? `${n} surprise weapon${n === 1 ? "" : "s"}${st ? ` · ${st} starred` : ""}` : "Sound moves that almost nobody plays, in the openings you play";
  }

  // ---------------------------------------------------------------- drawing
  const moveNo = (ply, san) => `${Math.floor(ply / 2) + 1}${ply % 2 ? "…" : "."}${san}`;
  function line(it) {
    return it.prefix_san.map((s, i) => (i % 2 === 0 ? `<span class="nv-n">${i / 2 + 1}.</span>` : "") + esc(s)).join(" ");
  }
  function card(it) {
    const R = view.rating, ed = edge(it, R), sl = slip(it, R), star = it.status === "starred", gone = it.status === "dismissed";
    const book = (it.book || [])[0], rare = Math.max(...Object.values(it.maia || { 0: 0 })) * 100;
    const g = ed.gain, gTxt = g == null ? "–" : `${g >= 0 ? "+" : "−"}${Math.abs(g).toFixed(1)}`;
    const from = it.uci.slice(0, 2), to = it.uci.slice(2, 4);
    return `<article class="nv-card${star ? " star" : ""}${gone ? " gone" : ""}" data-id="${it.id}">` +
      `<div class="nv-board">${T.miniBoard(it.fen, { orient: it.side, last: [from, to] })}</div>` +
      `<div class="nv-body"><div class="nv-top"><b class="nv-open">${esc(it.opening)}</b>${it.also && it.also.length ? `<span class="nv-also">also ${esc(it.also.slice(0, 2).join(", "))}</span>` : ""}</div>` +
      `<p class="nv-line">${line(it)}</p>` +
      `<div class="nv-move"><b>${esc(moveNo(it.ply, it.san))}</b><span class="nv-glyph" aria-hidden="true">!?</span><span class="nv-vs">instead of ${esc(book ? book.san : it.best.san)}</span></div>` +
      `<dl class="nv-stats">` +
      `<div><dt>Edge against ${R}s</dt><dd class="${g != null && g >= 1.5 ? "good" : g != null && g < 0 ? "bad" : ""}">${gTxt}</dd><small>points over the book move</small></div>` +
      `<div><dt>You'd score</dt><dd>${ed.mine != null ? Math.round(ed.mine) + "%" : "–"}</dd><small>${ed.book != null ? `${Math.round(ed.book)}% with the book move` : ""}</small></div>` +
      `<div><dt>Stockfish says</dt><dd>${it.e.toFixed(1)}%</dd><small>${(book && book.e != null ? book.e : it.best.e).toFixed(1)}% for ${esc(book ? book.san : it.best.san)}</small></div>` +
      `<div><dt>Played by</dt><dd>${rare < 0.1 ? "<0.1" : rare.toFixed(1)}%</dd><small>of club players, at most</small></div></dl>` +
      (sl ? `<p class="nv-trap"><span class="nv-tg">Their likeliest slip</span> ${esc(moveNo(it.ply + 1, sl.x.san))}? About ${Math.max(1, Math.round(sl.q * 100))}% of ${R}s play it, and then you score ${Math.round(sl.e)}%.</p>`
          : `<p class="nv-trap quiet">No single trap: its value is that they won't know it.</p>`) +
      `<div class="nv-acts"><button class="btn small primary" data-a="practise">Practise</button><button class="btn small" data-a="board">Open on the board</button>` +
      `<span class="nv-side"><button class="btn small ghost nv-star" data-a="${star ? "unstar" : "star"}" aria-pressed="${star}" title="${star ? "Starred" : "Star it"}">${star ? "★" : "☆"}<span class="vh">${star ? "Starred" : "Star"}</span></button>` +
      `<button class="btn small ghost" data-a="${gone ? "restore" : "dismiss"}">${gone ? "Restore" : "Dismiss"}</button></span></div></div></article>`;
  }
  function list() {
    const R = view.rating;
    let xs = items.slice();
    if (view.show === "worth") xs = xs.filter(it => it.status !== "dismissed" && (edge(it, R).gain || -99) >= 1);
    else if (view.show === "starred") xs = xs.filter(it => it.status === "starred");
    else if (view.show === "dismissed") xs = xs.filter(it => it.status === "dismissed");
    else xs = xs.filter(it => it.status !== "dismissed");
    if (view.sort === "edge") xs.sort((a, b) => (edge(b, R).gain || -99) - (edge(a, R).gain || -99));
    else if (view.sort === "opening") xs.sort((a, b) => a.opening.localeCompare(b.opening) || a.ply - b.ply);
    else xs.sort((a, b) => String(b.found).localeCompare(String(a.found)));
    return xs;
  }
  function runner() {
    const s = setup(), st = status || {};
    if (st.busy) {
      const cur = st.current || {};
      if (st.task === "prepare") {
        return `<section class="nv-run busy"><div class="nv-runtop"><div><b>${status.paused ? "Paused (engines off, or the performance level)" : "Preparing the openings"}</b><span>So Move for a rating is instant in every line the hunter knows</span></div>` +
          `<button class="btn" data-a="stop">Stop</button></div>` +
          `<div class="nm-prog" role="progressbar" aria-valuemin="0" aria-valuemax="${st.total}" aria-valuenow="${st.done}"><i style="width:${(100 * st.done / Math.max(1, st.total)).toFixed(1)}%"></i></div>` +
          `<p class="nv-runtxt">${st.total ? `Position ${Math.min(st.done + 1, st.total)} of ${st.total}` : "Starting"} · each one worked out once and kept. It runs in the background: close this and play if you like.</p></section>`;
      }
      return `<section class="nv-run busy"><div class="nv-runtop"><div><b>${status.paused ? "Paused (engines off, or the performance level)" : "Hunting"}</b><span>${esc(cur.opening || "Starting")}${cur.moves && cur.moves.length ? ` · after ${esc(cur.moves.slice(-4).join(" "))}` : ""}</span></div>` +
        `<button class="btn" data-a="stop">Stop</button></div>` +
        `<div class="nm-prog" role="progressbar" aria-valuemin="0" aria-valuemax="${st.total}" aria-valuenow="${st.done}"><i style="width:${(100 * st.done / Math.max(1, st.total)).toFixed(1)}%"></i></div>` +
        `<p class="nv-runtxt">Position ${Math.min(st.done + 1, st.total)} of ${st.total} · ${st.found} found so far. It runs in the background: close this and play if you like.</p></section>`;
    }
    const fams = families.map(f => `<button class="nm-chip${s.families.includes(f) ? " on" : ""}" data-fam="${esc(f)}" aria-pressed="${s.families.includes(f)}">${esc(f)}</button>`).join("");
    const seg = (k, opts) => `<div class="seg sg-seg" role="group">${opts.map(([v, l]) => `<button data-set="${k}" data-v="${v}" class="${String(s[k]) === String(v) ? "on" : ""}" aria-pressed="${String(s[k]) === String(v)}">${l}</button>`).join("")}</div>`;
    return `<section class="nv-run${view.open ? " open" : ""}"><div class="nv-runtop"><div><b>${items.length ? "Hunt again" : "Start a hunt"}</b><span>${s.families.length ? `${s.families.length} opening${s.families.length === 1 ? "" : "s"}` : "Every opening"} · ${s.side === "both" ? "both colours" : s.side === "w" ? "as White" : "as Black"} · ${DEPTHS.find(d => d[0] === s.depth)[1].toLowerCase()}</span></div>` +
      `<div class="nv-runbtns"><button class="btn ghost" data-a="toggle" aria-expanded="${view.open}">${view.open ? "Hide settings" : "Settings"}</button><button class="btn ghost" data-a="prepare" title="Work out Move for a rating for every position of every line the hunter knows, so the purple arrow is instant in the opening">Prepare openings</button><button class="btn primary" data-a="start">Hunt</button></div></div>` +
      (view.open ? `<div class="nv-setup">` +
        `<div class="nm-set col"><span class="nm-sl">Openings</span><div class="nm-chips">${fams}</div><span class="nv-hint">${s.families.length ? "Only these." : "None picked means all of them."}</span></div>` +
        `<div class="nm-set"><span class="nm-sl">Your colour</span>${seg("side", [["both", "Both"], ["w", "White"], ["b", "Black"]])}</div>` +
        `<div class="nm-set"><span class="nm-sl">Depth</span>${seg("depth", DEPTHS.map(d => [d[0], d[1]]))}</div>` +
        `<div class="nm-set"><span class="nm-sl">How sound</span><input type="range" min="0.5" max="4" step="0.5" value="${s.sound}" data-r="sound" aria-label="Soundness"><output>within ${s.sound} pts of the best</output></div>` +
        `<div class="nm-set"><span class="nm-sl">How rare</span><input type="range" min="0.5" max="8" step="0.5" value="${s.rare}" data-r="rare" aria-label="Rarity"><output>played by ≤ ${s.rare}%</output></div>` +
        `<div class="nm-set"><span class="nm-sl">Must beat the book by</span><input type="range" min="0" max="6" step="0.5" value="${s.gain}" data-r="gain" aria-label="Practical edge"><output>${s.gain} pts</output></div>` +
        `<p class="nv-hint">Points are winning chances out of 100. ${positions ? `${positions} positions in all the lines` : ""}; a quick hunt over everything takes several minutes, deep about four times as long.</p></div>` : "") + `</section>`;
  }
  function listHtml(xs) {
    return xs.length ? `<div class="nv-list">${xs.map(card).join("")}</div>`
      : `<div class="emptystate"><b>${view.show === "worth" ? `Nothing beats the book against ${view.rating}s by a point or more` : view.show === "starred" ? "Nothing starred yet" : "Nothing here"}</b><p>${view.show === "worth" ? "Try another rating, or show all finds." : "Star the finds you want to keep."}</p></div>`;
  }
  function paint() {
    const st = status || {};
    const found = items.filter(i => i.status !== "dismissed"), starred = items.filter(i => i.status === "starred").length;
    let html = `<header class="sg-hero nv-hero"><span class="nv-mark" aria-hidden="true">!?</span><div class="sg-id"><h3 class="nm-title">Novelty hunter</h3>` +
      `<p>${found.length ? `${found.length} surprise weapon${found.length === 1 ? "" : "s"}${starred ? ` · ${starred} starred` : ""}` : "Sound moves that almost nobody plays, in the openings you play"}</p></div></header>`;
    if (err) html += `<div class="emptystate"><b>Can't reach the hunter</b><p>${esc(err)}</p></div>`;
    html += runner();
    if (!items.length && !st.busy) {
      html += `<div class="nv-explain"><div><b>Sound</b><p>Stockfish rates it within a couple of points of the best move, checked again with a long search.</p></div>` +
        `<div><b>Rare</b><p>Maia, trained on millions of Lichess games, says players from 1100 to 1900 almost never play it.</p></div>` +
        `<div><b>Worth it</b><p>Against real players of your chosen rating it scores better than the book move, often because of a natural reply that loses.</p></div></div>`;
      sheet.body.innerHTML = html; return;
    }
    const xs = list();
    html += `<div class="nv-tools"><label class="nv-rating"><span>Against</span><input type="range" min="800" max="2400" step="50" value="${view.rating}" data-view="rating" aria-label="Opponent rating"><output>${view.rating}</output></label>` +
      `<div class="seg sg-seg" role="group">${[["worth", "Worth playing"], ["all", "All"], ["starred", "Starred"], ["dismissed", "Dismissed"]].map(([v, l]) => `<button data-show="${v}" class="${view.show === v ? "on" : ""}" aria-pressed="${view.show === v}">${l}</button>`).join("")}</div>` +
      `<label class="nv-sort"><span>Sort</span><select data-view="sort">${[["edge", "Biggest edge"], ["opening", "Opening"], ["new", "Newest"]].map(([v, l]) => `<option value="${v}" ${view.sort === v ? "selected" : ""}>${l}</option>`).join("")}</select></label></div>`;
    html += `<div id="nvListWrap">${listHtml(xs)}</div>`;
    html += `<p class="nm-foot nv-foot">What you'd score uses Maia's odds for each reply at that rating and Stockfish's verdict on each. Below 1100 and above 1900 the odds are estimates. Finds are kept on this computer in data/novelty.</p>`;
    sheet.body.innerHTML = html;
  }

  // ---------------------------------------------------------------- doing things
  function practise(it) {
    const uci = it.prefix.concat(it.line_uci && it.line_uci[0] === it.uci ? it.line_uci.slice(0, 7) : [it.uci]);
    sheet.close();
    T.trainer.startLine({ name: `${it.opening} with ${moveNo(it.ply, it.san)}`, uci }, it.side);
    T.toast(`Practise ${moveNo(it.ply, it.san)}: the trainer plays the other side`, 2600);
  }
  async function mark(it, st) {
    it.status = st; paint();
    try { await fetch("/api/novelty/mark", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: it.id, status: st }) }); }
    catch (e) { T.toast("Couldn't save that: the server is not answering", 2200); }
  }
  sheet.body.addEventListener("click", e => {
    const b = e.target.closest("[data-a],[data-fam],[data-set],[data-show]"); if (!b) return;
    const s = setup();
    if (b.dataset.fam) { const f = b.dataset.fam, i = s.families.indexOf(f); if (i >= 0) s.families.splice(i, 1); else s.families.push(f); S.novelty = s; T.save(); paint(); return; }
    if (b.dataset.set) { S.novelty = { ...s, [b.dataset.set]: b.dataset.v }; T.save(); paint(); return; }
    if (b.dataset.show) { view.show = b.dataset.show; keepView(); paint(); return; }
    const a = b.dataset.a, card = b.closest(".nv-card"), it = card ? items.find(x => x.id === card.dataset.id) : null;
    if (a === "start") start();
    else if (a === "prepare") (async () => {
      try { status = await (await fetch("/api/novelty/prepare", { method: "POST" })).json(); } catch (e) { err = "The server is not answering."; }
      view.open = false; paint(); watch();
    })();
    else if (a === "stop") fetch("/api/novelty/stop", { method: "POST" }).then(() => setTimeout(async () => { await load(); paint(); }, 600));
    else if (a === "toggle") { view.open = !view.open; paint(); }
    else if (it && a === "practise") practise(it);
    else if (it && a === "board") { sheet.close(); T.setOrient(it.side); T.loadPosition(T.START, it.prefix.concat([it.uci]), `Novelty · ${it.opening} · ${moveNo(it.ply, it.san)}!?`); }
    else if (it && a === "star") mark(it, "starred");
    else if (it && a === "unstar") mark(it, "new");
    else if (it && a === "dismiss") mark(it, "dismissed");
    else if (it && a === "restore") mark(it, "new");
  });
  sheet.body.addEventListener("input", e => {
    const r = e.target.dataset.r, v = e.target.dataset.view;
    if (r) {
      S.novelty = { ...setup(), [r]: +e.target.value };
      const out = e.target.nextElementSibling;
      if (out) out.textContent = r === "sound" ? `within ${e.target.value} pts of the best` : r === "rare" ? `played by ≤ ${e.target.value}%` : `${e.target.value} pts`;
    } else if (v === "rating") {
      view.rating = +e.target.value; e.target.nextElementSibling.textContent = view.rating;
      clearTimeout(paint.t); paint.t = setTimeout(() => { const w = $("#nvListWrap", sheet.body); if (w) w.innerHTML = listHtml(list()); }, 60);
    }
  });
  sheet.body.addEventListener("change", e => {
    if (e.target.dataset.r) T.save();
    if (e.target.dataset.view === "sort") { view.sort = e.target.value; keepView(); paint(); }
    if (e.target.dataset.view === "rating") keepView();
  });

  async function open() { sheet.open(); if (!items.length && !status) sheet.body.innerHTML = `<p class="nm-loading">Opening the hunter…</p>`; await load(); paint(); watch(); }
  T.hub.add({ order: 52, title: "Novelty hunter", desc: "Sound surprise moves in your openings", open,
    icon: '<svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5M10.5 7.5v6M7.5 10.5h6"/></svg>',
    sub: () => { const n = items.filter(i => i.status !== "dismissed").length; return status && status.busy ? (status.task === "prepare" ? "Preparing openings…" : "Hunting…") : n ? `${n} surprise weapon${n === 1 ? "" : "s"}` : ""; } });
  load();
  T.novelty = { open, items: () => items };
})();
