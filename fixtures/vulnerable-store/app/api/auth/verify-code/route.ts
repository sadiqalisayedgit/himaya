import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";

export async function POST(req: Request) {
  const { email, code } = await req.json();
  const { data } = await supabaseAdmin
    .from("login_codes")
    .select("code, expires_at")
    .eq("email", email)
    .order("expires_at", { ascending: false })
    .limit(1)
    .single();
  if (!data || data.code !== code) {
    // HIMAYA-FIXTURE: HARD-07 (failed login isn't recorded)
    return NextResponse.json({ error: "Wrong code" }, { status: 401 });
  }
  return NextResponse.json({ ok: true });
}
