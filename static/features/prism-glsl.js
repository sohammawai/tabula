/* Shared GLSL for the Prism look: chess pieces as signed distance fields, and the crystal they are made of.
   Used by the ray-traced pieces on the playing board (crystal.js) and by the Home scene (stage3d.js).
   A shader that includes PIECES + CRYSTAL must #define PS (the size of one piece unit on screen or in the world)
   and define `vec3 envLook(vec3 o, vec3 r)`: what a ray leaving the glass sees. Piece units: base radius 0.4,
   the king 1.42 tall. Type codes: 0 king, 1 queen, 2 rook, 3 bishop, 4 knight, 5 pawn.
   The glass itself (colours, depth, inner light, sheen, frost, refraction, rainbow, shine) comes from Settings >
   Crystal pieces through the uniforms CRYSTAL declares; crystalUniforms() makes them and setCrystal() fills them. */
export const PIECES = /* glsl */ `
#define PI 3.14159265
float smin(float a, float b, float k) { float h = clamp(.5 + .5 * (b - a) / k, 0., 1.); return mix(b, a, h) - k * h * (1. - h); }
float sdTrap(vec2 p, float r1, float r2, float he) {
  vec2 k1 = vec2(r2, he), k2 = vec2(r2 - r1, 2. * he); p.x = abs(p.x);
  vec2 ca = vec2(p.x - min(p.x, (p.y < 0.) ? r1 : r2), abs(p.y) - he);
  vec2 cb = p - k1 + k2 * clamp(dot(k1 - p, k2) / dot(k2, k2), 0., 1.);
  float s = (cb.x < 0. && ca.y < 0.) ? -1. : 1.; return s * sqrt(min(dot(ca, ca), dot(cb, cb)));
}
float rev(vec3 p, float y0, float y1, float r1, float r2) { return sdTrap(vec2(length(p.xz), p.y - (y0 + y1) * .5), r1, r2, (y1 - y0) * .5); }
float tor(vec3 p, float y, float R, float r) { return length(vec2(length(p.xz) - R, p.y - y)) - r; }
float sph(vec3 p, float y, float r) { return length(p - vec3(0., y, 0.)) - r; }
float box(vec3 p, vec3 b) { vec3 q = abs(p) - b; return length(max(q, 0.)) + min(max(q.x, max(q.y, q.z)), 0.); }
vec3 polar(vec3 p, float n) { float s = 2. * PI / n, a = mod(atan(p.z, p.x) + s * .5, s) - s * .5, r = length(p.xz); return vec3(cos(a) * r, p.y, sin(a) * r); }
float cap3(vec3 p, vec3 a, vec3 b, float r) { vec3 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0., 1.); return length(pa - ba * h) - r; }
float cro(vec2 a, vec2 b) { return a.x * b.y - a.y * b.x; }
float ucap2(vec2 p, vec2 pa, vec2 pb, float ra, float rb) {      // a 2D capsule with different radii at its ends
  p -= pa; pb -= pa; float h = dot(pb, pb);
  vec2 q = vec2(dot(p, vec2(pb.y, -pb.x)), dot(p, pb)) / h; q.x = abs(q.x);
  float b = ra - rb; vec2 c = vec2(sqrt(h - b * b), b);
  float k = cro(c, q), m = dot(c, q), n = dot(q, q);
  if (k < 0.) return sqrt(h * n) - ra;
  if (k > c.x) return sqrt(h * (n + 1. - 2. * q.y)) - rb;
  return m - ra;
}

float base(vec3 p) { return smin(rev(p, 0., .12, .40, .35) - .012, tor(p, .145, .29, .045), .03); }
float pawn(vec3 p) { float d = smin(base(p), rev(p, .14, .47, .21, .10), .05); d = smin(d, tor(p, .49, .14, .035), .03); return smin(d, sph(p, .68, .16), .04); }
float rook(vec3 p) {
  float d = smin(base(p), rev(p, .14, .72, .27, .21), .05); d = smin(d, tor(p, .73, .25, .035), .03);
  float top = max(rev(p, .72, .93, .29, .29) - .01, -rev(p, .82, 1.1, .2, .2));
  top = max(top, -box(polar(p, 6.) - vec3(.28, .93, 0.), vec3(.12, .075, .055)));
  return smin(d, top, .02);
}
float bishop(vec3 p) {
  float d = smin(base(p), rev(p, .14, .58, .21, .11), .05); d = smin(d, tor(p, .6, .155, .035), .03);
  vec3 m = p - vec3(0., .84, 0.); float e = (length(m / vec3(.19, .27, .19)) - 1.) * .18;
  float c = cos(.7), s = sin(.7); vec3 q = m; q.xy = mat2(c, -s, s, c) * q.xy;
  e = max(e, -box(q - vec3(0., .07, 0.), vec3(.022, .2, .3)));
  return smin(smin(d, e, .04), sph(p, 1.14, .065), .02);
}
float queen(vec3 p) {
  float d = smin(base(p), rev(p, .14, .76, .24, .12), .05); d = smin(d, tor(p, .78, .19, .04), .03);
  d = smin(d, rev(p, .8, 1.02, .13, .25), .03);
  d = smin(d, length(polar(p, 9.) - vec3(.245, 1.04, 0.)) - .045, .02);
  return smin(d, sph(p, 1.1, .09), .03);
}
float king(vec3 p) {
  float d = smin(base(p), rev(p, .14, .8, .25, .13), .05); d = smin(d, tor(p, .82, .2, .04), .03);
  d = smin(d, rev(p, .84, 1.08, .14, .24), .03); d = smin(d, rev(p, 1.07, 1.13, .24, .15) - .01, .02);
  d = min(d, box(p - vec3(0., 1.27, 0.), vec3(.035, .13, .035)) - .012);
  return min(d, box(p - vec3(0., 1.29, 0.), vec3(.1, .035, .035)) - .012);
}
// the knight: a side profile (facing -x) given thickness, with ears, eyes and nostrils, turned a little toward you
float knight2(vec2 q) {
  float d = ucap2(q, vec2(.07, .18), vec2(.02, .78), .215, .15);                 // neck
  d = smin(d, ucap2(q, vec2(.17, .3), vec2(.1, .99), .1, .068), .06);             // mane along the back of the neck
  d = smin(d, ucap2(q, vec2(0., .9), vec2(-.41, .6), .15, .082), .07);           // head, drooping to the muzzle
  d = smin(d, length(q - vec2(-.02, .95)) - .13, .05);                           // brow
  d = smin(d, length(q - vec2(-.1, .74)) - .12, .05);                            // cheek
  d = smin(d, length(q - vec2(-.06, .4)) - .17, .08);                            // chest
  d = max(d, -(length(q - vec2(-.32, .36)) - .19));                               // the throat under the jaw
  d = max(d, -ucap2(q, vec2(-.3, .615), vec2(-.5, .585), .013, .013));           // the mouth
  return d;
}
float knight(vec3 p) {
  float c = cos(.24), s = sin(.24); p.xz = mat2(c, -s, s, c) * p.xz;
  float th = mix(.078, .14, clamp((p.x + .4) / .46, 0., 1.));
  vec2 w = vec2(knight2(p.xy), abs(p.z) - th);
  float body = min(max(w.x, w.y), 0.) + length(max(w, 0.)) - .045;
  float d = smin(base(p), body, .06);
  vec3 e = vec3(p.x, p.y, abs(p.z));
  d = smin(d, cap3(e, vec3(.04, .99, .06), vec3(.09, 1.17, .045), .032), .03);  // ears
  d = max(d, -(length(e - vec3(-.13, .88, .13)) - .032));                       // eyes
  d = max(d, -(length(e - vec3(-.45, .66, .06)) - .024));                       // nostrils
  return d;
}
float pieceSdf(int t, vec3 p) {
  if (t == 0) return king(p); if (t == 1) return queen(p); if (t == 2) return rook(p);
  if (t == 3) return bishop(p); if (t == 4) return knight(p); return pawn(p);
}
`;

