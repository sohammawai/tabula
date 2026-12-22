/* Mood music: classical piano in the manner of Beethoven and Chopin, written as you play and following the game.
   The calmer the position, the more it sounds like the Moonlight Sonata's first movement or a Chopin nocturne;
   as the position gets tense it broods, and when it is really dangerous it turns into something close to the
   Moonlight's furious last movement, darker still at the edge (diminished chords, a falling chromatic bass, and
   the old Dies irae chant tolling in the octaves). Beethoven and Chopin are long out of copyright; their textures
   are used here, and the first phrase quotes the Moonlight Sonata's opening chords.

   The instrument is the concert grand of static/features/audiokit.js (scripts/make_sounds.py), in a hall.

   The four characters, chosen by the tension (and, when calm, by how it is going for you):
   - Moonlight (calm): slow triplet arpeggios over bass octaves held in the pedal, and a quiet melody of repeated
     notes in a dotted rhythm. Minor key. About 56 beats a minute.
   - Nocturne (calm and going well): wide left-hand arpeggios and a singing melody with Chopin's ornaments (grace
     notes and the odd cascade of quick notes), in the major. Rubato.
   - Brooding (tense): repeated soft chords whose voices sink a semitone at a time (as in Chopin's E minor
     prelude), under a held melody note that sighs to its neighbour and back.
   - Presto agitato (dangerous): rising sixteenth-note arpeggios that end in two hammered chords, a driving bass
     in octaves, diminished sevenths and Neapolitan chords; at the very worst, low clusters and the Dies irae.

   What it listens to (as before): the pressure (static/features/pressure.js), what the board shows (a check,
   pieces under attack, a short clock, a sudden swing), how the game is going for your side, and events. A
   mistake brings a low, crashing diminished chord; a brilliant move a sweep up the keyboard; the end of the
   game a cadence (a bright major chord for a win, a funeral march's tolling for a loss, an open fifth for a draw).

   It pauses when the tab is hidden, and the chip in the top bar turns it on and off (volume and cues there). */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const { $, esc, S } = T;
  const AK = window.AudioKit;
  if (!AK) return;

  const PC = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
  const MODE_NAME = { minor: "minor", major: "major" };
  // chords: [bass, chord tones], in semitones above the tonic
  const CH = {
    i: [0, [0, 3, 7]], "i/7": [10, [0, 3, 7]], i64: [7, [0, 3, 7]], iv: [5, [5, 8, 0]], iv6: [8, [5, 8, 0]],
    V: [7, [7, 11, 2]], V7: [7, [7, 11, 2, 5]], V65: [11, [7, 11, 2, 5]], VI: [8, [8, 0, 3]], N6: [5, [1, 5, 8]],
    viio7: [11, [11, 2, 5, 8]], III: [3, [3, 7, 10]], VII: [10, [10, 2, 5]], v6: [10, [7, 10, 2]], ii65: [5, [2, 5, 8, 0]],
    It6: [8, [8, 0, 6]], "viio7/V": [6, [6, 9, 0, 3]],
    I: [0, [0, 4, 7]], I6: [4, [0, 4, 7]], I64: [7, [0, 4, 7]], ii: [2, [2, 5, 9]], IIM65: [5, [2, 5, 9, 0]], IV: [5, [5, 9, 0]],
    ivM: [5, [5, 8, 0]], VM7: [7, [7, 11, 2, 5]], VM65: [11, [7, 11, 2, 5]], vi: [9, [9, 0, 4]], III7: [4, [4, 8, 11, 2]],
    "V7/V": [2, [2, 6, 9, 0]], bVI: [8, [8, 0, 3]], iii: [4, [4, 7, 11]],
  };
  // progressions: four bars of [chord, beats]
  const P = {
    moonlight: [
      [["i", 4], ["i/7", 4], ["VI", 2], ["N6", 2], ["V7", 4]],               // the Moonlight's own opening
      [["i", 4], ["iv6", 4], ["V7", 4], ["i", 4]],
      [["i", 2], ["V65", 2], ["i", 4], ["iv", 2], ["viio7", 2], ["V7", 4]],
      [["i", 4], ["v6", 4], ["iv6", 4], ["V", 4]],                            // the lament's falling bass
      [["VI", 4], ["N6", 4], ["i64", 2], ["V7", 2], ["i", 4]],
      [["III", 4], ["VII", 4], ["VI", 2], ["iv", 2], ["V7", 4]],
    ],
    nocturne: [
      [["I", 4], ["vi", 4], ["IIM65", 2], ["VM7", 2], ["I", 4]],
      [["I", 4], ["IV", 4], ["ivM", 4], ["I", 4]],
      [["I", 2], ["VM65", 2], ["vi", 2], ["III7", 2], ["IV", 2], ["I64", 2], ["VM7", 4]],
      [["I", 4], ["V7/V", 4], ["VM7", 4], ["I", 4]],
      [["bVI", 4], ["VM7", 4], ["I", 4], ["I6", 4]],
      [["IV", 4], ["iii", 4], ["ii", 2], ["VM7", 2], ["I", 4]],
    ],
    presto: [
      [["i", 4], ["i", 4], ["viio7", 4], ["V7", 4]],
      [["i", 4], ["v6", 4], ["iv6", 4], ["V7", 4]],
      [["i", 4], ["N6", 4], ["viio7/V", 4], ["V7", 4]],
      [["iv", 4], ["viio7", 4], ["i64", 4], ["V7", 4]],
      [["i", 4], ["It6", 4], ["V7", 4], ["i", 4]],
    ],
    dies: [[["i", 4], ["VII", 4], ["i", 4], ["V7", 4]], [["i", 4], ["VI", 4], ["iv", 4], ["V7", 4]]],
  };
  const MINOR = [0, 2, 3, 5, 7, 8, 11], MAJOR = [0, 2, 4, 5, 7, 9, 11];
  const DIES = [3, 2, 3, 0, 2, -2, 0, 0];         // Dies irae as semitones from the tonic (minor): F E F D E C D D in D
  const rnd = (a, b) => a + Math.random() * (b - a);
  const any = arr => arr[Math.floor(Math.random() * arr.length)];
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

  // ------------------------------------------------------------------------------------------ state
  let running = false, schedT = 0, nextBar = 0, barNo = 0, held = [];
  const M = {
    root: 1, mode: "minor", tonic: 1, style: "moonlight", bpm: 56,
    t: 0.1, v: 0, tTarget: 0.1, vTarget: 0, dark: 0, swing: 0, lastWin: null, over: null,
    phrase: [], pbar: 0, mel: 68, melPlan: null, sinceKey: 0, bv: null, opened: false,
  };
  const on = () => !!S.music;
  const vol = () => clamp((S.musicVol == null ? 55 : +S.musicVol) / 100, 0, 1);
  const cuesOn = () => S.musicCues === true;               // off unless turned on: by default only the Nocturne is heard
  const ctx = () => AK.ctx();
  // lower and deeper: everything is played this many semitones down (Settings in the panel), and the bass is
  // brought up (and, in Chopin's pieces, doubled an octave below)
  const shift = () => clamp(S.musicPitch == null ? -5 : +S.musicPitch, -12, 0);
  const bassAmt = () => clamp((S.musicBass == null ? 60 : +S.musicBass) / 100, 0, 1);
  // the Music studio's other settings (each read as the music plays, so a change is heard at once)
  const num = (k, d, lo, hi) => clamp(S[k] == null || S[k] === "" || isNaN(+S[k]) ? d : +S[k], lo, hi);
  const pick = (k, d, opts) => (opts.includes(S[k]) ? S[k] : d);
  const bright = () => num("musicBright", 0, -100, 100);
  const tone = () => AK.setMusicTone(bassAmt() * 100, bright());

  // ------------------------------------------------------------------------------------------ notes
  function nearest(pc, around, lo = 0, hi = 127) {
    pc = ((pc % 12) + 12) % 12;
    let best = null;
    for (let m = Math.max(0, lo); m <= hi; m++) if (m % 12 === pc && (best == null || Math.abs(m - around) < Math.abs(best - around))) best = m;
    return best != null || (lo <= 0 && hi >= 127) ? best : nearest(pc, around);
  }
  const above = (pc, from) => { pc = ((pc % 12) + 12) % 12; let m = from; while (m % 12 !== pc) m++; return m; };
  function chord(sym) {
    const [b, pcs] = CH[sym] || CH.i;
    return { sym, bass: (M.root + b) % 12, pcs: pcs.map(x => (M.root + x) % 12), root: (M.root + pcs[0]) % 12 };
  }
  const scale = () => (M.mode === "major" ? MAJOR : MINOR).map(x => (x + M.root) % 12);
  function step(m, n) { const sc = scale(); let cur = m; const d = Math.sign(n); let k = Math.abs(n); while (k > 0) { cur += d; if (sc.includes(((cur % 12) + 12) % 12)) k--; } return cur; }
  function note(m, vel, when, dur, verb = 0.55, rel = 0.5) {
    if (m == null || !isFinite(m)) return null;
    return AK.piano(clamp(Math.round(m) + shift(), 21, 108), clamp(vel + rnd(-0.03, 0.03), 0.08, 1), when + rnd(-0.006, 0.01), { dur, rel, verb, instr: instr() });
  }
  function hold(m, vel, when, verb = 0.5) {
    if (m == null || !isFinite(m)) return null;
    const h = AK.piano(clamp(Math.round(m) + shift(), 21, 108), clamp(vel + rnd(-0.025, 0.025), 0.08, 1), when + rnd(-0.005, 0.008), { verb, instr: instr() });
    if (h) held.push(h);
    return h;
  }
  // the pedal changes: everything held so far is let go
  function pedal(at) { held.forEach(h => h.release(at + 0.03, 0.45)); held = []; }

  // ------------------------------------------------------------------------------------------ choosing the character
  const LEVEL = { nocturne: 0, moonlight: 0, brood: 1, presto: 2 };
  function wantStyle() {
    if (S.musicMood === "calm") return M.v > 0.25 ? "nocturne" : "moonlight";
    if (S.musicMood === "tense") return "brood";
    if (S.musicMood === "danger") return "presto";
    const t = M.t + M.swing * 0.3, v = M.v - M.dark;
    const cur = LEVEL[M.style];
    // a little hysteresis, so it doesn't flip on the edge
    const upP = cur === 2 ? 0.62 : 0.7, upB = cur >= 1 ? 0.36 : 0.44;
    if (t > upP) return "presto";
    if (t > upB) return "brood";
    return v > 0.25 && M.dark < 0.2 ? "nocturne" : "moonlight";
  }
  function newPhrase(style) {
    const was = M.style;
    M.style = style;
    // the key: one tonic (C sharp / D flat) for all four, minor or major by character; now and then it wanders to a
    // neighbouring key and comes back
    M.sinceKey++;
    if (M.sinceKey > 5 && Math.random() < 0.3) { M.root = (M.tonic + any([5, 7, 3, -2, 0, 0])) % 12; M.sinceKey = 0; }
    else if (M.sinceKey > 2 && M.root !== M.tonic && Math.random() < 0.5) { M.root = M.tonic; M.sinceKey = 0; }
    M.mode = style === "nocturne" ? "major" : "minor";
    if (style === "presto" && M.t > 0.86 && Math.random() < 0.6) { M.phrase = any(P.dies).map(x => x.slice()); M.dies = true; }
    else { M.dies = false; M.phrase = (style === "brood" ? null : !M.opened && style === "moonlight" ? P.moonlight[0] : any(P[style])); }
    if (style === "moonlight") M.opened = true;
    if (M.phrase) M.phrase = M.phrase.map(x => x.slice());
    M.pbar = 0;
    M.melPlan = null;
    if (style === "brood" && (was !== "brood" || !M.bv)) {
      const c = chord("i");
      M.bv = [nearest(c.bass, 45, 38, 50), nearest(c.pcs[1], 56, 52, 60), nearest(c.pcs[2], 60, 55, 64), nearest(c.pcs[0], 64, 60, 68)];
    }
  }
  // the chords under this bar: [{ c, at (beats), len (beats) }]
  function barChords() {
    let pos = 0, out = [];
    for (const [sym, beats] of M.phrase) {
      const from = pos, to = pos + beats;
      const lo = M.pbar * 4, hi = lo + 4;
      if (to > lo && from < hi) out.push({ c: chord(sym), at: Math.max(from, lo) - lo, len: Math.min(to, hi) - Math.max(from, lo), first: from >= lo });
      pos = to;
    }
    return out.length ? out : [{ c: chord("i"), at: 0, len: 4, first: true }];
  }
  const chordAt = (segs, b) => (segs.find(s => b >= s.at && b < s.at + s.len) || segs[segs.length - 1]).c;

  // ------------------------------------------------------------------------------------------ the bar
  function writeBar(t0) {
    // follow the game: ease towards the targets, a mistake's shadow fades
    const k = 1 - Math.exp(-2.5 / 6);
    M.t += (M.tTarget - M.t) * k; M.v += (M.vTarget - M.v) * k;
    M.dark = Math.max(0, M.dark - 0.06);
    M.swing = Math.max(0, M.swing - 0.12);
    const want = wantStyle();
    // a new phrase every four bars; a jump of two characters (calm to dangerous) doesn't wait for it
    if (M.pbar >= 4 || Math.abs(LEVEL[want] - LEVEL[M.style]) >= 2) newPhrase(want);
    const target = { moonlight: 56, nocturne: 62, brood: 52, presto: 128 + 26 * clamp((M.t - 0.6) / 0.4, 0, 1) }[M.style];
    M.bpm += (target * userTempo() - M.bpm) * (M.style === "presto" || M.bpm > 100 ? 0.7 : 0.4);
    let beat = 60 / M.bpm;
    const last = M.pbar === 3;
    if (last && M.style !== "presto") beat *= 1.12;                       // the end of a phrase breathes
    if (M.style === "nocturne") beat *= 1 + 0.05 * Math.sin(M.pbar * 1.7 + barNo);   // rubato
    const len = beat * 4;
    ({ moonlight, nocturne, brood: broodBar, presto }[M.style])(t0, beat);
    M.pbar++; barNo++;
    return len;
  }

  // Moonlight: bass octaves held, triplets in the middle, a quiet melody of repeated notes in a dotted rhythm
  function moonlight(t0, beat) {
    const segs = barChords();
    for (const s of segs) {
      const at = t0 + s.at * beat;
      if (s.first) pedal(at);
      const b = nearest(s.c.bass, 37, 28, 42);
      if (s.first) { hold(b, 0.36, at); if (b - 12 >= 24) hold(b - 12, 0.3, at); }
      let tones = s.c.pcs.slice();
      if (tones.length > 3) tones = tones.filter(pc => pc !== s.c.bass).slice(0, 3);
      const trip = tones.map(pc => above(pc, 55)).sort((x, y) => x - y);
      for (let i = 0; i < s.len * 3; i++) hold(trip[i % 3], (i % 3 === 0 ? 0.27 : 0.22) + (M.pbar === 2 ? 0.03 : 0), at + i * beat / 3, 0.55);
    }
    // the melody: four-bar plans of long notes and dotted repeated notes
    const plans = [[[2, 0.75], [2.75, 0.25], [3, 1]], [[0, 3], [3, 0.75], [3.75, 0.25]], [[0, 2], [2, 0.75], [2.75, 0.25], [3, 1]], [[1, 0.75], [1.75, 0.25], [2, 2]], [[0, 4]]];
    const plan = M.pbar === 0 && !M.opened2 ? [] : M.pbar === 3 ? any([[[0, 4]], [[0, 2], [2, 2]]]) : any(plans);
    M.opened2 = true;
    let prev = null;
    for (const [b0, d] of plan) {
      const c = chordAt(segs, b0);
      let m;
      if (prev != null && d <= 0.25) m = prev;                              // the dotted pair: the same note again
      else {
        const target = clamp(M.mel + any([0, 0, 1, -1, 2, -2]), 64, 76);
        m = null; for (const pc of c.pcs) { const x = nearest(pc, target, 62, 78); if (m == null || Math.abs(x - target) < Math.abs(m - target)) m = x; }
      }
      note(m, 0.42 + (d >= 2 ? 0.02 : 0), t0 + b0 * beat, d * beat * 1.05, 0.6, 0.6);
      prev = m; M.mel = m;
    }
  }

  // Nocturne: wide left-hand arpeggios, a singing melody with grace notes and the odd cascade
  function nocturne(t0, beat) {
    const segs = barChords();
    for (const s of segs) {
      const at = t0 + s.at * beat;
      if (s.first) pedal(at);
      const c = s.c, b = nearest(c.bass, 38, 31, 45);
      const n1 = above(c.pcs[2], b + 5), n2 = above(c.pcs[1], b + 12), n3 = above(c.pcs[0], n2 + 1), fig = [b, n1, n2, n3, n2, n1];
      for (let i = 0; i < s.len * 3; i++) hold(fig[i % 6], i % 6 === 0 ? 0.34 : 0.24, at + i * beat / 3, 0.5);
    }
    const plans = [[[0, 1.5], [1.5, 0.5], [2, 1], [3, 1]], [[0, 2], [2, 1], [3, 1]], [[0, 1], [1, 1], [2, 2]], [[0, 3], [3, 1]], [[0, 0.5], [0.5, 0.5], [1, 1], [2, 2]]];
    const plan = M.pbar === 3 ? [[0, 2.5]] : any(plans);
    const arch = [2, 3, 1, -3][M.pbar] || 0;
    plan.forEach(([b0, d], j) => {
      const c = chordAt(segs, b0), strong = b0 % 2 === 0;
      let m = step(M.mel, j === 0 && Math.random() < 0.18 ? any([3, 4]) : any([1, -1, 1, 0, -1, 2]) + (j === 0 ? Math.sign(arch) : 0));
      if (strong && !c.pcs.includes(m % 12)) { const u = step(m, 1), dn = step(m, -1); m = c.pcs.includes(u % 12) ? u : c.pcs.includes(dn % 12) ? dn : m; }
      m = clamp(m, 66, 86);
      const at = t0 + b0 * beat;
      if (strong && Math.random() < 0.22) note(step(m, 1), 0.36, at - 0.06, 0.08, 0.6);          // a grace note
      note(m, 0.5 + (strong ? 0.04 : 0) + (M.pbar === 1 ? 0.03 : 0), at, d * beat * 1.1, 0.6, 0.6);
      M.mel = m;
    });
    // the cascade: quick notes tumbling down into the next phrase
    if (M.pbar === 3 && Math.random() < 0.55) {
      const n = 11, start = step(M.mel, 7), at = t0 + 2.6 * beat, span = 1.3 * beat;
      for (let i = 0; i < n; i++) note(step(start, -i), 0.4 - i * 0.008, at + (i / n) * span * (1 + 0.25 * i / n), 0.16, 0.65);
      M.mel = step(start, -(n - 1));
    }
  }

  // Brooding: repeated soft chords whose voices sink a semitone at a time; a held note above sighs and returns
  function broodBar(t0, beat) {
    pedal(t0);
    const v = M.bv;
    const cadence = M.pbar === 3;
    for (let half = 0; half < 2; half++) {
      let voicing = v;
      if (cadence) {
        const c = chord(half === 0 ? "V7" : "i");
        voicing = [nearest(c.bass, v[0], 36, 50), ...c.pcs.slice(1, 4).map((pc, i) => nearest(pc, v[i + 1] || 60, 50, 70))];
        if (half === 1) M.bv = voicing.slice(0, 4);
      } else if (!(M.pbar === 0 && half === 0)) {
        const k = 1 + ((barNo * 2 + half) % 3);                       // which voice sinks
        v[k] -= 1;
        if (Math.random() < 0.18) v[0] -= 1;                            // now and then the bass too
        if (v[0] < 34) v[0] += 12;
        for (let i = 1; i < 4; i++) if (v[i] < 50) v[i] += 12;
      }
      for (let e = 0; e < 4; e++) {
        const at = t0 + (half * 2 + e * 0.5) * beat;
        voicing.slice(1).forEach(m => note(m, 0.24 + (e === 0 ? 0.03 : 0), at, beat * 0.48, 0.5, 0.25));
        if (e === 0) hold(voicing[0], 0.32, at);
      }
    }
    // the melody: a long note, a sigh to its neighbour and back; it steps down every other bar
    if (M.pbar === 0 || M.brMel == null) M.brMel = nearest((M.root + 7) % 12, 71, 66, 76);
    const m = M.brMel;
    note(m, 0.42, t0, beat * 2.4, 0.6);
    if (Math.random() < 0.7) { note(m + 1, 0.4, t0 + 2.5 * beat, beat * 0.5, 0.6); note(m, 0.38, t0 + 3 * beat, beat * 1.1, 0.6); }
    if (M.pbar % 2 === 1) M.brMel = step(m, -1);
  }

  // Presto agitato: rising sixteenths ending in two hammered chords over driving bass octaves; at the worst, the Dies irae
  function presto(t0, beat) {
    const segs = barChords();
    const c = segs[0].c, ev = clamp((M.t - 0.6) / 0.4, 0, 1);          // how evil: 0..1
    pedal(t0);
    const b = nearest(c.bass, 35, 26, 41);
    if (M.dies) {
      // the chant, tolling in bass octaves, a quarter note each, with tremolo chords above
      for (let q = 0; q < 4; q++) {
        const d = DIES[(M.pbar % 2) * 4 + q], m = nearest((M.root + d) % 12, 38, 31, 45);
        note(m, 0.72 + 0.1 * ev, t0 + q * beat, beat * 0.95, 0.5, 0.3); note(m - 12, 0.62, t0 + q * beat, beat * 0.95, 0.5, 0.3);
      }
      const top = c.pcs.map(pc => above(pc, 64)).sort((x, y) => x - y);
      for (let i = 0; i < 16; i++) note(top[i % 2 ? 2 : 0] + (i % 2 ? 0 : 0), 0.42 + 0.1 * ev + (i % 4 === 0 ? 0.06 : 0), t0 + i * beat / 4, beat * 0.22, 0.45, 0.15);
    } else {
      for (let e = 0; e < 8; e++) {                                     // the bass: eighths in octaves
        note(b, 0.5 + 0.12 * ev + (e % 2 === 0 ? 0.05 : 0), t0 + e * beat / 2, beat * 0.42, 0.4, 0.12);
        if (e % 2 === 0) note(b + 12, 0.42 + 0.1 * ev, t0 + e * beat / 2, beat * 0.42, 0.4, 0.12);
      }
      const long = M.pbar % 2 === 1;                                    // every other bar the run climbs further
      const n = long ? 12 : 8;
      let m = above(c.pcs.includes(c.bass) ? c.bass : c.pcs[0], b + 12);
      const run = [];
      for (let i = 0; i < n; i++) { run.push(m); const nextPc = c.pcs[(c.pcs.indexOf(m % 12) + 1) % c.pcs.length]; m = above(nextPc, m + 1); }
      run.forEach((x, i) => note(x, 0.46 + 0.3 * (i / n) + 0.08 * ev, t0 + i * beat / 4, beat * 0.3, 0.45, 0.15));
      // the hammered chords
      const hits = long ? [3] : [2, 3];
      const top = c.pcs.map(pc => above(pc, Math.max(66, run[run.length - 1] - 7))).sort((x, y) => x - y);
      for (const h of hits) {
        const at = t0 + h * beat;
        top.forEach(x => note(x, 0.78 + 0.1 * ev, at, beat * 0.45, 0.5, 0.15));
        note(b, 0.76, at, beat * 0.45, 0.4, 0.15); note(b - 12, 0.7, at, beat * 0.45, 0.4, 0.15);
      }
    }
    // at the edge: a low cluster, a semitone and a tritone grinding against the bass
    if (ev > 0.5 && Math.random() < 0.25 * ev) [0, 1, 6].forEach(x => note(nearest(c.bass, 30, 24, 36) + x, 0.7, t0 + rnd(1, 3) * beat, beat * 1.2, 0.5, 0.4));
  }

  // ------------------------------------------------------------------------------------------ running
  // ------------------------------------------------------------------------------------------ Chopin's own pieces
  // When static/music has them (scripts/chopin_pieces.py), the music is Chopin himself, played from the score with the
  // pedal, a little rubato and the melody brought out. By default it is only the Nocturne in E-flat, Op. 9 No. 2, in
  // variants that follow the game: as written when it is calm; turned to the minor, slower and quieter, when it gets
  // tense; and dark when it is dangerous (minor with the raised seventh, faster, harder, the bass an octave down).
  // A change of mood doesn't restart it: the Nocturne carries on from the next bar line in the new variant. More
  // pieces can be allowed in the Music studio; then a piece written for the mood is preferred, and any other is
  // played in the variant for it. When a piece ends, the next begins (the same one again, if it is the only one).
  const C = { list: null, loading: false, cache: new Map(), piece: null, data: null, t0: 0, idx: 0, mood: null, started: 0, live: [], recent: [], played: [], v: null,
              map: [], fresh: true, done: false, since: 0, savedAt: 0 };
  const TONIC = { nocturne_9_2: 3, raindrop: 1, prelude_7: 9, nocturne_27_2: 1, aeolian_harp: 8 };   // the major-key pieces
  const chopinOn = () => !!(C.list && C.list.some(p => p.id === NOCTURNE));
  const moodOf = st => (st === "presto" ? "danger" : st === "brood" ? "tense" : "calm");
  const instr = () => (AK.INSTR && AK.INSTR[S.musicInstr] ? S.musicInstr : "grand");
  const userTempo = () => clamp((S.musicTempo == null ? 100 : +S.musicTempo) / 100, 0.5, 1.5);
  // Tabula plays one piece: Chopin's Nocturne in E-flat, Op. 9 No. 2, and its variants for the game's mood
  const NOCTURNE = "nocturne_9_2";
  if (!S.musicNocV2) {
    ["musicStyle", "musicVariants", "musicCues", "musicPieces", "musicNocV1"].forEach(k => delete S[k]); S.musicNocV2 = 1;
    try { T.save(); } catch (e) {}
  }
  // the minor and dark variants when the game gets tense or dangerous (on unless turned off in the studio)
  const variantsOn = () => S.musicVariants !== false;
  const allowedIds = () => [NOCTURNE];
  function allowed() {
    const ids = allowedIds(), L = (C.list || []).filter(p => ids.includes(p.id));
    return L.length ? L : (C.list || []).slice(0, 1);
  }
  function loadPieces() {
    if (C.list || C.loading) return;
    C.loading = true;
    fetch("/static/music/pieces.json").then(r => (r.ok ? r.json() : null)).then(j => { C.list = (j && j.pieces) || []; paintChip(); })
      .catch(() => { C.list = []; }).finally(() => { C.loading = false; });
  }
  async function pieceData(id) {
    if (!C.cache.has(id)) C.cache.set(id, fetch(`/static/music/${id}.json`).then(r => (r.ok ? r.json() : null)).catch(() => null));
    return C.cache.get(id);
  }
  // how the Nocturne is played for a mood: as written, in the minor, or dark (harmonic minor, faster, the bass an octave down)
  const KINDS = {
    asis:  mood => ({ mood, kind: "asis",  name: "",      flip: [],         low: false, tempo: 1,    level: 0.36, short: 1,    wave: 0.05 }),
    minor: mood => ({ mood, kind: "minor", name: "minor", flip: [4, 9, 11], low: false, tempo: 0.88, level: 0.33, short: 1,    wave: 0.06 }),
    dark:  mood => ({ mood, kind: "dark",  name: "dark",  flip: [4, 9],     low: true,  tempo: 1.22, level: 0.58, short: 0.72, wave: 0.02, accent: true }),
  };
  const kindFor = mood => (mood === "tense" ? pick("musicTense", "minor", ["asis", "minor", "dark"]) : mood === "danger" ? pick("musicDanger", "dark", ["asis", "minor", "dark"]) : "asis");
  // the speed for a mood: the studio's slider if moved, else the variant's own
  const speedFor = mood => { const k = kindFor(mood), key = mood === "tense" ? "musicTenseSpeed" : mood === "danger" ? "musicDangerSpeed" : null;
    return key && S[key] != null ? num(key, 100, 60, 150) / 100 : KINDS[k]("calm").tempo; };
  function variantFor(p, mood) {
    if (!variantsOn() || mood === "calm") return KINDS.asis(mood);
    const v = KINDS[kindFor(mood)](mood);
    v.tempo = speedFor(mood);
    if (mood === "danger" && v.kind !== "dark") v.level += 0.08;          // louder for danger, whichever variant
    if (mood === "tense" && v.kind === "dark") v.level -= 0.06;
    return v;
  }
  function choosePiece(mood) {
    const pool = allowed();
    if (pool.length === 1) return pool[0];
    const fit = pool.filter(p => p.mood === mood), from = fit.length ? fit : pool;
    const fresh = from.filter(p => !C.played.includes(p.id) && (!C.piece || p.id !== C.piece.id));
    const p = (fresh.length ? fresh : from)[Math.floor(Math.random() * (fresh.length || from.length))];
    C.played.push(p.id); if (C.played.length > Math.max(1, pool.length - 1)) C.played.shift();
    return p;
  }
  function setVariant(v, at, s) {
    // re-anchor the clock so score time s falls at real time at, at the new speed
    C.v = v;
    C.rate = 1 / ((C.jit || 1) * v.tempo * userTempo());
    const d = C.data, bl = d.bars.length > 2 ? (d.bars[d.bars.length - 1] - d.bars[0]) / (d.bars.length - 1) : 2.5;
    C.wave = { a: v.wave * num("musicRubato", 100, 0, 200) / 100, P: Math.max(4, Math.min(16, bl * 4)) };
    C.t0 = at - C.rate * warp(s);
    C.level = v.level;
    // a piece thick with notes (the Aeolian Harp's arpeggios) is played lighter, so a calm piece stays calm
    const density = d.notes.length / Math.max(1, d.len);
    if (v.mood !== "danger") C.level -= 0.05 * clamp(Math.log2(density / 6), 0, 2);
    C.mood = v.mood;
    paintChip();
  }
  const warp = sc => { const w = C.wave || { a: 0, P: 8 }; return sc + w.a * w.P / (2 * Math.PI) * (1 - Math.cos(2 * Math.PI * sc / w.P)); };
  const tOf = sc => C.t0 + C.rate * warp(sc);
  async function startPiece(mood, at) {
    const p = choosePiece(mood); if (!p) return;
    C.piece = p; C.data = null; C.idx = 0; C.started = at; C.pending = null; C.glide = null; C.mood = mood; C.jit = rnd(0.98, 1.02);
    const d = await pieceData(p.id);
    if (!d || C.piece !== p) return;
    C.data = d;
    // where it starts: the beginning, where it was left last time, or a bar chosen at random
    let s0 = 0;
    const from = C.fresh ? pick("musicStart", "begin", ["begin", "resume", "random"]) : "begin";
    C.fresh = false;
    const bars = d.bars.filter(b => b < d.len - 20);
    if (from === "resume" && +S.musicPos > 0 && +S.musicPos < d.len - 8) s0 = bars.filter(b => b <= +S.musicPos + 0.01).pop() || 0;
    if (from === "random" && bars.length) s0 = bars[Math.floor(Math.random() * bars.length)];
    C.idx = d.notes.findIndex(n => n[0] >= s0 - 1e-3); if (C.idx < 0) C.idx = 0;
    setVariant(variantFor(p, mood), Math.max(at, ctx().currentTime + 0.2), s0);
  }
  // where the music is now, in the score (saved, so it can carry on from there next time)
  function scoreNow() {
    if (!C.data || !C.map.length) return 0;
    const now = ctx().currentTime; let s = 0;
    for (const [t, st] of C.map) if (t <= now) s = st;
    return s;
  }
  function savePos() { if (C.data && C.piece && C.piece.id === NOCTURNE) { S.musicPos = Math.round(scoreNow() * 100) / 100; T.save(); } }
  // a score note as a variant plays it: the mode turned to the minor, the bass dropped an octave
  function mapNote(m0, v) {
    const tonic = TONIC[C.piece.id];
    let m = m0;
    if (tonic != null && v.flip.length && v.flip.includes(((m - tonic) % 12 + 12) % 12)) m -= 1;
    if (v.low && m < 55 && m - 12 >= 21) m -= 12;
    return m;
  }
  // the way from one variant to the next: speed, loudness and touch move over two bars, not at once
  const lerp = (a, b, f) => a + (b - a) * f;
  const mixV = (a, b, f) => ({ ...b, tempo: lerp(a.tempo, b.tempo, f), level: lerp(a.level, b.level, f), short: lerp(a.short, b.short, f),
                               wave: lerp(a.wave, b.wave, f), accent: !!b.accent && f >= 0.5 });
  // notes still ringing that the new mode would change are let go gently, so major and minor never clash
  function dampClashes(to, at) {
    C.live.forEach(h => { if (h.m0 != null && mapNote(h.m0, to) !== h.mv) h.release(at + 0.03, 0.55); });
  }
  function letGo(at, secs = 1.6) { C.live.forEach(h => h.release(at, secs)); C.live = []; }
  function moodWanted() { return ["calm", "tense", "danger"].includes(S.musicMood) ? S.musicMood : moodOf(wantStyle()); }
  const REACT = { quick: 4, normal: 10, patient: 25 };
  const TUNING = { "440": 0, "432": -31.77, "415": -101.2 };          // A = 440 (today), 432, 415 (Baroque pitch)
  function chopinLoop() {
    const now = ctx().currentTime;
    if (C.done) return;
    // the sleep timer: after so many minutes the music fades out and rests
    const sleep = num("musicSleep", 0, 0, 120);
    if (sleep && C.since && now - C.since > sleep * 60) { C.done = true; savePos(); stopMusic(8, true); T.toast && T.toast("The music has gone to sleep. Switch it on again in the Music panel.", 3200); return; }
    if (now - C.savedAt > 5) { C.savedAt = now; savePos(); }
    // follow the game as the composed music does
    const k = 1 - Math.exp(-0.1 / 6);
    M.t += (M.tTarget - M.t) * k; M.v += (M.vTarget - M.v) * k;
    M.dark = Math.max(0, M.dark - 0.0025); M.swing = Math.max(0, M.swing - 0.005);
    const want = moodWanted();
    M.style = { calm: "nocturne", tense: "brood", danger: "presto" }[want];
    if (!C.piece) { startPiece(want, now + 0.3); return; }
    if (!C.data) return;
    const N = C.data.notes;
    // the mood has changed (for long enough, or a jump from calm to danger)
    const order = ["calm", "tense", "danger"], jump = Math.abs(order.indexOf(want) - order.indexOf(C.mood)) >= 2;
    const target = C.pending ? C.pending.mood : C.mood;
    const fixed = !variantsOn() && allowed().length === 1;
    if (fixed) { C.mood = want; if (C.pending) C.pending = null; }
    else if (want !== target && (now - C.started > REACT[pick("musicReact", "normal", Object.keys(REACT))] || jump)) {
      const pool = allowed(), stay = pool.length === 1 || !pool.some(p => p.mood === want && p.id !== C.piece.id) || C.piece.mood === want;
      const next = C.idx < N.length ? N[C.idx][0] : C.data.len;
      const bar = C.data.bars.find(b => b > next + 0.01);
      if (stay && bar != null) { C.pending = { mood: want, at: bar }; C.started = now; }         // the same piece, from the next bar, in the new variant
      else if (!C.switching) {                                                                       // another piece, from its start
        const tb = C.data.bars.map(tOf).find(b => b > now + 0.05) || now + 0.3;
        C.switching = true;
        setTimeout(() => { C.switching = false; if (!running) return; C.data = null; C.piece = null; letGo(ctx().currentTime, 1.4); startPiece(want, ctx().currentTime + 0.9); }, Math.max(0, (tb - now) * 1000));
      }
    } else if (C.pending && !C.pending.force && want === C.mood) C.pending = null;
    // the piece has ended: the next (or the same again) after a breath
    if (C.idx >= N.length) {
      const end = pick("musicEnd", "loop", ["loop", "pause", "stop"]);
      if (end === "stop") { if (now > tOf(C.data.len) + 4) { C.done = true; S.musicPos = 0; T.save(); stopMusic(2, true); } return; }
      if (now > tOf(C.data.len) + (end === "pause" ? 15 : 2.5)) { C.piece = null; C.data = null; S.musicPos = 0; }
      return;
    }
    // schedule the next second of notes
    const V = C.v;
    while (C.idx < N.length && tOf(N[C.idx][0]) < now + 1.0) {
      const [st, len, m0, v] = N[C.idx];
      if (C.pending && st >= C.pending.at - 1e-3) {
        // the change, at a bar line: the harmony turns here, the rest follows over two bars
        const at = tOf(C.pending.at), from = C.v, to = variantFor(C.piece, C.pending.mood);
        const d = C.data, bl = d.bars.length > 2 ? (d.bars[d.bars.length - 1] - d.bars[0]) / (d.bars.length - 1) : 2.5;
        C.pending = null;
        dampClashes(to, at);
        const bars = num("musicGlide", 2, 0, 4);
        if (bars > 0) { C.glide = { from, to, s0: st, s1: st + bars * bl, step: bl / 4, next: st + bl / 4 }; setVariant(mixV(from, to, 0), at, st); }
        else { C.glide = null; setVariant(to, at, st); }
        continue;
      }
      if (C.glide && st >= C.glide.next - 1e-3) {
        const g = C.glide, f = clamp((st - g.s0) / (g.s1 - g.s0), 0, 1);
        setVariant(mixV(g.from, g.to, f), tOf(st), st);
        g.next = st + g.step; if (f >= 1) C.glide = null;
      }
      const m = mapNote(m0, C.v);
      // the melody: the top note of what starts together is brought out
      let top = true;
      for (let j = C.idx - 3; j <= C.idx + 3; j++) if (j >= 0 && j < N.length && j !== C.idx && Math.abs(N[j][0] - st) < 0.03 && N[j][2] > m0) top = false;
      const z = clamp((v - (C.data.vmed || 80)) / (C.data.vspread || 12), -2, 2);
      // phrases swell towards their middle and fall back (with the rubato), the melody sings, the bass stays under it
      const w = C.wave;
      const dyn = num("musicDyn", 100, 0, 200) / 100, mel = num("musicMelody", 100, 0, 200) / 100, hands = num("musicHands", 0, -50, 50) / 50;
      const swell = 0.04 * dyn * Math.sin(Math.PI * ((st % w.P) / w.P));
      const onBar = C.v.accent && C.data.bars.some(b => Math.abs(b - st) < 0.02);
      const ba = bassAmt(), low = m0 < 52;
      const vel = clamp(C.level + 0.1 * z * dyn + swell + (top && m0 >= 60 ? 0.06 * mel : 0) + (low ? 0.07 * ba - 0.02 : 0) + (onBar ? 0.12 : 0) + (m0 < 60 ? -0.08 : 0.08) * hands, 0.08, 0.98);
      const hum = num("musicHuman", 100, 0, 300) / 100, wid = num("musicWidth", 100, 0, 150) / 100;
      const pm = clamp(m + shift(), 21, 108), at = tOf(st) + rnd(-0.006, 0.008) * hum;
      const dur = Math.max(0.05, (tOf(st + len) - tOf(st)) * C.v.short * num("musicPedal", 100, 30, 150) / 100);
      const pan = clamp((pm - 64) / 60, -0.45, 0.45) * wid, detune = TUNING[pick("musicTune", "440", Object.keys(TUNING))];
      const h = AK.piano(pm, vel + rnd(-0.02, 0.02) * hum, at, { dur, rel: 0.35, verb: 0.5, instr: instr(), pan, detune });
      C.map.push([at, st]); if (C.map.length > 80) C.map = C.map.slice(-40);
      if (h) { h.m0 = m0; h.mv = m; C.live.push(h); C.recent.push([tOf(st), pm]); }
      // the lowest note of a bass chord, doubled an octave down: depth under the left hand
      let lowest = low;
      if (low) for (let j = C.idx - 3; j <= C.idx + 3; j++) if (j >= 0 && j < N.length && j !== C.idx && Math.abs(N[j][0] - st) < 0.03 && N[j][2] < m0) lowest = false;
      if (lowest && S.musicDouble !== false && pm - 12 >= 21) { const d2 = AK.piano(pm - 12, clamp(vel * (0.45 + 0.35 * ba), 0.1, 0.9), at + 0.004, { dur, rel: 0.4, verb: 0.35, instr: instr(), pan: pan * 0.6, detune }); if (d2) { d2.m0 = m0; d2.mv = m; C.live.push(d2); } }
      C.idx++;
    }
    if (C.live.length > 400) C.live = C.live.slice(-200);
    if (C.recent.length > 60) C.recent = C.recent.slice(-40);
  }
  // the notes sounding lately (for a cue in the piece's key)
  function recentPcs() {
    const now = ctx().currentTime, n = new Array(12).fill(0);
    C.recent.filter(([t]) => t > now - 2.5 && t <= now + 0.1).forEach(([, m]) => n[m % 12]++);
    return n.map((c, pc) => [c, pc]).filter(x => x[0] > 0).sort((a, b) => b[0] - a[0]).slice(0, 3).map(x => x[1]);
  }

  function loop() {
    if (!running || !ctx()) return;
    if (!AK.pianoReady(instr())) { AK.loadPiano(instr()); return; }
    if (chopinOn() && !M.over) { chopinLoop(); return; }
    if (C.list === null || C.loading) { loadPieces(); return; }   // the Nocturne is on its way: nothing else first
    const now = ctx().currentTime;
    if (nextBar < now + 0.05) nextBar = now + 0.15;
    while (nextBar < now + 0.7) {
      if (M.over) { nextBar = now + 0.7; break; }
      nextBar += writeBar(nextBar);
    }
  }
  async function startMusic() {
    const c = AK.ensure(); if (!c) return;
    if (c.state === "suspended") { try { await c.resume(); } catch (e) { return; } }
    if (c.state !== "running") return;          // the browser wants a click first: the next one starts it
    if (running) return;
    await AK.loadPiano(instr());
    loadPieces();
    running = true;
    M.over = null; M.phrase = []; M.pbar = 4;
    nextBar = c.currentTime + 0.3;
    C.done = false; C.fresh = true; C.since = c.currentTime; C.map = [];
    const fade = num("musicFade", 1, 0, 10), g = AK.bus("music").gain;
    g.cancelScheduledValues(c.currentTime); g.setValueAtTime(fade > 0.1 ? 0.0001 : vol() * 0.9, c.currentTime);
    if (fade > 0.1) g.linearRampToValueAtTime(vol() * 0.9, c.currentTime + 0.3 + fade);
    tone(); AK.setRoom(S.musicRoom || "hall", S.musicVerb == null ? 0.5 : S.musicVerb / 100);
    clearInterval(schedT); schedT = setInterval(loop, 100);
    listen();
    paintChip();
  }
  function stopMusic(fade = 1.2, keepDone = false) {
    if (!running) { paintChip(); return; }
    if (!keepDone) savePos();
    running = false;
    clearInterval(schedT);
    const c = ctx();
    if (c) { AK.bus("music").gain.setTargetAtTime(0, c.currentTime, fade / 3); pedal(c.currentTime); letGo(c.currentTime, fade); }
    C.piece = null; C.data = null;
    paintChip();
  }
  function cue(cls) {
    if (!running || !ctx()) return;
    const t0 = ctx().currentTime + 0.05;
    const c = chord(M.mode === "major" ? "I" : "i");
    if (cls === "blunder" || cls === "mistake") {
      // a low crash: a diminished seventh hammered in the bass, and darker music for a while
      const size = cls === "blunder" ? 1 : 0.65, b = nearest(M.root + 11, 33, 28, 40);
      [0, 3, 6, 9, 12].forEach((x, i) => note(b + x, 0.62 + 0.3 * size - i * 0.03, t0 + i * 0.012, 3.5, 0.6, 1));
      note(b - 12, 0.6 + 0.3 * size, t0, 3.5, 0.6, 1);
      M.dark = Math.min(1, M.dark + 0.6 * size); M.swing = Math.min(1, M.swing + 0.5 * size);
    } else if (cls === "brilliant" || cls === "great") {
      // a sweep up the keyboard through the chord (in Chopin's piece: through the notes sounding now)
      if (chopinOn()) { const pcs = recentPcs(); if (pcs.length >= 2) c.pcs = pcs.length === 2 ? [...pcs, pcs[0]] : pcs; }
      let m = above(c.pcs[0], 52); const n = cls === "brilliant" ? 14 : 8;
      for (let i = 0; i < n; i++) { note(m, 0.38 + i * 0.012, t0 + i * 0.055, 2.5, 0.75, 1); m = above(c.pcs[(c.pcs.indexOf(m % 12) + 1) % 3], m + 1); }
    }
  }
  function ending(info) {
    if (!running || !cuesOn() || !info || !ctx()) return;
    const st = T.state(), me = st.meta && st.meta.human ? st.meta.human : null;
    const res = info.result;
    const t0 = ctx().currentTime + 0.5;
    M.over = res;
    pedal(ctx().currentTime + 0.2);
    letGo(ctx().currentTime + 0.1, 1.2); C.piece = null; C.data = null;
    const won = me ? (res === "1-0" && me === "w") || (res === "0-1" && me === "b") : res === "1-0";
    const r = M.root, n = (x, around) => nearest(r + x, around, 21, 108);
    const roll = (xs, at, vel, dur) => xs.forEach((m, i) => note(m, vel - i * 0.012, at + i * 0.035, dur, 0.7, 1.2));
    if (res === "1/2-1/2") {
      roll([n(0, 37), n(7, 44), n(5, 53), n(7, 56), n(2, 62)], t0, 0.42, 3);
      roll([n(0, 37), n(7, 44), n(7, 56), n(0, 61), n(7, 68)], t0 + 2.4, 0.38, 7);
    } else if (won) {
      roll([n(7, 43), n(11, 47), n(2, 50), n(5, 53), n(11, 59), n(2, 62)], t0, 0.6, 1.8);                  // V7
      roll([n(0, 25), n(0, 37), n(7, 44), n(4, 52), n(0, 61), n(4, 64), n(7, 68), n(0, 73)], t0 + 1.4, 0.72, 7);   // a bright major chord
      for (let i = 0; i < 8; i++) note(n([0, 4, 7][i % 3], 76 + 4 * i), 0.4, t0 + 2.2 + i * 0.09, 4, 0.8, 1.5);
    } else {
      // a funeral march's tolling: the minor chord low down, in its dotted rhythm, then the end
      const ch = [n(0, 34), n(7, 41), n(0, 46), n(3, 49)], beat = 1.15;
      [[0, 1], [1, 0.75], [1.75, 0.25], [2, 2]].forEach(([b0, d]) => ch.forEach(m => note(m, 0.48, t0 + b0 * beat, d * beat * 1.05, 0.6, 0.6)));
      roll([n(5, 41), n(8, 44), n(0, 48), n(5, 53)], t0 + 4.3 * beat, 0.42, 3);                             // iv
      roll([n(0, 25), n(0, 37), n(7, 44), n(3, 51), n(0, 56)], t0 + 6.4 * beat, 0.4, 8);                     // i
    }
    setTimeout(() => { if (M.over === res) { M.over = null; M.pbar = 4; } }, 14000);
  }

  // ------------------------------------------------------------------------------------------ listening to the game
  const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  function persp() {
    const st = T.state();
    return st.mode === "play" && st.meta && st.meta.human ? st.meta.human : st.orient || "w";
  }
  // what the board itself says: a check, pieces under attack, the material, a short clock
  function boardRead() {
    const st = T.state(), fen = T.fenAt(T.livePly()), me = persp();
    let g; try { g = new Chess(fen); } catch (e) { return { t: 0.15, v: 0 }; }
    let t = 0.12, mat = 0;
    g.board().forEach(row => row.forEach(p => { if (p) mat += (p.color === me ? 1 : -1) * VAL[p.type]; }));
    if (g.in_check ? g.in_check() : g.inCheck()) t += 0.28;
    // attacked pieces of the side to move: the captures on offer for the other side
    let threatened = 0;
    try {
      const flip = fen.split(" "); flip[1] = flip[1] === "w" ? "b" : "w"; flip[3] = "-";
      const g2 = new Chess(flip.join(" "));
      const seen = new Set();
      for (const m of g2.moves({ verbose: true })) if (m.captured && !seen.has(m.to)) { seen.add(m.to); threatened += VAL[m.captured] || 0; }
    } catch (e) { /* an illegal flipped position: skip */ }
    const caps = g.moves({ verbose: true }).filter(m => m.captured).reduce((s, m) => s + (VAL[m.captured] || 0), 0);
    t += clamp((threatened + caps * 0.5) / 22, 0, 0.32);
    const clk = document.querySelector("#playerBottom .clock.low:not([hidden])");
    if (clk) t += 0.25;
    if (st.over) t = 0.1;
    return { t: clamp(t, 0, 1), v: Math.tanh(mat / 5) * 0.85 };
  }
  function update() {
    const b0 = boardRead();
    let t = b0.t, v = b0.v;
    const p = T.pressureNow;
    if (p && p.me) {
      let pr = Math.max(p.me.pressure, p.them ? p.them.pressure * 0.85 : 0) / 100;
      if (p.me.kind === "spread") pr *= 0.4;          // "Maia only": how split players are is a weak sign of danger
      t = clamp(0.62 * pr + 0.38 * b0.t + 0.06, 0, 1);
      if (p.me.win != null) {
        const w = p.turn === persp() ? p.me.win : 100 - p.me.win;
        if (M.lastWin != null) M.swing = Math.max(M.swing, clamp(Math.abs(w - M.lastWin) / 30, 0, 1));
        M.lastWin = w;
        v = clamp((w - 50) / 38, -1, 1);
      }
    }
    M.tTarget = clamp(t + M.swing * 0.35, 0, 1); M.vTarget = v;
  }
  const cued = new Set();
  function cues() {
    if (!running || !cuesOn()) return;
    const st = T.state(), ply = T.livePly();
    if (ply < 1 || !T.clsOf) return;
    const c = T.clsOf(ply - 1);
    if (!c || !c.cls) return;
    const k = T.rated ? T.rated.keyAt(st, ply) + "|" + c.cls : ply + c.cls;
    if (cued.has(k)) return;
    cued.add(k); if (cued.size > 500) cued.clear();
    cue(c.cls);
  }
  let listening = false;
  function listen() {
    if (listening) return;
    listening = true;
    T.on("pressure", () => { if (running) update(); });
    T.on("render", () => { if (running) { update(); cues(); } });
    T.on("move", () => { if (running) setTimeout(() => { update(); cues(); }, 60); });
    T.on("review", () => running && cues());
    T.on("gameover", ending);
    T.on("game", () => { M.over = null; M.lastWin = null; M.dark = 0; });
    update();
  }

  // ------------------------------------------------------------------------------------------ the chip
  const anchor = $("#powerChip") || $("#enginePill");
  const chip = document.createElement("button");
  chip.className = "mz-chip"; chip.id = "musicChip"; chip.type = "button";
  chip.setAttribute("aria-haspopup", "dialog"); chip.setAttribute("aria-expanded", "false");
  chip.title = "Mood music";
  chip.innerHTML = `<span class="mz-eq" aria-hidden="true"><i></i><i></i><i></i></span><span class="mz-label">Music</span>`;
  if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(chip, anchor.nextSibling);
  const pop = document.createElement("div");
  pop.className = "mz-pop"; pop.id = "musicPop"; pop.hidden = true;
  pop.setAttribute("role", "dialog"); pop.setAttribute("aria-label", "Mood music");
  document.body.appendChild(pop);

  const shortTitle = p => (p.title.match(/\(([^)]+)\)/) || [])[1] || p.title.replace(/ in [A-G][♭♯]? (major|minor)/, "").replace(/, Op\. \d+ No\. (\d+)$/, " No. $1");
  const moodWord = () => {
    if (!running) return C.done && on() ? "Music (resting)" : "Music";
    if (M.over) return "Finale";
    if (chopinOn()) return C.piece ? `Chopin: ${shortTitle(C.piece)}${C.v && C.v.name ? `, ${C.v.name}` : ""}` : "Chopin";
    return { moonlight: "Moonlight", nocturne: "Nocturne", brood: "Brooding", presto: M.dies ? "Dies irae" : "Presto agitato" }[M.style] || "Music";
  };
  let lastWord = "";
  function paintChip() {
    const w = moodWord();
    chip.classList.toggle("on", running);
    chip.setAttribute("aria-pressed", String(running));
    if (w !== lastWord) { lastWord = w; chip.querySelector(".mz-label").textContent = w; }
    chip.style.setProperty("--mz-speed", `${(60 / (M.bpm || 60)).toFixed(2)}s`);
    if (!pop.hidden) paintPop();
  }
  const pitchText = v => (v === 0 ? "as written" : v === -12 ? "an octave down" : `${-v} down`);
  const INSTRUMENTS = [["grand", "Concert grand", "Bright and full, the default"], ["felt", "Felt piano", "Soft, close and warm"], ["ep", "Electric piano", "A mellow bell-like tine"],
                       ["harp", "Harp", "Plucked strings, airy"], ["box", "Music box", "A small steel comb, delicate"]];
  const MOODS = [["follow", "Follow the game"], ["calm", "Always calm"], ["tense", "Always tense"], ["danger", "Always dangerous"]];
  const ROOMS = [["dry", "Dry"], ["room", "Room"], ["hall", "Hall"], ["cathedral", "Cathedral"]];
  const VARIANT_TEXT = { minor: "in the minor", dark: "dark variant", slower: "slower", agitated: "agitated", gentle: "gently" };
  const seg = (mz, cur, opts, label) => `<div class="mz-seg" role="group" aria-label="${esc(label)}">${opts.map(([v, l]) =>
    `<button data-mz="${mz}" data-v="${v}" class="${cur === v ? "on" : ""}" aria-pressed="${cur === v}">${esc(l)}</button>`).join("")}</div>`;
  const slider = (mz, label, min, max, val, text) => `<label class="mz-vol"><span>${label}</span><input type="range" min="${min}" max="${max}" step="1" value="${val}" data-mz="${mz}" aria-label="${esc(label)}"><output>${esc(text)}</output></label>`;
  function nowLine() {
    if (running && chopinOn()) return `<p class="mz-now"><span>Now</span> ${C.piece ? `${esc(C.piece.title)}${C.v && C.v.name ? ` (${esc(VARIANT_TEXT[C.v.name] || C.v.name)})` : ""}<br><small>${esc(C.piece.source)}, ${esc(C.piece.licence)}</small>` : "Choosing a piece…"}</p>`;
    if (running) return `<p class="mz-now"><span>Now</span> ${esc(moodWord())}, ${PC[M.root]} ${MODE_NAME[M.mode]}, ${Math.round(M.bpm)} beats a minute</p>`;
    return on() ? `<p class="mz-now">Click anywhere on the page to let the browser play it.</p>` : "";
  }
  function lede() {
    if (C.list && !chopinOn()) return `<p class="mz-lede">Classical piano in the manner of Beethoven and Chopin, written as you play (the Nocturne's note file is missing).</p>`;
    return variantsOn()
      ? `<p class="mz-lede">Chopin's Nocturne in E♭, Op. 9 No. 2. As written while the game is calm; when it gets tense it turns to the minor, and when it is dangerous it goes dark (minor, faster, the bass lower and heavier). It changes at a bar line and carries on from the same place, easing into the new speed over two bars.</p>`
      : `<p class="mz-lede">Chopin's Nocturne in E♭, Op. 9 No. 2, played as he wrote it from start to finish, and again from the start, whatever happens in the game.</p>`;
  }
  function paintPop() {
    const html = `<div class="mz-row"><b>Music</b><button class="mz-switch${on() ? " on" : ""}" role="switch" aria-checked="${on()}" data-mz="toggle"><i></i></button></div>` +
      lede() + slider("vol", "Volume", 0, 100, Math.round(vol() * 100), String(Math.round(vol() * 100))) + nowLine() +
      `<button class="btn mz-studio" data-mz="studio">Open the Music studio</button>`;
    if (pop._h !== html) { pop._h = html; pop.innerHTML = html; }
  }
  function place() {
    const r = chip.getBoundingClientRect();
    pop.style.top = `${Math.round(r.bottom + 8)}px`;
    pop.style.left = `${Math.round(Math.max(8, Math.min(innerWidth - 330, r.left + r.width / 2 - 160)))}px`;
  }
  chip.onclick = e => {
    e.stopPropagation();
    if (pop.hidden) { pop.hidden = false; chip.setAttribute("aria-expanded", "true"); place(); paintPop(); }
    else { pop.hidden = true; chip.setAttribute("aria-expanded", "false"); }
  };
  document.addEventListener("pointerdown", e => { if (!pop.hidden && !pop.contains(e.target) && e.target !== chip && !chip.contains(e.target)) { pop.hidden = true; chip.setAttribute("aria-expanded", "false"); } });
  // ------------------------------------------------------------------------------------------ the Music studio
  const studio = T.makeSheet("musicStudio", "Music studio", "wide mz-studio-sheet");
  // every setting the studio keeps (the volume stays as it is when a preset is chosen)
  const KEYS = ["musicInstr", "musicMood", "musicVariants", "musicCues", "musicTempo", "musicPitch", "musicBass", "musicRoom", "musicVerb",
    "musicRubato", "musicPedal", "musicMelody", "musicDyn", "musicHuman", "musicHands", "musicDouble", "musicWidth", "musicTune", "musicBright",
    "musicTense", "musicDanger", "musicTenseSpeed", "musicDangerSpeed", "musicReact", "musicGlide", "musicStart", "musicEnd", "musicFade", "musicSleep"];
  const PRESETS = [
    ["concert", "Concert", "The concert grand in a hall, as it comes", {}],
    ["night", "Late night", "Felt piano, close and soft, slower and freer",
      { musicInstr: "felt", musicRoom: "room", musicVerb: 35, musicTempo: 85, musicRubato: 140, musicDyn: 70, musicBright: -40, musicPedal: 115, musicFade: 4 }],
    ["haunted", "Haunted", "An octave down in a cathedral; it turns dark at the first sign of trouble",
      { musicPitch: -12, musicRoom: "cathedral", musicVerb: 75, musicTempo: 80, musicBright: -60, musicBass: 85, musicTense: "dark", musicDanger: "dark", musicReact: "quick", musicGlide: 1 }],
    ["dream", "Dream", "A harp far away, every note left to ring",
      { musicInstr: "harp", musicRoom: "cathedral", musicVerb: 80, musicPitch: 0, musicRubato: 160, musicPedal: 140, musicWidth: 140, musicBass: 30, musicGlide: 4 }],
    ["lullaby", "Lullaby", "A music box, as written, never dark",
      { musicInstr: "box", musicRoom: "room", musicVerb: 40, musicPitch: 0, musicTempo: 90, musicVariants: false, musicBass: 20, musicDouble: false }],
    ["baroque", "Old tuning", "A = 415 like a period instrument, dry and clear",
      { musicTune: "415", musicRoom: "room", musicVerb: 25, musicPitch: 0, musicBass: 35, musicBright: 25, musicRubato: 70, musicPedal: 80 }],
  ];
  const sameAs = vals => KEYS.every(k => (vals[k] == null ? S[k] == null : String(S[k]) === String(vals[k])));
  const KIND_OPTS = [["asis", "As written"], ["minor", "Minor"], ["dark", "Dark"]];
  const pct = v => `${Math.round(v)}%`;
  const handsText = v => (+v === 0 ? "even" : +v > 0 ? `melody +${v}` : `bass +${-v}`);
  const brightText = v => (+v === 0 ? "as recorded" : +v > 0 ? `brighter ${v}` : `darker ${-v}`);
  const sleepText = v => (+v === 0 ? "never" : `${v} min`);
  function paintStudio() {
    if (studio.wrap.hidden) return;
    const mine = Array.isArray(S.musicPresets) ? S.musicPresets : [];
    const preset = ([id, name, desc, vals]) => `<button data-mz="preset" data-v="${id}" class="${sameAs(vals) ? "on" : ""}" aria-pressed="${sameAs(vals)}"><b>${name}</b><span>${desc}</span></button>`;
    const ts = S.musicTenseSpeed != null ? num("musicTenseSpeed", 100, 60, 150) : Math.round(speedFor("tense") * 100);
    const ds = S.musicDangerSpeed != null ? num("musicDangerSpeed", 100, 60, 150) : Math.round(speedFor("danger") * 100);
    const html = `<div class="ms-grid">` +
      // presets
      `<section class="ms-card ms-wide"><h3>Presets</h3><div class="ms-instr ms-presets">${PRESETS.map(preset).join("")}</div>` +
      `<h4>Your presets</h4>` +
      (mine.length ? `<div class="ms-mine">${mine.map((p, i) => `<span class="ms-chipbtn${sameAs(p.vals) ? " on" : ""}"><button data-mz="mine" data-v="${i}">${esc(p.name)}</button><button data-mz="unmine" data-v="${i}" aria-label="Delete ${esc(p.name)}">×</button></span>`).join("")}</div>` : `<p class="ms-help">None yet. Set the studio how you like it and save it here.</p>`) +
      `<div class="ms-save"><input type="text" maxlength="24" placeholder="Name this sound" data-mz="pname" aria-label="Preset name"><button class="btn" data-mz="psave">Save as a preset</button></div></section>` +
      // the piece
      `<section class="ms-card"><h3>The Nocturne</h3>` + lede() + `<div class="ms-nowslot">${nowLine()}</div>` + `</section>` +
      `<section class="ms-card"><h3>Instrument</h3><div class="ms-instr">${INSTRUMENTS.map(([v, l, d]) => `<button data-mz="instr" data-v="${v}" class="${instr() === v ? "on" : ""}" aria-pressed="${instr() === v}"><b>${l}</b><span>${d}</span></button>`).join("")}</div></section>` +
      // the game
      `<section class="ms-card"><h3>With the game</h3>` +
      `<label class="mz-check"><input type="checkbox" data-mz="variants"${variantsOn() ? " checked" : ""}> Change with the game</label>` +
      (variantsOn()
        ? seg("mood", ["calm", "tense", "danger"].includes(S.musicMood) ? S.musicMood : "follow", MOODS, "Mood") +
          `<h4>When it gets tense</h4>` + seg("tense", kindFor("tense"), KIND_OPTS, "When it gets tense") + slider("tspeed", "Speed", 60, 150, ts, pct(ts)) +
          `<h4>When it is dangerous</h4>` + seg("danger", kindFor("danger"), KIND_OPTS, "When it is dangerous") + slider("dspeed", "Speed", 60, 150, ds, pct(ds)) +
          `<h4>How quickly it changes</h4>` + seg("react", pick("musicReact", "normal", Object.keys(REACT)), [["quick", "Quickly"], ["normal", "After a while"], ["patient", "Only if it lasts"]], "How quickly it changes") +
          `<h4>The change</h4>` + seg("glide", String(num("musicGlide", 2, 0, 4)), [["0", "At once"], ["1", "Over a bar"], ["2", "Over 2 bars"], ["4", "Over 4 bars"]], "The change") +
          `<p class="ms-help">Minor: the major chords turned minor. Dark: harmonic minor, the bass an octave down and accented. The change always comes at a bar line, from the same place in the piece.</p>`
        : `<p class="ms-help">Off: the Nocturne is always played as written.</p>`) + `</section>` +
      // how it is played
      `<section class="ms-card"><h3>How it's played</h3>` +
      slider("tempo", "Tempo", 50, 150, Math.round(userTempo() * 100), `${Math.round(userTempo() * 100)}%`) +
      slider("rubato", "Rubato", 0, 200, num("musicRubato", 100, 0, 200), pct(num("musicRubato", 100, 0, 200))) +
      slider("pedal", "Pedal", 30, 150, num("musicPedal", 100, 30, 150), pct(num("musicPedal", 100, 30, 150))) +
      slider("melody", "Melody", 0, 200, num("musicMelody", 100, 0, 200), pct(num("musicMelody", 100, 0, 200))) +
      slider("dyn", "Dynamics", 0, 200, num("musicDyn", 100, 0, 200), pct(num("musicDyn", 100, 0, 200))) +
      slider("hands", "Hands", -50, 50, num("musicHands", 0, -50, 50), handsText(num("musicHands", 0, -50, 50))) +
      slider("human", "Human touch", 0, 300, num("musicHuman", 100, 0, 300), pct(num("musicHuman", 100, 0, 300))) +
      `<label class="mz-check"><input type="checkbox" data-mz="double"${S.musicDouble !== false ? " checked" : ""}> Double the bass an octave down</label>` +
      `<p class="ms-help">Rubato: how freely the time breathes. Pedal: how long notes ring. Melody: how much the tune sings out over the accompaniment. Dynamics: from even to very expressive. Human touch: how loose the timing and touch are.</p></section>` +
      // the sound
      `<section class="ms-card"><h3>Sound</h3>` + slider("vol", "Volume", 0, 100, Math.round(vol() * 100), String(Math.round(vol() * 100))) +
      slider("pitch", "Pitch", -12, 0, shift(), pitchText(shift())) + slider("bass", "Bass", 0, 100, Math.round(bassAmt() * 100), String(Math.round(bassAmt() * 100))) +
      slider("bright", "Brightness", -100, 100, bright(), brightText(bright())) +
      slider("width", "Width", 0, 150, num("musicWidth", 100, 0, 150), pct(num("musicWidth", 100, 0, 150))) +
      `<h4>Tuning</h4>` + seg("tune", pick("musicTune", "440", Object.keys(TUNING)), [["440", "A = 440"], ["432", "A = 432"], ["415", "A = 415"]], "Tuning") +
      `<h4>Room</h4>` + seg("room", S.musicRoom || "hall", ROOMS, "Room") + slider("verb", "Echo", 0, 100, S.musicVerb == null ? 50 : +S.musicVerb, String(S.musicVerb == null ? 50 : +S.musicVerb)) +
      `</section>` +
      // playing it
      `<section class="ms-card"><h3>Playing it</h3>` +
      `<h4>Starts from</h4>` + seg("start", pick("musicStart", "begin", ["begin", "resume", "random"]), [["begin", "The beginning"], ["resume", "Where it stopped"], ["random", "Anywhere"]], "Starts from") +
      `<h4>At the end</h4>` + seg("end", pick("musicEnd", "loop", ["loop", "pause", "stop"]), [["loop", "Again"], ["pause", "A pause, then again"], ["stop", "Stop"]], "At the end") +
      slider("fade", "Fade in", 0, 10, num("musicFade", 1, 0, 10), `${num("musicFade", 1, 0, 10)} s`) +
      slider("sleep", "Sleep after", 0, 120, num("musicSleep", 0, 0, 120), sleepText(num("musicSleep", 0, 0, 120))) +
      `<label class="mz-check"><input type="checkbox" data-mz="cues"${cuesOn() ? " checked" : ""}> Cues for mistakes, brilliant moves and the end of the game</label>` +
      `<button class="btn ghost" data-mz="again">Play it again from the start</button></section>` +
      `<p class="ms-help ms-wide">From the Mutopia Project's edition, typeset by Renato Biolcati Rinaldi (CC BY-SA 4.0).</p>` +
      `</div><footer class="ms-foot"><button class="btn ghost" data-mz="reset">Back to the defaults</button></footer>`;
    if (studio.body._h !== html) {
      const name = studio.body.querySelector("[data-mz=pname]"), typed = name ? name.value : "", focused = document.activeElement === name;
      studio.body._h = html; studio.body.innerHTML = html;
      const n2 = studio.body.querySelector("[data-mz=pname]"); if (n2) { n2.value = typed; if (focused) n2.focus(); }
    }
  }
  function openStudio() { loadPieces(); pop.hidden = true; chip.setAttribute("aria-expanded", "false"); studio.open(); studio.body._h = ""; paintStudio(); }
  // what any control (in the popover or the studio) does
  function restartMusic() { if (running && ctx()) { letGo(ctx().currentTime, 1); pedal(ctx().currentTime); C.piece = null; C.data = null; C.pending = null; M.pbar = 4; nextBar = ctx().currentTime + 0.6; } }
  // after many settings change at once (a preset, the defaults): hear them now
  function applyLive() {
    if (!AK.ctx()) return;
    tone(); AK.setRoom(S.musicRoom || "hall", S.musicVerb == null ? 0.5 : S.musicVerb / 100);
    if (!running) return;
    AK.setVolume("music", vol() * 0.9); AK.loadPiano(instr());
    if (C.data && C.v) { const s0 = nextSt(); C.pending = null; C.glide = null; setVariant(variantFor(C.piece, moodWanted()), tOf(s0), s0); }
  }
  const nextSt = () => (C.idx < C.data.notes.length ? C.data.notes[C.idx][0] : C.data.len);
  function setMany(vals) { KEYS.forEach(k => delete S[k]); Object.assign(S, vals); T.save(); applyLive(); }
  function audition(name) {
    if (running || !AK.ensure()) return;
    AK.loadPiano(name).then(() => { const c = AK.ctx(); [60, 64, 67, 72].forEach((m, i) => AK.piano(m + shift(), 0.45, c.currentTime + 0.05 + i * 0.16, { dur: 1.4, instr: name, dest: AK.bus("sfx"), verb: 0.5 })); });
  }
  function onClick(e) {
    const t = e.target.closest("[data-mz]"); if (!t || t.tagName === "INPUT") return;
    const v = t.dataset.v;
    switch (t.dataset.mz) {
      case "toggle":
        if (on() && !running && C.done) { C.done = false; startMusic(); break; }     // resting after the end or the sleep timer: wake it
        S.music = !on(); T.save(); if (on()) { C.done = false; startMusic(); } else stopMusic(); break;
      case "style": S.musicStyle = v; T.save(); restartMusic(); break;
      case "studio": openStudio(); return;
      case "instr": S.musicInstr = v; T.save(); AK.loadPiano(v); audition(v); break;
      case "mood": S.musicMood = v; T.save(); break;
      case "room": S.musicRoom = v; T.save(); AK.setRoom(v, S.musicVerb == null ? 0.5 : S.musicVerb / 100); break;
      case "tense": case "danger": {
        const key = t.dataset.mz === "tense" ? "musicTense" : "musicDanger";
        S[key] = v; delete S[t.dataset.mz === "tense" ? "musicTenseSpeed" : "musicDangerSpeed"]; T.save();
        if (running && C.data && C.v && C.v.mood === t.dataset.mz) { C.pending = { mood: C.v.mood, force: true, at: C.data.bars.find(b => b > nextSt() + 0.01) ?? C.data.len }; }
        break;
      }
      case "react": S.musicReact = v; T.save(); break;
      case "glide": S.musicGlide = +v; T.save(); break;
      case "tune": S.musicTune = v; T.save(); break;
      case "start": S.musicStart = v; T.save(); break;
      case "end": S.musicEnd = v; T.save(); break;
      case "again": S.musicPos = 0; T.save(); if (running) restartMusic(); else if (on()) { C.done = false; startMusic(); } break;
      case "preset": { const p = PRESETS.find(x => x[0] === v); if (p) { setMany(p[3]); T.toast && T.toast(`${p[1]}`, 1200); } break; }
      case "mine": { const p = (S.musicPresets || [])[+v]; if (p) { setMany(p.vals); T.toast && T.toast(p.name, 1200); } break; }
      case "unmine": { const L = (S.musicPresets || []).slice(); const p = L.splice(+v, 1)[0]; S.musicPresets = L; T.save(); if (p && T.toast) T.toast(`Deleted ${p.name}`, 1400); break; }
      case "psave": savePreset(); break;
      case "reset": setMany({}); restartMusic(); break;
    }
    paintPop(); paintChip(); studio.body._h = ""; paintStudio();
  }
  function savePreset() {
    const box = studio.body.querySelector("[data-mz=pname]");
    const name = ((box && box.value) || "").trim().slice(0, 24) || `My sound ${((S.musicPresets || []).length || 0) + 1}`;
    const vals = {}; KEYS.forEach(k => { if (S[k] != null) vals[k] = S[k]; });
    const L = (Array.isArray(S.musicPresets) ? S.musicPresets : []).filter(p => p.name !== name);
    L.push({ name, vals }); S.musicPresets = L.slice(-8); T.save();
    if (box) box.value = "";
    T.toast && T.toast(`Saved ${name}`, 1400);
  }
  function onInput(e) {
    const t = e.target, k = t.dataset.mz, val = +t.value, out = t.nextElementSibling;
    if (k === "vol") { S.musicVol = val; out.textContent = val; if (running) AK.setVolume("music", vol() * 0.9); }
    if (k === "pitch") { S.musicPitch = val; out.textContent = pitchText(val); }        // from the next note on
    if (k === "bass") { S.musicBass = val; out.textContent = val; if (AK.ctx()) tone(); }
    if (k === "tempo") { S.musicTempo = val; out.textContent = `${val}%`; }
    if (k === "verb") { S.musicVerb = val; out.textContent = val; if (AK.ctx()) AK.setRoom(S.musicRoom || "hall", val / 100); }
    if (k === "bright") { S.musicBright = val; out.textContent = brightText(val); if (AK.ctx()) tone(); }
    const P = { rubato: ["musicRubato", pct], pedal: ["musicPedal", pct], melody: ["musicMelody", pct], dyn: ["musicDyn", pct], human: ["musicHuman", pct],
                hands: ["musicHands", handsText], width: ["musicWidth", pct], tspeed: ["musicTenseSpeed", pct], dspeed: ["musicDangerSpeed", pct],
                fade: ["musicFade", v => `${v} s`], sleep: ["musicSleep", sleepText] }[k];
    if (P) { S[P[0]] = val; out.textContent = P[1](val); }
  }
  function onChange(e) {
    const t = e.target, k = t.dataset.mz;
    if (["vol", "pitch", "bass", "tempo", "verb", "bright", "rubato", "pedal", "melody", "dyn", "human", "hands", "width", "tspeed", "dspeed", "fade", "sleep"].includes(k)) T.save();
    // speed and rubato: from the next note, at the new pace (a speed for the mood playing now is heard at once)
    if (["tempo", "rubato", "tspeed", "dspeed"].includes(k) && running && C.data && C.v) {
      const s0 = nextSt(), v = ["tspeed", "dspeed"].includes(k) && C.v.mood === (k === "tspeed" ? "tense" : "danger") ? { ...C.v, tempo: speedFor(C.v.mood) } : C.v;
      C.glide = null; setVariant(v, tOf(s0), s0);
    }
    if (k === "sleep" && running && ctx()) C.since = ctx().currentTime;           // the timer counts from now
    if (k === "double") { S.musicDouble = t.checked; T.save(); }
    if (k === "cues") { S.musicCues = t.checked; T.save(); }
    if (k === "variants") {
      S.musicVariants = t.checked; T.save();
      if (running && C.data && C.v) { const s0 = C.idx < C.data.notes.length ? C.data.notes[C.idx][0] : C.data.len; C.pending = null; setVariant(variantFor(C.piece, moodWanted()), tOf(s0), s0); }
      paintPop(); studio.body._h = ""; paintStudio();
    }
    if (k === "piece") {
      const set = new Set(allowedIds());
      if (t.checked) set.add(t.dataset.v); else set.delete(t.dataset.v);
      if (!set.size) { t.checked = true; T.toast("Keep at least one piece", 1600); return; }
      S.musicPieces = [...set]; T.save();
      if (C.piece && !set.has(C.piece.id)) restartMusic();
      paintPop(); studio.body._h = ""; paintStudio();
    }
  }
  for (const el of [pop, studio.body]) { el.addEventListener("click", onClick); el.addEventListener("input", onInput); el.addEventListener("change", onChange); }
  T.on && T.hub && T.hub.add && T.hub.add({ order: 56, title: "Music studio", desc: "The Nocturne: presets, instrument, variants, touch, sound", open: openStudio,
    icon: '<svg viewBox="0 0 24 24"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>' });
  // once a second: the chip, the popover, and the studio's "Now" line (not the whole studio, so nothing being typed or dragged is lost)
  setInterval(() => {
    if (!pop.hidden && running) paintPop();
    paintChip();
    const slot = !studio.wrap.hidden && studio.body.querySelector(".ms-nowslot");
    if (slot) { const h = nowLine(); if (slot._h !== h) { slot._h = h; slot.innerHTML = h; } }
  }, 1000);
  studio.body.addEventListener("keydown", e => { if (e.key === "Enter" && e.target.dataset && e.target.dataset.mz === "pname") { e.preventDefault(); savePreset(); studio.body._h = ""; paintStudio(); } });

  // the browser plays sound only after a click: if music was left on, the first click starts it
  const firstTouch = () => { if (on() && !running && !C.done) startMusic(); };
  document.addEventListener("pointerdown", firstTouch, true);
  document.addEventListener("keydown", firstTouch, true);
  // a hidden tab: the music stops writing and fades (the board sounds carry on); back again, it picks up
  document.addEventListener("visibilitychange", () => {
    const c = ctx(); if (!c || !running) return;
    if (document.hidden) { clearInterval(schedT); AK.bus("music").gain.setTargetAtTime(0, c.currentTime, 0.4); held.forEach(h => h.release(c.currentTime, 1)); held = []; }
    else { AK.setVolume("music", vol() * 0.9); nextBar = c.currentTime + 0.3; clearInterval(schedT); schedT = setInterval(loop, 120); }
  });
  T.music = { start: startMusic, stop: stopMusic, cue, finale: result => ending({ result }), state: () => ({ ...M, running, held: held.length }),
    // tests and demos: hold the music at a tension and mood (until the next move)
    force(t, v = 0) { M.tTarget = M.t = t; M.vTarget = M.v = v; M.dark = 0; } };
  paintChip();
})();
