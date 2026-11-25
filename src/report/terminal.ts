/** The plain-English terminal report (SPEC: Output). All project text is stripped of control characters. */
import type { ScanResult } from "../engine/scan.js";
import type { RankedItem } from "../engine/rank.js";
import { stripControl } from "../engine/text.js";
import { maskSecrets } from "../engine/mask.js";

/** Every piece of project text is cleaned and masked before it reaches the terminal. */
const safe = (t: string): string => maskSecrets(stripControl(t));

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function headline(i: RankedItem): string {
  const first = i.findings[0];
  if (!first) return i.checkId;
  return i.findings.length > 1 ? `${first.title} (${i.findings.length} places)` : first.title;
}

export function toTerminal(r: ScanResult, opts: { verbose?: boolean } = {}): string {
  const out: string[] = [];
  out.push(r.summaryLine);
  for (const c of r.promiseChanges) out.push(`⚠ ${c}`);
  const counts = [plural(r.fileCount, "file")];
  if (r.tableCount !== null) counts.push(plural(r.tableCount, "table"));
  const online = !r.online
    ? "Online checks skipped."
    : r.onlineChecksRun.length
      ? `Online checks ran (${r.onlineChecksRun.join(", ")}): package names and versions were sent to the npm registry.`
      : "Online mode was on, but no online check applied.";
  out.push(
    `Checked ${counts.join(", ")}. ${online}${r.tripwires.set ? ` ${plural(r.tripwires.set, "tripwire")} set.` : ""}`,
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
    out.push("FIX NOW");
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
        if (f.fix.humanStep) out.push(`   You must also: ${f.fix.humanStep}`);
      }
    });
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
  if (r.ranked.nextUp.length)
    out.push(`NEXT UP (${r.ranked.nextUp.length}) ${r.ranked.nextUp.map(headline).join(" · ")}`);
  if (r.ranked.later.length)
    out.push(`LATER (${r.ranked.later.length})   ${r.ranked.later.map(headline).join(" · ")}`);
  if (r.ranked.ignored.length) out.push(`IGNORED (${r.ranked.ignored.length})`);
  if (r.guardIgnored.length)
    out.push(
      `GUARD RED LINES SWITCHED OFF (${r.guardIgnored.length}) ${r.guardIgnored.map((g) => `${g.rule}: ${g.reason}`).join(" · ")}`,
    );
  out.push(`CHECKED AND FINE (${r.checksFine.length})`);

  if (opts.verbose) {
    out.push("");
    for (const i of [...r.ranked.fixNow, ...r.ranked.nextUp, ...r.ranked.later]) {
      for (const f of i.findings)
        out.push(`- ${f.checkId} ${f.location.file}:${f.location.line} ${f.evidence.text}`);
    }
    for (const n of r.notes)
      out.push(`note: ${stripControl(n.message)}${n.file ? ` (${stripControl(n.file)})` : ""}`);
  } else if (r.notes.length) {
    out.push(`${plural(r.notes.length, "note")} (see --verbose)`);
  }
  out.push("");
  out.push(r.summaryLine);
  return out.map(safe).join("\n") + "\n";
}
