/**
 * SEC-02 · Secret committed to the repository (docs/CHECKS.md): tracked env files, known secret
 * formats in tracked files, and tokens in agent and MCP config files.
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
import { copyFor } from "../../../copy/checks.js";

const ENV_FILE = /(^|\/)\.env(\.[^/]+)?$/;
const ENV_TEMPLATE = /\.(example|sample|template|dist)$/;
const AGENT_CONFIG =
  /^(\.mcp\.json|\.cursor\/mcp\.json|\.vscode\/mcp\.json|\.amazonq\/mcp\.json|\.claude\/settings(\.local)?\.json|\.windsurf\/.+\.json|\.gemini\/.+\.json)$/;
const TEST_DIRS = /(^|\/)(fixtures|__tests__|test|tests)\//;
const TEXTLIKE =
  /\.(ts|tsx|js|jsx|mjs|cjs|py|go|rb|php|java|kt|rs|dart|cs|json|jsonc|ya?ml|toml|env|txt|md|sh|ini|cfg|conf|properties|xml|html|vue|svelte)$|(^|\/)\.env|(^|\/)(Dockerfile|Makefile)$/;
const SKIP = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/;
const SECRETISH_KEY =
  /(token|secret|password|passwd|api[_-]?key|access[_-]?key|private|authorization|auth)/i;

type Hit = { line: number; label: string; touches: Touch[]; value: string; evidence: string };

function lineOf(text: string, index: number): number {
  return text.slice(0, index).split("\n").length;
}

/** Secret-looking values in an agent config's env and headers blocks, anywhere in the document. */
function configSecrets(
  value: unknown,
  out: { key: string; value: string }[],
  inBlock = false,
  depth = 0,
): void {
  if (depth > 20) return;
  if (Array.isArray(value)) {
    for (const v of value) configSecrets(v, out, inBlock, depth + 1);
    return;
  }
  if (!isRecord(value)) return;
  for (const [k, v] of Object.entries(value)) {
    const block = inBlock || /^(env|headers|environment)$/i.test(k);
    if (
      typeof v === "string" &&
      block &&
      SECRETISH_KEY.test(k) &&
      !isPlaceholder(v.replace(/^Bearer\s+/i, ""))
    )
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
    const committed = ctx.files.filter((f) => (tracked ? tracked.has(f.path) : !f.gitignored));
    const out: Finding[] = [];
    const c = copyFor("SEC-02");

    for (const f of committed) {
      if (SKIP.test(f.path) || (!TEXTLIKE.test(f.path) && !ENV_FILE.test(f.path))) continue;
      const text = ctx.read(f);
      if (text === null) continue;
      const hits: Hit[] = [];
      const isEnv = ENV_FILE.test(f.path) && !ENV_TEMPLATE.test(f.path);
      const lines = text.split("\n");

      if (isEnv) {
        for (const [name, value] of parseEnvFile(text)) {
          const kind = secretKind(name);
          const v = value.trim().replace(/^["']|["']$/g, "");
          if (!kind || isPlaceholder(v) || lureHashes.has(sha256(v))) continue;
          const line =
            lines.findIndex(
              (l) => l.trimStart().startsWith(`${name}=`) || l.includes(` ${name}=`),
            ) + 1;
          hits.push({
            line: line || 1,
            label: `${name} in a committed ${f.path.split("/").pop() ?? ".env"} file`,
            touches: touchesFor(kind),
            value: v,
            evidence: lines[line - 1] ?? name,
          });
        }
      }
      if (!ENV_TEMPLATE.test(f.path)) {
        for (const s of findSecrets(text)) {
          if (lureHashes.has(sha256(s.value))) continue;
          // Test fixtures may hold test-mode keys; never live ones.
          if (TEST_DIRS.test(f.path) && /_test_|test[-_]?key/i.test(s.value)) continue;
          const line = lineOf(text, s.index);
          if (!hits.some((h) => h.line === line))
            hits.push({
              line,
              label: s.label,
              touches: s.touches,
              value: s.value,
              evidence: lines[line - 1] ?? "",
            });
        }
      }
      if (AGENT_CONFIG.test(f.path)) {
        const parsed = parseConfig(f.path, text);
        const found: { key: string; value: string }[] = [];
        if (parsed.ok) configSecrets(parsed.value, found);
        for (const s of found) {
          if (lureHashes.has(sha256(s.value))) continue;
          const line = lines.findIndex((l) => l.includes(s.value)) + 1 || 1;
          if (!hits.some((h) => h.line === line)) {
            hits.push({
              line,
              label: `a token in the ${s.key} setting of an agent or MCP config`,
              touches: ["developer-machine"],
              value: s.value,
              evidence: lines[line - 1] ?? s.key,
            });
          }
        }
      }
      if (!hits.length) continue;
      ctx.knownSecrets.push(...hits.map((h) => h.value));
      const first = hits[0];
      if (!first) continue;
      const touches = [...new Set(hits.flatMap((h) => h.touches))];
      const what =
        hits.length === 1
          ? `${f.path} contains ${first.label}.`
          : `${f.path} contains ${hits.length} secrets (${[...new Set(hits.map((h) => h.label))].slice(0, 3).join(", ")}).`;
      out.push(
        makeFinding(ctx, {
          checkId: "SEC-02",
          pack: "core",
          tracks: ["TT-02", "TT-03", "TT-04"],
          file: f.path,
          line: first.line,
          anchor: "secrets",
          title: c.says(""),
          explanation: c.explain(what),
          evidence: first.evidence,
          exposure: repoExposure(ctx),
          touches,
          confidence: tracked ? "certain" : "likely",
          humanStep: c.humanStep?.("") ?? "",
        }),
      );
    }
    return out;
  },
};
