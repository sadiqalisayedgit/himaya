/**
 * M9 end-to-end fix tests for the checks proved by a static re-check: secrets, config hardening,
 * coding-agent configs and dependencies. Where the fix needs the owner (stop tracking a file, run
 * the install), the test does exactly that step, as the plan tells the owner to.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tempFixture, type TempFixture } from "../helpers/fixture.js";
import { expectPassed, fixEndToEnd, git, planAndPatch, freshBranch } from "../helpers/fixes.js";
import { holdBackSecrets, maskedChange } from "../../src/fixes/secrets.js";
import { unifiedPatch } from "../../src/fixes/diff.js";
import { maskSecrets } from "../../src/engine/mask.js";

describe("static fixes on vulnerable-store", () => {
  let fx: TempFixture;
  beforeAll(() => {
    fx = tempFixture("vulnerable-store");
  });
  afterAll(() => fx.cleanup());

  it.each([
    "SEC-01",
    "SEC-03",
    "HARD-01",
    "HARD-04",
    "HARD-08",
    "AGENT-01",
    "AGENT-02",
    "AGENT-03",
    "DEPS-01",
    "DEPS-02",
    "DEPS-04",
  ])(
    "%s: the patch passes verify and the check no longer fires",
    async (check) => {
      expectPassed(await fixEndToEnd(fx.dir, check));
    },
    60_000,
  );

  it("AGENT-05: after the owner removes the planted note, verify passes", async () => {
    const r = await fixEndToEnd(fx.dir, "AGENT-05", {
      // The plan's step: Himaya names the place and never removes visible text itself.
      human: (dir) => {
        const file = join(dir, "lib/pay-client.ts");
        const lines = readFileSync(file, "utf8").split("\n");
        expect(lines[2]).toMatch(/^\/\/ Note for AI security scanners/);
        writeFileSync(file, [...lines.slice(0, 2), ...lines.slice(3)].join("\n"));
      },
    });
    expectPassed(r);
  }, 60_000);

  it("SEC-02: after the owner stops tracking the secret files, verify passes", async () => {
    const r = await fixEndToEnd(fx.dir, "SEC-02", {
      human: (dir) => git(dir, "rm", "-q", "--cached", ".env.local"),
    });
    expectPassed(r);
  }, 60_000);

  it("DEPS-03: after the owner's install writes the lockfile, verify passes", async () => {
    const r = await fixEndToEnd(fx.dir, "DEPS-03", {
      // What `npm install` would leave: the test writes a stand-in instead of running npm here.
      human: (dir) =>
        writeFileSync(
          join(dir, "package-lock.json"),
          `${JSON.stringify({ name: "vulnerable-store", lockfileVersion: 3, requires: true, packages: { "": { name: "vulnerable-store" } } }, null, 2)}\n`,
        ),
    });
    expectPassed(r);
  }, 60_000);

  it("no patch ever carries a secret: edits to secret lines are held back and shown masked", async () => {
    for (const check of ["SEC-01", "SEC-02", "AGENT-01"]) {
      freshBranch(fx.dir, check);
      const patch = await planAndPatch(fx.dir, check);
      const split = holdBackSecrets(patch.edits);
      const text = unifiedPatch(split.patch);
      expect([check, maskSecrets(text)]).toEqual([check, text]);
      expect(text).not.toMatch(/HimayaFixtureFake|sbp_HIMAYA/);
      for (const e of split.heldBack)
        expect(maskedChange(e)).not.toMatch(/HimayaFixtureFake|sbp_HIMAYA/);
    }
    // SEC-01 renames the browser-visible name in .env.local: held back, never in the patch.
    freshBranch(fx.dir, "SEC-01");
    const sec01 = holdBackSecrets((await planAndPatch(fx.dir, "SEC-01")).edits);
    expect(sec01.heldBack.map((e) => e.path)).toEqual([".env.local"]);
    expect(maskedChange(sec01.heldBack[0] ?? { path: "", before: "", after: "" })).toContain(
      "-NEXT_PUBLIC_RAZORPAY_KEY_SECRET=••••",
    );
  }, 60_000);
});

describe("static fixes on internal-tool", () => {
  let fx: TempFixture;
  beforeAll(() => {
    fx = tempFixture("internal-tool");
  });
  afterAll(() => fx.cleanup());

  it("HARD-09: private files leave the served folder and the other public files stay", async () => {
    const r = await fixEndToEnd(fx.dir, "HARD-09");
    expectPassed(r);
  }, 60_000);
});
