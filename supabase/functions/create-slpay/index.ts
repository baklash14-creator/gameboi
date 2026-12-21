import { admin, cors, json, slpay, slpayOn, userId } from "../_shared/payments.ts";

// Starts an SL Pay payment for a tournament entry fee: creates a fee request in SL Pay and returns its code and link.
// The player approves it in SL Pay; payment-verify then asks SL Pay whether it was paid. The amount comes from the database.
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (!slpayOn()) return json({ error: "SL Pay is not enabled yet." }, 503);
  const uid = await userId(req);
  if (!uid) return json({ error: "Please log in first." }, 401);
  const { tournament_id } = await req.json().catch(() => ({}));
  const sb = admin();

  const { data: prof } = await sb.from("profiles").select("username,suspended").eq("id", uid).maybeSingle();
  if (!prof || prof.suspended) return json({ error: "Your account cannot join tournaments right now." }, 403);

  const { data: t } = await sb.from("tournaments").select("*").eq("id", tournament_id).single();
  if (!t || t.status !== "open" || new Date(t.register_by) < new Date()) return json({ error: "Registration is closed." }, 400);
  if (!(Number(t.entry_fee) > 0) || t.currency !== "SLE") return json({ error: "This tournament does not need an SLE payment." }, 400);
  const { data: already } = await sb.from("participants").select("user_id")
    .eq("tournament_id", t.id).eq("user_id", uid).eq("status", "registered").maybeSingle();
  if (already) return json({ error: "You are already registered." }, 400);
  const { count } = await sb.from("participants").select("*", { count: "exact", head: true })
    .eq("tournament_id", t.id).eq("status", "registered");
  if ((count ?? 0) >= t.max_participants) return json({ error: "This tournament is full." }, 400);

  // Reuse the waiting request for this tournament, so a player can never pay two of them.
  const { data: old } = await sb.from("payments").select("*").eq("user_id", uid).eq("tournament_id", t.id)
    .eq("provider", "slpay").eq("status", "pending").not("provider_order", "is", null)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (old && Number(old.amount) === Number(t.entry_fee)) return json(answer(old.id, old.provider_order));

  const { data: p, error: pe } = await sb.from("payments")
    .insert({ user_id: uid, tournament_id: t.id, purpose: "tournament_entry", amount: t.entry_fee, currency: "SLE", provider: "slpay" })
    .select().single();
  if (pe) return json({ error: "Could not start the payment. Please try again." }, 500);

  const r = await slpay("POST", "/invoices", {
    student_id: uid,
    student_name: String(prof.username || "Player").slice(0, 60).padEnd(2, "_"),
    amount: Math.round(Number(t.entry_fee) * 100),
    description: `GAME BOI entry: ${t.name}`.slice(0, 80),
    reference: p.id,
  });
  if (!r.success || !r.data?.code || r.data.livemode !== true) {
    await sb.from("payments").update({ status: "failed", note: "SL Pay request failed" }).eq("id", p.id);
    return json({ error: "SL Pay is not responding. Please try again." }, 502);
  }
  await sb.from("payments").update({ provider_session_id: r.data.id, provider_order: r.data.code }).eq("id", p.id);
  return json(answer(p.id, r.data.code));
});

function answer(payment_id: string, code: string) {
  const site = Deno.env.get("SLPAY_SITE") || "https://slpay.vercel.app/";
  return { payment_id, code, url: `${site}#pay=${code}` };
}
