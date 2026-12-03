/**
 * `himaya feedback [folder]`: scans the folder and prints the blank preview feedback sheet for that
 * scan. The sheet holds counts, check IDs and the catalogue's own check titles only, never anything
 * read from the project (code, file names, lines, table or column names). Nothing is sent: the
 * owner copies what they choose into a GitHub issue form.
 */
import type { Args } from "./args.js";
import { scan, ScanError, type ScanResult } from "../engine/scan.js";
import { stripControl } from "../engine/text.js";
import { CHECKS } from "../engine/checks-list.js";
import { VERSION } from "../version.js";
import { FEEDBACK_TEXT as T } from "../copy/feedback.js";

/** The catalogue title for a check ID: shipped text, never the finding's own wording. */
function titleOf(id: string): string {
  return CHECKS.find((c) => c.id === id)?.title ?? "Promise or hunt rule";
}

/** A check ID as shown on the sheet: catalogue IDs only (promise IDs are the owner's own words). */
function idOf(id: string): string {
  return CHECKS.some((c) => c.id === id) ? id : "PROMISE";
}

export function feedbackSheet(r: ScanResult): string {
  const finished = !r.notes.some((n) => n.kind === "time-limit");
  const lines: string[] = [
    T.title,
    "",
    ...T.nothingSent,
    ...T.forms,
    "",
    T.scanLine(VERSION, finished, Math.round(r.durationMs / 1000)),
    T.counts(
      r.ranked.fixNow.length,
      r.ranked.needsAnswer.length,
      r.ranked.worthALook.length,
      r.ranked.later.length,
    ),
    "",
    T.fixNowHeading,
  ];
  r.ranked.fixNow.forEach((item, i) =>
    lines.push(T.fixNowRow(i + 1, idOf(item.checkId), titleOf(item.checkId))),
  );
  if (!r.ranked.fixNow.length) lines.push(T.none);
  lines.push("", T.questionsHeading);
  r.ranked.needsAnswer.forEach((item, i) =>
    lines.push(T.questionRow(i + 1, idOf(item.checkId), titleOf(item.checkId))),
  );
  if (!r.ranked.needsAnswer.length) lines.push(T.none);
  lines.push("", T.worthHeading, T.worthLine(r.ranked.worthALook.length));
  lines.push("", T.missedHeading, T.missedLine, "", T.consent, "");
  return lines.join("\n");
}

export async function feedbackCommand(args: Args): Promise<number> {
  for (const flag of args.flags.keys()) {
    process.stderr.write(T.unknownFlag(stripControl(flag)) + "\n");
    return 2;
  }
  if (args.positionals.length > 1) {
    process.stderr.write(T.extraFolder + "\n");
    return 2;
  }
  try {
    const r = await scan(args.positionals[0] ?? ".", { online: false });
    process.stdout.write(feedbackSheet(r));
    return 0;
  } catch (e) {
    if (e instanceof ScanError) {
      process.stderr.write(stripControl(e.message) + "\n");
      return 2;
    }
    throw e;
  }
}
