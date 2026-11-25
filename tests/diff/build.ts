/**
 * A scripted repository for the consequence diff (ROADMAP M4e), built in a temp folder from
 * secure-store. Reviews start readable by signed-in users only, so that making them public is a
 * real change.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempFixture, type TempFixture } from "../helpers/fixture.js";

const MIG = "supabase/migrations/20260901000000_init.sql";

export type Scripted = TempFixture & { commits: Record<string, string> };

export function buildScripted(): Scripted {
  const fx = tempFixture("secure-store", { git: false });
  const g = (...args: string[]) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Himaya Test",
        "-c",
        "user.email=test@example.invalid",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { cwd: fx.dir, encoding: "utf8" },
    ).trim();
  const commit = (message: string) => {
    g("add", "-A");
    g("commit", "-q", "-m", message);
    return g("rev-parse", "HEAD");
  };
  const mig = join(fx.dir, MIG);
  writeFileSync(
    mig,
    readFileSync(mig, "utf8").replace(
      '"reviews: anyone can read" on public.reviews\n  for select to anon, authenticated using (true);',
      '"reviews: signed-in users read" on public.reviews\n  for select to authenticated using (true);',
    ),
  );
  g("init", "-q", "-b", "main");
  const commits: Record<string, string> = { base: commit("Shop") };
  const add = (name: string, sql: string, message: string) => {
    writeFileSync(join(fx.dir, `supabase/migrations/${name}.sql`), sql);
    commits[message] = commit(message);
  };
  add(
    "20261001000000_reviews",
    'create policy "anyone can read reviews" on reviews for select to anon using (true);\n',
    "reviews public",
  );
  add(
    "20261002000000_tighten",
    'drop policy "reviews: update own" on public.reviews;\n',
    "tighten reviews",
  );
  add(
    "20261003000000_orders",
    "alter table public.orders disable row level security;\n",
    "orders public",
  );
  renameSync(
    join(fx.dir, "components/CheckoutButton.tsx"),
    join(fx.dir, "components/BuyButton.tsx"),
  );
  commits["rename"] = commit("rename");
  return { ...fx, commits };
}
