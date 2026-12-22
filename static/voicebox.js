/* Tabula's voices through Voicebox (https://voicebox.sh), shared by the board page and the big screen (/tv).
   Voicebox is a local voice studio: natural voices (Kokoro's presets, Qwen, your own cloned profiles) that run on
   this computer. The page asks Tabula's server (/api/voice/say), which asks Voicebox and keeps every line it has
   made, so a line said before comes back at once. When Voicebox is not running, or a line fails, whoever is
   speaking falls back to the computer's own voices (speechSynthesis) for that line.

   When Voicebox is not running (or "Online voices" is chosen), the same lines come from online voices instead
   (engine/cloudvoice.py): Microsoft's Edge voices for everyone, free and without a key, and for the AI champion,
   while their free limits last, Groq's Orpheus and Google's Gemini voices with the commentator's own keys. The page
   names a list of voices for each line and the server uses the first one that works.

   Settings (Settings, Voices), read straight from the saved settings so /tv follows them too:
     voiceEngine   "auto" (Voicebox when it is running, online voices otherwise) | "voicebox" | "online" | "browser"
     voiceSamNet, voiceRileyNet, voiceMovesNet, voiceChampNet, voicePiecesNet   the online voice for each part
                   (empty: the online voice nearest to the Voicebox one)
     voicePremium  the AI champion's voice while the free limits last: "auto" (Orpheus, Gemini for the big moments) |
                   "gemini" | "groq" | "off";  voiceGroq, voiceGemini: which of their voices
     voiceboxUrl   where Voicebox listens (empty: http://127.0.0.1:17493)
     voiceSam, voiceRiley, voiceMoves, voiceChamp (the AI commentator)    a Voicebox voice id ("kokoro:bm_george") or a profile name
     voicePieces   "auto" (a different preset for each kind of piece) or one voice for all of them
     voiceMood     the commentators' mood colours how they say it (speed, and a direction for engines that take one)
     voicePrep     lines are made as soon as they are written, so they are ready when their turn comes
     voiceClean    "auto" | "off" | "gentle" | "strong": takes the harshness out of loud S and SH sounds as a line plays
                   (a de-esser, and a softer top end), because the voices can sound scratchy or distorted on them.
                   Auto measures each line and cleans only the harsh ones.
     voiceCleanBias  moves the point where Auto steps in (negative: sooner, positive: later)
     voiceLimit    a limiter so no word comes out louder than the rest and crackles on the speakers
     voiceBots     each bot reads its own moves in a voice of its own (a cast of Kokoro voices, one for each bot)
     voiceBotPick  {bot name: voice id} a voice you picked for one bot; the rest keep the cast
     voiceBotSeed  Shuffle: 0 is the hand-picked cast, any other number deals the voices out again */
