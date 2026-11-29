import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

type Order = { id: string; status: string; listing_id: string };

export function Orders() {
  const [orders, setOrders] = useState<Order[]>([]);
  useEffect(() => {
    void supabase
      .from("orders")
      .select("id, status, listing_id")
      .then(({ data }) => setOrders(data ?? []));
  }, []);
  const cancel = async (id: string) => {
    await supabase.functions.invoke("cancel-order", { body: { orderId: id } });
  };
  return (
    <ul>
      {orders.map((o) => (
        <li key={o.id}>
          {o.status} <button onClick={() => void cancel(o.id)}>Cancel</button>
        </li>
      ))}
    </ul>
  );
}
