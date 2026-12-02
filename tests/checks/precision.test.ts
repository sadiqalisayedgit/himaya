/**
 * Precision phase (docs/PRECISION.md): false-alarm patterns found by read-only scans of public apps
 * built with AI app builders. Each pattern is rebuilt here with Himaya's own code and names
 * (nothing copied from those apps), next to a genuinely broken twin that must still be caught.
 * Fake keys are assembled at run time so no key-shaped text is stored in this repository.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { scan, type ScanResult } from "../../src/engine/scan.js";
import type { Finding } from "../../src/engine/finding.js";

const VITE_PKG = JSON.stringify({
  name: "lookalike-spa",
  scripts: { dev: "vite", build: "vite build" },
  dependencies: { react: "18.3.1", "react-dom": "18.3.1", "@supabase/supabase-js": "2.50.0" },
  devDependencies: { vite: "5.4.1" },
});

async function project(
  files: Record<string, string>,
  checks: string[],
  pkg = VITE_PKG,
  git = true,
): Promise<ScanResult> {
  const d = mkdtempSync(join(tmpdir(), "himaya-precision-"));
  try {
    for (const [p, t] of Object.entries({
      "package.json": pkg,
      "vite.config.ts": "export default {};\n",
      ...files,
    })) {
      mkdirSync(dirname(join(d, p)), { recursive: true });
      writeFileSync(join(d, p), t);
    }
    const g = (...a: string[]) =>
      execFileSync(
        "git",
        [
          "-c",
          "user.name=t",
          "-c",
          "user.email=t@example.invalid",
          "-c",
          "commit.gpgsign=false",
          ...a,
        ],
        { cwd: d, stdio: "ignore" },
      );
    if (git) {
      g("init", "-q", "-b", "main");
      g("add", "-A");
      g("commit", "-q", "-m", "app");
    }
    return await scan(d, { online: false, checks });
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
}

const all = (r: ScanResult): Finding[] => [
  ...r.ranked.fixNow.flatMap((i) => i.findings),
  ...r.ranked.nextUp.flatMap((i) => i.findings),
  ...r.ranked.later.flatMap((i) => i.findings),
];
const serious = (r: ScanResult) =>
  [...r.ranked.fixNow, ...r.ranked.nextUp].map(
    (i) => `${i.checkId} ${i.findings[0]?.location.file ?? ""}`,
  );
const anchored = (r: ScanResult, id: string, text: string) =>
  all(r).filter((f) => f.checkId === id && JSON.stringify(f).includes(text));

const SCHEMA = `create table public.member_roles (
  user_id uuid not null references auth.users (id), role text not null,
  primary key (user_id, role)
);
alter table public.member_roles enable row level security;

create table public.notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id),
  body text not null,
  updated_at timestamptz not null default now()
);
alter table public.notes enable row level security;
create policy "notes: own read" on public.notes for select to authenticated using (user_id = (select auth.uid()));

create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  full_name text,
  phone text
);
alter table public.contacts enable row level security;
`;

describe("DATA-05: database functions that skip row security", () => {
  const files = {
    "supabase/migrations/20260101000000_app.sql": `${SCHEMA}
-- Trigger functions run only as triggers; nobody can call them directly.
create or replace function public.touch_updated_at() returns trigger
language plpgsql security definer set search_path = public as $$
begin new.updated_at := now(); return new; end; $$;
create trigger notes_touch before update on public.notes for each row execute function public.touch_updated_at();

-- The role helper Supabase documents for use inside rules: read-only, answers yes or no.
create or replace function public.holds_role(_uid uuid, _role text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.member_roles where user_id = _uid and role = _role)
$$;

-- Works only on the caller's own rows.
create or replace function public.clear_my_notes(p_owner uuid default auth.uid()) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if auth.uid() is null or p_owner <> auth.uid() then raise exception 'not yours'; end if;
  delete from public.notes where user_id = p_owner;
  get diagnostics n = row_count; return n;
end; $$;

-- Genuinely dangerous: runs any text it is given, with the owner's rights.
create or replace function public.run_text(q text) returns void
language plpgsql security definer set search_path = public as $$
begin execute q; end; $$;

-- Genuinely dangerous: anyone can overwrite a contact's details by knowing the email.
create or replace function public.save_contact(p_email text, p_name text, p_phone text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.contacts set full_name = p_name, phone = p_phone where email = p_email;
end; $$;
`,
  };

  it("leaves trigger functions out, and rates role helpers and caller-only functions low", async () => {
    const r = await project(files, ["DATA-05"]);
    expect(anchored(r, "DATA-05", "touch_updated_at")).toEqual([]);
    for (const name of ["holds_role", "clear_my_notes"]) {
      const hits = anchored(r, "DATA-05", name);
      expect(hits.length).toBe(1);
      expect(hits[0]?.severity).toBe("low");
    }
  }, 60_000);

  it("still puts a function that runs any SQL, or rewrites anyone's contact, in Fix now", async () => {
    const r = await project(files, ["DATA-05"]);
    for (const name of ["run_text", "save_contact"]) {
      const hits = anchored(r, "DATA-05", name);
      expect(hits.length).toBe(1);
      expect(["high", "critical"]).toContain(hits[0]?.severity);
    }
    expect(serious(r).some((s) => s.startsWith("DATA-05 "))).toBe(true);
  }, 60_000);
});

describe("DATA-02: rules that name no role", () => {
  const files = {
    "supabase/migrations/20260101000000_app.sql": `${SCHEMA}
create or replace function public.holds_role(_uid uuid, _role text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.member_roles where user_id = _uid and role = _role)
$$;
create policy "notes: own insert" on public.notes for insert with check (auth.uid() = user_id);
create policy "roles: admins manage" on public.member_roles for all
  using (public.holds_role(auth.uid(), 'admin')) with check (public.holds_role(auth.uid(), 'admin'));
create policy "contacts: everyone reads" on public.contacts for select using (true);
`,
  };

  it("rates an owner-checked insert and an admin-gated rule as visitors-get-nothing", async () => {
    const r = await project(files, ["DATA-02"]);
    for (const rule of ["notes: own insert", "roles: admins manage"]) {
      const hits = anchored(r, "DATA-02", rule);
      expect(hits.length).toBe(1);
      expect(hits[0]?.severity).toBe("medium");
    }
  }, 60_000);

  it("still puts a table of people's emails that everyone can read in Fix now", async () => {
    const r = await project(files, ["DATA-02"]);
    const hits = anchored(r, "DATA-02", "contacts: everyone reads");
    expect(hits.length).toBe(1);
    expect(["high", "critical"]).toContain(hits[0]?.severity);
    expect(serious(r).some((s) => s.startsWith("DATA-02 "))).toBe(true);
  }, 60_000);
});

describe("DATA-07: live channels", () => {
  it("leaves a channel that only listens for database changes to the table's own rules", async () => {
    const r = await project(
      {
        "src/lib/db.ts": `import { createClient } from "@supabase/supabase-js";
export const supabase = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY);
`,
        "src/hooks/useNotes.ts": `import { supabase } from "../lib/db";
export function watchNotes(noteId: string, onChange: (row: unknown) => void) {
  return supabase
    .channel(\`chat-\${noteId}\`)
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "notes", filter: \`id=eq.\${noteId}\` }, (p) => onChange(p.new))
    .subscribe();
}
export function joinRoom(roomId: string) {
  return supabase
    .channel(\`room:\${roomId}\`)
    .on("broadcast", { event: "move" }, () => undefined)
    .subscribe();
}
`,
      },
      ["DATA-07"],
    );
    expect(anchored(r, "DATA-07", "chat-")).toEqual([]);
    expect(anchored(r, "DATA-07", "room:").length).toBe(1);
  }, 60_000);
});

describe("ACCESS-01: edge functions", () => {
  const head = `import { createClient } from "npm:@supabase/supabase-js@2";
const admin = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
`;
  it("doesn't ask a sign-in endpoint or a signed webhook for a login, but still catches an open write", async () => {
    const r = await project(
      {
        "supabase/functions/member-login/index.ts": `${head}import bcrypt from "npm:bcryptjs@2";
Deno.serve(async (req) => {
  const { email, password } = await req.json();
  const { data: m } = await admin.from("members").select("id, pass_hash").eq("email", String(email)).maybeSingle();
  if (!m || !(await bcrypt.compare(String(password), m.pass_hash))) return new Response("no", { status: 401 });
  await admin.from("members").update({ last_seen: new Date().toISOString() }).eq("id", m.id);
  return new Response("ok");
});
`,
        "supabase/functions/billing-events/index.ts": `${head}function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
Deno.serve(async (req) => {
  const sent = req.headers.get("x-billing-signature") ?? "";
  if (!constantTimeEqual(sent, Deno.env.get("BILLING_SIGNING_SECRET") ?? "")) return new Response("no", { status: 401 });
  const event = await req.json();
  await admin.from("members").update({ plan: String(event.plan) }).eq("id", String(event.member));
  return new Response("ok");
});
`,
        "supabase/functions/save-note/index.ts": `${head}Deno.serve(async (req) => {
  const { owner, body } = await req.json();
  await admin.from("notes").insert({ user_id: String(owner), body: String(body) });
  return new Response("ok");
});
`,
      },
      ["ACCESS-01"],
    );
    const files = all(r).map((f) => f.location.file);
    expect(files.filter((f) => f.includes("member-login"))).toEqual([]);
    expect(files.filter((f) => f.includes("billing-events"))).toEqual([]);
    expect(files.filter((f) => f.includes("save-note")).length).toBe(1);
  }, 60_000);
});

describe("stack: a Vite app with a leftover next.config", () => {
  it("is read as a Vite app, so its browser-only admin pages aren't judged as Next.js pages", async () => {
    const r = await project(
      {
        "next.config.js": "module.exports = {};\n",
        "src/pages/admin/Members.tsx": `export default function Members() {
  return <h1>Members</h1>;
}
`,
      },
      ["ACCESS-02"],
    );
    expect(r.stack.join(" ")).toMatch(/Vite/);
    expect(r.stack.join(" ")).not.toMatch(/Next\.js/);
    expect(anchored(r, "ACCESS-02", "Members.tsx")).toEqual([]);
  }, 60_000);

  it("a real Next.js app with the same file is still read as Next.js", async () => {
    const r = await project(
      { "next.config.js": "module.exports = {};\n" },
      ["ACCESS-02"],
      JSON.stringify({ name: "next-app", dependencies: { next: "16.0.1", react: "19.0.0" } }),
    );
    expect(r.stack.join(" ")).toMatch(/Next\.js/);
  }, 60_000);
});

describe("secrets", () => {
  const googleKey = "AIza" + "Fake0".repeat(7);
  // Random-looking (no runs like abcdef), so it reads as a real key; assembled at run time.
  const accessToken = "sbp_" + "9f3a7c1e5b2d8046".repeat(2) + "9f3a7c1e";

  it("leaves Firebase mobile config keys and *_PUBLIC_API_KEY names alone, still catching real ones", async () => {
    const r = await project(
      {
        "android/app/google-services.json": JSON.stringify(
          {
            project_info: { project_number: "1", project_id: "lookalike" },
            client: [
              {
                client_info: { mobilesdk_app_id: "1:1:android:1" },
                api_key: [{ current_key: googleKey }],
              },
            ],
          },
          null,
          2,
        ),
        "scripts/seed.js": `const ACCESS_TOKEN = "${accessToken}";\nexport default ACCESS_TOKEN;\n`,
        "src/lib/keys.ts": `export const chatKey = import.meta.env.VITE_CHATWIDGET_PUBLIC_API_KEY;
export const routerKey = import.meta.env.VITE_OPENROUTER_API_KEY;
`,
      },
      ["SEC-01", "SEC-02"],
    );
    const found = all(r).map((f) => `${f.checkId} ${f.location.file}`);
    expect(found).not.toContain("SEC-02 android/app/google-services.json");
    expect(found).toContain("SEC-02 scripts/seed.js");
    const sec01 = all(r).filter((f) => f.checkId === "SEC-01");
    expect(sec01.some((f) => JSON.stringify(f).includes("VITE_CHATWIDGET_PUBLIC_API_KEY"))).toBe(
      false,
    );
    expect(sec01.some((f) => JSON.stringify(f).includes("VITE_OPENROUTER_API_KEY"))).toBe(true);
  }, 60_000);
});

describe("DEPS-04: known-bad packages", () => {
  const lock = (version: string) =>
    JSON.stringify({
      name: "lookalike-spa",
      lockfileVersion: 3,
      packages: {
        "": { name: "lookalike-spa" },
        "node_modules/ua-parser-js": { version },
      },
    });
  it("only counts the releases that were actually hijacked", async () => {
    const safe = await project({ "package-lock.json": lock("1.0.41") }, ["DEPS-04"]);
    expect(anchored(safe, "DEPS-04", "ua-parser-js")).toEqual([]);
    const bad = await project({ "package-lock.json": lock("0.7.29") }, ["DEPS-04"]);
    expect(anchored(bad, "DEPS-04", "ua-parser-js").length).toBe(1);
  }, 60_000);
});

describe("HARD-08: guessable tokens", () => {
  it("rates demo sign-in code low and keeps a real invitation token high", async () => {
    const r = await project(
      {
        "src/services/demoAuth.ts": `type Person = { email: string };
const simulatedUsers: Person[] = [{ email: "a@example.invalid" }];
export function demoSignIn(email: string) {
  const person = simulatedUsers.find((p) => p.email === email);
  return person ? { token: \`mock_token_\${Math.random().toString(36).slice(2)}\` } : null;
}
`,
        "src/services/invites.ts": `export function newInvite(email: string) {
  const inviteToken = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  return { email, inviteToken };
}
`,
      },
      ["HARD-08"],
    );
    const demo = all(r).filter((f) => f.location.file === "src/services/demoAuth.ts");
    expect(demo.length).toBeGreaterThan(0);
    for (const f of demo) expect(f.severity).toBe("low");
    const invite = all(r).filter((f) => f.location.file === "src/services/invites.ts");
    expect(invite.length).toBe(1);
    expect(invite[0]?.severity).toBe("high");
  }, 60_000);
});

describe("code that never runs in the app", () => {
  it("leaves test, mock and story files out of the code checks", async () => {
    const line = "export const k = import.meta.env.VITE_OPENROUTER_API_KEY;\n";
    const r = await project(
      {
        "src/test/setup.ts": line,
        "src/lib/__mocks__/ai.ts": line,
        "src/components/Chat.stories.tsx": line,
        "src/lib/ai.ts": line,
      },
      ["SEC-01"],
    );
    expect(all(r).map((f) => f.location.file)).toEqual(["src/lib/ai.ts"]);
  }, 60_000);
});

describe("DATA-04: users changing their own role", () => {
  const table = `create table public.staff_profiles (
  id uuid primary key references auth.users (id),
  full_name text,
  role text not null default 'member'
);
alter table public.staff_profiles enable row level security;
`;
  it("doesn't read an admin-only rule (checked through a sub-query) as the owner's own", async () => {
    const r = await project(
      {
        "supabase/migrations/20260101000000_app.sql": `${table}
create policy "super admins edit anyone" on public.staff_profiles for update to authenticated
  using (exists (select 1 from public.staff_profiles me where me.id = auth.uid() and me.role = 'super_admin'));
`,
      },
      ["DATA-04"],
    );
    expect(anchored(r, "DATA-04", "staff_profiles")).toEqual([]);
  }, 60_000);

  it("still catches a rule that lets users edit their own row, role included", async () => {
    const r = await project(
      {
        "supabase/migrations/20260101000000_app.sql": `${table}
create policy "edit own profile" on public.staff_profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
`,
      },
      ["DATA-04"],
    );
    expect(anchored(r, "DATA-04", "staff_profiles").length).toBe(1);
  }, 60_000);
});

describe("SEC-02: values made up for tests", () => {
  it("leaves keys that are plainly made up alone, and still catches a random-looking one", async () => {
    const live = "sk" + "_live_";
    const r = await project(
      {
        "src/test/redaction.test.ts": `export const samples = [
  "${live}AbCdEfGhIjKlMnOpQrStUvWx",
  "${live}SYNTHETIC_NOT_REAL_0001",
  "${live}fake",
  "${live}supersecret_for_errors",
  "sb_" + "secret_example_value_only",
];
export const redact = { private_key: "-----BEGIN " + "PRIVATE KEY-----" };
export const header = "-----BEGIN " + "PRIVATE KEY-----";
`,
        "scripts/charge.js": `export const key = "${live}9f3a7c1e5b2d80469f3a7c1e5b2d";\n`,
      },
      ["SEC-02"],
    );
    expect(all(r).map((f) => f.location.file)).toEqual(["scripts/charge.js"]);
  }, 60_000);
});

describe("AI-01: AI endpoints", () => {
  const fn = (quota: boolean) => `import { createClient } from "npm:@supabase/supabase-js@2";
Deno.serve(async (req) => {
  const auth = req.headers.get("Authorization");
  if (!auth) return new Response("no", { status: 401 });
  const db = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_ANON_KEY") ?? "", {
    global: { headers: { Authorization: auth } },
  });
  const { data: u } = await db.auth.getUser();
  if (!u?.user) return new Response("no", { status: 401 });
${
  quota
    ? `  const allowance = await db.rpc("consume_daily_quota", { p_user: u.user.id, p_daily_limit: 20 });
  if (!allowance.data?.allowed) return new Response("limit reached", { status: 429 });
`
    : ""
}  const { question } = await req.json();
  const out = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: \`Bearer \${Deno.env.get("OPENAI_API_KEY") ?? ""}\`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: "gpt-4o-mini", max_tokens: 300, messages: [{ role: "user", content: String(question) }] }),
  });
  return new Response(await out.text());
});
`;
  it("accepts a signed-in endpoint with a per-user daily quota, and still flags one without", async () => {
    const r = await project(
      {
        "supabase/functions/ask-limited/index.ts": fn(true),
        "supabase/functions/ask-open/index.ts": fn(false),
      },
      ["AI-01"],
    );
    const files = all(r).map((f) => f.location.file);
    expect(files.filter((f) => f.includes("ask-limited"))).toEqual([]);
    expect(files.filter((f) => f.includes("ask-open")).length).toBe(1);
  }, 60_000);
});

describe("more gates visitors can't pass", () => {
  it("rates a rule gated by any helper handed the caller's ID as visitors-get-nothing", async () => {
    const r = await project(
      {
        "supabase/migrations/20260101000000_app.sql": `${SCHEMA}
create or replace function public.in_sales_team(_uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.member_roles where user_id = _uid and role = 'sales')
$$;
create policy "sales read contacts" on public.contacts for select using (public.in_sales_team(auth.uid()));
create policy "sales read named contacts" on public.contacts for select using (public.in_sales_team(auth.uid()) and full_name is not null);
create policy "sales read own-or-unassigned" on public.contacts for select using (public.in_sales_team(auth.uid()) and (phone is null or full_name is not null));
create policy "anyone adds contacts" on public.contacts for insert with check (true);
`,
      },
      ["DATA-02"],
    );
    expect(anchored(r, "DATA-02", "sales read contacts")[0]?.severity).toBe("medium");
    expect(anchored(r, "DATA-02", "sales read named contacts")[0]?.severity).toBe("medium");
    expect(anchored(r, "DATA-02", "sales read own-or-unassigned")[0]?.severity).toBe("medium");
    expect(["high", "critical"]).toContain(
      anchored(r, "DATA-02", "anyone adds contacts")[0]?.severity,
    );
  }, 60_000);

  it("accepts an edge function that checks a key header and refuses with 401", async () => {
    const head = `import { createClient } from "npm:@supabase/supabase-js@2";
const admin = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
`;
    const r = await project(
      {
        "supabase/functions/inbox-keyed/index.ts": `${head}Deno.serve(async (req) => {
  const key = req.headers.get("x-inbox-key");
  if (!key) return new Response("missing key", { status: 401 });
  const { data: owner } = await admin.from("inbox_keys").select("user_id").eq("key", key).maybeSingle();
  if (!owner) return new Response("bad key", { status: 401 });
  await admin.from("inbox").insert({ user_id: owner.user_id, body: await req.text() });
  return new Response("ok");
});
`,
        "supabase/functions/inbox-open/index.ts": `${head}Deno.serve(async (req) => {
  const { owner, body } = await req.json();
  await admin.from("inbox").insert({ user_id: String(owner), body: String(body) });
  return new Response("ok");
});
`,
      },
      ["ACCESS-01"],
    );
    const files = all(r).map((f) => f.location.file);
    expect(files.filter((f) => f.includes("inbox-keyed"))).toEqual([]);
    expect(files.filter((f) => f.includes("inbox-open")).length).toBe(1);
  }, 60_000);
});

/**
 * Twins for the independent review of this phase: each one looks like a quiet case above but is
 * genuinely broken, so a rule that is too broad would hide it.
 */
