import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

// The visitor's text is passed as a value to the query builder, never built into a filter string.
export async function GET(req: Request) {
  const q = (new URL(req.url).searchParams.get("q") ?? "").slice(0, 100);
  const supabase = createClient();
  const { data } = await supabase.from("products").select("id, name, price_paise").ilike("name", `%${q}%`);
  return NextResponse.json(data ?? []);
}
