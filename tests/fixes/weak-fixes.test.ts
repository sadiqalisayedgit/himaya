/**
 * M9 weak-fix tests (from the research: one passing test overstates a fix). For each check, a
 * deliberately incomplete fix that stops only the first attack must be caught by verify (another
 * variant, a held-out variant or the sibling re-scan); a fix that blocks everyone must fail the
 * legitimate-use check; an edited proof file must make verify refuse.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { tempFixture, type TempFixture } from "../helpers/fixture.js";
import { freshBranch, git, spec } from "../helpers/fixes.js";
import { planProof, verifyFix, type VerifyOutcome } from "../../src/proofs/engine.js";
import { PROOFS_RECORD, proofPath, writeProof } from "../../src/proofs/file.js";
import { Tree } from "../../src/proofs/tree.js";
import { FixRefused } from "../../src/proofs/types.js";

let fx: TempFixture;
beforeAll(() => {
  fx = tempFixture("vulnerable-store");
});
afterAll(() => fx.cleanup());

const MIGRATION = "supabase/migrations/20261001000000_weak_fix.sql";

/** Plans the real proof, then commits the given change instead of Himaya's fix, and verifies. */
async function tryFix(check: string, change: (dir: string) => void): Promise<VerifyOutcome> {
  freshBranch(fx.dir, check);
  const tree = new Tree(fx.dir, "this branch");
  try {
    writeProof(fx.dir, check, (await planProof(tree, spec(check))).text);
  } finally {
    await tree.dispose();
  }
  change(fx.dir);
  git(fx.dir, "add", "-A");
  git(fx.dir, "commit", "-qm", `weak fix ${check}`);
  return verifyFix(fx.dir, check, spec(check));
}

const edit = (dir: string, file: string, from: string, to: string) => {
  const p = join(dir, file);
  const text = readFileSync(p, "utf8");
  expect(text).toContain(from);
  writeFileSync(p, text.replace(from, to));
};
const sql = (dir: string, lines: string[]) =>
  writeFileSync(join(dir, MIGRATION), lines.join("\n") + "\n");

/** Each weak fix stops the first attack the proof names and nothing more. */
const WEAK: [string, (dir: string) => void][] = [
  [
    "DATA-01",
    (d) =>
      sql(d, [
        "alter table public.orders enable row level security;",
        `create policy "own read" on public.orders for select to authenticated using (user_id = (select auth.uid()));`,
        `create policy "anyone read" on public.orders for select to anon using (true);`,
        `create policy "anyone change" on public.orders for update using (true);`,
        `create policy "anyone delete" on public.orders for delete using (true);`,
      ]),
  ],
  [
    "DATA-02",
    (d) =>
      sql(d, [
        `drop policy "order_items: signed-in users can read" on public.order_items;`,
        `create policy "order_items: own" on public.order_items for select to authenticated using (exists (select 1 from public.orders o where o.id = order_id and o.user_id = (select auth.uid())));`,
      ]),
  ],
  [
    "DATA-04",
    (d) =>
      sql(d, [
        "revoke update on public.profiles from authenticated;",
        "grant update (display_name, avatar_url, credits, loyalty_points) on public.profiles to authenticated;",
      ]),
  ],
  [
    "ACCESS-01",
    (d) =>
      edit(
        d,
        "app/api/orders/[id]/cancel/route.ts",
        "  const supabase = createClient();",
        `  if (!_req.headers.get("cookie")) return NextResponse.json({ error: "no" }, { status: 401 });\n  const supabase = createClient();`,
      ),
  ],
  [
    "ACCESS-03",
    (d) =>
      edit(
        d,
        "app/api/orders/[id]/route.ts",
        "  const supabase = createClient();",
        `  const supabase = createClient();\n  const { data: who } = await supabase.auth.getUser();\n  if (!who.user) return NextResponse.json({ error: "Sign in" }, { status: 401 });`,
      ),
  ],
  [
    "ACCESS-04",
    (d) =>
      edit(
        d,
        "app/auth/callback/route.ts",
        "return NextResponse.redirect(next);",
        `return NextResponse.redirect(next.startsWith("https://") ? \`\${origin}/\` : next);`,
      ),
  ],
  [
    "INJ-01",
    (d) =>
      edit(
        d,
        "app/api/search/route.ts",
        '.get("q") ?? ""',
        '.get("q")?.replace("id.neq.0", "") ?? ""',
      ),
  ],
  [
    "PAY-02",
    (d) =>
      edit(
        d,
        "app/api/stripe/webhook/route.ts",
        "  const event = await req.json();",
        `  if (!req.headers.get("stripe-signature")) return NextResponse.json({ error: "unsigned" }, { status: 400 });\n  const event = await req.json();`,
      ),
  ],
  [
    "PAY-03",
    (d) =>
      edit(
        d,
        "app/api/razorpay/webhook/route.ts",
        '.eq("razorpay_order_id", payment.order_id)',
        '.eq("razorpay_order_id", payment.order_id)\n      .eq("total_paise", payment.amount)',
      ),
  ],
  [
    "AI-01",
    (d) =>
      edit(
        d,
        "app/api/assistant/route.ts",
        "  const { messages } = await req.json();",
        `  const { data: who } = await (await import("@/lib/supabase/server")).createClient().auth.getUser();\n  if (!who.user) return NextResponse.json({ error: "Sign in" }, { status: 401 });\n  const { messages } = await req.json();`,
      ),
  ],
  ["AGENT-02", (d) => edit(d, ".claude/settings.json", '"defaultMode": "bypassPermissions",', "")],
];

