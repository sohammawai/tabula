/* The account on the Play page: sign in with Google, your finished games, and your settings.
   Everything here is optional: a guest plays without it, and through a friend's link nothing of it shows. Inside Tabula the
   account is kept on this computer and a name is enough; Google works there too once it has been told about the app (setup below). The server's side is engine/accounts.py. online.js hands over what it shares in init(). */
window.PlayAccount = (() => {
  "use strict";
  let X = null, on = false, here = false, setup = false, claim = false, user = null, timer = 0, solo0 = null;                  // X: what online.js shares
  const G_LOGO = '<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';
  const FACE = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c.9-4 3.9-6 7.500-6s6.600 2 7.500 6"/></svg>';
  const $ = q => document.querySelector(q);

  async function api(path, how = "GET", body) {
    let r; try { r = await fetch("/play/me" + path, { method: how, cache: "no-store", keepalive: how === "PUT", headers: body ? { "Content-Type": "application/json" } : {}, body: body && JSON.stringify(body) }); } catch (e) { throw new Error("The server didn't answer."); }
    const j = await r.json().catch(() => ({})); if (r.ok) return j;
    if (r.status === 401 && user) { user = null; paint(); }
    throw Object.assign(new Error(j.error || "That didn't work."), { status: r.status });
  }

  // ================================================================ the picture, or the first letter of the name
  const face = (photo, name) => X.esc((name || "?")[0].toUpperCase()) + (photo ? `<img src="${X.esc(photo)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : "");
  /** A rating beside a name: "?" as long as it stands on a few games only. */
  const elo = e => (X.S.rated && e ? `<i class="elo" title="Rating${e.sure ? "" : ", still uncertain"}">${e.elo}${e.sure ? "" : "?"}</i>` : "");
  const signed = d => (d > 0 ? `+${d}` : d < 0 ? `\u2212${-d}` : "\u00b10"), tone = d => (d > 0 ? "up" : d < 0 ? "down" : "");
  function paint() {
    const b = $("#btnMe"); b.hidden = !on || !X.S.signin; b.classList.toggle("in", !!user); b.title = user ? `Your account: ${user.name}` : "Sign in to keep your games"; b.setAttribute("aria-label", b.title);
    b.classList.toggle("rated", !!(user && user.elo && X.S.rated)); b.innerHTML = user ? `<span class="face">${face(user.photo, user.name)}</span>${elo(user.elo)}` : `${FACE}<span>Sign in</span>`;
  }

  // ================================================================ the same settings on every device
  const mark = () => X.store.get("sync", {}), setMark = m => X.store.set("sync", m);
  const best = (a, b) => { a = a || {}; b = b || {}; const up = (+a.level || 1) >= (+b.level || 1) ? a : b; return { ...up, level: Math.max(+a.level || 1, +b.level || 1), best: Math.max(+a.best || 0, +b.best || 0) }; };      // (solo puzzles: progress is never lost)
  function bundle() { const { sync, ...settings } = X.S, s = X.store.get("solo", null); return { for: user.id, settings, lobby: X.store.get("lobby", null), solo: s || solo0 ? best(s, solo0) : null }; }
  /** Something this page keeps has changed: sent a moment later, together with whatever follows. */
  function changed(k) {
    if (!X || !on || !["settings", "lobby", "solo"].includes(k)) return; const m = mark(); if (!m.id || !X.S.sync) return;
    if (!m.dirty) setMark({ ...m, dirty: true }); if (user) { clearTimeout(timer); timer = setTimeout(push, 1500); }
  }
  async function push() {
    clearTimeout(timer); timer = 0; if (!user || !X.S.sync) return; const me = user.id, b = bundle(); setMark({ ...mark(), id: me, dirty: false });
    try { const r = await api("/settings", "PUT", b); solo0 = b.solo; if (mark().id === me) setMark({ ...mark(), at: r.at }); }
    catch (e) { if (mark().id === me) setMark({ ...mark(), dirty: true }); if (e.status === 409) load(); }
  }
  function take(d, at) {
    solo0 = d.solo || null; const mine = X.store.get("solo", null), s = mine || solo0 ? best(mine, solo0) : null;
    setMark({ id: user.id, at, dirty: false }); X.apply(d, s); if (s && JSON.stringify(s) !== JSON.stringify(solo0)) push();
  }
  /** Who is signed in; their settings, when another device has changed them. */
  async function load(fresh) {
    let r; try { r = await api(""); } catch (e) { return; } user = r.user; paint(); if (!user) { if (mark().id) setMark({}); return; }
    if (!X.S.name) { X.S.name = user.name; X.save(); }
    if (!X.S.sync) return; const m = mark(), same = m.id === user.id && !fresh; if (r.settings) solo0 = r.settings.solo || null;
    if (!r.settings || (same && m.dirty)) { setMark({ ...m, id: user.id }); push(); } else if (!same || m.at !== r.at) take(r.settings, r.at);
  }

  // ================================================================ windows
  const google = () => `<a class="gbtn" target="_self" href="/play/auth/google?next=${encodeURIComponent(location.pathname + location.search)}">${G_LOGO}<span>Sign in with Google</span></a>`;
  const SAYS = { win: "Won", loss: "Lost", draw: "Draw", local: "Two players" };
  const row = g => { const v = X.GU.of(g.variant), o = g.you === "w" ? "b" : "w", p = g.players || {}, who = g.mode === "local" ? `${p.w} and ${p.b}` : `${g.mode === "bot" ? "Bot, " : ""}${p[o] || "Friend"}`, d = new Date(g.played * 1000), y = d.getFullYear() !== new Date().getFullYear();
    return `<div class="old" style="--hue:${v.hue}"><a href="/play?saved=${encodeURIComponent(g.id)}"><span class="em">${v.emblem}</span><span class="what"><b>${v.name}</b><small>${X.esc(who)}</small></span><span class="res ${g.result}"><span>${SAYS[g.result] || ""}${X.S.rated && "elo" in g ? `<i class="by ${tone(g.elo)}">${signed(g.elo)}</i>` : ""}</span><small>${d.toLocaleDateString(undefined, { day: "numeric", month: "short", ...(y ? { year: "numeric" } : {}) })}</small></span></a><button data-drop-game="${X.esc(g.id)}" title="Remove this game" aria-label="Remove this game">${X.I.x}</button></div>`; };

  const why = () => (here ? "Sign in to keep your finished games, results and settings under your name, on this computer." : "Sign in to find your finished games, results and settings on every device."), FINE = '<p class="fine">Tabula gets your name and picture from Google, not your email address or password.</p>';
  const how = u => (u.local ? "Signed in on this computer" : `Signed in with Google${u.owner ? ", owner of this site" : ""}`);
  /** Google inside Tabula: its button, or the way to the one-time setup. */
  const other = text => (setup ? `<button class="quiet" data-acc="setup">${text}</button>` : google() + '<button class="quiet" data-acc="setup">Google setup</button>');
  /** The way in. */
  const door = () => (here ? '<button class="btn gold big wide" data-acc="in">Sign in</button>' : google() + FINE);
  /** Inside Tabula: a name, and that is all. */
  async function signIn() {
    const s = X.sheet(`<h3>Sign in</h3><p>${why()}</p><div class="names" id="names" hidden></div>
      <form class="keys" autocomplete="off"><label><span id="nameAsk">Your name</span><input class="field" name="who" maxlength="20" autofocus autocomplete="nickname" placeholder="For example Asha"></label><p class="bad" role="alert"></p>
      <button class="btn gold big wide" type="submit">Sign in</button></form><p class="fine">No password: anyone who uses this computer can choose your name.</p><div class="row ways">${other("Use a Google account instead")}<button class="btn" data-close>Not now</button></div>`, "small");
    const f = s.box.querySelector("form"), bad = s.box.querySelector(".bad"), list = s.box.querySelector("#names"), go = f.querySelector("button"); let busy = false;
    const enter = async name => {
      if (busy) return; if (!name.trim()) { bad.textContent = "Type a name first."; f.who.focus(); return; } busy = go.disabled = true; bad.textContent = "";
      try { const r = await fetch("/play/auth/here", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) }), j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "That didn't work."); }
      catch (e) { bad.textContent = /fetch/i.test(e.message) ? "The server didn't answer." : e.message; busy = go.disabled = false; return; }
      await load(); if (user) { X.S.name = user.name; X.save(); } s.close(); X.rejoin(); X.toast(user ? `Hello, ${user.name}. Your games are kept from now on.` : "Signing in didn't work. Try again.");
    };
    f.onsubmit = e => { e.preventDefault(); enter(f.who.value); }; list.onclick = e => { const b = e.target.closest("[data-name]"); if (b) enter(b.dataset.name); };
    let names = []; try { names = (await (await fetch("/play/auth/names", { cache: "no-store" })).json()).names || []; } catch (e) { /* a new name still works */ }
    if (!s.el.isConnected) return; if (!names.length) { if (!f.who.value) { f.who.value = X.S.name; f.who.select(); } return; }
    list.innerHTML = names.map(n => `<button class="btn" type="button" data-name="${X.esc(n)}"><span class="face">${face("", n)}</span><span>${X.esc(n)}</span></button>`).join(""); list.hidden = false; s.box.querySelector("#nameAsk").textContent = "Or a new name"; if (document.activeElement === f.who && !f.who.value) list.querySelector("button").focus({ preventScroll: true });
  }
  function setUp() {
    const back = `${location.origin}/play/auth/callback`;
    const s = X.sheet(`<h3>Set up Google sign-in</h3><p>Google asks everyone who runs an app to register it. You do this once and it is free. You don't need it to keep your games: a name is enough on this computer.</p>
      <ol class="steps"><li>Open <a href="https://console.cloud.google.com/auth/clients" target="_blank" rel="noopener noreferrer">Google Cloud, Clients</a>, make a project if you have none, and fill in the few questions about the app. Choose <b>External</b> as the audience.</li>
      <li>Press <b>Create client</b> and choose <b>Web application</b>. Under <b>Authorised redirect URIs</b>, add this address:<div class="copyrow"><input class="field" readonly value="${X.esc(back)}" aria-label="Redirect address"><button class="btn" type="button" data-copy>Copy</button></div></li>
      <li>Under <b>Audience</b>, add your own Google address as a test user, or publish the app.</li>
      <li>Download the client's JSON file and choose it here, or paste its two values.</li></ol>
      <form class="keys" autocomplete="off"><div><input type="file" id="gFile" accept=".json,application/json"><label class="btn" for="gFile">Choose the JSON file</label></div>
      <label><span>Client ID</span><input class="field" name="cid" spellcheck="false" autocomplete="off" placeholder="....apps.googleusercontent.com"></label><label><span>Client secret</span><input class="field" name="secret" type="password" autocomplete="new-password"></label>
      <p class="bad" role="alert"></p><p class="fine">Both are kept in Tabula's data folder on this computer, and are sent only to Google.</p><div class="row end"><button class="btn" type="button" data-close>Not now</button><button class="btn gold" type="submit">Save</button></div></form>`, "");
    const f = s.box.querySelector("form"), bad = s.box.querySelector(".bad"), go = f.querySelector("[type=submit]");
    s.box.querySelector("[data-copy]").onclick = () => X.copy(back, "Address copied.");
    s.box.querySelector("#gFile").onchange = async e => {
      const file = e.target.files[0]; e.target.value = ""; if (!file) return; bad.textContent = "";
      try { if (file.size > 20000) throw 0; const d = JSON.parse(await file.text()), w = d.web; if (!w && d.installed) { bad.textContent = "This client is for a desktop app. Create one of the type Web application."; return; } if (!w.client_id || !w.client_secret) throw 0; f.cid.value = w.client_id; f.secret.value = w.client_secret;
        if (Array.isArray(w.redirect_uris) && !w.redirect_uris.includes(back)) bad.textContent = "This client doesn't have the address from step 2 yet. Add it in Google, or Google will refuse to sign you in."; }
      catch (x) { bad.textContent = "This isn't the JSON file of a Google client."; }
    };
    f.onsubmit = async e => {
      e.preventDefault(); bad.textContent = ""; go.disabled = true;
      try { const r = await fetch("/play/auth/setup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_id: f.cid.value, client_secret: f.secret.value }) }), j = await r.json().catch(() => ({}));
        if (r.ok) { setup = false; X.closeAll(); if (user) X.settings("account"); else open(); X.toast("Saved. You can use your Google account now."); return; } bad.textContent = j.error || "That didn't work."; }
      catch (x) { bad.textContent = "The server didn't answer."; } go.disabled = false;
    };
  }

  /** The rating in the account window: the number, its best, and the line it has taken. */
  function card(r) {
    if (!X.S.rated || !r) return ""; if (!r.n) return `<div class="elocard"><div class="elonum"><b>\u2013</b><small>Rating</small></div><p>Your rating starts at 1200 with your first game, against a bot or a person.</p></div>`;
    const l = r.line, lo = Math.min(...l), hi = Math.max(...l), pad = Math.max(12, (hi - lo) * 0.12), y = v => 60 - (v - lo + pad) / (hi - lo + pad * 2) * 60, x = i => (l.length > 1 ? i / (l.length - 1) * 300 : 0), d = l.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join("");
    return `<div class="elocard"><div class="elonum"><b>${r.elo}${r.sure ? "" : "?"}</b><small>Rating</small></div><div class="eloline"><svg viewBox="0 0 300 60" preserveAspectRatio="none" role="img" aria-label="Your rating over ${r.n} games, from ${l[0]} to ${r.elo}"><path class="area" d="${d}L300 60L0 60z"/><path class="line" d="${d}"/></svg><small><span>Best ${r.best}</span><span>${r.n} ${r.n === 1 ? "game" : "games"}${r.sure ? "" : `, certain after ${10 - r.n} more`}</span></small></div></div>`;
  }
  function open() {
    if (!user && here) { signIn(); return; }
    if (!user) { X.sheet(`<h3>Sign in</h3><p>${why()} You can also play without it.</p>${door()}<div class="row end"><button class="btn" data-close>Not now</button></div>`, "small"); return; }
    const s = X.sheet(`<div class="mehead"><span class="face big">${face(user.photo, user.name)}</span><div><h3>${X.esc(user.name)}</h3><small>${how(user)}</small></div></div><div class="elobox" id="elobox"></div><div class="tally" id="tally"></div><div class="olds" id="olds"><div class="wait"><i></i></div></div><div class="row end"><button class="btn" data-acc="settings">Settings</button><button class="btn" data-acc="out">Sign out</button><button class="btn gold" data-close>Done</button></div>`, "account");
    let shown = 0; const list = s.box.querySelector("#olds"), tally = s.box.querySelector("#tally");
    const count = c => { tally.innerHTML = [["win", "Won"], ["draw", "Drawn"], ["loss", "Lost"]].map(([k, n]) => `<span class="${k}"><b>${c[k]}</b>${n}</span>`).join(""); };
    const more = async () => {
      try { const r = await api(`/games?skip=${shown}`); if (!s.el.isConnected) return; count(r.count); if (r.rating) { s.box.querySelector("#elobox").innerHTML = card(r.rating); } const w = list.querySelector(".wait, .btn"); if (w) w.remove(); if (!shown && !r.games.length) { list.innerHTML = `<p class="none">${X.S.keep ? "Finish a game and it will be here, ready to go through again." : "Saving games is off. Turn it on in Settings, Account."}</p>`; return; }
        list.insertAdjacentHTML("beforeend", r.games.map(row).join("") + (r.more ? '<button class="btn wide" data-more>Show more</button>' : "")); shown += r.games.length; }
      catch (e) { if (!s.el.isConnected) return; if (e.status === 401) { s.close(); X.toast("You are signed out. Sign in again."); return; } const w = list.querySelector(".wait"); if (w) w.remove(); if (!list.querySelector("[data-more]")) list.insertAdjacentHTML("beforeend", '<button class="btn wide" data-more></button>'); list.querySelector("[data-more]").textContent = `${e.message} Try again`; }
    };
    list.onclick = async e => {
      if (e.target.closest("[data-more]")) { e.target.closest("[data-more]").outerHTML = '<div class="wait"><i></i></div>'; more(); return; }
      if (e.target.closest("a") && !e.ctrlKey && !e.metaKey && !e.shiftKey) { s.close(); return; }
      const d = e.target.closest("[data-drop-game]"); if (!d) return; if (!(await X.ask("Remove this game?", "It is taken out of your account for good.", "Remove"))) return;
      try { await api(`/games/${encodeURIComponent(d.dataset.dropGame)}`, "DELETE"); shown = 0; list.innerHTML = '<div class="wait"><i></i></div>'; more(); } catch (x) { X.toast(x.message); }
    };
    more();
  }
  async function out() {
    if (timer) await push(); let ok = false; try { ok = (await fetch("/play/auth/out", { method: "POST" })).ok; } catch (e) { /* said below */ } if (!ok) { X.toast("The server didn't answer. You are still signed in."); return; }
    user = null; solo0 = null; setMark({}); paint(); X.closeAll(); X.hello(); X.toast("Signed out.");
  }
  async function remove() {
    if (!(await X.ask("Delete your account?", `Your saved games, results and settings are removed from ${here ? "this computer's accounts" : "this site"}. This can't be undone.`, "Delete it"))) return;
    try { await api("", "DELETE"); } catch (e) { X.toast(e.message); return; } user = null; solo0 = null; setMark({}); clearTimeout(timer); paint(); X.closeAll(); X.hello(); X.toast("Your account is deleted.");
  }
  /** The Account page of the settings window. */
  const tab = tog => `${user ? `<div class="mehead"><span class="face big">${face(user.photo, user.name)}</span><div><b>${X.esc(user.name)}</b><small>${how(user)}</small></div></div>${tog("rated", "Elo rating", "Every finished game counts, against bots and people. Off: no ratings are shown, and games you begin don't count.")}${tog("keep", "Save my finished games")}${tog("sync", here ? "Keep my settings in the account" : "Same settings on every device", "Also the puzzle level and the last choices in the lobby.")}${user.local ? `<div class="row ways">${other("Connect a Google account")}</div>` : tog("photo", "Show my picture to the other player")}` : `<p>${why()}</p>${door()}`}${tog("signin", "Account button at the top")}${user ? '<div class="row"><button class="btn" data-acc="games">My games</button><button class="btn" data-acc="out">Sign out</button><button class="btn danger" data-acc="delete">Delete my account</button></div>' : ""}${claim && user && !user.owner ? '<p class="fine"><a target="_self" href="/play/auth/google?role=owner&next=%2Fplay%3Fpeople">I own this site</a>. Google then also tells Tabula your email address, once, to check it.</p>' : ""}`;
  /** One of the switches on that page has been changed. */
  function toggled(k) { if (k === "signin" || k === "rated") paint(); if (["keep", "photo", "rated"].includes(k)) X.hello(); if (k === "sync" && user) { clearTimeout(timer); timer = 0; if (X.S.sync) load(true); else setMark({}); } }

  document.addEventListener("click", async e => {
    const a = e.target.closest("[data-acc]"), g = e.target.closest(".gbtn"); if (g && g.href && X.leave() && !e.ctrlKey && !e.metaKey) { e.preventDefault(); if (await X.leave()()) location.href = g.href; return; } if (!a) return;
    const k = a.dataset.acc; if (k === "out") { a.disabled = true; await out(); a.disabled = false; } else if (k === "delete") remove(); else if (k === "games") { X.closeAll(); open(); } else if (k === "settings") { X.closeAll(); X.settings("account"); } else if (k === "in") { X.closeAll(); open(); } else if (k === "setup") { X.closeAll(); setUp(); }
  });
  addEventListener("pagehide", () => { if (timer) push(); });

  return {
    init(x, available, owned) {
      X = x; claim = !!owned; on = !!available; setup = available === "setup"; here = setup || available === "here"; const h = location.hash.match(/^#signin=(\w+)$/); if (h) history.replaceState(null, "", location.pathname + location.search); if (!on) return; paint(); $("#btnMe").onclick = open;
      load().then(() => { if (h) X.toast(user && h[1] === "owner" ? `Welcome, ${user.name}. This site is yours.` : user && h[1] === "notowner" ? "You are signed in, but this Google account isn't the owner's." : h[1] === "done" && user ? `Signed in as ${user.name}.` : h[1] === "cancelled" ? "Signing in was cancelled." : here ? "Signing in didn't work. Check the client ID and secret in Google setup." : "Signing in didn't work. Try again.", 3400); });
    },
    changed, tab, toggled, face, elo,
    /** The game on the table shows the player's newest rating. */
    rated(e) { if (user && e !== undefined && JSON.stringify(user.elo) !== JSON.stringify(e)) { user.elo = e; paint(); } },
    /** What the finished game has done to the rating, for the window with the result. It comes a moment after the result. */
    after(p, bot) {
      if (!X.S.rated || !p || !p.signed) return ""; const c = p.change; if (!c) return "<small>Rating</small><b>&nbsp;</b>"; const d = c[1] - c[0];
      return `<small>Rating</small><b data-from="${c[0]}" data-to="${c[1]}">${c[1]}${p.elo && !p.elo.sure ? "?" : ""}</b><i class="by ${tone(d)}">${signed(d)}</i>${c[2] && d >= 0 && bot ? '<span>With a hint, a move back or the easier drawback, a game adds no points.</span>' : ""}`;
    },
    open, get user() { return user; }, get on() { return on; }, game: id => api(`/games/${encodeURIComponent(id)}`),
    hello: () => (on ? { keep: X.S.keep, photo: X.S.photo, rated: X.S.rated } : {}),
    /** A quiet line under the result, for a guest: signing in now still saves this game. */
    offer: () => (on && !user && X.S.signin ? '<button class="quiet" data-acc="in">Sign in to keep this game</button>' : ""),
  };
})();
