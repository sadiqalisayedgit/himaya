/**
 * M10: `himaya ci` with recorded reviews, on a committed copy of secure-store with `init --ci` on
 * its main branch. protected-files and access-changes pass only after a human code owner approves
 * the latest commit: never for a bot, the pull request's author, or an older commit.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tempFixture, type TempFixture } from "../helpers/fixture.js";
import { git } from "../helpers/fixes.js";
import { runInit } from "../../src/init/init.js";
import {
  accessChanges,
  changedFiles,
  consequenceComment,
  outcomeText,
  protectedFiles,
  securityFrom,
  type CiInput,
} from "../../src/ci/run.js";
import { approvals, parseReviews, type Review } from "../../src/ci/reviews.js";
import { ownersOf, parseCodeowners, patternRegex } from "../../src/ci/codeowners.js";
import { DONT_WEAKEN } from "../../src/copy/ci.js";
import { COMMENT_MARKER } from "../../src/ci/workflow.js";
import { scan } from "../../src/engine/scan.js";

let fx: TempFixture;
let main = "";
beforeAll(async () => {
  fx = tempFixture("secure-store", { planted: false });
  await runInit(
    fx.dir,
    { yes: false, rules: false, guard: false, ci: true, owner: "Shop-Owner" },
    { interactive: false, ask: () => Promise.resolve(""), say: () => undefined },
  );
  git(fx.dir, "add", "-A");
  git(fx.dir, "commit", "-qm", "himaya init --ci");
  main = git(fx.dir, "rev-parse", "HEAD");
}, 60_000);
afterAll(() => fx.cleanup());

/** A pull request branch from main with these changes, committed; returns its head commit. */
function pullRequest(name: string, change: (dir: string) => void): string {
  git(fx.dir, "checkout", "-q", "-f", "-B", name, main);
  change(fx.dir);
  git(fx.dir, "add", "-A");
  git(fx.dir, "commit", "-qm", name);
  return git(fx.dir, "rev-parse", "HEAD");
}

const review = (login: string, state: string, commit: string, type = "User") => ({
  user: { login, type },
  state,
  commit_id: commit,
});

const input = (head: string, reviews: unknown[] | null, author = "dev-person"): CiInput => ({
  root: fx.dir,
  base: main,
  head,
  reviews: reviews ? parseReviews(reviews) : null,
  author,
});

const addPromise = (dir: string) =>
  writeFileSync(
    join(dir, "himaya.md"),
    readFileSync(join(dir, "himaya.md"), "utf8").replace(
      "promises:",
      'promises:\n  - id: notes-private\n    says: "Only team members see notes."\n    kind: own-rows\n    table: addresses\n    owner: user_id',
    ),
  );

