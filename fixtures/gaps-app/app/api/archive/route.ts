// HIMAYA-FIXTURE: INJ-01 (wrapped command runner: shelljs exec with the request's name)
import { exec } from "shelljs";

export async function POST(req: Request) {
  const { name } = (await req.json()) as { name: string };
  exec(`tar czf exports/${name}.tgz uploads/${name}`);
  return Response.json({ ok: true });
}
