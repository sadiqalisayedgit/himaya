/**
 * HARD-08 · Guessable tokens or home-made crypto (docs/CHECKS.md), in any JavaScript or
 * TypeScript file: access-granting values made with Math.random() or the clock, passwords hashed
 * with md5/sha1/sha256, jwt.decode where jwt.verify is needed, jwt.verify without fixed
 * algorithms, signing secrets written in code, and secrets compared with ===. Text only.
 */
import { viteBundle } from "../../nextjs/checks/sec01.js";
import type { Check } from "../../../engine/packs.js";
import type { Finding } from "../../../engine/finding.js";
import type { Severity } from "../../../engine/checks-list.js";
import { makeFinding } from "../../../engine/make-finding.js";
import { maskValue } from "../../../engine/mask.js";
import { secretKind } from "../../../engine/secrets-names.js";
import { copyFor, HARD_TEXT } from "../../../copy/checks.js";

const CODE = /\.(m?[jt]sx?|cjs)$/;
const SKIP =
  /(^|\/)(tests?|__tests__|fixtures|node_modules|dist|build|\.next|out)\/|\.(test|spec|d)\.[cm]?[jt]sx?$/;
/** Names of values that grant access when known. */
const ACCESS_NAME =
  /(code|otp|token|secret|password|passwd|session_?id|sessionId|invite|reset|nonce|salt|api_?key|apiKey|magic|verification|voucher|coupon)/i;
