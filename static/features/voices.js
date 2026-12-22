/* Piece voices: turn them on (the Voices chip) and click any piece: it tells you, in the first person, how
   its life is going. A knight on the rim complains, a bad bishop sulks behind its own pawns, a passed pawn
   gets more excited the further it goes, a king with a thin shelter gets nervous. Each piece names its dream
   square when there is a better one within reach, and the page adds what Maia's players of your rating and
   Stockfish want from it. What it says comes from the board (engine/voices.py), not from a script.
   It can speak too: the speaker button reads it aloud in a voice that suits the piece. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T || !T.rated) return;
  const { $, esc, S } = T;
  const FILES = "abcdefgh";
  const NAME = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };
  const MOOD = { proud: "Proud", happy: "Happy", excited: "Excited", calm: "Calm", bored: "Bored", sad: "Fed up", worried: "Worried", scared: "Scared" };
  // the speaking voice: a pawn is small and quick, a king is slow and low
  const PITCH = { p: 1.45, n: 1.2, b: 1.05, r: 0.85, q: 1.1, k: 0.7 };
  const RATE = { p: 1.12, n: 1.08, b: 0.98, r: 0.92, q: 1.0, k: 0.86 };
  const on = () => !!S.voices;
  if (S.voiceSpeakV2 == null) { S.voiceSpeak = true; S.voiceSpeakV2 = 1; T.save(); }      // reading aloud is on unless you turn it off
  let bubble = null, shown = null, seq = 0;
  const b = T.boardEl();

  const svgNS = "http://www.w3.org/2000/svg";
  const dreamLayer = document.createElementNS(svgNS, "svg");
  dreamLayer.setAttribute("viewBox", "0 0 8 8"); dreamLayer.setAttribute("preserveAspectRatio", "none");
  dreamLayer.setAttribute("class", "vo-dream"); dreamLayer.setAttribute("aria-hidden", "true");
  b.appendChild(dreamLayer);

  function squareAt(e) {
    const r = $("#squares").getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    if (x < 0 || x >= 1 || y < 0 || y >= 1) return null;
    const c = Math.floor(x * 8), rr = Math.floor(y * 8);
    return T.state().orient === "b" ? FILES[7 - c] + (rr + 1) : FILES[c] + (8 - rr);
  }
  const pieceOn = (fen, sq) => { try { return new Chess(fen).get(sq); } catch (e) { return null; } };

  // what the players of your rating and Stockfish want from this piece (Move for a rating's answer)
  function wishes(sq, color, fen) {
    const st = T.state(), d = T.rated.get(T.rated.keyAt(st, T.livePly()));
    if (!d || !d.moves || fen.split(" ")[1] !== color) return [];
    const R = T.rated.rating(), out = [];
    const mixed = T.rated.mix(d, R).moves.filter(m => m.uci.slice(0, 2) === sq);
    const top = T.rated.mix(d, R).moves[0];
    if (mixed[0] && mixed[0].q >= 0.12) out.push(top && top.uci === mixed[0].uci
      ? `Most ${R} players would move me: ${mixed[0].san}.`
      : `${Math.round(mixed[0].q * 100)}% of ${R} players would move me to ${mixed[0].uci.slice(2, 4)}.`);
    if (d.best && !S.maiaOnly && d.stage === "full" && d.best.slice(0, 2) === sq) {
      const m = d.moves.find(x => x.uci === d.best);
      out.push(`${esc(d.engine || "Stockfish")} wants me on ${d.best.slice(2, 4)}${m ? ` (${m.san})` : ""}.`);
    }
    return out;
  }

  async function speakAbout(sq) {
    const st = T.state(), ply = T.livePly(), fen = T.fenAt(ply);
    const p = pieceOn(fen, sq);
    if (!p) { close(); return; }
    const mine = ++seq;
    let v;
    try {
      const r = await fetch("/api/voice", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fen: st.startFen, moves: st.hist.slice(0, ply).map(T.uciOf), square: sq }) });
      if (r.status === 404) { T.toast("Piece voices need the newer server. Restart serve.bat.", 2200); return; }
      v = await r.json();
    } catch (e) { return; }
    if (mine !== seq || !v || !v.lines) return;
    const extra = wishes(sq, p.color, fen);
    show(sq, p, v, extra);
  }

  function show(sq, p, v, extra, quiet) {
    close(true);
    shown = { sq, p, v, extra, key: T.rated.keyAt(T.state(), T.livePly()) };
    bubble = document.createElement("div");
    bubble.className = `vo-bubble ${v.mood} ${p.color}`;
    bubble.setAttribute("role", "status");
    const [c, r] = T.colRow(sq);
    const below = r < 2;
    bubble.classList.toggle("below", below);
    bubble.style.left = `${(c + 0.5) * 12.5}%`;
    bubble.style.top = below ? `${(r + 1) * 12.5}%` : `${r * 12.5}%`;
    bubble.innerHTML = `<div class="vo-top"><span class="vo-who">${p.color === "w" ? "White" : "Black"} ${NAME[p.type]}, ${sq}</span>` +
      `<span class="vo-mood">${MOOD[v.mood] || ""}</span>` +
      `<button class="vo-say${S.voiceSpeak ? " on" : ""}" aria-pressed="${!!S.voiceSpeak}" title="Read it aloud" aria-label="Read it aloud"><svg viewBox="0 0 24 24"><path d="M4 10v4h3.5L12 18V6L7.5 10z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/></svg></button></div>` +
      v.lines.map((l, i) => `<p class="${i ? "more" : "first"}">${esc(l)}</p>`).join("") +
      extra.map(l => `<p class="wish">${l}</p>`).join("");
    b.appendChild(bubble);
    bubble.querySelector(".vo-say").onclick = e => {
      e.stopPropagation(); S.voiceSpeak = !S.voiceSpeak; T.save();
      e.currentTarget.classList.toggle("on", !!S.voiceSpeak); e.currentTarget.setAttribute("aria-pressed", String(!!S.voiceSpeak));
      if (S.voiceSpeak) say(p.type, v); else stopSpeech();
    };
    bubble.addEventListener("pointerdown", e => e.stopPropagation());
    // the dream square: a soft ring and a dotted path to it
    let s = "";
    if (v.dream) {
      const [dc, dr] = T.colRow(v.dream);
      s = `<line x1="${c + .5}" y1="${r + .5}" x2="${dc + .5}" y2="${dr + .5}" class="vo-path"/><circle cx="${dc + .5}" cy="${dr + .5}" r=".36" class="vo-ring"/>`;
    }
    dreamLayer.innerHTML = s;
    if (S.voiceSpeak && !quiet) say(p.type, v);
  }
  function close(keepSeq) {
    if (!keepSeq) seq++;
    if (bubble) { bubble.remove(); bubble = null; }
    dreamLayer.innerHTML = ""; shown = null;
  }
  // Speaking. The browser's voices load late (getVoices() is empty at first), so we wait for them; the voices built
  // into the computer are preferred (the online ones can fail silently); a fresh cancel() and speak() in the same
  // moment can drop the speech in Chrome, so the new line waits a beat; the utterance is kept (Chrome can lose it
  // mid-sentence otherwise); and the music steps back while a piece is talking.
  let voices = [], current = null, said = false;
  function loadVoices() { if ("speechSynthesis" in window) voices = speechSynthesis.getVoices() || []; return voices; }
  if ("speechSynthesis" in window) { loadVoices(); speechSynthesis.addEventListener ? speechSynthesis.addEventListener("voiceschanged", loadVoices) : (speechSynthesis.onvoiceschanged = loadVoices); }
  function pickVoice(type) {
    const en = loadVoices().filter(x => /^en/i.test(x.lang));
    const local = en.filter(x => x.localService);
    const pool = local.length ? local : en;
    if (!pool.length) return null;
    // a different voice for each kind of piece, where the computer has several
    return pool[{ p: 0, n: 1, b: 2, r: 3, q: 4, k: 5 }[type] % pool.length];
  }
  function duck(down) {
    const AK = window.AudioKit, c = AK && AK.ctx && AK.ctx();
    if (!c || !S.music) return;
    const g = AK.bus("music").gain, base = Math.max(0, Math.min(1, (S.musicVol == null ? 55 : +S.musicVol) / 100)) * 0.9;
    g.setTargetAtTime(down ? base * 0.3 : base, c.currentTime, down ? 0.15 : 0.6);
  }
  // Voicebox (Settings, Voices): each kind of piece its own natural voice; the computer's voices when it is not there
  let vbPlay = null, vbSeq = 0;
  function say(type, v) {
    const V = window.TabulaVoice;
    if (!V || !V.natural()) { sayBrowser(type, v); return; }
    stopSpeech();
    const my = ++vbSeq, text = v.lines.slice(0, 2).join(" ");
    const speed = Math.max(0.6, Math.min(1.6, (RATE[type] || 1) + V.moodSpeed(v.mood)));
    V.decide().then(yes => {
      if (my !== vbSeq) return;
      if (!yes) { sayBrowser(type, v); return; }
      V.audioFor({ text, voice: V.voiceFor("piece", type), speed, mood: v.mood, role: "piece" }).then(url => {
        if (my !== vbSeq) return;
        vbPlay = V.play(url, 1); duck(true);
        vbPlay.done.then(okPlay => { if (my === vbSeq) { vbPlay = null; duck(false); if (!okPlay) sayBrowser(type, v); } });
      }).catch(() => { if (my === vbSeq) sayBrowser(type, v); });
    });
  }
  function sayBrowser(type, v) {
    if (!("speechSynthesis" in window)) { if (!said) { said = true; T.toast("This browser can't read aloud", 2200); } return; }
    const busy = speechSynthesis.speaking || speechSynthesis.pending;
    stopSpeech();
    const text = v.lines.slice(0, 2).join(" ");
    const u = new SpeechSynthesisUtterance(text);
    const lift = { excited: 0.12, scared: 0.15, happy: 0.06, proud: 0, calm: -0.03, bored: -0.08, sad: -0.1, worried: 0.05 }[v.mood] || 0;
    u.pitch = Math.max(0.1, Math.min(2, (PITCH[type] || 1) + lift));
    u.rate = Math.max(0.6, Math.min(1.5, (RATE[type] || 1) + (v.mood === "excited" || v.mood === "scared" ? 0.1 : v.mood === "bored" || v.mood === "sad" ? -0.08 : 0)));
    u.volume = 1;
    const voice = pickVoice(type);
    if (voice) { u.voice = voice; u.lang = voice.lang; } else u.lang = "en-US";
    u.onstart = () => duck(true);
    u.onend = u.onerror = ev => {
      if (current === u) current = null;
      duck(false);
      if (ev && ev.type === "error" && ev.error && !["interrupted", "canceled"].includes(ev.error) && !said) {
        said = true; T.toast(ev.error === "not-allowed" ? "Click the board once, then the piece again: the browser wants a click before it speaks" : `Reading aloud failed (${ev.error}). Check that Windows has a voice installed (Settings → Time & language → Speech).`, 4200);
      }
    };
    current = u;
    setTimeout(() => {
      if (current !== u) return;
      if (speechSynthesis.paused) speechSynthesis.resume();
      speechSynthesis.speak(u);
      // no voices at all on this computer: say so once
      if (!loadVoices().length && !said) setTimeout(() => { if (!loadVoices().length && !speechSynthesis.speaking && !said) { said = true; T.toast("No voices to read aloud with: add one in Windows Settings → Time & language → Speech", 4200); } }, 1500);
    }, busy ? 120 : 0);
  }
  function stopSpeech() {
    vbSeq++; if (vbPlay) { const h = vbPlay; vbPlay = null; h.stop(); }
    if ("speechSynthesis" in window) { current = null; speechSynthesis.cancel(); }
    duck(false);
  }

  b.addEventListener("pointerdown", e => {
    if (!on() || e.button !== 0) return;
    const sq = squareAt(e);
    if (!sq) return;
    const p = pieceOn(T.fenAt(T.livePly()), sq);
    if (!p) { close(); return; }
    if (shown && shown.sq === sq) { close(); return; }
    speakAbout(sq);
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape") close(); });

  const row = $(".threatrow");
  const chip = document.createElement("button");
  chip.className = "chip vo-chip"; chip.id = "voicesBtn"; chip.type = "button";
  chip.title = "Piece voices: click a piece and it tells you how it's doing";
  chip.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5h14v10H10l-4 4v-4H5z"/><path d="M9 10h.01M12 10h.01M15 10h.01"/></svg><span>Voices</span>`;
  if (row) row.appendChild(chip);
  chip.onclick = () => {
    S.voices = !on(); T.save(); sync();
    if (on()) T.toast(S.voiceSpeak ? "Piece voices on: click any piece to hear it speak" : "Piece voices on: click any piece (the speaker button in its bubble reads it aloud)", 2200); else { close(); stopSpeech(); }
  };
  function sync() { chip.classList.toggle("on", on()); chip.setAttribute("aria-pressed", String(on())); chip.hidden = T.state().mode !== "analysis"; }
  T.on("render", () => {
    sync();
    if (shown && shown.key !== T.rated.keyAt(T.state(), T.livePly())) close();
  });
  T.on("rated", () => { if (shown) { const ex = wishes(shown.sq, shown.p.color, T.fenAt(T.livePly())); if (ex.join() !== shown.extra.join()) show(shown.sq, shown.p, shown.v, ex, true); } });
  T.voices = { speakAbout, close };
  sync();
})();
