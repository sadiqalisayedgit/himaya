import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { scan } from "../../src/engine/scan.js";
import type { Finding } from "../../src/engine/finding.js";

const PKG = JSON.stringify({
  dependencies: { "@supabase/supabase-js": "2.45.0", next: "14.2.25" },
});
const profile = (yaml: string) => `# App\n\n\`\`\`yaml\n${yaml}\n\`\`\`\n`;

async function run(
  sql: string | string[],
  opts: { yaml?: string; files?: Record<string, string>; checks?: string[] } = {},
): Promise<Finding[]> {
  const d = mkdtempSync(join(tmpdir(), "himaya-guard-"));
  const write = (p: string, t: string) => {
    mkdirSync(dirname(join(d, p)), { recursive: true });
    writeFileSync(join(d, p), t);
  };
  try {
    write("package.json", PKG);
    (Array.isArray(sql) ? sql : [sql]).forEach((s, i) =>
      write(`supabase/migrations/${i + 1}_m.sql`, s),
    );
    if (opts.yaml) write("himaya.md", profile(opts.yaml));
    for (const [p, t] of Object.entries(opts.files ?? {})) write(p, t);
    const r = await scan(d, {
      online: false,
      checks: opts.checks ?? [
        "DATA-01",
        "DATA-02",
        "DATA-03",
        "DATA-04",
        "DATA-05",
        "DATA-06",
        "DATA-07",
      ],
    });
    return r.findings;
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
}
const ids = (f: Finding[]) => f.map((x) => x.checkId);
const T =
  "create table public.notes (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id), body text, status text);\nalter table public.notes enable row level security;\n";
const SENS = "sensitive_tables: [notes]";

describe.concurrent("DATA-01 guards", () => {
  it("is low for a listed public table with no user columns, and points at a later disable", async () => {
    const f = await run(
      [
        "create table public.cats (id int primary key, title text);",
        "alter table public.cats disable row level security;",
      ],
      { yaml: "public_tables: [cats]" },
    );
    expect(f.map((x) => [x.checkId, x.severity, x.location.file])).toEqual([
      ["DATA-01", "low", "supabase/migrations/2_m.sql"],
    ]);
  });

  it("is low when the table's API privileges are revoked", async () => {
    const f = await run(
      "create table public.secret_stuff (id int primary key, user_id uuid);\nrevoke all on public.secret_stuff from anon, authenticated;",
    );
    expect(f.map((x) => [x.severity, x.exposure])).toEqual([["low", "internal"]]);
  });
});

describe.concurrent("DATA-02 guards", () => {
  it("ignores restrictive policies", async () => {
    expect(
      await run(
        `${T}create policy own on public.notes for select to authenticated using (user_id = auth.uid());\ncreate policy r as restrictive on public.notes for select to authenticated using (true);`,
        { yaml: SENS },
      ),
    ).toEqual([]);
  });

  it("rule 2: no role named; medium and signed-in only when the rule pins the owner", async () => {
    const open = await run(
      `${T}create policy s on public.notes for select using (status = 'open');`,
      { yaml: SENS },
    );
    expect(open.map((x) => [x.title, x.exposure])).toEqual([
      ["A rule on notes also applies to visitors who aren't logged in.", "public"],
    ]);
    const pinned = await run(
      `${T}create policy s on public.notes for select using (auth.uid() = user_id);`,
      { yaml: SENS },
    );
    expect(pinned.map((x) => [x.severity, x.exposure])).toEqual([["medium", "authenticated"]]);
  });

  it("rule 3: login-only rules, with or without a role named; not on shared tables", async () => {
    const named = await run(
      `${T}create policy s on public.notes for select to authenticated using (auth.uid() is not null);`,
      { yaml: SENS },
    );
    expect(named.map((x) => x.title)).toEqual(["Any logged-in customer can see every notes row."]);
    const unnamed = await run(
      `${T}create policy s on public.notes for all using (auth.role() = 'authenticated');`,
      { yaml: SENS },
    );
    expect(unnamed.map((x) => [x.title, x.exposure])).toEqual([
      ["Any logged-in customer can see and change every notes row.", "authenticated"],
    ]);
    expect(
      await run(`${T}create policy s on public.notes for select to authenticated using (true);`, {
        yaml: `${SENS}\nshared_tables: [notes]`,
      }),
    ).toEqual([]);
  });

  it("rule 4: the safe form without WITH CHECK is silent; an OR in the check or ALL with check (true) is not", async () => {
    expect(
      await run(
        `${T}create policy u on public.notes for update to authenticated using (user_id = auth.uid());`,
        { yaml: SENS },
      ),
    ).toEqual([]);
    const or = await run(
      `${T}create policy u on public.notes for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid() or true);`,
      { yaml: SENS },
    );
    expect(or.map((x) => x.title)).toEqual([
      "A customer can move their notes into someone else's account.",
    ]);
    const all = await run(
      `${T}create policy u on public.notes for all to authenticated using (user_id = auth.uid()) with check (true);`,
      { yaml: SENS },
    );
    expect(all.map((x) => x.title)).toEqual([
      "A customer can move their notes into someone else's account.",
    ]);
  });

  it("rule 1 on inserts says 'add rows', and isn't raised to critical", async () => {
    const f = await run(`${T}create policy i on public.notes for insert with check (true);`, {
      yaml: SENS,
    });
    expect(f.map((x) => [x.title, x.severity])).toEqual([
      ["Anyone can add rows to notes.", "high"],
    ]);
  });
});

describe.concurrent("DATA-03, DATA-04, DATA-05 guards", () => {
  it("DATA-03: a public bucket that code fills with per-user uploads; avatar buckets are fine", async () => {
    const f = await run(
      "insert into storage.buckets (id, name, public) values ('files', 'files', true), ('avatars', 'avatars', true);",
      {
        files: {
          "app/Up.tsx": `"use client";\nexport async function up(supabase: any, user: any, file: any) {\n  return supabase.storage.from("files").upload(\`\${user.id}/x.pdf\`, file);\n}\n`,
        },
      },
    );
    expect(f.map((x) => x.subject)).toEqual(["files"]);
  });

  it("DATA-04: column grants and guard triggers protect; a column named only in a comment doesn't", async () => {
    const base =
      "create table public.profiles (id uuid primary key references auth.users(id), name text, tier text not null default 'free', balance int not null default 0);\nalter table public.profiles enable row level security;\ncreate policy u on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());\n";
    expect(
      await run(
        `${base}revoke update on public.profiles from authenticated;\ngrant update (name) on public.profiles to authenticated;`,
      ),
    ).toEqual([]);
    const guard = `create function public.guard() returns trigger language plpgsql as $$ begin if new.tier is distinct from old.tier or new.balance is distinct from old.balance then raise exception 'no'; end if; return new; end $$;\ncreate trigger g before insert or update on public.profiles for each row execute function public.guard();`;
    expect(await run(`${base}${guard}`)).toEqual([]);
    const comment = `create function public.guard() returns trigger language plpgsql as $$ begin -- protects tier and balance\n return new; end $$;\ncreate trigger g before update on public.profiles for each row execute function public.guard();`;
    expect(ids(await run(`${base}${comment}`))).toEqual(["DATA-04"]);
  });

  it("DATA-05: critical when visitors can call a definer function or read a view over a sensitive table", async () => {
    const fn = await run(
      `${T}create function public.all_notes() returns setof public.notes language sql security definer as $$ select * from public.notes $$;`,
      { yaml: SENS },
    );
    expect(fn.map((x) => [x.checkId, x.severity, x.exposure])).toEqual([
      ["DATA-05", "critical", "public"],
    ]);
    const view = await run(`${T}create view public.notes_view as select * from public.notes;`, {
      yaml: SENS,
    });
    expect(view.map((x) => [x.checkId, x.severity])).toEqual([["DATA-05", "critical"]]);
  });
});

describe.concurrent("DATA-06 and DATA-07 guards", () => {
  const TEAM =
    "create table public.members (team_id uuid, user_id uuid references auth.users(id), primary key (team_id, user_id));\nalter table public.members enable row level security;\ncreate table public.docs (id uuid primary key default gen_random_uuid(), team_id uuid not null, title text);\nalter table public.docs enable row level security;\n";
  const SEARCH = {
    "app/api/s/route.ts": `export async function GET(req: Request) {\n  const supabase: any = null;\n  return supabase.from("docs").select("id").ilike("title", new URL(req.url).searchParams.get("q") + "%");\n}\n`,
  };
  const correlated =
    "create policy m on public.docs for select to authenticated using (exists (select 1 from public.members m where m.team_id = docs.team_id and m.user_id = auth.uid()));";

  it("DATA-06: silent with no search, with a leading index, or with a direct comparison", async () => {
    expect(
      ids(
        await run(`${TEAM}${correlated}`, { files: SEARCH, yaml: "multi_tenant_tables: [docs]" }),
      ),
    ).toEqual(["DATA-06"]);
    expect(await run(`${TEAM}${correlated}`, { yaml: "multi_tenant_tables: [docs]" })).toEqual([]);
    expect(
      await run(`${TEAM}${correlated}\ncreate index on public.docs (team_id, title);`, {
        files: SEARCH,
        yaml: "multi_tenant_tables: [docs]",
      }),
    ).toEqual([]);
    expect(
      await run(
        `${TEAM}create policy m on public.docs for select to authenticated using (team_id in (select m.team_id from public.members m where m.user_id = auth.uid()));`,
        { files: SEARCH, yaml: "multi_tenant_tables: [docs]" },
      ),
    ).toEqual([]);
  });

  const ROOM = {
    "app/Room.tsx": `"use client";\nexport function join(supabase: any, id: string) {\n  return supabase.channel(\`room:\${id}\`, { config: { private: true } }).subscribe();\n}\n`,
  };

  it("DATA-07: silent with a membership rule; flagged when anyone signed in can send", async () => {
    const membership =
      "create policy r on realtime.messages for select to authenticated using (exists (select 1 from public.members m where m.user_id = auth.uid() and realtime.topic() = 'room:' || m.team_id::text));\ncreate policy w on realtime.messages for insert to authenticated with check (exists (select 1 from public.members m where m.user_id = auth.uid() and realtime.topic() = 'room:' || m.team_id::text));";
    expect(await run(`${TEAM}${membership}`, { files: ROOM })).toEqual([]);
    const openSend =
      "create policy r on realtime.messages for select to authenticated using (exists (select 1 from public.members m where m.user_id = auth.uid()));\ncreate policy w on realtime.messages for insert to authenticated with check (true);";
    expect(ids(await run(`${TEAM}${openSend}`, { files: ROOM }))).toContain("DATA-07");
  });

  it("DATA-07: a trigger on a sensitive table broadcasting to an unguarded channel", async () => {
    const trig = `${T}create function public.notify_notes() returns trigger language plpgsql as $$ begin perform realtime.broadcast_changes('notes', TG_OP, TG_OP, TG_TABLE_NAME, TG_TABLE_SCHEMA, NEW, OLD); return null; end $$;\ncreate trigger n after insert on public.notes for each row execute function public.notify_notes();\ncreate policy own on public.notes for select to authenticated using (user_id = auth.uid());`;
    expect(
      (await run(trig, { yaml: SENS }))
        .filter((x) => x.checkId === "DATA-07")
        .map((x) => x.subject),
    ).toEqual(["notes"]);
  });
});
