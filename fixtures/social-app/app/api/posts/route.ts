import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth/require-user";
import { rateLimit } from "@/lib/rate-limit";

const Post = z.object({
  body: z.string().min(1).max(5000),
  visibility: z.enum(["public", "followers", "private"]),
  publishAt: z.string().datetime().optional(),
  premium: z.boolean().default(false),
});

export async function POST(req: Request) {
  const session = await requireUser();
  if (!session) return NextResponse.json({ error: "Sign in" }, { status: 401 });
  if (!rateLimit(`posts:${session.user.id}`, 20, 60_000)) {
    return NextResponse.json({ error: "Slow down" }, { status: 429 });
  }
  const parsed = Post.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Invalid post" }, { status: 400 });
  await session.supabase.from("posts").insert({
    author_id: session.user.id,
    body: parsed.data.body,
    visibility: parsed.data.visibility,
    publish_at: parsed.data.publishAt ?? new Date().toISOString(),
    premium: parsed.data.premium,
  });
  return NextResponse.json({ ok: true });
}
