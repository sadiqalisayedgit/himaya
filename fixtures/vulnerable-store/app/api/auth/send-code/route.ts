import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";

// HIMAYA-FIXTURE: HARD-02 (no rate limit on sending login codes)
export async function POST(req: Request) {
  const { email } = await req.json();
  // HIMAYA-FIXTURE: HARD-08 (login code made with Math.random)
  const code = String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0");
  await supabaseAdmin.from("login_codes").insert({
    email,
    code,
    expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
  });
  return NextResponse.json({ sent: true });
}
