import { admin, configured, cors, json, monime, userId } from "../_shared/payments.ts";

// Starts a wallet top-up: the player picks an amount and Orange Money or Afrimoney, and we create a one-time
// Monime payment code. The wallet is credited only after Monime confirms the payment (payment-verify -> finalize_payment).
const PROVIDERS = ["m17", "m18"]; // m17 = Orange Money SL, m18 = Afrimoney SL
const MIN = 5, MAX = 5000; // SLE

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (!configured()) return json({ error: "Payments are not enabled yet." }, 503);
  const uid = await userId(req);
  if (!uid) return json({ error: "Please log in first." }, 401);
  const { amount, provider } = await req.json().catch(() => ({}));
  if (!PROVIDERS.includes(provider)) return json({ error: "Please choose Orange Money or Afrimoney." }, 400);
  const amt = Math.round(Number(amount) * 100) / 100;
  if (!Number.isFinite(amt) || amt < MIN || amt > MAX) return json({ error: `Choose an amount between ${MIN} and ${MAX} SLE.` }, 400);
  const sb = admin();

  const { data: prof } = await sb.from("profiles").select("suspended").eq("id", uid).maybeSingle();
  if (!prof || prof.suspended) return json({ error: "Your account cannot top up right now." }, 403);

  const since = new Date(Date.now() - 15 * 60e3).toISOString();
  const { count } = await sb.from("payments").select("*", { count: "exact", head: true })
    .eq("user_id", uid).eq("purpose", "wallet_topup").eq("status", "pending").gte("created_at", since);
  if ((count ?? 0) >= 5) return json({ error: "You have several top-ups waiting. Finish one, or wait 15 minutes." }, 429);

  const { data: p, error: pe } = await sb.from("payments")
    .insert({ user_id: uid, purpose: "wallet_topup", amount: amt, currency: "SLE" })
    .select().single();
  if (pe) return json({ error: "Could not start the top-up. Please try again." }, 500);

  const r = await monime().paymentCode.create({
    name: "Wallet top-up",
    amount: Math.round(amt * 100), // minor units, same as entry fees
    provider,
    reference: p.id,
    duration: "15m",
  });
  if (!r.success || !r.data?.ussdCode) {
    await sb.from("payments").update({ status: "failed", note: "ussd code create failed" }).eq("id", p.id);
    return json({ error: "The payment provider is not responding. Please try again." }, 502);
  }
  await sb.from("payments").update({ provider_session_id: r.data.id }).eq("id", p.id);
  return json({ payment_id: p.id, ussd: r.data.ussdCode, expires_at: r.data.expireTime ?? null, amount: amt });
});
