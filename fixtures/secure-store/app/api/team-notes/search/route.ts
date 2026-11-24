import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth/require-user";

// Staff search their team's notes by prefix and date range (see DATA-06 in the migration).
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const session = await requireUser();
  if (!session) return NextResponse.json({ error: "Sign in" }, { status: 401 });
  const { data } = await session.supabase
    .from("team_notes")
    .select("id, title, created_at")
    .ilike("title", `${params.get("prefix") ?? ""}%`)
    .gte("created_at", params.get("from") ?? "1970-01-01");
  return NextResponse.json(data ?? []);
}
