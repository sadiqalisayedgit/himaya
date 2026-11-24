import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { rateLimit } from "@/lib/rate-limit";
import { securityEvent } from "@/lib/security-event";

const Body = z.object({ email: z.string().email(), code: z.string().regex(/^\d{6}$/) });

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Invalid code" }, { status: 400 });
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (!rateLimit(`verify:ip:${ip}`, 5, 15 * 60_000) || !rateLimit(`verify:email:${parsed.data.email}`, 5, 15 * 60_000)) {
    return NextResponse.json({ error: "Too many attempts" }, { status: 429 });
  }
  const { data } = await supabaseAdmin
    .from("login_codes")
    .select("code, expires_at")
    .eq("email", parsed.data.email)
    .order("expires_at", { ascending: false })
    .limit(1)
    .single();
  const ok =
    !!data &&
    new Date(data.expires_at).getTime() > Date.now() &&
    timingSafeEqual(Buffer.from(data.code), Buffer.from(parsed.data.code));
  if (!ok) {
    securityEvent("login.failed", {});
    return NextResponse.json({ error: "Wrong code" }, { status: 401 });
  }
  return NextResponse.json({ ok: true });
}
