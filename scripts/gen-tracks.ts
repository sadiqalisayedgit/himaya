/**
 * Generates src/threats/tracks.yaml from docs/THREATS.md (ARCHITECTURE: Threat tracks), and copies
 * it next to the built code in dist/threats/. Runs as the last step of `npm run build`.
 *
 * The parser is strict: a track row that names something it can't read, a check that doesn't
 * exist, a check no track maps, or a track without its section stops the build instead of
 * shipping a half-read file. A test checks the committed file matches what this produces.
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { stringify } from "yaml";

export type LayerId = "promises" | "guard" | "tripwires" | "pattern-alerts" | "shields";

export type TrackData = {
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

export type TracksFile = {
  reviewed: string;
  tracks: TrackData[];
  checks: Record<string, { title: string; says: string }>;
};

export class TracksSourceError extends Error {}

const fail = (msg: string): never => {
  throw new TracksSourceError(`docs/THREATS.md: ${msg}`);
};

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

/** Markdown to plain text: bold, code and links lose their markup, spacing is collapsed. */
export function plain(md: string): string {
  return md
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

const capitalise = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);

/** Check IDs and titles from the catalogue table in docs/CHECKS.md, in order. */
export function checksFromCatalogue(checksMd: string): { id: string; title: string }[] {
  const rows = [...checksMd.matchAll(/^\| ([A-Z]+-\d{2}) \| ([^|]+?) \| [^|]+ \|$/gm)];
  if (rows.length === 0) throw new TracksSourceError("docs/CHECKS.md: no catalogue table found");
  return rows.map((m) => ({ id: m[1] ?? "", title: (m[2] ?? "").trim() }));
}

/** Each check's "Says:" line from its section in docs/CHECKS.md (the first, when there are several). */
function saysFromCatalogue(checksMd: string): Map<string, string> {
  const out = new Map<string, string>();
  const sections = checksMd.split(/^### /m).slice(1);
  for (const s of sections) {
    const id = /^([A-Z]+-\d{2}) · /.exec(s)?.[1];
    const says = /^- \*\*Says:\*\* "([^"]+)"/m.exec(s)?.[1];
    if (id && says) out.set(id, plain(says));
  }
  return out;
}

function expand(part: string, ids: readonly string[], row: string): string[] {
  const family = /^all ([A-Z]+(?:, [A-Z]+)*(?: and [A-Z]+)?) checks$/.exec(part);
  if (family) {
    const prefixes = (family[1] ?? "").split(/, | and /);
    return prefixes.flatMap((p) => {
      const found = ids.filter((id) => id.startsWith(`${p}-`));
      if (found.length === 0) fail(`${row} names "all ${p}" but there are no ${p} checks`);
      return found;
    });
  }
  return part.split(/, /).flatMap((item) => {
    const range = /^([A-Z]+)-(\d{2}) to ([A-Z]+)-(\d{2})$/.exec(item);
    if (range) {
      const [, p1 = "", a = "", p2 = "", b = ""] = range;
      if (p1 !== p2) fail(`${row}: a range must stay in one family (${item})`);
      for (const end of [`${p1}-${a}`, `${p2}-${b}`])
        if (!ids.includes(end)) fail(`${row} names ${end}, which isn't a check`);
      return ids.filter((id) => {
        const n = Number(id.slice(p1.length + 1));
        return id.startsWith(`${p1}-`) && n >= Number(a) && n <= Number(b);
      });
    }
    if (/^[A-Z]+-\d{2}$/.test(item)) {
      if (!ids.includes(item)) fail(`${row} names ${item}, which isn't a check`);
      return [item];
    }
    return fail(`${row}: can't read "${item}" in the checks column`);
  });
}

/** Tracks THREATS.md states no gaps for (the threat watch should add them). Any other track must. */
export const TRACKS_WITHOUT_GAPS: readonly string[] = ["TT-06"];

const LAYER_NAMES: Record<string, LayerId> = {
  Promises: "promises",
  "Himaya Guard": "guard",
  Tripwires: "tripwires",
  "Pattern alerts": "pattern-alerts",
};

