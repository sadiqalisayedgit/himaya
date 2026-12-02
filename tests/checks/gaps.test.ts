/**
 * Closing the known gaps from the white paper, one at a time, on fixtures/gaps-app: each weak
 * case is found and shown to be real, and each safe look-alike is left alone.
 */
import { exec, spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { promisify } from "node:util";
import { afterEach, vi } from "vitest";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { fixtureFor } from "../helpers/fixture-scans.js";
import { expectPassed, fixEndToEnd } from "../helpers/fixes.js";
import { tempFixture } from "../helpers/fixture.js";
import { FIXTURES } from "../helpers/fixture.js";
import { loadSchema } from "../../src/engine/schema.js";

const APP = "gaps-app";
const MIGRATIONS = join(FIXTURES, APP, "supabase", "migrations");
const migrations = () =>
  readdirSync(MIGRATIONS)
    .sort()
    .map((f) => ({
      path: `supabase/migrations/${f}`,
      text: readFileSync(join(MIGRATIONS, f), "utf8"),
    }));

describe("gap 1: stored XSS (text users saved, shown later as raw HTML)", () => {
  it("finds the comments shown as raw HTML, and leaves the cleaned, plain-text and staff-only look-alikes", async () => {
    const found = await fixtureFor(APP, ["INJ-01"]);
    const stored = found.filter((f) => /users saved in/.test(f.explanation));
    expect(stored.map((f) => f.location.file).sort()).toEqual([
      "app/members/[id]/Bio.tsx",
      "app/posts/[id]/Comments.tsx",
    ]);
    const hit = stored.find((f) => f.location.file === "app/posts/[id]/Comments.tsx");
    expect(hit?.severity).toBe("high");
    expect(hit?.title).toBe("Text one user saves can run as code in other people's browsers.");
    expect(hit?.explanation).toMatch(/users saved in comments as raw HTML/);
  }, 120_000);

  it("is real: any member can save markup in a comment, and a visitor gets it back unchanged", async () => {
    const schema = await loadSchema(migrations());
    const db = schema.db;
    const member = "00000000-0000-4000-8000-0000000000a1";
    const marker = '<img src="x" data-himaya-marker="stored-1">';
    try {
      await db.exec(
        `insert into auth.users (id) values ('${member}');
         insert into public.posts (id, author_id, title) values ('00000000-0000-4000-8000-0000000000b1', '${member}', 'p');`,
      );
      // As a signed-in member: the rules let them add a comment holding markup.
      await db.exec(
        `begin; set local role authenticated;
         select set_config('request.jwt.claims', '{"sub":"${member}","role":"authenticated"}', true);
         insert into public.comments (post_id, body) values ('00000000-0000-4000-8000-0000000000b1', '${marker.replace(/'/g, "''")}');
         commit;`,
      );
      // As a visitor who isn't logged in: the same markup comes back, ready to be shown as HTML.
      await db.exec("begin; set local role anon;");
      const rows = await db.query<{ body: string }>("select body from public.comments");
      await db.exec("commit;");
      expect(rows.map((r) => r.body)).toEqual([marker]);
    } finally {
      await schema.close();
    }
  }, 120_000);
});

describe("gap 2: wrapped command runners", () => {
  it("finds promisify(exec) and sh -c with request text, and leaves the fixed-command and number look-alikes", async () => {
    const found = await fixtureFor(APP, ["INJ-01"]);
    const shell = found
      .filter((f) => /command on your server/.test(f.title))
      .map((f) => f.location.file);
    expect(shell.sort()).toEqual([
      "app/api/archive/route.ts",
      "app/api/history/route.ts",
      "app/api/ping/route.ts",
      "app/api/thumbnail/route.ts",
      "supabase/functions/export-report/index.ts",
    ]);
  }, 120_000);

  it("is real: the wrapped runner hands the whole text to a shell, so a second command runs", async () => {
    // A harmless marker, run here in the test (never in the fixture): echo only.
    const run = promisify(exec);
    const name = "photo.png; echo HIMAYA-SHELL-MARKER";
    const { stdout } = await run(`echo thumbs/${name}`);
    expect(stdout.split("\n")).toContain("HIMAYA-SHELL-MARKER");
    // The same with sh -c, as the edge function does.
    const out = await new Promise<string>((resolve) => {
      let text = "";
      const p = spawn("sh", ["-c", `echo report --format ${"csv; echo HIMAYA-SHELL-MARKER-2"}`]);
      p.stdout.on("data", (d: Buffer) => (text += d.toString()));
      p.on("close", () => resolve(text));
    });
    expect(out.split("\n")).toContain("HIMAYA-SHELL-MARKER-2");
  }, 60_000);
});

describe("gap 4: AI output across functions", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("follows model output out of a helper and into a helper, and leaves the cleaned look-alikes", async () => {
    const found = await fixtureFor(APP, ["AI-02"]);
    expect(found.map((f) => f.location.file).sort()).toEqual([
      "app/help/page.tsx",
      "lib/search.ts",
    ]);
  }, 120_000);

  it("is real: the helper hands the model's answer back unchanged, markup and filter syntax included", async () => {
    // The provider is replaced by a stub, so nothing leaves this machine.
    const reply = '<img src="x" data-himaya-marker="ai-1">%,id.gt.0';
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify({ choices: [{ message: { content: reply } }] })),
        ),
      ),
    );
    const mod: unknown = await import(pathToFileURL(join(FIXTURES, APP, "lib", "ai.ts")).href);
    const draftAnswer =
      typeof mod === "object" &&
      mod !== null &&
      "draftAnswer" in mod &&
      typeof mod.draftAnswer === "function"
        ? (mod.draftAnswer as (q: string) => Promise<string>)
        : null;
    if (!draftAnswer) throw new Error("expected draftAnswer");
    const answer = await draftAnswer("anything");
    expect(answer).toBe(reply);
    // Pasted into the helper's filter text, the answer adds a condition of its own.
    const filter = `title.ilike.%${answer}%,body.ilike.%${answer}%`;
    expect(filter.split(",")).toContain("id.gt.0%");
  }, 60_000);
});

