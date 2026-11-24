import { NextResponse } from "next/server";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { requireUser } from "@/lib/auth/require-user";
import { logSafe } from "@/lib/log-safe";

export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const session = await requireUser();
  if (!session) return NextResponse.json({ error: "Sign in" }, { status: 401 });
  if (!z.string().uuid().safeParse(params.id).success) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { data, error } = await session.supabase
    .from("orders")
    .select("*")
    .eq("id", params.id)
    .eq("user_id", session.user.id)
    .single();
  if (error) {
    const errorId = randomUUID();
    logSafe("order lookup failed", { errorId, code: error.code });
    return NextResponse.json({ error: "Something went wrong", errorId }, { status: 500 });
  }
  return NextResponse.json(data);
}
