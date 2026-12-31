/* Double Agent on the Play page: recruiting a spy in secret, your spy and your suspects beside the board, turning, accusing, and what is shown
   when it happens and at the end. The rules are in engine/agents.py (the referee) and in vengine.js (class Agent); this file only has the words
   and the pictures. */
window.PlayAgents = (() => {
  "use strict";
  const E = window.VEngine; let X = null;                  // X: what online.js lends us (init)
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const other = c => (c === "w" ? "b" : "w"), svg = (d, cls = "") => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const MASK = '<path d="M3.4 8.6c3-1.5 5.8-1 8.6.4 2.8-1.4 5.6-1.9 8.6-.4.5 4.7-1.4 7.8-4.6 7.8-1.9 0-3.1-1.2-4-2.9-.9 1.7-2.1 2.9-4 2.9-3.2 0-5.1-3.1-4.6-7.8z"/><path d="M6.6 11.3c1.1-.8 2.3-.7 3.1.3M17.4 11.3c-1.1-.8-2.3-.7-3.1.3"/>',
    AIM = '<circle cx="12" cy="12" r="6.8"/><path d="M12 2.8v5M12 16.2v5M2.8 12h5M16.2 12h5"/>';
  const KIND = { N: "knight", B: "bishop" }, HOMES = { b1: "N", g1: "N", c1: "B", f1: "B", b8: "N", g8: "N", c8: "B", f8: "B" }, SLOT = ["b1", "g1", "c1", "f1", "b8", "g8", "c8", "f8"];
  const nameOf = (st, c) => (st.players[c].bot ? "The bot" : st.players[c].name), plays = st => ["w", "b", "both"].includes(st.you), me = st => (st.you === "both" ? st.turn : st.you), SIDE = { w: "White", b: "Black" };
  const face = (code, cls = "") => `<span class="ag-face ${cls}">${window.PlayBoard.man(code)}</span>`, man = (c, h) => face(c + HOMES[h]);
  const canTurn = st => X.mine(st) && st.legal.some(u => u[0] === "T" && u[1] === "@"), late = () => X.game() && X.game().ply != null;

  // ================================================================ recruiting (it lies over the board)
  let sel = null, open = "";                               // the piece that is marked; the side that has uncovered the screen (two on one screen)
  function waiting(st) {
    const s = st.spies, w = s && s.waits; if (!w || !w.length || st.result || !st.ready) { sel = null; return ""; }
    const clock = st.pick != null ? `<span class="ag-clock" data-ag-clock title="Then it is one at random"></span>` : "";
    if (!plays(st)) return '<div class="chosen"><h2>Both players are recruiting their spy</h2><div class="wait"><i></i></div></div>';
    const c = st.you === "both" ? (w.includes("w") ? "w" : "b") : st.you, o = other(c);
    if (!w.includes(c)) return `<div class="chosen ag-ok">${man(o, s.mine)}<h2>Your spy: the ${KIND[HOMES[s.mine]]} on ${s.mine}</h2><p>${esc(nameOf(st, o))} is still recruiting. ${clock}</p><button class="btn" data-ag="again">Choose again</button></div>`;
    if (st.you === "both" && open !== `${st.game}:${c}`) return `<div class="curtain"><h2>${esc(st.players[c].name)} recruits a spy</h2><p>${esc(st.players[o].name)}, look away. It stays secret until it turns.</p><button class="btn gold big" data-ag="uncover" data-k="${st.game}:${c}">Show the four</button></div>`;
    const four = (o === "b" ? ["b8", "c8", "f8", "g8"] : ["g1", "f1", "c1", "b1"]); if (!four.includes(sel)) sel = null;
    return `<div class="ag-pick"><div class="ag-in"><header><h2>Recruit your spy</h2><p>One of ${st.you === "both" ? `${SIDE[o]}'s` : "their"} knights or bishops works for you. Nobody else will know. ${clock}</p></header>
      <div class="ag-four">${four.map((h, i) => `<button class="ag-card ${sel === h ? "on" : ""}" data-spy="${h}" aria-pressed="${sel === h}" aria-label="${KIND[HOMES[h]]} on ${h}" style="--i:${i}">${man(o, h)}${svg(MASK, "ag-mask")}<b>${KIND[HOMES[h]]}</b><small>${h}</small></button>`).join("")}</div><button class="btn gold big" data-ag="take" ${sel ? "" : "disabled"}>${sel ? `Recruit the ${KIND[HOMES[sel]]} on ${sel}` : "Choose one of the four"}</button></div></div>`;
  }
  /** What `waiting` shows depends on this. */
  const key = st => (st.spies ? `${st.spies.waits.join()}:${st.spies.mine}:${open}:${st.game}` : "");
  setInterval(() => { const G = X && X.game(), l = document.querySelectorAll("[data-ag-clock]"); if (!l.length || !G || !G.st || G.st.pick == null) return; const s = Math.max(0, Math.ceil((G.st.pick - (performance.now() - G.at)) / 1000)); l.forEach(e => { const t = `${s} s`; if (e.textContent !== t) e.textContent = t; e.classList.toggle("low", s <= 10); }); }, 200);

  // ================================================================ beside the board: your spy, and whom you suspect
  /** What became of the spy of side c: hidden, turned, caught or taken (null when it isn't known here). */
  function fate(st, c, p) { const s = st.spies; if (s.turned[c]) return "turned"; if (s.caught[c]) return "caught"; const mine = s.both ? s.both[c] : c === me(st) ? s.mine : null; if (!mine) return null; return !p || p.at[SLOT.indexOf(mine)] >= 0 ? "hidden" : "taken"; }
  function strip(st, c, p) {
    const s = st.spies; if (!s || s.waits.length) return ""; const end = s.both, i = c === "w" ? 0 : 1, own = !end && plays(st) && c === me(st), on = X.mine(st);
    if (end) { const f = fate(st, c, p), h = end[c]; return h ? `<div class="bn ag own">${man(f === "turned" ? c : other(c), h)}<span class="bn-t"><b>Spy: the ${KIND[HOMES[h]]} from ${h}</b><small>${{ turned: `Turned ${SIDE[c]}`, caught: "Found out", taken: "Taken before it turned", hidden: "Never turned" }[f]}</small></span></div>` : ""; }
    if (own) {
      const f = fate(st, c, p), at = s.at, k = KIND[HOMES[s.mine]], free = s.turned[other(c)], home = at && (+at[1] < 5) === (c === "w"), ok = canTurn(st), cover = st.you === "both";
      const t = f === "turned" ? "It stands with you now" : f === "caught" ? "Found out: it stays with them" : f === "taken" ? "Taken. It can't turn any more" : ok ? "It can turn now" : on && s.why === "king" ? "Not now: your king would be in check" : on && s.why === "check" ? "Not now: turning may not give check" : free ? "It can turn anywhere now" : home ? "It stands on your half" : "It turns on your half of the board";
      const inner = `${man(f === "turned" ? c : other(c), s.mine)}<span class="bn-t"><b>Your spy: ${k}${f === "hidden" && at ? ` on ${at}` : f === "turned" ? ", turned" : ""}</b><small>${t}</small></span>`, btn = f === "hidden" || cover ? `<button class="btn small gold" data-ag="turn" ${cover ? (on && !s.turned[c] ? "" : "disabled") : ok ? "" : "disabled"}>Turn</button>` : "";
      return cover ? `<div class="ag-row"><button class="bn ag own cover" title="Hold to see it"><span class="bn-cov">Your spy: hold to see it</span>${inner}</button>${btn}</div>` : `<div class="bn ag own ${ok ? "ready" : ""}">${inner}${btn}</div>`;
    }
    const w = plays(st) ? other(c) : null, f = s.turned[c] ? "turned" : s.caught[c] ? "caught" : null, can = on && (s.accuse || []).length > 0, base = w === "b" ? 4 : 0;
    const sub = f === "turned" ? "It has turned" : f === "caught" ? (s.found ? `Found: ${s.found} stays yours. Now move` : "Found out") : !w ? "Still hidden" : s.named[w] ? "You have accused already" : "One of these works for them";
    const odds = w && X.S.spyOdds && !f ? chances(st, w) : null, line = w && !f && X.S.suspects && p && p.at ? `<span class="ag-line">${[0, 2, 3, 1].map(k => base + k).map(k => { const q = p.at[k], dead = q < 0, clear = p.fl >> 8 + k & 1, sq = dead ? "" : E.name(q), hot = can && s.accuse.includes(sq); return `<${hot ? "button" : "span"} class="ag-s ${dead ? "dead" : clear ? "clear" : hot ? "hot" : ""}" ${hot ? `data-ag="name" data-sq="${sq}"` : ""} title="${KIND[HOMES[SLOT[k]]]} ${dead ? "taken" : clear ? `on ${sq}: not the spy` : `on ${sq}`}">${face(w + HOMES[SLOT[k]])}<small>${dead ? "\u2013" : sq}</small>${odds && !dead && !clear ? `<i style="--o:${odds[k].toFixed(2)}"></i>` : ""}</${hot ? "button" : "span"}>`; }).join("")}</span>` : "";
    return `<div class="bn ag foe">${line || `<span class="bn-pic">${svg(MASK)}</span>`}<span class="bn-t">${line ? "" : `<b>${w ? "Their" : `${SIDE[c]}'s`} spy</b>`}<small>${sub}</small></span>${w && !f && !s.named[w] ? `<button class="btn small" data-ag="accuse" ${can ? "" : "disabled"} title="${can ? "Name one of your pieces as the traitor" : "You can accuse your knights and bishops on their half, on your move and not in check"}">Accuse</button>` : ""}</div>`;
  }
  let guess = { k: "", w: null };
  /** How likely each of this side's pieces is the traitor, from the moves alone (the same as the bots work out). */
  function chances(st, c) { const k = `${st.game}:${st.moves.join(" ")}:${st.start}`; if (guess.k !== k) { try { guess = { k, w: E.suspicion(st.start, st.moves, c === "w" ? 0 : 1).w }; } catch (e) { guess = { k, w: null }; } } return guess.w; }

  /** Your own spy has a small mask on the board (only you see it). */
  function marks(st) { const s = st.spies, G = X.game(); if (!s || !X.S.spyMark || st.you === "both" || st.result || late() || G.ana || !s.at || s.turned[st.you] || s.caught[st.you]) return null; return [[s.at, "agent", "", `<i class="ag-tag ${canTurn(st) ? "ready" : ""}">${svg(MASK)}</i>`]]; }

  // ================================================================ turning and accusing
  const kindAt = (p, s) => (p && KIND[" PNBRQK"[p.b[E.square(s)] & 15]]) || "piece";
  async function turn() {
    const G = X.game(), st = G.st, u = st.legal.find(x => x.startsWith("T@")); if (late()) X.live(); if (!u || !X.mine(st)) { X.snd("no"); X.toast("Your spy can't turn now."); return; }
    const s = u.slice(2); if (X.S.askTurn && !await X.ask(`Turn the ${kindAt(G.pos, s)} on ${s}?`, "It changes to your colour where it stands. That is your move, once in a game.", "Turn it", "Not now")) return;
    if (X.game() === G && G.st === st) X.move(u);
  }
  async function name(s) {
    const G = X.game(), st = G.st, k = kindAt(G.pos, s); stop();
    if (!await X.ask(`Is your ${k} on ${s} the traitor?`, "If you are right, it stays yours for good and you still move. If you are wrong, you lose this turn. You can accuse once in a game.", "Accuse it", "Not now")) return;
    if (X.game() === G && G.st === st) X.send({ type: "accuse", sq: s });
  }
  function accuse() {
    const G = X.game(), st = G.st; if (late()) X.live(); const l = st.spies.accuse || []; if (!X.mine(st) || !l.length) return; if (l.length === 1) { name(l[0]); return; }
    G.bd.aimAt(l, null, name, stop, "#FF6B6B"); say("Which of your pieces is the traitor?");
  }
  function say(t) { let h = document.getElementById("say"); if (!h) { h = document.createElement("div"); h.id = "say"; document.querySelector(".frame").appendChild(h); } h.className = "ag-say"; h.innerHTML = `${esc(t)} <button class="btn small" data-ag="stop">Cancel</button>`; }
  function stop() { const G = X.game(), h = document.querySelector("#say.ag-say"); if (h) h.remove(); if (G && G.bd.stage && G.bd.stage.spell) G.bd.endDuck(); }
  /** A tap on the board on a piece of the other side: your spy, if it can turn. */
  function tap(s) { const st = X.game().st; if (st.spies && st.you !== "both" && s === st.spies.at && canTurn(st) && !late()) turn(); }

  // ================================================================ what has just happened
  let told = "";
  /** A turn or an accusation: a light on the square and a few words over the board. `u`: the move as text; ply: its place in the game; right: an accusation that was right (the move is still to come). */
  function news(st, u, ply, view, right) {
    const G = X.game(), T = u[1] === "@" && u[0] === "T", A = u[0] === "A" || right; if (!T && !A) return; const k = `${G.code}:${st.game}:${ply}:${u}:${!!right}`; if (told === k) return; told = k;
    const c = ply % 2 ? "w" : "b", s = u.slice(2, 4), code = view.rows[8 - +s[1]]["abcdefgh".indexOf(s[0])], kind = KIND[code[1]] || "piece", you = st.you === c, who = st.you === "both" ? SIDE[c] : you ? "You" : nameOf(st, c), p = G.bd.spot(s), still = X.S.calm, m = G.bd.men.get(s);
    const [title, text, cls, tint] = T ? [you ? "Your spy turns" : st.you === "both" || st.you === "spectator" ? `${SIDE[c]}'s spy turns` : "A traitor!", `The ${kind} on ${s} is ${SIDE[c]}'s now.`, "turn", "#FFD36B"]
      : right ? [you ? "Traitor found" : "Your spy is found out", you ? `The ${kind} on ${s} stays yours. Now make your move.` : `${who} accused the ${kind} on ${s}, and it was yours.`, "right", "#7CE0A3"] : [you ? "Wrong" : `${who} accused the wrong piece`, `The ${kind} on ${s} is loyal. That was ${you ? "your" : "the"} move.`, "wrong", "#FF7A7A"];
    if (st.you === "spectator" || st.you === "both") { /* (seen from outside) */ if (right) { news.t = [`${SIDE[c]} found the traitor`, `The ${kind} on ${s} stays ${SIDE[c]}. ${SIDE[c]} still moves.`]; } else news.t = null; } else news.t = null;
    X.snd(T ? "turn" : right ? "found" : "accuse"); X.fx.ring(p[0], p[1], tint, p[2] * 0.9, 4, 0.02); if (T || right) X.fx.sparks(p[0], p[1], [tint, "#FFFFFF"], 16, 200, 0.05);
    if (T && m && !still && m.el.firstElementChild) m.el.firstElementChild.animate([{ transform: "rotateY(180deg) scale(1.35)", filter: "brightness(2)" }, { transform: "rotateY(60deg) scale(1.25)", filter: "brightness(1.5)", offset: 0.55 }, { transform: "none", filter: "none" }], { duration: 620, easing: "cubic-bezier(.3,.8,.3,1)" });
    if (!X.S.spyShow) { X.toast(`${(news.t || [title])[0]}. ${(news.t || [0, text])[1]}`, 3400); return; }
    const f = document.querySelector(".frame"); if (!f) return; document.querySelectorAll(".ag-news").forEach(e => e.remove()); const e = document.createElement("div"); e.className = `ag-news ${cls}`; e.setAttribute("role", "status");
    e.innerHTML = `<span class="ag-coin">${face(T ? other(c) + code[1] : code, "a")}${T ? face(c + code[1], "z") : svg(right ? '<path d="m5 12.5 4.5 4.5L19 7.5"/>' : '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>', "ag-sign")}</span><span><b>${esc((news.t || [title])[0])}</b><small>${esc((news.t || [0, text])[1])}</small></span>`;
    // (over the half of the board where it didn't happen)
    e.classList.add((+s[1] > 4) === !G.bd.flipped ? "low" : "high"); f.appendChild(e); const ms = 2600; if (!still) { e.animate([{ opacity: 0, transform: "translate(-50%, 14px) scale(.94)" }, { opacity: 1, transform: "translate(-50%, 0) scale(1)" }], { duration: 260, easing: "cubic-bezier(.2,.9,.3,1.15)" }); } setTimeout(() => { if (!e.isConnected) return; if (still) { e.remove(); return; } e.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260 }).finished.then(() => e.remove(), () => e.remove()); }, ms);
  }

  // ================================================================ words: the list of moves, the end
  /** A move as it stands in a list: small pictures instead of "turn", "accuse" and "caught". */
  function text(san) { const t = esc(san); if (!/^(turn|accuse|caught) /.test(t)) return t; return t.replace(/^caught (\S+), /, (_, m) => `<i class="ag-i right" title="Found the traitor: ${m}">${svg(AIM)}</i>`).replace(/turn (\S+)/, (_, m) => `<i class="ag-i" title="The spy turns">${svg(MASK)}</i>${m}`).replace(/^accuse (\S+)/, (_, m) => `<i class="ag-i wrong" title="A wrong accusation">${svg(AIM)}</i>${m}`); }
  const num = i => `${Math.floor(i / 2) + 1}`;
  function both(st) {
    const s = st.spies, p = X.game() && X.game().pos; if (!s || !s.both || !s.both.w && !s.both.b) return "";
    return `<div class="bn-both ag-both">${["w", "b"].map(c => { const h = s.both[c]; if (!h) return ""; const f = fate(st, c, p), t = st.moves.findIndex((u, i) => u[0] === "T" && u[1] === "@" && i % 2 === (c === "w" ? 0 : 1)), q = st.moves.findIndex((u, i) => u.includes(",") && i % 2 === (c === "w" ? 1 : 0));
      return `<div><small>${esc(nameOf(st, c))}'s spy</small><div class="bent">${man(f === "turned" ? c : other(c), h)}<span class="bn-t"><b>The ${KIND[HOMES[h]]} from ${h}</b><small>${f === "turned" && t >= 0 ? `Turned on ${st.moves[t].slice(2, 4)}, move ${num(t)}` : f === "caught" ? `Found out${q >= 0 ? ` on move ${num(q)}` : ""}` : f === "taken" ? "Taken before it could turn" : "Never turned"}</small></span></div></div>`; }).join("")}</div>`;
  }

  // ================================================================ in the analysis: both spies, to read or to choose
  function panel(p, free) {
    const now = i => { const k = p.spy[i], f = p.fl; return f >> i & 1 ? "Turned" : f >> i & 16 ? "Found out" : k < 0 ? "" : p.at[k] < 0 ? "Taken" : p.can(i, p.at[k]) && p.turn === i && p.read("T@" + E.name(p.at[k])) !== null ? "Can turn now" : `Hidden on ${E.name(p.at[k])}`; };
    return `<div class="bn-ana ag-ana">${[1, 0].map(i => { const k = p.spy[i], c = i ? "b" : "w", t = now(i), o = i ? [0, 2, 3, 1] : [4, 6, 7, 5], go = free && t === "Can turn now";
      return `<div class="bn ${k < 0 ? "none" : ""}"><i class="bn-side ${c}"></i>${k < 0 ? "" : man(other(c), SLOT[k])}${free ? `<label class="bn-t"><select data-side="${i}" aria-label="${SIDE[c]}'s spy"><option value="-">No spy known</option>${o.map(q => `<option value="${SLOT[q]}" ${q === k ? "selected" : ""}>${KIND[HOMES[SLOT[q]]].replace(/^./, x => x.toUpperCase())} from ${SLOT[q]}</option>`).join("")}</select><small>${t || `${SIDE[c]}'s spy`}</small></label>` : `<span class="bn-t"><b>${k < 0 ? `${SIDE[c]}'s spy is unknown` : `${SIDE[c]}'s spy: ${KIND[HOMES[SLOT[k]]]} from ${SLOT[k]}`}</b>${t ? `<small>${t}</small>` : ""}</span>`}${go ? `<button class="btn small gold" data-turn="T@${E.name(p.at[k])}">Turn</button>` : ""}</div>`; }).join("")}</div>`;
  }
  /** The start of an analysis with another spy for one side (0 White, 1 Black). */
  const withOne = (fen, side, h) => { const w = fen.trim().split(/\s+/), d = (w[6] || "-:-").split(":").slice(0, 2); d[side] = h; return [...w.slice(0, 6), d.join(":")].join(" "); };

  function click(e, st) {
    const d = e.target.closest("[data-spy]"), b = e.target.closest("[data-ag]"); if (d) { sel = d.dataset.spy; X.snd("move"); X.over(); return true; } if (!b) return false; if (b.disabled) return true; const k = b.dataset.ag;
    if (k === "take" && sel) { b.disabled = true; if (!X.send({ type: "deck", cards: sel })) b.disabled = false; else X.snd("start"); } else if (k === "again") { sel = st.spies.mine; X.send({ type: "deck", cards: null }); } else if (k === "uncover") { open = b.dataset.k; sel = null; X.over(); }
    else if (k === "turn") turn(); else if (k === "accuse") accuse(); else if (k === "name") name(b.dataset.sq); else if (k === "stop") stop(); return true;
  }
  return { init(x) { X = x; }, waiting, key, strip, marks, tap, news, text, both, panel, withOne, click, stop, fate };
})();
