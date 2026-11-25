/**
 * Candidate promises from AI hunters (docs/ARCHITECTURE.md: Hunt mode). Untrusted input: the file
 * is size-limited and schema-validated; each candidate must be a promise in the open format with
 * a kind Himaya can check, and is kept only as its id, kind and parameters (`says` is dropped,
 * never read). At most two free-text ideas per surface; ideas are never findings.
 */
import { isRecord, parseJson } from "../engine/configs.js";
import { PARAMS, parsePromises, type PromiseSpec } from "../promises/schema.js";
import { stripControl } from "../engine/text.js";

export const MAX_CANDIDATE_BYTES = 1_000_000;
const MAX_CANDIDATES = 200;
const MAX_IDEAS_PER_SURFACE = 2;
const MAX_IDEA_CHARS = 300;

export type Candidate = { raw: Record<string, unknown>; spec: PromiseSpec; surface: string | null };
export type Idea = { surface: string | null; text: string };
export type Dropped = { reason: string };

export type ParsedCandidates = { candidates: Candidate[]; ideas: Idea[]; dropped: Dropped[] };

export class CandidatesRefused extends Error {}

const MAX_STRING = 200;
const MAX_RAW_JSON = 4000;
const MAX_IDEAS_TOTAL = 20;
const ID = /^[a-z0-9][a-z0-9-]{0,59}$/;

/** Every string in a value is short (hunter text must not ride along in parameters). */
function shortStrings(v: unknown): boolean {
  if (typeof v === "string") return v.length <= MAX_STRING;
  if (Array.isArray(v)) return v.every(shortStrings);
  if (isRecord(v)) return Object.values(v).every(shortStrings);
  return true;
}

/** Only the keys the kind allows, never `says` or anything unknown; short values only. */
export function sanitise(entry: Record<string, unknown>): Record<string, unknown> | null {
  const kind = entry.kind;
  if (typeof kind !== "string" || !Object.hasOwn(PARAMS, kind)) return null;
  const allowed = PARAMS[kind];
  if (!allowed) return null;
  const out: Record<string, unknown> = { id: entry.id, kind };
  for (const k of Object.keys(entry)) {
    if (k === "surface" || k === "says" || k === "format" || k === "id" || k === "kind") continue;
    if (!allowed.includes(k)) return null;
    out[k] = entry[k];
  }
  if (!shortStrings(out) || JSON.stringify(out).length > MAX_RAW_JSON) return null;
  return out;
}

export function parseCandidates(text: string): ParsedCandidates {
  if (Buffer.byteLength(text, "utf8") > MAX_CANDIDATE_BYTES)
    throw new CandidatesRefused(
      `The candidates file is larger than ${MAX_CANDIDATE_BYTES / 1_000_000} MB, so Himaya didn't read it.`,
    );
  const parsed = parseJson(text);
  if (!parsed.ok || !isRecord(parsed.value))
    throw new CandidatesRefused("The candidates file isn't a JSON object.");
  const v = parsed.value;
  if (!Array.isArray(v.candidates) && !Array.isArray(v.ideas))
    throw new CandidatesRefused(
      'This isn\'t a candidates file: it has no "candidates" or "ideas" list.',
    );
  const dropped: Dropped[] = [];
  const candidates: Candidate[] = [];
  const seen = new Set<string>();
  const list = Array.isArray(v.candidates) ? v.candidates.slice(0, MAX_CANDIDATES) : [];
  if (Array.isArray(v.candidates) && v.candidates.length > MAX_CANDIDATES)
    dropped.push({ reason: `more than ${MAX_CANDIDATES} candidates (the rest were ignored)` });
  for (const entry of list) {
    if (!isRecord(entry)) {
      dropped.push({ reason: "an entry that isn't a set of keys" });
      continue;
    }
    const raw = sanitise(entry);
    if (!raw) {
      dropped.push({ reason: "an entry with a kind or parameter Himaya can't check" });
      continue;
    }
    const { promises } = parsePromises([raw]);
    const spec = promises[0];
    if (!spec || spec.kind === "unchecked") {
      // Hunter text is echoed only when it is a well-formed id.
      dropped.push({
        reason: `${typeof raw.id === "string" && ID.test(raw.id) ? raw.id : "an entry"} isn't a valid promise`,
      });
      continue;
    }
    if (seen.has(spec.id)) {
      dropped.push({ reason: `a second candidate with the id ${spec.id}` });
      continue;
    }
    seen.add(spec.id);
    candidates.push({
      raw,
      spec,
      surface: typeof entry.surface === "string" ? entry.surface.slice(0, 100) : null,
    });
  }
  const ideas: Idea[] = [];
  const perSurface = new Map<string, number>();
  for (const idea of Array.isArray(v.ideas) ? v.ideas : []) {
    const surface =
      isRecord(idea) && typeof idea.surface === "string" ? idea.surface.slice(0, 100) : null;
    const text = isRecord(idea) && typeof idea.text === "string" ? idea.text : null;
    if (!text) continue;
    const n = perSurface.get(surface ?? "") ?? 0;
    if (ideas.length >= MAX_IDEAS_TOTAL) {
      dropped.push({ reason: `more than ${MAX_IDEAS_TOTAL} ideas in one file` });
      continue;
    }
    if (n >= MAX_IDEAS_PER_SURFACE) {
      dropped.push({ reason: `more than ${MAX_IDEAS_PER_SURFACE} ideas for one surface` });
      continue;
    }
    perSurface.set(surface ?? "", n + 1);
    ideas.push({ surface, text: stripControl(text).slice(0, MAX_IDEA_CHARS) });
  }
  return { candidates, ideas, dropped };
}

/** The same rule written twice compares equal: kind and parameters, never the id or sentence. */
export function ruleKey(spec: PromiseSpec): string {
  return JSON.stringify(Object.fromEntries(Object.entries(spec).filter(([k]) => k !== "id")));
}
