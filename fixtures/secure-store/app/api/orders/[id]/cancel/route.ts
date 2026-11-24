import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth/require-user";

export async function POST(_req: Request, { params }: { params: { id: string } }) {
  const session = await requireUser();
  if (!session) return NextResponse.json({ error: "Sign in" }, { status: 401 });
  if (!z.string().uuid().safeParse(params.id).success) return NextResponse.json({ error: "Not found" }, { status: 404 });
  await session.supabase
    .from("orders")
    .update({ status: "cancelled" })
    .eq("id", params.id)
    .eq("user_id", session.user.id)
    .eq("status", "pending");
  return NextResponse.json({ ok: true });
}
