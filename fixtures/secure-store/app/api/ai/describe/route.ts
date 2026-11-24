import { NextResponse } from "next/server";
import { z } from "zod";
import { openai } from "@/lib/openai";
import { requireUser } from "@/lib/auth/require-user";
import { rateLimit } from "@/lib/rate-limit";

const Suggestion = z.object({ tone: z.enum(["warm", "formal", "playful"]), length: z.enum(["short", "long"]) });

// Signed-in only, rate-limited, capped, and the AI output is parsed by a strict schema before use.
export async function POST(_req: Request) {
  const session = await requireUser();
  if (!session) return NextResponse.json({ error: "Sign in" }, { status: 401 });
  if (!rateLimit(`describe:${session.user.id}`, 20, 60 * 60_000)) {
    return NextResponse.json({ error: "Try again later" }, { status: 429 });
  }
  const completion = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    max_tokens: 200,
    response_format: { type: "json_object" },
    messages: [{ role: "user", content: "Suggest a tone and length for a gift card message as JSON." }],
  });
  const parsed = Suggestion.safeParse(JSON.parse(completion.choices[0]?.message.content ?? "{}"));
  if (!parsed.success) return NextResponse.json({ error: "Try again" }, { status: 502 });
  return NextResponse.json(parsed.data);
}