describe("broken look-alikes the precision rules must still catch", () => {
  it("DATA-05: an assignment, a 'not mine' filter or a yes/no over free text doesn't make a function safe", async () => {
    const r = await project(
      {
        "supabase/migrations/20260101000000_app.sql": `${SCHEMA}
create or replace function public.run_as_me(q text) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin execute q; end; $$;
create or replace function public.others_notes() returns setof public.notes
language sql stable security definer set search_path = public as $$
  select * from public.notes where user_id <> auth.uid()
$$;
create or replace function public.stamp_contact(p_email text) returns void
language plpgsql security definer set search_path = public as $$
begin update public.contacts set full_name = 'x', phone = auth.uid()::text where email = p_email; end; $$;
create or replace function public.contact_exists(p_email text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.contacts where email = p_email)
$$;
`,
      },
      ["DATA-05"],
    );
    for (const name of ["run_as_me", "others_notes", "stamp_contact", "contact_exists"])
      expect(anchored(r, "DATA-05", name)[0]?.severity).not.toBe("low");
  }, 60_000);

  it("DATA-02: rules that only look role-gated but can let visitors in", async () => {
    const r = await project(
      {
        "supabase/migrations/20260101000000_app.sql": `${SCHEMA}
create or replace function public.holds_role(_uid uuid, _role text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.member_roles where user_id = _uid and role = _role)
$$;
create or replace function public.is_public_member_card(_id uuid) returns boolean
language sql stable as $$ select true $$;
create policy "c1 anon role" on public.contacts for select using (auth.role() = 'anon');
create policy "c2 not banned" on public.contacts for select using (public.holds_role(auth.uid(), 'banned') = false);
create policy "c3 coalesce" on public.contacts for select using (coalesce(public.holds_role(auth.uid(), 'admin'), true));
create policy "c4 named member" on public.contacts for select using (public.is_public_member_card(id));
create or replace function public.is_not_banned(_uid uuid) returns boolean
language sql stable as $$ select true $$;
create policy "c5 not banned helper" on public.contacts for select using (public.is_not_banned(auth.uid()));
create policy "c6 top-level or" on public.contacts for select using (public.holds_role(auth.uid(), 'admin') or full_name is not null);
`,
      },
      ["DATA-02"],
    );
    for (const rule of [
      "c1 anon role",
      "c2 not banned",
      "c3 coalesce",
      "c4 named member",
      "c5 not banned helper",
      "c6 top-level or",
    ])
      expect(anchored(r, "DATA-02", rule)[0]?.severityReason ?? "").not.toMatch(
        /visitors get nothing/,
      );
  }, 60_000);

  it("DATA-04: an owner rule written as a sub-query tied to the row is still the owner's own", async () => {
    const r = await project(
      {
        "supabase/migrations/20260101000000_app.sql": `create table public.staff_profiles (
  id uuid primary key references auth.users (id), full_name text, role text not null default 'member'
);
alter table public.staff_profiles enable row level security;
create policy "edit own via subquery" on public.staff_profiles for update to authenticated
  using (exists (select 1 from public.staff_profiles me where me.id = auth.uid() and me.id = staff_profiles.id));
`,
      },
      ["DATA-04"],
    );
    expect(anchored(r, "DATA-04", "staff_profiles").length).toBe(1);
  }, 60_000);

  it("DATA-07: a channel kept in a variable and used for presence is still a Presence channel", async () => {
    const r = await project(
      {
        "src/lib/db.ts": `import { createClient } from "@supabase/supabase-js";
export const supabase = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY);
`,
        "src/hooks/useRoom.ts": `import { supabase } from "../lib/db";
export function joinRoom(roomId: string, me: { id: string }) {
  const room = supabase
    .channel(\`room:\${roomId}\`)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "notes" }, () => undefined)
    .subscribe(async () => { await room.track(me); });
  return room;
}
`,
      },
      ["DATA-07"],
    );
    expect(anchored(r, "DATA-07", "room:").length).toBe(1);
  }, 60_000);

  it("ACCESS-01: a key header that is only checked for presence, an unrelated safe compare, and an 'author' path", async () => {
    const head = `import { createClient } from "npm:@supabase/supabase-js@2";
const admin = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
`;
    const r = await project(
      {
        "supabase/functions/inbox-any-key/index.ts": `${head}Deno.serve(async (req) => {
  const key = req.headers.get("x-inbox-key");
  if (!key) return new Response("missing key", { status: 401 });
  await admin.from("inbox").insert({ body: await req.text() });
  return new Response("ok");
});
`,
        "supabase/functions/compare-names/index.ts": `${head}function safeCompare(a: string, b: string) { return a === b; }
Deno.serve(async (req) => {
  const { a, b, owner } = await req.json();
  if (!safeCompare(String(a), String(b))) return new Response("no", { status: 400 });
  await admin.from("notes").insert({ user_id: String(owner), body: "x" });
  return new Response("ok");
});
`,
        "supabase/functions/author-update/index.ts": `${head}import bcrypt from "npm:bcryptjs@2";
Deno.serve(async (req) => {
  const { id, bio } = await req.json();
  await bcrypt.compare("a", "b");
  await admin.from("authors").update({ bio: String(bio) }).eq("id", String(id));
  return new Response("ok");
});
`,
        "supabase/functions/test/index.ts": `${head}Deno.serve(async (req) => {
  const { owner } = await req.json();
  await admin.from("notes").insert({ user_id: String(owner), body: "seed" });
  return new Response("ok");
});
`,
      },
      ["ACCESS-01"],
    );
    const files = all(r).map((f) => f.location.file);
    for (const fn of ["inbox-any-key", "compare-names", "author-update", "functions/test/"])
      expect(files.some((f) => f.includes(fn))).toBe(true);
  }, 60_000);

  it("AI-01: reading a credits column without enforcing it isn't a limit", async () => {
    const r = await project(
      {
        "supabase/functions/ask-credits/index.ts": `import { createClient } from "npm:@supabase/supabase-js@2";
Deno.serve(async (req) => {
  const auth = req.headers.get("Authorization");
  if (!auth) return new Response("no", { status: 401 });
  const db = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_ANON_KEY") ?? "", {
    global: { headers: { Authorization: auth } },
  });
  const { data: u } = await db.auth.getUser();
  if (!u?.user) return new Response("no", { status: 401 });
  const credits = await db.from("profiles").select("credits").eq("id", u.user.id).maybeSingle();
  if (!credits) return new Response("no profile", { status: 404 });
  const out = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: \`Bearer \${Deno.env.get("OPENAI_API_KEY") ?? ""}\` },
    body: JSON.stringify({ model: "gpt-4o-mini", max_tokens: 100, messages: [] }),
  });
  return new Response(await out.text());
});
`,
      },
      ["AI-01"],
    );
    expect(all(r).filter((f) => f.location.file.includes("ask-credits")).length).toBe(1);
  }, 60_000);

  it("HARD-08: a demo list doesn't excuse real sign-in code or other weaknesses in the file", async () => {
    const r = await project(
      {
        "src/services/session.ts": `import { createClient } from "@supabase/supabase-js";
const simulatedUsers = [{ email: "a@example.invalid" }];
export const db = createClient("u", "k");
export function newSession() {
  const sessionToken = Math.random().toString(36).slice(2);
  return { sessionToken, demo: simulatedUsers.length };
}
`,
        "src/services/demoPasswords.ts": `import { createHash } from "node:crypto";
const demoUsers = [{ email: "a@example.invalid" }];
export function hashPassword(password: string) {
  return { h: createHash("md5").update(password).digest("hex"), n: demoUsers.length };
}
`,
      },
      ["HARD-08"],
    );
    const sev = (file: string) =>
      all(r)
        .filter((f) => f.location.file === file)
        .map((f) => f.severity);
    expect(sev("src/services/session.ts")).toContain("high");
    expect(sev("src/services/demoPasswords.ts")).toContain("high");
  }, 60_000);

  it("secrets: weak real passwords, a paid Google key near mobile-config words, an escaped private key, a renamed AI key", async () => {
    const google = "AIza" + "Fake0".repeat(7);
    const pem = "-----BEGIN " + "PRIVATE KEY-----";
    const r = await project(
      {
        ".env": "DB_PASSWORD=Admin@123456\nJWT_SECRET=myapp-jwt-secret\n",
        "src/config/gemini.ts": `// GCM_SENDER_ID and GOOGLE_APP_ID live in the mobile app\nexport const geminiKey = "${google}";\n`,
        "deploy/env.json": JSON.stringify({
          PRIVATE_KEY: `${pem}\\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC\\n-----END PRIVATE KEY-----`,
        }),
        "src/lib/ai.ts": "export const k = import.meta.env.VITE_OPENAI_PUBLIC_API_KEY;\n",
      },
      ["SEC-01", "SEC-02"],
    );
    const found = all(r).map((f) => `${f.checkId} ${f.location.file}`);
    expect(found).toContain("SEC-02 .env");
    expect(found).toContain("SEC-02 src/config/gemini.ts");
    expect(found).toContain("SEC-02 deploy/env.json");
    expect(found).toContain("SEC-01 src/lib/ai.ts");
  }, 60_000);

  it("DEPS-04: a hijacked copy nested beside a safe one is still caught", async () => {
    const r = await project(
      {
        "package.json": JSON.stringify({
          name: "lookalike-spa",
          dependencies: { react: "18.3.1", "ua-parser-js": "1.0.41" },
          devDependencies: { vite: "5.4.1" },
        }),
        "package-lock.json": JSON.stringify({
          name: "lookalike-spa",
          lockfileVersion: 3,
          packages: {
            "": { name: "lookalike-spa" },
            "node_modules/ua-parser-js": { version: "1.0.41" },
            "node_modules/some-lib/node_modules/ua-parser-js": { version: "0.7.29" },
          },
        }),
      },
      ["DEPS-04"],
    );
    expect(anchored(r, "DEPS-04", "ua-parser-js").length).toBeGreaterThan(0);
  }, 60_000);
});

