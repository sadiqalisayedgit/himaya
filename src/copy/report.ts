/** Wording for the scan reports and the deployment gate (SPEC: Output, ARCHITECTURE: Deployment gate). */

/**
 * `--fail-on` levels. fix-now blocks on Fix now and on unanswered questions; worth-a-look also on
 * Worth a look; any on everything. "next-up" is the old name of worth-a-look, still accepted.
 */
export const FAIL_ON_LEVELS = ["fix-now", "worth-a-look", "next-up", "any"] as const;
export type FailOn = (typeof FAIL_ON_LEVELS)[number];

const n = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

/** The three places a finding can be shown, and why (docs/DECISIONS.md, Dec 2026). */
export const BUCKET_TEXT = {
  fixNowHeading: "FIX NOW (found by the engine)",
  needsAnswerHeading: "NEEDS YOUR ANSWER",
  needsAnswerIntro:
    "Himaya read these rules from the database it built from your migrations. Whether they're intended is yours to say. Your answer is kept in himaya.md and every scan holds this rule to it; if the rule changes, you're asked again.",
  answerHow: (id: string) =>
    `   Not intended: himaya answer ${id} no · Intended: himaya answer ${id} yes --reason "why"`,
  worthALookHeading: "WORTH A LOOK (top 5 by risk)",
  worthALookIntro:
    "Uncertain: when measured on public apps built with AI builders, a little under half of these turned out to be real (docs/PRECISION.md has the counts). Check each one; the riskiest come first.",
  why: {
    code: "Himaya followed the code, but a check written in a form it doesn't know yet could be there",
    pattern: "Himaya matched the text of a line; nothing behind it was traced",
    database: "a database rule you haven't answered yet",
    repository: "a fact in your repository",
  },
  moreLater: (count: number) => `${count} more below under Later`,
  answeredNo: "You answered that this isn't intended.",
  staleAnswer:
    "   You answered that an earlier version of this rule was intended; it has changed since, so Himaya asks again.",
};

export const REPORT_TEXT = {
  ignoreHeadline: (added: number, other: number) =>
    `The ignore list was changed on this branch: ${[
      added ? n(added, "new ignore", "new ignores") : "",
      other ? n(other, "other change", "other changes") : "",
    ]
      .filter(Boolean)
      .join(", ")}.`,
  ignoreAdded: (what: string) => `New ignore: ${what}.`,
  answerAdded: (id: string, intended: boolean) =>
    `New answer: ${id} ${intended ? "is intended" : "is not intended"}.`,
  answerChanged: (id: string, intended: boolean) =>
    `Answer changed: ${id} ${intended ? "is intended" : "is not intended"}.`,
  answerRemoved: (id: string) => `Answer removed: ${id}.`,
  ignoreRemoved: (what: string) => `Ignore removed: ${what}.`,
  ignoreReasonChanged: (what: string) => `Reason changed for the ignore: ${what}.`,
  guardIgnoreAdded: (rule: string) => `Guard red line switched off: ${rule}.`,
  guardIgnoreRemoved: (rule: string) => `Guard red line switched back on: ${rule}.`,
  guardIgnoreReasonChanged: (rule: string) =>
    `Reason changed for the switched-off Guard red line: ${rule}.`,
  switchChanged: (name: string) =>
    `The ${name} setting, which tells checks what's meant to be open or allowed, was changed.`,
  ignoreWhat: (check: string, file?: string, id?: string) =>
    `${check}${id ? ` (finding ${id})` : ""}${file ? ` in ${file}` : ""}${!id && !file ? " everywhere" : ""}`,
  ignoredLine: (check: string, file: string, line: number, reason: string) =>
    `- ${check} ${file}:${line}. Your reason: ${reason}`,
  platformHeading: (name: string) => `YOU NEED TO CHECK THIS YOURSELF (${name})`,
  platformFooter: (name: string, reviewed: string) =>
    `These are reminders, not findings: Himaya can't see your ${name} settings. Last reviewed ${reviewed}.`,
  noChecks: (known: string) =>
    `--checks needs a list of check IDs, such as SEC-01,DATA-01. Known checks: ${known}.`,
  jsonAndSarif: "Choose one of --json and --sarif.",
  unknownFlag: (flag: string, known: string) =>
    `Unknown option for scan: --${flag}. Scan takes: ${known}.`,
  extraFolder: "scan takes one folder.",
  ignoredNew: " (this ignore is new on this branch)",
  accessGateHeading: "YOU NEED TO CHECK THIS YOURSELF (access)",
  accessGate: (reason: string) =>
    `- Your app relies on protection at the host (access_gate: host), which Himaya can't see. Check it's switched on for every deployment, previews included. Your reason: ${reason}`,
  unknownChecks: (ids: string[], known: string) =>
    `Unknown check ID${ids.length === 1 ? "" : "s"}: ${ids.join(", ")}. Known checks: ${known}.`,
  badFailOn: (value: string) =>
    `--fail-on must be one of ${FAIL_ON_LEVELS.join(", ")} (got "${value}").`,
} as const;

