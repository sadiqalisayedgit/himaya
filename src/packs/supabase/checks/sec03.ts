/**
 * SEC-03 · Admin database client reachable from browser code (docs/CHECKS.md): a Supabase client
 * built with the service-role key in a module that browser code imports, without `server-only`.
 */
import { Node, SyntaxKind } from "ts-morph";
import type { Check } from "../../../engine/packs.js";
import type { Finding } from "../../../engine/finding.js";
import { makeFinding } from "../../../engine/make-finding.js";
import { importsServerOnly } from "../../../engine/project.js";
import { findSecrets } from "../../../engine/secret-formats.js";
import { copyFor } from "../../../copy/checks.js";

const CLIENT_FACTORY = /(^|\.)(createClient|createServerClient|createBrowserClient)$/;

export function isServiceRoleKey(node: Node): boolean {
  const text = node.getText();
  if (/SERVICE_ROLE|sb_secret_|SUPABASE_SECRET/i.test(text)) return true;
  return findSecrets(text).some((h) => /service-role|Supabase secret/.test(h.label));
}

/** Files and lines where a service-role Supabase client is created. */
export function serviceRoleClients(
  code: ReturnType<Parameters<Check["run"]>[0]["code"]>,
): { file: string; line: number; text: string }[] {
  const out: { file: string; line: number; text: string }[] = [];
  for (const [path, sf] of code.files) {
    for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      if (!CLIENT_FACTORY.test(call.getExpression().getText())) continue;
      const key = call.getArguments()[1];
      if (key && isServiceRoleKey(key))
        out.push({
          file: path,
          line: call.getStartLineNumber(),
          text: call.getText().split("\n")[0] ?? "",
        });
    }
  }
  return out;
}

export const sec03: Check = {
  id: "SEC-03",
  run(ctx) {
    const code = ctx.code();
    const out: Finding[] = [];
    const c = copyFor("SEC-03");
    for (const hit of serviceRoleClients(code)) {
      if (!code.clientReachable.has(hit.file) || importsServerOnly(code, hit.file)) continue;
      const clientImporter = code.importersOf(hit.file).find((p) => code.clientReachable.has(p));
      out.push(
        makeFinding(ctx, {
          checkId: "SEC-03",
          pack: "supabase",
          tracks: ["TT-02"],
          file: hit.file,
          line: hit.line,
          anchor: "service-role-client",
          title: c.says(""),
          explanation: c.explain(
            clientImporter ? `${hit.file} (imported by ${clientImporter})` : hit.file,
          ),
          evidence: hit.text,
          exposure: "public",
          touches: ["personal-data"],
          humanStep: c.humanStep?.("") ?? "",
        }),
      );
    }
    return out;
  },
};
