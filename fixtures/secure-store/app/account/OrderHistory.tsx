"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/browser";

type Order = { id: string; status: string; total_paise: number };

// Uses the signed-in customer's own client: row security limits it to their orders.
export function OrderHistory() {
  const [orders, setOrders] = useState<Order[]>([]);
  useEffect(() => {
    createClient()
      .from("orders")
      .select("id, status, total_paise")
      .then(({ data }) => setOrders(data ?? []));
  }, []);
  return (
    <ul>
      {orders.map((o) => (
        <li key={o.id}>
          {o.id}: {o.status} (₹{o.total_paise / 100})
        </li>
      ))}
    </ul>
  );
}
