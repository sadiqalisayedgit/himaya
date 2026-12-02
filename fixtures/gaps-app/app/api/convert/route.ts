// Look-alike, must NOT be flagged: execFile runs a fixed program with no shell; the file name is
// only an argument to it.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const runFile = promisify(execFile);

export async function POST(req: Request) {
  const { file } = (await req.json()) as { file: string };
  await runFile("convert", [`uploads/${file}`, "-resize", "200x200", "thumbs/out.png"]);
  return Response.json({ ok: true });
}
