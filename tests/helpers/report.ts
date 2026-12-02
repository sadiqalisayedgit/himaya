/** Shared helpers for the report tests: a SARIF 2.1.0 validator and a finding builder. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import AjvDraft04 from "ajv-draft-04";
import { untrusted, type Finding } from "../../src/engine/finding.js";
import { basisOf } from "../../src/engine/basis.js";

const SCHEMA = JSON.parse(
  readFileSync(
    resolve(import.meta.dirname, "..", "data", "sarif", "sarif-schema-2.1.0.json"),
    "utf8",
  ),
) as Record<string, unknown>;
const ajv = new AjvDraft04.default({ allErrors: true, strict: false, logger: false });
export const validateSarif = ajv.compile(SCHEMA);

export function finding(over: Partial<Finding> & { checkId: string }): Finding {
  return {
    id: `${over.checkId}:${Math.random().toString(16).slice(2, 10)}`,
    pack: "core",
    tracks: ["TT-02"],
    title: `${over.checkId} title`,
    severity: "critical",
    confidence: "certain",
    exposure: "public",
    touches: [],
    location: { file: "a.ts", line: 1 },
    evidence: untrusted("x"),
    explanation: "Explained.",
    fix: { available: true },
    ...over,
    basis: over.basis ?? basisOf(over.checkId),
  };
}
