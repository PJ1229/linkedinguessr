// LinkedInGuessr client. Plain ES modules, no build step.
import { fmtYears, clueBadge, yearsFromWhen } from "/importer.js";
import { rankLine, socialProof, untilMidnightDetroit, firstGameCard, clubStanding, inviteLine } from "/growth.js";
import { weekDots, FREEZE_EVERY } from "/streak.js";
const $app = document.getElementById("app");
const store = {
  get token() { return localStorage.getItem("lg_token"); },
  set token(v) { v ? localStorage.setItem("lg_token", v) : localStorage.removeItem("lg_token"); },
  get game() { return sessionStorage.getItem("lg_game"); },
  set game(v) { v ? sessionStorage.setItem("lg_game", v) : sessionStorage.removeItem("lg_game"); },
  get invite() { return sessionStorage.getItem("lg_invite"); },
  set invite(v) { v ? sessionStorage.setItem("lg_invite", v) : sessionStorage.removeItem("lg_invite"); }
};
let config = null;
let account = undefined; // undefined = not loaded yet, null = guest

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = n => Math.round(n).toLocaleString("en-US");
const initials = name => String(name || "?").split(/\s+/).map(w => w[0]).join("").slice(0, 2).toUpperCase();
const yrs = fmtYears;

async function api(path, { method = "GET", body } = {}) {
  const headers = { "content-type": "application/json" };
  if (store.token) headers.authorization = `Bearer ${store.token}`;
  const res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { data, status: res.status });
  return data;
}

function toast(msg) {
  const t = document.createElement("div");
  t.className = "toast"; t.textContent = msg; document.body.append(t);
  setTimeout(() => t.remove(), 2200);
}

const inviteLink = code => `${location.origin}/p?invite=${code}`;
const loginUrl = () => `/api/auth/linkedin/start${store.invite ? `?invite=${encodeURIComponent(store.invite)}` : ""}`;
function authChip() {
  if (account) return `<a class="chip signin" href="#/me" aria-label="Your account">${account.picture ? `<img src="${esc(account.picture)}" alt="" referrerpolicy="no-referrer">` : ""}${esc(account.firstName)}</a>`;
  if (config?.linkedinLogin) return `<a class="chip signin" href="${esc(loginUrl())}">Sign in with LinkedIn</a>`;
  return "";
}
function shell(inner, { status = "" } = {}) {
  $app.innerHTML = `<div class="stage" aria-hidden="true"></div>
  <header class="topbar"><a class="brand" href="#/"><img src="/favicon.svg" alt=""><span>LinkedIn<b>Guessr</b></span></a>${status || authChip()}</header>${inner}`;
}

function statusBox(round, total, score, niche) {
  return `<div><div class="status" role="status">
    <div><small>Round</small><strong>${round}/${total}</strong></div>
    <div><small>Score</small><strong>${fmt(score)}</strong></div></div>
    ${niche ? `<div style="text-align:right"><span class="niche ${niche.multiplier > 1 ? "" : "muted"}" title="Niche bonus">${niche.multiplier > 1 ? `×${niche.multiplier} niche bonus · ` : ""}${esc(niche.label)}</span></div>` : ""}</div>`;
}

// ---------------- streaks (device only) ----------------
const streakStore = {
  read() { try { return JSON.parse(localStorage.getItem("lg_daily") || "{}"); } catch { return {}; } },
  write(v) { localStorage.setItem("lg_daily", JSON.stringify(v)); },
  dayBefore(day) { const [y, m, d] = day.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10); },
  // Any daily (Global or Local) keeps the streak alive; only the Global daily's score is remembered for the home button.
  record(day, score, isGlobal = true) {
    const s = this.read();
    const first = s.last !== day;
    let streak = s.streak || 0;
    if (first) streak = s.last === this.dayBefore(day) ? streak + 1 : 1;
    const scores = { ...(s.scores || {}) };
    if (isGlobal && scores[day] == null) scores[day] = score;
    const days = [...new Set([...(s.days || []), day])].sort().slice(-14);
    const next = { last: day, streak, best: Math.max(s.best || 0, streak), scores, days };
    this.write(next); return next;
  },
  current(day) { const s = this.read(); const alive = s.last === day || s.last === this.dayBefore(day); return { streak: alive ? s.streak || 0 : 0, today: s.scores?.[day] ?? null, best: s.best || 0, days: s.days || [], last: s.last }; }
};

// Seven dots (played / freeze-covered / missed / today) plus one line about the freeze. Guests see dots too; freezes need an account because they live on the server.
function weekDotsHtml(week, streak, sr, signedIn) {
  const L = d => "SMTWTFS"[new Date(d + "T12:00:00Z").getUTCDay()];
  const dots = week.map(w => `<span class="wd ${w.state}" title="${esc(w.day)}${w.state === "frozen" ? " (freeze)" : ""}">${w.state === "frozen" ? "❄️" : L(w.day)}</span>`).join("");
  const note = sr?.usedFreeze ? "❄️ Your streak freeze saved yesterday" : sr?.earned ? "❄️ You earned a streak freeze: it covers one missed day"
    : signedIn ? (sr?.freezes ? "❄️ Streak freeze ready: it covers one missed day" : `Streak freeze at ${(Math.floor(streak / FREEZE_EVERY) + 1) * FREEZE_EVERY} days`)
    : "Sign in to bank a streak freeze";
  return `<div class="week" aria-label="Last 7 days">${dots}</div><div class="wnote">${esc(note)}</div>`;
}

// Club vs club today (real averages and counts), or just the club links until someone has played.
function clubBoardHtml(clubs, mine) {
  if (!clubs.length) return "";
  const { ranked, idle } = clubStanding(clubs);
  if (!ranked.length) return `<p class="clubs">UMich clubs: ${clubs.map(c => `<a href="#/club/${esc(c.key)}">${esc(c.name)}</a>`).join(" · ")}</p>`;
  return `<section class="board clubvs" aria-label="Club vs club today"><h2>Club vs club · today</h2><ol>${ranked.map((c, i) => `<li class="${c.key === mine ? "you" : ""}"><span class="rk">${i + 1}</span><a class="nm" href="#/club/${esc(c.key)}">${esc(c.short || c.name)}</a><span class="avg"><b>${fmt(c.today.avg)}</b> avg · ${c.today.players} played</span></li>`).join("")}${idle.map(c => `<li class="idle"><span class="rk">–</span><a class="nm" href="#/club/${esc(c.key)}">${esc(c.short || c.name)}</a><span class="avg">no one yet</span></li>`).join("")}</ol></section>`;
}

