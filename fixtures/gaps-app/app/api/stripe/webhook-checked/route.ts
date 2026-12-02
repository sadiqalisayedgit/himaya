import { stripe } from "@/lib/stripe";
import { supabaseAdmin } from "@/lib/supabase/admin";

// Look-alike, must NOT be flagged for PAY-03: the paid amount and currency are compared with the stored order.
export async function POST(req: Request) {
  const body = await req.text();
  const event = stripe.webhooks.constructEvent(
    body,
    req.headers.get("stripe-signature") ?? "",
    process.env.STRIPE_WEBHOOK_SECRET ?? "",
  );
  if (event.type === "checkout.session.completed") {
    const session = event.data.object;
    const { data: order } = await supabaseAdmin
      .from("orders")
      .select("id, amount_cents, currency, status")
      .eq("stripe_session_id", session.id)
      .single();
    if (!order || order.status !== "pending") return Response.json({ received: true });
    if (order.amount_cents !== session.amount_total) return Response.json({ received: true });
    if (order.currency.toLowerCase() !== (session.currency ?? "")) return Response.json({ received: true });
    await supabaseAdmin.from("orders").update({ status: "paid" }).eq("id", order.id);
  }
  return Response.json({ received: true });
}