describe("SEC-02 in a folder that isn't a git repository", () => {
  it("notes a .env secret as low, and still reports a key written into code", async () => {
    const key = "sk-proj-" + "q7Rk2Lm9Xw4Zt8Vn3Bp6Hy1Jd5Fs0Gc";
    const r = await project(
      {
        ".env": "SESSION_SECRET=q7Rk2Lm9Xw4Zt8Vn3Bp6Hy1Jd5\n",
        "scripts/ask.js": `export const key = "${key}";\n`,
      },
      ["SEC-02"],
      VITE_PKG,
      false,
    );
    const sev = (file: string) => all(r).find((f) => f.location.file === file)?.severity;
    expect(sev(".env")).toBe("low");
    expect(["high", "critical"]).toContain(sev("scripts/ask.js"));
    expect(JSON.stringify(all(r))).not.toMatch(/committed \.env/);
  }, 60_000);
});

describe("SEC-01: browser prefixes that don't ship in this stack (blind review, Dec 2026)", () => {
  const NEXT_PKG = JSON.stringify({
    name: "lookalike-next",
    dependencies: { next: "14.2.25", react: "18.3.1", "react-dom": "18.3.1" },
  });
  const sec01 = (r: ScanResult) =>
    all(r)
      .filter((f) => f.checkId === "SEC-01")
      .map((f) => `${f.location.file} ${f.severity}`)
      .sort();

  it("a Next-style name in a Vite app's server file isn't sent to browsers; the same name in browser code is", async () => {
    const quiet = await project(
      {
        "server/mailer.ts": `export const pass = process.env.NEXT_PUBLIC_MAILER_PASSWORD ?? "";\n`,
        "src/main.tsx": `import "./app";\n`,
        "src/app.tsx": `export const App = () => null;\n`,
      },
      ["SEC-01"],
    );
    expect(sec01(quiet)).toEqual([]);
    // Broken twin: a Vite config that copies process.env into the bundle, read in browser code.
    const loud = await project(
      {
        "vite.config.ts": `export default { define: { "process.env": process.env } };\n`,
        "src/main.tsx": `import "./app";\n`,
        "src/app.tsx": `export const pass = process.env.NEXT_PUBLIC_MAILER_PASSWORD;\n`,
      },
      ["SEC-01"],
    );
    expect(sec01(loud)).toEqual(["src/app.tsx critical"]);
  }, 60_000);

  it("a VITE_ secret read only by a Node server file is a low rename note; browser code reading it still leaks", async () => {
    const files = {
      "api-server.js": `const key = process.env.OPENAI_API_KEY || process.env.VITE_OPENAI_API_KEY;\nexport default key;\n`,
      "src/main.tsx": `import "./app";\n`,
      "src/app.tsx": `export const App = () => null;\n`,
    };
    const quiet = await project(files, ["SEC-01"]);
    expect(sec01(quiet)).toEqual(["api-server.js low"]);
    expect(serious(quiet)).toEqual([]);
    // Broken twin 1: browser code also reads it.
    const loud = await project(
      {
        ...files,
        "src/app.tsx": `export const k = import.meta.env.VITE_OPENAI_API_KEY;\n`,
      },
      ["SEC-01"],
    );
    expect(sec01(loud)).toEqual(["src/app.tsx critical"]);
    // Broken twin 2: browser code reads Vite's whole env object, which ships every VITE_ value.
    const whole = await project(
      {
        ...files,
        "src/app.tsx": `const env = import.meta.env;\nexport const mode = env.MODE;\n`,
      },
      ["SEC-01"],
    );
    expect(sec01(whole)).toEqual(["api-server.js critical"]);
  }, 60_000);

  it("in a Next.js app NEXT_PUBLIC_ still ships from client components, and a server-only read is a note", async () => {
    const server = await project(
      {
        "app/api/mail/route.ts": `export async function POST() {\n  return Response.json({ ok: !!process.env.NEXT_PUBLIC_MAILER_PASSWORD });\n}\n`,
      },
      ["SEC-01"],
      NEXT_PKG,
    );
    expect(sec01(server)).toEqual(["app/api/mail/route.ts low"]);
    const client = await project(
      {
        "app/contact/Form.tsx": `"use client";\nexport const p = process.env.NEXT_PUBLIC_MAILER_PASSWORD;\n`,
      },
      ["SEC-01"],
      NEXT_PKG,
    );
    expect(sec01(client)).toEqual(["app/contact/Form.tsx critical"]);
  }, 60_000);
});

