/* Card effects: the light, particles and motion of spell cards (static/features/cards.js asks for them).

   One canvas over the page, drawn only while an effect is playing: particles come from a pool, their glow is a
   picture drawn once per colour, light adds up ("lighter"), and the loop stops the moment the last spark fades, so a
   still board costs nothing. Settings, Spell cards, Card effects: Cinematic, Light (fewer particles) or Off. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const S = T.S;

  const level = () => (S.cardsAnim === false || matchMedia("(prefers-reduced-motion: reduce)").matches ? "off" : S.cardsFx === "lite" ? "lite" : S.cardsFx === "off" ? "off" : "full");
  const amount = n => Math.max(1, Math.round(n * (level() === "lite" ? 0.35 : 1)));
  const CAP = () => (level() === "lite" ? 260 : 1100);

  // ---------------------------------------------------------------- the canvas
  let cv = null, ctx = null, W = 0, H = 0, raf = 0, prev = 0;
  function canvas() {
    if (cv) return;
    cv = document.createElement("canvas");
    cv.id = "cardFxCanvas"; cv.setAttribute("aria-hidden", "true");
    document.body.appendChild(cv);
    ctx = cv.getContext("2d");
    size();
    addEventListener("resize", size);
  }
  function size() {
    if (!cv) return;
    const dpr = Math.min(1.5, devicePixelRatio || 1);
    W = innerWidth; H = innerHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`; };

  // glow pictures, made once per colour: a hot white core inside the colour's halo
  const SPR = new Map();
  function glow(hex) {
    let c = SPR.get(hex);
    if (c) return c;
    c = document.createElement("canvas"); c.width = c.height = 64;
    const g = c.getContext("2d"), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, "rgba(255,255,255,1)"); r.addColorStop(0.16, rgba(hex, 0.95)); r.addColorStop(0.42, rgba(hex, 0.32)); r.addColorStop(1, rgba(hex, 0));
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
    SPR.set(hex, c); return c;
  }
  let FLAKE = null, SMOKE = null;
  function flakeSprite() {
    if (FLAKE) return FLAKE;
    FLAKE = document.createElement("canvas"); FLAKE.width = FLAKE.height = 32;
    const g = FLAKE.getContext("2d");
    g.translate(16, 16); g.strokeStyle = "rgba(235,250,255,.95)"; g.lineWidth = 1.6; g.lineCap = "round";
    for (let k = 0; k < 6; k++) { g.rotate(Math.PI / 3); g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -12); g.moveTo(0, -7); g.lineTo(-3.5, -10); g.moveTo(0, -7); g.lineTo(3.5, -10); g.stroke(); }
    return FLAKE;
  }
  function smokeSprite() {
    if (SMOKE) return SMOKE;
    SMOKE = document.createElement("canvas"); SMOKE.width = SMOKE.height = 64;
    const g = SMOKE.getContext("2d"), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, "rgba(40,38,44,.55)"); r.addColorStop(0.6, "rgba(30,28,34,.25)"); r.addColorStop(1, "rgba(20,20,24,0)");
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
    return SMOKE;
  }

  // ---------------------------------------------------------------- particles and shapes
  // particle: {x, y, vx, vy, age, life, s0, s1, col, kind: glow|spark|flake|shard|smoke|card, drag, grav, rot, vr, a, seek}
  const P = [], FX = [], EM = [];
  function add(p) { if (P.length < CAP()) P.push(p); }
  function burst(x, y, o) {
    const n = amount(o.n || 20);
    for (let i = 0; i < n; i++) {
      const a = (o.angle ?? 0) + (o.spread ?? Math.PI * 2) * (o.spread ? Math.random() - 0.5 : Math.random());
      const sp = (o.speed || 120) * (0.35 + Math.random() * 0.85);
      const r0 = (o.radius || 0) * Math.sqrt(Math.random());
      const ra = Math.random() * Math.PI * 2;
      add({ x: x + Math.cos(ra) * r0, y: y + Math.sin(ra) * r0, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, age: -(o.delay || 0) - Math.random() * (o.jitter || 0),
        life: (o.life || 0.8) * (0.7 + Math.random() * 0.6), s0: o.size || 10, s1: o.size1 ?? 0, col: o.color || "#ffffff", kind: o.kind || "glow",
        drag: o.drag ?? 2.2, grav: o.grav || 0, rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * (o.spin || 0), a: o.alpha ?? 1 });
    }
  }
  // particles that fly from around a point into it
  function implode(x, y, o) {
    const n = amount(o.n || 30);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, r = (o.radius || 60) * (0.6 + Math.random() * 0.6), life = (o.life || 0.5) * (0.8 + Math.random() * 0.4);
      add({ x: x + Math.cos(a) * r, y: y + Math.sin(a) * r, vx: -Math.cos(a) * r / life, vy: -Math.sin(a) * r / life, age: -Math.random() * 0.12,
        life, s0: o.size || 8, s1: (o.size || 8) * 0.3, col: o.color, kind: o.kind || "glow", drag: 0, grav: 0, rot: 0, vr: 0, a: 1 });
    }
  }
  const ring = (x, y, o) => FX.push({ k: "ring", x, y, t: -(o.delay || 0), life: o.life || 0.6, r0: o.r0 || 4, r1: o.r1 || 80, w: o.w || 3, col: o.color || "#ffffff" });
  const flash = (x, y, o) => FX.push({ k: "flash", x, y, t: -(o.delay || 0), life: o.life || 0.35, r: o.r || 160, col: o.color || "#ffffff", a: o.a ?? 0.55 });
  const beam = (x, y, o) => FX.push({ k: "beam", x, y, t: -(o.delay || 0), life: o.life || 0.9, w: o.w || 40, h: o.h || 300, col: o.color || "#ffffff" });
  const bolt = (x1, y1, x2, y2, o) => FX.push({ k: "bolt", x1, y1, x2, y2, t: -(o.delay || 0), life: o.life || 0.35, col: o.color || "#ffffff", jag: o.jag ?? 0.22, pts: null, n: 0 });
  // an emitter: particles over time (a stream along a curve, a spiral, wind)
  const emit = o => EM.push({ t: -(o.delay || 0), life: o.life || 0.6, acc: 0, ...o });

  function frame(now) {
    raf = 0;
    const dt = prev ? Math.min(0.05, (now - prev) / 1000) : 1 / 60; prev = now;
    ctx.clearRect(0, 0, W, H);
    // emitters
    for (let i = EM.length - 1; i >= 0; i--) {
      const e = EM[i]; e.t += dt;
      if (e.t < 0) continue;
      if (e.t > e.life) { EM.splice(i, 1); continue; }
      e.acc += amount(e.rate) * dt;
      while (e.acc >= 1) { e.acc -= 1; e.spawn(e.t / e.life, e); }
    }
    // smoke under the light
    ctx.globalCompositeOperation = "source-over";
    for (const p of P) if (p.kind === "smoke" && p.age > 0) {
      const k = p.age / p.life, s = p.s0 + (p.s1 - p.s0) * k;
      ctx.globalAlpha = p.a * (1 - k) * Math.min(1, p.age * 8);
      ctx.drawImage(smokeSprite(), p.x - s / 2, p.y - s / 2, s, s);
    }
    ctx.globalCompositeOperation = "lighter";
    for (let i = P.length - 1; i >= 0; i--) {
      const p = P[i]; p.age += dt;
      if (p.age < 0) continue;
      if (p.age >= p.life) { P[i] = P[P.length - 1]; P.pop(); continue; }
      if (p.path) {                     // along its curve (a quadratic Bezier), easing in and out
        const t0 = p.age / p.life, t = t0 * t0 * (3 - 2 * t0), u = 1 - t, [a, c, b] = p.path, x = u * u * a.x + 2 * u * t * c.x + t * t * b.x, y = u * u * a.y + 2 * u * t * c.y + t * t * b.y;
        p.vx = (x - p.x) / Math.max(dt, 0.001); p.vy = (y - p.y) / Math.max(dt, 0.001); p.x = x; p.y = y;
      } else {
        const f = Math.exp(-p.drag * dt);
        p.vx *= f; p.vy *= f; p.vy += p.grav * dt;
        p.x += p.vx * dt; p.y += p.vy * dt;
      }
      p.rot += p.vr * dt;
      if (p.kind === "smoke") continue;
      const k = p.age / p.life, s = p.s0 + (p.s1 - p.s0) * k, a = p.a * (k < 0.15 ? k / 0.15 : 1 - (k - 0.15) / 0.85);
      ctx.globalAlpha = Math.max(0, a);
      if (p.kind === "glow") ctx.drawImage(glow(p.col), p.x - s / 2, p.y - s / 2, s, s);
      else if (p.kind === "spark") {
        ctx.strokeStyle = p.col; ctx.lineWidth = Math.max(0.6, s * 0.18); ctx.lineCap = "round";
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx * 0.045, p.y - p.vy * 0.045); ctx.stroke();
        ctx.drawImage(glow(p.col), p.x - s / 2, p.y - s / 2, s, s);
      } else if (p.kind === "flake") {
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.drawImage(flakeSprite(), -s / 2, -s / 2, s, s); ctx.restore();
      } else if (p.kind === "shard" || p.kind === "card") {
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = p.col;
        if (p.kind === "card") { ctx.globalAlpha *= 0.9; ctx.fillRect(-s * 0.36, -s / 2, s * 0.72, s); ctx.strokeStyle = "rgba(255,255,255,.8)"; ctx.lineWidth = 1; ctx.strokeRect(-s * 0.36, -s / 2, s * 0.72, s); }
        else { ctx.beginPath(); ctx.moveTo(0, -s / 2); ctx.lineTo(s * 0.32, s / 2); ctx.lineTo(-s * 0.32, s * 0.3); ctx.closePath(); ctx.fill(); }
        ctx.restore();
      }
    }
    // rings, flashes, beams, lightning
    for (let i = FX.length - 1; i >= 0; i--) {
      const e = FX[i]; e.t += dt;
      if (e.t < 0) continue;
      if (e.t >= e.life) { FX.splice(i, 1); continue; }
      const k = e.t / e.life;
      if (e.k === "ring") {
        const ease = 1 - Math.pow(1 - k, 3), r = e.r0 + (e.r1 - e.r0) * ease;
        ctx.globalAlpha = (1 - k) * 0.9; ctx.strokeStyle = e.col; ctx.lineWidth = e.w * (1 - k * 0.7);
        ctx.beginPath(); ctx.arc(e.x, e.y, Math.max(0.1, r), 0, Math.PI * 2); ctx.stroke();
      } else if (e.k === "flash") {
        const g = ctx.createRadialGradient(e.x, e.y, 0, e.x, e.y, e.r);
        g.addColorStop(0, rgba(e.col, e.a * (1 - k))); g.addColorStop(1, rgba(e.col, 0));
        ctx.globalAlpha = 1; ctx.fillStyle = g; ctx.fillRect(e.x - e.r, e.y - e.r, e.r * 2, e.r * 2);
      } else if (e.k === "beam") {
        const a = k < 0.2 ? k / 0.2 : 1 - (k - 0.2) / 0.8, w = e.w * (0.6 + 0.4 * Math.sin(Math.min(1, k * 2) * Math.PI / 2));
        const g = ctx.createLinearGradient(e.x - w / 2, 0, e.x + w / 2, 0);
        g.addColorStop(0, rgba(e.col, 0)); g.addColorStop(0.5, rgba(e.col, 0.55 * a)); g.addColorStop(1, rgba(e.col, 0));
        ctx.globalAlpha = 1; ctx.fillStyle = g; ctx.fillRect(e.x - w / 2, e.y - e.h, w, e.h);
        ctx.fillStyle = rgba("#ffffff", 0.35 * a); ctx.fillRect(e.x - w * 0.08, e.y - e.h, w * 0.16, e.h);
      } else if (e.k === "bolt") {
        if (!e.pts || e.n++ % 2 === 0) {          // the path flickers: a new jag every other frame
          const n = 9, dx = e.x2 - e.x1, dy = e.y2 - e.y1, len = Math.hypot(dx, dy), nx = -dy / len, ny = dx / len;
          e.pts = [[e.x1, e.y1]];
          for (let j = 1; j < n; j++) { const t = j / n, o = (Math.random() - 0.5) * len * e.jag * Math.sin(t * Math.PI); e.pts.push([e.x1 + dx * t + nx * o, e.y1 + dy * t + ny * o]); }
          e.pts.push([e.x2, e.y2]);
        }
        const a = 1 - k;
        for (const [w, col, al] of [[9, e.col, 0.18], [3.2, e.col, 0.7], [1.2, "#ffffff", 0.95]]) {
          ctx.globalAlpha = al * a; ctx.strokeStyle = col; ctx.lineWidth = w; ctx.lineJoin = "round"; ctx.lineCap = "round";
          ctx.beginPath(); e.pts.forEach(([x, y], j) => (j ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
        }
      }
    }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
    if (P.length || FX.length || EM.length) raf = requestAnimationFrame(frame);
    else { prev = 0; ctx.clearRect(0, 0, W, H); cv.style.visibility = "hidden"; }
  }
  function kick() {
    canvas();
    cv.style.visibility = "visible";
    if (!raf) { prev = 0; raf = requestAnimationFrame(frame); }
  }

  // ---------------------------------------------------------------- where things are
  function boardRect() { const b = T.boardEl && T.boardEl(); return b ? b.getBoundingClientRect() : { left: W / 2 - 200, top: H / 2 - 200, width: 400, height: 400 }; }
  function sq(s) { const b = boardRect(), [c, r] = T.colRow(s), q = b.width / 8; return { x: b.left + (c + 0.5) * q, y: b.top + (r + 0.5) * q, q }; }
  const mid = () => { const b = boardRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, q: b.width / 8, w: b.width, h: b.height, b }; };
  const centre = el => { if (!el) return null; const r = el.getBoundingClientRect(); return r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2, r } : null; };
  // a stream of light along a curve from a to b (Tempo flowing, cards flying)
  function stream(a, b, o) {
    if (!a || !b) return;
    const cx = (a.x + b.x) / 2 + (b.y - a.y) * (o.bend ?? 0.25), cy = (a.y + b.y) / 2 - (b.x - a.x) * (o.bend ?? 0.25) - 30;
    emit({ life: o.life || 0.45, rate: o.rate || 90, delay: o.delay || 0, spawn: () => {
      const travel = o.travel || 0.42;
      add({ x: a.x + (Math.random() - 0.5) * 10, y: a.y + (Math.random() - 0.5) * 10, vx: 0, vy: 0, age: 0, life: travel, s0: o.size || 10, s1: (o.size || 10) * 0.4,
        col: o.color, kind: o.kind || "glow", drag: 0, grav: 0, rot: 0, vr: 0, a: 1, path: [a, { x: cx, y: cy }, b] });
    } });
  }
  // a short shake of the board: a heavy card landing
  function shake(power = 6, ms = 360) {
    if (level() === "off") return;
    const b = T.boardEl && T.boardEl(); if (!b || !b.animate) return;
    const k = [];
    for (let i = 0; i <= 8; i++) { const d = power * (1 - i / 8); k.push({ translate: `${((Math.random() - 0.5) * 2 * d).toFixed(1)}px ${((Math.random() - 0.5) * 2 * d).toFixed(1)}px` }); }
    k[k.length - 1] = { translate: "0px 0px" };
    b.animate(k, { duration: ms, easing: "ease-out" });
  }

  // ---------------------------------------------------------------- the effects of each card
  const C = { ice: "#9FDFFF", white: "#FFFFFF", gold: "#FFD166", amber: "#FFB347", ember: "#FF7A3D", red: "#FF4F4F", teal: "#6BF0E0",
    violet: "#9D7BFF", green: "#9BE37D", blue: "#7EC8FF", rose: "#FF8FB1", void: "#7A4DFF" };
  const RECIPES = {
    frost(s) {
      const p = sq(s);
      flash(p.x, p.y, { r: p.q * 1.3, col: C.ice, a: 0.6 });
      ring(p.x, p.y, { r0: p.q * 0.15, r1: p.q * 0.85, w: 3, color: C.ice, life: 0.55 });
      burst(p.x, p.y, { n: 18, kind: "flake", color: C.ice, speed: p.q * 1.8, size: p.q * 0.32, size1: p.q * 0.12, life: 1.1, drag: 2.6, spin: 4 });
      burst(p.x, p.y, { n: 16, kind: "spark", color: C.ice, speed: p.q * 4, size: 6, life: 0.45, drag: 4 });
      burst(p.x, p.y, { n: 10, kind: "glow", color: "#DDF6FF", speed: p.q * 0.6, size: p.q * 0.5, size1: 0, life: 0.9, radius: p.q * 0.3 });
    },
    blizzard(s, sel, x) {
      const p = sq(s), q = p.q;
      flash(p.x, p.y, { r: q * 3, col: C.ice, a: 0.45, life: 0.6 });
      emit({ life: 0.8, rate: 150, spawn: () => add({ x: p.x - q * 2.2 + Math.random() * q * 1.2, y: p.y - q * 1.8 + Math.random() * q * 3.6, vx: q * (4 + Math.random() * 3), vy: q * (0.6 + Math.random()),
        age: 0, life: 0.75, s0: q * (0.2 + Math.random() * 0.2), s1: q * 0.08, col: C.ice, kind: "flake", drag: 0.8, grav: 0, rot: Math.random() * 6, vr: 6, a: 0.95 }) });
      (x && x.squares || []).forEach((t, k) => setTimeout(() => RECIPES.frost(t), 160 + k * 70));
    },
    aegis(s) {
      const p = sq(s);
      ring(p.x, p.y, { r0: p.q * 0.9, r1: p.q * 0.42, w: 4, color: C.gold, life: 0.5 });
      ring(p.x, p.y, { r0: p.q * 0.3, r1: p.q * 0.95, w: 2.5, color: "#FFE9A8", life: 0.7, delay: 0.18 });
      flash(p.x, p.y, { r: p.q * 1.1, col: C.gold, a: 0.5 });
      for (let k = 0; k < 12; k++) { const a = k / 12 * Math.PI * 2; burst(p.x + Math.cos(a) * p.q * 0.45, p.y + Math.sin(a) * p.q * 0.45, { n: 1, color: C.gold, speed: 6, size: p.q * 0.28, life: 0.9, delay: 0.05 + k * 0.02 }); }
      burst(p.x, p.y, { n: 14, color: "#FFE9A8", speed: p.q * 0.4, grav: -p.q * 1.6, size: p.q * 0.16, life: 1.2, radius: p.q * 0.4, drag: 1 });
    },
    phalanx(s, sel, x) {
      const sqs = x && x.squares || [];
      sqs.forEach((t, k) => setTimeout(() => RECIPES.aegis(t), k * 60));
      for (let i = 1; i < sqs.length; i++) { const a = sq(sqs[i - 1]), b = sq(sqs[i]); bolt(a.x, a.y, b.x, b.y, { color: C.gold, jag: 0.06, life: 0.55, delay: 0.1 }); }
    },
    haste(s, sel, x, side) {
      const m = mid();
      flash(m.x, m.y, { r: m.w * 0.7, col: C.amber, a: 0.28, life: 0.4 });
      bolt(m.b.left + m.w * 0.05, m.b.top + m.h * 0.2, m.b.left + m.w * 0.95, m.b.top + m.h * 0.72, { color: C.amber, life: 0.32 });
      bolt(m.b.left + m.w * 0.12, m.b.top + m.h * 0.78, m.b.left + m.w * 0.9, m.b.top + m.h * 0.3, { color: "#FFE08A", life: 0.3, delay: 0.08 });
      emit({ life: 0.4, rate: 120, spawn: () => { const y = m.b.top + Math.random() * m.h; add({ x: m.b.left - 10, y, vx: m.w * 3.2, vy: 0, age: 0, life: 0.32, s0: 9, s1: 2, col: C.amber, kind: "spark", drag: 0, grav: 0, rot: 0, vr: 0, a: 0.9 }); } });
      void side;
    },
    haste2() { const m = mid(); bolt(m.b.left + m.w * 0.2, m.b.top + m.h * 0.1, m.b.left + m.w * 0.8, m.b.top + m.h * 0.9, { color: C.amber, life: 0.25 }); },
    swap(s, sel) {
      const a = sq(sel.a), b = sq(sel.b);
      [a, b].forEach(p => { ring(p.x, p.y, { r0: 3, r1: p.q * 0.8, w: 3, color: C.teal, life: 0.5 }); flash(p.x, p.y, { r: p.q, col: C.teal, a: 0.45 }); });
      stream(a, b, { color: C.teal, bend: 0.35, rate: 120, life: 0.32 });
      stream(b, a, { color: "#BFFFF4", bend: 0.35, rate: 120, life: 0.32 });
    },
    blink(s, sel) {
      const a = sq(sel.from), b = sq(sel.to);
      implode(a.x, a.y, { n: 34, color: C.violet, radius: a.q * 1.1, life: 0.32, size: a.q * 0.3 });
      ring(a.x, a.y, { r0: a.q * 0.9, r1: 2, w: 3, color: C.violet, life: 0.32 });
      ring(b.x, b.y, { r0: 2, r1: b.q * 1.1, w: 3, color: C.violet, life: 0.55, delay: 0.26 });
      flash(b.x, b.y, { r: b.q * 1.4, col: C.violet, a: 0.6, delay: 0.26 });
      burst(b.x, b.y, { n: 30, kind: "spark", color: "#C9B8FF", speed: b.q * 4, size: 7, life: 0.5, delay: 0.26, drag: 3.5 });
    },
    reinforce(s, sel) {
      const p = sq(sel && sel.sq || s);
      beam(p.x, p.y + p.q * 0.45, { w: p.q * 0.9, h: p.q * 4, color: C.green, life: 0.95 });
      ring(p.x, p.y + p.q * 0.3, { r0: 3, r1: p.q * 0.9, w: 3, color: C.green, life: 0.6 });
      burst(p.x, p.y, { n: 24, color: "#D8FFC8", speed: p.q * 0.3, grav: -p.q * 4, size: p.q * 0.18, life: 0.9, radius: p.q * 0.35, drag: 1 });
    },
    knighting(s, sel) {
      const p = sq(sel && sel.sq || s);
      flash(p.x, p.y, { r: p.q * 2.2, col: C.gold, a: 0.65, life: 0.5 });
      for (let k = 0; k < 12; k++) { const a = k / 12 * Math.PI * 2; burst(p.x, p.y, { n: 1, kind: "spark", color: C.gold, angle: a, spread: 0.05, speed: p.q * 5, size: 9, life: 0.7, drag: 2.4 }); }
      ring(p.x, p.y, { r0: 3, r1: p.q * 1.4, w: 4, color: "#FFE9A8", life: 0.65 });
      burst(p.x, p.y - p.q * 0.6, { n: 26, color: C.gold, speed: p.q * 0.8, grav: p.q * 1.2, size: p.q * 0.16, life: 1.1, radius: p.q * 0.4 });
    },
    sabotage(s, sel) { RECIPES.boom(sel && sel.sq || s, C.ember); },
    mine(s) { RECIPES.boom(s, "#FF9A4D"); },
    boom(s, col) {
      const p = sq(s), q = p.q;
      flash(p.x, p.y, { r: q * 2.6, col: "#FFE4B8", a: 0.85, life: 0.28 });
      flash(p.x, p.y, { r: q * 1.6, col, a: 0.7, life: 0.55, delay: 0.04 });
      ring(p.x, p.y, { r0: q * 0.2, r1: q * 2.2, w: 5, color: "#FFF1DA", life: 0.42 });
      burst(p.x, p.y, { n: 46, kind: "spark", color: col, speed: q * 6, size: 8, life: 0.75, drag: 2.2, grav: q * 5 });
      burst(p.x, p.y, { n: 14, kind: "shard", color: "#3A3440", speed: q * 4, size: q * 0.18, life: 0.9, drag: 1.6, grav: q * 9, spin: 14 });
      burst(p.x, p.y, { n: 12, kind: "smoke", speed: q * 0.7, size: q * 0.7, size1: q * 2.2, life: 1.4, grav: -q * 0.8, drag: 1.2, alpha: 0.85, radius: q * 0.3, delay: 0.05 });
      burst(p.x, p.y, { n: 18, color: "#FFD08A", speed: q * 1.4, size: q * 0.4, size1: 0, life: 0.6, drag: 3 });
      shake(7, 380);
    },
    banish(s, sel) {
      const p = sq(sel && sel.sq || s), q = p.q;
      implode(p.x, p.y, { n: 46, color: C.void, radius: q * 1.6, life: 0.42, size: q * 0.34 });
      ring(p.x, p.y, { r0: q * 1.5, r1: q * 0.05, w: 5, color: "#B8A0FF", life: 0.42 });
      flash(p.x, p.y, { r: q * 1.8, col: C.void, a: 0.7, life: 0.4, delay: 0.38 });
      burst(p.x, p.y, { n: 22, kind: "spark", color: "#D9CCFF", speed: q * 4.5, size: 7, life: 0.5, delay: 0.4, drag: 3 });
      setTimeout(() => shake(4, 260), 400);
    },
    ascend(s, sel) {
      const p = sq(sel && sel.sq || s), q = p.q;
      beam(p.x, p.y + q * 0.45, { w: q * 1.2, h: q * 6, color: C.gold, life: 1.1 });
      flash(p.x, p.y, { r: q * 2.4, col: "#FFF4D0", a: 0.8, life: 0.5, delay: 0.15 });
      ring(p.x, p.y, { r0: 3, r1: q * 1.8, w: 4, color: C.gold, life: 0.7, delay: 0.15 });
      burst(p.x, p.y, { n: 40, kind: "spark", color: C.gold, speed: q * 5, size: 8, life: 0.8, delay: 0.15, drag: 2.4, grav: -q });
    },
    rally(s, sel, x) {
      (x && x.squares || []).forEach((t, k) => setTimeout(() => {
        const p = sq(t);
        ring(p.x, p.y + p.q * 0.3, { r0: 2, r1: p.q * 0.6, w: 2, color: C.green, life: 0.4 });
        burst(p.x, p.y + p.q * 0.35, { n: 8, color: "#E8FFE0", speed: p.q * 0.9, grav: p.q * 2, size: p.q * 0.14, life: 0.5, angle: -Math.PI / 2, spread: 2.2 });
      }, k * 55));
    },
    timewarp() {
      const m = mid();
      emit({ life: 0.9, rate: 160, spawn: k => {
        const a = Math.random() * Math.PI * 2, r = m.w * (0.55 - 0.4 * k);
        add({ x: m.x + Math.cos(a) * r, y: m.y + Math.sin(a) * r, vx: -Math.sin(a) * m.w * 0.9, vy: Math.cos(a) * m.w * 0.9, age: 0, life: 0.5, s0: 12, s1: 2, col: C.blue, kind: "spark", drag: 1.5, grav: 0, rot: 0, vr: 0, a: 0.9 });
      } });
      ring(m.x, m.y, { r0: m.w * 0.6, r1: 4, w: 4, color: C.blue, life: 0.8 });
      flash(m.x, m.y, { r: m.w * 0.5, col: C.blue, a: 0.35, life: 0.5, delay: 0.6 });
    },
    hourglass(s, sel, x, side) {
      const el = document.querySelector(side === "you" ? "#playerBottom .clock" : "#playerTop .clock"), c = centre(el) || mid();
      emit({ life: 0.7, rate: 70, spawn: () => add({ x: c.x + (Math.random() - 0.5) * 30, y: c.y - 30, vx: 0, vy: 90 + Math.random() * 60, age: 0, life: 0.55, s0: 6, s1: 2, col: C.gold, kind: "glow", drag: 0, grav: 60, rot: 0, vr: 0, a: 1 }) });
      ring(c.x, c.y, { r0: 4, r1: 60, w: 3, color: C.gold, life: 0.6 });
    },
    ceasefire() {
      const m = mid();
      flash(m.x, m.y, { r: m.w * 0.75, col: "#FFFFFF", a: 0.32, life: 0.7 });
      burst(m.x, m.b.top + m.h * 0.2, { n: 34, color: "#FFFFFF", speed: m.w * 0.25, grav: m.w * 0.18, size: 9, life: 1.5, radius: m.w * 0.4, drag: 1.4 });
    },
    counter(s, sel, x) {
      const c = x && x.at || mid();
      flash(c.x, c.y, { r: 160, col: "#FFB48A", a: 0.6, life: 0.4 });
      burst(c.x, c.y, { n: 36, kind: "shard", color: "rgba(210,235,255,.9)", speed: 520, size: 12, life: 0.8, drag: 2, grav: 500, spin: 16, radius: 50 });
      ring(c.x, c.y, { r0: 10, r1: 170, w: 4, color: "#FF9F6B", life: 0.45 });
    },
    mirror(s, sel, x) {
      const c = x && x.at || mid();
      beam(c.x, c.y + 150, { w: 26, h: 300, color: "#C6D4FF", life: 0.6 });
      burst(c.x, c.y, { n: 24, color: "#E6ECFF", speed: 160, size: 10, life: 0.6, radius: 60 });
    },
    channel(s, sel, x, side) { RECIPES.toTempo(side, C.teal, x); },
    siphon(s, sel, x, side) {
      const you = document.querySelector("#cardTray .ct-tempo"), foe = document.querySelector("#playerTop .fc-tempo");
      const a = centre(side === "you" ? foe : you), b = centre(side === "you" ? you : foe);
      stream(a, b, { color: C.rose, rate: 110, life: 0.45, size: 12 });
      if (b) { ring(b.x, b.y, { r0: 4, r1: 46, w: 3, color: C.rose, life: 0.5, delay: 0.4 }); flash(b.x, b.y, { r: 60, col: C.rose, a: 0.5, delay: 0.4 }); }
    },
    toTempo(side, col, x) {
      const t = centre(document.querySelector(side === "you" ? "#cardTray .ct-tempo" : "#playerTop .fc-tempo")), a = x && x.at || mid();
      stream(a, t, { color: col, rate: 100, life: 0.4, size: 12 });
      if (t) { ring(t.x, t.y, { r0: 4, r1: 50, w: 3, color: col, life: 0.5, delay: 0.38 }); flash(t.x, t.y, { r: 70, col, a: 0.55, delay: 0.38 }); }
    },
    recall(s, sel, x, side) {
      const h = centre(document.querySelector(side === "you" ? "#cardTray .ct-hand" : "#playerTop .fc-backs")), a = x && x.at || mid();
      stream(a, h, { color: "#BFE8FF", kind: "card", rate: 9, life: 0.25, size: 26, travel: 0.5, bend: 0.4 });
      stream(a, h, { color: "#A6E3FF", rate: 70, life: 0.35, size: 9, travel: 0.5, bend: 0.4 });
    },
    scry(s, sel, x, side) {
      const f = centre(document.querySelector(side === "you" ? "#playerTop .foecards" : "#cardTray .ct-hand"));
      if (!f) return;
      ring(f.x, f.y, { r0: 6, r1: 90, w: 3, color: "#C9A8FF", life: 0.6 }); flash(f.x, f.y, { r: 110, col: "#C9A8FF", a: 0.5 });
      burst(f.x, f.y, { n: 20, color: "#E4D6FF", speed: 120, size: 10, life: 0.7, radius: 40 });
    },
    silence(s, sel, x, side) {
      const f = centre(document.querySelector(side === "you" ? "#playerTop .foecards" : "#cardTray .ct-hand"));
      if (!f) return;
      ring(f.x, f.y, { r0: 110, r1: 8, w: 5, color: "#8E9AB8", life: 0.55 });
      burst(f.x, f.y, { n: 18, color: "#B7C2DA", speed: 60, size: 9, life: 0.8, radius: 70, drag: 1 });
    },
    foresight(s) { if (!s) return; const p = sq(s); ring(p.x, p.y, { r0: 3, r1: p.q * 0.7, w: 2.5, color: "#E6D2FF", life: 0.5 }); burst(p.x, p.y, { n: 12, color: "#C9A8FF", speed: p.q, size: 8, life: 0.6 }); },
    spyglass(s) { if (!s) return; const p = sq(s); ring(p.x, p.y, { r0: 3, r1: p.q * 0.7, w: 2.5, color: "#FF9A9A", life: 0.5 }); burst(p.x, p.y, { n: 12, color: "#FF8A8A", speed: p.q, size: 8, life: 0.6 }); },
  };

  // ---------------------------------------------------------------- what cards.js calls
  function play(kind, squares, side, extra = {}) {
    if (level() === "off") return false;
    const R = RECIPES[kind]; if (!R) return false;
    kick();
    const sel = extra.sel || {};
    try { R(squares && squares[0], sel, { ...extra, squares: extra.squares || squares }, side); } catch (e) { /* a board that moved under it */ }
    return true;
  }
  // the card turns to light and flies to its targets (or the middle of the board)
  function dissolve(rect, color, targets) {
    if (level() === "off" || !rect) return;
    kick();
    const pts = (targets && targets.length ? targets.map(s => sq(s)) : [mid()]);
    const n = amount(46);
    for (let i = 0; i < n; i++) {
      const x = rect.left + Math.random() * rect.width, y = rect.top + Math.random() * rect.height, t = pts[i % pts.length];
      const c = { x: (x + t.x) / 2 + (Math.random() - 0.5) * 140, y: Math.min(y, t.y) - 40 - Math.random() * 80 };
      add({ x, y, vx: 0, vy: 0, age: -Math.random() * 0.12, life: 0.34 + Math.random() * 0.18, s0: 13, s1: 4, col: color, kind: "glow", drag: 0, grav: 0, rot: 0, vr: 0, a: 1, path: [{ x, y }, c, t] });
    }
  }
  // the moment a card shows its face: light gathers on it (legendary: golden motes and a ring)
  function reveal(rect, color, rarity) {
    if (level() === "off" || !rect) return;
    kick();
    const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
    flash(x, y, { r: rect.width * 1.1, col: color, a: rarity === "legendary" ? 0.55 : 0.35, life: 0.45 });
    if (rarity === "legendary") {
      ring(x, y, { r0: rect.width * 0.3, r1: rect.width * 1.2, w: 4, color: "#FFD966", life: 0.7 });
      burst(x, y, { n: 40, kind: "spark", color: "#FFD966", speed: rect.width * 2.4, size: 8, life: 0.8, drag: 2.6, radius: rect.width * 0.3 });
    } else if (rarity === "rare") {
      burst(x, y, { n: 18, color, speed: rect.width * 1.2, size: 12, life: 0.6, radius: rect.width * 0.4 });
    }
  }
  function ult(color) {
    if (level() === "off") return;
    kick();
    const m = mid();
    flash(m.x, m.y, { r: m.w * 0.9, col: color, a: 0.5, life: 0.7 });
    ring(m.x, m.y, { r0: 10, r1: m.w * 0.75, w: 6, color, life: 0.8 });
    ring(m.x, m.y, { r0: 10, r1: m.w * 0.55, w: 3, color: "#FFFFFF", life: 0.6, delay: 0.12 });
    burst(m.x, m.y, { n: 70, kind: "spark", color, speed: m.w * 1.4, size: 9, life: 0.9, drag: 2.2 });
  }
  function sparkleAt(el, color, n = 14) {
    const c = centre(el); if (!c || level() === "off") return;
    kick();
    burst(c.x, c.y, { n, color, speed: 90, size: 10, life: 0.6, radius: c.r.width * 0.35 });
  }
  // a burst of light at a point on the screen (a land taken on the war table, spoils chosen)
  function burstAt(x, y, color, scale = 1) {
    if (level() === "off") return;
    kick();
    flash(x, y, { r: 120 * scale, col: color, a: 0.6, life: 0.5 });
    ring(x, y, { r0: 6, r1: 90 * scale, w: 4, color, life: 0.6 });
    ring(x, y, { r0: 6, r1: 60 * scale, w: 2, color: "#FFFFFF", life: 0.5, delay: 0.1 });
    burst(x, y, { n: 40 * scale, kind: "spark", color, speed: 320 * scale, size: 8, life: 0.8, drag: 2.4 });
    burst(x, y, { n: 18 * scale, color: "#FFFFFF", speed: 90 * scale, size: 12, life: 0.7, radius: 20 * scale });
  }
  T.cardfx = { play, dissolve, reveal, ult, shake, sparkleAt, level, burstAt, tempo: (side, col) => { if (level() !== "off") { kick(); RECIPES.toTempo(side, col || C.teal, null); } } };
})();