// ---------------- home ----------------
// Two ways to play: For You (your own profile decides who you get) and one Daily. Clubs are links (/c/shift), not modes.
async function home() {
  const n = config?.playableCount ?? 0;
  const st = streakStore.current(config.day);
  if (account) { st.streak = account.streak; if (account.playedToday && st.today == null) st.today = 0; }
  let daily = null;
  try { daily = await api("/api/daily"); } catch { /* optional */ }
  const ready = account?.profileStatus === "active";
  // Already finished today's Daily on this device: the button opens your results (LinkedIn Games' "Results" vs "Solve") instead of replaying the same five people.
  const done = !!dailyDoneId(config.day) && st.today != null;
  const invited = store.invite && !account ? `<p class="invitebar">🎉 A friend invited you. Play, then <a href="${esc(loginUrl())}">sign in with LinkedIn</a> to join their circle.</p>` : "";
  const sub = ready ? "People from your own career: where you've worked, studied and who you know."
    : account ? "Add your profile once and we'll pick people from your own career." : "Sign in with LinkedIn and we'll pick people from your own career.";
  const clubs = daily?.clubs || [];
  shell(`<main class="page">${invited}<section class="hero">
    <h1>Who is <span>this</span>?</h1>
    <p>Read a career one clue at a time and name the person. Fewer clues, more points.</p>
    ${n ? `<div class="row stack"><a class="btn yellow big" id="foryou" href="#/play?mode=foryou">Play For You</a><span class="cta-sub">${esc(sub)}</span>
      ${done ? `<a class="btn ghost done" id="daily" href="#/results" aria-label="Today's Daily #${config.dailyNumber} done, ${fmt(st.today ?? 0)} points. See results"><span class="chk" aria-hidden="true">✓</span> Daily #${config.dailyNumber} · ${fmt(st.today ?? 0)} pts <span class="pill">Results</span></a>`
        : `<a class="btn ghost" id="daily" href="#/play?mode=daily">Today's Daily #${config.dailyNumber}${st.today != null ? ` · ${fmt(st.today)} pts` : ""}</a>`}</div>
    <p class="streak">${st.streak ? `🔥 ${st.streak}-day streak${st.today != null ? " · come back tomorrow to keep it" : " · play today's daily to keep it"}${account?.freezes ? " · ❄️ freeze ready" : ""}` : ""}</p>
    <p class="proof"><b>${esc(socialProof(daily?.playedToday ?? 0))}</b> · new daily in <span id="cdh">${untilNextDaily()}</span></p>`
      : `<div class="empty"><b>The deck is being set up.</b><br>Add your profile and you'll be in the first games.</div>`}
    ${!ready && !account && config.linkedinLogin ? `<p class="soft"><a href="${esc(loginUrl())}">Sign in with LinkedIn</a> to unlock For You. Guests can play the Daily right away.</p>` : ""}
    ${account && !ready ? `<p class="soft"><a href="#/me">Add your career steps</a> to unlock For You.</p>` : ""}
    ${clubBoardHtml(clubs)}
    </section>
    <p class="foot">${n ? `${fmt(n)} people in the deck · ` : ""}${store.token ? `<a href="#/me">Your profile</a>` : `<a href="#/join">Add your profile</a>`} · <a href="#/privacy">Privacy</a> · Not affiliated with LinkedIn.</p>
  </main>`);
  document.getElementById("foryou")?.addEventListener("click", () => { store.game = null; });
  document.getElementById("daily")?.addEventListener("click", () => { if (!done) store.game = null; });
  const tick = () => { const el = document.getElementById("cdh"); if (!el) return; el.textContent = untilNextDaily(); setTimeout(tick, 1000); };
  tick();
}

// "Is this you?": the server found exactly one confident name match in the pool. One tap links it (read-only) and turns on For You. Never automatic.
async function matchCard(el) {
  let r; try { r = await api("/api/auth/match"); } catch { return; }
  if (!el || !r.match || r.claimed) return;
  const m = r.match;
  el.innerHTML = `<div class="matchcard"><span class="lbl">Is this you?</span><div class="who"><strong>${esc(m.name)}</strong><span>${esc([m.role, m.org].filter(Boolean).join(" · "))}</span></div>
    <div class="row stack"><button type="button" class="btn yellow big" id="yesme">Yes, that's me</button><button type="button" class="linkbtn" id="notme">Not me</button></div></div>`;
  el.querySelector("#notme").onclick = () => { el.innerHTML = ""; };
  el.querySelector("#yesme").onclick = async e => {
    e.target.disabled = true;
    try { await api("/api/auth/claim", { method: "POST", body: { profileId: m.id } }); store.game = null; location.hash = "#/play?mode=foryou"; }
    catch (err) { toast(err.message); e.target.disabled = false; }
  };
}

// For You needs your own profile. This doubles as the import funnel.
function forYouGate(v) {
  const signedIn = !!account || v?.signedIn;
  shell(`<main class="page"><section class="hero gate">
    <h1>For <span>You</span></h1>
    <p>${signedIn ? "Add your career steps and we'll build rounds from people who share your employers, school, clubs and field." : "Sign in with LinkedIn, add your profile in about 10 seconds, and we'll build rounds from people who share your employers, school, clubs and field."}</p>
    <div id="matchcard"></div>
    <div class="row stack">${signedIn ? `<a class="btn yellow big" href="#/me">Add my profile</a>` : config.linkedinLogin ? `<a class="btn yellow big" href="${esc(loginUrl())}">Sign in with LinkedIn</a>` : `<a class="btn yellow big" href="#/join">Add my profile</a>`}
      <a class="btn ghost" href="#/play?mode=daily">Play today's Daily instead</a></div>
  </section></main>`);
  if (signedIn) matchCard(document.getElementById("matchcard"));
}

let view = null, choice = null, playKey = "", beatTarget = null;

async function play(params = new URLSearchParams()) {
  const booted = boot();
  let mode = params.get("mode") === "daily" ? "daily" : params.get("mode") === "local" ? "local" : params.get("mode") === "foryou" ? "foryou" : "solo";
  // Old Local-daily links still work: same school + field, now played as the one Daily (club links keep their own bucket).
  if (mode === "local" && !params.get("club") && params.get("school")) { params = new URLSearchParams(params); params.set("mode", "daily"); mode = "daily"; history.replaceState(null, "", `#/play?${params}`); }
  const code = params.get("c") || "";
  // A challenge link to a daily carries the sender's score and the daily number (never a name): it only counts while that daily is the one being played.
  beatTarget = (mode === "daily" || mode === "local") && Number(params.get("beat")) > 0 ? { score: Math.round(Number(params.get("beat"))), d: params.get("d") || "" } : null;
  const school = params.get("school") || "", fieldPick = params.get("field") || "", club = mode === "local" ? (params.get("club") || "").toLowerCase().replace(/[^a-z0-9-]/g, "") : "";
  if (mode === "local" && school) { try { localStorage.setItem("lg_school", school); localStorage.setItem("lg_field", fieldPick || "tech"); } catch { /* ignore */ } }
  playKey = mode === "foryou" ? `foryou:${params.get("club") || ""}` : mode === "daily" ? (school ? `local:${school}:${fieldPick}` : "daily") : mode === "local" ? (club ? `club:${club}` : `local:${school}:${fieldPick}`) : code ? `c:${code}` : "solo";
  try {
    let saved = null;
    try { saved = JSON.parse(store.game || "null"); } catch { /* ignore */ }
    view = saved && saved.key === playKey ? await api(`/api/games/${saved.id}`).catch(() => null) : null;
    if (!view || view.finished && !view.summary) view = null;
    if (!view) {
      const body = mode === "foryou" ? { mode: "foryou", club: (params.get("club") || "").toLowerCase().replace(/[^a-z0-9-]/g, "") || undefined } : mode === "daily" ? (school ? { mode: "daily", school, field: fieldPick || "tech" } : { mode: "daily" }) : mode === "local" ? (club ? { mode: "local", club } : { mode: "local", school, field: fieldPick }) : code ? { challenge: code } : {};
      view = await api("/api/games", { method: "POST", body });
      if (view.empty) { await booted; store.game = null; config.playableCount = 0; return home(); }
      if (view.needProfile) { await booted; store.game = null; return forYouGate(view); }
    }
    store.game = JSON.stringify({ key: playKey, id: view.gameId });
    await booted;
    renderGame();
  } catch (e) { shell(`<main class="page"><div class="panel"><h1>Couldn't start a game</h1><p class="sub">${esc(e.message)}</p><a class="btn" href="#/">Back</a></div></main>`); }
}


// First round of a daily: explain the niche bonus once (dismissible, remembered on this device).
function nicheHint(r) {
  if (view.mode !== "daily" || r.index !== 1) return "";
  let seen = false; try { seen = localStorage.getItem("lg_niche_seen") === "1"; } catch { /* private mode */ }
  const ms = Object.values(view.daily?.mult || {}), top = ms.length ? Math.max(...ms) : 2;
  const beat = beatTarget && String(view.daily.number) === String(beatTarget.d || view.daily.number) ? ` A friend scored <b>${fmt(beatTarget.score)}</b>: can you beat it?` : "";
  if (seen && !beat) return "";
  const here = r.niche?.multiplier > 1 ? `This one: ×${r.niche.multiplier}.` : "This one: ×1.0.";
  return `<div class="nichehint" id="nichehint"><span><b>Niche bonus:</b> lesser-known people pay more, up to ×${top.toFixed(1).replace(/\.0$/, "")} today. ${here}${beat}</span><button type="button" class="x" id="nhx" aria-label="Dismiss">✕</button></div>`;
}
function wireNicheHint() {
  document.getElementById("nhx")?.addEventListener("click", () => { try { localStorage.setItem("lg_niche_seen", "1"); } catch { /* ignore */ } document.getElementById("nichehint")?.remove(); });
}

function stepCard(s, i) {
  if (s.kind === "clue") return clueCard({ ...s, order: i + 1 });
  if (s.kind === "field") return `<div class="clue" data-n="${i + 1}"><span class="yrs">Field</span><h3>${esc(s.value)}</h3><p>Their world</p></div>`;
  if (s.kind === "tags") return `<div class="clue" data-n="${i + 1}"><span class="yrs">Tags</span><div class="tagrow">${s.value.map(t => `<span>${esc(t)}</span>`).join("")}</div></div>`;
  return `<div class="clue" data-n="${i + 1}"><span class="yrs">Bio</span><p class="bioq">“${esc(s.value)}”</p></div>`;
}

function renderGame() {
  if (view.finished) return renderSummary(view.summary);
  if (view.round.missing) {
    shell(`<main class="page"><div class="panel"><h1>This person asked to be removed</h1><p class="sub">Skipping them.</p><button class="btn" id="skip">Next</button></div></main>`, { status: statusBox(view.round.index, view.round.total, view.round.score, null) });
    document.getElementById("skip").onclick = async () => { view = await api(`/api/games/${view.gameId}/next`, { method: "POST" }); renderGame(); };
    return;
  }
  if (view.reveal) return renderReveal();
  const r = view.round;
  choice = null;
  document.body.classList.remove("kb");
  const last = r.steps[r.steps.length - 1] || {};
  const kbText = last.kind === "clue" ? `${last.title || ""}${last.org ? " · " + last.org : ""}` : Array.isArray(last.value) ? last.value.join(", ") : String(last.value || "");
  const locked = r.available - r.revealed;
  const cards = r.steps.map((s, i) => stepCard(s, i)).join("") +
    Array.from({ length: locked }, (_, i) => `<div class="clue locked" data-n="${r.revealed + i + 1}"><h3>Locked clue</h3><p>Unlock it for fewer points</p></div>`).join("") +
    `<div class="clue mystery" data-n="?"><h3>Who is this?</h3><p>Type their name, like “Maya R.”</p></div>`;
  const drop = Math.max(0, r.potential.typed - r.potential.next);
  const banner = view.mode === "foryou" ? "For you" : view.mode === "daily" ? (view.daily.club ? `${view.daily.label} daily` : view.daily.kind === "local" ? `Daily · ${view.daily.label}` : `Daily #${view.daily.number} · Top tech people`) : view.mode === "challenge" ? "Friend challenge" : "";
  const hint = nicheHint(r);
  shell(`<main class="play" id="main">
      <div class="prompt"><div class="kicker">${banner ? `${esc(banner)} · ` : ""}${view.deck && r.index <= view.deck.circle ? "From your circle · " : ""}Round ${r.index} of ${r.total} · Clue ${r.revealed} of ${r.available}</div><h1>Who is this?</h1>${hint}</div>
      <section class="path" aria-label="Clues, earliest first">${cards}</section>
    </main>
    <button class="cluebtn" id="clue" ${locked ? "" : "disabled"}>＋ Next clue <small>${locked ? `−${fmt(drop)} pts` : "none left"}</small></button>
    <form class="guess open" id="guess" autocomplete="off">
      <div class="kbclue" aria-hidden="true"><b>Clue ${r.revealed}</b> ${esc(kbText)}</div>
      <button type="button" class="grab" id="grab" aria-expanded="true">Make your guess</button>
      <div class="sugg" id="sugg" role="listbox" hidden></div>
      <div class="typed"><input id="typed" name="typed" maxlength="60" placeholder="Type a name…" aria-label="Type their name" autocapitalize="words" spellcheck="false" enterkeyhint="go"><button class="guessbtn" id="go" disabled>Guess</button></div>
      <div class="hint"><span>Type: <b>${fmt(r.potential.typed)}</b></span><button type="button" class="linkbtn" id="showopts">Pick from 4 · ${fmt(r.potential.choice)}</button></div>
      <div class="opts" id="opts" role="group" aria-label="Name choices" hidden>${r.options.map(o => `<button type="button" class="opt" data-id="${esc(o.id)}" ${r.eliminated.includes(o.id) ? "disabled" : ""}>${esc(o.label)}</button>`).join("")}</div>
      <button type="button" class="linkbtn dim" id="giveup">I give up</button>
    </form>`, { status: statusBox(r.index, r.total, r.score, r.niche) });
  wireNicheHint();

  const form = document.getElementById("guess"), go = document.getElementById("go"), typed = document.getElementById("typed"), sugg = document.getElementById("sugg");
  const opts = document.getElementById("opts");
  const sync = () => { go.disabled = !typed.value.trim(); };
  // Phone keyboard open: shrink the guess sheet to the input + a one-line reminder of the current clue so the clue stays readable.
  const vv = window.visualViewport;
  if (window.__kbSync && vv) vv.removeEventListener("resize", window.__kbSync);
  const kbSync = () => document.body.classList.toggle("kb", !!vv && vv.height < 600 && document.activeElement === typed);
  window.__kbSync = kbSync; vv?.addEventListener("resize", kbSync);
  typed.addEventListener("focus", () => setTimeout(kbSync, 150)); typed.addEventListener("blur", () => setTimeout(kbSync, 80));
  let seq = 0, timer = null;
  const hideSugg = () => { sugg.hidden = true; sugg.innerHTML = ""; };
  typed.addEventListener("input", () => {
    sync(); clearTimeout(timer);
    const q = typed.value.trim();
    if (q.length < 2) return hideSugg();
    timer = setTimeout(async () => {
      const mine = ++seq;
      try {
        const d = await api(`/api/names?q=${encodeURIComponent(q)}`);
        if (mine !== seq) return;
        if (!d.names.length && d.didYouMean) { sugg.innerHTML = `<span class="dym">Did you mean</span><button type="button" role="option" class="sg">${esc(d.didYouMean)}</button><span class="dym">?</span>`; sugg.hidden = false; return; }
        if (!d.names.length) return hideSugg();
        sugg.innerHTML = d.names.map(n => `<button type="button" role="option" class="sg">${esc(n)}</button>`).join(""); sugg.hidden = false;
      } catch { hideSugg(); }
    }, 120);
  });
  sugg.addEventListener("mousedown", e => e.preventDefault());
  sugg.addEventListener("click", e => { const b = e.target.closest(".sg"); if (!b) return; typed.value = b.textContent; hideSugg(); sync(); typed.focus(); });
  document.getElementById("grab").addEventListener("click", e => { const open = form.classList.toggle("open"); e.currentTarget.setAttribute("aria-expanded", String(open)); });
  document.getElementById("showopts").addEventListener("click", () => { opts.hidden = !opts.hidden; });

  const submit = async body => {
    go.disabled = true;
    try {
      const prev = view.round.revealed;
      view = await api(`/api/games/${view.gameId}/guess`, { method: "POST", body });
      const fb = view.feedback;
      if (fb?.status === "need-initial") { toast(fb.message); renderGame(); return; }
      if (fb?.status === "wrong") { renderGame(); toast("Not them · new clue unlocked"); document.getElementById("guess")?.classList.add("shake"); return; }
      renderGame();
    } catch (err) { toast(err.message); sync(); }
  };
  form.addEventListener("submit", e => { e.preventDefault(); if (!go.disabled) submit({ mode: "typed", text: typed.value.trim() }); });
  opts.addEventListener("click", e => { const b = e.target.closest(".opt"); if (b && !b.disabled) submit({ mode: "choice", optionId: b.dataset.id }); });
  document.getElementById("giveup").addEventListener("click", async () => {
    try { view = await api(`/api/games/${view.gameId}/giveup`, { method: "POST" }); renderGame(); } catch (err) { toast(err.message); }
  });
  document.getElementById("clue").addEventListener("click", async () => {
    try { view = await api(`/api/games/${view.gameId}/clue`, { method: "POST" }); renderGame(); document.querySelector(".clue:not(.locked):not(.mystery):last-of-type")?.scrollIntoView({ behavior: "smooth", block: "center" }); }
    catch (err) { toast(err.message); }
  });
}

function clueCard(c, cls = "") {
  const desc = c.desc ? descBlock(c.desc) : "";
  return `<div class="clue ${cls}" data-n="${c.order}"><span class="yrs${c.when ? " dates" : ""}">${esc(clueBadge(c))}</span><h3>${esc(c.title)}</h3>${c.org ? `<p class="org"><b>${esc(c.org)}</b></p>` : ""}${desc}</div>`;
}

// Role descriptions, verbatim; long ones are cut at a word boundary with Show more.
function descBlock(text) {
  const LIM = 180;
  if (text.length <= LIM) return `<p class="desc">${esc(text)}</p>`;
  let cut = text.slice(0, LIM); const sp = cut.search(/\s\S*$/); if (sp > 100) cut = cut.slice(0, sp);
  cut = cut.replace(/[\s,;:\-–—]+$/, "");
  return `<p class="desc" data-full="${esc(text)}" data-short="${esc(cut)}…"><span class="dtxt">${esc(cut)}…</span> <button type="button" class="more">Show more</button></p>`;
}
document.addEventListener("click", e => {
  const b = e.target.closest?.(".desc .more"); if (!b) return;
  const p = b.closest(".desc"), open = b.dataset.open === "1";
  p.querySelector(".dtxt").textContent = open ? p.dataset.short : p.dataset.full;
  b.dataset.open = open ? "0" : "1"; b.textContent = open ? "Show more" : "Show less";
});

function renderReveal() {
  const { reveal: rv, round: r } = view;
  const p = rv.profile, res = rv.result;
  const max = 5000 * rv.niche.multiplier;
  const last = r.index >= r.total;
  const source = p.source === "public" ? "Public figure" : p.source === "signup" ? "Opted in through sign-up" : p.source === "seed" ? "Opted in as a connection" : "Dev fixture";
  const verdict = res.solved
    ? `<b>${res.revealed === 1 ? "First clue! " : "Got them. "}</b>${res.mode === "choice" ? "You picked the right name" : "You named them"} with ${res.revealed} of ${res.steps} clue${res.steps === 1 ? "" : "s"}.${res.typed ? ` <span class="fixed">Close enough: you typed “${esc(res.typed)}”, they’re <mark>${esc(p.name)}</mark>. Full points.</span>` : ""}`
    : `<b>Stumped.</b> They were ${esc(p.name)}. ${res.revealed} of ${res.steps} clues used.`;
  const st = rv.stats ? `<p class="stumpstat">${rv.stats.stumpedPct}% of players get stumped by this one${rv.stats.avgClues ? ` · solved in ${rv.stats.avgClues} clues on average` : ""}.</p>` : "";
  shell(`<section class="result ${res.solved ? "win" : "lose"}" aria-label="Round result">
    <div class="top"><div class="inner">
      <div class="who burst"><div class="avatar">${esc(initials(p.name))}</div>
        <div><h2>${esc(p.name)}</h2><p>${esc(p.field || "")}${p.field ? " · " : ""}${esc(source)}</p></div>
        <div class="links">${p.linkedinUrl ? `<a class="chip li" href="${esc(p.linkedinUrl)}" target="_blank" rel="noopener noreferrer nofollow">View on LinkedIn ↗</a>` : ""}
          ${p.sourceUrl ? `<a class="chip li" href="${esc(p.sourceUrl)}" target="_blank" rel="noopener noreferrer">Source: ${esc(p.sourceLabel || "Wikipedia")} ↗</a>` : `<button class="linkbtn" id="removeme">Is this you? Remove me</button>`}</div></div>
      ${p.bio ? `<p class="revbio">“${esc(p.bio)}”</p>` : ""}
      <section class="path">${p.clues.map(c => clueCard(c)).join("")}</section>
    </div></div>
    <div class="bottom"><div class="inner">
      <div class="pts"><div class="big" id="ptsnum">0</div><div class="of">of ${fmt(max)} points${rv.niche.multiplier > 1 && res.solved ? ` · ×${rv.niche.multiplier} niche bonus (${esc(rv.niche.label)})` : ""}</div></div>
      <div class="bar" aria-hidden="true"><i id="bar-base"></i><i class="bonus" id="bar-bonus"></i></div>
      <p class="verdict">${verdict}</p>${rv.why ? `<p class="why">✨ ${esc(rv.why)}</p>` : ""}${st}
      <div class="row"><button class="btn" id="next">${last ? "See results" : "Next round"}</button></div>
    </div></div></section>`, { status: statusBox(r.index, r.total, r.score, null) });
  requestAnimationFrame(() => setTimeout(() => {
    const bb = document.getElementById("bar-bonus"), ba = document.getElementById("bar-base"), num = document.getElementById("ptsnum");
    if (!bb || !ba || !num) return; // navigated away already
    bb.style.width = res.points - res.base ? `${(res.points / max) * 100}%` : "0";
    ba.style.width = `${(res.base / max) * 100}%`; ba.style.zIndex = 1;
    countUp(num, res.points);
  }, 60));
  document.getElementById("next").addEventListener("click", async () => {
    try { view = await api(`/api/games/${view.gameId}/next`, { method: "POST" }); window.scrollTo(0, 0); renderGame(); } catch (e) { toast(e.message); }
  });
  document.getElementById("removeme")?.addEventListener("click", () => removalModal(p));
}

function countUp(el, to, ms = 1100) {
  const t0 = performance.now();
  const step = t => { if (!el.isConnected) return; const k = Math.min(1, (t - t0) / ms); el.textContent = fmt(to * (1 - Math.pow(1 - k, 3))); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}

// Today's finished global Daily on this device (game id only; the summary is re-read from the server, which is idempotent for finished games).
const dailyDoneId = day => { try { const d = JSON.parse(localStorage.getItem("lg_daily_game") || "null"); return d && d.day === day ? d.id : null; } catch { return null; } };
async function dailyResults() {
  const id = dailyDoneId(config.day);
  const v = id ? await api(`/api/games/${encodeURIComponent(id)}`).catch(() => null) : null;
  if (!v?.finished || !v.summary?.daily) { location.hash = "#/play?mode=daily"; return; }
  view = v; lastGameId = v.gameId;
  renderSummary({ ...v.summary, __counted: true, __reopened: true });
}

// One row per round: a 🟨 for each clue before the one that cracked it, then 🟩 (typed), 🟦 (picked) or 🟥 (stumped). Never a name.
const rowGlyphs = r => {
  const used = Math.max(1, r.revealed);
  return Array.from({ length: used }, (_, i) => (i < used - 1 ? "🟨" : r.solved ? (r.mode === "choice" ? "🟦" : "🟩") : "🟥")).join("");
};

let lastGameId = null;
function renderSummary(s) {
  lastGameId = view?.gameId || lastGameId;
  store.game = null;
  const pct = s.max ? s.score / s.max : 0;
  let streakLine = "", streakN = 0, weekHtml = "";
  try { if (s.daily && s.daily.kind !== "local" && !s.daily.club && lastGameId) localStorage.setItem("lg_daily_game", JSON.stringify({ day: s.daily.day, id: lastGameId })); } catch { /* private mode */ }
  try { if (!s.__counted) { localStorage.setItem("lg_games", String(Number(localStorage.getItem("lg_games") || 0) + 1)); s.__counted = true; } } catch { /* private mode */ }
  if (s.daily) {
    const st = streakStore.record(s.daily.day, s.score, s.daily.kind !== "local");
    const sr = account ? s.daily.streak : null;   // signed in: the server's streak, freezes and week are the truth
    streakN = sr?.streak || st.streak;
    streakLine = `🔥 ${streakN}-day streak`;
    if (account && sr) { account.streak = sr.streak; account.freezes = sr.freezes; account.week = sr.week; }
    weekHtml = weekDotsHtml(sr?.week || weekDots(s.daily.day, st.days.join(","), "", s.daily.day, st.streak), streakN, sr, !!account);
  }
  const extra = [
    s.__reopened ? "Done for today. See you tomorrow!" : "",
    s.daily ? [s.daily.kind === "local" ? `Local daily · ${s.daily.label}` : "", rankLine(s.daily)].filter(Boolean).join(" · ") : "",
    streakLine,
    s.daily && beatTarget && String(s.daily.number) === String(beatTarget.d || s.daily.number) ? (s.score > beatTarget.score ? `You beat your friend’s ${fmt(beatTarget.score)}!` : s.score === beatTarget.score ? `Tied your friend’s ${fmt(beatTarget.score)}` : `Your friend scored ${fmt(beatTarget.score)}. Play again tomorrow to catch up.`) : "",
    s.challenge ? (s.score > s.challenge.creatorScore ? `You beat your friend’s ${fmt(s.challenge.creatorScore)}!` : s.score === s.challenge.creatorScore ? `Tied your friend’s ${fmt(s.challenge.creatorScore)}` : `Your friend scored ${fmt(s.challenge.creatorScore)}`) : ""
  ].filter(Boolean);
  shell(`<section class="result summary" aria-label="Final score">
    <div class="top" style="flex:0 0 auto"><div class="inner pts" style="color:#fff">
      <div class="kicker" style="color:var(--yellow);font-weight:700;letter-spacing:.08em;text-transform:uppercase;font-size:13px">${s.mode === "foryou" ? "For you" : s.daily ? (s.daily.club ? `${esc(s.daily.label)} daily` : `Daily #${s.daily.number}`) : "Game over"}</div>
      <div class="big" id="ptsnum">0</div><div style="color:var(--ink-2);margin-top:6px">of ${fmt(s.max)} possible${s.loggedIn || s.daily ? "" : " · sign up to earn niche bonuses"}</div>
      ${extra.map(x => `<div class="extra">${esc(x)}</div>`).join("")}
      ${weekHtml}
    </div></div>
    <div class="bottom" style="flex:1 0 auto"><div class="inner">
      <div class="bar"><i id="bar-base"></i></div>
      <div class="grid" aria-label="Clues used per round">${s.rounds.map(r => `<div class="grow">${rowGlyphs(r)}</div>`).join("")}</div>
      <table class="rounds"><thead><tr><th>#</th><th>Who</th><th style="text-align:right">Points</th></tr></thead><tbody>
      ${s.rounds.map((r, i) => `<tr><td>${i + 1}</td><td><b>${esc(r.name || "Skipped")}</b><br><small>${r.solved ? `Solved with ${r.revealed}/${r.steps} clues` : "Stumped"}${r.multiplier > 1 ? ` · ×${r.multiplier}` : ""}</small>
        <div class="mini"><i style="width:${Math.round((r.points / (5000 * r.multiplier)) * 100)}%"></i></div></td><td class="num">${fmt(r.points)}</td></tr>`).join("")}
      </tbody></table>
      <canvas class="share" id="card" width="1080" height="1920" aria-label="Share card"></canvas>
      ${s.daily ? dailyExtras(s) : ""}
      ${!account && config.linkedinLogin ? `<div class="promo"><b>Keep your streak and bring friends in.</b><span>Sign in with LinkedIn in one tap to save streaks, get your invite link, and play people from your circle.</span><a class="btn yellow" href="${esc(loginUrl())}">Sign in with LinkedIn</a></div>` : ""}
      ${s.daily ? `<p class="sub tiny" style="text-align:center">${s.daily.kind === "local" ? "" : "Come back tomorrow for a new Daily and keep your streak. "}The challenge link has no names in it: friends play the same five people and see your score to beat.</p>` : `<a class="btn yellow wide" href="#/play?mode=daily" id="todaycta">Play today's Daily #${config.dailyNumber} · Top tech people</a>`}
      ${account?.inviteCode ? `<div class="promo"><b>Bring friends into your circle</b><span>People who join through your link earn you a niche bonus: ×1.5 for 2nd connections, ×2 for 3rd and beyond.</span><span class="tally"><b>${esc(inviteLine(account.invited))}</b></span><div class="copy"><input type="text" readonly value="${esc(inviteLink(account.inviteCode))}" aria-label="Invite link"><button type="button" class="btn secondary" data-copy="${esc(inviteLink(account.inviteCode))}">Copy</button></div></div>` : ""}
      ${firstGameCard(localStorage) ? `<div class="promo clubcard" id="clubcard"><b>Challenge your club</b><span>Send today's five to your club or group chat. The link has no names in it.</span><div class="row"><button class="btn yellow" id="clubgo">Challenge them</button><button class="btn secondary" id="clubskip">Skip</button></div></div>` : ""}
      <div class="row"><button class="btn secondary" id="again">Play again</button>${store.token ? "" : `<a class="btn secondary" href="#/join">Add your profile</a>`}</div>
      <div class="actbar"><button class="btn yellow" id="share">${s.daily ? "Share &amp; challenge friends" : "Share"}</button>${s.daily ? "" : `<button class="btn" id="challenge">Challenge a friend</button>`}</div>
    </div></div></section>`, { status: "" });
  requestAnimationFrame(() => setTimeout(() => { const ba = document.getElementById("bar-base"), num = document.getElementById("ptsnum"); if (!ba || !num) return; ba.style.width = `${pct * 100}%`; countUp(num, s.score, 1400); }, 60));
  drawShareCard(document.getElementById("card"), { ...s, streakN });
  tickCountdown();
  document.getElementById("othercta")?.addEventListener("click", () => { store.game = null; });
  document.getElementById("again").addEventListener("click", () => { store.game = null; const to = s.mode === "foryou" ? "#/play?mode=foryou" : "#/play"; const same = location.hash === to; location.hash = to; if (same) play(); });
  document.getElementById("share").addEventListener("click", () => share(s, !!s.daily));
  wireCopy();
  document.getElementById("todaycta")?.addEventListener("click", () => { store.game = null; });
  document.getElementById("challenge")?.addEventListener("click", () => share(s, true));
  const clubDone = () => { try { localStorage.setItem("lg_clubcard", "done"); } catch { /* ignore */ } document.getElementById("clubcard")?.remove(); };
  document.getElementById("clubskip")?.addEventListener("click", clubDone);
  document.getElementById("clubgo")?.addEventListener("click", () => { clubDone(); share(s, true); });
}

// Challenge link for a daily: same people for everyone in that bucket today, plus my score to beat. No names anywhere; my invite code rides along when I'm signed in.
function dailyLink(s) {
  const d = s.daily;
  if (!d) return null;
  if (d.club) { const q = new URLSearchParams({ beat: String(s.score), d: String(d.number) }); if (account?.inviteCode) q.set("invite", account.inviteCode); return `${location.origin}/c/${d.club}?${q}`; }
  const q = new URLSearchParams(d.kind === "local" && d.school ? { mode: "local", school: d.school, field: d.field || "tech" } : { mode: "daily" });
  q.set("beat", String(s.score)); q.set("d", String(d.number));
  // beat/d also ride in the query string (before the #) so link previews can say "Can you beat 15,800?"; the game itself reads the hash.
  const pre = new URLSearchParams({ beat: String(s.score), d: String(d.number) }); if (account?.inviteCode) pre.set("invite", account.inviteCode);
  return `${location.origin}/p?${pre}#/play?${q}`;
}

// After a daily: today's board for this bucket, a countdown to the next daily, and a nudge to play the other daily.
const untilNextDaily = () => untilMidnightDetroit();
function dailyExtras(s) {
  const d = s.daily, local = d.kind === "local";
  const rows = (d.board || []).map(r => `<li class="${r.you ? "you" : ""}"><span class="rk">${r.rank}</span><span class="nm">${esc(r.you ? `${r.name === "Guest" ? "You" : r.name} (you)` : r.name)}</span><b>${fmt(r.score)}</b></li>`).join("");
  const youIn = (d.board || []).some(r => r.you);
  const board = rows ? `<section class="board" aria-label="Today's leaderboard"><h2>Today · ${esc(local ? d.label || "Local daily" : "Global daily")}</h2><ol>${rows}</ol>${youIn || !d.rank ? "" : `<p class="mine">You: #${d.rank} of ${d.players}</p>`}${d.players > 1 && youIn ? `<p class="mine">${d.players} players today</p>` : ""}</section>` : "";
  const st = streakStore.current(config.day);
  const other = `<a class="btn secondary wide" href="#/play?mode=foryou" id="othercta">${account?.profileStatus === "active" ? "Now play For You" : "Unlock For You: add your profile"}</a>`;
  return `${board}<div class="comeback"><span>Next daily in</span> <b id="cd">${untilNextDaily()}</b>${st.streak ? ` · keep your 🔥 ${st.streak}-day streak alive` : ""}</div>${other}`;
}
function tickCountdown() { const el = document.getElementById("cd"); if (!el) return; el.textContent = untilNextDaily(); setTimeout(tickCountdown, 1000); }
function shareText(s, link) {
  const head = s.daily ? (s.daily.club ? `LinkedInGuessr · Today's ${s.daily.label} daily` : s.daily.kind === "local" ? `LinkedInGuessr Local Daily${s.daily.label ? ` · ${s.daily.label}` : ""}` : `LinkedInGuessr Daily #${s.daily.number}`) : "LinkedInGuessr";
  return `${head} · ${fmt(s.score)} pts\n${s.rounds.map(rowGlyphs).join("\n")}\n${link ? "Same five people for everyone today. Can you beat me? " : ""}${link || (account?.inviteCode ? inviteLink(account.inviteCode) : location.origin)}`;
}

async function share(s, challenge) {
  let link = null;
  if (s.daily) link = dailyLink(s);
  else if (challenge) {
    try {
      const gid = lastGameId;
      const { code } = await api("/api/challenges", { method: "POST", body: { gameId: gid } });
      link = `${location.origin}/p?c=${code}#/play?c=${code}`;
    } catch (e) { return toast(e.message); }
  }
  const text = shareText(s, link);
  const canvas = document.getElementById("card");
  try {
    const blob = await new Promise(r => canvas.toBlob(r, "image/png"));
    const file = new File([blob], "linkedinguessr.png", { type: "image/png" });
    if (navigator.canShare?.({ files: [file] })) return await navigator.share({ files: [file], text });
    if (navigator.share) return await navigator.share({ text });
  } catch (e) { if (e?.name === "AbortError") return; }
  try { await navigator.clipboard?.writeText(text); toast(challenge ? "Challenge link copied" : "Score copied"); } catch { toast("Couldn't copy"); }
}

// 9:16 story card (1080x1920). No names, no photos: the score, the streak and the tiles. Key content stays inside the middle band that story UIs don't cover.
function drawShareCard(c, s) {
  const x = c.getContext("2d"), W = c.width, H = c.height;
  const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, "#1d1748"); g.addColorStop(1, "#120f2b");
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  x.strokeStyle = "rgba(255,255,255,.07)"; x.lineWidth = 2;
  for (let i = 0; i < W; i += 60) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i, H); x.stroke(); }
  for (let j = 0; j < H; j += 60) { x.beginPath(); x.moveTo(0, j); x.lineTo(W, j); x.stroke(); }
  const font = (w, sz) => `${w} ${sz}px -apple-system, BlinkMacSystemFont, "SF Pro Display", Helvetica, Arial, sans-serif`;
  x.fillStyle = "#fff"; x.font = font(700, 66); x.fillText("LinkedIn", 80, 330);
  const lw = x.measureText("LinkedIn").width; x.fillStyle = "#fecd19"; x.fillText("Guessr", 80 + lw, 330);
  x.fillStyle = "rgba(255,255,255,.65)"; x.font = font(600, 40); x.fillText(s.daily ? (s.daily.kind === "local" ? "LOCAL DAILY" : `DAILY #${s.daily.number}`) : "WHO'S WHO", 80, 470);
  x.fillStyle = "#fff"; x.font = font(800, 230); x.fillText(fmt(s.score), 72, 690);
  x.fillStyle = "rgba(255,255,255,.65)"; x.font = font(500, 42); x.fillText(`of ${fmt(s.max)} possible`, 80, 760);
  let y0 = 880;
  if (s.streakN > 0) {
    const t = `${s.streakN}-day streak`; x.font = font(700, 44);
    const w = x.measureText(t).width + 120;
    x.fillStyle = "rgba(254,205,25,.16)"; roundRect(x, 80, 820, w, 84, 42); x.fill();
    x.fillStyle = "#fecd19"; x.fillText("\u{1F525}", 108, 880); x.fillText(t, 176, 880);
    y0 = 1010;
  }
  const colors = { y: "#fecd19", g: "#30d158", b: "#0a84ff", r: "#ff453a" };
  s.rounds.forEach((r, i) => {
    const y = y0 + i * 130, used = Math.max(1, r.revealed), sz = 82, gap = 14;
    x.fillStyle = "rgba(255,255,255,.7)"; x.font = font(600, 40); x.fillText(`${i + 1}`, 80, y + 58);
    for (let k = 0; k < used; k++) {
      const end = k === used - 1;
      x.fillStyle = !end ? colors.y : r.solved ? (r.mode === "choice" ? colors.b : colors.g) : colors.r;
      roundRect(x, 150 + k * (sz + gap), y, sz, sz, 18); x.fill();
    }
  });
  x.fillStyle = "#fff"; x.font = font(700, 46); x.fillText("Can you name them?", 80, 1690);
  x.fillStyle = "rgba(255,255,255,.6)"; x.font = font(500, 36); x.fillText(location.host, 80, 1750);
}
function roundRect(x, X, Y, w, h, r) { x.beginPath(); x.moveTo(X + r, Y); x.arcTo(X + w, Y, X + w, Y + h, r); x.arcTo(X + w, Y + h, X, Y + h, r); x.arcTo(X, Y + h, X, Y, r); x.arcTo(X, Y, X + w, Y, r); x.closePath(); }

