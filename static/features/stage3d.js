/* Tabula in 3D (three.js, vendored in /static/vendor).
   - Home: a ray-traced scene, a lacquered board stretching into fog with carved pieces standing on it. A lamp follows
     the mouse: real soft shadows, one-bounce reflections, ambient occlusion and light scattering in the air are all
     traced per pixel in a shader. The camera leans a little with the pointer, and the pieces are set down when Home
     first opens.
   - A brilliant move: shards of light burst out of the square it landed on, toward you, with a ring and a flash.
   - Game over: the two kings on a plinth; the loser topples, the winner stands in the light (a draw: both stand).
   Settings > Effects > "3D scenes" turns it off; "Effects: Off" does too, and reduced motion keeps every scene still.
   Nothing renders while its scene is out of sight, so the engine keeps the graphics chip to itself during a game. */
import * as THREE from "three";
import { RoomEnvironment } from "/static/vendor/RoomEnvironment.js";
import { PIECES, CRYSTAL, crystalUniforms, setCrystal, glassOf, GLASS } from "/static/features/prism-glsl.js?v=45";

const T = window.Tabula;
if (T) {
  const { $, S } = T;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const on = () => S.three !== false && S.fx !== "off";
  const still = () => reduced.matches;
  const dark = () => document.documentElement.dataset.theme !== "light";
  const cssVar = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const rgb01 = (hex, fb) => { const h = /^#[0-9a-f]{6}$/i.test(hex || "") ? hex : fb, v = parseInt(h.slice(1), 16); return [(v >> 16 & 255) / 255, (v >> 8 & 255) / 255, (v & 255) / 255]; };
  const glowHex = () => (S.px && /^#[0-9a-f]{6}$/i.test(S.px.glow || "") ? S.px.glow : "#5EF0FF");
  const mixHex = (a, b, k) => { const x = new THREE.Color(a), y = new THREE.Color(b); return x.lerp(y, k); };

  // one test context: no WebGL, no 3D (everything else carries on as before)
  const gl = (() => { try { const c = document.createElement("canvas"); return !!(c.getContext("webgl2") || c.getContext("webgl")); } catch (e) { return false; } })();

  function renderer(canvas, { shadows = false } = {}) {
    const r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "low-power" });
    r.setPixelRatio(Math.min(1.5, devicePixelRatio || 1));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.AgXToneMapping; r.toneMappingExposure = 1.15;
    if (shadows) { r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap; }
    return r;
  }
  function environment(r) {
    const pm = new THREE.PMREMGenerator(r);
    const tex = pm.fromScene(new RoomEnvironment(), 0.04).texture; pm.dispose();
    return tex;
  }

  // ---------------------------------------------------------------- the pieces (turned on a lathe; the knight is carved)
  const arc = (cx, cy, r, a0, a1, n = 10) => Array.from({ length: n + 1 }, (_, i) => { const a = a0 + (a1 - a0) * i / n; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });
  const BASE = [[0, 0], [0.4, 0], [0.42, 0.03], [0.42, 0.08], [0.37, 0.11], [0.37, 0.14], [0.3, 0.17]];
  const PROFILES = {
    p: [...BASE, [0.2, 0.22], [0.13, 0.36], [0.11, 0.46], [0.21, 0.5], [0.21, 0.53], [0.1, 0.56], ...arc(0, 0.7, 0.17, -Math.PI / 2.6, Math.PI / 2)],
    r: [...BASE, [0.27, 0.22], [0.22, 0.32], [0.21, 0.62], [0.27, 0.66], [0.29, 0.72], [0.29, 0.86], [0.2, 0.86], [0.2, 0.8], [0, 0.8]],
    b: [...BASE, [0.21, 0.22], [0.13, 0.4], [0.11, 0.56], [0.22, 0.6], [0.22, 0.63], [0.12, 0.66], ...arc(0, 0.85, 0.2, -Math.PI / 1.9, Math.PI / 2.25, 12), [0.05, 1.06], ...arc(0, 1.1, 0.06, -Math.PI / 2, Math.PI / 2, 6)],
    q: [...BASE, [0.24, 0.22], [0.15, 0.42], [0.12, 0.7], [0.25, 0.75], [0.25, 0.78], [0.14, 0.82], [0.25, 1.0], [0.2, 1.03], [0.12, 1.06], ...arc(0, 1.1, 0.08, -Math.PI / 2, Math.PI / 2, 6)],
    k: [...BASE, [0.25, 0.22], [0.16, 0.44], [0.13, 0.76], [0.27, 0.8], [0.27, 0.83], [0.15, 0.87], [0.25, 1.06], [0.22, 1.1], [0, 1.12]],
    n: [...BASE, [0.3, 0.26], [0.26, 0.3], [0, 0.3]],
  };
  const geoCache = {};
  function pieceGeometry(t) {
    if (geoCache[t]) return geoCache[t];
    // the profile is smoothed through a spline, so every turn of the lathe reads as carved rather than faceted
    const raw = PROFILES[t].map(([x, y]) => new THREE.Vector2(Math.max(0, x), y));
    const smooth = new THREE.SplineCurve(raw).getPoints(raw.length * 8).map(v => new THREE.Vector2(Math.max(0, v.x), v.y));
    smooth[0].x = raw[0].x; smooth[smooth.length - 1].x = raw[raw.length - 1].x;
    const parts = [new THREE.LatheGeometry(smooth, 72)];
    if (t === "k") { parts.push(new THREE.BoxGeometry(0.07, 0.26, 0.07).translate(0, 1.24, 0), new THREE.BoxGeometry(0.2, 0.07, 0.07).translate(0, 1.26, 0)); }
    if (t === "q") for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; parts.push(new THREE.SphereGeometry(0.035, 12, 8).translate(Math.cos(a) * 0.235, 1.03, Math.sin(a) * 0.235)); }
    if (t === "r") for (let i = 0; i < 6; i++) { const g = new THREE.BoxGeometry(0.1, 0.1, 0.1); g.translate(0.245, 0.91, 0); g.rotateY(i / 6 * Math.PI * 2); parts.push(g); }
    if (t === "n") {
      const pts = [[0.2, 0.28], [0.24, 0.55], [0.2, 0.76], [0.12, 0.92], [0.04, 1.03], [0.0, 1.12], [-0.05, 1.01], [-0.15, 0.98], [-0.29, 0.87], [-0.4, 0.74], [-0.39, 0.66], [-0.28, 0.63], [-0.16, 0.67], [-0.08, 0.6], [-0.15, 0.46], [-0.21, 0.28]];
      const outline = new THREE.SplineCurve([...pts, pts[0]].map(([x, y]) => new THREE.Vector2(x, y))).getPoints(120);
      const sh = new THREE.Shape(outline);
      const g = new THREE.ExtrudeGeometry(sh, { depth: 0.2, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.045, bevelSegments: 6, curveSegments: 12 });
      g.translate(0, 0, -0.1); parts.push(g);
    }
    return (geoCache[t] = parts);
  }
  function material(white) {
    // the Prism look: the kings are crystal too (three's transmission does the refraction, dispersion the rainbow)
    // (the same glass as the board's pieces: Settings > Crystal pieces)
    if (document.documentElement.dataset.skin === "prism") {
      const px = S.px || {}, g = glassOf(px), hex = (k, fb) => (/^#[0-9a-f]{6}$/i.test(px[k] || "") ? px[k] : fb), n = (v, d) => (Number.isFinite(+v) ? +v : d);
      return white
        ? new THREE.MeshPhysicalMaterial({ color: mixHex("#F2FAFF", hex("wTint", GLASS.wTint), 0.15), transmission: 1, thickness: 0.7, ior: g.ior, dispersion: 3 * g.spread / 0.03, roughness: 0.03 + g.w.frost * 0.45,
            attenuationColor: new THREE.Color(hex("wTint", GLASS.wTint)), attenuationDistance: 1.6 / Math.max(0.12, n(px.wDepth, 100) / 100), clearcoat: 1,
            emissive: new THREE.Color(hex("wCore", GLASS.wCore)), emissiveIntensity: 0.12 * n(px.wGlow, 34) / 34, iridescence: Math.min(1, g.w.sheen * 2.5), envMapIntensity: 1.2 * Math.max(0.3, g.shine) })
        : new THREE.MeshPhysicalMaterial({ color: new THREE.Color(hex("bTint", GLASS.bTint)).multiplyScalar(0.45), roughness: 0.08 + g.b.frost * 0.5, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.03 + g.b.frost * 0.4,
            iridescence: Math.min(1, g.b.sheen / 0.24), iridescenceIOR: 1.6, iridescenceThicknessRange: [200, 700], emissive: new THREE.Color(hex("bCore", GLASS.bCore)), emissiveIntensity: 0.06 * n(px.bGlow, 7) / 7, envMapIntensity: 1.3 * Math.max(0.3, g.shine) });
    }
    return white
      // ivory: warm, a soft sheen, light glowing a little through the thin parts
      ? new THREE.MeshPhysicalMaterial({ color: 0xF3ECDD, roughness: 0.34, clearcoat: 1, clearcoatRoughness: 0.1, sheen: 0.6, sheenRoughness: 0.4, sheenColor: 0xFFF6E8, envMapIntensity: 0.75 })
      // ebony lacquer: deep navy-black with a sharp, glassy highlight
      : new THREE.MeshPhysicalMaterial({ color: 0x0D1226, roughness: 0.18, metalness: 0.15, clearcoat: 1, clearcoatRoughness: 0.04, envMapIntensity: 1.0 });
  }
  function piece(t, white, mat) {
    const g = new THREE.Group();
    for (const geo of pieceGeometry(t)) { const m = new THREE.Mesh(geo, mat || material(white)); m.castShadow = true; m.receiveShadow = true; g.add(m); }
    return g;
  }

  // a canvas that knows when it can be seen
  // covered: a sheet, the card draft or the war table is open over it, so nothing behind needs drawing (the GPU goes to
  // what you are using: picking cards stays instant)
  const covered = el => Array.from(document.querySelectorAll(".carddraft, #conquest:not([hidden]), .sheet-wrap:not([hidden])")).some(c => !(el && c.contains(el)));
  function visible(el) { return el && el.isConnected && !el.closest("[hidden]") && document.visibilityState === "visible" && !covered(el); }

  // ---------------------------------------------------------------- small shared pieces of light
  // a soft round sprite, for dust in the lamp's beam and sparks
  let dotTex = null;
  function dot() {
    if (dotTex) return dotTex;
    const c = document.createElement("canvas"); c.width = c.height = 64; const x = c.getContext("2d");
    const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, "rgba(255,255,255,1)"); g.addColorStop(0.25, "rgba(255,255,255,.55)"); g.addColorStop(1, "rgba(255,255,255,0)");
    x.fillStyle = g; x.fillRect(0, 0, 64, 64);
    dotTex = new THREE.CanvasTexture(c); return dotTex;
  }
  // a cone of light, brightest at the lamp and fading to nothing at the floor (a cheap stand-in for real volumetrics)
  function beam(color, len, radius) {
    const geo = new THREE.ConeGeometry(radius, len, 48, 1, true); geo.translate(0, -len / 2, 0);
    const mat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(color) }, uLen: { value: len }, uI: { value: 0.11 } },
      vertexShader: "varying float vY; varying vec3 vN; varying vec3 vV; void main(){ vY = position.y; vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }",
      fragmentShader: "uniform vec3 uColor; uniform float uLen; uniform float uI; varying float vY; varying vec3 vN; varying vec3 vV; void main(){ float along = clamp(1.0 + vY / uLen, 0.0, 1.0); float edge = pow(abs(dot(vN, vV)), 1.6); gl_FragColor = vec4(uColor, uI * along * along * edge); }",
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    return new THREE.Mesh(geo, mat);
  }
  // a critically damped follow: smooth starts and stops, independent of frame rate
  const damp = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt));

  // ================================================================ Home: a ray-traced board
  // Every pixel is a ray: it is marched through a scene of signed-distance chess pieces standing on a lacquered board,
  // then bounced once for the reflection, and traced again toward the lamp for soft shadows. The lamp follows the
  // mouse. Ambient occlusion darkens the creases, the light scatters faintly in the air, and the far squares fade
  // into fog. The resolution adapts to keep the frame rate smooth.
  const RT_FRAG = `
precision highp float;
#define PS 1.25
uniform vec2 uRes; uniform float uTime; uniform vec3 uCam; uniform vec3 uTarget; uniform float uFov;
uniform vec3 uLight; uniform vec3 uBg; uniform float uDark; uniform float uDrop[7];
// graphics settings
uniform int uRefl; uniform int uReflSteps; uniform int uShSteps; uniform float uSoft; uniform int uAO; uniform float uHaze; uniform float uFog; uniform vec3 uLampCol; uniform float uLampPow; uniform int uInner;
// Settings > Home scene
uniform int uNP;                            // the number of pieces (7)
uniform vec4 uOrb;                          // the orb's radius
uniform vec3 uGridA; uniform vec3 uGridB;   // the grid of light: near the orb, far from it
uniform vec2 uGrid;                         // its brightness and line width
uniform vec3 uFloorL; uniform vec3 uFloorD; // the floor's two squares
uniform vec4 uLook;                         // reflections in the floor, the horizon's spectrum, studio light in the glass, shadows
out vec4 outColor;
${PIECES}
// seven crystal pieces on a black glass board; the orb of light is the lamp, and it follows the mouse
const vec3 POS[7] = vec3[7](vec3(3.0,0.,-3.0), vec3(4.1,0.,-4.9), vec3(1.9,0.,-5.3), vec3(0.6,0.,-7.4), vec3(5.2,0.,-7.6), vec3(3.9,0.,-1.6), vec3(2.2,0.,-1.7));
const int TYP[7] = int[7](4, 0, 1, 2, 3, 5, 5);
const float SIDE[7] = float[7](0., 1., 0., 1., 1., 0., 1.);
#define ORB uOrb.x
vec3 gO;                                   // where the piece being shaded stands
vec3 at(int i) { return POS[i] + vec3(0., uDrop[i], 0.); }
${CRYSTAL}
vec3 map(vec3 p) {                         // distance, material (1 floor, 2 crystal), piece
  vec3 res = vec3(p.y, 1., -1.);
  for (int i = 0; i < uNP; i++) {          // uNP = 7, a uniform so Windows' shader compiler keeps this a loop
    vec3 q = p - at(i);
    float b = max(length(q.xz) - .52 * PS, abs(q.y - .74 * PS) - .8 * PS);
    float d = b > .12 ? b : P(TYP[i], q);
    if (d < res.x) res = vec3(d, 2., float(i));
  }
  return res;
}
vec3 march(vec3 ro, vec3 rd, float tmax, int steps) {
  float t = .01;
  for (int i = 0; i < steps; i++) {
    vec3 h = map(ro + rd * t);
    if (abs(h.x) < .0008 * t) return vec3(t, h.y, h.z);
    t += h.x * .9; if (t > tmax) break;
  }
  return vec3(-1., 0., -1.);
}
float sphere(vec3 ro, vec3 rd, vec3 c, float r) { vec3 oc = ro - c; float b = dot(oc, rd), h = b * b - dot(oc, oc) + r * r; return h < 0. ? -1. : -b - sqrt(h); }
// the orb seen along a ray: a white-hot core, and its glow through the haze (closed form for a point light)
vec3 orbGlow(vec3 ro, vec3 rd, float tmax) {
  float b = dot(uLight - ro, rd); vec3 c = ro + rd * b - uLight; float h = max(length(c), .02);
  float s = (atan((tmax - b) / h) - atan(-b / h)) / h;
  float halo = b > 0. && b < tmax ? exp(-h * h / (.05 * uOrb.x * uOrb.x / .0121)) : 0.;
  return uLampCol * uLampPow * (s * .011 * uHaze + halo * .9);
}
vec3 sky(vec3 r) {
  vec3 c = mix(uBg, uBg * 1.6 + vec3(.004, .006, .014), smoothstep(-.05, .5, r.y));
  float hue = atan(r.x, -r.z) * .7 + .1;
  c += (.5 + .5 * cos(6.2831 * (vec3(0., .33, .67) + hue))) * exp(-abs(r.y - .012) * 70.) * .05 * uLook.y;
  return c;
}
// studio lights that only the glass sees (as in a product shot): a soft panel overhead and a cool strip behind
vec3 studio(vec3 r) {
  return (vec3(.75, .82, 1.) * smoothstep(.72, .86, r.y) * .55
       + mix(vec3(.25, .9, 1.), vec3(.6, .35, 1.), smoothstep(-.5, .5, r.x)) * smoothstep(.22, .0, abs(r.y - .2)) * smoothstep(-.5, -.9, r.z) * .5) * uLook.z;
}
// the black glass floor: near-black squares, a fine grid of light that brightens where the orb hovers, the orb's
// pool of light, and each piece's shadow with the light its crystal focuses into the middle of it
vec3 floorAt(vec3 p, vec3 rd, bool full) {
  vec2 q = p.xz, f = abs(fract(q) - .5);
  vec2 w = fwidth(q) * 1.2 + .004;
  float line = 1. - smoothstep(.5 - .012 * uGrid.y - w.x, .5 - w.x * .2, max(f.x, f.y));
  vec2 sq = floor(q); float par = mod(sq.x + sq.y, 2.);
  vec3 c = mix(uFloorD, uFloorL, par) * mix(.9, 3., 1. - uDark);
  vec3 Ld = uLight - p; float dl = length(Ld); Ld /= dl;
  float near = exp(-dot(q - uLight.xz, q - uLight.xz) / 5.);
  vec3 gridCol = mix(uGridB, uGridA, near);
  c += gridCol * line * (.045 + 1.3 * near) * mix(1., .6, 1. - uDark) * uGrid.x;
  // light from the orb, with shadows and focused light from the pieces near this point
  float lit = 1.; vec3 caust = vec3(0.);
  if (full && uShSteps > 0) {
    for (int i = 0; i < uNP; i++) {
      vec3 o = at(i); if (length(p.xz - o.xz) > 3.2) continue;
      vec3 g = p - o; float thru; float sh = lampShadow(TYP[i], g, uLight - o, uShSteps, thru);
      float tr = .12 + .47 * (SIDE[i] < .5 ? uTrans.x : uTrans.y);
      lit *= mix(1., mix(1., sh, 1. - tr * .4) * (1. - (1. - sh) * (1. - tr) * .6), uLook.w);
      float focus = smoothstep(.04, .3, thru) * (1. - sh);
      caust += causticOf(SIDE[i], g, thru) * focus * 3.;
      if (uAO > 0) lit *= mix(.55, 1., clamp(P(TYP[i], g + vec3(0., .04, 0.)) / .12, 0., 1.));
    }
  }
  float pool = uLampPow * 2.4 / (1. + dl * dl * 1.2) * max(Ld.y, 0.);
  c += uLampCol * (pool * .16 * lit + caust * pool * .9);
  return c;
}
// what a ray leaving a piece's glass sees: the orb, the floor, the room (no other pieces, to keep it fast)
vec3 envLook(vec3 o, vec3 r) {
  vec3 w = o + gO;
  float to = sphere(w, r, uLight, ORB);
  float tf = r.y < -1e-4 ? -w.y / r.y : 1e9;
  if (to > 0. && to < tf) return uLampCol * uLampPow * 7.;
  vec3 c = tf < 1e8 ? floorAt(w + r * tf, r, false) : sky(r) + studio(r);
  return c + orbGlow(w, r, min(tf, 60.)) * 3.;
}
// a cheaper crystal for reflections in the floor
vec3 crystalLite(int t, float side, vec3 p, vec3 n, vec3 d, vec3 Lp) {
  float ci = clamp(dot(n, -d), 0., 1.), F = .05 + .95 * pow(1. - ci, 5.);
  vec3 body = side < .5 ? uBodyW : uBodyB;
  float sp = max(dot(reflect(d, n), normalize(Lp - p)), 0.);
  return mix(body, envLook(p, reflect(d, n)), F) + uLampCol * uLampPow * pow(sp, 60.) * 2.;
}
vec3 fog(vec3 col, float t) { return mix(col, uBg, 1. - exp(-pow(.06 * uFog * t, 2.))); }

void main() {
  vec2 uv = (gl_FragCoord.xy - .5 * uRes) / uRes.y;
  vec3 ww = normalize(uTarget - uCam), uu = normalize(cross(ww, vec3(0., 1., 0.))), vv = cross(uu, ww);
  vec3 rd = normalize(uv.x * uu + uv.y * vv + (.5 / tan(uFov * .5)) * ww), ro = uCam;
  vec3 col; float tHit = 60.;
  float to = sphere(ro, rd, uLight, ORB);
  vec3 h = march(ro, rd, 60., 150);
  if (to > 0. && (h.x < 0. || to < h.x)) {
    // the orb's face: white-hot in the middle, its own colour toward the rim
    vec3 pn = normalize(ro + rd * to - uLight); float facing = max(dot(pn, -rd), 0.);
    col = uLampPow * mix(uLampCol * 2.5, vec3(9.), pow(facing, 2.)); tHit = to;
  }
  else if (h.x < 0.) col = sky(rd);
  else {
    float t = h.x; tHit = t; vec3 p = ro + rd * t;
    if (h.y > 1.5) {
      int i = int(h.z + .5); gO = at(i); vec3 q = p - gO;
      vec3 n = pnormal(TYP[i], q);
      col = crystal(TYP[i], SIDE[i], q, n, rd, uLight - gO, uLampCol, uLampPow, SIDE[i] < .5 ? 1.6 : .4, uInner);
    } else {
      col = floorAt(p, rd, true);
      // the floor is black glass: it mirrors the pieces and the orb, most at grazing angles
      if (uRefl == 1 && t < 30. && uLook.x > 0.) {
        float F = .05 + .95 * pow(1. - max(-rd.y, 0.), 5.);
        vec3 rr = reflect(rd, vec3(0., 1., 0.)), rc;
        vec3 g = march(p + vec3(0., .002, 0.), rr, 14., uReflSteps);
        float tor = sphere(p, rr, uLight, ORB);
        if (tor > 0. && (g.x < 0. || tor < g.x)) rc = uLampCol * uLampPow * 2.2;
        else if (g.x > 0.) { int j = int(g.z + .5); gO = at(j); vec3 q = p + rr * g.x - gO; rc = crystalLite(TYP[j], SIDE[j], q, pnormal(TYP[j], q), rr, uLight - gO); }
        else rc = sky(rr) + orbGlow(p, rr, 30.);
        col += rc * mix(.18, .9, F) * uLook.x;
      }
    }
    col = fog(col, t);
  }
  col += orbGlow(ro, rd, tHit);
  col = aces(col);
  col = pow(col, vec3(1. / 2.2));
  col += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5) / 255.;
  outColor = vec4(col, 1.);
}`;

  // ---------------------------------------------------------------- Settings > Graphics, resolved to numbers
  const QUALITY = {
    low:    { lo: 0.3,  hi: 0.5, still: 0.75, refl: false, reflSteps: 40,  shSteps: 20, soft: 10, ao: 0 },
    medium: { lo: 0.35, hi: 0.65, still: 1,   refl: true,  reflSteps: 50,  shSteps: 32, soft: 10, ao: 3 },
    high:   { lo: 0.4,  hi: 0.8, still: 1.5,  refl: true,  reflSteps: 70,  shSteps: 48, soft: 10, ao: 5 },
    ultra:  { lo: 0.6,  hi: 1.0, still: 2,    refl: true,  reflSteps: 110, shSteps: 80, soft: 12, ao: 6 },
  };
  const TONES = { warm: [1, 0.88, 0.72], neutral: [1, 0.97, 0.93], cool: [0.78, 0.88, 1], moon: [0.62, 0.74, 1], ember: [1, 0.66, 0.42] };
  function graphics() {
    const q = { ...(QUALITY[T.gfxOwn ? T.gfxOwn("gfxQuality") : S.gfxQuality] || QUALITY.high) }, dpr = devicePixelRatio || 1;
    // resolution of the finished (still) image, as a multiple of the screen's own pixels
    const res = { native: 1, "1.5": 1.5, "2": 2, half: 0.6 }[S.gfxRes];
    q.still = (res || q.still) * (res ? dpr : Math.min(dpr, 1));
    q.lo *= Math.min(dpr, 1); q.hi *= Math.min(dpr, 1);
    q.fixed = S.gfxMotion === "sharp";
    if (S.gfxReflect === "on") q.refl = true; else if (S.gfxReflect === "off") q.refl = false;
    if (S.gfxShadows === "soft") { q.soft = 8; q.shSteps = Math.max(q.shSteps, 40); } else if (S.gfxShadows === "hard") { q.soft = 64; q.shSteps = Math.max(q.shSteps, 40); } else if (S.gfxShadows === "off") q.shSteps = 0;
    if (S.gfxAO === "on") q.ao = Math.max(q.ao, 5); else if (S.gfxAO === "off") q.ao = 0;
    q.haze = S.gfxHaze === false ? 0 : 1;
    q.fog = (+S.gfxFog || 100) / 100;
    const fpsSet = T.gfxOwn ? T.gfxOwn("gfxFps") : S.gfxFps;   // Settings > Performance may cap it
    q.fps = fpsSet === "30" ? 30 : fpsSet === "120" ? 120 : 60;
    const tone = S.lampTone === "custom" && /^#[0-9a-f]{6}$/i.test(S.lampColour || "") ? new THREE.Color(S.lampColour) : new THREE.Color(...(TONES[S.lampTone] || TONES.warm));
    q.lampCol = tone; q.lampPow = (+S.lampPower || 100) / 100;
    return q;
  }

  function homeScene() {
    const home = $("#home"); if (!home) return null;
    const cv = document.createElement("canvas"); cv.className = "home3d"; cv.setAttribute("aria-hidden", "true");
    home.insertBefore(cv, home.firstChild);
    const r = new THREE.WebGLRenderer({ canvas: cv, antialias: false, alpha: false, powerPreference: "high-performance" });
    // ray tracing needs a real graphics chip: on a software renderer (no GPU, or graphics acceleration off in the
    // browser) Home keeps its flat backdrop instead of crawling
    const info = r.getContext().getExtension("WEBGL_debug_renderer_info");
    const gpu = info ? String(r.getContext().getParameter(info.UNMASKED_RENDERER_WEBGL)) : "";
    if (!r.capabilities.isWebGL2 || /[?&]rt=0/.test(location.search) || (/swiftshader|llvmpipe|software|basic render/i.test(gpu) && !/[?&]rt=1/.test(location.search))) { r.dispose(); cv.remove(); document.documentElement.dataset.rt = "off"; return null; }
    const uni = {
      uRes: { value: new THREE.Vector2(1, 1) }, uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uTarget: { value: new THREE.Vector3(2.7, 0.5, -3.8) },
      uFov: { value: THREE.MathUtils.degToRad(30) }, uLight: { value: new THREE.Vector3(4, 1.5, -2) },
      uBg: { value: new THREE.Color(0x060A18) }, uDark: { value: 1 }, uDrop: { value: [0, 0, 0, 0, 0, 0, 0] }, uInner: { value: 28 },
      uRefl: { value: 1 }, uReflSteps: { value: 70 }, uShSteps: { value: 48 }, uSoft: { value: 10 }, uAO: { value: 5 }, uHaze: { value: 1 }, uFog: { value: 1 },
      uLampCol: { value: new THREE.Color(1, 0.9, 0.76) }, uLampPow: { value: 1 },
      uNP: { value: 7 }, uOrb: { value: new THREE.Vector4(0.11, 1, 0, 0) }, uGridA: { value: new THREE.Vector3() }, uGridB: { value: new THREE.Vector3() }, uGrid: { value: new THREE.Vector2(1, 1) },
      uFloorL: { value: new THREE.Vector3() }, uFloorD: { value: new THREE.Vector3() }, uLook: { value: new THREE.Vector4(1, 1, 1, 1) },
      ...crystalUniforms(THREE),
    };
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, uniforms: uni, fragmentShader: RT_FRAG, depthTest: false, depthWrite: false,
      vertexShader: "void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }",
    }));
    const scene = new THREE.Scene(); scene.add(quad); const ocam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    // build the shader in the background (parallel shader compile), so a slow compiler never freezes the page
    // (until then Home keeps the table it draws without 3D: data-rt says when the scene is there, and it fades in)
    let ready = false; cv.style.opacity = "0"; cv.style.transition = "opacity .5s";
    Promise.resolve(r.compileAsync ? r.compileAsync(scene, ocam) : null).catch(() => {}).then(() => { ready = true; document.documentElement.dataset.rt = "on"; wake(); });
    function colours() {
      const bg = new THREE.Color(cssVar("--bg") || "#060A18"); bg.convertSRGBToLinear(); uni.uBg.value.copy(bg); uni.uDark.value = dark() ? 1 : 0;
    }
    colours();

    // where the lamp is aimed: the point on the floor under the mouse
    const REST = new THREE.Vector3(4.2, 0, -3.2), aim = REST.clone(), cur = aim.clone(), cam = new THREE.PerspectiveCamera(30, 1, 0.1, 80);
    let orbH = 1.45;
    const orbMode = () => (S.px && S.px.orbMove) || "mouse";     // follows the mouse, drifts on its own, or stays put
    const ndc = new THREE.Vector2(0.3, 0.1), lean = new THREE.Vector2(0.3, 0.1), REST_LEAN = new THREE.Vector2(0.3, 0.1), ray = new THREE.Raycaster(), ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit = new THREE.Vector3();
    let lastMove = 0;
    addEventListener("pointermove", e => {
      if (covered(cv)) return;
      if (!visible(cv) || orbMode() === "still" || (e.target && e.target.closest && e.target.closest(".studio"))) return;
      const b = cv.getBoundingClientRect();
      ndc.set(THREE.MathUtils.clamp(((e.clientX - b.left) / b.width) * 2 - 1, -1, 1), THREE.MathUtils.clamp(-((e.clientY - b.top) / b.height) * 2 + 1, -1, 1));
      cam.updateMatrixWorld(); ray.setFromCamera(ndc, cam);
      if (ray.ray.intersectPlane(ground, hit)) aim.set(THREE.MathUtils.clamp(hit.x, -2, 10), 0, THREE.MathUtils.clamp(hit.z, -10, 1.5));
      lastMove = performance.now(); sharp = false; wake();
    }, { passive: true });

    // Settings > Graphics decide the tracing quality; while moving, the render scale adapts between the quality's
    // limits to hold the frame rate, unless "sharp while moving" pins it to the still resolution
    let G = graphics(), scale = G.lo * 1.4, w = 0, h = 0, slow = 0, quick = 0;
    function config() {
      G = graphics();
      uni.uRefl.value = G.refl ? 1 : 0; uni.uReflSteps.value = G.reflSteps; uni.uShSteps.value = G.shSteps; uni.uSoft.value = G.soft;
      uni.uInner.value = { low: 14, medium: 22, high: 30, ultra: 44 }[T.gfxOwn ? T.gfxOwn("gfxQuality") : S.gfxQuality] || 30;
      uni.uAO.value = G.ao; uni.uFog.value = G.fog; uni.uLampCol.value.copy(G.lampCol); uni.uLampPow.value = G.lampPow;
      // Settings > Home scene (colours as plain 0-1 values, the floor in linear light, as the shader was tuned)
      const px = S.px || {}, n = (v, d) => (Number.isFinite(+v) ? +v : d);
      setCrystal(uni, px);
      uni.uHaze.value = G.haze * Math.max(0, n(px.orbGlow, 100)) / 100;
      uni.uOrb.value.set(0.11 * THREE.MathUtils.clamp(n(px.orbSize, 100), 30, 300) / 100, 1, 0, 0);
      uni.uGridA.value.set(...rgb01(px.gridA || px.glow, "#5EF0FF")); uni.uGridB.value.set(...rgb01(px.gridB || px.glow2, "#9B7BFF"));
      uni.uGrid.value.set(Math.max(0, n(px.grid, 100)) / 100, THREE.MathUtils.clamp(n(px.gridW, 100), 20, 400) / 100);
      const fl = new THREE.Color(/^#[0-9a-f]{6}$/i.test(px.floor || "") ? px.floor : "#1F2434"), fk = 1 - THREE.MathUtils.clamp(n(px.floorK, 57), 0, 100) / 100;
      uni.uFloorL.value.set(fl.r, fl.g, fl.b); uni.uFloorD.value.set(fl.r * fk, fl.g * fk, fl.b * fk);
      uni.uLook.value.set(Math.max(0, n(px.refl, 100)) / 100, Math.max(0, n(px.horizon, 100)) / 100, Math.max(0, n(px.studio, 100)) / 100, THREE.MathUtils.clamp(n(px.shadow, 100), 0, 200) / 100);
      orbH = 1.45 * THREE.MathUtils.clamp(n(px.orbHeight, 145), 60, 320) / 145;
      scale = G.fixed ? G.still : THREE.MathUtils.clamp(scale, G.lo, G.hi); sharp = false; wake();
    }
    let ratio = 0;   // the pixel ratio the canvas currently has
    function size(force, want = scale) {
      const W = cv.clientWidth, H = cv.clientHeight; if (!W || !H) return;
      if (!force && W === w && H === h && want === ratio) return;
      w = W; h = H; ratio = want; r.setPixelRatio(want); r.setSize(W, H, false);
      uni.uRes.value.set(cv.width, cv.height); cam.aspect = W / H; cam.fov = W < 720 ? 42 : 30; cam.updateProjectionMatrix(); uni.uFov.value = THREE.MathUtils.degToRad(cam.fov);
    }
    function adapt(ms) {
      const budget = 1000 / G.fps; if (ms > budget * 1.45) { slow++; quick = 0; } else if (ms < budget * 0.8) { quick++; slow = 0; } else { slow = quick = 0; }
      if (G.fixed) { scale = G.still; return; }
      if (slow > 8 && scale > G.lo) { scale = Math.max(G.lo, scale * 0.85); slow = 0; }
      if (quick > 40 && scale < G.hi) { scale = Math.min(G.hi, scale * 1.1); quick = 0; }
    }

    // While anything moves it renders at the adaptive scale; once everything has settled it traces one sharp frame at
    // full resolution and stops, like a renderer refining its image, so a still Home costs nothing.
    let raf = 0, prev = 0, intro = -1, drawn = 0, sharp = false;
    const delays = [0.15, 0.4, 0.3, 0.6, 0.7, 0.5, 0.25];
    function frame(now) {
      raf = 0; if (!ready || !visible(cv) || !on()) { prev = 0; return; }
      const dt = prev ? Math.min(0.05, (now - prev) / 1000) : 1 / 60; prev = now;
      const t = now / 1000, calm = still();
      const mode = orbMode(), leanOn = !(S.px && S.px.lean === false);
      if (mode === "still") aim.copy(REST);
      const drifting = mode === "drift" && !calm && now - lastMove > 2500;
      if (drifting) aim.set(3.3 + 2.3 * Math.sin(t * 0.23), 0, -3.7 + 1.9 * Math.sin(t * 0.37 + 1));
      const tilt = leanOn ? ndc : REST_LEAN;
      const settled = calm || (!drifting && intro >= 0 && t - intro > 1.8 && now - lastMove > 350 && Math.abs(cur.x - aim.x) + Math.abs(cur.z - aim.z) < 0.01 && Math.abs(lean.x - tilt.x) + Math.abs(lean.y - tilt.y) < 0.004);
      if (settled && sharp) return;
      if (now - drawn < 1000 / G.fps - 2 && !settled) { raf = requestAnimationFrame(frame); return; }   // frame-rate cap
      if (!settled && drawn && !sharp) adapt(now - drawn);
      size(false, settled ? G.still : scale);
      sharp = settled; drawn = now;
      if (intro < 0) intro = t;
      const k = calm || (S.px && S.px.intro === false) ? 99 : t - intro;
      // the pieces are set down one after another: a short fall, a soft landing
      uni.uDrop.value = delays.map(d => { const u = THREE.MathUtils.clamp((k - d) / 0.85, 0, 1); return (1 - (1 - Math.pow(1 - u, 3))) * 2.4 + (u === 0 ? 50 : 0); });
      const rate = calm ? 1e9 : 4.5;
      cur.x = damp(cur.x, aim.x, rate, dt); cur.z = damp(cur.z, aim.z, rate, dt);
      uni.uLight.value.set(cur.x, orbH + Math.sin(t * 1.3) * (calm ? 0 : 0.04), cur.z);
      lean.x = damp(lean.x, tilt.x, calm ? 1e9 : 2.2, dt); lean.y = damp(lean.y, tilt.y, calm ? 1e9 : 2.2, dt);
      const wide = w >= 720;
      cam.position.set((wide ? 1.2 : 2.8) + lean.x * 0.8, (wide ? 2.6 : 4.0) + lean.y * 0.3, (wide ? 7.6 : 9.0));
      cam.lookAt(uni.uTarget.value); uni.uCam.value.copy(cam.position); uni.uTime.value = t;
      r.render(scene, ocam);
      if (cv.style.opacity) cv.style.opacity = "";
      if (!sharp) raf = requestAnimationFrame(frame);
    }
    function wake() { if (!raf && visible(cv) && on()) raf = requestAnimationFrame(frame); }
    new MutationObserver(wake).observe(home, { attributes: true, attributeFilter: ["hidden", "class"] });
    new MutationObserver(() => { if (!covered(cv)) { sharp = false; wake(); } }).observe(document.body, { childList: true, attributes: true, attributeFilter: ["class"] });
    document.addEventListener("visibilitychange", wake);
    new ResizeObserver(() => { w = 0; sharp = false; wake(); }).observe(cv);
    config();
    return { wake, config, theme() { colours(); sharp = false; wake(); }, stop() { cancelAnimationFrame(raf); raf = 0; }, scale: () => scale, still: () => G.still };
  }

  // ================================================================ a brilliant move: a burst of light out of the square
  let burstR = null, burstCv = null, burstRun = 0;
  function burst(uci) {
    if (!on() || still() || !uci) return;
    const board = $("#board"), sq = $(`#squares [data-sq="${uci.slice(2, 4)}"]`); if (!board || !sq) return;
    const br = board.getBoundingClientRect(), sr = sq.getBoundingClientRect(); if (!br.width) return;
    if (!burstCv) { burstCv = document.createElement("canvas"); burstCv.className = "burst3d"; burstCv.setAttribute("aria-hidden", "true"); document.body.appendChild(burstCv); burstR = renderer(burstCv); burstR.toneMapping = THREE.NoToneMapping; }
    const run = ++burstRun;
    const pad = br.width * 0.4, W = br.width + pad * 2;
    Object.assign(burstCv.style, { left: br.left - pad + "px", top: br.top - pad + "px", width: W + "px", height: W + "px", display: "block" });
    burstR.setSize(W, W, false);
    const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
    const span = W / br.width * 8, dist = span / 2 / Math.tan(THREE.MathUtils.degToRad(15));
    cam.position.set(0, 0, dist); cam.lookAt(0, 0, 0);
    const cx = ((sr.left + sr.width / 2) - (br.left + br.width / 2)) / br.width * 8, cy = -((sr.top + sr.height / 2) - (br.top + br.height / 2)) / br.height * 8;
    const rich = S.fx !== "subtle";

    // slivers of light: thin, stretched along their flight, catching a flash as they spin
    const n = rich ? 70 : 28;
    const geo = new THREE.OctahedronGeometry(0.1, 0); geo.scale(0.45, 1.9, 0.45);
    const gc = glowHex(), light = k => mixHex(gc, "#FFFFFF", k);     // the burst is made of the glow colour (Settings > Prism look)
    const mat = new THREE.MeshStandardMaterial({ color: light(0.78), emissive: mixHex(gc, "#2A9CFF", 0.25), emissiveIntensity: 1.2, roughness: 0.15, metalness: 0.7, transparent: true });
    const shards = new THREE.InstancedMesh(geo, mat, n); scene.add(shards);
    const P = Array.from({ length: n }, () => {
      const a = Math.random() * Math.PI * 2, s = 1.6 + Math.pow(Math.random(), 0.6) * 5;
      return { v: new THREE.Vector3(Math.cos(a) * s, Math.sin(a) * s, 2 + Math.random() * 7), spin: (Math.random() - 0.5) * 10, roll: Math.random() * 6, k: 0.6 + Math.random() * 0.9 };
    });
    // sparks: tiny points that twinkle out
    const m = rich ? 140 : 50, spos = new Float32Array(m * 3), sv = Array.from({ length: m }, () => { const a = Math.random() * Math.PI * 2, s = 0.6 + Math.random() * 4.2; return [Math.cos(a) * s, Math.sin(a) * s, 1 + Math.random() * 5, Math.random()]; });
    const sgeo = new THREE.BufferGeometry(); sgeo.setAttribute("position", new THREE.BufferAttribute(spos, 3));
    const sparks = new THREE.Points(sgeo, new THREE.PointsMaterial({ map: dot(), size: 0.22, color: light(0.68), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    scene.add(sparks);
    // two thin rings, the second a beat behind
    const rings = [0, 0.09].map(d => { const g = new THREE.RingGeometry(0.46, 0.5, 96); const mm = new THREE.MeshBasicMaterial({ color: light(0.4), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }); const o = new THREE.Mesh(g, mm); o.position.set(cx, cy, 0.02); o.userData.d = d; scene.add(o); return o; });
    // a glow on the square itself
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: dot(), color: light(0.3), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    glow.position.set(cx, cy, 0.1); scene.add(glow);
    const flash = new THREE.PointLight(mixHex(gc, "#46D6FF", 0.2), 50, 10, 1.4); flash.position.set(cx, cy, 1.6); scene.add(flash, new THREE.AmbientLight(0xffffff, 0.5));
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), sc = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), vel = new THREE.Vector3(), q2 = new THREE.Quaternion();
    const t0 = performance.now(), D = 1.25, ease = u => 1 - Math.pow(1 - u, 3);
    function done() { if (run === burstRun) { burstCv.style.display = "none"; burstR.clear(); } geo.dispose(); mat.dispose(); sgeo.dispose(); sparks.material.dispose(); rings.forEach(o => { o.geometry.dispose(); o.material.dispose(); }); glow.material.dispose(); }
    (function f(now) {
      if (run !== burstRun) return done();
      const t = (now - t0) / 1000, u = t / D;
      if (u >= 1) return done();
      const travel = ease(Math.min(1, u * 1.15)) * D * 0.75;
      P.forEach((p, i) => {
        pos.set(cx + p.v.x * travel, cy + p.v.y * travel, p.v.z * travel - 4 * travel * travel);
        vel.set(p.v.x, p.v.y, p.v.z - 8 * travel).normalize(); q.setFromUnitVectors(up, vel); q2.setFromAxisAngle(vel, p.roll + p.spin * t); q.premultiply(q2);
        sc.setScalar(p.k * Math.min(1, u / 0.06) * (1 - ease(u))); m4.compose(pos, q, sc); shards.setMatrixAt(i, m4);
      });
      shards.instanceMatrix.needsUpdate = true; mat.emissiveIntensity = 1.2 + 2 * Math.max(0, 1 - u * 4);
      sv.forEach((s, i) => { const tt = ease(Math.min(1, u * 1.3)) * 1.1; spos[i * 3] = cx + s[0] * tt; spos[i * 3 + 1] = cy + s[1] * tt; spos[i * 3 + 2] = s[2] * tt - 2 * tt * tt; });
      sgeo.attributes.position.needsUpdate = true; sparks.material.opacity = (1 - u) * (0.7 + 0.3 * Math.sin(t * 40));
      rings.forEach(o => { const v = THREE.MathUtils.clamp((u - o.userData.d) / 0.7, 0, 1); o.scale.setScalar(0.6 + ease(v) * 7); o.material.opacity = v > 0 ? (1 - v) * 0.85 : 0; });
      const g = Math.max(0, 1 - u * 1.6); glow.scale.setScalar(1.2 + u * 2.5); glow.material.opacity = g * 0.9;
      flash.intensity = 50 * Math.max(0, 1 - u * 2.5);
      burstR.render(scene, cam); requestAnimationFrame(f);
    })(t0);
  }

  // ================================================================ game over: the kings
  let overR = null, overEnv = null, overRun = 0;
  function kings(payload) {
    const sheet = $("#overSheet .sheet"); if (!sheet || !on()) return;
    let cv = $("#over3d");
    if (!cv) { cv = document.createElement("canvas"); cv.id = "over3d"; cv.className = "over3d"; cv.setAttribute("aria-hidden", "true"); sheet.insertBefore(cv, $("#overResult")); overR = renderer(cv, { shadows: true }); overR.shadowMap.type = THREE.VSMShadowMap; overEnv = environment(overR); }
    cv.hidden = false;
    const run = ++overRun;
    const scene = new THREE.Scene(); scene.environment = overEnv;
    const cam = new THREE.PerspectiveCamera(26, 1, 0.1, 50);
    // a lacquered plinth with a thin ring of light around its edge
    const d = dark();
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(1.9, 1.98, 0.18, 96), new THREE.MeshPhysicalMaterial({ color: d ? 0x0C1431 : 0xE2E8F5, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.12, envMapIntensity: 0.5 }));
    plinth.position.y = -0.09; plinth.receiveShadow = true; scene.add(plinth);
    const band = new THREE.Mesh(new THREE.TorusGeometry(1.94, 0.012, 8, 160), new THREE.MeshBasicMaterial({ color: new THREE.Color(glowHex()) })); band.rotation.x = Math.PI / 2; band.position.y = 0.0; scene.add(band);
    const wk = piece("k", true), bk = piece("k", false); wk.position.x = -0.62; bk.position.x = 0.62; scene.add(wk, bk);
    const res = payload && payload.result, loser = res === "1-0" ? bk : res === "0-1" ? wk : null, winner = loser === wk ? bk : loser === bk ? wk : null;
    const spot = new THREE.SpotLight(0xFFF0DA, 60, 14, 0.36, 0.55, 1.4); spot.castShadow = true; spot.shadow.mapSize.set(1024, 1024); spot.shadow.radius = 6; spot.shadow.bias = -0.0002;
    const sx = winner ? winner.position.x : 0; spot.position.set(sx + 0.3, 5.2, 1.8); spot.target.position.set(sx, 0.5, 0);
    const H = 5, cone = beam(0xFFE6C0, H, Math.tan(0.36) * H * 0.9); cone.material.uniforms.uI.value = d ? 0.09 : 0.04; scene.add(cone);
    cone.position.copy(spot.position); cone.lookAt(spot.target.position); cone.rotateX(-Math.PI / 2);
    scene.add(spot, spot.target, new THREE.HemisphereLight(0x4C6BD0, 0x070A14, 0.35));
    const rim = new THREE.DirectionalLight(new THREE.Color(glowHex()), 2.2); rim.position.set(-3, 3, -5); scene.add(rim);
    // motes rising slowly in the winner's light
    const M = 40, mp = new Float32Array(M * 3), ms = Array.from({ length: M }, () => [Math.random(), Math.random(), Math.random()]);
    const mg = new THREE.BufferGeometry(); mg.setAttribute("position", new THREE.BufferAttribute(mp, 3));
    const motes = new THREE.Points(mg, new THREE.PointsMaterial({ map: dot(), size: 0.06, color: 0xFFE7C2, transparent: true, opacity: winner ? 0.8 : 0.35, depthWrite: false, blending: THREE.AdditiveBlending })); scene.add(motes);
    const side = loser === wk ? -1 : 1;
    function size() { const W = cv.clientWidth, Hh = cv.clientHeight; if (W && Hh && (cv.width !== Math.round(W * overR.getPixelRatio()))) { overR.setSize(W, Hh, false); cam.aspect = W / Hh; cam.updateProjectionMatrix(); } }
    let t0 = 0;
    (function f(now) {
      if (run !== overRun) return;
      if (!visible(cv)) { overR.clear(); return; }
      size(); if (!t0) t0 = now; const t = (now - t0) / 1000, k = still() ? 9 : t;
      // the loser leans, hangs for a moment, then falls back onto the plinth with a small settle
      if (loser) {
        const lean = THREE.MathUtils.clamp((k - 0.35) / 0.35, 0, 1) * 0.12, u = THREE.MathUtils.clamp((k - 0.85) / 0.55, 0, 1);
        const fallE = u * u, settle = k > 1.4 ? Math.sin(Math.min(1, (k - 1.4) / 0.35) * Math.PI) * 0.06 * (1 - Math.min(1, (k - 1.4) / 0.35)) : 0;
        const fall = Math.min(Math.PI / 2 - 0.1, lean + fallE * (Math.PI / 2 - 0.1 - lean)) - settle;
        loser.rotation.order = "YXZ"; loser.rotation.y = side * 0.55; loser.rotation.x = -fall;
        const r0 = 0.42; loser.position.z = -Math.sin(fall) * r0 * Math.cos(0.55); loser.position.x = side * 0.62 - side * Math.sin(fall) * r0 * Math.sin(0.55);
      }
      if (winner && !still()) winner.rotation.y = Math.sin(t * 0.7) * 0.35;
      for (let i = 0; i < M; i++) { const s = ms[i], y = ((s[1] + t * 0.08 * (0.5 + s[2])) % 1) * 2.6; mp[i * 3] = sx + (s[0] - 0.5) * 1.1; mp[i * 3 + 1] = y; mp[i * 3 + 2] = (s[2] - 0.5) * 1.1; }
      mg.attributes.position.needsUpdate = true;
      // a slow orbit, settling to the front
      const orbit = still() ? 0 : Math.sin(t * 0.35) * 0.28 * Math.min(1, t / 2);
      cam.position.set(Math.sin(orbit) * 7, 1.35, Math.cos(orbit) * 7); cam.lookAt(0, 0.62, 0);
      overR.render(scene, cam);
      if (!still() || k < 9) requestAnimationFrame(f);
    })(performance.now());
  }

  // ---------------------------------------------------------------- wiring
  let home = null, tried = false;
  // Home shows its scene only in the crystal room (shell.css), and the first time a graphics driver may need half a minute to
  // build it, in which the page can't even be reloaded: so it is built when Home is open there, and not before
  const seen = () => { const d = document.documentElement, h = $("#home"); return (!d.classList.contains("room") || d.dataset.room === "crystal") && !!h && !h.hidden; };
  function start() {
    document.documentElement.dataset.three = on() && gl ? "on" : "off";
    if (!gl || !on() || !seen()) { if (home) home.stop(); return; }
    if (!tried) { tried = true; home = homeScene(); } else if (home) home.wake();
  }
  T.on("brilliant", e => { if (gl && e && e.uci && S.gfxBurst !== false) burst(e.uci); });
  T.on("gameover", e => { if (!gl || !on() || S.gfxKings === false) return; const os = $("#overSheet");
    const go = () => { if (!os.hidden) { mo.disconnect(); kings(e); } };
    const mo = new MutationObserver(go); mo.observe(os, { attributes: true, attributeFilter: ["hidden"] }); setTimeout(() => mo.disconnect(), 15000); go(); });
  T.on("settings", k => { if (!k || ["three", "fx", "theme"].includes(k)) { start(); if (home && k === "theme") home.theme(); } });
  T.on("settings", k => { if (home && home.config && (!k || /^(gfx|lamp|px\.|accent|\*)/.test(k))) home.config(); if (home && (k === "px.bg" || k === "*" || k === "skin")) home.theme(); });
  new MutationObserver(() => home && home.theme()).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  new MutationObserver(start).observe(document.documentElement, { attributes: true, attributeFilter: ["data-room"] });
  if ($("#home")) new MutationObserver(() => { if (!tried) start(); }).observe($("#home"), { attributes: true, attributeFilter: ["hidden"] });
  start();
  T.three = { burst, kings, start, ok: gl };
}
