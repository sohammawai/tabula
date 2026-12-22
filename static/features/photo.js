/* A position from a picture: a screenshot or a scan of a chess diagram (a website, an app, a book).
   Upload it, paste it (Ctrl+V) or drop it on the page. The board is found in the picture, each of its
   64 squares is read by a small neural network that runs here in the browser (static/vision/), and the
   position opens on the analysis board, or in the board editor to fix anything first.

   Pipeline (the network was trained on exactly this preprocessing):
     picture -> grey (0.299 R + 0.587 G + 0.114 B) -> board box (found from the checkerboard's edges,
     or dragged by hand) -> each square area-averaged to 32 x 32 -> two channels: the grey square, and
     the grey minus the mean of its 2-pixel border ring -> CNN -> one of 13 classes per square. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const { $, $$, esc, toast } = T;
  const CLASSES = ["", "wK", "wQ", "wR", "wB", "wN", "wP", "bK", "bQ", "bR", "bB", "bN", "bP"];
  const N = 32;
  const sheet = T.makeSheet("photoSheet", "Position from a picture", "wide photo");
  let model = null, modelLoading = null;
  let pic = null;          // { img, w, h, gray: Float32Array (full size), box: {x, y, w, h} }
  let result = null;       // { cls: [64], conf: [64] }
  let bottom = "w", turn = "w", runTimer = 0;

  // ------------------------------------------------------------------ the network
  function loadModel() {
    if (model) return Promise.resolve(model);
    if (!modelLoading) modelLoading = (async () => {
      const meta = await (await fetch("/static/vision/tiles.json?v=1")).json();
      const buf = await (await fetch("/static/vision/tiles.bin?v=1")).arrayBuffer();
      const all = new Float32Array(buf), m = {};
      for (const [k, [off, len]] of Object.entries(meta.offsets)) m[k] = all.subarray(off, off + len);
      model = m; return m;
    })().catch(e => { modelLoading = null; throw e; });
    return modelLoading;
  }
  function conv(inp, H, W, Ci, w, b, Co) {          // 3x3, "same" padding, ReLU; NHWC, weights HWIO
    const out = new Float32Array(H * W * Co), acc = new Float32Array(Co);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      acc.set(b);
      for (let ky = 0; ky < 3; ky++) {
        const yy = y + ky - 1; if (yy < 0 || yy >= H) continue;
        for (let kx = 0; kx < 3; kx++) {
          const xx = x + kx - 1; if (xx < 0 || xx >= W) continue;
          const ib = (yy * W + xx) * Ci, wb = (ky * 3 + kx) * Ci * Co;
          for (let ci = 0; ci < Ci; ci++) {
            const v = inp[ib + ci]; if (v === 0) continue;
            const o = wb + ci * Co;
            for (let co = 0; co < Co; co++) acc[co] += v * w[o + co];
          }
        }
      }
      const ob = (y * W + x) * Co;
      for (let co = 0; co < Co; co++) out[ob + co] = acc[co] > 0 ? acc[co] : 0;
    }
    return out;
  }
  function pool(inp, H, W, C) {
    const h = H >> 1, w = W >> 1, out = new Float32Array(h * w * C);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < C; c++) {
      const a = inp[((2 * y) * W + 2 * x) * C + c], b = inp[((2 * y) * W + 2 * x + 1) * C + c],
            d = inp[((2 * y + 1) * W + 2 * x) * C + c], e = inp[((2 * y + 1) * W + 2 * x + 1) * C + c];
      out[(y * w + x) * C + c] = Math.max(a, b, d, e);
    }
    return out;
  }
  function classify(m, x) {                         // x: 32*32*2 (NHWC) -> probabilities
    let h = pool(conv(x, 32, 32, 2, m.c1, m.b1, 16), 32, 32, 16);
    h = pool(conv(h, 16, 16, 16, m.c2, m.b2, 32), 16, 16, 32);
    h = pool(conv(h, 8, 8, 32, m.c3, m.b3, 64), 8, 8, 64);       // 4*4*64 = 1024, (y, x, c) order
    const z = new Float32Array(128);
    for (let j = 0; j < 128; j++) z[j] = m.e1[j];
    for (let i = 0; i < 1024; i++) { const v = h[i]; if (v === 0) continue; const o = i * 128; for (let j = 0; j < 128; j++) z[j] += v * m.d1[o + j]; }
    for (let j = 0; j < 128; j++) if (z[j] < 0) z[j] = 0;
    const lg = new Float32Array(13);
    for (let k = 0; k < 13; k++) { let s = m.e2[k]; for (let j = 0; j < 128; j++) s += z[j] * m.d2[j * 13 + k]; lg[k] = s; }
    const mx = Math.max(...lg); let sum = 0;
    for (let k = 0; k < 13; k++) { lg[k] = Math.exp(lg[k] - mx); sum += lg[k]; }
    for (let k = 0; k < 13; k++) lg[k] /= sum;
    return lg;
  }

  // ------------------------------------------------------------------ the picture
  function grayOf(img, maxSide) {
    const s = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * s)), h = Math.max(1, Math.round(img.naturalHeight * s));
    const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
    const cx = cv.getContext("2d", { willReadFrequently: true });
    cx.fillStyle = "#fff"; cx.fillRect(0, 0, w, h);       // (a transparent picture: on white)
    cx.drawImage(img, 0, 0, w, h);
    const d = cx.getImageData(0, 0, w, h).data, g = new Float32Array(w * h);
    for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2]) / 255;
    return { g, w, h, s };
  }
  // one square, area-averaged to 32 x 32: each output cell is the mean of the pixels whose centres fall in it
  function tile(P, x0, y0, tw, th) {
    const { g, w: W, h: H } = P, sum = new Float64Array(N * N), cnt = new Float64Array(N * N);
    const xa = Math.max(0, Math.floor(x0) - 1), xb = Math.min(W, Math.ceil(x0 + tw) + 1);
    const ya = Math.max(0, Math.floor(y0) - 1), yb = Math.min(H, Math.ceil(y0 + th) + 1);
    const cxs = new Int32Array(xb - xa);
    for (let x = xa; x < xb; x++) cxs[x - xa] = Math.floor((x + 0.5 - x0) / tw * N);
    for (let y = ya; y < yb; y++) {
      const cy = Math.floor((y + 0.5 - y0) / th * N); if (cy < 0 || cy >= N) continue;
      for (let x = xa; x < xb; x++) {
        const cx = cxs[x - xa]; if (cx < 0 || cx >= N) continue;
        const k = cy * N + cx; sum[k] += g[y * W + x]; cnt[k]++;
      }
    }
    const t = new Float32Array(N * N);
    for (let k = 0; k < N * N; k++) t[k] = cnt[k] ? sum[k] / cnt[k] : 0;
    let ring = 0, n = 0;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (y < 2 || y >= N - 2 || x < 2 || x >= N - 2) { ring += t[y * N + x]; n++; }
    ring /= n;
    const out = new Float32Array(N * N * 2);
    for (let k = 0; k < N * N; k++) { out[2 * k] = t[k]; out[2 * k + 1] = t[k] - ring; }
    return out;
  }
  // The board: a checkerboard's inner lines are edges whose sign flips from square to square, so a column
  // (or row) on one of them has both strong positive and strong negative gradients. Look for 7 such lines,
  // evenly spaced, and as sharp as possible against the lines halfway between them.
  function profile(P, axis, a0, a1) {
    const { g, w, h } = P, n = axis === "x" ? w : h, pos = new Float64Array(n), neg = new Float64Array(n);
    if (axis === "x") {
      for (let y = Math.max(0, a0); y < Math.min(h, a1); y++) for (let x = 1; x < w - 1; x++) {
        const d = g[y * w + x + 1] - g[y * w + x - 1]; if (d > 0) pos[x] += d; else neg[x] -= d;
      }
    } else {
      for (let y = 1; y < h - 1; y++) for (let x = Math.max(0, a0); x < Math.min(w, a1); x++) {
        const d = g[(y + 1) * w + x] - g[(y - 1) * w + x]; if (d > 0) pos[y] += d; else neg[y] -= d;
      }
    }
    const p = new Float64Array(n);
    for (let i = 0; i < n; i++) p[i] = Math.sqrt(pos[i] * neg[i]);
    return p;
  }
  function bestLines(p, dMin, dMax) {
    const n = p.length, at = v => { const i = Math.round(v); let m = 0; for (let k = i - 1; k <= i + 1; k++) if (k >= 0 && k < n && p[k] > m) m = p[k]; return m; };
    let best = null;
    for (let d = Math.max(4, dMin); d <= dMax; d += 0.5) {
      for (let o = -d + 1; o + 8 * d <= n + d - 1; o += 1) {
        let on = 0, mid = 0;
        for (let k = 1; k <= 7; k++) { const v = o + k * d; if (v < 1 || v > n - 2) { on = -1; break; } on += at(v); }
        if (on < 0) continue;
        for (let k = 0; k < 8; k++) { const v = o + (k + 0.5) * d; if (v >= 0 && v < n) mid += at(v); }
        const score = on - 1.1 * mid * 7 / 8;
        if (!best || score > best.score) best = { o, d, score, on };
      }
    }
    return best;
  }
  function findBoard(P) {
    const { w, h } = P, side = Math.min(w, h);
    let px = profile(P, "x", 0, h), bx = bestLines(px, side / 8 / 4, Math.max(w, h) / 8 + 1);
    if (!bx) return null;
    let py = profile(P, "y", Math.max(0, Math.round(bx.o)), Math.round(bx.o + 8 * bx.d));
    let by = bestLines(py, bx.d * 0.85, bx.d * 1.15);
    if (!by) return null;
    px = profile(P, "x", Math.max(0, Math.round(by.o)), Math.round(by.o + 8 * by.d));     // again, only across the board's rows
    bx = bestLines(px, by.d * 0.85, by.d * 1.15) || bx;
    const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
    const strength = Math.min(bx.on / 7 / (mean(px) + 1e-6), by.on / 7 / (mean(py) + 1e-6));
    // The lines can be one square off (the board's outer edge against the page looks like one more line).
    // Of the box and its neighbours one square away, keep the one whose squares alternate light and dark
    // most cleanly: measured at the squares' corners, which pieces rarely cover.
    let best = null;
    for (const sy of [-1, 0, 1]) for (const sx of [-1, 0, 1]) {
      const x = bx.o + sx * bx.d, y = by.o + sy * by.d;
      if (x < -bx.d * 0.25 || y < -by.d * 0.25 || x + 8 * bx.d > w + bx.d * 0.25 || y + 8 * by.d > h + by.d * 0.25) continue;
      const sc = checker(P, x, y, bx.d, by.d);
      if (!best || sc > best.sc + (sx || sy ? 0.05 : 0)) best = { x, y, sc };
    }
    return { x: best ? best.x : bx.o, y: best ? best.y : by.o, w: 8 * bx.d, h: 8 * by.d, strength };
  }
  function checker(P, x0, y0, dx, dy) {
    // patch means from an integral image, so a hatched (book-style) square counts as its average grey
    if (!P.ii) {
      const { g, w, h } = P, ii = new Float64Array((w + 1) * (h + 1));
      for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += g[y * w + x]; ii[(y + 1) * (w + 1) + x + 1] = ii[y * (w + 1) + x + 1] + row; } }
      P.ii = ii;
    }
    const { w, h, ii } = P, W1 = w + 1;
    const patch = (xa, ya, xb, yb) => {
      xa = Math.max(0, Math.min(w, Math.round(xa))); xb = Math.max(0, Math.min(w, Math.round(xb)));
      ya = Math.max(0, Math.min(h, Math.round(ya))); yb = Math.max(0, Math.min(h, Math.round(yb)));
      const n = (xb - xa) * (yb - ya); if (n <= 0) return 0.5;
      return (ii[yb * W1 + xb] - ii[ya * W1 + xb] - ii[yb * W1 + xa] + ii[ya * W1 + xa]) / n;
    };
    const vals = [[], []], q = 0.24;
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const sx = x0 + c * dx, sy = y0 + r * dy;
      const v = (patch(sx + 0.04 * dx, sy + 0.04 * dy, sx + q * dx, sy + q * dy) + patch(sx + (1 - q) * dx, sy + 0.04 * dy, sx + 0.96 * dx, sy + q * dy) +
                 patch(sx + 0.04 * dx, sy + (1 - q) * dy, sx + q * dx, sy + 0.96 * dy) + patch(sx + (1 - q) * dx, sy + (1 - q) * dy, sx + 0.96 * dx, sy + 0.96 * dy)) / 4;
      vals[(r + c) % 2].push(v);
    }
    const m = a => a.reduce((s, v) => s + v, 0) / a.length;
    const sd = a => { const mu = m(a); return Math.sqrt(a.reduce((s, v) => s + (v - mu) ** 2, 0) / a.length); };
    return Math.abs(m(vals[0]) - m(vals[1])) / (sd(vals[0]) + sd(vals[1]) + 0.02);
  }

  // ------------------------------------------------------------------ reading the squares
  async function read() {
    if (!pic) return;
    const m = await loadModel();
    const P = pic.full, b = pic.box, tw = b.w / 8, th = b.h / 8;
    const cls = [], conf = [];
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      const t = tile(P, b.x + c * tw, b.y + r * th, tw, th), mir = new Float32Array(t.length);
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const a = (y * N + x) * 2, z = (y * N + N - 1 - x) * 2; mir[z] = t[a]; mir[z + 1] = t[a + 1]; }
      const p1 = classify(m, t), p2 = classify(m, mir), pr = p1.map((v, i) => (v + p2[i]) / 2);      // (and its mirror image: a piece mirrored is the same piece)
      let k = 0; for (let i = 1; i < 13; i++) if (pr[i] > pr[k]) k = i;
      cls.push(CLASSES[k]); conf.push(pr[k]);
    }
    result = { cls, conf };
    // which way up: White's pieces (pawns above all) nearer the bottom of the picture, unless the picture says otherwise
    let ws = 0, bs = 0, wn = 0, bn = 0;
    cls.forEach((p, i) => { if (!p) return; const r = Math.floor(i / 8), wgt = p[1] === "P" ? 2 : p[1] === "K" ? 1.5 : 1;
      if (p[0] === "w") { ws += r * wgt; wn += wgt; } else { bs += r * wgt; bn += wgt; } });
    if (!pic.bottomSet && wn && bn) bottom = ws / wn < bs / bn - 0.4 ? "b" : "w";
    paint();
  }
  function fen() {
    if (!result) return null;
    const board = Array.from({ length: 8 }, () => Array(8).fill(""));       // [rank 8..1][file a..h]
    result.cls.forEach((p, i) => {
      const r = Math.floor(i / 8), c = i % 8;
      if (bottom === "w") board[r][c] = p; else board[7 - r][7 - c] = p;
    });
    const rows = board.map(row => { let s = "", gap = 0; for (const p of row) { if (!p) { gap++; continue; } if (gap) { s += gap; gap = 0; } s += p[0] === "w" ? p[1] : p[1].toLowerCase(); } return s + (gap || ""); });
    let cas = "";
    const at = (f, r) => board[8 - r]["abcdefgh".indexOf(f)];
    if (at("e", 1) === "wK") { if (at("h", 1) === "wR") cas += "K"; if (at("a", 1) === "wR") cas += "Q"; }
    if (at("e", 8) === "bK") { if (at("h", 8) === "bR") cas += "k"; if (at("a", 8) === "bR") cas += "q"; }
    return `${rows.join("/")} ${turn} ${cas || "-"} - 0 1`;
  }
  function kinglessNote(f) {
    const place = f.split(" ")[0], none = [!place.includes("K") && "White", !place.includes("k") && "Black"].filter(Boolean);
    return none.length ? `<br>${none.join(" and ")} ${none.length > 1 ? "have" : "has"} no king: a side without a king can't be checked, and loses when all its pieces are captured.` : "";
  }
  function problems(f) {
    const place = f.split(" ")[0], count = ch => [...place].filter(x => x === ch).length, out = [];
    // Any position is fine: a side may have no king (it can't be checked, and loses when all its pieces are captured),
    // and pawns may stand anywhere.
    if (count("K") > 1 || count("k") > 1) out.push("a side can have at most one king");
    if (![...place].some(x => /[a-z]/.test(x)) || ![...place].some(x => /[A-Z]/.test(x))) out.push("each side needs at least one piece");
    const c = new (window.Chess)(); const v = c.validate_fen(f);
    if (!out.length && !v.valid) out.push(v.error);
    if (!out.length) { c.load(f); const opp = new (window.Chess)(f.replace(/ [wb] /, turn === "w" ? " b " : " w ")); if (opp.in_check()) out.push(`the side not to move (${turn === "w" ? "Black" : "White"}) is in check: change who is to move`); }
    return out;
  }

  // ------------------------------------------------------------------ the sheet
  function paint() {
    const B = sheet.body;
    if (!pic) { B.innerHTML = ""; return; }
    const f = fen(), probs = f ? problems(f) : [];
    const unsure = result ? result.conf.filter(c => c < 0.8).length : 0, pieces = result ? result.cls.filter(Boolean).length : 0;
    $(".ph-board", B).innerHTML = f ? T.miniBoard(f, { orient: bottom }) : '<p class="tip">Reading the squares…</p>';
    // (the preview is drawn the way the picture is, so its squares are in the picture's order)
    if (result) $$(".ph-board .mini-board i", B).forEach((el, i) => el.classList.toggle("unsure", result.conf[i] < 0.8));
    $(".ph-stat", B).innerHTML = !result ? "" : `Read ${pieces} piece${pieces === 1 ? "" : "s"}` + (unsure ? `. <b>${unsure} square${unsure === 1 ? "" : "s"} unsure</b> (outlined): check them, and fix any mistake in the editor.` : ".") +
      (probs.length ? `<br><span class="ph-bad">Not a legal position yet: ${esc(probs[0])}.</span>` : "") +
      (f && !probs.length ? kinglessNote(f) : "");
    B.querySelectorAll("[data-bottom]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.bottom === bottom)));
    B.querySelectorAll("[data-turn]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.turn === turn)));
    $("[data-ph=analyse]", B).disabled = !f || probs.length > 0;
    $("[data-ph=edit]", B).disabled = !f;
    placeBox();
  }
  function placeBox() {
    const B = sheet.body, img = $(".ph-img", B), box = $(".ph-box", B); if (!img || !pic) return;
    const k = img.clientWidth / pic.full.w;
    Object.assign(box.style, { left: pic.box.x * k + "px", top: pic.box.y * k + "px", width: pic.box.w * k + "px", height: pic.box.h * k + "px" });
  }
  function build() {
    sheet.body.innerHTML = `<div class="ph">
      <div class="ph-left">
        <div class="ph-stage"><img class="ph-img" alt="Your picture"><div class="ph-box" tabindex="0" aria-label="The board's outline: drag to move, drag a corner to resize">
          <i class="ph-grid"></i><b data-h="nw"></b><b data-h="ne"></b><b data-h="sw"></b><b data-h="se"></b></div></div>
        <p class="tip">The outline should sit exactly on the board's outer edges. Drag it, or drag a corner, if it doesn't.</p>
      </div>
      <div class="ph-right">
        <div class="ph-board"></div>
        <p class="ph-stat" role="status"></p>
        <div class="ph-opt"><span>At the bottom of the picture</span><div class="ph-pair"><button class="chip" data-bottom="w">White</button><button class="chip" data-bottom="b">Black</button></div></div>
        <div class="ph-opt"><span>To move</span><div class="ph-pair"><button class="chip" data-turn="w">White</button><button class="chip" data-turn="b">Black</button></div></div>
        <div class="ph-btns"><button class="btn big" data-ph="edit">Fix in the editor</button><button class="btn big primary" data-ph="analyse">Open in analysis</button></div>
        <button class="btn ghost ph-other" data-ph="other">Choose another picture</button>
      </div></div>`;
    const B = sheet.body;
    B.addEventListener("click", e => {
      const t = e.target.closest("button"); if (!t) return;
      if (t.dataset.bottom) { bottom = t.dataset.bottom; pic.bottomSet = true; paint(); }
      else if (t.dataset.turn) { turn = t.dataset.turn; paint(); }
      else if (t.dataset.ph === "analyse") {
        const f = fen(); if (!f || problems(f).length) return;
        sheet.close(); T.loadPosition(f, [], "Position from a picture"); if (bottom !== (T.state().orient)) T.setOrient(bottom);
        toast("Opened on the analysis board", 1600);
      } else if (t.dataset.ph === "edit") {
        const f = fen(); if (!f) return;
        sheet.close(); T.editor._set(f, turn); T.editor.open();
      } else if (t.dataset.ph === "other") chooseFile();
    });
    // dragging the outline
    const box = $(".ph-box", B);
    box.addEventListener("pointerdown", e => {
      e.preventDefault(); box.setPointerCapture(e.pointerId);
      const k = $(".ph-img", B).clientWidth / pic.full.w, h = e.target.dataset.h, s = { ...pic.box }, x0 = e.clientX, y0 = e.clientY;
      const move = ev => {
        const dx = (ev.clientX - x0) / k, dy = (ev.clientY - y0) / k, b = { ...s };
        if (!h) { b.x += dx; b.y += dy; }
        else {
          if (h.includes("w")) { b.x = s.x + dx; b.w = s.w - dx; } if (h.includes("e")) b.w = s.w + dx;
          if (h.includes("n")) { b.y = s.y + dy; b.h = s.h - dy; } if (h.includes("s")) b.h = s.h + dy;
          if (b.w < 32) b.w = 32; if (b.h < 32) b.h = 32;
        }
        pic.box = b; placeBox();
        clearTimeout(runTimer); runTimer = setTimeout(read, 220);
      };
      const up = () => { box.removeEventListener("pointermove", move); box.removeEventListener("pointerup", up); };
      box.addEventListener("pointermove", move); box.addEventListener("pointerup", up);
    });
    box.addEventListener("keydown", e => {           // arrows move the outline; with Shift they resize it
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!d) return;
      e.preventDefault(); const step = Math.max(1, pic.full.w / 400);
      if (e.shiftKey) { pic.box.w += d[0] * step; pic.box.h += d[1] * step; } else { pic.box.x += d[0] * step; pic.box.y += d[1] * step; }
      placeBox(); clearTimeout(runTimer); runTimer = setTimeout(read, 220);
    });
    window.addEventListener("resize", placeBox);
  }

  async function openPicture(file) {
    if (!file || !/^image\//.test(file.type)) { toast("That isn't a picture", 1800); return; }
    const url = URL.createObjectURL(file), img = new Image();
    img.src = url;
    try { await img.decode(); } catch (e) { toast("That picture can't be opened", 2000); return; }
    if (!sheet.body.firstChild) build();
    const full = grayOf(img, 1600), small = grayOf(img, 700);
    const found = findBoard(small), k = full.w / small.w;
    const box = found && found.strength > 1.6 ? { x: found.x * k, y: found.y * k, w: found.w * k, h: found.h * k }
      : { x: 0, y: 0, w: full.w, h: full.h };                       // (nothing clear: the whole picture, to adjust by hand)
    pic = { full, box, bottomSet: false }; result = null; bottom = "w"; turn = "w";
    const im = $(".ph-img", sheet.body); im.onload = () => placeBox(); im.src = url;
    sheet.open(); paint();
    try { await read(); }
    catch (e) { $(".ph-stat", sheet.body).textContent = "The square reader couldn't load. Reload the page and try again."; }
  }
  function chooseFile() {
    const inp = document.createElement("input"); inp.type = "file"; inp.accept = "image/*";
    inp.onchange = () => openPicture(inp.files[0]); inp.click();
  }
  if (T.hub) T.hub.add({ order: 62, title: "Position from a picture", desc: "A screenshot or a diagram, onto the analysis board", open: chooseFile,
    icon: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="15" rx="3"/><circle cx="12" cy="12.5" r="3.6"/><path d="M8 5l1.4-2h5.2L16 5"/></svg>' });
  T.photo = { open: chooseFile, openPicture, read, state: () => ({ fen: fen(), box: pic && { ...pic.box }, conf: result && result.conf.slice(), cls: result && result.cls.slice(), bottom, size: pic && [pic.full.w, pic.full.h] }) };

  // the Import sheet's button, pasting a picture anywhere, and dropping one on the page
  const imp = $("#importPhoto"); if (imp) imp.onclick = () => { $("#importSheet").hidden = true; chooseFile(); };
  document.addEventListener("paste", e => {
    const item = [...(e.clipboardData?.items || [])].find(i => i.type.startsWith("image/"));
    if (!item) return;
    const t = e.target; if (t && t.matches && t.matches("input:not([type]), input[type=text], [contenteditable]")) return;
    e.preventDefault(); $("#importSheet").hidden = true; openPicture(item.getAsFile());
  });
  document.addEventListener("dragover", e => { if ([...(e.dataTransfer?.items || [])].some(i => i.type.startsWith("image/"))) e.preventDefault(); });
  document.addEventListener("drop", e => {
    const f = [...(e.dataTransfer?.files || [])].find(x => x.type.startsWith("image/")); if (!f) return;
    e.preventDefault(); openPicture(f);
  });
})();