// ---------------- removal request ----------------
function removalModal(p) {
  const m = document.createElement("div");
  m.className = "modal";
  m.innerHTML = `<form class="panel" role="dialog" aria-modal="true" aria-labelledby="rmh">
    <h1 id="rmh">Remove this profile?</h1>
    <p class="sub">If this is you (or you're asking for them), we'll take <b>${esc(p.name)}</b> out of the game right away and review the request.</p>
    <div class="field"><label for="rmnote">Anything we should know? (optional)</label><textarea id="rmnote" maxlength="500"></textarea></div>
    <div class="field"><label for="rmcontact">How to reach you (optional)</label><input id="rmcontact" type="text" maxlength="200" placeholder="Email or LinkedIn URL"></div>
    <div class="row" style="justify-content:flex-end"><button type="button" class="btn secondary" id="rmcancel">Cancel</button><button class="btn danger">Remove</button></div></form>`;
  document.body.append(m);
  m.querySelector("#rmcancel").onclick = () => m.remove();
  m.addEventListener("click", e => { if (e.target === m) m.remove(); });
  m.querySelector("form").addEventListener("submit", async e => {
    e.preventDefault();
    try {
      const r = await api("/api/removal-requests", { method: "POST", body: { profileId: p.id, note: m.querySelector("#rmnote").value, contact: m.querySelector("#rmcontact").value } });
      m.querySelector("form").innerHTML = `<h1>Done</h1><p class="sub">${esc(r.message)}</p><div class="row" style="justify-content:flex-end"><button type="button" class="btn" id="rmclose">Close</button></div>`;
      m.querySelector("#rmclose").onclick = () => m.remove();
    } catch (err) { toast(err.message); }
  });
}

