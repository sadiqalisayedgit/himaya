import { NextResponse } from "next/server";
import { z } from "zod";
import { renderCard } from "himaya-fixture-vulnerable-lib";

const Query = z.object({ name: z.string().min(1).max(60) });

// Renders a greeting card preview with the (sentinel) templating library.
export async function GET(req: Request) {
  const parsed = Query.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!parsed.success) return NextResponse.json({ error: "Invalid name" }, { status: 400 });
  return new NextResponse(renderCard({ name: parsed.data.name }), {
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}
