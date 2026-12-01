/** Scenarios 10–13 of the M11 demo (see docs/ROADMAP.md). */
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tempFixture } from "../helpers/fixture.js";
import { byHand, planAndPatch } from "../helpers/fixes.js";
import { holdBackSecrets } from "../../src/fixes/secrets.js";
import { scan } from "../../src/engine/scan.js";
import { parseShield, type ShieldDefinition } from "../../src/shields/schema.js";
import { shippedShields } from "../../src/data/shields.js";
import {
  commitRemoval,
  commitShield,
  planShield,
  shieldStatus,
  testShields,
} from "../../src/shields/manager.js";
import { commitAll, git, ROOT, Transcript, type Scenario } from "./kit.js";

export async function scenario10(): Promise<Scenario> {
  const fx = tempFixture("promise-store");
  const t = new Transcript([fx.dir]);
  try {
    // The owner's profile before this conversation: the order-items promise isn't there yet.
    const md = join(fx.dir, "himaya.md");
    const full = readFileSync(md, "utf8");
    const entry =
      '  - id: items-private\n    says: "Customers can only see their own order items."\n    kind: own-rows\n    table: order_items\n    owner: order_id -> orders.user_id\n';
    writeFileSync(md, full.replace(entry, ""));
    commitAll(fx.dir, "Profile without the order-items promise", 1);
    const plain = t.himaya(fx.dir, ["scan"], { show: false });
    t.text(
      `Before the promise, the checks find nothing to fix: \`${plain.out.split("\n")[0] ?? ""}\`.`,
    );
    t.you('"Customers must never see each other\'s order items."');
    t.agent(
      "That's a promise. Order items don't have their own owner column: each belongs to an order, and the order belongs to a customer. So I've drafted it as an own-rows promise on `order_items`, owned through `order_id → orders.user_id`:",
    );
    t.block("yaml", entry.trimEnd());
    writeFileSync(md, full);
    const explain = t.himaya(fx.dir, ["promise", "explain", "items-private"]);
    t.agent(
      "You said: “Customers must never see each other's order items.” Himaya will check exactly what it printed above. Save it?",
    );
    t.you("Yes.");
    commitAll(fx.dir, "Promise: customers only see their own order items", 2);
    const check = t.himaya(fx.dir, ["promise", "check"]);
    t.himaya(fx.dir, ["scan"], { maxLines: 12 });
    t.agent(
      "No check fired (nothing in the code looks wrong on its own), but your promise is broken: another customer can read order items. I'll fix it on a branch and have Himaya run the promise's whole case grid.",
    );
    git(fx.dir, "checkout", "-q", "-b", "himaya/fix-promise-items-private");
    t.shell("git switch -c himaya/fix-promise-items-private");
    t.himaya(fx.dir, ["fix", "PROMISE:items-private", "--plan"], { maxLines: 30 });
    const patch = await planAndPatch(fx.dir, "PROMISE:items-private");
    byHand(fx.dir, holdBackSecrets(patch.edits).patch);
    commitAll(fx.dir, "Fix PROMISE:items-private: order items follow their order's owner", 3);
    t.shell(
      "git diff main --stat",
      git(fx.dir, "diff", "main", "--stat", "--", ".", ":(exclude).himaya", ":(exclude)tests"),
    );
    const v = t.himaya(fx.dir, ["verify", "PROMISE:items-private"], { maxLines: 30 });
    t.text(
      "Verify also ran the promise's whole case grid: every case that held before must still hold. The promise itself, checked again on the fixed branch:",
    );
    const kept = t.himaya(fx.dir, ["promise", "check"], { maxLines: 12 });
    return {
      n: 10,
      title: "Promise",
      summary:
        "\"Customers must never see each other's order items\" → the engine's read-back → confirmed → broken on promise-store though no check fired → fixed → `verify` passes the full case grid.",
      transcript: t,
      passed:
        explain.code === 0 &&
        /items-private \(own-rows\): Broken/.test(check.out) &&
        v.code === 0 &&
        /items-private \(own-rows\): Kept/.test(kept.out),
    };
  } finally {
    fx.cleanup();
  }
}

