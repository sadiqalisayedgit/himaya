import { draftAnswer } from "@/lib/ai";
import { relatedDocs } from "@/lib/search";

// The model's topic goes to a helper that pastes it into filter syntax (flagged in lib/search.ts).
export async function GET() {
  const topic = await draftAnswer("Name one topic our customers ask about this week.");
  const { data } = await relatedDocs(topic);
  return Response.json(data ?? []);
}
