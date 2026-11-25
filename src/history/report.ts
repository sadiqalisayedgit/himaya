/**
 * The time machine's words (docs/ARCHITECTURE.md: Exposure time machine): "could have", never
 * "did"; commit dates are not deploy dates; no author names unless asked; not legal advice.
 */
import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { Commit, HistoryResult, Window } from "./replay.js";
import { stripControl } from "../engine/text.js";

const date = (c: Commit) => new Date(c.time * 1000).toISOString().slice(0, 10);
const short = (c: Commit) => c.sha.slice(0, 7);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
/** Commit messages are project text: one line, no control characters, quoted. */
const msg = (c: Commit) => `"${stripControl(c.subject).slice(0, 80)}"`;

function when(c: Commit | null, w: Window, authors: boolean): string {
  if (!c) return `before ${date(w.rangeStart)} (the start of the history Himaya read)`;
  return `${date(c)} (commit ${short(c)} ${msg(c)}${authors && c.author ? ` by ${c.author}` : ""})`;
}

function windowLines(w: Window, authors: boolean): string[] {
  const lines = [`- ${w.problem.title}`];
  lines.push(
    w.end
      ? `  Possible from ${when(w.start, w, authors)} until ${when(w.end, w, authors)}: ${plural(w.days, "day")}.`
      : `  Possible since ${when(w.start, w, authors)}, still open: ${w.start ? "" : "at least "}${plural(w.days, "day")} so far.`,
  );
  if (w.data.length)
    lines.push(`  Data involved: ${w.data.join(", ")} (listed as sensitive in himaya.md).`);
  if (w.breaksPromises.length)
    lines.push(`  This breaks your promise ${w.breaksPromises.join(", ")}.`);
  return lines;
}

export function historyToText(r: HistoryResult, opts: { authors?: boolean } = {}): string {
  const authors = opts.authors ?? false;
  const out: string[] = [
    `Himaya history: ${plural(r.commitsInRange, "commit")} since ${date(r.rangeStart)}, ${r.relevantCommits} of them changed files Himaya checks, ${r.evaluated} replayed.`,
    "",
  ];
  if (r.open.length) {
    out.push("STILL OPEN");
    for (const w of r.open) out.push(...windowLines(w, authors));
    out.push("");
  }
  if (r.closed.length) {
    out.push("OPEN IN THE PAST, CLOSED NOW");
    for (const w of r.closed) out.push(...windowLines(w, authors));
    out.push("");
  }
  if (r.secrets.length) {
    out.push("SECRETS STILL IN YOUR GIT HISTORY");
    for (const s of r.secrets)
      out.push(
        `- ${s.label.replace(/^./, (x) => x.toUpperCase())} (${s.masked}) was committed ${s.committed ? `on ${date(s.committed)}` : `before ${date(r.rangeStart)}`} in ${s.path} and removed on ${date(s.removed)}. It's still in your git history: rotate it.`,
      );
    out.push("");
  }
  if (!r.open.length && !r.closed.length && !r.secrets.length)
    out.push("Nothing Himaya checks was open in this history.", "");
  out.push("LIMITS");
  for (const l of r.limits) out.push(`- ${l}`);
  return out.join("\n") + "\n";
}

export function historyToJson(r: HistoryResult, opts: { authors?: boolean } = {}): string {
  const c = (x: Commit | null) =>
    x && {
      sha: x.sha,
      date: date(x),
      message: { untrusted: true, text: msg(x) },
      ...(opts.authors ? { author: { untrusted: true, text: x.author } } : {}),
    };
  const w = (x: Window) => ({
    problem: x.problem,
    start: c(x.start),
    end: c(x.end),
    days: x.days,
    data: x.data,
    breaksPromises: x.breaksPromises,
  });
  return JSON.stringify(
    {
      commitsInRange: r.commitsInRange,
      relevantCommits: r.relevantCommits,
      evaluated: r.evaluated,
      rangeStart: c(r.rangeStart),
      open: r.open.map(w),
      closed: r.closed.map(w),
      secrets: r.secrets.map((s) => ({
        label: s.label,
        masked: s.masked,
        path: s.path,
        committed: c(s.committed),
        removed: c(s.removed),
      })),
      limits: r.limits,
    },
    null,
    2,
  );
}

export const REPORTS_DIR = ".himaya/reports";

export class ReportRefused extends Error {}

/** No part of `rel` under `root` may be a link (a hostile repo could point it anywhere). */
function noLinks(root: string, rel: string): boolean {
  let at = root;
  for (const part of rel.split("/")) {
    at = join(at, part);
    try {
      if (lstatSync(at).isSymbolicLink()) return false;
    } catch {
      return true;
    }
  }
  return true;
}

/**
 * Makes sure exposure reports are never committed (they describe weaknesses). Returns whether
 * `.gitignore` now holds the line; a linked `.gitignore` is never written through.
 */
export function ensureReportsIgnored(root: string): boolean {
  const path = join(root, ".gitignore");
  if (!noLinks(root, ".gitignore")) return false;
  const text = existsSync(path) ? readFileSync(path, "utf8") : "";
  if (/^\/?\.himaya\/reports\/?$/m.test(text)) return true;
  appendFileSync(
    path,
    `${text && !text.endsWith("\n") ? "\n" : ""}# Himaya exposure reports describe weaknesses: never commit them.\n.himaya/reports/\n`,
  );
  return true;
}

/** Writes `.himaya/reports/exposure-<date>.md` and returns its path. */
export function writeExposureReport(
  root: string,
  r: HistoryResult,
  opts: { authors?: boolean; now?: Date } = {},
): string {
  if (!ensureReportsIgnored(root))
    throw new ReportRefused(
      "Himaya couldn't add .himaya/reports/ to .gitignore, so it didn't write the report (it describes weaknesses and must never be committed).",
    );
  const day = (opts.now ?? new Date()).toISOString().slice(0, 10);
  const rel = `${REPORTS_DIR}/exposure-${day}.md`;
  if (!noLinks(root, rel))
    throw new ReportRefused(`${rel} goes through a link, so Himaya won't write it.`);
  const dir = join(root, REPORTS_DIR);
  mkdirSync(dir, { recursive: true });
  const path = join(root, rel);
  const body = [
    `# Exposure report (${day})`,
    "",
    "This report shows when parts of your app **could have been** read or changed by the wrong people, based on your git history. It does not show that anyone **did**: only your database and hosting logs can tell that.",
    "",
    "## Timeline",
    "",
    "```",
    historyToText(r, opts).trimEnd(),
    "```",
    "",
    "## What this means",
    "",
    "- Commit date is not deploy date: a change was live only after you deployed it. Check deploy dates in your hosting dashboard.",
    "- Could have been, not did: Himaya shows what was possible, never who looked. Only logs show actual access.",
    "",
    "## Next steps",
    "",
    "1. Fix what is still open first (`npx himaya scan`), and rotate any secret listed above.",
    "2. Check your database provider's API logs and your hosting logs for unusual access in these windows, while they are still kept.",
    "3. Consider your legal duties. For example, the EU's GDPR expects regulators to be told within 72 hours of becoming aware of a personal-data breach, and India's DPDP Act also has breach-notification duties. This is not legal advice: talk to a lawyer.",
    "",
  ].join("\n");
  writeFileSync(path, body);
  return path;
}
