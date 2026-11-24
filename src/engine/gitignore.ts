/**
 * A small, dependency-free .gitignore matcher. Matching is dynamic programming over the pattern
 * and the path (time bounded by their lengths), so a crafted .gitignore can't hang the scanner.
 */

export const MAX_GITIGNORE_BYTES = 64_000;
export const MAX_RULES = 2_000;
const MAX_PATTERN = 512;

type Token =
  | { kind: "lit"; ch: string }
  | { kind: "any" }
  | { kind: "star" }
  | { kind: "globstar" }
  | { kind: "class"; set: string; negate: boolean };

export type Rule = { negate: boolean; dirOnly: boolean; anchored: boolean; tokens: Token[] };

function tokenize(glob: string): Token[] {
  const out: Token[] = [];
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i] ?? "";
    if (ch === "*") {
      let j = i;
      while (glob[j + 1] === "*") j++;
      const atStart = i === 0 || glob[i - 1] === "/";
      const atEnd = j === glob.length - 1 || glob[j + 1] === "/";
      if (j > i && atStart && atEnd) {
        out.push({ kind: "globstar" });
        if (glob[j + 1] === "/") j++;
      } else if (out[out.length - 1]?.kind !== "star") {
        out.push({ kind: "star" });
      }
      i = j;
    } else if (ch === "?") {
      out.push({ kind: "any" });
    } else if (ch === "[") {
      const end = glob.indexOf("]", i + 2);
      if (end === -1) out.push({ kind: "lit", ch });
      else {
        const body = glob.slice(i + 1, end);
        out.push({
          kind: "class",
          negate: body.startsWith("!") || body.startsWith("^"),
          set: body.replace(/^[!^]/, ""),
        });
        i = end;
      }
    } else if (ch === "\\" && i + 1 < glob.length) {
      out.push({ kind: "lit", ch: glob[i + 1] ?? "" });
      i++;
    } else {
      out.push({ kind: "lit", ch });
    }
  }
  return out;
}

function inClass(set: string, ch: string): boolean {
  for (let i = 0; i < set.length; i++) {
    const a = set[i] ?? "";
    if (set[i + 1] === "-" && i + 2 < set.length) {
      const b = set[i + 2] ?? "";
      if (ch >= a && ch <= b) return true;
      i += 2;
    } else if (a === ch) return true;
  }
  return false;
}

/** Whether the tokens match the whole string. Memoised: O(tokens × length). */
function matchTokens(tokens: readonly Token[], s: string): boolean {
  const memo = new Map<number, boolean>();
  const go = (ti: number, si: number): boolean => {
    const key = ti * (s.length + 1) + si;
    const cached = memo.get(key);
    if (cached !== undefined) return cached;
    let result: boolean;
    const t = tokens[ti];
    if (!t) result = si === s.length;
    else if (t.kind === "globstar") {
      // Zero or more whole path segments.
      result = go(ti + 1, si);
      for (let k = si; !result && k < s.length; k++) if (s[k] === "/") result = go(ti + 1, k + 1);
      if (!result && ti === tokens.length - 1) result = true;
    } else if (t.kind === "star") {
      result = go(ti + 1, si);
      for (let k = si; !result && k < s.length && s[k] !== "/"; k++) result = go(ti + 1, k + 1);
    } else if (si >= s.length) result = false;
    else {
      const ch = s[si] ?? "";
      const ok =
        t.kind === "lit"
          ? t.ch === ch
          : t.kind === "any"
            ? ch !== "/"
            : ch !== "/" && inClass(t.set, ch) !== t.negate;
      result = ok && go(ti + 1, si + 1);
    }
    memo.set(key, result);
    return result;
  };
  return go(0, 0);
}

export function parseGitignore(text: string): Rule[] {
  const rules: Rule[] = [];
  for (const raw of text.slice(0, MAX_GITIGNORE_BYTES).split(/\r?\n/)) {
    if (rules.length >= MAX_RULES) break;
    let line = raw.replace(/(?<!\\)\s+$/, "");
    if (!line || line.startsWith("#") || line.length > MAX_PATTERN) continue;
    const negate = line.startsWith("!");
    if (negate) line = line.slice(1);
    const dirOnly = line.endsWith("/");
    if (dirOnly) line = line.slice(0, -1);
    const anchored = line.startsWith("/") || line.includes("/");
    if (line.startsWith("/")) line = line.slice(1);
    if (!line) continue;
    rules.push({ negate, dirOnly, anchored, tokens: tokenize(line) });
  }
  return rules;
}

function ruleMatches(rule: Rule, relPath: string, isDir: boolean): boolean {
  if (rule.dirOnly && !isDir) return false;
  if (rule.anchored) return matchTokens(rule.tokens, relPath);
  const base = relPath.slice(relPath.lastIndexOf("/") + 1);
  return matchTokens(rule.tokens, base);
}

/**
 * The last matching rule decides: true = ignored, false = re-included, null = no rule matched.
 * `relPath` is relative to the .gitignore's folder (posix).
 */
export function decide(rules: readonly Rule[], relPath: string, isDir: boolean): boolean | null {
  let verdict: boolean | null = null;
  for (const rule of rules) if (ruleMatches(rule, relPath, isDir)) verdict = !rule.negate;
  return verdict;
}

/** Convenience for a single .gitignore. */
export function isIgnored(rules: readonly Rule[], relPath: string, isDir: boolean): boolean {
  return decide(rules, relPath, isDir) === true;
}
