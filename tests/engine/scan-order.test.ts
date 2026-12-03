/**
 * Scan order under the time limit (docs/DECISIONS.md, Dec 2026): repository facts (keys, versions,
 * configs) run first and the time limit never skips them, so a slow database load can never drop
 * the key check. Database checks come next, then the rest.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  checkPriority,
  createContext,
  isFactCheck,
  scan,
  timeLimitApplies,
} from "../../src/engine/scan.js";
import type { Transport } from "../../src/net/registry.js";
import { tempFixture } from "../helpers/fixture.js";
import { PACKS } from "../../src/packs/index.js";

// Obviously fake, assembled at run time so no key-shaped string sits in this file.
const KEY = ["sk_live_", "HimayaOrderTest", "7Qm2Zp9Lx4Vb8Nc3Wd6"].join("");

const MIGRATION = `create table public.orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id),
  total integer not null default 0
);
alter table public.orders enable row level security;
create policy "orders: everyone reads" on public.orders for select to anon using (true);
-- A slow migration: the database takes 3 seconds to load, much longer than the limits below.
select pg_sleep(3);
`;

function project(): { dir: string; done: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "himaya-order-"));
  const files: Record<string, string> = {
    "package.json": JSON.stringify({
      name: "t",
      dependencies: { react: "18.3.1", "@supabase/supabase-js": "2.50.0" },
      devDependencies: { vite: "5.4.1" },
    }),
    "vite.config.ts": "export default {};\n",
    "supabase/migrations/20260101000000_orders.sql": MIGRATION,
    "supabase/functions/pay/index.ts": `const stripeKey = "${KEY}";\nexport default stripeKey;\n`,
    "src/App.tsx": "export const App = () => null;\n",
  };
  for (const [p, t] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), t);
  }
  return { dir, done: () => rmSync(dir, { recursive: true, force: true }) };
}

const skippedIds = (notes: readonly { kind: string; message: string }[]) =>
  notes
    .filter((n) => n.kind === "time-limit")
    .map((n) => /; ([A-Z]+-\d+) was skipped/.exec(n.message)?.[1] ?? "?");

describe("repository facts run first and the time limit never drops them", () => {
  it("fact checks read only files: never the code model or the database", async () => {
    const vite = project();
    const next = tempFixture("vulnerable-store");
    try {
      for (const dir of [vite.dir, next.dir]) {
        const { ctx, dispose } = createContext(dir, { online: false });
        try {
          // Counted, not thrown: a check that caught the error would otherwise hide the call.
          const asked = { code: 0, schema: 0 };
          const counted = {
            ...ctx,
            code: () => {
              asked.code++;
              return ctx.code();
            },
            schema: () => {
              asked.schema++;
              return ctx.schema();
            },
          };
          const facts = PACKS.flatMap((pk) => pk.checks).filter((c) => isFactCheck(c.id));
          expect(new Set(facts.map((c) => c.id)).size).toBeGreaterThanOrEqual(10);
          for (const c of facts) await c.run(counted);
          expect(asked).toEqual({ code: 0, schema: 0 });
        } finally {
          await dispose();
        }
      }
    } finally {
      vite.done();
      next.cleanup();
    }
  }, 60_000);

  it("a slow database load can't drop the key check: it runs, and finds the key", async () => {
    const p = project();
    try {
      for (const timeLimitMs of [0, 500]) {
        const r = await scan(p.dir, { online: false, timeLimitMs });
        expect(r.checksRun[0]).toBe("SEC-02");
        expect(r.findings.some((f) => f.checkId === "SEC-02")).toBe(true);
        const skipped = skippedIds(r.notes);
        // The scan really was cut short, and only non-fact checks were dropped.
        expect(skipped.length).toBeGreaterThan(0);
        expect(skipped.filter((id) => isFactCheck(id))).toEqual([]);
        // The key never leaves the engine unmasked.
        expect(JSON.stringify(r)).not.toContain(KEY);
      }
    } finally {
      p.done();
    }
  }, 60_000);

  it("with --online, a slow registry can't push the database checks out", async () => {
    const p = project();
    // Every registry call takes 2 seconds: run first, DEPS-02 and DEPS-04 would use the limit up.
    const transport: Transport = () =>
      new Promise((r) => setTimeout(() => r({ status: 404, body: "{}" }), 2_000));
    try {
      const r = await scan(p.dir, { online: true, transport, timeLimitMs: 1_000 });
      expect(r.checksRun[0]).toBe("SEC-02");
      expect(r.checksRun).toContain("DATA-01");
      for (const id of ["DEPS-02", "DEPS-04"]) {
        const at = r.checksRun.indexOf(id);
        if (at !== -1) expect(at).toBeGreaterThan(r.checksRun.indexOf("DATA-01"));
      }
    } finally {
      p.done();
    }
  }, 60_000);

  it("only the registry calls of --online keep the limit, and then run after the database", () => {
    expect(timeLimitApplies("SEC-02", false)).toBe(false);
    expect(timeLimitApplies("SEC-02", true)).toBe(false);
    expect(timeLimitApplies("DEPS-02", false)).toBe(false);
    expect(timeLimitApplies("DEPS-02", true)).toBe(true);
    expect(timeLimitApplies("DEPS-04", true)).toBe(true);
    expect(timeLimitApplies("DATA-01", false)).toBe(true);
    expect(checkPriority("DEPS-04", false)).toBeLessThan(checkPriority("DATA-01", false));
    expect(checkPriority("DEPS-04", true)).toBeGreaterThan(checkPriority("DATA-07", true));
    expect(checkPriority("DEPS-02", true)).toBeGreaterThan(checkPriority("DATA-07", true));
  });
});
