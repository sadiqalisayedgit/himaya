import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

// Look-alike (must not be flagged): a correctly verified webhook, checked in a helper.
export function verifyRazorpaySignature(rawBody: string, signature: string | null): boolean {
  if (!signature) return false;
  const expected = createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET!)
    .update(rawBody)
    .digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signature, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}
