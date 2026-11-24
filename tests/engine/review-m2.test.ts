import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadSchema } from "../../src/engine/schema.js";
import { scan } from "../../src/engine/scan.js";
import { parseGitignore, isIgnored } from "../../src/engine/gitignore.js";
import { walkProject, createTextReader } from "../../src/engine/files.js";
import { loadProfile } from "../../src/engine/profile.js";
import { maskSecrets } from "../../src/engine/mask.js";
import { splitSql } from "../../src/engine/sql-split.js";
import { buildCodeModel } from "../../src/engine/project.js";
import { aiCalls, routeHandlers, supabaseChains, taintIn } from "../../src/engine/code.js";
import { toTerminal } from "../../src/report/terminal.js";

const dirs: string[] = [];
function project(files: Record<string, string>): string {
  const d = mkdtempSync(join(tmpdir(), "himaya-rev-"));
  dirs.push(d);
  for (const [p, text] of Object.entries(files)) {
    mkdirSync(join(d, p, ".."), { recursive: true });
    writeFileSync(join(d, p), text);
  }
  return d;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("schema reader cannot be fooled or hung (M2 review)", () => {
  it("reads the real catalog even if a migration fakes pg_policies and changes search_path", async () => {
    const schema = await loadSchema([
      {
        path: "m.sql",
        text: `create table public.orders (id int, user_id uuid);
alter table public.orders enable row level security;
create policy "open" on public.orders for select using (true);
create view public.pg_policies as select 'public'::name as schemaname, 'orders'::name as tablename,
  'owner only'::name as policyname, 'PERMISSIVE'::text as permissive, '{authenticated}'::name[] as roles,
  'SELECT'::text as cmd, '(user_id = auth.uid())'::text as qual, null::text as with_check;
set search_path = public, pg_catalog;`,
      },
    ]);
    try {
      expect(schema.policies.map((p) => [p.name, p.qual])).toEqual([["open", "true"]]);
    } finally {
      await schema.close();
    }
  });

  it("keeps going after a failed statement inside begin/commit", async () => {
    const schema = await loadSchema([
      {
        path: "m.sql",
        text: "begin;\ncreate table public.a (id int);\ncreate extension pg_cron;\ncreate table public.b (id int);\ncommit;",
      },
    ]);
    try {
      expect(
        schema.tables
          .filter((t) => t.schema === "public")
          .map((t) => t.name)
          .sort(),
      ).toEqual(["a", "b"]);
      expect(schema.skipped).toHaveLength(1);
      expect(schema.skipped[0]?.line).toBe(3);
    } finally {
      await schema.close();
    }
  });

  it("stops a statement that never ends, rebuilds, and keeps the rest", async () => {
    const started = Date.now();
    const schema = await loadSchema(
      [
        {
          path: "m.sql",
          text: "create table public.a (id int);\ndo $$ begin loop perform 1; end loop; end $$;\ncreate table public.b (id int);",
        },
      ],
      { statementMs: 1_500 },
    );
    try {
      expect(Date.now() - started).toBeLessThan(25_000);
      expect(
        schema.tables
          .filter((t) => t.schema === "public")
          .map((t) => t.name)
          .sort(),
      ).toEqual(["a", "b"]);
      expect(schema.skipped[0]?.reason).toMatch(/took too long/);
    } finally {
      await schema.close();
    }
  }, 40_000);

  it("survives a migration that drops storage.buckets", async () => {
    const d = project({
      "package.json": JSON.stringify({ dependencies: { "@supabase/supabase-js": "2.0.0" } }),
      "supabase/migrations/1.sql":
        "drop table storage.buckets cascade; create table public.t (id int);",
    });
    const r = await scan(d);
    expect(r.tableCount).toBe(1);
    expect(
      r.notes.some((n) => n.kind === "schema-problem" && /storage buckets/.test(n.message)),
    ).toBe(true);
  });
});

describe("walker and profile safety (M2 review)", () => {
  it("matches a hostile .gitignore pattern quickly", () => {
    const rules = parseGitignore(`${"**a".repeat(40)}b\n${"*".repeat(500)}x\n`);
    const started = Date.now();
    expect(isIgnored(rules, `${"a".repeat(60)}c`, false)).toBe(false);
    expect(Date.now() - started).toBeLessThan(500);
  });

  it("follows git: deeper files override, nothing inside an ignored folder comes back", () => {
    const d = project({
      ".gitignore": "*.log\nbuild/\n",
      "sub/.gitignore": "!keep.log\n",
      "sub/keep.log": "x",
      "sub/drop.log": "x",
      "build/.gitignore": "!x.js\n",
      "build/x.js": "x",
    });
    const flags = new Map(walkProject(d).files.map((f) => [f.path, f.gitignored]));
    expect(flags.get("sub/keep.log")).toBe(false);
    expect(flags.get("sub/drop.log")).toBe(true);
    expect(flags.get("build/x.js")).toBe(true);
  });

  it("never reads a himaya.md that links outside the project", () => {
    const d = project({ "package.json": "{}" });
    symlinkSync("/etc/hosts", join(d, "himaya.md"));
    const { files } = walkProject(d);
    const p = loadProfile(files, createTextReader());
    expect(p.found).toBe(false);
  });

  it("prints the summary line first and last, and masks secrets in notes", async () => {
    const fake = ["sb_secret_", "HimayaFixtureFakeKey123"].join("");
    const d = project({ "package.json": "{}", [`notes-${fake}.txt`]: "x".repeat(1_000_100) });
    const r = await scan(d);
    const lines = toTerminal(r, { verbose: true }).trim().split("\n");
    expect(lines[0]).toBe(r.summaryLine);
    expect(lines[lines.length - 1]).toBe(r.summaryLine);
    expect(lines.join("\n")).not.toContain(fake);
  });
});

describe("more masking (M2 review)", () => {
  it("masks Supabase secret keys, AWS key IDs, URL passwords and quoted secrets with spaces", () => {
    const parts = [
      ["sb_secret_", "Abcdefghijklmnop123"],
      ["AKIA", "ABCDEFGHIJKLMNOP"],
    ].map((p) => p.join(""));
    for (const s of parts) expect(maskSecrets(`x ${s} y`)).not.toContain(s);
    expect(maskSecrets("postgres://app:s3cretPass@db.example.invalid/x")).not.toContain(
      "s3cretPass",
    );
    expect(maskSecrets('ADMIN_PASSWORD="correct horse battery"')).not.toContain(
      "correct horse battery",
    );
  });
});

describe("SQL splitting edge cases (M2 review)", () => {
  it("handles dollar tags with digits and E'' strings", () => {
    const st = splitSql(
      "create function f() returns int as $fn1$ select 1; $fn1$ language sql;\nselect E'it\\'s; fine';\nselect 2;",
    );
    expect(st).toHaveLength(3);
  });
});

describe("code helpers (M2 checklist)", () => {
  const root = resolve(import.meta.dirname, "..", "..", "fixtures", "vulnerable-store");
  const { files } = walkProject(root);
  const model = buildCodeModel(files, createTextReader());

  it("finds route handler exports and Supabase call chains", () => {
    const sf = model.sourceFile("app/api/orders/[id]/route.ts");
    expect(sf && routeHandlers("app/api/orders/[id]/route.ts", sf).map((h) => h.method)).toEqual([
      "GET",
    ]);
    const chains = sf ? supabaseChains("app/api/orders/[id]/route.ts", sf) : [];
    expect(chains[0]?.target).toBe("orders");
    expect(chains[0]?.ops.map((o) => o.name)).toEqual(["select", "eq", "single"]);
  });

  it("finds AI calls, their output caps and their tools", () => {
    const sf = model.sourceFile("app/api/assistant/route.ts");
    const calls = sf ? aiCalls("app/api/assistant/route.ts", sf) : [];
    expect(calls.map((c) => [c.provider, c.hasOutputCap])).toEqual([
      ["OpenAI", false],
      ["OpenAI", false],
    ]);
    const describe = model.sourceFile("app/api/ai/describe/route.ts");
    expect(describe && aiCalls("app/api/ai/describe/route.ts", describe)[0]?.hasOutputCap).toBe(
      true,
    );
  });

  it("tracks request data through a handler", () => {
    const sf = model.sourceFile("app/api/search/route.ts");
    const handler = sf ? routeHandlers("app/api/search/route.ts", sf)[0] : undefined;
    const chain = sf ? supabaseChains("app/api/search/route.ts", sf)[0] : undefined;
    const orArg = chain?.ops.find((o) => o.name === "or")?.args[0];
    expect(handler && taintIn(handler.fn)(orArg)).toBe(true);
    const selectArg = chain?.ops.find((o) => o.name === "select")?.args[0];
    expect(handler && taintIn(handler.fn)(selectArg)).toBe(false);
  });

  it("resolves exact tsconfig aliases exactly and skips type-only imports", () => {
    const d = project({
      "tsconfig.json": JSON.stringify({
        compilerOptions: { paths: { config: ["./cfg/index.ts"], "@/*": ["./*"] } },
      }),
      "cfg/index.ts": "export const a = 1;",
      "configurator.ts": "export const b = 2;",
      "lib/secret.ts": "export type T = string; export const s = process.env.SECRET_KEY;",
      "app/page.tsx": `"use client";\nimport { a } from "config";\nimport { type T } from "@/lib/secret";\nexport default function P() { return null; }`,
    });
    const m = buildCodeModel(walkProject(d).files, createTextReader());
    expect(m.resolve("app/page.tsx", "config")).toBe("cfg/index.ts");
    expect(m.resolve("app/page.tsx", "configurator")).toBe(null);
    expect(m.clientReachable.has("lib/secret.ts")).toBe(false);
  });
});
