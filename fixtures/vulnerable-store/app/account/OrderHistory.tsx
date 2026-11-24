"use client";

import { useEffect, useState } from "react";
import { supabaseAdmin } from "@/lib/supabase/admin";

type Order = { id: string; status: string; total_paise: number };

export function OrderHistory({ userId }: { userId: string }) {
  const [orders, setOrders] = useState<Order[]>([]);
  useEffect(() => {
    supabaseAdmin
      .from("orders")
      .select("id, status, total_paise")
      .eq("user_id", userId)
      .then(({ data }) => setOrders(data ?? []));
  }, [userId]);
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
