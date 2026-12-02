import { ask, saveNote, scoreAnswer } from "@/lib/ai-twins";
import { draftAnswer } from "@/lib/ai";
import { createClient } from "@/lib/supabase/server";

// Look-alikes, must NOT be flagged for AI-02 (see lib/ai-twins.ts).
export async function GET() {
  const score = await scoreAnswer("Rate today's queue from 1 to 5.");
  const supabase = createClient();
  const { data } = await supabase.from("docs").select("id").or(`priority.eq.${score},pinned.eq.true`);
  const note = await draftAnswer("Summarise the queue.");
  await saveNote({ ownerId: "00000000-0000-4000-8000-000000000001", note });
  const topic = ask("Billing");
  const { data: more } = await supabase.from("docs").select("id").or(`tag.eq.${topic},pinned.eq.true`);
  return Response.json({ data, more });
}