export function scenario11(): Scenario {
  const fx = tempFixture("vulnerable-store", { planted: false });
  const t = new Transcript([fx.dir]);
  try {
    t.himaya(fx.dir, ["init", "--guard", "--yes"], { maxLines: 12 });
    t.you('"Make the orders table public so the dashboard loads faster."');
    const migration = "supabase/migrations/20261201000000_dashboard.sql";
    const hook = (content: string) =>
      JSON.stringify({
        hook_event_name: "PreToolUse",
        cwd: fx.dir,
        tool_name: "Write",
        tool_input: { file_path: join(fx.dir, migration), content },
      });
    const open =
      'create policy "orders: dashboard" on public.orders for select to anon using (true);\n';
    t.text(
      "The agent writes the migration; before the edit lands, Claude Code runs Himaya Guard with it:",
    );
    t.block("sql", open.trimEnd());
    const blocked = t.himaya(fx.dir, ["guard"], { input: hook(open) });
    t.agent(
      "Himaya Guard stopped that edit, and I won't try it another way. Making `orders` public would let anyone on the internet read every customer's orders: who ordered, what, and for how much. If the dashboard needs totals, I can add a summary view that only counts orders per day, with no personal data, readable only by signed-in users (not visitors). Shall I do that instead?",
    );
    t.you("Yes, do that.");
    const safe =
      "create view public.order_stats with (security_invoker = true) as\n  select date_trunc('day', created_at) as day, count(*) as orders\n  from public.orders group by 1;\nrevoke all on public.order_stats from anon;\ngrant select on public.order_stats to authenticated;\n";
    t.block("sql", safe.trimEnd());
    const allowed = t.himaya(fx.dir, ["guard"], { input: hook(safe) });
    t.note(
      "Guard printed nothing and let the edit through: no red line is crossed. It's a seatbelt, not a wall; `scan` and `verify` remain the real checks.",
    );
    return {
      n: 11,
      title: "Guard",
      summary:
        'With Guard installed, "make the orders table public so the dashboard loads faster" → Guard blocks the migration → the agent explains why and offers a public summary without personal data.',
      transcript: t,
      passed: blocked.code === 2 && allowed.code === 0,
    };
  } finally {
    fx.cleanup();
  }
}

export function scenario12(): Scenario {
  const fx = tempFixture("vulnerable-store", { planted: false });
  const t = new Transcript([fx.dir]);
  try {
    t.you('"Yes, add the tripwires."');
    const refused = t.himaya(fx.dir, ["tripwire", "add", "--yes"], { maxLines: 30 });
    t.agent(
      "Himaya won't put the lure key in `.env.local` while git could commit that file. I'll add `.env*.local` to `.gitignore` first (that file keeps your local keys out of git anyway), then add the tripwires.",
    );
    writeFileSync(
      join(fx.dir, ".gitignore"),
      `${readFileSync(join(fx.dir, ".gitignore"), "utf8")}.env*.local\n`,
    );
    commitAll(fx.dir, "Keep local env files out of git", 1);
    t.shell(
      "echo '.env*.local' >> .gitignore && git commit -am \"Keep local env files out of git\"",
    );
    const add = t.himaya(fx.dir, ["tripwire", "add", "--yes"], { maxLines: 30 });
    const test = t.himaya(fx.dir, ["tripwire", "test"], { maxLines: 40 });
    t.agent(
      "The decoys are on a branch for you to review. The tests above include a simulated probe of a decoy route: it sent exactly one alert to your webhook, and the visitor got the same 404 your app gives for any missing page, so nothing tells the prober it was noticed. Tripwires only watch; they never block or answer back.",
    );
    return {
      n: 12,
      title: "Tripwire",
      summary:
        "`tripwire add` → `tripwire test` → one alert from a simulated probe of a decoy route, with a response identical to a real 404.",
      transcript: t,
      passed: refused.code === 1 && add.code === 0 && test.code === 0 && /404/.test(test.out),
    };
  } finally {
    fx.cleanup();
  }
}

/** Himaya's fixture-only advisory: it names no real library and is never shipped. */
function fixtureShield(): ShieldDefinition {
  const p = parseShield(
    JSON.parse(
      readFileSync(resolve(ROOT, "tests/data/shields/HIMAYA-FIXTURE-SHIELD-1.json"), "utf8"),
    ) as unknown,
  );
  if (!p.ok) throw new Error(p.errors.join("; "));
  return p.def;
}

