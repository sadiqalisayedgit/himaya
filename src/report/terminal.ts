/** The plain-English terminal report (SPEC: Output). All project text is stripped of control characters. */
import { INCOMPLETE_KINDS } from "./gate.js";
import type { ScanResult } from "../engine/scan.js";
import type { RankedItem } from "../engine/rank.js";
import { oneLine, stripControl } from "../engine/text.js";
import { maskSecrets } from "../engine/mask.js";
import { BUCKET_TEXT, REPORT_TEXT } from "../copy/report.js";

/**
 * Every piece of project text is cleaned and masked before it reaches the terminal, and each
 * entry stays on one line: text from himaya.md or the project can't start a line of its own (a
 * forged summary line, say).
 */
const safe = (t: string): string =>
  maskSecrets(stripControl(t)).replace(/[\r\n\u0085\u2028\u2029]+/g, " ");

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function headline(i: RankedItem): string {
  const first = i.findings[0];
  if (!first) return i.checkId;
  return i.findings.length > 1 ? `${first.title} (${i.findings.length} places)` : first.title;
}

/** "N more below under Later": items of this bucket past its limit (they still block the gate). */
function pushMore(out: string[], r: ScanResult, bucket: RankedItem["bucket"]): void {
  const more = r.ranked.later.filter((i) => i.bucket === bucket && i.score >= 40).length;
  if (more) out.push(`(${BUCKET_TEXT.moreLater(more)})`);
}

