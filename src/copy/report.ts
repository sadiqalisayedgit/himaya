/** Wording for the scan reports and the deployment gate (SPEC: Output, ARCHITECTURE: Deployment gate). */

export const FAIL_ON_LEVELS = ["fix-now", "next-up", "any"] as const;
export type FailOn = (typeof FAIL_ON_LEVELS)[number];

const n = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

export const REPORT_TEXT = {
  ignoreHeadline: (added: number, other: number) =>
    `The ignore list was changed on this branch: ${[
      added ? n(added, "new ignore", "new ignores") : "",
      other ? n(other, "other change", "other changes") : "",
    ]
      .filter(Boolean)
      .join(", ")}.`,
  ignoreAdded: (what: string) => `New ignore: ${what}.`,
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
  brokenPromises: (count: number) => `${n(count, "promise is broken", "promises are broken")}`,
  nextUp: (count: number) => `${n(count, "Next up item exists", "Next up items exist")}`,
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
