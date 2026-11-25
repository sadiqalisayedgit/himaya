import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { scan, type ScanResult } from "../../src/engine/scan.js";
import { FIXTURES } from "../helpers/fixture.js";

const DATA = ["DATA-01", "DATA-02", "DATA-03", "DATA-04", "DATA-05", "DATA-06", "DATA-07"];
const of = (r: ScanResult, id: string) => r.findings.filter((f) => f.checkId === id);

function project(files: Record<string, string>): string {
  const d = mkdtempSync(join(tmpdir(), "himaya-data-"));
  for (const [p, t] of Object.entries(files)) {
    mkdirSync(dirname(join(d, p)), { recursive: true });
    writeFileSync(join(d, p), t);
  }
  return d;
}

describe("M4 database checks on vulnerable-store", () => {
  let r: ScanResult;
  beforeAll(async () => {
    r = await scan(join(FIXTURES, "vulnerable-store"), { online: false, checks: DATA });
  }, 60_000);

  it("DATA-01: orders has no row security (public, critical, personal data)", () => {
    const f = of(r, "DATA-01");
    expect(f.map((x) => x.title)).toEqual(["Anyone on the internet can read every row of orders."]);
    expect([f[0]?.severity, f[0]?.exposure, f[0]?.touches]).toEqual([
      "critical",
      "public",
      ["personal-data"],
    ]);
  });

  it("DATA-02: each planted rule, with products, categories and reviews readable by all not flagged", () => {
    const titles = of(r, "DATA-02").map((x) => [x.severity, x.title]);
    expect(titles).toEqual(
      expect.arrayContaining([
        ["critical", "Anyone can change every row of addresses."],
        ["high", "Any logged-in user can see every row of order items."],
        ["high", "A customer can move their reviews into someone else's account."],
        ["high", "Anyone can give themselves access to coupons."],
        ["medium", "Anyone can add rows to contact messages."],
      ]),
    );
    expect(titles).toHaveLength(5);
  });

  it("DATA-03: the invoices bucket, not the banners bucket", () => {
    expect(of(r, "DATA-03").map((x) => x.title)).toEqual([
      "Customers' invoices can be opened by anyone who guesses the link.",
    ]);
  });

  it("DATA-04: profiles' admin flag, credits and points", () => {
    const f = of(r, "DATA-04");
    expect(f).toHaveLength(1);
    expect(f[0]?.explanation).toMatch(/is_admin, credits, loyalty_points/);
    expect([f[0]?.severity, f[0]?.exposure]).toEqual(["critical", "authenticated"]);
  });

  it("DATA-05: get_all_orders, not the get_my_orders look-alike", () => {
    const f = of(r, "DATA-05");
    expect(f).toHaveLength(1);
    expect(f[0]?.explanation).toMatch(/get_all_orders/);
    expect([f[0]?.severity, f[0]?.exposure]).toEqual(["high", "authenticated"]);
  });

  it("DATA-06: team_notes, reported as low and likely", () => {
    const f = of(r, "DATA-06");
    expect(f.map((x) => [x.severity, x.confidence])).toEqual([["low", "likely"]]);
  });
});

describe("M4 database checks stay quiet where they should", () => {
  it("finds nothing in secure-store, clinic-app, promise-store, internal-tool or shield-store", async () => {
    for (const name of [
      "secure-store",
      "clinic-app",
      "promise-store",
      "internal-tool",
      "shield-store",
    ]) {
      const res = await scan(join(FIXTURES, name), { online: false, checks: DATA });
      expect(
        res.findings.map((f) => `${f.checkId} ${f.title}`),
        name,
      ).toEqual([]);
    }
  }, 120_000);

  it("social-app: the chat room channel, not the public live-score channel", async () => {
    const res = await scan(join(FIXTURES, "social-app"), { online: false, checks: DATA });
    expect(res.findings.map((f) => [f.checkId, f.location.file])).toEqual([
      ["DATA-07", "app/rooms/[id]/ChatRoom.tsx"],
    ]);
  });

  it("says plainly when there are no migrations, instead of guessing", async () => {
    const d = project({
      "package.json": JSON.stringify({ dependencies: { "@supabase/supabase-js": "2.0.0" } }),
    });
    try {
      const res = await scan(d, { online: false, checks: DATA });
      expect(res.findings).toEqual([]);
      expect(res.migrationNote).toMatch(/supabase db pull/);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});

describe("M4 cases no fixture plants", () => {
  it("DATA-05 flags a view over a protected table without security_invoker, and not one with it", async () => {
    const d = project({
      "package.json": JSON.stringify({ dependencies: { "@supabase/supabase-js": "2.0.0" } }),
      "supabase/migrations/1.sql": `create table public.notes (id int, user_id uuid references auth.users(id), body text);
alter table public.notes enable row level security;
create policy own on public.notes for select to authenticated using (user_id = (select auth.uid()));
create view public.all_notes as select * from public.notes;
create view public.my_notes with (security_invoker = true) as select * from public.notes;`,
    });
    try {
      const res = await scan(d, { online: false, checks: DATA });
      expect(of(res, "DATA-05").map((f) => f.explanation)).toEqual([
        expect.stringContaining("all_notes"),
      ]);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("DATA-07 flags a private channel with no rule on realtime.messages", async () => {
    const d = project({
      "package.json": JSON.stringify({
        dependencies: { "@supabase/supabase-js": "2.0.0", next: "14.2.25" },
      }),
      "supabase/migrations/1.sql":
        "create table public.x (id int);\nalter table public.x enable row level security;",
      "app/Room.tsx": `"use client";\nexport function join(supabase: any, id: string) {\n  return supabase.channel(\`room:\${id}\`, { config: { private: true } }).subscribe();\n}\n`,
    });
    try {
      const res = await scan(d, { online: false, checks: DATA });
      expect(of(res, "DATA-07").map((f) => f.explanation)).toEqual([
        expect.stringContaining("room:"),
      ]);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});
