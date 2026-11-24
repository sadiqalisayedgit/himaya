"use server";

import { z } from "zod";
import { openai } from "@/lib/openai";
import { requireAdmin } from "@/lib/auth/require-admin";
import { securityEvent } from "@/lib/security-event";

const Price = z.object({ productId: z.string().uuid(), pricePaise: z.number().int().positive() });

export async function updateProductPrice(productId: string, pricePaise: number) {
  const { supabase, user } = await requireAdmin();
  const input = Price.parse({ productId, pricePaise });
  await supabase.from("products").update({ price_paise: input.pricePaise }).eq("id", input.productId);
  securityEvent("admin.action", { action: "update-price", userId: user.id });
}

// Admins refresh a product's review summary; the output is stored and later shown as plain text.
export async function refreshSummary(productId: string) {
  const { supabase, user } = await requireAdmin();
  const id = z.string().uuid().parse(productId);
  const { data: reviews } = await supabase.from("reviews").select("body").eq("product_id", id).limit(50);
  const completion = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    max_tokens: 200,
    messages: [
      { role: "system", content: "Summarise these reviews in two plain sentences." },
      { role: "user", content: (reviews ?? []).map((r) => r.body).join("\n") },
    ],
  });
  const summary = (completion.choices[0]?.message.content ?? "").slice(0, 600);
  await supabase.from("products").update({ ai_summary: summary }).eq("id", id);
  securityEvent("admin.action", { action: "refresh-summary", userId: user.id });
}