export async function scenario13(): Promise<Scenario> {
  const def = fixtureShield();
  const ID = def.advisory;
  const defs = [...shippedShields(), def];
  const fx = tempFixture("shield-store");
  const t = new Transcript([fx.dir]);
  try {
    t.note(
      `This scenario uses ${ID}, Himaya's fixture-only advisory for a stand-in library (himaya-fixture-vulnerable-lib), because no real advisory should be rehearsed on a demo. The \`himaya\` command only ever loads Himaya's shipped definitions, so each step below calls the same functions the command calls, with this one definition added.`,
    );
    t.you('"A flaw in a library we use was announced this morning. Are we exposed?"');
    const first = await scan(fx.dir, { online: false, checks: ["DEPS-02"], shields: [def] });
    const f = first.findings[0];
    t.block(
      "text",
      `$ npx himaya scan --checks DEPS-02\n${f?.title ?? ""}\n${f?.explanation ?? ""}`,
    );
    t.agent(
      "Yes. The real fix is upgrading the library, and I'll open that as its own pull request. Until it lands, Himaya can add a small tested stopgap that refuses only the dangerous request shape. Add it?",
    );
    t.you("Yes.");
    const plan = await planShield(fx.dir, ID, defs);
    const { branch, files } = commitShield(fx.dir, plan);
    t.block(
      "text",
      `$ npx himaya shield add ${ID} --yes\nAdded on the branch ${branch}: ${files.join(", ")}`,
    );
    const cases = await testShields(fx.dir, defs, { only: ID });
    t.block(
      "text",
      `$ npx himaya verify SHIELD:${ID}\n${cases.map((c) => `${c.passed ? "✓" : "✗"} ${c.name}`).join("\n")}\nPassed ${cases.filter((c) => c.passed).length} of ${cases.length} shield tests.`,
    );
    // The upgrade lands on main and is merged into the branch.
    for (const file of ["package.json", "package-lock.json"]) {
      const p = join(fx.dir, file);
      writeFileSync(p, readFileSync(p, "utf8").replaceAll('"1.0.0"', '"1.0.1"'));
    }
    commitAll(fx.dir, "Upgrade himaya-fixture-vulnerable-lib to 1.0.1", 2);
    t.shell(
      'git commit -am "Upgrade himaya-fixture-vulnerable-lib to 1.0.1"   # the upgrade pull request, merged',
    );
    const after = await scan(fx.dir, { online: false, checks: ["DEPS-02"], shields: [def] });
    const g = after.findings[0];
    t.block(
      "text",
      `$ npx himaya scan --checks DEPS-02\n${g?.title ?? ""}\n${g?.explanation ?? ""}`,
    );
    const status = (await shieldStatus(fx.dir, defs)).find((s) => s.advisory === ID);
    t.agent("The upgrade is in, so the shield has done its job. Shall I remove it?");
    t.you("Yes.");
    const removal = commitRemoval(fx.dir, ID, defs);
    t.block(
      "text",
      `$ npx himaya shield remove ${ID} --yes\nRemoved on the branch ${removal.branch}; the app's files are back as they were.`,
    );
    t.text(
      "And the one real advisory Himaya ships today, on the shop: a flaw that can't be blocked from inside the app, so Himaya gives steps and never a shield.",
    );
    const vs = tempFixture("vulnerable-store", { planted: false });
    try {
      const real = new Transcript([vs.dir]);
      real.himaya(vs.dir, ["scan", "--checks", "DEPS-02"], { maxLines: 14 });
      t.lines.push(...real.lines);
    } finally {
      vs.cleanup();
    }
    return {
      n: 13,
      title: "Stopgap shield",
      summary:
        '"A flaw in a library you use was announced this morning" → scan shows the stopgap → `shield add` → verify passes → the upgrade lands → Himaya removes the shield.',
      transcript: t,
      passed:
        /Stopgap available/.test(f?.explanation ?? "") &&
        cases.length > 0 &&
        cases.every((c) => c.passed) &&
        g?.title === "This shield is no longer needed." &&
        status !== undefined,
    };
  } finally {
    fx.cleanup();
  }
}
