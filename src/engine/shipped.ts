/** Files shipped with Himaya in agent/ (the skill, the AGENTS section), found from src/ or dist/. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export function shipped(rel: string): string {
  return readFileSync(fileURLToPath(new URL(`../../agent/${rel}`, import.meta.url)), "utf8");
}

/** An exact version, including a pre-release such as 0.1.0-preview; never a range or a tag. */
export function isExactVersion(v: string): boolean {
  return /^\d+\.\d+\.\d+(-[0-9A-Za-z]+(\.[0-9A-Za-z]+)*)?$/.test(v);
}

/** Whether the project pins himaya to an exact version (what makes Himaya's own files trusted). */
export function himayaPinned(deps: Readonly<Record<string, string>>): boolean {
  return isExactVersion(deps.himaya ?? "");
}