describe("weak fixes are caught", () => {
  it.each(WEAK)(
    "%s: a fix that stops only the first attack doesn't pass",
    async (check, change) => {
      const r = await tryFix(check, change);
      expect(r.passed).toBe(false);
      expect(r.problems.length).toBeGreaterThan(0);
    },
    90_000,
  );

  it("and the catch is the right one: DATA-01's other core attacks, not the first", async () => {
    const r = await tryFix("DATA-01", WEAK[0]?.[1] ?? (() => undefined));
    expect(r.core[0]?.after?.held).toBe(true);
    expect(r.core.slice(1).some((c) => c.after?.held === false)).toBe(true);
  }, 90_000);
});

describe("fixes that block everyone fail legitimate use", () => {
  it.each<[string, (dir: string) => void]>([
    ["DATA-01", (d) => sql(d, ["alter table public.orders enable row level security;"])],
    [
      "ACCESS-01",
      (d) =>
        edit(
          d,
          "app/api/orders/[id]/cancel/route.ts",
          "  const supabase = createClient();",
          `  return NextResponse.json({ error: "closed" }, { status: 401 });\n  const supabase = createClient();`,
        ),
    ],
    [
      "PAY-02",
      (d) =>
        edit(
          d,
          "app/api/stripe/webhook/route.ts",
          "  const event = await req.json();",
          `  return NextResponse.json({ error: "closed" }, { status: 400 });\n  const event = await req.json();`,
        ),
    ],
  ])(
    "%s",
    async (check, change) => {
      const r = await tryFix(check, change);
      expect(r.passed).toBe(false);
      expect(r.legit.some((l) => l.after?.held === false)).toBe(true);
      expect(r.problems.some((p) => /Legitimate use broke/.test(p))).toBe(true);
    },
    90_000,
  );
});

describe("verify refuses a proof the fixer changed", () => {
  it("an edited proof file (hash no longer matches)", async () => {
    freshBranch(fx.dir, "DATA-01");
    const tree = new Tree(fx.dir, "x");
    try {
      writeProof(fx.dir, "DATA-01", (await planProof(tree, spec("DATA-01"))).text);
    } finally {
      await tree.dispose();
    }
    edit(
      fx.dir,
      proofPath("DATA-01"),
      "a visitor who isn't signed in could read",
      "a visitor could read",
    );
    git(fx.dir, "add", "-A");
    git(fx.dir, "commit", "-qm", "edited proof");
    await expect(verifyFix(fx.dir, "DATA-01", spec("DATA-01"))).rejects.toThrow(FixRefused);
    await expect(verifyFix(fx.dir, "DATA-01", spec("DATA-01"))).rejects.toThrow(
      /changed since Himaya wrote it/,
    );
  }, 90_000);

  it("an edited proof with its hash updated to match (still not the engine's proof)", async () => {
    freshBranch(fx.dir, "DATA-01");
    const tree = new Tree(fx.dir, "x");
    let text: string;
    try {
      text = (await planProof(tree, spec("DATA-01"))).text;
    } finally {
      await tree.dispose();
    }
    // Drop a core attack from the data and re-record the hash, as a fixer covering tracks would.
    const weaker = text.replace(
      /"another signed-in customer could read a customer's orders",/g,
      "",
    );
    writeProof(fx.dir, "DATA-01", weaker);
    const record = JSON.parse(readFileSync(join(fx.dir, PROOFS_RECORD), "utf8")) as {
      proofs: Record<string, { sha256: string }>;
    };
    expect(record.proofs["DATA-01"]?.sha256).toBe(
      createHash("sha256").update(weaker).digest("hex"),
    );
    git(fx.dir, "add", "-A");
    git(fx.dir, "commit", "-qm", "weaker proof");
    await expect(verifyFix(fx.dir, "DATA-01", spec("DATA-01"))).rejects.toThrow(
      /isn't the one Himaya writes/,
    );
  }, 90_000);
});
