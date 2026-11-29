/**
 * Stopgap shield definitions shipped in src/data/shields/ (ARCHITECTURE: Stopgap shields). Data
 * only: DEPS-02 reads the package and affected range so it can report those advisories without
 * --online. The full definition format and its strict schema arrive with src/shields/ (M7e).
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export type ShieldAdvisory = {
  advisory: string;
  summary: string;
  package: string;
  affected: string;
  fixed?: string;
  /** The advisory's own severity, when the definition gives one. */
  severity?: "critical" | "high" | "moderate" | "low";
};

const s = (v: unknown) => (typeof v === "string" ? v : "");

/** A definition's advisory fields, or null when any required one is missing. */
export function shieldAdvisory(raw: unknown): ShieldAdvisory | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const sev = r.severity;
  const out: ShieldAdvisory = {
    advisory: s(r.advisory),
    summary: s(r.summary),
    package: s(r.package),
    affected: s(r.affected),
  };
  if (s(r.fixed)) out.fixed = s(r.fixed);
  if (sev === "critical" || sev === "high" || sev === "moderate" || sev === "low")
    out.severity = sev;
  return out.advisory && out.package && out.affected ? out : null;
}

let shipped: ShieldAdvisory[] | null = null;

export function shippedShields(): readonly ShieldAdvisory[] {
  if (shipped) return shipped;
  const dir = fileURLToPath(new URL("./shields/", import.meta.url));
  shipped = existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.endsWith(".json"))
        .flatMap((f) => {
          try {
            const a = shieldAdvisory(JSON.parse(readFileSync(dir + f, "utf8")) as unknown);
            return a ? [a] : [];
          } catch {
            return [];
          }
        })
    : [];
  return shipped;
}
