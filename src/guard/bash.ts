/**
 * Guard for `Bash` calls. Reads the command the way a shell splits it (quotes, separators,
 * redirections, here-documents) and blocks only:
 *   - writing to Himaya's own proof files (only when a proof file is what gets written, moved or
 *     removed; reading or running them is fine),
 *   - installing a known-bad or lookalike package,
 *   - SQL given to `psql` that crosses a database red line,
 *   - writing a secret-looking public name into a code or env file with echo, printf or cat.
 * A plain reading, not a full shell: Guard is a seatbelt, not a wall (ARCHITECTURE).
 */
import { relative, resolve, sep } from "node:path";
import {
  isProofFile,
  lureNames,
  newPublicSecrets,
  packageBlock,
  sqlBlocks,
  type Block,
} from "./redlines.js";
import { packageName } from "../engine/package-names.js";
import type { Profile } from "../engine/profile.js";
import { GUARD_COPY } from "../copy/guard.js";

type Simple = { words: string[]; redirects: string[]; heredocs: string[] };

/** Splits a command line into simple commands, keeping quoted text (even across lines) together. */
export function parseCommand(command: string): Simple[] {
  const out: Simple[] = [];
  let cur: Simple = { words: [], redirects: [], heredocs: [] };
  let word = "";
  let inWord = false;
  let pendingRedirect = false;
  const pendingHeredocs: { delim: string }[] = [];
  const endWord = () => {
    if (!inWord) return;
    if (pendingRedirect) {
      cur.redirects.push(word);
      pendingRedirect = false;
    } else cur.words.push(word);
    word = "";
    inWord = false;
  };
  const endCommand = () => {
    endWord();
    if (cur.words.length || cur.redirects.length || cur.heredocs.length) out.push(cur);
    cur = { words: [], redirects: [], heredocs: [] };
  };
  let i = 0;
  while (i < command.length) {
    const ch = command[i] ?? "";
    if (ch === "\\" && i + 1 < command.length) {
      word += command[i + 1];
      inWord = true;
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const end = command.indexOf(ch, i + 1);
      word += command.slice(i + 1, end === -1 ? undefined : end);
      inWord = true;
      i = end === -1 ? command.length : end + 1;
      continue;
    }
    if (ch === "\n") {
      endWord();
      // Here-document bodies follow the line that opened them.
      for (const h of pendingHeredocs.splice(0)) {
        const lines: string[] = [];
        let next = command.indexOf("\n", i + 1);
        let start = i + 1;
        for (;;) {
          const line = command.slice(start, next === -1 ? undefined : next);
          if (line.replace(/^\t+/, "") === h.delim || next === -1) {
            if (line.replace(/^\t+/, "") !== h.delim) lines.push(line);
            i = next === -1 ? command.length : next;
            break;
          }
          lines.push(line);
          start = next + 1;
          next = command.indexOf("\n", start);
        }
        cur.heredocs.push(lines.join("\n"));
      }
      endCommand();
      i++;
      continue;
    }
    if (/\s/.test(ch)) {
      endWord();
      i++;
      continue;
    }
    if (ch === "<" && command[i + 1] === "<") {
      endWord();
      const m = /^<<-?\s*(?:'([^']+)'|"([^"]+)"|([^\s;&|<>]+))/.exec(command.slice(i));
      if (m) {
        pendingHeredocs.push({ delim: m[1] ?? m[2] ?? m[3] ?? "" });
        i += m[0].length;
        continue;
      }
    }
    const op = /^(&&|\|\||;|\||&(?!>))/.exec(command.slice(i));
    if (op) {
      endCommand();
      i += op[0].length;
      continue;
    }
    const redir = /^(\d?>>?|&>>?)(&\d)?/.exec(command.slice(i));
    if (redir) {
      endWord();
      i += redir[0].length;
      if (!redir[2]) pendingRedirect = true;
      continue;
    }
    word += ch;
    inWord = true;
    i++;
  }
  endCommand();
  return out.map((c) => ({ ...c, words: skipPrefix(c.words) }));
}

/** Leading `VAR=value`, `sudo`, `env`, `time`, `command` are not the command itself. */
function skipPrefix(words: string[]): string[] {
  let i = 0;
  while (
    i < words.length &&
    (/^[A-Za-z_]\w*=/.test(words[i] ?? "") ||
      ["sudo", "env", "time", "command", "nohup"].includes(words[i] ?? ""))
  )
    i++;
  return words.slice(i);
}

const INSTALL: Record<string, RegExp> = {
  npm: /^(install|i|in|add|isntall|instal)$/,
  pnpm: /^(add|install|i|dlx)$/,
  yarn: /^(add|dlx)$/,
  bun: /^(add|install|i|x)$/,
};

/** The registry name in an install spec, following `alias@npm:real` to the real name. */
function specName(spec: string): string | null {
  const alias = /@npm:(.+)$/.exec(spec);
  const s = alias?.[1] ?? spec;
  if (/^(\.|\/|~|[a-z+]+:)/i.test(s)) return null; // local paths, URLs, git sources
  return packageName(s);
}

