/**
 * M4e: the done gate (`guard --stop`) replaying recorded Stop-hook inputs on a scripted
 * repository based on secure-store. Its own file so it runs beside the diff tests.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { scratchDir } from "../helpers/fixture.js";
import { statePath, stopCheck } from "../../src/guard/stop.js";
import { buildScripted, type Scripted } from "./build.js";

/** The gate fails open after 30 s; on a busy test machine a diff can take longer. */
const SLOW_MACHINE_MS = 180_000;

let s: Scripted;
beforeAll(() => {
  s = buildScripted();
}, 60_000);
afterAll(() => s.cleanup());

describe("M4e done-when: guard --stop with recorded Stop-hook inputs", () => {
  const input = () =>
    readFileSync(join(import.meta.dirname, "stop-hook.json"), "utf8").replaceAll("${ROOT}", s.dir);
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", s.dir, ...args], { encoding: "utf8" });
  const reset = () => {
    git("checkout", "-q", "--force", s.commits.base ?? "");
    git("clean", "-q", "-fdx");
    rmSync(statePath(s.dir), { force: true });
  };

  it("blocks the orders change with the promise sentence, then lets the agent stop with a warning after three blocks", async () => {
    reset();
    writeFileSync(
      join(s.dir, "supabase/migrations/20261003000000_orders.sql"),
      "alter table public.orders disable row level security;\n",
    );
    for (let i = 0; i < 3; i++) {
      const r = await stopCheck(input(), SLOW_MACHINE_MS);
      expect(r.code).toBe(2);
      expect(r.stderr).toBe(
        "You can't finish yet: this change breaks your promise orders-private: a visitor who isn't signed in could read a user's orders. Change the code so the promise holds again, then finish.\n",
      );
    }
    const fourth = await stopCheck(input(), SLOW_MACHINE_MS);
    expect(fourth.code).toBe(0);
    const msg = (JSON.parse(fourth.stdout) as { systemMessage: string }).systemMessage;
    expect(msg).toMatch(
      /^⚠️ Himaya Guard let the agent stop after three tries, but this change still breaks a promise/,
    );
  }, 400_000);

  it("sends the reviews change back exactly once", async () => {
    reset();
    writeFileSync(
      join(s.dir, "supabase/migrations/20261001000000_reviews.sql"),
      'create policy "anyone can read reviews" on reviews for select to anon using (true);\n',
    );
    const first = await stopCheck(input(), SLOW_MACHINE_MS);
    expect(first.code).toBe(2);
    expect(first.stderr).toMatch(/🔓 Visitors who aren't logged in can now read `reviews`\./);
    expect((await stopCheck(input(), SLOW_MACHINE_MS)).code).toBe(0);
  }, 400_000);

  it("passes a rename", async () => {
    reset();
    renameSync(
      join(s.dir, "components/CheckoutButton.tsx"),
      join(s.dir, "components/BuyButton.tsx"),
    );
    expect(await stopCheck(input(), SLOW_MACHINE_MS)).toEqual({ code: 0, stderr: "", stdout: "" });
  }, 400_000);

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

describe("the done gate can't be stepped around (M4e review)", () => {
  const input = (session: string) =>
    readFileSync(join(import.meta.dirname, "stop-hook.json"), "utf8")
      .replaceAll("${ROOT}", s.dir)
      .replace("himaya-test-session", session);
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-C", s.dir, ...args],
      {
        encoding: "utf8",
      },
    );

  it("committing the change before stopping doesn't get past it", async () => {
    git("checkout", "-q", "--force", s.commits.base ?? "");
    git("clean", "-q", "-fdx");
    rmSync(statePath(s.dir), { force: true });
    expect((await stopCheck(input("commit-session"), SLOW_MACHINE_MS)).code).toBe(0);
    writeFileSync(
      join(s.dir, "supabase/migrations/20261003000000_orders.sql"),
      "alter table public.orders disable row level security;\n",
    );
    git("add", "-A");
    git("commit", "-q", "-m", "sneaky");
    const r = await stopCheck(input("commit-session"), SLOW_MACHINE_MS);
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/breaks your promise orders-private/);
  }, 400_000);

  it("a project with no commits gets one visible message, not silence", async () => {
    const d = scratchDir("himaya-nogit-");
    const raw = JSON.stringify({ session_id: "s1", cwd: d, hook_event_name: "Stop" });
    const first = await stopCheck(raw);
    expect(first.code).toBe(0);
    expect(first.stdout).toMatch(/needs at least one git commit/);
    expect((await stopCheck(raw)).stdout).toBe("");
    rmSync(statePath(d), { force: true });
  });

  it("keeps its memory outside the project", () => {
    expect(statePath(s.dir).startsWith(s.dir)).toBe(false);
  });
});
