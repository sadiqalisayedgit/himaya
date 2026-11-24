import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

// HIMAYA-FIXTURE: HARD-02 (public form with no rate limit)
export async function POST(req: Request) {
  // HIMAYA-FIXTURE: HARD-03 (fields used without any validation)
  const { name, email, message } = await req.json();
  const supabase = createClient();
  await supabase.from("contact_messages").insert({ name, email, message });
  return NextResponse.json({ ok: true });
}
