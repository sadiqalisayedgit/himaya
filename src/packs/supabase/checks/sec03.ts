/**
 * SEC-03 · Admin database client reachable from browser code (docs/CHECKS.md): a Supabase client
 * built with the service-role key in a module that browser code imports, without `server-only`.
 */
import { Node, SyntaxKind } from "ts-morph";
import type { Check } from "../../../engine/packs.js";
import type { Finding } from "../../../engine/finding.js";
import { makeFinding } from "../../../engine/make-finding.js";
import { importsServerOnly, serverOnlyNode, type CodeModel } from "../../../engine/project.js";
import { resolveLocal } from "../../../engine/code.js";
import { findSecrets } from "../../../engine/secret-formats.js";
import { copyFor } from "../../../copy/checks.js";

const CLIENT_FACTORY = /(^|\.)(createClient|createServerClient|createBrowserClient)$/;
const SERVICE_ROLE_TEXT = /SERVICE_ROLE|sb_secret_|SUPABASE_SECRET/i;

function looksServiceRole(text: string): boolean {
  return (
    SERVICE_ROLE_TEXT.test(text) ||
    findSecrets(text).some((h) => /service-role|Supabase secret/.test(h.label))
  );
}

/** The key argument, following a local variable to its value; also a service key passed in headers. */
export function isServiceRoleClient(call: Node): boolean {
  if (!Node.isCallExpression(call)) return false;
  const [, key, options] = call.getArguments();
  const keyText = [key?.getText() ?? "", resolveLocal(key)?.getText() ?? ""].join(" ");
  if (looksServiceRole(keyText)) return true;
  const opts = resolveLocal(options);
  if (opts && /Authorization/.test(opts.getText())) {
    const inner = opts
      .getDescendants()
      .filter(Node.isIdentifier)
      .map((id) => resolveLocal(id)?.getText() ?? "")
      .join(" ");
    return looksServiceRole(`${opts.getText()} ${inner}`);
  }
  return false;
}

export type ServiceClient = {
  file: string;
  line: number;
  endLine: number;
  text: string;
  keyLines: number[];
};

/** Lines where the client's key (and header values) are defined, when held in local variables. */
function keyLines(call: Node): number[] {
  if (!Node.isCallExpression(call)) return [];
  const [, key, options] = call.getArguments();
  const ids = [key, ...(options ? options.getDescendants() : [])].filter(
    (n): n is Node => !!n && Node.isIdentifier(n),
  );
  return ids
    .map((id) => resolveLocal(id))
    .filter((n): n is Node => !!n && !Node.isIdentifier(n))
    .map((n) => n.getStartLineNumber());
}

/** Every service-role Supabase client in browser-reachable code paths (server data functions excluded). */
export function serviceRoleClients(code: CodeModel): ServiceClient[] {
  const out: ServiceClient[] = [];
  for (const [path, sf] of code.files) {
    for (const call of sf.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      if (!CLIENT_FACTORY.test(call.getExpression().getText()) || !isServiceRoleClient(call))
        continue;
      if (serverOnlyNode(path, call)) continue;
      out.push({
        file: path,
        line: call.getStartLineNumber(),
        endLine: call.getEndLineNumber(),
        text: call.getText().split("\n")[0] ?? "",
        keyLines: keyLines(call),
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
          anchor: `service-role-client:${hit.line}`,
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
