/**
 * Package-name rules shared by DEPS-04 and Guard (docs/CHECKS.md: DEPS-04, offline rules 1 and 2):
 * the shipped known-bad list, and lookalikes of the shipped popular-packages list. Deliberately
 * narrow, because Guard blocks on it: one edit away (for names of five or more characters), hyphens
 * or dots moved, a `-js`/`-node` suffix, or a fake scope. Data only; nothing is fetched.
 */
import { KNOWN_BAD, POPULAR } from "../data/index.js";

const popularNames = new Set(POPULAR.map((p) => p.name));

/** The package name from an install spec: `name`, `name@1.2.3`, `@scope/name@^1`. */
export function packageName(spec: string): string | null {
  const s = spec.trim();
  const m = /^(@[a-z0-9][\w.-]*\/[a-z0-9][\w.-]*|[a-z0-9][\w.-]*)(?:@.*)?$/i.exec(s);
  return m?.[1]?.toLowerCase() ?? null;
}

export function knownBad(name: string): { reason: string } | null {
  const hit = KNOWN_BAD.find((k) => k.name === name.toLowerCase());
  return hit ? { reason: hit.reason } : null;
}

/** Edit distance with adjacent swaps counted as one edit (optimal string alignment). */
function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      const row = d[i] ?? [];
      const prev = d[i - 1] ?? [];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min((prev[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        v = Math.min(v, (d[i - 2]?.[j - 2] ?? 0) + 1);
      row[j] = v;
    }
  return d[a.length]?.[b.length] ?? max + 1;
}

const squash = (n: string) => n.replace(/[-._]/g, "");
const scopeOf = (n: string) => (n.startsWith("@") ? n.slice(1, n.indexOf("/")) : null);
const bareOf = (n: string) => (n.startsWith("@") ? n.slice(n.indexOf("/") + 1) : n);

/** The popular package this name imitates, or null. Popular names never count as lookalikes. */
export function lookalikeOf(name: string): string | null {
  const n = name.toLowerCase();
  if (popularNames.has(n)) return null;
  for (const real of popularNames) {
    if (squash(n) === squash(real)) return real;
    if (n.length >= 5 && real.length >= 5 && distance(n, real, 1) === 1) return real;
    if (/(-js|-node|\.js|js)$/.test(n) && n.replace(/(-js|-node|\.js|js)$/, "") === real)
      return real;
    // A fake scope: "@supabase-js/client" for @supabase/*, "@nextjs/core" for next.
    const scope = scopeOf(n);
    if (scope) {
      const plain = scope.replace(/(-js|js)$/, "");
      const realScope = scopeOf(real);
      if (scope !== realScope && (plain === realScope || plain === real)) return real;
    }
    if (!scopeOf(n) && scopeOf(real) && bareOf(real) !== n && squash(n) === squash(bareOf(real)))
      return real;
  }
  return null;
}
