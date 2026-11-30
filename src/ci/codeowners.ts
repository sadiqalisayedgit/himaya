/**
 * Reading `CODEOWNERS` the way GitHub does, for `himaya ci`: the last matching line wins, and only
 * people named `@user` count (teams and e-mail addresses can't be resolved without the network).
 * Always read from the base commit, so a pull request can't name its own author as an owner.
 */
export const CODEOWNERS_PATHS = [".github/CODEOWNERS", "CODEOWNERS", "docs/CODEOWNERS"] as const;

export type OwnerRule = { pattern: string; re: RegExp; owners: string[] };

const USER = /^@([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))$/;

/** A GitHub user name as `init --ci` accepts it (letters, digits and single hyphens). */
export function isGithubUser(name: string): boolean {
  return /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/.test(name);
}

/** A CODEOWNERS pattern (gitignore-style) as a regular expression over repository paths. */
export function patternRegex(pattern: string): RegExp {
  let p = pattern;
  const anchored = p.startsWith("/") || p.slice(0, -1).includes("/");
  p = p.replace(/^\//, "");
  const dirOnly = p.endsWith("/");
  p = p.replace(/\/$/, "");
  let re = "";
  for (let i = 0; i < p.length; i++) {
    const c = p[i] ?? "";
    if (c === "*" && p[i + 1] === "*") {
      const slash = p[i + 2] === "/";
      re += slash ? "(?:.*/)?" : ".*";
      i += slash ? 2 : 1;
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  const lead = anchored ? "^" : "^(?:.*/)?";
  // GitHub: "docs/*" matches files directly in docs/, not deeper; a plain name also covers a folder.
  const last = p.split("/").pop() ?? "";
  const tail = dirOnly ? "/.*" : /\*/.test(last) && !last.includes("**") ? "" : "(?:/.*)?";
  return new RegExp(`${lead}${re}${tail}$`);
}

export function parseCodeowners(text: string): OwnerRule[] {
  const rules: OwnerRule[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/(^|\s)#.*$/, "").trim();
    if (!line) continue;
    const [pattern, ...owners] = line.split(/\s+/);
    if (!pattern || pattern.startsWith("!")) continue;
    rules.push({ pattern, re: patternRegex(pattern), owners });
  }
  return rules;
}

/** The users (lower-case, without @) who own `path`: the last matching line's `@user` entries. */
export function ownersOf(rules: readonly OwnerRule[], path: string): string[] {
  let hit: OwnerRule | null = null;
  for (const r of rules) if (r.re.test(path)) hit = r;
  return (hit?.owners ?? [])
    .map((o) => USER.exec(o)?.[1]?.toLowerCase())
    .filter((o): o is string => o !== undefined);
}
