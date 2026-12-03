/**
 * M7: HARD-01 to HARD-09. Each check: detects (the planted fixture case), does not detect
 * (secure-store, the other fixtures and look-alikes), and the guard rules from CHECKS.md
 * ("Not a finding when"). The per-check "fixed" case arrives with fixes in M9; secure-store
 * stands in until then (DECISIONS).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { scan, type ScanResult } from "../../src/engine/scan.js";
import type { Finding } from "../../src/engine/finding.js";
import { fixtureFor } from "../helpers/fixture-scans.js";

/** A key header assembled at run time, so this repository never holds one whole. */
const PEM = (edge: string) => `-----${edge} ${["PRIVATE", "KEY"].join(" ")}-----`;

const HARD = [
  "HARD-01",
  "HARD-02",
  "HARD-03",
  "HARD-04",
  "HARD-05",
  "HARD-06",
  "HARD-07",
  "HARD-08",
  "HARD-09",
];
const PKG = JSON.stringify({
  dependencies: { next: "14.2.25", "@supabase/supabase-js": "2.45.0" },
});
const HEADERS = `const h = [\n  { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },\n  { key: "X-Content-Type-Options", value: "nosniff" },\n  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },\n  { key: "Strict-Transport-Security", value: "max-age=63072000" },\n  { key: "Permissions-Policy", value: "camera=()" },\n];\nexport default { async headers() { return [{ source: "/:path*", headers: h }]; } };\n`;

async function fixture(name: string, checks: readonly string[] = HARD): Promise<Finding[]> {
  return fixtureFor(name, checks);
}

