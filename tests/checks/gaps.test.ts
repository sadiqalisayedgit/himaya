/**
 * Closing the known gaps from the white paper, one at a time, on fixtures/gaps-app: each weak
 * case is found and shown to be real, and each safe look-alike is left alone.
 */
import { exec, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import { afterEach, vi } from "vitest";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { fixtureFor } from "../helpers/fixture-scans.js";
import { expectPassed, fixEndToEnd } from "../helpers/fixes.js";
import { tempFixture } from "../helpers/fixture.js";
import { FIXTURES } from "../helpers/fixture.js";
import { loadSchema } from "../../src/engine/schema.js";
import { scan } from "../../src/engine/scan.js";
import type { LeadResult } from "../../src/universal/gate.js";
import { deepItems, familyPrefix, mergeResults, type DeepItem } from "../../src/universal/merge.js";
import { runToJson, runToText, universalSummary, type RunReport } from "../../src/universal/run.js";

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
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("follows model output out of a helper and into a helper, and leaves the cleaned look-alikes", async () => {
    const found = await fixtureFor(APP, ["AI-02"]);
    expect(found.map((f) => f.location.file).sort()).toEqual([
      "app/help/page.tsx",
      "lib/search.ts",
    ]);
    // The helper's finding says where the model output came from.
    expect(found.find((f) => f.location.file === "lib/search.ts")?.explanation).toMatch(
      /handed in by app\/api\/related\/route\.ts:\d+/,
    );
  }, 120_000);

  it("is real: the helper hands the model's answer back unchanged, markup and filter syntax included", async () => {
    // The provider is replaced by a stub and the key emptied, so nothing leaves this machine.
    vi.stubEnv("OPENAI_API_KEY", "");
    const reply = '<img src="x" data-himaya-marker="ai-1">,himaya_marker.eq.1';
    const stub = vi.fn((_url: string) =>
      Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: reply } }] }))),
    );
    vi.stubGlobal("fetch", stub);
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
    expect(stub).toHaveBeenCalledTimes(1);
    expect(stub.mock.calls[0]?.[0]).toBe("https://api.openai.com/v1/chat/completions");
    // The helper's filter template, with the answer pasted in unchanged: the inert marker's comma
    // ends up as a separator of the filter syntax, not as text being searched for.
    const filter = `title.ilike.%${answer}%,body.ilike.%${answer}%`;
    expect(filter.split(",")).toContain("himaya_marker.eq.1%");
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