describe("INJ-01: request text cut down to an allow-list (blind review, Dec 2026)", () => {
  const head = `import { createClient } from "npm:@supabase/supabase-js@2";
const admin = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
Deno.serve(async (req) => {
  const { question } = await req.json();
`;
  const tail = `  const { data } = await admin.from("articles").select("id, title").or(filters);
  return new Response(JSON.stringify(data));
});
`;
  const fn = (words: string) =>
    `${head}${words}  const filters = words.map((w: string) => \`body.ilike.%\${w}%\`).join(",");\n${tail}`;

  it("leaves words stripped to letters and digits before a filter, and catches every way around it", async () => {
    const r = await project(
      {
        // Quiet: each word keeps only letters, digits and accented letters.
        "supabase/functions/search-clean/index.ts": fn(
          `  const words = String(question).split(" ").map((w: string) => w.toLowerCase().replace(/[^a-z0-9áéíóúç]/g, "")).filter((w: string) => w.length > 0).slice(0, 5);\n`,
        ),
        // Broken: the allow-list keeps commas and dots, which are filter syntax.
        "supabase/functions/search-comma/index.ts": fn(
          `  const words = String(question).split(" ").map((w: string) => w.replace(/[^a-z0-9,.]/g, ""));\n`,
        ),
        // Broken: a deny-list, not an allow-list.
        "supabase/functions/search-deny/index.ts": fn(
          `  const words = String(question).split(" ").map((w: string) => w.replace(/[,()]/, ""));\n`,
        ),
        // Broken: cleaned, then raw request text added back in a later step.
        "supabase/functions/search-readd/index.ts": fn(
          `  const words = String(question).split(" ").map((w: string) => w.replace(/[^a-z0-9]/g, "")).map((w: string) => w + question);\n`,
        ),
        // Broken: \`let\`, reassigned later from the raw text.
        "supabase/functions/search-let/index.ts": fn(
          `  let words = String(question).split(" ").map((w: string) => w.replace(/[^a-z0-9]/g, ""));\n  words = String(question).split(" ");\n`,
        ),
      },
      ["INJ-01"],
    );
    const files = all(r)
      .filter((f) => f.checkId === "INJ-01")
      .map((f) => f.location.file.split("/")[2] ?? "")
      .sort();
    expect(files).toEqual(["search-comma", "search-deny", "search-let", "search-readd"]);
  }, 60_000);
});

