import "server-only";
import { supabaseAdmin } from "@/lib/supabase/admin";

export type CartLine = { productId: string; quantity: number };

// Recomputes the total on the server from the database, in whole paise.
export async function priceCart(lines: CartLine[], couponCode?: string): Promise<number | null> {
  if (lines.length === 0) return null;
  const ids = lines.map((l) => l.productId);
  const { data: products } = await supabaseAdmin
    .from("products")
    .select("id, price_paise, active")
    .in("id", ids);
  let total = 0;
  for (const line of lines) {
    const product = products?.find((p) => p.id === line.productId && p.active);
    if (!product || !Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 20) return null;
    total += product.price_paise * line.quantity;
  }
  if (couponCode) {
    const { data: coupon } = await supabaseAdmin
      .from("coupons")
      .select("percent_off, active")
      .eq("code", couponCode)
      .single();
    if (!coupon?.active) return null;
    total = Math.round((total * (100 - coupon.percent_off)) / 100);
  }
  return total > 0 ? total : null;
}
