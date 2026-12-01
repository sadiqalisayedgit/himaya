/** M11: `himaya fix` on a finding in a file git doesn't track says so, instead of "no such finding". */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tempFixture, type TempFixture } from "../helpers/fixture.js";
import { scan } from "../../src/engine/scan.js";

let fx: TempFixture;
beforeAll(() => {
  fx = tempFixture("internal-tool");
});
afterAll(() => fx.cleanup());

async function fix(...argv: string[]): Promise<{ code: number; out: string }> {
  const { fixCommand } = await import("../../src/cli/fix.js");
  const { parseArgs } = await import("../../src/cli/args.js");
  const out: string[] = [];
  const w1 = process.stdout.write.bind(process.stdout);
  const w2 = process.stderr.write.bind(process.stderr);
  process.stdout.write = (s: string | Uint8Array) => out.push(String(s)) > 0;
  process.stderr.write = (s: string | Uint8Array) => out.push(String(s)) > 0;
  try {
    return { code: await fixCommand(parseArgs(argv)), out: out.join("") };
  } finally {
    process.stdout.write = w1;
    process.stderr.write = w2;
  }
}

describe("fix on an untracked file", () => {
  it("names the file and the owner's step; a finding in a tracked file isn't refused this way", async () => {
    const r = await scan(fx.dir, { online: false, checks: ["HARD-09"] });
    const ignored = r.findings.find((f) => f.location.file === "public/.env.production");
    const tracked = r.findings.find((f) => f.location.file !== "public/.env.production");
    if (!ignored || !tracked) throw new Error("expected both HARD-09 findings");
    const refused = await fix(ignored.id, fx.dir, "--plan");
    expect(refused.code).toBe(1);
    expect(refused.out).toMatch(/public\/\.env\.production isn't in git/);
    expect(refused.out).toMatch(/git add/);
    const planned = await fix(tracked.id, fx.dir, "--plan");
    expect(planned.out).not.toMatch(/isn't in git/);
  }, 120_000);
});
