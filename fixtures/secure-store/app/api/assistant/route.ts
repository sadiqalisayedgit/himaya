import { NextResponse } from "next/server";
import { z } from "zod";
import { openai } from "@/lib/openai";
import { assistantTools, runTool } from "@/lib/assistant/tools";
import { requireUser } from "@/lib/auth/require-user";
import { rateLimit } from "@/lib/rate-limit";
import { useDailyBudget } from "@/lib/ai-budget";

const Body = z.object({
  messages: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(4000) })).max(30),
});

export async function POST(req: Request) {
  const session = await requireUser();
  if (!session) return NextResponse.json({ error: "Sign in" }, { status: 401 });
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (!rateLimit(`assistant:user:${session.user.id}`, 20, 60_000) || !rateLimit(`assistant:ip:${ip}`, 60, 60_000)) {
    return NextResponse.json({ error: "Slow down" }, { status: 429 });
  }
  if (!(await useDailyBudget(session.user.id))) {
    return NextResponse.json({ error: "Daily limit reached" }, { status: 429 });
  }
  const parsed = Body.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Invalid message" }, { status: 400 });
  const { messages } = parsed.data;
  const first = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    max_tokens: 500,
    messages,
    tools: assistantTools,
  });
  const call = first.choices[0]?.message.tool_calls?.[0];
  if (call) {
    const result = await runTool(session.supabase, session.user.id, call.function.name, JSON.parse(call.function.arguments));
    return NextResponse.json({ reply: first.choices[0]?.message.content ?? "", result });
  }
  return NextResponse.json({ reply: first.choices[0]?.message.content ?? "" });
}