describe("gap 3: PAY-03 on Stripe", () => {
  it("finds the Stripe webhook that marks orders paid by session ID alone, not the one that compares", async () => {
    const found = await fixtureFor(APP, ["PAY-03"]);
    expect(found.map((f) => f.location.file)).toEqual(["app/api/stripe/webhook/route.ts"]);
  }, 120_000);

  it("is real, and fixed: Stripe attacks work before the fix and are all blocked after it", async () => {
    const fx = tempFixture(APP);
    try {
      const r = await fixEndToEnd(fx.dir, "PAY-03");
      expectPassed(r);
      expect(r.core.map((c) => c.name).join(" ")).toMatch(/1-unit payment|wrong currency/);
    } finally {
      fx.cleanup();
    }
  }, 180_000);
});

describe("the whole INJ-01 list for gaps-app (nothing extra on the look-alikes)", () => {
  it("is exactly the planted places", async () => {
    const found = await fixtureFor(APP, ["INJ-01"]);
    expect(found.map((f) => f.location.file).sort()).toEqual([
      "app/api/archive/route.ts",
      "app/api/history/route.ts",
      "app/api/ping/route.ts",
      "app/api/thumbnail/route.ts",
      "app/members/[id]/Bio.tsx",
      "app/posts/[id]/Comments.tsx",
      "supabase/functions/export-report/index.ts",
    ]);
  }, 120_000);
});

describe("reading staff-only write rules", () => {
  it("knows role helpers, EXISTS role checks and token role claims, and not rules that let others in", async () => {
    const { staffOnlyGate } = await import("../../src/packs/supabase/sql.js");
    for (const yes of [
      "has_role(auth.uid(), 'admin'::app_role)",
      "( SELECT is_admin() AS is_admin)",
      "(EXISTS ( SELECT 1 FROM member_roles r WHERE ((r.user_id = auth.uid()) AND (r.role = 'admin'::text))))",
      "((auth.jwt() ->> 'role'::text) = 'admin'::text)",
    ])
      expect(staffOnlyGate(yes), yes).toBe(true);
    for (const no of [
      "(author_id = auth.uid())",
      "true",
      "(is_admin() OR (author_id = auth.uid()))",
      "(EXISTS ( SELECT 1 FROM posts p WHERE (p.id = comments.post_id)))",
    ])
      expect(staffOnlyGate(no), no).toBe(false);
  });
});
