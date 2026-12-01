/* GAME BOI v9: admin dashboard. Loads after v8.js. Needs supabase_schema_v9_admin.sql (run once in Supabase).
   Tabs: Overview, Payments, Refunds, Cash-outs, Prizes, Sales, Tournaments, Users, Reports, Messages, Activity.
   v11 (needs supabase_schema_v11_wallet_payouts.sql): wallets, automatic payouts via Monime (send-payout), staff role, sales report.
   Money moves only when an admin presses a send button. Without automatic payouts the admin sends it by hand and records the reference. Every admin action is also checked on the server (is_admin()). */
(function () {
  "use strict";
  if (typeof views === "undefined" || typeof sb === "undefined" || !sb) return;

  const say = m => { try { window.GBfx && GBfx.toast ? GBfx.toast(m) : alert(m); } catch (e) { alert(m); } };
  const missing = e => e && /relation|does not exist|schema cache|function/i.test(e.message || "");
  const SETUP = `<div class="msg">This part needs <b>supabase_schema_v9_admin.sql</b> to be run once in Supabase (SQL Editor).</div>`;
  const sle = n => Number(n || 0).toLocaleString() + " SLE";
  const when = d => d ? new Date(d).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "–";
  const dayLabel = d => new Date(d + "T00:00:00").toLocaleDateString([], { day: "numeric", month: "short" });
  const PILL = { successful: "s-open", approved: "s-open", refunded: "s-open", open: "s-open", failed: "s-live", rejected: "s-live", cancelled: "s-live", live: "s-live" };
  const pill = s => `<span class="pill ${PILL[s] || ""}">${esc(s)}</span>`;
  const isOpenRefund = r => r.status === "requested" || r.status === "approved";
  let lastStats = null, payRows = [];

  /* A small form dialog (works on phones, unlike a chain of prompt() boxes). Resolves to {field: value} or null. */
  function formModal(title, intro, fields, ok) {
    return new Promise(resolve => {
      const o = document.createElement("div");
      o.className = "adm-modal"; o.setAttribute("role", "dialog"); o.setAttribute("aria-modal", "true"); o.setAttribute("aria-label", title);
      const input = f => f.type === "select"
        ? `<select name="${f.name}">${(f.options || []).map(([v, t]) => `<option value="${esc(v)}"${v === f.value ? " selected" : ""}>${esc(t)}</option>`).join("")}</select>`
        : f.long
        ? `<textarea name="${f.name}" rows="3" maxlength="${f.max || 300}"${f.min ? ` minlength="${f.min}"` : ""}${f.required ? " required" : ""} placeholder="${esc(f.ph || "")}">${esc(f.value || "")}</textarea>`
        : `<input name="${f.name}" type="${f.type || "text"}"${f.mode ? ` inputmode="${f.mode}"` : ""} maxlength="${f.max || 100}"${f.min ? ` minlength="${f.min}"` : ""}${f.required ? " required" : ""} placeholder="${esc(f.ph || "")}"${f.value ? ` value="${esc(f.value)}"` : ""}${f.step ? ` step="${f.step}"` : ""} autocomplete="off">`;
      o.innerHTML = `<form class="adm-box"><h3>${esc(title)}</h3>${intro ? `<p class="muted sm">${esc(intro)}</p>` : ""}${fields.map(f => `<label>${esc(f.label)}${input(f)}${f.hint ? `<small>${esc(f.hint)}</small>` : ""}</label>`).join("")}<div class="adm-actions"><button class="btn">${esc(ok || "Save")}</button><button type="button" class="btn alt" data-x>Cancel</button></div></form>`;
      const key = e => { if (e.key === "Escape") close(null); };
      const close = v => { o.remove(); document.removeEventListener("keydown", key); resolve(v); };
      o.addEventListener("click", e => { if (e.target === o || e.target.closest("[data-x]")) close(null); });
      o.querySelector("form").addEventListener("submit", e => { e.preventDefault(); close(Object.fromEntries([...new FormData(e.target)].map(([k, v]) => [k, String(v).trim()]))); });
      document.addEventListener("keydown", key);
      document.body.appendChild(o);
      const first = o.querySelector("input,textarea,select"); if (first) first.focus();
    });
  }
  const askForm = (...a) => (window.GBadmForm || formModal)(...a); // window.GBadmForm lets tests replace the dialog
  const PHONE = (req, hint) => ({ name: "phone", label: "Mobile money number", type: "tel", mode: "tel", min: req ? 8 : 0, max: 18, required: !!req, ph: "e.g. 076123456", hint });
  function copyText(t) {
    const fallback = () => prompt("Copy this number:", t);
    try { navigator.clipboard.writeText(t).then(() => say("Number copied: " + t), fallback); } catch (e) { fallback(); }
  }

  const TABS = [["", "Overview"], ["payments", "Payments"], ["refunds", "Refunds"], ["cashouts", "Cash-outs"], ["prizes", "Prizes"], ["sales", "Sales"], ["tournaments", "Tournaments"],
    ["users", "Users"], ["appeals", "Appeals"], ["reports", "Reports"], ["messages", "Messages"], ["activity", "Activity"]];

  const STAFF_TABS = ["payments", "refunds", "users"]; // staff decide refunds and message players; only admins move money
  const tabsFor = () => isAdmin ? TABS : TABS.filter(t => STAFF_TABS.includes(t[0]));
  function head(cur, st) {
    const n = k => Number(st && st[k]) || 0;
    const badge = { refunds: n("refunds_requested") + n("refunds_approved"), reports: n("reports_open") + n("disputes_open"), payments: n("needs_refund"), cashouts: n("withdrawals_pending"), prizes: n("prizes_pending"), appeals: n("appeals_open") };
    return `<h1>${isAdmin ? "Admin" : "Staff"}</h1><nav class="adm-tabs" aria-label="Admin sections">${tabsFor().map(([k, t]) =>
      `<a href="#/admin${k ? "/" + k : ""}" class="${k === cur ? "on" : ""}"${k === cur ? ' aria-current="page"' : ""}>${esc(t)}${badge[k] ? `<b>${badge[k]}</b>` : ""}</a>`).join("")}</nav>`;
  }

  /* ---------- Overview ---------- */
  function chart(rows) {
    const r = rows || [], peak = Math.max(0, ...r.map(x => Number(x.total))), max = Math.max(1, peak);
    const W = 560, H = 150, pad = 22, bw = W / Math.max(r.length, 1);
    const bars = r.map((x, i) => {
      const h = Math.round((Number(x.total) / max) * (H - pad - 16));
      return `<rect x="${(i * bw + 4).toFixed(1)}" y="${H - pad - h}" width="${(bw - 8).toFixed(1)}" height="${Math.max(h, 1)}" rx="3"><title>${esc(dayLabel(x.day))}: ${esc(sle(x.total))} (${x.n} payment${x.n === 1 ? "" : "s"})</title></rect>`;
    }).join("");
    return `<svg class="adm-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Paid entry fees per day, last ${r.length} days">${bars}` +
      `<text x="4" y="${H - 6}">${esc(r.length ? dayLabel(r[0].day) : "")}</text>` +
      `<text x="${W - 4}" y="${H - 6}" text-anchor="end">${esc(r.length ? dayLabel(r[r.length - 1].day) : "")}</text>` +
      `<text x="${W - 4}" y="12" text-anchor="end">Best day: ${esc(sle(peak))}</text></svg>`;
  }

  async function overview(st, err) {
    if (err) return missing(err) ? SETUP : msg(err.message);
    const { data: rev } = await sb.rpc("admin_revenue_by_day", { p_days: 14 });
    const n = k => Number(st[k]) || 0;
    const tile = (v, label, href) => `<a class="card stat adm-tile" href="${href}"><b>${esc(v)}</b>${esc(label)}</a>`;
    const todo = [
      [n("refunds_requested"), "refund request(s) waiting for a decision", "#/admin/refunds"],
      [n("refunds_approved"), "approved refund(s) where the money still has to be sent", "#/admin/refunds"],
      [n("needs_refund"), "paid entr(ies) for full tournaments with no refund started", "#/admin/payments"],
      [n("withdrawals_pending"), "cash-out request(s) waiting to be paid", "#/admin/cashouts"],
      [n("prizes_pending"), "prize(s) waiting to be paid", "#/admin/prizes"],
      [n("disputes_open"), "disputed match(es)", "#/admin/reports"],
      [n("reports_open"), "open listing report(s)", "#/admin/reports"],
      [n("payments_pending"), "payment(s) still pending (last 3 days)", "#/admin/payments"]
    ].filter(x => x[0] > 0);
    return `<div class="adm-stats">
      ${tile(sle(st.revenue_total), "Paid entry fees, all time", "#/admin/payments")}
      ${tile(sle(st.revenue_30d), "Paid, last 30 days", "#/admin/payments")}
      ${tile(sle(st.refunded_total), "Refunded so far", "#/admin/refunds")}
      ${tile(sle(st.wallets_total), "Held in player wallets", "#/admin/users")}
      ${tile(n("users"), "Players (" + n("users_7d") + " new this week)", "#/admin/users")}
      ${tile(n("tournaments_open") + n("tournaments_live"), "Open or live tournaments", "#/admin/tournaments")}
      ${tile(n("listings_active"), "Active listings", "#/admin/reports")}
    </div>
    <div class="card"><h3>Needs your attention</h3>${todo.length ? `<ul class="adm-todo">${todo.map(([c, t, h]) => `<li><a href="${h}"><b>${c}</b> ${esc(t)}</a></li>`).join("")}</ul>` : `<p class="muted">Nothing needs attention right now.</p>`}</div>
    <div class="card"><h3>Paid entry fees, last 14 days</h3>${chart(rev)}<p class="muted sm">Counts payments confirmed by Monime, in SLE. Refunded payments are removed once the refund is recorded.</p></div>`;
  }

  /* ---------- Payments ---------- */
  const PURPOSE = { wallet_topup: "Wallet top-up", tournament_entry: "Tournament entry" };
  async function payments() {
    const { data, error } = await sb.from("payments")
      .select("id,amount,currency,status,purpose,provider,note,created_at,provider_order,profiles(username),tournaments(name),refund_requests(id,status)")
      .order("created_at", { ascending: false }).limit(300);
    if (error) return missing(error) ? SETUP : msg(error.message);
    payRows = data || [];
    const needs = p => p.status === "successful" && /^Tournament full/i.test(p.note || "") && !(p.refund_requests || []).length;
    const sum = s => payRows.filter(p => p.status === s && p.currency === "SLE").reduce((t, p) => t + Number(p.amount), 0);
    const cnt = s => payRows.filter(p => p.status === s).length;
    const chips = [["all", "All"], ["successful", "Paid"], ["pending", "Pending"], ["failed", "Failed"], ["refunded", "Refunded"], ["need", "Needs refund"]];
    const rows = payRows.map(p => {
      const who = p.profiles?.username || "?", what = p.tournaments?.name || PURPOSE[p.purpose] || p.purpose;
      const act = p.status === "successful" && isAdmin && p.purpose !== "wallet_topup"
        ? ((p.refund_requests || []).some(isOpenRefund)
          ? `<a class="tag" href="#/admin/refunds">Refund in progress</a>`
          : `<button class="btn sm alt" data-adm="open-refund" data-id="${p.id}">Refund</button>`)
        : "";
      return `<tr data-st="${esc(p.status)}" data-need="${needs(p) ? 1 : 0}" data-q="${esc([who, what, p.provider_order, p.note].join(" ").toLowerCase())}">
        <td>${esc(when(p.created_at))}</td><td>${esc(who)}</td><td>${esc(what)}${p.provider === "wallet" ? ' <span class="tag">wallet</span>' : ""}${p.provider_order ? `<br><span class="muted sm">Order ${esc(p.provider_order)}</span>` : ""}${p.note ? `<br><span class="muted sm">${esc(p.note)}</span>` : ""}</td>
        <td>${esc(Number(p.amount).toLocaleString() + " " + p.currency)}</td><td>${pill(p.status)}${needs(p) ? ' <span class="tag s-disputed">needs refund</span>' : ""}</td><td>${act}</td></tr>`;
    }).join("");
    return `<div class="adm-sum"><span><b>${cnt("successful")}</b> paid · ${esc(sle(sum("successful")))}</span><span><b>${cnt("refunded")}</b> refunded · ${esc(sle(sum("refunded")))}</span><span><b>${cnt("pending")}</b> pending</span><span><b>${cnt("failed")}</b> failed</span></div>
    <div class="adm-filters">${chips.map(([v, t], i) => `<button type="button" class="chipbtn${i ? "" : " on"}" data-adm="pf" data-v="${v}">${esc(t)}</button>`).join("")}
      <input id="adm-pq" type="search" placeholder="Search player, tournament or order" aria-label="Search payments"><button type="button" class="btn sm alt" data-adm="csv">Download CSV</button></div>
    ${payRows.length ? `<div class="scroll"><table id="adm-pt"><thead><tr><th>Date</th><th>Player</th><th>For</th><th>Amount</th><th>Status</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="muted sm">Showing the latest ${payRows.length} payments. Use the Monime dashboard for older history.</p>` : `<div class="empty">No payments yet.</div>`}`;
  }

  function applyPayFilter() {
    const f = app.querySelector("[data-adm='pf'].on"), v = f ? f.dataset.v : "all";
    const q = (app.querySelector("#adm-pq")?.value || "").trim().toLowerCase();
    app.querySelectorAll("#adm-pt tbody tr").forEach(tr => {
      const okS = v === "all" || (v === "need" ? tr.dataset.need === "1" : tr.dataset.st === v);
      tr.hidden = !(okS && (!q || tr.dataset.q.includes(q)));
    });
  }

  const csvCell = v => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  function exportCsv() {
    if (!payRows.length) return say("No payments to export.");
    const lines = [["Date", "Player", "For", "Amount", "Currency", "Status", "Order", "Note", "Refund"].map(csvCell).join(",")];
    payRows.forEach(p => lines.push([new Date(p.created_at).toISOString(), p.profiles?.username, p.tournaments?.name || PURPOSE[p.purpose] || p.purpose, p.amount, p.currency, p.status, p.provider_order,
      p.note, (p.refund_requests || []).map(r => r.status).join("/")].map(csvCell).join(",")));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" }));
    a.download = "gameboi-payments-" + new Date().toISOString().slice(0, 10) + ".csv";
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  /* ---------- Money sending helpers (shared by refunds, cash-outs and prizes) ---------- */
  const payLine = r => r.payout_state === "failed" ? `<span class="tag s-disputed">Automatic send failed</span> <span class="muted sm">${esc(r.payout_failure || "")}</span><br>`
    : r.payout_state === "processing" ? `<span class="tag">Monime is processing this payout</span><br>`
    : r.payout_state === "sending" ? `<span class="tag s-disputed">Send started, answer unclear</span> <span class="muted sm">${esc(r.payout_failure || "Check the Monime dashboard before trying again.")}</span><br>`
    : r.payout_state === "completed" ? `<span class="muted sm">Sent automatically through Monime</span><br>` : "";
  const payBtns = (kind, r, extra) => {
    const st = r.payout_state;
    if (st === "processing") return `<button class="btn sm" data-adm="sync" data-kind="${kind}" data-id="${r.id}">Check status</button>`;
    if (st === "sending") return `<button class="btn sm alt" data-adm="reset" data-kind="${kind}" data-id="${r.id}">I checked Monime: reset</button>`;
    return (extra || "") + `<button class="btn sm" data-adm="send" data-kind="${kind}" data-id="${r.id}" data-phone="${esc(r.payout_phone || r.phone || "")}" data-prov="${esc(r.payout_provider || r.provider || "")}" data-amt="${esc(r.amount)}">Send via Monime</button>`;
  };
  const PAYMSG = { completed: "Sent. Monime confirmed the payout.", processing: "Sent to Monime. It is still processing: press “Check status” in a minute.", failed: "Monime could not complete the payout." };
  async function callPayout(body) {
    const r = await sb.functions.invoke("send-payout", { body });
    if (r.error) return { error: { message: await fnErr(r.error, "Could not reach the payout service.") } };
    if (r.data && r.data.state === "failed") return { error: { message: PAYMSG.failed + " Nothing was taken from the player. See the note on the card." } };
    return { data: r.data };
  }
  const PROV = [["m17", "Orange Money"], ["m18", "Afrimoney"]];

  /* ---------- Refunds ---------- */
  async function refunds() {
    const { data, error } = await sb.from("refund_requests")
      .select("id,amount,currency,reason,source,status,admin_note,refund_reference,payout_phone,payout_state,payout_failure,payout_provider,created_at,decided_at,u:profiles!refund_requests_user_id_fkey(username),d:profiles!refund_requests_decided_by_fkey(username),payments(provider,provider_order,purpose,tournaments(name))")
      .order("created_at", { ascending: false }).limit(200);
    if (error) return missing(error) ? SETUP : msg(error.message);
    const all = data || [];
    const numLine = r => isOpenRefund(r)
      ? (r.payout_phone
        ? `<span class="adm-send">Send the money to <b>${esc(r.payout_phone)}</b> <button type="button" class="btn sm alt" data-adm="copy" data-v="${esc(r.payout_phone)}">Copy number</button><button type="button" class="btn sm alt" data-adm="set-phone" data-id="${r.id}">Change</button></span>`
        : `<span class="adm-send"><span class="tag s-disputed">No number yet</span> Waiting for the player to add their mobile money number. <button type="button" class="btn sm alt" data-adm="set-phone" data-id="${r.id}">Enter it myself</button></span>`)
      : (r.payout_phone ? `<span class="adm-send muted sm">Number: ${esc(r.payout_phone)}</span>` : "");
    const refundBtns = r => {
      if (!isAdmin) return `<span class="muted sm">An admin sends the money.</span>`;
      if (r.payments?.provider === "wallet") return `<button class="btn sm" data-adm="to-wallet" data-id="${r.id}">Refund to wallet</button>`;
      const busy = r.payout_state === "processing" || r.payout_state === "sending";
      return payBtns("refund", r, busy ? "" : `<button class="btn sm alt" data-adm="to-wallet" data-id="${r.id}">Refund to wallet</button><button class="btn sm alt" data-adm="paid" data-id="${r.id}">Mark as refunded</button>`);
    };
    const card = (r, actions) => `<div class="card adm-r"><div class="row"><span><b>${esc(r.u?.username || "?")}</b> · <b>${esc(r.amount)} ${esc(r.currency)}</b> ${pill(r.status)}<br>
      <span class="muted sm">${esc(r.payments?.tournaments?.name || r.payments?.purpose || "Payment")}${r.payments?.provider_order ? " · Order " + esc(r.payments.provider_order) : ""} · ${esc(when(r.created_at))}${r.source === "admin" ? " · started by admin" : ""}</span><br>
      ${numLine(r)}${payLine(r)}<br>Reason: ${esc(r.reason)}${r.admin_note ? `<br><span class="muted sm">Admin note: ${esc(r.admin_note)}</span>` : ""}${r.refund_reference ? `<br><span class="muted sm">Refund reference: ${esc(r.refund_reference)}${r.d?.username ? " · by " + esc(r.d.username) : ""}</span>` : ""}</span>
      <span>${actions || ""}</span></div></div>`;
    const wait = all.filter(r => r.status === "requested"), send = all.filter(r => r.status === "approved"), done = all.filter(r => !isOpenRefund(r)).slice(0, 50);
    return `<h3>Waiting for a decision</h3>${wait.map(r => card(r, `<button class="btn sm" data-adm="approve" data-id="${r.id}">Approve</button><button class="btn sm alt" data-adm="reject" data-id="${r.id}">Decline</button>`)).join("") || `<div class="empty">No requests waiting.</div>`}
    <h3>Approved: send the money</h3><p class="muted sm">“Send via Monime” sends it for you when automatic sending is switched on. Otherwise send it yourself (Monime dashboard or mobile money) and press “Mark as refunded” with the reference. “Refund to wallet” puts the money in the player's Game Boi wallet instantly.</p>
    ${send.map(r => card(r, refundBtns(r))).join("") || `<div class="empty">Nothing to send.</div>`}
    <h3>History</h3>${done.map(r => card(r)).join("") || `<div class="empty">No finished refunds yet.</div>`}`;
  }

  /* ---------- Cash-outs (players taking money out of their wallet) ---------- */
  async function cashouts() {
    const { data, error } = await sb.from("withdrawals").select("*,u:profiles!withdrawals_user_id_fkey(username)").order("created_at", { ascending: false }).limit(150);
    if (error) return missing(error) ? SETUP.replace("v9_admin", "v11_wallet_payouts") : msg(error.message);
    const rows = data || [], wait = rows.filter(r => r.status === "requested"), done = rows.filter(r => r.status !== "requested").slice(0, 50);
    const card = (r, act) => `<div class="card adm-r"><div class="row"><span><b>${esc(r.u?.username || "?")}</b> · <b>${esc(sle(r.amount))}</b> ${pill(r.status)}<br>
      <span class="adm-send">${r.status === "requested" ? "Send to" : "Number"} <b>${esc(r.phone)}</b> (${esc(r.provider === "m18" ? "Afrimoney" : "Orange Money")}) <button type="button" class="btn sm alt" data-adm="copy" data-v="${esc(r.phone)}">Copy number</button></span>
      ${payLine(r)}<span class="muted sm">${esc(when(r.created_at))}${r.reference ? " · Reference " + esc(r.reference) : ""}${r.note ? " · " + esc(r.note) : ""}</span></span><span>${act || ""}</span></div></div>`;
    return `<p class="muted">The player's wallet was already reduced when they asked. Pay them, then record it. If you decline, the money goes back to their wallet.</p>
    <h3>Waiting to be paid</h3>${wait.map(r => card(r, payBtns("withdrawal", r, `<button class="btn sm alt" data-adm="wd-paid" data-id="${r.id}">Mark as paid</button>`) + (r.payout_state === "processing" || r.payout_state === "sending" ? "" : `<button class="btn sm alt" data-adm="wd-reject" data-id="${r.id}">Decline</button>`))).join("") || `<div class="empty">No cash-outs waiting.</div>`}
    <h3>History</h3>${done.map(r => card(r)).join("") || `<div class="empty">Nothing yet.</div>`}`;
  }

  /* ---------- Prizes ---------- */
  async function prizes() {
    const { data, error } = await sb.from("payouts").select("*,u:profiles!payouts_user_id_fkey(username),tournaments(name)").order("created_at", { ascending: false }).limit(150);
    if (error) return missing(error) ? SETUP.replace("v9_admin", "v11_wallet_payouts") : msg(error.message);
    const rows = data || [], wait = rows.filter(r => r.status === "pending"), done = rows.filter(r => r.status === "paid").slice(0, 50);
    const card = (r, act) => `<div class="card adm-r"><div class="row"><span><b>${esc(r.u?.username || "?")}</b> · place ${esc(r.place)} · <b>${esc(sle(r.amount))}</b> ${pill(r.status)}<br>
      <span class="muted sm">${esc(r.tournaments?.name || "Tournament")}${r.paid_at ? " · paid " + esc(when(r.paid_at)) : ""}${r.note ? " · " + esc(r.note) : ""}</span><br>${r.payout_phone ? `<span class="muted sm">Number: ${esc(r.payout_phone)}</span><br>` : ""}${payLine(r)}</span><span>${act || ""}</span></div></div>`;
    const busy = r => r.payout_state === "processing" || r.payout_state === "sending";
    return `<div class="adm-filters"><button type="button" class="btn sm" data-adm="add-prize">Add a prize</button></div>
    <p class="muted">Prize money is paid by you. “To wallet” credits the winner's Game Boi wallet instantly, “Send via Monime” pays their mobile money number.</p>
    <h3>Waiting to be paid</h3>${wait.map(r => card(r, payBtns("prize", r, busy(r) ? "" : `<button class="btn sm alt" data-adm="prize-wallet" data-id="${r.id}">To wallet</button><button class="btn sm alt" data-adm="prize-paid" data-id="${r.id}">Mark as paid</button>`))).join("") || `<div class="empty">No prizes waiting.</div>`}
    <h3>Paid</h3>${done.map(r => card(r)).join("") || `<div class="empty">Nothing yet.</div>`}`;
  }

  /* ---------- Sales report ---------- */
  const iso = d => d.toISOString().slice(0, 10);
  const lastReport = { v: null };
  function download(name, lines, type) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["﻿" + lines.join("\r\n")], { type: type || "text/csv;charset=utf-8" }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  async function salesBox(from, to) {
    const { data, error } = await sb.rpc("admin_sales_report", { p_from: from, p_to: to });
    if (error) return msg(error.message);
    lastReport.v = data;
    const n = k => Number(data[k]) || 0, net = n("collected") - n("refunded");
    const tile = (v, l) => `<div class="card stat adm-tile"><b>${esc(v)}</b>${esc(l)}</div>`;
    const tbl = (head, rows) => rows.length ? `<div class="scroll"><table><thead><tr>${head.map(h => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>` : `<div class="empty">Nothing in this period.</div>`;
    return `<div class="adm-stats">${tile(sle(n("collected")), "Entry fees collected (" + n("entries") + " entries)")}${tile(sle(n("refunded")), "Refunded (" + n("refund_count") + ")")}${tile(sle(net), "Net after refunds")}
      ${tile(sle(n("via_wallet")), "Paid from wallets")}${tile(sle(n("topups")), "Wallet top-ups (not income)")}${tile(sle(n("prizes_paid")), "Prizes paid out")}${tile(sle(n("withdrawals_paid")), "Cash-outs paid")}</div>
    <div class="card"><h3>Per day</h3>${chart(data.by_day || [])}</div>
    <h3>By tournament</h3>${tbl(["Tournament", "Entries", "Collected", "Refunded"], (data.by_tournament || []).map(x => [x.name, x.entries, sle(x.collected), sle(x.refunded)]))}
    <h3>Top players by spending</h3>${tbl(["Player", "Entries", "Spent"], (data.by_player || []).map(x => [x.name, x.entries, sle(x.spent)]))}
    <p class="muted sm">Top-ups are money players put in their wallet. They count as income only when spent on an entry. Dates are by payment day.</p>`;
  }
  async function sales() {
    const t = new Date(), f = new Date(Date.now() - 29 * 864e5);
    return `<form id="adm-sales" class="adm-filters"><label class="sm">From <input type="date" name="from" value="${iso(f)}" required></label><label class="sm">To <input type="date" name="to" value="${iso(t)}" required></label><button class="btn sm">Show</button>
      ${[["7", "7 days"], ["30", "30 days"], ["90", "90 days"], ["m", "This month"]].map(([k, l]) => `<button type="button" class="chipbtn" data-adm="sp" data-d="${k}">${l}</button>`).join("")}
      <button type="button" class="btn sm alt" data-adm="sales-csv">Download CSV</button></form>
    <div id="adm-sbox">${await salesBox(iso(f), iso(t))}</div>`;
  }
  function salesCsv() {
    const d = lastReport.v; if (!d) return say("Nothing to export.");
    const L = [["Sales report", d.from, d.to], ["Collected", d.collected], ["Entries", d.entries], ["Refunded", d.refunded], ["Paid from wallets", d.via_wallet], ["Wallet top-ups", d.topups], ["Prizes paid", d.prizes_paid], ["Cash-outs paid", d.withdrawals_paid], [],
      ["Day", "Collected", "Entries"], ...(d.by_day || []).map(x => [x.day, x.total, x.n]), [], ["Tournament", "Entries", "Collected", "Refunded"], ...(d.by_tournament || []).map(x => [x.name, x.entries, x.collected, x.refunded]),
      [], ["Player", "Entries", "Spent"], ...(d.by_player || []).map(x => [x.name, x.entries, x.spent])];
    download("gameboi-sales-" + d.from + "-to-" + d.to + ".csv", L.map(r => r.map(csvCell).join(",")));
  }

  /* ---------- Appeals (suspended players asking to be restored) ---------- */
  async function appeals() {
    const { data, error } = await sb.from("appeals").select("id,user_id,message,status,note,created_at,decided_at,u:profiles!appeals_user_id_fkey(username)").order("created_at", { ascending: false }).limit(100);
    if (error) return missing(error) ? SETUP.replace("v9_admin", "v12_bans_reminders") : msg(error.message);
    const rows = data || [], open = rows.filter(x => x.status === "open"), done = rows.filter(x => x.status !== "open").slice(0, 30);
    const ids = [...new Set(open.map(x => x.user_id))];
    const { data: bans } = ids.length ? await sb.from("user_bans").select("user_id,reason,until").in("user_id", ids) : { data: [] };
    const ban = Object.fromEntries((bans || []).map(b => [b.user_id, b]));
    const card = (x, act) => `<div class="card adm-r"><div class="row"><span><b>${esc(x.u?.username || "?")}</b> ${pill(x.status)}<br><span class="muted sm">${esc(when(x.created_at))}</span><br>
      ${ban[x.user_id] ? `<span class="muted sm">Suspended for: ${esc(ban[x.user_id].reason)}${ban[x.user_id].until ? " · ends " + esc(when(ban[x.user_id].until)) : " · no end date"}</span><br>` : ""}“${esc(x.message)}”${x.note ? `<br><span class="muted sm">Answer: ${esc(x.note)}</span>` : ""}</span><span>${act || ""}</span></div></div>`;
    return `<h3>Waiting for an answer</h3>${open.map(x => card(x, isAdmin ? `<button class="btn sm" data-adm="appeal-yes" data-id="${x.id}">Restore account</button><button class="btn sm alt" data-adm="appeal-no" data-id="${x.id}">Keep suspended</button>` : "")).join("") || `<div class="empty">No appeals waiting.</div>`}
    <h3>Answered</h3>${done.map(x => card(x)).join("") || `<div class="empty">Nothing yet.</div>`}`;
  }

  /* ---------- Tournaments ---------- */
  async function tournaments() {
    const { data, error } = await sb.from("tournaments").select("id,name,status,entry_fee,currency,max_participants,start_at,games(name),participants(count)")
      .order("start_at", { ascending: false }).limit(60);
    if (error) return msg(error.message);
    const rows = (data || []).map(t => `<tr><td><a href="#/t/${t.id}">${esc(t.name)}</a><br><span class="muted sm">${esc(t.games?.name || "")}</span></td><td>${esc(when(t.start_at))}</td>
      <td>${Number(t.entry_fee) ? esc(t.entry_fee + " " + t.currency) : "Free"}</td><td>${esc(t.participants?.[0]?.count ?? 0)}/${esc(t.max_participants)}</td><td>${pill(t.status)}</td>
      <td>${["open", "closed", "live"].includes(t.status) ? `<button class="btn sm alt" data-adm="cancel-t" data-id="${t.id}" data-name="${esc(t.name)}">Cancel &amp; refund</button>` : ""}${isAdmin ? `<button class="btn sm alt" data-adm="del-t" data-id="${t.id}" data-name="${esc(t.name)}">Delete</button>` : ""}</td></tr>`).join("");
    return `<p class="muted">Cancelling a tournament tells every player and starts a refund for everyone who paid. You then send the money and record it on the Refunds tab. Delete removes a tournament completely (only when no entry fees are paid or waiting).</p>
    ${rows ? `<div class="scroll"><table><thead><tr><th>Tournament</th><th>Starts</th><th>Entry</th><th>Players</th><th>Status</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : `<div class="empty">No tournaments yet.</div>`}`;
  }

  /* ---------- Users ---------- */
  let staffSet = new Set();
  const urow = p => `<div class="card row adm-u"><span><b>${esc(p.username)}</b> ${p.suspended ? '<span class="tag s-disputed">suspended</span>' : ""}${staffSet.has(p.id) ? ' <span class="tag">staff</span>' : ""}<br><span class="muted sm">Joined ${esc(new Date(p.created_at).toLocaleDateString())}</span></span>
    <span>${user && p.id === user.id ? '<span class="muted sm">You</span>' : `<button class="btn sm alt" data-adm="msg-user" data-id="${p.id}" data-name="${esc(p.username)}">Message</button>${isAdmin ? `<button class="btn sm alt" data-adm="wallet" data-id="${p.id}" data-name="${esc(p.username)}">Wallet</button><button class="btn sm alt" data-adm="staff" data-id="${p.id}" data-name="${esc(p.username)}" data-on="${!staffSet.has(p.id)}">${staffSet.has(p.id) ? "Remove staff" : "Make staff"}</button>${p.suspended ? `<button class="btn sm" data-adm="restore" data-id="${p.id}" data-name="${esc(p.username)}">Restore</button>` : `<button class="btn sm alt" data-adm="suspend" data-id="${p.id}" data-name="${esc(p.username)}">Suspend</button>`}` : ""}`}</span></div>`;
  async function users() {
    const { data, error } = await sb.from("profiles").select("id,username,suspended,created_at").order("created_at", { ascending: false }).limit(50);
    if (error) return msg(error.message);
    if (isAdmin) { const st = await sb.rpc("admin_list_staff"); staffSet = new Set((st.data || []).map(x => x.user_id)); }
    return `<form id="adm-us" class="adm-search"><input name="q" placeholder="Find a player by username" maxlength="20" aria-label="Find a player"><button class="btn sm">Search</button></form>
    <div id="adm-ul">${(data || []).map(urow).join("") || `<div class="empty">No players yet.</div>`}</div><p class="muted sm">Showing the newest 50. Use search to find anyone else. Staff can decide refunds and message players but cannot move money or suspend players. Admin rights can only be given in the Supabase SQL editor.</p>`;
  }

  /* ---------- Reports and disputes ---------- */
  async function reports() {
    const [r, d] = await Promise.all([
      sb.from("reports").select("*,listings(id,title,status)").eq("status", "open"),
      sb.from("matches").select("*,a:profiles!matches_p1_fkey(username),b:profiles!matches_p2_fkey(username)").eq("status", "disputed")]);
    return `<h3>Open listing reports</h3>${(r.data || []).map(x => `<div class="card row"><span>${esc(x.listings?.title)} — ${esc(x.reason)}</span><span><button class="btn sm" data-act="rm" data-id="${x.listing_id}">Remove listing</button><button class="btn sm alt" data-act="dis" data-id="${x.id}">Dismiss</button></span></div>`).join("") || `<div class="empty">No open reports.</div>`}
    <h3>Disputed matches</h3>${(d.data || []).map(m => `<div class="card row"><span>${esc(m.a?.username)} vs ${esc(m.b?.username)} (${esc(m.score1)}-${esc(m.score2)})</span><button class="btn sm" data-act="res" data-id="${m.id}">Set final score</button></div>`).join("") || `<div class="empty">No disputes.</div>`}`;
  }

  /* ---------- Messages ---------- */
  function messages() {
    const n = lastStats ? Math.max(0, (Number(lastStats.users) || 0) - (Number(lastStats.suspended) || 0)) : null;
    return `<div class="card"><h3>Message all players</h3><p class="muted sm">Shows in every player's notifications${n !== null ? " (about " + n + " people)" : ""}. Use it for maintenance, rule changes or news. It cannot be unsent.</p>
    <form id="adm-bc"><label>Message<textarea id="adm-bcb" name="body" rows="3" maxlength="300" required minlength="3" placeholder="e.g. Payments are back after a short pause. Thank you for waiting."></textarea></label><p class="muted sm"><span id="adm-bcn">0</span>/300</p><button class="btn">Send to everyone</button></form></div>
    <p class="muted sm">To message one player, open the Users tab and press Message next to their name.</p>`;
  }

  /* ---------- Activity (audit log) ---------- */
  const ACT = { open_refund: "Started a refund", approve_refund: "Approved a refund", reject_refund: "Declined a refund", mark_refunded: "Recorded a refund as sent", cancel_tournament: "Cancelled a tournament",
    broadcast: "Messaged all players", notify_user: "Messaged a player", resolve_dispute: "Resolved a dispute", set_listing: "Changed a listing", suspend: "Changed a suspension" };
  async function activity() {
    const { data, error } = await sb.from("audit_logs").select("*").order("id", { ascending: false }).limit(100);
    if (error) return msg(error.message);
    const rows = data || [], ids = [...new Set(rows.map(x => x.actor).filter(Boolean))];
    const { data: ps } = ids.length ? await sb.from("profiles").select("id,username").in("id", ids) : { data: [] };
    const nm = Object.fromEntries((ps || []).map(p => [p.id, p.username]));
    return rows.length ? `<div class="scroll"><table><thead><tr><th>When</th><th>Who</th><th>What</th><th>Details</th></tr></thead><tbody>${rows.map(x => {
      let det = ""; try { det = JSON.stringify(x.detail || {}); } catch (e) { }
      return `<tr><td>${esc(when(x.created_at))}</td><td>${esc(nm[x.actor] || "–")}</td><td>${esc(ACT[x.action] || x.action)}</td><td class="muted sm adm-det">${esc(det.length > 160 ? det.slice(0, 157) + "..." : det)}</td></tr>`;
    }).join("")}</tbody></table></div><p class="muted sm">Latest 100 admin actions.</p>` : `<div class="empty">No admin actions recorded yet.</div>`;
  }

  /* ---------- Page ---------- */
  const TAB = { payments, refunds, cashouts, prizes, sales, tournaments, users, appeals, reports, messages, activity };
  views["/admin"] = async sub => {
    const staffOnly = !isAdmin && typeof isStaff !== "undefined" && isStaff;
    if (!isAdmin && !staffOnly) return `<div class="empty">Admins only.</div>`;
    let cur = Object.prototype.hasOwnProperty.call(TAB, sub) && tabsFor().some(t => t[0] === sub) ? sub : "";
    if (staffOnly) {
      if (cur === "") cur = "refunds"; // staff have no overview: the dashboard numbers are admin only
      return head(cur, null) + await TAB[cur]();
    }
    const sr = await sb.rpc("admin_dashboard_stats");
    lastStats = sr.error ? null : sr.data;
    if (lastStats) { const ap = await sb.from("appeals").select("id").eq("status", "open"); lastStats.appeals_open = ap.error ? 0 : (ap.data || []).length; }
    const body = cur === "" ? await overview(lastStats, sr.error) : await TAB[cur]();
    return head(cur, lastStats) + body;
  };

  /* ---------- Player side: ask for a refund on My payments ---------- */
  const oPay = views["/payments"];
  if (oPay) views["/payments"] = async () => {
    const h = await oPay();
    if (!user) return h;
    const [p, r] = await Promise.all([
      sb.from("payments").select("id,amount,currency,created_at,provider,purpose,tournaments(name)").eq("user_id", user.id).eq("status", "successful").neq("purpose", "wallet_topup").order("created_at", { ascending: false }).limit(50),
      sb.from("refund_requests").select("id,payment_id,amount,currency,status,reason,admin_note,refund_reference,payout_phone,created_at").eq("user_id", user.id).order("created_at", { ascending: false }).limit(50)]);
    if (r.error || p.error) return h; // v9 not installed yet: page works as before
    const open = new Set((r.data || []).filter(isOpenRefund).map(x => x.payment_id));
    const can = (p.data || []).filter(x => !open.has(x.id));
    return h + (can.length ? `<h3>Need your money back?</h3><p class="muted sm">Entry fees are not refundable unless the tournament is cancelled or the host's rules say otherwise. You can still ask, and an admin will review it.</p>
      ${can.map(x => `<div class="card row"><span>${esc(x.tournaments?.name || "Entry fee")} · <b>${esc(x.amount)} ${esc(x.currency)}</b><br><span class="muted sm">${esc(when(x.created_at))}</span></span><button class="btn sm alt" data-adm="req-refund" data-id="${x.id}" data-wallet="${x.provider === "wallet" ? 1 : 0}">Ask for a refund</button></div>`).join("")}` : "") +
      ((r.data || []).length ? `<h3>Your refund requests</h3>${r.data.map(x => `<div class="card row"><span><b>${esc(x.amount)} ${esc(x.currency)}</b> ${pill(x.status)}<br><span class="muted sm">${esc(when(x.created_at))} · ${esc(x.reason)}${x.admin_note ? " · Admin: " + esc(x.admin_note) : ""}${x.refund_reference ? " · Reference " + esc(x.refund_reference) : ""}${isOpenRefund(x) && x.payout_phone ? " · Refund to " + esc(x.payout_phone) : ""}</span></span>${isOpenRefund(x) ? `<button class="btn sm${x.payout_phone ? " alt" : ""}" data-adm="set-phone" data-id="${x.id}">${x.payout_phone ? "Change number" : "Add your number"}</button>` : ""}</div>`).join("")}` : "");
  };

  /* ---------- Clicks, typing and forms (one listener each, so pages can re-render freely) ---------- */
  app.addEventListener("click", async e => {
    const b = e.target.closest("[data-adm]");
    if (!b) return;
    const a = b.dataset.adm, id = b.dataset.id;
    if (a === "pf") { app.querySelectorAll("[data-adm='pf']").forEach(x => x.classList.toggle("on", x === b)); applyPayFilter(); return; }
    if (a === "csv") { exportCsv(); return; }
    if (a === "copy") { copyText(b.dataset.v); return; }
    if (b.disabled) return;
    let call = null, done = "Done.";
    if (a === "req-refund") {
      const w = b.dataset.wallet === "1";
      const v = await askForm("Ask for a refund", w ? "You paid from your wallet, so an approved refund goes back to your wallet." : "An admin reviews every request. Tell us why, and which mobile money number should get the money.",
        [{ name: "reason", label: "Why do you want a refund?", long: true, required: true, min: 3 }].concat(w ? [] : [PHONE(true, "The Orange Money or Afrimoney number we should send the refund to.")]), "Send request");
      if (!v) return;
      call = () => sb.rpc("request_refund", { p_payment: id, p_reason: v.reason, p_phone: w ? null : v.phone }); done = "Refund request sent.";
    } else if (a === "set-phone") {
      const v = await askForm("Mobile money number", "This is where the refund will be sent.", [PHONE(true, "Digits only, for example 076123456.")], "Save number");
      if (!v) return;
      call = () => sb.rpc("set_refund_phone", { p_id: id, p_phone: v.phone }); done = "Number saved.";
    } else if (a === "open-refund") {
      const v = await askForm("Start a refund", "The player is told a refund was approved. If you do not know their number, leave it empty and they will be asked to add it.",
        [{ name: "reason", label: "Reason (kept in the record)", long: true, required: true, min: 3 }, PHONE(false, "Optional.")], "Start refund");
      if (!v) return;
      call = () => sb.rpc("admin_open_refund", { p_payment: id, p_reason: v.reason, p_phone: v.phone || null }); done = "Refund started. Find it on the Refunds tab.";
    } else if (a === "approve") {
      const v = await askForm("Approve this refund", "After this, send the money and record it with “Mark as refunded”.", [{ name: "note", label: "Note for your records (optional)", long: true }], "Approve");
      if (!v) return;
      call = () => sb.rpc("admin_decide_refund", { p_id: id, p_approve: true, p_note: v.note }); done = "Approved. Now send the money and record it.";
    } else if (a === "reject") {
      const v = await askForm("Decline this refund", "", [{ name: "note", label: "Why is it declined? The player will see this.", long: true, required: true, min: 3 }], "Decline");
      if (!v) return;
      call = () => sb.rpc("admin_decide_refund", { p_id: id, p_approve: false, p_note: v.note }); done = "Request declined.";
    } else if (a === "paid") {
      const v = await askForm("Record the refund", "Only do this after the money has really been sent.", [{ name: "ref", label: "Transaction reference", required: true, min: 3, hint: "From Monime or your mobile money receipt." }], "Mark as refunded");
      if (!v) return;
      call = () => sb.rpc("admin_mark_refunded", { p_id: id, p_reference: v.ref }); done = "Marked as refunded.";
    } else if (a === "cancel-t") {
      const v = await askForm("Cancel “" + (b.dataset.name || "this tournament") + "”", "All players are told, and everyone who paid gets a refund. This cannot be undone.", [{ name: "why", label: "Reason (players see it)", long: true, required: true, min: 3 }], "Cancel tournament");
      if (!v) return;
      call = () => sb.rpc("admin_cancel_tournament", { p_t: id, p_reason: v.why }); done = n => "Tournament cancelled. " + n + " refund(s) started.";
    } else if (a === "del-t") {
      if (!isAdmin) return;
      if (!confirm("Delete “" + (b.dataset.name || "this tournament") + "” for good?\n\nIts fixtures, teams and prize records are removed and players are told. This cannot be undone.\nIf players paid, refund them first.")) return;
      call = () => sb.rpc("admin_delete_tournament", { p_t: id }); done = "Tournament deleted.";
    } else if (a === "msg-user") {
      const v = await askForm("Message " + (b.dataset.name || "this player"), "It shows in their notifications.", [{ name: "text", label: "Message", long: true, required: true, min: 3 }], "Send");
      if (!v) return;
      call = () => sb.rpc("admin_notify_user", { p_u: id, p_body: v.text }); done = "Message sent.";
    }
    else if (a === "send") {
      const kind = b.dataset.kind, wd = kind === "withdrawal";
      const f = [{ name: "provider", label: "Send through", type: "select", options: PROV, value: b.dataset.prov || "m17" }];
      if (!wd) f.push(Object.assign(PHONE(true, "Check this carefully. Money sent to a wrong number cannot be taken back."), { value: b.dataset.phone || "" }));
      const v = await askForm("Send via Monime", "This really sends " + sle(b.dataset.amt) + " from your Monime balance." + (wd ? " Number: " + (b.dataset.phone || "") + "." : "") + " Test with a very small amount first.", f, "Send money now");
      if (!v) return;
      call = () => callPayout({ action: "send", kind, id, provider: v.provider, phone: wd ? undefined : v.phone });
      done = d => PAYMSG[d && d.state] || "Done.";
    } else if (a === "sync") {
      call = () => callPayout({ action: "sync", kind: b.dataset.kind, id });
      done = d => PAYMSG[d && d.state] || "Checked.";
    } else if (a === "reset") {
      if (!confirm("Only reset after you checked the Monime dashboard and confirmed the money was NOT sent. Reset now?")) return;
      call = () => sb.rpc("admin_reset_payout", { p_kind: b.dataset.kind, p_id: id }); done = "Reset. You can try again.";
    } else if (a === "to-wallet") {
      if (!confirm("Put this refund into the player's Game Boi wallet now?")) return;
      call = () => sb.rpc("admin_refund_to_wallet", { p_id: id }); done = "Refunded to the player's wallet.";
    } else if (a === "wd-paid") {
      const v = await askForm("Record the cash-out", "Only after the money has really been sent.", [{ name: "ref", label: "Transaction reference", required: true, min: 3 }], "Mark as paid");
      if (!v) return;
      call = () => sb.rpc("admin_mark_withdrawal_paid", { p_id: id, p_reference: v.ref }); done = "Marked as paid.";
    } else if (a === "wd-reject") {
      const v = await askForm("Decline this cash-out", "The money goes back to the player's wallet.", [{ name: "note", label: "Why? The player will see this.", long: true, required: true, min: 3 }], "Decline");
      if (!v) return;
      call = () => sb.rpc("admin_reject_withdrawal", { p_id: id, p_note: v.note }); done = "Declined. The money is back in the wallet.";
    } else if (a === "prize-wallet") {
      if (!confirm("Credit this prize to the winner's wallet now?")) return;
      call = () => sb.rpc("admin_pay_prize_to_wallet", { p_id: id }); done = "Prize credited to the wallet.";
    } else if (a === "prize-paid") {
      const v = await askForm("Record the prize payment", "Only after the money has really been sent.", [{ name: "note", label: "Reference or note", required: true, min: 3 }], "Mark as paid");
      if (!v) return;
      call = () => sb.rpc("mark_payout_paid", { p_id: id, p_note: v.note }); done = "Marked as paid.";
    } else if (a === "add-prize") {
      const { data: ts } = await sb.from("tournaments").select("id,name").order("start_at", { ascending: false }).limit(40);
      const v = await askForm("Add a prize", "The winner must be a player of that tournament.", [
        { name: "t", label: "Tournament", type: "select", options: (ts || []).map(t => [t.id, t.name]) },
        { name: "place", label: "Place (1 to 10)", type: "number", mode: "numeric", required: true, max: 2, value: "1" },
        { name: "who", label: "Winner's username", required: true, min: 2, max: 20 },
        { name: "amt", label: "Prize (SLE)", type: "number", mode: "decimal", step: "0.01", required: true, max: 12 }], "Save prize");
      if (!v) return;
      call = async () => {
        const { data: pr } = await sb.from("profiles").select("id").eq("username", v.who.replace(/^@/, "")).maybeSingle();
        if (!pr) return { error: { message: "No player with that username." } };
        return sb.rpc("set_payout", { p_t: v.t, p_place: Number(v.place), p_user: pr.id, p_amount: Number(v.amt) });
      };
      done = "Prize saved.";
    } else if (a === "wallet") {
      const { data: bal, error: be } = await sb.rpc("admin_wallet_of", { p_user: id });
      if (be) return alert(be.message);
      const v = await askForm("Wallet of " + (b.dataset.name || "player"), "Balance: " + sle(bal) + ". To fix a mistake, enter an amount (use a minus to take money away) and a reason. Leave the amount empty to just look.",
        [{ name: "amt", label: "Adjust by (SLE)", type: "number", mode: "decimal", step: "0.01", max: 12 }, { name: "note", label: "Reason (kept in the record)", long: true }], "Apply");
      if (!v || !v.amt || Number(v.amt) === 0) return;
      if (!v.note || v.note.length < 3) return alert("Please give a reason.");
      call = () => sb.rpc("admin_wallet_adjust", { p_user: id, p_amount: Number(v.amt), p_note: v.note }); done = "Wallet adjusted.";
    } else if (a === "staff") {
      const on = b.dataset.on === "true";
      if (!confirm(on ? "Make " + b.dataset.name + " staff? They can decide refunds and message players, but cannot move money." : "Remove staff rights from " + b.dataset.name + "?")) return;
      call = () => sb.rpc("admin_set_staff", { p_user: id, p_on: on }); done = on ? "Now staff." : "Staff rights removed.";
    } else if (a === "suspend") {
      const v = await askForm("Suspend " + (b.dataset.name || "this player"), "They can still log in and look around, but cannot join, trade or post. They see your reason and can appeal.", [
        { name: "why", label: "Reason (the player sees it)", long: true, required: true, min: 3 },
        { name: "days", label: "For how long?", type: "select", options: [["", "Until an admin restores them"], ["1", "1 day"], ["7", "7 days"], ["30", "30 days"]], value: "" }], "Suspend");
      if (!v) return;
      call = () => sb.rpc("admin_set_suspension", { p_user: id, p_on: true, p_reason: v.why, p_days: v.days ? Number(v.days) : null }); done = "Player suspended.";
    } else if (a === "restore") {
      if (!confirm("Restore " + (b.dataset.name || "this player") + "?")) return;
      call = () => sb.rpc("admin_set_suspension", { p_user: id, p_on: false }); done = "Player restored.";
    } else if (a === "appeal-yes") {
      if (!confirm("Accept this appeal and restore the account?")) return;
      call = () => sb.rpc("admin_decide_appeal", { p_id: id, p_restore: true, p_note: null }); done = "Account restored.";
    } else if (a === "appeal-no") {
      const v = await askForm("Keep suspended", "", [{ name: "note", label: "Why does the suspension stay? The player sees this.", long: true, required: true, min: 3 }], "Send answer");
      if (!v) return;
      call = () => sb.rpc("admin_decide_appeal", { p_id: id, p_restore: false, p_note: v.note }); done = "Answer sent.";
    } else if (a === "sp") {
      const t = new Date(); let f = new Date(Date.now() - (Number(b.dataset.d) - 1) * 864e5);
      if (b.dataset.d === "m") f = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1));
      const form = app.querySelector("#adm-sales"); form.from.value = iso(f); form.to.value = iso(t);
      form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true })); return;
    } else if (a === "sales-csv") { salesCsv(); return; }
    if (!call) return;
    b.disabled = true;
    const { data, error } = await call();
    if (error) { b.disabled = false; alert(error.message); return; }
    say(typeof done === "function" ? done(data) : done);
    route();
  });

  app.addEventListener("input", e => {
    if (e.target.id === "adm-pq") applyPayFilter();
    if (e.target.id === "adm-bcb") { const c = app.querySelector("#adm-bcn"); if (c) c.textContent = e.target.value.length; }
  });

  app.addEventListener("submit", async e => {
    if (e.target.id === "adm-bc") {
      e.preventDefault();
      const body = (new FormData(e.target).get("body") || "").trim();
      if (body.length < 3) return;
      if (!confirm("Send this message to every player? It cannot be unsent.")) return;
      const btn = e.target.querySelector("button"); btn.disabled = true;
      const { data, error } = await sb.rpc("admin_broadcast", { p_body: body });
      btn.disabled = false;
      if (error) return alert(error.message);
      e.target.reset(); const c = app.querySelector("#adm-bcn"); if (c) c.textContent = "0";
      say("Sent to " + data + " player(s).");
    } else if (e.target.id === "adm-sales") {
      e.preventDefault();
      const fd = new FormData(e.target), box = app.querySelector("#adm-sbox");
      if (box) box.innerHTML = `<p class="muted">Loading…</p>`;
      const html = await salesBox(fd.get("from"), fd.get("to"));
      const b2 = app.querySelector("#adm-sbox"); if (b2) b2.innerHTML = html;
    } else if (e.target.id === "adm-us") {
      e.preventDefault();
      const q = String(new FormData(e.target).get("q") || "").replace(/[^A-Za-z0-9_]/g, "");
      let qr = sb.from("profiles").select("id,username,suspended,created_at").order("created_at", { ascending: false }).limit(50);
      if (q) qr = qr.ilike("username", "%" + q + "%");
      const { data, error } = await qr;
      const box = app.querySelector("#adm-ul");
      if (box) box.innerHTML = error ? msg(error.message) : (data || []).map(urow).join("") || `<div class="empty">No player found.</div>`;
    }
  });
})();
