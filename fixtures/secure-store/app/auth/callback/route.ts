import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { safeRedirect } from "@/lib/safe-redirect";

export async function GET(req: Request) {
  const { searchParams, origin } = new URL(req.url);
  const code = searchParams.get("code");
  if (code) {
    await createClient().auth.exchangeCodeForSession(code);
  }
  return NextResponse.redirect(new URL(safeRedirect(searchParams.get("next")), origin));
}
