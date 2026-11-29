import Stripe from "npm:stripe@16.12.0";
import { createClient } from "npm:@supabase/supabase-js@2.45.0";

const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY") ?? "");

// HIMAYA-FIXTURE: PAY-02 (marks orders paid from any request; the Stripe signature is never checked)
Deno.serve(async (req) => {
  const event = (await req.json()) as Stripe.Event;
  if (event.type === "checkout.session.completed") {
    const session = event.data.object as Stripe.Checkout.Session;
    const admin = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    );
    await admin.from("orders").update({ status: "paid" }).eq("stripe_session_id", session.id);
  }
  return new Response(JSON.stringify({ received: true, api: stripe.getApiField("version") }), {
    headers: { "content-type": "application/json" },
  });
});
