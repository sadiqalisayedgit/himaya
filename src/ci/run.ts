/**
 * `himaya ci` (ARCHITECTURE: Deployment gate): the three checks the workflow runs, also runnable
 * locally with `--base`, `--head` and `--reviews <file>`.
 *  - security: the head's Fix now items and broken promises block.
 *  - protected-files: a change to a Himaya-protected file needs a human code owner's approval of
 *    the latest commit.
 *  - access-changes: access getting wider (per `approval_required` on the base branch) needs the
 *    same approval from a code owner of himaya.md.
 * Code owners and `approval_required` are read from the base commit, so a pull request can't change
 * who approves it. Every failure is one block an AI fixer can act on, ending with DONT_WEAKEN.
 */
import { isRecord, parseJson, parseJsonc } from "../engine/configs.js";
import { historyGit } from "../history/git.js";
import { resolveCommit } from "../diff/snapshot.js";
import { realpathSync } from "node:fs";
import { consequenceDiff, DiffRefused, type DiffResult } from "../diff/run.js";
import { diffToText } from "../diff/render.js";
import { parseProfile, PROFILE_FILE } from "../engine/profile.js";
import { scan, type ScanResult } from "../engine/scan.js";
import { gate, INCOMPLETE_KINDS } from "../report/gate.js";
import { scoreFinding } from "../engine/rank.js";
import { maskSecrets } from "../engine/mask.js";
import { stripControl } from "../engine/text.js";
import { CODEOWNERS_PATHS, ownersOf, parseCodeowners, type OwnerRule } from "./codeowners.js";
import { approvals, parseReviews as parseReviewsValue, type Review } from "./reviews.js";
import { CI_TEXT, DONT_WEAKEN } from "../copy/ci.js";
import { COMMENT_MARKER } from "./workflow.js";

export const CI_CHECKS = ["security", "protected-files", "access-changes"] as const;
export type CiCheck = (typeof CI_CHECKS)[number];

export type Problem = { where: string; what: string; fix: string };
export type CheckOutcome = {
  check: CiCheck;
  passed: boolean;
  problems: Problem[];
  notes: string[];
};

export type CiInput = {
  root: string;
  base: string;
  head: string;
  /** Null when the reviews weren't given (approval checks then fail closed). */
  reviews: Review[] | null;
  author: string;
};

export class CiRefused extends Error {}

const clean = (s: string) => maskSecrets(stripControl(s));

/** A file at a commit, or null when it isn't there. */
function fileAt(root: string, commit: string, path: string): string | null {
  return historyGit(root, "show", [`${commit}:${path}`], 5_000_000);
}

export function resolveSides(
  root: string,
  baseRef: string,
  headRef: string,
): { base: string; head: string } {
  const base = resolveCommit(root, baseRef);
  if (!base) throw new CiRefused(CI_TEXT.noBase);
  const head = resolveCommit(root, headRef);
  if (!head) throw new CiRefused(CI_TEXT.noHead(stripControl(headRef)));
  return { base, head };
}

/**
 * Files whose contents differ between base and head (a file changed and changed back isn't). Names
 * come NUL-separated, so no file name can hide behind git's quoting. A git error refuses (the gate
 * fails closed), and a file unreadable on both sides counts as changed.
 */
export function changedFiles(root: string, base: string, head: string): string[] {
  const named = historyGit(root, "log", [
    "-m",
    "--no-renames",
    "--format=",
    "--name-only",
    "-z",
    `${base}..${head}`,
    "--",
  ]);
  if (named === null) throw new CiRefused(CI_TEXT.gitFailed);
  const paths = [...new Set(named.split(/[\0\n]/).filter(Boolean))].sort();
  return paths.filter((p) => {
    const before = fileAt(root, base, p);
    const after = fileAt(root, head, p);
    return before !== after || (before === null && after === null);
  });
}

/**
 * What Guard depends on in a Claude Code settings file: every hook entry that names himaya, and the
 * switch that turns all hooks off. Null when the file can't be read (counted as changed).
 */
