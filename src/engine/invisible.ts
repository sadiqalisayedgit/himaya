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

/** Files with C-style block comments, where a zero-width space inside a comment end keeps it open. */
// Languages whose block comments nest (Rust, Swift, Kotlin, SQL) are left out: there the first
// comment end may close only an inner comment.
const C_STYLE = /\.(m?[jt]sx?|c[jt]s|java|go|cs|php|c|h|cc|cpp|hpp|scss|css)$/i;
const MARKDOWN = /\.(md|mdx|markdown)$/i;
const ODD_LINE_BREAK = /\r(?!\n)|[\u2028\u2029\u0085\v\f]/;
/** What text kept inside a comment may contain: words, spaces and prose punctuation, no brackets. */
const COMMENT_TEXT = /^[\p{L}\p{N} \t\r.,:'"`/*!?#@%&|<>~^[\]\-_\u2013\u2014]*$/u;
/** Words that start a statement in C-style languages (`_` is a word character, so `require_once` is listed). */
const STATEMENT_WORD =
  /\b(return|throw|await|delete|yield|break|continue|import|export|require|require_once|include|include_once|use|using|print|assert|lock|unsafe|new|if|else|for|while|do|switch|case|var|let|const|function|class|async|void|typeof|goto|true|false|null|undefined|this|super|echo|exit|die|panic|defer|go)\b/;
/** More escapes than this in one file stays a finding: their places could carry data. */
export const MAX_ESCAPES = 4;

/**
 * Zero-width spaces used as an escape, the way authors stop a markdown code fence or a comment from
 * ending early. A lone U+200B carries no text. Excused only when:
 * - both neighbours are printable ASCII (or the line ends), so no other invisible or look-alike
 *   character rides along with it;
 * - fence: in a markdown file, inside or right next to a run of three or more backticks;
 * - comment: in a code file whose block comments don't nest, between `*` and `/`, and the text the
 *   escape keeps inside the comment, up to the real comment end, is words, spaces and prose
 *   punctuation only (no brackets, `;`, `=` or `+`). If the real end is on the same line, that text
 *   also has no statement word, `--` or backtick; otherwise the escape's line and every later line
 *   up to the real end start with `*` (a doc-comment block). (An escaped comment end in front of live
 *   code would turn that code into a comment while it still looks live.)
 * - the file has no other kind of line break (lone carriage return, U+2028, U+2029, U+0085, vertical
 *   tab, form feed);
 * - at most MAX_ESCAPES in the file, and every hidden character in it is one of them (the caller).
 * (Precision, Dec 2026: seen in 2 apps, a markdown template and a code comment.)
 */
export function delimiterEscapes(
  path: string,
  text: string,
  hits: readonly InvisibleHit[],
): Set<InvisibleHit> {
  const ok = new Set<InvisibleHit>();
  const markdown = MARKDOWN.test(path);
  const cStyle = C_STYLE.test(path);
  if (!markdown && !cStyle) return ok;
  // Other line breaks (a lone carriage return, U+2028, U+2029, U+0085, vertical tab, form feed)
  // show as new lines in some editors but not in this line count: excuse nothing in such a file.
  if (ODD_LINE_BREAK.test(text)) return ok;
  const lines = text.split("\n");
  const printable = (c: string) => c === "" || c === "\r" || /^[\x20-\x7e]$/.test(c);
  for (const h of hits) {
    if (h.codePoint !== 0x200b) continue;
    const chars = Array.from(lines[h.line - 1] ?? "");
    const at = h.column - 1;
    if (chars[at] !== "\u200b") continue;
    const prev = chars[at - 1] ?? "";
    const next = chars[at + 1] ?? "";
    if (!printable(prev) || !printable(next)) continue;
    if (markdown) {
      let ticks = 0;
      for (let i = at - 1; chars[i] === "`"; i--) ticks++;
      for (let i = at + 1; chars[i] === "`"; i++) ticks++;
      if (ticks >= 3 && (prev === "`" || next === "`")) ok.add(h);
      continue;
    }
    if (prev !== "*" || next !== "/") continue;
    // What the escape keeps inside the comment, up to the real comment end.
    const rest = [chars.slice(at + 2).join(""), ...lines.slice(h.line)].join("\n");
    const end = rest.indexOf("*/");
    if (end === -1) continue;
    const kept = rest.slice(0, end).split("\n");
    if (!kept.every((l) => COMMENT_TEXT.test(l))) continue;
    // On the escape's own line, an annotation or attribute (`@DenyAll`, `[Authorize]`, `#[...]`)
    // would look live while commented out.
    if (/[@#[\]]/.test(kept[0] ?? "")) continue;
    if (kept.length === 1) {
      // One-line comment: the kept text sits where a reader expects live code, so it must read as
      // words only: no word that starts a statement, no `--`, no backtick (a tagged template is a
      // call).
      const one = kept[0] ?? "";
      if (STATEMENT_WORD.test(one) || one.includes("--") || one.includes("`")) continue;
      ok.add(h);
      continue;
    }
    // Inside a block comment: the escape's own line is a `*` continuation line, and every later
    // line up to the real comment end starts with `*` (the last piece may be blank indentation).
    if (!/^\s*\*/.test(lines[h.line - 1] ?? "")) continue;
    const later = kept.slice(1);
    if (later.some((l, i) => !/^\s*\*/.test(l) && !(i === later.length - 1 && !l.trim()))) continue;
    ok.add(h);
  }
  return ok;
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
