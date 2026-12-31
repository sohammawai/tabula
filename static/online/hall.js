/* The people on the Play page: the public lobby, invitations, and for the owner of the site the page to see
   and manage who is online. The server's side is engine/hall.py. It sends the whole picture whenever it changes, and this file
   draws it. online.js hands over what it shares in init(). */
window.PlayHall = (() => {
  "use strict";
  let X = null, ws = null, H = null, live = false, out = null, tries = 0, retry = 0, asleep = false, nap = 0, place = "lobby", told = 0, heard = "";      // X: what online.js shares; H: the last picture
  const $ = q => document.querySelector(q);
  /** This browser's own number: how a guest is known again after a reload. Only ever sent to the server. */
  const me = (() => {
    const make = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, "0")).join("");
    try { let m = localStorage.getItem("tabula.play.me"); if (!/^[0-9a-f]{32}$/.test(m || "")) localStorage.setItem("tabula.play.me", m = make()); return m; } catch (e) { return make(); }
  })();
  const self = type => ({ type, name: X.S.name, photo: X.S.photo, rated: X.S.rated, invites: X.S.invites, at: place, away: document.hidden });
  const send = o => { if (ws && ws.readyState === 1 && live) { ws.send(JSON.stringify(o)); return true; } X.toast("Not connected right now."); return false; };

  // ================================================================ the connection
  function connect() {
    clearTimeout(retry); if (out || (ws && ws.readyState < 2)) return; asleep = false;
    const w = ws = new WebSocket(`${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/play/hall`);
    w.onopen = () => w.send(JSON.stringify({ ...self("hello"), me }));
    w.onmessage = e => {
      if (w !== ws) return; let m; try { m = JSON.parse(e.data); } catch (x) { return; }
      if (m.type === "hall") { H = m; live = true; tries = 0; paint(); }
      else if (m.type === "match") { X.keepRoom(m.code, m.token, m.variant, "friend"); X.snd("start"); X.closeAll(); X.go(`/play?room=${m.code}`); }
      else if (m.type === "note") X.toast(m.text, 3600);
      else if (m.type === "error") { if (live || !tries) X.toast(m.text, 3600); }
      else if (m.type === "out") { out = m; H = null; live = false; paint(); }
    };
    w.onclose = () => { if (w !== ws) return; ws = null; live = false; paint(); if (!asleep && !out) { tries++; retry = setTimeout(connect, Math.min(20000, 500 * 2 ** Math.min(tries, 6)) * (0.8 + Math.random() * 0.4)); } };
  }
  /** Somebody else is signed in now: introduce this page again. */
  function again() { if (!X) return; const w = ws; ws = null; live = false; if (w) w.close(); out = null; tries = 0; connect(); }
  /** The name, a setting or the place on the page has changed. */
  function changed() { clearTimeout(told); told = setTimeout(() => { if (live && ws && ws.readyState === 1) ws.send(JSON.stringify(self("at"))); }, 250); }
  setInterval(() => { if (live && ws && ws.readyState === 1) ws.send('{"type":"ping"}'); }, 25000);
  document.addEventListener("visibilitychange", () => {
    if (!X) return; clearTimeout(nap); if (!document.hidden) { if (!ws && !out) { tries = 0; connect(); } else changed(); return; } changed();
    // (a page nobody looks at lets go after a while, unless it waits for a game: a free host may then sleep)
    nap = setTimeout(() => { if (document.hidden && !(H && live && (H.you.post || H.you.invite))) { asleep = true; if (ws) ws.close(); } }, 300000);
  });

  // ================================================================ drawing
  const put = (el, html) => { if (el && el._html !== html) { const f = document.activeElement, k = f && el.contains(f) && f.dataset.h ? `[data-h="${f.dataset.h}"]${f.dataset.id ? `[data-id="${f.dataset.id}"]` : ""}` : null; el._html = html; el.innerHTML = html; if (k) { const n = el.querySelector(k); if (n) n.focus({ preventScroll: true }); } } };
  const clock = c => (c === "none" ? "no clock" : c), many = (n, one, more) => `${n} ${n === 1 ? one : more}`, btn = (h, id, text, cls = "") => `<button class="btn small ${cls}" data-h="${h}" data-id="${X.esc(id)}">${text}</button>`;
  const faceOf = p => `<span class="face">${X.ACC.face(p.photo, p.name)}</span>`, tag = p => (p.owner ? '<i class="tag gold">Owner</i>' : "");
  const yours = c => ({ w: "you play White", b: "you play Black", r: "random colours" }[c]), turned = c => ({ w: "b", b: "w", r: "r" }[c]);
  const mine = () => H && H.requests.find(r => r.id === H.you.post);

  function lobbyHtml() {
    if (out) return `<p class="none">${X.esc(out.text)}</p>`;
    if (!H) return '<p class="none">Connecting to the lobby</p>';
    const you = H.you, rows = [...H.requests].sort((a, b) => (b.id === you.post) - (a.id === you.post)).map(r => {
      const g = X.GU.of(r.variant), own = r.id === you.post;
      return `<div class="asks ${own ? "own" : ""}" style="--hue:${g.hue}"><span class="em">${g.emblem}</span><span class="what"><b>${g.name}</b><small>${own ? `Waiting for a player, ${clock(r.clock)}` : `${X.esc(r.name)}${X.ACC.elo(r.elo)}${tag(r)}<span>${clock(r.clock)}, ${yours(turned(r.color))}</span>`}${r.weights ? `<span>${window.PlayDrawbacks.said(r.weights, !own)}</span>` : ""}</small></span>${own ? btn("withdraw", r.id, "Take back") : `${you.owner ? btn("unpost", r.id, "Take down") : ""}${you.may ? btn("accept", r.id, "Play", "gold") : ""}`}</div>`; }).join("");
    const shut = !you.may ? (H.open ? `<p class="none">Sign in to play in the lobby.${X.ACC.on && !X.ACC.user ? ' <button class="btn small gold" data-acc="in">Sign in</button>' : ""}</p>` : '<p class="none">The lobby is closed right now.</p>') : "";
    return (shut || (rows ? "" : '<p class="none">Nobody is waiting. Choose a game below and post a request: whoever accepts it plays you.</p>')) + (rows ? `<div class="askrows">${rows}</div>` : "") + (you.owner && !H.open ? '<p class="none">The lobby is closed for everyone but you. You can open it on the Online page.</p>' : "");
  }

  const DOES = { lobby: "In the lobby", analysis: "Analysing", solo: "Solving puzzles", saved: "Looking through a game", people: "On this page", game: "Opening a game", away: "Away", waiting: "Waiting for a friend" };
  const does = p => { const g = p.variant ? X.GU.of(p.variant).name : ""; return { playing: `Playing ${g}`, bot: `${g} against a bot`, local: `${g}, two on one screen`, watching: `Watching ${g}` }[p.do] || DOES[p.do] || ""; };
  const time = s => new Date(s * 1000).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }), day = s => (s ? `until ${new Date(s * 1000).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : "until you let them back");
  function peopleHtml() {
    if (out) return `<div class="lost"><h1>You were removed</h1><p>${X.esc(out.text)}</p></div>`;
    if (!H) return '<div class="wait"><i></i></div>';
    if (!H.you.owner) return `<div class="lost"><h1>For the owner</h1><p>This page belongs to the owner of the site. If that is you, sign in and choose <b>I own this site</b> in Settings, Account.</p><a class="btn gold big" href="/play">Back to Play</a></div>`;
    const you = H.you.id, others = H.people.filter(p => p.id !== you).length;
    const row = p => { const self = p.id === you, g = p.do === "playing", asked = H.sent.includes(p.id);
      return `<div class="man">${faceOf(p)}<span class="what"><b><span>${X.esc(p.name)}</span>${X.ACC.elo(p.elo)}${tag(p)}${p.owner ? "" : `<i class="tag">${p.signed ? "Google" : "Guest"}</i>`}</b><small>${self ? "You" : X.esc(does(p))}<span>since ${time(p.since)}</span>${p.google && p.google !== p.name ? `<span>${X.esc(p.google)} on Google</span>` : ""}</small></span>${self ? "" : `<span class="do">${g ? `<a class="btn small" href="/play?room=${p.code}">Watch</a>` : asked ? btn("uninvite", p.id, "Take back") : p.invites ? btn("invite", p.id, "Invite to play", "gold") : '<small class="off">Invitations off</small>'}${p.owner ? "" : btn("remove", p.id, "Remove")}</span>`}</div>`; };
    const game = g => { const v = X.GU.of(g.variant); return `<div class="man" style="--hue:${v.hue}"><span class="em">${v.emblem}</span><span class="what"><b><span>${X.esc(g.players.w)} and ${X.esc(g.players.b)}</span></b><small>${v.name}, ${g.over ? "finished" : `move ${g.move}`}${g.watching ? `<span>${g.watching} watching</span>` : ""}</small></span><span class="do"><a class="btn small" href="/play?room=${g.code}">Watch</a>${btn("end", g.code, "End")}</span></div>`; };
    const sw = (k, l, h) => `<label class="tog"><span>${l}<small>${h}</small></span><input type="checkbox" data-sw="${k}" ${H[k] ? "checked" : ""}><i></i></label>`;
    return `<div class="phead"><div><h1>Online now</h1><p>${others ? `${many(others, "other person", "other people")} on the Play page` : "Nobody else is here right now"}</p></div><a class="btn" href="/play?lobby">Public lobby</a></div>
      <div class="pcols"><section aria-label="People"><div class="men">${H.people.map(row).join("")}</div></section>
      <aside><section><h2>Games</h2>${H.games.length ? `<div class="men">${H.games.map(game).join("")}</div>` : '<p class="none">No games between people right now.</p>'}</section>
      <section class="box"><h2>Lobby</h2>${sw("open", "Open to everyone", "Off: only you can post and accept requests.")}${X.info().where === "site" && X.ACC.on ? sw("guests", "Guests may play in the lobby", "Off: only people signed in with Google.") : ""}</section>
      ${H.removed.length ? `<section><h2>Removed</h2><div class="men">${H.removed.map(r => `<div class="man"><span class="what"><b><span>${X.esc(r.name)}</span></b><small>${day(r.ends)}</small></span><span class="do">${btn("restore", r.id, "Let back in")}</span></div>`).join("")}</div></section>` : ""}</aside></div>`;
  }

  /** Inside Tabula nobody can reach the lobby until this computer is online. */
  function linkHtml() {
    const i = X.info(), k = i.link || {}; if (i.where !== "host") return "";
    if (k.url) return `<p class="onair"><i></i><span>Open to the internet. Whoever has your link can come in.</span><button class="btn small gold" data-h="copy">Copy the link</button><button class="quiet" data-h="offline">Go offline</button></p>`;
    if (k.starting) return '<p class="onair wait1"><i></i><span>Making your link. It is shown once it works.</span></p>';
    if (!k.cloudflared) return '<p class="onair off"><i></i><span>Only this computer can reach the lobby. To get a link, first create a game under With a friend: Tabula then offers the one download it needs.</span></p>';
    return `<p class="onair off"><i></i><span>${k.error ? X.esc(k.error) : "Only this computer can reach the lobby. Go online to get a link for other people."}</span><button class="btn small gold" data-h="online">Go online</button></p>`;
  }
  let poll = 0;
  async function link(what) { try { await X.link(what); } catch (e) { X.toast("Tabula didn't answer."); } paint(); clearTimeout(poll); if ((X.info().link || {}).starting && $("#hallLink")) poll = setTimeout(() => link("status"), 900); }

  function paint() {
    if (!X) return; const you = H && live ? H.you : null, b = $("#btnPeople");
    b.hidden = !(you && you.owner); if (you && you.owner) put(b, `<i class="dot"></i><span>${H.online}<em> online</em></span>`);
    const small = $('.mode[data-mode="hall"] small'); if (small) small.textContent = H && H.requests.length ? many(H.requests.length, "open request", "open requests") : "Play someone online";
    put($("#hallCount"), H && live ? `<i class="dot"></i>${H.online} online` : ""); put($("#hallRows"), lobbyHtml()); put($("#hallLink"), linkHtml()); put($("#people"), peopleHtml());
    const f = $("#hallFine"); if (f) f.hidden = !!(you && you.owner);
    const s = $("#start"); if (s && s.dataset.hall) { s.textContent = mine() ? "Change my request" : "Post a request"; s.disabled = !(you && you.may); }
    card(H && live ? H.you.invite : null);
  }
  /** An invitation from the owner: in the corner, so a game against a bot can go on. */
  function card(a) {
    let c = $("#invited"); if (!a) { if (c) c.remove(); heard = ""; return; } if (heard === a.id && c) return;
    if (!c) { c = document.createElement("div"); c.id = "invited"; c.setAttribute("role", "alert"); document.body.appendChild(c); } if (heard !== a.id) X.snd("chat"); heard = a.id; const g = X.GU.of(a.variant);
    put(c, `<span class="face big">${X.ACC.face(a.photo, a.name)}</span><div><b>${X.esc(a.name)}${X.ACC.elo(a.elo)} invites you</b><small>${g.name}, ${clock(a.clock)}, ${yours(a.color)}${a.weights ? `, ${window.PlayDrawbacks.said(a.weights, true)}` : ""}</small></div><div class="row">${btn("no", a.id, "Not now")}${btn("yes", a.id, "Play", "gold")}</div>`);
  }

  // ================================================================ the owner's two questions
  const chips = (k, list, on) => `<div class="chips" data-pick="${k}">${list.map(([v, n]) => `<button class="chip ${v === on ? "on" : ""}" type="button" data-val="${v}">${n}</button>`).join("")}</div>`;
  const picking = (box, got) => box.addEventListener("click", e => { const c = e.target.closest("[data-pick] .chip"); if (!c) return; got[c.parentNode.dataset.pick] = c.dataset.val; c.parentNode.querySelectorAll(".chip").forEach(x => x.classList.toggle("on", x === c)); });
  function inviting(p) {
    const D = window.PlayDrawbacks, got = { clock: X.L.tc, color: "r" }; let w = D.weights(X.L); const heavy = () => D.stage({ weights: w, mode: "friend" }), s = X.sheet(`<h3>Invite ${X.esc(p.name)}</h3><div class="opt"><span>Game</span><select class="field" aria-label="Game">${["standard", ...X.GU.SHELVES[0][2], ...Object.keys(X.E.VARS).filter(v => v !== "standard")].map(v => `<option value="${v}" ${v === X.L.variant ? "selected" : ""}>${X.GU.of(v).name}</option>`).join("")}</select></div>
      <div class="opt"><span>Clock</span>${chips("clock", X.TCS.map(t => [t, t === "none" ? "None" : t]), got.clock)}</div><div class="opt"><span>You play</span>${chips("color", [["w", "White"], ["r", "Random"], ["b", "Black"]], "r")}</div><div data-heavies></div>
      <div class="row end"><button class="btn" data-close>Cancel</button><button class="btn gold" data-go>Send the invitation</button></div>`, "small");
    const v = s.box.querySelector("select"), show = () => (s.box.querySelector("[data-heavies]").innerHTML = v.value === "drawback" ? heavy() : ""); v.onchange = show; show(); s.box.addEventListener("click", e => { const b = e.target.closest("[data-heavy] [data-w]"); if (b) { w = D.pair(w, +b.parentNode.dataset.heavy, b.dataset.w); show(); } });
    picking(s.box, got); s.box.querySelector("[data-go]").onclick = () => { if (send({ type: "invite", to: p.id, variant: v.value, ...got, ...(v.value === "drawback" ? { weights: w } : {}) })) { s.close(); X.toast(`Invitation sent. ${p.name} has a minute to answer.`); } };
  }
  function removing(p) {
    const got = { secs: "600" }, s = X.sheet(`<h3>Remove ${X.esc(p.name)}?</h3><p>Their page closes, and a game they are playing against somebody is lost for them.${p.signed ? "" : " A guest is known by the browser and, for up to a day, by the internet address, which others in the same home may share."}</p><div class="opt"><span>For how long</span>${chips("secs", [["600", "10 minutes"], ["86400", "1 day"], ["0", "Until I let them back"]], "600")}</div>
      <div class="row end"><button class="btn" data-close>Cancel</button><button class="btn danger" data-go>Remove</button></div>`, "small");
    picking(s.box, got); s.box.querySelector("[data-go]").onclick = () => { if (send({ type: "remove", id: p.id, secs: +got.secs })) s.close(); };
  }

  document.addEventListener("click", async e => {
    const b = e.target.closest("[data-h]"); if (!b || !X) return; const k = b.dataset.h, id = b.dataset.id, who = H && (H.people || []).find(p => p.id === id);
    if (k === "invite") { if (who) inviting(who); } else if (k === "remove") { if (who) removing(who); }
    else if (k === "end") { if (await X.ask("End this game?", "It closes for both players, without a result.", "End it")) send({ type: "end", code: id }); }
    else if (k === "uninvite") send({ type: k, to: id });
    else if (k === "copy") X.copy(`${X.info().link.url}/play?lobby`, "Link copied."); else if (k === "online" || k === "offline") { b.disabled = true; link(k === "online" ? "start" : "stop"); }
    else send({ type: k, id });
  });
  document.addEventListener("change", e => { const k = e.target.dataset && e.target.dataset.sw; if (k && !send({ type: "switch", [k]: e.target.checked })) e.target.checked = !e.target.checked; });

  return {
    me, paint, changed, again,
    init(x) { X = x; connect(); },
    /** Where on the page this visitor is now. */
    at(p) { if (place !== p) { place = p; if (X) changed(); } if (X) { paint(); if ($("#hallLink") && X.info().where === "host") link("status"); } },
    post(o) { if (send({ type: "post", ...o })) { X.toast("Your request is in the lobby. You can play a bot while you wait."); const h = $("#hallBox"); if (h) h.scrollIntoView({ behavior: "smooth", block: "nearest" }); } },
    /** The lobby above the games. */
    box: '<section class="hallbox" id="hallBox" aria-label="Public lobby"><header><h2>Public lobby</h2><span id="hallCount"></span></header><div id="hallLink"></div><div id="hallRows" aria-live="polite"></div></section>',
    get owner() { return !!(H && H.you.owner); },
  };
})();
