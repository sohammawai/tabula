/* Your games: every finished game (and every game between bots you watched), saved in this browser. Each row shows how the
   game ended, the opening and the result; click it to open the game, or go straight to its review. Settings, Games:
   "Final position in the list". Drawn when the page opens; a board is drawn only once its row is on screen. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const { $, $$, S, esc, LEVELS } = T, box = $("#histList"), sheet = $("#historySheet"); if (!box) return;
  const KEY = "tabula.history.v1", ST = "abcdefgh";
  let q = "", res = "", sure = null, seen = null;

  // the last position, straight from the moves (they were legal when they were played)
  function last(g) {
    const start = g.startFen || T.START, b = {}; let from = "", to = "";
    start.split(" ")[0].split("/").forEach((row, r) => { let c = 0; for (const ch of row) { if (/\d/.test(ch)) c += +ch; else b[ST[c++] + (8 - r)] = ch; } });
    for (const u of g.moves || []) {
      const a = u.slice(0, 2), z = u.slice(2, 4), p = b[a]; if (!p) continue;
      if (/p/i.test(p) && a[0] !== z[0] && !b[z]) delete b[z[0] + a[1]];                                             // en passant
      if (/k/i.test(p) && Math.abs(ST.indexOf(a[0]) - ST.indexOf(z[0])) === 2) { const k = z[0] === "g", y = a[1]; b[(k ? "f" : "d") + y] = b[(k ? "h" : "a") + y]; delete b[(k ? "h" : "a") + y]; }
      delete b[a]; b[z] = u[4] ? (p === "P" ? u[4].toUpperCase() : u[4]) : p; from = a; to = z;
    }
    const rows = []; for (let r = 8; r >= 1; r--) { let s = "", n = 0; for (const f of ST) { const p = b[f + r]; if (p) { s += (n || "") + p; n = 0; } else n++; } rows.push(s + (n || "")); }
    return { fen: rows.join("/") + " w - - 0 1", last: [from, to] };
  }
  function opening(g) {
    if (g.startFen && g.startFen !== T.START) return "From a set position";
    return T.openingOf((g.moves || []).slice(0, 24)).name;
  }
  function when(t) {
    const d = new Date(t), days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 864e5), h = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    return days <= 0 ? `Today, ${h}` : days === 1 ? `Yesterday, ${h}` : days < 7 ? `${days} days ago` : d.toLocaleDateString([], { day: "numeric", month: "short", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
  }
  const mine = g => g.kind !== "watch";
  const outcome = g => (g.result === "1/2-1/2" ? "draw" : !mine(g) ? (g.result === "*" ? "open" : "bots") : (g.result === "1-0") === (g.human === "w") ? "win" : "loss");
  const WORD = { win: "Won", loss: "Lost", draw: "Draw", open: "Unfinished" };
  function row(g, i) {
    const o = outcome(g), n = Math.ceil((g.moves || []).length / 2), W = LEVELS[g.w] || LEVELS[8], B = LEVELS[g.b] || LEVELS[8], L = LEVELS[g.level] || {}, op = opening(g);
    const name = mine(g) ? T.oppName(g) : `${W.name} and ${B.name}`, pics = mine(g) ? T.botAvatar(L.name ? L : LEVELS[8], g.human === "w" ? "b" : "w") : T.botAvatar(W, "w") + T.botAvatar(B, "b");
    const acc = mine(g) ? (g.acc != null ? `<b>${g.acc.toFixed(1)}</b>` : "") : g.acc && g.acc.w != null ? `<b>${g.acc.w.toFixed(0)} / ${g.acc.b == null ? "?" : g.acc.b.toFixed(0)}</b>` : "";
    const facts = [when(g.date), mine(g) ? `you had ${g.human === "w" ? "White" : "Black"}` : "you watched", `${n} move${n === 1 ? "" : "s"}`, g.tc && g.tc !== "none" ? g.tc : ""].filter(Boolean).join(", ");
    return `<article class="gm" data-i="${i}"><button class="gm-open" data-a="open" aria-label="Open: ${esc(name)}, ${WORD[o] || g.result}, ${esc(facts)}"></button>` +
      (S.histBoards !== false ? `<div class="gm-b" data-b="${i}"></div>` : "") +
      `<div class="gm-t"><div class="gm-n"><span class="hav">${pics}</span><b>${esc(name)}</b>${g.tour ? `<small>${esc(g.tour.name || "Tournament")}${g.tour.round ? ", " + esc(g.tour.round) : ""}</small>` : ""}</div>` +
      `${op ? `<div class="gm-o">${esc(op)}</div>` : ""}<div class="gm-f">${esc(facts)}</div></div>` +
      `<div class="gm-a">${acc ? `${acc}<span>accuracy</span>` : ""}</div>` +
      `<div class="gm-r ${o}"><b>${o === "bots" ? g.result.replace("-", "–") : WORD[o]}</b><span>${esc(g.reason && g.reason !== "Unfinished" ? g.reason : "")}</span></div>` +
      `<div class="gm-x"><button class="btn small" data-a="review">Review</button><button class="btn small ghost gm-del${sure === g.id ? " sure" : ""}" data-a="del" aria-label="${sure === g.id ? "Delete this game for good" : "Delete this game"}">${sure === g.id ? "Delete?" : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12M10.5 10.5v5M13.5 10.5v5"/></svg>'}</button></div></article>`;
  }
  function paint(keep) {
    const h = T.loadHist(), f = S.histFilter || "all", at = keep ? ($(".gm-list", box) || {}).scrollTop || 0 : 0;
    if (!h.length) { box.innerHTML = '<div class="emptystate"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="4" y="3" width="16" height="18" rx="3"/><path d="M8 8h8M8 12h8M8 16h5"/></svg><b>No games yet</b><p>Finish a game and it is kept here, in this browser, so you can replay and review it.</p><button class="btn primary" data-a="new">New game</button></div>'; return; }
    const kinds = [["all", "All"], ["mine", "Yours"], ["watch", "Between bots"]], own = h.filter(mine), cnt = k => own.filter(g => outcome(g) === k).length;
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const list = h.map((g, i) => ({ g, i })).filter(({ g }) => (f === "all" || (f === "watch") === !mine(g)) && (!res || (mine(g) && outcome(g) === res)) &&
      (!words.length || (t => words.every(w => t.includes(w)))(`${mine(g) ? T.oppName(g) : `${(LEVELS[g.w] || {}).name} ${(LEVELS[g.b] || {}).name}`} ${opening(g)} ${g.reason || ""} ${WORD[outcome(g)] || ""} ${g.tc || ""} ${g.tour ? g.tour.name : ""}`.toLowerCase())));
    box.innerHTML = `<div class="gm-top"><div class="seg">${kinds.map(([k, t]) => `<button data-hf="${k}" class="${f === k ? "on" : ""}">${t} <span>${k === "all" ? h.length : k === "mine" ? own.length : h.length - own.length}</span></button>`).join("")}</div>` +
      `<div class="gm-res" role="group" aria-label="Result">${[["win", "Won"], ["draw", "Drawn"], ["loss", "Lost"]].map(([k, t]) => `<button data-res="${k}" class="chip ${k}${res === k ? " on" : ""}" aria-pressed="${res === k}">${t} <b>${cnt(k)}</b></button>`).join("")}</div>` +
      `<input type="search" id="gmFind" placeholder="Find an opponent or opening" value="${esc(q)}" autocomplete="off" spellcheck="false" aria-label="Find a game"></div>` +
      `<div class="gm-list">${list.map(({ g, i }) => row(g, i)).join("") || `<div class="emptystate"><b>No game fits</b><p>Try another word, or take a filter off.</p></div>`}</div>`;
    const el = $(".gm-list", box); el.scrollTop = at;
    if (seen) seen.disconnect();
    seen = new IntersectionObserver(es => es.forEach(e => { if (!e.isIntersecting) return; seen.unobserve(e.target); const g = h[+e.target.dataset.b], p = last(g); e.target.innerHTML = T.miniBoard(p.fen, { orient: g.human === "b" ? "b" : "w", last: p.last }); }), { root: el, rootMargin: "200px" });
    $$(".gm-b", el).forEach(b => seen.observe(b));
  }
  box.onclick = e => {
    const f = e.target.closest("[data-hf]"); if (f) { S.histFilter = f.dataset.hf; if (S.histFilter === "watch") res = ""; T.save(); paint(); return; }
    const r = e.target.closest("[data-res]"); if (r) { res = res === r.dataset.res ? "" : r.dataset.res; if (res && S.histFilter === "watch") { S.histFilter = "all"; T.save(); } paint(); return; }
    const a = e.target.closest("[data-a]"); if (!a) return;
    if (a.dataset.a === "new") { sheet.hidden = true; $("#hNew").click(); return; }
    const row = a.closest(".gm"), g = T.loadHist()[+row.dataset.i]; if (!g) return;
    if (a.dataset.a === "del") {
      if (sure !== g.id) { sure = g.id; paint(true); clearTimeout(paint.t); paint.t = setTimeout(() => { sure = null; if (!sheet.hidden) paint(true); }, 3500); const b = $(`.gm[data-i="${row.dataset.i}"] .gm-del`, box); if (b) b.focus({ preventScroll: true }); return; }
      clearTimeout(paint.t); sure = null;
      try { localStorage.setItem(KEY, JSON.stringify(T.loadHist().filter(x => x.id !== g.id))); } catch (err) { /* storage is off */ }
      paint(true); T.emit("history"); return;
    }
    T.openHistGame(g); if (a.dataset.a === "review") { T.showTab("review"); T.runReview(); }
  };
  box.oninput = e => { if (e.target.id !== "gmFind") return; q = e.target.value; const p = e.target.selectionStart; paint(); const el = $("#gmFind"); el.focus(); el.setSelectionRange(p, p); };
  T.games = { paint, last, opening, when, outcome };
})();
