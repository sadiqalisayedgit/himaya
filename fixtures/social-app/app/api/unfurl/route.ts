import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth/require-user";
import { rateLimit } from "@/lib/rate-limit";

const Body = z.object({ url: z.string().url() });

// Chat unfurl: shows a preview of any link someone posts.
export async function POST(req: Request) {
  const session = await requireUser();
  if (!session) return NextResponse.json({ error: "Sign in" }, { status: 401 });
  if (!rateLimit(`unfurl:${session.user.id}`, 30, 60_000)) {
    return NextResponse.json({ error: "Slow down" }, { status: 429 });
  }
  const parsed = Body.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Invalid link" }, { status: 400 });
  // HIMAYA-FIXTURE: INJ-01 (the server fetches any URL a user posts, including internal addresses)
  const res = await fetch(parsed.data.url, { redirect: "follow" });
  const html = (await res.text()).slice(0, 100_000);
  const title = /<title>([^<]*)<\/title>/i.exec(html)?.[1] ?? parsed.data.url;
  return NextResponse.json({ title });
}
