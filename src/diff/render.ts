/** Renders a consequence diff for people (terminal) and tools (`--json`). */
import type { Change } from "./compare.js";

export const CLOSING = "Nothing else changed about who can see or do what.";
export const DIFF_LIMITS = [
  "This covers what Himaya can model: database rules in migrations, and the code patterns its detectors know.",
  "Changes made in the database dashboard, or access logic Himaya doesn't recognise, don't appear.",
  '"Nothing else changed" means nothing else Himaya can see changed.',
];

const MARK: Record<Change["kind"], string> = {
  wider: "🔓",
  narrower: "🔒",
  "broken-promise": "⚠️",
  "promise-kept": "🔒",
  "promise-unchecked": "⚠️",
};

const ORDER: Change["kind"][] = [
  "broken-promise",
  "promise-unchecked",
  "wider",
  "narrower",
  "promise-kept",
];
export const CLOSING_PARTIAL =
  "Nothing else changed that Himaya could check; the lines marked ? weren't checked.";

export function diffToText(changes: readonly Change[], unknown: readonly string[] = []): string {
  const sorted = [...changes].sort(
    (a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || a.key.localeCompare(b.key),
  );
  const lines = sorted.map((c) => `${MARK[c.kind]} ${c.sentence}`);
  for (const u of unknown) lines.push(`? ${u}`);
  lines.push(unknown.length ? CLOSING_PARTIAL : CLOSING);
  return lines.join("\n") + "\n";
}

export function diffToJson(changes: readonly Change[], unknown: readonly string[] = []): string {
  // Sentences name the project's tables, routes and files: excerpts, so marked untrusted.
  return JSON.stringify(
    {
      changes: changes.map((c) => ({ ...c, sentence: { untrusted: true, text: c.sentence } })),
      couldNotCheck: unknown.map((u) => ({ untrusted: true, text: u })),
      closing: unknown.length ? CLOSING_PARTIAL : CLOSING,
      limits: DIFF_LIMITS,
    },
    null,
    2,
  );
}
