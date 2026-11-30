/* GAME BOI v12: tournament extras (countdown, share, add to calendar), private earnings page, suspension notice + appeals,
   automatic reminders/ban expiry, light theme and Krio. Loads after wallet.js. Needs supabase_schema_v12_bans_reminders.sql
   for appeals and reminders; everything else works without it. */
(function () {
  "use strict";
  if (typeof views === "undefined" || typeof sb === "undefined" || !sb) return;
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { } }
  };
  const toast = m => { try { window.GBfx && GBfx.toast ? GBfx.toast(m) : alert(m); } catch (e) { alert(m); } };
  const sle = n => Number(n || 0).toLocaleString() + " SLE";
  const when = d => d ? new Date(d).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "";
  const miss = e => e && /relation|does not exist|schema cache|function/i.test(e.message || "");

  /* ---------- Theme and language ---------- */
  const KRIO = { "Home": "Hom", "Log in": "Lɔg in", "Sign up": "Sayn ɔp", "Wallet": "Wɔlɛt", "Add money": "Put mɔni", "Cash out": "Tek mɔni", "History": "Istri", "Cancel": "Kansul",
    "Done": "Dɔn", "Payments": "Pemɛnt", "Tournaments": "Tɔnamɛnt", "Register": "Rejista", "Save": "Sev", "Share": "Shɛa", "Good luck!": "Gud lɔk!", "You're in!": "Yu de insay!",
    "Your balance": "Yu mɔni", "My earnings": "Mi mɔni dɛn", "Add to calendar": "Put am na kalenda", "Welcome back": "Wɛlkɔm bak", "Saved": "Sev", "Notifications": "Nyuz dɛn" };
  const REV = Object.fromEntries(Object.entries(KRIO).map(([k, v]) => [v, k]));
  let lang = store.get("gb_lang") === "kri" ? "kri" : "en", walking = false;
  function applyTheme(t) { document.documentElement.setAttribute("data-theme", t === "light" ? "light" : "dark"); }
  function translate(root) {
    if (walking) return; walking = true;
    try {
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = w.nextNode())) {
        const raw = n.nodeValue, t = raw.trim();
        if (!t || !n.parentElement || /^(SCRIPT|STYLE|TEXTAREA|INPUT)$/.test(n.parentElement.tagName)) continue;
        const to = lang === "kri" ? KRIO[t] : REV[t];
        if (to) n.nodeValue = raw.replace(t, to);
      }
    } finally { walking = false; }
  }
  let pend = 0;
  const later = () => { if (pend) return; pend = setTimeout(() => { pend = 0; translate(document.body); }, 60); };
  try { applyTheme(store.get("gb_theme")); } catch (e) { }
  try { if (typeof MutationObserver !== "undefined") new MutationObserver(() => { if (!walking) later(); }).observe(document.body, { childList: true, subtree: true, characterData: true }); if (lang === "kri") later(); } catch (e) { }

  const settings = () => `<div class="card v12-set"><h3>Look and language</h3>
    <p class="muted sm">Theme</p><p><button class="chipbtn${store.get("gb_theme") === "light" ? "" : " on"}" data-v12="theme" data-v="dark">Dark</button> <button class="chipbtn${store.get("gb_theme") === "light" ? " on" : ""}" data-v12="theme" data-v="light">Light</button></p>
    <p class="muted sm">Language (main buttons and menus)</p><p><button class="chipbtn${lang === "en" ? " on" : ""}" data-v12="lang" data-v="en">English</button> <button class="chipbtn${lang === "kri" ? " on" : ""}" data-v12="lang" data-v="kri">Krio</button></p></div>`;

  /* ---------- Reminders and expired bans: ask the database to do its housekeeping now and then ---------- */
  function housekeeping() {
    if (!user) return;
    let last = 0; try { last = Number(sessionStorage.getItem("gb_hk") || 0); } catch (e) { }
    if (Date.now() - last < 10 * 60e3) return;
    try { sessionStorage.setItem("gb_hk", String(Date.now())); } catch (e) { }
    Promise.resolve(sb.rpc("run_housekeeping")).catch(() => { });
  }
  setTimeout(housekeeping, 3000);
  addEventListener("hashchange", () => setTimeout(housekeeping, 500));

  /* ---------- Suspension notice with appeal ---------- */
  async function banner() {
    if (!user) return "";
    const { data: me } = await sb.from("profiles").select("suspended").eq("id", user.id).maybeSingle();
    if (!me || !me.suspended) return "";
    const [b, a] = await Promise.all([
      sb.from("user_bans").select("reason,until").eq("user_id", user.id).maybeSingle(),
      sb.from("appeals").select("status,note,created_at").eq("user_id", user.id).order("created_at", { ascending: false }).limit(1)]);
    const ban = b && b.data, ap = a && a.data && a.data[0];
    const form = ap && ap.status === "open"
      ? `<p class="muted sm">Your appeal was sent on ${esc(when(ap.created_at))}. We will answer in your notifications.</p>`
      : `${ap && ap.status === "kept" ? `<p class="muted sm">Your last appeal was declined${ap.note ? ": " + esc(ap.note) : ""}. You may send a new one if you have more to say.</p>` : ""}
        <form id="v12-appeal"><label>Appeal<textarea name="m" rows="3" maxlength="500" minlength="5" required placeholder="Explain why the suspension should be lifted"></textarea></label><button class="btn sm">Send appeal</button></form>`;
    return `<div class="card v12-ban" role="alert"><b>Your account is suspended.</b>${ban ? `<br>Reason: ${esc(ban.reason)}${ban.until ? `<br>Ends: ${esc(when(ban.until))}` : "<br>This suspension has no end date."}` : ""}
      <p class="muted sm">You can look around but cannot join tournaments, trade or post while suspended.</p>${form}</div>`;
  }
  for (const k of ["/", "/me"]) {
    const o = views[k];
    if (o) views[k] = async (...a) => { const [h, b] = await Promise.all([o(...a), banner().catch(() => "")]); return b + h; };
  }

  /* ---------- Settings and earnings link on My account ---------- */
  const oMe = views["/me"];
  if (oMe) views["/me"] = async (...a) => (await oMe(...a)) + (user ? `<p><a class="btn alt" href="#/earnings">My earnings</a></p>` : "") + settings();

  /* ---------- Earnings (private) ---------- */
  views["/earnings"] = async () => {
    if (!user) return gate();
    const [pz, pay, wd, bal] = await Promise.all([
      sb.from("payouts").select("place,amount,status,paid_at,created_at,tournaments(name)").eq("user_id", user.id).order("created_at", { ascending: false }).limit(50),
      sb.from("payments").select("amount,currency,status,created_at").eq("user_id", user.id).neq("purpose", "wallet_topup").limit(500),
      sb.from("withdrawals").select("amount,status").eq("user_id", user.id).limit(500),
      sb.rpc("wallet_balance")]);
    const sum = (rows, f) => (rows || []).filter(f).reduce((t, r) => t + Number(r.amount || 0), 0);
    const P = pz.data || [], Y = (pay.data || []).filter(p => p.currency === "SLE");
    const tile = (v, l) => `<div class="card stat adm-tile"><b>${esc(v)}</b>${esc(l)}</div>`;
    const medal = n => n === 1 ? "🥇" : n === 2 ? "🥈" : n === 3 ? "🥉" : "#" + n;
    return `<h1>My earnings</h1><p class="muted sm">Only you can see this page.</p>
      <div class="adm-stats">${tile(sle(sum(P, () => true)), "Prizes won")}${tile(sle(sum(P, p => p.status === "paid")), "Prizes received")}${tile(Y.filter(p => p.status === "successful").length, "Paid entries")}
      ${tile(sle(sum(Y, p => p.status === "successful")), "Spent on entries")}${tile(sle(sum(Y, p => p.status === "refunded")), "Refunded to you")}${tile(sle(sum(wd.data, w => w.status === "paid")), "Cashed out")}
      ${bal.error ? "" : tile(sle(bal.data), "In your wallet")}</div>
      <h3>Win history</h3>${P.map(p => `<div class="card row"><span>${medal(p.place)} <b>${esc(p.tournaments?.name || "Tournament")}</b><br><span class="muted sm">${esc(when(p.paid_at || p.created_at))}</span></span><span><b>${esc(sle(p.amount))}</b><br><span class="muted sm">${p.status === "paid" ? "Paid" : "Waiting for payment"}</span></span></div>`).join("") || `<div class="empty">No prizes yet. Join a tournament and win one!</div>`}
      <p><a class="btn alt" href="#/wallet">Open wallet</a></p>`;
  };

  /* ---------- Tournament extras ---------- */
  const oT = views["/t"];
  const left = ms => { const s = Math.max(0, Math.floor(ms / 1000)), d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60); return d ? `${d}d ${h}h ${m}m` : h ? `${h}h ${m}m` : `${m}m ${s % 60}s`; };
  let cdTimer = 0;
  function tickCountdowns() {
    const els = app.querySelectorAll("[data-gb-cd]");
    if (!els.length) { clearInterval(cdTimer); cdTimer = 0; return; }
    els.forEach(el => {
      const start = new Date(el.dataset.gbCd).getTime(), reg = el.dataset.gbReg ? new Date(el.dataset.gbReg).getTime() : 0, now = Date.now();
      el.textContent = now >= start ? "Started" : (reg && now < reg ? "Registration closes in " + left(reg - now) : "Starts in " + left(start - now));
    });
  }
  if (oT) views["/t"] = async (id, ...r) => {
    const h = await oT(id, ...r);
    const { data: t } = await sb.from("tournaments").select("id,name,start_at,register_by,status").eq("id", id).maybeSingle();
    if (!t) return h;
    const box = `<div class="card v12-x"><span class="v12-cd" data-gb-cd="${esc(t.start_at)}" data-gb-reg="${t.status === "open" ? esc(t.register_by) : ""}" aria-live="off"></span>
      <span class="v12-xb"><button class="btn sm alt" data-v12="share" data-id="${esc(t.id)}" data-name="${esc(t.name)}">Share</button><button class="btn sm alt" data-v12="ics" data-id="${esc(t.id)}" data-name="${esc(t.name)}" data-start="${esc(t.start_at)}">Add to calendar</button></span></div>`;
    if (!cdTimer) cdTimer = setInterval(tickCountdowns, 1000);
    setTimeout(tickCountdowns, 0);
    return /<\/h1>/.test(h) ? h.replace(/<\/h1>/, "</h1>" + box) : box + h;
  };
  const icsText = s => String(s || "").replace(/\\/g, "\\\\").replace(/;/g, "\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
  const icsDate = d => new Date(d).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  function calendar(name, startIso, id) {
    const s = new Date(startIso), e = new Date(s.getTime() + 2 * 3600e3), url = location.origin + location.pathname + "#/t/" + id;
    const L = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Game Boi//EN", "BEGIN:VEVENT", "UID:" + id + "@gameboi", "DTSTAMP:" + icsDate(Date.now()), "DTSTART:" + icsDate(s), "DTEND:" + icsDate(e),
      "SUMMARY:" + icsText(name), "DESCRIPTION:" + icsText("Game Boi tournament. " + url), "URL:" + url, "BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:" + icsText(name + " starts in 1 hour"), "TRIGGER:-PT1H", "END:VALARM", "END:VEVENT", "END:VCALENDAR"];
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([L.join("\r\n")], { type: "text/calendar;charset=utf-8" }));
    a.download = "gameboi-tournament.ics"; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  /* ---------- Clicks and forms ---------- */
  app.addEventListener("click", async e => {
    const b = e.target.closest("[data-v12]");
    if (!b) return;
    const a = b.dataset.v12;
    if (a === "theme") { store.set("gb_theme", b.dataset.v); applyTheme(b.dataset.v); route(); }
    else if (a === "lang") { lang = b.dataset.v === "kri" ? "kri" : "en"; store.set("gb_lang", lang); translate(document.body); route(); setTimeout(() => translate(document.body), 150); }
    else if (a === "ics") calendar(b.dataset.name, b.dataset.start, b.dataset.id);
    else if (a === "share") {
      const url = location.origin + location.pathname + "#/t/" + b.dataset.id, text = b.dataset.name + " on Game Boi";
      try { if (navigator.share) { await navigator.share({ title: b.dataset.name, text, url }); return; } } catch (err) { if (err && err.name === "AbortError") return; }
      try { await navigator.clipboard.writeText(url); toast("Link copied"); } catch (err) { prompt("Copy this link:", url); }
    }
  });
  app.addEventListener("submit", async e => {
    if (e.target.id !== "v12-appeal") return;
    e.preventDefault();
    const m = String(new FormData(e.target).get("m") || "").trim();
    const btn = e.target.querySelector("button"); btn.disabled = true;
    const { error } = await sb.rpc("submit_appeal", { p_message: m });
    if (error) { btn.disabled = false; return alert(miss(error) ? "Appeals are not set up yet." : error.message); }
    toast("Appeal sent."); route();
  });
})();