// ---------------- join / edit ----------------
// One step row -> clue. The dates are what the player edits; years stays stored, worked out from the dates when they can be read, else the years the row already had.
function readStep(s) {
  const when = s.querySelector(".w").value.trim(), kept = Number(s.dataset.years);
  const years = yearsFromWhen(when) ?? (s.dataset.years !== "" && Number.isFinite(kept) ? kept : 0);
  return { title: s.querySelector(".t").value.trim(), org: s.querySelector(".og").value.trim() || undefined, desc: s.dataset.desc || undefined, when: when || undefined, years };
}
function stepRow(c = {}, i = 0) {
  return `<div class="step" data-i="${i}" data-desc="${esc(c.desc || "")}" data-years="${esc(c.years ?? "")}">
    <input type="text" class="t" maxlength="80" placeholder="Title, e.g. Line Cook" value="${esc(c.title || "")}" aria-label="Step ${i + 1} title">
    <input type="text" class="og" maxlength="100" placeholder="Organization name, e.g. The Michigan Daily" value="${esc(c.org || "")}" aria-label="Step ${i + 1} organization name">
    <input type="text" class="w" maxlength="40" inputmode="text" autocomplete="off" placeholder="Dates, e.g. Sep 2024 – Present" value="${esc(c.when || "")}" aria-label="Step ${i + 1} dates, like Sep 2024 – Present">
    <button type="button" class="iconbtn rm" aria-label="Remove step ${i + 1}">×</button></div>`;
}