function guardSettings(text: string | null): string | null {
  if (text === null) return "[]";
  const parsed = parseJsonc(text);
  if (!parsed.ok || !isRecord(parsed.value)) return null;
  const hooks = isRecord(parsed.value.hooks) ? parsed.value.hooks : {};
  const out: unknown[] = [];
  for (const [event, entries] of Object.entries(hooks))
    if (Array.isArray(entries))
      for (const e of entries)
        if (JSON.stringify(e).toLowerCase().includes("himaya")) out.push([event, e]);
  if (parsed.value.disableAllHooks !== undefined)
    out.push(["disableAllHooks", parsed.value.disableAllHooks]);
  return JSON.stringify(out);
}

/** Which copy of Himaya a manifest or lockfile installs (null when it can't be read). */
function himayaInstall(path: string, text: string | null): string | null {
  if (text === null) return "";
  const parsed = parseJson(text);
  if (!parsed.ok || !isRecord(parsed.value)) return null;
  const v = parsed.value;
  if (path === "package-lock.json") {
    const pkgs = isRecord(v.packages) ? v.packages : {};
    const deps = isRecord(v.dependencies) ? v.dependencies : {};
    return JSON.stringify([pkgs["node_modules/himaya"] ?? null, deps.himaya ?? null]);
  }
  const pick = (k: string) => (isRecord(v[k]) ? v[k].himaya : null);
  return JSON.stringify(
    ["dependencies", "devDependencies", "optionalDependencies", "overrides", "resolutions"].map(
      (k) => pick(k) ?? null,
    ),
  );
}

/** The lines of a file that name Himaya (its tripwire and shield wiring). */
function himayaLines(text: string | null): string {
  return (text ?? "")
    .split(/\r?\n/)
    .filter((l) => /himaya/i.test(l))
    .join("\n");
}

/** Files whose protected part is only some of their content: what to compare, and its label. */
const PARTLY: Record<
  string,
  { part: (path: string, text: string | null) => string | null; label: string }
> = {
  ".claude/settings.json": {
    part: (_p, t) => guardSettings(t),
    label: CI_TEXT.settingsEntry(".claude/settings.json"),
  },
  ".claude/settings.local.json": {
    part: (_p, t) => guardSettings(t),
    label: CI_TEXT.settingsEntry(".claude/settings.local.json"),
  },
  "package.json": { part: himayaInstall, label: CI_TEXT.installEntry("package.json") },
  // Tripwires and shields wire into the app's middleware: the lines that name Himaya are protected.
  ...Object.fromEntries(
    ["middleware.ts", "middleware.js", "src/middleware.ts", "src/middleware.js"].map((m) => [
      m,
      { part: (_p: string, t: string | null) => himayaLines(t), label: CI_TEXT.middlewareEntry(m) },
    ]),
  ),
  "package-lock.json": { part: himayaInstall, label: CI_TEXT.installEntry("package-lock.json") },
};

/** Whether a changed path is a Himaya-protected file (ARCHITECTURE: Deployment gate). */
export function isProtected(path: string): boolean {
  return (
    path === PROFILE_FILE ||
    path.startsWith("tests/himaya/") ||
    path.startsWith(".himaya/") ||
    path.startsWith("himaya/") ||
    // Apps with src/app or src/pages get Himaya's files under src/himaya/.
    path.startsWith("src/himaya/") ||
    path.startsWith(".github/workflows/") ||
    path === ".npmrc" ||
    (CODEOWNERS_PATHS as readonly string[]).includes(path)
  );
}

function codeownersAt(root: string, base: string): OwnerRule[] {
  for (const p of CODEOWNERS_PATHS) {
    const text = fileAt(root, base, p);
    if (text !== null) return parseCodeowners(text);
  }
  return [];
}

function approvalProblems(
  input: CiInput,
  owners: string[],
  what: string,
  fix: string,
  where: string,
): Problem | null {
  if (!input.reviews) return { where, what: `${what} ${CI_TEXT.noReviews}`, fix };
  const a = approvals(input.reviews, owners, input.head, input.author);
  if (a.approvedBy.length) return null;
  const why = CI_TEXT.whyNot(a.why);
  return { where, what: why ? `${what} ${why}` : what, fix };
}

