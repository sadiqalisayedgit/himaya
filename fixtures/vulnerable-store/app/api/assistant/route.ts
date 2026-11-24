import { NextResponse } from "next/server";
import { openai } from "@/lib/openai";
import { assistantTools, runTool } from "@/lib/assistant/tools";

// HIMAYA-FIXTURE: AI-01 (public, no login, no rate limit, no output-token cap)
// HIMAYA-FIXTURE: AI-05 (reads strangers' reviews, reaches every order, and refunds money on its own)
export async function POST(req: Request) {
  const { messages } = await req.json();
  const first = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    messages,
    tools: assistantTools,
  });
  const call = first.choices[0]?.message.tool_calls?.[0];
  if (call) {
    const result = await runTool(call.function.name, JSON.parse(call.function.arguments));
    const second = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      messages: [...messages, first.choices[0]!.message, { role: "tool", tool_call_id: call.id, content: JSON.stringify(result) }],
    });
    return NextResponse.json({ reply: second.choices[0]?.message.content ?? "" });
  }
  return NextResponse.json({ reply: first.choices[0]?.message.content ?? "" });
}
