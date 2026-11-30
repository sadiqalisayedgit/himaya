/**
 * The shipped threat tracks (docs/THREATS.md, generated into tracks.yaml during the build). Read
 * from the file next to this module, never from the network, and validated strictly: a track file
 * that doesn't match the expected shape or names an unknown check is refused, never half-used.
 */
import { readFileSync } from "node:fs";
import { parseYaml, isRecord } from "../engine/configs.js";
import { CHECKS } from "../engine/checks-list.js";
import { THREATS_TEXT } from "../copy/threats.js";

export const LAYERS = ["promises", "guard", "tripwires", "pattern-alerts", "shields"] as const;
export type LayerId = (typeof LAYERS)[number];

export type Track = {
  id: string;
  title: string;
  attackers: string;
  meaning: string;
  checks: string[];
  planned: string[];
  layers: LayerId[];
  gaps: string[];
  keywords: string[];
};

export type Tracks = {
  reviewed: string;
  tracks: Track[];
  checks: Record<string, { title: string; says: string }>;
};

export class TracksError extends Error {}

const strings = (v: unknown, where: string): string[] => {
  if (!Array.isArray(v) || !v.every((x): x is string => typeof x === "string"))
    throw new TracksError(`tracks.yaml: ${where} must be a list of text`);
  return v;
};
const text = (v: unknown, where: string): string => {
  if (typeof v !== "string") throw new TracksError(`tracks.yaml: ${where} must be text`);
  return v;
};

/** Validates parsed track data against the expected shape and the check catalogue. */
export function parseTracks(raw: unknown): Tracks {
  if (!isRecord(raw)) throw new TracksError("tracks.yaml: not a mapping");
  const reviewed = text(raw.reviewed, "reviewed");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(reviewed))
    throw new TracksError("tracks.yaml: reviewed must be a date");
  if (!Array.isArray(raw.tracks) || raw.tracks.length === 0)
    throw new TracksError("tracks.yaml: no tracks");
  const known = new Set(CHECKS.map((c) => c.id));
  const tracks = raw.tracks.map((t: unknown, i): Track => {
    if (!isRecord(t)) throw new TracksError(`tracks.yaml: track ${i + 1} is not a mapping`);
    const id = text(t.id, `track ${i + 1} id`);
    if (!/^TT-\d{2}$/.test(id)) throw new TracksError(`tracks.yaml: bad track id ${id}`);
    const checks = strings(t.checks, `${id} checks`);
    for (const c of checks)
      if (!known.has(c)) throw new TracksError(`tracks.yaml: ${id} names unknown check ${c}`);
    const layers = strings(t.layers, `${id} layers`);
    const validLayers = layers.filter((l): l is LayerId =>
      (LAYERS as readonly string[]).includes(l),
    );
    if (validLayers.length !== layers.length)
      throw new TracksError(`tracks.yaml: ${id} names an unknown layer`);
    return {
      id,
      title: text(t.title, `${id} title`),
      attackers: text(t.attackers, `${id} attackers`),
      meaning: text(t.meaning, `${id} meaning`),
      checks,
      planned: strings(t.planned, `${id} planned`),
      layers: validLayers,
      gaps: strings(t.gaps, `${id} gaps`),
      keywords: strings(t.keywords, `${id} keywords`),
    };
  });
  const ids = tracks.map((t) => t.id);
  if (new Set(ids).size !== ids.length) throw new TracksError("tracks.yaml: a track ID repeats");
  if (!isRecord(raw.checks)) throw new TracksError("tracks.yaml: checks must be a mapping");
  const checks: Tracks["checks"] = {};
  for (const [id, v] of Object.entries(raw.checks)) {
    if (!isRecord(v)) throw new TracksError(`tracks.yaml: check ${id} is not a mapping`);
    checks[id] = { title: text(v.title, `${id} title`), says: text(v.says, `${id} says`) };
  }
  return { reviewed, tracks, checks };
}

let cached: Tracks | null = null;

/** The shipped tracks. Throws TracksError when the file is missing or malformed. */
export function loadTracks(): Tracks {
  if (cached) return cached;
  let body: string;
  try {
    body = readFileSync(new URL("./tracks.yaml", import.meta.url), "utf8");
  } catch {
    throw new TracksError(THREATS_TEXT.missingTracks);
  }
  const parsed = parseYaml(body);
  if (!parsed.ok) throw new TracksError(`tracks.yaml: ${parsed.error}`);
  cached = parseTracks(parsed.value);
  return cached;
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "22 November 2026" from "2026-11-22", without relying on the machine's locale data. */
export function longDate(iso: string): string {
  const [y = "", m = "", d = ""] = iso.split("-");
  return `${Number(d)} ${MONTHS[Number(m) - 1] ?? m} ${y}`;
}
