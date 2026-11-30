/**
 * Patches never carry a secret (CLAUDE.md rule 7). A unified diff has to repeat the lines it
 * removes, so an edit to a line holding a secret value (a token in an MCP config, a key in an env
 * file) would copy that value into the patch file. Those edits are held back: the owner makes them
 * by hand, guided by the same change shown with every value masked.
 */
import { maskSecrets } from "../engine/mask.js";
import { findSecrets } from "../engine/secret-formats.js";
import { unifiedPatch, type FileEdit } from "./diff.js";

/** Env files with real values (examples and samples hold names only). */
export const ENV_FILE = /(^|\/)\.env(?!\.(example|sample|template)$)[^/]*$/;

function carriesSecret(e: FileEdit, known: readonly string[]): boolean {
  if (ENV_FILE.test(e.path)) return true;
  const text = unifiedPatch([e]);
  return maskSecrets(text, known) !== text || findSecrets(text).length > 0;
}

export function holdBackSecrets(
  edits: readonly FileEdit[],
  known: readonly string[] = [],
): { patch: FileEdit[]; heldBack: FileEdit[] } {
  const patch: FileEdit[] = [];
  const heldBack: FileEdit[] = [];
  for (const e of edits) (carriesSecret(e, known) ? heldBack : patch).push(e);
  return { patch, heldBack };
}

/** A held-back edit as a diff with every value masked: safe to print. */
export function maskedChange(e: FileEdit, known: readonly string[] = []): string {
  const text = unifiedPatch([e])
    .split("\n")
    .map((l) =>
      ENV_FILE.test(e.path) ? l.replace(/^([-+ ]\s*[A-Za-z_][A-Za-z0-9_]*\s*=).*$/, "$1••••") : l,
    )
    .join("\n");
  return maskSecrets(text, known).replace(/("[^"]*"\s*:\s*")[^"$][^"]{5,}(")/g, "$1••••$2");
}
