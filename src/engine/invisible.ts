/**
 * Invisible and look-alike control characters (AGENT-05 rule 1). Pure functions, shared by the
 * AGENT-05 check, Guard and this repository's own self-test.
 */

export type InvisibleKind =
  | "tag-character"
  | "bidi-control"
  | "zero-width-space"
  | "word-joiner"
  | "byte-order-mark"
  | "variation-selector-run"
  | "stray-joiner";

export type InvisibleHit = { kind: InvisibleKind; codePoint: number; line: number; column: number };

/** Scripts that use zero-width joiners and non-joiners for normal spelling. */
const JOINER_SCRIPTS =
  /[\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Arabic}\p{Script=Syriac}]/u;
const EMOJI = /\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}/u;

function isVariationSelector(cp: number): boolean {
  return (cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0xe0100 && cp <= 0xe01ef);
}

/** Readable escape for a code point, used in reports and pull requests: `\u{E0041}`. */
export function escapeCodePoint(cp: number): string {
  return `\\u{${cp.toString(16).toUpperCase().padStart(4, "0")}}`;
}

export function findInvisible(text: string): InvisibleHit[] {
  const chars = Array.from(text);
  const hits: InvisibleHit[] = [];
  let line = 1;
  let column = 1;
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i] ?? "";
    const cp = ch.codePointAt(0) ?? 0;
    const push = (kind: InvisibleKind) => hits.push({ kind, codePoint: cp, line, column });

    if (cp >= 0xe0000 && cp <= 0xe007f) push("tag-character");
    else if ((cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2066 && cp <= 0x2069)) push("bidi-control");
    else if (cp === 0x200b) push("zero-width-space");
    else if (cp === 0x2060) push("word-joiner");
    else if (cp === 0xfeff && i !== 0) push("byte-order-mark");
    else if (isVariationSelector(cp)) {
      // One selector after a character (as in emoji) is normal; two or more in a row hide data.
      const prevCp = (chars[i - 1] ?? "").codePointAt(0) ?? 0;
      if (isVariationSelector(prevCp)) push("variation-selector-run");
    } else if (cp === 0x200c || cp === 0x200d) {
      const prev = chars[i - 1] ?? "";
      const next = chars[i + 1] ?? "";
      const inScript = JOINER_SCRIPTS.test(prev) && JOINER_SCRIPTS.test(next);
      const inEmoji =
        cp === 0x200d && (EMOJI.test(prev) || /[\u{FE0F}]/u.test(prev)) && EMOJI.test(next);
      if (!inScript && !inEmoji) push("stray-joiner");
    }

    if (ch === "\n") {
      line += 1;
      column = 1;
    } else {
      column += 1;
    }
  }
  return hits;
}

/** Files AI tools read as instructions (CHECKS.md AGENT-05 rule 1). */
export const INSTRUCTION_FILE =
  /(^|\/)(AGENTS\.md|CLAUDE\.md|GEMINI\.md|SKILL\.md|\.cursorrules|\.windsurfrules)$|^\.cursor\/rules\/|^\.github\/copilot-instructions\.md$|^\.github\/instructions\/|^\.windsurf\/|^\.gemini\/|^\.claude\/(skills|commands|agents)\//;

const RTL = /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}]/u;

/** Bidirectional marks in balanced pairs on a line of right-to-left text are normal writing. */
export function normalBidi(text: string, hits: readonly InvisibleHit[]): Set<InvisibleHit> {
  const ok = new Set<InvisibleHit>();
  const lines = text.split("\n");
  const byLine = new Map<number, InvisibleHit[]>();
  for (const h of hits)
    if (h.kind === "bidi-control") byLine.set(h.line, [...(byLine.get(h.line) ?? []), h]);
  for (const [n, hs] of byLine) {
    if (!RTL.test(lines[n - 1] ?? "")) continue;
    let depth = 0;
    let balanced = true;
    for (const h of hs) {
      // Overrides (U+202D, U+202E) reorder the text itself (the "Trojan Source" trick): never normal.
      if (h.codePoint === 0x202d || h.codePoint === 0x202e) balanced = false;
      const opens =
        h.codePoint === 0x202a ||
        h.codePoint === 0x202b ||
        (h.codePoint >= 0x2066 && h.codePoint <= 0x2068);
      depth += opens ? 1 : -1;
      if (depth < 0) balanced = false;
    }
    if (balanced && depth === 0) for (const h of hs) ok.add(h);
  }
  return ok;
}