export const GATE_TEXT = {
  fixNow: (count: number) => `${n(count, "Fix now item exists", "Fix now items exist")}`,
  needsAnswer: (count: number) =>
    `${n(count, "question needs your answer", "questions need your answer")} (himaya answer <id> yes|no)`,
  brokenPromises: (count: number) => `${n(count, "promise is broken", "promises are broken")}`,
  criticalLook: (count: number) =>
    `${n(count, "critical-level Worth a look item exists", "critical-level Worth a look items exist")} (code Himaya traced; if a check is there in a form it doesn't know, ignore it with your reason)`,
  worthALook: (count: number) =>
    `${n(count, "Worth a look item exists", "Worth a look items exist")}`,
  later: (count: number) => `${n(count, "Later item exists", "Later items exist")}`,
  incomplete: (count: number) =>
    `part of the project couldn't be checked (${n(count, "problem", "problems")}: see the notes), so Himaya can't say this is clear`,
  branchIgnored: (count: number) =>
    `${n(count, "finding is", "findings are")} ignored only on this branch; an ignore counts once it's on the default branch`,
  limited: (ran: number) =>
    `Only ${n(ran, "check", "checks")} ran (--checks), so this covers those alone.`,
  failed: (level: FailOn, reasons: string[]) =>
    `Himaya deployment gate (--fail-on ${level}): blocked because ${reasons.join("; ")}.`,
  passed: (level: FailOn) => `Himaya deployment gate (--fail-on ${level}): nothing blocks this.`,
} as const;

/** `himaya answer`: the owner's answer to a "Needs your answer" question. */
export const ANSWER_TEXT = {
  usage:
    'Usage: himaya answer <finding-id> yes|no [folder] [--reason "why"]  (yes = intended, no = not intended)',
  badId: "That isn't a finding ID. Copy it from the NEEDS YOUR ANSWER line of the report.",
  notAQuestion: (id: string) =>
    `${id} isn't a question in the current scan (it may have been fixed, or it isn't a database rule). Run himaya scan to see the current questions.`,
  already: (id: string) =>
    `${id} already has an answer in himaya.md. To change it, edit or remove that entry there.`,
  breaksPromise: (id: string) =>
    `${id} already breaks a promise you confirmed, so it's in Fix now: there's nothing to ask.`,
  ignored: (id: string) =>
    `${id} is on your ignore list in himaya.md, so there's nothing to answer. Remove the ignore entry first if you want to answer it.`,
  needReason: 'Saying it\'s intended needs a reason: --reason "why".',
  savedNo: (question: string) =>
    `Saved in himaya.md: not intended. "${question}" While this rule is still there, it's in Fix now. (To have Himaya check the intent itself on every table and change, also write it as a promise: himaya promise template.)`,
  savedYes: (question: string) =>
    `Saved in himaya.md: intended. "${question}" It will be listed with your reason instead of asked again.`,
} as const;
