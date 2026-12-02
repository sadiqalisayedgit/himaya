/**
 * SARIF 2.1.0 output, for GitHub code scanning (SPEC: Without an agent). One result per finding,
 * grouped into rules by check. Ignored findings stay in the file with an "external" suppression and
 * the owner's reason, so code scanning shows them as dismissed instead of losing them. Ignore-list
 * and promise changes come first, as tool notifications. All project text is cleaned and masked.
 */
import type { ScanResult } from "../engine/scan.js";
import type { Finding } from "../engine/finding.js";
import type { RankedItem } from "../engine/rank.js";
import { CHECKS, type Severity } from "../engine/checks-list.js";
import { oneLine, stripControl } from "../engine/text.js";
import { maskSecrets } from "../engine/mask.js";
import { scoreFinding } from "../engine/rank.js";
import { INCOMPLETE_KINDS } from "./gate.js";

const SARIF_SCHEMA = "https://json.schemastore.org/sarif-2.1.0.json";

const safe = (t: string): string =>
  maskSecrets(stripControl(t)).replace(/[\r\n\u0085\u2028\u2029]+/g, " ");

const SEVERITY_RANK: Record<Severity, number> = { critical: 3, high: 2, medium: 1, low: 0 };

/** GitHub's `security-severity` (0.0 to 10.0) maps to its critical/high/medium/low labels. */
const SECURITY_SEVERITY: Record<Severity, string> = {
  critical: "9.5",
  high: "7.5",
  medium: "5.0",
  low: "2.0",
};

type Group =
  "fix-now" | "needs-answer" | "worth-a-look" | "later" | "ignored" | "ignored-on-this-branch";

/** Errors for what the engine found and for unanswered questions; warnings for Worth a look. */
function level(group: Group, f: Finding): "error" | "warning" | "note" {
  if (group === "fix-now" || group === "needs-answer") return "error";
  if (group === "worth-a-look") return "warning";
  if (group === "ignored") return "note";
  if (group === "ignored-on-this-branch")
    return f.severity === "critical" || f.severity === "high" ? "warning" : "note";
  return f.severity === "critical" || f.severity === "high" ? "warning" : "note";
}

/** A relative, forward-slash path as a URI reference: each segment percent-encoded. */
export function uri(file: string): string {
  return file.split("/").map(encodeURIComponent).join("/");
}

/** GitHub applies a rule's severity to all its results, so a rule takes its worst finding's. */
function ruleFor(checkId: string, findings: readonly Finding[]) {
  const sample = findings.reduce((a, b) =>
    SEVERITY_RANK[b.severity] > SEVERITY_RANK[a.severity] ? b : a,
  );
  const info = CHECKS.find((c) => c.id === checkId);
  return {
    id: checkId,
    name: checkId.replace(/[^A-Za-z0-9]/g, ""),
    shortDescription: { text: safe(info?.title ?? sample.title) },
    defaultConfiguration: { level: "error" as const },
    properties: {
      tags: ["security", ...new Set(findings.flatMap((f) => f.tracks))],
      "security-severity": SECURITY_SEVERITY[sample.severity],
    },
  };
}

export function toSarif(r: ScanResult, version: string): string {
  const entries: { group: Group; finding: Finding; reason?: string }[] = [];
  const add = (group: Group, items: readonly RankedItem[]) => {
    for (const i of items) for (const finding of i.findings) entries.push({ group, finding });
  };
  add("fix-now", r.ranked.fixNow);
  add("needs-answer", r.ranked.needsAnswer);
  add("worth-a-look", r.ranked.worthALook);
  // An item past a bucket's limit is listed under Later but keeps its weight: a fourth committed
  // key is still an error, not a note.
  for (const i of r.ranked.later)
    for (const finding of i.findings)
      entries.push({
        group: i.score >= 40 && i.bucket !== "worth-a-look" ? i.bucket : "later",
        finding,
      });
  // An ignore that isn't on the default branch yet gets no suppression: code scanning keeps
  // showing the alert until the ignore is merged.
  for (const x of r.ranked.ignored)
    entries.push(
      x.newOnBranch
        ? { group: "ignored-on-this-branch", finding: x.finding }
        : { group: "ignored", finding: x.finding, reason: x.reason },
    );

  const byCheck = new Map<string, Finding[]>();
  for (const { finding } of entries)
    byCheck.set(finding.checkId, [...(byCheck.get(finding.checkId) ?? []), finding]);
  const ruleIndex = new Map<string, number>();
  const rules: ReturnType<typeof ruleFor>[] = [];
  for (const [checkId, list] of byCheck) {
    ruleIndex.set(checkId, rules.length);
    rules.push(ruleFor(checkId, list));
  }

  const results = entries.map(({ group, finding: f, reason }) => {
    const region =
      f.location.line >= 1
        ? {
            region: {
              startLine: f.location.line,
              ...(f.location.endLine && f.location.endLine >= f.location.line
                ? { endLine: f.location.endLine }
                : {}),
              snippet: { text: safe(f.evidence.text) },
            },
          }
        : {};
    return {
      ruleId: f.checkId,
      ruleIndex: ruleIndex.get(f.checkId) ?? 0,
      level: level(group, f),
      message: { text: safe(`${f.title} ${f.explanation}`) },
      locations: [
        {
          physicalLocation: {
            artifactLocation: { uri: uri(f.location.file), uriBaseId: "%SRCROOT%" },
            ...region,
          },
        },
      ],
      partialFingerprints: { "himaya/v1": f.id },
      ...(reason !== undefined
        ? {
            suppressions: [
              { kind: "external" as const, justification: safe(oneLine(reason, 200)) },
            ],
          }
        : {}),
      properties: {
        himayaGroup: group,
        score: Math.round(scoreFinding(f) * 100) / 100,
        severity: f.severity,
        confidence: f.confidence,
        exposure: f.exposure,
        tracks: f.tracks,
        ...(f.breaksPromises?.length ? { breaksPromises: f.breaksPromises } : {}),
        ...(f.fix.humanStep ? { humanStep: safe(f.fix.humanStep) } : {}),
      },
    };
  });

  const notice = (text: string) => ({ level: "warning" as const, message: { text: safe(text) } });
  const incomplete = r.notes.filter((n) => INCOMPLETE_KINDS.has(n.kind));
  const sarif = {
    $schema: SARIF_SCHEMA,
    version: "2.1.0" as const,
    runs: [
      {
        tool: { driver: { name: "Himaya", version, semanticVersion: version, rules } },
        invocations: [
          {
            executionSuccessful: incomplete.length === 0,
            toolExecutionNotifications: [
              ...r.ignoreChanges.map(notice),
              ...r.promiseChanges.map(notice),
              ...incomplete.map((n) => notice(n.message)),
            ],
          },
        ],
        results,
        properties: {
          summaryLine: r.summaryLine,
          ignoreChanges: r.ignoreChanges.map(safe),
          promiseChanges: r.promiseChanges.map(safe),
          online: r.online,
          // Reminders only: never results, never counted.
          ...(r.platformChecklist ? { platformChecklist: r.platformChecklist } : {}),
          ...(r.accessGate
            ? {
                accessGate: {
                  type: r.accessGate.type,
                  reason: safe(oneLine(r.accessGate.reason, 200)),
                },
              }
            : {}),
          ...(r.checksRequested ? { checksRequested: r.checksRequested } : {}),
        },
      },
    ],
  };
  return JSON.stringify(sarif, null, 2);
}