export function protectedFiles(input: CiInput): CheckOutcome {
  const rules = codeownersAt(input.root, input.base);
  const problems: Problem[] = [];
  for (const path of changedFiles(input.root, input.base, input.head)) {
    let label = path;
    const partly = PARTLY[path];
    if (partly) {
      const before = partly.part(path, fileAt(input.root, input.base, path));
      const after = partly.part(path, fileAt(input.root, input.head, path));
      // Unreadable on either side counts as changed: the gate fails closed.
      if (before !== null && after !== null && before === after) continue;
      label = partly.label;
    } else if (!isProtected(path)) continue;
    const owners = ownersOf(rules, path);
    const p = approvalProblems(
      input,
      owners,
      CI_TEXT.protectedChanged(label),
      CI_TEXT.protectedFix(owners),
      path,
    );
    if (p) problems.push(p);
  }
  return { check: "protected-files", passed: problems.length === 0, problems, notes: [] };
}

/**
 * The consequence diff of two commits, kept for the next check of the same pair (commits never
 * change): `himaya ci` runs it once for access-changes and the comment together.
 */
let lastDiff: { key: string; diff: Promise<DiffResult> } | null = null;
function diffOf(root: string, base: string, head: string): Promise<DiffResult> {
  const key = `${realpathSync(root)}#${base}#${head}`;
  if (lastDiff?.key !== key) lastDiff = { key, diff: consequenceDiff(root, base, head) };
  const held = lastDiff;
  // A failed diff isn't kept: the next call tries again.
  held.diff.catch(() => {
    if (lastDiff === held) lastDiff = null;
  });
  return held.diff;
}

export async function accessChanges(input: CiInput): Promise<CheckOutcome> {
  const baseProfile = parseProfile(fileAt(input.root, input.base, PROFILE_FILE) ?? "");
  const mode = baseProfile.approvalRequired;
  if (mode === "none") return { check: "access-changes", passed: true, problems: [], notes: [] };
  const owners = ownersOf(codeownersAt(input.root, input.base), PROFILE_FILE);
  let diff;
  try {
    diff = await diffOf(input.root, input.base, input.head);
  } catch (e) {
    if (!(e instanceof DiffRefused)) throw e;
    return {
      check: "access-changes",
      passed: false,
      problems: [
        { where: "", what: CI_TEXT.couldntCheck(e.message), fix: CI_TEXT.couldntCheckFix },
      ],
      notes: [],
    };
  }
  const needs = diff.changes.filter((c) =>
    mode === "any-access-change" ? c.kind === "wider" || c.kind === "narrower" : c.kind === "wider",
  );
  const problems: Problem[] = [];
  // What the engine couldn't check after the change may have got wider: it needs the same yes.
  const unknown = diff.unknown.map((u) => CI_TEXT.couldntSee(clean(u)));
  if (needs.length || unknown.length) {
    const what = needs
      .map((c) =>
        c.kind === "wider"
          ? CI_TEXT.wider(clean(c.sentence))
          : CI_TEXT.anyChange(clean(c.sentence)),
      )
      .concat(unknown)
      .join(" ");
    const p = approvalProblems(input, owners, what, CI_TEXT.widerFix(owners), PROFILE_FILE);
    if (p) problems.push(p);
  }
  return { check: "access-changes", passed: problems.length === 0, problems, notes: [] };
}

/**
 * The security check is exactly `scan --fail-on fix-now` (the same gate decides), written as one
 * block per problem: each Fix now item, each broken promise outside them, each ignore that exists
 * only on this branch, and each part of the project that couldn't be checked.
 */
