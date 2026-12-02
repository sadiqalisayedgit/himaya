// HIMAYA-FIXTURE: INJ-01 (wrapped command runner: promisify(exec) with the request's file name)
import { exec } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(exec);

export async function POST(req: Request) {
  const { name } = (await req.json()) as { name: string };
  await run(`convert uploads/${name} -resize 200x200 thumbs/${name}`);
  return Response.json({ ok: true });
}
