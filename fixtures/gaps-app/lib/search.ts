import { createClient } from "@/lib/supabase/server";

// HIMAYA-FIXTURE: AI-02 (model output, handed in by the caller, pasted into a database filter string)
export async function relatedDocs(topic: string) {
  const supabase = createClient();
  return supabase.from("docs").select("id, title").or(`title.ilike.%${topic}%,body.ilike.%${topic}%`);
}

// Look-alike, must NOT be flagged: the same search as a query-builder value, never filter syntax.
export async function relatedDocsSafe(topic: string) {
  const supabase = createClient();
  return supabase.from("docs").select("id, title").ilike("title", `%${topic}%`);
}
