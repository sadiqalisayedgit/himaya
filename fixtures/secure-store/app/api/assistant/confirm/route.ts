import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth/require-user";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { razorpay } from "@/lib/razorpay";

const Body = z.object({ proposalId: z.string().uuid() });

// The customer's own click confirms a proposal. The model can't call this route.
export async function POST(req: Request) {
  const session = await requireUser();
  if (!session) return NextResponse.json({ error: "Sign in" }, { status: 401 });
  const parsed = Body.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const { data: proposal } = await session.supabase
    .from("assistant_proposals")
    .select("id, action, order_id, status")
    .eq("id", parsed.data.proposalId)
    .eq("user_id", session.user.id)
    .single();
  if (!proposal || proposal.status !== "proposed") return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { data: order } = await session.supabase
    .from("orders")
    .select("id, razorpay_payment_id")
    .eq("id", proposal.order_id)
    .eq("user_id", session.user.id)
    .single();
  if (!order) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (proposal.action === "refund" && order.razorpay_payment_id) {
    await razorpay.payments.refund(order.razorpay_payment_id, {});
  }
  await supabaseAdmin.from("assistant_proposals").update({ status: "confirmed" }).eq("id", proposal.id);
  return NextResponse.json({ ok: true });
}