export function toTerminal(r: ScanResult, opts: { verbose?: boolean } = {}): string {
  const out: string[] = [];
  out.push(r.summaryLine);
  // Ignore-list changes first, then promise changes (ARCHITECTURE: Engine output the agent can't hide).
  for (const c of r.ignoreChanges) out.push(`⚠ ${c}`);
  for (const c of r.promiseChanges) out.push(`⚠ ${c}`);
  const counts = [plural(r.fileCount, "file")];
  if (r.tableCount !== null) counts.push(plural(r.tableCount, "table"));
  const online = !r.online
    ? "Online checks skipped."
    : r.onlineChecksRun.length
      ? `Online checks ran (${r.onlineChecksRun.join(", ")}): package names and versions were sent to the npm registry.`
      : "Online mode was on, but no online check applied.";
  const layers = [
    r.guardOn ? "Guard on" : "",
    r.tripwires.set ? `${plural(r.tripwires.set, "tripwire")} set` : "",
  ].filter(Boolean);
  out.push(
    `Checked ${counts.join(", ")}. ${online}${layers.length ? ` ${layers.join(" · ")}.` : ""}`,
  );
  for (const p of r.tripwires.problems) out.push(`⚠ ${p}`);
  out.push(`Stack: ${r.stack.length ? r.stack.join(" · ") : "nothing Himaya recognises yet"}`);
  const ran = r.packs.filter((p) => p.ran).map((p) => p.label);
  out.push(`Packs: ${ran.join(", ")}`);
  for (const p of r.packs.filter((p) => !p.ran)) if (p.reason) out.push(`  ${p.reason}`);
  if (r.migrationNote) out.push(r.migrationNote);
  for (const e of r.profileErrors) out.push(`Profile problem: ${stripControl(e)}`);
  out.push("");

  if (r.ranked.fixNow.length) {
    out.push(BUCKET_TEXT.fixNowHeading);
    pushMore(out, r, "fix-now");
    r.ranked.fixNow.forEach((i, n) => {
      const f = i.findings[0];
      out.push(`${n + 1}. ${headline(i)}`);
      if (f) {
        out.push(`   ${stripControl(f.explanation)}`);
        const broken = f.checkId.startsWith("PROMISE:")
          ? []
          : [...new Set(i.findings.flatMap((x) => x.breaksPromises ?? []))];
        if (broken.length)
          out.push(
            `   This also breaks your promise${broken.length > 1 ? "s" : ""}: ${broken.join(", ")}.`,
          );
        out.push(`   ${f.location.file}:${f.location.line}`);
        const open = r.openFor[f.id];
        if (open)
          out.push(
            `   Open for ${open.days} day${open.days === 1 ? "" : "s"} (since ${open.since}).`,
          );
        if (f.basis === "database" && !broken.length && !f.checkId.startsWith("PROMISE:"))
          out.push(`   ${BUCKET_TEXT.answeredNo}`);
        if (f.fix.humanStep) out.push(`   You must also: ${f.fix.humanStep}`);
      }
    });
    out.push("");
  }
  if (r.ranked.needsAnswer.length) {
    out.push(BUCKET_TEXT.needsAnswerHeading);
    out.push(BUCKET_TEXT.needsAnswerIntro);
    pushMore(out, r, "needs-answer");
    r.ranked.needsAnswer.forEach((i, n) => {
      const f = i.findings[0];
      if (!f) return;
      out.push(`${n + 1}. ${f.question ?? `${f.title} Is that intended?`}`);
      if (i.findings.length > 1) out.push(`   (${i.findings.length} places; the first is shown)`);
      if (f.answerStale) out.push(BUCKET_TEXT.staleAnswer);
      out.push(`   ${stripControl(f.explanation)}`);
      out.push(`   ${f.location.file}:${f.location.line}`);
      out.push(BUCKET_TEXT.answerHow(f.id));
    });
    out.push("");
  }
  if (r.ranked.worthALook.length) {
    out.push(BUCKET_TEXT.worthALookHeading);
    out.push(BUCKET_TEXT.worthALookIntro);
    pushMore(out, r, "worth-a-look");
    r.ranked.worthALook.forEach((i, n) => {
      const f = i.findings[0];
      if (!f) return;
      out.push(`${n + 1}. ${headline(i)} (${f.location.file}:${f.location.line})`);
      out.push(`   Why it isn't Fix now: ${f.worthALookBecause ?? BUCKET_TEXT.why[f.basis]}.`);
    });
    out.push("");
  }
  if (r.ranked.later.length) {
    out.push(`LATER (${r.ranked.later.length})   ${r.ranked.later.map(headline).join(" · ")}`);
    out.push("");
  }
  if (r.promises.length) {
    out.push("PROMISES");
    for (const p of r.promises) {
      const line =
        p.status === "kept"
          ? `Kept · ${p.cases} cases`
          : p.status === "broken"
            ? `Broken · ${p.firstFailure ?? "a case failed"}${p.mergedInto.length ? " (part of a problem above)" : ""}`
            : p.status === "cant-check"
              ? `Can't check · ${p.reason ?? ""}`
              : p.status === "invalid"
                ? `Invalid · ${p.reason ?? "fix this promise in himaya.md"}`
                : `Not checkable yet · ${p.reason ?? "review this yourself"}`;
      out.push(`- ${p.id}: ${line}`);
    }
    out.push("");
  }
  if (r.ranked.ignored.length) {
    out.push(`IGNORED (${r.ranked.ignored.length})`);
    for (const x of r.ranked.ignored)
      out.push(
        REPORT_TEXT.ignoredLine(
          x.finding.checkId,
          x.finding.location.file,
          x.finding.location.line,
          oneLine(x.reason, 200),
        ) + (x.newOnBranch ? REPORT_TEXT.ignoredNew : ""),
      );
  }
  if (r.guardIgnored.length)
    out.push(
      `GUARD RED LINES SWITCHED OFF (${r.guardIgnored.length}) ${r.guardIgnored.map((g) => `${g.rule}: ${oneLine(g.reason, 200)}`).join(" · ")}`,
    );
  out.push(
    `CHECKED AND FINE (${r.checksFine.length})${opts.verbose && r.checksFine.length ? ` ${r.checksFine.join(", ")}` : ""}`,
  );
  if (r.platformChecklist) {
    const p = r.platformChecklist;
    out.push("");
    out.push(REPORT_TEXT.platformHeading(p.name));
    for (const item of p.items) out.push(`- ${item}`);
    out.push(REPORT_TEXT.platformFooter(p.name, p.reviewed));
  }
  if (r.accessGate) {
    out.push("");
    out.push(REPORT_TEXT.accessGateHeading);
    out.push(REPORT_TEXT.accessGate(oneLine(r.accessGate.reason, 200)));
  }

  if (opts.verbose) {
    out.push("");
    for (const i of [
      ...r.ranked.fixNow,
      ...r.ranked.needsAnswer,
      ...r.ranked.worthALook,
      ...r.ranked.later,
    ]) {
      for (const f of i.findings)
        out.push(`- ${f.checkId} ${f.location.file}:${f.location.line} ${f.evidence.text}`);
    }
    for (const n of r.notes)
      out.push(`note: ${stripControl(n.message)}${n.file ? ` (${stripControl(n.file)})` : ""}`);
  } else if (r.notes.length) {
    // Parts of the scan that didn't run are always shown.
    for (const n of r.notes.filter((x) => INCOMPLETE_KINDS.has(x.kind)))
      out.push(`note: ${stripControl(n.message)}`);
    out.push(`${plural(r.notes.length, "note")} (see --verbose)`);
  }
  out.push("");
  out.push(r.summaryLine);
  return out.map(safe).join("\n") + "\n";
}
