/**
 * Stopgap shield definitions shipped in src/data/shields/ (docs/ARCHITECTURE.md: Stopgap shields),
 * each validated by the strict schema in src/shields/schema.ts; a definition that fails is never
 * used. They are imported here (not read from a folder) so they ship inside the package. A test
 * checks every file in the folder is listed. DEPS-02 matches them against installed versions with
 * no network.
 */
import nextMiddlewareBypass from "./shields/GHSA-f82v-jwr5-mffw.json" with { type: "json" };
import { parseShield, type ShieldDefinition } from "../shields/schema.js";

/** Every shipped definition file, by name. */
export const SHIPPED_SHIELD_FILES: Record<string, unknown> = {
  "GHSA-f82v-jwr5-mffw.json": nextMiddlewareBypass,
};

let shipped: ShieldDefinition[] | null = null;

/** The shipped definitions that pass the schema (a broken one is left out, never half-used). */
export function shippedShields(): readonly ShieldDefinition[] {
  shipped ??= Object.values(SHIPPED_SHIELD_FILES).flatMap((raw) => {
    const p = parseShield(raw);
    return p.ok ? [p.def] : [];
  });
  return shipped;
}
