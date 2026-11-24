"use server";

import { createClient } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";

// HIMAYA-FIXTURE: ACCESS-02 (signed-in check only; no server-side admin check)
export async function updateProductPrice(productId: string, pricePaise: number) {
  const supabase = createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) {
    // HIMAYA-FIXTURE: HARD-07 (permission denial isn't recorded)
    throw new Error("Not signed in");
  }
  await supabaseAdmin.from("products").update({ price_paise: pricePaise }).eq("id", productId);
}
