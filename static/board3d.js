/* The board in 3D, for the main board and the Play page. An ES module, loaded only when 3D is switched on.

   The flat board stays the one that knows the game. This lays a picture over it, in four layers:
     1  the wooden board (a picture, painted again only when the view turns)
     2  the flat board's own marks, dots, arrows, letters, fog: the same elements, laid on the surface by a CSS
        matrix that is exactly the camera's (class b3p on the element)
     3  the men, their shadows and reflections (WebGL, transparent)
     4  what stands upright over the board: badges, the promotion box (placed with view.project)
   Nothing is drawn while nothing moves.

   open({ board, three, men, theme, finish, quality, view, ... }) -> view, with
     set(list, { animate, ms })  the men: [{ key, c: "w"|"b", t: "P".."K"|"A"|"F"|"duck", f, r }]; the same key is the same man
     pick(x, y, men)             the square under a point of the screen: { f, r } or null; men: a man's body counts for his square
     grab / carry / drop         dragging a man
     project(f, r, h, dx, dz)    where a place over a square is on the board element: { x, y, k } in shares of its width
     turn(flipped), look(name), orbit(event), theme(t), finish(name), select, glow, fall, close */
const DEG = Math.PI / 180, EDGE = 0.36, DEEP = 0.36, BIG = 1.12;      // (the frame's width, the board's thickness, how much larger than carved the men stand)
export const VIEWS = { seat: { el: 57, az: 0 }, low: { el: 31, az: 0 }, top: { el: 89, az: 0 } };
const CSS = `.b3on { overflow: visible !important; clip-path: inset(calc(-1 * var(--b3pad, 0px))); background: none !important; box-shadow: none !important; }
.b3on > .b3base, .b3on > .b3men { position: absolute; pointer-events: none; display: block; max-width: none; inset: auto; }
.b3on > .b3base { z-index: 0; pointer-events: auto; } .b3on > .b3men { z-index: 8; }
.b3on > .b3p { transform: var(--b3m); transform-origin: 0 0; background: none; box-shadow: none; border-radius: 0; overflow: visible; }
.b3on > .b3hide { opacity: 0 !important; }
.b3fade { animation: b3in .5s ease-out; } @keyframes b3in { from { opacity: 0; } }
@supports (overflow-clip-margin: 1px) { .b3on { overflow: clip !important; overflow-clip-margin: var(--b3pad, 0px); clip-path: none; } }`;

/** The light, the frame and the men that suit each room (static/features/shell.js and static/online/online.js name the rooms). */
export const ROOMS = {
  aurora: { finish: "wood", warm: "#FFF0DA", cool: "#A9D8E0", wall: "#1C3440", line: "#A6D9C2" },
  midnight: { finish: "wood", warm: "#FFE9CC", cool: "#AFC4FF", wall: "#1E2436", line: "#D2A862" },
  forest: { finish: "wood", warm: "#FFE7C0", cool: "#CFE8D6", wall: "#1B2C22", line: "#D8B25E" },
  ember: { finish: "wood", warm: "#FFD9A6", cool: "#FFDFC2", wall: "#33211A", line: "#E0A860" },
  amethyst: { finish: "glass", warm: "#F3E4FF", cool: "#C9B4FF", wall: "#2A2145", line: "#C9A2F0" },
  harbour: { finish: "marble", warm: "#EFF8FF", cool: "#A8E4F0", wall: "#16303F", line: "#9ED2DA" },
  graphite: { finish: "ivory", warm: "#FFF6EA", cool: "#D8E2F2", wall: "#26282C", line: "#B9BEC8" },
  crystal: { finish: "glass", warm: "#E8EEFF", cool: "#A9C2FF", wall: "#1A2242", line: "#AFC3F2" },
  daylight: { finish: "wood", warm: "#FFF6E6", cool: "#DCE8FF", wall: "#8D97A8", line: "#C08F4C", shadow: 0.36, dim: 0.5 },
};
const suit = o => { const r = ROOMS[o.room] || ROOMS.midnight; return { ...r, light: o.light || "#E8D3AE", dark: o.dark || "#8A5A36", ...(o.theme || {}), finish: !o.finish || o.finish === "auto" ? r.finish : o.finish }; };

