import { createClient } from "@supabase/supabase-js";

// Runs with the signed-in customer's session, so row security applies.
export function ordersClient(accessToken: string) {
  return createClient(process.env.SUPABASE_URL ?? "", process.env.SUPABASE_ANON_KEY ?? "", {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}

export async function orderItems(accessToken: string, orderId: string) {
  const { data } = await ordersClient(accessToken)
    .from("order_items")
    .select("id, product_id, quantity")
    .eq("order_id", orderId);
  return data ?? [];
}
