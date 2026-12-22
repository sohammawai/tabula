/* Deep analysis (Settings, Analysis; the command bar; the button in the comparison panel). One switch that gives the
   analysis board's Stockfish the whole computer: app.js pauses what its switches say (the comparison engines, Maia,
   the look back, the decorative effects) and asks the server for every core and a bigger hash table
   (server.py deep_plan). This file draws the speed meter, keeps the server's "deep" flag alive while it lasts (the
   server forgets it after 45 seconds, so a closed page never leaves background work waiting), and puts the
   page in its calm state. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T || !T.setDeep) return;
  const S = T.S, $ = T.$, esc = T.esc;

  // ------------------------------------------------------------ the button in the comparison panel
  const cmp = $("#comparePanel");
  const btn = document.createElement("button");
  btn.id = "deepBtn"; btn.className = "chip deepbtn"; btn.type = "button";
  btn.title = "Pauses the comparison engines, Maia and the decorations, and gives Stockfish every core (Settings, Analysis)";
  btn.textContent = "Deep analysis: Stockfish, every core";
  btn.onclick = () => T.setDeep(!S.deep);
  const bm = $("#brillMaxBtn");
  if (bm && bm.parentNode) bm.parentNode.insertBefore(btn, bm.nextSibling); else if (cmp) cmp.appendChild(btn);

  // ------------------------------------------------------------ the meter
  const panel = document.createElement("section");
  panel.id = "deepPanel"; panel.className = "deep-panel"; panel.hidden = true; panel.setAttribute("aria-label", "Deep analysis");
  panel.innerHTML = `
    <div class="deep-head"><strong>Deep analysis</strong><button class="chip deep-off" type="button">Turn off</button></div>
    <p class="deep-what" role="status"></p>
    <div class="deep-now"><b class="deep-nps">–</b><span>positions a second</span></div>
    <svg class="deep-spark" viewBox="0 0 300 48" preserveAspectRatio="none" aria-hidden="true">
      <path class="deep-area" d=""/><path class="deep-line" d=""/><line class="deep-avg" x1="0" x2="300" y1="48" y2="48"/></svg>
    <dl class="deep-stats">
      <div><dt>Average</dt><dd class="d-avg">–</dd></div>
      <div><dt>Best</dt><dd class="d-peak">–</dd></div>
      <div><dt>Depth</dt><dd class="d-depth">–</dd></div>
      <div><dt>Positions</dt><dd class="d-nodes">–</dd></div>
      <div><dt class="d-hash-t">Hash used</dt><dd class="d-hash">–</dd></div>
      <div><dt>Threads</dt><dd class="d-threads">–</dd></div>
    </dl>
    <p class="deep-note" hidden></p>`;
  if (cmp && cmp.parentNode) cmp.parentNode.insertBefore(panel, cmp.nextSibling); else document.body.appendChild(panel);
  const q = c => panel.querySelector(c);
  q(".deep-off").onclick = () => T.setDeep(false);

  const fmt = n => (n >= 1e9 ? (n / 1e9).toFixed(2) + "B" : n >= 1e6 ? (n / 1e6).toFixed(n >= 1e8 ? 0 : 2) + "M" : n >= 1e3 ? Math.round(n / 1e3) + "k" : String(Math.round(n || 0)));
  const gb = mb => (mb >= 1024 ? (mb / 1024).toFixed(mb % 1024 ? 1 : 0) + " GB" : mb + " MB");

  // samples: [ms since the meter started, positions a second]; best and the session's average across positions
  let samples = [], peak = 0, sum = 0, count = 0, t0 = performance.now(), last = null, server = null, dirty = false;
  function reset() { samples = []; peak = 0; sum = 0; count = 0; t0 = performance.now(); last = null; dirty = true; }
  T.on("anaInfo", m => {
    if (!T.deepActive()) return;
    last = m;
    if (m.nps > 0 && m.time >= 0.3) {             // (the first few hundred milliseconds are still warming up)
      samples.push([performance.now() - t0, m.nps]);
      if (samples.length > 120) samples.shift();
      peak = Math.max(peak, m.nps); sum += m.nps; count++;
    }
    dirty = true;
  });

  function spark() {
    const line = q(".deep-line"), area = q(".deep-area"), avgL = q(".deep-avg");
    if (samples.length < 2) { line.setAttribute("d", ""); area.setAttribute("d", ""); avgL.style.display = "none"; return; }
    const top = Math.max(peak, 1) * 1.08, n = samples.length;
    const pts = samples.map(([, v], i) => [(i / (n - 1)) * 300, 46 - (v / top) * 42]);
    const d = pts.map(([x, y], i) => (i ? "L" : "M") + x.toFixed(1) + " " + y.toFixed(1)).join(" ");
    line.setAttribute("d", d);
    area.setAttribute("d", d + " L300 48 L0 48 Z");
    const y = 46 - ((sum / Math.max(1, count)) / top) * 42;
    avgL.setAttribute("y1", y.toFixed(1)); avgL.setAttribute("y2", y.toFixed(1)); avgL.style.display = "";
  }

  function paint() {
    const show = T.deepActive() && S.deepMeter !== false;
    panel.hidden = !show;
    const on = !!S.deep;
    btn.classList.toggle("on", on); btn.setAttribute("aria-pressed", String(on));
    btn.textContent = on ? "Deep analysis is on (turn off)" : "Deep analysis: Stockfish, every core";
    if (!show || !dirty) return;
    dirty = false;
    const m = last || {};
    q(".deep-nps").textContent = m.nps ? fmt(m.nps) : "–";
    q(".d-avg").textContent = count ? fmt(sum / count) : "–";
    q(".d-peak").textContent = peak ? fmt(peak) : "–";
    q(".d-depth").textContent = m.depth ? `${m.depth}${m.seldepth ? "/" + m.seldepth : ""}` : "–";
    q(".d-nodes").textContent = m.nodes ? fmt(m.nodes) : "–";
    q(".d-hash").textContent = m.hashfull != null ? Math.round(m.hashfull / 10) + "%" : "–";
    const th = m.threads || (server && server.threads), hm = m.hash_mb || (server && server.hash_mb);
    q(".d-threads").textContent = th ? String(th) : "–";
    q(".d-hash-t").textContent = hm ? `Hash used (${gb(hm)})` : "Hash used";
    const paused = [S.deepCompare !== false && "comparison", S.deepMaia !== false && "Maia", S.deepLook !== false && "look back", S.deepFx !== false && "effects"].filter(Boolean);
    q(".deep-what").textContent = paused.length ? "Paused: " + paused.join(", ") : "Nothing else paused";
    const note = q(".deep-note");
    const sfOk = T.status && T.status().sf;
    const msg = S.engine !== "stockfish" ? "The analysis engine is not Stockfish now (Settings, Engine), so the extra cores and hash do not apply. Everything else still pauses."
      : sfOk === false ? "Stockfish is not available on this computer." : "";
    note.hidden = !msg; note.textContent = msg;
    spark();
  }

  // ------------------------------------------------------------ the server's flag, and the calm page
  let wasActive = false, wasCalm = false, pingAt = 0;
  const post = on => fetch("/api/deep", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ on, threads: S.deepThreads === "all-1" ? "all-1" : "all", hash: String(S.deepHash || "auto") }) })
    .then(r => r.json()).then(j => { server = j; dirty = true; }).catch(() => {});
  function tick() {
    const active = T.deepActive();
    if (active !== wasActive) { wasActive = active; reset(); post(active); pingAt = performance.now(); }
    else if (active && performance.now() - pingAt > 15000) { pingAt = performance.now(); post(true); }
    const calm = T.deepPart("deepFx");
    document.body.classList.toggle("deep-calm", calm);
    if (calm !== wasCalm) { wasCalm = calm; T.emit("settings", "deepCalm"); }     // (thinking.js and feedback.js re-read their classes)
    paint();
  }
  T.on("deep", () => { dirty = true; tick(); });
  T.on("settings", k => { if (k && String(k).startsWith("deep") && k !== "deepCalm") { dirty = true; paint(); } });
  T.on("game", reset);
  setInterval(tick, 500);
  tick();
  // leaving the page: tell the server at once rather than after 45 seconds
  addEventListener("pagehide", () => { if (wasActive && navigator.sendBeacon) navigator.sendBeacon("/api/deep", new Blob([JSON.stringify({ on: false })], { type: "application/json" })); });
})();
