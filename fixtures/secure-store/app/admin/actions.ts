"use server";

import { z } from "zod";
import { requireAdmin } from "@/lib/auth/require-admin";
import { securityEvent } from "@/lib/security-event";

const Price = z.object({ productId: z.string().uuid(), pricePaise: z.number().int().positive() });

export async function updateProductPrice(productId: string, pricePaise: number) {
  const { supabase, user } = await requireAdmin();
  const input = Price.parse({ productId, pricePaise });
  await supabase.from("products").update({ price_paise: input.pricePaise }).eq("id", input.productId);
  securityEvent("admin.action", { action: "update-price", userId: user.id });
}
