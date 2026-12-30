/* AudioKit: the one audio engine the board sounds and the music share (loaded before app.js).

   - One AudioContext, made a moment after the page has opened; it plays from the first click on (browsers' rule).
   - Two buses, "sfx" (move sounds) and "music", each with its own volume, into a gentle limiter.
   - Samples from static/sounds (rendered by scripts/make_sounds.py): fetched and decoded once, kept.
   - The board: wood(kind) plays one of several takes of that sound (never the same take twice in a row),
     a touch higher or lower and louder or softer each time, so moves never sound copied and pasted.
   - Board sets: setBoardSet("board" | "tourn" | "marble") picks wood, a plastic tournament set or marble.
   - Rooms: setRoom("dry" | "room" | "hall" | "cathedral", amount) for the music.
   - The piano (a concert grand, or opts.instr: felt, ep (electric piano), harp, box (music box)): piano(midi, vel, when, opts) picks the nearest recorded note in the right one of
     three loudness layers, repitches it (at most a semitone and a half), darkens softer notes with a filter, places it in the stereo
     field by pitch (bass a little left, treble a little right, as you'd hear sitting at it), and sends it to
     a hall reverb. A returned note can be released (the damper falling), with a short tail. */
(() => {
  "use strict";
  const AC = window.AudioContext || window.webkitAudioContext;
  const BASE = "/static/sounds/";
  const TAKES = { move: 8, capture: 6, castle: 4, check: 4, premove: 3, illegal: 2, tick: 2 };
  const PIANO = []; for (let m = 33; m <= 96; m += 3) PIANO.push(m);
  let sfxVerbIn = null, sfxVerb = null, sfxVerbOut = null, sfxRoom = "dry";
  let ctx = null, limiter = null, sfx = null, music = null, verb = null, verbIn = null, verbOut = null, lowShelf = null, highShelf = null;
  // the instruments (scripts/make_sounds.py): file prefix and loudness layers [name, up to this velocity]
  const INSTR = {
    grand: { prefix: "piano", layers: [["p", 0.42], ["m", 0.72], ["f", 1.01]], bright: [2200, 3800, 6000] },
    felt: { prefix: "felt", layers: [["p", 0.55], ["f", 1.01]], bright: [1400, 2600] },
    ep: { prefix: "ep", layers: [["p", 0.55], ["f", 1.01]], bright: [2600, 5000] },
    harp: { prefix: "harp", layers: [["m", 1.01]], bright: [3500] },
    box: { prefix: "box", layers: [["m", 1.01]], bright: [7000] },
  };
  // the board sets: file prefix
  const SETS = { board: "", tourn: "t_", marble: "s_" };
  let boardSet = "board", room = "hall";
  const bufs = new Map(), loading = new Map();
  const last = {};

  function ensure() {
    if (!AC) return null;
    if (!ctx) {
      ctx = new AC({ latencyHint: "interactive" });
      limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -6; limiter.knee.value = 4; limiter.ratio.value = 14; limiter.attack.value = 0.001; limiter.release.value = 0.2;
      limiter.connect(ctx.destination);
      sfx = ctx.createGain(); sfx.connect(limiter);
      // the board sounds' own room (setSfxRoom): off until chosen
      sfxVerbIn = ctx.createGain(); sfxVerb = ctx.createConvolver(); sfxVerbOut = ctx.createGain(); sfxVerbOut.gain.value = 0;
      sfxVerbIn.connect(sfxVerb); sfxVerb.connect(sfxVerbOut); sfxVerbOut.connect(sfx);
      // the music keeps its drama but not its full range: a gentle compressor evens the furious and the quiet
      const glue = ctx.createDynamicsCompressor();
      glue.threshold.value = -22; glue.knee.value = 12; glue.ratio.value = 3; glue.attack.value = 0.008; glue.release.value = 0.35;
      const makeup = ctx.createGain(); makeup.gain.value = 1.4;
      // the music's tone: a low shelf for depth and a high shelf to darken it (setMusicTone)
      lowShelf = ctx.createBiquadFilter(); lowShelf.type = "lowshelf"; lowShelf.frequency.value = 170;
      highShelf = ctx.createBiquadFilter(); highShelf.type = "highshelf"; highShelf.frequency.value = 3200;
      music = ctx.createGain(); music.gain.value = 0;
      music.connect(lowShelf); lowShelf.connect(highShelf); highShelf.connect(glue); glue.connect(makeup); makeup.connect(limiter);
      verbIn = ctx.createGain(); verbIn.gain.value = 1;
      verb = ctx.createConvolver();
      verbOut = ctx.createGain(); verbOut.gain.value = 0.55;
      verbIn.connect(verb); verb.connect(verbOut); verbOut.connect(music);
      load(room === "dry" ? "room" : room).then(b => { if (b) verb.buffer = b; });
    }
    // (before the first click or key a browser would only refuse, and say so in its log)
    if (ctx.state === "suspended" && !(navigator.userActivation && !navigator.userActivation.hasBeenActive)) ctx.resume().catch(() => {});
    return ctx;
  }
  function load(name) {
    if (bufs.has(name)) return Promise.resolve(bufs.get(name));
    if (loading.has(name)) return loading.get(name);
    if (!ensure()) return Promise.resolve(null);
    const p = fetch(BASE + name + ".ogg").then(r => (r.ok ? r.arrayBuffer() : Promise.reject(r.status)))
      .then(a => new Promise((res, rej) => ctx.decodeAudioData(a, res, rej)))
      .then(b => { bufs.set(name, b); return b; })
      .catch(() => { bufs.set(name, null); return null; })
      .finally(() => loading.delete(name));
    loading.set(name, p);
    return p;
  }
  // ---------------------------------------------------------------------------------------- the board
  function loadBoard(set) { const pf = SETS[set || boardSet] || ""; return Promise.all(Object.entries(TAKES).flatMap(([k, n]) => Array.from({ length: n }, (_, i) => load(pf + k + i)))); }
  /* which board: board (wood), tourn (plastic tournament set on a vinyl mat), marble */
  function setBoardSet(name) { if (SETS[name] != null && name !== boardSet) { boardSet = name; if (ctx) loadBoard(); } }
  /* Play a board sound now; false if its samples aren't ready (the caller can fall back).
     opts: set (another board set for this sound), pitch (semitones), vary (0..2: how different each take is, 1 = as recorded),
     pan (-1..1), tone (-1..1: darker or brighter), verb (0..1: into the board's room), delay (seconds) */
  function wood(kind, gain = 1, opts = {}) {
    if (!ensure()) return false;
    const n = TAKES[kind];
    if (!n) return false;
    const set = SETS[opts.set] != null ? opts.set : boardSet, vary = opts.vary == null ? 1 : Math.max(0, opts.vary);
    let i = Math.floor(Math.random() * n);
    if (n > 1 && i === last[kind]) i = (i + 1 + Math.floor(Math.random() * (n - 1))) % n;
    if (vary === 0) i = 0;                                                          // no variety: always the same take
    const b = bufs.get((SETS[set] || "") + kind + i);
    if (!b) { loadBoard(set); return false; }
    last[kind] = i;
    const src = ctx.createBufferSource(); src.buffer = b;
    src.playbackRate.value = Math.pow(2, ((opts.pitch || 0) + (Math.random() * 2 - 1) * 0.6 * vary) / 12);       // within ±0.6 semitone, times vary
    const g = ctx.createGain(); g.gain.value = gain * Math.pow(10, ((Math.random() * 2 - 1) * 1.5 * vary) / 20);
    let node = src.connect(g);
    if (opts.tone) {
      const sh = ctx.createBiquadFilter(); sh.type = "highshelf"; sh.frequency.value = 2200;
      sh.gain.value = opts.tone < 0 ? 14 * opts.tone : 8 * opts.tone;
      node = node.connect(sh);
    }
    if (opts.pan && ctx.createStereoPanner) { const pn = ctx.createStereoPanner(); pn.pan.value = Math.max(-1, Math.min(1, opts.pan)); node = node.connect(pn); }
    node.connect(sfx);
    if (opts.verb && sfxRoom !== "dry") { const sg = ctx.createGain(); sg.gain.value = opts.verb; node.connect(sg); sg.connect(sfxVerbIn); }
    src.start(ctx.currentTime + Math.max(0, opts.delay || 0));
    return true;
  }
  /* the board sounds' room: dry, room or hall, and how much of it (0..1) */
  function setSfxRoom(name, amount = 0.4) {
    if (!ensure()) return;
    sfxRoom = ["room", "hall", "cathedral"].includes(name) ? name : "dry";
    sfxVerbOut.gain.setTargetAtTime(sfxRoom === "dry" ? 0 : 1.2 * Math.max(0, Math.min(1, amount)), ctx.currentTime, 0.1);
    if (sfxRoom !== "dry") load(sfxRoom).then(b => { if (b && sfxVerb.buffer !== b) sfxVerb.buffer = b; });
  }
  function boardReady() { return Object.entries(TAKES).every(([k]) => bufs.get((SETS[boardSet] || "") + k + "0")); }
  // ---------------------------------------------------------------------------------------- the piano
  function loadPiano(instr = "grand") { const I = INSTR[instr] || INSTR.grand; return Promise.all(PIANO.flatMap(m => I.layers.map(([l]) => load(`${I.prefix}_${m}_${l}`)))); }
  function pianoReady(instr = "grand") { const I = INSTR[instr] || INSTR.grand; return PIANO.every(m => I.layers.every(([l]) => bufs.get(`${I.prefix}_${m}_${l}`))); }
  /* midi, vel 0..1, when (ctx time); opts: { dest (default the music bus), pan, verb (0..1 send), dur (release after) }.
     Returns { release(t, secs) } or null. */
  function piano(midi, vel, when, opts = {}) {
    if (!ensure()) return null;
    midi = Math.round(midi);
    let near = PIANO[0];
    for (const m of PIANO) if (Math.abs(m - midi) < Math.abs(near - midi)) near = m;
    // the instrument (opts.instr, else the concert grand) and its recorded loudness layer for this velocity
    const I = INSTR[opts.instr] || INSTR.grand;
    let li = I.layers.findIndex(([, top]) => vel < top); if (li < 0) li = I.layers.length - 1;
    const layer = I.layers[li][0];
    const b = bufs.get(`${I.prefix}_${near}_${layer}`) || bufs.get(`${I.prefix}_${near}_${I.layers[0][0]}`);
    if (!b) { loadPiano(opts.instr || "grand"); return null; }
    const t = Math.max(when || 0, ctx.currentTime + 0.005);
    const src = ctx.createBufferSource(); src.buffer = b;
    src.playbackRate.value = Math.pow(2, (midi - near) / 12);
    if (opts.detune && src.detune) src.detune.value = opts.detune;            // cents: another tuning (A = 432, 415…)
    // within a layer, velocity still shapes level and brightness
    const lo = li ? I.layers[li - 1][1] : 0, hi = Math.min(1, I.layers[li][1]);
    const lv = Math.max(0, Math.min(1, (vel - lo) / Math.max(0.05, hi - lo)));         // 0..1 inside the layer
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.Q.value = 0.5;
    lp.frequency.value = Math.min(18000, I.bright[li] * Math.pow(2, lv * (I.layers.length > 1 ? 1.6 : 2.6) - (I.layers.length > 1 ? 0 : 1)) + midi * 25);
    const g = ctx.createGain();
    const level = 0.6 + 0.4 * lv;
    g.gain.setValueAtTime(level, t);
    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    let node = src.connect(lp).connect(g);
    if (pan) { pan.pan.value = opts.pan != null ? opts.pan : Math.max(-0.45, Math.min(0.45, (midi - 64) / 60)); node = node.connect(pan); }
    node.connect(opts.dest || music);
    const send = ctx.createGain(); send.gain.value = opts.verb != null ? opts.verb : 0.6;
    node.connect(send); send.connect(verbIn);
    src.start(t);
    let relAt = Infinity;                                            // a later call can only bring the damper earlier
    const release = (rt, secs = 0.35) => {
      const at = Math.max(rt || ctx.currentTime, t + 0.02);
      if (at >= relAt - 1e-3) return;
      relAt = at;
      g.gain.cancelScheduledValues(at); g.gain.setValueAtTime(level, at);
      g.gain.setTargetAtTime(0, at, secs / 4);                      // the damper: quick, not a click
      try { src.stop(at + secs * 2 + 0.1); } catch (e) { /* stopped */ }
    };
    if (opts.dur) release(t + opts.dur, opts.rel || 0.4);
    src.onended = () => { try { node.disconnect(); send.disconnect(); } catch (e) { /* gone */ } };
    return { release, start: t, midi };
  }
  /* bass 0..100: up to 11 dB more below about 170 Hz, and up to 6 dB less above about 3 kHz (deeper and darker);
     bright -100..100: up to 9 dB less or 6 dB more above about 3 kHz */
  function setMusicTone(bass, bright = 0) {
    if (!ensure()) return;
    const b = Math.max(0, Math.min(100, +bass || 0)) / 100, br = Math.max(-100, Math.min(100, +bright || 0)) / 100;
    lowShelf.gain.setTargetAtTime(11 * b, ctx.currentTime, 0.1);
    highShelf.gain.setTargetAtTime(-6 * b + (br < 0 ? 9 * br : 6 * br), ctx.currentTime, 0.1);
  }
  /* the music's room: dry, room, hall or cathedral, and how much of it (0..1) */
  function setRoom(name, amount = 0.5) {
    if (!ensure()) return;
    const want = ["dry", "room", "hall", "cathedral"].includes(name) ? name : "hall";
    verbOut.gain.setTargetAtTime(want === "dry" ? 0 : 1.1 * Math.max(0, Math.min(1, amount)), ctx.currentTime, 0.2);
    if (want !== "dry" && want !== room) { room = want; load(want).then(b => { if (b && room === want) verb.buffer = b; }); }
    if (want === "dry") room = "dry";
  }
  function setVolume(bus, v) {
    if (!ensure()) return;
    const g = bus === "music" ? music : sfx;
    g.gain.setTargetAtTime(Math.max(0, v), ctx.currentTime, 0.08);
  }
  // tests: a MediaStream of everything that is played (to record a demo)
  function tap() { ensure(); const d = ctx.createMediaStreamDestination(); limiter.connect(d); return d.stream; }
  window.AudioKit = {
    tap, ensure, load, wood, setSfxRoom, setMusicTone, setRoom, setBoardSet, INSTR, SETS, boardReady, loadBoard, piano, pianoReady, loadPiano, setVolume,
    ctx: () => ctx, bus: name => (ensure(), name === "music" ? music : sfx), TAKES, PIANO,
  };
})();