export async function open(o) {
  // (the same version stamp as this file, so that both are always of one age)
  const { loadMen, studio, finish: dress, grainBlock, NOISE } = await import("./men3d.js" + new URL(import.meta.url).search);
  const THREE = await o.three(), board = o.board, W = () => board.clientWidth;
  if (!document.getElementById("b3css")) { const s = document.createElement("style"); s.id = "b3css"; s.textContent = CSS; document.head.appendChild(s); }
  const touchy = matchMedia("(pointer: coarse)").matches, lite = o.quality === "light" || (o.quality !== "best" && touchy);
  const canvas = document.createElement("canvas"), ground = document.createElement("canvas"); canvas.className = "b3men b3fade"; ground.className = "b3base b3fade";
  const R = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  const men3 = await loadMen(THREE, o.men, lite ? 1 : 0).catch(e => { R.dispose(); throw e; });
  R.toneMapping = THREE.ACESFilmicToneMapping; R.shadowMap.enabled = true; R.shadowMap.type = THREE.PCFSoftShadowMap; R.shadowMap.autoUpdate = false; R.setClearColor(0, 0); R.autoClear = true;
  const ink = ground.getContext("2d"), V = (x, y, z) => new THREE.Vector3(x, y, z);
  let T = suit(o), F = null, env = null, closed = false;

  // ================================================================ the board itself
  const base = new THREE.Scene(), stage = new THREE.Scene(), cam = new THREE.PerspectiveCamera(27, 1, 1, 80); cam.matrixAutoUpdate = true;
  const block = grainBlock(THREE), U = { uN: { value: block }, uL: { value: new THREE.Color() }, uD: { value: new THREE.Color() }, uGrain: { value: 1 }, uA: { value: new THREE.Color() }, uB: { value: new THREE.Color() }, uLine: { value: new THREE.Color() } };
  const wood = (rough, coat, body) => {
    const m = lite ? new THREE.MeshStandardMaterial({ roughness: rough }) : new THREE.MeshPhysicalMaterial({ roughness: rough, clearcoat: coat, clearcoatRoughness: 0.16 });
    m.onBeforeCompile = s => {
      Object.assign(s.uniforms, U);
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vP;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvP = position;");
      s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>\nvarying vec3 vP; uniform vec3 uL, uD, uA, uB, uLine; uniform float uGrain; float gR = 0.;\n${NOISE}`)
        .replace("#include <color_fragment>", `#include <color_fragment>\n{ ${body} diffuseColor.rgb = c; }`)
        .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor + gR, .05, 1.);");
    };
    m.customProgramCacheKey = () => body.length + "b" + lite; return m;
  };
  // the squares: each one a piece of veneer of its own, light ones with the grain one way, dark ones the other
  const field = wood(0.36, 0.55, `vec2 g = vP.xz + 4., k = clamp(floor(g), 0., 7.), e = abs(fract(g) - .5); float odd = mod(k.x + k.y, 2.);
    vec3 q = odd > .5 ? vec3(vP.x, vP.z, 0.) : vec3(vP.z, vP.x, 0.); q += vec3(sin(k.x * 7.3 + k.y * 3.1) * 1.4 + 1.8, k.x * 3.7 + k.y * 5.3, .4 + .13 * k.y);
    vec3 t = timber(q * vec3(1., .55, 1.), 5.5); float tone = (t.x - .45) * .17 + (t.y - .5) * .20 + (h31(vec3(k, 3.)) - .5) * .075; vec3 c = mix(uL, uD, odd);
    c *= 1. - tone * uGrain; c *= 1. - t.z * .10 * uGrain; float seam = smoothstep(.4925, .4985, max(e.x, e.y)); c *= 1. - seam * .42; gR = (t.y * .10 + seam * .3) * uGrain;`);
  const top = new THREE.Mesh(new THREE.PlaneGeometry(8, 8).rotateX(-Math.PI / 2), field); top.position.y = 0;
  const a = 4 + EDGE, c0 = 0.16, sh = new THREE.Shape(); sh.moveTo(-a + c0, -a); sh.lineTo(a - c0, -a); sh.quadraticCurveTo(a, -a, a, -a + c0); sh.lineTo(a, a - c0); sh.quadraticCurveTo(a, a, a - c0, a); sh.lineTo(-a + c0, a); sh.quadraticCurveTo(-a, a, -a, a - c0); sh.lineTo(-a, -a + c0); sh.quadraticCurveTo(-a, -a, -a + c0, -a);
  const rim = wood(0.34, 0.8, `vec3 p = vP; float side = step(abs(p.z), abs(p.x)); vec3 q = side > .5 ? vec3(p.x, p.z, p.y) : vec3(p.z, p.x, p.y); q += vec3(side * 2.3 + sign(p.x + p.z) * .7, side * 3.1, 1.2);
    vec3 t = timber(q * vec3(1., .5, 1.), 6.5); vec3 c = mix(uA, uB, t.x * .6 + (t.y - .5) * .5); c *= 1. - t.z * .25; float up = step(-.03, p.y), d = max(abs(p.x), abs(p.z)) - 4.;
    float line = up * smoothstep(.052, .058, d) * (1. - smoothstep(.078, .084, d)); c = mix(c, uLine, line * .85); c *= 1. - up * (1. - smoothstep(.0, .012, d)) * .6;
    c *= 1. - .35 * up * (1. - smoothstep(.0, .008, abs(abs(p.x) - abs(p.z)))) ; gR = t.y * .08;`);
  const slab = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: DEEP - 0.1, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: lite ? 2 : 4, bevelOffset: -0.05, curveSegments: 8 }).rotateX(Math.PI / 2).translate(0, -0.052, 0), rim);
  const soft = (stops, size = 128) => { const c = document.createElement("canvas"); c.width = c.height = size; const x = c.getContext("2d"), g = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2); stops.forEach(([p, v]) => g.addColorStop(p, `rgba(0,0,0,${v})`)); x.fillStyle = g; x.fillRect(0, 0, size, size); return new THREE.CanvasTexture(c); };
  const under = new THREE.Mesh(new THREE.PlaneGeometry(12.6, 12.6).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: soft([[0, 0.85], [0.52, 0.78], [0.68, 0.4], [0.84, 0.12], [1, 0]]), transparent: true, depthWrite: false })); under.position.set(0.12, -DEEP - 0.01, 0.2);
  base.add(under, slab, top);
  const lights = s => {
    const key = new THREE.DirectionalLight("#FFFFFF", 2.1), fill = new THREE.DirectionalLight("#FFFFFF", 0.35); s.add(key, key.target, fill); return { key, fill };
  };
  const LB = lights(base), LS = lights(stage), key = LS.key; key.castShadow = true;
  { const c = key.shadow.camera; c.left = c.bottom = -6.2; c.right = c.top = 6.2; c.near = 2; c.far = 26; key.shadow.mapSize.setScalar(lite ? 1024 : 2048); key.shadow.radius = lite ? 3 : 4.5; key.shadow.normalBias = 0.022; key.shadow.bias = -0.0004; }

  // ================================================================ what the men throw on the board
  const shade = new THREE.Mesh(new THREE.PlaneGeometry(a * 2 - 0.1, a * 2 - 0.1).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.4 })); shade.receiveShadow = true; shade.position.y = 0.001; shade.renderOrder = -3; shade.material.depthWrite = false; stage.add(shade);
  const spotTex = soft([[0, 0.72], [0.4, 0.62], [0.62, 0.34], [0.8, 0.1], [1, 0]]), spotGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  // the polish: a mirror picture of the men, faint, and fainter the steeper one looks down
  // (three takes these for a headset's screens: it then paints them with the very shaders it uses for the page, instead of building a second set)
  const pane = samples => { const t = new THREE.WebGLRenderTarget(16, 16, { samples }); t.isXRRenderTarget = true; t.texture.colorSpace = THREE.SRGBColorSpace; t.texture.internalFormat = "RGBA8"; return t; };
  let mirror = null, glaze = null;
  if (!lite) {
    mirror = pane(2);
    glaze = new THREE.Mesh(shade.geometry, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { t: { value: mirror.texture }, px: { value: new THREE.Vector2() }, k: { value: 0.2 }, eye: { value: V(0, 0, 0) } },
      vertexShader: "varying vec3 w; void main(){ w = (modelMatrix * vec4(position, 1.)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.); }",
      fragmentShader: `varying vec3 w; uniform sampler2D t; uniform vec2 px; uniform float k; uniform vec3 eye;
        void main(){ vec2 u = gl_FragCoord.xy * px; vec4 c = vec4(0.); float n = 0.; for (int i = -2; i <= 2; i++) for (int j = -2; j <= 2; j++) { float q = 1. / (1. + float(i * i + j * j) * .6); c += texture2D(t, u + vec2(float(i), float(j)) * px * 2.4) * q; n += q; } c /= n;
          float f = pow(1. - abs(normalize(eye - w).y), 2.); float al = c.a * k * (.42 + 1.5 * f); if (al < .003) discard; gl_FragColor = vec4(c.rgb / max(c.a, .001), al); }` }));
    glaze.renderOrder = -2; glaze.position.y = 0.002; stage.add(glaze);
  }
  // glass men look through to the board: its picture takes part in what stands behind them, never in the picture itself
  let plate = null; const behind = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, uniforms: { t: { value: null } }, vertexShader: "varying vec2 u; void main(){ u = uv; gl_Position = vec4(position.xy, 0., 1.); }",
    fragmentShader: "varying vec2 u; uniform sampler2D t; void main(){ vec4 c = texture2D(t, u); gl_FragColor = vec4(pow(c.rgb, vec3(2.2)), c.a * .62); }" }));
  behind.frustumCulled = false; behind.renderOrder = -5; behind.visible = false; behind.onBeforeRender = r => { behind.material.colorWrite = !!r.getRenderTarget(); }; stage.add(behind);

  // ================================================================ the camera
  const view = {}, now = { az: 0, el: 40, zoom: 1, px: 0, py: 0 }, goal = { ...now, el: (VIEWS[o.view] || VIEWS.seat).el }; let half = o.flipped ? Math.PI : 0, spin = half, seat = o.view || "seat", size = [0, 0, 0], M = null;
  const CORN = []; for (const x of [-1, 1]) for (const z of [-1, 1]) CORN.push([x * a, 0, z * a], [x * a, -DEEP, z * a], [x * 3.85, 1.14, z * 3.85]); for (const z of [-3.5, 3.5]) CORN.push([0.7, 1.96, z], [-0.7, 1.96, z]);
  const tan = Math.tan(cam.fov / 2 * DEG);
  function frame() {                                              // the camera for the present angles: everything in the picture, as large as it goes
    const el = now.el * DEG, az = now.az * DEG + spin, wide = size[0] / size[1] || 1, ce = Math.cos(el), se = Math.sin(el), sa = Math.sin(az), ca = Math.cos(az);
    const pts = CORN.map(([x, y, z]) => { const zz = x * sa + z * ca; return [x * ca - z * sa, y * ce - zz * se, y * se + zz * ce]; });      // right, up, towards the eye
    const span = d => { let x0 = 9, x1 = -9, y0 = 9, y1 = -9; for (const [x, y, z] of pts) { const w = (d - z) * tan, u = x / w / wide, v = y / w; x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v); } return [x0, x1, y0, y1]; };
    let lo = 8, hi = 70; for (let i = 0; i < 26; i++) { const d = (lo + hi) / 2, s = span(d); if (Math.max(s[1] - s[0], s[3] - s[2]) > 1.985) lo = d; else hi = d; }
    const s = span(hi), sx = -(s[0] + s[1]) / 2, sy = -(s[2] + s[3]) / 2, z = now.zoom;
    cam.position.set(sa * ce * hi, se * hi, ca * ce * hi); cam.up.set(-sa * se, ce, -ca * se); cam.lookAt(0, 0, 0); cam.updateMatrixWorld();
    cam.near = Math.max(0.5, hi - 9); cam.far = hi + 9; cam.aspect = wide; cam.updateProjectionMatrix(); const e = cam.projectionMatrix.elements;
    e[0] *= z; e[5] *= z; e[8] = -(z * sx + now.px); e[9] = -(z * sy + now.py); cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    M = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    lay(); view.moved = performance.now(); if (o.onview) o.onview(view);
  }
  const put = v => { const w = v.clone().applyMatrix4(M); return [(w.x * 0.5 + 0.5) * size[0] - size[2], (0.5 - w.y * 0.5) * size[1] - size[2]]; };       // world -> pixels of the board element
  function lay() {                                                // the flat layers, laid on the board's surface
    const S = W(), m = M.elements, k = 8 / S * (half ? -1 : 1), b = half ? 4 : -4, w2 = size[0] / 2, h2 = size[1] / 2, p = size[2];
    const row = (c, d) => { const x = m[c * 4], y = m[c * 4 + 1], w = m[c * 4 + 3]; return [x * d, y * d, w * d]; }, add = (...v) => v[0].map((_, i) => v.reduce((s, q) => s + q[i], 0));
    const u = row(0, k), v = row(2, k), t = add(row(0, b), row(2, b), row(3, 1)), px = ([x, y, w]) => [x * w2 + w * (w2 - p), -y * h2 + w * (h2 - p), w];
    const [A, B, C] = [px(u), px(v), px(t)], n = C[2], f = q => (q / n).toFixed(9);
    board.style.setProperty("--b3m", `matrix3d(${f(A[0])},${f(A[1])},0,${f(A[2])},${f(B[0])},${f(B[1])},0,${f(B[2])},0,0,1,0,${f(C[0])},${f(C[1])},0,1)`);
  }
  function measure() {
    const S = W(); if (!S) return false; const pad = Math.round(o.pad ? o.pad() : 0), side = S + pad * 2; if (size[0] === side && size[2] === pad && size.d === devicePixelRatio) return true;
    const dpr = Math.min(devicePixelRatio || 1, lite ? 1.75 : 2, Math.sqrt((lite ? 1.1e6 : 2.6e6) / (side * side))); size = [side, side, pad]; size.d = devicePixelRatio; board.style.setProperty("--b3pad", pad + "px");
    R.setPixelRatio(dpr); R.setSize(side, side, false); for (const c of [canvas, ground]) Object.assign(c.style, { left: -pad + "px", top: -pad + "px", width: side + "px", height: side + "px" });
    ground.width = canvas.width; ground.height = canvas.height; if (mirror) { mirror.setSize(canvas.width >> 1, canvas.height >> 1); glaze.material.uniforms.px.value.set(1 / canvas.width, 1 / canvas.height); } if (plate) plate.setSize(canvas.width, canvas.height);
    dirty.view = true; return true;
  }

  // ================================================================ the clock: runs only while something moves
  const dirty = { view: true, base: true, men: true, shadow: true }, anims = new Set(); let raf = 0, last = 0, open_ = false;
  const wake = () => { if (!raf && !closed && open_) { last = performance.now(); raf = requestAnimationFrame(tick); } };
  const run = (ms, fn, done, wait = 0) => { const n = { t: performance.now() + wait, ms: Math.max(1, ms), fn, done }; anims.add(n); wake(); return n; };
  const still = () => o.still && o.still();
  function tick(t) {
    raf = 0; if (closed) return; if (!measure()) { if (anims.size) for (const n of anims) { anims.delete(n); n.fn(1); n.done && n.done(); } return; }
    const dt = Math.min(0.05, (t - last) / 1000); last = t; let live = false;
    const ease = (k, to, sp, eps) => { const d = to - k; return Math.abs(d) < eps ? to : k + d * (1 - Math.exp(-dt * sp)); };
    const q = [now.az, now.el, now.zoom, now.px, now.py, spin], calm = still() ? 1e4 : 9;
    now.az = ease(now.az, goal.az, calm, 0.02); now.el = ease(now.el, goal.el, calm, 0.02); now.zoom = ease(now.zoom, goal.zoom, calm * 1.4, 0.0005); now.px = ease(now.px, goal.px, calm * 1.4, 0.0005); now.py = ease(now.py, goal.py, calm * 1.4, 0.0005); spin = ease(spin, half, calm * 0.7, 0.0004);
    if (q.some((v, i) => v !== [now.az, now.el, now.zoom, now.px, now.py, spin][i])) { dirty.view = true; live = true; }
    for (const n of anims) { const k = (performance.now() - n.t) / n.ms; if (k < 0) { live = true; continue; } n.fn(Math.min(1, k)); dirty.men = dirty.shadow = true; if (k >= 1) { anims.delete(n); n.done && n.done(); } else live = true; }
    if (held && carryStep(dt)) live = true;
    if (dirty.view) { frame(); dirty.base = dirty.men = true; dirty.view = false; }
    if (dirty.base) paintBoard(); if (dirty.men || dirty.base) paintMen(); dirty.base = dirty.men = false;
    if (live || anims.size) raf = requestAnimationFrame(tick);
  }
  function paintBoard() {
    R.toneMapping = THREE.NoToneMapping; if (plate) { R.setRenderTarget(plate); R.clear(); R.render(base, cam); } R.setRenderTarget(null); R.render(base, cam);
    ink.globalCompositeOperation = "copy"; ink.drawImage(canvas, 0, 0); R.toneMapping = THREE.ACESFilmicToneMapping;
  }
  function paintMen() {
    for (const g of hall.children) { const m = g.userData.man; if (m && m.mat) { const u = m.mat.userData.u; u.uGlow.value = m.glow; u.uGlowC.value.copy(m.glowC); u.uGone.value = m.gone; } }
    if (dirty.shadow) { R.shadowMap.needsUpdate = true; dirty.shadow = false; }
    if (mirror) {                                                // the men upside down, lit from below the table
      const u = glaze.material.uniforms; u.eye.value.copy(cam.position); shade.visible = glaze.visible = false; for (const m of men.values()) m.spot.visible = false; hall.scale.y = -1; hall.updateMatrixWorld(true);
      const si = key.shadow.intensity; key.shadow.intensity = 0; key.position.y *= -1; key.updateMatrixWorld(); const nu = R.shadowMap.needsUpdate; R.shadowMap.needsUpdate = false;
      const bv = behind.visible; behind.visible = false;
      R.setRenderTarget(mirror); R.clear(); R.render(stage, cam); R.setRenderTarget(null);
      behind.visible = bv; key.position.y *= -1; key.shadow.intensity = si; hall.scale.y = 1; hall.updateMatrixWorld(true); R.shadowMap.needsUpdate = nu; shade.visible = glaze.visible = true; for (const m of men.values()) m.spot.visible = m.spot.material.opacity > 0.01;
    }
    R.render(stage, cam);
  }

  // ================================================================ the men
  const hall = new THREE.Group(), men = new Map(); stage.add(hall); let count = 0, held = null, chosen = null;
  // (m.mat: his own material; the shader is shared)
  const home = (f, r) => [f - 3.5, 3.5 - r], facing = (c, t) => (t === "N" ? 24 : t === "duck" ? 125 : 90) * DEG + (c === "b" ? Math.PI : 0);
  function clothe(m) {
    while (m.g.children.length) m.g.remove(m.g.children[0]); if (m.mat) m.mat.dispose(); m.mat = m.t === "duck" ? null : F.man(m.c); if (m.mat) m.mat.userData.u.uSeed.value.copy(m.seed);
    const parts = m.t === "duck" ? men3.duck.map((g, i) => [g, F.duck[i]]) : [[men3[m.t] || men3.P, m.mat]]; m.high = parts[0][0].userData.high * BIG; m.wide = parts[0][0].userData.wide * BIG;
    for (const [g, mat] of parts) {
      const q = new THREE.Mesh(g, mat); q.castShadow = true; q.receiveShadow = !F.glass;
      q.scale.setScalar(BIG); m.g.add(q);
    }
    m.g.rotation.y = facing(m.c, m.t); m.spot.scale.setScalar(m.wide * 3.1);
  }
  function place(m) { m.g.position.set(m.x, m.y, m.z); const k = Math.max(0, 1 - m.y * 1.1) * (1 - m.gone); m.spot.position.set(m.x, 0.0015, m.z); m.spot.material.opacity = 0.62 * k; m.spot.visible = k > 0.01; dirty.men = dirty.shadow = true; }
  function make(w) {
    const m = { key: w.key, t: w.t, c: w.c, f: w.f, r: w.r, y: 0, glow: 0, glowC: new THREE.Color("#8FD0FF"), gone: 0, seed: F.seed(++count), g: new THREE.Group(), lean: new THREE.Group() };
    m.spot = new THREE.Mesh(spotGeo, new THREE.MeshBasicMaterial({ map: spotTex, transparent: true, depthWrite: false })); m.g.userData.man = m; m.spot.renderOrder = -1; stage.add(m.spot); hall.add(m.g); [m.x, m.z] = home(w.f, w.r); clothe(m); place(m); return m;
  }
  function away(m) { hall.remove(m.g); if (m.mat) m.mat.dispose(); stage.remove(m.spot); m.spot.material.dispose(); dirty.men = dirty.shadow = true; }
  const S1 = k => k * k * (3 - 2 * k), OUT = k => 1 - Math.pow(1 - k, 3);
  const stop = m => { if (m.run) { anims.delete(m.run); m.run = null; } };
  /** Moves a man to his square: sliding men barely leave the board, a knight and whoever has someone in his way go over the top. */
  function travel(m, f, r, ms, over) {
    const [x1, z1] = home(f, r), x0 = m.x, z0 = m.z, y0 = m.y, far = Math.hypot(x1 - x0, z1 - z0), high = far < 0.02 ? 0 : over ? 0.75 + 0.1 * far : 0.1 + 0.018 * far, tilt = Math.min(0.2, 0.05 + far * 0.022) * (over ? 0.6 : 1), dx = (x1 - x0) / (far || 1), dz = (z1 - z0) / (far || 1), axis = V(dz, 0, -dx), q0 = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), facing(m.c, m.t)), q = new THREE.Quaternion();
    stop(m); m.f = f; m.r = r; const flat = Math.hypot(m.x - x1, m.z - z1) < 0.6 && y0 > 0.02;
    m.run = run(ms, k => {
      const e = S1(k), l = flat ? 0 : Math.sin(Math.PI * Math.min(1, k * 1.02)); m.x = x0 + (x1 - x0) * e; m.z = z0 + (z1 - z0) * e; m.y = Math.max(0, y0 * (1 - OUT(k)) + high * l);
      q.setFromAxisAngle(axis, flat ? 0 : Math.sin(Math.PI * 2 * k) * tilt * (1 - k * 0.35)); m.g.quaternion.copy(q0).premultiply(q); place(m);
    }, () => { m.run = null; m.y = 0; m.g.quaternion.copy(q0); place(m); });
  }
  /** A captured man is knocked over by the one who takes his place, and dissolves as he falls. */
  function taken(m, by, ms) {
    stop(m); let dx = 0, dz = 1; if (by) { const [x, z] = home(m.f, m.r), l = Math.hypot(x - by.x, z - by.z) || 1; dx = (x - by.x) / l; dz = (z - by.z) / l; }
    const x0 = m.x, z0 = m.z, y0 = m.y, q0 = m.g.quaternion.clone(), axis = V(dz, 0, -dx), q = new THREE.Quaternion(), wait = by ? ms * 0.5 : 0; m.leaving = true;
    m.run = run(Math.max(420, ms * 1.5), k => { const e = OUT(k); m.x = x0 + dx * e * 0.62; m.z = z0 + dz * e * 0.62; m.y = y0 + Math.sin(Math.PI * Math.min(1, k * 1.25)) * 0.22; q.setFromAxisAngle(axis, e * 1.45); m.g.quaternion.copy(q0).premultiply(q); m.gone = Math.max(0, (k - 0.12) / 0.88); if (m.gone > 0.45) m.g.children.forEach(c => (c.castShadow = false)); place(m); }, () => away(m), wait);
  }
  const between = (m, f, r) => { const df = f - m.f, dr = r - m.r, n = Math.max(Math.abs(df), Math.abs(dr)); if (m.t === "N" || (df && dr && Math.abs(df) !== Math.abs(dr))) return true; for (let i = 1; i < n; i++) for (const q of men.values()) if (q !== m && q.f === m.f + df / n * i && q.r === m.r + dr / n * i) return true; return false; };
  /** Whoever stands next to an explosion is thrown into the air, away from it, and burns up. */
  function thrown(m, [bf, br], wait) {
    stop(m); const [bx, bz] = home(bf, br), x0 = m.x, z0 = m.z; let dx = x0 - bx, dz = z0 - bz; const l = Math.hypot(dx, dz); if (l < 0.1) { const a = Math.random() * 6.28; dx = Math.cos(a) * 0.3; dz = Math.sin(a) * 0.3; } else { dx /= l; dz /= l; }
    const q0 = m.g.quaternion.clone(), axis = V(dz + (Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 0.7, -dx).normalize(), q = new THREE.Quaternion(), spinN = 3.5 + Math.random() * 3, up = 1.5 + Math.random() * 0.8, out = 1.1 + Math.random() * 0.6; m.leaving = true;
    m.run = run(900, k => { m.x = x0 + dx * out * k; m.z = z0 + dz * out * k; m.y = Math.max(0, 4 * up * k * (0.92 - k)); q.setFromAxisAngle(axis, spinN * k); m.g.quaternion.copy(q0).premultiply(q); m.gone = Math.max(0, (k - 0.25) / 0.75); if (k > 0.55) m.g.children.forEach(c => (c.castShadow = false)); place(m); }, () => away(m), wait);
  }
  view.set = (list, { animate = true, ms = 230, blast = null, wait = 0.8 } = {}) => {
    const seen = new Set(), quick = !animate || still() || !ms, went = [];
    for (const w of list) {
      seen.add(w.key); let m = men.get(w.key);
      if (!m) { m = make(w); men.set(w.key, m); if (!quick) { m.g.scale.setScalar(0.01); m.run = run(Math.max(260, ms), k => { const b = 1 + 1.7 * Math.pow(k - 1, 3) + 0.7 * Math.pow(k - 1, 2); m.g.scale.setScalar(Math.max(0.01, b)); m.y = (1 - OUT(k)) * 0.5; place(m); }, () => { m.run = null; m.g.scale.setScalar(1); m.y = 0; place(m); }); } continue; }
      if (m.t !== w.t || m.c !== w.c) { const later = !quick && (m.f !== w.f || m.r !== w.r); m.t = w.t; m.c = w.c; if (later) run(1, () => {}, () => { if (men.get(m.key) === m) { clothe(m); place(m); } }, ms * 0.8); else { clothe(m); place(m); } }
      if (m.f !== w.f || m.r !== w.r) { if (quick) { stop(m); m.f = w.f; m.r = w.r; [m.x, m.z] = home(w.f, w.r); m.y = 0; m.g.rotation.set(0, facing(m.c, m.t), 0); place(m); } else went.push([m, w, between(m, w.f, w.r)]); }
      else if (m !== held && !m.run && (m.y || Math.hypot(m.x - home(w.f, w.r)[0], m.z - home(w.f, w.r)[1]) > 0.001)) { if (quick) { [m.x, m.z] = home(w.f, w.r); m.y = 0; m.g.rotation.set(0, facing(m.c, m.t), 0); place(m); } else travel(m, w.f, w.r, 170, false); }
    }
    for (const [key, m] of men) if (!seen.has(key)) { men.delete(key); if (chosen === m) chosen = null; if (held === m) held = null; if (quick) { stop(m); away(m); } else if (blast && Math.max(Math.abs(m.f - blast[0]), Math.abs(m.r - blast[1])) <= 1) thrown(m, blast, ms * wait); else { const by = went.find(([, w]) => w.f === m.f && w.r === m.r); taken(m, by && by[0], ms); } }
    for (const [m, w, over] of went) travel(m, w.f, w.r, ms * Math.min(1.35, 0.82 + 0.07 * Math.hypot(w.f - m.f, w.r - m.r)) * (over ? 1.15 : 1), over);
    wake();
  };
  const at = (f, r) => { for (const m of men.values()) if (m.f === f && m.r === r) return m; return null; };
  const warm = (m, to, color, ms = 160) => { if (color) m.glowC.set(color); const g0 = m.glow; if (m.warm) anims.delete(m.warm); m.warm = run(ms, k => (m.glow = g0 + (to - g0) * k), () => (m.warm = null)); };
  view.select = s => { const m = s ? at(s.f, s.r) : null; if (m === chosen) return; if (chosen && men.has(chosen.key)) warm(chosen, 0); chosen = m; if (m) warm(m, 0.5, T.glow || "#8FD0FF"); };
  view.glow = (f, r, color, ms = 700) => { const m = at(f, r); if (!m) return; m.glowC.set(color); run(ms, k => (m.glow = Math.sin(Math.PI * k) * 0.9), () => (m.glow = m === chosen ? 0.5 : 0)); };
  /** The end of a game: the king tips over, rolls a little and lies still. */
  view.fall = (f, r) => {
    const m = at(f, r); if (!m || m.fallen) return; m.fallen = true; const d = 1.25 * (m.c === "w" ? 1 : -1), axis = V(Math.cos(d), 0, -Math.sin(d)), q0 = m.g.quaternion.clone(), q = new THREE.Quaternion(), dir = V(Math.sin(d), 0, Math.cos(d)), wide = m.wide, x0 = m.x, z0 = m.z; if (still()) return;
    m.run = run(1250, k => { const t = k < 0.62 ? Math.pow(k / 0.62, 2.6) : 1 - Math.abs(Math.sin((k - 0.62) / 0.38 * Math.PI * 2)) * 0.045 * (1 - k) / 0.38, an = t * 1.46; q.setFromAxisAngle(axis, an); m.g.quaternion.copy(q0).premultiply(q); m.y = Math.sin(an) * wide * 0.96; m.x = x0 + dir.x * (1 - Math.cos(an)) * wide - dir.x * t * 0.5; m.z = z0 + dir.z * (1 - Math.cos(an)) * wide - dir.z * t * 0.5; place(m); m.spot.visible = false; }, () => (m.run = null));
  };
  view.stand = () => { for (const m of men.values()) if (m.fallen) { m.fallen = false; stop(m); [m.x, m.z] = home(m.f, m.r); m.y = 0; m.g.rotation.set(0, facing(m.c, m.t), 0); place(m); wake(); } };
  /** The start of a game: the men come down on the board, one rank after the other. */
  view.enter = () => { if (still()) return; for (const m of men.values()) { if (m.run) continue; const near = Math.min(m.r, 7 - m.r), side = m.f; m.y = 1.6; m.gone = 0.999; place(m); m.run = run(520, k => { const e = k < 0.72 ? Math.pow(k / 0.72, 2) : 1; m.y = 1.6 * (1 - e) + (k > 0.72 ? Math.sin((k - 0.72) / 0.28 * Math.PI) * 0.05 : 0); m.gone = Math.max(0, 1 - k * 2.4); place(m); }, () => { m.run = null; m.y = 0; m.gone = 0; place(m); }, (1 - near) * 170 + side * 34); } };

  // ================================================================ pointing, dragging
  const ray = new THREE.Raycaster(), flat = new THREE.Plane(V(0, 1, 0), 0), spot = V(0, 0, 0);
  function aim(x, y) { if (dirty.view && measure()) { frame(); dirty.base = dirty.men = true; dirty.view = false; wake(); } const b = canvas.getBoundingClientRect(); ray.setFromCamera({ x: (x - b.left) / b.width * 2 - 1, y: 1 - (y - b.top) / b.height * 2 }, cam); }
  const cell = p => { const f = Math.floor(p.x + 4), r = Math.floor(4 - p.z); return f < 0 || f > 7 || r < 0 || r > 7 ? null : { f, r }; };
  view.pick = (x, y, body = true) => {
    aim(x, y); if (body) { const hit = ray.intersectObjects([...men.values()].filter(m => !m.leaving && m !== held && m.g.visible).flatMap(m => m.g.children), false)[0]; if (hit) for (const m of men.values()) if (m.g === hit.object.parent) return { f: m.f, r: m.r, body: true }; }
    return ray.ray.intersectPlane(flat, spot) ? cell(spot) : null;
  };
  view.grab = (key, x, y) => { const m = men.get(key); if (!m) return false; aim(x, y); const p = ray.ray.intersectPlane(flat, V(0, 0, 0)) || V(m.x, 0, m.z); stop(m); m.g.rotation.set(0, facing(m.c, m.t), 0); held = m; m.from = p.clone(); m.off = [m.x - p.x, m.z - p.z]; m.to = [m.x, m.z]; m.v = [0, 0]; wake(); return true; };
  /** The held man follows the pointer. Where he was taken hold of matters less the further he is carried. Returns the square under him. */
  view.carry = (x, y) => { const m = held; if (!m) return view.pick(x, y, false); aim(x, y); const p = ray.ray.intersectPlane(flat, V(0, 0, 0)); if (!p) return null; const k = Math.max(0, 1 - Math.hypot(p.x - m.from.x, p.z - m.from.z) / 1.1); m.to = [p.x + m.off[0] * k, p.z + m.off[1] * k].map(v => Math.max(-5.2, Math.min(5.2, v))); wake(); return cell({ x: m.to[0], z: m.to[1] }); };
  function carryStep(dt) {
    const m = held, k = still() ? 1 : 1 - Math.exp(-dt * 26), ox = m.x, oz = m.z; m.x += (m.to[0] - m.x) * k; m.z += (m.to[1] - m.z) * k; m.y += (0.34 - m.y) * (still() ? 1 : 1 - Math.exp(-dt * 16));
    const s = 1 - Math.exp(-dt * 12); m.v[0] += ((m.x - ox) / Math.max(dt, 0.004) - m.v[0]) * s; m.v[1] += ((m.z - oz) / Math.max(dt, 0.004) - m.v[1]) * s; const l = Math.hypot(...m.v), q = new THREE.Quaternion().setFromAxisAngle(V(m.v[1] / (l || 1), 0, -m.v[0] / (l || 1)), -Math.min(0.34, l * 0.03));
    m.g.quaternion.setFromAxisAngle(V(0, 1, 0), facing(m.c, m.t)).premultiply(q); place(m); return l > 0.01 || Math.abs(0.34 - m.y) > 0.002 || Math.hypot(m.to[0] - m.x, m.to[1] - m.z) > 0.002;
  }
  /** Lets go: over the square [f, r], where he waits for the move that set() will bring, or back to his own (null). */
  view.drop = to => { const m = held; held = null; if (!m) return; m.g.rotation.set(0, facing(m.c, m.t), 0); if (!to) { travel(m, m.f, m.r, 200, false); return; }
    const [x1, z1] = home(...to), x0 = m.x, z0 = m.z, y0 = m.y; m.run = run(still() ? 1 : 130, k => { const e = OUT(k); m.x = x0 + (x1 - x0) * e; m.z = z0 + (z1 - z0) * e; m.y = y0 * (1 - k * k); place(m); }, () => { m.run = null; m.y = 0; place(m); }); };
  /** Duck Chess: the duck as it would stand on a square, held a little above it. */
  let shadow = null;
  view.ghost = to => {
    const real = [...men.values()].find(m => m.t === "duck"); if (!to) { if (shadow) { away(shadow); shadow = null; if (real) { real.g.visible = true; place(real); } wake(); } return; }
    const [x, z] = home(...to); if (!shadow) { shadow = make({ key: "ghost", c: "x", t: "duck", f: to[0], r: to[1] }); shadow.y = 0.3; if (real) { real.g.visible = false; real.spot.visible = false; } } shadow.x = x; shadow.z = z; place(shadow); wake();
  };
  Object.defineProperty(view, "holding", { get: () => !!held });
  view.project = (f, r, h = 0, dx = 0, dz = 0) => { if (!M) return { x: 0, y: 0, k: 1 }; const s = half ? -1 : 1, [x, z] = home(f, r), p = V(x + dx * s, h, z + dz * s), [px, py] = put(p), S = W(), side = V(1, 0, 0).applyAxisAngle(V(0, 1, 0), now.az * DEG + spin), [qx, qy] = put(p.clone().add(side)); return { x: px / S, y: py / S, k: Math.hypot(qx - px, qy - py) / (S / 8) }; };
  view.high = (f, r) => { const m = at(f, r); return m ? m.high : 0; };

  // ================================================================ turning the board by hand
  let turnBy = null; const fingers = new Map(); let pinch = null;
  const clampPan = () => { const m = Math.max(0, goal.zoom - 1); goal.px = Math.max(-m, Math.min(m, goal.px)); goal.py = Math.max(-m, Math.min(m, goal.py)); };
  const zoomAt = (k, x, y) => { const b = canvas.getBoundingClientRect(), mx = (x - b.left) / b.width * 2 - 1, my = 1 - (y - b.top) / b.height * 2, z = Math.max(1, Math.min(2.6, goal.zoom * k)), q = z / goal.zoom; goal.px = mx - (mx - goal.px) * q; goal.py = my - (my - goal.py) * q; goal.zoom = z; clampPan(); wake(); };
  view.orbit = e => { turnBy = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false }; try { board.setPointerCapture(e.pointerId); } catch (_) {} };
  const spinBy = (dx, dy) => { goal.az -= dx * 0.32; goal.el = Math.max(20, Math.min(89, goal.el + dy * 0.26)); seat = ""; if (o.onturn) o.onturn(); wake(); };
  const onDown = e => { if (e.pointerType !== "touch") return; fingers.set(e.pointerId, [e.clientX, e.clientY]); if (fingers.size === 2) { const [p, q] = [...fingers.values()]; pinch = { d: Math.hypot(p[0] - q[0], p[1] - q[1]), a: Math.atan2(q[1] - p[1], q[0] - p[0]), y: (p[1] + q[1]) / 2 }; turnBy = null; if (held) view.drop(null); if (o.cancel) o.cancel(); } if (fingers.size >= 2) { e.stopPropagation(); e.preventDefault(); } };
  const onMove = e => {
    if (fingers.has(e.pointerId)) fingers.set(e.pointerId, [e.clientX, e.clientY]);
    if (pinch) { e.stopPropagation(); if (fingers.size < 2) return; const [p, q] = [...fingers.values()], d = Math.hypot(p[0] - q[0], p[1] - q[1]), an = Math.atan2(q[1] - p[1], q[0] - p[0]), y = (p[1] + q[1]) / 2; let da = an - pinch.a; if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI; zoomAt(d / pinch.d, (p[0] + q[0]) / 2, y); goal.az -= da / DEG; goal.el = Math.max(20, Math.min(89, goal.el + (y - pinch.y) * 0.22)); seat = ""; if (o.onturn) o.onturn(); pinch = { d, a: an, y }; wake(); return; }
    if (turnBy && e.pointerId === turnBy.id) { e.stopPropagation(); const dx = e.clientX - turnBy.x, dy = e.clientY - turnBy.y; if (!turnBy.moved && Math.hypot(dx, dy) < 5) return; turnBy.moved = true; turnBy.x = e.clientX; turnBy.y = e.clientY; spinBy(dx, dy); }
  };
  const onUp = e => { fingers.delete(e.pointerId); if (pinch) { e.stopPropagation(); if (!fingers.size) pinch = null; return; } if (turnBy && e.pointerId === turnBy.id) { const m = turnBy.moved; turnBy = null; if (m) e.stopPropagation(); } };
  const onWheel = e => { if (e.deltaY > 0 && goal.zoom <= 1.001) return; e.preventDefault(); zoomAt(Math.exp(-e.deltaY * 0.0014), e.clientX, e.clientY); };
  board.addEventListener("pointerdown", onDown, true); board.addEventListener("pointermove", onMove, true); board.addEventListener("pointerup", onUp, true); board.addEventListener("pointercancel", onUp, true); board.addEventListener("wheel", onWheel, { passive: false });
  view.look = name => { const v = VIEWS[name]; if (!v) return; seat = name; goal.el = v.el; goal.az = Math.round(goal.az / 360) * 360 + v.az; goal.zoom = 1; goal.px = goal.py = 0; now.az -= Math.round(now.az / 360) * 360 - Math.round(goal.az / 360) * 360 ? 0 : 0; wake(); if (o.onturn) o.onturn(); };
  view.nudge = (dx, dy) => spinBy(dx, dy); view.zoom = k => zoomAt(k, canvas.getBoundingClientRect().left + size[0] / 2, canvas.getBoundingClientRect().top + size[1] / 2);
  Object.defineProperty(view, "seat", { get: () => seat }); Object.defineProperty(view, "zoomed", { get: () => goal.zoom > 1.01 });
  view.turn = (flipped, quick) => { const h = flipped ? Math.PI : 0; if (h === half) return; half = h; if (quick) spin = h; dirty.view = true; if (measure()) { frame(); dirty.base = dirty.men = true; dirty.view = false; } wake(); };

  // ================================================================ dress
  view.theme = t => {
    T = { ...T, ...t }; under.material.opacity = T.dim ?? 1; const C = x => new THREE.Color(x), L = C(T.light), D = C(T.dark), lum = c => c.r * 0.3 + c.g * 0.55 + c.b * 0.15;
    U.uL.value.copy(L); U.uD.value.copy(D); U.uGrain.value = T.grain ?? 1; const edge = C(T.edge || T.dark); if (!T.edge) edge.lerp(C("#3A2212"), 0.5); U.uA.value.copy(edge).multiplyScalar(lum(edge) > 0.16 ? 0.6 : 0.95); U.uB.value.copy(U.uA.value).multiplyScalar(0.36); U.uLine.value.copy(C(T.line || "#C79A55"));
    if (env) env.dispose(); env = studio(THREE, R, T); base.environment = stage.environment = env; base.environmentIntensity = 0.62; stage.environmentIntensity = 1; field.envMapIntensity = 0.62; rim.envMapIntensity = 0.9;
    for (const l of [LB, LS]) { l.key.color.set(T.warm || "#FFF0DA"); if (l === LB) l.key.color.lerp(C("#FFFFFF"), 0.6); l.key.position.set(-6.5, 12.5, 5.2); l.fill.color.set(T.cool || "#C9D8FF"); l.fill.position.set(8, 6, -7); }
    LB.key.intensity = 2; LB.fill.intensity = 0.3; LS.key.intensity = 2.5; LS.fill.intensity = 0.55; R.toneMappingExposure = T.exposure || 1.02; shade.material.opacity = T.shadow ?? 0.42; if (glaze) glaze.material.uniforms.k.value = T.gloss ?? 0.3; dirty.view = dirty.shadow = true; wake();
  };
  view.finish = name => { const old = F; F = dress(THREE, name, lite, block); F.glass = name === "glass"; behind.visible = F.glass; if (F.glass && !plate) { plate = pane(lite ? 0 : 4); plate.setSize(canvas.width, canvas.height); behind.material.uniforms.t.value = plate.texture; } else if (!F.glass && plate) { plate.dispose(); plate = null; } for (const m of men.values()) { clothe(m); place(m); } if (old) old.dispose(); dirty.view = true; wake(); };
  /** Another room, other colours, other men: { room, light, dark, finish }. */
  view.dress = q => { const n = suit(q); if (n.finish !== T.finish) view.finish(n.finish); T = {}; view.theme(n); };
  view.finish(T.finish); view.theme({});
  const seenSize = new ResizeObserver(() => { dirty.view = true; wake(); }); seenSize.observe(board);
  canvas.addEventListener("webglcontextlost", e => { e.preventDefault(); if (!closed && o.lost) o.lost(); });
  const show = () => { if (closed) return; board.prepend(ground); board.appendChild(canvas); board.classList.add("b3on"); (o.low || []).forEach(e => e.classList.add("b3p")); (o.hide || []).forEach(e => e.classList.add("b3hide")); };
  view.wake = () => { dirty.view = true; wake(); }; view.lite = lite; view.info = () => ({ ...R.info.render, men: men.size, size: size.slice(), anims: anims.size, raf, calls: R.info.render.calls }); view.now = now; view.where = () => [...men.values()].map(m => ({ c: m.c, t: m.t, f: m.f, r: m.r, off: Math.hypot(m.x - home(m.f, m.r)[0], m.z - home(m.f, m.r)[1]) + m.y, gone: m.gone })); view.busy = () => anims.size > 0 || !!raf;
  view.close = () => {
    if (closed) return; closed = true; cancelAnimationFrame(raf); seenSize.disconnect(); board.removeEventListener("pointerdown", onDown, true); board.removeEventListener("pointermove", onMove, true); board.removeEventListener("pointerup", onUp, true); board.removeEventListener("pointercancel", onUp, true); board.removeEventListener("wheel", onWheel);
    board.classList.remove("b3on"); (o.low || []).forEach(e => e.classList.remove("b3p")); (o.hide || []).forEach(e => e.classList.remove("b3hide")); board.style.removeProperty("--b3m"); board.style.removeProperty("--b3pad"); canvas.remove(); ground.remove();
    for (const s of [base, stage]) s.traverse(q => { if (q.geometry) q.geometry.dispose(); if (q.material && q.material.dispose) { if (q.material.map) q.material.map.dispose(); q.material.dispose(); } }); if (env) env.dispose(); if (mirror) mirror.dispose(); if (plate) plate.dispose(); block.dispose(); if (F) F.dispose(); R.dispose(); R.forceContextLoss();
  };
  /** The driver builds the shaders side by side and the page stays awake meanwhile, with the flat board in view; then the 3D one takes its place. */
  view.ready = async () => { const go = () => { open_ = true; now.el = goal.el; if (measure()) { frame(); paintBoard(); paintMen(); } show(); dirty.view = dirty.shadow = true; wake(); }; if (!measure()) return go(); frame(); R.toneMapping = THREE.NoToneMapping; const a = R.compileAsync(base, cam); R.toneMapping = THREE.ACESFilmicToneMapping; const b = R.compileAsync(stage, cam); await Promise.all([a, b]).catch(() => {}); go(); };
  return view;
}
