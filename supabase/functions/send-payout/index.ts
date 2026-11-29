import { admin, cors, json, userId } from "../_shared/payments.ts";

// Sends refunds, prizes and withdrawals to a player's mobile money through the Monime Payouts API. Admins only.
//
// SWITCHED OFF BY DEFAULT. Set the secret MONIME_PAYOUTS=on to enable it, and test with the smallest amount first.
// Optional secrets: MONIME_MOMO_TYPE (default "momo"), MONIME_PHONE_FORMAT ("intl" default = 23276123456, or "local" = 076123456).
//
// Safety rules:
//  - The database decides what may be paid (payout_claim) and records every step, so nothing is ever sent twice.
//  - The Idempotency-Key is "<kind>:<id>:<attempt>". A retry after an unclear answer reuses the same key, so Monime
//    will not pay twice. The attempt number only goes up after Monime clearly refused.
//  - A refund/prize/withdrawal is marked as paid only when Monime reports the payout as completed.
const API = Deno.env.get("MONIME_API_URL") || "https://api.monime.io";
const KINDS = ["refund", "prize", "withdrawal"];
const TABLES: Record<string, string> = { refund: "refund_requests", prize: "payouts", withdrawal: "withdrawals" };

const hdr = (idem?: string) => {
  const h: Record<string, string> = {
    Authorization: `Bearer ${Deno.env.get("MONIME_ACCESS_TOKEN")}`,
    "Monime-Space-Id": Deno.env.get("MONIME_SPACE_ID")!,
    "Monime-Version": "caph.2025-08-23",
    "Content-Type": "application/json",
  };
  if (idem) h["Idempotency-Key"] = idem;
  return h;
};

// Sierra Leone: 076123456 -> 23276123456 (or the reverse when MONIME_PHONE_FORMAT=local)
function phoneFor(p: string) {
  let d = String(p).replace(/[^0-9]/g, "");
  if (Deno.env.get("MONIME_PHONE_FORMAT") === "local") { if (d.startsWith("232")) d = "0" + d.slice(3); return d; }
  if (d.startsWith("0")) d = "232" + d.slice(1);
  return d;
}
function errText(j: any, status: number) {
  const m = j?.messages?.[0];
  const t = typeof m === "string" ? m : m?.message;
  return String(t || j?.error?.message || j?.error || `Monime refused the payout (HTTP ${status})`).slice(0, 180);
}

// Ask Monime how a payout stands and update our records. Returns the state we ended in.
async function settle(sb: any, kind: string, id: string, payout: any): Promise<string> {
  const st = String(payout?.status ?? "").toLowerCase();
  if (st === "completed") {
    const { error } = await sb.rpc("payout_complete", { p_kind: kind, p_id: id, p_mid: payout.id });
    if (error) { console.error("payout_complete failed", error.message); return "processing"; }
    return "completed";
  }
  if (st === "failed") {
    const why = payout?.failureDetail?.message || payout?.failureDetail?.code || "Monime could not complete the payout";
    await sb.rpc("payout_fail", { p_kind: kind, p_id: id, p_msg: String(why), p_definite: true });
    return "failed";
  }
  return "processing"; // pending or processing: ask again later with "Check status"
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (Deno.env.get("MONIME_PAYOUTS") !== "on")
    return json({ error: "Automatic sending is switched off. Send the money yourself, then use the button to record it." }, 503);
  if (!Deno.env.get("MONIME_SPACE_ID") || !Deno.env.get("MONIME_ACCESS_TOKEN")) return json({ error: "Payments are not set up yet." }, 503);
  const uid = await userId(req);
  if (!uid) return json({ error: "Please log in first." }, 401);
  const sb = admin();
  const { data: role } = await sb.from("user_roles").select("role").eq("user_id", uid).eq("role", "admin").maybeSingle();
  if (!role) return json({ error: "Admins only." }, 403);

  const { action, kind, id, provider, phone } = await req.json().catch(() => ({}));
  if (!KINDS.includes(kind) || typeof id !== "string" || id.length !== 36) return json({ error: "Bad request." }, 400);

  if (action === "sync") {
    const { data: row } = await sb.from(TABLES[kind]).select("monime_payout_id,payout_state").eq("id", id).maybeSingle();
    if (!row?.monime_payout_id) return json({ error: "No automatic payout was started for this." }, 400);
    if (row.payout_state === "completed") return json({ state: "completed" });
    const res = await fetch(`${API}/v1/payouts/${encodeURIComponent(row.monime_payout_id)}`, { headers: hdr() }).catch(() => null);
    const j: any = res ? await res.json().catch(() => ({})) : {};
    if (!res || !res.ok || !j.result) return json({ error: "Monime did not answer. Try again in a minute." }, 502);
    const state = await settle(sb, kind, id, j.result);
    return json({ state, status: j.result.status });
  }

  if (action !== "send") return json({ error: "Bad request." }, 400);
  const { data: c, error: ce } = await sb.rpc("payout_claim", { p_kind: kind, p_id: id, p_provider: provider, p_actor: uid, p_phone: phone ?? null });
  if (ce) return json({ error: ce.message }, 400);

  const body = {
    amount: { currency: "SLE", value: Math.round(Number(c.amount) * 100) }, // minor units, same as payments
    destination: { type: Deno.env.get("MONIME_MOMO_TYPE") || "momo", providerId: provider, accountNumber: phoneFor(c.phone) },
    metadata: { kind, id },
  };
  let res: Response | null = null;
  try {
    res = await fetch(`${API}/v1/payouts`, { method: "POST", headers: hdr(`${kind}:${id}:${c.attempt}`), body: JSON.stringify(body) });
  } catch (e) {
    console.error("payout request failed", String(e));
  }
  const j: any = res ? await res.json().catch(() => ({})) : {};

  if (res && res.ok && j.success !== false && j.result?.id) {
    await sb.rpc("payout_attach", { p_kind: kind, p_id: id, p_mid: j.result.id });
    const state = await settle(sb, kind, id, j.result);
    return json({ state, status: j.result.status });
  }
  // A clear "no" (4xx other than timeout / rate limit): nothing was sent, a retry gets a fresh key.
  const definite = !!res && res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429;
  const msg = res ? errText(j, res.status) : "No answer from Monime. Check the Monime dashboard before trying again.";
  console.error("Monime payout error", res?.status, JSON.stringify(j).slice(0, 300));
  await sb.rpc("payout_fail", { p_kind: kind, p_id: id, p_msg: msg, p_definite: definite });
  return json({ error: definite ? msg : msg + " The payout may or may not have gone through. Check Monime before retrying.", unclear: !definite }, definite ? 400 : 502);
});
