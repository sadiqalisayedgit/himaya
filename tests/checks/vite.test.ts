/**
 * M7e: the `vite` pack (React + Vite + Supabase Edge Functions, Lovable's default output). Browser
 * code is src/**, server code is supabase/functions/** (Deno handlers), VITE_ is the browser prefix,
 * and Deno-style imports ("npm:stripe", esm.sh URLs) are read as the packages they name.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { scan, type ScanResult } from "../../src/engine/scan.js";
import { packageSpecifier } from "../../src/engine/project.js";
import { fixtureFindings } from "../helpers/fixture-scans.js";

async function project(files: Record<string, string>, checks?: string[]): Promise<ScanResult> {
  const d = mkdtempSync(join(tmpdir(), "himaya-m7e-"));
  try {
    for (const [p, t] of Object.entries({
      "package.json": JSON.stringify({
        name: "app",
        dependencies: { react: "18.3.1", "@supabase/supabase-js": "2.45.0" },
        devDependencies: { vite: "5.4.8" },
      }),
      "vite.config.ts": 'import { defineConfig } from "vite";\nexport default defineConfig({});\n',
      ...files,
    })) {
      mkdirSync(dirname(join(d, p)), { recursive: true });
      writeFileSync(join(d, p), t);
    }
    return await scan(d, { online: false, ...(checks ? { checks } : {}) });
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
}

describe("M7e done-when", () => {
  it("lovable-app reports exactly its four planted findings and none of the look-alikes", async () => {
    const f = await fixtureFindings("lovable-app");
    expect(
      f
        .map((x) => [x.checkId, x.pack, x.location.file])
        .sort((a, b) => a.join().localeCompare(b.join())),
    ).toEqual([
      ["ACCESS-01", "vite", "supabase/functions/update-order/index.ts"],
      ["DATA-01", "supabase", "supabase/migrations/20250101000000_init.sql"],
      ["PAY-02", "stripe", "supabase/functions/stripe-webhook/index.ts"],
      ["SEC-01", "vite", "src/lib/plantDoctor.ts"],
    ]);
    expect(f.find((x) => x.checkId === "SEC-01")?.title).toBe(
      "Your OpenAI secret key is sent to every visitor's browser.",
    );
  }, 240_000);

  it("runs the vite pack and not the Next.js one, with Stripe found from an edge function's import", async () => {
    const r = await project(
      {
        "supabase/functions/pay/index.ts":
          'import Stripe from "https://esm.sh/stripe@16.12.0?target=deno";\nDeno.serve(() => new Response("ok"));\n',
      },
      ["SEC-01"],
    );
    expect(
      r.packs
        .filter((p) => p.ran)
        .map((p) => p.id)
        .sort(),
    ).toEqual(["core", "stripe", "supabase", "vite"]);
  }, 120_000);
});

describe("edge functions and browser code", () => {
  it("finds handlers written as Deno.serve(handler), Deno.serve(options, handler) and serve(handler)", async () => {
    const write = (body: string) =>
      `import { createClient } from "jsr:@supabase/supabase-js@2";\n${body}`;
    const update = `const db = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");\n  const { id } = await req.json();\n  await db.from("orders").update({ status: "x" }).eq("id", id);\n  return new Response("ok");`;
    const r = await project(
      {
        "supabase/functions/a/index.ts": write(`Deno.serve(async (req) => {\n  ${update}\n});\n`),
        "supabase/functions/b/index.ts": write(
          `Deno.serve({ port: 8000 }, async (req: Request) => {\n  ${update}\n});\n`,
        ),
        "supabase/functions/c/index.ts": `import { serve } from "https://deno.land/std@0.168.0/http/server.ts";\n${write(`serve(async (req) => {\n  ${update}\n});\n`)}`,
        // Shared helpers in _shared/ aren't functions of their own.
        "supabase/functions/_shared/cors.ts":
          'export const cors = { "Access-Control-Allow-Origin": "https://plants.example.invalid" };\n',
      },
      ["ACCESS-01"],
    );
    expect(r.findings.map((f) => f.location.file).sort()).toEqual([
      "supabase/functions/a/index.ts",
      "supabase/functions/b/index.ts",
      "supabase/functions/c/index.ts",
    ]);
  }, 120_000);

  it("follows what Vite really ships: VITE_ names and envPrefix; define copies; not server-style files or other names", async () => {
    const r = await project(
      {
        "src/lib/pay.ts": "export const k = import.meta.env.VITE_STRIPE_SECRET_KEY;\n",
        // Undefined in a Vite bundle: not sent to the browser.
        "src/lib/db.ts": "export const s = import.meta.env.SUPABASE_SERVICE_ROLE_KEY;\n",
        "src/server/db.ts": "export const s = process.env.STRIPE_SECRET_KEY;\n",
        "src/lib/ok.ts":
          "export const u = import.meta.env.VITE_SUPABASE_URL;\nexport const a = import.meta.env.VITE_SUPABASE_ANON_KEY;\n",
        "supabase/functions/x/index.ts":
          'const k = Deno.env.get("STRIPE_SECRET_KEY");\nDeno.serve(() => new Response(k ? "ok" : "no"));\n',
      },
      ["SEC-01"],
    );
    expect(r.findings.map((f) => f.location.file)).toEqual(["src/lib/pay.ts"]);
    expect(r.findings[0]?.explanation).toMatch(/Supabase edge function in a Vite app.*VITE_/);
    const widened = await project(
      {
        "vite.config.ts":
          'import { defineConfig } from "vite";\nexport default defineConfig({ envPrefix: ["VITE_", "APP_"], define: { "process.env.OPENAI_API_KEY": JSON.stringify(process.env.OPENAI_API_KEY) } });\n',
        "src/a.ts": "export const k = import.meta.env.APP_SERVICE_ROLE_KEY;\n",
        "src/b.ts": "export const k = process.env.OPENAI_API_KEY;\n",
        "src/c.ts": "export const k = process.env.STRIPE_SECRET_KEY;\n",
      },
      ["SEC-01"],
    );
    expect(widened.findings.map((f) => f.location.file).sort()).toEqual(["src/a.ts", "src/b.ts"]);
  }, 120_000);

  it("isn't the vite pack for other frameworks on Vite, or without React", async () => {
    const kit = await project(
      {
        "package.json": JSON.stringify({
          name: "k",
          dependencies: { "@sveltejs/kit": "2.0.0", svelte: "4.2.0" },
          devDependencies: { vite: "5.4.8" },
        }),
        "src/hooks.server.ts": "export const k = process.env.STRIPE_SECRET_KEY;\n",
      },
      ["SEC-01"],
    );
    expect(kit.packs.find((p) => p.id === "vite")?.ran).toBe(false);
    expect(kit.findings).toEqual([]);
  }, 120_000);
  it("reads Deno-style imports as the packages they name", () => {
    expect(packageSpecifier("npm:stripe@16.12.0")).toBe("stripe");
    expect(packageSpecifier("npm:@supabase/supabase-js@2.45.0")).toBe("@supabase/supabase-js");
    expect(packageSpecifier("jsr:@supabase/supabase-js@2")).toBe("@supabase/supabase-js");
    expect(packageSpecifier("https://esm.sh/stripe@14?target=deno")).toBe("stripe");
    expect(packageSpecifier("https://esm.sh/@supabase/supabase-js@2.39.0")).toBe(
      "@supabase/supabase-js",
    );
    expect(packageSpecifier("https://esm.sh/v135/openai@4.20.0/resources")).toBe(
      "openai/resources",
    );
    expect(packageSpecifier("jsr:@supabase/functions-js/edge-runtime.d.ts")).toBe(
      "@supabase/functions-js",
    );
    expect(packageSpecifier("https://deno.land/std@0.168.0/http/server.ts")).toBe(
      "https://deno.land/std@0.168.0/http/server.ts",
    );
    expect(packageSpecifier("next/server")).toBe("next/server");
  });
});

describe("cases from the M7e independent review", () => {
  const unsigned = `import { createClient } from "npm:@supabase/supabase-js@2";\nconst admin = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");\n`;
  it("finds handlers declared by name, passed as { handler }, and Hono routes behind Deno.serve(app.fetch)", async () => {
    const r = await project(
      {
        "supabase/functions/stripe-webhook/index.ts": `import { serve } from "https://deno.land/std@0.168.0/http/server.ts";\n${unsigned}const handler = async (req: Request) => {\n  const event = await req.json();\n  if (event.type === "checkout.session.completed") await admin.from("orders").update({ status: "paid" }).eq("stripe_session_id", event.data.object.id);\n  return new Response("ok");\n};\nserve(handler);\n`,
        "supabase/functions/b/index.ts": `${unsigned}async function handle(req: Request) {\n  const { id } = await req.json();\n  await admin.from("orders").delete().eq("id", id);\n  return new Response("ok");\n}\nDeno.serve({ handler: handle });\n`,
        "supabase/functions/api/index.ts": `import { Hono } from "npm:hono@4";\n${unsigned}const app = new Hono();\napp.get("/api/health", (c) => c.text("ok"));\napp.post("/api/orders/:id/cancel", async (c) => {\n  await admin.from("orders").update({ status: "cancelled" }).eq("id", c.req.param("id"));\n  return c.json({ ok: true });\n});\nDeno.serve(app.fetch);\n`,
      },
      ["ACCESS-01", "PAY-02"],
    );
    expect(
      r.findings
        .map((f) => [f.checkId, f.location.file])
        .sort((a, b) => a.join().localeCompare(b.join())),
    ).toEqual([
      ["ACCESS-01", "supabase/functions/api/index.ts"],
      ["ACCESS-01", "supabase/functions/b/index.ts"],
      ["PAY-02", "supabase/functions/stripe-webhook/index.ts"],
    ]);
  }, 120_000);

  it("names the edge function in plain words, never the internal method", async () => {
    const f = await fixtureFindings("lovable-app");
    expect(f.find((x) => x.checkId === "ACCESS-01")?.explanation).toMatch(
      /\(the edge function update-order\)/,
    );
    expect(JSON.stringify(f)).not.toMatch(/\(ANY\)/);
  }, 240_000);

  it("HARD-01: with no host config the headers can't be seen (a note, no finding); a host config without them is a finding there", async () => {
    const none = await project({}, ["HARD-01"]);
    expect(none.findings).toEqual([]);
    expect(none.notes.map((n) => n.kind)).toContain("headers-unknown");
    const thin = await project(
      {
        "netlify.toml":
          '[[headers]]\n  for = "/*"\n  [headers.values]\n    X-Content-Type-Options = "nosniff"\n',
      },
      ["HARD-01"],
    );
    expect(thin.findings.map((f) => f.location.file)).toEqual(["netlify.toml"]);
    expect(thin.findings[0]?.explanation).toMatch(/host's config/);
  }, 120_000);

  it("ACCESS-02: an admin page in a Vite app is browser code (left to the database rules); an admin edge function needs its own check", async () => {
    const r = await project(
      {
        "src/pages/Admin.tsx":
          'import { Navigate } from "react-router-dom";\nexport default function Admin({ isAdmin }: { isAdmin: boolean }) {\n  if (!isAdmin) return <Navigate to="/" />;\n  return <h1>Admin</h1>;\n}\n',
        "supabase/functions/admin-delete-user/index.ts": `${unsigned}Deno.serve(async (req) => {\n  const { id } = await req.json();\n  await admin.auth.admin.deleteUser(id);\n  return new Response("ok");\n});\n`,
      },
      ["ACCESS-02"],
    );
    expect(r.findings.map((f) => f.location.file)).toEqual([
      "supabase/functions/admin-delete-user/index.ts",
    ]);
  }, 120_000);

  it("ACCESS-01: a client carrying the caller's own token leaves the decision to row security; the admin key with it doesn't", async () => {
    const fwd = (key: string) =>
      `import { createClient } from "npm:@supabase/supabase-js@2";\nDeno.serve(async (req) => {\n  const supabase = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("${key}") ?? "", { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });\n  const { id } = await req.json();\n  await supabase.from("orders").update({ status: "x" }).eq("id", id);\n  return new Response("ok");\n});\n`;
    const r = await project(
      {
        "supabase/functions/rls/index.ts": fwd("SUPABASE_ANON_KEY"),
        "supabase/functions/admin-key/index.ts": fwd("SUPABASE_SERVICE_ROLE_KEY"),
      },
      ["ACCESS-01"],
    );
    expect(r.findings.map((f) => f.location.file)).toEqual([
      "supabase/functions/admin-key/index.ts",
    ]);
  }, 120_000);

  it("payments and AI are found from edge functions alone: jsr and esm.sh imports, a hand-checked webhook, Lovable's AI gateway", async () => {
    const r = await project(
      {
        "supabase/functions/razorpay-hook/index.ts":
          'Deno.serve(async (req) => {\n  const sig = req.headers.get("x-razorpay-signature");\n  return new Response(sig ? "ok" : "no");\n});\n',
        "supabase/functions/chat/index.ts":
          'Deno.serve(async (req) => {\n  const r = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", { method: "POST", headers: { authorization: `Bearer ${Deno.env.get("LOVABLE_API_KEY")}` }, body: await req.text() });\n  return new Response(r.body);\n});\n',
        "supabase/functions/ai2/index.ts":
          'import OpenAI from "https://esm.sh/v135/openai@4.20.0";\nDeno.serve(() => new Response(String(OpenAI)));\n',
      },
      ["AI-01"],
    );
    expect(r.packs.find((p) => p.id === "razorpay")?.ran).toBe(true);
    expect(r.findings.map((f) => [f.checkId, f.location.file])).toEqual([
      ["AI-01", "supabase/functions/chat/index.ts"],
    ]);
  }, 120_000);

  it("a Next.js app's edge functions are checked by the Next.js pack too", async () => {
    const r = await project(
      {
        "package.json": JSON.stringify({
          name: "n",
          dependencies: { next: "14.2.25", react: "18.3.1", "@supabase/supabase-js": "2.45.0" },
        }),
        "vite.config.ts": "",
        "supabase/functions/wipe/index.ts": `${unsigned}Deno.serve(async (req) => {\n  const { id } = await req.json();\n  await admin.from("orders").delete().eq("id", id);\n  return new Response("ok");\n});\n`,
      },
      ["ACCESS-01"],
    );
    expect(r.findings.map((f) => [f.pack, f.location.file])).toEqual([
      ["nextjs", "supabase/functions/wipe/index.ts"],
    ]);
  }, 120_000);

  it("an admin client that checks the caller's token with getUser and stops on its error counts as a login check", async () => {
    const r = await project(
      {
        "supabase/functions/save/index.ts": `${unsigned}Deno.serve(async (req) => {\n  const token = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");\n  const { data: { user }, error: userError } = await admin.auth.getUser(token);\n  if (userError) throw userError;\n  const { note } = await req.json();\n  await admin.from("notes").insert({ user_id: user?.id, note });\n  return new Response("ok");\n});\n`,
      },
      ["ACCESS-01"],
    );
    expect(r.findings).toEqual([]);
  }, 120_000);
});
