import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams.get("q") ?? "";
  const supabase = createClient();
  // HIMAYA-FIXTURE: INJ-01 (visitor text is pasted into a PostgREST filter)
  const { data } = await supabase
    .from("products")
    .select("id, name, price_paise")
    .or(`name.ilike.%${q}%,description.ilike.%${q}%`);
  return NextResponse.json(data ?? []);
}