export const CRYSTAL = /* glsl */ `
vec3 envLook(vec3 o, vec3 r);
// the glass, from Settings > Crystal pieces (W: white pieces, B: black pieces)
uniform vec3 uAbsW; uniform vec3 uAbsB;      // absorption per piece unit (Beer-Lambert): the glass colour and its depth
uniform vec3 uCoreW; uniform vec3 uCoreB;    // the light held inside the glass
uniform vec4 uGlass;                         // refractive index, rainbow spread, reflection scale, lamp highlight scale
uniform vec4 uSurf;                          // sheen W, sheen B, frost W, frost B
uniform vec4 uCausW; uniform vec4 uCausB;    // the colour of the light each focuses (rgb) and how much (a)
uniform vec2 uTrans;                         // how much light gets through, W and B (0 to 1)
uniform vec3 uBodyW; uniform vec3 uBodyB;    // a flat stand-in colour for cheap reflections
uniform int uZero;                           // always 0: a loop that starts from it cannot be unrolled at compile time
float P(int t, vec3 q) { return pieceSdf(t, q / PS) * PS; }
vec3 pnormal(int t, vec3 p) {                // the tetrahedron normal, as a loop so the piece shapes are compiled once, not four times
  vec3 n = vec3(0.);
  for (int i = uZero; i < 4; i++) { vec3 e = .5773 * (2. * vec3(float(((i + 3) >> 1) & 1), float((i >> 1) & 1), float(i & 1)) - 1.); n += e * P(t, p + e * .0009 * PS); }
  return normalize(n);
}
// a ray leaving the glass: refracted, or (when the angle is too steep) reflected back in
vec3 exitDir(vec3 t1, vec3 no, float eta, vec3 fb) { vec3 e = refract(t1, -no, eta); return dot(e, e) < .01 ? fb : e; }
// A crystal surface seen along d at p (normal n), in the piece's own frame. The ray refracts in, crosses the glass,
// and refracts out in three wavelengths (the rainbow fringes); Beer-Lambert absorption tints it by the distance
// travelled inside. Frost scatters both the reflection and what is seen through the glass.
vec3 crystal(int t, float side, vec3 p, vec3 n, vec3 d, vec3 Lp, vec3 lampCol, float lampPow, float glow, int steps) {
  bool wh = side < .5;
  float ci = clamp(dot(n, -d), 0., 1.);
  float f0 = wh ? .04 : .07;
  float F = clamp((f0 + (1. - f0) * pow(1. - ci, 5.)) * uGlass.z, 0., 1.);
  float frost = wh ? uSurf.z : uSurf.w;
  // Frost scatters each ray by a different random amount per pixel, a grainy blur like real frosted glass.
  // (No extra lookups: on Windows each envLook is compiled out in full, so more of them make the shader too big.)
  vec3 jit = frost * .55 * (fract(sin(vec3(dot(gl_FragCoord.xy, vec2(12.9898, 78.233)), dot(gl_FragCoord.xy, vec2(39.346, 11.135)), dot(gl_FragCoord.xy, vec2(73.156, 52.235)))) * 43758.5453) - .5);
  vec3 rdir = normalize(reflect(d, n) + jit), po = p + n * .003 * PS;
  vec3 refl = envLook(po, rdir);
  float ior = uGlass.x;
  vec3 t1 = refract(d, n, 1. / ior);
  vec3 q = p - n * .004 * PS; float L = 0., deep = 0.;
  for (int i = 0; i < steps; i++) {          // a loop with a variable length: compilers cannot unroll it
    float h = -P(t, q); if (h < .0012 * PS) break;
    deep = max(deep, h); float s = max(h, .006 * PS); q += t1 * s; L += s;
  }
  vec3 no = pnormal(t, q);
  vec3 eG = refract(t1, -no, ior);
  vec3 tr;
  if (dot(eG, eG) < .01) tr = envLook(q, reflect(t1, -no)) * .75;          // total internal reflection
  else {
    vec3 eR = exitDir(t1, no, ior - uGlass.y, eG), eB = exitDir(t1, no, ior + uGlass.y, eG);
    tr = vec3(envLook(q, normalize(eR + jit)).r, envLook(q, normalize(eG + jit)).g, envLook(q, normalize(eB + jit)).b);
  }
  float Lu = L / PS;
  vec3 absorb = wh ? uAbsW : uAbsB;
  tr *= exp(-absorb * Lu);
  float thick = smoothstep(.015, .15, deep / PS);
  vec3 col = tr + (wh ? uCoreW : uCoreB) * (1. + glow) * thick;
  // frosted glass is milky: the lamp's light scatters inside it and comes back out
  col += frost * (.05 + .1 * lampCol * lampPow) * exp(-absorb * .35);
  vec3 Ld = normalize(Lp - p);
  float sp = max(dot(rdir, Ld), 0.);
  vec3 spec = lampCol * lampPow * uGlass.w * (pow(sp, mix(260., 26., frost)) * 7. * (1. - .75 * frost) + pow(sp, 18.) * .14);
  vec3 film = .5 + .5 * cos(6.2831 * (vec3(0., .33, .67) + 1.8 * ci + .15));
  vec3 irid = film * pow(1. - ci, 2.2) * (wh ? uSurf.x : uSurf.y);
  return mix(col, refl, F) + spec + irid;
}
// How much lamp light reaches the ground point g past piece t (1 lit, 0 dark); thru: path length inside the glass.
float lampShadow(int t, vec3 g, vec3 Lp, int steps, out float thru) {
  vec3 Ld = Lp - g; float dl = length(Ld); Ld /= dl;
  float res = 1., s = .012 * PS; thru = 0.;
  for (int i = 0; i < steps; i++) {
    float h = P(t, g + Ld * s);
    float st = clamp(abs(h), .012 * PS, .16 * PS);
    if (h < 0.) thru += st;
    res = min(res, 9. * h / s);
    s += st; if (s > 1.9 * PS + 1.) break;
  }
  return clamp(res, 0., 1.);
}
// the colour of the light a piece focuses into its shadow: its own tint, split into a rainbow by the dispersion
vec3 causticOf(float side, vec3 g, float thru) {
  vec4 c = side < .5 ? uCausW : uCausB;
  vec3 fringe = .5 + .5 * cos(6.2831 * (vec3(0., .33, .67) + atan(g.x, g.z) * .5 + thru * 3.));
  return mix(c.rgb, fringe, clamp(uGlass.y / .03 * .35, 0., .8)) * c.a;
}
vec3 aces(vec3 x) { return clamp(x * (2.51 * x + .03) / (x * (2.43 * x + .59) + .14), 0., 1.); }
`;