// "Add your club": tick the UMich clubs you're in so you join their daily deck. Pre-ticked from saved picks and from orgs on the steps.
const CLUB_UI = [["shift", "Shift Creator Space", /^shift\b|creator space|shift creator|creator shift/i], ["v1", "V1 Michigan", /^v1\b/i], ["tek", "TEK", /^tek\b|tau epsilon kappa/i]];
function clubPicker(p = {}) {
  const have = new Set(p.clubs || []);
  for (const c of p.clues || []) for (const [k, , re] of CLUB_UI) if (c.org && re.test(String(c.org).trim())) have.add(k);
  return `<div class="field"><span class="lbl">Your UMich clubs (optional)</span><div class="clubpick" id="clubs">${CLUB_UI.map(([k, n]) => `<label><input type="checkbox" value="${k}" ${have.has(k) ? "checked" : ""}> ${esc(n)}</label>`).join("")}</div><div class="help">Tick a club to join its daily deck. Friends in that club can then guess you.</div></div>`;
}
const readClubs = root => [...root.querySelectorAll("#clubs input:checked")].map(i => i.value);

function profileForm(p = {}, { editing = false, viaAccount = false } = {}) {
  const clues = p.clues?.length ? p.clues : [{}, {}, {}];
  const tags = new Set(p.tags || []);
  return `<div class="errors" id="errs" hidden></div>
    <div class="field"><label for="dn">Name shown at the reveal</label><input id="dn" type="text" maxlength="40" placeholder="First name + last initial, e.g. Maya R." value="${esc(p.displayName || "")}"><div class="help">First name and last initial only.</div></div>
    <div class="field"><span class="lbl">Career steps, earliest first (3–6)</span><div id="steps">${clues.map((c, i) => stepRow(c, i)).join("")}</div>
      <button type="button" class="chip" style="background:#f2f2f7;color:#1d1d1f" id="addstep">＋ Add step</button>
      <div class="help">Your last step is what players guess as your current role. Write each title and organization exactly as it appears on your LinkedIn.</div></div>
    <div class="field"><label for="fieldsel">Field you're in now</label><select id="fieldsel"><option value="">Choose…</option>${config.fields.map(f => `<option ${f === p.field ? "selected" : ""}>${esc(f)}</option>`).join("")}</select></div>
    <div class="field"><label for="sen">Career stage</label><select id="sen"><option value="">Choose…</option>${[["student", "Student"], ["early", "Early career"], ["mid", "Mid career"], ["late", "Late career"]].map(([v, l]) => `<option value="${v}" ${v === p.seniority ? "selected" : ""}>${l}</option>`).join("")}</select></div>
    <div class="field"><label for="bio">Short bio, shown after the round</label><textarea id="bio" maxlength="280" placeholder="One or two lines. No links.">${esc(p.bio || "")}</textarea></div>
    <div class="field"><span class="lbl">Tags</span><div class="tagset" id="tags">${config.suggestedTags.map(t => `<button type="button" class="tag" aria-pressed="${tags.has(t)}">${t}</button>`).join("")}</div></div>
    ${clubPicker(p)}
    <div class="field"><label><input type="checkbox" id="pivot" ${p.pivot ? "checked" : ""}> My path has a surprising pivot</label></div>
    <div class="field"><label for="li">LinkedIn URL (optional)</label><input id="li" type="url" maxlength="200" placeholder="https://www.linkedin.com/in/your-name" value="${esc(p.linkedinUrl || "")}"><div class="help">Shown as a button at the end of your round.</div></div>
    ${editing ? "" : `<label class="consent"><input type="checkbox" id="consent"><span>I agree that this profile joins the <b>public</b> LinkedInGuessr game, and that my name (from my LinkedIn sign-in${viaAccount ? "" : " or what I typed"}) and LinkedIn link (if given) show at the end of a round. I can edit or delete it any time${viaAccount ? " from my account" : " with my private edit link"}.</span></label>
    ${viaAccount ? "" : `<div id="ts" style="margin-top:14px"></div>`}`}`;
}

