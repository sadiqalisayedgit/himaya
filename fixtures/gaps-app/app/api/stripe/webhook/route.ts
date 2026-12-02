import { stripe } from "@/lib/stripe";
import { supabaseAdmin } from "@/lib/supabase/admin";

// HIMAYA-FIXTURE: PAY-03 (Stripe: the order is marked paid by session ID alone, whatever was paid)
export async function POST(req: Request) {
  const body = await req.text();
  const event = stripe.webhooks.constructEvent(
    body,
    req.headers.get("stripe-signature") ?? "",
    process.env.STRIPE_WEBHOOK_SECRET ?? "",
  );
  if (event.type === "checkout.session.completed") {
    const session = event.data.object;
    await supabaseAdmin.from("orders").update({ status: "paid" }).eq("stripe_session_id", session.id);
  }
  return Response.json({ received: true });
}
