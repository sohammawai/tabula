/* Performance: how much of the computer Tabula may use, always (engine/power.py on the server holds it).
   Three presets on one scale, Eco 20 · Balanced 55 · Full 100, or Custom: a slider for any level.
   The chip in the top bar shows the level and opens the panel; Settings > Performance has the same panel.
   The level also caps the 3D look's quality and frame rate here in the browser (T.gfxOwn). */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const { $, esc } = T;
  let plan = null;            // the server's answer: the level, what it allows, what Tabula is using
  let custom = false;         // the slider is showing
  let sendT = 0, pollT = 0;
  const NAMES = { eco: "Eco", balanced: "Balanced", full: "Full" };
  const RANK = { low: 0, medium: 1, high: 2, ultra: 3 };

  async function api(body) {
    const r = await fetch("/api/power", body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
    if (!r.ok) throw new Error("power " + r.status);
    return r.json();
  }

  // the 3D views ask through this for their quality and frame rate (the level may cap your own choice)
  T.gfxOwn = k => {
    const v = T.S[k];
    if (!plan) return v;
    if (k === "gfxQuality" && plan.quality && RANK[v] > RANK[plan.quality]) return plan.quality;
    if (k === "gfxFps" && plan.fps && +v > plan.fps) return String(plan.fps);
    return v;
  };

  const label = p => p.preset === "custom" ? `Custom ${p.level}` : NAMES[p.preset];
  function lines(p) {
    const bg = { pause: "Paused while this level is on", slow: `Run slowly (${p.bg_threads} thread${p.bg_threads === 1 ? "" : "s"})`, run: `Run normally (${p.bg_threads} threads)` }[p.background];
    const g = p.fps ? `At most ${p.fps} frames a second${p.quality ? `, ${p.quality} quality` : ""}` : "Your own graphics settings";
    return [
      ["Processor", `${p.engine_cpus || p.cpus} of ${p.logical} threads for the engines, shared by all of them${p.cores_order === "efficiency cores first" && p.level < 100 ? " (efficiency cores first)" : ""}${p.page && p.page_cores && !p.deep ? ". The fastest cores are left to the page" : p.reserved ? ". One more is kept for Tabula itself, so the page and the purple arrow always answer at once" : ""}`],
      ["Priority", p.priority === "low" ? `Below your other programs${p.efficient ? ", in Windows' efficiency mode" : ""}` : "Normal"],
      ["Engine memory", `${p.hash_mb} MB for Stockfish's search`],
      ["Background work", `${bg}: Nemesis's study, the Novelty hunt, three-check sets`],
      ["3D look", g],
    ];
  }
  function meter(p) {
    const u = p.usage || {};
    if (u.tabula == null) return "";
    const pct = v => `${Math.round(v)}%`;
    return `<div class="pw-meter" aria-live="polite"><div><span>Tabula now</span><b>${pct(u.tabula)}</b><i style="--v:${Math.min(100, u.tabula)}%"></i></div>` +
      (u.system != null ? `<div><span>Whole computer</span><b>${pct(u.system)}</b><i class="sys" style="--v:${Math.min(100, u.system)}%"></i></div>` : "") + `</div>`;
  }
  function panel() {
    const p = plan;
    if (!p) return `<p class="pw-note">Asking the server…</p>`;
    const showSlider = custom || p.preset === "custom";
    const segs = [["eco", "Eco"], ["balanced", "Balanced"], ["full", "Full"], ["custom", "Custom"]];
    const on = showSlider ? "custom" : p.preset;
    return `<div class="pw">` +
      `<div class="pw-seg" role="radiogroup" aria-label="Performance">${segs.map(([v, l]) => `<button data-pw="${v}" role="radio" aria-checked="${on === v}" class="${on === v ? "on" : ""}">${l}</button>`).join("")}</div>` +
      (showSlider ? `<label class="pw-slider"><span>Light</span><input type="range" min="0" max="100" step="5" value="${p.level}" data-pw-level aria-label="How much Tabula may use"><span>Everything</span><output>${p.level}</output></label>` : "") +
      `<p class="pw-lede">${{ eco: "For working on something else at the same time. Analysis reaches the same depth, just more slowly.", balanced: "About half of the computer, below your other programs.", full: "Everything Tabula can use." }[p.preset] || "Your own level, between Eco and Full."}</p>` +
      `<dl class="pw-list">${lines(p).map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>` +
      (p.page_cores && p.controls_processes ? `<label class="pw-page"><input type="checkbox" data-pw-page ${p.page ? "checked" : ""}><span><b>Keep the board smooth</b>Leaves the ${p.page_cores} fastest threads to the page while the engines think. Off: the engines get them too and search a little faster, but the board can stutter. Deep analysis gets them either way.</span></label>` : "") +
      meter(p) +
      `${p.controls_processes ? "" : `<p class="pw-note">On this system Tabula can set its engines' threads but not hold its processes to a share of the processor.</p>`}` +
      `</div>`;
  }

  // ---------------------------------------------------------------- the chip and its popover
  const pill = $("#enginePill");
  const chip = document.createElement("button");
  chip.className = "pw-chip"; chip.id = "powerChip"; chip.type = "button";
  chip.setAttribute("aria-haspopup", "dialog"); chip.setAttribute("aria-expanded", "false");
  chip.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 16a7.5 7.5 0 1 1 15 0"/><path d="M12 16l4-5"/><circle cx="12" cy="16" r="1.3"/></svg><span>…</span>`;
  if (pill && pill.parentNode) pill.parentNode.insertBefore(chip, pill.nextSibling);
  const pop = document.createElement("div");
  pop.className = "pw-pop"; pop.id = "powerPop"; pop.hidden = true;
  pop.setAttribute("role", "dialog"); pop.setAttribute("aria-label", "Performance");
  document.body.appendChild(pop);

  function paintChip() {
    if (!plan) return;
    chip.querySelector("span").textContent = label(plan);
    chip.dataset.preset = plan.preset;
    chip.title = `Performance: ${label(plan)} (${plan.cpus} of ${plan.logical} threads)`;
  }
  function paintAll() {
    paintChip();
    if (!pop.hidden) pop.innerHTML = `<h3>Performance</h3>` + panel();
    document.querySelectorAll(".pw-host").forEach(h => { h.innerHTML = panel(); });
  }
  function place() {
    const r = chip.getBoundingClientRect();
    const w = Math.min(380, innerWidth - 24);
    pop.style.width = w + "px";
    pop.style.left = Math.max(12, Math.min(innerWidth - w - 12, r.left)) + "px";
    pop.style.top = (r.bottom + 8) + "px";
  }
  function openPop() {
    pop.hidden = false; chip.setAttribute("aria-expanded", "true");
    custom = plan && plan.preset === "custom";
    paintAll(); place(); poll();
    const f = pop.querySelector("button.on"); if (f) f.focus();
  }
  function closePop() { pop.hidden = true; chip.setAttribute("aria-expanded", "false"); clearTimeout(pollT); }
  chip.addEventListener("click", () => (pop.hidden ? openPop() : closePop()));
  document.addEventListener("pointerdown", e => { if (!pop.hidden && !pop.contains(e.target) && !chip.contains(e.target)) closePop(); });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !pop.hidden) { closePop(); chip.focus(); } });
  addEventListener("resize", () => { if (!pop.hidden) place(); });

  // ---------------------------------------------------------------- choosing a level (popover and Settings)
  async function choose(body) {
    try { plan = await api(body); } catch (e) { T.toast && T.toast("The server did not answer."); return; }
    paintAll();
    T.emit && T.emit("settings", "gfxQuality");          // the 3D views re-read their caps
  }
  document.addEventListener("click", e => {
    const b = e.target.closest("[data-pw]"); if (!b) return;
    const v = b.dataset.pw;
    if (v === "custom") { custom = true; paintAll(); const r = document.querySelector("[data-pw-level]"); if (r) r.focus(); return; }
    custom = false; choose({ preset: v });
  });
  document.addEventListener("input", e => {
    const r = e.target.closest("[data-pw-level]"); if (!r) return;
    const v = +r.value;
    const out = r.parentElement.querySelector("output"); if (out) out.textContent = v;
    clearTimeout(sendT);
    sendT = setTimeout(() => { custom = true; choose({ level: v }); }, 220);
  });
  document.addEventListener("change", e => { const c = e.target.closest("[data-pw-page]"); if (c) choose({ page: c.checked }); });
  async function poll() {
    clearTimeout(pollT);
    const open = !pop.hidden || document.querySelector(".pw-host");
    if (!open) return;
    try { plan = await api(); } catch (e) { return; }
    // refresh only the meter, so a slider being dragged is not repainted under the finger
    document.querySelectorAll(".pw .pw-meter").forEach(m => { m.outerHTML = meter(plan); });
    paintChip();
    pollT = setTimeout(poll, 2000);
  }

  // ---------------------------------------------------------------- Settings > Performance
  if (T.settings && T.settings.SECTIONS) {
    T.settings.SECTIONS.splice(1, 0, {
      id: "performance", title: "Performance", icon: '<path d="M4.5 16a7.5 7.5 0 1 1 15 0"/><path d="M12 16l4-5"/>',
      help: "How much of the computer Tabula may use, all the time: the engines, background work and the 3D look.",
      items: [{ type: "box", id: "power", label: "How much Tabula may use", wide: true, keys: [], kw: "cpu processor threads eco battery speed power performance resources",
        render: () => `<div class="pw-host">${panel()}</div>` }],
    });
    T.on && T.on("settings", () => setTimeout(() => { if (document.querySelector(".pw-host")) poll(); }, 50));
  }

  // the page's "Engines off" holds the server's background work too: tell it on load
  api({ halt: !!T.S.halt }).then(p => { plan = p; paintChip(); T.emit && T.emit("settings", "gfxQuality"); }).catch(() => { chip.hidden = true; });
  T.power = { open: openPop, panel: () => (plan ? panel() : ""), get plan() { return plan; } };
})();
