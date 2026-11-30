/**
 * `himaya threats` output, in the terminal and as JSON. File paths and promise names come from the
 * project, so they're cleaned and masked; everything else is Himaya's own shipped text.
 */
import { maskSecrets } from "../engine/mask.js";
import { oneLine, stripControl } from "../engine/text.js";
import { STATUS_LABEL, THREATS_TEXT, LAYER_TEXT } from "../copy/threats.js";
import type { CheckState, TrackResult } from "../threats/evaluate.js";
import { longDate } from "../threats/tracks.js";
import { CHECKS } from "../engine/checks-list.js";

/** Project text (paths, promise names): masked first, then one line, capped. */
const safe = (t: string): string => oneLine(maskSecrets(stripControl(t)), 200);

const title = (id: string) => CHECKS.find((c) => c.id === id)?.title ?? id;

function where(c: Extract<CheckState, { state: "found" }>): string {
  const f = c.findings[0] ?? c.ignored[0];
  if (!f) return "";
  return safe(f.location.line >= 1 ? `${f.location.file}:${f.location.line}` : f.location.file);
}

function trackLines(t: TrackResult): string[] {
  const out = [
    THREATS_TEXT.trackLine(t.track.id, t.track.title, STATUS_LABEL[t.status]),
    THREATS_TEXT.attackers(t.track.attackers),
  ];
  const ran = t.checks.filter((c) => c.state === "clean").length;
  if (t.status === "defended") out.push(THREATS_TEXT.defended(ran));
  if (t.status === "not-applicable") out.push(THREATS_TEXT.notApplicable);
  if (t.status === "not-yet-covered") out.push(THREATS_TEXT.notYetCovered);
  for (const c of t.checks) {
    if (c.state === "found") {
      if (c.findings.length)
        out.push(THREATS_TEXT.found(c.id, title(c.id), c.findings.length, where(c)));
      if (c.ignored.length) out.push(THREATS_TEXT.ignored(c.id, title(c.id), c.ignored.length));
    }
  }
  for (const p of t.promises.broken) out.push(THREATS_TEXT.promise(safe(p)));
  if (t.promises.kept || t.promises.cantCheck.length)
    out.push(THREATS_TEXT.promises(t.promises.kept, t.promises.cantCheck.map(safe)));
  // Checks that don't apply, grouped by reason, so a reader sees what was left out and why.
  const byReason = (state: "not-checked" | "not-applicable") => {
    const m = new Map<string, string[]>();
    for (const c of t.checks)
      if (c.state === state) m.set(c.reason, [...(m.get(c.reason) ?? []), c.id]);
    return m;
  };
  for (const [reason, ids] of byReason("not-checked"))
    out.push(THREATS_TEXT.notChecked(ids, safe(reason)));
  if (t.status !== "not-applicable")
    for (const [reason, ids] of byReason("not-applicable"))
      out.push(THREATS_TEXT.skipped(ids, safe(reason)));
  if (t.offlineDeps) out.push(THREATS_TEXT.offline);
  for (const l of t.layers) out.push(THREATS_TEXT.layer(l.text, LAYER_TEXT[l.layer].kind));
  if (t.track.planned.length) out.push(THREATS_TEXT.planned(t.track.planned));
  if (t.track.gaps.length) {
    out.push(THREATS_TEXT.gapHeading);
    for (const g of t.track.gaps) out.push(THREATS_TEXT.gap(g));
  }
  return out;
}

export function threatsTerminal(results: readonly TrackResult[], reviewed: string): string {
  const blocks = results.map((t) => trackLines(t).join("\n"));
  return [
    THREATS_TEXT.heading(longDate(reviewed)),
    "",
    blocks.join("\n\n"),
    "",
    THREATS_TEXT.footer,
    "",
  ].join("\n");
}

function checkJson(c: CheckState) {
  switch (c.state) {
    case "found":
      return {
        id: c.id,
        state: c.state,
        findings: c.findings.map((f) => ({
          id: f.id,
          file: safe(f.location.file),
          line: f.location.line,
          severity: f.severity,
        })),
        ignored: c.ignored.map((f) => ({
          id: f.id,
          file: safe(f.location.file),
          line: f.location.line,
        })),
      };
    case "clean":
      return { id: c.id, state: c.state };
    default:
      return { id: c.id, state: c.state, reason: safe(c.reason) };
  }
}

export function threatsJson(results: readonly TrackResult[], reviewed: string): string {
  return JSON.stringify(
    {
      himaya: { format: 1 },
      reviewed,
      tracks: results.map((t) => ({
        id: t.track.id,
        title: t.track.title,
        status: t.status,
        statusLabel: STATUS_LABEL[t.status],
        attackers: t.track.attackers,
        checks: t.checks.map(checkJson),
        promises: {
          kept: t.promises.kept,
          broken: t.promises.broken.map(safe),
          cantCheck: t.promises.cantCheck.map(safe),
        },
        offlineDeps: t.offlineDeps,
        // Sentences an agent should pass on with the status.
        notes: t.offlineDeps ? [THREATS_TEXT.offline.trim()] : [],
        // Detection and prevention: shown, never counted towards Defended.
        layers: t.layers.map((l) => ({
          layer: l.layer,
          kind: LAYER_TEXT[l.layer].kind,
          text: l.text,
        })),
        planned: t.track.planned,
        notYetCovered: t.track.gaps,
      })),
      note: THREATS_TEXT.footer,
    },
    null,
    2,
  );
}
