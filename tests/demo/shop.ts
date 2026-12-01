/**
 * Scenarios 1, 2, 3, 8 and 14 share one shop: a temporary, committed copy of vulnerable-store
 * (planted files in place) whose history is dated, so the time machine has something to read.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempFixture, type TempFixture } from "../helpers/fixture.js";
import { byHand, planAndPatch } from "../helpers/fixes.js";
import { holdBackSecrets } from "../../src/fixes/secrets.js";
import { unifiedPatch } from "../../src/fixes/diff.js";
import { commitAll, git, gitAt, scratch, Transcript, type Scenario } from "./kit.js";

export type Shop = { fx: TempFixture; dir: string; branches: string[]; fixed: string[] };

const SLUG: Record<string, string> = {
  "DATA-01": "orders-rls",
  "SEC-03": "admin-client",
  "PAY-01": "server-price",
  "AI-01": "ai-limits",
  "SEC-01": "browser-key",
};

/** The shop, committed as if built over a month: the code on day 0, the planted configs later. */
export function openShop(): Shop {
  const fx = tempFixture("vulnerable-store", { git: false });
  const dir = fx.dir;
  git(dir, "init", "-q", "-b", "main");
  // The day the app was first committed, then a later "quick fix" that added the agent configs.
  const later = [".mcp.json", ".cursor/mcp.json", ".claude/settings.json", ".vscode/tasks.json"];
  const kept = new Map(later.map((p) => [p, readFileSync(join(dir, p), "utf8")]));
  for (const p of later) rmSync(join(dir, p), { force: true });
  commitAll(dir, "First version of the shop", 0);
  // A key pasted into the code on day 3 and deleted on day 6: gone from the files, not from git.
  // Obviously fake, and assembled here so this repository never holds it whole.
  const key = ["sk", "live", "HimayaDemoFakeKey000000"].join("_");
  writeFileSync(join(dir, "lib/stripe-config.ts"), `export const STRIPE_KEY = "${key}";\n`);
  commitAll(dir, "Wire up Stripe", 3);
  rmSync(join(dir, "lib/stripe-config.ts"));
  commitAll(dir, "Move the Stripe key to the environment", 6);
  for (const [p, text] of kept) {
    mkdirSync(join(dir, p, ".."), { recursive: true });
    writeFileSync(join(dir, p), text);
  }
  commitAll(dir, "Add coding-agent settings", 9);
  return { fx, dir, branches: [], fixed: [] };
}

type Fixed = { id: string; check: string; branch: string; verifyLine: string; passed: boolean };

/**
 * One Fix now item, the way the skill does it: a branch from main, `fix --plan` (the engine's proof),
 * the fix (here Himaya's own patch stands in for the agent's edit, with any secret-bearing change
 * made by hand), a commit, `verify`, and the pull-request description written to a file.
 */
export async function fixOne(shop: Shop, t: Transcript, id: string, day: number): Promise<Fixed> {
  const check = id.split(":")[0] ?? id;
  const branch = `himaya/fix-${check.toLowerCase()}-${SLUG[check] ?? "fix"}`;
  git(shop.dir, "checkout", "-q", "-f", "main");
  git(shop.dir, "checkout", "-q", "-B", branch);
  t.shell(`git switch -c ${branch}`);
  t.himaya(shop.dir, ["fix", id, "--plan"], { maxLines: 40 });
  t.himaya(shop.dir, ["fix", id, "--patch"], { maxLines: 30 });
  const patch = await planAndPatch(shop.dir, check);
  const split = holdBackSecrets(patch.edits);
  const file = join(scratch("himaya-demo-patch-"), "fix.patch");
  const text = unifiedPatch(split.patch);
  writeFileSync(file, text);
  if (text) git(shop.dir, "apply", file);
  byHand(shop.dir, split.heldBack);
  rmSync(join(shop.dir, ".himaya", "patches"), { recursive: true, force: true });
  t.shell(
    `git apply .himaya/patches/${check}.patch${split.heldBack.length ? "   # plus the held-back change, made by hand" : ""}`,
  );
  commitAll(shop.dir, `Fix ${check}: ${SLUG[check] ?? "fix"} (verified by Himaya)`, day);
  t.shell(`git commit -am "Fix ${check}: ${SLUG[check] ?? "fix"} (verified by Himaya)"`);
  const v = t.himaya(shop.dir, ["verify", id], { maxLines: 40 });
  const line =
    v.out.split("\n").find((l) => /^Passed \d+ of \d+ attack test/.test(l)) ??
    v.out.split("\n")[0] ??
    "";
  const diff = t.himaya(shop.dir, ["diff"], { show: false });
  shop.branches.push(branch);
  shop.fixed.push(check);
  t.text(
    `Pull request description, written to \`pr-${check}.md\` (the temporary repository has no GitHub remote):`,
  );
  t.block(
    "markdown",
    [
      `## Fix ${check}: ${SLUG[check]?.replace(/-/g, " ") ?? "fix"}`,
      "",
      `**Verified by Himaya:** ${line}`,
      "",
      "**What this changes about who can see and do what** (Himaya's consequence diff: database rules, and the code patterns its checks know; a change it can't model isn't listed):",
      "",
      diff.out,
      "",
      `Confirm this yourself: run \`npx himaya verify ${id}\` on this branch.`,
    ].join("\n"),
  );
  return { id, check, branch, verifyLine: line, passed: v.code === 0 };
}

