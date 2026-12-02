/**
 * SEC-02 · Secret committed to the repository (docs/CHECKS.md): committed env files, known secret
 * formats in any committed text file, and tokens in agent and MCP config files.
 */
import type { Check } from "../../../engine/packs.js";
import type { Finding, Touch } from "../../../engine/finding.js";
import { makeFinding, repoExposure } from "../../../engine/make-finding.js";
import { trackedFiles } from "../../../engine/git.js";
import { findSecrets, isPlaceholder } from "../../../engine/secret-formats.js";
import { secretKind, touchesFor } from "../../../engine/secrets-names.js";
import { registeredLures } from "../../../engine/tripwire-lures.js";
import { parseEnvFile } from "../../../universal/settings.js";
import { isRecord, parseConfig } from "../../../engine/configs.js";
import { sha256 } from "../../../engine/hash.js";
import { maskValue } from "../../../engine/mask.js";
import { copyFor, SEC02_TEXT } from "../../../copy/checks.js";

const ENV_FILE = /(^|\/)\.env(\.[^/]+)?$/;
const ENV_TEMPLATE = /\.(example|sample|template|dist)$/;
const AGENT_CONFIG =
  /(^|\/)(\.mcp\.json|\.cursor\/mcp\.json|\.vscode\/mcp\.json|\.amazonq\/mcp\.json|\.claude\/settings(\.local)?\.json|\.windsurf\/[^/]+\.json|\.gemini\/[^/]+\.json)$/;
const TEST_DIRS = /(^|\/)(fixtures|__tests__|test|tests)\//;
/** Files never worth reading for secrets: lockfiles, images, media, archives, fonts, binaries. */
const SKIP =
  /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|Cargo\.lock|poetry\.lock|go\.sum)$|\.(png|jpe?g|gif|webp|ico|svg|mp[34]|mov|webm|wav|pdf|zip|gz|tgz|tar|7z|woff2?|ttf|otf|eot|wasm|so|dylib|dll|exe|bin|class|jar|map)$/i;
const SECRETISH_KEY =
  /(token|secret|password|passwd|api[_-]?key|access[_-]?key|private[_-]?key|authorization)/i;
