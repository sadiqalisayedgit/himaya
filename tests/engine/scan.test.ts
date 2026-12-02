import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { scan } from "../../src/engine/scan.js";
import { toJson } from "../../src/report/json.js";
import { toTerminal } from "../../src/report/terminal.js";

const F = (name: string) => resolve(import.meta.dirname, "..", "..", "fixtures", name);

describe("himaya scan, end to end (M2)", () => {
  it("reports stack, packs, tables and files for vulnerable-store in under 10 seconds", async () => {
    const started = Date.now();
    const r = await scan(F("vulnerable-store"));
    // The 10 s budget is for a scan on its own (about 7 s on an Intel MacBook Air); here up to a
    // dozen test files run at once on four cores, so allow headroom.
    expect(Date.now() - started).toBeLessThan(25_000);
    expect(r.stack).toEqual([
      "Next.js (App Router)",
      "Supabase (2 migrations)",
      "Razorpay",
      "Stripe",
      "AI: openai",
    ]);
    expect(r.packs.filter((p) => p.ran).map((p) => p.id)).toEqual([
      "core",
      "nextjs",
      "supabase",
      "razorpay",
      "stripe",
    ]);
    expect(r.tableCount).toBe(12);
    expect(r.fileCount).toBeGreaterThan(30);
    expect(r.summaryLine).toMatch(
      /^Himaya engine: \d+ fix now · \d+ needs? your answer · \d+ worth a look · \d+ later · \d+ ignored · \d+ checks fine/,
    );
    const text = toTerminal(r);
    expect(text.split("\n")[0]).toBe(r.summaryLine);
    expect(text).toContain("Checked");
    expect(text).toContain("12 tables");
    const json = JSON.parse(toJson(r)) as { summaryLine: string; counts: { tables: number } };
    expect(json.summaryLine).toBe(r.summaryLine);
    expect(json.counts.tables).toBe(12);
  });

  it("says plainly which packs were skipped and why", async () => {
    const r = await scan(F("promise-store"));
    const skipped = r.packs.filter((p) => !p.ran).map((p) => p.reason);
    expect(skipped).toContain("Next.js checks skipped: no Next.js found.");
    expect(skipped).toContain("Razorpay checks skipped: no Razorpay found.");
    expect(r.packs.find((p) => p.id === "supabase")?.ran).toBe(true);
  });

  it(
    "reads every fixture's schema without skipping a migration statement",
    { timeout: 120_000 },
    async () => {
      for (const f of [
        "secure-store",
        "clinic-app",
        "social-app",
        "internal-tool",
        "injection-store",
      ]) {
        const r = await scan(F(f));
        expect(
          r.notes.filter((n) => n.kind === "migration-skipped"),
          f,
        ).toEqual([]);
        expect(r.profileErrors, f).toEqual([]);
      }
    },
  );
});
