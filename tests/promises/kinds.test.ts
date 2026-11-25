/**
 * Promise kinds the fixtures don't cover (tenant-isolation, public-read-admin-write,
 * role-only-column with roles and a function, own-files broken, subscribers-only without an
 * "expired" value), each kept and broken, plus the cases the M4a independent review showed could
 * read as Kept while broken.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { scan, type ScanResult } from "../../src/engine/scan.js";
import { tempFixture } from "../helpers/fixture.js";

const PKG = JSON.stringify({ dependencies: { "@supabase/supabase-js": "2.45.0" } });

const BASE = `
create table public.teams (id uuid primary key default gen_random_uuid(), name text not null default 't');
create table public.team_members (
  user_id uuid not null references auth.users(id),
  team_id uuid not null references public.teams(id),
  primary key (user_id, team_id)
);
alter table public.team_members enable row level security;
create policy "members read own" on public.team_members for select to authenticated
  using (user_id = (select auth.uid()));
create table public.projects (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id),
  title text not null default 'p'
);
alter table public.projects enable row level security;

create table public.products (id uuid primary key default gen_random_uuid(), name text not null default 'x');
alter table public.products enable row level security;
create policy "products: anyone reads" on public.products for select using (true);

create table public.articles (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references auth.users(id),
  title text not null default 't',
  published boolean not null default false
);
alter table public.articles enable row level security;
create policy "articles: authors read" on public.articles for select to authenticated
  using (author_id = (select auth.uid()));
create policy "articles: authors edit" on public.articles for update to authenticated
  using (author_id = (select auth.uid())) with check (author_id = (select auth.uid()));
revoke update on public.articles from anon, authenticated;
grant update (title) on public.articles to authenticated;

create table public.subscriptions (
  user_id uuid not null references auth.users(id),
  creator_id uuid not null references auth.users(id),
  status text not null,
  primary key (user_id, creator_id)
);
alter table public.subscriptions enable row level security;
create policy "subs: own" on public.subscriptions for select to authenticated
  using (user_id = (select auth.uid()));
create table public.posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references auth.users(id),
  body text not null default 'b'
);
alter table public.posts enable row level security;

insert into storage.buckets (id, name, public) values ('docs', 'docs', false);
`;

const KEPT = `
create policy "projects: team" on public.projects for all to authenticated
  using (team_id in (select team_id from public.team_members where user_id = (select auth.uid())))
  with check (team_id in (select team_id from public.team_members where user_id = (select auth.uid())));
create policy "posts: subscribers" on public.posts for select to authenticated
  using (author_id = (select auth.uid()) or exists (
    select 1 from public.subscriptions s
    where s.user_id = (select auth.uid()) and s.creator_id = posts.author_id and s.status = 'active'));
create policy "docs: own folder" on storage.objects for select to authenticated
  using (bucket_id = 'docs' and (storage.foldername(name))[1] = (select auth.uid())::text);
`;

const BROKEN = `
create policy "projects: team" on public.projects for all to authenticated
  using (team_id in (select team_id from public.team_members where user_id = (select auth.uid())))
  with check (team_id in (select team_id from public.team_members where user_id = (select auth.uid())));
create policy "projects: everyone reads" on public.projects for select to authenticated using (true);
create policy "products: users edit" on public.products for update to authenticated using (true);
create function public.publish(p_id uuid) returns void language sql security definer
  set search_path = '' as $$ update public.articles set published = true where id = p_id $$;
create policy "posts: signed in" on public.posts for select to authenticated using (true);
create policy "docs: signed in" on storage.objects for select to authenticated
  using (bucket_id = 'docs');
`;

const PROFILE = `# Kinds test

\`\`\`yaml
roles: [member, editor]
role_membership:
  editor: { app_metadata: { role: editor } }
promises:
  - id: teams-apart
    kind: tenant-isolation
    table: projects
    tenant: team_id
    members: team_members(user_id, team_id)
  - id: catalog-admin
    kind: public-read-admin-write
    table: products
  - id: editors-publish
    kind: role-only-column
    column: articles.published
    roles: [editor]
  - id: premium
    kind: subscribers-only
    table: posts
    owner: author_id
    entitlement: subscriptions(user_id, creator_id)
    status: { column: status, active: active }
  - id: docs-private
    kind: own-files
    bucket: docs
\`\`\`
`;

function project(sql: string, profile = PROFILE): string {
  const d = mkdtempSync(join(tmpdir(), "himaya-kinds-"));
  const write = (p: string, t: string) => {
    mkdirSync(dirname(join(d, p)), { recursive: true });
    writeFileSync(join(d, p), t);
  };
  write("package.json", PKG);
  write("supabase/migrations/1_base.sql", BASE + sql);
  write("himaya.md", profile);
  return d;
}

const status = (r: ScanResult) =>
  Object.fromEntries(r.promises.map((p) => [p.id, [p.status, p.firstFailure ?? p.reason ?? ""]]));

describe("kinds the fixtures don't cover", () => {
  let kept: ScanResult;
  let broken: ScanResult;
  beforeAll(async () => {
    const k = project(KEPT);
    const b = project(BROKEN);
    try {
      kept = await scan(k, { online: false });
      broken = await scan(b, { online: false });
    } finally {
      rmSync(k, { recursive: true, force: true });
      rmSync(b, { recursive: true, force: true });
    }
  }, 90_000);

  it("all kept when the rules hold", () => {
    expect(kept.profileErrors).toEqual([]);
    const s = status(kept);
    for (const id of ["teams-apart", "catalog-admin", "editors-publish", "premium", "docs-private"])
      expect(s[id], id).toEqual(["kept", ""]);
  });

  it("each broken with a plain first failing case", () => {
    expect(status(broken)).toEqual({
      "teams-apart": ["broken", "a member of another team could read a team's projects"],
      "catalog-admin": ["broken", "a signed-in user who isn't an admin could change products"],
      "editors-publish": [
        "broken",
        "a user could change articles.published through the publish function",
      ],
      premium: ["broken", "a signed-in user who never subscribed could read premium posts"],
      "docs-private": [
        "broken",
        "a signed-in user could open or list another user's files in docs",
      ],
    });
  });

  it("no expired case is invented when the promise names no expired state", () => {
    const p = kept.promises.find((x) => x.id === "premium");
    expect(p?.status).toBe("kept");
  });

  it("legitimate use that fails is Can't check, never Kept", async () => {
    // No policy at all on projects: nobody, not even team members, can read them.
    const d = project("");
    try {
      const r = await scan(d, { online: false });
      const p = r.promises.find((x) => x.id === "teams-apart");
      expect(p?.status).toBe("cant-check");
      expect(p?.reason).toMatch(/^A team member couldn't read their team's projects/);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, 60_000);

  it("unknown names are invalid, counted in the summary line, and never checked", async () => {
    const d = project(
      KEPT,
      PROFILE.replace("tenant: team_id", "tenant: team_idd").replace(
        "kind: public-read-admin-write",
        "kind: public-read-admin-write\n    tabel: x",
      ),
    );
    try {
      const r = await scan(d, { online: false });
      expect(status(r)["teams-apart"]).toEqual([
        "invalid",
        `there's no column "projects.team_idd"`,
      ]);
      expect(status(r)["catalog-admin"]?.[0]).toBe("invalid");
      expect(r.summaryLine).toMatch(/· 2 invalid/);
      expect(r.profileErrors.join(" ")).toMatch(/team_idd/);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("cases the M4a review showed could read as Kept while broken", () => {
  const MIG = "supabase/migrations/20261005000000_clinic.sql";
  async function clinic(editMd: (s: string) => string, editSql: (s: string) => string) {
    const t = tempFixture("clinic-app", { git: false });
    try {
      const md = join(t.dir, "himaya.md");
      writeFileSync(md, editMd(readFileSync(md, "utf8")));
      const sq = join(t.dir, MIG);
      writeFileSync(sq, editSql(readFileSync(sq, "utf8")));
      return status(await scan(t.dir, { online: false }));
    } finally {
      t.cleanup();
    }
  }

  it("a nullable hidden column gets a real value", async () => {
    const s = await clinic(
      (m) =>
        m.replace("columns: [patients.name, patients.phone]", "columns: [patients.date_of_birth]"),
      (q) => q,
    );
    expect(s["analyst-blind"]).toEqual(["broken", "an analyst could see patients' date of birth"]);
  }, 60_000);

  it("a CHECK-constrained column doesn't turn a change into a refusal", async () => {
    const s = await clinic(
      (m) => m,
      (q) =>
        q.replace(
          "create table public.medical_notes (\n  id uuid primary key default gen_random_uuid(),",
          "create table public.medical_notes (\n  id uuid primary key default gen_random_uuid(),\n  status text not null default 'final' check (status in ('draft','final')),",
        ),
    );
    expect(s["notes-final"]?.[0]).toBe("broken");
  }, 60_000);

  it("a view that joins through the row shows the hidden column", async () => {
    const s = await clinic(
      (m) => m.replace("columns: [patients.name, patients.phone]", "columns: [patients.name]"),
      (q) =>
        q
          .replace(/create policy "patients: analysts read for research"[\s\S]*?= 'analyst'\);/, "")
          .replace("with (security_invoker = true) ", "")
          .replace(/create policy "appointments: analysts read[\s\S]*?= 'analyst'\);/, ""),
    );
    expect(s["analyst-blind"]?.[0]).toBe("broken");
    expect(s["analyst-blind"]?.[1]).toMatch(/through the appointment_stats view/);
  }, 60_000);
});
