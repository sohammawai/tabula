/* The Variant lab. Chess variants that Tabula designed and balanced by playing them against themselves:
   other boards, fairy pieces, other ways to win. Each one comes with a bot to play (engine/fairy.py searches it),
   a self-play viewer, a guide to its pieces, and the numbers the balancing was judged by. "Design new variants"
   asks the lab (engine/variantlab.py) to make more on this computer. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const { esc } = T;
  const sheet = T.makeSheet("variantSheet", "Variant lab", "wide variants");
  let data = null, view = "list", cur = null, poll = 0;

  const api = (url, body, method, ms = 20000) => {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), ms);
    const opt = body === undefined ? { method: method || "GET" } : { method: method || "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
    return fetch(url, { ...opt, signal: ctl.signal })
      .then(r => r.text().then(t => {
        let j = null; try { j = JSON.parse(t); } catch (e) { /* not JSON */ }
        const stale = "this copy of the server does not have the Variant lab yet. Close serve.bat and start it again";
        if (r.status === 404 && (j === null || j.detail === "Not Found")) throw new Error(stale);
        if (j === null) throw new Error("the server answered with something unexpected (" + r.status + ")");
        if (!r.ok) throw new Error(j.error || j.detail || r.statusText);
        return j;
      }))
      .catch(e => { throw e && e.name === "AbortError" ? new Error("the server did not answer within " + Math.round(ms / 1000) + " seconds") : e; })
      .finally(() => clearTimeout(timer));
  };

  // ------------------------------------------------------------ pieces
  // a standard piece is drawn from the piece set; a fairy piece is drawn as the closest standard one with a small badge
  const BASE = { A: "B", C: "R", Z: "Q", H: "N", L: "N", E: "N", F: "B", D: "R", M: "K", Y: "B", U: "R", V: "B", G: "R" };
  const BADGE = { A: "A", C: "C", Z: "Z", H: "NR", L: "Ca", E: "Ze", F: "Fe", D: "Wa", M: "Gu", Y: "Al", U: "Da", V: "DH", G: "DK" };
  const HUE = { A: 275, C: 20, Z: 350, H: 200, L: 150, E: 100, F: 45, D: 60, M: 180, Y: 320, U: 240, V: 300, G: 10 };
  function glyph(color, letter, badge = true) {
    const L = letter.toUpperCase();
    if (!BASE[L]) return T.pieceSvg(color, L);
    return `<span class="vp fairy" style="--h:${HUE[L] || 0}">${T.pieceSvg(color, BASE[L])}${badge ? `<i>${BADGE[L]}</i>` : ""}</span>`;
  }
  const UNI = { K: "♚", Q: "♛", R: "♜", B: "♝", N: "♞", P: "♟" };

  function parse(spec) {
    return spec.setup.split("/").map(r => r.split(""));
  }
  function mini(spec) {
    const rows = parse(spec), w = spec.w;
    const cells = rows.map((r, ry) => r.map((ch, x) => {
      const dark = (x + (spec.h - 1 - ry)) % 2 === 0;
      if (ch === "#") return `<b class="m hole"></b>`;
      const up = ch === ch.toUpperCase() && ch !== ".";
      const t = ch.toUpperCase();
      return `<b class="m ${dark ? "d" : "l"}">${ch === "." ? "" : `<i class="${up ? "w" : "k"}">${UNI[t] || t}</i>`}</b>`;
    }).join("")).join("");
    return `<div class="vmini" style="--w:${w}">${cells}</div>`;
  }

  // ------------------------------------------------------------ the list
  const pct = x => (x == null ? "–" : Math.round(x) + "%");
  function card(v) {
    const st = v.stats || {};
    return `<article class="vcard" data-id="${esc(v.id)}">${mini(v)}
      <div class="vbody"><h3>${esc(v.name)}</h3><p>${esc(v.desc)}</p>
      <div class="vstats"><span title="How evenly matched the two sides were over ${st.games || "?"} self-play games">Balance <b>${v.balance != null ? Math.round(v.balance) : "–"}</b></span>
        <span title="Share of points White scored">White ${pct(st.white_pct)}</span><span title="Games drawn">Draws ${pct(st.draw_pct)}</span>
        <span title="Average length in plies">${st.avg_plies ? Math.round(st.avg_plies / 2) + " moves" : ""}</span>
        <span title="How often a deeper search beat a shallow one: 50 would mean luck decides">Skill ${st.skill != null ? Math.round(st.skill) + "%" : "–"}</span></div>
      <div class="vact"><button class="btn small primary" data-play="${esc(v.id)}">Play</button><button class="btn small" data-watch="${esc(v.id)}">Watch it play itself</button>
        ${v.source === "yours" ? `<button class="btn small ghost" data-del="${esc(v.id)}" title="Remove this variant">Remove</button>` : ""}</div></div></article>`;
  }
  function designHtml() {
    return `<section class="vdesign"><div class="vd-head"><div><h3>Design new variants</h3>
      <p>Tabula invents boards, armies and rules, plays each one against itself and keeps the ones that come out fair. It takes a couple of minutes for each one and uses part of the processor.</p></div></div>
      <div class="vd-row"><label>How many<select id="vdCount"><option>1</option><option selected>3</option><option>6</option></select></label>
        <label>Thoroughness<select id="vdQ"><option value="quick">Quick (about 100 games each)</option><option value="standard" selected>Standard (about 300)</option><option value="deep">Deep (about 800)</option></select></label>
        <label>Way to win<select id="vdKind"><option value="">Any</option><option value="mate">Checkmate</option><option value="hill">King of the hill</option><option value="race">Race to the far rank</option><option value="checks">Three checks</option><option value="regicide">Capture the king</option><option value="extinct">Lose your best piece</option><option value="giveaway">Give everything away</option></select></label>
        <button class="btn primary" id="vdGo">Design</button></div>
      <div class="vd-prog" id="vdProg" hidden></div></section>`;
  }
  async function loadList() {
    data = await api("/api/variants");
  }
  function paintList() {
    view = "list";
    const vs = ((data && data.variants) || []).filter(v => v && v.setup);
    sheet.title.textContent = "Variant lab";
    sheet.body.innerHTML = `<p class="tip">Every variant here was balanced by self-play, then handed over with a bot to play. Pieces that are not in ordinary chess are drawn as a piece with a small badge; open a variant to see how each one moves.</p>
      ${T.S.playOn !== false && T.playPage ? `<p class="tip vl-play">Looking for Crazyhouse, Atomic, Duck Chess or another variant people know? <button class="btn small" id="vlPlay">Open the Play page</button></p>` : ""}${designHtml()}<div class="vgrid">${vs.map(card).join("") || `<p class="tip">Nothing yet. Design some above.</p>`}</div>`;
    pollStatus();
  }
  async function pollStatus() {
    clearTimeout(poll);
    if (view !== "list" || sheet.wrap.hidden) return;
    let st = {};
    try { st = await api("/api/variants/design/status"); } catch (e) { return; }
    const box = document.getElementById("vdProg"), go = document.getElementById("vdGo");
    if (!box) return;
    if (st.running) {
      box.hidden = false; if (go) go.disabled = true;
      const lines = (st.log || []).slice(-5).map(l => `<li>${esc(l.trim())}</li>`).join("");
      box.innerHTML = `<b>${esc(st.phase || "working")}</b> · ${st.made || 0} of ${st.count || "?"} kept <button class="btn small ghost" id="vdStop">Stop</button><ul>${lines}</ul>`;
      poll = setTimeout(pollStatus, 1800);
    } else {
      if (go) go.disabled = false;
      if (st.done && !box.dataset.shown) { box.dataset.shown = "1"; box.hidden = false; box.innerHTML = `<b>Finished</b> · ${st.made || 0} variant${st.made === 1 ? "" : "s"} kept out of ${st.tried || 0} tried.`; refreshList(); }
    }
  }
  async function refreshList() { await loadList(); if (view === "list") { const keep = document.getElementById("vdProg"); const html = keep && keep.innerHTML, hid = keep && keep.hidden; paintList(); const b = document.getElementById("vdProg"); if (b && html) { b.innerHTML = html; b.hidden = hid; b.dataset.shown = "1"; } } }

  // ------------------------------------------------------------ the piece guide
  function guideHtml(spec) {
    const letters = [...new Set(spec.setup.split("").filter(c => /[A-Za-z]/.test(c)).map(c => c.toUpperCase()))].sort((a, b) => "PNBRQKACZHLEFDMYUVG".indexOf(a) - "PNBRQKACZHLEFDMYUVG".indexOf(b));
    return `<div class="vguide">${letters.map(L => {
      const p = ((data && data.pieces) || {})[L]; if (!p) return "";
      const win = spec.win || {}, royal = L === "K" && !win.giveaway;
      return `<div class="vg"><div class="vgt">${glyph("w", L)}<div><b>${esc(p.name)}</b><span>${esc(L === "M" && win.giveaway ? "Steps like a king; here it is an ordinary piece" : p.blurb)}</span></div></div>${diagram(p)}</div>`;
    }).join("")}</div>`;
  }
  function diagram(p) {
    if (p.pawn) return "";
    const R = 4, n = 2 * R + 1;
    const cells = {};
    for (const [dx, dy] of p.leaps) if (Math.abs(dx) <= R && Math.abs(dy) <= R) cells[dx + "," + dy] = "leap";
    for (const [dx, dy] of p.rides) { for (let k = 1; k <= R; k++) { const x = dx * k, y = dy * k; if (Math.abs(x) <= R && Math.abs(y) <= R) cells[x + "," + y] = cells[x + "," + y] || "ride"; } }
    let out = "";
    for (let y = R; y >= -R; y--) for (let x = -R; x <= R; x++) out += `<i class="${x === 0 && y === 0 ? "me" : cells[x + "," + y] || ""}${(x + y + 2 * R) % 2 ? " a" : ""}"></i>`;
    return `<div class="vdiag" style="--n:${n}">${out}</div>`;
  }
  function resultText(r) {
    if (r.winner == null) return `Draw (${r.why})`;
    const who = r.winner === 0 ? "White" : "Black";
    return `${who} wins: ${r.why}`;
  }
  // ------------------------------------------------------------ events
  sheet.body.addEventListener("click", async e => {
    const t = e.target;
    const pl = t.closest("[data-play]"), wa = t.closest("[data-watch]"), del = t.closest("[data-del]");
    if (pl) return startGame(pl.dataset.play);
    if (wa) return startWatch(wa.dataset.watch);
    if (del) {
      T.confirm("Remove this variant?", "Its rules and its test results are deleted from this computer.", "Remove", async () => {
        try { await api("/api/variants/" + encodeURIComponent(del.dataset.del), undefined, "DELETE"); } catch (er) { T.toast(er.message); }
        await refreshList();
      });
      return;
    }
    if (t.closest("#vdGo")) {
      const kind = document.getElementById("vdKind").value;
      try { await api("/api/variants/design", { count: +document.getElementById("vdCount").value, quality: document.getElementById("vdQ").value, kinds: kind ? [kind] : [] }); } catch (er) { T.toast(er.message, 2600); return; }
      const box = document.getElementById("vdProg"); if (box) delete box.dataset.shown;
      pollStatus(); return;
    }
    if (t.closest("#vlPlay")) { T.playPage(); return; }
    if (t.closest("#vdStop")) { api("/api/variants/design/stop", {}); return; }
  });

  async function open() {
    sheet.open();
    sheet.body.innerHTML = `<p class="tip">Loading…</p>`;
    try { await loadList(); } catch (e) { sheet.body.innerHTML = `<p class="tip">The lab is not available: ${esc(e.message)}.</p>`; return; }
    try { paintList(); } catch (e) { console.error("variant lab", e); sheet.body.innerHTML = `<p class="tip">The lab could not draw its list: ${esc(e.message || String(e))}.</p>`; }
  }
  new MutationObserver(() => { if (sheet.wrap.hidden) { if (window.TabulaVB) window.TabulaVB.stop(); clearTimeout(poll); } else if (view === "list") pollStatus(); }).observe(sheet.wrap, { attributes: true, attributeFilter: ["hidden"] });
  // the game screen lives in variantboard.js
  const VB = () => window.TabulaVB;
  const find = id => ((data && data.variants) || []).find(v => v.id === id);
  async function startGame(id) { const spec = find(id); if (!spec || !VB()) return T.toast("The variant board did not load. Reload the page."); view = "game"; await VB().play(spec); }
  async function startWatch(id) { const spec = find(id); if (!spec || !VB()) return T.toast("The variant board did not load. Reload the page."); view = "game"; await VB().watch(spec); }
  async function backToList() { view = "list"; if (VB()) VB().stop(); sheet.title.textContent = "Variant lab"; await loadList(); paintList(); }
  window.TabulaVariants = { api, glyph, sheet, guideHtml, resultText, pct, back: backToList, pieces: () => (data && data.pieces) || {}, specs: () => (data && data.variants) || [], BASE };
  T.hub.add({ order: 58, title: "Variant lab", desc: "New chess: fairy pieces, odd boards, other ways to win. Balanced by self-play.", open,
    icon: '<svg viewBox="0 0 24 24"><path d="M5 4h6v6H5zM13 14h6v6h-6zM13 4h6v6M5 14h6v6"/></svg>' });
})();
