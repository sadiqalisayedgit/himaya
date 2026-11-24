import { openai } from "@/lib/openai";
import { createClient } from "@/lib/supabase/server";

// Server component: an AI-written summary of a product's reviews.
export async function AiSummary({ productId }: { productId: string }) {
  const supabase = createClient();
  const { data: reviews } = await supabase.from("reviews").select("body").eq("product_id", productId);
  const completion = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    max_tokens: 300,
    messages: [
      { role: "system", content: "Summarise these reviews as HTML." },
      { role: "user", content: (reviews ?? []).map((r) => r.body).join("\n") },
    ],
  });
  const html = completion.choices[0]?.message.content ?? "";
  // HIMAYA-FIXTURE: AI-02 (model output rendered as raw HTML)
  return <div dangerouslySetInnerHTML={{ __html: html }} />;
}
