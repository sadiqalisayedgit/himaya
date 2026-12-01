/**
 * M7f done-when for pattern alerts, split from watch.test.ts so the two run side by side.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scan } from "../../src/engine/scan.js";
import {
  commitWatch,
  commitWatchRemoval,
  planWatch,
  readWatchRecord,
  testWatch,
  watchStatus,
} from "../../src/watch/manager.js";
import { tempFixture } from "../helpers/fixture.js";

const git = (dir: string, ...args: string[]) =>
  execFileSync(
    "git",
    [
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@example.invalid",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    {
      cwd: dir,
      encoding: "utf8",
    },
  ).trim();

describe("M7f done-when", () => {
  it("secure-store: add on a branch, the engine's suite passes, the scan stays at zero findings, remove is clean", async () => {
    const fx = tempFixture("secure-store");
    try {
      const mainFiles = git(fx.dir, "ls-tree", "-r", "--name-only", "main");
      const plan = await planWatch(fx.dir);
      const watched = plan.record.points.filter((p) => !p.skipped);
      expect(new Set(watched.map((p) => p.kind))).toEqual(
        new Set(["recordRead", "aiCall", "loginFailed", "denied"]),
      );
      // A server action's arguments aren't the request: listed, not guessed.
      expect(plan.record.points.filter((p) => p.skipped).map((p) => p.file)).toEqual([
        "app/admin/actions.ts",
      ]);
      const { branch, files } = commitWatch(fx.dir, plan);
      expect(branch).toBe("himaya/watch");
      expect(git(fx.dir, "ls-tree", "-r", "--name-only", "main")).toBe(mainFiles);
      expect(files).toContain("himaya/watch.ts");
      // Server-only, and no dependencies beyond that guard.
      const helper = readFileSync(join(fx.dir, "himaya/watch.ts"), "utf8");
      expect(helper.split("\n").filter((l) => /^import /.test(l))).toEqual([
        'import "server-only";',
      ]);
      expect(readFileSync(join(fx.dir, "app/api/auth/verify-code/route.ts"), "utf8")).toMatch(
        /void himayaWatch\.loginFailed\(req, "\/api\/auth\/verify-code", String\(parsed\.data\.email\)\); \/\/ himaya-watch/,
      );

      const cases = await testWatch(fx.dir);
      expect(cases.filter((c) => !c.passed)).toEqual([]);
      const names = cases.map((c) => c.name).join("\n");
      for (const want of [
        /60 distinct order reads by one account send exactly one record-harvesting alert; 40 send none/,
        /200 AI calls in an hour by one account send exactly one alert/,
        /failed logins on 20 accounts from one network send exactly one alert/,
        /20 failed logins on one account send exactly one alert/,
        /31 permission-denied responses to one network send exactly one alert/,
        /during the learning week \(from the first watched request\) nothing is sent/,
        /one summary lists what would have fired/,
        /a visitor can't read the events table/,
        /a signed-in user can't call the recording function/,
        /events older than the retention period are deleted/,
        /no request body, full IP address or plain account ID/,
      ])
        expect(names).toMatch(want);

      // The migration passes Himaya's own database checks (DATA-01, DATA-05 among them).
      expect((await scan(fx.dir, { online: false })).findings).toEqual([]);
      expect(watchStatus(fx.dir)[0]).toMatch(
        /^For the first 7 days after the first watched request/,
      );

      const removal = commitWatchRemoval(fx.dir);
      expect(removal.branch).toBe("himaya/remove-watch");
      expect(existsSync(join(fx.dir, "himaya/watch.ts"))).toBe(false);
      expect(readWatchRecord(fx.dir)).toBeNull();
      // Every instrumented file is back exactly as on main; only the two migrations are new.
      expect(git(fx.dir, "diff", "--name-only", "main", "HEAD").split("\n").sort()).toEqual(
        readdirSync(join(fx.dir, "supabase/migrations"))
          .filter((f) => /_himaya_watch(_remove)?\.sql$/.test(f))
          .map((f) => `supabase/migrations/${f}`)
          .sort(),
      );
    } finally {
      fx.cleanup();
    }
  }, 300_000);

  it("lovable-app: the helper goes to the edge functions' shared folder and the four planted findings stay the only ones", async () => {
    const fx = tempFixture("lovable-app");
    try {
      const plan = await planWatch(fx.dir);
      expect(plan.record.runtime).toBe("deno");
      const { files } = commitWatch(fx.dir, plan);
      expect(files).toContain("supabase/functions/_shared/himaya-watch.ts");
      expect(
        readFileSync(join(fx.dir, "supabase/functions/cancel-order/index.ts"), "utf8"),
      ).toMatch(
        /^import \{ himayaWatch \} from "\.\.\/_shared\/himaya-watch\.ts"; \/\/ himaya-watch$/m,
      );
      expect((await testWatch(fx.dir)).filter((c) => !c.passed)).toEqual([]);
      expect((await scan(fx.dir, { online: false })).findings.map((f) => f.checkId).sort()).toEqual(
        ["ACCESS-01", "DATA-01", "PAY-02", "SEC-01"],
      );
    } finally {
      fx.cleanup();
    }
  }, 300_000);
});

describe("himaya watch simulate (M11)", () => {
  it("learns quietly, sends one summary, then exactly one alert for 340 records in 4 minutes; nothing leaves the process", async () => {
    const { simulateWatch } = await import("../../src/watch/manager.js");
    const fx = tempFixture("secure-store");
    const env = { salt: process.env.HIMAYA_WATCH_SALT, hook: process.env.HIMAYA_ALERT_WEBHOOK };
    try {
      commitWatch(fx.dir, await planWatch(fx.dir));
      const r = await simulateWatch(fx.dir);
      expect(r.duringLearning).toEqual([]);
      expect(r.summary).toMatch(/would have fired: .*record harvesting \(1\)/);
      expect(r.alerts).toHaveLength(1);
      expect(r.alerts[0]).toMatch(/Record harvesting/);
      expect(r.alerts[0]).toMatch(/Himaya never sees this\.$/);
      expect([process.env.HIMAYA_WATCH_SALT, process.env.HIMAYA_ALERT_WEBHOOK]).toEqual([
        env.salt,
        env.hook,
      ]);
    } finally {
      fx.cleanup();
    }
  }, 300_000);
});
