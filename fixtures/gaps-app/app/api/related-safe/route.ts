import { draftAnswer } from "@/lib/ai";
import { relatedDocsSafe } from "@/lib/search";

// Look-alike, must NOT be flagged: the helper uses a query-builder value.
export async function GET() {
  const topic = await draftAnswer("Name one topic our customers ask about this week.");
  const { data } = await relatedDocsSafe(topic);
  return Response.json(data ?? []);
}
