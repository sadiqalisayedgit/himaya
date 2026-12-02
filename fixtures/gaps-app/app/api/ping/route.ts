// HIMAYA-FIXTURE: INJ-01 (wrapped command runner: exec imported under another name)
import { exec as run } from "node:child_process";

export async function POST(req: Request) {
  const { host } = (await req.json()) as { host: string };
  run(`ping -c 1 ${host}`);
  return Response.json({ ok: true });
}
