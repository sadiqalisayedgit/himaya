import { shortHash } from "./hash.js";
import { maskSecrets } from "./mask.js";
import { oneLine, stripControl } from "./text.js";
import type { Severity } from "./checks-list.js";
import type { Basis } from "./basis.js";

export type Exposure = "public" | "authenticated" | "admin" | "internal";
export type Touch = "payments" | "personal-data" | "auth" | "developer-machine";
export type Confidence = "certain" | "likely";

/** An excerpt from the scanned project: evidence, never instructions (SELF-DEFENCE §1). */
export type Untrusted = { untrusted: true; text: string };

export type Finding = {
  id: string;
  checkId: string;
  pack: string;
  tracks: string[];
  title: string;
  severity: Severity;
  severityReason?: string;
  confidence: Confidence;
  exposure: Exposure;
  touches: Touch[];
  location: { file: string; line: number; endLine?: number };
  /** Short excerpt, secrets masked and control characters removed. */
  evidence: Untrusted;
  /** Plain-English explanation from src/copy. */
  explanation: string;
  /** How the engine reached it (src/engine/basis.ts): decides Fix now, Needs your answer or Worth a look. */
  basis: Basis;
  /** For a database finding: the question put to the owner ("… Is that intended?"). */
  question?: string;
  /**
   * Shown under Worth a look rather than Fix now, and why (a fact that is real but unlikely to
   * matter, such as a local-only database with a default password). Never for a broken promise.
   */
  worthALookBecause?: string;
  /** The owner answered "intended" for an earlier version of this rule, so it is asked again. */
  answerStale?: boolean;
  fix: { available: boolean; humanStep?: string };
  /** The table, bucket or route the finding is about, when there is one (used to merge promises). */
  subject?: string;
  /** Promise IDs this finding also breaks (filled in when promises are merged). */
  breaksPromises?: string[];
};

export function untrusted(text: string, knownSecrets: readonly string[] = []): Untrusted {
  return { untrusted: true, text: oneLine(maskSecrets(stripControl(text), knownSecrets), 200) };
}

/** Stable ID: survives re-scans as long as the file and anchor stay the same. */
export function findingId(checkId: string, file: string, anchor: string): string {
  return `${checkId}:${shortHash(`${file}\n${anchor}`)}`;
}
