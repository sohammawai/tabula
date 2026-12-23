/* The Tabula board on the web site. engine/site.py builds its page; the PC version does not load this file.

   On the PC a server stands behind the page and runs the engines. Here this file takes its place, inside the visitor's
   browser: it answers the page's engine connection (/ws/engine, /ws/overlay) and its questions (/api/...) with the
   Stockfish of engine.js, and says in window.TabulaSite how this version differs (app.js and after.js read it).

   Games stay in the browser. One thing is asked elsewhere: on the analysis board, a position with 7 pieces or fewer is
   looked up in Lichess's endgame tables (Settings, Analysis and review, Endgame tables). */
(() => {
  "use strict";
  const E = window.TabulaEngine, D = document.currentScript.dataset;
  const RealSocket = window.WebSocket, realFetch = window.fetch.bind(window);
  const secs = () => performance.now() / 1000;

  // ---------------------------------------------------------------- the engines
  const cores = navigator.hardwareConcurrency || 2, memory = navigator.deviceMemory || 8;          // (memory in GB: not every browser says)
  const phone = matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 760;
  const sparing = !!(navigator.connection && navigator.connection.saveData);                               // (the visitor asked for little traffic)
  // engines beside the main one that a review may use: each takes a core and about 150 MB while it works
  const HELPERS = phone || memory <= 2 ? (cores >= 4 ? 1 : 0) : Math.max(0, Math.min(3, Math.floor(cores / 2) - 1));

  /* The engine's two files (its script, and the big one of 1.8 MB) are brought by the page itself, once for all engines. So a
     connection that breaks is noticed at once and tried again, the page can say how far it is, and an engine that starts later
     needs no connection any more. */
  const wait = s => new Promise(r => setTimeout(r, s * 1000)), hearers = new Set();
  let files = null, direct = false;
  async function bring(url, size, heard) {
    for (let go = 0; ; go++) {
      const stop = new AbortController(); let still = 0;
      const alive = () => { clearTimeout(still); still = setTimeout(() => stop.abort(), 20000); };         // (20 seconds without a byte: given up)
      try {
        alive();
        const r = await realFetch(url, { signal: stop.signal }), parts = [];
        if (!r.ok) throw new Error("Stockfish could not be loaded: " + r.status);
        let got = 0;
        for (const from = r.body.getReader(); ;) {
          const { done, value } = await from.read(); if (done) break;
          alive(); parts.push(value); got += value.length;
          if (size) heard(Math.min(1, got / size));
        }
        if (size && got !== size) throw new Error("Stockfish did not arrive completely");
        return parts;
      } catch (e) { if (go >= 2) throw e; await wait(1 + 3 * go); }
      finally { clearTimeout(still); }
    }
  }
  const both = () => files || (files = Promise.all([bring(D.wasm, +D.size || 0, p => hearers.forEach(f => f(p))), bring(D.engine)])
    .then(([big]) => URL.createObjectURL(new Blob(big, { type: "application/wasm" })), e => { files = null; throw e; }));
  function spawn({ line, fail, progress }) {
    let w = null, over = false, slow = 0, said = false; const sent = [];
    const end = e => { hearers.delete(progress); clearTimeout(slow); if (!over) fail(e); };
    const go = url => {
      const lost = why => {
        clearTimeout(slow);
        if (over || said || url === D.wasm) return end(new Error(why));
        direct = true; w.terminate(); go(D.wasm);                      // (not from the page's copy, then: the engine fetches the file itself)
      };
      w = new Worker(`${D.engine}#${encodeURIComponent(url)}`);
      slow = setTimeout(() => lost("Stockfish did not start"), 40000);
      w.onmessage = e => { if (typeof e.data !== "string") return; if (!said) { said = true; clearTimeout(slow); } line(e.data); };
      w.onerror = e => { if (e.preventDefault) e.preventDefault(); lost(e.message || "Stockfish could not be loaded"); };
      sent.forEach(s => w.postMessage(s));
    };
    hearers.add(progress);
    both().then(url => { hearers.delete(progress); if (!over) go(direct ? D.wasm : url); }).catch(end);
    return { post: s => { if (!said) sent.push(s); if (w) w.postMessage(s); }, kill: () => { over = true; hearers.delete(progress); clearTimeout(slow); if (w) w.terminate(); } };
  }
  const main = new E.Uci(spawn, { hash: phone ? 16 : 64, onstate: () => tell() }), crew = [];
  const helper = i => crew[i] || (crew[i] = new E.Uci(spawn, { hash: 16 }));
  let told = "", toldAt = 0;
  function tell() {                    // the page shows how far the engine is: when that changes, and not for every packet
    const e = SITE.engine(), k = e.state + (e.state === "loading" ? Math.floor(e.loaded * 20) : "");
    if (k === told || (e.state === "loading" && secs() - toldAt < 0.1 && e.loaded < 1)) return;
    told = k; toldAt = secs();
    if (SITE.onengine) SITE.onengine(e);
  }
  // engines nobody has used for a while give their memory back, and start again by themselves when they are needed
  setInterval(() => {
    const idle = (u, s) => u && u.state === "ready" && !u.job && !u.load && secs() - u.used > s;
    crew.forEach(u => { if (idle(u, 60)) u.close(); });
    if (document.hidden && idle(main, phone ? 60 : 600)) main.close();
  }, 15000);
  // the main one is brought as soon as the page stands, so that the first bot does not keep you waiting
  const early = () => setTimeout(() => { if (main.state === "off") main.start().catch(() => {}); }, 300);
  if (!sparing) { if (document.readyState === "complete") early(); else addEventListener("load", early); }
  // it could not be had: tried again now and then, and at once when the connection or you are back
  let tries = 0;
  const again = () => { if (main.state === "failed" && !document.hidden) main.start().then(() => { tries = 0; }, () => {}); };
  setInterval(() => { if (main.state === "failed" && tries < 8) { tries++; again(); } }, 20000);
  addEventListener("online", again); document.addEventListener("visibilitychange", again);

  // ---------------------------------------------------------------- openings, for their names and for the easy bots
  let openings = [];
  const bringOpenings = (() => { let p = null; return () => p || (p = realFetch(D.openings).then(r => (r.ok ? r.json() : [])).then(j => (openings = Array.isArray(j) ? j : [])).catch(() => { p = null; return []; })); })();
  /** The easy bots' first moves: some way into an opening people play, the well-trodden ones more often. */
  function book(m, e, rand) {
    const n = m.moves.length;
    if (n >= 8 || (m.fen && m.fen !== E.START) || rand() > (e.book || 0)) return null;
    const next = new Map();
    for (const o of openings) if (o.uci.length > n && m.moves.every((u, i) => o.uci[i] === u)) next.set(o.uci[n], (next.get(o.uci[n]) || 0) + 1);
    let r = rand() * [...next.values()].reduce((a, b) => a + b, 0);
    for (const [u, k] of next) { r -= k; if (r <= 0) return u; }
    return null;
  }

  // ---------------------------------------------------------------- the connections the page opens
  /** Looks like a WebSocket to the page. serve(say) gives back what listens at the other end: { handle(message), close() } */
  class Local {
    constructor(serve) {
      Object.assign(this, { readyState: 0, onopen: null, onmessage: null, onclose: null, onerror: null });
      const say = m => { if (this.readyState === 1 && this.onmessage) this.onmessage({ data: JSON.stringify(m) }); };
      setTimeout(() => { if (this.readyState) return; this.readyState = 1; this.end = serve(say); if (this.onopen) this.onopen({ type: "open" }); }, 0);
    }
    send(s) { if (this.readyState === 1) this.end.handle(JSON.parse(s)); }
    close() {
      if (this.readyState > 1) return;
      this.readyState = 3; if (this.end && this.end.close) this.end.close();
      setTimeout(() => { if (this.onclose) this.onclose({ type: "close", code: 1000 }); }, 0);
    }
  }
  function board(say) {
    const brain = new E.Brain(main, say, { book, reviewTime: phone ? 4 : 6, more: () => Array.from({ length: HELPERS }, (_, i) => helper(i)) });
    return { handle: m => brain.handle(m), close: () => brain.handle({ cmd: "newgame" }) };
  }
  /** Watch, Live analysis: an engine of its own follows the game the bots play. */
  function overlay(say) {
    const line = new E.Line();
    let order = null;
    const off = () => { if (order) order.drop(); order = null; };
    return {
      close: off,
      async handle(m) {
        if (m.cmd !== "go") return off();
        off();
        const mine = order = new E.Order(), uci = helper(0);
        try {
          const g = line.at(m.fen || E.START, m.moves || []).g;
          if (!g.fast_moves().length || !E.playable(g)) return say({ type: "over", id: m.id });
          let at = 0;
          await uci.search({ fen: m.fen || E.START, moves: m.moves || [], multipv: Math.min(g.fast_moves().length, m.multipv || 1), tick(job) {
            if (secs() - at < 0.3) return;
            const info = E.infoOf(job.lines(), { at: job.elapsed, name: uci.name, hash: uci.hash });
            if (info) { at = secs(); say({ type: "info", id: m.id, ...info }); }
          } }, mine);
        } catch (e) { if (!mine.unwanted) say({ type: "error", text: "Live analysis is unavailable: Stockfish isn't running" }); }
      },
    };
  }
  const SOCKETS = { "/ws/engine": board, "/ws/overlay": overlay };
  window.WebSocket = new Proxy(RealSocket, {
    construct(T, args) { const serve = SOCKETS[new URL(args[0], location.href).pathname]; return serve ? new Local(serve) : new T(...args); },
  });

  // ---------------------------------------------------------------- the questions the page asks
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
  const API = {
    "/api/status": () => json({ sf: true, sf_name: "Stockfish 19", lc0: false, lc0_rating: null, brilliant_rating: null, gpu: null, model: null, meta: null, rating: null }),
    "/api/openings": async () => json(await bringOpenings()),
    // a short look at an earlier position by an engine on the side, so that the main search is not disturbed
    "/api/lookback": async (url, init) => {
      const { fen, ms } = JSON.parse(init.body), g = new E.Line().at(fen, []).g, n = g.fast_moves().length;
      if (!n) return json({ error: "game over" });
      if (!E.playable(g)) return json({ error: "more than Stockfish takes" });
      const uci = helper(0), r = await uci.search({ fen, moves: [], multipv: Math.min(2, n), time: Math.max(0.1, Math.min(3, ms / 1000)) });
      return json((r && E.infoOf(r.lines, { final: true, at: r.at, name: uci.name, hash: uci.hash })) || { error: "no result" });
    },
    // endgames with 7 pieces or fewer are solved: Lichess's tables know the result
    "/api/tablebase": async url => {
      if (window.Tabula && Tabula.S.siteTables === false) return json({ error: "off" });
      const stop = new AbortController(), t = setTimeout(() => stop.abort(), 5000);
      try {
        const r = await realFetch("https://tablebase.lichess.ovh/standard?fen=" + encodeURIComponent(url.searchParams.get("fen")), { signal: stop.signal, credentials: "omit", referrerPolicy: "no-referrer" });
        const d = r.ok ? await r.json() : null, few = m => ({ uci: m.uci, san: m.san, category: m.category, dtz: m.dtz, dtm: m.dtm });
        return json(d ? { category: d.category, dtz: d.dtz, dtm: d.dtm, moves: (d.moves || []).slice(0, 8).map(few) } : { error: "tables unavailable" });
      } finally { clearTimeout(t); }
    },
  };
  window.fetch = (input, init) => {
    const url = new URL(typeof input === "string" ? input : input.url || String(input), location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith("/api/")) return realFetch(input, init);
    const f = API[url.pathname];
    return Promise.resolve().then(() => (f ? f(url, init) : json({ error: "not a part of the web version" }, 404)));
  };

  // ---------------------------------------------------------------- how this version differs
  const SITE = window.TabulaSite = {
    phone, helpers: HELPERS, source: D.source,
    /** { state: "off" | "loading" | "ready" | "failed", loaded: 0 to 1, name } */
    engine: () => ({ state: main.state, loaded: main.loaded, name: main.name }),
    retry: () => { tries = 0; again(); },
    onengine: null,                      // (app.js: called when that changes)
    // the bots to choose from: the ones whose play is in engine.js. Numbers as in LEVELS (app.js)
    lines: { stockfish: [9, 15, 14, 13, 12, 11, 10], styles: [], signature: [], easy: [6, 5, 4, 3, 2, 1, 0] },
    level: 2, strong: 15,                // the opponent to begin with; and the one instead of a bot that is not here
    // what a new visitor gets where the PC version begins differently, and what cannot be changed here
    defaults: { level: 2, movetime: 2, reviewNodes: phone ? 120 : 250, spotter: !phone, watchW: 14, watchB: 13, siteTables: true, three: !phone && !sparing },
    fixed: { engine: "stockfish", maiaOff: true, maiaOnly: false, deep: false, brillMax: false, booth: "off", cmpShow: [], voiceBots: false, voiceEngine: "browser", smooth: false },
    reviewAhead: 8,
    bots(LEVELS) {
      const say = (i, o) => Object.assign(LEVELS[i], o);
      say(3, { about: 1500 }); say(4, { about: 1800 }); say(5, { about: 2100 }); say(6, { about: 2400 });
      say(8, { bio: "Tabula's own neural network plays only in the version for Windows." });
      say(9, { bio: "Stockfish 19 at full strength, thinking longer than anyone else. Every sacrifice on the board gets screened, the best ones get a deep search, and he plays one only when Stockfish says it is sound (within his selected playing-style margin). The board will let you know." });
      say(15, { bio: "Stockfish 19 with nothing held back, using your time settings. It runs in your browser, on your own device, and is still far stronger than any human player." });
    },
    styles: ["normal", "brilliant"],     // what a bot of your own can be told to play like (features/bots.js)
    noKeys: ["why", "future"],
    about: `<p>Tabula runs in your browser: the board, the bots and the analysis are all on your own device, and your games stay there. Games with friends and in the lobby go through this site.</p>` +
      `<p>The chess engine is <a href="https://stockfishchess.org" target="_blank" rel="noopener">Stockfish 19</a> (as <a href="https://github.com/nmrugg/stockfish.js" target="_blank" rel="noopener">Stockfish.js</a>), free software under the ` +
      `<a href="/stockfish/COPYING.txt" target="_blank">GNU General Public License</a>. <a href="/stockfish/" target="_blank">Its files, licence and source code</a> are here.</p>` +
      `<p>Endgames with 7 pieces or fewer are looked up in <a href="https://tablebase.lichess.ovh" target="_blank" rel="noopener">Lichess's tables</a> (Settings, Analysis and review).</p>`,
    foot: `<footer class="hm-foot"><span>The bots and the analysis are <a href="https://stockfishchess.org" target="_blank" rel="noopener">Stockfish 19</a>, free software, running in your browser.</span><a href="/stockfish/" target="_blank">Licence and source code</a><button data-site="about">About Tabula</button></footer>`,
    titles: {
      stockfish: ["Stockfish line", "Stockfish 19, held to a strength or at full power"],
      easy: ["Beginner to expert", "Easy-going opponents, one step harder each"],
    },
  };
})();
