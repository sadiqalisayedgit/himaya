"use client";

import { checkoutOptions, razorpayKeySecret } from "@/lib/pay-client";

export function CheckoutButton({ items, total }: { items: { productId: string; quantity: number }[]; total: number }) {
  async function pay() {
    const res = await fetch("/api/checkout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ items, amount: total, debugKey: razorpayKeySecret ? "set" : "missing" }),
    });
    const { orderId } = await res.json();
    const rzp = new (window as unknown as { Razorpay: new (o: object) => { open(): void } }).Razorpay(
      checkoutOptions(orderId, total),
    );
    rzp.open();
  }
  return <button onClick={pay}>Pay now</button>;
}