describe("gap 5: deep and universal results merged into one report", () => {
  const result = (
    file: string,
    line: number,
    family: string,
    label: "Confirmed by running" | "Unconfirmed lead",
    fixed = false,
  ): LeadResult => ({
    lead: {
      id: `L-${file}-${line}-${family}`,
      agent: "hunter-1",
      file,
      line,
      claim: `a problem at ${file}`,
      family,
      reproduce: "steps",
    },
    label,
    reason: label === "Unconfirmed lead" ? "the reproduction didn't fail" : "the fix wasn't tried",
    fixed,
    resultLine: fixed ? "Fixed and re-tested" : null,
    confirmRuns: [],
    attempts: [],
    hashes: {},
    refusedVariants: [],
  });
  const item = (checkId: string, title: string, line: number, endLine?: number): DeepItem => ({
    checkId,
    title,
    file: "a.ts",
    line,
    ...(endLine !== undefined ? { endLine } : {}),
    severity: "high",
    rank: "Fix now",
  });

  it("shows a problem both ways once, under the deep finding, and keeps everything else apart", async () => {
    const found = await fixtureFor(APP, ["INJ-01"]);
    const comments = found.find((f) => f.location.file === "app/posts/[id]/Comments.tsx");
    if (!comments) throw new Error("expected the stored-XSS finding");
    const deep = deepItems(found, "Fix now");
    const { file, line } = comments.location;
    const same = result(file, line + 2, "stored XSS", "Confirmed by running", true);
    const lookAlike = result("app/posts/[id]/SafeComments.tsx", line, "xss", "Unconfirmed lead");
    const otherFamily = result(file, line, "payment amount", "Unconfirmed lead");
    // Same check family, same file, nearby, but a different kind of injection: kept apart.
    const otherSink = result(file, line + 3, "SQL injection", "Confirmed by running");
    const m = mergeResults(deep, [same, lookAlike, otherFamily, otherSink]);
    const hit = m.deep.find((d) => d.item.file === file);
    expect(hit?.alsoByRunning).toEqual([same]);
    expect(m.results).toEqual([lookAlike, otherFamily, otherSink]);
    // Counted once, and the fix made through the merged result is still counted.
    expect(
      universalSummary(
        m.results,
        deep.length,
        m.deep.flatMap((d) => d.alsoByRunning),
      ),
    ).toBe(
      `Himaya engine (universal): ${deep.length} deep-checked · 1 confirmed by running (0 fixed) · 2 unconfirmed leads · 1 also found by deep checks (counted once, 1 fixed)`,
    );
  }, 120_000);

  it("reads families carefully and merges only the same kind of problem", () => {
    expect(familyPrefix("INJ-01")).toBe("INJ");
    expect(familyPrefix("broken access control")).toBe("ACCESS");
    expect(familyPrefix("RLS policy in a SQL migration")).toBe("DATA");
    expect(familyPrefix("RLS access policy")).toBe("DATA");
    expect(familyPrefix("users can change their own role")).toBe("DATA");
    expect(familyPrefix("no rate limit on login")).toBe("HARD");
    expect(familyPrefix("monkey patching")).toBeNull();
    expect(familyPrefix("threat model gap")).toBeNull();
    const access = [
      item(
        "ACCESS-03",
        "Changing the number in the address bar shows another customer's order.",
        10,
      ),
    ];
    // Too far away, or another file.
    expect(
      mergeResults(access, [result("a.ts", 30, "IDOR", "Confirmed by running")]).results,
    ).toHaveLength(1);
    expect(
      mergeResults(access, [result("b.ts", 10, "IDOR", "Confirmed by running")]).results,
    ).toHaveLength(1);
    // Same kind, nearby: merged. Another kind in the same family nearby: kept apart.
    expect(
      mergeResults(access, [result("a.ts", 13, "IDOR", "Confirmed by running")]).results,
    ).toHaveLength(0);
    expect(
      mergeResults(access, [result("a.ts", 13, "open redirect", "Confirmed by running")]).results,
    ).toHaveLength(1);
    // Naming the check: nearby is enough, but only for that check.
    expect(
      mergeResults(access, [result("a.ts", 13, "ACCESS-03", "Unconfirmed lead")]).results,
    ).toHaveLength(0);
    expect(
      mergeResults(access, [result("a.ts", 13, "ACCESS-04", "Unconfirmed lead")]).results,
    ).toHaveLength(1);
    // A family Himaya can't read is never merged, even on the same line.
    expect(
      mergeResults(access, [result("a.ts", 10, "something unusual", "Unconfirmed lead")]).results,
    ).toHaveLength(1);
    // A hardening lead on the line of a missing-login finding stays separate.
    const login = [item("ACCESS-01", "Anyone can change orders without logging in.", 10)];
    expect(
      mergeResults(login, [result("a.ts", 10, "no rate limit on login", "Confirmed by running")])
        .results,
    ).toHaveLength(1);
    // Inside the deep finding's own lines counts as the same place.
    const wide = [
      item("INJ-01", "Text typed by a visitor can reach your database query directly.", 10, 40),
    ];
    expect(
      mergeResults(wide, [result("a.ts", 35, "SQL injection", "Confirmed by running")]).results,
    ).toHaveLength(0);
  });

  it("keeps a merged result's status in the text report, Fix now first, and marks every copy of agents' words untrusted in JSON", () => {
    const later: DeepItem = { ...item("HARD-03", "t", 50), rank: "Later" };
    const deep = [
      later,
      item("INJ-01", "Text typed by a visitor can reach your database query directly.", 10),
    ];
    const open = result("a.ts", 11, "SQL injection", "Confirmed by running");
    const lead = result("a.ts", 99, "something unusual", "Unconfirmed lead");
    const merged = mergeResults(deep, [open, lead]);
    expect(merged.deep.map((d) => d.item.rank)).toEqual(["Fix now", "Later"]);
    const report: RunReport = {
      root: "/x",
      summaryLine: universalSummary(
        merged.results,
        2,
        merged.deep.flatMap((d) => d.alsoByRunning),
      ),
      deepChecked: 2,
      results: [open, lead],
      merged,
      rejected: [],
      suite: { argv: null, confirmed: false, baseline: null },
      budget: { agents: 1, rounds: 1, minutes: 1, agentsUsed: 1, stopped: null },
    };
    const text = runToText(report);
    expect(text).toContain("- [Fix now] INJ-01:");
    expect(text).toContain("Also reproduced by running: a problem at a.ts (a.ts:11)");
    expect(text).toContain("Not fixed yet: the fix wasn't tried");
    const json: unknown = JSON.parse(runToJson(report));
    const raw = JSON.stringify(json);
    // Every claim appears only inside an untrusted wrapper.
    expect(raw.match(/"claim":"/g) ?? []).toHaveLength(0);
    // Two in results, and each again in the merged view.
    expect((raw.match(/"claim":\{"untrusted":true/g) ?? []).length).toBe(4);
  });
});

describe("gap 3 twins: Stripe handlers that only look covered", () => {
  const head = `import { stripe } from "@/lib/stripe";
import { supabaseAdmin } from "@/lib/admin";
export async function POST(req: Request) {
  const body = await req.text();
  const event = stripe.webhooks.constructEvent(body, req.headers.get("stripe-signature") ?? "", process.env.STRIPE_WEBHOOK_SECRET ?? "");
`;
  const files: Record<string, string> = {
    "package.json": JSON.stringify({
      name: "t",
      dependencies: { next: "14.2.25", stripe: "16.12.0", "@supabase/supabase-js": "2.45.0" },
    }),
    "lib/stripe.ts": `import Stripe from "stripe";\nexport const stripe = new Stripe(process.env.STRIPE_SECRET_KEY ?? "");\n`,
    "lib/admin.ts": `import { createClient } from "@supabase/supabase-js";\nexport const supabaseAdmin = createClient("u", "k");\n`,
    // Must be flagged: "compares" the amount with the stored row itself and a fixed currency.
    "app/api/stripe/selfcheck/route.ts": `${head}  if (event.type === "checkout.session.completed") {
    const session = event.data.object;
    const { data: order } = await supabaseAdmin.from("orders").select("id, amount_cents").eq("stripe_session_id", session.id).single();
    if (!order) return Response.json({});
    await supabaseAdmin.from("orders").update({ status: "paid" }).eq("id", order.id).eq("amount_cents", order.amount_cents).eq("currency", "inr");
  }
  return Response.json({});
}
`,
    // Must be flagged: the first paid branch is covered, the second isn't.
    "app/api/stripe/two-branches/route.ts": `${head}  if (event.type === "checkout.session.completed") {
    const session = event.data.object;
    await supabaseAdmin.from("orders").update({ status: "paid" }).eq("stripe_session_id", session.id).eq("amount_cents", session.amount_total).ilike("currency", session.currency ?? "");
  }
  if (event.type === "payment_intent.succeeded") {
    const intent = event.data.object;
    await supabaseAdmin.from("orders").update({ status: "paid" }).eq("stripe_payment_intent_id", intent.id);
  }
  return Response.json({});
}
`,
    // Must NOT be flagged: the update itself only matches when amount and currency agree.
    "app/api/stripe/conditional/route.ts": `${head}  if (event.type === "checkout.session.completed") {
    const session = event.data.object;
    await supabaseAdmin.from("orders").update({ status: "paid" }).eq("stripe_session_id", session.id).eq("amount_cents", session.amount_total).ilike("currency", session.currency ?? "");
  }
  return Response.json({});
}
`,
  };

  it("still flags a 'comparison' with the stored row and a fixed currency, and a second paid branch left open", async () => {
    const d = mkdtempSync(join(tmpdir(), "himaya-gaps-"));
    try {
      for (const [p, t] of Object.entries(files)) {
        mkdirSync(dirname(join(d, p)), { recursive: true });
        writeFileSync(join(d, p), t);
      }
      const r = await scan(d, { online: false, checks: ["PAY-03"] });
      expect(r.findings.map((f) => f.location.file).sort()).toEqual([
        "app/api/stripe/selfcheck/route.ts",
        "app/api/stripe/two-branches/route.ts",
      ]);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }, 120_000);
});
