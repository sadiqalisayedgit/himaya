/**
 * M9: promise proofs (`fix PROMISE:<id>`, `verify PROMISE:<id>`, `promise test`) and
 * `verify --together` for fix branches made in parallel.
 */
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tempFixture, type TempFixture } from "../helpers/fixture.js";
import {
  applyAndCommit,
  expectPassed,
  fixEndToEnd,
  freshBranch,
  git,
  planAndPatch,
} from "../helpers/fixes.js";
import { defaultTreeFor, verifyFix } from "../../src/proofs/engine.js";
import { promiseSpec } from "../../src/proofs/promise.js";
import { testCodePromises } from "../../src/proofs/promise-test.js";
import { verifyTogether } from "../../src/proofs/together.js";
import { planProof } from "../../src/proofs/engine.js";
import { writeProof } from "../../src/proofs/file.js";
import { FIXTURES } from "../helpers/fixture.js";

describe("promise proofs on promise-store", () => {
  let fx: TempFixture;
  beforeAll(() => {
    fx = tempFixture("promise-store");
  });
  afterAll(() => fx.cleanup());

  it("the items-private fix passes verify PROMISE:items-private", async () => {
    const r = await fixEndToEnd(fx.dir, "PROMISE:items-private");
    expectPassed(r);
    expect(r.core.map((c) => c.name)).toEqual([
      "a signed-in customer could read another customer's order items",
    ]);
    expect(r.legit.map((l) => l.name)).toEqual(["a user can still read their own order items"]);
  }, 90_000);

  it("a fix that filters reads by owner but opens the insert path is caught", async () => {
    freshBranch(fx.dir, "PROMISE:items-private");
    const tree = await defaultTreeFor(fx.dir);
    if (!tree) throw new Error("no default branch");
    writeProof(
      fx.dir,
      "PROMISE:items-private",
      (await planProof(tree, promiseSpec("items-private"))).text,
    );
    writeFileSync(
      join(fx.dir, "supabase/migrations/20261101000000_weak.sql"),
      [
        `drop policy "order_items: read" on public.order_items;`,
        `create policy "order_items: read" on public.order_items for select to authenticated using (exists (select 1 from public.orders o where o.id = order_id and o.user_id = (select auth.uid())));`,
        `drop policy "order_items: add to own order" on public.order_items;`,
        `create policy "order_items: add" on public.order_items for insert to authenticated with check (true);`,
      ].join("\n") + "\n",
    );
    git(fx.dir, "add", "-A");
    git(fx.dir, "commit", "-qm", "weak promise fix");
    const r = await verifyFix(fx.dir, "PROMISE:items-private", promiseSpec("items-private"));
    expect(r.passed).toBe(false);
    expect(r.problems.some((p) => /held before the fix and doesn't now/.test(p))).toBe(true);
  }, 90_000);
});

describe("promise test runs code promises against the handlers", () => {
  it("fair-price is broken in vulnerable-store and kept in secure-store, and says how it was checked", async () => {
    const vulnerable = await testCodePromises(join(FIXTURES, "vulnerable-store"));
    const secure = await testCodePromises(join(FIXTURES, "secure-store"));
    expect(vulnerable.find((r) => r.id === "fair-price")).toMatchObject({
      status: "broken",
      how: "run",
    });
    expect(secure.find((r) => r.id === "fair-price")).toMatchObject({ status: "kept", how: "run" });
    expect(secure.find((r) => r.id === "no-secrets")).toMatchObject({
      status: "kept",
      how: "read",
    });
  }, 90_000);
});

describe("verify --together", () => {
  let fx: TempFixture;
  beforeAll(() => {
    fx = tempFixture("vulnerable-store");
  });
  afterAll(() => fx.cleanup());

  const branch = async (check: string, name: string, extra?: (dir: string) => void) => {
    freshBranch(fx.dir, check);
    git(fx.dir, "branch", "-m", name);
    const patch = await planAndPatch(fx.dir, check);
    applyAndCommit(fx.dir, patch, `fix ${check}`, extra);
    return git(fx.dir, "rev-parse", name);
  };
  const worktrees = () =>
    readdirSync(tmpdir()).filter((n) => n.startsWith("himaya-together-")).length;

  it("two fixes that each pass alone but together re-open the orders table are caught; nothing is left behind", async () => {
    const before = worktrees();
    const a = await branch("DATA-01", "himaya/rls");
    const b = await branch("DATA-04", "himaya/columns", (dir) =>
      writeFileSync(
        join(dir, "supabase/migrations/20260915000009_staff.sql"),
        `create policy "orders: staff read" on public.orders for select to authenticated using (true);\n`,
      ),
    );
    git(fx.dir, "checkout", "-q", "-f", "himaya/columns");
    expectPassed(
      await verifyFix(fx.dir, "DATA-04", (await import("../helpers/fixes.js")).spec("DATA-04")),
    );
    git(fx.dir, "checkout", "-q", "-f", "himaya/rls");
    expectPassed(
      await verifyFix(fx.dir, "DATA-01", (await import("../helpers/fixes.js")).spec("DATA-01")),
    );

    const r = await verifyTogether(fx.dir, ["himaya/rls", "himaya/columns"]);
    expect(r.passed).toBe(false);
    expect(r.problems.some((p) => /Together, DATA-01 no longer passes/.test(p))).toBe(true);
    expect(r.proofs.find((p) => p.key === "DATA-04")?.outcome?.passed).toBe(true);
    // The user's branches didn't move, and the temporary copy is gone.
    expect(git(fx.dir, "rev-parse", "himaya/rls")).toBe(a);
    expect(git(fx.dir, "rev-parse", "himaya/columns")).toBe(b);
    expect(git(fx.dir, "worktree", "list").split("\n")).toHaveLength(1);
    expect(worktrees()).toBe(before);
  }, 180_000);

  it("two fixes that work together pass together; one more commit that widens access fails", async () => {
    await branch("DATA-01", "himaya/rls-2");
    await branch("DATA-05", "himaya/definer");
    const r = await verifyTogether(fx.dir, ["himaya/rls-2", "himaya/definer"]);
    expect(r.problems).toEqual([]);
    expect(r.passed).toBe(true);
    expect(r.proofs.map((p) => p.key)).toEqual(["DATA-01", "DATA-05"]);
    expect(existsSync(join(fx.dir, ".himaya"))).toBe(true);

    // The same pair, with one more commit that opens a table no proof covers: every listed proof
    // still passes, and the merge fails on what the scan and the consequence diff see.
    git(fx.dir, "checkout", "-q", "-f", "himaya/definer");
    writeFileSync(
      join(fx.dir, "supabase/migrations/20260915000009_open.sql"),
      `create policy "reviews: anyone edits" on public.reviews for update to anon using (true);\n`,
    );
    git(fx.dir, "add", "-A");
    git(fx.dir, "commit", "-qm", "open reviews");
    const wider = await verifyTogether(fx.dir, ["himaya/rls-2", "himaya/definer"]);
    expect(wider.proofs.every((p) => p.outcome?.passed === true)).toBe(true);
    expect(wider.passed).toBe(false);
    expect(wider.problems.some((p) => /widen access|Fix now problem/.test(p))).toBe(true);
  }, 180_000);
});
