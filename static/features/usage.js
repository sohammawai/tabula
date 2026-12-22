/* The usage meter: a chip in the top bar that shows how much of the online services' free allowance is used today,
   and a panel with everything behind it (engine/usage.py, GET /api/usage):
   - the AI commentator: every service, key and model asked today, answers and failures, the limit and what is left
     of it (the service's own figure when it reports one, otherwise about what its free tier allows), keys resting
     after a limit and when they are back, the last error;
   - the voices: Microsoft's (lines and characters, no limit), Orpheus on Groq and Gemini (lines, limit, resting);
   - the last 14 days.
   Settings, Commentary: "Usage meter in the top bar" and "Warn when a free limit is nearly used". */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const S = T.S, $ = T.$, esc = T.esc;
  let data = null, open = false, poll = 0, warned = {};

  const LABEL = { groq: "Groq", gemini: "Google Gemini", github: "GitHub Models", cerebras: "Cerebras", sambanova: "SambaNova", mistral: "Mistral",
    nvidia: "NVIDIA", openrouter: "OpenRouter", ollama: "This computer (Ollama)", edge: "Microsoft voices" };
  const VLABEL = { edge: "Microsoft voices", groq: "Orpheus (Groq)", gemini: "Gemini voices" };
  const fmt = n => (n >= 10000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n || 0));
  const ago = t => { const s = Math.max(0, Date.now() / 1000 - t); return s < 60 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`; };
  const forT = s => (s >= 3600 ? `${Math.round(s / 3600)} h` : s >= 60 ? `${Math.round(s / 60)} min` : `${Math.max(1, Math.round(s))} s`);

  // how much of a row's allowance is used: {used, limit, exact}
  function share(r) {
    if (r.limit && r.remaining != null) return { used: Math.max(0, r.limit - r.remaining), limit: r.limit, exact: true, per: r.per };
    if (r.known) return { used: r.ok + r.fail, limit: r.known, exact: false, per: "day" };
    return null;
  }
  // the fullest allowance of the day, for the chip
  function fullest() {
    if (!data) return null;
    let best = null;
    for (const r of data.usage.rows) {
      const s = share(r); if (!s || s.per === "window" && !s.exact) continue;
      const f = s.used / Math.max(1, s.limit);
      if (!best || f > best.f) best = { f, r, s };
    }
    return best;
  }

  // ---------------------------------------------------------------- the chip
  const chip = document.createElement("button");
  chip.className = "us-chip"; chip.id = "usageChip"; chip.type = "button";
  chip.setAttribute("aria-haspopup", "dialog"); chip.setAttribute("aria-expanded", "false");
  chip.innerHTML = `<span class="us-meter" aria-hidden="true"><i></i></span><span class="us-label">Usage</span><b class="us-n">0</b>`;
  const anchor = $("#musicChip") || $("#powerChip") || $("#enginePill");
  if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(chip, anchor.nextSibling);
  const pop = document.createElement("div");
  pop.className = "us-pop"; pop.id = "usagePop"; pop.hidden = true;
  pop.setAttribute("role", "dialog"); pop.setAttribute("aria-label", "Usage today");
  document.body.appendChild(pop);

  function paintChip() {
    chip.hidden = S.usageChip === false;
    if (!data) return;
    const rows = data.usage.rows, n = rows.reduce((a, r) => a + (r.ok || 0), 0), fail = rows.reduce((a, r) => a + (r.fail || 0), 0);
    const top = fullest(), f = top ? Math.min(1, top.f) : 0;
    const resting = restingCount();
    chip.style.setProperty("--us", `${Math.round(f * 100)}%`);
    chip.classList.toggle("warn", f >= 0.6 && f < 0.85);
    chip.classList.toggle("hot", f >= 0.85 || resting > 0 && n === 0);
    $(".us-n", chip).textContent = fmt(n);
    chip.title = `Online services today: ${n} answer${n === 1 ? "" : "s"}${fail ? `, ${fail} failed` : ""}` +
      (top ? `. Fullest: ${LABEL[top.r.service] || top.r.service} ${top.r.model}, ${Math.round(f * 100)}% of ${top.s.exact ? "its" : "about its"} ${top.s.per === "day" ? "daily " : ""}limit` : "") +
      (resting ? `. ${resting} key${resting === 1 ? "" : "s"} resting after a limit` : "");
    // say so once when an allowance is nearly used up
    if (S.usageWarn !== false && top && f >= 0.9) {
      const k = `${data.usage.day}|${top.r.service}|${top.r.key}|${top.r.model}`;
      if (!warned[k]) { warned[k] = 1; T.toast(`${LABEL[top.r.service] || top.r.service} (${top.r.model}) has used ${Math.round(f * 100)}% of its free limit today. The next service takes over when it runs out.`, 5200); }
    }
  }
  function restingCount() {
    if (!data) return 0;
    let n = 0;
    for (const p of Object.values(data.pool.providers || {})) n += p.keys.filter(k => k.state !== "ready").length;
    n += ((data.voice.resting || {}).groq || []).length + ((data.voice.resting || {}).gemini || []).length;
    return n;
  }

  // ---------------------------------------------------------------- the panel
  function bar(s) {
    if (!s) return `<span class="us-bar none"><i style="width:0"></i></span>`;
    const f = Math.min(1, s.used / Math.max(1, s.limit));
    return `<span class="us-bar${f >= 0.85 ? " hot" : f >= 0.6 ? " warn" : ""}" title="${s.used} of ${s.exact ? "" : "about "}${s.limit}${s.per === "day" ? " today" : " (this minute)"}"><i style="width:${Math.max(2, Math.round(f * 100))}%"></i></span>`;
  }
  function rowHTML(r) {
    const s = share(r);
    const left = s ? (s.exact ? `${fmt(Math.max(0, s.limit - s.used))} left${s.per === "day" ? " today" : " this minute"}` : `about ${fmt(Math.max(0, s.limit - s.used))} left`) : r.service === "edge" ? "no limit" : "limit not reported";
    const err = r.error && r.errorAt && Date.now() / 1000 - r.errorAt < 6 * 3600 ? `<small class="us-err" title="${esc(r.error)}">${esc(r.error.length > 90 ? r.error.slice(0, 88) + "…" : r.error)} · ${ago(r.errorAt)}</small>` : "";
    return `<div class="us-row"><div class="us-model"><b>${esc(r.model.replace(/^(openai|meta-llama|google|qwen|mistralai|deepseek-ai|moonshotai|canopylabs)\//, "") || "?")}</b>` +
      `<span>${r.key ? esc(r.key) + " · " : ""}${r.ok} ok${r.fail ? `, <em>${r.fail} failed</em>` : ""}${r.kind === "voice" && r.chars ? ` · ${fmt(r.chars)} characters` : ""}${r.tokens ? ` · ${fmt(r.tokens)} tokens` : ""}${r.ok && r.secs ? ` · ${(r.secs / Math.max(1, r.ok + r.fail)).toFixed(1)} s each` : ""}</span>${err}</div>` +
      `<div class="us-use">${bar(s)}<small>${left}</small></div></div>`;
  }
  function serviceBlock(kind, service, rows) {
    const label = kind === "voice" ? VLABEL[service] || service : LABEL[service] || service;
    let state = "";
    if (kind === "ai" && data.pool.providers[service]) {
      const ks = data.pool.providers[service].keys, rest = ks.filter(k => k.state === "resting"), bad = ks.filter(k => k.state === "refused");
      state = `${ks.length} key${ks.length === 1 ? "" : "s"}${rest.length ? ` · <em>${rest.length} resting, back in ${forT(Math.min(...rest.map(k => k.until || 0)))}</em>` : ""}${bad.length ? ` · <em class="bad">${bad.length} refused</em>` : ""}`;
    } else if (kind === "voice" && (service === "groq" || service === "gemini")) {
      const rest = (data.voice.resting || {})[service] || [];
      state = `${data.voice[service] || 0} key${data.voice[service] === 1 ? "" : "s"}${rest.length ? ` · <em>${rest.length} resting, back in ${forT(Math.min(...rest.map(k => k.for)))}</em>` : ""}`;
    } else if (service === "edge") state = data.voice.edge ? "free, no key" : `<em>not installed (Settings, Voices)</em>`;
    else if (service === "ollama") state = "on this computer, no limit";
    return `<section class="us-svc"><header><b>${esc(label)}</b><span>${state}</span></header>${rows.map(rowHTML).join("") || `<p class="us-none">Not used today.</p>`}</section>`;
  }
  function history() {
    const h = data.usage.history || []; if (!h.length) return "";
    const max = Math.max(1, ...h.map(d => d.ai + d.voice));
    const w = 14, gap = 4, H = 46;
    const bars = h.map((d, i) => {
      const a = Math.round(d.ai / max * H), v = Math.round(d.voice / max * H), x = i * (w + gap);
      return `<g><title>${d.day}: ${d.ai} remarks, ${d.voice} lines spoken${d.fail ? `, ${d.fail} failed` : ""}</title>` +
        `<rect x="${x}" y="${H - a - v}" width="${w}" height="${v}" rx="2" class="v"/><rect x="${x}" y="${H - a}" width="${w}" height="${a}" rx="2" class="a"/></g>`;
    }).join("");
    return `<section class="us-hist"><header><b>The last ${h.length} day${h.length === 1 ? "" : "s"}</b><span><i class="a"></i>remarks <i class="v"></i>spoken lines</span></header>` +
      `<svg viewBox="0 0 ${h.length * (w + gap) - gap} ${H}" preserveAspectRatio="none" style="height:${H}px">${bars}</svg></section>`;
  }
  function paintPop() {
    if (!data) { pop.innerHTML = `<p class="us-none">Reading the counts…</p>`; return; }
    const rows = data.usage.rows;
    const ai = rows.filter(r => r.kind === "ai"), vo = rows.filter(r => r.kind === "voice");
    const tot = k => rows.filter(r => r.kind === k).reduce((a, r) => a + (r.ok || 0), 0);
    const fails = rows.reduce((a, r) => a + (r.fail || 0), 0), chars = vo.reduce((a, r) => a + (r.chars || 0), 0);
    // every service with keys shows, used today or not
    const aiServices = [...new Set([...Object.keys(data.pool.providers || {}).filter(p => data.pool.providers[p].keys.length), ...ai.map(r => r.service)])];
    const voServices = [...new Set([...(data.voice.edge ? ["edge"] : []), ...(data.voice.groq ? ["groq"] : []), ...(data.voice.gemini ? ["gemini"] : []), ...vo.map(r => r.service)])];
    const sort = list => list.sort((a, b) => (b.ok + b.fail) - (a.ok + a.fail));
    const last = data.pool.last && data.pool.last.model ? `<p class="us-last">Last remark: ${esc(data.pool.last.label)} · ${esc(data.pool.last.model)}, ${data.pool.last.secs} s, ${ago(data.pool.last.at)}.</p>` : "";
    const html = `<div class="us-head"><b>Usage today</b><button class="us-x" data-us="close" aria-label="Close">×</button></div>` +
      `<div class="us-tot"><span><b>${fmt(tot("ai"))}</b>remarks</span><span><b>${fmt(tot("voice"))}</b>lines spoken</span><span><b>${fmt(chars)}</b>characters</span><span class="${fails ? "bad" : ""}"><b>${fmt(fails)}</b>failed</span></div>` +
      `<h4>The AI commentator</h4>${aiServices.length ? aiServices.map(s => serviceBlock("ai", s, sort(ai.filter(r => r.service === s)))).join("") : `<p class="us-none">No online keys yet (Settings, Commentary).</p>`}${last}` +
      `<h4>Voices</h4>${voServices.length ? voServices.map(s => serviceBlock("voice", s, sort(vo.filter(r => r.service === s)))).join("") : `<p class="us-none">No online voices yet (Settings, Voices).</p>`}` +
      history() +
      `<p class="us-foot">Counts start again at midnight. A limit is the service's own figure when it sends one; "about" is what its free tier usually allows. When a key runs out it rests and the next service takes over.</p>` +
      `<div class="us-btns"><button class="btn small" data-us="refresh">Refresh</button><button class="btn small" data-us="keys">AI keys</button><button class="btn small" data-us="voices">Voices</button></div>`;
    if (pop._h !== html) { const st = pop.scrollTop; pop._h = html; pop.innerHTML = html; pop.scrollTop = st; }
  }
  function place() {
    const r = chip.getBoundingClientRect(), w = Math.min(440, innerWidth - 16);
    pop.style.top = `${Math.round(r.bottom + 8)}px`;
    pop.style.left = `${Math.round(Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)))}px`;
    pop.style.maxHeight = `${Math.round(innerHeight - r.bottom - 20)}px`;
  }

  // ---------------------------------------------------------------- the counts
  let busy = false;
  function load() {
    if (busy || S.usageChip === false && !open) return;
    busy = true;
    fetch("/api/usage").then(r => r.json()).then(j => { if (j && j.usage) data = j; }).catch(() => {}).finally(() => {
      busy = false; paintChip(); if (open) paintPop();
    });
  }
  function show(on) {
    open = on; pop.hidden = !on; chip.setAttribute("aria-expanded", String(on));
    clearInterval(poll);
    if (on) { place(); paintPop(); load(); poll = setInterval(load, 8000); }
    else poll = setInterval(load, 30000);
  }
  chip.addEventListener("click", e => { e.stopPropagation(); show(pop.hidden); });
  pop.addEventListener("click", e => {
    e.stopPropagation();
    const a = e.target.closest("[data-us]"); if (!a) return;
    const k = a.dataset.us;
    if (k === "close") show(false);
    else if (k === "refresh") load();
    else if ((k === "keys" || k === "voices") && T.settings) { show(false); T.settings.open(k === "keys" ? "commentary" : "voices"); }
  });
  document.addEventListener("click", e => { if (open && !pop.contains(e.target) && e.target !== chip) show(false); });
  document.addEventListener("keydown", e => { if (open && e.key === "Escape") { show(false); chip.focus(); } });
  addEventListener("resize", () => { if (open) place(); });
  T.on("settings", k => { if (!k || /^usage/.test(k)) { paintChip(); if (S.usageChip !== false) load(); } });
  // a new remark or line: count again soon (a few seconds later, so the server has written it)
  let soon = 0;
  T.on("move", () => { clearTimeout(soon); soon = setTimeout(load, 6000); });
  poll = setInterval(load, 30000);
  setTimeout(load, 1500);
  T.usage = { open: () => show(true), refresh: load, get data() { return data; } };
})();
