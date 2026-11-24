import { NextResponse } from "next/server";
import { verifyRazorpaySignature } from "@/lib/razorpay-verify";
import { supabaseAdmin } from "@/lib/supabase/admin";

export async function POST(req: Request) {
  const raw = await req.text();
  // Look-alike for PAY-02 (must not be flagged): verified in a helper before acting.
  if (!verifyRazorpaySignature(raw, req.headers.get("x-razorpay-signature"))) {
    // HIMAYA-FIXTURE: HARD-07 (webhook signature failure isn't recorded)
    return NextResponse.json({ error: "bad signature" }, { status: 400 });
  }
  const event = JSON.parse(raw);
  // HIMAYA-FIXTURE: HARD-05 (the whole payment payload, including customer details, goes to the logs)
  console.log("razorpay webhook", event);

  if (event.event === "payment.captured") {
    const payment = event.payload.payment.entity;
    // HIMAYA-FIXTURE: PAY-03 (marked paid without comparing amount and currency to the order)
    // HIMAYA-FIXTURE: PAY-04 (no check that this payment event was already processed)
    const { data: order } = await supabaseAdmin
      .from("orders")
      .update({ status: "paid", razorpay_payment_id: payment.id })
      .eq("razorpay_order_id", payment.order_id)
      .select("id, user_id, total_paise")
      .single();

    // HIMAYA-FIXTURE: PAY-05 (loyalty points granted on payment; no refund handler takes them back)
    if (order?.user_id) {
      const points = Math.floor(order.total_paise / 10000);
      await supabaseAdmin.rpc("add_loyalty_points", { uid: order.user_id, points });
    }
  }
  return NextResponse.json({ ok: true });
}
