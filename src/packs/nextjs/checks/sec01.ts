/**
 * SEC-01 · Server secret exposed to the browser (docs/CHECKS.md).
 * (a) a secret-named variable given a browser prefix (NEXT_PUBLIC_, VITE_, EXPO_PUBLIC_), wherever it
 *     is read or defined, or listed in next.config's `env` (which Next.js inlines into the bundle);
 * (b) a secret read in code that runs in the browser.
 */
import { Node, SyntaxKind } from "ts-morph";
import type { Check } from "../../../engine/packs.js";
import type { Finding } from "../../../engine/finding.js";
import { makeFinding, lineText } from "../../../engine/make-finding.js";
import {
  providerOf,
  secretKind,
  stripPublicPrefix,
  touchesFor,
} from "../../../engine/secrets-names.js";
import { registeredLures } from "../../../engine/tripwire-lures.js";
import { parseEnvFile } from "../../../universal/settings.js";
import { serviceRoleClients } from "../../supabase/checks/sec03.js";
import { copyFor } from "../../../copy/checks.js";

type Hit = { file: string; line: number; fromEnvFile: boolean; evidence?: string };

/**
 * What a vite.config exposes to the browser: the `envPrefix` values (VITE_ by default; an empty
 * prefix exposes everything) and the names `define` copies in (`"process.env": process.env` copies
 * all of them).
 */
export function viteExposure(config: string): {
  prefixes: string[];
  defined: Set<string>;
  defineAll: boolean;
} {
  const env = /envPrefix\s*:\s*(\[[^\]]*\]|["'`][^"'`]*["'`])/.exec(config)?.[1];
  const prefixes = env
    ? [...env.matchAll(/["'`]([^"'`]*)["'`]/g)].map((m) => m[1] ?? "")
    : ["VITE_"];
  const defined = new Set(
    [...config.matchAll(/["'`]?(?:process\.env|import\.meta\.env)\.([A-Z0-9_]+)["'`]?\s*:/g)].map(
      (m) => m[1] ?? "",
    ),
  );
  const defineAll =
    /["'`]process\.env["'`]\s*:\s*(process\.env|JSON\.stringify\(\s*process\.env\s*\)|\{\s*\.\.\.process\.env)/.test(
      config,
    );
  return { prefixes, defined, defineAll };
}

export const sec01: Check = {
  id: "SEC-01",
  run(ctx) {
    const code = ctx.code();
    const lures = new Set(registeredLures(ctx).map((l) => l.name));
    // Service-role clients are SEC-03's finding; don't report the same key twice.
    const sec03Spans = serviceRoleClients(code);
    const insideSec03 = (file: string, line: number) =>
      sec03Spans.some(
        (s) =>
          s.file === file && ((line >= s.line && line <= s.endLine) || s.keyLines.includes(line)),
      );
    const hits = new Map<string, Hit>();
    const note = (name: string, hit: Hit) => {
      const prev = hits.get(name);
      if (!prev || (prev.fromEnvFile && !hit.fromEnvFile)) hits.set(name, hit);
    };

    // Vite bundles only variables with its prefix (VITE_, or the config's envPrefix) and what
    // `define` copies in; any other name read in browser code is simply undefined there.
    const vite = ctx.discovered.vite.present
      ? viteExposure(ctx.text(ctx.discovered.vite.configFile ?? "") ?? "")
      : null;
    for (const read of code.envReads) {
      if (lures.has(read.name) || read.serverOnly || !secretKind(read.name)) continue;
      const { prefix } = stripPublicPrefix(read.name);
      if (prefix === "NEXT_PUBLIC_" || prefix === "VITE_" || prefix === "EXPO_PUBLIC_") {
        note(read.name, { file: read.file, line: read.line, fromEnvFile: false });
      } else if (vite) {
        const exposed =
          (read.via === "import.meta.env" && vite.prefixes.some((p) => read.name.startsWith(p))) ||
          (read.via === "process.env" && (vite.defineAll || vite.defined.has(read.name)));
        if (exposed && code.clientReachable.has(read.file))
          note(read.name, { file: read.file, line: read.line, fromEnvFile: false });
      } else if (code.clientReachable.has(read.file) && !insideSec03(read.file, read.line)) {
        note(read.name, { file: read.file, line: read.line, fromEnvFile: false });
      }
    }

    // next.config `env: { ... }` values are inlined into the browser bundle.
    const configFile = ctx.discovered.nextjs.configFile;
    const configSf = configFile ? code.sourceFile(configFile) : undefined;
    if (configFile && configSf) {
      for (const prop of configSf.getDescendantsOfKind(SyntaxKind.PropertyAssignment)) {
        if (prop.getName() !== "env") continue;
        const obj = prop.getInitializer();
        if (!obj || !Node.isObjectLiteralExpression(obj)) continue;
        for (const p of obj.getProperties()) {
          if (!Node.isPropertyAssignment(p) && !Node.isShorthandPropertyAssignment(p)) continue;
          const key = p.getName().replace(/^["']|["']$/g, "");
          const value = Node.isPropertyAssignment(p) ? (p.getInitializer()?.getText() ?? "") : "";
          const readName = /process\.env\.([A-Z0-9_]+)/.exec(value)?.[1];
          const name = secretKind(key) ? key : readName && secretKind(readName) ? readName : null;
          if (name && !lures.has(name))
            note(name, {
              file: configFile,
              line: p.getStartLineNumber(),
              fromEnvFile: false,
              evidence: `${key} in next.config env`,
            });
        }
      }
    }

    for (const f of ctx.files) {
      const base = f.path.split("/").pop() ?? "";
      if (!/^\.env(\..+)?$/.test(base) || /\.(example|sample|template)$/.test(base)) continue;
      const text = ctx.read(f);
      if (text === null) continue;
      const lines = text.split("\n");
      for (const [name] of parseEnvFile(text)) {
        const { prefix } = stripPublicPrefix(name);
        if (prefix && prefix !== "PUBLIC_" && secretKind(name) && !lures.has(name)) {
          const lineNo = lines.findIndex((l) => l.includes(`${name}=`)) + 1;
          note(name, { file: f.path, line: lineNo || 1, fromEnvFile: true });
        }
      }
    }

    const out: Finding[] = [];
    const c = copyFor("SEC-01");
    for (const [name, hit] of hits) {
      const kind = secretKind(name) ?? "other";
      const provider = providerOf(name);
      out.push(
        makeFinding(ctx, {
          checkId: "SEC-01",
          pack: "nextjs",
          tracks: ["TT-02", "TT-03"],
          file: hit.file,
          line: hit.line,
          anchor: name,
          title: c.says(provider === "the provider's dashboard" ? "server" : provider),
          explanation: c.explain(name),
          evidence:
            hit.evidence ??
            (hit.fromEnvFile
              ? `${name}=… (defined in ${hit.file})`
              : lineText(ctx, hit.file, hit.line)),
          exposure: "public",
          touches: touchesFor(kind),
          confidence: hit.fromEnvFile ? "likely" : "certain",
          humanStep: c.humanStep?.(provider) ?? "",
        }),
      );
    }
    return out;
  },
};
