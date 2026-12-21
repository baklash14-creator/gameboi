import { admin, configured, json, slpayOn, verify } from "../_shared/payments.ts";

// Deploy with --no-verify-jwt. Monime calls this; we authenticate with a shared secret header,
// ignore the body, and confirm every pending payment directly with Monime.
Deno.serve(async (req) => {
  if (!configured() && !slpayOn()) return json({ error: "disabled" }, 503);
  const secret = Deno.env.get("WEBHOOK_SECRET");
  if (!secret || req.headers.get("x-webhook-secret") !== secret) return json({ error: "unauthorized" }, 401);
  const since = new Date(Date.now() - 3 * 864e5).toISOString();
  const { data: rows } = await admin().from("payments").select("*").eq("status", "pending")
    .not("provider_session_id", "is", null).or(`created_at.gte.${since},provider.eq.slpay`).limit(50);
  for (const r of rows ?? []) await verify(r);
  return json({ ok: true });
});
