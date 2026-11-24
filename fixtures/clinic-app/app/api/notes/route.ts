import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth/require-user";
import { rateLimit } from "@/lib/rate-limit";

const Note = z.object({
  patientId: z.string().uuid(),
  doctorId: z.string().uuid(),
  body: z.string().min(1).max(20000),
});

export async function POST(req: Request) {
  const session = await requireUser();
  if (!session) return NextResponse.json({ error: "Sign in" }, { status: 401 });
  if (!rateLimit(`notes:${session.user.id}`, 60, 60_000)) {
    return NextResponse.json({ error: "Slow down" }, { status: 429 });
  }
  const parsed = Note.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Invalid note" }, { status: 400 });
  await session.supabase.from("medical_notes").insert({
    patient_id: parsed.data.patientId,
    doctor_id: parsed.data.doctorId,
    author_id: session.user.id,
    body: parsed.data.body,
  });
  return NextResponse.json({ ok: true });
}
