/* Two small helpers from Settings.
   Read moves aloud (Sound): "Knight takes f3, check", for the bot's moves or every move.
   "Your move" in the tab title (Page): when Tabula is in a tab you are not looking at and the bot has moved, or the
   game has ended, the tab says so until you come back. */
(() => {
  "use strict";
  const T = window.Tabula; if (!T) return;
  const S = T.S, SP = window.speechSynthesis;

  // ------------------------------------------------------------ moves in words
  const NAME = { K: "King", Q: "Queen", R: "Rook", B: "Bishop", N: "Knight" };
  const sq = s => s.replace(/([a-h])([1-8])/g, "$1 $2");
  function words(mv) {
    const san = mv.san || "";
    if (san.startsWith("O-O-O")) return "Castles queenside" + tail(san);
    if (san.startsWith("O-O")) return "Castles kingside" + tail(san);
    const piece = NAME[san[0]] || "";
    let out = piece ? piece + " " : "";
    if (mv.captured) out += (piece ? "takes " : mv.from[0] + " takes ") + sq(mv.to);
    else out += sq(mv.to);
    if (mv.promotion) out += ", promotes to " + (NAME[mv.promotion.toUpperCase()] || "queen").toLowerCase();
    return out + tail(san);
  }
  function tail(san) { return san.includes("#") ? ", checkmate" : san.includes("+") ? ", check" : ""; }
  let voice = null;
  function pickVoice(prof) {
    if (!SP) return voice;
    const all = SP.getVoices() || [], en = all.filter(v => /^en/i.test(v.lang));
    if (prof && en.length > 1) return en[prof.h % en.length];                  // a bot: its own voice, if the computer has several
    if (voice) return voice;
    voice = en.find(v => v.localService) || en[0] || null;
    return voice;
  }
  // Voicebox (Settings, Voices) when it is there; the computer's own voice otherwise
  let vbSeq = 0;
  // who: the bot that moved (it reads its own move, in its own voice), or nothing for the usual move reader
  function say(text, who) {
    const V0 = window.TabulaVoice, prof = who && V0 && V0.botProfile ? V0.botProfile(who) : null;
    const V = window.TabulaVoice, vol = Math.max(0, Math.min(1, (S.volume ?? 80) / 100));
    if (V && V.natural()) {
      const my = ++vbSeq;
      V.decide().then(yes => {
        if (my !== vbSeq) return;
        if (!yes) { V.fellBack(); sayBrowser(text, prof); return; }
        V.audioFor({ text, voice: prof ? prof.voice : V.voiceFor("moves"), speed: 1.05 * (prof ? prof.speed : 1), role: "moves" }).then(url => {
          if (my !== vbSeq) return;
          V.play(url, vol).done.then(okPlay => { if (!okPlay && my === vbSeq) { V.fellBack("a line would not play"); sayBrowser(text, prof); } });
        }).catch(err => { if (my === vbSeq) { V.fellBack(err && err.message); sayBrowser(text, prof); } });
      });
      return;
    }
    sayBrowser(text, prof);
  }
  function sayBrowser(text, prof) {
    if (!SP) return;
    const u = new SpeechSynthesisUtterance(text);
    const v = pickVoice(prof); if (v) { u.voice = v; u.lang = v.lang; } else u.lang = "en-US";
    u.rate = 1.05 * (prof ? prof.speed : 1); if (prof) u.pitch = prof.pitch; u.volume = Math.max(0, Math.min(1, (S.volume ?? 80) / 100));
    SP.speak(u);
  }
  T.on("move", () => {
    const how = S.speakMoves || "off";
    if (how === "off" || (!SP && !window.TabulaVoice)) return;
    const st = T.state(), mv = st.hist[st.hist.length - 1];
    if (!mv || st.mode === "analysis" && how === "bot") return;
    if (how === "bot" && !T.isEngineSide(mv.color)) return;
    const who = S.voiceBots !== false && T.isEngineSide(mv.color) ? T.botName(mv.color) : null;
    say(words(mv), who);
  });

  // ------------------------------------------------------------ the tab title
  const base = document.title;
  let flagged = false;
  function flag(text) {
    if (S.tabAlert === false || !document.hidden) return;
    document.title = text + " · " + base; flagged = true;
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden && flagged) { document.title = base; flagged = false; } });
  T.on("move", () => {
    const st = T.state(), mv = st.hist[st.hist.length - 1];
    if (!mv || st.mode !== "play" || st.over) return;
    if (T.isEngineSide(mv.color)) flag("Your move");
  });
  T.on("gameover", g => { if (T.state().mode === "play" || T.state().mode === "watch") flag(g && g.result === "1/2-1/2" ? "Draw" : "Game over"); });
})();