(() => {
  "use strict";
  const LS = "tabula.settings.v3";
  const DEF = { voiceEngine: "auto", voiceboxUrl: "", voicePremium: "auto", voiceGroq: "troy", voiceGemini: "Charon",
    voiceSamNet: "", voiceRileyNet: "", voiceMovesNet: "", voiceChampNet: "", voicePiecesNet: "auto", voiceSam: "kokoro:bm_george", voiceRiley: "kokoro:af_heart",
    voiceMoves: "kokoro:am_michael", voiceChamp: "kokoro:bm_george", voicePieces: "auto", voiceMood: true, voicePrep: true, voiceClean: "auto", voiceCleanBias: 0, voiceLimit: true,
    voiceBots: false, voiceBotPick: {}, voiceBotSeed: 0 };
  // each kind of piece its own voice (when Piece voices is "auto")
  const PIECES = { p: "kokoro:af_sky", n: "kokoro:am_puck", b: "kokoro:bf_emma", r: "kokoro:bm_lewis", q: "kokoro:af_nova", k: "kokoro:am_onyx" };
  // a direction for the engines that take one (Qwen); Kokoro ignores it and only the speed changes
  const MOODS = {
    excited: "Excited and energetic, like a sports commentator at a big moment.", shocked: "Shocked and surprised.",
    happy: "Warm and pleased.", worried: "Worried and a little tense.", bored: "Dry and unhurried.", scared: "Nervous and scared.",
    proud: "Proud and confident.", sad: "Sad and quiet.", calm: "",
  };
  // the online (Edge) voice nearest to each Voicebox preset, so a part keeps its character when Voicebox is not there
  const EDGE_OF = {
    "kokoro:bm_george": "en-GB-RyanNeural", "kokoro:af_heart": "en-US-AvaMultilingualNeural", "kokoro:am_michael": "en-US-AndrewMultilingualNeural",
    "kokoro:af_sky": "en-US-EmmaMultilingualNeural", "kokoro:am_puck": "en-US-BrianMultilingualNeural", "kokoro:bf_emma": "en-GB-SoniaNeural",
    "kokoro:bm_lewis": "en-GB-ThomasNeural", "kokoro:af_nova": "en-US-AriaNeural", "kokoro:am_onyx": "en-US-ChristopherNeural",
    "kokoro:af_bella": "en-US-JennyNeural", "kokoro:am_fenrir": "en-US-GuyNeural", "kokoro:bf_isabella": "en-GB-LibbyNeural",
    "kokoro:bm_fable": "en-IE-ConnorNeural", "kokoro:af_kore": "en-AU-NatashaNeural", "kokoro:af_aoede": "en-CA-ClaraNeural",
    "kokoro:af_alloy": "en-US-MichelleNeural", "kokoro:af_nicole": "en-IE-EmilyNeural", "kokoro:af_sarah": "en-NZ-MollyNeural",
  };
  const EDGE_SPARE = ["en-US-AndrewMultilingualNeural", "en-GB-RyanNeural", "en-US-AvaMultilingualNeural", "en-AU-WilliamNeural", "en-GB-SoniaNeural", "en-CA-LiamNeural"];
  const ONLINE = /^(edge|groq|gemini):/;
  function edgeOf(voice) {
    if (/^edge:/.test(voice || "")) return voice;
    return "edge:" + (EDGE_OF[voice] || EDGE_SPARE[hash(voice || "") % EDGE_SPARE.length]);
  }
  const MOOD_SPEED = { excited: 0.08, shocked: 0.06, scared: 0.08, happy: 0.03, worried: 0.02, proud: 0, calm: 0, bored: -0.06, sad: -0.08 };

  let live = null;            // the page's settings object, when the board page shares it (fresher than storage)
  function opt(k) {
    let v;
    if (live && live[k] !== undefined) v = live[k];
    else { try { v = (JSON.parse(localStorage.getItem(LS) || "{}") || {})[k]; } catch (e) { v = undefined; } }
    return v === undefined || v === null || v === "" ? DEF[k] : v;
  }

  // ------------------------------------------------------------ is Voicebox there?
  let st = null, stAt = 0, asking = null, listeners = [];
  function status(force) {
    if (asking && !force) return asking;
    const u = "/api/voice/status?url=" + encodeURIComponent(opt("voiceboxUrl") || "") + (force ? "&force=1" : "");
    asking = fetch(u).then(r => r.json()).catch(() => ({ ok: false, voices: [], error: "Tabula's server did not answer" }))
      .then(j => { st = j; stAt = Date.now(); asking = null; listeners.forEach(f => { try { f(j); } catch (e) { /* ignore */ } }); return j; });
    return asking;
  }
  // true when lines should go to Voicebox now. Answers at once from what is known, and asks again in the
  // background every 30 seconds (Voicebox may have been started or closed meanwhile).
  const engine = () => { const e = opt("voiceEngine"); return e === "voicebox" || e === "online" || e === "browser" ? e : "auto"; };
  const cloud = () => (st && st.cloud) || {};
  const onlineOk = () => !!(cloud().edge || cloud().groq || cloud().gemini);
  // where lines come from right now: "voicebox", "online" or "browser"
  function mode() {
    const e = engine();
    if (e === "browser") return "browser";
    if (e === "voicebox") return "voicebox";
    if (e === "online") return "online";
    return st && st.ok ? "voicebox" : "online";
  }
  const goodNow = () => { const m = mode(); return m === "voicebox" ? !!(st && st.ok) : m === "online" ? onlineOk() : false; };
  // any natural voice chosen at all (the computer's own voice only when "This computer" is picked)
  const natural = () => engine() !== "browser";
  function usable() {
    if (!natural()) return false;
    if (!st || Date.now() - stAt > 30000) status();
    return goodNow();
  }

  // the same, but waits for the first answer when nothing is known yet (the first line after the page opens)
  function decide() {
    if (!natural()) return Promise.resolve(false);
    if (st && Date.now() - stAt <= 30000) return Promise.resolve(goodNow());
    const p = status();
    return st ? Promise.resolve(goodNow()) : p.then(() => goodNow());
  }

  const ROLE_KEY = { sam: "voiceSam", riley: "voiceRiley", moves: "voiceMoves", champ: "voiceChamp", piece: "voicePieces" };
  function voiceFor(role, piece) {
    const base = role === "piece" ? (opt("voicePieces") === "auto" ? (PIECES[piece] || PIECES.p) : opt("voicePieces")) : opt(ROLE_KEY[role] || "voiceSam");
    if (mode() !== "online") return base;
    const net = opt((ROLE_KEY[role] || "voiceSam") + "Net");
    return net && net !== "auto" ? net : edgeOf(base);
  }

  // ------------------------------------------------------------ a voice for each bot
  // The cast: every bot a Kokoro voice and a pace that suit it, none of them Sam's, Riley's or the move reader's,
  // so you can tell who just moved by ear. Shadow, which plays like you, speaks in the move reader's voice.
  // [voice, pace]. Order matters: Shuffle deals the voices out along this list.
  // Only Kokoro's better voices (grade C or above in Kokoro's own list): the lower-graded ones sound robotic. There
  // are fewer good voices than bots, so a voice is shared by at most two bots, at clearly different paces.
  const BOT_CAST = {
    "Pip": ["kokoro:af_bella", 1.07], "Nova": ["kokoro:af_nova", 1.03], "Casey": ["kokoro:am_puck", 1.0], "Iris": ["kokoro:bf_isabella", 1.0],
    "Kit": ["kokoro:am_fenrir", 1.05], "Atlas": ["kokoro:bm_fable", 0.92], "Echo": ["kokoro:af_kore", 0.98], "Maestro": ["kokoro:bm_george", 0.95],
    "Tabula": ["kokoro:af_aoede", 1.0], "Mr. Brilliant": ["kokoro:am_fenrir", 0.93], "Minnow": ["kokoro:af_nova", 1.09], "Perch": ["kokoro:af_aoede", 1.07],
    "Pike": ["kokoro:bf_emma", 1.04], "Barracuda": ["kokoro:bm_fable", 1.04], "Marlin": ["kokoro:bf_emma", 0.96], "Stockfish": ["kokoro:af_alloy", 0.98],
    "Boa": ["kokoro:af_nicole", 0.92], "Hawk": ["kokoro:am_puck", 1.09], "Glacier": ["kokoro:bf_isabella", 0.9], "Fox": ["kokoro:af_sarah", 1.06],
    "Corsair": ["kokoro:af_bella", 0.97], "Bastion": ["kokoro:af_sarah", 0.92], "Tabby": ["kokoro:af_heart", 1.06], "Nemesis": ["kokoro:bm_george", 0.9],
    "Truce": ["kokoro:af_kore", 0.94], "Shadow": ["me", 1.0],
  };
  const BOT_NAMES = Object.keys(BOT_CAST);
  const KOKORO_EN = [...new Set(Object.values(BOT_CAST).map(c => c[0]).filter(v => v !== "me"))];
  function hash(s) { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
  // the voices a bot can be dealt: the cast's, kept to the ones this Voicebox really has
  function botPool() {
    const live = st && st.ok && st.voices ? new Set(st.voices.map(v => v.id)) : null;
    const pool = live ? KOKORO_EN.filter(v => live.has(v)) : KOKORO_EN;
    return pool.length >= 3 ? pool : KOKORO_EN;
  }
  // who speaks for this bot: { voice (a Voicebox id), speed, pitch and h (for the computer's own voices) }
  function botProfile(name) {
    const n = String(name || "Tabula"), cast = BOT_CAST[n], h = hash(n), seed = Math.round(+opt("voiceBotSeed") || 0);
    const picks = opt("voiceBotPick") || {}, pool = botPool();
    let voice, speed;
    if (picks[n] && picks[n] !== "auto") { voice = picks[n]; speed = cast ? cast[1] : 1; }
    else if (!seed && cast) { voice = cast[0] === "me" ? opt("voiceMoves") : cast[0]; speed = cast[1]; }
    else {
      const at = cast ? BOT_NAMES.indexOf(n) : h;
      voice = pool[(at + seed * 5 + (cast ? 0 : 3)) % pool.length]; speed = seed ? 0.92 + (h % 17) / 100 : (cast ? cast[1] : 0.94 + (h % 13) / 100);
    }
    const mine = picks[n] && picks[n] !== "auto";
    if (!mine && voice !== opt("voiceMoves") && !pool.includes(voice)) voice = pool[h % pool.length];       // this Voicebox lacks that voice
    if (mode() === "online" && !ONLINE.test(voice)) voice = edgeOf(voice);
    return { voice, speed: Math.round(Math.max(0.8, Math.min(1.25, speed)) * 100) / 100, pitch: Math.round((0.78 + (h % 55) / 100) * 100) / 100, h, name: n };
  }

  // ------------------------------------------------------------ making and playing lines
  const made = new Map();     // key -> Promise<object URL>; the newest 60 are kept
  // the voices to try for a line, best first
  const BIG = new Set(["excited", "shocked"]);
  function chainFor(voice, role, mood) {
    const m = mode(), list = [];
    if (role === "champ" && natural()) {
      const pr = opt("voicePremium"), c = cloud(), gm = "gemini:" + opt("voiceGemini"), gq = "groq:" + opt("voiceGroq");
      if (pr === "gemini" && c.gemini) list.push(gm);
      // (Gemini takes several seconds a line, so "Best free" leaves it out of live commentary: Orpheus answers in about one)
      if ((pr === "auto" || pr === "groq" || pr === "gemini") && c.groq) list.push(gq);
    }
    if (ONLINE.test(voice)) list.push(voice);
    else if (m === "voicebox") { list.push(voice); if (engine() === "auto" && cloud().edge) list.push(edgeOf(voice)); }
    else list.push(edgeOf(voice));
    if (!list.some(v => /^edge:/.test(v)) && cloud().edge && m !== "voicebox") list.push(edgeOf(voice));
    return [...new Set(list)];
  }
  const used = new Map();     // object URL -> the voice that spoke it
  function audioFor({ text, voice, speed = 1, mood = "", role = "" }) {
    const instructions = opt("voiceMood") !== false ? (MOODS[mood] || "") : "";
    const sp = Math.round(Math.max(0.5, Math.min(2, speed)) * 20) / 20;
    const voices = chainFor(voice, role, opt("voiceMood") !== false ? mood : "");
    const key = JSON.stringify([opt("voiceboxUrl"), voices, sp, instructions, text]);
    if (made.has(key)) { const p = made.get(key); made.delete(key); made.set(key, p); return p; }
    const p = fetch("/api/voice/say", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, voice: voices[0], voices, url: opt("voiceboxUrl") || "", speed: sp, instructions: instructions || null,
        mood: opt("voiceMood") !== false ? mood : "" }) })
      .then(async r => {
        if (!r.ok) { let m = ""; try { m = (await r.json()).error; } catch (e) { /* ignore */ } throw new Error(m || "No voice could say it"); }
        const blob = await r.blob(), url = URL.createObjectURL(blob);
        used.set(url, r.headers.get("X-Voice-Used") || voices[0]);
        try { scores.set(url, harshness(await blob.arrayBuffer())); } catch (e) { scores.set(url, null); }
        return url;
      });
    p.catch(err => { made.delete(key); lastError = String(err && err.message || err); if (/^Voicebox is not running|did not answer/.test(lastError) && st) { st = { ...st, ok: false, error: lastError }; stAt = Date.now(); } });
    made.set(key, p);
    while (made.size > 60) {
      const [k0, p0] = made.entries().next().value; made.delete(k0);
      p0.then(u => setTimeout(() => URL.revokeObjectURL(u), 60000)).catch(() => {});
    }
    return p;
  }
  let lastError = "";
  // a line went to the computer's own voice although Voicebox was chosen: say why, at most every two minutes,
  // so a robotic voice is never a mystery (the usual cause: the Voicebox app is not open)
  let warnedAt = 0;
  function fellBack(why) {
    if (!natural()) return;
    const T = window.Tabula; if (!T || !T.toast || Date.now() - warnedAt < 120000) return;
    warnedAt = Date.now();
    const m = mode();
    if (m === "online" && !onlineOk()) { T.toast("No natural voices yet: Settings, Voices, Online voices, Install (one click, free). The computer's own voice is speaking meanwhile.", 6500); return; }
    const r = String(why || lastError || (st && st.error) || "it did not answer").replace(/[.\s]+$/, "");
    T.toast(m === "voicebox" ? `${/^voicebox/i.test(r) ? "" : "Voicebox: "}${r}. The computer's own voice is speaking instead. Open the Voicebox app, then Settings, Voices, Check again.`
      : `Online voices: ${r}. The computer's own voice is speaking instead.`, 6500);
  }
  const moodSpeed = mood => (opt("voiceMood") !== false ? (MOOD_SPEED[mood] || 0) : 0);

  // ------------------------------------------------------------ how harsh is a line?
  // The lines are WAV files (16 bit), so they can be read directly. A line's harshness is how loud its hissing
  // frames (S, SH, F: nearly all of their energy is in the quick wiggles) are against its ordinary spoken frames.
  // Measured on the lines Voicebox made here: most come out around 0.4 to 0.8; the ones that crackle are 1.1 to 1.4.
  function harshness(buf) {
    try {
      const dv = new DataView(buf);
      if (dv.byteLength < 100 || dv.getUint32(0) !== 0x52494646) return null;                    // "RIFF"
      let i = 12, sr = 24000, bits = 16, fmt = 1, ch = 1, start = -1, size = 0;
      while (i + 8 <= dv.byteLength) {
        const id = dv.getUint32(i), n = dv.getUint32(i + 4, true);
        if (id === 0x666d7420) { fmt = dv.getUint16(i + 8, true); ch = dv.getUint16(i + 10, true); sr = dv.getUint32(i + 12, true); bits = dv.getUint16(i + 22, true); }
        else if (id === 0x64617461) { start = i + 8; size = Math.min(n, dv.byteLength - start); break; }
        i += 8 + n + (n & 1);
      }
      if (start < 0 || fmt !== 1 || bits !== 16 || ch !== 1) return null;
      const total = Math.floor(size / 2), fl = Math.max(64, Math.round(sr * 0.02)), voiced = [], fric = [];
      for (let o = 0; o + fl <= total; o += fl) {
        let e = 0, d = 0, prev = dv.getInt16(start + o * 2, true) / 32768;
        for (let k = 1; k < fl; k++) { const x = dv.getInt16(start + (o + k) * 2, true) / 32768; e += x * x; d += (x - prev) * (x - prev); prev = x; }
        const rms = Math.sqrt(e / fl), hf = d / Math.max(e, 1e-12);
        if (rms > 0.02) { if (hf < 0.2) voiced.push(rms); else if (hf > 0.8) fric.push(rms); }
      }
      if (voiced.length < 3) return null;
      if (!fric.length) return 0;
      voiced.sort((a, b) => a - b); fric.sort((a, b) => a - b);
      return +(fric[Math.floor((fric.length - 1) * 0.9)] / voiced[Math.floor(voiced.length / 2)]).toFixed(2);
    } catch (e) { return null; }
  }
  const scores = new Map();          // object URL -> harshness
  const score = url => (scores.has(url) ? scores.get(url) : null);
  // the level a line is played at: the setting, or (Auto) what the line itself needs
  function levelFor(url) {
    const m = opt("voiceClean") || "off";
    if (m !== "auto") return CLEAN[m] ? m : "off";
    const sc = score(url), bias = +opt("voiceCleanBias") || 0;
    if (sc === null) return "gentle";
    return sc >= 1.1 + bias ? "strong" : sc >= 0.8 + bias ? "gentle" : "off";
  }

  // ------------------------------------------------------------ cleaning a line as it plays
  // The voices are clean files (measured: 24 kHz, 16 bit, nothing clipped), but their S and SH sounds can be far
  // louder and harsher than the words around them, which sounds like distortion on small speakers. So a line plays
  // through a de-esser (the band above 5.5 kHz is squeezed when it jumps out), an optional softer top end, and a
  // limiter. Settings, Voices: "Smooth harsh S sounds" and "Keep every word at an even level".
  const CLEAN = {
    gentle: { split: 5500, thr: -30, ratio: 4, knee: 8, top: 12000, shelf: 0 },
    strong: { split: 4800, thr: -36, ratio: 9, knee: 6, top: 8500, shelf: -4 },
  };
  let actx = null;
  function context() {
    if (actx) return actx;
    try { const C = window.AudioContext || window.webkitAudioContext; if (C) actx = new C(); } catch (e) { actx = null; }
    return actx;
  }
  // A browser's compressor adds "make-up" gain of its own (about (1/gain at full scale)^0.6), which would turn the quiet
  // parts up and make the harsh band louder, not softer. This gain takes exactly that back out, after the compressor.
  function plain(c, comp, add) {
    const g = comp.threshold.value * (1 - 1 / comp.ratio.value);           // dB the compressor takes off a full-scale input
    const fix = add(c.createGain()); fix.gain.value = Math.pow(10, 0.6 * g / 20);
    comp.connect(fix); return fix;
  }
  // the chain itself, on any audio context and source (also how it is tested offline); returns every node made
  function chain(c, src, mode, lim, volume, dest) {
    const cfg = CLEAN[mode], nodes = [src];
    const add = n => { nodes.push(n); return n; };
    let tail = src;
    const join = out => { tail.connect(out); tail = out; return out; };
    if (cfg) {
      const lo = add(c.createBiquadFilter()); lo.type = "lowpass"; lo.frequency.value = cfg.split; lo.Q.value = 0.55;
      const hi = add(c.createBiquadFilter()); hi.type = "highpass"; hi.frequency.value = cfg.split; hi.Q.value = 0.55;
      const ds = add(c.createDynamicsCompressor());
      ds.threshold.value = cfg.thr; ds.knee.value = cfg.knee; ds.ratio.value = cfg.ratio; ds.attack.value = 0.002; ds.release.value = 0.07;
      const mix = add(c.createGain());
      src.connect(lo); lo.connect(mix); src.connect(hi); plain(c, ds, add).connect(mix); hi.connect(ds);
      tail = mix;
      if (cfg.shelf) { const sh = add(c.createBiquadFilter()); sh.type = "highshelf"; sh.frequency.value = 4500; sh.gain.value = cfg.shelf; join(sh); }
      const tp = add(c.createBiquadFilter()); tp.type = "lowpass"; tp.frequency.value = cfg.top; tp.Q.value = 0.5; join(tp);
    }
    if (lim) {
      const l = add(c.createDynamicsCompressor());
      l.threshold.value = -9; l.knee.value = 3; l.ratio.value = 14; l.attack.value = 0.002; l.release.value = 0.12; join(l); tail = plain(c, l, add);
    }
    const vol = add(c.createGain()); vol.gain.value = volume; join(vol);
    vol.connect(dest);
    return nodes;
  }
  // wires the element through the chain; null when the browser will not let it (then it plays as it is)
  function route(a, volume, src) {
    const mode = levelFor(src), lim = opt("voiceLimit") !== false;
    if (!CLEAN[mode] && !lim) return null;
    const c = context(); if (!c) return null;
    if (c.state !== "running") { try { c.resume(); } catch (e) { /* ignore */ } return null; }     // (needs a click on the page first; this line plays as it is)
    try {
      const nodes = chain(c, c.createMediaElementSource(a), mode, lim, volume, c.destination);
      a.volume = 1;
      return () => { nodes.forEach(n => { try { n.disconnect(); } catch (e) { /* ignore */ } }); };
    } catch (e) { return null; }
  }

  // play an audio URL: { done: Promise<boolean ended normally>, stop() }
  function play(src, volume = 1) {
    const a = new Audio(src);
    const vol = Math.max(0, Math.min(1, volume));
    a.volume = vol;
    const release = route(a, vol, src);
    let fin;
    const done = new Promise(res => { fin = res; });
    let over = false;
    const end = ok => { if (over) return; over = true; if (release) setTimeout(release, 50); fin(ok); };
    a.onended = () => end(true);
    a.onerror = () => end(false);
    a.play().catch(() => end(false));
    return { audio: a, done, stop() { try { a.pause(); } catch (e) { /* ignore */ } end(false); }, cleaned: !!release, level: levelFor(src) };
  }

  window.TabulaVoice = {
    DEF, PIECES, MOODS, CLEAN, EDGE_OF, edgeOf, mode, natural, chainFor, usedBy: url => used.get(url) || "", chain, harshness, score, levelFor, opt, status, usable, decide, voiceFor, audioFor, play, moodSpeed, botProfile, BOT_NAMES, fellBack,
    get known() { return st; },
    get lastError() { return lastError; },
    useSettings(S) { live = S; },
    onStatus(f) { listeners.push(f); },
  };
})();
