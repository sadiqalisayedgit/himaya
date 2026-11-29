/**
 * npm version ranges, enough for advisory and shield data (DEPS-02): comparators (`<`, `<=`, `>`,
 * `>=`, `=`), `||`, hyphen ranges, `^`, `~`, `x`/`*` wildcards. No dependency, no network.
 * Anything it can't read never matches, so an unreadable range never produces a finding.
 */

type V = [number, number, number, boolean];

/** A plain version ("1.2.3", "v1.2.3", "1.2.3-beta.1"); the last flag marks a prerelease. */
export function parseVersion(text: string): V | null {
  const m = /^\s*=?v?(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?\s*$/.exec(text);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] !== undefined];
}

function cmp(a: V, b: V): number {
  for (let i = 0; i < 3; i++) {
    const d = (a[i] as number) - (b[i] as number);
    if (d) return d;
  }
  // A prerelease sorts before its release.
  return a[3] === b[3] ? 0 : a[3] ? -1 : 1;
}

/** A partial version ("1", "1.2", "1.x", "*") as [major, minor, patch] with null for wildcards. */
type Partial3 = [number | null, number | null, number | null];

function partial(text: string): Partial3 | null {
  const t = text.replace(/^v/, "");
  if (t === "*" || t === "x" || t === "X" || t === "") return [null, null, null];
  const m = /^(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(-[0-9A-Za-z.-]+)?$/.exec(t);
  if (!m) return null;
  const n = (p: string | undefined) => (p === undefined || /[xX*]/.test(p) ? null : Number(p));
  return [n(m[1]), n(m[2]), n(m[3])];
}

type Test = (v: V) => boolean;

function comparator(op: string, text: string): Test | null {
  const p = partial(text);
  if (!p) return null;
  const [a, b, c] = p;
  const lo: V = [a ?? 0, b ?? 0, c ?? 0, false];
  // The first version past a partial: "<=1.2" means "<1.3.0".
  const next = (): V | null =>
    a === null ? null : b === null ? [a + 1, 0, 0, true] : c === null ? [a, b + 1, 0, true] : null;
  const exact = c !== null && b !== null && a !== null;
  switch (op) {
    case "<":
      return a === null ? () => false : (v) => cmp(v, [lo[0], lo[1], lo[2], true]) < 0;
    case ">=":
      return (v) => cmp(v, [lo[0], lo[1], lo[2], true]) >= 0;
    case ">": {
      const n = exact ? null : next();
      if (a === null) return () => false;
      return n ? (v) => cmp(v, n) >= 0 : (v) => cmp(v, lo) > 0;
    }
    case "<=": {
      const n = exact ? null : next();
      return n ? (v) => cmp(v, n) < 0 : (v) => cmp(v, lo) <= 0;
    }
    case "^": {
      if (a === null) return () => true;
      const hi: V =
        a > 0 || b === null
          ? [a + 1, 0, 0, true]
          : b > 0 || c === null
            ? [0, b + 1, 0, true]
            : [0, 0, (c ?? 0) + 1, true];
      return (v) => cmp(v, lo) >= 0 && cmp(v, hi) < 0;
    }
    case "~": {
      if (a === null) return () => true;
      const hi: V = b === null ? [a + 1, 0, 0, true] : [a, b + 1, 0, true];
      return (v) => cmp(v, lo) >= 0 && cmp(v, hi) < 0;
    }
    default: {
      if (exact) return (v) => cmp(v, lo) === 0;
      const hi = next();
      return hi ? (v) => cmp(v, lo) >= 0 && cmp(v, hi) < 0 : () => true;
    }
  }
}

/** Whether `version` falls in `range`. Unreadable versions or ranges never match. */
export function satisfies(version: string, range: string): boolean {
  const v = parseVersion(version);
  if (!v) return false;
  return range.split("||").some((part) => {
    const t = part.trim();
    const hyphen = /^(\S+)\s+-\s+(\S+)$/.exec(t);
    const tests: (Test | null)[] = hyphen
      ? [comparator(">=", hyphen[1] ?? ""), comparator("<=", hyphen[2] ?? "")]
      : (t.replace(/(<=|>=|<|>|=|\^|~)\s+/g, "$1").match(/\S+/g) ?? ["*"]).map((tok) => {
          const m = /^(<=|>=|<|>|=|\^|~>?)?(.*)$/.exec(tok);
          return comparator((m?.[1] ?? "").replace("~>", "~"), m?.[2] ?? "");
        });
    return tests.every((x) => x !== null) && tests.every((x) => x?.(v) ?? false);
  });
}

/** The version that leaves the part of `range` holding `version` ("<14.2.10" → 14.2.10), if it names one. */
export function fixedFor(version: string, range: string): string | null {
  for (const part of range.split("||"))
    if (satisfies(version, part)) return /<\s*(\d+\.\d+\.\d+)\s*$/.exec(part.trim())?.[1] ?? null;
  return null;
}
