import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

// HIMAYA-FIXTURE: ACCESS-01 (writes with no login check)
export async function POST(_req: Request, { params }: { params: { id: string } }) {
  const supabase = createClient();
  await supabase.from("orders").update({ status: "cancelled" }).eq("id", params.id);
  return NextResponse.json({ ok: true });
}
