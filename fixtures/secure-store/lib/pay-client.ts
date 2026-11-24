"use client";

// The Razorpay key id is publishable by design.
export const razorpayKeyId = process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;

export function checkoutOptions(orderId: string, amount: number) {
  return { key: razorpayKeyId, order_id: orderId, amount, currency: "INR", name: "Gift Shop" };
}
