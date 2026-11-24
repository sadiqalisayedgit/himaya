import { NextResponse } from "next/server";
import { z } from "zod";
import { razorpay } from "@/lib/razorpay";
import { priceCart } from "@/lib/checkout";
import { rateLimit } from "@/lib/rate-limit";

const Checkout = z.object({
  email: z.string().email(),
  items: z.array(z.object({ productId: z.string().uuid(), quantity: z.number().int().min(1).max(20) })).min(1).max(50),
  coupon: z.string().max(40).optional(),
});

// Guest checkout: the total is always computed on the server.
export async function POST(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (!rateLimit(`checkout:${ip}`, 10, 60_000)) {
    return NextResponse.json({ error: "Too many attempts" }, { status: 429 });
  }
  const parsed = Checkout.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Invalid cart" }, { status: 400 });
  const total = await priceCart(parsed.data.items, parsed.data.coupon);
  if (total === null) return NextResponse.json({ error: "Invalid cart" }, { status: 400 });
  const order = await razorpay.orders.create({ amount: total, currency: "INR", receipt: "guest" });
  return NextResponse.json({ orderId: order.id, amount: total });
}
