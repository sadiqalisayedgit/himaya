// HIMAYA-FIXTURE: INJ-01 (wrapped command runner: /bin/bash -lc with the request's ref)
import { spawn } from "node:child_process";

export async function POST(req: Request) {
  const { ref } = (await req.json()) as { ref: string };
  spawn("/bin/bash", ["-lc", `git log --oneline ${ref}`]);
  return Response.json({ ok: true });
}
