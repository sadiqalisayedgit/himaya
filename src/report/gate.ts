/**
 * The deployment gate (ARCHITECTURE: Deployment gate): `--fail-on fix-now|worth-a-look|any` exits
 * with code 1 when such items exist, so a CI job or deploy step blocks instead of warning. A broken
 * promise counts as Fix now. An unanswered database question blocks at fix-now too: moving it out
 * of Fix now mustn't let an open table through CI unanswered. A check that couldn't finish also
 * blocks: a gate that can't see everything must not say "clear" (fail closed; Guard is the one
 * part that fails open). "next-up" is the old name of worth-a-look.
 */
import type { ScanResult } from "../engine/scan.js";
import { scoreFinding } from "../engine/rank.js";
import { FAIL_ON_LEVELS, GATE_TEXT, type FailOn } from "../copy/report.js";

/** Notes that mean part of the project wasn't checked. */
export const INCOMPLETE_KINDS: ReadonlySet<string> = new Set([
  "check-error",
  "time-limit",
  "schema-failed",
  "schema-incomplete",
  "file-limit",
  "code-limit",
]);

export function isFailOn(value: string): value is FailOn {
  return (FAIL_ON_LEVELS as readonly string[]).includes(value);
}

export type GateResult = { blocked: boolean; message: string };

export function gate(r: ScanResult, level: FailOn): GateResult {
  const reasons: string[] = [];
  const { fixNow, needsAnswer, worthALook, later } = r.ranked;
  const all = [...fixNow, ...needsAnswer, ...worthALook, ...later];
  // Every item of the bucket at Fix now weight counts, not only the ones shown.
  const weighty = (bucket: string) => all.filter((i) => i.bucket === bucket && i.score >= 40);
  const fix = weighty("fix-now");
  const ask = weighty("needs-answer");
  if (fix.length) reasons.push(GATE_TEXT.fixNow(fix.length));
  if (ask.length) reasons.push(GATE_TEXT.needsAnswer(ask.length));
  // Broken promises merged into a finding are already counted with it; only the ones whose item
  // sits outside Fix now (or wasn't ranked at all) are added here.
  const fixNowIds = new Set(fix.flatMap((i) => i.findings.map((f) => f.id)));
  const broken = r.promises.filter(
    (p) =>
      p.status === "broken" &&
      !fixNowIds.has(`PROMISE:${p.id}`) &&
      !p.mergedInto.some((id) => fixNowIds.has(id)),
  );
  if (broken.length) reasons.push(GATE_TEXT.brokenPromises(broken.length));
  // Critical-level code findings (score 100 or more) still block at fix-now, as they did when they
  // were Fix now; the rest of Worth a look blocks only at worth-a-look (docs/DECISIONS.md).
  const worth = weighty("worth-a-look");
  const critical = worth.filter((i) => i.score >= 100);
  if (level === "fix-now" && critical.length) reasons.push(GATE_TEXT.criticalLook(critical.length));
  if (level !== "fix-now" && worth.length) reasons.push(GATE_TEXT.worthALook(worth.length));
  const rest = all.filter((i) => i.score < 40);
  if (level === "any" && rest.length) reasons.push(GATE_TEXT.later(rest.length));
  // An ignore that isn't on the default branch yet doesn't count here: a branch can't wave its
  // own findings through. Scoring 40 or more is Fix now weight (the top three always block).
  const branchIgnored = r.ranked.ignored.filter(
    (x) => x.newOnBranch && (level === "any" || scoreFinding(x.finding) >= 40),
  );
  if (branchIgnored.length) reasons.push(GATE_TEXT.branchIgnored(branchIgnored.length));
  const incomplete = r.notes.filter((n) => INCOMPLETE_KINDS.has(n.kind));
  if (incomplete.length) reasons.push(GATE_TEXT.incomplete(incomplete.length));
  // Ignore-list and promise changes lead the verdict, as they lead every report.
  const changes = [...r.ignoreChanges.slice(0, 1), ...r.promiseChanges];
  const limited = r.checksRequested ? [GATE_TEXT.limited(r.checksRun.length)] : [];
  return reasons.length
    ? {
        blocked: true,
        message: [...changes, GATE_TEXT.failed(level, reasons), ...limited].join("\n"),
      }
    : { blocked: false, message: [...changes, GATE_TEXT.passed(level), ...limited].join("\n") };
}