function wireProfileForm(root) {
  const steps = root.querySelector("#steps");
  const renumber = () => steps.querySelectorAll(".step").forEach((s, i) => (s.dataset.i = i));
  root.querySelector("#addstep").onclick = () => {
    if (steps.children.length >= 6) return toast("Up to 6 steps");
    steps.insertAdjacentHTML("beforeend", stepRow({}, steps.children.length));
  };
  steps.addEventListener("click", e => { if (e.target.classList.contains("rm")) { if (steps.children.length <= 3) return toast("At least 3 steps"); e.target.closest(".step").remove(); renumber(); } });
  root.querySelectorAll(".tag").forEach(b => b.onclick = () => {
    const on = b.getAttribute("aria-pressed") !== "true";
    if (on && root.querySelectorAll('.tag[aria-pressed="true"]').length >= 8) return toast("Up to 8 tags");
    b.setAttribute("aria-pressed", String(on));
  });
}

function readProfileForm(root) {
  return {
    displayName: root.querySelector("#dn").value.trim(),
    clues: [...root.querySelectorAll(".step")].map(s => readStep(s)),
    field: root.querySelector("#fieldsel").value, seniority: root.querySelector("#sen").value || null,
    bio: root.querySelector("#bio").value.trim(), tags: [...root.querySelectorAll('.tag[aria-pressed="true"]')].map(b => b.textContent),
    pivot: root.querySelector("#pivot").checked, linkedinUrl: root.querySelector("#li").value.trim() || null,
    clubs: readClubs(root),
    consent: root.querySelector("#consent")?.checked ?? true
  };
}

function showErrors(root, e) {
  const box = root.querySelector("#errs");
  box.hidden = false;
  box.innerHTML = `<b>${esc(e.message)}</b>${e.data?.errors ? `<ul>${e.data.errors.map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}`;
  box.scrollIntoView({ behavior: "smooth", block: "center" });
}

let turnstileId = null;
function mountTurnstile() {
  if (!config.turnstileSiteKey) return;
  const render = () => { turnstileId = window.turnstile.render("#ts", { sitekey: config.turnstileSiteKey, theme: "light", size: "flexible" }); };
  if (window.turnstile) return render();
  const s = document.createElement("script");
  s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"; s.async = true; s.onload = render;
  document.head.append(s);
}

function join(params) {
  if (params.get("invite")) store.invite = params.get("invite");
  if (account) return (location.hash = "#/me");
  shell(`<main class="page"><form class="panel" id="pf" novalidate>
    <h1>Add your profile</h1>
    ${config.linkedinLogin ? `<a class="btn li-btn" href="${esc(loginUrl())}">Continue with LinkedIn</a><p class="or"><span>or fill it in as a guest</span></p>` : ""}
    <p class="sub">Your career path becomes a round. Players see one step at a time, never your name, until they guess. ${store.invite ? "<br><b>You were invited</b>, so you'll be a 1st connection of the person who sent the link." : ""}</p>
    ${profileForm()}
    <div class="row" style="justify-content:flex-start"><button class="btn" id="submit">Join the game</button></div>
  </form></main>`);
  const root = document.getElementById("pf");
  wireProfileForm(root); mountTurnstile();
  root.addEventListener("submit", async e => {
    e.preventDefault();
    const body = { ...readProfileForm(root), invite: store.invite || undefined, turnstileToken: turnstileId != null ? window.turnstile.getResponse(turnstileId) : undefined };
    const btn = root.querySelector("#submit"); btn.disabled = true;
    try {
      const r = await api("/api/signup", { method: "POST", body });
      store.token = r.editToken; store.invite = null;
      joined(r);
    } catch (err) { showErrors(root, err); if (turnstileId != null && (err.data?.turnstile || err.status === 429)) window.turnstile.reset(turnstileId); btn.disabled = false; }
  });
}

function joined(r) {
  const edit = `${location.origin}/#/me/${r.editToken}`;
  const invite = inviteLink(r.inviteCode);
  shell(`<main class="page"><div class="panel">
    <div class="ok"><b>You're in.</b> Your profile is now part of the game.</div>
    <h1>Save your private edit link</h1>
    <p class="sub">It's the only way to edit or delete your profile. Anyone with it can change your profile, so keep it to yourself.</p>
    <div class="copy"><input type="text" readonly value="${esc(edit)}" aria-label="Private edit link"><button class="btn secondary" data-copy="${esc(edit)}">Copy</button></div>
    <h1 style="margin-top:24px;font-size:22px">Invite friends</h1>
    <p class="sub">Whoever joins through your link is your 1st connection. Their friends are your 2nd. Guessing people further out earns a bigger niche bonus.</p>
    <div class="copy"><input type="text" readonly value="${esc(invite)}" aria-label="Invite link"><button class="btn secondary" data-copy="${esc(invite)}">Copy</button></div>
    <div class="row"><a class="btn" href="#/play">Play now</a></div></div></main>`);
  wireCopy();
}
const wireCopy = () => document.querySelectorAll("[data-copy]").forEach(b => b.onclick = async () => { await navigator.clipboard?.writeText(b.dataset.copy); toast("Copied"); });

async function me(token) {
  if (token) { store.token = token; history.replaceState(null, "", "#/me"); }
  else if (account) return accountPage();
  if (!store.token) return join(new URLSearchParams());
  let d;
  try { d = await api("/api/me"); } catch (e) {
    if (e.status === 401) store.token = null;
    return shell(`<main class="page"><div class="panel"><h1>Link not valid</h1><p class="sub">${esc(e.message)}</p><a class="btn" href="#/join">Add your profile</a></div></main>`);
  }
  renderProfilePage(d, {});
}

function renderProfilePage(d, { head = "", welcome = "", signout = "", wireOut = null, account: acct = false }) {
  const p = d.profile, invite = inviteLink(p.inviteCode);
  shell(`<main class="page"><form class="panel" id="pf" novalidate>
    ${welcome}<h1>${acct ? "Your account" : "Your profile"}</h1>
    ${acct ? head : `<p class="sub">${p.status === "active" ? "Live in the game." : "Hidden from the game while a removal request is reviewed."}${d.invitedBy ? ` Invited by ${esc(d.invitedBy)}.` : ""}</p>
    <div class="stats3"><div><b>${d.network[1]}</b><small>1st</small></div><div><b>${d.network[2]}</b><small>2nd</small></div><div><b>${d.network[3]}</b><small>3rd+</small></div></div>
    <span class="lbl">Your invite link</span><div class="copy" style="margin-bottom:18px"><input type="text" readonly value="${esc(invite)}" aria-label="Invite link"><button type="button" class="btn secondary" data-copy="${esc(invite)}">Copy</button></div>`}
    ${acct ? `<p class="sub" style="margin-top:20px">${p.status === "active" ? "You're live in the game. Edit your steps any time." : "Hidden from the game while a removal request is reviewed."}</p>` : ""}
    ${profileForm(p, { editing: true })}
    <div class="row" style="justify-content:space-between"><button type="button" class="btn danger" id="del">Delete my ${acct ? "account and profile" : "profile"}</button><button class="btn" id="save">Save changes</button></div>
    ${acct ? signout : `<p class="foot" style="color:#6e6e73"><button type="button" class="linkbtn" style="color:#6e6e73" id="signout">Forget this device</button></p>`}
  </form></main>`);
  const root = document.getElementById("pf");
  wireProfileForm(root); wireCopy();
  root.addEventListener("submit", async e => {
    e.preventDefault();
    try { await api("/api/me", { method: "PUT", body: readProfileForm(root) }); toast("Saved"); root.querySelector("#errs").hidden = true; }
    catch (err) { showErrors(root, err); }
  });
  root.querySelector("#del").onclick = async () => {
    if (!confirm("Delete your profile for good? This removes it from the game and can't be undone.")) return;
    try { await api("/api/me", { method: "DELETE" }); store.token = null; if (acct) account = null; toast("Deleted"); location.hash = "#/"; route(); } catch (err) { toast(err.message); }
  };
  if (wireOut) wireOut(root); else root.querySelector("#signout").onclick = () => { store.token = null; location.hash = "#/"; };
}

