/* Prism pieces: crystal chess pieces, ray-traced.
   Live: a WebGL2 layer over the board traces every piece each time something changes. Each pixel's ray refracts into
   the glass and out again in three wavelengths, so you see the squares bend through a piece with rainbow edges; the
   lamp (your mouse, from light.js) puts a moving highlight on the glass; on the board, each piece casts a soft shadow
   with the light it focuses glowing in the middle of it. The DOM pieces stay where they are (they still do all the
   moving, dragging and animating) and are only made invisible; this layer reads their positions every frame.
   Sprites: the same shader renders the twelve pieces once into pictures, which become the "Prism" piece set for
   everything else (captured pieces, promotion, the result card) and for the board when the live layer is off. */
import * as THREE from "three";
import { PIECES, CRYSTAL, crystalUniforms, setCrystal } from "/static/features/prism-glsl.js?v=45";

const T = window.Tabula;
if (T) {
  const { $, S } = T;
  const board = $("#board"), layer = $("#pieces");
  const MAXP = 64;                 // every square can hold a piece (positions set up by hand, Horde)

  const FRAG = /* glsl */ `
precision highp float;
uniform float uPS;
#define PS uPS
#define MAXP ${MAXP}
uniform vec2 uRes; uniform int uN; uniform vec4 uA[MAXP]; uniform vec4 uB[MAXP];
uniform vec3 uLamp; uniform vec3 uLampCol; uniform float uLampPow; uniform vec3 uSqL; uniform vec3 uSqD;
uniform float uShadow; uniform float uGround; uniform float uShR; uniform int uSteps; uniform int uInner; uniform int uShSteps; uniform float uSprite;
uniform vec4 uView;   // sin and cos of the camera's elevation, where a piece stands in its square, the tallest piece
uniform vec4 uBox;    // how far from its foot a piece (or its shadow) can reach on screen: sideways, up, down; its half-width
out vec4 outColor;
${PIECES}
vec2 gC; vec3 gLp;
vec3 envLook(vec3 o, vec3 r) {
  if (r.y < -.001) {                       // the board under the glass, with the lamp's pool of light on it
    float t = -o.y / r.y; vec3 g = o + r * t; vec2 b = gC + g.xz; vec3 sq;
    if (uSprite > .5) sq = mix(uSqL, uSqD, .45);
    else { vec2 f = floor(b); sq = mod(f.x + f.y, 2.) < .5 ? uSqL : uSqD; if (b.x < 0. || b.y < 0. || b.x > 8. || b.y > 8.) sq = vec3(.006, .008, .016); }
    vec3 Ld = gLp - g; float dl = length(Ld);
    return sq * (.5 + uLampPow * 26. * pow(max(Ld.y / dl, 0.), 3.) / (dl * dl + 5.));
  }
  // the room: dark, a softbox overhead, a cool strip behind, a thin spectrum on the horizon, and the lamp
  vec3 c = mix(vec3(.010, .013, .024), vec3(.03, .04, .08), smoothstep(-.1, .9, r.y));
  c += vec3(1.5) * smoothstep(.86, .93, r.y) * (1. - smoothstep(.5, .58, abs(r.x)));
  c += vec3(.32, .5, 1.35) * smoothstep(.22, .0, abs(r.y - .2)) * smoothstep(-.4, -.85, r.z);
  float hue = atan(r.x, -r.z) * .9;
  c += (.5 + .5 * cos(6.2831 * (vec3(0., .33, .67) + hue))) * exp(-abs(r.y - .02) * 34.) * .45;
  vec3 L = normalize(gLp - o); float a = max(dot(r, L), 0.);
  c += uLampCol * uLampPow * (pow(a, 900.) * 60. + pow(a, 40.) * .5);
  return c;
}
${CRYSTAL}
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 bp = uSprite > .5 ? vec2(uv.x, 1. - uv.y) : vec2(uv.x * 8., (1. - uv.y) * 8.);
  float se = uView.x, ce = uView.y;
  vec3 dir = vec3(0., -se, -ce), up = vec3(0., ce, -se);
  vec4 col = vec4(0.); float dark = 0.; vec3 caust = vec3(0.);
  for (int i = 0; i < uN; i++) {
    vec4 A = uA[i], B = uB[i];
    float sc = B.y;
    vec2 o = (bp - vec2(A.x, A.y + uView.z * sc)) / sc;
    if (abs(o.x) > uBox.x || o.y < uBox.y || o.y > uBox.z) continue;
    int t = int(A.z + .5); float side = A.w, alpha = B.x, lift = B.z / sc;
    gC = A.xy;
    // the lamp in this piece's frame (its base at the origin; a lifted piece has the board further below it)
    vec3 Lp = vec3((uLamp.x - A.x) / sc, uLamp.z / sc - lift, (uLamp.y - A.y) / sc);
    gLp = Lp;
    vec3 ro = vec3(o.x, 0., 0.) - up * o.y - dir * 3.;
    // the board under this pixel: the piece's shadow, and the light its glass focuses into the middle of it
    if (uSprite < .5 && uGround > .5) {
      vec3 g = ro + dir * ((-lift - ro.y) / dir.y);
      float gr = length(g.xz);
      if (gr < uShR) {
        float thru; float sh = lampShadow(t, g, Lp, uShSteps, thru);
        float ao = 1. - clamp(P(t, g + vec3(0., .02, 0.)) / .06, 0., 1.);
        float tr = side < .5 ? uTrans.x : uTrans.y;            // clear glass casts a lighter shadow than dark glass
        float edge = smoothstep(uShR, uShR * .8, gr);
        float dk = ((1. - sh) * (.52 - .24 * tr) + ao * ao * .28) * uShadow * alpha * edge;
        dark = 1. - (1. - dark) * (1. - dk);
        float focus = smoothstep(.03, .22, thru) * (1. - sh);
        caust += causticOf(side, g, thru) * uLampCol * uLampPow * focus * alpha * edge;
      }
    }
    // the piece: clip the ray to its bounding box, then march to the glass
    if (abs(o.x) > uBox.w) continue;
    float ty0 = (uView.w - ro.y) / dir.y, ty1 = -ro.y / dir.y, tz0 = (uBox.w - ro.z) / dir.z, tz1 = (-uBox.w - ro.z) / dir.z;
    float tn = max(min(ty0, ty1), min(tz0, tz1)), tf = min(max(ty0, ty1), max(tz0, tz1));
    if (tf < max(tn, 0.)) continue;
    float tt = max(tn, 0.); bool hit = false; vec3 p = ro;
    for (int k = 0; k < uSteps; k++) {
      p = ro + dir * tt;
      float h = P(t, p); if (h < .0006) { hit = true; break; }
      tt += h; if (tt > tf) break;
    }
    if (!hit) continue;
    vec3 n = pnormal(t, p);
    vec3 c = crystal(t, side, p, n, dir, Lp, uLampCol, uLampPow, B.w, uInner);
    c = pow(aces(c * 1.05), vec3(1. / 2.2));
    col = vec4(c * alpha, alpha) + col * (1. - alpha);
  }
  // pieces over their shadows; the focused light adds to the board, the shadow darkens it
  vec4 shade = vec4(caust, dark);
  outColor = vec4(col.rgb + shade.rgb * (1. - col.a), col.a + shade.a * (1. - col.a));
}`;

  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const gl2 = (() => { try { return !!document.createElement("canvas").getContext("webgl2"); } catch (e) { return false; } })();
  if (!gl2 || !board || !layer) { T.crystal = { live: () => false }; }
  else {
    // ---------------------------------------------------------------- the renderer and its one full-screen quad
    function makeRenderer(canvas, keep) {
      const r = new THREE.WebGLRenderer({ canvas, alpha: true, premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: !!keep, powerPreference: "high-performance" });
      r.setClearColor(0x000000, 0);
      return r;
    }
    const uni = {
      uRes: { value: new THREE.Vector2(1, 1) }, uN: { value: 0 },
      uA: { value: Array.from({ length: MAXP }, () => new THREE.Vector4()) }, uB: { value: Array.from({ length: MAXP }, () => new THREE.Vector4()) },
      uLamp: { value: new THREE.Vector3(1.4, -2.6, 6.8) }, uLampCol: { value: new THREE.Color(1, 0.9, 0.78) }, uLampPow: { value: 1 },
      uSqL: { value: new THREE.Color() }, uSqD: { value: new THREE.Color() },
      uShadow: { value: 1 }, uGround: { value: 1 }, uShR: { value: 1.1 }, uSteps: { value: 64 }, uInner: { value: 28 }, uShSteps: { value: 24 }, uSprite: { value: 0 },
      uPS: { value: 0.78 }, uView: { value: new THREE.Vector4(0.766, 0.643, 0.24, 1.19) }, uBox: { value: new THREE.Vector4(0.66, -1.02, 0.66, 0.37) },
      ...crystalUniforms(THREE),
    };
    const mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: uni, fragmentShader: FRAG, transparent: true, depthTest: false, depthWrite: false,
      vertexShader: "void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }", blending: THREE.NoBlending });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat), scene = new THREE.Scene(); scene.add(quad);
    const ocam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    const cv = document.createElement("canvas"); cv.className = "crystal"; cv.setAttribute("aria-hidden", "true");
    board.insertBefore(cv, layer.nextSibling);
    const r = makeRenderer(cv);
    const ctx = r.getContext(), dbg = ctx.getExtension("WEBGL_debug_renderer_info");
    const gpuName = dbg ? String(ctx.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : "";
    // build the shader in the background (parallel shader compile), so a slow compiler never freezes the page. The first
    // time it takes a graphics driver up to half a minute, and a page can't be left or reloaded meanwhile: so it is
    // built only when the glass pieces are on the board (here) or their pictures are wanted (wantSprites)
    let ready = false, building = null;
    const build = () => building || (building = Promise.resolve(r.compileAsync ? r.compileAsync(scene, ocam) : null).catch(() => {}).then(() => { ready = true; if (on) wake(); }));
    const software = /[?&]rt=0/.test(location.search) || (/swiftshader|llvmpipe|software|basic render/i.test(gpuName) && !/[?&]rt=1/.test(location.search));

    // ---------------------------------------------------------------- settings
    const QUAL = { low: [40, 14, 12, 0.6, 1], medium: [56, 22, 18, 0.75, 1.25], high: [72, 30, 26, 0.85, 1.5], ultra: [96, 44, 36, 1, 2] };
    const TONES = { warm: [1, 0.88, 0.72], neutral: [1, 0.97, 0.93], cool: [0.78, 0.88, 1], moon: [0.62, 0.74, 1], ember: [1, 0.66, 0.42] };
    function colour(css, out) {
      const m = /rgba?\(([^)]+)\)/.exec(css || "");
      if (m) { const [a, b, c] = m[1].split(",").map(Number); out.setRGB(a / 255, b / 255, c / 255, THREE.SRGBColorSpace); }
      else { try { out.set(css || "#888"); } catch (e) { out.set("#888"); } }
      return out;
    }
    let still = 1.5, lo = 0.85, lampZ = 6.8;
    const num = (v, d) => (Number.isFinite(+v) ? +v : d), clamp = (v, a, b) => Math.min(b, Math.max(a, v));
    // the camera: Settings > Crystal pieces > Viewing angle. The pieces are sized so the king on the back rank and
    // the base of a piece on the front rank both stay on the board at any angle.
    function view(px) {
      const el = clamp(num(px.angle, 50), 30, 75) * Math.PI / 180, se = Math.sin(el), ce = Math.cos(el), m = 0.012;
      const ps = Math.min(0.92, 0.97 * (1 - 2 * m) / (1.42 * ce + 0.4 * se));
      const lo = 1.42 * ps * ce - 0.5 + m, hi = 0.5 - 0.4 * ps * se - m, base = lo <= hi ? (lo + hi) / 2 : hi;
      lampZ = 6.8 * clamp(num(px.lampH, 100), 40, 220) / 100;
      const shR = Math.min(2.4, 1.1 * Math.max(1, Math.sqrt(6.8 / lampZ))), k = shR / 1.1;
      uni.uPS.value = ps; uni.uView.value.set(se, ce, base, 1.53 * ps); uni.uShR.value = shR;
      uni.uBox.value.set(Math.max(0.66 * k, 0.475 * ps + 0.03), -Math.max(1.02 * k * se / 0.766, 1.53 * ps * ce + 0.03), Math.max(0.66 * k * se / 0.766, 0.4 * ps * se + 0.03), 0.475 * ps);
    }
    function config() {
      const q = QUAL[T.gfxOwn ? T.gfxOwn("gfxQuality") : S.gfxQuality] || QUAL.high, dpr = devicePixelRatio || 1, px = S.px || {};
      setCrystal(uni, px); view(px);
      uni.uSteps.value = q[0]; uni.uInner.value = q[1]; uni.uShSteps.value = S.gfxShadows === "off" ? 0 : q[2];
      const ground = S.gfxShadows !== "off" && S.pieceShadow !== false;
      uni.uShadow.value = ground ? clamp(num(px.shadow, 100), 0, 200) / 100 : 0;
      uni.uGround.value = ground && (uni.uShadow.value > 0 || num(px.caustic, 100) > 0) ? 1 : 0;
      const res = { native: 1, "1.5": 1.5, "2": 2, half: 0.6 }[S.gfxRes];
      still = (res || q[4]) * dpr; lo = Math.min(still, q[3] * dpr);
      const tone = S.lampTone === "custom" && /^#[0-9a-f]{6}$/i.test(S.lampColour || "") ? new THREE.Color(S.lampColour) : new THREE.Color(...(TONES[S.lampTone] || TONES.warm));
      uni.uLampCol.value.copy(tone); uni.uLampPow.value = (+S.lampPower || 100) / 100;
      const cs = getComputedStyle(document.documentElement);
      colour(cs.getPropertyValue("--sq-light").trim(), uni.uSqL.value); colour(cs.getPropertyValue("--sq-dark").trim(), uni.uSqD.value);
    }

    // ---------------------------------------------------------------- sprites: the twelve pieces as pictures
    // one piece per task, so the page stays responsive while a slow (software) renderer works through them
    let spriteJob = 0;
    async function sprites(size, job) {
      if (building) await building;                          // (the same shader: the driver has it ready by then)
      const c = document.createElement("canvas"), sr = makeRenderer(c, true);
      sr.setPixelRatio(1); sr.setSize(size, size, false);
      if (sr.compileAsync) await sr.compileAsync(scene, ocam).catch(() => {});
      const out = {};
      try {
        for (const [side, s] of [["w", 0], ["b", 1]]) for (const [k, t] of [["K", 0], ["Q", 1], ["R", 2], ["B", 3], ["N", 4], ["P", 5]]) {
          if (job !== spriteJob) return null;
          const keep = { n: uni.uN.value, lamp: uni.uLamp.value.clone(), steps: uni.uSteps.value, inner: uni.uInner.value, res: uni.uRes.value.clone(), a: uni.uA.value[0].clone(), b: uni.uB.value[0].clone() };
          uni.uSprite.value = 1; uni.uN.value = 1; uni.uRes.value.set(size, size);
          uni.uLamp.value.set(-0.9, -1.4, 3.2); uni.uSteps.value = software ? 64 : 96; uni.uInner.value = software ? 24 : 44;
          uni.uA.value[0].set(0.5, 0.5, t, s); uni.uB.value[0].set(1, 1, 0, 0);
          sr.render(scene, ocam); out[side + k] = c.toDataURL("image/png");
          uni.uSprite.value = 0; uni.uN.value = keep.n; uni.uLamp.value.copy(keep.lamp); uni.uSteps.value = keep.steps; uni.uInner.value = keep.inner;
          uni.uRes.value.copy(keep.res); uni.uA.value[0].copy(keep.a); uni.uB.value[0].copy(keep.b);
          await new Promise(res => setTimeout(res, 0));
        }
      } finally { sr.dispose(); sr.forceContextLoss && sr.forceContextLoss(); }
      return out;
    }
    async function makeSprites() {
      config();
      const job = ++spriteJob, map = await sprites(software ? 96 : 224, job);
      if (!map) return;
      if (window.TabulaPieces && TabulaPieces.setPrism) { TabulaPieces.setPrism(map); T.apply && T.apply.defs && T.apply.defs(); if (S.pieces === "prism" && !on) T.apply.pieces(); }
      T.emit("prismSprites");
    }

    // ---------------------------------------------------------------- the live layer
    const RX = /matrix\(([^)]+)\)/;
    function readPieces() {
      const W = board.clientWidth / 8; if (!W) return [];
      const ps = (+S.pieceScale || 100) / 100, list = [];
      for (const el of layer.children) {
        if (!el.classList || !el.classList.contains("pc")) continue;
        const use = el.querySelector("use"); if (!use) continue;
        const k = (use.getAttribute("href") || "").slice(-2), type = "KQRBNP".indexOf(k[1]); if (type < 0) continue;
        const cs = getComputedStyle(el), op = +cs.opacity; if (op < 0.02) continue;
        const m = RX.exec(cs.transform); if (!m) continue;
        const v = m[1].split(",").map(Number);
        const drag = el.classList.contains("drag");
        list.push({ u: v[4] / W + 0.5, v: v[5] / W + 0.5, type, side: k[0] === "b" ? 1 : 0, alpha: el.classList.contains("ghost") ? 0.32 : op, scale: v[0] * ps, lift: drag ? 0.16 : 0, drag });
      }
      list.sort((a, b) => (a.drag - b.drag) || (a.v - b.v));
      return list.slice(0, MAXP);
    }
    let on = false, raf = 0, busyUntil = 0, sharp = false, ratio = 0, lastLamp = "";
    const active = () => S.pieces === "prism" && !software && S.three !== false && S.fx !== "off" && S.crystalLive !== false && !(T.solid && T.solid()) && document.documentElement.dataset.blind !== "hidden";
    function size(want) {
      const W = board.clientWidth, H = board.clientHeight; if (!W) return false;
      if (want !== ratio || cv.width !== Math.round(W * want)) { ratio = want; r.setPixelRatio(want); r.setSize(W, H, false); uni.uRes.value.set(cv.width, cv.height); }
      return true;
    }
    function draw(now) {
      raf = 0; if (!on || !ready) return;
      const lamp = T.lamp && T.lamp.state ? T.lamp.state() : null;
      const lx = lamp ? lamp.cur.x * 8 : 1.4, ly = lamp ? lamp.cur.y * 8 : -2.6;
      const key = lx.toFixed(3) + "," + ly.toFixed(3);
      const moving = now < busyUntil || key !== lastLamp;
      if (key !== lastLamp) busyUntil = Math.max(busyUntil, now + 300);
      lastLamp = key;
      if (!moving && sharp) return;
      const settled = !moving || reduced.matches;
      if (!size(settled ? still : lo)) { raf = requestAnimationFrame(draw); return; }
      uni.uLamp.value.set(lx, ly, lampZ); uni.uRes.value.set(cv.width, cv.height);
      const list = readPieces();
      uni.uN.value = list.length;
      list.forEach((p, i) => { uni.uA.value[i].set(p.u, p.v, p.type, p.side); uni.uB.value[i].set(p.alpha, p.scale, p.lift, 0); });
      r.render(scene, ocam);
      board.classList.add("crystal-on");                     // (the ordinary pieces stay until the glass is really there)
      sharp = settled;
      if (!sharp) raf = requestAnimationFrame(draw);
    }
    function wake(ms = 260) { if (!on) return; busyUntil = Math.max(busyUntil, performance.now() + ms); sharp = false; if (!raf) raf = requestAnimationFrame(draw); }
    function apply() {
      config();
      const want = active();
      if (want !== on) { on = want; cv.style.display = on ? "block" : "none"; if (!on) { board.classList.remove("crystal-on"); cancelAnimationFrame(raf); raf = 0; r.clear(); } }
      if (on) { build(); wake(400); }
    }
    new MutationObserver(() => wake(300)).observe(layer, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style"] });
    for (const ev of ["transitionrun", "transitionend", "animationstart", "animationend"]) layer.addEventListener(ev, () => wake(ev.endsWith("end") ? 80 : 900));
    addEventListener("pointermove", () => { if (on && T.lamp && !document.querySelector(".carddraft, #conquest:not([hidden]), .sheet-wrap:not([hidden])")) wake(320); }, { passive: true });
    new ResizeObserver(() => { ratio = 0; wake(200); }).observe(board);
    // the twelve pictures are made when the glass set is chosen or a list of the sets is really seen (one is painted in
    // the closed Settings tab too); from then on they follow the glass settings, a moment after the last change (a slider sends many)
    let spriteTimer = 0, asked = false;
    const spritesSoon = (ms = 320) => { clearTimeout(spriteTimer); spriteTimer = setTimeout(() => makeSprites().catch(e => console.warn("Prism sprites failed", e)), ms); };
    const wantSprites = () => { if (!asked) { asked = true; eye.disconnect(); spritesSoon(60); } };
    const eye = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) wantSprites(); });
    const lists = () => { if (!asked) document.querySelectorAll(".st-pcs").forEach(e => eye.observe(e)); };
    T.on("setsShown", lists);
    T.on("settings", k => {
      if (S.pieces === "prism") wantSprites();
      if (!k || /^(gfx|lamp|pieces|pieceS|three|fx|board|texture|blind|crystal|theme|skin|px\.|\*)/.test(k)) apply();
      if (asked && (!k || k === "*" || /^(board|theme|skin|px\.(\*|[wb][A-Z]|ior|disp|shine|spark|angle|caustic))/.test(k))) spritesSoon();
    });
    T.on("board", () => { config(); wake(200); });
    reduced.addEventListener && reduced.addEventListener("change", () => wake(100));

    // the live layer straight away; the sprites (for everything else) as soon as the page has drawn
    apply();
    if (S.pieces === "prism") wantSprites(); else lists();
    // one piece as a picture, for checking the modelling: T.crystal.portrait(4, 0, 512)
    async function portrait(t, side, size) {
      const c = document.createElement("canvas"), sr = makeRenderer(c, true); sr.setPixelRatio(1); sr.setSize(size, size, false);
      const keep = { n: uni.uN.value, lamp: uni.uLamp.value.clone(), res: uni.uRes.value.clone(), a: uni.uA.value[0].clone(), b: uni.uB.value[0].clone() };
      uni.uSprite.value = 1; uni.uN.value = 1; uni.uRes.value.set(size, size); uni.uLamp.value.set(-0.9, -1.4, 3.2);
      uni.uA.value[0].set(0.5, 0.5, t, side); uni.uB.value[0].set(1, 1, 0, 0);
      sr.render(scene, ocam); const url = c.toDataURL("image/png");
      uni.uSprite.value = 0; uni.uN.value = keep.n; uni.uLamp.value.copy(keep.lamp); uni.uRes.value.copy(keep.res); uni.uA.value[0].copy(keep.a); uni.uB.value[0].copy(keep.b);
      sr.dispose(); return url;
    }
    T.crystal = { live: () => on, apply, sprites: makeSprites, portrait, gpu: gpuName, software };
  }
}
