import { createClient } from "@/lib/supabase/server";

// Server component: the review summary is written ahead of time by an admin action and shown as text.
export async function AiSummary({ productId }: { productId: string }) {
  const supabase = createClient();
  const { data } = await supabase.from("products").select("ai_summary").eq("id", productId).single();
  return <p>{data?.ai_summary ?? ""}</p>;
}
