import { NextResponse } from "next/server";
import { razorpay } from "@/lib/razorpay";

// Guest checkout: no login needed to buy.
// HIMAYA-FIXTURE: HARD-02 (no rate limit on checkout)
export async function POST(req: Request) {
  const body = await req.json();
  // HIMAYA-FIXTURE: PAY-01 (the amount comes from the browser)
  const order = await razorpay.orders.create({
    amount: body.amount,
    currency: "INR",
    receipt: `guest-${body.email ?? "unknown"}`,
    notes: { items: JSON.stringify(body.items) },
  });
  return NextResponse.json({ orderId: order.id });
}
