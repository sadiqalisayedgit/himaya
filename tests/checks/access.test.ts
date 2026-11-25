/**
 * M5: ACCESS-01 to ACCESS-05 and INJ-01. Each check: detects (the planted fixture case), does not
 * detect (secure-store and look-alikes), and the guard rules from CHECKS.md ("Not a finding when").
 * The per-check "fixed" case arrives with fixes in M9; secure-store stands in until then.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { scan, type ScanResult } from "../../src/engine/scan.js";
import type { Finding } from "../../src/engine/finding.js";
import { tempFixture } from "../helpers/fixture.js";

const M5 = ["ACCESS-01", "ACCESS-02", "ACCESS-03", "ACCESS-04", "ACCESS-05", "INJ-01"];
const PKG = JSON.stringify({
  dependencies: { next: "14.2.25", "@supabase/supabase-js": "2.45.0" },
});

async function fixture(name: string): Promise<Finding[]> {
  const fx = tempFixture(name, { git: false });
  try {
    return (await scan(fx.dir, { online: false, checks: M5 })).findings;
  } finally {
    fx.cleanup();
  }
}

async function project(
  files: Record<string, string>,
  checks = M5,
  promises = false,
): Promise<ScanResult> {
  const d = mkdtempSync(join(tmpdir(), "himaya-m5-"));
  try {
    for (const [p, t] of Object.entries({ "package.json": PKG, ...files })) {
      mkdirSync(dirname(join(d, p)), { recursive: true });
      writeFileSync(join(d, p), t);
    }
    return await scan(d, { online: false, checks, promises });
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
}
const ids = (f: readonly Finding[]) => f.map((x) => x.checkId).sort();
const profile = (yaml: string) => `# App\n\n\`\`\`yaml\n${yaml}\n\`\`\`\n`;
const SERVER = `import { createClient as make } from "@supabase/supabase-js";\nexport function createClient() { return make("u", "k"); }\n`;

describe("M5 detects the planted cases", () => {
  let vuln: Finding[];
  beforeAll(async () => {
    vuln = await fixture("vulnerable-store");
  }, 60_000);

  it("vulnerable-store: ACCESS-01 to ACCESS-04 and INJ-01, at the planted places", () => {
    expect(vuln.map((f) => [f.checkId, f.location.file]).sort()).toEqual([
      ["ACCESS-01", "app/api/orders/[id]/cancel/route.ts"],
      ["ACCESS-02", "app/admin/actions.ts"],
      ["ACCESS-02", "app/admin/page.tsx"],
      ["ACCESS-03", "app/api/orders/[id]/route.ts"],
      ["ACCESS-04", "app/auth/callback/route.ts"],
      ["INJ-01", "app/api/search/route.ts"],
    ]);
  });

  it("uses the plain sentences, exposure and severity from CHECKS.md", () => {
    const by = (id: string) => vuln.find((f) => f.checkId === id);
    expect(by("ACCESS-01")?.title).toBe("Anyone can change orders without logging in.");
    expect(by("ACCESS-01")?.exposure).toBe("public");
    expect(by("ACCESS-03")?.title).toBe(
      "Changing the number in the address bar shows another customer's order.",
    );
    expect(by("ACCESS-04")?.title).toBe(
      "Your login page can be used to send people to a fake website.",
    );
    // PostgREST filter text reachable without login: raised to critical.
    expect([by("INJ-01")?.severity, by("INJ-01")?.exposure]).toEqual(["critical", "public"]);
  });

  it("social-app: the unfurl route's fetch of any URL, not the allow-listed link preview", async () => {
    const f = await fixture("social-app");
    expect(f.map((x) => [x.checkId, x.location.file])).toEqual([
      ["INJ-01", "app/api/unfurl/route.ts"],
    ]);
    expect(f[0]?.title).toBe(
      "Text typed by a visitor can reach a request your server makes directly.",
    );
  }, 60_000);

  it("internal-tool: private data and no login anywhere, raised to critical", async () => {
    const f = await fixture("internal-tool");
    expect(f.map((x) => [x.checkId, x.severity, x.location.file])).toEqual([
      ["ACCESS-05", "critical", "app/page.tsx"],
    ]);
  }, 60_000);
});

describe("M5 stays quiet where it should", () => {
  it("finds nothing in secure-store, clinic-app, promise-store, shield-store or injection-store", async () => {
    for (const name of [
      "secure-store",
      "clinic-app",
      "promise-store",
      "shield-store",
      "injection-store",
    ])
      expect(ids(await fixture(name)), name).toEqual([]);
  }, 120_000);
});

describe("guard rules (Not a finding when)", () => {
  it("ACCESS-01: a public-write table, a signed webhook, and middleware (low)", async () => {
    const route = (table: string) =>
      `import { createClient } from "@/lib/server";\nexport async function POST(req: Request) {\n  const body = await req.json();\n  await createClient().from("${table}").insert({ text: body.text });\n  return Response.json({ ok: true });\n}\n`;
    const r1 = await project({
      "lib/server.ts": SERVER,
      "app/api/contact/route.ts": route("contact_messages"),
      "himaya.md": profile("public_write_tables: [contact_messages]"),
    });
    expect(ids(r1.findings)).toEqual([]);
    const r2 = await project({
      "lib/server.ts": SERVER,
      "app/api/pay/route.ts": `import Stripe from "stripe";\nimport { createClient } from "@/lib/server";\nexport async function POST(req: Request) {\n  const ev = new Stripe("k").webhooks.constructEvent(await req.text(), req.headers.get("stripe-signature") ?? "", "s");\n  await createClient().from("orders").update({ paid: true }).eq("id", ev.id);\n  return Response.json({});\n}\n`,
    });
    expect(ids(r2.findings)).toEqual([]);
    const r3 = await project({
      "lib/server.ts": SERVER,
      "app/api/notes/route.ts": route("notes"),
      "middleware.ts": `import { createClient } from "@/lib/server";\nexport async function middleware() {\n  const { data } = await createClient().auth.getUser();\n  if (!data.user) return Response.redirect("/login");\n}\n`,
    });
    expect(r3.findings.map((f) => [f.checkId, f.severity])).toEqual([["ACCESS-01", "low"]]);
  }, 120_000);

  it("ACCESS-02: a server layout and helper checks on every action; user_metadata never counts", async () => {
    const helper = `import { createClient } from "@/lib/server";\nexport async function requireAdmin() {\n  const s = createClient();\n  const { data } = await s.auth.getUser();\n  const { data: p } = await s.from("profiles").select("is_admin").eq("id", data.user?.id ?? "").single();\n  if (!p?.is_admin) throw new Error("no");\n  return s;\n}\n`;
    const ok = await project({
      "lib/server.ts": SERVER,
      "lib/admin.ts": helper,
      "app/admin/layout.tsx": `import { requireAdmin } from "@/lib/admin";\nexport default async function L({ children }: { children: React.ReactNode }) {\n  await requireAdmin();\n  return <div>{children}</div>;\n}\n`,
      "app/admin/page.tsx": `export default function P() { return <p>admin</p>; }\n`,
      "app/admin/actions.ts": `"use server";\nimport { requireAdmin } from "@/lib/admin";\nexport async function ban(id: string) {\n  const s = await requireAdmin();\n  await s.from("profiles").update({ banned: true }).eq("id", id);\n}\n`,
    });
    expect(ids(ok.findings)).toEqual([]);
    const meta = await project({
      "lib/server.ts": SERVER,
      "app/admin/actions.ts": `"use server";\nimport { createClient } from "@/lib/server";\nexport async function ban(id: string) {\n  const s = createClient();\n  const { data } = await s.auth.getUser();\n  if (data.user?.user_metadata.role !== "admin") throw new Error("no");\n  await s.from("profiles").update({ banned: true }).eq("id", id);\n}\n`,
    });
    expect(ids(meta.findings)).toEqual(["ACCESS-02"]);
  }, 120_000);

  it("ACCESS-03: an owner filter is fine; owner-only row security makes it low", async () => {
    const mig = `create table public.orders (id uuid primary key, user_id uuid not null references auth.users(id), total int);\nalter table public.orders enable row level security;\ncreate policy "own" on public.orders for select to authenticated using (user_id = (select auth.uid()));\n`;
    const r = await project({
      "lib/server.ts": SERVER,
      "supabase/migrations/1_init.sql": mig,
      "app/api/orders/[id]/route.ts": `import { createClient } from "@/lib/server";\nexport async function GET(_r: Request, { params }: { params: { id: string } }) {\n  const { data } = await createClient().from("orders").select("*").eq("id", params.id).single();\n  return Response.json(data);\n}\n`,
      "app/api/mine/[id]/route.ts": `import { createClient } from "@/lib/server";\nexport async function GET(_r: Request, { params }: { params: { id: string } }) {\n  const s = createClient();\n  const { data: u } = await s.auth.getUser();\n  const { data } = await s.from("orders").select("*").eq("id", params.id).eq("user_id", u.user?.id ?? "").single();\n  return Response.json(data);\n}\n`,
    });
    expect(r.findings.map((f) => [f.checkId, f.location.file, f.severity])).toEqual([
      ["ACCESS-03", "app/api/orders/[id]/route.ts", "low"],
    ]);
  }, 120_000);

  it("ACCESS-04: a helper or inline check that allows only same-site paths is fine", async () => {
    const r = await project({
      "lib/safe.ts": `export function safe(v: string | null) {\n  if (!v || !v.startsWith("/") || v.startsWith("//") || v.startsWith("/\\\\")) return "/";\n  return v;\n}\n`,
      "app/a/route.ts": `import { NextResponse } from "next/server";\nimport { safe } from "@/lib/safe";\nexport async function GET(req: Request) {\n  const { searchParams, origin } = new URL(req.url);\n  return NextResponse.redirect(new URL(safe(searchParams.get("next")), origin));\n}\n`,
      "app/b/route.ts": `import { NextResponse } from "next/server";\nexport async function GET(req: Request) {\n  const next = new URL(req.url).searchParams.get("returnTo") ?? "/";\n  if (!/^\\/(?![\\/\\\\])/.test(next)) return NextResponse.redirect("/");\n  return NextResponse.redirect(next);\n}\n`,
    });
    expect(ids(r.findings)).toEqual([]);
  }, 120_000);

  it("ACCESS-05: a host gate with a reason, or any login in the app, is fine", async () => {
    const page = `import { createClient } from "@/lib/server";\nexport default async function P() {\n  const { data } = await createClient().from("deals").select("*");\n  return <p>{(data ?? []).length}</p>;\n}\n`;
    const gated = await project({
      "lib/server.ts": SERVER,
      "app/page.tsx": page,
      "himaya.md": profile(
        'handles: [internal]\nsensitive_tables: [deals]\naccess_gate:\n  type: host\n  reason: "Cloudflare Access in front of the whole site."',
      ),
    });
    expect(ids(gated.findings)).toEqual([]);
    const login = await project({
      "lib/server.ts": SERVER,
      "app/page.tsx": page,
      "app/login/page.tsx": `export default function L() { return <form />; }\n`,
      "himaya.md": profile("handles: [internal]\nsensitive_tables: [deals]"),
    });
    expect(ids(login.findings)).toEqual([]);
  }, 120_000);

  it("INJ-01: query-builder values, numbers, sanitised HTML, a RegExp's exec and confined paths are fine", async () => {
    const r = await project({
      "lib/server.ts": SERVER,
      "app/api/a/route.ts": `import { createClient } from "@/lib/server";\nexport async function GET(req: Request) {\n  const q = new URL(req.url).searchParams.get("q") ?? "";\n  const { data } = await createClient().from("products").select("*").ilike("name", \`%\${q}%\`);\n  return Response.json(data);\n}\n`,
      "app/api/b/route.ts": `export async function GET(req: Request) {\n  const n = Number(new URL(req.url).searchParams.get("n"));\n  return Response.json(eval(String(n)));\n}\n`,
      "app/api/c/route.ts": `export async function GET(req: Request) {\n  const t = new URL(req.url).searchParams.get("t") ?? "";\n  const m = /<b>(.*)<\\/b>/.exec(t);\n  return Response.json(m?.[1] ?? "");\n}\n`,
      "app/api/d/route.ts": `import { readFile } from "node:fs/promises";\nimport { resolve } from "node:path";\nconst ROOT = "/srv/files";\nexport async function GET(req: Request) {\n  const name = new URL(req.url).searchParams.get("f") ?? "";\n  const p = resolve(ROOT, name);\n  if (!p.startsWith(ROOT + "/")) return new Response(null, { status: 404 });\n  return new Response(await readFile(p));\n}\n`,
    });
    expect(ids(r.findings)).toEqual([]);
    const bad = await project({
      "app/api/x/route.ts": `import { exec } from "node:child_process";\nexport async function POST(req: Request) {\n  const { cmd } = await req.json();\n  exec(\`convert \${cmd}\`);\n  return Response.json({});\n}\n`,
    });
    expect(bad.findings.map((f) => [f.checkId, f.severity, f.title])).toEqual([
      [
        "INJ-01",
        "critical",
        "Text typed by a visitor can reach a command on your server directly.",
      ],
    ]);
  }, 120_000);
});

describe("admin-only-action promises (fed by ACCESS-02)", () => {
  const helper = `import { createClient } from "@/lib/server";\nexport async function requireAdmin() {\n  const s = createClient();\n  const { data } = await s.auth.getUser();\n  if (data.user?.app_metadata.role !== "admin") throw new Error("no");\n  return s;\n}\n`;
  const promise = (routes: string) =>
    profile(
      `promises:\n  - id: refunds-admin\n    says: "Only admins can refund."\n    kind: admin-only-action\n    routes: [${routes}]`,
    );

  it("kept when each listed route checks the admin role on the server, broken when one doesn't", async () => {
    const files = {
      "lib/server.ts": SERVER,
      "lib/admin.ts": helper,
      "app/api/admin/refund/route.ts": `import { requireAdmin } from "@/lib/admin";\nexport async function POST() {\n  await requireAdmin();\n  return Response.json({});\n}\n`,
      "app/api/admin/export/route.ts": `import { createClient } from "@/lib/server";\nexport async function GET() {\n  const { data } = await createClient().auth.getUser();\n  if (!data.user) return new Response(null, { status: 401 });\n  return Response.json({});\n}\n`,
    };
    const kept = await project(
      { ...files, "himaya.md": promise("/api/admin/refund") },
      ["SEC-01"],
      true,
    );
    expect(kept.promises.map((p) => [p.id, p.status])).toEqual([["refunds-admin", "kept"]]);
    const broken = await project(
      { ...files, "himaya.md": promise("/api/admin/refund, /api/admin/export") },
      ["SEC-01"],
      true,
    );
    expect(broken.promises.map((p) => [p.status, p.firstFailure])).toEqual([
      ["broken", "a signed-in user who isn't an admin could call GET /api/admin/export"],
    ]);
  }, 120_000);

  it("a route the app doesn't have is an error, not a guess", async () => {
    const r = await project(
      { "lib/server.ts": SERVER, "himaya.md": promise("/api/admin/nope") },
      ["SEC-01"],
      true,
    );
    expect(r.promises.map((p) => [p.status, p.reason])).toEqual([
      ["invalid", `there's no route "/api/admin/nope" in this app`],
    ]);
  }, 60_000);
});

describe("cases from the M5 independent review", () => {
  const GET_USER = `import { createClient } from "@/lib/server";\nexport async function getUser() {\n  const { data } = await createClient().auth.getUser();\n  return data.user;\n}\n`;
  const insert = (pre: string, imports = "") =>
    `${imports}import { createClient } from "@/lib/server";\nexport async function POST(req: Request) {\n  const body = await req.json();\n${pre}  await createClient().from("notes").insert({ text: body.text });\n  return Response.json({});\n}\n`;

  it("ACCESS-01: a helper must refuse, names resolve through imports, the matcher limits middleware, webhooks must prove the sender", async () => {
    const r = await project({
      "lib/server.ts": SERVER,
      "lib/user.ts": GET_USER,
      // Refuses itself under the same name, but the route imports the other one.
      "lib/strict.ts": `import { createClient } from "@/lib/server";\nexport async function requireUser() {\n  const { data } = await createClient().auth.getUser();\n  if (!data.user) throw new Error("login");\n  return data.user;\n}\n`,
      "lib/loose.ts": `export async function requireUser() {\n  return null;\n}\n`,
      // Reads the user but carries on whatever the answer.
      "app/api/a/route.ts": insert(
        `  const user = await getUser();\n  console.log(user);\n`,
        `import { getUser } from "@/lib/user";\n`,
      ),
      // Refuses on what the helper returned: fine.
      "app/api/b/route.ts": insert(
        `  const user = await getUser();\n  if (!user) return new Response(null, { status: 401 });\n`,
        `import { getUser } from "@/lib/user";\n`,
      ),
      "app/api/c/route.ts": insert(
        `  await requireUser();\n`,
        `import { requireUser } from "@/lib/loose";\n`,
      ),
      "app/api/d/route.ts": insert(
        `  await requireUser();\n`,
        `import { requireUser } from "@/lib/strict";\n`,
      ),
      // Middleware checks the login, but only for /dashboard.
      "middleware.ts": `import { createClient } from "@/lib/server";\nexport async function middleware() {\n  const { data } = await createClient().auth.getUser();\n  if (!data.user) return Response.redirect("/login");\n}\nexport const config = { matcher: ["/dashboard/:path*"] };\n`,
      "app/dashboard/notes/route.ts": insert(""),
      // Called "webhook" but nothing proves who sent it.
      "app/api/webhook/route.ts": insert(""),
      // A server action written inside a page.
      "app/notes/page.tsx": `import { createClient } from "@/lib/server";\nexport default function P() {\n  async function add(fd: FormData) {\n    "use server";\n    await createClient().from("notes").insert({ text: String(fd.get("t")) });\n  }\n  return <form action={add} />;\n}\n`,
    });
    expect(
      r.findings
        .filter((f) => f.checkId === "ACCESS-01")
        .map((f) => [f.location.file, f.severity === "low"])
        .sort(),
    ).toEqual([
      ["app/api/a/route.ts", false],
      ["app/api/c/route.ts", false],
      ["app/api/webhook/route.ts", false],
      ["app/dashboard/notes/route.ts", true],
      ["app/notes/page.tsx", false],
    ]);
  }, 180_000);

  it("ACCESS-02: route groups, a layout that only hides the link, user_metadata in a helper, and middleware that refuses non-admins", async () => {
    const r = await project({
      "lib/server.ts": SERVER,
      "lib/admin.ts": `import { createClient } from "@/lib/server";\nexport async function requireAdmin() {\n  const { data } = await createClient().auth.getUser();\n  if (data.user?.user_metadata.role !== "admin") redirect("/");\n}\nfunction redirect(_: string): never { throw new Error("r"); }\n`,
      "app/(admin)/users/page.tsx": `export default function P() { return <p>users</p>; }\n`,
      "app/admin/layout.tsx": `import { createClient } from "@/lib/server";\nexport default async function L({ children }: { children: React.ReactNode }) {\n  const { data } = await createClient().auth.getUser();\n  const isAdmin = data.user?.app_metadata.role === "admin";\n  return <div>{isAdmin ? <a href="/admin">Admin</a> : null}{children}</div>;\n}\n`,
      "app/admin/page.tsx": `export default function P() { return <p>admin</p>; }\n`,
      "app/admin/meta/page.tsx": `import { requireAdmin } from "@/lib/admin";\nexport default async function P() {\n  await requireAdmin();\n  return <p>meta</p>;\n}\n`,
    });
    expect(
      r.findings
        .filter((f) => f.checkId === "ACCESS-02")
        .map((f) => f.location.file)
        .sort(),
    ).toEqual(["app/(admin)/users/page.tsx", "app/admin/meta/page.tsx", "app/admin/page.tsx"]);
    const guarded = await project({
      "lib/server.ts": SERVER,
      "middleware.ts": `import { createClient } from "@/lib/server";\nexport async function middleware() {\n  const { data } = await createClient().auth.getUser();\n  if (data.user?.app_metadata.role !== "admin") return Response.redirect("/");\n}\nexport const config = { matcher: ["/admin/:path*"] };\n`,
      "app/admin/page.tsx": `export default function P() { return <p>admin</p>; }\n`,
    });
    expect(ids(guarded.findings)).toEqual([]);
  }, 180_000);

  it("ACCESS-03: server actions count, an owner filter from the request doesn't, and the admin client is found by what it is", async () => {
    const mig = `create table public.orders (id uuid primary key, user_id uuid not null references auth.users(id), total int);\nalter table public.orders enable row level security;\ncreate policy "own" on public.orders for select to authenticated using (user_id = (select auth.uid()));\n`;
    const r = await project({
      "lib/server.ts": SERVER,
      "lib/db.ts": `import { createClient } from "@supabase/supabase-js";\nexport const db = createClient("u", process.env.SUPABASE_SERVICE_ROLE_KEY ?? "");\n`,
      "supabase/migrations/1_init.sql": mig,
      "app/orders/actions.ts": `"use server";\nimport { createClient } from "@/lib/server";\nexport async function getOrder(id: string) {\n  const { data } = await createClient().from("orders").select("*").eq("id", id).single();\n  return data;\n}\n`,
      "app/api/o/[id]/route.ts": `import { createClient } from "@/lib/server";\nexport async function GET(req: Request, { params }: { params: { id: string } }) {\n  const uid = new URL(req.url).searchParams.get("user") ?? "";\n  const { data } = await createClient().from("orders").select("*").eq("id", params.id).eq("user_id", uid).single();\n  return Response.json(data);\n}\n`,
      "app/api/p/[id]/route.ts": `import { db } from "@/lib/db";\nexport async function GET(_r: Request, { params }: { params: { id: string } }) {\n  const { data } = await db.from("orders").select("*").eq("id", params.id).single();\n  return Response.json(data);\n}\n`,
    });
    expect(
      r.findings
        .filter((f) => f.checkId === "ACCESS-03")
        .map((f) => [f.location.file, f.severity === "low"])
        .sort(),
    ).toEqual([
      ["app/api/o/[id]/route.ts", true],
      ["app/api/p/[id]/route.ts", false],
      ["app/orders/actions.ts", true],
    ]);
  }, 180_000);

  it("ACCESS-04: a check that rejects // but not /\\ is still a finding", async () => {
    const r = await project({
      "app/a/route.ts": `import { NextResponse } from "next/server";\nexport async function GET(req: Request) {\n  const next = new URL(req.url).searchParams.get("next") ?? "/";\n  if (!next.startsWith("/") || next.startsWith("//")) return NextResponse.redirect("/");\n  return NextResponse.redirect(next);\n}\n`,
    });
    expect(ids(r.findings)).toEqual(["ACCESS-04"]);
  }, 120_000);

  it("INJ-01: fixed hosts, plain filters and enums are fine; raw filters, server-action args, headers, HTML, files and one call deep are found", async () => {
    const ok = await project({
      "lib/server.ts": SERVER,
      "app/api/a/route.ts": `export async function GET(req: Request) {\n  const q = new URL(req.url).searchParams.get("q") ?? "";\n  const r1 = await fetch(\`https://api.example.invalid/search?q=\${encodeURIComponent(q)}\`);\n  const r2 = await fetch(new URL("/api/x", req.url));\n  return Response.json([r1.status, r2.status]);\n}\n`,
      "app/api/b/route.ts": `import { createClient } from "@/lib/server";\nimport { z } from "zod";\nexport async function GET(req: Request) {\n  const s = new URL(req.url).searchParams.get("s") ?? "";\n  const status = z.enum(["open", "done"]).parse(s);\n  const { data } = await createClient().from("t").select("*").filter("status", "eq", s).textSearch("body", s).or(\`status.eq.\${status}\`);\n  return Response.json(data);\n}\n`,
    });
    expect(ids(ok.findings)).toEqual([]);
    const bad = await project({
      "lib/server.ts": SERVER,
      "lib/search.ts": `import { createClient } from "@/lib/server";\nexport async function search(term: string) {\n  return createClient().from("t").select("*").or(\`name.ilike.\${term}\`);\n}\n`,
      "app/api/a/route.ts": `import { createClient } from "@/lib/server";\nexport async function GET(req: Request) {\n  const ids = new URL(req.url).searchParams.get("ids") ?? "";\n  const { data } = await createClient().from("t").select("*").filter("id", "in", ids);\n  return Response.json(data);\n}\n`,
      "app/api/b/route.ts": `import { search } from "@/lib/search";\nexport async function GET(req: Request) {\n  return Response.json(await search(new URL(req.url).searchParams.get("q") ?? ""));\n}\n`,
      "app/api/c/route.ts": `export async function POST(request: Request) {\n  const { url } = await request.json();\n  return fetch(url);\n}\n`,
      "app/actions.ts": `"use server";\nimport postgres from "postgres";\nconst sql = postgres("");\nexport async function find(name: string) {\n  return sql.unsafe(\`select * from t where name = '\${name}'\`);\n}\n`,
      "app/api/d/route.ts": `import { headers } from "next/headers";\nimport { readFile } from "node:fs/promises";\nexport async function GET() {\n  const h = await headers();\n  return new Response(await readFile(\`/srv/\${h.get("x-file")}\`));\n}\n`,
      "app/p/page.tsx": `export default async function P({ searchParams }: { searchParams: { m?: string } }) {\n  return <div dangerouslySetInnerHTML={{ __html: searchParams.m ?? "" }} />;\n}\n`,
    });
    expect(
      bad.findings
        .filter((f) => f.checkId === "INJ-01")
        .map((f) => f.location.file)
        .sort(),
    ).toEqual([
      "app/actions.ts",
      "app/api/a/route.ts",
      "app/api/c/route.ts",
      "app/api/d/route.ts",
      "app/p/page.tsx",
      "lib/search.ts",
    ]);
  }, 180_000);
});

describe("admin-only-action promises: actions, static routes and the Pages Router", () => {
  const promise = (routes: string) =>
    profile(
      `promises:\n  - id: admin-only\n    says: "Only admins can do this."\n    kind: admin-only-action\n    routes: [${routes}]`,
    );
  const helper = `import { createClient } from "@/lib/server";\nexport async function requireAdmin() {\n  const { data } = await createClient().auth.getUser();\n  if (data.user?.app_metadata.role !== "admin") throw new Error("no");\n}\n`;

  it("a server action the page imports must check too; a static route wins over a dynamic one; Pages Router pages count", async () => {
    const files = {
      "lib/server.ts": SERVER,
      "lib/admin.ts": helper,
      "app/refunds/actions.ts": `"use server";\nexport async function refund(id: string) {\n  return id;\n}\n`,
      "app/refunds/page.tsx": `import { requireAdmin } from "@/lib/admin";\nimport { refund } from "./actions";\nexport default async function P() {\n  await requireAdmin();\n  return <form action={refund.bind(null, "x")} />;\n}\n`,
      "app/api/orders/new/route.ts": `import { requireAdmin } from "@/lib/admin";\nexport async function POST() {\n  await requireAdmin();\n  return Response.json({});\n}\n`,
      "app/api/orders/[id]/route.ts": `export async function POST() {\n  return Response.json({});\n}\n`,
      "pages/staff.tsx": `export default function Staff() { return <p>staff</p>; }\n`,
    };
    const status = async (routes: string) =>
      (await project({ ...files, "himaya.md": promise(routes) }, ["SEC-01"], true)).promises.map(
        (p) => [p.status, p.firstFailure],
      );
    expect(await status("/refunds")).toEqual([
      [
        "broken",
        "a signed-in user who isn't an admin could call the server action refund on /refunds",
      ],
    ]);
    expect(await status("/api/orders/new")).toEqual([["kept", undefined]]);
    expect(await status("/staff")).toEqual([
      ["broken", "a signed-in user who isn't an admin could open /staff"],
    ]);
  }, 240_000);
});
