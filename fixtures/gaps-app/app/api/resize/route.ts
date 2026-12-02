// Look-alike, must NOT be flagged: execFile runs a fixed program with no shell.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const runFile = promisify(execFile);

export async function POST(req: Request) {
  const body = (await req.json()) as { width: unknown };
  const width = Number(body.width);
  await runFile("convert", ["uploads/banner.png", "-resize", String(width), "thumbs/banner.png"]);
  return Response.json({ ok: true });
}
