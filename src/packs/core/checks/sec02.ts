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
            : { humanStep: c.humanStep?.("") ?? "" }),
        }),
      );
    }
    return out;
  },
};
