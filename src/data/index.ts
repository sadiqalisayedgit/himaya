/** Shipped data files, validated on load. Updated only through the monthly threat watch. */
import knownBadRaw from "./known-bad-packages.json" with { type: "json" };
import popularRaw from "./popular-packages.json" with { type: "json" };

export type KnownBad = {
  name: string;
  versions: string;
  reason: string;
  source: string;
  date: string;
};
export type Popular = { name: string; source: string; date: string };

function entries(raw: unknown): Record<string, unknown>[] {
  if (
    typeof raw !== "object" ||
    raw === null ||
    !("packages" in raw) ||
    !Array.isArray(raw.packages)
  ) {
    throw new Error("Shipped package data is malformed.");
  }
  return (raw.packages as unknown[]).filter(
    (e): e is Record<string, unknown> => typeof e === "object" && e !== null,
  );
}

const s = (v: unknown): string => (typeof v === "string" ? v : "");

export const KNOWN_BAD: readonly KnownBad[] = entries(knownBadRaw).map((e) => ({
  name: s(e.name),
  versions: s(e.versions) || "*",
  reason: s(e.reason),
  source: s(e.source),
  date: s(e.date),
}));

export const POPULAR: readonly Popular[] = entries(popularRaw).map((e) => ({
  name: s(e.name),
  source: s(e.source),
  date: s(e.date),
}));
