/** A small, dependency-free .gitignore matcher covering the patterns real projects use. */

type Rule = { negate: boolean; dirOnly: boolean; regex: RegExp };

function escapeRegex(ch: string): string {
  return /[.+^${}()|[\]\\]/.test(ch) ? `\\${ch}` : ch;
}

function globToRegex(glob: string): string {
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i] ?? "";
    if (ch === "*") {
      if (glob[i + 1] === "*") {
        const slashAfter = glob[i + 2] === "/";
        out += slashAfter ? "(?:.*/)?" : ".*";
        i += slashAfter ? 2 : 1;
      } else {
        out += "[^/]*";
      }
    } else if (ch === "?") {
      out += "[^/]";
    } else if (ch === "[") {
      const end = glob.indexOf("]", i + 1);
      if (end === -1) out += "\\[";
      else {
        out += `[${glob.slice(i + 1, end).replace(/^!/, "^")}]`;
        i = end;
      }
    } else {
      out += escapeRegex(ch);
    }
  }
  return out;
}

export function parseGitignore(text: string): Rule[] {
  const rules: Rule[] = [];
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.replace(/\s+$/, "");
    if (!line || line.startsWith("#")) continue;
    const negate = line.startsWith("!");
    if (negate) line = line.slice(1);
    if (line.startsWith("\\")) line = line.slice(1);
    const dirOnly = line.endsWith("/");
    if (dirOnly) line = line.slice(0, -1);
    const anchored = line.startsWith("/") || line.includes("/");
    if (line.startsWith("/")) line = line.slice(1);
    const body = globToRegex(line);
    const regex = new RegExp(anchored ? `^${body}(?:/.*)?$` : `(?:^|/)${body}(?:/.*)?$`);
    rules.push({ negate, dirOnly, regex });
  }
  return rules;
}

/**
 * Returns true when `relPath` (relative to the .gitignore's folder, posix) is ignored.
 * `isDir` tells whether the path itself is a directory.
 */
export function isIgnored(rules: readonly Rule[], relPath: string, isDir: boolean): boolean {
  let ignored = false;
  for (const rule of rules) {
    if (rule.dirOnly && !isDir) {
      // A dir-only rule still ignores files inside a matching directory.
      const parts = relPath.split("/");
      let inside = false;
      for (let i = 1; i < parts.length; i++) {
        if (rule.regex.test(parts.slice(0, i).join("/"))) inside = true;
      }
      if (!inside) continue;
    } else if (!rule.regex.test(relPath)) {
      continue;
    }
    ignored = !rule.negate;
  }
  return ignored;
}
