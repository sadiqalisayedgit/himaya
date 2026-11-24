import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";

// HIMAYA-FIXTURE: PAY-02 (Stripe events accepted without checking the stripe-signature header)
export async function POST(req: Request) {
  const event = await req.json();
  if (event.type === "checkout.session.completed") {
    const session = event.data.object;
    await supabaseAdmin
      .from("orders")
      .update({ status: "paid" })
      .eq("stripe_session_id", session.id);
  }
  return NextResponse.json({ received: true });
}
