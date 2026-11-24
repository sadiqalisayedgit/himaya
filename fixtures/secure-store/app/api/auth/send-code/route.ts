import { NextResponse } from "next/server";
import { randomInt } from "node:crypto";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { rateLimit } from "@/lib/rate-limit";
import { securityEvent } from "@/lib/security-event";

const Body = z.object({ email: z.string().email() });

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Enter a valid email" }, { status: 400 });
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (!rateLimit(`code:ip:${ip}`, 5, 15 * 60_000) || !rateLimit(`code:email:${parsed.data.email}`, 5, 15 * 60_000)) {
    return NextResponse.json({ error: "Too many attempts" }, { status: 429 });
  }
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await supabaseAdmin.from("login_codes").insert({
    email: parsed.data.email,
    code,
    expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
  });
  securityEvent("login.code_requested", {});
  return NextResponse.json({ sent: true });
}
