import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createContext } from "../../src/engine/scan.js";
import {
  history,
  NoHistory,
  readLog,
  type HistoryResult,
  type Window,
} from "../../src/history/replay.js";
import { historyGit } from "../../src/history/git.js";
import { historyToJson, historyToText, writeExposureReport } from "../../src/history/report.js";
import { buildTimeline, FAKE_STRIPE_KEY, type Step } from "./build.js";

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

  it("replays only commits that changed files Himaya checks", () => {
    expect(r.commitsInRange).toBe(5);
    expect(r.relevantCommits).toBe(4);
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

const RLS_OFF = "alter table public.orders disable row level security;\n";
const RLS_ON = "alter table public.orders enable row level security;\n";
const code = (n: number) => ({ [`lib/note-${n}.ts`]: `export const n${n} = ${n};\n` });

describe("windows that closed, and reopened (M4d review)", () => {
  async function run(
    steps: Step[],
    opts: { maxEvaluations?: number; now: number },
    base = "promise-store",
  ) {
    const t = buildTimeline({
      base,
      start: "2026-01-01T10:00:00Z",
      commits: steps,
    });
    try {
      const { ctx, dispose } = createContext(t.dir, { online: false });
      try {
        return await history(ctx.root, ctx.profile, {
          now: t.days(opts.now),
          ...(opts.maxEvaluations ? { maxEvaluations: opts.maxEvaluations } : {}),
        });
      } finally {
        await dispose();
      }
    } finally {
      t.cleanup();
    }
  }
  const steps: Step[] = [
    { day: 0, message: "Shop", base: true },
    {
      day: 10,
      message: "Open orders",
      write: { "supabase/migrations/20261111000000_a.sql": RLS_OFF },
    },
    { day: 12, message: "Notes 1", write: code(1) },
    {
      day: 20,
      message: "Close orders",
      write: { "supabase/migrations/20261121000000_b.sql": RLS_ON },
    },
    { day: 30, message: "Notes 2", write: code(2) },
    {
      day: 60,
      message: "Reopen orders",
      write: { "supabase/migrations/20261201000000_c.sql": RLS_OFF },
    },
  ];

  it("reports a hole that was fixed, and the reopening as a separate window", async () => {
    const h = await run(steps, { now: 90 });
    const orders = (ws: Window[]) => ws.filter((w) => w.problem.checkId === "DATA-01");
    expect(orders(h.closed).map((w) => [w.start?.subject, w.end?.subject, w.days])).toEqual([
      ["Open orders", "Close orders", 10],
    ]);
    expect(orders(h.open).map((w) => [w.start?.subject, w.days])).toEqual([["Reopen orders", 30]]);
  }, 120_000);

  it("with fewer replays allowed, samples and bisects, and says what it can miss", async () => {
    const h = await run(steps, { now: 90, maxEvaluations: 4 });
    expect(h.evaluated).toBeLessThan(h.relevantCommits);
    // Bisection finds the first opening exactly; the close and reopen fall between two samples.
    const open = h.open.filter((w) => w.problem.checkId === "DATA-01");
    expect(open.map((w) => w.start?.subject)).toEqual(["Open orders"]);
    expect(h.limits.join(" ")).toMatch(
      /replayed \d+ of them and bisected the rest, so a problem that opened and closed between two of those commits can be missed/,
    );
  }, 120_000);

  it("a secret moved to another file counts as removed only when it leaves the last one", async () => {
    const key = (p: string) => ({ [p]: `export const k = "${FAKE_STRIPE_KEY}";\n` });
    const h = await run(
      [
        { day: 0, message: "Shop", base: true },
        { day: 10, message: "Add key", write: key("lib/a.ts") },
        { day: 15, message: "Move key", write: key("lib/b.ts"), delete: ["lib/a.ts"] },
        { day: 30, message: "Drop key", delete: ["lib/b.ts"] },
      ],
      { now: 40 },
      "plain-node-api",
    );
    expect(h.secrets.map((x) => [x.committed?.subject, x.removed.subject])).toEqual([
      ["Add key", "Drop key"],
    ]);
  }, 120_000);
});

describe("Open for N days uses the line's latest change", () => {
  it("an edit in place dates from the edit, not from when the line first existed", async () => {
    const steps: Step[] = [
      { day: 0, message: "Shop", base: true },
      {
        day: 5,
        message: "Lock orders",
        write: { "supabase/migrations/20261106000000_a.sql": RLS_ON },
      },
      {
        day: 30,
        message: "Unlock orders",
        write: { "supabase/migrations/20261106000000_a.sql": RLS_OFF },
      },
    ];
    const t = buildTimeline({
      base: "promise-store",
      start: "2026-01-01T10:00:00Z",
      commits: steps,
    });
    try {
      const { openSince } = await import("../../src/history/since.js");
      const o = openSince(t.dir, "supabase/migrations/20261106000000_a.sql", 1, t.days(40));
      expect(o).toEqual({ since: "31 Jan", days: 10 });
      appendFileSync(join(t.dir, "supabase/migrations/20261106000000_a.sql"), "-- local edit\n");
      expect(
        openSince(t.dir, "supabase/migrations/20261106000000_a.sql", 1, t.days(40)),
      ).toBeNull();
    } finally {
      t.cleanup();
    }
  });
});

describe("reports never leave the project or reach git", () => {
  it("init adds .himaya/reports/ to .gitignore", async () => {
    const { initGuard } = await import("../../src/cli/init.js");
    const { parseArgs } = await import("../../src/cli/args.js");
    const d = mkdtempSync(join(tmpdir(), "himaya-init-"));
    const write = process.stdout.write.bind(process.stdout);
    process.stdout.write = () => true;
    try {
      await initGuard(parseArgs(["--guard", d, "--yes"]));
    } finally {
      process.stdout.write = write;
    }
    expect(readFileSync(join(d, ".gitignore"), "utf8")).toMatch(/^\.himaya\/reports\/$/m);
  });

  it("refuses to write through a linked .himaya folder", () => {
    const d = mkdtempSync(join(tmpdir(), "himaya-rep-"));
    const outside = mkdtempSync(join(tmpdir(), "himaya-outside-"));
    symlinkSync(outside, join(d, ".himaya"));
    expect(() => writeExposureReport(d, r, { now: tl.days(50) })).toThrow(/goes through a link/);
    expect(readdirSync(outside)).toEqual([]);
  });

  it("--since after the newest commit reads nothing", async () => {
    const { ctx, dispose } = createContext(tl.dir, { online: false });
    try {
      await expect(history(ctx.root, ctx.profile, { since: tl.days(400) })).rejects.toThrow(
        /no commits since/,
      );
    } finally {
      await dispose();
    }
  });
});
