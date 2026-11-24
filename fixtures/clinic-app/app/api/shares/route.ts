import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth/require-user";

const Share = z.object({ recordId: z.string().uuid(), userId: z.string().uuid() });
const Unshare = z.object({ shareId: z.string().uuid() });

// Patients share a note with a family member, or stop sharing it.
export async function POST(req: Request) {
  const session = await requireUser();
  if (!session) return NextResponse.json({ error: "Sign in" }, { status: 401 });
  const parsed = Share.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  await session.supabase.from("record_shares").insert({ record_id: parsed.data.recordId, user_id: parsed.data.userId });
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request) {
  const session = await requireUser();
  if (!session) return NextResponse.json({ error: "Sign in" }, { status: 401 });
  const parsed = Unshare.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  await session.supabase
    .from("record_shares")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", parsed.data.shareId);
  return NextResponse.json({ ok: true });
}