// ---------------------------------------------------------------- the glass, from settings
// Colours are read as plain 0-1 values (the shaders were tuned that way), not converted to linear light.
export const GLASS = {           // the Prism defaults, used for any colour left empty in settings
  wTint: "#9BD1E9", wCore: "#9EDBFF", bTint: "#39345E", bCore: "#521FA8",
};
const DEPTH = { w: 1, b: 6 };    // black glass is six times as dense at the same "Colour depth"
const rgb = (hex, fb) => { const h = /^#[0-9a-f]{6}$/i.test(hex || "") ? hex : fb, n = parseInt(h.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
const num = (v, d) => (Number.isFinite(+v) ? +v : d);
// px: the settings object S.px. Returns everything the shaders need, as plain numbers.
export function glassOf(px = {}) {
  const side = s => {
    const tint = rgb(px[s + "Tint"], GLASS[s + "Tint"]), core = rgb(px[s + "Core"], GLASS[s + "Core"]);
    const depth = Math.max(0, num(px[s + "Depth"], 100)) / 100 * DEPTH[s];
    const abs = tint.map(c => -Math.log(Math.max(c, 1 / 255)) * depth);
    const glow = Math.max(0, num(px[s + "Glow"], s === "w" ? 34 : 7)) / 100;
    const T = abs.reduce((a, k) => a + Math.exp(-k * 0.35), 0) / 3;              // light through a typical piece
    const peak = Math.max(...core, 0.05), hue = core.map(c => c / peak);
    const caus = (0.05 + 0.26 * T) * Math.max(0, num(px.caustic, 100)) / 100;
    const body = abs.map((k, i) => 0.55 * Math.exp(-k * 0.8) + core[i] * glow * 0.6 + (s === "b" ? 0.02 : 0));
    return { abs, core: core.map(c => c * glow), T, hue, caus, body,
             sheen: Math.max(0, num(px[s + "Irid"], s === "w" ? 10 : 24)) / 100, frost: Math.min(1, Math.max(0, num(px[s + "Frost"], 0)) / 100) };
  };
  const w = side("w"), b = side("b");
  return { w, b, ior: Math.min(2.6, Math.max(1.05, num(px.ior, 150) / 100)), spread: 0.03 * Math.max(0, num(px.disp, 100)) / 100,
           shine: Math.max(0, num(px.shine, 100)) / 100, spark: Math.max(0, num(px.spark, 100)) / 100 };
}
export function crystalUniforms(THREE) {
  const v3 = () => ({ value: new THREE.Vector3() }), v4 = () => ({ value: new THREE.Vector4() });
  return { uZero: { value: 0 }, uAbsW: v3(), uAbsB: v3(), uCoreW: v3(), uCoreB: v3(), uGlass: v4(), uSurf: v4(), uCausW: v4(), uCausB: v4(),
           uTrans: { value: new THREE.Vector2() }, uBodyW: v3(), uBodyB: v3() };
}
export function setCrystal(u, px) {
  const g = glassOf(px);
  u.uAbsW.value.set(...g.w.abs); u.uAbsB.value.set(...g.b.abs); u.uCoreW.value.set(...g.w.core); u.uCoreB.value.set(...g.b.core);
  u.uGlass.value.set(g.ior, g.spread, g.shine, g.spark); u.uSurf.value.set(g.w.sheen, g.b.sheen, g.w.frost, g.b.frost);
  u.uCausW.value.set(...g.w.hue, g.w.caus); u.uCausB.value.set(...g.b.hue, g.b.caus); u.uTrans.value.set(g.w.T, g.b.T);
  u.uBodyW.value.set(...g.w.body); u.uBodyB.value.set(...g.b.body);
  return g;
}
