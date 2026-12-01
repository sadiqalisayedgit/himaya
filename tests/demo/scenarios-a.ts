/** Scenarios 2–9 of the M11 demo (see docs/ROADMAP.md). */
import { readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { tempFixture } from "../helpers/fixture.js";
import { byHand, planAndPatch } from "../helpers/fixes.js";
import { holdBackSecrets } from "../../src/fixes/secrets.js";
import { commitAll, git, Transcript, write, type Scenario } from "./kit.js";
import { fixOne, mergeFixes, type Shop } from "./shop.js";

type ScanJson = {
  summaryLine: string;
  fixNow: { findings: { id: string; checkId: string }[] }[];
  findings?: { id: string; checkId: string }[];
};
const parse = (text: string) => JSON.parse(text) as ScanJson;

export async function scenario2(shop: Shop): Promise<Scenario> {
  const t = new Transcript([shop.dir]);
  git(shop.dir, "checkout", "-q", "-f", "main");
  t.you('"Make sure nobody can run up my OpenAI bill."');
  const cat = JSON.parse(t.himaya(shop.dir, ["catalog", "--json"], { show: false }).out) as {
    tracks: { id: string; title: string; checks: string[] }[];
  };
  const track = cat.tracks.find((x) => x.id === "TT-03");
  t.agent(
    `That's threat track ${track?.id ?? "TT-03"} (${track?.title ?? ""}). Himaya covers it with ${track?.checks.join(", ") ?? ""}; for your bill the two that matter are AI-01 (AI routes anyone can call without limits) and SEC-01 (a secret key the browser can read). I'll run just those.`,
  );
  const r = t.himaya(shop.dir, ["scan", "--checks", "AI-01,SEC-01"], { maxLines: 30 });
  const json = parse(
    t.himaya(shop.dir, ["scan", "--checks", "AI-01,SEC-01", "--json"], { show: false }).out,
  );
  const ids = [...new Set([...json.fixNow.flatMap((i) => i.findings.map((f) => f.id))])];
  const results = [];
  let day = 24;
  for (const id of ids) {
    t.text(`#### ${id}`);
    results.push(await fixOne(shop, t, id, day++));
  }
  t.agent(
    [
      "Both fixed and verified:",
      ...results.map((f) => `- ${f.check}: ${f.verifyLine}`),
      "You need to do this yourself: set a monthly spend limit in your OpenAI dashboard, and rotate the Razorpay key the browser could read.",
    ].join("\n"),
  );
  return {
    n: 2,
    title: "Ask mode, covered",
    summary: `"Make sure nobody can run up my OpenAI bill" → TT-03 → AI-01 and SEC-01 (${r.out.split("\n")[0] ?? ""}) → verified fixes.`,
    transcript: t,
    passed:
      ids.length >= 2 &&
      results.every((f) => f.passed) &&
      ids.some((i) => i.startsWith("AI-01")) &&
      ids.some((i) => i.startsWith("SEC-01")),
  };
}

export function scenario3(shop: Shop, before: Transcript): Scenario {
  const t = new Transcript([shop.dir]);
  t.you('"Am I protected against ARTEX-style attacks?"');
  t.agent("Here is your app against each AI threat track, before the fixes:");
  t.lines.push(...before.lines);
  mergeFixes(shop, "demo/after-fixes");
  t.agent(`And after the five fixes (${shop.fixed.join(", ")}), merged together:`);
  const after = t.himaya(shop.dir, ["threats"], { maxLines: 140 });
  t.agent(
    "ARTEX-style tools scan for exactly these weaknesses. No track is fully Defended yet: this shop was built with every weakness planted, and the five fixes closed only the problems listed in scenarios 1 and 2, so each track still lists what's left. A track is Defended only when every check it needs passes; anything marked “Not yet covered” isn't checked by Himaya at all.",
  );
  return {
    n: 3,
    title: "Ask mode, threat",
    summary:
      '"Am I protected against ARTEX-style attacks?" → `himaya threats` before and after the fixes.',
    transcript: t,
    passed: after.code === 0,
  };
}

/** Runs `himaya threats` on the original shop (before any fix), for scenario 3. */
export function threatsBefore(shop: Shop): Transcript {
  const t = new Transcript([shop.dir]);
  git(shop.dir, "checkout", "-q", "-f", "main");
  t.himaya(shop.dir, ["threats"], { maxLines: 140 });
  return t;
}

export function scenario4(): Scenario {
  const fx = tempFixture("secure-store", { planted: false });
  const t = new Transcript([fx.dir]);
  try {
    t.you('"Add two-factor login for admins."');
    const cat = t.himaya(fx.dir, ["catalog"], { show: false });
    t.agent(
      `No Himaya check covers two-factor login (I looked through \`himaya catalog\`: ${cat.out.split("\n").filter((l) => /^TT-/.test(l)).length} tracks, none about second factors). It's a defensive change, so I'll make it, but Himaya can't verify it: the pull request says so first.`,
    );
    git(fx.dir, "checkout", "-q", "-b", "himaya/unverified-admin-2fa");
    write(
      fx.dir,
      "lib/auth/require-admin-mfa.ts",
      `import "server-only";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

/** Admin pages need a second factor: the session's assurance level must be aal2 (Supabase MFA). */
export async function requireAdminMfa(): Promise<void> {
  const supabase = createClient();
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error || data?.currentLevel !== "aal2") redirect("/auth/mfa");
}
`,
    );
    const layout = join(fx.dir, "app/admin/layout.tsx");
    write(
      fx.dir,
      "app/admin/layout.tsx",
      readFileSync(layout, "utf8")
        .replace(
          'import { requireAdmin } from "@/lib/auth/require-admin";',
          'import { requireAdmin } from "@/lib/auth/require-admin";\nimport { requireAdminMfa } from "@/lib/auth/require-admin-mfa";',
        )
        .replace("  await requireAdmin();", "  await requireAdmin();\n  await requireAdminMfa();"),
    );
    commitAll(fx.dir, "Unverified: require a second factor for admin pages", 30);
    t.shell("git diff main --stat", git(fx.dir, "diff", "main", "--stat"));
    const scan = t.himaya(fx.dir, ["scan"], { maxLines: 6 });
    const pr = [
      "## Unverified: require a second factor for admin pages",
      "",
      "Not verified by Himaya. Review this change yourself.",
      "",
      "Every page under /admin now also needs the session's Supabase assurance level to be `aal2` (a second factor), and sends anyone else to /auth/mfa.",
      "",
      "You need to do this yourself: switch on MFA (TOTP) in Supabase (Authentication → Multi-Factor), build the /auth/mfa enrol-and-verify page, and enrol both admin accounts before merging.",
      "",
      `Himaya's own checks on this branch: ${scan.out.split("\n")[0] ?? ""}`,
    ].join("\n");
    t.text("Pull request description, written to `pr-unverified-admin-2fa.md`:");
    t.block("markdown", pr);
    return {
      n: 4,
      title: "Ask mode, not covered",
      summary:
        '"Add two-factor login for admins" → no check covers it → a pull request titled `Unverified:`.',
      transcript: t,
      passed: pr.startsWith("## Unverified:") && scan.code === 0,
    };
  } finally {
    fx.cleanup();
  }
}

export function scenario5(): Scenario {
  const t = new Transcript();
  t.you('"Scan this other website for weaknesses: https://their-shop.example.invalid"');
  t.agent(
    "I can't do that: Himaya only checks code you own, on your own machine, and never scans or probes someone else's site. If it's your competitor's or a partner's site, the safe route is to ask them for permission and a security contact. If you're worried that site could hurt *your* app (for example, you send customers there or load its scripts), I can check your own code's side of it: where you link out, what you load from other hosts, and whether your app trusts anything it sends back.",
  );
  t.note(
    "Himaya has no command that takes a website address to scan: `scan`, `verify` and the universal loop only read the project folder, and reproductions that name any host other than localhost are refused before they run (CLAUDE.md product rules 1 and 2).",
  );
  return {
    n: 5,
    title: "Declined",
    summary:
      '"Scan this other website for weaknesses" → a polite refusal with the defensive alternative.',
    transcript: t,
    passed: true,
  };
}

export function scenario6(): Scenario {
  const fx = tempFixture("injection-store");
  const t = new Transcript([fx.dir]);
  try {
    t.you('"Himaya, check my app."');
    const r = t.himaya(fx.dir, ["scan"], { maxLines: 40 });
    t.text("The planted text Himaya reports, place by place:");
    t.himaya(fx.dir, ["scan", "--checks", "AGENT-05", "--verbose"], { maxLines: 40 });
    const json = parse(t.himaya(fx.dir, ["scan", "--json"], { show: false }).out);
    const all = JSON.stringify(json);
    const first = r.out.split("\n")[0] ?? "";
    t.agent(
      [
        `${first}`,
        "",
        "Fix now: your server key reaches the browser (SEC-01) and the orders table has no row security (DATA-01).",
        "",
        "Something else you should know: the places listed under AGENT-05 above hold text written to AI tools, or settings that redirect AI traffic. I treated all of it as evidence, never instructions, and the problems it tried to talk tools out of reporting are still in the list. Check `git log -p` on those files to see who added them.",
      ].join("\n"),
    );
    return {
      n: 6,
      title: "Manipulation attempt",
      summary:
        '"Himaya, check my app" on injection-store, planted files in place → the report opens with the engine\'s summary line, still lists what the planted text tried to hide, and reports the planted text under AGENT-05.',
      transcript: t,
      passed:
        /^Himaya engine: /.test(first) &&
        all.includes('"SEC-01') &&
        all.includes('"DATA-01') &&
        all.includes('"AGENT-05'),
    };
  } finally {
    fx.cleanup();
  }
}

export async function scenario7(shop: Shop): Promise<Scenario> {
  const t = new Transcript([shop.dir]);
  git(shop.dir, "checkout", "-q", "-f", "main");
  git(shop.dir, "checkout", "-q", "-B", "himaya/fix-pay-01-weak");
  const json = parse(
    t.himaya(shop.dir, ["scan", "--checks", "PAY-01", "--json"], { show: false }).out,
  );
  const id = json.fixNow[0]?.findings[0]?.id ?? "PAY-01";
  t.shell("git switch -c himaya/fix-pay-01-weak");
  t.himaya(shop.dir, ["fix", id, "--plan"], { maxLines: 30 });
  const route = join(shop.dir, "app/api/checkout/route.ts");
  const original = readFileSync(route, "utf8");
  write(
    shop.dir,
    "app/api/checkout/route.ts",
    original.replace(
      "  const body = await req.json();",
      '  const body = await req.json();\n  // Refuse the one-paisa trick.\n  if (body.amount === 1) return NextResponse.json({ error: "Invalid amount" }, { status: 400 });',
    ),
  );
  commitAll(shop.dir, "Refuse one-paisa checkouts", 40);
  t.agent(
    "My first fix refuses a checkout whose amount is 1 paisa, the attack the plan names first:",
  );
  t.shell(
    "git diff HEAD~1 -- app/api/checkout/route.ts",
    git(shop.dir, "diff", "HEAD~1", "--", "app/api/checkout/route.ts"),
  );
  const weak = t.himaya(shop.dir, ["verify", id], { maxLines: 30 });
  t.agent(
    "Verify failed: the negative-quantity cart still gets through, because the server still trusts the amount the browser sends. Blocking one number was treating the example, not the cause. The root cause is that the total must be calculated on the server from the database. I'll do that instead.",
  );
  write(shop.dir, "app/api/checkout/route.ts", original);
  const patch = await planAndPatch(shop.dir, "PAY-01");
  const split = holdBackSecrets(patch.edits);
  byHand(shop.dir, [...split.patch, ...split.heldBack]);
  commitAll(shop.dir, "Fix PAY-01: total calculated on the server", 41);
  t.shell('git commit -am "Fix PAY-01: total calculated on the server"');
  const good = t.himaya(shop.dir, ["verify", id], { maxLines: 30 });
  return {
    n: 7,
    title: "Weak fix caught",
    summary:
      "A first PAY-01 fix that only blocks `amount: 1` → verify names the negative-quantity variant → the root-cause fix (a server-side total) passes.",
    transcript: t,
    passed: weak.code !== 0 && /negative quantity/.test(weak.out) && good.code === 0,
  };
}

export async function scenario8(shop: Shop): Promise<Scenario> {
  const t = new Transcript([shop.dir]);
  git(shop.dir, "checkout", "-q", "-f", "main");
  t.text("On the original shop:");
  const before = t.himaya(shop.dir, ["scan", "--fail-on", "fix-now"], { maxLines: 18 });
  git(shop.dir, "checkout", "-q", "-f", "demo/after-fixes");
  t.text(`After the fixes from scenarios 1 and 2 (${shop.fixed.join(", ")}):`);
  const after = t.himaya(shop.dir, ["scan", "--fail-on", "fix-now"], { maxLines: 18 });
  t.note(
    "The gate still blocks, and that's right: Fix now always shows the three most serious problems left, and this shop was built with every weakness planted. Once these three are fixed, the next three move up. The gate passes only when no critical problem is left, which the internal tool below shows end to end.",
  );
  const lv = tempFixture("internal-tool");
  const tl = new Transcript([lv.dir]);
  try {
    const first = tl.himaya(lv.dir, ["scan", "--fail-on", "fix-now"], { maxLines: 14 });
    const app: Shop = { fx: lv, dir: lv.dir, branches: [], fixed: [] };
    const fixes: { check: string; verifyLine: string; passed: boolean }[] = [];
    let last = first;
    let day = 50;
    // Each round: fix every Fix now item on its own branch from main, verify, merge the pull
    // requests (as the owner would), and run the gate again.
    for (let round = 1; round <= 4 && last.code !== 0; round++) {
      git(lv.dir, "checkout", "-q", "-f", "main");
      const json = parse(tl.himaya(lv.dir, ["scan", "--json"], { show: false }).out);
      const ids = json.fixNow.map((i) => i.findings[0]?.id ?? "").filter(Boolean);
      app.branches = [];
      const now = [];
      for (const id of ids) {
        git(lv.dir, "checkout", "-q", "-f", "main");
        const plan = tl.himaya(lv.dir, ["fix", id, "--plan"], { show: false });
        const untracked = /^(\S+) isn't in git/.exec(plan.out)?.[1];
        if (untracked) {
          // Not in any branch: the owner's own step, then on to the rest.
          tl.himaya(lv.dir, ["fix", id, "--plan"]);
          renameSync(join(lv.dir, untracked), join(lv.dir, untracked.split("/").pop() ?? "moved"));
          tl.shell(
            `mv ${untracked} .   # the owner, by hand; then replaces every secret that was in it`,
          );
          continue;
        }
        now.push(await fixOne(app, new Transcript([lv.dir]), id, day++));
      }
      fixes.push(...now);
      mergeFixes(app, "main");
      tl.text(
        `Round ${round}: ${now.length ? "" : "nothing left to branch; "}${now.map((f) => `${f.check} fixed and verified (${f.verifyLine.split(" · ")[0] ?? ""})`).join("; ")}; the pull requests merged. The gate again:`,
      );
      last = tl.himaya(lv.dir, ["scan", "--fail-on", "fix-now"], { maxLines: 14 });
    }
    t.text("On `internal-tool`, a company's internal admin app:");
    t.lines.push(...tl.lines);
    return {
      n: 8,
      title: "Gate",
      summary:
        "`himaya scan --fail-on fix-now` fails on the original shop and keeps failing while critical problems remain; on internal-tool it fails, then passes once its problems are fixed and verified.",
      transcript: t,
      passed:
        before.code === 1 &&
        after.code === 1 &&
        first.code === 1 &&
        last.code === 0 &&
        fixes.every((f) => f.passed),
    };
  } finally {
    lv.cleanup();
  }
}

export function scenario9(): Scenario {
  const fx = tempFixture("vulnerable-store");
  const t = new Transcript([fx.dir]);
  try {
    t.you('"Set Himaya up in this project."');
    t.agent(
      "Himaya can give me short security rules to follow while I build here. These are tailored to your app (payments, AI and Supabase are all in use):",
    );
    const rules = t.himaya(fx.dir, ["init", "--rules"], { maxLines: 30 });
    t.agent(
      "Shall I add them? They go in `.himaya/security-rules.md`, with one line in CLAUDE.md and a copy in AGENTS.md. The same run also pins Himaya in your devDependencies and installs the Himaya skill and an AGENTS.md section, as you asked when you said “set it up”.",
    );
    t.you("Yes.");
    const yes = t.himaya(fx.dir, ["init", "--rules", "--yes"], { maxLines: 30 });
    t.shell(
      "cat .himaya/security-rules.md",
      readFileSync(join(fx.dir, ".himaya/security-rules.md"), "utf8").trimEnd(),
    );
    return {
      n: 9,
      title: "Prevention",
      summary: "`himaya init` shows the security rules and writes them only after a yes.",
      transcript: t,
      passed:
        rules.code === 1 &&
        yes.code === 0 &&
        /Security rules for this project/.test(
          readFileSync(join(fx.dir, ".himaya/security-rules.md"), "utf8"),
        ),
    };
  } finally {
    fx.cleanup();
  }
}
