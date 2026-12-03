/**
 * M7b: AI-01, AI-02, AI-03 and AI-05, the `ai-asks-first` promise (fed by AI-03 and AI-05) and AI
 * tools as hunt surfaces. Each check: detects (the planted fixture case), does not detect
 * (secure-store, the other fixtures and look-alikes), and the guard rules from CHECKS.md.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { createContext, scan, type ScanResult } from "../../src/engine/scan.js";
import type { Finding } from "../../src/engine/finding.js";
import { surfaces } from "../../src/hunt/surfaces.js";
import { tempFixture } from "../helpers/fixture.js";
import { fixtureFor } from "../helpers/fixture-scans.js";

const AI = ["AI-01", "AI-02", "AI-03", "AI-05"];
const PKG = JSON.stringify({
  dependencies: {
    next: "14.2.25",
    "@supabase/supabase-js": "2.45.0",
    openai: "4.60.0",
    ai: "4.0.0",
    zod: "3.23.8",
  },
});

async function fixture(name: string): Promise<Finding[]> {
  return fixtureFor(name, AI);
}

async function project(
  files: Record<string, string>,
  checks = AI,
  promises = false,
): Promise<ScanResult> {
  const d = mkdtempSync(join(tmpdir(), "himaya-m7b-"));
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
const found = (r: ScanResult | Finding[]) =>
  ("findings" in r ? r.findings : r)
    .map((f) => [f.checkId, f.location.file])
    .sort((a, b) => a.join().localeCompare(b.join()));
const SERVER = `import { createClient as make } from "@supabase/supabase-js";\nexport function createClient() { return make("u", "k"); }\n`;
const ADMIN = `import { createClient } from "@supabase/supabase-js";\nexport const supabaseAdmin = createClient("u", process.env.SUPABASE_SERVICE_ROLE_KEY ?? "");\n`;
const OPENAI = `import OpenAI from "openai";\nexport const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });\n`;
const LIMIT = `const hits = new Map<string, number>();\nexport function rateLimit(k: string) { const n = (hits.get(k) ?? 0) + 1; hits.set(k, n); return n <= 5; }\nexport async function useDailyBudget(k: string) { return k.length > 0; }\n`;

describe.concurrent("M7b detects the planted cases and stays quiet elsewhere", () => {
  it("vulnerable-store: the open assistant, the raw-HTML summary, two risky tools and the three powers together", async () => {
    const f = await fixture("vulnerable-store");
    expect(found(f)).toEqual([
      ["AI-01", "app/api/assistant/route.ts"],
      ["AI-02", "app/products/[id]/AiSummary.tsx"],
      ["AI-03", "lib/assistant/tools.ts"],
      ["AI-03", "lib/assistant/tools.ts"],
      ["AI-05", "app/api/assistant/route.ts"],
    ]);
    const by = (id: string) => f.filter((x) => x.checkId === id);
    expect(by("AI-01")[0]?.title).toBe(
      "Anyone can use your AI feature as much as they like, and you pay for it.",
    );
    expect(by("AI-01")[0]?.fix.humanStep).toBe(
      "Set a hard monthly spend limit in your OpenAI dashboard. Himaya can't see or change it.",
    );
    expect(
      by("AI-03")
        .map((x) => x.title)
        .sort(),
    ).toEqual([
      "Someone could talk your AI assistant into changing someone else's order.",
      "Someone could talk your AI assistant into refunding or sending money.",
    ]);
    expect([by("AI-05")[0]?.severity, by("AI-05")[0]?.title]).toEqual([
      "critical",
      "Your AI assistant reads things strangers write, can see private data, and can act on its own. A planted message could make it leak data or send money.",
    ]);
  }, 180_000);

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
  const route = (pre: string, imports = "") =>
    `${imports}import { openai } from "@/lib/openai";\nexport async function POST(req: Request) {\n${pre}  const { q } = await req.json();\n  const r = await openai.chat.completions.create({ model: "m", max_tokens: 100, messages: [{ role: "user", content: String(q) }] });\n  return Response.json({ a: r.choices[0]?.message.content });\n}\n`;

  it("AI-01: signed in and limited is fine; a public demo needs a limit and a usage cap; admin-only actions are fine", async () => {
    const r = await project({
      "lib/openai.ts": OPENAI,
      "lib/server.ts": SERVER,
      "lib/limit.ts": LIMIT,
      "app/api/a/route.ts": route(
        `  const { data } = await createClient().auth.getUser();\n  if (!data.user) return new Response(null, { status: 401 });\n  if (!rateLimit(data.user.id)) return new Response(null, { status: 429 });\n`,
        `import { createClient } from "@/lib/server";\nimport { rateLimit } from "@/lib/limit";\n`,
      ),
      "app/api/demo/route.ts": route(
        `  if (!rateLimit("ip") || !(await useDailyBudget("ip"))) return new Response(null, { status: 429 });\n`,
        `import { rateLimit, useDailyBudget } from "@/lib/limit";\n`,
      ),
      "app/api/demo2/route.ts": route(
        `  if (!rateLimit("ip")) return new Response(null, { status: 429 });\n`,
        `import { rateLimit } from "@/lib/limit";\n`,
      ),
      "himaya.md":
        '# App\n\n```yaml\npublic_ai:\n  - route: /api/demo\n    reason: "The try-it box on the home page."\n  - route: /api/demo2\n    reason: "Second demo."\n```\n',
      "app/api/undeclared/route.ts": route(
        `  if (!rateLimit("ip") || !(await useDailyBudget("ip"))) return new Response(null, { status: 429 });\n`,
        `import { rateLimit, useDailyBudget } from "@/lib/limit";\n`,
      ),
      // Signed in but with no rate limit, and no cap on answer length.
      "app/api/nolimit/route.ts": route(
        `  const { data } = await createClient().auth.getUser();\n  if (!data.user) return new Response(null, { status: 401 });\n`,
        `import { createClient } from "@/lib/server";\n`,
      ).replace("max_tokens: 100, ", ""),
      "app/admin/actions.ts": `"use server";\nimport { openai } from "@/lib/openai";\nimport { createClient } from "@/lib/server";\nexport async function summarise() {\n  const s = createClient();\n  const { data } = await s.auth.getUser();\n  const { data: p } = await s.from("profiles").select("is_admin").eq("id", data.user?.id ?? "").single();\n  if (!p?.is_admin) throw new Error("no");\n  return openai.chat.completions.create({ model: "m", messages: [] });\n}\n`,
    });
    expect(r.findings.map((f) => [f.location.file, f.explanation.split(". ")[0]])).toEqual([
      [
        "app/api/demo2/route.ts",
        "POST in app/api/demo2/route.ts calls an AI model with no login, no usage cap",
      ],
      [
        "app/api/nolimit/route.ts",
        "POST in app/api/nolimit/route.ts calls an AI model with no rate limit, no cap on answer length",
      ],
      // A limit and a cap without the public_ai listing: still a finding (CHECKS.md), pointing to public_ai.
      [
        "app/api/undeclared/route.ts",
        "POST in app/api/undeclared/route.ts calls an AI model with no login, and it isn't listed under public_ai in himaya.md as a deliberate public demo",
      ],
    ]);
  }, 180_000);

  it("AI-02: schema-parsed output, sanitised HTML and plain text are fine; raw SQL, redirects and model-chosen URLs aren't", async () => {
    const fn = (body: string, imports = "") =>
      `${imports}import { openai } from "@/lib/openai";\nexport async function POST() {\n  const r = await openai.chat.completions.create({ model: "m", max_tokens: 50, messages: [] });\n  const out = r.choices[0]?.message.content ?? "";\n${body}}\n`;
    const r = await project({
      "lib/openai.ts": OPENAI,
      "app/api/ok1/route.ts": fn(
        `  const v = z.object({ tone: z.enum(["warm", "formal"]) }).parse(JSON.parse(out));\n  return Response.json(v);\n`,
        `import { z } from "zod";\n`,
      ),
      "app/x/Summary.tsx": `import DOMPurify from "isomorphic-dompurify";\nimport { openai } from "@/lib/openai";\nexport async function Summary() {\n  const r = await openai.chat.completions.create({ model: "m", max_tokens: 50, messages: [] });\n  const html = r.choices[0]?.message.content ?? "";\n  return <div><div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(html) }} /><p>{html}</p></div>;\n}\n`,
      "app/api/sql/route.ts": fn(
        `  await sql.unsafe(\`select * from t where tag = '\${out}'\`);\n  return Response.json({});\n`,
        `import postgres from "postgres";\nconst sql = postgres("");\n`,
      ),
      "app/api/go/route.ts": fn(
        `  return NextResponse.redirect(out);\n`,
        `import { NextResponse } from "next/server";\n`,
      ),
      "app/api/fetch/route.ts": fn(`  return fetch(out);\n`),
    });
    expect(found(r)).toEqual([
      ["AI-01", "app/api/fetch/route.ts"],
      ["AI-01", "app/api/go/route.ts"],
      ["AI-01", "app/api/ok1/route.ts"],
      ["AI-01", "app/api/sql/route.ts"],
      ["AI-02", "app/api/fetch/route.ts"],
      ["AI-02", "app/api/go/route.ts"],
      ["AI-02", "app/api/sql/route.ts"],
    ]);
  }, 180_000);

  it("AI-03 and AI-05: user-scoped tools and proposals are fine; a model-picked ID, an unconfirmed email and a Vercel AI SDK delete aren't", async () => {
    const r = await project(
      {
        "lib/openai.ts": OPENAI,
        "lib/server.ts": SERVER,
        "lib/tools.ts": `import { tool } from "ai";\nimport { z } from "zod";\nimport { createClient } from "@/lib/server";\nimport { Resend } from "resend";\nexport function toolsFor(userId: string) {\n  const s = createClient();\n  return {\n    myOrder: tool({ description: "d", parameters: z.object({ id: z.string() }), execute: async ({ id }) => s.from("orders").update({ note: "x" }).eq("id", id).eq("user_id", userId) }),\n    propose: tool({ description: "d", parameters: z.object({ id: z.string() }), execute: async ({ id }) => s.from("refund_proposals").insert({ order_id: id, user_id: userId }) }),\n    anyOrder: tool({ description: "d", parameters: z.object({ id: z.string() }), execute: async ({ id }) => s.from("orders").update({ status: "cancelled" }).eq("id", id) }),\n    email: tool({ description: "d", parameters: z.object({ to: z.string() }), execute: async ({ to }) => new Resend("k").emails.send({ from: "a", to, subject: "s", text: "t" }) }),\n    wipe: tool({ description: "d", parameters: z.object({ id: z.string() }), execute: async ({ id }) => s.from("notes").delete().eq("id", id).eq("user_id", userId) }),\n  };\n}\n`,
      },
      ["AI-03"],
    );
    expect(r.findings.map((f) => f.title).sort()).toEqual([
      "Someone could talk your AI assistant into changing someone else's order.",
      "Someone could talk your AI assistant into deleting notes.",
      "Someone could talk your AI assistant into sending messages on your behalf.",
    ]);
    // Two powers only (untrusted users + private data, nothing that acts): no AI-05.
    const two = await project(
      {
        "lib/openai.ts": OPENAI,
        "lib/admin.ts": ADMIN,
        "app/api/chat/route.ts": `import { openai } from "@/lib/openai";\nimport { supabaseAdmin } from "@/lib/admin";\nconst tools = [{ type: "function" as const, function: { name: "lookup", parameters: { type: "object" } } }];\nasync function run(name: string, args: { id: string }) {\n  switch (name) {\n    case "lookup":\n      return supabaseAdmin.from("orders").select("*").eq("id", args.id);\n  }\n}\nexport async function POST() {\n  const r = await openai.chat.completions.create({ model: "m", max_tokens: 10, messages: [], tools });\n  return Response.json(await run("lookup", { id: r.id }));\n}\n`,
      },
      ["AI-05"],
    );
    expect(found(two)).toEqual([]);
  }, 180_000);
});

describe.concurrent("ai-asks-first promises (fed by AI-03 and AI-05)", () => {
  const promise = (actions: string) =>
    `\n\`\`\`yaml\npromises:\n  - id: asks-first\n    says: "The assistant never refunds without asking."\n    kind: ai-asks-first\n    actions: [${actions}]\n\`\`\`\n`;

  it("broken in vulnerable-store, kept in secure-store; unknown tables and apps without tools are errors", async () => {
    const run = async (name: string, actions: string) => {
      const fx = tempFixture(name, { git: false });
      try {
        const md = join(fx.dir, "himaya.md");
        writeFileSync(
          md,
          readFileSync(md, "utf8").replace(/\n```yaml[\s\S]*?```\n?$/, "") + promise(actions),
        );
        const r = await scan(fx.dir, { online: false, checks: ["SEC-01"], promises: true });
        return r.promises
          .filter((p) => p.id === "asks-first")
          .map((p) => [p.status, p.firstFailure ?? p.reason]);
      } finally {
        fx.cleanup();
      }
    };
    expect(await run("vulnerable-store", "refund, update:orders")).toEqual([
      [
        "broken",
        "the AI could update orders through the tool update_order without the user confirming",
      ],
    ]);
    expect(await run("secure-store", "refund, update:orders")).toEqual([["kept", undefined]]);
    expect(await run("secure-store", "delete:nope")).toEqual([
      ["invalid", `there's no table "nope"`],
    ]);
    const none = await project({ "himaya.md": `# App\n${promise("refund")}` }, ["SEC-01"], true);
    expect(none.promises.map((p) => [p.status, p.reason])).toEqual([
      ["invalid", "there are no AI tools in this app to check"],
    ]);
  }, 300_000);

  it("AI tools are hunt surfaces with ai-asks-first, risky ones first", async () => {
    const fx = tempFixture("vulnerable-store", { git: false });
    const { ctx, dispose } = createContext(fx.dir, { online: false, checks: [] });
    try {
      const list = await surfaces(ctx, 500);
      const tools = list.filter((s) => s.kind === "ai-tool");
      expect(tools.map((s) => [s.id, s.sensitive]).sort()).toEqual([
        // Both read through the admin client, which reaches every customer's data.
        ["ai-tool:lookup_order", true],
        ["ai-tool:read_reviews", true],
        ["ai-tool:refund_order", true],
        ["ai-tool:update_order", true],
      ]);
      expect(tools.every((s) => s.promiseKinds.includes("ai-asks-first"))).toBe(true);
    } finally {
      await dispose();
      fx.cleanup();
    }
  }, 120_000);
});

describe.concurrent("cases from the M7b independent review", () => {
  const withAi = (body: string, imports = "") =>
    `${imports}import { openai } from "@/lib/openai";\nexport async function handle() {\n  const r = await openai.chat.completions.create({ model: "m", max_tokens: 50, messages: [] });\n  const out = r.choices[0]?.message.content ?? "";\n${body}}\n`;

  it("AI-02: JSON.parse, markdown parsers and loose schemas don't clean output; tool arguments and chat messages in the browser are model output", async () => {
    const r = await project(
      {
        "lib/openai.ts": OPENAI,
        "lib/a.tsx": withAi(
          `  return <div dangerouslySetInnerHTML={{ __html: marked.parse(out) }} />;\n`,
          `import { marked } from "marked";\n`,
        ),
        "lib/b.ts": withAi(
          `  const plan = JSON.parse(out) as { cmd: string };\n  exec(plan.cmd);\n`,
          `import { exec } from "node:child_process";\n`,
        ),
        "lib/c.ts": withAi(
          `  const v = z.object({ url: z.string() }).parse(JSON.parse(out));\n  return fetch(v.url);\n`,
          `import { z } from "zod";\n`,
        ),
        "lib/tools.ts": `import { tool } from "ai";\nimport { z } from "zod";\nimport postgres from "postgres";\nconst sql = postgres("");\nexport const search = tool({ description: "d", parameters: z.object({ query: z.string() }), execute: async ({ query }) => sql.unsafe(query) });\n`,
        "components/Chat.tsx": `"use client";\nimport { useChat } from "ai/react";\nexport function Chat() {\n  const { messages } = useChat();\n  return <div>{messages.map((m) => <div key={m.id} dangerouslySetInnerHTML={{ __html: m.content }} />)}</div>;\n}\n`,
      },
      ["AI-02"],
    );
    expect(found(r)).toEqual([
      ["AI-02", "components/Chat.tsx"],
      ["AI-02", "lib/a.tsx"],
      ["AI-02", "lib/b.ts"],
      ["AI-02", "lib/c.ts"],
      ["AI-02", "lib/tools.ts"],
    ]);
  }, 180_000);

  it("AI-03: Prisma deletes and proposal-named tables that delete are caught; analytics and AI calls inside tools aren't money or messages", async () => {
    const r = await project(
      {
        "lib/admin.ts": ADMIN,
        "lib/prisma.ts": `import { PrismaClient } from "@prisma/client";\nexport const prisma = new PrismaClient();\n`,
        "lib/tools.ts": `import { tool } from "ai";\nimport { z } from "zod";\nimport OpenAI from "openai";\nimport { PostHog } from "posthog-node";\nimport { prisma } from "@/lib/prisma";\nimport { supabaseAdmin } from "@/lib/admin";\nconst posthog = new PostHog("k");\nconst openai = new OpenAI();\nexport const tools = {\n  removeOrder: tool({ description: "d", parameters: z.object({ id: z.string() }), execute: async ({ id }) => prisma.order.delete({ where: { id } }) }),\n  closeRequest: tool({ description: "d", parameters: z.object({ id: z.string() }), execute: async ({ id }) => supabaseAdmin.from("support_drafts").delete().eq("id", id) }),\n  track: tool({ description: "d", parameters: z.object({ e: z.string() }), execute: async ({ e }) => { posthog.capture({ distinctId: "x", event: e }); return openai.chat.completions.create({ model: "m", messages: [] }); } }),\n};\n`,
      },
      ["AI-03"],
    );
    expect(r.findings.map((f) => [f.subject, f.title]).sort()).toEqual([
      ["tool:closeRequest", "Someone could talk your AI assistant into deleting support drafts."],
      ["tool:removeOrder", "Someone could talk your AI assistant into deleting your data."],
    ]);
  }, 180_000);

  it("AI-05: LangChain agents, tools from a function or spreads, and the user's own private data with strangers' content; critical only when money moves or the AI picks the recipient", async () => {
    const r = await project(
      {
        "lib/server.ts": SERVER,
        "lib/openai.ts": OPENAI,
        "himaya.md":
          "# App\n\n```yaml\nsensitive_tables: [addresses]\npublic_tables: [reviews]\n```\n",
        "lib/agent.ts": `import { ChatOpenAI } from "@langchain/openai";\nimport { DynamicStructuredTool } from "@langchain/core/tools";\nimport { z } from "zod";\nimport { Resend } from "resend";\nimport { createClient } from "@/lib/server";\nexport function agentFor(userId: string) {\n  const s = createClient();\n  const reviews = new DynamicStructuredTool({ name: "reviews", description: "d", schema: z.object({ p: z.string() }), func: async ({ p }) => JSON.stringify(await s.from("reviews").select("body").eq("product_id", p)) });\n  const address = new DynamicStructuredTool({ name: "address", description: "d", schema: z.object({}), func: async () => JSON.stringify(await s.from("addresses").select("line1").eq("user_id", userId)) });\n  const mail = new DynamicStructuredTool({ name: "mail", description: "d", schema: z.object({ to: z.string(), text: z.string() }), func: async ({ to, text }) => JSON.stringify(await new Resend("k").emails.send({ from: "a", to, subject: "s", text })) });\n  return new ChatOpenAI({ model: "m" }).bindTools([reviews, address, mail]);\n}\n`,
        "lib/tools.ts": `import { tool } from "ai";\nimport { z } from "zod";\nimport { Resend } from "resend";\nimport { createClient } from "@/lib/server";\nexport const readTools = { reviewsRead: tool({ description: "d", parameters: z.object({}), execute: async () => createClient().from("reviews").select("body") }) };\nexport function writeTools(userId: string) {\n  return {\n    mine: tool({ description: "d", parameters: z.object({}), execute: async () => createClient().from("addresses").select("line1").eq("user_id", userId) }),\n    notify: tool({ description: "d", parameters: z.object({}), execute: async () => new Resend("k").emails.send({ from: "a", to: "owner@example.invalid", subject: userId, text: "t" }) }),\n  };\n}\n`,
        "app/api/chat/route.ts": `import { streamText } from "ai";\nimport { openai } from "@ai-sdk/openai";\nimport { readTools, writeTools } from "@/lib/tools";\nimport { createClient } from "@/lib/server";\nexport async function POST() {\n  const { data } = await createClient().auth.getUser();\n  if (!data.user) return new Response(null, { status: 401 });\n  return streamText({ model: openai("m"), maxTokens: 50, tools: { ...readTools, ...writeTools(data.user.id) }, prompt: "hi" }).toTextStreamResponse();\n}\n`,
      },
      ["AI-05"],
    );
    // LangChain: the AI picks the recipient, so critical. The route's tools mail only the owner: not raised.
    expect(r.findings.map((f) => [f.location.file, f.severity]).sort()).toEqual([
      ["app/api/chat/route.ts", "high"],
      ["lib/agent.ts", "critical"],
    ]);
  }, 180_000);

  it("a broken ai-asks-first promise merges into the tool's own findings", async () => {
    const fx = tempFixture("vulnerable-store", { git: false });
    try {
      const md = join(fx.dir, "himaya.md");
      writeFileSync(
        md,
        readFileSync(md, "utf8").replace(
          /promises:\n/,
          'promises:\n  - id: asks-first\n    says: "x"\n    kind: ai-asks-first\n    actions: [refund]\n',
        ),
      );
      const r = await scan(fx.dir, { online: false, checks: AI, promises: true });
      expect(r.promises.find((p) => p.id === "asks-first")?.status).toBe("broken");
      expect(
        r.findings
          .filter((f) => f.breaksPromises?.includes("asks-first"))
          .map((f) => [f.checkId, f.subject])
          .sort(),
      ).toEqual([
        ["AI-03", "tool:refund_order"],
        ["AI-05", "tool:update_order,tool:refund_order"],
      ]);
    } finally {
      fx.cleanup();
    }
  }, 180_000);

  it("a tool writing through Prisma makes the promise can't-check, never kept", async () => {
    const r = await project(
      {
        "lib/prisma.ts": `import { PrismaClient } from "@prisma/client";\nexport const prisma = new PrismaClient();\n`,
        "lib/tools.ts": `import { tool } from "ai";\nimport { z } from "zod";\nimport { prisma } from "@/lib/prisma";\nexport const t = { cancel: tool({ description: "d", parameters: z.object({ id: z.string() }), execute: async ({ id }) => prisma.order.update({ where: { id }, data: { status: "cancelled" } }) }) };\n`,
        "himaya.md":
          '# App\n\n```yaml\npromises:\n  - id: asks\n    says: "x"\n    kind: ai-asks-first\n    actions: [refund]\n```\n',
      },
      ["SEC-01"],
      true,
    );
    expect(r.promises.map((p) => [p.status, p.reason])).toEqual([
      [
        "cant-check",
        "the tool cancel changes data through a database library or database function Himaya can't read yet (Prisma, Drizzle, MongoDB, raw SQL or rpc); check it yourself",
      ],
    ]);
  }, 120_000);
});

describe.concurrent("cases from the second M7b review", () => {
  const tools = (body: string, imports = "") =>
    `import { tool } from "ai";\nimport { z } from "zod";\nimport { createClient } from "@/lib/server";\n${imports}export function toolsFor(userId: string) {\n  const s = createClient();\n  return {\n${body}  };\n}\n`;
  const STRIPE = `import Stripe from "stripe";\nconst stripe = new Stripe("k");\nexport async function refundPayment(id: string) {\n  return stripe.refunds.create({ payment_intent: id });\n}\n`;

  it("AI-01 and AI-02: a client built inside the route, comments, loose schemas, route params and SDK-validated output", async () => {
    const r = await project(
      {
        "lib/openai.ts": OPENAI,
        // The client is built inside the handler: still an AI call, open to anyone.
        "app/api/local/route.ts": `import OpenAI from "openai";\nexport async function POST() {\n  const openai = new OpenAI();\n  const r = await openai.chat.completions.create({ model: "m", max_tokens: 9, messages: [] });\n  return Response.json(r);\n}\n`,
        // A sanitiser named only in a comment cleans nothing.
        "lib/a.tsx": `import { openai } from "@/lib/openai";\nexport async function A() {\n  const r = await openai.chat.completions.create({ model: "m", max_tokens: 9, messages: [] });\n  // TODO DOMPurify.sanitize this later\n  return <div dangerouslySetInnerHTML={{ __html: r.choices[0]?.message.content ?? "" }} />;\n}\n`,
        // A schema with a free-for-all field is loose.
        "lib/b.tsx": `import { z } from "zod";\nimport { openai } from "@/lib/openai";\nexport async function B() {\n  const r = await openai.chat.completions.create({ model: "m", max_tokens: 9, messages: [] });\n  const v = z.object({ ok: z.boolean(), html: z.any() }).parse(JSON.parse(r.choices[0]?.message.content ?? ""));\n  return <div dangerouslySetInnerHTML={{ __html: v.html }} />;\n}\n`,
        // Route params are request data (INJ-01's business); output validated by the SDK is clean.
        "lib/c.ts": `import { redirect } from "next/navigation";\nimport { generateObject } from "ai";\nimport { openai } from "@ai-sdk/openai";\nimport { z } from "zod";\nexport async function go({ params }: { params: { slug: string } }) {\n  const { object } = await generateObject({ model: openai("m"), maxTokens: 9, schema: z.object({ page: z.enum(["home", "help"]) }), prompt: params.slug });\n  if (object.page === "help") redirect(\`/docs/\${params.slug}\`);\n  redirect(\`/\${object.page}\`);\n}\n`,
      },
      ["AI-01", "AI-02"],
    );
    expect(found(r)).toEqual([
      ["AI-01", "app/api/local/route.ts"],
      ["AI-02", "lib/a.tsx"],
      ["AI-02", "lib/b.tsx"],
    ]);
  }, 180_000);

  it("AI-03: every destructured argument, helpers a tool calls, .match(), wrapped messaging clients, inline dispatchers and checked confirmations", async () => {
    const r = await project(
      {
        "lib/server.ts": SERVER,
        "lib/openai.ts": OPENAI,
        "lib/payments.ts": STRIPE,
        "lib/twilio.ts": `import twilio from "twilio";\nexport const sms = twilio("a", "b");\n`,
        "lib/tools.ts": tools(
          [
            // The ID is the second field: still the model's.
            `    note: tool({ description: "d", parameters: z.object({ note: z.string(), id: z.string() }), execute: async ({ note, id }) => s.from("orders").update({ note }).eq("id", id) }),\n`,
            // The refund happens in a project helper.
            `    refund: tool({ description: "d", parameters: z.object({ id: z.string() }), execute: async ({ id }) => refundPayment(id) }),\n`,
            `    rename: tool({ description: "d", parameters: z.object({ order_id: z.string(), name: z.string() }), execute: async (args) => s.from("orders").update({ name: args.name }).match({ id: args.order_id }) }),\n`,
            `    text: tool({ description: "d", parameters: z.object({ to: z.string() }), execute: async ({ to }) => sms.messages.create({ to, from: "x", body: "hi" }) }),\n`,
            // A confirmation read whose result nothing checks confirms nothing.
            `    ignored: tool({ description: "d", parameters: z.object({ pi: z.string() }), execute: async ({ pi }) => { await s.from("pending_actions").select("id").eq("user_id", userId).eq("status", "confirmed"); return refundPayment(pi); } }),\n`,
            // The confirmed record gates the refund: fine.
            `    checked: tool({ description: "d", parameters: z.object({ id: z.string() }), execute: async ({ id }) => {\n      const { data: ok } = await s.from("pending_actions").select("payment").eq("user_id", userId).eq("id", id).eq("status", "confirmed").maybeSingle();\n      if (!ok) return "Ask the user to confirm first.";\n      return refundPayment(ok.payment);\n    } }),\n`,
          ].join(""),
          `import { refundPayment } from "@/lib/payments";\nimport { sms } from "@/lib/twilio";\n`,
        ),
        // OpenAI function calling run inside the route itself.
        "app/api/chat/route.ts": `import { openai } from "@/lib/openai";\nimport { createClient } from "@/lib/server";\nconst defs = [{ type: "function", function: { name: "cancel_order", parameters: { type: "object" } } }];\nexport async function POST(req: Request) {\n  const s = createClient();\n  const { data } = await s.auth.getUser();\n  if (!data.user) return new Response(null, { status: 401 });\n  const r = await openai.chat.completions.create({ model: "m", max_tokens: 9, messages: [], tools: defs });\n  for (const call of r.choices[0]?.message.tool_calls ?? []) {\n    const args = JSON.parse(call.function.arguments) as { id: string };\n    switch (call.function.name) {\n      case "cancel_order":\n        await s.from("orders").update({ status: "cancelled" }).eq("id", args.id);\n        break;\n    }\n  }\n  return Response.json({ ok: true });\n}\n`,
      },
      ["AI-03"],
    );
    expect(r.findings.map((f) => f.subject).sort()).toEqual([
      "tool:cancel_order",
      "tool:ignored",
      "tool:note",
      "tool:refund",
      "tool:rename",
      "tool:text",
    ]);
  }, 180_000);

  it("AI-05: strangers' tickets count even with an owner column; an agent in a lib file takes its callers' reach", async () => {
    const support = `import { tool } from "ai";\nimport { z } from "zod";\nimport { Resend } from "resend";\nimport { supabaseAdmin } from "@/lib/admin";\nexport const supportTools = {\n  tickets: tool({ description: "d", parameters: z.object({}), execute: async () => supabaseAdmin.from("support_tickets").select("body") }),\n  mail: tool({ description: "d", parameters: z.object({ to: z.string(), text: z.string() }), execute: async ({ to, text }) => new Resend("k").emails.send({ from: "a", to, subject: "s", text }) }),\n};\n`;
    const adminCheck = `  const s = createClient();\n  const { data } = await s.auth.getUser();\n  const { data: p } = await s.from("profiles").select("is_admin").eq("id", data.user?.id ?? "").single();\n  if (!p?.is_admin) throw new Error("no");\n`;
    const r = await project(
      {
        "lib/server.ts": SERVER,
        "lib/admin.ts": ADMIN,
        "supabase/migrations/0001_init.sql":
          "create table public.support_tickets (id uuid primary key, user_id uuid, body text);\nalter table public.support_tickets enable row level security;\n",
        "lib/support.ts": support,
        // Admin-only, but it reads tickets strangers wrote and mails wherever the AI says: critical.
        "app/admin/support/actions.ts": `"use server";\nimport { generateText } from "ai";\nimport { openai } from "@ai-sdk/openai";\nimport { supportTools } from "@/lib/support";\nimport { createClient } from "@/lib/server";\nexport async function triage() {\n${adminCheck}  return generateText({ model: openai("m"), maxTokens: 9, tools: supportTools, prompt: "triage" });\n}\n`,
        // An agent built in a lib file, used only by an admin-only action, with no strangers' content.
        "lib/agent.ts": `import { generateText, tool } from "ai";\nimport { z } from "zod";\nimport { openai } from "@ai-sdk/openai";\nimport { Resend } from "resend";\nimport { supabaseAdmin } from "@/lib/admin";\nexport function runReport() {\n  return generateText({ model: openai("m"), maxTokens: 9, prompt: "report", tools: {\n    orders: tool({ description: "d", parameters: z.object({}), execute: async () => supabaseAdmin.from("orders").select("total") }),\n    send: tool({ description: "d", parameters: z.object({}), execute: async () => new Resend("k").emails.send({ from: "a", to: "owner@example.invalid", subject: "s", text: "t" }) }),\n  } });\n}\n`,
        "app/admin/report/actions.ts": `"use server";\nimport { runReport } from "@/lib/agent";\nimport { createClient } from "@/lib/server";\nexport async function report() {\n${adminCheck}  return runReport();\n}\n`,
      },
      ["AI-05"],
    );
    expect(r.findings.map((f) => [f.location.file, f.severity])).toEqual([
      ["app/admin/support/actions.ts", "critical"],
    ]);
    expect(r.findings[0]?.explanation).toContain("content other people write (support tickets)");
  }, 180_000);

  it("ai-asks-first: a refund in a helper breaks the promise; a database function makes it can't-check", async () => {
    const md =
      '# App\n\n```yaml\npromises:\n  - id: asks\n    says: "x"\n    kind: ai-asks-first\n    actions: [refund]\n```\n';
    const helper = await project(
      {
        "lib/server.ts": SERVER,
        "lib/payments.ts": STRIPE,
        "lib/tools.ts": tools(
          `    refund: tool({ description: "d", parameters: z.object({ id: z.string() }), execute: async ({ id }) => refundPayment(id) }),\n`,
          `import { refundPayment } from "@/lib/payments";\n`,
        ),
        "himaya.md": md,
      },
      ["SEC-01"],
      true,
    );
    expect(helper.promises.map((p) => p.status)).toEqual(["broken"]);
    const rpc = await project(
      {
        "lib/server.ts": SERVER,
        "lib/tools.ts": tools(
          `    undo: tool({ description: "d", parameters: z.object({ id: z.string() }), execute: async ({ id }) => s.rpc("undo_order", { order_id: id }) }),\n`,
        ),
        "himaya.md": md,
      },
      ["SEC-01"],
      true,
    );
    expect(rpc.promises.map((p) => p.status)).toEqual(["cant-check"]);
  }, 180_000);
});
