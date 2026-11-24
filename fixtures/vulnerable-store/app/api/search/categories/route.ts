import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

// Look-alike (must not be flagged): the visitor's text is passed as a value, not built into a filter.
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams.get("q") ?? "";
  const supabase = createClient();
  const { data } = await supabase.from("categories").select("id, name, slug").ilike("name", `%${q}%`);
  return NextResponse.json(data ?? []);
}