async function project(files: Record<string, string>, checks = HARD): Promise<ScanResult> {
  const d = mkdtempSync(join(tmpdir(), "himaya-m7-"));
  try {
    for (const [p, t] of Object.entries({
      "package.json": PKG,
      "next.config.ts": HEADERS,
      ...files,
    })) {
      mkdirSync(dirname(join(d, p)), { recursive: true });
      writeFileSync(join(d, p), t);
    }
    return await scan(d, { online: false, checks });
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
}
const found = (r: ScanResult | Finding[]) =>
  ("findings" in r ? r.findings : r)
    .map((f) => [f.checkId, f.location.file])
    .sort((a, b) => a.join().localeCompare(b.join()));
const profile = (yaml: string) => `# App\n\n\`\`\`yaml\n${yaml}\n\`\`\`\n`;
const SERVER = `import { createClient as make } from "@supabase/supabase-js";\nexport function createClient() { return make("u", "k"); }\n`;

describe.concurrent("M7 detects the planted cases and stays quiet elsewhere", () => {
  it("vulnerable-store: every planted HARD case, in the plain sentences", async () => {
    const f = await fixture("vulnerable-store");
    const at = (id: string) => f.filter((x) => x.checkId === id).map((x) => x.location.file);
    expect(at("HARD-01")).toEqual(["next.config.ts"]);
    expect(at("HARD-04")).toEqual(["next.config.ts"]);
    // Planted: contact, send-code and checkout. verify-code is a real extra: codes can be guessed without a limit.
    expect(at("HARD-02").sort()).toEqual([
      "app/api/auth/send-code/route.ts",
      "app/api/auth/verify-code/route.ts",
      "app/api/checkout/route.ts",
      "app/api/contact/route.ts",
    ]);
    // Planted: contact. The rest read the body unchecked too (the shop's other weaknesses sit on them).
    expect(at("HARD-03").sort()).toEqual([
      "app/admin/actions.ts",
      "app/api/assistant/route.ts",
      "app/api/auth/send-code/route.ts",
      "app/api/auth/verify-code/route.ts",
      "app/api/checkout/route.ts",
      "app/api/contact/route.ts",
      // The Stripe webhook is PAY-02's (M7e): once signed, its data comes from Stripe.
    ]);
    expect(at("HARD-05")).toEqual(["app/api/razorpay/webhook/route.ts"]);
    expect(at("HARD-06")).toEqual(["app/api/orders/[id]/route.ts"]);
    // Planted: admin actions, verify-code and the webhook; the rest are real unrecorded refusals and code requests.
    expect(at("HARD-07").sort()).toEqual([
      "app/admin/actions.ts",
      "app/api/ai/describe/route.ts",
      "app/api/auth/send-code/route.ts",
      "app/api/auth/verify-code/route.ts",
      "app/api/razorpay/webhook/route.ts",
      "app/api/team-notes/search/route.ts",
    ]);
    expect(at("HARD-08")).toEqual(["app/api/auth/send-code/route.ts"]);
    const by = (id: string) => f.find((x) => x.checkId === id);
    expect(by("HARD-01")?.title).toBe("Your site is missing standard browser protections.");
    expect(
      f.find(
        (x) => x.checkId === "HARD-02" && x.location.file === "app/api/auth/send-code/route.ts",
      )?.title,
    ).toBe("Someone can send thousands of login codes automatically.");
    expect([by("HARD-08")?.title, by("HARD-08")?.severity]).toEqual([
      "Login codes or links can be guessed.",
      "high",
    ]);
    // Webhooks are signed by the provider: no rate limit expected there.
    expect(at("HARD-02")).not.toContain("app/api/razorpay/webhook/route.ts");
  }, 180_000);

  it("internal-tool: the served .env file and database dump, critical; the listed public files are fine", async () => {
    const f = await fixture("internal-tool", ["HARD-09"]);
    expect(f.map((x) => [x.location.file, x.severity, x.title])).toEqual([
      [
        "public/.env.production",
        "critical",
        "Anyone can download your .env file from your website.",
      ],
      [
        "public/backup-2026.sql",
        "critical",
        "Anyone can download your database file from your website.",
      ],
    ]);
    // The secret's value never appears, only the file's name.
    expect(JSON.stringify(f)).not.toMatch(/fake-service-role-key/);
  }, 120_000);

  it("finds nothing in secure-store, social-app, clinic-app, shield-store or injection-store", async () => {
    for (const name of [
      "secure-store",
      "social-app",
      "clinic-app",
      "shield-store",
      "injection-store",
    ])
      expect(found(await fixture(name)), name).toEqual([]);
  }, 400_000);
});

describe.concurrent("guard rules (Not a finding when)", () => {
  it("HARD-01 and HARD-04: host config counts, only the missing headers are named, maps off are fine", async () => {
    const host = await project(
      {
        "next.config.ts": `export default { productionBrowserSourceMaps: false };\n`,
        "vercel.json": JSON.stringify({
          headers: [
            {
              source: "/(.*)",
              headers: [
                { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
                { key: "X-Content-Type-Options", value: "nosniff" },
                { key: "Referrer-Policy", value: "no-referrer" },
                { key: "Strict-Transport-Security", value: "max-age=1" },
                { key: "Permissions-Policy", value: "camera=()" },
              ],
            },
          ],
        }),
      },
      ["HARD-01", "HARD-04"],
    );
    expect(found(host)).toEqual([]);
    const partial = await project(
      {
        "next.config.ts": HEADERS.replace(/.*Permissions-Policy.*\n/, "").replace(
          /.*Referrer-Policy.*\n/,
          "",
        ),
      },
      ["HARD-01"],
    );
    expect(partial.findings.map((f) => f.explanation.split(".")[0])).toEqual([
      "No configuration sets these headers: Referrer-Policy, Permissions-Policy",
    ]);
    // A report-only policy alone doesn't stop framing.
    const reportOnly = await project(
      {
        "next.config.ts": HEADERS.replace(
          '"Content-Security-Policy"',
          '"Content-Security-Policy-Report-Only"',
        ),
      },
      ["HARD-01"],
    );
    expect(reportOnly.findings.map((f) => f.evidence.text)).toEqual([
      "Content-Security-Policy (frame-ancestors)",
    ]);
  }, 180_000);

  it("HARD-02: a limiter in the handler, a helper or middleware counts; a query's .limit(1), webhooks and signed-in forms are not limiters or forms", async () => {
    const form = (pre: string, imports = "") =>
      `${imports}import { createClient } from "@/lib/server";\nexport async function POST(req: Request) {\n${pre}  const body = await req.json();\n  if (typeof body.text !== "string") return new Response(null, { status: 400 });\n  await createClient().from("messages").insert({ text: body.text });\n  return Response.json({});\n}\n`;
    const r = await project(
      {
        "lib/server.ts": SERVER,
        "lib/limit.ts": `const hits = new Map<string, number>();\nexport function rateLimit(key: string) { const n = (hits.get(key) ?? 0) + 1; hits.set(key, n); return n <= 5; }\nexport async function guard(req: Request) { if (!rateLimit(req.headers.get("x-forwarded-for") ?? "")) throw new Error("slow down"); }\n`,
        "app/api/a/route.ts": form(
          `  if (!rateLimit("a")) return new Response(null, { status: 429 });\n`,
          `import { rateLimit } from "@/lib/limit";\n`,
        ),
        "app/api/b/route.ts": form(
          `  await guard(req);\n`,
          `import { guard } from "@/lib/limit";\n`,
        ),
        "app/api/c/route.ts": form(
          `  await createClient().from("messages").select("id").limit(1);\n`,
        ),
        "app/api/d/route.ts": `import { createClient } from "@/lib/server";\nexport async function POST(req: Request) {\n  const s = createClient();\n  const { data } = await s.auth.getUser();\n  if (!data.user) return new Response(null, { status: 401 });\n  const body = await req.json();\n  if (typeof body.text !== "string") return new Response(null, { status: 400 });\n  await s.from("notes").insert({ text: body.text, user_id: data.user.id });\n  return Response.json({});\n}\n`,
      },
      ["HARD-02"],
    );
    expect(found(r)).toEqual([["HARD-02", "app/api/c/route.ts"]]);
    const viaMiddleware = await project(
      {
        "lib/server.ts": SERVER,
        "middleware.ts": `import { Ratelimit } from "@upstash/ratelimit";\nconst ratelimit = new Ratelimit({ limiter: Ratelimit.slidingWindow(5, "1 m") });\nexport async function middleware(req: Request) {\n  const { success } = await ratelimit.limit(req.headers.get("x-forwarded-for") ?? "");\n  if (!success) return new Response(null, { status: 429 });\n}\nexport const config = { matcher: ["/api/:path*"] };\n`,
        "app/api/c/route.ts": form(""),
      },
      ["HARD-02"],
    );
    expect(found(viaMiddleware)).toEqual([]);
  }, 180_000);

  it("HARD-03: the whole input through a schema, explicit type checks, or a callee that parses are fine", async () => {
    const r = await project(
      {
        "lib/server.ts": SERVER,
        "app/api/a/route.ts": `import { z } from "zod";\nconst In = z.object({ text: z.string().max(500) });\nexport async function POST(req: Request) {\n  const parsed = In.safeParse(await req.json());\n  if (!parsed.success) return new Response(null, { status: 400 });\n  return Response.json(parsed.data);\n}\n`,
        "app/api/b/route.ts": `export async function POST(req: Request) {\n  const body = await req.json();\n  if (typeof body.n !== "number") return new Response(null, { status: 400 });\n  return Response.json({ n: body.n });\n}\n`,
        "app/x/actions.ts": `"use server";\nimport { z } from "zod";\nexport async function save(id: string) {\n  const v = z.string().uuid().parse(id);\n  return v;\n}\n`,
        "app/x/page.tsx": `import { save } from "./actions";\nexport default function P() {\n  return <form action={async (fd: FormData) => { "use server"; await save(String(fd.get("id"))); }} />;\n}\n`,
        "app/api/c/route.ts": `export async function POST(req: Request) {\n  const { name } = await req.json();\n  return Response.json({ hello: name });\n}\n`,
      },
      ["HARD-03"],
    );
    expect(r.findings.map((f) => [f.location.file, f.explanation.split(",")[0]])).toEqual([
      [
        "app/api/c/route.ts",
        "app/api/c/route.ts uses `name` from the request without checking it first",
      ],
    ]);
  }, 180_000);

  it("HARD-05: IDs, event types and logSafe are fine; payloads, user details, headers and secret env vars aren't", async () => {
    const r = await project(
      {
        "lib/log.ts": `export function logSafe(m: string, d: Record<string, unknown>) {\n  console.info(m, Object.keys(d));\n}\n`,
        "app/api/a/route.ts": `import { logSafe } from "@/lib/log";\nexport async function POST(req: Request) {\n  const event = await req.json();\n  console.log("event", event.event, event.id);\n  logSafe("got", { event });\n  const user = { id: "u1" };\n  console.info("user", user.id);\n  return Response.json({});\n}\n`,
        "app/api/b/route.ts": `export async function POST(req: Request) {\n  console.log(req.headers);\n  return Response.json({});\n}\n`,
        "app/api/c/route.ts": `export async function GET() {\n  console.log("key", process.env.STRIPE_SECRET_KEY);\n  return Response.json({});\n}\n`,
        "app/api/d/route.ts": `export async function POST(req: Request) {\n  const user = await req.json();\n  console.error(\`signup failed for \${user.email}\`);\n  return Response.json({});\n}\n`,
      },
      ["HARD-05"],
    );
    expect(found(r)).toEqual([
      ["HARD-05", "app/api/b/route.ts"],
      ["HARD-05", "app/api/c/route.ts"],
      ["HARD-05", "app/api/d/route.ts"],
    ]);
  }, 180_000);

  it("HARD-06: a message from the app's own list is fine; the raw error object or a caught message isn't", async () => {
    const r = await project(
      {
        "lib/server.ts": SERVER,
        "app/api/a/route.ts": `import { createClient } from "@/lib/server";\nconst MESSAGES = { failed: "Something went wrong" };\nexport async function GET() {\n  const { error } = await createClient().from("t").select("*");\n  if (error) return Response.json({ error: MESSAGES.failed }, { status: 500 });\n  return Response.json({});\n}\n`,
        "app/api/b/route.ts": `import { createClient } from "@/lib/server";\nexport async function GET() {\n  const { data, error } = await createClient().from("t").select("*");\n  if (error) return Response.json({ error }, { status: 500 });\n  return Response.json(data);\n}\n`,
        "app/api/c/route.ts": `export async function POST() {\n  try {\n    throw new Error("x");\n  } catch (err) {\n    return new Response(\`failed: \${err}\`, { status: 500 });\n  }\n}\n`,
      },
      ["HARD-06"],
    );
    expect(found(r)).toEqual([
      ["HARD-06", "app/api/b/route.ts"],
      ["HARD-06", "app/api/c/route.ts"],
    ]);
  }, 180_000);

  it("HARD-07: a helper that records the refusal, Sentry, and logged catch blocks are fine", async () => {
    const r = await project(
      {
        "lib/server.ts": SERVER,
        "lib/auth.ts": `import { createClient } from "@/lib/server";\nimport { securityEvent } from "@/lib/events";\nexport async function requireUser() {\n  const { data } = await createClient().auth.getUser();\n  if (!data.user) { securityEvent("permission.denied"); return null; }\n  return data.user;\n}\n`,
        "lib/events.ts": `export function securityEvent(type: string) {\n  console.info("security", type);\n}\n`,
        "app/api/a/route.ts": `import { requireUser } from "@/lib/auth";\nexport async function GET() {\n  const user = await requireUser();\n  if (!user) return Response.json({}, { status: 401 });\n  return Response.json({});\n}\n`,
        "app/api/b/route.ts": `import * as Sentry from "@sentry/nextjs";\nimport { createClient } from "@/lib/server";\nexport async function GET() {\n  const { data } = await createClient().auth.getUser();\n  if (!data.user) {\n    Sentry.captureMessage("denied");\n    return Response.json({}, { status: 401 });\n  }\n  return Response.json({});\n}\n`,
        "app/api/c/route.ts": `import { createClient } from "@/lib/server";\nexport async function GET() {\n  const { data } = await createClient().auth.getUser();\n  if (!data.user) return Response.json({}, { status: 401 });\n  return Response.json({});\n}\n`,
        "app/api/stripe/webhook/route.ts": `import Stripe from "stripe";\nexport async function POST(req: Request) {\n  try {\n    new Stripe("k").webhooks.constructEvent(await req.text(), req.headers.get("stripe-signature") ?? "", "s");\n  } catch {\n    return new Response(null, { status: 400 });\n  }\n  if ("checkout.session.completed") return Response.json({});\n  return Response.json({});\n}\n`,
      },
      ["HARD-07"],
    );
    expect(r.findings.map((f) => [f.location.file, f.explanation.split(",")[0]]).sort()).toEqual([
      [
        "app/api/c/route.ts",
        "app/api/c/route.ts refuses a request (not signed in or not allowed) without recording it",
      ],
      [
        "app/api/stripe/webhook/route.ts",
        "app/api/stripe/webhook/route.ts rejects a message with a bad signature without recording it",
      ],
    ]);
  }, 180_000);

  it("HARD-08: secure randomness, React keys, bcrypt, fixed JWT algorithms and timingSafeEqual are fine", async () => {
    const r = await project(
      {
        "lib/ok.ts": `import { randomUUID, randomBytes, timingSafeEqual } from "node:crypto";\nimport bcrypt from "bcryptjs";\nimport jwt from "jsonwebtoken";\nexport const token = randomBytes(32).toString("hex");\nexport const inviteId = randomUUID();\nexport const hash = (password: string) => bcrypt.hash(password, 12);\nexport const check = (t: string) => jwt.verify(t, process.env.JWT_SECRET ?? "", { algorithms: ["HS256"] });\nexport const same = (a: Buffer, b: Buffer) => timingSafeEqual(a, b);\nexport const shuffle = <T,>(xs: T[]) => xs.sort(() => Math.random() - 0.5);\n`,
        "components/list.tsx": `export function L({ xs }: { xs: string[] }) {\n  return <ul>{xs.map((x) => <li key={Math.random()}>{x}</li>)}</ul>;\n}\n`,
      },
      ["HARD-08"],
    );
    expect(found(r)).toEqual([]);
    const bad = await project(
      {
        "lib/a.ts": `export const resetToken = Math.random().toString(36).slice(2);\n`,
        "lib/b.ts": `import { createHash } from "node:crypto";\nexport const hashPassword = (password: string) => createHash("sha256").update(password).digest("hex");\n`,
        "lib/c.ts": `import jwt from "jsonwebtoken";\nexport const who = (t: string) => jwt.decode(t);\n`,
        "lib/d.ts": `import jwt from "jsonwebtoken";\nexport const check = (t: string) => jwt.verify(t, process.env.JWT_SECRET ?? "");\n`,
        "lib/e.ts": `import jwt from "jsonwebtoken";\nexport const sign = (u: { id: string; email: string }) => jwt.sign({ userId: u.id, email: u.email }, "my-super-secret-value", { algorithm: "HS256" });\n`,
        "lib/f.ts": `export const ok = (signature: string, expected: string) => signature === expected;\n`,
      },
      ["HARD-08"],
    );
    expect(bad.findings.map((f) => [f.location.file, f.title, f.severity])).toEqual([
      ["lib/a.ts", "Login codes or links can be guessed.", "high"],
      ["lib/b.ts", "Passwords are stored in a way that's easy to crack.", "high"],
      [
        "lib/d.ts",
        "Login tokens are checked without fixing which signing methods are allowed.",
        "medium",
      ],
      ["lib/e.ts", "A signing secret is written in your code.", "medium"],
      ["lib/f.ts", "Secret values are compared in a way that can leak them.", "medium"],
    ]);
    // jwt.decode counts only when nothing in the app verifies tokens (lib/d.ts does, above).
    const decodeOnly = await project(
      {
        "lib/c.ts": `import jwt from "jsonwebtoken";\nexport const who = (t: string) => jwt.decode(t);\n`,
      },
      ["HARD-08"],
    );
    expect(decodeOnly.findings.map((f) => [f.title, f.severity])).toEqual([
      ["Your app trusts login tokens without checking their signature.", "high"],
    ]);
    // The hardcoded secret's value never appears in the report.
    expect(JSON.stringify(bad.findings)).not.toMatch(/my-super-secret-value/);
  }, 180_000);

  it("HARD-09: placeholders in .env.example, listed public files, and tokens-free .npmrc are fine; committed build output and a served project root count", async () => {
    const r = await project(
      {
        "public/.env.example": `STRIPE_SECRET_KEY=your-key-here\n`,
        "public/open-data.sql": `insert into regions values ('North');\n`,
        "public/.npmrc": `registry=https://registry.npmjs.org/\n`,
        "dist/backup.zip": `not really a zip`,
        "himaya.md": profile(
          'public_files:\n  - path: public/open-data.sql\n    reason: "A public dataset download."',
        ),
      },
      ["HARD-09"],
    );
    expect(r.findings.map((f) => [f.location.file, f.severity])).toEqual([
      ["dist/backup.zip", "high"],
    ]);
    // express.static(".") serves the project root: its .git folder always, top-level dotfiles only with dotfiles: "allow".
    const root = (opts: string) =>
      project(
        {
          "server.js": `const express = require("express");\nconst app = express();\napp.use(express.static("."${opts}));\n`,
          ".git/config": `[core]\n`,
          ".env": `DATABASE_URL=postgres://u:realpassword123@db.example.invalid/x\n`,
        },
        ["HARD-09"],
      );
    expect((await root("")).findings.map((f) => [f.location.file, f.severity])).toEqual([
      [".git", "high"],
    ]);
    expect(
      (await root(`, { dotfiles: "allow" }`)).findings.map((f) => [f.location.file, f.severity]),
    ).toEqual([
      [".env", "critical"],
      [".git", "high"],
    ]);
  }, 180_000);
});

describe.concurrent("cases from the M7 independent review", () => {
  it("HARD-01 and HARD-04 ignore comments", async () => {
    const r = await project(
      {
        "next.config.ts": `// TODO: Strict-Transport-Security, X-Content-Type-Options, Referrer-Policy, Permissions-Policy, Content-Security-Policy frame-ancestors\n// productionBrowserSourceMaps: true\nexport default {};\n`,
      },
      ["HARD-01", "HARD-04"],
    );
    expect(found(r)).toEqual([["HARD-01", "next.config.ts"]]);
  }, 120_000);

  it("HARD-02: a query limit on a table named with 'rate' isn't a limiter; email-only contact forms count; a global middleware limiter covers server actions", async () => {
    const r = await project(
      {
        "lib/server.ts": SERVER,
        "app/api/a/route.ts": `import { createClient } from "@/lib/server";\nexport async function POST(req: Request) {\n  await createClient().from("generated_images").select("id").eq("status", "moderated").limit(1);\n  const { text } = await req.json();\n  if (typeof text !== "string") return new Response(null, { status: 400 });\n  await createClient().from("messages").insert({ text });\n  return Response.json({});\n}\n`,
        "app/api/b/route.ts": `import { Resend } from "resend";\nexport async function POST(req: Request) {\n  const { text } = await req.json();\n  if (typeof text !== "string") return new Response(null, { status: 400 });\n  await new Resend("k").emails.send({ from: "a", to: "b", subject: "c", text });\n  return Response.json({});\n}\n`,
      },
      ["HARD-02"],
    );
    expect(found(r)).toEqual([
      ["HARD-02", "app/api/a/route.ts"],
      ["HARD-02", "app/api/b/route.ts"],
    ]);
    const actions = await project(
      {
        "lib/server.ts": SERVER,
        "middleware.ts": `import { Ratelimit } from "@upstash/ratelimit";\nconst ratelimit = new Ratelimit({});\nexport async function middleware(req: Request) {\n  const { success } = await ratelimit.limit("ip");\n  if (!success) return new Response(null, { status: 429 });\n}\n`,
        "app/login/actions.ts": `"use server";\nimport { z } from "zod";\nimport { createClient } from "@/lib/server";\nexport async function login(email: string, password: string) {\n  const v = z.object({ email: z.string(), password: z.string() }).parse({ email, password });\n  return createClient().auth.signInWithPassword(v);\n}\n`,
        "app/login/page.tsx": `import { login } from "./actions";\nexport default function P() { return <form action={async () => { "use server"; await login("a", "b"); }} />; }\n`,
      },
      ["HARD-02"],
    );
    expect(found(actions)).toEqual([]);
  }, 180_000);

  it("HARD-03: a typeof on one field, Date.parse or a callee that parses something else don't validate the input", async () => {
    const r = await project(
      {
        "lib/server.ts": SERVER,
        "lib/other.ts": `import { z } from "zod";\nexport function save(x: unknown) {\n  z.string().parse("constant");\n  return x;\n}\n`,
        "app/api/a/route.ts": `import { createClient } from "@/lib/server";\nexport async function POST(req: Request) {\n  const body = await req.json();\n  if (typeof body.email !== "string") return new Response(null, { status: 400 });\n  await createClient().from("profiles").update({ email: body.email, role: body.role });\n  return Response.json({});\n}\n`,
        "app/api/b/route.ts": `export async function POST(req: Request) {\n  const body = await req.json();\n  return Response.json({ when: Date.parse(body.when) });\n}\n`,
        "app/api/c/route.ts": `import { save } from "@/lib/other";\nexport async function POST(req: Request) {\n  const body = await req.json();\n  return Response.json(save(body));\n}\n`,
      },
      ["HARD-03"],
    );
    expect(found(r)).toEqual([
      ["HARD-03", "app/api/a/route.ts"],
      ["HARD-03", "app/api/b/route.ts"],
      ["HARD-03", "app/api/c/route.ts"],
    ]);
  }, 180_000);

  it("HARD-05: whole request values are found whatever they're called; descriptive fields and process.env names are told apart", async () => {
    const r = await project(
      {
        "app/api/a/route.ts": `export async function POST(req: Request) {\n  const data = await req.json();\n  console.log("Received", data);\n  return Response.json({});\n}\n`,
        "app/api/b/route.ts": `export async function POST(req: Request) {\n  console.log(await req.json());\n  return Response.json({});\n}\n`,
        "app/api/c/route.ts": `export async function GET() {\n  console.log(process.env);\n  return Response.json({});\n}\n`,
        "app/api/d/route.ts": `export async function GET() {\n  const s = { sessionExpired: true, tokensUsed: 3 };\n  const user = { passwordUpdatedAt: "x", isAdmin: false };\n  const pm = { cardBrand: "visa" };\n  console.info(s.sessionExpired, s.tokensUsed, user.passwordUpdatedAt, user.isAdmin, pm.cardBrand);\n  return Response.json({});\n}\n`,
      },
      ["HARD-05"],
    );
    expect(found(r)).toEqual([
      ["HARD-05", "app/api/a/route.ts"],
      ["HARD-05", "app/api/b/route.ts"],
      ["HARD-05", "app/api/c/route.ts"],
    ]);
  }, 180_000);

  it("HARD-06: a bare error object and a cast error's message are found", async () => {
    const r = await project(
      {
        "lib/server.ts": SERVER,
        "app/api/a/route.ts": `import { NextResponse } from "next/server";\nimport { createClient } from "@/lib/server";\nexport async function GET() {\n  const { error } = await createClient().from("t").select("*");\n  if (error) return NextResponse.json(error, { status: 500 });\n  return NextResponse.json({});\n}\n`,
        "app/api/b/route.ts": `export async function POST() {\n  try {\n    throw new Error("x");\n  } catch (error) {\n    return Response.json({ message: (error as Error).message }, { status: 500 });\n  }\n}\n`,
      },
      ["HARD-06"],
    );
    expect(found(r)).toEqual([
      ["HARD-06", "app/api/a/route.ts"],
      ["HARD-06", "app/api/b/route.ts"],
    ]);
  }, 180_000);

  it("HARD-07: missing form fields aren't permission denials, and a 400 for bad input isn't a failed login", async () => {
    const r = await project(
      {
        "app/api/signup/route.ts": `export async function POST(req: Request) {\n  const { username, author } = (await req.json()) as { username?: string; author?: string };\n  if (!username) throw new Error("Username is required");\n  if (!author) throw new Error("Author is required");\n  return Response.json({});\n}\n`,
        "app/api/login/route.ts": `export async function POST(req: Request) {\n  const { password } = (await req.json()) as { password?: string };\n  if (!password) return Response.json({ error: "Invalid input" }, { status: 400 });\n  return Response.json({});\n}\n`,
      },
      ["HARD-07"],
    );
    expect(found(r)).toEqual([]);
  }, 120_000);

  it("HARD-08: Gravatar md5 of an email and sha256 of a reset token aren't password hashing; a fallback signing secret is", async () => {
    const r = await project(
      {
        "lib/a.ts": `import { createHash } from "node:crypto";\nexport function avatar(form: { email: string; password: string }) {\n  const { email, password } = form;\n  void password;\n  return createHash("md5").update(email.trim().toLowerCase()).digest("hex");\n}\n`,
        "app/api/forgot-password/route.ts": `import { createHash, randomBytes } from "node:crypto";\nexport async function POST() {\n  const resetToken = randomBytes(32).toString("hex");\n  const stored = createHash("sha256").update(resetToken).digest("hex");\n  return Response.json({ link: "/reset-password?t=" + resetToken, stored });\n}\n`,
        "lib/jwt.ts": `import jwt from "jsonwebtoken";\nconst SECRET = process.env.JWT_SECRET || "dev-secret-change-me";\nexport const check = (t: string) => jwt.verify(t, SECRET, { algorithms: ["HS256"] });\n`,
      },
      ["HARD-08"],
    );
    expect(r.findings.map((f) => [f.location.file, f.title])).toEqual([
      ["lib/jwt.ts", "A signing secret is written in your code."],
    ]);
    expect(JSON.stringify(r.findings)).not.toMatch(/dev-secret-change-me/);
  }, 120_000);

  it("HARD-09: Keynote .key files, public certificates and SQL with dates are told apart from keys and personal data", async () => {
    const r = await project(
      {
        "public/slides.key": `not a private key, a Keynote file`,
        "public/cert.pem": `-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n`,
        "public/server.pem": `${PEM("BEGIN")}\nMIIE\n${PEM("END")}\n`,
        "public/events.sql": `insert into events values ('2026-01-01 10:00:00'), ('2026-01-02');\n`,
      },
      ["HARD-09"],
    );
    expect(r.findings.map((f) => [f.location.file, f.severity]).sort()).toEqual([
      ["public/events.sql", "high"],
      // A private key is itself a secret.
      ["public/server.pem", "critical"],
    ]);
  }, 120_000);
});

describe.concurrent("HARD-09 reads code, not comments (M12 self-audit)", () => {
  it("a comment naming express.static('.') doesn't make the project root a served folder", async () => {
    const r = await project(
      {
        "server.js": `// express.static(".") would serve the project root\nexport const x = 1;\n`,
        ".git/HEAD": "ref: refs/heads/main\n",
      },
      ["HARD-09"],
    );
    expect(r.findings).toEqual([]);
  });
});

describe.concurrent("HARD-09 comment stripping keeps strings (M12 review)", () => {
  it("a /* inside a string isn't a comment, so the code after it still counts", async () => {
    const { withoutComments } = await import("../../src/packs/core/checks/hard09.js");
    expect(withoutComments('const p = "api/*"; app.use(express.static(".")); // x */')).toBe(
      'const p = "api/*"; app.use(express.static(".")); ',
    );
    expect(withoutComments("a /* b */ c // d\ne")).toBe("a  c \ne");
    // Quotes inside a regex literal aren't strings (HARD-09's own built code has one).
    expect(withoutComments('const re = /["\'`]/; // express.static(".")\nx();')).toBe(
      "const re = /[\"'`]/; \nx();",
    );
    expect(withoutComments("const half = a / 2; // note\n")).toBe("const half = a / 2; \n");
  });
});
