/* Why this move. For the move that led to the position on the board: one plain sentence on what it
   does (from Stockfish's lines), what else is true about it, the line the engine expects, and what
   Tabula's network saw before any search: its favourite moves and a heat map on the board. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const { $, esc } = T;
  const cache = new Map();
  let open = null;            // { key, k, data, loading, heat }
  let heatOn = T.S.whyHeat !== false, again = 0;
  const set = html => { if (card._h !== html) { card._h = html; card.innerHTML = html; } };

  const row = $(".threatrow");
  const btn = document.createElement("button");
  btn.className = "chip why"; btn.id = "whyBtn"; btn.hidden = true; btn.title = "Why this move? (Y)";
  btn.textContent = "Why this move?";
  row.appendChild(btn);

  const card = document.createElement("div");
  card.className = "whycard"; card.id = "whyCard"; card.hidden = true;
  $('.tab[data-tab="game"] .statuscard').after(card);

  const heat = document.createElement("div");
  heat.className = "heat"; heat.id = "heatLayer"; heat.setAttribute("aria-hidden", "true");
  $("#ripples").after(heat);

  const moveAt = () => { const st = T.state(), k = T.livePly() - 1; return k >= 0 && st.hist[k] ? { k, mv: st.hist[k], st } : null; };
  const keyOf = (st, k) => st.startFen + "|" + st.hist.slice(0, k + 1).map(T.uciOf).join(" ");
  const tagOf = k => { const c = T.clsOf(k); return c ? c.cls : ""; };          // the label on the board; the words follow it

  // quiet: the label changed while the card was open (the analysis went deeper): new words, without closing the old ones
  async function ask(quiet) {
    const m = moveAt(); if (!m) return;
    const { k, mv, st } = m, key = keyOf(st, k), tag = tagOf(k), ck = key + "|" + tag;
    if (quiet !== true && open && open.key === key && !open.loading) { close(); return; }
    const old = quiet === true && open ? open : null;
    open = { key, k, tag, data: cache.get(ck) || (old && old.data) || null, loading: !cache.has(ck) && !(old && old.data) };
    paint(); if (!old) T.showTab("game");
    if (cache.has(ck)) return;
    const mine = open;
    let data = null;
    try {
      const r = await fetch("/api/explain", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fen: st.startFen, moves: st.hist.slice(0, k).map(T.uciOf), move: T.uciOf(mv), seconds: +T.S.whySecs || 0.45, known: T.knownOf(k) }) });
      data = r.ok ? await r.json() : { error: r.status === 404 ? "This needs the newer server. Restart serve.bat." : "The server could not explain this move." };
    } catch (e) { data = { error: "The server is not answering." }; }
    if (data && !data.error) data.tag = tag;
    if (data && data.why) { if (cache.size > 300) cache.clear(); cache.set(ck, data); }
    if (open !== mine) return;
    if (data && data.error && old) return;                    // (the words from before stay)
    open.data = data; open.loading = false;
    paint();
  }
  function close() { open = null; paint(); }

  function netText(net, mv, color) {
    if (!net) return "";
    const side = color === "w" ? "White" : "Black", p = net.played;
    const ord = n => n + (n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th");
    const first = !p ? "" : p.rank === 1 ? `This was the network's first instinct: ${p.p}% of its attention before any search.`
      : p.p >= 5 ? `The network's first instinct was ${net.top[0].san}. This move was its ${ord(p.rank)} choice of ${net.moves}, with ${p.p}%.`
      : `The network barely looked at this move at first (${p.p}%, its ${ord(p.rank)} choice of ${net.moves}). It was found by search, not instinct.`;
    return `${first} It rated the position ${net.win}% for ${side}.`;
  }
  function paint() {
    const m = moveAt();
    btn.hidden = !m || !!(m.st.drill) || m.st.reviewing;
    btn.classList.toggle("on", !!open);
    card.hidden = !open;
    if (!open) { set(""); heat.innerHTML = ""; return; }
    const st = T.state(), mv = st.hist[open.k];
    if (!mv) { open = null; card.hidden = true; heat.innerHTML = ""; return; }
    const num = `${T.moveNo(open.k)}${mv.color === "w" ? "." : "…"}`;
    const head = (tag) => `<div class="why-head">${tag}<b>${num} ${esc(mv.san)}</b><span>${esc(T.playerName(mv.color))}</span>` +
      `<button class="btn icon ghost small" data-why="close" aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>`;
    if (open.loading) { set(head("") + '<p class="why-main loading">Looking at the move…</p>'); heat.innerHTML = ""; return; }
    const d = open.data || {};
    if (d.error) { set(head("") + `<p class="why-main">${esc(d.error)}</p>`); heat.innerHTML = ""; return; }
    const w = d.why, v = T.CLS[d.tag] || (w ? T.CLS[w.verdict] : null);          // the label on the board, else Stockfish's own
    let html = head(v ? `<span class="vd" style="background:${v.color}">${v.label}</span>` : "");
    if (w) {
      html += `<p class="why-main">${esc(w.headline)}</p>`;
      if (w.also && w.also.length) html += `<ul class="why-also">${w.also.map(a => `<li>${esc(a)}</li>`).join("")}</ul>`;
      if (w.line && w.line.length > 1) html += `<div class="why-line"><span>The engine expects</span>${esc(w.line.join(" "))}</div>`;
      if (w.best) html += `<div class="why-cmp"><div><b>${w.win}%</b><span>after ${esc(w.san)}</span></div><div><b>${w.best.win}%</b><span>after ${esc(w.best.san)}</span></div></div>`;
    } else if (d.note) html += `<p class="why-main">${esc(d.note)}</p>`;
    if (d.net) {
      const top = d.net.top.slice(0, 4), max = Math.max(...top.map(t => t.p), 1);
      html += `<div class="why-net"><div class="why-nethead"><span class="glabel">What Tabula's network saw</span>` +
        `<label class="mini-tog"><input type="checkbox" data-why="heat" ${heatOn ? "checked" : ""}><span>Show on board</span></label></div>` +
        `<div class="polbars">${top.map(t => `<div class="polbar${t.uci === d.uci ? " me" : ""}"><b>${esc(t.san)}</b><i><em style="width:${(100 * t.p / max).toFixed(1)}%"></em></i><span>${t.p}%</span></div>`).join("")}</div>` +
        `<p class="tip">${esc(netText(d.net, mv, mv.color))}</p></div>`;
    }
    html += `<p class="why-foot">${w ? `The reasons are read off ${esc(d.engine || "Stockfish")}'s lines. ` : ""}${d.net ? "The bars are the network's policy before any search." : ""}</p>`;
    set(html);
    paintHeat();
  }
  function paintHeat() {
    const d = open && open.data;
    if (!d || !d.net || !heatOn || card.offsetParent === null) { heat.innerHTML = ""; return; }      // only while the card is on screen
    const flip = T.state().orient === "b";
    heat.innerHTML = Object.entries(d.net.heat).map(([sq, v]) => {
      const f = "abcdefgh".indexOf(sq[0]), r = +sq[1];
      const c = flip ? 7 - f : f, rw = flip ? r - 1 : 8 - r;
      return `<i style="left:${c * 12.5}%;top:${rw * 12.5}%;opacity:${(0.18 + 0.62 * v).toFixed(2)}"></i>`;
    }).join("");
  }

  btn.onclick = () => ask();
  card.onclick = e => {
    const t = e.target.closest("[data-why]"); if (!t) return;
    if (t.dataset.why === "close") close();
  };
  card.onchange = e => { if (e.target.dataset.why === "heat") { heatOn = e.target.checked; paintHeat(); } };
  document.addEventListener("keydown", e => {
    if (e.target.closest("input, textarea, select") || e.ctrlKey || e.metaKey || e.altKey) return;
    if (T.actionFor(e.key) === "why" && !btn.hidden && [...document.querySelectorAll(".sheet-wrap")].every(w => w.hidden)) ask();
  });
  // the analysis changed its mind about the move while the card is open: the card follows
  const stale = () => open && !open.loading && tagOf(open.k) !== open.tag;
  function follow() { if (stale()) { clearTimeout(again); again = setTimeout(() => { if (stale()) ask(true); }, 700); } }
  T.on("feedback", follow);
  // the card follows the board: stepping to another move closes it; flipping the board redraws the heat
  T.on("render", () => {
    const m = moveAt();
    if (open && (!m || keyOf(m.st, m.k) !== open.key)) open = null;
    paint(); follow();
  });
  $("#tabs").addEventListener("click", () => setTimeout(paintHeat, 0));
  T.why = { ask, close, state: () => open };
})();
