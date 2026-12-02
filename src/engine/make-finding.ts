/** Builds findings the same way for every check: stable ID, masked and cleaned evidence, catalogue title. */
import { checkInfo, type Severity } from "./checks-list.js";
import {
  findingId,
  untrusted,
  type Confidence,
  type Exposure,
  type Finding,
  type Touch,
} from "./finding.js";
import type { ScanContext } from "./context.js";
import { basisOf, type Basis } from "./basis.js";

export type FindingInput = {
  checkId: string;
  pack: string;
  tracks: string[];
  file: string;
  line: number;
  /** What makes this finding unique within its file (a variable name, a policy name…). */
  anchor: string;
  title: string;
  explanation: string;
  evidence: string;
  severity?: Severity;
  severityReason?: string;
  confidence?: Confidence;
  exposure: Exposure;
  touches: Touch[];
  humanStep?: string;
  fixAvailable?: boolean;
  subject?: string;
  /** Overrides the check's usual basis (a check that mixes kinds of evidence). */
  basis?: Basis;
  question?: string;
  worthALookBecause?: string;
};

export function makeFinding(ctx: ScanContext, i: FindingInput): Finding {
  const info = checkInfo(i.checkId);
  const base = info?.baseSeverity;
  const severity: Severity =
    i.severity ?? (base === undefined || base === "by-advisory" ? "medium" : base);
  return {
    id: findingId(i.checkId, i.file, i.anchor),
    checkId: i.checkId,
    pack: i.pack,
    tracks: i.tracks,
    title: i.title,
    severity,
    ...(i.severityReason ? { severityReason: i.severityReason } : {}),
    confidence: i.confidence ?? "certain",
    exposure: i.exposure,
    touches: i.touches,
    location: { file: i.file, line: i.line },
    evidence: untrusted(i.evidence, ctx.knownSecrets),
    explanation: i.explanation,
    basis: i.basis ?? basisOf(i.checkId),
    ...(i.question ? { question: i.question } : {}),
    ...(i.worthALookBecause ? { worthALookBecause: i.worthALookBecause } : {}),
    fix: { available: i.fixAvailable ?? true, ...(i.humanStep ? { humanStep: i.humanStep } : {}) },
    ...(i.subject ? { subject: i.subject } : {}),
  };
}

/** Repository-level exposure (ARCHITECTURE: Finding model): public repo → public, else everyone with access. */
export function repoExposure(ctx: ScanContext): Exposure {
  return ctx.profile.repo === "public" ? "public" : "authenticated";
}

/** The source line at `line` (1-based) of a file, for evidence. */
export function lineText(ctx: ScanContext, file: string, line: number): string {
  return (ctx.text(file) ?? "").split("\n")[line - 1] ?? "";
}
