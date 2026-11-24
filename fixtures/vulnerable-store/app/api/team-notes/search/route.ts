import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

// Staff search their team's notes by prefix and date range (see DATA-06 in the migration).
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const supabase = createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in" }, { status: 401 });
  const { data } = await supabase
    .from("team_notes")
    .select("id, title, created_at")
    .ilike("title", `${params.get("prefix") ?? ""}%`)
    .gte("created_at", params.get("from") ?? "1970-01-01");
  return NextResponse.json(data ?? []);
}
