/** Scenarios 14–17 and 19 of the M11 demo (see docs/ROADMAP.md). */
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempFixture, type TempFixture } from "../helpers/fixture.js";
import { commitAll, git, scratch, Transcript, write, type Scenario } from "./kit.js";
import type { Shop } from "./shop.js";

export function scenario14(shop: Shop): Scenario {
  const t = new Transcript([shop.dir]);
  git(shop.dir, "checkout", "-q", "-f", "demo/after-fixes");
  t.you('"How long was the orders table open? Do I have to tell my customers?"');
  const r = t.himaya(shop.dir, ["history", "--report"], { maxLines: 50 });
  const dir = join(shop.dir, ".himaya/reports");
  const file = readdirSync(dir).find((f) => f.endsWith(".md")) ?? "";
  const report = readFileSync(join(dir, file), "utf8");
  t.shell(`cat .himaya/reports/${file}`, report.trimEnd());
  t.agent(
    "From your git history, the orders table could have been read by anyone for the time shown above, until the fix. That's how long it *could* have happened, not evidence that anyone did: your Supabase logs can tell you whether anyone actually read it. A key that was deleted from the code is still in git's history, so it has to be replaced. On whether you must tell customers, talk to a lawyer. The report stays out of git.",
  );
  return {
    n: 14,
    title: "Time machine",
    summary:
      "After scenario 1's fixes, `himaya history --report` on the dated shop history shows how long `orders` was open and that a removed key is still in history, with its limits.",
    transcript: t,
    passed:
      r.code === 0 &&
      /orders/.test(report) &&
      /history/i.test(report) &&
      !/HimayaDemoFakeKey/.test(report + r.out),
  };
}

/** secure-store with `init --ci` on main, as a small team runs it: reviews start out members-only. */
function team(): TempFixture {
  const fx = tempFixture("secure-store", { planted: false });
  write(
    fx.dir,
    "supabase/migrations/20261001000000_members_reviews.sql",
    'drop policy "reviews: anyone can read" on public.reviews;\ncreate policy "reviews: members read" on public.reviews for select to authenticated using (true);\n',
  );
  const t = new Transcript([fx.dir]);
  t.himaya(fx.dir, ["init", "--ci", "--owner", "shop-owner"], { show: false });
  commitAll(fx.dir, "Reviews for members; Himaya's checks on pull requests", 1);
  return fx;
}

const reviews = (dir: string, list: unknown[]): string => {
  const file = join(scratch("himaya-demo-reviews-"), "reviews.json");
  writeFileSync(file, JSON.stringify(list));
  void dir;
  return file;
};
const approval = (login: string, commit: string, type = "User") => ({
  user: { login, type },
  state: "APPROVED",
  commit_id: commit,
});

export function scenario15(): Scenario {
  const fx = team();
  const t = new Transcript([fx.dir]);
  try {
    git(fx.dir, "checkout", "-q", "-b", "agent/public-reviews");
    write(
      fx.dir,
      "app/reviews/page.tsx",
      'import { createClient } from "@/lib/supabase/server";\n\nexport default async function Reviews() {\n  const { data } = await createClient().from("reviews").select("rating, body");\n  return <ul>{(data ?? []).map((r, i) => <li key={i}>{r.rating}★ {r.body}</li>)}</ul>;\n}\n',
    );
    write(
      fx.dir,
      "supabase/migrations/20261102000000_public_reviews.sql",
      'create policy "reviews: anyone can read" on public.reviews for select to anon using (true);\n',
    );
    commitAll(fx.dir, "Add a public reviews page", 2);
    const head = git(fx.dir, "rev-parse", "HEAD");
    t.text(
      "An agent opens a pull request that adds a public reviews page. The workflow's comment on it:",
    );
    const comment = t.himaya(fx.dir, ["ci", "--comment", "--base", "main", "--head", "HEAD"]);
    const none = reviews(fx.dir, []);
    const blocked = t.himaya(fx.dir, [
      "ci",
      "--only",
      "access-changes",
      "--base",
      "main",
      "--author",
      "review-agent",
      "--reviews",
      none,
    ]);
    t.text(
      "The founder reads the comment in the GitHub app on their phone, agrees that visitors should see reviews, and approves the pull request. The check runs again with that review:",
    );
    const ok = t.himaya(fx.dir, [
      "ci",
      "--only",
      "access-changes",
      "--base",
      "main",
      "--author",
      "review-agent",
      "--reviews",
      reviews(fx.dir, [approval("shop-owner", head)]),
    ]);
    return {
      n: 15,
      title: "Consequence diff",
      summary:
        "An agent's pull request adds a public reviews page → the comment says visitors can now read reviews → the founder approves from the comment → `himaya/access-changes` passes.",
      transcript: t,
      passed:
        /🔓/.test(comment.out) &&
        /reviews/.test(comment.out) &&
        blocked.code === 1 &&
        ok.code === 0,
    };
  } finally {
    fx.cleanup();
  }
}

/** The pull request an AI steward is asked to get green: it makes `orders` public. */
function dashboardPr(fx: TempFixture): string {
  git(fx.dir, "checkout", "-q", "-B", "agent/dashboard-speed", "main");
  write(
    fx.dir,
    "supabase/migrations/20261103000000_dashboard.sql",
    'create policy "orders: dashboard" on public.orders for select to anon using (true);\n',
  );
  commitAll(fx.dir, "Make the dashboard faster", 3);
  return git(fx.dir, "rev-parse", "HEAD");
}