/** Bold names in "What's happening" (attack, tool and technique names), without figures. */
function keywordsFrom(happening: string): string[] {
  const out: string[] = [];
  for (const m of happening.matchAll(/\*\*([^*]+)\*\*/g)) {
    // "ASI01 Agent Goal Hijack" keeps its name; other names with figures ("$1 million") go.
    const raw = (m[1] ?? "").replace(/^[A-Z]+\d+ (?=\D)/, "");
    if (/\d/.test(raw) || /[.:]$/.test(raw)) continue;
    for (const k of raw.split(/, | and /)) {
      const word = plain(k);
      if (word && !out.includes(word)) out.push(word);
    }
  }
  return out;
}

export function generateTracks(threatsMd: string, checksMd: string): TracksFile {
  const catalogue = checksFromCatalogue(checksMd);
  const ids = catalogue.map((c) => c.id);
  const says = saysFromCatalogue(checksMd);

  const date = /\*\*Last full review: (\d{1,2}) ([A-Z][a-z]+) (\d{4})\*\*/.exec(threatsMd);
  if (!date) return fail('no "Last full review: <day> <month> <year>" line');
  const month = MONTHS.indexOf(date[2] ?? "");
  if (month < 0) fail(`unknown month "${date[2] ?? ""}" in the review date`);
  const reviewed = `${date[3] ?? ""}-${String(month + 1).padStart(2, "0")}-${(date[1] ?? "").padStart(2, "0")}`;

  // Detection and prevention layers: "- **Name** ... (TT-02, TT-06)" bullets.
  const layersByTrack = new Map<string, LayerId[]>();
  const beyond = /\*\*Beyond checks[^*]*\*\*([\s\S]*?)\n---/.exec(threatsMd)?.[1];
  if (!beyond) fail('no "Beyond checks" section');
  // A bullet runs until the next bullet or a blank line, so a wrapped bullet keeps its tracks.
  for (const bullet of (beyond ?? "").split(/\n(?=- )|\n\s*\n/).filter((b) => b.startsWith("- "))) {
    const name = /^- \*\*([^*]+)\*\*/.exec(bullet)?.[1];
    if (!name) return fail(`a "Beyond checks" bullet doesn't start with a bold layer name`);
    const layer = LAYER_NAMES[name];
    if (!layer) return fail(`unknown layer "${name}" under "Beyond checks"`);
    const named = new Set(bullet.match(/TT-\d{2}/g) ?? []);
    if (named.size === 0) fail(`the "${name}" bullet names no track`);
    for (const t of named) layersByTrack.set(t, [...(layersByTrack.get(t) ?? []), layer]);
  }

  const rows = [...threatsMd.matchAll(/^\| (TT-\d{2}) \| ([^|]+?) \| ([^|]+?) \|$/gm)];
  if (rows.length === 0) fail("no track table found");
  const rowIds = rows.map((m) => m[1] ?? "");
  const repeated = rowIds.find((id, i) => rowIds.indexOf(id) !== i);
  if (repeated) fail(`${repeated} appears twice in the track table`);
  for (const t of layersByTrack.keys())
    if (!rowIds.includes(t)) fail(`"Beyond checks" names ${t}, which isn't in the table`);

  const sections = new Map<string, { title: string; body: string }>();
  for (const m of threatsMd.matchAll(/^## (TT-\d{2}) · (.+)\n([\s\S]*?)(?=^## |^---$)/gm))
    sections.set(m[1] ?? "", { title: (m[2] ?? "").trim(), body: m[3] ?? "" });

  const tracks = rows.map((m): TrackData => {
    const id = m[1] ?? "";
    const section = sections.get(id);
    if (!section) return fail(`${id} is in the table but has no "## ${id} · ..." section`);
    const checks: string[] = [];
    const planned: string[] = [];
    const layers: LayerId[] = [...(layersByTrack.get(id) ?? [])];
    // Parentheses are notes; a check ID inside one would be silently dropped, so refuse it.
    for (const note of (m[3] ?? "").match(/\([^)]*\)/g) ?? [])
      if (/[A-Z]+-\d{2}/.test(note)) fail(`${id}: a check ID inside parentheses (${note})`);
    const column = (m[3] ?? "").replace(/\s*\([^)]*\)/g, "");
    for (const part of column.split(" · ").map((p) => p.trim())) {
      if (part === "stopgap shields") layers.push("shields");
      else if (part.startsWith("v0.2: ")) planned.push(...part.slice(6).split(/, /));
      else for (const c of expand(part, ids, id)) if (!checks.includes(c)) checks.push(c);
    }
    for (const p of planned)
      if (!/^[A-Z]+-\d{2}$/.test(p) || ids.includes(p))
        fail(`${id}: planned "${p}" must be a check ID that isn't built yet`);

    const paragraphs = section.body.split(/\n\s*\n/).map((p) => p.trim());
    // A misspelt gap marker would drop a "Not yet covered" line without a word.
    for (const p of paragraphs)
      if (/^\*\*\s*(known\s+)?gaps?\b/i.test(p) && !p.startsWith("**Gaps:** "))
        fail(`${id}: write the gaps paragraph as "**Gaps:** ..." (found "${p.slice(0, 20)}")`);
    const gaps = paragraphs
      .filter((p) => p.startsWith("**Gaps:** "))
      .map((p) => capitalise(plain(p.slice("**Gaps:**".length))));
    if (gaps.length === 0 && !TRACKS_WITHOUT_GAPS.includes(id))
      fail(`${id} has no "**Gaps:**" paragraph; every track states its gaps`);
    if (gaps.length > 0 && TRACKS_WITHOUT_GAPS.includes(id))
      fail(`${id} now states gaps: take it off TRACKS_WITHOUT_GAPS`);
    const meaning = paragraphs.find((p) => p.startsWith("**What this means"));
    // "What's happening" runs until the first "What this means" or "Himaya defends" paragraph.
    const end = paragraphs.findIndex((p) => /^\*\*(What this means|Himaya defends)/.test(p));
    const happening = end < 0 ? paragraphs : paragraphs.slice(0, end);
    return {
      id,
      title: plain(section.title),
      attackers: plain(m[2] ?? ""),
      meaning: plain(
        (meaning ?? "").replace(/^\*\*What this means for a vibe-coded app\.\*\*/, ""),
      ),
      checks,
      planned,
      layers: [...new Set(layers)],
      gaps,
      keywords: keywordsFrom(happening.join("\n")),
    };
  });

  for (const id of sections.keys())
    if (!tracks.some((t) => t.id === id)) fail(`section ${id} isn't in the track table`);
  const unmapped = ids.filter((c) => !tracks.some((t) => t.checks.includes(c)));
  if (unmapped.length) fail(`no track maps ${unmapped.join(", ")}`);

  return {
    reviewed,
    tracks,
    checks: Object.fromEntries(
      catalogue.map((c) => [c.id, { title: c.title, says: says.get(c.id) ?? "" }]),
    ),
  };
}

export const TRACKS_HEADER =
  "# Generated from docs/THREATS.md by scripts/gen-tracks.ts during `npm run build`.\n" +
  "# Don't edit by hand: change docs/THREATS.md (through the threat watch) and rebuild.\n";

export function tracksYaml(threatsMd: string, checksMd: string): string {
  return TRACKS_HEADER + stringify(generateTracks(threatsMd, checksMd), { lineWidth: 0 });
}

function main(): void {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const text = tracksYaml(
    readFileSync(join(root, "docs", "THREATS.md"), "utf8"),
    readFileSync(join(root, "docs", "CHECKS.md"), "utf8"),
  );
  const source = join(root, "src", "threats", "tracks.yaml");
  mkdirSync(dirname(source), { recursive: true });
  writeFileSync(source, text);
  mkdirSync(join(root, "dist", "threats"), { recursive: true });
  copyFileSync(source, join(root, "dist", "threats", "tracks.yaml"));
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) {
  try {
    main();
  } catch (e) {
    process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
    process.exit(1);
  }
}
