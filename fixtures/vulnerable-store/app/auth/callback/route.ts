import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function GET(req: Request) {
  const { searchParams, origin } = new URL(req.url);
  const code = searchParams.get("code");
  if (code) {
    await createClient().auth.exchangeCodeForSession(code);
  }
  // HIMAYA-FIXTURE: ACCESS-04 (redirects to whatever "next" says, including other websites)
  const next = searchParams.get("next") ?? `${origin}/`;
  return NextResponse.redirect(next);
}
