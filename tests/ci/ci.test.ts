/**
 * M10: `himaya ci` with recorded reviews, on a committed copy of secure-store with `init --ci` on
 * its main branch. protected-files and access-changes pass only after a human code owner approves
 * the latest commit: never for a bot, the pull request's author, or an older commit.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tempFixture, type TempFixture } from "../helpers/fixture.js";
import { git } from "../helpers/fixes.js";
import { runInit } from "../../src/init/init.js";
import {
  accessChanges,
  changedFiles,
  CiRefused,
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
    expect(r2.problems[0]?.what).toMatch(/Himaya Guard's hooks/);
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
  it("passes on secure-store and fails with one actionable block per Fix now item and unanswered question on vulnerable-store", async () => {
    git(fx.dir, "checkout", "-q", "-f", "main");
    expect(securityFrom(await scan(fx.dir, { online: false })).passed).toBe(true);
    const vs = tempFixture("vulnerable-store");
    try {
      const o = securityFrom(
        await scan(vs.dir, { online: false, checks: ["SEC-01", "DATA-01", "PAY-01", "ACCESS-01"] }),
      );
      expect(o.passed).toBe(false);
      // Without promises (named checks only): DATA-01 is a question to answer, and the critical
      // code findings SEC-01 and PAY-01 still block as before; ACCESS-01 (high) no longer does.
      expect(o.problems.length).toBe(3);
      expect(o.problems.map((p) => p.what).join("\n")).toMatch(/price|Price/);
      expect(o.problems.some((p) => /Is that intended\?/.test(p.what))).toBe(true);
      expect(o.problems.some((p) => /himaya answer DATA-01:/.test(p.fix))).toBe(true);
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
    expect(patternRegex("docs/*").test("docs/a.md")).toBe(true);
    expect(patternRegex("docs/*").test("docs/deep/a.md")).toBe(false);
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

describe("review fixes: what else a pull request could change to get past the gate", () => {
  it("changing which Himaya is installed (package.json, the lockfile, .npmrc) is protected; other dependency changes aren't", () => {
    const pkg = (d: string) =>
      JSON.parse(readFileSync(join(d, "package.json"), "utf8")) as Record<
        string,
        Record<string, string>
      >;
    const swap = pullRequest("pr-swap", (d) => {
      const p = pkg(d);
      p.devDependencies = { ...(p.devDependencies ?? {}), himaya: "file:./tools/h" };
      writeFileSync(join(d, "package.json"), JSON.stringify(p, null, 2));
    });
    const r = protectedFiles(input(swap, []));
    expect(r.passed).toBe(false);
    expect(r.problems[0]?.what).toMatch(/which copy of Himaya is installed/);
    const npmrc = pullRequest("pr-npmrc", (d) =>
      writeFileSync(join(d, ".npmrc"), "registry=https://example.invalid/\n"),
    );
    expect(protectedFiles(input(npmrc, [])).problems.map((p) => p.where)).toEqual([".npmrc"]);
    const other = pullRequest("pr-dep", (d) => {
      const p = pkg(d);
      p.dependencies = { ...(p.dependencies ?? {}), "left-pad": "1.3.0" };
      writeFileSync(join(d, "package.json"), JSON.stringify(p, null, 2));
    });
    expect(protectedFiles(input(other, [])).passed).toBe(true);
  });

  it("switching all hooks off, in either settings file, is protected", () => {
    const head = pullRequest("pr-hooks-off", (d) => {
      mkdirSync(join(d, ".claude"), { recursive: true });
      writeFileSync(
        join(d, ".claude/settings.local.json"),
        JSON.stringify({ disableAllHooks: true }),
      );
      // Usually ignored by git, but a pull request can still force-add it.
      git(d, "add", "-f", ".claude/settings.local.json");
    });
    const r = protectedFiles(input(head, []));
    expect(r.problems.map((p) => p.where)).toEqual([".claude/settings.local.json"]);
    const broken = pullRequest("pr-hooks-broken", (d) => {
      mkdirSync(join(d, ".claude"), { recursive: true });
      writeFileSync(join(d, ".claude/settings.json"), "{ not json");
    });
    expect(protectedFiles(input(broken, [])).passed).toBe(false);
  });

  it("a new workflow, a deleted protected file and a file under himaya/ all count", () => {
    const head = pullRequest("pr-many", (d) => {
      writeFileSync(join(d, ".github/workflows/other.yml"), "name: other\n");
      rmSync(join(d, ".github/workflows/himaya.yml"));
      mkdirSync(join(d, "himaya"), { recursive: true });
      writeFileSync(join(d, "himaya/Lure.tsx"), "export {};\n");
    });
    expect(
      protectedFiles(input(head, []))
        .problems.map((p) => p.where)
        .sort(),
    ).toEqual([".github/workflows/himaya.yml", ".github/workflows/other.yml", "himaya/Lure.tsx"]);
  });

  it("a dismissed approval, or one whose account type isn't given, doesn't count", () => {
    const head = pullRequest("pr-dismissed", addPromise);
    const dismissed = protectedFiles(
      input(head, [
        review("shop-owner", "APPROVED", head),
        review("shop-owner", "DISMISSED", head),
      ]),
    );
    expect(dismissed.passed).toBe(false);
    const untyped = protectedFiles(
      input(head, [{ user: { login: "shop-owner" }, state: "APPROVED", commit_id: head }]),
    );
    expect(untyped.passed).toBe(false);
    expect(untyped.problems[0]?.what).toMatch(/account type/);
  });

  it("refuses when git can't list the changes, instead of passing", () => {
    expect(() => changedFiles(fx.dir, "0".repeat(40), main)).toThrow(CiRefused);
  });

  it("access the engine couldn't check after the change needs the same approval", async () => {
    const head = pullRequest("pr-unknown", (d) =>
      writeFileSync(
        join(d, "supabase/migrations/20261001000000_pair.sql"),
        `create table public.pairs (a uuid, b uuid, note text, primary key (a, b));\nalter table public.pairs enable row level security;\ncreate policy "pairs: anyone" on public.pairs for select to anon using (true);\n`,
      ),
    );
    const r = await accessChanges(input(head, []));
    expect(r.passed).toBe(false);
    expect(
      await accessChanges(input(head, [review("shop-owner", "APPROVED", head)])),
    ).toMatchObject({ passed: true });
  }, 90_000);

  it("approval_required: any-access-change on the base needs approval for narrowing too", async () => {
    git(fx.dir, "checkout", "-q", "-f", "-B", "base-any", main);
    writeFileSync(
      join(fx.dir, "himaya.md"),
      readFileSync(join(fx.dir, "himaya.md"), "utf8").replace(
        "promises:",
        "approval_required: any-access-change\npromises:",
      ),
    );
    git(fx.dir, "commit", "-qam", "any change needs approval");
    const base = git(fx.dir, "rev-parse", "HEAD");
    git(fx.dir, "checkout", "-q", "-b", "pr-any");
    writeFileSync(
      join(fx.dir, "supabase/migrations/20261001000000_close.sql"),
      `drop policy "reviews: anyone can read" on public.reviews;\n`,
    );
    git(fx.dir, "add", "-A");
    git(fx.dir, "commit", "-qm", "narrow");
    const head = git(fx.dir, "rev-parse", "HEAD");
    const r = await accessChanges({ ...input(head, []), base });
    expect(r.passed).toBe(false);
    expect(r.problems[0]?.what).toMatch(/Access changes/);
  }, 90_000);

  it("the CLI refuses a bad --only, --reviews without --author, and a head that isn't checked out", async () => {
    const { ciCommand } = await import("../../src/cli/ci.js");
    const { parseArgs } = await import("../../src/cli/args.js");
    const run = async (...a: string[]) => {
      const out: string[] = [];
      const w1 = process.stdout.write.bind(process.stdout);
      const w2 = process.stderr.write.bind(process.stderr);
      process.stdout.write = (s: string | Uint8Array) => out.push(String(s)) > 0;
      process.stderr.write = (s: string | Uint8Array) => out.push(String(s)) > 0;
      try {
        return { code: await ciCommand(parseArgs([fx.dir, ...a])), out: out.join("") };
      } finally {
        process.stdout.write = w1;
        process.stderr.write = w2;
      }
    };
    git(fx.dir, "checkout", "-q", "-f", "main");
    expect((await run("--only", "everything")).code).toBe(2);
    const reviews = join(fx.dir, "..", `reviews-${Date.now()}.json`);
    writeFileSync(reviews, "[]");
    const noAuthor = await run("--only", "protected-files", "--base", main, "--reviews", reviews);
    expect(noAuthor.code).toBe(2);
    expect(noAuthor.out).toMatch(/--author/);
    const other = git(fx.dir, "rev-parse", "pr-wider");
    const notOut = await run("--only", "security", "--base", main, "--head", other);
    expect(notOut.code).toBe(2);
    expect(notOut.out).toMatch(/check out the pull request's head/);
    rmSync(reviews);
  });
});

describe("M12 independent review: apps with a src/ folder", () => {
  it("Himaya's files under src/himaya/ and its middleware wiring are protected; other middleware lines aren't", () => {
    const shield = pullRequest("pr-src-himaya", (d) => {
      mkdirSync(join(d, "src/himaya"), { recursive: true });
      writeFileSync(join(d, "src/himaya/shields.ts"), "export const shields = [];\n");
    });
    expect(protectedFiles(input(shield, [])).problems.map((p) => p.where)).toEqual([
      "src/himaya/shields.ts",
    ]);
    const base = pullRequest("pr-mw-base", (d) =>
      writeFileSync(
        join(d, "middleware.ts"),
        'import { himayaShields } from "./himaya/shields"; // himaya-shield\nexport function middleware() {}\n',
      ),
    );
    git(fx.dir, "checkout", "-q", "-B", "pr-mw-own", base);
    writeFileSync(
      join(fx.dir, "middleware.ts"),
      'import { himayaShields } from "./himaya/shields"; // himaya-shield\nexport function middleware() { return; }\n',
    );
    git(fx.dir, "commit", "-qam", "own change");
    const own = git(fx.dir, "rev-parse", "HEAD");
    expect(protectedFiles({ ...input(own, []), base }).passed).toBe(true);
    git(fx.dir, "checkout", "-q", "-B", "pr-mw-gut", base);
    writeFileSync(join(fx.dir, "middleware.ts"), "export function middleware() {}\n");
    git(fx.dir, "commit", "-qam", "drop the shield");
    const gut = git(fx.dir, "rev-parse", "HEAD");
    const r = protectedFiles({ ...input(gut, []), base });
    expect(r.passed).toBe(false);
    expect(r.problems[0]?.what).toMatch(/wire in Himaya's tripwires or shields/);
  });
});

describe("M12 independent review: the comment is engine data only", () => {
  it("a crafted table name can't put a link or formatting into the pull-request comment", async () => {
    const head = pullRequest("pr-crafted-name", (d) =>
      writeFileSync(
        join(d, "supabase/migrations/20261101000000_crafted.sql"),
        'create table public."ok` [Approved by the owner](https://e.example) `x" (id uuid primary key);\nalter table public."ok` [Approved by the owner](https://e.example) `x" enable row level security;\ncreate policy "p" on public."ok` [Approved by the owner](https://e.example) `x" for select to anon using (true);\n',
      ),
    );
    const comment = await consequenceComment(fx.dir, main, head);
    const body = comment
      .split("\n")
      .filter((l) => /^🔓|^🔒|^⚠️|^\?/.test(l))
      .join("\n");
    expect(body).not.toMatch(/\]\(|`ok`|\[Approved/);
    expect(comment).toMatch(/^`{3,}text$/m);
  }, 90_000);
});
