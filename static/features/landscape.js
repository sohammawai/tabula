/* Game landscape: your games as a terrain you can fly over (three.js).
   Each game is a ridge running away from you, one step per move. Its height is how the game was going for
   you (above the water line you were better, below it worse), its colour the pressure on the side to move
   (cool blue when anyone would find a good move, through amber, to red where most players of your rating go
   wrong), and a red pin marks a move that threw away 20 points or more (yours) or an amber pin (theirs).
   Laid side by side, a month of games becomes a mountain range: the cliffs are where you collapse.
   Drag to turn, scroll or pinch to zoom, right-drag (or two fingers) to slide; click a spot to open that
   game at that move. The numbers come from /api/landscape/game (engine/pressure.py), worked out a few
   seconds at a time so the range grows while you watch. */
import * as THREE from "three";

const T = window.Tabula;
if (T && T.rated) {
  const { $, esc, S } = T;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const gl = (() => { try { const c = document.createElement("canvas"); return !!(c.getContext("webgl2") || c.getContext("webgl")); } catch (e) { return false; } })();
  const W = 100, H = 15, GAP = 7;                 // terrain length, height for a whole game's swing, spacing between games
  const data = new Map();                         // game id + rating band -> { plies, done }
  let games = [], scope = "recent", job = 0, focus = 0;
  let renderer = null, scene, camera, terrain = null, pins = null, water, labels = [], need = true, raf = 0, lastFrame = 0;
  const cam = { yaw: -0.55, pitch: 0.62, dist: 120, target: new THREE.Vector3(0, 0, 0), goal: null };

  // ---------------------------------------------------------------------------------------- the sheet
  const sheet = T.makeSheet("landscapeSheet", "Game landscape", "wide land");
  sheet.body.innerHTML =
    `<div class="ld-bar"><div class="ld-seg" role="radiogroup" aria-label="Which games">` +
    `<button data-ld="current" role="radio">This game</button><button data-ld="recent" role="radio">Last 12</button><button data-ld="month" role="radio">This month</button></div>` +
    `<span class="ld-status" id="ldStatus" aria-live="polite"></span>` +
    `<button class="btn small ghost" data-ld="fly" id="ldFly">Fly over</button></div>` +
    `<div class="ld-stage"><canvas id="ldCanvas"></canvas><div class="ld-tip" id="ldTip" hidden></div><div class="ld-names" id="ldNames"></div>` +
    `<div class="ld-empty" id="ldEmpty" hidden></div></div>` +
    `<div class="ld-foot"><span class="ld-key"><i class="sea"></i>Water line: even. Higher is better for you.</span>` +
    `<span class="ld-key"><i class="ramp"></i>Pressure: calm to a trap, for a <b id="ldRating"></b> player</span>` +
    `<span class="ld-key"><i class="pin me"></i>Your big mistake <i class="pin them"></i>Theirs</span>` +
    `<label class="ld-scrub">Game <input type="range" id="ldScrub" min="0" max="0" value="0" aria-label="Go to game"></label></div>`;
  const canvas = $("#ldCanvas"), tip = $("#ldTip"), status = $("#ldStatus");

  // ---------------------------------------------------------------------------------------- which games
  function pickGames(sc) {
    const st = T.state(), out = [];
    const cur = st.hist.length >= 6 ? [{ id: "current", label: "This game", date: Date.now(), startFen: st.startFen, moves: st.hist.map(T.uciOf),
      me: st.mode === "play" && st.meta && st.meta.human ? st.meta.human : st.orient || "w", current: true }] : [];
    if (sc === "current") return cur;
    const hist = (T.loadHist() || []).filter(g => (g.moves || []).length >= 6);
    const name = g => g.kind === "watch" ? "Bots" : `vs ${T.oppName ? T.oppName(g) : (T.LEVELS[g.level] || {}).name || "Tabula"}`;
    const rows = hist.map(g => ({ id: String(g.id), g, label: name(g), date: g.date || g.id, startFen: g.startFen || T.START, moves: g.moves, me: g.kind === "watch" ? "w" : g.human || "w",
      result: g.result }));
    const recent = sc === "month" ? rows.filter(r => Date.now() - r.date < 31 * 864e5).slice(0, 30) : rows.slice(0, 12);
    // the game on the board first, unless it is already one of the saved ones
    const curMoves = cur[0] ? cur[0].moves.join(" ") : null;
    return [...cur.filter(() => !recent.some(r => r.moves.join(" ") === curMoves)), ...recent];
  }
  const band = () => Math.round(T.rated.rating() / 50) * 50;
  const dkey = g => `${g.startFen}|${g.moves.join(" ")}|${band()}`;

  async function fetchAll() {
    const mine = ++job;
    let i = 0;
    for (const g of games) {
      i++;
      const k = dkey(g);
      let d = data.get(k);
      while (!d || !d.done) {
        if (mine !== job || sheet.wrap.hidden) return;
        if (S.halt) { status.textContent = "Paused: the engines are off (turn them on under Engines)."; await sleep(1500); continue; }
        status.textContent = `Mapping game ${i} of ${games.length}…`;
        try {
          const r = await fetch("/api/landscape/game", { method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fen: g.startFen, moves: g.moves, rating: band(), budget: 4 }) });
          if (r.status === 404) { status.textContent = "This needs the newer server. Restart serve.bat."; return; }
          const j = await r.json();
          if (j.error && !(j.plies || []).length) { status.textContent = j.error; return; }
          d = { plies: j.plies || [], done: !!j.done, total: j.total };
          data.set(k, d);
          build();
        } catch (e) { status.textContent = "The server is not answering."; return; }
      }
    }
    if (mine === job) status.textContent = games.length ? `${games.length} game${games.length === 1 ? "" : "s"}, ${games.reduce((s, g) => s + g.moves.length, 0)} moves` : "";
  }
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // ---------------------------------------------------------------------------------------- the scene
  function setup() {
    if (renderer || !gl) return;
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "low-power" });
    renderer.setPixelRatio(Math.min(T.gfxOwn && T.gfxOwn("gfxQuality") === "low" ? 1 : 1.5, devicePixelRatio || 1));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(42, 1, 0.5, 900);
    scene.add(new THREE.HemisphereLight(0xcfe3ff, 0x1a1408, 0.85));
    const sun = new THREE.DirectionalLight(0xfff1dc, 1.65); sun.position.set(-60, 90, 40); scene.add(sun);
    const rim = new THREE.DirectionalLight(0x7fb2ff, 0.45); rim.position.set(80, 30, -90); scene.add(rim);
    // the water line: even
    water = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshStandardMaterial({ color: 0x2b6cb0, transparent: true, opacity: 0.32, roughness: 0.15, metalness: 0.1, depthWrite: false }));
    water.rotation.x = -Math.PI / 2; water.position.y = 0.02; scene.add(water);
    sizeIt(); bindControls();
  }
  function theme() {
    const dark = document.documentElement.dataset.theme !== "light";
    scene.fog = new THREE.Fog(dark ? 0x0b0f1c : 0xe9eef8, 140, 420);
    renderer.setClearColor(dark ? 0x0b0f1c : 0xe9eef8, 0);
  }
  function sizeIt() {
    if (!renderer) return;
    const r = canvas.parentElement.getBoundingClientRect();
    renderer.setSize(Math.max(200, r.width), Math.max(200, r.height), false);
    camera.aspect = Math.max(200, r.width) / Math.max(200, r.height); camera.updateProjectionMatrix(); need = true;
  }
  // pressure (0-100) -> colour: deep blue, teal, sand, amber, red
  const RAMP = [[0, [0.16, 0.36, 0.72]], [18, [0.15, 0.62, 0.66]], [35, [0.78, 0.74, 0.5]], [55, [0.95, 0.6, 0.2]], [80, [0.86, 0.2, 0.17]], [100, [0.62, 0.08, 0.12]]];
  function ramp(p) {
    if (p == null) return [0.35, 0.38, 0.45];
    for (let i = 1; i < RAMP.length; i++) if (p <= RAMP[i][0]) {
      const [a, ca] = RAMP[i - 1], [b, cb] = RAMP[i], t = (p - a) / (b - a);
      return ca.map((x, j) => x + (cb[j] - x) * t);
    }
    return RAMP[RAMP.length - 1][1];
  }
  // how a game was going for you at each ply (-1..1), and the pressure there, filled where not known yet
  function series(g) {
    const d = data.get(dkey(g)), n = g.moves.length + 1;
    const h = new Array(n).fill(null), p = new Array(n).fill(null);
    for (const x of (d ? d.plies : [])) {
      if (x.white != null) { const e = ((g.me === "w" ? x.white : 100 - x.white) - 50) / 50; h[x.ply] = Math.sign(e) * Math.pow(Math.abs(e), 0.6); }   // small edges show too
      p[x.ply] = x.pressure;
    }
    // the final position: hold the last known value
    let last = null, lastP = null;
    for (let i = 0; i < n; i++) { if (h[i] == null) h[i] = last; else last = h[i]; if (p[i] == null) p[i] = lastP; else lastP = p[i]; }
    return { h, p, known: d ? d.plies.length : 0, d };
  }

  function build() {
    if (!renderer) { paint2d(); return; }
    if (terrain) { scene.remove(terrain); terrain.geometry.dispose(); }
    if (pins) { scene.remove(pins); pins.traverse(o => o.geometry && o.geometry.dispose()); }
    const maxPly = Math.max(20, ...games.map(g => g.moves.length + 1));
    const dx = W / maxPly, ROWS = 6;                // vertex rows across one game's ridge
    const nz = games.length * ROWS + 2, nx = maxPly + 1;
    const pos = new Float32Array(nx * nz * 3), col = new Float32Array(nx * nz * 3);
    const S2 = games.map(series);
    const prof = [0.04, 0.55, 0.95, 1, 0.6, 0.06];   // the ridge's cross-section
    const zOf = (gi, r) => gi * GAP + (r / (ROWS - 1)) * (GAP * 0.86);
    let v = 0;
    const rowsZ = [], rowsSpec = [];
    rowsZ.push(-GAP * 0.4); rowsSpec.push(null);
    games.forEach((_, gi) => { for (let r = 0; r < ROWS; r++) { rowsZ.push(zOf(gi, r)); rowsSpec.push([gi, r]); } });
    rowsZ.push(games.length * GAP + GAP * 0.2); rowsSpec.push(null);
    for (let zi = 0; zi < nz; zi++) {
      const spec = rowsSpec[zi];
      for (let xi = 0; xi < nx; xi++) {
        let y = -0.6, c = [0.18, 0.2, 0.26];
        if (spec) {
          const [gi, r] = spec, s = S2[gi];
          const n = games[gi].moves.length + 1;
          if (xi < n && s.h[xi] != null) {
            // soften between plies a little so the ridge reads as land, not as a bar chart
            const hv = (s.h[Math.max(0, xi - 1)] + 2 * s.h[xi] + s.h[Math.min(n - 1, xi + 1)]) / 4;
            y = hv * H * prof[r] + (r === 0 || r === ROWS - 1 ? -0.4 : 0.15);
            c = ramp(s.p[xi]);
            const shade = 0.78 + 0.22 * prof[r];
            c = c.map(x => x * shade);
          } else if (xi >= n) { y = -0.9; c = [0.12, 0.13, 0.17]; }
          else if (xi < n) { y = 0.1 * prof[r]; c = [0.3, 0.32, 0.38]; }      // not measured yet
        }
        pos[v * 3] = xi * dx - W / 2; pos[v * 3 + 1] = y; pos[v * 3 + 2] = rowsZ[zi] - (games.length * GAP) / 2;
        col[v * 3] = c[0]; col[v * 3 + 1] = c[1]; col[v * 3 + 2] = c[2];
        v++;
      }
    }
    const idx = [];
    for (let zi = 0; zi < nz - 1; zi++) for (let xi = 0; xi < nx - 1; xi++) {
      const a = zi * nx + xi, b = a + 1, c = a + nx, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    geo.setIndex(idx); geo.computeVertexNormals();
    terrain = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.02, flatShading: false }));
    terrain.userData = { dx, maxPly };
    scene.add(terrain);
    // pins on the cliffs
    pins = new THREE.Group();
    const stick = new THREE.CylinderGeometry(0.08, 0.08, 3.2, 6), head = new THREE.SphereGeometry(0.42, 14, 10);
    const matMe = new THREE.MeshStandardMaterial({ color: 0xff3b3b, emissive: 0x661010, roughness: 0.4 });
    const matThem = new THREE.MeshStandardMaterial({ color: 0xffb547, emissive: 0x553300, roughness: 0.4 });
    games.forEach((g, gi) => {
      const s = S2[gi];
      for (const x of (s.d ? s.d.plies : [])) if (x.cliff) {
        const mineMove = x.turn === g.me;
        const n = g.moves.length + 1, hp = i => s.h[Math.max(0, Math.min(n - 1, i))] || 0;
        const y = Math.max(0, ((hp(x.ply - 1) + 2 * hp(x.ply) + hp(x.ply + 1)) / 4) * H) + 1.75;
        const grp = new THREE.Group();
        const st = new THREE.Mesh(stick, mineMove ? matMe : matThem), hd = new THREE.Mesh(head, mineMove ? matMe : matThem);
        hd.position.y = 1.7; grp.add(st, hd);
        grp.position.set(x.ply * dx - W / 2 + dx * 0.5, y, zOf(gi, 2.5) - (games.length * GAP) / 2);
        grp.userData = { gi, ply: x.ply };
        pins.add(grp);
      }
    });
    scene.add(pins);
    water.scale.set(W + 30, games.length * GAP + 30, 1);
    theme();
    names();
    $("#ldScrub").max = String(Math.max(0, games.length - 1));
    $("#ldEmpty").hidden = !!games.length;
    need = true;
  }
  // the names of the games, at the start of each ridge (projected each frame)
  function names() {
    const box = $("#ldNames");
    box.innerHTML = games.map((g, i) => `<span data-i="${i}">${esc(g.label)}${g.result ? ` <small>${esc(g.result)}</small>` : ""}</span>`).join("");
    labels = [...box.children];
  }
  function placeNames() {
    if (!renderer) return;
    const r = canvas.getBoundingClientRect();
    games.forEach((g, i) => {
      const el = labels[i]; if (!el) return;
      const p = new THREE.Vector3(-W / 2 - 2, 1, i * GAP + GAP * 0.43 - (games.length * GAP) / 2).project(camera);
      const vis = p.z < 1 && Math.abs(p.x) < 1.2 && Math.abs(p.y) < 1.2;
      el.style.opacity = vis ? (i === focus ? "1" : "0.62") : "0";
      el.style.transform = `translate(${((p.x + 1) / 2) * r.width}px, ${((1 - p.y) / 2) * r.height}px) translate(-100%, -50%)`;
    });
  }

  // ---------------------------------------------------------------------------------------- the camera
  function placeCamera() {
    const t = cam.target;
    camera.position.set(t.x + cam.dist * Math.cos(cam.pitch) * Math.sin(cam.yaw), t.y + cam.dist * Math.sin(cam.pitch), t.z + cam.dist * Math.cos(cam.pitch) * Math.cos(cam.yaw));
    camera.lookAt(t);
  }
  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (sheet.wrap.hidden) { cancelAnimationFrame(raf); raf = 0; return; }
    const fps = +(T.gfxOwn ? T.gfxOwn("gfxFps") : S.gfxFps) || 60;
    if (now - lastFrame < 1000 / Math.min(60, fps) - 1) return;
    lastFrame = now;
    if (cam.goal) {
      const g = cam.goal, k = reduced.matches ? 1 : 0.06;
      cam.target.lerp(g.target, k); cam.dist += (g.dist - cam.dist) * k; cam.yaw += (g.yaw - cam.yaw) * k; cam.pitch += (g.pitch - cam.pitch) * k;
      if (cam.target.distanceTo(g.target) < 0.05 && Math.abs(g.dist - cam.dist) < 0.1) cam.goal = null;
      need = true;
    }
    if (flying) {
      flying.x += reduced.matches ? 2 : 0.22;
      if (flying.x > W / 2 + 4) flying = null;
      else { cam.target.set(flying.x, 2, flying.z); cam.dist = 34; cam.pitch = 0.32; cam.yaw = -1.25; }
      need = true;
    }
    if (!need) return;
    need = false;
    placeCamera();
    renderer.render(scene, camera);
    placeNames();
  }
  function wake() { need = true; if (!raf && !sheet.wrap.hidden) raf = requestAnimationFrame(frame); }
  function goTo(i) {
    focus = Math.max(0, Math.min(games.length - 1, i));
    const z = focus * GAP + GAP * 0.43 - (games.length * GAP) / 2;
    cam.goal = { target: new THREE.Vector3(0, 0, z), dist: games.length > 1 ? 82 : 74, yaw: -0.62, pitch: 0.5 };
    $("#ldScrub").value = String(focus); wake();
  }
  let flying = null;

  let drag = null;
  function bindControls() {
    canvas.addEventListener("contextmenu", e => e.preventDefault());
    const pts = new Map();
    canvas.addEventListener("pointerdown", e => {
      canvas.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]);
      drag = { x: e.clientX, y: e.clientY, moved: false, pan: e.button === 2 || e.shiftKey || pts.size === 2, pinch: pts.size === 2 ? dist2(pts) : 0 };
      flying = null; cam.goal = null; tip.hidden = true;
    });
    canvas.addEventListener("pointermove", e => {
      if (!drag) { hoverAt(e); return; }
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      drag.x = e.clientX; drag.y = e.clientY;
      if (pts.size === 2 && drag.pinch) { const d = dist2(pts); cam.dist = clampD(cam.dist * drag.pinch / d); drag.pinch = d; }
      if (drag.pan) {
        const right = new THREE.Vector3(Math.cos(cam.yaw), 0, -Math.sin(cam.yaw)), fwd = new THREE.Vector3(-Math.sin(cam.yaw), 0, -Math.cos(cam.yaw));
        const k = cam.dist / 600;
        cam.target.addScaledVector(right, -dx * k).addScaledVector(fwd, dy * k);
      } else { cam.yaw -= dx * 0.006; cam.pitch = Math.max(0.08, Math.min(1.45, cam.pitch + dy * 0.005)); }
      wake();
    });
    const up = e => {
      pts.delete(e.pointerId);
      if (drag && !drag.moved && e.button === 0) clickAt(e);
      if (!pts.size) drag = null;
    };
    canvas.addEventListener("pointerup", up); canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("pointerleave", () => { tip.hidden = true; });
    canvas.addEventListener("wheel", e => { e.preventDefault(); cam.dist = clampD(cam.dist * Math.exp(e.deltaY * 0.0012)); cam.goal = null; wake(); }, { passive: false });
    addEventListener("resize", () => { if (!sheet.wrap.hidden) { sizeIt(); wake(); } });
  }
  const dist2 = pts => { const [a, b] = [...pts.values()]; return Math.hypot(a[0] - b[0], a[1] - b[1]) || 1; };
  const clampD = d => Math.max(14, Math.min(260, d));

  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  function pickAt(e) {
    if (!terrain) return null;
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObject(terrain)[0];
    if (!hit) return null;
    const { dx } = terrain.userData;
    const z = hit.point.z + (games.length * GAP) / 2;
    const gi = Math.floor(z / GAP), within = (z - gi * GAP) / (GAP * 0.86);
    if (gi < 0 || gi >= games.length || within < 0 || within > 1) return null;
    const ply = Math.round((hit.point.x + W / 2) / dx);
    if (ply < 0 || ply > games[gi].moves.length) return null;
    return { gi, ply, x: e.clientX - r.left, y: e.clientY - r.top };
  }
  let hoverT = 0;
  function hoverAt(e) {
    clearTimeout(hoverT);
    hoverT = setTimeout(() => {
      const p = pickAt(e);
      if (!p) { tip.hidden = true; return; }
      const g = games[p.gi], d = data.get(dkey(g));
      const x = d && d.plies.find(q => q.ply === Math.min(p.ply, g.moves.length - 1));
      const after = p.ply >= g.moves.length;
      const mvNo = Math.floor(p.ply / 2) + 1;
      const you = x ? (g.me === "w" ? x.white : 100 - x.white) : null;
      tip.innerHTML = `<b>${esc(g.label)}</b>${g.result ? ` · ${esc(g.result)}` : ""}<br>` +
        (after ? "The final position" : x ? `Move ${mvNo}${x.turn === "w" ? "." : "…"} <b>${esc(x.san)}</b>${x.cost != null && x.cost >= 8 ? ` <span class="bad">gave away ${Math.round(x.cost)}</span>` : ""}${x.best_san && x.best_san !== x.san ? ` · best ${esc(x.best_san)}` : ""}` +
          `<br>For you: ${you != null ? Math.round(you) + "%" : "…"} · Pressure on ${x.turn === "w" ? "White" : "Black"}: ${x.pressure != null ? x.pressure + "%" : "…"}` : "Not measured yet") +
        `<br><small>Click to open it here</small>`;
      tip.style.left = `${Math.min(p.x + 14, canvas.clientWidth - 240)}px`; tip.style.top = `${p.y + 14}px`;
      tip.hidden = false;
      if (focus !== p.gi) { focus = p.gi; $("#ldScrub").value = String(focus); placeNames(); }
    }, 40);
  }
  function clickAt(e) {
    const p = pickAt(e);
    if (!p) return;
    const g = games[p.gi];
    sheet.close();
    if (g.current) { T.navTo(p.ply); return; }
    T.openHistGame(g.g);
    setTimeout(() => T.navTo(p.ply), 80);
  }

  // ---------------------------------------------------------------------------------------- without WebGL: a flat map
  function paint2d() {
    const c = canvas, r = c.parentElement.getBoundingClientRect(), dpr = devicePixelRatio || 1;
    c.width = r.width * dpr; c.height = r.height * dpr;
    const x = c.getContext("2d"); x.scale(dpr, dpr); x.clearRect(0, 0, r.width, r.height);
    const maxPly = Math.max(20, ...games.map(g => g.moves.length + 1)), rowH = Math.min(46, (r.height - 20) / Math.max(1, games.length));
    games.forEach((g, gi) => {
      const s = series(g), y0 = 10 + gi * rowH, mid = y0 + rowH / 2;
      for (let i = 0; i < s.h.length; i++) {
        const [cr, cg, cb] = ramp(s.p[i]);
        const h = (s.h[i] || 0) * rowH * 0.45;
        x.fillStyle = `rgb(${cr * 255},${cg * 255},${cb * 255})`;
        x.fillRect(110 + i * (r.width - 120) / maxPly, Math.min(mid, mid - h), Math.max(1, (r.width - 120) / maxPly), Math.max(1.5, Math.abs(h)));
      }
      x.fillStyle = getComputedStyle(document.body).color; x.font = "12px sans-serif"; x.fillText(g.label, 6, mid + 4);
    });
  }

  // ---------------------------------------------------------------------------------------- opening it
  function open(sc) {
    scope = sc || scope;
    document.querySelectorAll(".mz-pop, .pw-pop").forEach(x => (x.hidden = true));
    sheet.open();
    sheet.body.querySelectorAll("[data-ld]").forEach(b => { if (b.getAttribute("role") === "radio") { b.setAttribute("aria-checked", String(b.dataset.ld === scope)); b.classList.toggle("on", b.dataset.ld === scope); } });
    $("#ldRating").textContent = band();
    games = pickGames(scope);
    $("#ldEmpty").hidden = !!games.length;
    $("#ldEmpty").textContent = scope === "current" ? "Play or load a game of at least three moves each, then map it." : "No saved games yet. Every game you finish is kept, and shown here.";
    requestAnimationFrame(() => {
      setup();
      if (renderer) { sizeIt(); build(); goTo(0); } else build();
      fetchAll();
    });
  }
  sheet.body.addEventListener("click", e => {
    const b = e.target.closest("[data-ld]"); if (!b) return;
    if (b.dataset.ld === "fly") {
      if (!renderer || !games.length) return;
      flying = { x: -W / 2 - 6, z: focus * GAP + GAP * 0.43 - (games.length * GAP) / 2 }; wake(); return;
    }
    open(b.dataset.ld);
  });
  $("#ldScrub").addEventListener("input", e => goTo(+e.target.value));
  T.on("settings", () => { if (renderer && !sheet.wrap.hidden) { theme(); wake(); } });

  T.hub.add({ order: 54, title: "Game landscape", desc: "Your games as terrain: height is how it went, colour the pressure", open: () => open(),
    icon: '<svg viewBox="0 0 24 24"><path d="M2.5 18.5 8 10l3.5 5 3-4 7 7.5z"/><path d="M2.5 18.5h19"/><circle cx="17" cy="6" r="1.8"/></svg>',
    sub: () => "Fly over your month of games" });
  T.landscape = { open };
}
