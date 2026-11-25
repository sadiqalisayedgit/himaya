/**
 * SEC-01 · Server secret exposed to the browser (docs/CHECKS.md).
 * (a) a secret-named variable given a browser prefix (NEXT_PUBLIC_, VITE_), anywhere it is read or
 *     defined; (b) a secret read in code that runs in the browser.
 */
import { SyntaxKind } from "ts-morph";
import type { CodeModel } from "../../../engine/project.js";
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
import { copyFor } from "../../../copy/checks.js";

/** Service-role keys passed to a Supabase client are SEC-03's finding, not SEC-01's. */
function isSupabaseClientKey(file: string, line: number, name: string, code: CodeModel): boolean {
  const sf = code.sourceFile(file);
  if (!sf || !/SERVICE_ROLE|sb_secret/i.test(name)) return false;
  return sf
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .some(
      (c) =>
        /createClient|createServerClient|createBrowserClient/.test(c.getExpression().getText()) &&
        c
          .getArguments()
          .some((a) => a.getStartLineNumber() <= line && a.getEndLineNumber() >= line),
    );
}

export const sec01: Check = {
  id: "SEC-01",
  run(ctx) {
    const code = ctx.code();
    const lures = new Set(registeredLures(ctx).map((l) => l.name));
    const hits = new Map<
      string,
      { file: string; line: number; why: "prefix" | "client"; fromEnvFile: boolean }
    >();
    const note = (
      name: string,
      hit: { file: string; line: number; why: "prefix" | "client"; fromEnvFile: boolean },
    ) => {
      const prev = hits.get(name);
      // Prefer code over env files, and a browser-prefixed read over anything else.
      if (!prev || (prev.fromEnvFile && !hit.fromEnvFile)) hits.set(name, hit);
    };

    for (const read of code.envReads) {
      if (lures.has(read.name) || !secretKind(read.name)) continue;
      const { prefix } = stripPublicPrefix(read.name);
      if (prefix === "NEXT_PUBLIC_" || prefix === "VITE_" || prefix === "EXPO_PUBLIC_") {
        note(read.name, { file: read.file, line: read.line, why: "prefix", fromEnvFile: false });
      } else if (
        code.clientReachable.has(read.file) &&
        !isSupabaseClientKey(read.file, read.line, read.name, code)
      ) {
        note(read.name, { file: read.file, line: read.line, why: "client", fromEnvFile: false });
      }
    }
    for (const f of ctx.files) {
      const base = f.path.split("/").pop() ?? "";
      if (!/^\.env(\..+)?$/.test(base) || /\.(example|sample|template)$/.test(base)) continue;
      const text = ctx.read(f);
      if (text === null) continue;
      parseEnvFile(text).forEach(([name], i) => {
        const { prefix } = stripPublicPrefix(name);
        if (prefix && prefix !== "PUBLIC_" && secretKind(name) && !lures.has(name)) {
          const lineNo = text.split("\n").findIndex((l) => l.includes(`${name}=`)) + 1 || i + 1;
          note(name, { file: f.path, line: lineNo, why: "prefix", fromEnvFile: true });
        }
      });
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
          evidence: hit.fromEnvFile
            ? `${name}=… (defined in ${hit.file})`
            : lineText(ctx, hit.file, hit.line),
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