const WEAK_RANDOM =
  /Math\.random\(\)|\bDate\.now\(\)\.toString\(|String\(\s*Date\.now\(\)\s*\)|`\$\{Date\.now\(\)\}`/;

/**
 * Demo sign-in code: a file that declares a made-up list of users in memory
 * (`const simulatedUsers = [`) and imports no real auth or database client. Its guessable tokens
 * grant nothing real, so they are rated low, never hidden. Other HARD-08 findings in it keep
 * their rating.
 */
const DEMO_LIST =
  /\b(const|let|var)\s+(simulated|mock|fake|dummy|demo)[A-Z_]?\w*(Users?|Accounts?)\s*(:[^=]+)?=\s*\[/;
const REAL_AUTH =
  /from\s+["'`][^"'`]*(supabase|bcrypt|argon2|jsonwebtoken|jose|prisma|firebase|next-auth|@auth\/|lucia|clerk|drizzle|mongoose|pg)["'`/]/;
/**
 * IDs a browser makes for itself (a chat or request session), as opposed to values that let
 * someone else in (an invite, a reset link, a password), which stay serious wherever they're made.
 */
const BROWSER_ID =
  /^`?(?!.*(pass|reset|invite|otp|magic|coupon|voucher|secret|api_?key|verification))[\w$]*(session|conversation|chat|request|trace|device|client)_?id`?$/i;

/** A token labelled as made up: `mock_token_${…}`, `"fake-" + …`. */
const DEMO_VALUE = /["'`](mock|fake|dummy|demo)[_-]/i;

type Kind = keyof typeof HARD_TEXT.crypto;
type Hit = { kind: Kind; line: number; detail: string; severity?: Severity; reason?: string };

/** The name a line assigns to: `const code = …`, `code: …`, `code = …`. */
function assignedName(line: string, at: number): string | null {
  const before = line.slice(0, at);
  const m =
    /(?:(?:const|let|var)\s+([\w$]+)\s*(?::[^=]+)?=|([\w$]+)\s*:(?!:)|([\w$.]+)\s*=(?!=))[^=]*$/.exec(
      before,
    );
  return m ? (m[1] ?? m[2] ?? m[3] ?? null) : null;
}

/** Message calls: a value made inside one is only shown, never kept or sent. */
const DISPLAY_CALL = /\b(alert|confirm|console\.(log|info|warn|error|debug)|toast(\.\w+)?)\s*\(/g;

/** The random value sits inside a message call in the same statement (`alert(\`Hash: ${…}\`)`). */
function shownOnly(line: string, at: number): boolean {
  const before = line.slice(0, at);
  const calls = [...before.matchAll(DISPLAY_CALL)];
  const last = calls[calls.length - 1];
  return last !== undefined && !before.slice(last.index).includes(";");
}

const isLiteral = (arg: string | undefined) => !!arg && /^\s*(["'`])[^"'`$]{6,}\1\s*$/.test(arg);

/** A call's arguments, split at top-level commas (objects and nested calls kept whole). */
function topLevelArgs(call: string): string[] {
  const inner = call.slice(call.indexOf("(") + 1, -1);
  const out: string[] = [];
  let depth = 0;
  let quote = "";
  let start = 0;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i] ?? "";
    if (quote) {
      if (ch === quote && inner[i - 1] !== "\\") quote = "";
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if ("([{".includes(ch)) depth++;
    else if (")]}".includes(ch)) depth--;
    else if (ch === "," && depth === 0) {
      out.push(inner.slice(start, i));
      start = i + 1;
    }
  }
  out.push(inner.slice(start));
  return out;
}

/** The evidence line with every quoted value masked, so a hardcoded secret is never shown. */
const maskLiterals = (line: string) =>
  line.replace(/(["'`])([^"'`]{4,})\1/g, (_m, q: string, v: string) => `${q}${maskValue(v)}${q}`);

/** The text of a call starting at `index`, up to its closing parenthesis. */
function callText(text: string, index: number): string {
  let depth = 0;
  for (let i = text.indexOf("(", index); i >= 0 && i < text.length && i < index + 2000; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return text.slice(index, i + 1);
  }
  return text.slice(index, index + 300);
}

function hitsIn(text: string, verifiesAnywhere: boolean): Hit[] {
  const out: Hit[] = [];
  const lines = text.split("\n");
  const lineAt = (i: number) => text.slice(0, i).split("\n").length;
  lines.forEach((line, i) => {
    // Guessable values that grant access. React list keys and animations are not security.
    const weak = WEAK_RANDOM.exec(line);
    if (
      weak &&
      !shownOnly(line, weak.index) &&
      !/\bkey=\{/.test(line) &&
      !/new Date\(/.test(line.slice(Math.max(0, weak.index - 12), weak.index + 2))
    ) {
      const name = assignedName(line, weak.index);
      if (
        name &&
        ACCESS_NAME.test(name) &&
        !/(expire|expiry|ttl|timeout|delay|duration|animation|color|colour)/i.test(name)
      )
        out.push({
          kind: "guessable",
          line: i + 1,
          detail: `\`${name}\``,
          severity: "high",
          reason: HARD_TEXT.accessToken,
        });
    }
    // Password hashing with a fast hash: the hashed value itself is the password.
    const near = lines.slice(i, i + 3).join("\n");
    const hash =
      /createHash\(\s*["'](md5|sha1|sha256)["']\s*\)\s*\.update\(\s*([^),]*)/.exec(near) ??
      /\b(md5|sha1)\(\s*([^),]*)/.exec(near);
    if (
      hash &&
      line.includes(hash[0].split("(")[0] ?? "") &&
      /pass(word|wd)?|\bpwd\b/i.test(hash[2] ?? "")
    ) {
      // Checking old fast hashes while new passwords use a slow one: the value is only compared,
      // never written, and the same file uses scrypt, argon2, bcrypt or PBKDF2.
      const name = assignedName(line, line.search(/createHash|\b(md5|sha1)\(/));
      const after = lines.slice(i + 1, i + 6).join("\n");
      const pw = (hash[2] ?? "").trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const plain = text.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "");
      const before = lines.slice(Math.max(0, i - 3), i + 1).join("\n");
      const legacyCheck =
        // A slow hash of the same password elsewhere in the file (not in a comment, not a key).
        pw !== "" &&
        new RegExp(
          `(scrypt(Sync|Async)?|pbkdf2(Sync)?|argon2\\.hash|bcrypt\\.hash(Sync)?)\\s*\\(\\s*${pw}\\b`,
        ).test(plain) &&
        // Only for hashes in the old format.
        /\{64\}|\{40\}|\{32\}|length\s*===?\s*(64|40|32)|legacy|startsWith\(/i.test(before) &&
        name !== null &&
        new RegExp(
          `(timingSafe\\w*\\([^)]*\\b${name}\\b|\\b${name}\\s*[!=]==?|[!=]==?\\s*${name}\\b)`,
        ).test(after) &&
        !new RegExp(
          `(insert|update|upsert|set|values|create)\\s*\\([^)]*\\b${name}\\b|:\\s*${name}\\b|[{,]\\s*${name}\\s*[,}]`,
        ).test(after);
      out.push({
        kind: "passwordHash",
        line: i + 1,
        detail: hash[1] ?? HARD_TEXT.fastHash,
        severity: legacyCheck ? "low" : "high",
        reason: legacyCheck ? HARD_TEXT.legacyHashCheck : HARD_TEXT.passwordsAtRisk,
      });
    }
    // A signature compared with ===.
    const cmp =
      /([\w$.[\]"']*(signature|hmac|digest|secret|apiKey|api_key|token)\w*)\s*(!==?|===?)\s*([\w$.[\]]+)/i.exec(
        line,
      );
    if (
      cmp &&
      !/timingSafeEqual|typeof\b/.test(line) &&
      !/^(null|undefined|true|false|\d+)$/.test(cmp[4] ?? "") &&
      !/\.(length|type|kind|status)$/.test(cmp[1] ?? "") &&
      !/\.(length|type|kind|status)$/.test(cmp[4] ?? "") &&
      !/(type|kind|name|url|header|count|expires?|_at)$/i.test(cmp[1] ?? "")
    )
      out.push({ kind: "plainCompare", line: i + 1, detail: cmp[1] ?? "" });
  });
  // JWT handling.
  // Browser code reading a token's expiry isn't trusting it; the server must verify somewhere.
  const browser = /^\s*["']use client["']/.test(text);
  for (const m of text.matchAll(/\bjwt\.decode\(|\bdecodeJwt\(/g))
    if (!verifiesAnywhere && !browser)
      out.push({
        kind: "jwtDecode",
        line: lineAt(m.index),
        detail: "",
        severity: "high",
        reason: HARD_TEXT.unverifiedToken,
      });
  for (const m of text.matchAll(/\bjwt\.verify\(/g)) {
    const call = callText(text, m.index);
    if (/algorithms\s*:\s*\[[^\]]*["']none["']/i.test(call))
      out.push({
        kind: "jwtAlgorithms",
        line: lineAt(m.index),
        detail: "",
        severity: "high",
        reason: HARD_TEXT.unverifiedToken,
      });
    else if (!/algorithms\s*:\s*\[/.test(call))
      out.push({ kind: "jwtAlgorithms", line: lineAt(m.index), detail: "" });
    if (isLiteral(topLevelArgs(call)[1]))
      out.push({ kind: "hardcodedSecret", line: lineAt(m.index), detail: "" });
  }
  // Signing secrets written in code: jwt.sign's key, an HMAC key, a jose key, or a fallback for a secret env var.
  for (const m of text.matchAll(/\bjwt\.sign\(/g))
    if (isLiteral(topLevelArgs(callText(text, m.index))[1]))
      out.push({ kind: "hardcodedSecret", line: lineAt(m.index), detail: "" });
  for (const m of text.matchAll(
    /createHmac\(\s*["'][\w-]+["']\s*,\s*["'`][^"'`$]{6,}["'`]|new\s+TextEncoder\(\)\.encode\(\s*["'`][^"'`$]{12,}["'`]\s*\)/g,
  ))
    out.push({ kind: "hardcodedSecret", line: lineAt(m.index), detail: "" });
  for (const m of text.matchAll(/process\.env\.(\w+)\s*(\|\||\?\?)\s*["'`][^"'`$]{6,}["'`]/g))
    if (secretKind(m[1] ?? "") && /(SECRET|JWT|SIGNING|HMAC|SESSION)/i.test(m[1] ?? ""))
      out.push({ kind: "hardcodedSecret", line: lineAt(m.index), detail: "" });
  return out;
}

export const hard08: Check = {
  id: "HARD-08",
  run(ctx) {
    const out: Finding[] = [];
    const files = ctx.files.filter((f) => CODE.test(f.path) && !SKIP.test(f.path));
    const verifiesAnywhere = files.some((f) =>
      /\bjwt\.verify\(|\bjwtVerify\(/.test(ctx.text(f.path) ?? ""),
    );
    const code = ctx.code();
    // A Vite app's client may live outside src/ (client/src/…): follow the bundle from index.html.
    const bundle = ctx.discovered.vite.present ? viteBundle(ctx, code) : null;
    // Modules server code imports: a value made there may be made on the server.
    const serverSide = new Set<string>();
    const queue = [...code.files.keys()].filter(
      (p) =>
        /^(server|api|backend|supabase\/functions)\/|(^|\/)(app|pages)\/api\/|(^|\/)route\.[cm]?[jt]s$|\.server\.[cm]?[jt]sx?$/.test(
          p,
        ) || code.directives.get(p)?.has("use server") === true,
    );
    while (queue.length) {
      const next = queue.pop();
      if (next === undefined || serverSide.has(next)) continue;
      serverSide.add(next);
      for (const e of code.imports) if (e.from === next && !e.typeOnly) queue.push(e.to);
    }
    for (const f of files) {
      const text = ctx.text(f.path);
      if (!text) continue;
      // Made in the visitor's own browser: nobody else can see that browser's generator.
      const browserMade =
        !serverSide.has(f.path) &&
        (code.clientReachable.has(f.path) ||
          bundle?.has(f.path) === true ||
          /^\s*["']use client["']/.test(text));
      const seen = new Set<string>();
      const demoFile = DEMO_LIST.test(text) && !REAL_AUTH.test(text);
      for (const hit of hitsIn(text, verifiesAnywhere)) {
        if (seen.has(hit.kind)) continue;
        seen.add(hit.kind);
        const copy = HARD_TEXT.crypto[hit.kind];
        const detail =
          hit.kind === "guessable"
            ? HARD_TEXT.crypto.guessable.explain(f.path, hit.detail)
            : hit.kind === "passwordHash"
              ? HARD_TEXT.crypto.passwordHash.explain(f.path, hit.detail)
              : HARD_TEXT.crypto[hit.kind].explain(f.path);
        out.push(
          makeFinding(ctx, {
            checkId: "HARD-08",
            pack: "core",
            tracks: ["TT-02", "TT-06"],
            file: f.path,
            line: hit.line,
            anchor: hit.kind,
            title: copyFor("HARD-08").says(copy.says),
            explanation: copyFor("HARD-08").explain(detail),
            evidence: maskLiterals((text.split("\n")[hit.line - 1] ?? "").trim()).slice(0, 160),
            exposure: "public",
            touches: ["auth"],
            ...(hit.kind === "guessable" &&
            (demoFile || DEMO_VALUE.test(text.split("\n")[hit.line - 1] ?? ""))
              ? { severity: "low" as const, severityReason: HARD_TEXT.demoCode }
              : hit.kind === "guessable" && browserMade && BROWSER_ID.test(hit.detail)
                ? { severity: "low" as const, severityReason: HARD_TEXT.browserMade }
                : hit.severity
                  ? { severity: hit.severity, severityReason: hit.reason ?? "" }
                  : {}),
          }),
        );
      }
    }
    return out;
  },
};
