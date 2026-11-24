import { NextResponse } from "next/server";
import { z } from "zod";
import { verifyRazorpaySignature } from "@/lib/razorpay-verify";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { securityEvent } from "@/lib/security-event";
import { logSafe } from "@/lib/log-safe";

const Event = z.object({
  id: z.string().optional(),
  event: z.string(),
  payload: z.object({
    payment: z.object({ entity: z.object({ id: z.string(), order_id: z.string(), amount: z.number().int(), currency: z.string() }) }).optional(),
    refund: z.object({ entity: z.object({ payment_id: z.string(), amount: z.number().int() }) }).optional(),
  }),
});

export async function POST(req: Request) {
  const raw = await req.text();
  if (!verifyRazorpaySignature(raw, req.headers.get("x-razorpay-signature"))) {
    securityEvent("webhook.bad_signature", { provider: "razorpay" });
    return NextResponse.json({ error: "bad signature" }, { status: 400 });
  }
  const parsed = Event.safeParse(JSON.parse(raw));
  if (!parsed.success) return NextResponse.json({ error: "unexpected payload" }, { status: 400 });
  const event = parsed.data;
  const eventId = req.headers.get("x-razorpay-event-id") ?? event.id;
  logSafe("razorpay webhook", { event: event.event, eventId });

  // Insert first, then act: a repeated event hits the unique constraint and does nothing.
  const { error: duplicate } = await supabaseAdmin.from("processed_payment_events").insert({ event_id: eventId });
  if (duplicate) return NextResponse.json({ ok: true, duplicate: true });

  if (event.event === "payment.captured" && event.payload.payment) {
    const payment = event.payload.payment.entity;
    const { data: order } = await supabaseAdmin
      .from("orders")
      .select("id, user_id, total_paise, currency, status")
      .eq("razorpay_order_id", payment.order_id)
      .single();
    if (
      !order ||
      order.status !== "pending" ||
      payment.amount !== order.total_paise ||
      payment.currency !== order.currency
    ) {
      await supabaseAdmin.from("orders").update({ status: "needs_review" }).eq("razorpay_order_id", payment.order_id);
      return NextResponse.json({ ok: true, review: true });
    }
    await supabaseAdmin
      .from("orders")
      .update({ status: "paid", razorpay_payment_id: payment.id })
      .eq("id", order.id)
      .eq("status", "pending");
    if (order.user_id) {
      // Points are linked to the order and held as pending until the return window closes.
      await supabaseAdmin.from("loyalty_grants").insert({
        order_id: order.id,
        user_id: order.user_id,
        points: Math.floor(order.total_paise / 10000),
        status: "pending",
      });
    }
  }

  if (event.event === "refund.processed" && event.payload.refund) {
    const refund = event.payload.refund.entity;
    const { data: order } = await supabaseAdmin
      .from("orders")
      .select("id, total_paise")
      .eq("razorpay_payment_id", refund.payment_id)
      .single();
    if (order) {
      await supabaseAdmin.rpc("reverse_loyalty_grant", {
        p_order_id: order.id,
        p_refunded_paise: refund.amount,
        p_total_paise: order.total_paise,
      });
      await supabaseAdmin.from("orders").update({ status: "refunded" }).eq("id", order.id);
    }
  }
  return NextResponse.json({ ok: true });
}
