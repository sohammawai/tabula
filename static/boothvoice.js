/* The two commentators' voices, shared by the board page and the big screen (/tv).
   Sam (calm, a little lower) and Riley (quick, a little higher) read out lines one after the other: in Voicebox's
   natural voices when Voicebox is running and chosen (static/voicebox.js, Settings, Voices), otherwise in whatever
   voices the computer has, two different ones where it has them. Browsers only speak after a click, so the page
   calls BoothVoice.unlock() from a button. */
(() => {
  "use strict";
  const SP = window.speechSynthesis;
  const ok = !!SP || typeof Audio !== "undefined";
  const TV = () => window.TabulaVoice;
  // the commentators' own pace in Voicebox (no pitch there: the two voices differ by themselves)
  const PACE = { sam: 0.97, riley: 1.08, champ: 0.96 };
  let voices = [], enabled = false, queue = [], busy = false, cur = null, vol = 1;
  const load = () => { if (SP) voices = SP.getVoices() || []; return voices; };
  if (SP) { load(); SP.addEventListener ? SP.addEventListener("voiceschanged", load) : (SP.onvoiceschanged = load); }

  const MALE = /david|mark|james|george|richard|guy|daniel|alex|fred|male/i, FEMALE = /zira|hazel|susan|samantha|aria|jenny|libby|karen|victoria|female/i;
  function voiceFor(who) {
    if (who !== "riley") who = "sam";             // the champion speaks in the lower voice too
    const en = load().filter(v => /^en/i.test(v.lang));
    const pool = (en.filter(v => v.localService).length ? en.filter(v => v.localService) : en);
    if (!pool.length) return null;
    const re = who === "sam" ? MALE : FEMALE, other = who === "sam" ? FEMALE : MALE;
    return pool.find(v => re.test(v.name)) || pool.find(v => !other.test(v.name) && pool.length > 1 && pool.indexOf(v) === (who === "sam" ? 0 : 1)) || pool[who === "sam" ? 0 : Math.min(1, pool.length - 1)];
  }
  const LOOK = {
    sam:   { pitch: 0.86, rate: 0.96 },
    riley: { pitch: 1.22, rate: 1.1 },
    champ: { pitch: 0.9, rate: 0.97 },
  };
  const MOOD = { excited: [0.1, 0.14], shocked: [0.12, 0.1], happy: [0.05, 0.04], worried: [0.04, 0.0], calm: [0, 0], bored: [-0.08, -0.1] };

  // What is still worth saying. The page sets this (BoothVoice.fresh = line => bool): a line about a move the game
  // has long left behind is dropped instead of read out late. Lines also go stale with age, in case the game is slow.
  let fresh = () => true, maxAge = 9, rateMul = 1;
  const stale = l => !fresh(l) || (Date.now() - (l._at || Date.now())) / 1000 > maxAge * (l.pri >= 2 ? 2 : l.pri >= 1 ? 1.4 : 1);
  function prune() { queue = queue.filter(l => !stale(l)); }

  function finish(h) { if (cur !== h) return; busy = false; cur = null; curLine = null; setTimeout(next, 160); }
  function stopCur() { const h = cur; busy = false; cur = null; curLine = null; if (h) h.stop(); }
  const paceOf = (l, hurry) => Math.max(0.6, Math.min(1.9, ((PACE[l.who] || 1) + (TV() ? TV().moodSpeed(l.mood) : 0) + hurry) * rateMul));

  function next() {
    if (busy || !enabled) return;
    prune();
    if (!queue.length) return;
    // the most important line first; among equals, the oldest
    let bi = 0; for (let i = 1; i < queue.length; i++) if ((queue[i].pri || 0) > (queue[bi].pri || 0)) bi = i;
    const l = queue.splice(bi, 1)[0];
    // a backlog is read a little faster, so the voices catch up instead of falling further behind
    const hurry = queue.length >= 2 ? 0.12 : queue.length === 1 ? 0.05 : 0;
    busy = true; curLine = l;
    const V = TV();
    if (!V) { viaBrowser(l, hurry); return; }
    // (the first line after the page opens waits for the answer to "is Voicebox there?")
    const holder = { stop() {} };
    cur = holder;
    V.decide().then(yes => { if (cur !== holder) return; if (yes) viaVoicebox(l, hurry); else { if (V.fellBack) V.fellBack(); viaBrowser(l, hurry); } });
  }

  // Voicebox: the line was usually made already (say() asks for it at once); a line that is not ready within
  // eight seconds, or fails, is read by the computer's own voice instead, unless it has gone stale meanwhile
  function viaVoicebox(l, hurry) {
    const V = TV();
    let h = null, played = null, over = false;
    const handle = { stop() { over = true; clearTimeout(slow); if (played) played.stop(); } };
    cur = handle;
    const fallback = () => {
      if (over || cur !== handle) return;
      over = true; clearTimeout(slow);
      if (stale(l)) { finish(handle); return; }
      cur = null; if (V.fellBack) V.fellBack(); viaBrowser(l, hurry);
    };
    const slow = setTimeout(fallback, 8000);
    const p = l._audio || V.audioFor({ text: l.text, voice: V.voiceFor(l.who), speed: paceOf(l, hurry), mood: l.mood, role: l.who });
    p.then(url => {
      if (over || cur !== handle) return;
      clearTimeout(slow);
      if (stale(l)) { over = true; finish(handle); return; }
      played = V.play(url, vol);
      if (l.onstart) l.onstart(l);
      played.done.then(okPlay => { if (cur !== handle) return; if (!okPlay && !over && !h) { h = 1; fallback(); return; } over = true; finish(handle); });
    }).catch(fallback);
  }

  function viaBrowser(l, hurry) {
    if (!SP) { busy = false; curLine = null; setTimeout(next, 160); return; }
    const u = new SpeechSynthesisUtterance(l.text);
    const look = LOOK[l.who] || LOOK.sam, m = MOOD[l.mood] || MOOD.calm;
    u.pitch = Math.max(0.1, Math.min(2, look.pitch + m[0])); u.rate = Math.max(0.6, Math.min(2, (look.rate + m[1] + hurry) * rateMul)); u.volume = vol;
    const v = voiceFor(l.who); if (v) { u.voice = v; u.lang = v.lang; } else u.lang = "en-US";
    const handle = { stop() { clearTimeout(guard); SP.cancel(); } };
    busy = true; cur = handle; curLine = l;
    const done = () => { if (cur !== handle) return; clearTimeout(guard); finish(handle); };
    u.onend = u.onerror = done;
    if (SP.paused) SP.resume();
    SP.speak(u);
    setTimeout(() => { if (cur === handle && !SP.speaking && !SP.pending) done(); }, 1500);       // a voice that never started
    // a voice that never finishes (busy computers and some browsers lose the end event): give up after a generous
    // reading time, so one stuck line can not hold back everything after it
    const words = l.text.split(/\s+/).length;
    const guard = setTimeout(() => { if (cur === handle) { SP.cancel(); done(); } }, 2500 + words * 520 / Math.max(0.6, u.rate));
    if (l.onstart) l.onstart(l);
  }
  // a big moment arrives while small talk about an older move is being read: stop the small talk
  function interrupt(l) {
    if (!busy || !curLine || !cur) return;
    if ((l.pri || 0) >= 2 && (curLine.pri || 0) === 0 && (l.ply || 0) > (curLine.ply || 0)) stopCur();
  }
  let curLine = null;
  window.BoothVoice = {
    supported: ok,
    get enabled() { return enabled; },
    unlock() {
      enabled = true;
      if (SP) { SP.cancel(); const u = new SpeechSynthesisUtterance(" "); u.volume = 0; SP.speak(u); }
      if (TV()) TV().status();         // (is Voicebox there? asked now, so the first line already knows)
      next();
    },
    mute() { enabled = false; queue = []; stopCur(); if (SP) SP.cancel(); },
    volume(v) { vol = Math.max(0, Math.min(1, v)); },
    rate(r) { rateMul = Math.max(0.6, Math.min(1.8, +r || 1)); },
    set fresh(f) { fresh = typeof f === "function" ? f : () => true; },
    set maxAge(s) { maxAge = Math.max(2, +s || 9); },
    // at most four waiting; past that the least important, oldest one goes: a commentator who is a minute behind
    // is worse than a quiet one
    say(line) {
      if (!ok || !enabled) return;
      const l = { ...line, _at: Date.now() };
      if (stale(l)) return;
      // a natural voice: start making the line now, so it is ready when its turn comes. A long line is made in two
      // parts at once, its first sentence and the rest, and the first plays as soon as it is ready: the voice starts
      // a few seconds sooner, and the rest is ready by the time the first sentence ends
      const V = TV();
      let parts = [l];
      if (V && V.usable() && V.opt("voicePrep") !== false) {
        const ss = l.text.match(/[^.!?]+[.!?]+["\u201d']?\s*/g);
        if (ss && ss.length >= 2 && l.text.length > 70 && ss[0].trim().split(/\s+/).length >= 3) {
          const grp = Math.random();
          parts = [{ ...l, text: ss[0].trim(), _grp: grp }, { ...l, text: ss.slice(1).join("").trim(), _grp: grp, onstart: null }];
        }
        for (const x of parts) { x._audio = V.audioFor({ text: x.text, voice: V.voiceFor(x.who), speed: paceOf(x, 0), mood: x.mood, role: x.who }); x._audio.catch(() => {}); }
      }
      queue.push(...parts); prune(); interrupt(l);
      while (queue.length > 4 + parts.length - 1) {
        let wi = 0; for (let i = 1; i < queue.length; i++) if ((queue[i].pri || 0) < (queue[wi].pri || 0)) wi = i;
        queue.splice(wi, 1);
      }
      next();
    },
    clear() { queue = []; if (busy) stopCur(); },
    // after the page has moved on (a new move): drop what is no longer worth saying, and cut a stale line short
    refresh() { prune(); if (busy && curLine && stale(curLine) && (curLine.pri || 0) < 2) stopCur(); next(); },
  };
})();