/**
 * The fixed shop: every fix branch merged in a branch of its own (proof records joined). With
 * `name` "main", the owner merging the pull requests.
 */
export function mergeFixes(shop: Shop, name: string, day = 26): void {
  git(shop.dir, "checkout", "-q", "-f", "main");
  if (name !== "main") git(shop.dir, "checkout", "-q", "-B", name);
  for (const b of shop.branches) {
    try {
      gitAt(day, shop.dir, "merge", "-q", "--no-edit", b);
    } catch {
      // Each fix records its own proof in .himaya/proofs.json: that conflict is a join, and the
      // only one this helper resolves.
      const left = git(shop.dir, "diff", "--name-only", "--diff-filter=U")
        .split("\n")
        .filter(Boolean);
      if (left.join() !== ".himaya/proofs.json")
        throw new Error(`Merging ${b} conflicts in ${left.join(", ")}`);
      const proofs: Record<string, unknown> = {};
      for (const side of ["HEAD", b]) {
        const text = git(shop.dir, "show", `${side}:.himaya/proofs.json`);
        Object.assign(proofs, (JSON.parse(text) as { proofs: Record<string, unknown> }).proofs);
      }
      writeFileSync(
        join(shop.dir, ".himaya/proofs.json"),
        `${JSON.stringify({ format: 1, proofs }, null, 2)}\n`,
      );
      git(shop.dir, "add", "-A");
      gitAt(day, shop.dir, "commit", "-qm", `Merge ${b}`, "--no-edit");
    }
  }
}

export async function scenario1(shop: Shop): Promise<{ s: Scenario; fixed: Fixed[] }> {
  const t = new Transcript([shop.dir]);
  const profile = readFileSync(join(shop.dir, "himaya.md"), "utf8");
  const description =
    profile
      .split("```")[0]
      ?.replace(/^# About this app\s*/, "")
      .replace(/\*\*This is a Himaya.*\*\*/, "")
      .trim() ?? "";
  t.you(`"Himaya, check my app." ${description.replace(/\s+/g, " ")}`);
  t.agent(
    "There's no `himaya.md` yet. Here is the profile for your app, from your description (in this demo the fixture's own profile stands in for the one I'd write, including the promises you'd confirm). Is this right?",
  );
  t.block("yaml", /```yaml\n([\s\S]*?)```/.exec(profile)?.[1]?.trim() ?? "");
  t.you("Yes.");
  const scan = t.himaya(shop.dir, ["scan"], { maxLines: 30 });
  const json = JSON.parse(t.himaya(shop.dir, ["scan", "--json"], { show: false }).out) as {
    fixNow: { findings: { id: string }[] }[];
  };
  const ids = json.fixNow.map((i) => i.findings[0]?.id ?? "").filter(Boolean);
  t.agent(
    `The engine reports ${ids.length} Fix now items. I'll fix them one at a time, each on its own branch, and have Himaya test each fix against its attack suite.`,
  );
  const fixed: Fixed[] = [];
  let day = 20;
  for (const id of ids) {
    t.text(`#### ${id}`);
    fixed.push(await fixOne(shop, t, id, day++));
  }
  t.agent(
    [
      "Three pull requests are ready (descriptions above). Before each fix, verify checked that the core attacks worked on main (it refuses a proof whose attacks don't); after it, every attack was refused, including held-out variants where the check has them:",
      ...fixed.map((f) => `- ${f.check}: ${f.verifyLine}`),
      "You need to do this yourself: rotate the Supabase service-role key (it was reachable from the browser).",
    ].join("\n"),
  );
  return {
    s: {
      n: 1,
      title: "Full check",
      summary: `English description → profile → scan (${scan.out.split("\n")[0] ?? ""}) → three branches → verify → three pull-request descriptions.`,
      transcript: t,
      passed: ids.length === 3 && fixed.every((f) => f.passed),
    },
    fixed,
  };
}
