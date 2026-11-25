/**
 * Guard for `Bash` calls: package installs (known-bad or lookalike names), writes to Himaya's own
 * proof files, SQL that switches row security off, and secret names written with a public prefix.
 * A plain reading of the command: Guard is a seatbelt, not a shell parser (ARCHITECTURE).
 */
import { packageBlock, newPublicSecrets, sqlBlocks, type Block } from "./redlines.js";
import { packageName } from "../engine/package-names.js";
import type { Profile } from "../engine/profile.js";
import { GUARD_COPY } from "../copy/guard.js";

/** Splits a command line into simple commands and their words (quotes removed). */
function simpleCommands(command: string): string[][] {
  return command
    .split(/&&|\|\||[;|\n]/)
    .map((part) =>
      [...part.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? ""),
    )
    .map((words) => {
      // Skip leading environment assignments and wrappers.
      let i = 0;
      while (
        i < words.length &&
        (/^[A-Za-z_]\w*=/.test(words[i] ?? "") || ["sudo", "env", "time"].includes(words[i] ?? ""))
      )
        i++;
      return words.slice(i);
    })
    .filter((w) => w.length > 0);
}

const INSTALL: Record<string, RegExp> = {
  npm: /^(install|i|in|add|isntall|instal)$/,
  pnpm: /^(add|install|i|dlx)$/,
  yarn: /^(add|dlx)$/,
  bun: /^(add|install|i|x)$/,
};

/** Package names a command would install or download and run. */
export function installedPackages(command: string): string[] {
  const out: string[] = [];
  for (const words of simpleCommands(command)) {
    const [tool, sub, ...rest] = words;
    let specs: string[] = [];
    if (tool && sub && INSTALL[tool]?.test(sub)) specs = rest.filter((w) => !w.startsWith("-"));
    else if (tool === "npx" || tool === "pnpx" || tool === "bunx") {
      // With -p/--package the packages are named there and the first word is a command to run.
      const args = [sub ?? "", ...rest];
      let named = false;
      for (let i = 0; i < args.length; i++) {
        const a = args[i] ?? "";
        if (a === "-p" || a === "--package") {
          specs.push(args[++i] ?? "");
          named = true;
        } else if (a.startsWith("--package=")) {
          specs.push(a.slice(10));
          named = true;
        } else if (!a.startsWith("-")) {
          if (!named) specs.push(a);
          break;
        }
      }
    }
    for (const s of specs) {
      // Local paths, URLs and git sources aren't registry names.
      if (/^(\.|\/|~|[a-z]+:)/i.test(s)) continue;
      const n = packageName(s);
      if (n) out.push(n);
    }
  }
  return out;
}

const WRITES =
  /(^|\s)(>>?|tee|rm|mv|cp|sed\s+-i|perl\s+-[a-z]*i|truncate|chmod|ln|touch|dd|install|rsync|git\s+(checkout|restore|rm|mv))(\s|$)|>/;
const PROOF_PATH = /(^|[\s'"/=])(\.\/)?(tests\/himaya\/|\.himaya\/proofs\.json)/;

/** Redirections that write nowhere: `2>&1`, `>/dev/null`. */
const harmlessRedirects = (c: string) =>
  c.replace(/\d?>>?\s*&\s*\d/g, " ").replace(/\d?>>?\s*\/dev\/null/g, " ");

export function bashBlocks(command: string, profile: Profile): Block[] {
  const out: Block[] = [];
  const writes = WRITES.test(harmlessRedirects(command));
  if (PROOF_PATH.test(command) && writes) {
    const file =
      /(tests\/himaya\/[^\s'"]*|\.himaya\/proofs\.json)/.exec(command)?.[1] ?? "tests/himaya/";
    out.push({ rule: "PROOF", message: GUARD_COPY.proofFile(file) });
  }
  for (const p of installedPackages(command)) {
    const b = packageBlock(p);
    if (b) out.push(b);
  }
  if (/disable\s+row\s+level\s+security|create\s+policy|grant\s+/i.test(command)) {
    const sql = [...command.matchAll(/"([^"]*)"|'([^']*)'/g)]
      .map((m) => m[1] ?? m[2] ?? "")
      .join(";\n");
    const stmts = sql
      .split(";")
      .map((s) => s.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    out.push(...sqlBlocks(stmts, profile));
  }
  if (writes)
    for (const name of newPublicSecrets(null, command))
      out.push({ rule: "SEC-01", message: GUARD_COPY.publicSecret(name) });
  return out;
}