const ARG_TOKEN =
  /(?:^|\s)--?(?:token|api[-_]?key|key|secret|password|access[-_]?token)(?:=|\s+)([^\s"']{12,})/i;
const URL_TOKEN = /[?&](?:token|key|apikey|api_key|access_token|secret)=([^&\s"']{12,})/i;

type Hit = { line: number; label: string; touches: Touch[]; value: string };

const lineOf = (text: string, index: number) => text.slice(0, index).split("\n").length;

/** A value that looks like a credential, not a setting ("oauth2", "true", "prod"). */
function credentialLike(value: string): boolean {
  const v = value.replace(/^Bearer\s+/i, "").trim();
  return (
    !isPlaceholder(v) && v.length >= 16 && /[A-Za-z]/.test(v) && /[0-9]/.test(v) && !/\s/.test(v)
  );
}

/** Secret-looking values in an agent config: env/headers entries, tokens in args, tokens in URLs. */
function configSecrets(
  value: unknown,
  out: { key: string; value: string }[],
  inBlock = false,
  depth = 0,
): void {
  if (depth > 20) return;
  if (typeof value === "string") {
    const fromArg = ARG_TOKEN.exec(value)?.[1] ?? URL_TOKEN.exec(value)?.[1];
    if (fromArg && credentialLike(fromArg)) out.push({ key: "args", value: fromArg });
    return;
  }
  if (Array.isArray(value)) {
    const list: unknown[] = value;
    list.forEach((v, i) => {
      // ["--token", "abc..."]
      const prev: unknown = list[i - 1];
      if (
        typeof v === "string" &&
        typeof prev === "string" &&
        /^--?(token|api[-_]?key|key|secret|password)$/i.test(prev) &&
        credentialLike(v)
      ) {
        out.push({ key: prev.replace(/^-+/, ""), value: v });
      } else configSecrets(v, out, inBlock, depth + 1);
    });
    return;
  }
  if (!isRecord(value)) return;
  for (const [k, v] of Object.entries(value)) {
    const block = inBlock || /^(env|headers|environment)$/i.test(k);
    if (typeof v === "string" && block && SECRETISH_KEY.test(k) && credentialLike(v))
      out.push({ key: k, value: v });
    else configSecrets(v, out, block, depth + 1);
  }
}

/** Passwords that ship as defaults or examples with local databases. */
const DEFAULT_PASSWORDS = new Set([
  "",
  "postgres",
  "postgrespassword",
  "password",
  "pass",
  "admin",
  "root",
  "secret",
  "mysecretpassword",
  "changeme",
  "change_me",
  "test",
  "example",
  "dev",
  "local",
  "docker",
  "mysql",
  "user",
  "default",
  "123456",
  "12345678",
]);

/** Defaults and placeholders only: never "any short password" (isPlaceholder's length rule). */
function defaultPassword(password: string, user: string): boolean {
  const p = password.toLowerCase();
  return (
    DEFAULT_PASSWORDS.has(p) ||
    p === user.toLowerCase() ||
    /^(change|replace|your|example|placeholder|dummy|sample|xxx)/i.test(p)
  );
}

/**
 * A database connection string whose only host is this machine (localhost, a loopback address) or
 * a local container name (one label, no dots, such as "db"), with a default or placeholder
 * password, and nothing in its query that names another host or password.
 */
export function localDefaultDatabase(value: string): boolean {
  const m =
    /^[a-z][a-z0-9+.-]*:\/\/([^:@/\s]+):([^@/\s]*)@([^/?#\s]+)(\/[^?#\s]*)?(\?[^#\s]*)?$/i.exec(
      value.trim(),
    );
  if (!m) return false;
  const [, user = "", rawPassword = "", hostPort = "", , query = ""] = m;
  // Several hosts, or a host or password in the query, can point somewhere else.
  if (hostPort.includes(",") || /[?&](host|hostaddr|password|sslpassword)=/i.test(query))
    return false;
  const host = hostPort.replace(/:\d+$/, "");
  let password: string;
  try {
    password = decodeURIComponent(rawPassword);
  } catch {
    // A malformed % escape: not a value Himaya can judge, so it stays a finding.
    return false;
  }
  const local =
    /^(localhost|127(\.\d{1,3}){3}|0\.0\.0\.0|\[::1\]|host\.docker\.internal)$/i.test(host) ||
    /^[a-z][a-z0-9_-]*$/i.test(host);
  return local && defaultPassword(password, user);
}

/** Names that hold a credential, whatever Himaya's name list says about them. */
const CREDENTIAL_NAME = /KEY|TOKEN|SECRET|PASS|PWD|AUTH|CRED/i;

/**
 * The whole .env file, comments included, holds nothing but local default databases: every
 * connection string with a password is one, and every value named like a credential is empty or
 * a placeholder. Production and staging files never qualify.
 */
export function onlyLocalDefaults(path: string, text: string): boolean {
  if (/\.env\.(prod|production|staging|stage)\b/i.test(path)) return false;
  for (const m of text.matchAll(/[a-z][a-z0-9+.-]*:\/\/[^\s"'`]*@[^\s"'`#]*/gi))
    if (!localDefaultDatabase(m[0])) return false;
  for (const line of text.split("\n")) {
    const kv = /^\s*#?\s*(export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!kv) continue;
    const name = kv[2] ?? "";
    const value = (kv[3] ?? "").trim().replace(/^["']|["']$/g, "");
    if (!value || !CREDENTIAL_NAME.test(name) || /:\/\//.test(value)) continue;
    if (!isPlaceholder(value) || value.length < 6) {
      if (!defaultPassword(value, "")) return false;
    }
  }
  return true;
}

/** A compose file that publishes a database port to the host makes a "local" database reachable. */
function publishesDatabasePort(ctx: Parameters<Check["run"]>[0]): boolean {
  return ctx.files.some(
    (f) =>
      /(^|\/)(docker-)?compose[^/]*\.ya?ml$/i.test(f.path) &&
      /["'\s-](\d{1,3}(\.\d{1,3}){3}:)?(5432|3306|27017|6379|1433|5433):(5432|3306|27017|6379|1433|5433)\b/.test(
        ctx.read(f) ?? "",
      ),
  );
}

/** Documentation files: a key written in a guide or a README is there to be read, not used. */
const DOC_FILE = /\.(md|mdx|markdown|rst|adoc)$/i;
/** A top-level examples folder. Deeper `examples/` or `samples/` folders can be live routes. */
const EXAMPLE_PATH = /^(examples?|samples?)\//i;
/** .env-style files: a value there is configuration, wherever the file sits. */
const ENV_STYLE = /(^|\/)\.env([.\-_][^/]*)?$|(^|\/)[^/]*\.env$/i;
/** Code where a comment line can hold an example value. Not .env or config files. */
const CODE_FILE = /\.(m?[jt]sx?|cjs|py|rb|go|rs|java|kt|php|cs|swift|sql|sh)$/i;
/** Keys published in providers' own documentation. Only these exact values count. */
const DOC_EXAMPLE_KEYS = [
  "AKIAIOSFODNN7EXAMPLE",
  "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
  "sk_test_4eC39HqLyjWDarjtT1zdp7dc",
  "pk_test_TYooMQauvdEDq54NiTphI7jx",
];
/** The shortest body any real private key can have (an Ed25519 key is 64 characters). */
const SHORTEST_KEY_BODY = 40;

/**
 * Why a value found as a secret can't be a live key, if it can't: it sits in documentation or a
 * top-level examples folder; its own line in code is a comment that calls it an example before
 * the value; it's a provider's published documentation key; or it's cut short (a private key with
 * no end, or one whose body is elided or too short for any key; a value followed by "..."). A
 * real-shaped key on an ordinary line of code, config or .env is live, and a .env-style file is
 * never excused by where it sits.
 */
export function notLiveReason(
  path: string,
  text: string,
  value: string,
  line: number,
): string | null {
  const envStyle = ENV_STYLE.test(path);
  if (!envStyle && DOC_FILE.test(path)) return SEC02_TEXT.notLive.docs;
  if (!envStyle && EXAMPLE_PATH.test(path)) return SEC02_TEXT.notLive.examples;
  if (
    DOC_EXAMPLE_KEYS.some(
      (k) => value.includes(k) && !/[A-Za-z0-9+/]{16,}/.test(value.replace(k, "")),
    )
  )
    return SEC02_TEXT.notLive.knownExample;
  const own = text.split("\n")[line - 1] ?? "";
  const inOwn = own.indexOf(value);
  if (
    !envStyle &&
    CODE_FILE.test(path) &&
    /^\s*(\/\/|#|\*|\/\*|--)/.test(own) &&
    /(\be\.g\.|\beg[.,:]|\bfor example\b|\bexample\b|\bfor instance\b)/i.test(
      inOwn >= 0 ? own.slice(0, inOwn) : "",
    )
  )
    return SEC02_TEXT.notLive.exampleComment;
  if (inOwn >= 0) {
    const after = own.slice(inOwn + value.length, inOwn + value.length + 3);
    if (/^(\.\.\.|…)/.test(after)) return SEC02_TEXT.notLive.truncated;
  }
  if (/\.\.\.|…/.test(value)) return SEC02_TEXT.notLive.truncated;
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(value)) {
    const lineStart = text
      .split("\n")
      .slice(0, line - 1)
      .join("\n").length;
    const at = text.indexOf(value, lineStart);
    if (at >= 0) {
      const rest = text.slice(at, at + 20_000);
      const end = /-----END [A-Z ]*PRIVATE KEY-----/.exec(rest);
      const raw = (end ? rest.slice(0, end.index) : rest).replace(
        /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
        "",
      );
      const body = raw.replace(/\\n|[^A-Za-z0-9+/=]/g, "");
      if (!end || /\.\.\.|…/.test(raw) || body.length < SHORTEST_KEY_BODY)
        return SEC02_TEXT.notLive.truncated;
    }
  }
  return null;
}

export const sec02: Check = {
  id: "SEC-02",
  run(ctx) {
    const tracked = trackedFiles(ctx.root);
    if (!tracked)
      ctx.notes.push({
        kind: "no-git",
        message:
          "Not a git repository: SEC-02 treated every file that isn't gitignored as committed.",
      });
    const lureHashes = new Set(registeredLures(ctx).map((l) => l.valueHash));
    const committed = ctx.files.filter(
      (f) => (tracked ? tracked.has(f.path) : !f.gitignored) && !SKIP.test(f.path),
    );
    const out: Finding[] = [];
    const c = copyFor("SEC-02");

    for (const f of committed) {
      const text = ctx.read(f);
      if (text === null) continue;
      const hits: Hit[] = [];
      const add = (h: Hit) => {
        if (!lureHashes.has(sha256(h.value)) && !hits.some((x) => x.line === h.line)) hits.push(h);
      };
      const lines = text.split("\n");
      const template = ENV_TEMPLATE.test(f.path);

      if (ENV_FILE.test(f.path) && !template) {
        for (const [name, value] of parseEnvFile(text)) {
          const kind = secretKind(name);
          const v = value.trim().replace(/^["']|["']$/g, "");
          if (!kind || isPlaceholder(v)) continue;
          if (kind === "database" && !/:\/\/[^:/\s]+:[^@/\s]+@/.test(v)) continue;
          const line =
            lines.findIndex((l) => new RegExp(`^\\s*(export\\s+)?${name}\\s*=`).test(l)) + 1;
          add({
            line: line || 1,
            label: tracked
              ? `${name} in a committed ${f.path.split("/").pop() ?? ".env"} file`
              : name,
            touches: touchesFor(kind),
            value: v,
          });
        }
      }
      // Known formats anywhere, templates included: a real key in .env.example is still a leak.
      for (const s of findSecrets(text, f.path)) {
        if (TEST_DIRS.test(f.path) && /_test_|test[-_]?key/i.test(s.value)) continue;
        add({ line: lineOf(text, s.index), label: s.label, touches: s.touches, value: s.value });
      }
      if (AGENT_CONFIG.test(f.path)) {
        const parsed = parseConfig(f.path, text);
        const found: { key: string; value: string }[] = [];
        if (parsed.ok) configSecrets(parsed.value, found);
        for (const s of found) {
          const line = lines.findIndex((l) => l.includes(s.value)) + 1;
          add({
            line: line || 1,
            label: `a token in the "${s.key}" setting of an agent or MCP config`,
            touches: ["developer-machine"],
            value: s.value,
          });
        }
      }
      if (!hits.length) continue;
      ctx.knownSecrets.push(...hits.map((h) => h.value));
      const first = hits[0];
      if (!first) continue;
      const touches = [...new Set(hits.flatMap((h) => h.touches))];
      const labels = [...new Set(hits.map((h) => h.label))];
      // Outside git, a .env file is where settings belong: nothing is committed. Still noted,
      // because the folder may become a repository later.
      const envOutsideGit = !tracked && ENV_FILE.test(f.path) && !template;
      // Every secret in the file is a database on this machine or a local container, with a
      // default or placeholder password: a fact worth a look, not a leaked credential. Any other
      // real key, or a database anywhere else, keeps the file in Fix now.
      // Every value found can't be a live key: worth a look, with why.
      const notLive = hits.map((h) => notLiveReason(f.path, text, h.value, h.line));
      const cantBeLive = notLive.every((x) => x !== null) ? (notLive[0] ?? null) : null;
      const localOnly =
        ENV_FILE.test(f.path) &&
        hits.every((h) => localDefaultDatabase(h.value)) &&
        onlyLocalDefaults(f.path, text) &&
        !publishesDatabasePort(ctx);
      const what =
        hits.length === 1
          ? `${f.path} contains ${first.label}.`
          : `${f.path} contains ${hits.length} secrets (${labels.slice(0, 3).join(", ")}).`;
      out.push(
        makeFinding(ctx, {
          checkId: "SEC-02",
          pack: "core",
          tracks: ["TT-02", "TT-03", "TT-04"],
          file: f.path,
          line: first.line,
          anchor: "secrets",
          title: c.says(""),
          explanation: envOutsideGit ? SEC02_TEXT.envOutsideGit(what) : c.explain(what),
          // Never the raw line: only what was found and a masked value.
          evidence: `${first.label}: ${maskValue(first.value)}`,
          exposure: repoExposure(ctx),
          touches,
          confidence: tracked ? "certain" : "likely",
          ...(envOutsideGit
            ? { severity: "low" as const, severityReason: SEC02_TEXT.envOutsideGitWhy }
            : cantBeLive
              ? {
                  severity: "high" as const,
                  severityReason: cantBeLive,
                  worthALookBecause: cantBeLive,
                }
              : localOnly
                ? {
                    severity: "high" as const,
                    severityReason: SEC02_TEXT.localDefaultWhy,
                    worthALookBecause: SEC02_TEXT.localDefaultWhy,
                  }
                : { humanStep: c.humanStep?.("") ?? "" }),
        }),
      );
    }
    return out;
  },
};
