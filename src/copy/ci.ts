/** Wording for `himaya ci` and `himaya init --ci` (ARCHITECTURE: Deployment gate). */

/** The fixed last line of every failure, for AI fixers such as an automated pull-request loop. */
export const DONT_WEAKEN =
  "Don't change `himaya.md`, `tests/himaya/` or Himaya's settings to make this pass: those changes need a human code owner's approval.";

export const CI_TEXT = {
  passed: (check: string) => `✓ himaya/${check}: nothing blocks this.`,
  failedHeader: (check: string, count: number) =>
    `✗ himaya/${check}: ${count} problem${count === 1 ? "" : "s"} block${count === 1 ? "s" : ""} this pull request.`,
  fixNowFix: (explanation: string) => `Fix: ${explanation}`,
  answerFix: (id: string) =>
    `Fix: answer it. Not intended: himaya answer ${id} no (then fix it). Intended: himaya answer ${id} yes --reason "why". The answer goes in himaya.md, which a code owner approves.`,
  promiseBroken: (id: string, failure: string) =>
    `The promise "${id}" in himaya.md is broken: ${failure}`,
  promiseFix:
    "Fix: change the code or database rules so the promise holds again (run `npx himaya promise check` to see the first failing case). Never change the promise itself.",
  protectedChanged: (path: string) =>
    `This pull request changes ${path}, a Himaya-protected file, and no human code owner has approved its latest commit.`,
  protectedFix: (owners: string[]) =>
    owners.length
      ? `Fix: undo the change to this file, or ask a code owner (${owners.map((o) => `@${o}`).join(", ")}) to review and approve the latest commit.`
      : "Fix: undo the change to this file. No user is listed for it in CODEOWNERS on the base branch, so nobody's approval can count yet: add the owner with `npx himaya init --ci` in a separate pull request.",
  settingsEntry: (file: string) =>
    `${file} (Himaya Guard's hooks, or the switch that turns all hooks off)`,
  installEntry: (file: string) => `${file} (which copy of Himaya is installed)`,
  middlewareEntry: (file: string) =>
    `${file} (the lines that wire in Himaya's tripwires or shields)`,
  gitFailed:
    "git couldn't list what this pull request changes, so Himaya can't say no protected file changed.",
  couldntSee: (what: string) =>
    `Himaya couldn't check this after the change, so it may now be wider: ${what}`,
  branchIgnored: (title: string) =>
    `"${title}" is ignored only on this branch; an ignore counts once it's on the default branch.`,
  branchIgnoredFix:
    "Fix: fix the problem instead. If it really is acceptable, a code owner adds the ignore, with its reason, in its own pull request.",
  incompleteFix: "Fix: make sure the whole project can be checked (see the message above).",
  needAuthor:
    "--reviews needs --author (the pull request's author), so their own approval can't count.",
  isLink: (path: string) => `${path} is a link; Himaya won't write through it.`,
  wider: (sentence: string) => `Access gets wider: 🔓 ${sentence}`,
  anyChange: (sentence: string) => `Access changes: ${sentence}`,
  widerFix: (owners: string[]) =>
    `Fix: if this wasn't intended, narrow the access again. If it was, a code owner of himaya.md${owners.length ? ` (${owners.map((o) => `@${o}`).join(", ")})` : ""} approves the latest commit.`,
  brokenInDiff: (sentence: string) => `⚠️ ${sentence}`,
  couldntCheck: (why: string) => `Himaya couldn't work out what this change does to access: ${why}`,
  couldntCheckFix:
    "Fix: make sure the pull request's base and head commits are both fetched (actions/checkout with fetch-depth: 0).",
  isBot: (login: string) => `@${login} is a bot, and a bot's approval never counts.`,
  unknownType: (login: string) =>
    `@${login}'s account type isn't in the review data, so their approval can't count.`,
  isAuthor: (login: string) =>
    `@${login} opened this pull request, so their approval doesn't count.`,
  olderCommit: (login: string) =>
    `@${login} approved an older commit; the latest one needs approving.`,
  notOwner: (login: string) => `@${login} isn't a code owner of this file.`,
  whyNot: (lines: string[]) => (lines.length ? `Reviews that don't count: ${lines.join(" ")}` : ""),
  noReviews:
    "This check needs the pull request's reviews (--reviews <file>, as the workflow fetches them) and its author (--author).",
  badReviews: "The reviews file isn't the list GitHub's API returns, so no approval can count.",
  noBase: "Himaya couldn't find the base commit (--base); fetch the full history first.",
  noHead: (ref: string) => `Himaya couldn't find the head commit ${ref}.`,
  headNotCheckedOut: (head: string) =>
    `The working tree isn't at ${head}. himaya/security scans the files that are checked out; check out the pull request's head first.`,
  badOnly: "Choose --only security, protected-files or access-changes.",
  commentTitle: "### Himaya: what this pull request changes",
  commentNone: "Nothing changed about who can see or do what.",
  commentCouldntCheck:
    "Himaya couldn't work out what this change does to access. Run `npx himaya diff` locally to see why.",
  commentFooter:
    "Generated by Himaya from the code on both commits, not from anything written in this pull request. Approve the consequences, not just the code.",
} as const;

export const INIT_CI_TEXT = {
  askOwner:
    "Which GitHub user approves changes to Himaya's files and to who can see what? (their username, without @) ",
  needOwner:
    "init --ci needs the GitHub username of the person who approves security changes: add --owner <username>.",
  badOwner: (name: string) =>
    `"${name}" isn't a GitHub username (letters, digits and single hyphens, up to 39 characters).`,
  workflowWritten: `Wrote .github/workflows/himaya.yml: three checks on every pull request (himaya/security, himaya/protected-files, himaya/access-changes) and a comment saying what each pull request changes.`,
  workflowSame: "The Himaya workflow is already there and unchanged.",
  workflowDiffers:
    ".github/workflows/himaya.yml already exists and differs from what Himaya writes; Himaya left it alone. Delete it and run init --ci again to replace it.",
  codeownersWritten: (path: string, owner: string, added: number) =>
    `Added ${added} line${added === 1 ? "" : "s"} to ${path} so changes to Himaya's files need @${owner}'s approval.`,
  codeownersSame: (path: string) => `${path} already lists Himaya's protected files.`,
  branchProtection: [
    "Settings only you can switch on, in GitHub (Settings → Branches → your main branch's rule):",
    '  1. "Require a pull request before merging", then "Require review from Code Owners".',
    '  2. "Dismiss stale pull request approvals when new commits are pushed".',
    '  3. "Require approval of the most recent reviewable push", so whoever pushed last can\'t approve their own change.',
    '  Then add himaya/security, himaya/protected-files and himaya/access-changes under "Require status checks to pass".',
    "  The checks start working once the pull request that adds Himaya and this workflow is merged.",
  ].join("\n"),
} as const;
