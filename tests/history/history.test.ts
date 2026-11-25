import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createContext } from "../../src/engine/scan.js";
import { history, NoHistory, readLog, type HistoryResult } from "../../src/history/replay.js";
import { historyGit } from "../../src/history/git.js";
import { historyToJson, historyToText, writeExposureReport } from "../../src/history/report.js";
import { buildTimeline, FAKE_STRIPE_KEY } from "./build.js";

let tl: ReturnType<typeof buildTimeline>;
let r: HistoryResult;
let ms = 0;
let before = "";

/** Every file's path, size and modification time, to show the working tree is never touched. */
function treeState(dir: string): string {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d).sort()) {
      const p = join(d, n);
      const st = statSync(p);
      if (st.isDirectory()) walk(p);
      else out.push(`${p}:${st.size}:${st.mtimeMs}`);
    }
  };
  walk(dir);
  return out.join("\n");
}

beforeAll(async () => {
  tl = buildTimeline();
  before = treeState(tl.dir);
  const { ctx, dispose } = createContext(tl.dir, { online: false });
  const t = Date.now();
  try {
    r = await history(ctx.root, ctx.profile, { now: tl.days(50) });
  } finally {
    await dispose();
  }
  ms = Date.now() - t;
}, 120_000);
afterAll(() => tl.cleanup());

describe("M4d done-when: the scripted history", () => {
  it("orders public since day 10 and still open, for 40 days", () => {
    const orders = r.open.filter(
      (w) => w.problem.checkId === "DATA-01" && w.problem.subject === "orders",
    );
    expect(orders).toHaveLength(1);
    expect(orders[0]?.start?.subject).toBe("Show recent orders on the public dashboard");
    expect(new Date((orders[0]?.start?.time ?? 0) * 1000).toISOString()).toBe(
      tl
        .days(10)
        .toISOString()
        .replace(/\.\d+Z$/, ".000Z"),
    );
    expect(orders[0]?.days).toBe(40);
    expect(orders[0]?.data).toEqual(["orders"]);
    expect(orders[0]?.breaksPromises).toContain("orders-private");
  });

  it("the secret committed on day 20, removed on day 25, still in history, masked", () => {
    expect(r.secrets).toHaveLength(1);
    const s = r.secrets[0];
    expect(s?.committed?.subject).toBe("Add payment settings");
    expect(s?.removed.subject).toBe("Move payment settings to the environment");
    expect(s?.path).toBe("lib/payment-settings.ts");
    expect(s?.masked).not.toContain(FAKE_STRIPE_KEY.slice(8, 20));
    const text = historyToText(r);
    expect(text).not.toContain(FAKE_STRIPE_KEY);
    expect(historyToJson(r)).not.toContain(FAKE_STRIPE_KEY);
    expect(text).toMatch(
      /A Stripe live secret key \(sk_live_•+0000\) was committed on 2026-09-21 in lib\/payment-settings\.ts and removed on 2026-09-26\. It's still in your git history: rotate it\./,
    );
  });

  it("nothing for the unrelated commit, nothing closed, and only that one problem open", () => {
    const text = historyToText(r);
    expect(text).not.toMatch(/README/);
    expect(r.closed).toEqual([]);
    expect(r.open.map((w) => w.problem.checkId)).toEqual(["DATA-01"]);
  });

  it("evaluates fewer commits than the history holds (bisection)", () => {
    expect(r.commitsInRange).toBe(5);
    expect(r.evaluated).toBeLessThan(r.commitsInRange);
  });

  it("finishes in under 2 minutes and never touches the working tree", () => {
    expect(ms).toBeLessThan(120_000);
    expect(treeState(tl.dir)).toBe(before);
    expect(execFileSync("git", ["-C", tl.dir, "status", "--porcelain"], { encoding: "utf8" })).toBe(
      "",
    );
  });

  it("leaves out author names unless asked", () => {
    expect(historyToText(r)).not.toContain("Himaya Test");
    expect(historyToText(r, { authors: true })).toContain("by Himaya Test");
  });

  it("writes the exposure report with the honest lines, kept out of git", () => {
    const path = writeExposureReport(tl.dir, r, { now: tl.days(50) });
    expect(path.endsWith(".himaya/reports/exposure-2026-10-21.md")).toBe(true);
    const text = readFileSync(path, "utf8");
    expect(text).toMatch(/Could have been, not did/);
    expect(text).toMatch(/Commit date is not deploy date/);
    expect(text).toMatch(/not legal advice: talk to a lawyer/i);
    expect(readFileSync(join(tl.dir, ".gitignore"), "utf8")).toMatch(/^\.himaya\/reports\/$/m);
    expect(
      execFileSync("git", ["-C", tl.dir, "check-ignore", "-q", path], { encoding: "utf8" }),
    ).toBe("");
  });
});

describe("read-only git", () => {
  it("only rev-list, log and show can be called", () => {
    for (const cmd of ["checkout", "stash", "reset", "commit", "ls-files", "config"])
      expect(() => historyGit(tl.dir, cmd as "log", [])).toThrow(/not allowed/);
    expect(readLog(tl.dir)).toHaveLength(5);
  });

  it("a folder without git history gets one plain sentence", async () => {
    const d = mkdtempSync(join(tmpdir(), "himaya-nogit-"));
    const { ctx, dispose } = createContext(d, { online: false });
    try {
      await expect(history(ctx.root, ctx.profile)).rejects.toThrow(NoHistory);
      await expect(history(ctx.root, ctx.profile)).rejects.toThrow(
        /^The time machine needs git history/,
      );
    } finally {
      await dispose();
    }
    expect(existsSync(join(d, ".git"))).toBe(false);
  });
});

describe("Open for N days on Fix now items", () => {
  it("shows how long the data problem's line has been in the code", async () => {
    const { scan } = await import("../../src/engine/scan.js");
    const { toTerminal } = await import("../../src/report/terminal.js");
    const s = await scan(tl.dir, { online: false });
    const item = s.ranked.fixNow.find((i) => i.checkId === "DATA-01");
    const id = item?.findings[0]?.id ?? "";
    expect(s.openFor[id]?.since).toBe("11 Sep");
    expect(toTerminal(s)).toMatch(/Open for \d+ days \(since 11 Sep\)\./);
  }, 60_000);
});