export function securityFrom(r: ScanResult): CheckOutcome {
  const problems: Problem[] = [];
  // Everything the gate counts at fix-now: engine-found items (those past the first three too)
  // and unanswered database questions, each with what to do.
  const all = [
    ...r.ranked.fixNow,
    ...r.ranked.needsAnswer,
    ...r.ranked.worthALook,
    ...r.ranked.later,
  ];
  const blocking = all.filter(
    (i) =>
      (i.score >= 40 && (i.bucket === "fix-now" || i.bucket === "needs-answer")) ||
      (i.score >= 100 && i.bucket === "worth-a-look"),
  );
  for (const item of blocking) {
    const f = item.findings[0];
    if (!f) continue;
    problems.push(
      item.bucket === "needs-answer"
        ? {
            where: `${f.location.file}:${f.location.line}`,
            what: clean(f.question ?? f.title),
            fix: CI_TEXT.answerFix(f.id),
          }
        : {
            where: `${f.location.file}:${f.location.line}`,
            what: clean(f.title),
            fix: CI_TEXT.fixNowFix(clean(f.explanation)),
          },
    );
  }
  const listed = new Set(
    blocking.filter((i) => i.bucket === "fix-now").flatMap((i) => i.findings.map((f) => f.id)),
  );
  for (const p of r.promises)
    if (
      p.status === "broken" &&
      !listed.has(`PROMISE:${p.id}`) &&
      !p.mergedInto.some((id) => listed.has(id))
    )
      problems.push({
        where: PROFILE_FILE,
        what: CI_TEXT.promiseBroken(p.id, clean(p.firstFailure ?? p.readBack)),
        fix: CI_TEXT.promiseFix,
      });
  for (const x of r.ranked.ignored)
    if (x.newOnBranch && scoreFinding(x.finding) >= 40)
      problems.push({
        where: `${x.finding.location.file}:${x.finding.location.line}`,
        what: CI_TEXT.branchIgnored(clean(x.finding.title)),
        fix: CI_TEXT.branchIgnoredFix,
      });
  for (const n of r.notes)
    if (INCOMPLETE_KINDS.has(n.kind))
      problems.push({ where: n.file ?? "", what: clean(n.message), fix: CI_TEXT.incompleteFix });
  const g = gate(r, "fix-now");
  // The gate decides; a block it reports that no line above explains is shown as it says it.
  if (g.blocked && !problems.length)
    problems.push({ where: "", what: clean(g.message), fix: CI_TEXT.incompleteFix });
  return {
    check: "security",
    passed: !g.blocked,
    problems: g.blocked ? problems : [],
    notes: [r.summaryLine],
  };
}

export async function security(
  root: string,
): Promise<{ outcome: CheckOutcome; result: ScanResult }> {
  const result = await scan(root, { online: false });
  return { outcome: securityFrom(result), result };
}

/** One block per problem, ready for an AI fixer, ending with the fixed line. */
export function outcomeText(o: CheckOutcome): string {
  if (o.passed) return [CI_TEXT.passed(o.check), ...o.notes].join("\n") + "\n";
  const lines = [CI_TEXT.failedHeader(o.check, o.problems.length), ...o.notes, ""];
  for (const p of o.problems) {
    lines.push(`himaya/${o.check}${p.where ? ` · ${p.where}` : ""}`);
    lines.push(`  ${p.what}`);
    lines.push(`  ${p.fix}`);
    lines.push("");
  }
  lines.push(DONT_WEAKEN);
  return lines.join("\n") + "\n";
}

/** The pull-request comment: engine data only, masked, with no excerpts of the pull request. */
export async function consequenceComment(
  root: string,
  base: string,
  head: string,
): Promise<string> {
  let body: string;
  try {
    const d = await diffOf(root, base, head);
    // Inside a code block, so nothing named in the project renders as a link or formatting.
    const text = clean(diffToText(d.changes, d.unknown)).trimEnd();
    const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
    const fence = "`".repeat(Math.max(3, longest + 1));
    body =
      d.changes.length || d.unknown.length
        ? `${fence}text\n${text}\n${fence}`
        : CI_TEXT.commentNone;
  } catch (e) {
    if (!(e instanceof DiffRefused)) throw e;
    // The database's own error text can quote the pull request's SQL: never put it in the comment.
    body = CI_TEXT.commentCouldntCheck;
  }
  return `${COMMENT_MARKER}\n${CI_TEXT.commentTitle}\n\n${body}\n\n_${CI_TEXT.commentFooter}_\n`;
}

/** Reads a reviews file's text (the GitHub API's JSON). */
export function reviewsFrom(text: string): Review[] | null {
  const parsed = parseJson(text);
  return parsed.ok ? parseReviewsValue(parsed.value) : null;
}
