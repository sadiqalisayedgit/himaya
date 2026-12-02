// Look-alike, must NOT be flagged: a wrapped runner with a fixed command and no user input.
import { exec } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(exec);

export async function GET() {
  const { stdout } = await run("git rev-parse --short HEAD");
  return Response.json({ version: stdout.trim() });
}
