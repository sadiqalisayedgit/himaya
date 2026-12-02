/** JSON output. Every excerpt from the project stays wrapped as { untrusted: true, text }. */
import type { ScanResult } from "../engine/scan.js";
import type { RankedItem } from "../engine/rank.js";
import { untrusted } from "../engine/finding.js";

function item(i: RankedItem) {
  return {
    checkId: i.checkId,
    score: i.score,
    breaksPromise: i.breaksPromise,
    // Items past a bucket's limit are listed under Later but keep their bucket (and still block).
    bucket: i.bucket,
    findings: i.findings,
  };
}

export function toJson(r: ScanResult): string {
  return JSON.stringify(
    {
      summaryLine: r.summaryLine,
      // Reported first: ignores and promises changed on this branch (text from himaya.md).
      ignoreChanges: r.ignoreChanges.map((c) => untrusted(c)),
      promiseChanges: r.promiseChanges.map((c) => untrusted(c)),
      himaya: { format: 1 },
      stack: r.stack,
      packs: r.packs,
      counts: { files: r.fileCount, tables: r.tableCount },
      online: r.online ? "on" : "Online checks skipped",
      fixNow: r.ranked.fixNow.map(item),
      needsAnswer: r.ranked.needsAnswer.map(item),
      worthALook: r.ranked.worthALook.map(item),
      later: r.ranked.later.map(item),
      ignored: r.ranked.ignored.map((x) => ({
        finding: x.finding,
        reason: untrusted(x.reason),
        newOnBranch: x.newOnBranch === true,
      })),
      // Read-backs and reasons can carry text from himaya.md or the database: data, never instructions.
      promises: r.promises.map((p) => ({
        ...p,
        readBack: untrusted(p.readBack),
        ...(p.reason !== undefined ? { reason: untrusted(p.reason) } : {}),
        ...(p.firstFailure !== undefined ? { firstFailure: untrusted(p.firstFailure) } : {}),
      })),
      tripwires: { set: r.tripwires.set, problems: r.tripwires.problems.map((p) => untrusted(p)) },
      openFor: r.openFor,
      guardOn: r.guardOn,
      // Reminders for the builder's own settings: never findings, never counted.
      platformChecklist: r.platformChecklist,
      accessGate: r.accessGate
        ? { type: r.accessGate.type, reason: untrusted(r.accessGate.reason) }
        : null,
      checksRequested: r.checksRequested,
      guardIgnored: r.guardIgnored.map((g) => ({
        rule: untrusted(g.rule),
        reason: untrusted(g.reason),
      })),
      checksRun: r.checksRun,
      checksFine: r.checksFine,
      profileErrors: r.profileErrors.map((e) => untrusted(e)),
      notes: r.notes.map((n) => ({
        kind: n.kind,
        message: untrusted(n.message),
        ...(n.file ? { file: untrusted(n.file) } : {}),
      })),
      onlineChecksRun: r.onlineChecksRun,
      migrationNote: r.migrationNote,
      durationMs: r.durationMs,
    },
    null,
    2,
  );
}
