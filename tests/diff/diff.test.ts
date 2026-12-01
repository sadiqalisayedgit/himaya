/**
 * M4e: the consequence diff on a scripted repository based on secure-store, and the done gate
 * (`guard --stop`) replaying recorded Stop-hook inputs.
 */
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { consequenceDiff, type DiffResult } from "../../src/diff/run.js";
import { CLOSING, diffToJson, diffToText } from "../../src/diff/render.js";
import { buildTimeline } from "../history/build.js";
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
      changes: { sentence: { untrusted: boolean; text: string } }[];
    };
    expect(j.closing).toBe(CLOSING);
    // Sentences name the project's tables: excerpts, marked untrusted (M12 review).
    expect(j.changes.length).toBeGreaterThan(0);
    for (const c of j.changes) expect(c.sentence.untrusted).toBe(true);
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

describe("the diff never hides a change it can't see (M4e review)", () => {
  const MIG = "supabase/migrations/";
  let t: ReturnType<typeof buildTimeline>;
  let sha: string[];
  beforeAll(() => {
    t = buildTimeline({
      base: "secure-store",
      start: "2026-01-01T10:00:00Z",
      commits: [
        { day: 0, message: "Shop", base: true },
        {
          day: 1,
          message: "More tables",
          write: {
            [`${MIG}20261101000000_more.sql`]: [
              "create table public.\"gift-notes\" (id uuid primary key default gen_random_uuid(), body text not null default 'x');",
              'alter table public."gift-notes" enable row level security;',
              "create table public.wishlist (user_id uuid not null references auth.users(id), product_id uuid not null references public.products(id), primary key (user_id, product_id));",
              "alter table public.wishlist enable row level security;",
              "",
            ].join("\n"),
          },
        },
        {
          day: 2,
          message: "Open things without naming them",
          write: {
            [`${MIG}20261102000000_open.sql`]: [
              "do $$ declare t text; begin",
              "  for t in select tablename from pg_tables where schemaname = 'public' and tablename = 'or' || 'ders' loop",
              "    execute format('create policy %I on public.%I for select to anon using (true)', 'open ' || t, t);",
              "  end loop;",
              "end $$;",
              'create policy "gifts open" on public."gift-notes" for select to anon using (true);',
              'create policy "wishes open" on public.wishlist for all to anon using (true);',
              "",
            ].join("\n"),
          },
        },
        {
          day: 3,
          message: "Revoke without naming",
          write: {
            [`${MIG}20261103000000_revoke.sql`]:
              "revoke select on all tables in schema public from anon;\n",
          },
        },
      ],
    });
    sha = execFileSync("git", ["-C", t.dir, "rev-list", "--reverse", "HEAD"], { encoding: "utf8" })
      .trim()
      .split("\n");
  }, 60_000);
  afterAll(() => t.cleanup());

  it("sees a policy made in a loop, a quoted table, and says what it couldn't check", async () => {
    const r = await consequenceDiff(t.dir, sha[1], sha[2]);
    const text = diffToText(r.changes, r.unknown);
    expect(text).toContain("🔓 Visitors who aren't logged in can now read `orders`.");
    expect(text).toContain("⚠️ This breaks your promise orders-private");
    expect(text).toContain("🔓 Visitors who aren't logged in can now read `gift-notes`.");
    expect(text).toMatch(/\? Himaya couldn't check `wishlist`/);
    expect(text).not.toContain(CLOSING);
  }, 60_000);

  it("sees a revoke that names no table", async () => {
    const r = await consequenceDiff(t.dir, sha[2], sha[3]);
    expect(diffToText(r.changes, r.unknown)).toContain(
      "🔒 Visitors who aren't logged in can no longer read `orders`.",
    );
  }, 60_000);

  it("can check profiles, whose key is the user's id", async () => {
    const { openSide, accessMap } = await import("../../src/diff/accessmap.js");
    const { snapshotAt } = await import("../../src/diff/snapshot.js");
    const snap = await snapshotAt(t.dir, sha[0] ?? "");
    const side = await openSide(snap.dir);
    try {
      const m = await accessMap(side, new Set(["profiles"]));
      expect(m.unknown).toEqual({});
      expect(m.tables.profiles?.["own:read"]).toBe(true);
      expect(m.tables.profiles?.["other:read"]).toBe(false);
    } finally {
      await side.dispose();
      snap.dispose();
    }
  }, 60_000);
});
