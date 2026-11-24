"use client";

import { checkoutOptions } from "@/lib/pay-client";

export function CheckoutButton({ items }: { items: { productId: string; quantity: number }[] }) {
  async function pay() {
    const res = await fetch("/api/checkout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ items }),
    });
    const { orderId, amount } = await res.json();
    const rzp = new (window as unknown as { Razorpay: new (o: object) => { open(): void } }).Razorpay(
      checkoutOptions(orderId, amount),
    );
    rzp.open();
  }
  return <button onClick={pay}>Pay now</button>;
}
