import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

// HIMAYA-FIXTURE: ACCESS-03 (order fetched by ID with no owner filter)
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const supabase = createClient();
  const { data, error } = await supabase.from("orders").select("*").eq("id", params.id).single();
  if (error) {
    // HIMAYA-FIXTURE: HARD-06 (raw database error returned to the visitor)
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  return NextResponse.json(data);
}
