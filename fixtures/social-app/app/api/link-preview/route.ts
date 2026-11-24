import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth/require-user";
import { rateLimit } from "@/lib/rate-limit";

const Body = z.object({ url: z.string().url() });
const ALLOWED_HOSTS = new Set(["youtube.com", "www.youtube.com", "vimeo.com", "open.spotify.com"]);

// Look-alike (must not be flagged): fetches only allow-listed hosts, through the preview proxy.
export async function POST(req: Request) {
  const session = await requireUser();
  if (!session) return NextResponse.json({ error: "Sign in" }, { status: 401 });
  if (!rateLimit(`preview:${session.user.id}`, 30, 60_000)) {
    return NextResponse.json({ error: "Slow down" }, { status: 429 });
  }
  const parsed = Body.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: "Invalid link" }, { status: 400 });
  const target = new URL(parsed.data.url);
  if (target.protocol !== "https:" || !ALLOWED_HOSTS.has(target.hostname)) {
    return NextResponse.json({ title: null });
  }
  const proxied = new URL("https://preview-proxy.example.invalid/oembed");
  proxied.searchParams.set("url", target.toString());
  const res = await fetch(proxied, { redirect: "error" });
  const { title } = (await res.json()) as { title?: string };
  return NextResponse.json({ title: title ?? null });
}
