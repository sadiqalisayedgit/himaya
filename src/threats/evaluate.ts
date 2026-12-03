/**
 * `himaya threats` (ARCHITECTURE: Threat tracks): each track's status, worked out from a scan.
 *
 * - At risk: a mapped check has a finding (ignored ones included: an ignore is the owner's call,
 *   not a passed check), or one of the owner's promises filed under this track is broken.
 * - Not fully checked: nothing found, but a check that applies couldn't run, had only part of
 *   what it reads, or the project has code the deep checks don't read.
 * - Defended: every mapped check that applies ran on everything it reads and found nothing.
 * - Not applicable: no mapped check applies (no Supabase, no payments, no AI), and nothing in the
 *   project went unread that could have changed that.
 * - Not yet covered by Himaya: the track has no checks yet.
 *
 * The track's own gaps are always shown. Detection and prevention layers are shown beside the
 * status and never change it (CLAUDE.md product rule 8).
 */
import type { ScanResult } from "../engine/scan.js";
import type { Finding } from "../engine/finding.js";
import { PACKS } from "../packs/index.js";
import { promiseTrack } from "../promises/check.js";
import { REASON_TEXT, type TrackStatus } from "../copy/threats.js";
import type { LayerId, Track, Tracks } from "./tracks.js";

export type CheckState =
  | { id: string; state: "found"; findings: Finding[]; ignored: Finding[] }
  | { id: string; state: "clean" }
  | { id: string; state: "not-applicable"; reason: string }
  | { id: string; state: "not-checked"; reason: string };

export type LayerLine = { layer: Exclude<LayerId, "promises">; text: string };

export type TrackPromises = { kept: number; broken: string[]; cantCheck: string[] };

export type TrackResult = {
  track: Track;
  status: TrackStatus;
  checks: CheckState[];
  /** The owner's promises filed under this track (THREATS.md: Beyond checks). */
  promises: TrackPromises;
  /** DEPS-02 ran without --online, so it saw only advisories with a shipped shield. */
  offlineDeps: boolean;
  layers: LayerLine[];
};

const WEB_PACKS = new Set(["nextjs", "vite"]);

/** Checks that read every project the same way, whatever its language: files, configs, SQL. */
const LANGUAGE_NEUTRAL = /^(SEC-02|HARD-09|AGENT-\d{2}|DATA-\d{2})$/;

/** Notes that mean part of the database schema wasn't read. */
const SCHEMA_PARTLY_READ = new Set(["schema-problem", "schema-incomplete", "migration-skipped"]);

function packsOf(checkId: string): string[] {
  return PACKS.filter((p) => p.checks.some((c) => c.id === checkId)).map((p) => p.id);
}

const notChecked = (id: string, reason: string): CheckState => ({
  id,
  state: "not-checked",
  reason,
});
const notApplicable = (id: string, reason: string): CheckState => ({
  id,
  state: "not-applicable",
  reason,
});

/** Whether a check applies to this project, and if it does, what it found. */
export function checkState(r: ScanResult, id: string): CheckState {
  const findings = [
    ...r.ranked.fixNow,
    ...r.ranked.needsAnswer,
    ...r.ranked.worthALook,
    ...r.ranked.later,
  ]
    .flatMap((i) => i.findings)
    .filter((f) => f.checkId === id);
  const ignored = r.ranked.ignored.map((x) => x.finding).filter((f) => f.checkId === id);
  if (findings.length || ignored.length) return { id, state: "found", findings, ignored };

  if (r.fileCount === 0) return notApplicable(id, REASON_TEXT.emptyFolder);
  const unread = r.surfaces.unreadManifests;
  const packs = packsOf(id);
  if (!packs.some((p) => r.packs.some((x) => x.id === p && x.ran))) {
    // "No Supabase found" is only true when nothing in the project went unread.
    if (unread.length) return notChecked(id, REASON_TEXT.unread(unread));
    if (packs.some((p) => WEB_PACKS.has(p))) return notChecked(id, REASON_TEXT.noWebStack);
    if (packs.includes("supabase")) return notApplicable(id, REASON_TEXT.noSupabase);
    if (packs.some((p) => p === "razorpay" || p === "stripe"))
      return notApplicable(id, REASON_TEXT.noPayments);
    return notChecked(id, REASON_TEXT.didNotFinish);
  }
  if (!r.checksRun.includes(id)) return notChecked(id, REASON_TEXT.didNotFinish);
  if (r.notes.some((n) => n.kind === "file-limit")) return notChecked(id, REASON_TEXT.fileLimit);
  if (id.startsWith("DATA-")) {
    if (r.tableCount === null) return notChecked(id, REASON_TEXT.noSchema);
    if (r.notes.some((n) => SCHEMA_PARTLY_READ.has(n.kind)))
      return notChecked(id, REASON_TEXT.partSchema);
  }
  // The owner says the host provides the login: Himaya can't see it (CHECKS.md ACCESS-05).
  if (id === "ACCESS-05" && r.accessGate) return notChecked(id, REASON_TEXT.hostGate);
  if (!LANGUAGE_NEUTRAL.test(id) && unread.length)
    return notChecked(id, REASON_TEXT.unread(unread));
  if (id.startsWith("AI-") && !r.surfaces.usesAi) return notApplicable(id, REASON_TEXT.noAi);
  if (id.startsWith("DEPS-") && !r.surfaces.npm) return notApplicable(id, REASON_TEXT.noManifest);
  return { id, state: "clean" };
}

export function trackStatus(
  checks: readonly CheckState[],
  brokenPromises: readonly string[],
): TrackStatus {
  if (checks.length === 0) return "not-yet-covered";
  if (brokenPromises.length || checks.some((c) => c.state === "found")) return "at-risk";
  if (checks.some((c) => c.state === "not-checked")) return "not-fully-checked";
  if (checks.some((c) => c.state === "clean")) return "defended";
  return "not-applicable";
}

/** The owner's promises under a track, by the track each kind belongs to. */
function promisesFor(r: ScanResult, track: string): TrackPromises {
  const mine = r.promises.filter((p) => promiseTrack(p.kind) === track);
  return {
    kept: mine.filter((p) => p.status === "kept").length,
    broken: mine.filter((p) => p.status === "broken").map((p) => p.id),
    cantCheck: mine.filter((p) => p.status !== "kept" && p.status !== "broken").map((p) => p.id),
  };
}

export function evaluateTracks(
  r: ScanResult,
  tracks: Tracks,
  layerLine: (layer: Exclude<LayerId, "promises">) => string,
): TrackResult[] {
  return tracks.tracks.map((track) => {
    const checks = track.checks.map((id) => checkState(r, id));
    const promises = promisesFor(r, track.id);
    return {
      track,
      status: trackStatus(checks, promises.broken),
      checks,
      promises,
      offlineDeps: !r.online && checks.some((c) => c.id === "DEPS-02" && c.state === "clean"),
      layers: track.layers
        .filter((l): l is Exclude<LayerId, "promises"> => l !== "promises")
        .map((layer) => ({ layer, text: layerLine(layer) })),
    };
  });
}
