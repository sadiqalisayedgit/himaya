/**
 * M4e: the consequence diff on a scripted repository based on secure-store, and the done gate
 * (`guard --stop`) replaying recorded Stop-hook inputs.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { consequenceDiff, type DiffResult } from "../../src/diff/run.js";
import { CLOSING, diffToJson, diffToText } from "../../src/diff/render.js";
import { stopCheck } from "../../src/guard/stop.js";
import { buildScripted, type Scripted } from "./build.js";

let s: Scripted;
const diffs: Record<string, DiffResult> = {};
const between = async (a: string, b: string) =>
  consequenceDiff(s.dir, s.commits[a] ?? "", s.commits[b] ?? "");

beforeAll(async () => {
  s = buildScripted();
  diffs.reviews = await between("base", "reviews public");
  diffs.tighten = await between("reviews public", "tighten reviews");
  diffs.orders = await between("tighten reviews", "orders public");
  diffs.rename = await between("orders public", "rename");
}, 180_000);
afterAll(() => s.cleanup());

const d = (name: string): DiffResult => {
  const r = diffs[name];
  if (!r) throw new Error(`no diff ${name}`);
  return r;
};
const lines = (r: DiffResult) => diffToText(r.changes, r.unknown).trimEnd().split("\n");

describe("M4e done-when: consequence diff", () => {
  it("a public reviews policy shows exactly one 🔓 line about visitors reading reviews", () => {
    expect(lines(d("reviews"))).toEqual([
      "🔓 Visitors who aren't logged in can now read `reviews`.",
      CLOSING,
    ]);
  });

  it("tightening a policy shows one 🔒 line", () => {
    expect(lines(d("tighten"))).toEqual([
      "🔒 Signed-in users can no longer change their own rows in `reviews`.",
      CLOSING,
    ]);
  });

  it("making orders public shows a ⚠️ line naming the broken promise", () => {
    const l = lines(d("orders"));
    expect(l.filter((x) => x.startsWith("⚠️"))).toEqual([
      "⚠️ This breaks your promise orders-private: a visitor who isn't signed in could read a user's orders.",
    ]);
    expect(l).toContain("🔓 Visitors who aren't logged in can now read `orders`.");
    expect(l[l.length - 1]).toBe(CLOSING);
  });

  it("renaming a component changes nothing", () => {
    expect(lines(d("rename"))).toEqual([CLOSING]);
  });

  it("both sides finish within the 30-second scan budget", () => {
    for (const d of Object.values(diffs)) expect(d.ms).toBeLessThan(30_000);
  });

  it("--json carries the changes, the closing line and the limits", () => {
    const j = JSON.parse(diffToJson(d("reviews").changes)) as {
      closing: string;
      limits: string[];
    };
    expect(j.closing).toBe(CLOSING);
    expect(j.limits.join(" ")).toMatch(
      /Nothing else changed" means nothing else Himaya can see changed/,
    );
  });

  it("never touches the working tree", () => {
    expect(execFileSync("git", ["-C", s.dir, "status", "--porcelain"], { encoding: "utf8" })).toBe(
      "",
    );
  });
});

describe("M4e done-when: guard --stop with recorded Stop-hook inputs", () => {
  const input = () =>
    readFileSync(join(import.meta.dirname, "stop-hook.json"), "utf8").replaceAll("${ROOT}", s.dir);
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", s.dir, ...args], { encoding: "utf8" });
  const reset = () => {
    git("checkout", "-q", "--force", s.commits.base ?? "");
    git("clean", "-q", "-fdx", "-e", ".himaya/");
  };

  it("blocks the orders change with the promise sentence, then lets the agent stop with a warning after three blocks", async () => {
    reset();
    writeFileSync(
      join(s.dir, "supabase/migrations/20261003000000_orders.sql"),
      "alter table public.orders disable row level security;\n",
    );
    for (let i = 0; i < 3; i++) {
      const r = await stopCheck(input());
      expect(r.code).toBe(2);
      expect(r.stderr).toBe(
        "You can't finish yet: this change breaks your promise orders-private: a visitor who isn't signed in could read a user's orders. Change the code so the promise holds again, then finish.\n",
      );
    }
    const fourth = await stopCheck(input());
    expect(fourth.code).toBe(0);
    const msg = (JSON.parse(fourth.stdout) as { systemMessage: string }).systemMessage;
    expect(msg).toMatch(
      /^⚠️ Himaya Guard let the agent stop after three tries, but this change still breaks a promise/,
    );
  }, 120_000);

  it("sends the reviews change back exactly once", async () => {
    reset();
    writeFileSync(
      join(s.dir, "supabase/migrations/20261001000000_reviews.sql"),
      'create policy "anyone can read reviews" on reviews for select to anon using (true);\n',
    );
    const first = await stopCheck(input());
    expect(first.code).toBe(2);
    expect(first.stderr).toMatch(/🔓 Visitors who aren't logged in can now read `reviews`\./);
    expect((await stopCheck(input())).code).toBe(0);
  }, 120_000);

  it("passes a rename", async () => {
    reset();
    renameSync(
      join(s.dir, "components/CheckoutButton.tsx"),
      join(s.dir, "components/BuyButton.tsx"),
    );
    expect(await stopCheck(input())).toEqual({ code: 0, stderr: "", stdout: "" });
  }, 120_000);

  it("fails open: bad input or a timeout exits 1, never 2", async () => {
    expect((await stopCheck("not json")).code).toBe(1);
    reset();
    writeFileSync(
      join(s.dir, "supabase/migrations/20261009000000_x.sql"),
      "alter table public.reviews disable row level security;\n",
    );
    const r = await stopCheck(input(), 1);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/took too long/);
  }, 60_000);
});