async function accountPage() {
  let d;
  try { d = await api("/api/me"); } catch (e) {
    if (e.status === 401) { account = null; return home(); }
    return shell(`<main class="page"><div class="panel"><h1>Something went wrong</h1><p class="sub">${esc(e.message)}</p><a class="btn" href="#/">Back</a></div></main>`);
  }
  const p = d.profile, invite = inviteLink(p.inviteCode);
  const head = `<div class="acct"><div class="acavatar">${account.picture ? `<img src="${esc(account.picture)}" alt="" referrerpolicy="no-referrer">` : esc(initials(account.name))}</div>
      <div><b>${esc(account.name)}</b><small>Signed in with LinkedIn${account.streak ? ` · 🔥 ${account.streak}-day streak` : ""}</small></div></div>
    <p class="sub tiny">LinkedIn shares only your name, photo and email with this game: no connections, no activity. Your photo stays on this page.</p>
    <div class="stats3"><div><b>${d.network[1]}</b><small>1st</small></div><div><b>${d.network[2]}</b><small>2nd</small></div><div><b>${d.network[3]}</b><small>3rd+</small></div></div>
    <span class="lbl">Your invite link</span><div class="copy" style="margin-bottom:18px"><input type="text" readonly value="${esc(invite)}" aria-label="Invite link"><button type="button" class="btn secondary" data-copy="${esc(invite)}">Copy</button></div>
    <p class="sub tiny">People who join through your link, and their friends, make up your circle. Your games start with them, then fill up from everyone else.${d.invitedBy ? ` Invited by ${esc(d.invitedBy)}.` : ""}</p>`;
  const qs = new URLSearchParams(location.hash.split("?")[1] || "");
  const shareTxt = `Think you can guess who I am from my career path? Play LinkedInGuessr: ${invite}`;
  const welcome = qs.get("joined") ? `<div class="ok joined"><b>🎉 You're in the deck.</b> Friends can now guess you. Send your challenge link and see who gets you in the fewest clues.
      <div class="copy" style="margin-top:10px"><input type="text" readonly value="${esc(invite)}" aria-label="Your challenge link"><button type="button" class="btn secondary" data-copy="${esc(invite)}">Copy</button></div>
      <div class="row" style="justify-content:flex-start;margin-top:10px"><button type="button" class="btn yellow" id="sharejoined">Share my link</button><a class="btn secondary" href="#/play?mode=daily">Play today's daily</a></div></div>`
    : qs.get("welcome") ? `<div class="ok"><b>You're signed in.</b> You can keep playing as you were.</div>` : "";
  const signout = `<p class="foot" style="color:#6e6e73"><button type="button" class="linkbtn" style="color:#6e6e73" id="signout">Sign out</button></p>`;
  const wireOut = root => { root.querySelector("#sharejoined")?.addEventListener("click", async () => { try { if (navigator.share) await navigator.share({ text: shareTxt }); else { await navigator.clipboard.writeText(shareTxt); toast("Copied"); } } catch {} }); root.querySelector("#signout").onclick = async () => { await api("/api/auth/logout", { method: "POST" }).catch(() => {}); account = null; location.hash = "#/"; route(); }; };
  if (p.status === "hidden") return joinFlow({ d, head, welcome, signout, wireOut, invite });
  renderProfilePage(d, { head, welcome, signout, wireOut, account: true });
}


