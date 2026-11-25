/** JSON output. Every excerpt from the project stays wrapped as { untrusted: true, text }. */
import type { ScanResult } from "../engine/scan.js";
import type { RankedItem } from "../engine/rank.js";
import { untrusted } from "../engine/finding.js";

function item(i: RankedItem) {
  return {
    checkId: i.checkId,
    score: i.score,
    breaksPromise: i.breaksPromise,
    findings: i.findings,
  };
}

export function toJson(r: ScanResult): string {
  return JSON.stringify(
    {
      summaryLine: r.summaryLine,
      promiseChanges: r.promiseChanges,
      himaya: { format: 1 },
      stack: r.stack,
      packs: r.packs,
      counts: { files: r.fileCount, tables: r.tableCount },
      online: r.online ? "on" : "Online checks skipped",
      fixNow: r.ranked.fixNow.map(item),
      nextUp: r.ranked.nextUp.map(item),
      later: r.ranked.later.map(item),
      ignored: r.ranked.ignored.map((x) => ({
        finding: x.finding,
        reason: { untrusted: true, text: x.reason },
      })),
      promises: r.promises,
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
