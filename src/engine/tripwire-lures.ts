/** Tripwire lures registered in .himaya/tripwires.json grant nothing by design (ARCHITECTURE: Tripwires). */
import { isRecord, parseJson } from "./configs.js";
import type { ScanContext } from "./context.js";

export type Lure = { name: string; valueHash: string };

export function registeredLures(ctx: ScanContext): Lure[] {
  const text = ctx.text(".himaya/tripwires.json");
  const parsed = text ? parseJson(text) : null;
  if (!parsed?.ok || !isRecord(parsed.value) || !Array.isArray(parsed.value.lures)) return [];
  return parsed.value.lures
    .filter(isRecord)
    .map((l) => ({
      name: typeof l.name === "string" ? l.name : "",
      valueHash: typeof l.valueHash === "string" ? l.valueHash : "",
    }))
    .filter((l) => l.name || l.valueHash);
}
