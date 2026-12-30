/* Tabula's 3D chessmen: loads the carved shapes (static/men3d.bin, made by carving/carve.py) and dresses them.
   Used by board3d.js. An ES module, loaded only when a 3D board is opened.

     loadMen(THREE, url, level)   -> { P: geometry, N: ..., duck: [body, beak, eyes] }, level 0 fine, 1 light
     studio(THREE, renderer, room) -> the light of the room as an environment map
     finish(THREE, name, lite, block) -> { man(colour), duck: [...], seed(n) }: the materials of a finish
     FINISHES                      -> { id: name } for the menus */

export const FINISHES = { wood: "Wood", ivory: "Ivory and ebony", marble: "Marble", glass: "Glass" };

export async function loadMen(THREE, url, level = 0) {
  const r = await fetch(url); if (!r.ok) throw new Error("men3d: " + r.status);
  const raw = await r.arrayBuffer(), dv = new DataView(raw);
  if (dv.getUint32(0) !== 0x4D454E31) throw new Error("men3d: not a men file");
  const ln = dv.getUint32(4, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(raw, 8, ln))), base = 8 + ln, out = {};
  for (const [k, sizes] of Object.entries(head.men)) {
    const s = sizes[Math.min(level, sizes.length - 1)], n = s.points, at = base + s.at;
    const i16 = new Int16Array(raw, at, n * 6), i8 = new Int8Array(raw, at, n * 12), u8 = new Uint8Array(raw, at, n * 12);
    const pos = new Float32Array(n * 3), nor = new Int8Array(n * 4), sky = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < 3; j++) { pos[i * 3 + j] = i16[i * 6 + j] / head.scale; nor[i * 4 + j] = i8[i * 12 + 8 + j]; }
      sky[i * 4] = u8[i * 12 + 6];
    }
    const all = new Uint16Array(raw.slice(base + s.tri, base + s.tri + s.count * 2)), P = new THREE.BufferAttribute(pos, 3);
    const ib = new THREE.InterleavedBuffer(nor, 4), sb = new THREE.InterleavedBuffer(sky, 4);
    const make = (from, count) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", P); g.setAttribute("normal", new THREE.InterleavedBufferAttribute(ib, 3, 0, true)); g.setAttribute("sky", new THREE.InterleavedBufferAttribute(sb, 1, 0, true));
      g.setIndex(new THREE.BufferAttribute(from || count < all.length ? all.slice(from, from + count) : all, 1));
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, s.high / 2, 0), Math.hypot(s.high / 2, s.wide));
      g.userData = { high: s.high, wide: s.wide }; return g;
    };
    out[k] = k === "duck" ? s.parts.map(([a, b]) => make(a, b)) : make(0, s.count);
  }
  return out;
}

// ---------------------------------------------------------------- the light
/** The room the men stand in: a wide window, a lamp overhead and two narrow lights that draw the edges. */
export function studio(THREE, renderer, room = {}) {
  const s = new THREE.Scene(), warm = new THREE.Color(room.warm || "#FFE2BC"), cool = new THREE.Color(room.cool || "#BFD4FF"), wall = new THREE.Color(room.wall || "#2A2622");
  const lamp = (w, h, x, y, z, c, power) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(power), side: THREE.DoubleSide }));
    m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m);
  };
  const box = new THREE.Mesh(new THREE.SphereGeometry(30, 32, 20), new THREE.ShaderMaterial({ side: THREE.BackSide, uniforms: { a: { value: wall }, b: { value: warm } },
    vertexShader: "varying vec3 v; void main(){ v = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
    fragmentShader: "varying vec3 v; uniform vec3 a, b; void main(){ float t = smoothstep(-.35, 1., v.y); gl_FragColor = vec4(mix(a * .32, a * 1.1 + b * .34, t), 1.); }" }));
  s.add(box);
  // the window, in four panes: a highlight with a shape reads as polish
  for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]]) lamp(4.6, 4.2, -11, 6.4 + j * 4.7, -6 + i * 5.1, cool, 7.2 * (room.window ?? 1));
  lamp(9, 9, 2.5, 15, 3, warm, 3.1); lamp(2.2, 11, 12, 6, -9, warm, 6.4); lamp(1.6, 10, 11, 5, 9, cool, 3.4); lamp(16, 2, 0, 5, 17, warm, 1.5);
  const p = new THREE.PMREMGenerator(renderer), t = p.fromScene(s, 0.012, 0.1, 60).texture;
  p.dispose(); s.traverse(o => { if (o.geometry) { o.geometry.dispose(); o.material.dispose(); } });
  return t;
}

