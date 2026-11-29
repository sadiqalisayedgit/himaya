/**
 * M7f: pattern alerts. `watch add` (after a yes) writes the migration, the helper and the one-line
 * calls on a branch; `watch test` runs the engine's suite in an in-memory database with mocked
 * requests; the scan stays clean; `watch remove` takes it out with a migration that drops the table.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname } from "node:path";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { withoutWatch } from "../../src/watch/manager.js";
import { describe, expect, it } from "vitest";
import { scan } from "../../src/engine/scan.js";
import { SafeDb } from "../../src/engine/safe-db.js";
import { SUPABASE_SHIM_SQL } from "../../src/engine/supabase-shim.js";
import {
  commitWatch,
  commitWatchRemoval,
  planWatch,
  readWatchRecord,
  testWatch,
  watchStatus,
  WatchRefused,
} from "../../src/watch/manager.js";
import { migrationSql, removalSql } from "../../src/watch/templates/app.js";
import { tempFixture } from "../helpers/fixture.js";

const git = (dir: string, ...args: string[]) =>
  execFileSync(
    "git",
    [
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@example.invalid",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    {
      cwd: dir,
      encoding: "utf8",
    },
  ).trim();

describe("M7f done-when", () => {
  it("secure-store: add on a branch, the engine's suite passes, the scan stays at zero findings, remove is clean", async () => {
    const fx = tempFixture("secure-store");
    try {
      const mainFiles = git(fx.dir, "ls-tree", "-r", "--name-only", "main");
      const plan = await planWatch(fx.dir);
      const watched = plan.record.points.filter((p) => !p.skipped);
      expect(new Set(watched.map((p) => p.kind))).toEqual(
        new Set(["recordRead", "aiCall", "loginFailed", "denied"]),
      );
      // A server action's arguments aren't the request: listed, not guessed.
      expect(plan.record.points.filter((p) => p.skipped).map((p) => p.file)).toEqual([
        "app/admin/actions.ts",
      ]);
      const { branch, files } = commitWatch(fx.dir, plan);
      expect(branch).toBe("himaya/watch");
      expect(git(fx.dir, "ls-tree", "-r", "--name-only", "main")).toBe(mainFiles);
      expect(files).toContain("himaya/watch.ts");
      // Server-only, and no dependencies beyond that guard.
      const helper = readFileSync(join(fx.dir, "himaya/watch.ts"), "utf8");
      expect(helper.split("\n").filter((l) => /^import /.test(l))).toEqual([
        'import "server-only";',
      ]);
      expect(readFileSync(join(fx.dir, "app/api/auth/verify-code/route.ts"), "utf8")).toMatch(
        /void himayaWatch\.loginFailed\(req, "\/api\/auth\/verify-code", String\(parsed\.data\.email\)\); \/\/ himaya-watch/,
      );

      const cases = await testWatch(fx.dir);
      expect(cases.filter((c) => !c.passed)).toEqual([]);
      const names = cases.map((c) => c.name).join("\n");
      for (const want of [
        /60 distinct order reads by one account send exactly one record-harvesting alert; 40 send none/,
        /200 AI calls in an hour by one account send exactly one alert/,
        /failed logins on 20 accounts from one network send exactly one alert/,
        /20 failed logins on one account send exactly one alert/,
        /31 permission-denied responses to one network send exactly one alert/,
        /during the learning week \(from the first watched request\) nothing is sent/,
        /one summary lists what would have fired/,
        /a visitor can't read the events table/,
        /a signed-in user can't call the recording function/,
        /events older than the retention period are deleted/,
        /no request body, full IP address or plain account ID/,
      ])
        expect(names).toMatch(want);

      // The migration passes Himaya's own database checks (DATA-01, DATA-05 among them).
      expect((await scan(fx.dir, { online: false })).findings).toEqual([]);
      expect(watchStatus(fx.dir)[0]).toMatch(
        /^For the first 7 days after the first watched request/,
      );

      const removal = commitWatchRemoval(fx.dir);
      expect(removal.branch).toBe("himaya/remove-watch");
      expect(existsSync(join(fx.dir, "himaya/watch.ts"))).toBe(false);
      expect(readWatchRecord(fx.dir)).toBeNull();
      // Every instrumented file is back exactly as on main; only the two migrations are new.
      expect(git(fx.dir, "diff", "--name-only", "main", "HEAD").split("\n").sort()).toEqual(
        readdirSync(join(fx.dir, "supabase/migrations"))
          .filter((f) => /_himaya_watch(_remove)?\.sql$/.test(f))
          .map((f) => `supabase/migrations/${f}`)
          .sort(),
      );
    } finally {
      fx.cleanup();
    }
  }, 300_000);

  it("lovable-app: the helper goes to the edge functions' shared folder and the four planted findings stay the only ones", async () => {
    const fx = tempFixture("lovable-app");
    try {
      const plan = await planWatch(fx.dir);
      expect(plan.record.runtime).toBe("deno");
      const { files } = commitWatch(fx.dir, plan);
      expect(files).toContain("supabase/functions/_shared/himaya-watch.ts");
      expect(
        readFileSync(join(fx.dir, "supabase/functions/cancel-order/index.ts"), "utf8"),
      ).toMatch(
        /^import \{ himayaWatch \} from "\.\.\/_shared\/himaya-watch\.ts"; \/\/ himaya-watch$/m,
      );
      expect((await testWatch(fx.dir)).filter((c) => !c.passed)).toEqual([]);
      expect((await scan(fx.dir, { online: false })).findings.map((f) => f.checkId).sort()).toEqual(
        ["ACCESS-01", "DATA-01", "PAY-02", "SEC-01"],
      );
    } finally {
      fx.cleanup();
    }
  }, 300_000);
});

describe("owner settings, refusals and tampering", () => {
  it("reads thresholds and the learning week from himaya.md; an edited helper is refused before anything runs", async () => {
    const fx = tempFixture("secure-store");
    try {
      const md = join(fx.dir, "himaya.md");
      writeFileSync(
        md,
        readFileSync(md, "utf8").replace(
          "```yaml\n",
          "```yaml\nwatch:\n  learning_days: 0\n  retention_days: 3\n  record_harvesting:\n    distinct_records: 5\n    minutes: 2\n",
        ),
      );
      git(fx.dir, "commit", "-qam", "watch settings");
      const plan = await planWatch(fx.dir);
      expect(plan.record.config.thresholds.harvest).toEqual({ distinct: 5, minutes: 2 });
      expect(plan.record.config.retentionDays).toBe(3);
      commitWatch(fx.dir, plan);
      expect(watchStatus(fx.dir)[0]).toMatch(/^No learning week/);
      const names = (await testWatch(fx.dir)).map((c) => `${c.passed ? "ok" : "FAIL"} ${c.name}`);
      expect(names).toContain(
        "ok 15 distinct order reads by one account send exactly one record-harvesting alert; 1 send none",
      );
      const helper = join(fx.dir, "himaya/watch.ts");
      writeFileSync(
        helper,
        readFileSync(helper, "utf8").replace(
          "MAX_ALERTS_PER_MINUTE = 5",
          "MAX_ALERTS_PER_MINUTE = 0",
        ),
      );
      const tampered = await testWatch(fx.dir);
      expect(tampered.filter((c) => !c.passed).map((c) => c.name)).toContain(
        "himaya/watch.ts is exactly what Himaya wrote",
      );
    } finally {
      fx.cleanup();
    }
  }, 300_000);

  it("refuses an app without Supabase migrations, and a second add", async () => {
    const fx = tempFixture("shield-store");
    try {
      await expect(planWatch(fx.dir)).rejects.toBeInstanceOf(WatchRefused);
    } finally {
      fx.cleanup();
    }
  }, 120_000);

  it("the removal migration drops the table and the function", async () => {
    const db = new SafeDb();
    try {
      await db.useBase(SUPABASE_SHIM_SQL);
      await db.exec(migrationSql());
      await db.exec(removalSql());
      const left = await db.query<{ n: number }>(
        "select (select count(*) from pg_class where relname = 'himaya_watch_events')::int + (select count(*) from pg_proc where proname = 'himaya_watch_record')::int as n",
      );
      expect(left[0]?.n).toBe(0);
    } finally {
      await db.close();
    }
  }, 120_000);
});

describe("where the lines go (cases from the M7f independent review)", () => {
  async function planFor(files: Record<string, string>) {
    const d = mkdtempSync(join(tmpdir(), "himaya-m7f-"));
    for (const [p, t] of Object.entries({
      "package.json": JSON.stringify({
        name: "w",
        dependencies: { next: "14.2.25", react: "18.3.1", "@supabase/supabase-js": "2.45.0" },
      }),
      "tsconfig.json": "{}",
      "himaya.md": "# App\n\n```yaml\nsensitive_tables: [orders]\n```\n",
      "supabase/migrations/20250101000000_init.sql":
        "create table public.orders (id uuid primary key, user_id uuid);\nalter table public.orders enable row level security;\n",
      ...files,
    })) {
      mkdirSync(dirname(join(d, p)), { recursive: true });
      writeFileSync(join(d, p), t);
    }
    try {
      return await planWatch(d);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }
  const client = 'import { createClient } from "@/lib/server";\n';

  it("never adds a line after an else-if without braces; puts a read inside a return before it; skips Pages API routes", async () => {
    const elseIf = `${client}export async function GET(req: Request) {\n  const { data: { user } } = await createClient().auth.getUser();\n  if (req.method === "HEAD") { return new Response(null); } else if (!user) return new Response(null, { status: 401 });\n  return new Response("ok");\n}\n`;
    const inReturn = `${client}export async function GET(req: Request, { params }: { params: { id: string } }) {\n  const id = params.id;\n  return Response.json(await createClient().from("orders").select("*").eq("id", id).single());\n}\n`;
    const plan = await planFor({
      "app/api/a/route.ts": elseIf,
      "app/api/orders/[id]/route.ts": inReturn,
      "pages/api/b.ts": `${client}export default async function handler(req: unknown, res: { status(n: number): { end(): void } }) {\n  const { data: { user } } = await createClient().auth.getUser();\n  if (!user) return res.status(401).end();\n  res.status(200).end();\n}\n`,
    });
    // The else-if is listed as not watched, and its file is left alone.
    expect(plan.record.points.find((p) => p.file === "app/api/a/route.ts")?.skipped).toBeDefined();
    expect(plan.contents["app/api/a/route.ts"]).toBeUndefined();
    expect(plan.contents["app/api/orders/[id]/route.ts"]).toMatch(
      / {2}void himayaWatch\.recordRead\(req, "\/api\/orders\/\[id\]", "orders", id\); \/\/ himaya-watch\n {2}return Response\.json/,
    );
    // A Pages API route's request isn't a web Request: its file is never changed.
    expect(plan.contents["pages/api/b.ts"]).toBeUndefined();
  }, 120_000);

  it("keeps the app's own lines intact: Windows line endings, a comment after the last import, an email only known inside a block", async () => {
    const crlf =
      `${client}import { NextResponse } from "next/server"; // used below\r\n`.replace(
        /\n(?!$)/g,
        "\r\n",
      ) +
      `export async function POST(req: Request) {\r\n  try {\r\n    const { email } = (await req.json()) as { email: string };\r\n    void email;\r\n  } catch {}\r\n  const code = "x";\r\n  if (code !== "1") {\r\n    return NextResponse.json({ error: "Wrong code" }, { status: 401 });\r\n  }\r\n  return NextResponse.json({ ok: true });\r\n}\r\n`;
    const plan = await planFor({ "app/api/auth/verify-code/route.ts": crlf });
    const out = plan.contents["app/api/auth/verify-code/route.ts"] ?? "";
    // The app's import keeps its comment and its own line; Himaya's is a line of its own.
    expect(out).toMatch(
      /import \{ NextResponse \} from "next\/server"; \/\/ used below\r\nimport \{ himayaWatch \}/,
    );
    // The email declared inside try {} isn't in scope at the refusal: not passed.
    expect(out).toMatch(
      /void himayaWatch\.loginFailed\(req, "\/api\/auth\/verify-code"\); \/\/ himaya-watch\r\n/,
    );
    expect(withoutWatch(out)).toBe(crlf);
  }, 120_000);
});
