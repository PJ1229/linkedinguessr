// LinkedInGuessr client. Plain ES modules, no build step.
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

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = n => Math.round(n).toLocaleString("en-US");
const initials = name => String(name || "?").split(/\s+/).map(w => w[0]).join("").slice(0, 2).toUpperCase();
const yrs = y => (y === 0 ? "<1 yr" : `${y} yr${y === 1 ? "" : "s"}`);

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

function shell(inner, { status = "" } = {}) {
  $app.innerHTML = `<div class="stage" aria-hidden="true"></div>
  <header class="topbar"><a class="brand" href="#/"><img src="/favicon.svg" alt=""><span>LinkedIn<b>Guessr</b></span></a>${status}</header>${inner}`;
}

function statusBox(round, total, score, niche) {
  return `<div><div class="status" role="status">
    <div><small>Round</small><strong>${round}/${total}</strong></div>
    <div><small>Score</small><strong>${fmt(score)}</strong></div></div>
    ${niche ? `<div style="text-align:right"><span class="niche ${niche.multiplier > 1 ? "" : "muted"}" title="Niche bonus">${niche.multiplier > 1 ? `×${niche.multiplier} niche bonus · ` : ""}${esc(niche.label)}</span></div>` : ""}</div>`;
}

// ---------------- home ----------------
async function home() {
  const n = config?.playableCount ?? 0;
  const me = store.token ? `<a class="chip" href="#/me">Your profile</a>` : `<a class="chip" href="#/join">Add your profile</a>`;
  shell(`<main class="page"><section class="hero">
    <h1>Guess the <span>career</span>.</h1>
    <p>Read someone's path one clue at a time, earliest first. Guess what they do now, their field, or their next move. Fewer clues, more points.</p>
    <div class="row">${n ? `<button class="btn" id="play">Play · 5 rounds</button>` : ""}<a class="btn ${n ? "ghost" : "yellow"}" href="#/join">Add your profile</a></div>
    ${n ? "" : `<div class="empty"><b>The deck is being set up.</b><br>Real, opted-in profiles show up here soon. Add yours and you'll be in the first games.</div>`}
    </section>
    <section class="modes">
      <div class="mode"><h3>5,000 points a round</h3><p>Each extra clue costs points. Typing the answer earns full points; picking from choices caps at 80%.</p></div>
      <div class="mode"><h3>Niche bonus</h3><p>Signed-up players get ×1.5 for 2nd connections and ×2 for 3rd and beyond.</p></div>
      <div class="mode"><h3>Real people, opted in</h3><p>Every profile is someone who agreed to play. Names show at the end of the round.</p></div>
    </section>
    <p class="foot">${n ? `${fmt(n)} profiles in the deck · ` : ""}${me} · <a href="#/privacy">Privacy</a> · Not affiliated with LinkedIn.</p>
  </main>`);
  document.getElementById("play")?.addEventListener("click", () => { store.game = null; location.hash = "#/play"; });
}

// ---------------- play ----------------
let view = null, choice = null;

async function play() {
  try {
    view = store.game ? await api(`/api/games/${store.game}`).catch(() => null) : null;
    if (!view || view.finished && !view.summary) view = null;
    if (!view) {
      view = await api("/api/games", { method: "POST" });
      if (view.empty) { store.game = null; config.playableCount = 0; return home(); }
    }
    store.game = view.gameId;
    renderGame();
  } catch (e) { shell(`<main class="page"><div class="panel"><h1>Couldn't start a game</h1><p class="sub">${esc(e.message)}</p><a class="btn" href="#/">Back</a></div></main>`); }
}

function renderGame() {
  if (view.finished) return renderSummary(view.summary);
  if (view.reveal) return renderReveal();
  const r = view.round;
  choice = null;
  const locked = r.available - r.revealed;
  const clues = r.clues.map(c => clueCard(c)).join("") +
    Array.from({ length: locked }, (_, i) => `<div class="clue locked" data-n="${r.revealed + i + 1}"><h3>Locked clue</h3><p>Reveal it for fewer points</p></div>`).join("") +
    (r.type === "field" ? "" : `<div class="clue mystery" data-n="?"><h3>${r.type === "next" ? "What's their next move?" : "Where are they now?"}</h3><p>This is what you're guessing</p></div>`);
  const drop = Math.round(5000 * r.niche.multiplier / r.available);
  shell(`<main class="play" id="main">
      <div class="prompt"><div class="kicker">Round ${r.index} · ${r.type === "field" ? "Field" : r.type === "next" ? "Next move" : "Current role"}</div><h1>${esc(r.prompt)}</h1></div>
      <section class="path" aria-label="Career clues, earliest first">${clues}</section>
    </main>
    <button class="cluebtn" id="clue" ${locked ? "" : "disabled"}>＋ Next clue <small>${locked ? `−${fmt(drop)} pts` : "none left"}</small></button>
    <form class="guess" id="guess" autocomplete="off">
      <button type="button" class="grab" id="grab" aria-expanded="false">Make your guess</button>
      <div class="opts" role="group" aria-label="Choices">${r.options.map(o => `<button type="button" class="opt" data-id="${esc(o.id)}" aria-pressed="false">${esc(o.label)}</button>`).join("")}</div>
      <div class="typed"><input id="typed" name="typed" maxlength="120" placeholder="${r.type === "field" ? "Type a field…" : "Type a job title…"}" aria-label="Type your guess"></div>
      <button class="guessbtn" id="go" disabled>Guess</button>
      <div class="hint"><span>Type: up to ${fmt(r.potential.typed)}</span><span>Pick: up to ${fmt(r.potential.choice)}</span></div>
    </form>`, { status: statusBox(r.index, r.total, r.score, r.niche) });

  const form = document.getElementById("guess"), go = document.getElementById("go"), typed = document.getElementById("typed");
  const sync = () => { go.disabled = !(choice || typed.value.trim()); };
  form.querySelectorAll(".opt").forEach(b => b.addEventListener("click", () => {
    choice = b.dataset.id; typed.value = "";
    form.querySelectorAll(".opt").forEach(x => x.setAttribute("aria-pressed", String(x === b)));
    form.classList.add("open"); sync();
  }));
  typed.addEventListener("input", () => { if (typed.value) { choice = null; form.querySelectorAll(".opt").forEach(x => x.setAttribute("aria-pressed", "false")); } sync(); });
  document.getElementById("grab").addEventListener("click", e => { const open = form.classList.toggle("open"); e.currentTarget.setAttribute("aria-expanded", String(open)); });
  form.addEventListener("submit", async e => {
    e.preventDefault(); if (go.disabled) return; go.disabled = true;
    const body = choice ? { mode: "choice", optionId: choice } : { mode: "typed", text: typed.value.trim() };
    try { view = await api(`/api/games/${view.gameId}/guess`, { method: "POST", body }); renderGame(); }
    catch (err) { toast(err.message); go.disabled = false; }
  });
  document.getElementById("clue").addEventListener("click", async () => {
    try { view = await api(`/api/games/${view.gameId}/clue`, { method: "POST" }); renderGame(); document.querySelector(".clue:not(.locked):not(.mystery):last-of-type")?.scrollIntoView({ behavior: "smooth", block: "center" }); }
    catch (err) { toast(err.message); }
  });
}

function clueCard(c, cls = "") {
  return `<div class="clue ${cls}" data-n="${c.order}"><span class="yrs">${yrs(c.years)}</span><h3>${esc(c.title)}</h3><p>${esc(c.orgType)}</p></div>`;
}

function renderReveal() {
  const { reveal: rv, round: r } = view;
  const p = rv.profile, res = rv.result;
  const max = 5000 * rv.niche.multiplier;
  const last = r.index >= r.total;
  const verdict = res.mode === "skip" ? "Skipped" : res.accuracy >= 1 ? "Spot on" : res.accuracy > 0 ? "Close" : "Not quite";
  const source = p.source === "signup" ? "Opted in through sign-up" : p.source === "seed" ? "Opted in as a connection" : "Dev fixture";
  shell(`<section class="result" aria-label="Round result">
    <div class="top"><div class="inner">
      <div class="who"><div class="avatar">${esc(initials(p.name))}</div>
        <div><h2>${esc(p.name)}</h2><p>${esc(p.field || "")}${p.field ? " · " : ""}${esc(source)}</p></div>
        <div class="links">${p.linkedinUrl ? `<a class="chip li" href="${esc(p.linkedinUrl)}" target="_blank" rel="noopener noreferrer nofollow">View on LinkedIn ↗</a>` : ""}
          <button class="linkbtn" id="removeme">Is this you? Remove me</button></div></div>
      ${p.bio ? `<p style="max-width:760px;margin:0 auto 14px;color:var(--ink-2)">“${esc(p.bio)}”</p>` : ""}
      <section class="path">${p.clues.map(c => clueCard(c, c.highlight ? "answer" : "")).join("")}</section>
    </div></div>
    <div class="bottom"><div class="inner">
      <div class="pts"><div class="big" id="ptsnum">0</div><div class="of">of ${fmt(max)} points${rv.niche.multiplier > 1 ? ` · ×${rv.niche.multiplier} niche bonus (${esc(rv.niche.label)})` : ""}</div></div>
      <div class="bar" aria-hidden="true"><i id="bar-base"></i><i class="bonus" id="bar-bonus"></i></div>
      <p class="verdict"><b>${verdict}.</b> ${res.guess ? `You guessed <b>${esc(res.guess)}</b>. ` : ""}The answer was <b>${esc(rv.answer)}</b>. ${r.revealed} of ${r.available} clue${r.available === 1 ? "" : "s"} used.</p>
      <div class="row"><button class="btn" id="next">${last ? "See results" : "Next round"}</button></div>
    </div></div></section>`, { status: statusBox(r.index, r.total, r.score, null) });
  requestAnimationFrame(() => setTimeout(() => {
    const bonusPart = res.total - res.base;
    document.getElementById("bar-bonus").style.width = `${(res.total / max) * 100}%`;
    document.getElementById("bar-base").style.width = `${(res.base / max) * 100}%`;
    document.getElementById("bar-base").style.zIndex = 1;
    if (!bonusPart) document.getElementById("bar-bonus").style.width = "0";
    countUp(document.getElementById("ptsnum"), res.total);
  }, 60));
  document.getElementById("next").addEventListener("click", async () => {
    try { view = await api(`/api/games/${view.gameId}/next`, { method: "POST" }); window.scrollTo(0, 0); renderGame(); } catch (e) { toast(e.message); }
  });
  document.getElementById("removeme").addEventListener("click", () => removalModal(p));
}

function countUp(el, to, ms = 1100) {
  const t0 = performance.now();
  const step = t => { const k = Math.min(1, (t - t0) / ms); el.textContent = fmt(to * (1 - Math.pow(1 - k, 3))); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}

function renderSummary(s) {
  store.game = null;
  const pct = s.max ? s.score / s.max : 0;
  shell(`<section class="result summary" aria-label="Final score">
    <div class="top" style="flex:0 0 auto"><div class="inner pts" style="color:#fff">
      <div class="kicker" style="color:var(--yellow);font-weight:700;letter-spacing:.08em;text-transform:uppercase;font-size:13px">Game over</div>
      <div class="big" id="ptsnum">0</div><div style="color:var(--ink-2);margin-top:6px">of ${fmt(s.max)} possible${s.loggedIn ? "" : " · sign up to earn niche bonuses"}</div>
    </div></div>
    <div class="bottom" style="flex:1 0 auto"><div class="inner">
      <div class="bar"><i id="bar-base"></i></div>
      <table class="rounds"><thead><tr><th>#</th><th>Answer</th><th style="text-align:right">Points</th></tr></thead><tbody>
      ${s.rounds.map((r, i) => `<tr><td>${i + 1}</td><td><b>${esc(r.answer)}</b><br><small>${esc(r.name || "")}${r.name ? " · " : ""}${r.type === "field" ? "Field" : r.type === "next" ? "Next move" : "Current role"} · ${r.revealed}/${r.available} clues${r.multiplier > 1 ? ` · ×${r.multiplier}` : ""}</small>
        <div class="mini"><i style="width:${Math.round((r.points / (5000 * r.multiplier)) * 100)}%"></i></div></td><td class="num">${fmt(r.points)}</td></tr>`).join("")}
      </tbody></table>
      <canvas class="share" id="card" width="1080" height="1350" aria-label="Share card"></canvas>
      <div class="row"><button class="btn yellow" id="share">Share</button><button class="btn" id="again">Play again</button>${store.token ? "" : `<a class="btn secondary" href="#/join">Add your profile</a>`}</div>
    </div></div></section>`, { status: "" });
  requestAnimationFrame(() => setTimeout(() => { document.getElementById("bar-base").style.width = `${pct * 100}%`; countUp(document.getElementById("ptsnum"), s.score, 1400); }, 60));
  drawShareCard(document.getElementById("card"), s);
  document.getElementById("again").addEventListener("click", () => { store.game = null; play(); });
  document.getElementById("share").addEventListener("click", () => share(s));
}

function shareText(s) {
  const blocks = s.rounds.map(r => { const k = r.points / (5000 * r.multiplier); return k >= .8 ? "🟩" : k >= .4 ? "🟨" : k > 0 ? "🟧" : "⬛"; }).join("");
  return `LinkedInGuessr ${fmt(s.score)} pts\n${blocks}\n${location.origin}`;
}

async function share(s) {
  const text = shareText(s);
  const canvas = document.getElementById("card");
  try {
    const blob = await new Promise(r => canvas.toBlob(r, "image/png"));
    const file = new File([blob], "linkedinguessr.png", { type: "image/png" });
    if (navigator.canShare?.({ files: [file] })) return await navigator.share({ files: [file], text });
    if (navigator.share) return await navigator.share({ text });
  } catch { /* fall through to copy */ }
  await navigator.clipboard?.writeText(text);
  toast("Score copied");
}

function drawShareCard(c, s) {
  const x = c.getContext("2d"), W = c.width, H = c.height;
  const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, "#1d1748"); g.addColorStop(1, "#120f2b");
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  x.strokeStyle = "rgba(255,255,255,.07)"; x.lineWidth = 2;
  for (let i = 0; i < W; i += 60) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i, H); x.stroke(); }
  for (let j = 0; j < H; j += 60) { x.beginPath(); x.moveTo(0, j); x.lineTo(W, j); x.stroke(); }
  const font = (w, sz) => `${w} ${sz}px -apple-system, BlinkMacSystemFont, "SF Pro Display", Helvetica, Arial, sans-serif`;
  x.fillStyle = "#fff"; x.font = font(700, 54); x.fillText("LinkedIn", 80, 130);
  const lw = x.measureText("LinkedIn").width; x.fillStyle = "#fecd19"; x.fillText("Guessr", 80 + lw, 130);
  x.fillStyle = "rgba(255,255,255,.6)"; x.font = font(600, 34); x.fillText("FINAL SCORE", 80, 300);
  x.fillStyle = "#fff"; x.font = font(800, 190); x.fillText(fmt(s.score), 72, 480);
  x.fillStyle = "rgba(255,255,255,.6)"; x.font = font(500, 38); x.fillText(`of ${fmt(s.max)} possible`, 80, 545);
  s.rounds.forEach((r, i) => {
    const y = 650 + i * 120, k = Math.max(0, Math.min(1, r.points / (5000 * r.multiplier)));
    x.fillStyle = "rgba(255,255,255,.12)"; roundRect(x, 80, y, W - 160, 34, 17); x.fill();
    x.fillStyle = k >= .8 ? "#30d158" : "#fecd19"; if (k > 0) { roundRect(x, 80, y, Math.max(34, (W - 160) * k), 34, 17); x.fill(); }
    x.fillStyle = "#fff"; x.font = font(600, 32); x.fillText(`Round ${i + 1}`, 80, y - 14);
    x.textAlign = "right"; x.fillText(`${fmt(r.points)}`, W - 80, y - 14); x.textAlign = "left";
  });
  x.fillStyle = "rgba(255,255,255,.55)"; x.font = font(500, 30); x.fillText(location.host, 80, H - 70);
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
function stepRow(c = {}, i = 0) {
  return `<div class="step" data-i="${i}">
    <input type="text" class="t" maxlength="80" placeholder="Title, e.g. Line Cook" value="${esc(c.title || "")}" aria-label="Step ${i + 1} title">
    <select class="o" aria-label="Step ${i + 1} organization type"><option value="">Organization type…</option>${config.orgTypes.map(o => `<option ${o === c.orgType ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>
    <input type="number" class="y" min="0" max="50" step="0.5" placeholder="Yrs" value="${c.years ?? ""}" aria-label="Step ${i + 1} years">
    <button type="button" class="iconbtn rm" aria-label="Remove step ${i + 1}">×</button></div>`;
}

function profileForm(p = {}, { editing = false } = {}) {
  const clues = p.clues?.length ? p.clues : [{}, {}, {}];
  const tags = new Set(p.tags || []);
  return `<div class="errors" id="errs" hidden></div>
    <div class="field"><label for="dn">Name shown at the reveal</label><input id="dn" type="text" maxlength="40" placeholder="First name + last initial, e.g. Maya R." value="${esc(p.displayName || "")}"><div class="help">First name and last initial only.</div></div>
    <div class="field"><span class="lbl">Career steps, earliest first (3–6)</span><div id="steps">${clues.map((c, i) => stepRow(c, i)).join("")}</div>
      <button type="button" class="chip" style="background:#f2f2f7;color:#1d1d1f" id="addstep">＋ Add step</button>
      <div class="help">Your last step is what players guess as your current role. Pick an organization type, never a company name.</div></div>
    <div class="field"><label for="fieldsel">Field you're in now</label><select id="fieldsel"><option value="">Choose…</option>${config.fields.map(f => `<option ${f === p.field ? "selected" : ""}>${esc(f)}</option>`).join("")}</select></div>
    <div class="field"><label for="sen">Career stage</label><select id="sen"><option value="">Choose…</option>${[["student", "Student"], ["early", "Early career"], ["mid", "Mid career"], ["late", "Late career"]].map(([v, l]) => `<option value="${v}" ${v === p.seniority ? "selected" : ""}>${l}</option>`).join("")}</select></div>
    <div class="field"><label for="bio">Short bio, shown after the round</label><textarea id="bio" maxlength="280" placeholder="One or two lines. No links.">${esc(p.bio || "")}</textarea></div>
    <div class="field"><span class="lbl">Tags</span><div class="tagset" id="tags">${config.suggestedTags.map(t => `<button type="button" class="tag" aria-pressed="${tags.has(t)}">${t}</button>`).join("")}</div></div>
    <div class="field"><label><input type="checkbox" id="pivot" ${p.pivot ? "checked" : ""}> My path has a surprising pivot</label></div>
    <div class="field"><label for="li">LinkedIn URL (optional)</label><input id="li" type="url" maxlength="200" placeholder="https://www.linkedin.com/in/your-name" value="${esc(p.linkedinUrl || "")}"><div class="help">Shown as a button at the end of your round.</div></div>
    ${editing ? "" : `<label class="consent"><input type="checkbox" id="consent"><span>I agree that this profile joins the <b>public</b> LinkedInGuessr game, and that my name and LinkedIn link (if given) show at the end of a round. I can edit or delete it any time with my private edit link.</span></label>
    <div id="ts" style="margin-top:14px"></div>`}`;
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
    clues: [...root.querySelectorAll(".step")].map(s => ({ title: s.querySelector(".t").value.trim(), orgType: s.querySelector(".o").value, years: s.querySelector(".y").value === "" ? NaN : Number(s.querySelector(".y").value) })),
    field: root.querySelector("#fieldsel").value, seniority: root.querySelector("#sen").value || null,
    bio: root.querySelector("#bio").value.trim(), tags: [...root.querySelectorAll('.tag[aria-pressed="true"]')].map(b => b.textContent),
    pivot: root.querySelector("#pivot").checked, linkedinUrl: root.querySelector("#li").value.trim() || null,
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
  shell(`<main class="page"><form class="panel" id="pf" novalidate>
    <h1>Add your profile</h1>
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
  const invite = `${location.origin}/#/join?invite=${r.inviteCode}`;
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
  if (!store.token) return join(new URLSearchParams());
  let d;
  try { d = await api("/api/me"); } catch (e) {
    if (e.status === 401) store.token = null;
    return shell(`<main class="page"><div class="panel"><h1>Link not valid</h1><p class="sub">${esc(e.message)}</p><a class="btn" href="#/join">Add your profile</a></div></main>`);
  }
  const p = d.profile, invite = `${location.origin}/#/join?invite=${p.inviteCode}`;
  shell(`<main class="page"><form class="panel" id="pf" novalidate>
    <h1>Your profile</h1>
    <p class="sub">${p.status === "active" ? "Live in the game." : "Hidden from the game while a removal request is reviewed."}${d.invitedBy ? ` Invited by ${esc(d.invitedBy)}.` : ""}</p>
    <div class="stats3"><div><b>${d.network[1]}</b><small>1st</small></div><div><b>${d.network[2]}</b><small>2nd</small></div><div><b>${d.network[3]}</b><small>3rd+</small></div></div>
    <span class="lbl">Your invite link</span><div class="copy" style="margin-bottom:18px"><input type="text" readonly value="${esc(invite)}" aria-label="Invite link"><button type="button" class="btn secondary" data-copy="${esc(invite)}">Copy</button></div>
    ${profileForm(p, { editing: true })}
    <div class="row" style="justify-content:space-between"><button type="button" class="btn danger" id="del">Delete my profile</button><button class="btn" id="save">Save changes</button></div>
    <p class="foot" style="color:#6e6e73"><button type="button" class="linkbtn" style="color:#6e6e73" id="signout">Forget this device</button></p>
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
    try { await api("/api/me", { method: "DELETE" }); store.token = null; toast("Deleted"); location.hash = "#/"; } catch (err) { toast(err.message); }
  };
  root.querySelector("#signout").onclick = () => { store.token = null; location.hash = "#/"; };
}

function privacy() {
  shell(`<main class="page"><div class="panel">
    <h1>Privacy & consent</h1>
    <p>LinkedInGuessr only shows people who agreed to be in it: people who signed up here, and connections who gave the owner permission. It doesn't scrape LinkedIn and isn't affiliated with LinkedIn.</p>
    <p>During a round, players only see job titles, organization types (never company names) and years. The name, bio and optional LinkedIn link show after the guess.</p>
    <p><b>Remove me:</b> every round result has an “Is this you? Remove me” link. The profile leaves the game right away while the request is reviewed.</p>
    <p><b>Sign-ups</b> can edit or delete their profile any time with their private edit link. Deleting removes the profile from the database.</p>
    <p>We store an anonymized hash of your network address for rate limiting, and game state for a few days. No ads, no trackers.</p>
    <a class="btn" href="#/">Back</a></div></main>`);
}

// ---------------- router ----------------
async function route() {
  const [path, query = ""] = location.hash.replace(/^#/, "").split("?");
  const params = new URLSearchParams(query || location.search);
  if (!config) { try { config = await api("/api/config"); } catch { config = { playableCount: 0, orgTypes: [], fields: [], suggestedTags: [] }; } }
  if (new URLSearchParams(location.search).get("invite")) { store.invite = new URLSearchParams(location.search).get("invite"); }
  const parts = path.split("/").filter(Boolean);
  if (parts[0] === "play") return play();
  if (parts[0] === "join") return join(params);
  if (parts[0] === "me") return me(parts[1]);
  if (parts[0] === "privacy") return privacy();
  return home();
}
window.addEventListener("hashchange", route);
route();