describe("DATA-05: functions that refuse anyone who isn't an admin (blind review, Dec 2026)", () => {
  const helpers = `
create or replace function public.is_staff_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.member_roles where user_id = auth.uid() and role = 'admin')
$$;
create table public.profiles (id uuid primary key references auth.users (id), user_role text);
alter table public.profiles enable row level security;
-- An admin check on a role column of the caller's own profile.
create or replace function public.is_profile_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and lower(coalesce(p.user_role, '')) in ('admin', 'administrator'))
$$;
-- The same, but members pass too.
create or replace function public.is_profile_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.user_role in ('admin', 'member'))
$$;
-- Helpers over a table made in the dashboard (not in any migration): they fail to apply.
create or replace function public.is_dash_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.dash_profiles d where d.id = auth.uid() and d.user_role = 'admin')
$$;
create or replace function public.is_dash_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.dash_profiles d where d.id = auth.uid() and d.user_role in ('admin', 'member'))
$$;
-- A "role check" that answers yes to everyone.
create or replace function public.is_admin_any() returns boolean
language sql stable security definer set search_path = public as $$ select true $$;
`;
  const fn = (name: string, firstStep: string) => `
create or replace function public.${name}(p_id uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
${firstStep}
  delete from public.contacts where id = p_id;
  get diagnostics n = row_count; return n;
end; $$;
grant execute on function public.${name}(uuid) to authenticated;
`;
  it("rates low a function that first refuses non-admins, and keeps every way around that serious", async () => {
    const r = await project(
      {
        "supabase/migrations/20260101000000_app.sql": `${SCHEMA}${helpers}
${fn("staff_remove", "  if not public.is_staff_member() then raise exception 'admins only'; end if;")}
${fn("staff_remove_exists", "  if not exists (select 1 from public.member_roles r where r.user_id = auth.uid() and r.role = 'admin') then raise exception 'admins only'; end if;")}
${fn("profile_remove", "  if not public.is_profile_admin() then raise exception 'admins only'; end if;")}
${fn("dash_remove", "  if not public.is_dash_admin() then raise exception 'admins only'; end if;")}
${fn("dash_member_remove", "  if not public.is_dash_member() then raise exception 'members only'; end if;")}
${fn("profile_member_remove", "  if not public.is_profile_member() then raise exception 'members only'; end if;")}
${fn("notice_remove", "  if not public.is_staff_member() then raise notice 'admins only'; end if;")}
${fn("member_remove", "  if not exists (select 1 from public.member_roles r where r.user_id = auth.uid() and r.role = 'member') then raise exception 'members only'; end if;")}
${fn("fake_remove", "  if not public.is_admin_any() then raise exception 'admins only'; end if;")}
${fn("late_remove", "  delete from public.notes where id = p_id;\n  if not public.is_staff_member() then raise exception 'admins only'; end if;")}
${fn("either_remove", "  if not (public.is_staff_member() or p_id is not null) then raise exception 'no'; end if;")}
`,
      },
      ["DATA-05"],
    );
    const sev = (name: string) =>
      all(r).find((f) => f.checkId === "DATA-05" && f.explanation.includes(`function ${name}()`))
        ?.severity;
    expect(sev("staff_remove")).toBe("low");
    expect(sev("staff_remove_exists")).toBe("low");
    expect(sev("profile_remove")).toBe("low");
    expect(sev("dash_remove")).toBe("low");
    for (const name of [
      "notice_remove",
      "profile_member_remove",
      "dash_member_remove",
      "member_remove",
      "fake_remove",
      "late_remove",
      "either_remove",
    ])
      expect(sev(name), name).not.toBe("low");
  }, 60_000);
});

describe("HARD-08: random text that is only shown (Dec 2026 re-run)", () => {
  it("ignores a random value inside a message, and still catches one kept as a token and then shown", async () => {
    const r = await project(
      {
        "src/components/Badge.tsx": `export function celebrate() {
  alert(\`Badge issued!\\nToken: BADGE-\${Date.now()}\\nRef: \${Math.random().toString(16).slice(2, 8)}\`);
  console.log(\`code: \${Math.random()}\`);
}
`,
        "src/components/Reset.tsx": `export function newReset() {
  const resetCode = Math.random().toString(36).slice(2, 8); alert(\`Your code: \${resetCode}\`);
  return resetCode;
}
`,
        "src/components/Toast.tsx": `export function issue(save: (t: string) => void) {
  alert("Saved"); const token = Math.random().toString(36).slice(2);
  save(token);
}
`,
      },
      ["HARD-08"],
    );
    const files = all(r)
      .filter((f) => f.checkId === "HARD-08")
      .map((f) => f.location.file)
      .sort();
    expect(files).toEqual(["src/components/Reset.tsx", "src/components/Toast.tsx"]);
  }, 60_000);
});
