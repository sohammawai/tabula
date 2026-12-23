/* Import games (Menu): your games from chess.com and Lichess, by username. engine/importer.py fetches them from the
   two sites' public APIs; they then feed Shadow (your openings and habits from hundreds of games), Nemesis (it studies
   them for your recurring mistakes) and Progress (results, colours, speeds and openings next to your Tabula games).
   Each of the three has its own switch here. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const S = T.S, esc = T.esc;
  const sheet = T.makeSheet("onlineImportSheet", "Get your online games", "imp");
  const SPEEDS = [["bullet", "Bullet"], ["blitz", "Blitz"], ["rapid", "Rapid"], ["classical", "Classical"], ["daily", "Daily"]];
  const COUNTS = [100, 300, 1000, 2000];
  const SITE = { "chess.com": "chess.com", lichess: "Lichess" };
  let data = null, form = null, poll = 0;

  const api = (url, body, method) => fetch(url, body === undefined ? { method: method || "GET" } : { method: method || "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    .then(r => r.json().then(j => { if (!r.ok) throw new Error(j.error || j.detail || r.statusText); return j; }));
  const myHistory = () => T.loadHist().filter(g => g.kind !== "watch" && g.human && g.result && g.result !== "*" && (g.moves || []).length >= 16);

  async function load() {
    try { data = await api("/api/import"); } catch (e) { data = { error: e.message }; }
    if (!form && data.settings) form = { chesscom: data.settings.chesscom || "", lichess: data.settings.lichess || "", limit: data.settings.limit || 300, speeds: (data.settings.speeds || []).slice() };
    form = form || { chesscom: "", lichess: "", limit: 300, speeds: ["bullet", "blitz", "rapid", "classical"] };
  }
  function siteCard(src, s) {
    const tot = s.w + s.d + s.l, sp = Object.entries(s.speeds || {}).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} ${k}`).join(", ");
    return `<div class="imp-site"><div><b>${esc(SITE[src])}</b><span>${s.games} game${s.games === 1 ? "" : "s"}${s.from ? ` · ${esc(s.from)} to ${esc(s.to)}` : ""}</span>` +
      `<span>You scored ${tot ? Math.round(100 * (s.w + s.d / 2) / tot) : 0}% (${s.w} won, ${s.d} drawn, ${s.l} lost)${s.rating ? ` · rated ${s.rating} lately` : ""}</span>` +
      `<span class="muted">${esc(sp)}</span></div><button class="btn small ghost" data-rm="${src}">Remove</button></div>`;
  }
  function paint() {
    if (!data) { sheet.body.innerHTML = `<p class="tip">Loading…</p>`; return; }
    if (data.error) { sheet.body.innerHTML = `<p class="tip">Import is not available: ${esc(data.error)}.${/owner/.test(data.error) ? "" : " If serve.bat was running before this update, close it and start it again."}</p>`; return; }
    const st = data.status || {}, sum = data.summary || {}, set = data.settings || {}, busy = st.busy;
    const prog = busy ? `<div class="imp-prog"><i><em style="width:${st.total ? Math.min(100, 100 * st.done / st.total) : 8}%"></em></i><span>${st.stage === "starting" ? "Starting…" : `Fetching from ${esc(SITE[st.stage] || st.stage)}: ${st.done} game${st.done === 1 ? "" : "s"}`}</span></div>` : "";
    const notes = !busy && st.notes && st.notes.length ? `<p class="imp-notes">${st.notes.map(esc).join(" · ")}</p>` : "";
    let html = `<section class="imp-form">
        <label><span>chess.com username</span><input type="text" data-f="chesscom" value="${esc(form.chesscom)}" placeholder="for example hikaru" autocomplete="off" spellcheck="false" ${busy ? "disabled" : ""}></label>
        <label><span>Lichess username</span><input type="text" data-f="lichess" value="${esc(form.lichess)}" placeholder="for example DrNykterstein" autocomplete="off" spellcheck="false" ${busy ? "disabled" : ""}></label>
        <div class="imp-row"><span>How many, from each</span><div class="chips">${COUNTS.map(n => `<button data-n="${n}" class="${+form.limit === n ? "on" : ""}" ${busy ? "disabled" : ""}>${n}</button>`).join("")}</div></div>
        <div class="imp-row"><span>Speeds</span><div class="chips">${SPEEDS.map(([k, l]) => `<button data-sp="${k}" class="${form.speeds.includes(k) ? "on" : ""}" aria-pressed="${form.speeds.includes(k)}" ${busy ? "disabled" : ""}>${l}</button>`).join("")}</div></div>
        <div class="imp-acts">${busy ? `<span class="muted">Importing…</span>` : `<button class="btn primary" data-a="go" ${form.chesscom.trim() || form.lichess.trim() ? "" : "disabled"}>Import games</button>`}
          <span class="muted">The newest games first. Importing a site again replaces its games.</span></div>${prog}${notes}</section>`;
    const sites = Object.keys(sum);
    if (sites.length) {
      html += `<div class="glabel">Imported</div><div class="imp-sites">${sites.map(k => siteCard(k, sum[k])).join("")}</div>`;
      html += `<div class="glabel">Use them in</div><div class="imp-use">
        ${use("shadow", "Shadow", "Your openings and habits from all of them. Rebuild Shadow to take them in.", set.shadow !== false, `<button class="btn small" data-a="shadow">Rebuild Shadow</button>`)}
        ${use("nemesis", "Nemesis", "It studies them for the mistakes you keep making.", set.nemesis !== false, `<button class="btn small" data-a="nemesis">Study them</button>`)}
        ${use("progress", "Progress", "Results, colours, speeds and openings, next to your games here.", S.impProgress !== false, `<button class="btn small" data-a="progress">Open Progress</button>`)}
      </div>`;
    } else if (!busy) html += `<p class="tip">Nothing imported yet. Your games stay on this computer: they are read from the sites' public pages, and nothing is sent anywhere.</p>`;
    if (set.last) html += `<p class="tip">Last imported ${esc(set.last)}.</p>`;
    sheet.body.innerHTML = html;
  }
  const use = (k, title, text, on, act) => `<div class="imp-u"><label class="tog"><span>${esc(title)}</span><input type="checkbox" data-use="${k}" ${on ? "checked" : ""}><i></i></label><p>${esc(text)}</p>${on ? act : ""}</div>`;

  async function watch() {
    clearTimeout(poll);
    try { const r = await api("/api/import/status"); data.status = r.status; data.summary = r.summary; } catch (e) { /* try again */ }
    if (data.status && data.status.busy) poll = setTimeout(watch, 700);
    else { await load(); T.emit("imported"); }
    if (!sheet.wrap.hidden) paint();
  }
  sheet.body.addEventListener("input", e => { const f = e.target.dataset.f; if (f) { form[f] = e.target.value; const go = sheet.body.querySelector('[data-a="go"]'); if (go) go.disabled = !(form.chesscom.trim() || form.lichess.trim()); } });
  sheet.body.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.dataset.f) { const go = sheet.body.querySelector('[data-a="go"]'); if (go && !go.disabled) go.click(); } });
  sheet.body.addEventListener("change", async e => {
    const k = e.target.dataset.use; if (!k) return;
    if (k === "progress") { S.impProgress = e.target.checked; T.save(); }
    else { try { data.settings = await api("/api/import/use", { [k]: e.target.checked }); } catch (er) { T.toast(er.message); } }
    paint();
  });
  sheet.body.addEventListener("click", async e => {
    const b = e.target.closest("button"); if (!b || b.disabled) return;
    if (b.dataset.n) { form.limit = +b.dataset.n; return paint(); }
    if (b.dataset.sp) { const k = b.dataset.sp, i = form.speeds.indexOf(k); if (i >= 0 && form.speeds.length > 1) form.speeds.splice(i, 1); else if (i < 0) form.speeds.push(k); return paint(); }
    if (b.dataset.rm) {
      const site = b.dataset.rm;
      T.confirm(`Remove your ${SITE[site]} games?`, "Shadow, Nemesis and Progress leave them out the next time they study your games. You can get them again at any time.", "Remove", async () => {
        try {
          const r = await api("/api/import/" + encodeURIComponent(site), undefined, "DELETE"); data.summary = r.summary;
          T.toast(`Removed ${r.removed} game${r.removed === 1 ? "" : "s"}`); T.emit("imported");
        } catch (er) { T.toast(er.message); }
        paint();
      });
      return;
    }
    const a = b.dataset.a;
    if (a === "go") {
      try { data.status = await api("/api/import/start", { chesscom: form.chesscom.trim(), lichess: form.lichess.trim(), limit: +form.limit, speeds: form.speeds }); paint(); watch(); }
      catch (er) { T.toast(er.message, 2600); }
    } else if (a === "shadow") {
      try { await api("/api/shadow/build", { games: myHistory(), limit: 300 }); T.toast("Shadow is rebuilding with your imported games (Play, Shadow shows how it goes)", 2800); } catch (er) { T.toast(er.message); }
    } else if (a === "nemesis") {
      try { await api("/api/nemesis/study", { games: myHistory(), depth: "quick" }); T.toast("Nemesis is studying them (Play, Nemesis shows how it goes)", 2800); } catch (er) { T.toast(er.message); }
    } else if (a === "progress") {
      sheet.close(); const p = T.hub.list().find(t => t.title === "Progress"); if (p) p.open();
    }
  });
  async function open() { sheet.open(); paint(); await load(); paint(); if (data.status && data.status.busy) watch(); }
  T.hub.add({ order: 23, title: "Import games", desc: "Your chess.com and Lichess games, for Shadow, Nemesis and Progress", open,
    icon: '<svg viewBox="0 0 24 24"><path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 17v3h16v-3"/></svg>' });
  T.importer = { open };
})();
