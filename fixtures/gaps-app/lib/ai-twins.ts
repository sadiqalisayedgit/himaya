import { draftAnswer } from "@/lib/ai";
import { createClient } from "@/lib/supabase/server";

// Look-alike, must NOT be flagged: the helper returns a number made from the model's answer.
export async function scoreAnswer(question: string): Promise<number> {
  const raw = await draftAnswer(question);
  return Number(raw);
}

// Look-alike, must NOT be flagged: the model's text goes in `note`; only `ownerId` reaches the filter.
export async function saveNote({ ownerId, note }: { ownerId: string; note: string }) {
  const supabase = createClient();
  await supabase.from("notes").insert({ owner_id: ownerId, note });
  return supabase.from("notes").select("id").or(`owner_id.eq.${ownerId},shared.eq.true`);
}

// Look-alike, must NOT be flagged: a top-level ask() that has nothing to do with AI, next to a
// nested function of the same name that does.
export function ask(topic: string): string {
  return topic.trim().toLowerCase();
}
export async function withNestedAsk() {
  const ask = async () => draftAnswer("say hi");
  return ask();
}
