/**
 * HARD-09 · Private files served to the public (docs/CHECKS.md): .env files, .git folders,
 * database files and dumps, backups and archives, private keys, registry tokens and server setup
 * files with passwords, inside a folder that is published as it is. Names and contents only;
 * values are never shown.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Check } from "../../../engine/packs.js";
import type { Finding } from "../../../engine/finding.js";
import { makeFinding } from "../../../engine/make-finding.js";
import { findSecrets, isPlaceholder } from "../../../engine/secret-formats.js";
import { secretKind } from "../../../engine/secrets-names.js";
import { parseEnvFile } from "../../../universal/settings.js";
import { copyFor, HARD_TEXT } from "../../../copy/checks.js";

type Kind = keyof typeof HARD_TEXT.servedKinds;

const PATTERNS: { kind: Kind; name: RegExp; needs?: RegExp }[] = [
  { kind: "env", name: /^\.env(\..+)?$/ },
  { kind: "database", name: /\.(sql|sqlite3?|db|dump)$/i },
  { kind: "backup", name: /\.(bak|old|zip|tar\.gz|tgz|tar|7z|rar)$/i },
  { kind: "key", name: /\.(pem|key)$|^id_(rsa|dsa|ecdsa|ed25519)$/i, needs: /PRIVATE KEY/ },
  { kind: "key", name: /\.(p12|pfx)$/i },
  { kind: "npmrc", name: /^\.npmrc$/, needs: /_authToken\s*=/ },
  {
    kind: "compose",
    name: /^docker-compose.*\.ya?ml$/i,
    needs: /(PASSWORD|SECRET|TOKEN)\s*[:=]\s*\S+/i,
  },
];
const ENV_TEMPLATE = /\.(example|sample|template|dist)$/;
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/;
/** A quoted phone number: starts with + or has ten or more digits, and isn't a date. */
const PHONE = /["'](\+\d[\d ()-]{7,}\d|\d[\d ()-]{9,}\d)["']/g;
const looksPhone = (text: string) =>
  [...text.matchAll(PHONE)].some((m) => {
    const v = m[1] ?? "";
    return (
      !/^\d{4}-\d{2}-\d{2}/.test(v) && (v.startsWith("+") || v.replace(/\D/g, "").length >= 10)
    );
  });
const SKIP = /(^|\/)(tests?|__tests__|fixtures|node_modules)\/|\.(test|spec)\.[cm]?[jt]sx?$/;

/** Folders published as they are: public/ and static/ always; build output when committed; Vite's publicDir; a server that serves the project root. */
/** `whole`: everything in the folder is published (public/, build output). Otherwise a static server: top-level files, dotfiles only when allowed. */
type Served = { folder: string; whole: boolean; dotfiles: boolean };

/**
 * JavaScript or TypeScript with its comments removed, strings left as they are: "api/*" in a
 * string is not the start of a comment.
 */
export function withoutComments(code: string): string {
  let out = "";
  let i = 0;
  // The last character that wasn't space: decides whether "/" starts a regex literal or divides.
  let prev = "";
  while (i < code.length) {
    const c = code[i] ?? "";
    const next = code[i + 1] ?? "";
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < code.length && code[j] !== c) j += code[j] === "\\" ? 2 : 1;
      out += code.slice(i, j + 1);
      i = j + 1;
      prev = c;
    } else if (c === "/" && next === "/") {
      while (i < code.length && code[i] !== "\n") i++;
    } else if (c === "/" && next === "*") {
      const end = code.indexOf("*/", i + 2);
      i = end === -1 ? code.length : end + 2;
    } else if (c === "/" && (prev === "" || /[(,=:[!&|?{};+\-*%<>~^]/.test(prev))) {
      // A regex literal: quotes inside it (/["']/) aren't strings, "//" inside a class isn't a comment.
      let j = i + 1;
      let inClass = false;
      while (j < code.length && code[j] !== "\n") {
        const d = code[j];
        if (d === "\\") j++;
        else if (d === "[") inClass = true;
        else if (d === "]") inClass = false;
        else if (d === "/" && !inClass) break;
        j++;
      }
      out += code.slice(i, j + 1);
      i = j + 1;
      prev = "/";
    } else {
      out += c;
      if (!/\s/.test(c)) prev = c;
      i++;
    }
  }
  return out;
}

function servedFolders(ctx: Parameters<Check["run"]>[0]): Served[] {
  const out = new Map<string, Served>();
  const add = (folder: string, whole: boolean, dotfiles: boolean) => {
    if (!out.has(folder) || whole) out.set(folder, { folder, whole, dotfiles });
  };
  add("public/", true, true);
  add("static/", true, true);
  for (const dir of ["dist/", "build/", "out/"])
    if (ctx.files.some((f) => f.path.startsWith(dir) && !f.gitignored)) add(dir, true, true);
  const vite = ctx.discovered.vite.configFile ? ctx.text(ctx.discovered.vite.configFile) : null;
  const publicDir = vite ? /publicDir\s*:\s*["'`]([^"'`]+)["'`]/.exec(vite)?.[1] : undefined;
  if (publicDir) add(`${publicDir.replace(/^\.\//, "").replace(/\/?$/, "/")}`, true, true);
  // express.static(".") / (process.cwd()) serves the project root; (__dirname) the file's own folder.
  // serve-static hides top-level dotfiles unless `dotfiles: "allow"`, but serves files inside dot folders.
  for (const f of ctx.files) {
    if (!/\.(m?[jt]s|cjs)$/.test(f.path) || SKIP.test(f.path)) continue;
    // Comments don't serve anything (this check's own comment names the pattern).
    const text = withoutComments(ctx.text(f.path) ?? "");
    for (const m of text.matchAll(
      /express\.static\(\s*(["'`]\.\/?["'`]|process\.cwd\(\)|__dirname)\s*(,[^)]*)?\)/g,
    )) {
      const dir = m[1] === "__dirname" ? f.path.replace(/[^/]*$/, "") : "";
      add(dir, false, /dotfiles\s*:\s*["']allow["']/.test(m[2] ?? ""));
    }
  }
  return [...out.values()];
}

/** Whether a served file holds a secret or personal details (never shown, only judged). */
function holdsSecretOrPerson(text: string, kind: Kind): boolean {
  if (findSecrets(text).length) return true;
  if (kind === "env" || kind === "npmrc" || kind === "compose")
    return parseEnvFile(text.replace(/^\s*([\w.]+)\s*:\s*/gm, "$1=")).some(
      ([k, v]) =>
        !!secretKind(k) && v.trim() !== "" && !isPlaceholder(v.replace(/^["']|["']$/g, "")),
    );
  if (kind === "database") return EMAIL.test(text) || looksPhone(text);
  return false;
}

export const hard09: Check = {
  id: "HARD-09",
  run(ctx) {
    const c = copyFor("HARD-09");
    const listed = new Set(ctx.profile.publicFiles.map((p) => p.path.replace(/^\.\//, "")));
    const out: Finding[] = [];
    for (const { folder, whole, dotfiles } of servedFolders(ctx)) {
      const label = folder === "" ? HARD_TEXT.projectRoot : folder;
      for (const f of ctx.files) {
        if (!f.path.startsWith(folder) || listed.has(f.path)) continue;
        const rel = f.path.slice(folder.length);
        // A server serving a code folder: only files at its top level count, and dotfiles only when allowed.
        if (!whole && (rel.includes("/") || (rel.startsWith(".") && !dotfiles))) continue;
        const base = f.path.split("/").pop() ?? "";
        const p = PATTERNS.find((x) => x.name.test(base));
        if (!p) continue;
        const text = ctx.text(f.path) ?? "";
        if (p.needs && !p.needs.test(text)) continue;
        if (p.kind === "env" && ENV_TEMPLATE.test(base) && !holdsSecretOrPerson(text, "env"))
          continue;
        const critical = holdsSecretOrPerson(text, p.kind);
        out.push(
          makeFinding(ctx, {
            checkId: "HARD-09",
            pack: "core",
            tracks: ["TT-02"],
            file: f.path,
            line: 1,
            anchor: "served",
            title: c.says(HARD_TEXT.servedKinds[p.kind]),
            explanation: c.explain(HARD_TEXT.served(f.path, label)),
            evidence: f.path,
            exposure: "public",
            touches: critical ? ["personal-data"] : [],
            ...(critical
              ? { severity: "critical" as const, severityReason: HARD_TEXT.sensitiveContent }
              : {}),
            ...(critical && p.kind !== "database" ? { humanStep: HARD_TEXT.rotateStep } : {}),
          }),
        );
      }
      if (existsSync(join(ctx.root, folder, ".git")))
        out.push(
          makeFinding(ctx, {
            checkId: "HARD-09",
            pack: "core",
            tracks: ["TT-02"],
            file: `${folder}.git`,
            line: 1,
            anchor: "served-git",
            title: c.says(HARD_TEXT.servedKinds.git),
            explanation: c.explain(HARD_TEXT.served(`${folder}.git`, label)),
            evidence: `${folder}.git`,
            exposure: "public",
            touches: [],
          }),
        );
    }
    return out;
  },
};
