/** Every check's fix spec, by check ID (docs/CHECKS.md). */
import type { FixSpec } from "../proofs/types.js";
import { DATA_SPECS } from "./data.js";
import { STATIC_SPECS } from "./static.js";
import { ACCESS_SPECS } from "./code-access.js";
import { PAY_SPECS } from "./code-pay.js";
import { AI_SPECS } from "./code-ai.js";

const ALL: readonly FixSpec[] = [
  ...DATA_SPECS,
  ...STATIC_SPECS,
  ...ACCESS_SPECS,
  ...PAY_SPECS,
  ...AI_SPECS,
];

export const FIX_SPECS: ReadonlyMap<string, FixSpec> = new Map(ALL.map((s) => [s.checkId, s]));