// ---------------------------------------------------------------- the materials
/** A block of 32 x 32 x 32 random numbers: grain, veins and rings are read from it (formulas would keep the driver busy for seconds). */
export function grainBlock(THREE) {
  const n = 32, d = new Uint8Array(n * n * n); let s = 20877; for (let i = 0; i < d.length; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; d[i] = s >>> 24; }
  const t = new THREE.Data3DTexture(d, n, n, n); t.format = THREE.RedFormat; t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.minFilter = t.magFilter = THREE.LinearFilter; t.unpackAlignment = 1; t.needsUpdate = true; return t;
}
export const NOISE = /* glsl */`
uniform highp sampler3D uN;
float h31(vec3 p){ return textureLod(uN, (floor(p) + .5) / 32., 0.).r; }
float vn(vec3 p){ vec3 i = floor(p), f = fract(p); return textureLod(uN, (i + f * f * (3. - 2. * f) + .5) / 32., 0.).r; }
float fbm(vec3 p){ return vn(p) * .5 + vn(p * 2.03 + 7.1) * .27 + vn(p * 4.1 + 3.7) * .15 + vn(p * 8.3) * .08; }
/* wood with its grain along y: year rings round a heart beside the piece, fibres, pores. x: rings, y: fibre, z: pores */
vec3 timber(vec3 p, float rings){
  vec3 q = p; q.xz += (vec2(vn(p * vec3(1.7, .5, 1.7)), vn(p * vec3(1.7, .5, 1.7) + 19.)) - .5) * .32;
  float r = length(q.xz) * rings + vn(p * vec3(.8, .25, .8)) * 1.6, f = fract(r);
  float ring = smoothstep(0., .72, f) * (1. - smoothstep(.86, 1., f));
  float fibre = vn(p * vec3(44., 1.7, 44.)) * .55 + vn(p * vec3(110., 3.4, 110.)) * .45;
  float pore = smoothstep(.62, .95, vn(p * vec3(150., 9., 150.) + 31.)) * (.3 + .7 * ring);
  return vec3(ring * (.65 + .35 * vn(vec3(floor(r) * 3.7, 0., 1.))), fibre, pore); }
`;
/* a man who leaves the board: he crumbles away, and the edge of what is left glows */
export const GONE = `if (uGone > 0.) { float g = vn(vQ * 9.) * .6 + vn(vQ * 24.) * .4; g = (g - .2) / .6; if (g < uGone * 1.12) discard; float ed = 1. - smoothstep(0., .13, g - uGone * 1.12); outgoingLight += vec3(1., .62, .26) * ed * 2.2 * step(.001, uGone); }`;
const LOOKS = {
  // a: light tone, b: dark tone, kind: 1 timber, 2 ivory, 3 marble
  wood: { w: { a: "#EDCB95", b: "#BC8646", kind: 1, rough: 0.42, coat: 0.55, rings: 9 }, b: { a: "#5E3320", b: "#1E0E09", kind: 1, rough: 0.36, coat: 0.7, rings: 11 } },
  ivory: { w: { a: "#F3E7CE", b: "#DCC59C", kind: 2, rough: 0.34, coat: 0.45, rings: 9 }, b: { a: "#2B2322", b: "#0D0A0B", kind: 1, rough: 0.3, coat: 0.9, rings: 10 } },
  marble: { w: { a: "#EFEDE8", b: "#9B9EA6", kind: 3, rough: 0.2, coat: 0.6, rings: 5 }, b: { a: "#1D2024", b: "#C9BFAE", kind: 4, rough: 0.18, coat: 0.7, rings: 5 } },
};
function dress(THREE, m, o, lite, block) {
  const u = { uN: { value: block }, uSeed: { value: new THREE.Vector3() }, uA: { value: new THREE.Color(o.a) }, uB: { value: new THREE.Color(o.b) }, uGlow: { value: 0 }, uGone: { value: 0 }, uGlowC: { value: new THREE.Color("#FFFFFF") } };
  m.userData.u = u;
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute float sky; varying float vSky; varying vec3 vP;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvSky = sky; vP = position;");
    let f = s.fragmentShader.replace("#include <common>", `#include <common>\nvarying float vSky; varying vec3 vP; uniform vec3 uSeed, uA, uB, uGlowC; uniform float uGlow, uGone; float gRough = 0.;\n${NOISE}`);
    const paint = { 1: `vec3 t = timber(vP + uSeed, ${o.rings.toFixed(1)}); vec3 c = mix(uA, uB, t.x * .58 + (t.y - .5) * .5); c *= 1. - t.z * .2; gRough = t.y * .10 + t.z * .12;`,
      2: `vec3 q = vP + uSeed; float g = sin((q.y * 2.2 + fbm(q * vec3(5., 1.4, 5.)) * 2.4) * ${o.rings.toFixed(1)}) * .5 + .5; vec3 c = mix(uA, uB, g * .16 + smoothstep(.55, .9, fbm(q * 9.)) * .10); gRough = g * .05;`,
      3: `vec3 q = vP * 2.1 + uSeed; float n = fbm(q + fbm(q * 1.7) * 1.5); float vein = pow(1. - abs(2. * n - 1.), 16.) ; vec3 c = mix(uA, uB, clamp(vein * .75 + fbm(q * 3.) * .13, 0., 1.)); gRough = vein * .08;`,
      4: `vec3 q = vP * 1.9 + uSeed; float n = fbm(q + fbm(q * 1.9) * 1.7); float vein = pow(1. - abs(2. * n - 1.), 34.); vec3 c = mix(uA, uB, clamp(vein * .8, 0., 1.)) * (.8 + .5 * fbm(q * 4.)); gRough = vein * .1;` }[o.kind];
    f = f.replace("#include <color_fragment>", `#include <color_fragment>\n{ ${paint} float dust = smoothstep(.75, .2, vSky); diffuseColor.rgb *= c * mix(1., .62, dust); }`)
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor + gRough + (1. - vSky) * .18, .04, 1.);")
      .replace("#include <aomap_fragment>", `{ float ao = mix(.12, 1., smoothstep(0., .95, vSky)); reflectedLight.indirectDiffuse *= ao; reflectedLight.directDiffuse *= mix(.62, 1., ao);
        float so = clamp(pow(saturate(dot(normal, normalize(vViewPosition))) + ao, 1.6) - 1. + ao, 0., 1.); reflectedLight.indirectSpecular *= so; reflectedLight.directSpecular *= mix(.4, 1., ao);
        #ifdef USE_CLEARCOAT\n clearcoatSpecularIndirect *= so;\n #endif\n }`)
      .replace("#include <opaque_fragment>", `{ float e = pow(1. - saturate(dot(normal, normalize(vViewPosition))), 2.2); outgoingLight += uGlowC * uGlow * (e * 1.1 + .10); }\n${GONE.replace(/vQ/g, "vP")}\n#include <opaque_fragment>`);
    s.fragmentShader = f;
  };
  m.customProgramCacheKey = () => `man${o.kind}|${o.rings}|${lite}`;
  return m;
}
const seedOf = n => [Math.sin(n * 12.9) * 1.1 + 1.6, (n * 0.731) % 7, Math.cos(n * 7.7) * 1.1 + 0.9];

