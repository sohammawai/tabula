/* The bot ladder: a career path through every bot, weakest to strongest. Beat a bot to clear its
   rung and open the next one. Also estimates your rating from your results against the bots whose
   strength is known (the Stockfish line, held to a set Elo). */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const { esc, LEVELS } = T;
  const KEY = "tabula.ladder.v1";
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || { cleared: {} }; } catch (e) { return { cleared: {} }; } };
  const write = v => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch (e) { /* full */ } };
  // weakest to strongest: the two lines woven together by strength
  const RUNGS = [0, 1, 2, 3, 10, 4, 11, 5, 12, 6, 13, 7, 14, 8, 16, 15, 9].filter(i => LEVELS[i]);

  const myGames = () => T.loadHist().filter(g => g.kind !== "watch" && g.human && g.result && g.result !== "*");
  const scoreOf = g => (g.result === "1/2-1/2" ? 0.5 : (g.result === "1-0") === (g.human === "w") ? 1 : 0);
  function record(level) {
    const r = { w: 0, d: 0, l: 0 };
    myGames().filter(g => g.level === level).forEach(g => { const s = scoreOf(g); if (s === 1) r.w++; else if (s === 0) r.l++; else r.d++; });
    return r;
  }
  // Performance rating: the rating at which your expected score against these opponents equals the
  // score you made (found by bisection). Needs a mixed result; all wins or all losses only bound it.
  function estimate() {
    const games = myGames().filter(g => !g.tour && LEVELS[g.level] && LEVELS[g.level].elo).map(g => ({ opp: LEVELS[g.level].elo, s: scoreOf(g) }));
    const n = games.length, pts = games.reduce((a, g) => a + g.s, 0);
    if (!n) return { n: 0 };
    const top = Math.max(...games.map(g => g.opp)), low = Math.min(...games.map(g => g.opp));
    if (pts === n) return { n, bound: "above", elo: top };
    if (pts === 0) return { n, bound: "below", elo: low };
    const exp = r => games.reduce((a, g) => a + 1 / (1 + Math.pow(10, (g.opp - r) / 400)), 0);
    let lo = 0, hi = 4000;
    for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (exp(mid) < pts) lo = mid; else hi = mid; }
    // a rough 95% range from the binomial spread of the score
    const p = pts / n, se = Math.sqrt(Math.max(p * (1 - p), 0.05) / n), slope = Math.log(10) / 400 * p * (1 - p) || 0.001;
    return { n, elo: Math.round((lo + hi) / 2), margin: Math.round(Math.min(600, 1.96 * se / Math.max(slope, 0.0004))) };
  }
  function estimateText(e) {
    if (!e.n) return ["–", "Play a bot from the Stockfish line (Minnow to Marlin) to get an estimate."];
    if (e.bound) return [`${e.bound === "above" ? "Over" : "Under"} ${e.elo}`, `From ${e.n} game${e.n === 1 ? "" : "s"} against rated bots: you ${e.bound === "above" ? "won them all, so this is only a floor" : "have not scored yet, so this is only a ceiling"}.`];
    return [`${e.elo}`, `About ${e.elo - e.margin}–${e.elo + e.margin}, from ${e.n} game${e.n === 1 ? "" : "s"} against rated bots, on Stockfish's Elo scale. The range narrows as you play more.`];
  }

  const nextRung = () => { const c = read().cleared; const i = RUNGS.findIndex(l => !c[l]); return i < 0 ? RUNGS.length : i; };
  T.on("gameover", e => {
    if (e.mode !== "play" || !e.meta.human || e.startFen !== T.START) return;       // odds and custom positions don't count
    const won = (e.result === "1-0") === (e.meta.human === "w") && e.result !== "1/2-1/2";
    const lvl = e.meta.level, at = RUNGS.indexOf(lvl);
    if (!won || at < 0) return;
    const st = read(), was = st.cleared[lvl], clean = !e.meta.assist;
    if (at > nextRung()) return;                    // a rung further up: it counts once you get there
    st.cleared[lvl] = { date: (was && was.date) || Date.now(), clean: clean || !!(was && was.clean) };
    write(st);
    if (!was) {
      const nx = RUNGS[at + 1];
      setTimeout(() => T.toast(nx != null ? `Rung cleared: ${LEVELS[lvl].name}. Next up: ${LEVELS[nx].name}.` : `You beat ${LEVELS[lvl].name}. The ladder is complete.`, 4200), 2400);
    }
  });

  const sheet = T.makeSheet("ladderSheet", "Bot ladder", "wide ladder");
  // your own bots sit beside the ladder (not on it: their strength is whatever you made it)
  function mineHtml() {
    const ids = T.CUSTOM_LINE(); if (!T.S.ladderCustom || !ids.length) return "";
    return `<div class="glabel lb-title">Your bots</div><ol class="rungs mine">${ids.map(lvl => {
      const l = LEVELS[lvl], r = record(lvl), rec = r.w + r.d + r.l ? `${r.w}–${r.d}–${r.l}` : "no games yet";
      return `<li class="rung"><span class="rn">·</span>${T.botAvatar(l)}<div class="rb"><b>${esc(l.name)}</b><span>${esc(l.desc || l.tag)} · ${rec}</span></div><div class="rr"><button class="btn small" data-play="${lvl}">Play</button></div></li>`;
    }).join("")}</ol>`;
  }
  function paint() {
    const st = read(), nx = nextRung(), [big, note] = estimateText(estimate());
    const done = RUNGS.filter(l => st.cleared[l]).length;
    const rows = RUNGS.map((lvl, i) => ({ lvl, i })).reverse().map(({ lvl, i }) => {
      const l = LEVELS[lvl], c = st.cleared[lvl], r = record(lvl), state = c ? "done" : i === nx ? "next" : "locked";
      const rec = r.w + r.d + r.l ? `${r.w}–${r.d}–${r.l}` : "";
      const right = c ? `<span class="lr-done" title="${c.clean ? "Won without take-backs or hints" : "Won"}">${c.clean ? "★ " : ""}Cleared</span><button class="btn small" data-play="${lvl}">Play again</button>`
        : i === nx ? `<button class="btn small primary" data-play="${lvl}">Challenge</button>` : `<span class="lr-lock">Beat ${esc(LEVELS[RUNGS[i - 1]].name)} first</span>`;
      return `<li class="rung ${state}"><span class="rn">${i + 1}</span>${T.botAvatar(l)}<div class="rb"><b>${esc(l.name)}</b><span>${esc(l.elo ? "About " + l.elo : l.tag)}${rec ? ` · your record ${rec}` : ""}</span></div><div class="rr">${right}</div></li>`;
    }).join("");
    sheet.body.innerHTML = `<div class="lad-top"><div class="lad-stat"><span>Estimated rating</span><b>${esc(big)}</b></div>` +
      `<div class="lad-stat"><span>Rungs cleared</span><b>${done}<i> of ${RUNGS.length}</i></b></div></div>` +
      `<p class="tip">${esc(note)}</p><ol class="rungs">${rows}</ol>` + mineHtml() +
      `<p class="tip">A rung is cleared by winning a normal game from the starting position, with either colour and any clock. The star marks a win without take-backs or hints.</p>`;
    const nextEl = sheet.body.querySelector(".rung.next");
    const list = sheet.body.querySelector(".rungs");
    if (nextEl) setTimeout(() => { list.scrollTop = nextEl.offsetTop - list.clientHeight / 2 + nextEl.clientHeight / 2; }, 40);
  }
  sheet.body.onclick = e => {
    const b = e.target.closest("[data-play]"); if (!b) return;
    const lvl = +b.dataset.play;
    T.S.level = lvl; T.save(); sheet.close();
    T.newGame({ level: lvl, color: "r", tc: T.S.tc });
  };
  T.hub.add({ order: 30, title: "Bot ladder", desc: "Beat each bot to unlock the next", open: () => { paint(); sheet.open(); },
    icon: '<svg viewBox="0 0 24 24"><path d="M8 3v18M16 3v18M8 7h8M8 12h8M8 17h8"/></svg>',
    sub: () => { const n = nextRung(); return n >= RUNGS.length ? "Complete" : `Rung ${n + 1} of ${RUNGS.length}: ${LEVELS[RUNGS[n]].name}`; } });
  T.ladder = { RUNGS, estimate, estimateText, myGames, scoreOf, state: read };
})();