// ---------------- one-tap sign-in: confirm screen ----------------
// LinkedIn gave us a name and photo. This one screen is optional: import a "Save to PDF" file (or paste the Experience section),
// check the rows, tick the box. Skipping it is fine: you can play, keep a streak and share your invite link right away.
function joinFlow({ d, head, welcome, signout, wireOut, invite }) {
  const first = (account.name || "").split(" ")[0] || "there";
  const lookup = !!config?.scraperLookup;
  const ev = (kind, method) => api("/api/auth/event", { method: "POST", body: { kind, method } }).catch(() => {});
  const ill = {
    more: `<svg viewBox="0 0 64 64" aria-hidden="true"><rect x="14" y="4" width="36" height="56" rx="7" fill="#fff" stroke="#c7d3e0" stroke-width="2"/><circle cx="32" cy="18" r="6" fill="#0a66c2"/><rect x="22" y="28" width="20" height="4" rx="2" fill="#dbe4ee"/><rect x="22" y="36" width="14" height="4" rx="2" fill="#dbe4ee"/><rect x="40" y="10" width="14" height="14" rx="7" fill="#ffd21f"/><circle cx="43.2" cy="17" r="1.4"/><circle cx="47" cy="17" r="1.4"/><circle cx="50.8" cy="17" r="1.4"/></svg>`,
    pdf: `<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M16 6h22l12 12v40H16z" fill="#fff" stroke="#c7d3e0" stroke-width="2"/><path d="M38 6v12h12" fill="#eef5fc" stroke="#c7d3e0" stroke-width="2"/><rect x="21" y="34" width="26" height="14" rx="3" fill="#e5484d"/><text x="34" y="45" font-size="10" font-weight="800" fill="#fff" text-anchor="middle" font-family="Arial">PDF</text></svg>`,
    up: `<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M8 20h18l5 6h25v28H8z" fill="#ffd21f" stroke="#e0b400" stroke-width="2"/><path d="M32 46V32m0 0-6 6m6-6 6 6" stroke="#17132f" stroke-width="3.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`
  };
  shell(`<main class="page"><div class="panel" id="pf">
    <div class="acct"><div class="acavatar">${account.picture ? `<img src="${esc(account.picture)}" alt="" referrerpolicy="no-referrer">` : esc(initials(account.name))}</div>
      <div><b>You're in, ${esc(first)}.</b><small>Signed in with LinkedIn${account.streak ? ` · 🔥 ${account.streak}-day streak` : ""}</small></div></div>
    <div id="matchcard"></div>
    <div id="import">
      <h1 style="margin:14px 0 4px;font-size:24px">Add yourself so friends can guess you</h1>
      <p class="sub">${lookup ? "Paste your LinkedIn link and we'll fill in your career steps. You check them before anything is public." : "Import your LinkedIn in about 30 seconds."} Friends see one career step at a time, and your name only after they guess.</p>
      ${lookup ? `<div class="lookup"><label class="lbl" for="liurl">Your LinkedIn link</label><input id="liurl" type="url" inputmode="url" autocomplete="off" placeholder="linkedin.com/in/your-name"><button type="button" class="btn yellow big" id="lookup">Add me to the game</button><p class="consent">Tapping this fetches <b>your own</b> public LinkedIn profile, once, to fill in your career steps. It never looks anyone else up, and nothing is public until you check the steps and tick the box. <button type="button" class="linkbtn" id="refetch" hidden>Fetch again</button></p></div>` : ""}
      <details class="alt" ${lookup ? "" : "open"}><summary class="linkbtn">${lookup ? "Or import a PDF instead" : "Import options"}</summary>
      <ol class="how3">
        <li>${ill.more}<span><b>1.</b> Open your profile, tap <b>More</b></span></li>
        <li>${ill.pdf}<span><b>2.</b> Tap <b>Save to PDF</b></span></li>
        <li>${ill.up}<span><b>3.</b> Come back, pick the file</span></li>
      </ol>
      <a class="btn li-btn" id="openli" href="https://www.linkedin.com/in/me/" target="_blank" rel="noopener">Open my LinkedIn profile</a>
      <label class="drop" id="drop" for="pdf"><b>Choose your LinkedIn PDF</b><small class="desk">or drag it here</small><small class="touch">from your Files app</small></label>
      <input type="file" id="pdf" accept="application/pdf,.pdf" hidden>
      <p class="help">The file is read right here in your browser. It is never uploaded; you check everything before it goes in the game.</p>
      <details style="margin:10px 0"><summary class="linkbtn" style="display:inline-block">No PDF? Paste instead</summary>
        <textarea id="paste" rows="6" placeholder="Copy your Experience section from LinkedIn and paste it here" style="width:100%;margin-top:8px"></textarea>
        <button type="button" class="btn secondary" id="readpaste">Read it</button></details>
      <div class="row" style="justify-content:flex-start;gap:14px"><button type="button" class="linkbtn" id="byhand">Type my steps instead</button></div></details>
      <div class="row" style="justify-content:flex-start;gap:14px"><a class="linkbtn" href="#/play?mode=daily">Skip, just play</a></div>
    </div>
    <div class="errors" id="errs" hidden></div>
    <div id="rows" hidden>
      <h1 style="margin:14px 0 4px;font-size:22px">Looks right?</h1>
      <p class="sub">Titles, organizations and descriptions show exactly as written. Fix anything, earliest first (3–6 steps).</p>
      <div id="steps"></div>
      <button type="button" class="chip" style="background:#f2f2f7;color:#1d1d1f" id="addstep">＋ Add step</button>
      <div class="field" style="margin-top:12px"><label for="li">Your LinkedIn link (optional)</label><input id="li" type="url" maxlength="200" placeholder="https://www.linkedin.com/in/your-name"></div>
      <div id="clubbox"></div>
      <label class="consent"><input type="checkbox" id="consent"><span>Add me so friends can guess me. This profile joins the <b>public</b> LinkedInGuessr game; my name (from my LinkedIn sign-in) and LinkedIn link (if I add one) show after someone guesses. I can remove myself any time.</span></label>
      <div class="row" style="justify-content:flex-start"><button class="btn yellow" id="submit">Add me to the game</button></div>
    </div>
    ${store.token ? `<div class="promo"><b>Already added a profile as a guest?</b><span>Attach it to this LinkedIn sign-in instead of making a new one.</span><button type="button" class="btn secondary" id="linkguest">Use my existing profile</button></div>` : ""}
    <div class="promo" id="share-invite"><b>Your personal challenge link</b><span>Friends who join through it become your circle, and their friends earn you a niche bonus (×1.5 for 2nd connections, ×2 for 3rd and beyond).</span>
      <div class="copy"><input type="text" readonly value="${esc(invite)}" aria-label="Invite link"><button type="button" class="btn secondary" data-copy="${esc(invite)}">Copy</button></div></div>
    ${signout}</div></main>`);
  const root = document.getElementById("pf"), steps = root.querySelector("#steps"), rows = root.querySelector("#rows");
  wireCopy(); wireOut(root);
  let method = "hand";
  const started = (() => { let done = false; return () => { if (!done) { done = true; ev("started"); } }; })();
  const show = (list, how) => {
    method = how;
    const base = list.slice(-6); while (base.length < 3) base.push({});
    steps.innerHTML = base.map((c, i) => stepRow(c, i)).join(""); root.querySelector("#clubbox").innerHTML = clubPicker({ clues: base }); rows.hidden = false; root.querySelector("#import").hidden = true;
    rows.scrollIntoView({ behavior: "smooth", block: "start" });
    if (list.length) ev("imported", how);
    return list.length;
  };
  steps.addEventListener("click", e => { if (e.target.classList.contains("rm")) { if (steps.children.length <= 3) return toast("At least 3 steps"); e.target.closest(".step").remove(); } });
  root.querySelector("#addstep").onclick = () => { if (steps.children.length >= 6) return toast("Up to 6 steps"); steps.insertAdjacentHTML("beforeend", stepRow({}, steps.children.length)); };
  const note = n => toast(n >= 3 ? `Found ${n} steps. Check them and join.` : n ? `Found ${n}. Add what's missing and join.` : "Couldn't read any steps. Paste your Experience section or type them in.");
  matchCard(root.querySelector("#matchcard"));
  const doLookup = async (e, refetch) => {
    const url = root.querySelector("#liurl").value.trim(); if (!url) return toast("Paste your LinkedIn link first");
    const btn = root.querySelector("#lookup"), label = btn.textContent; btn.disabled = true; btn.textContent = "Fetching your profile…"; started();
    try {
      const r = await api("/api/auth/lookup", { method: "POST", body: { url: /^https?:\/\//i.test(url) ? url : `https://${url}`, consent: true, refetch: refetch || undefined } });
      note(show(r.rows, "scrape")); root.querySelector("#li").value = r.linkedinUrl || ""; const rf = root.querySelector("#refetch"); if (rf) rf.hidden = false;
      btn.textContent = "Added. Check your steps below";
    } catch (err) { toast(err.message); btn.disabled = false; btn.textContent = label; }
  };
  root.querySelector("#lookup")?.addEventListener("click", e => doLookup(e, false));
  root.querySelector("#refetch")?.addEventListener("click", e => doLookup(e, true));
  root.querySelector("#openli").addEventListener("click", started);
  root.querySelector("#byhand").onclick = () => { started(); show([], "hand"); };
  root.querySelector("#readpaste").onclick = async () => {
    const t = root.querySelector("#paste").value; if (!t.trim()) return toast("Paste your Experience section first");
    started(); const { parsePaste } = await import("/importer.js"); note(show(parsePaste(t), "paste"));
  };
  const readFile = async f => {
    if (!f) return; started();
    if (f.type && !/pdf/i.test(f.type) && !/\.pdf$/i.test(f.name)) return toast("That isn't a PDF. Use LinkedIn's Save to PDF.");
    if (f.size > 8_000_000) return toast("That file is too big. Try the paste box instead.");
    toast("Reading your PDF…");
    try { const m = await import("/importer.js"); note(show(m.parsePdfLines(await m.pdfToLines(f)), "pdf")); }
    catch { toast("Couldn't read that PDF. Paste your Experience section or type your steps."); }
  };
  root.querySelector("#pdf").onchange = e => readFile(e.target.files[0]);
  const drop = root.querySelector("#drop");
  ["dragenter", "dragover"].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", e => readFile(e.dataTransfer?.files?.[0]));
  root.querySelector("#linkguest")?.addEventListener("click", async () => {
    try { await api("/api/auth/link", { method: "POST" }); toast("Linked"); accountPage(); } catch (e) { toast(e.message); }
  });
  root.querySelector("#submit").onclick = async () => {
    const btn = root.querySelector("#submit"); btn.disabled = true;
    const body = { clues: [...steps.querySelectorAll(".step")].map(s => readStep(s)),
      linkedinUrl: root.querySelector("#li").value.trim() || null, clubs: readClubs(root), consent: root.querySelector("#consent").checked };
    try { await api("/api/auth/join", { method: "POST", body }); account = (await api("/api/auth/me")).account; location.hash = "#/me?joined=1"; accountPage(); }
    catch (err) { showErrors(root, err); btn.disabled = false; }
  };
}

function privacy() {
  shell(`<main class="page"><div class="panel">
    <h1>Privacy & consent</h1>
    <p>LinkedInGuessr only shows people who agreed to be in it: people who signed up here, and connections who gave the owner permission. It isn't affiliated with LinkedIn.${config?.scraperLookup ? " If you paste your own LinkedIn link, we fetch your public career steps through a data provider to fill in your preview; nothing is saved or shown until you check it and tick the consent box." : ""}</p>
    <p>During a round, players see each role's title, organization and description as written on the profile (the person's own name is masked), plus years. The name, bio and optional LinkedIn link show after the guess. The Global Daily uses well-known public figures whose career facts come from Wikipedia, with a source link on every reveal.</p>
    <p><b>Remove me:</b> every round result has an “Is this you? Remove me” link. The profile leaves the game right away while the request is reviewed.</p>
    <p><b>Sign-ups</b> can edit or delete their profile any time with their private edit link. Deleting removes the profile from the database.</p>
    <p><b>Sign in with LinkedIn</b> (optional, only when enabled): we use LinkedIn's OpenID Connect with the scopes <i>openid, profile, email</i> only. We receive your name, photo and email. We never get your connections, messages or activity, and we can't post for you. Your email is kept private and never shown. Your photo is only shown to you on your account page. Signing in does <b>not</b> put you in the public game: you join only by picking your career steps and ticking the consent box. “Delete my account” on your account page removes your sign-in, sessions and profile.</p>
    <p>We store an anonymized hash of your network address for rate limiting, and game state for a few days. No ads, no trackers.</p>
    <a class="btn" href="#/">Back</a></div></main>`);
}

// ---------------- router ----------------
// config + signed-in account load once, in parallel; a game start doesn't wait for them (round 1 appears as soon as /api/games answers).
let booting = null;
const boot = () => booting ||= (async () => {
  const cfg = api("/api/config").catch(() => ({ playableCount: 0, orgTypes: [], fields: [], suggestedTags: [] }));
  const me = api("/api/auth/me").then(r => r.account).catch(() => null); // fired without waiting for config; ignored when LinkedIn login is off
  config = await cfg;
  account = config.linkedinLogin ? await me : null;
})();
async function route() {
  // Clean club links: /c/shift lands on that club's page; a challenge link (…?beat=) goes straight into the game.
  const cm = location.pathname.match(/^\/c\/([a-z0-9-]+)\/?$/i);
  if (cm) {
    const sp = new URLSearchParams(location.search), key = cm[1].toLowerCase();
    history.replaceState(null, "", "/" + (sp.get("invite") ? `?invite=${encodeURIComponent(sp.get("invite"))}` : ""));
    location.hash = Number(sp.get("beat")) > 0 ? `#/play?mode=local&club=${key}&beat=${encodeURIComponent(sp.get("beat"))}&d=${encodeURIComponent(sp.get("d") || "")}` : `#/club/${key}`;
    return;
  }
  const [path, query = ""] = location.hash.replace(/^#/, "").split("?");
  const params = new URLSearchParams(query || location.search);
  const login = params.get("login");
  if (login) { toast(login === "cancelled" ? "Sign-in cancelled. You can still play as a guest." : "Couldn't sign in with LinkedIn. Try again, or play as a guest."); history.replaceState(null, "", "#/"); params.delete("login"); }
  if (new URLSearchParams(location.search).get("invite")) { store.invite = new URLSearchParams(location.search).get("invite"); }
  if (path.split("/").filter(Boolean)[0] !== "play") await boot();
  const parts = path.split("/").filter(Boolean);
  if (parts[0] === "play") return play(params);
  if (parts[0] === "results") return dailyResults();
  if (parts[0] === "club") return clubPage(parts[1] || "");
  if (parts[0] === "join") return join(params);
  if (parts[0] === "me") return me(parts[1]);
  if (parts[0] === "privacy") return privacy();
  return home();
}
window.addEventListener("hashchange", route);
route();

// A club's own page: today's daily for that club, its board, and a way in. Link: /c/<key>.
async function clubPage(key) {
  await boot();
  let d = null;
  try { d = await api(`/api/clubs/${encodeURIComponent(key)}`); } catch { /* unknown club */ }
  if (!d) { location.hash = "#/"; return; }
  const c = d.club;
  const rows = d.board.map(r => `<li><span class="rk">${r.rank}</span><span class="nm">${esc(r.name)}</span><b>${fmt(r.score)}</b></li>`).join("");
  shell(`<main class="page"><section class="hero">
    <p class="clubkick">${esc(c.pitch)}</p>
    <h1>Today's <span>${esc(c.short)}</span> daily</h1>
    <p>Five people from ${esc(c.name)}. Read their career one clue at a time and guess who. Same five for everyone today, new set tomorrow.</p>
    <div class="row"><a class="btn yellow" id="clubgo" href="#/play?mode=local&club=${esc(c.key)}">Play today's ${esc(c.short)} daily</a><a class="btn ghost" href="#/play?mode=foryou&club=${esc(c.key)}">For You in ${esc(c.short)}</a></div>
    <p class="soft"><a href="#/join">I'm in ${esc(c.short)}: add me</a></p>
    <p class="soft">${d.members ? `${d.members} ${esc(c.short)} member${d.members === 1 ? " is" : "s are"} in the deck. ` : ""}Add your profile and tick ${esc(c.name)} to join the deck.</p>
    ${clubBoardHtml(d.vs || [], c.key)}
    ${rows ? `<section class="board" aria-label="Today's leaderboard"><h2>Today · ${esc(c.name)}</h2><ol>${rows}</ol></section>` : `<p class="soft">Be the first on today's ${esc(c.short)} board.</p>`}
    </section><p class="foot"><a href="#/">All dailies</a> · <a href="#/privacy">Privacy</a> · Not affiliated with LinkedIn.</p></main>`);
  document.getElementById("clubgo").addEventListener("click", () => { store.game = null; });
}
