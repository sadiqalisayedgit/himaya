/** Splits SQL into statements, respecting quotes, dollar quotes and comments. */

export type SqlStatement = { text: string; line: number };

export function splitSql(sql: string): SqlStatement[] {
  const out: SqlStatement[] = [];
  let start = 0;
  let line = 1;
  let startLine = 1;
  let i = 0;
  const push = (end: number) => {
    let text = sql.slice(start, end);
    let lineAt = startLine;
    // Leading whitespace and comments belong to no statement: skip them when counting lines.
    for (;;) {
      const lead = /^(\s+|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)/.exec(text);
      if (!lead || lead[0] === "") break;
      lineAt += lead[0].match(/\n/g)?.length ?? 0;
      text = text.slice(lead[0].length);
    }
    const trimmed = text.trim();
    if (trimmed) out.push({ text: trimmed, line: lineAt });
  };
  while (i < sql.length) {
    const ch = sql[i] ?? "";
    const next = sql[i + 1] ?? "";
    if (ch === "\n") line++;
    if (ch === "-" && next === "-") {
      while (i < sql.length && sql[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < sql.length && !(sql[i] === "*" && sql[i + 1] === "/")) {
        if (sql[i] === "\n") line++;
        i++;
      }
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      // E'...' strings allow backslash escapes such as \'.
      const escapes =
        ch === "'" && /[eE]/.test(sql[i - 1] ?? "") && !/[A-Za-z0-9_]/.test(sql[i - 2] ?? "");
      i++;
      while (i < sql.length) {
        if (sql[i] === "\n") line++;
        if (escapes && sql[i] === "\\") {
          i += 2;
          continue;
        }
        if (sql[i] === ch) {
          if (sql[i + 1] === ch) i += 2;
          else break;
        } else i++;
      }
      i++;
      continue;
    }
    if (ch === "$") {
      const tag = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i, i + 80))?.[0];
      if (tag) {
        const end = sql.indexOf(tag, i + tag.length);
        const stop = end === -1 ? sql.length : end + tag.length;
        line += sql.slice(i, stop).match(/\n/g)?.length ?? 0;
        i = stop;
        continue;
      }
    }
    if (ch === ";") {
      push(i);
      start = i + 1;
      startLine = line;
      i++;
      continue;
    }
    i++;
  }
  push(sql.length);
  return out;
}
