import { NextResponse } from "next/server";
import { stripe } from "@/lib/stripe";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { securityEvent } from "@/lib/security-event";

export async function POST(req: Request) {
  const raw = await req.text();
  let event;
  try {
    event = stripe.webhooks.constructEvent(raw, req.headers.get("stripe-signature") ?? "", process.env.STRIPE_WEBHOOK_SECRET!);
  } catch {
    securityEvent("webhook.bad_signature", { provider: "stripe" });
    return NextResponse.json({ error: "bad signature" }, { status: 400 });
  }
  const { error: duplicate } = await supabaseAdmin.from("processed_payment_events").insert({ event_id: event.id });
  if (duplicate) return NextResponse.json({ received: true, duplicate: true });

  if (event.type === "checkout.session.completed") {
    const session = event.data.object;
    const { data: order } = await supabaseAdmin
      .from("orders")
      .select("id, total_paise, currency, status")
      .eq("stripe_session_id", session.id)
      .single();
    if (!order || order.status !== "pending" || session.amount_total !== order.total_paise || session.currency?.toUpperCase() !== order.currency) {
      await supabaseAdmin.from("orders").update({ status: "needs_review" }).eq("stripe_session_id", session.id);
      return NextResponse.json({ received: true, review: true });
    }
    await supabaseAdmin.from("orders").update({ status: "paid" }).eq("id", order.id).eq("status", "pending");
  }
  if (event.type === "charge.refunded" || event.type === "charge.dispute.created") {
    const charge = event.data.object;
    const { data: order } = await supabaseAdmin
      .from("orders")
      .select("id, total_paise")
      .eq("stripe_payment_intent", charge.payment_intent)
      .single();
    if (order) {
      await supabaseAdmin.rpc("reverse_loyalty_grant", {
        p_order_id: order.id,
        p_refunded_paise: event.type === "charge.dispute.created" ? order.total_paise : charge.amount_refunded,
        p_total_paise: order.total_paise,
      });
    }
  }
  return NextResponse.json({ received: true });
}