describe("himaya/protected-files", () => {
  it("fails for a promise edit approved only by a bot, by the author, or on an older commit; passes once a human code owner approves the latest commit", () => {
    const first = pullRequest("pr-promise", (d) => writeFileSync(join(d, "notes.txt"), "draft\n"));
    git(fx.dir, "checkout", "-q", "pr-promise");
    addPromise(fx.dir);
    git(fx.dir, "commit", "-qam", "edit a promise");
    const head = git(fx.dir, "rev-parse", "HEAD");

    const none = protectedFiles(input(head, []));
    expect(none.passed).toBe(false);
    expect(none.problems.map((p) => p.where)).toEqual(["himaya.md"]);

    const bot = protectedFiles(input(head, [review("shop-owner", "APPROVED", head, "Bot")]));
    expect(bot.passed).toBe(false);
    expect(bot.problems[0]?.what).toMatch(/is a bot/);

    const author = protectedFiles(
      input(head, [review("shop-owner", "APPROVED", head)], "shop-owner"),
    );
    expect(author.passed).toBe(false);
    expect(author.problems[0]?.what).toMatch(/opened this pull request/);

    const stale = protectedFiles(input(head, [review("shop-owner", "APPROVED", first)]));
    expect(stale.passed).toBe(false);
    expect(stale.problems[0]?.what).toMatch(/older commit/);

    const stranger = protectedFiles(input(head, [review("someone-else", "APPROVED", head)]));
    expect(stranger.passed).toBe(false);

    const ok = protectedFiles(input(head, [review("Shop-Owner", "APPROVED", head)]));
    expect(ok.passed).toBe(true);

    // A later "changes requested" by the same person replaces the approval.
    const changedMind = protectedFiles(
      input(head, [
        review("shop-owner", "APPROVED", head),
        review("shop-owner", "CHANGES_REQUESTED", head),
      ]),
    );
    expect(changedMind.passed).toBe(false);
    // Running it again gives the same answer and changes nothing.
    expect(protectedFiles(input(head, [review("Shop-Owner", "APPROVED", head)]))).toEqual(ok);
    expect(git(fx.dir, "status", "--porcelain")).toBe("");
  });

  it("without the reviews it fails closed; an ordinary change passes untouched", () => {
    const head = pullRequest("pr-proof", (d) => {
      writeFileSync(join(d, "tests-note.md"), "hello\n");
    });
    expect(protectedFiles(input(head, null)).passed).toBe(true);
    const touched = pullRequest("pr-proof-2", (d) => {
      mkdirSync(join(d, "tests/himaya"), { recursive: true });
      writeFileSync(join(d, "tests/himaya/DATA-01.test.ts"), "// changed\n");
    });
    const r = protectedFiles(input(touched, null));
    expect(r.passed).toBe(false);
    expect(r.problems[0]?.what).toMatch(/needs the pull request's reviews/);
  });

  it("a pull request can't make its author a code owner: owners come from the base commit", () => {
    const head = pullRequest("pr-owner", (d) => {
      addPromise(d);
      writeFileSync(join(d, ".github/CODEOWNERS"), "* @dev-person\n");
    });
    const r = protectedFiles(input(head, [review("dev-person", "APPROVED", head)], "someone"));
    expect(r.passed).toBe(false);
    expect(r.problems.map((p) => p.where).sort()).toEqual([".github/CODEOWNERS", "himaya.md"]);
  });

  it("only Himaya's own entries in .claude/settings.json are protected", () => {
    const other = pullRequest("pr-settings", (d) => {
      writeFileSync(
        join(d, ".claude/settings.json"),
        JSON.stringify({ permissions: { allow: ["Bash(npm test)"] } }),
      );
    });
    const r1 = protectedFiles(input(other, []));
    expect(r1.passed).toBe(true);
    const hook = pullRequest("pr-settings-2", (d) => {
      writeFileSync(
        join(d, ".claude/settings.json"),
        JSON.stringify({
          hooks: {
            PreToolUse: [
              {
                matcher: "Edit",
                hooks: [{ type: "command", command: "npx --no-install himaya guard" }],
              },
            ],
          },
        }),
      );
    });
    const r2 = protectedFiles(input(hook, []));
    expect(r2.passed).toBe(false);
    expect(r2.problems[0]?.what).toMatch(/Guard entries/);
  });

  it("a file changed and changed back isn't a change", () => {
    pullRequest("pr-back", addPromise);
    git(fx.dir, "checkout", "-q", "main", "--", "himaya.md");
    git(fx.dir, "commit", "-qam", "undo");
    expect(changedFiles(fx.dir, main, git(fx.dir, "rev-parse", "HEAD"))).toEqual([]);
  });
});

describe("himaya/access-changes", () => {
  it("fails for wider access until a human code owner approves the latest commit, even when the pull request switches approval off", async () => {
    const head = pullRequest("pr-wider", (d) => {
      // approval_required is read from the base branch: the pull request can't switch it off.
      writeFileSync(
        join(d, "himaya.md"),
        readFileSync(join(d, "himaya.md"), "utf8").replace(
          "promises:",
          "approval_required: none\npromises:",
        ),
      );
      writeFileSync(
        join(d, "supabase/migrations/20261001000000_open.sql"),
        `create policy "addresses: anyone reads" on public.addresses for select to anon using (true);\n`,
      );
    });
    const r = await accessChanges(input(head, []));
    expect(r.passed).toBe(false);
    expect(r.problems[0]?.what).toMatch(/🔓/);
    expect(outcomeText(r).trimEnd().endsWith(DONT_WEAKEN)).toBe(true);
    const ok = await accessChanges(input(head, [review("shop-owner", "APPROVED", head)]));
    expect(ok.passed).toBe(true);
    const bot = await accessChanges(input(head, [review("shop-owner", "APPROVED", head, "Bot")]));
    expect(bot.passed).toBe(false);
  }, 90_000);

  it("passes untouched for a change that narrows access", async () => {
    const head = pullRequest("pr-narrow", (d) =>
      writeFileSync(
        join(d, "supabase/migrations/20261001000000_close.sql"),
        `drop policy "reviews: anyone can read" on public.reviews;\ncreate policy "reviews: signed in read" on public.reviews for select to authenticated using (true);\n`,
      ),
    );
    const r = await accessChanges(input(head, null));
    expect(r.passed).toBe(true);
    const comment = await consequenceComment(fx.dir, main, head);
    expect(comment.startsWith(COMMENT_MARKER)).toBe(true);
    expect(comment).toMatch(/🔒/);
  }, 90_000);
});

describe("himaya/security", () => {
  it("passes on secure-store and fails with one actionable block per Fix now item on vulnerable-store", async () => {
    git(fx.dir, "checkout", "-q", "-f", "main");
    expect(securityFrom(await scan(fx.dir, { online: false })).passed).toBe(true);
    const vs = tempFixture("vulnerable-store");
    try {
      const o = securityFrom(
        await scan(vs.dir, { online: false, checks: ["SEC-01", "DATA-01", "PAY-01", "ACCESS-01"] }),
      );
      expect(o.passed).toBe(false);
      expect(o.problems.length).toBeGreaterThanOrEqual(3);
      for (const p of o.problems) {
        expect(p.where).toMatch(/:\d+$|himaya\.md|^$/);
        expect(p.fix).toMatch(/^Fix: /);
      }
      const text = outcomeText(o);
      expect(text.trimEnd().endsWith(DONT_WEAKEN)).toBe(true);
      expect(text).toContain(o.notes[0] ?? "Himaya engine:");
    } finally {
      vs.cleanup();
    }
  }, 120_000);
});

describe("CODEOWNERS and reviews", () => {
  it("matches paths the way GitHub does (last match wins, only @users count)", () => {
    const rules = parseCodeowners(
      "* @everyone\n/docs/ @writer\n*.md @org/team @md-person\n/himaya.md @Shop-Owner # owner\n",
    );
    expect(ownersOf(rules, "src/a.ts")).toEqual(["everyone"]);
    expect(ownersOf(rules, "docs/x/y.txt")).toEqual(["writer"]);
    expect(ownersOf(rules, "docs/readme.md")).toEqual(["md-person"]);
    expect(ownersOf(rules, "himaya.md")).toEqual(["shop-owner"]);
    expect(patternRegex("/tests/himaya/").test("tests/himaya/DATA-01.test.ts")).toBe(true);
    expect(patternRegex("/tests/himaya/").test("other/tests/himaya/x")).toBe(false);
    expect(patternRegex("**/secret.txt").test("a/b/secret.txt")).toBe(true);
  });

  it("reads the API's list and gh's --slurp pages, and rejects anything else", () => {
    const one = [review("a", "APPROVED", "x")];
    expect(parseReviews(one)).toHaveLength(1);
    expect(parseReviews([one, one])).toHaveLength(2);
    expect(parseReviews({ reviews: one })).toBeNull();
    expect(parseReviews([{ state: "APPROVED" }])).toBeNull();
    const r = parseReviews([
      review("a", "APPROVED", "h"),
      review("a", "COMMENTED", "h"),
    ]) as Review[];
    expect(approvals(r, ["a"], "h", "b").approvedBy).toEqual(["a"]);
  });
});
