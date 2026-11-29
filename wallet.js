/* GAME BOI v11: player wallet. Loads after admin.js. Needs supabase_schema_v11_wallet_payouts.sql and the create-topup function.
   Top up with Orange Money or Afrimoney, pay entry fees from the balance, take money out to your mobile money number.
   The balance is the sum of a ledger kept by the database; this page only shows it and asks the server to act. */
(function () {
  "use strict";
  if (typeof views === "undefined" || typeof sb === "undefined" || !sb) return;
  const sle = n => Number(n || 0).toLocaleString() + " SLE";
  const when = d => d ? new Date(d).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "";
  const toast = m => { try { window.GBfx && GBfx.toast ? GBfx.toast(m) : alert(m); } catch (e) { alert(m); } };
  const KIND = { topup: "Top-up", entry_fee: "Tournament entry", refund: "Refund", prize: "Prize", withdrawal: "Cash-out", withdrawal_reversal: "Cash-out returned", adjustment: "Adjustment by Game Boi" };
  const WST = { requested: "Waiting to be paid", paid: "Paid", rejected: "Declined", cancelled: "Cancelled" };
  const PROV = [["m17", "Orange Money", "#ff7900"], ["m18", "Afrimoney", "#e8112d"]];
  const setup = `<div class="msg">The wallet is not set up yet. The site owner needs to run <b>supabase_schema_v11_wallet_payouts.sql</b> once in Supabase.</div>`;
  const miss = e => e && /relation|does not exist|schema cache|function/i.test(e.message || "");

  async function balance() {
    const { data, error } = await sb.rpc("wallet_balance");
    return error ? null : Number(data) || 0;
  }

  /* ---------- A small sheet, using the same look as the payment sheet ---------- */
  function sheet(label) {
    const o = document.createElement("div");
    o.className = "modal"; o.innerHTML = `<div class="sheet pay" role="dialog" aria-modal="true" aria-label="${esc(label)}"></div>`;
    document.body.appendChild(o);
    let onClose = null;
    const close = () => { if (onClose) onClose(); o.remove(); };
    o.addEventListener("click", e => { if (e.target === o || e.target.closest("[data-wx]")) close(); });
    const sh = o.firstChild;
    return { o, sh, close, q: s => o.querySelector(s), onClose: f => { onClose = f; } };
  }
  const top = (small, title) => `<div class="payhead"><div><small>${esc(small)}</small><h2>${esc(title)}</h2></div><button type="button" class="x" data-wx aria-label="Close">&#10005;</button></div>`;
  const provButtons = cur => `<div class="svcs" role="radiogroup" aria-label="Mobile money">${PROV.map(([id, n, c]) => `<button type="button" class="svc${id === cur ? " on" : ""}" role="radio" aria-checked="${id === cur}" data-wp="${id}" style="--c:${c}"><span class="dot"></span><span class="st"><b>${n}</b></span></button>`).join("")}</div>`;
  function wireProv(S, get) {
    S.o.querySelectorAll("[data-wp]").forEach(b => b.onclick = () => {
      S.o.querySelectorAll("[data-wp]").forEach(x => { const on = x === b; x.classList.toggle("on", on); x.setAttribute("aria-checked", on); });
      get.v = b.dataset.wp;
    });
  }

  /* ---------- Add money ---------- */
  function topUp() {
    const S = sheet("Add money to your wallet"), pick = { v: "m17" };
    let poll = 0, tick = 0;
    const stop = () => { clearInterval(poll); clearInterval(tick); poll = tick = 0; };
    S.onClose(stop);
    const form = () => {
      stop();
      S.sh.innerHTML = top("Wallet", "Add money") + `<p class="paystep"><i>1</i>How much? (5 to 5,000 SLE)</p>
        <input id="wamt" type="number" inputmode="numeric" min="5" max="5000" step="1" placeholder="e.g. 50" aria-label="Amount in SLE">
        <p class="paystep"><i>2</i>Pay with</p>${provButtons(pick.v)}
        <button type="button" class="btn wide" id="wgo">Get my dial code</button><div id="wout"></div>`;
      wireProv(S, pick);
      S.q("#wgo").onclick = async e => {
        const amt = Number(S.q("#wamt").value);
        if (!(amt >= 5 && amt <= 5000)) { S.q("#wout").innerHTML = msg("Enter an amount between 5 and 5,000 SLE."); return; }
        e.target.disabled = true; e.target.textContent = "One moment…"; S.q("#wout").innerHTML = "";
        const { data, error } = await sb.functions.invoke("create-topup", { body: { amount: amt, provider: pick.v } });
        if (error || !data?.ussd) { e.target.disabled = false; e.target.textContent = "Get my dial code"; S.q("#wout").innerHTML = msg(await fnErr(error, "Top-ups are not available right now. Please try again later.")); return; }
        dial(data);
      };
    };
    function dial(u) {
      const p = PROV.find(x => x[0] === pick.v), end = u.expires_at ? new Date(u.expires_at).getTime() : Date.now() + 15 * 6e4;
      S.sh.innerHTML = top("Step 2 of 2 · " + p[1], "Dial to add " + sle(u.amount)) + `<p class="muted">On the phone that has your ${esc(p[1])} account, dial:</p>
        <div class="ussd" style="--c:${p[2]}"><code>${esc(u.ussd)}</code></div>
        <div class="ussdbtns"><a class="btn" href="tel:${encodeURIComponent(u.ussd)}">Dial now</a><button type="button" class="btn alt" id="wcopy">Copy code</button></div>
        <ol class="steps2"><li>Dial the code.</li><li>Check that the amount is <b>${esc(sle(u.amount))}</b>.</li><li>Enter your PIN to approve.</li></ol>
        <div class="wait" aria-live="polite"><i class="spin"></i><span>Waiting for your payment. This updates by itself.</span></div>
        <p class="muted sm">Code expires in <b id="wleft">--:--</b></p><button type="button" class="btn alt wide" id="wback">Start again</button>`;
      S.q("#wback").onclick = form;
      S.q("#wcopy").onclick = async e => { try { await navigator.clipboard.writeText(u.ussd); e.target.textContent = "Copied!"; } catch (_) { e.target.textContent = "Press and hold the code to copy"; } };
      const look = async () => { const { data } = await sb.functions.invoke("payment-verify"); const x = (data?.payments || []).find(y => y.id === u.payment_id); return x ? x.status : null; };
      const react = st => { if (st === "successful") { stop(); ok(u); } else if (st === "failed") { stop(); lost(); } };
      poll = setInterval(async () => { if (document.hidden || !poll) return; react(await look()); }, 4000);
      tick = setInterval(async () => {
        const t = Math.max(0, Math.round((end - Date.now()) / 1000)), l = S.q("#wleft");
        if (l) l.textContent = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
        if (!t) { stop(); const st = await look(); if (st === "successful") ok(u); else lost(); }
      }, 1000);
    }
    function ok(u) {
      S.sh.innerHTML = `<div class="ok"><h2>${esc(sle(u.amount))} added!</h2><p class="muted">It is in your wallet now.</p><button type="button" class="btn wide" id="wdone">Done</button></div>`;
      S.q("#wdone").onclick = () => { S.close(); route(); };
      try { GBfx.toast("Wallet topped up"); } catch (_) { }
    }
    function lost() {
      S.sh.innerHTML = `<div class="ok bad"><h2>This top-up did not go through</h2><p class="muted">The code expired or was cancelled, and no money was taken. If you did approve it, wait a minute and check your wallet.</p><button type="button" class="btn wide" id="wagain">Try again</button></div>`;
      S.q("#wagain").onclick = form;
    }
    form();
  }

  /* ---------- Take money out ---------- */
  async function cashOut(bal, saved) {
    const S = sheet("Cash out"), pick = { v: (saved && saved.provider) || "m17" };
    S.sh.innerHTML = top("Wallet", "Cash out") + `<p class="muted">Available: <b>${esc(sle(bal))}</b>. Minimum 5 SLE. The money leaves your wallet now, and we send it to your number. An admin has to pay it, so it can take a little while.</p>
      <form id="wf"><label>Amount (SLE)<input name="amt" type="number" inputmode="decimal" min="5" max="${bal}" step="0.01" required></label>
      <p class="paystep"><i>1</i>Send to</p>${provButtons(pick.v)}
      <label>Mobile money number<input name="phone" type="tel" inputmode="tel" required minlength="8" maxlength="18" value="${esc((saved && saved.phone) || "")}" placeholder="e.g. 076123456" autocomplete="off"></label>
      <label class="chk"><input type="checkbox" name="save" checked> Remember this number for next time</label>
      <button class="btn wide">Ask for cash-out</button><div id="wout"></div></form>`;
    wireProv(S, pick);
    S.q("#wf").onsubmit = async e => {
      e.preventDefault();
      const f = new FormData(e.target), amt = Number(f.get("amt")), phone = String(f.get("phone") || "").trim();
      if (!(amt >= 5) || amt > bal) { S.q("#wout").innerHTML = msg("Enter an amount between 5 and " + bal + " SLE."); return; }
      if (!confirm("Cash out " + sle(amt) + " to " + phone + "? Check the number carefully.")) return;
      const btn = e.target.querySelector("button.btn"); btn.disabled = true;
      const { error } = await sb.rpc("request_withdrawal", { p_amount: amt, p_phone: phone, p_provider: pick.v });
      if (error) { btn.disabled = false; S.q("#wout").innerHTML = msg(error.message); return; }
      if (f.get("save")) await sb.rpc("save_payout_details", { p_phone: phone, p_provider: pick.v });
      S.close(); toast("Cash-out requested."); route();
    };
  }

  /* ---------- The wallet page ---------- */
  views["/wallet"] = async () => {
    if (!user) return gate();
    const bal = await balance();
    if (bal === null) return `<h1>Wallet</h1>${setup}`;
    const [l, w, d] = await Promise.all([
      sb.from("wallet_ledger").select("id,amount,kind,note,created_at").eq("user_id", user.id).order("id", { ascending: false }).limit(40),
      sb.from("withdrawals").select("id,amount,status,phone,note,reference,created_at").eq("user_id", user.id).order("created_at", { ascending: false }).limit(15),
      sb.from("payout_details").select("phone,provider").eq("user_id", user.id).maybeSingle()]);
    window.__walletSaved = d.data || null; window.__walletBal = bal;
    const open = (w.data || []).filter(x => x.status === "requested");
    return `<h1>Wallet</h1>
    <div class="card wal-card"><small class="muted">Your balance</small><b class="wal-bal">${esc(sle(bal))}</b>
      <div class="wal-btns"><button class="btn" data-wal="topup">Add money</button><button class="btn alt" data-wal="out"${bal >= 5 ? "" : " disabled"}>Cash out</button></div>
      <p class="muted sm">Use your balance to join tournaments in one tap. Money you add is for Game Boi entries and cash-outs; it earns no interest. Refunds can come back here too.</p></div>
    ${(w.data || []).length ? `<h3>Cash-outs</h3>${w.data.map(x => `<div class="card row"><span><b>${esc(sle(x.amount))}</b> · ${esc(WST[x.status] || x.status)}<br><span class="muted sm">${esc(when(x.created_at))} · to ${esc(x.phone)}${x.reference ? " · Reference " + esc(x.reference) : ""}${x.note ? " · " + esc(x.note) : ""}</span></span>${x.status === "requested" ? `<button class="btn sm alt" data-wal="cancel" data-id="${x.id}">Cancel</button>` : ""}</div>`).join("")}${open.length ? `<p class="muted sm">You can cancel a waiting cash-out and the money returns to your wallet.</p>` : ""}` : ""}
    <h3>History</h3>${(l.data || []).map(x => `<div class="card row"><span>${esc(KIND[x.kind] || x.kind)}${x.note ? `<br><span class="muted sm">${esc(x.note)}</span>` : ""}<br><span class="muted sm">${esc(when(x.created_at))}</span></span><b class="${Number(x.amount) < 0 ? "wal-out" : "wal-in"}">${Number(x.amount) > 0 ? "+" : ""}${esc(Number(x.amount).toLocaleString())} SLE</b></div>`).join("") || `<div class="empty">No wallet activity yet. Press Add money to start.</div>`}`;
  };

  app.addEventListener("click", async e => {
    const b = e.target.closest("[data-wal]");
    if (!b || b.disabled) return;
    const a = b.dataset.wal;
    if (a === "topup") topUp();
    else if (a === "out") cashOut(window.__walletBal || 0, window.__walletSaved);
    else if (a === "cancel") {
      if (!confirm("Cancel this cash-out? The money returns to your wallet.")) return;
      b.disabled = true;
      const { error } = await sb.rpc("cancel_withdrawal", { p_id: b.dataset.id });
      if (error) { b.disabled = false; return alert(error.message); }
      toast("Cancelled. The money is back in your wallet."); route();
    }
  });

  /* ---------- Wallet button on My account ---------- */
  const oMe = views["/me"];
  if (oMe) views["/me"] = async (...a) => (await oMe(...a)) + (user ? `<p><a class="btn" href="#/wallet">Wallet</a></p>` : "");

  /* ---------- Pay an entry fee from the wallet (falls back to the normal payment sheet) ---------- */
  const orig = window.payModal;
  if (typeof orig === "function") window.payModal = async function (id, d) {
    const fee = Number(d && d.fee), cur = d && d.cur;
    let bal = null;
    if (user && cur === "SLE" && fee > 0) bal = await balance();
    if (bal === null || bal < fee) return orig(id, d);
    const S = sheet("Pay your entry fee");
    S.sh.innerHTML = top("Join tournament", d.name) + `<div class="payprice"><span>Entry fee</span><b>${esc(sle(fee))}</b></div>
      <p class="muted">Your wallet has <b>${esc(sle(bal))}</b>. After paying you will have <b>${esc(sle(bal - fee))}</b>.</p>
      <label class="chk"><input type="checkbox" id="wc"> I understand this fee is paid to GAME BOI, there is no escrow or buyer protection, and refunds follow the tournament rules.</label>
      <button type="button" class="btn wide" id="wpay" disabled>Tick the box to continue</button>
      <button type="button" class="btn alt wide" id="wother">Pay another way</button><div id="wout"></div>`;
    const go = S.q("#wpay"), c = S.q("#wc");
    c.onchange = () => { go.disabled = !c.checked; go.textContent = c.checked ? "Pay " + sle(fee) + " from wallet" : "Tick the box to continue"; };
    S.q("#wother").onclick = () => { S.close(); orig(id, d); };
    go.onclick = async () => {
      go.disabled = true; go.textContent = "One moment…";
      const { error } = await sb.rpc("join_with_wallet", { t: id, code: document.querySelector("#code")?.value || null });
      if (error) { go.disabled = false; go.textContent = "Pay " + sle(fee) + " from wallet"; S.q("#wout").innerHTML = msg(error.message); return; }
      S.sh.innerHTML = `<div class="ok"><h2>You're in!</h2><p class="muted">You are registered for <b>${esc(d.name)}</b>. Good luck!</p><button type="button" class="btn wide" id="wdone">Done</button></div>`;
      try { GBfx.confetti(); GBfx.toast("You're in!"); } catch (_) { }
      S.q("#wdone").onclick = () => { S.close(); route(); };
    };
  };
})();
