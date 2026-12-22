/* The big screen of a tournament (/tv): open it on a TV, a second monitor or a phone on the same Wi-Fi.
   It shows the event Tabula is running: your game live on the left (or the round's state between games),
   and on the right the pairings, standings, crosstable (bracket for a knockout, leaderboard for an arena),
   turning every 12 seconds. Arrow keys or a tap on a tab move by hand; F toggles full screen. */
(() => {
  "use strict";
  const TC = window.TourCore;
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const P2 = x => (x % 1 ? (x >= 1 ? Math.floor(x) : "") + "½" : String(x));
  const FORMAT = { swiss: "Swiss", rr: "Round robin", ko: "Knockout", arena: "Arena" };
  let ev = null, live = null, circuit = null, panels = [], cur = 0, turnAt = Date.now(), manual = 0;
  let bgame = null, bnow = 0, bseen = -1, blines = [];
  const ROT = 12000;

  // pieces: Tabula's own set
  try { $("#pieceDefs").innerHTML = window.TabulaPieces.symbols("tabula"); } catch (e) { /* letters below */ }
  const pieceSvg = (c, t) => `<svg viewBox="0 0 45 45"><use href="#tabula-${c}${t.toUpperCase()}"/></svg>`;

  async function poll() {
    const get = n => fetch(`/api/tour/store/${n}`, { cache: "no-store" }).then(r => r.json()).catch(() => null);
    const [e, l, c] = await Promise.all([get("current"), get("live"), circuit ? Promise.resolve(circuit) : get("circuit")]);
    if (e && e.id) ev = e; else ev = null;
    live = l; circuit = c;
    paint();
  }
  // the commentary booth (engine/booth.py): the game on the board page, and what Sam and Riley say about it
  // It has its own quick loop, apart from the tournament's, and says only what is still about the game on the
  // board: a line about a move the game has left behind is skipped (the board page's Commentary settings apply here too).
  const LAG = { strict: [0, 1, 2], normal: [1, 2, 4], relaxed: [2, 4, 8] }, AGE = { strict: 5, normal: 9, relaxed: 18 };
  function prefs() { try { return JSON.parse(localStorage.getItem("tabula.settings.v3") || "{}"); } catch (e) { return {}; } }
  function tuneVoice() {
    const B = window.BoothVoice, p = prefs(); if (!B) return;
    const lag = LAG[p.boothLag] || LAG.normal;
    B.fresh = l => !!bgame && l.gid === bgame.gid && (bgame.ply || 0) - (l.ply || 0) <= lag[Math.min(2, l.pri || 0)];
    B.maxAge = AGE[p.boothLag] || 9; B.rate(p.boothRate || 1); B.volume((p.boothVolume ?? 100) / 100);
  }
  tuneVoice(); window.addEventListener("storage", tuneVoice);
  let bbusy = false;
  async function pollBooth() {
    if (bbusy) return; bbusy = true;
    try {
      const f = await fetch(`/api/booth?since=${Math.max(0, bseen)}`, { cache: "no-store" }).then(r => r.json()).catch(() => null);
      if (!f) return;
      const moved = !bgame || !f.game || bgame.gid !== f.game.gid || bgame.ply !== f.game.ply;
      bgame = f.game; bnow = f.now;
      const fresh = f.lines || [];
      if (bseen < 0) { blines = fresh.slice(-3); bseen = f.n; paintBooth(); return; }       // the first look: show, but do not read out the old ones
      const B = window.BoothVoice;
      if (moved && B) B.refresh();
      if (fresh.length) {
        bseen = f.n; blines = blines.concat(fresh.filter(l => !bgame || l.gid === bgame.gid)).slice(-4);
        if (B && B.enabled) fresh.forEach(l => B.say(l));
      }
      paintBooth();
      if (moved) paint();
    } finally { bbusy = false; }
  }
  function paintBooth() {
    const box = $("#tvBooth"); if (!box) return;
    box.hidden = !blines.length;
    box.innerHTML = blines.map((l, i) => `<p class="${l.who}${i < blines.length - 1 ? " old" : ""}"><b>${esc(l.who === "champ" ? (l.name || "The Champion") : l.who === "sam" ? "Sam" : "Riley")}</b><span>${esc(l.text)}</span></p>`).join("");
  }
  // the game the stage shows: your tournament game, or else the one the booth is following
  function liveSrc() {
    if (ev && live && !live.idle && live.event === ev.id && live.fen) return live;
    const g = bgame;
    if (g && g.fen && bnow - g.at < 900) {
      const nm = n => ({ name: n || "", rating: 0 });
      return { fen: g.fen, last: g.last || null, ply: g.ply || 0, white: nm(g.white), black: nm(g.black), clocks: { on: false }, turn: g.fen.split(" ")[1],
               over: g.over && g.over.result ? { result: g.over.result } : null, label: g.label || "Bot game", at: Date.now(), booth: true };
    }
    return null;
  }
  const P = id => ev.players.find(p => p.id === id);
  const label = p => (p ? (p.you ? (circuit && circuit.you ? circuit.you.name : "You") : (p.title ? p.title + " " : "") + p.name) : "");
  const nameHtml = p => p ? `${p.title && !p.you ? `<span class="t">${p.title}</span>` : ""}${esc(p.you ? (circuit && circuit.you ? circuit.you.name : "You") : p.name)}<span class="r">${p.start || p.rating}</span>` : "";

  // ---------------------------------------------------------------- the stage: your game
  function stageHtml() {
    const src = liveSrc();
    if (!ev) return src ? boardHtml(src) : `<div class="tv-idle"><b>Nothing on yet</b><span>Start a Watch game or a tournament in Tabula: Sam and Riley will call it.</span></div>`;
    if (ev.status === "done") return src && src.booth && !src.over ? boardHtml(src) : podium();
    if (src) return boardHtml(src);
    const next = nextText();
    return `<div class="tv-idle"><b>${esc(next.big)}</b><span>${esc(next.small)}</span></div>`;
  }
  function nextText() {
    if (ev.format === "arena") { const left = Math.max(0, ev.arena.end - Date.now()); return { big: `${Math.floor(left / 60000)}:${String(Math.floor(left / 1000) % 60).padStart(2, "0")}`, small: "left in the arena" }; }
    if (ev.format === "ko") return { big: koName(ev.ko.rounds.length - 1, Math.log2(ev.players.length)), small: "is under way" };
    return { big: `Round ${ev.rounds.length}`, small: `of ${ev.roundsTotal}` };
  }
  function boardHtml(src) {
    const live = src || liveSrc();
    const rows = live.fen.split(" ")[0].split("/");
    const flip = live.black && live.black.you;
    const last = live.last ? [live.last.slice(0, 2), live.last.slice(2, 4)] : [];
    let sq = "";
    for (let r = 0; r < 8; r++) {
      const rank = flip ? r : 7 - r, row = rows[7 - rank];
      const cells = []; for (const ch of row) { if (/\d/.test(ch)) for (let k = 0; k < +ch; k++) cells.push(null); else cells.push(ch); }
      for (let c = 0; c < 8; c++) {
        const file = flip ? 7 - c : c, p = cells[file], name = "abcdefgh"[file] + (rank + 1);
        const dark = (file + rank) % 2 === 0;
        sq += `<div class="sq ${dark ? "d" : "l"}${last.includes(name) ? " lm" : ""}">${p ? pieceSvg(p === p.toUpperCase() ? "w" : "b", p.toLowerCase()) : ""}</div>`;
      }
    }
    const clk = side => {
      if (!live.clocks || !live.clocks.on) return "";
      let ms = live.clocks[side];
      if (live.clocks.started && !live.over && live.turn === side) ms -= Date.now() - live.at;
      ms = Math.max(0, ms);
      const s = Math.ceil(ms / 1000);
      return `<b class="clk${live.turn === side && !live.over ? " run" : ""}${s < 30 ? " low" : ""}">${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}</b>`;
    };
    const who = (side, p) => `<div class="tv-who ${side}${live.turn === side && !live.over ? " move" : ""}"><span class="dot"></span><span class="n">${esc(p ? (p.you ? p.name : p.name) : "")}</span><span class="r">${p && p.rating ? p.rating : ""}</span>${clk(side)}</div>`;
    const top = flip ? ["w", live.white] : ["b", live.black], bot = flip ? ["b", live.black] : ["w", live.white];
    return `<div class="tv-game"><p class="tv-glabel">${esc(live.label || "")}${live.over ? ` · <b>${esc(live.over.result.replace("1/2-1/2", "½–½"))}</b>` : ` · move ${Math.floor(live.ply / 2) + 1}`}</p>
      ${who(...top)}<div class="tv-board">${sq}</div>${who(...bot)}</div>`;
  }
  function podium() {
    const order = ranking().slice(0, 3).map(r => P(r.id));
    const s = ev.summary || {};
    const pod = [order[1], order[0], order[2]].map((p, k) => p ? `<div class="pod p${[2, 1, 3][k]}${p.you ? " you" : ""}"><b>${nameHtml(p)}</b><i>${[2, 1, 3][k]}</i></div>` : "").join("");
    return `<div class="tv-final"><p class="k">Final</p><div class="tv-pod">${pod}</div>${s.place ? `<p class="you">${esc(circuit && circuit.you ? circuit.you.name : "You")}: ${s.place === 1 ? "winner" : ordinal(s.place) + " of " + s.of}</p>` : ""}</div>`;
  }
  const ordinal = n => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th");
  const koName = (r, total) => { const left = total - r; return left === 1 ? "Final" : left === 2 ? "Semifinals" : left === 3 ? "Quarterfinals" : `Round of ${2 ** left}`; };

  // ---------------------------------------------------------------- the panels
  function ranking() {
    if (ev.format === "swiss" || ev.format === "rr") return TC.standings(ev);
    if (ev.format === "arena") return ev.players.map(p => ({ id: p.id, pts: ev.arena.pts[p.id] || 0 })).sort((a, b) => b.pts - a.pts || P(b.id).start - P(a.id).start);
    const out = {};
    ev.ko.rounds.forEach((rd, r) => rd.forEach(m => { if (m.winner) out[m.winner === m.a ? m.b : m.a] = r; }));
    const champ = ev.status === "done" ? ev.ko.rounds[ev.ko.rounds.length - 1][0].winner : null;
    return ev.players.map(p => ({ id: p.id, r: p.id === champ ? 99 : out[p.id] ?? -1 })).sort((a, b) => b.r - a.r || P(b.id).start - P(a.id).start);
  }
  const res = g => {
    if (g.result) return `<b class="res">${g.forfeit ? (g.result === "1-0" ? "+ –" : "– +") : { "1-0": "1–0", "0-1": "0–1", "1/2-1/2": "½–½" }[g.result]}</b>`;
    if (g.you) return `<span class="res you">live</span>`;
    const f = Math.min(1, Math.max(0, (Date.now() - g.startAt) / Math.max(1, g.endsAt - g.startAt)));
    return `<span class="res go"><i></i>move ${Math.max(1, Math.round(f * (g.sim ? g.sim.plies : 60) / 2))}</span>`;
  };
  function pairings() {
    const rd = ev.rounds[ev.rounds.length - 1] || [];
    const sc = TC.scores({ ...ev, rounds: ev.rounds.slice(0, -1) });
    return `<h2>Pairings · round ${ev.rounds.length}</h2><table><tbody>` + rd.filter(g => !g.bye).slice(0, 18).map(g =>
      `<tr class="${g.you ? "me" : ""}"><td class="bd">${g.board}</td><td class="w">${nameHtml(P(g.w))}<em>${P2(sc[g.w] || 0)}</em></td><td class="c">${res(g)}</td><td class="b"><em>${P2(sc[g.b] || 0)}</em>${nameHtml(P(g.b))}</td></tr>`).join("") + "</tbody></table>";
  }
  function standings() {
    const rows = TC.standings(ev), rr = ev.format === "rr";
    return `<h2>Standings</h2><table class="st"><thead><tr><th>#</th><th></th><th>Pts</th>${rr ? "<th>SB</th>" : "<th>BH-C1</th><th>BH</th>"}<th>Perf</th></tr></thead><tbody>` +
      rows.slice(0, 16).map(r => `<tr class="${r.p.you ? "me" : ""}"><td>${r.rank}</td><td class="nm">${nameHtml(r.p)}</td><td class="pts">${P2(r.pts)}</td>${rr ? `<td>${fmt(r.sb)}</td>` : `<td>${fmt(r.bhc1)}</td><td>${fmt(r.bh)}</td>`}<td>${r.perf || ""}</td></tr>`).join("") + "</tbody></table>";
  }
  const fmt = x => (Number.isInteger(x) ? String(x) : (x * 2) % 1 === 0 ? P2(x) : x.toFixed(2));
  function cross() {
    const rows = TC.standings(ev), rank = Object.fromEntries(rows.map((r, i) => [r.id, i + 1]));
    const cell = (id, rd) => {
      const g = rd.find(x => x.w === id || x.b === id);
      if (!g) return "<td></td>";
      if (g.bye) return `<td class="c">${g.half ? "½" : g.zero ? "–" : "+"}</td>`;
      if (!g.result) return `<td class="c p">${rank[g.w === id ? g.b : g.w]}${g.w === id ? "w" : "b"}</td>`;
      const s = TC.PTS[g.result][g.w === id ? 0 : 1];
      return `<td class="c s${s * 2}">${rank[g.w === id ? g.b : g.w]}<i>${g.w === id ? "w" : "b"}</i>${s === 0.5 ? "½" : s}</td>`;
    };
    return `<h2>Crosstable</h2><table class="x"><thead><tr><th>#</th><th></th>${ev.rounds.map((_, k) => `<th>${k + 1}</th>`).join("")}<th>Pts</th></tr></thead><tbody>` +
      rows.slice(0, 16).map((r, i) => `<tr class="${r.p.you ? "me" : ""}"><td>${i + 1}</td><td class="nm">${nameHtml(r.p)}</td>${ev.rounds.map(rd => cell(r.id, rd)).join("")}<td class="pts">${P2(r.pts)}</td></tr>`).join("") + "</tbody></table>";
  }
  function bracket() {
    const total = Math.log2(ev.players.length);
    return `<h2>Bracket</h2><div class="br">` + ev.ko.rounds.map((rd, r) => `<div class="col"><h3>${koName(r, total)}</h3>${rd.map(m => {
      const st = TC.matchState(m, ev.ko.len);
      const ln = (id, k) => `<div class="${m.winner === id ? "w" : m.winner ? "l" : ""}">${nameHtml(P(id))}<b>${P2(st.score[k])}</b></div>`;
      return `<div class="m${m.you ? " me" : ""}">${ln(m.a, 0)}${ln(m.b, 1)}</div>`;
    }).join("")}</div>`).join("") + "</div>";
  }
  function arena() {
    const rows = ranking();
    return `<h2>Arena</h2><table class="st"><tbody>` + rows.slice(0, 16).map((r, i) => {
      const playing = ev.arena.games.some(g => !g.result && (g.w === r.id || g.b === r.id));
      return `<tr class="${P(r.id).you ? "me" : ""}"><td>${i + 1}</td><td class="nm">${nameHtml(P(r.id))}${playing ? ' <span class="pl"></span>' : ""}</td><td class="pts">${r.pts}</td></tr>`;
    }).join("") + "</tbody></table>";
  }

  function paint() {
    $("#tvClock").textContent = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    if (!ev) { const s = liveSrc(); $("#tvName").textContent = s ? "Commentary booth" : "Waiting for a game"; $("#tvMeta").textContent = s ? `${s.white.name} vs ${s.black.name}` : "Start a Watch game or a tournament in Tabula"; $("#tvLive").hidden = !(s && !s.over); $("#tvStage").innerHTML = stageHtml(); $("#tvPanel").innerHTML = ""; $("#tvTabs").innerHTML = ""; $("#tvLive").hidden = true; return; }
    $("#tvName").textContent = ev.name;
    const where = ev.status === "done" ? "Final" : ev.format === "ko" ? koName(ev.ko.rounds.length - 1, Math.log2(ev.players.length)) : ev.format === "arena" ? "Arena" : `Round ${ev.rounds.length} of ${ev.roundsTotal}`;
    $("#tvMeta").textContent = `${FORMAT[ev.format]} · ${ev.tc} · ${ev.players.length} players · ${where}`;
    { const s = liveSrc(); $("#tvLive").hidden = !(s && !s.over); }
    $("#tvStage").innerHTML = stageHtml();
    panels = ev.format === "ko" ? [["Bracket", bracket]] : ev.format === "arena" ? [["Leaderboard", arena]] : [["Pairings", pairings], ["Standings", standings], ["Crosstable", cross]];
    if (cur >= panels.length) cur = 0;
    $("#tvTabs").innerHTML = panels.map(([n], i) => `<button class="${i === cur ? "on" : ""}" data-i="${i}">${n}</button>`).join("");
    $("#tvPanel").innerHTML = panels[cur][1]();
  }
  function tick() {
    const t = Date.now();
    if (panels.length > 1 && t - turnAt > ROT && t > manual) { cur = (cur + 1) % panels.length; turnAt = t; paint(); }
    $("#tvProg").style.width = panels.length > 1 ? `${Math.min(100, (t - turnAt) / ROT * 100)}%` : "0";
  }
  $("#tvTabs").addEventListener("click", e => { const b = e.target.closest("[data-i]"); if (!b) return; cur = +b.dataset.i; turnAt = Date.now(); manual = Date.now() + 30000; paint(); });
  document.addEventListener("keydown", e => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") { cur = (cur + (e.key === "ArrowRight" ? 1 : panels.length - 1)) % Math.max(1, panels.length); turnAt = Date.now(); manual = Date.now() + 30000; paint(); }
    if (e.key.toLowerCase() === "f") { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => {}); }
  });
  poll(); setInterval(poll, 2000); setInterval(tick, 200);
  pollBooth(); setInterval(pollBooth, 900);
  setInterval(() => { if (live && !live.idle && live.clocks && live.clocks.started) $("#tvStage").innerHTML = stageHtml(); }, 500);
  // the commentators' voices: a browser only speaks after a click
  const vb = $("#tvVoice");
  if (vb) vb.addEventListener("click", () => {
    const B = window.BoothVoice; if (!B || !B.supported) { vb.textContent = "No voices on this device"; return; }
    if (B.enabled) { B.mute(); vb.textContent = "Commentary voices: off"; vb.classList.remove("on"); } else { B.unlock(); vb.textContent = "Commentary voices: on"; vb.classList.add("on"); }
  });
})();