/** Package names a command would install, or download and run. */
export function installedPackages(command: string): string[] {
  const out: string[] = [];
  for (const { words } of parseCommand(command)) {
    const tool = words[0];
    const globalYarn = tool === "yarn" && words[1] === "global";
    const [sub, ...rest] = words.slice(globalYarn ? 2 : 1);
    let specs: string[] = [];
    if (tool && sub && INSTALL[tool]?.test(sub)) specs = rest.filter((w) => !w.startsWith("-"));
    else if (
      tool === "npx" ||
      tool === "pnpx" ||
      tool === "bunx" ||
      (tool === "npm" && sub === "exec") ||
      (tool === "pnpm" && sub === "exec")
    ) {
      // With -p/--package the packages are named there and the first word is a command to run.
      const args = tool === "npm" || tool === "pnpm" ? rest : [sub ?? "", ...rest];
      let named = false;
      for (let i = 0; i < args.length; i++) {
        const a = args[i] ?? "";
        if (a === "-p" || a === "--package") {
          specs.push(args[++i] ?? "");
          named = true;
        } else if (a.startsWith("--package=")) {
          specs.push(a.slice(10));
          named = true;
        } else if (a === "--") continue;
        else if (!a.startsWith("-")) {
          if (!named) specs.push(a);
          break;
        }
      }
    }
    for (const s of specs) {
      const n = specName(s);
      if (n) out.push(n);
    }
  }
  return out;
}

/** Files a simple command writes, moves or removes (a plain reading of common tools). */
function writtenFiles(c: Simple): string[] {
  const [tool = "", ...args] = c.words;
  const operands = args.filter((a) => !a.startsWith("-"));
  const out = c.redirects.filter((r) => r !== "/dev/null");
  if (["rm", "unlink", "truncate", "touch", "tee", "shred", "mv"].includes(tool))
    out.push(...operands);
  if (["cp", "install", "ln", "rsync"].includes(tool) && operands.length >= 2)
    out.push(operands[operands.length - 1] ?? "");
  if ((tool === "sed" || tool === "perl") && args.some((a) => /^(-i|--in-place|-[a-z]*i)/.test(a)))
    out.push(...operands);
  if (tool === "dd") out.push(...args.filter((a) => a.startsWith("of=")).map((a) => a.slice(3)));
  if (tool === "git" && ["checkout", "restore", "rm", "mv"].includes(args[0] ?? ""))
    out.push(...operands.slice(1));
  return out;
}

const CODE_OR_ENV = /(\.(tsx?|jsx?|mjs|cjs|vue|svelte|astro)$|(^|\/)\.env(\.[\w.-]+)?$)/;

export function bashBlocks(command: string, root: string, profile: Profile): Block[] {
  const out: Block[] = [];
  const rel = (p: string) => {
    const r = relative(root, resolve(root, p));
    return r.split(sep).join("/");
  };
  for (const c of parseCommand(command)) {
    const tool = c.words[0] ?? "";
    const written = writtenFiles(c).map(rel);
    const proof = written.find(isProofFile);
    if (proof) out.push({ rule: "PROOF", message: GUARD_COPY.proofFile(proof) });
    // A shell write to himaya.md can't be read for new guard_ignore entries: use the editor, where
    // Guard sees the change (the GUARD red line, which never switches off).
    if (written.some((p) => p.toLowerCase() === "himaya.md"))
      out.push({ rule: "GUARD", message: GUARD_COPY.profileByShell });

    // SQL given to psql: -c arguments, -f is a file (Write/Edit covers files), here-documents.
    if (tool === "psql") {
      const sql: string[] = [];
      c.words.forEach((w, i) => {
        if ((w === "-c" || w === "--command") && c.words[i + 1]) sql.push(c.words[i + 1] ?? "");
        else if (w.startsWith("--command=")) sql.push(w.slice(10));
      });
      sql.push(...c.heredocs);
      const stmts = sql
        .join(";\n")
        .split(";")
        .map((s) =>
          s
            .replace(/--[^\n]*/g, " ")
            .replace(/\s+/g, " ")
            .trim(),
        )
        .filter(Boolean);
      out.push(...sqlBlocks(stmts, profile));
    }

    // A secret-looking public name written into a code or env file.
    if (["echo", "printf", "cat"].includes(tool) && c.redirects.some((r) => CODE_OR_ENV.test(r))) {
      const text = [...c.words.slice(1), ...c.heredocs].join("\n");
      for (const name of newPublicSecrets(null, text, lureNames(root)))
        out.push({ rule: "SEC-01", message: GUARD_COPY.publicSecret(name) });
    }
  }
  for (const p of installedPackages(command)) {
    const b = packageBlock(p, profile);
    if (b) out.push(b);
  }
  return out;
}