/** The materials of a finish. Every man gets one of his own (man("w")), with his own grain, glow and dissolve; the shader behind them is one. */
export function finish(THREE, name, lite = false, block = grainBlock(THREE)) {
  const plain = (color, rough) => new THREE.MeshPhysicalMaterial({ color, roughness: rough, clearcoat: 0.8, clearcoatRoughness: 0.1 });
  const duck = [plain("#FFC21A", 0.42), plain("#F2700F", 0.4), plain("#15110E", 0.12)];
  const man = c => {
    if (name === "glass") {
      const white = c === "w";
      return clear(THREE, new THREE.MeshPhysicalMaterial({ color: white ? "#FFFFFF" : "#A9B8E0", roughness: 0.035, metalness: 0, ior: 1.5, specularIntensity: 1, envMapIntensity: white ? 1.25 : 1.1, transmission: 1, thickness: white ? 0.5 : 0.62,
        attenuationColor: new THREE.Color(white ? "#E4F4FF" : "#22357E"), attenuationDistance: white ? 2.4 : 0.62, dispersion: lite ? 0 : 1.6, transparent: true }), white, lite, block);
    }
    const o = (LOOKS[name] || LOOKS.wood)[c === "b" ? "b" : "w"], q = { color: 0xffffff, roughness: o.rough, metalness: 0, envMapIntensity: 1 };
    return dress(THREE, lite ? new THREE.MeshStandardMaterial(q) : new THREE.MeshPhysicalMaterial({ ...q, clearcoat: o.coat, clearcoatRoughness: 0.12 }), o, lite, block);
  };
  return { man, duck, seed: n => new THREE.Vector3(...seedOf(n)), dispose: () => duck.forEach(m => m.dispose()) };
}
/* Glass: three's transmission bends the view of what stands behind; this adds the darker rim and the glow of a selected man. */
function clear(THREE, m, white, lite, block) {
  const u = { uN: { value: block }, uSeed: { value: new THREE.Vector3() }, uGlow: { value: 0 }, uGone: { value: 0 }, uGlowC: { value: new THREE.Color("#FFFFFF") } };
  m.userData.u = u;
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute float sky; varying float vSky; varying vec3 vQ;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvSky = sky; vQ = position;");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vSky; varying vec3 vQ; uniform vec3 uGlowC; uniform float uGlow, uGone;\n" + NOISE)
      .replace("#include <opaque_fragment>", `{ // what is seen through the glass, a little of its own colour with light and shade in it, dark edges, and the reflections on top
        float e = 1. - saturate(dot(normal, normalize(vViewPosition))), rim = pow(e, 2.5), lit = .5;
        #if NUM_DIR_LIGHTS > 0\n lit = saturate(dot(normal, directionalLights[0].direction) * .6 + .4);\n #endif\n
        vec3 body = ${white ? "mix(vec3(.10, .19, .32), vec3(.70, .86, 1.02), lit * lit)" : "mix(vec3(.004, .012, .05), vec3(.05, .13, .42), lit * lit)"} * mix(.55, 1., vSky), through = totalDiffuse${white ? " * vec3(.80, .93, 1.04)" : ""};
        through = mix(through, body, ${white ? ".52" : ".55"}); through *= 1. - ${white ? ".72" : ".5"} * rim * (1. - rim * .4);
        outgoingLight = through + totalSpecular * ${white ? "2.8" : "2.4"} + ${white ? "vec3(.72, .92, 1.10) * .34" : "vec3(.30, .50, 1.) * .34"} * pow(e, 5.);
        diffuseColor.a = 1.;\n #ifdef USE_TRANSMISSION\n material.transmissionAlpha = mix(material.transmissionAlpha, 1., ${white ? ".86" : ".9"});\n #endif\n
        outgoingLight += uGlowC * uGlow * (pow(e, 2.) + .12); }\n${GONE}\n#include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => `clear${white}|${lite}`;
  return m;
}