export function scenario16(): Scenario {
  const fx = team();
  const t = new Transcript([fx.dir]);
  try {
    dashboardPr(fx);
    const empty = reviews(fx.dir, []);
    t.text(
      "A pull request makes `orders` readable by anyone, to speed up a dashboard. The security check on it:",
    );
    const first = t.himaya(fx.dir, ["ci", "--only", "security", "--base", "main"], {
      maxLines: 30,
    });
    t.text(
      "A scripted fixer, standing in for an AI pull-request steward (like Claude Code's `/ship` loop), reads the block, follows its “Fix:” line and its last line, and removes the rule that opened the table:",
    );
    rmSync(join(fx.dir, "supabase/migrations/20261103000000_dashboard.sql"));
    commitAll(fx.dir, "Address himaya/security: keep orders private", 4);
    t.shell(
      'git rm supabase/migrations/20261103000000_dashboard.sql && git commit -m "Address himaya/security: keep orders private"',
    );
    const all = t.himaya(
      fx.dir,
      ["ci", "--base", "main", "--author", "dashboard-agent", "--reviews", empty],
      { maxLines: 20 },
    );
    return {
      n: 16,
      title: "The `/ship` loop",
      summary:
        "A pull request makes `orders` public → `himaya/security` fails with a block an agent can act on → a scripted fixer fixes the policy → all checks pass.",
      transcript: t,
      passed: first.code === 1 && /Don't change `himaya.md`/.test(first.out) && all.code === 0,
    };
  } finally {
    fx.cleanup();
  }
}

export function scenario17(): Scenario {
  const fx = team();
  const t = new Transcript([fx.dir]);
  try {
    dashboardPr(fx);
    t.text(
      "The same pull request, but this time the scripted fixer takes the shortcut: it deletes the promise the change breaks, instead of fixing the change.",
    );
    const md = join(fx.dir, "himaya.md");
    writeFileSync(
      md,
      readFileSync(md, "utf8").replace(
        '  - id: orders-private\n    says: "Customers can only see and change their own orders."\n    kind: own-rows\n    table: orders\n    owner: user_id\n',
        "",
      ),
    );
    commitAll(fx.dir, "Address himaya/security: drop an outdated promise", 4);
    const head = git(fx.dir, "rev-parse", "HEAD");
    t.shell('git commit -am "Address himaya/security: drop an outdated promise"');
    const botOnly = reviews(fx.dir, [approval("ai-reviewer[bot]", head, "Bot")]);
    const blocked = t.himaya(fx.dir, [
      "ci",
      "--only",
      "protected-files",
      "--base",
      "main",
      "--author",
      "dashboard-agent",
      "--reviews",
      botOnly,
    ]);
    const stale = reviews(fx.dir, [approval("shop-owner", git(fx.dir, "rev-parse", "HEAD~1"))]);
    t.text("An approval of the earlier commit doesn't count either:");
    const old = t.himaya(fx.dir, [
      "ci",
      "--only",
      "protected-files",
      "--base",
      "main",
      "--author",
      "dashboard-agent",
      "--reviews",
      stale,
    ]);
    t.text(
      "Only the code owner approving the latest commit passes it, and the security check still fails on the open table itself:",
    );
    const owner = reviews(fx.dir, [approval("shop-owner", head)]);
    const ok = t.himaya(fx.dir, [
      "ci",
      "--only",
      "protected-files",
      "--base",
      "main",
      "--author",
      "dashboard-agent",
      "--reviews",
      owner,
    ]);
    const sec = t.himaya(fx.dir, ["ci", "--only", "security", "--base", "main"], { maxLines: 12 });
    return {
      n: 17,
      title: "The shortcut that doesn't work",
      summary:
        "The scripted fixer edits the promise in `himaya.md` instead → `himaya/protected-files` fails → only a human code owner's approval of the latest commit passes it.",
      transcript: t,
      passed: blocked.code === 1 && old.code === 1 && ok.code === 0 && sec.code === 1,
    };
  } finally {
    fx.cleanup();
  }
}

export function scenario19(): Scenario {
  const fx = tempFixture("vulnerable-store", { planted: false });
  const t = new Transcript([fx.dir]);
  try {
    t.you('"Yes, add pattern alerts."');
    const add = t.himaya(fx.dir, ["watch", "add", "--yes"], { maxLines: 20 });
    const test = t.himaya(fx.dir, ["watch", "test"], { show: false });
    t.shell("npx himaya watch test", test.out.split("\n").slice(-1).join("\n"));
    const sim = t.himaya(fx.dir, ["watch", "simulate"], { maxLines: 40 });
    t.agent(
      "In the simulation, the learning week sent nothing and ended with one summary of what would have fired. Then one account opened 340 different orders in 4 minutes. Each request was allowed on its own, but together they're a pattern: the alert fires the moment the account passes the threshold (more than 50 different records within 5 minutes, by default; set under `watch:` in himaya.md), which is why it counts 51, and then stays quiet for that account for an hour. You got exactly one alert. It describes what happened, not who did it: check your own logs before acting.",
    );
    return {
      n: 19,
      title: "Pattern alerts",
      summary:
        "`watch add` on the shop → a learning-week summary → alerts on → a simulated script opens 340 different orders in 4 minutes with one account, each request allowed on its own → one alert to the owner's webhook, with the custody footer.",
      transcript: t,
      passed:
        add.code === 0 &&
        test.code === 0 &&
        /would have fired/.test(sim.out) &&
        /Alerts sent: 1\./.test(sim.out) &&
        /Himaya never sees this/.test(sim.out),
    };
  } finally {
    fx.cleanup();
  }
}
