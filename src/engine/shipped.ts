/** Files shipped with Himaya in agent/ (the skill, the AGENTS section), found from src/ or dist/. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export function shipped(rel: string): string {
  return readFileSync(fileURLToPath(new URL(`../../agent/${rel}`, import.meta.url)), "utf8");
}

/** Whether the project pins himaya to an exact version (what makes Himaya's own files trusted). */
export function himayaPinned(deps: Readonly<Record<string, string>>): boolean {
  return /^\d+\.\d+\.\d+$/.test(deps.himaya ?? "");
}
