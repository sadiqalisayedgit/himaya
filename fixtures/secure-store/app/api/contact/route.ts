import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { rateLimit } from "@/lib/rate-limit";

const Contact = z.object({
  name: z.string().min(1).max(100),
  email: z.string().email(),
  message: z.string().min(1).max(5000),
});

export async function POST(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (!rateLimit(`contact:${ip}`, 3, 60 * 60_000)) {
    return NextResponse.json({ error: "Too many messages" }, { status: 429 });
  }
  const parsed = Contact.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Please check the form" }, { status: 400 });
  const supabase = createClient();
  await supabase.from("contact_messages").insert(parsed.data);
  return NextResponse.json({ ok: true });
}
